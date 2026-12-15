import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(__dirname, '..')

export const IS_VERCEL = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME)

export function getDbPath() {
  if (process.env.IAS_DB_PATH) return path.resolve(process.env.IAS_DB_PATH)
  return IS_VERCEL ? '/tmp/ias-db.json' : path.join(PROJECT_ROOT, 'data', 'ias-db.json')
}

export const VALID_ROLES = [
  'internee',
  'supervisor',
  'campus_admin',
  'programme_admin',
  'super_admin',
  'admin',
  'auditor',
  'kiosk',
]

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const VALID_SCHEDULE_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export const DEFAULT_SYSTEM_CONFIG = {
  windowOpen: '07:30',
  lateAfter: '08:15',
  windowClose: '09:30',
  checkoutOpen: '16:00',
  sessionClose: '17:00',
  halfDayMinutes: 240,
  requiredHours: 160,
  geofenceEnabled: false,
  geofenceRadiusMeters: 250,
  tokenLifetimeSec: 60,
  graceSeconds: 15,
  minCommittedDays: 2,
  correctionWindowDays: 7,
  kioskSilenceAlertMinutes: 5,
  dailyDigestTime: '18:00',
  middayPingEnabled: false,
  crossMidnight: false,
  attendanceRetentionDays: 365,
  evidenceRetentionDays: 90,
  privacyNoticeVersion: 'v1.0',
  campusOverrides: {},
}

export const DEFAULT_CAMPUS_GEOFENCES = {
  'kampala-central': { enabled: false, lat: 0.3136, lng: 32.5811, radiusMeters: 250 },
  'entebbe-hub': { enabled: false, lat: 0.0512, lng: 32.4637, radiusMeters: 250 },
  'jinja-campus': { enabled: false, lat: 0.4244, lng: 33.2041, radiusMeters: 250 },
}

export function normalizeGeofenceConfig(geofence, slug = '') {
  const fallback = DEFAULT_CAMPUS_GEOFENCES[slug] || {
    enabled: false,
    lat: 0.3136,
    lng: 32.5811,
    radiusMeters: 250,
  }
  if (!geofence || typeof geofence !== 'object') {
    return { ...fallback }
  }
  const latNum = Number(geofence.lat)
  const lngNum = Number(geofence.lng)
  const radiusNum = Number(geofence.radiusMeters)
  return {
    enabled: Boolean(geofence.enabled),
    lat: Number.isFinite(latNum) && latNum >= -90 && latNum <= 90 ? latNum : fallback.lat,
    lng: Number.isFinite(lngNum) && lngNum >= -180 && lngNum <= 180 ? lngNum : fallback.lng,
    radiusMeters:
      Number.isFinite(radiusNum) && radiusNum >= 10 && radiusNum <= 50000
        ? Math.round(radiusNum)
        : fallback.radiusMeters,
  }
}

function recentWorkdayISO(now, daysBack) {
  const d = new Date(now)
  d.setDate(now.getDate() - daysBack)
  if (d.getDay() === 0) {
    d.setDate(d.getDate() - 1)
  }
  return isoDate(d)
}

export function buildSeedLogbooks(now = new Date()) {
  const d10 = recentWorkdayISO(now, 10)
  const d7 = recentWorkdayISO(now, 7)
  const d4 = recentWorkdayISO(now, 4)
  const d1 = recentWorkdayISO(now, 1)
  const d2 = recentWorkdayISO(now, 2)

  return [
    {
      id: 'lb-seed-1',
      userId: 'u-attendee',
      personId: 'p0',
      internName: 'Daniel Ssemakula',
      studentRef: 'IAS-2026-0001',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Data & Analytics',
      date: d10,
      title: 'PostgreSQL schema audit & attendance data cleaning',
      summary:
        'Audited check-in/check-out records for null exit timestamps, standardized ISO date formatting, and built reusable SQL data-quality checks for weekly exports.',
      tasks:
        'Audited check-in/check-out records for null exit timestamps, standardized ISO date formatting, and built reusable SQL data-quality checks for weekly exports.',
      skills: ['SQL', 'PostgreSQL', 'Data Cleaning'],
      skillTags: ['SQL', 'PostgreSQL', 'Data Cleaning'],
      hours: 7.5,
      blockers: '',
      learnings:
        'Learned how to isolate duplicate scan attempts using window functions before aggregating daily hours.',
      status: 'approved',
      feedback: 'Clear query structure and solid edge-case documentation.',
      reviewedById: 'u-supervisor',
      reviewedBy: 'Peter Okello',
      reviewedByEmail: 'supervisor@ias.org',
      reviewedAt: `${d10}T17:15:00.000Z`,
      signedOffAt: `${d10}T17:15:00.000Z`,
      submittedAt: `${d10}T16:40:00.000Z`,
      createdAt: `${d10}T16:30:00.000Z`,
      updatedAt: `${d10}T17:15:00.000Z`,
    },
    {
      id: 'lb-seed-2',
      userId: 'u-attendee',
      personId: 'p0',
      internName: 'Daniel Ssemakula',
      studentRef: 'IAS-2026-0001',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Data & Analytics',
      date: d7,
      title: 'Rolling 14-day punctuality cohort analysis',
      summary:
        'Built Python/Pandas aggregation scripts comparing morning window arrival times across Kampala Central, Entebbe Innovation Hub, and Jinja Field Campus cohorts.',
      tasks:
        'Built Python/Pandas aggregation scripts comparing morning window arrival times across Kampala Central, Entebbe Innovation Hub, and Jinja Field Campus cohorts.',
      skills: ['Python', 'Pandas', 'Cohort Analysis'],
      skillTags: ['Python', 'Pandas', 'Cohort Analysis'],
      hours: 8,
      blockers: '',
      learnings:
        'Observed that mid-week sessions consistently show higher on-time rates than Monday check-in windows.',
      status: 'approved',
      feedback: 'Great analytical breakdown of morning check-in distributions.',
      reviewedById: 'u-supervisor',
      reviewedBy: 'Peter Okello',
      reviewedByEmail: 'supervisor@ias.org',
      reviewedAt: `${d7}T17:20:00.000Z`,
      signedOffAt: `${d7}T17:20:00.000Z`,
      submittedAt: `${d7}T16:45:00.000Z`,
      createdAt: `${d7}T16:25:00.000Z`,
      updatedAt: `${d7}T17:20:00.000Z`,
    },
    {
      id: 'lb-seed-3',
      userId: 'u-attendee',
      personId: 'p0',
      internName: 'Daniel Ssemakula',
      studentRef: 'IAS-2026-0001',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Data & Analytics',
      date: d4,
      title: 'Kampala Central weekly attendance KPI scorecard draft',
      summary:
        'Designed interactive KPI summary tiles and late-window breakdown visuals for the supervisor weekly review pack.',
      tasks:
        'Designed interactive KPI summary tiles and late-window breakdown visuals for the supervisor weekly review pack.',
      skills: ['Power BI', 'DAX', 'Data Visualization'],
      skillTags: ['Power BI', 'DAX', 'Data Visualization'],
      hours: 7,
      blockers: 'Pending final October baseline totals from Operations.',
      learnings:
        'Practiced structuring DAX measures for excused leave vs unexcused absence denominators.',
      status: 'revision',
      feedback:
        'Please attach the comparative October baseline percentages before final sign-off.',
      reviewedById: 'u-supervisor',
      reviewedBy: 'Peter Okello',
      reviewedByEmail: 'supervisor@ias.org',
      reviewedAt: `${d4}T17:30:00.000Z`,
      submittedAt: `${d4}T16:50:00.000Z`,
      createdAt: `${d4}T16:35:00.000Z`,
      updatedAt: `${d4}T17:30:00.000Z`,
    },
    {
      id: 'lb-seed-4',
      userId: 'u-attendee',
      personId: 'p0',
      internName: 'Daniel Ssemakula',
      studentRef: 'IAS-2026-0001',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Data & Analytics',
      date: d1,
      title: 'Automated anomaly flagging & ETL validation tests',
      summary:
        'Implemented automated checks for missing check-out recovery, late-window variance, and duplicate token redemption logs.',
      tasks:
        'Implemented automated checks for missing check-out recovery, late-window variance, and duplicate token redemption logs.',
      skills: ['ETL', 'Data Validation', 'Python'],
      skillTags: ['ETL', 'Data Validation', 'Python'],
      hours: 8,
      blockers: '',
      learnings:
        'Verified deterministic test fixtures make regression testing attendance rules much faster.',
      status: 'submitted',
      feedback: '',
      reviewedById: null,
      reviewedBy: null,
      reviewedByEmail: null,
      reviewedAt: null,
      submittedAt: `${d1}T16:45:00.000Z`,
      createdAt: `${d1}T16:30:00.000Z`,
      updatedAt: `${d1}T16:45:00.000Z`,
    },
    {
      id: 'lb-seed-5',
      userId: 'u-p1',
      personId: 'p1',
      internName: 'Brenda Namazzi',
      studentRef: 'IAS-2026-0002',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Product Design',
      date: d1,
      title: 'Kiosk QR display contrast & accessibility audit',
      summary:
        'Evaluated lobby kiosk typography and QR framing under afternoon glare and updated the high-contrast token countdown layout.',
      tasks:
        'Evaluated lobby kiosk typography and QR framing under afternoon glare and updated the high-contrast token countdown layout.',
      skills: ['Figma', 'Accessibility', 'Design Systems'],
      skillTags: ['Figma', 'Accessibility', 'Design Systems'],
      hours: 8,
      blockers: '',
      learnings:
        'Increasing quiet-zone padding around the rotating QR code improves mobile scan lock speed.',
      status: 'submitted',
      feedback: '',
      reviewedById: null,
      reviewedBy: null,
      reviewedByEmail: null,
      reviewedAt: null,
      submittedAt: `${d1}T16:50:00.000Z`,
      createdAt: `${d1}T16:20:00.000Z`,
      updatedAt: `${d1}T16:50:00.000Z`,
    },
    {
      id: 'lb-seed-6',
      userId: 'u-p2',
      personId: 'p2',
      internName: 'Ivan Kato',
      studentRef: 'IAS-2026-0003',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Data & Analytics',
      date: d2,
      title: 'Exception queue turnaround latency report',
      summary:
        'Analyzed average time-to-resolution across correction, leave, and device approval exceptions over the last 30 days.',
      tasks:
        'Analyzed average time-to-resolution across correction, leave, and device approval exceptions over the last 30 days.',
      skills: ['SQL', 'KPI Modeling', 'Reporting'],
      skillTags: ['SQL', 'KPI Modeling', 'Reporting'],
      hours: 7.5,
      blockers: 'Confirming holiday exclusion rules for regional campuses.',
      learnings:
        'Separating device approvals from attendance corrections gives clearer SLA visibility.',
      status: 'submitted',
      feedback: '',
      reviewedById: null,
      reviewedBy: null,
      reviewedByEmail: null,
      reviewedAt: null,
      submittedAt: `${d2}T16:55:00.000Z`,
      createdAt: `${d2}T16:30:00.000Z`,
      updatedAt: `${d2}T16:55:00.000Z`,
    },
  ]
}

