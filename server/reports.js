import { stringify } from 'csv-stringify/sync'
import PDFDocument from 'pdfkit'
import {
  DAY_NAMES,
  dayIndex,
  durationLabel,
  durationMinutes,
  getEffectiveConfig,
  isHolidayOnDate,
  isoDate,
  pad2,
  resolveCampus,
  resolveScheduleForDate,
} from './db.js'

export const REPORT_CSV_COLUMNS = [
  'Report Type',
  'Date / Period',
  'Project Location',
  'Programme',
  'Reference ID',
  'Member / Attendee',
  'Email',
  'Status / Outcome',
  'Check-In / Metric A',
  'Check-Out / Metric B',
  'Duration / Summary',
  'Method / Category',
  'Reason / Flags',
  'Export Watermark',
]

export function resolveReportDateRange(query = {}, now = new Date()) {
  const todayISO = isoDate(now)
  const rangeRaw = String(query.range || '').toLowerCase()
  const fromParam = query.from ? String(query.from).trim() : null
  const toParam = query.to ? String(query.to).trim() : null

  const monday = new Date(now)
  monday.setDate(now.getDate() - dayIndex(now))

  if (fromParam || toParam) {
    return {
      startISO: fromParam || `${todayISO.slice(0, 7)}-01`,
      endISO: toParam || todayISO,
    }
  }
  if (query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(query.date))) {
    const d = String(query.date)
    return { startISO: d, endISO: d }
  }
  if (query.month && /^\d{4}-\d{2}$/.test(String(query.month))) {
    const [y, m] = String(query.month).split('-').map(Number)
    const lastDay = new Date(y, m, 0).getDate()
    const end = `${query.month}-${pad2(lastDay)}`
    return {
      startISO: `${query.month}-01`,
      endISO: end > todayISO && query.month === todayISO.slice(0, 7) ? todayISO : end,
    }
  }
  if (rangeRaw.includes('today')) {
    return { startISO: todayISO, endISO: todayISO }
  }
  if (rangeRaw.includes('last') && rangeRaw.includes('month')) {
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const lastDay = new Date(prev.getFullYear(), prev.getMonth() + 1, 0).getDate()
    const ym = `${prev.getFullYear()}-${pad2(prev.getMonth() + 1)}`
    return { startISO: `${ym}-01`, endISO: `${ym}-${pad2(lastDay)}` }
  }
  if (rangeRaw.includes('last')) {
    const lastMon = new Date(monday)
    lastMon.setDate(monday.getDate() - 7)
    const lastSun = new Date(monday)
    lastSun.setDate(monday.getDate() - 1)
    return { startISO: isoDate(lastMon), endISO: isoDate(lastSun) }
  }
  if (rangeRaw.includes('month')) {
    return { startISO: `${todayISO.slice(0, 7)}-01`, endISO: todayISO }
  }
  return { startISO: isoDate(monday), endISO: todayISO }
}

function filterRosterRows(db, { campus = '', programme = '', personId = '' } = {}) {
  let list = [...(db.roster || [])]
  if (campus && !['all', 'all campuses', 'all project locations', 'all locations', 'all sites'].includes(campus.toLowerCase())) {
    const resolved = resolveCampus(db, campus)
    list = list.filter(
      (p) =>
        p.campus?.toLowerCase() === campus.toLowerCase() ||
        p.campusId?.toLowerCase() === campus.toLowerCase() ||
        (resolved && (p.campusId === resolved.slug || p.campus === resolved.name)),
    )
  }
  if (programme && !['all', 'all programmes', 'all tracks'].includes(programme.toLowerCase())) {
    list = list.filter((p) => p.programme?.toLowerCase() === programme.toLowerCase())
  }
  if (personId) {
    list = list.filter((p) => p.id === personId || p.userId === personId)
  }
  return list
}

function findUserForRow(db, row) {
  return (
    (db.users || []).find((u) => (row.userId && u.id === row.userId) || u.rosterId === row.id) ||
    null
  )
}

