import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const APPROVE_REASONS = [
  'Verified with the member',
  'Device confirmed',
  'Supervisor witnessed arrival',
  'Technical fault on our side',
  'Schedule meets minimum days',
  'Approved medical or personal leave',
]

const REJECT_REASONS = [
  'Not at the site',
  'Reason does not match the record',
  'Requested after the correction window',
  'Duplicate request',
  'Insufficient weekly coverage',
  'Suspected device sharing / fraud',
]

const FLAG_LABELS = {
  new_device: 'New device',
  shared_device: 'Shared device',
  clock_drift: 'Clock drift',
  offline_delayed: 'Offline delayed',
  location_mismatch: 'Location mismatch',
  rapid_rescan: 'Rapid rescan',
  held: 'Held scan',
}

export function formatFlagLabel(flag) {
  if (!flag) return ''
  const key = String(flag).trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (FLAG_LABELS[key]) return FLAG_LABELS[key]
  return String(flag)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

export function normalizeFlags(item) {
  const list = Array.isArray(item?.flags) ? [...item.flags] : []
  if (item?.flag && !list.includes(item.flag)) list.push(item.flag)
  return list.filter(Boolean)
}

function detectCategory(item) {
  const hay = `${item?.type || ''} ${item?.category || ''} ${item?.requestType || ''} ${item?.issue || ''} ${item?.requested || ''}`.toLowerCase()
  const flags = normalizeFlags(item).map((f) => String(f).toLowerCase())
  const isSchedule = hay.includes('schedule') || hay.includes('proposal')
  const isDevice = hay.includes('device') || flags.some((f) => f.includes('device'))
  const isDeviceRemoval = isDevice && hay.includes('removal')
  const isNewDevice = isDevice && !isDeviceRemoval
  const isLeave = hay.includes('leave') || item?.requestType === 'Leave'
  const isMissingCheckout = hay.includes('missing check') || hay.includes('check-out')
  const isWrongTime = hay.includes('wrong time') || hay.includes('late')
  const isHeldOrRisk =
    Boolean(item?.held) ||
    Number(item?.riskScore || 0) > 0 ||
    flags.length > 0 ||
    hay.includes('held') ||
    hay.includes('risk') ||
    hay.includes('fraud')
  const hasFraudOrSharedFlag =
    flags.some((f) => f.includes('shared') || f.includes('fraud') || f.includes('device') || f.includes('drift')) ||
    Number(item?.riskScore || 0) >= 50 ||
    hay.includes('shared') ||
    hay.includes('fraud')

  return {
    isSchedule,
    isDevice,
    isNewDevice,
    isLeave,
    isMissingCheckout,
    isWrongTime,
    isHeldOrRisk,
    hasFraudOrSharedFlag,
  }
}

export function Decision({ item, onClose, onDone }) {
  const store = useStore()
  const { now } = store
  const role = store.profile?.role || store.user?.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'

  const [decision, setDecision] = useState('approve')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [correctedTime, setCorrectedTime] = useState(() => item?.correctedTime || item?.correctedIn || item?.correctedOut || '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [escalating, setEscalating] = useState(false)
  const [dirty, setDirty] = useState(false)

  const flags = useMemo(() => normalizeFlags(item), [item])
  const cat = useMemo(() => detectCategory(item), [item])
  const riskScore = item?.riskScore != null ? Number(item.riskScore) : null

  const reasons = decision === 'approve' ? APPROVE_REASONS : REJECT_REASONS
  const showCorrectedTime = decision === 'approve' && (cat.isMissingCheckout || cat.isWrongTime)

  useEffect(() => {
    setReason('')
  }, [decision])

  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

  const submit = async () => {
    if (isAuditor) return
    if (!reason) {
      setError('Choose a reason. It is kept with the record.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onDone(decision === 'approve', reason, note, correctedTime || undefined)
    } catch (err) {
      setError(err?.message || 'Could not record decision.')
    } finally {
      setBusy(false)
    }
  }

  const handleEscalate = async () => {
    if (isAuditor || escalating) return
    setEscalating(true)
    setError('')
    const escReason = reason || 'Suspected fraud / shared-device risk requires Programme Admin review'
    try {
      const targetId = item.flagId || item.id
      const fullReason = note.trim() ? `${escReason} — ${note.trim()}` : escReason
      if (api?.escalateFlag) {
        await api.escalateFlag(targetId, fullReason)
      } else {
        await api.request(`/api/admin/flags/${encodeURIComponent(targetId)}/escalate`, {
          method: 'POST',
          body: { reason: fullReason },
        })
      }
      store.showToast?.('Escalated to Programme Admin')
      await store.refreshSupervisor?.()
      onClose()
    } catch (err) {
      setError(err?.message || 'Could not escalate item to Programme Admin.')
    } finally {
      setEscalating(false)
    }
  }

  const close = () => {
    if (dirty && !window.confirm('Discard this decision?')) return
    onClose()
  }

  const proposedDays = item?.proposedDays || item?.days
  const currentDays = item?.currentDays

  return (
    <Sheet
      title={
        isAuditor
          ? 'Review item (Read-only)'
          : decision === 'approve'
            ? 'Approve this entry?'
            : 'Reject this entry?'
      }
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy || escalating}>
            Cancel
          </Button>
          {!isAuditor && (cat.hasFraudOrSharedFlag || cat.isHeldOrRisk) && (
            <Button
              variant="secondary"
              onClick={handleEscalate}
              loading={escalating}
              disabled={busy}
            >
              <Icon name="alert" size={14} />
              Escalate to Programme Admin
            </Button>
          )}
          {!isAuditor && (
            <Button
              variant={decision === 'approve' ? 'primary' : 'danger'}
              onClick={submit}
              loading={busy}
              disabled={escalating}
            >
              {decision === 'approve' ? 'Approve entry' : 'Reject entry'}
            </Button>
          )}
        </>
      }
    >
      <div className="stack stack-16">
        <div className="context-block">
          <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="strong">{item.name}</span>
            <span className="caption muted">{item.campus || 'Kampala Central Office'}</span>
          </div>
          <div className="row row-8 mt-4" style={{ flexWrap: 'wrap' }}>
            {item.issue && <Badge status="held">{item.issue}</Badge>}
            {riskScore != null && riskScore > 0 && (
              <span
                className={`badge ${riskScore >= 70 ? 'badge--absent' : 'badge--late'}`}
                title="Automated fraud / anomaly risk score"
              >
                Risk {riskScore}/100
              </span>
            )}
            {flags.map((f) => (
              <span key={f} className="badge badge--manual">
                {formatFlagLabel(f)}
              </span>
            ))}
          </div>
          <div className="body mt-4" style={{ fontSize: 14 }}>
            Requested: <span className="strong">{item.requested}</span>
          </div>
          {cat.isSchedule && Array.isArray(proposedDays) && proposedDays.length > 0 && (
            <div className="caption muted">
              {Array.isArray(currentDays) && currentDays.length > 0 ? (
                <>
                  Current: <span className="mono">{currentDays.join(', ')}</span> → Proposed:{' '}
                  <span className="mono strong">{proposedDays.join(', ')}</span>
                </>
              ) : (
                <>
                  Proposed days: <span className="mono strong">{proposedDays.join(', ')}</span>
                </>
              )}
            </div>
          )}
          {item.reason && (
            <p className="caption muted" style={{ borderLeft: '2px solid var(--line-strong)', paddingLeft: 10 }}>
              “{item.reason}”
            </p>
          )}
        </div>

        {cat.isNewDevice && (
          <div className="inline-note inline-note--warn">
            <Icon name="phone" size={16} />
            <span>
              <strong>Device replacement:</strong> Approving this new device will automatically revoke the
              member&apos;s previous approved handset.
            </span>
          </div>
        )}

        {cat.isSchedule && (
          <div className="inline-note inline-note--info">
            <Icon name="calendar" size={16} />
            <span>
              Schedule proposals take effect next Monday once approved and create a new immutable schedule version.
            </span>
          </div>
        )}

        {isAuditor ? (
          <div className="inline-note inline-note--info">
            <Icon name="lock" size={16} />
            <span>Read-only Auditor access: you can inspect this exception but cannot approve, reject, or escalate.</span>
          </div>
        ) : (
          <>
            <div className="field">
              <span className="field__label">Decision</span>
              <div className="segmented segmented--block">
                <button
                  type="button"
                  className={decision === 'approve' ? 'is-active' : ''}
                  onClick={() => {
                    setDecision('approve')
                    setDirty(true)
                    setError('')
                  }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={decision === 'reject' ? 'is-active' : ''}
                  onClick={() => {
                    setDecision('reject')
                    setDirty(true)
                    setError('')
                  }}
                >
                  Reject
                </button>
              </div>
            </div>

            <Field
              label="Reason"
              id="decision-reason"
              error={error}
              hint="Kept in the audit trail. Never shown to the member verbatim."
            >
              <select
                id="decision-reason"
                className="select"
                value={reason}
                aria-invalid={error ? 'true' : undefined}
                onChange={(e) => {
                  setReason(e.target.value)
                  setError('')
                  setDirty(true)
                }}
              >
                <option value="">Choose a reason…</option>
                {reasons.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>

            {showCorrectedTime && (
              <Field
                label="Corrected time (optional)"
                id="decision-corrected-time"
                hint="Optional verified time to apply to the attendance record."
              >
                <input
                  id="decision-corrected-time"
                  type="time"
                  className="input mono"
                  value={correctedTime}
                  onChange={(e) => {
                    setCorrectedTime(e.target.value)
                    setDirty(true)
                  }}
                />
              </Field>
            )}

            <Field label="Note (optional)" id="decision-note" hint={`${note.length} / 200`}>
              <textarea
                id="decision-note"
                className="textarea"
                maxLength={200}
                value={note}
                placeholder="Anything the next supervisor should know."
                onChange={(e) => {
                  setNote(e.target.value)
                  setDirty(true)
                }}
              />
            </Field>

            <div className="inline-note inline-note--warn">
              <Icon name="info" size={16} />
              <span>
                The record will show this was {decision === 'approve' ? 'approved' : 'rejected'} by you at{' '}
                <span className="mono">{time}</span>, with your reason attached.
              </span>
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}
