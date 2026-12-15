import { useCallback, useEffect, useState } from 'react'
import { Badge, Button, Field } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { api, DEFAULT_SETTINGS, saveAdminSettings } from './adminApi.js'

const EXTENDED_DEFAULTS = {
  ...DEFAULT_SETTINGS,
  geofenceEnabled: false,
  geofenceRadiusMeters: 150,
  requiredHours: 160,
}

const SETTING_FIELDS = [
  'windowOpen',
  'lateAfter',
  'windowClose',
  'checkoutOpen',
  'sessionClose',
  'halfDayMinutes',
  'tokenLifetimeSec',
  'graceSeconds',
  'minCommittedDays',
  'correctionWindowDays',
  'kioskSilenceAlertMinutes',
  'dailyDigestTime',
  'middayPingEnabled',
  'crossMidnight',
  'attendanceRetentionDays',
  'evidenceRetentionDays',
  'privacyNoticeVersion',
  'geofenceEnabled',
  'geofenceRadiusMeters',
  'requiredHours',
]

const WEBHOOK_PROVIDERS = [
  { value: 'slack', label: 'Slack' },
  { value: 'teams', label: 'Microsoft Teams' },
  { value: 'discord', label: 'Discord' },
  { value: 'custom', label: 'Custom Webhook' },
]

const WEBHOOK_EVENTS = [
  { id: 'attendance.scan', label: 'attendance.scan' },
  { id: 'attendance.held', label: 'attendance.held' },
  { id: 'kiosk.offline', label: 'kiosk.offline' },
  { id: 'daily.digest', label: 'daily.digest' },
  { id: 'logbook.submitted', label: 'logbook.submitted' },
]

function providerLabel(provider) {
  return WEBHOOK_PROVIDERS.find((p) => p.value === provider)?.label || provider || 'Custom'
}

