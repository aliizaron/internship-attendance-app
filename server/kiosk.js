import crypto from 'node:crypto'
import {
  WINDOW,
  addNotification,
  appendAuditLog,
  getEffectiveConfig,
  getOrCreateSession,
  isoDate,
  minutesOf,
  resolveCampus,
} from './db.js'

const DEFAULT_KIOSK_SECRET = 'ias-dev-kiosk-secret-change-in-production'
const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function getKioskSecret() {
  return process.env.KIOSK_SECRET || DEFAULT_KIOSK_SECRET
}

function getDailySecret(dateISO, siteSlug) {
  return crypto
    .createHmac('sha256', getKioskSecret())
    .update(`daily:${dateISO}:${siteSlug}`)
    .digest()
}

export function signKioskToken(site, minuteIndex, nonce = 0) {
  const msg = `${site}:${minuteIndex}:${nonce}`
  return crypto
    .createHmac('sha256', getKioskSecret())
    .update(msg)
    .digest('base64url')
    .slice(0, 22)
}

export function signT1Token(id, sessionId, issuedAtEpoch, dateISO, siteSlug) {
  const dailySecret = getDailySecret(dateISO, siteSlug)
  return crypto
    .createHmac('sha256', dailySecret)
    .update(`${id}|${sessionId}|${issuedAtEpoch}`)
    .digest('base64url')
}

