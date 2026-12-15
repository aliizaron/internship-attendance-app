import crypto from 'node:crypto'
import PDFDocument from 'pdfkit'
import { stringify } from 'csv-stringify/sync'

const VALID_TYPES = ['hackathon', 'conference', 'workplace', 'occasion', 'workshop']
const VALID_DURATION_TYPES = ['short', 'single_day', 'multi_day', 'multi_week', 'multi_month']
const VALID_CADENCES = ['once', 'daily', 'weekly', 'custom_days']
const VALID_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const VALID_CUSTOM_FIELD_TYPES = ['text', 'select', 'number']
const VALID_EVENT_STAFF_ROLES = ['event_admin', 'event_supervisor', 'checkin_marshal', 'event_auditor']

const ORGANIZER_ROLES = new Set(['supervisor', 'campus_admin', 'programme_admin', 'super_admin', 'admin'])
const EVENT_APPROVER_ROLES = new Set(['super_admin', 'programme_admin', 'admin', 'campus_admin'])
const EVENT_ADMIN_ROLES = new Set(['programme_admin', 'event_admin'])
const EVENT_DESK_ROLES = new Set(['programme_admin', 'event_admin', 'event_supervisor', 'checkin_marshal'])
const EVENT_READ_ROLES = new Set([
  'programme_admin',
  'event_admin',
  'event_supervisor',
  'checkin_marshal',
  'event_auditor',
])

const DAY_CANONICAL_MAP = {
  mon: 'Mon',
  monday: 'Mon',
  tue: 'Tue',
  tues: 'Tue',
  tuesday: 'Tue',
  wed: 'Wed',
  wednesday: 'Wed',
  thu: 'Thu',
  thur: 'Thu',
  thurs: 'Thu',
  thursday: 'Thu',
  fri: 'Fri',
  friday: 'Fri',
  sat: 'Sat',
  saturday: 'Sat',
  sun: 'Sun',
  sunday: 'Sun',
}

export const DEFAULT_INTERVAL_CONFIG = {
  cadence: 'once',
  activeDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  checkInOpen: '08:00',
  lateAfter: '08:30',
  checkInClose: '10:00',
  checkOutOpen: '16:00',
  checkOutClose: '18:00',
  qrRotationSeconds: 60,
  minSessionMinutes: 60,
}

const DURATION_TYPE_LABELS = {
  short: 'Short session',
  single_day: 'Single day',
  multi_day: 'Multi-day',
  multi_week: 'Multi-week',
  multi_month: 'Multi-month',
}

const SEED_EVENT_IDS = new Set([
  'evt-kla-hack26',
  'evt-cloud-clinic',
  'evt-lead-fellow',
  'evt-jinja-summit',
])

const LEGACY_SEED_ATTENDEE_IDS = new Set([
  'reg-short-1',
  'reg-short-2',
  'reg-6',
  'reg-town-2',
  'reg-1',
  'reg-2',
  'reg-3',
  'reg-boot-1',
  'reg-boot-2',
  'reg-boot-3',
  'reg-fellow-1',
  'reg-fellow-2',
  'reg-fellow-3',
])

function getKioskSecret() {
  return process.env.KIOSK_SECRET || 'ias-dev-kiosk-secret-change-in-production'
}

function makeJoinCode(title) {
  const letters = String(title || 'EVT')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4)
    .padEnd(4, 'X')
  const num = crypto.randomInt(10, 99)
  return `${letters}${num}`
}

function makeUniqueJoinCode(title, events) {
  const taken = new Set((events || []).map((e) => String(e.code || '').trim().toUpperCase()))
  for (let i = 0; i < 20; i++) {
    const candidate = makeJoinCode(title)
    if (!taken.has(candidate)) return candidate
  }
  return `EVT${crypto.randomBytes(2).toString('hex').toUpperCase()}`
}

function makePassCode(eventCode) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase()
  return `${String(eventCode || 'EVT').slice(0, 4)}-${rand}`
}

function signPassPayload(eventId, passCode) {
  const sig = crypto
    .createHmac('sha256', getKioskSecret())
    .update(`evt|${eventId}|${passCode}`)
    .digest('base64url')
    .slice(0, 16)
  return `evt.${eventId}.${passCode}.${sig}`
}

function signEventKioskBucket(eventId, bucket, qrRotationSeconds) {
  return crypto
    .createHmac('sha256', getKioskSecret())
    .update(`evtk|${eventId}|${bucket}|${qrRotationSeconds}`)
    .digest('base64url')
    .slice(0, 16)
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8')
  const bufB = Buffer.from(String(b || ''), 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10)
}

function parseIsoUtcMs(isoStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoStr || '').trim())
  if (!match) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

function addDaysIso(baseIso, offsetDays) {
  const ms = parseIsoUtcMs(baseIso) ?? parseIsoUtcMs(todayIsoDate())
  return new Date(ms + offsetDays * 86400000).toISOString().slice(0, 10)
}

function dayNameFromIso(isoStr) {
  const ms = parseIsoUtcMs(isoStr)
  if (ms === null) return 'Mon'
  const idx = (new Date(ms).getUTCDay() + 6) % 7
  return VALID_DAYS[idx] || 'Mon'
}

function normalizeIsoDate(raw, fallback) {
  const trimmed = String(raw || '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const candidate = trimmed.slice(0, 10)
    if (parseIsoUtcMs(candidate) !== null) return candidate
  }
  if (trimmed) {
    const parsed = new Date(trimmed)
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10)
  }
  return fallback
}

function diffDaysInclusive(startDate, endDate) {
  const startMs = parseIsoUtcMs(startDate)
  const endMs = parseIsoUtcMs(endDate)
  if (startMs === null || endMs === null) return 1
  return Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
}

function parseTimeMinutes(hhmm) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!match) return null
  const hours = Number(match[1])
  const mins = Number(match[2])
  if (hours < 0 || hours > 23 || mins < 0 || mins > 59) return null
  return hours * 60 + mins
}

