import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Field, Kpi, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { getAuthToken } from '../../lib/api.js'
import { SupervisorShell } from './Roster.jsx'

const EVENT_TYPES = [
  { key: 'all', label: 'All Types' },
  { key: 'hackathon', label: 'Hackathons', short: 'Hackathon', icon: 'zap', bg: '#e3eef0', fg: '#0e4d5c' },
  { key: 'conference', label: 'Conferences & Events', short: 'Conference', icon: 'users', bg: '#e8f0f7', fg: '#2b5d8a' },
  { key: 'workplace', label: 'Workplace', short: 'Workplace', icon: 'briefcase', bg: '#e7f2ec', fg: '#1f6f4a' },
  { key: 'occasion', label: 'Occasions', short: 'Occasion', icon: 'calendar', bg: '#f7ebd9', fg: '#8a5a14' },
  { key: 'workshop', label: 'Workshops', short: 'Workshop', icon: 'pen', bg: '#eef1f3', fg: '#2a3542' },
]

const TYPE_META = EVENT_TYPES.reduce((acc, item) => {
  if (item.key !== 'all') acc[item.key] = item
  return acc
}, {})

const DURATION_SPANS = [
  { key: 'all', label: 'All durations' },
  {
    key: 'short',
    label: 'Short',
    formLabel: 'Short (hours)',
    defaultSessions: '1',
    defaultDays: 0,
    bg: '#eef1f3',
    fg: '#2a3542',
  },
  {
    key: 'single_day',
    label: 'Single day',
    formLabel: 'Single day',
    defaultSessions: '1',
    defaultDays: 0,
    bg: '#e3eef0',
    fg: '#0e4d5c',
  },
  {
    key: 'multi_day',
    label: 'Multi-day',
    formLabel: 'Multi-day',
    defaultSessions: '3',
    defaultDays: 2,
    bg: '#e8f0f7',
    fg: '#2b5d8a',
  },
  {
    key: 'multi_week',
    label: 'Multi-week',
    formLabel: 'Multi-week',
    defaultSessions: '18',
    defaultDays: 20,
    bg: '#e7f2ec',
    fg: '#1f6f4a',
  },
  {
    key: 'multi_month',
    label: 'Multi-month',
    formLabel: 'Multi-month',
    defaultSessions: '32',
    defaultDays: 60,
    bg: '#f7ebd9',
    fg: '#8a5a14',
  },
]

const DURATION_META = DURATION_SPANS.reduce((acc, item) => {
  if (item.key !== 'all') acc[item.key] = item
  return acc
}, {})

const ATTENDEE_STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'checked_in', label: 'Checked In' },
  { key: 'checked_out', label: 'Checked Out' },
  { key: 'registered', label: 'Registered' },
]

const STANDARD_BADGES = ['VIP', 'Speaker', 'Hacker', 'Mentor', 'Staff', 'Guest']

function todayIso() {
  const d = new Date()
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  if (!m) return null
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function formatIsoDate(d) {
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function addDaysIso(iso, days) {
  const d = parseIsoDate(iso) || new Date()
  d.setDate(d.getDate() + days)
  return formatIsoDate(d)
}

function diffDaysIso(startIso, endIso) {
  const s = parseIsoDate(startIso)
  const e = parseIsoDate(endIso)
  if (!s || !e) return 0
  return Math.round((e.getTime() - s.getTime()) / 86400000)
}

function normalizeDurationSpan(raw, startDate, endDate, startTime, endTime) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (DURATION_META[s]) return s
  if (s === 'short_hours' || s === 'hours' || s === 'hourly') return 'short'
  if (s === 'single' || s === 'day' || s === 'one_day' || s === '1_day') return 'single_day'
  if (s === 'multiday' || s === 'days') return 'multi_day'
  if (s === 'multiweek' || s === 'weeks') return 'multi_week'
  if (s === 'multimonth' || s === 'months') return 'multi_month'

  const days = diffDaysIso(startDate, endDate)
  if (days >= 28) return 'multi_month'
  if (days >= 7) return 'multi_week'
  if (days >= 1) return 'multi_day'
  if (startTime && endTime) {
    const [sh, sm] = String(startTime).split(':').map(Number)
    const [eh, em] = String(endTime).split(':').map(Number)
    if (Number.isFinite(sh) && Number.isFinite(eh)) {
      const mins = eh * 60 + (em || 0) - (sh * 60 + (sm || 0))
      if (mins > 0 && mins <= 240) return 'short'
    }
  }
  return 'single_day'
}

function formatDateRange(startDate, endDate) {
  if (!startDate && !endDate) return '—'
  if (!endDate || startDate === endDate) return startDate || endDate
  return `${startDate} → ${endDate}`
}

function formatMinutesSpent(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0))
  const hours = Math.floor(total / 60)
  const mins = total % 60
  return `${hours}h ${mins}m`
}

function isEventRunningNow(ev) {
  if (!ev) return false
  if (['cancelled', 'archived', 'completed', 'ended'].includes(ev.status)) return false
  if (ev.isRunningNow === true || ev.isLive === true || ev.isActiveNow === true) return true
  const today = todayIso()
  const start = ev.startDate || ev.date || today
  const end = ev.endDate || start
  if (start <= today && today <= end) return true
  return (ev.activeNowCount || 0) > 0
}

function initialsFor(name) {
  return String(name || 'AT')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'AT'
}

function normalizeEventType(raw) {
  const t = String(raw || 'conference').trim().toLowerCase()
  if (TYPE_META[t]) return t
  if (t.includes('hack')) return 'hackathon'
  if (t.includes('workplace') || t.includes('office') || t.includes('shift') || t.includes('team')) return 'workplace'
  if (t.includes('occasion') || t.includes('gala') || t.includes('ceremony') || t.includes('wedding')) return 'occasion'
  if (t.includes('workshop') || t.includes('bootcamp') || t.includes('training')) return 'workshop'
  return 'conference'
}

function normalizeTracks(raw) {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t || '').trim()).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  }
  return []
}

