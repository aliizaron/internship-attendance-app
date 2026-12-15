import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Empty, Field, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import api from '../lib/api.js'
import { iso, parseISO, shortDate } from '../lib/format.js'

const SKILL_TAGS = [
  'Engineering',
  'Research',
  'Design',
  'Operations',
  'Client Work',
  'Documentation',
  'Testing',
]

const FILTERS = ['All', 'Submitted', 'Approved', 'Needs Revision', 'Draft']

const STATUS_META = {
  submitted: { badge: 'held', icon: 'clock', label: 'Pending Review' },
  approved: { badge: 'present', icon: 'check', label: 'Approved' },
  needs_revision: { badge: 'absent', icon: 'alert', label: 'Needs Revision' },
  draft: { badge: 'manual', icon: 'pen', label: 'Draft' },
}

function normalizeStatus(raw) {
  const s = String(raw || 'draft')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (s === 'pending' || s === 'pending_review' || s === 'submitted') return 'submitted'
  if (s === 'approved' || s === 'signed_off') return 'approved'
  if (s === 'needs_revision' || s === 'revision' || s === 'rejected') return 'needs_revision'
  return 'draft'
}

function formatEntryDate(val) {
  if (!val) return '—'
  if (/^\d{4}-\d{2}-\d{2}/.test(val)) {
    const d = parseISO(val.slice(0, 10))
    if (!Number.isNaN(d.getTime())) return shortDate(d)
  }
  return val
}

function formatHours(h) {
  const n = Number(h || 0)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function getStorageKey(profile) {
  return `ias-logbook-v1-${profile?.id || 'me'}`
}

function readLocalEntries(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeLocalEntries(storageKey, entries) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(entries))
  } catch {
    /* ignore storage errors */
  }
}

