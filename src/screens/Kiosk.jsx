import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Button, Field, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import api, { getKioskToken, sendKioskHeartbeat } from '../lib/api.js'

const KIOSK_KEY_STORAGE = 'ias-kiosk-key'
const TOKEN_REFRESH_MIN_MS = 30000
const HEARTBEAT_INTERVAL_MS = 30000

function loadKioskKey() {
  try {
    return localStorage.getItem(KIOSK_KEY_STORAGE) || ''
  } catch {
    return ''
  }
}

function saveKioskKey(val) {
  try {
    if (val) localStorage.setItem(KIOSK_KEY_STORAGE, val)
    else localStorage.removeItem(KIOSK_KEY_STORAGE)
  } catch {
    /* ignore storage errors */
  }
}

function parseExpiryMs(tokenData, fetchedAtMs) {
  if (!tokenData) return null
  const exp = tokenData.expires_at ?? tokenData.expiresAt
  if (typeof exp === 'number') {
    return exp > 1e12 ? exp : exp * 1000
  }
  if (typeof exp === 'string') {
    const parsed = Date.parse(exp)
    if (!Number.isNaN(parsed)) return parsed
  }
  const sec = tokenData.remainingSec ?? tokenData.expiresIn ?? tokenData.ttl ?? 60
  return fetchedAtMs + Number(sec) * 1000
}

function resolveLifecycleState(tokenData, now) {
  const raw =
    tokenData?.sessionState ||
    tokenData?.lifecycleState ||
    tokenData?.lifecycle ||
    tokenData?.state ||
    tokenData?.window?.phase

  if (raw) {
    const norm = String(raw).toLowerCase()
    if (norm === 'created' || norm === 'before') return 'before'
    if (norm === 'open') {
      return tokenData?.window?.isLateNow ? 'late' : 'open'
    }
    if (['late', 'checkout', 'closed', 'cancelled'].includes(norm)) return norm
  }

  const mins = now.getHours() * 60 + now.getMinutes()
  if (mins < 7 * 60 + 30) return 'before'
  if (mins <= 8 * 60 + 15) return 'open'
  if (mins <= 9 * 60 + 30) return 'late'
  if (mins >= 16 * 60 && mins <= 17 * 60) return 'checkout'
  return 'closed'
}

