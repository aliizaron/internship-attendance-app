import crypto from 'node:crypto'
import express from 'express'
import cors from 'cors'
import { registerEventRoutes } from './events.js'
import {
  DAY_NAMES,
  DEFAULT_SYSTEM_CONFIG,
  IS_VERCEL,
  VALID_ROLES,
  VALID_SCHEDULE_DAYS,
  addNotification,
  appendAuditLog,
  dayIndex,
  daysBetweenISO,
  durationLabel,
  durationMinutes,
  ensureUserToday,
  formatShortDate,
  getDbPath,
  getEffectiveConfig,
  getOrCreateSession,
  initialsOf,
  isCampusScopedRole,
  isHolidayOnDate,
  isProgrammeAdminRole,
  isSuperAdminRole,
  isoDate,
  loadDb,
  minutesOf,
  normalizeGeofenceConfig,
  normalizeRole,
  pad2,
  resolveCampus,
  sanitizeUser as sanitizeDbUser,
  timeStr,
  verifyAuditLogIntegrity,
  withDb,
} from './db.js'
import { createBroadcaster, registerNextGenRoutes } from './nextgen.js'
import {
  checkAndRecordScanRateLimit,
  checkOtpRateLimit,
  createOtpChallenge,
  extractBearerToken,
  getGoogleClientId,
  hashPassword,
  isSmtpConfigured,
  isValidEmail,
  normalizeEmail,
  recordOtpAttempt,
  sendOtpEmail,
  signJwt,
  verifyGoogleIdToken,
  verifyJwt,
  verifyOtpChallenge,
  verifyPassword,
} from './auth.js'
import {
  buildKioskToken,
  checkKioskSilence,
  issueKioskCredentials,
  recordDisplayHeartbeat,
  resolveWindowState,
  revokeKioskToken,
  verifyKioskKey,
  verifyScanCredential,
} from './kiosk.js'
import {
  buildDailyRosterReport,
  buildMonthlySummaryReport,
  buildSupervisorSummaryReport,
  buildWeeklyComplianceReport,
  exportReport,
  exportSubjectData,
} from './reports.js'

const MONTHS = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
}