export function TabRules({ settings, access, store, onReload }) {
  const { isAuditor, canManageGlobal } = access
  const readOnly = isAuditor || !canManageGlobal

  const [form, setForm] = useState(() => ({ ...EXTENDED_DEFAULTS, ...(settings || {}) }))
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [lastDiffs, setLastDiffs] = useState([])

  // Outbound Webhooks state
  const [webhooks, setWebhooks] = useState([])
  const [webhooksLoading, setWebhooksLoading] = useState(false)
  const [whName, setWhName] = useState('')
  const [whProvider, setWhProvider] = useState('slack')
  const [whUrl, setWhUrl] = useState('')
  const [whEvents, setWhEvents] = useState(['attendance.held', 'kiosk.offline'])
  const [whError, setWhError] = useState('')
  const [whSaving, setWhSaving] = useState(false)
  const [whBusyId, setWhBusyId] = useState(null)

  useEffect(() => {
    if (settings) {
      setForm({ ...EXTENDED_DEFAULTS, ...settings })
    }
  }, [settings])

  const loadWebhooks = useCallback(async () => {
    setWebhooksLoading(true)
    try {
      let data = null
      if (typeof api?.getWebhooks === 'function') {
        data = await api.getWebhooks()
      } else if (typeof api?.request === 'function') {
        data = await api.request('/api/admin/webhooks')
      }
      const list = Array.isArray(data) ? data : data?.webhooks || data?.items || []
      setWebhooks(list)
    } catch {
      setWebhooks([])
    } finally {
      setWebhooksLoading(false)
    }
  }, [])

  useEffect(() => {
    loadWebhooks()
  }, [loadWebhooks])

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setError('')
  }

  const handleSave = async (e) => {
    e?.preventDefault()
    if (readOnly) return

    const tokenSec = Number(form.tokenLifetimeSec)
    if (!Number.isFinite(tokenSec) || tokenSec < 45 || tokenSec > 90) {
      setError('Token lifetime must be between 45 and 90 seconds.')
      return
    }
    if (!reason.trim() || reason.trim().length < 3) {
      setError('Reason for change is mandatory (§19.3) — enter at least 3 characters.')
      return
    }

    const normalized = {
      ...form,
      halfDayMinutes: Number(form.halfDayMinutes) || 240,
      tokenLifetimeSec: tokenSec,
      graceSeconds: Number(form.graceSeconds) || 0,
      minCommittedDays: Number(form.minCommittedDays) || 2,
      correctionWindowDays: Number(form.correctionWindowDays) || 7,
      kioskSilenceAlertMinutes: Number(form.kioskSilenceAlertMinutes) || 5,
      attendanceRetentionDays: Number(form.attendanceRetentionDays) || 365,
      evidenceRetentionDays: Number(form.evidenceRetentionDays) || 90,
      middayPingEnabled: Boolean(form.middayPingEnabled),
      crossMidnight: Boolean(form.crossMidnight),
      geofenceEnabled: Boolean(form.geofenceEnabled),
      geofenceRadiusMeters: Number(form.geofenceRadiusMeters) > 0 ? Number(form.geofenceRadiusMeters) : 150,
      requiredHours: Number(form.requiredHours) > 0 ? Number(form.requiredHours) : 160,
    }

    const baseline = { ...EXTENDED_DEFAULTS, ...(settings || {}) }
    const diffs = SETTING_FIELDS.filter((k) => String(baseline[k]) !== String(normalized[k])).map((k) => ({
      field: k,
      before: String(baseline[k]),
      after: String(normalized[k]),
    }))

    setSaving(true)
    setError('')
    try {
      await saveAdminSettings({ ...normalized, reason: reason.trim() }, store)
      setLastDiffs(diffs)
      setReason('')
      const summaryText =
        diffs.length > 0
          ? diffs.slice(0, 3).map((d) => `${d.field}: ${d.before} → ${d.after}`).join('; ') +
            (diffs.length > 3 ? ` (+${diffs.length - 3} more)` : '')
          : 'Settings confirmed (no field values changed)'
      store.showToast(`Settings saved — ${summaryText}`)
      await onReload()
    } catch (err) {
      setError(err?.message || 'Failed to update settings.')
    } finally {
      setSaving(false)
    }
  }

  const toggleWebhookEvent = (eventId) => {
    setWhError('')
    setWhEvents((prev) =>
      prev.includes(eventId) ? prev.filter((e) => e !== eventId) : [...prev, eventId],
    )
  }

  const handleAddWebhook = async (e) => {
    e?.preventDefault()
    if (isAuditor || whSaving) return
    if (!whName.trim()) {
      setWhError('Enter a descriptive name for the webhook.')
      return
    }
    if (!/^https?:\/\/.+/i.test(whUrl.trim())) {
      setWhError('Enter a valid http:// or https:// webhook URL.')
      return
    }
    if (whEvents.length === 0) {
      setWhError('Select at least one event trigger.')
      return
    }

    setWhSaving(true)
    setWhError('')
    try {
      const payload = {
        name: whName.trim(),
        provider: whProvider,
        url: whUrl.trim(),
        events: whEvents,
        enabled: true,
      }
      if (typeof api?.createWebhook === 'function') {
        await api.createWebhook(payload)
      } else if (typeof api?.request === 'function') {
        await api.request('/api/admin/webhooks', { method: 'POST', body: payload })
      }
      setWhName('')
      setWhUrl('')
      setWhEvents(['attendance.held', 'kiosk.offline'])
      store.showToast(`Webhook "${payload.name}" added`)
      await loadWebhooks()
    } catch (err) {
      setWhError(err?.message || 'Could not save webhook.')
    } finally {
      setWhSaving(false)
    }
  }

  const handleTestWebhook = async (webhook) => {
    if (isAuditor || whBusyId) return
    setWhBusyId(webhook.id)
    try {
      let res = null
      if (typeof api?.testWebhook === 'function') {
        res = await api.testWebhook(webhook.id)
      } else if (typeof api?.request === 'function') {
        res = await api.request(`/api/admin/webhooks/${encodeURIComponent(webhook.id)}/test`, {
          method: 'POST',
        })
      }
      const statusText = res?.status ? ` (HTTP ${res.status})` : ''
      const msg = res?.message || (res?.ok === false ? 'Delivery failed' : `Test payload delivered${statusText}`)
      store.showToast(`${webhook.name}: ${msg}`)
    } catch (err) {
      store.showToast(err?.message || `Webhook test failed for ${webhook.name}`)
    } finally {
      setWhBusyId(null)
    }
  }

  const handleDeleteWebhook = async (webhook) => {
    if (isAuditor || whBusyId) return
    setWhBusyId(webhook.id)
    try {
      if (typeof api?.deleteWebhook === 'function') {
        await api.deleteWebhook(webhook.id)
      } else if (typeof api?.request === 'function') {
        await api.request(`/api/admin/webhooks/${encodeURIComponent(webhook.id)}`, {
          method: 'DELETE',
        })
      }
      store.showToast(`Deleted webhook "${webhook.name}"`)
      await loadWebhooks()
    } catch (err) {
      store.showToast(err?.message || 'Could not delete webhook')
    } finally {
      setWhBusyId(null)
    }
  }

  return (
    <div className="stack stack-24">
      <form className="stack stack-24" onSubmit={handleSave}>
      {!canManageGlobal && !isAuditor && (
        <div className="inline-note inline-note--info">
          <Icon name="lock" size={16} />
          Global attendance rules and retention thresholds are read-only for Location Admins (Programme Admin access required).
        </div>
      )}

      {lastDiffs.length > 0 && (
        <div className="inline-note inline-note--info" role="status">
          <Icon name="check" size={16} />
          <div>
            <strong>Updated &amp; recorded in audit log:</strong>{' '}
            {lastDiffs.map((d) => `${d.field}: ${d.before} → ${d.after}`).join(' · ')}
          </div>
        </div>
      )}

      <div className="card stack stack-16">
        <div>
          <h2 className="subheading">Attendance Window &amp; Session Rules</h2>
          <p className="caption muted mt-4">Configure check-in, lateness cutoff, check-out, and half-day thresholds.</p>
        </div>
        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <Field label="Window Open" id="set-windowOpen">
            <input
              id="set-windowOpen"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.windowOpen}
              onChange={(e) => updateField('windowOpen', e.target.value)}
            />
          </Field>
          <Field label="Late After" id="set-lateAfter">
            <input
              id="set-lateAfter"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.lateAfter}
              onChange={(e) => updateField('lateAfter', e.target.value)}
            />
          </Field>
          <Field label="Window Close" id="set-windowClose">
            <input
              id="set-windowClose"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.windowClose}
              onChange={(e) => updateField('windowClose', e.target.value)}
            />
          </Field>
          <Field label="Checkout Open" id="set-checkoutOpen">
            <input
              id="set-checkoutOpen"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.checkoutOpen}
              onChange={(e) => updateField('checkoutOpen', e.target.value)}
            />
          </Field>
          <Field label="Session Close" id="set-sessionClose">
            <input
              id="set-sessionClose"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.sessionClose}
              onChange={(e) => updateField('sessionClose', e.target.value)}
            />
          </Field>
          <Field label="Half-Day Minutes" id="set-halfDayMinutes">
            <input
              id="set-halfDayMinutes"
              type="number"
              min={60}
              max={600}
              className="input mono-sm"
              disabled={readOnly}
              value={form.halfDayMinutes}
              onChange={(e) => updateField('halfDayMinutes', e.target.value)}
            />
          </Field>
        </div>
        <label className="row row-8" style={{ cursor: readOnly ? 'not-allowed' : 'pointer' }}>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={Boolean(form.crossMidnight)}
            onChange={(e) => updateField('crossMidnight', e.target.checked)}
          />
          <span className="body">Enable cross-midnight shift handling by default</span>
        </label>
      </div>

      <div className="card stack stack-16">
        <div>
          <h2 className="subheading">QR Token, Schedule &amp; Alerts</h2>
          <p className="caption muted mt-4">Dynamic QR rotation lifetime (45–90s), grace window, and silence alerts.</p>
        </div>
        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <Field label="Token Lifetime (45–90s)" id="set-tokenLifetimeSec">
            <input
              id="set-tokenLifetimeSec"
              type="number"
              min={45}
              max={90}
              className="input mono-sm"
              disabled={readOnly}
              value={form.tokenLifetimeSec}
              onChange={(e) => updateField('tokenLifetimeSec', e.target.value)}
            />
          </Field>
          <Field label="Grace Seconds" id="set-graceSeconds">
            <input
              id="set-graceSeconds"
              type="number"
              min={0}
              max={60}
              className="input mono-sm"
              disabled={readOnly}
              value={form.graceSeconds}
              onChange={(e) => updateField('graceSeconds', e.target.value)}
            />
          </Field>
          <Field label="Min Committed Days" id="set-minCommittedDays">
            <input
              id="set-minCommittedDays"
              type="number"
              min={1}
              max={6}
              className="input mono-sm"
              disabled={readOnly}
              value={form.minCommittedDays}
              onChange={(e) => updateField('minCommittedDays', e.target.value)}
            />
          </Field>
          <Field label="Correction Window (days)" id="set-correctionWindowDays">
            <input
              id="set-correctionWindowDays"
              type="number"
              min={1}
              max={30}
              className="input mono-sm"
              disabled={readOnly}
              value={form.correctionWindowDays}
              onChange={(e) => updateField('correctionWindowDays', e.target.value)}
            />
          </Field>
          <Field label="Kiosk Silence Alert (min)" id="set-kioskSilenceAlertMinutes">
            <input
              id="set-kioskSilenceAlertMinutes"
              type="number"
              min={1}
              max={60}
              className="input mono-sm"
              disabled={readOnly}
              value={form.kioskSilenceAlertMinutes}
              onChange={(e) => updateField('kioskSilenceAlertMinutes', e.target.value)}
            />
          </Field>
          <Field label="Daily Digest Time" id="set-dailyDigestTime">
            <input
              id="set-dailyDigestTime"
              type="time"
              className="input mono-sm"
              disabled={readOnly}
              value={form.dailyDigestTime}
              onChange={(e) => updateField('dailyDigestTime', e.target.value)}
            />
          </Field>
        </div>
        <label className="row row-8" style={{ cursor: readOnly ? 'not-allowed' : 'pointer' }}>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={Boolean(form.middayPingEnabled)}
            onChange={(e) => updateField('middayPingEnabled', e.target.checked)}
          />
          <span className="body">Midday check-in reminder ping enabled</span>
        </label>
      </div>

      <div className="card stack stack-16">
        <div>
          <h2 className="subheading">Data Retention &amp; Privacy Notice Policy</h2>
          <p className="caption muted mt-4">Retention horizons applied by D7 purge jobs and privacy notice versioning.</p>
        </div>
        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
          <Field label="Attendance Retention (days)" id="set-attendanceRetentionDays">
            <input
              id="set-attendanceRetentionDays"
              type="number"
              min={30}
              max={3650}
              className="input mono-sm"
              disabled={readOnly}
              value={form.attendanceRetentionDays}
              onChange={(e) => updateField('attendanceRetentionDays', e.target.value)}
            />
          </Field>
          <Field label="Evidence Retention (days)" id="set-evidenceRetentionDays">
            <input
              id="set-evidenceRetentionDays"
              type="number"
              min={7}
              max={1095}
              className="input mono-sm"
              disabled={readOnly}
              value={form.evidenceRetentionDays}
              onChange={(e) => updateField('evidenceRetentionDays', e.target.value)}
            />
          </Field>
          <Field label="Privacy Notice Version" id="set-privacyNoticeVersion">
            <input
              id="set-privacyNoticeVersion"
              className="input mono-sm"
              disabled={readOnly}
              value={form.privacyNoticeVersion}
              onChange={(e) => updateField('privacyNoticeVersion', e.target.value)}
            />
          </Field>
        </div>
      </div>

      <div className="card stack stack-16">
        <div>
          <h2 className="subheading">Optional Project Location Geofence &amp; Hours Milestone</h2>
          <p className="caption muted mt-4">
            Optional GPS perimeter radius check during QR scan and programme completion hours target.
          </p>
        </div>
        <label className="row row-8" style={{ cursor: readOnly ? 'not-allowed' : 'pointer' }}>
          <input
            type="checkbox"
            disabled={readOnly}
            checked={Boolean(form.geofenceEnabled)}
            onChange={(e) => updateField('geofenceEnabled', e.target.checked)}
          />
          <span className="body">Enforce optional project location geofence perimeter check on attendance scans</span>
        </label>
        <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <Field
            label="Default Geofence Radius (meters)"
            id="set-geofenceRadiusMeters"
            hint="Default 150m radius around project location coordinates."
          >
            <input
              id="set-geofenceRadiusMeters"
              type="number"
              min={25}
              max={5000}
              className="input mono-sm"
              disabled={readOnly}
              value={form.geofenceRadiusMeters}
              onChange={(e) => updateField('geofenceRadiusMeters', e.target.value)}
            />
          </Field>
          <Field
            label="Required Project Hours Milestone"
            id="set-requiredHours"
            hint="Default 160h completion target for project team analytics & certificates."
          >
            <input
              id="set-requiredHours"
              type="number"
              min={20}
              max={2000}
              className="input mono-sm"
              disabled={readOnly}
              value={form.requiredHours}
              onChange={(e) => updateField('requiredHours', e.target.value)}
            />
          </Field>
        </div>
      </div>

      {!readOnly && (
        <div className="card stack stack-16">
          <Field
            label="Reason for change (mandatory · §19.3)"
            id="set-reason"
            hint="All rule changes are recorded in the tamper-evident audit log with before/after values."
            error={error}
          >
            <input
              id="set-reason"
              className="input"
              placeholder="e.g. Updated Ramadan window close & aligned QR token lifetime to 60s"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setError('')
              }}
            />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button type="submit" loading={saving}>
              <Icon name="check" size={16} />
              Save Rules &amp; Settings
            </Button>
          </div>
        </div>
      )}
      </form>

      <div className="card stack stack-16">
        <div className="row between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 className="subheading">Outbound Webhooks (Slack / Microsoft Teams / Discord / Custom)</h2>
            <p className="caption muted mt-4">
              Push real-time attendance scans, held anomalies, offline kiosks, daily digests, and logbook alerts.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            style={{ height: 36, fontSize: 13 }}
            onClick={loadWebhooks}
            disabled={webhooksLoading}
          >
            <Icon name="refresh" size={14} />
            {webhooksLoading ? 'Loading…' : 'Refresh'}
          </Button>
        </div>

        {webhooks.length === 0 ? (
          <div className="card card--paper" style={{ padding: 16 }}>
            <div className="body strong">No outbound webhooks configured</div>
            <p className="caption muted mt-4">
              Add a Slack, Microsoft Teams, Discord, or custom HTTPS endpoint below to receive live alerts.
            </p>
          </div>
        ) : (
          <div className="stack stack-12">
            {webhooks.map((w) => {
              const events = Array.isArray(w.events) ? w.events : []
              const busy = whBusyId === w.id
              return (
                <div
                  key={w.id}
                  className="card card--flat"
                  style={{ padding: 14 }}
                >
                  <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <div className="stack stack-8" style={{ flex: 1, minWidth: 220 }}>
                      <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                        <span className="strong ink">{w.name}</span>
                        <Badge status="excused">{providerLabel(w.provider)}</Badge>
                        {w.enabled === false && <Badge status="manual">Paused</Badge>}
                      </div>
                      <div
                        className="caption mono muted"
                        style={{ wordBreak: 'break-all' }}
                      >
                        {w.url}
                      </div>
                      {events.length > 0 && (
                        <div className="row row-8" style={{ flexWrap: 'wrap' }}>
                          {events.map((ev) => (
                            <span key={ev} className="badge badge--manual" style={{ fontSize: 11 }}>
                              {ev}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {!isAuditor && (
                      <div className="row row-8">
                        <Button
                          type="button"
                          variant="secondary"
                          style={{ height: 34, fontSize: 13, padding: '0 12px' }}
                          onClick={() => handleTestWebhook(w)}
                          loading={busy}
                          disabled={Boolean(whBusyId && !busy)}
                        >
                          <Icon name="zap" size={14} />
                          Test
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          style={{ height: 34, fontSize: 13, padding: '0 12px' }}
                          onClick={() => handleDeleteWebhook(w)}
                          disabled={Boolean(whBusyId)}
                        >
                          <Icon name="x" size={14} />
                          Delete
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!isAuditor && (
          <form className="card card--paper stack stack-16" style={{ padding: 16 }} onSubmit={handleAddWebhook}>
            <div className="eyebrow">Add Webhook</div>
            <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
              <Field label="Name" id="wh-name">
                <input
                  id="wh-name"
                  className="input"
                  placeholder="e.g. Ops Slack Alerts"
                  value={whName}
                  onChange={(e) => {
                    setWhName(e.target.value)
                    setWhError('')
                  }}
                />
              </Field>
              <Field label="Provider" id="wh-provider">
                <select
                  id="wh-provider"
                  className="select"
                  value={whProvider}
                  onChange={(e) => setWhProvider(e.target.value)}
                >
                  {WEBHOOK_PROVIDERS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Destination URL" id="wh-url">
                <input
                  id="wh-url"
                  type="url"
                  className="input mono-sm"
                  placeholder="https://hooks.slack.com/services/..."
                  value={whUrl}
                  onChange={(e) => {
                    setWhUrl(e.target.value)
                    setWhError('')
                  }}
                />
              </Field>
            </div>

            <div className="stack stack-8">
              <span className="field__label">Subscribed Events</span>
              <div className="row row-16" style={{ flexWrap: 'wrap' }}>
                {WEBHOOK_EVENTS.map((ev) => (
                  <label key={ev.id} className="row row-8" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={whEvents.includes(ev.id)}
                      onChange={() => toggleWebhookEvent(ev.id)}
                    />
                    <span className="mono-sm">{ev.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {whError && <div className="field__error">{whError}</div>}

            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button type="submit" loading={whSaving}>
                <Icon name="plus" size={16} />
                Add Webhook
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
