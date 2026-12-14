import { useState } from 'react'
import { Button } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG, DAY_NAMES } from '../../data/seed.js'

function nextOccurrence(now, dayName) {
  const target = DAY_NAMES.indexOf(dayName)
  const todayIdx = (now.getDay() + 6) % 7
  const diff = (target - todayIdx + 7) % 7
  const d = new Date(now)
  d.setDate(now.getDate() + diff)
  return d
}

export function Days({ mode = 'onboarding' }) {
  const store = useStore()
  const [selected, setSelected] = useState(store.days)
  const [saved, setSaved] = useState(false)

  const toggle = (day) => {
    setSelected((cur) =>
      cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day].sort(
        (a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b),
      ),
    )
    setSaved(false)
  }

  const ready = selected.length >= 2
  const names = selected.map((d) => DAY_LONG[d])

  const summary =
    names.length === 0
      ? 'Pick at least 2 days each week.'
      : names.length === 1
        ? `You'll attend ${names[0]}. Pick one more day.`
        : names.length === 2
          ? `You'll attend ${names[0]} and ${names[1]}.`
          : `You'll attend ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`

  const submit = () => {
    store.saveDays(selected)
    if (mode === 'schedule') {
      store.showToast('Your days are saved')
      navigate('/home')
    } else {
      store.completeOnboarding()
      navigate('/welcome')
    }
  }

  return (
    <div className="phone">
      <div className="phone__body" style={{ paddingBottom: 140 }}>
        {mode === 'onboarding' ? (
          <div className="row between" style={{ marginBottom: 20 }}>
            <span className="eyebrow">Step 2 of 2</span>
            <button className="btn btn--icon" onClick={() => navigate('/verify')} aria-label="Back">
              <Icon name="arrowLeft" size={20} />
            </button>
          </div>
        ) : (
          <div className="row between" style={{ marginBottom: 20 }}>
            <button className="btn btn--icon" onClick={() => navigate('/home')} aria-label="Back">
              <Icon name="arrowLeft" size={20} />
            </button>
            <span className="eyebrow">Your schedule</span>
            <span style={{ width: 40 }} />
          </div>
        )}

        <div className="stack stack-12" style={{ marginBottom: 24 }}>
          <h1 className="display-m">{mode === 'onboarding' ? 'Choose your days' : 'Your days'}</h1>
          <p className="body muted">
            {mode === 'onboarding'
              ? 'Pick at least 2 days each week. You can change this later.'
              : 'Changes take effect next Monday. Your supervisor is notified.'}
          </p>
        </div>

        <div className="stack stack-8">
          {DAY_NAMES.map((day) => {
            const on = selected.includes(day)
            const closed = day === 'Sun'
            const when = nextOccurrence(store.now, day)
            return (
              <button
                key={day}
                type="button"
                className={'check-row' + (on ? ' is-on' : '')}
                onClick={() => !closed && toggle(day)}
                disabled={closed}
                aria-pressed={on}
              >
                <span className="check-box" aria-hidden="true">
                  {on && <Icon name="check" size={16} strokeWidth={2.6} />}
                </span>
                <span className="body strong grow" style={{ fontWeight: 500 }}>
                  {DAY_LONG[day]}
                </span>
                <span className="caption dim mono">
                  {closed ? 'Closed' : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
              </button>
            )
          })}
        </div>

        <div className="card card--flat mt-24" style={{ background: 'var(--paper)' }}>
          <div className="eyebrow mb-8">Summary</div>
          <p className="body">{summary}</p>
        </div>

        {mode === 'schedule' && (
          <div className="stack stack-12 mt-24">
            <div className="eyebrow">Version history</div>
            <div className="list-row">
              <span className="mono-sm muted">1 Dec 2026</span>
              <span className="grow body">Mon, Thu</span>
              <span className="caption muted">Current</span>
            </div>
            <div className="list-row">
              <span className="mono-sm muted">6 Oct 2026</span>
              <span className="grow body">Mon, Wed, Fri</span>
              <span className="caption muted">Superseded</span>
            </div>
          </div>
        )}
      </div>

      <div className="action-bar">
        <div className="stack" style={{ gap: 2, minWidth: 88 }}>
          <span className="caption muted">{selected.length} selected</span>
          <span className="caption dim">Minimum 2</span>
        </div>
        <Button block onClick={submit} disabled={!ready}>
          {mode === 'onboarding' ? 'Continue' : 'Save changes'}
        </Button>
      </div>
    </div>
  )
}
