import { useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision, formatFlagLabel, normalizeFlags } from './Decision.jsx'

const FILTERS = [
  'All',
  'Held / Risk',
  'Schedule proposal',
  'Missing check-out',
  'New device',
  'Late',
  'Leave',
  'Wrong time',
]

function matchesFilter(item, filter) {
  if (filter === 'All') return true
  const issue = (item.issue || '').toLowerCase()
  const type = (item.type || item.category || item.requestType || '').toLowerCase()
  const flags = normalizeFlags(item).map((f) => String(f).toLowerCase())
  const key = filter.toLowerCase()

  if (key === 'held / risk') {
    return (
      Boolean(item.held) ||
      Number(item.riskScore || 0) > 0 ||
      flags.length > 0 ||
      issue.includes('held') ||
      issue.includes('risk') ||
      type.includes('held') ||
      type.includes('risk')
    )
  }
  if (key === 'schedule proposal') {
    return issue.includes('schedule') || issue.includes('proposal') || type.includes('schedule') || type.includes('proposal')
  }
  if (key === 'missing check-out') return issue.includes('missing check') || type.includes('missing')
  if (key === 'new device') return issue.includes('device') || type.includes('device') || flags.some((f) => f.includes('device'))
  if (key === 'late') return issue.startsWith('late') || type === 'late'
  if (key === 'leave') return issue.includes('leave') || type === 'leave'
  if (key === 'wrong time') return issue.includes('wrong time') || type.includes('wrong')
  return issue.startsWith(key)
}

function quickApproveReason(item) {
  const hay = `${item.issue || ''} ${item.type || ''} ${item.requestType || ''}`.toLowerCase()
  if (hay.includes('device')) return 'Device confirmed'
  if (hay.includes('schedule') || hay.includes('proposal')) return 'Schedule meets minimum days'
  if (hay.includes('leave')) return 'Approved medical or personal leave'
  return 'Verified with the internee'
}

function quickRejectReason(item) {
  const flags = normalizeFlags(item).map((f) => String(f).toLowerCase())
  if (flags.some((f) => f.includes('shared') || f.includes('fraud'))) {
    return 'Suspected device sharing / fraud'
  }
  return 'Reason does not match the record'
}

export function Exceptions() {
  const store = useStore()
  const { queue = [], decisions = [] } = store
  const role = store.profile?.role || store.user?.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'

  const [view, setView] = useState('pending')
  const [filter, setFilter] = useState('All')
  const [resolution, setResolution] = useState(null)
  const [busyId, setBusyId] = useState(null)

  const rows = useMemo(
    () => queue.filter((q) => matchesFilter(q, filter)),
    [queue, filter],
  )

  const sortedDecisions = decisions

  const handleQuickDecide = async (item, approve) => {
    if (isAuditor || busyId) return
    setBusyId(item.id)
    try {
      const reason = approve ? quickApproveReason(item) : quickRejectReason(item)
      await store.decide(item.id, approve, reason, 'Quick decision from Exceptions queue')
    } catch (err) {
      store.showToast?.(err?.message || 'Could not save quick decision')
    } finally {
      setBusyId(null)
    }
  }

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
              {rows.map((q) => {
                const flags = normalizeFlags(q)
                const riskScore = q.riskScore != null ? Number(q.riskScore) : null
                const isBusy = busyId === q.id
                return (
                  <div className="card card--flat" key={q.id}>
                    <div className="row row-12" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                      <Avatar initials={q.initials || 'IN'} size={32} tone="amber" />
                      <div className="grow" style={{ minWidth: 220 }}>
                        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                          <span className="strong">{q.name}</span>
                          <Badge status="held">{q.issue}</Badge>
                          {riskScore != null && riskScore > 0 && (
                            <span
                              className={`badge ${riskScore >= 70 ? 'badge--absent' : 'badge--late'}`}
                              title="Risk score"
                            >
                              Risk {riskScore}
                            </span>
                          )}
                          {flags.map((f) => (
                            <span key={f} className="badge badge--manual">
                              {formatFlagLabel(f)}
                            </span>
                          ))}
                          {q.campus && <span className="caption muted">{q.campus}</span>}
                        </div>
                        <div className="caption muted mono mt-4">{q.requested}</div>
                        {q.reason && (
                          <p className="body mt-8" style={{ fontSize: 14 }}>
                            “{q.reason}”
                          </p>
                        )}
                      </div>
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        {!isAuditor ? (
                          <>
                            <Button
                              variant="primary"
                              onClick={() => handleQuickDecide(q, true)}
                              loading={isBusy}
                              disabled={Boolean(busyId && !isBusy)}
                              style={{ height: 36, fontSize: 13, padding: '0 12px' }}
                            >
                              <Icon name="check" size={14} />
                              Approve
                            </Button>
                            <Button
                              variant="danger"
                              onClick={() => handleQuickDecide(q, false)}
                              disabled={Boolean(busyId)}
                              style={{ height: 36, fontSize: 13, padding: '0 12px' }}
                            >
                              <Icon name="x" size={14} />
                              Reject
                            </Button>
                            <Button
                              variant="secondary"
                              onClick={() => setResolution(q)}
                              disabled={Boolean(busyId)}
                              style={{ height: 36, fontSize: 13 }}
                            >
                              Review
                            </Button>
                          </>
                        ) : (
                          <Button
                            variant="secondary"
                            onClick={() => setResolution(q)}
                            style={{ height: 36, fontSize: 13 }}
                          >
                            Inspect
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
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
          onDone={async (approve, reason, note, correctedTime) => {
            await store.decide(resolution.id, approve, reason, note, correctedTime)
            setResolution(null)
          }}
        />
      )}
    </SupervisorShell>
  )
}