function normalizeTimeHHMM(raw) {
  const mins = parseTimeMinutes(raw)
  if (mins === null) return null
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function addMinutesToHHMM(hhmm, deltaMins) {
  const base = parseTimeMinutes(hhmm)
  if (base === null) return null
  const clamped = Math.max(0, Math.min(23 * 60 + 59, base + deltaMins))
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`
}

function normalizeDaysList(rawDays, fallbackDays = DEFAULT_INTERVAL_CONFIG.activeDays) {
  if (!Array.isArray(rawDays)) return [...fallbackDays]
  const out = []
  const seen = new Set()
  for (const item of rawDays) {
    const canonical = DAY_CANONICAL_MAP[String(item || '').trim().toLowerCase()]
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical)
      out.push(canonical)
    }
  }
  return out.length > 0 ? out : [...fallbackDays]
}

function inferDurationType(rawEvt, startDate, endDate) {
  const explicit = rawEvt.durationType || rawEvt.durationSpan
  if (VALID_DURATION_TYPES.includes(explicit)) {
    return explicit
  }
  const span = diffDaysInclusive(startDate, endDate)
  if (span >= 28) return 'multi_month'
  if (span >= 7) return 'multi_week'
  if (span > 1) return 'multi_day'

  const startMins = parseTimeMinutes(rawEvt.startTime)
  const endMins = parseTimeMinutes(rawEvt.endTime)
  if (startMins !== null && endMins !== null) {
    const diff = endMins - startMins
    if (rawEvt.type === 'workshop' && diff > 0 && diff <= 180) return 'short'
  }
  return 'single_day'
}

function defaultEndDate(durationType, startDate) {
  if (durationType === 'multi_day') return addDaysIso(startDate, 2)
  if (durationType === 'multi_week') return addDaysIso(startDate, 27)
  if (durationType === 'multi_month') return addDaysIso(startDate, 89)
  return startDate
}

function defaultExpectedSessions(durationType, startDate, endDate) {
  if (durationType === 'short' || durationType === 'single_day') return 1
  const days = diffDaysInclusive(startDate, endDate)
  if (durationType === 'multi_day') return days
  if (durationType === 'multi_week') return Math.max(2, Math.round((days / 7) * 3))
  if (durationType === 'multi_month') return Math.max(4, Math.round((days / 30) * 8))
  return 1
}

function defaultIntervalConfigForEvent(evt = {}) {
  const durationType = evt.durationType || 'single_day'
  const startDate = evt.startDate || evt.date || todayIsoDate()
  let cadence = 'once'
  if (durationType === 'multi_day') cadence = 'daily'
  else if (durationType === 'multi_week' || durationType === 'multi_month') cadence = 'weekly'

  const activeDays =
    cadence === 'once'
      ? [dayNameFromIso(startDate)]
      : cadence === 'daily'
        ? [...VALID_DAYS]
        : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

  const startNorm = normalizeTimeHHMM(evt.startTime)
  const endNorm = normalizeTimeHHMM(evt.endTime)

  return {
    cadence,
    activeDays,
    checkInOpen: startNorm ? addMinutesToHHMM(startNorm, -30) : DEFAULT_INTERVAL_CONFIG.checkInOpen,
    lateAfter: startNorm ? addMinutesToHHMM(startNorm, 15) : DEFAULT_INTERVAL_CONFIG.lateAfter,
    checkInClose: startNorm ? addMinutesToHHMM(startNorm, 120) : DEFAULT_INTERVAL_CONFIG.checkInClose,
    checkOutOpen: endNorm ? addMinutesToHHMM(endNorm, -30) : DEFAULT_INTERVAL_CONFIG.checkOutOpen,
    checkOutClose: endNorm ? addMinutesToHHMM(endNorm, 30) : DEFAULT_INTERVAL_CONFIG.checkOutClose,
    qrRotationSeconds: DEFAULT_INTERVAL_CONFIG.qrRotationSeconds,
    minSessionMinutes: DEFAULT_INTERVAL_CONFIG.minSessionMinutes,
  }
}

export function normalizeIntervalConfig(raw, fallbackEvt = {}) {
  const base = defaultIntervalConfigForEvent(fallbackEvt)
  const src = raw && typeof raw === 'object' ? raw : {}

  const cadence = VALID_CADENCES.includes(String(src.cadence || '').trim())
    ? String(src.cadence).trim()
    : base.cadence

  const activeDays = Array.isArray(src.activeDays)
    ? normalizeDaysList(src.activeDays, base.activeDays)
    : base.activeDays

  const checkInOpen = normalizeTimeHHMM(src.checkInOpen) || base.checkInOpen
  const lateAfter = normalizeTimeHHMM(src.lateAfter) || base.lateAfter
  const checkInClose = normalizeTimeHHMM(src.checkInClose) || base.checkInClose
  const checkOutOpen = normalizeTimeHHMM(src.checkOutOpen) || base.checkOutOpen
  const checkOutClose = normalizeTimeHHMM(src.checkOutClose) || base.checkOutClose

  const qrRaw = Number(src.qrRotationSeconds)
  const qrRotationSeconds =
    Number.isFinite(qrRaw) && qrRaw > 0
      ? Math.max(5, Math.min(3600, Math.round(qrRaw)))
      : base.qrRotationSeconds

  const minRaw = Number(src.minSessionMinutes)
  const minSessionMinutes =
    Number.isFinite(minRaw) && minRaw >= 0
      ? Math.max(0, Math.min(1440, Math.round(minRaw)))
      : base.minSessionMinutes

  return {
    cadence,
    activeDays,
    checkInOpen,
    lateAfter,
    checkInClose,
    checkOutOpen,
    checkOutClose,
    qrRotationSeconds,
    minSessionMinutes,
  }
}

function parseIntervalConfigInput(raw, baseEvt = {}) {
  if (raw === undefined) {
    return { config: normalizeIntervalConfig(baseEvt.intervalConfig, baseEvt) }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'intervalConfig must be an object.' }
  }

  const current = normalizeIntervalConfig(baseEvt.intervalConfig, baseEvt)

  if (raw.cadence !== undefined && !VALID_CADENCES.includes(String(raw.cadence).trim())) {
    return { error: `Invalid cadence "${raw.cadence}". Use: ${VALID_CADENCES.join(', ')}.` }
  }

  let activeDays = current.activeDays
  if (raw.activeDays !== undefined) {
    if (!Array.isArray(raw.activeDays)) {
      return { error: 'intervalConfig.activeDays must be an array of day names (e.g. ["Mon", "Wed"]).' }
    }
    const parsedDays = []
    const seen = new Set()
    for (const day of raw.activeDays) {
      const canonical = DAY_CANONICAL_MAP[String(day || '').trim().toLowerCase()]
      if (!canonical) {
        return { error: `Invalid day "${day}" in activeDays. Use: ${VALID_DAYS.join(', ')}.` }
      }
      if (!seen.has(canonical)) {
        seen.add(canonical)
        parsedDays.push(canonical)
      }
    }
    activeDays = parsedDays
  }

  const timeFields = ['checkInOpen', 'lateAfter', 'checkInClose', 'checkOutOpen', 'checkOutClose']
  const parsedTimes = {}
  for (const tf of timeFields) {
    if (raw[tf] !== undefined) {
      const norm = normalizeTimeHHMM(raw[tf])
      if (!norm) {
        return { error: `intervalConfig.${tf} must be a valid HH:MM 24-hour time.` }
      }
      parsedTimes[tf] = norm
    } else {
      parsedTimes[tf] = current[tf]
    }
  }

  let qrRotationSeconds = current.qrRotationSeconds
  if (raw.qrRotationSeconds !== undefined) {
    const num = Number(raw.qrRotationSeconds)
    if (!Number.isFinite(num) || num < 5 || num > 3600) {
      return { error: 'intervalConfig.qrRotationSeconds must be between 5 and 3600 seconds.' }
    }
    qrRotationSeconds = Math.round(num)
  }

  let minSessionMinutes = current.minSessionMinutes
  if (raw.minSessionMinutes !== undefined) {
    const num = Number(raw.minSessionMinutes)
    if (!Number.isFinite(num) || num < 0 || num > 1440) {
      return { error: 'intervalConfig.minSessionMinutes must be between 0 and 1440 minutes.' }
    }
    minSessionMinutes = Math.round(num)
  }

  return {
    config: {
      cadence: raw.cadence !== undefined ? String(raw.cadence).trim() : current.cadence,
      activeDays,
      ...parsedTimes,
      qrRotationSeconds,
      minSessionMinutes,
    },
  }
}

function slugifyFieldKey(label) {
  const cleaned = String(label || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return cleaned || `field_${crypto.randomBytes(2).toString('hex')}`
}

function parseFieldOptions(rawOptions) {
  if (Array.isArray(rawOptions)) {
    return rawOptions.map((o) => String(o ?? '').trim()).filter(Boolean)
  }
  if (typeof rawOptions === 'string') {
    return rawOptions
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  }
  return []
}

export function normalizeCustomFields(rawFields) {
  if (!Array.isArray(rawFields)) return []
  const out = []
  const seen = new Set()
  for (const item of rawFields) {
    if (!item || typeof item !== 'object') continue
    const label = String(item.label ?? item.key ?? '').trim()
    if (!label) continue
    const rawKey = String(item.key || '').trim()
    const key = rawKey && /^[a-zA-Z0-9_-]+$/.test(rawKey) ? rawKey : slugifyFieldKey(rawKey || label)
    if (seen.has(key)) continue
    seen.add(key)

    const type = VALID_CUSTOM_FIELD_TYPES.includes(String(item.type || '').trim().toLowerCase())
      ? String(item.type).trim().toLowerCase()
      : 'text'
    const field = {
      key,
      label,
      type,
      required: Boolean(item.required),
    }
    if (type === 'select') {
      field.options = parseFieldOptions(item.options)
    }
    out.push(field)
  }
  return out
}

function parseCustomFieldsInput(rawFields) {
  if (rawFields === undefined) return { customFields: [] }
  if (!Array.isArray(rawFields)) {
    return { error: 'customFields must be an array.' }
  }
  const out = []
  const seen = new Set()
  for (let i = 0; i < rawFields.length; i++) {
    const item = rawFields[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: `customFields[${i}] must be an object.` }
    }
    const label = String(item.label ?? item.key ?? '').trim()
    if (!label) {
      return { error: `customFields[${i}] requires a non-empty label.` }
    }
    const rawKey = String(item.key || '').trim()
    const key = rawKey && /^[a-zA-Z0-9_-]+$/.test(rawKey) ? rawKey : slugifyFieldKey(rawKey || label)
    if (seen.has(key)) {
      return { error: `Duplicate custom field key "${key}".` }
    }
    seen.add(key)

    const rawType = item.type === undefined ? 'text' : String(item.type).trim().toLowerCase()
    if (!VALID_CUSTOM_FIELD_TYPES.includes(rawType)) {
      return {
        error: `Invalid type "${item.type}" for custom field "${label}". Use: ${VALID_CUSTOM_FIELD_TYPES.join(', ')}.`,
      }
    }

    const field = {
      key,
      label,
      type: rawType,
      required: Boolean(item.required),
    }
    if (rawType === 'select') {
      const opts = parseFieldOptions(item.options)
      if (opts.length === 0) {
        return { error: `Select custom field "${label}" must include a non-empty options array.` }
      }
      field.options = opts
    }
    out.push(field)
  }
  return { customFields: out }
}

export function validateCustomResponses(customFields, rawResponses) {
  const fields = Array.isArray(customFields) ? customFields : []
  if (
    rawResponses !== undefined &&
    rawResponses !== null &&
    (typeof rawResponses !== 'object' || Array.isArray(rawResponses))
  ) {
    return { error: 'customResponses must be an object mapping field keys to values.' }
  }

  const source = rawResponses && typeof rawResponses === 'object' ? rawResponses : {}
  const cleaned = {}

  for (const field of fields) {
    const rawVal = source[field.key]
    const isEmpty =
      rawVal === undefined ||
      rawVal === null ||
      (typeof rawVal === 'string' && rawVal.trim() === '')

    if (field.required && isEmpty) {
      return {
        error: `Missing required field: ${field.label || field.key}`,
        field: field.key,
      }
    }

    if (isEmpty) continue

    if (field.type === 'number') {
      if (typeof rawVal === 'boolean') {
        return {
          error: `Field "${field.label || field.key}" must be a valid number.`,
          field: field.key,
        }
      }
      const num = Number(rawVal)
      if (!Number.isFinite(num)) {
        return {
          error: `Field "${field.label || field.key}" must be a valid number.`,
          field: field.key,
        }
      }
      cleaned[field.key] = num
    } else if (field.type === 'select') {
      const strVal = String(rawVal).trim()
      if (Array.isArray(field.options) && field.options.length > 0) {
        const matched =
          field.options.find((opt) => opt === strVal) ||
          field.options.find((opt) => opt.toLowerCase() === strVal.toLowerCase())
        if (!matched) {
          return {
            error: `Invalid value "${strVal}" for "${field.label || field.key}". Allowed: ${field.options.join(', ')}`,
            field: field.key,
          }
        }
        cleaned[field.key] = matched
      } else {
        cleaned[field.key] = strVal
      }
    } else {
      cleaned[field.key] = String(rawVal).trim()
    }
  }

  return { cleaned }
}

function normalizeStaffList(rawStaff) {
  if (!Array.isArray(rawStaff)) return []
  const out = []
  const seenEmails = new Set()
  for (const s of rawStaff) {
    if (!s || typeof s !== 'object') continue
    const email = String(s.email || '').trim().toLowerCase()
    const userId = s.userId || null
    if (!email && !userId) continue
    if (email && seenEmails.has(email)) continue
    if (email) seenEmails.add(email)

    const role = VALID_EVENT_STAFF_ROLES.includes(s.role) ? s.role : 'event_supervisor'
    out.push({
      id: s.id || 'stf-' + crypto.randomBytes(4).toString('hex'),
      userId,
      name: String(s.name || (email ? email.split('@')[0] : 'Staff')).trim(),
      email,
      role,
      assignedAt: s.assignedAt || new Date().toISOString(),
    })
  }
  return out
}

export function getEventRole(user, event) {
  if (!user || !event) return null
  const globalRole = String(user.role || '').trim().toLowerCase()
  if (globalRole === 'super_admin' || globalRole === 'programme_admin' || globalRole === 'admin') {
    return 'programme_admin'
  }
  if (globalRole === 'auditor') {
    return 'event_auditor'
  }

  const staff = Array.isArray(event.staff) ? event.staff : []
  const userEmail = String(user.email || '').trim().toLowerCase()
  const matched = staff.find(
    (s) =>
      s &&
      ((s.userId && user.id && s.userId === user.id) ||
        (s.email && userEmail && String(s.email).trim().toLowerCase() === userEmail)),
  )
  if (matched) {
    if (VALID_EVENT_STAFF_ROLES.includes(matched.role)) {
      return matched.role
    }
    if (globalRole === 'supervisor') {
      return 'event_supervisor'
    }
  }

  if (event.createdBy && user.id && event.createdBy === user.id) {
    return 'event_admin'
  }

  return null
}

function computeDurationLabel(evt) {
  const startDate = evt.startDate || evt.date || todayIsoDate()
  const endDate = evt.endDate || startDate
  const days = diffDaysInclusive(startDate, endDate)

  if (evt.durationType === 'short') {
    const startMins = parseTimeMinutes(evt.startTime)
    const endMins = parseTimeMinutes(evt.endTime)
    if (startMins !== null && endMins !== null && endMins > startMins) {
      const hrs = Math.round(((endMins - startMins) / 60) * 10) / 10
      return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} · Short`
    }
    return 'Short'
  }
  if (evt.durationType === 'single_day') {
    return 'Single day'
  }
  if (evt.durationType === 'multi_day') {
    return `${days} ${days === 1 ? 'day' : 'days'} · Multi-day`
  }
  if (evt.durationType === 'multi_week') {
    const weeks = Math.max(1, Math.round(days / 7))
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} · Multi-week`
  }
  if (evt.durationType === 'multi_month') {
    const months = Math.max(1, Math.round(days / 30))
    return `${months} ${months === 1 ? 'month' : 'months'} · Multi-month`
  }
  return 'Single day'
}

function buildDefaultSessionLabel(evt, sessionNumber, today = todayIsoDate()) {
  const startDate = evt.startDate || evt.date || today
  const dayOffset = diffDaysInclusive(startDate, today)
  if (evt.durationType === 'short') {
    return sessionNumber > 1 ? `Session ${sessionNumber}` : 'Main Session'
  }
  if (evt.durationType === 'single_day') {
    return sessionNumber > 1 ? `Session ${sessionNumber}` : 'Full Day Session'
  }
  if (evt.durationType === 'multi_day') {
    return `Day ${dayOffset} · Session ${sessionNumber}`
  }
  if (evt.durationType === 'multi_week') {
    const weekNum = Math.max(1, Math.ceil(dayOffset / 7))
    return `Week ${weekNum} · Session ${sessionNumber}`
  }
  if (evt.durationType === 'multi_month') {
    const monthNum = Math.max(1, Math.ceil(dayOffset / 30))
    return `Month ${monthNum} · Session ${sessionNumber}`
  }
  return `Session ${sessionNumber}`
}

function computeCompletedSessions(att) {
  if (!Array.isArray(att?.sessions)) return []
  return att.sessions.filter((s) => s && s.checkInAt && s.checkOutAt)
}

function computeLiveElapsedMinutes(activeSession, nowMs = Date.now()) {
  if (!activeSession?.checkInAt) return 0
  const startMs = Date.parse(activeSession.checkInAt)
  if (!Number.isFinite(startMs)) return 0
  return Math.max(0, Math.round(Math.max(0, nowMs - startMs) / 60000))
}

function computeAttendeeStatus(att, completedSessions) {
  if (att?.activeSession) return 'checked_in'
  if (completedSessions.length > 0 || att?.status === 'completed') return 'completed'
  if (att?.status === 'checked_in') return 'checked_in'
  return 'registered'
}

function syncAttendeeStoredFields(att, nowMs = Date.now()) {
  const completed = computeCompletedSessions(att)
  const completedMinutes = completed.reduce(
    (sum, s) => sum + Math.max(0, Number(s.durationMinutes) || 0),
    0,
  )
  const liveMinutes = computeLiveElapsedMinutes(att.activeSession, nowMs)
  const lastCompleted = completed[completed.length - 1] || null

  att.sessions = completed
  att.activeSession = att.activeSession || null
  att.customResponses =
    att.customResponses && typeof att.customResponses === 'object' && !Array.isArray(att.customResponses)
      ? att.customResponses
      : {}
  att.totalMinutesSpent = completedMinutes + liveMinutes
  att.sessionsAttended = completed.length + (att.activeSession ? 1 : 0)
  att.status = computeAttendeeStatus(att, completed)
  att.checkedInAt = att.activeSession?.checkInAt || lastCompleted?.checkInAt || att.checkedInAt || null
  att.checkedOutAt = att.activeSession ? null : (lastCompleted?.checkOutAt || att.checkedOutAt || null)

  const latestSession = att.activeSession || lastCompleted
  const isLate = Boolean(latestSession?.isLate ?? att.isLate ?? false)
  const lateMinutes = isLate
    ? Math.max(0, Number(latestSession?.lateMinutes ?? att.lateMinutes) || 0)
    : 0
  att.isLate = isLate
  att.lateMinutes = lateMinutes
  att.punctuality = att.status === 'registered' ? 'pending' : isLate ? 'late' : 'on_time'

  return att
}

function serializeAttendee(att, nowMs = Date.now()) {
  const completed = computeCompletedSessions(att)
  const completedMinutes = completed.reduce(
    (sum, s) => sum + Math.max(0, Number(s.durationMinutes) || 0),
    0,
  )
  const activeSession = att.activeSession
    ? {
        id: att.activeSession.id,
        date: att.activeSession.date,
        sessionLabel: att.activeSession.sessionLabel,
        checkInAt: att.activeSession.checkInAt,
        isLate: Boolean(att.activeSession.isLate),
        lateMinutes: Math.max(0, Number(att.activeSession.lateMinutes) || 0),
        punctuality: att.activeSession.isLate ? 'late' : 'on_time',
      }
    : null
  const liveMinutes = computeLiveElapsedMinutes(activeSession, nowMs)
  const lastCompleted = completed[completed.length - 1] || null
  const status = computeAttendeeStatus(att, completed)
  const latest = activeSession || lastCompleted
  const isLate = Boolean(latest?.isLate ?? att.isLate ?? false)
  const lateMinutes = isLate ? Math.max(0, Number(latest?.lateMinutes ?? att.lateMinutes) || 0) : 0

  return {
    id: att.id,
    userId: att.userId ?? null,
    name: att.name,
    email: att.email || '',
    track: att.track || 'Participant',
    team: att.team || '',
    customResponses: {
      ...(att.customResponses && typeof att.customResponses === 'object' ? att.customResponses : {}),
    },
    passCode: att.passCode,
    passPayload: att.passPayload,
    status,
    isLate,
    lateMinutes,
    punctuality: status === 'registered' ? 'pending' : isLate ? 'late' : 'on_time',
    registeredAt: att.registeredAt,
    checkedInAt: activeSession?.checkInAt || lastCompleted?.checkInAt || att.checkedInAt || null,
    checkedOutAt: activeSession ? null : (lastCompleted?.checkOutAt || att.checkedOutAt || null),
    activeSession,
    sessions: completed.map((s) => ({
      id: s.id,
      date: s.date,
      sessionLabel: s.sessionLabel,
      checkInAt: s.checkInAt,
      checkOutAt: s.checkOutAt,
      durationMinutes: Math.max(0, Number(s.durationMinutes) || 0),
      isLate: Boolean(s.isLate),
      lateMinutes: Math.max(0, Number(s.lateMinutes) || 0),
      punctuality: s.isLate ? 'late' : 'on_time',
    })),
    totalMinutesSpent: completedMinutes + liveMinutes,
    sessionsAttended: completed.length + (activeSession ? 1 : 0),
  }
}

function normalizeAttendeeRecord(att, evt, today = todayIsoDate()) {
  let changed = false
  if (!Array.isArray(att.sessions)) {
    att.sessions = []
    changed = true
  }
  if (!att.customResponses || typeof att.customResponses !== 'object' || Array.isArray(att.customResponses)) {
    att.customResponses = {}
    changed = true
  }
  if (att.activeSession === undefined) {
    if (att.status === 'checked_in' && att.checkedInAt) {
      att.activeSession = {
        id: 'sess-' + crypto.randomBytes(4).toString('hex'),
        date: String(att.checkedInAt).slice(0, 10) || today,
        sessionLabel: buildDefaultSessionLabel(evt, 1, String(att.checkedInAt).slice(0, 10) || today),
        checkInAt: att.checkedInAt,
        isLate: Boolean(att.isLate),
        lateMinutes: Math.max(0, Number(att.lateMinutes) || 0),
      }
    } else {
      att.activeSession = null
    }
    changed = true
  }
  if (att.status === 'completed' && att.checkedInAt && att.sessions.length === 0 && !att.activeSession) {
    const outAt = att.checkedOutAt || new Date().toISOString()
    const mins = Math.max(1, Math.round((Date.parse(outAt) - Date.parse(att.checkedInAt)) / 60000) || 60)
    att.sessions.push({
      id: 'sess-' + crypto.randomBytes(4).toString('hex'),
      date: String(att.checkedInAt).slice(0, 10) || today,
      sessionLabel: buildDefaultSessionLabel(evt, 1, String(att.checkedInAt).slice(0, 10) || today),
      checkInAt: att.checkedInAt,
      checkOutAt: outAt,
      durationMinutes: mins,
      isLate: Boolean(att.isLate),
      lateMinutes: Math.max(0, Number(att.lateMinutes) || 0),
    })
    changed = true
  }

  const prevTotal = att.totalMinutesSpent
  const prevCount = att.sessionsAttended
  syncAttendeeStoredFields(att)
  if (att.totalMinutesSpent !== prevTotal || att.sessionsAttended !== prevCount) {
    changed = true
  }
  return changed
}

function normalizeEventRecord(evt, today = todayIsoDate()) {
  let changed = false

  if (!evt.startDate) {
    evt.startDate = normalizeIsoDate(evt.date, today)
    changed = true
  }
  if (!evt.durationType || !VALID_DURATION_TYPES.includes(evt.durationType)) {
    const candidateEnd = evt.endDate ? normalizeIsoDate(evt.endDate, evt.startDate) : evt.startDate
    evt.durationType = inferDurationType(evt, evt.startDate, candidateEnd)
    changed = true
  }
  if (!evt.endDate) {
    evt.endDate = defaultEndDate(evt.durationType, evt.startDate)
    changed = true
  }
  if (evt.durationType === 'short' || evt.durationType === 'single_day') {
    if (evt.endDate !== evt.startDate) {
      evt.endDate = evt.startDate
      changed = true
    }
  } else if (evt.endDate < evt.startDate) {
    evt.endDate = evt.startDate
    changed = true
  }

  if (evt.date !== evt.startDate) {
    evt.date = evt.startDate
    changed = true
  }
  if (!Number.isFinite(Number(evt.expectedSessions)) || Number(evt.expectedSessions) < 1) {
    evt.expectedSessions = defaultExpectedSessions(evt.durationType, evt.startDate, evt.endDate)
    changed = true
  } else {
    evt.expectedSessions = Math.round(Number(evt.expectedSessions))
  }
  if (evt.requiredHours === undefined) {
    evt.requiredHours = null
    changed = true
  }
  if (evt.allowConcurrent === undefined) {
    evt.allowConcurrent = true
    changed = true
  }
  if (!evt.intervalConfig || typeof evt.intervalConfig !== 'object') {
    evt.intervalConfig = normalizeIntervalConfig(null, evt)
    changed = true
  } else {
    evt.intervalConfig = normalizeIntervalConfig(evt.intervalConfig, evt)
  }
  if (!Array.isArray(evt.customFields)) {
    evt.customFields = []
    changed = true
  } else {
    evt.customFields = normalizeCustomFields(evt.customFields)
  }
  if (!Array.isArray(evt.staff)) {
    evt.staff = []
    changed = true
  } else {
    evt.staff = normalizeStaffList(evt.staff)
  }
  if (!Array.isArray(evt.attendees)) {
    evt.attendees = []
    changed = true
  }
  if (!evt.schemaVersion || evt.schemaVersion < 2) {
    evt.schemaVersion = 2
    changed = true
  }
  if (!['pending_approval', 'approved', 'rejected'].includes(evt.approvalStatus)) {
    evt.approvalStatus = 'approved'
    changed = true
  }
  if (evt.approvedBy === undefined) {
    evt.approvedBy = null
    changed = true
  }
  if (evt.approvedAt === undefined) {
    evt.approvedAt = null
    changed = true
  }
  if (evt.rejectionReason === undefined) {
    evt.rejectionReason = null
    changed = true
  }

  for (const att of evt.attendees) {
    if (normalizeAttendeeRecord(att, evt, today)) changed = true
  }

  return changed
}

function buildSeedAttendee({
  id,
  userId = null,
  name,
  email,
  track,
  team,
  customResponses = {},
  eventId,
  passCode,
  registeredAt,
  sessions = [],
  activeSession = null,
}) {
  const att = {
    id,
    userId,
    name,
    email,
    track,
    team,
    customResponses,
    passCode,
    passPayload: signPassPayload(eventId, passCode),
    status: 'registered',
    registeredAt,
    checkedInAt: null,
    checkedOutAt: null,
    activeSession,
    sessions,
    totalMinutesSpent: 0,
    sessionsAttended: 0,
    isLate: false,
    lateMinutes: 0,
  }
  return syncAttendeeStoredFields(att)
}

export function buildSeedEvents() {
  const now = Date.now()
  const today = new Date(now).toISOString().slice(0, 10)
  const minsAgo = (m) => new Date(now - m * 60000).toISOString()
  const hoursAgo = (h) => new Date(now - h * 3600000).toISOString()
  const dayIso = (offset) => addDaysIso(today, offset)
  const todayDayName = dayNameFromIso(today)

  const hackStart = dayIso(-1)
  const hackEnd = dayIso(1)
  const fellowStart = dayIso(-30)
  const fellowEnd = dayIso(89)
  const summitDate = dayIso(3)
  const approvedAtIso = hoursAgo(48)
  const adminApprover = {
    id: "u-admin",
    name: "David Mugisha",
    email: "admin@ias.org",
    role: "programme_admin",
  }

  return [
    {
      id: "evt-kla-hack26",
      schemaVersion: 2,
      code: "KLA-HACK26",
      title: "Kampala Civic Tech Hackathon",
      type: "hackathon",
      durationType: "multi_day",
      venue: "Kampala Central Office · Main Innovation Hall",
      date: hackStart,
      startDate: hackStart,
      endDate: hackEnd,
      startTime: "08:30",
      endTime: "20:00",
      expectedSessions: 3,
      requiredHours: 24,
      allowConcurrent: false,
      capacity: 150,
      allowWalkIns: true,
      tracks: ["Hacker", "Mentor", "Judge", "Organizer"],
      description:
        "3-day civic technology build sprint bringing together Kampala, Entebbe, and Jinja engineering teams.",
      approvalStatus: "approved",
      approvedBy: adminApprover,
      approvedAt: approvedAtIso,
      rejectionReason: null,
      intervalConfig: {
        cadence: "daily",
        activeDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        checkInOpen: "08:00",
        lateAfter: "09:15",
        checkInClose: "12:00",
        checkOutOpen: "17:00",
        checkOutClose: "21:30",
        qrRotationSeconds: 45,
        minSessionMinutes: 180,
      },
      customFields: [
        {
          key: "teamName",
          label: "Team Name",
          type: "text",
          required: true,
        },
        {
          key: "techStack",
          label: "Primary Tech Stack",
          type: "select",
          required: false,
          options: ["React / Node", "Python / FastAPI", "Mobile / Flutter", "AI / Data", "Hardware / IoT"],
        },
      ],
      staff: [
        {
          id: "stf-kla-hack-1",
          userId: "u-supervisor",
          name: "Peter Okello",
          email: "supervisor@ias.org",
          role: "event_admin",
          assignedAt: approvedAtIso,
        },
        {
          id: "stf-kla-hack-2",
          userId: "u-campus-admin",
          name: "Sarah Namukasa",
          email: "campusadmin@ias.org",
          role: "event_supervisor",
          assignedAt: approvedAtIso,
        },
      ],
      createdBy: "u-admin",
      createdAt: approvedAtIso,
      attendees: [
        buildSeedAttendee({
          id: "reg-kla-hack-1",
          userId: "u-p1",
          name: "Brenda Namazzi",
          email: "brenda.namazzi@ias.org",
          track: "Hacker",
          team: "Nakasero Civic Pulse",
          customResponses: { teamName: "Nakasero Civic Pulse", techStack: "React / Node" },
          eventId: "evt-kla-hack26",
          passCode: "KLA-10AA22",
          registeredAt: hoursAgo(26),
          sessions: [
            {
              id: "sess-kla-hack-p1-1",
              date: hackStart,
              sessionLabel: "Day 1 · Build Sprint",
              checkInAt: `${hackStart}T08:40:00.000Z`,
              checkOutAt: `${hackStart}T18:10:00.000Z`,
              durationMinutes: 570,
              isLate: false,
              lateMinutes: 0,
            },
          ],
          activeSession: {
            id: "sess-kla-hack-p1-2",
            date: today,
            sessionLabel: "Day 2 · Prototype Sprint",
            checkInAt: minsAgo(35),
            isLate: false,
            lateMinutes: 0,
          },
        }),
        buildSeedAttendee({
          id: "reg-kla-hack-2",
          userId: "u-p5",
          name: "Ritah Apili",
          email: "ritah.apili@ias.org",
          track: "Hacker",
          team: "Lake Victoria Grid",
          customResponses: { teamName: "Lake Victoria Grid", techStack: "Python / FastAPI" },
          eventId: "evt-kla-hack26",
          passCode: "KLA-30CC44",
          registeredAt: hoursAgo(24),
          sessions: [
            {
              id: "sess-kla-hack-p5-1",
              date: hackStart,
              sessionLabel: "Day 1 · Build Sprint",
              checkInAt: `${hackStart}T09:28:00.000Z`,
              checkOutAt: `${hackStart}T17:45:00.000Z`,
              durationMinutes: 497,
              isLate: true,
              lateMinutes: 13,
            },
          ],
          activeSession: null,
        }),
      ],
    },
    {
      id: "evt-cloud-clinic",
      schemaVersion: 2,
      code: "CLOUD-CLINIC",
      title: "Cloud Architecture Clinic",
      type: "workshop",
      durationType: "short",
      venue: "Entebbe Project Site · Studio Lab B",
      date: today,
      startDate: today,
      endDate: today,
      startTime: "10:00",
      endTime: "12:00",
      expectedSessions: 1,
      requiredHours: 2,
      allowConcurrent: true,
      capacity: 60,
      allowWalkIns: true,
      tracks: ["Participant", "Mentor", "Facilitator", "Guest"],
      description: "Focused 2-hour hands-on cloud deployment, containerization, and observability clinic.",
      approvalStatus: "approved",
      approvedBy: adminApprover,
      approvedAt: approvedAtIso,
      rejectionReason: null,
      intervalConfig: {
        cadence: "once",
        activeDays: [todayDayName],
        checkInOpen: "09:30",
        lateAfter: "10:15",
        checkInClose: "11:00",
        checkOutOpen: "11:45",
        checkOutClose: "12:30",
        qrRotationSeconds: 30,
        minSessionMinutes: 45,
      },
      customFields: [
        {
          key: "role",
          label: "Role",
          type: "select",
          required: true,
          options: ["Engineer", "Designer", "Product Manager", "Analyst", "Participant"],
        },
        {
          key: "experienceLevel",
          label: "Experience Level",
          type: "select",
          required: false,
          options: ["Beginner", "Intermediate", "Advanced"],
        },
      ],
      staff: [
        {
          id: "stf-cloud-1",
          userId: "u-supervisor",
          name: "Peter Okello",
          email: "supervisor@ias.org",
          role: "event_admin",
          assignedAt: approvedAtIso,
        },
        {
          id: "stf-cloud-2",
          userId: "u-campus-admin",
          name: "Sarah Namukasa",
          email: "campusadmin@ias.org",
          role: "event_supervisor",
          assignedAt: approvedAtIso,
        },
      ],
      createdBy: "u-admin",
      createdAt: approvedAtIso,
      attendees: [
        buildSeedAttendee({
          id: "reg-cloud-1",
          userId: "u-p6",
          name: "Samuel Tumwine",
          email: "samuel.tumwine@ias.org",
          track: "Participant",
          team: "Entebbe Cloud Guild",
          customResponses: { role: "Designer", experienceLevel: "Intermediate" },
          eventId: "evt-cloud-clinic",
          passCode: "CLD-10AA11",
          registeredAt: hoursAgo(12),
          activeSession: {
            id: "sess-cloud-p6-1",
            date: today,
            sessionLabel: "Single Session · Cloud Lab",
            checkInAt: minsAgo(25),
            isLate: false,
            lateMinutes: 0,
          },
        }),
        buildSeedAttendee({
          id: "reg-cloud-2",
          userId: "u-p2",
          name: "Ivan Kato",
          email: "ivan.kato@ias.org",
          track: "Participant",
          team: "Kampala Data Ops",
          customResponses: { role: "Analyst", experienceLevel: "Beginner" },
          eventId: "evt-cloud-clinic",
          passCode: "CLD-20BB22",
          registeredAt: hoursAgo(10),
        }),
      ],
    },
    {
      id: "evt-lead-fellow",
      schemaVersion: 2,
      code: "LEAD-FELLOW",
      title: "East Africa Leadership Fellowship",
      type: "occasion",
      durationType: "multi_month",
      venue: "Kampala Central Office · Executive Auditorium",
      date: fellowStart,
      startDate: fellowStart,
      endDate: fellowEnd,
      startTime: "08:30",
      endTime: "16:30",
      expectedSessions: 12,
      requiredHours: 72,
      allowConcurrent: false,
      capacity: 45,
      allowWalkIns: false,
      tracks: ["Fellow", "Executive", "Advisor"],
      description:
        "Quarterly East Africa leadership fellowship combining monthly strategy seminars and policy labs.",
      approvalStatus: "approved",
      approvedBy: adminApprover,
      approvedAt: approvedAtIso,
      rejectionReason: null,
      intervalConfig: {
        cadence: "weekly",
        activeDays: ["Fri"],
        checkInOpen: "08:00",
        lateAfter: "08:45",
        checkInClose: "10:00",
        checkOutOpen: "15:30",
        checkOutClose: "17:30",
        qrRotationSeconds: 60,
        minSessionMinutes: 240,
      },
      customFields: [
        {
          key: "organization",
          label: "Organization / Institution",
          type: "text",
          required: true,
        },
        {
          key: "mentorName",
          label: "Assigned Mentor",
          type: "text",
          required: false,
        },
      ],
      staff: [
        {
          id: "stf-lead-1",
          userId: "u-campus-admin",
          name: "Sarah Namukasa",
          email: "campusadmin@ias.org",
          role: "event_admin",
          assignedAt: approvedAtIso,
        },
        {
          id: "stf-lead-2",
          userId: "u-supervisor",
          name: "Peter Okello",
          email: "supervisor@ias.org",
          role: "event_supervisor",
          assignedAt: approvedAtIso,
        },
      ],
      createdBy: "u-campus-admin",
      createdAt: approvedAtIso,
      attendees: [
        buildSeedAttendee({
          id: "reg-lead-1",
          userId: "u-p4",
          name: "Moses Opio",
          email: "moses.opio@ias.org",
          track: "Fellow",
          team: "Nile FinTech Lab",
          customResponses: { organization: "Nile FinTech Lab", mentorName: "Amara Kigozi" },
          eventId: "evt-lead-fellow",
          passCode: "LED-10AA20",
          registeredAt: hoursAgo(400),
          sessions: [
            {
              id: "sess-lead-p4-1",
              date: dayIso(-20),
              sessionLabel: "Month 1 · Opening Seminar",
              checkInAt: `${dayIso(-20)}T08:30:00.000Z`,
              checkOutAt: `${dayIso(-20)}T16:15:00.000Z`,
              durationMinutes: 465,
              isLate: false,
              lateMinutes: 0,
            },
          ],
          activeSession: {
            id: "sess-lead-p4-2",
            date: today,
            sessionLabel: "Month 2 · Strategy Lab",
            checkInAt: minsAgo(20),
            isLate: false,
            lateMinutes: 0,
          },
        }),
        buildSeedAttendee({
          id: "reg-lead-2",
          userId: "u-p8",
          name: "Joel Wamala",
          email: "joel.wamala@ias.org",
          track: "Executive",
          team: "Busoga Logistics",
          customResponses: { organization: "Busoga Logistics", mentorName: "David Mugisha" },
          eventId: "evt-lead-fellow",
          passCode: "LED-20BB30",
          registeredAt: hoursAgo(380),
        }),
      ],
    },
    {
      id: "evt-jinja-summit",
      schemaVersion: 2,
      code: "JINJA-SUMMIT",
      title: "Jinja Digital Skills Summit",
      type: "conference",
      durationType: "single_day",
      venue: "Jinja Regional Site · Nile Conference Hall",
      date: summitDate,
      startDate: summitDate,
      endDate: summitDate,
      startTime: "09:00",
      endTime: "17:00",
      expectedSessions: 1,
      requiredHours: 6,
      allowConcurrent: false,
      capacity: 120,
      allowWalkIns: true,
      tracks: ["Participant", "Speaker", "VIP", "Staff"],
      description:
        "Full-day regional digital skills and youth employability summit at Jinja Regional Site — awaiting Admin permission to start.",
      approvalStatus: "pending_approval",
      approvedBy: null,
      approvedAt: null,
      rejectionReason: null,
      intervalConfig: {
        cadence: "once",
        activeDays: [dayNameFromIso(summitDate)],
        checkInOpen: "08:15",
        lateAfter: "09:15",
        checkInClose: "11:00",
        checkOutOpen: "16:00",
        checkOutClose: "18:00",
        qrRotationSeconds: 60,
        minSessionMinutes: 120,
      },
      customFields: [
        {
          key: "organization",
          label: "Organization / Project Location",
          type: "text",
          required: false,
        },
      ],
      staff: [
        {
          id: "stf-jinja-1",
          userId: "u-supervisor",
          name: "Peter Okello",
          email: "supervisor@ias.org",
          role: "event_admin",
          assignedAt: hoursAgo(3),
        },
      ],
      createdBy: "u-supervisor",
      createdAt: hoursAgo(3),
      attendees: [],
    },
  ]
}
export function ensureEvents(db) {
  const today = todayIsoDate()
  if (!Array.isArray(db.events)) {
    db.events = []
    return db.events
  }

  for (const evt of db.events) {
    normalizeEventRecord(evt, today)
  }

  return db.events
}

export function serializeEvent(evt, user) {
  const nowMs = Date.now()
  const attendees = Array.isArray(evt.attendees) ? evt.attendees : []
  const activeNowCount = attendees.filter((a) => Boolean(a.activeSession)).length
  const checkedInCount = attendees.filter(
    (a) =>
      Boolean(a.activeSession) ||
      computeCompletedSessions(a).length > 0 ||
      a.status === 'checked_in' ||
      a.status === 'completed',
  ).length
  const lateCount = attendees.filter(
    (a) =>
      Boolean(a.isLate) ||
      Boolean(a.activeSession?.isLate) ||
      (Array.isArray(a.sessions) && a.sessions.some((s) => s?.isLate)),
  ).length

  const matched = user
    ? attendees.find(
        (a) =>
          (a.userId && a.userId === user.id) ||
          (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase()),
      ) || null
    : null
  const myRegistration = matched ? serializeAttendee(matched, nowMs) : null

  const startDate = evt.startDate || evt.date || todayIsoDate()
  const endDate = evt.endDate || startDate
  const durationType = evt.durationType || inferDurationType(evt, startDate, endDate)
  const intervalConfig = normalizeIntervalConfig(evt.intervalConfig, {
    ...evt,
    startDate,
    endDate,
    durationType,
  })
  const customFields = normalizeCustomFields(evt.customFields)
  const staff = normalizeStaffList(evt.staff)
  const myEventRole = user ? getEventRole(user, evt) : null

  const serialized = {
    id: evt.id,
    code: evt.code,
    title: evt.title,
    type: evt.type,
    durationType,
    durationLabel: computeDurationLabel({ ...evt, startDate, endDate, durationType }),
    venue: evt.venue,
    date: startDate,
    startDate,
    endDate,
    startTime: evt.startTime,
    endTime: evt.endTime,
    expectedSessions: evt.expectedSessions || 1,
    requiredHours: evt.requiredHours ?? null,
    allowConcurrent: evt.allowConcurrent !== false,
    capacity: evt.capacity,
    allowWalkIns: evt.allowWalkIns !== false,
    tracks: evt.tracks || ['Participant'],
    description: evt.description || '',
    intervalConfig,
    customFields,
    staffCount: staff.length,
    myEventRole,
    registeredCount: attendees.length,
    checkedInCount,
    activeNowCount,
    lateCount,
    myRegistration,
    approvalStatus: evt.approvalStatus || 'approved',
    approvedBy: evt.approvedBy || null,
    approvedAt: evt.approvedAt || null,
    rejectionReason: evt.rejectionReason || null,
  }

  if (!user || myEventRole !== null) {
    serialized.staff = staff
  }

  return serialized
}

export function generateEventKioskToken(
  event,
  { nowMs = Date.now(), host = 'attendance.ias.example' } = {},
) {
  const intervalConfig = normalizeIntervalConfig(event.intervalConfig, event)
  const qrRotationSeconds = Math.max(5, Number(intervalConfig.qrRotationSeconds) || 60)
  const nowSec = Math.floor(nowMs / 1000)
  const bucket = Math.floor(nowSec / qrRotationSeconds)
  const nextBucketSec = (bucket + 1) * qrRotationSeconds
  const expiresIn = Math.max(1, nextBucketSec - nowSec)
  const expires_at = new Date(nextBucketSec * 1000).toISOString()
  const sig = signEventKioskBucket(event.id, bucket, qrRotationSeconds)
  const token = `evtk.${event.id}.${bucket}.${sig}`
  const joinCode = event.code || ''
  const joinUrl = `https://${host}/#/join/${encodeURIComponent(joinCode)}?t=${encodeURIComponent(token)}`
  const smartPayload = joinUrl
  const payload = `https://${host}/#/events?event=${encodeURIComponent(event.id)}&code=${encodeURIComponent(joinCode)}&t=${encodeURIComponent(token)}`

  const attendees = Array.isArray(event.attendees) ? event.attendees : []
  const activeNowCount = attendees.filter((a) => Boolean(a.activeSession)).length

  return {
    eventId: event.id,
    eventCode: event.code,
    joinCode,
    eventTitle: event.title,
    venue: event.venue,
    token,
    joinUrl,
    smartPayload,
    payload,
    qrRotationSeconds,
    expiresIn,
    expires_at,
    intervalConfig,
    activeNowCount,
    capacity: event.capacity,
  }
}