export function generateBackupCodeFromId(id, dateISO, siteSlug) {
  const dailySecret = getDailySecret(dateISO, siteSlug)
  const digest = crypto.createHmac('sha256', dailySecret).update(`backup|${id}`).digest()
  let code = ''
  for (let i = 0; i < 6; i++) {
    code += BACKUP_ALPHABET[digest[i] % BACKUP_ALPHABET.length]
  }
  return code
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

export function resolveWindowState(nowMin, cfg = null) {
  const openStr = cfg?.windowOpen || WINDOW.open
  const closeStr = cfg?.windowClose || WINDOW.close
  const checkoutStr = cfg?.checkoutOpen || WINDOW.checkout
  const lateAfterStr = cfg?.lateAfter || WINDOW.lateAfter

  const openMin = minutesOf(openStr)
  const closeMin = minutesOf(closeStr)
  const checkoutMin = minutesOf(checkoutStr)
  const lateAfterMin = minutesOf(lateAfterStr)

  let phase = 'closed'
  if (nowMin < openMin) phase = 'before'
  else if (nowMin <= closeMin) phase = 'open'
  else if (nowMin >= checkoutMin) phase = 'checkout'

  return {
    open: openStr,
    close: closeStr,
    checkout: checkoutStr,
    lateAfter: lateAfterStr,
    sessionClose: cfg?.sessionClose || '17:00',
    phase,
    canCheckIn: nowMin >= openMin && nowMin <= closeMin,
    canCheckOut: nowMin >= checkoutMin,
    isLateNow: nowMin > lateAfterMin,
  }
}

function pruneOldTokens(db, nowMs) {
  if (!Array.isArray(db.kioskTokens)) {
    db.kioskTokens = []
    return
  }
  const cutoff = nowMs - 24 * 60 * 60 * 1000
  if (db.kioskTokens.length > 500) {
    db.kioskTokens = db.kioskTokens
      .filter((t) => (t.expiresAtMs || 0) >= cutoff)
      .slice(-500)
  }
}

export function buildKioskToken(
  db,
  siteSlug = 'lagos-main',
  { nowMs = Date.now(), clockOverride = null, host = 'attendance.ias.example', forceNew = false } = {},
) {
  const campus = resolveCampus(db, siteSlug)
  if (!campus) return null

  const now = new Date(nowMs)
  const dateISO = isoDate(now)
  const cfg = getEffectiveConfig(db, campus.slug)
  const tokenLifetimeSec = Math.max(15, Number(cfg.tokenLifetimeSec || 60))

  if (!db.displays) db.displays = {}
  const display = db.displays[campus.slug] || {
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance,
    status: campus.display || 'online',
    rotationNonce: 0,
  }

  let clockNow = now
  let nowMin = now.getHours() * 60 + now.getMinutes()
  if (clockOverride === 'early') nowMin = minutesOf('07:12')
  else if (clockOverride === 'morning') nowMin = minutesOf('08:12')
  else if (clockOverride === 'evening') nowMin = minutesOf('16:42')
  if (clockOverride) {
    clockNow = new Date(nowMs)
    clockNow.setHours(Math.floor(nowMin / 60), nowMin % 60, 0, 0)
  }

  const session = getOrCreateSession(db, campus.slug, dateISO, clockNow)
  const currentNonce = Number(display.rotationNonce || 0)
  if (!Array.isArray(db.kioskTokens)) db.kioskTokens = []

  let tokenRec = null
  if (!forceNew) {
    tokenRec = [...db.kioskTokens]
      .reverse()
      .find(
        (t) =>
          t.site === campus.slug &&
          t.sessionId === session.id &&
          Number(t.rotationNonce || 0) === currentNonce &&
          !t.revokedAt &&
          Number(t.expiresAtMs || 0) > nowMs + 1000,
      )
  }

  if (!tokenRec) {
    const id = crypto.randomBytes(16).toString('base64url')
    const issuedAtEpoch = Math.floor(nowMs / 1000)
    const sig = signT1Token(id, session.id, issuedAtEpoch, dateISO, campus.slug)
    const token = `t1.${id}.${sig}`
    const backupCode = generateBackupCodeFromId(id, dateISO, campus.slug)
    const expiresAtMs = (issuedAtEpoch + tokenLifetimeSec) * 1000
    tokenRec = {
      id,
      token,
      site: campus.slug,
      campusName: campus.name,
      sessionId: session.id,
      date: dateISO,
      rotationNonce: currentNonce,
      issuedAtEpoch,
      issuedAt: new Date(issuedAtEpoch * 1000).toISOString(),
      expiresAtMs,
      expires_at: new Date(expiresAtMs).toISOString(),
      backupCode,
      revokedAt: null,
      revokedBy: null,
    }
    db.kioskTokens.push(tokenRec)
    pruneOldTokens(db, nowMs)
  }

  const expiresIn = Math.max(1, Math.ceil((tokenRec.expiresAtMs - nowMs) / 1000))
  const deepLink = `https://${host}/#/scan?t=${encodeURIComponent(tokenRec.token)}`

  return {
    tokenId: tokenRec.id,
    site: campus.slug,
    siteName: campus.name,
    entrance: campus.entrance || 'Main entrance',
    token: tokenRec.token,
    deepLink,
    payload: deepLink,
    backupCode: tokenRec.backupCode,
    expires_at: tokenRec.expires_at,
    expiresAt: tokenRec.expires_at,
    expiresIn,
    nonce: currentNonce,
    sessionId: session.id,
    sessionState: session.state,
    status: display.status || 'online',
    window: resolveWindowState(nowMin, cfg),
  }
}

function parseT1TokenString(str) {
  if (!str || typeof str !== 'string') return null
  const trimmed = str.trim()
  const parts = trimmed.split('.')
  if (parts.length !== 3 || parts[0] !== 't1' || !parts[1] || !parts[2]) return null
  return { kind: 't1', id: parts[1], sig: parts[2], raw: trimmed }
}

export function parseQrPayload(qrPayload) {
  if (!qrPayload) return null
  if (typeof qrPayload === 'object') {
    if (qrPayload.t || qrPayload.token) {
      const parsedT1 = parseT1TokenString(String(qrPayload.t || qrPayload.token))
      if (parsedT1) return parsedT1
    }
    const site = qrPayload.site
    const minuteIndex = Number(qrPayload.minuteIndex ?? qrPayload.m)
    const nonce = Number(qrPayload.nonce ?? qrPayload.n ?? 0)
    const sig = qrPayload.sig || qrPayload.t
    if (site && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
      return { kind: 'legacy', site: String(site), minuteIndex, nonce, sig: String(sig) }
    }
    return null
  }

  const raw = String(qrPayload).trim()
  if (!raw) return null

  const directT1 = parseT1TokenString(raw)
  if (directT1) return directT1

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
      // Check hash route params e.g. https://host/#/scan?t=t1...
      if (url.hash && url.hash.includes('?')) {
        const hashQuery = url.hash.slice(url.hash.indexOf('?') + 1)
        const hashParams = new URLSearchParams(hashQuery)
        const ht = hashParams.get('t') || hashParams.get('token')
        const parsedHashT1 = parseT1TokenString(ht)
        if (parsedHashT1) return parsedHashT1
      }
      // Check standard query param ?t=t1...
      const qt = url.searchParams.get('t') || url.searchParams.get('token')
      const parsedQueryT1 = parseT1TokenString(qt)
      if (parsedQueryT1) return parsedQueryT1

      // Legacy URL format
      const site = url.searchParams.get('site')
      const mRaw = url.searchParams.get('m')
      const nRaw = url.searchParams.get('n') ?? '0'
      const sig = url.searchParams.get('sig') || url.searchParams.get('t')
      const minuteIndex = Number(mRaw)
      const nonce = Number(nRaw)
      if (site && mRaw !== null && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
        return { kind: 'legacy', site, minuteIndex, nonce, sig }
      }
      return null
    } catch {
      return null
    }
  }

  const parts = raw.split(':')
  if (parts.length === 4) {
    const [site, mRaw, nRaw, sig] = parts
    const minuteIndex = Number(mRaw)
    const nonce = Number(nRaw)
    if (site && Number.isInteger(minuteIndex) && Number.isInteger(nonce) && sig) {
      return { kind: 'legacy', site, minuteIndex, nonce, sig }
    }
  }

  return null
}

