import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'

const STATES = [
  ['live', 'Live'],
  ['before', 'Before 07:30'],
  ['offline', 'Offline'],
  ['closed', 'Closed'],
]

function tokenFor(minuteIndex) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let seed = minuteIndex * 2654435761
  let out = ''
  for (let i = 0; i < 10; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    out += alphabet[seed % alphabet.length]
  }
  return out
}

export function Kiosk() {
  const { now } = useStore()
  const [mode, setMode] = useState('live')
  const [tick, setTick] = useState(() => Date.now())

  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  const epochSec = Math.floor(tick / 1000)
  const minuteIndex = Math.floor(epochSec / 60)
  const remaining = 60 - (epochSec % 60)
  const token = tokenFor(minuteIndex)

  const qrValue = `https://attendance.ias.example/c?site=lagos-main&t=${token}&m=${minuteIndex}`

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
          <div className="kiosk__campus">Lagos Main</div>
          <div className="kiosk__date" style={{ marginTop: 4 }}>
            Attendance · Main entrance
          </div>
        </div>
        <span className={'kiosk__chip' + (mode === 'live' ? '' : ' is-off')}>
          <span className="kdot" />
          {mode === 'live' ? 'Live' : mode === 'offline' ? 'Reconnecting' : mode === 'closed' ? 'Closed' : 'Opens 07:30'}
        </span>
      </div>

      {mode === 'live' && (
        <>
          <div className="kiosk__center">
            <div className="qr-card">
              <QRCodeSVG
                value={qrValue}
                size={340}
                level="M"
                bgColor="#ffffff"
                fgColor="#0b1f26"
                marginSize={4}
                style={{ width: 'min(46vmin, 400px)', height: 'min(46vmin, 400px)' }}
              />
              <div className="qr-card__caption">Scan with the internship app</div>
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
                This screen has lost its connection. Use the supervisor's manual entry until it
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
          {mode === 'live' ? `${remaining}s` : '—'}
        </span>
      </div>
    </div>
  )
}
