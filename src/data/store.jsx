import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  DAY_NAMES,
  dayIndex,
  durationLabel,
  isoDate,
  minutesOf,
} from './seed.js'
import api, { clearAuthToken, getAuthToken, setAuthToken } from '../lib/api.js'
import { getDeviceId, getDeviceLabel } from '../lib/device.js'

export const OFFLINE_QUEUE_KEY = 'ias-offline-queue-v1'

export const ALL_ROLES = [
  'internee',
  'supervisor',
  'campus_admin',
  'programme_admin',
  'admin',
  'super_admin',
  'auditor',
]

export const SUPERVISOR_ROLES = new Set([
  'supervisor',
  'campus_admin',
  'programme_admin',
  'admin',
  'super_admin',
  'auditor',
])

export function isSupervisorRole(role) {
  return SUPERVISOR_ROLES.has(role)
}

export const DEFAULT_SYSTEM_CONFIG = {
  checkinOpen: '07:30',
  checkinClose: '09:30',
  lateAfter: '08:15',
  checkoutOpen: '16:00',
  sessionClose: '17:00',
  minCommittedDays: 2,
  qrTtlSeconds: 60,
}

export const WINDOW = {
  open: DEFAULT_SYSTEM_CONFIG.checkinOpen,
  close: DEFAULT_SYSTEM_CONFIG.checkinClose,
  checkout: DEFAULT_SYSTEM_CONFIG.checkoutOpen,
  checkoutOpen: DEFAULT_SYSTEM_CONFIG.checkoutOpen,
  sessionClose: DEFAULT_SYSTEM_CONFIG.sessionClose,
  lateAfter: DEFAULT_SYSTEM_CONFIG.lateAfter,
}

export const USER = {
  id: '',
  name: '',
  firstName: '',
  email: '',
  campus: 'Kampala Central',
  programme: '',
  initials: 'IA',
  device: '',
  role: 'internee',
  authority: null,
  startedAt: '',
}

function formatCurrentHHMM(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function loadOfflineQueue() {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function persistOfflineQueue(queue) {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue))
  } catch {
    /* ignore storage errors */
  }
}

function generateIdempotencyKey(prefix = 'scan') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function deriveInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'IA'
  return parts
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function normalizeAuthority(rawAuthority, role, prevAuthority = null) {
  if (rawAuthority && typeof rawAuthority === 'object') {
    return {
      role: rawAuthority.role || role,
      label: rawAuthority.label || '',
      scope: rawAuthority.scope || '',
      canPromoteAdmins: Boolean(rawAuthority.canPromoteAdmins),
      canApproveEvents: Boolean(rawAuthority.canApproveEvents),
      canCreateEvents: Boolean(rawAuthority.canCreateEvents),
      canAuditOnly: Boolean(rawAuthority.canAuditOnly),
      summary: rawAuthority.summary || '',
      permissions: Array.isArray(rawAuthority.permissions) ? rawAuthority.permissions : [],
      ...rawAuthority,
    }
  }
  if (prevAuthority && (!prevAuthority.role || prevAuthority.role === role)) {
    return prevAuthority
  }
  return null
}

function normalizeProfile(raw, prevProfile = null) {
  if (!raw) return prevProfile || USER
  const sameUser =
    prevProfile &&
    (!raw.id || !prevProfile.id || raw.id === prevProfile.id) &&
    (!raw.email || !prevProfile.email || raw.email === prevProfile.email)
  const fallback = sameUser ? prevProfile : null
  const name = raw.name || raw.fullName || raw.email?.split('@')[0] || fallback?.name || USER.name
  const firstName = raw.firstName || name.split(/\s+/)[0] || fallback?.firstName || USER.firstName
  const role = raw.role || fallback?.role || 'internee'
  const authority = normalizeAuthority(raw.authority, role, fallback?.authority || null)
  return {
    ...USER,
    ...raw,
    name,
    firstName,
    initials: raw.initials || deriveInitials(name),
    campus: raw.campus || fallback?.campus || USER.campus,
    programme: raw.programme || fallback?.programme || USER.programme,
    device: raw.device || raw.deviceName || fallback?.device || USER.device,
    role,
    authority,
  }
}

function normalizeToday(rawToday) {
  if (!rawToday) return { status: 'none', in: null, out: null, late: false }
  return {
    status: rawToday.status || 'none',
    in: rawToday.in ?? rawToday.checkIn ?? null,
    out: rawToday.out ?? rawToday.checkOut ?? null,
    late: Boolean(rawToday.late),
    campus: rawToday.campus || null,
    method: rawToday.method || null,
  }
}

function normalizeSystemConfig(raw) {
  if (!raw || typeof raw !== 'object') return DEFAULT_SYSTEM_CONFIG
  return {
    ...DEFAULT_SYSTEM_CONFIG,
    ...raw,
    checkinOpen: raw.checkinOpen || raw.open || DEFAULT_SYSTEM_CONFIG.checkinOpen,
    checkinClose: raw.checkinClose || raw.close || DEFAULT_SYSTEM_CONFIG.checkinClose,
    lateAfter: raw.lateAfter || DEFAULT_SYSTEM_CONFIG.lateAfter,
    checkoutOpen: raw.checkoutOpen || raw.checkout || DEFAULT_SYSTEM_CONFIG.checkoutOpen,
    sessionClose: raw.sessionClose || DEFAULT_SYSTEM_CONFIG.sessionClose,
    minCommittedDays:
      typeof raw.minCommittedDays === 'number' && raw.minCommittedDays > 0
        ? raw.minCommittedDays
        : DEFAULT_SYSTEM_CONFIG.minCommittedDays,
  }
}

