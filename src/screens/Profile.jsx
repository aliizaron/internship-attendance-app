import { useEffect, useState } from 'react'
import { Button, Field, PhoneShell, Sheet } from '../components/ui.jsx'
import { Icon } from '../components/icons.jsx'
import { useStore } from '../data/store.jsx'
import { navigate } from '../router.jsx'
import { DAY_LONG, DAY_NAMES, minutesOf } from '../data/seed.js'
import api from '../lib/api.js'
import { iso, longDate, parseISO } from '../lib/format.js'

function formatHoursShort(val) {
  const n = Number(val || 0)
  if (!Number.isFinite(n)) return '0'
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function computeFallbackHours(records = []) {
  let mins = 0
  for (const r of records) {
    if (r.status !== 'present' && r.status !== 'late' && r.status !== 'manual') continue
    if (r.in && r.out) {
      mins += Math.max(0, minutesOf(r.out) - minutesOf(r.in))
    } else if (r.in) {
      mins += 8 * 60
    }
  }
  return Math.round((mins / 60) * 10) / 10
}

function formatDateValue(val) {
  if (!val) return '—'
  if (/^\d{4}-\d{2}-\d{2}/.test(val)) {
    const d = parseISO(val.slice(0, 10))
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    }
  }
  return val
}

function resolveDeviceMeta(profile) {
  if (profile.deviceRemovalRequested) {
    return {
      badge: 'held',
      icon: 'clock',
      label: 'Removal requested',
      subtitle: 'Waiting for supervisor approval',
    }
  }
  const statusRaw = (
    profile.deviceStatus ||
    (profile.deviceApproved === false ? 'pending' : 'approved')
  ).toLowerCase()

  if (statusRaw === 'pending' || statusRaw === 'unapproved') {
    return {
      badge: 'held',
      icon: 'clock',
      label: 'Pending approval',
      subtitle: 'Waiting for supervisor approval',
    }
  }
  if (statusRaw === 'removed' || statusRaw === 'revoked' || statusRaw === 'none') {
    return {
      badge: 'absent',
      icon: 'x',
      label: 'Removed',
      subtitle: 'No active bound phone',
    }
  }
  return {
    badge: 'present',
    icon: 'check',
    label: 'Approved',
    subtitle: 'Approved · this phone only',
  }
}

