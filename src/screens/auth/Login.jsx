import { useEffect, useRef, useState } from 'react'
import { Button, Field, Logo } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { navigate } from '../../router.jsx'

export function Login() {
  const { login } = useStore()
  const [email, setEmail] = useState('adaeze@example.com')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = (e) => {
    e.preventDefault()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError('')
    setBusy(true)
    setTimeout(() => {
      login(email)
      setBusy(false)
      navigate('/verify')
    }, 450)
  }

  return (
    <div className="auth">
      <Logo />
      <form className="auth__main" onSubmit={submit}>
        <div className="stack stack-12">
          <h1 className="display-m">Log in</h1>
          <p className="body-lg muted" style={{ maxWidth: 320 }}>
            Use the email address your programme has on file.
          </p>
        </div>
        <Field label="Email address" id="email" error={error}>
          <input
            id="email"
            className="input"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck="false"
            placeholder="you@example.com"
            value={email}
            aria-invalid={error ? 'true' : undefined}
            onChange={(e) => {
              setEmail(e.target.value)
              setError('')
            }}
          />
        </Field>
        <Button type="submit" block loading={busy}>
          Continue
        </Button>
        <p className="caption muted center">We'll send a 6-digit code. No password to remember.</p>
      </form>
      <div className="auth__foot">
        <span className="caption muted">
          Trouble logging in? <span className="strong">Ask your supervisor.</span>
        </span>
      </div>
    </div>
  )
}

export function Verify() {
  const { email, onboarded, showToast } = useStore()
  const [digits, setDigits] = useState(['', '', '', '', '', ''])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resendIn, setResendIn] = useState(24)
  const refs = useRef([])

  useEffect(() => {
    if (resendIn <= 0) return
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000)
    return () => clearTimeout(t)
  }, [resendIn])

  const value = digits.join('')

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
    refs.current[Math.min(text.length, 5)]?.focus()
  }

  const verify = (e) => {
    e?.preventDefault()
    if (value.length < 6) return
    setBusy(true)
    setTimeout(() => {
      setBusy(false)
      if (value === '482913') {
        navigate(onboarded ? '/home' : '/days')
      } else {
        setError('That code is incorrect. 4 attempts left.')
      }
    }, 500)
  }

  return (
    <form
      className="auth"
      onSubmit={verify}
      style={{ justifyContent: 'flex-start' }}
    >
      <div className="row row-8" style={{ marginBottom: 24 }}>
        <button
          type="button"
          className="btn btn--icon"
          onClick={() => navigate('/login')}
          aria-label="Back"
        >
          <Icon name="chevronLeft" size={20} />
        </button>
      </div>
      <div className="auth__main" style={{ marginTop: 8 }}>
        <div className="stack stack-12">
          <h1 className="heading">Check your email</h1>
          <p className="body muted">
            We sent a 6-digit code to <span className="strong ink">{email || 'adaeze@example.com'}</span>.{' '}
            <button type="button" className="text-btn" onClick={() => navigate('/login')}>
              Change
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
            {error}
          </div>
        ) : (
          <div className="inline-note inline-note--info">
            <Icon name="info" size={16} />
            Demo code: <span className="mono strong">482 913</span>
            <button
              type="button"
              className="text-btn"
              style={{ marginLeft: 'auto' }}
              onClick={() => setDigits(['4', '8', '2', '9', '1', '3'])}
            >
              Use it
            </button>
          </div>
        )}

        <Button type="submit" block disabled={value.length < 6} loading={busy}>
          Verify
        </Button>

        <div className="row between caption muted">
          <span>
            {resendIn > 0 ? (
              <>
                Didn't get it? Resend in <span className="mono">0:{String(resendIn).padStart(2, '0')}</span>
              </>
            ) : (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setResendIn(24)
                  showToast('New code sent')
                }}
              >
                Send a new code
              </button>
            )}
          </span>
        </div>
        <p className="caption dim">The code expires in 10 minutes.</p>
      </div>
    </form>
  )
}
