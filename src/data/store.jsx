import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  DAY_NAMES,
  QUEUE,
  REQUESTS,
  dayIndex,
  durationLabel,
  isoDate,
  minutesOf,
  seedRecords,
  seedRoster,
  time,
} from './seed.js'

const KEY = 'ias-demo-v1'

export const CLOCKS = {
  early: { label: '07:12', time: '07:12', hint: 'before the window' },
  morning: { label: '08:12', time: '08:12', hint: 'window open' },
  evening: { label: '16:42', time: '16:42', hint: 'check-out open' },
}

export const WINDOW = { open: '07:30', close: '09:30', checkout: '15:30', lateAfter: '08:15' }

export const USER = {
  name: 'Adaeze Okafor',
  firstName: 'Adaeze',
  email: 'adaeze@example.com',
  campus: 'Lagos Main',
  programme: 'Data & Analytics',
  initials: 'AO',
  device: 'Pixel 7a · Android 15',
}

function fresh() {
  const now = new Date()
  return {
    savedOn: isoDate(now),
    authed: false,
    onboarded: false,
    days: ['Mon', 'Thu'],
    today: { status: 'none', in: null, out: null },
    records: seedRecords(['Mon', 'Thu'], now),
    requests: REQUESTS,
    clock: 'morning',
    roster: seedRoster(),
    queue: QUEUE,
    profile: USER,
  }
}

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return fresh()
    const saved = JSON.parse(raw)
    if (saved.savedOn !== isoDate(new Date())) {
      const next = fresh()
      next.clock = saved.clock || 'morning'
      return next
    }
    return { ...fresh(), ...saved }
  } catch {
    return fresh()
  }
}

const Ctx = createContext(null)

export function StoreProvider({ children }) {
  const [state, setState] = useState(load)
  const [toast, setToast] = useState(null)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state))
    } catch {
      /* ignore quota errors */
    }
  }, [state])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])

  const showToast = useCallback((message) => setToast({ message, id: Date.now() }), [])

  const now = useMemo(() => {
    const d = new Date()
    const [h, m] = CLOCKS[state.clock].time.split(':').map(Number)
    d.setHours(h, m, 0, 0)
    return d
  }, [state.clock])

  const nowMin = now.getHours() * 60 + now.getMinutes()

  const setClock = (clock) => setState((s) => ({ ...s, clock }))

  const login = (email) => {
    setState((s) => ({ ...s, authed: true, email }))
  }

  const logout = () => {
    setState((s) => ({ ...s, authed: false }))
    showToast('Signed out')
  }

  const saveDays = (days) => setState((s) => ({ ...s, days }))

  const completeOnboarding = () => setState((s) => ({ ...s, onboarded: true }))

  const checkIn = () => {
    const at = time(now.getHours(), now.getMinutes())
    const late = nowMin > minutesOf(WINDOW.lateAfter)
    const record = {
      date: isoDate(now),
      in: at,
      out: null,
      status: late ? 'late' : 'present',
      campus: USER.campus,
      method: 'QR scan',
    }
    setState((s) => ({
      ...s,
      today: { status: 'in', in: at, out: null, late },
      records: [...s.records.filter((r) => r.date !== record.date), record],
    }))
    return { at, late }
  }

  const checkOut = () => {
    const at = time(now.getHours(), now.getMinutes())
    setState((s) => ({
      ...s,
      today: { ...s.today, status: 'out', out: at },
      records: s.records.map((r) =>
        r.date === isoDate(now) ? { ...r, out: at } : r,
      ),
    }))
    return at
  }

  const resetCheckIn = () => {
    setState((s) => ({
      ...s,
      today: { status: 'none', in: null, out: null },
      records: s.records.filter((r) => r.date !== isoDate(now)),
    }))
  }

  const addRequest = (request) => {
    setState((s) => ({
      ...s,
      requests: [
        {
          id: 'r' + Date.now(),
          status: 'open',
          ...request,
        },
        ...s.requests,
      ],
    }))
    showToast('Request sent to your supervisor')
  }

  const decide = (id, approve, reason, note) => {
    setState((s) => {
      const item = s.queue.find((q) => q.id === id)
      return {
        ...s,
        queue: s.queue.filter((q) => q.id !== id),
        roster: s.roster.map((p) =>
          item && p.id === item.personId
            ? approve
              ? { ...p, status: 'present', method: 'Manual', flag: '' }
              : p
            : p,
        ),
        decisions: [
          ...(s.decisions || []),
          { id, approve, reason, note, at: CLOCKS[s.clock].time },
        ],
      }
    })
    showToast(approve ? 'Entry approved' : 'Entry rejected')
  }

  const resetAll = () => {
    const next = fresh()
    setState(next)
    localStorage.removeItem(KEY)
    showToast('Demo reset')
  }

  const stats = useMemo(() => {
    const todayISO = isoDate(now)
    const monday = new Date(now)
    monday.setDate(now.getDate() - dayIndex(now))
    const mondayISO = isoDate(monday)
    const monthPrefix = todayISO.slice(0, 7)

    const counted = (r) => r.status === 'present' || r.status === 'late'
    const weekDone = state.records.filter((r) => r.date >= mondayISO && r.date <= todayISO && counted(r)).length
    const monthDone = state.records.filter((r) => r.date.startsWith(monthPrefix) && counted(r)).length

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
    ...state,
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
    logout,
    saveDays,
    completeOnboarding,
    checkIn,
    checkOut,
    resetCheckIn,
    addRequest,
    decide,
    resetAll,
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
