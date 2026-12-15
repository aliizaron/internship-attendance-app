import * as apiModule from '../../lib/api.js'
import { download, toCsv } from '../../lib/csv.js'

export const api = apiModule.api || apiModule.default || apiModule

export const AUTH_TOKEN_KEY = 'ias-auth-token'

export const ALL_ROLES = [
  'internee',
  'supervisor',
  'campus_admin',
  'programme_admin',
  'super_admin',
  'auditor',
  'kiosk',
]

export const ADMIN_ROLES = ['campus_admin', 'programme_admin', 'super_admin']
export const NON_ADMIN_ROLES = ['internee', 'supervisor', 'auditor', 'kiosk']

export const ROLE_LABELS = {
  internee: 'Attendee / Member',
  supervisor: 'Supervisor',
  campus_admin: 'Location Admin',
  programme_admin: 'Programme Admin',
  super_admin: 'Super Admin',
  admin: 'Programme Admin',
  auditor: 'Auditor',
  kiosk: 'Kiosk',
}

export const PROGRAMMES = [
  'Data & Analytics',
  'Engineering',
  'Product Design',
  'Finance',
  'Marketing',
  'Operations',
]

export const HOLIDAY_TYPES = [
  { value: 'public_holiday', label: 'Public Holiday' },
  { value: 'campus_closure', label: 'Location Closure' },
  { value: 'maintenance', label: 'Maintenance / Lockdown' },
  { value: 'special_event', label: 'Special Event' },
]

export const DEFAULT_SETTINGS = {
  windowOpen: '07:30',
  lateAfter: '08:15',
  windowClose: '09:30',
  checkoutOpen: '15:30',
  sessionClose: '20:00',
  halfDayMinutes: 240,
  tokenLifetimeSec: 60,
  graceSeconds: 15,
  minCommittedDays: 2,
  correctionWindowDays: 7,
  kioskSilenceAlertMinutes: 5,
  dailyDigestTime: '18:00',
  middayPingEnabled: true,
  crossMidnight: false,
  attendanceRetentionDays: 365,
  evidenceRetentionDays: 90,
  privacyNoticeVersion: 'v2.1',
  selfRegistrationEnabled: false,
}

export function getAuthToken(store) {
  if (typeof api?.getAuthToken === 'function') {
    const t = api.getAuthToken()
    if (t) return t
  }
  if (store?.token) return store.token
  try {
    const direct = localStorage.getItem(AUTH_TOKEN_KEY) || localStorage.getItem('token')
    if (direct) return direct
    const raw = localStorage.getItem('ias-demo-v1')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.token) return parsed.token
    }
  } catch {
    /* ignore storage errors */
  }
  return ''
}

export async function adminRequest(path, store, options = {}) {
  if (typeof api?.request === 'function' && options.body === undefined) {
    return api.request(path, options)
  }
  const token = getAuthToken(store)
  const headers = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  }
  const res = await fetch(path, {
    credentials: 'include',
    ...options,
    headers,
  })
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error || body?.message) msg = body.error || body.message
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) return res.json()
  return null
}

function buildQueryString(params) {
  if (!params) return ''
  const sp = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v))
    }
  })
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export function getAdminAccess(store) {
  const user = store?.user || store?.profile || {}
  const rawRole = String(user.role || store?.role || 'internee').toLowerCase()
  const isAuditor = rawRole === 'auditor'
  const isCampusAdmin = rawRole === 'campus_admin'
  const isSuperAdmin = rawRole === 'super_admin'
  const isProgrammeAdmin = rawRole === 'programme_admin' || rawRole === 'admin'
  const canWrite = isSuperAdmin || isProgrammeAdmin || isCampusAdmin
  const canManageGlobal = isSuperAdmin || isProgrammeAdmin
  const campusScope = isCampusAdmin ? user.campus || user.campusName || '' : ''
  const campusScopeId = isCampusAdmin ? user.campusId || '' : ''
  return {
    user,
    role: rawRole,
    roleLabel: ROLE_LABELS[rawRole] || rawRole,
    isAuditor,
    isCampusAdmin,
    isProgrammeAdmin,
    isSuperAdmin,
    canWrite,
    canManageGlobal,
    campusScope,
    campusScopeId,
  }
}