export const WINDOW = {
  open: DEFAULT_SYSTEM_CONFIG.windowOpen,
  close: DEFAULT_SYSTEM_CONFIG.windowClose,
  checkout: DEFAULT_SYSTEM_CONFIG.checkoutOpen,
  lateAfter: DEFAULT_SYSTEM_CONFIG.lateAfter,
}

export function normalizeRole(role) {
  return role === 'admin' ? 'programme_admin' : role
}

export function isSuperAdminRole(role) {
  return role === 'super_admin'
}

export function isProgrammeAdminRole(role) {
  const norm = normalizeRole(role)
  return norm === 'programme_admin' || norm === 'super_admin'
}

export function isCampusScopedRole(role) {
  const norm = normalizeRole(role)
  return norm === 'supervisor' || norm === 'campus_admin'
}

export function getEffectiveConfig(db, campusSlug = null) {
  const base = {
    ...DEFAULT_SYSTEM_CONFIG,
    ...(db?.systemConfig || {}),
    campusOverrides: { ...(db?.systemConfig?.campusOverrides || {}) },
  }
  if (campusSlug && base.campusOverrides?.[campusSlug]) {
    return {
      ...base,
      ...base.campusOverrides[campusSlug],
    }
  }
  return base
}

export const dayIndex = (d) => (d.getDay() + 6) % 7
export const pad2 = (n) => String(n).padStart(2, '0')
export const timeStr = (h, m) => `${pad2(h)}:${pad2(m)}`
export const isoDate = (d = new Date()) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

export function minutesOf(hhmm) {
  if (!hhmm || typeof hhmm !== 'string' || !hhmm.includes(':')) return null
  const [h, m] = hhmm.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null
  return h * 60 + m
}

export function durationLabel(inTime, outTime) {
  const a = minutesOf(inTime)
  const b = minutesOf(outTime)
  if (a == null || b == null) return null
  const mins = Math.max(0, b - a)
  return `${Math.floor(mins / 60)} h ${pad2(mins % 60)} m`
}

export function durationMinutes(inTime, outTime, crossMidnight = false) {
  const a = minutesOf(inTime)
  const b = minutesOf(outTime)
  if (a == null || b == null) return 0
  if (b < a && crossMidnight) return 24 * 60 - a + b
  return Math.max(0, b - a)
}

export function formatShortDate(d = new Date()) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function initialsOf(name) {
  return (
    String(name || 'U')
      .trim()
      .split(/\s+/)
      .map((p) => p[0] || '')
      .join('')
      .toUpperCase()
      .slice(0, 2) || 'U'
  )
}

export function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function daysBetweenISO(olderISO, newerISO) {
  const a = new Date(`${olderISO}T00:00:00Z`)
  const b = new Date(`${newerISO}T00:00:00Z`)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0
  return Math.floor((b.getTime() - a.getTime()) / 86400000)
}

export function resolveCampus(db, campusRef) {
  if (!campusRef || !db?.campuses) return null
  const needle = String(campusRef).trim().toLowerCase()
  return (
    db.campuses.find(
      (c) =>
        c.id?.toLowerCase() === needle ||
        c.slug?.toLowerCase() === needle ||
        c.name?.toLowerCase() === needle ||
        c.code?.toLowerCase() === needle,
    ) || null
  )
}

export function isHolidayOnDate(db, dateISO, campusId = null) {
  const holidays = db?.holidays || []
  return (
    holidays.find(
      (h) =>
        h.date === dateISO &&
        (!h.campusId || h.campusId === 'all' || (campusId && h.campusId === campusId)),
    ) || null
  )
}

/**
 * Resolve the committed schedule days active for a user on a given ISO date,
 * consulting historical scheduleVersionsByUser where available.
 */
export function resolveScheduleForDate(db, user, dateISO) {
  const fallback = Array.isArray(user?.days) && user.days.length > 0 ? user.days : ['Mon', 'Thu']
  const versions = db?.scheduleVersionsByUser?.[user?.id]
  if (!Array.isArray(versions) || versions.length === 0) return fallback

  const approved = versions.filter(
    (v) => v.status !== 'Selected' && v.status !== 'Rejected' && Array.isArray(v.days),
  )
  if (approved.length === 0) return fallback

  const matching = approved
    .filter((v) => !v.effectiveFrom || v.effectiveFrom <= dateISO)
    .sort((a, b) => {
      if ((a.effectiveFrom || '') !== (b.effectiveFrom || '')) {
        return (a.effectiveFrom || '') > (b.effectiveFrom || '') ? -1 : 1
      }
      return (a.createdAt || '') > (b.createdAt || '') ? -1 : 1
    })

  if (matching.length > 0) return matching[0].days
  const oldest = [...approved].sort((a, b) =>
    (a.effectiveFrom || '') < (b.effectiveFrom || '') ? -1 : 1,
  )[0]
  return oldest?.days || fallback
}

