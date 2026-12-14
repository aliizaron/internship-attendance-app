import { useMemo, useState } from 'react'
import { Badge, Button, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { toCsv, download } from '../../lib/csv.js'
import { ADMIN_CAMPUSES } from '../../data/seed.js'

export function Reports() {
  const store = useStore()
  const { roster, now } = store
  const [range, setRange] = useState('This week')
  const [campus, setCampus] = useState('All campuses')

  const totals = useMemo(() => {
    const present = roster.filter((p) => p.status === 'present').length
    const late = roster.filter((p) => p.status === 'late').length
    const absent = roster.filter((p) => p.status === 'absent').length
    const counted = roster.length || 1
    return { present, late, absent, rate: Math.round(((present + late) / counted) * 100) }
  }, [roster])

  const exportCsv = () => {
    const csv = toCsv(roster, [
      { label: 'Name', value: (r) => r.name },
      { label: 'Programme', value: (r) => r.programme },
      { label: 'Status', value: (r) => r.status },
      { label: 'In', value: (r) => r.in },
      { label: 'Out', value: (r) => r.out },
      { label: 'Method', value: (r) => r.method },
    ])
    download(`attendance-${now.toISOString().slice(0, 10)}.csv`, csv)
    store.showToast('Report exported as CSV')
  }

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Reports"
        title="Attendance report"
        meta="CSV is the only export in v1. PDF comes later."
        actions={
          <Button onClick={exportCsv}>
            <Icon name="download" size={16} />
            Export CSV
          </Button>
        }
      />

      <div className="card card--flat mb-16">
        <div className="row row-12" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="field" style={{ minWidth: 180 }}>
            <span className="field__label">Range</span>
            <select className="select" value={range} onChange={(e) => setRange(e.target.value)} style={{ height: 40 }}>
              <option>This week</option>
              <option>Last week</option>
              <option>This month</option>
              <option>Custom range…</option>
            </select>
          </div>
          <div className="field" style={{ minWidth: 180 }}>
            <span className="field__label">Campus</span>
            <select className="select" value={campus} onChange={(e) => setCampus(e.target.value)} style={{ height: 40 }}>
              <option>All campuses</option>
              {ADMIN_CAMPUSES.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="field" style={{ minWidth: 180 }}>
            <span className="field__label">Programme</span>
            <select className="select" style={{ height: 40 }} defaultValue="All programmes">
              <option>All programmes</option>
              <option>Data &amp; Analytics</option>
              <option>Engineering</option>
              <option>Product Design</option>
              <option>Finance</option>
              <option>Marketing</option>
              <option>Operations</option>
            </select>
          </div>
          <span className="grow" />
          <Button variant="secondary" onClick={() => store.showToast('Preview refreshed')} style={{ alignSelf: 'flex-end' }}>
            Apply
          </Button>
        </div>
      </div>

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <Kpi label="Expected" value={roster.length} />
        <Kpi label="Present" value={totals.present} />
        <Kpi label="Late" value={totals.late} tone="late" />
        <Kpi label="Attendance rate" value={`${totals.rate}%`} />
      </div>

      <div className="eyebrow mt-24 mb-8">Preview · {range.toLowerCase()}</div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Programme</th>
              <th>Status</th>
              <th className="num">In</th>
              <th className="num">Out</th>
              <th>Method</th>
            </tr>
          </thead>
          <tbody>
            {roster.slice(0, 8).map((p) => (
              <tr key={p.id}>
                <td className="strong">{p.name}</td>
                <td className="caption muted">{p.programme}</td>
                <td>
                  <Badge status={p.status} />
                </td>
                <td className="num">{p.in || '—'}</td>
                <td className="num">{p.out || '—'}</td>
                <td className="caption muted">{p.method || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inline-note inline-note--info mt-16">
        <Icon name="info" size={16} />
        Hours are only counted when both check-in and check-out exist. Rows with a missing check-out
        are flagged, not estimated.
      </div>
    </SupervisorShell>
  )
}