export function matchesCampusScope(item, access) {
  if (!access?.isCampusAdmin) return true
  const scopeName = (access.campusScope || '').toLowerCase()
  const scopeId = (access.campusScopeId || '').toLowerCase()
  if (!scopeName && !scopeId) return true
  const itemCampus = String(item?.campus || item?.campusName || item?.name || '').toLowerCase()
  const itemCampusId = String(item?.campusId || item?.slug || item?.site || item?.id || '').toLowerCase()
  if (itemCampusId === 'all' || itemCampus === 'all campuses' || itemCampus === 'all project locations') return true
  return (
    (scopeName && itemCampus === scopeName) ||
    (scopeId && itemCampusId === scopeId) ||
    (scopeName && itemCampusId === scopeName.replace(/\s+/g, '-'))
  )
}

/* ---------------- Clean API Method Wrappers ---------------- */

export async function fetchAdminOverview(store) {
  if (typeof api?.getAdminOverview === 'function') return api.getAdminOverview()
  return adminRequest('/api/admin/overview', store)
}

export async function fetchAdminMetrics(store) {
  if (typeof api?.getAdminMetrics === 'function') return api.getAdminMetrics()
  return adminRequest('/api/admin/metrics', store)
}

export async function fetchAdminSettings(store) {
  if (typeof api?.getAdminSettings === 'function') return api.getAdminSettings()
  return adminRequest('/api/admin/settings', store)
}

