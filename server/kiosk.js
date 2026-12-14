import crypto from 'node:crypto'
import { WINDOW, minutesOf } from './db.js'

const DEFAULT_KIOSK_SECRET = 'ias-dev-kiosk-secret-change-in-production'
const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const GRACE_SECONDS = 15

function getKioskSecret() {
  return process.env.KIOSK_SECRET || DEFAULT_KIOSK_SECRET
}

export function signKioskToken(site, minuteIndex, nonce = 0) {
  const msg = `${site}:${minuteIndex}:${nonce}`
  return crypto
    .createHmac('sha256', getKioskSecret())
    .update(msg)
    .digest('base64url')
    .slice(0, 22)
}

export function generateBackupCode(site, minuteIndex, nonce = 0) {
  const digest = crypto
    .createHmac('sha256', getKioskSecret())
    .update(`backup:${site}:${minuteIndex}:${nonce}`)
    .digest()
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += BACKUP_ALPHABET[digest[i] % BACKUP_ALPHABET.length]
  }
  return code
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8')
  const bufB = Buffer.from(String(b || ''), 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function resolveWindowState(nowMin) {
  const openMin = minutesOf(WINDOW.open)
  const closeMin = minutesOf(WINDOW.close)
  const checkoutMin = minutesOf(WINDOW.checkout)
  const lateAfterMin = minutesOf(WINDOW.lateAfter)

  let phase = 'closed'
  if (nowMin < openMin) phase = 'before'
  else if (nowMin <= closeMin) phase = 'open'
  else if (nowMin >= checkoutMin) phase = 'checkout'

  return {
    ...WINDOW,
    phase,
    canCheckIn: nowMin >= openMin && nowMin <= closeMin,
    canCheckOut: nowMin >= checkoutMin,
    isLateNow: nowMin > lateAfterMin,
  }
}

export function buildKioskToken(db, siteSlug = 'lagos-main', { nowMs = Date.now(), clockOverride = null } = {}) {
  const campus = db.campuses.find((c) => c.slug === siteSlug || c.id === siteSlug)
  if (!campus) return null

  const display = db.displays?.[campus.slug] || {
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance,
    status: campus.display || 'online',
    rotationNonce: 0,
  }

  const epochSec = Math.floor(nowMs / 1000)
  const minuteIndex = Math.floor(epochSec / 60)
  const expiresIn = 60 - (epochSec % 60)
  const nonce = Number(display.rotationNonce || 0)

  const sig = signKioskToken(campus.slug, minuteIndex, nonce)
  const backupCode = generateBackupCode(campus.slug, minuteIndex, nonce)
  const payload = `https://attendance.ias.example/c?site=${encodeURIComponent(campus.slug)}&m=${minuteIndex}&n=${nonce}&sig=${encodeURIComponent(sig)}`

  let nowMin
  if (clockOverride === 'early') nowMin = minutesOf('07:12')
  else if (clockOverride === 'morning') nowMin = minutesOf('08:12')
  else if (clockOverride === 'evening') nowMin = minutesOf('16:42')
  else {
    const d = new Date(nowMs)
    nowMin = d.getHours() * 60 + d.getMinutes()
  }

  return {
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance || 'Main entrance',
    token: sig,
    backupCode,
    minuteIndex,
    nonce,
    sig,
    expiresIn,
    payload,
    status: display.status || 'online',
    window: resolveWindowState(nowMin),
  }
}

export function parseQrPayload(qrPayload) {
  if (!qrPayload) return null
  if (typeof qrPayload === 'object') {
    const site = qrPayload.site
    const minuteIndex = Number(qrPayload.minuteIndex ?? qrPayload.m)
    const nonce = Number(qrPayload.nonce ?? qrPayload.n ?? 0)
    const sig = qrPayload.sig || qrPayload.t
    if (site && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
      return { site: String(site), minuteIndex, nonce, sig: String(sig) }
    }
    return null
  }

  const raw = String(qrPayload).trim()
  if (!raw) return null

  if (raw.startsWith('{')) {
    try {
      return parseQrPayload(JSON.parse(raw))
    } catch {
      return null
    }
  }

  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      const url = new URL(raw)
      const site = url.searchParams.get('site')
      const mRaw = url.searchParams.get('m')
      const nRaw = url.searchParams.get('n') ?? '0'
      const sig = url.searchParams.get('sig') || url.searchParams.get('t')
      const minuteIndex = Number(mRaw)
      const nonce = Number(nRaw)
      if (site && mRaw !== null && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
        return { site, minuteIndex, nonce, sig }
      }
      return null
    } catch {
      return null
    }
  }

  // Compact colon format: site:minuteIndex:nonce:sig
  const parts = raw.split(':')
  if (parts.length === 4) {
    const [site, mRaw, nRaw, sig] = parts
    const minuteIndex = Number(mRaw)
    const nonce = Number(nRaw)
    if (site && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
      return { site, minuteIndex, nonce, sig }
    }
  }

  return null
}

