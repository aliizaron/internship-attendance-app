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

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const VALID_SCHEDULE_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const WINDOW = { open: '07:30', close: '09:30', checkout: '15:30', lateAfter: '08:15' }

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

export function durationMinutes(inTime, outTime) {
  const a = minutesOf(inTime)
  const b = minutesOf(outTime)
  if (a == null || b == null) return 0
  return Math.max(0, b - a)
}

export function formatShortDate(d = new Date()) {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function initialsOf(name) {
  return String(name || 'U')
    .trim()
    .split(/\s+/)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'U'
}

export function hashStr(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

function makeSeededDay(date, campus = 'Lagos Main', salt = '') {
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

export function seedRecords(days, now = new Date(), campus = 'Lagos Main', salt = '') {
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
  ['Adaeze Okafor', 'Data & Analytics', 0, 'Lagos Main', 'lagos-main', ['Mon', 'Thu'], 'adaeze@example.com'],
  ['Tunde Bakare', 'Product Design', 0, 'Lagos Main', 'lagos-main', ['Mon', 'Wed', 'Fri'], 'tunde.bakare@example.com'],
  ['Zainab Yusuf', 'Data & Analytics', 3, 'Lagos Main', 'lagos-main', ['Mon', 'Thu'], 'zainab.yusuf@example.com'],
  ['Emeka Nwosu', 'Engineering', 2, 'Lagos Main', 'lagos-main', ['Tue', 'Thu'], 'emeka.nwosu@example.com'],
  ['Fatima Bello', 'Finance', 3, 'Lagos Main', 'lagos-main', ['Mon', 'Wed'], 'fatima.bello@example.com'],
  ['Chidi Obi', 'Engineering', 1, 'Lagos Main', 'lagos-main', ['Mon', 'Tue', 'Thu'], 'chidi.obi@example.com'],
  ['Aisha Mohammed', 'Product Design', 0, 'Lagos Main', 'lagos-main', ['Tue', 'Fri'], 'aisha.mohammed@example.com'],
  ['Samuel Adeyemi', 'Marketing', 2, 'Lagos Main', 'lagos-main', ['Mon', 'Thu'], 'samuel.adeyemi@example.com'],
  ['Ngozi Eze', 'Finance', 0, 'Lagos Main', 'lagos-main', ['Wed', 'Fri'], 'ngozi.eze@example.com'],
  ['Ibrahim Sule', 'Engineering', 1, 'Lagos Main', 'lagos-main', ['Mon', 'Wed', 'Thu'], 'ibrahim.sule@example.com'],
  ['Halima Danjuma', 'Data & Analytics', 0, 'Abuja Annex', 'abuja-annex', ['Mon', 'Thu'], 'halima.danjuma@example.com'],
  ['Kelechi Onu', 'Marketing', 3, 'Abuja Annex', 'abuja-annex', ['Tue', 'Thu'], 'kelechi.onu@example.com'],
  ['Blessing Ijeoma', 'Operations', 0, 'Abuja Annex', 'abuja-annex', ['Mon', 'Wed', 'Fri'], 'blessing.ijeoma@example.com'],
  ['Yusuf Aliyu', 'Operations', 2, 'Abuja Annex', 'abuja-annex', ['Tue', 'Fri'], 'yusuf.aliyu@example.com'],
  ['Amara Chukwu', 'Product Design', 0, 'Ibadan Hub', 'ibadan-hub', ['Mon', 'Thu'], 'amara.chukwu@example.com'],
  ['Segun Ojo', 'Engineering', 0, 'Ibadan Hub', 'ibadan-hub', ['Wed', 'Fri'], 'segun.ojo@example.com'],
]

const FLAGS = ['', '', '', 'late-checkout', '', 'missing-checkout', '', '', '', 'device', '', '', '', '', '', '']
const METHODS = ['QR', 'QR', 'QR', 'Manual', 'QR', 'QR', 'QR', 'QR', 'QR', 'QR', 'QR', 'QR', 'Manual', 'QR', 'QR', 'QR']

export function createSeedDatabase(now = new Date()) {
  const todayISO = isoDate(now)
  const nowISO = now.toISOString()
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  const yesterdayISO = isoDate(yesterday)
  const ibadanLastSeen = new Date(now.getTime() - 38 * 60 * 1000)

  const campuses = [
    {
      id: 'lagos-main',
      slug: 'lagos-main',
      name: 'Lagos Main',
      entrance: 'Main entrance',
      expected: 48,
      present: 39,
      late: 4,
      absent: 3,
      unaccounted: 2,
      display: 'online',
      timezone: 'Africa/Lagos',
    },
    {
      id: 'abuja-annex',
      slug: 'abuja-annex',
      name: 'Abuja Annex',
      entrance: 'North lobby',
      expected: 22,
      present: 18,
      late: 2,
      absent: 1,
      unaccounted: 1,
      display: 'online',
      timezone: 'Africa/Lagos',
    },
    {
      id: 'ibadan-hub',
      slug: 'ibadan-hub',
      name: 'Ibadan Hub',
      entrance: 'Innovation wing',
      expected: 14,
      present: 11,
      late: 1,
      absent: 2,
      unaccounted: 0,
      display: 'offline',
      timezone: 'Africa/Lagos',
    },
  ]

  const users = []
  const roster = []
  const todayByUser = {}
  const recordsByUser = {}
  const scheduleVersionsByUser = {}

  ROSTER_PEOPLE.forEach(([name, programme, statusIndex, campus, campusId, days, email], i) => {
    const personId = 'p' + i
    const userId = i === 0 ? 'u-adaeze' : `u-${personId}`
    const isAdaeze = i === 0
    const h = hashStr(name)
    const late = statusIndex === 3
    const absent = statusIndex === 2
    const manual = statusIndex === 1
    const inMin = late ? 9 * 60 + 6 + (h % 18) : 7 * 60 + 48 + (h % 15)
    const inTime = isAdaeze || absent ? null : timeStr(Math.floor(inMin / 60), inMin % 60)
    const outTime =
      isAdaeze || absent || FLAGS[i] === 'missing-checkout'
        ? null
        : timeStr(16, 20 + (h % 30))

    const deviceApproved = i !== 9 // Ibrahim Sule (p9) has pending new device approval
    const deviceLabel = i === 9 ? 'Pixel 7a · Android 15 (new)' : isAdaeze ? 'Pixel 7a · Android 15' : 'Android / iOS Handset'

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
      device: deviceLabel,
      deviceId: isAdaeze ? 'dev-pixel-7a-ao' : `dev-${personId}`,
      deviceApproved,
      deviceApprovedAt: deviceApproved ? '2026-10-06' : null,
      deviceRemovalRequested: false,
      days: [...days],
      onboarded: isAdaeze ? false : true,
      startedAt: '2026-10-06',
      status: 'active',
    })

    const rosterStatus = isAdaeze ? 'absent' : absent ? 'absent' : late ? 'late' : 'present'
    const rosterMethod = isAdaeze || absent ? null : manual ? 'Manual' : METHODS[i]

    roster.push({
      id: personId,
      userId,
      name,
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
    })

    todayByUser[userId] = isAdaeze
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

    recordsByUser[userId] = seedRecords(days, now, campus, isAdaeze ? '' : `-${personId}`)
    if (!isAdaeze && !absent) {
      recordsByUser[userId].push({
        date: todayISO,
        in: inTime,
        out: outTime,
        status: late ? 'late' : 'present',
        campus,
        method: rosterMethod === 'Manual' ? 'Manual' : 'QR scan',
      })
    }

    scheduleVersionsByUser[userId] = isAdaeze
      ? [
          {
            id: 'sv-2',
            days: ['Mon', 'Thu'],
            effectiveFrom: '2026-12-01',
            label: '1 Dec 2026',
            status: 'Current',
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
            status: 'Current',
            createdAt: '2026-10-06T08:00:00.000Z',
            createdBy: email,
          },
        ]
  })

  // Staff accounts: Supervisor & Admin
  users.push(
    {
      id: 'u-supervisor',
      rosterId: null,
      email: 'supervisor@ias.edu',
      name: 'Chukwuma Nwankwo',
      firstName: 'Chukwuma',
      initials: 'CN',
      role: 'supervisor',
      campus: 'Lagos Main',
      campusId: 'lagos-main',
      programme: 'Programme Operations',
      device: 'iPhone 15 · iOS 18',
      deviceId: 'dev-iphone-15-cn',
      deviceApproved: true,
      deviceApprovedAt: '2025-09-01',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-09-01',
      status: 'active',
    },
    {
      id: 'u-admin',
      rosterId: null,
      email: 'admin@ias.edu',
      name: 'Dr. Ngozi Okonkwo',
      firstName: 'Ngozi',
      initials: 'NO',
      role: 'admin',
      campus: 'Lagos Main',
      campusId: 'lagos-main',
      programme: 'Administration',
      device: 'MacBook Pro · Chrome',
      deviceId: 'dev-mbp-no',
      deviceApproved: true,
      deviceApprovedAt: '2025-01-15',
      deviceRemovalRequested: false,
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      onboarded: true,
      startedAt: '2025-01-15',
      status: 'active',
    },
  )

  const requests = [
    {
      id: 'r1',
      userId: 'u-adaeze',
      personId: 'p0',
      name: 'Adaeze Okafor',
      initials: 'AO',
      campus: 'Lagos Main',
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
      userId: 'u-adaeze',
      personId: 'p0',
      name: 'Adaeze Okafor',
      initials: 'AO',
      campus: 'Lagos Main',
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
      name: 'Chidi Obi',
      initials: 'CO',
      campus: 'Lagos Main',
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
      name: 'Ibrahim Sule',
      initials: 'IS',
      campus: 'Lagos Main',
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
      name: 'Zainab Yusuf',
      initials: 'ZY',
      campus: 'Lagos Main',
      type: 'Correction',
      date: formatShortDate(now),
      isoDate: todayISO,
      detail: 'Marked late by mistake',
      status: 'open',
      note: 'Bus broke down. I was at my desk by 08:25 but my phone had died.',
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
      name: 'Chidi Obi',
      initials: 'CO',
      campus: 'Lagos Main',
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
      name: 'Ibrahim Sule',
      initials: 'IS',
      campus: 'Lagos Main',
      category: 'New device',
      issue: 'New device',
      requested: 'Approve device · Pixel 7a',
      reason: 'My old phone broke. Same person, new handset.',
      requestType: 'Device',
      targetDate: todayISO,
      status: 'pending',
      createdAt: nowISO,
    },
    {
      id: 'q3',
      requestId: 'r-q3',
      personId: 'p2',
      userId: 'u-p2',
      name: 'Zainab Yusuf',
      initials: 'ZY',
      campus: 'Lagos Main',
      category: 'Late',
      issue: 'Late by 34 min',
      requested: 'Present instead of Late · today 09:04',
      reason: 'Bus broke down. I was at my desk by 08:25 but my phone had died.',
      requestType: 'Correction',
      targetDate: todayISO,
      correctedIn: '08:10',
      status: 'pending',
      createdAt: nowISO,
    },
  ]

  const displays = {
    'lagos-main': {
      site: 'lagos-main',
      siteName: 'Lagos Main',
      entrance: 'Main entrance',
      status: 'online',
      lastHeartbeatAt: new Date(now.getTime() - 4 * 1000).toISOString(),
      lastRotationAt: new Date(now.getTime() - 4 * 1000).toISOString(),
      rotationNonce: 0,
      uptimePct: 99.9,
      missedChecks: 0,
    },
    'abuja-annex': {
      site: 'abuja-annex',
      siteName: 'Abuja Annex',
      entrance: 'North lobby',
      status: 'online',
      lastHeartbeatAt: new Date(now.getTime() - 11 * 1000).toISOString(),
      lastRotationAt: new Date(now.getTime() - 11 * 1000).toISOString(),
      rotationNonce: 0,
      uptimePct: 99.4,
      missedChecks: 0,
    },
    'ibadan-hub': {
      site: 'ibadan-hub',
      siteName: 'Ibadan Hub',
      entrance: 'Innovation wing',
      status: 'offline',
      lastHeartbeatAt: ibadanLastSeen.toISOString(),
      lastRotationAt: ibadanLastSeen.toISOString(),
      rotationNonce: 0,
      uptimePct: 94.2,
      missedChecks: 3,
    },
  }

  const auditLogs = [
    {
      id: 'aud-1',
      seq: 1,
      at: nowISO,
      timestamp: nowISO,
      type: 'system_seeded',
      category: 'System',
      actorId: 'system',
      actorEmail: 'system@ias.edu',
      actor: 'System',
      actorRole: 'system',
      action: 'system.seeded',
      targetType: 'database',
      targetId: 'ias-db',
      target: 'IAS Database',
      summary: 'Initialized internship attendance database with 3 campuses and 16-intern roster',
      details: 'Initialized internship attendance database with 3 campuses and 16-intern roster',
      meta: { campuses: 3, rosterCount: roster.length, queueCount: queue.length },
    },
  ]

  return {
    meta: {
      version: 1,
      seededAt: nowISO,
      savedOn: todayISO,
    },
    campuses,
    users,
    roster,
    todayByUser,
    recordsByUser,
    scheduleVersionsByUser,
    requests,
    queue,
    decisions: [],
    displays,
    offlineQueue: [],
    otpChallenges: {},
    auditLogs,
  }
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
      cachedDb = JSON.parse(raw)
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
      actorEmail: 'demo@ias.edu',
      actorRole: 'system',
      action: 'demo.reset',
      targetType: 'database',
      targetId: 'ias-db',
      summary: 'Demo database reset to fresh deterministic seed',
    })
    return db
  })
}

