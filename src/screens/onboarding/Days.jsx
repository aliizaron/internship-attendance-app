import { useEffect, useState } from 'react'
import { Button } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { DAY_LONG, DAY_NAMES } from '../../data/seed.js'
import { t } from '../../lib/i18n.js'

function nextOccurrence(now, dayName) {
  const target = DAY_NAMES.indexOf(dayName)
  if (target < 0) return now
  const todayIdx = (now.getDay() + 6) % 7
  const diff = (target - todayIdx + 7) % 7
  const d = new Date(now)
  d.setDate(now.getDate() + diff)
  return d
}

function formatVersionDate(value) {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return parsed.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function formatDayList(names) {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function normalizeVersionStatus(version, idx) {
  const raw = String(version?.status || '').toLowerCase()
  if (raw === 'pending' || raw === 'proposed') {
    return { label: 'Selected · awaiting supervisor approval', tone: 'warn' }
  }
  if (raw === 'overridden' || version?.overridden || version?.source === 'supervisor_override') {
    return { label: 'Overridden', tone: 'info' }
  }
  if (raw === 'active' || raw === 'current' || (!raw && idx === 0)) {
    return { label: 'Active', tone: 'ok' }
  }
  if (raw === 'rejected') {
    return { label: 'Rejected', tone: 'err' }
  }
  return { label: version?.status || 'Superseded', tone: 'muted' }
}

export function Days({ mode = 'onboarding' }) {
  const store = useStore()
  const minDays =
    typeof store.systemConfig?.minCommittedDays === 'number' &&
    store.systemConfig.minCommittedDays > 0
      ? store.systemConfig.minCommittedDays
      : 2

  const activeDays = Array.isArray(store.days) ? store.days : []
  const versions = Array.isArray(store.scheduleVersions) ? store.scheduleVersions : []
  const pendingSchedule =
    store.pendingSchedule ||
    versions.find((v) => {
      const st = String(v?.status || '').toLowerCase()
      return st === 'pending' || st === 'proposed'
    }) ||
    null

  const [selected, setSelected] = useState(
    mode === 'schedule' && Array.isArray(pendingSchedule?.days) && pendingSchedule.days.length > 0
      ? pendingSchedule.days
      : activeDays,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (mode === 'schedule' && Array.isArray(pendingSchedule?.days) && pendingSchedule.days.length > 0) {
      setSelected(pendingSchedule.days)
    } else if (activeDays.length > 0) {
      setSelected(activeDays)
    }
  }, [mode, store.days, store.pendingSchedule])

  const toggle = (day) => {
    setSelected((cur) =>
      cur.includes(day)
        ? cur.filter((d) => d !== day)
        : [...cur, day].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b)),
    )
    setError('')
  }

  const ready = selected.length >= minDays
  const ordered = [...selected].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b))
  const names = ordered.map((d) => DAY_LONG[d])
  const remaining = Math.max(0, minDays - names.length)

  const summary =
    names.length === 0
      ? t('onboarding.summaryEmpty', { min: minDays })
      : remaining > 0
        ? t('onboarding.summaryNeedMore', { days: formatDayList(names), remaining })
        : t('onboarding.summaryReady', { days: formatDayList(names) })

  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      await store.saveDays(ordered, mode === 'onboarding')
      if (mode === 'schedule') {
        store.showToast(t('onboarding.scheduleProposed'))
        navigate('/home')
      } else {
        navigate('/welcome')
      }
    } catch (err) {
      setError(err.message || t('onboarding.scheduleSaveFailed'))
    } finally {
      setBusy(false)
    }
  }

  const pendingDaysText = Array.isArray(pendingSchedule?.days)
    ? pendingSchedule.days.join(', ')
    : ''
  const activeDaysText = activeDays.join(', ')

  return (
    <div className="phone">
      <div className="phone__body" style={{ paddingBottom: 140 }}>
        {mode === 'onboarding' ? (
          <div className="row between" style={{ marginBottom: 20 }}>
            <span className="eyebrow">{t('onboarding.step2Of2')}</span>
            <button
              type="button"
              className="btn btn--icon"
              onClick={() => navigate('/verify')}
              aria-label={t('common.back')}
            >
              <Icon name="arrowLeft" size={20} />
            </button>
          </div>
        ) : (
          <div className="row between" style={{ marginBottom: 20 }}>
            <button
              type="button"
              className="btn btn--icon"
              onClick={() => navigate('/home')}
              aria-label={t('common.back')}
            >
              <Icon name="arrowLeft" size={20} />
            </button>
            <span className="eyebrow">{t('onboarding.yourScheduleEyebrow')}</span>
            <span style={{ width: 40 }} />
          </div>
        )}

        <div className="stack stack-12" style={{ marginBottom: 24 }}>
          <h1 className="display-m">
            {mode === 'onboarding' ? t('onboarding.chooseDaysTitle') : t('onboarding.yourDaysTitle')}
          </h1>
          <p className="body muted">
            {mode === 'onboarding'
              ? t('onboarding.chooseDaysSubtitle', { min: minDays })
              : t('onboarding.yourDaysSubtitle')}
          </p>
        </div>

        {mode === 'schedule' && pendingSchedule && (
          <div className="inline-note inline-note--info mb-16" style={{ alignItems: 'flex-start' }}>
            <Icon name="info" size={16} />
            <div className="stack" style={{ gap: 4 }}>
              <span className="strong">{t('onboarding.pendingBannerTitle')}</span>
              <span className="caption muted">
                Proposed: <span className="strong">{pendingDaysText || '—'}</span>
                {activeDaysText ? ` · Active today: ${activeDaysText}` : ''}
                {pendingSchedule.effectiveFrom
                  ? ` · Effective ${formatVersionDate(pendingSchedule.effectiveFrom)}`
                  : ''}
              </span>
            </div>
          </div>
        )}

        <div className="stack stack-8">
          {DAY_NAMES.map((day) => {
            const on = selected.includes(day)
            const closed = day === 'Sun'
            const when = nextOccurrence(store.now, day)
            const isActiveDay = mode === 'schedule' && activeDays.includes(day)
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
                  {isActiveDay && pendingSchedule ? (
                    <span className="caption dim" style={{ marginLeft: 8, fontWeight: 400 }}>
                      Active
                    </span>
                  ) : null}
                </span>
                <span className="caption dim mono">
                  {closed
                    ? t('common.closed')
                    : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
              </button>
            )
          })}
        </div>

        <div className="card card--flat mt-24" style={{ background: 'var(--paper)' }}>
          <div className="eyebrow mb-8">Summary</div>
          <p className="body">{summary}</p>
        </div>

        {error && (
          <div className="inline-note inline-note--error mt-16">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}

        {mode === 'schedule' && (
          <div className="stack stack-12 mt-24">
            <div className="eyebrow">{t('onboarding.versionHistory')}</div>
            {versions.length === 0 ? (
              <p className="caption muted">{t('onboarding.noVersionHistory')}</p>
            ) : (
              <div>
                {versions.map((v, idx) => {
                  const dateText = formatVersionDate(
                    v.effectiveFrom || v.effectiveDate || v.createdAt || v.date,
                  )
                  const daysText = Array.isArray(v.days) ? v.days.join(', ') : String(v.days || '')
                  const badge = normalizeVersionStatus(v, idx)
                  return (
                    <div className="list-row" key={v.id || `${dateText}-${idx}`}>
                      <span className="mono-sm muted">{dateText}</span>
                      <span className="grow body">{daysText}</span>
                      <span
                        className="caption"
                        style={{
                          color:
                            badge.tone === 'ok'
                              ? 'var(--teal-700, var(--teal-600))'
                              : badge.tone === 'warn'
                                ? 'var(--amber-700, #9a6700)'
                                : badge.tone === 'info'
                                  ? 'var(--ink-700, var(--ink-900))'
                                  : 'var(--text-muted)',
                          fontWeight: badge.tone === 'ok' || badge.tone === 'warn' || badge.tone === 'info' ? 600 : 400,
                        }}
                      >
                        {badge.label}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="action-bar">
        <div className="stack" style={{ gap: 2, minWidth: 88 }}>
          <span className="caption muted">
            {t('common.selectedCount', { count: selected.length })}
          </span>
          <span className="caption dim">{t('common.minimumDays', { min: minDays })}</span>
        </div>
        <Button block onClick={submit} disabled={!ready} loading={busy}>
          {mode === 'onboarding' ? t('common.continue') : t('onboarding.proposeScheduleChange')}
        </Button>
      </div>
    </div>
  )
}
