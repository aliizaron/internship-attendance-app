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
  selfRegistrationEnabled: false,
  attendanceRetentionDays: 365,
  evidenceRetentionDays: 90,
  privacyNoticeVersion: 'v1.0',
  campusOverrides: {},
}

export const DEFAULT_CAMPUS_GEOFENCES = {}

export function normalizeGeofenceConfig(geofence, slug = '') {
  const fallback = DEFAULT_CAMPUS_GEOFENCES[slug] || {
    enabled: false,
    lat: 0,
    lng: 0,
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

export function buildSeedLogbooks() {
  return []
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
  if (!campusRef || !Array.isArray(db?.campuses) || db.campuses.length === 0) return null
  const needle = String(campusRef).trim().toLowerCase()
  if (!needle) return null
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

function makeSeededDay(date, campus = null, salt = '') {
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

export function seedRecords(days, now = new Date(), campus = null, salt = '') {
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
  const campuses = Array.isArray(db.campuses) ? db.campuses : []
  if (campuses.length === 0) return null
  const campus = resolveCampus(db, campusSlug) || (!campusSlug ? campuses[0] : null)
  const slug = campus?.slug || null
  if (!slug) return null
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

export function createSeedDatabase(now = new Date()) {
  const todayISO = isoDate(now)
  const nowISO = now.toISOString()

  const db = {
    meta: {
      version: 2,
      seededAt: nowISO,
      savedOn: todayISO,
    },
    systemConfig: { ...DEFAULT_SYSTEM_CONFIG, campusOverrides: {} },
    campuses: [],
    cohorts: [],
    holidays: [],
    sessions: {},
    kioskCredentials: {},
    kioskTokens: [],
    kioskTokenRedemptions: [],
    idempotencyKeys: [],
    rateLimits: { otp: {}, scan: {} },
    users: [],
    roster: [],
    todayByUser: {},
    recordsByUser: {},
    scheduleVersionsByUser: {},
    checkEvents: [],
    requests: [],
    queue: [],
    decisions: [],
    displays: {},
    offlineQueue: [],
    otpChallenges: {},
    notifications: [],
    flags: [],
    drills: [],
    retentionRuns: [],
    satisfactionRatings: [],
    logbooks: [],
    events: [],
    breaksByUser: {},
    certificates: [],
    webhooks: [],
    auditLogs: [],
  }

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
    selfRegistrationEnabled:
      db.systemConfig?.selfRegistrationEnabled === undefined
        ? DEFAULT_SYSTEM_CONFIG.selfRegistrationEnabled
        : Boolean(db.systemConfig.selfRegistrationEnabled),
    campusOverrides: { ...(db.systemConfig?.campusOverrides || {}) },
  }

  if (!Array.isArray(db.campuses)) db.campuses = []
  db.campuses.forEach((c) => {
    if (!c.slug) c.slug = String(c.id || c.name || 'location').toLowerCase().replace(/\s+/g, '-')
    if (!c.id) c.id = c.slug
    if (!c.code) c.code = c.slug.slice(0, 3).toUpperCase()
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
    db.cohorts = []
  }
  if (!Array.isArray(db.holidays)) {
    db.holidays = []
  }
  if (!db.displays || typeof db.displays !== 'object') db.displays = {}

  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {}
  if (!db.kioskCredentials || typeof db.kioskCredentials !== 'object') db.kioskCredentials = {}
  if (!Array.isArray(db.kioskTokens)) db.kioskTokens = []
  if (!Array.isArray(db.kioskTokenRedemptions)) db.kioskTokenRedemptions = []
  if (!Array.isArray(db.idempotencyKeys)) db.idempotencyKeys = []
  if (!db.rateLimits || typeof db.rateLimits !== 'object') db.rateLimits = { otp: {}, scan: {} }
  if (!db.rateLimits.otp) db.rateLimits.otp = {}
  if (!db.rateLimits.scan) db.rateLimits.scan = {}
  if (!db.todayByUser || typeof db.todayByUser !== 'object') db.todayByUser = {}
  if (!db.recordsByUser || typeof db.recordsByUser !== 'object') db.recordsByUser = {}
  if (!db.scheduleVersionsByUser || typeof db.scheduleVersionsByUser !== 'object') db.scheduleVersionsByUser = {}
  if (!Array.isArray(db.checkEvents)) db.checkEvents = []
  if (!Array.isArray(db.requests)) db.requests = []
  if (!Array.isArray(db.queue)) db.queue = []
  if (!Array.isArray(db.decisions)) db.decisions = []
  if (!Array.isArray(db.notifications)) db.notifications = []
  if (!Array.isArray(db.flags)) db.flags = []
  if (!Array.isArray(db.drills)) db.drills = []
  if (!Array.isArray(db.retentionRuns)) db.retentionRuns = []
  if (!Array.isArray(db.logbooks)) db.logbooks = []
  if (!Array.isArray(db.events)) db.events = []
  if (!db.breaksByUser || typeof db.breaksByUser !== 'object') db.breaksByUser = {}
  if (!Array.isArray(db.certificates)) db.certificates = []
  if (!Array.isArray(db.webhooks)) db.webhooks = []
  if (!Array.isArray(db.satisfactionRatings)) db.satisfactionRatings = []

  if (!Array.isArray(db.users)) db.users = []
  if (!Array.isArray(db.roster)) db.roster = []

  // Upgrade legacy admin@ias.org if present; leave users empty when uninitialized so first sign-in claims Super Admin
  const adminUser = db.users.find((u) => u.email?.toLowerCase() === 'admin@ias.org')
  if (adminUser && adminUser.role === 'admin') {
    adminUser.role = 'programme_admin'
  }

  // Enrich user & roster fields
  db.users.forEach((u, idx) => {
    if (u.campus === undefined) u.campus = null
    if (u.campusId === undefined) u.campusId = null
    if (u.phone === undefined) u.phone = `+256 772 ${String(300 + idx).padStart(3, '0')} 0000`
    if (u.studentRef === undefined) {
      u.studentRef = u.role === 'internee' ? `IAS-2026-${String(idx + 1).padStart(4, '0')}` : null
    }
    if (u.cohortId === undefined) {
      u.cohortId = null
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
      campus: user.campus || null,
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
      scope: 'All project locations · Full system & role governance',
      canPromoteAdmins: true,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary:
        'Highest authority. Can grant or revoke Admin roles, approve or reject events, and manage all project locations and system settings.',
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
      scope: 'All project locations · Programme operations',
      canPromoteAdmins: false,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary:
        'Manages programme operations, project locations, and event approvals across all sites. Cannot grant or modify Admin roles.',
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
      label: 'Location Admin',
      scope: 'Assigned project location · Site administration',
      canPromoteAdmins: false,
      canApproveEvents: true,
      canCreateEvents: true,
      canAuditOnly: false,
      summary: 'Manages members, supervisors, and event approvals within their assigned project location.',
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
      scope: 'Assigned project location · Attendance & event drafting',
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
      scope: 'All project locations · Read-only compliance',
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
      scope: 'Assigned project location · Display terminal',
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
    label: 'Member / Attendee',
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
