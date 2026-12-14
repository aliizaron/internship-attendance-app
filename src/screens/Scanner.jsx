import { useState } from 'react'
import { Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'

export function Scanner({ mode = 'in' }) {
  const store = useStore()
  const [help, setHelp] = useState(false)
  const [torch, setTorch] = useState(false)

  const checkout = mode === 'out'

  const valid = () => {
    if (checkout) {
      store.checkOut()
      navigate('/result/check-out')
      return
    }
    if (store.today.status !== 'none') {
      navigate('/result/already')
      return
    }
    store.checkIn()
    navigate('/result/check-in')
  }

  const outcomes = checkout
    ? [
        ['Valid code', valid],
        ['Code expired', () => navigate('/result/expired')],
        ['Invalid code', () => navigate('/result/invalid')],
        ['No connection', () => navigate('/result/queued')],
      ]
    : [
        ['Valid code', valid],
        ['Code expired', () => navigate('/result/expired')],
        ['Already checked in', () => navigate('/result/already')],
        ['Outside window', () => navigate('/result/closed')],
        ['Device not approved', () => navigate('/result/device')],
        ['Invalid code', () => navigate('/result/invalid')],
        ['Saved offline', () => navigate('/result/queued')],
      ]

  return (
    <div className="phone">
      <div className="scanner">
        <div className="scanner__preview" />
        <div className="scanner__grain" />

        <div className="scanner__top">
          <button
            className="round-btn"
            style={{ width: 40, height: 40 }}
            onClick={() => navigate('/home')}
            aria-label="Close scanner"
          >
            <Icon name="x" size={20} />
          </button>
          <span style={{ fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#cfdde1' }}>
            {checkout ? 'Check out' : 'Check in'}
          </span>
          <button
            className="round-btn"
            style={{ width: 40, height: 40, opacity: torch ? 1 : 0.75 }}
            onClick={() => setTorch((t) => !t)}
            aria-label="Toggle torch"
            aria-pressed={torch}
          >
            <Icon name="zap" size={18} />
          </button>
        </div>

        <div className="scanner__cutout">
          <span className="scanner__shade" />
          <span className="scanner__corner scanner__corner--tl" />
          <span className="scanner__corner scanner__corner--tr" />
          <span className="scanner__corner scanner__corner--bl" />
          <span className="scanner__corner scanner__corner--br" />
          <span className="scan-line" />
        </div>

        <p className="scanner__hint">
          {checkout
            ? 'Point at the code to record your check-out.'
            : 'Point at the code on the attendance screen.'}
        </p>

        <div className="scanner__bottom">
          <div className="demo-scan">
            <div className="demo-scan__label">Demo · choose the scan result</div>
            <div className="demo-scan__grid">
              {outcomes.map(([label, fn]) => (
                <button key={label} onClick={fn}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="scanner__controls">
            <span style={{ width: 48 }} />
            <button
              className="text-btn"
              style={{ color: '#cfdde1' }}
              onClick={() => setHelp(true)}
            >
              Can't scan?
            </button>
            <button className="round-btn" onClick={valid} aria-label="Simulate a scan">
              <Icon name="camera" size={20} />
            </button>
          </div>
        </div>
      </div>

      {help && (
        <Sheet
          title="Can't scan?"
          onClose={() => setHelp(false)}
          footer={
            <>
              <button className="btn btn--ghost" onClick={() => setHelp(false)}>
                Close
              </button>
              <button
                className="btn btn--primary"
                onClick={() => {
                  setHelp(false)
                  navigate('/result/device')
                }}
              >
                Ask supervisor
              </button>
            </>
          }
        >
          <div className="stack stack-16">
            <p className="body muted">
              Make sure the code is on the attendance screen at the entrance, not a poster or a
              forwarded photo.
            </p>
            <div className="inline-note inline-note--info">
              <Icon name="info" size={16} />
              The screen refreshes every 60 seconds. If your camera is slow, try again on the current
              code.
            </div>
            <p className="body muted">
              If the camera still won't work, your supervisor can record your attendance for you.
            </p>
          </div>
        </Sheet>
      )}
    </div>
  )
}
