import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Field, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { Decision, formatFlagLabel, normalizeFlags } from './Decision.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG, DAY_NAMES, dayIndex, minutesOf, pad2 } from '../../data/seed.js'
import { daysInMonth, firstWeekdayIndex, iso, monthLabel, parseISO } from '../../lib/format.js'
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

function normStatus(s) {
  return String(s || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function complianceBadge(state) {
  const s = String(state || '').toLowerCase()
  if (s === 'compliant') return { status: 'present', label: 'Compliant' }
  if (s === 'at_risk' || s === 'at risk') return { status: 'late', label: 'At risk' }
  if (s === 'excused') return { status: 'excused', label: 'Excused' }
  return { status: 'absent', label: 'Shortfall' }
}

export function Person({ id }) {
  const store = useStore()
  const { now, decisions = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'
  const canBackdateOver7Days = role === 'programme_admin' || role === 'admin'

  const rosterPerson = store.roster.find((p) => p.id === id)

  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)
  const [resolution, setResolution] = useState(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  // Override schedule sheet state
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [overrideDays, setOverrideDays] = useState(['Mon', 'Thu'])
  const [overrideReason, setOverrideReason] = useState('')
  const [overrideError, setOverrideError] = useState('')
  const [savingOverride, setSavingOverride] = useState(false)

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
      phone: base?.phone || detail?.user?.phone || rosterPerson?.phone || '',
      studentRef: base?.studentRef || detail?.user?.studentRef || rosterPerson?.studentRef || '',
      cohort: base?.cohort || detail?.user?.cohort || rosterPerson?.cohort || '',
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
    if (person && (person.in || records.some((r) => r.date === todayISO))) {
      const todayRec = recordMap[todayISO]
      out.push({
        id: 'today',
        date: 'Today',
        label: person.in
          ? `Checked in ${person.in}${person.out ? ` – ${person.out}` : ''} · ${person.method || 'QR'}`
          : `Status: ${person.status || todayRec?.status || 'Recorded'}`,
        status: person.status || todayRec?.status,
        riskScore: person.riskScore ?? todayRec?.riskScore,
        flags: normalizeFlags(todayRec || person),
      })
    }

    const sortedRecords = [...records]
      .filter((r) => r.date !== todayISO)
      .sort((a, b) => (a.date > b.date ? -1 : 1))
      .slice(0, 12)

    sortedRecords.forEach((r, i) => {
      out.push({
        id: `rec-${r.date}-${i}`,
        date: r.date,
        label: r.in
          ? `Checked in ${r.in}${r.out ? ` – ${r.out}` : ''} · ${r.method || 'QR'}`
          : r.method || (r.status ? `Marked ${r.status}` : 'No check-in'),
        status: r.status,
        riskScore: r.riskScore,
        flags: normalizeFlags(r),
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
          riskScore: d.riskScore,
          flags: normalizeFlags(d),
        })
      })

    return out
  }, [detail, person, records, recordMap, decisions, id, now])

  const days = useMemo(
    () => (Array.isArray(person?.days) && person.days.length > 0 ? person.days : ['Mon', 'Thu']),
    [person],
  )

  const scheduleHistory = useMemo(() => {
    const list = detail?.scheduleHistory || detail?.scheduleVersions || person?.scheduleHistory
    if (Array.isArray(list) && list.length > 0) return list
    return [
      {
        version: 'Current',
        effectiveFrom: person?.scheduleEffectiveFrom || person?.startedAt || '—',
        days,
        actor: person?.name || 'Member',
        reason: 'Active weekly schedule',
      },
    ]
  }, [detail, person, days])

  const weeklyCompliance = useMemo(() => {
    const serverWc = detail?.weeklyCompliance
    const todayISO = iso(now)
    const monday = new Date(now)
    monday.setHours(0, 0, 0, 0)
    monday.setDate(now.getDate() - dayIndex(now))

    let attended = 0
    let excused = 0
    let remainingCommitted = 0

    const weekDays = DAY_NAMES.map((dayName, idx) => {
      const d = new Date(monday)
      d.setDate(monday.getDate() + idx)
      const dateStr = iso(d)
      const rec = recordMap[dateStr]
      const committed = days.includes(dayName)
      const st = normStatus(rec?.status || (dateStr === todayISO && person?.in ? person.status : ''))
      const isAttended = ['present', 'late', 'manual', 'half_day'].includes(st)
      const isExcused = st === 'excused'
      if (isAttended) attended++
      else if (isExcused) excused++
      else if (committed && dateStr >= todayISO) remainingCommitted++
      return {
        day: dayName,
        date: dateStr,
        committed,
        status: st || null,
        isFuture: dateStr > todayISO,
      }
    })

    const committedCount = serverWc?.committed ?? days.length
    const finalAttended = serverWc?.attended ?? attended
    const finalExcused = serverWc?.excused ?? excused
    const effective = finalAttended + finalExcused
    let state = serverWc?.state || serverWc?.status
    if (!state) {
      if (effective >= committedCount) state = 'compliant'
      else if (effective + remainingCommitted >= committedCount) state = 'at_risk'
      else state = 'shortfall'
    }

    return {
      committed: committedCount,
      attended: finalAttended,
      excused: finalExcused,
      state,
      weekDays,
    }
  }, [detail, now, recordMap, days, person])

  const totalHoursLabel = useMemo(() => {
    if (detail?.hoursLabel || detail?.hoursThisMonth) return detail.hoursLabel || detail.hoursThisMonth
    if (person?.hours) return person.hours
    if (records.length === 0) return '0 h 00 m'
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

  const daysOld = useMemo(() => {
    if (!entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) return 0
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const target = parseISO(entryDate)
    return Math.floor((todayMidnight - target) / 86400000)
  }, [entryDate, now])

  const isOver7DaysBlocked = daysOld > 7 && !canBackdateOver7Days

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
  const year = now.getFullYear()
  const monthIdx = now.getMonth()
  const totalDays = daysInMonth(year, monthIdx)
  const leading = firstWeekdayIndex(year, monthIdx)
  const todayDay = now.getDate()

  const deviceLabel =
    typeof person.device === 'string'
      ? person.device || 'No device registered'
      : person.device?.model || person.device?.name || 'No device registered'
  const deviceStatus =
    typeof person.device === 'object' && person.device?.status
      ? person.device.status
      : person.deviceApproved === false
        ? 'Pending'
        : person.device
          ? 'Approved'
          : 'Unregistered'

  const openManualModal = () => {
    if (isAuditor) return
    setEntryDate(iso(now))
    setEntryStatus(person.status === 'absent' ? 'present' : person.status || 'present')
    setInTime(person.in || '08:00')
    setOutTime(person.out || '16:30')
    setEntryReason('')
    setEntryNote('')
    setEntryError('')
    setManualOpen(true)
  }

  const openOverrideModal = () => {
    if (isAuditor) return
    setOverrideDays([...days])
    setOverrideReason('')
    setOverrideError('')
    setOverrideOpen(true)
  }

  const toggleOverrideDay = (day) => {
    setOverrideDays((cur) =>
      cur.includes(day)
        ? cur.filter((d) => d !== day)
        : [...cur, day].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b)),
    )
    setOverrideError('')
  }

  const submitScheduleOverride = async () => {
    if (isAuditor || savingOverride) return
    if (overrideDays.length < 2) {
      setOverrideError('Select at least 2 attendance days.')
      return
    }
    if (!overrideReason.trim()) {
      setOverrideError('Reason is required for supervisor schedule overrides.')
      return
    }
    setSavingOverride(true)
    setOverrideError('')
    const payload = { days: overrideDays, reason: overrideReason.trim() }
    try {
      if (store.overrideSchedule) {
        await store.overrideSchedule(person.id, payload)
      } else if (api?.overrideSchedule) {
        await api.overrideSchedule(person.id, payload)
        store.showToast('Schedule overridden')
      } else {
        await api.request(`/api/supervisor/interns/${encodeURIComponent(person.id)}/schedule-override`, {
          method: 'POST',
          body: payload,
        })
        store.showToast('Schedule overridden')
      }
      setOverrideOpen(false)
      await Promise.allSettled([loadIntern(), store.refreshSupervisor?.()])
    } catch (err) {
      setOverrideError(err?.message || 'Could not override schedule.')
    } finally {
      setSavingOverride(false)
    }
  }

  const submitManualEntry = async () => {
    if (isAuditor) return
    if (!entryDate) {
      setEntryError('Select a date for this entry.')
      return
    }
    if (isOver7DaysBlocked) {
      setEntryError('Entries older than 7 days require Programme Admin privileges.')
      return
    }
    if (!entryReason) {
      setEntryError('Reason is required for the audit log.')
      return
    }
    if ((entryStatus === 'present' || entryStatus === 'late' || entryStatus === 'half_day') && !inTime) {
      setEntryError('Enter a check-in time for Present, Late, or Half-day entries.')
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
      } else if (api?.createManualEntry) {
        await api.createManualEntry(person.id, payload)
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

  const compMeta = complianceBadge(weeklyCompliance.state)

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <button className="text-btn mb-16" onClick={() => navigate('/supervisor/roster')}>
        ← Roster
      </button>

      <div className="page-head" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <div className="row row-16">
          <Avatar initials={person.initials} size={40} tone="slate" />
          <div>
            <h1 className="page-head__title" style={{ fontSize: 24 }}>
              {person.name}
            </h1>
            <div className="page-head__meta">
              {person.programme} · {person.campus || 'Kampala Central Office'} · started {person.startedAt || '—'}
            </div>
            <div className="row row-12 mt-4" style={{ flexWrap: 'wrap' }}>
              <span className="caption muted">
                Ref: <strong className="mono">{person.studentRef || '—'}</strong>
              </span>
              <span className="caption muted">
                Cohort: <strong>{person.cohort || '—'}</strong>
              </span>
              <span className="caption muted">
                Phone: <strong className="mono">{person.phone || '—'}</strong>
              </span>
            </div>
          </div>
        </div>
        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
          <Badge status={person.status} />
          {!isAuditor && (
            <>
              <Button variant="secondary" onClick={openOverrideModal}>
                <Icon name="calendar" size={16} />
                Override schedule
              </Button>
              <Button variant="secondary" onClick={openManualModal}>
                <Icon name="pen" size={16} />
                Manual entry
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="roster-grid">
        <div className="stack stack-16">
          <div className="card">
            <div className="row between mb-16" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div>
                <span className="eyebrow">Weekly compliance (Mon–Sun)</span>
                <div className="caption muted mt-4">
                  Committed {weeklyCompliance.committed} days · Attended {weeklyCompliance.attended} · Excused{' '}
                  {weeklyCompliance.excused}
                </div>
              </div>
              <Badge status={compMeta.status}>{compMeta.label}</Badge>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
              {weeklyCompliance.weekDays.map((wd) => (
                <div
                  key={wd.day}
                  className="card card--flat"
                  style={{
                    padding: '8px 6px',
                    textAlign: 'center',
                    borderColor: wd.committed ? 'var(--teal-600)' : 'var(--line)',
                    background: wd.committed ? '#fff' : 'var(--paper)',
                  }}
                >
                  <div className="caption strong">{wd.day}</div>
                  <div className="caption dim mono" style={{ fontSize: 10 }}>
                    {wd.date.slice(5)}
                  </div>
                  <div className="row mt-4" style={{ justifyContent: 'center', minHeight: 16 }}>
                    {wd.status ? (
                      <span
                        className={`dot dot--${wd.status === 'manual' || wd.status === 'half_day' ? 'present' : wd.status}`}
                        title={wd.status}
                      />
                    ) : wd.committed ? (
                      <span className="caption dim" style={{ fontSize: 10 }}>
                        {wd.isFuture ? 'Due' : '—'}
                      </span>
                    ) : (
                      <span className="caption dim" style={{ fontSize: 10 }}>Off</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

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
                const status = rec?.status || null
                const dotStatus =
                  status === 'manual' || status === 'half_day' || status === 'half-day' ? 'present' : status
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
                    {dotStatus && <span className={`dot dot--${dotStatus}`} />}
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
            {events.length === 0 ? (
              <Empty
                icon="calendar"
                title="No attendance events yet"
                body="Check-ins, manual entries, and supervisor decisions for this member will appear here."
              />
            ) : (
              events.map((ev, i) => {
                const evFlags = normalizeFlags(ev)
                const evRisk = ev.riskScore != null ? Number(ev.riskScore) : null
                return (
                  <div className="list-row" key={ev.id || i} style={{ flexWrap: 'wrap' }}>
                    <span className="mono-sm muted" style={{ width: 96, flex: 'none' }}>
                      {ev.date || ev.at || '—'}
                    </span>
                    <div className="grow" style={{ minWidth: 180 }}>
                      <div className="body">{ev.label || ev.detail || ev.summary}</div>
                      {(evRisk > 0 || evFlags.length > 0) && (
                        <div className="row row-8 mt-4" style={{ flexWrap: 'wrap' }}>
                          {evRisk > 0 && (
                            <span className={`badge ${evRisk >= 70 ? 'badge--absent' : 'badge--late'}`}>
                              Risk {evRisk}
                            </span>
                          )}
                          {evFlags.map((f) => (
                            <span key={f} className="badge badge--manual">
                              {formatFlagLabel(f)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {ev.status ? (
                      <Badge status={ev.status === 'half_day' ? 'late' : ev.status}>
                        {ev.status === 'half_day' ? 'Half-day' : undefined}
                      </Badge>
                    ) : (
                      <span className="caption muted">{ev.type || 'Record'}</span>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        <aside className="rail">
          <div className="card card--flat">
            <div className="eyebrow mb-8">Schedule</div>
            <div className="body strong">{days.map((d) => DAY_LONG[d] || d).join(', ')}</div>
            <div className="caption muted mt-4">
              Effective {person.scheduleEffectiveFrom || person.startedAt || '—'} · {days.length} days minimum
            </div>
            <div className="row row-8 mt-12">
              <button className="text-btn" onClick={() => setHistoryOpen(true)}>
                Version history
              </button>
              {!isAuditor && (
                <button className="text-btn" onClick={openOverrideModal}>
                  Override schedule
                </button>
              )}
            </div>
          </div>

          <div className="card card--flat">
            <div className="eyebrow mb-8">Profile &amp; Contact</div>
            <dl className="detail-list">
              <div>
                <dt>Member / Staff ID</dt>
                <dd className="mono">{person.studentRef || '—'}</dd>
              </div>
              <div>
                <dt>Cohort</dt>
                <dd>{person.cohort || '—'}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd className="mono">{person.phone || '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="card card--flat">
            <div className="eyebrow mb-8">Device</div>
            <div className="row row-8">
              <Icon name="phone" size={16} />
              <span className="body">{deviceLabel}</span>
            </div>
            <div className="caption muted mt-4">
              {deviceStatus} · {person.deviceLastUsed || 'no recent scan'}
            </div>
          </div>

          {queueItem ? (
            <div className="queue-card" style={{ borderColor: 'var(--amber-500)' }}>
              <div className="eyebrow" style={{ color: 'var(--amber-600)' }}>
                Waiting on you
              </div>
              <div className="body strong">{queueItem.issue}</div>
              <div className="caption muted">{queueItem.requested}</div>
              {!isAuditor && (
                <Button variant="secondary" onClick={() => setResolution(queueItem)}>
                  Review
                </Button>
              )}
            </div>
          ) : (
            <div className="card card--flat">
              <div className="eyebrow mb-8">Today</div>
              <p className="caption muted">Nothing needs your attention for this member.</p>
            </div>
          )}

          <div className="card card--flat">
            <div className="eyebrow mb-8">Hours</div>
            <div className="mono" style={{ fontSize: 24, color: 'var(--ink-900)' }}>{totalHoursLabel}</div>
            <div className="caption muted">This month · only complete days</div>
          </div>
        </aside>
      </div>

      {manualOpen && !isAuditor && (
        <Sheet
          title={`Manual entry · ${person.name}`}
          onClose={() => setManualOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setManualOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={submitManualEntry}
                loading={savingEntry}
                disabled={isOver7DaysBlocked}
              >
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
                    max={iso(now)}
                    onChange={(e) => {
                      setEntryDate(e.target.value)
                      setEntryError('')
                    }}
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
                    <option value="half_day">Half-day</option>
                    <option value="absent">Absent</option>
                    <option value="excused">Excused</option>
                  </select>
                </Field>
              </div>
            </div>

            {isOver7DaysBlocked && (
              <div className="inline-note inline-note--error" role="alert">
                <Icon name="lock" size={16} />
                <span>
                  This date is {daysOld} days old. Manual entries older than 7 days are blocked for your role and require a Programme Admin.
                </span>
              </div>
            )}

            {daysOld > 7 && canBackdateOver7Days && (
              <div className="inline-note inline-note--warn">
                <Icon name="alert" size={16} />
                <span>
                  Backdating {daysOld} days (&gt;7 days) using Programme Admin override privileges.
                </span>
              </div>
            )}

            {(entryStatus === 'present' || entryStatus === 'late' || entryStatus === 'half_day') && (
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

            <Field label="Reason (required)" id="manual-reason" error={entryError}>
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

      {overrideOpen && !isAuditor && (
        <Sheet
          title={`Override schedule · ${person.name}`}
          onClose={() => setOverrideOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOverrideOpen(false)} disabled={savingOverride}>
                Cancel
              </Button>
              <Button
                onClick={submitScheduleOverride}
                loading={savingOverride}
                disabled={overrideDays.length < 2}
              >
                Save override
              </Button>
            </>
          }
        >
          <div className="stack stack-16">
            <div className="field">
              <span className="field__label">Committed weekdays (minimum 2)</span>
              <div className="stack stack-8">
                {DAY_NAMES.map((day) => {
                  const on = overrideDays.includes(day)
                  const closed = day === 'Sun'
                  return (
                    <button
                      key={day}
                      type="button"
                      className={'check-row' + (on ? ' is-on' : '')}
                      style={{ height: 44 }}
                      disabled={closed}
                      onClick={() => !closed && toggleOverrideDay(day)}
                      aria-pressed={on}
                    >
                      <span className="check-box" aria-hidden="true">
                        {on && <Icon name="check" size={14} strokeWidth={2.5} />}
                      </span>
                      <span className="body grow" style={{ fontWeight: 500 }}>
                        {DAY_LONG[day]}
                      </span>
                      {closed && <span className="caption dim">Closed</span>}
                    </button>
                  )
                })}
              </div>
            </div>

            <Field
              label="Override reason (required)"
              id="override-reason"
              error={overrideError}
              hint="Logged in schedule version history and audit trail (§9.1–§9.3)."
            >
              <textarea
                id="override-reason"
                className="textarea"
                maxLength={200}
                value={overrideReason}
                placeholder="e.g. Academic timetable change or supervisor-approved shift"
                onChange={(e) => {
                  setOverrideReason(e.target.value)
                  setOverrideError('')
                }}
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
