import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { toCsv, download } from '../../lib/csv.js'
import { ADMIN_CAMPUSES } from '../../data/seed.js'
import { iso } from '../../lib/format.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const RANGES = [
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'this_month', label: 'This month' },
  { value: 'custom', label: 'Custom range…' },
]

const PROGRAMMES = [
  'All programmes',
  'Data & Analytics',
  'Engineering',
  'Product Design',
  'Finance',
  'Marketing',
  'Operations',
]

export function Reports() {
  const store = useStore()
  const { roster, now } = store
  const [range, setRange] = useState('this_week')
  const [from, setFrom] = useState(() => {
    const d = new Date(now)
    d.setDate(d.getDate() - 7)
    return iso(d)
  })
  const [to, setTo] = useState(() => iso(now))
  const [campus, setCampus] = useState('All campuses')
  const [programme, setProgramme] = useState('All programmes')
  const [reportData, setReportData] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetchReport = useCallback(
    async (notify = false) => {
      const params = {
        range,
        ...(range === 'custom' && from ? { from } : {}),
        ...(range === 'custom' && to ? { to } : {}),
        ...(campus !== 'All campuses' ? { campus } : {}),
        ...(programme !== 'All programmes' ? { programme } : {}),
      }

      if (!api?.getReports) {
        if (notify) store.showToast('Preview refreshed')
        return
      }

      setLoading(true)
      try {
        const res = await api.getReports(params)
        setReportData(res)
        if (notify) store.showToast('Report updated')
      } catch {
        setReportData(null)
        if (notify) store.showToast('Showing local roster preview')
      } finally {
        setLoading(false)
      }
    },
    [range, from, to, campus, programme, store],
  )

  useEffect(() => {
    if (range === 'custom' && (!from || !to)) return
    fetchReport(false)
  }, [range, from, to, campus, programme, fetchReport])

  const fallbackRows = useMemo(() => {
    return roster.filter((p) => {
      if (campus !== 'All campuses' && (p.campus || 'Lagos Main') !== campus) return false
      if (programme !== 'All programmes' && p.programme !== programme) return false
      return true
    })
  }, [roster, campus, programme])

  const rows = useMemo(() => {
    if (!reportData) return fallbackRows
    if (Array.isArray(reportData)) return reportData
    if (Array.isArray(reportData.rows)) return reportData.rows
    if (Array.isArray(reportData.records)) return reportData.records
    return fallbackRows
  }, [reportData, fallbackRows])

  const totals = useMemo(() => {
    const summary = reportData?.kpis || reportData?.summary
    if (summary && typeof summary.present === 'number') {
      const expected = summary.expected ?? rows.length
      const present = summary.present
      const late = summary.late ?? 0
      const rate = summary.rate ?? (expected ? Math.round(((present + late) / expected) * 100) : 0)
      return { expected, present, late, rate }
    }
    const present = rows.filter((p) => p.status === 'present' || p.status === 'manual').length
    const late = rows.filter((p) => p.status === 'late').length
    const expected = rows.length
    const rate = expected ? Math.round(((present + late) / expected) * 100) : 0
    return { expected, present, late, rate }
  }, [reportData, rows])

  const rangeLabel = RANGES.find((r) => r.value === range)?.label || range

  const exportCsv = () => {
    const csv = toCsv(rows, [
      { label: 'Name', value: (r) => r.name },
      { label: 'Programme', value: (r) => r.programme },
      { label: 'Campus', value: (r) => r.campus || 'Lagos Main' },
      ...(rows.some((r) => r.date) ? [{ label: 'Date', value: (r) => r.date }] : []),
      { label: 'Status', value: (r) => r.status },
      { label: 'In', value: (r) => r.in || r.inTime || '' },
      { label: 'Out', value: (r) => r.out || r.outTime || '' },
      { label: 'Method', value: (r) => r.method || '' },
    ])
    download(`attendance-${range}-${now.toISOString().slice(0, 10)}.csv`, csv)
    store.showToast(`Exported ${rows.length} rows as CSV`)
  }

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Reports"
        title="Attendance report"
        meta="Filter by date range, campus, or programme and export the exact rows as CSV."
        actions={
          <Button onClick={exportCsv} disabled={rows.length === 0}>
            <Icon name="download" size={16} />
            Export CSV
          </Button>
        }
      />

      <div className="card card--flat mb-16">
        <div className="row row-12" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="field" style={{ minWidth: 170 }}>
            <span className="field__label">Range</span>
            <select
              className="select"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              style={{ height: 40 }}
              aria-label="Report range"
            >
              {RANGES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          {range === 'custom' && (
            <>
              <div className="field" style={{ minWidth: 155 }}>
                <span className="field__label">From</span>
                <input
                  type="date"
                  className="input mono"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  style={{ height: 40 }}
                  aria-label="From date"
                />
              </div>
              <div className="field" style={{ minWidth: 155 }}>
                <span className="field__label">To</span>
                <input
                  type="date"
                  className="input mono"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  style={{ height: 40 }}
                  aria-label="To date"
                />
              </div>
            </>
          )}

          <div className="field" style={{ minWidth: 170 }}>
            <span className="field__label">Campus</span>
            <select
              className="select"
              value={campus}
              onChange={(e) => setCampus(e.target.value)}
              style={{ height: 40 }}
              aria-label="Report campus"
            >
              <option value="All campuses">All campuses</option>
              {ADMIN_CAMPUSES.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field" style={{ minWidth: 180 }}>
            <span className="field__label">Programme</span>
            <select
              className="select"
              value={programme}
              onChange={(e) => setProgramme(e.target.value)}
              style={{ height: 40 }}
              aria-label="Report programme"
            >
              {PROGRAMMES.map((prog) => (
                <option key={prog} value={prog}>
                  {prog}
                </option>
              ))}
            </select>
          </div>

          <span className="grow" />
          <Button
            variant="secondary"
            onClick={() => fetchReport(true)}
            loading={loading}
            style={{ alignSelf: 'flex-end', height: 40 }}
          >
            Apply
          </Button>
        </div>
      </div>

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <Kpi label="Expected" value={totals.expected} />
        <Kpi label="Present" value={totals.present} />
        <Kpi label="Late" value={totals.late} tone="late" />
        <Kpi label="Attendance rate" value={`${totals.rate}%`} />
      </div>

      <div className="row between mt-24 mb-8">
        <span className="eyebrow">
          Preview · {rangeLabel.toLowerCase()} · {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </span>
        {loading && <span className="caption muted">Loading…</span>}
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Programme</th>
              <th>Campus</th>
              <th>Status</th>
              <th className="num">In</th>
              <th className="num">Out</th>
              <th>Method</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <div className="empty" style={{ padding: 32 }}>
                    <Icon name="file" size={28} />
                    <div className="empty__title">No matching attendance rows</div>
                    <div className="empty__body">
                      Try selecting a wider date range or clearing the campus/programme filter.
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              rows.map((p, idx) => (
                <tr key={p.id ? `${p.id}-${p.date || idx}` : idx}>
                  <td>
                    <div className="strong">{p.name}</div>
                    {p.date && <div className="caption mono muted">{p.date}</div>}
                  </td>
                  <td className="caption muted">{p.programme || '—'}</td>
                  <td className="caption muted">{p.campus || 'Lagos Main'}</td>
                  <td>
                    <Badge status={p.status} />
                  </td>
                  <td className="num">{p.in || p.inTime || '—'}</td>
                  <td className="num">{p.out || p.outTime || '—'}</td>
                  <td className="caption muted">{p.method || '—'}</td>
                </tr>
              ))
            )}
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
