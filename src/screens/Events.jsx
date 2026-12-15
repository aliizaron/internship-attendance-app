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
  { id: 'conference', label: 'Conference' },
  { id: 'workplace', label: 'Workplace' },
  { id: 'occasion', label: 'Occasion' },
  { id: 'workshop', label: 'Workshop' },
]

const DURATION_PILLS = [
  { id: 'all', label: 'All durations' },
  { id: 'short', label: 'Short (hrs)' },
  { id: 'single_day', label: 'Single day' },
  { id: 'multi_day', label: 'Multi-day' },
  { id: 'multi_week', label: 'Multi-week' },
  { id: 'multi_month', label: 'Multi-month' },
]

const DURATION_META = {
  short: {
    key: 'short',
    label: 'Short (hrs)',
    bg: '#eef6f7',
    fg: 'var(--teal-600)',
    border: '#cde1e5',
  },
  single_day: {
    key: 'single_day',
    label: 'Single day',
    bg: 'var(--status-manual-bg)',
    fg: 'var(--slate-700)',
    border: 'var(--line)',
  },
  multi_day: {
    key: 'multi_day',
    label: 'Multi-day',
    bg: 'var(--status-excused-bg)',
    fg: 'var(--status-excused-fg)',
    border: '#cddff0',
  },
  multi_week: {
    key: 'multi_week',
    label: 'Multi-week',
    bg: 'var(--amber-100)',
    fg: 'var(--amber-600)',
    border: '#ecd7b6',
  },
  multi_month: {
    key: 'multi_month',
    label: 'Multi-month',
    bg: '#f1eaf8',
    fg: '#5b3a82',
    border: '#dfd2ee',
  },
}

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

