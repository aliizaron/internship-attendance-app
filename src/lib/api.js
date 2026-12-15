/* ============================================================
   API client for /api/* backend endpoints
   ============================================================ */

export const AUTH_TOKEN_KEY = 'ias-auth-token'

export function getAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_KEY, token)
    else localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch {
    /* ignore storage errors */
  }
}

export function clearAuthToken() {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch {
    /* ignore storage errors */
  }
}

function buildQuery(params) {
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

export async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    skipAuth = false,
    signal,
    idempotencyKey,
  } = options

  const finalHeaders = {
    Accept: 'application/json',
    ...headers,
  }

  if (idempotencyKey) {
    finalHeaders['Idempotency-Key'] = String(idempotencyKey)
  }

  if (!skipAuth) {
    const token = getAuthToken()
    if (token) {
      finalHeaders.Authorization = `Bearer ${token}`
    }
  }

  const init = {
    method,
    headers: finalHeaders,
    signal,
  }

  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }

  let res
  try {
    res = await fetch(path, init)
  } catch (networkErr) {
    const err = new Error('Unable to reach the server. Check your connection.')
    err.status = 0
    err.code = 'NETWORK_ERROR'
    err.cause = networkErr
    throw err
  }

  const contentType = res.headers.get('content-type') || ''
  let data = null
  if (contentType.includes('application/json')) {
    try {
      data = await res.json()
    } catch {
      data = null
    }
  } else {
    const text = await res.text().catch(() => '')
    data = text ? { message: text } : null
  }

  if (!res.ok) {
    const message =
      (data && (data.error || data.message)) ||
      `Request failed (${res.status})`
    const err = new Error(message)
    err.status = res.status
    err.code = data?.code || null
    err.data = data
    throw err
  }

  return data
}

/* ---------------- Auth ---------------- */

export function getAuthConfig() {
  return request('/api/auth/config', { skipAuth: true })
}

export function loginWithGoogle(payload) {
  return request('/api/auth/google', {
    method: 'POST',
    body: payload,
    skipAuth: true,
  })
}

export function loginWithPassword(payload) {
  return request('/api/auth/password', {
    method: 'POST',
    body: payload,
    skipAuth: true,
  })
}

export function changePassword(payload) {
  return request('/api/auth/password/change', {
    method: 'POST',
    body: payload,
  })
}

export function requestOtp(email) {
  return request('/api/auth/otp/request', {
    method: 'POST',
    body: { email },
    skipAuth: true,
  })
}

export function verifyOtp(email, code, extra = {}) {
  return request('/api/auth/otp/verify', {
    method: 'POST',
    body: { email, code, ...extra },
    skipAuth: true,
  })
}

export function registerUser(payload) {
  return request('/api/auth/register', {
    method: 'POST',
    body: payload,
    skipAuth: true,
  })
}

export function getMe() {
  return request('/api/auth/me')
}

export function logout() {
  return request('/api/auth/logout', { method: 'POST' })
}

/* ---------------- Kiosk ---------------- */

export function getKioskToken(site) {
  return request(`/api/kiosk/token${buildQuery({ site })}`)
}

export function sendKioskHeartbeat(payload) {
  return request('/api/kiosk/heartbeat', {
    method: 'POST',
    body: payload,
  })
}

export function revokeKioskToken(tokenId, reason = '') {
  return request(`/api/kiosk/tokens/${encodeURIComponent(tokenId)}/revoke`, {
    method: 'POST',
    body: { reason },
  })
}

/* ---------------- Attendance ---------------- */

export function scanAttendance(payload, options = {}) {
  const idempotencyKey = options?.idempotencyKey || payload?.idempotencyKey
  return request('/api/attendance/scan', {
    method: 'POST',
    body: payload,
    idempotencyKey,
  })
}

/* ---------------- Internee ---------------- */

export function getMyState() {
  return request('/api/me/state')
}

export function updateMyProfile(payload) {
  return request('/api/me/profile', {
    method: 'PATCH',
    body: payload,
  })
}

export function submitSatisfaction(payload) {
  return request('/api/me/satisfaction', {
    method: 'POST',
    body: payload,
  })
}

export function downloadMyData() {
  return request('/api/me/export')
}

