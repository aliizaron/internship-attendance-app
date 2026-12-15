import { useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, PhoneShell, Sheet, Stat } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { WINDOW, useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES, dayIndex, minutesOf } from '../data/seed.js'
import api from '../lib/api.js'
import { greeting, iso, parseISO, shortDate } from '../lib/format.js'

const OFFLINE_QUEUE_KEY = 'ias-offline-queue-v1'

function hoursBetween(inTime, outTime, nowMin) {
  if (!inTime) return null
  const start = minutesOf(inTime)
  const end = outTime ? minutesOf(outTime) : nowMin
  const mins = Math.max(0, end - start)
  return `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')} m`
}

function computeFallbackInsights(records = []) {
  const valid = records.filter(
    (r) => r.status === 'present' || r.status === 'late' || r.status === 'manual',
  )
  let totalMins = 0
  let onTime = 0
  for (const r of valid) {
    if (r.status === 'present') onTime++
    if (r.in && r.out) {
      totalMins += Math.max(0, minutesOf(r.out) - minutesOf(r.in))
    } else if (r.in) {
      totalMins += 8 * 60
    }
  }
  const sortedDesc = [...records]
    .filter((r) => r.status !== 'holiday' && r.status !== 'excused')
    .sort((a, b) => (a.date < b.date ? 1 : -1))
  let streak = 0
  for (const r of sortedDesc) {
    if (r.status === 'present' || r.status === 'late' || r.status === 'manual') {
      streak++
    } else {
      break
    }
  }
  return {
    streakDays: streak,
    punctualityPct: valid.length > 0 ? Math.round((onTime / valid.length) * 100) : 100,
    totalHoursWorked: Math.round((totalMins / 60) * 10) / 10,
    requiredHours: 240,
  }
}

