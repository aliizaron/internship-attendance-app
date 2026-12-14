import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { Button, Field, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { getKioskToken } from '../lib/api.js'
import { navigate } from '../router.jsx'

const SCAN_INTERVAL_MS = 120

export function Scanner({ mode = 'in' }) {
  const store = useStore()
  const [help, setHelp] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [manualCode, setManualCode] = useState('')
  const [manualError, setManualError] = useState('')
  const [demoOpen, setDemoOpen] = useState(false)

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

  const submitScan = useCallback(
    async (payload) => {
      if (processingRef.current) return
      processingRef.current = true
      setSubmitting(true)
      try {
        const res = await store.scanCode({ mode, ...payload })
        const outcome = res?.outcome || 'invalid'
        navigate(`/result/${outcome}`)
      } catch (err) {
        processingRef.current = false
        setDetected(false)
        setSubmitting(false)
        const errOutcome = err?.data?.outcome || (
          ['expired', 'already', 'closed', 'device', 'invalid', 'queued'].includes(err?.code)
            ? err.code
            : null
        )
        if (payload.backupCode && (!errOutcome || errOutcome === 'invalid')) {
          setManualError(err?.message || 'Code not recognized. Check the 6 characters on the kiosk.')
          return
        }
        if (errOutcome) {
          navigate(`/result/${errOutcome}`)
          return
        }
        if (err?.status === 0 || err?.code === 'NETWORK_ERROR') {
          navigate('/result/queued')
          return
        }
        store.showToast(err?.message || 'Scan failed. Please try again.')
      }
    },
    [mode, store],
  )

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
    setDetected(false)
    setSubmitting(false)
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

  const runDemoOutcome = async (simulate) => {
    if (simulate === 'valid') {
      try {
        const siteSlug =
          store.profile?.campusId ||
          String(store.profile?.campus || 'lagos-main')
            .toLowerCase()
            .replace(/\s+/g, '-')
        const tokenData = await getKioskToken(siteSlug)
        if (tokenData?.payload) {
          await submitScan({ qrPayload: tokenData.payload })
          return
        }
      } catch {
        /* fallback to simulated valid if kiosk endpoint is unreachable */
      }
    }
    await submitScan({ simulate })
  }

  const demoOutcomes = checkout
    ? [
        ['Valid code', 'valid'],
        ['Code expired', 'expired'],
        ['Invalid code', 'invalid'],
        ['No connection', 'queued'],
      ]
    : [
        ['Valid code', 'valid'],
        ['Code expired', 'expired'],
        ['Already checked in', 'already'],
        ['Outside window', 'closed'],
        ['Device not approved', 'device'],
        ['Invalid code', 'invalid'],
        ['Saved offline', 'queued'],
      ]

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

          <div className="demo-scan" style={{ padding: demoOpen ? 14 : '10px 14px' }}>
            <button
              type="button"
              onClick={() => setDemoOpen((o) => !o)}
              aria-expanded={demoOpen}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                color: '#c98a2e',
              }}
            >
              <span className="demo-scan__label" style={{ marginBottom: 0 }}>
                Simulate outcome (Demo)
              </span>
              <Icon
                name="chevronDown"
                size={15}
                style={{
                  transform: demoOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform 160ms ease',
                }}
              />
            </button>
            {demoOpen && (
              <div className="demo-scan__grid" style={{ marginTop: 10 }}>
                {demoOutcomes.map(([label, sim]) => (
                  <button
                    key={sim}
                    type="button"
                    disabled={submitting}
                    onClick={() => runDemoOutcome(sim)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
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