function normalizeEvent(ev) {
  const type = normalizeEventType(ev.type || ev.category || ev.mode)
  const capacity = Number(ev.capacity ?? ev.maxCapacity ?? ev.max_capacity ?? 100) || 100
  const registered = Number(
    ev.registeredCount ?? ev.registered_count ?? ev.registered ?? ev.stats?.registered ?? ev.attendeeCount ?? 0,
  )
  const checkedIn = Number(
    ev.checkedInCount ?? ev.checked_in_count ?? ev.checkedIn ?? ev.stats?.checkedIn ?? ev.stats?.checked_in ?? 0,
  )
  const activeNowCount = Number(
    ev.activeNowCount ??
      ev.active_now_count ??
      ev.liveNowCount ??
      ev.currentlyCheckedIn ??
      ev.stats?.activeNow ??
      checkedIn,
  ) || 0
  const allowWalkIns =
    ev.allowWalkIns !== undefined
      ? Boolean(ev.allowWalkIns)
      : ev.allow_walk_ins !== undefined
        ? Boolean(ev.allow_walk_ins)
        : true

  const startDate = ev.startDate || ev.start_date || ev.date || ev.eventDate || ev.event_date || todayIso()
  const endDate = ev.endDate || ev.end_date || startDate
  const startTime = ev.startTime || ev.start_time || '09:00'
  const endTime = ev.endTime || ev.end_time || '17:00'
  const durationSpan = normalizeDurationSpan(
    ev.durationSpan || ev.duration_span || ev.span,
    startDate,
    endDate,
    startTime,
    endTime,
  )
  const durationLabel =
    ev.durationLabel || ev.duration_label || DURATION_META[durationSpan]?.label || 'Single day'
  const expectedSessions = Math.max(
    1,
    Number(ev.expectedSessions ?? ev.expected_sessions ?? ev.sessionsCount ?? 1) || 1,
  )
  const rawTargetHours = ev.targetHours ?? ev.target_hours ?? null
  const targetHours =
    rawTargetHours !== null && rawTargetHours !== undefined && rawTargetHours !== '' && Number.isFinite(Number(rawTargetHours))
      ? Number(rawTargetHours)
      : null

  return {
    ...ev,
    id: String(ev.id ?? ev.eventId ?? ev._id ?? ''),
    title: ev.title || ev.name || 'Untitled Event',
    type,
    venue: ev.venue || ev.location || ev.campus || 'Main Venue',
    date: startDate,
    startDate,
    endDate,
    startTime,
    endTime,
    durationSpan,
    durationLabel,
    expectedSessions,
    targetHours,
    capacity,
    registered: Math.max(registered, checkedIn, activeNowCount),
    checkedIn: Math.max(checkedIn, activeNowCount),
    activeNowCount,
    allowWalkIns,
    tracks: normalizeTracks(ev.tracks || ev.badges),
    joinCode: ev.joinCode || ev.join_code || ev.code || '',
    description: ev.description || '',
    status: String(ev.status || 'active').toLowerCase(),
  }
}

function normalizeAttendee(att) {
  const rawStatus = String(att.status || att.rsvpStatus || att.rsvp_status || '').toLowerCase()
  const checkedInAt = att.checkedInAt || att.checked_in_at || att.checkInTime || att.check_in_time || null
  const checkedOutAt = att.checkedOutAt || att.checked_out_at || att.checkOutTime || att.check_out_time || null
  const isCheckedIn =
    att.currentlyCheckedIn !== undefined
      ? Boolean(att.currentlyCheckedIn)
      : att.isActive !== undefined
        ? Boolean(att.isActive)
        : rawStatus === 'checked_in' || rawStatus === 'checked-in' || rawStatus === 'present' || rawStatus === 'active'
          ? true
          : rawStatus === 'checked_out' || rawStatus === 'checked-out' || rawStatus === 'completed' || rawStatus === 'registered'
            ? false
            : att.checkedIn !== undefined
              ? Boolean(att.checkedIn)
              : Boolean(att.checked_in || (checkedInAt && !checkedOutAt))

  const badge = att.track || att.badge || att.role || att.ticketType || 'Guest'
  const sessionsLen = Array.isArray(att.sessions) ? att.sessions.length : 0
  const rawSessions = att.sessionsAttended ?? att.sessions_attended ?? att.sessionCount ?? att.checkInCount
  const sessionsAttended =
    rawSessions !== undefined && rawSessions !== null
      ? Number(rawSessions) || 0
      : Math.max(sessionsLen, isCheckedIn || checkedOutAt ? 1 : 0)
  const totalMinutesSpent =
    Number(att.totalMinutesSpent ?? att.total_minutes_spent ?? att.minutesSpent ?? att.durationMinutes ?? 0) || 0

  return {
    ...att,
    id: String(att.id ?? att.attendeeId ?? att.userId ?? ''),
    name: att.name || att.fullName || att.walkInName || 'Attendee',
    email: att.email || att.walkInEmail || '',
    track: String(badge).trim() || 'Guest',
    passCode: att.passCode || att.pass_code || att.code || '',
    checkedIn: isCheckedIn,
    checkedInAt,
    checkedOutAt,
    rawStatus,
    rsvpStatus: isCheckedIn
      ? 'checked_in'
      : rawStatus === 'checked_out' || checkedOutAt || sessionsAttended > 0
        ? 'checked_out'
        : 'registered',
    sessionsAttended,
    totalMinutesSpent,
    isWalkIn: Boolean(att.isWalkIn || att.is_walk_in || att.walkIn),
  }
}

