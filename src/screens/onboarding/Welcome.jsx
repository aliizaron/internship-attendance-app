import { Button } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG, DAY_NAMES } from '../../data/seed.js'
import { t } from '../../lib/i18n.js'

const STEPS = [
  ['Today', 'Check in when you arrive. The code on the screen changes every minute.'],
  ['Each week', 'Attend the days you chose. You can propose changes any time.'],
  ['Each day', 'Check out before you leave so your hours are recorded.'],
]

function nextOccurrence(now, dayName) {
  const target = DAY_NAMES.indexOf(dayName)
  if (target < 0) return now
  const todayIdx = (now.getDay() + 6) % 7
  const diff = (target - todayIdx + 7) % 7
  const d = new Date(now)
  d.setDate(now.getDate() + diff)
  return d
}

function nextScheduledDay(now, days) {
  const list = Array.isArray(days) && days.length > 0 ? days : ['Mon']
  let bestDay = list[0]
  let bestDate = nextOccurrence(now, bestDay)

  for (const dayName of list.slice(1)) {
    const candidate = nextOccurrence(now, dayName)
    if (candidate.getTime() < bestDate.getTime()) {
      bestDay = dayName
      bestDate = candidate
    }
  }

  return { dayName: bestDay, date: bestDate }
}

function formatDayList(names) {
  if (names.length === 0) return 'No days selected'
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function Welcome() {
  const { days, now, systemConfig, windowConfig } = useStore()
  const ordered = [...(days || [])].sort(
    (a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b),
  )
  const { dayName: first, date: firstDate } = nextScheduledDay(now, ordered)
  const names = ordered.map((d) => DAY_LONG[d]).filter(Boolean)
  const summary = formatDayList(names)
  const minDays =
    typeof systemConfig?.minCommittedDays === 'number' && systemConfig.minCommittedDays > 0
      ? systemConfig.minCommittedDays
      : 2

  const open = windowConfig?.open || systemConfig?.checkinOpen || '07:30'
  const close = windowConfig?.close || systemConfig?.checkinClose || '09:30'
  const lateAfter = windowConfig?.lateAfter || systemConfig?.lateAfter || '08:15'
  const checkoutOpen = windowConfig?.checkoutOpen || systemConfig?.checkoutOpen || '16:00'
  const sessionClose = windowConfig?.sessionClose || systemConfig?.sessionClose || '17:00'

  return (
    <div className="phone">
      <div className="phone__body" style={{ paddingBottom: 40 }}>
        <div className="stack stack-20" style={{ paddingTop: 24 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'var(--teal-100)',
              color: 'var(--teal-600)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Icon name="checkCircle" size={28} />
          </div>
          <div className="stack stack-12">
            <h1 className="display-m">{t('onboarding.welcomeTitle')}</h1>
            <p className="body muted">
              {t('onboarding.welcomeFirstCheckIn')}{' '}
              <span className="strong ink">{DAY_LONG[first] || 'Monday'}</span>,{' '}
              {firstDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.
            </p>
          </div>

          <div className="card">
            <div className="eyebrow mb-8">{t('onboarding.yourWeek')}</div>
            <div className="heading">{summary}</div>
            <p className="body muted mt-8">
              {t('onboarding.welcomeMinNote', { min: minDays })}
            </p>
          </div>

          <div className="card card--flat" style={{ background: 'var(--paper)' }}>
            <div className="eyebrow mb-8">
              {t('onboarding.locationWindow') !== 'onboarding.locationWindow'
                ? t('onboarding.locationWindow')
                : 'Project Location window'}
            </div>
            <p className="body mono-sm">
              {t('onboarding.campusWindowDetail', {
                open,
                close,
                lateAfter,
                checkoutOpen,
                sessionClose,
              })}
            </p>
          </div>

          <div className="stack stack-16 mt-8">
            <div className="eyebrow">{t('onboarding.whatHappensNext')}</div>
            {STEPS.map(([title, body], i) => (
              <div key={title} className="row row-12" style={{ alignItems: 'flex-start' }}>
                <span
                  className="mono"
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 999,
                    border: '1px solid var(--line-strong)',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 11,
                    flex: 'none',
                    marginTop: 2,
                  }}
                >
                  {i + 1}
                </span>
                <div>
                  <div className="strong">{title}</div>
                  <div className="body muted">{body}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="stack stack-8 mt-24">
          <Button block size="lg" onClick={() => navigate('/home')}>
            {t('onboarding.goToHome')}
          </Button>
        </div>
      </div>
    </div>
  )
}
