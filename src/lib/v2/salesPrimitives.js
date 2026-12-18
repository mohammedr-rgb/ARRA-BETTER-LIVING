export function salesNumber(value) {
  if (value == null || String(value).trim() === '' || /^(-|na|n\/a)$/i.test(String(value).trim())) return null
  const text = String(value).trim()
  const negative = /^\(.*\)$/.test(text)
  let cleaned = text.replace(/[₹%]/g, '').replace(/\b(?:rs|inr)\b\.?/gi, '').replace(/[()\s]/g, '')
  if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.')
  } else {
    cleaned = cleaned.replace(/,/g, '')
  }
  const parsed = Number(cleaned.replace(/[^0-9.+-]/g, ''))
  return Number.isFinite(parsed) ? parsed * (negative ? -1 : 1) : null
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : null
}

export function salesDate(value, format = 'day-first') {
  if (value == null || String(value).trim() === '') return null
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + value * 86400000).toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  const serial = Number(text)
  if (/^\d+(?:\.\d+)?$/.test(text) && serial > 20000 && serial < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10)
  }
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return validDate(+iso[1], +iso[2], +iso[3])
  const numeric = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/)
  if (numeric) {
    const a = +numeric[1], b = +numeric[2], year = +numeric[3] < 100 ? 2000 + +numeric[3] : +numeric[3]
    if (format === 'month-first-auto') {
      if (a > 12 && b <= 12) return validDate(year, b, a)
      return validDate(year, a, b)
    }
    if (format === 'day-first-auto') {
      if (b > 12 && a <= 12) return validDate(year, a, b)
      return validDate(year, b, a)
    }
    return format === 'month-first' ? validDate(year, a, b) : validDate(year, b, a)
  }
  const namedParts = text.match(/^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/i)
  if (namedParts) {
    const month = new Date(`${namedParts[2]} 1, 2000`).getMonth() + 1
    return validDate(Number(namedParts[3]), month, Number(namedParts[1]))
  }
  const parsedDate = new Date(text)
  if (Number.isNaN(parsedDate.getTime())) return null
  return validDate(parsedDate.getFullYear(), parsedDate.getMonth() + 1, parsedDate.getDate())
}

export function normalizeAlias(value, aliases = {}) {
  const text = String(value || '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ')
  const entry = Object.entries(aliases).find(([alias]) => alias.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ') === key)
  return entry?.[1] || text
}