const DEFAULT_INSIGHTS = {
  currentStreak: 0,
  bestStreak: 0,
  punctualityPct: 0,
  totalHoursWorked: 0,
  requiredHours: 240,
  progressPct: 0,
  milestones: [],
  certificateCode: null,
}

const DEFAULT_BREAKS_TODAY = {
  activeBreak: null,
  breaks: [],
  totalBreakMinutes: 0,
}

function normalizeInsights(raw) {
  const src = raw?.insights || raw
  if (!src || typeof src !== 'object') return { ...DEFAULT_INSIGHTS }
  return {
    ...DEFAULT_INSIGHTS,
    ...src,
    currentStreak: Number(src.currentStreak ?? 0) || 0,
    bestStreak: Number(src.bestStreak ?? 0) || 0,
    punctualityPct: Number(src.punctualityPct ?? 0) || 0,
    totalHoursWorked: Number(src.totalHoursWorked ?? 0) || 0,
    requiredHours: Number(src.requiredHours ?? DEFAULT_INSIGHTS.requiredHours) || DEFAULT_INSIGHTS.requiredHours,
    progressPct: Number(src.progressPct ?? 0) || 0,
    milestones: Array.isArray(src.milestones) ? src.milestones : [],
    certificateCode: src.certificateCode || null,
  }
}

function normalizeBreaksToday(raw) {
  const src = raw?.breaksToday || raw
  if (!src || typeof src !== 'object') return { ...DEFAULT_BREAKS_TODAY }
  const breaks = Array.isArray(src.breaks) ? src.breaks : []
  return {
    ...DEFAULT_BREAKS_TODAY,
    ...src,
    activeBreak: src.activeBreak || breaks.find((b) => b && !b.endedAt && !b.endTime) || null,
    breaks,
    totalBreakMinutes: Number(src.totalBreakMinutes ?? 0) || 0,
  }
}

function createInitialState() {
  return {
    authed: false,
    onboarded: false,
    pendingEmail: '',
    verificationCodeHint: '',
    email: '',
    role: 'internee',
    profile: USER,
    days: ['Mon', 'Thu'],
    scheduleVersions: [],
    pendingSchedule: null,
    weeklyCompliance: null,
    today: { status: 'none', in: null, out: null, late: false },
    sessionToday: null,
    records: [],
    requests: [],
    notifications: [],
    holidays: [],
    insights: { ...DEFAULT_INSIGHTS },
    breaksToday: { ...DEFAULT_BREAKS_TODAY },
    logbooks: [],
    logbookSummary: null,
    sseConnected: false,
    systemConfig: DEFAULT_SYSTEM_CONFIG,
    offlineQueue: loadOfflineQueue(),
    roster: [],
    queue: [],
    decisions: [],
    displays: [],
    lastScanResult: null,
    authConfig: {
      googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
      googleEnabled: Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID),
      needsSuperAdminSetup: false,
      registrationEnabled: false,
    },
  }
}

const Ctx = createContext(null)

