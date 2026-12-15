import crypto from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'

const DEFAULT_JWT_SECRET = 'ias-dev-jwt-secret-change-in-production'
const OTP_TTL_MS = 10 * 60 * 1000
const OTP_MAX_ATTEMPTS = 5
const OTP_RATE_WINDOW_MS = 60 * 60 * 1000
const OTP_LOCKOUT_MS = 30 * 60 * 1000
const SCAN_RATE_WINDOW_MS = 60 * 60 * 1000
const SCAN_RATE_MAX_PER_HOUR = 10
const SMTP_TIMEOUT_MS = 2500

let warnedDefaultJwtSecret = false

function getJwtSecret() {
  const secret = process.env.JWT_SECRET
  if (secret && secret.trim()) return secret.trim()
  if (process.env.NODE_ENV === 'production' && !warnedDefaultJwtSecret) {
    warnedDefaultJwtSecret = true
    console.warn('[IAS Auth] Warning: JWT_SECRET is not set in production; using fallback secret.')
  }
  return DEFAULT_JWT_SECRET
}

export function getGoogleClientId() {
  return process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || null
}

export function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim()
  if (!host) return null
  const portNum = Number(process.env.SMTP_PORT || 587)
  const port = Number.isFinite(portNum) && portNum > 0 ? portNum : 587
  const user = (process.env.SMTP_USER || '').trim()
  const pass = process.env.SMTP_PASS || ''
  const from = (process.env.SMTP_FROM || user || 'no-reply@ias.local').trim()
  return { host, port, user, pass, from }
}

export function isSmtpConfigured() {
  return Boolean(getSmtpConfig())
}

function extractBareEmail(address) {
  const cleaned = String(address || '').replace(/[\r\n]+/g, ' ').trim()
  const match = cleaned.match(/<([^>]+)>/)
  return (match ? match[1] : cleaned).trim()
}

function createSmtpReader(socket) {
  let buffer = ''
  const waiters = []
  let closedErr = null

  const flush = () => {
    while (waiters.length > 0) {
      const lines = buffer.split('\r\n')
      // Walk complete lines to find final response line (code followed by space)
      let consumedChars = 0
      let completeCode = null
      const collected = []

      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]
        consumedChars += line.length + 2
        collected.push(line)
        if (/^\d{3} /.test(line)) {
          completeCode = Number(line.slice(0, 3))
          break
        }
      }

      if (completeCode !== null) {
        buffer = buffer.slice(consumedChars)
        const waiter = waiters.shift()
        waiter.resolve({ code: completeCode, text: collected.join('\n') })
      } else {
        break
      }
    }
  }

  const onData = (chunk) => {
    buffer += chunk.toString('utf8')
    flush()
  }
  const onError = (err) => {
    closedErr = err
    while (waiters.length > 0) waiters.shift().reject(err)
  }
  const onClose = () => {
    closedErr = closedErr || new Error('SMTP connection closed')
    while (waiters.length > 0) waiters.shift().reject(closedErr)
  }

  socket.on('data', onData)
  socket.on('error', onError)
  socket.on('close', onClose)

  return {
    readResponse() {
      if (closedErr) return Promise.reject(closedErr)
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject })
        flush()
      })
    },
    detach() {
      socket.off('data', onData)
      socket.off('error', onError)
      socket.off('close', onClose)
    },
  }
}