function formatCheckInTime(val) {
  if (!val) return '—'
  if (/^\d{1,2}:\d{2}/.test(String(val))) return String(val).slice(0, 5)
  const d = new Date(val)
  if (Number.isNaN(d.getTime())) return String(val)
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

async function authFetchJson(path, options = {}) {
  const token = getAuthToken()
  const headers = {
    Accept: 'application/json',
    ...(options.headers || {}),
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  const init = {
    method: options.method || 'GET',
    headers,
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  let res
  try {
    res = await fetch(path, init)
  } catch (networkErr) {
    const err = new Error('Unable to reach the server. Check your connection.')
    err.cause = networkErr
    throw err
  }

  const ct = res.headers.get('content-type') || ''
  let data = null
  if (ct.includes('application/json')) {
    data = await res.json().catch(() => null)
  } else {
    const text = await res.text().catch(() => '')
    data = text ? { message: text } : null
  }

  if (!res.ok) {
    throw new Error((data && (data.error || data.message)) || `Request failed (${res.status})`)
  }
  return data
}

function TypePill({ type }) {
  const meta = TYPE_META[type] || TYPE_META.conference
  return (
    <span
      className="badge"
      style={{
        background: meta.bg,
        color: meta.fg,
        border: '1px solid transparent',
        fontWeight: 600,
      }}
    >
      <Icon name={meta.icon} size={12} strokeWidth={2} />
      {meta.short}
    </span>
  )
}

function TrackBadge({ label }) {
  const norm = String(label || 'Guest').trim().toLowerCase()
  let bg = '#eef1f3'
  let fg = '#2a3542'
  if (norm === 'vip') {
    bg = '#f7ebd9'
    fg = '#8a5a14'
  } else if (norm === 'speaker') {
    bg = '#e8f0f7'
    fg = '#2b5d8a'
  } else if (norm === 'hacker') {
    bg = '#e3eef0'
    fg = '#0e4d5c'
  } else if (norm === 'mentor') {
    bg = '#e7f2ec'
    fg = '#1f6f4a'
  } else if (norm === 'staff') {
    bg = '#0b1f26'
    fg = '#ffffff'
  }
  return (
    <span
      className="badge"
      style={{
        background: bg,
        color: fg,
        border: '1px solid transparent',
        fontWeight: 600,
      }}
    >
      {label}
    </span>
  )
}

function DurationPill({ span, label }) {
  const meta = DURATION_META[span] || DURATION_META.single_day
  return (
    <span
      className="badge"
      style={{
        background: meta.bg,
        color: meta.fg,
        border: '1px solid transparent',
        fontWeight: 600,
      }}
    >
      <Icon name="clock" size={11} strokeWidth={2} />
      {label || meta.label}
    </span>
  )
}

function createInitialForm() {
  const today = todayIso()
  return {
    title: '',
    type: 'hackathon',
    durationSpan: 'single_day',
    venue: '',
    startDate: today,
    endDate: today,
    startTime: '09:00',
    endTime: '17:00',
    expectedSessions: '1',
    targetHours: '',
    capacity: '120',
    allowWalkIns: true,
    tracksText: 'Hacker, Mentor, Speaker, VIP, Staff, Guest',
    description: '',
  }
}

export function EventsManager() {
  const store = useStore()
  const { queue = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'

  const [events, setEvents] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [eventsError, setEventsError] = useState('')

  const [modeFilter, setModeFilter] = useState('all')
  const [durationFilter, setDurationFilter] = useState('all')
  const [eventSearch, setEventSearch] = useState('')
  const [selectedEventId, setSelectedEventId] = useState('')

  const [attendees, setAttendees] = useState([])
  const [loadingAttendees, setLoadingAttendees] = useState(false)
  const [attendeesError, setAttendeesError] = useState('')

  const [attendeeStatusFilter, setAttendeeStatusFilter] = useState('all')
  const [trackFilter, setTrackFilter] = useState('All')
  const [attendeeSearch, setAttendeeSearch] = useState('')

  // Quick check-in bar state
  const [checkInTab, setCheckInTab] = useState('passcode') // 'passcode' | 'walkin'
  const [passCodeInput, setPassCodeInput] = useState('')
  const [walkInName, setWalkInName] = useState('')
  const [walkInEmail, setWalkInEmail] = useState('')
  const [walkInTrack, setWalkInTrack] = useState('Guest')
  const [checkInBusy, setCheckInBusy] = useState(false)
  const [busyAttendeeId, setBusyAttendeeId] = useState(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [notice, setNotice] = useState(null) // { tone: 'info'|'warn'|'error', text: string }

  // Create event sheet state
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState(createInitialForm)
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState('')

  const notify = useCallback(
    (text, tone = 'info') => {
      setNotice({ text, tone })
      if (typeof store.showToast === 'function') {
        store.showToast(text)
      }
    },
    [store],
  )

  const loadEvents = useCallback(async () => {
    setLoadingEvents(true)
    setEventsError('')
    try {
      const data = await authFetchJson('/api/events')
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.events)
          ? data.events
          : Array.isArray(data?.items)
            ? data.items
            : []
      const normalized = rawList.map(normalizeEvent)
      setEvents(normalized)
      setSelectedEventId((prev) => {
        if (prev && normalized.some((e) => e.id === prev)) return prev
        return normalized[0]?.id || ''
      })
    } catch (err) {
      setEventsError(err.message || 'Could not load events.')
    } finally {
      setLoadingEvents(false)
    }
  }, [])

  const loadAttendees = useCallback(async (eventId) => {
    if (!eventId) {
      setAttendees([])
      return
    }
    setLoadingAttendees(true)
    setAttendeesError('')
    try {
      const data = await authFetchJson(`/api/events/${encodeURIComponent(eventId)}/attendees`)
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.attendees)
          ? data.attendees
          : Array.isArray(data?.items)
            ? data.items
            : []
      setAttendees(rawList.map(normalizeAttendee))
    } catch (err) {
      setAttendeesError(err.message || 'Could not load attendee roster.')
      setAttendees([])
    } finally {
      setLoadingAttendees(false)
    }
  }, [])

  useEffect(() => {
    loadEvents()
  }, [loadEvents])

  useEffect(() => {
    if (selectedEventId) {
      loadAttendees(selectedEventId)
    } else {
      setAttendees([])
    }
  }, [selectedEventId, loadAttendees])

  // Mode counts, duration counts & filtered events
  const modeCounts = useMemo(() => {
    const counts = { all: events.length, hackathon: 0, conference: 0, workplace: 0, occasion: 0, workshop: 0 }
    for (const ev of events) {
      if (counts[ev.type] !== undefined) counts[ev.type] += 1
    }
    return counts
  }, [events])

  const durationCounts = useMemo(() => {
    const counts = { all: 0, short: 0, single_day: 0, multi_day: 0, multi_week: 0, multi_month: 0 }
    for (const ev of events) {
      if (modeFilter !== 'all' && ev.type !== modeFilter) continue
      counts.all += 1
      if (counts[ev.durationSpan] !== undefined) counts[ev.durationSpan] += 1
    }
    return counts
  }, [events, modeFilter])

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase()
    return events.filter((ev) => {
      if (modeFilter !== 'all' && ev.type !== modeFilter) return false
      if (durationFilter !== 'all' && ev.durationSpan !== durationFilter) return false
      if (!q) return true
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.venue.toLowerCase().includes(q) ||
        ev.joinCode.toLowerCase().includes(q) ||
        ev.type.toLowerCase().includes(q) ||
        ev.durationLabel.toLowerCase().includes(q)
      )
    })
  }, [events, modeFilter, durationFilter, eventSearch])

  // Keep selectedEvent synced if filteredEvents changes
  useEffect(() => {
    if (filteredEvents.length > 0 && !filteredEvents.some((e) => e.id === selectedEventId)) {
      setSelectedEventId(filteredEvents[0].id)
    }
  }, [filteredEvents, selectedEventId])

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId],
  )

  // Summary KPIs across filtered events + global simultaneous active count
  const kpis = useMemo(() => {
    const scope = modeFilter === 'all' && durationFilter === 'all' ? events : filteredEvents
    const activeCount = scope.filter((e) => e.status !== 'cancelled' && e.status !== 'archived').length
    const runningNow = events.filter(isEventRunningNow)
    const simultaneousEventsCount = runningNow.length
    const simultaneousCheckedInCount = runningNow.reduce(
      (sum, ev) => sum + (ev.activeNowCount ?? ev.checkedIn ?? 0),
      0,
    )
    let totalRegistered = 0
    let totalCheckedIn = 0
    for (const ev of scope) {
      totalRegistered += ev.registered
      totalCheckedIn += ev.activeNowCount ?? ev.checkedIn
    }
    const avgTurnout = totalRegistered > 0 ? Math.round((totalCheckedIn / totalRegistered) * 100) : 0
    return {
      activeCount,
      simultaneousEventsCount,
      simultaneousCheckedInCount,
      totalRegistered,
      totalCheckedIn,
      avgTurnout,
    }
  }, [events, filteredEvents, modeFilter, durationFilter])

  // Live capacity calculations for selected event
  const liveStats = useMemo(() => {
    if (!selectedEvent) return { checkedIn: 0, registered: 0, capacity: 100, pct: 0 }
    const checkedInFromRoster = attendees.filter((a) => a.checkedIn).length
    const checkedIn = attendees.length > 0 ? checkedInFromRoster : selectedEvent.activeNowCount
    const registered = Math.max(attendees.length, selectedEvent.registered, checkedIn)
    const capacity = Math.max(selectedEvent.capacity, 1)
    const pct = Math.min(100, Math.round((checkedIn / capacity) * 100))
    return { checkedIn, registered, capacity, pct }
  }, [selectedEvent, attendees])

  // Available badge/track options for filter + walk-in selector
  const trackOptions = useMemo(() => {
    const set = new Set(STANDARD_BADGES)
    if (selectedEvent?.tracks) {
      selectedEvent.tracks.forEach((t) => set.add(t))
    }
    attendees.forEach((a) => {
      if (a.track) set.add(a.track)
    })
    return Array.from(set)
  }, [selectedEvent, attendees])

  const attendeeCounts = useMemo(() => {
    const checkedIn = attendees.filter((a) => a.checkedIn).length
    const checkedOut = attendees.filter((a) => !a.checkedIn && a.rsvpStatus === 'checked_out').length
    const registered = attendees.length - checkedIn - checkedOut
    return {
      all: attendees.length,
      checked_in: checkedIn,
      checked_out: checkedOut,
      registered,
    }
  }, [attendees])

  const visibleAttendees = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase()
    return attendees.filter((att) => {
      if (attendeeStatusFilter === 'checked_in' && !att.checkedIn) return false
      if (attendeeStatusFilter === 'checked_out' && (att.checkedIn || att.rsvpStatus !== 'checked_out')) return false
      if (attendeeStatusFilter === 'registered' && (att.checkedIn || att.rsvpStatus === 'checked_out')) return false
      if (trackFilter !== 'All' && att.track.toLowerCase() !== trackFilter.toLowerCase()) return false
      if (!q) return true
      return (
        att.name.toLowerCase().includes(q) ||
        att.email.toLowerCase().includes(q) ||
        att.passCode.toLowerCase().includes(q) ||
        att.track.toLowerCase().includes(q)
      )
    })
  }, [attendees, attendeeStatusFilter, trackFilter, attendeeSearch])

  const syncSelectedEventCounts = useCallback((eventId, nextAttendees, serverEvent) => {
    if (serverEvent) {
      const normalizedServer = normalizeEvent(serverEvent)
      setEvents((prev) => prev.map((ev) => (ev.id === eventId ? normalizedServer : ev)))
      return
    }
    const activeNow = nextAttendees.filter((a) => a.checkedIn).length
    const registered = nextAttendees.length
    setEvents((prev) =>
      prev.map((ev) =>
        ev.id === eventId
          ? {
              ...ev,
              activeNowCount: activeNow,
              checkedIn: activeNow,
              registered: Math.max(ev.registered, registered, activeNow),
            }
          : ev,
      ),
    )
  }, [])

  const handleDeskCheckIn = async (attendee) => {
    if (!selectedEvent || isAuditor) return
    setBusyAttendeeId(attendee.id)
    setNotice(null)
    try {
      const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/checkin`, {
        method: 'POST',
        body: { attendeeId: attendee.id },
      })
      const updated = res?.attendee ? normalizeAttendee(res.attendee) : null
      setAttendees((prev) => {
        const next = prev.map((a) => {
          if (a.id !== attendee.id) return a
          if (updated) return updated
          return {
            ...a,
            checkedIn: true,
            rsvpStatus: 'checked_in',
            rawStatus: 'checked_in',
            checkedInAt: new Date().toISOString(),
            checkedOutAt: null,
            sessionsAttended: (a.sessionsAttended || 0) + 1,
          }
        })
        syncSelectedEventCounts(selectedEvent.id, next, res?.event)
        return next
      })
      notify(`${attendee.name} checked in.`, 'info')
    } catch (err) {
      notify(err.message || 'Check-in action failed.', 'error')
    } finally {
      setBusyAttendeeId(null)
    }
  }

  const handleDeskCheckOut = async (attendee) => {
    if (!selectedEvent || isAuditor) return
    setBusyAttendeeId(attendee.id)
    setNotice(null)
    try {
      const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/checkout`, {
        method: 'POST',
        body: { attendeeId: attendee.id },
      })
      const updated = res?.attendee ? normalizeAttendee(res.attendee) : null
      setAttendees((prev) => {
        const next = prev.map((a) => {
          if (a.id !== attendee.id) return a
          if (updated) return updated
          const startMs = a.checkedInAt ? new Date(a.checkedInAt).getTime() : NaN
          const elapsedMins = Number.isFinite(startMs)
            ? Math.max(1, Math.round((Date.now() - startMs) / 60000))
            : 0
          return {
            ...a,
            checkedIn: false,
            rsvpStatus: 'checked_out',
            rawStatus: 'checked_out',
            checkedOutAt: new Date().toISOString(),
            totalMinutesSpent: (a.totalMinutesSpent || 0) + elapsedMins,
          }
        })
        syncSelectedEventCounts(selectedEvent.id, next, res?.event)
        return next
      })
      notify(`${attendee.name} checked out.`, 'info')
    } catch (err) {
      notify(err.message || 'Check-out action failed.', 'error')
    } finally {
      setBusyAttendeeId(null)
    }
  }

  const handlePassCodeCheckIn = async (e) => {
    e.preventDefault()
    if (!selectedEvent || isAuditor) return
    const code = passCodeInput.trim()
    if (!code) {
      notify('Enter or scan a pass code first.', 'warn')
      return
    }
    setCheckInBusy(true)
    setNotice(null)
    try {
      const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/checkin`, {
        method: 'POST',
        body: { passCode: code },
      })
      setPassCodeInput('')
      await loadAttendees(selectedEvent.id)
      await loadEvents()
      const who = res?.attendee?.name || code
      notify(`Checked in ${who} via pass code.`, 'info')
    } catch (err) {
      notify(err.message || `Pass code "${code}" could not be checked in.`, 'error')
    } finally {
      setCheckInBusy(false)
    }
  }

  const handleWalkInCheckIn = async (e) => {
    e.preventDefault()
    if (!selectedEvent || isAuditor) return
    const name = walkInName.trim()
    const email = walkInEmail.trim()
    if (!name) {
      notify('Enter the walk-in guest name.', 'warn')
      return
    }
    setCheckInBusy(true)
    setNotice(null)
    try {
      await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/checkin`, {
        method: 'POST',
        body: {
          walkInName: name,
          walkInEmail: email || undefined,
          track: walkInTrack || 'Guest',
        },
      })
      setWalkInName('')
      setWalkInEmail('')
      await loadAttendees(selectedEvent.id)
      await loadEvents()
      notify(`Walk-in guest ${name} (${walkInTrack}) checked in.`, 'info')
    } catch (err) {
      notify(err.message || 'Could not check in walk-in guest.', 'error')
    } finally {
      setCheckInBusy(false)
    }
  }

  const handleExportCsv = async () => {
    if (!selectedEvent) return
    setExportBusy(true)
    try {
      const token = getAuthToken()
      const res = await fetch(`/api/events/${encodeURIComponent(selectedEvent.id)}/export?format=csv`, {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) {
        const errText = await res.text().catch(() => '')
        throw new Error(errText || `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const disposition = res.headers.get('content-disposition') || ''
      const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)/i)
      const slug = selectedEvent.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'event'
      const filename = match
        ? decodeURIComponent(match[1].replace(/"/g, '').trim())
        : `${slug}-attendance.csv`

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify(`Exported ${filename}`, 'info')
    } catch (err) {
      notify(err.message || 'CSV export failed.', 'error')
    } finally {
      setExportBusy(false)
    }
  }

  const handleCopyJoinCode = async () => {
    if (!selectedEvent?.joinCode) return
    try {
      await navigator.clipboard.writeText(selectedEvent.joinCode)
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 1800)
      notify(`Copied join code ${selectedEvent.joinCode}`, 'info')
    } catch {
      notify(`Join code: ${selectedEvent.joinCode}`, 'info')
    }
  }

  const handleLaunchKiosk = () => {
    if (!selectedEvent) return
    const qs = new URLSearchParams({ event: selectedEvent.id })
    if (selectedEvent.joinCode) qs.set('code', selectedEvent.joinCode)
    navigate(`/kiosk?${qs.toString()}`)
  }

  const handleDurationSpanChange = (nextSpan) => {
    const meta = DURATION_META[nextSpan] || DURATION_META.single_day
    setCreateForm((prev) => {
      const start = prev.startDate || todayIso()
      const isSingle = nextSpan === 'short' || nextSpan === 'single_day'
      const nextEnd = isSingle ? start : addDaysIso(start, meta.defaultDays || 2)
      const presetValues = new Set(['1', '3', '18', '32', ''])
      const nextSessions = presetValues.has(String(prev.expectedSessions || ''))
        ? meta.defaultSessions
        : prev.expectedSessions
      return {
        ...prev,
        durationSpan: nextSpan,
        endDate: nextEnd,
        expectedSessions: nextSessions,
      }
    })
  }

  const handleStartDateChange = (nextStart) => {
    setCreateForm((prev) => {
      const isSingle = prev.durationSpan === 'short' || prev.durationSpan === 'single_day'
      const nextEnd = isSingle
        ? nextStart
        : prev.endDate && prev.endDate >= nextStart
          ? prev.endDate
          : nextStart
      return {
        ...prev,
        startDate: nextStart,
        endDate: nextEnd,
      }
    })
  }

  const handleCreateEvent = async (e) => {
    e.preventDefault()
    if (isAuditor) return
    setCreateError('')
    const title = createForm.title.trim()
    const venue = createForm.venue.trim()
    const capacity = Number(createForm.capacity)
    const startDate = createForm.startDate || todayIso()
    const isSingle = createForm.durationSpan === 'short' || createForm.durationSpan === 'single_day'
    const endDate = isSingle ? startDate : createForm.endDate || startDate
    const expectedSessions = Number(createForm.expectedSessions)
    const targetHoursRaw = String(createForm.targetHours ?? '').trim()
    const targetHours = targetHoursRaw ? Number(targetHoursRaw) : null

    if (!title) {
      setCreateError('Event title is required.')
      return
    }
    if (!venue) {
      setCreateError('Venue or location is required.')
      return
    }
    if (endDate < startDate) {
      setCreateError('End date cannot be earlier than start date.')
      return
    }
    if (!Number.isFinite(capacity) || capacity < 1) {
      setCreateError('Capacity must be a positive number.')
      return
    }
    if (!Number.isFinite(expectedSessions) || expectedSessions < 1) {
      setCreateError('Expected sessions must be at least 1.')
      return
    }
    if (targetHours !== null && (!Number.isFinite(targetHours) || targetHours <= 0)) {
      setCreateError('Target hours must be a positive number.')
      return
    }

    const tracks = createForm.tracksText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

    const spanMeta = DURATION_META[createForm.durationSpan] || DURATION_META.single_day

    setCreateBusy(true)
    try {
      const payload = {
        title,
        type: createForm.type,
        durationSpan: createForm.durationSpan,
        durationLabel: spanMeta.label,
        venue,
        date: startDate,
        startDate,
        endDate,
        startTime: createForm.startTime || '09:00',
        endTime: createForm.endTime || '17:00',
        expectedSessions: Math.round(expectedSessions),
        ...(targetHours !== null ? { targetHours } : {}),
        capacity,
        allowWalkIns: Boolean(createForm.allowWalkIns),
        tracks,
        description: createForm.description.trim(),
      }
      const created = await authFetchJson('/api/events', {
        method: 'POST',
        body: payload,
      })
      const createdEvent = normalizeEvent(created?.event || created || payload)
      setCreateOpen(false)
      setCreateForm(createInitialForm())
      await loadEvents()
      if (createdEvent.id) {
        setSelectedEventId(createdEvent.id)
      }
      notify(`Created "${createdEvent.title}"`, 'info')
    } catch (err) {
      setCreateError(err.message || 'Could not create event.')
    } finally {
      setCreateBusy(false)
    }
  }

  return (
    <SupervisorShell queueCount={queue.length} active="events">
      <PageHead
        eyebrow="Organizer Command Center"
        title="Events, Hackathons & Occasions"
        meta="Manage live check-ins, walk-in guests, pass codes, and attendance exports across every session type."
        actions={
          <>
            <Button
              variant="secondary"
              style={{ height: 40 }}
              onClick={() => {
                loadEvents()
                if (selectedEventId) loadAttendees(selectedEventId)
              }}
              disabled={loadingEvents}
            >
              <Icon name="refresh" size={16} />
              Refresh
            </Button>
            {!isAuditor && (
              <Button
                variant="primary"
                style={{ height: 40 }}
                onClick={() => {
                  setCreateError('')
                  setCreateForm(createInitialForm())
                  setCreateOpen(true)
                }}
              >
                <Icon name="plus" size={16} />
                Create Event / Session
              </Button>
            )}
          </>
        }
      />

      {/* Top Mode & Duration Filters */}
      <div className="stack stack-8 mb-16">
        <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="segmented" role="tablist" aria-label="Event type filter" style={{ flexWrap: 'wrap' }}>
            {EVENT_TYPES.map((mode) => (
              <button
                key={mode.key}
                type="button"
                role="tab"
                aria-selected={modeFilter === mode.key}
                className={modeFilter === mode.key ? 'is-active' : ''}
                onClick={() => setModeFilter(mode.key)}
              >
                {mode.label} ({modeCounts[mode.key] ?? 0})
              </button>
            ))}
          </div>

          <label className="search" style={{ width: 240, height: 40 }}>
            <Icon name="search" size={16} />
            <input
              placeholder="Search events, venue, code…"
              value={eventSearch}
              onChange={(e) => setEventSearch(e.target.value)}
              aria-label="Search events"
            />
          </label>
        </div>

        <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented" role="tablist" aria-label="Event duration filter" style={{ flexWrap: 'wrap' }}>
            {DURATION_SPANS.map((dur) => (
              <button
                key={dur.key}
                type="button"
                role="tab"
                aria-selected={durationFilter === dur.key}
                className={durationFilter === dur.key ? 'is-active' : ''}
                onClick={() => setDurationFilter(dur.key)}
              >
                {dur.label} ({durationCounts[dur.key] ?? 0})
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="kpi-row mb-16" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <div className="kpi">
          <div className="kpi__label">Active Simultaneously</div>
          <div className="kpi__value" style={{ color: 'var(--teal-600)' }}>
            {kpis.simultaneousEventsCount}
          </div>
          <div className="caption muted" style={{ marginTop: 2 }}>
            {kpis.simultaneousCheckedInCount} checked in across live events
          </div>
        </div>
        <Kpi label="Active Events" value={kpis.activeCount} />
        <Kpi label="Total Registered" value={kpis.totalRegistered} />
        <Kpi label="Live Checked In" value={kpis.totalCheckedIn} tone="present" />
        <Kpi
          label="Avg Turnout"
          value={`${kpis.avgTurnout}%`}
          tone={kpis.avgTurnout >= 70 ? 'present' : kpis.avgTurnout >= 40 ? 'late' : undefined}
        />
      </div>

      {eventsError && (
        <div className="inline-note inline-note--error mb-16">
          <Icon name="alert" size={16} />
          <span>{eventsError}</span>
        </div>
      )}

      {notice && (
        <div
          className={`inline-note inline-note--${notice.tone === 'error' ? 'error' : notice.tone === 'warn' ? 'warn' : 'info'} mb-16`}
          style={{ justifyContent: 'space-between', alignItems: 'center' }}
        >
          <div className="row row-8">
            <Icon name={notice.tone === 'error' ? 'alert' : 'checkCircle'} size={16} />
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {/* Main Split: Event List + Live Command Panel */}
      {loadingEvents && events.length === 0 ? (
        <div className="stack stack-12">
          <div className="skeleton" style={{ height: 140 }} />
          <div className="skeleton" style={{ height: 260 }} />
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="card">
          <Empty
            icon="calendar"
            title="No events or sessions found"
            body={
              modeFilter === 'all' && durationFilter === 'all' && !eventSearch
                ? 'Create your first hackathon, conference, workplace session, occasion, or workshop to start tracking live attendance.'
                : 'No events match your current type, duration, or search filters.'
            }
            action={
              !isAuditor ? (
                <Button
                  variant="primary"
                  className="mt-16"
                  onClick={() => {
                    setCreateError('')
                    setCreateForm(createInitialForm())
                    setCreateOpen(true)
                  }}
                >
                  <Icon name="plus" size={16} />
                  Create Event / Session
                </Button>
              ) : null
            }
          />
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(280px, 340px) minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Left Column: Event List */}
          <div className="stack stack-12">
            {filteredEvents.map((ev) => {
              const isSelected = ev.id === selectedEventId
              const pct = Math.min(100, Math.round((ev.activeNowCount / Math.max(ev.capacity, 1)) * 100))
              const dateRangeText = `${ev.startDate} → ${ev.endDate}`
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => {
                    setSelectedEventId(ev.id)
                    setAttendeeStatusFilter('all')
                    setTrackFilter('All')
                    setAttendeeSearch('')
                    setNotice(null)
                  }}
                  className="card card--flat"
                  style={{
                    textAlign: 'left',
                    width: '100%',
                    padding: 16,
                    borderColor: isSelected ? 'var(--teal-600)' : 'var(--line)',
                    background: isSelected ? 'var(--teal-100)' : 'var(--surface-card)',
                    boxShadow: isSelected ? '0 0 0 1px var(--teal-600)' : 'var(--shadow-1)',
                    transition: 'border-color 140ms ease, background 140ms ease',
                  }}
                >
                  <div className="row between mb-8" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div className="row row-6" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                      <TypePill type={ev.type} />
                      <DurationPill span={ev.durationSpan} label={ev.durationLabel} />
                    </div>
                    {ev.joinCode && (
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 'var(--radius-full)',
                          background: 'var(--white)',
                          border: '1px solid var(--line-strong)',
                          color: 'var(--ink-900)',
                        }}
                      >
                        {ev.joinCode}
                      </span>
                    )}
                  </div>

                  <div className="strong ink" style={{ fontSize: 15, lineHeight: '21px' }}>
                    {ev.title}
                  </div>
                  <div className="caption muted mt-4">
                    {ev.venue}
                  </div>
                  <div className="caption muted">
                    {dateRangeText} · {ev.startTime} – {ev.endTime}
                  </div>

                  {/* Live status & mini capacity bar */}
                  <div style={{ marginTop: 12 }}>
                    <div className="row between" style={{ fontSize: 12, marginBottom: 4, alignItems: 'center' }}>
                      <span
                        className="badge"
                        style={{
                          padding: '2px 8px',
                          fontSize: 11,
                          fontWeight: 600,
                          background: ev.activeNowCount > 0 ? 'var(--status-present-bg)' : 'var(--paper)',
                          color: ev.activeNowCount > 0 ? 'var(--status-present-fg)' : 'var(--text-secondary)',
                        }}
                      >
                        {ev.activeNowCount} live now
                      </span>
                      <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-900)' }}>
                        {ev.activeNowCount} / {ev.capacity}
                      </span>
                    </div>
                    <div
                      style={{
                        height: 6,
                        borderRadius: 'var(--radius-full)',
                        background: isSelected ? 'rgba(14, 77, 92, 0.16)' : 'var(--paper)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: '100%',
                          background: pct >= 95 ? 'var(--amber-500)' : 'var(--teal-600)',
                          borderRadius: 'var(--radius-full)',
                          transition: 'width 200ms ease',
                        }}
                      />
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Right Column: Selected Event Live Command Panel */}
          {selectedEvent ? (
            <div className="stack stack-16">
              {/* Command Header Card */}
              <section className="card card--flat stack stack-16">
                <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div className="stack stack-4" style={{ flex: '1 1 280px' }}>
                    <div className="row row-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                      <TypePill type={selectedEvent.type} />
                      <DurationPill span={selectedEvent.durationSpan} label={selectedEvent.durationLabel} />
                      <span
                        className="badge"
                        style={{
                          background: selectedEvent.activeNowCount > 0 ? 'var(--status-present-bg)' : 'var(--paper)',
                          color: selectedEvent.activeNowCount > 0 ? 'var(--status-present-fg)' : 'var(--text-secondary)',
                          fontWeight: 600,
                        }}
                      >
                        {selectedEvent.activeNowCount} live now
                      </span>
                      {selectedEvent.joinCode && (
                        <button
                          type="button"
                          onClick={handleCopyJoinCode}
                          title="Copy join code"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '3px 10px',
                            borderRadius: 'var(--radius-full)',
                            background: 'var(--ink-900)',
                            color: '#ffffff',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 12,
                            fontWeight: 600,
                            letterSpacing: '0.06em',
                          }}
                        >
                          <Icon name="qr" size={12} />
                          {selectedEvent.joinCode}
                          <span style={{ opacity: 0.72, fontFamily: 'var(--font-ui)', fontSize: 11 }}>
                            {copiedCode ? 'Copied' : 'Copy'}
                          </span>
                        </button>
                      )}
                      {selectedEvent.allowWalkIns && (
                        <span className="badge badge--present">Walk-ins Open</span>
                      )}
                    </div>

                    <h2 className="strong ink" style={{ fontSize: 20, marginTop: 4 }}>
                      {selectedEvent.title}
                    </h2>
                    <div className="caption muted">
                      {selectedEvent.venue} · {formatDateRange(selectedEvent.startDate, selectedEvent.endDate)} ·{' '}
                      {selectedEvent.startTime} – {selectedEvent.endTime} · {selectedEvent.expectedSessions}{' '}
                      {selectedEvent.expectedSessions === 1 ? 'session' : 'sessions'}
                      {selectedEvent.targetHours ? ` · ${selectedEvent.targetHours}h target` : ''}
                    </div>
                    {selectedEvent.description && (
                      <p className="body mt-4" style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: '20px' }}>
                        {selectedEvent.description}
                      </p>
                    )}
                  </div>

                  <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                    <Button
                      variant="secondary"
                      style={{ height: 38, fontSize: 13, padding: '0 14px' }}
                      onClick={handleExportCsv}
                      loading={exportBusy}
                    >
                      <Icon name="download" size={15} />
                      Export CSV
                    </Button>
                    <Button
                      variant="primary"
                      style={{ height: 38, fontSize: 13, padding: '0 14px' }}
                      onClick={handleLaunchKiosk}
                    >
                      <Icon name="monitor" size={15} />
                      Launch Event Kiosk
                    </Button>
                  </div>
                </div>

                {/* Live Capacity Bar */}
                <div
                  style={{
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="row between mb-8" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="row row-8" style={{ alignItems: 'baseline' }}>
                      <span className="strong ink" style={{ fontSize: 13 }}>
                        Live Capacity
                      </span>
                      <span className="caption muted">
                        {liveStats.registered} registered · {liveStats.pct}% filled
                      </span>
                    </div>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink-900)' }}>
                      {liveStats.checkedIn} / {liveStats.capacity}
                    </span>
                  </div>
                  <div
                    style={{
                      height: 10,
                      borderRadius: 'var(--radius-full)',
                      background: 'var(--white)',
                      border: '1px solid var(--line)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${liveStats.pct}%`,
                        height: '100%',
                        background:
                          liveStats.pct >= 100
                            ? 'var(--danger)'
                            : liveStats.pct >= 85
                              ? 'var(--amber-500)'
                              : 'var(--teal-600)',
                        borderRadius: 'var(--radius-full)',
                        transition: 'width 240ms ease',
                      }}
                    />
                  </div>
                </div>

                {/* Instant Check-In by Pass Code / Walk-In Bar */}
                {!isAuditor && (
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--line)',
                      background: 'var(--white)',
                    }}
                  >
                    <div className="row between mb-12" style={{ gap: 10, flexWrap: 'wrap' }}>
                      <div className="row row-8" style={{ alignItems: 'center' }}>
                        <Icon name="scan" size={16} />
                        <span className="strong ink" style={{ fontSize: 14 }}>
                          Instant Desk Check-In
                        </span>
                      </div>
                      <div className="segmented" role="tablist" aria-label="Check-in mode">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={checkInTab === 'passcode'}
                          className={checkInTab === 'passcode' ? 'is-active' : ''}
                          onClick={() => setCheckInTab('passcode')}
                        >
                          Pass Code
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={checkInTab === 'walkin'}
                          className={checkInTab === 'walkin' ? 'is-active' : ''}
                          onClick={() => setCheckInTab('walkin')}
                        >
                          Walk-In Guest
                        </button>
                      </div>
                    </div>

                    {checkInTab === 'passcode' ? (
                      <form onSubmit={handlePassCodeCheckIn} className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <input
                          className="input mono"
                          style={{ flex: '1 1 220px', height: 40 }}
                          placeholder="Scan or paste pass code (e.g. HACK-042)"
                          value={passCodeInput}
                          onChange={(e) => setPassCodeInput(e.target.value)}
                          aria-label="Attendee pass code"
                        />
                        <Button
                          type="submit"
                          variant="primary"
                          style={{ height: 40, padding: '0 18px' }}
                          loading={checkInBusy}
                        >
                          <Icon name="check" size={16} />
                          Check In Pass
                        </Button>
                      </form>
                    ) : (
                      <form onSubmit={handleWalkInCheckIn} className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          style={{ flex: '1 1 170px', height: 40 }}
                          placeholder="Guest / Hacker / Staff name *"
                          value={walkInName}
                          onChange={(e) => setWalkInName(e.target.value)}
                          aria-label="Walk-in full name"
                          required
                        />
                        <input
                          className="input"
                          type="email"
                          style={{ flex: '1 1 180px', height: 40 }}
                          placeholder="Email (optional)"
                          value={walkInEmail}
                          onChange={(e) => setWalkInEmail(e.target.value)}
                          aria-label="Walk-in email"
                        />
                        <select
                          className="select"
                          style={{ width: 132, height: 40 }}
                          value={walkInTrack}
                          onChange={(e) => setWalkInTrack(e.target.value)}
                          aria-label="Walk-in badge or track"
                        >
                          {trackOptions.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="submit"
                          variant="primary"
                          style={{ height: 40, padding: '0 16px' }}
                          loading={checkInBusy}
                          disabled={!selectedEvent.allowWalkIns}
                          title={!selectedEvent.allowWalkIns ? 'Walk-ins disabled for this event' : 'Check in walk-in guest'}
                        >
                          <Icon name="plus" size={16} />
                          Check In Walk-In
                        </Button>
                      </form>
                    )}
                  </div>
                )}
              </section>

              {/* Filterable Attendee Roster Card */}
              <section className="card card--flat stack stack-12">
                <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
                  <div className="segmented" role="tablist" aria-label="Attendee status filter">
                    {ATTENDEE_STATUS_TABS.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={attendeeStatusFilter === tab.key}
                        className={attendeeStatusFilter === tab.key ? 'is-active' : ''}
                        onClick={() => setAttendeeStatusFilter(tab.key)}
                      >
                        {tab.label} ({attendeeCounts[tab.key] ?? 0})
                      </button>
                    ))}
                  </div>

                  <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                    <select
                      className="select"
                      style={{ width: 150, height: 38 }}
                      value={trackFilter}
                      onChange={(e) => setTrackFilter(e.target.value)}
                      aria-label="Filter by badge or track"
                    >
                      <option value="All">All Badges</option>
                      {trackOptions.map((badge) => (
                        <option key={badge} value={badge}>
                          {badge}
                        </option>
                      ))}
                    </select>
                    <label className="search" style={{ width: 210, height: 38 }}>
                      <Icon name="search" size={15} />
                      <input
                        placeholder="Search attendee or pass…"
                        value={attendeeSearch}
                        onChange={(e) => setAttendeeSearch(e.target.value)}
                        aria-label="Search attendees"
                      />
                    </label>
                  </div>
                </div>

                {attendeesError && (
                  <div className="inline-note inline-note--warn">
                    <Icon name="alert" size={16} />
                    <span>{attendeesError}</span>
                  </div>
                )}

                {loadingAttendees && attendees.length === 0 ? (
                  <div className="stack stack-8">
                    <div className="skeleton" style={{ height: 48 }} />
                    <div className="skeleton" style={{ height: 48 }} />
                    <div className="skeleton" style={{ height: 48 }} />
                  </div>
                ) : visibleAttendees.length === 0 ? (
                  <Empty
                    icon="users"
                    title="No attendees match"
                    body={
                      attendees.length === 0
                        ? 'Attendees who RSVP or check in as walk-ins will appear here in real time.'
                        : 'Try clearing the badge filter or search text.'
                    }
                  />
                ) : (
                  <div className="table-wrap" style={{ overflowX: 'auto' }}>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Attendee</th>
                          <th>Track / Badge</th>
                          <th>Pass Code</th>
                          <th>Status</th>
                          <th className="num">Check-In</th>
                          <th className="num">Sessions</th>
                          <th className="num">Time Spent</th>
                          {!isAuditor && <th className="num">Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAttendees.map((att) => {
                          const isBusy = busyAttendeeId === att.id
                          const statusBadgeTone = att.checkedIn
                            ? 'present'
                            : att.rsvpStatus === 'checked_out'
                              ? 'manual'
                              : 'excused'
                          const statusLabel = att.checkedIn
                            ? 'Checked In'
                            : att.rsvpStatus === 'checked_out'
                              ? 'Checked Out'
                              : 'Registered'
                          return (
                            <tr key={att.id || `${att.name}-${att.passCode}`}>
                              <td>
                                <div className="who">
                                  <Avatar
                                    initials={initialsFor(att.name)}
                                    size={32}
                                    tone={att.checkedIn ? 'teal' : 'slate'}
                                  />
                                  <div>
                                    <strong>
                                      {att.name}
                                      {att.isWalkIn && (
                                        <span
                                          style={{
                                            marginLeft: 6,
                                            fontSize: 11,
                                            color: 'var(--amber-600)',
                                            fontWeight: 600,
                                          }}
                                        >
                                          Walk-in
                                        </span>
                                      )}
                                    </strong>
                                    <span>{att.email || 'No email provided'}</span>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <TrackBadge label={att.track} />
                              </td>
                              <td>
                                <span className="mono" style={{ fontSize: 12, color: 'var(--ink-900)' }}>
                                  {att.passCode || '—'}
                                </span>
                              </td>
                              <td>
                                <Badge status={statusBadgeTone}>{statusLabel}</Badge>
                              </td>
                              <td className="num">{formatCheckInTime(att.checkedInAt)}</td>
                              <td className="num mono">
                                {att.sessionsAttended} / {selectedEvent.expectedSessions}
                              </td>
                              <td className="num mono">{formatMinutesSpent(att.totalMinutesSpent)}</td>
                              {!isAuditor && (
                                <td className="num">
                                  {att.checkedIn ? (
                                    <Button
                                      variant="secondary"
                                      style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                                      loading={isBusy}
                                      disabled={Boolean(busyAttendeeId && !isBusy)}
                                      onClick={() => handleDeskCheckOut(att)}
                                    >
                                      <Icon name="logout" size={13} />
                                      Check Out
                                    </Button>
                                  ) : (
                                    <Button
                                      variant="primary"
                                      style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                                      loading={isBusy}
                                      disabled={Boolean(busyAttendeeId && !isBusy)}
                                      onClick={() => handleDeskCheckIn(att)}
                                    >
                                      <Icon name="check" size={13} />
                                      Check In
                                    </Button>
                                  )}
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          ) : null}
        </div>
      )}

      {/* Create Event / Session Sheet */}
      {createOpen && !isAuditor && (
        <Sheet
          title="Create Event / Session"
          onClose={() => setCreateOpen(false)}
          footer={
            <div className="row between" style={{ width: '100%', gap: 8 }}>
              <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={createBusy}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                form="create-event-form"
                loading={createBusy}
              >
                <Icon name="plus" size={16} />
                Create Event
              </Button>
            </div>
          }
        >
          <form id="create-event-form" onSubmit={handleCreateEvent} className="stack stack-12">
            {createError && (
              <div className="inline-note inline-note--error">
                <Icon name="alert" size={16} />
                <span>{createError}</span>
              </div>
            )}

            <Field label="Event / Session Title" id="ev-title">
              <input
                id="ev-title"
                className="input"
                placeholder="e.g. Global AI Buildathon 2026"
                value={createForm.title}
                onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
                required
              />
            </Field>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Type" id="ev-type">
                <select
                  id="ev-type"
                  className="select"
                  value={createForm.type}
                  onChange={(e) => setCreateForm((f) => ({ ...f, type: e.target.value }))}
                >
                  <option value="hackathon">Hackathon</option>
                  <option value="conference">Conference / Event</option>
                  <option value="workplace">Workplace Session</option>
                  <option value="occasion">Occasion / Ceremony</option>
                  <option value="workshop">Workshop</option>
                </select>
              </Field>

              <Field label="Duration Span" id="ev-duration-span">
                <select
                  id="ev-duration-span"
                  className="select"
                  value={createForm.durationSpan}
                  onChange={(e) => handleDurationSpanChange(e.target.value)}
                >
                  {DURATION_SPANS.filter((d) => d.key !== 'all').map((dur) => (
                    <option key={dur.key} value={dur.key}>
                      {dur.formLabel}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 12 }}>
              <Field label="Venue / Location" id="ev-venue">
                <input
                  id="ev-venue"
                  className="input"
                  placeholder="e.g. Main Auditorium, Lagos Hub"
                  value={createForm.venue}
                  onChange={(e) => setCreateForm((f) => ({ ...f, venue: e.target.value }))}
                  required
                />
              </Field>

              <Field label="Capacity" id="ev-capacity">
                <input
                  id="ev-capacity"
                  className="input"
                  type="number"
                  min={1}
                  max={50000}
                  value={createForm.capacity}
                  onChange={(e) => setCreateForm((f) => ({ ...f, capacity: e.target.value }))}
                  required
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Start Date" id="ev-start-date">
                <input
                  id="ev-start-date"
                  className="input"
                  type="date"
                  value={createForm.startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  required
                />
              </Field>

              <Field
                label="End Date"
                id="ev-end-date"
                hint={
                  createForm.durationSpan === 'short' || createForm.durationSpan === 'single_day'
                    ? 'Auto-synced to Start Date.'
                    : 'Adjustable across days, weeks, or months.'
                }
              >
                <input
                  id="ev-end-date"
                  className="input"
                  type="date"
                  min={createForm.startDate}
                  value={
                    createForm.durationSpan === 'short' || createForm.durationSpan === 'single_day'
                      ? createForm.startDate
                      : createForm.endDate
                  }
                  disabled={createForm.durationSpan === 'short' || createForm.durationSpan === 'single_day'}
                  onChange={(e) => setCreateForm((f) => ({ ...f, endDate: e.target.value }))}
                  required
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Start Time" id="ev-start">
                <input
                  id="ev-start"
                  className="input"
                  type="time"
                  value={createForm.startTime}
                  onChange={(e) => setCreateForm((f) => ({ ...f, startTime: e.target.value }))}
                  required
                />
              </Field>
              <Field label="End Time" id="ev-end">
                <input
                  id="ev-end"
                  className="input"
                  type="time"
                  value={createForm.endTime}
                  onChange={(e) => setCreateForm((f) => ({ ...f, endTime: e.target.value }))}
                  required
                />
              </Field>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field
                label="Expected Sessions"
                id="ev-expected-sessions"
                hint="e.g. 1, 3, 18, 32"
              >
                <input
                  id="ev-expected-sessions"
                  className="input"
                  type="number"
                  min={1}
                  max={500}
                  value={createForm.expectedSessions}
                  onChange={(e) => setCreateForm((f) => ({ ...f, expectedSessions: e.target.value }))}
                  required
                />
              </Field>

              <Field
                label="Target Hours (optional)"
                id="ev-target-hours"
                hint="Leave blank if untracked."
              >
                <input
                  id="ev-target-hours"
                  className="input"
                  type="number"
                  min={0.5}
                  step={0.5}
                  max={5000}
                  placeholder="Optional (e.g. 8, 40, 160)"
                  value={createForm.targetHours}
                  onChange={(e) => setCreateForm((f) => ({ ...f, targetHours: e.target.value }))}
                />
              </Field>
            </div>

            <Field
              label="Tracks / Badges (comma-separated)"
              id="ev-tracks"
              hint="Used for attendee tagging and walk-in badge assignment."
            >
              <input
                id="ev-tracks"
                className="input"
                value={createForm.tracksText}
                onChange={(e) => setCreateForm((f) => ({ ...f, tracksText: e.target.value }))}
              />
            </Field>

            <Field label="Description" id="ev-desc">
              <textarea
                id="ev-desc"
                className="textarea"
                rows={3}
                placeholder="Schedule highlights, check-in instructions, or organizer notes…"
                value={createForm.description}
                onChange={(e) => setCreateForm((f) => ({ ...f, description: e.target.value }))}
              />
            </Field>

            <label
              className="row row-8"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--paper)',
                border: '1px solid var(--line)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={createForm.allowWalkIns}
                onChange={(e) => setCreateForm((f) => ({ ...f, allowWalkIns: e.target.checked }))}
              />
              <span style={{ fontSize: 13, fontWeight: 500 }}>
                Allow walk-in guest check-in at the desk (no prior account required)
              </span>
            </label>
          </form>
        </Sheet>
      )}
    </SupervisorShell>
  )
}

export default EventsManager