function extractEventKioskTokenString(rawInput) {
  if (!rawInput) return null
  if (typeof rawInput === 'object') {
    const candidate =
      rawInput.token ||
      rawInput.t ||
      rawInput.kioskToken ||
      rawInput.qrToken ||
      rawInput.smartPayload ||
      rawInput.joinUrl ||
      rawInput.payload
    return candidate ? extractEventKioskTokenString(String(candidate)) : null
  }
  const raw = String(rawInput).trim()
  if (!raw) return null
  if (raw.startsWith('evtk.')) return raw
  if (raw.startsWith('{')) {
    try {
      return extractEventKioskTokenString(JSON.parse(raw))
    } catch {
      return null
    }
  }
  const match = /[?&#](?:t|token)=([^&\s#]+)/i.exec(raw)
  if (match?.[1]) {
    try {
      const decoded = decodeURIComponent(match[1])
      if (decoded.startsWith('evtk.')) return decoded
    } catch {
      return null
    }
  }
  return null
}

export function verifyEventKioskToken(event, rawTokenOrPayload, { nowMs = Date.now(), graceBuckets = 1 } = {}) {
  const token = extractEventKioskTokenString(rawTokenOrPayload)
  if (!token) {
    return { valid: false, reason: 'invalid', error: 'Invalid event kiosk token format.' }
  }
  const parts = token.split('.')
  if (parts.length !== 4 || parts[0] !== 'evtk' || !parts[1] || !parts[2] || !parts[3]) {
    return { valid: false, reason: 'invalid', error: 'Malformed event kiosk token.' }
  }

  const [, tokenEventId, bucketStr, sig] = parts
  if (tokenEventId !== event.id) {
    return { valid: false, reason: 'wrong_event', error: 'Kiosk token belongs to a different event.' }
  }

  const bucket = Number(bucketStr)
  if (!Number.isInteger(bucket) || bucket < 0) {
    return { valid: false, reason: 'invalid', error: 'Invalid kiosk token bucket.' }
  }

  const intervalConfig = normalizeIntervalConfig(event.intervalConfig, event)
  const qrRotationSeconds = Math.max(5, Number(intervalConfig.qrRotationSeconds) || 60)
  const expectedSig = signEventKioskBucket(event.id, bucket, qrRotationSeconds)
  if (!timingSafeEqualStr(sig, expectedSig)) {
    return { valid: false, reason: 'invalid', error: 'Kiosk token signature mismatch.' }
  }

  const currentBucket = Math.floor(Math.floor(nowMs / 1000) / qrRotationSeconds)
  if (bucket > currentBucket || currentBucket - bucket > graceBuckets) {
    return { valid: false, reason: 'expired', error: 'Event kiosk token has expired. Please rescan.' }
  }

  return {
    valid: true,
    token,
    eventId: event.id,
    bucket,
    withinGrace: bucket < currentBucket,
  }
}

function generateEventCertificatePdf({ event, attendee }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 48 })
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const w = doc.page.width
    const h = doc.page.height
    const attView = serializeAttendee(attendee)
    const startDate = event.startDate || event.date || todayIsoDate()
    const endDate = event.endDate || startDate
    const durationType = event.durationType || inferDurationType(event, startDate, endDate)
    const durationLabel = computeDurationLabel({ ...event, startDate, endDate, durationType })
    const durationName = DURATION_TYPE_LABELS[durationType] || durationType
    const dateRange =
      startDate === endDate
        ? `${startDate} (${event.startTime}–${event.endTime})`
        : `${startDate} to ${endDate} (${event.startTime}–${event.endTime})`
    const hoursSpent = (attView.totalMinutesSpent / 60).toFixed(2)
    const expectedSessions = event.expectedSessions || 1
    const statusLabel = attView.status === 'completed' ? 'Verified Completed' : 'Verified Checked-In'

    doc.rect(24, 24, w - 48, h - 48).lineWidth(2.5).strokeColor('#0B3B45').stroke()
    doc.rect(32, 32, w - 64, h - 64).lineWidth(0.8).strokeColor('#B8860B').stroke()

    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(12).text('UNIVERSAL ATTENDANCE & PROJECT PLATFORM', 0, 66, { align: 'center' })
    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(30).text('Certificate of Attendance & Completion', 0, 96, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(13).text('This certifies that', 0, 152, { align: 'center' })
    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(26).text(attView.name || attView.email, 0, 178, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(13).text(
      `attended and participated as ${attView.track || 'Participant'} in`,
      0,
      224,
      { align: 'center' },
    )
    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(20).text(event.title, 0, 250, { align: 'center' })

    doc.fillColor('#4A606A').font('Helvetica').fontSize(12).text(
      `${event.venue}  •  ${dateRange}`,
      0,
      288,
      { align: 'center' },
    )

    doc.fillColor('#4A606A').font('Helvetica').fontSize(11).text(
      `Duration Type: ${durationName} (${durationLabel})`,
      0,
      312,
      { align: 'center' },
    )

    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(12).text(
      `Sessions Attended: ${attView.sessionsAttended} of ${expectedSessions}   |   Verified Time Spent: ${hoursSpent} hrs (${attView.totalMinutesSpent} mins)`,
      0,
      350,
      { align: 'center' },
    )

    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(11).text(
      `Pass Code: ${attView.passCode}   |   Event Code: ${event.code}   |   Status: ${statusLabel}`,
      0,
      384,
      { align: 'center' },
    )

    doc.fillColor('#6C828C').font('Helvetica').fontSize(10).text(
      `Issued ${todayIsoDate()} • Verified by Universal Attendance & Project Platform`,
      0,
      h - 72,
      { align: 'center' },
    )

    doc.end()
  })
}

