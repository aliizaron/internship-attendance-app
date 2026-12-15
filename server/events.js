import crypto from 'node:crypto'
import PDFDocument from 'pdfkit'
import { stringify } from 'csv-stringify/sync'

function makeJoinCode(title) {
  const letters = String(title || 'EVT')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4)
    .padEnd(4, 'X')
  const num = crypto.randomInt(10, 99)
  return `${letters}${num}`
}

function makePassCode(eventCode) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase()
  return `${String(eventCode || 'EVT').slice(0, 4)}-${rand}`
}

function signPassPayload(eventId, passCode) {
  const secret = process.env.KIOSK_SECRET || 'ias-dev-kiosk-secret-change-in-production'
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`evt|${eventId}|${passCode}`)
    .digest('base64url')
    .slice(0, 16)
  return `evt.${eventId}.${passCode}.${sig}`
}

export function buildSeedEvents() {
  const today = new Date().toISOString().slice(0, 10)
  const addDays = (n) => {
    const d = new Date()
    d.setDate(d.getDate() + n)
    return d.toISOString().slice(0, 10)
  }

  return [
    {
      id: 'evt-hack26',
      code: 'HACK26',
      title: 'Lagos AI & Cloud Hackathon 2026',
      type: 'hackathon',
      venue: 'Lagos Main · Innovation Hall',
      date: today,
      startTime: '09:00',
      endTime: '18:00',
      capacity: 120,
      allowWalkIns: true,
      tracks: ['Hacker', 'Mentor', 'Judge', 'Volunteer'],
      description: '48-hour build sprint with opening check-in, mentor rounds, and live demo day.',
      createdAt: new Date().toISOString(),
      attendees: [
        {
          id: 'reg-1',
          userId: 'u-adaeze',
          name: 'Adaeze Okafor',
          email: 'adaeze@example.com',
          track: 'Hacker',
          team: 'Team Pulse',
          passCode: 'HACK-A1B2C3',
          passPayload: signPassPayload('evt-hack26', 'HACK-A1B2C3'),
          status: 'checked_in',
          registeredAt: new Date(Date.now() - 86400000).toISOString(),
          checkedInAt: new Date(Date.now() - 3600000).toISOString(),
        },
        {
          id: 'reg-2',
          userId: 'u-p1',
          name: 'Tunde Balogun',
          email: 'tunde.balogun@example.com',
          track: 'Hacker',
          team: 'Team Pulse',
          passCode: 'HACK-D4E5F6',
          passPayload: signPassPayload('evt-hack26', 'HACK-D4E5F6'),
          status: 'checked_in',
          registeredAt: new Date(Date.now() - 86400000).toISOString(),
          checkedInAt: new Date(Date.now() - 2400000).toISOString(),
        },
        {
          id: 'reg-3',
          userId: null,
          name: 'Ngozi Adeyemi',
          email: 'ngozi.mentor@tech.io',
          track: 'Mentor',
          team: 'Cloud Guild',
          passCode: 'HACK-9876AA',
          passPayload: signPassPayload('evt-hack26', 'HACK-9876AA'),
          status: 'registered',
          registeredAt: new Date(Date.now() - 43200000).toISOString(),
          checkedInAt: null,
        },
      ],
    },
    {
      id: 'evt-summit26',
      code: 'SUMMIT26',
      title: 'Annual Tech & Innovation Summit',
      type: 'conference',
      venue: 'Abuja Annex · Main Auditorium',
      date: addDays(2),
      startTime: '08:30',
      endTime: '17:00',
      capacity: 200,
      allowWalkIns: true,
      tracks: ['Attendee', 'VIP', 'Speaker', 'Press'],
      description: 'Keynotes, engineering panels, and partner showcases across 3 tracks.',
      createdAt: new Date().toISOString(),
      attendees: [
        {
          id: 'reg-4',
          userId: null,
          name: 'Dr. Kolawole Martins',
          email: 'k.martins@summit.org',
          track: 'Speaker',
          team: 'Keynote Panel',
          passCode: 'SUMM-1122CC',
          passPayload: signPassPayload('evt-summit26', 'SUMM-1122CC'),
          status: 'registered',
          registeredAt: new Date(Date.now() - 86400000).toISOString(),
          checkedInAt: null,
        },
        {
          id: 'reg-5',
          userId: null,
          name: 'Amaka Obi',
          email: 'amaka.vip@partners.co',
          track: 'VIP',
          team: 'Executive Board',
          passCode: 'SUMM-3344DD',
          passPayload: signPassPayload('evt-summit26', 'SUMM-3344DD'),
          status: 'checked_in',
          registeredAt: new Date(Date.now() - 86400000).toISOString(),
          checkedInAt: new Date(Date.now() - 1800000).toISOString(),
        },
      ],
    },
    {
      id: 'evt-allhands',
      code: 'TOWN26',
      title: 'Q4 Engineering All-Hands & Townhall',
      type: 'workplace',
      venue: 'Lagos Main · Floor 3 Commons',
      date: today,
      startTime: '14:00',
      endTime: '16:00',
      capacity: 80,
      allowWalkIns: true,
      tracks: ['Staff', 'Contractor', 'Intern', 'Leadership'],
      description: 'Company-wide quarterly review, roadmap demos, and team recognition.',
      createdAt: new Date().toISOString(),
      attendees: [
        {
          id: 'reg-6',
          userId: 'u-supervisor',
          name: 'Dr. Chinedu Eze',
          email: 'supervisor@ias.edu',
          track: 'Leadership',
          team: 'Engineering',
          passCode: 'TOWN-5566EE',
          passPayload: signPassPayload('evt-allhands', 'TOWN-5566EE'),
          status: 'checked_in',
          registeredAt: new Date(Date.now() - 7200000).toISOString(),
          checkedInAt: new Date(Date.now() - 1200000).toISOString(),
        },
      ],
    },
    {
      id: 'evt-career26',
      code: 'CAREER26',
      title: 'Campus Orientation & Career Fair',
      type: 'occasion',
      venue: 'Ibadan Hub · Courtyard Pavilion',
      date: addDays(5),
      startTime: '10:00',
      endTime: '15:30',
      capacity: 150,
      allowWalkIns: true,
      tracks: ['Guest', 'Participant', 'Recruiter', 'VIP'],
      description: 'Open occasion for incoming cohorts, alumni mentors, and visiting employers.',
      createdAt: new Date().toISOString(),
      attendees: [],
    },
  ]
}