function parseClockMinutes(raw) {
  const match = String(raw || '')
    .trim()
    .match(/^(\d{1,2}):(\d{2})/)
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

function diffDaysInclusive(startStr, endStr) {
  if (!startStr || !endStr) return 1
  const a = parseISO(String(startStr).slice(0, 10))
  const b = parseISO(String(endStr).slice(0, 10))
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 1
  const diff = Math.round((b.getTime() - a.getTime()) / 86400000)
  return Math.max(1, diff + 1)
}

function normalizeDurationType(raw) {
  const explicit = String(
    raw.durationType || raw.duration_type || raw.durationCategory || '',
  )
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')

  if (explicit === 'short' || explicit === 'hours' || explicit === 'hourly' || explicit === 'short_hours') {
    return 'short'
  }
  if (explicit === 'single_day' || explicit === 'day' || explicit === '1_day' || explicit === 'one_day') {
    return 'single_day'
  }
  if (explicit === 'multi_day' || explicit === 'days') {
    return 'multi_day'
  }
  if (explicit === 'multi_week' || explicit === 'weeks') {
    return 'multi_week'
  }
  if (explicit === 'multi_month' || explicit === 'months') {
    return 'multi_month'
  }

  const startDate = raw.startDate || raw.date || ''
  const endDate = raw.endDate || ''
  if (startDate && endDate && String(startDate).slice(0, 10) !== String(endDate).slice(0, 10)) {
    const days = diffDaysInclusive(startDate, endDate)
    if (days >= 28) return 'multi_month'
    if (days >= 7) return 'multi_week'
    return 'multi_day'
  }

  const startMin = parseClockMinutes(raw.startTime)
  const endMin = parseClockMinutes(raw.endTime)
  if (startMin !== null && endMin !== null && endMin > startMin) {
    const hrs = (endMin - startMin) / 60
    if (hrs <= 4) return 'short'
  }
  return 'single_day'
}

function deriveDurationLabel(raw, durationType) {
  const explicit = String(raw.durationLabel || raw.duration_label || '').trim()
  if (explicit) return explicit

  const startDate = raw.startDate || raw.date || ''
  const endDate = raw.endDate || ''
  if (startDate && endDate && String(startDate).slice(0, 10) !== String(endDate).slice(0, 10)) {
    const days = diffDaysInclusive(startDate, endDate)
    if (durationType === 'multi_month' || days >= 28) {
      const months = Math.max(1, Math.round(days / 30))
      return `${months} ${months === 1 ? 'month' : 'months'}`
    }
    if (durationType === 'multi_week' || days >= 7) {
      const weeks = Math.max(1, Math.round(days / 7))
      return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`
    }
    return `${days} days`
  }

  if (durationType === 'short') {
    const startMin = parseClockMinutes(raw.startTime)
    const endMin = parseClockMinutes(raw.endTime)
    if (startMin !== null && endMin !== null && endMin > startMin) {
      const hrs = Math.round(((endMin - startMin) / 60) * 10) / 10
      return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} · Short`
    }
    return 'Short (hrs)'
  }

  return DURATION_META[durationType]?.label || 'Single day'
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
  const startRaw = raw.startDate || raw.date || raw.startsAt
  const endRaw = raw.endDate || ''
  const startDay = startRaw ? String(startRaw).slice(0, 10) : ''
  const endDay = endRaw ? String(endRaw).slice(0, 10) : ''
  const isRange = Boolean(startDay && endDay && startDay !== endDay)

  const datePart = isRange
    ? `${formatDateLabel(startRaw)} → ${formatDateLabel(endRaw)}`
    : formatDateLabel(startRaw)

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

function formatElapsed(isoStart, nowMs) {
  if (!isoStart) return '00:00'
  const startMs = new Date(isoStart).getTime()
  if (Number.isNaN(startMs)) return '00:00'
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000))
  const hrs = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const pad = (n) => String(n).padStart(2, '0')
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

function getLiveElapsedMinutes(activeSession, nowMs) {
  if (!activeSession?.checkInAt) return 0
  const startMs = new Date(activeSession.checkInAt).getTime()
  if (Number.isNaN(startMs)) return 0
  return Math.max(0, (nowMs - startMs) / 60000)
}

function formatHoursDecimal(minutes) {
  return (Math.max(0, Number(minutes) || 0) / 60).toFixed(1)
}

function formatDurationMinutes(minutes) {
  const m = Math.max(0, Number(minutes) || 0)
  if (m < 1) return '< 1 min'
  const rounded = Math.round(m)
  if (rounded < 60) return `${rounded} min`
  const hrs = Math.floor(rounded / 60)
  const rem = rounded % 60
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`
}

function normalizeSession(s, idx) {
  if (!s || typeof s !== 'object') return null
  const checkInAt = s.checkInAt || s.checkedInAt || s.startedAt || null
  const checkOutAt = s.checkOutAt || s.checkedOutAt || s.endedAt || null
  const date = s.date || (checkInAt ? String(checkInAt).slice(0, 10) : '')
  const durationMinutes =
    s.durationMinutes !== undefined && s.durationMinutes !== null
      ? Number(s.durationMinutes) || 0
      : null
  return {
    id: s.id || `sess-${idx}-${checkInAt || 'open'}`,
    date,
    checkInAt,
    checkOutAt,
    durationMinutes,
    isActive: !checkOutAt,
  }
}

function formatCadenceLabel(rawCadence) {
  const norm = String(rawCadence || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (!norm) return ''
  if (norm === 'once' || norm === 'once_per_event' || norm === 'single') return 'Once per event'
  if (norm === 'daily') return 'Daily'
  if (norm === 'per_session' || norm === 'session') return 'Per session'
  if (norm === 'weekly') return 'Weekly'
  if (norm === 'monthly') return 'Monthly'
  if (norm === 'hourly') return 'Hourly'
  if (norm === 'continuous' || norm === 'open') return 'Continuous'
  const spaced = String(rawCadence).trim().replace(/[_-]+/g, ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function formatLateAfterLabel(val) {
  if (val === undefined || val === null || val === '') return ''
  const str = String(val).trim()
  if (!str) return ''
  if (str.includes(':')) return `Late after ${str}`
  if (/^\d+$/.test(str)) {
    const mins = Number(str)
    return `Late after ${mins}m`
  }
  return `Late after ${str}`
}

function normalizeIntervalConfig(raw) {
  const cfg = raw?.intervalConfig || raw?.interval_config
  if (!cfg || typeof cfg !== 'object') return null

  const cadenceRaw = cfg.cadence || cfg.frequency || cfg.schedule || cfg.interval || ''
  const cadence = cadenceRaw ? formatCadenceLabel(cadenceRaw) : ''
  const checkInOpen = formatTimePart(cfg.checkInOpen || cfg.openTime || cfg.windowStart || '')
  const checkInClose = formatTimePart(cfg.checkInClose || cfg.closeTime || cfg.windowEnd || '')
  const windowLabel =
    checkInOpen && checkInClose
      ? `${checkInOpen}–${checkInClose}`
      : checkInOpen
        ? `Opens ${checkInOpen}`
        : checkInClose
          ? `Closes ${checkInClose}`
          : ''

  const lateRaw = cfg.lateAfterMinutes ?? cfg.lateAfter ?? cfg.graceMinutes ?? cfg.lateMinutes
  const lateLabel =
    lateRaw !== undefined && lateRaw !== null && lateRaw !== ''
      ? formatLateAfterLabel(lateRaw)
      : ''

  const qrRotateRaw =
    cfg.qrRotateSeconds ??
    cfg.qrRotationSeconds ??
    cfg.qrRotationSec ??
    cfg.qrIntervalSeconds ??
    cfg.rotateSeconds
  const qrRotateSec =
    qrRotateRaw !== undefined && qrRotateRaw !== null && Number(qrRotateRaw) > 0
      ? Math.round(Number(qrRotateRaw))
      : 0
  const qrLabel = qrRotateSec > 0 ? `QR rotates every ${qrRotateSec}s` : ''

  if (!cadence && !windowLabel && !lateLabel && !qrLabel) return null

  return {
    cadence,
    checkInOpen,
    checkInClose,
    windowLabel,
    lateLabel,
    qrRotateSec,
    qrLabel,
  }
}

function normalizeStaffInfo(raw) {
  const staffList = Array.isArray(raw?.staff)
    ? raw.staff.filter((s) => s && typeof s === 'object')
    : []
  const exactAdmins = staffList.filter(
    (s) => String(s.role || s.staffRole || '').trim().toLowerCase() === 'event_admin',
  )
  const fallbackAdmins = staffList.filter((s) => {
    const r = String(s.role || s.staffRole || '').trim().toLowerCase()
    return r === 'admin' || r === 'lead_organizer' || r === 'organizer'
  })
  const lead = exactAdmins[0] || fallbackAdmins[0] || staffList[0] || null
  const leadAdminName = lead
    ? String(lead.name || lead.fullName || lead.email || '').trim()
    : String(raw?.leadAdmin || raw?.organizerName || raw?.organizer || '').trim()
  const extraStaffCount = Math.max(0, staffList.length - (lead ? 1 : 0))
  return {
    staff: staffList,
    leadAdminName,
    extraStaffCount,
  }
}

function normalizeCustomFields(raw) {
  const list = Array.isArray(raw?.customFields)
    ? raw.customFields
    : Array.isArray(raw?.custom_fields)
      ? raw.custom_fields
      : []

  return list
    .map((f, idx) => {
      if (typeof f === 'string') {
        const label = f.trim()
        if (!label) return null
        return {
          key: label,
          label,
          type: 'text',
          required: false,
          options: [],
          placeholder: '',
        }
      }
      if (!f || typeof f !== 'object') return null
      const key = String(f.key || f.id || f.name || f.label || `field_${idx}`).trim()
      const label = String(f.label || f.name || f.key || f.id || `Field ${idx + 1}`).trim()
      const rawType = String(f.type || 'text').trim().toLowerCase()
      const type =
        rawType === 'select' || rawType === 'dropdown'
          ? 'select'
          : rawType === 'number' || rawType === 'numeric' || rawType === 'int'
            ? 'number'
            : 'text'
      const options = Array.isArray(f.options)
        ? f.options
            .map((o) =>
              o && typeof o === 'object'
                ? String(o.label ?? o.value ?? '').trim()
                : String(o ?? '').trim(),
            )
            .filter(Boolean)
        : typeof f.options === 'string'
          ? f.options
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : []
      return {
        key,
        id: f.id ? String(f.id) : key,
        name: f.name ? String(f.name) : key,
        label,
        type,
        required: Boolean(f.required),
        options,
        placeholder: f.placeholder ? String(f.placeholder).trim() : '',
      }
    })
    .filter(Boolean)
}

function normalizeCustomResponses(src, raw) {
  const candidate =
    src.customResponses ||
    src.custom_responses ||
    src.responses ||
    raw.customResponses ||
    null
  if (!candidate) return {}
  if (Array.isArray(candidate)) {
    const out = {}
    for (const item of candidate) {
      if (!item || typeof item !== 'object') continue
      const k = String(item.key || item.name || item.label || '').trim()
      if (k && item.value !== undefined && item.value !== null && String(item.value).trim() !== '') {
        out[k] = item.value
      }
    }
    return out
  }
  if (typeof candidate === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(candidate)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        out[k] = v
      }
    }
    return out
  }
  return {}
}

function formatResponseKeyLabel(rawKey) {
  const str = String(rawKey || '').trim()
  if (!str) return 'Response'
  if (str.includes(' ')) return str
  const spaced = str
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function formatCustomResponseEntries(customResponses, customFields) {
  if (!customResponses || typeof customResponses !== 'object') return []
  const entries = []
  const seenKeys = new Set()

  if (Array.isArray(customFields)) {
    for (const cf of customFields) {
      const candidates = [cf.key, cf.id, cf.name, cf.label].filter(Boolean)
      let matchedKey = null
      let matchedVal
      for (const cand of candidates) {
        if (Object.prototype.hasOwnProperty.call(customResponses, cand)) {
          matchedKey = cand
          matchedVal = customResponses[cand]
          break
        }
      }
      if (
        matchedKey !== null &&
        matchedVal !== undefined &&
        matchedVal !== null &&
        String(matchedVal).trim() !== ''
      ) {
        seenKeys.add(matchedKey)
        entries.push({
          key: cf.key || matchedKey,
          label: cf.label || formatResponseKeyLabel(matchedKey),
          value: String(matchedVal),
        })
      }
    }
  }

  for (const [k, v] of Object.entries(customResponses)) {
    if (seenKeys.has(k)) continue
    if (v === undefined || v === null || String(v).trim() === '') continue
    entries.push({
      key: k,
      label: formatResponseKeyLabel(k),
      value: String(v),
    })
  }

  return entries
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

  const sessions = Array.isArray(src.sessions)
    ? src.sessions.map(normalizeSession).filter(Boolean)
    : []

  const hasExplicitActiveField = Object.prototype.hasOwnProperty.call(src, 'activeSession')
  const activeSession = hasExplicitActiveField
    ? normalizeSession(src.activeSession, 0)
    : sessions.find((s) => s.isActive) || null

  const legacyCheckedIn =
    statusRaw === 'checked_in' ||
    statusRaw === 'checked-in' ||
    statusRaw === 'checkedin' ||
    statusRaw === 'attended' ||
    Boolean(src.checkedIn || src.checkedInAt || raw.checkedIn)

  const isRegistered =
    Boolean(activeSession) ||
    sessions.length > 0 ||
    legacyCheckedIn ||
    statusRaw === 'registered' ||
    statusRaw === 'confirmed' ||
    statusRaw === 'rsvp' ||
    statusRaw === 'checked_out' ||
    Boolean(nested && Object.keys(nested).length > 0) ||
    Boolean(raw.registered || raw.isRegistered)

  if (!isRegistered) return null

  const sessionsAttended =
    src.sessionsAttended !== undefined && src.sessionsAttended !== null
      ? Math.max(0, Number(src.sessionsAttended) || 0)
      : sessions.length > 0
        ? sessions.length
        : activeSession || legacyCheckedIn
          ? 1
          : 0

  const totalMinutesSpent =
    src.totalMinutesSpent !== undefined && src.totalMinutesSpent !== null
      ? Math.max(0, Number(src.totalMinutesSpent) || 0)
      : sessions.reduce((sum, s) => sum + (Number(s.durationMinutes) || 0), 0)

  const isLiveCheckedIn = Boolean(activeSession)
  const isCheckedIn = isLiveCheckedIn || (!hasExplicitActiveField && legacyCheckedIn)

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

  const customResponses = normalizeCustomResponses(src, raw)

  return {
    id: src.id || `reg-${eventId}`,
    status: isLiveCheckedIn ? 'checked_in' : sessionsAttended > 0 ? 'attended' : 'registered',
    isRegistered: true,
    isCheckedIn,
    isLiveCheckedIn,
    activeSession,
    sessions,
    sessionsAttended,
    totalMinutesSpent,
    checkedInAt: activeSession?.checkInAt || src.checkedInAt || raw.checkedInAt || null,
    registeredAt: src.registeredAt || src.createdAt || null,
    badgeType,
    teamName,
    customResponses,
    passCode,
    passPayload: String(passPayload),
  }
}

function isApprovedEvent(rawOrNormalized) {
  if (!rawOrNormalized) return false
  const raw = rawOrNormalized.raw || rawOrNormalized
  if (raw.approved === false) return false
  const approvalStatus = String(
    rawOrNormalized.approvalStatus ?? raw.approvalStatus ?? raw.approval_status ?? '',
  )
    .trim()
    .toLowerCase()
  if (approvalStatus) {
    return approvalStatus === 'approved'
  }
  const status = String(raw.status ?? '')
    .trim()
    .toLowerCase()
  if (
    status === 'pending_approval' ||
    status === 'rejected' ||
    status === 'unapproved' ||
    status === 'draft'
  ) {
    return false
  }
  return true
}

function normalizeEvent(raw, profile) {
  const id = String(raw.id || raw.eventId || raw._id || '')
  const code = String(raw.code || raw.eventCode || raw.joinCode || '').trim()
  const typeKey = normalizeEventType(raw.type || raw.mode || raw.category)
  const typeMeta = TYPE_META[typeKey] || TYPE_META.conference
  const durationType = normalizeDurationType(raw)
  const durationMeta = DURATION_META[durationType] || DURATION_META.single_day
  const durationLabel = deriveDurationLabel(raw, durationType)

  const expectedSessionsRaw = raw.expectedSessions ?? raw.expected_sessions ?? raw.totalSessions
  const expectedSessions =
    expectedSessionsRaw !== undefined && expectedSessionsRaw !== null && Number(expectedSessionsRaw) > 0
      ? Math.max(1, Math.round(Number(expectedSessionsRaw)))
      : durationType === 'multi_month'
        ? 12
        : durationType === 'multi_week'
          ? 6
          : durationType === 'multi_day'
            ? Math.max(2, diffDaysInclusive(raw.startDate || raw.date, raw.endDate))
            : 1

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
  const intervalConfig = normalizeIntervalConfig(raw)
  const staffInfo = normalizeStaffInfo(raw)
  const customFields = normalizeCustomFields(raw)
  const tracks =
    Array.isArray(raw.tracks) && raw.tracks.length > 0
      ? raw.tracks.map((t) => String(t).trim()).filter(Boolean)
      : ROLE_BADGES

  return {
    id,
    code,
    approvalStatus: raw.approvalStatus ?? raw.approval_status ?? 'approved',
    typeKey,
    typeMeta,
    durationType,
    durationMeta,
    durationLabel,
    expectedSessions,
    startDate: raw.startDate || raw.date || '',
    endDate: raw.endDate || '',
    title: raw.title || raw.name || 'Untitled Event',
    description: raw.description || raw.summary || '',
    venueLabel,
    dateTimeLabel: formatDateTimeWindow(raw),
    intervalConfig,
    staff: staffInfo.staff,
    leadAdminName: staffInfo.leadAdminName,
    extraStaffCount: staffInfo.extraStaffCount,
    customFields,
    tracks,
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
  const [durationFilter, setDurationFilter] = useState('all')

  // Walk-in event code state
  const [walkInCode, setWalkInCode] = useState('')
  const [walkInBusy, setWalkInBusy] = useState(false)

  // Register / RSVP modal state
  const [rsvpEvent, setRsvpEvent] = useState(null)
  const [selectedBadge, setSelectedBadge] = useState('Participant')
  const [teamName, setTeamName] = useState('')
  const [customResponses, setCustomResponses] = useState({})
  const [customFieldErrors, setCustomFieldErrors] = useState({})
  const [registerBusy, setRegisterBusy] = useState(false)

  // QR Pass, independent Check-In / Check-Out & Certificate state
  const [passEventId, setPassEventId] = useState(null)
  const [busyActionByEvent, setBusyActionByEvent] = useState({})
  const [downloadingId, setDownloadingId] = useState(null)

  // Live 1-second clock (runs only when 1+ active sessions exist)
  const [nowMs, setNowMs] = useState(() => Date.now())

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

        setEvents(
          list
            .filter((ev) => isApprovedEvent(ev))
            .map((ev) => normalizeEvent(ev, profile)),
        )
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

  const activeCheckedInEvents = useMemo(
    () => events.filter((ev) => Boolean(ev.registration?.activeSession)),
    [events],
  )

  useEffect(() => {
    if (activeCheckedInEvents.length === 0) return undefined
    setNowMs(Date.now())
    const timer = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [activeCheckedInEvents.length])

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (!isApprovedEvent(ev)) return false
      if (activeFilter !== 'all' && ev.typeKey !== activeFilter) return false
      if (durationFilter !== 'all' && ev.durationType !== durationFilter) return false
      return true
    })
  }, [events, activeFilter, durationFilter])

  const summaryCounts = useMemo(() => {
    let registered = 0
    let liveActive = 0
    for (const ev of events) {
      if (ev.registration?.isRegistered) {
        registered++
      }
      if (ev.registration?.activeSession) {
        liveActive++
      }
    }
    return { total: events.length, registered, liveActive }
  }, [events])

  const activePassEvent = useMemo(
    () => events.find((ev) => ev.id === passEventId) || null,
    [events, passEventId],
  )

  const setEventBusy = useCallback((eventId, action) => {
    setBusyActionByEvent((prev) => {
      if (!action) {
        const next = { ...prev }
        delete next[eventId]
        return next
      }
      return { ...prev, [eventId]: action }
    })
  }, [])

  const applyServerUpdate = useCallback(
    (eventId, responsePayload, fallbackRegPatch = null) => {
      const updatedRaw = responsePayload?.event || null
      const regRaw = responsePayload?.registration || responsePayload?.myRegistration || null

      setEvents((prev) =>
        prev
          .map((ev) => {
          if (ev.id !== String(eventId)) return ev
          if (updatedRaw) {
            return normalizeEvent(
              {
                ...ev.raw,
                ...updatedRaw,
                myRegistration: regRaw
                  ? {
                      ...(fallbackRegPatch || {}),
                      ...regRaw,
                      customResponses:
                        regRaw.customResponses ??
                        regRaw.responses ??
                        fallbackRegPatch?.customResponses,
                    }
                  : updatedRaw.myRegistration ||
                    updatedRaw.registration ||
                    ev.raw.myRegistration,
              },
              profile,
            )
          }
          const nextReg = regRaw
            ? normalizeRegistration({ myRegistration: regRaw }, ev.id, ev.code, profile)
            : fallbackRegPatch
              ? { ...(ev.registration || {}), ...fallbackRegPatch }
              : ev.registration
          const wasActive = Boolean(ev.registration?.activeSession)
          const nowActive = Boolean(nextReg?.activeSession)
          return {
            ...ev,
            checkedInCount:
              !wasActive && nowActive
                ? ev.checkedInCount + 1
                : wasActive && !nowActive
                  ? Math.max(0, ev.checkedInCount - 1)
                  : ev.checkedInCount,
            registeredCount:
              !ev.registration?.isRegistered && nextReg?.isRegistered
                ? ev.registeredCount + 1
                : ev.registeredCount,
            registration: nextReg,
          }
        })
          .filter((ev) => isApprovedEvent(ev)),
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

  const callCheckout = useCallback(async (eventId, payload = {}) => {
    if (typeof api?.checkoutEvent === 'function') {
      return api.checkoutEvent(eventId, payload)
    }
    return authedFetch(`/api/events/${encodeURIComponent(eventId)}/checkout`, {
      method: 'POST',
      body: payload,
    })
  }, [])

  const openRsvpModal = (ev) => {
    setRsvpEvent(ev)
    setSelectedBadge(ev?.tracks?.[0] || 'Participant')
    setTeamName('')
    const initial = {}
    if (Array.isArray(ev?.customFields)) {
      for (const cf of ev.customFields) {
        initial[cf.key] = ''
      }
    }
    setCustomResponses(initial)
    setCustomFieldErrors({})
  }

  const handleConfirmRegister = async (e) => {
    e?.preventDefault()
    if (!rsvpEvent || registerBusy) return

    const target = rsvpEvent
    const fields = Array.isArray(target.customFields) ? target.customFields : []
    const nextErrors = {}
    const cleanedResponses = {}

    for (const cf of fields) {
      const rawVal = customResponses[cf.key]
      const trimmed = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim()
      if (cf.required && !trimmed) {
        nextErrors[cf.key] = `${cf.label} is required`
        continue
      }
      if (trimmed !== '') {
        if (cf.type === 'number') {
          const num = Number(trimmed)
          if (Number.isNaN(num)) {
            nextErrors[cf.key] = `Enter a valid number for ${cf.label}`
            continue
          }
          cleanedResponses[cf.key] = num
        } else {
          cleanedResponses[cf.key] = trimmed
        }
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setCustomFieldErrors(nextErrors)
      showToast('Please fill in all required registration fields')
      return
    }

    setCustomFieldErrors({})
    setRegisterBusy(true)
    const payload = {
      badgeType: selectedBadge,
      role: selectedBadge,
      track: selectedBadge,
      teamName: teamName.trim() || undefined,
      team: teamName.trim() || undefined,
      organization: teamName.trim() || undefined,
      customResponses: cleanedResponses,
    }
    try {
      const res = await callRegister(target.id, payload)
      const fallbackPassCode = `EVT-${String(target.code || target.id).toUpperCase()}`
      applyServerUpdate(target.id, res, {
        id: `reg-${target.id}`,
        status: 'registered',
        isRegistered: true,
        isCheckedIn: false,
        isLiveCheckedIn: false,
        activeSession: null,
        sessions: [],
        sessionsAttended: 0,
        totalMinutesSpent: 0,
        badgeType: selectedBadge,
        teamName: teamName.trim(),
        customResponses: cleanedResponses,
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
    if (!ev || busyActionByEvent[ev.id]) return
    setEventBusy(ev.id, 'checkin')
    try {
      const res = await callCheckin(ev.id, {
        passCode: ev.registration?.passCode,
        code: ev.code || undefined,
        method: 'self_checkin',
      })
      const nowIso = res?.session?.checkInAt || res?.checkedInAt || new Date().toISOString()
      const optimisticSession = {
        id: res?.session?.id || `sess-live-${Date.now()}`,
        date: nowIso.slice(0, 10),
        checkInAt: nowIso,
        checkOutAt: null,
        durationMinutes: 0,
        isActive: true,
      }
      const prevSessions = ev.registration?.sessions || []
      applyServerUpdate(ev.id, res, {
        status: 'checked_in',
        isRegistered: true,
        isCheckedIn: true,
        isLiveCheckedIn: true,
        activeSession: optimisticSession,
        sessions: [...prevSessions, optimisticSession],
        sessionsAttended: Math.max((ev.registration?.sessionsAttended || 0) + 1, prevSessions.length + 1),
        checkedInAt: nowIso,
      })
      showToast(`Checked in to ${ev.title}`)
      loadEvents({ silent: true })
    } catch (err) {
      showToast(err?.message || 'Could not check in right now')
    } finally {
      setEventBusy(ev.id, null)
    }
  }

  const handleCheckOut = async (ev) => {
    if (!ev || busyActionByEvent[ev.id]) return
    setEventBusy(ev.id, 'checkout')
    try {
      const res = await callCheckout(ev.id, {
        passCode: ev.registration?.passCode,
        code: ev.code || undefined,
      })
      const active = ev.registration?.activeSession
      const nowIso = res?.session?.checkOutAt || new Date().toISOString()
      const elapsedMins =
        res?.session?.durationMinutes ??
        (active?.checkInAt ? Math.max(1, Math.round(getLiveElapsedMinutes(active, Date.now()))) : 0)
      const prevSessions = ev.registration?.sessions || []
      const updatedSessions = prevSessions.map((s) =>
        s.isActive || (active && s.id === active.id)
          ? { ...s, checkOutAt: nowIso, durationMinutes: elapsedMins, isActive: false }
          : s,
      )
      applyServerUpdate(ev.id, res, {
        status: 'attended',
        isRegistered: true,
        isCheckedIn: false,
        isLiveCheckedIn: false,
        activeSession: null,
        sessions: updatedSessions,
        sessionsAttended: Math.max(ev.registration?.sessionsAttended || 0, updatedSessions.length, 1),
        totalMinutesSpent: (ev.registration?.totalMinutesSpent || 0) + elapsedMins,
      })
      showToast(
        elapsedMins > 0
          ? `Checked out of ${ev.title} (${formatDurationMinutes(elapsedMins)})`
          : `Checked out of ${ev.title}`,
      )
      loadEvents({ silent: true })
    } catch (err) {
      showToast(err?.message || 'Could not check out right now')
    } finally {
      setEventBusy(ev.id, null)
    }
  }

  const handleWalkInJoin = async (e) => {
    e?.preventDefault()
    const cleanCode = walkInCode.trim().toUpperCase()
    if (!cleanCode) {
      showToast('Enter an event code (e.g. KLA-HACK26)')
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
        if (matched.registration?.activeSession) {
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
            track: 'Participant',
            walkIn: true,
          })
        }

        const checkinRes = await callCheckin(matched.id, {
          code: cleanCode,
          passCode: regRes?.passCode || matched.registration?.passCode,
          method: 'walk_in',
          walkIn: true,
        })

        const nowIso = checkinRes?.session?.checkInAt || checkinRes?.checkedInAt || new Date().toISOString()
        const optimisticSession = {
          id: checkinRes?.session?.id || `sess-walkin-${Date.now()}`,
          date: nowIso.slice(0, 10),
          checkInAt: nowIso,
          checkOutAt: null,
          durationMinutes: 0,
          isActive: true,
        }

        applyServerUpdate(matched.id, checkinRes || regRes, {
          id: `reg-${matched.id}`,
          status: 'checked_in',
          isRegistered: true,
          isCheckedIn: true,
          isLiveCheckedIn: true,
          activeSession: optimisticSession,
          sessions: [...(matched.registration?.sessions || []), optimisticSession],
          sessionsAttended: (matched.registration?.sessionsAttended || 0) + 1,
          totalMinutesSpent: matched.registration?.totalMinutesSpent || 0,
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
          checkedInAt: nowIso,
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
            track: 'Participant',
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

  const hasActiveFilters = activeFilter !== 'all' || durationFilter !== 'all'

  return (
    <PhoneShell active="events">
      <style>{`
        @keyframes evtLivePulse {
          0% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(31, 111, 74, 0.55); }
          70% { transform: scale(1); box-shadow: 0 0 0 6px rgba(31, 111, 74, 0); }
          100% { transform: scale(0.95); box-shadow: 0 0 0 0 rgba(31, 111, 74, 0); }
        }
        .evt-live-dot {
          width: 8px;
          height: 8px;
          border-radius: 999px;
          background: #1f6f4a;
          display: inline-block;
          flex: none;
          animation: evtLivePulse 1.8s ease-out infinite;
        }
      `}</style>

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
            <div className="caption muted">Multi-event check-in, passes &amp; hours</div>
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
        {/* Concurrent Active Banner */}
        {activeCheckedInEvents.length > 0 && (
          <section
            aria-label="Active concurrent event check-ins"
            style={{
              background: 'var(--status-present-bg)',
              border: '1.5px solid #b6dac5',
              borderRadius: 'var(--radius-lg)',
              padding: 14,
              marginBottom: 14,
            }}
          >
            <div className="row between" style={{ marginBottom: 10, gap: 8 }}>
              <div className="row row-8" style={{ alignItems: 'center' }}>
                <span className="evt-live-dot" aria-hidden="true" />
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: 'var(--status-present-fg)',
                    letterSpacing: '-0.01em',
                  }}
                >
                  Checked into {activeCheckedInEvents.length}{' '}
                  {activeCheckedInEvents.length === 1 ? 'event' : 'events'} simultaneously
                </span>
              </div>
              <span
                className="mono"
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: '2px 7px',
                  borderRadius: 'var(--radius-full)',
                  background: '#1f6f4a',
                  color: '#fff',
                  letterSpacing: '0.06em',
                }}
              >
                LIVE
              </span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              {activeCheckedInEvents.map((ev) => {
                const activeSession = ev.registration?.activeSession
                const isCheckingOut = busyActionByEvent[ev.id] === 'checkout'
                return (
                  <div
                    key={ev.id}
                    className="row between"
                    style={{
                      gap: 8,
                      padding: '8px 10px',
                      background: '#fff',
                      border: '1px solid #cfe6d8',
                      borderRadius: 'var(--radius-md)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setPassEventId(ev.id)}
                      style={{
                        textAlign: 'left',
                        minWidth: 0,
                        flex: 1,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <span
                        className="strong ink"
                        style={{
                          fontSize: 13,
                          lineHeight: '18px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {ev.title}
                      </span>
                      <span className="mono caption" style={{ color: 'var(--status-present-fg)', fontSize: 12 }}>
                        <Icon
                          name="clock"
                          size={11}
                          style={{ verticalAlign: '-1px', marginRight: 4 }}
                        />
                        {formatElapsed(activeSession?.checkInAt, nowMs)} elapsed
                      </span>
                    </button>
                    <Button
                      variant="secondary"
                      loading={isCheckingOut}
                      disabled={Boolean(busyActionByEvent[ev.id])}
                      onClick={() => handleCheckOut(ev)}
                      style={{
                        height: 32,
                        padding: '0 10px',
                        fontSize: 12,
                        borderColor: '#b6dac5',
                        color: 'var(--status-present-fg)',
                        flex: 'none',
                      }}
                    >
                      <Icon name="logout" size={13} />
                      Check Out
                    </Button>
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Walk-In Event Code Card */}
        <section
          className="card"
          style={{ padding: 16, marginBottom: 14 }}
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
              placeholder="e.g. KLA-HACK26"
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

        {/* Event Type Filter Pills */}
        <div
          role="tablist"
          aria-label="Event categories"
          style={{
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            paddingBottom: 6,
            marginBottom: 6,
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

        {/* Duration Filter Pills */}
        <div
          role="tablist"
          aria-label="Event durations"
          style={{
            display: 'flex',
            gap: 6,
            overflowX: 'auto',
            paddingBottom: 6,
            marginBottom: 10,
            scrollbarWidth: 'none',
          }}
        >
          {DURATION_PILLS.map((pill) => {
            const active = durationFilter === pill.id
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDurationFilter(pill.id)}
                style={{
                  flex: 'none',
                  height: 30,
                  padding: '0 12px',
                  borderRadius: 'var(--radius-full)',
                  fontSize: 12,
                  fontWeight: active ? 600 : 500,
                  border: active ? '1px solid var(--ink-800)' : '1px solid var(--line)',
                  background: active ? 'var(--ink-800)' : 'var(--paper)',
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
              {summaryCounts.registered} registered · {summaryCounts.liveActive} live now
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
            title={!hasActiveFilters ? 'No events scheduled' : 'No matching events'}
            body={
              !hasActiveFilters
                ? 'Upcoming hackathons, summits, workshops, and workplace occasions will appear here.'
                : 'Try switching category or duration filters, or use a walk-in event code above.'
            }
            action={
              hasActiveFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setActiveFilter('all')
                    setDurationFilter('all')
                  }}
                >
                  Reset filters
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
              const isRegistered = Boolean(reg?.isRegistered)
              const activeSession = reg?.activeSession || null
              const isLive = Boolean(activeSession)
              const sessionsAttended = reg?.sessionsAttended || 0
              const completedMinutes = reg?.totalMinutesSpent || 0
              const liveMinutes = isLive ? getLiveElapsedMinutes(activeSession, nowMs) : 0
              const displayTotalMinutes = completedMinutes + liveMinutes
              const showMyProgress =
                isRegistered &&
                (ev.expectedSessions > 1 || sessionsAttended > 0 || isLive || completedMinutes > 0)
              const progressPct =
                ev.expectedSessions > 0
                  ? Math.min(100, Math.round((sessionsAttended / ev.expectedSessions) * 100))
                  : 0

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

              const busyAction = busyActionByEvent[ev.id] || null

              return (
                <article
                  key={ev.id}
                  className="card"
                  style={{
                    padding: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                    borderColor: isLive ? '#9fd0b4' : undefined,
                  }}
                >
                  {/* Card Top Row: Type badge + Duration badge + Code + Live / Registration status */}
                  <div className="row between" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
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
                      <span
                        className="badge"
                        style={{
                          background: ev.durationMeta.bg,
                          color: ev.durationMeta.fg,
                          border: `1px solid ${ev.durationMeta.border}`,
                          fontWeight: 600,
                        }}
                      >
                        <Icon name="clock" size={11} strokeWidth={2} />
                        {ev.durationLabel}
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

                    {isLive ? (
                      <span
                        className="badge badge--present"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
                      >
                        <span className="evt-live-dot" aria-hidden="true" />
                        Checked in · Live
                      </span>
                    ) : isRegistered && sessionsAttended > 0 ? (
                      <span className="badge badge--present">
                        <Icon name="check" size={12} strokeWidth={2.2} />
                        {sessionsAttended} {sessionsAttended === 1 ? 'session' : 'sessions'}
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

                  {/* Venue, Date Range, Organizer & Event-Specific Interval Metadata */}
                  <div className="stack" style={{ gap: 6 }}>
                    <div className="row row-8 caption" style={{ color: 'var(--text-primary)' }}>
                      <Icon name="briefcase" size={14} style={{ color: 'var(--text-secondary)', flex: 'none' }} />
                      <span>{ev.venueLabel}</span>
                    </div>
                    <div className="row row-8 caption muted mono">
                      <Icon name="calendar" size={14} style={{ color: 'var(--text-secondary)', flex: 'none' }} />
                      <span>{ev.dateTimeLabel}</span>
                    </div>
                    {ev.leadAdminName && (
                      <div className="row row-8 caption" style={{ color: 'var(--text-primary)' }}>
                        <Icon name="user" size={14} style={{ color: 'var(--text-secondary)', flex: 'none' }} />
                        <span>
                          <span className="muted">Lead Admin: </span>
                          <span className="strong ink">{ev.leadAdminName}</span>
                          {ev.extraStaffCount > 0 ? (
                            <span className="muted"> · +{ev.extraStaffCount} staff</span>
                          ) : null}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Independent Event Interval & QR Rotation Summary */}
                  {ev.intervalConfig && (
                    <div
                      style={{
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                        borderRadius: 'var(--radius-md)',
                        padding: '8px 10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <div className="row between" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                          <Icon name="clock" size={13} style={{ color: 'var(--teal-600)', flex: 'none' }} />
                          <span className="caption strong ink">
                            {ev.intervalConfig.cadence || 'Check-in window'}
                          </span>
                        </div>
                        {ev.intervalConfig.windowLabel && (
                          <span className="mono caption strong" style={{ color: 'var(--teal-600)' }}>
                            {ev.intervalConfig.windowLabel}
                          </span>
                        )}
                      </div>
                      {(ev.intervalConfig.lateLabel || ev.intervalConfig.qrLabel) && (
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {ev.intervalConfig.lateLabel && (
                            <span
                              className="badge mono"
                              style={{
                                background: '#fff',
                                border: '1px solid var(--line)',
                                color: 'var(--text-secondary)',
                                fontSize: 11,
                                fontWeight: 500,
                                padding: '2px 7px',
                              }}
                            >
                              {ev.intervalConfig.lateLabel}
                            </span>
                          )}
                          {ev.intervalConfig.qrLabel && (
                            <span
                              className="badge mono"
                              style={{
                                background: '#fff',
                                border: '1px solid var(--line)',
                                color: 'var(--text-secondary)',
                                fontSize: 11,
                                fontWeight: 500,
                                padding: '2px 7px',
                              }}
                            >
                              <Icon name="qr" size={11} />
                              {ev.intervalConfig.qrLabel}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Custom Registration Fields Tracked by This Event */}
                  {ev.customFields.length > 0 && (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="caption muted" style={{ fontWeight: 600 }}>
                        Tracks:
                      </span>
                      {ev.customFields.map((cf) => (
                        <span
                          key={cf.key}
                          className="badge"
                          style={{
                            background: '#eef4f7',
                            color: 'var(--ink-900)',
                            border: '1px solid #d4e2e8',
                            fontSize: 11,
                            fontWeight: 500,
                            padding: '2px 8px',
                          }}
                        >
                          {cf.label}
                          {cf.required ? ' *' : ''}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Live Session Timer Strip when Checked In */}
                  {isLive && (
                    <div
                      className="row between"
                      style={{
                        padding: '8px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--status-present-bg)',
                        border: '1px solid #c5e3d1',
                        fontSize: 12,
                      }}
                    >
                      <span style={{ color: 'var(--status-present-fg)', fontWeight: 600 }}>
                        Active session timer
                      </span>
                      <span className="mono strong" style={{ color: 'var(--status-present-fg)', fontSize: 13 }}>
                        {formatElapsed(activeSession.checkInAt, nowMs)}
                      </span>
                    </div>
                  )}

                  {/* My Progress on Multi-Session / Attended Events */}
                  {showMyProgress && (
                    <div
                      style={{
                        background: '#f2f7f8',
                        border: '1px solid #d5e4e7',
                        borderRadius: 'var(--radius-md)',
                        padding: '10px 12px',
                      }}
                    >
                      <div className="row between caption" style={{ marginBottom: ev.expectedSessions > 1 ? 6 : 0, gap: 8 }}>
                        <span style={{ fontWeight: 600, color: 'var(--teal-600)' }}>
                          My Progress
                        </span>
                        <span className="mono strong ink">
                          {ev.expectedSessions > 1
                            ? `${sessionsAttended} / ${ev.expectedSessions} sessions`
                            : `${sessionsAttended} ${sessionsAttended === 1 ? 'session' : 'sessions'}`}
                          {' · '}
                          {formatHoursDecimal(displayTotalMinutes)} hrs spent
                        </span>
                      </div>
                      {ev.expectedSessions > 1 && (
                        <div
                          role="progressbar"
                          aria-valuenow={sessionsAttended}
                          aria-valuemin={0}
                          aria-valuemax={ev.expectedSessions}
                          aria-label={`${sessionsAttended} of ${ev.expectedSessions} sessions attended`}
                          style={{
                            height: 6,
                            width: '100%',
                            background: '#fff',
                            border: '1px solid #cde0e4',
                            borderRadius: 'var(--radius-full)',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              width: `${progressPct}%`,
                              background: 'var(--teal-600)',
                              borderRadius: 'var(--radius-full)',
                              transition: 'width 240ms var(--ease-standard)',
                            }}
                          />
                        </div>
                      )}
                    </div>
                  )}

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

                  {isRegistered && (
                    <div className="stack" style={{ gap: 8 }}>
                      {isLive ? (
                        <div className="row row-8">
                          <Button
                            variant="primary"
                            className="grow"
                            loading={busyAction === 'checkout'}
                            disabled={Boolean(busyAction)}
                            onClick={() => handleCheckOut(ev)}
                            style={{ background: 'var(--status-present-fg)' }}
                          >
                            <Icon name="logout" size={16} />
                            Check Out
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
                      ) : (
                        <div className="row row-8">
                          <Button
                            variant="primary"
                            className="grow"
                            loading={busyAction === 'checkin'}
                            disabled={Boolean(busyAction)}
                            onClick={() => handleSelfCheckIn(ev)}
                          >
                            <Icon name="checkCircle" size={16} />
                            Check In (New Session)
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() => setPassEventId(ev.id)}
                            style={{ padding: '0 12px', flex: 'none' }}
                          >
                            <Icon name="qr" size={16} />
                            Show My QR Pass
                          </Button>
                        </div>
                      )}

                      {sessionsAttended > 0 && (
                        <Button
                          variant="secondary"
                          block
                          loading={downloadingId === ev.id}
                          onClick={() => handleDownloadCertificate(ev)}
                        >
                          <Icon name="download" size={16} />
                          Certificate PDF
                        </Button>
                      )}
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
          <form onSubmit={handleConfirmRegister} noValidate className="stack stack-16">
            <div className="context-block">
              <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: 6 }}>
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
                  <span
                    className="badge"
                    style={{
                      background: rsvpEvent.durationMeta.bg,
                      color: rsvpEvent.durationMeta.fg,
                      border: `1px solid ${rsvpEvent.durationMeta.border}`,
                      fontWeight: 600,
                    }}
                  >
                    {rsvpEvent.durationLabel}
                  </span>
                </div>
                {rsvpEvent.code && <span className="mono caption muted">{rsvpEvent.code}</span>}
              </div>
              <div className="strong ink" style={{ fontSize: 16 }}>
                {rsvpEvent.title}
              </div>
              <div className="caption muted">{rsvpEvent.venueLabel}</div>
              <div className="caption muted mono">{rsvpEvent.dateTimeLabel}</div>
              {(rsvpEvent.leadAdminName || rsvpEvent.intervalConfig) && (
                <div className="caption muted" style={{ marginTop: 2 }}>
                  {[
                    rsvpEvent.leadAdminName ? `Lead Admin: ${rsvpEvent.leadAdminName}` : '',
                    rsvpEvent.intervalConfig?.cadence,
                    rsvpEvent.intervalConfig?.windowLabel,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
            </div>

            <Field label="Track / Role Badge">
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                }}
              >
                {(rsvpEvent.tracks?.length ? rsvpEvent.tracks : ROLE_BADGES).map((role) => {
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

            {/* Dynamic Event-Specific Custom Registration Fields */}
            {rsvpEvent.customFields.length > 0 && (
              <div className="stack stack-12">
                <div className="eyebrow">Event Registration Fields</div>
                {rsvpEvent.customFields.map((cf) => {
                  const fieldId = `rsvp-cf-${cf.key}`
                  const val = customResponses[cf.key] ?? ''
                  const errMsg = customFieldErrors[cf.key] || ''
                  return (
                    <Field
                      key={cf.key}
                      id={fieldId}
                      label={cf.required ? `${cf.label} *` : cf.label}
                      error={errMsg}
                    >
                      {cf.type === 'select' ? (
                        <select
                          id={fieldId}
                          className="select"
                          value={val}
                          required={cf.required}
                          aria-invalid={Boolean(errMsg)}
                          style={errMsg ? { borderColor: 'var(--danger)' } : undefined}
                          onChange={(e) => {
                            const nextVal = e.target.value
                            setCustomResponses((prev) => ({ ...prev, [cf.key]: nextVal }))
                            if (errMsg) {
                              setCustomFieldErrors((prev) => {
                                const next = { ...prev }
                                delete next[cf.key]
                                return next
                              })
                            }
                          }}
                        >
                          <option value="">Select {cf.label}...</option>
                          {cf.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={fieldId}
                          type={cf.type === 'number' ? 'number' : 'text'}
                          className="input"
                          value={val}
                          required={cf.required}
                          aria-invalid={Boolean(errMsg)}
                          placeholder={cf.placeholder || `Enter ${cf.label}`}
                          onChange={(e) => {
                            const nextVal = e.target.value
                            setCustomResponses((prev) => ({ ...prev, [cf.key]: nextVal }))
                            if (errMsg) {
                              setCustomFieldErrors((prev) => {
                                const next = { ...prev }
                                delete next[cf.key]
                                return next
                              })
                            }
                          }}
                        />
                      )}
                    </Field>
                  )
                })}
              </div>
            )}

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

      {/* QR Pass, Session History & Independent Check-In / Check-Out Sheet */}
      {activePassEvent && activePassEvent.registration && (() => {
        const reg = activePassEvent.registration
        const activeSession = reg.activeSession || null
        const isLive = Boolean(activeSession)
        const liveMinutes = isLive ? getLiveElapsedMinutes(activeSession, nowMs) : 0
        const totalDisplayMinutes = (reg.totalMinutesSpent || 0) + liveMinutes
        const busyAction = busyActionByEvent[activePassEvent.id] || null
        const sessionHistory = [...(reg.sessions || [])].reverse()
        const customResponseEntries = formatCustomResponseEntries(
          reg.customResponses,
          activePassEvent.customFields,
        )

        return (
          <Sheet
            title="My Event QR Pass"
            onClose={() => setPassEventId(null)}
          >
            <div className="stack stack-16">
              <div className="context-block">
                <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <div className="row" style={{ gap: 6 }}>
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
                    <span
                      className="badge"
                      style={{
                        background: activePassEvent.durationMeta.bg,
                        color: activePassEvent.durationMeta.fg,
                        border: `1px solid ${activePassEvent.durationMeta.border}`,
                        fontWeight: 600,
                      }}
                    >
                      {activePassEvent.durationLabel}
                    </span>
                  </div>
                  {isLive ? (
                    <span
                      className="badge badge--present"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      <span className="evt-live-dot" aria-hidden="true" />
                      Checked in · Live
                    </span>
                  ) : reg.sessionsAttended > 0 ? (
                    <span className="badge badge--present">
                      <Icon name="check" size={12} strokeWidth={2.2} />
                      {reg.sessionsAttended} {reg.sessionsAttended === 1 ? 'session' : 'sessions'}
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
                  value={reg.passPayload}
                  size={188}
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
                    {reg.passCode}
                  </div>
                </div>
              </div>

              {/* Cumulative Time Spent & Sessions Summary */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="caption muted" style={{ marginBottom: 2 }}>
                    Cumulative Time
                  </div>
                  <div className="mono strong ink" style={{ fontSize: 15 }}>
                    {formatHoursDecimal(totalDisplayMinutes)} hrs
                  </div>
                  <div className="caption muted mono" style={{ fontSize: 11 }}>
                    {totalDisplayMinutes > 0
                      ? formatDurationMinutes(totalDisplayMinutes)
                      : '0 min logged'}
                  </div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="caption muted" style={{ marginBottom: 2 }}>
                    Sessions Attended
                  </div>
                  <div className="mono strong ink" style={{ fontSize: 15 }}>
                    {activePassEvent.expectedSessions > 1
                      ? `${reg.sessionsAttended} / ${activePassEvent.expectedSessions}`
                      : reg.sessionsAttended}
                  </div>
                  <div className="caption muted mono" style={{ fontSize: 11 }}>
                    {isLive
                      ? `Live: ${formatElapsed(activeSession.checkInAt, nowMs)}`
                      : 'Not checked in'}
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
                  <dd>{reg.badgeType}</dd>
                </div>
                {reg.teamName ? (
                  <div>
                    <dt>Team / Org</dt>
                    <dd>{reg.teamName}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Event</dt>
                  <dd>{activePassEvent.title}</dd>
                </div>
                {activePassEvent.leadAdminName ? (
                  <div>
                    <dt>Lead Admin</dt>
                    <dd>{activePassEvent.leadAdminName}</dd>
                  </div>
                ) : null}
              </dl>

              {customResponseEntries.length > 0 && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="eyebrow" style={{ marginBottom: 10 }}>
                    Registration Responses
                  </div>
                  <dl className="detail-list">
                    {customResponseEntries.map((entry) => (
                      <div key={entry.key}>
                        <dt>{entry.label}</dt>
                        <dd>{entry.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {/* Session History List */}
              <div>
                <div className="row between" style={{ marginBottom: 8 }}>
                  <span className="eyebrow">Session History</span>
                  <span className="caption muted mono">
                    {sessionHistory.length} {sessionHistory.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>
                {sessionHistory.length === 0 ? (
                  <div
                    className="caption muted"
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--paper)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    No check-in sessions recorded yet. Tap Check In below to start your first session.
                  </div>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    {sessionHistory.map((sess) => {
                      const open = !sess.checkOutAt
                      const inTime = formatTimePart(sess.checkInAt) || '--:--'
                      const outTime = open ? 'Live now' : formatTimePart(sess.checkOutAt) || '--:--'
                      const durText = open
                        ? formatElapsed(sess.checkInAt, nowMs)
                        : formatDurationMinutes(sess.durationMinutes || 0)
                      return (
                        <div
                          key={sess.id}
                          className="row between"
                          style={{
                            padding: '8px 12px',
                            borderRadius: 'var(--radius-md)',
                            background: open ? 'var(--status-present-bg)' : 'var(--paper)',
                            border: open ? '1px solid #b6dac5' : '1px solid var(--line)',
                            gap: 8,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div className="caption strong ink">
                              {formatDateLabel(sess.date || sess.checkInAt) || 'Session'}
                            </div>
                            <div className="caption muted mono" style={{ fontSize: 12 }}>
                              {inTime} → {outTime}
                            </div>
                          </div>
                          <span
                            className="mono strong"
                            style={{
                              fontSize: 12,
                              color: open ? 'var(--status-present-fg)' : 'var(--ink-900)',
                              flex: 'none',
                            }}
                          >
                            {durText}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Independent Check-In / Check-Out & Certificate Actions */}
              <div className="stack stack-12">
                {isLive ? (
                  <Button
                    variant="primary"
                    block
                    loading={busyAction === 'checkout'}
                    disabled={Boolean(busyAction)}
                    onClick={() => handleCheckOut(activePassEvent)}
                    style={{ background: 'var(--status-present-fg)' }}
                  >
                    <Icon name="logout" size={18} />
                    Check Out ({formatElapsed(activeSession.checkInAt, nowMs)})
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    block
                    loading={busyAction === 'checkin'}
                    disabled={Boolean(busyAction)}
                    onClick={() => handleSelfCheckIn(activePassEvent)}
                  >
                    <Icon name="checkCircle" size={18} />
                    Check In (New Session)
                  </Button>
                )}

                {reg.sessionsAttended > 0 && (
                  <Button
                    variant="secondary"
                    block
                    loading={downloadingId === activePassEvent.id}
                    onClick={() => handleDownloadCertificate(activePassEvent)}
                  >
                    <Icon name="download" size={18} />
                    Certificate PDF
                  </Button>
                )}
              </div>
            </div>
          </Sheet>
        )
      })()}
    </PhoneShell>
  )
}

export default Events
