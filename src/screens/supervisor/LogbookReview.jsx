import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Field, Kpi, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { SupervisorShell } from './Roster.jsx'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const STATUS_TABS = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'approved', label: 'Approved' },
  { key: 'needs_revision', label: 'Needs Revision' },
  { key: 'all', label: 'All' },
]

function initialsFor(name) {
  return (name || 'IN')
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function normLogbookStatus(raw) {
  const s = String(raw || 'submitted').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (s === 'approved' || s === 'signed_off') return 'approved'
  if (s === 'needs_revision' || s === 'revision_requested' || s === 'revision' || s === 'rejected') {
    return 'needs_revision'
  }
  return 'submitted'
}

function statusMeta(status) {
  const norm = normLogbookStatus(status)
  if (norm === 'approved') return { badge: 'present', label: 'Approved' }
  if (norm === 'needs_revision') return { badge: 'absent', label: 'Needs Revision' }
  return { badge: 'held', label: 'Submitted' }
}

function extractSkills(entry) {
  const raw = entry.skills || entry.skillTags || entry.tags || []
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean)
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return []
}

export function LogbookReview() {
  const store = useStore()
  const { queue = [], displays = [] } = store
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'
  const lockedCampus = profile.campus || ''
  const isCampusLocked = (role === 'supervisor' || role === 'campus_admin') && Boolean(lockedCampus)

  const [statusTab, setStatusTab] = useState('submitted')
  const [campus, setCampus] = useState(() => (isCampusLocked ? lockedCampus : 'All locations'))
  const [query, setQuery] = useState('')
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [busyId, setBusyId] = useState(null)

  // Per-entry revision drawer & feedback state
  const [revisionOpenId, setRevisionOpenId] = useState(null)
  const [feedbackDrafts, setFeedbackDrafts] = useState({})
  const [feedbackError, setFeedbackError] = useState('')

  useEffect(() => {
    if (isCampusLocked) setCampus(lockedCampus)
  }, [isCampusLocked, lockedCampus])

  const effectiveCampus = isCampusLocked ? lockedCampus : campus

  const loadLogbooks = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = {}
      if (effectiveCampus !== 'All locations') params.campus = effectiveCampus
      let data = null
      if (typeof api?.getSupervisorLogbooks === 'function') {
        data = await api.getSupervisorLogbooks(params)
      } else if (typeof api?.request === 'function') {
        const qs = params.campus ? `?campus=${encodeURIComponent(params.campus)}` : ''
        data = await api.request(`/api/supervisor/logbooks${qs}`)
      }
      const list = Array.isArray(data)
        ? data
        : data?.logbooks || data?.entries || data?.items || []
      setEntries(list)
    } catch (err) {
      setError(err?.message || 'Unable to load logbook submissions.')
      setEntries([])
    } finally {
      setLoading(false)
    }
  }, [effectiveCampus])

  useEffect(() => {
    loadLogbooks()
  }, [loadLogbooks])

  const campusOptions = useMemo(() => {
    const names = new Set()
    ;(displays || []).forEach((d) => {
      const n = d?.name || d?.campus || d?.siteName
      if (n) names.add(n)
    })
    ;(entries || []).forEach((entry) => {
      const n = entry?.campus || entry?.siteName
      if (n) names.add(n)
    })
    return ['All locations', ...Array.from(names)]
  }, [displays, entries])

  const campusFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((entry) => {
      const entryCampus = entry.campus || entry.siteName || ''
      if (effectiveCampus !== 'All locations' && entryCampus !== effectiveCampus) return false
      if (!q) return true
      const skills = extractSkills(entry).join(' ')
      const hay = `${entry.internName || entry.name || ''} ${entry.title || ''} ${entry.summary || ''} ${skills} ${entryCampus}`.toLowerCase()
      return hay.includes(q)
    })
  }, [entries, effectiveCampus, query])

  const counts = useMemo(() => {
    const c = { submitted: 0, approved: 0, needs_revision: 0, all: campusFiltered.length }
    campusFiltered.forEach((e) => {
      const st = normLogbookStatus(e.status)
      c[st] = (c[st] || 0) + 1
    })
    return c
  }, [campusFiltered])

  const visibleEntries = useMemo(() => {
    if (statusTab === 'all') return campusFiltered
    return campusFiltered.filter((e) => normLogbookStatus(e.status) === statusTab)
  }, [campusFiltered, statusTab])

  const handleBulkApprove = async () => {
    if (isAuditor || bulkBusy || counts.submitted === 0) return
    setBulkBusy(true)
    try {
      const pendingIds = campusFiltered
        .filter((e) => normLogbookStatus(e.status) === 'submitted')
        .map((e) => e.id)
      if (typeof api?.bulkApproveLogbooks === 'function') {
        await api.bulkApproveLogbooks(pendingIds)
      } else if (typeof api?.request === 'function') {
        await api.request('/api/supervisor/logbooks/bulk-approve', {
          method: 'POST',
          body: { ids: pendingIds },
        })
      }
      store.showToast?.(`Approved ${counts.submitted} pending logbook${counts.submitted === 1 ? '' : 's'}`)
      await loadLogbooks()
    } catch (err) {
      store.showToast?.(err?.message || 'Bulk approval failed')
    } finally {
      setBulkBusy(false)
    }
  }

  const handleReview = async (entry, decision) => {
    if (isAuditor || busyId) return
    const draft = (feedbackDrafts[entry.id] || '').trim()
    if (decision === 'needs_revision' && !draft) {
      setFeedbackError('Enter revision feedback so the member knows what to update.')
      return
    }
    setBusyId(entry.id)
    setFeedbackError('')
    try {
      const payload = { decision, feedback: draft }
      if (typeof api?.reviewLogbook === 'function') {
        await api.reviewLogbook(entry.id, payload)
      } else if (typeof api?.request === 'function') {
        await api.request(`/api/supervisor/logbooks/${encodeURIComponent(entry.id)}/review`, {
          method: 'POST',
          body: payload,
        })
      }
      setRevisionOpenId(null)
      setFeedbackDrafts((prev) => {
        const next = { ...prev }
        delete next[entry.id]
        return next
      })
      store.showToast?.(
        decision === 'approved'
          ? `Approved logbook for ${entry.internName || entry.name || 'member'}`
          : `Requested revision from ${entry.internName || entry.name || 'member'}`,
      )
      await loadLogbooks()
    } catch (err) {
      store.showToast?.(err?.message || 'Could not save logbook review')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <SupervisorShell active="logbooks" queueCount={queue.length}>
      <PageHead
        eyebrow="Sign-Off Queue"
        title="Logbook Review"
        meta={`Review daily member activity logs, verified skills, and blockers${effectiveCampus !== 'All locations' ? ` · ${effectiveCampus}` : ''}`}
        actions={
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={loadLogbooks} disabled={loading} style={{ height: 40 }}>
              <Icon name="refresh" size={15} />
              Refresh
            </Button>
            {!isAuditor && (
              <Button
                onClick={handleBulkApprove}
                loading={bulkBusy}
                disabled={counts.submitted === 0 || bulkBusy}
                style={{ height: 40 }}
              >
                <Icon name="checkCircle" size={16} />
                Bulk Approve All Pending ({counts.submitted})
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <div className="inline-note inline-note--warn mb-16">
          <Icon name="alert" size={16} />
          <span>{error}</span>
        </div>
      )}

      <div className="kpi-row mb-16" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Kpi label="Pending Sign-Off" value={counts.submitted} tone={counts.submitted > 0 ? 'late' : undefined} />
        <Kpi label="Approved" value={counts.approved} />
        <Kpi label="Needs Revision" value={counts.needs_revision} tone={counts.needs_revision > 0 ? 'absent' : undefined} />
        <Kpi label="Total Logs" value={counts.all} />
      </div>

      {/* Filter bar */}
      <div className="row between mb-16" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div className="segmented" role="tablist" aria-label="Logbook status filter">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={statusTab === t.key}
              className={statusTab === t.key ? 'is-active' : ''}
              onClick={() => setStatusTab(t.key)}
            >
              {t.label} ({counts[t.key] ?? 0})
            </button>
          ))}
        </div>

        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
          <label className="search" style={{ width: 220, height: 40 }}>
            <Icon name="search" size={16} />
            <input
              placeholder="Search member, title, skill…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search logbooks"
            />
          </label>
          <select
            className="select"
            aria-label="Filter logbooks by location"
            value={effectiveCampus}
            disabled={isCampusLocked}
            title={isCampusLocked ? `Locked to ${lockedCampus}` : 'Filter by location'}
            onChange={(e) => setCampus(e.target.value)}
            style={{ width: 170, height: 40 }}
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
        </div>
      </div>

      {loading && entries.length === 0 ? (
        <div className="stack stack-12">
          <div className="skeleton" style={{ height: 148 }} />
          <div className="skeleton" style={{ height: 148 }} />
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="card">
          <Empty
            icon="pen"
            title={statusTab === 'submitted' ? 'All pending logbooks signed off' : 'No logbooks match'}
            body={
              statusTab === 'submitted'
                ? 'New member daily activity logbook submissions will appear here for review.'
                : 'Try switching status tabs or clearing your search filter.'
            }
          />
        </div>
      ) : (
        <div className="stack stack-12">
          {visibleEntries.map((entry) => {
            const internName = entry.internName || entry.name || 'Member'
            const internId = entry.userId || entry.internId
            const entryCampus = entry.campus || entry.siteName || 'Unassigned'
            const hours = entry.hours ?? entry.hoursWorked ?? entry.durationHours
            const skills = extractSkills(entry)
            const meta = statusMeta(entry.status)
            const norm = normLogbookStatus(entry.status)
            const isBusy = busyId === entry.id
            const isRevising = revisionOpenId === entry.id
            const existingFeedback = entry.feedback || entry.supervisorFeedback || ''

            return (
              <article key={entry.id} className="card card--flat stack stack-12">
                {/* Header */}
                <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div className="row row-12" style={{ alignItems: 'center' }}>
                    <Avatar
                      initials={entry.initials || initialsFor(internName)}
                      size={32}
                      tone={norm === 'submitted' ? 'amber' : 'slate'}
                    />
                    <div>
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        {internId ? (
                          <button
                            type="button"
                            className="strong ink link"
                            onClick={() => navigate(`/supervisor/person/${encodeURIComponent(internId)}`)}
                          >
                            {internName}
                          </button>
                        ) : (
                          <span className="strong ink">{internName}</span>
                        )}
                        <Badge status={meta.badge}>{meta.label}</Badge>
                      </div>
                      <div className="caption muted mt-4">
                        {entryCampus}
                        {entry.date ? ` · ${entry.date}` : ''}
                        {hours != null ? ` · ${hours} hrs` : ''}
                      </div>
                    </div>
                  </div>

                  {!isAuditor && norm !== 'approved' && (
                    <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                      <Button
                        variant="primary"
                        style={{ height: 36, fontSize: 13, padding: '0 14px' }}
                        onClick={() => handleReview(entry, 'approved')}
                        loading={isBusy && !isRevising}
                        disabled={Boolean(busyId && !isBusy)}
                      >
                        <Icon name="check" size={14} />
                        Approve
                      </Button>
                      <Button
                        variant="secondary"
                        style={{ height: 36, fontSize: 13, padding: '0 14px' }}
                        onClick={() => {
                          setFeedbackError('')
                          setRevisionOpenId(isRevising ? null : entry.id)
                        }}
                        disabled={Boolean(busyId)}
                      >
                        <Icon name="pen" size={14} />
                        {isRevising ? 'Cancel' : 'Request Revision'}
                      </Button>
                    </div>
                  )}
                </div>

                {/* Title & Summary */}
                <div>
                  <h3 className="strong ink" style={{ fontSize: 16 }}>
                    {entry.title || 'Daily Work Log'}
                  </h3>
                  {entry.summary && (
                    <p className="body mt-4" style={{ fontSize: 14, lineHeight: '21px' }}>
                      {entry.summary}
                    </p>
                  )}
                </div>

                {/* Skills */}
                {skills.length > 0 && (
                  <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                    {skills.map((skill, idx) => (
                      <span
                        key={`${skill}-${idx}`}
                        className="badge"
                        style={{
                          background: 'var(--teal-100)',
                          color: 'var(--teal-600)',
                          fontWeight: 600,
                          fontSize: 11.5,
                        }}
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}

                {/* Learnings & Blockers */}
                {(entry.learnings || entry.blockers) && (
                  <div
                    className="context-block"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                      gap: 12,
                      padding: 12,
                    }}
                  >
                    {entry.learnings && (
                      <div>
                        <div className="eyebrow">Key Learnings</div>
                        <p className="caption ink mt-4" style={{ lineHeight: '18px' }}>
                          {entry.learnings}
                        </p>
                      </div>
                    )}
                    {entry.blockers && (
                      <div>
                        <div className="eyebrow" style={{ color: 'var(--amber-600)' }}>
                          Blockers / Support Needed
                        </div>
                        <p className="caption ink mt-4" style={{ lineHeight: '18px' }}>
                          {entry.blockers}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Existing feedback */}
                {existingFeedback && (
                  <div className="inline-note inline-note--info">
                    <Icon name="info" size={16} />
                    <div>
                      <strong>Supervisor feedback:</strong> {existingFeedback}
                    </div>
                  </div>
                )}

                {/* Inline Request Revision box */}
                {!isAuditor && isRevising && (
                  <div
                    className="card card--paper stack stack-12"
                    style={{ padding: 14, border: '1px solid var(--line-strong)' }}
                  >
                    <Field
                      label="Revision feedback (sent to member)"
                      id={`rev-feedback-${entry.id}`}
                      error={feedbackError}
                    >
                      <textarea
                        id={`rev-feedback-${entry.id}`}
                        className="textarea"
                        placeholder="Specify what details, hours, or blockers need clarification…"
                        value={feedbackDrafts[entry.id] || ''}
                        onChange={(e) => {
                          setFeedbackError('')
                          setFeedbackDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))
                        }}
                      />
                    </Field>
                    <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                      <Button
                        variant="ghost"
                        style={{ height: 36, fontSize: 13 }}
                        onClick={() => {
                          setRevisionOpenId(null)
                          setFeedbackError('')
                        }}
                        disabled={isBusy}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="danger"
                        style={{ height: 36, fontSize: 13 }}
                        onClick={() => handleReview(entry, 'needs_revision')}
                        loading={isBusy}
                      >
                        Send Revision Request
                      </Button>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </SupervisorShell>
  )
}
