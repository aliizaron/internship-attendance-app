import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { ADMIN_CAMPUSES } from '../../data/seed.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

function slugifySite(name) {
  return (name || 'kampala-central').toLowerCase().replace(/\s+/g, '-')
}

function resolveSessionMeta(rawState, nowMin) {
  if (rawState) {
    const s = String(rawState).toLowerCase()
    if (s.includes('cancel')) return { label: 'Cancelled', tone: 'absent' }
    if (s.includes('close')) return { label: 'Closed', tone: 'manual' }
    if (s.includes('check')) return { label: 'Check-out', tone: 'excused' }
    if (s.includes('late')) return { label: 'Late', tone: 'late' }
    if (s.includes('pre')) return { label: 'Pre-open', tone: 'manual' }
    if (s.includes('open')) return { label: 'Open', tone: 'present' }
  }
  if (nowMin < 7 * 60 + 30) return { label: 'Pre-open', tone: 'manual' }
  if (nowMin <= 8 * 60 + 15) return { label: 'Open', tone: 'present' }
  if (nowMin < 15 * 60 + 30) return { label: 'Late', tone: 'late' }
  if (nowMin < 18 * 60) return { label: 'Check-out', tone: 'excused' }
  return { label: 'Closed', tone: 'manual' }
}

function normalizeDisplay(raw, nowMin) {
  const name = raw.name || raw.campus || raw.siteName || raw.site || 'Project Location'
  const site = raw.site || slugifySite(name)
  const online =
    typeof raw.online === 'boolean'
      ? raw.online
      : (raw.status || raw.display || 'online').toLowerCase() === 'online'
  const secondsSinceHeartbeat =
    raw.secondsSinceHeartbeat ??
    raw.silenceSeconds ??
    raw.secondsSinceRotation ??
    (online ? 4 : 360)
  const silenceAlert =
    typeof raw.silenceAlert === 'boolean'
      ? raw.silenceAlert
      : !online || Number(secondsSinceHeartbeat) >= 300 || Number(raw.missedChecks || 0) >= 5
  const sessionMeta = resolveSessionMeta(
    raw.sessionState || raw.sessionStatus || raw.session?.state || raw.fallbackSessionState,
    nowMin,
  )

  return {
    site,
    name,
    online,
    silenceAlert,
    secondsSinceHeartbeat,
    sessionMeta,
    lastRotation: raw.lastRotation || raw.lastRotationAgo || raw.rotatedAt || (online ? '4 s ago' : raw.lastSeen || '14:02'),
    uptime: raw.uptime || (online ? '99.9%' : '94.2%'),
    missedChecks: raw.missedChecks ?? (online ? 0 : 3),
    token: raw.token || raw.code || null,
    tokenId: raw.tokenId || raw.activeTokenId || raw.token || raw.site || site,
    expected: raw.expected ?? 0,
    present: raw.present ?? 0,
    late: raw.late ?? 0,
    absent: raw.absent ?? 0,
  }
}

