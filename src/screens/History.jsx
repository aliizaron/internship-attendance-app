import { useMemo, useState } from 'react'
import { Badge, Button, Empty, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES, dayIndex, durationLabel } from '../data/seed.js'
import { daysInMonth, firstWeekdayIndex, iso, monthLabel, parseISO, shortDate } from '../lib/format.js'

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

function resolveScheduleForDate(dateISO, scheduleVersions, fallbackDays) {
  if (!Array.isArray(scheduleVersions) || scheduleVersions.length === 0) {
    return fallbackDays || []
  }
  const normalized = scheduleVersions
    .map((v) => ({
      eff: String(v?.effectiveFrom || v?.effectiveDate || v?.createdAt || '').slice(0, 10),
      days: Array.isArray(v?.days) ? v.days : fallbackDays || [],
    }))
    .filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.eff))
    .sort((a, b) => (a.eff < b.eff ? -1 : a.eff > b.eff ? 1 : 0))

  if (normalized.length === 0) return fallbackDays || []

  let matched = null
  for (const v of normalized) {
    if (v.eff <= dateISO) matched = v
  }
  return matched ? matched.days : normalized[0].days
}

function findHoliday(holidays, dateISO, campus) {
  if (!Array.isArray(holidays)) return null
  for (const h of holidays) {
    if (!h) continue
    if (typeof h === 'string') {
      if (h === dateISO) return { date: dateISO, name: 'Public holiday' }
      continue
    }
    const campusMatch =
      !h.campus ||
      h.campus === 'All' ||
      String(h.campus).toLowerCase() === String(campus || '').toLowerCase()
    if (!campusMatch) continue
    if (h.date === dateISO) return h
    if (h.startDate && h.endDate && dateISO >= h.startDate && dateISO <= h.endDate) return h
  }
  return null
}

function isHalfDayRecord(rec) {
  if (!rec) return false
  return Boolean(
    rec.halfDay ||
      rec.status === 'half-day' ||
      rec.leaveType === 'Morning only' ||
      rec.leaveType === 'Afternoon only' ||
      (rec.detail && /morning only|afternoon only|half[- ]day/i.test(rec.detail)),
  )
}

function renderStatusBadge(rec) {
  if (!rec) return null
  const st = (rec.status || '').toLowerCase()
  if (st === 'holiday' || st === 'cancelled') {
    return (
      <span className="badge badge--excused">
        <Icon name="calendar" size={12} strokeWidth={2} />
        Holiday
      </span>
    )
  }
  if (st === 'half-day') {
    return (
      <span className="badge badge--late">
        <Icon name="clock" size={12} strokeWidth={2} />
        Half-day
      </span>
    )
  }
  if (st === 'unaccounted') {
    return (
      <span className="badge badge--absent">
        <Icon name="alert" size={12} strokeWidth={2} />
        Unaccounted
      </span>
    )
  }
  return <Badge status={rec.status} />
}

