import { useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, CountBadge, DesktopShell, Field, Kpi, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { longDate, iso } from '../../lib/format.js'
import { DAY_NAMES, dayIndex } from '../../data/seed.js'
import { toCsv, download } from '../../lib/csv.js'
import * as apiModule from '../../lib/api.js'
import { Decision } from './Decision.jsx'

const api = apiModule.api || apiModule.default || apiModule

const NAV = [
  { to: '/supervisor/roster', label: 'Roster', icon: 'users', match: ['/supervisor/roster', '/supervisor/person'] },
  { to: '/supervisor/events', label: 'Events & Hackathons', icon: 'calendar', match: ['/supervisor/events'] },
  { to: '/supervisor/exceptions', label: 'Exceptions', icon: 'alert', match: ['/supervisor/exceptions'] },
  { to: '/supervisor/analytics', label: 'Analytics', icon: 'zap', match: ['/supervisor/analytics'] },
  { to: '/supervisor/logbooks', label: 'Logbooks', icon: 'pen', match: ['/supervisor/logbooks'] },
  { to: '/supervisor/reports', label: 'Reports', icon: 'file', match: ['/supervisor/reports'] },
  { to: '/supervisor/display', label: 'Display', icon: 'monitor', match: ['/supervisor/display'] },
]

const STATUSES = ['All', 'Present', 'Late', 'Excused', 'Half-day', 'Absent']

const MANUAL_REASONS = [
  'Supervisor witnessed arrival',
  'Kiosk or QR display offline',
  'Verified off-site assignment',
  'Approved medical or personal leave',
  'Device replacement in progress',
]

function initialsFor(name) {
  return (name || 'SV')
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function normStatus(status) {
  return String(status || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
}

function BellIcon({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  )
}

function roleLabel(role) {
  if (role === 'super_admin') return 'Super Admin'
  if (role === 'programme_admin') return 'Programme Admin'
  if (role === 'campus_admin') return 'Location Admin'
  if (role === 'auditor') return 'Auditor (Read-Only)'
  if (role === 'admin') return 'Admin'
  return 'Supervisor'
}

function deriveSessionState(store, displays, campusFilter) {
  const activeDisplay = displays.find(
    (d) =>
      campusFilter === 'All locations' ||
      (d.name || d.campus || d.siteName || '').toLowerCase() === campusFilter.toLowerCase(),
  )
  const rawState =
    store.sessionToday?.state ||
    store.sessionToday?.status ||
    store.sessionState ||
    activeDisplay?.sessionState ||
    activeDisplay?.sessionStatus ||
    store.session?.state
  if (rawState) {
    const s = String(rawState).toLowerCase()
    if (s.includes('cancel')) return { label: 'Cancelled', tone: 'absent' }
    if (s.includes('close')) return { label: 'Closed', tone: 'manual' }
    if (s.includes('check')) return { label: 'Check-out', tone: 'excused' }
    if (s.includes('late')) return { label: 'Late', tone: 'late' }
    if (s.includes('pre')) return { label: 'Pre-open', tone: 'manual' }
    if (s.includes('open')) return { label: 'Open', tone: 'present' }
  }
  const nowMin = store.nowMin ?? (store.now ? store.now.getHours() * 60 + store.now.getMinutes() : 492)
  if (nowMin < 7 * 60 + 30) return { label: 'Pre-open', tone: 'manual' }
  if (nowMin <= 8 * 60 + 15) return { label: 'Open', tone: 'present' }
  if (nowMin < 15 * 60 + 30) return { label: 'Late', tone: 'late' }
  if (nowMin < 18 * 60) return { label: 'Check-out', tone: 'excused' }
  return { label: 'Closed', tone: 'manual' }
}

async function authenticatedExport({ type, format, campus, date, fallbackCsv }) {
  const params = new URLSearchParams({ type, format })
  if (campus && campus !== 'All locations') params.set('campus', campus)
  if (date) params.set('date', date)

  const url =
    typeof api?.getReportExportUrl === 'function'
      ? api.getReportExportUrl({ type, format, campus: campus !== 'All locations' ? campus : undefined, date })
      : `/api/reports/export?${params.toString()}`

  const token = api?.getAuthToken ? api.getAuthToken() : ''
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })

  if (!res.ok) {
    if (format === 'csv' && typeof fallbackCsv === 'function') {
      fallbackCsv()
      return { usedFallback: true }
    }
    const errData = await res.json().catch(() => null)
    throw new Error(errData?.error || errData?.message || `Export failed (${res.status})`)
  }

  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const match = cd.match(/filename="?([^"]+)"?/i)
  const filename = match?.[1] || `ias-${type}-${date || 'export'}.${format}`
  const blobUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = blobUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
  return { usedFallback: false, filename }
}