function enumerateDatesISO(startISO, endISO) {
  const out = []
  const cur = new Date(`${startISO}T00:00:00Z`)
  const end = new Date(`${endISO}T00:00:00Z`)
  if (Number.isNaN(cur.getTime()) || Number.isNaN(end.getTime())) return out
  while (cur <= end && out.length < 366) {
    out.push(cur.toISOString().slice(0, 10))
    cur.setUTCDate(cur.getUTCDate() + 1)
  }
  return out
}

function formatHoursLabel(mins) {
  return `${Math.floor(mins / 60)} h ${pad2(mins % 60)} m`
}

export function buildSupervisorSummaryReport(db, filters = {}, now = new Date()) {
  const { startISO, endISO } = resolveReportDateRange(filters, now)
  const campus = filters.campus || 'All project locations'
  const programme = filters.programme || 'All programmes'
  const filteredRoster = filterRosterRows(db, { campus, programme })

  let totalPresent = 0
  let totalLate = 0
  let totalHalfDay = 0
  let totalAbsent = 0
  let totalExcused = 0
  let totalMinutes = 0
  let completeDays = 0

  const rows = filteredRoster.map((p) => {
    const user = findUserForRow(db, p)
    const cfg = getEffectiveConfig(db, p.campusId)
    const recs = (user ? db.recordsByUser?.[user.id] || [] : []).filter(
      (r) => r.date >= startISO && r.date <= endISO,
    )

    const daysPresent = recs.filter((r) => r.status === 'present').length
    const daysLate = recs.filter((r) => r.status === 'late').length
    const daysHalfDay = recs.filter((r) => r.status === 'half-day' || r.halfDay).length
    const daysAbsent = recs.filter((r) => r.status === 'absent').length
    const daysExcused = recs.filter((r) => r.status === 'excused').length

    const mins = recs.reduce((acc, r) => {
      if (r.in && r.out) {
        completeDays++
        return acc + durationMinutes(r.in, r.out, Boolean(cfg.crossMidnight))
      }
      return acc
    }, 0)

    totalPresent += daysPresent
    totalLate += daysLate
    totalHalfDay += daysHalfDay
    totalAbsent += daysAbsent
    totalExcused += daysExcused
    totalMinutes += mins

    const nonExcused = daysPresent + daysLate + daysAbsent
    const internRate =
      nonExcused > 0 ? Math.round(((daysPresent + daysLate) / nonExcused) * 100) : 100

    return {
      ...p,
      email: user?.email || p.email || null,
      studentRef: user?.studentRef || p.studentRef || null,
      daysPresent,
      daysLate,
      daysHalfDay,
      daysAbsent,
      daysExcused,
      hoursMinutes: mins,
      hoursLabel: formatHoursLabel(mins),
      attendanceRate: internRate,
      recordCount: recs.length,
    }
  })

  const totalAttended = totalPresent + totalLate
  const totalNonExcused = totalAttended + totalAbsent
  const rate = totalNonExcused > 0 ? Math.round((totalAttended / totalNonExcused) * 100) : 0

  const summary = {
    rosterCount: rows.length,
    expected: totalNonExcused + totalExcused,
    present: totalPresent,
    late: totalLate,
    halfDay: totalHalfDay,
    absent: totalAbsent,
    excused: totalExcused,
    rate,
    attendanceRate: rate,
    completeDays,
    totalHours: formatHoursLabel(totalMinutes),
  }

  return {
    filters: {
      range: filters.range || 'This week',
      campus,
      programme,
      from: startISO,
      to: endISO,
    },
    summary,
    kpis: summary,
    rows,
  }
}

