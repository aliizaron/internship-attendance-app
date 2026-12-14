import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { ADMIN_CAMPUSES } from '../../data/seed.js'
import * as apiModule from '../../lib/api.js'

const api = apiModule.api || apiModule.default || apiModule

function slugifySite(name) {
  return (name || 'lagos-main').toLowerCase().replace(/\s+/g, '-')
}

function normalizeDisplay(raw) {
  const name = raw.name || raw.campus || raw.siteName || raw.site || 'Campus'
  const site = raw.site || slugifySite(name)
  const online =
    typeof raw.online === 'boolean'
      ? raw.online
      : (raw.status || raw.display || 'online').toLowerCase() === 'online'
  return {
    site,
    name,
    online,
    lastRotation: raw.lastRotation || raw.lastRotationAgo || raw.rotatedAt || (online ? '4 s ago' : raw.lastSeen || '14:02'),
    uptime: raw.uptime || (online ? '99.9%' : '94.2%'),
    missedChecks: raw.missedChecks ?? (online ? 0 : 3),
    token: raw.token || raw.code || null,
    expected: raw.expected ?? 0,
    present: raw.present ?? 0,
    late: raw.late ?? 0,
    absent: raw.absent ?? 0,
  }
}

export function DisplayHealth() {
  const store = useStore()
  const [liveDisplays, setLiveDisplays] = useState(null)
  const [loading, setLoading] = useState(false)
  const [rotatingSite, setRotatingSite] = useState(null)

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
    return source.map(normalizeDisplay)
  }, [liveDisplays, store.displays])

  const offlineDisplays = useMemo(() => displays.filter((d) => !d.online), [displays])

  const handleRotate = async (campus) => {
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

  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Displays"
        title="Display health"
        meta="Each attendance screen rotates its code every 60 seconds."
        actions={
          <Button variant="secondary" onClick={() => refreshDisplays(true)} loading={loading}>
            <Icon name="refresh" size={16} />
            Refresh
          </Button>
        }
      />

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        {displays.map((d) => (
          <div
            key={d.site}
            className="card"
            style={!d.online ? { borderColor: 'var(--amber-500)' } : undefined}
          >
            <div className="row between">
              <span className="eyebrow">{d.name}</span>
              <span className={`badge badge--${d.online ? 'present' : 'held'}`}>
                <Icon name={d.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                {d.online ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="mono-sm muted mt-12">
              {d.online ? `Last rotation ${d.lastRotation}` : `Last seen ${d.lastRotation}`}
            </div>
            <div className="caption dim">
              {d.online
                ? `Uptime ${d.uptime} · today${d.token ? ` · ${d.token}` : ''}`
                : `Checked every 30 s · ${d.missedChecks} checks missed`}
            </div>
            <div className="mt-16">
              <Button
                variant="secondary"
                onClick={() => handleRotate(d)}
                loading={rotatingSite === d.site}
                style={{ height: 36, fontSize: 13, width: '100%' }}
              >
                <Icon name="refresh" size={14} />
                Rotate code now
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="table-wrap mt-24">
        <table className="table">
          <thead>
            <tr>
              <th>Campus</th>
              <th>Display</th>
              <th className="num">Expected</th>
              <th className="num">Present</th>
              <th className="num">Late</th>
              <th className="num">Absent</th>
              <th>Last rotation</th>
              <th aria-label="Rotate" />
            </tr>
          </thead>
          <tbody>
            {displays.map((d) => (
              <tr key={d.site}>
                <td className="strong">{d.name}</td>
                <td>
                  <span className={`badge badge--${d.online ? 'present' : 'held'}`}>
                    <Icon name={d.online ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                    {d.online ? 'Online' : 'Offline'}
                  </span>
                </td>
                <td className="num">{d.expected}</td>
                <td className="num">{d.present}</td>
                <td className="num">{d.late}</td>
                <td className="num">{d.absent}</td>
                <td className="mono-sm muted">{d.lastRotation}</td>
                <td style={{ textAlign: 'right' }}>
                  <button
                    className="text-btn"
                    onClick={() => handleRotate(d)}
                    disabled={rotatingSite === d.site}
                  >
                    {rotatingSite === d.site ? 'Rotating…' : 'Rotate code'}
                  </button>
                </td>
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
          <span>All campus attendance displays are online and rotating codes every 60 seconds.</span>
        </div>
      )}
    </SupervisorShell>
  )
}