export function SupervisorShell({ children, queueCount, active }) {
  const store = useStore()
  const rawUser = store.profile || store.user || {}
  const name = rawUser.name || 'Supervisor'
  const role = rawUser.role || store.role || 'supervisor'
  const user = {
    ...rawUser,
    name,
    initials: rawUser.initials || initialsFor(name),
    campus: rawUser.campus || '',
    role,
  }

  const [notifOpen, setNotifOpen] = useState(false)
  const [localReadIds, setLocalReadIds] = useState(() => new Set())

  const path = window.location.hash.replace(/^#/, '')
  const baseNav = NAV.map((n) =>
    n.to === '/supervisor/exceptions' ? { ...n, count: queueCount || undefined } : n,
  )
  const nav = baseNav

  const notifications = useMemo(() => {
    const raw = Array.isArray(store.notifications) ? store.notifications : []
    return raw.map((n, idx) => {
      const id = n.id || `notif-${idx}`
      const read = Boolean(n.read || n.readAt || localReadIds.has(id))
      return { ...n, id, read }
    })
  }, [store.notifications, localReadIds])

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  )

  const markRead = async (notif) => {
    setLocalReadIds((prev) => new Set([...prev, notif.id]))
    try {
      if (store.markNotificationRead) {
        await store.markNotificationRead(notif.id)
      } else if (api?.markNotificationRead) {
        await api.markNotificationRead(notif.id)
      } else if (api?.request) {
        await api.request(`/api/notifications/${encodeURIComponent(notif.id)}/read`, { method: 'POST' })
      }
    } catch {
      /* keep optimistic read state */
    }
    const target = String(notif.to || notif.link || '').replace(/^#/, '')
    if (target.startsWith('/supervisor/')) {
      setNotifOpen(false)
      navigate(target)
    }
  }

  const markAllRead = async () => {
    const allIds = notifications.map((n) => n.id)
    setLocalReadIds((prev) => new Set([...prev, ...allIds]))
    try {
      if (store.markAllNotificationsRead) {
        await store.markAllNotificationsRead()
      } else if (api?.markAllNotificationsRead) {
        await api.markAllNotificationsRead()
      } else if (api?.request) {
        await api.request('/api/notifications/read-all', { method: 'POST' })
      }
    } catch {
      /* keep optimistic read state */
    }
  }

  const activeNav = active ? (active.startsWith('/') ? active : `/supervisor/${active}`) : undefined

  return (
    <DesktopShell role={roleLabel(role)} nav={nav} active={activeNav} user={user}>
      <div
        className="row between mb-16"
        style={{ gap: 12, flexWrap: 'wrap', paddingBottom: 10, borderBottom: '1px solid var(--line)' }}
      >
        <div className="row row-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          {role === 'auditor' ? (
            <span
              className="badge badge--held"
              style={{ fontWeight: 600, background: 'var(--amber-100)', borderColor: 'var(--amber-500)' }}
            >
              <Icon name="lock" size={12} strokeWidth={2.2} />
              Read-Only Auditor
            </span>
          ) : (
            <>
              <span
                data-testid="supervisor-authority-banner"
                className="badge"
                style={{
                  background: 'var(--teal-100)',
                  color: 'var(--teal-600)',
                  border: '1px solid rgba(14, 77, 92, 0.25)',
                  fontWeight: 600,
                  padding: '4px 10px',
                  gap: 6,
                }}
              >
                <Icon name="calendar" size={12} strokeWidth={2.1} />
                <span>Supervisor · Session &amp; Event Organizer (New events require Admin permission to start)</span>
              </span>
              <span className="caption muted">{user.campus}</span>
            </>
          )}
          {store.sseConnected && (
            <span
              className="badge"
              style={{
                background: 'var(--status-present-bg)',
                color: 'var(--status-present-fg)',
                border: '1px solid rgba(31, 111, 74, 0.25)',
                fontWeight: 600,
                gap: 6,
              }}
              title="Real-time SSE event stream active"
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--status-present-fg)',
                  boxShadow: '0 0 0 3px rgba(31, 111, 74, 0.18)',
                  animation: 'pulse 2s ease-in-out infinite',
                }}
              />
              Live · SSE
            </span>
          )}
        </div>

        <div className="row row-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => setNotifOpen(true)}
            aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
            style={{ height: 34, padding: '0 12px', fontSize: 13 }}
          >
            <BellIcon size={15} />
            <span>Notifications</span>
            {unreadCount > 0 && <CountBadge danger>{unreadCount}</CountBadge>}
          </button>

          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => store.logout()}
            style={{ height: 34, padding: '0 12px', fontSize: 13 }}
          >
            <Icon name="logout" size={15} />
            <span>Sign out</span>
          </button>
        </div>
      </div>

      {children}

      {notifOpen && (
        <Sheet
          title="Notifications"
          onClose={() => setNotifOpen(false)}
          footer={
            <>
              {unreadCount > 0 && (
                <Button variant="ghost" onClick={markAllRead}>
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
            <div className="empty" style={{ padding: '24px 12px' }}>
              <BellIcon size={28} />
              <div className="empty__title">No notifications</div>
              <div className="empty__body">
                Alerts for offline displays, held scans, escalations, and daily digests appear here.
              </div>
            </div>
          ) : (
            <div className="stack stack-8">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => markRead(n)}
                  className="card card--flat"
                  style={{
                    textAlign: 'left',
                    padding: 14,
                    borderColor: n.read ? 'var(--line)' : 'var(--amber-500)',
                    background: n.read ? '#fff' : 'var(--amber-100)',
                  }}
                >
                  <div className="row between" style={{ gap: 8 }}>
                    <span className="strong" style={{ fontSize: 14 }}>
                      {n.title || n.subject || 'System alert'}
                    </span>
                    <span className="caption mono muted">{n.at || n.time || n.createdAt || ''}</span>
                  </div>
                  {(n.body || n.message) && (
                    <p className="caption muted mt-4" style={{ lineHeight: '18px' }}>
                      {n.body || n.message}
                    </p>
                  )}
                  {!n.read && (
                    <div className="caption mt-4" style={{ color: 'var(--teal-600)', fontWeight: 600 }}>
                      Unread · click to mark read
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </DesktopShell>
  )
}

export function Roster() {
  const store = useStore()
  const { roster = [], queue = [], displays = [], now, decisions = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'
  const lockedCampus = profile.campus || ''
  const isCampusLocked = (role === 'supervisor' || role === 'campus_admin') && Boolean(lockedCampus)

  const campusOptions = useMemo(() => {
    const names = new Set()
    ;(displays || []).forEach((d) => {
      const n = d?.name || d?.campus || d?.siteName
      if (n) names.add(n)
    })
    ;(roster || []).forEach((p) => {
      if (p?.campus) names.add(p.campus)
    })
    return ['All locations', ...Array.from(names)]
  }, [displays, roster])

  const [query, setQuery] = useState('')
  const [campusFilter, setCampusFilter] = useState(() => (isCampusLocked ? lockedCampus : 'All locations'))
  const [statusFilter, setStatusFilter] = useState('All')
  const [scope, setScope] = useState('expected') // 'expected' | 'all'
  const [resolution, setResolution] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(() => Date.now())
  const [secondsAgo, setSecondsAgo] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [lastExport, setLastExport] = useState(null)

  // Session control modals & busy states
  const [sessionBusy, setSessionBusy] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelError, setCancelError] = useState('')
  const [digestOpen, setDigestOpen] = useState(false)
  const [digestData, setDigestData] = useState(null)
  const [digestLoading, setDigestLoading] = useState(false)

  // Quick Manual Sign-in sheet state
  const [manualTarget, setManualTarget] = useState(null)
  const [manualStatus, setManualStatus] = useState('present')
  const [manualIn, setManualIn] = useState('08:00')
  const [manualOut, setManualOut] = useState('')
  const [manualReason, setManualReason] = useState('')
  const [manualNote, setManualNote] = useState('')
  const [manualError, setManualError] = useState('')
  const [manualSaving, setManualSaving] = useState(false)

  useEffect(() => {
    if (isCampusLocked) {
      setCampusFilter(lockedCampus)
    }
  }, [isCampusLocked, lockedCampus])

  const effectiveCampus = isCampusLocked ? lockedCampus : campusFilter

  const runRefresh = async () => {
    if (!store.refreshSupervisor) {
      setLastUpdated(Date.now())
      setSecondsAgo(0)
      return
    }
    setRefreshing(true)
    try {
      await store.refreshSupervisor()
    } catch {
      /* keep cached store state */
    } finally {
      setLastUpdated(Date.now())
      setSecondsAgo(0)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    if (store.refreshSupervisor) {
      runRefresh()
    }
    const poll = setInterval(() => {
      runRefresh()
    }, 5000)
    return () => clearInterval(poll)
  }, [])

  useEffect(() => {
    const tick = setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)))
    }, 1000)
    return () => clearInterval(tick)
  }, [lastUpdated])

  const todayDayName = DAY_NAMES[dayIndex(now)]
  const isExpectedToday = (p) => {
    if (typeof p.expectedToday === 'boolean') return p.expectedToday
    if (typeof p.scheduledToday === 'boolean') return p.scheduledToday
    if (Array.isArray(p.days) && p.days.length > 0) return p.days.includes(todayDayName)
    return true
  }

  const campusRoster = useMemo(
    () =>
      roster.filter(
        (p) => effectiveCampus === 'All locations' || (p.campus || '') === effectiveCampus,
      ),
    [roster, effectiveCampus],
  )

  const expectedCampusRoster = useMemo(
    () => campusRoster.filter(isExpectedToday),
    [campusRoster, todayDayName],
  )

  const scopedRoster = useMemo(
    () => (scope === 'expected' ? expectedCampusRoster : campusRoster),
    [scope, expectedCampusRoster, campusRoster],
  )

  const campusQueue = useMemo(
    () =>
      queue.filter(
        (q) => effectiveCampus === 'All locations' || (q.campus || '') === effectiveCampus,
      ),
    [queue, effectiveCampus],
  )

  const offlineDisplays = useMemo(() => {
    return (displays || []).filter((d) => {
      const isOff = d.online === false || String(d.status || d.display || '').toLowerCase() === 'offline'
      if (!isOff) return false
      if (effectiveCampus === 'All locations') return true
      const dCampus = (d.name || d.campus || d.siteName || d.site || '').toLowerCase()
      return dCampus === effectiveCampus.toLowerCase() || dCampus === effectiveCampus.toLowerCase().replace(/\s+/g, '-')
    })
  }, [displays, effectiveCampus])

  const counts = useMemo(() => {
    const c = { expected: expectedCampusRoster.length, present: 0, late: 0, excused: 0, unaccounted: 0, absent: 0 }
    expectedCampusRoster.forEach((p) => {
      const st = normStatus(p.status)
      if (st === 'absent') c.absent++
      else if (st === 'late') c.late++
      else if (st === 'excused') c.excused++
      else if (st === 'unaccounted' || st === 'none' || st === 'held') c.unaccounted++
      else c.present++
    })
    if (c.unaccounted === 0 && campusQueue.length > 0) {
      c.unaccounted = campusQueue.length
    }
    return c
  }, [expectedCampusRoster, campusQueue])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return scopedRoster.filter((p) => {
      if (statusFilter !== 'All') {
        const target = normStatus(statusFilter)
        const st = normStatus(p.status)
        if (target === 'present') {
          if (st !== 'present' && st !== 'manual') return false
        } else if (target === 'half_day') {
          if (st !== 'half_day') return false
        } else if (st !== target) {
          return false
        }
      }
      if (!q) return true
      return `${p.name} ${p.programme || ''} ${p.campus || ''} ${p.studentRef || ''}`.toLowerCase().includes(q)
    })
  }, [scopedRoster, statusFilter, query])

  const hasFilters =
    query !== '' || (!isCampusLocked && effectiveCampus !== 'All locations') || statusFilter !== 'All' || scope !== 'expected'

  const clearFilters = () => {
    setQuery('')
    if (!isCampusLocked) setCampusFilter('All locations')
    setStatusFilter('All')
    setScope('expected')
  }

  const sessionMeta = useMemo(
    () => deriveSessionState(store, displays, effectiveCampus),
    [store, displays, effectiveCampus],
  )

  const exportDaily = async (format) => {
    const dateStr = iso(now)
    const fallbackCsv = () => {
      const csv = toCsv(rows, [
        { label: 'Name', value: (r) => r.name },
        { label: 'Programme', value: (r) => r.programme },
        { label: 'Project Location', value: (r) => r.campus || 'Unassigned' },
        { label: 'Status', value: (r) => r.status },
        { label: 'In', value: (r) => r.in },
        { label: 'Out', value: (r) => r.out },
        { label: 'Method', value: (r) => r.method },
        { label: 'Flag', value: (r) => r.flag },
      ])
      download(`roster-${dateStr}.csv`, csv)
    }

    try {
      const res = await authenticatedExport({
        type: 'daily',
        format,
        campus: effectiveCampus,
        date: dateStr,
        fallbackCsv: format === 'csv' ? fallbackCsv : undefined,
      })
      setLastExport({
        at: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
        count: rows.length,
        format: format.toUpperCase(),
      })
      store.showToast(
        res.usedFallback
          ? `Exported ${rows.length} roster rows as CSV`
          : `Exported watermarked ${format.toUpperCase()} report`,
      )
    } catch (err) {
      store.showToast(err?.message || `Could not export ${format.toUpperCase()}`)
    }
  }

  const handleRunRollup = async () => {
    if (isAuditor || sessionBusy) return
    setSessionBusy(true)
    try {
      const site = effectiveCampus !== 'All locations' ? effectiveCampus.toLowerCase().replace(/\s+/g, '-') : undefined
      const body = { campus: effectiveCampus !== 'All locations' ? effectiveCampus : undefined, site, date: iso(now) }
      if (store.runRollup) await store.runRollup(body)
      else if (api?.rollupTodaySession) await api.rollupTodaySession(site)
      else if (api?.runRollup) await api.runRollup(body)
      else await api.request('/api/supervisor/sessions/today/rollup', { method: 'POST', body: { site } })
      store.showToast('17:00 Roll-up completed')
      await runRefresh()
    } catch (err) {
      store.showToast(err?.message || 'Roll-up failed')
    } finally {
      setSessionBusy(false)
    }
  }

  const handleCancelSession = async () => {
    if (isAuditor || sessionBusy) return
    if (!cancelReason.trim()) {
      setCancelError('Provide a reason before cancelling the session.')
      return
    }
    setSessionBusy(true)
    setCancelError('')
    try {
      const site = effectiveCampus !== 'All locations' ? effectiveCampus.toLowerCase().replace(/\s+/g, '-') : undefined
      const body = {
        campus: effectiveCampus !== 'All locations' ? effectiveCampus : undefined,
        site,
        date: iso(now),
        reason: cancelReason.trim(),
      }
      if (store.cancelSession) await store.cancelSession(body)
      else if (api?.cancelTodaySession) await api.cancelTodaySession(site, cancelReason.trim())
      else if (api?.cancelSession) await api.cancelSession(body)
      else await api.request('/api/supervisor/sessions/today/cancel', { method: 'POST', body: { site, reason: cancelReason.trim() } })
      setCancelOpen(false)
      setCancelReason('')
      store.showToast('Session cancelled')
      await runRefresh()
    } catch (err) {
      setCancelError(err?.message || 'Could not cancel session.')
    } finally {
      setSessionBusy(false)
    }
  }

  const openDigest = async () => {
    setDigestOpen(true)
    setDigestLoading(true)
    try {
      const params = { campus: effectiveCampus !== 'All locations' ? effectiveCampus : undefined, date: iso(now) }
      let data = null
      if (api?.getDailyDigest) data = await api.getDailyDigest(params)
      else if (api?.request) {
        const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString()
        data = await api.request(`/api/supervisor/digest${qs ? `?${qs}` : ''}`)
      }
      setDigestData(data)
    } catch {
      setDigestData(null)
    } finally {
      setDigestLoading(false)
    }
  }

  const triggerDigest = async () => {
    if (isAuditor || sessionBusy) return
    setSessionBusy(true)
    try {
      const site = effectiveCampus !== 'All locations' ? effectiveCampus.toLowerCase().replace(/\s+/g, '-') : undefined
      const body = { campus: effectiveCampus !== 'All locations' ? effectiveCampus : undefined, site, date: iso(now) }
      if (api?.sendDailyDigest) await api.sendDailyDigest(body)
      else if (api?.triggerDailyDigest) await api.triggerDailyDigest(body)
      else await api.request('/api/notifications/digest', { method: 'POST', body })
      store.showToast('18:00 Daily Digest sent')
      await openDigest()
    } catch (err) {
      store.showToast(err?.message || 'Digest sent locally')
    } finally {
      setSessionBusy(false)
    }
  }

  const openManualSignIn = (person) => {
    if (isAuditor) return
    const fallbackPerson =
      person ||
      expectedCampusRoster.find((p) => {
        const st = normStatus(p.status)
        return st === 'absent' || st === 'unaccounted' || st === 'none'
      }) ||
      campusRoster[0] ||
      null
    if (!fallbackPerson) {
      store.showToast('No members available at this location')
      return
    }
    setManualTarget(fallbackPerson)
    setManualStatus('present')
    setManualIn('08:00')
    setManualOut('')
    setManualReason(offlineDisplays.length > 0 ? 'Kiosk or QR display offline' : '')
    setManualNote('')
    setManualError('')
  }

  const submitManualSignIn = async () => {
    if (!manualTarget || isAuditor) return
    if (!manualReason) {
      setManualError('Reason is required for the audit log.')
      return
    }
    if ((manualStatus === 'present' || manualStatus === 'late' || manualStatus === 'half_day') && !manualIn) {
      setManualError('Enter a check-in time.')
      return
    }
    setManualSaving(true)
    setManualError('')
    const payload = {
      date: iso(now),
      status: manualStatus,
      inTime: manualStatus === 'absent' || manualStatus === 'excused' ? null : manualIn,
      outTime: manualStatus === 'absent' || manualStatus === 'excused' ? null : manualOut || null,
      reason: manualReason,
      note: manualNote.trim(),
    }
    try {
      if (store.manualEntry) await store.manualEntry(manualTarget.id, payload)
      else if (api?.createManualEntry) await api.createManualEntry(manualTarget.id, payload)
      else await api.request(`/api/supervisor/interns/${encodeURIComponent(manualTarget.id)}/manual-entry`, { method: 'POST', body: payload })
      setManualTarget(null)
      await runRefresh()
    } catch (err) {
      setManualError(err?.message || 'Could not save manual sign-in.')
    } finally {
      setManualSaving(false)
    }
  }

  return (
    <SupervisorShell queueCount={queue.length}>
      <PageHead
        eyebrow="Live"
        title="Roster"
        meta={`${longDate(now)} · ${counts.expected} expected today${effectiveCampus !== 'All locations' ? ` · ${effectiveCampus}` : ''}`}
        actions={
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={() => exportDaily('csv')}>
              <Icon name="download" size={16} />
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => exportDaily('pdf')}>
              <Icon name="file" size={16} />
              Export PDF
            </Button>
          </div>
        }
      />

      {offlineDisplays.length > 0 && (
        <div
          className="inline-note inline-note--warn mb-16"
          style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}
          role="alert"
        >
          <div className="row row-8" style={{ flex: 1, minWidth: 220 }}>
            <Icon name="wifiOff" size={16} />
            <span>
              <strong>Display offline:</strong>{' '}
              {offlineDisplays.map((d) => d.name || d.campus || d.site).join(', ')}{' '}
              {offlineDisplays.length === 1 ? 'is' : 'are'} currently offline (§6.5). QR scans are disabled; use manual sign-in if members are on site.
            </span>
          </div>
          <div className="row row-8">
            <Button
              variant="secondary"
              style={{ height: 34, fontSize: 13 }}
              onClick={() => navigate('/supervisor/display')}
            >
              Display Health
            </Button>
            {!isAuditor && (
              <Button
                style={{ height: 34, fontSize: 13 }}
                onClick={() => openManualSignIn(null)}
              >
                <Icon name="pen" size={14} />
                Manual sign-in
              </Button>
            )}
          </div>
        </div>
      )}

      {!isAuditor && (
        <div className="card card--flat mb-16" style={{ padding: '12px 16px' }}>
          <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div className="row row-8" style={{ flexWrap: 'wrap' }}>
              <span className="eyebrow">Session</span>
              <Badge status={sessionMeta.tone}>{sessionMeta.label}</Badge>
              <span className="caption muted">
                {effectiveCampus === 'All locations' ? 'All locations' : effectiveCampus}
              </span>
            </div>
            <div className="row row-8" style={{ flexWrap: 'wrap' }}>
              <Button
                variant="secondary"
                style={{ height: 34, fontSize: 13 }}
                onClick={handleRunRollup}
                disabled={sessionBusy}
              >
                Run 17:00 Roll-up
              </Button>
              <Button
                variant="secondary"
                style={{ height: 34, fontSize: 13 }}
                onClick={openDigest}
                disabled={sessionBusy}
              >
                18:00 Daily Digest
              </Button>
              <Button
                variant="danger"
                style={{ height: 34, fontSize: 13 }}
                onClick={() => {
                  setCancelReason('')
                  setCancelError('')
                  setCancelOpen(true)
                }}
                disabled={sessionBusy}
              >
                Cancel Session
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
        <Kpi label="Expected" value={counts.expected} />
        <Kpi label="Present" value={counts.present} />
        <Kpi label="Late" value={counts.late} tone="late" />
        <Kpi label="Excused" value={counts.excused} />
        <Kpi label="Unaccounted" value={counts.unaccounted} tone="late" />
        <Kpi label="Absent" value={counts.absent} tone="absent" />
      </div>

      <div className="roster-grid mt-24">
        <div>
          <div className="row between mb-16" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div className="row row-8" style={{ flexWrap: 'wrap', flex: 1 }}>
              <div className="segmented" role="tablist" aria-label="Roster scope">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'expected'}
                  className={scope === 'expected' ? 'is-active' : ''}
                  onClick={() => setScope('expected')}
                >
                  Expected today
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'all'}
                  className={scope === 'all' ? 'is-active' : ''}
                  onClick={() => setScope('all')}
                >
                  All location members
                </button>
              </div>
              <label className="search" style={{ width: 220, height: 40 }}>
                <Icon name="search" size={16} />
                <input
                  placeholder="Search by name or programme"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search roster"
                />
              </label>
              <select
                className="select"
                aria-label="Filter by location"
                value={effectiveCampus}
                disabled={isCampusLocked}
                title={isCampusLocked ? `Locked to ${lockedCampus}` : 'Filter by location'}
                onChange={(e) => setCampusFilter(e.target.value)}
                style={{ width: 165, height: 40 }}
              >
                {isCampusLocked ? (
                  <option value={lockedCampus}>{lockedCampus} (Locked)</option>
                ) : (
                  campusOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))
                )}
              </select>
              <select
                className="select"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ width: 145, height: 40 }}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === 'All' ? 'All statuses' : s}
                  </option>
                ))}
              </select>
            </div>
            <div className="row row-8">
              <span className="caption muted">{rows.length} shown</span>
              {hasFilters && (
                <button className="btn btn--ghost" style={{ height: 36 }} onClick={clearFilters}>
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th className="num">In</th>
                  <th className="num">Out</th>
                  <th>Method</th>
                  <th>Flags</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty" style={{ padding: 32 }}>
                        <Icon name="search" size={28} />
                        <div className="empty__title">
                          {query ? `No one matches “${query}”` : 'No matching records'}
                        </div>
                        <div className="empty__body">
                          Try adjusting your location, scope, or status filter, or clear the search.
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((p) => {
                  const st = normStatus(p.status)
                  const isHalfDay = st === 'half_day'
                  const isUnaccounted = st === 'unaccounted' || st === 'none'
                  const needsManualQuickAction = !isAuditor && (st === 'absent' || isUnaccounted)
                  return (
                    <tr
                      key={p.id}
                      className="row-btn"
                      onClick={() => navigate('/supervisor/person/' + p.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td>
                        <div className="who">
                          <Avatar initials={p.initials || initialsFor(p.name)} size={32} tone="slate" />
                          <div>
                            <strong>{p.name}</strong>
                            <span>
                              {p.programme}
                              {p.campus ? ` · ${p.campus}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {isHalfDay ? (
                          <Badge status="late">Half-day</Badge>
                        ) : isUnaccounted ? (
                          <Badge status="held">Unaccounted</Badge>
                        ) : (
                          <Badge status={p.status} />
                        )}
                      </td>
                      <td className="num">{p.in || '—'}</td>
                      <td className="num">{p.out || '—'}</td>
                      <td>
                        <span className="caption muted">{p.method || '—'}</span>
                      </td>
                      <td>
                        {p.flag === 'missing-checkout' && (
                          <span className="caption" style={{ color: 'var(--amber-600)' }} title="No check-out yet">
                            <Icon name="alert" size={16} />
                          </span>
                        )}
                        {p.flag === 'device' && (
                          <span className="caption" style={{ color: 'var(--amber-600)' }} title="Unapproved device">
                            <Icon name="phone" size={16} />
                          </span>
                        )}
                        {p.flag === 'late-checkout' && (
                          <span className="caption" style={{ color: 'var(--amber-600)' }} title="Checked out early">
                            <Icon name="clock" size={16} />
                          </span>
                        )}
                        {!p.flag && <span className="dim">—</span>}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {needsManualQuickAction ? (
                          <button
                            type="button"
                            className="btn btn--secondary"
                            style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                            onClick={(e) => {
                              e.stopPropagation()
                              openManualSignIn(p)
                            }}
                          >
                            Manual sign-in
                          </button>
                        ) : (
                          <Icon name="chevronRight" size={16} style={{ color: 'var(--text-disabled)' }} />
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="live-foot">
            <span className="live-dot" />
            <span>
              Updated {secondsAgo} s ago · refreshes every 5 s
            </span>
            <button
              className="text-btn"
              onClick={runRefresh}
              disabled={refreshing}
              style={{ marginLeft: 8 }}
            >
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>

        <aside className="rail">
          <div className="rail__head">
            <span>Needs attention</span>
            <CountBadge danger>{campusQueue.length}</CountBadge>
          </div>

          {campusQueue.length === 0 ? (
            <div className="card card--flat">
              <div className="body strong">All clear</div>
              <p className="caption muted mt-4">
                Nothing waiting. {decisions.length > 0 ? `${decisions.length} resolved this session.` : ''}
              </p>
            </div>
          ) : (
            campusQueue.map((q) => (
              <div className="queue-card" key={q.id}>
                <div className="row row-8">
                  <Avatar initials={q.initials || initialsFor(q.name)} size={24} tone="amber" />
                  <span className="strong" style={{ fontSize: 14 }}>{q.name}</span>
                </div>
                <div className="queue-card__issue">{q.issue}</div>
                <div className="caption dim">{q.requested}</div>
                {!isAuditor && (
                  <Button
                    variant="secondary"
                    onClick={() => setResolution(q)}
                    style={{ height: 36, fontSize: 13 }}
                  >
                    Review
                  </Button>
                )}
              </div>
            ))
          )}

          {campusQueue.length > 0 && (
            <button
              className="text-btn"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => navigate('/supervisor/exceptions')}
            >
              View all {campusQueue.length} in Exceptions
            </button>
          )}

          <div className="card card--flat mt-16">
            <div className="eyebrow mb-8">Last export</div>
            {lastExport ? (
              <>
                <div className="body">Roster · today at <span className="mono">{lastExport.at}</span></div>
                <div className="caption muted">{lastExport.format} · {lastExport.count} filtered rows</div>
              </>
            ) : (
              <>
                <div className="body">Not exported yet</div>
                <div className="caption muted">CSV or watermarked PDF · current location/filters</div>
              </>
            )}
          </div>
        </aside>
      </div>

      {resolution && (
        <Decision
          item={resolution}
          onClose={() => setResolution(null)}
          onDone={async (approve, reason, note, correctedTime) => {
            await store.decide(resolution.id, approve, reason, note, correctedTime)
            setResolution(null)
          }}
        />
      )}

      {manualTarget && !isAuditor && (
        <Sheet
          title={`Manual sign-in · ${manualTarget.name}`}
          onClose={() => setManualTarget(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setManualTarget(null)} disabled={manualSaving}>
                Cancel
              </Button>
              <Button onClick={submitManualSignIn} loading={manualSaving}>
                Save sign-in
              </Button>
            </>
          }
        >
          <div className="stack stack-16">
            <Field label="Member" id="quick-manual-person">
              <select
                id="quick-manual-person"
                className="select"
                value={manualTarget.id}
                onChange={(e) => {
                  const found = campusRoster.find((p) => p.id === e.target.value)
                  if (found) setManualTarget(found)
                }}
              >
                {campusRoster.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.programme || p.campus || 'Member'})
                  </option>
                ))}
              </select>
            </Field>

            <div className="row row-12" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <Field label="Status" id="quick-manual-status">
                  <select
                    id="quick-manual-status"
                    className="select"
                    value={manualStatus}
                    onChange={(e) => setManualStatus(e.target.value)}
                  >
                    <option value="present">Present</option>
                    <option value="late">Late</option>
                    <option value="half_day">Half-day</option>
                    <option value="excused">Excused</option>
                    <option value="absent">Absent</option>
                  </select>
                </Field>
              </div>
              {(manualStatus === 'present' || manualStatus === 'late' || manualStatus === 'half_day') && (
                <>
                  <div className="grow">
                    <Field label="In" id="quick-manual-in">
                      <input
                        id="quick-manual-in"
                        type="time"
                        className="input mono"
                        value={manualIn}
                        onChange={(e) => setManualIn(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="grow">
                    <Field label="Out (opt)" id="quick-manual-out">
                      <input
                        id="quick-manual-out"
                        type="time"
                        className="input mono"
                        value={manualOut}
                        onChange={(e) => setManualOut(e.target.value)}
                      />
                    </Field>
                  </div>
                </>
              )}
            </div>

            <Field label="Reason (required)" id="quick-manual-reason" error={manualError}>
              <select
                id="quick-manual-reason"
                className="select"
                value={manualReason}
                onChange={(e) => {
                  setManualReason(e.target.value)
                  setManualError('')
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

            <Field label="Note (optional)" id="quick-manual-note" hint={`${manualNote.length} / 200`}>
              <textarea
                id="quick-manual-note"
                className="textarea"
                maxLength={200}
                value={manualNote}
                placeholder="Context for the audit trail."
                onChange={(e) => setManualNote(e.target.value)}
              />
            </Field>
          </div>
        </Sheet>
      )}

      {cancelOpen && !isAuditor && (
        <Sheet
          title="Cancel today's session?"
          onClose={() => setCancelOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCancelOpen(false)} disabled={sessionBusy}>
                Keep session
              </Button>
              <Button variant="danger" onClick={handleCancelSession} loading={sessionBusy}>
                Confirm cancellation
              </Button>
            </>
          }
        >
          <div className="stack stack-16">
            <div className="inline-note inline-note--warn">
              <Icon name="alert" size={16} />
              <span>
                Cancelling the session locks QR check-ins for {effectiveCampus === 'All locations' ? 'all locations' : effectiveCampus} today and logs an immutable audit entry.
              </span>
            </div>
            <Field label="Cancellation reason (required)" id="cancel-session-reason" error={cancelError}>
              <textarea
                id="cancel-session-reason"
                className="textarea"
                maxLength={240}
                value={cancelReason}
                placeholder="e.g. Public holiday, power outage, or location closure"
                onChange={(e) => {
                  setCancelReason(e.target.value)
                  setCancelError('')
                }}
              />
            </Field>
          </div>
        </Sheet>
      )}

      {digestOpen && (
        <Sheet
          title="18:00 Daily Digest"
          onClose={() => setDigestOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDigestOpen(false)}>
                Close
              </Button>
              {!isAuditor && (
                <Button onClick={triggerDigest} loading={sessionBusy}>
                  Send 18:00 Digest
                </Button>
              )}
            </>
          }
        >
          <div className="stack stack-16">
            {digestLoading ? (
              <div className="skeleton" style={{ height: 96 }} />
            ) : (
              <>
                <div className="context-block">
                  <div className="row between">
                    <span className="strong">
                      {digestData?.campus || (effectiveCampus === 'All locations' ? 'All locations' : effectiveCampus)}
                    </span>
                    <span className="mono-sm muted">{digestData?.date || iso(now)}</span>
                  </div>
                  <div className="body mt-4">
                    Expected: <strong>{digestData?.summary?.expected ?? counts.expected}</strong> · Present:{' '}
                    <strong>{digestData?.summary?.present ?? counts.present}</strong> · Late:{' '}
                    <strong>{digestData?.summary?.late ?? counts.late}</strong> · Excused:{' '}
                    <strong>{digestData?.summary?.excused ?? counts.excused}</strong> · Absent:{' '}
                    <strong>{digestData?.summary?.absent ?? counts.absent}</strong>
                  </div>
                  <div className="caption muted mt-4">
                    Pending exceptions: {digestData?.pendingExceptions ?? campusQueue.length} · Decisions today:{' '}
                    {digestData?.decisionsCount ?? decisions.length}
                  </div>
                </div>
                {digestData?.highlights && Array.isArray(digestData.highlights) && digestData.highlights.length > 0 && (
                  <div className="stack stack-8">
                    <span className="eyebrow">Highlights</span>
                    {digestData.highlights.map((h, i) => (
                      <div key={i} className="caption body">
                        • {h}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </Sheet>
      )}
    </SupervisorShell>
  )
}