export function DisplayHealth() {
  const store = useStore()
  const profile = store.profile || store.user || {}
  const role = profile.role || store.role || 'supervisor'
  const isAuditor = role === 'auditor'
  const nowMin = store.nowMin ?? (store.now ? store.now.getHours() * 60 + store.now.getMinutes() : 492)

  const [liveDisplays, setLiveDisplays] = useState(null)
  const [loading, setLoading] = useState(false)
  const [rotatingSite, setRotatingSite] = useState(null)
  const [revokingSite, setRevokingSite] = useState(null)

  const refreshDisplays = useCallback(
    async (notify = false) => {
      setLoading(true)
      try {
        if (api?.getDisplays) {
          const res = await api.getDisplays()
          const list = Array.isArray(res) ? res : res?.displays || res?.campuses || []
          if (list.length > 0) setLiveDisplays(list)
        } else if (store.refreshSupervisor) {
          await store.refreshSupervisor()
        }
        if (notify) store.showToast('Display health refreshed')
      } catch {
        if (notify) store.showToast('Could not reach display health endpoint')
      } finally {
        setLoading(false)
      }
    },
    [store],
  )

  useEffect(() => {
    refreshDisplays(false)
  }, [])

  const displays = useMemo(() => {
    const source =
      (Array.isArray(liveDisplays) && liveDisplays.length > 0 && liveDisplays) ||
      (Array.isArray(store.displays) && store.displays.length > 0 && store.displays) ||
      ADMIN_CAMPUSES
    const fallbackSessionState = store.sessionToday?.state || store.sessionToday?.status
    return source.map((d) => normalizeDisplay({ ...d, fallbackSessionState }, nowMin))
  }, [liveDisplays, store.displays, store.sessionToday, nowMin])

  const offlineDisplays = useMemo(() => displays.filter((d) => !d.online), [displays])
  const silenceAlerts = useMemo(() => displays.filter((d) => d.silenceAlert), [displays])

  const handleRotate = async (campus) => {
    if (isAuditor) return
    setRotatingSite(campus.site)
    try {
      if (store.rotateDisplay) {
        await store.rotateDisplay(campus.site)
      } else if (api?.rotateDisplay) {
        await api.rotateDisplay(campus.site)
        store.showToast(`Rotated QR code for ${campus.name}`)
      } else {
        store.showToast(`Rotated QR code for ${campus.name}`)
      }
      await refreshDisplays(false)
    } catch {
      store.showToast(`Failed to rotate code for ${campus.name}`)
    } finally {
      setRotatingSite(null)
    }
  }

  const handleRevoke = async (campus) => {
    if (isAuditor) return
    setRevokingSite(campus.site)
    const tokenTarget = campus.tokenId || campus.token || campus.site
    const reason = 'Revoked by supervisor from Display Health'
    try {
      if (store.revokeKioskToken) {
        await store.revokeKioskToken(tokenTarget, reason)
      } else if (api?.revokeKioskToken) {
        await api.revokeKioskToken(tokenTarget, reason)
      } else {
        await api.request(`/api/kiosk/tokens/${encodeURIComponent(tokenTarget)}/revoke`, {
          method: 'POST',
          body: { reason },
        })
      }
      store.showToast(`Revoked active kiosk token for ${campus.name}`)
      await refreshDisplays(false)
    } catch (err) {
      store.showToast(err?.message || `Failed to revoke token for ${campus.name}`)
    } finally {
      setRevokingSite(null)
    }
  }

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Displays"
        title="Display health"
        meta="Each attendance screen rotates its code every 60 seconds and heartbeats every 30 seconds (5-min silence alert threshold)."
        actions={
          <Button variant="secondary" onClick={() => refreshDisplays(true)} loading={loading}>
            <Icon name="refresh" size={16} />
            Refresh
          </Button>
        }
      />

      {silenceAlerts.length > 0 && (
        <div className="inline-note inline-note--warn mb-16" role="alert">
          <Icon name="alert" size={16} />
          <span>
            <strong>5-min silence alert active:</strong>{' '}
            {silenceAlerts.map((d) => d.name).join(', ')} exceeded the 5-minute heartbeat silence threshold.
          </span>
        </div>
      )}

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {displays.map((d) => (
          <div
            key={d.site}
            className="card"
            style={!d.online || d.silenceAlert ? { borderColor: 'var(--amber-500)' } : undefined}
          >
            <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="eyebrow">{d.name}</span>
              <div className="row row-8">
                <Badge status={d.sessionMeta.tone}>{d.sessionMeta.label}</Badge>
                <span className={`badge badge--${d.online ? 'present' : 'held'}`}>
                  <Icon name={d.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                  {d.online ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            <div className="row between mt-12" style={{ gap: 8 }}>
              <span className="mono-sm muted">
                {d.online ? `Last rotation ${d.lastRotation}` : `Last seen ${d.lastRotation}`}
              </span>
              <span
                className={`badge ${d.silenceAlert ? 'badge--absent' : 'badge--present'}`}
                title="5-minute heartbeat silence monitor"
              >
                {d.silenceAlert ? '5-min silence alert' : 'Heartbeat OK'}
              </span>
            </div>

            <div className="caption dim mt-4">
              {d.online
                ? `Uptime ${d.uptime} · today${d.token ? ` · ${d.token}` : ''}`
                : `Checked every 30 s · ${d.missedChecks} checks missed`}
            </div>

            {!isAuditor && (
              <div className="row row-8 mt-16">
                <Button
                  variant="secondary"
                  onClick={() => handleRotate(d)}
                  loading={rotatingSite === d.site}
                  disabled={revokingSite === d.site}
                  style={{ height: 36, fontSize: 13, flex: 1 }}
                >
                  <Icon name="refresh" size={14} />
                  Rotate code now
                </Button>
                <Button
                  variant="danger"
                  onClick={() => handleRevoke(d)}
                  loading={revokingSite === d.site}
                  disabled={rotatingSite === d.site}
                  style={{ height: 36, fontSize: 13, flex: 1 }}
                >
                  <Icon name="lock" size={14} />
                  Revoke active token
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="table-wrap mt-24">
        <table className="table">
          <thead>
            <tr>
              <th>Project Location</th>
              <th>Session</th>
              <th>Display</th>
              <th>5-min Alert</th>
              <th className="num">Expected</th>
              <th className="num">Present</th>
              <th className="num">Late</th>
              <th className="num">Absent</th>
              <th>Last rotation</th>
              {!isAuditor && <th style={{ textAlign: 'right' }}>Controls</th>}
            </tr>
          </thead>
          <tbody>
            {displays.map((d) => (
              <tr key={d.site}>
                <td className="strong">{d.name}</td>
                <td>
                  <Badge status={d.sessionMeta.tone}>{d.sessionMeta.label}</Badge>
                </td>
                <td>
                  <span className={`badge badge--${d.online ? 'present' : 'held'}`}>
                    <Icon name={d.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                    {d.online ? 'Online' : 'Offline'}
                  </span>
                </td>
                <td>
                  <span className={`badge ${d.silenceAlert ? 'badge--absent' : 'badge--present'}`}>
                    {d.silenceAlert ? 'Silence alert' : 'OK'}
                  </span>
                </td>
                <td className="num">{d.expected}</td>
                <td className="num">{d.present}</td>
                <td className="num">{d.late}</td>
                <td className="num">{d.absent}</td>
                <td className="mono-sm muted">{d.lastRotation}</td>
                {!isAuditor && (
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div className="row row-8" style={{ justifyContent: 'flex-end' }}>
                      <button
                        className="text-btn"
                        onClick={() => handleRotate(d)}
                        disabled={rotatingSite === d.site || revokingSite === d.site}
                      >
                        {rotatingSite === d.site ? 'Rotating…' : 'Rotate code'}
                      </button>
                      <button
                        className="text-btn"
                        style={{ color: 'var(--danger)' }}
                        onClick={() => handleRevoke(d)}
                        disabled={revokingSite === d.site || rotatingSite === d.site}
                      >
                        {revokingSite === d.site ? 'Revoking…' : 'Revoke token'}
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {offlineDisplays.length > 0 ? (
        <div className="inline-note inline-note--warn mt-16">
          <Icon name="wifiOff" size={16} />
          <span>
            {offlineDisplays.map((d) => d.name).join(', ')}{' '}
            {offlineDisplays.length === 1 ? 'is' : 'are'} currently offline. Expired codes fail safely so
            scans are rejected until the display reconnects. Ask the site to check power and network, or
            use manual entry.
          </span>
        </div>
      ) : (
        <div className="inline-note inline-note--info mt-16">
          <Icon name="checkCircle" size={16} />
          <span>All location attendance displays are online and rotating codes every 60 seconds.</span>
        </div>
      )}
    </SupervisorShell>
  )
}