export function buildDailyRosterReport(db, filters = {}, now = new Date()) {
  const dateISO =
    filters.date && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.date))
      ? String(filters.date)
      : isoDate(now)
  const campus = filters.campus || 'All project locations'
  const programme = filters.programme || 'All programmes'
  const filteredRoster = filterRosterRows(db, { campus, programme })
  const dayName = DAY_NAMES[dayIndex(new Date(`${dateISO}T12:00:00Z`))]
  const todayISO = isoDate(now)

  let present = 0
  let late = 0
  let halfDay = 0
  let absent = 0
  let excused = 0
  let unaccounted = 0
  let expected = 0

  const rows = filteredRoster.map((p) => {
    const user = findUserForRow(db, p)
    const cfg = getEffectiveConfig(db, p.campusId)
    const committedDays = user ? resolveScheduleForDate(db, user, dateISO) : p.days || ['Mon', 'Thu']
    const scheduledToday = committedDays.includes(dayName)
    const holiday = isHolidayOnDate(db, dateISO, p.campusId)
    const recs = user ? db.recordsByUser?.[user.id] || [] : []
    const rec = recs.find((r) => r.date === dateISO) || null

    let status = rec?.status || null
    let inTime = rec?.in || null
    let outTime = rec?.out || null
    let method = rec?.method || null
    let flag = p.date === dateISO || dateISO === todayISO ? p.flag || '' : ''

    if (!status && dateISO === todayISO && p.status && p.status !== 'absent') {
      status = p.status
      inTime = inTime || p.in
      outTime = outTime || p.out
      method = method || p.method
    }

    if (!status) {
      if (holiday) {
        status = 'excused'
        method = `Holiday (${holiday.name})`
      } else if (scheduledToday) {
        status = dateISO === todayISO ? 'unaccounted' : 'absent'
      } else {
        status = 'off-schedule'
      }
    }

    if (scheduledToday && !holiday) expected++
    if (status === 'present') present++
    else if (status === 'late') late++
    else if (status === 'half-day') halfDay++
    else if (status === 'excused') excused++
    else if (status === 'unaccounted') unaccounted++
    else if (status === 'absent') absent++

    const mins = inTime && outTime ? durationMinutes(inTime, outTime, Boolean(cfg.crossMidnight)) : 0
    return {
      personId: p.id,
      userId: p.userId,
      studentRef: user?.studentRef || p.studentRef || p.id,
      name: p.name,
      email: user?.email || p.email || '',
      campus: p.campus,
      campusId: p.campusId,
      programme: p.programme,
      date: dateISO,
      scheduledToday,
      holiday: holiday?.name || null,
      status,
      in: inTime,
      out: outTime,
      durationMinutes: mins,
      duration: inTime && outTime ? formatHoursLabel(mins) : '—',
      method: method || '—',
      extraDay: Boolean(rec?.extraDay || (!scheduledToday && (status === 'present' || status === 'late'))),
      halfDay: Boolean(rec?.halfDay || status === 'half-day'),
      held: Boolean(p.held && dateISO === todayISO),
      flag,
      notes: rec?.reason || rec?.note || '',
    }
  })

  const attended = present + late + halfDay
  const rate = expected > 0 ? Math.round((attended / expected) * 100) : 0

  return {
    reportType: 'daily-roster',
    date: dateISO,
    campus,
    programme,
    summary: {
      totalRoster: rows.length,
      expected,
      present,
      late,
      halfDay,
      excused,
      absent,
      unaccounted,
      rate,
    },
    rows,
  }
}

