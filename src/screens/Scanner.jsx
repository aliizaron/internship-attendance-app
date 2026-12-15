import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Button, Field, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import api from '../lib/api.js'

const SCAN_INTERVAL_MS = 120
const OFFLINE_QUEUE_KEY = 'ias-offline-queue-v1'

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function formatClientTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  const oh = pad(Math.floor(abs / 60))
  const om = pad(abs % 60)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${oh}:${om}`
}

function readDeepLinkToken() {
  if (typeof window === 'undefined') return ''
  const hash = window.location.hash || ''
  const qIdx = hash.indexOf('?')
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1))
    const hashToken = hashParams.get('t')
    if (hashToken && hashToken.trim()) return hashToken.trim()
  }
  if (window.location.search) {
    const searchParams = new URLSearchParams(window.location.search)
    const searchToken = searchParams.get('t')
    if (searchToken && searchToken.trim()) return searchToken.trim()
  }
  return ''
}

function parseSmartEventQR(rawInput) {
  if (!rawInput) return null
  const raw = String(rawInput).trim()
  if (!raw) return null

  const joinHashIdx = raw.indexOf('#/join/')
  if (joinHashIdx >= 0) {
    return { kind: 'join-route', route: raw.slice(joinHashIdx + 1) }
  }
  if (raw.startsWith('/join/')) {
    return { kind: 'join-route', route: raw }
  }
  if (raw === '#/join' || raw.endsWith('#/join')) {
    return { kind: 'join-route', route: '/join' }
  }

  let token = ''
  let eventId = ''
  let eventCode = ''

  if (raw.startsWith('evtk.') || raw.startsWith('evtjoin.')) {
    token = raw
  } else if (raw.startsWith('{')) {
    try {
      const obj = JSON.parse(raw)
      const cand = String(obj?.token || obj?.qrToken || obj?.t || '').trim()
      if (cand.startsWith('evtk.') || cand.startsWith('evtjoin.')) {
        token = cand
        eventId = String(obj?.eventId || '').trim()
        eventCode = String(obj?.eventCode || obj?.code || '').trim()
      }
    } catch {
      /* ignore invalid JSON */
    }
  } else {
    const qParts = []
    const hashIdx = raw.indexOf('#')
    if (hashIdx >= 0) {
      const hashStr = raw.slice(hashIdx + 1)
      const hqIdx = hashStr.indexOf('?')
      if (hqIdx >= 0) qParts.push(new URLSearchParams(hashStr.slice(hqIdx + 1)))
    }
    const qIdx = raw.indexOf('?')
    if (qIdx >= 0 && (hashIdx < 0 || qIdx < hashIdx)) {
      const endIdx = hashIdx >= 0 ? hashIdx : raw.length
      qParts.push(new URLSearchParams(raw.slice(qIdx + 1, endIdx)))
    }

    for (const sp of qParts) {
      const candToken = String(sp.get('t') || sp.get('token') || sp.get('qr') || '').trim()
      if (candToken.startsWith('evtk.') || candToken.startsWith('evtjoin.')) {
        token = candToken
      }
      if (!eventId) eventId = String(sp.get('event') || sp.get('eventId') || '').trim()
      if (!eventCode) eventCode = String(sp.get('code') || sp.get('eventCode') || '').trim()
    }

    if (!token) {
      const tokenMatch = /(?:evtk|evtjoin)\.[A-Za-z0-9_.-]+/.exec(raw)
      if (tokenMatch) token = tokenMatch[0]
    }
  }

  if (!token) return null

  if (!eventId) {
    const parts = token.split('.')
    if (parts.length >= 2 && parts[1]) {
      eventId = parts[1]
    }
  }

  return {
    kind: 'smart-token',
    token,
    eventId,
    eventCode,
    raw,
  }
}

export function Scanner({ mode = 'in' }) {
  const store = useStore()
  const [help, setHelp] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [manualCode, setManualCode] = useState('')
  const [manualError, setManualError] = useState('')

  const [facingMode, setFacingMode] = useState('environment')
  const [torch, setTorch] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [cameraStatus, setCameraStatus] = useState('starting') // 'starting' | 'ready' | 'error'
  const [cameraError, setCameraError] = useState('')
  const [detected, setDetected] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const rafRef = useRef(null)
  const fileInputRef = useRef(null)
  const processingRef = useRef(false)
  const lastScanRef = useRef(0)
  const deepLinkHandledRef = useRef('')

  const checkout = mode === 'out'

  const stopStream = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop()
        } catch {
          /* ignore track stop errors */
        }
      })
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const queueOfflineScan = useCallback(
    async (entry) => {
      const item = {
        idempotencyKey: entry.idempotencyKey,
        mode: entry.mode,
        qrPayload: entry.qrPayload ?? null,
        backupCode: entry.backupCode ?? null,
        clientTime: entry.clientTime,
      }
      if (typeof store.enqueueOfflineScan === 'function') {
        await store.enqueueOfflineScan(item)
        return
      }
      try {
        const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
        const list = raw ? JSON.parse(raw) : []
        const arr = Array.isArray(list) ? list : []
        if (!arr.some((q) => q.idempotencyKey === item.idempotencyKey)) {
          arr.push(item)
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(arr))
        }
      } catch {
        /* ignore storage errors */
      }
    },
    [store],
  )

  const handleSmartEventQR = useCallback(
    async (smart, rawPayload) => {
      if (smart.kind === 'join-route') {
        stopStream()
        processingRef.current = false
        setSubmitting(false)
        navigate(smart.route)
        return
      }

      const targetId = smart.eventId || smart.eventCode
      if (!targetId) {
        stopStream()
        processingRef.current = false
        setSubmitting(false)
        navigate(`/join?t=${encodeURIComponent(smart.token)}`)
        return
      }

      try {
        const res = await api.request(`/api/events/${encodeURIComponent(targetId)}/smart-scan`, {
          method: 'POST',
          body: {
            token: smart.token,
            ...(smart.token && smart.token.startsWith('evtk.') ? { qrToken: smart.token } : {}),
            qrPayload: rawPayload,
            code: smart.eventCode || undefined,
            method: 'qr_smart_scan',
          },
        })

        if (
          res?.status === 'needs_registration' ||
          res?.requiresRegistration ||
          res?.needsCustomFields ||
          (Array.isArray(res?.missingFields) && res.missingFields.length > 0)
        ) {
          stopStream()
          processingRef.current = false
          setSubmitting(false)
          navigate(
            `/join/${encodeURIComponent(smart.eventCode || targetId)}?t=${encodeURIComponent(smart.token)}`,
          )
          return
        }

        stopStream()
        processingRef.current = false
        setSubmitting(false)
        const evtTitle = res?.event?.title || 'programme'
        const evtCode = res?.event?.code || smart.eventCode || targetId
        store.showToast(res?.message || `Marked Present in ${evtTitle}`)
        navigate(`/join/${encodeURIComponent(evtCode)}?checkedIn=1`)
      } catch (err) {
        const isExpiredOrForbidden =
          err?.status === 403 ||
          (err?.status === 400 && /expired|invalid|signature/i.test(err?.message || ''))
        if (isExpiredOrForbidden) {
          processingRef.current = false
          setDetected(false)
          setSubmitting(false)
          store.showToast(err?.message || 'Event QR token is invalid or expired. Please rescan.')
          return
        }

        // Fall back to #/join/:code for custom fields or if /smart-scan endpoint is unavailable (404)
        stopStream()
        processingRef.current = false
        setSubmitting(false)
        navigate(
          `/join/${encodeURIComponent(smart.eventCode || targetId)}?t=${encodeURIComponent(smart.token)}`,
        )
      }
    },
    [stopStream, store],
  )

  const submitScan = useCallback(
    async (payload) => {
      if (processingRef.current) return
      processingRef.current = true
      setSubmitting(true)

      const smart = parseSmartEventQR(payload.qrPayload)
      if (smart) {
        await handleSmartEventQR(smart, payload.qrPayload)
        return
      }

      const idempotencyKey = payload.idempotencyKey || generateIdempotencyKey()
      const clientTime = payload.clientTime || formatClientTime()
      const scanPayload = {
        qrPayload: payload.qrPayload ?? null,
        backupCode: payload.backupCode ?? null,
        mode,
        idempotencyKey,
        clientTime,
      }

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
      if (isOffline) {
        try {
          await queueOfflineScan(scanPayload)
        } finally {
          processingRef.current = false
          setSubmitting(false)
          navigate('/result/queued')
        }
        return
      }

      try {
        const res = await store.scanCode(scanPayload)
        const outcome =
          res?.outcome ||
          (res?.held ? 'held' : res?.queued ? 'queued' : 'invalid')
        navigate(`/result/${outcome}`)
      } catch (err) {
        const networkFailure =
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          err?.status === 0 ||
          err?.code === 'NETWORK_ERROR' ||
          err?.name === 'TypeError'

        if (networkFailure) {
          await queueOfflineScan(scanPayload)
          processingRef.current = false
          setDetected(false)
          setSubmitting(false)
          navigate('/result/queued')
          return
        }

        processingRef.current = false
        setDetected(false)
        setSubmitting(false)

        const errOutcome =
          err?.data?.outcome ||
          (['expired', 'already', 'closed', 'device', 'invalid', 'queued', 'held'].includes(err?.code)
            ? err.code
            : null)

        if (payload.backupCode && (!errOutcome || errOutcome === 'invalid')) {
          setManualError(err?.message || 'Code not recognized. Check the 6 characters on the kiosk.')
          return
        }
        if (errOutcome) {
          navigate(`/result/${errOutcome}`)
          return
        }
        store.showToast(err?.message || 'Scan failed. Please try again.')
      }
    },
    [mode, store, queueOfflineScan, handleSmartEventQR],
  )

  // Support native camera deep-link (?t=t1....) on mount
  useEffect(() => {
    const deepToken = readDeepLinkToken()
    if (!deepToken || deepLinkHandledRef.current === deepToken) return
    deepLinkHandledRef.current = deepToken

    if (typeof window !== 'undefined' && window.location.search) {
      const sp = new URLSearchParams(window.location.search)
      if (sp.has('t')) {
        sp.delete('t')
        const nextSearch = sp.toString()
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`
        window.history.replaceState(null, '', cleanUrl)
      }
    }

    setDetected(true)
    submitScan({ qrPayload: deepToken })
  }, [submitScan])

  const submitDetectedQR = useCallback(
    (qrPayload) => {
      if (processingRef.current) return
      setDetected(true)
      setTimeout(() => {
        submitScan({ qrPayload })
      }, 240)
    },
    [submitScan],
  )

  useEffect(() => {
    let cancelled = false
    processingRef.current = false
    if (!deepLinkHandledRef.current) {
      setDetected(false)
      setSubmitting(false)
    }
    setTorch(false)
    setTorchSupported(false)
    setCameraStatus('starting')
    setCameraError('')

    async function startCamera() {
      stopStream()

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraStatus('error')
          setCameraError(
            'Camera access is not supported in this browser. Upload a QR screenshot or enter the 6-digit kiosk code instead.',
          )
        }
        return
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }

        const track = stream.getVideoTracks()[0]
        const caps = track?.getCapabilities?.()
        if (caps && 'torch' in caps) {
          setTorchSupported(true)
        }

        setCameraStatus('ready')
      } catch (err) {
        if (cancelled) return
        setCameraStatus('error')
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser, or use Upload QR Image / Manual Code below.',
          )
        } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          setCameraError(
            'No camera hardware was found on this device. Upload a QR screenshot or enter the 6-digit kiosk code.',
          )
        } else {
          setCameraError(
            'Could not start the camera preview. Upload a QR screenshot or enter the 6-digit kiosk code.',
          )
        }
      }
    }

    startCamera()

    return () => {
      cancelled = true
      stopStream()
    }
  }, [facingMode, stopStream])

  useEffect(() => {
    if (cameraStatus !== 'ready') return

    const scanFrame = (ts) => {
      rafRef.current = requestAnimationFrame(scanFrame)

      if (
        processingRef.current ||
        manualOpen ||
        help ||
        ts - lastScanRef.current < SCAN_INTERVAL_MS
      ) {
        return
      }
      lastScanRef.current = ts

      const video = videoRef.current
      const canvas = canvasRef.current
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return
      }

      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      })

      if (code?.data) {
        submitDetectedQR(code.data)
      }
    }

    rafRef.current = requestAnimationFrame(scanFrame)
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [cameraStatus, manualOpen, help, submitDetectedQR])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0]
    if (!track) {
      store.showToast('Start camera first to use the torch')
      return
    }
    const next = !torch
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] })
      setTorch(next)
    } catch {
      store.showToast('Flashlight is not supported on this camera')
    }
  }

  const flipCamera = () => {
    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
  }

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        const maxDim = 1600
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = canvasRef.current || document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        ctx.drawImage(img, 0, 0, w, h)
        const imageData = ctx.getImageData(0, 0, w, h)
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        })
        if (code?.data) {
          submitDetectedQR(code.data)
        } else {
          store.showToast('No QR code found in that image')
        }
      } catch {
        store.showToast('Could not read that image')
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      store.showToast('Could not load that image')
    }
    img.src = url
  }

  const submitManualCode = async (e) => {
    e?.preventDefault()
    const clean = manualCode.trim().toUpperCase()
    if (clean.length < 6) {
      setManualError('Enter the 6-character code shown below the kiosk QR.')
      return
    }
    setManualError('')
    await submitScan({ backupCode: clean })
  }

  const cornerStyle = detected
    ? { borderColor: '#2ec4b6', boxShadow: '0 0 12px rgba(46, 196, 182, 0.55)' }
    : undefined

  return (
    <div className="phone">
      <div className="scanner">
        <div className="scanner__preview" style={{ overflow: 'hidden' }}>
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: cameraStatus === 'ready' ? 'block' : 'none',
              transform: facingMode === 'user' ? 'scaleX(-1)' : undefined,
            }}
          />
        </div>
        <canvas ref={canvasRef} style={{ display: 'none' }} />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileUpload}
          style={{ display: 'none' }}
          aria-label="Upload QR image"
        />
        <div className="scanner__grain" style={{ pointerEvents: 'none' }} />

        <div className="scanner__top">
          <button
            className="round-btn"
            style={{ width: 40, height: 40 }}
            onClick={() => navigate('/home')}
            aria-label="Close scanner"
          >
            <Icon name="x" size={20} />
          </button>
          <span style={{ fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#cfdde1' }}>
            {checkout ? 'Check out' : 'Check in'}
          </span>
          <div className="row row-8">
            <button
              className="round-btn"
              style={{ width: 40, height: 40, opacity: 0.85 }}
              onClick={flipCamera}
              aria-label="Flip camera"
              title="Switch front/rear camera"
            >
              <Icon name="refresh" size={17} />
            </button>
            <button
              className="round-btn"
              style={{
                width: 40,
                height: 40,
                opacity: torch ? 1 : torchSupported ? 0.85 : 0.45,
                borderColor: torch ? '#c98a2e' : undefined,
                color: torch ? '#f5c469' : undefined,
              }}
              onClick={toggleTorch}
              aria-label="Toggle torch"
              aria-pressed={torch}
              title={torchSupported ? 'Toggle flashlight' : 'Flashlight'}
            >
              <Icon name="zap" size={18} />
            </button>
          </div>
        </div>

        <div className="scanner__cutout">
          <span className="scanner__shade" />
          <span className="scanner__corner scanner__corner--tl" style={cornerStyle} />
          <span className="scanner__corner scanner__corner--tr" style={cornerStyle} />
          <span className="scanner__corner scanner__corner--bl" style={cornerStyle} />
          <span className="scanner__corner scanner__corner--br" style={cornerStyle} />
          {!detected && cameraStatus === 'ready' && <span className="scan-line" />}
          {detected && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                zIndex: 4,
                display: 'grid',
                placeItems: 'center',
                background: 'rgba(13, 115, 119, 0.28)',
                borderRadius: 8,
              }}
            >
              <span className="badge badge--present" style={{ fontSize: 13, height: 30, padding: '0 12px' }}>
                <Icon name="check" size={14} strokeWidth={2.4} />
                {submitting ? 'Verifying…' : 'QR locked'}
              </span>
            </div>
          )}
          {cameraStatus === 'error' && (
            <div
              style={{
                position: 'absolute',
                inset: 12,
                zIndex: 4,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                gap: 10,
                padding: 12,
                background: 'rgba(11, 31, 38, 0.88)',
                borderRadius: 8,
              }}
            >
              <Icon name="camera" size={24} style={{ color: '#c98a2e' }} />
              <div className="caption" style={{ color: '#e6eef0', lineHeight: 1.4 }}>
                {cameraError}
              </div>
            </div>
          )}
        </div>

        <p className="scanner__hint">
          {cameraStatus === 'starting'
            ? 'Starting camera…'
            : cameraStatus === 'error'
              ? 'Use a QR screenshot or the 6-digit kiosk code below.'
              : checkout
                ? 'Point at the code to record your check-out.'
                : 'Point at the code on the attendance screen.'}
        </p>

        <div className="scanner__bottom">
          <div className="row row-8" style={{ width: '100%' }}>
            <button
              type="button"
              className="btn btn--secondary"
              style={{
                flex: 1,
                height: 42,
                fontSize: 13,
                background: 'rgba(255,255,255,0.12)',
                borderColor: 'rgba(255,255,255,0.22)',
                color: '#fff',
              }}
              onClick={() => fileInputRef.current?.click()}
              disabled={submitting}
            >
              <Icon name="file" size={16} />
              Upload QR Image
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              style={{
                flex: 1,
                height: 42,
                fontSize: 13,
                background: 'rgba(255,255,255,0.12)',
                borderColor: 'rgba(255,255,255,0.22)',
                color: '#fff',
              }}
              onClick={() => {
                setManualError('')
                setManualOpen(true)
              }}
              disabled={submitting}
            >
              <Icon name="qr" size={16} />
              Enter Kiosk Code
            </button>
          </div>

          <div className="scanner__controls">
            <span style={{ width: 48 }} />
            <button
              type="button"
              className="text-btn"
              style={{ color: '#cfdde1' }}
              onClick={() => setHelp(true)}
            >
              Can&apos;t scan?
            </button>
            <button
              type="button"
              className="round-btn"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload QR image"
              title="Upload QR image"
            >
              <Icon name="camera" size={20} />
            </button>
          </div>
        </div>
      </div>

      {manualOpen && (
        <Sheet
          title="Enter 6-digit Kiosk Code"
          onClose={() => !submitting && setManualOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setManualOpen(false)} disabled={submitting}>
                Cancel
              </Button>
              <Button onClick={submitManualCode} loading={submitting}>
                {checkout ? 'Check out' : 'Check in'}
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitManualCode}>
            <p className="body muted">
              Type the 6-character code displayed underneath the QR code on the campus kiosk screen.
            </p>
            <Field label="Kiosk backup code" id="kiosk-backup-code" error={manualError}>
              <input
                id="kiosk-backup-code"
                className="input mono"
                style={{
                  fontSize: 22,
                  letterSpacing: '0.24em',
                  textTransform: 'uppercase',
                  textAlign: 'center',
                }}
                maxLength={6}
                autoFocus
                autoComplete="one-time-code"
                placeholder="A1B2C3"
                value={manualCode}
                onChange={(e) => {
                  setManualCode(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6))
                  setManualError('')
                }}
              />
            </Field>
          </form>
        </Sheet>
      )}

      {help && (
        <Sheet
          title="Can't scan?"
          onClose={() => setHelp(false)}
          footer={
            <>
              <button className="btn btn--ghost" onClick={() => setHelp(false)}>
                Close
              </button>
              <button
                className="btn btn--secondary"
                onClick={() => {
                  setHelp(false)
                  setManualOpen(true)
                }}
              >
                Enter Kiosk Code
              </button>
              <button
                className="btn btn--primary"
                onClick={() => {
                  setHelp(false)
                  navigate('/requests?new=1')
                }}
              >
                Ask supervisor
              </button>
            </>
          }
        >
          <div className="stack stack-16">
            <p className="body muted">
              Make sure the code is on the attendance screen at the entrance, not a poster or a
              forwarded photo.
            </p>
            <div className="inline-note inline-note--info">
              <Icon name="info" size={16} />
              The screen refreshes every 60 seconds. You can also upload a photo of the QR or type the
              6-character backup code shown underneath it.
            </div>
            <p className="body muted">
              If the camera still won&apos;t work, your supervisor can record your attendance for you.
            </p>
          </div>
        </Sheet>
      )}
    </div>
  )
}
