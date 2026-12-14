import { useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, CountBadge, DesktopShell, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { longDate } from '../../lib/format.js'
import { toCsv, download } from '../../lib/csv.js'
import { Decision } from './Decision.jsx'

const NAV = [
  { to: '/supervisor/roster', label: 'Roster', icon: 'users', match: ['/supervisor/roster', '/supervisor/person'] },
  { to: '/supervisor/exceptions', label: 'Exceptions', icon: 'alert', match: ['/supervisor/exceptions'] },
  { to: '/supervisor/reports', label: 'Reports', icon: 'file', match: ['/supervisor/reports'] },
  { to: '/supervisor/display', label: 'Display', icon: 'monitor', match: ['/supervisor/display'] },
]

const CAMPUSES = ['All campuses', 'Lagos Main', 'Abuja Annex', 'Ibadan Hub']
const STATUSES = ['All', 'Present', 'Late', 'Absent']

function initialsFor(name) {
  return (name || 'SV')
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

export function SupervisorShell({ children, queueCount }) {
  const store = useStore()
  const rawUser = store.user || store.profile || {}
  const name = rawUser.name || 'Supervisor'
  const role = rawUser.role || 'supervisor'
  const user = {
    ...rawUser,
    name,
    initials: rawUser.initials || initialsFor(name),
    campus: rawUser.campus || 'Lagos Main',
    role,
  }

  const path = window.location.hash.replace(/^#/, '')
  const baseNav = NAV.map((n) =>
    n.to === '/supervisor/exceptions' ? { ...n, count: queueCount || undefined } : n,
  )
  const nav =
    role === 'admin' || path.startsWith('/admin')
      ? [...baseNav, { to: '/admin', label: 'Admin Console', icon: 'grid', match: ['/admin'] }]
      : baseNav

  return (
    <DesktopShell role={role === 'admin' ? 'Admin' : 'Supervisor'} nav={nav} user={user}>
      {children}
    </DesktopShell>
  )
}

export function Roster() {
  const store = useStore()
  const { roster, queue, now, decisions = [] } = store
  const [query, setQuery] = useState('')
  const [campusFilter, setCampusFilter] = useState('All campuses')
  const [statusFilter, setStatusFilter] = useState('All')
  const [resolution, setResolution] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(() => Date.now())
  const [secondsAgo, setSecondsAgo] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [lastExport, setLastExport] = useState(null)

  const runRefresh = async () => {
    if (!store.refreshSupervisor) {
      setLastUpdated(Date.now())
      setSecondsAgo(0)
      return
    }
    setRefreshing(true)
    try {
      await store.refreshSupervisor()
    } catch {
      /* keep current cached store state */
    } finally {
      setLastUpdated(Date.now())
      setSecondsAgo(0)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (store.refreshSupervisor) {
      runRefresh()
    }
    const poll = setInterval(() => {
      runRefresh()
    }, 30000)
    return () => clearInterval(poll)
  }, [])

  useEffect(() => {
    const tick = setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)))
    }, 1000)
    return () => clearInterval(tick)
  }, [lastUpdated])

  const campusRoster = useMemo(
    () =>
      roster.filter(
        (p) => campusFilter === 'All campuses' || (p.campus || 'Lagos Main') === campusFilter,
      ),
    [roster, campusFilter],
  )

  const campusQueue = useMemo(
    () =>
      queue.filter(
        (q) => campusFilter === 'All campuses' || (q.campus || 'Lagos Main') === campusFilter,
      ),
    [queue, campusFilter],
  )

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 }
    campusRoster.forEach((p) => {
      if (p.status === 'absent') c.absent++
      else if (p.status === 'late') c.late++
      else c.present++
    })
    return { ...c, expected: campusRoster.length, unaccounted: campusQueue.length }
  }, [campusRoster, campusQueue])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return campusRoster.filter((p) => {
      if (statusFilter !== 'All') {
        const target = statusFilter.toLowerCase()
        if (target === 'present') {
          if (p.status !== 'present' && p.status !== 'manual') return false
        } else if (p.status !== target) {
          return false
        }
      }
      if (!q) return true
      return `${p.name} ${p.programme || ''} ${p.campus || ''}`.toLowerCase().includes(q)
    })
  }, [campusRoster, statusFilter, query])

  const hasFilters = query !== '' || campusFilter !== 'All campuses' || statusFilter !== 'All'

  const clearFilters = () => {
    setQuery('')
    setCampusFilter('All campuses')
    setStatusFilter('All')
  }

  const exportCsv = () => {
    const csv = toCsv(rows, [
      { label: 'Name', value: (r) => r.name },
      { label: 'Programme', value: (r) => r.programme },
      { label: 'Campus', value: (r) => r.campus || 'Lagos Main' },
      { label: 'Status', value: (r) => r.status },
      { label: 'In', value: (r) => r.in },
      { label: 'Out', value: (r) => r.out },
      { label: 'Method', value: (r) => r.method },
      { label: 'Flag', value: (r) => r.flag },
    ])
    download(`roster-${now.toISOString().slice(0, 10)}.csv`, csv)
    setLastExport({
      at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
      count: rows.length,
    })
    store.showToast(`Exported ${rows.length} roster rows as CSV`)
  }

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Live"
        title="Roster"
        meta={`${longDate(now)} · ${counts.expected} expected today${campusFilter !== 'All campuses' ? ` · ${campusFilter}` : ''}`}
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
          <div className="row between mb-16" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div className="row row-8" style={{ flexWrap: 'wrap', flex: 1 }}>
              <label className="search" style={{ width: 240, height: 40 }}>
                <Icon name="search" size={16} />
                <input
                  placeholder="Search by name or programme"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search roster"
                />
              </label>
              <select
                className="select"
                aria-label="Filter by campus"
                value={campusFilter}
                onChange={(e) => setCampusFilter(e.target.value)}
                style={{ width: 165, height: 40 }}
              >
                {CAMPUSES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                className="select"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ width: 135, height: 40 }}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === 'All' ? 'All statuses' : s}
                  </option>
                ))}
              </select>
            </div>
            <div className="row row-8">
              <span className="caption muted">{rows.length} shown</span>
              {hasFilters && (
                <button className="btn btn--ghost" style={{ height: 36 }} onClick={clearFilters}>
                  Clear
                </button>
              )}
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
                        <div className="empty__title">
                          {query ? `No one matches “${query}”` : 'No matching records'}
                        </div>
                        <div className="empty__body">
                          Try adjusting your campus or status filter, or clear the search.
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((p) => (
                  <tr
                    key={p.id}
                    className="row-btn"
                    onClick={() => navigate('/supervisor/person/' + p.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <div className="who">
                        <Avatar initials={p.initials || initialsFor(p.name)} size={32} tone="slate" />
                        <div>
                          <strong>{p.name}</strong>
                          <span>
                            {p.programme}
                            {p.campus ? ` · ${p.campus}` : ''}
                          </span>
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
            <span>
              Updated {secondsAgo} s ago · refreshes every 30 s
            </span>
            <button
              className="text-btn"
              onClick={runRefresh}
              disabled={refreshing}
              style={{ marginLeft: 8 }}
            >
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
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
                  <Avatar initials={q.initials || initialsFor(q.name)} size={24} tone="amber" />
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

          {queue.length > 0 && (
            <button
              className="text-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => navigate('/supervisor/exceptions')}
            >
              View all {queue.length} in Exceptions
            </button>
          )}

          <div className="card card--flat mt-16">
            <div className="eyebrow mb-8">Last export</div>
            {lastExport ? (
              <>
                <div className="body">Roster · today at <span className="mono">{lastExport.at}</span></div>
                <div className="caption muted">CSV · {lastExport.count} filtered rows</div>
              </>
            ) : (
              <>
                <div className="body">Not exported yet</div>
                <div className="caption muted">CSV · exports current filtered rows</div>
              </>
            )}
          </div>
        </aside>
      </div>

      {resolution && (
        <Decision
          item={resolution}
          onClose={() => setResolution(null)}
          onDone={(approve, reason, note, correctedTime) => {
            store.decide(resolution.id, approve, reason, note, correctedTime)
            setResolution(null)
          }}
        />
      )}
    </SupervisorShell>
  )
}
