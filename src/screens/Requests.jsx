import { useEffect, useState } from 'react'
import { Button, Empty, Field, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { iso, parseISO, shortDate } from '../lib/format.js'

const TYPES = [
  ['Correction', 'Fix a time that is wrong or missing'],
  ['Leave', 'Ask for an excused day or range'],
]

const STATUS_META = {
  open: { badge: 'held', icon: 'clock', label: 'Waiting on supervisor' },
  approved: { badge: 'present', icon: 'check', label: 'Approved' },
  rejected: { badge: 'absent', icon: 'x', label: 'Rejected' },
  withdrawn: { badge: 'manual', icon: 'minusCircle', label: 'Withdrawn' },
  resolved: { badge: 'present', icon: 'check', label: 'Resolved' },
}

function readHashParams() {
  const hash = window.location.hash || ''
  const qIdx = hash.indexOf('?')
  return new URLSearchParams(qIdx >= 0 ? hash.slice(qIdx + 1) : '')
}

function formatReqDate(d) {
  if (!d) return '—'
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return shortDate(parseISO(d))
  }
  return d
}

function inclusiveDayCount(startISO, endISO) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startISO) || !/^\d{4}-\d{2}-\d{2}$/.test(endISO)) return 1
  const diff = Math.round((parseISO(endISO) - parseISO(startISO)) / 86400000)
  return Math.max(1, diff + 1)
}