export function Profile() {
  const store = useStore()
  const { profile, days, now, todayRecord } = store
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removing, setRemoving] = useState(false)

  const [editingPhone, setEditingPhone] = useState(false)
  const [phoneDraft, setPhoneDraft] = useState(profile.phone || '')
  const [savedPhone, setSavedPhone] = useState(profile.phone || '')
  const [savingPhone, setSavingPhone] = useState(false)

  const [muteReminders, setMuteReminders] = useState(
    Boolean(profile.notificationPrefs?.muteReminders),
  )
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadingCert, setDownloadingCert] = useState(false)

  useEffect(() => {
    setSavedPhone(profile.phone || '')
    if (!editingPhone) setPhoneDraft(profile.phone || '')
  }, [profile.phone, editingPhone])

  useEffect(() => {
    setMuteReminders(Boolean(profile.notificationPrefs?.muteReminders))
  }, [profile.notificationPrefs?.muteReminders])

  const ordered = [...days].sort((a, b) => DAY_NAMES.indexOf(a) - DAY_NAMES.indexOf(b))
  const deviceId = profile.deviceId || profile.boundDeviceId || ''
  const deviceMeta = resolveDeviceMeta(profile)

  const insights = store.insights || {}
  const hasBackendInsights =
    insights.totalHoursWorked > 0 ||
    insights.currentStreak > 0 ||
    insights.punctualityPct > 0 ||
    Boolean(insights.certificateCode) ||
    (Array.isArray(insights.milestones) && insights.milestones.length > 0)
  const certHoursWorked = Number(
    hasBackendInsights
      ? (insights.totalHoursWorked ?? insights.hoursWorked ?? insights.loggedHours ?? 0)
      : computeFallbackHours(store.records || []),
  )
  const certRequiredHours = Math.max(
    1,
    Number(insights.requiredHours ?? insights.targetHours ?? store.systemConfig?.requiredHours ?? 240),
  )
  const certPct =
    hasBackendInsights && typeof insights.progressPct === 'number' && insights.progressPct > 0
      ? Math.min(100, Math.max(0, Math.round(insights.progressPct)))
      : Math.min(100, Math.max(0, Math.round((certHoursWorked / certRequiredHours) * 100)))
  const certEligible =
    typeof insights.certificateEligible === 'boolean'
      ? insights.certificateEligible
      : certHoursWorked >= certRequiredHours
  const certCode = String(
    insights.certificateCode ||
      insights.verificationCode ||
      profile.certificateCode ||
      profile.studentRef ||
      `IAS-${String(profile.id || '001').toUpperCase()}`,
  )

  const patchProfile = async (patch) => {
    if (typeof store.updateProfile === 'function') {
      return store.updateProfile(patch)
    }
    if (api?.updateProfile) {
      return api.updateProfile(patch)
    }
    if (api?.request) {
      return api.request('/api/me/profile', { method: 'PATCH', body: patch })
    }
    return patch
  }

  const savePhone = async (e) => {
    e?.preventDefault()
    if (savingPhone) return
    const cleaned = phoneDraft.trim()
    setSavingPhone(true)
    try {
      await patchProfile({ phone: cleaned })
      setSavedPhone(cleaned)
      setEditingPhone(false)
      store.showToast('Phone number updated')
    } catch (err) {
      store.showToast(err?.message || 'Could not update phone number')
    } finally {
      setSavingPhone(false)
    }
  }

  const toggleMuteReminders = async () => {
    if (savingPrefs) return
    const next = !muteReminders
    setMuteReminders(next)
    setSavingPrefs(true)
    try {
      await patchProfile({
        notificationPrefs: {
          ...(profile.notificationPrefs || {}),
          muteReminders: next,
        },
      })
      store.showToast(next ? 'Reminder pushes muted' : 'Reminder pushes enabled')
    } catch (err) {
      setMuteReminders(!next)
      store.showToast(err?.message || 'Could not update notification preferences')
    } finally {
      setSavingPrefs(false)
    }
  }

  const handleDownloadMyData = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      let payload = null
      if (typeof api?.downloadMyData === 'function') {
        payload = await api.downloadMyData()
      } else if (api?.request) {
        try {
          payload = await api.request('/api/me/data')
        } catch {
          payload = null
        }
      }

      if (!payload) {
        payload = {
          exportedAt: new Date().toISOString(),
          profile: {
            ...profile,
            phone: savedPhone || profile.phone || null,
          },
          days,
          scheduleVersions: store.scheduleVersions || [],
          records: store.records || [],
          requests: store.requests || [],
        }
      }

      const blob =
        payload instanceof Blob
          ? payload
          : new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `ias-attendance-copy-${iso(now)}.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      store.showToast('Attendance copy downloaded')
    } catch (err) {
      store.showToast(err?.message || 'Could not download attendance copy')
    } finally {
      setDownloading(false)
    }
  }

  const handleDownloadCertificatePdf = async () => {
    if (downloadingCert) return
    setDownloadingCert(true)
    try {
      let result = null
      if (typeof api?.downloadMyCertificatePdf === 'function') {
        result = await api.downloadMyCertificatePdf()
      } else {
        const token = api?.getAuthToken ? api.getAuthToken() : ''
        const res = await fetch('/api/me/certificate/pdf', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) {
          const errData = await res.json().catch(() => null)
          throw new Error(errData?.error || errData?.message || `Certificate download failed (${res.status})`)
        }
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `ias-certificate-${certCode}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }

      if (result instanceof Blob) {
        const url = URL.createObjectURL(result)
        const a = document.createElement('a')
        a.href = url
        a.download = `ias-certificate-${certCode}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } else if (result?.url) {
        const a = document.createElement('a')
        a.href = result.url
        a.download = result.filename || `ias-certificate-${certCode}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
      }
      store.showToast('Certificate PDF downloaded')
    } catch (err) {
      store.showToast(err?.message || 'Could not download certificate PDF')
    } finally {
      setDownloadingCert(false)
    }
  }

  const confirmRemoveDevice = async () => {
    if (removing) return
    setRemoving(true)
    try {
      await store.requestDeviceRemoval('User requested device replacement')
      setRemoveOpen(false)
    } catch (err) {
      store.showToast(err?.message || 'Could not send removal request')
    } finally {
      setRemoving(false)
    }
  }

  return (
    <PhoneShell>
      <div className="app-header">
        <button className="btn btn--icon" onClick={() => navigate('/home')} aria-label="Back">
          <Icon name="arrowLeft" size={20} />
        </button>
        <span className="eyebrow">Profile</span>
        <span style={{ width: 40 }} />
      </div>

      <div className="phone__body" style={{ paddingTop: 8 }}>
        <div className="row row-16" style={{ marginBottom: 24 }}>
          <span className="avatar avatar--40">{profile.initials}</span>
          <div>
            <div className="subheading">{profile.name}</div>
            <div className="caption muted">{profile.programme}</div>
          </div>
        </div>

        <div className="card card--flat">
          <dl className="detail-list">
            <div>
              <dt>Email</dt>
              <dd>{profile.email}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>
                {editingPhone ? (
                  <form className="row row-8" onSubmit={savePhone} style={{ justifyContent: 'flex-end' }}>
                    <input
                      type="tel"
                      className="input mono"
                      style={{ height: 34, width: 150, padding: '0 8px', fontSize: 13 }}
                      placeholder="+234 800 000 0000"
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      aria-label="Phone number"
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="text-btn"
                      disabled={savingPhone}
                    >
                      {savingPhone ? 'Saving…' : 'Save'}
                    </button>
                    <button
                      type="button"
                      className="text-btn"
                      style={{ color: 'var(--text-secondary)' }}
                      onClick={() => {
                        setEditingPhone(false)
                        setPhoneDraft(savedPhone)
                      }}
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <span className="row row-8" style={{ justifyContent: 'flex-end' }}>
                    <span className="mono">{savedPhone || 'Not set'}</span>
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => setEditingPhone(true)}
                    >
                      Edit
                    </button>
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>Member / Staff ID</dt>
              <dd className="mono">{profile.studentRef || '—'}</dd>
            </div>
            <div>
              <dt>Cohort</dt>
              <dd>{profile.cohort || '—'}</dd>
            </div>
            <div>
              <dt>Project Location</dt>
              <dd>{profile.campus}</dd>
            </div>
            <div>
              <dt>Days</dt>
              <dd>{ordered.map((d) => DAY_LONG[d]).join(', ') || '—'}</dd>
            </div>
            <div>
              <dt>Started</dt>
              <dd className="mono">{formatDateValue(profile.startedAt)}</dd>
            </div>
            <div>
              <dt>Ended</dt>
              <dd className="mono">{formatDateValue(profile.endedAt)}</dd>
            </div>
          </dl>
          <p className="caption muted mt-12">
            Your phone number is included in check-in snapshots for supervisor verification.
          </p>
        </div>

        <div className="eyebrow mt-24 mb-8">Notifications</div>
        <div className="card card--flat">
          <div className="row between" style={{ gap: 12 }}>
            <div className="grow">
              <div className="body strong">Mute reminder pushes</div>
              <div className="caption muted">
                Silence daily check-in and check-out push reminders. Critical supervisor notices still arrive.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={muteReminders}
              aria-label="Mute reminder pushes"
              disabled={savingPrefs}
              onClick={toggleMuteReminders}
              style={{
                width: 46,
                height: 26,
                borderRadius: 999,
                padding: 3,
                background: muteReminders ? 'var(--teal-600)' : 'var(--line-strong)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: muteReminders ? 'flex-end' : 'flex-start',
                transition: 'background 150ms ease',
                flex: 'none',
              }}
            >
              <span
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  background: '#fff',
                  boxShadow: 'var(--shadow-1)',
                }}
              />
            </button>
          </div>
        </div>

        <div className="eyebrow mt-24 mb-8">This device</div>
        <div className="card card--flat">
          <div className="row row-12">
            <span
              style={{
                width: 36,
                height: 36,
                borderRadius: 8,
                display: 'grid',
                placeItems: 'center',
                background: 'var(--teal-100)',
                color: 'var(--teal-600)',
                flex: 'none',
              }}
            >
              <Icon name="phone" size={18} />
            </span>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="body strong">{profile.device || 'Bound device'}</div>
              <div className="caption muted">{deviceMeta.subtitle}</div>
              {deviceId && (
                <div
                  className="caption dim mono mt-4"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={deviceId}
                >
                  ID: {deviceId}
                </div>
              )}
            </div>
            <span className={`badge badge--${deviceMeta.badge}`}>
              <Icon name={deviceMeta.icon} size={12} strokeWidth={2.4} />
              {deviceMeta.label}
            </span>
          </div>
          <hr className="divider" style={{ margin: '16px 0' }} />
          <p className="caption muted">
            Check-in only works from this phone. A new phone needs your supervisor&apos;s approval.
          </p>
          <button className="text-btn mt-8" onClick={() => setRemoveOpen(true)} style={{ padding: 0 }}>
            Remove this device
          </button>
        </div>

        <div className="eyebrow mt-24 mb-8">Today</div>
        <div className="list-row">
          <div className="grow">
            <div className="body strong">{longDate(now)}</div>
            <div className="caption muted mono">
              {todayRecord?.in ? `${todayRecord.in} – ${todayRecord.out || 'in progress'}` : 'No check-in'}
            </div>
          </div>
          {todayRecord ? (
            <span className={`badge badge--${todayRecord.status}`}>
              {todayRecord.status[0].toUpperCase() + todayRecord.status.slice(1)}
            </span>
          ) : (
            <span className="caption dim">Not started</span>
          )}
        </div>

        <div className="eyebrow mt-24 mb-8">Certificate of Completion &amp; Verification</div>
        <div className="card card--flat stack stack-12">
          <div className="row between" style={{ gap: 8 }}>
            <div>
              <div className="body strong ink">Activity / Project Completion</div>
              <div className="caption muted mono">Ref: {certCode}</div>
            </div>
            <span className={`badge badge--${certEligible ? 'present' : 'manual'}`}>
              <Icon name={certEligible ? 'check' : 'clock'} size={12} strokeWidth={2.2} />
              {certEligible ? 'Eligible' : 'In progress'}
            </span>
          </div>

          <div>
            <div className="row between" style={{ marginBottom: 6 }}>
              <span className="caption muted">Required activity hours</span>
              <span className="caption mono strong ink">
                {formatHoursShort(certHoursWorked)} / {formatHoursShort(certRequiredHours)} hrs ({certPct}%)
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={certPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Required activity hours progress"
              style={{
                height: 8,
                borderRadius: 999,
                background: 'var(--line)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${certPct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: 'var(--teal-600)',
                  transition: 'width 240ms var(--ease-standard)',
                }}
              />
            </div>
          </div>

          <Button
            variant="secondary"
            block
            loading={downloadingCert}
            onClick={handleDownloadCertificatePdf}
          >
            <Icon name="download" size={17} />
            Download Certificate PDF
          </Button>

          <button
            type="button"
            className="btn btn--ghost btn--block"
            onClick={() => navigate('/verify-cert/' + encodeURIComponent(certCode))}
          >
            <Icon name="checkCircle" size={17} />
            Verify Certificate
          </button>
        </div>

        <div className="eyebrow mt-24 mb-8">Privacy &amp; Data</div>
        <div className="card card--flat stack stack-12">
          <p className="caption muted" style={{ lineHeight: '19px' }}>
            <strong>Retention policy:</strong> Attendance records, check-in snapshots (timestamp,
            location, verification method, and phone number), and schedule history are retained for
            your active project cohort and programme audit period, then anonymized or purged per
            organizational policy. No GPS or background location is ever collected.
          </p>
          <Button
            variant="secondary"
            block
            loading={downloading}
            onClick={handleDownloadMyData}
          >
            <Icon name="download" size={17} />
            Download my attendance copy
          </Button>
        </div>

        <div className="stack stack-8 mt-24">
          <Button variant="secondary" block onClick={() => navigate('/schedule')}>
            Manage my days
          </Button>
          <Button
            variant="ghost"
            block
            onClick={() => {
              store.logout()
              navigate('/login')
            }}
          >
            <Icon name="logout" size={18} />
            Sign out
          </Button>
        </div>

        <p className="caption dim center mt-24">
          Activity / Project Attendance · no location is ever collected.
        </p>
      </div>

      {removeOpen && (
        <Sheet
          title="Remove this device?"
          onClose={() => !removing && setRemoveOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoveOpen(false)} disabled={removing}>
                Keep it
              </Button>
              <Button
                variant="danger"
                loading={removing}
                onClick={confirmRemoveDevice}
              >
                Remove device
              </Button>
            </>
          }
        >
          <p className="body muted">
            You won&apos;t be able to check in until your supervisor approves a new phone. Your record
            stays intact.
          </p>
        </Sheet>
      )}
    </PhoneShell>
  )
}
