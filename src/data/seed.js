/* Seed data for the demo. Deterministic, so the demo looks the same each run. */

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
export const DAY_LONG = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
}

export const dayIndex = (d) => (d.getDay() + 6) % 7
export const isoDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const pad2 = (n) => String(n).padStart(2, '0')
export const time = (h, m) => `${pad2(h)}:${pad2(m)}`

export function hash(str) {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function minutesOf(hhmm) {
  if (!hhmm) return null
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

export function durationLabel(inTime, outTime) {
  const a = minutesOf(inTime)
  const b = minutesOf(outTime)
  if (a == null || b == null) return null
  const mins = Math.max(0, b - a)
  return `${Math.floor(mins / 60)} h ${pad2(mins % 60)} m`
}

/* ---------------- Attendance seed ---------------- */

function makeDay(date, h) {
  const base = hash(isoDate(date))
  if (base % 17 === 0) return null
  const late = base % 5 === 0
  const inMin = late ? 9 * 60 + 4 + (base % 21) : 7 * 60 + 42 + (base % 18)
  const outMin = 16 * 60 + 24 + (base % 42)
  return {
    date: isoDate(date),
    in: time(Math.floor(inMin / 60), inMin % 60),
    out: time(Math.floor(outMin / 60), outMin % 60),
    status: late ? 'late' : 'present',
    campus: 'Kampala Central Office',
    method: 'QR scan',
  }
}

export function seedRecords(days, now = new Date()) {
  const out = []
  for (let offset = -1; offset <= 0; offset++) {
    const anchor = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    const last = offset === 0 ? now.getDate() : new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()
    for (let d = 1; d <= last; d++) {
      const date = new Date(anchor.getFullYear(), anchor.getMonth(), d)
      if (offset === 0 && d === now.getDate()) continue // today is the live state
      const name = DAY_NAMES[dayIndex(date)]
      if (!days.includes(name)) continue
      const h = hash(isoDate(date) + 'status')
      if (h % 13 === 0) {
        out.push({ date: isoDate(date), in: null, out: null, status: 'absent', campus: 'Kampala Central Office', method: null })
        continue
      }
      if (h % 11 === 0) {
        out.push({ date: isoDate(date), in: null, out: null, status: 'excused', campus: 'Kampala Central Office', method: 'Approved leave' })
        continue
      }
      const rec = makeDay(date, h)
      if (rec) out.push(rec)
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1))
}

/* ---------------- Roster ---------------- */

export const PROGRAMMES = [
  'Engineering',
  'Operations',
  'Product & Design',
  'Finance & Admin',
  'Field Research',
  'Data & Analytics',
]

const PEOPLE = [
  ['Daniel Ssemakula', 'Data & Analytics', 0],
  ['Brenda Namazzi', 'Product & Design', 0],
  ['Ivan Kato', 'Data & Analytics', 3],
  ['Prossy Nalule', 'Engineering', 2],
  ['Moses Opio', 'Finance & Admin', 3],
  ['Ritah Apili', 'Engineering', 1],
  ['Samuel Tumwine', 'Product & Design', 0],
  ['Faith Birungi', 'Field Research', 2],
  ['Joel Wamala', 'Operations', 0],
  ['Rebecca Akello', 'Engineering', 1],
]

const FLAG = ['', '', '', 'late-checkout', '', 'missing-checkout', '', '', '', 'device']
const METHOD = ['QR', 'QR', 'QR', 'Manual', 'QR', 'QR', 'QR', 'QR', 'QR', 'QR']

export function seedRoster() {
  return PEOPLE.map(([name, programme, statusIndex], i) => {
    const h = hash(name)
    const late = statusIndex === 3
    const absent = statusIndex === 2
    const manual = statusIndex === 1
    const inMin = late ? 9 * 60 + 6 + (h % 18) : 7 * 60 + 48 + (h % 15)
    return {
      id: 'p' + i,
      name,
      programme,
      initials: name
        .split(' ')
        .map((p) => p[0])
        .slice(0, 2)
        .join(''),
      status: absent ? 'absent' : late ? 'late' : 'present',
      in: absent ? null : time(Math.floor(inMin / 60), inMin % 60),
      out: absent ? null : time(16, 20 + (h % 30)),
      method: absent ? null : manual ? 'Manual' : METHOD[i],
      flag: FLAG[i] || '',
      held: false,
    }
  })
}

export const QUEUE = [
  {
    id: 'q1',
    personId: 'p5',
    name: 'Ritah Apili',
    initials: 'RA',
    issue: 'Missing check-out',
    requested: 'Fix check-out · yesterday 17:40',
    reason: 'Left site for a client visit and forgot to check out.',
  },
  {
    id: 'q2',
    personId: 'p9',
    name: 'Rebecca Akello',
    initials: 'RA',
    issue: 'New device',
    requested: 'Approve device · Pixel 7a',
    reason: 'My old phone broke. Same person, new handset.',
  },
  {
    id: 'q3',
    personId: 'p2',
    name: 'Ivan Kato',
    initials: 'IK',
    issue: 'Late by 34 min',
    requested: 'Present instead of Late · today 09:04',
    reason: 'Taxi broke down. I was at my desk by 08:25 but my phone had died.',
  },
]

export const REQUESTS = [
  {
    id: 'r1',
    type: 'Correction',
    date: 'Mon 7 Dec',
    detail: 'Missing check-out',
    status: 'open',
    note: 'Left early for a hospital appointment.',
  },
  {
    id: 'r2',
    type: 'Leave',
    date: 'Thu 17 Dec',
    detail: 'Full day',
    status: 'resolved',
    note: 'Approved by supervisor.',
  },
]

export const ADMIN_CAMPUSES = [
  { name: 'Kampala Central Office', expected: 48, present: 39, late: 4, absent: 3, unaccounted: 2, display: 'online' },
  { name: 'Entebbe Project Site', expected: 22, present: 18, late: 2, absent: 1, unaccounted: 1, display: 'online' },
  { name: 'Jinja Regional Site', expected: 14, present: 11, late: 1, absent: 2, unaccounted: 0, display: 'offline' },
]
