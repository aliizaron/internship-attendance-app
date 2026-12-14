import { useCallback, useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Field, Kpi, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from '../supervisor/Roster.jsx'
import { ADMIN_CAMPUSES } from '../../data/seed.js'
import { toCsv, download } from '../../lib/csv.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

const ROLES = ['internee', 'supervisor', 'admin']
const CAMPUSES = ['Lagos Main', 'Abuja Annex', 'Ibadan Hub']
const PROGRAMMES = [
  'Data & Analytics',
  'Engineering',
  'Product Design',
  'Finance',
  'Marketing',
  'Operations',
]

function getAuthToken(store) {
  if (store?.token) return store.token
  try {
    const direct = localStorage.getItem('ias-token') || localStorage.getItem('token')
    if (direct) return direct
    const raw = localStorage.getItem('ias-demo-v1')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.token) return parsed.token
    }
  } catch {
    /* ignore */
  }
  return null
}

async function adminRequest(path, store, options = {}) {
  const token = getAuthToken(store)
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  }
  const res = await fetch(path, {
    credentials: 'include',
    ...options,
    headers,
  })
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error || body?.message) msg = body.error || body.message
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }
  return res.json()
}

function initialsFor(name) {
  return (name || 'US')
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
}

function deviceBadgeMeta(status) {
  const s = (status || 'none').toLowerCase()
  if (s === 'approved' || s === 'active') return { cls: 'present', label: 'Approved' }
  if (s === 'pending') return { cls: 'held', label: 'Pending' }
  if (s === 'revoked') return { cls: 'absent', label: 'Revoked' }
  return { cls: 'manual', label: 'No device' }
}