export function verifyScanCredential({ qrPayload, backupCode, siteHint, db, nowMs = Date.now() }) {
  const epochSec = Math.floor(nowMs / 1000)
  const currentMinute = Math.floor(epochSec / 60)
  const secInMinute = epochSec % 60
  const inGracePeriod = secInMinute < GRACE_SECONDS

  if (qrPayload) {
    const parsed = parseQrPayload(qrPayload)
    if (!parsed) {
      return { valid: false, reason: 'invalid' }
    }

    const campus = db.campuses.find((c) => c.slug === parsed.site || c.id === parsed.site)
    if (!campus) {
      return { valid: false, reason: 'invalid' }
    }

    const display = db.displays?.[campus.slug]
    const currentNonce = Number(display?.rotationNonce || 0)

    // Verify HMAC signature against the claimed (site, minuteIndex, nonce)
    const expectedSig = signKioskToken(campus.slug, parsed.minuteIndex, parsed.nonce)
    if (!timingSafeEqualStr(parsed.sig, expectedSig)) {
      return { valid: false, reason: 'invalid' }
    }

    // Genuine token — check if force-rotated or outside current minute + 15s grace window
    if (parsed.nonce !== currentNonce) {
      return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
    }

    if (display?.status === 'offline') {
      return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
    }

    const isCurrent = parsed.minuteIndex === currentMinute
    const isGrace = inGracePeriod && parsed.minuteIndex === currentMinute - 1
    if (!isCurrent && !isGrace) {
      return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
    }

    return {
      valid: true,
      method: 'QR scan',
      site: campus.slug,
      campusName: campus.name,
      minuteIndex: parsed.minuteIndex,
      nonce: parsed.nonce,
      withinGrace: isGrace,
    }
  }

  if (backupCode) {
    const clean = String(backupCode).toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (clean.length !== 6) {
      return { valid: false, reason: 'invalid' }
    }

    const candidateCampuses = siteHint
      ? db.campuses.filter((c) => c.slug === siteHint || c.id === siteHint || c.name === siteHint)
      : db.campuses

    for (const campus of candidateCampuses) {
      const display = db.displays?.[campus.slug]
      const currentNonce = Number(display?.rotationNonce || 0)

      const curCode = generateBackupCode(campus.slug, currentMinute, currentNonce)
      if (timingSafeEqualStr(clean, curCode)) {
        if (display?.status === 'offline') {
          return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
        }
        return {
          valid: true,
          method: 'Backup code',
          site: campus.slug,
          campusName: campus.name,
          minuteIndex: currentMinute,
          nonce: currentNonce,
          withinGrace: false,
        }
      }

      const prevCode = generateBackupCode(campus.slug, currentMinute - 1, currentNonce)
      if (timingSafeEqualStr(clean, prevCode)) {
        if (!inGracePeriod || display?.status === 'offline') {
          return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
        }
        return {
          valid: true,
          method: 'Backup code',
          site: campus.slug,
          campusName: campus.name,
          minuteIndex: currentMinute - 1,
          nonce: currentNonce,
          withinGrace: true,
        }
      }

      // Check recent older minutes or prior nonces so expired backup codes report 'expired' instead of 'invalid'
      for (let mOffset = 2; mOffset <= 5; mOffset++) {
        if (timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute - mOffset, currentNonce))) {
          return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
        }
      }
      for (let n = Math.max(0, currentNonce - 3); n < currentNonce; n++) {
        if (
          timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute, n)) ||
          timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute - 1, n))
        ) {
          return { valid: false, reason: 'expired', site: campus.slug, campusName: campus.name }
        }
      }
    }

    return { valid: false, reason: 'invalid' }
  }

  return { valid: false, reason: 'invalid' }
}

export function recordDisplayHeartbeat(db, siteSlug = 'lagos-main', status = 'online', now = new Date()) {
  const campus = db.campuses.find((c) => c.slug === siteSlug || c.id === siteSlug)
  if (!campus) return null

  const normalizedStatus = ['online', 'offline', 'before', 'closed'].includes(status) ? status : 'online'
  const nowISO = now.toISOString()

  if (!db.displays) db.displays = {}
  const prev = db.displays[campus.slug] || {
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance,
    rotationNonce: 0,
    uptimePct: 99.9,
    missedChecks: 0,
    lastRotationAt: nowISO,
  }

  const next = {
    ...prev,
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance,
    status: normalizedStatus,
    lastHeartbeatAt: nowISO,
    missedChecks: normalizedStatus === 'offline' ? Number(prev.missedChecks || 0) + 1 : 0,
  }
  if (normalizedStatus === 'online' && prev.status === 'offline') {
    next.lastRotationAt = nowISO
  }

  db.displays[campus.slug] = next
  campus.display = normalizedStatus === 'offline' ? 'offline' : 'online'
  return next
}
