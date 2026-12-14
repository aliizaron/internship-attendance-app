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
  const { method = 'GET', body, headers = {}, skipAuth = false, signal } = options
  const finalHeaders = {
    Accept: 'application/json',
    ...headers,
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

export function requestOtp(email) {
  return request('/api/auth/otp/request', {
    method: 'POST',
    body: { email },
    skipAuth: true,
  })
}

export function verifyOtp(email, code) {
  return request('/api/auth/otp/verify', {
    method: 'POST',
    body: { email, code },
    skipAuth: true,
  })
}

export function getMe() {
  return request('/api/auth/me')
}

export function logout() {
  return request('/api/auth/logout', { method: 'POST' })
}

export function switchRole(role) {
  return request('/api/auth/switch-role', {
    method: 'POST',
    body: { role },
  })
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

/* ---------------- Attendance ---------------- */

export function scanAttendance(payload) {
  return request('/api/attendance/scan', {
    method: 'POST',
    body: payload,
  })
}

/* ---------------- Internee ---------------- */

export function getMyState() {
  return request('/api/me/state')
}

export function saveSchedule(days, onboarding = false) {
  return request('/api/me/schedule', {
    method: 'PUT',
    body: { days, onboarding },
  })
}

export function createRequest(payload) {
  return request('/api/me/requests', {
    method: 'POST',
    body: payload,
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

/* ---------------- Supervisor ---------------- */

export function getRoster(params) {
  return request(`/api/supervisor/roster${buildQuery(params)}`)
}

export function getExceptions(params) {
  return request(`/api/supervisor/exceptions${buildQuery(params)}`)
}

export function decideException(id, payload) {
  return request(`/api/supervisor/exceptions/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: payload,
  })
}

export function getIntern(id) {
  return request(`/api/supervisor/interns/${encodeURIComponent(id)}`)
}

export function createManualEntry(personId, payload) {
  return request(`/api/supervisor/interns/${encodeURIComponent(personId)}/manual-entry`, {
    method: 'POST',
    body: payload,
  })
}

export function getReports(params) {
  return request(`/api/supervisor/reports${buildQuery(params)}`)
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

/* ---------------- Demo ---------------- */

export function resetDemo() {
  return request('/api/demo/reset', { method: 'POST' })
}

export const api = {
  getAuthToken,
  setAuthToken,
  clearAuthToken,
  request,
  getAuthConfig,
  loginWithGoogle,
  requestOtp,
  verifyOtp,
  getMe,
  logout,
  switchRole,
  getKioskToken,
  sendKioskHeartbeat,
  scanAttendance,
  getMyState,
  saveSchedule,
  createRequest,
  withdrawRequest,
  requestDeviceRemoval,
  getRoster,
  getExceptions,
  decideException,
  getIntern,
  createManualEntry,
  getReports,
  getDisplays,
  rotateDisplay,
  getAdminOverview,
  createUser,
  updateUser,
  resetDemo,
}

export default api
