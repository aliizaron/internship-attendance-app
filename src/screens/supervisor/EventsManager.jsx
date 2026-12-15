import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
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
    defaultCadence: 'once',
    bg: '#eef1f3',
    fg: '#2a3542',
  },
  {
    key: 'single_day',
    label: 'Single day',
    formLabel: 'Single day',
    defaultSessions: '1',
    defaultDays: 0,
    defaultCadence: 'once',
    bg: '#e3eef0',
    fg: '#0e4d5c',
  },
  {
    key: 'multi_day',
    label: 'Multi-day',
    formLabel: 'Multi-day',
    defaultSessions: '3',
    defaultDays: 2,
    defaultCadence: 'daily',
    bg: '#e8f0f7',
    fg: '#2b5d8a',
  },
  {
    key: 'multi_week',
    label: 'Multi-week',
    formLabel: 'Multi-week',
    defaultSessions: '18',
    defaultDays: 20,
    defaultCadence: 'weekly',
    bg: '#e7f2ec',
    fg: '#1f6f4a',
  },
  {
    key: 'multi_month',
    label: 'Multi-month',
    formLabel: 'Multi-month',
    defaultSessions: '32',
    defaultDays: 60,
    defaultCadence: 'weekly',
    bg: '#f7ebd9',
    fg: '#8a5a14',
  },
]

const DURATION_META = DURATION_SPANS.reduce((acc, item) => {
  if (item.key !== 'all') acc[item.key] = item
  return acc
}, {})

