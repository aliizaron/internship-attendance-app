import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { formatFlagLabel, normalizeFlags } from './Decision.jsx'
import { toCsv, download } from '../../lib/csv.js'
import { ADMIN_CAMPUSES, durationLabel } from '../../data/seed.js'
import { iso } from '../../lib/format.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const REPORT_TYPES = [
  { value: 'daily', label: 'Daily Roster (C.1)' },
  { value: 'weekly', label: 'Weekly Compliance (C.2)' },
  { value: 'monthly', label: 'Monthly Summary (C.3)' },
  { value: 'daily_detail', label: '14-Column Daily Detail' },
  { value: 'exceptions', label: 'Exception Report' },
]

const RANGES = [
  { value: 'today', label: 'Today / Daily' },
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

function normStatus(s) {
  return String(s || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function deriveComplianceState(row) {
  if (row.complianceState) return row.complianceState
  if (row.compliance) return row.compliance
  const st = normStatus(row.status)
  if (st === 'excused') return 'excused'
  const committed = Number(row.committedDays ?? row.days?.length ?? 2)
  const attended = Number(
    row.daysPresent != null
      ? Number(row.daysPresent || 0) + Number(row.daysLate || 0)
      : st === 'present' || st === 'late' || st === 'manual' || st === 'half_day'
        ? 1
        : 0,
  )
  const excused = Number(row.daysExcused ?? (st === 'excused' ? 1 : 0))
  if (attended + excused >= committed) return 'compliant'
  if (attended + excused > 0) return 'at_risk'
  return 'shortfall'
}

export function Reports() {
  const store = useStore()
  const { roster = [], queue = [], decisions = [], now } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isCampusLocked = role === 'supervisor' || role === 'campus_admin'
  const lockedCampus = profile.campus || 'Kampala Central Office'

  const [reportType, setReportType] = useState('daily')
  const [range, setRange] = useState('this_week')
  const [from, setFrom] = useState(() => {
    const d = new Date(now)
    d.setDate(d.getDate() - 7)
    return iso(d)
  })
  const [to, setTo] = useState(() => iso(now))
  const [campus, setCampus] = useState(() => (isCampusLocked ? lockedCampus : 'All locations'))
  const [programme, setProgramme] = useState('All programmes')
  const [reportData, setReportData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [exportingFormat, setExportingFormat] = useState(null)

  useEffect(() => {
    if (isCampusLocked) setCampus(lockedCampus)
  }, [isCampusLocked, lockedCampus])

  const effectiveCampus = isCampusLocked ? lockedCampus : campus

  const dateBounds = useMemo(() => {
    const todayStr = iso(now)
    if (range === 'today') return { from: todayStr, to: todayStr }
    if (range === 'custom') return { from, to }
    if (range === 'this_month') return { from: `${todayStr.slice(0, 7)}-01`, to: todayStr }
    const dayIdx = (now.getDay() + 6) % 7
    const monday = new Date(now)
    monday.setDate(now.getDate() - dayIdx)
    if (range === 'last_week') {
      const lastMon = new Date(monday)
      lastMon.setDate(monday.getDate() - 7)
      const lastSun = new Date(monday)
      lastSun.setDate(monday.getDate() - 1)
      return { from: iso(lastMon), to: iso(lastSun) }
    }
    return { from: iso(monday), to: todayStr }
  }, [range, from, to, now])

  const fetchReport = useCallback(
    async (notify = false) => {
      const params = {
        type: reportType,
        range,
        from: dateBounds.from,
        to: dateBounds.to,
        ...(effectiveCampus !== 'All locations' ? { campus: effectiveCampus } : {}),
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
    [reportType, range, dateBounds, effectiveCampus, programme, store],
  )

  useEffect(() => {
    if (range === 'custom' && (!from || !to)) return
    fetchReport(false)
  }, [reportType, range, from, to, effectiveCampus, programme, fetchReport])

  const fallbackRows = useMemo(() => {
    if (reportType === 'exceptions') {
      const pending = queue.map((q) => ({
        ...q,
        status: 'held',
        date: q.targetDate || iso(now),
        decisionState: 'Pending',
      }))
      const resolved = decisions.map((d) => ({
        ...d,
        name: d.personName || d.name || d.target || `Exception ${d.id}`,
        status: d.approve ? 'present' : 'absent',
        decisionState: d.approve ? 'Approved' : 'Rejected',
        date: d.date || d.at || iso(now),
      }))
      return [...pending, ...resolved].filter((r) => {
        if (effectiveCampus !== 'All locations' && (r.campus || 'Kampala Central Office') !== effectiveCampus) return false
        if (programme !== 'All programmes' && r.programme && r.programme !== programme) return false
        return true
      })
    }

    return roster
      .filter((p) => {
        if (effectiveCampus !== 'All locations' && (p.campus || 'Kampala Central Office') !== effectiveCampus) return false
        if (programme !== 'All programmes' && p.programme !== programme) return false
        return true
      })
      .map((p) => ({
        ...p,
        date: p.date || dateBounds.to || iso(now),
        duration: durationLabel(p.in || p.inTime, p.out || p.outTime) || '—',
        complianceState: deriveComplianceState(p),
      }))
  }, [reportType, roster, queue, decisions, effectiveCampus, programme, now, dateBounds])

  const rows = useMemo(() => {
    if (!reportData) return fallbackRows
    if (Array.isArray(reportData)) return reportData
    if (Array.isArray(reportData.rows)) return reportData.rows
    if (Array.isArray(reportData.records)) return reportData.records
    return fallbackRows
  }, [reportData, fallbackRows])

  const totals = useMemo(() => {
    const summary = reportData?.kpis || reportData?.summary || {}
    let present = 0
    let late = 0
    let excused = 0
    let halfDay = 0
    let extra = 0
    let absent = 0
    let compliant = 0
    let atRisk = 0
    let shortfall = 0
    let compExcused = 0

    rows.forEach((r) => {
      const st = normStatus(r.status)
      if (st === 'late') late++
      else if (st === 'excused') excused++
      else if (st === 'half_day') halfDay++
      else if (st === 'extra') extra++
      else if (st === 'absent') absent++
      else if (st === 'present' || st === 'manual') present++

      if (r.isExtra || r.extraDay) extra++

      const comp = normStatus(deriveComplianceState(r))
      if (comp === 'compliant') compliant++
      else if (comp === 'at_risk') atRisk++
      else if (comp === 'excused') compExcused++
      else shortfall++
    })

    const expected = summary.expected ?? rows.length
    const finalPresent = summary.present ?? present
    const finalLate = summary.late ?? late
    const finalExcused = summary.excused ?? excused
    const finalHalfDay = summary.halfDay ?? summary.half_day ?? halfDay
    const finalExtra = summary.extra ?? extra
    const finalAbsent = summary.absent ?? absent
    const rate =
      summary.rate ??
      summary.attendanceRate ??
      (expected ? Math.round(((finalPresent + finalLate + finalHalfDay) / expected) * 100) : 0)

    return {
      expected,
      present: finalPresent,
      late: finalLate,
      excused: finalExcused,
      halfDay: finalHalfDay,
      extra: finalExtra,
      absent: finalAbsent,
      rate,
      compliant: summary.compliant ?? compliant,
      atRisk: summary.atRisk ?? summary.at_risk ?? atRisk,
      shortfall: summary.shortfall ?? shortfall,
      compExcused: summary.complianceExcused ?? compExcused,
    }
  }, [reportData, rows])

  const rangeLabel = RANGES.find((r) => r.value === range)?.label || range
  const typeLabel = REPORT_TYPES.find((t) => t.value === reportType)?.label || reportType

  const exportLocalCsvFallback = () => {
    const csv = toCsv(rows, [
      { label: 'Date', value: (r) => r.date || dateBounds.to || '' },
      { label: 'Member / Staff ID', value: (r) => r.studentRef || '' },
      { label: 'Name', value: (r) => r.name || '' },
      { label: 'Cohort', value: (r) => r.cohort || '' },
      { label: 'Programme', value: (r) => r.programme || '' },
      { label: 'Project Location', value: (r) => r.campus || 'Kampala Central Office' },
      { label: 'Status', value: (r) => r.status || '' },
      { label: 'In', value: (r) => r.in || r.inTime || '' },
      { label: 'Out', value: (r) => r.out || r.outTime || '' },
      { label: 'Method', value: (r) => r.method || '' },
    ])
    download(`ias-${reportType}-${range}-${iso(now)}.csv`, csv)
  }

  const handleExport = async (format) => {
    if (exportingFormat) return
    setExportingFormat(format)
    try {
      const params = {
        type: reportType,
        format,
        range,
        from: dateBounds.from,
        to: dateBounds.to,
        ...(effectiveCampus !== 'All locations' ? { campus: effectiveCampus } : {}),
        ...(programme !== 'All programmes' ? { programme } : {}),
      }

      const url =
        typeof api?.getReportExportUrl === 'function'
          ? api.getReportExportUrl(params)
          : `/api/reports/export?${new URLSearchParams(
              Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''),
            ).toString()}`

      const token = api?.getAuthToken ? api.getAuthToken() : ''
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })

      if (!res.ok) {
        if (format === 'csv') {
          exportLocalCsvFallback()
          store.showToast(`Exported ${rows.length} rows as CSV (local fallback)`)
          return
        }
        const errData = await res.json().catch(() => null)
        throw new Error(errData?.error || errData?.message || `Server export failed (${res.status})`)
      }

      const blob = await res.blob()
      const cd = res.headers.get('content-disposition') || ''
      const match = cd.match(/filename="?([^"]+)"?/i)
      const filename = match?.[1] || `ias-${reportType}-${range}-${iso(now)}.${format}`
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
      store.showToast(`Exported watermarked ${format.toUpperCase()} (${typeLabel})`)
    } catch (err) {
      if (format === 'csv') {
        exportLocalCsvFallback()
        store.showToast(`Exported ${rows.length} rows as CSV`)
      } else {
        store.showToast(err?.message || 'PDF export failed')
      }
    } finally {
      setExportingFormat(null)
    }
  }

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Reports"
        title="Attendance reports"
        meta="Select a standard IAS report type, date range, location, or programme and export watermarked CSV or PDF."
        actions={
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <Button
              variant="secondary"
              onClick={() => handleExport('csv')}
              loading={exportingFormat === 'csv'}
              disabled={rows.length === 0 || Boolean(exportingFormat)}
            >
              <Icon name="download" size={16} />
              Export CSV
            </Button>
            <Button
              onClick={() => handleExport('pdf')}
              loading={exportingFormat === 'pdf'}
              disabled={rows.length === 0 || Boolean(exportingFormat)}
            >
              <Icon name="file" size={16} />
              Export PDF
            </Button>
          </div>
        }
      />

      <div className="card card--flat mb-16">
        <div className="row row-12" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="field" style={{ minWidth: 205 }}>
            <span className="field__label">Report Type</span>
            <select
              className="select"
              value={reportType}
              onChange={(e) => setReportType(e.target.value)}
              style={{ height: 40 }}
              aria-label="Report type"
            >
              {REPORT_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field" style={{ minWidth: 165 }}>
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
              <div className="field" style={{ minWidth: 150 }}>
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
              <div className="field" style={{ minWidth: 150 }}>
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

          <div className="field" style={{ minWidth: 165 }}>
            <span className="field__label">Project Location</span>
            <select
              className="select"
              value={effectiveCampus}
              disabled={isCampusLocked}
              onChange={(e) => setCampus(e.target.value)}
              style={{ height: 40 }}
              aria-label="Report location"
            >
              {isCampusLocked ? (
                <option value={lockedCampus}>{lockedCampus} (Locked)</option>
              ) : (
                <>
                  <option value="All locations">All locations</option>
                  {ADMIN_CAMPUSES.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          <div className="field" style={{ minWidth: 175 }}>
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

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
        <Kpi label="Expected" value={totals.expected} />
        <Kpi label="Present" value={totals.present} />
        <Kpi label="Late" value={totals.late} tone="late" />
        <Kpi label="Excused" value={totals.excused} />
        <Kpi label="Half-day" value={totals.halfDay} tone="late" />
        <Kpi label="Extra" value={totals.extra} />
        <Kpi label="Attendance rate" value={`${totals.rate}%`} />
      </div>

      <div className="card card--flat mt-12" style={{ padding: '14px 18px' }}>
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <span className="eyebrow">Weekly compliance states</span>
          <div className="row row-12" style={{ flexWrap: 'wrap' }}>
            <span className="badge badge--present">Compliant: {totals.compliant}</span>
            <span className="badge badge--late">At risk: {totals.atRisk}</span>
            <span className="badge badge--absent">Shortfall: {totals.shortfall}</span>
            <span className="badge badge--excused">Excused: {totals.compExcused}</span>
          </div>
        </div>
      </div>

      <div className="row between mt-24 mb-8">
        <span className="eyebrow">
          {typeLabel} · {rangeLabel.toLowerCase()} · {rows.length} {rows.length === 1 ? 'row' : 'rows'}
        </span>
        {loading && <span className="caption muted">Loading…</span>}
      </div>

      <div className="table-wrap">
        {reportType === 'daily_detail' ? (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Member / Staff ID</th>
                <th>Name</th>
                <th>Cohort</th>
                <th>Programme</th>
                <th>Project Location</th>
                <th>Scheduled</th>
                <th>Status</th>
                <th className="num">Check-In</th>
                <th className="num">Check-Out</th>
                <th className="num">Duration</th>
                <th>Method</th>
                <th className="num">Risk</th>
                <th>Flags / Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={14}>
                    <div className="empty" style={{ padding: 32 }}>
                      <Icon name="file" size={28} />
                      <div className="empty__title">No matching attendance rows</div>
                      <div className="empty__body">
                        Try selecting a wider date range or clearing the location/programme filter.
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((p, idx) => {
                  const flags = normalizeFlags(p)
                  return (
                    <tr key={p.id ? `${p.id}-${p.date || idx}` : idx}>
                      <td className="mono-sm muted">{p.date || dateBounds.to || '—'}</td>
                      <td className="mono-sm muted">{p.studentRef || '—'}</td>
                      <td className="strong">{p.name}</td>
                      <td className="caption muted">{p.cohort || '—'}</td>
                      <td className="caption muted">{p.programme || '—'}</td>
                      <td className="caption muted">{p.campus || 'Kampala Central Office'}</td>
                      <td className="caption">{p.expectedToday === false ? 'No' : 'Yes'}</td>
                      <td>
                        <Badge status={normStatus(p.status) === 'half_day' ? 'late' : p.status}>
                          {normStatus(p.status) === 'half_day' ? 'Half-day' : undefined}
                        </Badge>
                      </td>
                      <td className="num">{p.in || p.inTime || '—'}</td>
                      <td className="num">{p.out || p.outTime || '—'}</td>
                      <td className="num">{p.duration || durationLabel(p.in || p.inTime, p.out || p.outTime) || '—'}</td>
                      <td className="caption muted">{p.method || '—'}</td>
                      <td className="num">{p.riskScore != null ? p.riskScore : '0'}</td>
                      <td className="caption muted">
                        {flags.length > 0 ? flags.map(formatFlagLabel).join(', ') : p.note || '—'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        ) : reportType === 'weekly' ? (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Programme</th>
                <th>Project Location</th>
                <th className="num">Committed</th>
                <th className="num">Present</th>
                <th className="num">Late</th>
                <th className="num">Excused</th>
                <th>Compliance</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={8}>
                    <div className="empty" style={{ padding: 32 }}>
                      <Icon name="file" size={28} />
                      <div className="empty__title">No matching weekly compliance rows</div>
                      <div className="empty__body">
                        Try selecting a wider date range or clearing the location/programme filter.
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((p, idx) => {
                  const comp = deriveComplianceState(p)
                  const badgeMap = {
                    compliant: { status: 'present', label: 'Compliant' },
                    at_risk: { status: 'late', label: 'At risk' },
                    excused: { status: 'excused', label: 'Excused' },
                    shortfall: { status: 'absent', label: 'Shortfall' },
                  }
                  const b = badgeMap[normStatus(comp)] || badgeMap.shortfall
                  return (
                    <tr key={p.id || idx}>
                      <td>
                        <div className="strong">{p.name}</div>
                        {p.studentRef && <div className="caption mono muted">{p.studentRef}</div>}
                      </td>
                      <td className="caption muted">{p.programme || '—'}</td>
                      <td className="caption muted">{p.campus || 'Kampala Central Office'}</td>
                      <td className="num">{p.committedDays ?? p.days?.length ?? 2}</td>
                      <td className="num">{p.daysPresent ?? (normStatus(p.status) === 'present' ? 1 : 0)}</td>
                      <td className="num">{p.daysLate ?? (normStatus(p.status) === 'late' ? 1 : 0)}</td>
                      <td className="num">{p.daysExcused ?? (normStatus(p.status) === 'excused' ? 1 : 0)}</td>
                      <td>
                        <Badge status={b.status}>{b.label}</Badge>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        ) : reportType === 'exceptions' ? (
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Member</th>
                <th>Issue / Type</th>
                <th>Status</th>
                <th className="num">Risk Score</th>
                <th>Flags</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty" style={{ padding: 32 }}>
                      <Icon name="file" size={28} />
                      <div className="empty__title">No matching exception rows</div>
                      <div className="empty__body">
                        No pending or resolved exceptions match your current filters.
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((r, idx) => {
                  const flags = normalizeFlags(r)
                  return (
                    <tr key={r.id || idx}>
                      <td className="mono-sm muted">{r.date || '—'}</td>
                      <td>
                        <div className="strong">{r.name || r.personName || '—'}</div>
                        <div className="caption muted">{r.campus || 'Kampala Central Office'}</div>
                      </td>
                      <td className="body">{r.issue || r.type || r.requested || 'Exception'}</td>
                      <td>
                        <Badge status={r.status || 'held'}>{r.decisionState || undefined}</Badge>
                      </td>
                      <td className="num">{r.riskScore != null ? r.riskScore : '0'}</td>
                      <td className="caption muted">
                        {flags.length > 0 ? flags.map(formatFlagLabel).join(', ') : '—'}
                      </td>
                      <td className="caption muted">{r.reason || r.note || '—'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Programme</th>
                <th>Project Location</th>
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
                        Try selecting a wider date range or clearing the location/programme filter.
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((p, idx) => {
                  const st = normStatus(p.status)
                  return (
                    <tr key={p.id ? `${p.id}-${p.date || idx}` : idx}>
                      <td>
                        <div className="strong">{p.name}</div>
                        {p.date && <div className="caption mono muted">{p.date}</div>}
                      </td>
                      <td className="caption muted">{p.programme || '—'}</td>
                      <td className="caption muted">{p.campus || 'Kampala Central Office'}</td>
                      <td>
                        <Badge status={st === 'half_day' ? 'late' : p.status}>
                          {st === 'half_day' ? 'Half-day' : undefined}
                        </Badge>
                      </td>
                      <td className="num">{p.in || p.inTime || '—'}</td>
                      <td className="num">{p.out || p.outTime || '—'}</td>
                      <td className="caption muted">{p.method || '—'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="inline-note inline-note--info mt-16">
        <Icon name="info" size={16} />
        Hours are only counted when both check-in and check-out exist. Rows with a missing check-out
        are flagged, not estimated. Server exports include compliance watermarks and timestamps.
      </div>
    </SupervisorShell>
  )
}