function validateT1Record(db, tokenRec, nowMs, method) {
  const campus = resolveCampus(db, tokenRec.site)
  const cfg = getEffectiveConfig(db, tokenRec.site)
  const graceMs = Math.max(0, Number(cfg.graceSeconds ?? 15)) * 1000
  const display = db.displays?.[tokenRec.site]
  const currentNonce = Number(display?.rotationNonce || 0)

  if (tokenRec.revokedAt) {
    return {
      valid: false,
      reason: 'revoked',
      signatureValid: true,
      tokenId: tokenRec.id,
      site: tokenRec.site,
      campusName: campus?.name || tokenRec.campusName || tokenRec.site,
      tokenRecord: tokenRec,
    }
  }

  if (Number(tokenRec.rotationNonce || 0) !== currentNonce) {
    return {
      valid: false,
      reason: 'expired',
      signatureValid: true,
      tokenId: tokenRec.id,
      site: tokenRec.site,
      campusName: campus?.name || tokenRec.campusName || tokenRec.site,
      tokenRecord: tokenRec,
    }
  }

  if (display?.status === 'offline') {
    return {
      valid: false,
      reason: 'expired',
      signatureValid: true,
      displayOffline: true,
      tokenId: tokenRec.id,
      site: tokenRec.site,
      campusName: campus?.name || tokenRec.campusName || tokenRec.site,
      tokenRecord: tokenRec,
    }
  }

  if (nowMs > Number(tokenRec.expiresAtMs) + graceMs) {
    return {
      valid: false,
      reason: 'expired',
      signatureValid: true,
      tokenId: tokenRec.id,
      site: tokenRec.site,
      campusName: campus?.name || tokenRec.campusName || tokenRec.site,
      tokenRecord: tokenRec,
    }
  }

  return {
    valid: true,
    method,
    tokenId: tokenRec.id,
    token: tokenRec.token,
    sessionId: tokenRec.sessionId,
    site: tokenRec.site,
    campusName: campus?.name || tokenRec.campusName || tokenRec.site,
    withinGrace: nowMs > Number(tokenRec.expiresAtMs),
    tokenRecord: tokenRec,
  }
}

