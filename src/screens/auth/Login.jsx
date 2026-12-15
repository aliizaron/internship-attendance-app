import { useEffect, useRef, useState } from 'react'
import { Button, Field, Logo, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { getDeviceInfo } from '../../lib/device.js'
import { t } from '../../lib/i18n.js'

const GIS_SCRIPT_ID = 'google-identity-services'
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'

const ACCOUNT_TYPES = [
  { value: 'internee', label: 'Attendee / Member' },
  { value: 'supervisor', label: 'Event Organizer / Supervisor' },
]

const ADMIN_LANDING_ROLES = new Set([
  'super_admin',
  'admin',
  'programme_admin',
  'campus_admin',
  'auditor',
])

const ROLE_AUTHORITY_GUIDE = [
  {
    role: 'Super Admin',
    email: null,
    access: 'Sole Super Admin (first person to sign in, 1 only) — creates & oversees Programme Admins, permits events, and sets self-registration policy',
    tone: 'var(--teal-600)',
    bg: 'var(--teal-100)',
  },
  {
    role: 'Programme Admin',
    email: null,
    access: 'Permits events, configures programme rules, and manages project locations, project teams & users',
    tone: 'var(--ink-800)',
    bg: '#eef1f3',
  },
  {
    role: 'Location Admin',
    email: null,
    access: 'Manages users, bound devices, and attendance sessions within an assigned project location',
    tone: 'var(--ink-800)',
    bg: '#eef1f3',
  },
  {
    role: 'Supervisor',
    email: null,
    access: 'Runs live check-in sessions, reviews roster/corrections, and proposes events',
    tone: 'var(--amber-600)',
    bg: 'var(--amber-100)',
  },
  {
    role: 'Auditor',
    email: null,
    access: 'Read-only access to compliance metrics, attendance records, and audit logs',
    tone: 'var(--slate-700)',
    bg: '#eef1f3',
  },
  {
    role: 'Attendee / Member',
    email: null,
    access: 'Checks in on bound device, maintains logbook, and joins approved events',
    tone: 'var(--status-present-fg)',
    bg: 'var(--status-present-bg)',
  },
]

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style={{ flex: 'none' }}>
      <path
        fill="#4285F4"
        d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"
      />
    </svg>
  )
}

function landingRoute(res, fallbackOnboarded = false) {
  const role = res?.user?.role || res?.profile?.role || 'internee'
  if (ADMIN_LANDING_ROLES.has(role)) return '/admin'
  if (role === 'supervisor') return '/supervisor/roster'
  const isOnboarded =
    typeof res?.onboarded === 'boolean'
      ? res.onboarded
      : typeof res?.user?.onboarded === 'boolean'
        ? res.user.onboarded
        : fallbackOnboarded
  return isOnboarded ? '/home' : '/days'
}

function loadGisScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve(window.google)
      return
    }
    const existing = document.getElementById(GIS_SCRIPT_ID)
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google), { once: true })
      existing.addEventListener('error', reject, { once: true })
      return
    }
    const script = document.createElement('script')
    script.id = GIS_SCRIPT_ID
    script.src = GIS_SCRIPT_SRC
    script.async = true
    script.defer = true
    script.onload = () => resolve(window.google)
    script.onerror = reject
    document.head.appendChild(script)
  })
}

