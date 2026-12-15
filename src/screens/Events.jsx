import { useCallback, useEffect, useMemo, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Button, Empty, Field, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import api, { getAuthToken } from '../lib/api.js'
import { parseISO, shortDate } from '../lib/format.js'

const FILTER_PILLS = [
  { id: 'all', label: 'All' },
  { id: 'hackathon', label: 'Hackathon' },
  { id: 'conference', label: 'Event / Summit' },
  { id: 'workplace', label: 'Workplace' },
  { id: 'occasion', label: 'Occasion' },
  { id: 'workshop', label: 'Workshop' },
]

const ROLE_BADGES = ['Participant', 'Hacker', 'Speaker', 'VIP', 'Staff', 'Guest']

const TYPE_META = {
  hackathon: {
    key: 'hackathon',
    label: 'Hackathon',
    bg: 'var(--teal-100)',
    fg: 'var(--teal-600)',
  },
  conference: {
    key: 'conference',
    label: 'Conference',
    bg: 'var(--status-excused-bg)',
    fg: 'var(--status-excused-fg)',
  },
  workplace: {
    key: 'workplace',
    label: 'Workplace',
    bg: 'var(--status-manual-bg)',
    fg: 'var(--status-manual-fg)',
  },
  occasion: {
    key: 'occasion',
    label: 'Occasion',
    bg: 'var(--amber-100)',
    fg: 'var(--amber-600)',
  },
  workshop: {
    key: 'workshop',
    label: 'Workshop',
    bg: 'var(--status-present-bg)',
    fg: 'var(--status-present-fg)',
  },
}

function resolveAuthToken() {
  if (typeof getAuthToken === 'function') {
    const t = getAuthToken()
    if (t) return t
  }
  if (typeof api?.getAuthToken === 'function') {
    const t = api.getAuthToken()
    if (t) return t
  }
  try {
    return localStorage.getItem('ias-auth-token') || ''
  } catch {
    return ''
  }
}

async function authedFetch(path, { method = 'GET', body } = {}) {
  const token = resolveAuthToken()
  const headers = {
    Accept: 'application/json',
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  const init = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let res
  try {
    res = await fetch(path, init)
  } catch (networkErr) {
    const err = new Error('Unable to reach the server. Check your connection.')
    err.status = 0
    err.code = 'NETWORK_ERROR'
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
    const message =
      (data && (data.error || data.message)) || `Request failed (${res.status})`
    const err = new Error(message)
    err.status = res.status
    err.code = data?.code || null
    err.data = data
    throw err
  }

  return data
}

function normalizeEventType(rawType) {
  const norm = String(rawType || 'conference')
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_')

  if (norm === 'hackathon' || norm === 'hack') return 'hackathon'
  if (
    norm === 'conference' ||
    norm === 'event' ||
    norm === 'summit' ||
    norm === 'event_summit'
  ) {
    return 'conference'
  }
  if (norm === 'workplace' || norm === 'office' || norm === 'shift') return 'workplace'
  if (
    norm === 'occasion' ||
    norm === 'ceremony' ||
    norm === 'gala' ||
    norm === 'celebration'
  ) {
    return 'occasion'
  }
  if (norm === 'workshop' || norm === 'training' || norm === 'seminar' || norm === 'bootcamp') {
    return 'workshop'
  }
  return 'conference'
}

function formatDateLabel(rawDate) {
  if (!rawDate) return ''
  const str = String(rawDate).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const d = parseISO(str.slice(0, 10))
    if (!Number.isNaN(d.getTime())) {
      return shortDate(d)
    }
  }
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
  }
  return str
}

function formatTimePart(raw) {
  if (!raw) return ''
  const str = String(raw).trim()
  if (/^\d{2}:\d{2}/.test(str)) return str.slice(0, 5)
  const parsed = new Date(str)
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  }
  return str
}

function formatDateTimeWindow(raw) {
  const datePart = formatDateLabel(raw.date || raw.startDate || raw.startsAt)
  const explicitWindow = raw.timeWindow || raw.window || ''
  if (explicitWindow) {
    return datePart ? `${datePart} · ${explicitWindow}` : explicitWindow
  }
  const start = formatTimePart(raw.startTime || raw.startsAt)
  const end = formatTimePart(raw.endTime || raw.endsAt)
  const timePart = start && end ? `${start} – ${end}` : start || end || ''
  if (datePart && timePart) return `${datePart} · ${timePart}`
  return datePart || timePart || 'Schedule TBA'
}