export function AdminDashboard() {
  const store = useStore()
  const [tab, setTab] = useState('overview')
  const [loading, setLoading] = useState(false)
  const [overview, setOverview] = useState(null)
  const [offlineFallback, setOfflineFallback] = useState(false)

  // Users & Roles filters
  const [userQuery, setUserQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [campusFilter, setCampusFilter] = useState('All campuses')
  const [updatingUserId, setUpdatingUserId] = useState(null)

  // Add user modal state
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState('internee')
  const [newCampus, setNewCampus] = useState('Lagos Main')
  const [newProgramme, setNewProgramme] = useState('Data & Analytics')
  const [addError, setAddError] = useState('')
  const [addingUser, setAddingUser] = useState(false)

  // Audit Log filters
  const [auditQuery, setAuditQuery] = useState('')
  const [auditType, setAuditType] = useState('all')

  const loadOverview = useCallback(async () => {
    setLoading(true)
    try {
      const data = api?.getAdminOverview
        ? await api.getAdminOverview()
        : await adminRequest('/api/admin/overview', store)
      setOverview(data)
      setOfflineFallback(false)
    } catch {
      setOfflineFallback(true)
    } finally {
      setLoading(false)
    }
  }, [store])

  useEffect(() => {
    loadOverview()
  }, [])

  // Normalized Campuses (D1)
  const campuses = useMemo(() => {
    const raw = overview?.campuses || overview?.sites || ADMIN_CAMPUSES
    return raw.map((c) => {
      const expected = c.expected ?? 0
      const present = c.present ?? 0
      const late = c.late ?? 0
      const absent = c.absent ?? 0
      const unaccounted = c.unaccounted ?? 0
      const rate =
        c.rate ?? (expected > 0 ? Math.round(((present + late) / expected) * 100) : 0)
      const online =
        typeof c.online === 'boolean'
          ? c.online
          : (c.display || c.status || 'online').toLowerCase() === 'online'
      return {
        name: c.name || c.campus || c.site,
        site: c.site || (c.name || '').toLowerCase().replace(/\s+/g, '-'),
        expected,
        present,
        late,
        absent,
        unaccounted,
        rate,
        online,
        lastRotation: c.lastRotation || (online ? '4 s ago' : 'Offline'),
      }
    })
  }, [overview])

  const aggregateKpis = useMemo(() => {
    const sum = campuses.reduce(
      (acc, c) => ({
        expected: acc.expected + c.expected,
        present: acc.present + c.present,
        late: acc.late + c.late,
        absent: acc.absent + c.absent,
      }),
      { expected: 0, present: 0, late: 0, absent: 0 },
    )
    const rate = sum.expected > 0 ? Math.round(((sum.present + sum.late) / sum.expected) * 100) : 0
    return { ...sum, rate }
  }, [campuses])

  // Normalized Users (D3)
  const users = useMemo(() => {
    if (Array.isArray(overview?.users)) return overview.users
    return store.roster.map((p) => ({
      id: p.id,
      name: p.name,
      email: `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.com`,
      role: 'internee',
      campus: p.campus || 'Lagos Main',
      programme: p.programme,
      device: p.flag === 'device' ? 'Pending handset' : 'Pixel 7a',
      deviceStatus: p.flag === 'device' ? 'pending' : 'approved',
    }))
  }, [overview, store.roster])

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter !== 'all' && (u.role || 'internee') !== roleFilter) return false
      if (campusFilter !== 'All campuses' && (u.campus || 'Lagos Main') !== campusFilter) return false
      if (!q) return true
      return `${u.name} ${u.email} ${u.role} ${u.campus}`.toLowerCase().includes(q)
    })
  }, [users, userQuery, roleFilter, campusFilter])

  // Normalized Audit Log (D5)
  const auditLogs = useMemo(() => {
    if (Array.isArray(overview?.auditLog)) return overview.auditLog
    if (Array.isArray(overview?.auditLogs)) return overview.auditLogs
    if (Array.isArray(overview?.audit)) return overview.audit

    const fallback = (store.decisions || []).map((d, idx) => ({
      id: `dec-${d.id || idx}`,
      timestamp: d.timestamp || d.at || 'Today',
      type: 'exception_decision',
      category: 'Exception decision',
      actor: d.actor || store.profile?.name || 'Supervisor',
      target: d.personName || d.name || `Exception ${d.id}`,
      details: `${d.approve ? 'Approved' : 'Rejected'} · ${d.reason || ''}${d.note ? ` (${d.note})` : ''}`,
    }))
    return fallback
  }, [overview, store.decisions, store.profile])

  const filteredAudit = useMemo(() => {
    const q = auditQuery.trim().toLowerCase()
    return auditLogs.filter((entry) => {
      const typeStr = (entry.type || entry.category || '').toLowerCase()
      if (auditType !== 'all') {
        if (auditType === 'checkin' && !typeStr.includes('check')) return false
        if (auditType === 'manual' && !typeStr.includes('manual')) return false
        if (auditType === 'decision' && !typeStr.includes('decision') && !typeStr.includes('exception')) return false
        if (auditType === 'schedule' && !typeStr.includes('schedule')) return false
        if (auditType === 'user' && !typeStr.includes('user') && !typeStr.includes('device') && !typeStr.includes('role')) return false
      }
      if (!q) return true
      return `${entry.actor || ''} ${entry.target || ''} ${entry.details || entry.reason || ''} ${entry.type || ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [auditLogs, auditQuery, auditType])

  const patchUser = async (userId, patch, successMsg) => {
    setUpdatingUserId(userId)
    try {
      const updated = api?.updateAdminUser
        ? await api.updateAdminUser(userId, patch)
        : await adminRequest(`/api/admin/users/${encodeURIComponent(userId)}`, store, {
            method: 'PATCH',
            body: JSON.stringify(patch),
          })

      setOverview((prev) => {
        if (!prev?.users) return prev
        return {
          ...prev,
          users: prev.users.map((u) =>
            u.id === userId ? { ...u, ...patch, ...(updated?.user || updated || {}) } : u,
          ),
        }
      })
      store.showToast(successMsg)
      loadOverview()
    } catch (err) {
      store.showToast(err?.message || 'Could not update user')
    } finally {
      setUpdatingUserId(null)
    }
  }

  const submitAddUser = async (e) => {
    e?.preventDefault()
    if (!newName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail.trim())) {
      setAddError('Enter a full name and a valid email address.')
      return
    }
    setAddError('')
    setAddingUser(true)
    const payload = {
      name: newName.trim(),
      email: newEmail.trim().toLowerCase(),
      role: newRole,
      campus: newCampus,
      programme: newRole === 'internee' ? newProgramme : undefined,
    }
    try {
      if (api?.createAdminUser) {
        await api.createAdminUser(payload)
      } else {
        await adminRequest('/api/admin/users', store, {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      }
      setAddOpen(false)
      setNewName('')
      setNewEmail('')
      setNewRole('internee')
      store.showToast(`Added ${payload.name}`)
      await loadOverview()
    } catch (err) {
      setAddError(err?.message || 'Failed to create user.')
    } finally {
      setAddingUser(false)
    }
  }

  const exportAuditCsv = () => {
    const csv = toCsv(filteredAudit, [
      { label: 'Timestamp', value: (r) => r.timestamp || r.createdAt || '' },
      { label: 'Event Type', value: (r) => r.category || r.type || '' },
      { label: 'Actor', value: (r) => r.actor || '' },
      { label: 'Target', value: (r) => r.target || '' },
      { label: 'Details', value: (r) => r.details || r.reason || '' },
    ])
    download(`audit-log-${store.now.toISOString().slice(0, 10)}.csv`, csv)
    store.showToast(`Exported ${filteredAudit.length} audit entries`)
  }

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Admin & Audit"
        title="Admin Console"
        meta="Multi-campus oversight, user roles, device approvals, and immutable audit trail."
        actions={
          <Button variant="secondary" onClick={loadOverview} loading={loading}>
            <Icon name="refresh" size={16} />
            Refresh
          </Button>
        }
      />

      <div className="row between mb-16" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="segmented" role="tablist" aria-label="Admin sections">
          <button
            role="tab"
            aria-selected={tab === 'overview'}
            className={tab === 'overview' ? 'is-active' : ''}
            onClick={() => setTab('overview')}
          >
            Campuses Overview
          </button>
          <button
            role="tab"
            aria-selected={tab === 'users'}
            className={tab === 'users' ? 'is-active' : ''}
            onClick={() => setTab('users')}
          >
            Users &amp; Roles ({users.length})
          </button>
          <button
            role="tab"
            aria-selected={tab === 'audit'}
            className={tab === 'audit' ? 'is-active' : ''}
            onClick={() => setTab('audit')}
          >
            Audit Log ({auditLogs.length})
          </button>
        </div>

        {offlineFallback && (
          <span className="caption muted">Showing local fallback data (API unavailable)</span>
        )}
      </div>

      {/* ---------------- TAB 1: CAMPUSES OVERVIEW (D1) ---------------- */}
      {tab === 'overview' && (
        <div className="stack stack-24">
          <div className="kpi-row">
            <Kpi label="Total Expected" value={aggregateKpis.expected} />
            <Kpi label="Present" value={aggregateKpis.present} />
            <Kpi label="Late" value={aggregateKpis.late} tone="late" />
            <Kpi label="Absent" value={aggregateKpis.absent} tone="absent" />
            <Kpi label="Attendance Rate" value={`${aggregateKpis.rate}%`} />
          </div>

          <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
            {campuses.map((c) => (
              <div
                key={c.name}
                className="card"
                style={!c.online ? { borderColor: 'var(--amber-500)' } : undefined}
              >
                <div className="row between">
                  <span className="eyebrow">{c.name}</span>
                  <span className={`badge badge--${c.online ? 'present' : 'held'}`}>
                    <Icon name={c.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                    {c.online ? 'Online' : 'Offline'}
                  </span>
                </div>
                <div className="mono mt-12" style={{ fontSize: 28, color: 'var(--ink-900)' }}>
                  {c.rate}%
                </div>
                <div className="caption muted mt-4">
                  {c.present} present · {c.late} late · {c.absent} absent · {c.unaccounted} held
                </div>
                <div className="caption dim mt-8">Display: {c.lastRotation}</div>
              </div>
            ))}
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Campus</th>
                  <th>Display Status</th>
                  <th className="num">Expected</th>
                  <th className="num">Present</th>
                  <th className="num">Late</th>
                  <th className="num">Absent</th>
                  <th className="num">Held</th>
                  <th className="num">Rate</th>
                </tr>
              </thead>
              <tbody>
                {campuses.map((c) => (
                  <tr key={c.name}>
                    <td className="strong">{c.name}</td>
                    <td>
                      <span className={`badge badge--${c.online ? 'present' : 'held'}`}>
                        <Icon name={c.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                        {c.online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="num">{c.expected}</td>
                    <td className="num">{c.present}</td>
                    <td className="num">{c.late}</td>
                    <td className="num">{c.absent}</td>
                    <td className="num">{c.unaccounted}</td>
                    <td className="num strong">{c.rate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB 2: USERS & ROLES (D3) ---------------- */}
      {tab === 'users' && (
        <div className="stack stack-16">
          <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div className="row row-8" style={{ flexWrap: 'wrap' }}>
              <label className="search" style={{ width: 240, height: 40 }}>
                <Icon name="search" size={16} />
                <input
                  placeholder="Search name or email"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  aria-label="Search users"
                />
              </label>
              <select
                className="select"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                style={{ width: 145, height: 40 }}
                aria-label="Filter by role"
              >
                <option value="all">All roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r[0].toUpperCase() + r.slice(1)}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={campusFilter}
                onChange={(e) => setCampusFilter(e.target.value)}
                style={{ width: 165, height: 40 }}
                aria-label="Filter users by campus"
              >
                <option value="All campuses">All campuses</option>
                {CAMPUSES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <Button onClick={() => setAddOpen(true)} style={{ height: 40 }}>
              <Icon name="plus" size={16} />
              Add user
            </Button>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Campus</th>
                  <th>Device status</th>
                  <th style={{ textAlign: 'right' }}>Device action</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <Empty
                        icon="users"
                        title="No matching users"
                        body="Adjust your search or role/campus filters."
                      />
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const devStatus = (u.deviceStatus || u.device?.status || 'none').toLowerCase()
                    const badge = deviceBadgeMeta(devStatus)
                    const busy = updatingUserId === u.id
                    return (
                      <tr key={u.id}>
                        <td>
                          <div className="who">
                            <Avatar initials={u.initials || initialsFor(u.name)} size={32} tone="slate" />
                            <div>
                              <strong>{u.name}</strong>
                              {u.programme && <span>{u.programme}</span>}
                            </div>
                          </div>
                        </td>
                        <td className="mono-sm muted">{u.email}</td>
                        <td>
                          <select
                            className="select"
                            value={u.role || 'internee'}
                            disabled={busy}
                            aria-label={`Role for ${u.name}`}
                            style={{ height: 34, minWidth: 130, padding: '0 32px 0 10px', fontSize: 13 }}
                            onChange={(e) =>
                              patchUser(u.id, { role: e.target.value }, `Updated ${u.name} to ${e.target.value}`)
                            }
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r[0].toUpperCase() + r.slice(1)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="body">{u.campus || 'Lagos Main'}</td>
                        <td>
                          <div className="row row-8">
                            <span className={`badge badge--${badge.cls}`}>{badge.label}</span>
                            {(u.deviceModel || (typeof u.device === 'string' && u.device) || u.device?.model) && (
                              <span className="caption muted">
                                {u.deviceModel || u.device?.model || u.device}
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {devStatus === 'approved' || devStatus === 'active' ? (
                            <button
                              className="text-btn"
                              style={{ color: 'var(--danger)' }}
                              disabled={busy}
                              onClick={() =>
                                patchUser(
                                  u.id,
                                  { deviceStatus: 'revoked', deviceApproved: false },
                                  `Device revoked for ${u.name}`,
                                )
                              }
                            >
                              Revoke device
                            </button>
                          ) : (
                            <button
                              className="text-btn"
                              disabled={busy}
                              onClick={() =>
                                patchUser(
                                  u.id,
                                  { deviceStatus: 'approved', deviceApproved: true },
                                  `Device approved for ${u.name}`,
                                )
                              }
                            >
                              Approve device
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- TAB 3: AUDIT LOG (D5) ---------------- */}
      {tab === 'audit' && (
        <div className="stack stack-16">
          <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div className="row row-8" style={{ flexWrap: 'wrap' }}>
              <label className="search" style={{ width: 260, height: 40 }}>
                <Icon name="search" size={16} />
                <input
                  placeholder="Search actor, target, or reason"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  aria-label="Search audit log"
                />
              </label>
              <select
                className="select"
                value={auditType}
                onChange={(e) => setAuditType(e.target.value)}
                style={{ width: 195, height: 40 }}
                aria-label="Filter audit events"
              >
                <option value="all">All event types</option>
                <option value="checkin">Check-ins</option>
                <option value="manual">Manual overrides</option>
                <option value="decision">Exception decisions</option>
                <option value="schedule">Schedule changes</option>
                <option value="user">User &amp; device updates</option>
              </select>
            </div>
            <Button variant="secondary" onClick={exportAuditCsv} disabled={filteredAudit.length === 0} style={{ height: 40 }}>
              <Icon name="download" size={16} />
              Export Audit CSV
            </Button>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Event</th>
                  <th>Actor</th>
                  <th>Target</th>
                  <th>Details &amp; Reason</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <Empty
                        icon="lock"
                        title="No matching audit events"
                        body="Audit events appear here automatically for check-ins, manual entries, decisions, schedule edits, and role/device changes."
                      />
                    </td>
                  </tr>
                ) : (
                  filteredAudit.map((entry, idx) => (
                    <tr key={entry.id || idx}>
                      <td className="mono-sm muted" style={{ whiteSpace: 'nowrap' }}>
                        {entry.timestamp || entry.createdAt || entry.at || '—'}
                      </td>
                      <td>
                        <Badge status="manual">{entry.category || entry.type || 'Event'}</Badge>
                      </td>
                      <td className="body strong">{entry.actor || 'System'}</td>
                      <td className="body">{entry.target || '—'}</td>
                      <td className="body muted">
                        {entry.details || entry.reason || entry.summary || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="inline-note inline-note--info">
            <Icon name="lock" size={16} />
            Audit log entries are append-only and immutable for compliance review.
          </div>
        </div>
      )}

      {addOpen && (
        <Sheet
          title="Add user"
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitAddUser} loading={addingUser}>
                Create user
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitAddUser}>
            <Field label="Full name" id="new-user-name">
              <input
                id="new-user-name"
                className="input"
                placeholder="e.g. Chinedu Okoro"
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value)
                  setAddError('')
                }}
              />
            </Field>
            <Field label="Email address" id="new-user-email" error={addError}>
              <input
                id="new-user-email"
                type="email"
                className="input"
                placeholder="chinedu@example.com"
                value={newEmail}
                onChange={(e) => {
                  setNewEmail(e.target.value)
                  setAddError('')
                }}
              />
            </Field>
            <div className="row row-12">
              <div className="grow">
                <Field label="Role" id="new-user-role">
                  <select
                    id="new-user-role"
                    className="select"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r[0].toUpperCase() + r.slice(1)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="grow">
                <Field label="Campus" id="new-user-campus">
                  <select
                    id="new-user-campus"
                    className="select"
                    value={newCampus}
                    onChange={(e) => setNewCampus(e.target.value)}
                  >
                    {CAMPUSES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </div>
            {newRole === 'internee' && (
              <Field label="Programme" id="new-user-programme">
                <select
                  id="new-user-programme"
                  className="select"
                  value={newProgramme}
                  onChange={(e) => setNewProgramme(e.target.value)}
                >
                  {PROGRAMMES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </form>
        </Sheet>
      )}
    </SupervisorShell>
  )
}
