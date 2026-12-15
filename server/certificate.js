import crypto from 'node:crypto'
import PDFDocument from 'pdfkit'
import { durationMinutes, getEffectiveConfig } from './db.js'

/**
 * Compute verified worked minutes, worked hours, and attendance rate for a user.
 * Avoids double-deducting breakMinutes when workedMinutes is already recorded.
 */
export function computeUserHoursAndAttendance(db, user) {
  const cfg = getEffectiveConfig(db, user?.campusId)
  const records = [...(db?.recordsByUser?.[user?.id] || [])]

  let totalMinutes = 0
  let attendedCount = 0
  let onTimeCount = 0
  let lateCount = 0
  let absentCount = 0

  for (const r of records) {
    if (r.status === 'present') {
      attendedCount += 1
      onTimeCount += 1
    } else if (r.status === 'late') {
      attendedCount += 1
      lateCount += 1
    } else if (r.status === 'half-day') {
      attendedCount += 1
    } else if (r.status === 'absent') {
      absentCount += 1
    }

    if (r.workedMinutes != null && Number.isFinite(Number(r.workedMinutes))) {
      totalMinutes += Math.max(0, Number(r.workedMinutes))
    } else if (r.in && r.out) {
      const gross = durationMinutes(r.in, r.out, Boolean(cfg.crossMidnight))
      const breakMins = Math.max(0, Number(r.breakMinutes || 0))
      totalMinutes += Math.max(0, gross - breakMins)
    }
  }

  const totalHours = Math.round((totalMinutes / 60) * 10) / 10
  const nonExcused = attendedCount + absentCount
  const attendanceRate = nonExcused > 0 ? Math.round((attendedCount / nonExcused) * 100) : 100
  const punctualityPct = attendedCount > 0 ? Math.round((onTimeCount / attendedCount) * 100) : 100

  return {
    totalMinutes,
    totalHours,
    attendedCount,
    onTimeCount,
    lateCount,
    absentCount,
    attendanceRate,
    punctualityPct,
  }
}

/**
 * Generate a deterministic-yet-collision-safe verification code: IAS-CERT-YYYY-XXXX.
 */
export function buildCertificateCode(db, user, now = new Date()) {
  const year = now.getFullYear()
  const seed = crypto
    .createHash('sha256')
    .update(`${user.id}:${user.studentRef || ''}:${year}`)
    .digest('hex')
    .slice(0, 4)
    .toUpperCase()
  let candidate = `IAS-CERT-${year}-${seed}`
  const existing = db?.certificates || []
  if (existing.some((c) => c.code === candidate && c.userId !== user.id)) {
    candidate = `IAS-CERT-${year}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
  }
  return candidate
}

/**
 * Build certificate metadata payload for an intern without mutating DB.
 */
export function computeUserCertificateData(db, user, now = new Date()) {
  const existing = (db?.certificates || []).find((c) => c.userId === user.id) || null
  const metrics = computeUserHoursAndAttendance(db, user)
  const requiredHours = Math.max(1, Number(db?.systemConfig?.requiredHours ?? 160) || 160)
  const code = existing?.code || buildCertificateCode(db, user, now)
  const issuedAt = existing?.issuedAt || now.toISOString()

  return {
    code,
    userId: user.id,
    personId: user.rosterId || null,
    internName: user.name,
    studentRef: user.studentRef || user.rosterId || user.id,
    campus: user.campus || 'Lagos Main',
    campusId: user.campusId || 'lagos-main',
    programme: user.programme || 'Internship Programme',
    totalHours: metrics.totalHours,
    requiredHours,
    attendanceRate: metrics.attendanceRate,
    eligible: metrics.totalHours >= requiredHours,
    issuedAt,
    verifyUrl: `/#/verify-cert/${code}`,
    status: existing?.status || 'verified',
  }
}

/**
 * Persist or refresh a verified certificate record in db.certificates.
 */
export function upsertCertificateRecord(db, user, now = new Date()) {
  if (!Array.isArray(db.certificates)) db.certificates = []
  const data = computeUserCertificateData(db, user, now)
  const idx = db.certificates.findIndex((c) => c.userId === user.id || c.code === data.code)

  if (idx >= 0) {
    const updated = {
      ...db.certificates[idx],
      ...data,
      code: db.certificates[idx].code || data.code,
      issuedAt: db.certificates[idx].issuedAt || data.issuedAt,
      updatedAt: now.toISOString(),
    }
    updated.verifyUrl = `/#/verify-cert/${updated.code}`
    db.certificates[idx] = updated
    return updated
  }

  const created = {
    ...data,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }
  db.certificates.push(created)
  return created
}

/**
 * Look up a persisted certificate record by public verification code (case-insensitive).
 */
export function findCertificateByCode(db, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase()
  if (!code) return null
  return (db?.certificates || []).find((c) => String(c.code || '').toUpperCase() === code) || null
}