export function buildWeeklyComplianceReport(db, filters = {}, now = new Date()) {
  const todayISO = isoDate(now)
  let weekStart = filters.weekStart || filters.from
  if (!weekStart) {
    const monday = new Date(now)
    monday.setDate(now.getDate() - dayIndex(now))
    weekStart = isoDate(monday)
  }
  const startDt = new Date(`${weekStart}T00:00:00Z`)
  const endDt = new Date(startDt)
  endDt.setUTCDate(startDt.getUTCDate() + 6)
  const weekEnd = filters.to || endDt.toISOString().slice(0, 10)

  const dates = enumerateDatesISO(weekStart, weekEnd)
  const campus = filters.campus || 'All project locations'
  const programme = filters.programme || 'All programmes'
  const filteredRoster = filterRosterRows(db, { campus, programme })

  let compliant = 0
  let atRisk = 0
  let shortfall = 0
  let excused = 0

  const rows = filteredRoster.map((p) => {
    const user = findUserForRow(db, p)
    const cfg = getEffectiveConfig(db, p.campusId)
    const recs = user ? db.recordsByUser?.[user.id] || [] : []

    let committedDays = 0
    let attendedDays = 0
    let lateDays = 0
    let halfDays = 0
    let excusedDays = 0
    let holidayCredits = 0
    let absentDays = 0
    let extraDays = 0
    let totalMins = 0
    let activeDaysLabel = ''

    for (const dISO of dates) {
      const dObj = new Date(`${dISO}T12:00:00Z`)
      const dayName = DAY_NAMES[dayIndex(dObj)]
      const schedule = user ? resolveScheduleForDate(db, user, dISO) : p.days || ['Mon', 'Thu']
      if (!activeDaysLabel) activeDaysLabel = schedule.join(', ')
      const isScheduled = schedule.includes(dayName)
      const holiday = isHolidayOnDate(db, dISO, p.campusId)
      const rec = recs.find((r) => r.date === dISO)

      if (isScheduled) committedDays++
      if (isScheduled && holiday && !rec) {
        holidayCredits++
      }

      if (rec) {
        if (rec.in && rec.out) {
          totalMins += durationMinutes(rec.in, rec.out, Boolean(cfg.crossMidnight))
        }
        if (rec.status === 'present') {
          attendedDays += 1
          if (!isScheduled) extraDays++
        } else if (rec.status === 'late') {
          attendedDays += 1
          lateDays++
          if (!isScheduled) extraDays++
        } else if (rec.status === 'half-day' || rec.halfDay) {
          attendedDays += 0.5
          halfDays++
        } else if (rec.status === 'excused') {
          excusedDays++
        } else if (rec.status === 'absent') {
          absentDays++
        }
      } else if (isScheduled && !holiday && dISO < todayISO) {
        absentDays++
      }
    }

    const effectiveDays = attendedDays + excusedDays + holidayCredits
    let complianceStatus
    if (committedDays === 0 || excusedDays + holidayCredits >= committedDays) {
      complianceStatus = 'Excused'
      excused++
    } else if (effectiveDays >= committedDays) {
      complianceStatus = 'Compliant'
      compliant++
    } else if (effectiveDays >= Math.max(1, committedDays - 1) || (weekEnd >= todayISO && absentDays <= 1 && effectiveDays > 0)) {
      complianceStatus = 'At risk'
      atRisk++
    } else {
      complianceStatus = 'Shortfall'
      shortfall++
    }

    return {
      personId: p.id,
      userId: p.userId,
      studentRef: user?.studentRef || p.studentRef || p.id,
      name: p.name,
      email: user?.email || p.email || '',
      campus: p.campus,
      campusId: p.campusId,
      programme: p.programme,
      committedSchedule: activeDaysLabel,
      committedDays,
      attendedDays,
      lateDays,
      halfDays,
      excusedDays,
      holidayCredits,
      absentDays,
      extraDays,
      effectiveDays,
      hoursMinutes: totalMins,
      hoursLabel: formatHoursLabel(totalMins),
      complianceStatus,
    }
  })

  const total = rows.length
  const complianceRate = total > 0 ? Math.round(((compliant + excused) / total) * 100) : 0

  return {
    reportType: 'weekly-compliance',
    weekStart,
    weekEnd,
    campus,
    programme,
    summary: {
      total,
      compliant,
      atRisk,
      shortfall,
      excused,
      complianceRate,
    },
    rows,
  }
}

