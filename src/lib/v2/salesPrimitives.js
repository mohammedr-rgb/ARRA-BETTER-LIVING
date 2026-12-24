export const MONTH_NAME_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
}

export function parseMonthNameNumber(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  if (/^\d{1,2}$/.test(text)) {
    const n = Number(text)
    return n >= 1 && n <= 12 ? n : null
  }
  const token = text.toLowerCase().split(/[\s,-/]+/)[0]
  return MONTH_NAME_MAP[token] || null
}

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

export function salesDate(value, format = 'day-first', options = {}) {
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
  const numeric = text.match(/^(\d{1,2})([-/])(\d{1,2})[-/](\d{2,4})/)
  if (numeric) {
    const a = +numeric[1], sep = numeric[2], b = +numeric[3], year = +numeric[4] < 100 ? 2000 + +numeric[4] : +numeric[4]
    const effectiveFormat = format === 'mixed-blinkit'
      ? (sep === '/' ? 'month-first-auto' : 'day-first-auto')
      : format
    const hintMonth = options?.monthHint ? parseMonthNameNumber(options.monthHint) : null
    const primary = (effectiveFormat === 'month-first' || effectiveFormat === 'month-first-auto')
      ? validDate(year, a, b)
      : validDate(year, b, a)
    const swapped = (effectiveFormat === 'month-first' || effectiveFormat === 'month-first-auto')
      ? validDate(year, b, a)
      : validDate(year, a, b)
    if (hintMonth && a <= 12 && b <= 12 && a !== b) {
      if (effectiveFormat === 'month-first' || effectiveFormat === 'month-first-auto') {
        if (a !== hintMonth && b === hintMonth && swapped) return swapped
      } else if (b !== hintMonth && a === hintMonth && swapped) {
        return swapped
      }
    }
    if (effectiveFormat === 'month-first-auto' || effectiveFormat === 'day-first-auto') {
      return primary || swapped
    }
    return primary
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

/**
 * Unifies Instamart brand variants (GEM'S GOLD, gem's gold, GEM EDIBLE OILS PVT LIMITED)
 * into a single canonical "GEM'S GOLD" brand across Sales and Ads feeds.
 */
export function normalizeInstamartBrand(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const clean = text.toLowerCase().replace(/\\x27/g, "'").replace(/[^a-z0-9]+/g, ' ').trim()
  if (
    clean === 'gems gold' ||
    clean === 'gem s gold' ||
    clean === 'gem gold' ||
    clean.startsWith('gems gold') ||
    clean.startsWith('gem s gold') ||
    clean.startsWith('gem edible oils')
  ) {
    return "GEM'S GOLD"
  }
  return text
}