function normalizeRegistration(raw, eventId, eventCode, profile) {
  const nested =
    raw.myRegistration ||
    raw.registration ||
    raw.userRegistration ||
    (Array.isArray(raw.registrations) && profile?.id
      ? raw.registrations.find(
          (r) => r.userId === profile.id || r.personId === profile.id,
        )
      : null)

  const src = nested && typeof nested === 'object' ? nested : {}
  const statusRaw = String(
    src.status ||
      raw.registrationStatus ||
      raw.myStatus ||
      (src.checkedIn || src.checkedInAt || raw.checkedIn ? 'checked_in' : '') ||
      (raw.registered || raw.isRegistered ? 'registered' : ''),
  )
    .trim()
    .toLowerCase()

  const isCheckedIn =
    statusRaw === 'checked_in' ||
    statusRaw === 'checked-in' ||
    statusRaw === 'checkedin' ||
    statusRaw === 'attended' ||
    Boolean(src.checkedIn || src.checkedInAt || raw.checkedIn)

  const isRegistered =
    isCheckedIn ||
    statusRaw === 'registered' ||
    statusRaw === 'confirmed' ||
    statusRaw === 'rsvp' ||
    Boolean(nested && Object.keys(nested).length > 0) ||
    Boolean(raw.registered || raw.isRegistered)

  if (!isRegistered) return null

  const badgeType =
    src.badgeType || src.role || src.track || raw.badgeType || raw.myRole || 'Participant'
  const teamName = src.teamName || src.team || src.org || src.organization || ''
  const passCode =
    src.passCode ||
    src.code ||
    src.ticketCode ||
    raw.passCode ||
    `EVT-${String(eventCode || eventId || 'PASS').toUpperCase()}`

  const passPayload =
    src.passPayload ||
    src.qrPayload ||
    src.qrValue ||
    src.token ||
    raw.passPayload ||
    JSON.stringify({
      kind: 'event-pass',
      eventId,
      eventCode: eventCode || undefined,
      passCode,
      badgeType,
    })

  return {
    id: src.id || `reg-${eventId}`,
    status: isCheckedIn ? 'checked_in' : 'registered',
    isRegistered: true,
    isCheckedIn,
    checkedInAt: src.checkedInAt || raw.checkedInAt || null,
    registeredAt: src.registeredAt || src.createdAt || null,
    badgeType,
    teamName,
    passCode,
    passPayload: String(passPayload),
  }
}

function normalizeEvent(raw, profile) {
  const id = String(raw.id || raw.eventId || raw._id || '')
  const code = String(raw.code || raw.eventCode || raw.joinCode || '').trim()
  const typeKey = normalizeEventType(raw.type || raw.mode || raw.category)
  const typeMeta = TYPE_META[typeKey] || TYPE_META.conference

  const venueParts = [raw.venue || raw.location, raw.campus || raw.site]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
  const venueLabel =
    venueParts.length > 1 && venueParts[0].toLowerCase() === venueParts[1].toLowerCase()
      ? venueParts[0]
      : venueParts.join(' · ') || 'Campus Main Hall'

  const capacityRaw = raw.capacity ?? raw.maxCapacity
  const capacity =
    capacityRaw !== undefined && capacityRaw !== null && Number(capacityRaw) > 0
      ? Number(capacityRaw)
      : 0

  const checkedInCount = Math.max(
    0,
    Number(
      raw.checkedInCount ??
        raw.checkinsCount ??
        raw.checked_in_count ??
        raw.attendeesCheckedIn ??
        0,
    ) || 0,
  )

  const registeredCount = Math.max(
    checkedInCount,
    Number(raw.registeredCount ?? raw.registrationsCount ?? checkedInCount) || 0,
  )

  const registration = normalizeRegistration(raw, id, code, profile)

  return {
    id,
    code,
    typeKey,
    typeMeta,
    title: raw.title || raw.name || 'Untitled Event',
    description: raw.description || raw.summary || '',
    venueLabel,
    dateTimeLabel: formatDateTimeWindow(raw),
    capacity,
    checkedInCount,
    registeredCount,
    registration,
    raw,
  }
}

