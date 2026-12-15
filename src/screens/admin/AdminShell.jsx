import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DesktopShell } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'

/*
 * AdminShell — standalone shell for the /admin console.
 * Wraps DesktopShell directly and NEVER links to /supervisor/*.
 * Every sidebar item resolves to /admin/<tab>, so clicks only switch the
 * active tab inside /admin.
 */

const ALL_TABS = {
  overview: { id: 'overview', code: 'D1', icon: 'grid' },
  campuses: { id: 'campuses', code: 'D2', icon: 'calendar' },
  users: { id: 'users', code: 'D3', icon: 'users' },
  rules: { id: 'rules', code: 'D4', icon: 'settings' },
  audit: { id: 'audit', code: 'D5', icon: 'file' },
  compliance: { id: 'compliance', code: 'D6', icon: 'alert' },
  retention: { id: 'retention', code: 'D7', icon: 'lock' },
}

const ROLE_TABS = {
  programme_admin: [
    ['overview', 'Overview & Metrics'],
    ['campuses', 'Project Locations, Teams & Holidays'],
    ['users', 'Users & Devices'],
    ['rules', 'Rules & Settings'],
    ['audit', 'Audit & Restore Drills'],
    ['compliance', 'Compliance & Flags'],
    ['retention', 'Privacy & Retention'],
  ],
  campus_admin: [
    ['overview', 'Overview & Metrics'],
    ['campuses', 'Project Locations & Holidays'],
    ['users', 'Location Users & Devices'],
    ['compliance', 'Compliance & Flags'],
  ],
  auditor: [
    ['overview', 'Overview & Metrics'],
    ['audit', 'Audit Log'],
    ['compliance', 'Compliance Reports'],
    ['retention', 'Retention Policy'],
  ],
}
ROLE_TABS.admin = ROLE_TABS.programme_admin
ROLE_TABS.super_admin = ROLE_TABS.programme_admin

const AUTHORITY_BANNERS = {
  super_admin: {
    tone: 'inline-note--info',
    icon: 'zap',
    text: 'Super Admin · Full Platform Authority — Can promote users to Admin & permit event starts',
  },
  programme_admin: {
    tone: 'inline-note--info',
    icon: 'checkCircle',
    text: 'Programme Admin · Can permit event starts & manage project locations/rules',
  },
  campus_admin: {
    tone: 'inline-note--warn',
    icon: 'info',
    text: 'Location Admin · Location-scoped management & event permit',
  },
  auditor: {
    tone: 'inline-note--info',
    icon: 'lock',
    text: 'Auditor · Read-only compliance',
  },
}
AUTHORITY_BANNERS.admin = AUTHORITY_BANNERS.programme_admin

/** Tabs (with role-specific labels) that the given admin role may access. */
export function getAdminTabs(role) {
  const list = ROLE_TABS[String(role || '').toLowerCase()] || []
  return list.map(([id, label]) => ({ ...ALL_TABS[id], label }))
}

/** Reads the active admin tab from the hash (#/admin/<tab>), constrained to allowed tabs. */
export function resolveAdminTab(tabs, rawPath = window.location.hash.replace(/^#/, '')) {
  const path = rawPath.split('?')[0]
  const seg = path.startsWith('/admin/') ? path.slice('/admin/'.length).split('/')[0] : ''
  if (tabs.some((t) => t.id === seg)) return seg
  return tabs[0]?.id || 'overview'
}

export function goToAdminTab(id) {
  navigate('/admin/' + id)
}

function initialsFor(name) {
  return (
    String(name || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0].toUpperCase())
      .join('') || 'AD'
  )
}

export function AdminShell({ children, access, activeTab, counts = {} }) {
  const store = useStore()
  const rawUser = store.profile || store.user || {}
  const role = String(access?.role || rawUser.role || 'programme_admin').toLowerCase()
  const isAuditor = role === 'auditor'
  const isSuperAdmin = role === 'super_admin'
  const name = rawUser.name || (isAuditor ? 'Auditor' : isSuperAdmin ? 'Super Admin' : 'Administrator')
  const user = {
    ...rawUser,
    name,
    initials: rawUser.initials || initialsFor(name),
    campus:
      role === 'campus_admin'
        ? access?.campusScope || rawUser.campus || 'Assigned project location'
        : isAuditor
          ? 'Auditor · Read-Only'
          : rawUser.campus || 'All project locations',
  }

  const tabs = getAdminTabs(role)
  const nav = tabs.map((t) => ({
    to: '/admin/' + t.id,
    label: `${t.code} ${t.label}`,
    icon: t.icon,
    count: counts[t.id] || undefined,
  }))
  const active = '/admin/' + (activeTab || tabs[0]?.id || 'overview')

  const wrapRef = useRef(null)
  const [footEl, setFootEl] = useState(null)
  const [signingOut, setSigningOut] = useState(false)

  useLayoutEffect(() => {
    const el = wrapRef.current?.querySelector('.sidebar__foot') || null
    if (el !== footEl) setFootEl(el)
  })

  // Keep every sidebar click inside /admin, even if a stray link sneaks in.
  const onClickCapture = (e) => {
    const a = e.target.closest?.('a[href^="#/"]')
    if (!a || !wrapRef.current?.contains(a)) return
    const to = a.getAttribute('href').slice(1)
    if (!to.startsWith('/admin')) {
      e.preventDefault()
      return
    }
    e.preventDefault()
    navigate(to)
  }

  const signOut = async () => {
    setSigningOut(true)
    try {
      await store.logout?.()
    } finally {
      setSigningOut(false)
      navigate('/login')
    }
  }

  const shellRole = isAuditor
    ? 'Auditor · Read-Only'
    : isSuperAdmin
      ? 'Super Admin'
      : role === 'campus_admin'
        ? 'Location Admin'
        : 'Programme Admin'

  const authorityBanner = AUTHORITY_BANNERS[role] || AUTHORITY_BANNERS.programme_admin

  return (
    <div ref={wrapRef} style={{ display: 'contents' }} onClickCapture={onClickCapture} data-testid="admin-shell">
      <DesktopShell role={shellRole} nav={nav} active={active} user={user}>
        <div
          className={`inline-note ${authorityBanner.tone} mb-16`}
          role="status"
          data-testid="authority-access-banner"
        >
          <Icon name={authorityBanner.icon} size={16} />
          <div>
            <strong>Authority & Access:</strong> {authorityBanner.text}
          </div>
        </div>
        {isAuditor && (
          <div className="row row-8 mb-16" data-testid="auditor-readonly-badge">
            <span
              className="badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                background: 'var(--surface-2, #eef2f4)',
                color: 'var(--text-secondary, #4a5a60)',
              }}
            >
              <Icon name="lock" size={14} />
              Auditor · Read-Only
            </span>
          </div>
        )}
        {children}
      </DesktopShell>
      {footEl &&
        createPortal(
          <button
            type="button"
            className="sidebar__signout"
            onClick={signOut}
            disabled={signingOut}
            aria-label="Sign out"
            title="Sign out"
            data-testid="admin-signout"
            style={{
              marginLeft: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'transparent',
              border: '1px solid rgba(143,167,174,0.4)',
              borderRadius: 8,
              color: 'inherit',
              padding: '6px 10px',
              fontSize: 12,
              cursor: signingOut ? 'wait' : 'pointer',
            }}
          >
            <Icon name="logout" size={14} />
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>,
          footEl,
        )}
    </div>
  )
}
