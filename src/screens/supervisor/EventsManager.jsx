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

const ATTENDEE_STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'checked_in', label: 'Checked In' },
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
  const allowWalkIns =
    ev.allowWalkIns !== undefined
      ? Boolean(ev.allowWalkIns)
      : ev.allow_walk_ins !== undefined
        ? Boolean(ev.allow_walk_ins)
        : true

  return {
    ...ev,
    id: String(ev.id ?? ev.eventId ?? ev._id ?? ''),
    title: ev.title || ev.name || 'Untitled Event',
    type,
    venue: ev.venue || ev.location || ev.campus || 'Main Venue',
    date: ev.date || ev.eventDate || ev.event_date || todayIso(),
    startTime: ev.startTime || ev.start_time || '09:00',
    endTime: ev.endTime || ev.end_time || '17:00',
    capacity,
    registered: Math.max(registered, checkedIn),
    checkedIn,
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
  const isCheckedIn = Boolean(
    att.checkedIn ||
      att.checked_in ||
      checkedInAt ||
      rawStatus === 'checked_in' ||
      rawStatus === 'checked-in' ||
      rawStatus === 'present',
  )
  const badge = att.track || att.badge || att.role || att.ticketType || 'Guest'
  return {
    ...att,
    id: String(att.id ?? att.attendeeId ?? att.userId ?? ''),
    name: att.name || att.fullName || att.walkInName || 'Attendee',
    email: att.email || att.walkInEmail || '',
    track: String(badge).trim() || 'Guest',
    passCode: att.passCode || att.pass_code || att.code || '',
    checkedIn: isCheckedIn,
    checkedInAt,
    rsvpStatus: isCheckedIn ? 'checked_in' : 'registered',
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

const INITIAL_FORM = {
  title: '',
  type: 'hackathon',
  venue: '',
  date: todayIso(),
  startTime: '09:00',
  endTime: '17:00',
  capacity: '120',
  allowWalkIns: true,
  tracksText: 'Hacker, Mentor, Speaker, VIP, Staff, Guest',
  description: '',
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
  const [createForm, setCreateForm] = useState(INITIAL_FORM)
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

  // Mode counts & filtered events
  const modeCounts = useMemo(() => {
    const counts = { all: events.length, hackathon: 0, conference: 0, workplace: 0, occasion: 0, workshop: 0 }
    for (const ev of events) {
      if (counts[ev.type] !== undefined) counts[ev.type] += 1
    }
    return counts
  }, [events])

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase()
    return events.filter((ev) => {
      if (modeFilter !== 'all' && ev.type !== modeFilter) return false
      if (!q) return true
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.venue.toLowerCase().includes(q) ||
        ev.joinCode.toLowerCase().includes(q) ||
        ev.type.toLowerCase().includes(q)
      )
    })
  }, [events, modeFilter, eventSearch])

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

  // Summary KPIs across filtered events (or all events when modeFilter === 'all')
  const kpis = useMemo(() => {
    const scope = modeFilter === 'all' ? events : filteredEvents
    const activeCount = scope.filter((e) => e.status !== 'cancelled' && e.status !== 'archived').length
    let totalRegistered = 0
    let totalCheckedIn = 0
    for (const ev of scope) {
      totalRegistered += ev.registered
      totalCheckedIn += ev.checkedIn
    }
    const avgTurnout = totalRegistered > 0 ? Math.round((totalCheckedIn / totalRegistered) * 100) : 0
    return {
      activeCount,
      totalRegistered,
      totalCheckedIn,
      avgTurnout,
    }
  }, [events, filteredEvents, modeFilter])

  // Live capacity calculations for selected event
  const liveStats = useMemo(() => {
    if (!selectedEvent) return { checkedIn: 0, registered: 0, capacity: 100, pct: 0 }
    const checkedInFromRoster = attendees.filter((a) => a.checkedIn).length
    const checkedIn = attendees.length > 0 ? checkedInFromRoster : selectedEvent.checkedIn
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
    return {
      all: attendees.length,
      checked_in: checkedIn,
      registered: attendees.length - checkedIn,
    }
  }, [attendees])

  const visibleAttendees = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase()
    return attendees.filter((att) => {
      if (attendeeStatusFilter === 'checked_in' && !att.checkedIn) return false
      if (attendeeStatusFilter === 'registered' && att.checkedIn) return false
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

  const syncSelectedEventCounts = useCallback((eventId, nextAttendees) => {
    const checkedIn = nextAttendees.filter((a) => a.checkedIn).length
    const registered = nextAttendees.length
    setEvents((prev) =>
      prev.map((ev) =>
        ev.id === eventId
          ? { ...ev, checkedIn, registered: Math.max(ev.registered, registered, checkedIn) }
          : ev,
      ),
    )
  }, [])

  const handleToggleCheckIn = async (attendee) => {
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
          const nextChecked = !a.checkedIn
          return {
            ...a,
            checkedIn: nextChecked,
            rsvpStatus: nextChecked ? 'checked_in' : 'registered',
            checkedInAt: nextChecked ? new Date().toISOString() : null,
          }
        })
        syncSelectedEventCounts(selectedEvent.id, next)
        return next
      })
      const nowChecked = updated ? updated.checkedIn : !attendee.checkedIn
      notify(
        nowChecked ? `${attendee.name} checked in.` : `${attendee.name} marked as registered.`,
        'info',
      )
    } catch (err) {
      notify(err.message || 'Check-in action failed.', 'error')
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

  const handleCreateEvent = async (e) => {
    e.preventDefault()
    if (isAuditor) return
    setCreateError('')
    const title = createForm.title.trim()
    const venue = createForm.venue.trim()
    const capacity = Number(createForm.capacity)
    if (!title) {
      setCreateError('Event title is required.')
      return
    }
    if (!venue) {
      setCreateError('Venue or location is required.')
      return
    }
    if (!Number.isFinite(capacity) || capacity < 1) {
      setCreateError('Capacity must be a positive number.')
      return
    }

    const tracks = createForm.tracksText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)

    setCreateBusy(true)
    try {
      const payload = {
        title,
        type: createForm.type,
        venue,
        date: createForm.date || todayIso(),
        startTime: createForm.startTime || '09:00',
        endTime: createForm.endTime || '17:00',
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
      setCreateForm(INITIAL_FORM)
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

      {/* Top Mode Filter */}
      <div className="row between mb-16" style={{ gap: 12, flexWrap: 'wrap' }}>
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

      {/* Summary KPI Strip */}
      <div className="kpi-row mb-16" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <Kpi label="Active Events" value={kpis.activeCount} />
        <Kpi label="Total Registered" value={kpis.totalRegistered} />
        <Kpi label="Total Checked In" value={kpis.totalCheckedIn} tone="present" />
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
              modeFilter === 'all' && !eventSearch
                ? 'Create your first hackathon, conference, workplace session, occasion, or workshop to start tracking live attendance.'
                : 'No events match your current type filter or search query.'
            }
            action={
              !isAuditor ? (
                <Button variant="primary" className="mt-16" onClick={() => setCreateOpen(true)}>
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
              const pct = Math.min(100, Math.round((ev.checkedIn / Math.max(ev.capacity, 1)) * 100))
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
                  <div className="row between mb-8" style={{ gap: 8, alignItems: 'center' }}>
                    <TypePill type={ev.type} />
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
                    {ev.venue} · {ev.date}
                  </div>
                  <div className="caption muted">
                    {ev.startTime} – {ev.endTime}
                  </div>

                  {/* Mini capacity bar */}
                  <div style={{ marginTop: 12 }}>
                    <div className="row between" style={{ fontSize: 12, marginBottom: 4 }}>
                      <span className="muted">Checked in</span>
                      <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-900)' }}>
                        {ev.checkedIn} / {ev.capacity}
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
                      {selectedEvent.venue} · {selectedEvent.date} · {selectedEvent.startTime} – {selectedEvent.endTime}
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
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Attendee</th>
                          <th>Track / Badge</th>
                          <th>Pass Code</th>
                          <th>Status</th>
                          <th className="num">Check-In</th>
                          {!isAuditor && <th className="num">Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAttendees.map((att) => {
                          const isBusy = busyAttendeeId === att.id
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
                                <Badge status={att.checkedIn ? 'present' : 'excused'}>
                                  {att.checkedIn ? 'Checked In' : 'Registered'}
                                </Badge>
                              </td>
                              <td className="num">{formatCheckInTime(att.checkedInAt)}</td>
                              {!isAuditor && (
                                <td className="num">
                                  <Button
                                    variant={att.checkedIn ? 'secondary' : 'primary'}
                                    style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                                    loading={isBusy}
                                    disabled={Boolean(busyAttendeeId && !isBusy)}
                                    onClick={() => handleToggleCheckIn(att)}
                                  >
                                    <Icon name={att.checkedIn ? 'checkCircle' : 'check'} size={13} />
                                    {att.checkedIn ? 'Checked In' : 'Check in'}
                                  </Button>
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

            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 12 }}>
              <Field label="Date" id="ev-date">
                <input
                  id="ev-date"
                  className="input"
                  type="date"
                  value={createForm.date}
                  onChange={(e) => setCreateForm((f) => ({ ...f, date: e.target.value }))}
                  required
                />
              </Field>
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