export function saveSchedule(days, onboarding = false) {
  return request('/api/me/schedule', {
    method: 'PUT',
    body: { days, onboarding },
  })
}

export function createRequest(payload, options = {}) {
  return request('/api/me/requests', {
    method: 'POST',
    body: payload,
    idempotencyKey: options?.idempotencyKey || payload?.idempotencyKey,
  })
}

export function withdrawRequest(id) {
  return request(`/api/me/requests/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function requestDeviceRemoval(reason = '') {
  return request('/api/me/device/remove', {
    method: 'POST',
    body: { reason },
  })
}

/* ---------------- Notifications ---------------- */

export function getNotifications(params) {
  return request(`/api/notifications${buildQuery(params)}`)
}

export function markNotificationRead(id) {
  return request(`/api/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
  })
}

export function markAllNotificationsRead() {
  return request('/api/notifications/read-all', {
    method: 'POST',
  })
}

export function sendDailyDigest(payload = {}) {
  return request('/api/notifications/digest', {
    method: 'POST',
    body: payload,
  })
}

/* ---------------- Supervisor ---------------- */

export function getRoster(params) {
  return request(`/api/supervisor/roster${buildQuery(params)}`)
}

export function getExceptions(params) {
  return request(`/api/supervisor/exceptions${buildQuery(params)}`)
}