function formatCertificateDate(isoStr) {
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return String(isoStr || '').slice(0, 10)
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

function drawCornerAccent(doc, x, y, dx, dy) {
  doc.save()
  doc.strokeColor('#B45309').lineWidth(1.5)
  doc
    .moveTo(x, y + dy * 18)
    .lineTo(x, y)
    .lineTo(x + dx * 18, y)
    .stroke()
  doc
    .rect(x + dx * 4 - 2.5, y + dy * 4 - 2.5, 5, 5)
    .fillColor('#0F766E')
    .fill()
  doc.restore()
}

function drawOfficialSeal(doc, cx, cy) {
  doc.save()
  // Outer scalloped ring impression
  doc.circle(cx, cy, 38).fillColor('#F0FDFA').fill()
  doc.circle(cx, cy, 38).lineWidth(2).strokeColor('#0F766E').stroke()
  doc.circle(cx, cy, 33).lineWidth(0.9).dash(3, { space: 2 }).strokeColor('#B45309').stroke()
  doc.undash()
  doc.circle(cx, cy, 25).lineWidth(1).strokeColor('#0F172A').stroke()

  doc
    .fillColor('#0F766E')
    .font('Helvetica-Bold')
    .fontSize(7)
    .text('VERIFIED', cx - 24, cy - 16, { width: 48, align: 'center', lineBreak: false })

  doc
    .fillColor('#0F172A')
    .font('Helvetica-Bold')
    .fontSize(12)
    .text('IAS', cx - 24, cy - 6, { width: 48, align: 'center', lineBreak: false })

  doc
    .fillColor('#B45309')
    .font('Helvetica-Bold')
    .fontSize(6.5)
    .text('OFFICIAL SEAL', cx - 26, cy + 10, { width: 52, align: 'center', lineBreak: false })
  doc.restore()
}

/**
 * Generate a crisp, publication-grade landscape Certificate of Internship Completion PDF buffer.
 */
export function generateCertificatePdfBuffer(cert) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
      info: {
        Title: `Certificate of Internship Completion - ${cert.internName}`,
        Author: 'Internship Attendance System (IAS)',
        Subject: `Verified Internship Credential ${cert.code}`,
      },
    })

    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const { width, height } = doc.page // A4 landscape: ~841.89 x 595.28
    const centerX = width / 2

    // Warm ivory background
    doc.rect(0, 0, width, height).fill('#FCFBF7')

    // Subtle top accent ribbon
    doc.rect(22, 22, width - 44, 6).fill('#0F172A')
    doc.rect(22, height - 28, width - 44, 6).fill('#0F172A')

    // Outer primary frame & inner gold frame
    doc.lineWidth(2.2).strokeColor('#0F172A').rect(22, 22, width - 44, height - 44).stroke()
    doc.lineWidth(1).strokeColor('#B45309').rect(32, 34, width - 64, height - 68).stroke()

    // Geometric corner ornaments
    drawCornerAccent(doc, 38, 40, 1, 1)
    drawCornerAccent(doc, width - 38, 40, -1, 1)
    drawCornerAccent(doc, 38, height - 40, 1, -1)
    drawCornerAccent(doc, width - 38, height - 40, -1, -1)

    // Top crest badge
    doc.save()
    doc.circle(centerX, 74, 18).fillColor('#0F172A').fill()
    doc.circle(centerX, 74, 15).lineWidth(1).strokeColor('#D97706').stroke()
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text('IAS', centerX - 18, 69, { width: 36, align: 'center', lineBreak: false })
    doc.restore()

    // Programme header
    doc
      .fillColor('#0F766E')
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .text('INTERNSHIP ATTENDANCE SYSTEM   ·   NATIONAL INTERNSHIP PROGRAMME', 60, 102, {
        width: width - 120,
        align: 'center',
        characterSpacing: 1.5,
        lineBreak: false,
      })

    // Main title
    doc
      .fillColor('#0F172A')
      .font('Times-Bold')
      .fontSize(28)
      .text('Certificate of Internship Completion', 60, 124, {
        width: width - 120,
        align: 'center',
        lineBreak: false,
      })

    // Decorative rule with center diamond
    doc.save()
    doc.strokeColor('#B45309').lineWidth(1)
    doc.moveTo(centerX - 170, 166).lineTo(centerX - 10, 166).stroke()
    doc.moveTo(centerX + 10, 166).lineTo(centerX + 170, 166).stroke()
    doc
      .polygon([centerX, 161], [centerX + 5, 166], [centerX, 171], [centerX - 5, 166])
      .fillColor('#B45309')
      .fill()
    doc.restore()

    // Presentation subtitle
    doc
      .fillColor('#475569')
      .font('Times-Italic')
      .fontSize(13)
      .text('This certificate is proudly presented to', 60, 182, {
        width: width - 120,
        align: 'center',
        lineBreak: false,
      })

    // Intern name
    doc
      .fillColor('#0F172A')
      .font('Helvetica-Bold')
      .fontSize(27)
      .text(cert.internName, 60, 206, {
        width: width - 120,
        align: 'center',
        lineBreak: false,
      })

    // Subtle underline beneath recipient name
    doc
      .strokeColor('#CBD5E1')
      .lineWidth(0.9)
      .moveTo(centerX - 190, 240)
      .lineTo(centerX + 190, 240)
      .stroke()

    // Reference & Programme track line
    doc
      .fillColor('#0F766E')
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text(`Reference: ${cert.studentRef}   ·   Track: ${cert.programme}`, 60, 250, {
        width: width - 120,
        align: 'center',
        lineBreak: false,
      })

    // Attestation paragraph
    doc
      .fillColor('#334155')
      .font('Helvetica')
      .fontSize(11)
      .text(
        `For demonstrating consistent professionalism, verified attendance, and daily logbook compliance at ${cert.campus} Campus in fulfillment of the structured internship curriculum.`,
        115,
        274,
        {
          width: width - 230,
          align: 'center',
          lineGap: 3,
        },
      )

    // 3 Metric summary cards
    const cardW = 196
    const cardH = 66
    const gap = 22
    const rowStartX = centerX - (cardW * 3 + gap * 2) / 2
    const cardY = 322

    const cards = [
      {
        label: 'VERIFIED HOURS',
        value: `${cert.totalHours} hrs`,
        sub: `Target benchmark: ${cert.requiredHours} hrs`,
      },
      {
        label: 'ATTENDANCE RATE',
        value: `${cert.attendanceRate}%`,
        sub: cert.eligible ? 'Completion threshold met' : 'Verified cumulative record',
      },
      {
        label: 'CAMPUS & ISSUE DATE',
        value: cert.campus,
        sub: `Issued ${formatCertificateDate(cert.issuedAt)}`,
      },
    ]

    cards.forEach((card, i) => {
      const cx = rowStartX + i * (cardW + gap)
      doc.save()
      doc.roundedRect(cx, cardY, cardW, cardH, 6).fillColor('#FFFFFF').fill()
      doc.roundedRect(cx, cardY, cardW, cardH, 6).lineWidth(1).strokeColor('#CBD5E1').stroke()
      doc.rect(cx + 12, cardY, cardW - 24, 2.5).fillColor('#0F766E').fill()

      doc
        .fillColor('#64748B')
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .text(card.label, cx + 10, cardY + 11, {
          width: cardW - 20,
          align: 'center',
          characterSpacing: 0.8,
          lineBreak: false,
        })

      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(15)
        .text(card.value, cx + 10, cardY + 26, {
          width: cardW - 20,
          align: 'center',
          ellipsis: true,
          lineBreak: false,
        })

      doc
        .fillColor('#475569')
        .font('Helvetica')
        .fontSize(8)
        .text(card.sub, cx + 10, cardY + 47, {
          width: cardW - 20,
          align: 'center',
          ellipsis: true,
          lineBreak: false,
        })
      doc.restore()
    })

    // Signature lines + Official seal row
    const sigY = 468
    const leftSigCenter = 195
    const rightSigCenter = width - 195

    doc.save()
    doc.strokeColor('#475569').lineWidth(0.9)
    doc.moveTo(leftSigCenter - 85, sigY).lineTo(leftSigCenter + 85, sigY).stroke()
    doc.moveTo(rightSigCenter - 85, sigY).lineTo(rightSigCenter + 85, sigY).stroke()

    doc
      .fillColor('#0F172A')
      .font('Times-Italic')
      .fontSize(13)
      .text('Dr. Ngozi Okonkwo', leftSigCenter - 85, sigY - 19, {
        width: 170,
        align: 'center',
        lineBreak: false,
      })
    doc
      .fillColor('#475569')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text('Programme Director', leftSigCenter - 85, sigY + 6, {
        width: 170,
        align: 'center',
        lineBreak: false,
      })

    doc
      .fillColor('#0F172A')
      .font('Times-Italic')
      .fontSize(13)
      .text(`${cert.campus} Supervision`, rightSigCenter - 85, sigY - 19, {
        width: 170,
        align: 'center',
        lineBreak: false,
      })
    doc
      .fillColor('#475569')
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text('Campus Operations Lead', rightSigCenter - 85, sigY + 6, {
        width: 170,
        align: 'center',
        lineBreak: false,
      })
    doc.restore()

    drawOfficialSeal(doc, centerX, 452)

    // Footer verification band
    doc.save()
    doc.roundedRect(52, 514, width - 104, 34, 4).fillColor('#F8FAFC').fill()
    doc.roundedRect(52, 514, width - 104, 34, 4).lineWidth(0.75).strokeColor('#CBD5E1').stroke()

    doc
      .fillColor('#0F172A')
      .font('Courier-Bold')
      .fontSize(9.5)
      .text(`VERIFICATION CODE: ${cert.code}`, 68, 526, {
        width: 320,
        align: 'left',
        lineBreak: false,
      })

    doc
      .fillColor('#0F766E')
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(`Verify credential at: ${cert.verifyUrl}`, width - 418, 526, {
        width: 350,
        align: 'right',
        lineBreak: false,
      })
    doc.restore()

    doc.end()
  })
}
