import { Avatar, Badge, Button, PhoneShell, Stat } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { WINDOW, useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES, dayIndex, minutesOf } from '../data/seed.js'
import { greeting, iso, parseISO, shortDate } from '../lib/format.js'

function hoursBetween(inTime, outTime, nowMin) {
  if (!inTime) return null
  const start = minutesOf(inTime)
  const end = outTime ? minutesOf(outTime) : nowMin
  const mins = Math.max(0, end - start)
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} m`
}

export function Home() {
  const store = useStore()
  const { now, nowMin, today, days, stats, canCheckIn, canCheckOut } = store
  const profile = store.profile

  const inState = today.status === 'in'
  const outState = today.status === 'out'
  const late = today.late

  const todayDay = DAY_NAMES[dayIndex(now)]
  const isScheduledToday = days.includes(todayDay)

  const recent = [...store.records]
    .filter((r) => r.date !== iso(now))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 3)

  const dayNames = days.map((d) => DAY_LONG[d])
  const scheduleLabel = dayNames.length > 0 ? dayNames.join(', ') : 'No days selected'

  return (
    <PhoneShell>
      <div className="app-header">
        <div>
          <div className="body-lg strong ink">
            {greeting(now.getHours())}, {profile.firstName}
          </div>
          <div className="caption muted mono">
            {now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
          </div>
        </div>
        <button onClick={() => navigate('/profile')} aria-label="Profile">
          <Avatar initials={profile.initials} size={32} />
        </button>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div className="status-card">
          <div className="eyebrow">
            Today · {profile.campus}
          </div>

          {today.status === 'none' && !isScheduledToday && (
            <>
              <div className="status-card__headline">Not scheduled today</div>
              <div className="window-line">
                {DAY_LONG[todayDay]} is an off-day · {canCheckIn ? `window open until ${WINDOW.close}` : nowMin < minutesOf(WINDOW.open) ? `opens ${WINDOW.open}` : `closed ${WINDOW.close}`}
              </div>
              <Button
                size="lg"
                block
                variant="secondary"
                className="mt-8"
                disabled={!canCheckIn}
                onClick={() => navigate('/scan')}
              >
                {canCheckIn
                  ? 'Optional check-in'
                  : nowMin < minutesOf(WINDOW.open)
                    ? `Optional check-in opens at ${WINDOW.open}`
                    : `Check-in closed at ${WINDOW.close}`}
              </Button>
              <p className="caption muted center">
                Coming in extra? You can still scan during the check-in window.
              </p>
            </>
          )}

          {today.status === 'none' && isScheduledToday && (
            <>
              <div className="status-card__headline">
                {canCheckIn ? 'Not checked in yet' : nowMin < minutesOf(WINDOW.open) ? 'Check-in opens soon' : 'Check-in is closed'}
              </div>
              <div className="window-line">
                {canCheckIn
                  ? `Window open · closes ${WINDOW.close}`
                  : nowMin < minutesOf(WINDOW.open)
                    ? `Opens at ${WINDOW.open}`
                    : `The window closed at ${WINDOW.close}`}
              </div>
              <Button
                size="lg"
                block
                className="mt-8"
                disabled={!canCheckIn}
                onClick={() => navigate('/scan')}
              >
                Check in
              </Button>
              {canCheckIn && (
                <p className="caption muted center">
                  Late after {WINDOW.lateAfter}
                </p>
              )}
            </>
          )}

          {inState && (
            <>
              <div className="status-line">
                <Icon name="check" size={20} strokeWidth={2.4} />
                Checked in {today.in}
                <Badge status={late ? 'late' : 'present'} />
              </div>
              <div className="window-line">
                Hours so far · {hoursBetween(today.in, null, nowMin)}
              </div>
              <Button
                size="lg"
                block
                className="mt-8"
                variant={canCheckOut ? 'primary' : 'secondary'}
                disabled={!canCheckOut}
                onClick={() => navigate('/scan/out')}
              >
                {canCheckOut ? 'Check out' : `Check-out opens at ${WINDOW.checkout}`}
              </Button>
              {late && <p className="caption muted center">Late after {WINDOW.lateAfter}</p>}
            </>
          )}

          {outState && (
            <>
              <div className="status-line" style={{ color: 'var(--teal-600)' }}>
                <Icon name="checkCircle" size={20} />
                Day complete
                <Badge status={late ? 'late' : 'present'} />
              </div>
              <div className="window-line">
                {today.in} – {today.out} · {hoursBetween(today.in, today.out, nowMin)}
              </div>
              <Button
                size="lg"
                block
                variant="secondary"
                className="mt-8"
                onClick={() => navigate('/history')}
              >
                View history
              </Button>
            </>
          )}
        </div>

        <div className="schedule-strip mt-16">
          <span className="body">
            Your days <span className="strong">{scheduleLabel}</span>
          </span>
          <button className="text-btn" onClick={() => navigate('/schedule')}>
            Change
          </button>
        </div>

        <div className="stat-grid mt-16">
          <Stat label="This week" value={stats.weekDone} sub={`/ ${stats.weekTarget}`} />
          <Stat label="This month" value={stats.monthDone} sub={`/ ${stats.monthTarget}`} />
        </div>

        <div className="mt-24">
          <div className="row between mb-8">
            <span className="eyebrow">Recent</span>
            <button className="text-btn" onClick={() => navigate('/history')}>
              See all
            </button>
          </div>
          <div>
            {recent.map((r) => (
              <div className="list-row" key={r.date}>
                <div className="grow">
                  <div className="body strong">{shortDate(parseISO(r.date))}</div>
                  <div className="caption muted">
                    {r.in ? `${r.in} – ${r.out || '—'}` : 'No check-in'}
                  </div>
                </div>
                <Badge status={r.status} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </PhoneShell>
  )
}