export function buildMonthlySummaryReport(db, filters = {}, now = new Date()) {
  const todayISO = isoDate(now)
  const month =
    filters.month && /^\d{4}-\d{2}$/.test(String(filters.month))
      ? String(filters.month)
      : todayISO.slice(0, 7)
  const { startISO, endISO } = resolveReportDateRange({ month }, now)
  const dates = enumerateDatesISO(startISO, endISO)
  const campus = filters.campus || 'All project locations'
  const programme = filters.programme || 'All programmes'
  const filteredRoster = filterRosterRows(db, { campus, programme })

  let totalPresent = 0
  let totalLate = 0
  let totalHalfDay = 0
  let totalExcused = 0
  let totalAbsent = 0
  let totalMinutes = 0

  const rows = filteredRoster.map((p) => {
    const user = findUserForRow(db, p)
    const cfg = getEffectiveConfig(db, p.campusId)
    const recs = user ? db.recordsByUser?.[user.id] || [] : []

    let scheduledDays = 0
    let holidayDays = 0
    let daysPresent = 0
    let daysLate = 0
    let daysHalfDay = 0
    let daysExcused = 0
    let daysAbsent = 0
    let extraDays = 0
    let mins = 0

    for (const dISO of dates) {
      const dayName = DAY_NAMES[dayIndex(new Date(`${dISO}T12:00:00Z`))]
      const schedule = user ? resolveScheduleForDate(db, user, dISO) : p.days || ['Mon', 'Thu']
      const isScheduled = schedule.includes(dayName)
      const holiday = isHolidayOnDate(db, dISO, p.campusId)
      const rec = recs.find((r) => r.date === dISO)

      if (isScheduled && holiday) {
        holidayDays++
      } else if (isScheduled) {
        scheduledDays++
      }

      if (rec) {
        if (rec.in && rec.out) mins += durationMinutes(rec.in, rec.out, Boolean(cfg.crossMidnight))
        if (rec.status === 'present') {
          daysPresent++
          if (!isScheduled) extraDays++
        } else if (rec.status === 'late') {
          daysLate++
          if (!isScheduled) extraDays++
        } else if (rec.status === 'half-day' || rec.halfDay) {
          daysHalfDay++
        } else if (rec.status === 'excused') {
          daysExcused++
        } else if (rec.status === 'absent') {
          daysAbsent++
        }
      } else if (isScheduled && !holiday && dISO < todayISO) {
        daysAbsent++
      }
    }

    totalPresent += daysPresent
    totalLate += daysLate
    totalHalfDay += daysHalfDay
    totalExcused += daysExcused
    totalAbsent += daysAbsent
    totalMinutes += mins

    const denom = Math.max(1, scheduledDays - daysExcused)
    const attendanceRate = Math.min(100, Math.round(((daysPresent + daysLate + daysHalfDay * 0.5) / denom) * 100))

    return {
      personId: p.id,
      userId: p.userId,
      studentRef: user?.studentRef || p.studentRef || p.id,
      name: p.name,
      email: user?.email || p.email || '',
      campus: p.campus,
      campusId: p.campusId,
      programme: p.programme,
      month,
      scheduledDays,
      holidayDays,
      daysPresent,
      daysLate,
      daysHalfDay,
      daysExcused,
      daysAbsent,
      extraDays,
      hoursMinutes: mins,
      hoursLabel: formatHoursLabel(mins),
      attendanceRate,
    }
  })

  const denomAll = totalPresent + totalLate + totalHalfDay + totalAbsent
  const overallRate = denomAll > 0 ? Math.round(((totalPresent + totalLate + totalHalfDay * 0.5) / denomAll) * 100) : 0

  return {
    reportType: 'monthly-summary',
    month,
    from: startISO,
    to: endISO,
    campus,
    programme,
    summary: {
      rosterCount: rows.length,
      present: totalPresent,
      late: totalLate,
      halfDay: totalHalfDay,
      excused: totalExcused,
      absent: totalAbsent,
      rate: overallRate,
      totalHours: formatHoursLabel(totalMinutes),
    },
    rows,
  }
}