const CADENCE_OPTIONS = [
  { value: 'once', label: 'Once (single check-in cycle)' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom_days', label: 'Custom Days' },
]

const QR_ROTATION_OPTIONS = [30, 45, 60, 90, 120]

const STAFF_ROLES = [
  {
    value: 'event_admin',
    label: 'Event Admin',
    desc: 'Full control over this event, staff, intervals, custom fields & attendees',
    bg: '#0b1f26',
    fg: '#ffffff',
  },
  {
    value: 'event_supervisor',
    label: 'Event Supervisor',
    desc: 'Manage isolated attendees, desk check-ins, kiosk & CSV exports',
    bg: '#e3eef0',
    fg: '#0e4d5c',
  },
  {
    value: 'checkin_marshal',
    label: 'Check-in Marshal',
    desc: 'Operate desk check-in / check-out & scan pass codes',
    bg: '#e8f0f7',
    fg: '#2b5d8a',
  },
  {
    value: 'event_auditor',
    label: 'Event Auditor',
    desc: 'Read-only inspection & attendance export for this event',
    bg: '#eef1f3',
    fg: '#4a606a',
  },
]

const STAFF_ROLE_META = STAFF_ROLES.reduce((acc, item) => {
  acc[item.value] = item
  return acc
}, {})

const EFFECTIVE_ROLE_META = {
  programme_admin: { label: 'Programme Admin', bg: '#0e4d5c', fg: '#ffffff', icon: 'lock' },
  event_admin: { label: 'Event Admin', bg: '#0b1f26', fg: '#ffffff', icon: 'settings' },
  event_supervisor: { label: 'Event Supervisor', bg: '#e3eef0', fg: '#0e4d5c', icon: 'users' },
  checkin_marshal: { label: 'Check-in Marshal', bg: '#e8f0f7', fg: '#2b5d8a', icon: 'scan' },
  event_auditor: { label: 'Read-Only Auditor', bg: '#eef1f3', fg: '#4a606a', icon: 'file' },
}

const ATTENDEE_STATUS_TABS = [
  { key: 'all', label: 'All' },
  { key: 'checked_in', label: 'Checked In' },
  { key: 'checked_out', label: 'Checked Out' },
  { key: 'registered', label: 'Registered' },
]

const STUDIO_TABS = [
  { key: 'attendees', label: 'Attendees & Desk', icon: 'users' },
  { key: 'team', label: 'Event Team', icon: 'user' },
  { key: 'settings', label: 'Interval & Custom Fields', icon: 'settings' },
  { key: 'kiosk', label: 'Event Kiosk QR', icon: 'qr' },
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

function generateEventCode(title) {
  const letters = String(title || 'EVT')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4)
    .padEnd(4, 'X')
  const suffix = String(Math.floor(10 + Math.random() * 90))
  return `${letters}${suffix}`
}

function slugifyFieldKey(label, index = 0) {
  const base = String(label || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  return base || `field_${index + 1}`
}

function defaultIntervalConfig(durationSpan = 'single_day') {
  const cadence = DURATION_META[durationSpan]?.defaultCadence || 'once'
  return {
    cadence,
    checkInOpen: '08:30',
    lateAfter: '09:15',
    checkInClose: '11:00',
    checkOutOpen: '15:00',
    qrRotationSeconds: 60,
    minSessionMinutes: 15,
  }
}

function normalizeIntervalConfig(raw, durationSpan = 'single_day') {
  const base = defaultIntervalConfig(durationSpan)
  if (!raw || typeof raw !== 'object') return base
  const cadenceVal = String(raw.cadence || base.cadence).trim().toLowerCase()
  const validCadence = CADENCE_OPTIONS.some((c) => c.value === cadenceVal) ? cadenceVal : base.cadence
  const qrSec = Number(raw.qrRotationSeconds ?? raw.qr_rotation_seconds ?? base.qrRotationSeconds)
  const minMins = Number(raw.minSessionMinutes ?? raw.min_session_minutes ?? base.minSessionMinutes)
  return {
    cadence: validCadence,
    checkInOpen: String(raw.checkInOpen || raw.check_in_open || base.checkInOpen),
    lateAfter: String(raw.lateAfter || raw.late_after || base.lateAfter),
    checkInClose: String(raw.checkInClose || raw.check_in_close || base.checkInClose),
    checkOutOpen: String(raw.checkOutOpen || raw.check_out_open || base.checkOutOpen),
    qrRotationSeconds: QR_ROTATION_OPTIONS.includes(qrSec) ? qrSec : Number.isFinite(qrSec) && qrSec >= 15 ? qrSec : 60,
    minSessionMinutes: Number.isFinite(minMins) && minMins >= 0 ? Math.round(minMins) : 15,
  }
}

function normalizeCustomFields(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .map((f, idx) => {
      if (!f || typeof f !== 'object') return null
      const label = String(f.label || f.name || '').trim()
      if (!label) return null
      const typeRaw = String(f.type || 'text').trim().toLowerCase()
      const type = typeRaw === 'number' || typeRaw === 'select' ? typeRaw : 'text'
      const options = Array.isArray(f.options)
        ? f.options.map((o) => String(o || '').trim()).filter(Boolean)
        : typeof f.options === 'string'
          ? f.options
              .split(',')
              .map((o) => o.trim())
              .filter(Boolean)
          : []
      const key = String(f.key || f.id || slugifyFieldKey(label, idx)).trim()
      return {
        id: String(f.id || key),
        key,
        label,
        type,
        required: Boolean(f.required),
        options,
      }
    })
    .filter(Boolean)
}

function normalizeStaffMember(member) {
  const rawRole = String(member.role || member.eventRole || 'event_supervisor')
    .trim()
    .toLowerCase()
  const role = STAFF_ROLE_META[rawRole] ? rawRole : 'event_supervisor'
  return {
    ...member,
    id: String(member.id ?? member.staffId ?? member.userId ?? member.email ?? ''),
    userId: member.userId ? String(member.userId) : null,
    name: String(member.name || member.fullName || member.email || 'Team Member').trim(),
    email: String(member.email || '').trim().toLowerCase(),
    role,
    assignedAt: member.assignedAt || member.assigned_at || member.createdAt || null,
  }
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
  return (
    String(name || 'AT')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'AT'
  )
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
  const activeNowCount =
    Number(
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
    ev.durationSpan || ev.duration_span || ev.durationType || ev.duration_type || ev.span,
    startDate,
    endDate,
    startTime,
    endTime,
  )
  const durationLabel = ev.durationLabel || ev.duration_label || DURATION_META[durationSpan]?.label || 'Single day'
  const expectedSessions = Math.max(
    1,
    Number(ev.expectedSessions ?? ev.expected_sessions ?? ev.sessionsCount ?? 1) || 1,
  )
  const rawTargetHours = ev.targetHours ?? ev.target_hours ?? ev.requiredHours ?? ev.required_hours ?? null
  const targetHours =
    rawTargetHours !== null &&
    rawTargetHours !== undefined &&
    rawTargetHours !== '' &&
    Number.isFinite(Number(rawTargetHours))
      ? Number(rawTargetHours)
      : null

  const rawStaff = Array.isArray(ev.staff) ? ev.staff : Array.isArray(ev.team) ? ev.team : []
  const rawApproval = String(ev.approvalStatus ?? ev.approval_status ?? 'approved').trim().toLowerCase()
  const approvalStatus =
    rawApproval === 'pending_approval' || rawApproval === 'pending'
      ? 'pending_approval'
      : rawApproval === 'rejected'
        ? 'rejected'
        : 'approved'
  const rejectionReason = String(ev.rejectionReason ?? ev.rejection_reason ?? '').trim()

  return {
    ...ev,
    id: String(ev.id ?? ev.eventId ?? ev._id ?? ''),
    title: ev.title || ev.name || 'Untitled Event',
    type,
    campus: ev.campus || 'Kampala Central Office',
    venue: ev.venue || ev.location || ev.campus || 'Kampala Central Office',
    approvalStatus,
    rejectionReason,
    approvedBy: ev.approvedBy || ev.approved_by || null,
    approvedAt: ev.approvedAt || ev.approved_at || null,
    date: startDate,
    startDate,
    endDate,
    startTime,
    endTime,
    durationSpan,
    durationType: durationSpan,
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
    intervalConfig: normalizeIntervalConfig(ev.intervalConfig || ev.interval_config, durationSpan),
    customFields: normalizeCustomFields(ev.customFields || ev.custom_fields),
    staff: rawStaff.map(normalizeStaffMember),
    myEventRole: ev.myEventRole || ev.effectiveRole || ev.myRole || null,
    createdBy: ev.createdBy || ev.created_by || null,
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
          : rawStatus === 'checked_out' ||
              rawStatus === 'checked-out' ||
              rawStatus === 'completed' ||
              rawStatus === 'registered'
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

  const customResponses =
    att.customResponses && typeof att.customResponses === 'object'
      ? att.customResponses
      : att.custom_responses && typeof att.custom_responses === 'object'
        ? att.custom_responses
        : att.responses && typeof att.responses === 'object'
          ? att.responses
          : {}

  return {
    ...att,
    id: String(att.id ?? att.attendeeId ?? att.userId ?? ''),
    name: att.name || att.fullName || att.walkInName || 'Attendee',
    email: att.email || att.walkInEmail || '',
    team: att.team || att.organization || '',
    track: String(badge).trim() || 'Guest',
    passCode: att.passCode || att.pass_code || att.code || '',
    checkedIn: isCheckedIn,
    checkedInAt,
    checkedOutAt,
    rawStatus,
    rsvpStatus: isCheckedIn
      ? 'checked_in'
      : rawStatus === 'checked_out' || rawStatus === 'completed' || checkedOutAt || sessionsAttended > 0
        ? 'checked_out'
        : 'registered',
    sessionsAttended,
    totalMinutesSpent,
    isWalkIn: Boolean(att.isWalkIn || att.is_walk_in || att.walkIn),
    customResponses,
  }
}

function resolveEffectiveEventRole(ev, profile, globalRole) {
  const normGlobal = String(globalRole || 'supervisor').toLowerCase()
  if (normGlobal === 'super_admin' || normGlobal === 'programme_admin' || normGlobal === 'admin') {
    return 'programme_admin'
  }
  if (!ev) {
    if (normGlobal === 'auditor') return 'event_auditor'
    if (normGlobal === 'campus_admin') return 'event_admin'
    return 'event_supervisor'
  }
  const serverRole = String(ev.myEventRole || '').toLowerCase()
  if (EFFECTIVE_ROLE_META[serverRole]) return serverRole

  const userEmail = String(profile?.email || '').trim().toLowerCase()
  const userId = profile?.id ? String(profile.id) : null
  const staffMatch = (ev.staff || []).find(
    (s) => (userId && s.userId && s.userId === userId) || (userEmail && s.email && s.email === userEmail),
  )
  if (staffMatch && EFFECTIVE_ROLE_META[staffMatch.role]) {
    return staffMatch.role
  }
  if (userId && ev.createdBy && String(ev.createdBy) === userId) {
    return 'event_admin'
  }
  if (normGlobal === 'campus_admin') return 'event_admin'
  if (normGlobal === 'supervisor') return 'event_supervisor'
  if (normGlobal === 'auditor') return 'event_auditor'
  return 'event_auditor'
}

function getEventPermissions(effectiveRole) {
  const isAdmin = effectiveRole === 'programme_admin' || effectiveRole === 'event_admin'
  const isSupervisor = effectiveRole === 'event_supervisor'
  const isMarshal = effectiveRole === 'checkin_marshal'
  return {
    role: effectiveRole,
    canManageEvent: isAdmin,
    canEditSettings: isAdmin,
    canManageTeam: isAdmin,
    canManageAttendees: isAdmin || isSupervisor,
    canOperateDesk: isAdmin || isSupervisor || isMarshal,
    isReadOnly: !isAdmin && !isSupervisor && !isMarshal,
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
    const err = new Error((data && (data.error || data.message)) || `Request failed (${res.status})`)
    err.status = res.status
    throw err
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

function EventRoleBadge({ roleKey }) {
  const meta = EFFECTIVE_ROLE_META[roleKey] || EFFECTIVE_ROLE_META.event_auditor
  return (
    <span
      className="badge"
      title={`Your effective permission level on this event: ${meta.label}`}
      style={{
        background: meta.bg,
        color: meta.fg,
        border: '1px solid transparent',
        fontWeight: 600,
      }}
    >
      <Icon name={meta.icon} size={11} strokeWidth={2} />
      {meta.label}
    </span>
  )
}

function StaffRolePill({ role }) {
  const meta = STAFF_ROLE_META[role] || STAFF_ROLE_META.event_supervisor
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
      {meta.label}
    </span>
  )
}

function ApprovalStatusBadge({ status, rejectionReason, compact = false }) {
  const norm = status === 'pending_approval' || status === 'rejected' ? status : 'approved'
  if (norm === 'pending_approval') {
    return (
      <span
        className="badge"
        data-testid="event-approval-badge"
        data-approval-status="pending_approval"
        style={{
          background: 'var(--amber-100)',
          color: 'var(--status-late-fg)',
          border: '1px solid rgba(201, 138, 46, 0.45)',
          fontWeight: 600,
        }}
      >
        <Icon name="clock" size={12} strokeWidth={2.1} />
        Awaiting Admin Permission
      </span>
    )
  }
  if (norm === 'rejected') {
    const reasonText = String(rejectionReason || '').trim()
    return (
      <span
        className="badge"
        data-testid="event-approval-badge"
        data-approval-status="rejected"
        title={reasonText ? `Rejected: ${reasonText}` : 'Rejected'}
        style={{
          background: 'var(--danger-bg)',
          color: 'var(--danger)',
          border: '1px solid rgba(151, 59, 59, 0.35)',
          fontWeight: 600,
        }}
      >
        <Icon name="x" size={12} strokeWidth={2.2} />
        {reasonText && !compact ? `Rejected — ${reasonText}` : 'Rejected'}
      </span>
    )
  }
  return (
    <span
      className="badge"
      data-testid="event-approval-badge"
      data-approval-status="approved"
      style={{
        background: 'var(--status-present-bg)',
        color: 'var(--status-present-fg)',
        border: '1px solid rgba(31, 111, 74, 0.25)',
        fontWeight: 600,
      }}
    >
      <Icon name="checkCircle" size={12} strokeWidth={2.1} />
      Approved &amp; Live
    </span>
  )
}

/* ---------------- Reusable Custom Tracking Fields Builder ---------------- */

function CustomFieldsBuilder({ fields, onChange, disabled = false }) {
  const handleAdd = () => {
    const nextIdx = fields.length + 1
    onChange([
      ...fields,
      {
        id: `cf_${Date.now()}_${nextIdx}`,
        key: '',
        label: '',
        type: 'text',
        required: false,
        optionsText: '',
      },
    ])
  }

  const handleUpdate = (idx, patch) => {
    onChange(fields.map((item, i) => (i === idx ? { ...item, ...patch } : item)))
  }

  const handleRemove = (idx) => {
    onChange(fields.filter((_, i) => i !== idx))
  }

  return (
    <div className="stack stack-10">
      <div className="row between" style={{ alignItems: 'center', gap: 8 }}>
        <div>
          <div className="strong ink" style={{ fontSize: 13 }}>
            Custom Tracking Fields ({fields.length})
          </div>
          <div className="caption muted">
            Define event-specific columns tracked per attendee (e.g. T-Shirt Size, School, Team #, Dietary).
          </div>
        </div>
        {!disabled && (
          <Button
            type="button"
            variant="secondary"
            style={{ height: 32, fontSize: 12, padding: '0 12px' }}
            onClick={handleAdd}
          >
            <Icon name="plus" size={14} />
            Add Field
          </Button>
        )}
      </div>

      {fields.length === 0 ? (
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px dashed var(--line-strong)',
            background: 'var(--paper)',
            fontSize: 12,
            color: 'var(--text-secondary)',
          }}
        >
          No custom tracking fields defined yet. Standard fields (Name, Email, Track/Badge, Pass Code) are always
          tracked.
        </div>
      ) : (
        <div className="stack stack-8">
          {fields.map((field, idx) => (
            <div
              key={field.id || idx}
              style={{
                padding: 12,
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--line)',
                background: 'var(--paper)',
              }}
              className="stack stack-8"
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr auto auto', gap: 8, alignItems: 'center' }}>
                <input
                  className="input"
                  style={{ height: 36 }}
                  placeholder="Field label (e.g. T-Shirt Size)"
                  value={field.label}
                  disabled={disabled}
                  onChange={(e) => handleUpdate(idx, { label: e.target.value })}
                  aria-label={`Custom field ${idx + 1} label`}
                />
                <select
                  className="select"
                  style={{ height: 36 }}
                  value={field.type}
                  disabled={disabled}
                  onChange={(e) => handleUpdate(idx, { type: e.target.value })}
                  aria-label={`Custom field ${idx + 1} type`}
                >
                  <option value="text">Text</option>
                  <option value="number">Number</option>
                  <option value="select">Select (options)</option>
                </select>
                <label className="row row-6" style={{ fontSize: 12, cursor: disabled ? 'default' : 'pointer', whiteSpace: 'nowrap' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(field.required)}
                    disabled={disabled}
                    onChange={(e) => handleUpdate(idx, { required: e.target.checked })}
                  />
                  Required
                </label>
                {!disabled && (
                  <button
                    type="button"
                    className="btn btn--icon"
                    style={{ width: 32, height: 32 }}
                    onClick={() => handleRemove(idx)}
                    aria-label={`Remove custom field ${field.label || idx + 1}`}
                    title="Remove field"
                  >
                    <Icon name="x" size={15} />
                  </button>
                )}
              </div>

              {field.type === 'select' && (
                <input
                  className="input"
                  style={{ height: 34, fontSize: 12 }}
                  placeholder="Comma-separated options (e.g. S, M, L, XL)"
                  value={field.optionsText ?? (Array.isArray(field.options) ? field.options.join(', ') : '')}
                  disabled={disabled}
                  onChange={(e) => handleUpdate(idx, { optionsText: e.target.value })}
                  aria-label={`Custom field ${idx + 1} options`}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function serializeCustomFieldsForPayload(draftFields) {
  return (draftFields || [])
    .map((f, idx) => {
      const label = String(f.label || '').trim()
      if (!label) return null
      const type = f.type === 'number' || f.type === 'select' ? f.type : 'text'
      const rawOptions = f.optionsText !== undefined ? f.optionsText : Array.isArray(f.options) ? f.options.join(', ') : ''
      const options =
        type === 'select'
          ? String(rawOptions)
              .split(',')
              .map((o) => o.trim())
              .filter(Boolean)
          : []
      const key = String(f.key || slugifyFieldKey(label, idx)).trim()
      return {
        id: f.id && !String(f.id).startsWith('cf_') ? f.id : key,
        key,
        label,
        type,
        required: Boolean(f.required),
        ...(type === 'select' ? { options } : {}),
      }
    })
    .filter(Boolean)
}

function toDraftCustomFields(fields) {
  return (fields || []).map((f) => ({
    ...f,
    optionsText: Array.isArray(f.options) ? f.options.join(', ') : '',
  }))
}

function parseBulkAttendeesText(rawText, defaultTrack, customFields = []) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const rows = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Skip header line if it looks like "name,email,..."
    if (i === 0 && /^name\s*[,\t;]/i.test(line)) continue
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','
    const parts = line.split(sep).map((p) => p.trim())
    const name = parts[0] || ''
    if (!name) continue
    const email = parts[1] || ''
    const track = parts[2] || defaultTrack || 'Guest'
    const team = parts[3] || ''
    const customResponses = {}
    customFields.forEach((cf, cfIdx) => {
      const val = parts[4 + cfIdx]
      if (val !== undefined && val !== '') {
        customResponses[cf.key || cf.id] = cf.type === 'number' && !Number.isNaN(Number(val)) ? Number(val) : val
      }
    })
    rows.push({
      name,
      email,
      track,
      team,
      ...(Object.keys(customResponses).length > 0 ? { customResponses } : {}),
    })
  }
  return rows
}

function createInitialForm(defaultVenue = 'Kampala Central Office') {
  const today = todayIso()
  const resolvedVenue =
    typeof defaultVenue === 'string' && defaultVenue.trim() ? defaultVenue.trim() : 'Kampala Central Office'
  return {
    title: '',
    code: '',
    type: 'hackathon',
    durationSpan: 'single_day',
    venue: resolvedVenue,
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
    intervalConfig: defaultIntervalConfig('single_day'),
    customFields: [],
  }
}

/* ---------------- Tab 4 & Share Modal: Smart Join & Attendance QR ---------------- */

function useEventKioskToken(event, enabled) {
  const rotationSec = Number(event?.intervalConfig?.qrRotationSeconds) || 60
  const [tokenData, setTokenData] = useState(null)
  const [loading, setLoading] = useState(Boolean(enabled))
  const [error, setError] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(rotationSec)
  const effectiveRotationRef = useRef(rotationSec)

  const fetchToken = useCallback(async () => {
    if (!event?.id || !enabled) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await authFetchJson(`/api/events/${encodeURIComponent(event.id)}/kiosk/token`)
      const rot = Number(data?.rotationSeconds ?? data?.qrRotationSeconds ?? rotationSec) || rotationSec
      effectiveRotationRef.current = rot
      setTokenData(data)
      if (data?.expiresAt || data?.expires_at) {
        const exp = data.expiresAt || data.expires_at
        const remain = Math.max(1, Math.round((new Date(exp).getTime() - Date.now()) / 1000))
        setSecondsLeft(Math.min(rot, remain))
      } else {
        setSecondsLeft(rot)
      }
    } catch (err) {
      setError(err.message || 'Could not load rotating kiosk QR token.')
    } finally {
      setLoading(false)
    }
  }, [event?.id, enabled, rotationSec])

  useEffect(() => {
    if (!enabled) return
    fetchToken()
  }, [fetchToken, enabled])

  useEffect(() => {
    if (!enabled) return undefined
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          fetchToken()
          return effectiveRotationRef.current
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [fetchToken, enabled])

  const activeRotation = Number(tokenData?.rotationSeconds ?? rotationSec) || 60
  return { tokenData, loading, error, secondsLeft, activeRotation, fetchToken }
}

function SmartJoinQrBox({ event, tokenData, loading, secondsLeft, activeRotation, onNotify }) {
  const [copiedLink, setCopiedLink] = useState(false)
  const shortCode = event?.code || event?.joinCode || ''
  const fallbackJoinUrl =
    typeof window !== 'undefined' && event?.id
      ? `${window.location.origin}/#/events?event=${encodeURIComponent(event.id)}${shortCode ? `&code=${encodeURIComponent(shortCode)}` : ''}`
      : ''
  const joinUrl = tokenData?.joinUrl || tokenData?.payload || fallbackJoinUrl
  const qrValue = tokenData ? (tokenData.joinUrl || tokenData.payload || tokenData.qrPayload || tokenData.token || '') : ''
  const pct = Math.max(0, Math.min(100, Math.round((secondsLeft / activeRotation) * 100)))

  const handleCopyJoinLink = async () => {
    if (!joinUrl) return
    try {
      await navigator.clipboard.writeText(joinUrl)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1800)
      onNotify?.('Copied Smart Join & Attendance link to clipboard.', 'info')
    } catch {
      onNotify?.(`Join link: ${joinUrl}`, 'info')
    }
  }

  return (
    <div
      style={{
        padding: 20,
        borderRadius: 'var(--radius-lg, 14px)',
        background: '#ffffff',
        border: '2px solid var(--ink-900)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 12,
      }}
    >
      {loading && !qrValue ? (
        <div className="skeleton" style={{ width: 220, height: 220, borderRadius: 8 }} />
      ) : qrValue ? (
        <QRCodeSVG value={tokenData.joinUrl || tokenData.payload || qrValue} size={220} level="M" includeMargin />
      ) : (
        <div
          style={{
            width: 220,
            height: 220,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-secondary)',
            fontSize: 12,
            textAlign: 'center',
          }}
        >
          QR token unavailable
        </div>
      )}

      <div
        className="caption"
        style={{
          textAlign: 'center',
          color: 'var(--ink-900)',
          fontWeight: 500,
          lineHeight: '18px',
        }}
      >
        Participants scan to join (if new) or check in Present (if already registered).
      </div>

      {/* Countdown Bar */}
      <div style={{ width: '100%' }}>
        <div className="row between" style={{ fontSize: 11, marginBottom: 4 }}>
          <span className="muted">Auto-rotates in</span>
          <span className="mono strong" style={{ color: secondsLeft <= 10 ? 'var(--amber-600)' : 'var(--teal-600)' }}>
            {secondsLeft}s / {activeRotation}s
          </span>
        </div>
        <div
          style={{
            height: 6,
            borderRadius: 'var(--radius-full)',
            background: 'var(--paper)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: '100%',
              background: secondsLeft <= 10 ? 'var(--amber-500)' : 'var(--teal-600)',
              transition: 'width 900ms linear',
            }}
          />
        </div>
      </div>

      {joinUrl && (
        <Button
          variant="primary"
          style={{ width: '100%', height: 34, fontSize: 12, padding: '0 12px' }}
          onClick={handleCopyJoinLink}
        >
          <Icon name={copiedLink ? 'check' : 'qr'} size={14} />
          {copiedLink ? 'Copied Join Link' : 'Copy Join Link'}
        </Button>
      )}
    </div>
  )
}

function EventKioskQrTab({ event, liveStats, onCopyCode, copiedCode, onNotify }) {
  const isApproved = event?.approvalStatus === 'approved'
  const { tokenData, loading, error, secondsLeft, activeRotation, fetchToken } = useEventKioskToken(event, isApproved)

  if (!isApproved) {
    return (
      <section className="card card--flat stack stack-12" data-testid="kiosk-awaiting-approval">
        <div className="inline-note inline-note--warn">
          <Icon name="lock" size={16} />
          <span>
            Waiting for an Admin to permit this event before attendees can join or Kiosk QR can activate
            {event?.approvalStatus === 'rejected' && event?.rejectionReason
              ? ` (Rejected: ${event.rejectionReason})`
              : ''}
          </span>
        </div>
      </section>
    )
  }

  const shortCode = event?.code || event?.joinCode || ''
  const activeCount = tokenData?.activeNowCount ?? liveStats.checkedIn

  return (
    <section className="card card--flat stack stack-16">
      <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div>
          <h3 className="strong ink" style={{ fontSize: 16 }}>
            Smart Join &amp; Attendance QR
          </h3>
          <div className="caption muted">
            Rotating join &amp; check-in QR for <strong>{event.title}</strong> — rotates every {activeRotation}s.
          </div>
        </div>
        <div className="row row-8">
          <Button
            variant="secondary"
            style={{ height: 34, fontSize: 12, padding: '0 12px' }}
            onClick={fetchToken}
            loading={loading}
          >
            <Icon name="refresh" size={14} />
            Rotate Now
          </Button>
        </div>
      </div>

      {error && (
        <div className="inline-note inline-note--error">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(240px, 280px) minmax(0, 1fr)',
          gap: 20,
          alignItems: 'center',
        }}
      >
        <SmartJoinQrBox
          event={event}
          tokenData={tokenData}
          loading={loading}
          secondsLeft={secondsLeft}
          activeRotation={activeRotation}
          onNotify={onNotify}
        />

        {/* Live Kiosk Telemetry */}
        <div className="stack stack-12">
          <div
            style={{
              padding: 14,
              borderRadius: 'var(--radius-md)',
              background: 'var(--paper)',
              border: '1px solid var(--line)',
            }}
          >
            <div className="caption muted mb-4">Short Join Code</div>
            <div className="row between" style={{ alignItems: 'center', gap: 10 }}>
              <span
                className="mono strong ink"
                style={{ fontSize: 26, letterSpacing: '0.1em' }}
              >
                {shortCode || '—'}
              </span>
              {shortCode && (
                <Button
                  variant="secondary"
                  style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                  onClick={onCopyCode}
                >
                  {copiedCode ? 'Copied' : 'Copy Code'}
                </Button>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div
              style={{
                padding: 12,
                borderRadius: 'var(--radius-md)',
                background: 'var(--paper)',
                border: '1px solid var(--line)',
              }}
            >
              <div className="caption muted">Active Attendees</div>
              <div className="strong mono" style={{ fontSize: 20, color: 'var(--teal-600)', marginTop: 2 }}>
                {activeCount} / {liveStats.capacity}
              </div>
              <div className="caption muted">{liveStats.registered} registered</div>
            </div>
            <div
              style={{
                padding: 12,
                borderRadius: 'var(--radius-md)',
                background: 'var(--paper)',
                border: '1px solid var(--line)',
              }}
            >
              <div className="caption muted">Venue</div>
              <div className="strong ink" style={{ fontSize: 14, marginTop: 4 }}>
                {event.venue}
              </div>
              <div className="caption muted">
                {formatDateRange(event.startDate, event.endDate)}
              </div>
            </div>
          </div>

          <div
            style={{
              padding: 12,
              borderRadius: 'var(--radius-md)',
              background: 'var(--paper)',
              border: '1px solid var(--line)',
              fontSize: 12,
              color: 'var(--text-secondary)',
            }}
          >
            <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span>
                <strong>Check-In Window:</strong> {event.intervalConfig?.checkInOpen || '08:30'} –{' '}
                {event.intervalConfig?.checkInClose || '11:00'}
              </span>
              <span>
                <strong>Late After:</strong> {event.intervalConfig?.lateAfter || '09:15'}
              </span>
              <span>
                <strong>Check-Out Open:</strong> {event.intervalConfig?.checkOutOpen || '15:00'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/* =========================== Main Component =========================== */

export function EventsManager() {
  const store = useStore()
  const { queue = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const defaultCampus = profile.campus || 'Kampala Central Office'
  const isGlobalAuditor = role === 'auditor'

  const [events, setEvents] = useState([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [eventsError, setEventsError] = useState('')

  const [modeFilter, setModeFilter] = useState('all')
  const [durationFilter, setDurationFilter] = useState('all')
  const [eventSearch, setEventSearch] = useState('')
  const [selectedEventId, setSelectedEventId] = useState('')
  const [studioTab, setStudioTab] = useState('attendees') // 'attendees' | 'team' | 'settings' | 'kiosk'

  // Attendees state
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
  const [notice, setNotice] = useState(null)

  // Add / Import Attendees sheet state
  const [addAttendeeOpen, setAddAttendeeOpen] = useState(false)
  const [addAttendeeMode, setAddAttendeeMode] = useState('single') // 'single' | 'bulk'
  const [singleAttendee, setSingleAttendee] = useState({
    name: '',
    email: '',
    track: 'Guest',
    team: '',
    customResponses: {},
  })
  const [bulkText, setBulkText] = useState('')
  const [bulkDefaultTrack, setBulkDefaultTrack] = useState('Guest')
  const [addAttendeeBusy, setAddAttendeeBusy] = useState(false)
  const [addAttendeeError, setAddAttendeeError] = useState('')

  // Event Team (staff) state
  const [staffList, setStaffList] = useState([])
  const [loadingStaff, setLoadingStaff] = useState(false)
  const [staffForm, setStaffForm] = useState({ name: '', email: '', role: 'event_supervisor' })
  const [staffBusy, setStaffBusy] = useState(false)
  const [removingStaffId, setRemovingStaffId] = useState(null)

  // Interval & Custom Fields editor state (Tab 3)
  const [settingsInterval, setSettingsInterval] = useState(defaultIntervalConfig('single_day'))
  const [settingsCustomFields, setSettingsCustomFields] = useState([])
  const [settingsBusy, setSettingsBusy] = useState(false)

  // Create event sheet state
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState(() => createInitialForm(defaultCampus))
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState('')
  const [shareQrEvent, setShareQrEvent] = useState(null)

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
      const data = await authFetchJson('/api/events?staffOnly=true')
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
      if (data?.event) {
        const updatedEv = normalizeEvent(data.event)
        setEvents((prev) => prev.map((e) => (e.id === updatedEv.id ? { ...e, ...updatedEv } : e)))
      }
    } catch (err) {
      setAttendeesError(err.message || 'Could not load attendee roster.')
      setAttendees([])
    } finally {
      setLoadingAttendees(false)
    }
  }, [])

  const loadStaff = useCallback(async (eventId, fallbackStaff = []) => {
    if (!eventId) {
      setStaffList([])
      return
    }
    setLoadingStaff(true)
    try {
      const data = await authFetchJson(`/api/events/${encodeURIComponent(eventId)}/staff`)
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.staff)
          ? data.staff
          : Array.isArray(data?.items)
            ? data.items
            : fallbackStaff
      setStaffList(rawList.map(normalizeStaffMember))
    } catch (err) {
      // If endpoint is not separate or returns 404, gracefully use event.staff
      if (err.status === 404) {
        setStaffList((fallbackStaff || []).map(normalizeStaffMember))
      } else {
        setStaffList((fallbackStaff || []).map(normalizeStaffMember))
      }
    } finally {
      setLoadingStaff(false)
    }
  }, [])

  useEffect(() => {
    loadEvents()
  }, [loadEvents])

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) || null,
    [events, selectedEventId],
  )

  useEffect(() => {
    if (selectedEventId) {
      loadAttendees(selectedEventId)
    } else {
      setAttendees([])
    }
  }, [selectedEventId, loadAttendees])

  useEffect(() => {
    if (selectedEvent) {
      setStaffList(selectedEvent.staff || [])
      setSettingsInterval(normalizeIntervalConfig(selectedEvent.intervalConfig, selectedEvent.durationSpan))
      setSettingsCustomFields(toDraftCustomFields(selectedEvent.customFields))
      loadStaff(selectedEvent.id, selectedEvent.staff || [])
    } else {
      setStaffList([])
    }
  }, [selectedEvent?.id, loadStaff])

  // Keep Tab 3 editor synced when event config updates from server
  useEffect(() => {
    if (selectedEvent) {
      setSettingsInterval(normalizeIntervalConfig(selectedEvent.intervalConfig, selectedEvent.durationSpan))
      setSettingsCustomFields(toDraftCustomFields(selectedEvent.customFields))
    }
  }, [selectedEvent?.intervalConfig, selectedEvent?.customFields])

  // Effective per-event role & permissions
  const effectiveRole = useMemo(
    () => resolveEffectiveEventRole(selectedEvent ? { ...selectedEvent, staff: staffList } : null, profile, role),
    [selectedEvent, staffList, profile, role],
  )
  const perms = useMemo(() => getEventPermissions(effectiveRole), [effectiveRole])
  const isEventApproved = selectedEvent?.approvalStatus === 'approved'

  useEffect(() => {
    if (selectedEvent && !isEventApproved && studioTab === 'kiosk') {
      setStudioTab('attendees')
    }
  }, [selectedEvent, isEventApproved, studioTab])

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

  useEffect(() => {
    if (filteredEvents.length > 0 && !filteredEvents.some((e) => e.id === selectedEventId)) {
      setSelectedEventId(filteredEvents[0].id)
    }
  }, [filteredEvents, selectedEventId])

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

  const liveStats = useMemo(() => {
    if (!selectedEvent) return { checkedIn: 0, registered: 0, capacity: 100, pct: 0 }
    const checkedInFromRoster = attendees.filter((a) => a.checkedIn).length
    const checkedIn = attendees.length > 0 ? checkedInFromRoster : selectedEvent.activeNowCount
    const registered = Math.max(attendees.length, selectedEvent.registered, checkedIn)
    const capacity = Math.max(selectedEvent.capacity, 1)
    const pct = Math.min(100, Math.round((checkedIn / capacity) * 100))
    return { checkedIn, registered, capacity, pct }
  }, [selectedEvent, attendees])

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
      const customMatch = Object.values(att.customResponses || {}).some((v) =>
        String(v ?? '').toLowerCase().includes(q),
      )
      return (
        att.name.toLowerCase().includes(q) ||
        att.email.toLowerCase().includes(q) ||
        att.passCode.toLowerCase().includes(q) ||
        att.track.toLowerCase().includes(q) ||
        att.team.toLowerCase().includes(q) ||
        customMatch
      )
    })
  }, [attendees, attendeeStatusFilter, trackFilter, attendeeSearch])

  const parsedBulkPreview = useMemo(
    () => parseBulkAttendeesText(bulkText, bulkDefaultTrack, selectedEvent?.customFields || []),
    [bulkText, bulkDefaultTrack, selectedEvent?.customFields],
  )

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
              registered: Math.max(registered, activeNow),
            }
          : ev,
      ),
    )
  }, [])

  /* ---------------- Desk & Attendee Handlers ---------------- */

  const handleDeskCheckIn = async (attendee) => {
    if (!selectedEvent || !perms.canOperateDesk || selectedEvent.approvalStatus !== 'approved') return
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
    if (!selectedEvent || !perms.canOperateDesk || selectedEvent.approvalStatus !== 'approved') return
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

  const handleRemoveAttendee = async (attendee) => {
    if (!selectedEvent || !perms.canManageAttendees) return
    if (!window.confirm(`Remove "${attendee.name}" from ${selectedEvent.title}?`)) return
    setBusyAttendeeId(attendee.id)
    setNotice(null)
    try {
      const res = await authFetchJson(
        `/api/events/${encodeURIComponent(selectedEvent.id)}/attendees/${encodeURIComponent(attendee.id)}`,
        { method: 'DELETE' },
      )
      setAttendees((prev) => {
        const next = prev.filter((a) => a.id !== attendee.id)
        syncSelectedEventCounts(selectedEvent.id, next, res?.event)
        return next
      })
      notify(`Removed ${attendee.name} from this event.`, 'info')
    } catch (err) {
      notify(err.message || 'Could not remove attendee.', 'error')
    } finally {
      setBusyAttendeeId(null)
    }
  }

  const handlePassCodeCheckIn = async (e) => {
    e.preventDefault()
    if (!selectedEvent || !perms.canOperateDesk || selectedEvent.approvalStatus !== 'approved') return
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
    if (!selectedEvent || !perms.canOperateDesk || selectedEvent.approvalStatus !== 'approved') return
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

  const openAddAttendeeModal = () => {
    const defaultTrack = selectedEvent?.tracks?.[0] || 'Guest'
    setSingleAttendee({
      name: '',
      email: '',
      track: defaultTrack,
      team: '',
      customResponses: {},
    })
    setBulkDefaultTrack(defaultTrack)
    setBulkText('')
    setAddAttendeeError('')
    setAddAttendeeMode('single')
    setAddAttendeeOpen(true)
  }

  const handleSubmitAddAttendees = async (e) => {
    e.preventDefault()
    if (!selectedEvent || !perms.canManageAttendees) return
    setAddAttendeeError('')

    if (addAttendeeMode === 'single') {
      const name = singleAttendee.name.trim()
      if (!name) {
        setAddAttendeeError('Attendee name is required.')
        return
      }
      for (const cf of selectedEvent.customFields || []) {
        const val = singleAttendee.customResponses?.[cf.key || cf.id]
        if (cf.required && (val === undefined || String(val).trim() === '')) {
          setAddAttendeeError(`"${cf.label}" is required for this event.`)
          return
        }
      }
      setAddAttendeeBusy(true)
      try {
        await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/attendees`, {
          method: 'POST',
          body: {
            name,
            email: singleAttendee.email.trim(),
            track: singleAttendee.track || selectedEvent.tracks?.[0] || 'Guest',
            team: singleAttendee.team.trim(),
            customResponses: singleAttendee.customResponses,
          },
        })
        setAddAttendeeOpen(false)
        await loadAttendees(selectedEvent.id)
        await loadEvents()
        notify(`Added ${name} to ${selectedEvent.title}.`, 'info')
      } catch (err) {
        setAddAttendeeError(err.message || 'Could not add attendee.')
      } finally {
        setAddAttendeeBusy(false)
      }
    } else {
      if (parsedBulkPreview.length === 0) {
        setAddAttendeeError(
          'Paste at least one attendee line (e.g. "Daniel Ssemakula, daniel@example.org, Hacker").',
        )
        return
      }
      setAddAttendeeBusy(true)
      try {
        const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/attendees`, {
          method: 'POST',
          body: { attendees: parsedBulkPreview },
        })
        const addedCount = res?.addedCount ?? res?.added?.length ?? parsedBulkPreview.length
        setAddAttendeeOpen(false)
        await loadAttendees(selectedEvent.id)
        await loadEvents()
        notify(`Imported ${addedCount} attendee${addedCount === 1 ? '' : 's'} into ${selectedEvent.title}.`, 'info')
      } catch (err) {
        setAddAttendeeError(err.message || 'Bulk import failed.')
      } finally {
        setAddAttendeeBusy(false)
      }
    }
  }

  /* ---------------- Event Team (Staff) Handlers ---------------- */

  const handleAssignStaff = async (e) => {
    e.preventDefault()
    if (!selectedEvent || !perms.canManageTeam) return
    const email = staffForm.email.trim().toLowerCase()
    const name = staffForm.name.trim()
    if (!email) {
      notify('Enter the staff member email address.', 'warn')
      return
    }
    setStaffBusy(true)
    setNotice(null)
    try {
      const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}/staff`, {
        method: 'POST',
        body: {
          name: name || email.split('@')[0],
          email,
          role: staffForm.role,
        },
      })
      const nextStaff = Array.isArray(res?.staff)
        ? res.staff.map(normalizeStaffMember)
        : res?.member
          ? [...staffList.filter((s) => s.email !== email), normalizeStaffMember(res.member)]
          : null
      if (nextStaff) {
        setStaffList(nextStaff)
        setEvents((prev) => prev.map((ev) => (ev.id === selectedEvent.id ? { ...ev, staff: nextStaff } : ev)))
      } else {
        await loadStaff(selectedEvent.id, staffList)
      }
      setStaffForm({ name: '', email: '', role: 'event_supervisor' })
      notify(`Assigned ${name || email} as ${STAFF_ROLE_META[staffForm.role]?.label || staffForm.role}.`, 'info')
    } catch (err) {
      notify(err.message || 'Could not assign event staff.', 'error')
    } finally {
      setStaffBusy(false)
    }
  }

  const handleRemoveStaff = async (member) => {
    if (!selectedEvent || !perms.canManageTeam) return
    if (!window.confirm(`Remove ${member.name} (${STAFF_ROLE_META[member.role]?.label || member.role}) from this event?`)) {
      return
    }
    setRemovingStaffId(member.id)
    setNotice(null)
    try {
      const res = await authFetchJson(
        `/api/events/${encodeURIComponent(selectedEvent.id)}/staff/${encodeURIComponent(member.id)}`,
        { method: 'DELETE' },
      )
      const nextStaff = Array.isArray(res?.staff)
        ? res.staff.map(normalizeStaffMember)
        : staffList.filter((s) => s.id !== member.id)
      setStaffList(nextStaff)
      setEvents((prev) => prev.map((ev) => (ev.id === selectedEvent.id ? { ...ev, staff: nextStaff } : ev)))
      notify(`Removed ${member.name} from this event's team.`, 'info')
    } catch (err) {
      notify(err.message || 'Could not remove staff member.', 'error')
    } finally {
      setRemovingStaffId(null)
    }
  }

  /* ---------------- Tab 3: Save Interval & Custom Fields ---------------- */

  const handleSaveSettings = async (e) => {
    e.preventDefault()
    if (!selectedEvent || !perms.canManageEvent) return
    setSettingsBusy(true)
    setNotice(null)
    try {
      const cleanedFields = serializeCustomFieldsForPayload(settingsCustomFields)
      const cleanedInterval = {
        cadence: settingsInterval.cadence,
        checkInOpen: settingsInterval.checkInOpen,
        lateAfter: settingsInterval.lateAfter,
        checkInClose: settingsInterval.checkInClose,
        checkOutOpen: settingsInterval.checkOutOpen,
        qrRotationSeconds: Number(settingsInterval.qrRotationSeconds) || 60,
        minSessionMinutes: Math.max(0, Math.round(Number(settingsInterval.minSessionMinutes) || 0)),
      }
      const res = await authFetchJson(`/api/events/${encodeURIComponent(selectedEvent.id)}`, {
        method: 'PATCH',
        body: {
          intervalConfig: cleanedInterval,
          customFields: cleanedFields,
        },
      })
      const updated = res?.event
        ? normalizeEvent(res.event)
        : { ...selectedEvent, intervalConfig: cleanedInterval, customFields: cleanedFields }
      setEvents((prev) => prev.map((ev) => (ev.id === selectedEvent.id ? updated : ev)))
      setSettingsInterval(updated.intervalConfig)
      setSettingsCustomFields(toDraftCustomFields(updated.customFields))
      notify('Saved event interval rules and custom tracking fields.', 'info')
    } catch (err) {
      notify(err.message || 'Could not update event configuration.', 'error')
    } finally {
      setSettingsBusy(false)
    }
  }

  /* ---------------- CSV Export, Join Code, Fullscreen Kiosk ---------------- */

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

  /* ---------------- Create Event Form Handlers ---------------- */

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
        intervalConfig: {
          ...prev.intervalConfig,
          cadence: meta.defaultCadence || prev.intervalConfig.cadence,
        },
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
    if (isGlobalAuditor) return
    setCreateError('')
    const title = createForm.title.trim()
    const venue = createForm.venue.trim() || defaultCampus
    const capacity = Number(createForm.capacity)
    const startDate = createForm.startDate || todayIso()
    const isSingle = createForm.durationSpan === 'short' || createForm.durationSpan === 'single_day'
    const endDate = isSingle ? startDate : createForm.endDate || startDate
    const expectedSessions = Number(createForm.expectedSessions)
    const targetHoursRaw = String(createForm.targetHours ?? '').trim()
    const targetHours = targetHoursRaw ? Number(targetHoursRaw) : null
    const customCode = createForm.code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 12)

    if (!title) {
      setCreateError('Unique event name is required.')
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
    const customFields = serializeCustomFieldsForPayload(createForm.customFields)
    const intervalConfig = {
      cadence: createForm.intervalConfig.cadence,
      checkInOpen: createForm.intervalConfig.checkInOpen,
      lateAfter: createForm.intervalConfig.lateAfter,
      checkInClose: createForm.intervalConfig.checkInClose,
      checkOutOpen: createForm.intervalConfig.checkOutOpen,
      qrRotationSeconds: Number(createForm.intervalConfig.qrRotationSeconds) || 60,
      minSessionMinutes: Math.max(0, Math.round(Number(createForm.intervalConfig.minSessionMinutes) || 0)),
    }

    setCreateBusy(true)
    try {
      const payload = {
        title,
        ...(customCode ? { code: customCode, joinCode: customCode } : {}),
        type: createForm.type,
        durationType: createForm.durationSpan,
        durationSpan: createForm.durationSpan,
        durationLabel: spanMeta.label,
        venue,
        date: startDate,
        startDate,
        endDate,
        startTime: createForm.startTime || '09:00',
        endTime: createForm.endTime || '17:00',
        expectedSessions: Math.round(expectedSessions),
        ...(targetHours !== null ? { targetHours, requiredHours: targetHours } : {}),
        capacity,
        allowWalkIns: Boolean(createForm.allowWalkIns),
        tracks,
        description: createForm.description.trim(),
        intervalConfig,
        customFields,
      }
      const created = await authFetchJson('/api/events', {
        method: 'POST',
        body: payload,
      })
      const createdEvent = normalizeEvent(created?.event || created || payload)
      setCreateOpen(false)
      setCreateForm(createInitialForm(defaultCampus))
      await loadEvents()
      if (createdEvent.id) {
        setSelectedEventId(createdEvent.id)
        setStudioTab('attendees')
      }
      if (createdEvent.approvalStatus !== 'approved') {
        notify(
          `Submitted "${createdEvent.title}" (${createdEvent.joinCode || 'pending'}) — awaiting Admin permission before attendees can join or Kiosk QR activates.`,
          'warn',
        )
      } else {
        notify(`Created isolated event "${createdEvent.title}" (${createdEvent.joinCode || 'ready'}).`, 'info')
      }
    } catch (err) {
      setCreateError(err.message || 'Could not create event.')
    } finally {
      setCreateBusy(false)
    }
  }

  return (
    <SupervisorShell queueCount={queue.length} active="events">
      <PageHead
        eyebrow="Isolated Event Studio"
        title="Events, Hackathons & Occasions"
        meta="Each event has its own custom tracking fields, attendance intervals, isolated attendees, dedicated team, and rotating kiosk QR."
        actions={
          <>
            <Button
              variant="secondary"
              style={{ height: 40 }}
              onClick={() => {
                loadEvents()
                if (selectedEventId) {
                  loadAttendees(selectedEventId)
                  loadStaff(selectedEventId, selectedEvent?.staff || [])
                }
              }}
              disabled={loadingEvents}
            >
              <Icon name="refresh" size={16} />
              Refresh
            </Button>
            {!isGlobalAuditor && (
              <Button
                variant="primary"
                style={{ height: 40 }}
                onClick={() => {
                  setCreateError('')
                  setCreateForm(createInitialForm(defaultCampus))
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

      {/* Main Split: Event List + Isolated Event Command Panel */}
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
                ? 'Create your first isolated hackathon, conference, workplace session, occasion, or workshop to start tracking live attendance.'
                : 'No events match your current type, duration, or search filters.'
            }
            action={
              !isGlobalAuditor ? (
                <Button
                  variant="primary"
                  className="mt-16"
                  onClick={() => {
                    setCreateError('')
                    setCreateForm(createInitialForm(defaultCampus))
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
            gridTemplateColumns: 'minmax(270px, 330px) minmax(0, 1fr)',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Left Column: Event List */}
          <div className="stack stack-12">
            {filteredEvents.map((ev) => {
              const isSelected = ev.id === selectedEventId
              const pct = Math.min(100, Math.round((ev.activeNowCount / Math.max(ev.capacity, 1)) * 100))
              const dateRangeText = formatDateRange(ev.startDate, ev.endDate)
              const evRole = resolveEffectiveEventRole(ev, profile, role)
              const selectCard = () => {
                setSelectedEventId(ev.id)
                setAttendeeStatusFilter('all')
                setTrackFilter('All')
                setAttendeeSearch('')
                setNotice(null)
              }
              return (
                <div
                  key={ev.id}
                  role="button"
                  tabIndex={0}
                  onClick={selectCard}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      selectCard()
                    }
                  }}
                  className="card card--flat"
                  style={{
                    textAlign: 'left',
                    width: '100%',
                    padding: 16,
                    cursor: 'pointer',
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
                      <ApprovalStatusBadge
                        status={ev.approvalStatus}
                        rejectionReason={ev.rejectionReason}
                        compact
                      />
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
                  {ev.approvalStatus === 'rejected' && ev.rejectionReason && (
                    <div className="caption mt-4" style={{ color: 'var(--danger)', fontWeight: 600 }}>
                      Rejection reason: {ev.rejectionReason}
                    </div>
                  )}
                  <div className="caption muted mt-4">{ev.venue}</div>
                  <div className="caption muted">
                    {dateRangeText} · {ev.startTime} – {ev.endTime}
                  </div>

                  <div className="row row-6 mt-8" style={{ flexWrap: 'wrap' }}>
                    <span className="caption muted" style={{ fontSize: 11 }}>
                      QR {ev.intervalConfig?.qrRotationSeconds || 60}s
                    </span>
                    {ev.customFields?.length > 0 && (
                      <span className="caption muted" style={{ fontSize: 11 }}>
                        · {ev.customFields.length} custom {ev.customFields.length === 1 ? 'field' : 'fields'}
                      </span>
                    )}
                    <span className="caption muted" style={{ fontSize: 11 }}>
                      · {EFFECTIVE_ROLE_META[evRole]?.label}
                    </span>
                  </div>

                  {/* Live status & mini capacity bar */}
                  <div style={{ marginTop: 10 }}>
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
                  {ev.approvalStatus === 'approved' && (
                    <div className="row end mt-10" style={{ justifyContent: 'flex-end' }}>
                      <Button
                        variant="secondary"
                        style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                        onClick={(e) => {
                          e.stopPropagation()
                          setShareQrEvent(ev)
                        }}
                      >
                        <Icon name="qr" size={12} />
                        Share Join QR
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Right Column: Selected Event Studio Command Panel */}
          {selectedEvent ? (
            <div className="stack stack-16">
              {/* Command Header Card */}
              <section className="card card--flat stack stack-16">
                <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div className="stack stack-4" style={{ flex: '1 1 280px' }}>
                    <div className="row row-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                      <TypePill type={selectedEvent.type} />
                      <DurationPill span={selectedEvent.durationSpan} label={selectedEvent.durationLabel} />
                      <ApprovalStatusBadge
                        status={selectedEvent.approvalStatus}
                        rejectionReason={selectedEvent.rejectionReason}
                      />
                      <EventRoleBadge roleKey={effectiveRole} />
                      <span
                        className="badge"
                        style={{
                          background: liveStats.checkedIn > 0 ? 'var(--status-present-bg)' : 'var(--paper)',
                          color: liveStats.checkedIn > 0 ? 'var(--status-present-fg)' : 'var(--text-secondary)',
                          fontWeight: 600,
                        }}
                      >
                        {liveStats.checkedIn} live now
                      </span>
                      {selectedEvent.joinCode && (
                        <button
                          type="button"
                          onClick={handleCopyJoinCode}
                          title="Copy unique event join code"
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
                      {selectedEvent.allowWalkIns && <span className="badge badge--present">Walk-ins Open</span>}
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
                    {isEventApproved && (
                      <Button
                        variant="secondary"
                        style={{ height: 38, fontSize: 13, padding: '0 14px' }}
                        onClick={() => setShareQrEvent(selectedEvent)}
                      >
                        <Icon name="qr" size={15} />
                        Share Join QR
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      style={{ height: 38, fontSize: 13, padding: '0 14px' }}
                      disabled={!isEventApproved}
                      title={
                        !isEventApproved
                          ? 'Waiting for an Admin to permit this event before attendees can join or Kiosk QR can activate'
                          : 'Open Dedicated Event Kiosk QR'
                      }
                      onClick={() => {
                        if (isEventApproved) setStudioTab('kiosk')
                      }}
                    >
                      <Icon name="qr" size={15} />
                      Event Kiosk QR
                    </Button>
                  </div>
                </div>

                {!isEventApproved && (
                  <div
                    data-testid="event-permission-gate-banner"
                    className={`inline-note inline-note--${selectedEvent.approvalStatus === 'rejected' ? 'error' : 'warn'}`}
                    style={{ alignItems: 'flex-start' }}
                  >
                    <Icon name={selectedEvent.approvalStatus === 'rejected' ? 'alert' : 'lock'} size={16} />
                    <div className="stack stack-4">
                      <span className="strong">
                        Waiting for an Admin to permit this event before attendees can join or Kiosk QR can activate
                      </span>
                      {selectedEvent.approvalStatus === 'rejected' && selectedEvent.rejectionReason && (
                        <span>Rejected by Admin: {selectedEvent.rejectionReason}</span>
                      )}
                    </div>
                  </div>
                )}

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
                        {liveStats.registered} isolated attendees · {liveStats.pct}% filled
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

                {/* Studio Sub-Tabs — strictly filtered to what the current role can access */}
                <div className="segmented" role="tablist" aria-label="Event studio sections" style={{ flexWrap: 'wrap' }}>
                  {STUDIO_TABS.filter((tab) => {
                    if (tab.key === 'team') return perms.canManageTeam || perms.role === 'event_auditor'
                    if (tab.key === 'settings') return perms.canEditSettings || perms.role === 'event_auditor'
                    if (tab.key === 'kiosk') return perms.canOperateDesk
                    return true
                  }).map((tab) => {
                    const isKioskLocked = tab.key === 'kiosk' && !isEventApproved
                    const countSuffix =
                      tab.key === 'attendees'
                        ? ` (${attendees.length})`
                        : tab.key === 'team'
                          ? ` (${staffList.length})`
                          : tab.key === 'settings' && selectedEvent.customFields?.length
                            ? ` (${selectedEvent.customFields.length})`
                            : ''
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        disabled={isKioskLocked}
                        title={
                          isKioskLocked
                            ? 'Waiting for an Admin to permit this event before Kiosk QR can activate'
                            : undefined
                        }
                        aria-selected={studioTab === tab.key}
                        className={studioTab === tab.key ? 'is-active' : ''}
                        onClick={() => {
                          if (!isKioskLocked) setStudioTab(tab.key)
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          opacity: isKioskLocked ? 0.5 : 1,
                          cursor: isKioskLocked ? 'not-allowed' : 'pointer',
                        }}
                      >
                        <Icon name={isKioskLocked ? 'lock' : tab.icon} size={14} />
                        {tab.label}
                        {countSuffix}
                      </button>
                    )
                  })}
                </div>
              </section>

              {/* ================= TAB 1: ATTENDEES & DESK ================= */}
              {studioTab === 'attendees' && (
                <>
                  {/* Instant Desk Check-In Bar */}
                  {perms.canOperateDesk && (
                    <section
                      className="card card--flat stack stack-12"
                      style={{ opacity: isEventApproved ? 1 : 0.65 }}
                      aria-disabled={!isEventApproved}
                    >
                      <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
                        <div className="row row-8" style={{ alignItems: 'center' }}>
                          <Icon name={isEventApproved ? 'scan' : 'lock'} size={16} />
                          <span className="strong ink" style={{ fontSize: 14 }}>
                            Instant Desk Check-In
                          </span>
                          {!isEventApproved && (
                            <span className="caption muted">
                              (Locked until Admin permits event start)
                            </span>
                          )}
                        </div>
                        <div className="segmented" role="tablist" aria-label="Check-in mode">
                          <button
                            type="button"
                            role="tab"
                            disabled={!isEventApproved}
                            aria-selected={checkInTab === 'passcode'}
                            className={checkInTab === 'passcode' ? 'is-active' : ''}
                            onClick={() => setCheckInTab('passcode')}
                          >
                            Pass Code
                          </button>
                          <button
                            type="button"
                            role="tab"
                            disabled={!isEventApproved}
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
                            placeholder="Scan or paste pass code (e.g. HACK-A1B2C3)"
                            value={passCodeInput}
                            disabled={!isEventApproved}
                            onChange={(e) => setPassCodeInput(e.target.value)}
                            aria-label="Attendee pass code"
                          />
                          <Button
                            type="submit"
                            variant="primary"
                            style={{ height: 40, padding: '0 18px' }}
                            loading={checkInBusy}
                            disabled={!isEventApproved}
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
                            disabled={!isEventApproved}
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
                            disabled={!isEventApproved}
                            onChange={(e) => setWalkInEmail(e.target.value)}
                            aria-label="Walk-in email"
                          />
                          <select
                            className="select"
                            style={{ width: 132, height: 40 }}
                            value={walkInTrack}
                            disabled={!isEventApproved}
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
                            disabled={!isEventApproved || !selectedEvent.allowWalkIns}
                            title={
                              !isEventApproved
                                ? 'Waiting for Admin permission to start event'
                                : !selectedEvent.allowWalkIns
                                  ? 'Walk-ins disabled for this event'
                                  : 'Check in walk-in guest'
                            }
                          >
                            <Icon name="plus" size={16} />
                            Check In Walk-In
                          </Button>
                        </form>
                      )}
                    </section>
                  )}

                  {/* Isolated Attendee Roster Card */}
                  <section className="card card--flat stack stack-12">
                    <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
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

                      <div className="row row-8" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                        <select
                          className="select"
                          style={{ width: 140, height: 38 }}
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
                        <label className="search" style={{ width: 195, height: 38 }}>
                          <Icon name="search" size={15} />
                          <input
                            placeholder="Search attendee…"
                            value={attendeeSearch}
                            onChange={(e) => setAttendeeSearch(e.target.value)}
                            aria-label="Search attendees"
                          />
                        </label>
                        {perms.canManageAttendees && (
                          <Button
                            variant="primary"
                            style={{ height: 38, fontSize: 12, padding: '0 14px' }}
                            onClick={openAddAttendeeModal}
                          >
                            <Icon name="plus" size={15} />
                            Add / Import Attendees
                          </Button>
                        )}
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
                            ? 'This event has its own isolated attendee list. Add attendees, bulk-import a CSV, or check in walk-ins.'
                            : 'Try clearing the badge filter or search text.'
                        }
                        action={
                          attendees.length === 0 && perms.canManageAttendees ? (
                            <Button variant="primary" className="mt-16" onClick={openAddAttendeeModal}>
                              <Icon name="plus" size={16} />
                              Add / Import Attendees
                            </Button>
                          ) : null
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
                              {(selectedEvent.customFields || []).map((cf) => (
                                <th key={cf.key || cf.id}>{cf.label}</th>
                              ))}
                              <th>Status</th>
                              <th className="num">Check-In</th>
                              <th className="num">Sessions</th>
                              <th className="num">Time Spent</th>
                              {perms.canOperateDesk && <th className="num">Actions</th>}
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
                                        <span>
                                          {att.email || 'No email'}
                                          {att.team ? ` · ${att.team}` : ''}
                                        </span>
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
                                  {(selectedEvent.customFields || []).map((cf) => {
                                    const val =
                                      att.customResponses?.[cf.key] ??
                                      att.customResponses?.[cf.id] ??
                                      att.customResponses?.[cf.label]
                                    return (
                                      <td key={cf.key || cf.id} style={{ fontSize: 12 }}>
                                        {val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : '—'}
                                      </td>
                                    )
                                  })}
                                  <td>
                                    <Badge status={statusBadgeTone}>{statusLabel}</Badge>
                                  </td>
                                  <td className="num">{formatCheckInTime(att.checkedInAt)}</td>
                                  <td className="num mono">
                                    {att.sessionsAttended} / {selectedEvent.expectedSessions}
                                  </td>
                                  <td className="num mono">{formatMinutesSpent(att.totalMinutesSpent)}</td>
                                  {perms.canOperateDesk && (
                                    <td className="num">
                                      <div className="row row-6" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                                        {att.checkedIn ? (
                                          <Button
                                            variant="secondary"
                                            style={{ height: 30, fontSize: 12, padding: '0 10px' }}
                                            loading={isBusy}
                                            disabled={!isEventApproved || Boolean(busyAttendeeId && !isBusy)}
                                            title={!isEventApproved ? 'Waiting for Admin permission to start event' : undefined}
                                            onClick={() => handleDeskCheckOut(att)}
                                          >
                                            <Icon name="logout" size={13} />
                                            Check Out
                                          </Button>
                                        ) : (
                                          <Button
                                            variant="primary"
                                            style={{ height: 30, fontSize: 12, padding: '0 10px' }}
                                            loading={isBusy}
                                            disabled={!isEventApproved || Boolean(busyAttendeeId && !isBusy)}
                                            title={!isEventApproved ? 'Waiting for Admin permission to start event' : undefined}
                                            onClick={() => handleDeskCheckIn(att)}
                                          >
                                            <Icon name="check" size={13} />
                                            Check In
                                          </Button>
                                        )}
                                        {perms.canManageAttendees && (
                                          <button
                                            type="button"
                                            className="btn btn--icon"
                                            style={{ width: 30, height: 30 }}
                                            disabled={Boolean(busyAttendeeId)}
                                            onClick={() => handleRemoveAttendee(att)}
                                            title="Remove attendee from this event"
                                            aria-label={`Remove ${att.name}`}
                                          >
                                            <Icon name="x" size={14} />
                                          </button>
                                        )}
                                      </div>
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
                </>
              )}

              {/* ================= TAB 2: EVENT TEAM (ADMINS & SUPERVISORS) ================= */}
              {studioTab === 'team' && (
                <section className="card card--flat stack stack-16">
                  <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                      <h3 className="strong ink" style={{ fontSize: 16 }}>
                        Dedicated Event Team ({staffList.length})
                      </h3>
                      <div className="caption muted">
                        Admins, supervisors, marshals, and auditors assigned strictly to <strong>{selectedEvent.title}</strong> — completely independent of other events.
                      </div>
                    </div>
                    <EventRoleBadge roleKey={effectiveRole} />
                  </div>

                  {perms.canManageTeam ? (
                    <form
                      onSubmit={handleAssignStaff}
                      style={{
                        padding: 14,
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                      }}
                      className="stack stack-10"
                    >
                      <div className="strong ink" style={{ fontSize: 13 }}>
                        Assign Event Admin / Supervisor / Marshal / Auditor
                      </div>
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          style={{ flex: '1 1 160px', height: 38 }}
                          placeholder="Full name"
                          value={staffForm.name}
                          onChange={(e) => setStaffForm((s) => ({ ...s, name: e.target.value }))}
                          aria-label="Staff member name"
                        />
                        <input
                          className="input"
                          type="email"
                          style={{ flex: '1.2 1 200px', height: 38 }}
                          placeholder="Email address *"
                          value={staffForm.email}
                          onChange={(e) => setStaffForm((s) => ({ ...s, email: e.target.value }))}
                          aria-label="Staff member email"
                          required
                        />
                        <select
                          className="select"
                          style={{ flex: '1 1 165px', height: 38 }}
                          value={staffForm.role}
                          onChange={(e) => setStaffForm((s) => ({ ...s, role: e.target.value }))}
                          aria-label="Event team role"
                        >
                          {STAFF_ROLES.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="submit"
                          variant="primary"
                          style={{ height: 38, padding: '0 16px' }}
                          loading={staffBusy}
                        >
                          <Icon name="plus" size={15} />
                          Assign
                        </Button>
                      </div>
                      <div className="caption muted">
                        {STAFF_ROLE_META[staffForm.role]?.desc}
                      </div>
                    </form>
                  ) : (
                    <div className="inline-note inline-note--info">
                      <Icon name="lock" size={16} />
                      <span>
                        Only an <strong>Event Admin</strong> or <strong>Programme Admin</strong> can assign or remove
                        staff for this event.
                      </span>
                    </div>
                  )}

                  {loadingStaff && staffList.length === 0 ? (
                    <div className="stack stack-8">
                      <div className="skeleton" style={{ height: 48 }} />
                      <div className="skeleton" style={{ height: 48 }} />
                    </div>
                  ) : staffList.length === 0 ? (
                    <Empty
                      icon="users"
                      title="No event-specific staff assigned yet"
                      body="Assign dedicated Event Admins, Supervisors, Check-in Marshals, or Auditors so each event runs independently."
                    />
                  ) : (
                    <div className="table-wrap" style={{ overflowX: 'auto' }}>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Team Member</th>
                            <th>Event Role</th>
                            <th>Permissions Scope</th>
                            {perms.canManageTeam && <th className="num">Action</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {staffList.map((member) => (
                            <tr key={member.id || member.email}>
                              <td>
                                <div className="who">
                                  <Avatar initials={initialsFor(member.name)} size={32} tone="teal" />
                                  <div>
                                    <strong>{member.name}</strong>
                                    <span>{member.email}</span>
                                  </div>
                                </div>
                              </td>
                              <td>
                                <StaffRolePill role={member.role} />
                              </td>
                              <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                                {STAFF_ROLE_META[member.role]?.desc || 'Event staff access'}
                              </td>
                              {perms.canManageTeam && (
                                <td className="num">
                                  <Button
                                    variant="secondary"
                                    style={{ height: 30, fontSize: 12, padding: '0 10px' }}
                                    loading={removingStaffId === member.id}
                                    onClick={() => handleRemoveStaff(member)}
                                  >
                                    <Icon name="x" size={13} />
                                    Remove
                                  </Button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {/* ================= TAB 3: INTERVAL & CUSTOM FIELDS ================= */}
              {studioTab === 'settings' && (
                <section className="card card--flat stack stack-16">
                  <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                    <div>
                      <h3 className="strong ink" style={{ fontSize: 16 }}>
                        Interval Rules & Custom Tracking Fields
                      </h3>
                      <div className="caption muted">
                        Isolated attendance schedule, QR rotation cadence, and custom attendee schema for{' '}
                        <strong>{selectedEvent.title}</strong>.
                      </div>
                    </div>
                    <EventRoleBadge roleKey={effectiveRole} />
                  </div>

                  {!perms.canManageEvent && (
                    <div className="inline-note inline-note--info">
                      <Icon name="lock" size={16} />
                      <span>
                        Read-only view. Only an <strong>Event Admin</strong> or <strong>Programme Admin</strong> can
                        modify interval rules or custom tracking fields.
                      </span>
                    </div>
                  )}

                  <form onSubmit={handleSaveSettings} className="stack stack-16">
                    {/* Interval Config Grid */}
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                      }}
                      className="stack stack-12"
                    >
                      <div className="strong ink" style={{ fontSize: 13 }}>
                        Attendance Interval & Kiosk Rules
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
                        <Field label="Cadence" id="set-cadence">
                          <select
                            id="set-cadence"
                            className="select"
                            value={settingsInterval.cadence}
                            disabled={!perms.canManageEvent}
                            onChange={(e) => setSettingsInterval((s) => ({ ...s, cadence: e.target.value }))}
                          >
                            {CADENCE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </Field>

                        <Field label="Check-In Open" id="set-ci-open">
                          <input
                            id="set-ci-open"
                            className="input"
                            type="time"
                            value={settingsInterval.checkInOpen}
                            disabled={!perms.canManageEvent}
                            onChange={(e) => setSettingsInterval((s) => ({ ...s, checkInOpen: e.target.value }))}
                          />
                        </Field>

                        <Field label="Late After" id="set-late">
                          <input
                            id="set-late"
                            className="input"
                            type="time"
                            value={settingsInterval.lateAfter}
                            disabled={!perms.canManageEvent}
                            onChange={(e) => setSettingsInterval((s) => ({ ...s, lateAfter: e.target.value }))}
                          />
                        </Field>

                        <Field label="Check-In Close" id="set-ci-close">
                          <input
                            id="set-ci-close"
                            className="input"
                            type="time"
                            value={settingsInterval.checkInClose}
                            disabled={!perms.canManageEvent}
                            onChange={(e) => setSettingsInterval((s) => ({ ...s, checkInClose: e.target.value }))}
                          />
                        </Field>

                        <Field label="Check-Out Open" id="set-co-open">
                          <input
                            id="set-co-open"
                            className="input"
                            type="time"
                            value={settingsInterval.checkOutOpen}
                            disabled={!perms.canManageEvent}
                            onChange={(e) => setSettingsInterval((s) => ({ ...s, checkOutOpen: e.target.value }))}
                          />
                        </Field>

                        <Field label="QR Rotation Interval" id="set-qr-rot">
                          <select
                            id="set-qr-rot"
                            className="select"
                            value={settingsInterval.qrRotationSeconds}
                            disabled={!perms.canManageEvent}
                            onChange={(e) =>
                              setSettingsInterval((s) => ({ ...s, qrRotationSeconds: Number(e.target.value) }))
                            }
                          >
                            {QR_ROTATION_OPTIONS.map((sec) => (
                              <option key={sec} value={sec}>
                                {sec}s
                              </option>
                            ))}
                          </select>
                        </Field>

                        <Field label="Min Session Minutes" id="set-min-mins">
                          <input
                            id="set-min-mins"
                            className="input"
                            type="number"
                            min={0}
                            max={1440}
                            value={settingsInterval.minSessionMinutes}
                            disabled={!perms.canManageEvent}
                            onChange={(e) =>
                              setSettingsInterval((s) => ({ ...s, minSessionMinutes: e.target.value }))
                            }
                          />
                        </Field>
                      </div>
                    </div>

                    {/* Custom Fields Builder */}
                    <CustomFieldsBuilder
                      fields={settingsCustomFields}
                      onChange={setSettingsCustomFields}
                      disabled={!perms.canManageEvent}
                    />

                    {perms.canManageEvent && (
                      <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={settingsBusy}
                          onClick={() => {
                            setSettingsInterval(
                              normalizeIntervalConfig(selectedEvent.intervalConfig, selectedEvent.durationSpan),
                            )
                            setSettingsCustomFields(toDraftCustomFields(selectedEvent.customFields))
                          }}
                        >
                          Reset
                        </Button>
                        <Button type="submit" variant="primary" loading={settingsBusy}>
                          <Icon name="check" size={16} />
                          Save Event Settings
                        </Button>
                      </div>
                    )}
                  </form>
                </section>
              )}

              {/* ================= TAB 4: EVENT KIOSK QR ================= */}
              {studioTab === 'kiosk' && (
                <EventKioskQrTab
                  event={selectedEvent}
                  liveStats={liveStats}
                  onCopyCode={handleCopyJoinCode}
                  copiedCode={copiedCode}
                  onNotify={notify}
                />
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* ================= ADD / IMPORT ATTENDEES SHEET ================= */}
      {addAttendeeOpen && selectedEvent && perms.canManageAttendees && (
        <Sheet
          title={`Add / Import Attendees — ${selectedEvent.title}`}
          onClose={() => setAddAttendeeOpen(false)}
          footer={
            <div className="row between" style={{ width: '100%', gap: 8 }}>
              <Button variant="secondary" onClick={() => setAddAttendeeOpen(false)} disabled={addAttendeeBusy}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="submit"
                form="add-attendee-form"
                loading={addAttendeeBusy}
              >
                <Icon name="plus" size={16} />
                {addAttendeeMode === 'single'
                  ? 'Add Attendee'
                  : `Import ${parsedBulkPreview.length} Attendee${parsedBulkPreview.length === 1 ? '' : 's'}`}
              </Button>
            </div>
          }
        >
          <form id="add-attendee-form" onSubmit={handleSubmitAddAttendees} className="stack stack-14">
            <div className="segmented" role="tablist" aria-label="Add attendee mode">
              <button
                type="button"
                role="tab"
                aria-selected={addAttendeeMode === 'single'}
                className={addAttendeeMode === 'single' ? 'is-active' : ''}
                onClick={() => {
                  setAddAttendeeMode('single')
                  setAddAttendeeError('')
                }}
              >
                Single Attendee
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={addAttendeeMode === 'bulk'}
                className={addAttendeeMode === 'bulk' ? 'is-active' : ''}
                onClick={() => {
                  setAddAttendeeMode('bulk')
                  setAddAttendeeError('')
                }}
              >
                Bulk Import (CSV / Lines)
              </button>
            </div>

            {addAttendeeError && (
              <div className="inline-note inline-note--error">
                <Icon name="alert" size={16} />
                <span>{addAttendeeError}</span>
              </div>
            )}

            {addAttendeeMode === 'single' ? (
              <div className="stack stack-12">
                <Field label="Full Name *" id="att-name">
                  <input
                    id="att-name"
                    className="input"
                    placeholder="e.g. Daniel Ssemakula"
                    value={singleAttendee.name}
                    onChange={(e) => setSingleAttendee((s) => ({ ...s, name: e.target.value }))}
                    required
                  />
                </Field>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <Field label="Email" id="att-email">
                    <input
                      id="att-email"
                      className="input"
                      type="email"
                      placeholder="name@example.com"
                      value={singleAttendee.email}
                      onChange={(e) => setSingleAttendee((s) => ({ ...s, email: e.target.value }))}
                    />
                  </Field>

                  <Field label="Track / Badge" id="att-track">
                    <select
                      id="att-track"
                      className="select"
                      value={singleAttendee.track}
                      onChange={(e) => setSingleAttendee((s) => ({ ...s, track: e.target.value }))}
                    >
                      {trackOptions.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>

                <Field label="Team / Organization (optional)" id="att-team">
                  <input
                    id="att-team"
                    className="input"
                    placeholder="e.g. Team Pulse / Engineering"
                    value={singleAttendee.team}
                    onChange={(e) => setSingleAttendee((s) => ({ ...s, team: e.target.value }))}
                  />
                </Field>

                {(selectedEvent.customFields || []).length > 0 && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--paper)',
                      border: '1px solid var(--line)',
                    }}
                    className="stack stack-10"
                  >
                    <div className="strong ink" style={{ fontSize: 13 }}>
                      Event Custom Tracking Fields
                    </div>
                    {selectedEvent.customFields.map((cf) => {
                      const fKey = cf.key || cf.id
                      const val = singleAttendee.customResponses?.[fKey] ?? ''
                      return (
                        <Field key={fKey} label={`${cf.label}${cf.required ? ' *' : ''}`} id={`att-cf-${fKey}`}>
                          {cf.type === 'select' ? (
                            <select
                              id={`att-cf-${fKey}`}
                              className="select"
                              value={val}
                              required={cf.required}
                              onChange={(e) =>
                                setSingleAttendee((s) => ({
                                  ...s,
                                  customResponses: { ...s.customResponses, [fKey]: e.target.value },
                                }))
                              }
                            >
                              <option value="">Select {cf.label}…</option>
                              {(cf.options || []).map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              id={`att-cf-${fKey}`}
                              className="input"
                              type={cf.type === 'number' ? 'number' : 'text'}
                              required={cf.required}
                              placeholder={`Enter ${cf.label}`}
                              value={val}
                              onChange={(e) =>
                                setSingleAttendee((s) => ({
                                  ...s,
                                  customResponses: { ...s.customResponses, [fKey]: e.target.value },
                                }))
                              }
                            />
                          )}
                        </Field>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="stack stack-12">
                <Field label="Default Track / Badge (when omitted)" id="bulk-track">
                  <select
                    id="bulk-track"
                    className="select"
                    value={bulkDefaultTrack}
                    onChange={(e) => setBulkDefaultTrack(e.target.value)}
                  >
                    {trackOptions.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label="Paste CSV or One Attendee Per Line"
                  id="bulk-csv"
                  hint={
                    selectedEvent.customFields?.length
                      ? `Format: Name, Email, Track, Team, ${selectedEvent.customFields.map((f) => f.label).join(', ')}`
                      : 'Format: Name, Email, Track, Team (or just Name per line)'
                  }
                >
                  <textarea
                    id="bulk-csv"
                    className="textarea mono"
                    rows={7}
                    placeholder={
                      'Daniel Ssemakula, daniel@example.org, Hacker, Team Nile\nPeter Okello, peter@example.org, Mentor, Cloud Guild'
                    }
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                  />
                </Field>

                <div className="caption muted">
                  Parsed <strong>{parsedBulkPreview.length}</strong> attendee
                  {parsedBulkPreview.length === 1 ? '' : 's'} ready to import into{' '}
                  <strong>{selectedEvent.title}</strong>.
                </div>
              </div>
            )}
          </form>
        </Sheet>
      )}

      {/* ================= ENHANCED CREATE EVENT SHEET (3 SECTIONS) ================= */}
      {createOpen && !isGlobalAuditor && (
        <Sheet
          title="Create Isolated Event / Session"
          onClose={() => setCreateOpen(false)}
          footer={
            <div className="row between" style={{ width: '100%', gap: 8 }}>
              <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={createBusy}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" form="create-event-form" loading={createBusy}>
                <Icon name="plus" size={16} />
                Create Event
              </Button>
            </div>
          }
        >
          <form id="create-event-form" onSubmit={handleCreateEvent} className="stack stack-16">
            {role === 'supervisor' && (
              <div className="inline-note inline-note--info">
                <Icon name="info" size={16} />
                <span>
                  New events created by a Supervisor require Admin permission to start before attendees can join or Kiosk QR activates.
                </span>
              </div>
            )}
            {createError && (
              <div className="inline-note inline-note--error">
                <Icon name="alert" size={16} />
                <span>{createError}</span>
              </div>
            )}

            {/* Section 1 — Unique Identity & Duration */}
            <div
              style={{
                padding: 14,
                borderRadius: 'var(--radius-md)',
                background: 'var(--paper)',
                border: '1px solid var(--line)',
              }}
              className="stack stack-12"
            >
              <div className="strong ink" style={{ fontSize: 13 }}>
                1. Unique Identity & Duration
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: 12 }}>
                <Field label="Unique Event Name *" id="ev-title">
                  <input
                    id="ev-title"
                    className="input"
                    placeholder="e.g. Global AI Buildathon 2026"
                    value={createForm.title}
                    onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
                    required
                  />
                </Field>

                <Field label="Unique Event Code" id="ev-code" hint="Leave blank to auto-generate">
                  <div className="row row-6">
                    <input
                      id="ev-code"
                      className="input mono"
                      style={{ flex: 1, textTransform: 'uppercase' }}
                      placeholder="e.g. BUILD26"
                      maxLength={12}
                      value={createForm.code}
                      onChange={(e) => setCreateForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      style={{ height: 38, padding: '0 10px', fontSize: 11 }}
                      onClick={() => setCreateForm((f) => ({ ...f, code: generateEventCode(f.title) }))}
                      title="Auto-generate unique code"
                    >
                      Auto
                    </Button>
                  </div>
                </Field>
              </div>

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
                <Field label="Venue / Location *" id="ev-venue">
                  <input
                    id="ev-venue"
                    className="input"
                    placeholder="e.g. Main Auditorium, Kampala Central Office"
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
                <Field label="Expected Sessions" id="ev-expected-sessions" hint="e.g. 1, 3, 18, 32">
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

                <Field label="Target Hours (optional)" id="ev-target-hours" hint="Leave blank if untracked.">
                  <input
                    id="ev-target-hours"
                    className="input"
                    type="number"
                    min={0.5}
                    step={0.5}
                    max={5000}
                    placeholder="e.g. 8, 40, 160"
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
                  rows={2}
                  placeholder="Schedule highlights, check-in instructions, or organizer notes…"
                  value={createForm.description}
                  onChange={(e) => setCreateForm((f) => ({ ...f, description: e.target.value }))}
                />
              </Field>

              <label className="row row-8" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={createForm.allowWalkIns}
                  onChange={(e) => setCreateForm((f) => ({ ...f, allowWalkIns: e.target.checked }))}
                />
                <span style={{ fontSize: 13, fontWeight: 500 }}>
                  Allow walk-in guest check-in at the desk (no prior account required)
                </span>
              </label>
            </div>

            {/* Section 2 — Event-Specific Interval & Rules */}
            <div
              style={{
                padding: 14,
                borderRadius: 'var(--radius-md)',
                background: 'var(--paper)',
                border: '1px solid var(--line)',
              }}
              className="stack stack-12"
            >
              <div className="strong ink" style={{ fontSize: 13 }}>
                2. Event-Specific Interval & Rules
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="Cadence" id="ev-cadence">
                  <select
                    id="ev-cadence"
                    className="select"
                    value={createForm.intervalConfig.cadence}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, cadence: e.target.value },
                      }))
                    }
                  >
                    {CADENCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label="QR Rotation Interval" id="ev-qr-rot">
                  <select
                    id="ev-qr-rot"
                    className="select"
                    value={createForm.intervalConfig.qrRotationSeconds}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, qrRotationSeconds: Number(e.target.value) },
                      }))
                    }
                  >
                    {QR_ROTATION_OPTIONS.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec}s
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <Field label="Check-In Open" id="ev-ci-open">
                  <input
                    id="ev-ci-open"
                    className="input"
                    type="time"
                    value={createForm.intervalConfig.checkInOpen}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, checkInOpen: e.target.value },
                      }))
                    }
                  />
                </Field>

                <Field label="Late After" id="ev-late-after">
                  <input
                    id="ev-late-after"
                    className="input"
                    type="time"
                    value={createForm.intervalConfig.lateAfter}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, lateAfter: e.target.value },
                      }))
                    }
                  />
                </Field>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
                <Field label="Check-In Close" id="ev-ci-close">
                  <input
                    id="ev-ci-close"
                    className="input"
                    type="time"
                    value={createForm.intervalConfig.checkInClose}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, checkInClose: e.target.value },
                      }))
                    }
                  />
                </Field>

                <Field label="Check-Out Open" id="ev-co-open">
                  <input
                    id="ev-co-open"
                    className="input"
                    type="time"
                    value={createForm.intervalConfig.checkOutOpen}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, checkOutOpen: e.target.value },
                      }))
                    }
                  />
                </Field>

                <Field label="Min Session (mins)" id="ev-min-mins">
                  <input
                    id="ev-min-mins"
                    className="input"
                    type="number"
                    min={0}
                    max={1440}
                    value={createForm.intervalConfig.minSessionMinutes}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        intervalConfig: { ...f.intervalConfig, minSessionMinutes: e.target.value },
                      }))
                    }
                  />
                </Field>
              </div>
            </div>

            {/* Section 3 — Custom Tracking Fields Builder */}
            <div
              style={{
                padding: 14,
                borderRadius: 'var(--radius-md)',
                background: 'var(--white)',
                border: '1px solid var(--line)',
              }}
            >
              <div className="strong ink mb-8" style={{ fontSize: 13 }}>
                3. Custom Tracking Fields
              </div>
              <CustomFieldsBuilder
                fields={createForm.customFields}
                onChange={(nextFields) => setCreateForm((f) => ({ ...f, customFields: nextFields }))}
              />
            </div>
          </form>
        </Sheet>
      )}
      {/* ================= SHARE SMART JOIN & ATTENDANCE QR SHEET ================= */}
      {shareQrEvent && (
        <ShareJoinQrSheet
          event={shareQrEvent}
          onClose={() => setShareQrEvent(null)}
          onNotify={notify}
        />
      )}
    </SupervisorShell>
  )
}

