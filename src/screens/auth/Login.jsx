import { useEffect, useRef, useState } from 'react'
import { Button, Field, Logo, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'
import { getDeviceInfo } from '../../lib/device.js'
import { t } from '../../lib/i18n.js'

const GIS_SCRIPT_ID = 'google-identity-services'
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client'

const GOOGLE_PRESETS = [
  {
    label: 'Internee',
    name: 'Adaeze Okafor',
    email: 'adaeze@example.com',
    role: 'internee',
  },
  {
    label: 'Supervisor',
    name: 'Dr. Chinedu Eze',
    email: 'supervisor@ias.edu',
    role: 'supervisor',
  },
  {
    label: 'Campus Admin',
    name: 'Kemi Adeola',
    email: 'campus.admin@ias.edu',
    role: 'campus_admin',
  },
  {
    label: 'Programme Admin',
    name: 'Programme Admin',
    email: 'admin@ias.edu',
    role: 'programme_admin',
  },
  {
    label: 'Auditor',
    name: 'Compliance Auditor',
    email: 'auditor@ias.edu',
    role: 'auditor',
  },
]

const ADMIN_LANDING_ROLES = new Set(['admin', 'programme_admin', 'campus_admin', 'auditor'])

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
  const { requestOtp, loginWithGoogle, authConfig, onboarded, showToast } = useStore()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [googleModalOpen, setGoogleModalOpen] = useState(false)
  const [gisReady, setGisReady] = useState(false)
  const gisBtnRef = useRef(null)

  const demoMode = Boolean(authConfig?.demoMode)
  const googleClientId =
    authConfig?.googleClientId || import.meta.env.VITE_GOOGLE_CLIENT_ID || ''

  useEffect(() => {
    if (!googleClientId) return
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
  }, [googleClientId, loginWithGoogle, onboarded, showToast])

  const handleGoogleClick = () => {
    setError('')
    if (googleClientId && gisReady && window.google?.accounts?.id) {
      window.google.accounts.id.prompt((notification) => {
        if ((notification.isNotDisplayed() || notification.isSkippedMoment()) && demoMode) {
          setGoogleModalOpen(true)
        }
      })
      return
    }
    if (demoMode) {
      setGoogleModalOpen(true)
    } else {
      setError('Google sign-in is not configured on this server. Use email verification instead.')
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    const trimmed = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setError(t('auth.invalidEmail'))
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

  const showGoogleButton = Boolean(googleClientId) || demoMode

  return (
    <div className="auth">
      <Logo />
      <div className="auth__main">
        <div className="stack stack-12">
          <h1 className="display-m">{t('auth.loginTitle')}</h1>
          <p className="body-lg muted" style={{ maxWidth: 320 }}>
            {t('auth.loginSubtitle')}
          </p>
        </div>

        {showGoogleButton && (
          <>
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
          </>
        )}

        <form className="stack stack-16" onSubmit={submit}>
          <Field label={t('auth.emailLabel')} id="email" error={error}>
            <input
              id="email"
              className="input"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck="false"
              placeholder={t('auth.emailPlaceholder')}
              value={email}
              aria-invalid={error ? 'true' : undefined}
              onChange={(e) => {
                setEmail(e.target.value)
                setError('')
              }}
            />
          </Field>
          <Button type="submit" block loading={busy}>
            {t('auth.continueWithEmail')}
          </Button>
          <p className="caption muted center">{t('auth.otpHint')}</p>
        </form>
      </div>

      <div className="auth__foot">
        <span className="caption muted">
          {t('auth.troublePrefix')} <span className="strong">{t('auth.troubleAction')}</span>
        </span>
      </div>

      {demoMode && googleModalOpen && (
        <GoogleEmailModal
          googleClientId={googleClientId}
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

function GoogleEmailModal({ googleClientId, onClose, onSignedIn }) {
  const { loginWithGoogle } = useStore()
  const [gEmail, setGEmail] = useState('')
  const [gName, setGName] = useState('')
  const [gRole, setGRole] = useState('internee')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const pickPreset = (preset) => {
    setGEmail(preset.email)
    setGName(preset.name)
    setGRole(preset.role)
    setError('')
  }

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
        role: gRole,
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
      title={t('auth.googleModalTitle')}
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
        <div className="stack stack-8">
          <span className="eyebrow">{t('auth.quickPick')}</span>
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            {GOOGLE_PRESETS.map((p) => {
              const active = gEmail.toLowerCase() === p.email.toLowerCase()
              return (
                <button
                  key={p.email}
                  type="button"
                  className={'btn ' + (active ? 'btn--primary' : 'btn--secondary')}
                  style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
                  onClick={() => pickPreset(p)}
                >
                  {p.label}
                  <span style={{ opacity: 0.78, fontWeight: 400 }}>· {p.email}</span>
                </button>
              )
            })}
          </div>
        </div>

        <Field label={t('auth.googleEmailLabel')} id="google-email" error={error}>
          <input
            id="google-email"
            className="input"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={t('auth.emailPlaceholder')}
            value={gEmail}
            aria-invalid={error ? 'true' : undefined}
            onChange={(e) => {
              const next = e.target.value
              setGEmail(next)
              setError('')
              const matched = GOOGLE_PRESETS.find(
                (p) => p.email.toLowerCase() === next.trim().toLowerCase(),
              )
              if (matched) {
                setGName(matched.name)
                setGRole(matched.role)
              } else {
                setGName('')
              }
            }}
          />
        </Field>

        <Field label={t('auth.fullNameLabel')} id="google-name">
          <input
            id="google-name"
            className="input"
            type="text"
            placeholder="Adaeze Okafor"
            value={gName}
            onChange={(e) => setGName(e.target.value)}
          />
        </Field>

        <div className="field">
          <span className="field__label">{t('auth.accountRoleLabel')}</span>
          <div className="row row-8" style={{ flexWrap: 'wrap' }}>
            {[
              ['internee', 'Internee'],
              ['supervisor', 'Supervisor'],
              ['campus_admin', 'Campus Admin'],
              ['programme_admin', 'Programme Admin'],
              ['auditor', 'Auditor'],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={'btn ' + (gRole === val ? 'btn--primary' : 'btn--secondary')}
                style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                onClick={() => setGRole(val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!googleClientId && (
          <div className="inline-note inline-note--info">
            <Icon name="info" size={16} />
            <span>
              Using local Google email sign-in. Set{' '}
              <span className="mono strong">VITE_GOOGLE_CLIENT_ID</span> (and backend{' '}
              <span className="mono strong">GOOGLE_CLIENT_ID</span>) to enable live Google OAuth.
            </span>
          </div>
        )}
      </form>
    </Sheet>
  )
}

export function Verify() {
  const { pendingEmail, email, demoOtpCode, onboarded, verifyOtp, requestOtp, showToast } =
    useStore()
  const targetEmail = pendingEmail || email || 'adaeze@example.com'

  const [digits, setDigits] = useState(['', '', '', '', '', ''])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [attemptsLeft, setAttemptsLeft] = useState(5)
  const [resendIn, setResendIn] = useState(24)
  const refs = useRef([])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [resendIn])

  const value = digits.join('')
  const formattedDemoCode =
    demoOtpCode && demoOtpCode.length === 6
      ? `${demoOtpCode.slice(0, 3)} ${demoOtpCode.slice(3)}`
      : demoOtpCode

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
    if (value.length < 6 || busy) return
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
    if (resending) return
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

        {error ? (
          <div className="inline-note inline-note--error">
            <Icon name="alert" size={16} />
            <span>{error}</span>
          </div>
        ) : demoOtpCode ? (
          <div className="inline-note inline-note--info">
            <Icon name="info" size={16} />
            <span>
              {t('auth.demoCode')} <span className="mono strong">{formattedDemoCode}</span>
            </span>
            <button
              type="button"
              className="text-btn"
              style={{ marginLeft: 'auto' }}
              onClick={() => setDigits(String(demoOtpCode).slice(0, 6).split(''))}
            >
              {t('auth.useCode')}
            </button>
          </div>
        ) : null}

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