function buildExportMatrix(db, { type = 'daily', filters = {}, requester, now = new Date() }) {
  const exportedAt = now.toISOString()
  const watermark = `IAS WATERMARK | ${requester.name} (${requester.email}) | ${exportedAt}`
  const normType = String(type || 'daily').toLowerCase()

  let title = 'Daily Attendance Roster'
  let subtitle = ''
  let matrixRows = []

  if (normType === 'weekly') {
    const rep = buildWeeklyComplianceReport(db, filters, now)
    title = 'Weekly Compliance Report'
    subtitle = `Week: ${rep.weekStart} to ${rep.weekEnd} · Project Location: ${rep.campus}`
    matrixRows = rep.rows.map((r) => [
      'weekly',
      `${rep.weekStart}..${rep.weekEnd}`,
      r.campus,
      r.programme,
      r.studentRef,
      r.name,
      r.email,
      r.complianceStatus,
      `Attended ${r.attendedDays}/${r.committedDays}`,
      `Late ${r.lateDays} / Exc ${r.excusedDays}`,
      r.hoursLabel,
      r.committedSchedule,
      `Absent: ${r.absentDays}, Holidays: ${r.holidayCredits}`,
      watermark,
    ])
  } else if (normType === 'monthly') {
    const rep = buildMonthlySummaryReport(db, filters, now)
    title = 'Monthly Attendance Summary'
    subtitle = `Month: ${rep.month} · Project Location: ${rep.campus}`
    matrixRows = rep.rows.map((r) => [
      'monthly',
      rep.month,
      r.campus,
      r.programme,
      r.studentRef,
      r.name,
      r.email,
      `${r.attendanceRate}%`,
      `Present ${r.daysPresent}`,
      `Late ${r.daysLate}`,
      r.hoursLabel,
      `Scheduled ${r.scheduledDays}`,
      `Absent ${r.daysAbsent}, Excused ${r.daysExcused}`,
      watermark,
    ])
  } else if (normType === 'detail') {
    const { startISO, endISO } = resolveReportDateRange(filters, now)
    const targetList = filterRosterRows(db, {
      campus: filters.campus || 'All project locations',
      programme: filters.programme || 'All programmes',
      personId: filters.personId || filters.internId || '',
    })
    title = 'Attendance Detail Export'
    subtitle = `Range: ${startISO} to ${endISO} · Project Location: ${filters.campus || 'All project locations'}`
    for (const p of targetList) {
      const user = findUserForRow(db, p)
      const recs = (user ? db.recordsByUser?.[user.id] || [] : []).filter(
        (r) => r.date >= startISO && r.date <= endISO,
      )
      for (const r of recs) {
        matrixRows.push([
          'detail',
          r.date,
          r.campus || p.campus,
          p.programme,
          user?.studentRef || p.studentRef || p.id,
          p.name,
          user?.email || p.email || '',
          r.status,
          r.in || '—',
          r.out || '—',
          r.in && r.out ? durationLabel(r.in, r.out) : '—',
          r.method || '—',
          r.reason || r.note || '',
          watermark,
        ])
      }
    }
  } else if (normType === 'exceptions') {
    title = 'Exceptions & Decisions Export'
    subtitle = `Project Location: ${filters.campus || 'All project locations'}`
    const campusFilter = filters.campus && !['all', 'all campuses', 'all project locations', 'all locations', 'all sites'].includes(filters.campus.toLowerCase())
      ? resolveCampus(db, filters.campus)
      : null
    const pending = (db.queue || []).filter(
      (q) => !campusFilter || q.campusId === campusFilter.slug || q.campus === campusFilter.name,
    )
    const decided = (db.decisions || []).filter((d) => {
      if (!campusFilter) return true
      const row = (db.roster || []).find((r) => r.id === d.personId || r.userId === d.userId)
      return row ? row.campusId === campusFilter.slug || row.campus === campusFilter.name : true
    })
    for (const q of pending) {
      const user = (db.users || []).find((u) => u.id === q.userId || u.rosterId === q.personId)
      matrixRows.push([
        'exceptions',
        q.targetDate || isoDate(now),
        q.campus || 'Kampala Central Office',
        user?.programme || '—',
        q.id,
        q.name,
        user?.email || '',
        'pending',
        q.issue || q.category,
        '—',
        q.requested || '',
        q.requestType || q.category,
        q.reason || '',
        watermark,
      ])
    }
    for (const d of decided) {
      const user = (db.users || []).find((u) => u.id === d.userId || u.rosterId === d.personId)
      matrixRows.push([
        'exceptions',
        (d.createdAt || '').slice(0, 10) || isoDate(now),
        user?.campus || 'Kampala Central Office',
        user?.programme || '—',
        d.id,
        user?.name || d.personId || '—',
        user?.email || '',
        d.approve ? 'approved' : 'rejected',
        d.decidedBy || 'Supervisor',
        d.at || '',
        d.correctedTime || '—',
        'Decision',
        d.reason || d.note || '',
        watermark,
      ])
    }
  } else if (normType === 'audit') {
    title = 'Audit Trail Export'
    subtitle = `Project Location: ${filters.campus || 'All project locations'}`
    const { startISO, endISO } = resolveReportDateRange(filters, now)
    const logs = [...(db.auditLogs || [])]
      .reverse()
      .filter((l) => {
        const d = (l.at || '').slice(0, 10)
        if (filters.from && d < startISO) return false
        if (filters.to && d > endISO) return false
        if (filters.campus && !['all', 'all campuses', 'all project locations', 'all locations', 'all sites'].includes(filters.campus.toLowerCase())) {
          const c = resolveCampus(db, filters.campus)
          if (c && l.campusId && l.campusId !== c.slug) return false
        }
        return true
      })
    for (const l of logs) {
      matrixRows.push([
        'audit',
        l.at,
        l.campusId || 'all',
        l.actorRole || 'system',
        String(l.seq || l.id),
        l.actor || l.actorEmail,
        l.actorEmail || '',
        l.action,
        l.targetType || '—',
        l.target || l.targetId || '—',
        l.summary || '',
        l.category || 'Audit',
        l.reason || (l.entryHash ? `hash:${l.entryHash.slice(0, 12)}` : ''),
        watermark,
      ])
    }
  } else {
    const rep = buildDailyRosterReport(db, filters, now)
    title = 'Daily Roster Report'
    subtitle = `Date: ${rep.date} · Project Location: ${rep.campus}`
    matrixRows = rep.rows.map((r) => [
      'daily',
      r.date,
      r.campus,
      r.programme,
      r.studentRef,
      r.name,
      r.email,
      r.status,
      r.in || '—',
      r.out || '—',
      r.duration,
      r.method,
      r.notes || r.flag || '',
      watermark,
    ])
  }

  return {
    type: normType,
    title,
    subtitle,
    exportedAt,
    watermark,
    columns: REPORT_CSV_COLUMNS,
    rows: matrixRows,
  }
}