export function decideException(id, payload, options = {}) {
  return request(`/api/supervisor/exceptions/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: payload,
    idempotencyKey: options?.idempotencyKey || payload?.idempotencyKey,
  })
}

export function getIntern(id) {
  return request(`/api/supervisor/interns/${encodeURIComponent(id)}`)
}

export function createManualEntry(personId, payload, options = {}) {
  return request(`/api/supervisor/interns/${encodeURIComponent(personId)}/manual-entry`, {
    method: 'POST',
    body: payload,
    idempotencyKey: options?.idempotencyKey || payload?.idempotencyKey,
  })
}

export function overrideSchedule(personId, payload) {
  return request(`/api/supervisor/interns/${encodeURIComponent(personId)}/schedule-override`, {
    method: 'POST',
    body: payload,
  })
}

export function getTodaySession(site) {
  return request(`/api/supervisor/sessions/today${buildQuery({ site })}`)
}

export function openTodaySession(site) {
  return request('/api/supervisor/sessions/today/open', {
    method: 'POST',
    body: { site },
  })
}

export function cancelTodaySession(site, reason = '') {
  return request('/api/supervisor/sessions/today/cancel', {
    method: 'POST',
    body: { site, reason },
  })
}

export function rollupTodaySession(site) {
  return request('/api/supervisor/sessions/today/rollup', {
    method: 'POST',
    body: { site },
  })
}

export function getReports(params) {
  return request(`/api/supervisor/reports${buildQuery(params)}`)
}

export function getDailyRosterReport(params) {
  return request(`/api/supervisor/reports/daily${buildQuery(params)}`)
}

export function getWeeklyComplianceReport(params) {
  return request(`/api/supervisor/reports/weekly${buildQuery(params)}`)
}

export function getMonthlySummaryReport(params) {
  return request(`/api/supervisor/reports/monthly${buildQuery(params)}`)
}

export function getReportExportUrl(params) {
  return `/api/supervisor/reports/export${buildQuery(params)}`
}

export function getDisplays() {
  return request('/api/supervisor/displays')
}

export function rotateDisplay(site) {
  return request(`/api/supervisor/displays/${encodeURIComponent(site)}/rotate`, {
    method: 'POST',
  })
}

/* ---------------- Admin ---------------- */

export function getAdminOverview() {
  return request('/api/admin/overview')
}

export function getAdminMetrics(params) {
  return request(`/api/admin/metrics${buildQuery(params)}`)
}

export function getAdminSettings() {
  return request('/api/admin/settings')
}

export function updateAdminSettings(payload) {
  return request('/api/admin/settings', {
    method: 'PATCH',
    body: payload,
  })
}

export function createUser(payload) {
  return request('/api/admin/users', {
    method: 'POST',
    body: payload,
  })
}

export function updateUser(id, payload) {
  return request(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export const createAdminUser = createUser
export const updateAdminUser = updateUser

export function getCampuses() {
  return request('/api/admin/campuses')
}

export function createCampus(payload) {
  return request('/api/admin/campuses', {
    method: 'POST',
    body: payload,
  })
}

export function updateCampus(id, payload) {
  return request(`/api/admin/campuses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export function rotateKioskCredentials(campusId) {
  return request(`/api/admin/campuses/${encodeURIComponent(campusId)}/rotate-kiosk`, {
    method: 'POST',
  })
}

export function getCohorts() {
  return request('/api/admin/cohorts')
}

export function createCohort(payload) {
  return request('/api/admin/cohorts', {
    method: 'POST',
    body: payload,
  })
}

export function updateCohort(id, payload) {
  return request(`/api/admin/cohorts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
  })
}

export function importCohortInterns(cohortId, payload) {
  return request(`/api/admin/cohorts/${encodeURIComponent(cohortId)}/import`, {
    method: 'POST',
    body: payload,
  })
}

export function getHolidays() {
  return request('/api/admin/holidays')
}

export function createHoliday(payload) {
  return request('/api/admin/holidays', {
    method: 'POST',
    body: payload,
  })
}

export function deleteHoliday(id) {
  return request(`/api/admin/holidays/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function getFlags(params) {
  return request(`/api/admin/flags${buildQuery(params)}`)
}

export function escalateFlag(id, reason = '') {
  return request(`/api/admin/flags/${encodeURIComponent(id)}/escalate`, {
    method: 'POST',
    body: { reason },
  })
}

export function resolveFlag(id, payload) {
  return request(`/api/admin/flags/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: payload,
  })
}

export function previewRetention() {
  return request('/api/admin/retention/preview')
}

export function runRetention(payload = {}) {
  return request('/api/admin/retention/run', {
    method: 'POST',
    body: payload,
  })
}

export function getRestoreDrills() {
  return request('/api/admin/restore-drills')
}

export function recordRestoreDrill(payload) {
  return request('/api/admin/restore-drills', {
    method: 'POST',
    body: payload,
  })
}

export function getAuditLog(params) {
  return request(`/api/admin/audit${buildQuery(params)}`)
}

/* ---------------- Logbooks ---------------- */

export function getMyLogbooks(params) {
  return request(`/api/me/logbooks${buildQuery(params)}`)
}

export function saveLogbook(payload) {
  return request('/api/me/logbooks', {
    method: 'POST',
    body: payload,
  })
}

export function getSupervisorLogbooks(params) {
  return request(`/api/supervisor/logbooks${buildQuery(params)}`)
}

export function reviewLogbook(id, payload) {
  return request(`/api/supervisor/logbooks/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: payload,
  })
}

export function bulkApproveLogbooks(ids) {
  return request('/api/supervisor/logbooks/bulk-approve', {
    method: 'POST',
    body: { ids: Array.isArray(ids) ? ids : [] },
  })
}

/* ---------------- Breaks ---------------- */

export function getMyBreaksToday() {
  return request('/api/me/breaks/today')
}

export function startBreak(label = 'Break') {
  return request('/api/me/breaks/start', {
    method: 'POST',
    body: { label },
  })
}

export function endBreak() {
  return request('/api/me/breaks/end', {
    method: 'POST',
  })
}

/* ---------------- Insights & Analytics ---------------- */

export function getMyInsights() {
  return request('/api/me/insights')
}

export function getSupervisorAnalytics(params) {
  return request(`/api/supervisor/analytics${buildQuery(params)}`)
}

export function sendAtRiskNudge(userId, message = '') {
  return request('/api/supervisor/analytics/nudge', {
    method: 'POST',
    body: { userId, message },
  })
}

/* ---------------- Certificates ---------------- */

async function downloadPdf(path, fallbackFilename) {
  const headers = { Accept: 'application/pdf, application/json;q=0.9, */*;q=0.8' }
  const token = getAuthToken()
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  let res
  try {
    res = await fetch(path, { method: 'GET', headers })
  } catch (networkErr) {
    const err = new Error('Unable to reach the server. Check your connection.')
    err.status = 0
    err.code = 'NETWORK_ERROR'
    err.cause = networkErr
    throw err
  }

  if (!res.ok) {
    let data = null
    const ct = res.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      data = await res.json().catch(() => null)
    } else {
      const text = await res.text().catch(() => '')
      data = text ? { message: text } : null
    }
    const err = new Error((data && (data.error || data.message)) || `Download failed (${res.status})`)
    err.status = res.status
    err.code = data?.code || null
    err.data = data
    throw err
  }

  const blob = await res.blob()
  const disposition = res.headers.get('content-disposition') || ''
  const match = disposition.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)/i)
  const filename = match ? decodeURIComponent(match[1].replace(/"/g, '').trim()) : fallbackFilename

  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blobUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = blobUrl
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
  }

  return { blob, filename }
}

export function getMyCertificate() {
  return request('/api/me/certificate')
}

export function downloadMyCertificatePdf() {
  return downloadPdf('/api/me/certificate/pdf', 'ias-internship-certificate.pdf')
}

export function downloadInternCertificatePdf(personId) {
  return downloadPdf(
    `/api/supervisor/interns/${encodeURIComponent(personId)}/certificate/pdf`,
    `ias-certificate-${personId}.pdf`,
  )
}

export function verifyCertificate(code) {
  return request(`/api/certificates/verify/${encodeURIComponent(String(code || '').trim())}`, {
    skipAuth: true,
  })
}

/* ---------------- Webhooks ---------------- */

export function getWebhooks() {
  return request('/api/admin/webhooks')
}

export function createWebhook(payload) {
  return request('/api/admin/webhooks', {
    method: 'POST',
    body: payload,
  })
}

export function deleteWebhook(id) {
  return request(`/api/admin/webhooks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function testWebhook(id) {
  return request(`/api/admin/webhooks/${encodeURIComponent(id)}/test`, {
    method: 'POST',
  })
}

/* ---------------- Event Approvals ---------------- */

export function approveEvent(id) {
  return request(`/api/events/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: {},
  })
}

