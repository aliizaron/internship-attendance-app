import { useEffect, useState } from 'react'
import { Icon } from './icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'

/* ---------------- Button ---------------- */

export function Button({
  variant = 'primary',
  size,
  block,
  loading,
  children,
  className = '',
  ...props
}) {
  const cls = [
    'btn',
    `btn--${variant}`,
    size === 'lg' ? 'btn--lg' : '',
    block ? 'btn--block' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button className={cls} disabled={props.disabled || loading} {...props}>
      {loading ? <span className="btn__spinner" /> : children}
    </button>
  )
}

/* ---------------- Badge ---------------- */

const STATUS = {
  present: { label: 'Present', icon: 'check' },
  late: { label: 'Late', icon: 'clock' },
  absent: { label: 'Absent', icon: 'minusCircle' },
  excused: { label: 'Excused', icon: 'calendar' },
  manual: { label: 'Manual', icon: 'pen' },
  held: { label: 'Held', icon: 'alert' },
}

export function Badge({ status, children, time }) {
  const meta = STATUS[status] || { label: status, icon: null }
  return (
    <span className={`badge badge--${status}`}>
      {meta.icon && <Icon name={meta.icon} size={12} strokeWidth={2} />}
      {children || meta.label}
      {time ? <span className="mono" style={{ fontWeight: 500 }}> {time}</span> : null}
    </span>
  )
}

export function CountBadge({ children, danger }) {
  return <span className={`badge badge--count${danger ? ' is-danger' : ''}`}>{children}</span>
}

/* ---------------- Avatar ---------------- */

export function Avatar({ initials, size = 32, tone }) {
  return (
    <span className={`avatar avatar--${size}${tone ? ' avatar--' + tone : ''}`} aria-hidden="true">
      {initials}
    </span>
  )
}

/* ---------------- Field ---------------- */

export function Field({ label, hint, error, children, id }) {
  return (
    <div className="field">
      {label && (
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
      )}
      {children}
      {error ? <span className="field__error">{error}</span> : null}
      {!error && hint ? <span className="field__hint">{hint}</span> : null}
    </div>
  )
}

/* ---------------- Stat ---------------- */

export function Stat({ label, value, sub, tone }) {
  return (
    <div className="stat">
      <div className="stat__label">{label}</div>
      <div className={`stat__value${tone ? ' is-' + tone : ''}`}>
        {value}
        {sub ? <small> {sub}</small> : null}
      </div>
    </div>
  )
}

export function Kpi({ label, value, tone }) {
  return (
    <div className="kpi">
      <div className="kpi__label">{label}</div>
      <div className={`kpi__value${tone ? ' is-' + tone : ''}`}>{value}</div>
    </div>
  )
}

/* ---------------- Empty ---------------- */

export function Empty({ icon = 'file', title, body, action }) {
  return (
    <div className="empty">
      <Icon name={icon} size={32} />
      <div className="empty__title">{title}</div>
      {body && <div className="empty__body">{body}</div>}
      {action}
    </div>
  )
}

/* ---------------- Sheet ---------------- */