function ShareJoinQrSheet({ event, onClose, onNotify }) {
  const isApproved = event?.approvalStatus === 'approved'
  const { tokenData, loading, error, secondsLeft, activeRotation, fetchToken } = useEventKioskToken(event, isApproved)
  const [copiedCode, setCopiedCode] = useState(false)
  const shortCode = event?.code || event?.joinCode || ''

  const handleCopyShortCode = async () => {
    if (!shortCode) return
    try {
      await navigator.clipboard.writeText(shortCode)
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 1800)
      onNotify?.(`Copied join code ${shortCode}`, 'info')
    } catch {
      onNotify?.(`Join code: ${shortCode}`, 'info')
    }
  }

  return (
    <Sheet
      title={`Share Join QR — ${event?.title || 'Event'}`}
      onClose={onClose}
      footer={
        <div className="row between" style={{ width: '100%', gap: 8 }}>
          <Button variant="secondary" onClick={fetchToken} loading={loading}>
            <Icon name="refresh" size={15} />
            Rotate Now
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="stack stack-16">
        {error && (
          <div className="inline-note inline-note--error">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}

        <SmartJoinQrBox
          event={event}
          tokenData={tokenData}
          loading={loading}
          secondsLeft={secondsLeft}
          activeRotation={activeRotation}
          onNotify={onNotify}
        />

        <div
          style={{
            padding: 14,
            borderRadius: 'var(--radius-md)',
            background: 'var(--paper)',
            border: '1px solid var(--line)',
          }}
        >
          <div className="caption muted mb-4">Short Join Code</div>
          <div className="row between" style={{ alignItems: 'center', gap: 10 }}>
            <span className="mono strong ink" style={{ fontSize: 22, letterSpacing: '0.1em' }}>
              {shortCode || '—'}
            </span>
            {shortCode && (
              <Button
                variant="secondary"
                style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                onClick={handleCopyShortCode}
              >
                {copiedCode ? 'Copied' : 'Copy Code'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Sheet>
  )
}

export default EventsManager
