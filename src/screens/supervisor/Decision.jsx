import { useEffect, useState } from 'react'
import { Button, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'

const APPROVE_REASONS = [
  'Verified with the internee',
  'Device confirmed',
  'Supervisor witnessed arrival',
  'Technical fault on our side',
]

const REJECT_REASONS = [
  'Not at the site',
  'Reason does not match the record',
  'Requested after the correction window',
  'Duplicate request',
]

export function Decision({ item, onClose, onDone }) {
  const { now } = useStore()
  const [decision, setDecision] = useState('approve')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [correctedTime, setCorrectedTime] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)

  const reasons = decision === 'approve' ? APPROVE_REASONS : REJECT_REASONS
  const showCorrectedTime =
    decision === 'approve' &&
    /missing check-?out|wrong time/i.test(`${item.issue || ''} ${item.type || ''}`)

  useEffect(() => {
    setReason('')
  }, [decision])

  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

  const submit = () => {
    if (!reason) {
      setError('Choose a reason. It is kept with the record.')
      return
    }
    setBusy(true)
    setTimeout(() => {
      setBusy(false)
      onDone(decision === 'approve', reason, note, correctedTime || undefined)
    }, 350)
  }

  const close = () => {
    if (dirty && !window.confirm('Discard this decision?')) return
    onClose()
  }

  return (
    <Sheet
      title={decision === 'approve' ? 'Approve this entry?' : 'Reject this entry?'}
      onClose={close}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant={decision === 'approve' ? 'primary' : 'danger'}
            onClick={submit}
            loading={busy}
          >
            {decision === 'approve' ? 'Approve entry' : 'Reject entry'}
          </Button>
        </>
      }
    >
      <div className="stack stack-16">
        <div className="context-block">
          <div className="row between">
            <span className="strong">{item.name}</span>
            <span className="caption muted">{item.campus || 'Lagos Main'}</span>
          </div>
          <div className="body" style={{ fontSize: 14 }}>
            Requested: <span className="strong">{item.requested}</span>
          </div>
          {item.reason && (
            <p className="caption muted" style={{ borderLeft: '2px solid var(--line-strong)', paddingLeft: 10 }}>
              “{item.reason}”
            </p>
          )}
        </div>

        <div className="field">
          <span className="field__label">Decision</span>
          <div className="segmented segmented--block">
            <button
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
          hint="Kept in the audit trail. Never shown to the internee verbatim."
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
      </div>
    </Sheet>
  )
}
