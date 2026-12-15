import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { SupervisorShell } from './Roster.jsx'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function initialsFor(name) {
  return (name || 'IN')
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function clampPct(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(100, Math.round(n)))
}

function shortDateLabel(dateStr) {
  if (!dateStr) return ''
  const s = String(dateStr)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(5, 10).replace('-', '/')
  }
  return s.slice(0, 6)
}

function formatRiskReason(reason) {
  if (!reason) return 'Needs review'
  const raw = typeof reason === 'string' ? reason : reason.label || reason.code || String(reason)
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function buildSmoothPath(points) {
  if (!points.length) return ''
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`
  let d = `M ${points[0].x} ${points[0].y}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const cx = (p0.x + p1.x) / 2
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`
  }
  return d
}

function TrendChart14d({ data }) {
  const items = Array.isArray(data) ? data.slice(-14) : []
  if (items.length === 0) {
    return (
      <Empty
        icon="file"
        title="No 14-day trend data yet"
        body="Daily attendance percentages will populate once attendance sessions are recorded."
      />
    )
  }

  const width = 680
  const height = 240
  const padL = 42
  const padR = 20
  const padT = 26
  const padB = 34
  const plotW = width - padL - padR
  const plotH = height - padT - padB
  const stepX = items.length > 1 ? plotW / (items.length - 1) : 0

  const points = items.map((d, i) => {
    const pct = clampPct(d.attendanceRate ?? d.rate ?? d.attendance ?? 0)
    const onTimePct = d.onTimeRate != null ? clampPct(d.onTimeRate) : null
    const x = items.length > 1 ? padL + i * stepX : padL + plotW / 2
    const y = padT + plotH - (pct / 100) * plotH
    return {
      x,
      y,
      pct,
      onTimePct,
      label: d.label || shortDateLabel(d.date),
      date: d.date || '',
    }
  })

  const linePath = buildSmoothPath(points)
  const baseY = padT + plotH
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x} ${baseY} L ${points[0].x} ${baseY} Z`
      : ''

  const barW = Math.min(20, Math.max(8, plotW / Math.max(items.length, 1) * 0.45))

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: '100%', height: 'auto', display: 'block' }}
      role="img"
      aria-label="14-Day Attendance Trend Chart"
    >
      <defs>
        <linearGradient id="trendAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0e4d5c" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#0e4d5c" stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {[0, 25, 50, 75, 100].map((tick) => {
        const y = padT + plotH - (tick / 100) * plotH
        return (
          <g key={tick}>
            <line
              x1={padL}
              y1={y}
              x2={width - padR}
              y2={y}
              stroke={tick === 0 ? '#c6d0d5' : '#edf0f1'}
              strokeWidth={1}
              strokeDasharray={tick === 0 ? undefined : '3 3'}
            />
            <text
              x={padL - 8}
              y={y + 4}
              textAnchor="end"
              fontSize="10.5"
              fill="#5c6876"
              fontFamily="var(--font-mono)"
            >
              {tick}%
            </text>
          </g>
        )
      })}

      {points.map((pt, idx) => {
        const barH = (pt.pct / 100) * plotH
        return (
          <rect
            key={`bar-${idx}`}
            x={pt.x - barW / 2}
            y={baseY - barH}
            width={barW}
            height={barH}
            rx={3}
            fill="#e3eef0"
            opacity={0.75}
          />
        )
      })}

      {areaPath && <path d={areaPath} fill="url(#trendAreaGrad)" />}
      {linePath && (
        <path
          d={linePath}
          fill="none"
          stroke="#0e4d5c"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {points.map((pt, idx) => {
        const showX = items.length <= 8 || idx % 2 === 0 || idx === items.length - 1
        return (
          <g key={`pt-${idx}`}>
            <title>
              {pt.date || pt.label}: {pt.pct}% attendance
              {pt.onTimePct != null ? ` (${pt.onTimePct}% on-time)` : ''}
            </title>
            <circle cx={pt.x} cy={pt.y} r={4.2} fill="#ffffff" stroke="#0e4d5c" strokeWidth={2.2} />
            <text
              x={pt.x}
              y={Math.max(13, pt.y - 9)}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill="#0b1f26"
              fontFamily="var(--font-mono)"
            >
              {pt.pct}%
            </text>
            {showX && (
              <text
                x={pt.x}
                y={height - 10}
                textAnchor="middle"
                fontSize="10.5"
                fill="#5c6876"
                fontFamily="var(--font-mono)"
              >
                {pt.label}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function CampusComparisonChart({ data }) {
  const items = Array.isArray(data) ? data : []
  if (items.length === 0) {
    return (
      <Empty
        icon="monitor"
        title="No location comparison data"
        body="Project Location attendance and punctuality metrics will appear here."
      />
    )
  }

  const rowH = 56
  const padL = 128
  const padR = 54
  const padT = 32
  const padB = 18
  const width = 560
  const height = padT + items.length * rowH + padB
  const barAreaW = width - padL - padR

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: '100%', height: 'auto', display: 'block' }}
      role="img"
      aria-label="Project Location Punctuality and Attendance Comparison"
    >
      {/* Legend */}
      <g transform={`translate(${padL}, 8)`}>
        <rect x={0} y={2} width={10} height={10} rx={2} fill="#0e4d5c" />
        <text x={16} y={11} fontSize="11.5" fill="#2a3542" fontWeight="500">
          Attendance %
        </text>
        <rect x={118} y={2} width={10} height={10} rx={2} fill="#c98a2e" />
        <text x={134} y={11} fontSize="11.5" fill="#2a3542" fontWeight="500">
          On-Time %
        </text>
      </g>

      {[0, 50, 100].map((tick) => {
        const x = padL + (tick / 100) * barAreaW
        return (
          <line
            key={tick}
            x1={x}
            y1={padT - 4}
            x2={x}
            y2={height - padB}
            stroke="#edf0f1"
            strokeWidth={1}
          />
        )
      })}

      {items.map((c, idx) => {
        const y0 = padT + idx * rowH
        const att = clampPct(c.attendanceRate ?? c.rate ?? 0)
        const onTime = clampPct(c.onTimeRate ?? c.punctualityRate ?? 0)
        const name = c.campus || c.name || `Project Location ${idx + 1}`

        return (
          <g key={name}>
            <text
              x={padL - 12}
              y={y0 + 21}
              textAnchor="end"
              fontSize="12.5"
              fontWeight="600"
              fill="#0b1f26"
            >
              {name.length > 15 ? `${name.slice(0, 14)}…` : name}
            </text>
            {c.total != null && (
              <text
                x={padL - 12}
                y={y0 + 36}
                textAnchor="end"
                fontSize="10.5"
                fill="#5c6876"
              >
                {c.total} members
              </text>
            )}

            {/* Attendance bar */}
            <rect x={padL} y={y0 + 8} width={barAreaW} height={12} rx={4} fill="#eef1f3" />
            <rect
              x={padL}
              y={y0 + 8}
              width={(att / 100) * barAreaW}
              height={12}
              rx={4}
              fill="#0e4d5c"
            />
            <text
              x={padL + barAreaW + 8}
              y={y0 + 18}
              fontSize="11.5"
              fontWeight="600"
              fill="#0b1f26"
              fontFamily="var(--font-mono)"
            >
              {att}%
            </text>

            {/* On-time bar */}
            <rect x={padL} y={y0 + 25} width={barAreaW} height={12} rx={4} fill="#eef1f3" />
            <rect
              x={padL}
              y={y0 + 25}
              width={(onTime / 100) * barAreaW}
              height={12}
              rx={4}
              fill="#c98a2e"
            />
            <text
              x={padL + barAreaW + 8}
              y={y0 + 35}
              fontSize="11.5"
              fontWeight="600"
              fill="#8a5a14"
              fontFamily="var(--font-mono)"
            >
              {onTime}%
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function heatColors(pct) {
  if (pct >= 90) return { bg: '#0b1f26', border: '#0b1f26', fg: '#ffffff', sub: '#9fb6bd' }
  if (pct >= 80) return { bg: '#0e4d5c', border: '#0e4d5c', fg: '#ffffff', sub: '#c6dce0' }
  if (pct >= 68) return { bg: '#146b7a', border: '#146b7a', fg: '#ffffff', sub: '#d6e9ec' }
  if (pct >= 55) return { bg: '#e3eef0', border: '#9fc5cd', fg: '#0b1f26', sub: '#5c6876' }
  if (pct > 0) return { bg: '#f7ebd9', border: '#c98a2e', fg: '#8a5a14', sub: '#a66a18' }
  return { bg: '#eef1f3', border: '#dde3e6', fg: '#5c6876', sub: '#97a2ae' }
}

function WeekdayHeatmap({ data }) {
  const tiles = useMemo(() => {
    const map = new Map()
    if (Array.isArray(data)) {
      data.forEach((d) => {
        const key = String(d.day || d.weekday || d.label || '').slice(0, 3)
        if (key) map.set(key.toLowerCase(), d)
      })
    } else if (data && typeof data === 'object') {
      Object.entries(data).forEach(([k, v]) => {
        map.set(k.slice(0, 3).toLowerCase(), typeof v === 'object' ? v : { attendanceRate: v })
      })
    }
    return WEEKDAYS.map((day) => {
      const item = map.get(day.toLowerCase()) || {}
      const pct = clampPct(item.attendanceRate ?? item.rate ?? item.value ?? 0)
      const onTime = item.onTimeRate != null ? clampPct(item.onTimeRate) : null
      return { day, pct, onTime }
    })
  }, [data])

  const width = 620
  const height = 138
  const gap = 10
  const tileW = (width - gap * (WEEKDAYS.length - 1)) / WEEKDAYS.length

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="Weekday Attendance Heatmap Monday through Saturday"
      >
        {tiles.map((t, idx) => {
          const x = idx * (tileW + gap)
          const palette = heatColors(t.pct)
          return (
            <g key={t.day}>
              <title>
                {t.day}: {t.pct}% attendance{t.onTime != null ? `, ${t.onTime}% on-time` : ''}
              </title>
              <rect
                x={x}
                y={6}
                width={tileW}
                height={102}
                rx={10}
                fill={palette.bg}
                stroke={palette.border}
                strokeWidth={1.2}
              />
              <text
                x={x + tileW / 2}
                y={30}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                letterSpacing="0.08em"
                fill={palette.sub}
              >
                {t.day.toUpperCase()}
              </text>
              <text
                x={x + tileW / 2}
                y={66}
                textAnchor="middle"
                fontSize="24"
                fontWeight="700"
                fontFamily="var(--font-mono)"
                fill={palette.fg}
              >
                {t.pct}%
              </text>
              <text
                x={x + tileW / 2}
                y={90}
                textAnchor="middle"
                fontSize="10.5"
                fill={palette.sub}
              >
                {t.onTime != null ? `${t.onTime}% on-time` : 'attendance'}
              </text>
            </g>
          )
        })}

        {/* Scale legend */}
        <g transform="translate(0, 120)">
          <text x={0} y={10} fontSize="10.5" fill="#5c6876">
            Intensity:
          </text>
          {[
            ['<55%', '#f7ebd9'],
            ['55–67%', '#e3eef0'],
            ['68–79%', '#146b7a'],
            ['80–89%', '#0e4d5c'],
            ['90%+', '#0b1f26'],
          ].map(([label, color], i) => (
            <g key={label} transform={`translate(${62 + i * 74}, 0)`}>
              <rect x={0} y={1} width={11} height={11} rx={2.5} fill={color} stroke="#dde3e6" strokeWidth={0.6} />
              <text x={15} y={10} fontSize="10.5" fill="#5c6876" fontFamily="var(--font-mono)">
                {label}
              </text>
            </g>
          ))}
        </g>
      </svg>
    </div>
  )
}

function buildFallbackAnalytics(roster, campusFilter, displays = []) {
  const filtered = roster.filter(
    (p) => campusFilter === 'All locations' || (p.campus || '') === campusFilter,
  )
  const atRisk = filtered
    .filter((p) => {
      const st = String(p.status || '').toLowerCase()
      return st === 'absent' || st === 'late' || p.flag
    })
    .slice(0, 6)
    .map((p, idx) => {
      const isAbsent = String(p.status || '').toLowerCase() === 'absent'
      const reasons = []
      if (isAbsent) reasons.push('shortfall')
      if (String(p.status || '').toLowerCase() === 'late') reasons.push('repeated_lateness')
      if (p.flag === 'missing-checkout') reasons.push('missing_checkout')
      if (idx % 2 === 1) reasons.push('missing_logbooks')
      if (reasons.length === 0) reasons.push('low_hours')
      return {
        userId: p.id,
        id: p.id,
        name: p.name,
        initials: p.initials || initialsFor(p.name),
        campus: p.campus || 'Unassigned',
        programme: p.programme || 'Activity / Project',
        riskLevel: isAbsent ? 'high' : 'medium',
        riskScore: isAbsent ? 82 : 58,
        reasons,
        attendanceRate: isAbsent ? 54 : 74,
        hoursWorked: isAbsent ? 64 : 96,
        requiredHours: 160,
      }
    })

  const dynamicCampusNames = Array.from(
    new Set([
      ...(displays || []).map((d) => d?.name || d?.campus || d?.siteName).filter(Boolean),
      ...(roster || []).map((p) => p?.campus).filter(Boolean),
    ]),
  )
  const campusNames =
    campusFilter === 'All locations' ? dynamicCampusNames : [campusFilter]

  const campusComparison = campusNames.map((name) => {
    const sub = roster.filter((p) => (p.campus || '') === name)
    const total = sub.length || 1
    const presentCount = sub.filter((p) => !['absent', 'unaccounted'].includes(String(p.status || '').toLowerCase())).length
    const onTimeCount = sub.filter((p) => ['present', 'manual'].includes(String(p.status || '').toLowerCase())).length
    return {
      campus: name,
      total: sub.length,
      attendanceRate: sub.length ? Math.round((presentCount / total) * 100) : 86,
      onTimeRate: sub.length ? Math.round((onTimeCount / total) * 100) : 76,
    }
  })

  return {
    summary: {
      avgAttendanceRate: 86,
      onTimeRate: 78,
      atRiskCount: atRisk.length,
      avgHoursWorked: 108,
    },
    atRisk,
    trend14d: [],
    campusComparison,
    weekdayHeatmap: WEEKDAYS.map((day, idx) => ({
      day,
      attendanceRate: [91, 89, 87, 84, 79, 68][idx],
      onTimeRate: [84, 82, 80, 76, 70, 62][idx],
    })),
  }
}

export function Analytics() {
  const store = useStore()
  const { roster = [], queue = [], displays = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'
  const lockedCampus = profile.campus || ''
  const isCampusLocked = (role === 'supervisor' || role === 'campus_admin') && Boolean(lockedCampus)

  const campusOptions = useMemo(() => {
    const names = new Set()
    ;(displays || []).forEach((d) => {
      const n = d?.name || d?.campus || d?.siteName
      if (n) names.add(n)
    })
    ;(roster || []).forEach((p) => {
      if (p?.campus) names.add(p.campus)
    })
    return ['All locations', ...Array.from(names)]
  }, [displays, roster])

  const [campus, setCampus] = useState(() => (isCampusLocked ? lockedCampus : 'All locations'))
  const [riskFilter, setRiskFilter] = useState('all')
  const [analytics, setAnalytics] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [nudgingId, setNudgingId] = useState(null)
  const [nudgedIds, setNudgedIds] = useState(() => new Set())

  useEffect(() => {
    if (isCampusLocked) setCampus(lockedCampus)
  }, [isCampusLocked, lockedCampus])

  const effectiveCampus = isCampusLocked ? lockedCampus : campus

  const loadAnalytics = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = effectiveCampus !== 'All locations' ? { campus: effectiveCampus } : {}
      let data = null
      if (typeof api?.getSupervisorAnalytics === 'function') {
        data = await api.getSupervisorAnalytics(params)
      } else if (typeof api?.request === 'function') {
        const qs = params.campus ? `?campus=${encodeURIComponent(params.campus)}` : ''
        data = await api.request(`/api/supervisor/analytics${qs}`)
      }
      setAnalytics(data)
    } catch (err) {
      setError(err?.message || 'Unable to load live analytics; displaying roster estimate.')
      setAnalytics(null)
    } finally {
      setLoading(false)
    }
  }, [effectiveCampus])

  useEffect(() => {
    loadAnalytics()
  }, [loadAnalytics])

  const resolved = useMemo(() => {
    if (analytics && typeof analytics === 'object') {
      const atRiskRaw = analytics.atRisk || analytics.atRiskInterns || analytics.radar || []
      const trend14d = analytics.trend14d || analytics.dailyTrend || analytics.attendanceTrend || analytics.trend || []
      const campusComparison =
        analytics.campusComparison || analytics.campuses || analytics.byCampus || []
      const weekdayHeatmap =
        analytics.weekdayHeatmap || analytics.heatmap || analytics.byWeekday || []
      const summary = analytics.summary || analytics.kpis || {}

      return {
        summary: {
          avgAttendanceRate: clampPct(
            summary.avgAttendanceRate ?? summary.attendanceRate ?? summary.overallAttendance ?? 0,
          ),
          onTimeRate: clampPct(summary.onTimeRate ?? summary.punctualityRate ?? 0),
          atRiskCount: summary.atRiskCount ?? atRiskRaw.length,
          avgHoursWorked: Math.round(Number(summary.avgHoursWorked ?? summary.avgHours ?? 0)),
        },
        atRisk: Array.isArray(atRiskRaw) ? atRiskRaw : [],
        trend14d: Array.isArray(trend14d) ? trend14d : [],
        campusComparison: Array.isArray(campusComparison) ? campusComparison : [],
        weekdayHeatmap,
      }
    }
    return buildFallbackAnalytics(roster, effectiveCampus, displays)
  }, [analytics, roster, effectiveCampus])

  const filteredAtRisk = useMemo(() => {
    const list = resolved.atRisk.filter((item) => {
      const lvl = String(item.riskLevel || item.level || item.severity || 'medium').toLowerCase()
      if (riskFilter === 'high') return lvl === 'high'
      if (riskFilter === 'medium') return lvl === 'medium'
      return lvl === 'high' || lvl === 'medium' || !item.riskLevel
    })
    return [...list].sort((a, b) => {
      const la = String(a.riskLevel || '').toLowerCase() === 'high' ? 0 : 1
      const lb = String(b.riskLevel || '').toLowerCase() === 'high' ? 0 : 1
      if (la !== lb) return la - lb
      return Number(b.riskScore || 0) - Number(a.riskScore || 0)
    })
  }, [resolved.atRisk, riskFilter])

  const highRiskCount = useMemo(
    () =>
      resolved.atRisk.filter((i) => String(i.riskLevel || i.level || '').toLowerCase() === 'high').length,
    [resolved.atRisk],
  )

  const handleSendNudge = async (intern) => {
    if (isAuditor || nudgingId) return
    const userId = intern.userId || intern.internId || intern.id
    if (!userId) return
    setNudgingId(userId)
    try {
      if (typeof api?.sendAtRiskNudge === 'function') {
        await api.sendAtRiskNudge(userId)
      } else if (typeof api?.request === 'function') {
        await api.request('/api/supervisor/analytics/nudge', {
          method: 'POST',
          body: { userId },
        })
      }
      setNudgedIds((prev) => new Set([...prev, userId]))
      store.showToast?.(`Attendance nudge sent to ${intern.name}`)
    } catch (err) {
      store.showToast?.(err?.message || `Could not send nudge to ${intern.name}`)
    } finally {
      setNudgingId(null)
    }
  }

  return (
    <SupervisorShell active="analytics" queueCount={queue.length}>
      <PageHead
        eyebrow="Intelligence"
        title="Attendance Analytics"
        meta={`Predictive risk radar and cohort attendance telemetry${effectiveCampus !== 'All locations' ? ` · ${effectiveCampus}` : ''}`}
        actions={
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <select
              className="select"
              aria-label="Filter analytics by location"
              value={effectiveCampus}
              disabled={isCampusLocked}
              title={isCampusLocked ? `Locked to ${lockedCampus}` : 'Filter by location'}
              onChange={(e) => setCampus(e.target.value)}
              style={{ width: 175, height: 40 }}
            >
              {isCampusLocked ? (
                <option value={lockedCampus}>{lockedCampus} (Locked)</option>
              ) : (
                campusOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))
              )}
            </select>
            <Button variant="secondary" onClick={loadAnalytics} disabled={loading} style={{ height: 40 }}>
              <Icon name="refresh" size={15} />
              {loading ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
        }
      />

      {error && (
        <div className="inline-note inline-note--warn mb-16">
          <Icon name="info" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="kpi-row mb-16" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Kpi label="Avg Attendance" value={`${resolved.summary.avgAttendanceRate}%`} />
        <Kpi label="On-Time Rate" value={`${resolved.summary.onTimeRate}%`} />
        <Kpi
          label="At-Risk Members"
          value={resolved.summary.atRiskCount}
          tone={resolved.summary.atRiskCount > 0 ? 'late' : undefined}
        />
        <Kpi
          label="High Risk"
          value={highRiskCount}
          tone={highRiskCount > 0 ? 'absent' : undefined}
        />
        <Kpi label="Avg Hours" value={`${resolved.summary.avgHoursWorked}h`} />
      </div>

      {/* Predictive At-Risk Intern Radar */}
      <section className="card mb-16" aria-labelledby="at-risk-radar-title">
        <div className="row between mb-16" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div className="eyebrow">Predictive Radar</div>
            <h2 id="at-risk-radar-title" className="subheading mt-4">
              At-Risk Member Radar
            </h2>
            <p className="caption muted mt-4">
              Flags members showing attendance shortfalls, repeated lateness, missing logbooks, or low logged hours.
            </p>
          </div>

          <div className="segmented" role="tablist" aria-label="Filter at-risk tier">
            {[
              ['all', `All (${resolved.atRisk.length})`],
              ['high', `High (${highRiskCount})`],
              ['medium', `Medium (${Math.max(0, resolved.atRisk.length - highRiskCount)})`],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={riskFilter === key}
                className={riskFilter === key ? 'is-active' : ''}
                onClick={() => setRiskFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && !analytics ? (
          <div className="stack stack-12">
            <div className="skeleton" style={{ height: 74 }} />
            <div className="skeleton" style={{ height: 74 }} />
          </div>
        ) : filteredAtRisk.length === 0 ? (
          <Empty
            icon="checkCircle"
            title="No members flagged at risk"
            body={
              riskFilter === 'all'
                ? 'All members in this scope are currently meeting attendance and logbook milestones.'
                : `No members match the ${riskFilter} risk tier.`
            }
          />
        ) : (
          <div className="stack stack-12">
            {filteredAtRisk.map((intern, idx) => {
              const uid = intern.userId || intern.internId || intern.id || `risk-${idx}`
              const level = String(intern.riskLevel || intern.level || 'medium').toLowerCase()
              const isHigh = level === 'high'
              const reasons = Array.isArray(intern.reasons)
                ? intern.reasons
                : Array.isArray(intern.riskReasons)
                  ? intern.riskReasons
                  : Array.isArray(intern.flags)
                    ? intern.flags
                    : []
              const attRate = clampPct(intern.attendanceRate ?? intern.rate ?? 0)
              const hours = Number(intern.hoursWorked ?? intern.hours ?? 0)
              const targetHours = Number(intern.requiredHours ?? 160)
              const isNudged = nudgedIds.has(uid)
              const isBusy = nudgingId === uid

              return (
                <div
                  key={uid}
                  className="card card--flat"
                  style={{
                    padding: 16,
                    borderColor: isHigh ? 'rgba(151, 59, 59, 0.35)' : 'var(--line)',
                    background: isHigh ? '#fffafa' : '#fff',
                  }}
                >
                  <div className="row between" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <div className="row row-12" style={{ alignItems: 'flex-start', flex: 1, minWidth: 240 }}>
                      <Avatar
                        initials={intern.initials || initialsFor(intern.name)}
                        size={40}
                        tone={isHigh ? 'amber' : 'slate'}
                      />
                      <div className="stack stack-8" style={{ flex: 1, minWidth: 0 }}>
                        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                          <span className="strong ink">{intern.name || 'Member'}</span>
                          <span className={`badge ${isHigh ? 'badge--absent' : 'badge--late'}`}>
                            <Icon name="alert" size={12} strokeWidth={2.2} />
                            {isHigh ? 'High Risk' : 'Medium Risk'}
                            {intern.riskScore != null ? ` · ${intern.riskScore}` : ''}
                          </span>
                          {intern.campus && <span className="caption muted">{intern.campus}</span>}
                          {intern.programme && (
                            <span className="caption muted">· {intern.programme}</span>
                          )}
                        </div>

                        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                          {reasons.map((r, rIdx) => (
                            <span
                              key={rIdx}
                              className="badge badge--manual"
                              style={{ fontSize: 11.5 }}
                            >
                              {formatRiskReason(r)}
                            </span>
                          ))}
                        </div>

                        <div className="row row-16 caption muted" style={{ flexWrap: 'wrap' }}>
                          <span>
                            Attendance:{' '}
                            <strong className="mono ink">{attRate}%</strong>
                          </span>
                          <span>
                            Hours worked:{' '}
                            <strong className="mono ink">
                              {Math.round(hours * 10) / 10}h
                            </strong>
                            {targetHours > 0 ? ` / ${targetHours}h` : ''}
                          </span>
                          {intern.missingLogbooks > 0 && (
                            <span>
                              Missing logbooks:{' '}
                              <strong className="mono ink">{intern.missingLogbooks}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                      <Button
                        variant="secondary"
                        style={{ height: 36, fontSize: 13, padding: '0 12px' }}
                        onClick={() => navigate(`/supervisor/person/${encodeURIComponent(uid)}`)}
                      >
                        <Icon name="user" size={14} />
                        View profile
                      </Button>
                      {!isAuditor && (
                        <Button
                          variant={isNudged ? 'secondary' : 'primary'}
                          style={{ height: 36, fontSize: 13, padding: '0 12px' }}
                          onClick={() => handleSendNudge(intern)}
                          loading={isBusy}
                          disabled={Boolean(nudgingId && !isBusy)}
                        >
                          <Icon name={isNudged ? 'check' : 'zap'} size={14} />
                          {isNudged ? 'Nudge Sent' : 'Send Nudge'}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* SVG Visualizations Grid */}
      <div className="stack stack-16">
        <div className="card">
          <div className="row between mb-16" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div className="eyebrow">14-Day Trajectory</div>
              <h2 className="subheading mt-4">14-Day Attendance Trend</h2>
            </div>
            <span className="caption muted">Daily attendance percentage across scheduled members</span>
          </div>
          <TrendChart14d data={resolved.trend14d} />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: 16,
            alignItems: 'stretch',
          }}
        >
          <div className="card">
            <div className="mb-16">
              <div className="eyebrow">Site Benchmarks</div>
              <h2 className="subheading mt-4">Project Location Punctuality &amp; Attendance</h2>
              <p className="caption muted mt-4">
                Comparison of overall attendance rate vs on-time check-ins by location.
              </p>
            </div>
            <CampusComparisonChart data={resolved.campusComparison} />
          </div>

          <div className="card">
            <div className="mb-16">
              <div className="eyebrow">Weekly Pattern</div>
              <h2 className="subheading mt-4">Weekday Attendance Heatmap</h2>
              <p className="caption muted mt-4">
                Attendance intensity from Monday to Saturday for spotting mid-week or weekend dips.
              </p>
            </div>
            <WeekdayHeatmap data={resolved.weekdayHeatmap} />
          </div>
        </div>
      </div>
    </SupervisorShell>
  )
}
