import { useEffect, useMemo, useState } from 'react'
import { Avatar, Badge, Button, Empty, Field, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import {
  ADMIN_ROLES,
  ALL_ROLES,
  DEFAULT_SETTINGS,
  NON_ADMIN_ROLES,
  PROGRAMMES,
  ROLE_LABELS,
  createUserRecord,
  fetchAdminSettings,
  updateAdminSettings,
  updateUserRecord,
} from './adminApi.js'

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
  if (s === 'pending' || s === 'pending-removal') return { cls: 'held', label: 'Pending' }
  if (s === 'revoked') return { cls: 'absent', label: 'Revoked' }
  return { cls: 'manual', label: 'No device' }
}

function accountStatusMeta(status) {
  const s = (status || 'active').toLowerCase()
  if (s === 'suspended') return { cls: 'late', label: 'Suspended' }
  if (s === 'disabled') return { cls: 'absent', label: 'Disabled' }
  return { cls: 'present', label: 'Active' }
}

export function TabUsers({ users, campuses, cohorts, access, store, onReload, settings: settingsProp }) {
  const { isAuditor, isCampusAdmin, isSuperAdmin, canWrite, campusScope } = access
  const SUPER_ADMIN_ASSIGNABLE = ['programme_admin', 'super_admin']
  const PROGRAMME_ADMIN_ASSIGNABLE = ['supervisor', 'auditor', 'internee']
  const assignableRoles = isSuperAdmin ? SUPER_ADMIN_ASSIGNABLE : PROGRAMME_ADMIN_ASSIGNABLE
  const canManageUser = (u) => {
    if (isAuditor || !canWrite) return false
    const r = u?.role === 'admin' ? 'programme_admin' : u?.role || 'internee'
    if (isSuperAdmin) return ['programme_admin', 'super_admin'].includes(r)
    return ['supervisor', 'auditor', 'internee'].includes(r)
  }
  const superAdminCount = useMemo(
    () => (Array.isArray(users) ? users.filter((u) => u.role === 'super_admin').length : 0),
    [users],
  )
  const superAdminLimitReached = superAdminCount >= 2

  const [localSettings, setLocalSettings] = useState(settingsProp || DEFAULT_SETTINGS)
  const [togglingSelfReg, setTogglingSelfReg] = useState(false)

  useEffect(() => {
    if (!isSuperAdmin) return
    if (settingsProp) {
      setLocalSettings(settingsProp)
      return
    }
    let active = true
    fetchAdminSettings(store)
      .then((res) => {
        if (!active || !res) return
        setLocalSettings(res.settings || res)
      })
      .catch(() => {
        /* fallback to default settings */
      })
    return () => {
      active = false
    }
  }, [isSuperAdmin, settingsProp, store])

  const effectiveSettings = settingsProp || localSettings
  const selfRegEnabled = Boolean(effectiveSettings?.selfRegistrationEnabled)

  const toggleSelfRegistration = async () => {
    if (!isSuperAdmin || togglingSelfReg) return
    setTogglingSelfReg(true)
    try {
      const nextEnabled = !selfRegEnabled
      const updated = await updateAdminSettings(
        {
          ...effectiveSettings,
          selfRegistrationEnabled: nextEnabled,
          reason: 'Super Admin updated self-registration policy',
        },
        store,
      )
      setLocalSettings(
        updated?.settings || updated || { ...effectiveSettings, selfRegistrationEnabled: nextEnabled },
      )
      store?.showToast?.(
        nextEnabled
          ? 'Self-registration enabled for Members & Supervisors.'
          : 'Self-registration restricted to Admin-only account creation.',
      )
      await onReload?.()
    } catch (err) {
      store?.showToast?.(err?.message || 'Could not update self-registration policy')
    } finally {
      setTogglingSelfReg(false)
    }
  }

  const [userQuery, setUserQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [campusFilter, setCampusFilter] = useState(isCampusAdmin && campusScope ? campusScope : 'All project locations')
  const [statusFilter, setStatusFilter] = useState('all')
  const [updatingUserId, setUpdatingUserId] = useState(null)

  const [modal, setModal] = useState(null) // null | { mode: 'create'|'edit', user? }
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    studentRef: '',
    role: 'internee',
    password: '',
    campus: campusScope || campuses[0]?.name || '',
    programme: PROGRAMMES[0],
    cohortId: '',
    startedAt: new Date().toISOString().slice(0, 10),
    endedAt: '',
  })
  const [showUserPassword, setShowUserPassword] = useState(false)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const campusNames = useMemo(() => {
    return campuses.map((c) => c.name).filter(Boolean)
  }, [campuses])

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase()
    return users.filter((u) => {
      const uRole = (u.role || 'internee').toLowerCase()
      const normalizedRole = uRole === 'admin' ? 'programme_admin' : uRole
      if (roleFilter !== 'all' && normalizedRole !== roleFilter && uRole !== roleFilter) return false
      if (campusFilter !== 'All project locations' && (u.campus || '') !== campusFilter) return false
      const uStatus = (u.status || 'active').toLowerCase()
      if (statusFilter !== 'all' && uStatus !== statusFilter) return false
      if (!q) return true
      return `${u.name || ''} ${u.email || ''} ${u.phone || ''} ${u.studentRef || ''} ${u.role || ''} ${u.campus || ''}`
        .toLowerCase()
        .includes(q)
    })
  }, [users, userQuery, roleFilter, campusFilter, statusFilter])

  const openCreate = () => {
    setFormError('')
    setShowUserPassword(false)
    setForm({
      name: '',
      email: '',
      phone: '',
      studentRef: '',
      role: isSuperAdmin ? 'programme_admin' : 'internee',
      password: '',
      campus: campusScope || campusNames[0] || '',
      programme: PROGRAMMES[0],
      cohortId: cohorts[0]?.id || '',
      startedAt: new Date().toISOString().slice(0, 10),
      endedAt: '',
    })
    setModal({ mode: 'create' })
  }

  const openEdit = (u) => {
    setFormError('')
    setShowUserPassword(false)
    const normalizedRole = u.role === 'admin' ? 'programme_admin' : u.role || 'internee'
    setForm({
      name: u.name || '',
      email: u.email || '',
      phone: u.phone || '',
      studentRef: u.studentRef || '',
      role: ALL_ROLES.includes(normalizedRole) ? normalizedRole : 'internee',
      password: '',
      campus: u.campus || campusScope || campusNames[0] || '',
      programme: u.programme || PROGRAMMES[0],
      cohortId: u.cohortId || '',
      startedAt: u.startedAt || '',
      endedAt: u.endedAt || '',
    })
    setModal({ mode: 'edit', user: u })
  }

  const isAdminPasswordRole = ['programme_admin', 'super_admin', 'campus_admin'].includes(form.role)

  const submitUser = async (e) => {
    e?.preventDefault()
    if (!form.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setFormError('Enter a full name and a valid email address.')
      return
    }
    if (isAdminPasswordRole) {
      if (modal?.mode === 'create' && form.password.length < 8) {
        setFormError('Enter a password of at least 8 characters for this admin account.')
        return
      }
      if (modal?.mode === 'edit' && form.password && form.password.length < 8) {
        setFormError('Password must be at least 8 characters.')
        return
      }
    }
    setFormError('')
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      email: form.email.trim().toLowerCase(),
      phone: form.phone.trim() || undefined,
      studentRef: form.studentRef.trim() || undefined,
      role: form.role,
      password: isAdminPasswordRole && form.password ? form.password : undefined,
      campus: form.campus,
      programme: form.role === 'internee' ? form.programme : undefined,
      cohortId: form.cohortId || undefined,
      startedAt: form.startedAt || undefined,
      endedAt: form.endedAt || undefined,
    }
    try {
      if (modal.mode === 'create') {
        await createUserRecord(payload, store)
        store.showToast(`Created ${ROLE_LABELS[payload.role] || payload.role} account for ${payload.name}`)
      } else {
        await updateUserRecord(modal.user.id, payload, store)
        store.showToast(`Updated ${payload.name}`)
      }
      setModal(null)
      await onReload()
    } catch (err) {
      setFormError(err?.message || 'Failed to save user.')
    } finally {
      setSaving(false)
    }
  }

  const patchUser = async (userId, patch, successMsg) => {
    setUpdatingUserId(userId)
    try {
      await updateUserRecord(userId, patch, store)
      store.showToast(successMsg)
      await onReload()
    } catch (err) {
      store.showToast(err?.message || 'Could not update user')
    } finally {
      setUpdatingUserId(null)
    }
  }

  return (
    <div className="stack stack-16">
      {isSuperAdmin && (
        <div
          className="card"
          data-testid="self-registration-policy-card"
          style={{ padding: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}
        >
          <div className="stack stack-4">
            <div className="row row-8" style={{ alignItems: 'center' }}>
              <Icon name="lock" size={16} />
              <strong>Account Creation &amp; Self-Registration</strong>
              <Badge status={selfRegEnabled ? 'present' : 'held'}>
                {selfRegEnabled ? 'Open' : 'Restricted'}
              </Badge>
            </div>
            <div className="caption muted">
              {selfRegEnabled
                ? 'Open (Self-registration enabled for Members & Supervisors)'
                : 'Restricted (Super Admin / Admins create all accounts)'}
            </div>
          </div>
          <Button
            variant={selfRegEnabled ? 'secondary' : 'primary'}
            loading={togglingSelfReg}
            onClick={toggleSelfRegistration}
          >
            {selfRegEnabled ? 'Restrict to Admin-Only' : 'Enable Self-Registration'}
          </Button>
        </div>
      )}

      {isSuperAdmin ? (
        <div className="inline-note inline-note--info" data-testid="admin-promotion-banner">
          <Icon name="zap" size={16} />
          <div>
            <strong>Super Admin Authority</strong> (Super Admins: <strong>{superAdminCount} / 2</strong>) — You create
            and oversee <strong>Programme Admins</strong> (and up to 2 Super Admins). Programme Admins create and
            manage Supervisors, Auditors, and Attendees.
          </div>
        </div>
      ) : (
        canWrite && (
          <div className="inline-note inline-note--info" data-testid="admin-promotion-locked">
            <Icon name="users" size={16} />
            <div>
              <strong>Programme Admin Authority</strong> — You create and manage{' '}
              <strong>Supervisors</strong>, <strong>Auditors</strong>, and <strong>Attendees / Members</strong>.
              Admin roles are managed by the Super Admin.
            </div>
          </div>
        )
      )}

      <div className="row between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
          <label className="search" style={{ width: 240, height: 40 }}>
            <Icon name="search" size={16} />
            <input
              placeholder="Search name, email, phone, ref"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              aria-label="Search users"
            />
          </label>
          <select
            className="select"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            style={{ width: 170, height: 40 }}
            aria-label="Filter by role"
          >
            <option value="all">All roles ({ALL_ROLES.length})</option>
            {ALL_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r] || r}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={campusFilter}
            disabled={isCampusAdmin}
            onChange={(e) => setCampusFilter(e.target.value)}
            style={{ width: 165, height: 40 }}
            aria-label="Filter users by project location"
          >
            {!isCampusAdmin && <option value="All project locations">All project locations</option>}
            {campusNames.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{ width: 145, height: 40 }}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        {canWrite && !isAuditor && (
          <Button onClick={openCreate} style={{ height: 40 }}>
            <Icon name="plus" size={16} />
            Add user
          </Button>
        )}
      </div>

      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>User</th>
              <th>Contact / Ref</th>
              <th>Role</th>
              <th>Project Location</th>
              <th>Status</th>
              <th>Bound Device</th>
              {!isAuditor && <th style={{ textAlign: 'right' }}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={isAuditor ? 6 : 7}>
                  <Empty
                    icon="users"
                    title="No matching users"
                    body="Adjust your search, role, project location, or status filters."
                  />
                </td>
              </tr>
            ) : (
              filteredUsers.map((u) => {
                const rawDevStatus =
                  u.deviceStatus ||
                  (u.deviceApproved === true ? 'approved' : u.deviceApproved === false ? 'revoked' : 'none')
                const devBadge = deviceBadgeMeta(rawDevStatus)
                const acctStatus = (u.status || 'active').toLowerCase()
                const acctBadge = accountStatusMeta(acctStatus)
                const busy = updatingUserId === u.id
                const displayRole = u.role === 'admin' ? 'programme_admin' : u.role || 'internee'
                const cohortObj = cohorts.find((c) => c.id === u.cohortId)

                return (
                  <tr key={u.id}>
                    <td>
                      <div className="who">
                        <Avatar initials={u.initials || initialsFor(u.name)} size={32} tone="slate" />
                        <div>
                          <strong>{u.name}</strong>
                          <span>
                            {[u.programme, cohortObj?.name].filter(Boolean).join(' · ') || '—'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="mono-sm muted">{u.email}</div>
                      <div className="caption dim">
                        {[u.phone, u.studentRef].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td>
                      {!canManageUser(u) ? (
                        <div className="row row-8" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <Badge status={ADMIN_ROLES.includes(displayRole) ? 'present' : 'manual'}>
                            {ROLE_LABELS[displayRole] || displayRole}
                          </Badge>
                          <span className="caption muted">
                            {isSuperAdmin ? 'Managed by Programme Admin' : 'Super Admin authority'}
                          </span>
                          {ADMIN_ROLES.includes(displayRole) && (
                            <span
                              className="caption"
                              style={{
                                fontSize: 11,
                                color: u.hasPassword || u.passwordSet ? 'var(--status-present-fg)' : 'var(--text-muted)',
                              }}
                            >
                              {u.hasPassword || u.passwordSet ? 'Password set' : 'No password'}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="row row-8" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
                          <select
                            className="select"
                            value={assignableRoles.includes(displayRole) ? displayRole : assignableRoles[0]}
                            disabled={busy || !canWrite}
                            aria-label={`Role for ${u.name}`}
                            style={{ height: 34, minWidth: 165, padding: '0 32px 0 10px', fontSize: 13 }}
                            onChange={(e) =>
                              patchUser(
                                u.id,
                                { role: e.target.value },
                                `Updated ${u.name} to ${ROLE_LABELS[e.target.value] || e.target.value}`,
                              )
                            }
                          >
                            {assignableRoles.map((r) => (
                              <option
                                key={r}
                                value={r}
                                disabled={r === 'super_admin' && displayRole !== 'super_admin' && superAdminLimitReached}
                              >
                                {ROLE_LABELS[r] || r}
                                {r === 'super_admin' && displayRole !== 'super_admin' && superAdminLimitReached
                                  ? ' (Max 2)'
                                  : ''}
                              </option>
                            ))}
                          </select>
                          {ADMIN_ROLES.includes(displayRole) && (
                            <span
                              className="caption"
                              style={{
                                fontSize: 11,
                                color: u.hasPassword || u.passwordSet ? 'var(--status-present-fg)' : 'var(--text-muted)',
                              }}
                            >
                              {u.hasPassword || u.passwordSet ? 'Password set' : 'No password'}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="body">{u.campus || 'Unassigned'}</div>
                      {(u.startedAt || u.endedAt) && (
                        <div className="caption dim mono-sm">
                          {u.startedAt || '—'} → {u.endedAt || 'open'}
                        </div>
                      )}
                    </td>
                    <td>
                      <Badge status={acctBadge.cls}>{acctBadge.label}</Badge>
                    </td>
                    <td>
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <span className={`badge badge--${devBadge.cls}`}>{devBadge.label}</span>
                        {(u.deviceModel || (typeof u.device === 'string' && u.device) || u.device?.model) && (
                          <span className="caption muted">
                            {u.deviceModel || u.device?.model || u.device}
                          </span>
                        )}
                      </div>
                    </td>
                    {!isAuditor && (
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {!canManageUser(u) ? (
                          <span className="caption dim">—</span>
                        ) : (
                        <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                          <button className="text-btn" disabled={busy} onClick={() => openEdit(u)}>
                            Edit
                          </button>
                          <button
                            className="text-btn"
                            style={{ color: acctStatus === 'active' ? 'var(--amber-600)' : 'var(--status-present-fg)' }}
                            disabled={busy}
                            onClick={() =>
                              patchUser(
                                u.id,
                                { status: acctStatus === 'active' ? 'suspended' : 'active' },
                                acctStatus === 'active' ? `Suspended ${u.name}` : `Reactivated ${u.name}`,
                              )
                            }
                          >
                            {acctStatus === 'active' ? 'Suspend' : 'Reactivate'}
                          </button>
                          {rawDevStatus === 'approved' || rawDevStatus === 'active' ? (
                            <button
                              className="text-btn"
                              style={{ color: 'var(--danger)' }}
                              disabled={busy}
                              onClick={() =>
                                patchUser(
                                  u.id,
                                  { deviceStatus: 'revoked', deviceApproved: false },
                                  `Revoked device for ${u.name}`,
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
                                  `Approved device for ${u.name}`,
                                )
                              }
                            >
                              Approve device
                            </button>
                          )}
                        </div>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <Sheet
          title={modal.mode === 'create' ? 'Add User' : `Edit ${modal.user.name}`}
          onClose={() => setModal(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setModal(null)}>
                Cancel
              </Button>
              <Button onClick={submitUser} loading={saving}>
                {modal.mode === 'create' ? 'Create user' : 'Save user'}
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitUser}>
            <Field label="Full name" id="u-name">
              <input
                id="u-name"
                className="input"
                placeholder="e.g. Chinedu Okoro"
                value={form.name}
                onChange={(e) => {
                  setForm((f) => ({ ...f, name: e.target.value }))
                  setFormError('')
                }}
              />
            </Field>
            <Field label="Email address" id="u-email" error={formError}>
              <input
                id="u-email"
                type="email"
                className="input"
                disabled={modal.mode === 'edit'}
                placeholder="chinedu@example.com"
                value={form.email}
                onChange={(e) => {
                  setForm((f) => ({ ...f, email: e.target.value }))
                  setFormError('')
                }}
              />
            </Field>
            <div className="row row-12">
              <div className="grow">
                <Field label="Phone" id="u-phone">
                  <input
                    id="u-phone"
                    className="input"
                    placeholder="+234 800 000 0000"
                    value={form.phone}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="Member / Staff ID" id="u-ref">
                  <input
                    id="u-ref"
                    className="input mono-sm"
                    placeholder="MEM-2026-014"
                    value={form.studentRef}
                    onChange={(e) => setForm((f) => ({ ...f, studentRef: e.target.value }))}
                  />
                </Field>
              </div>
            </div>
            <div className="row row-12">
              <div className="grow">
                <Field
                  label="Role"
                  id="u-role"
                  hint={
                    isSuperAdmin
                      ? 'Super Admin creates Programme Admins (or a 2nd Super Admin, max 2).'
                      : 'Programme Admin creates Supervisors, Auditors, and Attendees.'
                  }
                >
                  <select
                    id="u-role"
                    className="select"
                    value={form.role}
                    onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
                  >
                    {assignableRoles.map((r) => (
                      <option
                        key={r}
                        value={r}
                        disabled={r === 'super_admin' && form.role !== 'super_admin' && superAdminLimitReached}
                      >
                        {ROLE_LABELS[r] || r}
                        {r === 'super_admin' && form.role !== 'super_admin' && superAdminLimitReached
                          ? ' (Max 2)'
                          : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="grow">
                <Field label="Project Location" id="u-campus">
                  <select
                    id="u-campus"
                    className="select"
                    disabled={isCampusAdmin}
                    value={form.campus}
                    onChange={(e) => setForm((f) => ({ ...f, campus: e.target.value }))}
                  >
                    {campusNames.length === 0 && (
                      <option value="">Unassigned</option>
                    )}
                    {campusNames.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            </div>
            {isAdminPasswordRole && (
              <Field
                label="Password (min 8 characters)"
                id="u-password"
                hint={modal.mode === 'edit' ? 'Leave blank to keep existing password' : undefined}
              >
                <div style={{ position: 'relative' }}>
                  <input
                    id="u-password"
                    type={showUserPassword ? 'text' : 'password'}
                    className="input"
                    autoComplete="new-password"
                    required={modal.mode === 'create'}
                    minLength={8}
                    placeholder={
                      modal.mode === 'edit'
                        ? 'Leave blank to keep existing password'
                        : 'At least 8 characters'
                    }
                    value={form.password}
                    style={{ paddingRight: 64 }}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, password: e.target.value }))
                      setFormError('')
                    }}
                  />
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setShowUserPassword((v) => !v)}
                    aria-label={showUserPassword ? 'Hide password' : 'Show password'}
                    style={{
                      position: 'absolute',
                      right: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      fontSize: 12.5,
                    }}
                  >
                    {showUserPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </Field>
            )}
            {form.role === 'internee' && (
              <div className="row row-12">
                <div className="grow">
                  <Field label="Programme" id="u-programme">
                    <select
                      id="u-programme"
                      className="select"
                      value={form.programme}
                      onChange={(e) => setForm((f) => ({ ...f, programme: e.target.value }))}
                    >
                      {PROGRAMMES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="grow">
                  <Field label="Project Team" id="u-cohort">
                    <select
                      id="u-cohort"
                      className="select"
                      value={form.cohortId}
                      onChange={(e) => setForm((f) => ({ ...f, cohortId: e.target.value }))}
                    >
                      <option value="">No project team assigned</option>
                      {cohorts.map((co) => (
                        <option key={co.id} value={co.id}>
                          {co.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </div>
            )}
            <div className="row row-12">
              <div className="grow">
                <Field label="Start date" id="u-started">
                  <input
                    id="u-started"
                    type="date"
                    className="input"
                    value={form.startedAt}
                    onChange={(e) => setForm((f) => ({ ...f, startedAt: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="grow">
                <Field label="End date" id="u-ended">
                  <input
                    id="u-ended"
                    type="date"
                    className="input"
                    value={form.endedAt}
                    onChange={(e) => setForm((f) => ({ ...f, endedAt: e.target.value }))}
                  />
                </Field>
              </div>
            </div>
          </form>
        </Sheet>
      )}
    </div>
  )
}
