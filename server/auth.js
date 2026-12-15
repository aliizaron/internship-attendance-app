import crypto from 'node:crypto'

const DEFAULT_JWT_SECRET = 'ias-dev-jwt-secret-change-in-production'
const OTP_TTL_MS = 10 * 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const OTP_RATE_WINDOW_MS = 60 * 60 * 1000
const OTP_LOCKOUT_MS = 30 * 60 * 1000
const SCAN_RATE_WINDOW_MS = 60 * 60 * 1000
const SCAN_RATE_MAX_PER_HOUR = 10

export const DEMO_OTP_CODE = '482913'

function getJwtSecret() {
  return process.env.JWT_SECRET || DEFAULT_JWT_SECRET
}

export function isDemoMode() {
  return !process.env.GOOGLE_CLIENT_ID
}

export function getGoogleClientId() {
  return process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || null
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  return buf.toString('base64url')
}

function base64UrlDecode(str) {
  return Buffer.from(str, 'base64url').toString('utf8')
}

export function signJwt(user, expiresInSeconds = 60 * 60 * 24 * 7) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      role: user.role,
      campusId: user.campusId || null,
      iat: now,
      exp: now + expiresInSeconds,
    }),
  )
  const data = `${header}.${payload}`
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(data)
    .digest('base64url')
  return `${data}.${sig}`
}

