import { useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision } from './Decision.jsx'

const FILTERS = ['All', 'Missing check-out', 'New device', 'Late', 'Leave', 'Wrong time']

function matchesFilter(item, filter) {
  if (filter === 'All') return true
  const issue = (item.issue || '').toLowerCase()
  const type = (item.type || '').toLowerCase()
  const key = filter.toLowerCase()
  if (key === 'missing check-out') return issue.includes('missing check') || type.includes('missing')
  if (key === 'new device') return issue.includes('device') || type.includes('device')
  if (key === 'late') return issue.startsWith('late') || type === 'late'
  if (key === 'leave') return issue.includes('leave') || type === 'leave'
  if (key === 'wrong time') return issue.includes('wrong time') || type.includes('wrong')
  return issue.startsWith(key)
}

export function Exceptions() {
  const store = useStore()
  const { queue = [], decisions = [] } = store
  const [view, setView] = useState('pending')
  const [filter, setFilter] = useState('All')
  const [resolution, setResolution] = useState(null)

  const rows = useMemo(
    () => queue.filter((q) => matchesFilter(q, filter)),
    [queue, filter],
  )

  const sortedDecisions = useMemo(() => [...decisions].reverse(), [decisions])

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Queue"
        title="Exceptions"
        meta="One decision per item. Every decision is logged with a reason."
        actions={
          <div className="segmented" role="tablist" aria-label="Exception view">
            <button
              role="tab"
              aria-selected={view === 'pending'}
              className={view === 'pending' ? 'is-active' : ''}
              onClick={() => setView('pending')}
            >
              Pending ({queue.length})
            </button>
            <button
              role="tab"
              aria-selected={view === 'resolved'}
              className={view === 'resolved' ? 'is-active' : ''}
              onClick={() => setView('resolved')}
            >
              Resolved / Audit Log ({decisions.length})
            </button>
          </div>
        }
      />

      {view === 'pending' ? (
        <>
          <div className="row row-8 mb-16" style={{ flexWrap: 'wrap' }}>
            {FILTERS.map((f) => (
              <button
                key={f}
                className={'btn ' + (filter === f ? 'btn--primary' : 'btn--secondary')}
                style={{ height: 36, fontSize: 13 }}
                onClick={() => setFilter(f)}
              >
                {f}
                {f === 'All' && <span className="mono" style={{ opacity: 0.75 }}>{queue.length}</span>}
              </button>
            ))}
          </div>

          {rows.length === 0 ? (
            <div className="card" style={{ textAlign: 'center', padding: 48 }}>
              <Icon name="checkCircle" size={32} style={{ color: 'var(--status-present-fg)' }} />
              <div className="subheading mt-12">Nothing waiting</div>
              <p className="body muted mt-4">
                {filter === 'All'
                  ? 'Every exception today has been decided.'
                  : `No pending items match “${filter}”.`}
              </p>
            </div>
          ) : (
            <div className="stack stack-12">
              {rows.map((q) => (
                <div className="card card--flat" key={q.id}>
                  <div className="row row-12" style={{ alignItems: 'flex-start' }}>
                    <Avatar initials={q.initials || 'IN'} size={32} tone="amber" />
                    <div className="grow">
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <span className="strong">{q.name}</span>
                        <Badge status="held">{q.issue}</Badge>
                        {q.campus && <span className="caption muted">{q.campus}</span>}
                      </div>
                      <div className="caption muted mono mt-4">{q.requested}</div>
                      {q.reason && (
                        <p className="body mt-8" style={{ fontSize: 14 }}>
                          “{q.reason}”
                        </p>
                      )}
                    </div>
                    <Button variant="secondary" onClick={() => setResolution(q)} style={{ height: 36, fontSize: 13 }}>
                      Review
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="inline-note inline-note--info mt-24">
            <Icon name="info" size={16} />
            One decision per item. Every approval or rejection is stored in the Resolved / Audit Log tab with your reason.
          </div>
        </>
      ) : (
        <div className="stack stack-12">
          {sortedDecisions.length === 0 ? (
            <div className="card">
              <Empty
                icon="file"
                title="No resolved decisions yet"
                body="Approved and rejected exceptions will appear here with actor, reason, note, and timestamp."
              />
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Internee / Item</th>
                    <th>Decision</th>
                    <th>Actor</th>
                    <th>Reason &amp; Note</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedDecisions.map((d, idx) => {
                    const approved = d.approve !== undefined ? d.approve : d.decision === 'approved'
                    const ts = d.timestamp || d.at || d.createdAt || '—'
                    const actor = d.actor || d.by || d.decidedBy || store.profile?.name || 'Supervisor'
                    const target = d.personName || d.name || d.target || `Exception ${d.id}`
                    return (
                      <tr key={d.id || idx}>
                        <td className="mono-sm muted">{ts}</td>
                        <td>
                          <div className="strong">{target}</div>
                          {d.issue && <div className="caption muted">{d.issue}</div>}
                        </td>
                        <td>
                          <span className={`badge badge--${approved ? 'present' : 'absent'}`}>
                            <Icon name={approved ? 'check' : 'x'} size={12} strokeWidth={2.2} />
                            {approved ? 'Approved' : 'Rejected'}
                          </span>
                          {d.correctedTime && (
                            <div className="caption mono muted mt-4">Time: {d.correctedTime}</div>
                          )}
                        </td>
                        <td className="body">{actor}</td>
                        <td>
                          <div className="body">{d.reason || '—'}</div>
                          {d.note && <div className="caption muted mt-4">{d.note}</div>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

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
