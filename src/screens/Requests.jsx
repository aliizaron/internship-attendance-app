import { useState } from 'react'
import { Button, Empty, Field, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { shortDate } from '../lib/format.js'

const TYPES = [
  ['Correction', 'Fix a time that is wrong or missing'],
  ['Leave', 'Ask for an excused day'],
]

export function Requests() {
  const store = useStore()
  const [tab, setTab] = useState('open')
  const [composing, setComposing] = useState(false)

  const items = store.requests.filter((r) =>
    tab === 'open' ? r.status === 'open' : r.status !== 'open',
  )

  return (
    <PhoneShell>
      <div className="app-header">
        <div>
          <h1 className="page-title">Requests</h1>
          <div className="caption muted">Corrections and leave</div>
        </div>
        <button className="btn btn--icon" onClick={() => setComposing(true)} aria-label="New request">
          <Icon name="plus" size={22} />
        </button>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div className="segmented segmented--block" style={{ marginBottom: 20 }}>
          <button className={tab === 'open' ? 'is-active' : ''} onClick={() => setTab('open')}>
            Open
          </button>
          <button className={tab === 'resolved' ? 'is-active' : ''} onClick={() => setTab('resolved')}>
            Resolved
          </button>
        </div>

        {items.length === 0 ? (
          <Empty
            icon="inbox"
            title={tab === 'open' ? 'No open requests' : 'Nothing resolved yet'}
            body="If a time is wrong or missing, send a correction. Your supervisor decides."
            action={
              tab === 'open' ? (
                <Button variant="secondary" onClick={() => setComposing(true)}>
                  New request
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="stack stack-12">
            {items.map((r) => (
              <div className="card card--flat" key={r.id}>
                <div className="row between mb-8">
                  <span className="eyebrow">{r.type}</span>
                  <span className="caption muted mono">{r.date}</span>
                </div>
                <div className="subheading" style={{ fontSize: 17 }}>
                  {r.detail}
                </div>
                <p className="body muted mt-4">{r.note}</p>
                <div className="row between mt-12">
                  <span
                    className={`badge badge--${r.status === 'open' ? 'held' : 'present'}`}
                  >
                    <Icon name={r.status === 'open' ? 'clock' : 'check'} size={12} strokeWidth={2.2} />
                    {r.status === 'open' ? 'Waiting on supervisor' : 'Resolved'}
                  </span>
                  {r.status === 'open' && (
                    <button className="text-btn" onClick={() => store.showToast('Request withdrawn')}>
                      Withdraw
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="inline-note inline-note--info mt-24">
          <Icon name="info" size={16} />
          Requests never change your record on their own. Your supervisor approves or rejects each one.
        </div>
      </div>

      {composing && (
        <NewRequest
          onClose={() => setComposing(false)}
          onSubmit={(req) => {
            store.addRequest(req)
            setComposing(false)
            navigate('/requests')
          }}
        />
      )}
    </PhoneShell>
  )
}

function NewRequest({ onClose, onSubmit }) {
  const { now } = useStore()
  const [type, setType] = useState('Correction')
  const [date, setDate] = useState(shortDate(now))
  const [detail, setDetail] = useState('Missing check-out')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = () => {
    if (reason.trim().length < 8) {
      setError('Add a short reason, at least a sentence.')
      return
    }
    setBusy(true)
    setTimeout(() => {
      setBusy(false)
      onSubmit({ type, date, detail, note: reason.trim() })
    }, 500)
  }

  return (
    <Sheet
      title="New request"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} loading={busy}>
            Send request
          </Button>
        </>
      }
    >
      <div className="stack stack-16">
        <div className="field">
          <span className="field__label">Type</span>
          <div className="segmented segmented--block">
            {TYPES.map(([value, label]) => (
              <button
                key={value}
                className={type === value ? 'is-active' : ''}
                onClick={() => {
                  setType(value)
                  setDetail(value === 'Leave' ? 'Full day' : 'Missing check-out')
                }}
                title={label}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        <Field label="Date" id="req-date">
          <input
            id="req-date"
            className="input"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            placeholder="Thu 4 Dec"
          />
        </Field>

        <Field label="What is wrong" id="req-detail">
          <select
            id="req-detail"
            className="select"
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
          >
            {type === 'Leave' ? (
              <>
                <option>Full day</option>
                <option>Morning only</option>
                <option>Afternoon only</option>
              </>
            ) : (
              <>
                <option>Missing check-out</option>
                <option>Missing check-in</option>
                <option>Wrong time</option>
                <option>Marked late by mistake</option>
              </>
            )}
          </select>
        </Field>

        <Field
          label="Reason"
          id="req-reason"
          hint={`${reason.length} / 200`}
          error={error}
        >
          <textarea
            id="req-reason"
            className="textarea"
            maxLength={200}
            placeholder="Explain what happened, in a sentence or two."
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setError('')
            }}
          />
        </Field>

        <div className="inline-note inline-note--info">
          <Icon name="info" size={16} />
          Your supervisor sees your name, the date and this reason. Nothing is changed until they decide.
        </div>
      </div>
    </Sheet>
  )
}
