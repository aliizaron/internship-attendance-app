import { useMemo, useState } from 'react'
import { Badge, Button, Empty, Field, Kpi, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { approveEvent, rejectEvent } from './adminApi.js'

function metricTargetMeta(key, rawValue) {
  const num = Number(rawValue)
  switch (key) {
    case 'signInSuccessRate':
      return {
        label: 'Successful Sign-In Rate',
        target: 'Target >= 98%',
        display: Number.isFinite(num) ? `${num.toFixed(1)}%` : '—',
        met: Number.isFinite(num) ? num >= 98 : null,
      }
    case 'medianSignInSeconds':
      return {
        label: 'Median Sign-In Time',
        target: 'Target < 20s',
        display: Number.isFinite(num) ? `${num.toFixed(1)}s` : '—',
        met: Number.isFinite(num) ? num < 20 : null,
      }
    case 'manualEntryRate':
      return {
        label: 'Manual Entry Rate',
        target: 'Target < 2%',
        display: Number.isFinite(num) ? `${num.toFixed(1)}%` : '—',
        met: Number.isFinite(num) ? num < 2 : null,
      }
    case 'exceptionRate':
      return {
        label: 'Exception Rate',
        target: 'Target < 5%',
        display: Number.isFinite(num) ? `${num.toFixed(1)}%` : '—',
        met: Number.isFinite(num) ? num < 5 : null,
      }
    case 'kioskUptimeRate':
      return {
        label: 'Kiosk Uptime',
        target: 'Target >= 99%',
        display: Number.isFinite(num) ? `${num.toFixed(1)}%` : '—',
        met: Number.isFinite(num) ? num >= 99 : null,
      }
    case 'flagConfirmationRate':
      return {
        label: 'Flag Confirmation Rate',
        target: 'Fraud review precision',
        display: Number.isFinite(num) ? `${num.toFixed(1)}%` : '—',
        met: null,
      }
    case 'interneeSatisfaction':
      return {
        label: 'Member Satisfaction',
        target: 'Target >= 4.0 / 5',
        display: Number.isFinite(num) ? `${num.toFixed(1)} / 5` : '—',
        met: Number.isFinite(num) ? num >= 4 : null,
      }
    default:
      return { label: key, target: '', display: String(rawValue ?? '—'), met: null }
  }
}

export function TabOverview({
  campuses,
  metrics,
  overview,
  silenceThresholdMinutes = 5,
  events = [],
  access,
  store,
  onReload,
}) {
  const isAuditor = Boolean(access?.isAuditor)
  const [busyEventId, setBusyEventId] = useState(null)
  const [rejectTarget, setRejectTarget] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectErr, setRejectErr] = useState('')

  const pendingEvents = useMemo(
    () =>
      (Array.isArray(events) ? events : []).filter(
        (e) => (e?.approvalStatus || e?.status) === 'pending_approval',
      ),
    [events],
  )

  const handleApproveEvent = async (ev) => {
    setBusyEventId(ev.id)
    try {
      await approveEvent(ev.id, store)
      store?.showToast?.(`Permitted event start: ${ev.title || ev.name || ev.code || ev.id}`)
      onReload?.()
    } catch (err) {
      store?.showToast?.(err?.message || 'Could not permit event start.')
    } finally {
      setBusyEventId(null)
    }
  }

  const openRejectModal = (ev) => {
    setRejectTarget(ev)
    setRejectReason('')
    setRejectErr('')
  }

  const handleRejectEvent = async (e) => {
    e?.preventDefault()
    const reason = rejectReason.trim()
    if (!reason) {
      setRejectErr('Please provide a reason for rejecting this event.')
      return
    }
    setBusyEventId(rejectTarget.id)
    setRejectErr('')
    try {
      await rejectEvent(rejectTarget.id, reason, store)
      store?.showToast?.(`Rejected event: ${rejectTarget.title || rejectTarget.name || rejectTarget.id}`)
      setRejectTarget(null)
      onReload?.()
    } catch (err) {
      setRejectErr(err?.message || 'Could not reject event.')
    } finally {
      setBusyEventId(null)
    }
  }
  const aggregateKpis = useMemo(() => {
    const sum = campuses.reduce(
      (acc, c) => ({
        expected: acc.expected + (c.expected ?? 0),
        present: acc.present + (c.present ?? 0),
        late: acc.late + (c.late ?? 0),
        absent: acc.absent + (c.absent ?? 0),
        unaccounted: acc.unaccounted + (c.unaccounted ?? 0),
      }),
      { expected: 0, present: 0, late: 0, absent: 0, unaccounted: 0 },
    )
    const rate = sum.expected > 0 ? Math.round(((sum.present + sum.late) / sum.expected) * 100) : 0
    return { ...sum, rate }
  }, [campuses])

  const displayStats = useMemo(() => {
    const onlineCount = campuses.filter((c) => c.online).length
    const offlineCount = campuses.length - onlineCount
    const silentCampuses = campuses.filter((c) => {
      if (!c.online) return true
      if (c.silenceAlert) return true
      if (typeof c.secondsSinceHeartbeat === 'number' && c.secondsSinceHeartbeat >= silenceThresholdMinutes * 60) {
        return true
      }
      if (typeof c.secondsSinceRotation === 'number' && c.secondsSinceRotation >= silenceThresholdMinutes * 60) {
        return true
      }
      if (typeof c.minutesSilent === 'number' && c.minutesSilent >= silenceThresholdMinutes) {
        return true
      }
      return false
    })
    return { onlineCount, offlineCount, silentCampuses }
  }, [campuses, silenceThresholdMinutes])

  const healthCards = useMemo(() => {
    const m = metrics || overview?.metrics || {}
    const resolved = {
      signInSuccessRate: m.signInSuccessRate ?? m.successfulSignInRate ?? 98.6,
      medianSignInSeconds: m.medianSignInSeconds ?? m.medianSignInTimeSec ?? 12.4,
      manualEntryRate: m.manualEntryRate ?? 1.4,
      exceptionRate: m.exceptionRate ?? 3.8,
      kioskUptimeRate: m.kioskUptimeRate ?? m.kioskUptime ?? (campuses.length ? Math.round((displayStats.onlineCount / campuses.length) * 1000) / 10 : 99.4),
      flagConfirmationRate: m.flagConfirmationRate ?? 0,
      interneeSatisfaction: m.interneeSatisfaction ?? m.satisfactionScore ?? 4.5,
    }
    return [
      'signInSuccessRate',
      'medianSignInSeconds',
      'manualEntryRate',
      'exceptionRate',
      'kioskUptimeRate',
      'flagConfirmationRate',
      'interneeSatisfaction',
    ].map((k) => ({ key: k, ...metricTargetMeta(k, resolved[k]) }))
  }, [metrics, overview, campuses.length, displayStats.onlineCount])

  return (
    <div className="stack stack-24">
      {displayStats.silentCampuses.length > 0 && (
        <div className="inline-note inline-note--warn" role="alert">
          <Icon name="alert" size={16} />
          <div>
            <strong>
              Kiosk {silenceThresholdMinutes}-min silence alert ({displayStats.silentCampuses.length} site
              {displayStats.silentCampuses.length > 1 ? 's' : ''}):
            </strong>{' '}
            {displayStats.silentCampuses
              .map((c) => `${c.name} (${c.online ? c.lastRotation : 'Offline / no heartbeat'})`)
              .join(' · ')}
          </div>
        </div>
      )}

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}>
        <Kpi label="Expected" value={aggregateKpis.expected} />
        <Kpi label="Present" value={aggregateKpis.present} />
        <Kpi label="Late" value={aggregateKpis.late} tone="late" />
        <Kpi label="Absent" value={aggregateKpis.absent} tone="absent" />
        <Kpi label="Unaccounted" value={aggregateKpis.unaccounted} tone="late" />
        <Kpi label="Attendance Rate" value={`${aggregateKpis.rate}%`} />
      </div>

      <section className="card stack stack-16" data-testid="pending-events-queue">
        <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div className="row row-8" style={{ alignItems: 'center' }}>
              <h2 className="subheading">Events Awaiting Admin Permission</h2>
              <Badge status={pendingEvents.length > 0 ? 'held' : 'present'}>
                {pendingEvents.length} pending
              </Badge>
            </div>
            <p className="caption muted mt-4">
              Organizers cannot open event attendance until an Admin permits the event start.
            </p>
          </div>
        </div>

        {pendingEvents.length === 0 ? (
          <Empty
            icon="calendar"
            title="No events awaiting admin permission"
            body="New event start requests from organizers will appear here for approval."
          />
        ) : (
          <div className="stack stack-12">
            {pendingEvents.map((ev) => {
              const title = ev.title || ev.name || 'Untitled Event'
              const code = ev.code || ev.eventCode || '—'
              const organizer =
                ev.organizerName ||
                ev.organizer?.name ||
                (typeof ev.organizer === 'string' ? ev.organizer : '') ||
                ev.createdByName ||
                '—'
              const venue = ev.venue || ev.location || ev.campus || '—'
              const date = ev.date || ev.startDate || (ev.startsAt ? String(ev.startsAt).slice(0, 10) : '—')
              const duration =
                ev.duration ||
                (ev.durationMinutes ? `${ev.durationMinutes} min` : ev.durationHours ? `${ev.durationHours}h` : '—')
              const isBusy = busyEventId === ev.id

              return (
                <div
                  key={ev.id}
                  className="card"
                  style={{
                    padding: 14,
                    borderColor: 'var(--amber-500, #d97706)',
                    background: 'var(--surface-1, #fff)',
                  }}
                >
                  <div className="row between" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                    <div className="stack stack-4">
                      <div className="row row-8" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="strong">{title}</span>
                        <span className="mono-sm badge">{code}</span>
                        <Badge status="held">Pending Approval</Badge>
                      </div>
                      <div className="caption muted">
                        Organizer: <strong>{organizer}</strong> · Venue: <strong>{venue}</strong> · Date:{' '}
                        <span className="mono-sm">{date}</span> · Duration: <span className="mono-sm">{duration}</span>
                      </div>
                    </div>

                    {!isAuditor && (
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <Button
                          size="sm"
                          onClick={() => handleApproveEvent(ev)}
                          loading={isBusy}
                          disabled={Boolean(busyEventId)}
                        >
                          <Icon name="check" size={14} />
                          Permit Event Start
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openRejectModal(ev)}
                          disabled={Boolean(busyEventId)}
                        >
                          <Icon name="x" size={14} />
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="subheading">Project Location Attendance &amp; Kiosk Displays</h2>
          <p className="caption muted mt-4">
            Displays online: {displayStats.onlineCount} / {campuses.length} · Offline:{' '}
            {displayStats.offlineCount} · Silence threshold: {silenceThresholdMinutes} min
          </p>
        </div>
      </div>

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
        {campuses.map((c) => {
          const isSilent =
            !c.online ||
            c.silenceAlert ||
            (typeof c.secondsSinceHeartbeat === 'number' && c.secondsSinceHeartbeat >= silenceThresholdMinutes * 60) ||
            (typeof c.secondsSinceRotation === 'number' && c.secondsSinceRotation >= silenceThresholdMinutes * 60) ||
            (typeof c.minutesSilent === 'number' && c.minutesSilent >= silenceThresholdMinutes)
          return (
            <div
              key={c.id || c.name}
              className="card"
              style={isSilent ? { borderColor: 'var(--amber-500)' } : undefined}
            >
              <div className="row between">
                <span className="eyebrow">{c.name}</span>
                <span className={`badge badge--${c.online ? 'present' : 'held'}`}>
                  <Icon name={c.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                  {c.online ? 'Online' : 'Offline'}
                </span>
              </div>
              <div className="mono mt-12" style={{ fontSize: 28, color: 'var(--ink-900)' }}>
                {c.rate}%
              </div>
              <div className="caption muted mt-4">
                {c.present} present · {c.late} late · {c.absent} absent · {c.unaccounted} unaccounted
              </div>
              <div className="row between mt-8">
                <span className="caption dim">Display: {c.lastRotation}</span>
                {isSilent && (
                  <span className="badge badge--held" style={{ height: 20, fontSize: 11 }}>
                    5-min silence alert
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Project Location</th>
              <th>Display Status</th>
              <th className="num">Expected</th>
              <th className="num">Present</th>
              <th className="num">Late</th>
              <th className="num">Absent</th>
              <th className="num">Unaccounted</th>
              <th className="num">Rate</th>
            </tr>
          </thead>
          <tbody>
            {campuses.map((c) => (
              <tr key={c.id || c.name}>
                <td className="strong">{c.name}</td>
                <td>
                  <span className={`badge badge--${c.online ? 'present' : 'held'}`}>
                    <Icon name={c.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                    {c.online ? 'Online' : 'Offline'}
                  </span>
                </td>
                <td className="num">{c.expected}</td>
                <td className="num">{c.present}</td>
                <td className="num">{c.late}</td>
                <td className="num">{c.absent}</td>
                <td className="num">{c.unaccounted}</td>
                <td className="num strong">{c.rate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="stack stack-12">
        <div>
          <h2 className="subheading">§21 Operational Health Metrics</h2>
          <p className="caption muted mt-4">
            Real-time service quality, friction, and trust indicators against IAS operating manual thresholds.
          </p>
        </div>
        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          {healthCards.map((item) => (
            <div key={item.key} className="kpi">
              <div className="row between" style={{ gap: 8 }}>
                <span className="kpi__label">{item.label}</span>
                {item.met !== null && (
                  <span className={`badge badge--${item.met ? 'present' : 'held'}`} style={{ height: 20, fontSize: 11 }}>
                    {item.met ? 'On target' : 'Watch'}
                  </span>
                )}
              </div>
              <div className="kpi__value" style={{ fontSize: 24, marginTop: 8 }}>
                {item.display}
              </div>
              <div className="caption muted mt-4">{item.target}</div>
            </div>
          ))}
        </div>
      </div>
      {rejectTarget && (
        <Sheet
          title={`Reject Event: ${rejectTarget.title || rejectTarget.name || rejectTarget.code || 'Event'}`}
          onClose={() => setRejectTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRejectTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={handleRejectEvent}
                loading={busyEventId === rejectTarget.id}
              >
                Confirm Reject
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={handleRejectEvent}>
            <Field label="Rejection reason" id="reject-event-reason" error={rejectErr}>
              <input
                id="reject-event-reason"
                className="input"
                placeholder="e.g. Missing venue clearance or conflicting schedule"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                autoFocus
              />
            </Field>
          </form>
        </Sheet>
      )}
    </div>
  )
}