async function sendSmtpRaw(cfg, { to, subject, text }) {
  const fromHeader = cfg.from.replace(/[\r\n]+/g, ' ').trim()
  const fromAddr = extractBareEmail(fromHeader)
  const toAddr = extractBareEmail(to)

  let socket =
    cfg.port === 465
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.connect({ host: cfg.host, port: cfg.port })

  let reader = createSmtpReader(socket)

  const sendCmd = async (cmd, expectedCodes) => {
    socket.write(`${cmd}\r\n`)
    const res = await reader.readResponse()
    if (!expectedCodes.includes(res.code)) {
      throw new Error(`SMTP error ${res.code} on ${cmd.split(' ')[0]}: ${res.text}`)
    }
    return res
  }

  try {
    await new Promise((resolve, reject) => {
      const event = cfg.port === 465 ? 'secureConnect' : 'connect'
      socket.once(event, resolve)
      socket.once('error', reject)
    })

    const greeting = await reader.readResponse()
    if (greeting.code !== 220) {
      throw new Error(`Unexpected SMTP greeting ${greeting.code}`)
    }

    let ehlo = await sendCmd('EHLO localhost', [250])
    if (cfg.port !== 465 && /\bSTARTTLS\b/i.test(ehlo.text)) {
      await sendCmd('STARTTLS', [220])
      reader.detach()
      socket = tls.connect({ socket, servername: cfg.host })
      reader = createSmtpReader(socket)
      await new Promise((resolve, reject) => {
        socket.once('secureConnect', resolve)
        socket.once('error', reject)
      })
      ehlo = await sendCmd('EHLO localhost', [250])
    }

    if (cfg.user && cfg.pass) {
      if (/\bPLAIN\b/i.test(ehlo.text) || !/\bLOGIN\b/i.test(ehlo.text)) {
        const token = Buffer.from(`\0${cfg.user}\0${cfg.pass}`, 'utf8').toString('base64')
        await sendCmd(`AUTH PLAIN ${token}`, [235])
      } else {
        await sendCmd('AUTH LOGIN', [334])
        await sendCmd(Buffer.from(cfg.user, 'utf8').toString('base64'), [334])
        await sendCmd(Buffer.from(cfg.pass, 'utf8').toString('base64'), [235])
      }
    }

    await sendCmd(`MAIL FROM:<${fromAddr}>`, [250])
    await sendCmd(`RCPT TO:<${toAddr}>`, [250, 251])
    await sendCmd('DATA', [354])

    const stuffedBody = String(text || '')
      .replace(/\r?\n/g, '\r\n')
      .replace(/^\./gm, '..')
    const message = [
      `From: ${fromHeader}`,
      `To: ${toAddr}`,
      `Subject: ${String(subject || '').replace(/[\r\n]+/g, ' ')}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      stuffedBody,
      '.',
    ].join('\r\n')

    socket.write(`${message}\r\n`)
    const dataRes = await reader.readResponse()
    if (dataRes.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataRes.code}): ${dataRes.text}`)
    }
    await sendCmd('QUIT', [221, 250]).catch(() => {})
  } finally {
    reader.detach()
    socket.destroy()
  }
}

export async function sendOtpEmail({ email, code, ttlSeconds = 600 }) {
  const cfg = getSmtpConfig()
  if (!cfg) return { sent: false, reason: 'smtp_unconfigured' }

  const ttlMin = Math.max(1, Math.round(ttlSeconds / 60))
  const subject = 'Your verification code'
  const text = [
    `Your 6-digit verification code is: ${code}`,
    '',
    `This code expires in ${ttlMin} minutes.`,
    'If you did not request this code, you can ignore this email.',
  ].join('\n')

  let timer = null
  try {
    await Promise.race([
      sendSmtpRaw(cfg, { to: email, subject, text }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('SMTP delivery timed out')), SMTP_TIMEOUT_MS)
        timer.unref?.()
      }),
    ])
    return { sent: true }
  } catch (err) {
    console.warn(`[IAS SMTP] Failed to deliver OTP email to ${email}: ${err.message}`)
    return { sent: false, reason: 'smtp_error', error: err.message }
  } finally {
    if (timer) clearTimeout(timer)
  }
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

export function checkAndRecordScanRateLimit(db, userId, nowMs = Date.now()) {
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
  { nowMs = Date.now() } = {},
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
  return { ok: true, email }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), 'utf8')
  const bufB = Buffer.from(String(b), 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.')
  }
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${hash}`
}

export function verifyPassword(password, storedHash) {
  if (
    typeof password !== 'string' ||
    !password ||
    typeof storedHash !== 'string' ||
    !storedHash
  ) {
    return false
  }
  const parts = storedHash.split('$')
  if (parts.length !== 3) return false
  const [scheme, salt, hashHex] = parts
  if (scheme !== 'scrypt' || !salt || !hashHex) return false
  if (!/^[0-9a-f]+$/i.test(hashHex) || hashHex.length % 2 !== 0) return false
  try {
    const expectedBuf = Buffer.from(hashHex, 'hex')
    if (expectedBuf.length === 0) return false
    const derivedBuf = crypto.scryptSync(password, salt, expectedBuf.length)
    if (derivedBuf.length !== expectedBuf.length) return false
    return crypto.timingSafeEqual(derivedBuf, expectedBuf)
  } catch {
    return false
  }
}
