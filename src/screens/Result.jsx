import { useState } from 'react'
import { Button } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { durationLabel, isoDate } from '../data/seed.js'

export function Result({ kind }) {
  const store = useStore()
  const { today, profile, lastScanResult, now } = store
  const [busy, setBusy] = useState(false)

  const serverMatch = lastScanResult && lastScanResult.outcome === kind ? lastScanResult : null

  if (kind === 'check-in' || kind === 'check-out') {
    const checkout = kind === 'check-out'
    const at = serverMatch?.at || (checkout ? today.out : today.in)
    const campus = serverMatch?.campus || profile.campus
    const isLate = typeof serverMatch?.late === 'boolean' ? serverMatch.late : today.late
    const hours = serverMatch?.hours || (checkout ? durationLabel(today.in, today.out) : null)

    return (
      <div className="phone">
        <div className="result">
          <div className="result__disc">
            <Icon name="check" size={30} strokeWidth={2.4} />
          </div>
          <h1 className="display-l">{checkout ? 'Checked out' : 'Checked in'}</h1>
          <div className="result__time">{at || '08:02'}</div>
          <div className="body muted">{campus}</div>
          {checkout ? (
            <div className="body muted mono">{hours} today</div>
          ) : (
            <div className="row row-8">
              <span className={`badge badge--${isLate ? 'late' : 'present'}`}>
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
          'Unapproved device check-in attempt — requesting supervisor approval for this device.',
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
      body: "You're offline. Your scan is saved and will send when you reconnect.",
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
      body: `You checked in at ${serverMatch?.in || serverMatch?.at || today.in || '08:02'} at ${serverMatch?.campus || profile.campus}.`,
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
      title: "This device isn't approved",
      body: 'Your supervisor needs to approve this phone before you can check in.',
      primary: 'Ask supervisor',
      onPrimary: askForDeviceApproval,
      secondary: 'Log out',
      danger: true,
      onSecondary: () => {
        store.logout()
        navigate('/login')
      },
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
              : kind === 'invalid' || kind === 'device'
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
        </div>
      </div>
    </div>
  )
}
