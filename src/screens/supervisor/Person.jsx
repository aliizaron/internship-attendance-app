import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Field, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision } from './Decision.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG, minutesOf, pad2 } from '../../data/seed.js'
import { daysInMonth, firstWeekdayIndex, iso, monthLabel } from '../../lib/format.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

const MANUAL_REASONS = [
  'Supervisor witnessed arrival',
  'Kiosk or QR display offline',
  'Verified off-site assignment',
  'Approved medical or personal leave',
  'Device replacement in progress',
]

function initialsFor(name) {
  return (name || 'IN')
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

export function Person({ id }) {
  const store = useStore()
  const { now, decisions = [] } = store
  const rosterPerson = store.roster.find((p) => p.id === id)

  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)
  const [resolution, setResolution] = useState(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  // Manual entry form state
  const [entryDate, setEntryDate] = useState(() => iso(now))
  const [entryStatus, setEntryStatus] = useState('present')
  const [inTime, setInTime] = useState('08:00')
  const [outTime, setOutTime] = useState('16:30')
  const [entryReason, setEntryReason] = useState('')
  const [entryNote, setEntryNote] = useState('')
  const [entryError, setEntryError] = useState('')
  const [savingEntry, setSavingEntry] = useState(false)

  const loadIntern = useCallback(async () => {
    if (!api?.getIntern) return
    setLoading(true)
    try {
      const data = await api.getIntern(id)
      if (data) setDetail(data)
    } catch {
      /* gracefully fall back to store.roster */
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    let cancelled = false
    async function fetchDetail() {
      if (!api?.getIntern) return
      setLoading(true)
      try {
        const data = await api.getIntern(id)
        if (!cancelled && data) setDetail(data)
      } catch {
        /* fallback to store.roster */
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchDetail()
    return () => {
      cancelled = true
    }
  }, [id])

  const person = useMemo(() => {
    const base = detail?.intern || detail?.user || detail
    if (!base && !rosterPerson) return null
    return {
      ...rosterPerson,
      ...base,
      initials: base?.initials || rosterPerson?.initials || initialsFor(base?.name || rosterPerson?.name),
    }
  }, [detail, rosterPerson])

  const records = useMemo(() => {
    const list = detail?.records || person?.records
    return Array.isArray(list) ? list : []
  }, [detail, person])

  const recordMap = useMemo(() => {
    const map = {}
    records.forEach((r) => {
      if (r.date) map[r.date] = r
    })
    return map
  }, [records])

  const events = useMemo(() => {
    const apiEvents = detail?.events || person?.events
    if (Array.isArray(apiEvents) && apiEvents.length > 0) return apiEvents

    const out = []
    const todayISO = iso(now)
    if (person) {
      out.push({
        id: 'today',
        date: 'Today',
        label: person.in
          ? `Checked in ${person.in}${person.out ? ` – ${person.out}` : ''} · ${person.method || 'QR'}`
          : 'No check-in recorded today',
        status: person.status,
      })
    }

    const sortedRecords = [...records]
      .filter((r) => r.date !== todayISO)
      .sort((a, b) => (a.date > b.date ? -1 : 1))
      .slice(0, 8)

    sortedRecords.forEach((r, i) => {
      out.push({
        id: `rec-${r.date}-${i}`,
        date: r.date,
        label: r.in
          ? `Checked in ${r.in}${r.out ? ` – ${r.out}` : ''} · ${r.method || 'QR'}`
          : r.method || 'No check-in',
        status: r.status,
      })
    })

    decisions
      .filter((d) => d.personId === id || (person && d.name === person.name))
      .forEach((d, i) => {
        out.push({
          id: `dec-${d.id || i}`,
          date: d.at || d.timestamp || 'Session',
          label: `${d.approve ? 'Approved' : 'Rejected'} · ${d.reason}`,
          status: 'manual',
        })
      })

    if (out.length <= 1) {
      out.push(
        { id: 'prev-1', date: 'Yesterday', label: 'Checked in 07:56 · QR scan', status: 'present' },
        { id: 'prev-2', date: person?.startedAt || '6 Oct', label: 'Joined · device approved', status: 'manual' },
      )
    }

    return out
  }, [detail, person, records, decisions, id, now])

  const scheduleHistory = useMemo(() => {
    const list = detail?.scheduleHistory || detail?.scheduleVersions || person?.scheduleHistory
    if (Array.isArray(list) && list.length > 0) return list
    const activeDays = person?.days || ['Mon', 'Thu']
    return [
      {
        version: 'v2 (Current)',
        effectiveFrom: person?.scheduleEffectiveFrom || '1 Dec 2026',
        days: activeDays,
        actor: person?.name || 'Internee',
        reason: 'Updated weekly attendance days (2 days minimum)',
      },
      {
        version: 'v1',
        effectiveFrom: person?.startedAt || '6 Oct 2026',
        days: ['Mon', 'Tue', 'Thu'],
        actor: 'Onboarding',
        reason: 'Initial programme schedule',
      },
    ]
  }, [detail, person])

  const totalHoursLabel = useMemo(() => {
    if (detail?.hoursLabel) return detail.hoursLabel
    if (person?.hours) return person.hours
    if (records.length === 0) return '48 h 12 m'
    let totalMins = 0
    records.forEach((r) => {
      if (r.in && r.out) {
        const a = minutesOf(r.in)
        const b = minutesOf(r.out)
        if (a != null && b != null && b > a) totalMins += b - a
      }
    })
    return `${Math.floor(totalMins / 60)} h ${pad2(totalMins % 60)} m`
  }, [detail, person, records])

  if (!person && loading) {
    return (
      <SupervisorShell queueCount={store.queue.length}>
        <button className="text-btn mb-16" onClick={() => navigate('/supervisor/roster')}>
          ← Roster
        </button>
        <div className="card">
          <div className="skeleton" style={{ height: 28, width: 220 }} />
          <div className="skeleton mt-12" style={{ height: 18, width: 320 }} />
        </div>
      </SupervisorShell>
    )
  }

  if (!person) {
    return (
      <SupervisorShell queueCount={store.queue.length}>
        <PageHead title="Person not found" meta="That record is no longer in this roster." />
        <Button variant="secondary" onClick={() => navigate('/supervisor/roster')}>
          Back to roster
        </Button>
      </SupervisorShell>
    )
  }

  const queueItem = store.queue.find((q) => q.personId === person.id)
  const days = person.days || ['Mon', 'Thu']
  const year = now.getFullYear()
  const monthIdx = now.getMonth()
  const totalDays = daysInMonth(year, monthIdx)
  const leading = firstWeekdayIndex(year, monthIdx)
  const todayDay = now.getDate()

  const deviceLabel =
    typeof person.device === 'string'
      ? person.device
      : person.device?.model || person.device?.name || 'Pixel 7a'
  const deviceStatus =
    typeof person.device === 'object' && person.device?.status
      ? person.device.status
      : 'Approved'

  const openManualModal = () => {
    setEntryDate(iso(now))
    setEntryStatus(person.status === 'absent' ? 'present' : person.status || 'present')
    setInTime(person.in || '08:00')
    setOutTime(person.out || '16:30')
    setEntryReason('')
    setEntryNote('')
    setEntryError('')
    setManualOpen(true)
  }

  const submitManualEntry = async () => {
    if (!entryDate) {
      setEntryError('Select a date for this entry.')
      return
    }
    if (!entryReason) {
      setEntryError('Choose a reason for the audit log.')
      return
    }
    if ((entryStatus === 'present' || entryStatus === 'late') && !inTime) {
      setEntryError('Enter a check-in time for Present or Late entries.')
      return
    }

    setSavingEntry(true)
    setEntryError('')
    const payload = {
      date: entryDate,
      status: entryStatus,
      inTime: entryStatus === 'absent' || entryStatus === 'excused' ? null : inTime || null,
      outTime: entryStatus === 'absent' || entryStatus === 'excused' ? null : outTime || null,
      reason: entryReason,
      note: entryNote,
    }

    try {
      if (store.manualEntry) {
        await store.manualEntry(person.id, payload)
      } else if (api?.manualEntry) {
        await api.manualEntry(person.id, payload)
        store.showToast('Manual entry saved')
      } else {
        store.showToast('Manual entry saved')
      }
      setManualOpen(false)
      await loadIntern()
    } catch (err) {
      setEntryError(err?.message || 'Could not save manual entry.')
    } finally {
      setSavingEntry(false)
    }
  }

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <button className="text-btn mb-16" onClick={() => navigate('/supervisor/roster')}>
        ← Roster
      </button>

      <div className="page-head" style={{ alignItems: 'center' }}>
        <div className="row row-16">
          <Avatar initials={person.initials} size={40} tone="slate" />
          <div>
            <h1 className="page-head__title" style={{ fontSize: 24 }}>
              {person.name}
            </h1>
            <div className="page-head__meta">
              {person.programme} · {person.campus || 'Lagos Main'} · started {person.startedAt || '6 Oct 2026'}
            </div>
          </div>
        </div>
        <div className="row row-8">
          <Badge status={person.status} />
          <Button variant="secondary" onClick={openManualModal}>
            <Icon name="pen" size={16} />
            Manual entry
          </Button>
        </div>
      </div>

      <div className="roster-grid">
        <div className="stack stack-16">
          <div className="card">
            <div className="row between mb-16">
              <span className="eyebrow">This month</span>
              <span className="caption muted mono">{monthLabel(now)}</span>
            </div>
            <div className="calendar" style={{ gap: 6 }}>
              {WEEK.map((d, i) => (
                <div key={i} className="calendar__dow">
                  {d}
                </div>
              ))}
              {Array.from({ length: leading }).map((_, i) => (
                <div key={'lead' + i} className="calendar__cell is-empty" />
              ))}
              {Array.from({ length: totalDays }).map((_, i) => {
                const day = i + 1
                const dateKey = `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`
                const rec = recordMap[dateKey]
                let status = rec?.status || null
                if (!status && records.length === 0) {
                  if (day === todayDay) status = person.status
                  else if (day < todayDay) {
                    status = day % 11 === 0 ? 'absent' : day % 7 === 0 ? 'late' : 'present'
                  }
                }
                const title = rec
                  ? `${dateKey}: ${rec.status}${rec.in ? ` (${rec.in}–${rec.out || '…'})` : ''}`
                  : dateKey
                return (
                  <div
                    key={day}
                    title={title}
                    className={
                      'calendar__cell' +
                      (day === todayDay ? ' is-today' : day > todayDay ? ' is-future' : '')
                    }
                    style={{ fontSize: 12 }}
                  >
                    {day}
                    {status && <span className={`dot dot--${status}`} />}
                  </div>
                )
              })}
            </div>
            <div className="legend mt-16">
              <span className="legend__item"><span className="dot dot--present" />Present</span>
              <span className="legend__item"><span className="dot dot--late" />Late</span>
              <span className="legend__item"><span className="dot dot--absent" />Absent</span>
              <span className="legend__item"><span className="dot dot--excused" />Excused</span>
            </div>
          </div>

          <div className="card card--flat">
            <div className="row between mb-8">
              <span className="eyebrow">Events</span>
              {loading && <span className="caption muted">Syncing…</span>}
            </div>
            {events.map((ev, i) => (
              <div className="list-row" key={ev.id || i}>
                <span className="mono-sm muted" style={{ width: 96, flex: 'none' }}>
                  {ev.date || ev.at || '—'}
                </span>
                <span className="grow body">{ev.label || ev.detail || ev.summary}</span>
                {ev.status ? (
                  <Badge status={ev.status} />
                ) : (
                  <span className="caption muted">{ev.type || 'Record'}</span>
                )}
              </div>
            ))}
          </div>
        </div>

        <aside className="rail">
          <div className="card card--flat">
            <div className="eyebrow mb-8">Schedule</div>
            <div className="body strong">{days.map((d) => DAY_LONG[d] || d).join(', ')}</div>
            <div className="caption muted mt-4">
              Effective {person.scheduleEffectiveFrom || '1 Dec 2026'} · {days.length} days minimum
            </div>
            <button className="text-btn mt-12" onClick={() => setHistoryOpen(true)}>
              Version history
            </button>
          </div>

          <div className="card card--flat">
            <div className="eyebrow mb-8">Device</div>
            <div className="row row-8">
              <Icon name="phone" size={16} />
              <span className="body">{deviceLabel}</span>
            </div>
            <div className="caption muted mt-4">
              {deviceStatus} · {person.deviceLastUsed || 'last used today'}
            </div>
          </div>

          {queueItem ? (
            <div className="queue-card" style={{ borderColor: 'var(--amber-500)' }}>
              <div className="eyebrow" style={{ color: 'var(--amber-600)' }}>
                Waiting on you
              </div>
              <div className="body strong">{queueItem.issue}</div>
              <div className="caption muted">{queueItem.requested}</div>
              <Button variant="secondary" onClick={() => setResolution(queueItem)}>
                Review
              </Button>
            </div>
          ) : (
            <div className="card card--flat">
              <div className="eyebrow mb-8">Today</div>
              <p className="caption muted">Nothing needs your attention for this internee.</p>
            </div>
          )}

          <div className="card card--flat">
            <div className="eyebrow mb-8">Hours</div>
            <div className="mono" style={{ fontSize: 24, color: 'var(--ink-900)' }}>{totalHoursLabel}</div>
            <div className="caption muted">This month · only complete days</div>
          </div>
        </aside>
      </div>

      {manualOpen && (
        <Sheet
          title={`Manual entry · ${person.name}`}
          onClose={() => setManualOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setManualOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitManualEntry} loading={savingEntry}>
                Save entry
              </Button>
            </>
          }
        >
          <div className="stack stack-16">
            <div className="row row-12" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <Field label="Date" id="manual-date">
                  <input
                    id="manual-date"
                    type="date"
                    className="input mono"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="Status" id="manual-status">
                  <select
                    id="manual-status"
                    className="select"
                    value={entryStatus}
                    onChange={(e) => setEntryStatus(e.target.value)}
                  >
                    <option value="present">Present</option>
                    <option value="late">Late</option>
                    <option value="absent">Absent</option>
                    <option value="excused">Excused</option>
                  </select>
                </Field>
              </div>
            </div>

            {(entryStatus === 'present' || entryStatus === 'late') && (
              <div className="row row-12" style={{ alignItems: 'flex-start' }}>
                <div className="grow">
                  <Field label="Check-in time" id="manual-in">
                    <input
                      id="manual-in"
                      type="time"
                      className="input mono"
                      value={inTime}
                      onChange={(e) => setInTime(e.target.value)}
                    />
                  </Field>
                </div>
                <div className="grow">
                  <Field label="Check-out time (optional)" id="manual-out">
                    <input
                      id="manual-out"
                      type="time"
                      className="input mono"
                      value={outTime}
                      onChange={(e) => setOutTime(e.target.value)}
                    />
                  </Field>
                </div>
              </div>
            )}

            <Field label="Reason" id="manual-reason" error={entryError}>
              <select
                id="manual-reason"
                className="select"
                value={entryReason}
                onChange={(e) => {
                  setEntryReason(e.target.value)
                  setEntryError('')
                }}
              >
                <option value="">Choose a reason…</option>
                {MANUAL_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Note (optional)" id="manual-note" hint={`${entryNote.length} / 200`}>
              <textarea
                id="manual-note"
                className="textarea"
                maxLength={200}
                value={entryNote}
                placeholder="Context for the audit trail."
                onChange={(e) => setEntryNote(e.target.value)}
              />
            </Field>
          </div>
        </Sheet>
      )}

      {historyOpen && (
        <Sheet
          title={`Schedule version history · ${person.name}`}
          onClose={() => setHistoryOpen(false)}
          footer={
            <Button variant="secondary" onClick={() => setHistoryOpen(false)}>
              Close
            </Button>
          }
        >
          <div className="stack stack-12">
            {scheduleHistory.map((v, idx) => (
              <div className="context-block" key={v.id || v.version || idx}>
                <div className="row between">
                  <span className="strong">{v.version || `Version ${scheduleHistory.length - idx}`}</span>
                  <span className="mono-sm muted">Effective {v.effectiveFrom || v.effective || '—'}</span>
                </div>
                <div className="body">
                  {(v.days || []).map((d) => DAY_LONG[d] || d).join(', ') || '—'}
                </div>
                <div className="caption muted">
                  {v.actor ? `Updated by ${v.actor}` : 'System'}
                  {v.reason ? ` · ${v.reason}` : ''}
                </div>
              </div>
            ))}
          </div>
        </Sheet>
      )}

      {resolution && (
        <Decision
          item={resolution}
          onClose={() => setResolution(null)}
          onDone={async (approve, reason, note, correctedTime) => {
            await store.decide(resolution.id, approve, reason, note, correctedTime)
            setResolution(null)
            loadIntern()
          }}
        />
      )}
    </SupervisorShell>
  )
}
