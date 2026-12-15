import { useCallback, useEffect, useMemo, useState } from 'react'
import { Badge, Button, Field, PageHead, Sheet } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { useRoute } from '../../router.jsx'
import { AdminShell, getAdminTabs, goToAdminTab, resolveAdminTab } from './AdminShell.jsx'
import {
  DEFAULT_SETTINGS,
  fetchAdminMetrics,
  fetchAdminOverview,
  fetchAdminSettings,
  fetchAuditLog,
  fetchCampuses,
  fetchCohorts,
  fetchFlags,
  fetchHolidays,
  fetchPendingEvents,
  fetchRestoreDrills,
  getAdminAccess,
  matchesCampusScope,
} from './adminApi.js'
import { TabOverview } from './TabOverview.jsx'
import { TabCampuses } from './TabCampuses.jsx'
import { TabUsers } from './TabUsers.jsx'
import { TabRules } from './TabRules.jsx'
import { TabAudit } from './TabAudit.jsx'
import { TabCompliance } from './TabCompliance.jsx'
import { TabRetention } from './TabRetention.jsx'

export function AdminDashboard() {
  const store = useStore()
  const access = useMemo(() => getAdminAccess(store), [store])

  const route = useRoute()
  // Only the tabs this admin/auditor role may access (D4/D5/D7 hidden for campus_admin, etc.)
  const TABS = useMemo(() => getAdminTabs(access.role), [access.role])
  const tab = resolveAdminTab(TABS, typeof route === 'string' ? route : undefined)
  const setTab = goToAdminTab
  const [loading, setLoading] = useState(false)
  const [offlineFallback, setOfflineFallback] = useState(false)
  const [pwModalOpen, setPwModalOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwError, setPwError] = useState('')
  const [pwSaving, setPwSaving] = useState(false)

  const [overview, setOverview] = useState(null)
  const [metricsData, setMetricsData] = useState(null)
  const [settingsData, setSettingsData] = useState(null)
  const [campusesData, setCampusesData] = useState(null)
  const [cohortsData, setCohortsData] = useState(null)
  const [holidaysData, setHolidaysData] = useState(null)
  const [flagsData, setFlagsData] = useState(null)
  const [auditData, setAuditData] = useState(null)
  const [drillsData, setDrillsData] = useState(null)
  const [eventsData, setEventsData] = useState([])

  const loadAll = useCallback(async () => {
    setLoading(true)
    const results = await Promise.allSettled([
      fetchAdminOverview(store),
      fetchAdminMetrics(store),
      fetchAdminSettings(store),
      fetchCampuses(store),
      fetchCohorts(store),
      fetchHolidays(store),
      fetchFlags(undefined, store),
      fetchAuditLog({ limit: 300 }, store),
      fetchRestoreDrills(store),
      fetchPendingEvents(store),
    ])

    const [ovR, metR, setR, camR, cohR, holR, flgR, audR, drlR, evtR] = results

    if (ovR.status === 'fulfilled' && ovR.value) {
      setOverview(ovR.value)
      setOfflineFallback(false)
    } else {
      setOfflineFallback(true)
    }
    if (metR.status === 'fulfilled' && metR.value) setMetricsData(metR.value)
    if (setR.status === 'fulfilled' && setR.value) {
      setSettingsData(setR.value.settings || setR.value)
    }
    if (camR.status === 'fulfilled' && camR.value) {
      setCampusesData(Array.isArray(camR.value) ? camR.value : camR.value.campuses || camR.value.items || null)
    }
    if (cohR.status === 'fulfilled' && cohR.value) {
      setCohortsData(Array.isArray(cohR.value) ? cohR.value : cohR.value.cohorts || cohR.value.items || null)
    }
    if (holR.status === 'fulfilled' && holR.value) {
      setHolidaysData(Array.isArray(holR.value) ? holR.value : holR.value.holidays || holR.value.items || null)
    }
    if (flgR.status === 'fulfilled' && flgR.value) {
      setFlagsData(Array.isArray(flgR.value) ? flgR.value : flgR.value.flags || flgR.value.items || null)
    }
    if (audR.status === 'fulfilled' && audR.value) {
      setAuditData(audR.value)
    }
    if (drlR.status === 'fulfilled' && drlR.value) {
      setDrillsData(Array.isArray(drlR.value) ? drlR.value : drlR.value.drills || drlR.value.restoreDrills || drlR.value.items || null)
    }
    if (evtR.status === 'fulfilled' && Array.isArray(evtR.value)) {
      setEventsData(evtR.value)
    }

    setLoading(false)
  }, [store])

  useEffect(() => {
    loadAll()
  }, [])

  // Normalized Settings (D4 & D7)
  const settings = useMemo(() => {
    const raw = settingsData || overview?.settings || {}
    return { ...DEFAULT_SETTINGS, ...raw }
  }, [settingsData, overview])

  // Normalized Campuses (D1 & D2), scoped for campus_admin
  const campuses = useMemo(() => {
    const raw = campusesData || overview?.campuses || overview?.sites || []
    const list = raw.map((c) => {
      const expected = c.expected ?? 0
      const present = c.present ?? 0
      const late = c.late ?? 0
      const absent = c.absent ?? 0
      const unaccounted = c.unaccounted ?? 0
      const rate =
        c.rate ?? (expected > 0 ? Math.round(((present + late) / expected) * 100) : 0)
      const online =
        typeof c.online === 'boolean'
          ? c.online
          : (c.display || c.displayStatus || c.status || 'online').toLowerCase() === 'online'
      return {
        ...c,
        id: c.id || c.slug || (c.name || '').toLowerCase().replace(/\s+/g, '-'),
        slug: c.slug || c.id || (c.name || '').toLowerCase().replace(/\s+/g, '-'),
        name: c.name || c.campus || c.site,
        expected,
        present,
        late,
        absent,
        unaccounted,
        rate,
        online,
        lastRotation: c.lastRotation || (online ? '4 s ago' : 'Offline'),
      }
    })
    return list.filter((c) => matchesCampusScope(c, access))
  }, [campusesData, overview, access])

  // Normalized Cohorts (D2), scoped for campus_admin
  const cohorts = useMemo(() => {
    const raw = cohortsData || overview?.cohorts || []
    return raw.filter((co) => matchesCampusScope(co, access))
  }, [cohortsData, overview, access])

  // Normalized Holidays (D2), scoped for campus_admin
  const holidays = useMemo(() => {
    const raw = holidaysData || overview?.holidays || []
    return raw.filter((h) => matchesCampusScope(h, access))
  }, [holidaysData, overview, access])

  // Normalized Users (D3), scoped for campus_admin
  const users = useMemo(() => {
    const raw = Array.isArray(overview?.users)
      ? overview.users
      : store.roster.map((p) => ({
          id: p.id,
          name: p.name,
          email: `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.com`,
          role: 'internee',
          campus: p.campus || '',
          programme: p.programme,
          status: 'active',
          device: p.flag === 'device' ? 'Pending handset' : 'Pixel 7a',
          deviceStatus: p.flag === 'device' ? 'pending' : 'approved',
          deviceApproved: p.flag !== 'device',
        }))
    return raw.filter((u) => matchesCampusScope(u, access))
  }, [overview, store.roster, access])

  // Normalized Audit Logs & Integrity (D5)
  const auditLogs = useMemo(() => {
    if (Array.isArray(auditData?.auditLogs)) return auditData.auditLogs
    if (Array.isArray(auditData?.auditLog)) return auditData.auditLog
    if (Array.isArray(auditData?.logs)) return auditData.logs
    if (Array.isArray(auditData)) return auditData
    if (Array.isArray(overview?.auditLog)) return overview.auditLog
    if (Array.isArray(overview?.auditLogs)) return overview.auditLogs
    if (Array.isArray(overview?.audit)) return overview.audit

    return (store.decisions || []).map((d, idx) => ({
      id: `dec-${d.id || idx}`,
      timestamp: d.timestamp || d.at || 'Today',
      category: 'exception',
      action: 'exception.decision',
      actorName: d.decidedBy || d.actor || store.profile?.name || 'Supervisor',
      actorRole: 'supervisor',
      target: d.personName || d.name || `Exception ${d.id}`,
      summary: `${d.approve ? 'Approved' : 'Rejected'} · ${d.reason || ''}${d.note ? ` (${d.note})` : ''}`,
    }))
  }, [auditData, overview, store.decisions, store.profile])

  const integrityValid = useMemo(() => {
    if (typeof auditData?.integrityValid === 'boolean') return auditData.integrityValid
    if (typeof overview?.integrityValid === 'boolean') return overview.integrityValid
    return true
  }, [auditData, overview])

  // Restore drills (D5)
  const restoreDrills = useMemo(() => {
    return drillsData || overview?.restoreDrills || []
  }, [drillsData, overview])

  // Fraud & compliance flags (D6), scoped for campus_admin
  const flags = useMemo(() => {
    const raw = flagsData || overview?.flags || []
    return raw.filter((f) => matchesCampusScope(f, access))
  }, [flagsData, overview, access])

  const pendingFlagsCount = useMemo(
    () => flags.filter((f) => (f.status || 'pending').toLowerCase() === 'pending').length,
    [flags],
  )

  // Retention runs (D7)
  const retentionRuns = useMemo(() => {
    return overview?.retentionRuns || settingsData?.retentionRuns || []
  }, [overview, settingsData])

  const metrics = useMemo(() => {
    return metricsData?.metrics || metricsData || overview?.metrics || null
  }, [metricsData, overview])

  const openPwModal = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setPwError('')
    setPwModalOpen(true)
  }

  const submitMyPassword = async (e) => {
    e?.preventDefault()
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.')
      return
    }
    setPwError('')
    setPwSaving(true)
    try {
      await store.changePassword(currentPassword, newPassword)
      store.showToast('Password updated successfully.')
      setPwModalOpen(false)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setPwError(err?.message || 'Could not update password.')
    } finally {
      setPwSaving(false)
    }
  }

  return (
    <AdminShell
      access={access}
      activeTab={tab}
      counts={{ compliance: pendingFlagsCount }}
    >
      <PageHead
        eyebrow="Admin & Auditor Console"
        title="IAS Governance Console"
        meta="Multi-location oversight, project teams, RBAC, operating rules, tamper-evident audit, fraud review, and data retention."
        actions={
          <div className="row row-8">
            <Badge status={access.isAuditor ? 'excused' : 'manual'}>
              {access.roleLabel}
            </Badge>
            <Button variant="secondary" onClick={openPwModal}>
              <Icon name="lock" size={16} />
              My Password
            </Button>
            <Button variant="secondary" onClick={loadAll} loading={loading}>
              <Icon name="refresh" size={16} />
              Refresh
            </Button>
          </div>
        }
      />

      {access.isAuditor && (
        <div className="inline-note inline-note--info mb-16" role="status" data-testid="auditor-readonly-banner">
          <Icon name="lock" size={16} />
          <div>
            <strong>Auditor Read-Only Mode</strong> — viewing records, approvals, reports, and audit extracts
          </div>
        </div>
      )}

      {access.isCampusAdmin && (
        <div className="inline-note inline-note--warn mb-16" role="status">
          <Icon name="info" size={16} />
          <div>
            <strong>Location Admin Scope:</strong> {access.campusScope || 'Assigned Project Location'} — managing your
            project location users, project teams, holidays, kiosk credentials, and flagged sign-ins.
          </div>
        </div>
      )}

      <div className="row between mb-16" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div
          className="segmented"
          role="tablist"
          aria-label="Admin Console D1 to D7 sections"
          style={{ flexWrap: 'wrap' }}
        >
          {TABS.map((t) => {
            const countSuffix =
              t.id === 'users'
                ? ` (${users.length})`
                : t.id === 'audit'
                  ? ` (${auditLogs.length})`
                  : t.id === 'compliance' && pendingFlagsCount > 0
                    ? ` (${pendingFlagsCount})`
                    : ''
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? 'is-active' : ''}
                onClick={() => setTab(t.id)}
              >
                {t.code} · {t.label}
                {countSuffix}
              </button>
            )
          })}
        </div>

        {offlineFallback && (
          <span className="caption muted">Showing local fallback data (API unavailable)</span>
        )}
      </div>

      {TABS.length === 0 && (
        <div className="inline-note inline-note--warn mb-16" role="alert">
          <Icon name="lock" size={16} />
          <div>Your role does not have access to the Admin Console.</div>
        </div>
      )}

      {tab === 'overview' && TABS.length > 0 && (
        <TabOverview
          campuses={campuses}
          metrics={metrics}
          overview={overview}
          silenceThresholdMinutes={Number(settings.kioskSilenceAlertMinutes) || 5}
          events={eventsData}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'campuses' && (
        <TabCampuses
          campuses={campuses}
          cohorts={cohorts}
          holidays={holidays}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'users' && (
        <TabUsers
          users={users}
          campuses={campuses}
          cohorts={cohorts}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'rules' && (
        <TabRules
          settings={settings}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'audit' && (
        <TabAudit
          auditLogs={auditLogs}
          integrityValid={integrityValid}
          restoreDrills={restoreDrills}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'compliance' && (
        <TabCompliance
          flags={flags}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {tab === 'retention' && (
        <TabRetention
          settings={settings}
          retentionRuns={retentionRuns}
          access={access}
          store={store}
          onReload={loadAll}
        />
      )}

      {pwModalOpen && (
        <Sheet
          title="My Password"
          onClose={() => setPwModalOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setPwModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={submitMyPassword} loading={pwSaving}>
                Save password
              </Button>
            </>
          }
        >
          <form className="stack stack-16" onSubmit={submitMyPassword}>
            <Field
              label="Current password"
              id="my-current-password"
              hint="Leave blank if you are setting a password for the first time."
            >
              <input
                id="my-current-password"
                type="password"
                className="input"
                autoComplete="current-password"
                placeholder="Enter current password (if set)"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value)
                  setPwError('')
                }}
              />
            </Field>
            <Field label="New password (min 8 characters)" id="my-new-password">
              <input
                id="my-new-password"
                type="password"
                className="input"
                autoComplete="new-password"
                required
                minLength={8}
                placeholder="At least 8 characters"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  setPwError('')
                }}
              />
            </Field>
            <Field label="Confirm new password" id="my-confirm-password" error={pwError}>
              <input
                id="my-confirm-password"
                type="password"
                className="input"
                autoComplete="new-password"
                required
                minLength={8}
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  setPwError('')
                }}
              />
            </Field>
          </form>
        </Sheet>
      )}
    </AdminShell>
  )
}
