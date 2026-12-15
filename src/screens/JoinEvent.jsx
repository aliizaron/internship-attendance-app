import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Badge, Button, Empty, Field, PhoneShell } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import api from '../lib/api.js'
import { parseISO, shortDate } from '../lib/format.js'

const TYPE_LABELS = {
  hackathon: { label: 'Hackathon', bg: 'var(--teal-100)', fg: 'var(--teal-600)' },
  conference: { label: 'Conference', bg: 'var(--status-excused-bg)', fg: 'var(--status-excused-fg)' },
  workplace: { label: 'Workplace', bg: 'var(--status-manual-bg)', fg: 'var(--status-manual-fg)' },
  occasion: { label: 'Occasion', bg: 'var(--amber-100)', fg: 'var(--amber-600)' },
  workshop: { label: 'Workshop', bg: 'var(--status-present-bg)', fg: 'var(--status-present-fg)' },
}

function parseJoinContext(codeProp, rawPath) {
  const source = rawPath || (typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '')
  const qIdx = source.indexOf('?')
  const params = qIdx >= 0 ? new URLSearchParams(source.slice(qIdx + 1)) : new URLSearchParams()

  let code = String(codeProp || params.get('code') || params.get('event') || '').trim()
  let token = String(params.get('t') || params.get('token') || params.get('qr') || '').trim()
  const checkedInHint = params.get('checkedIn') === '1'

  if (!token && (code.startsWith('evtk.') || code.startsWith('evtjoin.'))) {
    token = code
    const parts = code.split('.')
    code = parts[1] || ''
  }

  return { code, token, checkedInHint }
}

function formatEventSchedule(evt) {
  if (!evt) return ''
  const startRaw = evt.startDate || evt.date || ''
  const endRaw = evt.endDate || ''
  const formatD = (raw) => {
    if (!raw) return ''
    if (/^\d{4}-\d{2}-\d{2}/.test(String(raw))) {
      const d = parseISO(String(raw).slice(0, 10))
      if (!Number.isNaN(d.getTime())) return shortDate(d)
    }
    return String(raw)
  }
  const datePart =
    startRaw && endRaw && String(startRaw).slice(0, 10) !== String(endRaw).slice(0, 10)
      ? `${formatD(startRaw)} → ${formatD(endRaw)}`
      : formatD(startRaw)
  const timePart =
    evt.startTime && evt.endTime
      ? `${evt.startTime} – ${evt.endTime}`
      : evt.startTime || evt.endTime || ''
  if (datePart && timePart) return `${datePart} · ${timePart}`
  return datePart || timePart || 'Open schedule'
}

