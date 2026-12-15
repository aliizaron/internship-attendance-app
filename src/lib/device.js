export const DEVICE_ID_KEY = 'ias-device-id'

function generateDeviceId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev-${crypto.randomUUID()}`
  }
  const bytes = new Uint8Array(12)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `dev-${hex}`
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function getDeviceId() {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY)
    if (existing && existing.trim()) return existing.trim()
    const created = generateDeviceId()
    localStorage.setItem(DEVICE_ID_KEY, created)
    return created
  } catch {
    return generateDeviceId()
  }
}

export function getDeviceLabel(uaOverride) {
  const ua =
    typeof uaOverride === 'string'
      ? uaOverride
      : typeof navigator !== 'undefined' && navigator.userAgent
        ? navigator.userAgent
        : ''

  if (!ua) return 'Web Browser'

  let os = 'Web'
  if (/Android/i.test(ua)) {
    const ver = ua.match(/Android\s+([\d.]+)/i)?.[1]
    os = ver ? `Android ${ver.split('.')[0]}` : 'Android'
  } else if (/iPhone/i.test(ua)) {
    os = 'iPhone · iOS'
  } else if (/iPad/i.test(ua)) {
    os = 'iPad · iPadOS'
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS'
  } else if (/Windows/i.test(ua)) {
    os = 'Windows'
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS'
  } else if (/Linux/i.test(ua)) {
    os = 'Linux'
  }

  let browser = 'Browser'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera'
  else if (/Firefox\//i.test(ua)) browser = 'Firefox'
  else if (/Chrome\/|CriOS\//i.test(ua)) browser = 'Chrome'
  else if (/Safari\//i.test(ua)) browser = 'Safari'

  return `${browser} · ${os}`
}

export function getDeviceInfo() {
  return {
    deviceId: getDeviceId(),
    deviceLabel: getDeviceLabel(),
  }
}

export default { DEVICE_ID_KEY, getDeviceId, getDeviceLabel, getDeviceInfo }
