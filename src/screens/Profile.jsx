import { useState } from 'react'
import { Button, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES } from '../data/seed.js'
import { longDate } from '../lib/format.js'

export function Profile() {
  const store = useStore()
  const { profile, days, now, todayRecord } = store
  const [removeOpen, setRemoveOpen] = useState(false)

  const ordered = [...days].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b))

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
              <dd>{ordered.map((d) => DAY_LONG[d]).join(', ')}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd className="mono">6 Oct 2026</dd>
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
            <div className="grow">
              <div className="body strong">{profile.device}</div>
              <div className="caption muted">Approved · this phone only</div>
            </div>
            <span className="badge badge--present">
              <Icon name="check" size={12} strokeWidth={2.4} />
              Active
            </span>
          </div>
          <hr className="divider" style={{ margin: '16px 0' }} />
          <p className="caption muted">
            Check-in only works from this phone. A new phone needs your supervisor's approval.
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
          Internship Attendance · demo build. No location is ever collected.
        </p>
      </div>

      {removeOpen && (
        <Sheet
          title="Remove this device?"
          onClose={() => setRemoveOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoveOpen(false)}>
                Keep it
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setRemoveOpen(false)
                  store.showToast('Removal request sent to your supervisor')
                }}
              >
                Remove device
              </Button>
            </>
          }
        >
          <p className="body muted">
            You won't be able to check in until your supervisor approves a new phone. Your record
            stays intact.
          </p>
        </Sheet>
      )}
    </PhoneShell>
  )
}
