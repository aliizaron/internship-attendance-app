import { useCallback, useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { getKioskToken, sendKioskHeartbeat } from '../lib/api.js'

const STATES = [
  ['live', 'Live'],
  ['before', 'Before 07:30'],
  ['offline', 'Offline'],
  ['closed', 'Closed'],
]

const CAMPUSES = [
  { slug: 'lagos-main', name: 'Lagos Main', entrance: 'Main entrance' },
  { slug: 'abuja-annex', name: 'Abuja Annex', entrance: 'North lobby' },
  { slug: 'ibadan-hub', name: 'Ibadan Hub', entrance: 'Front desk' },
]

function parseExpiryMs(tokenData, fetchedAtMs) {
  if (!tokenData) return null
  const exp = tokenData.expiresAt
  if (typeof exp === 'number') {
    return exp > 1e12 ? exp : exp * 1000
  }
  if (typeof exp === 'string') {
    const parsed = Date.parse(exp)
    if (!Number.isNaN(parsed)) return parsed
  }
  const sec = tokenData.remainingSec ?? tokenData.expiresIn ?? tokenData.ttl ?? 60
  return fetchedAtMs + sec * 1000
}

export function Kiosk() {
  const { now } = useStore()
  const [campus, setCampus] = useState(CAMPUSES[0])
  const [mode, setMode] = useState('live')
  const [tick, setTick] = useState(() => Date.now())
  const [tokenData, setTokenData] = useState(null)
  const [fetchedAt, setFetchedAt] = useState(() => Date.now())
  const [tokenError, setTokenError] = useState('')
  const fetchingRef = useRef(false)
  const lastExpiryRefreshRef = useRef(0)

  const fetchToken = useCallback(async () => {
    if (fetchingRef.current) return
    fetchingRef.current = true
    try {
      const data = await getKioskToken(campus.slug)
      const at = Date.now()
      setTokenData(data)
      setFetchedAt(at)
      setTokenError('')
    } catch (err) {
      setTokenError(err?.message || 'Unable to fetch kiosk token')
    } finally {
      fetchingRef.current = false
    }
  }, [campus.slug])

  // 1-second clock tick
  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  // Fetch and poll signed token every 5s when live
  useEffect(() => {
    if (mode !== 'live') return
    setTokenData(null)
    fetchToken()
    const poll = setInterval(fetchToken, 5000)
    return () => clearInterval(poll)
  }, [mode, fetchToken])

  // Periodic heartbeats so Supervisor Display Health reflects live status
  useEffect(() => {
    let active = true
    const beat = () => {
      if (!active) return
      sendKioskHeartbeat({
        site: campus.slug,
        campus: campus.name,
        status: mode === 'offline' ? 'offline' : 'online',
      }).catch(() => {
        /* ignore transient heartbeat failures */
      })
    }

    beat()
    if (mode === 'offline') {
      return () => {
        active = false
      }
    }

    const hb = setInterval(beat, 15000)
    return () => {
      active = false
      clearInterval(hb)
    }
  }, [campus.slug, campus.name, mode])

  const expiryMs = parseExpiryMs(tokenData, fetchedAt)
  const remaining = expiryMs ? Math.max(0, Math.ceil((expiryMs - tick) / 1000)) : 60

  // Immediately refresh when countdown reaches 0
  useEffect(() => {
    if (mode !== 'live' || !tokenData) return
    if (remaining <= 0 && tick - lastExpiryRefreshRef.current > 1500) {
      lastExpiryRefreshRef.current = tick
      fetchToken()
    }
  }, [mode, tokenData, remaining, tick, fetchToken])

  const clock = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  const date = now.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })

  return (
    <div className="kiosk">
      <div className="kiosk__rule" />

      <div className="kiosk__top">
        <div>
          <div className="kiosk__campus">{campus.name}</div>
          <div className="kiosk__date" style={{ marginTop: 4 }}>
            Attendance · {campus.entrance}
          </div>
        </div>

        <div className="row row-8" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <div
            role="group"
            aria-label="Campus switcher"
            style={{
              display: 'inline-flex',
              gap: 4,
              background: 'rgba(255,255,255,0.08)',
              borderRadius: 999,
              padding: 3,
              border: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            {CAMPUSES.map((c) => {
              const active = c.name === campus.name
              return (
                <button
                  key={c.name}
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

          <span className={'kiosk__chip' + (mode === 'live' && !tokenError ? '' : ' is-off')}>
            <span className="kdot" />
            {mode === 'live'
              ? tokenError
                ? 'Reconnecting'
                : 'Live'
              : mode === 'offline'
                ? 'Reconnecting'
                : mode === 'closed'
                  ? 'Closed'
                  : 'Opens 07:30'}
          </span>
        </div>
      </div>

      {mode === 'live' && (
        <>
          <div className="kiosk__center">
            <div className="qr-card">
              {tokenData?.payload ? (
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
                  <div className="qr-card__caption">Scan with the internship app</div>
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
                    <Icon name={tokenError ? 'wifiOff' : 'refresh'} size={28} />
                    <div className="body strong">
                      {tokenError ? 'Unable to reach attendance server' : 'Loading signed code…'}
                    </div>
                    {tokenError && (
                      <button type="button" className="btn btn--secondary" onClick={fetchToken}>
                        Retry
                      </button>
                    )}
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
              <span>Closes</span>
              09:30
            </div>
          </div>
        </>
      )}

      {mode === 'before' && (
        <div className="kiosk__msg">
          <div>
            <h2>Check-in opens at 07:30</h2>
            <p>Have your phone ready. The code appears here at 07:30 and changes every minute.</p>
            <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            <div className="kiosk__date center">{date}</div>
          </div>
        </div>
      )}

      {mode === 'offline' && (
        <>
          <div className="kiosk__offline-bar">
            Reconnecting · the last code has expired, so scans will fail safely
          </div>
          <div className="kiosk__msg">
            <div>
              <h2>One moment</h2>
              <p>
                This screen has lost its connection. Use the supervisor&apos;s manual entry until it
                reconnects.
              </p>
              <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            </div>
          </div>
        </>
      )}

      {mode === 'closed' && (
        <div className="kiosk__msg">
          <div>
            <h2>Check-in closed at 09:30</h2>
            <p>The next opening is tomorrow at 07:30. If you missed today, ask your supervisor.</p>
            <div className="kiosk__clock" style={{ marginTop: 28 }}>{clock}</div>
            <div className="kiosk__date center">{date}</div>
          </div>
        </div>
      )}

      <div className="kiosk-controls" role="group" aria-label="Demo: kiosk state">
        {STATES.map(([value, label]) => (
          <button
            key={value}
            className={mode === value ? 'is-active' : ''}
            onClick={() => setMode(value)}
          >
            {label}
          </button>
        ))}
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '0 10px',
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            color: '#9fb6bd',
          }}
        >
          <Icon name="refresh" size={12} />
          {mode === 'live' && tokenData ? `${remaining}s` : '—'}
        </span>
      </div>
    </div>
  )
}
