import { useState } from 'react'
import { Avatar, Badge, Button, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision } from './Decision.jsx'

const FILTERS = ['All', 'Missing check-out', 'New device', 'Late']

export function Exceptions() {
  const store = useStore()
  const { queue } = store
  const [filter, setFilter] = useState('All')
  const [resolution, setResolution] = useState(null)

  const rows = queue.filter((q) => filter === 'All' || q.issue.startsWith(filter))

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Queue"
        title="Exceptions"
        meta="One decision per item. Every decision is logged with a reason."
      />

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
          <p className="body muted mt-4">Every exception today has been decided.</p>
        </div>
      ) : (
        <div className="stack stack-12">
          {rows.map((q) => (
            <div className="card card--flat" key={q.id}>
              <div className="row row-12" style={{ alignItems: 'flex-start' }}>
                <Avatar initials={q.initials} size={32} tone="amber" />
                <div className="grow">
                  <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                    <span className="strong">{q.name}</span>
                    <Badge status="held">{q.issue}</Badge>
                  </div>
                  <div className="caption muted mono mt-4">{q.requested}</div>
                  <p className="body mt-8" style={{ fontSize: 14 }}>
                    “{q.reason}”
                  </p>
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
        Batch approve is disabled in this demo. Each decision needs its own reason.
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
