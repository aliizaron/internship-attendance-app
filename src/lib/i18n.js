import en from '../locales/en.json'

const LOCALES = { en }
let activeLocale = 'en'

function lookup(dict, key) {
  if (!dict || !key) return undefined
  if (Object.prototype.hasOwnProperty.call(dict, key)) return dict[key]
  return String(key)
    .split('.')
    .reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), dict)
}

export function getLocale() {
  return activeLocale
}

export function setLocale(locale) {
  if (LOCALES[locale]) activeLocale = locale
}

export function t(key, vars) {
  const dict = LOCALES[activeLocale] || LOCALES.en
  let template = lookup(dict, key)
  if (template === undefined && activeLocale !== 'en') {
    template = lookup(LOCALES.en, key)
  }
  if (typeof template !== 'string') {
    return typeof key === 'string' ? key : ''
  }
  if (!vars || typeof vars !== 'object') return template
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match,
  )
}

export default { t, getLocale, setLocale }
