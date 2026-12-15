import { useMemo, useState } from 'react'
import { Badge, Button, Empty, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { ALL_ROLES, ROLE_LABELS, downloadWatermarkedReport, recordRestoreDrillEntry } from './adminApi.js'

const AUDIT_CATEGORIES = [
  { value: 'all', label: 'All categories' },
  { value: 'auth', label: 'Authentication' },
  { value: 'attendance', label: 'Attendance & Scans' },
  { value: 'exception', label: 'Exceptions & Decisions' },
  { value: 'user', label: 'Users & Devices' },
  { value: 'campus', label: 'Project Locations, Teams & Holidays' },
  { value: 'settings', label: 'Rules & Settings' },
  { value: 'flag', label: 'Fraud & Compliance Flags' },
  { value: 'retention', label: 'Privacy & Retention' },
  { value: 'restore', label: 'Restore Drills' },
]

export function TabAudit({
  auditLogs,
  integrityValid,
  restoreDrills,
  access,
  store,
  onReload,
}) {
  const { isAuditor, canManageGlobal, user } = access

  const [query, setQuery] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [exporting, setExporting] = useState('')

  // Restore drill modal
  const [drillOpen, setDrillOpen] = useState(false)
  const [drillForm, setDrillForm] = useState({
    executedAt: new Date().toISOString().slice(0, 16),
    executedBy: user?.name || user?.email || 'Programme Admin',
    outcome: 'passed',
    rtoSeconds: 180,
    notes: '',
  })
  const [drillSaving, setDrillSaving] = useState(false)
  const [drillErr, setDrillErr] = useState('')

  const filteredAudit = useMemo(() => {
    const q = query.trim().toLowerCase()
    return auditLogs.filter((entry) => {
      const ts = String(entry.timestamp || entry.createdAt || entry.at || '')
      const datePart = /^\d{4}-\d{2}-\d{2}/.test(ts) ? ts.slice(0, 10) : ''
      if (fromDate && datePart && datePart < fromDate) return false
      if (toDate && datePart && datePart > toDate) return false

      const entryRole = String(entry.actorRole || entry.role || '').toLowerCase()
      const normRole = entryRole === 'admin' ? 'programme_admin' : entryRole
      if (roleFilter !== 'all' && normRole !== roleFilter && entryRole !== roleFilter) return false

      const catStr = `${entry.category || ''} ${entry.action || ''} ${entry.type || ''}`.toLowerCase()
      if (categoryFilter !== 'all') {
        if (categoryFilter === 'exception') {
          if (!catStr.includes('exception') && !catStr.includes('decision') && !catStr.includes('request')) return false
        } else if (!catStr.includes(categoryFilter)) {
          return false
        }
      }

      if (!q) return true
      const detailText =
        typeof entry.details === 'string' ? entry.details : JSON.stringify(entry.details || '')
      return `${entry.actor || entry.actorName || entry.actorEmail || ''} ${entry.target || entry.targetId || ''} ${entry.summary || ''} ${detailText} ${entry.reason || ''} ${catStr}`
        .toLowerCase()
        .includes(q)
    })
  }, [auditLogs, query, fromDate, toDate, roleFilter, categoryFilter])

  const handleExport = async (format) => {
    setExporting(format)
    try {
      const res = await downloadWatermarkedReport({
        type: 'audit',
        format,
        params: {
          ...(fromDate ? { from: fromDate } : {}),
          ...(toDate ? { to: toDate } : {}),
          ...(roleFilter !== 'all' ? { actorRole: roleFilter } : {}),
          ...(categoryFilter !== 'all' ? { category: categoryFilter } : {}),
          ...(query.trim() ? { q: query.trim() } : {}),
        },
        store,
        filename: `ias-audit-log-${new Date().toISOString().slice(0, 10)}.${format}`,
        fallbackRows: filteredAudit,
        fallbackColumns: [
          { label: 'Timestamp', value: (r) => r.timestamp || r.createdAt || r.at || '' },
          { label: 'Category', value: (r) => r.category || r.action || r.type || '' },
          { label: 'Actor', value: (r) => r.actor || r.actorName || r.actorEmail || '' },
          { label: 'Actor Role', value: (r) => r.actorRole || '' },
          { label: 'Target', value: (r) => r.target || r.targetId || '' },
          {
            label: 'Details',
            value: (r) =>
              r.summary ||
              (typeof r.details === 'string' ? r.details : JSON.stringify(r.details || '')) ||
              r.reason ||
              '',
          },
          { label: 'Hash', value: (r) => r.hash || '' },
        ],
      })
      store.showToast(`Exported ${format.toUpperCase()} (${res.filename})`)
    } catch (err) {
      store.showToast(err?.message || `Could not export ${format.toUpperCase()}`)
    } finally {
      setExporting('')
    }
  }

  const submitDrill = async (e) => {
    e?.preventDefault()
    if (!drillForm.executedBy.trim() || !drillForm.notes.trim()) {
      setDrillErr('Executed by and verification notes are required.')
      return
    }
    setDrillSaving(true)
    setDrillErr('')
    try {
      await recordRestoreDrillEntry(
        {
          executedAt: drillForm.executedAt ? new Date(drillForm.executedAt).toISOString() : new Date().toISOString(),
          executedBy: drillForm.executedBy.trim(),
          outcome: drillForm.outcome,
          rtoSeconds: Number(drillForm.rtoSeconds) || 0,
          notes: drillForm.notes.trim(),
        },
        store,
      )
      setDrillOpen(false)
      setDrillForm((f) => ({ ...f, notes: '' }))
      store.showToast('Recorded quarterly backup & restore drill')
      await onReload()
    } catch (err) {
      setDrillErr(err?.message || 'Failed to record restore drill.')
    } finally {
      setDrillSaving(false)
    }
  }

  return (
    <div className="stack stack-24">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
          {integrityValid === false ? (
            <span className="badge badge--absent" data-testid="hash-chain-badge">
              <Icon name="alert" size={12} />
              Integrity warning
            </span>
          ) : (
            <span className="badge badge--present" data-testid="hash-chain-badge">
              <Icon name="lock" size={12} />
              Chain verified
            </span>
          )}
          <span className="caption muted">
            Tamper-evident SHA-256 hash chain ({auditLogs.length} entries)
          </span>
        </div>

        <div className="row row-8">
          <Button
            variant="secondary"
            onClick={() => handleExport('csv')}
            loading={exporting === 'csv'}
            style={{ height: 38 }}
          >
            <Icon name="download" size={15} />
            Export CSV
          </Button>
          <Button
            variant="secondary"
            onClick={() => handleExport('pdf')}
            loading={exporting === 'pdf'}
            style={{ height: 38 }}
          >
            <Icon name="file" size={15} />
            Export PDF
          </Button>
        </div>
      </div>

      <div className="card card--flat">
        <div className="row row-8" style={{ flexWrap: 'wrap', gap: 10 }}>
          <label className="search" style={{ width: 240, height: 40 }}>
            <Icon name="search" size={16} />
            <input
              placeholder="Search actor, target, summary"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search audit log"
            />
          </label>
          <input
            type="date"
            className="input mono-sm"
            style={{ width: 150, height: 40 }}
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="From date"
          />
          <input
            type="date"
            className="input mono-sm"
            style={{ width: 150, height: 40 }}
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="To date"
          />
          <select
            className="select"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            style={{ width: 165, height: 40 }}
            aria-label="Filter by actor role"
          >
            <option value="all">All actor roles</option>
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r] || r}
              </option>
            ))}
            <option value="system">System</option>
          </select>
          <select
            className="select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ width: 195, height: 40 }}
            aria-label="Filter by category"
          >
            {AUDIT_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Category / Action</th>
              <th>Actor &amp; Role</th>
              <th>Target</th>
              <th>Details &amp; Hash</th>
            </tr>
          </thead>
          <tbody>
            {filteredAudit.length === 0 ? (
              <tr>
                <td colSpan={5}>
                  <Empty
                    icon="lock"
                    title="No matching audit events"
                    body="Audit events appear here automatically with tamper-evident hash chain verification."
                  />
                </td>
              </tr>
            ) : (
              filteredAudit.slice(0, 150).map((entry, idx) => {
                const detailStr =
                  entry.summary ||
                  entry.reason ||
                  (typeof entry.details === 'string'
                    ? entry.details
                    : entry.details
                      ? JSON.stringify(entry.details)
                      : '—')
                return (
                  <tr key={entry.id || idx}>
                    <td className="mono-sm muted" style={{ whiteSpace: 'nowrap' }}>
                      {entry.timestamp || entry.createdAt || entry.at || '—'}
                    </td>
                    <td>
                      <Badge status="manual">{entry.category || entry.action || entry.type || 'Event'}</Badge>
                    </td>
                    <td>
                      <div className="body strong">
                        {entry.actorName || entry.actor || entry.actorEmail || 'System'}
                      </div>
                      {entry.actorRole && (
                        <div className="caption dim">{ROLE_LABELS[entry.actorRole] || entry.actorRole}</div>
                      )}
                    </td>
                    <td className="body">{entry.target || entry.targetId || '—'}</td>
                    <td>
                      <div className="body muted">{detailStr}</div>
                      {entry.hash && (
                        <div className="caption dim mono-sm">#{String(entry.hash).slice(0, 12)}</div>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ---------------- Quarterly Backup & Restore Drills (§19.2) ---------------- */}
      <div className="card stack stack-16">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Quarterly Backup &amp; Restore Drills (§19.2)</h2>
            <p className="caption muted mt-4">
              Verification log of backup restoration drills and measured Recovery Time Objectives (RTO).
            </p>
          </div>
          {canManageGlobal && !isAuditor && (
            <Button onClick={() => setDrillOpen(true)} style={{ height: 40 }}>
              <Icon name="plus" size={16} />
              Log restore drill
            </Button>
          )}
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Executed At</th>
                <th>Executed By</th>
                <th>Outcome</th>
                <th className="num">RTO (sec)</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {restoreDrills.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <Empty
                      icon="history"
                      title="No restore drills logged yet"
                      body="Log each quarterly backup restore verification drill with its measured RTO."
                    />
                  </td>
                </tr>
              ) : (
                restoreDrills.map((d, i) => {
                  const outcome = (d.outcome || 'passed').toLowerCase()
                  const cls = outcome === 'passed' ? 'present' : outcome === 'partial' ? 'late' : 'absent'
                  return (
                    <tr key={d.id || i}>
                      <td className="mono-sm muted">{d.executedAt || '—'}</td>
                      <td className="strong">{d.executedBy || '—'}</td>
                      <td>
                        <Badge status={cls}>{d.outcome || 'passed'}</Badge>
                      </td>
                      <td className="num">{d.rtoSeconds ?? '—'}s</td>
                      <td className="muted">{d.notes || '—'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {drillOpen && (
        <Sheet
          title="Log Backup & Restore Drill (§19.2)"
          onClose={() => setDrillOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDrillOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitDrill} loading={drillSaving}>
                Record drill
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitDrill}>
            <div className="row row-12">
              <div className="grow">
                <Field label="Executed at" id="dr-at">
                  <input
                    id="dr-at"
                    type="datetime-local"
                    className="input mono-sm"
                    value={drillForm.executedAt}
                    onChange={(e) => setDrillForm((f) => ({ ...f, executedAt: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="Executed by" id="dr-by">
                  <input
                    id="dr-by"
                    className="input"
                    value={drillForm.executedBy}
                    onChange={(e) => setDrillForm((f) => ({ ...f, executedBy: e.target.value }))}
                  />
                </Field>
              </div>
            </div>
            <div className="row row-12">
              <div className="grow">
                <Field label="Outcome" id="dr-outcome">
                  <select
                    id="dr-outcome"
                    className="select"
                    value={drillForm.outcome}
                    onChange={(e) => setDrillForm((f) => ({ ...f, outcome: e.target.value }))}
                  >
                    <option value="passed">Passed</option>
                    <option value="partial">Partial</option>
                    <option value="failed">Failed</option>
                  </select>
                </Field>
              </div>
              <div className="grow">
                <Field label="RTO (seconds)" id="dr-rto">
                  <input
                    id="dr-rto"
                    type="number"
                    min={1}
                    className="input mono-sm"
                    value={drillForm.rtoSeconds}
                    onChange={(e) => setDrillForm((f) => ({ ...f, rtoSeconds: e.target.value }))}
                  />
                </Field>
              </div>
            </div>
            <Field label="Verification notes" id="dr-notes" error={drillErr}>
              <textarea
                id="dr-notes"
                className="textarea"
                placeholder="Verified snapshot integrity, hash chain continuity, and login recovery."
                value={drillForm.notes}
                onChange={(e) => {
                  setDrillForm((f) => ({ ...f, notes: e.target.value }))
                  setDrillErr('')
                }}
              />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  )
}
