import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  DAY_NAMES,
  dayIndex,
  durationLabel,
  isoDate,
  minutesOf,
} from './seed.js'
import api, { clearAuthToken, getAuthToken, setAuthToken } from '../lib/api.js'

const CLOCK_KEY = 'ias-clock-v1'

export const CLOCKS = {
  early: { label: '07:12', time: '07:12', hint: 'before the window' },
  morning: { label: '08:12', time: '08:12', hint: 'window open' },
  evening: { label: '16:42', time: '16:42', hint: 'check-out open' },
}

export const WINDOW = { open: '07:30', close: '09:30', checkout: '15:30', lateAfter: '08:15' }

export const USER = {
  id: 'p0',
  name: 'Adaeze Okafor',
  firstName: 'Adaeze',
  email: 'adaeze@example.com',
  campus: 'Lagos Main',
  programme: 'Data & Analytics',
  initials: 'AO',
  device: 'Pixel 7a · Android 15',
  role: 'internee',
  startedAt: '2026-10-06',
}

function loadClock() {
  try {
    const saved = localStorage.getItem(CLOCK_KEY)
    if (saved && CLOCKS[saved]) return saved
  } catch {
    /* ignore */
  }
  return 'morning'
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

function normalizeProfile(raw) {
  if (!raw) return USER
  const name = raw.name || raw.fullName || raw.email?.split('@')[0] || USER.name
  const firstName = raw.firstName || name.split(/\s+/)[0] || USER.firstName
  return {
    ...USER,
    ...raw,
    name,
    firstName,
    initials: raw.initials || deriveInitials(name),
    campus: raw.campus || USER.campus,
    programme: raw.programme || USER.programme,
    device: raw.device || raw.deviceName || USER.device,
    role: raw.role || 'internee',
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

function createInitialState() {
  return {
    authed: false,
    onboarded: false,
    pendingEmail: '',
    demoOtpCode: '',
    email: '',
    role: 'internee',
    profile: USER,
    days: ['Mon', 'Thu'],
    scheduleVersions: [],
    today: { status: 'none', in: null, out: null, late: false },
    records: [],
    requests: [],
    clock: loadClock(),
    roster: [],
    queue: [],
    decisions: [],
    displays: [],
    lastScanResult: null,
    authConfig: {
      googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID || '',
      googleEnabled: Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID),
      demoMode: true,
    },
  }
}

const Ctx = createContext(null)

export function StoreProvider({ children }) {
  const [state, setState] = useState(createInitialState)
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState(null)
  const clockRef = useRef(state.clock)
  clockRef.current = state.clock

  useEffect(() => {
    try {
      localStorage.setItem(CLOCK_KEY, state.clock)
    } catch {
      /* ignore */
    }
  }, [state.clock])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const showToast = useCallback((message) => {
    setToast({ message, id: Date.now() })
  }, [])

  const applyMyState = useCallback((data) => {
    if (!data) return
    setState((s) => {
      const profile = data.profile || data.user ? normalizeProfile(data.profile || data.user) : s.profile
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
      const onboarded =
        typeof data.onboarded === 'boolean'
          ? data.onboarded
          : typeof data.user?.onboarded === 'boolean'
            ? data.user.onboarded
            : s.onboarded
      return {
        ...s,
        profile,
        email: profile.email || s.email,
        role: profile.role || s.role,
        onboarded,
        days,
        scheduleVersions,
        today: data.today ? normalizeToday(data.today) : s.today,
        records: Array.isArray(data.records) ? data.records : s.records,
        requests: Array.isArray(data.requests) ? data.requests : s.requests,
      }
    })
  }, [])

  const refreshMe = useCallback(async () => {
    try {
      const myState = await api.getMyState()
      applyMyState(myState)
      return myState
    } catch (err) {
      if (err.status === 401) {
        clearAuthToken()
        setState((s) => ({ ...s, authed: false }))
      }
      return null
    }
  }, [applyMyState])

  const refreshSupervisor = useCallback(async () => {
    const [rosterRes, exceptionsRes, displaysRes] = await Promise.allSettled([
      api.getRoster(),
      api.getExceptions(),
      api.getDisplays(),
    ])

    setState((s) => {
      const next = { ...s }
      if (rosterRes.status === 'fulfilled' && rosterRes.value) {
        const val = rosterRes.value
        next.roster = Array.isArray(val) ? val : val.roster || val.items || s.roster
      }
      if (exceptionsRes.status === 'fulfilled' && exceptionsRes.value) {
        const val = exceptionsRes.value
        next.queue = Array.isArray(val) ? val : val.exceptions || val.queue || val.items || s.queue
        if (Array.isArray(val.decisions)) {
          next.decisions = val.decisions
        }
      }
      if (displaysRes.status === 'fulfilled' && displaysRes.value) {
        const val = displaysRes.value
        next.displays = Array.isArray(val) ? val : val.displays || val.items || s.displays
      }
      return next
    })
  }, [])

  const hydrateAfterAuth = useCallback(
    async (authResponse) => {
      const token = authResponse?.token || authResponse?.accessToken
      if (token) setAuthToken(token)

      const rawUser = authResponse?.user || authResponse?.profile || null
      if (rawUser) {
        const profile = normalizeProfile(rawUser)
        setState((s) => ({
          ...s,
          authed: true,
          pendingEmail: '',
          demoOtpCode: '',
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
        setState((s) => ({ ...s, authed: true, pendingEmail: '', demoOtpCode: '' }))
      }

      const nextRole = rawUser?.role || 'internee'
      const tasks = [refreshMe()]
      if (nextRole === 'supervisor' || nextRole === 'admin') {
        tasks.push(refreshSupervisor())
      }
      await Promise.allSettled(tasks)
    },
    [refreshMe, refreshSupervisor],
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
            },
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
          const profile = normalizeProfile(rawUser)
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
          const bootTasks = [refreshMe()]
          if (profile.role === 'supervisor' || profile.role === 'admin') {
            bootTasks.push(refreshSupervisor())
          }
          await Promise.allSettled(bootTasks)
        } catch (err) {
          if (!active) return
          if (err.status === 401 || err.status === 403) {
            clearAuthToken()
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
  }, [refreshMe, refreshSupervisor])

  /* Clock & time derived helpers */
  const now = useMemo(() => {
    const d = new Date()
    const entry = CLOCKS[state.clock] || CLOCKS.morning
    const [h, m] = entry.time.split(':').map(Number)
    d.setHours(h, m, 0, 0)
    return d
  }, [state.clock])

  const nowMin = now.getHours() * 60 + now.getMinutes()

  const setClock = useCallback((clock) => {
    if (!CLOCKS[clock]) return
    setState((s) => ({ ...s, clock }))
  }, [])

  /* ---------------- Auth Actions ---------------- */

  const requestOtp = useCallback(async (email) => {
    const cleaned = String(email || '').trim().toLowerCase()
    const res = await api.requestOtp(cleaned)
    setState((s) => ({
      ...s,
      // IMPORTANT: do NOT set authed: true here!
      pendingEmail: cleaned,
      email: cleaned,
      demoOtpCode: res?.demoCode || res?.code || '',
    }))
    return res
  }, [])

  const verifyOtp = useCallback(
    async (email, code) => {
      const targetEmail = String(email || state.pendingEmail || state.email || '')
        .trim()
        .toLowerCase()
      const res = await api.verifyOtp(targetEmail, String(code || '').trim())
      await hydrateAfterAuth(res)
      return res
    },
    [state.pendingEmail, state.email, hydrateAfterAuth],
  )

  const loginWithGoogle = useCallback(
    async (payload) => {
      const res = await api.loginWithGoogle(payload)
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
    setState((s) => ({
      ...createInitialState(),
      clock: s.clock,
      authConfig: s.authConfig,
    }))
    showToast('Signed out')
  }, [showToast])

  const switchRole = useCallback(
    async (role) => {
      const res = await api.switchRole(role)
      if (res?.token || res?.accessToken) {
        setAuthToken(res.token || res.accessToken)
      }
      const rawUser = res?.user || res?.profile
      setState((s) => ({
        ...s,
        authed: true,
        role: rawUser?.role || role,
        profile: rawUser ? normalizeProfile(rawUser) : { ...s.profile, role },
      }))
      await Promise.allSettled([refreshMe(), refreshSupervisor()])
      showToast(`Switched to ${role}`)
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  /* ---------------- Attendance & Internee Actions ---------------- */

  const scanCode = useCallback(
    async (payload = {}) => {
      const clockKey = payload.clock || clockRef.current || 'morning'
      const clockOverride = payload.clockOverride || CLOCKS[clockKey]?.time || CLOCKS.morning.time
      const body = {
        ...payload,
        clock: clockKey,
        clockOverride,
      }

      try {
        const res = await api.scanAttendance(body)
        setState((s) => ({
          ...s,
          lastScanResult: {
            ok: true,
            ...res,
          },
        }))
        await Promise.allSettled([refreshMe(), refreshSupervisor()])
        return res
      } catch (err) {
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
    [refreshMe, refreshSupervisor],
  )

  const checkIn = useCallback(
    async (payload = {}) => {
      const res = await scanCode({ mode: 'in', ...payload })
      return {
        at: res?.time || res?.at || res?.record?.in || CLOCKS[clockRef.current]?.time,
        late: Boolean(res?.late || res?.status === 'late'),
        ...res,
      }
    },
    [scanCode],
  )

  const checkOut = useCallback(
    async (payload = {}) => {
      const res = await scanCode({ mode: 'out', ...payload })
      return res?.time || res?.at || res?.record?.out || CLOCKS[clockRef.current]?.time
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
        days: Array.isArray(res?.days) ? res.days : days,
        scheduleVersions: Array.isArray(res?.scheduleVersions)
          ? res.scheduleVersions
          : Array.isArray(res?.versions)
            ? res.versions
            : s.scheduleVersions,
        onboarded: onboarding ? true : s.onboarded,
      }))
      await Promise.allSettled([refreshMe(), refreshSupervisor()])
      return res
    },
    [refreshMe, refreshSupervisor],
  )

  const completeOnboarding = useCallback(() => {
    setState((s) => ({ ...s, onboarded: true }))
  }, [])

  const addRequest = useCallback(
    async (req) => {
      const res = await api.createRequest(req)
      await Promise.allSettled([refreshMe(), refreshSupervisor()])
      showToast('Request sent to your supervisor')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  const withdrawRequest = useCallback(
    async (id) => {
      const res = await api.withdrawRequest(id)
      await Promise.allSettled([refreshMe(), refreshSupervisor()])
      showToast('Request withdrawn')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
  )

  const requestDeviceRemoval = useCallback(
    async (reason = '') => {
      const res = await api.requestDeviceRemoval(reason)
      await Promise.allSettled([refreshMe(), refreshSupervisor()])
      showToast('Removal request sent to your supervisor')
      return res
    },
    [refreshMe, refreshSupervisor, showToast],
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

  const rotateDisplay = useCallback(
    async (site) => {
      const res = await api.rotateDisplay(site)
      await refreshSupervisor()
      showToast('Display code rotated')
      return res
    },
    [refreshSupervisor, showToast],
  )

  /* ---------------- Demo Reset ---------------- */

  const reset = useCallback(async () => {
    try {
      await api.resetDemo()
    } catch {
      /* proceed with local reset even if server unreachable */
    }
    clearAuthToken()
    setState((s) => ({
      ...createInitialState(),
      clock: 'morning',
      authConfig: s.authConfig,
    }))
    showToast('Demo reset')
  }, [showToast])

  /* ---------------- Derived Stats ---------------- */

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

  const todayRecord = state.records.find((r) => r.date === isoDate(now))
  const hoursToday = todayRecord ? durationLabel(todayRecord.in, todayRecord.out) : null

  const canCheckIn = nowMin >= minutesOf(WINDOW.open) && nowMin <= minutesOf(WINDOW.close)
  const canCheckOut = nowMin >= minutesOf(WINDOW.checkout)
  const isLateNow = nowMin > minutesOf(WINDOW.lateAfter)

  const value = {
    state,
    ...state,
    loading,
    hydrating: loading,
    now,
    nowMin,
    stats,
    todayRecord,
    hoursToday,
    canCheckIn,
    canCheckOut,
    isLateNow,
    setClock,
    login,
    requestOtp,
    verifyOtp,
    loginWithGoogle,
    logout,
    switchRole,
    scanCode,
    checkIn,
    checkOut,
    resetCheckIn,
    saveDays,
    completeOnboarding,
    addRequest,
    withdrawRequest,
    requestDeviceRemoval,
    refreshMe,
    refreshSupervisor,
    decide,
    manualEntry,
    rotateDisplay,
    reset,
    resetAll: reset,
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