function drawPdfPageWatermark(doc, watermarkText, pageNumber) {
  const { width, height } = doc.page
  const prevBottom = doc.page.margins.bottom
  doc.page.margins.bottom = 0

  doc.save()
  doc.fillColor('#94a3b8').opacity(0.14).font('Helvetica-Bold').fontSize(20)
  doc.translate(width / 2, height / 2)
  doc.rotate(-32)
  doc.text(watermarkText, -280, -14, { width: 560, align: 'center', lineBreak: false })
  doc.restore()

  doc.save()
  doc.fillColor('#64748b').opacity(0.85).font('Helvetica').fontSize(7.5)
  doc.text(`${watermarkText}  |  Page ${pageNumber}`, 36, height - 26, {
    width: width - 72,
    align: 'center',
    lineBreak: false,
  })
  doc.restore()

  doc.page.margins.bottom = prevBottom
}

function renderWatermarkedPdf({ title, subtitle, requester, exportedAt, watermark, columns, rows }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 36,
      info: {
        Title: title,
        Author: `${requester.name} (${requester.email})`,
        Subject: watermark,
      },
    })

    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    let pageNumber = 1
    drawPdfPageWatermark(doc, watermark, pageNumber)
    doc.on('pageAdded', () => {
      pageNumber += 1
      drawPdfPageWatermark(doc, watermark, pageNumber)
    })

    // Header
    doc.fillColor('#0b1f26').font('Helvetica-Bold').fontSize(16).text(title)
    doc.moveDown(0.25)
    doc.fillColor('#475569').font('Helvetica').fontSize(9.5).text(subtitle)
    doc.text(`Requested by: ${requester.name} (${requester.email}) · Exported: ${exportedAt}`)
    doc.text(`Total rows: ${rows.length}`)
    doc.moveDown(0.8)

    // Table headers (compact readable subset of 9 core columns + full metadata line)
    const displayCols = [
      { idx: 1, label: columns[1], w: 72 },
      { idx: 2, label: columns[2], w: 84 },
      { idx: 4, label: columns[4], w: 76 },
      { idx: 5, label: columns[5], w: 105 },
      { idx: 7, label: columns[7], w: 72 },
      { idx: 8, label: columns[8], w: 72 },
      { idx: 9, label: columns[9], w: 72 },
      { idx: 10, label: columns[10], w: 72 },
      { idx: 12, label: columns[12], w: 138 },
    ]

    const drawHeaderRow = (yPos) => {
      let x = 36
      doc.fillColor('#f1f5f9').rect(36, yPos, 770, 18).fill()
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.5)
      for (const col of displayCols) {
        doc.text(col.label, x + 3, yPos + 5, { width: col.w - 6, ellipsis: true, lineBreak: false })
        x += col.w
      }
      return yPos + 20
    }

    let y = drawHeaderRow(doc.y)
    for (let i = 0; i < rows.length; i++) {
      if (y > doc.page.height - 54) {
        doc.addPage()
        y = drawHeaderRow(36)
      }
      if (i % 2 === 1) {
        doc.fillColor('#f8fafc').rect(36, y, 770, 16).fill()
      }
      let x = 36
      doc.fillColor('#1e293b').font('Helvetica').fontSize(7.5)
      for (const col of displayCols) {
        const val = String(rows[i][col.idx] ?? '—')
        doc.text(val, x + 3, y + 4, { width: col.w - 6, ellipsis: true, lineBreak: false })
        x += col.w
      }
      y += 16
    }

    if (rows.length === 0) {
      doc.fillColor('#64748b').font('Helvetica-Oblique').fontSize(9).text('No matching records for this filter.', 36, y + 8)
    }

    doc.end()
  })
}