function formatHoursShort(val) {
  const n = Number(val || 0)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function formatBreakTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds))
  const hrs = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  const mm = String(mins).padStart(2, '0')
  const ss = String(secs).padStart(2, '0')
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`
}

function readLocalOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function matchHoliday(holidays, dateISO, campus) {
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

function computeWeeklyCompliance({ store, now, nowMin, today, days, stats, holidays, campus }) {
  const explicit =
    store.weeklyCompliance || store.compliance?.status || store.compliance || store.stats?.compliance
  if (explicit && typeof explicit === 'string') {
    const norm = explicit.toLowerCase()
    if (norm === 'compliant') return { label: 'Compliant', badge: 'present' }
    if (norm === 'at_risk' || norm === 'at risk') return { label: 'At risk', badge: 'late' }
    if (norm === 'shortfall') return { label: 'Shortfall', badge: 'absent' }
    if (norm === 'excused') return { label: 'Excused', badge: 'excused' }
  }

  const target = Math.max(1, stats.weekTarget || days.length || 2)
  const done = stats.weekDone || 0
  if (done >= target) return { label: 'Compliant', badge: 'present' }

  const monday = new Date(now)
  monday.setDate(now.getDate() - dayIndex(now))
  const mondayISO = iso(monday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  const sundayISO = iso(sunday)
  const todayISO = iso(now)

  const weekRecords = (store.records || []).filter(
    (r) => r.date >= mondayISO && r.date <= sundayISO,
  )
  const excusedCount = weekRecords.filter((r) => r.status === 'excused' || r.status === 'holiday').length
  const absentCount = weekRecords.filter((r) => r.status === 'absent' || r.status === 'unaccounted').length

  if (excusedCount > 0 && absentCount === 0 && done + excusedCount >= target) {
    return { label: 'Excused', badge: 'excused' }
  }

  const win = store.windowConfig || {
    open: WINDOW.open,
    close: WINDOW.close,
    lateAfter: WINDOW.lateAfter,
    checkout: WINDOW.checkoutOpen || WINDOW.checkout || '16:00',
    checkoutOpen: WINDOW.checkoutOpen || WINDOW.checkout || '16:00',
  }

  let remainingPossible = 0
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday)
    dt.setDate(monday.getDate() + i)
    const dISO = iso(dt)
    const dName = DAY_NAMES[dayIndex(dt)]
    if (!days.includes(dName)) continue
    if (matchHoliday(holidays, dISO, campus)) continue
    if (dISO > todayISO) {
      remainingPossible++
    } else if (dISO === todayISO && today.status === 'none' && nowMin <= minutesOf(win.close)) {
      remainingPossible++
    }
  }

  if (done + remainingPossible < target) {
    return { label: 'Shortfall', badge: 'absent' }
  }

  const todayDay = DAY_NAMES[dayIndex(now)]
  const missedToday =
    days.includes(todayDay) &&
    today.status === 'none' &&
    nowMin > minutesOf(win.close) &&
    !matchHoliday(holidays, todayISO, campus)

  if (absentCount > 0 || missedToday || weekRecords.some((r) => r.status === 'held')) {
    return { label: 'At risk', badge: 'late' }
  }

  return { label: 'Compliant', badge: 'present' }
}

export function Home() {
  const store = useStore()
  const { now, nowMin, today, days, stats, canCheckIn, canCheckOut } = store
  const win = store.windowConfig || {
    open: WINDOW.open,
    close: WINDOW.close,
    lateAfter: WINDOW.lateAfter,
    checkout: WINDOW.checkoutOpen || WINDOW.checkout || '16:00',
    checkoutOpen: WINDOW.checkoutOpen || WINDOW.checkout || '16:00',
  }
  const profile = store.profile

  const [syncing, setSyncing] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [readIds, setReadIds] = useState(() => new Set())
  const [localQueue, setLocalQueue] = useState(readLocalOfflineQueue)
  const [ratingBusy, setRatingBusy] = useState(false)
  const [breakBusy, setBreakBusy] = useState(false)
  const [localActiveBreak, setLocalActiveBreak] = useState(null)
  const [localBreakMinutes, setLocalBreakMinutes] = useState(0)
  const [tickNow, setTickNow] = useState(() => Date.now())

  const todayISO = iso(now)
  const satisfactionStorageKey = `ias-satisfaction-${profile.id || 'me'}-${todayISO}`
  const [submittedRating, setSubmittedRating] = useState(() => {
    try {
      const saved = localStorage.getItem(satisfactionStorageKey)
      return saved ? Number(saved) : null
    } catch {
      return null
    }
  })

  useEffect(() => {
    setLocalQueue(readLocalOfflineQueue())
  }, [store.offlineQueue, store.lastScanResult])

  const offlineQueue = Array.isArray(store.offlineQueue)
    ? store.offlineQueue
    : localQueue

  const inState = today.status === 'in'
  const outState = today.status === 'out'
  const late = today.late

  const activeBreak =
    store.breaksToday?.activeBreak || store.activeBreak || today.activeBreak || localActiveBreak
  const breakMinutesToday = Number(
    store.breaksToday?.totalBreakMinutes ??
      today.breakMinutesToday ??
      today.breakMinutes ??
      today.totalBreakMinutes ??
      store.insights?.breakMinutesToday ??
      localBreakMinutes ??
      0,
  )

  useEffect(() => {
    if (!inState || !activeBreak) return
    setTickNow(Date.now())
    const id = setInterval(() => setTickNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [inState, activeBreak])

  const activeBreakSeconds = useMemo(() => {
    if (!activeBreak) return 0
    const rawStart = activeBreak.startedAt || activeBreak.startTime || activeBreak.started_at
    const startMs =
      typeof rawStart === 'number'
        ? rawStart
        : rawStart
          ? Date.parse(rawStart)
          : NaN
    if (!Number.isFinite(startMs)) return 0
    return Math.max(0, Math.floor((tickNow - startMs) / 1000))
  }, [activeBreak, tickNow])

  const insights = useMemo(() => {
    const fallback = computeFallbackInsights(store.records || [])
    const src = store.insights || {}
    const hasBackendInsights =
      src.totalHoursWorked > 0 ||
      src.currentStreak > 0 ||
      src.punctualityPct > 0 ||
      Boolean(src.certificateCode) ||
      (Array.isArray(src.milestones) && src.milestones.length > 0)
    const streakDays = Number(
      hasBackendInsights
        ? (src.currentStreak ?? src.streakDays ?? src.streak ?? 0)
        : (src.streakDays ?? src.streak ?? fallback.streakDays),
    )
    const punctualityPct = Number(
      hasBackendInsights
        ? (src.punctualityPct ?? src.punctualityRate ?? src.punctuality ?? 0)
        : fallback.punctualityPct,
    )
    const totalHoursWorked = Number(
      hasBackendInsights
        ? (src.totalHoursWorked ?? src.hoursWorked ?? src.loggedHours ?? 0)
        : fallback.totalHoursWorked,
    )
    const requiredHours = Math.max(
      1,
      Number(src.requiredHours ?? src.targetHours ?? store.systemConfig?.requiredHours ?? fallback.requiredHours),
    )
    const pct =
      hasBackendInsights && typeof src.progressPct === 'number' && src.progressPct > 0
        ? Math.min(100, Math.max(0, Math.round(src.progressPct)))
        : Math.min(100, Math.max(0, Math.round((totalHoursWorked / requiredHours) * 100)))
    return {
      streakDays: Number.isFinite(streakDays) ? streakDays : 0,
      punctualityPct: Number.isFinite(punctualityPct) ? punctualityPct : 100,
      totalHoursWorked: Number.isFinite(totalHoursWorked) ? totalHoursWorked : 0,
      requiredHours,
      pct,
    }
  }, [store.insights, store.records, store.systemConfig])

  const todayDay = DAY_NAMES[dayIndex(now)]
  const isScheduledToday = days.includes(todayDay)
  const isExtraAttendance = !isScheduledToday && (inState || outState)

  const holidays = store.holidays || []
  const todayHoliday = matchHoliday(holidays, todayISO, profile.campus)
  const sessionCancelled =
    Boolean(todayHoliday) ||
    store.todaySession?.status === 'cancelled' ||
    today.status === 'holiday' ||
    today.status === 'cancelled'

  const recent = [...store.records]
    .filter((r) => r.date !== todayISO)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 3)

  const lastSuccessfulScan = useMemo(() => {
    if (outState && today.out) return `Today · ${today.out} (check-out)`
    if (inState && today.in) return `Today · ${today.in} (check-in)`
    const sorted = [...(store.records || [])]
      .filter((r) => (r.in || r.out) && r.status !== 'absent' && r.status !== 'excused')
      .sort((a, b) => (a.date < b.date ? 1 : -1))
    const latest = sorted[0]
    if (!latest) return 'No successful scans yet'
    const labelDate = latest.date === todayISO ? 'Today' : shortDate(parseISO(latest.date))
    const t = latest.out ? `${latest.out} (out)` : `${latest.in} (in)`
    return `${labelDate} · ${t}`
  }, [outState, inState, today.out, today.in, store.records, todayISO])

  const compliance = useMemo(
    () =>
      computeWeeklyCompliance({
        store,
        now,
        nowMin,
        today,
        days,
        stats,
        holidays,
        campus: profile.campus,
      }),
    [store, now, nowMin, today, days, stats, holidays, profile.campus],
  )

  const notifications = useMemo(() => {
    if (Array.isArray(store.notifications) && store.notifications.length > 0) {
      return store.notifications
    }
    const derived = []
    if (offlineQueue.length > 0) {
      derived.push({
        id: 'notif-offline',
        title: 'Offline scans waiting',
        body: `${offlineQueue.length} scan(s) saved offline — waiting to sync.`,
        time: 'Now',
        unread: true,
      })
    }
    if (todayHoliday) {
      derived.push({
        id: `notif-holiday-${todayISO}`,
        title: todayHoliday.name || 'Holiday notice',
        body: todayHoliday.reason || 'Project Location session cancelled for today.',
        time: 'Today',
        unread: true,
      })
    }
    ;(store.records || [])
      .filter((r) => r.status === 'held')
      .slice(-2)
      .forEach((r) => {
        derived.push({
          id: `notif-held-${r.date}`,
          title: 'Scan held for review',
          body: `Your scan on ${shortDate(parseISO(r.date))} is in your supervisor's queue.`,
          time: r.date,
          unread: true,
        })
      })
    ;(store.requests || [])
      .filter((r) => r.status && r.status !== 'open')
      .slice(0, 3)
      .forEach((r) => {
        derived.push({
          id: `notif-req-${r.id}`,
          title: `${r.type} ${r.status}`,
          body: r.decisionReason || r.note || `${r.detail} (${r.date})`,
          time: r.date,
          read: true,
        })
      })
    return derived
  }, [store.notifications, offlineQueue.length, todayHoliday, todayISO, store.records, store.requests])

  const unreadCount =
    Array.isArray(store.notifications) && store.notifications.length > 0
      ? notifications.filter((n) => !n.read && !n.readAt && !readIds.has(n.id)).length
      : notifications.filter((n) => n.unread && !n.read && !n.readAt && !readIds.has(n.id)).length

  const handleSyncOffline = async () => {
    if (syncing || offlineQueue.length === 0) return
    setSyncing(true)
    try {
      if (typeof store.syncOfflineQueue === 'function') {
        await store.syncOfflineQueue()
      } else {
        const remaining = []
        let synced = 0
        for (const item of offlineQueue) {
          try {
            await store.scanCode(item)
            synced++
          } catch (err) {
            if (err?.status === 0 || err?.code === 'NETWORK_ERROR') {
              remaining.push(item)
            }
          }
        }
        try {
          if (remaining.length > 0) {
            localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining))
          } else {
            localStorage.removeItem(OFFLINE_QUEUE_KEY)
          }
        } catch {
          /* ignore */
        }
        setLocalQueue(remaining)
        store.showToast(
          remaining.length === 0
            ? `Synced ${synced} offline scan(s)`
            : `${remaining.length} scan(s) still waiting for connection`,
        )
      }
    } catch (err) {
      store.showToast(err?.message || 'Unable to sync offline scans right now')
    } finally {
      setSyncing(false)
    }
  }

  const handleRate = async (rating) => {
    if (ratingBusy) return
    setRatingBusy(true)
    try {
      if (typeof store.submitSatisfaction === 'function') {
        await store.submitSatisfaction(rating)
      } else if (api?.request) {
        await api.request('/api/me/satisfaction', {
          method: 'POST',
          body: { rating, date: todayISO },
        }).catch(() => {})
      }
      setSubmittedRating(rating)
      try {
        localStorage.setItem(satisfactionStorageKey, String(rating))
      } catch {
        /* ignore */
      }
      store.showToast('Thanks for your feedback')
    } catch (err) {
      store.showToast(err?.message || 'Could not save rating')
    } finally {
      setRatingBusy(false)
    }
  }

  const handleStartBreak = async (type) => {
    if (breakBusy || !inState) return
    setBreakBusy(true)
    const label = type === 'lunch' ? 'Lunch Break' : 'Short Break'
    const startedAt = new Date().toISOString()
    try {
      if (typeof store.startBreak === 'function') {
        await store.startBreak(label)
        setLocalActiveBreak(null)
        setTickNow(Date.now())
        return
      }
      if (typeof api?.startBreak === 'function') {
        await api.startBreak(label)
        await store.refreshMe?.().catch(() => {})
      } else if (typeof api?.request === 'function') {
        try {
          await api.request('/api/me/breaks/start', { method: 'POST', body: { label } })
          await store.refreshMe?.().catch(() => {})
        } catch (err) {
          if (err?.status && err.status !== 404 && err.status !== 0 && err.code !== 'NETWORK_ERROR') {
            throw err
          }
        }
      }
      setLocalActiveBreak({ type, label, startedAt })
      setTickNow(Date.now())
      store.showToast(type === 'lunch' ? 'Lunch break started' : 'Short break started')
    } catch (err) {
      store.showToast(err?.message || 'Could not start break')
    } finally {
      setBreakBusy(false)
    }
  }

  const handleEndBreak = async () => {
    if (breakBusy || !activeBreak) return
    setBreakBusy(true)
    const elapsedMins = Math.max(1, Math.round(activeBreakSeconds / 60))
    try {
      if (typeof store.endBreak === 'function') {
        await store.endBreak()
        setLocalActiveBreak(null)
        return
      }
      if (typeof api?.endBreak === 'function') {
        await api.endBreak()
        await store.refreshMe?.().catch(() => {})
      } else if (typeof api?.request === 'function') {
        try {
          await api.request('/api/me/breaks/end', { method: 'POST' })
          await store.refreshMe?.().catch(() => {})
        } catch (err) {
          if (err?.status && err.status !== 404 && err.status !== 0 && err.code !== 'NETWORK_ERROR') {
            throw err
          }
        }
      }
      setLocalBreakMinutes((m) => m + elapsedMins)
      setLocalActiveBreak(null)
      store.showToast('Break ended')
    } catch (err) {
      store.showToast(err?.message || 'Could not end break')
    } finally {
      setBreakBusy(false)
    }
  }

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
          <div
            data-testid="home-role-authority-chip"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              marginTop: 6,
              padding: '3px 9px',
              borderRadius: 'var(--radius-full)',
              background: 'var(--teal-100)',
              color: 'var(--teal-600)',
              border: '1px solid rgba(14, 77, 92, 0.18)',
              fontSize: 11,
              fontWeight: 600,
              lineHeight: '15px',
            }}
          >
            <Icon name="lock" size={11} />
            <span>Attendee · Check-in, Logbook &amp; Approved Events</span>
          </div>
        </div>
        <div className="row row-8">
          <button
            type="button"
            className="btn btn--icon"
            style={{ position: 'relative' }}
            onClick={() => setNotifOpen(true)}
            aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 7,
                  right: 7,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: 'var(--amber-500)',
                  border: '1.5px solid var(--paper)',
                }}
              />
            )}
          </button>
          <button onClick={() => navigate('/profile')} aria-label="Profile">
            <Avatar initials={profile.initials} size={32} />
          </button>
        </div>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        {offlineQueue.length > 0 && (
          <div
            className="inline-note inline-note--warn mb-16"
            style={{ alignItems: 'center', justifyContent: 'space-between' }}
          >
            <div className="row row-8" style={{ alignItems: 'center', flex: 1 }}>
              <Icon name="wifiOff" size={16} />
              <span className="strong">
                {offlineQueue.length} scan(s) saved offline — waiting to sync
              </span>
            </div>
            <Button
              variant="secondary"
              style={{ height: 32, padding: '0 12px', fontSize: 12, flex: 'none' }}
              loading={syncing}
              onClick={handleSyncOffline}
            >
              Sync now
            </Button>
          </div>
        )}

        <div className="status-card">
          <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
            <div className="eyebrow">Today · {profile.campus}</div>
            <div className="row row-8">
              {isExtraAttendance && <span className="badge badge--excused">Extra</span>}
              <span className={`badge badge--${compliance.badge}`}>{compliance.label}</span>
            </div>
          </div>

          {sessionCancelled && (
            <div className="inline-note inline-note--info">
              <Icon name="calendar" size={16} />
              <span>
                <strong>{todayHoliday?.name || 'Session cancelled'}:</strong>{' '}
                {todayHoliday?.reason ||
                  store.todaySession?.reason ||
                  'No attendance required today.'}
              </span>
            </div>
          )}

          {today.status === 'none' && !isScheduledToday && (
            <>
              <div className="status-card__headline">
                {sessionCancelled ? 'Project Location closed today' : 'Not scheduled today'}
              </div>
              <div className="window-line">
                {sessionCancelled
                  ? `${DAY_LONG[todayDay]} · Holiday / cancelled`
                  : `${DAY_LONG[todayDay]} is an off-day · ${
                      canCheckIn
                        ? `window open until ${win.close}`
                        : nowMin < minutesOf(win.open)
                          ? `opens ${win.open}`
                          : `closed ${win.close}`
                    }`}
              </div>
              <Button
                size="lg"
                block
                variant="secondary"
                className="mt-8"
                disabled={!canCheckIn || sessionCancelled}
                onClick={() => navigate('/scan')}
              >
                {sessionCancelled
                  ? 'No scan required today'
                  : canCheckIn
                    ? 'Scan to sign in'
                    : nowMin < minutesOf(win.open)
                      ? `Scan to sign in (opens ${win.open})`
                      : `Check-in closed at ${win.close}`}
              </Button>
              {!sessionCancelled && (
                <p className="caption muted center">
                  Coming in extra? Scanning today adds an Extra attendance badge.
                </p>
              )}
            </>
          )}

          {today.status === 'none' && isScheduledToday && (
            <>
              <div className="status-card__headline">
                {sessionCancelled
                  ? 'Project Location closed today'
                  : canCheckIn
                    ? 'Not checked in yet'
                    : nowMin < minutesOf(win.open)
                      ? 'Check-in opens soon'
                      : 'Check-in is closed'}
              </div>
              <div className="window-line">
                {sessionCancelled
                  ? `${DAY_LONG[todayDay]} · Excused holiday / closure`
                  : canCheckIn
                    ? `Window open · closes ${win.close}`
                    : nowMin < minutesOf(win.open)
                      ? `Opens at ${win.open}`
                      : `The window closed at ${win.close}`}
              </div>
              <Button
                size="lg"
                block
                className="mt-8"
                disabled={!canCheckIn || sessionCancelled}
                onClick={() => navigate('/scan')}
              >
                {sessionCancelled ? 'No scan required today' : 'Scan to sign in'}
              </Button>
              {!sessionCancelled && canCheckIn && (
                <p className="caption muted center">Late after {win.lateAfter}</p>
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
                {canCheckOut
                  ? 'Scan to sign out'
                  : `Scan to sign out (opens ${win.checkoutOpen || win.checkout || '16:00'})`}
              </Button>
              {late && <p className="caption muted center">Late after {win.lateAfter}</p>}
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

          <div
            className="caption muted row between"
            style={{
              borderTop: '1px solid var(--line)',
              paddingTop: 10,
              marginTop: 4,
            }}
          >
            <span>Last successful scan</span>
            <span className="mono">{lastSuccessfulScan}</span>
          </div>
        </div>

        <div className="card card--flat mt-16">
          <div className="row between" style={{ gap: 12, marginBottom: 12 }}>
            <div className="row row-8">
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'var(--teal-100)',
                  color: 'var(--teal-600)',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Icon name="zap" size={13} strokeWidth={2.2} />
                Streak {insights.streakDays} {insights.streakDays === 1 ? 'day' : 'days'}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'var(--paper)',
                  border: '1px solid var(--line)',
                  color: 'var(--ink-900)',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Icon name="clock" size={13} strokeWidth={2} />
                Punctuality {insights.punctualityPct}%
              </span>
            </div>
            <span className="caption mono strong" style={{ color: 'var(--teal-600)' }}>
              {insights.pct}%
            </span>
          </div>

          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="caption muted">Activity hours progress</span>
            <span className="caption mono strong ink">
              {formatHoursShort(insights.totalHoursWorked)} / {formatHoursShort(insights.requiredHours)} hrs
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuenow={insights.pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Activity hours progress"
            style={{
              height: 8,
              borderRadius: 999,
              background: 'var(--line)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${insights.pct}%`,
                height: '100%',
                borderRadius: 999,
                background: 'var(--teal-600)',
                transition: 'width 240ms var(--ease-standard)',
              }}
            />
          </div>
          <div
            className="caption mono row between mt-8"
            style={{ fontSize: 11, color: 'var(--text-secondary)' }}
          >
            {[25, 50, 75, 100].map((m, idx) => (
              <span
                key={m}
                style={{
                  color: insights.pct >= m ? 'var(--teal-600)' : 'var(--text-disabled)',
                  fontWeight: insights.pct >= m ? 600 : 400,
                }}
              >
                {idx > 0 ? '· ' : ''}
                {m}%
              </span>
            ))}
          </div>
        </div>

        {inState && (
          <div className="card card--flat mt-16">
            <div className="row between" style={{ gap: 8 }}>
              <div className="row row-8">
                <Icon name="clock" size={16} />
                <span className="label ink">
                  {activeBreak
                    ? activeBreak.label ||
                      (activeBreak.type === 'lunch' ? 'Lunch Break Active' : 'Short Break Active')
                    : 'Break & Lunch'}
                </span>
              </div>
              <span className="caption muted mono">{breakMinutesToday} min today</span>
            </div>

            {activeBreak ? (
              <div className="row between mt-12" style={{ gap: 12 }}>
                <div>
                  <div className="mono strong" style={{ fontSize: 26, lineHeight: '30px', color: 'var(--amber-600)' }}>
                    {formatBreakTimer(activeBreakSeconds)}
                  </div>
                  <div className="caption muted">Break timer running</div>
                </div>
                <Button
                  variant="secondary"
                  loading={breakBusy}
                  onClick={handleEndBreak}
                  style={{ height: 40, padding: '0 16px' }}
                >
                  End Break
                </Button>
              </div>
            ) : (
              <div className="row row-8 mt-12">
                <Button
                  variant="secondary"
                  disabled={breakBusy}
                  onClick={() => handleStartBreak('lunch')}
                  style={{ flex: 1, height: 40, fontSize: 13, padding: '0 10px' }}
                >
                  Start Lunch Break
                </Button>
                <Button
                  variant="secondary"
                  disabled={breakBusy}
                  onClick={() => handleStartBreak('short')}
                  style={{ flex: 1, height: 40, fontSize: 13, padding: '0 10px' }}
                >
                  Start Short Break
                </Button>
              </div>
            )}
          </div>
        )}

        <div className="stat-grid mt-16">
          <button
            type="button"
            className="stat"
            onClick={() => navigate('/logbook')}
            style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div className="row between" style={{ width: '100%' }}>
              <span
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--teal-100)',
                  color: 'var(--teal-600)',
                }}
              >
                <Icon name="file" size={16} />
              </span>
              <Icon name="chevronRight" size={16} className="muted" />
            </div>
            <div className="body strong ink">Daily Activity Logbook</div>
            <div className="caption muted">Tasks &amp; sign-off</div>
          </button>

          <button
            type="button"
            className="stat"
            onClick={() => navigate('/profile')}
            style={{ textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div className="row between" style={{ width: '100%' }}>
              <span
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--amber-100)',
                  color: 'var(--amber-600)',
                }}
              >
                <Icon name="checkCircle" size={16} />
              </span>
              <Icon name="chevronRight" size={16} className="muted" />
            </div>
            <div className="body strong ink">Certificate</div>
            <div className="caption muted">Hours &amp; verify</div>
          </button>
        </div>

        {(inState || outState) && (
          <div className="card card--flat mt-16">
            <div className="row between" style={{ gap: 8 }}>
              <span className="label ink">Rate your sign-in experience</span>
              {submittedRating && (
                <span className="caption muted mono">{submittedRating} / 5 saved</span>
              )}
            </div>
            {submittedRating ? (
              <p className="caption muted mt-8">
                Thanks for your feedback — rated {submittedRating} out of 5 today.
              </p>
            ) : (
              <div className="row row-8 mt-12" role="group" aria-label="Rate your sign-in experience">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={ratingBusy}
                    onClick={() => handleRate(n)}
                    className="btn btn--secondary"
                    style={{ flex: 1, height: 38, padding: 0, fontSize: 14 }}
                    aria-label={`Rate ${n} out of 5`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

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

      {notifOpen && (
        <Sheet
          title="Notifications"
          onClose={() => setNotifOpen(false)}
          footer={
            <>
              {unreadCount > 0 && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setReadIds(new Set(notifications.map((n) => n.id)))
                    store.markAllNotificationsRead?.()
                  }}
                >
                  Mark all read
                </Button>
              )}
              <Button variant="secondary" onClick={() => setNotifOpen(false)}>
                Close
              </Button>
            </>
          }
        >
          {notifications.length === 0 ? (
            <Empty
              icon="inbox"
              title="No notifications"
              body="Updates about your scans, schedule, and supervisor decisions appear here."
            />
          ) : (
            <div className="stack stack-12">
              {notifications.map((n) => {
                const isUnread =
                  !n.read &&
                  !n.readAt &&
                  (n.unread !== false || Array.isArray(store.notifications)) &&
                  !readIds.has(n.id)
                return (
                  <div
                    key={n.id}
                    className="context-block"
                    onClick={() => {
                      if (isUnread) {
                        setReadIds((prev) => new Set([...prev, n.id]))
                        store.markNotificationRead?.(n.id)
                      }
                    }}
                    style={
                      isUnread
                        ? { border: '1px solid var(--amber-500)', background: '#fff', cursor: 'pointer' }
                        : { border: '1px solid var(--line)' }
                    }
                  >
                    <div className="row between">
                      <span className="body strong ink">{n.title}</span>
                      <span className="caption muted mono">{n.time || ''}</span>
                    </div>
                    <p className="caption muted">{n.body || n.message || ''}</p>
                  </div>
                )
              })}
            </div>
          )}
        </Sheet>
      )}
    </PhoneShell>
  )
}
