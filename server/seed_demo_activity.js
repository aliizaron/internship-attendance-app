import crypto from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DAY_NAMES,
  appendAuditLog,
  dayIndex,
  durationMinutes,
  ensureDbSchema,
  getOrCreateSession,
  hashStr,
  initialsOf,
  isoDate,
  loadDb,
  normalizeGeofenceConfig,
  pad2,
  timeStr,
  verifyAuditLogIntegrity,
  withDb,
} from './db.js'
import { hashPassword } from './auth.js'
import { ensureEvents } from './events.js'

const KIOSK_SECRET = process.env.KIOSK_SECRET || 'ias-dev-kiosk-secret-change-in-production'

function addDaysISO(baseISO, offsetDays) {
  const [y, m, d] = baseISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  return dt.toISOString().slice(0, 10)
}

function dayNameFromISO(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return DAY_NAMES[dayIndex(dt)]
}

function formatDayMonthYear(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function formatShortDateISO(dateISO) {
  const [y, m, d] = dateISO.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return dt.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

function signEventPassPayload(eventId, passCode) {
  const sig = crypto
    .createHmac('sha256', KIOSK_SECRET)
    .update(`evt|${eventId}|${passCode}`)
    .digest('base64url')
    .slice(0, 16)
  return `evt.${eventId}.${passCode}.${sig}`
}

function buildWorkedRecord({
  date,
  inTime,
  outTime,
  status,
  campus,
  method = 'QR scan',
  breakMinutes = 30,
  extraDay = false,
  halfDay = false,
  missingCheckout = false,
  note = undefined,
  reason = undefined,
}) {
  const gross = inTime && outTime ? durationMinutes(inTime, outTime, false) : 0
  const effectiveBreak = inTime && outTime ? Math.min(breakMinutes, Math.max(0, gross - 30)) : 0
  const worked = inTime && outTime ? Math.max(0, gross - effectiveBreak) : 0
  const rec = {
    date,
    in: inTime,
    out: outTime,
    status,
    campus,
    method,
    extraDay,
    halfDay: halfDay || status === 'half-day',
  }
  if (inTime && outTime) {
    rec.breakMinutes = effectiveBreak
    rec.grossWorkedMinutes = gross
    rec.workedMinutes = worked
  }
  if (missingCheckout) rec.missingCheckout = true
  if (note) rec.note = note
  if (reason) rec.reason = reason
  return rec
}

function buildHistoryRecordsForMember(member, todayISO, start30ISO, options = {}) {
  const records = []
  const cfgDays = member.days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
  const lateSet = new Set(options.lateOffsets || [])
  const excusedSet = new Set(options.excusedOffsets || [])
  const halfDaySet = new Set(options.halfDayOffsets || [])
  const absentSet = new Set(options.absentOffsets || [])
  const manualSet = new Set(options.manualOffsets || [])
  const missingCheckoutOffset = options.missingCheckoutOffset ?? null

  for (let offset = -29; offset <= -1; offset++) {
    const dateISO = addDaysISO(todayISO, offset)
    if (dateISO < start30ISO) continue
    const dName = dayNameFromISO(dateISO)
    if (!cfgDays.includes(dName)) continue

    const seed = hashStr(`${member.email}:${dateISO}`)

    if (excusedSet.has(offset)) {
      records.push({
        date: dateISO,
        in: null,
        out: null,
        status: 'excused',
        campus: member.campus,
        method: 'Approved leave',
        note: 'Approved leave recorded in schedule',
      })
      continue
    }

    if (absentSet.has(offset)) {
      records.push({
        date: dateISO,
        in: null,
        out: null,
        status: 'absent',
        campus: member.campus,
        method: null,
      })
      continue
    }

    if (missingCheckoutOffset === offset) {
      records.push({
        date: dateISO,
        in: '07:52',
        out: null,
        status: 'present',
        campus: member.campus,
        method: 'QR scan',
        missingCheckout: true,
      })
      continue
    }

    if (halfDaySet.has(offset)) {
      const inMin = 7 * 60 + 50 + (seed % 18)
      const outMin = inMin + 225 + (seed % 15)
      records.push(
        buildWorkedRecord({
          date: dateISO,
          inTime: timeStr(Math.floor(inMin / 60), inMin % 60),
          outTime: timeStr(Math.floor(outMin / 60), outMin % 60),
          status: 'half-day',
          campus: member.campus,
          method: 'QR scan',
          breakMinutes: 15,
          halfDay: true,
        }),
      )
      continue
    }

    if (lateSet.has(offset)) {
      const inMin = 8 * 60 + 22 + (seed % 38)
      const outMin = 16 * 60 + 25 + (seed % 35)
      records.push(
        buildWorkedRecord({
          date: dateISO,
          inTime: timeStr(Math.floor(inMin / 60), inMin % 60),
          outTime: timeStr(Math.floor(outMin / 60), outMin % 60),
          status: 'late',
          campus: member.campus,
          method: 'QR scan',
          breakMinutes: 30,
        }),
      )
      continue
    }

    const inMin = 7 * 60 + 38 + (seed % 32)
    const outMin = 16 * 60 + 18 + (seed % 46)
    const isManual = manualSet.has(offset)
    records.push(
      buildWorkedRecord({
        date: dateISO,
        inTime: timeStr(Math.floor(inMin / 60), inMin % 60),
        outTime: timeStr(Math.floor(outMin / 60), outMin % 60),
        status: 'present',
        campus: member.campus,
        method: isManual ? 'Manual' : seed % 11 === 0 ? 'Backup code' : 'QR scan',
        breakMinutes: 30 + (seed % 3) * 10,
        reason: isManual ? 'Kiosk offline fallback verified by supervisor' : undefined,
      }),
    )
  }

  return records
}

export async function seedDemoActivity() {
  // Load DB initially so schema and path are initialized
  loadDb()

  const summary = await withDb((db) => {
    ensureDbSchema(db)

    const now = new Date()
    const nowMs = now.getTime()
    const nowISO = now.toISOString()
    const todayISO = isoDate(now)
    const yesterdayISO = addDaysISO(todayISO, -1)
    const start30ISO = addDaysISO(todayISO, -30)
    const created30ISO = `${start30ISO}T08:00:00.000Z`
    const hoursAgo = (h) => new Date(nowMs - h * 3600 * 1000).toISOString()
    const minsAgo = (m) => new Date(nowMs - m * 60 * 1000).toISOString()

    // Preserve any existing super_admin (especially musinguziron21@gmail.com)
    const existingSuperAdmins = (db.users || []).filter((u) => u.role === 'super_admin')
    const primarySuperAdmin =
      existingSuperAdmins.find(
        (u) => String(u.email || '').toLowerCase() === 'musinguziron21@gmail.com',
      ) ||
      existingSuperAdmins[0] ||
      null

    const stats = {
      campusesAdded: 0,
      cohortsAdded: 0,
      usersAdded: 0,
      usersSkipped: 0,
      rosterAdded: 0,
      logbooksAdded: 0,
      requestsAdded: 0,
      queueAdded: 0,
      decisionsAdded: 0,
      eventsAdded: 0,
      auditAdded: 0,
    }

    // 1. Seed 2 Project Locations (campuses + displays + 30-day sessions)
    const locationSpecs = [
      {
        id: 'hq-central',
        slug: 'hq-central',
        code: 'HQ-01',
        name: 'Head Office · Central Hub',
        entrance: 'Main reception',
        address: 'Plot 12 Business Park',
        display: 'online',
        timezone: 'Africa/Kampala',
        minDaysPerWeek: 2,
        crossMidnight: false,
        geofence: normalizeGeofenceConfig(
          { enabled: false, lat: 0.3476, lng: 32.5825, radiusMeters: 250 },
          'hq-central',
        ),
        status: 'active',
        uptimePct: 99.8,
      },
      {
        id: 'ops-site',
        slug: 'ops-site',
        code: 'OPS-02',
        name: 'Regional Operations Site',
        entrance: 'Operations gate',
        address: '45 Industrial Way',
        display: 'online',
        timezone: 'Africa/Kampala',
        minDaysPerWeek: 2,
        crossMidnight: false,
        geofence: normalizeGeofenceConfig(
          { enabled: false, lat: 0.3136, lng: 32.5811, radiusMeters: 250 },
          'ops-site',
        ),
        status: 'active',
        uptimePct: 99.6,
      },
    ]

    if (!Array.isArray(db.campuses)) db.campuses = []
    if (!db.displays || typeof db.displays !== 'object') db.displays = {}
    if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}

    const newlyAddedCampuses = []
    for (const loc of locationSpecs) {
      let campus = db.campuses.find(
        (c) => c.slug === loc.slug || c.id === loc.id || c.code === loc.code,
      )
      if (!campus) {
        const { uptimePct, ...campusDoc } = loc
        campus = campusDoc
        db.campuses.push(campus)
        newlyAddedCampuses.push(campus)
        stats.campusesAdded += 1
      } else {
        campus.display = 'online'
      }

      const prevDisp = db.displays[loc.slug] || {}
      db.displays[loc.slug] = {
        site: loc.slug,
        siteName: loc.name,
        entrance: loc.entrance,
        status: 'online',
        lastHeartbeatAt: nowISO,
        lastRotationAt: nowISO,
        rotationNonce: Math.max(1, Number(prevDisp.rotationNonce || 0)),
        uptimePct: loc.uptimePct,
        missedChecks: 0,
        silenceAlert: false,
      }

      // Seed 30-day closed sessions on weekdays
      for (let offset = -29; offset <= -1; offset++) {
        const dISO = addDaysISO(todayISO, offset)
        const dName = dayNameFromISO(dISO)
        if (dName === 'Sun') continue
        const sKey = `${loc.slug}:${dISO}`
        if (!db.sessions[sKey]) {
          db.sessions[sKey] = {
            id: sKey,
            site: loc.slug,
            campusId: loc.slug,
            campus: loc.name,
            date: dISO,
            status: 'Closed',
            manualOpen: false,
            manualState: null,
            openedAt: `${dISO}T07:30:00.000Z`,
            openedBy: loc.slug === 'hq-central' ? 'ops.lead@project-ops.org' : 'field.lead@project-ops.org',
            cancelledAt: null,
            cancelledBy: null,
            cancelledReason: null,
            rolledUpAt: `${dISO}T17:15:00.000Z`,
            rolledUpBy: 'admin@project-ops.org',
            createdAt: `${dISO}T07:25:00.000Z`,
          }
        }
      }

      // Ensure today's session exists
      getOrCreateSession(db, loc.slug, todayISO, now)
      if (db.sessions[`${loc.slug}:${todayISO}`] && !db.sessions[`${loc.slug}:${todayISO}`].openedAt) {
        db.sessions[`${loc.slug}:${todayISO}`].openedAt = `${todayISO}T07:30:00.000Z`
        db.sessions[`${loc.slug}:${todayISO}`].openedBy =
          loc.slug === 'hq-central' ? 'ops.lead@project-ops.org' : 'field.lead@project-ops.org'
      }
    }

    // 2. Seed 2 Project Teams (cohorts)
    if (!Array.isArray(db.cohorts)) db.cohorts = []
    const cohortSpecs = [
      {
        id: 'cohort-q4-core-ops',
        name: 'Q4 Core Operations Team',
        campusId: 'hq-central',
        campus: 'Head Office · Central Hub',
        programme: 'Operations',
        startDate: start30ISO,
        endDate: '2027-03-31',
        minCommittedDays: 3,
        status: 'active',
        createdAt: created30ISO,
        createdBy: 'admin@project-ops.org',
      },
      {
        id: 'cohort-q4-eng-field',
        name: 'Q4 Engineering & Field Team',
        campusId: 'ops-site',
        campus: 'Regional Operations Site',
        programme: 'Engineering',
        startDate: start30ISO,
        endDate: '2027-03-31',
        minCommittedDays: 3,
        status: 'active',
        createdAt: created30ISO,
        createdBy: 'admin@project-ops.org',
      },
    ]

    const newlyAddedCohorts = []
    for (const coh of cohortSpecs) {
      const exists = db.cohorts.some(
        (c) => c.id === coh.id || String(c.name || '').toLowerCase() === coh.name.toLowerCase(),
      )
      if (!exists) {
        db.cohorts.push(coh)
        newlyAddedCohorts.push(coh)
        stats.cohortsAdded += 1
      }
    }

    // 3. Seed Users (1 Programme Admin, 2 Supervisors, 1 Auditor, 10 Active Members)
    // Never create a super_admin user.
    const staffPasswordHash = hashPassword('Lead@1234')
    const auditorPasswordHash = hashPassword('Audit@1234')
    const memberPasswordHash = hashPassword('Member@1234')
    const adminPasswordHash = hashPassword('Admin@1234')

    const staffSpecs = [
      {
        id: 'u-admin-ops',
        email: 'admin@project-ops.org',
        name: 'David Mugisha',
        role: 'programme_admin',
        campus: null,
        campusId: null,
        programme: 'Operations',
        phone: '+256 772 210 100',
        device: 'Chrome · macOS',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        passwordHash: adminPasswordHash,
      },
      {
        id: 'u-sup-ops',
        email: 'ops.lead@project-ops.org',
        name: 'Peter Okello',
        role: 'supervisor',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        programme: 'Operations',
        phone: '+256 772 210 101',
        device: 'Edge · Windows',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        passwordHash: staffPasswordHash,
      },
      {
        id: 'u-sup-field',
        email: 'field.lead@project-ops.org',
        name: 'Sarah Namukasa',
        role: 'supervisor',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        programme: 'Engineering',
        phone: '+256 772 210 102',
        device: 'Safari · iPadOS',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        passwordHash: staffPasswordHash,
      },
      {
        id: 'u-auditor-ops',
        email: 'audit@project-ops.org',
        name: 'Grace Nakato',
        role: 'auditor',
        campus: null,
        campusId: null,
        programme: 'Operations',
        phone: '+256 772 210 103',
        device: 'Firefox · Ubuntu',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        passwordHash: auditorPasswordHash,
      },
    ]

    const memberSpecs = [
      // 5 at Head Office · Central Hub (hq-central)
      {
        id: 'u-mem-01',
        rosterId: 'p-mem-01',
        email: 'daniel.ssemakula@project-ops.org',
        name: 'Daniel Ssemakula',
        programme: 'Data & Analytics',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        cohortId: 'cohort-q4-core-ops',
        studentRef: 'OPS-2026-0101',
        phone: '+256 772 301 001',
        device: 'Pixel 8 · Android',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { lateOffsets: [-19, -8], excusedOffsets: [-12], missingCheckoutOffset: -1 },
        today: { status: 'present', state: 'out', in: '07:48', out: '16:32', method: 'QR scan', flag: 'missing-checkout', held: false, breakMins: 35 },
      },
      {
        id: 'u-mem-02',
        rosterId: 'p-mem-02',
        email: 'brenda.namazzi@project-ops.org',
        name: 'Brenda Namazzi',
        programme: 'Product Design',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        cohortId: 'cohort-q4-core-ops',
        studentRef: 'OPS-2026-0102',
        phone: '+256 772 301 002',
        device: 'iPhone 15 · iOS',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { lateOffsets: [-14], halfDayOffsets: [-7] },
        today: { status: 'present', state: 'in', in: '07:55', out: null, method: 'QR scan', flag: '', held: false, activeBreak: true },
      },
      {
        id: 'u-mem-03',
        rosterId: 'p-mem-03',
        email: 'ivan.kato@project-ops.org',
        name: 'Ivan Kato',
        programme: 'Data & Analytics',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        cohortId: 'cohort-q4-core-ops',
        studentRef: 'OPS-2026-0103',
        phone: '+256 772 301 003',
        device: 'Galaxy S23 · Android',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { lateOffsets: [-22, -11], absentOffsets: [-16], manualOffsets: [-6] },
        today: { status: 'late', state: 'out', in: '08:48', out: '16:45', method: 'QR scan', flag: '', held: false, breakMins: 30 },
      },
      {
        id: 'u-mem-04',
        rosterId: 'p-mem-04',
        email: 'moses.opio@project-ops.org',
        name: 'Moses Opio',
        programme: 'Finance',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        cohortId: 'cohort-q4-core-ops',
        studentRef: 'OPS-2026-0104',
        phone: '+256 772 301 004',
        device: 'Redmi Note 13 · Android',
        days: ['Mon', 'Tue', 'Thu', 'Fri'],
        historyOpts: { excusedOffsets: [-10], lateOffsets: [-4] },
        today: { status: 'present', state: 'out', in: '07:44', out: '16:28', method: 'QR scan', flag: '', held: false, breakMins: 40 },
      },
      {
        id: 'u-mem-05',
        rosterId: 'p-mem-05',
        email: 'joel.wamala@project-ops.org',
        name: 'Joel Wamala',
        programme: 'Operations',
        campus: 'Head Office · Central Hub',
        campusId: 'hq-central',
        cohortId: 'cohort-q4-core-ops',
        studentRef: 'OPS-2026-0105',
        phone: '+256 772 301 005',
        device: 'OnePlus 12 · Android',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { halfDayOffsets: [-15], lateOffsets: [-9] },
        today: { status: 'half-day', state: 'out', in: '08:04', out: '11:52', method: 'QR scan', flag: '', held: false, breakMins: 15, halfDay: true },
      },
      // 5 at Regional Operations Site (ops-site)
      {
        id: 'u-mem-06',
        rosterId: 'p-mem-06',
        email: 'prossy.nalule@project-ops.org',
        name: 'Prossy Nalule',
        programme: 'Engineering',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        cohortId: 'cohort-q4-eng-field',
        studentRef: 'OPS-2026-0201',
        phone: '+256 772 302 001',
        device: 'Pixel 7a · Android',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { lateOffsets: [-18], excusedOffsets: [-5] },
        today: { status: 'present', state: 'out', in: '07:51', out: '16:40', method: 'QR scan', flag: '', held: false, breakMins: 30 },
      },
      {
        id: 'u-mem-07',
        rosterId: 'p-mem-07',
        email: 'ritah.apili@project-ops.org',
        name: 'Ritah Apili',
        programme: 'Engineering',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        cohortId: 'cohort-q4-eng-field',
        studentRef: 'OPS-2026-0202',
        phone: '+256 772 302 002',
        device: 'iPhone 14 · iOS',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { manualOffsets: [-6], lateOffsets: [-13] },
        today: { status: 'present', state: 'in', in: '08:02', out: null, method: 'QR scan', flag: '', held: false, breakMins: 30 },
      },
      {
        id: 'u-mem-08',
        rosterId: 'p-mem-08',
        email: 'samuel.tumwine@project-ops.org',
        name: 'Samuel Tumwine',
        programme: 'Product Design',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        cohortId: 'cohort-q4-eng-field',
        studentRef: 'OPS-2026-0203',
        phone: '+256 772 302 003',
        device: 'Tecno Camon 30 · Android',
        days: ['Mon', 'Tue', 'Wed', 'Thu'],
        historyOpts: { lateOffsets: [-21, -3], absentOffsets: [-11] },
        today: { status: 'late', state: 'out', in: '08:31', out: '16:50', method: 'Backup code', flag: '', held: false, breakMins: 30 },
      },
      {
        id: 'u-mem-09',
        rosterId: 'p-mem-09',
        email: 'faith.birungi@project-ops.org',
        name: 'Faith Birungi',
        programme: 'Marketing',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        cohortId: 'cohort-q4-eng-field',
        studentRef: 'OPS-2026-0204',
        phone: '+256 772 302 004',
        device: 'iPhone 13 · iOS',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { halfDayOffsets: [-17] },
        today: { status: 'excused', state: 'none', in: null, out: null, method: 'Approved leave', flag: '', held: false },
      },
      {
        id: 'u-mem-10',
        rosterId: 'p-mem-10',
        email: 'rebecca.akello@project-ops.org',
        name: 'Rebecca Akello',
        programme: 'Engineering',
        campus: 'Regional Operations Site',
        campusId: 'ops-site',
        cohortId: 'cohort-q4-eng-field',
        studentRef: 'OPS-2026-0205',
        phone: '+256 772 302 005',
        device: 'Google Pixel 6 · Android',
        days: ['Tue', 'Wed', 'Thu', 'Fri'],
        historyOpts: { lateOffsets: [-16], excusedOffsets: [-9] },
        today: { status: 'absent', state: 'none', in: null, out: null, method: null, flag: 'device', held: true },
      },
    ]

    if (!Array.isArray(db.users)) db.users = []
    if (!Array.isArray(db.roster)) db.roster = []
    if (!db.todayByUser || typeof db.todayByUser !== 'object') db.todayByUser = {}
    if (!db.recordsByUser || typeof db.recordsByUser !== 'object') db.recordsByUser = {}
    if (!db.scheduleVersionsByUser || typeof db.scheduleVersionsByUser !== 'object') db.scheduleVersionsByUser = {}
    if (!db.breaksByUser || typeof db.breaksByUser !== 'object') db.breaksByUser = {}
    if (!Array.isArray(db.checkEvents)) db.checkEvents = []

    const newlyAddedUsers = []

    const upsertStaffOrMember = (spec, isMember) => {
      if (spec.role === 'super_admin') {
        throw new Error('Refusing to create a super_admin user; sole super_admin must remain untouched.')
      }
      const normEmail = spec.email.toLowerCase()
      const existing = db.users.find((u) => String(u.email || '').toLowerCase() === normEmail)
      if (existing) {
        stats.usersSkipped += 1
        return existing
      }

      const initials = initialsOf(spec.name)
      const userDoc = {
        id: spec.id,
        rosterId: isMember ? spec.rosterId : null,
        email: normEmail,
        name: spec.name,
        firstName: spec.name.split(/\s+/)[0] || spec.name,
        initials,
        role: isMember ? 'internee' : spec.role,
        campus: spec.campus,
        campusId: spec.campusId,
        programme: spec.programme,
        phone: spec.phone,
        studentRef: isMember ? spec.studentRef : null,
        cohortId: isMember ? spec.cohortId : null,
        device: spec.device,
        deviceId: `dev-${spec.id}`,
        deviceApproved: true,
        deviceApprovedAt: start30ISO,
        deviceRemovalRequested: false,
        days: [...spec.days],
        pendingSchedule: null,
        onboarded: true,
        startedAt: start30ISO,
        endedAt: isMember ? '2027-03-31' : null,
        emailVerified: true,
        consentVersion: db.systemConfig?.privacyNoticeVersion || 'v1.0',
        consentAcceptedAt: created30ISO,
        notificationPrefs: { muteReminders: false },
        status: 'active',
        passwordHash: spec.passwordHash,
        createdAt: created30ISO,
        lastLoginAt: hoursAgo(isMember ? 3 : 1),
      }
      db.users.push(userDoc)
      newlyAddedUsers.push(userDoc)
      stats.usersAdded += 1

      if (!db.todayByUser[userDoc.id]) {
        db.todayByUser[userDoc.id] = {
          date: todayISO,
          status: 'none',
          in: null,
          out: null,
          late: false,
          campus: userDoc.campus,
          method: null,
        }
      }
      if (!Array.isArray(db.recordsByUser[userDoc.id])) {
        db.recordsByUser[userDoc.id] = []
      }
      if (!Array.isArray(db.scheduleVersionsByUser[userDoc.id])) {
        db.scheduleVersionsByUser[userDoc.id] = [
          {
            id: `sv-${userDoc.id}-1`,
            days: [...userDoc.days],
            effectiveFrom: start30ISO,
            label: formatDayMonthYear(start30ISO),
            status: 'Active',
            createdAt: created30ISO,
            createdBy: normEmail,
          },
        ]
      }
      return userDoc
    }

    const staffMap = {}
    for (const s of staffSpecs) {
      staffMap[s.email] = upsertStaffOrMember(s, false)
    }

    const memberMap = {}
    for (let i = 0; i < memberSpecs.length; i++) {
      const m = memberSpecs[i]
      const userDoc = upsertStaffOrMember({ ...m, role: 'internee', passwordHash: memberPasswordHash }, true)
      memberMap[m.email] = userDoc

      // Add a historical superseded schedule version for 2 members
      if (
        (m.email === 'ivan.kato@project-ops.org' || m.email === 'rebecca.akello@project-ops.org') &&
        Array.isArray(db.scheduleVersionsByUser[userDoc.id]) &&
        db.scheduleVersionsByUser[userDoc.id].length === 1
      ) {
        const changeISO = addDaysISO(todayISO, -14)
        const approver = m.campusId === 'hq-central' ? staffMap['ops.lead@project-ops.org'] : staffMap['field.lead@project-ops.org']
        db.scheduleVersionsByUser[userDoc.id] = [
          {
            id: `sv-${userDoc.id}-1`,
            days: ['Mon', 'Thu'],
            effectiveFrom: start30ISO,
            label: formatDayMonthYear(start30ISO),
            status: 'Superseded',
            createdAt: created30ISO,
            createdBy: userDoc.email,
          },
          {
            id: `sv-${userDoc.id}-2`,
            days: [...m.days],
            effectiveFrom: changeISO,
            label: formatDayMonthYear(changeISO),
            status: 'Active',
            createdAt: `${changeISO}T08:15:00.000Z`,
            createdBy: userDoc.email,
            approvedBy: approver?.email || 'ops.lead@project-ops.org',
            approvedById: approver?.id || null,
            approvedAt: `${changeISO}T09:00:00.000Z`,
          },
        ]
      }

      // Populate 30-day attendance records if user has none yet
      if (db.recordsByUser[userDoc.id].length === 0) {
        const hist = buildHistoryRecordsForMember(m, todayISO, start30ISO, m.historyOpts)
        const t = m.today

        if (t.state === 'in' || t.state === 'out') {
          const todayRec = buildWorkedRecord({
            date: todayISO,
            inTime: t.in,
            outTime: t.out,
            status: t.status,
            campus: m.campus,
            method: t.method,
            breakMinutes: t.breakMins || 0,
            halfDay: Boolean(t.halfDay),
          })
          hist.push(todayRec)
        } else if (t.status === 'excused') {
          hist.push({
            date: todayISO,
            in: null,
            out: null,
            status: 'excused',
            campus: m.campus,
            method: 'Approved leave',
            note: 'Approved full-day leave',
          })
        }

        db.recordsByUser[userDoc.id] = hist.sort((a, b) => (a.date < b.date ? -1 : 1))

        // Synchronize todayByUser
        db.todayByUser[userDoc.id] = {
          date: todayISO,
          status: t.state,
          in: t.in,
          out: t.out,
          late: t.status === 'late',
          halfDay: Boolean(t.halfDay),
          campus: m.campus,
          method: t.method,
          breakMinutes: t.breakMins || 0,
        }

        // Populate breaksByUser for completed workdays + today
        if (!Array.isArray(db.breaksByUser[userDoc.id])) db.breaksByUser[userDoc.id] = []
        const recentWorked = hist.filter((r) => r.date >= addDaysISO(todayISO, -6) && r.in && r.out)
        for (const r of recentWorked) {
          const brkMins = r.breakMinutes || 30
          db.breaksByUser[userDoc.id].push({
            id: `brk-${userDoc.id}-${r.date}`,
            userId: userDoc.id,
            date: r.date,
            label: 'Lunch',
            startTime: '12:30',
            endTime: timeStr(12 + Math.floor((30 + brkMins) / 60), (30 + brkMins) % 60),
            startedAt: `${r.date}T09:30:00.000Z`,
            endedAt: `${r.date}T${pad2(9 + Math.floor((30 + brkMins) / 60))}:${pad2((30 + brkMins) % 60)}:00.000Z`,
            durationMinutes: brkMins,
          })
        }
        if (t.activeBreak) {
          const activeBrk = {
            id: `brk-${userDoc.id}-active`,
            userId: userDoc.id,
            date: todayISO,
            label: 'Afternoon Break',
            startTime: '15:10',
            endTime: null,
            startedAt: minsAgo(18),
            endedAt: null,
            durationMinutes: 0,
          }
          db.breaksByUser[userDoc.id].push(activeBrk)
          db.todayByUser[userDoc.id].activeBreak = activeBrk
        }

        // Populate checkEvents over the last 14 days for metrics & audit evidence
        for (const r of hist) {
          if (r.date < addDaysISO(todayISO, -14)) continue
          if (!r.in) continue
          const method = r.method || 'QR scan'
          if (method === 'Manual') continue
          const inCeId = `ce-seed-${userDoc.id}-${r.date}-in`
          if (!db.checkEvents.some((e) => e.id === inCeId)) {
            db.checkEvents.push({
              id: inCeId,
              userId: userDoc.id,
              personId: userDoc.rosterId,
              date: r.date,
              mode: 'in',
              method,
              site: m.campusId,
              campus: m.campus,
              deviceId: userDoc.deviceId,
              snapshot_name: userDoc.name,
              snapshot_campus: m.campus,
              snapshot_phone: m.phone,
              serverTime: `${r.date}T${r.in}:00.000Z`,
              atTime: r.in,
              processingSeconds: 7 + (hashStr(inCeId) % 9),
              riskScore: 0,
              flags: [],
              outcome: 'check-in',
            })
          }
          if (r.out) {
            const outCeId = `ce-seed-${userDoc.id}-${r.date}-out`
            if (!db.checkEvents.some((e) => e.id === outCeId)) {
              db.checkEvents.push({
                id: outCeId,
                userId: userDoc.id,
                personId: userDoc.rosterId,
                date: r.date,
                mode: 'out',
                method,
                site: m.campusId,
                campus: m.campus,
                deviceId: userDoc.deviceId,
                snapshot_name: userDoc.name,
                snapshot_campus: m.campus,
                snapshot_phone: m.phone,
                serverTime: `${r.date}T${r.out}:00.000Z`,
                atTime: r.out,
                processingSeconds: 7 + (hashStr(outCeId) % 8),
                riskScore: 0,
                flags: [],
                outcome: 'check-out',
              })
            }
          }
        }
      }

      // Ensure roster row exists
      const rosterExists = db.roster.some(
        (r) => r.userId === userDoc.id || r.id === (userDoc.rosterId || m.rosterId),
      )
      if (!rosterExists) {
        const t = m.today
        db.roster.push({
          id: userDoc.rosterId || m.rosterId,
          userId: userDoc.id,
          name: userDoc.name,
          email: userDoc.email,
          phone: userDoc.phone,
          studentRef: userDoc.studentRef,
          cohortId: userDoc.cohortId,
          programme: userDoc.programme,
          campus: userDoc.campus,
          campusId: userDoc.campusId,
          initials: userDoc.initials,
          status: t.status,
          in: t.in,
          out: t.out,
          method: t.method === 'QR scan' ? 'QR' : t.method === 'Backup code' ? 'Code' : t.method,
          flag: t.flag || '',
          held: Boolean(t.held),
          days: [...userDoc.days],
          device: userDoc.device,
          deviceApproved: userDoc.deviceApproved,
          startedAt: userDoc.startedAt,
          endedAt: userDoc.endedAt,
        })
        stats.rosterAdded += 1
      }
    }

    // 4. Seed Logbooks (approved, submitted, needs revision)
    if (!Array.isArray(db.logbooks)) db.logbooks = []
    const opsSup = staffMap['ops.lead@project-ops.org']
    const fieldSup = staffMap['field.lead@project-ops.org']
    const logbookSpecs = [
      {
        id: 'lb-seed-01',
        user: memberMap['daniel.ssemakula@project-ops.org'],
        date: addDaysISO(todayISO, -18),
        title: 'KPI Telemetry Pipeline Normalization',
        summary: 'Cleaned 45k historical attendance timestamps and built daily SQL rollup views.',
        skills: ['SQL', 'Data Cleaning', 'PostgreSQL'],
        hours: 8,
        blockers: '',
        learnings: 'Window functions cut daily cohort aggregation runtime by 60%.',
        status: 'approved',
        feedback: 'Clean pipeline documentation and verified query timings.',
        reviewer: opsSup,
      },
      {
        id: 'lb-seed-02',
        user: memberMap['brenda.namazzi@project-ops.org'],
        date: addDaysISO(todayISO, -14),
        title: 'Kiosk Check-in Accessibility Audit',
        summary: 'Reviewed high-contrast QR display layouts and mobile scanner error states.',
        skills: ['Figma', 'UX Research', 'WCAG AA'],
        hours: 7.5,
        blockers: '',
        learnings: 'Larger touch targets reduce morning check-in queue time.',
        status: 'approved',
        feedback: 'Approved for sprint showcase.',
        reviewer: opsSup,
      },
      {
        id: 'lb-seed-03',
        user: memberMap['prossy.nalule@project-ops.org'],
        date: addDaysISO(todayISO, -10),
        title: 'Edge Scanner Offline Queue Sync',
        summary: 'Tested IndexedDB queue replay under intermittent site Wi-Fi connectivity.',
        skills: ['Node.js', 'Service Workers', 'Testing'],
        hours: 8,
        blockers: '',
        learnings: 'Idempotency keys prevent duplicate attendance entries on reconnect.',
        status: 'approved',
        feedback: 'Solid verification report.',
        reviewer: fieldSup,
      },
      {
        id: 'lb-seed-04',
        user: memberMap['moses.opio@project-ops.org'],
        date: addDaysISO(todayISO, -7),
        title: 'Monthly Stipend & Hours Reconciliation',
        summary: 'Reconciled logged member hours against approved leave and holiday schedules.',
        skills: ['Financial Ops', 'Spreadsheets', 'Compliance'],
        hours: 8,
        blockers: '',
        learnings: 'Automated break deductions align timesheets with payroll rules.',
        status: 'approved',
        feedback: 'Reconciliation sheet signed off.',
        reviewer: opsSup,
      },
      {
        id: 'lb-seed-05',
        user: memberMap['ritah.apili@project-ops.org'],
        date: addDaysISO(todayISO, -5),
        title: 'Gateway TLS & Webhook Signature Verification',
        summary: 'Implemented HMAC verification test fixtures for outbound webhook alerts.',
        skills: ['Security', 'Node.js', 'HMAC'],
        hours: 8,
        blockers: '',
        learnings: 'Constant-time buffer comparisons eliminate timing side channels.',
        status: 'approved',
        feedback: 'Excellent security hygiene.',
        reviewer: fieldSup,
      },
      {
        id: 'lb-seed-06',
        user: memberMap['joel.wamala@project-ops.org'],
        date: addDaysISO(todayISO, -4),
        title: 'Reception Kiosk Hardware Maintenance Log',
        summary: 'Calibrated tablet brightness schedules and verified 60-second QR rotation drift.',
        skills: ['Operations', 'Hardware Ops', 'Monitoring'],
        hours: 7.5,
        blockers: '',
        learnings: 'NTP sync keeps backup TOTP codes aligned within 1 second.',
        status: 'approved',
        feedback: 'Verified at HQ-01 terminal.',
        reviewer: opsSup,
      },
      {
        id: 'lb-seed-07',
        user: memberMap['faith.birungi@project-ops.org'],
        date: addDaysISO(todayISO, -3),
        title: 'Stakeholder Summit Communications Kit',
        summary: 'Drafted attendee onboarding emails and pre-event registration QR pass guides.',
        skills: ['Communications', 'Event Ops', 'Copywriting'],
        hours: 7,
        blockers: '',
        learnings: 'Pre-issued pass codes speed up registration desk throughput.',
        status: 'approved',
        feedback: 'Ready for distribution once summit is approved.',
        reviewer: fieldSup,
      },
      {
        id: 'lb-seed-08',
        user: memberMap['daniel.ssemakula@project-ops.org'],
        date: yesterdayISO,
        title: 'Q4 Attendance Variance Cohort Report',
        summary: 'Prepared weekly punctuality breakdown across HQ-01 and OPS-02 project teams.',
        skills: ['Analytics', 'Reporting', 'CSV/PDF'],
        hours: 8,
        blockers: 'Pending supervisor confirmation on late evening check-out.',
        learnings: 'Cohort-level rollups highlight morning peak bottlenecks.',
        status: 'submitted',
        feedback: '',
        reviewer: null,
      },
      {
        id: 'lb-seed-09',
        user: memberMap['samuel.tumwine@project-ops.org'],
        date: yesterdayISO,
        title: 'Event Pass Badge Print Layout',
        summary: 'Designed responsive A6 badge templates and QR framing for workshop walk-ins.',
        skills: ['Product Design', 'Print Spec', 'SVG'],
        hours: 7.5,
        blockers: '',
        learnings: 'Quiet-zone padding around QR SVG improves low-light scanning.',
        status: 'submitted',
        feedback: '',
        reviewer: null,
      },
      {
        id: 'lb-seed-10',
        user: memberMap['prossy.nalule@project-ops.org'],
        date: todayISO,
        title: 'Kiosk Heartbeat Alert Threshold Tuning',
        summary: 'Benchmarked 30-second heartbeat intervals against 5-minute silence alert rules.',
        skills: ['Reliability', 'Monitoring', 'SSE'],
        hours: 8,
        blockers: '',
        learnings: 'Grace windows prevent false offline alerts during router handoffs.',
        status: 'submitted',
        feedback: '',
        reviewer: null,
      },
      {
        id: 'lb-seed-11',
        user: memberMap['ivan.kato@project-ops.org'],
        date: addDaysISO(todayISO, -2),
        title: 'ETL Latency Benchmark Draft',
        summary: 'Profiled batch ingestion timings for weekly PDF export generation.',
        skills: ['Performance', 'ETL'],
        hours: 6.5,
        blockers: 'Need production row sample from Q4 Operations cohort.',
        learnings: 'Streaming PDF buffers lowers peak memory usage.',
        status: 'revision',
        feedback: 'Please attach before/after millisecond metrics and list tested dataset sizes.',
        reviewer: opsSup,
      },
      {
        id: 'lb-seed-12',
        user: memberMap['rebecca.akello@project-ops.org'],
        date: addDaysISO(todayISO, -2),
        title: 'Field Sensor Calibration Notes',
        summary: 'Logged field terminal battery telemetry and scan response checks.',
        skills: ['Field Ops', 'Hardware'],
        hours: 7,
        blockers: 'Swapped damaged handset earlier today.',
        learnings: 'Keep spare power packs at OPS-02 gate.',
        status: 'revision',
        feedback: 'Include serial tag for the replacement unit and attach gate inspection checklist.',
        reviewer: fieldSup,
      },
    ]

    for (const lb of logbookSpecs) {
      if (!lb.user || db.logbooks.some((e) => e.id === lb.id)) continue
      const ts = `${lb.date}T16:45:00.000Z`
      const reviewedAt = lb.reviewer ? `${addDaysISO(lb.date, 1)}T09:15:00.000Z` : null
      db.logbooks.push({
        id: lb.id,
        userId: lb.user.id,
        personId: lb.user.rosterId || null,
        internName: lb.user.name,
        studentRef: lb.user.studentRef || lb.user.id,
        campus: lb.user.campus,
        campusId: lb.user.campusId,
        programme: lb.user.programme,
        date: lb.date,
        title: lb.title,
        summary: lb.summary,
        tasks: lb.summary,
        skills: lb.skills,
        skillTags: lb.skills,
        hours: lb.hours,
        blockers: lb.blockers,
        learnings: lb.learnings,
        status: lb.status,
        feedback: lb.feedback,
        reviewedById: lb.reviewer?.id || null,
        reviewedBy: lb.reviewer?.name || null,
        reviewedByEmail: lb.reviewer?.email || null,
        reviewedAt,
        signedOffAt: lb.status === 'approved' ? reviewedAt : null,
        submittedAt: ts,
        createdAt: ts,
        updatedAt: reviewedAt || ts,
      })
      stats.logbooksAdded += 1
    }

    // 5. Seed Requests, Queue (3 pending exceptions), Decisions (2 resolved), Flags & CheckEvent for held scan
    if (!Array.isArray(db.requests)) db.requests = []
    if (!Array.isArray(db.queue)) db.queue = []
    if (!Array.isArray(db.decisions)) db.decisions = []
    if (!Array.isArray(db.flags)) db.flags = []
    if (!Array.isArray(db.satisfactionRatings)) db.satisfactionRatings = []
    if (!Array.isArray(db.notifications)) db.notifications = []

    const m1 = memberMap['daniel.ssemakula@project-ops.org']
    const m2 = memberMap['brenda.namazzi@project-ops.org']
    const m3 = memberMap['ivan.kato@project-ops.org']
    const m4 = memberMap['moses.opio@project-ops.org']
    const m6 = memberMap['prossy.nalule@project-ops.org']
    const m7 = memberMap['ritah.apili@project-ops.org']
    const m10 = memberMap['rebecca.akello@project-ops.org']

    // Held scan checkEvent for Rebecca Akello (Exception #2)
    const heldCeId = 'ce-seed-held-rebecca-today'
    if (m10 && !db.checkEvents.some((e) => e.id === heldCeId)) {
      db.checkEvents.push({
        id: heldCeId,
        userId: m10.id,
        personId: m10.rosterId,
        date: todayISO,
        mode: 'in',
        method: 'QR scan',
        site: 'ops-site',
        campus: 'Regional Operations Site',
        deviceId: 'dev-samsung-a54-rk',
        snapshot_name: m10.name,
        snapshot_campus: m10.campus,
        snapshot_phone: m10.phone,
        serverTime: `${todayISO}T07:58:00.000Z`,
        atTime: '07:58',
        processingSeconds: 11,
        riskScore: 65,
        flags: ['new_device'],
        outcome: 'held',
      })
    }

    const pendingRequests = [
      {
        request: {
          id: 'r-seed-exc-01',
          userId: m1.id,
          personId: m1.rosterId,
          name: m1.name,
          initials: m1.initials,
          campus: m1.campus,
          campusId: m1.campusId,
          type: 'Correction',
          date: formatShortDateISO(yesterdayISO),
          isoDate: yesterdayISO,
          startDate: yesterdayISO,
          endDate: yesterdayISO,
          dates: [yesterdayISO],
          detail: 'Missing check-out',
          status: 'open',
          note: 'Remained in server room during deployment handoff and exited via side gate after kiosk closed.',
          correctedTime: '17:15',
          createdAt: hoursAgo(14),
          queueId: 'q-seed-exc-01',
        },
        queue: {
          id: 'q-seed-exc-01',
          requestId: 'r-seed-exc-01',
          personId: m1.rosterId,
          userId: m1.id,
          name: m1.name,
          initials: m1.initials,
          campus: m1.campus,
          campusId: m1.campusId,
          category: 'Missing check-out',
          issue: 'Missing check-out',
          requested: `Fix check-out · ${formatShortDateISO(yesterdayISO)} 17:15`,
          reason: 'Remained in server room during deployment handoff and exited via side gate after kiosk closed.',
          requestType: 'Correction',
          targetDate: yesterdayISO,
          startDate: yesterdayISO,
          endDate: yesterdayISO,
          dates: [yesterdayISO],
          correctedOut: '17:15',
          correctedTime: '17:15',
          status: 'pending',
          createdAt: hoursAgo(14),
        },
      },
      {
        request: {
          id: 'r-seed-exc-02',
          userId: m10.id,
          personId: m10.rosterId,
          name: m10.name,
          initials: m10.initials,
          campus: m10.campus,
          campusId: m10.campusId,
          type: 'Device',
          date: formatShortDateISO(todayISO),
          isoDate: todayISO,
          startDate: todayISO,
          endDate: todayISO,
          dates: [todayISO],
          detail: 'New device',
          status: 'open',
          note: 'Replaced damaged field handset with Samsung Galaxy A54.',
          correctedTime: null,
          createdAt: hoursAgo(4),
          queueId: 'q-seed-exc-02',
        },
        queue: {
          id: 'q-seed-exc-02',
          requestId: 'r-seed-exc-02',
          checkEventId: heldCeId,
          personId: m10.rosterId,
          userId: m10.id,
          name: m10.name,
          initials: m10.initials,
          campus: m10.campus,
          campusId: m10.campusId,
          category: 'New device',
          issue: 'New device',
          requested: 'Approve device · Samsung Galaxy A54 (07:58)',
          reason: 'Replaced damaged field handset with Samsung Galaxy A54.',
          requestType: 'Device',
          pendingDeviceId: 'dev-samsung-a54-rk',
          pendingDeviceLabel: 'Samsung Galaxy A54 · Android',
          mode: 'in',
          atTime: '07:58',
          targetDate: todayISO,
          riskScore: 65,
          flags: ['new_device'],
          held: true,
          status: 'pending',
          createdAt: hoursAgo(4),
        },
      },
      {
        request: {
          id: 'r-seed-exc-03',
          userId: m3.id,
          personId: m3.rosterId,
          name: m3.name,
          initials: m3.initials,
          campus: m3.campus,
          campusId: m3.campusId,
          type: 'Correction',
          date: formatShortDateISO(todayISO),
          isoDate: todayISO,
          startDate: todayISO,
          endDate: todayISO,
          dates: [todayISO],
          detail: 'Marked late by mistake',
          status: 'open',
          note: 'Arrived at main reception at 08:10 for client briefing before scanning at 08:48.',
          correctedTime: '08:10',
          createdAt: hoursAgo(2),
          queueId: 'q-seed-exc-03',
        },
        queue: {
          id: 'q-seed-exc-03',
          requestId: 'r-seed-exc-03',
          personId: m3.rosterId,
          userId: m3.id,
          name: m3.name,
          initials: m3.initials,
          campus: m3.campus,
          campusId: m3.campusId,
          category: 'Marked late by mistake',
          issue: 'Late',
          requested: `Present instead of Late · ${formatShortDateISO(todayISO)} 08:10`,
          reason: 'Arrived at main reception at 08:10 for client briefing before scanning at 08:48.',
          requestType: 'Correction',
          targetDate: todayISO,
          startDate: todayISO,
          endDate: todayISO,
          dates: [todayISO],
          correctedIn: '08:10',
          correctedTime: '08:10',
          status: 'pending',
          createdAt: hoursAgo(2),
        },
      },
    ]

    for (const pair of pendingRequests) {
      if (!db.requests.some((r) => r.id === pair.request.id)) {
        db.requests.push(pair.request)
        stats.requestsAdded += 1
      }
      if (!db.queue.some((q) => q.id === pair.queue.id)) {
        db.queue.push(pair.queue)
        stats.queueAdded += 1
      }
    }

    // 2 Historical resolved requests + decisions
    const leaveDateISO = addDaysISO(todayISO, -10)
    const manualDateISO = addDaysISO(todayISO, -6)
    const historicalResolved = [
      {
        request: {
          id: 'r-seed-res-01',
          userId: m4.id,
          personId: m4.rosterId,
          name: m4.name,
          initials: m4.initials,
          campus: m4.campus,
          campusId: m4.campusId,
          type: 'Leave',
          date: formatShortDateISO(leaveDateISO),
          isoDate: leaveDateISO,
          startDate: leaveDateISO,
          endDate: leaveDateISO,
          dates: [leaveDateISO],
          detail: 'Full day',
          status: 'resolved',
          resolution: 'approved',
          decisionReason: 'Approved medical appointment',
          decisionNote: 'Leave verified against medical slip.',
          decidedById: opsSup.id,
          decidedBy: opsSup.name,
          decidedByEmail: opsSup.email,
          decidedAt: `${addDaysISO(leaveDateISO, -1)}T15:20:00.000Z`,
          note: 'Scheduled outpatient checkup.',
          correctedTime: null,
          createdAt: `${addDaysISO(leaveDateISO, -2)}T10:00:00.000Z`,
          queueId: 'q-seed-res-01',
        },
        decision: {
          id: 'd-seed-01',
          queueId: 'q-seed-res-01',
          personId: m4.rosterId,
          userId: m4.id,
          campus: m4.campus,
          campusId: m4.campusId,
          requestId: 'r-seed-res-01',
          approve: true,
          reason: 'Approved medical appointment',
          note: 'Leave verified against medical slip.',
          correctedTime: null,
          decidedById: opsSup.id,
          decidedBy: opsSup.name,
          decidedByEmail: opsSup.email,
          at: '15:20',
          createdAt: `${addDaysISO(leaveDateISO, -1)}T15:20:00.000Z`,
        },
      },
      {
        request: {
          id: 'r-seed-res-02',
          userId: m7.id,
          personId: m7.rosterId,
          name: m7.name,
          initials: m7.initials,
          campus: m7.campus,
          campusId: m7.campusId,
          type: 'Correction',
          date: formatShortDateISO(manualDateISO),
          isoDate: manualDateISO,
          startDate: manualDateISO,
          endDate: manualDateISO,
          dates: [manualDateISO],
          detail: 'Kiosk offline fallback',
          status: 'resolved',
          resolution: 'approved',
          decisionReason: 'Verified with site supervisor',
          decisionNote: 'Gate power outage confirmed at 07:50.',
          decidedById: fieldSup.id,
          decidedBy: fieldSup.name,
          decidedByEmail: fieldSup.email,
          decidedAt: `${manualDateISO}T10:05:00.000Z`,
          note: 'Gate kiosk restarted during check-in window.',
          correctedTime: '07:55',
          createdAt: `${manualDateISO}T08:30:00.000Z`,
          queueId: 'q-seed-res-02',
        },
        decision: {
          id: 'd-seed-02',
          queueId: 'q-seed-res-02',
          personId: m7.rosterId,
          userId: m7.id,
          campus: m7.campus,
          campusId: m7.campusId,
          requestId: 'r-seed-res-02',
          approve: true,
          reason: 'Verified with site supervisor',
          note: 'Gate power outage confirmed at 07:50.',
          correctedTime: '07:55',
          decidedById: fieldSup.id,
          decidedBy: fieldSup.name,
          decidedByEmail: fieldSup.email,
          at: '10:05',
          createdAt: `${manualDateISO}T10:05:00.000Z`,
        },
      },
    ]

    for (const item of historicalResolved) {
      if (!db.requests.some((r) => r.id === item.request.id)) {
        db.requests.push(item.request)
        stats.requestsAdded += 1
      }
      if (!db.decisions.some((d) => d.id === item.decision.id)) {
        db.decisions.push(item.decision)
        stats.decisionsAdded += 1
      }
    }

    // Security flags (1 open high-risk new_device flag + 1 historical resolved flag)
    const flagSpecs = [
      {
        id: 'flg-seed-01',
        queueId: 'q-seed-exc-02',
        checkEventId: heldCeId,
        personId: m10.rosterId,
        userId: m10.id,
        name: m10.name,
        campus: m10.campus,
        campusId: m10.campusId,
        severity: 'high',
        riskScore: 65,
        flags: ['new_device'],
        reason: 'Unrecognized device (dev-samsung-a54-rk) scanned at 07:58',
        status: 'open',
        createdAt: hoursAgo(4),
      },
      {
        id: 'flg-seed-02',
        queueId: 'q-seed-res-02',
        checkEventId: null,
        personId: m3.rosterId,
        userId: m3.id,
        name: m3.name,
        campus: m3.campus,
        campusId: m3.campusId,
        severity: 'medium',
        riskScore: 45,
        flags: ['rapid_repeat_scan'],
        reason: 'Double tap during morning rush; verified legitimate member entry',
        status: 'dismissed',
        resolution: 'dismissed',
        resolutionReason: 'Confirmed single arrival with supervisor on duty',
        decidedById: opsSup.id,
        decidedBy: opsSup.name,
        decidedByEmail: opsSup.email,
        at: '09:15',
        resolvedAt: `${addDaysISO(todayISO, -11)}T09:15:00.000Z`,
        createdAt: `${addDaysISO(todayISO, -11)}T08:05:00.000Z`,
      },
    ]
    for (const flg of flagSpecs) {
      if (!db.flags.some((f) => f.id === flg.id)) {
        db.flags.push(flg)
      }
    }

    // Satisfaction ratings
    const ratingSpecs = [
      { id: 'sat-seed-01', userId: m1.id, campusId: m1.campusId, rating: 5, comment: 'QR rotation is instant and reliable.', createdAt: hoursAgo(72) },
      { id: 'sat-seed-02', userId: m2.id, campusId: m2.campusId, rating: 5, comment: 'Logbook review turnaround is very smooth.', createdAt: hoursAgo(48) },
      { id: 'sat-seed-03', userId: m6.id, campusId: m6.campusId, rating: 4, comment: 'Backup code fallback worked well during briefing.', createdAt: hoursAgo(36) },
      { id: 'sat-seed-04', userId: m7.id, campusId: m7.campusId, rating: 5, comment: 'Event pass check-in took under 10 seconds.', createdAt: hoursAgo(12) },
    ]
    for (const sr of ratingSpecs) {
      if (!db.satisfactionRatings.some((r) => r.id === sr.id)) {
        db.satisfactionRatings.push(sr)
      }
    }

    // 6. Seed 4 Events / Activities
    if (!Array.isArray(db.events)) db.events = []
    const adminUser = staffMap['admin@project-ops.org']
    const approvedByAdmin = {
      id: adminUser.id,
      name: adminUser.name,
      email: adminUser.email,
      role: adminUser.role,
    }

    const mkAttendee = ({
      id,
      user,
      track,
      team = '',
      customResponses = {},
      eventId,
      passCode,
      registeredAt,
      sessions = [],
      activeSession = null,
    }) => ({
      id,
      userId: user.id,
      name: user.name,
      email: user.email,
      track,
      team,
      customResponses,
      passCode,
      passPayload: signEventPassPayload(eventId, passCode),
      status: activeSession ? 'checked_in' : sessions.length > 0 ? 'completed' : 'registered',
      registeredAt,
      checkedInAt: activeSession?.checkInAt || sessions[sessions.length - 1]?.checkInAt || null,
      checkedOutAt: activeSession ? null : sessions[sessions.length - 1]?.checkOutAt || null,
      activeSession,
      sessions,
      totalMinutesSpent: 0,
      sessionsAttended: 0,
      isLate: Boolean(activeSession?.isLate || sessions.some((s) => s.isLate)),
      lateMinutes: activeSession?.lateMinutes || sessions[sessions.length - 1]?.lateMinutes || 0,
    })

    const hackStart = addDaysISO(todayISO, -1)
    const hackEnd = addDaysISO(todayISO, 1)
    const summitDate = addDaysISO(todayISO, 4)

    const eventSpecs = [
      {
        id: 'evt-tech-hack26',
        schemaVersion: 2,
        code: 'TECH-HACK26',
        title: 'Q4 Product & Systems Hackathon',
        type: 'hackathon',
        durationType: 'multi_day',
        venue: 'Head Office · Central Hub — Main Innovation Hall',
        date: hackStart,
        startDate: hackStart,
        endDate: hackEnd,
        startTime: '08:30',
        endTime: '19:30',
        expectedSessions: 3,
        requiredHours: 20,
        allowConcurrent: false,
        capacity: 120,
        allowWalkIns: true,
        tracks: ['Builder', 'Designer', 'Mentor', 'Organizer'],
        description:
          '3-day cross-site engineering and product build sprint uniting Head Office and Regional Operations teams.',
        approvalStatus: 'approved',
        approvedBy: approvedByAdmin,
        approvedAt: hoursAgo(48),
        rejectionReason: null,
        intervalConfig: {
          cadence: 'daily',
          activeDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
          checkInOpen: '08:00',
          lateAfter: '09:00',
          checkInClose: '12:00',
          checkOutOpen: '17:00',
          checkOutClose: '21:00',
          qrRotationSeconds: 45,
          minSessionMinutes: 180,
        },
        customFields: [
          { key: 'teamName', label: 'Squad Name', type: 'text', required: true },
          {
            key: 'techStack',
            label: 'Primary Stack',
            type: 'select',
            required: false,
            options: ['React / Node', 'Python / Data', 'Mobile', 'Cloud / DevOps'],
          },
        ],
        staff: [
          {
            id: 'stf-tech-hack-1',
            userId: opsSup.id,
            name: opsSup.name,
            email: opsSup.email,
            role: 'event_admin',
            assignedAt: hoursAgo(48),
          },
          {
            id: 'stf-tech-hack-2',
            userId: fieldSup.id,
            name: fieldSup.name,
            email: fieldSup.email,
            role: 'event_supervisor',
            assignedAt: hoursAgo(48),
          },
        ],
        createdBy: adminUser.id,
        createdAt: hoursAgo(60),
        attendees: [
          mkAttendee({
            id: 'reg-hack-01',
            user: memberMap['daniel.ssemakula@project-ops.org'],
            track: 'Builder',
            team: 'Central Telemetry Guild',
            customResponses: { teamName: 'Central Telemetry Guild', techStack: 'Python / Data' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-10AA11',
            registeredAt: hoursAgo(40),
            sessions: [
              {
                id: 'sess-hack-01-d1',
                date: hackStart,
                sessionLabel: 'Day 1 · Architecture Sprint',
                checkInAt: `${hackStart}T08:35:00.000Z`,
                checkOutAt: `${hackStart}T18:05:00.000Z`,
                durationMinutes: 570,
                isLate: false,
                lateMinutes: 0,
              },
            ],
            activeSession: {
              id: 'sess-hack-01-d2',
              date: todayISO,
              sessionLabel: 'Day 2 · Core Build',
              checkInAt: minsAgo(90),
              isLate: false,
              lateMinutes: 0,
            },
          }),
          mkAttendee({
            id: 'reg-hack-02',
            user: memberMap['brenda.namazzi@project-ops.org'],
            track: 'Designer',
            team: 'Central Telemetry Guild',
            customResponses: { teamName: 'Central Telemetry Guild', techStack: 'React / Node' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-20BB22',
            registeredAt: hoursAgo(39),
            sessions: [
              {
                id: 'sess-hack-02-d1',
                date: hackStart,
                sessionLabel: 'Day 1 · Architecture Sprint',
                checkInAt: `${hackStart}T08:42:00.000Z`,
                checkOutAt: `${hackStart}T17:50:00.000Z`,
                durationMinutes: 548,
                isLate: false,
                lateMinutes: 0,
              },
            ],
            activeSession: {
              id: 'sess-hack-02-d2',
              date: todayISO,
              sessionLabel: 'Day 2 · Core Build',
              checkInAt: minsAgo(82),
              isLate: false,
              lateMinutes: 0,
            },
          }),
          mkAttendee({
            id: 'reg-hack-03',
            user: memberMap['prossy.nalule@project-ops.org'],
            track: 'Builder',
            team: 'Field Mesh Ops',
            customResponses: { teamName: 'Field Mesh Ops', techStack: 'Cloud / DevOps' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-30CC33',
            registeredAt: hoursAgo(38),
            sessions: [
              {
                id: 'sess-hack-03-d1',
                date: hackStart,
                sessionLabel: 'Day 1 · Architecture Sprint',
                checkInAt: `${hackStart}T09:12:00.000Z`,
                checkOutAt: `${hackStart}T18:00:00.000Z`,
                durationMinutes: 528,
                isLate: true,
                lateMinutes: 12,
              },
            ],
            activeSession: {
              id: 'sess-hack-03-d2',
              date: todayISO,
              sessionLabel: 'Day 2 · Core Build',
              checkInAt: minsAgo(65),
              isLate: false,
              lateMinutes: 0,
            },
          }),
          mkAttendee({
            id: 'reg-hack-04',
            user: memberMap['ritah.apili@project-ops.org'],
            track: 'Builder',
            team: 'Field Mesh Ops',
            customResponses: { teamName: 'Field Mesh Ops', techStack: 'React / Node' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-40DD44',
            registeredAt: hoursAgo(36),
            sessions: [
              {
                id: 'sess-hack-04-d1',
                date: hackStart,
                sessionLabel: 'Day 1 · Architecture Sprint',
                checkInAt: `${hackStart}T08:48:00.000Z`,
                checkOutAt: `${hackStart}T17:40:00.000Z`,
                durationMinutes: 532,
                isLate: false,
                lateMinutes: 0,
              },
            ],
            activeSession: null,
          }),
          mkAttendee({
            id: 'reg-hack-05',
            user: memberMap['ivan.kato@project-ops.org'],
            track: 'Builder',
            team: 'Ops Insights',
            customResponses: { teamName: 'Ops Insights', techStack: 'Python / Data' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-50EE55',
            registeredAt: hoursAgo(30),
            sessions: [],
            activeSession: {
              id: 'sess-hack-05-d2',
              date: todayISO,
              sessionLabel: 'Day 2 · Core Build',
              checkInAt: minsAgo(48),
              isLate: true,
              lateMinutes: 14,
            },
          }),
          mkAttendee({
            id: 'reg-hack-06',
            user: memberMap['samuel.tumwine@project-ops.org'],
            track: 'Designer',
            team: 'Ops Insights',
            customResponses: { teamName: 'Ops Insights', techStack: 'Mobile' },
            eventId: 'evt-tech-hack26',
            passCode: 'TECH-60FF66',
            registeredAt: hoursAgo(20),
            sessions: [],
            activeSession: null,
          }),
        ],
      },
      {
        id: 'evt-ops-allhands',
        schemaVersion: 2,
        code: 'OPS-ALLHANDS',
        title: 'Monthly Company All-Hands',
        type: 'workplace',
        durationType: 'single_day',
        venue: 'Head Office · Central Hub — Main Auditorium',
        date: todayISO,
        startDate: todayISO,
        endDate: todayISO,
        startTime: '14:00',
        endTime: '16:30',
        expectedSessions: 1,
        requiredHours: 2.5,
        allowConcurrent: true,
        capacity: 100,
        allowWalkIns: true,
        tracks: ['Staff', 'Team Member', 'Leadership'],
        description:
          'Monthly operational review, Q4 delivery milestones, and cross-location recognition.',
        approvalStatus: 'approved',
        approvedBy: approvedByAdmin,
        approvedAt: hoursAgo(72),
        rejectionReason: null,
        intervalConfig: {
          cadence: 'once',
          activeDays: [dayNameFromISO(todayISO)],
          checkInOpen: '13:30',
          lateAfter: '14:15',
          checkInClose: '15:00',
          checkOutOpen: '16:00',
          checkOutClose: '17:00',
          qrRotationSeconds: 60,
          minSessionMinutes: 60,
        },
        customFields: [
          { key: 'department', label: 'Team / Department', type: 'text', required: false },
        ],
        staff: [
          {
            id: 'stf-allhands-1',
            userId: opsSup.id,
            name: opsSup.name,
            email: opsSup.email,
            role: 'event_admin',
            assignedAt: hoursAgo(72),
          },
        ],
        createdBy: adminUser.id,
        createdAt: hoursAgo(80),
        attendees: [
          mkAttendee({
            id: 'reg-ah-01',
            user: memberMap['moses.opio@project-ops.org'],
            track: 'Team Member',
            team: 'Q4 Core Operations Team',
            customResponses: { department: 'Finance' },
            eventId: 'evt-ops-allhands',
            passCode: 'ALLH-11AA11',
            registeredAt: hoursAgo(48),
            sessions: [
              {
                id: 'sess-ah-01',
                date: todayISO,
                sessionLabel: 'All-Hands Briefing',
                checkInAt: `${todayISO}T10:55:00.000Z`,
                checkOutAt: `${todayISO}T13:28:00.000Z`,
                durationMinutes: 153,
                isLate: false,
                lateMinutes: 0,
              },
            ],
          }),
          mkAttendee({
            id: 'reg-ah-02',
            user: memberMap['joel.wamala@project-ops.org'],
            track: 'Team Member',
            team: 'Q4 Core Operations Team',
            customResponses: { department: 'Operations' },
            eventId: 'evt-ops-allhands',
            passCode: 'ALLH-22BB22',
            registeredAt: hoursAgo(44),
            sessions: [
              {
                id: 'sess-ah-02',
                date: todayISO,
                sessionLabel: 'All-Hands Briefing',
                checkInAt: `${todayISO}T11:02:00.000Z`,
                checkOutAt: `${todayISO}T13:30:00.000Z`,
                durationMinutes: 148,
                isLate: false,
                lateMinutes: 0,
              },
            ],
          }),
          mkAttendee({
            id: 'reg-ah-03',
            user: memberMap['brenda.namazzi@project-ops.org'],
            track: 'Team Member',
            team: 'Q4 Core Operations Team',
            customResponses: { department: 'Product Design' },
            eventId: 'evt-ops-allhands',
            passCode: 'ALLH-33CC33',
            registeredAt: hoursAgo(36),
            activeSession: {
              id: 'sess-ah-03',
              date: todayISO,
              sessionLabel: 'All-Hands Briefing',
              checkInAt: minsAgo(40),
              isLate: false,
              lateMinutes: 0,
            },
          }),
          mkAttendee({
            id: 'reg-ah-04',
            user: memberMap['faith.birungi@project-ops.org'],
            track: 'Team Member',
            team: 'Q4 Engineering & Field Team',
            customResponses: { department: 'Marketing' },
            eventId: 'evt-ops-allhands',
            passCode: 'ALLH-44DD44',
            registeredAt: hoursAgo(30),
          }),
          mkAttendee({
            id: 'reg-ah-05',
            user: memberMap['daniel.ssemakula@project-ops.org'],
            track: 'Team Member',
            team: 'Q4 Core Operations Team',
            customResponses: { department: 'Data & Analytics' },
            eventId: 'evt-ops-allhands',
            passCode: 'ALLH-55EE55',
            registeredAt: hoursAgo(28),
          }),
        ],
      },
      {
        id: 'evt-sec-clinic',
        schemaVersion: 2,
        code: 'SEC-CLINIC',
        title: 'Security & Cloud Workshop',
        type: 'workshop',
        durationType: 'short',
        venue: 'Regional Operations Site — Cloud Lab B',
        date: todayISO,
        startDate: todayISO,
        endDate: todayISO,
        startTime: '10:00',
        endTime: '12:00',
        expectedSessions: 1,
        requiredHours: 2,
        allowConcurrent: true,
        capacity: 40,
        allowWalkIns: true,
        tracks: ['Participant', 'Facilitator', 'Guest'],
        description:
          '2-hour hands-on workshop covering IAM hardening, cryptographic audit logs, and cloud deployment resilience.',
        approvalStatus: 'approved',
        approvedBy: approvedByAdmin,
        approvedAt: hoursAgo(36),
        rejectionReason: null,
        intervalConfig: {
          cadence: 'once',
          activeDays: [dayNameFromISO(todayISO)],
          checkInOpen: '09:30',
          lateAfter: '10:15',
          checkInClose: '11:00',
          checkOutOpen: '11:45',
          checkOutClose: '12:30',
          qrRotationSeconds: 30,
          minSessionMinutes: 45,
        },
        customFields: [
          {
            key: 'experienceLevel',
            label: 'Experience Level',
            type: 'select',
            required: false,
            options: ['Beginner', 'Intermediate', 'Advanced'],
          },
        ],
        staff: [
          {
            id: 'stf-sec-1',
            userId: fieldSup.id,
            name: fieldSup.name,
            email: fieldSup.email,
            role: 'event_admin',
            assignedAt: hoursAgo(36),
          },
        ],
        createdBy: adminUser.id,
        createdAt: hoursAgo(42),
        attendees: [
          mkAttendee({
            id: 'reg-sec-01',
            user: memberMap['prossy.nalule@project-ops.org'],
            track: 'Participant',
            team: 'Q4 Engineering & Field Team',
            customResponses: { experienceLevel: 'Advanced' },
            eventId: 'evt-sec-clinic',
            passCode: 'SECC-10AA11',
            registeredAt: hoursAgo(24),
            sessions: [
              {
                id: 'sess-sec-01',
                date: todayISO,
                sessionLabel: 'Security & Cloud Lab',
                checkInAt: `${todayISO}T07:02:00.000Z`,
                checkOutAt: `${todayISO}T09:05:00.000Z`,
                durationMinutes: 123,
                isLate: false,
                lateMinutes: 0,
              },
            ],
          }),
          mkAttendee({
            id: 'reg-sec-02',
            user: memberMap['ritah.apili@project-ops.org'],
            track: 'Participant',
            team: 'Q4 Engineering & Field Team',
            customResponses: { experienceLevel: 'Intermediate' },
            eventId: 'evt-sec-clinic',
            passCode: 'SECC-20BB22',
            registeredAt: hoursAgo(22),
            sessions: [
              {
                id: 'sess-sec-02',
                date: todayISO,
                sessionLabel: 'Security & Cloud Lab',
                checkInAt: `${todayISO}T07:10:00.000Z`,
                checkOutAt: `${todayISO}T09:04:00.000Z`,
                durationMinutes: 114,
                isLate: false,
                lateMinutes: 0,
              },
            ],
          }),
          mkAttendee({
            id: 'reg-sec-03',
            user: memberMap['samuel.tumwine@project-ops.org'],
            track: 'Participant',
            team: 'Q4 Engineering & Field Team',
            customResponses: { experienceLevel: 'Intermediate' },
            eventId: 'evt-sec-clinic',
            passCode: 'SECC-30CC33',
            registeredAt: hoursAgo(18),
            activeSession: {
              id: 'sess-sec-03',
              date: todayISO,
              sessionLabel: 'Security & Cloud Lab',
              checkInAt: minsAgo(30),
              isLate: false,
              lateMinutes: 0,
            },
          }),
          mkAttendee({
            id: 'reg-sec-04',
            user: memberMap['ivan.kato@project-ops.org'],
            track: 'Participant',
            team: 'Q4 Core Operations Team',
            customResponses: { experienceLevel: 'Beginner' },
            eventId: 'evt-sec-clinic',
            passCode: 'SECC-40DD44',
            registeredAt: hoursAgo(16),
          }),
        ],
      },
      {
        id: 'evt-reg-summit',
        schemaVersion: 2,
        code: 'REG-SUMMIT',
        title: 'Annual Partners & Stakeholders Summit',
        type: 'conference',
        durationType: 'single_day',
        venue: 'Regional Operations Site — Partners Conference Hall',
        date: summitDate,
        startDate: summitDate,
        endDate: summitDate,
        startTime: '09:00',
        endTime: '17:00',
        expectedSessions: 1,
        requiredHours: 6,
        allowConcurrent: false,
        capacity: 150,
        allowWalkIns: true,
        tracks: ['Partner', 'Speaker', 'VIP', 'Staff'],
        description:
          'Full-day partners and stakeholders conference — proposed by Head Office supervisor and awaiting Admin approval to launch.',
        approvalStatus: 'pending_approval',
        approvedBy: null,
        approvedAt: null,
        rejectionReason: null,
        intervalConfig: {
          cadence: 'once',
          activeDays: [dayNameFromISO(summitDate)],
          checkInOpen: '08:15',
          lateAfter: '09:15',
          checkInClose: '11:00',
          checkOutOpen: '16:00',
          checkOutClose: '18:00',
          qrRotationSeconds: 60,
          minSessionMinutes: 120,
        },
        customFields: [
          { key: 'organization', label: 'Partner Organization', type: 'text', required: false },
        ],
        staff: [
          {
            id: 'stf-reg-summit-1',
            userId: opsSup.id,
            name: opsSup.name,
            email: opsSup.email,
            role: 'event_admin',
            assignedAt: hoursAgo(3),
          },
        ],
        createdBy: opsSup.id,
        createdAt: hoursAgo(3),
        attendees: [],
      },
    ]

    for (const evt of eventSpecs) {
      const exists = db.events.some(
        (e) => e.id === evt.id || String(e.code || '').toUpperCase() === evt.code.toUpperCase(),
      )
      if (!exists) {
        db.events.push(evt)
        stats.eventsAdded += 1
      }
    }

    ensureEvents(db)

    // 7. Seed realistic notifications
    const notifSpecs = [
      {
        id: 'notif-seed-event-approval',
        targetRoles: ['super_admin', 'programme_admin', 'campus_admin'],
        campusId: 'hq-central',
        type: 'event_approval_requested',
        title: 'Event awaiting approval: Annual Partners & Stakeholders Summit',
        body: 'Peter Okello created "Annual Partners & Stakeholders Summit" (REG-SUMMIT) and is awaiting Admin permission to start.',
        message: 'Peter Okello requested Admin permission to start "Annual Partners & Stakeholders Summit".',
        to: '/events',
        createdAt: hoursAgo(3),
        meta: { eventId: 'evt-reg-summit', code: 'REG-SUMMIT' },
      },
      {
        id: 'notif-seed-scan-held',
        targetRoles: ['supervisor', 'campus_admin'],
        campusId: 'ops-site',
        type: 'scan_held',
        title: 'Held scan: Rebecca Akello',
        body: 'New device (risk 65) requires supervisor review.',
        message: 'New device (risk 65) requires supervisor review.',
        to: '/supervisor/exceptions',
        createdAt: hoursAgo(4),
        meta: { queueId: 'q-seed-exc-02', checkEventId: heldCeId },
      },
      {
        id: 'notif-seed-logbooks',
        targetRoles: ['supervisor', 'campus_admin'],
        campusId: 'hq-central',
        type: 'logbook_submitted',
        title: 'Logbooks awaiting review (3)',
        body: 'Daniel Ssemakula, Samuel Tumwine, and Prossy Nalule submitted new logbook entries.',
        message: '3 new logbook submissions are ready for supervisor review.',
        to: '/supervisor/logbooks',
        createdAt: hoursAgo(5),
        meta: { pendingCount: 3 },
      },
    ]
    for (const n of notifSpecs) {
      if (!db.notifications.some((x) => x.id === n.id)) {
        db.notifications.unshift({
          ...n,
          userId: null,
          read: false,
          readAt: null,
        })
      }
    }

    // 8. Append hash-chained auditLogs (only for newly created entities so re-runs stay idempotent)
    if (stats.campusesAdded > 0 || stats.cohortsAdded > 0 || stats.usersAdded > 0 || stats.eventsAdded > 0) {
      for (const c of newlyAddedCampuses) {
        appendAuditLog(db, {
          actorId: adminUser.id,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: adminUser.role,
          campusId: c.slug,
          action: 'campus.created',
          category: 'Campus',
          targetType: 'campus',
          targetId: c.slug,
          summary: `${adminUser.name} configured project location ${c.name} (${c.code})`,
          details: c,
        })
        stats.auditAdded += 1
      }

      for (const coh of newlyAddedCohorts) {
        appendAuditLog(db, {
          actorId: adminUser.id,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: adminUser.role,
          campusId: coh.campusId,
          action: 'cohort.created',
          category: 'Cohort',
          targetType: 'cohort',
          targetId: coh.id,
          summary: `${adminUser.name} created project team ${coh.name} (${coh.campus})`,
          details: coh,
        })
        stats.auditAdded += 1
      }

      if (newlyAddedUsers.length > 0) {
        appendAuditLog(db, {
          actorId: primarySuperAdmin?.id || adminUser.id,
          actorName: primarySuperAdmin?.name || adminUser.name,
          actorEmail: primarySuperAdmin?.email || adminUser.email,
          actorRole: primarySuperAdmin?.role || adminUser.role,
          campusId: null,
          action: 'admin.user_created',
          category: 'User',
          targetType: 'user',
          targetId: adminUser.id,
          summary: `Provisioned Programme Admin ${adminUser.name} (${adminUser.email})`,
          details: { role: 'programme_admin', email: adminUser.email },
        })
        stats.auditAdded += 1

        appendAuditLog(db, {
          actorId: adminUser.id,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: adminUser.role,
          campusId: null,
          action: 'roster.imported',
          category: 'User',
          targetType: 'roster',
          targetId: 'demo-30d-onboarding',
          summary: `${adminUser.name} onboarded ${newlyAddedUsers.length - 1} supervisors, auditor, and project members across HQ-01 and OPS-02`,
          details: { count: newlyAddedUsers.length - 1 },
        })
        stats.auditAdded += 1
      }

      if (stats.decisionsAdded > 0) {
        appendAuditLog(db, {
          actorId: opsSup.id,
          actorName: opsSup.name,
          actorEmail: opsSup.email,
          actorRole: opsSup.role,
          campusId: 'hq-central',
          action: 'supervisor.decision_approved',
          category: 'Decision',
          targetType: 'exception',
          targetId: 'q-seed-res-01',
          reason: 'Approved medical appointment',
          summary: `${opsSup.name} approved leave request for ${m4.name}`,
        })
        stats.auditAdded += 1
      }

      if (stats.logbooksAdded > 0) {
        appendAuditLog(db, {
          actorId: fieldSup.id,
          actorName: fieldSup.name,
          actorEmail: fieldSup.email,
          actorRole: fieldSup.role,
          campusId: 'ops-site',
          action: 'logbook.approved',
          category: 'Logbook',
          targetType: 'logbook',
          targetId: 'lb-seed-05',
          summary: `${fieldSup.name} approved daily logbook entries for OPS-02 team`,
        })
        stats.auditAdded += 1
      }

      if (stats.eventsAdded > 0) {
        appendAuditLog(db, {
          actorId: adminUser.id,
          actorName: adminUser.name,
          actorEmail: adminUser.email,
          actorRole: adminUser.role,
          campusId: null,
          action: 'event.approved',
          category: 'Event',
          targetType: 'event',
          targetId: 'evt-tech-hack26',
          summary: `${adminUser.name} approved TECH-HACK26, OPS-ALLHANDS, and SEC-CLINIC`,
        })
        appendAuditLog(db, {
          actorId: opsSup.id,
          actorName: opsSup.name,
          actorEmail: opsSup.email,
          actorRole: opsSup.role,
          campusId: 'hq-central',
          action: 'event.created',
          category: 'Event',
          targetType: 'event',
          targetId: 'evt-reg-summit',
          summary: `${opsSup.name} submitted REG-SUMMIT (Annual Partners & Stakeholders Summit) for Admin approval`,
        })
        stats.auditAdded += 2
      }
    }

    // 9. Seed Holidays, Restore Drills, Retention Runs, Webhooks & Certificates (so every D1-D7 & VerifyCert feature has live data)
    if (!Array.isArray(db.holidays)) db.holidays = []
    const holidaySeeds = [
      {
        id: 'hol-xmas-2026',
        date: '2026-12-25',
        name: 'Christmas Day',
        campusId: 'all',
        campus: 'All project locations',
        type: 'public_holiday',
        createdAt: `${addDaysISO(todayISO, -10)}T10:00:00.000Z`,
        createdBy: adminUser.email,
      },
      {
        id: 'hol-newyear-2027',
        date: '2027-01-01',
        name: "New Year's Day",
        campusId: 'all',
        campus: 'All project locations',
        type: 'public_holiday',
        createdAt: `${addDaysISO(todayISO, -10)}T10:00:00.000Z`,
        createdBy: adminUser.email,
      },
    ]
    for (const h of holidaySeeds) {
      if (!db.holidays.some((x) => x.id === h.id || x.date === h.date)) {
        db.holidays.push(h)
      }
    }

    if (!Array.isArray(db.drills)) db.drills = []
    if (db.drills.length === 0) {
      db.drills.push(
        {
          id: 'drill-q4-2026',
          executedAt: `${addDaysISO(todayISO, -5)}T10:00:00.000Z`,
          executedBy: adminUser.name,
          executedByEmail: adminUser.email,
          environment: 'production-replica',
          outcome: 'passed',
          rtoSeconds: 19,
          notes: 'Full JSON snapshot + hash-chain audit verification passed with zero data loss.',
        },
        {
          id: 'drill-q3-2026',
          executedAt: `${addDaysISO(todayISO, -28)}T10:00:00.000Z`,
          executedBy: adminUser.name,
          executedByEmail: adminUser.email,
          environment: 'staging',
          outcome: 'passed',
          rtoSeconds: 24,
          notes: 'Automated quarterly restore drill verified.',
        },
      )
    }

    if (!Array.isArray(db.retentionRuns)) db.retentionRuns = []
    if (db.retentionRuns.length === 0) {
      db.retentionRuns.push(
        {
          id: 'ret-run-1',
          runAt: `${addDaysISO(todayISO, -7)}T10:00:00.000Z`,
          triggeredBy: adminUser.email,
          dryRun: true,
          evidenceStrippedCount: 0,
          recordsPurgedCount: 0,
          auditLogsAffected: 0,
          notes: 'Scheduled weekly retention dry-run (0 records past 90/365d horizon).',
        },
        {
          id: 'ret-run-2',
          runAt: `${addDaysISO(todayISO, -14)}T10:00:00.000Z`,
          triggeredBy: adminUser.email,
          dryRun: false,
          evidenceStrippedCount: 12,
          recordsPurgedCount: 0,
          auditLogsAffected: 1,
          notes: 'Stripped expired device/IP metadata older than 90 days.',
        },
      )
    }

    if (!Array.isArray(db.webhooks)) db.webhooks = []
    if (db.webhooks.length === 0) {
      db.webhooks.push(
        {
          id: 'wh-slack-ops',
          name: 'Slack #attendance-alerts',
          provider: 'slack',
          url: 'https://hooks.slack.com/services/T000/B000/OPERATIONS',
          events: ['attendance.held', 'kiosk.offline', 'daily.digest'],
          enabled: true,
          createdAt: `${addDaysISO(todayISO, -12)}T10:00:00.000Z`,
          lastTriggeredAt: `${addDaysISO(todayISO, -1)}T10:00:00.000Z`,
          lastStatus: '200 OK (simulated)',
        },
        {
          id: 'wh-teams-hr',
          name: 'Microsoft Teams · Operations',
          provider: 'teams',
          url: 'https://outlook.office.com/webhook/operations-channel',
          events: ['logbook.submitted', 'attendance.scan'],
          enabled: true,
          createdAt: `${addDaysISO(todayISO, -9)}T10:00:00.000Z`,
          lastTriggeredAt: `${addDaysISO(todayISO, -2)}T10:00:00.000Z`,
          lastStatus: '200 OK (simulated)',
        },
      )
    }

    if (!Array.isArray(db.certificates)) db.certificates = []
    const daniel = memberMap['daniel.ssemakula@project-ops.org']
    const brenda = memberMap['brenda.namazzi@project-ops.org']
    const certSeeds = [
      daniel && {
        code: 'IAS-CERT-2026-0001',
        userId: daniel.id,
        internName: daniel.name,
        studentRef: daniel.studentRef,
        campus: daniel.campus,
        programme: daniel.programme,
        totalHours: 142.5,
        requiredHours: 160,
        attendanceRate: 94,
        issuedAt: `${addDaysISO(todayISO, -2)}T10:00:00.000Z`,
        status: 'verified',
      },
      brenda && {
        code: 'IAS-CERT-2026-0002',
        userId: brenda.id,
        internName: brenda.name,
        studentRef: brenda.studentRef,
        campus: brenda.campus,
        programme: brenda.programme,
        totalHours: 164,
        requiredHours: 160,
        attendanceRate: 96,
        issuedAt: `${addDaysISO(todayISO, -1)}T10:00:00.000Z`,
        status: 'verified',
      },
    ].filter(Boolean)
    for (const c of certSeeds) {
      if (!db.certificates.some((x) => x.code === c.code)) {
        db.certificates.push(c)
      }
    }

    // 10. Refresh today's live state (sessions, displays, todayByUser, active events) for current date
    for (const camp of db.campuses) {
      if (db.displays[camp.slug]) {
        db.displays[camp.slug].lastHeartbeatAt = nowISO
        db.displays[camp.slug].lastRotationAt = nowISO
        db.displays[camp.slug].status = 'online'
      }
      getOrCreateSession(db, camp.slug, todayISO, now)
    }
    for (const u of Object.values(memberMap)) {
      if (!u) continue
      const existingToday = db.todayByUser[u.id]
      if (existingToday && existingToday.date !== todayISO) {
        db.todayByUser[u.id] = {
          ...existingToday,
          date: todayISO,
        }
      }
    }
    for (const evt of db.events || []) {
      if (evt.code === 'TECH-HACK26') {
        evt.startDate = addDaysISO(todayISO, -1)
        evt.endDate = addDaysISO(todayISO, 1)
        evt.date = evt.startDate
      } else if (evt.code === 'OPS-ALLHANDS' || evt.code === 'SEC-CLINIC') {
        evt.startDate = todayISO
        evt.endDate = todayISO
        evt.date = todayISO
      } else if (evt.code === 'REG-SUMMIT') {
        evt.startDate = addDaysISO(todayISO, 3)
        evt.endDate = addDaysISO(todayISO, 3)
        evt.date = evt.startDate
      }
    }

    // Final invariant guards
    const finalSuperAdmins = db.users.filter((u) => u.role === 'super_admin')
    if (finalSuperAdmins.length > 1) {
      throw new Error(`Invariant failed: expected at most 1 super_admin, found ${finalSuperAdmins.length}`)
    }
    const integrity = verifyAuditLogIntegrity(db.auditLogs)
    if (!integrity.valid) {
      throw new Error(`Audit log hash-chain verification failed at seq ${integrity.brokenAtSeq}`)
    }

    db.meta = {
      ...(db.meta || {}),
      version: 2,
      savedOn: todayISO,
      demoActivitySeededAt: nowISO,
    }

    return {
      stats,
      superAdmins: finalSuperAdmins.map((u) => u.email),
      totals: {
        campuses: db.campuses.length,
        displays: Object.keys(db.displays).length,
        sessions: Object.keys(db.sessions).length,
        cohorts: db.cohorts.length,
        users: db.users.length,
        roster: db.roster.length,
        logbooks: db.logbooks.length,
        requests: db.requests.length,
        queue: db.queue.length,
        decisions: db.decisions.length,
        events: db.events.length,
        checkEvents: db.checkEvents.length,
        auditLogs: db.auditLogs.length,
        auditIntegrityValid: integrity.valid,
      },
    }
  })

  return summary
}

const isMain =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  seedDemoActivity()
    .then((res) => {
      console.log('Seed completed successfully:')
      console.log(JSON.stringify(res, null, 2))
    })
    .catch((err) => {
      console.error('Seed failed:', err)
      process.exit(1)
    })
}
