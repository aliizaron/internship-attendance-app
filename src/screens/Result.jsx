import { Button } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { durationLabel } from '../data/seed.js'

export function Result({ kind }) {
  const store = useStore()
  const { today, profile } = store

  if (kind === 'check-in' || kind === 'check-out') {
    const checkout = kind === 'check-out'
    const at = checkout ? today.out : today.in
    const hours = checkout ? durationLabel(today.in, today.out) : null
    return (
      <div className="phone">
        <div className="result">
          <div className="result__disc">
            <Icon name="check" size={30} strokeWidth={2.4} />
          </div>
          <h1 className="display-l">{checkout ? 'Checked out' : 'Checked in'}</h1>
          <div className="result__time">{at || '08:02'}</div>
          <div className="body muted">{profile.campus}</div>
          {checkout ? (
            <div className="body muted mono">{hours} today</div>
          ) : (
            <div className="row row-8">
              <span className={`badge badge--${today.late ? 'late' : 'present'}`}>
                <Icon name="check" size={12} strokeWidth={2.4} />
                {today.late ? 'Late' : 'Present'}
              </span>
            </div>
          )}
          {!checkout && today.late && (
            <p className="caption muted">Late after 08:15.</p>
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
      onSecondary: () => {
        store.showToast('Supervisor notified')
        navigate('/home')
      },
    },
    already: {
      icon: 'checkCircle',
      title: "You're already checked in",
      body: `You checked in at ${today.in || '08:02'} at ${profile.campus}.`,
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
      onPrimary: () => {
        store.showToast('Supervisor notified')
        navigate('/home')
      },
      secondary: 'Done',
      onSecondary: () => navigate('/home'),
    },
    device: {
      icon: 'phone',
      title: "This device isn't approved",
      body: 'Your supervisor needs to approve this phone before you can check in.',
      primary: 'Ask supervisor',
      onPrimary: () => {
        store.showToast('Approval requested')
        navigate('/home')
      },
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

  const c = CONFIG[kind] || CONFIG.invalid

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
          <Button size="lg" block onClick={c.onPrimary}>
            {c.primary}
          </Button>
          {c.secondary && (
            <Button variant="ghost" block onClick={c.onSecondary}>
              {c.secondary}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