function ensureEvents(db) {
  if (!Array.isArray(db.events) || db.events.length === 0) {
    db.events = buildSeedEvents()
  }
  return db.events
}

function serializeEvent(evt, user) {
  const attendees = Array.isArray(evt.attendees) ? evt.attendees : []
  const checkedInCount = attendees.filter((a) => a.status === 'checked_in').length
  const myRegistration = user
    ? attendees.find(
        (a) =>
          (a.userId && a.userId === user.id) ||
          (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase()),
      ) || null
    : null

  return {
    id: evt.id,
    code: evt.code,
    title: evt.title,
    type: evt.type,
    venue: evt.venue,
    date: evt.date,
    startTime: evt.startTime,
    endTime: evt.endTime,
    capacity: evt.capacity,
    allowWalkIns: evt.allowWalkIns !== false,
    tracks: evt.tracks || ['Participant'],
    description: evt.description || '',
    registeredCount: attendees.length,
    checkedInCount,
    myRegistration,
  }
}

function generateEventCertificatePdf({ event, attendee }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 48 })
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const w = doc.page.width
    const h = doc.page.height

    doc.rect(24, 24, w - 48, h - 48).lineWidth(2.5).strokeColor('#0B3B45').stroke()
    doc.rect(32, 32, w - 64, h - 64).lineWidth(0.8).strokeColor('#B8860B').stroke()

    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(12).text('UNIVERSAL ATTENDANCE & EVENTS SYSTEM', 0, 72, { align: 'center' })
    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(30).text('Certificate of Attendance', 0, 104, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(13).text('This certifies that', 0, 162, { align: 'center' })
    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(26).text(attendee.name || attendee.email, 0, 190, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(13).text(
      `attended and participated as ${attendee.track || 'Participant'} in`,
      0,
      238,
      { align: 'center' },
    )
    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(20).text(event.title, 0, 266, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(12).text(
      `${event.venue}  •  ${event.date} (${event.startTime}–${event.endTime})`,
      0,
      304,
      { align: 'center' },
    )

    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(11).text(
      `Pass Code: ${attendee.passCode}   |   Event Code: ${event.code}   |   Status: Verified Checked-In`,
      0,
      368,
      { align: 'center' },
    )

    doc.fillColor('#6C828C').font('Helvetica').fontSize(10).text(
      `Issued ${new Date().toISOString().slice(0, 10)} • Verified by IAS Universal Attendance Platform`,
      0,
      h - 74,
      { align: 'center' },
    )

    doc.end()
  })
}

