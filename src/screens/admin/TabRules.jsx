import { useEffect, useState } from 'react'
import { Button, Field } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { DEFAULT_SETTINGS, saveAdminSettings } from './adminApi.js'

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
]

export function TabRules({ settings, access, store, onReload }) {
  const { isAuditor, canManageGlobal } = access
  const readOnly = isAuditor || !canManageGlobal

  const [form, setForm] = useState(() => ({ ...DEFAULT_SETTINGS, ...(settings || {}) }))
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [lastDiffs, setLastDiffs] = useState([])

  useEffect(() => {
    if (settings) {
      setForm({ ...DEFAULT_SETTINGS, ...settings })
    }
  }, [settings])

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
    }

    const baseline = { ...DEFAULT_SETTINGS, ...(settings || {}) }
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

  return (
    <form className="stack stack-24" onSubmit={handleSave}>
      {!canManageGlobal && !isAuditor && (
        <div className="inline-note inline-note--info">
          <Icon name="lock" size={16} />
          Global attendance rules and retention thresholds are read-only for Campus Admins (Programme Admin access required).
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
  )
}
