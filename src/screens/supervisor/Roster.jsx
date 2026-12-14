import { useMemo, useState } from 'react'
import { Avatar, Badge, Button, CountBadge, DesktopShell, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { longDate, shortDate } from '../../lib/format.js'
import { toCsv, download } from '../../lib/csv.js'
import { Decision } from './Decision.jsx'

const NAV = [
  { to: '/supervisor/roster', label: 'Roster', icon: 'users', match: ['/supervisor/roster', '/supervisor/person'] },
  { to: '/supervisor/exceptions', label: 'Exceptions', icon: 'alert', match: ['/supervisor/exceptions'] },
  { to: '/supervisor/reports', label: 'Reports', icon: 'file', match: ['/supervisor/reports'] },
  { to: '/supervisor/display', label: 'Display', icon: 'monitor', match: ['/supervisor/display'] },
]

export function SupervisorShell({ children, queueCount }) {
  const { profile } = useStore()
  const nav = NAV.map((n) =>
    n.to === '/supervisor/exceptions' ? { ...n, count: queueCount || undefined } : n,
  )
  return (
    <DesktopShell role="Supervisor" nav={nav} user={profile}>
      {children}
    </DesktopShell>
  )
}

export function Roster() {
  const store = useStore()
  const { roster, queue, now, decisions = [] } = store
  const [query, setQuery] = useState('')
  const [resolution, setResolution] = useState(null)

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 }
    roster.forEach((p) => {
      if (p.status === 'absent') c.absent++
      else if (p.status === 'late') c.late++
      else c.present++
    })
    return { ...c, expected: roster.length, unaccounted: queue.length }
  }, [roster, queue])

  const rows = roster.filter((p) =>
    (p.name + p.programme).toLowerCase().includes(query.toLowerCase()),
  )

  const exportCsv = () => {
    const csv = toCsv(rows, [
      { label: 'Name', value: (r) => r.name },
      { label: 'Programme', value: (r) => r.programme },
      { label: 'Status', value: (r) => r.status },
      { label: 'In', value: (r) => r.in },
      { label: 'Out', value: (r) => r.out },
      { label: 'Method', value: (r) => r.method },
      { label: 'Flag', value: (r) => r.flag },
    ])
    download(`roster-${now.toISOString().slice(0, 10)}.csv`, csv)
    store.showToast('Roster exported as CSV')
  }

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Live"
        title="Roster"
        meta={`${longDate(now)} · ${counts.expected} expected today`}
        actions={
          <Button variant="secondary" onClick={exportCsv}>
            <Icon name="download" size={16} />
            Export CSV
          </Button>
        }
      />

      <div className="kpi-row">
        <Kpi label="Expected" value={counts.expected} />
        <Kpi label="Present" value={counts.present} />
        <Kpi label="Late" value={counts.late} tone="late" />
        <Kpi label="Absent" value={counts.absent} tone="absent" />
        <Kpi label="Unaccounted" value={counts.unaccounted} />
      </div>

      <div className="roster-grid mt-24">
        <div>
          <div className="row between mb-16" style={{ gap: 12 }}>
            <label className="search" style={{ width: 280, height: 40 }}>
              <Icon name="search" size={16} />
              <input
                placeholder="Search by name or programme"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search roster"
              />
            </label>
            <div className="row row-8">
              <span className="caption muted">{rows.length} shown</span>
              <button className="btn btn--ghost" onClick={() => setQuery('')}>
                Clear
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th className="num">In</th>
                  <th className="num">Out</th>
                  <th>Method</th>
                  <th>Flags</th>
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty" style={{ padding: 32 }}>
                        <Icon name="search" size={28} />
                        <div className="empty__title">No one matches “{query}”</div>
                        <div className="empty__body">Try a shorter name, or clear the search.</div>
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((p) => (
                  <tr key={p.id} className="row-btn" onClick={() => navigate('/supervisor/person/' + p.id)} style={{ cursor: 'pointer' }}>
                    <td>
                      <div className="who">
                        <Avatar initials={p.initials} size={32} tone="slate" />
                        <div>
                          <strong>{p.name}</strong>
                          <span>{p.programme}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge status={p.status} />
                    </td>
                    <td className="num">{p.in || '—'}</td>
                    <td className="num">{p.out || '—'}</td>
                    <td>
                      <span className="caption muted">{p.method || '—'}</span>
                    </td>
                    <td>
                      {p.flag === 'missing-checkout' && (
                        <span className="caption" style={{ color: 'var(--amber-600)' }} title="No check-out yet">
                          <Icon name="alert" size={16} />
                        </span>
                      )}
                      {p.flag === 'device' && (
                        <span className="caption" style={{ color: 'var(--amber-600)' }} title="Unapproved device">
                          <Icon name="phone" size={16} />
                        </span>
                      )}
                      {p.flag === 'late-checkout' && (
                        <span className="caption" style={{ color: 'var(--amber-600)' }} title="Checked out early">
                          <Icon name="clock" size={16} />
                        </span>
                      )}
                      {!p.flag && <span className="dim">—</span>}
                    </td>
                    <td>
                      <Icon name="chevronRight" size={16} style={{ color: 'var(--text-disabled)' }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="live-foot">
            <span className="live-dot" />
            Updated 12 s ago · refreshes every 30 s
          </div>
        </div>

        <aside className="rail">
          <div className="rail__head">
            <span>Needs attention</span>
            <CountBadge danger>{queue.length}</CountBadge>
          </div>

          {queue.length === 0 ? (
            <div className="card card--flat">
              <div className="body strong">All clear</div>
              <p className="caption muted mt-4">
                Nothing waiting. {decisions.length > 0 ? `${decisions.length} resolved this session.` : ''}
              </p>
            </div>
          ) : (
            queue.map((q) => (
              <div className="queue-card" key={q.id}>
                <div className="row row-8">
                  <Avatar initials={q.initials} size={24} tone="amber" />
                  <span className="strong" style={{ fontSize: 14 }}>{q.name}</span>
                </div>
                <div className="queue-card__issue">{q.issue}</div>
                <div className="caption dim">{q.requested}</div>
                <Button
                  variant="secondary"
                  onClick={() => setResolution(q)}
                  style={{ height: 36, fontSize: 13 }}
                >
                  Review
                </Button>
              </div>
            ))
          )}

          <button className="text-btn" style={{ alignSelf: 'flex-start' }}>
            View all {queue.length} in Exceptions
          </button>

          <div className="card card--flat mt-16">
            <div className="eyebrow mb-8">Last export</div>
            <div className="body">Roster · today</div>
            <div className="caption muted">CSV · includes held rows</div>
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