export function Events() {
  const { profile, showToast } = useStore()

  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [activeFilter, setActiveFilter] = useState('all')

  // Walk-in event code state
  const [walkInCode, setWalkInCode] = useState('')
  const [walkInBusy, setWalkInBusy] = useState(false)

  // Register / RSVP modal state
  const [rsvpEvent, setRsvpEvent] = useState(null)
  const [selectedBadge, setSelectedBadge] = useState('Participant')
  const [teamName, setTeamName] = useState('')
  const [registerBusy, setRegisterBusy] = useState(false)

  // QR Pass & Self Check-In modal state
  const [passEventId, setPassEventId] = useState(null)
  const [checkinBusyId, setCheckinBusyId] = useState(null)
  const [downloadingId, setDownloadingId] = useState(null)

  const loadEvents = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) setRefreshing(true)
      else setLoading(true)
      setError('')

      try {
        const res =
          typeof api?.getEvents === 'function'
            ? await api.getEvents()
            : await authedFetch('/api/events')

        const list = Array.isArray(res)
          ? res
          : res?.events || res?.items || res?.data || []

        setEvents(list.map((ev) => normalizeEvent(ev, profile)))
      } catch (err) {
        setError(err?.message || 'Could not load events right now.')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [profile],
  )

  useEffect(() => {
    loadEvents()
  }, [loadEvents])

  const filteredEvents = useMemo(() => {
    if (activeFilter === 'all') return events
    return events.filter((ev) => ev.typeKey === activeFilter)
  }, [events, activeFilter])

  const summaryCounts = useMemo(() => {
    let registered = 0
    let checkedIn = 0
    for (const ev of events) {
      if (ev.registration?.isCheckedIn) {
        checkedIn++
        registered++
      } else if (ev.registration?.isRegistered) {
        registered++
      }
    }
    return { total: events.length, registered, checkedIn }
  }, [events])

  const activePassEvent = useMemo(
    () => events.find((ev) => ev.id === passEventId) || null,
    [events, passEventId],
  )

  const applyServerUpdate = useCallback(
    (eventId, responsePayload, fallbackRegPatch = null) => {
      const updatedRaw = responsePayload?.event || null
      const regRaw = responsePayload?.registration || responsePayload?.myRegistration || null

      setEvents((prev) =>
        prev.map((ev) => {
          if (ev.id !== String(eventId)) return ev
          if (updatedRaw) {
            return normalizeEvent(
              {
                ...ev.raw,
                ...updatedRaw,
                registration: regRaw || updatedRaw.registration || ev.raw.registration,
              },
              profile,
            )
          }
          const nextReg = regRaw
            ? normalizeRegistration({ registration: regRaw }, ev.id, ev.code, profile)
            : fallbackRegPatch
              ? { ...(ev.registration || {}), ...fallbackRegPatch }
              : ev.registration
          const wasCheckedIn = Boolean(ev.registration?.isCheckedIn)
          const nowCheckedIn = Boolean(nextReg?.isCheckedIn)
          return {
            ...ev,
            checkedInCount:
              !wasCheckedIn && nowCheckedIn ? ev.checkedInCount + 1 : ev.checkedInCount,
            registeredCount:
              !ev.registration?.isRegistered && nextReg?.isRegistered
                ? ev.registeredCount + 1
                : ev.registeredCount,
            registration: nextReg,
          }
        }),
      )
    },
    [profile],
  )

  const callRegister = useCallback(async (eventId, payload) => {
    if (typeof api?.registerForEvent === 'function') {
      return api.registerForEvent(eventId, payload)
    }
    return authedFetch(`/api/events/${encodeURIComponent(eventId)}/register`, {
      method: 'POST',
      body: payload,
    })
  }, [])

  const callCheckin = useCallback(async (eventId, payload) => {
    if (typeof api?.checkinEvent === 'function') {
      return api.checkinEvent(eventId, payload)
    }
    return authedFetch(`/api/events/${encodeURIComponent(eventId)}/checkin`, {
      method: 'POST',
      body: payload,
    })
  }, [])

  const openRsvpModal = (ev) => {
    setRsvpEvent(ev)
    setSelectedBadge('Participant')
    setTeamName('')
  }

  const handleConfirmRegister = async (e) => {
    e?.preventDefault()
    if (!rsvpEvent || registerBusy) return
    setRegisterBusy(true)
    const target = rsvpEvent
    const payload = {
      badgeType: selectedBadge,
      role: selectedBadge,
      track: selectedBadge,
      teamName: teamName.trim() || undefined,
      organization: teamName.trim() || undefined,
    }
    try {
      const res = await callRegister(target.id, payload)
      const fallbackPassCode = `EVT-${String(target.code || target.id).toUpperCase()}`
      applyServerUpdate(target.id, res, {
        id: `reg-${target.id}`,
        status: 'registered',
        isRegistered: true,
        isCheckedIn: false,
        badgeType: selectedBadge,
        teamName: teamName.trim(),
        passCode: res?.passCode || fallbackPassCode,
        passPayload:
          res?.passPayload ||
          JSON.stringify({
            kind: 'event-pass',
            eventId: target.id,
            eventCode: target.code || undefined,
            passCode: res?.passCode || fallbackPassCode,
            badgeType: selectedBadge,
          }),
      })
      setRsvpEvent(null)
      showToast(`Registered for ${target.title}`)
      loadEvents({ silent: true })
    } catch (err) {
      showToast(err?.message || 'Could not complete registration')
    } finally {
      setRegisterBusy(false)
    }
  }

  const handleSelfCheckIn = async (ev) => {
    if (!ev || checkinBusyId) return
    setCheckinBusyId(ev.id)
    try {
      const res = await callCheckin(ev.id, {
        passCode: ev.registration?.passCode,
        code: ev.code || undefined,
        method: 'self_checkin',
      })
      applyServerUpdate(ev.id, res, {
        status: 'checked_in',
        isRegistered: true,
        isCheckedIn: true,
        checkedInAt: res?.checkedInAt || new Date().toISOString(),
      })
      showToast(`Checked in to ${ev.title}`)
      loadEvents({ silent: true })
    } catch (err) {
      showToast(err?.message || 'Could not check in right now')
    } finally {
      setCheckinBusyId(null)
    }
  }

  const handleWalkInJoin = async (e) => {
    e?.preventDefault()
    const cleanCode = walkInCode.trim().toUpperCase()
    if (!cleanCode) {
      showToast('Enter an event code (e.g. HACK26)')
      return
    }
    if (walkInBusy) return
    setWalkInBusy(true)

    try {
      const matched = events.find(
        (ev) =>
          ev.code.toUpperCase() === cleanCode ||
          ev.id.toUpperCase() === cleanCode,
      )

      if (matched) {
        if (matched.registration?.isCheckedIn) {
          showToast(`Already checked in to ${matched.title}`)
          setWalkInCode('')
          setPassEventId(matched.id)
          return
        }

        let regRes = null
        if (!matched.registration?.isRegistered) {
          regRes = await callRegister(matched.id, {
            code: cleanCode,
            badgeType: 'Participant',
            role: 'Participant',
            walkIn: true,
          })
        }

        const checkinRes = await callCheckin(matched.id, {
          code: cleanCode,
          passCode: regRes?.passCode || matched.registration?.passCode,
          method: 'walk_in',
          walkIn: true,
        })

        applyServerUpdate(matched.id, checkinRes || regRes, {
          id: `reg-${matched.id}`,
          status: 'checked_in',
          isRegistered: true,
          isCheckedIn: true,
          badgeType: matched.registration?.badgeType || 'Participant',
          passCode: regRes?.passCode || matched.registration?.passCode || `EVT-${cleanCode}`,
          passPayload:
            regRes?.passPayload ||
            matched.registration?.passPayload ||
            JSON.stringify({
              kind: 'event-pass',
              eventId: matched.id,
              eventCode: cleanCode,
              passCode: `EVT-${cleanCode}`,
              badgeType: 'Participant',
            }),
          checkedInAt: checkinRes?.checkedInAt || new Date().toISOString(),
        })

        setWalkInCode('')
        showToast(`Joined & checked in to ${matched.title}`)
        await loadEvents({ silent: true })
        setPassEventId(matched.id)
        return
      }

      // Event not in current list: attempt direct code check-in or register + check-in
      let res = null
      try {
        res = await callCheckin(cleanCode, { code: cleanCode, method: 'walk_in', walkIn: true })
      } catch (err) {
        if (err?.status === 404 || err?.status === 400) {
          const regRes = await callRegister(cleanCode, {
            code: cleanCode,
            badgeType: 'Participant',
            role: 'Participant',
            walkIn: true,
          })
          const targetId = regRes?.event?.id || regRes?.eventId || cleanCode
          res = await callCheckin(targetId, {
            code: cleanCode,
            passCode: regRes?.passCode,
            method: 'walk_in',
            walkIn: true,
          })
        } else {
          throw err
        }
      }

      setWalkInCode('')
      const joinedTitle = res?.event?.title || res?.title || cleanCode
      showToast(`Joined & checked in to ${joinedTitle}`)
      await loadEvents({ silent: true })
    } catch (err) {
      showToast(err?.message || `No event found for code ${cleanCode}`)
    } finally {
      setWalkInBusy(false)
    }
  }

  const handleDownloadCertificate = async (ev) => {
    if (!ev || downloadingId) return
    setDownloadingId(ev.id)
    try {
      const path = `/api/events/${encodeURIComponent(ev.id)}/certificate.pdf`
      const token = resolveAuthToken()
      const headers = { Accept: 'application/pdf, application/json;q=0.9, */*;q=0.8' }
      if (token) headers.Authorization = `Bearer ${token}`

      const res = await fetch(path, { method: 'GET', headers })
      if (!res.ok) {
        const ct = res.headers.get('content-type') || ''
        const errData = ct.includes('application/json')
          ? await res.json().catch(() => null)
          : null
        throw new Error(
          errData?.error || errData?.message || `Certificate download failed (${res.status})`,
        )
      }

      const blob = await res.blob()
      const disposition = res.headers.get('content-disposition') || ''
      const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)/i)
      const slug = String(ev.code || ev.id || 'event')
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
      const filename = match
        ? decodeURIComponent(match[1].replace(/"/g, '').trim())
        : `event-certificate-${slug}.pdf`

      const blobUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)

      showToast('Event certificate PDF downloaded')
    } catch (err) {
      showToast(err?.message || 'Could not download event certificate')
    } finally {
      setDownloadingId(null)
    }
  }

  return (
    <PhoneShell active="events">
      <div className="app-header">
        <div className="row row-8">
          <button
            type="button"
            className="btn btn--icon"
            onClick={() => navigate('/home')}
            aria-label="Back to home"
          >
            <Icon name="arrowLeft" size={20} />
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: 22, lineHeight: '26px' }}>
              Events &amp; Occasions
            </h1>
            <div className="caption muted">Hackathons, summits, workshops &amp; passes</div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--icon"
          onClick={() => loadEvents({ silent: true })}
          disabled={loading || refreshing}
          aria-label="Refresh events"
        >
          <Icon name="refresh" size={18} />
        </button>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        {/* Walk-In Event Code Card */}
        <section
          className="card"
          style={{ padding: 16, marginBottom: 16 }}
          aria-label="Walk-in event code"
        >
          <div className="row between" style={{ marginBottom: 6 }}>
            <span className="eyebrow">Walk-In Event Code</span>
            <span className="caption muted mono">Instant Join</span>
          </div>
          <p className="caption muted" style={{ marginBottom: 12 }}>
            Enter a code like <span className="mono ink">HACK26</span> to register and check in
            immediately.
          </p>
          <form onSubmit={handleWalkInJoin} className="row row-8">
            <input
              type="text"
              className="input mono"
              value={walkInCode}
              onChange={(e) => setWalkInCode(e.target.value.toUpperCase())}
              placeholder="e.g. HACK26"
              aria-label="Walk-in event code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              style={{ height: 44, letterSpacing: '0.06em', flex: 1 }}
            />
            <Button
              type="submit"
              variant="primary"
              loading={walkInBusy}
              disabled={!walkInCode.trim() || walkInBusy}
              style={{ height: 44, padding: '0 16px' }}
            >
              <Icon name="zap" size={16} />
              Join
            </Button>
          </form>
        </section>

        {/* Mode / Type Filter Pills */}
        <div
          role="tablist"
          aria-label="Event categories"
          style={{
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            paddingBottom: 6,
            marginBottom: 12,
            scrollbarWidth: 'none',
          }}
        >
          {FILTER_PILLS.map((pill) => {
            const active = activeFilter === pill.id
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFilter(pill.id)}
                style={{
                  flex: 'none',
                  height: 34,
                  padding: '0 14px',
                  borderRadius: 'var(--radius-full)',
                  fontSize: 13,
                  fontWeight: active ? 600 : 500,
                  border: active ? '1px solid var(--teal-600)' : '1px solid var(--line)',
                  background: active ? 'var(--teal-600)' : '#fff',
                  color: active ? '#fff' : 'var(--text-secondary)',
                  transition:
                    'background var(--duration-fast) var(--ease-standard), color var(--duration-fast) var(--ease-standard)',
                }}
              >
                {pill.label}
              </button>
            )
          })}
        </div>

        {/* Subtle status summary */}
        {!loading && events.length > 0 && (
          <div className="row between caption muted" style={{ marginBottom: 12, padding: '0 2px' }}>
            <span>
              {filteredEvents.length} {filteredEvents.length === 1 ? 'event' : 'events'}
            </span>
            <span className="mono">
              {summaryCounts.registered} registered · {summaryCounts.checkedIn} checked in
            </span>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="stack stack-12" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="card" style={{ padding: 18 }}>
                <div className="skeleton" style={{ width: '34%', height: 20, marginBottom: 12 }} />
                <div className="skeleton" style={{ width: '78%', height: 22, marginBottom: 8 }} />
                <div className="skeleton" style={{ width: '60%', height: 16, marginBottom: 16 }} />
                <div className="skeleton" style={{ width: '100%', height: 40 }} />
              </div>
            ))}
          </div>
        )}

        {/* Error State */}
        {!loading && error && events.length === 0 && (
          <div className="card" style={{ padding: 20 }}>
            <div className="inline-note inline-note--error" style={{ marginBottom: 14 }}>
              <Icon name="alert" size={16} />
              <span>{error}</span>
            </div>
            <Button variant="secondary" block onClick={() => loadEvents()}>
              Try again
            </Button>
          </div>
        )}

        {/* Empty State */}
        {!loading && !error && filteredEvents.length === 0 && (
          <Empty
            icon="calendar"
            title={activeFilter === 'all' ? 'No events scheduled' : 'No matching events'}
            body={
              activeFilter === 'all'
                ? 'Upcoming hackathons, summits, workshops, and workplace occasions will appear here.'
                : 'Try switching category filters or use a walk-in event code above.'
            }
            action={
              activeFilter !== 'all' ? (
                <Button variant="secondary" onClick={() => setActiveFilter('all')}>
                  Show all events
                </Button>
              ) : null
            }
          />
        )}

        {/* Event Cards */}
        {!loading && filteredEvents.length > 0 && (
          <div className="stack stack-12">
            {filteredEvents.map((ev) => {
              const reg = ev.registration
              const isCheckedIn = Boolean(reg?.isCheckedIn)
              const isRegistered = Boolean(reg?.isRegistered)
              const pct =
                ev.capacity > 0
                  ? Math.min(100, Math.round((ev.checkedInCount / ev.capacity) * 100))
                  : 0
              const isFull = ev.capacity > 0 && ev.checkedInCount >= ev.capacity
              const barColor =
                pct >= 100
                  ? 'var(--danger)'
                  : pct >= 85
                    ? 'var(--amber-500)'
                    : 'var(--teal-600)'

              return (
                <article
                  key={ev.id}
                  className="card"
                  style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
                >
                  {/* Card Top Row: Type badge + Code + Registration status */}
                  <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                      <span
                        className="badge"
                        style={{
                          background: ev.typeMeta.bg,
                          color: ev.typeMeta.fg,
                          fontWeight: 600,
                        }}
                      >
                        {ev.typeMeta.label}
                      </span>
                      {ev.code && (
                        <span
                          className="mono caption muted"
                          style={{
                            padding: '2px 7px',
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--line)',
                            background: 'var(--paper)',
                          }}
                        >
                          {ev.code}
                        </span>
                      )}
                    </div>

                    {isCheckedIn ? (
                      <span className="badge badge--present">
                        <Icon name="check" size={12} strokeWidth={2.2} />
                        Checked in
                      </span>
                    ) : isRegistered ? (
                      <span className="badge badge--excused">
                        <Icon name="qr" size={12} strokeWidth={2} />
                        Registered
                      </span>
                    ) : isFull ? (
                      <span className="badge badge--absent">Full</span>
                    ) : (
                      <span className="badge badge--manual">Open</span>
                    )}
                  </div>

                  {/* Title & Optional Summary */}
                  <div>
                    <h2
                      style={{
                        fontFamily: 'var(--font-display)',
                        fontSize: 18,
                        lineHeight: '24px',
                        fontWeight: 600,
                        color: 'var(--ink-900)',
                        letterSpacing: '-0.01em',
                      }}
                    >
                      {ev.title}
                    </h2>
                    {ev.description ? (
                      <p className="caption muted mt-4" style={{ lineHeight: '18px' }}>
                        {ev.description}
                      </p>
                    ) : null}
                  </div>

                  {/* Venue & Schedule Metadata */}
                  <div className="stack" style={{ gap: 6 }}>
                    <div className="row row-8 caption" style={{ color: 'var(--text-primary)' }}>
                      <Icon name="briefcase" size={14} style={{ color: 'var(--text-secondary)', flex: 'none' }} />
                      <span>{ev.venueLabel}</span>
                    </div>
                    <div className="row row-8 caption muted mono">
                      <Icon name="calendar" size={14} style={{ color: 'var(--text-secondary)', flex: 'none' }} />
                      <span>{ev.dateTimeLabel}</span>
                    </div>
                  </div>

                  {/* Live Capacity Progress Bar */}
                  <div
                    style={{
                      background: 'var(--paper)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 12px',
                    }}
                  >
                    <div className="row between caption" style={{ marginBottom: 6 }}>
                      <span className="muted" style={{ fontWeight: 500 }}>
                        Live Capacity
                      </span>
                      <span className="mono strong ink">
                        {ev.capacity > 0
                          ? `${ev.checkedInCount} / ${ev.capacity}`
                          : `${ev.checkedInCount} checked in`}
                      </span>
                    </div>
                    {ev.capacity > 0 && (
                      <div
                        role="progressbar"
                        aria-valuenow={ev.checkedInCount}
                        aria-valuemin={0}
                        aria-valuemax={ev.capacity}
                        aria-label={`${ev.checkedInCount} of ${ev.capacity} checked in`}
                        style={{
                          height: 6,
                          width: '100%',
                          background: '#fff',
                          border: '1px solid var(--line)',
                          borderRadius: 'var(--radius-full)',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${pct}%`,
                            background: barColor,
                            borderRadius: 'var(--radius-full)',
                            transition: 'width 240ms var(--ease-standard)',
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Card Actions */}
                  {!isRegistered && (
                    <Button
                      variant="primary"
                      block
                      disabled={isFull}
                      onClick={() => openRsvpModal(ev)}
                    >
                      {isFull ? 'Event Full' : 'Register / RSVP'}
                    </Button>
                  )}

                  {isRegistered && !isCheckedIn && (
                    <div className="row row-8">
                      <Button
                        variant="primary"
                        className="grow"
                        onClick={() => setPassEventId(ev.id)}
                      >
                        <Icon name="qr" size={17} />
                        Show My QR Pass
                      </Button>
                    </div>
                  )}

                  {isCheckedIn && (
                    <div className="row row-8">
                      <Button
                        variant="primary"
                        className="grow"
                        loading={downloadingId === ev.id}
                        onClick={() => handleDownloadCertificate(ev)}
                      >
                        <Icon name="download" size={16} />
                        Event Certificate PDF
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => setPassEventId(ev.id)}
                        aria-label={`View QR Pass for ${ev.title}`}
                        style={{ padding: '0 14px' }}
                      >
                        <Icon name="qr" size={16} />
                        Pass
                      </Button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* Register / RSVP Modal */}
      {rsvpEvent && (
        <Sheet
          title="Register / RSVP"
          onClose={() => {
            if (!registerBusy) setRsvpEvent(null)
          }}
        >
          <form onSubmit={handleConfirmRegister} className="stack stack-16">
            <div className="context-block">
              <div className="row between" style={{ gap: 8 }}>
                <span
                  className="badge"
                  style={{
                    background: rsvpEvent.typeMeta.bg,
                    color: rsvpEvent.typeMeta.fg,
                    fontWeight: 600,
                  }}
                >
                  {rsvpEvent.typeMeta.label}
                </span>
                {rsvpEvent.code && <span className="mono caption muted">{rsvpEvent.code}</span>}
              </div>
              <div className="strong ink" style={{ fontSize: 16 }}>
                {rsvpEvent.title}
              </div>
              <div className="caption muted">{rsvpEvent.venueLabel}</div>
              <div className="caption muted mono">{rsvpEvent.dateTimeLabel}</div>
            </div>

            <Field label="Track / Role Badge">
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                }}
              >
                {ROLE_BADGES.map((role) => {
                  const selected = selectedBadge === role
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setSelectedBadge(role)}
                      aria-pressed={selected}
                      style={{
                        height: 40,
                        padding: '0 10px',
                        borderRadius: 'var(--radius-md)',
                        fontSize: 13,
                        fontWeight: selected ? 600 : 500,
                        border: selected
                          ? '1.5px solid var(--teal-600)'
                          : '1px solid var(--line-strong)',
                        background: selected ? 'var(--teal-100)' : '#fff',
                        color: selected ? 'var(--teal-600)' : 'var(--ink-900)',
                        transition:
                          'border-color var(--duration-fast) var(--ease-standard), background var(--duration-fast) var(--ease-standard)',
                      }}
                    >
                      {role}
                    </button>
                  )
                })}
              </div>
            </Field>

            <Field
              label="Team or Organization (optional)"
              id="event-team-name"
              hint="Useful for hackathons, partner delegations, or group check-ins."
            >
              <input
                id="event-team-name"
                type="text"
                className="input"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="e.g. Team Northstar or Engineering"
                maxLength={80}
              />
            </Field>

            <div className="row row-8 mt-8">
              <Button
                type="button"
                variant="secondary"
                disabled={registerBusy}
                onClick={() => setRsvpEvent(null)}
                style={{ flex: 1 }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={registerBusy}
                style={{ flex: 2 }}
              >
                Confirm Registration
              </Button>
            </div>
          </form>
        </Sheet>
      )}

      {/* QR Pass & Quick Self Check-In Sheet */}
      {activePassEvent && activePassEvent.registration && (
        <Sheet
          title="My Event QR Pass"
          onClose={() => setPassEventId(null)}
        >
          <div className="stack stack-16">
            <div className="context-block">
              <div className="row between" style={{ gap: 8 }}>
                <span
                  className="badge"
                  style={{
                    background: activePassEvent.typeMeta.bg,
                    color: activePassEvent.typeMeta.fg,
                    fontWeight: 600,
                  }}
                >
                  {activePassEvent.typeMeta.label}
                </span>
                {activePassEvent.registration.isCheckedIn ? (
                  <span className="badge badge--present">
                    <Icon name="check" size={12} strokeWidth={2.2} />
                    Checked in
                  </span>
                ) : (
                  <span className="badge badge--excused">Registered</span>
                )}
              </div>
              <div className="subheading">{activePassEvent.title}</div>
              <div className="caption muted">
                {activePassEvent.venueLabel} · {activePassEvent.dateTimeLabel}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                padding: '20px 16px',
                background: '#fff',
                border: '1px solid var(--line)',
                borderRadius: 'var(--radius-lg)',
              }}
            >
              <QRCodeSVG
                value={activePassEvent.registration.passPayload}
                size={200}
                level="M"
                bgColor="#ffffff"
                fgColor="#0b1f26"
              />
              <div className="center">
                <div className="eyebrow" style={{ marginBottom: 4 }}>
                  Attendee Pass Code
                </div>
                <div
                  className="mono ink strong"
                  style={{ fontSize: 16, letterSpacing: '0.08em' }}
                >
                  {activePassEvent.registration.passCode}
                </div>
              </div>
            </div>

            <dl className="detail-list">
              <div>
                <dt>Attendee</dt>
                <dd>{profile?.name || 'Attendee'}</dd>
              </div>
              <div>
                <dt>Badge Type</dt>
                <dd>{activePassEvent.registration.badgeType}</dd>
              </div>
              {activePassEvent.registration.teamName ? (
                <div>
                  <dt>Team / Org</dt>
                  <dd>{activePassEvent.registration.teamName}</dd>
                </div>
              ) : null}
              <div>
                <dt>Event</dt>
                <dd>{activePassEvent.title}</dd>
              </div>
            </dl>

            {activePassEvent.registration.isCheckedIn ? (
              <div className="stack stack-12">
                <div className="inline-note inline-note--info">
                  <Icon name="checkCircle" size={16} />
                  <span>
                    You are checked in to this event. Your participation certificate is ready.
                  </span>
                </div>
                <Button
                  variant="primary"
                  block
                  loading={downloadingId === activePassEvent.id}
                  onClick={() => handleDownloadCertificate(activePassEvent)}
                >
                  <Icon name="download" size={18} />
                  Event Certificate PDF
                </Button>
              </div>
            ) : (
              <Button
                variant="primary"
                block
                loading={checkinBusyId === activePassEvent.id}
                onClick={() => handleSelfCheckIn(activePassEvent)}
              >
                <Icon name="checkCircle" size={18} />
                Quick Self Check-In
              </Button>
            )}
          </div>
        </Sheet>
      )}
    </PhoneShell>
  )
}

export default Events