function parseUserDateToISO(input, now = new Date()) {
  if (!input) return null
  const s = String(input).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = s.match(/(?:[A-Za-z]{3}\s+)?(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?/)
  if (!m) return null
  const day = Number(m[1])
  const monthIdx = MONTHS[m[2].toLowerCase()]
  const year = m[3] ? Number(m[3]) : now.getFullYear()
  if (monthIdx == null || day < 1 || day > 31) return null
  return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`
}

function enumerateIsoRange(startISO, endISO) {
  const out = []
  const cur = new Date(`${startISO}T00:00:00Z`)
  const end = new Date(`${endISO}T00:00:00Z`)
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime())) return out
  while (cur <= end && out.length < 90) {
    const dName = DAY_NAMES[dayIndex(cur)]
    if (dName !== 'Sun') out.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

function nextMondayISO(now = new Date()) {
  const idx = dayIndex(now)
  const add = idx === 0 ? 7 : 7 - idx
  const d = new Date(now)
  d.setDate(now.getDate() + add)
  return isoDate(d)
}

function formatDayMonthYear(d = new Date()) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

function computeUserStats(user, records, now = new Date()) {
  const todayISO = isoDate(now)
  const monday = new Date(now)
  monday.setDate(now.getDate() - dayIndex(now))
  const mondayISO = isoDate(monday)
  const monthPrefix = todayISO.slice(0, 7)
  const days = Array.isArray(user.days) && user.days.length > 0 ? user.days : ['Mon', 'Thu']

  const counted = (r) => r.status === 'present' || r.status === 'late' || r.status === 'half-day'
  const weekDone = records.filter((r) => r.date >= mondayISO && r.date <= todayISO && counted(r)).length
  const monthDone = records.filter((r) => r.date.startsWith(monthPrefix) && counted(r)).length

  let monthTarget = 0
  for (let d = 1; d <= now.getDate(); d++) {
    const dt = new Date(now.getFullYear(), now.getMonth(), d)
    if (days.includes(DAY_NAMES[dayIndex(dt)])) monthTarget++
  }

  return {
    weekDone,
    weekTarget: days.length,
    monthDone,
    monthTarget: Math.max(monthTarget, days.length),
  }
}

function deriveNameFromEmail(email) {
  const local = email.split('@')[0] || 'Member'
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function provisionUser(
  db,
  {
    email,
    name,
    role = 'internee',
    campusName = null,
    programme = 'Data & Analytics',
    phone = null,
    studentRef = null,
    cohortId = null,
    days = null,
    startedAt = null,
    endedAt = null,
    bindDefaultDevice = false,
  },
) {
  const normalized = normalizeEmail(email)
  const existing = db.users.find((u) => normalizeEmail(u.email) === normalized)
  if (existing) return { user: existing, created: false }

  const resolvedRole = VALID_ROLES.includes(role) ? role : 'internee'
  const displayName = (name && String(name).trim()) || deriveNameFromEmail(normalized)
  const cleanCampusName =
    campusName != null && String(campusName).trim() ? String(campusName).trim() : null
  const campusObj =
    (cleanCampusName ? resolveCampus(db, cleanCampusName) : null) ||
    (Array.isArray(db.campuses) && db.campuses.length > 0 ? db.campuses[0] : null)

  const todayISO = isoDate(new Date())
  const nowISO = new Date().toISOString()
  const userId = `u-${crypto.randomBytes(4).toString('hex')}`
  const rosterId = resolvedRole === 'internee' ? `p-${userId}` : null
  if (!Array.isArray(db.roster)) db.roster = []
  const initials = initialsOf(displayName)
  const resolvedCohortId =
    cohortId ||
    (resolvedRole === 'internee'
      ? (campusObj ? db.cohorts?.find((c) => c.campusId === campusObj.slug)?.id : null) ||
        db.cohorts?.[0]?.id ||
        null
      : null)
  const defaultDays =
    Array.isArray(days) && days.length >= 2
      ? days
      : resolvedRole === 'internee'
        ? ['Mon', 'Thu']
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

  const user = {
    id: userId,
    rosterId,
    email: normalized,
    name: displayName,
    firstName: displayName.split(/\s+/)[0] || displayName,
    initials,
    role: resolvedRole,
    campus: campusObj ? campusObj.name : null,
    campusId: campusObj ? campusObj.slug : null,
    programme,
    phone: phone || null,
    studentRef:
      studentRef ||
      (resolvedRole === 'internee' ? `IAS-2026-${String(db.users.length + 1).padStart(4, '0')}` : null),
    cohortId: resolvedCohortId,
    device: bindDefaultDevice ? 'Web / Mobile Device' : null,
    deviceId: bindDefaultDevice ? `dev-${userId}` : null,
    deviceApproved: bindDefaultDevice,
    deviceApprovedAt: bindDefaultDevice ? todayISO : null,
    deviceRemovalRequested: false,
    days: defaultDays,
    pendingSchedule: null,
    onboarded: resolvedRole !== 'internee',
    startedAt: startedAt || todayISO,
    endedAt: endedAt || (resolvedRole === 'internee' ? '2027-03-31' : null),
    emailVerified: true,
    consentVersion: db.systemConfig?.privacyNoticeVersion || 'v1.0',
    consentAcceptedAt: nowISO,
    notificationPrefs: { muteReminders: false },
    status: 'active',
  }

  db.users.push(user)

  if (rosterId) {
    db.roster.push({
      id: rosterId,
      userId,
      name: displayName,
      email: normalized,
      phone: user.phone,
      studentRef: user.studentRef,
      cohortId: user.cohortId,
      programme,
      campus: user.campus,
      campusId: user.campusId,
      initials,
      status: 'absent',
      in: null,
      out: null,
      method: null,
      flag: '',
      held: false,
      days: [...defaultDays],
      device: user.device,
      deviceApproved: user.deviceApproved,
      startedAt: user.startedAt,
      endedAt: user.endedAt,
    })
  }

  if (!db.todayByUser) db.todayByUser = {}
  db.todayByUser[userId] = {
    date: todayISO,
    status: 'none',
    in: null,
    out: null,
    late: false,
    campus: user.campus,
    method: null,
  }

  if (!db.recordsByUser) db.recordsByUser = {}
  db.recordsByUser[userId] = []

  if (!db.scheduleVersionsByUser) db.scheduleVersionsByUser = {}
  db.scheduleVersionsByUser[userId] = [
    {
      id: `sv-${userId}-1`,
      days: [...defaultDays],
      effectiveFrom: user.startedAt,
      label: formatDayMonthYear(new Date()),
      status: 'Active',
      createdAt: nowISO,
      createdBy: normalized,
    },
  ]

  return { user, created: true }
}

function bindUserDevice(db, user, deviceId, deviceLabel) {
  const cleanId = deviceId != null ? String(deviceId).trim() : ''
  const cleanLabel = deviceLabel != null ? String(deviceLabel).trim() : ''
  if (!cleanId && !cleanLabel) return false

  user.deviceId = cleanId || user.deviceId || `dev-${user.id}`
  user.device = cleanLabel || user.device || 'Web / Mobile Device'
  user.deviceApproved = true
  user.deviceApprovedAt = isoDate(new Date())
  user.deviceRemovalRequested = false

  const rosterRow = findRosterRowForUser(db, user)
  if (rosterRow) {
    rosterRow.device = user.device
    rosterRow.deviceApproved = true
  }
  return true
}

function buildDeviceView(user) {
  return {
    name: user.device || (user.deviceId ? 'Approved handset' : 'No bound device'),
    deviceId: user.deviceId || null,
    approved: Boolean(user.deviceApproved),
    approvedAt: user.deviceApprovedAt || null,
    removalRequested: Boolean(user.deviceRemovalRequested),
    status: user.deviceRemovalRequested
      ? 'pending-removal'
      : user.deviceApproved
        ? 'active'
        : user.deviceId
          ? 'pending'
          : 'unbound',
  }
}

function findRosterRowForUser(db, user) {
  if (!user) return null
  return db.roster.find((r) => (user.rosterId && r.id === user.rosterId) || r.userId === user.id) || null
}

function findUserForRosterRow(db, row) {
  if (!row) return null
  return db.users.find((u) => (row.userId && u.id === row.userId) || u.rosterId === row.id) || null
}

function sanitizeUser(user) {
  const sanitized = sanitizeDbUser(user)
  if (!sanitized) return null
  const { passwordHash: _passwordHash, ...rest } = sanitized
  return {
    ...rest,
    hasPassword: Boolean(user?.passwordHash),
  }
}

function parseOptionalPassword(password) {
  if (password === undefined || password === null || password === '') {
    return { provided: false, value: null }
  }
  if (typeof password !== 'string' || password.length < 8) {
    return {
      provided: true,
      error: 'Password must be at least 8 characters long.',
    }
  }
  return { provided: true, value: password }
}

function setAuthCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    `ias_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}`,
  )
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', 'ias_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
}

function requireAuth(req, res, next) {
  const token = extractBearerToken(req)
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' })
  }
  const payload = verifyJwt(token)
  if (!payload) {
    return res.status(401).json({ error: 'Invalid or expired session token' })
  }
  const db = loadDb()
  const user = db.users.find((u) => u.id === payload.sub)
  if (!user) {
    return res.status(401).json({ error: 'Session user no longer exists' })
  }
  if (user.status === 'disabled' || user.status === 'suspended') {
    return res.status(403).json({ error: 'Account is disabled' })
  }
  req.authPayload = payload
  req.user = user

  // Enforce strict read-only (GET only) for auditor across all mutations
  if (normalizeRole(user.role) === 'auditor' && req.method !== 'GET' && req.method !== 'HEAD') {
    if (req.path !== '/api/auth/logout') {
      return res.status(403).json({ error: 'Auditor role is strictly read-only.' })
    }
  }

  next()
}

function requireRole(...roles) {
  const normalizedAllowed = new Set(roles.map(normalizeRole))
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' })
    }
    const userNorm = normalizeRole(req.user.role)
    const allowed =
      normalizedAllowed.has(userNorm) ||
      (userNorm === 'super_admin' && normalizedAllowed.has('programme_admin'))
    if (!allowed) {
      return res.status(403).json({ error: `Requires ${roles.join(' or ')} role` })
    }
    next()
  }
}

function resolveScopedCampus(db, req, requestedCampusRef = null) {
  const raw = requestedCampusRef ? String(requestedCampusRef).trim() : ''
  const isAll = !raw || ['all', 'all campuses', 'all project locations', 'all locations', 'all sites'].includes(raw.toLowerCase())

  if (isCampusScopedRole(req.user.role)) {
    const ownCampus = resolveCampus(db, req.user.campusId || req.user.campus)
    const ownSlug = ownCampus?.slug || req.user.campusId || null
    if (!ownSlug) {
      if (!isAll) {
        return { errorStatus: 403, error: 'No project location assigned to your account.' }
      }
      return {
        campusSlug: Array.isArray(db.campuses) && db.campuses.length > 0 ? '__unassigned__' : null,
        campus: null,
        scoped: true,
      }
    }
    if (!isAll) {
      const requested = resolveCampus(db, raw)
      if (!requested || requested.slug !== ownSlug) {
        return { errorStatus: 403, error: 'Access restricted to your assigned project location.' }
      }
    }
    return { campusSlug: ownSlug, campus: ownCampus, scoped: true }
  }

  if (!isAll) {
    const requested = resolveCampus(db, raw)
    if (!requested) {
      return { errorStatus: 404, error: `Unknown project location: ${raw}` }
    }
    return { campusSlug: requested.slug, campus: requested, scoped: false }
  }

  return { campusSlug: null, campus: null, scoped: false }
}

function assertTargetCampusAccess(db, req, targetCampusRef) {
  if (!isCampusScopedRole(req.user.role)) return null
  const ownCampus = resolveCampus(db, req.user.campusId || req.user.campus)
  const ownSlug = ownCampus?.slug || req.user.campusId
  const targetCampus = resolveCampus(db, targetCampusRef)
  const targetSlug = targetCampus?.slug || targetCampusRef
  if (targetSlug && ownSlug && targetSlug !== ownSlug) {
    return { errorStatus: 403, error: 'Cannot access or modify records outside your assigned project location.' }
  }
  return null
}

function assertSeparationOfDuties(req, targetUserId, targetPersonId = null, actionName = 'decision') {
  if (
    (targetUserId && req.user.id === targetUserId) ||
    (targetPersonId && req.user.rosterId && req.user.rosterId === targetPersonId)
  ) {
    return {
      errorStatus: 403,
      error: `Separation of duties violation: you cannot perform ${actionName} on your own record.`,
    }
  }
  return null
}

function findIdempotentResponse(db, userId, scope, key) {
  if (!key) return null
  const scopeKey = `${userId}:${scope}:${key}`
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const hit = (db.idempotencyKeys || []).find(
    (entry) => entry.scopeKey === scopeKey && new Date(entry.createdAt).getTime() >= cutoff,
  )
  return hit || null
}

function storeIdempotentResponse(db, userId, scope, key, status, body) {
  if (!key || status >= 500) return
  if (!Array.isArray(db.idempotencyKeys)) db.idempotencyKeys = []
  const scopeKey = `${userId}:${scope}:${key}`
  const filtered = db.idempotencyKeys.filter((e) => e.scopeKey !== scopeKey)
  filtered.push({
    scopeKey,
    status,
    body,
    createdAt: new Date().toISOString(),
  })
  db.idempotencyKeys = filtered.slice(-500)
}

function parseCsvRows(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) return []

  const splitLine = (line) => {
    const out = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = !inQuotes
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim())
        cur = ''
      } else {
        cur += ch
      }
    }
    out.push(cur.trim())
    return out
  }

  const first = splitLine(lines[0]).map((c) => c.toLowerCase())
  const hasHeader = first.includes('email') || first.includes('name')
  const headers = hasHeader ? first : ['name', 'email', 'programme', 'campus', 'phone', 'studentref', 'days']
  const dataLines = hasHeader ? lines.slice(1) : lines

  return dataLines.map((line) => {
    const cols = splitLine(line)
    const obj = {}
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? ''
    })
    const daysRaw = obj.days || obj.schedule || ''
    const days = daysRaw
      ? daysRaw
          .split(/[;|,/]+/)
          .map((d) => d.trim())
          .filter((d) => VALID_SCHEDULE_DAYS.includes(d))
      : undefined
    return {
      name: obj.name || obj.fullname || '',
      email: obj.email || '',
      programme: obj.programme || '',
      campus: obj.campus || obj.campusid || '',
      phone: obj.phone || '',
      studentRef: obj.studentref || obj.student_ref || obj.ref || '',
      days,
    }
  })
}

function buildDynamicCampuses(db, now = new Date()) {
  const nowMs = now.getTime()
  const todayISO = isoDate(now)
  const cfg = getEffectiveConfig(db)
  const silenceMin = Number(cfg.kioskSilenceAlertMinutes ?? 5)

  return (db.campuses || []).map((c) => {
    const campusRoster = (db.roster || []).filter(
      (r) => r.campusId === c.slug || r.campus === c.name,
    )
    let present = 0
    let late = 0
    let absent = 0
    let excused = 0
    for (const r of campusRoster) {
      if (r.status === 'present' || r.status === 'half-day') present++
      else if (r.status === 'late') late++
      else if (r.status === 'excused') excused++
      else absent++
    }
    const expected = campusRoster.length
    const unaccounted = (db.queue || []).filter(
      (q) => q.campusId === c.slug || q.campus === c.name,
    ).length
    const rate = expected > 0 ? Math.round(((present + late) / expected) * 100) : 0

    const d = db.displays?.[c.slug] || {
      site: c.slug,
      siteName: c.name,
      entrance: c.entrance,
      status: c.display || 'online',
      lastHeartbeatAt: now.toISOString(),
      lastRotationAt: now.toISOString(),
      uptimePct: 99.5,
    }
    const hbMs = new Date(d.lastHeartbeatAt || d.lastRotationAt || nowMs).getTime()
    const secondsSinceHeartbeat = Math.max(0, Math.floor((nowMs - hbMs) / 1000))
    const minutesSilent = Math.floor(secondsSinceHeartbeat / 60)
    const online = (d.status || 'online') === 'online'
    const silenceAlert = !online || minutesSilent >= silenceMin
    const lastRotation = online
      ? secondsSinceHeartbeat < 60
        ? `${secondsSinceHeartbeat} s ago`
        : `${minutesSilent} m ago`
      : new Date(hbMs).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    const session = getOrCreateSession(db, c.slug, todayISO, now)

    return {
      ...c,
      site: c.slug,
      online,
      display: online ? 'online' : 'offline',
      expected,
      present,
      late,
      absent,
      excused,
      unaccounted,
      rate,
      lastRotation,
      secondsSinceHeartbeat,
      minutesSilent,
      silenceAlert,
      uptimePct: d.uptimePct ?? 99.5,
      sessionState: session.state,
      hasKioskKey: Boolean(db.kioskCredentials?.[c.slug]?.keyHash),
    }
  })
}

function buildAdminMetrics(db, campusSlug = null, now = new Date()) {
  const events = (db.checkEvents || []).filter((e) => !campusSlug || e.site === campusSlug)
  const rejectedLogs = (db.auditLogs || []).filter(
    (l) =>
      l.action === 'attendance.scan_rejected' &&
      (!campusSlug || !l.campusId || l.campusId === campusSlug),
  )
  const acceptedScans = events.filter((e) => e.mode !== 'manual' && e.outcome !== 'held').length
  const totalScanAttempts = events.filter((e) => e.mode !== 'manual').length + rejectedLogs.length
  const signInSuccessRate =
    totalScanAttempts > 0 ? Math.round((acceptedScans / totalScanAttempts) * 1000) / 10 : 100

  const durations = events
    .map((e) => Number(e.processingSeconds))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b)
  const medianSignInSeconds =
    durations.length > 0 ? durations[Math.floor(durations.length / 2)] : 12.4

  const allRecords = (db.users || [])
    .filter((u) => u.role === 'internee' && (!campusSlug || u.campusId === campusSlug))
    .flatMap((u) => db.recordsByUser?.[u.id] || [])
  const manualRecords = allRecords.filter((r) => r.method === 'Manual').length
  const totalRecords = allRecords.length
  const manualEntryRate =
    totalRecords > 0 ? Math.round((manualRecords / totalRecords) * 1000) / 10 : 0

  const pendingQueue = (db.queue || []).filter(
    (q) => !campusSlug || q.campusId === campusSlug,
  ).length
  const totalDecisions = (db.decisions || []).length
  const exceptionRate =
    totalRecords > 0
      ? Math.round(((pendingQueue + totalDecisions) / totalRecords) * 1000) / 10
      : 0

  const displays = (db.campuses || [])
    .filter((c) => !campusSlug || c.slug === campusSlug)
    .map((c) => db.displays?.[c.slug])
    .filter(Boolean)
  const kioskUptimeRate =
    displays.length > 0
      ? Math.round(
          (displays.reduce((acc, d) => acc + Number(d.uptimePct ?? (d.status === 'online' ? 99.5 : 85)), 0) /
            displays.length) *
            10,
        ) / 10
      : 100

  const flags = (db.flags || []).filter((f) => !campusSlug || f.campusId === campusSlug)
  const resolvedFlags = flags.filter((f) => f.status === 'confirmed' || f.status === 'dismissed')
  const confirmedFlags = resolvedFlags.filter((f) => f.status === 'confirmed')
  const flagConfirmationRate =
    resolvedFlags.length > 0
      ? Math.round((confirmedFlags.length / resolvedFlags.length) * 1000) / 10
      : 0

  const ratings = (db.satisfactionRatings || []).filter(
    (r) => !campusSlug || !r.campusId || r.campusId === campusSlug,
  )
  const interneeSatisfaction =
    ratings.length > 0
      ? Math.round((ratings.reduce((acc, r) => acc + Number(r.rating), 0) / ratings.length) * 10) / 10
      : 0

  return {
    generatedAt: now.toISOString(),
    campusId: campusSlug || 'all',
    signInSuccessRate,
    successfulSignInRate: signInSuccessRate,
    medianSignInSeconds,
    medianSignInTimeSec: medianSignInSeconds,
    manualEntryRate,
    exceptionRate,
    kioskUptimeRate,
    kioskUptime: kioskUptimeRate,
    flagConfirmationRate,
    interneeSatisfaction,
    satisfactionScore: interneeSatisfaction,
    counts: {
      totalCheckEvents: events.length,
      totalRecords,
      manualRecords,
      pendingQueue,
      openFlags: flags.filter((f) => f.status === 'open' || f.status === 'escalated').length,
      resolvedFlags: resolvedFlags.length,
      confirmedFlags: confirmedFlags.length,
      satisfactionResponses: ratings.length,
    },
  }
}

function buildDailyDigest(db, { campusSlug = null, dateISO = isoDate(new Date()), now = new Date() }) {
  const cfg = getEffectiveConfig(db, campusSlug)
  const roster = (db.roster || []).filter((r) => !campusSlug || r.campusId === campusSlug)
  const dayName = DAY_NAMES[dayIndex(new Date(`${dateISO}T12:00:00Z`))]

  let expected = 0
  let present = 0
  let late = 0
  let halfDay = 0
  let missingCheckout = 0
  let absent = 0
  let excused = 0
  let unaccounted = 0

  for (const r of roster) {
    const user = findUserForRosterRow(db, r)
    const scheduled = (r.days || ['Mon', 'Thu']).includes(dayName)
    const holiday = isHolidayOnDate(db, dateISO, r.campusId)
    const rec = user ? (db.recordsByUser?.[user.id] || []).find((x) => x.date === dateISO) : null

    if (scheduled && !holiday) expected++
    if (rec) {
      if (rec.status === 'present') present++
      else if (rec.status === 'late') late++
      else if (rec.status === 'half-day') halfDay++
      else if (rec.status === 'excused') excused++
      else if (rec.status === 'absent') absent++
      if (rec.in && !rec.out) missingCheckout++
    } else if (holiday) {
      excused++
    } else if (scheduled) {
      unaccounted++
    }
  }

  const pendingQueue = (db.queue || []).filter((q) => !campusSlug || q.campusId === campusSlug).length
  const offlineDisplays = (db.campuses || [])
    .filter((c) => !campusSlug || c.slug === campusSlug)
    .filter((c) => db.displays?.[c.slug]?.status === 'offline')
    .map((c) => c.name)

  return {
    date: dateISO,
    campusId: campusSlug || 'all',
    campus: campusSlug ? resolveCampus(db, campusSlug)?.name || campusSlug : 'All project locations',
    scheduledTime: cfg.dailyDigestTime || '18:00',
    generatedAt: now.toISOString(),
    expected,
    present,
    late,
    halfDay,
    missingCheckout,
    absent,
    excused,
    unaccounted,
    pendingQueue,
    offlineDisplays,
  }
}

function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)))
}

export function createApp() {
  const app = express()
  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json({ limit: '2mb' }))

  const broadcaster = createBroadcaster({ loadDb, withDb })
  const broadcastEvent = broadcaster.broadcastEvent

  /* ---------------- Health & Config ---------------- */

  app.get('/api/health', (_req, res) => {
    const db = loadDb()
    res.json({
      ok: true,
      service: 'ias-backend',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString(),
      demoMode: false,
      privacyNoticeVersion: db.systemConfig?.privacyNoticeVersion || 'v1.0',
      storage: IS_VERCEL ? '/tmp/ias-db.json' : getDbPath(),
    })
  })

  app.get('/api/auth/config', (_req, res) => {
    const db = loadDb()
    const cfg = getEffectiveConfig(db)
    const googleClientId = getGoogleClientId()
    res.json({
      googleClientId,
      googleEnabled: Boolean(googleClientId),
      googleEmailFallback: !process.env.GOOGLE_CLIENT_ID,
      needsSuperAdminSetup: db.users.length === 0,
      registrationEnabled: Boolean(cfg.selfRegistrationEnabled),
      selfRegistrationRoles: ['internee'],
      demoMode: false,
      roles: VALID_ROLES,
      locations: (db.campuses || []).map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
      })),
      privacyNoticeVersion: cfg.privacyNoticeVersion || 'v1.0',
    })
  })

  /* ---------------- Authentication ---------------- */

  app.post('/api/auth/register', async (req, res) => {
    const preDb = loadDb()
    const cfg = getEffectiveConfig(preDb)
    const isGenesis = preDb.users.length === 0
    if (!isGenesis && !cfg.selfRegistrationEnabled) {
      return res.status(403).json({
        error:
          'Account creation is restricted. Ask your Super Admin to create your account or enable self-registration.',
      })
    }

    const {
      name,
      email,
      password,
      phone = null,
      campus = null,
      campusId = null,
      role = 'internee',
      programme = null,
      deviceId = null,
      deviceLabel = null,
    } = req.body || {}

    const cleanName = typeof name === 'string' ? name.trim() : ''
    if (!cleanName) {
      return res.status(400).json({ error: 'Full name is required.' })
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }

    const parsedPassword = isGenesis ? parseOptionalPassword(password) : { provided: false, value: null }
    if (parsedPassword.error) {
      return res.status(400).json({ error: parsedPassword.error })
    }

    const rawRole =
      role == null || String(role).trim() === ''
        ? 'internee'
        : String(role).trim().toLowerCase()
    if (!isGenesis && rawRole !== 'internee') {
      const isManualSuperiorRole = [
        'super_admin',
        'programme_admin',
        'admin',
        'campus_admin',
        'supervisor',
        'auditor',
        'kiosk',
      ].includes(rawRole)
      return res.status(isManualSuperiorRole ? 403 : 400).json({
        error: isManualSuperiorRole
          ? 'Admins, Supervisors, and Auditors must be registered manually by their superiors.'
          : "Self-registration is only available for Attendees / Members ('internee').",
      })
    }

    const normalizedEmail = normalizeEmail(email)
    const campusRef =
      (campus && String(campus).trim()) || (campusId && String(campusId).trim()) || null
    const cleanPhone = phone != null && String(phone).trim() ? String(phone).trim() : null
    const cleanProgramme =
      programme != null && String(programme).trim()
        ? String(programme).trim()
        : 'Data & Analytics'

    const result = await withDb((db) => {
      const dbCfg = getEffectiveConfig(db)
      const isFirstUser = db.users.length === 0
      if (!isFirstUser && !dbCfg.selfRegistrationEnabled) {
        return {
          errorStatus: 403,
          error:
            'Account creation is restricted. Ask your Super Admin to create your account or enable self-registration.',
        }
      }

      const existing = db.users.find((u) => normalizeEmail(u.email) === normalizedEmail)
      if (existing) {
        return {
          errorStatus: 409,
          error: 'An account with this email already exists. Sign in instead.',
        }
      }

      const assignedRole = isFirstUser ? 'super_admin' : rawRole

      const { user } = provisionUser(db, {
        email: normalizedEmail,
        name: cleanName,
        role: assignedRole,
        campusName: campusRef,
        programme: cleanProgramme,
        phone: cleanPhone,
      })
      if (isFirstUser) {
        user.onboarded = true
        if (parsedPassword.provided && parsedPassword.value) {
          user.passwordHash = hashPassword(parsedPassword.value)
        }
      }

      bindUserDevice(db, user, deviceId, deviceLabel)
      const nowISO = new Date().toISOString()
      user.createdAt = nowISO
      user.lastLoginAt = nowISO

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: isFirstUser ? 'auth.genesis_super_admin' : 'auth.registered',
        category: 'Auth',
        targetType: 'user',
        targetId: user.id,
        target: user.email,
        summary: isFirstUser
          ? `${user.email} claimed first-user Super Admin setup`
          : `${user.email} registered as ${user.role}`,
        details: {
          userId: user.id,
          role: user.role,
          campusId: user.campusId,
          programme: user.programme,
          deviceBound: Boolean(user.deviceId),
          hasPassword: Boolean(user.passwordHash),
        },
      })

      return { user }
    })

    if (result.error) {
      return res.status(result.errorStatus || 400).json({ error: result.error })
    }

    const token = signJwt(result.user)
    setAuthCookie(res, token)
    res.status(201).json({ token, user: sanitizeUser(result.user) })
  })

  app.post('/api/auth/google', async (req, res) => {
    const { credential, email, name, role, deviceId, deviceLabel } = req.body || {}
    let profile

    if (credential) {
      try {
        profile = await verifyGoogleIdToken(credential)
      } catch (err) {
        return res.status(401).json({ error: err.message || 'Invalid Google credential' })
      }
    } else if (email && !process.env.GOOGLE_CLIENT_ID) {
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Enter a valid email address.' })
      }
      profile = {
        email: normalizeEmail(email),
        name: name ? String(name).trim() : null,
        role: 'internee',
      }
    } else {
      return res.status(400).json({
        error: !process.env.GOOGLE_CLIENT_ID
          ? 'Provide a Google ID token credential or verified email address.'
          : 'Google ID token credential is required.',
      })
    }

    const result = await withDb((db) => {
      const cfg = getEffectiveConfig(db)
      const isFirstUser = db.users.length === 0
      const existing = db.users.find((u) => normalizeEmail(u.email) === profile.email)
      if (existing && (existing.status === 'disabled' || existing.status === 'suspended')) {
        return { errorStatus: 403, error: 'Account is disabled' }
      }
      if (!existing && !isFirstUser && !cfg.selfRegistrationEnabled) {
        return {
          errorStatus: 403,
          error:
            'No account found for this email. Ask your Super Admin to create your account or enable self-registration.',
        }
      }

      const { user, created } = existing
        ? { user: existing, created: false }
        : provisionUser(db, {
            email: profile.email,
            name: profile.name,
            role: isFirstUser ? 'super_admin' : profile.role || 'internee',
          })

      if (isFirstUser && created) {
        user.onboarded = true
      }

      if (profile.name && !existing) {
        user.name = profile.name
        user.firstName = profile.name.split(/\s+/)[0] || user.firstName
      }
      if (created) {
        bindUserDevice(db, user, deviceId, deviceLabel)
      }
      user.emailVerified = true
      user.lastLoginAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: created ? 'auth.google_provisioned' : 'auth.google_login',
        category: 'Auth',
        targetType: 'user',
        targetId: user.id,
        summary: `${user.email} signed in with Google${created ? ' (auto-provisioned)' : ''}`,
      })

      return { user }
    })

    if (result.error) {
      return res.status(result.errorStatus || 400).json({ error: result.error })
    }

    const token = signJwt(result.user)
    setAuthCookie(res, token)
    res.json({ token, user: sanitizeUser(result.user) })
  })

  app.post('/api/auth/password', async (req, res) => {
    const { email, password, deviceId = null, deviceLabel = null } = req.body || {}
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Password is required.' })
    }

    const normalizedEmail = normalizeEmail(email)
    const result = await withDb((db) => {
      const user = db.users.find((u) => normalizeEmail(u.email) === normalizedEmail)
      if (!user) {
        return { errorStatus: 401, error: 'Invalid email or password.' }
      }
      if (user.status === 'disabled' || user.status === 'suspended') {
        return { errorStatus: 403, error: 'Account is disabled' }
      }
      if (!user.passwordHash) {
        return {
          errorStatus: 400,
          error:
            'No password set for this account. Sign in with Google or Email Code, or ask your Super Admin to set a password.',
        }
      }
      if (!verifyPassword(password, user.passwordHash)) {
        appendAuditLog(db, {
          actorId: user.id,
          actorName: user.name,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: user.campusId,
          action: 'auth.password_failed',
          category: 'Security',
          targetType: 'user',
          targetId: user.id,
          target: user.email,
          summary: `Failed password login attempt for ${user.email}`,
        })
        return { errorStatus: 401, error: 'Invalid email or password.' }
      }

      if (!user.deviceId) {
        bindUserDevice(db, user, deviceId, deviceLabel)
      }
      user.lastLoginAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'auth.password_login',
        category: 'Auth',
        targetType: 'user',
        targetId: user.id,
        target: user.email,
        summary: `${user.email} signed in with password`,
      })

      return { user }
    })

    if (result.error) {
      return res.status(result.errorStatus || 401).json({ error: result.error })
    }

    const token = signJwt(result.user)
    setAuthCookie(res, token)
    res.json({ token, user: sanitizeUser(result.user) })
  })

  app.post('/api/auth/password/change', requireAuth, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {}
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters long.' })
    }

    const result = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      if (!user) {
        return { errorStatus: 404, error: 'User not found' }
      }
      if (user.passwordHash) {
        if (
          typeof currentPassword !== 'string' ||
          !currentPassword ||
          !verifyPassword(currentPassword, user.passwordHash)
        ) {
          return { errorStatus: 401, error: 'Current password is incorrect' }
        }
      }

      user.passwordHash = hashPassword(newPassword)
      user.passwordUpdatedAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'auth.password_changed',
        category: 'Auth',
        targetType: 'user',
        targetId: user.id,
        target: user.email,
        summary: `${user.email} changed their password`,
      })

      return { ok: true }
    })

    if (result.error) {
      return res.status(result.errorStatus || 400).json({ error: result.error })
    }

    res.json({ ok: true, hasPassword: true })
  })

  app.post('/api/auth/otp/request', async (req, res) => {
    const { email } = req.body || {}
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }

    const normalizedEmail = normalizeEmail(email)
    const nowMs = Date.now()
    const outcome = await withDb((db) => {
      const cfg = getEffectiveConfig(db)
      const isFirstUser = db.users.length === 0
      const existing = db.users.find((u) => normalizeEmail(u.email) === normalizedEmail)
      if (!existing && !isFirstUser && !cfg.selfRegistrationEnabled) {
        return {
          errorStatus: 403,
          error: 'No account found for this email. Ask your Super Admin to create your account.',
        }
      }
      const rate = checkOtpRateLimit(db, email, nowMs)
      if (!rate.allowed) {
        appendAuditLog(db, {
          actorId: 'anonymous',
          actorEmail: normalizeEmail(email),
          actorRole: 'guest',
          action: 'auth.otp_locked',
          category: 'Security',
          targetType: 'email',
          targetId: normalizeEmail(email),
          summary: `OTP requests rate-limited for ${normalizeEmail(email)}`,
        })
        return { errorStatus: 429, error: rate.error, retryAfterSec: rate.retryAfterSec }
      }
      recordOtpAttempt(db, email, nowMs)
      const ch = createOtpChallenge(db, email, nowMs)
      appendAuditLog(db, {
        actorId: 'anonymous',
        actorEmail: ch.email,
        actorRole: 'guest',
        action: 'auth.otp_requested',
        category: 'Auth',
        targetType: 'email',
        targetId: ch.email,
        summary: `6-digit verification code requested for ${ch.email}`,
      })
      return { ch }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 429).json({
        error: outcome.error,
        retryAfterSec: outcome.retryAfterSec,
      })
    }

    const smtpConfigured = isSmtpConfigured()
    const isProduction = process.env.NODE_ENV === 'production'
    if (smtpConfigured) {
      await sendOtpEmail({
        email: outcome.ch.email,
        code: outcome.ch.code,
        ttlSeconds: outcome.ch.ttlSeconds,
      })
    }

    const payload = {
      ok: true,
      email: outcome.ch.email,
      expiresIn: outcome.ch.ttlSeconds,
      delivery: smtpConfigured ? 'smtp' : 'local',
    }
    if (!isProduction && !smtpConfigured) {
      payload.verificationCode = outcome.ch.code
    }

    res.json(payload)
  })

  app.post('/api/auth/otp/verify', async (req, res) => {
    const { email, code, name, deviceId, deviceLabel } = req.body || {}
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }
    if (!code || String(code).replace(/\s+/g, '').length !== 6) {
      return res.status(400).json({ error: 'Enter the 6-digit verification code.' })
    }

    const result = await withDb((db) => {
      const verification = verifyOtpChallenge(db, email, code)
      if (!verification.ok) {
        appendAuditLog(db, {
          actorId: 'anonymous',
          actorEmail: normalizeEmail(email),
          actorRole: 'guest',
          action: 'auth.otp_failed',
          category: 'Security',
          targetType: 'email',
          targetId: normalizeEmail(email),
          summary: `Failed OTP verification for ${normalizeEmail(email)}`,
          details: { attemptsLeft: verification.attemptsLeft },
        })
        return { verification }
      }

      const cfg = getEffectiveConfig(db)
      const isFirstUser = db.users.length === 0
      const existing = db.users.find((u) => normalizeEmail(u.email) === verification.email)
      if (existing && (existing.status === 'disabled' || existing.status === 'suspended')) {
        return { errorStatus: 403, error: 'Account is disabled' }
      }
      if (!existing && !isFirstUser && !cfg.selfRegistrationEnabled) {
        return {
          errorStatus: 403,
          error: 'No account found for this email. Ask your Super Admin to create your account.',
        }
      }

      const { user, created } = existing
        ? { user: existing, created: false }
        : provisionUser(db, {
            email: verification.email,
            name,
            role: isFirstUser ? 'super_admin' : 'internee',
          })
      if (isFirstUser && created) {
        user.onboarded = true
      }

      if (created) {
        bindUserDevice(db, user, deviceId, deviceLabel)
      }
      user.emailVerified = true
      user.lastLoginAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: created ? 'auth.otp_provisioned' : 'auth.otp_verified',
        category: 'Auth',
        targetType: 'user',
        targetId: user.id,
        summary: `${user.email} verified email OTP`,
      })

      return { verification, user }
    })

    if (result.error) {
      return res.status(result.errorStatus || 400).json({ error: result.error })
    }

    if (result.verification && !result.verification.ok) {
      return res.status(result.verification.status || 400).json({
        error: result.verification.error,
        attemptsLeft: result.verification.attemptsLeft,
        lockedUntil: result.verification.lockedUntil,
      })
    }

    const token = signJwt(result.user)
    setAuthCookie(res, token)
    res.json({ token, user: sanitizeUser(result.user) })
  })

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: sanitizeUser(req.user) })
  })

  app.post('/api/auth/logout', async (req, res) => {
    const token = extractBearerToken(req)
    const payload = token ? verifyJwt(token) : null
    if (payload) {
      await withDb((db) => {
        const user = db.users.find((u) => u.id === payload.sub)
        if (user) {
          appendAuditLog(db, {
            actorId: user.id,
            actorName: user.name,
            actorEmail: user.email,
            actorRole: user.role,
            campusId: user.campusId,
            action: 'auth.logout',
            category: 'Auth',
            targetType: 'user',
            targetId: user.id,
            target: user.email,
            summary: `${user.email} signed out`,
          })
        }
      })
    }
    clearAuthCookie(res)
    res.json({ ok: true })
  })

  /* ---------------- Kiosk Authentication & Endpoints ---------------- */

  async function authenticateKioskOrUser(req, res, next) {
    const db = loadDb()
    const kioskKey = req.get('x-kiosk-key')
    if (kioskKey) {
      const verified = verifyKioskKey(db, kioskKey)
      if (!verified.valid) {
        return res.status(401).json({ error: 'Invalid X-Kiosk-Key credential' })
      }
      const requestedSite = String(req.query.site || req.body?.site || verified.campusSlug)
      const requestedCampus = resolveCampus(db, requestedSite)
      if (!requestedCampus || requestedCampus.slug !== verified.campusSlug) {
        return res.status(403).json({ error: 'Kiosk key is not authorized for this project location' })
      }
      req.kioskAuth = verified
      return next()
    }

    const token = extractBearerToken(req)
    if (token) {
      const payload = verifyJwt(token)
      if (!payload) {
        return res.status(401).json({ error: 'Invalid or expired session token' })
      }
      const user = db.users.find((u) => u.id === payload.sub)
      if (!user) {
        return res.status(401).json({ error: 'Session user no longer exists' })
      }
      if (user.status === 'disabled' || user.status === 'suspended') {
        return res.status(403).json({ error: 'Account is disabled' })
      }
      const norm = normalizeRole(user.role)
      if (['kiosk', 'supervisor', 'campus_admin', 'programme_admin', 'super_admin', 'auditor'].includes(norm)) {
        req.user = user
        return next()
      }
      return res.status(403).json({ error: 'Not authorized to access kiosk endpoint' })
    }

    return res.status(401).json({ error: 'X-Kiosk-Key or authentication required' })
  }

  app.get('/api/kiosk/sites', (_req, res) => {
    const db = loadDb()
    res.json({
      sites: (db.campuses || []).map((c) => ({
        slug: c.slug,
        name: c.name,
        entrance: c.entrance,
      })),
    })
  })

  app.get('/api/kiosk/token', authenticateKioskOrUser, async (req, res) => {
    const requestedSite = req.query.site || req.kioskAuth?.campusSlug || req.user?.campusId || null
    const forceNew = req.query.forceNew === 'true'
    const host = req.get('host') || 'attendance.ias.example'

    const data = await withDb((db) => {
      const site = requestedSite ? String(requestedSite) : db.campuses?.[0]?.slug || ''
      if (!site) return null
      return buildKioskToken(db, site, { host, forceNew })
    })
    if (!data) {
      return res.status(404).json({
        error: requestedSite
          ? `Unknown kiosk site: ${requestedSite}`
          : 'No project locations configured yet.',
      })
    }
    res.json(data)
  })

  app.post('/api/kiosk/heartbeat', authenticateKioskOrUser, async (req, res) => {
    const { site = null, status = 'online' } = req.body || {}
    if (req.user && normalizeRole(req.user.role) === 'auditor') {
      return res.status(403).json({ error: 'Auditor role is strictly read-only.' })
    }
    const display = await withDb((db) => {
      const targetSite =
        site || req.kioskAuth?.campusSlug || req.user?.campusId || db.campuses?.[0]?.slug || ''
      if (!targetSite) return null
      return recordDisplayHeartbeat(db, String(targetSite), String(status))
    })
    if (!display) {
      return res.status(404).json({
        error: site ? `Unknown kiosk site: ${site}` : 'No project locations configured yet.',
      })
    }
    res.json({ ok: true, site: display.site, status: display.status, display })
  })

  app.post(
    '/api/kiosk/tokens/:id/revoke',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const reason = req.body?.reason ? String(req.body.reason).trim() : 'Manually revoked'
      const outcome = await withDb((db) => {
        const existing = (db.kioskTokens || []).find((t) => t.id === id || t.token === id)
        if (!existing) return { errorStatus: 404, error: 'Kiosk token not found' }

        const scopeErr = assertTargetCampusAccess(db, req, existing.site)
        if (scopeErr) return scopeErr

        const revoked = revokeKioskToken(db, id, req.user)
        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: existing.site,
          action: 'kiosk.token_revoked',
          category: 'Kiosk',
          targetType: 'kiosk_token',
          targetId: existing.id,
          reason,
          summary: `${req.user.name} revoked kiosk token ${existing.id} (${existing.site})`,
        })
        return { token: revoked }
      })

      if (outcome.error) {
        return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      }
      res.json({ ok: true, token: outcome.token })
    },
  )

  /* ---------------- 9-Step Attendance Scan & Check-In ---------------- */

  const handleAttendanceScan = async (req, res) => {
    const {
      qrPayload = null,
      backupCode = null,
      mode = 'in',
      deviceId = null,
      deviceLabel = null,
      offlineQueued = false,
      clientTime = null,
      coords = null,
    } = req.body || {}

    if (mode !== 'in' && mode !== 'out') {
      return res.status(400).json({ ok: false, outcome: 'invalid', error: "Mode must be 'in' or 'out'" })
    }

    const idempotencyKey =
      req.get('Idempotency-Key') || req.get('X-Idempotency-Key') || req.body?.idempotencyKey || null
    const now = new Date()
    const nowMs = now.getTime()
    const todayISO = isoDate(now)

    const result = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)

      // 0. Idempotency check
      if (idempotencyKey) {
        const cached = findIdempotentResponse(db, user.id, 'scan', idempotencyKey)
        if (cached) {
          return { status: cached.status, body: cached.body, idempotentReplay: true }
        }
      }

      // 2. Rate limit (10 attempts/hr per user)
      const rate = checkAndRecordScanRateLimit(db, user.id, nowMs)
      if (!rate.allowed) {
        const body = { ok: false, outcome: 'rate_limited', error: rate.error }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 429, body)
        return { status: 429, body }
      }

      const rosterRow = findRosterRowForUser(db, user)
      const today = ensureUserToday(db, user, todayISO)

      // 3. Token signature + expiry
      if (!qrPayload && !backupCode) {
        return {
          status: 400,
          body: { ok: false, outcome: 'invalid', error: 'Provide a QR payload or 6-character backup code.' },
        }
      }

      const verification = verifyScanCredential({
        qrPayload,
        backupCode,
        siteHint: user.campusId || user.campus,
        db,
        nowMs,
      })

      let isOfflineDelayed = false
      const flags = []
      let riskScore = 0

      if (!verification.valid) {
        const isExpiredSigned =
          verification.reason === 'expired' && Boolean(verification.signatureValid)
        if (isExpiredSigned && offlineQueued && clientTime) {
          isOfflineDelayed = true
          flags.push('offline_delayed')
          riskScore += 30
        } else {
          const isExpired = verification.reason === 'expired' || verification.reason === 'revoked'
          appendAuditLog(db, {
            actorId: user.id,
            actorEmail: user.email,
            actorRole: user.role,
            campusId: user.campusId,
            action: 'attendance.scan_rejected',
            category: 'Security',
            targetType: 'kiosk',
            targetId: verification.site || 'unknown',
            summary: `Scan rejected (${verification.reason}) for ${user.email}`,
          })
          const body = {
            ok: false,
            outcome: isExpired ? 'expired' : 'invalid',
            error:
              verification.reason === 'revoked'
                ? 'That kiosk code was revoked. Scan the current one.'
                : isExpired
                  ? 'That code has changed. Scan the current one.'
                  : "That isn't an attendance code.",
          }
          storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
          return { status: 400, body }
        }
      }

      // 4. Session open + campus match
      const tokenCampus = resolveCampus(db, verification.site)
      const userCampus = resolveCampus(db, user.campusId || user.campus)
      if (tokenCampus && userCampus && tokenCampus.slug !== userCampus.slug) {
        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: user.campusId,
          action: 'attendance.scan_rejected',
          category: 'Security',
          targetType: 'campus',
          targetId: tokenCampus.slug,
          summary: `Project location mismatch scan rejected: ${user.email} (${userCampus.slug}) scanned ${tokenCampus.slug}`,
        })
        const body = {
          ok: false,
          outcome: 'wrong_campus',
          error: `This code belongs to ${tokenCampus.name}, but your account is assigned to ${userCampus.name}.`,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 403, body)
        return { status: 403, body }
      }

      // Always use authoritative server time (clockOverride / simulate are ignored)
      const eventDateISO = todayISO
      const atTime = timeStr(now.getHours(), now.getMinutes())
      const nowMin = now.getHours() * 60 + now.getMinutes()
      let clockDrift = false

      if (clientTime) {
        const parsedClient = new Date(clientTime)
        if (!Number.isNaN(parsedClient.getTime())) {
          if (Math.abs(parsedClient.getTime() - nowMs) > 5 * 60 * 1000) {
            clockDrift = true
          }
        }
      }

      const siteSlug =
        tokenCampus?.slug ||
        userCampus?.slug ||
        (verification?.site && resolveCampus(db, verification.site)?.slug) ||
        user.campusId ||
        db.campuses?.[0]?.slug ||
        null
      if (!siteSlug) {
        const body = {
          ok: false,
          outcome: 'invalid',
          error: 'No project location configured for attendance check-in.',
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }
      const cfg = getEffectiveConfig(db, siteSlug)
      const session = getOrCreateSession(db, siteSlug, eventDateISO, now)

      if (session.status === 'Cancelled' || session.state === 'Cancelled') {
        const body = {
          ok: false,
          outcome: 'closed',
          error: `Today's session at ${session.campus} is cancelled${session.cancelledReason ? `: ${session.cancelledReason}` : '.'}`,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }

      if ((session.status === 'Closed' || session.state === 'Closed') && !isOfflineDelayed) {
        const body = { ok: false, outcome: 'closed', error: "Today's session is closed." }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }

      const openMin = minutesOf(cfg.windowOpen)
      const closeMin = minutesOf(cfg.windowClose)
      const checkoutMin = minutesOf(cfg.checkoutOpen)
      const lateAfterMin = minutesOf(cfg.lateAfter)

      const manualOpenBypass = Boolean(session.manualOpen)

      if (mode === 'in' && !manualOpenBypass && !isOfflineDelayed && (nowMin < openMin || nowMin > closeMin)) {
        const body = {
          ok: false,
          outcome: 'closed',
          error:
            nowMin < openMin
              ? `Check-in opens at ${cfg.windowOpen}.`
              : `The window closed at ${cfg.windowClose}.`,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }

      if (
        mode === 'out' &&
        !(session.manualOpen && session.manualState === 'Check-out') &&
        !isOfflineDelayed &&
        nowMin < checkoutMin
      ) {
        const body = {
          ok: false,
          outcome: 'closed',
          error: `Check-out opens at ${cfg.checkoutOpen}.`,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }

      // 5. Device check & risk scoring
      const incomingDeviceId = deviceId || req.get('x-device-id') || null
      let isNewDevice = false

      if (!user.deviceId) {
        if (incomingDeviceId) {
          user.deviceId = String(incomingDeviceId)
          user.device = deviceLabel ? String(deviceLabel) : user.device || 'Mobile Handset'
          user.deviceApproved = true
          user.deviceApprovedAt = todayISO
          user.deviceRemovalRequested = false
          if (rosterRow) {
            rosterRow.device = user.device
            rosterRow.deviceApproved = true
          }
        }
      } else if (incomingDeviceId && incomingDeviceId !== user.deviceId) {
        isNewDevice = true
        flags.push('new_device')
        riskScore += 40
      } else if (!user.deviceApproved || user.deviceRemovalRequested) {
        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: user.campusId,
          action: 'attendance.scan_rejected',
          category: 'Security',
          targetType: 'device',
          targetId: incomingDeviceId || user.deviceId,
          summary: `Scan rejected (unapproved device) for ${user.email}`,
        })
        const body = { ok: false, outcome: 'device', error: "This device isn't approved." }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 403, body)
        return { status: 403, body }
      }

      const effectiveDeviceId = incomingDeviceId || user.deviceId || null
      if (effectiveDeviceId) {
        const usedByOtherToday = (db.checkEvents || []).some(
          (e) =>
            e.date === eventDateISO &&
            e.deviceId &&
            e.deviceId === effectiveDeviceId &&
            e.userId !== user.id,
        )
        if (usedByOtherToday) {
          flags.push('shared_device')
          riskScore += 60
        }
      }

      if (clockDrift) {
        flags.push('clock_drift')
        riskScore += 10
      }
      if (rate.rapidRepeat) {
        flags.push('rapid_repeat')
        riskScore += 20
      }

      // Optional campus geofence distance verification
      const scanCampus = tokenCampus || userCampus || resolveCampus(db, user.campusId || user.campus)
      let geofenceDistanceMeters = null
      let geofenceOutside = false
      const geoCoords = coords || req.body?.location || null
      const rawLat = geoCoords?.lat ?? geoCoords?.latitude
      const rawLng = geoCoords?.lng ?? geoCoords?.longitude
      const geofenceEnabledForScan = Boolean(
        scanCampus?.geofence?.enabled || db.systemConfig?.geofenceEnabled,
      )
      if (
        geofenceEnabledForScan &&
        scanCampus?.geofence &&
        geoCoords &&
        rawLat !== undefined &&
        rawLat !== null &&
        rawLng !== undefined &&
        rawLng !== null
      ) {
        const lat = Number(rawLat)
        const lng = Number(rawLng)
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          geofenceDistanceMeters = haversineDistanceMeters(
            lat,
            lng,
            Number(scanCampus.geofence.lat),
            Number(scanCampus.geofence.lng),
          )
          const radiusMeters = Number(
            scanCampus.geofence.radiusMeters || db.systemConfig?.geofenceRadiusMeters || 250,
          )
          if (geofenceDistanceMeters > radiusMeters) {
            geofenceOutside = true
            flags.push('geofence_outside')
            riskScore += 25
          }
        }
      }

      // 6. Duplicate check & token single-use per user
      if (!db.recordsByUser) db.recordsByUser = {}
      if (!Array.isArray(db.recordsByUser[user.id])) db.recordsByUser[user.id] = []
      const userRecords = db.recordsByUser[user.id]
      const targetRec =
        eventDateISO === todayISO
          ? today
          : userRecords.find((r) => r.date === eventDateISO) || { status: 'none', in: null, out: null }

      const existingStatus =
        eventDateISO === todayISO
          ? today.status
          : targetRec.out
            ? 'out'
            : targetRec.in
              ? 'in'
              : 'none'

      if (mode === 'in' && existingStatus !== 'none') {
        const body = {
          ok: false,
          outcome: 'already',
          error: `You're already checked in at ${targetRec.in}.`,
          today,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 409, body)
        return { status: 409, body }
      }

      if (mode === 'out' && existingStatus === 'none') {
        const body = {
          ok: false,
          outcome: 'not_checked_in',
          error: 'Check in first before checking out.',
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 400, body)
        return { status: 400, body }
      }

      if (mode === 'out' && existingStatus === 'out') {
        const body = {
          ok: false,
          outcome: 'already',
          error: `You already checked out at ${targetRec.out}.`,
          today,
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 409, body)
        return { status: 409, body }
      }

      if (verification.tokenId) {
        if (!Array.isArray(db.kioskTokenRedemptions)) db.kioskTokenRedemptions = []
        const alreadyRedeemed = db.kioskTokenRedemptions.some(
          (r) => r.tokenId === verification.tokenId && r.userId === user.id,
        )
        if (alreadyRedeemed) {
          const body = {
            ok: false,
            outcome: 'replayed',
            error: 'This kiosk code has already been used by your account. Scan a fresh code.',
          }
          storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 409, body)
          return { status: 409, body }
        }
        db.kioskTokenRedemptions.push({
          id: `red-${crypto.randomBytes(4).toString('hex')}`,
          tokenId: verification.tokenId,
          userId: user.id,
          mode,
          redeemedAt: now.toISOString(),
        })
      }

      // 7. Append immutable check_event + evaluate hold
      const campusName = verification.campusName || tokenCampus?.name || userCampus?.name || user.campus || null
      const shouldHold = riskScore >= 60 || isNewDevice || isOfflineDelayed

      if (!Array.isArray(db.checkEvents)) db.checkEvents = []
      const checkEvent = {
        id: `ce-${crypto.randomBytes(6).toString('hex')}`,
        userId: user.id,
        personId: user.rosterId || null,
        date: eventDateISO,
        mode,
        method: verification.method || (qrPayload ? 'QR scan' : 'Backup code'),
        tokenId: verification.tokenId || null,
        sessionId: session.id,
        site: siteSlug,
        campus: campusName,
        deviceId: effectiveDeviceId,
        snapshot_name: user.name,
        snapshot_campus: user.campus || campusName,
        snapshot_phone: user.phone || null,
        clientTime: clientTime || null,
        serverTime: now.toISOString(),
        atTime,
        processingSeconds: 8 + (now.getSeconds() % 11),
        riskScore,
        flags: [...flags],
        ...(geofenceDistanceMeters != null ? { geofenceDistanceMeters, geofenceOutside } : {}),
        outcome: shouldHold ? 'held' : mode === 'in' ? 'check-in' : 'check-out',
        ip: req.ip || null,
      }
      db.checkEvents.push(checkEvent)

      if (shouldHold) {
        const queueId = `q-${crypto.randomBytes(4).toString('hex')}`
        const category = isNewDevice
          ? 'New device'
          : isOfflineDelayed
            ? 'Offline sync'
            : 'Risk hold'
        const issue = isNewDevice
          ? 'New device'
          : flags.includes('shared_device')
            ? 'Shared device risk'
            : isOfflineDelayed
              ? 'Offline delayed scan'
              : `Risk score ${riskScore}`

        const queueItem = {
          id: queueId,
          requestId: null,
          checkEventId: checkEvent.id,
          personId: user.rosterId || user.id,
          userId: user.id,
          name: user.name,
          initials: user.initials,
          campus: campusName,
          campusId: siteSlug,
          category,
          issue,
          requested: `${mode === 'in' ? 'Check-in' : 'Check-out'} at ${atTime} (${flags.join(', ')})`,
          reason: isNewDevice
            ? `Unrecognized device (${incomingDeviceId}) scanned at ${atTime}`
            : isOfflineDelayed
              ? `Offline queued ${mode} scan synced at ${now.toISOString()}`
              : `Automated risk hold (${flags.join(', ')}, score ${riskScore})`,
          requestType: isNewDevice ? 'Device' : 'RiskHold',
          pendingDeviceId: isNewDevice ? incomingDeviceId : null,
          pendingDeviceLabel: isNewDevice ? deviceLabel || 'New Handset' : null,
          mode,
          atTime,
          targetDate: eventDateISO,
          riskScore,
          flags: [...flags],
          held: true,
          status: 'pending',
          createdAt: now.toISOString(),
        }
        if (!Array.isArray(db.queue)) db.queue = []
        db.queue.unshift(queueItem)

        if (rosterRow) {
          rosterRow.held = true
          rosterRow.flag = isNewDevice ? 'device' : flags[0] || 'held'
        }

        if (riskScore >= 40) {
          if (!Array.isArray(db.flags)) db.flags = []
          db.flags.unshift({
            id: `flg-${crypto.randomBytes(4).toString('hex')}`,
            queueId,
            checkEventId: checkEvent.id,
            personId: user.rosterId || null,
            userId: user.id,
            name: user.name,
            campus: campusName,
            campusId: siteSlug,
            severity: riskScore >= 60 ? 'high' : 'medium',
            riskScore,
            flags: [...flags],
            reason: queueItem.reason,
            status: 'open',
            createdAt: now.toISOString(),
          })
        }

        addNotification(db, {
          targetRoles: ['supervisor', 'campus_admin'],
          campusId: siteSlug,
          type: 'scan_held',
          title: `Held scan: ${user.name}`,
          body: `${issue} (risk ${riskScore}) requires supervisor review.`,
          message: `${issue} (risk ${riskScore}) requires supervisor review.`,
          to: '/supervisor/exceptions',
          meta: { queueId, checkEventId: checkEvent.id, flags, riskScore },
        })

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: siteSlug,
          action: 'attendance.scan_held',
          category: 'Security',
          targetType: 'check_event',
          targetId: checkEvent.id,
          summary: `Scan held for ${user.name} (${flags.join(', ')}, risk ${riskScore})`,
          details: { queueId, riskScore, flags, mode, atTime },
        })

        const body = {
          ok: true,
          held: true,
          outcome: 'held',
          status: 'held',
          at: atTime,
          time: atTime,
          riskScore,
          flags,
          checkEvent,
          queueItem,
          message: isNewDevice
            ? 'Unrecognized device — held for supervisor approval.'
            : isOfflineDelayed
              ? 'Offline scan received — held for supervisor verification.'
              : 'Scan held for supervisor verification.',
        }
        storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 202, body)
        return { status: 202, body }
      }

      // 8. Compute half-day, extra day, late
      const rosterMethod = (verification.method || '').includes('Backup') ? 'Code' : 'QR'
      const activeDays = Array.isArray(user.days) && user.days.length > 0 ? user.days : ['Mon', 'Thu']
      const eventDayName = DAY_NAMES[dayIndex(new Date(`${eventDateISO}T12:00:00Z`))]
      const extraDay = !activeDays.includes(eventDayName)

      let record
      if (mode === 'in') {
        const late = nowMin > lateAfterMin
        record = {
          date: eventDateISO,
          in: atTime,
          out: null,
          status: late ? 'late' : 'present',
          campus: campusName,
          method: verification.method || 'QR scan',
          extraDay,
          riskScore,
          flags,
          ...(geofenceDistanceMeters != null ? { geofenceDistanceMeters, geofenceOutside } : {}),
        }
        const idx = userRecords.findIndex((r) => r.date === eventDateISO)
        if (idx >= 0) userRecords[idx] = record
        else userRecords.push(record)
        userRecords.sort((a, b) => (a.date < b.date ? -1 : 1))

        if (eventDateISO === todayISO) {
          today.status = 'in'
          today.in = atTime
          today.out = null
          today.late = late
          today.campus = campusName
          today.method = record.method
          today.extraDay = extraDay

          if (rosterRow) {
            rosterRow.status = late ? 'late' : 'present'
            rosterRow.in = atTime
            rosterRow.out = null
            rosterRow.method = rosterMethod
            rosterRow.flag = geofenceOutside ? 'geofence_outside' : ''
            rosterRow.held = false
          }
        }

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: siteSlug,
          action: 'attendance.check_in',
          category: 'Attendance',
          targetType: 'record',
          targetId: `${user.id}:${eventDateISO}`,
          summary: `${user.name} checked in at ${atTime} (${record.status}${extraDay ? ', extra day' : ''}) via ${record.method}`,
          details: { site: siteSlug, atTime, late, extraDay, riskScore, flags, method: record.method },
        })
      } else {
        const idx = userRecords.findIndex((r) => r.date === eventDateISO)
        const baseIn = (idx >= 0 ? userRecords[idx].in : null) || today.in
        const rawWorkedMinutes = durationMinutes(baseIn, atTime, Boolean(cfg.crossMidnight))
        const breakMinutes = Math.max(0, Number(today.breakMinutes || (idx >= 0 ? userRecords[idx].breakMinutes : 0) || 0))
        const workedMinutes = Math.max(0, rawWorkedMinutes - breakMinutes)
        const halfDay = workedMinutes > 0 && workedMinutes < Number(cfg.halfDayMinutes ?? 240)

        if (idx >= 0) {
          userRecords[idx] = {
            ...userRecords[idx],
            out: atTime,
            breakMinutes,
            grossWorkedMinutes: rawWorkedMinutes,
            workedMinutes,
            halfDay,
            ...(geofenceDistanceMeters != null ? { geofenceDistanceMeters, geofenceOutside } : {}),
            status: halfDay ? 'half-day' : userRecords[idx].status,
          }
          record = userRecords[idx]
        } else {
          record = {
            date: eventDateISO,
            in: baseIn,
            out: atTime,
            status: halfDay ? 'half-day' : today.late ? 'late' : 'present',
            campus: campusName,
            method: verification.method || 'QR scan',
            breakMinutes,
            grossWorkedMinutes: rawWorkedMinutes,
            workedMinutes,
            halfDay,
            ...(geofenceDistanceMeters != null ? { geofenceDistanceMeters, geofenceOutside } : {}),
          }
          userRecords.push(record)
        }

        if (eventDateISO === todayISO) {
          today.status = 'out'
          today.out = atTime
          today.halfDay = halfDay
          if (rosterRow) {
            rosterRow.out = atTime
            if (halfDay) rosterRow.status = 'half-day'
            if (rosterRow.flag === 'missing-checkout') rosterRow.flag = ''
            rosterRow.held = false
          }
        }

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: siteSlug,
          action: 'attendance.check_out',
          category: 'Attendance',
          targetType: 'record',
          targetId: `${user.id}:${eventDateISO}`,
          summary: `${user.name} checked out at ${atTime}${halfDay ? ' (half-day)' : ''} via ${record.method}`,
          details: { site: siteSlug, atTime, workedMinutes, halfDay, riskScore, flags },
        })
      }

      // 9. Return synchronized state
      const body = {
        ok: true,
        outcome: mode === 'in' ? 'check-in' : 'check-out',
        at: atTime,
        time: atTime,
        late: Boolean(today.late),
        halfDay: Boolean(record.halfDay),
        extraDay: Boolean(record.extraDay),
        riskScore,
        flags,
        ...(geofenceDistanceMeters != null ? { geofenceDistanceMeters, geofenceOutside } : {}),
        status: record.status,
        record,
        today,
        checkEvent,
        rosterRow: rosterRow || null,
      }
      storeIdempotentResponse(db, user.id, 'scan', idempotencyKey, 200, body)
      return { status: 200, body }
    })

    if (result.idempotentReplay) {
      res.setHeader('X-Idempotent-Replay', 'true')
    } else if (result.status === 200 || result.status === 202) {
      const scanCampusId = result.body?.checkEvent?.site || req.user.campusId || null
      broadcastEvent(
        'attendance.scan',
        {
          outcome: result.body?.outcome,
          mode,
          userId: req.user.id,
          personId: req.user.rosterId || null,
          name: req.user.name,
          campus: result.body?.today?.campus || req.user.campus,
          campusId: scanCampusId,
          at: result.body?.at || null,
          status: result.body?.status || result.body?.outcome,
          riskScore: result.body?.riskScore || 0,
          flags: result.body?.flags || [],
        },
        { userId: req.user.id, campusId: scanCampusId },
      )
      if (result.body?.outcome === 'held' && result.body?.queueItem) {
        broadcastEvent(
          'exception.updated',
          {
            action: 'held',
            queueItem: result.body.queueItem,
            userId: req.user.id,
            campusId: result.body.queueItem.campusId || scanCampusId,
          },
          { userId: req.user.id, campusId: result.body.queueItem.campusId || scanCampusId },
        )
      }
    }
    res.status(result.status).json(result.body)
  }

  app.post('/api/attendance/scan', requireAuth, handleAttendanceScan)
  app.post('/api/check-ins', requireAuth, handleAttendanceScan)

  /* ---------------- Sessions 6-State Lifecycle ---------------- */

  const handleGetTodaySession = (req, res) => {
    const db = loadDb()
    const now = new Date()
    const todayISO = isoDate(now)
    const siteParam = req.query.site || req.query.campus || null
    const scope = resolveScopedCampus(db, req, siteParam)
    if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

    const targetCampuses = scope.campusSlug
      ? [resolveCampus(db, scope.campusSlug)].filter(Boolean)
      : db.campuses

    const sessions = targetCampuses.map((c) => {
      const s = getOrCreateSession(db, c.slug, todayISO, now)
      const holiday = isHolidayOnDate(db, todayISO, c.slug)
      return {
        ...s,
        isHoliday: Boolean(holiday),
        holiday,
      }
    })

    res.json({
      date: todayISO,
      session: sessions[0] || null,
      sessions,
    })
  }

  const handleOpenTodaySession = async (req, res) => {
    const now = new Date()
    const todayISO = isoDate(now)
    const { site, campus, state } = req.body || {}

    const outcome = await withDb((db) => {
      const scope = resolveScopedCampus(db, req, site || campus || null)
      if (scope.error) return scope

      const resolvedCampus =
        resolveCampus(db, scope.campusSlug || req.user.campusId) || db.campuses?.[0] || null
      const targetSlug = resolvedCampus?.slug || null
      if (!targetSlug) {
        return { errorStatus: 400, error: 'No project locations configured yet.' }
      }
      const session = getOrCreateSession(db, targetSlug, todayISO, now)
      const requestedState = ['Open', 'Late window', 'Check-out'].includes(state) ? state : 'Open'

      db.sessions[`${targetSlug}:${todayISO}`] = {
        ...db.sessions[`${targetSlug}:${todayISO}`],
        status: requestedState,
        manualOpen: true,
        manualState: requestedState,
        openedAt: now.toISOString(),
        openedBy: req.user.email,
      }

      const updated = getOrCreateSession(db, targetSlug, todayISO, now)
      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: targetSlug,
        action: 'session.opened',
        category: 'Session',
        targetType: 'session',
        targetId: updated.id,
        summary: `${req.user.name} opened session ${updated.id} (${requestedState})`,
      })
      return { session: updated }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.json({ ok: true, session: outcome.session })
  }

  const handleCancelTodaySession = async (req, res) => {
    const now = new Date()
    const todayISO = isoDate(now)
    const { site, campus, reason } = req.body || {}
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Reason is required when cancelling a session.' })
    }

    const outcome = await withDb((db) => {
      const scope = resolveScopedCampus(db, req, site || campus || null)
      if (scope.error) return scope

      const resolvedCampus =
        resolveCampus(db, scope.campusSlug || req.user.campusId) || db.campuses?.[0] || null
      const targetSlug = resolvedCampus?.slug || null
      if (!targetSlug) {
        return { errorStatus: 400, error: 'No project locations configured yet.' }
      }
      const session = getOrCreateSession(db, targetSlug, todayISO, now)
      const cleanReason = String(reason).trim()

      db.sessions[`${targetSlug}:${todayISO}`] = {
        ...db.sessions[`${targetSlug}:${todayISO}`],
        status: 'Cancelled',
        manualOpen: false,
        manualState: null,
        cancelledAt: now.toISOString(),
        cancelledBy: req.user.email,
        cancelledReason: cleanReason,
      }

      const updated = getOrCreateSession(db, targetSlug, todayISO, now)
      addNotification(db, {
        targetRoles: ['internee', 'supervisor', 'campus_admin'],
        campusId: targetSlug,
        type: 'session_cancelled',
        title: `Session cancelled: ${updated.campus}`,
        body: `${updated.campus} attendance session on ${todayISO} was cancelled: ${cleanReason}`,
        message: `${updated.campus} attendance session on ${todayISO} was cancelled: ${cleanReason}`,
      })

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: targetSlug,
        action: 'session.cancelled',
        category: 'Session',
        targetType: 'session',
        targetId: updated.id,
        reason: cleanReason,
        summary: `${req.user.name} cancelled session ${updated.id}: ${cleanReason}`,
      })
      return { session: updated }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.json({ ok: true, session: outcome.session })
  }

  const handleRollupTodaySession = async (req, res) => {
    const now = new Date()
    const targetDate = req.body?.date && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : isoDate(now)
    const { site, campus } = req.body || {}

    const outcome = await withDb((db) => {
      const scope = resolveScopedCampus(db, req, site || campus || null)
      if (scope.error) return scope

      const targetSlugs = scope.campusSlug
        ? [scope.campusSlug]
        : req.user.campusId && isCampusScopedRole(req.user.role)
          ? [req.user.campusId]
          : db.campuses.map((c) => c.slug)

      const dayName = DAY_NAMES[dayIndex(new Date(`${targetDate}T12:00:00Z`))]
      const cfg = getEffectiveConfig(db)
      const createdExceptions = []
      let totalMissingCheckout = 0
      let totalAbsentMarked = 0
      let totalHolidayExcused = 0
      const rolledSessions = []

      for (const slug of targetSlugs) {
        const campusObj = resolveCampus(db, slug)
        getOrCreateSession(db, slug, targetDate, now)
        const holiday = isHolidayOnDate(db, targetDate, slug)

        db.sessions[`${slug}:${targetDate}`] = {
          ...db.sessions[`${slug}:${targetDate}`],
          status: 'Closed',
          manualOpen: false,
          manualState: null,
          rolledUpAt: now.toISOString(),
          rolledUpBy: req.user.email,
        }
        rolledSessions.push(getOrCreateSession(db, slug, targetDate, now))

        const campusRoster = (db.roster || []).filter((r) => r.campusId === slug)
        for (const r of campusRoster) {
          const user = findUserForRosterRow(db, r)
          if (!user) continue
          if (!db.recordsByUser) db.recordsByUser = {}
          if (!Array.isArray(db.recordsByUser[user.id])) db.recordsByUser[user.id] = []
          const recs = db.recordsByUser[user.id]
          const recIdx = recs.findIndex((x) => x.date === targetDate)
          const rec = recIdx >= 0 ? recs[recIdx] : null
          const scheduled = (user.days || r.days || ['Mon', 'Thu']).includes(dayName)

          if (rec && rec.in && !rec.out) {
            rec.missingCheckout = true
            totalMissingCheckout++
            if (targetDate === isoDate(now)) {
              r.flag = 'missing-checkout'
            }
            const alreadyQueued = (db.queue || []).some(
              (q) => q.userId === user.id && q.targetDate === targetDate && q.category === 'Missing check-out',
            )
            if (!alreadyQueued) {
              const qItem = {
                id: `q-${crypto.randomBytes(4).toString('hex')}`,
                requestId: null,
                personId: r.id,
                userId: user.id,
                name: user.name,
                initials: user.initials,
                campus: campusObj?.name || r.campus,
                campusId: slug,
                category: 'Missing check-out',
                issue: 'Missing check-out',
                requested: `Checked in ${rec.in}, missing check-out`,
                reason: `End-of-day roll-up flagged unclosed check-in from ${rec.in}`,
                requestType: 'Correction',
                targetDate,
                correctedOut: cfg.sessionClose || '17:00',
                status: 'pending',
                createdAt: now.toISOString(),
              }
              db.queue.unshift(qItem)
              createdExceptions.push(qItem)
            }
          } else if (!rec && scheduled) {
            if (holiday) {
              const excRec = {
                date: targetDate,
                in: null,
                out: null,
                status: 'excused',
                campus: campusObj?.name || r.campus,
                method: `Holiday (${holiday.name})`,
              }
              recs.push(excRec)
              if (targetDate === isoDate(now)) {
                r.status = 'excused'
                r.method = excRec.method
              }
              totalHolidayExcused++
            } else {
              const absRec = {
                date: targetDate,
                in: null,
                out: null,
                status: 'absent',
                campus: campusObj?.name || r.campus,
                method: null,
                unaccounted: true,
              }
              recs.push(absRec)
              if (targetDate === isoDate(now)) {
                r.status = 'absent'
                r.flag = r.flag || 'unaccounted'
              }
              totalAbsentMarked++
            }
            recs.sort((a, b) => (a.date < b.date ? -1 : 1))
          }
        }
      }

      const primarySlug = targetSlugs.length === 1 ? targetSlugs[0] : null
      const digest = buildDailyDigest(db, { campusSlug: primarySlug, dateISO: targetDate, now })
      const digestNotification = addNotification(db, {
        targetRoles: ['supervisor', 'campus_admin', 'programme_admin'],
        campusId: primarySlug,
        type: 'daily_digest',
        title: `${cfg.dailyDigestTime || '18:00'} Daily Digest · ${digest.campus} (${targetDate})`,
        body: `Present: ${digest.present}, Late: ${digest.late}, Missing check-out: ${totalMissingCheckout}, Absent/Unaccounted: ${digest.absent + digest.unaccounted}`,
        message: `Present: ${digest.present}, Late: ${digest.late}, Missing check-out: ${totalMissingCheckout}, Absent: ${digest.absent}`,
        to: '/supervisor/reports',
        meta: { ...digest, totalMissingCheckout, totalAbsentMarked, totalHolidayExcused },
      })

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: primarySlug,
        action: 'session.rolled_up',
        category: 'Session',
        targetType: 'session',
        targetId: rolledSessions.map((s) => s.id).join(','),
        summary: `${req.user.name} ran session roll-up for ${targetDate} (missing check-out: ${totalMissingCheckout}, absent: ${totalAbsentMarked})`,
        details: { targetDate, totalMissingCheckout, totalAbsentMarked, totalHolidayExcused },
      })

      return {
        session: rolledSessions[0] || null,
        sessions: rolledSessions,
        summary: {
          ...digest,
          totalMissingCheckout,
          totalAbsentMarked,
          totalHolidayExcused,
        },
        digestNotification,
        createdExceptions,
      }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: outcome.decision?.approve ? 'approved' : 'rejected',
        decision: outcome.decision,
        queueCount: outcome.queueCount,
        userId: outcome.decision?.userId,
        personId: outcome.decision?.personId,
        campusId: outcome.decision?.campusId,
      },
      { userId: outcome.decision?.userId, campusId: outcome.decision?.campusId },
    )
    res.json({ ok: true, ...outcome })
  }

  app.get('/api/sessions/today', requireAuth, handleGetTodaySession)
  app.get('/api/supervisor/sessions/today', requireAuth, handleGetTodaySession)

  app.post(
    '/api/sessions/today/open',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleOpenTodaySession,
  )
  app.post(
    '/api/supervisor/sessions/today/open',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleOpenTodaySession,
  )

  app.post(
    '/api/sessions/today/cancel',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleCancelTodaySession,
  )
  app.post(
    '/api/supervisor/sessions/today/cancel',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleCancelTodaySession,
  )
  app.post(
    '/api/supervisor/session/cancel',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleCancelTodaySession,
  )

  app.post(
    '/api/sessions/today/rollup',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleRollupTodaySession,
  )
  app.post(
    '/api/supervisor/sessions/today/rollup',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleRollupTodaySession,
  )
  app.post(
    '/api/supervisor/session/rollup',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleRollupTodaySession,
  )

  /* ---------------- Internee Self Routes ---------------- */

  app.get('/api/me/state', requireAuth, (req, res) => {
    const db = loadDb()
    const user = db.users.find((u) => u.id === req.user.id)
    const now = new Date()
    const todayISO = isoDate(now)
    const today = ensureUserToday(db, user, todayISO)
    const records = [...(db.recordsByUser?.[user.id] || [])].sort((a, b) => (a.date < b.date ? -1 : 1))
    const scheduleVersions = db.scheduleVersionsByUser?.[user.id] || []
    const requests = (db.requests || []).filter((r) => r.userId === user.id)
    const stats = computeUserStats(user, records, now)
    const device = buildDeviceView(user)
    const offlineQueue = (db.offlineQueue || []).filter((q) => q.userId === user.id)
    const cfg = getEffectiveConfig(db, user.campusId)
    const pendingSchedule =
      user.pendingSchedule || scheduleVersions.find((v) => v.status === 'Selected') || null
    const session = getOrCreateSession(
      db,
      user.campusId || db.campuses?.[0]?.slug || null,
      todayISO,
      now,
    )
    const holiday = isHolidayOnDate(db, todayISO, user.campusId)

    res.json({
      user: sanitizeUser(user),
      today,
      records,
      days: user.days || ['Mon', 'Thu'],
      scheduleVersions,
      pendingSchedule,
      requests,
      stats,
      device,
      offlineQueue,
      session,
      holiday,
      window: resolveWindowState(now.getHours() * 60 + now.getMinutes(), cfg),
      privacyNoticeVersion: cfg.privacyNoticeVersion,
    })
  })

  app.patch('/api/me/profile', requireAuth, async (req, res) => {
    const { phone, notificationPrefs, consentAccepted, consentVersion } = req.body || {}
    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      if (phone !== undefined) {
        const cleanPhone = phone === null ? null : String(phone).trim()
        if (cleanPhone && cleanPhone.length < 7) {
          return { errorStatus: 400, error: 'Enter a valid phone number.' }
        }
        user.phone = cleanPhone
        const row = findRosterRowForUser(db, user)
        if (row) row.phone = cleanPhone
      }
      if (notificationPrefs && typeof notificationPrefs === 'object') {
        user.notificationPrefs = {
          ...(user.notificationPrefs || { muteReminders: false }),
          ...(typeof notificationPrefs.muteReminders === 'boolean'
            ? { muteReminders: notificationPrefs.muteReminders }
            : {}),
        }
      }
      if (consentAccepted) {
        user.consentVersion = consentVersion || db.systemConfig?.privacyNoticeVersion || 'v1.0'
        user.consentAcceptedAt = new Date().toISOString()
      }

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'profile.updated',
        category: 'Profile',
        targetType: 'user',
        targetId: user.id,
        summary: `${user.name} updated profile preferences`,
        details: { phone: user.phone, notificationPrefs: user.notificationPrefs },
      })
      return { user: sanitizeUser(user) }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.json({ ok: true, user: outcome.user, profile: outcome.user })
  })

  app.put('/api/me/schedule', requireAuth, async (req, res) => {
    const { days, onboarding, reason } = req.body || {}
    if (!Array.isArray(days)) {
      return res.status(400).json({ error: 'days must be an array of weekday names' })
    }
    if (days.includes('Sun')) {
      return res.status(400).json({ error: 'Sunday is closed and cannot be selected.' })
    }

    const cleaned = [...new Set(days.filter((d) => VALID_SCHEDULE_DAYS.includes(d)))].sort(
      (a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b),
    )

    if (cleaned.length !== days.length) {
      return res.status(400).json({ error: 'Invalid weekday in schedule. Allowed: Mon–Sat.' })
    }

    const now = new Date()
    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const cfg = getEffectiveConfig(db, user.campusId)
      const minDays = Number(cfg.minCommittedDays ?? 2)
      if (cleaned.length < minDays) {
        return { errorStatus: 400, error: `Pick at least ${minDays} days each week.` }
      }

      if (!db.scheduleVersionsByUser) db.scheduleVersionsByUser = {}
      const versions = db.scheduleVersionsByUser[user.id] || []

      if (onboarding) {
        user.days = cleaned
        user.onboarded = true
        user.pendingSchedule = null
        versions.forEach((v) => {
          if (v.status === 'Active' || v.status === 'Current') v.status = 'Superseded'
        })

        const newVersion = {
          id: `sv-${crypto.randomBytes(4).toString('hex')}`,
          days: cleaned,
          effectiveFrom: isoDate(now),
          label: formatDayMonthYear(now),
          status: 'Active',
          createdAt: now.toISOString(),
          createdBy: user.email,
        }
        db.scheduleVersionsByUser[user.id] = [newVersion, ...versions]

        const rosterRow = findRosterRowForUser(db, user)
        if (rosterRow) rosterRow.days = cleaned

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          campusId: user.campusId,
          action: 'schedule.onboarding_completed',
          category: 'Schedule',
          targetType: 'schedule',
          targetId: newVersion.id,
          summary: `${user.name} set onboarding attendance days: ${cleaned.join(', ')}`,
          details: { days: cleaned, onboarding: true },
        })

        return {
          user: sanitizeUser(user),
          days: user.days,
          pendingSchedule: null,
          onboarded: user.onboarded,
          scheduleVersions: db.scheduleVersionsByUser[user.id],
        }
      }

      // Non-onboarding schedule change -> Selected proposal pending supervisor approval
      versions.forEach((v) => {
        if (v.status === 'Selected') v.status = 'Superseded'
      })
      db.queue = (db.queue || []).filter(
        (q) => !(q.userId === user.id && q.category === 'Schedule proposal' && q.status === 'pending'),
      )

      const effectiveFrom = nextMondayISO(now)
      const proposalVersion = {
        id: `sv-${crypto.randomBytes(4).toString('hex')}`,
        days: cleaned,
        effectiveFrom,
        label: formatDayMonthYear(now),
        status: 'Selected',
        createdAt: now.toISOString(),
        createdBy: user.email,
      }
      db.scheduleVersionsByUser[user.id] = [proposalVersion, ...versions]
      user.pendingSchedule = proposalVersion

      const queueItem = {
        id: `q-${crypto.randomBytes(4).toString('hex')}`,
        requestId: null,
        personId: user.rosterId || user.id,
        userId: user.id,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        campusId: user.campusId,
        category: 'Schedule proposal',
        issue: 'Schedule proposal',
        requested: `Schedule · ${cleaned.join(', ')} (effective ${effectiveFrom})`,
        reason: (reason && String(reason).trim()) || `Proposed schedule change to ${cleaned.join(', ')}`,
        requestType: 'Schedule',
        scheduleVersionId: proposalVersion.id,
        proposedDays: cleaned,
        effectiveFrom,
        status: 'pending',
        createdAt: now.toISOString(),
      }
      if (!Array.isArray(db.queue)) db.queue = []
      db.queue.unshift(queueItem)

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'schedule.proposal_submitted',
        category: 'Schedule',
        targetType: 'schedule',
        targetId: proposalVersion.id,
        summary: `${user.name} submitted schedule proposal (${cleaned.join(', ')}, effective ${effectiveFrom})`,
        details: { proposedDays: cleaned, effectiveFrom, queueId: queueItem.id },
      })

      return {
        user: sanitizeUser(user),
        days: user.days,
        pending: proposalVersion,
        pendingSchedule: proposalVersion,
        queueItem,
        onboarded: user.onboarded,
        scheduleVersions: db.scheduleVersionsByUser[user.id],
      }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: outcome.decision?.approve ? 'approved' : 'rejected',
        decision: outcome.decision,
        queueCount: outcome.queueCount,
        userId: outcome.decision?.userId,
        personId: outcome.decision?.personId,
        campusId: outcome.decision?.campusId,
      },
      { userId: outcome.decision?.userId, campusId: outcome.decision?.campusId },
    )
    res.json({ ok: true, ...outcome })
  })

  app.get('/api/me/requests', requireAuth, (req, res) => {
    const db = loadDb()
    const requests = (db.requests || []).filter((r) => r.userId === req.user.id)
    res.json({ requests })
  })

  app.post('/api/me/requests', requireAuth, async (req, res) => {
    const {
      type,
      date,
      startDate = null,
      endDate = null,
      detail,
      note,
      correctedTime = null,
    } = req.body || {}
    if (!['Correction', 'Leave'].includes(type)) {
      return res.status(400).json({ error: "Type must be 'Correction' or 'Leave'" })
    }
    if (!detail || !String(detail).trim()) {
      return res.status(400).json({ error: 'Detail is required' })
    }
    if (!note || String(note).trim().length < 5) {
      return res.status(400).json({ error: 'Add a short reason (at least 5 characters).' })
    }

    const now = new Date()
    const todayISO = isoDate(now)
    const startISO = parseUserDateToISO(startDate || date, now) || todayISO
    const endISO = endDate ? parseUserDateToISO(endDate, now) || startISO : startISO
    if (endISO < startISO) {
      return res.status(400).json({ error: 'endDate cannot be before startDate.' })
    }
    const dateLabel =
      startDate && endDate && endISO !== startISO
        ? `${startISO} to ${endISO}`
        : date
          ? String(date).trim()
          : formatShortDate(now)

    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const cfg = getEffectiveConfig(db, user.campusId)
      const maxDays = Number(cfg.correctionWindowDays ?? 7)

      if (type === 'Correction' && !isProgrammeAdminRole(user.role)) {
        const ageDays = daysBetweenISO(startISO, todayISO)
        if (ageDays > maxDays) {
          return {
            errorStatus: 400,
            error: `Correction requests are only allowed within ${maxDays} days (date ${startISO} is ${ageDays} days old).`,
          }
        }
      }

      const dates =
        type === 'Leave' && endISO !== startISO ? enumerateIsoRange(startISO, endISO) : [startISO]

      const reqId = `r-${crypto.randomBytes(4).toString('hex')}`
      const queueId = `q-${crypto.randomBytes(4).toString('hex')}`

      const request = {
        id: reqId,
        userId: user.id,
        personId: user.rosterId || null,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        campusId: user.campusId,
        type,
        date: dateLabel,
        isoDate: startISO,
        startDate: startISO,
        endDate: endISO,
        dates,
        detail: String(detail).trim(),
        status: 'open',
        note: String(note).trim(),
        correctedTime: correctedTime || null,
        createdAt: now.toISOString(),
        queueId,
      }

      const detailClean = String(detail).trim()
      const issueLabel =
        type === 'Leave'
          ? `Leave · ${detailClean}`
          : detailClean === 'Marked late by mistake'
            ? 'Late'
            : detailClean

      const queueItem = {
        id: queueId,
        requestId: reqId,
        personId: user.rosterId || user.id,
        userId: user.id,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        campusId: user.campusId,
        category: type === 'Leave' ? 'Leave' : detailClean,
        issue: issueLabel,
        requested: `${detailClean} · ${dateLabel}${correctedTime ? ` ${correctedTime}` : ''}`,
        reason: String(note).trim(),
        requestType: type,
        targetDate: startISO,
        startDate: startISO,
        endDate: endISO,
        dates,
        correctedTime: correctedTime || null,
        status: 'pending',
        createdAt: now.toISOString(),
      }

      if (!Array.isArray(db.requests)) db.requests = []
      if (!Array.isArray(db.queue)) db.queue = []
      db.requests.unshift(request)
      db.queue.unshift(queueItem)

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'request.created',
        category: 'Request',
        targetType: 'request',
        targetId: reqId,
        summary: `${user.name} submitted ${type} request (${detailClean}) for ${dateLabel}`,
        details: { requestId: reqId, queueId, type, detail: detailClean, dates },
      })

      return { request, queueItem }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: 'created',
        request: outcome.request,
        queueItem: outcome.queueItem,
        userId: req.user.id,
        campusId: outcome.request?.campusId || req.user.campusId,
      },
      { userId: req.user.id, campusId: outcome.request?.campusId || req.user.campusId },
    )
    res.status(201).json({ ok: true, ...outcome })
  })

  const handleWithdrawRequest = async (req, res) => {
    const { id } = req.params
    const outcome = await withDb((db) => {
      const idx = (db.requests || []).findIndex((r) => r.id === id && r.userId === req.user.id)
      if (idx === -1) return { errorStatus: 404, error: 'Request not found' }

      const request = db.requests[idx]
      if (request.status !== 'open') {
        return { errorStatus: 400, error: 'Only open requests can be withdrawn' }
      }

      request.status = 'withdrawn'
      request.updatedAt = new Date().toISOString()

      db.queue = (db.queue || []).filter((q) => q.requestId !== request.id && q.id !== request.queueId)

      appendAuditLog(db, {
        actorId: req.user.id,
        actorName: req.user.name,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: req.user.campusId,
        action: 'request.withdrawn',
        category: 'Request',
        targetType: 'request',
        targetId: request.id,
        target: `${request.type} (${request.date})`,
        summary: `${req.user.name} withdrew request ${request.id}`,
      })

      return { request }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: 'withdrawn',
        request: outcome.request,
        userId: req.user.id,
        campusId: outcome.request?.campusId || req.user.campusId,
      },
      { userId: req.user.id, campusId: outcome.request?.campusId || req.user.campusId },
    )
    res.json({ ok: true, request: outcome.request })
  }

  app.post('/api/me/requests/:id/withdraw', requireAuth, handleWithdrawRequest)
  app.delete('/api/me/requests/:id', requireAuth, handleWithdrawRequest)

  const handleDeviceRemovalRequest = async (req, res) => {
    const { reason, newDevice } = req.body || {}
    const now = new Date()

    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      user.deviceRemovalRequested = true

      const rosterRow = findRosterRowForUser(db, user)
      if (rosterRow) rosterRow.flag = 'device'

      const reqId = `r-${crypto.randomBytes(4).toString('hex')}`
      const queueId = `q-${crypto.randomBytes(4).toString('hex')}`
      const noteText =
        (reason && String(reason).trim()) ||
        `Requested removal of ${user.device || 'bound device'}${newDevice ? ` to register ${newDevice}` : ''}.`

      const request = {
        id: reqId,
        userId: user.id,
        personId: user.rosterId || null,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        campusId: user.campusId,
        type: 'Device',
        date: formatShortDate(now),
        isoDate: isoDate(now),
        detail: 'Device removal',
        status: 'open',
        note: noteText,
        createdAt: now.toISOString(),
        queueId,
      }

      const queueItem = {
        id: queueId,
        requestId: reqId,
        personId: user.rosterId || user.id,
        userId: user.id,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        campusId: user.campusId,
        category: 'New device',
        issue: 'New device · Device removal',
        requested: `Device removal · ${user.device || 'Handset'}`,
        reason: noteText,
        requestType: 'Device',
        targetDate: isoDate(now),
        status: 'pending',
        createdAt: now.toISOString(),
      }

      if (!Array.isArray(db.requests)) db.requests = []
      if (!Array.isArray(db.queue)) db.queue = []
      db.requests.unshift(request)
      db.queue.unshift(queueItem)

      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'device.removal_requested',
        category: 'Device',
        targetType: 'device',
        targetId: user.deviceId,
        target: user.device || 'Device',
        summary: `${user.name} requested removal of device ${user.device || user.deviceId}`,
      })

      return { device: buildDeviceView(user), request, queueItem }
    })

    broadcastEvent(
      'exception.updated',
      {
        action: 'device_removal_requested',
        request: outcome.request,
        queueItem: outcome.queueItem,
        userId: req.user.id,
        campusId: outcome.request?.campusId || req.user.campusId,
      },
      { userId: req.user.id, campusId: outcome.request?.campusId || req.user.campusId },
    )
    res.json({ ok: true, ...outcome })
  }

  app.post('/api/me/device/removal-request', requireAuth, handleDeviceRemovalRequest)
  app.post('/api/me/device/remove', requireAuth, handleDeviceRemovalRequest)

  app.post('/api/me/satisfaction', requireAuth, async (req, res) => {
    const ratingNum = Number(req.body?.rating)
    const comment = req.body?.comment ? String(req.body.comment).trim() : ''
    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({ error: 'Rating must be an integer between 1 and 5.' })
    }

    const outcome = await withDb((db) => {
      if (!Array.isArray(db.satisfactionRatings)) db.satisfactionRatings = []
      const entry = {
        id: `sat-${crypto.randomBytes(4).toString('hex')}`,
        userId: req.user.id,
        campusId: req.user.campusId || null,
        rating: ratingNum,
        comment,
        createdAt: new Date().toISOString(),
      }
      db.satisfactionRatings.push(entry)
      const avg =
        Math.round(
          (db.satisfactionRatings.reduce((acc, r) => acc + Number(r.rating), 0) /
            db.satisfactionRatings.length) *
            10,
        ) / 10

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: req.user.campusId,
        action: 'satisfaction.submitted',
        category: 'Feedback',
        targetType: 'satisfaction',
        targetId: entry.id,
        summary: `${req.user.email} submitted satisfaction rating (${ratingNum}/5)`,
      })
      return { entry, averageRating: avg }
    })

    res.status(201).json({ ok: true, rating: outcome.entry, averageRating: outcome.averageRating })
  })

  const handleDataExport = async (req, res) => {
    const format = String(req.query.format || 'json').toLowerCase()
    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const exported = exportSubjectData({
        db,
        user,
        sanitizedUser: sanitizeUser(user),
        format,
      })
      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId,
        action: 'privacy.subject_access_export',
        category: 'Privacy',
        targetType: 'user',
        targetId: user.id,
        summary: `${user.email} exported personal attendance data (${exported.format})`,
      })
      return exported
    })

    res.setHeader('X-Export-Watermark', outcome.watermark)
    if (outcome.format === 'csv') {
      res.setHeader('Content-Type', outcome.contentType)
      res.setHeader('Content-Disposition', `attachment; filename="${outcome.filename}"`)
      return res.send(outcome.body)
    }
    res.json(outcome.body)
  }

  app.get('/api/me/data-export', requireAuth, handleDataExport)
  app.get('/api/me/export', requireAuth, handleDataExport)

  /* ---------------- Notifications ---------------- */

  app.get('/api/notifications', requireAuth, (req, res) => {
    const db = loadDb()
    const role = normalizeRole(req.user.role)
    const muteReminders = Boolean(req.user.notificationPrefs?.muteReminders)
    const ownCampusSlug = req.user.campusId

    const items = (db.notifications || []).filter((n) => {
      if (muteReminders && n.type === 'reminder') return false
      if (n.userId) return n.userId === req.user.id
      if (Array.isArray(n.targetRoles) && n.targetRoles.length > 0) {
        if (!n.targetRoles.map(normalizeRole).includes(role)) return false
      }
      if (isCampusScopedRole(role) && n.campusId && ownCampusSlug && n.campusId !== ownCampusSlug) {
        return false
      }
      if (role === 'internee' && n.campusId && ownCampusSlug && n.campusId !== ownCampusSlug) {
        return false
      }
      return true
    })

    const unreadCount = items.filter((n) => !n.read).length
    res.json({ notifications: items, unreadCount })
  })

  app.post('/api/notifications/:id/read', requireAuth, async (req, res) => {
    const { id } = req.params
    const outcome = await withDb((db) => {
      const item = (db.notifications || []).find((n) => n.id === id)
      if (!item) return { errorStatus: 404, error: 'Notification not found' }
      item.read = true
      item.readAt = new Date().toISOString()
      return { notification: item }
    })
    if (outcome.error) return res.status(outcome.errorStatus || 404).json({ error: outcome.error })
    res.json({ ok: true, notification: outcome.notification })
  })

  app.post('/api/notifications/read-all', requireAuth, async (req, res) => {
    const role = normalizeRole(req.user.role)
    const nowISO = new Date().toISOString()
    await withDb((db) => {
      ;(db.notifications || []).forEach((n) => {
        const matchesUser = n.userId === req.user.id
        const matchesRole = !n.userId && (!n.targetRoles || n.targetRoles.map(normalizeRole).includes(role))
        const matchesCampus = !isCampusScopedRole(role) || !n.campusId || n.campusId === req.user.campusId
        if (matchesUser || (matchesRole && matchesCampus)) {
          n.read = true
          if (!n.readAt) n.readAt = nowISO
        }
      })
    })
    res.json({ ok: true })
  })

  /* ---------------- Supervisor & Auditor Roster / Exceptions / Displays ---------------- */

  app.get(
    '/api/supervisor/roster',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    async (req, res) => {
      const outcome = await withDb((db) => {
        checkKioskSilence(db)
        const campusParam = req.query.campus ? String(req.query.campus).trim() : ''
        const scope = resolveScopedCampus(db, req, campusParam)
        if (scope.error) return scope

        const status = req.query.status ? String(req.query.status).trim().toLowerCase() : ''
        const search = req.query.search ? String(req.query.search).trim().toLowerCase() : ''

        let list = [...(db.roster || [])]
        if (scope.campusSlug) {
          list = list.filter((p) => p.campusId === scope.campusSlug)
        }
        if (status && status !== 'all') {
          list = list.filter((p) => p.status === status)
        }
        if (search) {
          list = list.filter((p) =>
            `${p.name} ${p.programme} ${p.campus || ''} ${p.studentRef || ''}`.toLowerCase().includes(search),
          )
        }

        const scopedQueue = (db.queue || []).filter(
          (q) => !scope.campusSlug || q.campusId === scope.campusSlug,
        )
        const counts = {
          present: 0,
          late: 0,
          absent: 0,
          excused: 0,
          expected: list.length,
          unaccounted: scopedQueue.length,
        }
        list.forEach((p) => {
          if (p.status === 'absent') counts.absent++
          else if (p.status === 'late') counts.late++
          else if (p.status === 'excused') counts.excused++
          else counts.present++
        })

        return { roster: list, counts, queueCount: scopedQueue.length }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 403).json({ error: outcome.error })
      res.json(outcome)
    },
  )

  app.get(
    '/api/supervisor/exceptions',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const category = req.query.category ? String(req.query.category).trim().toLowerCase() : ''
      const status = req.query.status ? String(req.query.status).trim().toLowerCase() : 'pending'

      const filterByScope = (arr) =>
        scope.campusSlug
          ? arr.filter((item) => {
              if (item.campusId) return item.campusId === scope.campusSlug
              const c = resolveCampus(db, item.campus)
              return c ? c.slug === scope.campusSlug : true
            })
          : arr

      const scopedQueue = filterByScope(db.queue || [])
      const scopedDecisions = filterByScope(db.decisions || [])

      if (status === 'decided' || status === 'resolved') {
        return res.json({ exceptions: scopedDecisions, totalPending: scopedQueue.length })
      }

      let items = [...scopedQueue]
      if (category && category !== 'all') {
        items = items.filter((q) => {
          const issue = (q.issue || '').toLowerCase()
          const cat = (q.category || '').toLowerCase()
          if (category === 'new device' || category === 'device' || category === 'device removal') {
            return issue.includes('device') || cat.includes('device')
          }
          return issue.startsWith(category) || issue.includes(category) || cat.includes(category)
        })
      }

      res.json({
        exceptions: items,
        totalPending: scopedQueue.length,
        decisions: status === 'all' ? scopedDecisions : undefined,
      })
    },
  )

  const handleExceptionDecision = async (req, res) => {
    const { id } = req.params
    const { approve, reason, note = '', correctedTime = null } = req.body || {}

    if (typeof approve !== 'boolean') {
      return res.status(400).json({ error: 'approve must be a boolean' })
    }
    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Choose a reason. It is kept with the record.' })
    }

    const now = new Date()
    const todayISO = isoDate(now)

    const outcome = await withDb((db) => {
      const qIdx = (db.queue || []).findIndex((q) => q.id === id)
      if (qIdx === -1) return { errorStatus: 404, error: 'Exception item not found in queue' }

      const item = db.queue[qIdx]
      const scopeErr = assertTargetCampusAccess(db, req, item.campusId || item.campus)
      if (scopeErr) return scopeErr

      const rosterRow =
        db.roster.find((p) => p.id === item.personId || (item.userId && p.userId === item.userId)) ||
        null
      const targetUser =
        db.users.find(
          (u) => (item.userId && u.id === item.userId) || (rosterRow && u.id === rosterRow.userId),
        ) || null

      // Separation of Duties (Two-Person Rule)
      const sodErr = assertSeparationOfDuties(
        req,
        targetUser?.id || item.userId,
        rosterRow?.id || item.personId,
        'exception decision',
      )
      if (sodErr) return sodErr

      db.queue.splice(qIdx, 1)

      const decision = {
        id: `d-${crypto.randomBytes(4).toString('hex')}`,
        queueId: item.id,
        personId: item.personId,
        userId: item.userId || targetUser?.id || null,
        campus: item.campus || targetUser?.campus || null,
        campusId: item.campusId || targetUser?.campusId || null,
        requestId: item.requestId || null,
        approve,
        reason: String(reason).trim(),
        note: String(note || '').trim(),
        correctedTime: correctedTime || null,
        decidedById: req.user.id,
        decidedBy: req.user.name,
        decidedByEmail: req.user.email,
        at: timeStr(now.getHours(), now.getMinutes()),
        createdAt: now.toISOString(),
      }

      if (!Array.isArray(db.decisions)) db.decisions = []
      db.decisions.unshift(decision)

      let linkedRequest = null
      if (item.requestId) {
        linkedRequest = (db.requests || []).find((r) => r.id === item.requestId) || null
      }
      if (!linkedRequest) {
        linkedRequest = (db.requests || []).find((r) => r.queueId === item.id) || null
      }
      if (linkedRequest) {
        linkedRequest.status = approve ? 'resolved' : 'rejected'
        linkedRequest.resolution = approve ? 'approved' : 'rejected'
        linkedRequest.decisionReason = decision.reason
        linkedRequest.decisionNote = decision.note
        linkedRequest.decidedById = req.user.id
        linkedRequest.decidedBy = req.user.name
        linkedRequest.decidedByEmail = req.user.email
        linkedRequest.decidedAt = decision.createdAt
      }

      const isScheduleProposal =
        item.requestType === 'Schedule' || (item.category || '').toLowerCase().includes('schedule')
      const isDeviceIssue =
        (item.issue || '').toLowerCase().includes('device') ||
        (item.category || '').toLowerCase().includes('device') ||
        item.requestType === 'Device'
      const isHeldScan =
        Boolean(item.held || item.checkEventId) || item.requestType === 'RiskHold'

      if (approve) {
        if (isScheduleProposal && targetUser) {
          const versions = db.scheduleVersionsByUser?.[targetUser.id] || []
          versions.forEach((v) => {
            if (v.status === 'Active' || v.status === 'Current') v.status = 'Superseded'
            if (v.id === item.scheduleVersionId) {
              v.status = 'Active'
              v.approvedBy = req.user.email
              v.approvedById = req.user.id
              v.approvedAt = now.toISOString()
            }
          })
          if (Array.isArray(item.proposedDays) && item.proposedDays.length > 0) {
            targetUser.days = [...item.proposedDays]
            if (rosterRow) rosterRow.days = [...item.proposedDays]
          }
          targetUser.pendingSchedule = null
        } else if (isDeviceIssue) {
          const isRemoval =
            (item.issue || '').toLowerCase().includes('removal') ||
            (item.requested || '').toLowerCase().includes('removal')
          if (targetUser) {
            if (isRemoval) {
              targetUser.deviceApproved = false
              targetUser.deviceRemovalRequested = false
              targetUser.deviceId = null
              targetUser.device = null
            } else {
              if (item.pendingDeviceId) {
                targetUser.previousDeviceId = targetUser.deviceId || null
                targetUser.deviceId = item.pendingDeviceId
              }
              if (item.pendingDeviceLabel) {
                targetUser.device = item.pendingDeviceLabel
              }
              targetUser.deviceApproved = true
              targetUser.deviceApprovedAt = todayISO
              targetUser.deviceRemovalRequested = false
            }
          }
          if (rosterRow) {
            rosterRow.deviceApproved = isRemoval ? false : true
            if (item.pendingDeviceLabel && !isRemoval) rosterRow.device = item.pendingDeviceLabel
            rosterRow.flag = ''
            rosterRow.held = false
          }

          // If this new_device approval came from a held scan, commit the attendance record too
          if (item.checkEventId && item.mode && item.atTime && targetUser) {
            const targetDate = item.targetDate || todayISO
            if (!db.recordsByUser) db.recordsByUser = {}
            if (!Array.isArray(db.recordsByUser[targetUser.id])) db.recordsByUser[targetUser.id] = []
            const recs = db.recordsByUser[targetUser.id]
            const idx = recs.findIndex((r) => r.date === targetDate)
            const cfg = getEffectiveConfig(db, targetUser.campusId)
            const late = minutesOf(item.atTime) > minutesOf(cfg.lateAfter)

            if (item.mode === 'in') {
              const rec = {
                date: targetDate,
                in: item.atTime,
                out: null,
                status: late ? 'late' : 'present',
                campus: targetUser.campus || null,
                method: 'QR scan',
                note: decision.reason,
              }
              if (idx >= 0) recs[idx] = rec
              else recs.push(rec)
              if (rosterRow && targetDate === todayISO) {
                rosterRow.status = rec.status
                rosterRow.in = item.atTime
                rosterRow.method = 'QR'
              }
              if (targetDate === todayISO) {
                const tState = ensureUserToday(db, targetUser, todayISO)
                tState.status = 'in'
                tState.in = item.atTime
                tState.late = late
                tState.method = 'QR scan'
              }
            } else if (item.mode === 'out' && idx >= 0) {
              recs[idx].out = item.atTime
              if (rosterRow && targetDate === todayISO) rosterRow.out = item.atTime
              if (targetDate === todayISO) {
                const tState = ensureUserToday(db, targetUser, todayISO)
                tState.status = 'out'
                tState.out = item.atTime
              }
            }
          }
        } else if (isHeldScan && targetUser) {
          const targetDate = item.targetDate || todayISO
          if (!db.recordsByUser) db.recordsByUser = {}
          if (!Array.isArray(db.recordsByUser[targetUser.id])) db.recordsByUser[targetUser.id] = []
          const recs = db.recordsByUser[targetUser.id]
          const idx = recs.findIndex((r) => r.date === targetDate)
          const cfg = getEffectiveConfig(db, targetUser.campusId)
          const atTime = correctedTime || item.atTime || '08:00'
          const late = minutesOf(atTime) > minutesOf(cfg.lateAfter)

          if (item.mode === 'out' && idx >= 0) {
            recs[idx].out = atTime
            if (rosterRow && targetDate === todayISO) {
              rosterRow.out = atTime
              rosterRow.held = false
              rosterRow.flag = ''
            }
            if (targetDate === todayISO) {
              const tState = ensureUserToday(db, targetUser, todayISO)
              tState.status = 'out'
              tState.out = atTime
            }
          } else {
            const rec = {
              date: targetDate,
              in: atTime,
              out: idx >= 0 ? recs[idx].out : null,
              status: late ? 'late' : 'present',
              campus: targetUser.campus || null,
              method: 'Offline sync',
              note: decision.reason,
            }
            if (idx >= 0) recs[idx] = rec
            else recs.push(rec)
            recs.sort((a, b) => (a.date < b.date ? -1 : 1))

            if (rosterRow && targetDate === todayISO) {
              rosterRow.status = rec.status
              rosterRow.in = atTime
              rosterRow.held = false
              rosterRow.flag = ''
              rosterRow.method = 'QR'
            }
            if (targetDate === todayISO) {
              const tState = ensureUserToday(db, targetUser, todayISO)
              tState.status = rec.out ? 'out' : 'in'
              tState.in = atTime
              tState.late = late
              tState.method = 'Offline sync'
            }
          }
        } else {
          const targetDates =
            Array.isArray(item.dates) && item.dates.length > 0
              ? item.dates
              : [item.targetDate || todayISO]
          const isLeave = item.requestType === 'Leave'
          const isMissingCheckout = (item.issue || '').toLowerCase().includes('check-out')

          if (rosterRow && targetDates.includes(todayISO)) {
            rosterRow.status = isLeave ? 'excused' : 'present'
            rosterRow.method = isLeave ? 'Approved leave' : 'Manual'
            rosterRow.flag = ''
            rosterRow.held = false
            if (isMissingCheckout) {
              rosterRow.out = correctedTime || item.correctedOut || rosterRow.out || '17:00'
            } else if (!isLeave) {
              rosterRow.in = correctedTime || item.correctedIn || rosterRow.in || '08:00'
            }
          }

          if (targetUser) {
            if (!db.recordsByUser) db.recordsByUser = {}
            if (!Array.isArray(db.recordsByUser[targetUser.id])) db.recordsByUser[targetUser.id] = []
            const recs = db.recordsByUser[targetUser.id]

            for (const targetDate of targetDates) {
              const existingIdx = recs.findIndex((r) => r.date === targetDate)
              const prevRec = existingIdx >= 0 ? recs[existingIdx] : null

              let updatedRec
              if (isLeave) {
                updatedRec = {
                  date: targetDate,
                  in: null,
                  out: null,
                  status: 'excused',
                  campus: targetUser.campus || null,
                  method: 'Approved leave',
                  note: decision.reason,
                }
              } else if (isMissingCheckout) {
                updatedRec = {
                  date: targetDate,
                  in: prevRec?.in || '08:00',
                  out: correctedTime || item.correctedOut || '17:00',
                  status: prevRec?.status === 'absent' ? 'present' : prevRec?.status || 'present',
                  campus: prevRec?.campus || targetUser.campus || null,
                  method: 'Manual',
                  note: decision.reason,
                }
              } else {
                updatedRec = {
                  date: targetDate,
                  in: correctedTime || item.correctedIn || prevRec?.in || '08:00',
                  out: prevRec?.out || null,
                  status: 'present',
                  campus: prevRec?.campus || targetUser.campus || null,
                  method: 'Manual',
                  note: decision.reason,
                }
              }

              if (existingIdx >= 0) recs[existingIdx] = updatedRec
              else recs.push(updatedRec)

              if (targetDate === todayISO) {
                const todayState = ensureUserToday(db, targetUser, todayISO)
                todayState.in = updatedRec.in
                todayState.out = updatedRec.out
                todayState.late = updatedRec.status === 'late'
                todayState.status = updatedRec.out ? 'out' : updatedRec.in ? 'in' : 'none'
                todayState.method = updatedRec.method
              }
            }
            recs.sort((a, b) => (a.date < b.date ? -1 : 1))
          }
        }
      } else {
        if (isScheduleProposal && targetUser) {
          const versions = db.scheduleVersionsByUser?.[targetUser.id] || []
          versions.forEach((v) => {
            if (v.id === item.scheduleVersionId) v.status = 'Rejected'
          })
          targetUser.pendingSchedule = null
        }
        if (rosterRow) {
          if (isDeviceIssue && targetUser?.deviceRemovalRequested) {
            targetUser.deviceRemovalRequested = false
          }
          rosterRow.held = false
          rosterRow.flag = ''
        }
      }

      if (item.checkEventId) {
        const ce = (db.checkEvents || []).find((e) => e.id === item.checkEventId)
        if (ce) {
          ce.resolution = approve ? 'approved' : 'rejected'
          ce.resolvedBy = req.user.email
          ce.resolvedAt = decision.createdAt
        }
      }

      if (targetUser) {
        addNotification(db, {
          userId: targetUser.id,
          campusId: targetUser.campusId,
          type: 'decision',
          title: `${item.category || 'Request'} ${approve ? 'approved' : 'rejected'}`,
          body: `${req.user.name} ${approve ? 'approved' : 'rejected'} your ${item.issue}: ${decision.reason}`,
          message: `${req.user.name} ${approve ? 'approved' : 'rejected'} your ${item.issue}: ${decision.reason}`,
          to: '/requests',
        })
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: decision.campusId,
        action: approve ? 'supervisor.decision_approved' : 'supervisor.decision_rejected',
        category: 'Decision',
        targetType: 'exception',
        targetId: item.id,
        reason: decision.reason,
        summary: `${req.user.name} ${approve ? 'approved' : 'rejected'} ${item.name} (${item.issue}): ${decision.reason}`,
        details: decision,
      })

      return {
        decision,
        queueCount: db.queue.length,
        rosterRow: rosterRow || null,
        request: linkedRequest,
      }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: outcome.decision?.approve ? 'approved' : 'rejected',
        decision: outcome.decision,
        queueCount: outcome.queueCount,
        userId: outcome.decision?.userId,
        personId: outcome.decision?.personId,
        campusId: outcome.decision?.campusId,
      },
      { userId: outcome.decision?.userId, campusId: outcome.decision?.campusId },
    )
    res.json({ ok: true, ...outcome })
  }

  app.post(
    '/api/supervisor/exceptions/:id/decision',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleExceptionDecision,
  )
  app.post(
    '/api/supervisor/exceptions/:id/decide',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleExceptionDecision,
  )

  app.get(
    '/api/supervisor/interns/:id',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const { id } = req.params
      const db = loadDb()
      const intern = db.roster.find((p) => p.id === id || p.userId === id)
      if (!intern) return res.status(404).json({ error: 'Member not found' })

      const scopeErr = assertTargetCampusAccess(db, req, intern.campusId || intern.campus)
      if (scopeErr) return res.status(scopeErr.errorStatus).json({ error: scopeErr.error })

      const user = findUserForRosterRow(db, intern)
      const records = user
        ? [...(db.recordsByUser?.[user.id] || [])].sort((a, b) => (a.date < b.date ? -1 : 1))
        : []
      const scheduleVersions = user ? db.scheduleVersionsByUser?.[user.id] || [] : []
      const requests = (db.requests || []).filter(
        (r) => r.personId === intern.id || (user && r.userId === user.id),
      )
      const queueItem =
        (db.queue || []).find((q) => q.personId === intern.id || (user && q.userId === user.id)) ||
        null
      const decisions = (db.decisions || []).filter(
        (d) => d.personId === intern.id || (user && d.userId === user.id),
      )

      const monthPrefix = isoDate(new Date()).slice(0, 7)
      const cfg = getEffectiveConfig(db, intern.campusId)
      const monthMins = records
        .filter((r) => r.date.startsWith(monthPrefix))
        .reduce((acc, r) => acc + durationMinutes(r.in, r.out, Boolean(cfg.crossMidnight)), 0)
      const hoursThisMonth = `${Math.floor(monthMins / 60)} h ${pad2(monthMins % 60)} m`

      res.json({
        intern,
        user: sanitizeUser(user),
        records,
        scheduleVersions,
        requests,
        queueItem,
        decisions,
        hoursThisMonth,
      })
    },
  )

  app.post(
    '/api/supervisor/interns/:id/manual-entry',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const body = req.body || {}
      const now = new Date()
      const todayISO = isoDate(now)
      const date = body.date ? String(body.date).trim() : todayISO
      const inTime = body.inTime ?? body.in ?? null
      const outTime = body.outTime ?? body.out ?? null
      const rawStatus = body.status || 'present'
      const status = rawStatus === 'half_day' ? 'half-day' : rawStatus
      const reason = body.reason ? String(body.reason).trim() : ''
      const note = body.note ? String(body.note).trim() : ''

      if (!['present', 'late', 'absent', 'excused', 'half-day'].includes(status)) {
        return res.status(400).json({ error: 'Status must be present, late, half-day, absent, or excused' })
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ error: 'Date must be YYYY-MM-DD' })
      }
      if (!reason) {
        return res.status(400).json({ error: 'Reason is required for manual attendance entries.' })
      }

      const outcome = await withDb((db) => {
        const intern = db.roster.find((p) => p.id === id || p.userId === id)
        if (!intern) return { errorStatus: 404, error: 'Member not found' }

        const scopeErr = assertTargetCampusAccess(db, req, intern.campusId || intern.campus)
        if (scopeErr) return scopeErr

        const user = findUserForRosterRow(db, intern)
        const sodErr = assertSeparationOfDuties(req, user?.id, intern.id, 'manual attendance entry')
        if (sodErr) return sodErr

        const cfg = getEffectiveConfig(db, intern.campusId)
        const maxDays = Number(cfg.correctionWindowDays ?? 7)
        const ageDays = daysBetweenISO(date, todayISO)
        if (ageDays > maxDays && !isProgrammeAdminRole(req.user.role)) {
          return {
            errorStatus: 403,
            error: `Only a Programme Admin can manually edit attendance older than ${maxDays} days.`,
          }
        }

        const campus = body.campus || intern.campus || null
        const record = {
          date,
          in: status === 'absent' || status === 'excused' ? null : inTime,
          out: status === 'absent' || status === 'excused' ? null : outTime,
          status,
          halfDay: status === 'half-day',
          campus,
          method: status === 'excused' ? 'Approved leave' : 'Manual',
          reason,
          note: note || undefined,
          enteredBy: req.user.email,
          enteredById: req.user.id,
          enteredAt: now.toISOString(),
        }

        if (user) {
          if (!db.recordsByUser) db.recordsByUser = {}
          if (!Array.isArray(db.recordsByUser[user.id])) db.recordsByUser[user.id] = []
          const recs = db.recordsByUser[user.id]
          const idx = recs.findIndex((r) => r.date === date)
          if (idx >= 0) recs[idx] = record
          else {
            recs.push(record)
            recs.sort((a, b) => (a.date < b.date ? -1 : 1))
          }
        }

        if (!Array.isArray(db.checkEvents)) db.checkEvents = []
        db.checkEvents.push({
          id: `ce-${crypto.randomBytes(6).toString('hex')}`,
          userId: user?.id || intern.userId,
          personId: intern.id,
          date,
          mode: 'manual',
          method: record.method,
          site: intern.campusId,
          campus,
          snapshot_name: intern.name,
          snapshot_campus: intern.campus,
          snapshot_phone: user?.phone || intern.phone || null,
          serverTime: now.toISOString(),
          atTime: record.in || record.out || timeStr(now.getHours(), now.getMinutes()),
          reason,
          enteredBy: req.user.email,
          riskScore: 0,
          flags: [],
          outcome: status,
        })

        if (date === todayISO) {
          intern.status = status
          intern.in = record.in
          intern.out = record.out
          intern.method = 'Manual'
          intern.flag = ''
          intern.held = false

          if (user) {
            const todayState = ensureUserToday(db, user, todayISO)
            todayState.in = record.in
            todayState.out = record.out
            todayState.late = status === 'late'
            todayState.halfDay = status === 'half-day'
            todayState.status = record.out ? 'out' : record.in ? 'in' : 'none'
            todayState.method = 'Manual'
          }
        }

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: intern.campusId,
          action: 'supervisor.manual_entry',
          category: 'Attendance',
          targetType: 'intern',
          targetId: intern.id,
          reason,
          summary: `${req.user.name} entered manual attendance for ${intern.name} on ${date} (${status}): ${reason}`,
          details: record,
        })

        return { record, intern }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      broadcastEvent(
        'attendance.scan',
        {
          outcome: 'manual',
          mode: 'manual',
          userId: outcome.intern?.userId || null,
          personId: outcome.intern?.id || null,
          name: outcome.intern?.name || null,
          campus: outcome.intern?.campus || null,
          campusId: outcome.intern?.campusId || null,
          status: outcome.record?.status || null,
          at: outcome.record?.in || outcome.record?.out || null,
        },
        { userId: outcome.intern?.userId, campusId: outcome.intern?.campusId },
      )
      res.json({ ok: true, ...outcome })
    },
  )

  app.post(
    '/api/supervisor/interns/:id/schedule-override',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const { id } = req.params
      const { days, reason, effectiveFrom = null } = req.body || {}
      if (!Array.isArray(days)) {
        return res.status(400).json({ error: 'days must be an array of weekday names' })
      }
      if (days.includes('Sun')) {
        return res.status(400).json({ error: 'Sunday is closed and cannot be selected.' })
      }
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'Reason is required for schedule override.' })
      }

      const cleaned = [...new Set(days.filter((d) => VALID_SCHEDULE_DAYS.includes(d)))].sort(
        (a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b),
      )
      if (cleaned.length !== days.length || cleaned.length === 0) {
        return res.status(400).json({ error: 'Invalid weekday in schedule. Allowed: Mon–Sat.' })
      }

      const now = new Date()
      const outcome = await withDb((db) => {
        const intern = db.roster.find((p) => p.id === id || p.userId === id)
        if (!intern) return { errorStatus: 404, error: 'Member not found' }

        const scopeErr = assertTargetCampusAccess(db, req, intern.campusId || intern.campus)
        if (scopeErr) return scopeErr

        const user = findUserForRosterRow(db, intern)
        const sodErr = assertSeparationOfDuties(req, user?.id, intern.id, 'schedule override')
        if (sodErr) return sodErr

        const cfg = getEffectiveConfig(db, intern.campusId)
        if (cleaned.length < Number(cfg.minCommittedDays ?? 2)) {
          return {
            errorStatus: 400,
            error: `Schedule must include at least ${cfg.minCommittedDays ?? 2} committed days.`,
          }
        }

        const cleanReason = String(reason).trim()
        const targetUserId = user?.id || intern.userId
        if (!db.scheduleVersionsByUser) db.scheduleVersionsByUser = {}
        const versions = db.scheduleVersionsByUser[targetUserId] || []
        versions.forEach((v) => {
          if (v.status === 'Active' || v.status === 'Current' || v.status === 'Selected') {
            v.status = 'Superseded'
          }
        })

        const overrideVersion = {
          id: `sv-${crypto.randomBytes(4).toString('hex')}`,
          days: cleaned,
          effectiveFrom: effectiveFrom || isoDate(now),
          label: formatDayMonthYear(now),
          status: 'Overridden',
          reason: cleanReason,
          overriddenBy: req.user.email,
          overriddenById: req.user.id,
          createdAt: now.toISOString(),
          createdBy: req.user.email,
        }
        db.scheduleVersionsByUser[targetUserId] = [overrideVersion, ...versions]

        if (user) {
          user.days = cleaned
          user.onboarded = true
          user.pendingSchedule = null
        }
        intern.days = cleaned
        db.queue = (db.queue || []).filter(
          (q) =>
            !(
              (q.userId === targetUserId || q.personId === intern.id) &&
              q.category === 'Schedule proposal'
            ),
        )

        if (user) {
          addNotification(db, {
            userId: user.id,
            campusId: user.campusId,
            type: 'schedule_override',
            title: 'Weekly schedule updated by supervisor',
            body: `${req.user.name} set your schedule to ${cleaned.join(', ')}: ${cleanReason}`,
            message: `${req.user.name} set your schedule to ${cleaned.join(', ')}: ${cleanReason}`,
            to: '/schedule',
          })
        }

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: intern.campusId,
          action: 'schedule.overridden',
          category: 'Schedule',
          targetType: 'intern',
          targetId: intern.id,
          reason: cleanReason,
          summary: `${req.user.name} overrode schedule for ${intern.name} to ${cleaned.join(', ')}: ${cleanReason}`,
          details: { days: cleaned, reason: cleanReason, versionId: overrideVersion.id },
        })

        return {
          user: user ? sanitizeUser(user) : null,
          intern,
          days: cleaned,
          scheduleVersions: db.scheduleVersionsByUser[targetUserId],
        }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      broadcastEvent(
        'attendance.scan',
        {
          outcome: 'manual',
          mode: 'manual',
          userId: outcome.intern?.userId || null,
          personId: outcome.intern?.id || null,
          name: outcome.intern?.name || null,
          campus: outcome.intern?.campus || null,
          campusId: outcome.intern?.campusId || null,
          status: outcome.record?.status || null,
          at: outcome.record?.in || outcome.record?.out || null,
        },
        { userId: outcome.intern?.userId, campusId: outcome.intern?.campusId },
      )
      res.json({ ok: true, ...outcome })
    },
  )

  app.get(
    '/api/supervisor/displays',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    async (req, res) => {
      const outcome = await withDb((db) => {
        checkKioskSilence(db)
        const scope = resolveScopedCampus(db, req, req.query.site || req.query.campus || null)
        if (scope.error) return scope

        const now = new Date()
        const nowMs = now.getTime()
        const dynamicCampuses = buildDynamicCampuses(db, now)
        const targetCampuses = scope.campusSlug
          ? dynamicCampuses.filter((c) => c.slug === scope.campusSlug)
          : dynamicCampuses

        const displays = targetCampuses.map((c) => {
          const d = db.displays?.[c.slug] || {
            site: c.slug,
            siteName: c.name,
            entrance: c.entrance,
            status: 'online',
            lastHeartbeatAt: now.toISOString(),
            lastRotationAt: now.toISOString(),
            rotationNonce: 0,
            uptimePct: 99.5,
            missedChecks: 0,
          }
          const tokenPreview = c.online
            ? buildKioskToken(db, c.slug, { nowMs })?.backupCode || null
            : null

          return {
            ...d,
            name: c.name,
            online: c.online,
            lastRotation: c.lastRotation,
            uptime: `${d.uptimePct ?? 99.5}%`,
            token: tokenPreview,
            expected: c.expected,
            present: c.present,
            late: c.late,
            absent: c.absent,
            unaccounted: c.unaccounted,
            secondsSinceRotation: c.secondsSinceHeartbeat,
            secondsSinceHeartbeat: c.secondsSinceHeartbeat,
            minutesSilent: c.minutesSilent,
            silenceAlert: c.silenceAlert,
            sessionState: c.sessionState,
          }
        })

        return { displays }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 403).json({ error: outcome.error })
      res.json(outcome)
    },
  )

  app.post(
    '/api/supervisor/displays/:site/rotate',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    async (req, res) => {
      const { site } = req.params
      const host = req.get('host') || 'attendance.ias.example'

      const outcome = await withDb((db) => {
        const campus = resolveCampus(db, site)
        if (!campus) return { errorStatus: 404, error: `Unknown display site: ${site}` }

        const scopeErr = assertTargetCampusAccess(db, req, campus.slug)
        if (scopeErr) return scopeErr

        if (!db.displays) db.displays = {}
        const nowISO = new Date().toISOString()
        const display = db.displays[campus.slug] || {
          site: campus.slug,
          siteName: campus.name,
          entrance: campus.entrance,
          status: 'online',
          rotationNonce: 0,
          uptimePct: 99.9,
          missedChecks: 0,
        }

        display.rotationNonce = Number(display.rotationNonce || 0) + 1
        display.lastRotationAt = nowISO
        display.lastHeartbeatAt = nowISO
        display.status = 'online'
        display.silenceAlert = false
        display.missedChecks = 0
        db.displays[campus.slug] = display
        campus.display = 'online'

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: campus.slug,
          action: 'display.force_rotated',
          category: 'Display',
          targetType: 'display',
          targetId: campus.slug,
          summary: `${req.user.name} force-rotated QR display token for ${campus.name} (nonce ${display.rotationNonce})`,
          details: { site: campus.slug, nonce: display.rotationNonce },
        })

        return { display, tokenData: buildKioskToken(db, campus.slug, { host, forceNew: true }) }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 404).json({ error: outcome.error })
      res.json({ ok: true, display: outcome.display, ...outcome.tokenData })
    },
  )

  /* ---------------- Supervisor Digest ---------------- */

  app.get(
    '/api/supervisor/digest',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || req.query.site || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const dateISO =
        req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date))
          ? String(req.query.date)
          : isoDate(new Date())
      const digest = buildDailyDigest(db, { campusSlug: scope.campusSlug, dateISO })
      res.json({ ok: true, digest, ...digest })
    },
  )

  const handleSendDigest = async (req, res) => {
    const now = new Date()
    const dateISO =
      req.body?.date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date))
        ? String(req.body.date)
        : isoDate(now)

    const outcome = await withDb((db) => {
      const scope = resolveScopedCampus(db, req, req.body?.campus || req.body?.site || null)
      if (scope.error) return scope

      const digest = buildDailyDigest(db, { campusSlug: scope.campusSlug, dateISO, now })
      const notification = addNotification(db, {
        targetRoles: ['supervisor', 'campus_admin', 'programme_admin'],
        campusId: scope.campusSlug,
        type: 'daily_digest',
        title: `${digest.scheduledTime} Daily Digest · ${digest.campus} (${dateISO})`,
        body: `Expected ${digest.expected} · Present ${digest.present} · Late ${digest.late} · Missing check-out ${digest.missingCheckout} · Absent ${digest.absent}`,
        message: `Expected ${digest.expected} · Present ${digest.present} · Late ${digest.late} · Missing check-out ${digest.missingCheckout} · Absent ${digest.absent}`,
        to: '/supervisor/reports',
        meta: digest,
      })

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: scope.campusSlug,
        action: 'digest.sent',
        category: 'Notification',
        targetType: 'digest',
        targetId: `${scope.campusSlug || 'all'}:${dateISO}`,
        summary: `${req.user.name} generated ${digest.scheduledTime} daily digest for ${digest.campus}`,
        details: digest,
      })

      return { digest, notification }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 403).json({ error: outcome.error })
    res.json({ ok: true, ...outcome })
  }

  app.post(
    '/api/supervisor/digest/send',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleSendDigest,
  )
  app.post(
    '/api/supervisor/digest',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleSendDigest,
  )
  app.post(
    '/api/notifications/digest',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleSendDigest,
  )

  /* ---------------- Reports & Watermarked CSV / PDF Exports ---------------- */

  app.get(
    '/api/supervisor/reports',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const report = buildSupervisorSummaryReport(db, {
        ...req.query,
        campus: scope.campusSlug || req.query.campus || 'All project locations',
      })
      res.json(report)
    },
  )

  const handleDailyRosterReport = (req, res) => {
    const db = loadDb()
    const scope = resolveScopedCampus(db, req, req.query.campus || null)
    if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })
    res.json(
      buildDailyRosterReport(db, {
        ...req.query,
        campus: scope.campusSlug || req.query.campus || 'All project locations',
      }),
    )
  }

  const handleWeeklyComplianceReport = (req, res) => {
    const db = loadDb()
    const scope = resolveScopedCampus(db, req, req.query.campus || null)
    if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })
    res.json(
      buildWeeklyComplianceReport(db, {
        ...req.query,
        campus: scope.campusSlug || req.query.campus || 'All project locations',
      }),
    )
  }

  const handleMonthlySummaryReport = (req, res) => {
    const db = loadDb()
    const scope = resolveScopedCampus(db, req, req.query.campus || null)
    if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })
    res.json(
      buildMonthlySummaryReport(db, {
        ...req.query,
        campus: scope.campusSlug || req.query.campus || 'All project locations',
      }),
    )
  }

  app.get(
    '/api/reports/daily-roster',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleDailyRosterReport,
  )
  app.get(
    '/api/supervisor/reports/daily',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleDailyRosterReport,
  )

  app.get(
    '/api/reports/weekly-compliance',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleWeeklyComplianceReport,
  )
  app.get(
    '/api/supervisor/reports/weekly',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleWeeklyComplianceReport,
  )

  app.get(
    '/api/reports/monthly-summary',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleMonthlySummaryReport,
  )
  app.get(
    '/api/supervisor/reports/monthly',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleMonthlySummaryReport,
  )

  const handleReportExport = async (req, res) => {
    const type = String(req.query.type || 'daily').toLowerCase()
    const format = String(req.query.format || 'csv').toLowerCase()

    if (!['daily', 'weekly', 'monthly', 'detail', 'exceptions', 'audit'].includes(type)) {
      return res.status(400).json({ error: `Unsupported report export type: ${type}` })
    }
    if (!['csv', 'pdf'].includes(format)) {
      return res.status(400).json({ error: `Unsupported export format: ${format}. Use csv or pdf.` })
    }
    if (type === 'audit' && normalizeRole(req.user.role) === 'supervisor') {
      return res.status(403).json({ error: 'Audit trail export requires admin or auditor role.' })
    }

    const dbCheck = loadDb()
    const scope = resolveScopedCampus(dbCheck, req, req.query.campus || null)
    if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

    const filters = {
      ...req.query,
      campus: scope.campusSlug || req.query.campus || 'All project locations',
    }

    const exported = await exportReport({
      db: dbCheck,
      type,
      format,
      filters,
      requester: req.user,
    })

    // Note: intentionally using GET export side-effect audit log even for auditor exports to preserve tamper-evident audit trail
    await withDb((db) => {
      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: scope.campusSlug,
        action: 'report.exported',
        category: 'Report',
        targetType: 'report',
        targetId: type,
        summary: `${req.user.name} exported ${type} report as ${format.toUpperCase()} (${exported.rowCount} rows)`,
        details: {
          type,
          format,
          rowCount: exported.rowCount,
          filters,
          watermark: exported.watermark,
        },
      })
    })

    res.setHeader('Content-Type', exported.contentType)
    res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`)
    res.setHeader('X-Export-Watermark', exported.watermark)
    res.send(exported.body)
  }

  app.get(
    '/api/reports/export',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleReportExport,
  )
  app.get(
    '/api/supervisor/reports/export',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin', 'auditor'),
    handleReportExport,
  )

  /* ---------------- Admin & Auditor Governance Routes ---------------- */

  app.get(
    '/api/admin/overview',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const now = new Date()
      const allDynamicCampuses = buildDynamicCampuses(db, now)
      const campuses = scope.campusSlug
        ? allDynamicCampuses.filter((c) => c.slug === scope.campusSlug)
        : allDynamicCampuses

      const users = db.users
        .filter((u) => !scope.campusSlug || u.campusId === scope.campusSlug)
        .map(sanitizeUser)
      const onlineDisplays = campuses.filter((c) => c.online).length
      const auditLogs = [...(db.auditLogs || [])]
        .filter((l) => !scope.campusSlug || !l.campusId || l.campusId === scope.campusSlug)
        .reverse()
      const metrics = buildAdminMetrics(db, scope.campusSlug, now)

      res.json({
        campuses,
        users,
        metrics,
        totals: {
          users: users.length,
          activeUsers: users.filter((u) => u.status === 'active').length,
          internees: users.filter((u) => u.role === 'internee').length,
          supervisors: users.filter((u) => u.role === 'supervisor').length,
          campusAdmins: users.filter((u) => u.role === 'campus_admin').length,
          programmeAdmins: users.filter((u) => isProgrammeAdminRole(u.role)).length,
          admins: users.filter((u) => ['campus_admin', 'programme_admin', 'super_admin'].includes(normalizeRole(u.role))).length,
          auditors: users.filter((u) => u.role === 'auditor').length,
          campuses: campuses.length,
          onlineDisplays,
          pendingExceptions: (db.queue || []).filter(
            (q) => !scope.campusSlug || q.campusId === scope.campusSlug,
          ).length,
          totalDecisions: db.decisions.length,
          totalAuditLogs: auditLogs.length,
          openFlags: (db.flags || []).filter(
            (f) =>
              (!scope.campusSlug || f.campusId === scope.campusSlug) &&
              (f.status === 'open' || f.status === 'escalated'),
          ).length,
        },
        auditLogs: auditLogs.slice(0, 200),
        recentAuditLogs: auditLogs.slice(0, 20),
      })
    },
  )

  app.get(
    '/api/admin/metrics',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })
      const metrics = buildAdminMetrics(db, scope.campusSlug)
      res.json({ metrics, ...metrics })
    },
  )

  app.get(
    '/api/admin/settings',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (_req, res) => {
      const db = loadDb()
      const settings = getEffectiveConfig(db)
      res.json({ settings, ...settings })
    },
  )

  const handleUpdateSettings = async (req, res) => {
    const body = req.body || {}
    const { reason, ...patch } = body
    const toBool = (val) =>
      typeof val === 'string' ? val.trim().toLowerCase() === 'true' : Boolean(val)

    if (patch.selfRegistrationEnabled !== undefined) {
      const currentCfg = getEffectiveConfig(loadDb())
      const nextSelfReg = toBool(patch.selfRegistrationEnabled)
      if (
        nextSelfReg !== Boolean(currentCfg.selfRegistrationEnabled) &&
        !isSuperAdminRole(req.user.role)
      ) {
        return res.status(403).json({
          error: 'Only a Super Admin can enable or disable self-registration.',
        })
      }
    }

    if (!reason || !String(reason).trim()) {
      return res.status(400).json({ error: 'Reason is required when changing system settings.' })
    }

    const hhmmKeys = ['windowOpen', 'lateAfter', 'windowClose', 'checkoutOpen', 'sessionClose', 'dailyDigestTime']
    for (const k of hhmmKeys) {
      if (patch[k] !== undefined && !/^\d{2}:\d{2}$/.test(String(patch[k]))) {
        return res.status(400).json({ error: `${k} must be in HH:MM format` })
      }
    }
    const intKeys = [
      'halfDayMinutes',
      'requiredHours',
      'geofenceRadiusMeters',
      'tokenLifetimeSec',
      'graceSeconds',
      'minCommittedDays',
      'correctionWindowDays',
      'kioskSilenceAlertMinutes',
      'attendanceRetentionDays',
      'evidenceRetentionDays',
    ]
    for (const k of intKeys) {
      if (patch[k] !== undefined && (!Number.isFinite(Number(patch[k])) || Number(patch[k]) < 0)) {
        return res.status(400).json({ error: `${k} must be a non-negative number` })
      }
    }
    if (patch.requiredHours !== undefined && Number(patch.requiredHours) < 1) {
      return res.status(400).json({ error: 'requiredHours must be at least 1' })
    }
    if (patch.geofenceRadiusMeters !== undefined && Number(patch.geofenceRadiusMeters) < 10) {
      return res.status(400).json({ error: 'geofenceRadiusMeters must be at least 10' })
    }

    const outcome = await withDb((db) => {
      const beforeState = structuredClone(db.systemConfig || DEFAULT_SYSTEM_CONFIG)
      if (
        patch.selfRegistrationEnabled !== undefined &&
        toBool(patch.selfRegistrationEnabled) !== Boolean(beforeState.selfRegistrationEnabled) &&
        !isSuperAdminRole(req.user.role)
      ) {
        return {
          errorStatus: 403,
          error: 'Only a Super Admin can enable or disable self-registration.',
        }
      }
      const next = { ...beforeState }

      for (const key of Object.keys(DEFAULT_SYSTEM_CONFIG)) {
        if (patch[key] !== undefined) {
          if (intKeys.includes(key)) next[key] = Number(patch[key])
          else if (
            key === 'middayPingEnabled' ||
            key === 'crossMidnight' ||
            key === 'geofenceEnabled' ||
            key === 'selfRegistrationEnabled'
          ) {
            next[key] = toBool(patch[key])
          } else if (key === 'campusOverrides' && typeof patch[key] === 'object' && patch[key] !== null) {
            next.campusOverrides = patch[key]
          } else {
            next[key] = patch[key]
          }
        }
      }
      db.systemConfig = next

      // Sync global geofence flags onto campuses when modified via global settings
      if (patch.geofenceEnabled !== undefined || patch.geofenceRadiusMeters !== undefined) {
        for (const c of db.campuses || []) {
          c.geofence = normalizeGeofenceConfig(
            {
              ...(c.geofence || {}),
              ...(patch.geofenceEnabled !== undefined ? { enabled: Boolean(patch.geofenceEnabled) } : {}),
              ...(patch.geofenceRadiusMeters !== undefined
                ? { radiusMeters: Number(patch.geofenceRadiusMeters) }
                : {}),
            },
            c.slug,
          )
        }
      }

      // Optional campus geofence updates sent via settings endpoint
      if (patch.campusGeofences && typeof patch.campusGeofences === 'object') {
        for (const [campusRef, geoPatch] of Object.entries(patch.campusGeofences)) {
          const campus = resolveCampus(db, campusRef)
          if (campus && geoPatch && typeof geoPatch === 'object') {
            campus.geofence = normalizeGeofenceConfig(
              { ...(campus.geofence || {}), ...geoPatch },
              campus.slug,
            )
          }
        }
      }
      if (patch.geofence && typeof patch.geofence === 'object') {
        const targetRef =
          patch.geofence.campusId ||
          patch.geofence.campus ||
          patch.campusId ||
          req.user.campusId ||
          db.campuses[0]?.slug
        const campus = resolveCampus(db, targetRef)
        if (campus) {
          campus.geofence = normalizeGeofenceConfig(
            { ...(campus.geofence || {}), ...patch.geofence },
            campus.slug,
          )
        }
      }
      if (patch.campusOverrides && typeof patch.campusOverrides === 'object') {
        for (const [slug, ov] of Object.entries(patch.campusOverrides)) {
          if (ov?.geofence && typeof ov.geofence === 'object') {
            const campus = resolveCampus(db, slug)
            if (campus) {
              campus.geofence = normalizeGeofenceConfig(
                { ...(campus.geofence || {}), ...ov.geofence },
                campus.slug,
              )
            }
          }
        }
      }

      const auditEntry = appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'admin.settings_updated',
        category: 'Settings',
        targetType: 'system_config',
        targetId: 'global',
        reason: String(reason).trim(),
        beforeState,
        afterState: next,
        summary: `${req.user.name} updated system settings: ${String(reason).trim()}`,
        details: { reason: String(reason).trim(), beforeState, afterState: next },
      })

      return { settings: next, auditEntry }
    })

    if (outcome?.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
    res.json({ ok: true, settings: outcome.settings, auditEntry: outcome.auditEntry })
  }

  app.put('/api/admin/settings', requireAuth, requireRole('programme_admin', 'admin'), handleUpdateSettings)
  app.patch('/api/admin/settings', requireAuth, requireRole('programme_admin', 'admin'), handleUpdateSettings)

  /* ---------------- Campuses CRUD & Kiosk Credentials ---------------- */

  app.get(
    '/api/admin/campuses',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const all = buildDynamicCampuses(db)
      const campuses = scope.campusSlug ? all.filter((c) => c.slug === scope.campusSlug) : all
      res.json({ campuses })
    },
  )

  app.post('/api/admin/campuses', requireAuth, requireRole('programme_admin', 'admin'), async (req, res) => {
    const {
      name,
      slug = null,
      code = null,
      entrance = 'Main entrance',
      address = '',
      timezone = 'Africa/Kampala',
      minDaysPerWeek = 2,
      crossMidnight = false,
      geofence = null,
      status = 'active',
    } = req.body || {}

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Project location name is required' })
    }
    const cleanName = String(name).trim()
    const cleanSlug =
      (slug && String(slug).trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')) ||
      cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    if (!cleanSlug) {
      return res.status(400).json({ error: 'Project location slug could not be derived from name' })
    }

    const outcome = await withDb((db) => {
      if (db.campuses.some((c) => c.slug === cleanSlug || c.name.toLowerCase() === cleanName.toLowerCase())) {
        return { errorStatus: 409, error: 'A project location with that name or slug already exists.' }
      }
      const now = new Date()
      const todayISO = isoDate(now)
      const campus = {
        id: cleanSlug,
        slug: cleanSlug,
        code: (code && String(code).trim().toUpperCase()) || cleanSlug.slice(0, 3).toUpperCase(),
        name: cleanName,
        entrance: String(entrance || address || 'Main entrance').trim(),
        address: String(address || '').trim(),
        display: 'offline',
        timezone: String(timezone || 'Africa/Kampala'),
        minDaysPerWeek: Number(minDaysPerWeek) || 2,
        crossMidnight: Boolean(crossMidnight),
        geofence: normalizeGeofenceConfig(geofence, cleanSlug),
        status: ['active', 'inactive'].includes(status) ? status : 'active',
      }
      db.campuses.push(campus)

      if (!db.displays || typeof db.displays !== 'object') db.displays = {}
      const display = {
        site: cleanSlug,
        siteName: cleanName,
        entrance: campus.entrance,
        status: 'offline',
        lastHeartbeatAt: null,
        lastRotationAt: null,
        rotationNonce: 0,
        uptimePct: 100,
        missedChecks: 0,
      }
      db.displays[cleanSlug] = display

      const session = getOrCreateSession(db, cleanSlug, todayISO, now)

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: cleanSlug,
        action: 'campus.created',
        category: 'Campus',
        targetType: 'campus',
        targetId: cleanSlug,
        summary: `${req.user.name} created project location ${cleanName} (${cleanSlug})`,
        afterState: campus,
      })

      return { campus, display, session }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.status(201).json({ ok: true, campus: outcome.campus, display: outcome.display, session: outcome.session })
  })

  app.patch('/api/admin/campuses/:id', requireAuth, requireRole('programme_admin', 'admin'), async (req, res) => {
    const { id } = req.params
    const patch = req.body || {}

    const outcome = await withDb((db) => {
      const campus = resolveCampus(db, id)
      if (!campus) return { errorStatus: 404, error: 'Project location not found' }

      const beforeState = structuredClone(campus)
      const prevName = campus.name
      if (patch.name !== undefined && String(patch.name).trim()) campus.name = String(patch.name).trim()
      if (patch.code !== undefined && String(patch.code).trim()) campus.code = String(patch.code).trim().toUpperCase()
      if (patch.entrance !== undefined) campus.entrance = String(patch.entrance).trim()
      if (patch.address !== undefined) {
        campus.address = String(patch.address).trim()
        if (!patch.entrance && campus.address) campus.entrance = campus.address
      }
      if (patch.timezone !== undefined) campus.timezone = String(patch.timezone).trim()
      if (patch.minDaysPerWeek !== undefined) campus.minDaysPerWeek = Number(patch.minDaysPerWeek) || 2
      if (patch.crossMidnight !== undefined) campus.crossMidnight = Boolean(patch.crossMidnight)
      if (patch.geofence && typeof patch.geofence === 'object') {
        if (
          patch.geofence.lat !== undefined &&
          (!Number.isFinite(Number(patch.geofence.lat)) ||
            Number(patch.geofence.lat) < -90 ||
            Number(patch.geofence.lat) > 90)
        ) {
          return { errorStatus: 400, error: 'Geofence latitude must be between -90 and 90.' }
        }
        if (
          patch.geofence.lng !== undefined &&
          (!Number.isFinite(Number(patch.geofence.lng)) ||
            Number(patch.geofence.lng) < -180 ||
            Number(patch.geofence.lng) > 180)
        ) {
          return { errorStatus: 400, error: 'Geofence longitude must be between -180 and 180.' }
        }
        if (
          patch.geofence.radiusMeters !== undefined &&
          (!Number.isFinite(Number(patch.geofence.radiusMeters)) ||
            Number(patch.geofence.radiusMeters) < 10)
        ) {
          return { errorStatus: 400, error: 'Geofence radiusMeters must be at least 10 meters.' }
        }
        campus.geofence = normalizeGeofenceConfig(
          { ...(campus.geofence || {}), ...patch.geofence },
          campus.slug,
        )
      }
      if (patch.status !== undefined && ['active', 'inactive'].includes(patch.status)) {
        campus.status = patch.status
      }

      if (db.displays?.[campus.slug]) {
        db.displays[campus.slug].siteName = campus.name
        db.displays[campus.slug].entrance = campus.entrance
      }
      if (campus.name !== prevName) {
        db.users.forEach((u) => {
          if (u.campusId === campus.slug) u.campus = campus.name
        })
        db.roster.forEach((r) => {
          if (r.campusId === campus.slug) r.campus = campus.name
        })
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: campus.slug,
        action: 'campus.updated',
        category: 'Campus',
        targetType: 'campus',
        targetId: campus.slug,
        beforeState,
        afterState: campus,
        summary: `${req.user.name} updated project location ${campus.name}`,
      })

      return { campus }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.json({ ok: true, campus: outcome.campus })
  })

  const handleIssueKioskCredentials = async (req, res) => {
    const { id } = req.params
    const outcome = await withDb((db) => {
      const campus = resolveCampus(db, id)
      if (!campus) return { errorStatus: 404, error: 'Project location not found' }

      const scopeErr = assertTargetCampusAccess(db, req, campus.slug)
      if (scopeErr) return scopeErr

      const creds = issueKioskCredentials(db, campus.slug, req.user)
      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: campus.slug,
        action: 'kiosk.credentials_rotated',
        category: 'Kiosk',
        targetType: 'campus',
        targetId: campus.slug,
        summary: `${req.user.name} issued location-scoped kiosk key for ${campus.name} (${creds.prefix})`,
      })

      return creds
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    res.status(201).json({ ok: true, ...outcome })
  }

  app.post(
    '/api/admin/campuses/:id/kiosk-credentials',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    handleIssueKioskCredentials,
  )
  app.post(
    '/api/admin/campuses/:id/rotate-kiosk',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    handleIssueKioskCredentials,
  )

  /* ---------------- Cohorts CRUD & Bulk Onboarding ---------------- */

  app.get(
    '/api/admin/cohorts',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const cohorts = (db.cohorts || [])
        .filter((c) => !scope.campusSlug || c.campusId === scope.campusSlug)
        .map((c) => ({
          ...c,
          internCount: (db.users || []).filter(
            (u) => u.role === 'internee' && u.cohortId === c.id,
          ).length,
        }))
      res.json({ cohorts })
    },
  )

  app.post(
    '/api/admin/cohorts',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const {
        name,
        campus = null,
        campusId = null,
        programme = 'All Programmes',
        startDate = null,
        endDate = null,
        minCommittedDays = 2,
        status = 'active',
      } = req.body || {}

      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Project team name is required' })
      }

      const outcome = await withDb((db) => {
        const requestedCampus = campusId || campus || (isCampusScopedRole(req.user.role) ? req.user.campusId : db.campuses[0]?.slug)
        const scopeErr = assertTargetCampusAccess(db, req, requestedCampus)
        if (scopeErr) return scopeErr

        const campusObj = resolveCampus(db, requestedCampus) || db.campuses[0] || null
        if (!campusObj) {
          return { errorStatus: 400, error: 'Create at least one project location before creating a project team.' }
        }
        const cohort = {
          id: `cohort-${crypto.randomBytes(4).toString('hex')}`,
          name: String(name).trim(),
          campusId: campusObj.slug,
          campus: campusObj.name,
          programme: String(programme || 'All Programmes').trim(),
          startDate: startDate || isoDate(new Date()),
          endDate: endDate || null,
          minCommittedDays: Number(minCommittedDays) || 2,
          status: ['active', 'completed', 'archived'].includes(status) ? status : 'active',
          createdAt: new Date().toISOString(),
          createdBy: req.user.email,
        }
        if (!Array.isArray(db.cohorts)) db.cohorts = []
        db.cohorts.push(cohort)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: cohort.campusId,
          action: 'cohort.created',
          category: 'Cohort',
          targetType: 'cohort',
          targetId: cohort.id,
          summary: `${req.user.name} created project team ${cohort.name} (${cohort.campus})`,
          details: cohort,
        })
        return { cohort }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.status(201).json({ ok: true, cohort: outcome.cohort })
    },
  )

  app.patch(
    '/api/admin/cohorts/:id',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { id } = req.params
      const patch = req.body || {}

      const outcome = await withDb((db) => {
        const cohort = (db.cohorts || []).find((c) => c.id === id)
        if (!cohort) return { errorStatus: 404, error: 'Project team not found' }

        const scopeErr = assertTargetCampusAccess(db, req, cohort.campusId)
        if (scopeErr) return scopeErr

        if (patch.name !== undefined && String(patch.name).trim()) cohort.name = String(patch.name).trim()
        if (patch.programme !== undefined) cohort.programme = String(patch.programme).trim()
        if (patch.startDate !== undefined) cohort.startDate = patch.startDate
        if (patch.endDate !== undefined) cohort.endDate = patch.endDate
        if (patch.minCommittedDays !== undefined) cohort.minCommittedDays = Number(patch.minCommittedDays) || 2
        if (patch.status !== undefined && ['active', 'completed', 'archived'].includes(patch.status)) {
          cohort.status = patch.status
        }
        if (patch.campusId !== undefined || patch.campus !== undefined) {
          const campusObj = resolveCampus(db, patch.campusId || patch.campus)
          if (!campusObj) return { errorStatus: 400, error: 'Unknown project location' }
          const nextScopeErr = assertTargetCampusAccess(db, req, campusObj.slug)
          if (nextScopeErr) return nextScopeErr
          cohort.campusId = campusObj.slug
          cohort.campus = campusObj.name
        }

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: cohort.campusId,
          action: 'cohort.updated',
          category: 'Cohort',
          targetType: 'cohort',
          targetId: cohort.id,
          summary: `${req.user.name} updated project team ${cohort.name}`,
          details: cohort,
        })
        return { cohort }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.json({ ok: true, cohort: outcome.cohort })
    },
  )

  app.post(
    '/api/admin/cohorts/:id/import',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { id } = req.params
      const body = req.body || {}
      let rawRows = []

      if (Array.isArray(body.members)) rawRows = body.members
      else if (Array.isArray(body.internees)) rawRows = body.internees
      else if (Array.isArray(body.interns)) rawRows = body.interns
      else if (Array.isArray(body.rows)) rawRows = body.rows
      else if (typeof body.csv === 'string') rawRows = parseCsvRows(body.csv)
      else if (typeof body === 'string') rawRows = parseCsvRows(body)

      if (!Array.isArray(rawRows) || rawRows.length === 0) {
        return res.status(400).json({ error: 'Provide members/rows array or csv string.' })
      }

      const outcome = await withDb((db) => {
        const cohort = (db.cohorts || []).find((c) => c.id === id)
        if (!cohort) return { errorStatus: 404, error: 'Project team not found' }

        const scopeErr = assertTargetCampusAccess(db, req, cohort.campusId)
        if (scopeErr) return scopeErr

        const createdUsers = []
        const skipped = []
        const errors = []

        rawRows.forEach((row, idx) => {
          const email = normalizeEmail(row.email)
          const name = row.name ? String(row.name).trim() : ''
          if (!isValidEmail(email)) {
            errors.push({ row: idx + 1, email: row.email || '', error: 'Invalid email' })
            return
          }
          if (!name) {
            errors.push({ row: idx + 1, email, error: 'Missing name' })
            return
          }
          if (db.users.some((u) => normalizeEmail(u.email) === email)) {
            skipped.push({ row: idx + 1, email, reason: 'Already exists' })
            return
          }
          const rowCampus = row.campus || row.campusId || cohort.campusId
          const targetCampus = resolveCampus(db, rowCampus) || resolveCampus(db, cohort.campusId)
          if (isCampusScopedRole(req.user.role) && targetCampus?.slug !== req.user.campusId) {
            errors.push({ row: idx + 1, email, error: 'Project location outside your scope' })
            return
          }

          const hasSpecificTrack =
            cohort.programme && !['all programmes', 'all tracks'].includes(cohort.programme.toLowerCase())
          const { user } = provisionUser(db, {
            email,
            name,
            role: 'internee',
            campusName: targetCampus?.slug || null,
            programme: row.programme || (hasSpecificTrack ? cohort.programme : 'Data & Analytics'),
            phone: row.phone || null,
            studentRef: row.studentRef || null,
            cohortId: cohort.id,
            days: Array.isArray(row.days) ? row.days : null,
            startedAt: cohort.startDate,
            endedAt: cohort.endDate,
          })
          createdUsers.push(sanitizeUser(user))
        })

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: cohort.campusId,
          action: 'cohort.bulk_imported',
          category: 'Cohort',
          targetType: 'cohort',
          targetId: cohort.id,
          summary: `${req.user.name} bulk imported ${createdUsers.length} member(s) into ${cohort.name}`,
          details: { importedCount: createdUsers.length, skippedCount: skipped.length, errorCount: errors.length },
        })

        return {
          cohort,
          importedCount: createdUsers.length,
          created: createdUsers.length,
          skippedCount: skipped.length,
          errors,
          users: createdUsers,
        }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.status(201).json({ ok: true, ...outcome })
    },
  )

  /* ---------------- Holidays CRUD ---------------- */

  app.get(
    '/api/admin/holidays',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'supervisor', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const holidays = (db.holidays || []).filter(
        (h) => !scope.campusSlug || !h.campusId || h.campusId === 'all' || h.campusId === scope.campusSlug,
      )
      res.json({ holidays })
    },
  )

  app.post(
    '/api/admin/holidays',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { date, name, campus = null, campusId = null, type = 'public_holiday' } = req.body || {}
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
        return res.status(400).json({ error: 'Valid date (YYYY-MM-DD) is required' })
      }
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Holiday name is required' })
      }

      const outcome = await withDb((db) => {
        const rawCampus = campusId || campus || 'all'
        const isAll = ['all', 'all campuses', 'all project locations', 'all locations', 'all sites', ''].includes(String(rawCampus).toLowerCase())
        if (isAll && isCampusScopedRole(req.user.role)) {
          return { errorStatus: 403, error: 'Only Programme Admins can create all-location holidays.' }
        }
        let targetCampus = null
        if (!isAll) {
          targetCampus = resolveCampus(db, rawCampus)
          if (!targetCampus) return { errorStatus: 400, error: `Unknown project location: ${rawCampus}` }
          const scopeErr = assertTargetCampusAccess(db, req, targetCampus.slug)
          if (scopeErr) return scopeErr
        }

        const holiday = {
          id: `hol-${crypto.randomBytes(4).toString('hex')}`,
          date: String(date),
          name: String(name).trim(),
          campusId: targetCampus ? targetCampus.slug : 'all',
          campus: targetCampus ? targetCampus.name : 'All project locations',
          type: String(type || 'public_holiday'),
          createdAt: new Date().toISOString(),
          createdBy: req.user.email,
        }
        if (!Array.isArray(db.holidays)) db.holidays = []
        db.holidays.push(holiday)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: targetCampus?.slug || null,
          action: 'holiday.created',
          category: 'Holiday',
          targetType: 'holiday',
          targetId: holiday.id,
          summary: `${req.user.name} added holiday "${holiday.name}" on ${holiday.date} (${holiday.campus})`,
          details: holiday,
        })
        return { holiday }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.status(201).json({ ok: true, holiday: outcome.holiday })
    },
  )

  app.delete(
    '/api/admin/holidays/:id',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { id } = req.params
      const outcome = await withDb((db) => {
        const idx = (db.holidays || []).findIndex((h) => h.id === id)
        if (idx === -1) return { errorStatus: 404, error: 'Holiday not found' }

        const holiday = db.holidays[idx]
        if (isCampusScopedRole(req.user.role)) {
          if (!holiday.campusId || holiday.campusId === 'all' || holiday.campusId !== req.user.campusId) {
            return { errorStatus: 403, error: 'Cannot delete holidays outside your project location.' }
          }
        }
        db.holidays.splice(idx, 1)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: holiday.campusId === 'all' ? null : holiday.campusId,
          action: 'holiday.deleted',
          category: 'Holiday',
          targetType: 'holiday',
          targetId: holiday.id,
          summary: `${req.user.name} deleted holiday "${holiday.name}" (${holiday.date})`,
        })
        return { holiday }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.json({ ok: true, holiday: outcome.holiday })
    },
  )

  /* ---------------- Users CRUD ---------------- */

  app.get(
    '/api/admin/users',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const users = (db.users || [])
        .filter((u) => !scope.campusSlug || u.campusId === scope.campusSlug)
        .map(sanitizeUser)
      res.json({ users })
    },
  )

  app.post(
    '/api/admin/users',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const {
        name,
        email,
        role = 'internee',
        campus = null,
        campusId = null,
        programme = 'Data & Analytics',
        days,
        phone = null,
        studentRef = null,
        cohortId = null,
        startedAt = null,
        endedAt = null,
        password,
      } = req.body || {}

      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Name is required' })
      }
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Valid email is required' })
      }
      if (!VALID_ROLES.includes(role)) {
        return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` })
      }
      const parsedPassword = parseOptionalPassword(password)
      if (parsedPassword.error) {
        return res.status(400).json({ error: parsedPassword.error })
      }
      const normalizedRole = normalizeRole(role)
      if (isSuperAdminRole(req.user.role)) {
        if (normalizedRole !== 'programme_admin') {
          return res.status(403).json({
            error:
              normalizedRole === 'super_admin'
                ? 'Only 1 Super Admin is allowed in the system.'
                : 'Super Admin creates Programme Admins only. Programme Admins create Supervisors, Auditors, and Attendees.',
          })
        }
      } else {
        if (['super_admin', 'programme_admin', 'admin', 'campus_admin'].includes(normalizedRole)) {
          return res.status(403).json({
            error: 'Only a Super Admin can create or grant Admin roles.',
          })
        }
        if (!['supervisor', 'auditor', 'internee'].includes(normalizedRole)) {
          return res.status(403).json({
            error: 'Programme Admin can only create Supervisor, Auditor, and Attendee accounts.',
          })
        }
      }

      const normalized = normalizeEmail(email)
      const outcome = await withDb((db) => {
        if (db.users.some((u) => normalizeEmail(u.email) === normalized)) {
          return { errorStatus: 409, error: 'A user with that email already exists' }
        }
        if (role === 'super_admin') {
          const superAdminCount = db.users.filter((u) => u.role === 'super_admin').length
          if (superAdminCount >= 1) {
            return {
              errorStatus: 409,
              error: 'Only 1 Super Admin is allowed in the system.',
            }
          }
        }
        const requestedCampus =
          (campus && String(campus).trim()) || (campusId && String(campusId).trim()) || null
        const effectiveCampusRef =
          requestedCampus ||
          (isCampusScopedRole(req.user.role) ? req.user.campusId || req.user.campus : null)
        const scopeErr = assertTargetCampusAccess(db, req, effectiveCampusRef)
        if (scopeErr) return scopeErr

        const { user } = provisionUser(db, {
          email: normalized,
          name: String(name).trim(),
          role,
          campusName: effectiveCampusRef,
          programme,
          phone,
          studentRef,
          cohortId,
          days: Array.isArray(days) ? days.filter((d) => VALID_SCHEDULE_DAYS.includes(d)) : null,
          startedAt,
          endedAt,
        })
        if (parsedPassword.provided && parsedPassword.value) {
          user.passwordHash = hashPassword(parsedPassword.value)
        }

        if (user.role === 'internee') {
          if (!Array.isArray(db.roster)) db.roster = []
          if (!db.roster.some((r) => r.userId === user.id)) {
            user.rosterId = user.rosterId || `p-${user.id}`
            db.roster.push({
              id: user.rosterId,
              userId: user.id,
              name: user.name,
              email: user.email,
              phone: user.phone,
              studentRef: user.studentRef,
              cohortId: user.cohortId,
              programme: user.programme,
              campus: user.campus,
              campusId: user.campusId,
              initials: user.initials,
              status: 'absent',
              in: null,
              out: null,
              method: null,
              flag: '',
              held: false,
              days: Array.isArray(user.days) ? [...user.days] : ['Mon', 'Thu'],
              device: user.device,
              deviceApproved: user.deviceApproved,
              startedAt: user.startedAt,
              endedAt: user.endedAt,
            })
          }
          if (!db.recordsByUser) db.recordsByUser = {}
          if (!Array.isArray(db.recordsByUser[user.id])) db.recordsByUser[user.id] = []
        }

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: user.campusId,
          action: 'admin.user_created',
          category: 'User',
          targetType: 'user',
          targetId: user.id,
          summary: `${req.user.name} created ${role} account for ${user.name} (${user.email})`,
          details: {
            userId: user.id,
            role: user.role,
            campus: user.campus,
            hasPassword: Boolean(user.passwordHash),
          },
        })

        return { user: sanitizeUser(user) }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.status(201).json({ ok: true, user: outcome.user })
    },
  )

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { id } = req.params
      const {
        name,
        role,
        campus,
        programme,
        status,
        deviceApproved,
        deviceStatus,
        days,
        phone,
        studentRef,
        cohortId,
        password,
      } = req.body || {}

      if (role !== undefined && !VALID_ROLES.includes(role)) {
        return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` })
      }
      if (status !== undefined && !['active', 'disabled', 'suspended'].includes(status)) {
        return res.status(400).json({ error: "Status must be 'active', 'disabled', or 'suspended'" })
      }
      const parsedPassword = parseOptionalPassword(password)
      if (parsedPassword.error) {
        return res.status(400).json({ error: parsedPassword.error })
      }

      const outcome = await withDb((db) => {
        const user = db.users.find((u) => u.id === id || u.rosterId === id)
        if (!user) return { errorStatus: 404, error: 'User not found' }

        const scopeErr = assertTargetCampusAccess(db, req, user.campusId)
        if (scopeErr) return scopeErr

        const targetNormRole = normalizeRole(user.role)
        const nextNormRole = role !== undefined ? normalizeRole(role) : targetNormRole

        if (isSuperAdminRole(req.user.role)) {
          const isManagedBySuper = ['programme_admin', 'super_admin'].includes(targetNormRole)
          const nextAllowedForSuper =
            targetNormRole === 'super_admin'
              ? nextNormRole === 'super_admin'
              : nextNormRole === 'programme_admin'
          if (!isManagedBySuper || !nextAllowedForSuper) {
            return {
              errorStatus: 403,
              error:
                nextNormRole === 'super_admin' && targetNormRole !== 'super_admin'
                  ? 'Only 1 Super Admin is allowed in the system.'
                  : 'Super Admin creates and manages Programme Admins only. Programme Admins manage Supervisors, Auditors, and Attendees.',
            }
          }
        } else {
          const isProtectedTarget = ['super_admin', 'programme_admin', 'campus_admin'].includes(targetNormRole)
          const isProtectedNext = ['super_admin', 'programme_admin', 'campus_admin'].includes(nextNormRole)
          if (isProtectedTarget || isProtectedNext) {
            return {
              errorStatus: 403,
              error: 'Programme Admin has authority only over Supervisors, Auditors, and Attendees.',
            }
          }
          if (!['supervisor', 'auditor', 'internee'].includes(nextNormRole)) {
            return {
              errorStatus: 403,
              error: 'Programme Admin can only assign Supervisor, Auditor, or Attendee roles.',
            }
          }
        }

        if (
          role !== undefined &&
          role === 'super_admin' &&
          user.role !== 'super_admin'
        ) {
          const superAdminCount = db.users.filter(
            (u) => u.role === 'super_admin' && u.id !== user.id,
          ).length
          if (superAdminCount >= 1) {
            return {
              errorStatus: 409,
              error: 'Only 1 Super Admin is allowed in the system.',
            }
          }
        }

        if (name !== undefined && String(name).trim()) {
          user.name = String(name).trim()
          user.firstName = user.name.split(/\s+/)[0] || user.name
          user.initials = initialsOf(user.name)
        }
        if (role !== undefined) user.role = role
        if (programme !== undefined) user.programme = String(programme).trim()
        if (status !== undefined) user.status = status
        if (phone !== undefined) user.phone = phone ? String(phone).trim() : null
        if (studentRef !== undefined) user.studentRef = studentRef ? String(studentRef).trim() : null
        if (cohortId !== undefined) user.cohortId = cohortId || null

        const resolvedApproved =
          typeof deviceApproved === 'boolean'
            ? deviceApproved
            : deviceStatus === 'approved' || deviceStatus === 'active'
              ? true
              : deviceStatus === 'revoked' || deviceStatus === 'pending'
                ? false
                : undefined

        if (typeof resolvedApproved === 'boolean') {
          user.deviceApproved = resolvedApproved
          if (resolvedApproved) {
            user.deviceApprovedAt = isoDate(new Date())
            user.deviceRemovalRequested = false
          }
        }
        if (campus !== undefined) {
          const cleanCampus = campus == null ? '' : String(campus).trim()
          if (!cleanCampus) {
            if (isCampusScopedRole(req.user.role) && db.campuses.length > 0) {
              return { errorStatus: 403, error: 'Cannot remove project location assignment.' }
            }
            user.campus = null
            user.campusId = null
          } else {
            const campusObj = resolveCampus(db, cleanCampus)
            if (!campusObj) return { errorStatus: 400, error: `Unknown project location: ${campus}` }
            const nextScopeErr = assertTargetCampusAccess(db, req, campusObj.slug)
            if (nextScopeErr) return nextScopeErr
            user.campus = campusObj.name
            user.campusId = campusObj.slug
          }
        }
        if (Array.isArray(days) && days.length >= 2 && !days.includes('Sun')) {
          const cleaned = days.filter((d) => VALID_SCHEDULE_DAYS.includes(d))
          if (cleaned.length >= 2) user.days = cleaned
        }
        if (parsedPassword.provided && parsedPassword.value) {
          user.passwordHash = hashPassword(parsedPassword.value)
          user.passwordUpdatedAt = new Date().toISOString()
        }

        const rosterRow = findRosterRowForUser(db, user)
        if (rosterRow) {
          rosterRow.name = user.name
          rosterRow.initials = user.initials
          rosterRow.campus = user.campus
          rosterRow.campusId = user.campusId
          rosterRow.programme = user.programme
          rosterRow.phone = user.phone
          rosterRow.studentRef = user.studentRef
          rosterRow.cohortId = user.cohortId
          rosterRow.deviceApproved = user.deviceApproved
          rosterRow.days = user.days
          if (user.deviceApproved && rosterRow.flag === 'device') rosterRow.flag = ''
        }

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: user.campusId,
          action: 'admin.user_updated',
          category: 'User',
          targetType: 'user',
          targetId: user.id,
          summary: `${req.user.name} updated user ${user.email}`,
          details: {
            name,
            role,
            campus,
            programme,
            status,
            deviceApproved,
            passwordUpdated: Boolean(parsedPassword.provided && parsedPassword.value),
          },
        })

        return { user: sanitizeUser(user) }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      res.json({ ok: true, user: outcome.user })
    },
  )

  /* ---------------- Hash-Chained Audit Log ---------------- */

  app.get(
    '/api/admin/audit',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const from = req.query.from ? String(req.query.from).trim() : ''
      const to = req.query.to ? String(req.query.to).trim() : ''
      const roleFilter = req.query.role ? String(req.query.role).trim().toLowerCase() : ''
      const categoryFilter = req.query.category ? String(req.query.category).trim().toLowerCase() : ''
      const actionFilter = req.query.action ? String(req.query.action).trim().toLowerCase() : ''
      const actorFilter = req.query.actor ? String(req.query.actor).trim().toLowerCase() : ''
      const qFilter = req.query.q ? String(req.query.q).trim().toLowerCase() : ''
      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100))

      const integrity = verifyAuditLogIntegrity(db.auditLogs || [])
      let logs = [...(db.auditLogs || [])].reverse()

      if (scope.campusSlug) {
        logs = logs.filter((l) => !l.campusId || l.campusId === scope.campusSlug)
      }
      if (from) logs = logs.filter((l) => (l.at || '').slice(0, 10) >= from)
      if (to) logs = logs.filter((l) => (l.at || '').slice(0, 10) <= to)
      if (roleFilter && roleFilter !== 'all') {
        logs = logs.filter((l) => normalizeRole(l.actorRole || '').toLowerCase() === normalizeRole(roleFilter))
      }
      if (categoryFilter && categoryFilter !== 'all') {
        logs = logs.filter(
          (l) =>
            (l.category || '').toLowerCase().includes(categoryFilter) ||
            (l.type || '').toLowerCase().includes(categoryFilter) ||
            (l.action || '').toLowerCase().includes(categoryFilter),
        )
      }
      if (actionFilter) logs = logs.filter((l) => (l.action || '').toLowerCase().includes(actionFilter))
      if (actorFilter) logs = logs.filter((l) => (l.actorEmail || '').toLowerCase().includes(actorFilter))
      if (qFilter) {
        logs = logs.filter((l) =>
          `${l.summary || ''} ${l.actor || ''} ${l.actorEmail || ''} ${l.action || ''} ${l.target || ''} ${l.reason || ''}`
            .toLowerCase()
            .includes(qFilter),
        )
      }

      res.json({
        integrityValid: integrity.valid,
        integrity,
        auditLogs: logs.slice(0, limit),
        total: logs.length,
      })
    },
  )

  /* ---------------- Flags Escalation & Resolution ---------------- */

  app.get(
    '/api/admin/flags',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin', 'auditor'),
    (req, res) => {
      const db = loadDb()
      const scope = resolveScopedCampus(db, req, req.query.campus || null)
      if (scope.error) return res.status(scope.errorStatus).json({ error: scope.error })

      const statusFilter = req.query.status ? String(req.query.status).trim().toLowerCase() : ''
      const severityFilter = req.query.severity ? String(req.query.severity).trim().toLowerCase() : ''

      let flags = (db.flags || []).filter((f) => !scope.campusSlug || f.campusId === scope.campusSlug)
      const counts = {
        total: flags.length,
        open: flags.filter((f) => f.status === 'open').length,
        escalated: flags.filter((f) => f.status === 'escalated').length,
        confirmed: flags.filter((f) => f.status === 'confirmed').length,
        dismissed: flags.filter((f) => f.status === 'dismissed').length,
      }

      if (statusFilter && statusFilter !== 'all') {
        flags = flags.filter((f) => f.status === statusFilter)
      }
      if (severityFilter && severityFilter !== 'all') {
        flags = flags.filter((f) => f.severity === severityFilter)
      }

      res.json({ flags, counts })
    },
  )

  const handleEscalateFlag = async (req, res) => {
    const { id } = req.params
    const reason = req.body?.reason ? String(req.body.reason).trim() : 'Escalated for Programme Admin investigation'
    const note = req.body?.note ? String(req.body.note).trim() : ''
    const now = new Date()

    const outcome = await withDb((db) => {
      if (!Array.isArray(db.flags)) db.flags = []
      let flag = db.flags.find((f) => f.id === id || f.queueId === id)

      if (!flag) {
        const qItem = (db.queue || []).find((q) => q.id === id)
        if (!qItem) return { errorStatus: 404, error: 'Flag or exception item not found' }
        const scopeErr = assertTargetCampusAccess(db, req, qItem.campusId || qItem.campus)
        if (scopeErr) return scopeErr

        flag = {
          id: `flg-${crypto.randomBytes(4).toString('hex')}`,
          queueId: qItem.id,
          checkEventId: qItem.checkEventId || null,
          personId: qItem.personId,
          userId: qItem.userId,
          name: qItem.name,
          campus: qItem.campus,
          campusId: qItem.campusId || resolveCampus(db, qItem.campus)?.slug || null,
          severity: Number(qItem.riskScore || 0) >= 60 ? 'high' : 'medium',
          riskScore: Number(qItem.riskScore || req.body?.riskScore || 40),
          flags: Array.isArray(qItem.flags) ? qItem.flags : req.body?.flags || [qItem.category],
          reason: qItem.reason || reason,
          status: 'escalated',
          createdAt: now.toISOString(),
        }
        db.flags.unshift(flag)
      } else {
        const scopeErr = assertTargetCampusAccess(db, req, flag.campusId || flag.campus)
        if (scopeErr) return scopeErr
        flag.status = 'escalated'
      }

      flag.escalatedBy = req.user.email
      flag.escalatedById = req.user.id
      flag.escalatedAt = now.toISOString()
      flag.escalationReason = reason
      if (note) flag.escalationNote = note

      addNotification(db, {
        targetRoles: ['programme_admin'],
        campusId: flag.campusId,
        type: 'flag_escalated',
        title: `Flag escalated: ${flag.name}`,
        body: `${req.user.name} escalated a risk flag (${flag.flags?.join(', ') || 'risk'}): ${reason}`,
        message: `${req.user.name} escalated a risk flag (${flag.flags?.join(', ') || 'risk'}): ${reason}`,
        to: '/admin',
      })

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        campusId: flag.campusId,
        action: 'flag.escalated',
        category: 'Security',
        targetType: 'flag',
        targetId: flag.id,
        reason,
        summary: `${req.user.name} escalated flag ${flag.id} for ${flag.name}: ${reason}`,
      })

      return { flag }
    })

    if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    broadcastEvent(
      'exception.updated',
      {
        action: 'escalated',
        flag: outcome.flag,
        userId: outcome.flag?.userId,
        campusId: outcome.flag?.campusId,
      },
      { userId: outcome.flag?.userId, campusId: outcome.flag?.campusId },
    )
    res.json({ ok: true, flag: outcome.flag })
  }

  app.post(
    '/api/admin/flags/:id/escalate',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleEscalateFlag,
  )
  app.post(
    '/api/supervisor/exceptions/:id/escalate',
    requireAuth,
    requireRole('supervisor', 'campus_admin', 'programme_admin', 'admin'),
    handleEscalateFlag,
  )

  app.post(
    '/api/admin/flags/:id/resolve',
    requireAuth,
    requireRole('programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const { id } = req.params
      const rawRes = req.body?.resolution || req.body?.status || req.body?.decision
      const resolution =
        rawRes === 'confirm' || rawRes === 'confirmed'
          ? 'confirmed'
          : rawRes === 'dismiss' || rawRes === 'dismissed'
            ? 'dismissed'
            : null
      const reason = req.body?.reason ? String(req.body.reason).trim() : ''

      if (!resolution) {
        return res.status(400).json({ error: "Resolution must be 'confirmed' or 'dismissed'." })
      }
      if (!reason) {
        return res.status(400).json({ error: 'Reason is required to resolve a risk flag.' })
      }

      const now = new Date()
      const outcome = await withDb((db) => {
        const flag = (db.flags || []).find((f) => f.id === id)
        if (!flag) return { errorStatus: 404, error: 'Flag not found' }

        const scopeErr = assertTargetCampusAccess(db, req, flag.campusId || flag.campus)
        if (scopeErr) return scopeErr

        const sodErr = assertSeparationOfDuties(req, flag.userId, flag.personId, 'flag resolution')
        if (sodErr) return sodErr

        flag.status = resolution
        flag.resolution = resolution
        flag.resolutionReason = reason
        flag.decidedById = req.user.id
        flag.decidedBy = req.user.name
        flag.decidedByEmail = req.user.email
        flag.at = timeStr(now.getHours(), now.getMinutes())
        flag.resolvedAt = now.toISOString()

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          campusId: flag.campusId,
          action: 'flag.resolved',
          category: 'Security',
          targetType: 'flag',
          targetId: flag.id,
          reason,
          summary: `${req.user.name} resolved flag ${flag.id} as ${resolution}: ${reason}`,
          details: { resolution, reason, decidedById: req.user.id },
        })

        return { flag }
      })

      if (outcome.error) return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
      broadcastEvent(
        'exception.updated',
        {
          action: `flag_${outcome.flag?.status || 'resolved'}`,
          flag: outcome.flag,
          userId: outcome.flag?.userId,
          campusId: outcome.flag?.campusId,
        },
        { userId: outcome.flag?.userId, campusId: outcome.flag?.campusId },
      )
      res.json({ ok: true, flag: outcome.flag })
    },
  )

  /* ---------------- Retention & Restore Drills ---------------- */

  function computeRetentionPreview(db, attendanceDaysOverride = null, evidenceDaysOverride = null) {
    const cfg = getEffectiveConfig(db)
    const attendanceDays = Number(attendanceDaysOverride ?? cfg.attendanceRetentionDays ?? 365)
    const evidenceDays = Number(evidenceDaysOverride ?? cfg.evidenceRetentionDays ?? 90)
    const now = new Date()
    const attendanceCutoff = new Date(now.getTime() - attendanceDays * 86400000)
    const evidenceCutoff = new Date(now.getTime() - evidenceDays * 86400000)
    const attendanceCutoffISO = isoDate(attendanceCutoff)
    const evidenceCutoffISO = evidenceCutoff.toISOString()

    let purgableRecordsCount = 0
    for (const recs of Object.values(db.recordsByUser || {})) {
      purgableRecordsCount += (recs || []).filter((r) => r.date < attendanceCutoffISO).length
    }

    let anonymizableEvidenceCount = 0
    for (const ev of db.checkEvents || []) {
      const evTime = ev.serverTime || (ev.date ? `${ev.date}T00:00:00.000Z` : null)
      if (
        evTime &&
        evTime < evidenceCutoffISO &&
        !ev.evidencePurgedAt &&
        ((ev.deviceId && ev.deviceId !== '[REDACTED]') || ev.ip)
      ) {
        anonymizableEvidenceCount++
      }
    }

    return {
      attendanceRetentionDays: attendanceDays,
      evidenceRetentionDays: evidenceDays,
      attendanceCutoffISO,
      evidenceCutoffISO,
      purgableRecordsCount,
      anonymizableEvidenceCount,
      totalRecordsAffected: purgableRecordsCount,
      totalEvidenceAffected: anonymizableEvidenceCount,
      dryRun: true,
      history: db.retentionRuns || [],
    }
  }

  const handleRetentionPreview = (req, res) => {
    const db = loadDb()
    const attDays = req.body?.attendanceRetentionDays ?? req.query?.attendanceRetentionDays ?? null
    const evDays = req.body?.evidenceRetentionDays ?? req.query?.evidenceRetentionDays ?? null
    res.json(computeRetentionPreview(db, attDays, evDays))
  }

  app.get(
    '/api/admin/retention/preview',
    requireAuth,
    requireRole('programme_admin', 'admin', 'auditor'),
    handleRetentionPreview,
  )
  app.post(
    '/api/admin/retention/preview',
    requireAuth,
    requireRole('programme_admin', 'admin', 'auditor'),
    handleRetentionPreview,
  )

  app.post(
    '/api/admin/retention/run',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    async (req, res) => {
      const { attendanceRetentionDays = null, evidenceRetentionDays = null, reason = 'Scheduled retention enforcement' } =
        req.body || {}
      const now = new Date()
      const nowISO = now.toISOString()

      const outcome = await withDb((db) => {
        const preview = computeRetentionPreview(db, attendanceRetentionDays, evidenceRetentionDays)
        let recordsPurged = 0
        let evidenceAnonymized = 0

        for (const [uid, recs] of Object.entries(db.recordsByUser || {})) {
          const kept = (recs || []).filter((r) => r.date >= preview.attendanceCutoffISO)
          recordsPurged += (recs || []).length - kept.length
          db.recordsByUser[uid] = kept
        }

        for (const ev of db.checkEvents || []) {
          const evTime = ev.serverTime || (ev.date ? `${ev.date}T00:00:00.000Z` : null)
          if (
            evTime &&
            evTime < preview.evidenceCutoffISO &&
            !ev.evidencePurgedAt &&
            ((ev.deviceId && ev.deviceId !== '[REDACTED]') || ev.ip)
          ) {
            if (ev.deviceId) ev.deviceId = '[REDACTED]'
            ev.ip = null
            ev.evidencePurgedAt = nowISO
            evidenceAnonymized++
          }
        }

        // Purge stale idempotency keys & expired OTP challenges
        const idemCutoff = now.getTime() - 24 * 60 * 60 * 1000
        db.idempotencyKeys = (db.idempotencyKeys || []).filter(
          (k) => new Date(k.createdAt).getTime() >= idemCutoff,
        )

        const run = {
          id: `ret-${crypto.randomBytes(4).toString('hex')}`,
          runAt: nowISO,
          runBy: req.user.email,
          attendanceRetentionDays: preview.attendanceRetentionDays,
          evidenceRetentionDays: preview.evidenceRetentionDays,
          recordsPurged,
          evidenceAnonymized,
          reason: String(reason || '').trim(),
        }
        if (!Array.isArray(db.retentionRuns)) db.retentionRuns = []
        db.retentionRuns.unshift(run)

        appendAuditLog(db, {
          actorId: req.user.id,
          actorEmail: req.user.email,
          actorRole: req.user.role,
          action: 'retention.executed',
          category: 'Compliance',
          targetType: 'retention',
          targetId: run.id,
          reason: run.reason,
          summary: `${req.user.name} ran data retention (${recordsPurged} records purged, ${evidenceAnonymized} evidence logs anonymized)`,
          details: run,
        })

        return { run, recordsPurged, evidenceAnonymized }
      })

      res.json({ ok: true, ...outcome })
    },
  )

  const handleGetDrills = (_req, res) => {
    const db = loadDb()
    res.json({ drills: db.drills || [] })
  }

  const handleRecordDrill = async (req, res) => {
    const {
      backupRef = `ias-snapshot-${isoDate(new Date())}.json`,
      outcome = 'passed',
      recoveryTimeMinutes = 5,
      notes = '',
    } = req.body || {}

    if (!['passed', 'partial', 'failed'].includes(outcome)) {
      return res.status(400).json({ error: "outcome must be 'passed', 'partial', or 'failed'" })
    }

    const result = await withDb((db) => {
      const integrity = verifyAuditLogIntegrity(db.auditLogs || [])
      const drill = {
        id: `drill-${crypto.randomBytes(4).toString('hex')}`,
        backupRef: String(backupRef).trim(),
        outcome,
        recoveryTimeMinutes: Number(recoveryTimeMinutes) || 0,
        notes: String(notes || '').trim(),
        integrityValid: integrity.valid,
        verifiedAuditEntries: integrity.verifiedCount,
        executedBy: req.user.email,
        executedById: req.user.id,
        executedAt: new Date().toISOString(),
      }
      if (!Array.isArray(db.drills)) db.drills = []
      db.drills.unshift(drill)

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'drill.restore_recorded',
        category: 'Compliance',
        targetType: 'drill',
        targetId: drill.id,
        summary: `${req.user.name} recorded restore drill (${drill.outcome}, ${drill.recoveryTimeMinutes} min, chain valid=${integrity.valid})`,
        details: drill,
      })
      return { drill }
    })

    res.status(201).json({ ok: true, drill: result.drill })
  }

  app.get(
    '/api/admin/drills/restore',
    requireAuth,
    requireRole('programme_admin', 'admin', 'auditor'),
    handleGetDrills,
  )
  app.get(
    '/api/admin/restore-drills',
    requireAuth,
    requireRole('programme_admin', 'admin', 'auditor'),
    handleGetDrills,
  )
  app.post(
    '/api/admin/drills/restore',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    handleRecordDrill,
  )
  app.post(
    '/api/admin/restore-drills',
    requireAuth,
    requireRole('programme_admin', 'admin'),
    handleRecordDrill,
  )

  /* ---------------- Next-Gen Modular Routes ---------------- */

  registerNextGenRoutes(app, {
    loadDb,
    withDb,
    requireAuth,
    requireRole,
    resolveScopedCampus,
    assertTargetCampusAccess,
    assertSeparationOfDuties,
    findRosterRowForUser,
    findUserForRosterRow,
    broadcaster,
    broadcastEvent,
  })

  registerEventRoutes(app, {
    loadDb,
    withDb,
    requireAuth,
    requireRole,
    appendAuditLog,
    addNotification,
    broadcastEvent,
  })

  /* ---------------- API 404 & Error Handler ---------------- */

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' })
  })

  app.use((err, _req, res, _next) => {
    const status = err?.status || 500
    res.status(status).json({ error: err?.message || 'Internal server error' })
  })

  return app
}

const app = createApp()
export default app
