import crypto from 'node:crypto'
import express from 'express'
import cors from 'cors'
import {
  DAY_NAMES,
  IS_VERCEL,
  VALID_SCHEDULE_DAYS,
  WINDOW,
  appendAuditLog,
  dayIndex,
  durationLabel,
  durationMinutes,
  ensureUserToday,
  formatShortDate,
  getDbPath,
  initialsOf,
  isoDate,
  loadDb,
  minutesOf,
  pad2,
  resetDatabase,
  sanitizeUser,
  timeStr,
  withDb,
} from './db.js'
import {
  createOtpChallenge,
  extractBearerToken,
  getGoogleClientId,
  isDemoMode,
  isValidEmail,
  normalizeEmail,
  signJwt,
  verifyGoogleIdToken,
  verifyJwt,
  verifyOtpChallenge,
} from './auth.js'
import {
  buildKioskToken,
  recordDisplayHeartbeat,
  verifyScanCredential,
} from './kiosk.js'

const VALID_ROLES = ['internee', 'supervisor', 'admin']
const CLOCK_PRESETS = {
  early: '07:12',
  morning: '08:12',
  evening: '16:42',
}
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

function resolveClockTime(clockOverride, now = new Date()) {
  if (clockOverride && CLOCK_PRESETS[clockOverride]) {
    const hhmm = CLOCK_PRESETS[clockOverride]
    return { hhmm, min: minutesOf(hhmm) }
  }
  if (typeof clockOverride === 'string' && /^\d{2}:\d{2}$/.test(clockOverride)) {
    const min = minutesOf(clockOverride)
    if (min != null && min >= 0 && min < 24 * 60) {
      return { hhmm: clockOverride, min }
    }
  }
  const hhmm = timeStr(now.getHours(), now.getMinutes())
  return { hhmm, min: minutesOf(hhmm) }
}