export function History() {
  const store = useStore()
  const { now, records, days, scheduleVersions = [], holidays = [], profile } = store
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(null)

  const view = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const year = view.getFullYear()
  const month = view.getMonth()
  const total = daysInMonth(year, month)
  const lead = firstWeekdayIndex(year, month)
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`
  const todayISO = iso(now)
  const startedAtISO =
    profile?.startedAt && /^\d{4}-\d{2}-\d{2}/.test(profile.startedAt)
      ? profile.startedAt.slice(0, 10)
      : null

  const byDate = useMemo(() => {
    const map = {}
    records.forEach((r) => (map[r.date] = r))
    return map
  }, [records])

  const dayMetaByDate = useMemo(() => {
    const map = {}
    for (let d = 1; d <= total; d++) {
      const dt = new Date(year, month, d)
      const dateISO = `${monthPrefix}-${String(d).padStart(2, '0')}`
      const rec = byDate[dateISO] || null
      const holiday = findHoliday(holidays, dateISO, profile?.campus)
      const activeDays = resolveScheduleForDate(dateISO, scheduleVersions, days)
      const isScheduled = activeDays.includes(DAY_NAMES[dayIndex(dt)])
      const isFuture = dateISO > todayISO
      const isPast = dateISO < todayISO
      const isBeforeStart = Boolean(startedAtISO && dateISO < startedAtISO)

      const isHoliday = Boolean(holiday) || rec?.status === 'holiday' || rec?.status === 'cancelled'
      const isHeld = rec?.status === 'held' || Boolean(rec?.held)
      const isHalfDay = isHalfDayRecord(rec)
      const isExtra = Boolean(
        rec &&
          (rec.extra ||
            (!isScheduled &&
              !isHoliday &&
              ['present', 'late', 'manual', 'held', 'half-day'].includes(rec.status))),
      )
      const isUnaccounted = Boolean(
        rec?.status === 'unaccounted' ||
          (!rec && isScheduled && isPast && !isHoliday && !isBeforeStart),
      )

      map[dateISO] = {
        dateISO,
        dt,
        rec,
        holiday,
        activeDays,
        isScheduled,
        isFuture,
        isPast,
        isBeforeStart,
        isHoliday,
        isHeld,
        isHalfDay,
        isExtra,
        isUnaccounted,
      }
    }
    return map
  }, [total, year, month, monthPrefix, byDate, holidays, profile?.campus, scheduleVersions, days, todayISO, startedAtISO])

  const monthRecords = records
    .filter((r) => r.date.startsWith(monthPrefix))
    .sort((a, b) => (a.date < b.date ? 1 : -1))

  const unaccountedDates = useMemo(
    () =>
      Object.values(dayMetaByDate)
        .filter((m) => m.isUnaccounted && !m.rec)
        .sort((a, b) => (a.dateISO < b.dateISO ? 1 : -1)),
    [dayMetaByDate],
  )

  const summary = useMemo(() => {
    const counts = {
      present: 0,
      late: 0,
      absent: 0,
      excused: 0,
      held: 0,
      halfDay: 0,
      extra: 0,
      holiday: 0,
      unaccounted: 0,
    }
    Object.values(dayMetaByDate).forEach((m) => {
      if (m.rec) {
        if (m.rec.status === 'present') counts.present++
        if (m.rec.status === 'late') counts.late++
        if (m.rec.status === 'absent') counts.absent++
        if (m.rec.status === 'excused') counts.excused++
        if (m.isHeld) counts.held++
        if (m.isHalfDay) counts.halfDay++
        if (m.isExtra) counts.extra++
      }
      if (m.isHoliday) counts.holiday++
      if (m.isUnaccounted) counts.unaccounted++
    })
    return [
      ['present', 'present', counts.present],
      ['late', 'late', counts.late],
      ['absent', 'absent', counts.absent],
      ['excused', 'excused', counts.excused],
      ['held', 'held', counts.held],
      ['half-day', 'half-day', counts.halfDay],
      ['extra', 'extra', counts.extra],
      ['holiday', 'holiday', counts.holiday],
      ['unaccounted', 'unaccounted', counts.unaccounted],
    ].filter(([, , n]) => n > 0)
  }, [dayMetaByDate])

  const canNext = offset < 0
  const cells = []
  for (let i = 0; i < lead; i++) cells.push(null)
  for (let d = 1; d <= total; d++) cells.push(d)

  const selectedMeta = selected
    ? dayMetaByDate[selected] || {
        dateISO: selected,
        rec: byDate[selected] || null,
        holiday: findHoliday(holidays, selected, profile?.campus),
        activeDays: resolveScheduleForDate(selected, scheduleVersions, days),
        isScheduled: resolveScheduleForDate(selected, scheduleVersions, days).includes(
          DAY_NAMES[dayIndex(parseISO(selected))],
        ),
        isHoliday: Boolean(findHoliday(holidays, selected, profile?.campus)),
        isHeld: byDate[selected]?.status === 'held',
        isHalfDay: isHalfDayRecord(byDate[selected]),
        isExtra: Boolean(byDate[selected]?.extra),
        isUnaccounted: byDate[selected]?.status === 'unaccounted',
      }
    : null

  return (
    <PhoneShell>
      <div className="app-header">
        <div>
          <h1 className="page-title">History</h1>
          <div className="caption muted">Your attendance record</div>
        </div>
        <button onClick={() => navigate('/profile')} aria-label="Profile">
          <span className="avatar avatar--32">{store.profile.initials}</span>
        </button>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div className="row between" style={{ marginBottom: 16 }}>
          <button
            className="btn btn--icon"
            onClick={() => setOffset((o) => o - 1)}
            aria-label="Previous month"
          >
            <Icon name="chevronLeft" size={20} />
          </button>
          <span className="subheading">{monthLabel(view)}</span>
          <button
            className="btn btn--icon"
            onClick={() => setOffset((o) => Math.min(0, o + 1))}
            disabled={!canNext}
            aria-label="Next month"
          >
            <Icon name="chevronRight" size={20} />
          </button>
        </div>

        {summary.length > 0 ? (
          <div className="row row-12" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
            {summary.map(([key, label, n]) => (
              <span key={key} className="legend__item">
                <span
                  className={`dot ${
                    ['present', 'late', 'absent', 'excused'].includes(key) ? `dot--${key}` : ''
                  }`}
                  style={
                    key === 'held'
                      ? { border: '1.5px solid var(--amber-500)', background: '#fff' }
                      : key === 'half-day'
                        ? { background: 'linear-gradient(90deg, var(--status-present-fg) 50%, var(--amber-500) 50%)' }
                        : key === 'extra'
                          ? { background: 'var(--teal-500)' }
                          : key === 'holiday'
                            ? { background: 'var(--status-excused-fg)', borderRadius: 1 }
                            : key === 'unaccounted'
                              ? { border: '1.5px solid var(--danger)', background: 'transparent' }
                              : undefined
                  }
                />
                {n} {label}
              </span>
            ))}
          </div>
        ) : (
          <div className="caption muted" style={{ marginBottom: 16 }}>
            Nothing recorded in this month
          </div>
        )}

        <div className="calendar" role="grid" aria-label={`Calendar for ${monthLabel(view)}`}>
          {DOW.map((d, i) => (
            <div
              key={i}
              className={'calendar__dow' + (i >= 5 ? ' calendar__dow--weekend' : '')}
            >
              {d}
            </div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={'e' + i} className="calendar__cell is-empty" />
            const dateISO = `${monthPrefix}-${String(d).padStart(2, '0')}`
            const m = dayMetaByDate[dateISO]
            const { rec, isFuture, isScheduled, isHoliday, isHeld, isHalfDay, isExtra, isUnaccounted } = m
            const clickable = Boolean(rec) || isHoliday || (isScheduled && !isFuture)
            const isOffDay = !isScheduled && !rec && !isHoliday

            const dotStyle = isHeld
              ? { border: '1.5px solid var(--amber-500)', background: '#fff' }
              : isHalfDay
                ? { background: 'linear-gradient(90deg, var(--status-present-fg) 50%, var(--amber-500) 50%)' }
                : isHoliday && !rec
                  ? { background: 'var(--status-excused-fg)', borderRadius: 1 }
                  : isUnaccounted
                    ? { border: '1.5px solid var(--danger)', background: 'transparent' }
                    : isExtra
                      ? { background: 'var(--teal-500)' }
                      : isScheduled && isFuture
                        ? { background: 'var(--teal-100)' }
                        : isScheduled && !rec
                          ? { border: '1.5px solid var(--line-strong)', background: 'transparent' }
                          : undefined

            const dotClass =
              !isHeld && !isHalfDay && !isUnaccounted && rec && ['present', 'late', 'absent', 'excused'].includes(rec.status)
                ? `dot dot--${rec.status}`
                : 'dot'

            const ariaParts = [`${d} ${monthLabel(view)}`]
            if (rec) ariaParts.push(rec.status)
            if (isHoliday) ariaParts.push('holiday')
            if (isExtra) ariaParts.push('extra')
            if (isHalfDay) ariaParts.push('half-day')
            if (isHeld) ariaParts.push('held')
            if (isUnaccounted) ariaParts.push('unaccounted')
            else if (!rec && isScheduled) ariaParts.push('scheduled')
            else if (isOffDay) ariaParts.push('off day')

            return (
              <button
                key={dateISO}
                className={
                  'calendar__cell' +
                  (dateISO === todayISO ? ' is-today' : '') +
                  (isFuture || isOffDay ? ' is-future' : '') +
                  (selected === dateISO ? ' is-selected' : '')
                }
                style={
                  isOffDay
                    ? { opacity: 0.45 }
                    : isHoliday
                      ? { background: 'rgba(43, 93, 138, 0.08)' }
                      : isScheduled && isFuture
                        ? { background: 'rgba(13, 115, 119, 0.04)' }
                        : undefined
                }
                onClick={() => clickable && setSelected(dateISO)}
                aria-label={ariaParts.join(', ')}
                disabled={!clickable}
              >
                <span>{d}</span>
                {isExtra && (
                  <span
                    style={{
                      position: 'absolute',
                      top: 3,
                      right: 4,
                      fontSize: 9,
                      fontWeight: 700,
                      color: 'var(--teal-600)',
                      lineHeight: 1,
                    }}
                    aria-hidden="true"
                  >
                    +
                  </span>
                )}
                {(rec || isHoliday || isUnaccounted || isScheduled) && (
                  <span className={dotClass} style={dotStyle} />
                )}
              </button>
            )
          })}
        </div>

        <div className="legend mt-16">
          <span className="legend__item"><span className="dot dot--present" />Present</span>
          <span className="legend__item"><span className="dot dot--late" />Late</span>
          <span className="legend__item"><span className="dot dot--absent" />Absent</span>
          <span className="legend__item"><span className="dot dot--excused" />Excused</span>
          <span className="legend__item">
            <span className="dot" style={{ border: '1.5px solid var(--amber-500)', background: '#fff' }} />
            Held
          </span>
          <span className="legend__item">
            <span
              className="dot"
              style={{ background: 'linear-gradient(90deg, var(--status-present-fg) 50%, var(--amber-500) 50%)' }}
            />
            Half-day
          </span>
          <span className="legend__item">
            <span className="dot" style={{ background: 'var(--teal-500)' }} />
            Extra (+)
          </span>
          <span className="legend__item">
            <span className="dot" style={{ background: 'var(--status-excused-fg)', borderRadius: 1 }} />
            Holiday
          </span>
          <span className="legend__item">
            <span className="dot" style={{ border: '1.5px solid var(--danger)', background: 'transparent' }} />
            Unaccounted
          </span>
        </div>

        {unaccountedDates.length > 0 && (
          <div className="mt-24">
            <div className="eyebrow mb-8">Unaccounted scheduled days</div>
            {unaccountedDates.map((m) => (
              <button className="list-row" key={m.dateISO} onClick={() => setSelected(m.dateISO)}>
                <div className="grow">
                  <div className="body strong">{shortDate(m.dt)}</div>
                  <div className="caption muted">Scheduled day with no check-in recorded</div>
                </div>
                <span className="badge badge--absent">Unaccounted</span>
                <Icon name="chevronRight" size={16} style={{ color: 'var(--text-disabled)' }} />
              </button>
            ))}
          </div>
        )}

        <div className="mt-24">
          <div className="eyebrow mb-8">Recorded days</div>
          {monthRecords.length === 0 ? (
            <Empty
              icon="calendar"
              title={`Nothing in ${monthLabel(view).split(' ')[0]}`}
              body="Try another month. Your first check-in will appear here."
            />
          ) : (
            monthRecords.map((r) => {
              const m = dayMetaByDate[r.date]
              return (
                <button className="list-row" key={r.date} onClick={() => setSelected(r.date)}>
                  <div className="grow">
                    <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                      <span className="body strong">{shortDate(parseISO(r.date))}</span>
                      {m?.isExtra && <span className="badge badge--excused">Extra</span>}
                      {m?.isHalfDay && r.status !== 'half-day' && (
                        <span className="badge badge--late">Half-day</span>
                      )}
                      {m?.isHoliday && r.status !== 'holiday' && (
                        <span className="badge badge--excused">Holiday</span>
                      )}
                    </div>
                    <div className="caption muted mono">
                      {r.in ? `${r.in} – ${r.out || '—'}` : 'No check-in'}
                      <span style={{ fontFamily: 'var(--font-ui)' }}> · {r.campus}</span>
                    </div>
                  </div>
                  {renderStatusBadge(r)}
                  <Icon name="chevronRight" size={16} style={{ color: 'var(--text-disabled)' }} />
                </button>
              )
            })
          )}
        </div>
      </div>

      {selected && selectedMeta && (
        <Sheet
          title={shortDate(parseISO(selected))}
          onClose={() => setSelected(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSelected(null)}>
                Close
              </Button>
              {!selectedMeta.isHoliday && (
                <Button
                  onClick={() => {
                    const targetDate = selected
                    setSelected(null)
                    navigate(`/requests?new=1&date=${targetDate}`)
                  }}
                >
                  Request a correction
                </Button>
              )}
            </>
          }
        >
          {selectedMeta.rec ? (
            <div className="stack stack-16">
              <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="row row-8">
                  {renderStatusBadge(selectedMeta.rec)}
                  {selectedMeta.isExtra && <span className="badge badge--excused">Extra</span>}
                  {selectedMeta.isHalfDay && selectedMeta.rec.status !== 'half-day' && (
                    <span className="badge badge--late">Half-day</span>
                  )}
                </div>
                <span className="caption muted">{selectedMeta.rec.campus}</span>
              </div>
              <dl className="detail-list">
                <div>
                  <dt>Check in</dt>
                  <dd className="mono">{selectedMeta.rec.in || '—'}</dd>
                </div>
                <div>
                  <dt>Check out</dt>
                  <dd className="mono">{selectedMeta.rec.out || '—'}</dd>
                </div>
                <div>
                  <dt>Hours</dt>
                  <dd className="mono">
                    {durationLabel(selectedMeta.rec.in, selectedMeta.rec.out) || '—'}
                  </dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>{selectedMeta.rec.method || '—'}</dd>
                </div>
                <div>
                  <dt>Scheduled days active</dt>
                  <dd>
                    {selectedMeta.activeDays.map((d) => DAY_LONG[d] || d).join(', ') || '—'}
                  </dd>
                </div>
              </dl>
              {selectedMeta.isHeld && (
                <div className="inline-note inline-note--warn">
                  <Icon name="alert" size={16} />
                  This entry is held in your supervisor&apos;s review queue.
                </div>
              )}
              {selectedMeta.rec.in && !selectedMeta.rec.out && (
                <div className="inline-note inline-note--warn">
                  <Icon name="alert" size={16} />
                  No check-out recorded. Ask for a correction so your hours are complete.
                </div>
              )}
            </div>
          ) : selectedMeta.isHoliday ? (
            <div className="stack stack-12">
              <div className="row row-8">
                <span className="badge badge--excused">Holiday</span>
              </div>
              <p className="body">
                <strong>{selectedMeta.holiday?.name || 'Holiday'}</strong>
              </p>
              <div className="inline-note inline-note--info">
                <Icon name="calendar" size={16} />
                {selectedMeta.holiday?.reason ||
                  'No attendance was required on this date due to a scheduled holiday or location closure.'}
              </div>
            </div>
          ) : (
            <div className="stack stack-12">
              <div className="row between">
                <span className={`badge badge--${selectedMeta.isUnaccounted ? 'absent' : 'manual'}`}>
                  {selectedMeta.isUnaccounted ? 'Unaccounted' : 'Scheduled'}
                </span>
                <span className="caption muted">
                  Schedule: {selectedMeta.activeDays.join(', ') || '—'}
                </span>
              </div>
              <p className="body muted">
                {selectedMeta.isUnaccounted
                  ? 'This was a scheduled day under your active timetable, with no check-in or excused leave recorded.'
                  : selectedMeta.isScheduled
                    ? 'No check-in was recorded on this scheduled day.'
                    : 'Nothing was recorded on this day.'}
              </p>
              <div className="inline-note inline-note--info">
                <Icon name="info" size={16} />
                If you attended or need excused leave for this date, send a request to your supervisor.
              </div>
            </div>
          )}
        </Sheet>
      )}
    </PhoneShell>
  )
}