export function rejectEvent(id, reason = '') {
  return request(`/api/events/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason },
  })
}

/* ---------------- Real-Time Events (SSE) ---------------- */

export function getEventsStreamUrl() {
  return `/api/events/stream?token=${encodeURIComponent(getAuthToken() || '')}`
}

export const api = {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  request,
  getAuthConfig,
  loginWithGoogle,
  loginWithPassword,
  changePassword,
  requestOtp,
  verifyOtp,
  registerUser,
  getMe,
  logout,
  getKioskToken,
  sendKioskHeartbeat,
  revokeKioskToken,
  scanAttendance,
  getMyState,
  updateMyProfile,
  submitSatisfaction,
  downloadMyData,
  saveSchedule,
  createRequest,
  withdrawRequest,
  requestDeviceRemoval,
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  sendDailyDigest,
  getRoster,
  getExceptions,
  decideException,
  getIntern,
  createManualEntry,
  overrideSchedule,
  getTodaySession,
  openTodaySession,
  cancelTodaySession,
  rollupTodaySession,
  getReports,
  getDailyRosterReport,
  getWeeklyComplianceReport,
  getMonthlySummaryReport,
  getReportExportUrl,
  getDisplays,
  rotateDisplay,
  getAdminOverview,
  getAdminMetrics,
  getAdminSettings,
  updateAdminSettings,
  createUser,
  updateUser,
  createAdminUser,
  updateAdminUser,
  getCampuses,
  createCampus,
  updateCampus,
  rotateKioskCredentials,
  getCohorts,
  createCohort,
  updateCohort,
  importCohortInterns,
  getHolidays,
  createHoliday,
  deleteHoliday,
  getFlags,
  escalateFlag,
  resolveFlag,
  previewRetention,
  runRetention,
  getRestoreDrills,
  recordRestoreDrill,
  getAuditLog,
  getMyLogbooks,
  saveLogbook,
  getSupervisorLogbooks,
  reviewLogbook,
  bulkApproveLogbooks,
  getMyBreaksToday,
  startBreak,
  endBreak,
  getMyInsights,
  getSupervisorAnalytics,
  sendAtRiskNudge,
  getMyCertificate,
  downloadMyCertificatePdf,
  downloadInternCertificatePdf,
  verifyCertificate,
  getWebhooks,
  createWebhook,
  deleteWebhook,
  testWebhook,
  approveEvent,
  rejectEvent,
  getEventsStreamUrl,
}

export default api
