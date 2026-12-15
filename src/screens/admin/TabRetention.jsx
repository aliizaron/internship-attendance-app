import { useState } from 'react'
import { Badge, Button, Empty, Field, Kpi, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { DEFAULT_SETTINGS, previewRetentionImpact, runRetentionPurge } from './adminApi.js'

export function TabRetention({ settings, retentionRuns, access, store, onReload }) {
  const { isAuditor, canManageGlobal } = access
  const resolvedSettings = { ...DEFAULT_SETTINGS, ...(settings || {}) }

  const [preview, setPreview] = useState(null)
  const [previewing, setPreviewing] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmChecked, setConfirmChecked] = useState(false)
  const [purgeReason, setPurgeReason] = useState('')
  const [purging, setPurging] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const handleDryRun = async () => {
    setPreviewing(true)
    setErrMsg('')
    try {
      const res = await previewRetentionImpact(store)
      setPreview(res)
      store.showToast('Retention dry run completed')
      return res
    } catch (err) {
      const msg = err?.message || 'Could not preview retention impact.'
      setErrMsg(msg)
      store.showToast(msg)
      return null
    } finally {
      setPreviewing(false)
    }
  }

  const openConfirmPurge = async () => {
    setConfirmChecked(false)
    setPurgeReason('')
    setErrMsg('')
    if (!preview) {
      await handleDryRun()
    }
    setConfirmOpen(true)
  }

  const submitPurge = async (e) => {
    e?.preventDefault()
    if (!confirmChecked) {
      setErrMsg('Check the confirmation box before running the retention purge.')
      return
    }
    setPurging(true)
    setErrMsg('')
    try {
      const res = await runRetentionPurge(
        { confirmed: true, reason: purgeReason.trim() || 'Scheduled retention policy execution' },
        store,
      )
      setConfirmOpen(false)
      setPreview(null)
      const stripped = res?.evidenceStripped ?? 0
      const purged = res?.recordsPurged ?? res?.attendancePurged ?? 0
      store.showToast(`Retention purge complete — ${stripped} evidence stripped, ${purged} records purged`)
      await onReload()
    } catch (err) {
      setErrMsg(err?.message || 'Retention purge failed.')
    } finally {
      setPurging(false)
    }
  }

  const evidenceCount =
    preview?.evidenceToStrip ?? preview?.evidenceStripCount ?? preview?.evidenceRecords ?? 0
  const attendanceCount =
    preview?.attendanceToPurge ?? preview?.attendancePurgeCount ?? preview?.recordsToPurge ?? 0

  return (
    <div className="stack stack-24">
      {!canManageGlobal && !isAuditor && (
        <div className="inline-note inline-note--info">
          <Icon name="lock" size={16} />
          Executing data retention purges is restricted to Programme Admins.
        </div>
      )}

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <Kpi
          label="Attendance Retention"
          value={`${resolvedSettings.attendanceRetentionDays} days`}
        />
        <Kpi
          label="Evidence Retention"
          value={`${resolvedSettings.evidenceRetentionDays} days`}
        />
        <Kpi
          label="Privacy Notice Version"
          value={resolvedSettings.privacyNoticeVersion || 'v2.1'}
        />
      </div>

      <div className="card stack stack-16">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 className="subheading">Retention Dry Run &amp; Purge Execution</h2>
            <p className="caption muted mt-4">
              Preview exact record counts impacted by retention windows before executing irreversible stripping/purging.
            </p>
          </div>
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={handleDryRun} loading={previewing}>
              <Icon name="search" size={16} />
              Preview retention impact (Dry Run)
            </Button>
            {canManageGlobal && !isAuditor && (
              <Button variant="danger" onClick={openConfirmPurge}>
                <Icon name="alert" size={16} />
                Run retention purge
              </Button>
            )}
          </div>
        </div>

        {errMsg && !confirmOpen && (
          <div className="inline-note inline-note--error">
            <Icon name="alert" size={16} />
            {errMsg}
          </div>
        )}

        {preview && (
          <div className="card card--paper stack stack-12">
            <div className="row between">
              <span className="eyebrow">Dry Run Impact Preview</span>
              <Badge status="excused">No records modified</Badge>
            </div>
            <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              <div className="kpi">
                <div className="kpi__label">Evidence Records to Strip</div>
                <div className="kpi__value">{evidenceCount}</div>
                {preview.evidenceCutoff && (
                  <div className="caption muted mt-4">Before {preview.evidenceCutoff}</div>
                )}
              </div>
              <div className="kpi">
                <div className="kpi__label">Old Attendance Records to Purge</div>
                <div className="kpi__value is-absent">{attendanceCount}</div>
                {preview.attendanceCutoff && (
                  <div className="caption muted mt-4">Before {preview.attendanceCutoff}</div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <section className="stack stack-12">
        <div>
          <h2 className="subheading">Retention Run History</h2>
          <p className="caption muted mt-4">Immutable record of executed privacy retention and evidence-stripping jobs.</p>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Executed At</th>
                <th>Executed By</th>
                <th className="num">Evidence Stripped</th>
                <th className="num">Records Purged</th>
                <th>Mode / Status</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {retentionRuns.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <Empty
                      icon="lock"
                      title="No retention purges executed yet"
                      body="Run a dry-run preview or execute a retention purge to record history here."
                    />
                  </td>
                </tr>
              ) : (
                retentionRuns.map((run, i) => (
                  <tr key={run.id || i}>
                    <td className="mono-sm muted">{run.executedAt || run.runAt || run.createdAt || '—'}</td>
                    <td className="strong">{run.executedBy || 'System'}</td>
                    <td className="num">{run.evidenceStripped ?? 0}</td>
                    <td className="num">{run.recordsPurged ?? run.attendancePurged ?? 0}</td>
                    <td>
                      <Badge status={run.dryRun ? 'excused' : 'present'}>
                        {run.dryRun ? 'Dry Run' : run.status || 'Completed'}
                      </Badge>
                    </td>
                    <td className="muted">{run.reason || run.notes || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {confirmOpen && (
        <Sheet
          title="Confirm Retention Purge"
          onClose={() => setConfirmOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={submitPurge} loading={purging}>
                Confirm &amp; Purge
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitPurge}>
            <div className="inline-note inline-note--warn">
              <Icon name="alert" size={16} />
              <div>
                This action permanently strips <strong>{evidenceCount}</strong> evidence record(s) older than{' '}
                {resolvedSettings.evidenceRetentionDays} days and purges <strong>{attendanceCount}</strong> attendance
                record(s) older than {resolvedSettings.attendanceRetentionDays} days.
              </div>
            </div>

            <Field label="Reason / ticket reference" id="ret-reason" error={errMsg}>
              <input
                id="ret-reason"
                className="input"
                placeholder="e.g. Monthly scheduled GDPR / NDPA retention sweep"
                value={purgeReason}
                onChange={(e) => {
                  setPurgeReason(e.target.value)
                  setErrMsg('')
                }}
              />
            </Field>

            <label className="row row-8" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => {
                  setConfirmChecked(e.target.checked)
                  setErrMsg('')
                }}
              />
              <span className="body">
                I understand this purge is permanent and will be logged in the audit trail.
              </span>
            </label>
          </form>
        </Sheet>
      )}
    </div>
  )
}