export function Login() {
  const {
    requestOtp,
    loginWithGoogle,
    loginWithPassword,
    register,
    authConfig,
    onboarded,
    showToast,
  } = useStore()
  const [mode, setMode] = useState('signin')
  const [signInMethod, setSignInMethod] = useState('otp') // 'otp' | 'password'

  // Sign In state
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [googleModalOpen, setGoogleModalOpen] = useState(false)
  const [gisReady, setGisReady] = useState(false)
  const gisBtnRef = useRef(null)

  // Create Account state
  const [regName, setRegName] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regPhone, setRegPhone] = useState('')
  const locations = Array.isArray(authConfig?.locations) ? authConfig.locations : []
  const locationNames = locations
    .map((loc) => (typeof loc === 'string' ? loc : loc?.name || loc?.label || ''))
    .filter(Boolean)
  const [regCampus, setRegCampus] = useState('')
  const [regRole, setRegRole] = useState('internee')
  const [regPassword, setRegPassword] = useState('')
  const [showRegPassword, setShowRegPassword] = useState(false)
  const [regError, setRegError] = useState('')
  const [regBusy, setRegBusy] = useState(false)
  const [guideOpen, setGuideOpen] = useState(true)
  const emailInputRef = useRef(null)

  const needsSuperAdminSetup = Boolean(authConfig?.needsSuperAdminSetup)
  const registrationEnabled = Boolean(authConfig?.registrationEnabled)
  const canShowCreateTab = needsSuperAdminSetup || registrationEnabled

  useEffect(() => {
    if (!canShowCreateTab && mode === 'register') {
      setMode('signin')
      setRegError('')
    }
  }, [canShowCreateTab, mode])

  useEffect(() => {
    if (locationNames.length > 0 && !locationNames.includes(regCampus)) {
      setRegCampus(locationNames[0])
    }
  }, [locationNames.join('|')])

  const googleClientId =
    authConfig?.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID || ''

  useEffect(() => {
    if (mode !== 'signin' || !googleClientId) return
    let cancelled = false

    loadGisScript()
      .then((g) => {
        if (cancelled || !g?.accounts?.id) return
        g.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (response) => {
            if (!response?.credential) return
            setGoogleBusy(true)
            setError('')
            try {
              const { deviceId, deviceLabel } = getDeviceInfo()
              const res = await loginWithGoogle({
                credential: response.credential,
                deviceId,
                deviceLabel,
              })
              showToast(
                t('auth.signedInAs', {
                  name: res?.user?.name || res?.user?.email || 'Google user',
                }),
              )
              navigate(landingRoute(res, onboarded))
            } catch (err) {
              setError(err.message || t('auth.googleSignInFailed'))
            } finally {
              setGoogleBusy(false)
            }
          },
        })
        if (gisBtnRef.current) {
          gisBtnRef.current.innerHTML = ''
          g.accounts.id.renderButton(gisBtnRef.current, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            text: 'continue_with',
            width: Math.min(390, gisBtnRef.current.offsetWidth || 360),
          })
        }
        setGisReady(true)
      })
      .catch(() => {
        if (!cancelled) setGisReady(false)
      })

    return () => {
      cancelled = true
    }
  }, [mode, googleClientId, loginWithGoogle, onboarded, showToast])

  const switchMode = (nextMode) => {
    setMode(nextMode)
    setError('')
    setRegError('')
  }

  const handleGoogleClick = () => {
    setError('')
    if (googleClientId && gisReady && window.google?.accounts?.id) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
          setGoogleModalOpen(true)
        }
      })
      return
    }
    setGoogleModalOpen(true)
  }

  const submitSignIn = async (e) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(t('auth.invalidEmail'))
      return
    }
    if (signInMethod === 'password') {
      if (!password) {
        setError('Enter your password.')
        return
      }
      setError('')
      setBusy(true)
      try {
        const res = await loginWithPassword(trimmed, password)
        showToast(
          t('auth.signedInAs', {
            name: res?.user?.name || res?.user?.email || trimmed,
          }),
        )
        navigate(landingRoute(res, onboarded))
      } catch (err) {
        setError(err.message || 'Invalid email or password.')
      } finally {
        setBusy(false)
      }
      return
    }
    setError('')
    setBusy(true)
    try {
      await requestOtp(trimmed)
      navigate('/verify')
    } catch (err) {
      setError(err.message || t('auth.otpSendFailed'))
    } finally {
      setBusy(false)
    }
  }

  const submitRegister = async (e) => {
    e.preventDefault()
    const trimmedName = regName.trim()
    const trimmedEmail = regEmail.trim().toLowerCase()
    const trimmedPhone = regPhone.trim()

    if (trimmedName.length < 2) {
      setRegError('Enter your full name.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setRegError(t('auth.invalidEmail'))
      return
    }
    if (needsSuperAdminSetup && regPassword.length < 8) {
      setRegError('Password must be at least 8 characters.')
      return
    }

    setRegError('')
    setRegBusy(true)
    try {
      const { deviceId, deviceLabel } = getDeviceInfo()
      const res = await register({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone || undefined,
        campus: regCampus.trim() || undefined,
        role: regRole,
        password: needsSuperAdminSetup ? regPassword : undefined,
        deviceId,
        deviceLabel,
      })
      showToast(
        t('auth.signedInAs', {
          name: res?.user?.name || trimmedName,
        }),
      )
      navigate(landingRoute(res, false))
    } catch (err) {
      setRegError(err.message || 'Could not create your account. Please try again.')
    } finally {
      setRegBusy(false)
    }
  }

  return (
    <div className="auth">
      <Logo />
      <div className="auth__main">
        {needsSuperAdminSetup && (
          <div
            data-testid="genesis-superadmin-banner"
            style={{
              padding: '12px 14px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--teal-600)',
              background: 'var(--teal-100)',
              color: 'var(--ink-900)',
              fontSize: 13,
              lineHeight: '19px',
            }}
          >
            <strong>First-Time Setup:</strong> No Super Admin exists yet. Sign in with{' '}
            <strong>your own working email or Google account</strong> — the first person to sign in
            automatically becomes the <strong>Super Admin</strong>.
          </div>
        )}

        {canShowCreateTab ? (
          <div
            className="segmented segmented--block"
            role="tablist"
            aria-label="Authentication mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin'}
              className={mode === 'signin' ? 'is-active' : ''}
              onClick={() => switchMode('signin')}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={mode === 'register' ? 'is-active' : ''}
              onClick={() => switchMode('register')}
            >
              {needsSuperAdminSetup ? 'Set Up Super Admin' : 'Create Account'}
            </button>
          </div>
        ) : (
          <div className="stack stack-8">
            <div
              className="segmented segmented--block"
              role="tablist"
              aria-label="Authentication mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={true}
                className="is-active"
                onClick={() => switchMode('signin')}
              >
                Sign In
              </button>
            </div>
            <p className="caption muted" style={{ margin: 0, textAlign: 'center' }}>
              New accounts are created by the Super Admin using each user&apos;s real email.
            </p>
          </div>
        )}

        {mode === 'signin' || !canShowCreateTab ? (
          <>
            <div className="stack stack-12">
              <h1 className="display-m">Sign in</h1>
              <p className="body-lg muted" style={{ maxWidth: 340 }}>
                {t('auth.loginSubtitle')}
              </p>
            </div>

            <div className="stack stack-12">
              {googleClientId ? <div ref={gisBtnRef} style={{ minHeight: 44 }} /> : null}

              {(!googleClientId || !gisReady) && (
                <Button
                  type="button"
                  variant="secondary"
                  block
                  loading={googleBusy}
                  onClick={handleGoogleClick}
                  style={{
                    color: 'var(--ink-900)',
                    background: '#fff',
                    borderColor: 'var(--line-strong)',
                    boxShadow: 'var(--shadow-1)',
                  }}
                >
                  <GoogleIcon />
                  {t('auth.continueWithGoogle')}
                </Button>
              )}
            </div>

            <div
              className="row row-12"
              style={{ color: 'var(--text-disabled)', margin: '2px 0' }}
              aria-hidden="true"
            >
              <span className="divider grow" />
              <span className="caption muted">{t('auth.orContinueWithEmail')}</span>
              <span className="divider grow" />
            </div>

            <div
              className="segmented segmented--block"
              role="tablist"
              aria-label="Sign-in method"
            >
              <button
                type="button"
                role="tab"
                aria-selected={signInMethod === 'otp'}
                className={signInMethod === 'otp' ? 'is-active' : ''}
                onClick={() => {
                  setSignInMethod('otp')
                  setError('')
                }}
              >
                Email Code (OTP)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={signInMethod === 'password'}
                className={signInMethod === 'password' ? 'is-active' : ''}
                onClick={() => {
                  setSignInMethod('password')
                  setError('')
                }}
              >
                Admin Password
              </button>
            </div>

            <form className="stack stack-16" onSubmit={submitSignIn}>
              <Field
                label={t('auth.emailLabel')}
                id="email"
                error={signInMethod === 'otp' ? error : ''}
              >
                <input
                  ref={emailInputRef}
                  id="email"
                  className="input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck="false"
                  placeholder="name@organization.org"
                  value={email}
                  aria-invalid={error ? 'true' : undefined}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setError('')
                  }}
                />
              </Field>

              {signInMethod === 'password' && (
                <Field label="Password" id="signin-password" error={error}>
                  <div style={{ position: 'relative' }}>
                    <input
                      id="signin-password"
                      className="input"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      value={password}
                      aria-invalid={error ? 'true' : undefined}
                      style={{ paddingRight: 64 }}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        setError('')
                      }}
                    />
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        fontSize: 12.5,
                      }}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </Field>
              )}

              <Button type="submit" block loading={busy}>
                {signInMethod === 'password'
                  ? 'Sign in with Password'
                  : t('auth.continueWithEmail')}
              </Button>
              <p className="caption muted center">
                {signInMethod === 'password'
                  ? 'For Super Admins and Admins with a configured password.'
                  : t('auth.otpHint')}
              </p>
            </form>
          </>
        ) : (
          <>
            <div className="stack stack-12">
              <h1 className="display-m">Create account</h1>
              <p className="body-lg muted" style={{ maxWidth: 340 }}>
                Register to check in, track attendance, or manage project location events.
              </p>
            </div>

            <form className="stack stack-16" onSubmit={submitRegister}>
              <Field label="Full Name" id="reg-name">
                <input
                  id="reg-name"
                  className="input"
                  type="text"
                  autoComplete="name"
                  placeholder="e.g. Daniel Ssemakula"
                  value={regName}
                  required
                  onChange={(e) => {
                    setRegName(e.target.value)
                    setRegError('')
                  }}
                />
              </Field>

              <Field label="Email Address" id="reg-email">
                <input
                  id="reg-email"
                  className="input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck="false"
                  placeholder="name@organization.org"
                  value={regEmail}
                  required
                  onChange={(e) => {
                    setRegEmail(e.target.value)
                    setRegError('')
                  }}
                />
              </Field>

              <Field label="Phone Number (optional)" id="reg-phone">
                <input
                  id="reg-phone"
                  className="input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="e.g. +256 700 000 000"
                  value={regPhone}
                  onChange={(e) => {
                    setRegPhone(e.target.value)
                    setRegError('')
                  }}
                />
              </Field>

              <Field label="Project Location / Organization" id="reg-campus">
                {locationNames.length > 0 ? (
                  <select
                    id="reg-campus"
                    className="input"
                    value={regCampus}
                    onChange={(e) => setRegCampus(e.target.value)}
                  >
                    {locationNames.map((campus) => (
                      <option key={campus} value={campus}>
                        {campus}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="reg-campus"
                    className="input"
                    type="text"
                    value={regCampus}
                    onChange={(e) => setRegCampus(e.target.value)}
                    placeholder="e.g. Head Office (optional)"
                  />
                )}
              </Field>

              {needsSuperAdminSetup && (
                <Field label="Password (min 8 characters)" id="reg-password">
                  <div style={{ position: 'relative' }}>
                    <input
                      id="reg-password"
                      className="input"
                      type={showRegPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={8}
                      required
                      placeholder="At least 8 characters"
                      value={regPassword}
                      style={{ paddingRight: 64 }}
                      onChange={(e) => {
                        setRegPassword(e.target.value)
                        setRegError('')
                      }}
                    />
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => setShowRegPassword((v) => !v)}
                      aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        fontSize: 12.5,
                      }}
                    >
                      {showRegPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </Field>
              )}

              {!needsSuperAdminSetup && (
                <div
                  className="inline-note inline-note--info"
                  style={{ fontSize: 12.5, lineHeight: '18px' }}
                >
                  <Icon name="lock" size={15} />
                  <span>
                    Self-registration creates an <strong>Attendee / Member</strong> account. Admins,
                    Supervisors, and Auditors are registered manually by their superiors.
                  </span>
                </div>
              )}

              {regError && (
                <div className="inline-note inline-note--error">
                  <Icon name="alert" size={16} />
                  <span>{regError}</span>
                </div>
              )}

              <Button type="submit" block loading={regBusy}>
                Create Account
              </Button>
            </form>
          </>
        )}

        <section
          aria-label="Roles & Authority Guide"
          data-testid="roles-authority-guide"
          style={{
            marginTop: 8,
            background: 'var(--surface-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-lg)',
            boxShadow: 'var(--shadow-1)',
            overflow: 'hidden',
          }}
        >
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((v) => !v)}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '12px 14px',
              background: 'transparent',
              border: 0,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span className="row row-8" style={{ alignItems: 'center' }}>
              <Icon name="lock" size={15} />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-900)' }}>
                Roles &amp; Authority Guide
              </span>
            </span>
            <span
              className="row row-4 caption muted"
              style={{ alignItems: 'center', fontSize: 12 }}
            >
              <span>{guideOpen ? 'Hide' : 'Show'}</span>
              <span
                style={{
                  display: 'inline-flex',
                  transform: guideOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 160ms ease',
                }}
              >
                <Icon name="chevronDown" size={15} />
              </span>
            </span>
          </button>

          {guideOpen && (
            <div
              style={{
                borderTop: '1px solid var(--border-subtle)',
                padding: '10px 14px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--teal-100)',
                  color: 'var(--ink-900)',
                  fontSize: 12,
                  lineHeight: '17px',
                }}
              >
                <strong>System Genesis &amp; Hierarchy:</strong> Only <strong>1 Super Admin</strong> exists (the{' '}
                <strong>first person to sign in</strong> with any working email or Google account).
                Super Admin creates &amp; oversees <strong>Programme Admins</strong>; Programme Admins
                create &amp; oversee <strong>Supervisors</strong>, <strong>Auditors</strong>, and{' '}
                <strong>Members</strong>.
              </div>
              <p className="caption muted" style={{ margin: 0, lineHeight: '17px' }}>
                Each account opens only its own portal:
              </p>
              {ROLE_AUTHORITY_GUIDE.map((item) => (
                <div
                  key={item.role}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--paper)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div
                    className="row between"
                    style={{ alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
                  >
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-full)',
                        fontSize: 11,
                        fontWeight: 600,
                        color: item.tone,
                        background: item.bg,
                      }}
                    >
                      {item.role}
                    </span>
                    {item.email ? (
                      <button
                        type="button"
                        className="mono"
                        onClick={() => {
                          setMode('signin')
                          setEmail(item.email)
                          setError('')
                          setTimeout(() => emailInputRef.current?.focus(), 0)
                        }}
                        title={`Use ${item.email}`}
                        style={{
                          fontSize: 11.5,
                          color: 'var(--teal-600)',
                          background: 'var(--white)',
                          border: '1px solid var(--line-strong)',
                          borderRadius: 'var(--radius-sm)',
                          padding: '2px 7px',
                          cursor: 'pointer',
                        }}
                      >
                        {item.email}
                      </button>
                    ) : (
                      <span className="caption muted" style={{ fontSize: 11 }}>
                        Created by Super Admin
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, lineHeight: '17px', color: 'var(--text-secondary)' }}>
                    {item.access}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="auth__foot stack stack-8" style={{ alignItems: 'center' }}>
        <div className="row row-8 caption muted" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
          <a href="#/verify-cert" className="text-btn">
            Verify a Certificate
          </a>
          <span aria-hidden="true">·</span>
          <a href="#/kiosk" className="text-btn">
            Kiosk Display
          </a>
        </div>
        <span className="caption muted">
          {t('auth.troublePrefix')} <span className="strong">{t('auth.troubleAction')}</span>
        </span>
      </div>

      {googleModalOpen && (
        <GoogleEmailModal
          onClose={() => setGoogleModalOpen(false)}
          onSignedIn={(res) => {
            setGoogleModalOpen(false)
            showToast(
              t('auth.signedInAs', {
                name: res?.user?.name || res?.user?.email || 'Google user',
              }),
            )
            navigate(landingRoute(res, onboarded))
          }}
        />
      )}
    </div>
  )
}

function GoogleEmailModal({ onClose, onSignedIn }) {
  const { loginWithGoogle } = useStore()
  const [gEmail, setGEmail] = useState('')
  const [gName, setGName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e?.preventDefault()
    const trimmed = gEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(t('auth.invalidGoogleEmail'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const derivedName =
        gName.trim() ||
        trimmed
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
      const { deviceId, deviceLabel } = getDeviceInfo()
      const res = await loginWithGoogle({
        email: trimmed,
        name: derivedName,
        deviceId,
        deviceLabel,
      })
      onSignedIn(res)
    } catch (err) {
      setError(err.message || 'Could not sign in with Google email.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title="Sign in with Google Email"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button onClick={submit} loading={busy}>
            <GoogleIcon />
            {t('common.continue')}
          </Button>
        </>
      }
    >
      <form className="stack stack-16" onSubmit={submit}>
        <Field label={t('auth.googleEmailLabel')} id="google-email" error={error}>
          <input
            id="google-email"
            className="input"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck="false"
            placeholder="name@organization.org"
            value={gEmail}
            aria-invalid={error ? 'true' : undefined}
            onChange={(e) => {
              setGEmail(e.target.value)
              setError('')
            }}
          />
        </Field>

        <Field label={t('auth.fullNameLabel')} id="google-name">
          <input
            id="google-name"
            className="input"
            type="text"
            autoComplete="name"
            placeholder="e.g. Daniel Ssemakula"
            value={gName}
            onChange={(e) => setGName(e.target.value)}
          />
        </Field>
      </form>
    </Sheet>
  )
}

export function Verify() {
  const {
    pendingEmail,
    email,
    verificationCodeHint,
    onboarded,
    verifyOtp,
    requestOtp,
    showToast,
  } = useStore()
  const targetEmail = pendingEmail || email || ''

  const [digits, setDigits] = useState(['', '', '', '', '', ''])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [attemptsLeft, setAttemptsLeft] = useState(5)
  const [resendIn, setResendIn] = useState(24)
  const refs = useRef([])

  useEffect(() => {
    if (!targetEmail) {
      navigate('/login')
    }
  }, [targetEmail])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [resendIn])

  const value = digits.join('')
  const formattedCodeHint =
    verificationCodeHint && verificationCodeHint.length === 6
      ? `${verificationCodeHint.slice(0, 3)} ${verificationCodeHint.slice(3)}`
      : verificationCodeHint

  const setDigit = (i, v) => {
    const next = [...digits]
    next[i] = v.replace(/\D/g, '').slice(-1)
    setDigits(next)
    setError('')
    if (next[i] && i < 5) refs.current[i + 1]?.focus()
  }

  const onKeyDown = (i, e) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus()
  }

  const onPaste = (e) => {
    const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
    if (!text) return
    e.preventDefault()
    const next = text.split('')
    while (next.length < 6) next.push('')
    setDigits(next)
    setError('')
    refs.current[Math.min(text.length, 5)]?.focus()
  }

  const verify = async (e) => {
    e?.preventDefault()
    if (value.length < 6 || busy || !targetEmail) return
    setBusy(true)
    setError('')
    try {
      const { deviceId, deviceLabel } = getDeviceInfo()
      const res = await verifyOtp(targetEmail, value, { deviceId, deviceLabel })
      navigate(landingRoute(res, onboarded))
    } catch (err) {
      const remaining =
        typeof err.data?.attemptsLeft === 'number'
          ? err.data.attemptsLeft
          : Math.max(0, attemptsLeft - 1)
      setAttemptsLeft(remaining)
      if (err.data?.error || err.message) {
        const hasCount = /attempt/i.test(err.message)
        setError(
          hasCount
            ? err.message
            : `${err.message} ${remaining > 0 ? `${remaining} attempt${remaining === 1 ? '' : 's'} left.` : 'Request a new code.'}`,
        )
      } else {
        setError(`That code is incorrect. ${remaining} attempts left.`)
      }
    } finally {
      setBusy(false)
    }
  }

  const handleResend = async () => {
    if (resending || !targetEmail) return
    setResending(true)
    setError('')
    try {
      await requestOtp(targetEmail)
      setDigits(['', '', '', '', '', ''])
      setAttemptsLeft(5)
      setResendIn(24)
      showToast(t('auth.newCodeSent'))
      refs.current[0]?.focus()
    } catch (err) {
      setError(err.message || 'Could not resend code. Try again.')
    } finally {
      setResending(false)
    }
  }

  return (
    <form className="auth" onSubmit={verify} style={{ justifyContent: 'flex-start' }}>
      <div className="row row-8" style={{ marginBottom: 24 }}>
        <button
          type="button"
          className="btn btn--icon"
          onClick={() => navigate('/login')}
          aria-label={t('common.back')}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
      </div>
      <div className="auth__main" style={{ marginTop: 8 }}>
        <div className="stack stack-12">
          <h1 className="heading">{t('auth.checkEmailTitle')}</h1>
          <p className="body muted">
            {t('auth.codeSentPrefix')} <span className="strong ink">{targetEmail}</span>.{' '}
            <button type="button" className="text-btn" onClick={() => navigate('/login')}>
              {t('auth.changeEmail')}
            </button>
          </p>
        </div>

        <div className="code-inputs" onPaste={onPaste}>
          {digits.map((d, i) => (
            <input
              key={i}
              ref={(el) => (refs.current[i] = el)}
              value={d}
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label={`Digit ${i + 1}`}
              maxLength={1}
              autoFocus={i === 0}
              onChange={(e) => setDigit(i, e.target.value)}
              onKeyDown={(e) => onKeyDown(i, e)}
            />
          ))}
        </div>

        {error && (
          <div className="inline-note inline-note--error">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        )}

        {verificationCodeHint && (
          <div className="inline-note inline-note--info" data-testid="otp-local-code">
            <Icon name="info" size={16} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                Code: <span className="mono strong">{formattedCodeHint}</span>
              </div>
              <div className="caption muted" style={{ marginTop: 2 }}>
                Email delivery is in local mode (add SMTP settings in <code>.env</code> to send to your inbox).
              </div>
            </div>
            <button
              type="button"
              className="text-btn"
              style={{ marginLeft: 'auto', flexShrink: 0 }}
              onClick={() => setDigits(String(verificationCodeHint).slice(0, 6).split(''))}
            >
              {t('auth.useCode')}
            </button>
          </div>
        )}

        <Button
          type="submit"
          block
          disabled={value.length < 6 || attemptsLeft <= 0}
          loading={busy}
        >
          {t('common.verify')}
        </Button>

        <div className="row between caption muted">
          <span>
            {resendIn > 0 ? (
              <>
                {t('auth.resendCountdown')}{' '}
                <span className="mono">0:{String(resendIn).padStart(2, '0')}</span>
              </>
            ) : (
              <button
                type="button"
                className="text-btn"
                disabled={resending}
                onClick={handleResend}
              >
                {resending ? t('auth.sending') : t('auth.sendNewCode')}
              </button>
            )}
          </span>
        </div>
        <p className="caption dim">{t('auth.codeExpires')}</p>
      </div>
    </form>
  )
}