function makeSeededDay(date, campus = 'Kampala Central', salt = '') {
  const base = hashStr(isoDate(date) + salt)
  if (base % 17 === 0) return null
  const late = base % 5 === 0
  const inMin = late ? 9 * 60 + 4 + (base % 21) : 7 * 60 + 42 + (base % 18)
  const outMin = 16 * 60 + 24 + (base % 42)
  return {
    date: isoDate(date),
    in: timeStr(Math.floor(inMin / 60), inMin % 60),
    out: timeStr(Math.floor(outMin / 60), outMin % 60),
    status: late ? 'late' : 'present',
    campus,
    method: 'QR scan',
  }
}

export function seedRecords(days, now = new Date(), campus = 'Kampala Central', salt = '') {
  const out = []
  for (let offset = -1; offset <= 0; offset++) {
    const anchor = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    const last =
      offset === 0
        ? now.getDate()
        : new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()
    for (let d = 1; d <= last; d++) {
      const date = new Date(anchor.getFullYear(), anchor.getMonth(), d)
      if (offset === 0 && d === now.getDate()) continue
      const name = DAY_NAMES[dayIndex(date)]
      if (!days.includes(name)) continue
      const h = hashStr(isoDate(date) + 'status' + salt)
      if (h % 13 === 0) {
        out.push({
          date: isoDate(date),
          in: null,
          out: null,
          status: 'absent',
          campus,
          method: null,
        })
        continue
      }
      if (h % 11 === 0) {
        out.push({
          date: isoDate(date),
          in: null,
          out: null,
          status: 'excused',
          campus,
          method: 'Approved leave',
        })
        continue
      }
      const rec = makeSeededDay(date, campus, salt)
      if (rec) out.push(rec)
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1))
}

const ROSTER_PEOPLE = [
  ['Daniel Ssemakula', 'Data & Analytics', 0, 'Kampala Central', 'kampala-central', ['Mon', 'Thu'], 'attendee@ias.org'],
  ['Brenda Namazzi', 'Product Design', 0, 'Kampala Central', 'kampala-central', ['Mon', 'Wed', 'Fri'], 'brenda.namazzi@ias.org'],
  ['Ivan Kato', 'Data & Analytics', 3, 'Kampala Central', 'kampala-central', ['Mon', 'Thu'], 'ivan.kato@ias.org'],
  ['Prossy Nalule', 'Engineering', 2, 'Kampala Central', 'kampala-central', ['Tue', 'Thu'], 'prossy.nalule@ias.org'],
  ['Moses Opio', 'Finance', 3, 'Kampala Central', 'kampala-central', ['Mon', 'Wed'], 'moses.opio@ias.org'],
  ['Ritah Apili', 'Engineering', 1, 'Kampala Central', 'kampala-central', ['Mon', 'Tue', 'Thu'], 'ritah.apili@ias.org'],
  ['Samuel Tumwine', 'Product Design', 0, 'Entebbe Innovation Hub', 'entebbe-hub', ['Tue', 'Fri'], 'samuel.tumwine@ias.org'],
  ['Faith Birungi', 'Marketing', 2, 'Entebbe Innovation Hub', 'entebbe-hub', ['Mon', 'Thu'], 'faith.birungi@ias.org'],
  ['Joel Wamala', 'Operations', 0, 'Jinja Field Campus', 'jinja-campus', ['Wed', 'Fri'], 'joel.wamala@ias.org'],
  ['Rebecca Akello', 'Engineering', 1, 'Jinja Field Campus', 'jinja-campus', ['Mon', 'Wed', 'Thu'], 'rebecca.akello@ias.org'],
]

const FLAGS = ['', '', '', 'late-checkout', '', 'missing-checkout', '', '', '', 'device']
const METHODS = ['QR', 'QR', 'QR', 'Manual', 'QR', 'QR', 'QR', 'QR', 'QR', 'QR']

const GENESIS_HASH = '0'.repeat(64)

export function computeAuditHash(prevHash, record) {
  const canonical = JSON.stringify({
    seq: record.seq,
    at: record.at,
    actorId: record.actorId,
    actorEmail: record.actorEmail,
    actorRole: record.actorRole,
    action: record.action,
    targetType: record.targetType || null,
    targetId: record.targetId || null,
    summary: record.summary,
    reason: record.reason || null,
    beforeState: record.beforeState ?? null,
    afterState: record.afterState ?? null,
    meta: record.meta ?? null,
  })
  return crypto.createHash('sha256').update(`${prevHash}|${canonical}`).digest('hex')
}

export function verifyAuditLogIntegrity(auditLogs = []) {
  if (!Array.isArray(auditLogs) || auditLogs.length === 0) {
    return { valid: true, total: 0, verifiedCount: 0, brokenAtSeq: null }
  }
  let expectedPrev = GENESIS_HASH
  for (let i = 0; i < auditLogs.length; i++) {
    const rec = auditLogs[i]
    if (!rec.entryHash || rec.prevHash !== expectedPrev) {
      return {
        valid: false,
        total: auditLogs.length,
        verifiedCount: i,
        brokenAtSeq: rec.seq ?? i + 1,
      }
    }
    const recomputed = computeAuditHash(expectedPrev, rec)
    if (recomputed !== rec.entryHash) {
      return {
        valid: false,
        total: auditLogs.length,
        verifiedCount: i,
        brokenAtSeq: rec.seq ?? i + 1,
      }
    }
    expectedPrev = rec.entryHash
  }
  return {
    valid: true,
    total: auditLogs.length,
    verifiedCount: auditLogs.length,
    brokenAtSeq: null,
  }
}

const jsonSnapshot = (val) => (val === undefined || val === null ? null : JSON.parse(JSON.stringify(val)))

export function appendAuditLog(db, entry) {
  if (!Array.isArray(db.auditLogs)) db.auditLogs = []
  const last = db.auditLogs[db.auditLogs.length - 1]
  const seq = (last?.seq || 0) + 1
  const prevHash = last?.entryHash || GENESIS_HASH
  const nowISO = new Date().toISOString()
  const detailsText =
    typeof entry.details === 'string' ? entry.details : entry.summary || entry.action
  const rawMeta =
    typeof entry.details === 'object' && entry.details !== null
      ? entry.details
      : entry.meta || null

  const record = {
    id: `aud-${seq}-${crypto.randomBytes(3).toString('hex')}`,
    seq,
    at: nowISO,
    timestamp: nowISO,
    type: String(entry.action || 'event').replace(/\./g, '_'),
    category: entry.category || entry.action || 'Event',
    actorId: entry.actorId || 'anonymous',
    actorEmail: entry.actorEmail || 'unknown',
    actor: entry.actorName || entry.actorEmail || 'System',
    actorRole: entry.actorRole || 'unknown',
    campusId: entry.campusId || null,
    action: entry.action,
    targetType: entry.targetType || null,
    targetId: entry.targetId || null,
    target: entry.target || entry.targetId || '—',
    summary: entry.summary || entry.action,
    details: detailsText,
    reason: entry.reason || null,
    beforeState: jsonSnapshot(entry.beforeState),
    afterState: jsonSnapshot(entry.afterState),
    meta: jsonSnapshot(rawMeta),
    prevHash,
    entryHash: '',
  }
  record.entryHash = computeAuditHash(prevHash, record)
  db.auditLogs.push(record)
  return record
}

export function addNotification(db, notif) {
  if (!Array.isArray(db.notifications)) db.notifications = []
  const record = {
    id: `notif-${crypto.randomBytes(4).toString('hex')}`,
    userId: notif.userId || null,
    targetRoles: Array.isArray(notif.targetRoles) ? notif.targetRoles : null,
    campusId: notif.campusId || null,
    type: notif.type || 'info',
    title: notif.title || 'Notification',
    body: notif.body || notif.message || '',
    message: notif.message || notif.body || '',
    to: notif.to || null,
    read: false,
    readAt: null,
    createdAt: notif.createdAt || new Date().toISOString(),
    meta: notif.meta || null,
  }
  db.notifications.unshift(record)
  if (db.notifications.length > 200) db.notifications = db.notifications.slice(0, 200)
  return record
}