export function Kiosk() {
  const { now } = useStore()
  const [sites, setSites] = useState([])
  const [sitesLoading, setSitesLoading] = useState(true)
  const [campus, setCampus] = useState(null)
  const [tick, setTick] = useState(() => Date.now())
  const [tokenData, setTokenData] = useState(null)
  const [fetchedAt, setFetchedAt] = useState(() => Date.now())
  const [loadingToken, setLoadingToken] = useState(true)
  const [tokenError, setTokenError] = useState('')
  const [needsKioskKey, setNeedsKioskKey] = useState(false)
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  )

  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  )
  const [wakeLocked, setWakeLocked] = useState(false)

  const [kioskKey, setKioskKey] = useState(loadKioskKey)
  const [keyModalOpen, setKeyModalOpen] = useState(false)
  const [keyDraft, setKeyDraft] = useState(loadKioskKey)

  const fetchingRef = useRef(false)
  const refreshTimerRef = useRef(null)
  const wakeLockRef = useRef(null)
  const firstTokenCycleRef = useRef(true)

  const clearRefreshTimer = useCallback(() => {
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
    }
  }, [])

  const fetchToken = useCallback(async () => {
    if (!campus?.slug) return null
    if (fetchingRef.current) return null
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setTokenData(null)
      setTokenError('Browser offline')
      setLoadingToken(false)
      return null
    }

    fetchingRef.current = true
    try {
      let data
      if (kioskKey && api?.request) {
        data = await api.request(`/api/kiosk/token?site=${encodeURIComponent(campus.slug)}`, {
          headers: { 'X-Kiosk-Key': kioskKey },
        })
      } else {
        data = await getKioskToken(campus.slug)
      }
      const at = Date.now()
      setTokenData(data)
      setFetchedAt(at)
      setTokenError('')
      setNeedsKioskKey(false)
      return { data, at }
    } catch (err) {
      // Immediately hide/clear expired QR on failure
      setTokenData(null)
      const msg = err?.message || 'Unable to fetch kiosk token'
      setTokenError(msg)
      if (err?.status === 401 || err?.status === 403) {
        setNeedsKioskKey(true)
        setKeyModalOpen(true)
      }
      return null
    } finally {
      fetchingRef.current = false
      setLoadingToken(false)
    }
  }, [campus?.slug, kioskKey])

  // Fetch real project locations from /api/kiosk/sites on mount
  useEffect(() => {
    let active = true
    setSitesLoading(true)
    const loadSites = async () => {
      try {
        const res = api?.request
          ? await api.request('/api/kiosk/sites')
          : await fetch('/api/kiosk/sites').then((r) => (r.ok ? r.json() : []))
        if (!active) return
        const raw = Array.isArray(res)
          ? res
          : Array.isArray(res?.sites)
            ? res.sites
            : Array.isArray(res?.campuses)
              ? res.campuses
              : []
        const normalized = raw
          .map((s) => ({
            slug: s.slug || s.id || (s.name ? String(s.name).toLowerCase().replace(/\s+/g, '-') : ''),
            name: s.name || s.campus || s.slug || '',
            entrance: s.entrance || s.address || '',
          }))
          .filter((s) => s.slug && s.name)
        setSites(normalized)
        setCampus((prev) =>
          prev && normalized.some((s) => s.slug === prev.slug) ? prev : normalized[0] || null,
        )
      } catch {
        if (!active) return
        setSites([])
        setCampus(null)
      } finally {
        if (active) setSitesLoading(false)
      }
    }
    loadSites()
    return () => {
      active = false
    }
  }, [])

  // 1-second clock tick for accurate countdown & expiry guard
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Online / offline browser events
  useEffect(() => {
    const onOffline = () => {
      setBrowserOffline(true)
      setTokenData(null)
      setTokenError('Network offline')
    }
    const onOnline = () => {
      setBrowserOffline(false)
      fetchToken()
    }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [fetchToken])

  // Cleanly schedule token refresh based on expires_at / countdown expiry (>= 30s interval)
  useEffect(() => {
    if (!campus?.slug) return undefined
    let active = true
    clearRefreshTimer()
    firstTokenCycleRef.current = true
    setLoadingToken(true)
    setTokenData(null)

    const scheduleNext = (result) => {
      if (!active) return
      clearRefreshTimer()
      let delayMs = TOKEN_REFRESH_MIN_MS
      if (result?.data) {
        const expMs = parseExpiryMs(result.data, result.at)
        if (expMs) {
          const untilExpiry = expMs - Date.now()
          if (untilExpiry >= TOKEN_REFRESH_MIN_MS) {
            delayMs = untilExpiry - 1200
          } else if (firstTokenCycleRef.current && untilExpiry > 1500) {
            delayMs = untilExpiry - 800
          } else {
            delayMs = TOKEN_REFRESH_MIN_MS
          }
          firstTokenCycleRef.current = false
        }
      }
      refreshTimerRef.current = setTimeout(async () => {
        if (!active) return
        const next = await fetchToken()
        scheduleNext(next)
      }, Math.max(1500, delayMs))
    }

    fetchToken().then(scheduleNext)

    return () => {
      active = false
      clearRefreshTimer()
    }
  }, [campus?.slug, kioskKey, fetchToken, clearRefreshTimer])

  // Send heartbeat every 30s
  useEffect(() => {
    if (!campus?.slug) return undefined
    let active = true
    const beat = () => {
      if (!active) return
      const payload = {
        site: campus.slug,
        campus: campus.name,
        status: browserOffline || tokenError ? 'offline' : 'online',
      }
      if (kioskKey && api?.request) {
        api
          .request('/api/kiosk/heartbeat', {
            method: 'POST',
            headers: { 'X-Kiosk-Key': kioskKey },
            body: payload,
          })
          .catch(() => {})
      } else {
        sendKioskHeartbeat(payload).catch(() => {})
      }
    }

    beat()
    const hb = setInterval(beat, HEARTBEAT_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(hb)
    }
  }, [campus?.slug, campus?.name, browserOffline, tokenError, kioskKey])

  // Screen Wake Lock
  useEffect(() => {
    let mounted = true
    const acquireWakeLock = async () => {
      if (typeof navigator === 'undefined' || !navigator.wakeLock?.request) return
      try {
        const sentinel = await navigator.wakeLock.request('screen')
        if (!mounted) {
          sentinel.release?.().catch(() => {})
          return
        }
        wakeLockRef.current = sentinel
        setWakeLocked(true)
        sentinel.addEventListener?.('release', () => {
          if (mounted) setWakeLocked(false)
        })
      } catch {
        if (mounted) setWakeLocked(false)
      }
    }

    acquireWakeLock()
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        acquireWakeLock()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', onVis)
      wakeLockRef.current?.release?.().catch(() => {})
      wakeLockRef.current = null
    }
  }, [])

  // Fullscreen listener
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  // pagehide beacon reporting kiosk close
  useEffect(() => {
    if (!campus?.slug) return undefined
    const onPageHide = () => {
      if (typeof navigator === 'undefined' || !navigator.sendBeacon) return
      const payload = JSON.stringify({
        site: campus.slug,
        campus: campus.name,
        status: 'offline',
        event: 'pagehide',
      })
      navigator.sendBeacon(
        '/api/kiosk/heartbeat',
        new Blob([payload], { type: 'application/json' }),
      )
    }
    window.addEventListener('pagehide', onPageHide)
    return () => window.removeEventListener('pagehide', onPageHide)
  }, [campus?.slug, campus?.name])

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      /* ignore fullscreen errors */
    }
  }

  const expiryMs = parseExpiryMs(tokenData, fetchedAt)
  const remaining = expiryMs ? Math.max(0, Math.ceil((expiryMs - tick) / 1000)) : 0

  const activeState = resolveLifecycleState(tokenData, now)
  const isQrSession = activeState === 'open' || activeState === 'late' || activeState === 'checkout'

  const tokenExpired = Boolean(tokenData && remaining <= 0)
  const displayOffline =
    browserOffline ||
    Boolean(tokenError) ||
    tokenData?.status === 'offline' ||
    (isQrSession && !loadingToken && (!tokenData?.payload || tokenExpired))

  const hasValidQr = !displayOffline && isQrSession && Boolean(tokenData?.payload) && remaining > 0

  const clock = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const date = now.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  const openTime = tokenData?.window?.open || '07:30'
  const closeTime = tokenData?.window?.close || '09:30'
  const lateAfterTime = tokenData?.window?.lateAfter || '08:15'
  const checkoutStart = tokenData?.window?.checkout || '16:00'
  const checkoutEnd = tokenData?.window?.checkoutClose || '17:00'

  const chipLabel = displayOffline
    ? 'Offline'
    : activeState === 'before'
      ? `Opens ${openTime}`
      : activeState === 'open'
        ? 'Check-in open'
        : activeState === 'late'
          ? 'Late window'
          : activeState === 'checkout'
            ? 'Check-out'
            : activeState === 'cancelled'
              ? 'Cancelled'
              : 'Closed'

  const chipIsOff = displayOffline || activeState === 'closed' || activeState === 'cancelled' || activeState === 'before'

  const saveKeySubmit = (e) => {
    e?.preventDefault()
    const clean = keyDraft.trim()
    saveKioskKey(clean)
    setKioskKey(clean)
    setKeyModalOpen(false)
    setNeedsKioskKey(false)
  }

  return (
    <div className="kiosk">
      <div
        className="kiosk__rule"
        style={
          displayOffline
            ? { background: 'var(--danger)' }
            : activeState === 'checkout'
              ? { background: '#0E7C5B' }
              : activeState === 'cancelled'
                ? { background: 'var(--slate-500)' }
                : undefined
        }
      />

      <div className="kiosk__top">
        <div>
          <div className="kiosk__campus">{campus?.name || 'Kiosk Display'}</div>
          <div className="kiosk__date" style={{ marginTop: 4 }}>
            Attendance{campus?.entrance ? ` · ${campus.entrance}` : ''}
            {wakeLocked ? ' · Wake lock on' : ''}
          </div>
        </div>

        <div className="row row-8" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {sites.length > 0 && (
            <div
              role="group"
              aria-label="Project Location switcher"
              style={{
                display: 'inline-flex',
                gap: 4,
                background: 'rgba(255,255,255,0.08)',
                borderRadius: 999,
                padding: 3,
                border: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              {sites.map((c) => {
                const active = c.slug === campus?.slug
                return (
                  <button
                    key={c.slug}
                    type="button"
                    onClick={() => setCampus(c)}
                    style={{
                      fontSize: 12,
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: active ? '#fff' : 'transparent',
                      color: active ? '#0b1f26' : '#cfdde1',
                      fontWeight: active ? 600 : 400,
                    }}
                  >
                    {c.name}
                  </button>
                )
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setKeyDraft(kioskKey)
              setKeyModalOpen(true)
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 32,
              padding: '0 12px',
              borderRadius: 999,
              background: kioskKey ? 'rgba(14, 124, 91, 0.28)' : 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#cfdde1',
              fontSize: 12,
            }}
            title="Configure optional X-Kiosk-Key"
          >
            <Icon name="lock" size={13} />
            Kiosk account
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 32,
              height: 32,
              borderRadius: 999,
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#cfdde1',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {isFullscreen ? (
                <>
                  <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                </>
              ) : (
                <>
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </>
              )}
            </svg>
          </button>

          <span className={'kiosk__chip' + (chipIsOff ? ' is-off' : '')}>
            <span className="kdot" />
            {chipLabel}
          </span>

          <a
            href="#/login"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              height: 32,
              padding: '0 12px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.08)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#cfdde1',
              fontSize: 12,
              textDecoration: 'none',
            }}
          >
            Sign in
          </a>
        </div>
      </div>

      {!sitesLoading && sites.length === 0 && (
        <div className="kiosk__msg">
          <div>
            <h2>No project locations configured yet</h2>
            <p>Ask an Admin to add a Project Location in D2.</p>
          </div>
        </div>
      )}

      {sitesLoading && !campus && (
        <div className="kiosk__msg">
          <div>
            <h2>Loading project locations…</h2>
          </div>
        </div>
      )}

      {campus && displayOffline && (
        <>
          <div className="kiosk__offline-bar" role="alert">
            Display offline — ask your supervisor for manual sign-in
          </div>
          <div className="kiosk__msg">
            <div>
              <h2>Display offline</h2>
              <p>
                The previous QR code has expired and been cleared for security. Ask your supervisor
                for manual sign-in until the display reconnects.
              </p>
              <div className="row row-8 mt-24" style={{ justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => fetchToken()}
                >
                  <Icon name="refresh" size={16} />
                  Reconnect
                </button>
                {needsKioskKey && (
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => {
                      setKeyDraft(kioskKey)
                      setKeyModalOpen(true)
                    }}
                  >
                    <Icon name="lock" size={16} />
                    Enter Kiosk Key
                  </button>
                )}
              </div>
              <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
              <div className="kiosk__date center">{date}</div>
            </div>
          </div>
        </>
      )}

      {campus && !displayOffline && isQrSession && (
        <>
          <div className="kiosk__center">
            <div className="qr-card">
              {hasValidQr ? (
                <>
                  <QRCodeSVG
                    value={tokenData.payload}
                    size={320}
                    level="M"
                    bgColor="#ffffff"
                    fgColor="#0b1f26"
                    marginSize={4}
                    style={{ width: 'min(42vmin, 340px)', height: 'min(42vmin, 340px)' }}
                  />
                  {tokenData.backupCode && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          letterSpacing: '0.1em',
                          textTransform: 'uppercase',
                          color: 'var(--text-secondary)',
                          fontWeight: 600,
                        }}
                      >
                        Manual backup code
                      </span>
                      <span
                        className="mono"
                        style={{
                          fontSize: 24,
                          fontWeight: 700,
                          letterSpacing: '0.24em',
                          color: '#0b1f26',
                          background: 'var(--paper)',
                          border: '1px solid var(--line)',
                          borderRadius: 8,
                          padding: '6px 14px',
                        }}
                      >
                        {tokenData.backupCode}
                      </span>
                    </div>
                  )}
                  <div className="qr-card__caption">
                    {activeState === 'checkout'
                      ? `Scan to sign out · Check-out window (${checkoutStart}–${checkoutEnd}) · Rotates in ${remaining}s`
                      : activeState === 'late'
                        ? `Late check-in window · Closes ${closeTime} · Rotates in ${remaining}s`
                        : `Scan to sign in · On time until ${lateAfterTime} · Rotates in ${remaining}s`}
                  </div>
                </>
              ) : (
                <div
                  style={{
                    width: 'min(42vmin, 340px)',
                    height: 'min(42vmin, 340px)',
                    display: 'grid',
                    placeItems: 'center',
                    textAlign: 'center',
                    color: '#0b1f26',
                    padding: 20,
                  }}
                >
                  <div className="stack stack-12" style={{ alignItems: 'center' }}>
                    <Icon name="refresh" size={28} />
                    <div className="body strong">Loading signed code…</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="kiosk__bottom">
            <div>
              <div className="kiosk__clock">{clock}</div>
              <div className="kiosk__date">{date}</div>
            </div>
            <div className="kiosk__closes">
              {activeState === 'checkout' ? (
                <>
                  <span>Check-out window</span>
                  {checkoutStart}–{checkoutEnd}
                </>
              ) : activeState === 'late' ? (
                <>
                  <span>Late window closes</span>
                  {closeTime}
                </>
              ) : (
                <>
                  <span>Check-in closes</span>
                  {closeTime}
                </>
              )}
            </div>
          </div>
        </>
      )}

      {campus && !displayOffline && activeState === 'before' && (
        <div className="kiosk__msg">
          <div>
            <h2>Check-in opens at {openTime}</h2>
            <p>Have your phone ready. The signed QR code appears here at {openTime} and rotates automatically.</p>
            <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            <div className="kiosk__date center">{date}</div>
          </div>
        </div>
      )}

      {campus && !displayOffline && activeState === 'closed' && (
        <div className="kiosk__msg">
          <div>
            <h2>Session closed</h2>
            <p>
              Attendance windows are closed for today ({checkoutEnd} cut-off). The next check-in
              opens tomorrow at {openTime}.
            </p>
            <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            <div className="kiosk__date center">{date}</div>
          </div>
        </div>
      )}

      {campus && !displayOffline && activeState === 'cancelled' && (
        <div className="kiosk__msg">
          <div>
            <h2>{tokenData?.holidayName || 'Holiday — Project Location closed'}</h2>
            <p>
              {tokenData?.cancelReason ||
                tokenData?.reason ||
                'Today’s session is cancelled for a public holiday or emergency closure. No scan is required.'}
            </p>
            <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            <div className="kiosk__date center">{date}</div>
          </div>
        </div>
      )}

      {keyModalOpen && (
        <Sheet
          title="Kiosk account"
          onClose={() => setKeyModalOpen(false)}
          footer={
            <>
              {kioskKey && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    saveKioskKey('')
                    setKioskKey('')
                    setKeyDraft('')
                    setKeyModalOpen(false)
                  }}
                >
                  Clear key
                </Button>
              )}
              <Button variant="ghost" onClick={() => setKeyModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={saveKeySubmit}>Save key</Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={saveKeySubmit}>
            <p className="body muted">
              Enter the location display key (<span className="mono">X-Kiosk-Key</span>) if this
              terminal is locked to a kiosk service account. Leave blank if no terminal key is
              required for this site.
            </p>
            <Field label="Kiosk display key" id="kiosk-key-input">
              <input
                id="kiosk-key-input"
                type="password"
                className="input mono"
                placeholder="Optional X-Kiosk-Key"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
              />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  )
}
