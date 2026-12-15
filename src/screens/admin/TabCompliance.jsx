import { useMemo, useState } from 'react'
import { Badge, Button, Empty, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { downloadWatermarkedReport, resolveFlagRecord } from './adminApi.js'

const EXPORT_CARDS = [
  {
    key: 'daily',
    type: 'daily',
    code: 'C.1',
    title: 'Daily Roster',
    description: 'Watermarked daily check-in/out status across expected members and project locations.',
  },
  {
    key: 'weekly',
    type: 'weekly',
    code: 'C.2',
    title: 'Weekly Compliance',
    description: 'Committed-day fulfillment, late counts, and weekly attendance compliance.',
  },
  {
    key: 'monthly',
    type: 'monthly',
    code: 'C.3',
    title: 'Monthly Summary',
    description: 'Programme-wide monthly totals, hours logged, and audit-ready summary.',
  },
]

function riskTone(score) {
  const n = Number(score) || 0
  if (n >= 70) return 'absent'
  if (n >= 40) return 'late'
  return 'held'
}

export function TabCompliance({ flags, access, store, onReload }) {
  const { isAuditor, canWrite, isCampusAdmin, campusScope } = access

  const [statusFilter, setStatusFilter] = useState('pending')
  const [query, setQuery] = useState('')
  const [exportBusy, setExportBusy] = useState('')

  // Flag resolution modal
  const [decisionModal, setDecisionModal] = useState(null) // { flag, action: 'confirm' | 'dismiss' }
  const [reason, setReason] = useState('')
  const [decisionErr, setDecisionErr] = useState('')
  const [resolving, setResolving] = useState(false)

  const filteredFlags = useMemo(() => {
    const q = query.trim().toLowerCase()
    return flags.filter((f) => {
      const st = (f.status || 'pending').toLowerCase()
      if (statusFilter !== 'all' && st !== statusFilter) return false
      if (!q) return true
      const flagTags = Array.isArray(f.flags) ? f.flags.join(' ') : f.flag || ''
      return `${f.internName || f.name || ''} ${f.internEmail || f.email || ''} ${f.campus || ''} ${flagTags} ${f.reason || ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [flags, statusFilter, query])

  const triggerExport = async (card, format) => {
    const busyKey = `${card.key}:${format}`
    setExportBusy(busyKey)
    try {
      const params = {
        ...(isCampusAdmin && campusScope ? { campus: campusScope } : {}),
      }
      const res = await downloadWatermarkedReport({
        type: card.type,
        format,
        params,
        store,
        filename: `ias-${card.key}-report-${new Date().toISOString().slice(0, 10)}.${format}`,
        fallbackRows: store.roster || [],
        fallbackColumns: [
          { label: 'Name', value: (r) => r.name || '' },
          { label: 'Programme', value: (r) => r.programme || '' },
          { label: 'Project Location', value: (r) => r.campus || '' },
          { label: 'Status', value: (r) => r.status || '' },
          { label: 'In', value: (r) => r.in || '' },
          { label: 'Out', value: (r) => r.out || '' },
          { label: 'Method', value: (r) => r.method || '' },
        ],
      })
      store.showToast(`Downloaded ${card.code} ${card.title} (${format.toUpperCase()} · ${res.filename})`)
    } catch (err) {
      store.showToast(err?.message || `Failed to export ${card.title} ${format.toUpperCase()}`)
    } finally {
      setExportBusy('')
    }
  }

  const openDecision = (flag, action) => {
    setReason('')
    setDecisionErr('')
    setDecisionModal({ flag, action })
  }

  const submitDecision = async (e) => {
    e?.preventDefault()
    if (!reason.trim() || reason.trim().length < 3) {
      setDecisionErr('A reason is required when confirming or dismissing a flagged sign-in.')
      return
    }
    setResolving(true)
    setDecisionErr('')
    const { flag, action } = decisionModal
    const status = action === 'confirm' ? 'confirmed' : 'dismissed'
    try {
      await resolveFlagRecord(
        flag.id,
        {
          action,
          decision: action,
          status,
          resolution: status,
          reason: reason.trim(),
        },
        store,
      )
      setDecisionModal(null)
      store.showToast(
        action === 'confirm'
          ? `Confirmed fraud flag for ${flag.internName || flag.name || 'member'}`
          : `Dismissed flag for ${flag.internName || flag.name || 'member'}`,
      )
      await onReload()
    } catch (err) {
      setDecisionErr(err?.message || 'Could not resolve flag.')
    } finally {
      setResolving(false)
    }
  }

  return (
    <div className="stack stack-24">
      <section className="stack stack-12">
        <div>
          <h2 className="subheading">Watermarked Compliance Reports</h2>
          <p className="caption muted mt-4">
            Authenticated downloads stamped with exporter identity, project location scope, and generation timestamp.
          </p>
        </div>

        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {EXPORT_CARDS.map((card) => (
            <div key={card.key} className="card stack stack-12">
              <div className="row between">
                <span className="eyebrow">{card.code}</span>
                <Badge status="manual">Watermarked</Badge>
              </div>
              <div className="subheading">{card.title}</div>
              <p className="caption muted">{card.description}</p>
              <div className="row row-8 mt-4">
                <Button
                  variant="secondary"
                  onClick={() => triggerExport(card, 'csv')}
                  loading={exportBusy === `${card.key}:csv`}
                  style={{ height: 36, flex: 1, fontSize: 13 }}
                >
                  <Icon name="download" size={14} />
                  CSV
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => triggerExport(card, 'pdf')}
                  loading={exportBusy === `${card.key}:pdf`}
                  style={{ height: 36, flex: 1, fontSize: 13 }}
                >
                  <Icon name="file" size={14} />
                  PDF
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="stack stack-12">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Flagged Sign-Ins Review Queue</h2>
            <p className="caption muted mt-4">
              Risk-scored anomalies and escalated scan events awaiting confirmation or dismissal.
            </p>
          </div>
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <label className="search" style={{ width: 220, height: 38 }}>
              <Icon name="search" size={15} />
              <input
                placeholder="Search member or flag"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search flagged sign-ins"
              />
            </label>
            <select
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{ width: 155, height: 38 }}
              aria-label="Filter flag status"
            >
              <option value="pending">Pending review</option>
              <option value="confirmed">Confirmed</option>
              <option value="dismissed">Dismissed</option>
              <option value="all">All flags</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Project Location</th>
                <th>Timestamp</th>
                <th>Risk Score</th>
                <th>Flags</th>
                <th>Status</th>
                {!isAuditor && <th style={{ textAlign: 'right' }}>Review Action</th>}
              </tr>
            </thead>
            <tbody>
              {filteredFlags.length === 0 ? (
                <tr>
                  <td colSpan={isAuditor ? 6 : 7}>
                    <Empty
                      icon="checkCircle"
                      title="No flagged sign-ins in this view"
                      body="Risk-flagged or escalated attendance events will appear here for review."
                    />
                  </td>
                </tr>
              ) : (
                filteredFlags.map((f) => {
                  const flagList = Array.isArray(f.flags) ? f.flags : f.flag ? [f.flag] : []
                  const st = (f.status || 'pending').toLowerCase()
                  const stCls = st === 'confirmed' ? 'absent' : st === 'dismissed' ? 'present' : 'held'
                  return (
                    <tr key={f.id}>
                      <td>
                        <div className="strong">{f.internName || f.name || 'Member'}</div>
                        <div className="caption muted">{f.internEmail || f.email || '—'}</div>
                      </td>
                      <td>{f.campus || '—'}</td>
                      <td className="mono-sm muted">{f.timestamp || f.createdAt || f.date || '—'}</td>
                      <td>
                        <Badge status={riskTone(f.riskScore)}>{f.riskScore ?? 0} / 100</Badge>
                      </td>
                      <td>
                        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                          {flagList.length > 0 ? (
                            flagList.map((tag, i) => (
                              <Badge key={i} status="manual">
                                {tag}
                              </Badge>
                            ))
                          ) : (
                            <span className="caption muted">Anomaly</span>
                          )}
                        </div>
                        {f.resolutionReason && (
                          <div className="caption muted mt-4">Reason: {f.resolutionReason}</div>
                        )}
                      </td>
                      <td>
                        <Badge status={stCls}>{st}</Badge>
                      </td>
                      {!isAuditor && (
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {st === 'pending' && canWrite ? (
                            <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                              <Button
                                variant="danger"
                                onClick={() => openDecision(f, 'confirm')}
                                style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                              >
                                Confirm Flag
                              </Button>
                              <Button
                                variant="secondary"
                                onClick={() => openDecision(f, 'dismiss')}
                                style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                              >
                                Dismiss Flag
                              </Button>
                            </div>
                          ) : (
                            <span className="caption muted">{f.resolvedBy || 'Reviewed'}</span>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {decisionModal && (
        <Sheet
          title={
            decisionModal.action === 'confirm'
              ? `Confirm Flag · ${decisionModal.flag.internName || decisionModal.flag.name || ''}`
              : `Dismiss Flag · ${decisionModal.flag.internName || decisionModal.flag.name || ''}`
          }
          onClose={() => setDecisionModal(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDecisionModal(null)}>
                Cancel
              </Button>
              <Button
                variant={decisionModal.action === 'confirm' ? 'danger' : 'primary'}
                onClick={submitDecision}
                loading={resolving}
              >
                {decisionModal.action === 'confirm' ? 'Confirm Flag' : 'Dismiss Flag'}
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitDecision}>
            <div className="context-block">
              <div className="caption muted">
                Risk Score: <strong className="mono-sm">{decisionModal.flag.riskScore ?? 0}/100</strong> · Project Location:{' '}
                <strong>{decisionModal.flag.campus || '—'}</strong>
              </div>
              <div className="caption muted">
                Flags:{' '}
                {Array.isArray(decisionModal.flag.flags)
                  ? decisionModal.flag.flags.join(', ')
                  : decisionModal.flag.flag || 'Anomaly'}
              </div>
            </div>

            <Field
              label="Reason (required for audit trail)"
              id="flag-reason"
              error={decisionErr}
            >
              <textarea
                id="flag-reason"
                className="textarea"
                placeholder={
                  decisionModal.action === 'confirm'
                    ? 'e.g. Confirmed proxy scan across two project locations within 4 minutes.'
                    : 'e.g. Verified with supervisor; member changed device at reception.'
                }
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value)
                  setDecisionErr('')
                }}
              />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  )
}