export function Sheet({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  return (
    <div className="overlay" onClick={onClose} role="presentation">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet__handle" />
        <div className="sheet__header">
          <h2 className="sheet__title">{title}</h2>
          <button className="btn btn--icon" onClick={onClose} aria-label="Close">
            <Icon name="x" size={20} />
          </button>
        </div>
        {children}
        {footer && <div className="sheet__footer">{footer}</div>}
      </div>
    </div>
  )
}

/* ---------------- Toast ---------------- */

export function Toast() {
  const { toast } = useStore()
  if (!toast) return null
  return (
    <div className="toast" key={toast.id} role="status">
      {toast.message}
    </div>
  )
}

/* ---------------- Logo ---------------- */

export function Logo({ dark }) {
  return (
    <span
      style={{
        fontFamily: 'var(--font-display)',
        fontWeight: 700,
        fontSize: 14,
        letterSpacing: '0.18em',
        paddingBottom: 3,
        borderBottom: '1px solid currentColor',
        color: dark ? '#fff' : 'var(--ink-900)',
      }}
    >
      IAS
    </span>
  )
}

/* ---------------- Phone shell ---------------- */

export function PhoneShell({ children, nav = true }) {
  return (
    <div className="phone">
      {children}
      {nav && <BottomNav />}
    </div>
  )
}

const NAV = [
  { to: '/home', label: 'Home', icon: 'home' },
  { to: '/logbook', label: 'Logbook', icon: 'pen' },
  { to: '/scan', label: '', icon: 'scan', fab: true },
  { to: '/events', label: 'Events', icon: 'calendar' },
  { to: '/requests', label: 'Requests', icon: 'inbox' },
]

export function BottomNav() {
  const path = window.location.hash.replace(/^#/, '') || '/home'
  return (
    <nav className="bottom-nav" aria-label="Main">
      {NAV.map((item) =>
        item.fab ? (
          <button
            key={item.to}
            className="scan-fab"
            onClick={() => navigate(item.to)}
            aria-label="Scan the attendance code"
          >
            <Icon name="scan" size={24} strokeWidth={1.8} />
          </button>
        ) : (
          <a
            key={item.to}
            href={'#' + item.to}
            className={'bottom-nav__item' + (path === item.to ? ' is-active' : '')}
            aria-current={path === item.to ? 'page' : undefined}
          >
            <Icon name={item.icon} size={22} />
            {item.label}
          </a>
        ),
      )}
    </nav>
  )
}

/* ---------------- Desktop shell ---------------- */

export function DesktopShell({ role, nav, active, children, user }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const path = window.location.hash.replace(/^#/, '')
  return (
    <div className="shell">
      {menuOpen && <div className="sidebar-backdrop" onClick={() => setMenuOpen(false)} />}
      <aside className={'sidebar' + (menuOpen ? ' is-open' : '')}>
        <div className="sidebar__logo">
          <div>
            IAS
            <span
              style={{
                display: 'block',
                fontSize: 10,
                letterSpacing: '0.12em',
                color: '#8fa7ae',
                fontWeight: 500,
                marginTop: 6,
              }}
            >
              {role.toUpperCase()}
            </span>
          </div>
          <button
            className="btn btn--icon sidebar__close"
            onClick={() => setMenuOpen(false)}
            aria-label="Close menu"
          >
            <Icon name="x" size={18} />
          </button>
        </div>
        <nav className="sidebar__nav">
          {nav.map((item) => {
            const isActive = item.match ? item.match.some((m) => path.startsWith(m)) : path === item.to
            return (
              <a
                key={item.to}
                href={'#' + item.to}
                className={'sidebar__item' + (isActive || active === item.to ? ' is-active' : '')}
                onClick={() => setMenuOpen(false)}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
                {item.count ? <span className="sidebar__count">{item.count}</span> : null}
              </a>
            )
          })}
        </nav>
        <div className="sidebar__foot">
          <Avatar initials={user.initials} size={32} />
          <div className="sidebar__who">
            <strong>{user.name}</strong>
            <span>{user.campus}</span>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <TopBar onMenuOpen={() => setMenuOpen(true)} />
        <main className="content">{children}</main>
      </div>
    </div>
  )
}

export function TopBar({ onMenuOpen }) {
  const { profile, now } = useStore()
  const date = now.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  return (
    <header className="topbar">
      <button className="btn btn--icon mobile-menu-btn" onClick={onMenuOpen} aria-label="Open menu">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      <button className="campus-switch">
        {profile.campus}
        <Icon name="chevronDown" size={16} />
      </button>
      <span className="mono-sm" style={{ color: 'var(--text-secondary)' }}>
        {date}
      </span>
      <span className="grow" />
      <label className="search">
        <Icon name="search" size={16} />
        <input placeholder="Search people" aria-label="Search people" />
      </label>
      <Avatar initials={profile.initials} size={32} />
    </header>
  )
}

/* ---------------- Page header ---------------- */

export function PageHead({ eyebrow, title, meta, actions }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow mb-8">{eyebrow}</div>}
        <h1 className="page-head__title">{title}</h1>
        {meta && <div className="page-head__meta">{meta}</div>}
      </div>
      {actions && <div className="row row-8">{actions}</div>}
    </div>
  )
}
