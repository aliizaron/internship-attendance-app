import { useState } from 'react'
import { Button, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES } from '../data/seed.js'
import { longDate, parseISO } from '../lib/format.js'

function formatStartedAt(val) {
  if (!val) return '—'
  if (/^\d{4}-\d{2}-\d{2}/.test(val)) {
    const d = parseISO(val.slice(0, 10))
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    }
  }
  return val
}

function resolveDeviceMeta(profile) {
  if (profile.deviceRemovalRequested) {
    return {
      badge: 'held',
      icon: 'clock',
      label: 'Removal requested',
      subtitle: 'Waiting for supervisor approval',
    }
  }
  const statusRaw = (
    profile.deviceStatus ||
    (profile.deviceApproved === false ? 'pending' : 'approved')
  ).toLowerCase()

  if (statusRaw === 'pending' || statusRaw === 'unapproved') {
    return {
      badge: 'held',
      icon: 'clock',
      label: 'Pending approval',
      subtitle: 'Waiting for supervisor approval',
    }
  }
  if (statusRaw === 'removed' || statusRaw === 'revoked' || statusRaw === 'none') {
    return {
      badge: 'absent',
      icon: 'x',
      label: 'Removed',
      subtitle: 'No active bound phone',
    }
  }
  return {
    badge: 'present',
    icon: 'check',
    label: 'Approved',
    subtitle: 'Approved · this phone only',
  }
}

export function Profile() {
  const store = useStore()
  const { profile, days, now, todayRecord } = store
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removing, setRemoving] = useState(false)

  const ordered = [...days].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b))
  const deviceId = profile.deviceId || profile.boundDeviceId || ''
  const deviceMeta = resolveDeviceMeta(profile)

  const confirmRemoveDevice = async () => {
    if (removing) return
    setRemoving(true)
    try {
      await store.requestDeviceRemoval('User requested device replacement')
      setRemoveOpen(false)
    } catch (err) {
      store.showToast(err?.message || 'Could not send removal request')
    } finally {
      setRemoving(false)
    }
  }

  return (
    <PhoneShell>
      <div className="app-header">
        <button className="btn btn--icon" onClick={() => navigate('/home')} aria-label="Back">
          <Icon name="arrowLeft" size={20} />
        </button>
        <span className="eyebrow">Profile</span>
        <span style={{ width: 40 }} />
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div className="row row-16" style={{ marginBottom: 24 }}>
          <span className="avatar avatar--40">{profile.initials}</span>
          <div>
            <div className="subheading">{profile.name}</div>
            <div className="caption muted">{profile.programme}</div>
          </div>
        </div>

        <div className="card card--flat">
          <dl className="detail-list">
            <div>
              <dt>Email</dt>
              <dd>{profile.email}</dd>
            </div>
            <div>
              <dt>Campus</dt>
              <dd>{profile.campus}</dd>
            </div>
            <div>
              <dt>Days</dt>
              <dd>{ordered.map((d) => DAY_LONG[d]).join(', ') || '—'}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd className="mono">{formatStartedAt(profile.startedAt)}</dd>
            </div>
          </dl>
        </div>

        <div className="eyebrow mt-24 mb-8">This device</div>
        <div className="card card--flat">
          <div className="row row-12">
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                display: 'grid',
                placeItems: 'center',
                background: 'var(--teal-100)',
                color: 'var(--teal-600)',
                flex: 'none',
              }}
            >
              <Icon name="phone" size={18} />
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="body strong">{profile.device || 'Bound device'}</div>
              <div className="caption muted">{deviceMeta.subtitle}</div>
              {deviceId && (
                <div
                  className="caption dim mono mt-4"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={deviceId}
                >
                  ID: {deviceId}
                </div>
              )}
            </div>
            <span className={`badge badge--${deviceMeta.badge}`}>
              <Icon name={deviceMeta.icon} size={12} strokeWidth={2.4} />
              {deviceMeta.label}
            </span>
          </div>
          <hr className="divider" style={{ margin: '16px 0' }} />
          <p className="caption muted">
            Check-in only works from this phone. A new phone needs your supervisor&apos;s approval.
          </p>
          <button className="text-btn mt-8" onClick={() => setRemoveOpen(true)} style={{ padding: 0 }}>
            Remove this device
          </button>
        </div>

        <div className="eyebrow mt-24 mb-8">Today</div>
        <div className="list-row">
          <div className="grow">
            <div className="body strong">{longDate(now)}</div>
            <div className="caption muted mono">
              {todayRecord?.in ? `${todayRecord.in} – ${todayRecord.out || 'in progress'}` : 'No check-in'}
            </div>
          </div>
          {todayRecord ? (
            <span className={`badge badge--${todayRecord.status}`}>
              {todayRecord.status[0].toUpperCase() + todayRecord.status.slice(1)}
            </span>
          ) : (
            <span className="caption dim">Not started</span>
          )}
        </div>

        <div className="stack stack-8 mt-24">
          <Button variant="secondary" block onClick={() => navigate('/schedule')}>
            Manage my days
          </Button>
          <Button
            variant="ghost"
            block
            onClick={() => {
              store.logout()
              navigate('/login')
            }}
          >
            <Icon name="logout" size={18} />
            Sign out
          </Button>
        </div>

        <p className="caption dim center mt-24">
          Internship Attendance · no location is ever collected.
        </p>
      </div>

      {removeOpen && (
        <Sheet
          title="Remove this device?"
          onClose={() => !removing && setRemoveOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoveOpen(false)} disabled={removing}>
                Keep it
              </Button>
              <Button
                variant="danger"
                loading={removing}
                onClick={confirmRemoveDevice}
              >
                Remove device
              </Button>
            </>
          }
        >
          <p className="body muted">
            You won&apos;t be able to check in until your supervisor approves a new phone. Your record
            stays intact.
          </p>
        </Sheet>
      )}
    </PhoneShell>
  )
}