export function computeSessionState(session, cfg, nowMin) {
  if (session?.status === 'Cancelled') return 'Cancelled'
  if (session?.status === 'Closed') return 'Closed'

  const openMin = minutesOf(cfg.windowOpen) ?? 7 * 60 + 30
  const lateAfterMin = minutesOf(cfg.lateAfter) ?? 8 * 60 + 15
  const closeMin = minutesOf(cfg.windowClose) ?? 9 * 60 + 30
  const checkoutMin = minutesOf(cfg.checkoutOpen) ?? 16 * 60
  const sessionCloseMin = minutesOf(cfg.sessionClose) ?? 17 * 60

  if (session?.manualOpen && ['Open', 'Late window', 'Check-out'].includes(session.manualState)) {
    return session.manualState
  }

  if (nowMin >= sessionCloseMin) return 'Closed'
  if (nowMin >= checkoutMin) return 'Check-out'
  if (nowMin > lateAfterMin) return 'Late window'
  if (nowMin >= openMin) return 'Open'
  if (session?.manualOpen) return 'Open'
  return 'Created'
}

export function getOrCreateSession(db, campusSlug, dateISO = isoDate(new Date()), now = new Date()) {
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}
  const campus = resolveCampus(db, campusSlug) || db.campuses[0]
  const slug = campus?.slug || campusSlug || 'kampala-central'
  const key = `${slug}:${dateISO}`
  const cfg = getEffectiveConfig(db, slug)
  const nowMin = now.getHours() * 60 + now.getMinutes()

  let session = db.sessions[key]
  if (!session) {
    session = {
      id: key,
      site: slug,
      campusId: slug,
      campus: campus?.name || slug,
      date: dateISO,
      status: 'Created',
      manualOpen: false,
      manualState: null,
      openedAt: null,
      openedBy: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelledReason: null,
      rolledUpAt: null,
      rolledUpBy: null,
      createdAt: now.toISOString(),
    }
    db.sessions[key] = session
  }
  const effectiveState = computeSessionState(session, cfg, nowMin)
  return { ...session, state: effectiveState, effectiveState }
}