export async function exportReport({ db, type = 'daily', format = 'csv', filters = {}, requester, now = new Date() }) {
  const matrix = buildExportMatrix(db, { type, filters, requester, now })
  const normFormat = String(format || 'csv').toLowerCase() === 'pdf' ? 'pdf' : 'csv'
  const dateTag = isoDate(now)
  const filename = `ias-${matrix.type}-${dateTag}.${normFormat}`

  if (normFormat === 'pdf') {
    const buffer = await renderWatermarkedPdf({ ...matrix, requester })
    return {
      format: 'pdf',
      contentType: 'application/pdf',
      filename,
      watermark: matrix.watermark,
      rowCount: matrix.rows.length,
      body: buffer,
    }
  }

  const csvContent = stringify(matrix.rows, {
    header: true,
    columns: matrix.columns,
  })
  return {
    format: 'csv',
    contentType: 'text/csv; charset=utf-8',
    filename,
    watermark: matrix.watermark,
    rowCount: matrix.rows.length,
    body: csvContent,
  }
}

export function exportSubjectData({ db, user, sanitizedUser, format = 'json', now = new Date() }) {
  const exportedAt = now.toISOString()
  const watermark = `IAS SUBJECT ACCESS EXPORT | ${user.name} (${user.email}) | ${exportedAt}`
  const records = [...(db.recordsByUser?.[user.id] || [])].sort((a, b) => (a.date < b.date ? -1 : 1))
  const scheduleVersions = db.scheduleVersionsByUser?.[user.id] || []
  const requests = (db.requests || []).filter((r) => r.userId === user.id)
  const checkEvents = (db.checkEvents || []).filter((e) => e.userId === user.id)
  const notifications = (db.notifications || []).filter((n) => n.userId === user.id)
  const satisfactionRatings = (db.satisfactionRatings || []).filter((s) => s.userId === user.id)
  const auditTrail = (db.auditLogs || []).filter(
    (l) => l.actorId === user.id || l.targetId === user.id,
  )

  if (String(format || 'json').toLowerCase() === 'csv') {
    const rows = records.map((r) => [
      'subject-access',
      r.date,
      r.campus || user.campus,
      user.programme || '—',
      user.studentRef || user.id,
      user.name,
      user.email,
      r.status,
      r.in || '—',
      r.out || '—',
      r.in && r.out ? durationLabel(r.in, r.out) : '—',
      r.method || '—',
      r.reason || r.note || '',
      watermark,
    ])
    const csv = stringify(rows, { header: true, columns: REPORT_CSV_COLUMNS })
    return {
      format: 'csv',
      contentType: 'text/csv; charset=utf-8',
      filename: `ias-subject-data-${user.id}-${isoDate(now)}.csv`,
      watermark,
      body: csv,
    }
  }

  return {
    format: 'json',
    contentType: 'application/json',
    filename: `ias-subject-data-${user.id}-${isoDate(now)}.json`,
    watermark,
    body: {
      exportedAt,
      watermark,
      privacyNoticeVersion: db.systemConfig?.privacyNoticeVersion || 'v1.0',
      subject: sanitizedUser,
      scheduleVersions,
      records,
      requests,
      checkEvents,
      notifications,
      satisfactionRatings,
      auditTrail,
    },
  }
}
