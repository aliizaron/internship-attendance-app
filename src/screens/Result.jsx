import { useState } from 'react'
import { Button } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { durationLabel, isoDate } from '../data/seed.js'

const SUCCESS_GREEN = '#0E7C5B'

function describeHoldReason(serverMatch) {
  if (!serverMatch) {
    return 'Your scan was saved and held for supervisor verification (unrecognized device, risk check, or delayed offline scan).'
  }
  const raw = [
    serverMatch.holdReason,
    serverMatch.reason,
    ...(Array.isArray(serverMatch.flags) ? serverMatch.flags : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  if (raw.includes('device')) {
    return 'This scan came from an unrecognized or newly switched device, so your attendance entry is held for supervisor approval.'
  }
  if (raw.includes('offline') || raw.includes('delay') || raw.includes('stale')) {
    return 'This offline scan was submitted past the standard sync delay window, so it is held for supervisor verification.'
  }
  if (raw.includes('risk') || raw.includes('score') || raw.includes('flag')) {
    return 'This scan triggered a verification risk check and is held for supervisor review before counting toward your record.'
  }
  return (
    serverMatch.message ||
    'Your scan was recorded and held for supervisor review (new device, risk flag, or delayed offline sync).'
  )
}

export function Result({ kind }) {
  const store = useStore()
  const { today, profile, lastScanResult, now } = store
  const [busy, setBusy] = useState(false)

  const serverMatch = lastScanResult && lastScanResult.outcome === kind ? lastScanResult : null

  if (kind === 'check-in' || kind === 'check-out') {
    const checkout = kind === 'check-out'
    const at = serverMatch?.at || serverMatch?.time || (checkout ? today.out : today.in)
    const campus = serverMatch?.campus || profile.campus
    const isLate = typeof serverMatch?.late === 'boolean' ? serverMatch.late : today.late
    const hours = serverMatch?.hours || (checkout ? durationLabel(today.in, today.out) : null)

    return (
      <div className="phone">
        <div className="result">
          <div
            className="result__disc"
            style={{
              background: 'rgba(14, 124, 91, 0.12)',
              borderColor: SUCCESS_GREEN,
              color: SUCCESS_GREEN,
            }}
          >
            <Icon name="check" size={30} strokeWidth={2.4} />
          </div>
          <h1 className="display-l">{checkout ? 'Checked out' : 'Checked in'}</h1>

          <div
            className="card card--flat stack stack-8"
            style={{
              width: '100%',
              maxWidth: 320,
              borderColor: SUCCESS_GREEN,
              background: 'rgba(14, 124, 91, 0.05)',
              alignItems: 'center',
            }}
          >
            <div className="result__time" style={{ color: SUCCESS_GREEN }}>
              {at || '—'}
            </div>
            <div className="body strong ink">{campus}</div>
            {checkout ? (
              <div className="body muted mono">{hours ? `${hours} today` : 'Day complete'}</div>
            ) : (
              <div className="row row-8">
                <span
                  className={`badge badge--${isLate ? 'late' : 'present'}`}
                  style={!isLate ? { color: SUCCESS_GREEN, background: 'rgba(14, 124, 91, 0.14)' } : undefined}
                >
                  <Icon name="check" size={12} strokeWidth={2.4} />
                  {isLate ? 'Late' : 'Present'}
                </span>
              </div>
            )}
            {!checkout && isLate && (
              <p className="caption muted">
                {serverMatch?.message || 'Late after 08:15.'}
              </p>
            )}
            {checkout && serverMatch?.message && (
              <p className="caption muted">{serverMatch.message}</p>
            )}
          </div>

          <div className="result__actions">
            <Button size="lg" block onClick={() => navigate('/home')}>
              Done
            </Button>
            <Button variant="ghost" block onClick={() => navigate('/history')}>
              View history
            </Button>
          </div>
        </div>
      </div>
    )
  }

  if (kind === 'held') {
    const flags = Array.isArray(serverMatch?.flags) ? serverMatch.flags : []
    const riskScore = serverMatch?.riskScore ?? serverMatch?.risk ?? null
    const explanation = describeHoldReason(serverMatch)

    return (
      <div className="phone">
        <div className="result">
          <div
            className="result__disc"
            style={{
              background: 'var(--amber-100)',
              borderColor: 'var(--amber-500)',
              color: 'var(--amber-600)',
            }}
          >
            <Icon name="alert" size={28} />
          </div>
          <span className="badge badge--held">
            <Icon name="clock" size={12} strokeWidth={2.2} />
            Pending supervisor decision
          </span>
          <h1 className="display-m" style={{ maxWidth: 320 }}>
            Held for supervisor review
          </h1>
          <p className="body muted" style={{ maxWidth: 320 }}>
            {explanation}
          </p>

          {(riskScore !== null || flags.length > 0) && (
            <div
              className="context-block"
              style={{ width: '100%', maxWidth: 320, textAlign: 'left', border: '1px solid var(--line)' }}
            >
              {riskScore !== null && (
                <div className="row between">
                  <span className="caption muted">Risk score</span>
                  <span className="mono-sm strong">{riskScore}</span>
                </div>
              )}
              {flags.length > 0 && (
                <div className="stack stack-8 mt-4">
                  <span className="caption muted">Flags</span>
                  <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                    {flags.map((flag, i) => (
                      <span key={`${flag}-${i}`} className="badge badge--held">
                        {String(flag).replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div
            className="inline-note inline-note--info"
            style={{ maxWidth: 320, textAlign: 'left' }}
          >
            <Icon name="info" size={16} />
            <span>
              Already in your supervisor&apos;s queue — you don&apos;t need to scan again or submit a
              duplicate request.
            </span>
          </div>

          <div className="result__actions">
            <Button size="lg" block onClick={() => navigate('/home')}>
              Done
            </Button>
            <Button variant="ghost" block onClick={() => navigate('/history')}>
              View history
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const askForCorrection = async (detail, fallbackNote) => {
    if (busy) return
    setBusy(true)
    try {
      await store.addRequest({
        type: 'Correction',
        date: isoDate(now),
        detail,
        note: serverMatch?.message || fallbackNote,
      })
      navigate('/requests')
    } catch (err) {
      store.showToast(err?.message || 'Could not send request')
    } finally {
      setBusy(false)
    }
  }

  const askForDeviceApproval = async () => {
    if (busy) return
    setBusy(true)
    try {
      await store.requestDeviceRemoval(
        serverMatch?.message ||
          'Held device check-in attempt — requesting supervisor approval for this device.',
      )
      navigate('/home')
    } catch (err) {
      store.showToast(err?.message || 'Could not send device approval request')
    } finally {
      setBusy(false)
    }
  }

  const CONFIG = {
    queued: {
      icon: 'clock',
      title: 'Saved on your phone',
      body: "You're offline. Your scan is saved locally and will sync when you reconnect.",
      primary: 'Done',
      onPrimary: () => navigate('/home'),
    },
    expired: {
      icon: 'refresh',
      title: 'That code has changed',
      body: 'The screen refreshes every minute. Scan the current one.',
      primary: 'Scan again',
      onPrimary: () => navigate('/scan'),
      secondary: 'Ask supervisor',
      onSecondary: () =>
        askForCorrection(
          'Expired QR code',
          'Unable to scan the rotating kiosk QR code before it expired.',
        ),
    },
    already: {
      icon: 'checkCircle',
      title: "You're already checked in",
      body: (serverMatch?.in || serverMatch?.at || today.in)
        ? `You checked in at ${serverMatch?.in || serverMatch?.at || today.in} at ${serverMatch?.campus || profile.campus}.`
        : `You have already checked in today at ${serverMatch?.campus || profile.campus}.`,
      primary: 'View today',
      onPrimary: () => navigate('/home'),
      secondary: 'Done',
      onSecondary: () => navigate('/home'),
    },
    closed: {
      icon: 'clock',
      title: 'Check-in is closed',
      body: 'The window closed at 09:30.',
      primary: 'Ask supervisor',
      onPrimary: () =>
        askForCorrection(
          'Check-in outside window',
          'Attempted to check in outside the scheduled check-in window.',
        ),
      secondary: 'Done',
      onSecondary: () => navigate('/home'),
    },
    device: {
      icon: 'phone',
      title: 'Device held for approval',
      body: 'Your sign-in from this phone is held until your supervisor approves this device.',
      primary: 'Request device approval',
      onPrimary: askForDeviceApproval,
      secondary: 'View device in profile',
      onSecondary: () => navigate('/profile'),
    },
    invalid: {
      icon: 'alert',
      title: "That isn't an attendance code",
      body: "Make sure you're scanning the screen at the entrance, not a poster.",
      primary: 'Scan again',
      onPrimary: () => navigate('/scan'),
      secondary: 'Done',
      onSecondary: () => navigate('/home'),
    },
  }

  const base = CONFIG[kind] || CONFIG.invalid
  const c = {
    ...base,
    title: serverMatch?.title || base.title,
    body: serverMatch?.message || serverMatch?.body || base.body,
  }

  return (
    <div className="phone">
      <div className="result">
        <div
          className="result__disc"
          style={
            kind === 'queued'
              ? { background: 'var(--teal-100)', borderColor: 'var(--teal-600)', color: 'var(--teal-600)' }
              : kind === 'device'
                ? { background: 'var(--amber-100)', borderColor: 'var(--amber-500)', color: 'var(--amber-600)' }
                : kind === 'invalid'
                  ? { background: 'var(--danger-bg)', borderColor: 'var(--danger)', color: 'var(--danger)' }
                  : undefined
          }
        >
          <Icon name={c.icon} size={28} />
        </div>
        <h1 className="display-m" style={{ maxWidth: 320 }}>
          {c.title}
        </h1>
        <p className="body muted" style={{ maxWidth: 320 }}>
          {c.body}
        </p>
        <div className="result__actions">
          <Button
            size="lg"
            block
            onClick={c.onPrimary}
            loading={busy && (kind === 'closed' || kind === 'device')}
            disabled={busy}
          >
            {c.primary}
          </Button>
          {c.secondary && (
            <Button
              variant="ghost"
              block
              onClick={c.onSecondary}
              loading={busy && kind === 'expired'}
              disabled={busy}
            >
              {c.secondary}
            </Button>
          )}
          {kind === 'device' && (
            <button
              type="button"
              className="text-btn mt-4"
              style={{ color: 'var(--danger)' }}
              onClick={() => {
                store.logout()
                navigate('/login')
              }}
            >
              Sign out
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