function buildStaffUsers(nowISO) {
  return [
    {
      id: 'u-superadmin',
      rosterId: null,
      email: 'superadmin@ias.org',
      name: 'Amara Kigozi',
      firstName: 'Amara',
      initials: 'AK',
      role: 'super_admin',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Executive Governance',
      phone: '+256 772 100 0100',
      studentRef: null,
      cohortId: null,
      device: 'MacBook Pro · Chrome',
      deviceId: 'dev-mbp-ak',
      deviceApproved: true,
      deviceApprovedAt: '2025-01-10',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-01-10',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
    {
      id: 'u-supervisor',
      rosterId: null,
      email: 'supervisor@ias.org',
      name: 'Peter Okello',
      firstName: 'Peter',
      initials: 'PO',
      role: 'supervisor',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Programme Operations',
      phone: '+256 772 100 0101',
      studentRef: null,
      cohortId: null,
      device: 'iPhone 15 · iOS 18',
      deviceId: 'dev-iphone-15-po',
      deviceApproved: true,
      deviceApprovedAt: '2025-09-01',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-09-01',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
    {
      id: 'u-campus-admin',
      rosterId: null,
      email: 'campusadmin@ias.org',
      name: 'Sarah Namukasa',
      firstName: 'Sarah',
      initials: 'SN',
      role: 'campus_admin',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Campus Administration',
      phone: '+256 772 100 0102',
      studentRef: null,
      cohortId: null,
      device: 'MacBook Air · Chrome',
      deviceId: 'dev-mba-sn',
      deviceApproved: true,
      deviceApprovedAt: '2025-09-01',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-09-01',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
    {
      id: 'u-admin',
      rosterId: null,
      email: 'admin@ias.org',
      name: 'David Mugisha',
      firstName: 'David',
      initials: 'DM',
      role: 'programme_admin',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Administration',
      phone: '+256 772 100 0103',
      studentRef: null,
      cohortId: null,
      device: 'MacBook Pro · Chrome',
      deviceId: 'dev-mbp-dm',
      deviceApproved: true,
      deviceApprovedAt: '2025-01-15',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-01-15',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
    {
      id: 'u-auditor',
      rosterId: null,
      email: 'auditor@ias.org',
      name: 'Grace Nakato',
      firstName: 'Grace',
      initials: 'GN',
      role: 'auditor',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Risk & Compliance',
      phone: '+256 772 100 0104',
      studentRef: null,
      cohortId: null,
      device: 'ThinkPad · Firefox',
      deviceId: 'dev-tp-gn',
      deviceApproved: true,
      deviceApprovedAt: '2025-06-01',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-06-01',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
    {
      id: 'u-kiosk',
      rosterId: null,
      email: 'kiosk@ias.org',
      name: 'Kampala Central Kiosk',
      firstName: 'Kiosk',
      initials: 'KK',
      role: 'kiosk',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      programme: 'Kiosk Terminal',
      phone: null,
      studentRef: null,
      cohortId: null,
      device: 'Lobby Display Terminal',
      deviceId: 'dev-kiosk-kampala-central',
      deviceApproved: true,
      deviceApprovedAt: '2025-09-01',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      onboarded: true,
      startedAt: '2025-09-01',
      endedAt: null,
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: nowISO,
      notificationPrefs: { muteReminders: false },
      status: 'active',
    },
  ]
}

export function createSeedDatabase(now = new Date()) {
  const todayISO = isoDate(now)
  const nowISO = now.toISOString()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayISO = isoDate(yesterday)
  const jinjaLastSeen = new Date(now.getTime() - 38 * 60 * 1000)

  const campuses = [
    {
      id: 'kampala-central',
      slug: 'kampala-central',
      code: 'KLA',
      name: 'Kampala Central',
      entrance: 'Main entrance',
      address: 'Plot 14 Nakasero Road, Kampala',
      display: 'online',
      timezone: 'Africa/Kampala',
      minDaysPerWeek: 2,
      crossMidnight: false,
      geofence: { ...DEFAULT_CAMPUS_GEOFENCES['kampala-central'] },
      status: 'active',
    },
    {
      id: 'entebbe-hub',
      slug: 'entebbe-hub',
      code: 'EBB',
      name: 'Entebbe Innovation Hub',
      entrance: 'North lobby',
      address: '22 Airport Road, Entebbe',
      display: 'online',
      timezone: 'Africa/Kampala',
      minDaysPerWeek: 2,
      crossMidnight: false,
      geofence: { ...DEFAULT_CAMPUS_GEOFENCES['entebbe-hub'] },
      status: 'active',
    },
    {
      id: 'jinja-campus',
      slug: 'jinja-campus',
      code: 'JIN',
      name: 'Jinja Field Campus',
      entrance: 'Innovation wing',
      address: '8 Nile Crescent, Jinja',
      display: 'offline',
      timezone: 'Africa/Kampala',
      minDaysPerWeek: 2,
      crossMidnight: false,
      geofence: { ...DEFAULT_CAMPUS_GEOFENCES['jinja-campus'] },
      status: 'active',
    },
  ]

  const cohorts = [
    {
      id: 'cohort-2026-q4',
      name: '2026 Q4 Kampala Cohort',
      campusId: 'kampala-central',
      campus: 'Kampala Central',
      programme: 'All Programmes',
      startDate: '2026-10-06',
      endDate: '2027-03-31',
      minCommittedDays: 2,
      status: 'active',
      createdAt: '2026-10-01T08:00:00.000Z',
    },
    {
      id: 'cohort-entebbe-2026-q4',
      name: '2026 Q4 Entebbe Cohort',
      campusId: 'entebbe-hub',
      campus: 'Entebbe Innovation Hub',
      programme: 'Operations & Design',
      startDate: '2026-10-06',
      endDate: '2027-03-31',
      minCommittedDays: 2,
      status: 'active',
      createdAt: '2026-10-01T08:00:00.000Z',
    },
  ]

  const holidays = [
    {
      id: 'hol-xmas-2026',
      date: '2026-12-25',
      name: 'Christmas Day',
      campusId: 'all',
      campus: 'All campuses',
      type: 'public_holiday',
      createdAt: '2026-10-01T08:00:00.000Z',
      createdBy: 'admin@ias.org',
    },
    {
      id: 'hol-boxing-2026',
      date: '2026-12-26',
      name: 'Boxing Day',
      campusId: 'all',
      campus: 'All campuses',
      type: 'public_holiday',
      createdAt: '2026-10-01T08:00:00.000Z',
      createdBy: 'admin@ias.org',
    },
  ]

  const users = []
  const roster = []
  const todayByUser = {}
  const recordsByUser = {}
  const scheduleVersionsByUser = {}
  const checkEvents = []

  ROSTER_PEOPLE.forEach(([name, programme, statusIndex, campus, campusId, days, email], i) => {
    const personId = 'p' + i
    const userId = i === 0 ? 'u-attendee' : `u-${personId}`
    const isPrimaryAttendee = i === 0
    const h = hashStr(name)
    const late = statusIndex === 3
    const absent = statusIndex === 2
    const manual = statusIndex === 1
    const inMin = late ? 9 * 60 + 6 + (h % 18) : 7 * 60 + 48 + (h % 15)
    const inTime = isPrimaryAttendee || absent ? null : timeStr(Math.floor(inMin / 60), inMin % 60)
    const outTime =
      isPrimaryAttendee || absent || FLAGS[i] === 'missing-checkout'
        ? null
        : timeStr(16, 20 + (h % 30))

    const deviceApproved = i !== 9
    const deviceLabel =
      i === 9
        ? 'Pixel 7a · Android 15 (new)'
        : isPrimaryAttendee
          ? 'Pixel 7a · Android 15'
          : 'Android / iOS Handset'
    const phone = `+256 772 ${String(200 + i).padStart(3, '0')} ${String(1010 + i * 37).padStart(4, '0')}`
    const studentRef = `IAS-2026-${String(i + 1).padStart(4, '0')}`
    const cohortId = campusId === 'entebbe-hub' ? 'cohort-entebbe-2026-q4' : 'cohort-2026-q4'

    users.push({
      id: userId,
      rosterId: personId,
      email,
      name,
      firstName: name.split(' ')[0],
      initials: initialsOf(name),
      role: 'internee',
      campus,
      campusId,
      programme,
      phone,
      studentRef,
      cohortId,
      device: deviceLabel,
      deviceId: isPrimaryAttendee ? 'dev-pixel-7a-ds' : `dev-${personId}`,
      deviceApproved,
      deviceApprovedAt: deviceApproved ? '2026-10-06' : null,
      deviceRemovalRequested: false,
      days: [...days],
      onboarded: isPrimaryAttendee ? false : true,
      startedAt: '2026-10-06',
      endedAt: '2027-03-31',
      emailVerified: true,
      consentVersion: 'v1.0',
      consentAcceptedAt: '2026-10-06T08:00:00.000Z',
      notificationPrefs: { muteReminders: false },
      pendingSchedule: null,
      status: 'active',
    })

    const rosterStatus = isPrimaryAttendee ? 'absent' : absent ? 'absent' : late ? 'late' : 'present'
    const rosterMethod = isPrimaryAttendee || absent ? null : manual ? 'Manual' : METHODS[i]

    roster.push({
      id: personId,
      userId,
      name,
      email,
      phone,
      studentRef,
      cohortId,
      programme,
      campus,
      campusId,
      initials: initialsOf(name),
      status: rosterStatus,
      in: inTime,
      out: outTime,
      method: rosterMethod,
      flag: FLAGS[i] || '',
      held: false,
      days: [...days],
      device: deviceLabel,
      deviceApproved,
      startedAt: '2026-10-06',
      endedAt: '2027-03-31',
    })

    todayByUser[userId] = isPrimaryAttendee
      ? { date: todayISO, status: 'none', in: null, out: null, late: false, campus, method: null }
      : {
          date: todayISO,
          status: absent ? 'none' : outTime ? 'out' : 'in',
          in: inTime,
          out: outTime,
          late,
          campus,
          method: rosterMethod,
        }

    recordsByUser[userId] = seedRecords(days, now, campus, isPrimaryAttendee ? '' : `-${personId}`)
    if (!isPrimaryAttendee && !absent) {
      recordsByUser[userId].push({
        date: todayISO,
        in: inTime,
        out: outTime,
        status: late ? 'late' : 'present',
        campus,
        method: rosterMethod === 'Manual' ? 'Manual' : 'QR scan',
      })
      checkEvents.push({
        id: `ce-seed-${personId}-in`,
        userId,
        personId,
        date: todayISO,
        mode: 'in',
        method: rosterMethod === 'Manual' ? 'Manual' : 'QR scan',
        site: campusId,
        campus,
        deviceId: `dev-${personId}`,
        snapshot_name: name,
        snapshot_campus: campus,
        snapshot_phone: phone,
        clientTime: `${todayISO}T${inTime}:00.000Z`,
        serverTime: `${todayISO}T${inTime}:04.000Z`,
        atTime: inTime,
        processingSeconds: 10 + (i % 7),
        riskScore: i === 9 ? 40 : 0,
        flags: i === 9 ? ['new_device'] : [],
        outcome: 'check-in',
        ip: '10.0.1.1',
      })
    }

    scheduleVersionsByUser[userId] = isPrimaryAttendee
      ? [
          {
            id: 'sv-2',
            days: ['Mon', 'Thu'],
            effectiveFrom: '2026-12-01',
            label: '1 Dec 2026',
            status: 'Active',
            createdAt: '2026-11-28T10:00:00.000Z',
            createdBy: email,
          },
          {
            id: 'sv-1',
            days: ['Mon', 'Wed', 'Fri'],
            effectiveFrom: '2026-10-06',
            label: '6 Oct 2026',
            status: 'Superseded',
            createdAt: '2026-10-06T08:00:00.000Z',
            createdBy: email,
          },
        ]
      : [
          {
            id: `sv-${personId}-1`,
            days: [...days],
            effectiveFrom: '2026-10-06',
            label: '6 Oct 2026',
            status: 'Active',
            createdAt: '2026-10-06T08:00:00.000Z',
            createdBy: email,
          },
        ]
  })

  users.push(...buildStaffUsers(nowISO))

  const requests = [
    {
      id: 'r1',
      userId: 'u-attendee',
      personId: 'p0',
      name: 'Daniel Ssemakula',
      initials: 'DS',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      type: 'Correction',
      date: 'Mon 7 Dec',
      isoDate: '2026-12-07',
      detail: 'Missing check-out',
      status: 'open',
      note: 'Left early for a hospital appointment.',
      createdAt: '2026-12-07T16:00:00.000Z',
      queueId: null,
    },
    {
      id: 'r2',
      userId: 'u-attendee',
      personId: 'p0',
      name: 'Daniel Ssemakula',
      initials: 'DS',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      type: 'Leave',
      date: 'Thu 17 Dec',
      isoDate: '2026-12-17',
      detail: 'Full day',
      status: 'resolved',
      note: 'Approved by supervisor.',
      createdAt: '2026-12-05T10:30:00.000Z',
      queueId: null,
    },
    {
      id: 'r-q1',
      userId: 'u-p5',
      personId: 'p5',
      name: 'Ritah Apili',
      initials: 'RA',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      type: 'Correction',
      date: formatShortDate(yesterday),
      isoDate: yesterdayISO,
      detail: 'Missing check-out',
      status: 'open',
      note: 'Left site for a client visit and forgot to check out.',
      createdAt: nowISO,
      queueId: 'q1',
    },
    {
      id: 'r-q2',
      userId: 'u-p9',
      personId: 'p9',
      name: 'Rebecca Akello',
      initials: 'RA',
      campus: 'Jinja Field Campus',
      campusId: 'jinja-campus',
      type: 'Device',
      date: formatShortDate(now),
      isoDate: todayISO,
      detail: 'New device',
      status: 'open',
      note: 'My old phone broke. Same person, new handset.',
      createdAt: nowISO,
      queueId: 'q2',
    },
    {
      id: 'r-q3',
      userId: 'u-p2',
      personId: 'p2',
      name: 'Ivan Kato',
      initials: 'IK',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      type: 'Correction',
      date: formatShortDate(now),
      isoDate: todayISO,
      detail: 'Marked late by mistake',
      status: 'open',
      note: 'Taxi broke down. I was at my desk by 08:25 but my phone had died.',
      createdAt: nowISO,
      queueId: 'q3',
    },
  ]

  const queue = [
    {
      id: 'q1',
      requestId: 'r-q1',
      personId: 'p5',
      userId: 'u-p5',
      name: 'Ritah Apili',
      initials: 'RA',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      category: 'Missing check-out',
      issue: 'Missing check-out',
      requested: 'Fix check-out · yesterday 17:40',
      reason: 'Left site for a client visit and forgot to check out.',
      requestType: 'Correction',
      targetDate: yesterdayISO,
      correctedOut: '17:40',
      status: 'pending',
      createdAt: nowISO,
    },
    {
      id: 'q2',
      requestId: 'r-q2',
      personId: 'p9',
      userId: 'u-p9',
      name: 'Rebecca Akello',
      initials: 'RA',
      campus: 'Jinja Field Campus',
      campusId: 'jinja-campus',
      category: 'New device',
      issue: 'New device',
      requested: 'Approve device · Pixel 7a',
      reason: 'My old phone broke. Same person, new handset.',
      requestType: 'Device',
      pendingDeviceId: 'dev-p9-pixel7a-new',
      pendingDeviceLabel: 'Pixel 7a · Android 15 (new)',
      riskScore: 40,
      flags: ['new_device'],
      targetDate: todayISO,
      status: 'pending',
      createdAt: nowISO,
    },
    {
      id: 'q3',
      requestId: 'r-q3',
      personId: 'p2',
      userId: 'u-p2',
      name: 'Ivan Kato',
      initials: 'IK',
      campus: 'Kampala Central',
      campusId: 'kampala-central',
      category: 'Late',
      issue: 'Late by 34 min',
      requested: 'Present instead of Late · today 09:04',
      reason: 'Taxi broke down. I was at my desk by 08:25 but my phone had died.',
      requestType: 'Correction',
      targetDate: todayISO,
      correctedIn: '08:10',
      status: 'pending',
      createdAt: nowISO,
    },
  ]

  const displays = {
    'kampala-central': {
      site: 'kampala-central',
      siteName: 'Kampala Central',
      entrance: 'Main entrance',
      status: 'online',
      lastHeartbeatAt: new Date(now.getTime() - 4 * 1000).toISOString(),
      lastRotationAt: new Date(now.getTime() - 4 * 1000).toISOString(),
      rotationNonce: 0,
      uptimePct: 99.9,
      missedChecks: 0,
    },
    'entebbe-hub': {
      site: 'entebbe-hub',
      siteName: 'Entebbe Innovation Hub',
      entrance: 'North lobby',
      status: 'online',
      lastHeartbeatAt: new Date(now.getTime() - 11 * 1000).toISOString(),
      lastRotationAt: new Date(now.getTime() - 11 * 1000).toISOString(),
      rotationNonce: 0,
      uptimePct: 99.4,
      missedChecks: 0,
    },
    'jinja-campus': {
      site: 'jinja-campus',
      siteName: 'Jinja Field Campus',
      entrance: 'Innovation wing',
      status: 'offline',
      lastHeartbeatAt: jinjaLastSeen.toISOString(),
      lastRotationAt: jinjaLastSeen.toISOString(),
      rotationNonce: 0,
      uptimePct: 94.2,
      missedChecks: 3,
    },
  }

  const flags = [
    {
      id: 'flg-seed-1',
      queueId: 'q2',
      personId: 'p9',
      userId: 'u-p9',
      name: 'Rebecca Akello',
      campus: 'Jinja Field Campus',
      campusId: 'jinja-campus',
      severity: 'medium',
      riskScore: 40,
      flags: ['new_device'],
      reason: 'Unrecognized device submitted during morning check-in',
      status: 'open',
      createdAt: nowISO,
    },
  ]

  const notifications = [
    {
      id: 'notif-seed-jinja',
      userId: null,
      targetRoles: ['supervisor', 'campus_admin', 'programme_admin', 'super_admin'],
      campusId: 'jinja-campus',
      type: 'kiosk_offline',
      title: 'Kiosk offline: Jinja Field Campus',
      body: 'No heartbeat received for 38 minutes. Switched to offline failover.',
      message: 'No heartbeat received for 38 minutes. Switched to offline failover.',
      to: '/supervisor/display',
      read: false,
      readAt: null,
      createdAt: nowISO,
    },
    {
      id: 'notif-seed-queue',
      userId: null,
      targetRoles: ['supervisor', 'campus_admin', 'super_admin'],
      campusId: 'kampala-central',
      type: 'queue_alert',
      title: '3 pending exceptions at Kampala Central',
      body: 'Review missing check-out, new device approval, and late correction.',
      message: 'Review missing check-out, new device approval, and late correction.',
      to: '/supervisor/exceptions',
      read: false,
      readAt: null,
      createdAt: nowISO,
    },
  ]

  const drills = [
    {
      id: 'drill-seed-1',
      backupRef: 'ias-backup-2026-12-01.json',
      outcome: 'passed',
      recoveryTimeMinutes: 4,
      notes: 'Quarterly disaster recovery verification drill — JSON & audit hash chain verified.',
      integrityValid: true,
      executedBy: 'admin@ias.org',
      executedAt: '2026-12-01T10:00:00.000Z',
    },
  ]

  const satisfactionRatings = [
    { id: 'sat-1', userId: 'u-p1', campusId: 'kampala-central', rating: 5, comment: 'Fast morning QR scan.', createdAt: nowISO },
    { id: 'sat-2', userId: 'u-p6', campusId: 'entebbe-hub', rating: 4, comment: 'Backup code works reliably.', createdAt: nowISO },
    { id: 'sat-3', userId: 'u-p8', campusId: 'jinja-campus', rating: 5, comment: 'Clear schedule tracker.', createdAt: nowISO },
  ]

  const db = {
    meta: {
      version: 2,
      seededAt: nowISO,
      savedOn: todayISO,
    },
    systemConfig: { ...DEFAULT_SYSTEM_CONFIG, campusOverrides: {} },
    campuses,
    cohorts,
    holidays,
    sessions: {},
    kioskCredentials: {},
    kioskTokens: [],
    kioskTokenRedemptions: [],
    idempotencyKeys: [],
    rateLimits: { otp: {}, scan: {} },
    users,
    roster,
    todayByUser,
    recordsByUser,
    scheduleVersionsByUser,
    checkEvents,
    requests,
    queue,
    decisions: [],
    displays,
    offlineQueue: [],
    otpChallenges: {},
    notifications,
    flags,
    drills,
    retentionRuns: [],
    satisfactionRatings,
    logbooks: buildSeedLogbooks(now),
    breaksByUser: {},
    certificates: [],
    webhooks: [],
    auditLogs: [],
  }

  getOrCreateSession(db, 'kampala-central', todayISO, now)
  getOrCreateSession(db, 'entebbe-hub', todayISO, now)
  getOrCreateSession(db, 'jinja-campus', todayISO, now)

  appendAuditLog(db, {
    actorId: 'system',
    actorEmail: 'system@ias.org',
    actorRole: 'system',
    action: 'system.seeded',
    category: 'System',
    targetType: 'database',
    targetId: 'ias-db',
    target: 'IAS Database',
    summary: 'Initialized internship attendance database with 3 campuses, 7 roles, and 10-intern roster',
    details: { campuses: 3, rosterCount: roster.length, queueCount: queue.length },
  })

  return db
}

/**
 * Upgrade older persisted v1 databases seamlessly to v2 schema.
 */
export function ensureDbSchema(db) {
  if (!db || typeof db !== 'object') return createSeedDatabase()
  const now = new Date()
  const nowISO = now.toISOString()

  db.systemConfig = {
    ...DEFAULT_SYSTEM_CONFIG,
    ...(db.systemConfig || {}),
    requiredHours:
      Number.isFinite(Number(db.systemConfig?.requiredHours)) && Number(db.systemConfig?.requiredHours) > 0
        ? Number(db.systemConfig.requiredHours)
        : DEFAULT_SYSTEM_CONFIG.requiredHours,
    geofenceEnabled: Boolean(db.systemConfig?.geofenceEnabled),
    geofenceRadiusMeters:
      Number.isFinite(Number(db.systemConfig?.geofenceRadiusMeters)) &&
      Number(db.systemConfig?.geofenceRadiusMeters) >= 10
        ? Number(db.systemConfig.geofenceRadiusMeters)
        : DEFAULT_SYSTEM_CONFIG.geofenceRadiusMeters,
    campusOverrides: { ...(db.systemConfig?.campusOverrides || {}) },
  }

  if (!Array.isArray(db.campuses)) db.campuses = []
  const codeDefaults = { 'kampala-central': 'KLA', 'entebbe-hub': 'EBB', 'jinja-campus': 'JIN' }
  db.campuses.forEach((c) => {
    if (!c.slug) c.slug = String(c.id || c.name || 'campus').toLowerCase().replace(/\s+/g, '-')
    if (!c.id) c.id = c.slug
    if (!c.code) c.code = codeDefaults[c.slug] || c.slug.slice(0, 3).toUpperCase()
    if (!c.status) c.status = 'active'
    if (c.minDaysPerWeek == null) c.minDaysPerWeek = 2
    if (c.crossMidnight == null) c.crossMidnight = false
    c.geofence = normalizeGeofenceConfig(c.geofence, c.slug)
    // Strip legacy static seeded KPI numbers if they are leftover on disk
    delete c.expected
    delete c.present
    delete c.late
    delete c.absent
    delete c.unaccounted
  })

  if (!Array.isArray(db.cohorts)) {
    db.cohorts = [
      {
        id: 'cohort-2026-q4',
        name: '2026 Q4 Kampala Cohort',
        campusId: 'kampala-central',
        campus: 'Kampala Central',
        programme: 'All Programmes',
        startDate: '2026-10-06',
        endDate: '2027-03-31',
        minCommittedDays: 2,
        status: 'active',
        createdAt: '2026-10-01T08:00:00.000Z',
      },
    ]
  }
  if (!Array.isArray(db.holidays)) {
    db.holidays = [
      {
        id: 'hol-xmas-2026',
        date: '2026-12-25',
        name: 'Christmas Day',
        campusId: 'all',
        campus: 'All campuses',
        type: 'public_holiday',
        createdAt: '2026-10-01T08:00:00.000Z',
        createdBy: 'admin@ias.org',
      },
    ]
  }

  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}
  if (!db.kioskCredentials || typeof db.kioskCredentials !== 'object') db.kioskCredentials = {}
  if (!Array.isArray(db.kioskTokens)) db.kioskTokens = []
  if (!Array.isArray(db.kioskTokenRedemptions)) db.kioskTokenRedemptions = []
  if (!Array.isArray(db.idempotencyKeys)) db.idempotencyKeys = []
  if (!db.rateLimits || typeof db.rateLimits !== 'object') db.rateLimits = { otp: {}, scan: {} }
  if (!db.rateLimits.otp) db.rateLimits.otp = {}
  if (!db.rateLimits.scan) db.rateLimits.scan = {}
  if (!Array.isArray(db.checkEvents)) db.checkEvents = []
  if (!Array.isArray(db.notifications)) db.notifications = []
  if (!Array.isArray(db.flags)) db.flags = []
  if (!Array.isArray(db.drills)) {
    db.drills = [
      {
        id: 'drill-seed-1',
        backupRef: 'ias-backup-2026-12-01.json',
        outcome: 'passed',
        recoveryTimeMinutes: 4,
        notes: 'Baseline disaster recovery drill verified.',
        integrityValid: true,
        executedBy: 'admin@ias.org',
        executedAt: '2026-12-01T10:00:00.000Z',
      },
    ]
  }
  if (!Array.isArray(db.retentionRuns)) db.retentionRuns = []
  if (!Array.isArray(db.logbooks)) db.logbooks = buildSeedLogbooks(now)
  if (!db.breaksByUser || typeof db.breaksByUser !== 'object') db.breaksByUser = {}
  if (!Array.isArray(db.certificates)) db.certificates = []
  if (!Array.isArray(db.webhooks)) db.webhooks = []
  if (!Array.isArray(db.satisfactionRatings)) {
    db.satisfactionRatings = [
      { id: 'sat-1', userId: 'u-p1', campusId: 'kampala-central', rating: 5, comment: 'Fast morning QR scan.', createdAt: nowISO },
      { id: 'sat-2', userId: 'u-p6', campusId: 'entebbe-hub', rating: 4, comment: 'Backup code works reliably.', createdAt: nowISO },
    ]
  }

  if (!Array.isArray(db.users)) db.users = []
  if (!Array.isArray(db.roster)) db.roster = []

  // Ensure staff users for all roles exist and upgrade legacy admin@ias.org to programme_admin
  const adminUser = db.users.find((u) => u.email?.toLowerCase() === 'admin@ias.org')
  if (adminUser && adminUser.role === 'admin') {
    adminUser.role = 'programme_admin'
  }
  const staffDefaults = buildStaffUsers(nowISO)
  for (const staff of staffDefaults) {
    if (!db.users.some((u) => u.email?.toLowerCase() === staff.email)) {
      db.users.push(staff)
    }
  }

  // Enrich user & roster fields
  db.users.forEach((u, idx) => {
    if (u.phone === undefined) u.phone = `+256 772 ${String(300 + idx).padStart(3, '0')} 0000`
    if (u.studentRef === undefined) {
      u.studentRef = u.role === 'internee' ? `IAS-2026-${String(idx + 1).padStart(4, '0')}` : null
    }
    if (u.cohortId === undefined) {
      u.cohortId =
        u.role === 'internee'
          ? u.campusId === 'entebbe-hub'
            ? 'cohort-entebbe-2026-q4'
            : 'cohort-2026-q4'
          : null
    }
    if (u.endedAt === undefined) u.endedAt = u.role === 'internee' ? '2027-03-31' : null
    if (u.emailVerified === undefined) u.emailVerified = true
    if (u.consentVersion === undefined) u.consentVersion = db.systemConfig.privacyNoticeVersion || 'v1.0'
    if (u.consentAcceptedAt === undefined) u.consentAcceptedAt = u.startedAt ? `${u.startedAt}T08:00:00.000Z` : nowISO
    if (!u.notificationPrefs) u.notificationPrefs = { muteReminders: false }
    if (u.pendingSchedule === undefined) u.pendingSchedule = null
  })

  db.roster.forEach((r) => {
    const u = db.users.find((user) => user.id === r.userId || user.rosterId === r.id)
    if (u) {
      if (!r.email) r.email = u.email
      if (!r.phone) r.phone = u.phone
      if (!r.studentRef) r.studentRef = u.studentRef
      if (!r.cohortId) r.cohortId = u.cohortId
      if (!r.endedAt) r.endedAt = u.endedAt
    }
  })

  // Ensure audit log entries have hash-chain metadata when upgrading legacy DB
  if (!Array.isArray(db.auditLogs)) db.auditLogs = []
  let needsChainInit = db.auditLogs.some((l) => !l.entryHash)
  if (needsChainInit) {
    let prev = GENESIS_HASH
    db.auditLogs.forEach((l, i) => {
      if (!l.seq) l.seq = i + 1
      if (!l.at) l.at = l.timestamp || nowISO
      l.prevHash = prev
      l.entryHash = computeAuditHash(prev, l)
      prev = l.entryHash
    })
  }

  db.meta = { ...(db.meta || {}), version: 2 }
  return db
}

let cachedDb = null
let cachedDbPath = null
let writeLock = Promise.resolve()

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

export function loadDb() {
  const dbPath = getDbPath()
  if (cachedDb && cachedDbPath === dbPath) return cachedDb

  if (fs.existsSync(dbPath)) {
    try {
      const raw = fs.readFileSync(dbPath, 'utf8')
      const parsed = JSON.parse(raw)
      const upgraded = ensureDbSchema(parsed)
      cachedDb = upgraded
      cachedDbPath = dbPath
      return cachedDb
    } catch {
      // Fall back to fresh seed if JSON was corrupted
    }
  }

  cachedDb = createSeedDatabase()
  cachedDbPath = dbPath
  writeJsonAtomic(dbPath, cachedDb)
  return cachedDb
}

export function saveDb(db) {
  const dbPath = getDbPath()
  cachedDb = db
  cachedDbPath = dbPath
  writeJsonAtomic(dbPath, db)
  return db
}

export function withDb(mutator) {
  const run = async () => {
    const db = loadDb()
    const result = await mutator(db)
    saveDb(db)
    return result
  }
  const next = writeLock.then(run, run)
  writeLock = next.catch(() => {})
  return next
}

export function resetDatabase() {
  return withDb((db) => {
    const fresh = createSeedDatabase()
    Object.keys(db).forEach((k) => delete db[k])
    Object.assign(db, fresh)
    appendAuditLog(db, {
      actorId: 'system',
      actorEmail: 'system@ias.org',
      actorRole: 'system',
      action: 'demo.reset',
      category: 'System',
      targetType: 'database',
      targetId: 'ias-db',
      summary: 'Demo database reset to fresh deterministic seed',
    })
    return db
  })
}

export function ensureUserToday(db, user, todayISO = isoDate(new Date())) {
  if (!db.todayByUser) db.todayByUser = {}
  const existing = db.todayByUser[user.id]
  if (!existing || existing.date !== todayISO) {
    db.todayByUser[user.id] = {
      date: todayISO,
      status: 'none',
      in: null,
      out: null,
      late: false,
      campus: user.campus || 'Kampala Central',
      method: null,
    }
  }
  return db.todayByUser[user.id]
}

export function getRoleAuthority(role) {
  const norm = normalizeRole(role || 'internee')
  if (norm === 'super_admin') {
    return {
      role: 'super_admin',
      label: 'Super Admin',
      scope: 'All campuses · Full system & role governance',
      canPromoteAdmins: true,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary:
        'Highest authority. Can grant or revoke Admin roles, approve or reject events, and manage all campuses and system settings.',
      permissions: [
        'manage_admin_roles',
        'approve_events',
        'create_events',
        'manage_campuses',
        'manage_users',
        'manage_settings',
        'view_audit_logs',
        'manage_attendance',
      ],
    }
  }
  if (norm === 'programme_admin') {
    return {
      role: 'programme_admin',
      label: 'Programme Admin',
      scope: 'All campuses · Programme operations',
      canPromoteAdmins: false,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary:
        'Manages programme operations, campuses, and event approvals across all sites. Cannot grant or modify Admin roles.',
      permissions: [
        'approve_events',
        'create_events',
        'manage_campuses',
        'manage_non_admin_users',
        'manage_settings',
        'view_audit_logs',
        'manage_attendance',
      ],
    }
  }
  if (norm === 'campus_admin') {
    return {
      role: 'campus_admin',
      label: 'Campus Admin',
      scope: 'Assigned campus · Site administration',
      canPromoteAdmins: false,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary: 'Manages interns, supervisors, and event approvals within their assigned campus.',
      permissions: [
        'approve_events',
        'create_events',
        'manage_campus_users',
        'view_audit_logs',
        'manage_attendance',
      ],
    }
  }
  if (norm === 'supervisor') {
    return {
      role: 'supervisor',
      label: 'Supervisor / Organizer',
      scope: 'Assigned campus · Attendance & event drafting',
      canPromoteAdmins: false,
      canApproveEvents: false,
      canCreateEvents: true,
      canAuditOnly: false,
      summary:
        'Reviews attendance, exceptions, and logbooks. Can propose new events, which require Admin permission to start.',
      permissions: [
        'create_events_pending_approval',
        'review_exceptions',
        'review_logbooks',
        'manage_sessions',
      ],
    }
  }
  if (norm === 'auditor') {
    return {
      role: 'auditor',
      label: 'Auditor',
      scope: 'All campuses · Read-only compliance',
      canPromoteAdmins: false,
      canApproveEvents: false,
      canCreateEvents: false,
      canAuditOnly: true,
      summary: 'Strictly read-only access to attendance records, events, and hash-chained audit logs.',
      permissions: ['view_all_events', 'view_audit_logs', 'export_reports'],
    }
  }
  if (norm === 'kiosk') {
    return {
      role: 'kiosk',
      label: 'Kiosk Terminal',
      scope: 'Assigned campus · Display terminal',
      canPromoteAdmins: false,
      canApproveEvents: false,
      canCreateEvents: false,
      canAuditOnly: false,
      summary: 'Dedicated check-in/check-out QR display terminal.',
      permissions: ['display_kiosk_qr'],
    }
  }
  return {
    role: 'internee',
    label: 'Attendee / Intern',
    scope: 'Personal · Check-in, logbook & approved events',
    canPromoteAdmins: false,
    canApproveEvents: false,
    canCreateEvents: false,
    canAuditOnly: false,
    summary: 'Checks in/out, submits logbooks and exception requests, and registers for Admin-approved events.',
    permissions: ['self_checkin', 'submit_logbooks', 'register_approved_events'],
  }
}

export function sanitizeUser(user) {
  if (!user) return null
  const deviceStatus = user.deviceRemovalRequested
    ? 'pending'
    : user.deviceApproved
      ? 'approved'
      : user.deviceId
        ? user.rosterId === 'p9'
          ? 'pending'
          : 'revoked'
        : 'none'
  return {
    id: user.id,
    rosterId: user.rosterId ?? null,
    email: user.email,
    name: user.name,
    firstName: user.firstName || user.name.split(' ')[0],
    initials: user.initials || initialsOf(user.name),
    role: user.role,
    effectiveRole: normalizeRole(user.role),
    authority: getRoleAuthority(user.role),
    campus: user.campus,
    campusId: user.campusId,
    programme: user.programme,
    phone: user.phone || null,
    studentRef: user.studentRef || null,
    cohortId: user.cohortId || null,
    device: user.device,
    deviceId: user.deviceId,
    deviceApproved: Boolean(user.deviceApproved),
    deviceStatus,
    deviceApprovedAt: user.deviceApprovedAt || null,
    deviceRemovalRequested: Boolean(user.deviceRemovalRequested),
    days: Array.isArray(user.days) ? user.days : ['Mon', 'Thu'],
    pendingSchedule: user.pendingSchedule || null,
    onboarded: Boolean(user.onboarded),
    startedAt: user.startedAt || '2026-10-06',
    endedAt: user.endedAt || null,
    emailVerified: Boolean(user.emailVerified ?? true),
    consentVersion: user.consentVersion || 'v1.0',
    consentAcceptedAt: user.consentAcceptedAt || null,
    notificationPrefs: user.notificationPrefs || { muteReminders: false },
    status: user.status || 'active',
  }
}
