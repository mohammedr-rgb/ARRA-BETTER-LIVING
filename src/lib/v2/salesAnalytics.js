export function salesNumber(value) {
  if (value == null || String(value).trim() === '' || /^(-|na|n\/a)$/i.test(String(value).trim())) return null
  const text = String(value).trim()
  const negative = /^\(.*\)$/.test(text)
  const cleaned = text.replace(/[₹]/g, '').replace(/\b(?:rs|inr)\b\.?/gi, '').replace(/[(),\s]/g, '')
  const parsed = Number(cleaned.replace(/[^0-9.+-]/g, ''))
  return Number.isFinite(parsed) ? parsed * (negative ? -1 : 1) : null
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
    return format === 'month-first' ? validDate(year, a, b) : validDate(year, b, a)
  }
  const namedParts = text.match(/^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/i)
  if (namedParts) {
    const month = new Date(`${namedParts[2]} 1, 2000`).getMonth() + 1
    return validDate(Number(namedParts[3]), month, Number(namedParts[1]))
  }
  const parsedDate = new Date(text)
  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate.toISOString().slice(0, 10)
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : null
}

export function normalizeAlias(value, aliases = {}) {
  const text = String(value || '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ')
  const entry = Object.entries(aliases).find(([alias]) => alias.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ') === key)
  return entry?.[1] || text
}

export function normalizeSkuName(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

function rowHasContent(row) {
  return Object.entries(row || {}).some(([key, value]) => key !== '__sourceRow' && String(value ?? '').trim() !== '')
}

function isRepeatedHeader(row, mapping) {
  return ['productCode', 'productName', 'date', 'units', 'grossValue', 'netSales'].some(key => {
    const header = mapping?.[key]
    return header && String(row?.[header] || '').trim().toLowerCase() === String(header).trim().toLowerCase()
  })
}

function isTotalRow(row, mapping) {
  const code = String(row?.[mapping?.productCode] ?? '').trim()
  const name = String(row?.[mapping?.productName] ?? '').trim()
  return !code && /^(grand\s+)?total(?:\s+sales)?$/i.test(name)
}

function sourceDate(row, source, mapping) {
  if (mapping.date) return salesDate(row[mapping.date], source.dateFormat)
  if (mapping.dateDay && mapping.dateMonth && mapping.dateYear) {
    const monthText = String(row[mapping.dateMonth] || '').trim()
    const monthName = new Date(`${monthText} 1, 2000`).getMonth()
    const month = /^\d{1,2}$/.test(monthText) ? Number(monthText) : Number.isNaN(monthName) ? 0 : monthName + 1
    return validDate(Number(row[mapping.dateYear]), month, Number(row[mapping.dateDay]))
  }
  return null
}

function internalSku(platform, code, name, skuMaster = {}) {
  const codeKey = `${platform}:${String(code || '').trim()}`
  const nameKey = normalizeSkuName(name)
  return skuMaster[codeKey] || skuMaster[nameKey] || (code ? `${platform}:${String(code).trim()}` : `name:${nameKey}`)
}

export function normalizeSalesSource(source, rows, mapping = source.mapping, { aliases = {}, skuMaster = {} } = {}) {
  const accepted = []
  const rejected = { blank: 0, repeatedHeader: 0, total: 0, missingDate: 0, missingItem: 0 }
  for (const raw of rows || []) {
    if (!rowHasContent(raw)) { rejected.blank++; continue }
    if (isRepeatedHeader(raw, mapping)) { rejected.repeatedHeader++; continue }
    const joined = Object.values(raw).join(' ').toLowerCase()
    const code = String(raw[mapping.productCode] ?? '').trim()
    const name = String(raw[mapping.productName] ?? '').trim()
    if (isTotalRow(raw, mapping) || (/\bgrand total\b|\btotal sales\b/.test(joined) && !code)) { rejected.total++; continue }
    const date = sourceDate(raw, source, mapping)
    if (!date) { rejected.missingDate++; continue }
    if (!code && !name) { rejected.missingItem++; continue }
    const platform = normalizeAlias(source.platform || raw[mapping.platform], aliases)
    accepted.push({
      platform,
      date,
      month: date.slice(0, 7),
      sku: internalSku(platform, code, name, skuMaster),
      itemCode: code,
      productName: name || code,
      category: String(raw[mapping.category] ?? '').trim(),
      city: String(raw[mapping.city] ?? '').trim(),
      state: String(raw[mapping.state] ?? '').trim(),
      units: salesNumber(raw[mapping.units]),
      grossValue: salesNumber(raw[mapping.grossValue]),
      netSales: salesNumber(raw[mapping.netSales]),
    })
  }
  return { rows: accepted, rejected }
}

export function autoDetectMapping(headers) {
  const candidates = {
    productCode: ['asin', 'item code', 'sku', 'item id', 'skucode'],
    productName: ['item name', 'product name', 'sku title', 'product title'],
    date: ['date', 'ordered date', 'order date'],
    units: ['units sold', 'net units', 'gross units', 'qty sold', 'quantity'],
    grossValue: ['gmv', 'gross sales', 'invoice value', 'mrp sales'],
    netSales: ['final net', 'net sales', 'net'],
    city: ['city', 'city name'],
    state: ['state', 'state name'],
    category: ['category', 'subcategory'],
  }
  const keyFor = header => String(header).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
  const result = {}
  for (const [field, names] of Object.entries(candidates)) {
    const header = headers.find(value => names.includes(keyFor(value))
      || names.some(name => keyFor(value).includes(name) || name.includes(keyFor(value))))
    if (header) result[field] = header
  }
  return result
}

function blankAggregate(row) {
  return row || { grossValue: 0, netSales: 0, units: 0, missingNetRows: 0, rows: 0 }
}

export function calculateSalesAnalytics({ sales = [], from = '', to = '', platform = 'All' } = {}) {
  const filteredSales = sales.filter(row => (!from || row.date >= from) && (!to || row.date <= to) && (platform === 'All' || row.platform === platform))
  const byPlatform = new Map(), byMonth = new Map(), bySku = new Map()
  for (const row of filteredSales) {
    const keys = [
      [byPlatform, row.platform],
      [byMonth, `${row.month}|${row.platform}`],
      [bySku, `${row.platform}|${row.sku}`],
    ]
    for (const [map, key] of keys) {
      const agg = blankAggregate(map.get(key))
      agg.rows++
      agg.grossValue += row.grossValue ?? 0
      if (row.netSales == null) agg.missingNetRows++
      else agg.netSales += row.netSales
      if (row.units != null) agg.units += row.units
      if (map === byPlatform) agg.platform = row.platform
      if (map === byMonth) { agg.month = row.month; agg.platform = row.platform }
      if (map === bySku) {
        agg.platform = row.platform
        agg.sku = row.sku
        agg.productName = row.productName
        agg.itemCode = row.itemCode
      }
      map.set(key, agg)
    }
  }
  const months = [...new Set(filteredSales.map(row => row.month))].sort()
  const latestMonth = months.at(-1), previousMonth = months.at(-2)
  const latestByPlatform = new Map([...byMonth.values()].filter(row => row.month === latestMonth).map(row => [row.platform, row]))
  const previousByPlatform = new Map([...byMonth.values()].filter(row => row.month === previousMonth).map(row => [row.platform, row]))
  const platforms = [...byPlatform.values()].map(row => {
    const current = latestByPlatform.get(row.platform)
    const previous = previousByPlatform.get(row.platform)
    return {
      ...row,
      asp: row.units ? row.netSales / row.units : null,
      latestMonth,
      latestMonthNet: current?.netSales ?? null,
      previousMonthNet: previous?.netSales ?? null,
      momGrowth: previous?.netSales && current?.netSales != null ? (current.netSales - previous.netSales) / previous.netSales : null,
    }
  }).sort((a, b) => b.netSales - a.netSales)
  const skuPerformance = [...bySku.values()].map(row => ({ ...row, asp: row.units ? row.netSales / row.units : null }))
    .sort((a, b) => b.netSales - a.netSales)
  return {
    filteredSales,
    total: {
      netSales: filteredSales.reduce((sum, row) => sum + (row.netSales || 0), 0),
      grossValue: filteredSales.reduce((sum, row) => sum + (row.grossValue || 0), 0),
      units: filteredSales.reduce((sum, row) => sum + (row.units || 0), 0),
      missingNetRows: filteredSales.filter(row => row.netSales == null).length,
    },
    platforms,
    months,
    byMonth: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month) || a.platform.localeCompare(b.platform)),
    skuPerformance,
  }
}