export function appendAuditLog(db, entry) {
  if (!Array.isArray(db.auditLogs)) db.auditLogs = []
  const seq = (db.auditLogs[db.auditLogs.length - 1]?.seq || 0) + 1
  const nowISO = new Date().toISOString()
  const detailsText =
    typeof entry.details === 'string'
      ? entry.details
      : entry.summary || entry.action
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
    action: entry.action,
    targetType: entry.targetType || null,
    targetId: entry.targetId || null,
    target: entry.target || entry.targetId || '—',
    summary: entry.summary || entry.action,
    details: detailsText,
    meta: typeof entry.details === 'object' && entry.details !== null ? entry.details : entry.meta || null,
  }
  db.auditLogs.push(record)
  return record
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
      campus: user.campus || 'Lagos Main',
      method: null,
    }
  }
  return db.todayByUser[user.id]
}

export function sanitizeUser(user) {
  if (!user) return null
  const deviceStatus = user.deviceRemovalRequested
    ? 'pending'
    : user.deviceApproved
      ? 'approved'
      : user.rosterId === 'p9'
        ? 'pending'
        : 'revoked'
  return {
    id: user.id,
    rosterId: user.rosterId ?? null,
    email: user.email,
    name: user.name,
    firstName: user.firstName || user.name.split(' ')[0],
    initials: user.initials || initialsOf(user.name),
    role: user.role,
    campus: user.campus,
    campusId: user.campusId,
    programme: user.programme,
    device: user.device,
    deviceId: user.deviceId,
    deviceApproved: Boolean(user.deviceApproved),
    deviceStatus,
    deviceApprovedAt: user.deviceApprovedAt || null,
    deviceRemovalRequested: Boolean(user.deviceRemovalRequested),
    days: Array.isArray(user.days) ? user.days : ['Mon', 'Thu'],
    onboarded: Boolean(user.onboarded),
    startedAt: user.startedAt || '2026-10-06',
    status: user.status || 'active',
  }
}