export async function saveAdminSettings(payload, store) {
  if (typeof api?.updateAdminSettings === 'function') return api.updateAdminSettings(payload)
  return adminRequest('/api/admin/settings', store, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export const updateAdminSettings = saveAdminSettings

export async function fetchCampuses(store) {
  if (typeof api?.getCampuses === 'function') return api.getCampuses()
  return adminRequest('/api/admin/campuses', store)
}

export async function createCampusRecord(payload, store) {
  if (typeof api?.createCampus === 'function') return api.createCampus(payload)
  return adminRequest('/api/admin/campuses', store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function updateCampusRecord(id, payload, store) {
  if (typeof api?.updateCampus === 'function') return api.updateCampus(id, payload)
  return adminRequest(`/api/admin/campuses/${encodeURIComponent(id)}`, store, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export async function rotateCampusKioskKey(campusId, store) {
  if (typeof api?.rotateKioskCredentials === 'function') return api.rotateKioskCredentials(campusId)
  return adminRequest(`/api/admin/campuses/${encodeURIComponent(campusId)}/kiosk-credentials`, store, {
    method: 'POST',
  })
}

export async function fetchCohorts(store) {
  if (typeof api?.getCohorts === 'function') return api.getCohorts()
  return adminRequest('/api/admin/cohorts', store)
}

export async function createCohortRecord(payload, store) {
  if (typeof api?.createCohort === 'function') return api.createCohort(payload)
  return adminRequest('/api/admin/cohorts', store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function importCohortInternsRecord(cohortId, payload, store) {
  if (typeof api?.importCohortInterns === 'function') return api.importCohortInterns(cohortId, payload)
  return adminRequest(`/api/admin/cohorts/${encodeURIComponent(cohortId)}/import`, store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function fetchHolidays(store) {
  if (typeof api?.getHolidays === 'function') return api.getHolidays()
  return adminRequest('/api/admin/holidays', store)
}

export async function createHolidayRecord(payload, store) {
  if (typeof api?.createHoliday === 'function') return api.createHoliday(payload)
  return adminRequest('/api/admin/holidays', store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function deleteHolidayRecord(id, store) {
  if (typeof api?.deleteHoliday === 'function') return api.deleteHoliday(id)
  return adminRequest(`/api/admin/holidays/${encodeURIComponent(id)}`, store, {
    method: 'DELETE',
  })
}

export async function createUserRecord(payload, store) {
  if (typeof api?.createUser === 'function') return api.createUser(payload)
  return adminRequest('/api/admin/users', store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function updateUserRecord(id, payload, store) {
  if (typeof api?.updateUser === 'function') return api.updateUser(id, payload)
  return adminRequest(`/api/admin/users/${encodeURIComponent(id)}`, store, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export async function fetchFlags(params, store) {
  if (typeof api?.getFlags === 'function') return api.getFlags(params)
  return adminRequest(`/api/admin/flags${buildQueryString(params)}`, store)
}

export async function resolveFlagRecord(id, payload, store) {
  if (typeof api?.resolveFlag === 'function') return api.resolveFlag(id, payload)
  return adminRequest(`/api/admin/flags/${encodeURIComponent(id)}/resolve`, store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function previewRetentionImpact(store) {
  if (typeof api?.previewRetention === 'function') return api.previewRetention()
  return adminRequest('/api/admin/retention/preview', store, { method: 'POST' })
}

export async function runRetentionPurge(payload, store) {
  if (typeof api?.runRetention === 'function') return api.runRetention(payload)
  return adminRequest('/api/admin/retention/run', store, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  })
}

export async function fetchRestoreDrills(store) {
  if (typeof api?.getRestoreDrills === 'function') return api.getRestoreDrills()
  return adminRequest('/api/admin/restore-drills', store)
}

export async function recordRestoreDrillEntry(payload, store) {
  if (typeof api?.recordRestoreDrill === 'function') return api.recordRestoreDrill(payload)
  return adminRequest('/api/admin/restore-drills', store, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function fetchAuditLog(params, store) {
  if (typeof api?.getAuditLog === 'function') return api.getAuditLog(params)
  return adminRequest(`/api/admin/audit${buildQueryString(params)}`, store)
}

export function resolveReportExportUrl(type, format, params = {}) {
  if (typeof api?.getReportExportUrl === 'function') {
    const candidate = api.getReportExportUrl({ type, format, ...params })
    if (
      typeof candidate === 'string' &&
      candidate.length > 0 &&
      !candidate.includes('[object') &&
      !candidate.includes('undefined')
    ) {
      return candidate
    }
    const candidate2 = api.getReportExportUrl(type, format, params)
    if (
      typeof candidate2 === 'string' &&
      candidate2.length > 0 &&
      !candidate2.includes('[object') &&
      !candidate2.includes('undefined')
    ) {
      return candidate2
    }
  }
  return `/api/reports/export${buildQueryString({ type, format, ...params })}`
}

export async function downloadWatermarkedReport({
  type,
  format,
  params = {},
  store,
  filename,
  fallbackRows,
  fallbackColumns,
}) {
  const url = resolveReportExportUrl(type, format, params)
  const token = getAuthToken(store)
  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    })
    if (!res.ok) {
      let errMsg = `Export failed (${res.status})`
      try {
        const body = await res.json()
        if (body?.error || body?.message) errMsg = body.error || body.message
      } catch {
        /* ignore */
      }
      throw new Error(errMsg)
    }

    const blob = await res.blob()
    const disp = res.headers.get('content-disposition') || ''
    const match = disp.match(/filename="?([^";\n]+)"?/i)
    const finalName = match?.[1] || filename || `ias-${type}-${new Date().toISOString().slice(0, 10)}.${format}`
    const blobUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = finalName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    return { source: 'server', filename: finalName }
  } catch (err) {
    if (format === 'csv' && Array.isArray(fallbackRows) && Array.isArray(fallbackColumns)) {
      const actor = store?.user?.email || store?.profile?.email || 'admin'
      const watermark = `# IAS WATERMARKED EXPORT | Report: ${type} | Actor: ${actor} | Generated: ${new Date().toISOString()}\n`
      const csvBody = toCsv(fallbackRows, fallbackColumns)
      const finalName = filename || `ias-${type}-${new Date().toISOString().slice(0, 10)}.csv`
      download(finalName, watermark + csvBody)
      return { source: 'fallback', filename: finalName }
    }
    throw err
  }
}

export async function fetchPendingEvents(store) {
  const res = await adminRequest('/api/events', store)
  const list = Array.isArray(res) ? res : res?.events || res?.items || []
  return list.filter((e) => (e?.approvalStatus || e?.status) === 'pending_approval')
}

export async function approveEvent(id, store) {
  return adminRequest(`/api/events/${encodeURIComponent(id)}/approve`, store, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function rejectEvent(id, reason, store) {
  return adminRequest(`/api/events/${encodeURIComponent(id)}/reject`, store, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  })
}
