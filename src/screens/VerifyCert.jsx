import { useCallback, useEffect, useState } from 'react'
import { Button, Field, Logo } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import api from '../lib/api.js'
import { navigate } from '../router.jsx'

function ShieldCheckIcon({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.5 4.5 5.5v6c0 5 3.2 8.7 7.5 10 4.3-1.3 7.5-5 7.5-10v-6L12 2.5Z" />
      <path d="m8.8 12.2 2.2 2.2 4.4-4.6" />
    </svg>
  )
}

function ShieldAlertIcon({ size = 28 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.5 4.5 5.5v6c0 5 3.2 8.7 7.5 10 4.3-1.3 7.5-5 7.5-10v-6L12 2.5Z" />
      <path d="M12 8.5v4.2" />
      <path d="M12 15.8h.01" />
    </svg>
  )
}

function formatDate(raw) {
  if (!raw) return '—'
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return String(raw)
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function formatHours(val) {
  if (val === undefined || val === null || val === '') return '—'
  const num = Number(val)
  if (Number.isNaN(num)) return String(val)
  const rounded = Math.round(num * 10) / 10
  return `${rounded} hrs`
}

function formatRate(val) {
  if (val === undefined || val === null || val === '') return '—'
  if (typeof val === 'string' && val.includes('%')) return val
  const num = Number(val)
  if (Number.isNaN(num)) return String(val)
  return `${Math.round(num)}%`
}

function normalizeCertificate(res, fallbackCode) {
  const cert = res?.certificate || res?.data || res
  if (!cert || typeof cert !== 'object') return null
  if (res?.valid === false || res?.verified === false || cert.valid === false || cert.verified === false) {
    return null
  }
  const internName = cert.internName || cert.name || cert.fullName || cert.user?.name || ''
  if (!internName && !cert.certificateCode && !cert.code) return null

  return {
    internName: internName || 'Verified Member',
    studentRef:
      cert.studentRef ||
      cert.studentId ||
      cert.studentNumber ||
      cert.ref ||
      cert.user?.studentRef ||
      '—',
    programme: cert.programme || cert.program || cert.cohort || cert.user?.programme || '—',
    campus: cert.campus || cert.site || cert.location || cert.user?.campus || '—',
    verifiedHours:
      cert.verifiedHours ?? cert.totalHoursWorked ?? cert.hoursWorked ?? cert.hours ?? null,
    attendanceRate:
      cert.attendanceRate ?? cert.attendancePct ?? cert.punctualityPct ?? cert.compliancePct ?? null,
    issuedDate: cert.issuedDate || cert.issuedAt || cert.generatedAt || cert.createdAt || null,
    certificateCode: cert.certificateCode || cert.code || fallbackCode,
    status: cert.status || 'Verified',
  }
}

export function VerifyCert({ code: propCode = '' }) {
  const initialCode = (() => {
    if (propCode) {
      try {
        return decodeURIComponent(propCode).trim()
      } catch {
        return String(propCode).trim()
      }
    }
    if (typeof window !== 'undefined') {
      const m = window.location.hash.match(/^#\/verify-cert\/([^?#]+)/)
      if (m?.[1]) {
        try {
          return decodeURIComponent(m[1]).trim()
        } catch {
          return m[1].trim()
        }
      }
    }
    return ''
  })()

  const [inputCode, setInputCode] = useState(initialCode)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // { status: 'verified', cert } | { status: 'not_found', message, code }

  const runVerification = useCallback(async (rawCode) => {
    const cleaned = String(rawCode || '').trim().toUpperCase()
    if (!cleaned) {
      setResult(null)
      return
    }
    setBusy(true)
    try {
      const res = await api.verifyCertificate(cleaned)
      const cert = normalizeCertificate(res, cleaned)
      if (cert) {
        setResult({ status: 'verified', cert })
      } else {
        setResult({
          status: 'not_found',
          code: cleaned,
          message: res?.message || 'No authentic attendance certificate matched this code.',
        })
      }
    } catch (err) {
      setResult({
        status: 'not_found',
        code: cleaned,
        message:
          err?.status === 404
            ? 'No authentic attendance certificate matched this verification code.'
            : err?.message || 'Unable to verify this certificate code right now.',
      })
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (initialCode) {
      setInputCode(initialCode)
      runVerification(initialCode)
    }
  }, [initialCode, runVerification])

  const handleSubmit = (e) => {
    e.preventDefault()
    const cleaned = inputCode.trim()
    if (!cleaned) return
    navigate(`/verify-cert/${encodeURIComponent(cleaned)}`)
    runVerification(cleaned)
  }

  return (
    <div
      style={{
        minHeight: 'calc(100vh - 34px)',
        background: 'var(--paper)',
        padding: '32px 16px 56px',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <div style={{ width: '100%', maxWidth: 640 }}>
        {/* Header */}
        <div
          className="row between"
          style={{
            marginBottom: 28,
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <Logo />
          <a
            href="#/login"
            onClick={(e) => {
              e.preventDefault()
              navigate('/login')
            }}
            className="btn btn--ghost"
            style={{
              height: 36,
              padding: '0 12px',
              fontSize: 13,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Icon name="arrowLeft" size={15} />
            Back to IAS Login
          </a>
        </div>

        {/* Hero + Lookup Card */}
        <div
          className="card"
          style={{
            background: 'var(--white)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-xl)',
            padding: '28px 24px',
            boxShadow: 'var(--shadow-1)',
          }}
        >
          <div className="stack stack-8" style={{ marginBottom: 20 }}>
            <span className="eyebrow" style={{ color: 'var(--teal-600)' }}>
              Public Credential Verification
            </span>
            <h1 className="display-m" style={{ color: 'var(--ink-900)', lineHeight: 1.2 }}>
              Verify an Attendance &amp; Completion Certificate
            </h1>
            <p className="body muted">
              Organizations, partners, and employers can independently confirm the authenticity of
              an attendance &amp; completion certificate using its unique verification code.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="stack stack-12">
            <Field
              label="Certificate Verification Code"
              id="cert-code-input"
              hint="Example format: IAS-CERT-2026-A1B2C3"
            >
              <div className="row row-8" style={{ alignItems: 'stretch', flexWrap: 'wrap' }}>
                <input
                  id="cert-code-input"
                  className="input mono"
                  type="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck="false"
                  placeholder="IAS-CERT-2026-..."
                  value={inputCode}
                  onChange={(e) => setInputCode(e.target.value)}
                  style={{ flex: '1 1 240px', letterSpacing: '0.04em' }}
                />
                <Button
                  type="submit"
                  loading={busy}
                  disabled={!inputCode.trim()}
                  style={{ flex: '0 0 auto' }}
                >
                  <Icon name="search" size={16} />
                  Verify Certificate
                </Button>
              </div>
            </Field>
          </form>
        </div>

        {/* Verified Result */}
        {result?.status === 'verified' && (
          <section
            aria-label="Verified Certificate Details"
            style={{
              marginTop: 20,
              background: 'var(--white)',
              border: '1.5px solid #9bd0b5',
              borderRadius: 'var(--radius-xl)',
              overflow: 'hidden',
              boxShadow: 'var(--shadow-2)',
            }}
          >
            {/* Green Shield Banner */}
            <div
              style={{
                background: 'var(--status-present-bg)',
                color: 'var(--status-present-fg)',
                padding: '20px 24px',
                borderBottom: '1px solid #cce6d8',
                display: 'flex',
                alignItems: 'center',
                gap: 14,
              }}
            >
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 'var(--radius-full)',
                  background: '#1f6f4a',
                  color: '#ffffff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flex: 'none',
                  boxShadow: '0 4px 12px rgba(31, 111, 74, 0.25)',
                }}
              >
                <ShieldCheckIcon size={26} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                  }}
                >
                  Verified Authentic Certificate
                </div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    fontFamily: 'var(--font-display)',
                    color: 'var(--ink-900)',
                    marginTop: 2,
                  }}
                >
                  {result.cert.internName}
                </div>
                <div className="caption" style={{ color: '#245c42', marginTop: 2 }}>
                  Issued by Attendance &amp; Activity System · Tamper-evident record confirmed
                </div>
              </div>
            </div>

            {/* Metadata Grid */}
            <div style={{ padding: '22px 24px' }}>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: 16,
                }}
              >
                <MetaCell label="Member Name" value={result.cert.internName} strong />
                <MetaCell label="Member / Staff ID" value={result.cert.studentRef} mono />
                <MetaCell label="Programme" value={result.cert.programme} />
                <MetaCell label="Project Location" value={result.cert.campus} />
                <MetaCell
                  label="Verified Hours"
                  value={formatHours(result.cert.verifiedHours)}
                  accent
                />
                <MetaCell
                  label="Attendance Rate"
                  value={formatRate(result.cert.attendanceRate)}
                  accent
                />
                <MetaCell label="Issued Date" value={formatDate(result.cert.issuedDate)} />
                <MetaCell label="Certificate Code" value={result.cert.certificateCode} mono />
              </div>

              <div
                style={{
                  marginTop: 20,
                  paddingTop: 16,
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <span className="caption muted">
                  Verification lookup completed directly against the official IAS attendance ledger.
                </span>
                <span
                  className="mono"
                  style={{
                    fontSize: 12,
                    padding: '4px 10px',
                    borderRadius: 'var(--radius-full)',
                    background: 'var(--status-present-bg)',
                    color: 'var(--status-present-fg)',
                    fontWeight: 600,
                  }}
                >
                  STATUS: AUTHENTIC
                </span>
              </div>
            </div>
          </section>
        )}

        {/* Not Found / Unverified State */}
        {result?.status === 'not_found' && (
          <section
            aria-label="Certificate Not Found"
            style={{
              marginTop: 20,
              background: 'var(--white)',
              border: '1.5px solid #e5b8b8',
              borderRadius: 'var(--radius-xl)',
              padding: '24px',
              boxShadow: 'var(--shadow-1)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 'var(--radius-full)',
                  background: 'var(--danger-bg)',
                  color: 'var(--danger)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flex: 'none',
                }}
              >
                <ShieldAlertIcon size={24} />
              </div>
              <div className="stack stack-8" style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: 'var(--danger)',
                  }}
                >
                  Not Found / Unverified
                </div>
                <h2
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    fontFamily: 'var(--font-display)',
                    color: 'var(--ink-900)',
                  }}
                >
                  We could not verify this certificate
                </h2>
                <p className="body muted">{result.message}</p>
                {result.code && (
                  <p className="caption muted">
                    Checked code: <span className="mono strong">{result.code}</span>
                  </p>
                )}
                <p className="caption muted" style={{ marginTop: 4 }}>
                  Double-check the code printed on the PDF certificate (including hyphens) or ask
                  the member to regenerate their official certificate.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* Footer Back Link */}
        <div
          style={{
            marginTop: 28,
            textAlign: 'center',
          }}
        >
          <a
            href="#/login"
            onClick={(e) => {
              e.preventDefault()
              navigate('/login')
            }}
            className="text-btn"
            style={{ fontSize: 13.5, color: 'var(--teal-600)', fontWeight: 600 }}
          >
            ← Back to IAS Login
          </a>
        </div>
      </div>
    </div>
  )
}

function MetaCell({ label, value, mono = false, strong = false, accent = false }) {
  return (
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 'var(--radius-md)',
        background: 'var(--paper)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.06em',
          color: 'var(--text-secondary)',
          marginBottom: 4,
        }}
      >
        {label}
      </div>
      <div
        className={mono ? 'mono' : undefined}
        style={{
          fontSize: accent ? 17 : 14.5,
          fontWeight: strong || accent ? 700 : 500,
          color: accent ? 'var(--teal-600)' : 'var(--ink-900)',
          wordBreak: 'break-word',
        }}
      >
        {value || '—'}
      </div>
    </div>
  )
}

export default VerifyCert