export function Logbook() {
  const store = useStore()
  const { now, profile, showToast } = store
  const todayISO = iso(now)
  const storageKey = getStorageKey(profile)

  const [localEntries, setLocalEntries] = useState(() => readLocalEntries(storageKey))
  const [loadingEntries, setLoadingEntries] = useState(false)
  const [filter, setFilter] = useState('All')
  const [composerOpen, setComposerOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState(null)

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true)
    try {
      let fetched = null
      if (typeof store.refreshLogbooks === 'function') {
        fetched = await store.refreshLogbooks()
      } else if (typeof api?.getMyLogbooks === 'function') {
        fetched = await api.getMyLogbooks()
      } else if (typeof api?.request === 'function') {
        fetched = await api.request('/api/me/logbooks')
      }
      const list = Array.isArray(fetched)
        ? fetched
        : fetched?.logbooks || fetched?.entries || fetched?.items || null
      if (Array.isArray(list)) {
        setLocalEntries(list)
        writeLocalEntries(storageKey, list)
      }
    } catch {
      /* fallback to store or localStorage */
      setLocalEntries(readLocalEntries(storageKey))
    } finally {
      setLoadingEntries(false)
    }
  }, [store.refreshLogbooks, storageKey])

  useEffect(() => {
    loadEntries()
  }, [loadEntries])

  useEffect(() => {
    if (Array.isArray(store.logbooks) && store.logbooks.length > 0) {
      setLocalEntries(store.logbooks)
    }
  }, [store.logbooks])

  const entries = useMemo(() => {
    const source =
      Array.isArray(store.logbooks) && store.logbooks.length > 0
        ? store.logbooks
        : localEntries
    return [...source].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
  }, [store.logbooks, localEntries])

  const kpis = useMemo(() => {
    let approved = 0
    let pending = 0
    let hours = 0
    for (const e of entries) {
      const st = normalizeStatus(e.status)
      if (st === 'approved') approved++
      if (st === 'submitted') pending++
      const h = Number(e.hours || 0)
      if (Number.isFinite(h)) hours += h
    }
    const summary = store.logbookSummary
    return {
      total: summary?.total ?? entries.length,
      approved: summary?.approved ?? approved,
      pending: summary?.pending ?? summary?.submitted ?? pending,
      hours: summary?.totalHours ?? summary?.hours ?? hours,
    }
  }, [entries, store.logbookSummary])

  const filteredEntries = useMemo(() => {
    if (filter === 'All') return entries
    const target = normalizeStatus(filter)
    return entries.filter((e) => normalizeStatus(e.status) === target)
  }, [entries, filter])

  const openNewComposer = () => {
    setEditingEntry(null)
    setComposerOpen(true)
  }

  const openEditComposer = (entry) => {
    setEditingEntry(entry)
    setComposerOpen(true)
  }

  const saveEntry = async (payload, existingId) => {
    let saved = null
    let usedBackend = false
    const body = existingId ? { id: existingId, ...payload } : payload

    try {
      if (typeof store.saveLogbook === 'function') {
        saved = await store.saveLogbook(body)
        usedBackend = true
      } else if (typeof api?.saveLogbook === 'function') {
        saved = await api.saveLogbook(body)
        usedBackend = true
      } else if (typeof api?.request === 'function') {
        saved = await api.request('/api/me/logbooks', {
          method: 'POST',
          body,
        })
        usedBackend = true
      }
    } catch (err) {
      if (err?.status && err.status !== 404 && err.status !== 0 && err.code !== 'NETWORK_ERROR') {
        throw err
      }
    }

    const record = saved?.logbook || saved?.entry || saved || {
      id: existingId || `log-${Date.now().toString(36)}`,
      ...payload,
      updatedAt: new Date().toISOString(),
    }

    setLocalEntries((prev) => {
      const exists = prev.some((item) => item.id === record.id)
      const next = exists
        ? prev.map((item) => (item.id === record.id ? { ...item, ...record } : item))
        : [record, ...prev]
      writeLocalEntries(storageKey, next)
      return next
    })

    if (!usedBackend) {
      showToast(
        normalizeStatus(payload.status) === 'submitted'
          ? 'Logbook entry submitted for sign-off'
          : 'Logbook draft saved',
      )
    }
    setComposerOpen(false)
    setEditingEntry(null)
  }

  return (
    <PhoneShell active="logbook">
      <div className="app-header">
        <div className="row row-8">
          <button className="btn btn--icon" onClick={() => navigate('/home')} aria-label="Back">
            <Icon name="arrowLeft" size={20} />
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: 22, lineHeight: '26px' }}>
              Daily Logbook
            </h1>
            <div className="caption muted">Activities, skills &amp; supervisor sign-off</div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--icon"
          onClick={openNewComposer}
          aria-label="New daily entry"
          style={{ background: 'var(--teal-600)', color: '#fff' }}
        >
          <Icon name="plus" size={20} />
        </button>
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 10,
            marginBottom: 16,
          }}
        >
          <div className="kpi" style={{ padding: '12px 14px' }}>
            <div className="kpi__label">Total Entries</div>
            <div className="kpi__value" style={{ fontSize: 22, lineHeight: '28px' }}>
              {kpis.total}
            </div>
          </div>
          <div className="kpi" style={{ padding: '12px 14px' }}>
            <div className="kpi__label">Approved</div>
            <div
              className="kpi__value"
              style={{ fontSize: 22, lineHeight: '28px', color: 'var(--status-present-fg)' }}
            >
              {kpis.approved}
            </div>
          </div>
          <div className="kpi" style={{ padding: '12px 14px' }}>
            <div className="kpi__label">Pending Review</div>
            <div className="kpi__value is-late" style={{ fontSize: 22, lineHeight: '28px' }}>
              {kpis.pending}
            </div>
          </div>
          <div className="kpi" style={{ padding: '12px 14px' }}>
            <div className="kpi__label">Hours Logged</div>
            <div className="kpi__value" style={{ fontSize: 22, lineHeight: '28px' }}>
              {formatHours(kpis.hours)}
              <span className="caption muted" style={{ fontWeight: 500, marginLeft: 4 }}>
                hrs
              </span>
            </div>
          </div>
        </div>

        <Button block onClick={openNewComposer} className="mb-16">
          <Icon name="plus" size={18} />
          New Daily Entry
        </Button>

        <div
          role="tablist"
          aria-label="Filter logbook entries"
          style={{
            display: 'flex',
            gap: 6,
            overflowX: 'auto',
            paddingBottom: 4,
            marginBottom: 16,
            scrollbarWidth: 'none',
          }}
        >
          {FILTERS.map((label) => {
            const active = filter === label
            return (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(label)}
                style={{
                  flex: 'none',
                  height: 32,
                  padding: '0 12px',
                  borderRadius: 999,
                  fontSize: 12.5,
                  fontWeight: active ? 600 : 500,
                  border: active ? '1px solid var(--teal-600)' : '1px solid var(--line-strong)',
                  background: active ? 'var(--teal-600)' : '#fff',
                  color: active ? '#fff' : 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                }}
              >
                {label}
              </button>
            )
          })}
        </div>

        {loadingEntries && entries.length === 0 ? (
          <div className="stack stack-12">
            <div className="skeleton" style={{ height: 112 }} />
            <div className="skeleton" style={{ height: 112 }} />
          </div>
        ) : filteredEntries.length === 0 ? (
          <Empty
            icon="file"
            title={filter === 'All' ? 'No logbook entries yet' : `No ${filter.toLowerCase()} entries`}
            body={
              filter === 'All'
                ? 'Record your daily tasks, hours, and key learnings for supervisor sign-off.'
                : 'Switch filter or create a new daily entry.'
            }
            action={
              filter === 'All' ? (
                <Button variant="secondary" onClick={openNewComposer}>
                  Write first entry
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="stack stack-12">
            {filteredEntries.map((entry) => {
              const st = normalizeStatus(entry.status)
              const meta = STATUS_META[st] || STATUS_META.draft
              const tags = Array.isArray(entry.skills)
                ? entry.skills
                : Array.isArray(entry.skillTags)
                  ? entry.skillTags
                  : []
              const feedback =
                entry.supervisorNote ||
                entry.feedback ||
                entry.revisionNote ||
                entry.signoffNote ||
                entry.decisionReason ||
                ''
              const reviewer = entry.signedOffBy || entry.supervisorName || 'Supervisor'
              const editable = st === 'draft' || st === 'needs_revision'

              return (
                <div className="card card--flat" key={entry.id}>
                  <div className="row between" style={{ gap: 8, marginBottom: 8 }}>
                    <div className="row row-8">
                      <span className="caption muted mono">{formatEntryDate(entry.date)}</span>
                      <span
                        className="caption mono strong"
                        style={{
                          padding: '2px 7px',
                          borderRadius: 4,
                          background: 'var(--paper)',
                          color: 'var(--ink-900)',
                          border: '1px solid var(--line)',
                        }}
                      >
                        {formatHours(entry.hours)} hrs
                      </span>
                    </div>
                    <span className={`badge badge--${meta.badge}`}>
                      <Icon name={meta.icon} size={12} strokeWidth={2.2} />
                      {meta.label}
                    </span>
                  </div>

                  <div className="subheading" style={{ fontSize: 16, lineHeight: '22px' }}>
                    {entry.title}
                  </div>

                  {entry.tasks && (
                    <p
                      className="body muted mt-4"
                      style={{ fontSize: 14, lineHeight: '20px', whiteSpace: 'pre-line' }}
                    >
                      {entry.tasks}
                    </p>
                  )}

                  {tags.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 6,
                        marginTop: 10,
                      }}
                    >
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          style={{
                            fontSize: 11,
                            lineHeight: '16px',
                            fontWeight: 600,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: 'var(--teal-100)',
                            color: 'var(--teal-600)',
                          }}
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {(entry.learnings || entry.takeaway || entry.blockers) && (
                    <div className="context-block mt-12" style={{ padding: 12, gap: 6 }}>
                      {(entry.learnings || entry.takeaway) && (
                        <div className="caption" style={{ color: 'var(--ink-900)', lineHeight: '18px' }}>
                          <strong>Key takeaway:</strong> {entry.learnings || entry.takeaway}
                        </div>
                      )}
                      {entry.blockers && (
                        <div className="caption muted" style={{ lineHeight: '18px' }}>
                          <strong>Blockers:</strong> {entry.blockers}
                        </div>
                      )}
                    </div>
                  )}

                  {(feedback || (st === 'approved' && entry.signedOffAt)) && (
                    <div
                      className={`inline-note mt-12 ${
                        st === 'needs_revision'
                          ? 'inline-note--error'
                          : st === 'approved'
                            ? 'inline-note--info'
                            : 'inline-note--warn'
                      }`}
                    >
                      <Icon name={st === 'needs_revision' ? 'alert' : 'info'} size={15} />
                      <span>
                        <strong>
                          {st === 'needs_revision' ? 'Revision Feedback' : `${reviewer} Sign-off`}:
                        </strong>{' '}
                        {feedback || 'Verified and signed off.'}
                      </span>
                    </div>
                  )}

                  {editable && (
                    <div className="row between mt-12" style={{ justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => openEditComposer(entry)}
                      >
                        {st === 'needs_revision' ? 'Revise & resubmit' : 'Edit draft'}
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {composerOpen && (
        <LogbookSheet
          initialEntry={editingEntry}
          defaultDate={todayISO}
          onClose={() => {
            setComposerOpen(false)
            setEditingEntry(null)
          }}
          onSave={saveEntry}
        />
      )}
    </PhoneShell>
  )
}

function LogbookSheet({ initialEntry, defaultDate, onClose, onSave }) {
  const [date, setDate] = useState(initialEntry?.date?.slice(0, 10) || defaultDate)
  const [title, setTitle] = useState(initialEntry?.title || '')
  const [tasks, setTasks] = useState(initialEntry?.tasks || '')
  const [hours, setHours] = useState(
    initialEntry?.hours !== undefined ? String(initialEntry.hours) : '8',
  )
  const [skills, setSkills] = useState(() =>
    Array.isArray(initialEntry?.skills)
      ? initialEntry.skills
      : Array.isArray(initialEntry?.skillTags)
        ? initialEntry.skillTags
        : ['Engineering'],
  )
  const [learnings, setLearnings] = useState(
    initialEntry?.learnings || initialEntry?.takeaway || '',
  )
  const [blockers, setBlockers] = useState(initialEntry?.blockers || '')
  const [error, setError] = useState('')
  const [busyMode, setBusyMode] = useState('')

  const toggleSkill = (tag) => {
    setSkills((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }

  const handleAction = async (targetStatus) => {
    if (busyMode) return
    setError('')

    if (!date) {
      setError('Please select a date.')
      return
    }
    if (!title.trim()) {
      setError('Please add an activity title.')
      return
    }
    const hrs = Number(hours)
    if (!Number.isFinite(hrs) || hrs < 0.5 || hrs > 12) {
      setError('Hours must be between 0.5 and 12.')
      return
    }
    if (targetStatus === 'submitted' && tasks.trim().length < 8) {
      setError('Describe tasks completed before submitting for sign-off.')
      return
    }

    setBusyMode(targetStatus)
    try {
      await onSave(
        {
          date,
          title: title.trim(),
          tasks: tasks.trim(),
          hours: hrs,
          skills,
          skillTags: skills,
          learnings: learnings.trim(),
          blockers: blockers.trim(),
          status: targetStatus,
        },
        initialEntry?.id,
      )
    } catch (err) {
      setError(err?.message || 'Could not save logbook entry.')
    } finally {
      setBusyMode('')
    }
  }

  return (
    <Sheet
      title={initialEntry ? 'Edit Daily Entry' : 'New Daily Entry'}
      onClose={() => !busyMode && onClose()}
      footer={
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            width: '100%',
          }}
        >
          <Button
            block
            loading={busyMode === 'submitted'}
            disabled={Boolean(busyMode)}
            onClick={() => handleAction('submitted')}
          >
            Submit for Supervisor Sign-off
          </Button>
          <Button
            variant="secondary"
            block
            loading={busyMode === 'draft'}
            disabled={Boolean(busyMode)}
            onClick={() => handleAction('draft')}
          >
            Save as Draft
          </Button>
        </div>
      }
    >
      <div className="stack stack-16">
        <div className="row row-12" style={{ alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            <Field label="Date" id="log-date">
              <input
                id="log-date"
                type="date"
                className="input mono"
                value={date}
                max={defaultDate}
                onChange={(e) => {
                  setDate(e.target.value)
                  setError('')
                }}
              />
            </Field>
          </div>
          <div style={{ width: 112 }}>
            <Field label="Hours" id="log-hours">
              <input
                id="log-hours"
                type="number"
                step="0.5"
                min="0.5"
                max="12"
                className="input mono"
                value={hours}
                onChange={(e) => {
                  setHours(e.target.value)
                  setError('')
                }}
              />
            </Field>
          </div>
        </div>

        <Field label="Activity Title" id="log-title">
          <input
            id="log-title"
            type="text"
            className="input"
            placeholder="e.g. Built API integration & unit tests"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              setError('')
            }}
          />
        </Field>

        <Field label="Tasks Completed" id="log-tasks">
          <textarea
            id="log-tasks"
            className="textarea"
            rows={3}
            placeholder="Outline the tasks and deliverables completed today."
            value={tasks}
            onChange={(e) => {
              setTasks(e.target.value)
              setError('')
            }}
          />
        </Field>

        <div className="field">
          <span className="field__label">Skill Tags</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {SKILL_TAGS.map((tag) => {
              const selected = skills.includes(tag)
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleSkill(tag)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    height: 32,
                    padding: '0 12px',
                    borderRadius: 999,
                    fontSize: 12.5,
                    fontWeight: selected ? 600 : 500,
                    border: selected ? '1px solid var(--teal-600)' : '1px solid var(--line-strong)',
                    background: selected ? 'var(--teal-100)' : '#fff',
                    color: selected ? 'var(--teal-600)' : 'var(--slate-700)',
                  }}
                >
                  {selected && <Icon name="check" size={12} strokeWidth={2.5} />}
                  {tag}
                </button>
              )
            })}
          </div>
        </div>

        <Field label="Learnings / Key Takeaway" id="log-learnings">
          <textarea
            id="log-learnings"
            className="textarea"
            rows={2}
            placeholder="What was your main technical or workflow takeaway?"
            value={learnings}
            onChange={(e) => setLearnings(e.target.value)}
          />
        </Field>

        <Field label="Blockers (optional)" id="log-blockers">
          <textarea
            id="log-blockers"
            className="textarea"
            rows={2}
            placeholder="Any blockers or supervisor support needed?"
            value={blockers}
            onChange={(e) => setBlockers(e.target.value)}
          />
        </Field>

        {error && (
          <div className="inline-note inline-note--error" role="alert">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}
      </div>
    </Sheet>
  )
}

export default Logbook