export function verifyScanCredential({ qrPayload, backupCode, siteHint, db, nowMs = Date.now() }) {
  const epochSec = Math.floor(nowMs / 1000)
  const currentMinute = Math.floor(epochSec / 60)
  const secInMinute = epochSec % 60

  if (qrPayload) {
    const parsed = parseQrPayload(qrPayload)
    if (!parsed) {
      return { valid: false, reason: 'invalid', signatureValid: false }
    }

    if (parsed.kind === 't1') {
      const tokenRec = (db.kioskTokens || []).find((t) => t.id === parsed.id)
      if (!tokenRec) {
        return { valid: false, reason: 'invalid', signatureValid: false }
      }
      const expectedSig = signT1Token(
        tokenRec.id,
        tokenRec.sessionId,
        tokenRec.issuedAtEpoch,
        tokenRec.date,
        tokenRec.site,
      )
      if (!timingSafeEqualStr(parsed.sig, expectedSig)) {
        return { valid: false, reason: 'invalid', signatureValid: false }
      }
      return validateT1Record(db, tokenRec, nowMs, 'QR scan')
    }

    // Legacy QR payload support
    const campus = resolveCampus(db, parsed.site)
    if (!campus) {
      return { valid: false, reason: 'invalid', signatureValid: false }
    }
    const cfg = getEffectiveConfig(db, campus.slug)
    const graceSec = Number(cfg.graceSeconds ?? 15)
    const inGracePeriod = secInMinute < graceSec
    const display = db.displays?.[campus.slug]
    const currentNonce = Number(display?.rotationNonce || 0)

    const expectedSig = signKioskToken(campus.slug, parsed.minuteIndex, parsed.nonce)
    if (!timingSafeEqualStr(parsed.sig, expectedSig)) {
      return { valid: false, reason: 'invalid', signatureValid: false }
    }
    if (parsed.nonce !== currentNonce || display?.status === 'offline') {
      return { valid: false, reason: 'expired', signatureValid: true, site: campus.slug, campusName: campus.name }
    }
    const isCurrent = parsed.minuteIndex === currentMinute
    const isGrace = inGracePeriod && parsed.minuteIndex === currentMinute - 1
    if (!isCurrent && !isGrace) {
      return { valid: false, reason: 'expired', signatureValid: true, site: campus.slug, campusName: campus.name }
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
      return { valid: false, reason: 'invalid', signatureValid: false }
    }

    const hintCampus = siteHint ? resolveCampus(db, siteHint) : null
    const tokens = [...(db.kioskTokens || [])]
      .reverse()
      .filter((t) => (!hintCampus || t.site === hintCampus.slug) && t.backupCode === clean)

    if (tokens.length > 0) {
      return validateT1Record(db, tokens[0], nowMs, 'Backup code')
    }

    // If backupCode didn't match hintCampus, check all campuses so wrong-campus error can be surfaced cleanly
    if (hintCampus) {
      const anyCampusToken = [...(db.kioskTokens || [])]
        .reverse()
        .find((t) => t.backupCode === clean)
      if (anyCampusToken) {
        return validateT1Record(db, anyCampusToken, nowMs, 'Backup code')
      }
    }

    // Legacy backup code fallback
    const candidateCampuses = hintCampus ? [hintCampus] : db.campuses
    for (const campus of candidateCampuses) {
      const cfg = getEffectiveConfig(db, campus.slug)
      const inGracePeriod = secInMinute < Number(cfg.graceSeconds ?? 15)
      const display = db.displays?.[campus.slug]
      const currentNonce = Number(display?.rotationNonce || 0)

      if (timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute, currentNonce))) {
        if (display?.status === 'offline') {
          return { valid: false, reason: 'expired', signatureValid: true, site: campus.slug, campusName: campus.name }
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

      if (timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute - 1, currentNonce))) {
        if (!inGracePeriod || display?.status === 'offline') {
          return { valid: false, reason: 'expired', signatureValid: true, site: campus.slug, campusName: campus.name }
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

      for (let mOffset = 2; mOffset <= 5; mOffset++) {
        if (timingSafeEqualStr(clean, generateBackupCode(campus.slug, currentMinute - mOffset, currentNonce))) {
          return { valid: false, reason: 'expired', signatureValid: true, site: campus.slug, campusName: campus.name }
        }
      }
    }

    return { valid: false, reason: 'invalid', signatureValid: false }
  }

  return { valid: false, reason: 'invalid', signatureValid: false }
}

export function revokeKioskToken(db, tokenIdentifier, actor) {
  if (!Array.isArray(db.kioskTokens)) return null
  const tokenRec = db.kioskTokens.find(
    (t) => t.id === tokenIdentifier || t.token === tokenIdentifier,
  )
  if (!tokenRec) return null
  tokenRec.revokedAt = new Date().toISOString()
  tokenRec.revokedBy = actor?.email || 'system'
  tokenRec.revokedById = actor?.id || null
  return tokenRec
}

export function recordDisplayHeartbeat(db, siteSlug = 'lagos-main', status = 'online', now = new Date()) {
  const campus = resolveCampus(db, siteSlug)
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
    silenceAlert: normalizedStatus === 'offline',
    missedChecks: normalizedStatus === 'offline' ? Number(prev.missedChecks || 0) + 1 : 0,
  }
  if (normalizedStatus === 'online' && prev.status === 'offline') {
    next.lastRotationAt = nowISO
  }

  db.displays[campus.slug] = next
  campus.display = normalizedStatus === 'offline' ? 'offline' : 'online'
  return next
}