export function registerEventRoutes(app, deps) {
  const { loadDb, withDb, requireAuth, requireRole, appendAuditLog, addNotification, broadcastEvent } = deps

  function logEventAudit(db, user, action, targetId, summary) {
    if (typeof appendAuditLog === 'function') {
      appendAuditLog(db, {
        actorId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        campusId: user.campusId || null,
        action,
        category: 'Event',
        targetType: 'event',
        targetId,
        summary,
        details: { summary },
      })
    }
  }

  function findEvent(events, idOrCode) {
    const key = String(idOrCode || '').trim()
    if (!key) return null
    const upper = key.toUpperCase()
    const lower = key.toLowerCase()
    return (
      events.find((e) => e.id === key) ||
      events.find(
        (e) =>
          String(e.id || '').trim().toLowerCase() === lower ||
          String(e.code || '').trim().toUpperCase() === upper,
      ) ||
      null
    )
  }

  function findAttendeeForUser(evt, user) {
    if (!user) return null
    return (
      (evt.attendees || []).find(
        (a) =>
          (a.userId && a.userId === user.id) ||
          (a.email && user.email && a.email.toLowerCase() === user.email.toLowerCase()),
      ) || null
    )
  }

  function attendeeBelongsToUser(attendee, user) {
    if (!attendee || !user) return false
    if (attendee.userId && user.id && attendee.userId === user.id) return true
    if (attendee.email && user.email && attendee.email.toLowerCase() === user.email.toLowerCase()) return true
    return false
  }

  function createAttendeeRecord(evt, { userId = null, name, email = '', track, team = '', customResponses = {} }) {
    const passCode = makePassCode(evt.code)
    return syncAttendeeStoredFields({
      id: 'reg-' + crypto.randomBytes(4).toString('hex'),
      userId,
      name: String(name || email || 'Attendee').trim(),
      email: String(email || '').trim().toLowerCase(),
      track: String(track || evt.tracks?.[0] || 'Participant').trim() || 'Participant',
      team: String(team || '').trim(),
      customResponses: { ...customResponses },
      passCode,
      passPayload: signPassPayload(evt.id, passCode),
      status: 'registered',
      registeredAt: new Date().toISOString(),
      checkedInAt: null,
      checkedOutAt: null,
      activeSession: null,
      sessions: [],
      totalMinutesSpent: 0,
      sessionsAttended: 0,
      isLate: false,
      lateMinutes: 0,
    })
  }

  function resolveTargetAttendee(evt, user, body, isOrganizer, { allowCreateWalkIn }) {
    evt.attendees = evt.attendees || []

    if ((body.attendeeId || body.walkInName || body.walkInEmail) && !isOrganizer) {
      return {
        error: 'Event organizer or marshal permission is required to check in other attendees or walk-ins.',
        status: 403,
      }
    }

    if (body.passCode) {
      const raw = String(body.passCode).trim()
      const cleaned = raw.toUpperCase()
      const attendee = evt.attendees.find(
        (a) => String(a.passCode || '').toUpperCase() === cleaned || a.passPayload === raw,
      )
      if (!attendee) return { error: `Pass code "${cleaned}" not found for this event.`, status: 404 }
      if (!isOrganizer && !attendeeBelongsToUser(attendee, user)) {
        return { error: 'You can only use your own event pass code.', status: 403 }
      }
      return { attendee }
    }

    if (body.attendeeId && isOrganizer) {
      const attendee = evt.attendees.find((a) => a.id === body.attendeeId)
      if (!attendee) return { error: 'Attendee not found in this event.', status: 404 }
      return { attendee }
    }

    if ((body.walkInName || body.walkInEmail) && isOrganizer) {
      if (!allowCreateWalkIn) {
        return { error: 'Walk-in guest creation is only supported on check-in.', status: 400 }
      }
      if (!evt.allowWalkIns) return { error: 'Walk-ins are disabled for this event.', status: 403 }

      const email = String(body.walkInEmail || '').trim().toLowerCase()
      if (email) {
        const existing = evt.attendees.find((a) => a.email && a.email.toLowerCase() === email)
        if (existing) return { attendee: existing }
      }

      if (evt.attendees.length >= evt.capacity) {
        return { error: 'This event has reached full capacity.', status: 409 }
      }

      let customResponses = {}
      if (body.customResponses !== undefined) {
        const validated = validateCustomResponses(evt.customFields, body.customResponses)
        if (validated.error) return { error: validated.error, status: 400 }
        customResponses = validated.cleaned
      }

      const attendee = createAttendeeRecord(evt, {
        userId: null,
        name: String(body.walkInName || body.walkInEmail).trim(),
        email,
        track: String(body.track || 'Guest'),
        team: String(body.team || body.teamName || 'Walk-in').trim(),
        customResponses,
      })
      evt.attendees.unshift(attendee)
      return { attendee }
    }

    let attendee = findAttendeeForUser(evt, user)
    if (!attendee) {
      if (!allowCreateWalkIn) {
        return { error: 'You are not registered or checked in to this event.', status: 404 }
      }
      if (!evt.allowWalkIns) return { error: 'Please register first before checking in.', status: 403 }
      if (evt.attendees.length >= evt.capacity) {
        return { error: 'This event has reached full capacity.', status: 409 }
      }

      let customResponses = {}
      if (body.customResponses !== undefined) {
        const validated = validateCustomResponses(evt.customFields, body.customResponses)
        if (validated.error) return { error: validated.error, status: 400 }
        customResponses = validated.cleaned
      }

      attendee = createAttendeeRecord(evt, {
        userId: user.id,
        name: user.name || user.email,
        email: user.email,
        track: String(body.track || body.badgeType || evt.tracks?.[0] || 'Participant'),
        team: String(body.team || body.teamName || body.organization || '').trim(),
        customResponses,
      })
      evt.attendees.unshift(attendee)
    }

    return { attendee }
  }

  function closeActiveSession(evt, attendee, now = new Date()) {
    attendee.sessions = Array.isArray(attendee.sessions) ? attendee.sessions : []
    const active = attendee.activeSession
    if (!active) return null

    const nowMs = now.getTime()
    const nowIso = now.toISOString()
    const checkInMs = Date.parse(active.checkInAt)
    const durationMinutes = Number.isFinite(checkInMs)
      ? Math.max(1, Math.round(Math.max(0, nowMs - checkInMs) / 60000))
      : 1

    const closed = {
      id: active.id || 'sess-' + crypto.randomBytes(4).toString('hex'),
      date: active.date || String(active.checkInAt || nowIso).slice(0, 10),
      sessionLabel: active.sessionLabel || buildDefaultSessionLabel(evt, attendee.sessions.length + 1),
      checkInAt: active.checkInAt,
      checkOutAt: nowIso,
      durationMinutes,
      isLate: Boolean(active.isLate),
      lateMinutes: Math.max(0, Number(active.lateMinutes) || 0),
    }
    attendee.sessions.push(closed)
    attendee.activeSession = null
    attendee.checkedOutAt = nowIso
    attendee.status = 'completed'
    syncAttendeeStoredFields(attendee, nowMs)
    return closed
  }

  function evaluatePunctuality(evt, checkInDate, body = {}, isOrganizer = false) {
    const intervalConfig = normalizeIntervalConfig(evt.intervalConfig, evt)
    const lateAfterMin = parseTimeMinutes(intervalConfig.lateAfter)

    let checkInMin = checkInDate.getHours() * 60 + checkInDate.getMinutes()
    if (isOrganizer && body.checkInTime) {
      const parsed = parseTimeMinutes(body.checkInTime)
      if (parsed !== null) checkInMin = parsed
    }

    const isLate = lateAfterMin !== null && checkInMin > lateAfterMin
    const lateMinutes = isLate ? checkInMin - lateAfterMin : 0
    return { isLate, lateMinutes, lateAfter: intervalConfig.lateAfter }
  }

  function performCheckIn(db, evt, attendee, body, user, isOrganizer = false) {
    let now = new Date()
    if (isOrganizer && body.checkInAt) {
      const parsedMs = Date.parse(body.checkInAt)
      if (Number.isFinite(parsedMs)) {
        now = new Date(parsedMs)
      }
    }
    const nowMs = now.getTime()
    const nowIso = now.toISOString()
    const today = nowIso.slice(0, 10)
    const requestedLabel = String(body.sessionLabel || '').trim()

    attendee.sessions = Array.isArray(attendee.sessions) ? attendee.sessions : []

    if (attendee.activeSession) {
      if (attendee.activeSession.date && attendee.activeSession.date !== today) {
        closeActiveSession(evt, attendee, now)
      } else {
        if (requestedLabel) {
          attendee.activeSession.sessionLabel = requestedLabel
        }
        syncAttendeeStoredFields(attendee, nowMs)
        logEventAudit(
          db,
          user,
          'event.checkin',
          evt.id,
          `${attendee.name} active in "${evt.title}" (${attendee.activeSession.sessionLabel})`,
        )
        return { attendee, evt }
      }
    }

    const { isLate, lateMinutes } = evaluatePunctuality(evt, now, body, isOrganizer)
    const sessionNumber = computeCompletedSessions(attendee).length + 1
    const sessionLabel = requestedLabel || buildDefaultSessionLabel(evt, sessionNumber, today)
    attendee.activeSession = {
      id: 'sess-' + crypto.randomBytes(4).toString('hex'),
      date: today,
      sessionLabel,
      checkInAt: nowIso,
      isLate,
      lateMinutes,
    }
    attendee.checkedInAt = nowIso
    attendee.checkedOutAt = null
    attendee.status = 'checked_in'
    attendee.isLate = isLate
    attendee.lateMinutes = lateMinutes
    syncAttendeeStoredFields(attendee, nowMs)

    logEventAudit(
      db,
      user,
      'event.checkin',
      evt.id,
      `${attendee.name} checked in to "${evt.title}" (${sessionLabel}${isLate ? `, late ${lateMinutes}m` : ''})`,
    )
    return { attendee, evt }
  }

  function performCheckOut(db, evt, attendee, user) {
    if (!attendee.activeSession) {
      return { error: 'Attendee is not currently checked in to this event.', status: 400 }
    }
    const closedSession = closeActiveSession(evt, attendee, new Date())
    logEventAudit(
      db,
      user,
      'event.checkout',
      evt.id,
      `${attendee.name} checked out of "${evt.title}" (${closedSession.sessionLabel}, ${closedSession.durationMinutes} min)`,
    )
    return { attendee, evt, session: closedSession }
  }

  // List all events (supports ?type=&durationType=&q=&code=&staffOnly=)
  app.get('/api/events', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const typeFilter = String(req.query.type || 'all').toLowerCase()
    const durationFilter = String(req.query.durationType || 'all').toLowerCase()
    const q = String(req.query.q || '').trim().toLowerCase()
    const code = String(req.query.code || '').trim().toUpperCase()
    const staffOnly = req.query.staffOnly === 'true' || req.query.managed === 'true'

    let list = events.map((e) => serializeEvent(e, req.user))
    const userRole = String(req.user?.role || '').trim().toLowerCase()
    const isAdminOrAuditor = EVENT_APPROVER_ROLES.has(userRole) || userRole === 'auditor'

    if (staffOnly) {
      list = list.filter((e) => e.myEventRole !== null)
    } else if (!isAdminOrAuditor) {
      if (userRole === 'internee') {
        list = list.filter((e) => e.approvalStatus === 'approved')
      } else {
        list = list.filter((e) => e.approvalStatus === 'approved' || e.myEventRole !== null)
      }
    }
    if (typeFilter && typeFilter !== 'all') {
      list = list.filter((e) => e.type === typeFilter)
    }
    if (durationFilter && durationFilter !== 'all') {
      list = list.filter((e) => e.durationType === durationFilter)
    }
    if (code) {
      list = list.filter((e) => e.code.toUpperCase() === code)
    }
    if (q) {
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.venue.toLowerCase().includes(q) ||
          e.code.toLowerCase().includes(q) ||
          e.durationLabel.toLowerCase().includes(q),
      )
    }

    res.json({ events: list })
  })

  // Fetch single event details (defers /api/events/stream to SSE handler)
  app.get('/api/events/:id', requireAuth, (req, res, next) => {
    if (req.params.id === 'stream') return next()
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })
    if (evt.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'This event is awaiting Admin permission to start.' })
    }
    res.json({ event: serializeEvent(evt, req.user) })
  })

  // Create a new isolated event with unique code, intervalConfig, customFields, and creator as event_admin
  app.post('/api/events', requireAuth, requireRole(...ORGANIZER_ROLES), async (req, res) => {
    const body = req.body || {}
    const title = String(body.title || '').trim()
    if (!title) return res.status(400).json({ error: 'Event title is required.' })

    const today = todayIsoDate()
    const type = VALID_TYPES.includes(body.type) ? body.type : 'conference'
    const requestedCode =
      body.code !== undefined && body.code !== null
        ? String(body.code).trim().toUpperCase().slice(0, 24)
        : ''

    const startDate = normalizeIsoDate(body.startDate || body.date, today)
    const startTime = normalizeTimeHHMM(body.startTime) || '09:00'
    const endTime = normalizeTimeHHMM(body.endTime) || '17:00'

    const candidateEnd = body.endDate ? normalizeIsoDate(body.endDate, startDate) : startDate
    const rawDuration = body.durationType || body.durationSpan
    const durationType = VALID_DURATION_TYPES.includes(rawDuration)
      ? rawDuration
      : inferDurationType({ type, startTime, endTime }, startDate, candidateEnd)

    let endDate =
      durationType === 'short' || durationType === 'single_day'
        ? startDate
        : body.endDate
          ? normalizeIsoDate(body.endDate, startDate)
          : defaultEndDate(durationType, startDate)
    if (endDate < startDate) endDate = startDate

    const expectedSessions =
      Number.isFinite(Number(body.expectedSessions)) && Number(body.expectedSessions) >= 1
        ? Math.round(Number(body.expectedSessions))
        : defaultExpectedSessions(durationType, startDate, endDate)

    const rawRequiredHours = body.requiredHours ?? body.targetHours
    const requiredHours =
      rawRequiredHours !== undefined && rawRequiredHours !== null && rawRequiredHours !== ''
        ? Math.max(0, Number(rawRequiredHours) || 0)
        : null

    let capacity = 100
    if (body.capacity !== undefined && body.capacity !== null && body.capacity !== '') {
      const capNum = Number(body.capacity)
      if (!Number.isFinite(capNum) || capNum < 1) {
        return res.status(400).json({ error: 'Capacity must be a positive number.' })
      }
      capacity = Math.round(capNum)
    }

    const intervalParsed = parseIntervalConfigInput(body.intervalConfig, {
      durationType,
      startDate,
      startTime,
      endTime,
    })
    if (intervalParsed.error) {
      return res.status(400).json({ error: intervalParsed.error })
    }

    const fieldsParsed = parseCustomFieldsInput(body.customFields)
    if (fieldsParsed.error) {
      return res.status(400).json({ error: fieldsParsed.error })
    }

    const tracks =
      Array.isArray(body.tracks) && body.tracks.length > 0
        ? body.tracks.map((t) => String(t).trim()).filter(Boolean)
        : ['Participant', 'VIP', 'Speaker', 'Staff']

    const nowIso = new Date().toISOString()
    const initialStaff = [
      {
        id: 'stf-' + crypto.randomBytes(4).toString('hex'),
        userId: req.user.id,
        name: req.user.name || req.user.email,
        email: String(req.user.email || '').trim().toLowerCase(),
        role: 'event_admin',
        assignedAt: nowIso,
      },
      ...normalizeStaffList(body.staff),
    ]
    const dedupedStaff = normalizeStaffList(initialStaff)

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const finalCode = requestedCode || makeUniqueJoinCode(title, events)

      const duplicate = events.find(
        (e) => String(e.code || '').trim().toUpperCase() === finalCode,
      )
      if (duplicate) {
        return {
          error: `An event with code ${finalCode} already exists`,
          status: 409,
        }
      }

      const creatorRole = String(req.user.role || '').trim().toLowerCase()
      const isApprover = EVENT_APPROVER_ROLES.has(creatorRole)
      const created = {
        id: 'evt-' + crypto.randomBytes(4).toString('hex'),
        schemaVersion: 2,
        code: finalCode,
        title,
        type,
        durationType,
        venue: String(body.venue || req.user.campus || 'Main Venue').trim(),
        date: startDate,
        startDate,
        endDate,
        startTime,
        endTime,
        expectedSessions,
        requiredHours,
        allowConcurrent: body.allowConcurrent !== false,
        capacity,
        allowWalkIns: body.allowWalkIns !== false,
        tracks,
        description: String(body.description || '').trim(),
        approvalStatus: isApprover ? 'approved' : 'pending_approval',
        approvedBy: isApprover
          ? {
              id: req.user.id,
              name: req.user.name,
              email: req.user.email,
              role: req.user.role,
            }
          : null,
        approvedAt: isApprover ? nowIso : null,
        rejectionReason: null,
        intervalConfig: intervalParsed.config,
        customFields: fieldsParsed.customFields,
        staff: dedupedStaff,
        createdBy: req.user.id,
        createdAt: nowIso,
        attendees: [],
      }
      events.unshift(created)
      logEventAudit(
        db,
        req.user,
        'event.created',
        created.id,
        `Created ${type} "${created.title}" (${created.code}, ${durationType}, ${created.approvalStatus})`,
      )
      if (!isApprover && typeof addNotification === 'function') {
        addNotification(db, {
          targetRoles: ['super_admin', 'programme_admin', 'campus_admin'],
          campusId: req.user.campusId || null,
          type: 'event_approval_requested',
          title: `Event awaiting approval: ${created.title}`,
          body: `${req.user.name || req.user.email} created "${created.title}" (${created.code}) and is awaiting Admin permission to start.`,
          message: `${req.user.name || req.user.email} requested Admin permission to start "${created.title}".`,
          to: `/events`,
          meta: { eventId: created.id, code: created.code },
        })
      }
      return { evt: created }
    })

    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
    res.status(201).json({ event: serializeEvent(outcome.evt, req.user) })
  })

  // Admin Event Start Permission Gate: approve a pending/rejected event
  app.post(
    '/api/events/:id/approve',
    requireAuth,
    requireRole('super_admin', 'programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const idOrCode = String(req.params.id || '')
      const outcome = await withDb((db) => {
        const events = ensureEvents(db)
        const evt = findEvent(events, idOrCode)
        if (!evt) return { error: 'Event not found.', status: 404 }

        const nowIso = new Date().toISOString()
        evt.approvalStatus = 'approved'
        evt.approvedBy = {
          id: req.user.id,
          name: req.user.name,
          email: req.user.email,
          role: req.user.role,
        }
        evt.approvedAt = nowIso
        evt.rejectionReason = null

        logEventAudit(
          db,
          req.user,
          'event.approved',
          evt.id,
          `Approved event "${evt.title}" (${evt.code}) to start`,
        )

        if (evt.createdBy && typeof addNotification === 'function') {
          addNotification(db, {
            userId: evt.createdBy,
            type: 'event_approved',
            title: `Event approved: ${evt.title}`,
            body: `${req.user.name || req.user.email} approved "${evt.title}" (${evt.code}). Registration and check-in are now enabled.`,
            message: `Your event "${evt.title}" (${evt.code}) has been approved to start.`,
            to: `/events`,
            meta: { eventId: evt.id, code: evt.code },
          })
        }

        return { evt }
      })

      if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
      broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
      res.json({ event: serializeEvent(outcome.evt, req.user) })
    },
  )

  // Admin Event Start Permission Gate: reject a pending/approved event
  app.post(
    '/api/events/:id/reject',
    requireAuth,
    requireRole('super_admin', 'programme_admin', 'admin', 'campus_admin'),
    async (req, res) => {
      const idOrCode = String(req.params.id || '')
      const reason = String(req.body?.reason || '').trim() || 'Rejected by Admin'
      const outcome = await withDb((db) => {
        const events = ensureEvents(db)
        const evt = findEvent(events, idOrCode)
        if (!evt) return { error: 'Event not found.', status: 404 }

        evt.approvalStatus = 'rejected'
        evt.approvedBy = null
        evt.approvedAt = null
        evt.rejectionReason = reason

        logEventAudit(
          db,
          req.user,
          'event.rejected',
          evt.id,
          `Rejected event "${evt.title}" (${evt.code}): ${reason}`,
        )

        if (evt.createdBy && typeof addNotification === 'function') {
          addNotification(db, {
            userId: evt.createdBy,
            type: 'event_rejected',
            title: `Event not approved: ${evt.title}`,
            body: `${req.user.name || req.user.email} rejected "${evt.title}" (${evt.code}). Reason: ${reason}`,
            message: `Your event "${evt.title}" (${evt.code}) was rejected: ${reason}`,
            to: `/events`,
            meta: { eventId: evt.id, code: evt.code, reason },
          })
        }

        return { evt }
      })

      if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
      broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
      res.json({ event: serializeEvent(outcome.evt, req.user) })
    },
  )

  // Update event settings, intervalConfig, and customFields (Event Admin or Programme Admin only)
  app.patch('/api/events/:id', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const eventRole = getEventRole(req.user, evt)
      if (!EVENT_ADMIN_ROLES.has(eventRole)) {
        return {
          error: 'Only a Programme Admin or Event Admin for this event can update event configuration.',
          status: 403,
        }
      }

      if (body.code !== undefined) {
        const nextCode = String(body.code || '').trim().toUpperCase().slice(0, 24)
        if (!nextCode) return { error: 'Event code cannot be empty.', status: 400 }
        const dup = events.find(
          (e) => e.id !== evt.id && String(e.code || '').trim().toUpperCase() === nextCode,
        )
        if (dup) {
          return { error: `An event with code ${nextCode} already exists`, status: 409 }
        }
        evt.code = nextCode
      }

      if (body.title !== undefined) {
        const title = String(body.title || '').trim()
        if (!title) return { error: 'Event title cannot be empty.', status: 400 }
        evt.title = title
      }

      if (body.venue !== undefined) {
        const venue = String(body.venue || '').trim()
        if (!venue) return { error: 'Venue cannot be empty.', status: 400 }
        evt.venue = venue
      }

      if (body.type !== undefined) {
        if (!VALID_TYPES.includes(body.type)) {
          return { error: `Invalid event type "${body.type}".`, status: 400 }
        }
        evt.type = body.type
      }

      const rawDuration = body.durationType ?? body.durationSpan
      if (rawDuration !== undefined) {
        if (!VALID_DURATION_TYPES.includes(rawDuration)) {
          return { error: `Invalid durationType "${rawDuration}".`, status: 400 }
        }
        evt.durationType = rawDuration
      }

      if (body.startDate !== undefined || body.date !== undefined) {
        const nextStart = normalizeIsoDate(body.startDate || body.date, null)
        if (!nextStart) return { error: 'Invalid startDate.', status: 400 }
        evt.startDate = nextStart
        evt.date = nextStart
      }

      if (body.endDate !== undefined) {
        const nextEnd = normalizeIsoDate(body.endDate, null)
        if (!nextEnd) return { error: 'Invalid endDate.', status: 400 }
        if (nextEnd < evt.startDate) {
          return { error: 'endDate cannot be earlier than startDate.', status: 400 }
        }
        evt.endDate = nextEnd
      } else if (evt.durationType === 'short' || evt.durationType === 'single_day') {
        evt.endDate = evt.startDate
      } else if (evt.endDate < evt.startDate) {
        evt.endDate = evt.startDate
      }

      if (body.startTime !== undefined) {
        const st = normalizeTimeHHMM(body.startTime)
        if (!st) return { error: 'startTime must be HH:MM.', status: 400 }
        evt.startTime = st
      }

      if (body.endTime !== undefined) {
        const et = normalizeTimeHHMM(body.endTime)
        if (!et) return { error: 'endTime must be HH:MM.', status: 400 }
        evt.endTime = et
      }

      if (body.capacity !== undefined) {
        const cap = Number(body.capacity)
        if (!Number.isFinite(cap) || cap < 1) {
          return { error: 'Capacity must be a positive number.', status: 400 }
        }
        evt.capacity = Math.round(cap)
      }

      if (body.allowWalkIns !== undefined) {
        evt.allowWalkIns = Boolean(body.allowWalkIns)
      }

      if (body.allowConcurrent !== undefined) {
        evt.allowConcurrent = Boolean(body.allowConcurrent)
      }

      if (body.expectedSessions !== undefined) {
        const sess = Number(body.expectedSessions)
        if (!Number.isFinite(sess) || sess < 1) {
          return { error: 'expectedSessions must be at least 1.', status: 400 }
        }
        evt.expectedSessions = Math.round(sess)
      }

      const rawRequiredHours = body.requiredHours !== undefined ? body.requiredHours : body.targetHours
      if (rawRequiredHours !== undefined) {
        if (rawRequiredHours === null || rawRequiredHours === '') {
          evt.requiredHours = null
        } else {
          const hrs = Number(rawRequiredHours)
          if (!Number.isFinite(hrs) || hrs < 0) {
            return { error: 'requiredHours must be a non-negative number or null.', status: 400 }
          }
          evt.requiredHours = hrs
        }
      }

      if (body.description !== undefined) {
        evt.description = String(body.description || '').trim()
      }

      if (body.tracks !== undefined) {
        if (!Array.isArray(body.tracks) || body.tracks.length === 0) {
          return { error: 'tracks must be a non-empty array.', status: 400 }
        }
        evt.tracks = body.tracks.map((t) => String(t).trim()).filter(Boolean)
      }

      if (body.intervalConfig !== undefined) {
        const parsed = parseIntervalConfigInput(body.intervalConfig, evt)
        if (parsed.error) return { error: parsed.error, status: 400 }
        evt.intervalConfig = parsed.config
      }

      if (body.customFields !== undefined) {
        const parsed = parseCustomFieldsInput(body.customFields)
        if (parsed.error) return { error: parsed.error, status: 400 }
        evt.customFields = parsed.customFields
      }

      normalizeEventRecord(evt)
      logEventAudit(db, req.user, 'event.updated', evt.id, `Updated configuration for "${evt.title}" (${evt.code})`)
      return { evt }
    })

    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
    res.json({ event: serializeEvent(outcome.evt, req.user) })
  })

  // List staff assigned to this specific event
  app.get('/api/events/:id/staff', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const eventRole = getEventRole(req.user, evt)
    if (!EVENT_READ_ROLES.has(eventRole)) {
      return res.status(403).json({ error: 'Access denied: you are not assigned to this event.' })
    }

    res.json({
      eventId: evt.id,
      eventCode: evt.code,
      myEventRole: eventRole,
      staff: normalizeStaffList(evt.staff),
    })
  })

  // Assign or update a staff member on this specific event (Programme Admin or Event Admin only)
  app.post('/api/events/:id/staff', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const eventRole = getEventRole(req.user, evt)
      if (!EVENT_ADMIN_ROLES.has(eventRole)) {
        return {
          error: 'Only a Programme Admin or Event Admin for this event can assign event staff.',
          status: 403,
        }
      }

      const role = String(body.role || '').trim()
      if (!VALID_EVENT_STAFF_ROLES.includes(role)) {
        return {
          error: `Invalid event staff role "${role}". Use: ${VALID_EVENT_STAFF_ROLES.join(', ')}.`,
          status: 400,
        }
      }

      const matchedUser = (db.users || []).find(
        (u) =>
          (body.userId && u.id === body.userId) ||
          (body.email && u.email && u.email.toLowerCase() === String(body.email).trim().toLowerCase()),
      )

      const email = String(body.email || matchedUser?.email || '').trim().toLowerCase()
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { error: 'A valid staff email address is required.', status: 400 }
      }

      const name = String(body.name || matchedUser?.name || email.split('@')[0]).trim()
      evt.staff = normalizeStaffList(evt.staff)

      const existing = evt.staff.find(
        (s) =>
          (matchedUser?.id && s.userId === matchedUser.id) ||
          (s.email && s.email.toLowerCase() === email),
      )

      if (existing) {
        existing.role = role
        existing.name = name || existing.name
        existing.userId = matchedUser?.id || body.userId || existing.userId || null
        existing.assignedAt = new Date().toISOString()
        logEventAudit(
          db,
          req.user,
          'event.staff_updated',
          evt.id,
          `Updated ${existing.email} to ${role} on "${evt.title}"`,
        )
        return { status: 200, staffMember: existing, evt }
      }

      const created = {
        id: 'stf-' + crypto.randomBytes(4).toString('hex'),
        userId: matchedUser?.id || body.userId || null,
        name,
        email,
        role,
        assignedAt: new Date().toISOString(),
      }
      evt.staff.push(created)
      logEventAudit(
        db,
        req.user,
        'event.staff_added',
        evt.id,
        `Assigned ${created.email} as ${role} on "${evt.title}"`,
      )
      return { status: 201, staffMember: created, evt }
    })

    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
    res.status(outcome.status).json({
      staffMember: outcome.staffMember,
      staff: outcome.evt.staff,
      event: serializeEvent(outcome.evt, req.user),
    })
  })

  // Remove a staff member from this specific event (Programme Admin or Event Admin only)
  app.delete('/api/events/:id/staff/:staffId', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const staffId = String(req.params.staffId || '')

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const eventRole = getEventRole(req.user, evt)
      if (!EVENT_ADMIN_ROLES.has(eventRole)) {
        return {
          error: 'Only a Programme Admin or Event Admin for this event can remove event staff.',
          status: 403,
        }
      }

      evt.staff = normalizeStaffList(evt.staff)
      const idx = evt.staff.findIndex((s) => s.id === staffId)
      if (idx === -1) return { error: 'Staff assignment not found on this event.', status: 404 }

      const [removed] = evt.staff.splice(idx, 1)
      logEventAudit(
        db,
        req.user,
        'event.staff_removed',
        evt.id,
        `Removed ${removed.email || removed.id} (${removed.role}) from "${evt.title}"`,
      )
      return { removed, evt }
    })

    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
    res.json({
      removedId: outcome.removed.id,
      staff: outcome.evt.staff,
      event: serializeEvent(outcome.evt, req.user),
    })
  })

  // Register / RSVP for an event (validates customResponses against event.customFields)
  app.post('/api/events/:id/register', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }
      if (evt.approvalStatus !== 'approved') {
        return { error: 'This event is awaiting Admin permission to start.', status: 403 }
      }

      evt.attendees = evt.attendees || []
      let reg = findAttendeeForUser(evt, req.user)

      if (!reg) {
        if (evt.attendees.length >= evt.capacity) {
          return { error: 'This event has reached full capacity.', status: 409 }
        }
        const validation = validateCustomResponses(evt.customFields, body.customResponses)
        if (validation.error) {
          return { error: validation.error, field: validation.field, status: 400 }
        }

        reg = createAttendeeRecord(evt, {
          userId: req.user.id,
          name: String(body.name || req.user.name || req.user.email),
          email: req.user.email,
          track: String(body.track || body.badgeType || body.role || evt.tracks?.[0] || 'Participant'),
          team: String(body.team || body.teamName || body.organization || '').trim(),
          customResponses: validation.cleaned,
        })
        evt.attendees.unshift(reg)
        logEventAudit(db, req.user, 'event.registered', evt.id, `Registered for "${evt.title}" as ${reg.track}`)
      } else if (body.customResponses !== undefined) {
        const validation = validateCustomResponses(evt.customFields, body.customResponses)
        if (validation.error) {
          return { error: validation.error, field: validation.field, status: 400 }
        }
        reg.customResponses = validation.cleaned
      }
      return { reg, evt }
    })

    if (result.error) {
      return res.status(result.status).json({
        error: result.error,
        ...(result.field ? { field: result.field } : {}),
      })
    }
    broadcastEvent?.('event.updated', { eventId: result.evt.id })
    res.json({ registration: serializeAttendee(result.reg), event: serializeEvent(result.evt, req.user) })
  })

  // List attendees for this specific event (strict per-event RBAC)
  app.get('/api/events/:id/attendees', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const eventRole = getEventRole(req.user, evt)
    if (!EVENT_READ_ROLES.has(eventRole)) {
      return res.status(403).json({
        error: 'Access denied: you do not have staff or auditor permissions for this event.',
      })
    }

    const nowMs = Date.now()
    res.json({
      event: serializeEvent(evt, req.user),
      attendees: (evt.attendees || []).map((a) => serializeAttendee(a, nowMs)),
    })
  })

  // Add single attendee OR bulk-import { attendees: [...] } strictly into THIS event
  app.post('/api/events/:id/attendees', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const eventRole = getEventRole(req.user, evt)
      if (!EVENT_DESK_ROLES.has(eventRole)) {
        return {
          error: 'Event admin, supervisor, or marshal permission for this event is required to add attendees.',
          status: 403,
        }
      }

      evt.attendees = evt.attendees || []

      if (body.attendees !== undefined) {
        if (!Array.isArray(body.attendees) || body.attendees.length === 0) {
          return { error: 'attendees must be a non-empty array.', status: 400 }
        }

        const existingEmails = new Set(
          evt.attendees.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean),
        )
        const batchEmails = new Set()
        const toAdd = []
        const skipped = []

        for (let i = 0; i < body.attendees.length; i++) {
          const item = body.attendees[i]
          if (!item || typeof item !== 'object') {
            return { error: `attendees[${i}] must be an object.`, status: 400 }
          }
          const email = String(item.email || '').trim().toLowerCase()
          const name = String(item.name || item.email || '').trim()
          if (!name) {
            return { error: `attendees[${i}] requires a name or email.`, status: 400 }
          }

          if (email && (existingEmails.has(email) || batchEmails.has(email))) {
            skipped.push({ index: i, email, reason: 'Already registered in this event' })
            continue
          }

          const validation = validateCustomResponses(evt.customFields, item.customResponses)
          if (validation.error) {
            return {
              error: `attendees[${i}]: ${validation.error}`,
              field: validation.field,
              status: 400,
            }
          }

          if (email) batchEmails.add(email)
          const matchedUser = email
            ? (db.users || []).find((u) => u.email && u.email.toLowerCase() === email)
            : null

          toAdd.push({
            record: createAttendeeRecord(evt, {
              userId: matchedUser?.id || null,
              name,
              email,
              track: item.track || item.badgeType || evt.tracks?.[0] || 'Participant',
              team: item.team || item.teamName || '',
              customResponses: validation.cleaned,
            }),
            checkInNow: Boolean(item.checkInNow),
            item,
          })
        }

        if (evt.attendees.length + toAdd.length > evt.capacity) {
          return {
            error: `Importing ${toAdd.length} attendee(s) exceeds event capacity (${evt.capacity}).`,
            status: 409,
          }
        }

        const imported = []
        for (const entry of toAdd) {
          evt.attendees.unshift(entry.record)
          if (entry.checkInNow) {
            performCheckIn(db, evt, entry.record, entry.item, req.user, true)
          }
          imported.push(entry.record)
        }

        logEventAudit(
          db,
          req.user,
          'event.attendees_imported',
          evt.id,
          `Imported ${imported.length} attendee(s) into "${evt.title}" (${skipped.length} skipped)`,
        )

        return {
          status: 201,
          bulk: true,
          imported,
          skipped,
          evt,
        }
      }

      // Single attendee add
      const email = String(body.email || '').trim().toLowerCase()
      const name = String(body.name || body.email || '').trim()
      if (!name) {
        return { error: 'Attendee name or email is required.', status: 400 }
      }

      if (email) {
        const duplicate = evt.attendees.find((a) => a.email && a.email.toLowerCase() === email)
        if (duplicate) {
          return {
            error: `Attendee with email "${email}" is already registered for this event.`,
            status: 409,
          }
        }
      }

      if (evt.attendees.length >= evt.capacity) {
        return { error: 'This event has reached full capacity.', status: 409 }
      }

      const validation = validateCustomResponses(evt.customFields, body.customResponses)
      if (validation.error) {
        return { error: validation.error, field: validation.field, status: 400 }
      }

      const matchedUser = email
        ? (db.users || []).find((u) => u.email && u.email.toLowerCase() === email)
        : null

      const created = createAttendeeRecord(evt, {
        userId: matchedUser?.id || null,
        name,
        email,
        track: body.track || body.badgeType || evt.tracks?.[0] || 'Participant',
        team: body.team || body.teamName || '',
        customResponses: validation.cleaned,
      })

      evt.attendees.unshift(created)
      if (body.checkInNow) {
        performCheckIn(db, evt, created, body, req.user, true)
      }

      logEventAudit(
        db,
        req.user,
        'event.attendee_added',
        evt.id,
        `Added ${created.name} directly to "${evt.title}"`,
      )

      return {
        status: 201,
        bulk: false,
        attendee: created,
        evt,
      }
    })

    if (outcome.error) {
      return res.status(outcome.status).json({
        error: outcome.error,
        ...(outcome.field ? { field: outcome.field } : {}),
      })
    }

    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })

    if (outcome.bulk) {
      const nowMs = Date.now()
      return res.status(201).json({
        imported: outcome.imported.map((a) => serializeAttendee(a, nowMs)),
        importedCount: outcome.imported.length,
        skipped: outcome.skipped,
        skippedCount: outcome.skipped.length,
        attendees: outcome.evt.attendees.map((a) => serializeAttendee(a, nowMs)),
        event: serializeEvent(outcome.evt, req.user),
      })
    }

    res.status(201).json({
      attendee: serializeAttendee(outcome.attendee),
      event: serializeEvent(outcome.evt, req.user),
    })
  })

  // Remove an attendee strictly from THIS event only
  app.delete('/api/events/:id/attendees/:attendeeId', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const attendeeId = String(req.params.attendeeId || '')

    const outcome = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const eventRole = getEventRole(req.user, evt)
      if (!EVENT_DESK_ROLES.has(eventRole)) {
        return {
          error: 'Event admin, supervisor, or marshal permission for this event is required to remove attendees.',
          status: 403,
        }
      }

      evt.attendees = evt.attendees || []
      const idx = evt.attendees.findIndex((a) => a.id === attendeeId)
      if (idx === -1) return { error: 'Attendee not found in this event.', status: 404 }

      const [removed] = evt.attendees.splice(idx, 1)
      logEventAudit(
        db,
        req.user,
        'event.attendee_removed',
        evt.id,
        `Removed attendee ${removed.name} (${removed.id}) from "${evt.title}"`,
      )
      return { removed, evt }
    })

    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error })
    broadcastEvent?.('event.updated', { eventId: outcome.evt.id })
    res.json({
      removedId: outcome.removed.id,
      event: serializeEvent(outcome.evt, req.user),
    })
  })

  // Check in (or check out via action: 'checkout') per event & session independently
  app.post('/api/events/:id/checkin', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const action = String(body.action || 'checkin').trim().toLowerCase()
    if (action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'Invalid action. Use "checkin" or "checkout".' })
    }

    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }
      if (evt.approvalStatus !== 'approved') {
        return { error: 'This event is awaiting Admin permission to start.', status: 403 }
      }

      const eventRole = getEventRole(req.user, evt)
      if (eventRole === 'event_auditor') {
        return { error: 'Auditor role is read-only for this event.', status: 403 }
      }
      const isOrganizer = EVENT_DESK_ROLES.has(eventRole)

      const rawKioskToken = body.kioskToken || body.qrToken
      if (rawKioskToken) {
        const verified = verifyEventKioskToken(evt, rawKioskToken)
        if (!verified.valid) {
          return { error: verified.error || 'Invalid or expired event kiosk token.', status: 403 }
        }
      }

      const isCheckout = action === 'checkout'
      const resolved = resolveTargetAttendee(evt, req.user, body, isOrganizer, {
        allowCreateWalkIn: !isCheckout,
      })
      if (resolved.error) return resolved

      if (isCheckout || (body.toggle && resolved.attendee.activeSession && isOrganizer)) {
        return performCheckOut(db, evt, resolved.attendee, req.user)
      }
      return performCheckIn(db, evt, resolved.attendee, body, req.user, isOrganizer)
    })

    if (result.error) return res.status(result.status).json({ error: result.error })
    broadcastEvent?.('event.updated', { eventId: result.evt.id, attendeeId: result.attendee.id })
    const payload = {
      attendee: serializeAttendee(result.attendee),
      event: serializeEvent(result.evt, req.user),
    }
    if (result.session) payload.session = result.session
    res.json(payload)
  })

  // Check out attendee from this specific event (closes activeSession & tallies durationMinutes)
  app.post('/api/events/:id/checkout', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}

    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }
      if (evt.approvalStatus !== 'approved') {
        return { error: 'This event is awaiting Admin permission to start.', status: 403 }
      }

      const eventRole = getEventRole(req.user, evt)
      if (eventRole === 'event_auditor') {
        return { error: 'Auditor role is read-only for this event.', status: 403 }
      }
      const isOrganizer = EVENT_DESK_ROLES.has(eventRole)

      const resolved = resolveTargetAttendee(evt, req.user, body, isOrganizer, {
        allowCreateWalkIn: false,
      })
      if (resolved.error) return resolved

      return performCheckOut(db, evt, resolved.attendee, req.user)
    })

    if (result.error) return res.status(result.status).json({ error: result.error })
    broadcastEvent?.('event.updated', { eventId: result.evt.id, attendeeId: result.attendee.id })
    res.json({
      attendee: serializeAttendee(result.attendee),
      session: result.session,
      event: serializeEvent(result.evt, req.user),
    })
  })

  // Smart Event QR Join-or-CheckIn (supports both existing attendees and one-step join + check-in)
  app.post('/api/events/:id/smart-scan', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const action =
      body.action !== undefined && body.action !== null && String(body.action).trim() !== ''
        ? String(body.action).trim().toLowerCase()
        : 'checkin'
    if (action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'Invalid action. Use "checkin" or "checkout".' })
    }

    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }
      if (evt.approvalStatus !== 'approved') {
        return {
          error:
            evt.approvalStatus === 'rejected'
              ? 'This event has been rejected by Admin.'
              : 'This event is awaiting Admin permission to start.',
          status: 403,
        }
      }

      const rawQrToken = body.qrToken !== undefined ? body.qrToken : body.kioskToken
      const hasQrToken =
        rawQrToken !== undefined &&
        rawQrToken !== null &&
        (typeof rawQrToken !== 'string' || rawQrToken.trim() !== '')
      if (hasQrToken) {
        const verified = verifyEventKioskToken(evt, rawQrToken)
        if (!verified.valid) {
          return { error: verified.error || 'Invalid or expired event kiosk token.', status: 400 }
        }
      }

      evt.attendees = Array.isArray(evt.attendees) ? evt.attendees : []
      const existingAttendee = findAttendeeForUser(evt, req.user)
      const isOrganizer = EVENT_DESK_ROLES.has(getEventRole(req.user, evt))

      // Case A: Already registered in this event
      if (existingAttendee) {
        if (action === 'checkout') {
          const out = performCheckOut(db, evt, existingAttendee, req.user)
          if (out.error) return out
          return {
            httpStatus: 200,
            status: 'checked_out',
            alreadyRegistered: true,
            message: 'Checked out successfully.',
            attendee: out.attendee,
            session: out.session,
            evt: out.evt,
            mutated: true,
          }
        }

        const today = todayIsoDate()
        const activeDate =
          existingAttendee.activeSession?.date ||
          (existingAttendee.activeSession?.checkInAt
            ? String(existingAttendee.activeSession.checkInAt).slice(0, 10)
            : null)
        if (existingAttendee.activeSession && activeDate === today) {
          return {
            httpStatus: 200,
            status: 'already_checked_in',
            alreadyRegistered: true,
            message: 'Already checked in for today.',
            attendee: existingAttendee,
            evt,
            mutated: false,
          }
        }

        const checkedIn = performCheckIn(db, evt, existingAttendee, body, req.user, isOrganizer)
        return {
          httpStatus: 200,
          status: 'checked_in',
          alreadyRegistered: true,
          message: 'Welcome back — marked Present!',
          attendee: checkedIn.attendee,
          evt: checkedIn.evt,
          mutated: true,
        }
      }

      // Case B: New participant (not registered yet)
      if (action === 'checkout') {
        return { error: 'You are not registered or checked in to this event.', status: 404 }
      }
      if (evt.capacity && evt.attendees.length >= evt.capacity) {
        return { error: 'This event has reached full capacity.', status: 409 }
      }
      if (
        body.customResponses !== undefined &&
        body.customResponses !== null &&
        (typeof body.customResponses !== 'object' || Array.isArray(body.customResponses))
      ) {
        return { error: 'customResponses must be an object mapping field keys to values.', status: 400 }
      }

      const customFields = normalizeCustomFields(evt.customFields)
      const rawResponses =
        body.customResponses && typeof body.customResponses === 'object' ? body.customResponses : {}
      const missingFields = customFields.filter((field) => {
        if (!field.required) return false
        const val = rawResponses[field.key]
        return val === undefined || val === null || (typeof val === 'string' && val.trim() === '')
      })

      if (missingFields.length > 0) {
        return {
          httpStatus: 200,
          status: 'needs_registration',
          alreadyRegistered: false,
          missingFields,
          evt,
          mutated: false,
        }
      }

      const validation = validateCustomResponses(customFields, rawResponses)
      if (validation.error) {
        return { error: validation.error, field: validation.field, status: 400 }
      }

      const newAttendee = createAttendeeRecord(evt, {
        userId: req.user.id,
        name: String(body.name || '').trim() || req.user.name || req.user.email,
        email: req.user.email,
        track:
          String(body.track || body.badgeType || body.role || '').trim() ||
          evt.tracks?.[0] ||
          'Participant',
        team: String(
          body.team ||
            body.teamName ||
            body.organization ||
            validation.cleaned.teamName ||
            validation.cleaned.organization ||
            '',
        ).trim(),
        customResponses: validation.cleaned,
      })
      evt.attendees.unshift(newAttendee)
      logEventAudit(
        db,
        req.user,
        'event.registered',
        evt.id,
        `Joined "${evt.title}" as ${newAttendee.track} via Smart QR`,
      )
      const checkedIn = performCheckIn(db, evt, newAttendee, body, req.user, isOrganizer)
      return {
        httpStatus: 201,
        status: 'joined_and_checked_in',
        alreadyRegistered: false,
        message: 'Joined & marked Present!',
        attendee: checkedIn.attendee,
        evt: checkedIn.evt,
        mutated: true,
      }
    })

    if (result.error) {
      return res.status(result.status).json({
        error: result.error,
        ...(result.field ? { field: result.field } : {}),
      })
    }

    if (result.mutated) {
      broadcastEvent?.('event.updated', {
        eventId: result.evt.id,
        ...(result.attendee ? { attendeeId: result.attendee.id } : {}),
      })
    }

    const responseBody = {
      status: result.status,
      alreadyRegistered: result.alreadyRegistered,
      event: serializeEvent(result.evt, req.user),
    }
    if (result.message) responseBody.message = result.message
    if (result.attendee) responseBody.attendee = serializeAttendee(result.attendee)
    if (result.session) responseBody.session = result.session
    if (result.missingFields) responseBody.missingFields = result.missingFields

    res.status(result.httpStatus).json(responseBody)
  })

  // Dedicated per-event rotating kiosk QR token (uses this event's intervalConfig.qrRotationSeconds)
  app.get('/api/events/:id/kiosk/token', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })
    if (evt.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'This event is awaiting Admin permission to start.' })
    }

    const isKioskTerminal = String(req.user.role || '').toLowerCase() === 'kiosk'
    const eventRole = getEventRole(req.user, evt)
    if (!isKioskTerminal && !EVENT_READ_ROLES.has(eventRole)) {
      return res.status(403).json({
        error: 'Access denied: event staff or kiosk permission is required for this event.',
      })
    }

    const host = req.get('host') || 'attendance.ias.example'
    const tokenPayload = generateEventKioskToken(evt, { host })
    res.json(tokenPayload)
  })

  // Export event attendance CSV (dynamically includes columns for every customField on THIS event)
  app.get('/api/events/:id/export', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })
    if (evt.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'This event is awaiting Admin permission to start.' })
    }

    const eventRole = getEventRole(req.user, evt)
    if (!EVENT_READ_ROLES.has(eventRole)) {
      return res.status(403).json({
        error: 'Access denied: you do not have staff or auditor permissions to export this event.',
      })
    }

    const nowMs = Date.now()
    const baseColumns = [
      'event_code',
      'event_title',
      'event_type',
      'duration_type',
      'venue',
      'date',
      'start_date',
      'end_date',
      'pass_code',
      'attendee_name',
      'email',
      'track_badge',
      'team_org',
      'status',
      'punctuality',
      'late_minutes',
      'sessions_attended',
      'total_hours_spent',
      'last_check_in',
      'last_check_out',
      'checked_in_at',
    ]

    const customFields = normalizeCustomFields(evt.customFields)
    const columns = [
      ...baseColumns.map((col) => ({ key: col, header: col })),
      ...customFields.map((field) => ({
        key: `cf_${field.key}`,
        header: field.label || field.key,
      })),
    ]

    const rows = (evt.attendees || []).map((rawAtt) => {
      const a = serializeAttendee(rawAtt, nowMs)
      const lastCompleted = a.sessions[a.sessions.length - 1] || null
      const lastCheckIn = a.activeSession?.checkInAt || lastCompleted?.checkInAt || a.checkedInAt || ''
      const lastCheckOut = lastCompleted?.checkOutAt || a.checkedOutAt || ''

      const row = {
        event_code: evt.code,
        event_title: evt.title,
        event_type: evt.type,
        duration_type: evt.durationType || 'single_day',
        venue: evt.venue,
        date: evt.startDate || evt.date,
        start_date: evt.startDate || evt.date,
        end_date: evt.endDate || evt.startDate || evt.date,
        pass_code: a.passCode,
        attendee_name: a.name,
        email: a.email,
        track_badge: a.track,
        team_org: a.team || '',
        status: a.status,
        punctuality: a.punctuality,
        late_minutes: a.lateMinutes,
        sessions_attended: a.sessionsAttended,
        total_hours_spent: (a.totalMinutesSpent / 60).toFixed(2),
        last_check_in: lastCheckIn,
        last_check_out: lastCheckOut,
        checked_in_at: a.checkedInAt || '',
      }

      for (const field of customFields) {
        const val = a.customResponses?.[field.key]
        row[`cf_${field.key}`] = val !== undefined && val !== null ? String(val) : ''
      }

      return row
    })

    const watermark = `# Exported by ${req.user.name || req.user.email} (${req.user.email}) at ${new Date().toISOString()}\n`
    const csv = watermark + stringify(rows, { header: true, columns })

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${evt.code.toLowerCase()}-attendance.csv"`)
    res.send(csv)
  })

  // Event / Hackathon / Programme Certificate of Attendance PDF
  app.get('/api/events/:id/certificate.pdf', requireAuth, async (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })
    if (evt.approvalStatus !== 'approved') {
      return res.status(403).json({ error: 'This event is awaiting Admin permission to start.' })
    }

    const rawAttendee = findAttendeeForUser(evt, req.user)
    const attendee = rawAttendee ? serializeAttendee(rawAttendee) : null
    if (
      !attendee ||
      (attendee.status !== 'checked_in' &&
        attendee.status !== 'completed' &&
        attendee.sessionsAttended === 0)
    ) {
      return res.status(403).json({ error: 'Check in to this event first to download your certificate.' })
    }

    const pdfBuf = await generateEventCertificatePdf({ event: evt, attendee })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${evt.code.toLowerCase()}-certificate.pdf"`)
    res.send(pdfBuf)
  })
}
