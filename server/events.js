import crypto from 'node:crypto'
import PDFDocument from 'pdfkit'
import { stringify } from 'csv-stringify/sync'

const VALID_TYPES = ['hackathon', 'conference', 'workplace', 'occasion', 'workshop']
const VALID_DURATION_TYPES = ['short', 'single_day', 'multi_day', 'multi_week', 'multi_month']
const ORGANIZER_ROLES = new Set(['supervisor', 'campus_admin', 'programme_admin', 'admin'])

const DURATION_TYPE_LABELS = {
  short: 'Short session',
  single_day: 'Single day',
  multi_day: 'Multi-day',
  multi_week: 'Multi-week',
  multi_month: 'Multi-month',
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

function makePassCode(eventCode) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase()
  return `${String(eventCode || 'EVT').slice(0, 4)}-${rand}`
}

function signPassPayload(eventId, passCode) {
  const secret = process.env.KIOSK_SECRET || 'ias-dev-kiosk-secret-change-in-production'
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`evt|${eventId}|${passCode}`)
    .digest('base64url')
    .slice(0, 16)
  return `evt.${eventId}.${passCode}.${sig}`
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

function inferDurationType(rawEvt, startDate, endDate) {
  if (VALID_DURATION_TYPES.includes(rawEvt.durationType)) {
    return rawEvt.durationType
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
  att.totalMinutesSpent = completedMinutes + liveMinutes
  att.sessionsAttended = completed.length + (att.activeSession ? 1 : 0)
  att.status = computeAttendeeStatus(att, completed)
  att.checkedInAt = att.activeSession?.checkInAt || lastCompleted?.checkInAt || att.checkedInAt || null
  att.checkedOutAt = att.activeSession ? null : (lastCompleted?.checkOutAt || att.checkedOutAt || null)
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
      }
    : null
  const liveMinutes = computeLiveElapsedMinutes(activeSession, nowMs)
  const lastCompleted = completed[completed.length - 1] || null

  return {
    id: att.id,
    userId: att.userId ?? null,
    name: att.name,
    email: att.email || '',
    track: att.track || 'Participant',
    team: att.team || '',
    passCode: att.passCode,
    passPayload: att.passPayload,
    status: computeAttendeeStatus(att, completed),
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
  if (att.activeSession === undefined) {
    if (att.status === 'checked_in' && att.checkedInAt) {
      att.activeSession = {
        id: 'sess-' + crypto.randomBytes(4).toString('hex'),
        date: String(att.checkedInAt).slice(0, 10) || today,
        sessionLabel: buildDefaultSessionLabel(evt, 1, String(att.checkedInAt).slice(0, 10) || today),
        checkInAt: att.checkedInAt,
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

  // Upgrade legacy pre-multi-duration HACK26 seed if it has no durationType/startDate yet
  if (!evt.durationType && !evt.startDate && (evt.id === 'evt-hack26' || evt.code === 'HACK26')) {
    evt.durationType = 'multi_day'
    evt.startDate = addDaysIso(today, -1)
    evt.endDate = addDaysIso(today, 1)
    evt.date = evt.startDate
    evt.startTime = '09:00'
    evt.endTime = '21:00'
    evt.expectedSessions = 3
    evt.requiredHours = evt.requiredHours ?? 24
    evt.allowConcurrent = true
    changed = true
  }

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
  if (!Array.isArray(evt.attendees)) {
    evt.attendees = []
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
  }
  return syncAttendeeStoredFields(att)
}

export function buildSeedEvents() {
  const now = Date.now()
  const today = new Date(now).toISOString().slice(0, 10)
  const minsAgo = (m) => new Date(now - m * 60000).toISOString()
  const hoursAgo = (h) => new Date(now - h * 3600000).toISOString()
  const dayIso = (offset) => addDaysIso(today, offset)

  const hackStart = dayIso(-1)
  const hackEnd = dayIso(1)
  const bootStart = dayIso(-14)
  const bootEnd = dayIso(27)
  const fellowStart = dayIso(-30)
  const fellowEnd = dayIso(89)

  return [
    {
      id: 'evt-short26',
      code: 'SHORT26',
      title: 'AI Prompt Engineering Clinic',
      type: 'workshop',
      durationType: 'short',
      venue: 'Lagos Main · Studio Lab B',
      date: today,
      startDate: today,
      endDate: today,
      startTime: '10:00',
      endTime: '12:00',
      expectedSessions: 1,
      requiredHours: 2,
      allowConcurrent: true,
      capacity: 60,
      allowWalkIns: true,
      tracks: ['Participant', 'Mentor', 'Facilitator', 'Guest'],
      description: 'Focused 2-hour hands-on prompt design, structured output, and evaluation clinic.',
      createdAt: hoursAgo(24),
      attendees: [
        buildSeedAttendee({
          id: 'reg-short-1',
          userId: 'u-adaeze',
          name: 'Adaeze Okafor',
          email: 'adaeze@example.com',
          track: 'Participant',
          team: 'AI Studio',
          eventId: 'evt-short26',
          passCode: 'SHOR-11AA22',
          registeredAt: hoursAgo(18),
          activeSession: {
            id: 'sess-short-1',
            date: today,
            sessionLabel: 'Prompt Clinic · Lab',
            checkInAt: minsAgo(45),
          },
        }),
        buildSeedAttendee({
          id: 'reg-short-2',
          userId: 'u-p2',
          name: 'Zainab Yusuf',
          email: 'zainab.yusuf@example.com',
          track: 'Participant',
          team: 'Frontend Guild',
          eventId: 'evt-short26',
          passCode: 'SHOR-33BB44',
          registeredAt: hoursAgo(12),
        }),
      ],
    },
    {
      id: 'evt-allhands',
      code: 'TOWN26',
      title: 'Q4 Engineering All-Hands & Townhall',
      type: 'workplace',
      durationType: 'single_day',
      venue: 'Lagos Main · Floor 3 Commons',
      date: today,
      startDate: today,
      endDate: today,
      startTime: '14:00',
      endTime: '16:00',
      expectedSessions: 1,
      requiredHours: 2,
      allowConcurrent: true,
      capacity: 80,
      allowWalkIns: true,
      tracks: ['Staff', 'Contractor', 'Intern', 'Leadership'],
      description: 'Company-wide quarterly review, roadmap demos, and team recognition.',
      createdAt: hoursAgo(48),
      attendees: [
        buildSeedAttendee({
          id: 'reg-6',
          userId: 'u-supervisor',
          name: 'Chukwuma Nwankwo',
          email: 'supervisor@ias.edu',
          track: 'Leadership',
          team: 'Engineering',
          eventId: 'evt-allhands',
          passCode: 'TOWN-5566EE',
          registeredAt: hoursAgo(6),
          activeSession: {
            id: 'sess-town-1',
            date: today,
            sessionLabel: 'Q4 Townhall',
            checkInAt: minsAgo(20),
          },
        }),
        buildSeedAttendee({
          id: 'reg-town-2',
          userId: 'u-p3',
          name: 'Emeka Nwosu',
          email: 'emeka.nwosu@example.com',
          track: 'Intern',
          team: 'Backend Core',
          eventId: 'evt-allhands',
          passCode: 'TOWN-7788FF',
          registeredAt: hoursAgo(4),
        }),
      ],
    },
    {
      id: 'evt-hack26',
      code: 'HACK26',
      title: 'Lagos AI & Cloud Hackathon 2026',
      type: 'hackathon',
      durationType: 'multi_day',
      venue: 'Lagos Main · Innovation Hall',
      date: hackStart,
      startDate: hackStart,
      endDate: hackEnd,
      startTime: '09:00',
      endTime: '21:00',
      expectedSessions: 3,
      requiredHours: 24,
      allowConcurrent: true,
      capacity: 120,
      allowWalkIns: true,
      tracks: ['Hacker', 'Mentor', 'Judge', 'Volunteer'],
      description: '3-day build sprint spanning opening kickoff, mentor rounds, and live demo day.',
      createdAt: hoursAgo(72),
      attendees: [
        buildSeedAttendee({
          id: 'reg-1',
          userId: 'u-adaeze',
          name: 'Adaeze Okafor',
          email: 'adaeze@example.com',
          track: 'Hacker',
          team: 'Team Pulse',
          eventId: 'evt-hack26',
          passCode: 'HACK-A1B2C3',
          registeredAt: hoursAgo(48),
          sessions: [
            {
              id: 'sess-hack-d1-1',
              date: hackStart,
              sessionLabel: 'Day 1 · Kickoff & Architecture',
              checkInAt: `${hackStart}T09:15:00.000Z`,
              checkOutAt: `${hackStart}T17:45:00.000Z`,
              durationMinutes: 510,
            },
          ],
          activeSession: {
            id: 'sess-hack-d2-1',
            date: today,
            sessionLabel: 'Day 2 · Build Sprint',
            checkInAt: minsAgo(60),
          },
        }),
        buildSeedAttendee({
          id: 'reg-2',
          userId: 'u-p1',
          name: 'Tunde Bakare',
          email: 'tunde.bakare@example.com',
          track: 'Hacker',
          team: 'Team Pulse',
          eventId: 'evt-hack26',
          passCode: 'HACK-D4E5F6',
          registeredAt: hoursAgo(48),
          sessions: [
            {
              id: 'sess-hack-d1-2',
              date: hackStart,
              sessionLabel: 'Day 1 · Kickoff & Architecture',
              checkInAt: `${hackStart}T09:30:00.000Z`,
              checkOutAt: `${hackStart}T16:30:00.000Z`,
              durationMinutes: 420,
            },
          ],
          activeSession: {
            id: 'sess-hack-d2-2',
            date: today,
            sessionLabel: 'Day 2 · Build Sprint',
            checkInAt: minsAgo(40),
          },
        }),
        buildSeedAttendee({
          id: 'reg-3',
          userId: null,
          name: 'Ngozi Adeyemi',
          email: 'ngozi.mentor@tech.io',
          track: 'Mentor',
          team: 'Cloud Guild',
          eventId: 'evt-hack26',
          passCode: 'HACK-9876AA',
          registeredAt: hoursAgo(30),
        }),
      ],
    },
    {
      id: 'evt-boot26',
      code: 'BOOT26',
      title: '6-Week Product Engineering Bootcamp',
      type: 'workshop',
      durationType: 'multi_week',
      venue: 'Abuja Annex · Cohort Lab 2',
      date: bootStart,
      startDate: bootStart,
      endDate: bootEnd,
      startTime: '10:00',
      endTime: '14:00',
      expectedSessions: 18,
      requiredHours: 72,
      allowConcurrent: true,
      capacity: 60,
      allowWalkIns: true,
      tracks: ['Learner', 'Mentor', 'Instructor', 'TA'],
      description: '6-week intensive cohort covering full-stack architecture, testing, and production deployment.',
      createdAt: hoursAgo(336),
      attendees: [
        buildSeedAttendee({
          id: 'reg-boot-1',
          userId: 'u-adaeze',
          name: 'Adaeze Okafor',
          email: 'adaeze@example.com',
          track: 'Mentor',
          team: 'Cohort Alpha',
          eventId: 'evt-boot26',
          passCode: 'BOOT-22CC33',
          registeredAt: hoursAgo(320),
          sessions: [
            {
              id: 'sess-boot-w1',
              date: dayIso(-10),
              sessionLabel: 'Week 1 · System Design',
              checkInAt: `${dayIso(-10)}T10:00:00.000Z`,
              checkOutAt: `${dayIso(-10)}T14:00:00.000Z`,
              durationMinutes: 240,
            },
            {
              id: 'sess-boot-w2',
              date: dayIso(-3),
              sessionLabel: 'Week 2 · API Labs',
              checkInAt: `${dayIso(-3)}T10:05:00.000Z`,
              checkOutAt: `${dayIso(-3)}T14:05:00.000Z`,
              durationMinutes: 240,
            },
          ],
          activeSession: {
            id: 'sess-boot-w3',
            date: today,
            sessionLabel: 'Week 3 · Lab',
            checkInAt: minsAgo(35),
          },
        }),
        buildSeedAttendee({
          id: 'reg-boot-2',
          userId: 'u-p1',
          name: 'Tunde Bakare',
          email: 'tunde.bakare@example.com',
          track: 'Learner',
          team: 'Cohort Alpha',
          eventId: 'evt-boot26',
          passCode: 'BOOT-44DD55',
          registeredAt: hoursAgo(320),
          sessions: [
            {
              id: 'sess-boot-p1-1',
              date: dayIso(-12),
              sessionLabel: 'Week 1 · Foundations',
              checkInAt: `${dayIso(-12)}T10:00:00.000Z`,
              checkOutAt: `${dayIso(-12)}T13:30:00.000Z`,
              durationMinutes: 210,
            },
            {
              id: 'sess-boot-p1-2',
              date: dayIso(-7),
              sessionLabel: 'Week 2 · Data Models',
              checkInAt: `${dayIso(-7)}T10:00:00.000Z`,
              checkOutAt: `${dayIso(-7)}T14:00:00.000Z`,
              durationMinutes: 240,
            },
            {
              id: 'sess-boot-p1-3',
              date: dayIso(-2),
              sessionLabel: 'Week 3 · Lab Prep',
              checkInAt: `${dayIso(-2)}T10:00:00.000Z`,
              checkOutAt: `${dayIso(-2)}T13:00:00.000Z`,
              durationMinutes: 180,
            },
          ],
          activeSession: null,
        }),
        buildSeedAttendee({
          id: 'reg-boot-3',
          userId: 'u-p4',
          name: 'Fatima Bello',
          email: 'fatima.bello@example.com',
          track: 'Learner',
          team: 'Cohort Beta',
          eventId: 'evt-boot26',
          passCode: 'BOOT-66EE77',
          registeredAt: hoursAgo(240),
        }),
      ],
    },
    {
      id: 'evt-fellow26',
      code: 'FELLOW26',
      title: '4-Month Leadership & Innovation Fellowship',
      type: 'occasion',
      durationType: 'multi_month',
      venue: 'Hybrid · Lagos Main & Remote',
      date: fellowStart,
      startDate: fellowStart,
      endDate: fellowEnd,
      startTime: '09:00',
      endTime: '13:00',
      expectedSessions: 32,
      requiredHours: 160,
      allowConcurrent: true,
      capacity: 100,
      allowWalkIns: true,
      tracks: ['Fellow', 'Executive', 'Mentor', 'Advisor'],
      description: '4-month multi-cohort executive leadership, venture incubation, and mentorship fellowship.',
      createdAt: hoursAgo(720),
      attendees: [
        buildSeedAttendee({
          id: 'reg-fellow-1',
          userId: 'u-supervisor',
          name: 'Chukwuma Nwankwo',
          email: 'supervisor@ias.edu',
          track: 'Advisor',
          team: 'Executive Track',
          eventId: 'evt-fellow26',
          passCode: 'FELL-88AA99',
          registeredAt: hoursAgo(700),
          sessions: [
            {
              id: 'sess-fell-1',
              date: dayIso(-21),
              sessionLabel: 'Month 1 · Opening Convocation',
              checkInAt: `${dayIso(-21)}T09:00:00.000Z`,
              checkOutAt: `${dayIso(-21)}T13:00:00.000Z`,
              durationMinutes: 240,
            },
            {
              id: 'sess-fell-2',
              date: dayIso(-7),
              sessionLabel: 'Month 1 · Governance Seminar',
              checkInAt: `${dayIso(-7)}T09:00:00.000Z`,
              checkOutAt: `${dayIso(-7)}T13:00:00.000Z`,
              durationMinutes: 240,
            },
          ],
          activeSession: {
            id: 'sess-fell-3',
            date: today,
            sessionLabel: 'Month 2 · Executive Roundtable',
            checkInAt: minsAgo(25),
          },
        }),
        buildSeedAttendee({
          id: 'reg-fellow-2',
          userId: 'u-p1',
          name: 'Tunde Bakare',
          email: 'tunde.bakare@example.com',
          track: 'Fellow',
          team: 'Venture Pod 1',
          eventId: 'evt-fellow26',
          passCode: 'FELL-10BB20',
          registeredAt: hoursAgo(680),
          sessions: [
            {
              id: 'sess-fell-p1-1',
              date: dayIso(-20),
              sessionLabel: 'Month 1 · Orientation',
              checkInAt: `${dayIso(-20)}T09:15:00.000Z`,
              checkOutAt: `${dayIso(-20)}T12:15:00.000Z`,
              durationMinutes: 180,
            },
            {
              id: 'sess-fell-p1-2',
              date: dayIso(-10),
              sessionLabel: 'Month 1 · Strategy Lab',
              checkInAt: `${dayIso(-10)}T09:00:00.000Z`,
              checkOutAt: `${dayIso(-10)}T12:00:00.000Z`,
              durationMinutes: 180,
            },
          ],
          activeSession: {
            id: 'sess-fell-p1-3',
            date: today,
            sessionLabel: 'Month 2 · Leadership Lab',
            checkInAt: minsAgo(15),
          },
        }),
        buildSeedAttendee({
          id: 'reg-fellow-3',
          userId: 'u-p5',
          name: 'Chidi Obi',
          email: 'chidi.obi@example.com',
          track: 'Fellow',
          team: 'Venture Pod 2',
          eventId: 'evt-fellow26',
          passCode: 'FELL-30CC40',
          registeredAt: hoursAgo(600),
        }),
      ],
    },
  ]
}

export function ensureEvents(db) {
  const today = todayIsoDate()
  if (!Array.isArray(db.events) || db.events.length === 0) {
    db.events = buildSeedEvents()
    return db.events
  }

  let needsSeedAugment = db.events.length < 5
  for (const evt of db.events) {
    const hadMissingFields = !evt.startDate || !evt.durationType
    if (hadMissingFields) needsSeedAugment = true
    normalizeEventRecord(evt, today)
  }

  if (needsSeedAugment) {
    const existingIds = new Set(db.events.map((e) => e.id))
    const existingCodes = new Set(db.events.map((e) => String(e.code || '').toUpperCase()))
    for (const seedEvt of buildSeedEvents()) {
      if (!existingIds.has(seedEvt.id) && !existingCodes.has(String(seedEvt.code || '').toUpperCase())) {
        db.events.push(seedEvt)
        existingIds.add(seedEvt.id)
        existingCodes.add(String(seedEvt.code || '').toUpperCase())
      }
    }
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

  return {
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
    registeredCount: attendees.length,
    checkedInCount,
    activeNowCount,
    myRegistration,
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

    doc.fillColor('#0B3B45').font('Helvetica-Bold').fontSize(12).text('UNIVERSAL ATTENDANCE & EVENTS SYSTEM', 0, 66, { align: 'center' })
    doc.fillColor('#0B1F26').font('Helvetica-Bold').fontSize(30).text('Certificate of Attendance', 0, 96, { align: 'center' })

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
      `Issued ${todayIsoDate()} • Verified by IAS Universal Attendance Platform`,
      0,
      h - 72,
      { align: 'center' },
    )

    doc.end()
  })
}

export function registerEventRoutes(app, deps) {
  const { loadDb, withDb, requireAuth, requireRole, appendAuditLog, broadcastEvent } = deps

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
    const key = String(idOrCode || '')
    const upper = key.toUpperCase()
    return events.find((e) => e.id === key || String(e.code || '').toUpperCase() === upper) || null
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

  function resolveTargetAttendee(evt, user, body, isOrganizer, { allowCreateWalkIn }) {
    evt.attendees = evt.attendees || []

    if (body.passCode) {
      const raw = String(body.passCode).trim()
      const cleaned = raw.toUpperCase()
      const attendee = evt.attendees.find(
        (a) => String(a.passCode || '').toUpperCase() === cleaned || a.passPayload === raw,
      )
      if (!attendee) return { error: `Pass code "${cleaned}" not found for this event.`, status: 404 }
      return { attendee }
    }

    if (body.attendeeId && isOrganizer) {
      const attendee = evt.attendees.find((a) => a.id === body.attendeeId)
      if (!attendee) return { error: 'Attendee not found.', status: 404 }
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

      const passCode = makePassCode(evt.code)
      const nowIso = new Date().toISOString()
      const attendee = syncAttendeeStoredFields({
        id: 'reg-' + crypto.randomBytes(4).toString('hex'),
        userId: null,
        name: String(body.walkInName || body.walkInEmail).trim(),
        email,
        track: String(body.track || 'Guest'),
        team: String(body.team || body.teamName || 'Walk-in').trim(),
        passCode,
        passPayload: signPassPayload(evt.id, passCode),
        status: 'registered',
        registeredAt: nowIso,
        checkedInAt: null,
        checkedOutAt: null,
        activeSession: null,
        sessions: [],
        totalMinutesSpent: 0,
        sessionsAttended: 0,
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

      const passCode = makePassCode(evt.code)
      const nowIso = new Date().toISOString()
      attendee = syncAttendeeStoredFields({
        id: 'reg-' + crypto.randomBytes(4).toString('hex'),
        userId: user.id,
        name: user.name || user.email,
        email: user.email,
        track: String(body.track || body.badgeType || evt.tracks?.[0] || 'Participant'),
        team: String(body.team || body.teamName || body.organization || '').trim(),
        passCode,
        passPayload: signPassPayload(evt.id, passCode),
        status: 'registered',
        registeredAt: nowIso,
        checkedInAt: null,
        checkedOutAt: null,
        activeSession: null,
        sessions: [],
        totalMinutesSpent: 0,
        sessionsAttended: 0,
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
    }
    attendee.sessions.push(closed)
    attendee.activeSession = null
    attendee.checkedOutAt = nowIso
    attendee.status = 'completed'
    syncAttendeeStoredFields(attendee, nowMs)
    return closed
  }

  function performCheckIn(db, evt, attendee, body, user) {
    const now = new Date()
    const nowMs = now.getTime()
    const nowIso = now.toISOString()
    const today = nowIso.slice(0, 10)
    const requestedLabel = String(body.sessionLabel || '').trim()

    attendee.sessions = Array.isArray(attendee.sessions) ? attendee.sessions : []

    if (attendee.activeSession) {
      if (attendee.activeSession.date && attendee.activeSession.date !== today) {
        // Close stale session from a previous day before starting today's session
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

    const sessionNumber = computeCompletedSessions(attendee).length + 1
    const sessionLabel = requestedLabel || buildDefaultSessionLabel(evt, sessionNumber, today)
    attendee.activeSession = {
      id: 'sess-' + crypto.randomBytes(4).toString('hex'),
      date: today,
      sessionLabel,
      checkInAt: nowIso,
    }
    attendee.checkedInAt = nowIso
    attendee.checkedOutAt = null
    attendee.status = 'checked_in'
    syncAttendeeStoredFields(attendee, nowMs)

    logEventAudit(
      db,
      user,
      'event.checkin',
      evt.id,
      `${attendee.name} checked in to "${evt.title}" (${sessionLabel})`,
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

  // List all events (supports ?type=&durationType=&q=&code=)
  app.get('/api/events', requireAuth, (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const typeFilter = String(req.query.type || 'all').toLowerCase()
    const durationFilter = String(req.query.durationType || 'all').toLowerCase()
    const q = String(req.query.q || '').trim().toLowerCase()
    const code = String(req.query.code || '').trim().toUpperCase()

    let list = events.map((e) => serializeEvent(e, req.user))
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

  // Create a new event / hackathon / occasion / workplace / multi-duration programme
  app.post('/api/events', requireAuth, requireRole(...ORGANIZER_ROLES), async (req, res) => {
    const body = req.body || {}
    const title = String(body.title || '').trim()
    if (!title) return res.status(400).json({ error: 'Event title is required.' })

    const today = todayIsoDate()
    const type = VALID_TYPES.includes(body.type) ? body.type : 'conference'
    const code = String(body.code || makeJoinCode(title)).trim().toUpperCase().slice(0, 12)
    const startDate = normalizeIsoDate(body.startDate || body.date, today)
    const startTime = String(body.startTime || '09:00')
    const endTime = String(body.endTime || '17:00')

    const candidateEnd = body.endDate ? normalizeIsoDate(body.endDate, startDate) : startDate
    const durationType = VALID_DURATION_TYPES.includes(body.durationType)
      ? body.durationType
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

    const requiredHours =
      body.requiredHours !== undefined && body.requiredHours !== null && body.requiredHours !== ''
        ? Math.max(0, Number(body.requiredHours) || 0)
        : null

    const tracks =
      Array.isArray(body.tracks) && body.tracks.length > 0
        ? body.tracks.map((t) => String(t).trim()).filter(Boolean)
        : ['Participant', 'VIP', 'Speaker', 'Staff']

    const evt = await withDb((db) => {
      const events = ensureEvents(db)
      const created = {
        id: 'evt-' + crypto.randomBytes(4).toString('hex'),
        code,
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
        capacity: Math.max(5, Number(body.capacity) || 100),
        allowWalkIns: body.allowWalkIns !== false,
        tracks,
        description: String(body.description || '').trim(),
        createdBy: req.user.id,
        createdAt: new Date().toISOString(),
        attendees: [],
      }
      events.unshift(created)
      logEventAudit(
        db,
        req.user,
        'event.created',
        created.id,
        `Created ${type} "${created.title}" (${created.code}, ${durationType})`,
      )
      return created
    })

    broadcastEvent?.('event.updated', { eventId: evt.id })
    res.status(201).json({ event: serializeEvent(evt, req.user) })
  })

  // Register / RSVP for an event
  app.post('/api/events/:id/register', requireAuth, async (req, res) => {
    const idOrCode = String(req.params.id || '')
    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      evt.attendees = evt.attendees || []
      let reg = findAttendeeForUser(evt, req.user)

      if (!reg) {
        if (evt.attendees.length >= evt.capacity) {
          return { error: 'This event has reached full capacity.', status: 409 }
        }
        const passCode = makePassCode(evt.code)
        reg = syncAttendeeStoredFields({
          id: 'reg-' + crypto.randomBytes(4).toString('hex'),
          userId: req.user.id,
          name: String(req.body?.name || req.user.name || req.user.email),
          email: req.user.email,
          track: String(req.body?.track || req.body?.badgeType || req.body?.role || evt.tracks?.[0] || 'Participant'),
          team: String(req.body?.team || req.body?.teamName || req.body?.organization || '').trim(),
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
        })
        evt.attendees.unshift(reg)
        logEventAudit(db, req.user, 'event.registered', evt.id, `Registered for "${evt.title}" as ${reg.track}`)
      }
      return { reg, evt }
    })

    if (result.error) return res.status(result.status).json({ error: result.error })
    broadcastEvent?.('event.updated', { eventId: result.evt.id })
    res.json({ registration: serializeAttendee(result.reg), event: serializeEvent(result.evt, req.user) })
  })

  // List attendees for an event (organizer / auditor)
  app.get('/api/events/:id/attendees', requireAuth, requireRole(...ORGANIZER_ROLES, 'auditor'), (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const nowMs = Date.now()
    res.json({
      event: serializeEvent(evt, req.user),
      attendees: (evt.attendees || []).map((a) => serializeAttendee(a, nowMs)),
    })
  })

  // Check in (or check out via action: 'checkout') per event & session independently
  app.post('/api/events/:id/checkin', requireAuth, async (req, res) => {
    if (req.user.role === 'auditor') {
      return res.status(403).json({ error: 'Auditor role is read-only.' })
    }
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const action = String(body.action || 'checkin').trim().toLowerCase()
    if (action !== 'checkin' && action !== 'checkout') {
      return res.status(400).json({ error: 'Invalid action. Use "checkin" or "checkout".' })
    }

    const isOrganizer = ORGANIZER_ROLES.has(req.user.role)
    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

      const isCheckout = action === 'checkout'
      const resolved = resolveTargetAttendee(evt, req.user, body, isOrganizer, {
        allowCreateWalkIn: !isCheckout,
      })
      if (resolved.error) return resolved

      if (isCheckout || (body.toggle && resolved.attendee.activeSession && isOrganizer)) {
        return performCheckOut(db, evt, resolved.attendee, req.user)
      }
      return performCheckIn(db, evt, resolved.attendee, body, req.user)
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
    if (req.user.role === 'auditor') {
      return res.status(403).json({ error: 'Auditor role is read-only.' })
    }
    const idOrCode = String(req.params.id || '')
    const body = req.body || {}
    const isOrganizer = ORGANIZER_ROLES.has(req.user.role)

    const result = await withDb((db) => {
      const events = ensureEvents(db)
      const evt = findEvent(events, idOrCode)
      if (!evt) return { error: 'Event not found.', status: 404 }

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

  // Export event attendance CSV
  app.get('/api/events/:id/export', requireAuth, requireRole(...ORGANIZER_ROLES, 'auditor'), (req, res) => {
    const db = loadDb()
    const events = ensureEvents(db)
    const evt = findEvent(events, req.params.id)
    if (!evt) return res.status(404).json({ error: 'Event not found.' })

    const nowMs = Date.now()
    const columns = [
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
      'sessions_attended',
      'total_hours_spent',
      'last_check_in',
      'last_check_out',
      'checked_in_at',
    ]

    const rows = (evt.attendees || []).map((rawAtt) => {
      const a = serializeAttendee(rawAtt, nowMs)
      const lastCompleted = a.sessions[a.sessions.length - 1] || null
      const lastCheckIn = a.activeSession?.checkInAt || lastCompleted?.checkInAt || a.checkedInAt || ''
      const lastCheckOut = lastCompleted?.checkOutAt || a.checkedOutAt || ''

      return {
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
        sessions_attended: a.sessionsAttended,
        total_hours_spent: (a.totalMinutesSpent / 60).toFixed(2),
        last_check_in: lastCheckIn,
        last_check_out: lastCheckOut,
        checked_in_at: a.checkedInAt || '',
      }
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