export function registerEventRoutes(app, deps) {
  const { loadDb, withDb, requireAuth, requireRole, appendAuditLog, broadcastEvent } = deps

  function logEventAudit(db, user, action, targetId, summary) {
    if (typeof appendAuditLog === 'function') {
      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId || null,
        action,
        category: 'Event',
        targetType: 'event',
        targetId,
        summary,
        details: { summary },
      })
    }
  }

  // List all events (supports ?type=&q=&code=)
  app.get('/api/events', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const typeFilter = String(req.query.type || 'all').toLowerCase()
    const q = String(req.query.q || '').trim().toLowerCase()
    const code = String(req.query.code || '').trim().toUpperCase()

    let list = events.map((e) => serializeEvent(e, req.user))
    if (typeFilter && typeFilter !== 'all') {
      list = list.filter((e) => e.type === typeFilter)
    }
    if (code) {
      list = list.filter((e) => e.code.toUpperCase() === code)
    }
    if (q) {
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.venue.toLowerCase().includes(q) ||
          e.code.toLowerCase().includes(q),
      )
    }

    res.json({ events: list })
  })

  // Create a new event / hackathon / occasion / workplace session
  app.post('/api/events', requireAuth, requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'), async (req, res) => {
    const body = req.body || {}
    const title = String(body.title || '').trim()
    if (!title) return res.status(400).json({ error: 'Event title is required.' })

    const validTypes = ['hackathon', 'conference', 'workplace', 'occasion', 'workshop']
    const type = validTypes.includes(body.type) ? body.type : 'conference'
    const code = String(body.code || makeJoinCode(title)).trim().toUpperCase().slice(0, 12)
    const tracks = Array.isArray(body.tracks) && body.tracks.length > 0
      ? body.tracks.map((t) => String(t).trim()).filter(Boolean)
      : ['Participant', 'VIP', 'Speaker', 'Staff']

    const evt = await withDb((db) => {
      const events = ensureEvents(db)
      const created = {
        id: 'evt-' + crypto.randomBytes(4).toString('hex'),
        code,
        title,
        type,
        venue: String(body.venue || req.user.campus || 'Main Venue').trim(),
        date: String(body.date || new Date().toISOString().slice(0, 10)),
        startTime: String(body.startTime || '09:00'),
        endTime: String(body.endTime || '17:00'),
        capacity: Math.max(5, Number(body.capacity) || 100),
        allowWalkIns: body.allowWalkIns !== false,
        tracks,
        description: String(body.description || '').trim(),
        createdBy: req.user.id,
        createdAt: new Date().toISOString(),
        attendees: [],
      }
      events.unshift(created)
      logEventAudit(db, req.user, 'event.created', created.id, `Created ${type} "${created.title}" (${created.code})`)
      return created
    })

    broadcastEvent?.('event.updated', { eventId: evt.id })
    res.status(201).json({ event: serializeEvent(evt, req.user) })
  })

  // Register / RSVP for an event
  app.post('/api/events/:id/register', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = events.find((e) => e.id === idOrCode || e.code.toUpperCase() === idOrCode.toUpperCase())
      if (!evt) return { error: 'Event not found.', status: 404 }

      evt.attendees = evt.attendees || []
      let reg = evt.attendees.find(
        (a) =>
          (a.userId && a.userId === req.user.id) ||
          (a.email && req.user.email && a.email.toLowerCase() === req.user.email.toLowerCase()),
      )

      if (!reg) {
        if (evt.attendees.length >= evt.capacity) {
          return { error: 'This event has reached full capacity.', status: 409 }
        }
        const passCode = makePassCode(evt.code)
        reg = {
          id: 'reg-' + crypto.randomBytes(4).toString('hex'),
          userId: req.user.id,
          name: String(req.body?.name || req.user.name || req.user.email),
          email: req.user.email,
          track: String(req.body?.track || evt.tracks?.[0] || 'Participant'),
          team: String(req.body?.team || '').trim(),
          passCode,
          passPayload: signPassPayload(evt.id, passCode),
          status: 'registered',
          registeredAt: new Date().toISOString(),
          checkedInAt: null,
        }
        evt.attendees.unshift(reg)
        logEventAudit(db, req.user, 'event.registered', evt.id, `Registered for "${evt.title}" as ${reg.track}`)
      }
      return { reg, evt }
    })

    if (result.error) return res.status(result.status).json({ error: result.error })
    broadcastEvent?.('event.updated', { eventId: result.evt.id })
    res.json({ registration: result.reg, event: serializeEvent(result.evt, req.user) })
  })

  // List attendees for an event (organizer / auditor)
  app.get('/api/events/:id/attendees', requireAuth, requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'), (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = events.find((e) => e.id === req.params.id || e.code.toUpperCase() === String(req.params.id).toUpperCase())
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    res.json({
      event: serializeEvent(evt, req.user),
      attendees: evt.attendees || [],
    })
  })

  // Check in attendee (self check-in, organizer toggle, passCode scan, or walk-in guest)
  app.post('/api/events/:id/checkin', requireAuth, async (req, res) => {
    if (req.user.role === 'auditor') {
      return res.status(403).json({ error: 'Auditor role is read-only.' })
    }
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const isOrganizer = ['supervisor', 'campus_admin', 'programme_admin', 'admin'].includes(req.user.role)

    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = events.find((e) => e.id === idOrCode || e.code.toUpperCase() === idOrCode.toUpperCase())
      if (!evt) return { error: 'Event not found.', status: 404 }

      evt.attendees = evt.attendees || []
      let attendee = null

      if (body.passCode) {
        const cleaned = String(body.passCode).trim().toUpperCase()
        attendee = evt.attendees.find(
          (a) => a.passCode.toUpperCase() === cleaned || a.passPayload === String(body.passCode).trim(),
        )
        if (!attendee) return { error: `Pass code "${cleaned}" not found for this event.`, status: 404 }
      } else if (body.attendeeId && isOrganizer) {
        attendee = evt.attendees.find((a) => a.id === body.attendeeId)
        if (!attendee) return { error: 'Attendee not found.', status: 404 }
      } else if ((body.walkInName || body.walkInEmail) && isOrganizer) {
        if (!evt.allowWalkIns) return { error: 'Walk-ins are disabled for this event.', status: 403 }
        const passCode = makePassCode(evt.code)
        attendee = {
          id: 'reg-' + crypto.randomBytes(4).toString('hex'),
          userId: null,
          name: String(body.walkInName || body.walkInEmail).trim(),
          email: String(body.walkInEmail || '').trim().toLowerCase(),
          track: String(body.track || 'Guest'),
          team: String(body.team || 'Walk-in').trim(),
          passCode,
          passPayload: signPassPayload(evt.id, passCode),
          status: 'checked_in',
          registeredAt: new Date().toISOString(),
          checkedInAt: new Date().toISOString(),
        }
        evt.attendees.unshift(attendee)
      } else {
        attendee = evt.attendees.find(
          (a) =>
            (a.userId && a.userId === req.user.id) ||
            (a.email && req.user.email && a.email.toLowerCase() === req.user.email.toLowerCase()),
        )
        if (!attendee) {
          if (!evt.allowWalkIns) return { error: 'Please register first before checking in.', status: 403 }
          const passCode = makePassCode(evt.code)
          attendee = {
            id: 'reg-' + crypto.randomBytes(4).toString('hex'),
            userId: req.user.id,
            name: req.user.name || req.user.email,
            email: req.user.email,
            track: String(body.track || evt.tracks?.[0] || 'Participant'),
            team: String(body.team || '').trim(),
            passCode,
            passPayload: signPassPayload(evt.id, passCode),
            status: 'checked_in',
            registeredAt: new Date().toISOString(),
            checkedInAt: new Date().toISOString(),
          }
          evt.attendees.unshift(attendee)
        }
      }

      if (body.toggle && attendee.status === 'checked_in' && isOrganizer) {
        attendee.status = 'registered'
        attendee.checkedInAt = null
      } else {
        attendee.status = 'checked_in'
        attendee.checkedInAt = attendee.checkedInAt || new Date().toISOString()
      }

      logEventAudit(db, req.user, 'event.checkin', evt.id, `${attendee.name} marked ${attendee.status} for "${evt.title}"`)
      return { attendee, evt }
    })

    if (result.error) return res.status(result.status).json({ error: result.error })
    broadcastEvent?.('event.updated', { eventId: result.evt.id, attendeeId: result.attendee.id })
    res.json({ attendee: result.attendee, event: serializeEvent(result.evt, req.user) })
  })

  // Export event attendance CSV
  app.get('/api/events/:id/export', requireAuth, requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'), (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = events.find((e) => e.id === req.params.id || e.code.toUpperCase() === String(req.params.id).toUpperCase())
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const rows = (evt.attendees || []).map((a) => ({
      event_code: evt.code,
      event_title: evt.title,
      event_type: evt.type,
      venue: evt.venue,
      date: evt.date,
      pass_code: a.passCode,
      attendee_name: a.name,
      email: a.email,
      track_badge: a.track,
      team_org: a.team || '',
      status: a.status,
      checked_in_at: a.checkedInAt || '',
    }))

    const watermark = `# Exported by ${req.user.name || req.user.email} (${req.user.email}) at ${new Date().toISOString()}\n`
    const csv = watermark + stringify(rows, { header: true })

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${evt.code.toLowerCase()}-attendance.csv"`)
    res.send(csv)
  })

  // Event / Hackathon Certificate of Attendance PDF
  app.get('/api/events/:id/certificate.pdf', requireAuth, async (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = events.find((e) => e.id === req.params.id || e.code.toUpperCase() === String(req.params.id).toUpperCase())
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const attendee = (evt.attendees || []).find(
      (a) =>
        (a.userId && a.userId === req.user.id) ||
        (a.email && req.user.email && a.email.toLowerCase() === req.user.email.toLowerCase()),
    )
    if (!attendee || attendee.status !== 'checked_in') {
      return res.status(403).json({ error: 'Check in to this event first to download your certificate.' })
    }

    const pdfBuf = await generateEventCertificatePdf({ event: evt, attendee })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${evt.code.toLowerCase()}-certificate.pdf"`)
    res.send(pdfBuf)
  })
}