export function checkKioskSilence(db, nowMs = Date.now()) {
  if (!db.displays) db.displays = {}
  const cfg = getEffectiveConfig(db)
  const silenceMin = Math.max(1, Number(cfg.kioskSilenceAlertMinutes ?? 5))
  const thresholdMs = silenceMin * 60 * 1000
  const flippedSites = []
  const nowISO = new Date(nowMs).toISOString()

  for (const campus of db.campuses || []) {
    const display = db.displays[campus.slug]
    if (!display) continue
    const lastHbMs = display.lastHeartbeatAt ? new Date(display.lastHeartbeatAt).getTime() : 0
    const elapsedMs = lastHbMs ? nowMs - lastHbMs : thresholdMs + 1

    if (display.status !== 'offline' && elapsedMs > thresholdMs) {
      display.status = 'offline'
      display.silenceAlert = true
      display.silenceDetectedAt = nowISO
      display.missedChecks = Number(display.missedChecks || 0) + 1
      campus.display = 'offline'
      flippedSites.push(campus.slug)

      const hasRecentUnread = (db.notifications || []).some(
        (n) =>
          !n.read &&
          n.type === 'kiosk_offline' &&
          n.campusId === campus.slug &&
          nowMs - new Date(n.createdAt).getTime() < 30 * 60 * 1000,
      )
      if (!hasRecentUnread) {
        addNotification(db, {
          targetRoles: ['supervisor', 'campus_admin', 'programme_admin'],
          campusId: campus.slug,
          type: 'kiosk_offline',
          title: `Kiosk offline: ${campus.name}`,
          body: `No kiosk heartbeat received for over ${silenceMin} minutes. Display marked offline.`,
          message: `No kiosk heartbeat received for over ${silenceMin} minutes. Display marked offline.`,
          to: '/supervisor/display',
          meta: { site: campus.slug, silenceMinutes: silenceMin },
        })
      }

      appendAuditLog(db, {
        actorId: 'system',
        actorEmail: 'monitor@ias.edu',
        actorRole: 'system',
        campusId: campus.slug,
        action: 'display.silence_offline',
        category: 'Display',
        targetType: 'display',
        targetId: campus.slug,
        target: campus.name,
        summary: `Kiosk display ${campus.name} automatically marked offline after ${silenceMin} min silence`,
        details: { site: campus.slug, lastHeartbeatAt: display.lastHeartbeatAt, silenceMin },
      })
    }
  }

  return { changed: flippedSites.length > 0, flippedSites, silenceMinutes: silenceMin }
}

export function issueKioskCredentials(db, campusRef, actor) {
  const campus = resolveCampus(db, campusRef)
  if (!campus) return null
  if (!db.kioskCredentials || typeof db.kioskCredentials !== 'object') {
    db.kioskCredentials = {}
  }

  const rawKey = `ias_kiosk_${campus.slug}_${crypto.randomBytes(16).toString('hex')}`
  const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex')
  const nowISO = new Date().toISOString()

  db.kioskCredentials[campus.slug] = {
    kioskId: `kiosk-${campus.slug}`,
    campusId: campus.slug,
    campusName: campus.name,
    keyHash,
    prefix: `${rawKey.slice(0, 18)}...`,
    rotatedAt: nowISO,
    rotatedBy: actor?.email || 'system',
  }

  return {
    kioskId: `kiosk-${campus.slug}`,
    campusId: campus.slug,
    campusName: campus.name,
    kioskKey: rawKey,
    prefix: db.kioskCredentials[campus.slug].prefix,
    rotatedAt: nowISO,
  }
}

export function verifyKioskKey(db, rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return { valid: false }
  const keyHash = crypto.createHash('sha256').update(rawKey.trim()).digest('hex')
  const creds = db.kioskCredentials || {}
  for (const [slug, entry] of Object.entries(creds)) {
    if (entry?.keyHash && timingSafeEqualStr(keyHash, entry.keyHash)) {
      return { valid: true, campusSlug: slug, credential: entry }
    }
  }
  return { valid: false }
}
