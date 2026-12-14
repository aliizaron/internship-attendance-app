import { useState } from 'react'
import { Avatar, Badge, Button, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision } from './Decision.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG } from '../../data/seed.js'
import { firstWeekdayIndex } from '../../lib/format.js'

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export function Person({ id }) {
  const store = useStore()
  const person = store.roster.find((p) => p.id === id)
  const [resolution, setResolution] = useState(null)

  if (!person) {
    return (
      <SupervisorShell queueCount={store.queue.length}>
        <PageHead title="Person not found" meta="That record is no longer in this roster." />
        <Button variant="secondary" onClick={() => navigate('/supervisor/roster')}>
          Back to roster
        </Button>
      </SupervisorShell>
    )
  }

  const queueItem = store.queue.find((q) => q.personId === person.id)

  const days = ['Mon', 'Thu']

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <button className="text-btn mb-16" onClick={() => navigate('/supervisor/roster')}>
        ← Roster
      </button>

      <div className="page-head" style={{ alignItems: 'center' }}>
        <div className="row row-16">
          <Avatar initials={person.initials} size={40} tone="slate" />
          <div>
            <h1 className="page-head__title" style={{ fontSize: 24 }}>
              {person.name}
            </h1>
            <div className="page-head__meta">
              {person.programme} · Lagos Main · started 6 Oct 2026
            </div>
          </div>
        </div>
        <div className="row row-8">
          <Badge status={person.status} />
          <Button variant="secondary" onClick={() => store.showToast('Profile opened for editing')}>
            <Icon name="pen" size={16} />
            Manual entry
          </Button>
        </div>
      </div>

      <div className="roster-grid">
        <div className="stack stack-16">
          <div className="card">
            <div className="row between mb-16">
              <span className="eyebrow">This month</span>
              <span className="caption muted mono">December 2026</span>
            </div>
            <div className="calendar" style={{ gap: 6 }}>
              {WEEK.map((d, i) => (
                <div key={i} className="calendar__dow">
                  {d}
                </div>
              ))}
              {Array.from({ length: firstWeekdayIndex(2026, 11) }).map((_, i) => (
                <div key={'lead' + i} className="calendar__cell is-empty" />
              ))}
              {Array.from({ length: 31 }).map((_, i) => {
                const day = i + 1
                const status =
                  day % 11 === 0 ? 'absent' : day % 7 === 0 ? 'late' : day <= 12 ? 'present' : null
                return (
                  <div
                    key={day}
                    className={'calendar__cell' + (day === 14 ? ' is-today' : day > 14 ? ' is-future' : '')}
                    style={{ fontSize: 12 }}
                  >
                    {day}
                    {status && <span className={`dot dot--${status}`} />}
                  </div>
                )
              })}
            </div>
            <div className="legend mt-16">
              <span className="legend__item"><span className="dot dot--present" />Present</span>
              <span className="legend__item"><span className="dot dot--late" />Late</span>
              <span className="legend__item"><span className="dot dot--absent" />Absent</span>
            </div>
          </div>

          <div className="card card--flat">
            <div className="eyebrow mb-8">Events</div>
            <div className="list-row">
              <span className="mono-sm muted" style={{ width: 92 }}>Today</span>
              <span className="grow body">
                {person.in ? `Checked in ${person.in} · ${person.method}` : 'No check-in'}
              </span>
              <Badge status={person.status} />
            </div>
            <div className="list-row">
              <span className="mono-sm muted" style={{ width: 92 }}>Yesterday</span>
              <span className="grow body">Checked in 07:56 · QR scan</span>
              <Badge status="present" />
            </div>
            <div className="list-row">
              <span className="mono-sm muted" style={{ width: 92 }}>Mon 7 Dec</span>
              <span className="grow body">Correction approved by you</span>
              <span className="caption muted">Manual</span>
            </div>
            <div className="list-row">
              <span className="mono-sm muted" style={{ width: 92 }}>6 Oct</span>
              <span className="grow body">Joined · device approved</span>
              <span className="caption muted">Setup</span>
            </div>
          </div>
        </div>

        <aside className="rail">
          <div className="card card--flat">
            <div className="eyebrow mb-8">Schedule</div>
            <div className="body strong">{days.map((d) => DAY_LONG[d]).join(', ')}</div>
            <div className="caption muted mt-4">Effective 1 Dec 2026 · 2 days minimum</div>
            <button className="text-btn mt-12" onClick={() => store.showToast('Schedule history opened')}>
              Version history
            </button>
          </div>

          <div className="card card--flat">
            <div className="eyebrow mb-8">Device</div>
            <div className="row row-8">
              <Icon name="phone" size={16} />
              <span className="body">Pixel 7a</span>
            </div>
            <div className="caption muted mt-4">Approved 6 Oct · last used today</div>
          </div>

          {queueItem ? (
            <div className="queue-card" style={{ borderColor: 'var(--amber-500)' }}>
              <div className="eyebrow" style={{ color: 'var(--amber-600)' }}>
                Waiting on you
              </div>
              <div className="body strong">{queueItem.issue}</div>
              <div className="caption muted">{queueItem.requested}</div>
              <Button variant="secondary" onClick={() => setResolution(queueItem)}>
                Review
              </Button>
            </div>
          ) : (
            <div className="card card--flat">
              <div className="eyebrow mb-8">Today</div>
              <p className="caption muted">Nothing needs your attention for this internee.</p>
            </div>
          )}

          <div className="card card--flat">
            <div className="eyebrow mb-8">Hours</div>
            <div className="mono" style={{ fontSize: 24, color: 'var(--ink-900)' }}>48 h 12 m</div>
            <div className="caption muted">December · only complete days</div>
          </div>
        </aside>
      </div>

      {resolution && (
        <Decision
          item={resolution}
          onClose={() => setResolution(null)}
          onDone={(approve, reason, note) => {
            store.decide(resolution.id, approve, reason, note)
            setResolution(null)
          }}
        />
      )}
    </SupervisorShell>
  )
}