function parseUserDateToISO(input, now = new Date()) {
  if (!input) return null
  const s = String(input).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  // Match e.g. "Mon 7 Dec" or "7 Dec" or "7 Dec 2026"
  const m = s.match(/(?:[A-Za-z]{3}\s+)?(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?/)
  if (!m) return null
  const day = Number(m[1])
  const monthIdx = MONTHS[m[2].toLowerCase()]
  const year = m[3] ? Number(m[3]) : now.getFullYear()
  if (monthIdx == null || day < 1 || day > 31) return null
  return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`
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

  const counted = (r) => r.status === 'present' || r.status === 'late'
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
  const local = email.split('@')[0] || 'Intern'
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function provisionUser(db, { email, name, role = 'internee', campusName = 'Lagos Main', programme = 'Data & Analytics' }) {
  const normalized = normalizeEmail(email)
  const existing = db.users.find((u) => normalizeEmail(u.email) === normalized)
  if (existing) return { user: existing, created: false }

  const resolvedRole = VALID_ROLES.includes(role) ? role : 'internee'
  const displayName = (name && String(name).trim()) || deriveNameFromEmail(normalized)
  const campusObj =
    db.campuses.find((c) => c.name.toLowerCase() === String(campusName).toLowerCase() || c.slug === campusName) ||
    db.campuses[0]

  const todayISO = isoDate(new Date())
  const nowISO = new Date().toISOString()
  const userId = `u-${crypto.randomBytes(4).toString('hex')}`
  const rosterId = resolvedRole === 'internee' ? `p${db.roster.length}` : null
  const initials = initialsOf(displayName)
  const defaultDays = resolvedRole === 'internee' ? ['Mon', 'Thu'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

  const user = {
    id: userId,
    rosterId,
    email: normalized,
    name: displayName,
    firstName: displayName.split(/\s+/)[0] || displayName,
    initials,
    role: resolvedRole,
    campus: campusObj.name,
    campusId: campusObj.slug,
    programme,
    device: 'Web / Mobile Device',
    deviceId: `dev-${userId}`,
    deviceApproved: true,
    deviceApprovedAt: todayISO,
    deviceRemovalRequested: false,
    days: defaultDays,
    onboarded: resolvedRole !== 'internee',
    startedAt: todayISO,
    status: 'active',
  }

  db.users.push(user)

  if (rosterId) {
    db.roster.push({
      id: rosterId,
      userId,
      name: displayName,
      programme,
      campus: campusObj.name,
      campusId: campusObj.slug,
      initials,
      status: 'absent',
      in: null,
      out: null,
      method: null,
      flag: '',
      held: false,
      days: [...defaultDays],
      device: user.device,
      deviceApproved: true,
      startedAt: todayISO,
    })
  }

  if (!db.todayByUser) db.todayByUser = {}
  db.todayByUser[userId] = {
    date: todayISO,
    status: 'none',
    in: null,
    out: null,
    late: false,
    campus: campusObj.name,
    method: null,
  }

  if (!db.recordsByUser) db.recordsByUser = {}
  db.recordsByUser[userId] = []

  if (!db.scheduleVersionsByUser) db.scheduleVersionsByUser = {}
  db.scheduleVersionsByUser[userId] = [
    {
      id: `sv-${userId}-1`,
      days: [...defaultDays],
      effectiveFrom: todayISO,
      label: formatDayMonthYear(new Date()),
      status: 'Current',
      createdAt: nowISO,
      createdBy: normalized,
    },
  ]

  return { user, created: true }
}

function buildDeviceView(user) {
  return {
    name: user.device || 'Approved handset',
    deviceId: user.deviceId || null,
    approved: Boolean(user.deviceApproved),
    approvedAt: user.deviceApprovedAt || null,
    removalRequested: Boolean(user.deviceRemovalRequested),
    status: user.deviceRemovalRequested ? 'pending-removal' : user.deviceApproved ? 'active' : 'pending',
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
  next()
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' })
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: `Requires ${roles.join(' or ')} role` })
    }
    next()
  }
}

export function createApp() {
  const app = express()
  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json({ limit: '1mb' }))

  /* ---------------- Health & Config ---------------- */

  app.get('/api/health', (_req, res) => {
    loadDb()
    res.json({
      ok: true,
      service: 'ias-backend',
      timestamp: new Date().toISOString(),
      demoMode: isDemoMode(),
      storage: IS_VERCEL ? '/tmp/ias-db.json' : getDbPath(),
    })
  })

  app.get('/api/auth/config', (_req, res) => {
    res.json({
      googleClientId: getGoogleClientId(),
      demoMode: isDemoMode(),
    })
  })

  /* ---------------- Authentication ---------------- */

  app.post('/api/auth/google', async (req, res) => {
    const { credential, email, name, role } = req.body || {}
    let profile

    if (credential) {
      try {
        profile = await verifyGoogleIdToken(credential)
      } catch (err) {
        return res.status(401).json({ error: err.message || 'Invalid Google credential' })
      }
    } else if (email && isDemoMode()) {
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Enter a valid email address.' })
      }
      profile = {
        email: normalizeEmail(email),
        name: name ? String(name).trim() : null,
        role: VALID_ROLES.includes(role) ? role : 'internee',
      }
    } else {
      return res.status(400).json({
        error: isDemoMode()
          ? 'Provide a Google credential or email address.'
          : 'Google credential is required.',
      })
    }

    const result = await withDb((db) => {
      const existing = db.users.find((u) => normalizeEmail(u.email) === profile.email)
      if (existing && (existing.status === 'disabled' || existing.status === 'suspended')) {
        return { errorStatus: 403, error: 'Account is disabled' }
      }

      const { user, created } = existing
        ? { user: existing, created: false }
        : provisionUser(db, {
            email: profile.email,
            name: profile.name,
            role: profile.role || 'internee',
          })

      if (profile.name && !existing) {
        user.name = profile.name
        user.firstName = profile.name.split(/\s+/)[0] || user.firstName
      }
      user.lastLoginAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: created ? 'auth.google_provisioned' : 'auth.google_login',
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

  app.post('/api/auth/otp/request', async (req, res) => {
    const { email } = req.body || {}
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }

    const challenge = await withDb((db) => {
      const ch = createOtpChallenge(db, email)
      appendAuditLog(db, {
        actorId: 'anonymous',
        actorEmail: ch.email,
        actorRole: 'guest',
        action: 'auth.otp_requested',
        targetType: 'email',
        targetId: ch.email,
        summary: `6-digit verification code requested for ${ch.email}`,
      })
      return ch
    })

    res.json({
      ok: true,
      email: challenge.email,
      demoCode: isDemoMode() ? challenge.code : undefined,
      expiresIn: challenge.ttlSeconds,
    })
  })

  app.post('/api/auth/otp/verify', async (req, res) => {
    const { email, code, name } = req.body || {}
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }
    if (!code || String(code).replace(/\s+/g, '').length !== 6) {
      return res.status(400).json({ error: 'Enter the 6-digit verification code.' })
    }

    const result = await withDb((db) => {
      const verification = verifyOtpChallenge(db, email, code, { demoMode: isDemoMode() })
      if (!verification.ok) {
        appendAuditLog(db, {
          actorId: 'anonymous',
          actorEmail: normalizeEmail(email),
          actorRole: 'guest',
          action: 'auth.otp_failed',
          targetType: 'email',
          targetId: normalizeEmail(email),
          summary: `Failed OTP verification for ${normalizeEmail(email)}`,
          details: { attemptsLeft: verification.attemptsLeft },
        })
        return { verification }
      }

      const existing = db.users.find((u) => normalizeEmail(u.email) === verification.email)
      if (existing && (existing.status === 'disabled' || existing.status === 'suspended')) {
        return { errorStatus: 403, error: 'Account is disabled' }
      }

      const { user, created } = existing
        ? { user: existing, created: false }
        : provisionUser(db, { email: verification.email, name, role: 'internee' })

      user.lastLoginAt = new Date().toISOString()

      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: created ? 'auth.otp_provisioned' : 'auth.otp_verified',
        targetType: 'user',
        targetId: user.id,
        summary: `${user.email} verified email OTP${verification.usedDemoCode ? ' (demo code)' : ''}`,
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
            action: 'auth.logout',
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

  app.post('/api/auth/switch-role', requireAuth, async (req, res) => {
    if (!isDemoMode() && process.env.ALLOW_DEMO_ROLE_SWITCH !== 'true') {
      return res.status(403).json({ error: 'Role switching is only available in demo mode' })
    }
    const { role } = req.body || {}
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` })
    }

    const updatedUser = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const prevRole = user.role
      user.role = role
      appendAuditLog(db, {
        actorId: user.id,
        actorName: user.name,
        actorEmail: user.email,
        actorRole: role,
        action: 'auth.switch_role',
        targetType: 'user',
        targetId: user.id,
        target: user.email,
        summary: `Demo role switched from ${prevRole} to ${role}`,
        details: `Demo role switched from ${prevRole} to ${role}`,
      })
      return user
    })

    const token = signJwt(updatedUser)
    setAuthCookie(res, token)
    res.json({ user: sanitizeUser(updatedUser), token })
  })

  /* ---------------- Kiosk ---------------- */

  app.get('/api/kiosk/token', (req, res) => {
    const site = String(req.query.site || 'lagos-main')
    const clockOverride = req.query.clockOverride ? String(req.query.clockOverride) : null
    const db = loadDb()
    const data = buildKioskToken(db, site, { clockOverride })
    if (!data) {
      return res.status(404).json({ error: `Unknown kiosk site: ${site}` })
    }
    res.json(data)
  })

  app.post('/api/kiosk/heartbeat', async (req, res) => {
    const { site = 'lagos-main', status = 'online' } = req.body || {}
    const display = await withDb((db) => recordDisplayHeartbeat(db, String(site), String(status)))
    if (!display) {
      return res.status(404).json({ error: `Unknown kiosk site: ${site}` })
    }
    res.json({ ok: true, site: display.site, status: display.status, display })
  })

  /* ---------------- Attendance Scan ---------------- */

  app.post('/api/attendance/scan', requireAuth, async (req, res) => {
    const {
      qrPayload = null,
      backupCode = null,
      mode = 'in',
      deviceId = null,
      clockOverride = null,
      simulate = null,
    } = req.body || {}

    if (mode !== 'in' && mode !== 'out') {
      return res.status(400).json({ ok: false, outcome: 'invalid', error: "Mode must be 'in' or 'out'" })
    }

    const now = new Date()
    const todayISO = isoDate(now)
    const { hhmm: atTime, min: nowMin } = resolveClockTime(clockOverride, now)

    const result = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const today = ensureUserToday(db, user, todayISO)
      const rosterRow = findRosterRowForUser(db, user)

      if (simulate) {
        if (simulate === 'queued') {
          if (!Array.isArray(db.offlineQueue)) db.offlineQueue = []
          const entry = {
            id: `oq-${crypto.randomBytes(4).toString('hex')}`,
            userId: user.id,
            personId: user.rosterId || null,
            mode,
            qrPayload: qrPayload || null,
            backupCode: backupCode || null,
            deviceId: deviceId || user.deviceId || null,
            campus: user.campus,
            status: 'queued',
            simulated: true,
            createdAt: now.toISOString(),
          }
          db.offlineQueue.push(entry)
          appendAuditLog(db, {
            actorId: user.id,
            actorEmail: user.email,
            actorRole: user.role,
            action: 'attendance.scan_queued',
            targetType: 'offline_queue',
            targetId: entry.id,
            summary: `Offline ${mode} scan queued for ${user.email}`,
          })
          return { status: 202, body: { ok: true, outcome: 'queued', queued: true, entry } }
        }

        const simMap = {
          expired: {
            status: 400,
            body: { ok: false, outcome: 'expired', error: 'That code has changed. Scan the current one.' },
          },
          already: {
            status: 409,
            body: { ok: false, outcome: 'already', error: "You're already checked in.", today },
          },
          closed: {
            status: 400,
            body: {
              ok: false,
              outcome: 'closed',
              error: mode === 'out' ? 'Check-out opens at 15:30.' : 'Check-in is closed (07:30–09:30).',
            },
          },
          device: {
            status: 403,
            body: { ok: false, outcome: 'device', error: "This device isn't approved." },
          },
          invalid: {
            status: 400,
            body: { ok: false, outcome: 'invalid', error: "That isn't an attendance code." },
          },
        }
        const matched = simMap[simulate]
        if (!matched) {
          return {
            status: 400,
            body: { ok: false, outcome: 'invalid', error: `Unsupported simulation type: ${simulate}` },
          }
        }
        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: `attendance.scan_simulated_${simulate}`,
          targetType: 'user',
          targetId: user.id,
          summary: `Simulated ${simulate} scan outcome for ${user.email}`,
        })
        return matched
      }

      // 1. Device approval check
      if (!user.deviceApproved || user.deviceRemovalRequested || (deviceId && user.deviceId && deviceId !== user.deviceId)) {
        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'attendance.scan_rejected',
          targetType: 'device',
          targetId: deviceId || user.deviceId,
          summary: `Scan rejected (unapproved device) for ${user.email}`,
        })
        return {
          status: 403,
          body: { ok: false, outcome: 'device', error: "This device isn't approved." },
        }
      }

      // 2. QR / Backup Code verification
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
        nowMs: now.getTime(),
      })

      if (!verification.valid) {
        const isExpired = verification.reason === 'expired'
        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'attendance.scan_rejected',
          targetType: 'kiosk',
          targetId: verification.site || 'unknown',
          summary: `Scan rejected (${verification.reason}) for ${user.email}`,
        })
        return {
          status: 400,
          body: {
            ok: false,
            outcome: isExpired ? 'expired' : 'invalid',
            error: isExpired
              ? 'That code has changed. Scan the current one.'
              : "That isn't an attendance code.",
          },
        }
      }

      // 3. Time window enforcement
      const openMin = minutesOf(WINDOW.open)
      const closeMin = minutesOf(WINDOW.close)
      const checkoutMin = minutesOf(WINDOW.checkout)
      const lateAfterMin = minutesOf(WINDOW.lateAfter)

      if (mode === 'in' && (nowMin < openMin || nowMin > closeMin)) {
        return {
          status: 400,
          body: {
            ok: false,
            outcome: 'closed',
            error: nowMin < openMin ? `Check-in opens at ${WINDOW.open}.` : `The window closed at ${WINDOW.close}.`,
          },
        }
      }

      if (mode === 'out' && nowMin < checkoutMin) {
        return {
          status: 400,
          body: {
            ok: false,
            outcome: 'closed',
            error: `Check-out opens at ${WINDOW.checkout}.`,
          },
        }
      }

      // 4. Duplicate check-in / out checks
      if (mode === 'in' && today.status !== 'none') {
        return {
          status: 409,
          body: {
            ok: false,
            outcome: 'already',
            error: `You're already checked in at ${today.in}.`,
            today,
          },
        }
      }

      if (mode === 'out' && today.status === 'none') {
        return {
          status: 400,
          body: {
            ok: false,
            outcome: 'not_checked_in',
            error: 'Check in first before checking out.',
          },
        }
      }

      if (mode === 'out' && today.status === 'out') {
        return {
          status: 409,
          body: {
            ok: false,
            outcome: 'already',
            error: `You already checked out at ${today.out}.`,
            today,
          },
        }
      }

      // 5. Record attendance
      if (!db.recordsByUser) db.recordsByUser = {}
      if (!Array.isArray(db.recordsByUser[user.id])) db.recordsByUser[user.id] = []
      const userRecords = db.recordsByUser[user.id]
      const campusName = verification.campusName || user.campus || 'Lagos Main'
      const rosterMethod = verification.method === 'Backup code' ? 'Code' : 'QR'

      let record
      if (mode === 'in') {
        const late = nowMin > lateAfterMin
        today.status = 'in'
        today.in = atTime
        today.out = null
        today.late = late
        today.campus = campusName
        today.method = verification.method

        record = {
          date: todayISO,
          in: atTime,
          out: null,
          status: late ? 'late' : 'present',
          campus: campusName,
          method: verification.method,
        }
        const idx = userRecords.findIndex((r) => r.date === todayISO)
        if (idx >= 0) userRecords[idx] = record
        else userRecords.push(record)
        userRecords.sort((a, b) => (a.date < b.date ? -1 : 1))

        if (rosterRow) {
          rosterRow.status = late ? 'late' : 'present'
          rosterRow.in = atTime
          rosterRow.out = null
          rosterRow.method = rosterMethod
          rosterRow.flag = ''
        }

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'attendance.check_in',
          targetType: 'record',
          targetId: `${user.id}:${todayISO}`,
          summary: `${user.name} checked in at ${atTime} (${late ? 'late' : 'present'}) via ${verification.method}`,
          details: { site: verification.site, atTime, late, method: verification.method },
        })
      } else {
        today.status = 'out'
        today.out = atTime

        const idx = userRecords.findIndex((r) => r.date === todayISO)
        if (idx >= 0) {
          userRecords[idx] = { ...userRecords[idx], out: atTime }
          record = userRecords[idx]
        } else {
          record = {
            date: todayISO,
            in: today.in,
            out: atTime,
            status: today.late ? 'late' : 'present',
            campus: campusName,
            method: verification.method,
          }
          userRecords.push(record)
        }

        if (rosterRow) {
          rosterRow.out = atTime
          if (rosterRow.flag === 'missing-checkout') rosterRow.flag = ''
        }

        appendAuditLog(db, {
          actorId: user.id,
          actorEmail: user.email,
          actorRole: user.role,
          action: 'attendance.check_out',
          targetType: 'record',
          targetId: `${user.id}:${todayISO}`,
          summary: `${user.name} checked out at ${atTime} via ${verification.method}`,
          details: { site: verification.site, atTime, method: verification.method },
        })
      }

      return {
        status: 200,
        body: {
          ok: true,
          outcome: mode === 'in' ? 'check-in' : 'check-out',
          at: atTime,
          time: atTime,
          late: Boolean(today.late),
          status: record.status,
          record,
          today,
          rosterRow: rosterRow || null,
        },
      }
    })

    res.status(result.status).json(result.body)
  })

  /* ---------------- Internee Self Routes ---------------- */

  app.get('/api/me/state', requireAuth, (req, res) => {
    const db = loadDb()
    const user = db.users.find((u) => u.id === req.user.id)
    const now = new Date()
    const today = ensureUserToday(db, user, isoDate(now))
    const records = [...(db.recordsByUser?.[user.id] || [])].sort((a, b) => (a.date < b.date ? -1 : 1))
    const scheduleVersions = db.scheduleVersionsByUser?.[user.id] || []
    const requests = (db.requests || []).filter((r) => r.userId === user.id)
    const stats = computeUserStats(user, records, now)
    const device = buildDeviceView(user)
    const offlineQueue = (db.offlineQueue || []).filter((q) => q.userId === user.id)

    res.json({
      user: sanitizeUser(user),
      today,
      records,
      days: user.days || ['Mon', 'Thu'],
      scheduleVersions,
      requests,
      stats,
      device,
      offlineQueue,
    })
  })

  app.put('/api/me/schedule', requireAuth, async (req, res) => {
    const { days, onboarding } = req.body || {}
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

    if (cleaned.length < 2) {
      return res.status(400).json({ error: 'Pick at least 2 days each week.' })
    }

    const now = new Date()
    const result = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      user.days = cleaned
      user.onboarded = true

      if (!db.scheduleVersionsByUser) db.scheduleVersionsByUser = {}
      const versions = db.scheduleVersionsByUser[user.id] || []
      versions.forEach((v) => {
        if (v.status === 'Current') v.status = 'Superseded'
      })

      const newVersion = {
        id: `sv-${crypto.randomBytes(4).toString('hex')}`,
        days: cleaned,
        effectiveFrom: onboarding ? isoDate(now) : nextMondayISO(now),
        label: formatDayMonthYear(now),
        status: 'Current',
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
        action: onboarding ? 'schedule.onboarding_completed' : 'schedule.updated',
        targetType: 'schedule',
        targetId: newVersion.id,
        summary: `${user.name} saved attendance days: ${cleaned.join(', ')}`,
        details: { days: cleaned, onboarding: Boolean(onboarding) },
      })

      return {
        user: sanitizeUser(user),
        days: cleaned,
        onboarded: user.onboarded,
        scheduleVersions: db.scheduleVersionsByUser[user.id],
      }
    })

    res.json({ ok: true, ...result })
  })

  app.get('/api/me/requests', requireAuth, (req, res) => {
    const db = loadDb()
    const requests = (db.requests || []).filter((r) => r.userId === req.user.id)
    res.json({ requests })
  })

  app.post('/api/me/requests', requireAuth, async (req, res) => {
    const { type, date, detail, note, correctedTime = null } = req.body || {}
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
    const dateLabel = date ? String(date).trim() : formatShortDate(now)
    const targetISO = parseUserDateToISO(dateLabel, now) || isoDate(now)

    const created = await withDb((db) => {
      const user = db.users.find((u) => u.id === req.user.id)
      const reqId = `r-${crypto.randomBytes(4).toString('hex')}`
      const queueId = `q-${crypto.randomBytes(4).toString('hex')}`

      const request = {
        id: reqId,
        userId: user.id,
        personId: user.rosterId || null,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
        type,
        date: dateLabel,
        isoDate: targetISO,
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
        category: type === 'Leave' ? 'Leave' : detailClean,
        issue: issueLabel,
        requested: `${detailClean} · ${dateLabel}${correctedTime ? ` ${correctedTime}` : ''}`,
        reason: String(note).trim(),
        requestType: type,
        targetDate: targetISO,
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
        action: 'request.created',
        targetType: 'request',
        targetId: reqId,
        summary: `${user.name} submitted ${type} request (${detailClean}) for ${dateLabel}`,
        details: { requestId: reqId, queueId, type, detail: detailClean },
      })

      return { request, queueItem }
    })

    res.status(201).json({ ok: true, ...created })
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
        action: 'request.withdrawn',
        targetType: 'request',
        targetId: request.id,
        target: `${request.type} (${request.date})`,
        summary: `${req.user.name} withdrew request ${request.id}`,
      })

      return { request }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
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
        `Requested removal of ${user.device}${newDevice ? ` to register ${newDevice}` : ''}.`

      const request = {
        id: reqId,
        userId: user.id,
        personId: user.rosterId || null,
        name: user.name,
        initials: user.initials,
        campus: user.campus,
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
        category: 'New device',
        issue: 'New device · Device removal',
        requested: `Device removal · ${user.device}`,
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
        action: 'device.removal_requested',
        targetType: 'device',
        targetId: user.deviceId,
        target: user.device,
        summary: `${user.name} requested removal of device ${user.device}`,
      })

      return { device: buildDeviceView(user), request, queueItem }
    })

    res.json({ ok: true, ...outcome })
  }

  app.post('/api/me/device/removal-request', requireAuth, handleDeviceRemovalRequest)
  app.post('/api/me/device/remove', requireAuth, handleDeviceRemovalRequest)

  /* ---------------- Supervisor Routes ---------------- */

  app.get('/api/supervisor/roster', requireAuth, requireRole('supervisor', 'admin'), (req, res) => {
    const db = loadDb()
    const campus = req.query.campus ? String(req.query.campus).trim() : ''
    const status = req.query.status ? String(req.query.status).trim().toLowerCase() : ''
    const search = req.query.search ? String(req.query.search).trim().toLowerCase() : ''

    let list = [...db.roster]
    if (campus && campus.toLowerCase() !== 'all' && campus.toLowerCase() !== 'all campuses') {
      list = list.filter(
        (p) =>
          p.campus?.toLowerCase() === campus.toLowerCase() ||
          p.campusId?.toLowerCase() === campus.toLowerCase(),
      )
    }
    if (status && status !== 'all') {
      list = list.filter((p) => p.status === status)
    }
    if (search) {
      list = list.filter((p) =>
        `${p.name} ${p.programme} ${p.campus || ''}`.toLowerCase().includes(search),
      )
    }

    const counts = { present: 0, late: 0, absent: 0, expected: list.length, unaccounted: db.queue.length }
    list.forEach((p) => {
      if (p.status === 'absent') counts.absent++
      else if (p.status === 'late') counts.late++
      else counts.present++
    })

    res.json({ roster: list, counts, queueCount: db.queue.length })
  })

  app.get('/api/supervisor/exceptions', requireAuth, requireRole('supervisor', 'admin'), (req, res) => {
    const db = loadDb()
    const category = req.query.category ? String(req.query.category).trim().toLowerCase() : ''
    const status = req.query.status ? String(req.query.status).trim().toLowerCase() : 'pending'

    if (status === 'decided' || status === 'resolved') {
      return res.json({ exceptions: db.decisions || [], totalPending: db.queue.length })
    }

    let items = [...(db.queue || [])]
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
      totalPending: db.queue.length,
      decisions: status === 'all' ? db.decisions : undefined,
    })
  })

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
      db.queue.splice(qIdx, 1)

      const decision = {
        id: `d-${crypto.randomBytes(4).toString('hex')}`,
        queueId: item.id,
        personId: item.personId,
        userId: item.userId || null,
        requestId: item.requestId || null,
        approve,
        reason: String(reason).trim(),
        note: String(note || '').trim(),
        correctedTime: correctedTime || null,
        decidedBy: req.user.name,
        decidedByEmail: req.user.email,
        at: timeStr(now.getHours(), now.getMinutes()),
        createdAt: now.toISOString(),
      }

      if (!Array.isArray(db.decisions)) db.decisions = []
      db.decisions.unshift(decision)

      // Update linked request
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
        linkedRequest.decidedAt = decision.createdAt
      }

      // Sync roster row, user, and records
      const rosterRow =
        db.roster.find((p) => p.id === item.personId || (item.userId && p.userId === item.userId)) || null
      const targetUser =
        db.users.find((u) => (item.userId && u.id === item.userId) || (rosterRow && u.id === rosterRow.userId)) || null

      const isDeviceIssue =
        (item.issue || '').toLowerCase().includes('device') ||
        (item.category || '').toLowerCase().includes('device') ||
        item.requestType === 'Device'

      if (approve) {
        if (isDeviceIssue) {
          const isRemoval = (item.issue || '').toLowerCase().includes('removal') ||
            (item.requested || '').toLowerCase().includes('removal')
          if (targetUser) {
            if (isRemoval) {
              targetUser.deviceApproved = false
              targetUser.deviceRemovalRequested = false
            } else {
              targetUser.deviceApproved = true
              targetUser.deviceApprovedAt = todayISO
              targetUser.deviceRemovalRequested = false
            }
          }
          if (rosterRow) {
            rosterRow.deviceApproved = isRemoval ? false : true
            rosterRow.flag = ''
          }
        } else {
          const targetDate = item.targetDate || todayISO
          const isLeave = item.requestType === 'Leave'
          const isMissingCheckout = (item.issue || '').toLowerCase().includes('check-out')

          if (rosterRow) {
            rosterRow.status = isLeave ? 'excused' : 'present'
            rosterRow.method = 'Manual'
            rosterRow.flag = ''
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
            const existingIdx = recs.findIndex((r) => r.date === targetDate)
            const prevRec = existingIdx >= 0 ? recs[existingIdx] : null

            let updatedRec
            if (isLeave) {
              updatedRec = {
                date: targetDate,
                in: null,
                out: null,
                status: 'excused',
                campus: targetUser.campus || 'Lagos Main',
                method: 'Approved leave',
                note: decision.reason,
              }
            } else if (isMissingCheckout) {
              updatedRec = {
                date: targetDate,
                in: prevRec?.in || '08:00',
                out: correctedTime || item.correctedOut || '17:00',
                status: prevRec?.status === 'absent' ? 'present' : prevRec?.status || 'present',
                campus: prevRec?.campus || targetUser.campus || 'Lagos Main',
                method: 'Manual',
                note: decision.reason,
              }
            } else {
              updatedRec = {
                date: targetDate,
                in: correctedTime || item.correctedIn || prevRec?.in || '08:00',
                out: prevRec?.out || null,
                status: 'present',
                campus: prevRec?.campus || targetUser.campus || 'Lagos Main',
                method: 'Manual',
                note: decision.reason,
              }
            }

            if (existingIdx >= 0) recs[existingIdx] = updatedRec
            else {
              recs.push(updatedRec)
              recs.sort((a, b) => (a.date < b.date ? -1 : 1))
            }

            if (targetDate === todayISO) {
              const todayState = ensureUserToday(db, targetUser, todayISO)
              todayState.in = updatedRec.in
              todayState.out = updatedRec.out
              todayState.late = updatedRec.status === 'late'
              todayState.status = updatedRec.out ? 'out' : updatedRec.in ? 'in' : 'none'
              todayState.method = updatedRec.method
            }
          }
        }
      } else if (rosterRow && isDeviceIssue && targetUser?.deviceRemovalRequested) {
        targetUser.deviceRemovalRequested = false
        rosterRow.flag = ''
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: approve ? 'supervisor.decision_approved' : 'supervisor.decision_rejected',
        targetType: 'exception',
        targetId: item.id,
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

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
    res.json({ ok: true, ...outcome })
  }

  app.post('/api/supervisor/exceptions/:id/decision', requireAuth, requireRole('supervisor', 'admin'), handleExceptionDecision)
  app.post('/api/supervisor/exceptions/:id/decide', requireAuth, requireRole('supervisor', 'admin'), handleExceptionDecision)

  app.get('/api/supervisor/interns/:id', requireAuth, requireRole('supervisor', 'admin'), (req, res) => {
    const { id } = req.params
    const db = loadDb()
    const intern = db.roster.find((p) => p.id === id || p.userId === id)
    if (!intern) {
      return res.status(404).json({ error: 'Intern not found' })
    }

    const user = findUserForRosterRow(db, intern)
    const records = user ? [...(db.recordsByUser?.[user.id] || [])].sort((a, b) => (a.date < b.date ? -1 : 1)) : []
    const scheduleVersions = user ? db.scheduleVersionsByUser?.[user.id] || [] : []
    const requests = (db.requests || []).filter((r) => r.personId === intern.id || (user && r.userId === user.id))
    const queueItem = (db.queue || []).find((q) => q.personId === intern.id || (user && q.userId === user.id)) || null
    const decisions = (db.decisions || []).filter((d) => d.personId === intern.id)

    const monthPrefix = isoDate(new Date()).slice(0, 7)
    const monthMins = records
      .filter((r) => r.date.startsWith(monthPrefix))
      .reduce((acc, r) => acc + durationMinutes(r.in, r.out), 0)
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
  })

  app.post('/api/supervisor/interns/:id/manual-entry', requireAuth, requireRole('supervisor', 'admin'), async (req, res) => {
    const { id } = req.params
    const body = req.body || {}
    const now = new Date()
    const todayISO = isoDate(now)
    const date = body.date ? String(body.date).trim() : todayISO
    const inTime = body.inTime ?? body.in ?? null
    const outTime = body.outTime ?? body.out ?? null
    const status = body.status || 'present'
    const note = body.note ? String(body.note).trim() : ''

    if (!['present', 'late', 'absent', 'excused'].includes(status)) {
      return res.status(400).json({ error: 'Status must be present, late, absent, or excused' })
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: 'Date must be YYYY-MM-DD' })
    }

    const outcome = await withDb((db) => {
      const intern = db.roster.find((p) => p.id === id || p.userId === id)
      if (!intern) return { errorStatus: 404, error: 'Intern not found' }

      const user = findUserForRosterRow(db, intern)
      const campus = body.campus || intern.campus || 'Lagos Main'
      const record = {
        date,
        in: status === 'absent' || status === 'excused' ? null : inTime,
        out: status === 'absent' || status === 'excused' ? null : outTime,
        status,
        campus,
        method: status === 'excused' ? 'Approved leave' : 'Manual',
        note: note || undefined,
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

      if (date === todayISO) {
        intern.status = status === 'excused' ? 'present' : status
        intern.in = record.in
        intern.out = record.out
        intern.method = 'Manual'
        intern.flag = ''

        if (user) {
          const todayState = ensureUserToday(db, user, todayISO)
          todayState.in = record.in
          todayState.out = record.out
          todayState.late = status === 'late'
          todayState.status = record.out ? 'out' : record.in ? 'in' : 'none'
          todayState.method = 'Manual'
        }
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'supervisor.manual_entry',
        targetType: 'intern',
        targetId: intern.id,
        summary: `${req.user.name} entered manual attendance for ${intern.name} on ${date} (${status})`,
        details: record,
      })

      return { record, intern }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
    res.json({ ok: true, ...outcome })
  })

  app.get('/api/supervisor/reports', requireAuth, requireRole('supervisor', 'admin'), (req, res) => {
    const db = loadDb()
    const rangeRaw = String(req.query.range || 'This week').toLowerCase()
    const campus = req.query.campus ? String(req.query.campus).trim() : 'All campuses'
    const programme = req.query.programme ? String(req.query.programme).trim() : 'All programmes'
    const fromParam = req.query.from ? String(req.query.from).trim() : null
    const toParam = req.query.to ? String(req.query.to).trim() : null

    const now = new Date()
    const todayISO = isoDate(now)
    const monday = new Date(now)
    monday.setDate(now.getDate() - dayIndex(now))

    let startISO
    let endISO = todayISO
    if (rangeRaw.includes('last')) {
      const lastMon = new Date(monday)
      lastMon.setDate(monday.getDate() - 7)
      const lastSun = new Date(monday)
      lastSun.setDate(monday.getDate() - 1)
      startISO = isoDate(lastMon)
      endISO = isoDate(lastSun)
    } else if (rangeRaw.includes('month')) {
      startISO = `${todayISO.slice(0, 7)}-01`
    } else if (rangeRaw.includes('custom') || (fromParam && toParam)) {
      startISO = fromParam || `${todayISO.slice(0, 7)}-01`
      endISO = toParam || todayISO
    } else {
      startISO = isoDate(monday)
    }

    let filteredRoster = [...db.roster]
    if (campus && campus.toLowerCase() !== 'all' && campus.toLowerCase() !== 'all campuses') {
      filteredRoster = filteredRoster.filter(
        (p) => p.campus?.toLowerCase() === campus.toLowerCase() || p.campusId?.toLowerCase() === campus.toLowerCase(),
      )
    }
    if (programme && programme.toLowerCase() !== 'all' && programme.toLowerCase() !== 'all programmes') {
      filteredRoster = filteredRoster.filter((p) => p.programme?.toLowerCase() === programme.toLowerCase())
    }

    let totalPresent = 0
    let totalLate = 0
    let totalAbsent = 0
    let totalExcused = 0
    let totalMinutes = 0
    let completeDays = 0

    const rows = filteredRoster.map((p) => {
      const user = findUserForRosterRow(db, p)
      const recs = (user ? db.recordsByUser?.[user.id] || [] : []).filter(
        (r) => r.date >= startISO && r.date <= endISO,
      )
      const daysPresent = recs.filter((r) => r.status === 'present').length
      const daysLate = recs.filter((r) => r.status === 'late').length
      const daysAbsent = recs.filter((r) => r.status === 'absent').length
      const daysExcused = recs.filter((r) => r.status === 'excused').length
      const mins = recs.reduce((acc, r) => {
        if (r.in && r.out) {
          completeDays++
          return acc + durationMinutes(r.in, r.out)
        }
        return acc
      }, 0)

      if (p.status === 'present') totalPresent++
      else if (p.status === 'late') totalLate++
      else if (p.status === 'absent') totalAbsent++
      else if (p.status === 'excused') totalExcused++
      totalMinutes += mins

      return {
        ...p,
        daysPresent,
        daysLate,
        daysAbsent,
        daysExcused,
        hoursMinutes: mins,
        hoursLabel: `${Math.floor(mins / 60)} h ${pad2(mins % 60)} m`,
        recordCount: recs.length,
      }
    })

    const expected = rows.length
    const rate = expected > 0 ? Math.round(((totalPresent + totalLate) / expected) * 100) : 0
    const summary = {
      expected,
      present: totalPresent,
      late: totalLate,
      absent: totalAbsent,
      excused: totalExcused,
      rate,
      attendanceRate: rate,
      completeDays,
      totalHours: `${Math.floor(totalMinutes / 60)} h ${pad2(totalMinutes % 60)} m`,
    }

    res.json({
      filters: { range: req.query.range || 'This week', campus, programme, from: startISO, to: endISO },
      summary,
      kpis: summary,
      rows,
    })
  })

  app.get('/api/supervisor/displays', requireAuth, requireRole('supervisor', 'admin'), (_req, res) => {
    const db = loadDb()
    const nowMs = Date.now()

    const displays = db.campuses.map((c) => {
      const d = db.displays?.[c.slug] || {
        site: c.slug,
        siteName: c.name,
        entrance: c.entrance,
        status: c.display || 'online',
        lastHeartbeatAt: new Date(nowMs).toISOString(),
        lastRotationAt: new Date(nowMs).toISOString(),
        rotationNonce: 0,
        uptimePct: 99.5,
        missedChecks: 0,
      }
      const rotMs = new Date(d.lastRotationAt || d.lastHeartbeatAt).getTime()
      const secondsSinceRotation = Math.max(0, Math.floor((nowMs - rotMs) / 1000))
      const online = (d.status || 'online') === 'online'
      const tokenPreview = online ? buildKioskToken(db, c.slug, { nowMs })?.backupCode || null : null
      const lastRotation = online
        ? secondsSinceRotation < 60
          ? `${secondsSinceRotation} s ago`
          : `${Math.floor(secondsSinceRotation / 60)} m ago`
        : new Date(d.lastHeartbeatAt || rotMs).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          })

      return {
        ...d,
        name: c.name,
        online,
        lastRotation,
        uptime: `${d.uptimePct ?? 99.5}%`,
        token: tokenPreview,
        expected: c.expected,
        present: c.present,
        late: c.late,
        absent: c.absent,
        unaccounted: c.unaccounted,
        secondsSinceRotation,
      }
    })

    res.json({ displays })
  })

  app.post('/api/supervisor/displays/:site/rotate', requireAuth, requireRole('supervisor', 'admin'), async (req, res) => {
    const { site } = req.params
    const outcome = await withDb((db) => {
      const campus = db.campuses.find((c) => c.slug === site || c.id === site)
      if (!campus) return { errorStatus: 404, error: `Unknown display site: ${site}` }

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
      display.missedChecks = 0
      db.displays[campus.slug] = display
      campus.display = 'online'

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'display.force_rotated',
        targetType: 'display',
        targetId: campus.slug,
        summary: `${req.user.name} force-rotated QR display token for ${campus.name} (nonce ${display.rotationNonce})`,
        details: { site: campus.slug, nonce: display.rotationNonce },
      })

      return { display, tokenData: buildKioskToken(db, campus.slug) }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 404).json({ error: outcome.error })
    }

    res.json({ ok: true, display: outcome.display, ...outcome.tokenData })
  })

  /* ---------------- Admin Routes ---------------- */

  app.get('/api/admin/overview', requireAuth, requireRole('admin'), (_req, res) => {
    const db = loadDb()
    const users = db.users.map(sanitizeUser)
    const displays = Object.values(db.displays || {})
    const onlineDisplays = displays.filter((d) => d.status === 'online').length
    const auditLogs = [...(db.auditLogs || [])].reverse()

    res.json({
      campuses: db.campuses,
      users,
      totals: {
        users: users.length,
        activeUsers: users.filter((u) => u.status === 'active').length,
        internees: users.filter((u) => u.role === 'internee').length,
        supervisors: users.filter((u) => u.role === 'supervisor').length,
        admins: users.filter((u) => u.role === 'admin').length,
        campuses: db.campuses.length,
        onlineDisplays,
        pendingExceptions: db.queue.length,
        totalDecisions: db.decisions.length,
        totalAuditLogs: db.auditLogs.length,
      },
      auditLogs: auditLogs.slice(0, 200),
      recentAuditLogs: auditLogs.slice(0, 20),
    })
  })

  app.post('/api/admin/users', requireAuth, requireRole('admin'), async (req, res) => {
    const { name, email, role = 'internee', campus = 'Lagos Main', programme = 'Data & Analytics', days } = req.body || {}

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Name is required' })
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Valid email is required' })
    }
    if (!VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` })
    }

    const normalized = normalizeEmail(email)

    const outcome = await withDb((db) => {
      if (db.users.some((u) => normalizeEmail(u.email) === normalized)) {
        return { errorStatus: 409, error: 'A user with that email already exists' }
      }

      const { user } = provisionUser(db, {
        email: normalized,
        name: String(name).trim(),
        role,
        campusName: campus,
        programme,
      })

      if (Array.isArray(days) && days.length >= 2 && !days.includes('Sun')) {
        const cleaned = days.filter((d) => VALID_SCHEDULE_DAYS.includes(d))
        if (cleaned.length >= 2) {
          user.days = cleaned
          const row = findRosterRowForUser(db, user)
          if (row) row.days = cleaned
        }
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'admin.user_created',
        targetType: 'user',
        targetId: user.id,
        summary: `Admin created ${role} account for ${user.name} (${user.email})`,
        details: { userId: user.id, role: user.role, campus: user.campus },
      })

      return { user: sanitizeUser(user) }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
    res.status(201).json({ ok: true, user: outcome.user })
  })

  app.patch('/api/admin/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { id } = req.params
    const { name, role, campus, programme, status, deviceApproved, deviceStatus, days } = req.body || {}

    if (role !== undefined && !VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Role must be one of: ${VALID_ROLES.join(', ')}` })
    }
    if (status !== undefined && !['active', 'disabled', 'suspended'].includes(status)) {
      return res.status(400).json({ error: "Status must be 'active', 'disabled', or 'suspended'" })
    }

    const outcome = await withDb((db) => {
      const user = db.users.find((u) => u.id === id || u.rosterId === id)
      if (!user) return { errorStatus: 404, error: 'User not found' }

      if (name !== undefined && String(name).trim()) {
        user.name = String(name).trim()
        user.firstName = user.name.split(/\s+/)[0] || user.name
        user.initials = initialsOf(user.name)
      }
      if (role !== undefined) user.role = role
      if (programme !== undefined) user.programme = String(programme).trim()
      if (status !== undefined) user.status = status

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
        const campusObj = db.campuses.find(
          (c) => c.name.toLowerCase() === String(campus).toLowerCase() || c.slug === campus,
        )
        if (!campusObj) return { errorStatus: 400, error: `Unknown campus: ${campus}` }
        user.campus = campusObj.name
        user.campusId = campusObj.slug
      }
      if (Array.isArray(days) && days.length >= 2 && !days.includes('Sun')) {
        const cleaned = days.filter((d) => VALID_SCHEDULE_DAYS.includes(d))
        if (cleaned.length >= 2) user.days = cleaned
      }

      const rosterRow = findRosterRowForUser(db, user)
      if (rosterRow) {
        rosterRow.name = user.name
        rosterRow.initials = user.initials
        rosterRow.campus = user.campus
        rosterRow.campusId = user.campusId
        rosterRow.programme = user.programme
        rosterRow.deviceApproved = user.deviceApproved
        rosterRow.days = user.days
        if (user.deviceApproved && rosterRow.flag === 'device') rosterRow.flag = ''
      }

      appendAuditLog(db, {
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'admin.user_updated',
        targetType: 'user',
        targetId: user.id,
        summary: `Admin updated user ${user.email}`,
        details: { name, role, campus, programme, status, deviceApproved },
      })

      return { user: sanitizeUser(user) }
    })

    if (outcome.error) {
      return res.status(outcome.errorStatus || 400).json({ error: outcome.error })
    }
    res.json({ ok: true, user: outcome.user })
  })

  app.get('/api/admin/audit', requireAuth, requireRole('admin'), (req, res) => {
    const db = loadDb()
    const action = req.query.action ? String(req.query.action).trim().toLowerCase() : ''
    const actor = req.query.actor ? String(req.query.actor).trim().toLowerCase() : ''
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100))

    let logs = [...(db.auditLogs || [])].reverse()
    if (action) {
      logs = logs.filter((l) => (l.action || '').toLowerCase().includes(action))
    }
    if (actor) {
      logs = logs.filter((l) => (l.actorEmail || '').toLowerCase().includes(actor))
    }

    res.json({
      auditLogs: logs.slice(0, limit),
      total: db.auditLogs.length,
    })
  })

  /* ---------------- Demo Reset ---------------- */

  app.post('/api/demo/reset', async (_req, res) => {
    await resetDatabase()
    res.json({ ok: true, resetAt: new Date().toISOString() })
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