export function StoreProvider({ children }) {
  const [state, setState] = useState(createInitialState)
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState(null)
  const [now, setNow] = useState(() => new Date())

  const roleRef = useRef(state.role)
  roleRef.current = state.role

  const authedRef = useRef(state.authed)
  authedRef.current = state.authed

  const offlineQueueRef = useRef(state.offlineQueue)
  offlineQueueRef.current = state.offlineQueue

  const syncingQueueRef = useRef(false)

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date())
    }, 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    persistOfflineQueue(state.offlineQueue)
  }, [state.offlineQueue])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  const showToast = useCallback((message) => {
    setToast({ message, id: Date.now() })
  }, [])

  const applyMyState = useCallback((data) => {
    if (!data) return
    setState((s) => {
      const rawProfile = data.profile || data.user || null
      const profile = rawProfile
        ? normalizeProfile(
            {
              ...rawProfile,
              authority: rawProfile.authority || data.authority || undefined,
            },
            s.profile,
          )
        : data.authority
          ? normalizeProfile({ ...s.profile, authority: data.authority }, s.profile)
          : s.profile
      const days = Array.isArray(data.days)
        ? data.days
        : Array.isArray(data.schedule?.days)
          ? data.schedule.days
          : s.days
      const scheduleVersions = Array.isArray(data.scheduleVersions)
        ? data.scheduleVersions
        : Array.isArray(data.schedule?.versions)
          ? data.schedule.versions
          : s.scheduleVersions
      const pendingSchedule =
        data.pendingSchedule !== undefined
          ? data.pendingSchedule
          : data.schedule?.pending !== undefined
            ? data.schedule.pending
            : scheduleVersions.find((v) => {
                const st = String(v?.status || '').toLowerCase()
                return st === 'pending' || st === 'proposed'
              }) || null
      const onboarded =
        typeof data.onboarded === 'boolean'
          ? data.onboarded
          : typeof data.user?.onboarded === 'boolean'
            ? data.user.onboarded
            : s.onboarded
      const nextConfig =
        data.systemConfig || data.config || data.settings
          ? normalizeSystemConfig(data.systemConfig || data.config || data.settings)
          : s.systemConfig
      return {
        ...s,
        profile,
        email: profile.email || s.email,
        role: profile.role || s.role,
        onboarded,
        days,
        scheduleVersions,
        pendingSchedule,
        weeklyCompliance:
          data.weeklyCompliance !== undefined ? data.weeklyCompliance : s.weeklyCompliance,
        today: data.today ? normalizeToday(data.today) : s.today,
        sessionToday:
          data.sessionToday !== undefined
            ? data.sessionToday
            : data.session !== undefined
              ? data.session
              : s.sessionToday,
        records: Array.isArray(data.records) ? data.records : s.records,
        requests: Array.isArray(data.requests) ? data.requests : s.requests,
        holidays: Array.isArray(data.holidays) ? data.holidays : s.holidays,
        notifications: Array.isArray(data.notifications) ? data.notifications : s.notifications,
        systemConfig: nextConfig,
      }
    })
  }, [])

  const refreshNotifications = useCallback(async () => {
    if (!getAuthToken()) return []
    try {
      const res = await api.getNotifications()
      const items = Array.isArray(res) ? res : res?.notifications || res?.items || []
      setState((s) => ({ ...s, notifications: items }))
      return items
    } catch {
      return null
    }
  }, [])

  const refreshInsights = useCallback(async () => {
    if (!getAuthToken()) return null
    try {
      const res = await api.getMyInsights()
      const normalized = normalizeInsights(res)
      setState((s) => ({ ...s, insights: normalized }))
      return normalized
    } catch {
      return null
    }
  }, [])

  const refreshBreaksToday = useCallback(async () => {
    if (!getAuthToken()) return null
    try {
      const res = await api.getMyBreaksToday()
      const normalized = normalizeBreaksToday(res)
      setState((s) => ({ ...s, breaksToday: normalized }))
      return normalized
    } catch {
      return null
    }
  }, [])

  const refreshLogbooks = useCallback(async (params) => {
    if (!getAuthToken()) return []
    try {
      const res = await api.getMyLogbooks(params)
      const items = Array.isArray(res)
        ? res
        : res?.logbooks || res?.entries || res?.items || []
      const summary = res?.summary ?? res?.logbookSummary ?? null
      setState((s) => ({
        ...s,
        logbooks: items,
        logbookSummary: summary !== null ? summary : s.logbookSummary,
      }))
      return res
    } catch {
      return null
    }
  }, [])

  const refreshMe = useCallback(async () => {
    try {
      const myState = await api.getMyState()
      applyMyState(myState)
      await Promise.allSettled([
        api.getMyInsights().then((res) => {
          if (res) {
            setState((s) => ({ ...s, insights: normalizeInsights(res) }))
          }
        }),
        api.getMyBreaksToday().then((res) => {
          if (res) {
            setState((s) => ({ ...s, breaksToday: normalizeBreaksToday(res) }))
          }
        }),
      ])
      return myState
    } catch (err) {
      if (err.status === 401) {
        clearAuthToken()
        setState((s) => ({ ...s, authed: false }))
      }
      return null
    }
  }, [applyMyState])

  const refreshSupervisor = useCallback(async (roleOverride) => {
    const activeRole = roleOverride || roleRef.current
    if (!isSupervisorRole(activeRole)) {
      return null
    }

    const [rosterRes, exceptionsRes, displaysRes, sessionRes] = await Promise.allSettled([
      api.getRoster(),
      api.getExceptions(),
      api.getDisplays(),
      api.getTodaySession(),
    ])

    setState((s) => {
      const next = { ...s }
      if (rosterRes.status === 'fulfilled' && rosterRes.value) {
        const val = rosterRes.value
        next.roster = Array.isArray(val) ? val : val.roster || val.items || s.roster
      }
      if (exceptionsRes.status === 'fulfilled' && exceptionsRes.value) {
        const val = exceptionsRes.value
        next.queue = Array.isArray(val)
          ? val
          : val.exceptions || val.queue || val.items || s.queue
        if (Array.isArray(val.decisions)) {
          next.decisions = val.decisions
        }
      }
      if (displaysRes.status === 'fulfilled' && displaysRes.value) {
        const val = displaysRes.value
        next.displays = Array.isArray(val) ? val : val.displays || val.items || s.displays
      }
      if (sessionRes.status === 'fulfilled' && sessionRes.value) {
        next.sessionToday = sessionRes.value.session || sessionRes.value
      }
      return next
    })
    return true
  }, [])

  /* ---------------- Offline Scan Queue ---------------- */

  const enqueueOfflineScan = useCallback(
    (item = {}) => {
      const entry = {
        ...item,
        id: item.id || generateIdempotencyKey('q'),
        idempotencyKey: item.idempotencyKey || generateIdempotencyKey('scan'),
        clientTime: item.clientTime || new Date().toISOString(),
        queuedAt: new Date().toISOString(),
        deviceId: item.deviceId || getDeviceId(),
        deviceLabel: item.deviceLabel || getDeviceLabel(),
      }
      setState((s) => {
        const nextQueue = [...s.offlineQueue, entry]
        offlineQueueRef.current = nextQueue
        persistOfflineQueue(nextQueue)
        return {
          ...s,
          offlineQueue: nextQueue,
          lastScanResult: {
            ok: true,
            queued: true,
            offline: true,
            outcome: 'queued',
            message: 'Offline — scan queued and will sync automatically when reconnected.',
            ...entry,
          },
        }
      })
      showToast('Offline — scan queued for automatic sync')
      return entry
    },
    [showToast],
  )

  const syncOfflineQueue = useCallback(async () => {
    if (syncingQueueRef.current) return { synced: 0, remaining: offlineQueueRef.current.length }
    if (!getAuthToken()) return { synced: 0, remaining: offlineQueueRef.current.length }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { synced: 0, remaining: offlineQueueRef.current.length }
    }

    const snapshot = [...offlineQueueRef.current]
    if (snapshot.length === 0) return { synced: 0, remaining: 0 }

    syncingQueueRef.current = true
    let synced = 0
    const remaining = []

    try {
      for (const entry of snapshot) {
        const payload = {
          ...entry,
          clientTime: entry.clientTime || entry.queuedAt,
          offlineQueued: true,
          deviceId: entry.deviceId || getDeviceId(),
          deviceLabel: entry.deviceLabel || getDeviceLabel(),
        }
        try {
          const res = await api.scanAttendance(payload, {
            idempotencyKey: entry.idempotencyKey,
          })
          synced += 1
          setState((s) => ({
            ...s,
            lastScanResult: { ok: true, syncedFromQueue: true, ...res },
          }))
        } catch (err) {
          const isNetwork =
            err.status === 0 || err.status === 503 || err.code === 'NETWORK_ERROR'
          if (isNetwork) {
            remaining.push(entry)
          } else {
            // Terminal server rejection (e.g. expired or already recorded) — do not retry forever
            setState((s) => ({
              ...s,
              lastScanResult: {
                ok: false,
                outcome: err.data?.outcome || err.code || 'invalid',
                message: err.message,
                ...(err.data || {}),
              },
            }))
          }
        }
      }

      offlineQueueRef.current = remaining
      persistOfflineQueue(remaining)
      setState((s) => ({ ...s, offlineQueue: remaining }))

      if (synced > 0) {
        const tasks = [refreshMe()]
        if (isSupervisorRole(roleRef.current)) {
          tasks.push(refreshSupervisor(roleRef.current))
        }
        await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
        showToast(
          remaining.length > 0
            ? `Synced ${synced} queued scan${synced === 1 ? '' : 's'}; ${remaining.length} still pending.`
            : `Synced ${synced} queued scan${synced === 1 ? '' : 's'}`,
        )
      }

      return { synced, remaining: remaining.length }
    } finally {
      syncingQueueRef.current = false
    }
  }, [refreshMe, refreshSupervisor, showToast])

  useEffect(() => {
    const handleOnline = () => {
      if (authedRef.current && offlineQueueRef.current.length > 0) {
        syncOfflineQueue()
      }
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [syncOfflineQueue])

  /* Real-time Server-Sent Events stream */
  useEffect(() => {
    if (!state.authed || typeof EventSource === 'undefined') {
      setState((s) => (s.sseConnected ? { ...s, sseConnected: false } : s))
      return undefined
    }

    const token = getAuthToken()
    if (!token) {
      setState((s) => (s.sseConnected ? { ...s, sseConnected: false } : s))
      return undefined
    }

    let closed = false
    const es = new EventSource(api.getEventsStreamUrl())

    const handleStreamEvent = (eventType) => {
      if (closed) return
      switch (eventType) {
        case 'attendance.scan': {
          const tasks = [refreshMe(), refreshNotifications()]
          if (isSupervisorRole(roleRef.current)) {
            tasks.push(refreshSupervisor(roleRef.current))
          }
          Promise.allSettled(tasks)
          break
        }
        case 'break.updated': {
          const tasks = [refreshBreaksToday()]
          if (isSupervisorRole(roleRef.current)) {
            tasks.push(refreshSupervisor(roleRef.current))
          }
          Promise.allSettled(tasks)
          break
        }
        case 'logbook.submitted': {
          const tasks = [refreshLogbooks(), refreshNotifications()]
          if (isSupervisorRole(roleRef.current)) {
            tasks.push(refreshSupervisor(roleRef.current))
          }
          Promise.allSettled(tasks)
          break
        }
        case 'logbook.reviewed': {
          Promise.allSettled([refreshLogbooks(), refreshInsights(), refreshNotifications()])
          break
        }
        case 'exception.updated': {
          const tasks = [refreshMe(), refreshNotifications()]
          if (isSupervisorRole(roleRef.current)) {
            tasks.push(refreshSupervisor(roleRef.current))
          }
          Promise.allSettled(tasks)
          break
        }
        default:
          break
      }
    }

    es.onopen = () => {
      if (!closed) {
        setState((s) => (s.sseConnected ? s : { ...s, sseConnected: true }))
      }
    }

    es.onerror = () => {
      if (!closed) {
        setState((s) => (s.sseConnected ? { ...s, sseConnected: false } : s))
      }
    }

    const eventTypes = [
      'attendance.scan',
      'break.updated',
      'logbook.submitted',
      'logbook.reviewed',
      'exception.updated',
    ]

    const listeners = eventTypes.map((type) => {
      const fn = () => handleStreamEvent(type)
      es.addEventListener(type, fn)
      return [type, fn]
    })

    es.onmessage = (evt) => {
      if (!evt?.data) return
      try {
        const parsed = JSON.parse(evt.data)
        const type = parsed?.type || parsed?.event
        if (type) handleStreamEvent(type)
      } catch {
        /* ignore heartbeat/non-JSON messages */
      }
    }

    return () => {
      closed = true
      listeners.forEach(([type, fn]) => es.removeEventListener(type, fn))
      es.close()
      setState((s) => (s.sseConnected ? { ...s, sseConnected: false } : s))
    }
  }, [
    state.authed,
    state.role,
    refreshMe,
    refreshNotifications,
    refreshSupervisor,
    refreshBreaksToday,
    refreshLogbooks,
    refreshInsights,
  ])

  const hydrateAfterAuth = useCallback(
    async (authResponse) => {
      const token = authResponse?.token || authResponse?.accessToken
      if (token) setAuthToken(token)

      const rawUser = authResponse?.user || authResponse?.profile || null
      const nextRole = rawUser?.role || 'internee'
      roleRef.current = nextRole
      authedRef.current = true

      if (rawUser) {
        const profile = normalizeProfile({
          ...rawUser,
          authority: rawUser.authority || authResponse?.authority || undefined,
        })
        setState((s) => ({
          ...s,
          authed: true,
          pendingEmail: '',
          verificationCodeHint: '',
          profile,
          email: profile.email || s.email,
          role: profile.role || s.role,
          onboarded:
            typeof authResponse?.onboarded === 'boolean'
              ? authResponse.onboarded
              : typeof rawUser.onboarded === 'boolean'
                ? rawUser.onboarded
                : s.onboarded,
        }))
      } else {
        setState((s) => ({ ...s, authed: true, pendingEmail: '', verificationCodeHint: '' }))
      }

      const tasks = [refreshMe(), refreshNotifications()]
      if (!rawUser?.authority && !authResponse?.authority) {
        tasks.push(
          api
            .getMe()
            .then((me) => {
              if (!me) return
              const meUser = me?.user || me?.profile || me
              const meAuthority = meUser?.authority || me?.authority
              if (!meAuthority) return
              setState((s) => ({
                ...s,
                profile: normalizeProfile({ ...s.profile, ...meUser, authority: meAuthority }, s.profile),
              }))
            })
            .catch(() => {}),
        )
      }
      if (isSupervisorRole(nextRole)) {
        tasks.push(refreshSupervisor(nextRole))
      }
      await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})

      if (offlineQueueRef.current.length > 0) {
        syncOfflineQueue()
      }
    },
    [refreshMe, refreshNotifications, refreshSupervisor, syncOfflineQueue],
  )

  /* Hydrate auth config & existing session on mount */
  useEffect(() => {
    let active = true

    async function boot() {
      setLoading(true)

      const configPromise = api
        .getAuthConfig()
        .then((cfg) => {
          if (!active || !cfg) return
          const googleClientId = cfg.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              googleClientId,
              googleEnabled: Boolean(googleClientId),
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
            systemConfig: cfg.systemConfig
              ? normalizeSystemConfig(cfg.systemConfig)
              : s.systemConfig,
          }))
        })
        .catch(() => {
          /* backend may still be starting */
        })

      const token = getAuthToken()
      if (token) {
        try {
          const me = await api.getMe()
          if (!active) return
          const rawUser = me?.user || me?.profile || me
          const profile = normalizeProfile({
            ...rawUser,
            authority: rawUser?.authority || me?.authority || undefined,
          })
          roleRef.current = profile.role
          authedRef.current = true
          setState((s) => ({
            ...s,
            authed: true,
            profile,
            email: profile.email || s.email,
            role: profile.role || s.role,
            onboarded:
              typeof me?.onboarded === 'boolean'
                ? me.onboarded
                : typeof rawUser?.onboarded === 'boolean'
                  ? rawUser.onboarded
                  : s.onboarded,
          }))
          const bootTasks = [refreshMe(), refreshNotifications()]
          if (isSupervisorRole(profile.role)) {
            bootTasks.push(refreshSupervisor(profile.role))
          }
          await Promise.allSettled(bootTasks)

          if (active && offlineQueueRef.current.length > 0) {
            syncOfflineQueue()
          }
        } catch (err) {
          if (!active) return
          if (err.status === 401 || err.status === 403) {
            clearAuthToken()
            authedRef.current = false
            setState((s) => ({ ...s, authed: false }))
          }
        }
      }

      await configPromise
      if (active) setLoading(false)
    }

    boot()
    return () => {
      active = false
    }
  }, [refreshMe, refreshNotifications, refreshSupervisor, syncOfflineQueue])

  /* Real-time derived helper */
  const nowMin = now.getHours() * 60 + now.getMinutes()

  /* ---------------- Auth Actions ---------------- */

  const requestOtp = useCallback(async (email) => {
    const cleaned = String(email || '').trim().toLowerCase()
    const res = await api.requestOtp(cleaned)
    setState((s) => ({
      ...s,
      // IMPORTANT: do NOT set authed: true here!
      pendingEmail: cleaned,
      email: cleaned,
      verificationCodeHint: res?.verificationCodeHint || res?.devCode || res?.demoCode || res?.code || '',
    }))
    return res
  }, [])

  const verifyOtp = useCallback(
    async (email, code, extra = {}) => {
      const targetEmail = String(email || state.pendingEmail || state.email || '')
        .trim()
        .toLowerCase()
      const res = await api.verifyOtp(targetEmail, String(code || '').trim(), {
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
        ...extra,
      })
      await hydrateAfterAuth(res)
      return res
    },
    [state.pendingEmail, state.email, hydrateAfterAuth],
  )

  const loginWithGoogle = useCallback(
    async (payload = {}) => {
      const res = await api.loginWithGoogle({
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
        ...payload,
      })
      await hydrateAfterAuth(res)
      return res
    },
    [hydrateAfterAuth],
  )

  const loginWithPassword = useCallback(
    async (email, password) => {
      const targetEmail = String(email || '').trim().toLowerCase()
      const res = await api.loginWithPassword({
        email: targetEmail,
        password: String(password || ''),
        deviceId: getDeviceId(),
        deviceLabel: getDeviceLabel(),
      })
      await hydrateAfterAuth(res)
      return res
    },
    [hydrateAfterAuth],
  )

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    const res = await api.changePassword({
      currentPassword: currentPassword ? String(currentPassword) : undefined,
      newPassword: String(newPassword || ''),
    })
    if (res?.user) {
      setState((s) => ({
        ...s,
        profile: normalizeProfile(res.user, s.profile),
      }))
    }
    return res
  }, [])

  const register = useCallback(
    async (payload = {}) => {
      const res = await api.registerUser({
        ...payload,
        deviceId: payload.deviceId || getDeviceId(),
        deviceLabel: payload.deviceLabel || getDeviceLabel(),
      })
      await hydrateAfterAuth(res)
      return res
    },
    [hydrateAfterAuth],
  )

  // Legacy alias kept safe (never prematurely authenticates)
  const login = useCallback(
    async (email) => {
      return requestOtp(email)
    },
    [requestOtp],
  )

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      /* ignore network/session errors on logout */
    }
    clearAuthToken()
    authedRef.current = false
    roleRef.current = 'internee'
    setState((s) => ({
      ...createInitialState(),
      authConfig: s.authConfig,
      systemConfig: s.systemConfig,
    }))
    api
      .getAuthConfig()
      .then((cfg) => {
        if (!cfg) return
        setState((s) => ({
          ...s,
          authConfig: {
            ...s.authConfig,
            ...cfg,
            needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
            registrationEnabled: Boolean(cfg.registrationEnabled),
          },
        }))
      })
      .catch(() => {})
    showToast('Signed out')
  }, [showToast])

  /* ---------------- Attendance & Internee Actions ---------------- */

  const scanCode = useCallback(
    async (payload = {}) => {
      const idempotencyKey = payload.idempotencyKey || generateIdempotencyKey('scan')
      const clientTime = payload.clientTime || new Date().toISOString()
      const { clock: _ignoredClock, clockOverride: _ignoredClockOverride, ...rest } = payload
      const body = {
        ...rest,
        idempotencyKey,
        clientTime,
        deviceId: payload.deviceId || getDeviceId(),
        deviceLabel: payload.deviceLabel || getDeviceLabel(),
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const queued = enqueueOfflineScan(body)
        return { ok: true, queued: true, offline: true, outcome: 'queued', ...queued }
      }

      try {
        const res = await api.scanAttendance(body, { idempotencyKey })
        setState((s) => ({
          ...s,
          lastScanResult: {
            ok: true,
            ...res,
          },
        }))
        const tasks = [refreshMe()]
        if (isSupervisorRole(roleRef.current)) {
          tasks.push(refreshSupervisor(roleRef.current))
        }
        await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
        return res
      } catch (err) {
        const isNetwork =
          err.status === 0 || err.status === 503 || err.code === 'NETWORK_ERROR'
        if (isNetwork) {
          const queued = enqueueOfflineScan(body)
          return { ok: true, queued: true, offline: true, outcome: 'queued', ...queued }
        }

        const failure = {
          ok: false,
          outcome: err.data?.outcome || err.code || 'invalid',
          message: err.message,
          ...(err.data || {}),
        }
        setState((s) => ({
          ...s,
          lastScanResult: failure,
        }))
        throw err
      }
    },
    [enqueueOfflineScan, refreshMe, refreshSupervisor],
  )

  const checkIn = useCallback(
    async (payload = {}) => {
      const res = await scanCode({ mode: 'in', ...payload })
      return {
        at: res?.time || res?.at || res?.record?.in || formatCurrentHHMM(),
        late: Boolean(res?.late || res?.status === 'late'),
        ...res,
      }
    },
    [scanCode],
  )

  const checkOut = useCallback(
    async (payload = {}) => {
      const res = await scanCode({ mode: 'out', ...payload })
      return res?.time || res?.at || res?.record?.out || formatCurrentHHMM()
    },
    [scanCode],
  )

  const resetCheckIn = useCallback(() => {
    setState((s) => ({
      ...s,
      today: { status: 'none', in: null, out: null, late: false },
      records: s.records.filter((r) => r.date !== isoDate(now)),
    }))
  }, [now])

  const saveDays = useCallback(
    async (days, onboarding = false) => {
      const res = await api.saveSchedule(days, onboarding)
      setState((s) => ({
        ...s,
        days: Array.isArray(res?.days) ? res.days : onboarding ? days : s.days,
        scheduleVersions: Array.isArray(res?.scheduleVersions)
          ? res.scheduleVersions
          : Array.isArray(res?.versions)
            ? res.versions
            : s.scheduleVersions,
        pendingSchedule:
          res?.pendingSchedule !== undefined
            ? res.pendingSchedule
            : !onboarding && res?.pending
              ? res.pending
              : s.pendingSchedule,
        onboarded: onboarding ? true : s.onboarded,
      }))
      const tasks = [refreshMe()]
      if (isSupervisorRole(roleRef.current)) {
        tasks.push(refreshSupervisor(roleRef.current))
      }
      await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
      return res
    },
    [refreshMe, refreshSupervisor],
  )

  const completeOnboarding = useCallback(() => {
    setState((s) => ({ ...s, onboarded: true }))
  }, [])

  const updateProfile = useCallback(
    async (payload) => {
      const res = await api.updateMyProfile(payload)
      if (res?.profile || res?.user) {
        setState((s) => {
          const rawNext = res.profile || res.user
          const nextProfile = normalizeProfile(
            {
              ...rawNext,
              authority: rawNext.authority || res.authority || undefined,
            },
            s.profile,
          )
          return {
            ...s,
            profile: nextProfile,
            email: nextProfile.email || s.email,
          }
        })
      }
      await refreshMe()
      showToast('Profile updated')
      return res
    },
    [refreshMe, showToast],
  )

  const submitSatisfaction = useCallback(
    async (ratingOrPayload, comment = '') => {
      const payload =
        ratingOrPayload && typeof ratingOrPayload === 'object'
          ? ratingOrPayload
          : { rating: ratingOrPayload, comment }
      const res = await api.submitSatisfaction(payload)
      await refreshMe()
      showToast('Thanks for your feedback')
      return res
    },
    [refreshMe, showToast],
  )

  const markNotificationRead = useCallback(async (id) => {
    setState((s) => ({
      ...s,
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read: true, readAt: n.readAt || new Date().toISOString() } : n,
      ),
    }))
    try {
      const res = await api.markNotificationRead(id)
      return res
    } catch {
      return null
    }
  }, [])

  const markAllNotificationsRead = useCallback(async () => {
    const nowIso = new Date().toISOString()
    setState((s) => ({
      ...s,
      notifications: s.notifications.map((n) => ({ ...n, read: true, readAt: n.readAt || nowIso })),
    }))
    try {
      const res = await api.markAllNotificationsRead()
      return res
    } catch {
      return null
    }
  }, [])

  const addRequest = useCallback(
    async (req) => {
      const res = await api.createRequest(req)
      const tasks = [refreshMe()]
      if (isSupervisorRole(roleRef.current)) {
        tasks.push(refreshSupervisor(roleRef.current))
      }
      await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
      showToast('Request sent to your supervisor')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  const withdrawRequest = useCallback(
    async (id) => {
      const res = await api.withdrawRequest(id)
      const tasks = [refreshMe()]
      if (isSupervisorRole(roleRef.current)) {
        tasks.push(refreshSupervisor(roleRef.current))
      }
      await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
      showToast('Request withdrawn')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  const requestDeviceRemoval = useCallback(
    async (reason = '') => {
      const res = await api.requestDeviceRemoval(reason)
      const tasks = [refreshMe()]
      if (isSupervisorRole(roleRef.current)) {
        tasks.push(refreshSupervisor(roleRef.current))
      }
      await Promise.allSettled(tasks)
      api
        .getAuthConfig()
        .then((cfg) => {
          if (!cfg) return
          setState((s) => ({
            ...s,
            authConfig: {
              ...s.authConfig,
              ...cfg,
              needsSuperAdminSetup: Boolean(cfg.needsSuperAdminSetup),
              registrationEnabled: Boolean(cfg.registrationEnabled),
            },
          }))
        })
        .catch(() => {})
      showToast('Removal request sent to your supervisor')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  const startBreak = useCallback(
    async (label = 'Break') => {
      const res = await api.startBreak(label)
      if (res && (res.activeBreak !== undefined || Array.isArray(res.breaks))) {
        setState((s) => ({ ...s, breaksToday: normalizeBreaksToday(res) }))
      } else {
        await refreshBreaksToday()
      }
      showToast('Break started')
      return res
    },
    [refreshBreaksToday, showToast],
  )

  const endBreak = useCallback(async () => {
    const res = await api.endBreak()
    if (res && (res.activeBreak !== undefined || Array.isArray(res.breaks))) {
      setState((s) => ({ ...s, breaksToday: normalizeBreaksToday(res) }))
    } else {
      await refreshBreaksToday()
    }
    refreshInsights()
    showToast('Break ended')
    return res
  }, [refreshBreaksToday, refreshInsights, showToast])

  const saveLogbook = useCallback(
    async (payload) => {
      const res = await api.saveLogbook(payload)
      await Promise.allSettled([refreshLogbooks(), refreshInsights()])
      showToast('Logbook entry saved')
      return res
    },
    [refreshLogbooks, refreshInsights, showToast],
  )

  /* ---------------- Supervisor Actions ---------------- */

  const decide = useCallback(
    async (id, approve, reason, note = '', correctedTime = null) => {
      const res = await api.decideException(id, {
        approve: Boolean(approve),
        decision: approve ? 'approve' : 'reject',
        reason,
        note,
        correctedTime,
      })
      await Promise.allSettled([refreshSupervisor(), refreshMe()])
      showToast(approve ? 'Entry approved' : 'Entry rejected')
      return res
    },
    [refreshSupervisor, refreshMe, showToast],
  )

  const manualEntry = useCallback(
    async (personId, payload) => {
      const res = await api.createManualEntry(personId, payload)
      await Promise.allSettled([refreshSupervisor(), refreshMe()])
      showToast('Manual entry recorded')
      return res
    },
    [refreshSupervisor, refreshMe, showToast],
  )

  const overrideSchedule = useCallback(
    async (personId, payload) => {
      const res = await api.overrideSchedule(personId, payload)
      await Promise.allSettled([refreshSupervisor(), refreshMe()])
      showToast('Schedule overridden')
      return res
    },
    [refreshSupervisor, refreshMe, showToast],
  )

  const rotateDisplay = useCallback(
    async (site) => {
      const res = await api.rotateDisplay(site)
      await refreshSupervisor()
      showToast('Display code rotated')
      return res
    },
    [refreshSupervisor, showToast],
  )

  /* ---------------- Derived Stats & Windows ---------------- */

  const stats = useMemo(() => {
    const todayISO = isoDate(now)
    const monday = new Date(now)
    monday.setDate(now.getDate() - dayIndex(now))
    const mondayISO = isoDate(monday)
    const monthPrefix = todayISO.slice(0, 7)

    const counted = (r) => r.status === 'present' || r.status === 'late' || r.status === 'manual'
    const weekDone = state.records.filter(
      (r) => r.date >= mondayISO && r.date <= todayISO && counted(r),
    ).length
    const monthDone = state.records.filter(
      (r) => r.date.startsWith(monthPrefix) && counted(r),
    ).length

    let monthTarget = 0
    for (let d = 1; d <= now.getDate(); d++) {
      const dt = new Date(now.getFullYear(), now.getMonth(), d)
      if (state.days.includes(DAY_NAMES[dayIndex(dt)])) monthTarget++
    }

    return {
      weekDone,
      weekTarget: state.days.length,
      monthDone,
      monthTarget: Math.max(monthTarget, state.days.length),
    }
  }, [state.records, state.days, now])

  const windowConfig = useMemo(() => {
    const cfg = state.systemConfig || DEFAULT_SYSTEM_CONFIG
    const checkoutOpen = cfg.checkoutOpen || cfg.checkout || WINDOW.checkoutOpen
    return {
      open: cfg.checkinOpen || cfg.open || WINDOW.open,
      close: cfg.checkinClose || cfg.close || WINDOW.close,
      lateAfter: cfg.lateAfter || WINDOW.lateAfter,
      checkout: checkoutOpen,
      checkoutOpen,
      sessionClose: cfg.sessionClose || WINDOW.sessionClose,
    }
  }, [state.systemConfig])

  const unreadCount = useMemo(
    () => state.notifications.filter((n) => !n.read && !n.readAt).length,
    [state.notifications],
  )

  const todayRecord = state.records.find((r) => r.date === isoDate(now))
  const hoursToday = todayRecord ? durationLabel(todayRecord.in, todayRecord.out) : null

  const canCheckIn =
    nowMin >= minutesOf(windowConfig.open) && nowMin <= minutesOf(windowConfig.close)
  const canCheckOut =
    nowMin >= minutesOf(windowConfig.checkoutOpen) &&
    nowMin <= minutesOf(windowConfig.sessionClose)
  const isLateNow = nowMin > minutesOf(windowConfig.lateAfter)

  const value = {
    state,
    ...state,
    authority: state.profile?.authority || null,
    loading,
    hydrating: loading,
    now,
    nowMin,
    stats,
    windowConfig,
    unreadCount,
    todayRecord,
    hoursToday,
    canCheckIn,
    canCheckOut,
    isLateNow,
    login,
    register,
    requestOtp,
    verifyOtp,
    loginWithGoogle,
    loginWithPassword,
    changePassword,
    logout,
    scanCode,
    checkIn,
    checkOut,
    resetCheckIn,
    enqueueOfflineScan,
    syncOfflineQueue,
    saveDays,
    completeOnboarding,
    updateProfile,
    submitSatisfaction,
    overrideSchedule,
    refreshNotifications,
    markNotificationRead,
    markAllNotificationsRead,
    addRequest,
    withdrawRequest,
    requestDeviceRemoval,
    refreshInsights,
    refreshBreaksToday,
    startBreak,
    endBreak,
    refreshLogbooks,
    saveLogbook,
    refreshMe,
    refreshSupervisor,
    decide,
    manualEntry,
    rotateDisplay,
    showToast,
    toast,
    setToast,
  }

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useStore must be used inside StoreProvider')
  return ctx
}