export function Requests() {
  const store = useStore()
  const [tab, setTab] = useState('open')
  const [composing, setComposing] = useState(() => {
    const p = readHashParams()
    return p.get('new') === '1' || Boolean(p.get('date'))
  })
  const [prefillDate, setPrefillDate] = useState(() => readHashParams().get('date') || '')
  const [withdrawingId, setWithdrawingId] = useState(null)

  useEffect(() => {
    const syncFromHash = () => {
      const p = readHashParams()
      const dateParam = p.get('date') || ''
      if (p.get('new') === '1' || dateParam) {
        setPrefillDate(dateParam)
        setComposing(true)
      }
    }
    syncFromHash()
    window.addEventListener('hashchange', syncFromHash)
    return () => window.removeEventListener('hashchange', syncFromHash)
  }, [])

  const items = store.requests.filter((r) =>
    tab === 'open' ? r.status === 'open' : r.status !== 'open',
  )

  const closeComposer = () => {
    setComposing(false)
    setPrefillDate('')
    if (window.location.hash.includes('?')) {
      navigate('/requests')
    }
  }

  const handleWithdraw = async (id) => {
    if (withdrawingId) return
    setWithdrawingId(id)
    try {
      await store.withdrawRequest(id)
    } catch (err) {
      store.showToast(err?.message || 'Could not withdraw request')
    } finally {
      setWithdrawingId(null)
    }
  }

  return (
    <PhoneShell>
      <div className="app-header">
        <div>
          <h1 className="page-title">Requests</h1>
          <div className="caption muted">Corrections and leave</div>
        </div>
        <button
          className="btn btn--icon"
          onClick={() => {
            setPrefillDate('')
            setComposing(true)
          }}
          aria-label="New request"
        >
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
            {items.map((r) => {
              const statusKey = (r.status || 'open').toLowerCase()
              const meta = STATUS_META[statusKey] || STATUS_META.resolved
              const decisionReason =
                r.decisionReason ||
                r.supervisorReason ||
                r.decisionNote ||
                r.resolutionNote ||
                r.adminNote ||
                ''
              const startRef = r.startDate || r.date
              const dateRangeText =
                r.type === 'Leave' && r.endDate && r.endDate !== startRef
                  ? `${formatReqDate(startRef)} – ${formatReqDate(r.endDate)}`
                  : formatReqDate(startRef)

              return (
                <div className="card card--flat" key={r.id}>
                  <div className="row between mb-8">
                    <span className="eyebrow">{r.type}</span>
                    <span className="caption muted mono">
                      {dateRangeText}
                      {r.time ? ` · ${r.time}` : ''}
                    </span>
                  </div>
                  <div className="subheading" style={{ fontSize: 17 }}>
                    {r.detail}
                  </div>
                  <p className="body muted mt-4">{r.note}</p>

                  {statusKey !== 'open' && decisionReason && (
                    <div
                      className={`inline-note mt-12 ${
                        statusKey === 'rejected' ? 'inline-note--error' : 'inline-note--info'
                      }`}
                    >
                      <Icon name={statusKey === 'rejected' ? 'alert' : 'info'} size={15} />
                      <span>
                        <strong>Supervisor:</strong> {decisionReason}
                      </span>
                    </div>
                  )}

                  <div className="row between mt-12">
                    <span className={`badge badge--${meta.badge}`}>
                      <Icon name={meta.icon} size={12} strokeWidth={2.2} />
                      {meta.label}
                    </span>
                    {statusKey === 'open' && (
                      <button
                        className="text-btn"
                        disabled={withdrawingId === r.id}
                        onClick={() => handleWithdraw(r.id)}
                      >
                        {withdrawingId === r.id ? 'Withdrawing…' : 'Withdraw'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="inline-note inline-note--info mt-24">
          <Icon name="info" size={16} />
          Requests never change your record on their own. Your supervisor approves or rejects each one.
        </div>
      </div>

      {composing && (
        <NewRequest
          initialDate={prefillDate}
          onClose={closeComposer}
          onSubmit={async (req) => {
            await store.addRequest(req)
            closeComposer()
            setTab('open')
          }}
        />
      )}
    </PhoneShell>
  )
}

function NewRequest({ initialDate, onClose, onSubmit }) {
  const { now, systemConfig, showToast } = useStore()
  const todayStr = iso(now)
  const initial = /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : todayStr

  const [type, setType] = useState('Correction')
  const [date, setDate] = useState(initial)
  const [startDate, setStartDate] = useState(initial)
  const [endDate, setEndDate] = useState(initial)
  const [detail, setDetail] = useState('Missing check-out')
  const [timeVal, setTimeVal] = useState('17:00')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(initialDate)) {
      setDate(initialDate)
      setStartDate(initialDate)
      setEndDate((cur) => (cur < initialDate ? initialDate : cur))
    }
  }, [initialDate])

  const correctionWindowDays = Number(systemConfig?.correctionWindowDays || 7)
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const daysAgo = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? Math.floor((todayMidnight - parseISO(date)) / 86400000)
    : 0
  const pastCorrectionWindow = type === 'Correction' && daysAgo > correctionWindowDays
  const leaveInvalidRange = type === 'Leave' && Boolean(startDate && endDate && endDate < startDate)
  const leaveDays = type === 'Leave' ? inclusiveDayCount(startDate, endDate) : 1

  const submit = async () => {
    if (type === 'Leave') {
      if (!startDate || !endDate) {
        setError('Pick both start and end dates for leave.')
        return
      }
      if (endDate < startDate) {
        setError('End date must be on or after the start date.')
        return
      }
    } else {
      if (!date) {
        setError('Pick the date for this request.')
        return
      }
      if (pastCorrectionWindow) {
        setError(
          `Past the ${correctionWindowDays}-day correction window — contact your Programme Administrator`,
        )
        return
      }
    }

    if (reason.trim().length < 8) {
      setError('Add a short reason, at least a sentence.')
      return
    }

    setBusy(true)
    try {
      await onSubmit(
        type === 'Leave'
          ? {
              type,
              date: startDate,
              startDate,
              endDate,
              detail,
              note: reason.trim(),
            }
          : {
              type,
              date,
              time: timeVal || undefined,
              correctedTime: timeVal || undefined,
              detail,
              note: reason.trim(),
            },
      )
    } catch (err) {
      const msg = err?.message || 'Could not send request'
      setError(msg)
      showToast(msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title="New request"
      onClose={() => !busy && onClose()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={busy || pastCorrectionWindow || leaveInvalidRange}
          >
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
                type="button"
                className={type === value ? 'is-active' : ''}
                onClick={() => {
                  setType(value)
                  setError('')
                  if (value === 'Leave') {
                    setDetail('Full day')
                  } else {
                    setDetail('Missing check-out')
                    setTimeVal('17:00')
                  }
                }}
                title={label}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        {type === 'Leave' ? (
          <>
            <div className="row row-12" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <Field label="Start date" id="req-start-date">
                  <input
                    id="req-start-date"
                    type="date"
                    className="input mono"
                    value={startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value
                      setStartDate(nextStart)
                      if (nextStart && (!endDate || endDate < nextStart)) {
                        setEndDate(nextStart)
                      }
                      setError('')
                    }}
                  />
                </Field>
              </div>
              <div style={{ flex: 1 }}>
                <Field label="End date" id="req-end-date">
                  <input
                    id="req-end-date"
                    type="date"
                    className="input mono"
                    value={endDate}
                    min={startDate || undefined}
                    onChange={(e) => {
                      setEndDate(e.target.value)
                      setError('')
                    }}
                  />
                </Field>
              </div>
            </div>
            <div className="caption muted mono">
              {leaveInvalidRange
                ? 'End date cannot be earlier than start date.'
                : `${leaveDays} ${leaveDays === 1 ? 'day' : 'days'} selected`}
            </div>
          </>
        ) : (
          <div className="row row-12" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: 1 }}>
              <Field label="Date" id="req-date">
                <input
                  id="req-date"
                  type="date"
                  className="input mono"
                  value={date}
                  max={todayStr}
                  onChange={(e) => {
                    setDate(e.target.value)
                    setError('')
                  }}
                />
              </Field>
            </div>
            <div style={{ flex: 1 }}>
              <Field label="Expected time" id="req-time">
                <input
                  id="req-time"
                  type="time"
                  className="input mono"
                  value={timeVal}
                  onChange={(e) => setTimeVal(e.target.value)}
                />
              </Field>
            </div>
          </div>
        )}

        {pastCorrectionWindow && (
          <div className="inline-note inline-note--error" role="alert">
            <Icon name="alert" size={16} />
            <span>
              Past the {correctionWindowDays}-day correction window — contact your Programme
              Administrator
            </span>
          </div>
        )}

        <Field label="What is wrong" id="req-detail">
          <select
            id="req-detail"
            className="select"
            value={detail}
            onChange={(e) => {
              const val = e.target.value
              setDetail(val)
              if (val === 'Missing check-in' || val === 'Marked late by mistake') {
                setTimeVal('08:00')
              } else if (val === 'Missing check-out') {
                setTimeVal('17:00')
              }
            }}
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