export function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerB64, payloadB64, sigB64] = parts
  if (!headerB64 || !payloadB64 || !sigB64) return null

  let header
  let payload
  try {
    header = JSON.parse(base64UrlDecode(headerB64))
    payload = JSON.parse(base64UrlDecode(payloadB64))
  } catch {
    return null
  }

  if (header?.alg !== 'HS256' || header?.typ !== 'JWT') return null

  const expectedSig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${headerB64}.${payloadB64}`)
    .digest()

  let actualSig
  try {
    actualSig = Buffer.from(sigB64, 'base64url')
  } catch {
    return null
  }

  if (actualSig.length !== expectedSig.length) return null
  if (!crypto.timingSafeEqual(actualSig, expectedSig)) return null

  const now = Math.floor(Date.now() / 1000)
  if (typeof payload.exp === 'number' && payload.exp < now) return null
  if (!payload.sub) return null

  return payload
}

export function extractBearerToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim()
  }
  const fallback = req.headers?.['x-auth-token']
  if (typeof fallback === 'string' && fallback.trim()) return fallback.trim()
  const cookieHeader = req.headers?.cookie
  if (typeof cookieHeader === 'string' && cookieHeader.includes('ias_token=')) {
    const match = cookieHeader.match(/(?:^|;\s*)ias_token=([^;]+)/)
    if (match?.[1]) return decodeURIComponent(match[1])
  }
  return null
}

export function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase()
}

export async function verifyGoogleIdToken(credential) {
  if (!credential || typeof credential !== 'string') {
    throw new Error('Missing Google credential')
  }
  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
  const res = await fetch(url, { method: 'GET' })
  if (!res.ok) {
    throw new Error('Google ID token verification failed')
  }
  const data = await res.json()
  if (!data || !data.email) {
    throw new Error('Google token missing email')
  }
  const verified = data.email_verified === true || data.email_verified === 'true'
  if (!verified) {
    throw new Error('Google account email is not verified')
  }
  const expectedClientId = getGoogleClientId()
  if (process.env.GOOGLE_CLIENT_ID && data.aud !== process.env.GOOGLE_CLIENT_ID) {
    throw new Error('Google token audience mismatch')
  }
  if (expectedClientId && data.aud && data.aud !== expectedClientId) {
    throw new Error('Google token audience mismatch')
  }

  return {
    sub: data.sub,
    email: normalizeEmail(data.email),
    name:
      data.name ||
      [data.given_name, data.family_name].filter(Boolean).join(' ') ||
      data.email.split('@')[0],
    firstName: data.given_name || (data.name ? data.name.split(' ')[0] : null),
    picture: data.picture || null,
    emailVerified: true,
  }
}

function getOtpRateEntry(db, email, nowMs) {
  if (!db.rateLimits) db.rateLimits = { otp: {}, scan: {} }
  if (!db.rateLimits.otp) db.rateLimits.otp = {}
  const prev = db.rateLimits.otp[email] || { attempts: [], lockedUntil: null }
  const attempts = (prev.attempts || []).filter((ts) => nowMs - ts < OTP_RATE_WINDOW_MS)
  const lockedUntil = prev.lockedUntil && prev.lockedUntil > nowMs ? prev.lockedUntil : null
  const entry = { attempts, lockedUntil }
  db.rateLimits.otp[email] = entry
  return entry
}

export function checkOtpRateLimit(db, rawEmail, nowMs = Date.now()) {
  const email = normalizeEmail(rawEmail)
  const entry = getOtpRateEntry(db, email, nowMs)
  if (entry.lockedUntil && entry.lockedUntil > nowMs) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.lockedUntil - nowMs) / 1000))
    return {
      allowed: false,
      lockedUntil: new Date(entry.lockedUntil).toISOString(),
      retryAfterSec,
      error: 'Too many OTP attempts. Locked for 30 minutes.',
    }
  }
  if (entry.attempts.length >= OTP_MAX_ATTEMPTS) {
    entry.lockedUntil = nowMs + OTP_LOCKOUT_MS
    return {
      allowed: false,
      lockedUntil: new Date(entry.lockedUntil).toISOString(),
      retryAfterSec: Math.ceil(OTP_LOCKOUT_MS / 1000),
      error: 'Too many OTP attempts. Locked for 30 minutes.',
    }
  }
  return {
    allowed: true,
    attemptsUsed: entry.attempts.length,
    remaining: Math.max(0, OTP_MAX_ATTEMPTS - entry.attempts.length),
  }
}

export function recordOtpAttempt(db, rawEmail, nowMs = Date.now()) {
  const email = normalizeEmail(rawEmail)
  const entry = getOtpRateEntry(db, email, nowMs)
  entry.attempts.push(nowMs)
  if (entry.attempts.length >= OTP_MAX_ATTEMPTS) {
    entry.lockedUntil = nowMs + OTP_LOCKOUT_MS
  }
  return entry
}

export function clearOtpRateLimit(db, rawEmail) {
  const email = normalizeEmail(rawEmail)
  if (db.rateLimits?.otp?.[email]) {
    delete db.rateLimits.otp[email]
  }
}

export function checkAndRecordScanRateLimit(db, userId, nowMs = Date.now(), { bypass = false } = {}) {
  if (bypass) {
    return { allowed: true, attemptsLastHour: 0, attemptsLastMinute: 0, rapidRepeat: false }
  }
  if (!db.rateLimits) db.rateLimits = { otp: {}, scan: {} }
  if (!db.rateLimits.scan) db.rateLimits.scan = {}

  const recentHour = (db.rateLimits.scan[userId] || []).filter(
    (ts) => nowMs - ts < SCAN_RATE_WINDOW_MS,
  )
  if (recentHour.length >= SCAN_RATE_MAX_PER_HOUR) {
    db.rateLimits.scan[userId] = recentHour
    return {
      allowed: false,
      status: 429,
      attemptsLastHour: recentHour.length,
      error: 'Too many scan attempts this hour (limit 10/hr). Please wait or ask your supervisor.',
    }
  }

  recentHour.push(nowMs)
  db.rateLimits.scan[userId] = recentHour
  const attemptsLastMinute = recentHour.filter((ts) => nowMs - ts <= 60 * 1000).length
  return {
    allowed: true,
    attemptsLastHour: recentHour.length,
    attemptsLastMinute,
    rapidRepeat: attemptsLastMinute > 3,
  }
}

export function createOtpChallenge(db, rawEmail, nowMs = Date.now()) {
  const email = normalizeEmail(rawEmail)
  const code = String(crypto.randomInt(100000, 1000000))
  if (!db.otpChallenges) db.otpChallenges = {}
  db.otpChallenges[email] = {
    code,
    expiresAt: nowMs + OTP_TTL_MS,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    createdAt: new Date(nowMs).toISOString(),
  }
  return {
    email,
    code,
    expiresAt: db.otpChallenges[email].expiresAt,
    ttlSeconds: OTP_TTL_MS / 1000,
  }
}

export function verifyOtpChallenge(
  db,
  rawEmail,
  rawCode,
  { demoMode = isDemoMode(), nowMs = Date.now() } = {},
) {
  const email = normalizeEmail(rawEmail)
  const code = String(rawCode || '').replace(/\s+/g, '')
  if (!db.otpChallenges) db.otpChallenges = {}

  const rateStatus = checkOtpRateLimit(db, email, nowMs)
  if (!rateStatus.allowed) {
    return {
      ok: false,
      status: 429,
      attemptsLeft: 0,
      lockedUntil: rateStatus.lockedUntil,
      error: rateStatus.error,
    }
  }

  let challenge = db.otpChallenges[email]

  if (demoMode && code === DEMO_OTP_CODE) {
    if (challenge && challenge.attempts >= (challenge.maxAttempts || OTP_MAX_ATTEMPTS)) {
      return {
        ok: false,
        status: 429,
        attemptsLeft: 0,
        error: 'Too many incorrect attempts. Locked for 30 minutes.',
      }
    }
    if (challenge && nowMs > challenge.expiresAt) {
      delete db.otpChallenges[email]
      return {
        ok: false,
        status: 400,
        attemptsLeft: 0,
        error: 'That code has expired. Request a new one.',
      }
    }
    delete db.otpChallenges[email]
    clearOtpRateLimit(db, email)
    return { ok: true, email, usedDemoCode: true }
  }

  if (!challenge) {
    challenge = {
      code: null,
      expiresAt: nowMs + OTP_TTL_MS,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      createdAt: new Date(nowMs).toISOString(),
    }
    db.otpChallenges[email] = challenge
  }

  const maxAttempts = challenge.maxAttempts || OTP_MAX_ATTEMPTS
  if (challenge.attempts >= maxAttempts) {
    recordOtpAttempt(db, email, nowMs)
    return {
      ok: false,
      status: 429,
      attemptsLeft: 0,
      error: 'Too many incorrect attempts. Locked for 30 minutes.',
    }
  }

  if (nowMs > challenge.expiresAt) {
    delete db.otpChallenges[email]
    return {
      ok: false,
      status: 400,
      attemptsLeft: 0,
      error: 'That code has expired. Request a new one.',
    }
  }

  if (!challenge.code || !/^\d{6}$/.test(code) || !timingSafeEqualStr(code, challenge.code)) {
    challenge.attempts += 1
    const rateEntry = recordOtpAttempt(db, email, nowMs)
    const left = Math.max(0, maxAttempts - challenge.attempts)
    const locked = Boolean(rateEntry.lockedUntil && rateEntry.lockedUntil > nowMs)
    return {
      ok: false,
      status: locked || left === 0 ? 429 : 400,
      attemptsLeft: left,
      error:
        locked || left === 0
          ? 'Too many incorrect attempts. Locked for 30 minutes.'
          : `That code is incorrect. ${left} attempt${left === 1 ? '' : 's'} left.`,
    }
  }

  delete db.otpChallenges[email]
  clearOtpRateLimit(db, email)
  return { ok: true, email, usedDemoCode: false }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8')
  const bufB = Buffer.from(String(b), 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}
