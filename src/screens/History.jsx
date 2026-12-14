import { useMemo, useState } from 'react'
import { Badge, Button, Empty, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { durationLabel } from '../data/seed.js'
import { daysInMonth, firstWeekdayIndex, iso, monthLabel, parseISO, shortDate } from '../lib/format.js'

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

export function History() {
  const store = useStore()
  const { now, records, days } = store
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(null)

  const view = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const year = view.getFullYear()
  const month = view.getMonth()
  const total = daysInMonth(year, month)
  const lead = firstWeekdayIndex(year, month)

  const byDate = useMemo(() => {
    const map = {}
    records.forEach((r) => (map[r.date] = r))
    return map
  }, [records])

  const monthRecords = records
    .filter((r) => r.date.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`))
    .sort((a, b) => (a.date < b.date ? 1 : -1))

  const counts = monthRecords.reduce(
    (acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }),
    {},
  )

  const canNext = offset < 0
  const cells = []
  for (let i = 0; i < lead; i++) cells.push(null)
  for (let d = 1; d <= total; d++) cells.push(d)

  const todayISO = iso(now)

  const summary = [
    ['present', counts.present],
    ['late', counts.late],
    ['absent', counts.absent],
    ['excused', counts.excused],
  ].filter(([, n]) => n)

  const selectedRecord = selected ? byDate[selected] : null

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
            {summary.map(([status, n]) => (
              <span key={status} className="legend__item">
                <span className={`dot dot--${status}`} />
                {n} {status}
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
            const dateISO = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
            const rec = byDate[dateISO]
            const isFuture = dateISO > todayISO
            return (
              <button
                key={dateISO}
                className={
                  'calendar__cell' +
                  (dateISO === todayISO ? ' is-today' : '') +
                  (isFuture ? ' is-future' : '') +
                  (selected === dateISO ? ' is-selected' : '')
                }
                onClick={() => rec && setSelected(dateISO)}
                aria-label={`${d} ${monthLabel(view)}${rec ? ', ' + rec.status : ''}`}
                disabled={!rec}
              >
                <span>{d}</span>
                {rec && <span className={`dot dot--${rec.status}`} />}
              </button>
            )
          })}
        </div>

        <div className="legend mt-16">
          <span className="legend__item"><span className="dot dot--present" />Present</span>
          <span className="legend__item"><span className="dot dot--late" />Late</span>
          <span className="legend__item"><span className="dot dot--absent" />Absent</span>
          <span className="legend__item"><span className="dot dot--excused" />Excused</span>
        </div>

        <div className="mt-24">
          <div className="eyebrow mb-8">Recorded days</div>
          {monthRecords.length === 0 ? (
            <Empty
              icon="calendar"
              title={`Nothing in ${monthLabel(view).split(' ')[0]}`}
              body="Try another month. Your first check-in will appear here."
            />
          ) : (
            monthRecords.map((r) => (
              <button className="list-row" key={r.date} onClick={() => setSelected(r.date)}>
                <div className="grow">
                  <div className="body strong">{shortDate(parseISO(r.date))}</div>
                  <div className="caption muted mono">
                    {r.in ? `${r.in} – ${r.out || '—'}` : 'No check-in'}
                    <span style={{ fontFamily: 'var(--font-ui)' }}> · {r.campus}</span>
                  </div>
                </div>
                <Badge status={r.status} />
                <Icon name="chevronRight" size={16} style={{ color: 'var(--text-disabled)' }} />
              </button>
            ))
          )}
        </div>
      </div>

      {selected && (
        <Sheet
          title={shortDate(parseISO(selected))}
          onClose={() => setSelected(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setSelected(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setSelected(null)
                  navigate('/requests')
                }}
              >
                Request a correction
              </Button>
            </>
          }
        >
          {selectedRecord ? (
            <div className="stack stack-16">
              <div className="row between">
                <Badge status={selectedRecord.status} />
                <span className="caption muted">{selectedRecord.campus}</span>
              </div>
              <dl className="detail-list">
                <div>
                  <dt>Check in</dt>
                  <dd className="mono">{selectedRecord.in || '—'}</dd>
                </div>
                <div>
                  <dt>Check out</dt>
                  <dd className="mono">{selectedRecord.out || '—'}</dd>
                </div>
                <div>
                  <dt>Hours</dt>
                  <dd className="mono">
                    {durationLabel(selectedRecord.in, selectedRecord.out) || '—'}
                  </dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>{selectedRecord.method || '—'}</dd>
                </div>
              </dl>
              {selectedRecord.in && !selectedRecord.out && (
                <div className="inline-note inline-note--warn">
                  <Icon name="alert" size={16} />
                  No check-out recorded. Ask for a correction so your hours are complete.
                </div>
              )}
            </div>
          ) : (
            <p className="body muted">Nothing was recorded on this day.</p>
          )}
        </Sheet>
      )}
    </PhoneShell>
  )
}