function formatTimeClock(isoStr) {
  if (!isoStr) return ''
  const d = new Date(isoStr)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

export function JoinEvent({ code: codeProp = '', rawPath = '' }) {
  const { profile, showToast } = useStore()
  const role = profile?.role || 'internee'
  const isInternee = role === 'internee'
  const defaultHome = ['super_admin', 'campus_admin', 'programme_admin', 'admin', 'auditor'].includes(role)
    ? '/admin'
    : role === 'supervisor'
      ? '/supervisor/roster'
      : '/home'

  const { code: targetCode, token: qrToken, checkedInHint } = useMemo(
    () => parseJoinContext(codeProp, rawPath),
    [codeProp, rawPath],
  )

  const [manualCodeInput, setManualCodeInput] = useState('')
  const [phase, setPhase] = useState(targetCode ? 'loading' : 'entry')
  // 'entry' | 'loading' | 'checking_in' | 'form' | 'present' | 'checked_out' | 'error'
  const [eventData, setEventData] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')
  const [statusBanner, setStatusBanner] = useState('')

  // Registration form state (for new attendees when custom fields or selection are needed)
  const [selectedTrack, setSelectedTrack] = useState('Participant')
  const [teamName, setTeamName] = useState('')
  const [customResponses, setCustomResponses] = useState({})
  const [fieldErrors, setFieldErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [checkoutBusy, setCheckoutBusy] = useState(false)

  const autoRunKeyRef = useRef('')

  const initFormFromEvent = useCallback((evt) => {
    const tracks = Array.isArray(evt?.tracks) && evt.tracks.length > 0 ? evt.tracks : ['Participant']
    setSelectedTrack(tracks[0])
    setTeamName('')
    const initial = {}
    if (Array.isArray(evt?.customFields)) {
      for (const cf of evt.customFields) {
        initial[cf.key] = ''
      }
    }
    setCustomResponses(initial)
    setFieldErrors({})
  }, [])

  const mergeEventAndAttendee = useCallback((baseEvent, res) => {
    const nextEvent = res?.event || baseEvent || null
    if (!nextEvent) return null
    const reg =
      res?.attendee ||
      res?.registration ||
      nextEvent.myRegistration ||
      baseEvent?.myRegistration ||
      null
    return {
      ...nextEvent,
      myRegistration: reg,
    }
  }, [])

  const runSmartJoinAndCheckin = useCallback(
    async (evt, { fromForm = false, track, team, responses } = {}) => {
      const wasRegisteredBefore = Boolean(evt?.myRegistration)
      const activeTrack = track || evt?.myRegistration?.track || evt?.tracks?.[0] || 'Participant'

      if (fromForm) {
        setSubmitting(true)
      } else {
        setPhase('checking_in')
      }
      setErrorMsg('')

      const smartPayload = {
        token: qrToken || undefined,
        ...(qrToken && qrToken.startsWith('evtk.') ? { qrToken } : {}),
        code: evt.code || undefined,
        passCode: evt.myRegistration?.passCode || undefined,
        track: activeTrack,
        badgeType: activeTrack,
        role: activeTrack,
        team: team ? team.trim() : undefined,
        teamName: team ? team.trim() : undefined,
        customResponses: responses !== undefined ? responses : undefined,
        method: qrToken ? 'qr_smart_scan' : 'smart_join',
      }

      try {
        let res = null
        try {
          res = await api.request(`/api/events/${encodeURIComponent(evt.id)}/smart-scan`, {
            method: 'POST',
            body: smartPayload,
          })
        } catch (smartErr) {
          if (smartErr?.status !== 404) {
            throw smartErr
          }

          // Graceful fallback if backend only exposes /register + /checkin
          let latestEvent = evt
          let passCode = evt.myRegistration?.passCode

          if (!evt.myRegistration) {
            const requiredFields = (evt.customFields || []).filter((f) => f.required)
            if (!fromForm && requiredFields.length > 0) {
              initFormFromEvent(evt)
              setPhase('form')
              setSubmitting(false)
              return
            }

            const regRes = await api.request(`/api/events/${encodeURIComponent(evt.id)}/register`, {
              method: 'POST',
              body: {
                track: activeTrack,
                badgeType: activeTrack,
                role: activeTrack,
                team: team ? team.trim() : undefined,
                teamName: team ? team.trim() : undefined,
                customResponses: responses || {},
              },
            })
            latestEvent = mergeEventAndAttendee(evt, regRes)
            passCode = regRes?.registration?.passCode || regRes?.passCode || passCode
          }

          const checkinBody = {
            code: evt.code || undefined,
            passCode: passCode || undefined,
            method: qrToken ? 'qr_smart_scan' : 'smart_join',
          }
          if (qrToken && qrToken.startsWith('evtk.')) {
            checkinBody.kioskToken = qrToken
          }

          res = await api.request(`/api/events/${encodeURIComponent(evt.id)}/checkin`, {
            method: 'POST',
            body: checkinBody,
          })
          res = {
            ...res,
            event: res?.event || latestEvent,
            registered: !wasRegisteredBefore,
            checkedIn: true,
          }
        }

        if (
          res?.status === 'needs_registration' ||
          res?.requiresRegistration ||
          res?.needsCustomFields ||
          (Array.isArray(res?.missingFields) && res.missingFields.length > 0)
        ) {
          initFormFromEvent(res?.event || evt)
          setPhase('form')
          return
        }

        const updated = mergeEventAndAttendee(evt, res)
        setEventData(updated)
        setPhase('present')

        const alreadyPresent = Boolean(res?.alreadyCheckedIn || res?.status === 'already_checked_in')
        const banner =
          res?.message ||
          (alreadyPresent
            ? 'Already checked in — your attendance is confirmed as Present.'
            : wasRegisteredBefore
              ? 'Welcome back — you are now marked Present!'
              : 'Joined programme and marked Present!')
        setStatusBanner(banner)
        showToast(
          wasRegisteredBefore
            ? `Marked Present in ${updated.title}`
            : `Joined & marked Present in ${updated.title}`,
        )
      } catch (err) {
        const needsFields =
          (err?.status === 400 || err?.status === 422) &&
          (err?.data?.requiresRegistration ||
            err?.data?.needsCustomFields ||
            err?.data?.field ||
            Array.isArray(err?.data?.missingFields) ||
            /missing required field|custom field|register first/i.test(err?.message || ''))

        if (needsFields) {
          initFormFromEvent(evt)
          if (fromForm && err?.data?.field) {
            setFieldErrors({ [err.data.field]: err.message })
          }
          setPhase('form')
          if (fromForm) {
            setErrorMsg(err?.message || 'Please complete the required fields.')
          }
          return
        }

        const msg = err?.message || 'Could not complete check-in for this programme.'
        setErrorMsg(msg)
        if (!fromForm) {
          setPhase('error')
        }
        showToast(msg)
      } finally {
        setSubmitting(false)
      }
    },
    [qrToken, initFormFromEvent, mergeEventAndAttendee, showToast],
  )

  const loadAndProcess = useCallback(async () => {
    if (!targetCode) {
      setPhase('entry')
      return
    }

    setPhase('loading')
    setErrorMsg('')
    setStatusBanner('')

    try {
      let evt = null
      try {
        const res = await api.request(`/api/events/${encodeURIComponent(targetCode)}`)
        evt = res?.event || res
      } catch (fetchErr) {
        if (fetchErr?.status === 404) {
          const listRes = await api.request(`/api/events?code=${encodeURIComponent(targetCode)}`)
          const list = Array.isArray(listRes) ? listRes : listRes?.events || []
          evt = list[0] || null
          if (!evt) throw fetchErr
        } else {
          throw fetchErr
        }
      }

      if (!evt || !evt.id) {
        throw new Error(`No open programme or event found for "${targetCode}".`)
      }

      setEventData(evt)

      const reg = evt.myRegistration
      const isAlreadyLivePresent = Boolean(reg?.activeSession)

      if (isAlreadyLivePresent) {
        setPhase('present')
        setStatusBanner(
          checkedInHint
            ? 'Checked in successfully — you are marked Present!'
            : 'You are registered and currently marked Present.',
        )
        return
      }

      if (reg) {
        // Already registered -> immediately mark Present!
        await runSmartJoinAndCheckin(evt, { fromForm: false })
        return
      }

      // New to the event/programme
      const customFields = Array.isArray(evt.customFields) ? evt.customFields : []
      const hasRequiredFields = customFields.some((f) => f.required)

      if (hasRequiredFields) {
        initFormFromEvent(evt)
        setPhase('form')
      } else {
        await runSmartJoinAndCheckin(evt, { fromForm: false })
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to load this programme or event.')
      setPhase('error')
    }
  }, [targetCode, checkedInHint, runSmartJoinAndCheckin, initFormFromEvent])

  useEffect(() => {
    const key = `${targetCode}::${qrToken}::${checkedInHint ? '1' : '0'}`
    if (autoRunKeyRef.current === key) return
    autoRunKeyRef.current = key
    loadAndProcess()
  }, [targetCode, qrToken, checkedInHint, loadAndProcess])

  const handleManualEntrySubmit = (e) => {
    e?.preventDefault()
    const clean = manualCodeInput.trim().toUpperCase()
    if (!clean) return
    navigate(`/join/${encodeURIComponent(clean)}`)
  }

  const handleFormSubmit = async (e) => {
    e?.preventDefault()
    if (!eventData || submitting) return

    const fields = Array.isArray(eventData.customFields) ? eventData.customFields : []
    const nextErrors = {}
    const cleaned = {}

    for (const cf of fields) {
      const rawVal = customResponses[cf.key]
      const trimmed = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim()
      if (cf.required && !trimmed) {
        nextErrors[cf.key] = `${cf.label} is required`
        continue
      }
      if (trimmed !== '') {
        if (cf.type === 'number') {
          const num = Number(trimmed)
          if (!Number.isFinite(num)) {
            nextErrors[cf.key] = `Enter a valid number for ${cf.label}`
            continue
          }
          cleaned[cf.key] = num
        } else {
          cleaned[cf.key] = trimmed
        }
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      showToast('Please complete all required fields')
      return
    }

    setFieldErrors({})
    await runSmartJoinAndCheckin(eventData, {
      fromForm: true,
      track: selectedTrack,
      team: teamName,
      responses: cleaned,
    })
  }

  const handleCheckOut = async () => {
    if (!eventData || checkoutBusy) return
    setCheckoutBusy(true)
    try {
      const res = await api.request(`/api/events/${encodeURIComponent(eventData.id)}/checkout`, {
        method: 'POST',
        body: {
          passCode: eventData.myRegistration?.passCode,
          code: eventData.code,
        },
      })
      const updated = mergeEventAndAttendee(eventData, res)
      setEventData(updated)
      setPhase('checked_out')
      showToast(`Checked out of ${updated.title}`)
    } catch (err) {
      showToast(err?.message || 'Could not check out right now')
    } finally {
      setCheckoutBusy(false)
    }
  }

  const typeMeta = TYPE_LABELS[String(eventData?.type || '').toLowerCase()] || TYPE_LABELS.conference
  const reg = eventData?.myRegistration || null
  const activeSession = reg?.activeSession || null
  const isLate = Boolean(activeSession?.isLate ?? reg?.isLate)

  return (
    <PhoneShell nav={isInternee}>
      <div className="app-header">
        <div className="row row-8">
          <button
            type="button"
            className="btn btn--icon"
            onClick={() => navigate(defaultHome)}
            aria-label="Back to home"
          >
            <Icon name="arrowLeft" size={20} />
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: 20, lineHeight: '24px' }}>
              Smart Programme Check-In
            </h1>
            <div className="caption muted">
              {targetCode ? `Code: ${targetCode}` : 'Join & mark yourself Present'}
            </div>
          </div>
        </div>
        {isInternee && (
          <button
            type="button"
            className="btn btn--icon"
            onClick={() => navigate('/scan')}
            aria-label="Open QR scanner"
            title="Scan QR code"
          >
            <Icon name="scan" size={18} />
          </button>
        )}
      </div>

      <div className="phone__body" style={{ paddingTop: 12 }}>
        {phase === 'entry' && (
          <div className="card card--flat stack stack-16">
            <div>
              <div className="eyebrow mb-4">Enter Event or Programme Code</div>
              <p className="body muted">
                Type the event or programme code shared by your supervisor, or scan its Smart QR.
              </p>
            </div>
            <form className="stack stack-12" onSubmit={handleManualEntrySubmit}>
              <Field label="Programme / Event Code" id="join-code-input">
                <input
                  id="join-code-input"
                  className="input mono"
                  style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }}
                  placeholder="e.g. KLA-HACK26"
                  value={manualCodeInput}
                  onChange={(e) => setManualCodeInput(e.target.value.toUpperCase())}
                />
              </Field>
              <Button type="submit" block disabled={!manualCodeInput.trim()}>
                Continue &amp; Check In
              </Button>
            </form>
            <div className="row row-8">
              <Button variant="secondary" style={{ flex: 1 }} onClick={() => navigate('/scan')}>
                <Icon name="scan" size={16} />
                Scan QR
              </Button>
              <Button variant="ghost" style={{ flex: 1 }} onClick={() => navigate('/events')}>
                Browse Events
              </Button>
            </div>
          </div>
        )}

        {(phase === 'loading' || phase === 'checking_in') && (
          <div className="card card--flat stack stack-16" style={{ padding: '28px 20px', alignItems: 'center', textAlign: 'center' }}>
            <span
              className="btn__spinner"
              style={{ width: 28, height: 28, color: 'var(--teal-600)' }}
            />
            <div className="stack stack-4">
              <div className="subheading">
                {phase === 'loading' ? 'Loading programme…' : 'Marking you Present…'}
              </div>
              <div className="caption muted">
                {eventData?.title
                  ? `Confirming attendance for ${eventData.title}`
                  : `Looking up ${targetCode}`}
              </div>
            </div>
          </div>
        )}

        {phase === 'error' && (
          <div className="stack stack-16">
            <div className="card card--flat stack stack-16">
              <Empty
                icon="alert"
                title="Could not complete check-in"
                body={errorMsg || 'This programme code may be invalid, expired, or awaiting Admin approval.'}
                action={
                  <div className="row row-8" style={{ marginTop: 8, width: '100%' }}>
                    <Button variant="secondary" style={{ flex: 1 }} onClick={loadAndProcess}>
                      Try Again
                    </Button>
                    <Button style={{ flex: 1 }} onClick={() => navigate(defaultHome)}>
                      Go Home
                    </Button>
                  </div>
                }
              />
            </div>
            {isInternee && (
              <Button variant="ghost" block onClick={() => navigate('/events')}>
                Browse All Approved Events
              </Button>
            )}
          </div>
        )}

        {phase === 'form' && eventData && (
          <div className="stack stack-16">
            <div className="card card--flat stack stack-12">
              <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '3px 9px',
                    borderRadius: 'var(--radius-full)',
                    fontSize: 11,
                    fontWeight: 600,
                    background: typeMeta.bg,
                    color: typeMeta.fg,
                  }}
                >
                  {typeMeta.label}
                </span>
                <span className="badge badge--excused">New Registration</span>
              </div>

              <div>
                <h2 className="heading">{eventData.title}</h2>
                <div className="caption muted mt-4">
                  {eventData.venue} · {formatEventSchedule(eventData)}
                </div>
              </div>

              <div className="inline-note inline-note--info">
                <Icon name="info" size={16} />
                <span>
                  You&apos;re new to this {eventData.type || 'programme'}. Fill in the quick details below to join and mark yourself <strong>Present</strong>.
                </span>
              </div>

              {errorMsg && (
                <div className="inline-note inline-note--error">
                  <Icon name="alert" size={16} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <form className="stack stack-16" onSubmit={handleFormSubmit}>
                {Array.isArray(eventData.tracks) && eventData.tracks.length > 1 && (
                  <Field label="Role / Track" id="join-track">
                    <select
                      id="join-track"
                      className="select"
                      value={selectedTrack}
                      onChange={(e) => setSelectedTrack(e.target.value)}
                    >
                      {eventData.tracks.map((tr) => (
                        <option key={tr} value={tr}>
                          {tr}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                {eventData.type === 'hackathon' && (
                  <Field label="Team / Squad (optional)" id="join-team">
                    <input
                      id="join-team"
                      className="input"
                      placeholder="e.g. Team Alpha"
                      value={teamName}
                      onChange={(e) => setTeamName(e.target.value)}
                    />
                  </Field>
                )}

                {(eventData.customFields || []).map((cf) => (
                  <Field
                    key={cf.key}
                    label={`${cf.label}${cf.required ? ' *' : ''}`}
                    id={`join-cf-${cf.key}`}
                    error={fieldErrors[cf.key]}
                  >
                    {cf.type === 'select' && Array.isArray(cf.options) && cf.options.length > 0 ? (
                      <select
                        id={`join-cf-${cf.key}`}
                        className="select"
                        value={customResponses[cf.key] ?? ''}
                        aria-invalid={fieldErrors[cf.key] ? 'true' : undefined}
                        onChange={(e) => {
                          setCustomResponses((prev) => ({ ...prev, [cf.key]: e.target.value }))
                          setFieldErrors((prev) => ({ ...prev, [cf.key]: '' }))
                        }}
                      >
                        <option value="">Select {cf.label}</option>
                        {cf.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`join-cf-${cf.key}`}
                        className="input"
                        type={cf.type === 'number' ? 'number' : 'text'}
                        placeholder={`Enter ${cf.label}`}
                        value={customResponses[cf.key] ?? ''}
                        aria-invalid={fieldErrors[cf.key] ? 'true' : undefined}
                        onChange={(e) => {
                          setCustomResponses((prev) => ({ ...prev, [cf.key]: e.target.value }))
                          setFieldErrors((prev) => ({ ...prev, [cf.key]: '' }))
                        }}
                      />
                    )}
                  </Field>
                ))}

                <Button type="submit" size="lg" block loading={submitting}>
                  Join &amp; Mark Me Present
                </Button>
              </form>
            </div>
          </div>
        )}

        {phase === 'present' && eventData && (
          <div className="stack stack-16">
            <div
              className="status-card"
              style={{
                borderColor: '#b6dac5',
                background: 'linear-gradient(180deg, #eff8f2 0%, #ffffff 42%)',
              }}
            >
              <div className="row between" style={{ gap: 8 }}>
                <span className="eyebrow" style={{ color: 'var(--status-present-fg)' }}>
                  Attendance Recorded
                </span>
                <Badge status={isLate ? 'late' : 'present'}>
                  {isLate ? 'Present · Late' : 'Present'}
                </Badge>
              </div>

              <div className="status-line" style={{ color: 'var(--status-present-fg)' }}>
                <Icon name="checkCircle" size={22} />
                <span>You&apos;re Marked Present</span>
              </div>

              <div>
                <div className="subheading">{eventData.title}</div>
                <div className="caption muted mt-4">
                  {eventData.venue} · {formatEventSchedule(eventData)}
                </div>
              </div>

              {statusBanner && (
                <div className="inline-note inline-note--info">
                  <Icon name="check" size={16} />
                  <span>{statusBanner}</span>
                </div>
              )}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10,
                  paddingTop: 6,
                }}
              >
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="caption muted">Pass Code</div>
                  <div className="mono strong ink" style={{ fontSize: 13, marginTop: 2 }}>
                    {reg?.passCode || eventData.code}
                  </div>
                </div>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--paper)',
                    border: '1px solid var(--line)',
                  }}
                >
                  <div className="caption muted">Checked In</div>
                  <div className="mono strong ink" style={{ fontSize: 13, marginTop: 2 }}>
                    {formatTimeClock(activeSession?.checkInAt || reg?.checkedInAt) || 'Just now'}
                  </div>
                </div>
              </div>

              {reg?.passPayload && (
                <div
                  style={{
                    marginTop: 4,
                    padding: 16,
                    borderRadius: 'var(--radius-md)',
                    background: '#fff',
                    border: '1px solid var(--line)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <QRCodeSVG value={String(reg.passPayload)} size={156} level="M" includeMargin />
                  <div className="caption muted">
                    {reg.track || 'Participant'} · Show to marshal if requested
                  </div>
                </div>
              )}

              <div className="stack stack-8 mt-8">
                <Button size="lg" block onClick={() => navigate(defaultHome)}>
                  Done · Back to Home
                </Button>
                <div className="row row-8">
                  {isInternee && (
                    <Button
                      variant="secondary"
                      style={{ flex: 1 }}
                      onClick={() => navigate('/events')}
                    >
                      My Events
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    style={{ flex: 1 }}
                    loading={checkoutBusy}
                    onClick={handleCheckOut}
                  >
                    Check Out Now
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {phase === 'checked_out' && eventData && (
          <div className="card card--flat stack stack-16">
            <div className="status-line" style={{ color: 'var(--teal-600)' }}>
              <Icon name="checkCircle" size={20} />
              <span>Session Checked Out</span>
            </div>
            <div>
              <div className="subheading">{eventData.title}</div>
              <div className="caption muted mt-4">
                Sessions attended: {reg?.sessionsAttended || 1} · Total time:{' '}
                {reg?.totalMinutesSpent || 0} min
              </div>
            </div>
            <div className="row row-8">
              <Button style={{ flex: 1 }} onClick={() => runSmartJoinAndCheckin(eventData, { fromForm: false })}>
                Check In Again
              </Button>
              <Button variant="secondary" style={{ flex: 1 }} onClick={() => navigate(defaultHome)}>
                Back to Home
              </Button>
            </div>
          </div>
        )}
      </div>
    </PhoneShell>
  )
}
