export function salesNumber(value) {
  if (value == null || String(value).trim() === '' || /^(-|na|n\/a)$/i.test(String(value).trim())) return null
  const text = String(value).trim()
  const negative = /^\(.*\)$/.test(text)
  const cleaned = text.replace(/[₹%]/g, '').replace(/\b(?:rs|inr)\b\.?/gi, '').replace(/[(),\s]/g, '')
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

const CITY_ALIASES = {
  bengaluru: 'Bangalore',
  bangalore: 'Bangalore',
  gurugram: 'Gurgaon',
  gurgaon: 'Gurgaon',
  visakhapatnam: 'Vizag',
  vishakhapatnam: 'Vizag',
  vizag: 'Vizag',
  puducherry: 'Pondicherry',
  pondicherry: 'Pondicherry',
  mysuru: 'Mysore',
  mysore: 'Mysore',
  cochin: 'Kochi',
  kochi: 'Kochi',
  thiruvananthapuram: 'Trivandrum',
  trivandrum: 'Trivandrum',
  tiruchirappalli: 'Trichy',
  trichy: 'Trichy',
  newdelhi: 'New Delhi',
  'new delhi': 'New Delhi',
  delhi: 'Delhi',
  mumbai: 'Mumbai',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  coimbatore: 'Coimbatore',
  pune: 'Pune',
}

function titleCaseWords(text) {
  return String(text || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

export function normalizeCityName(city, clusterFallback = '') {
  let raw = String(city || '').trim()
  if (!raw && clusterFallback) {
    const cleaned = String(clusterFallback).trim()
    // Extract leading city word from warehouse/feeder names like "Bengaluru B5 - Feeder Warehouse"
    const match = cleaned.match(/^([A-Za-z]+)(?:\s+[A-Z]\d+|\s+-|\s+Feeder|\s+IM\d+)/i)
    if (match) raw = match[1]
  }
  if (!raw) return ''
  const key = raw.toLowerCase().replace(/\s+/g, ' ').trim()
  if (CITY_ALIASES[key]) return CITY_ALIASES[key]
  return titleCaseWords(key)
}

function formatClusterLabel(cluster, city, platform) {
  const raw = String(cluster || '').trim()
  if (!raw) return ''
  if (platform === 'Amazon Vendor' && /^\d{5,6}$/.test(raw)) {
    return city ? `${city} · Pin ${raw}` : `Pin ${raw}`
  }
  const formatted = /^[A-Z0-9\s-]+$/.test(raw) ? raw : titleCaseWords(raw)
  return city ? `${city} · ${formatted}` : formatted
}

function rowHasContent(row) {
  return Object.entries(row || {}).some(([key, value]) => key !== '__sourceRow' && String(value ?? '').trim() !== '')
}

function isRepeatedHeader(row, mapping) {
  return ['productCode', 'productName', 'date', 'units', 'grossValue', 'netSales', 'stockQty'].some(key => {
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
    const rawCluster = String(raw[mapping.cluster] ?? '').trim()
    const city = normalizeCityName(raw[mapping.city], rawCluster)
    const netPrimary = salesNumber(raw[mapping.netSales])
    const netFallback = mapping.netSalesFallback ? salesNumber(raw[mapping.netSalesFallback]) : null
    accepted.push({
      platform,
      date,
      month: date.slice(0, 7),
      sku: internalSku(platform, code, name, skuMaster),
      itemCode: code,
      productName: name || code,
      category: String(raw[mapping.category] ?? '').trim(),
      city,
      state: String(raw[mapping.state] ?? '').trim(),
      cluster: formatClusterLabel(rawCluster, city, platform),
      storeId: String(raw[mapping.storeId] ?? '').trim(),
      orders: mapping.orders ? salesNumber(raw[mapping.orders]) : null,
      units: salesNumber(raw[mapping.units]),
      grossValue: salesNumber(raw[mapping.grossValue]),
      invoiceValue: mapping.invoiceValue ? salesNumber(raw[mapping.invoiceValue]) : null,
      netSales: netPrimary ?? netFallback,
    })
  }
  return { rows: accepted, rejected }
}

export function normalizeInventorySource(source, rows, mapping = source.mapping, { aliases = {}, skuMaster = {} } = {}) {
  const accepted = []
  const rejected = { blank: 0, repeatedHeader: 0, total: 0, missingDate: 0, missingItem: 0 }
  for (const raw of rows || []) {
    if (!rowHasContent(raw)) { rejected.blank++; continue }
    if (isRepeatedHeader(raw, mapping)) { rejected.repeatedHeader++; continue }
    const code = String(raw[mapping.productCode] ?? '').trim()
    const name = String(raw[mapping.productName] ?? '').trim()
    if (isTotalRow(raw, mapping)) { rejected.total++; continue }
    const date = sourceDate(raw, source, mapping)
    if (!date) { rejected.missingDate++; continue }
    if (!code && !name) { rejected.missingItem++; continue }
    const platform = normalizeAlias(source.platform || raw[mapping.platform], aliases)
    const rawCluster = String(raw[mapping.cluster] ?? '').trim()
    const city = normalizeCityName(raw[mapping.city], rawCluster)
    const directStock = mapping.stockQty ? salesNumber(raw[mapping.stockQty]) : null
    const backendQty = mapping.backendQty ? salesNumber(raw[mapping.backendQty]) : null
    const frontendQty = mapping.frontendQty ? salesNumber(raw[mapping.frontendQty]) : null
    const stockQty = directStock != null
      ? directStock
      : (backendQty != null || frontendQty != null ? (backendQty ?? 0) + (frontendQty ?? 0) : null)

    accepted.push({
      platform,
      date,
      sku: internalSku(platform, code, name, skuMaster),
      itemCode: code,
      productName: name || code,
      category: String(raw[mapping.category] ?? '').trim(),
      city,
      cluster: formatClusterLabel(rawCluster, city, platform),
      storeId: String(raw[mapping.storeId] ?? '').trim(),
      stockQty,
      daysOnHand: mapping.daysOnHand ? salesNumber(raw[mapping.daysOnHand]) : null,
      openPoQty: mapping.openPoQty ? salesNumber(raw[mapping.openPoQty]) : null,
      oosPct: mapping.oosPct ? salesNumber(raw[mapping.oosPct]) : null,
      potentialGmvLoss: mapping.potentialGmvLoss ? salesNumber(raw[mapping.potentialGmvLoss]) : null,
    })
  }
  const latestDate = accepted.reduce((max, row) => (!max || row.date > max ? row.date : max), null)
  const latestRows = latestDate ? accepted.filter(row => row.date === latestDate) : []
  return { rows: accepted, latestDate, latestRows, rejected }
}

export function autoDetectMapping(headers) {
  const candidates = {
    productCode: ['asin', 'item code', 'sku', 'item id', 'skucode'],
    productName: ['item name', 'product name', 'sku title', 'product title', 'skudescription'],
    date: ['date', 'ordered date', 'order date', 'created at'],
    units: ['units sold', 'net units', 'gross units', 'qty sold', 'quantity'],
    grossValue: ['gmv', 'gross sales', 'invoice value', 'mrp sales', 'mrp'],
    netSales: ['final net', 'net sales', 'net'],
    city: ['city', 'city name'],
    state: ['state', 'state name'],
    category: ['category', 'subcategory', 'l2'],
    cluster: ['area name', 'facilityname', 'backend facility name'],
    stockQty: ['warehouseqtyavailable', 'sellable on hand units', 'total qty'],
  }
  const keyFor = header => String(header).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
  const result = {}
  const used = new Set()

  // Pass 1: exact normalized header matches across all fields so "SKU" maps to productCode instead of productName
  for (const [field, names] of Object.entries(candidates)) {
    const exact = headers.find(value => !used.has(value) && names.includes(keyFor(value)))
    if (exact) {
      result[field] = exact
      used.add(exact)
    }
  }
  // Pass 2: partial substring matches on remaining unused headers
  for (const [field, names] of Object.entries(candidates)) {
    if (result[field]) continue
    const partial = headers.find(value => !used.has(value) && names.some(name => keyFor(value).includes(name) || name.includes(keyFor(value))))
    if (partial) {
      result[field] = partial
      used.add(partial)
    }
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

function shiftIsoDate(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return date.toISOString().slice(0, 10)
}

function daysBetweenInclusive(fromIso, toIso) {
  const [y1, m1, d1] = fromIso.split('-').map(Number)
  const [y2, m2, d2] = toIso.split('-').map(Number)
  const diff = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000) + 1
  return Math.max(1, diff)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function formatShortIso(iso) {
  const [, m, d] = iso.split('-').map(Number)
  return `${String(d).padStart(2, '0')} ${SHORT_MONTHS[m - 1]}`
}

function pctDelta(current, previous) {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous <= 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

function summarizeSalesSlice(rows) {
  let grossSales = 0
  let netRevenue = 0
  let totalOrders = 0
  let totalUnits = 0
  for (const row of rows) {
    grossSales += row.grossValue ?? row.netSales ?? 0
    netRevenue += row.netSales ?? 0
    const units = row.units ?? 0
    totalUnits += units
    totalOrders += row.orders != null ? row.orders : units
  }
  return {
    grossSales,
    netRevenue,
    totalOrders,
    totalUnits,
    orderLines: rows.length,
    aov: totalOrders > 0 ? grossSales / totalOrders : null,
    netAov: totalOrders > 0 ? netRevenue / totalOrders : null,
  }
}

export function calculateQCommerceDashboard({
  sales = [],
  inventory = [],
  from = '',
  to = '',
  platform = 'All',
  category = 'All',
  city = 'All',
  skuSearch = '',
} = {}) {
  const search = skuSearch.trim().toLowerCase()
  const baseSales = sales.filter(row =>
    (platform === 'All' || row.platform === platform)
    && (category === 'All' || row.category === category)
    && (city === 'All' || row.city === city)
    && (!search || `${row.productName} ${row.itemCode} ${row.sku}`.toLowerCase().includes(search))
  )

  const minDate = baseSales.reduce((min, r) => (!min || r.date < min ? r.date : min), '')
  const maxDate = baseSales.reduce((max, r) => (!max || r.date > max ? r.date : max), '')
  const effectiveFrom = from || minDate
  const effectiveTo = to || maxDate
  const activeDays = effectiveFrom && effectiveTo ? daysBetweenInclusive(effectiveFrom, effectiveTo) : 1

  const filteredSales = baseSales.filter(row =>
    (!effectiveFrom || row.date >= effectiveFrom)
    && (!effectiveTo || row.date <= effectiveTo)
  )

  // Previous equal-length window for delta badges
  let prevSummary = null
  if (effectiveFrom && effectiveTo && (from || to)) {
    const prevTo = shiftIsoDate(effectiveFrom, -1)
    const prevFrom = shiftIsoDate(effectiveFrom, -activeDays)
    const prevRows = baseSales.filter(row => row.date >= prevFrom && row.date <= prevTo)
    if (prevRows.length > 0) prevSummary = summarizeSalesSlice(prevRows)
  }

  const currentSummary = summarizeSalesSlice(filteredSales)

  // Filter latest inventory snapshot rows by active non-date filters
  const filteredInventory = inventory.filter(row =>
    (platform === 'All' || row.platform === platform)
    && (city === 'All' || !row.city || row.city === city)
    && (category === 'All' || !row.category || row.category === category)
    && (!search || `${row.productName} ${row.itemCode} ${row.sku}`.toLowerCase().includes(search))
  )

  let totalInvNodes = 0
  let stockedOutNodes = 0
  let totalStockUnits = 0
  const oosByPlatform = new Map()
  const amazonOosValues = []
  const invBySkuKey = new Map()
  const invByCity = new Map()
  const invByCluster = new Map()

  for (const row of filteredInventory) {
    const qty = row.stockQty ?? 0
    totalStockUnits += qty
    totalInvNodes++
    const isOos = row.stockQty != null && row.stockQty <= 0
    if (isOos) stockedOutNodes++
    if (row.oosPct != null) amazonOosValues.push(row.oosPct)

    const pStat = oosByPlatform.get(row.platform) || { platform: row.platform, nodes: 0, oosNodes: 0, stockUnits: 0 }
    pStat.nodes++
    if (isOos) pStat.oosNodes++
    pStat.stockUnits += qty
    oosByPlatform.set(row.platform, pStat)

    const skuKey = `${row.platform}|${row.sku}`
    const skuInv = invBySkuKey.get(skuKey) || {
      platform: row.platform,
      sku: row.sku,
      itemCode: row.itemCode,
      productName: row.productName,
      currentStock: 0,
      openPoQty: 0,
      nodes: 0,
      oosNodes: 0,
      dohSum: 0,
      dohCount: 0,
      potentialGmvLoss: 0,
    }
    skuInv.currentStock += qty
    skuInv.openPoQty += row.openPoQty ?? 0
    skuInv.nodes++
    if (isOos) skuInv.oosNodes++
    if (row.daysOnHand != null) { skuInv.dohSum += row.daysOnHand; skuInv.dohCount++ }
    skuInv.potentialGmvLoss += row.potentialGmvLoss ?? 0
    invBySkuKey.set(skuKey, skuInv)

    if (row.city) {
      const cInv = invByCity.get(row.city) || { stock: 0, nodes: 0, oosNodes: 0 }
      cInv.stock += qty
      cInv.nodes++
      if (isOos) cInv.oosNodes++
      invByCity.set(row.city, cInv)
    }

    if (row.cluster) {
      const clInv = invByCluster.get(row.cluster) || { cluster: row.cluster, city: row.city, platform: row.platform, stock: 0, nodes: 0, oosNodes: 0 }
      clInv.stock += qty
      clInv.nodes++
      if (isOos) clInv.oosNodes++
      invByCluster.set(row.cluster, clInv)
    }
  }

  const stockoutRate = totalInvNodes > 0 ? (stockedOutNodes / totalInvNodes) * 100 : null
  const amazonSourceableOosPct = amazonOosValues.length > 0
    ? amazonOosValues.reduce((s, v) => s + v, 0) / amazonOosValues.length
    : null

  const kpis = {
    grossSales: currentSummary.grossSales,
    netRevenue: currentSummary.netRevenue,
    discountRate: currentSummary.grossSales > 0
      ? ((currentSummary.grossSales - currentSummary.netRevenue) / currentSummary.grossSales) * 100
      : null,
    totalOrders: currentSummary.totalOrders,
    totalUnits: currentSummary.totalUnits,
    orderLines: currentSummary.orderLines,
    aov: currentSummary.aov,
    netAov: currentSummary.netAov,
    stockoutRate,
    stockedOutNodes,
    totalInvNodes,
    totalStockUnits,
    amazonSourceableOosPct,
    oosByPlatform: [...oosByPlatform.values()].map(p => ({
      ...p,
      stockoutRate: p.nodes > 0 ? (p.oosNodes / p.nodes) * 100 : 0,
    })),
    deltas: prevSummary ? {
      grossSales: pctDelta(currentSummary.grossSales, prevSummary.grossSales),
      netRevenue: pctDelta(currentSummary.netRevenue, prevSummary.netRevenue),
      totalOrders: pctDelta(currentSummary.totalOrders, prevSummary.totalOrders),
      aov: pctDelta(currentSummary.aov, prevSummary.aov),
    } : {},
  }

  // Zone 2: Daily Trend by Platform (Blinkit vs Amazon Vendor vs Swiggy Instamart)
  const dailyMap = new Map()
  const cityMap = new Map()
  const clusterMap = new Map()
  const skuMap = new Map()

  for (const row of filteredSales) {
    const gross = row.grossValue ?? row.netSales ?? 0
    const net = row.netSales ?? 0
    const orders = row.orders != null ? row.orders : (row.units ?? 0)
    const units = row.units ?? 0

    // Daily bucket
    let day = dailyMap.get(row.date)
    if (!day) {
      const [y, m, d] = row.date.split('-').map(Number)
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
      day = {
        date: row.date,
        label: formatShortIso(row.date),
        dayOfWeek: WEEKDAYS[dow],
        isWeekend: dow === 0 || dow === 6,
        Blinkit: 0,
        'Amazon Vendor': 0,
        'Swiggy Instamart': 0,
        BlinkitGmv: 0,
        'Amazon VendorGmv': 0,
        'Swiggy InstamartGmv': 0,
        BlinkitOrders: 0,
        'Amazon VendorOrders': 0,
        'Swiggy InstamartOrders': 0,
        totalNet: 0,
        totalGross: 0,
        totalOrders: 0,
      }
      dailyMap.set(row.date, day)
    }
    if (day[row.platform] !== undefined) {
      day[row.platform] += net
      day[`${row.platform}Gmv`] += gross
      day[`${row.platform}Orders`] += orders
    } else {
      day[row.platform] = (day[row.platform] || 0) + net
    }
    day.totalNet += net
    day.totalGross += gross
    day.totalOrders += orders

    // City bucket
    const cityKey = row.city || 'Unspecified'
    let cAgg = cityMap.get(cityKey)
    if (!cAgg) {
      const cInv = invByCity.get(cityKey)
      cAgg = {
        city: cityKey,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
        clusters: new Set(),
        platforms: new Set(),
        currentStock: cInv?.stock ?? null,
        oosNodes: cInv?.oosNodes ?? 0,
        totalNodes: cInv?.nodes ?? 0,
      }
      cityMap.set(cityKey, cAgg)
    }
    cAgg.grossSales += gross
    cAgg.netRevenue += net
    cAgg.orders += orders
    cAgg.platforms.add(row.platform)
    if (row.cluster) cAgg.clusters.add(row.cluster)

    // Cluster / Dark-store bucket (prioritize dark-store clusters; group Amazon pincodes at city-node level)
    const clusterKey = row.platform === 'Amazon Vendor'
      ? (row.city ? `${row.city} (Amazon Node)` : 'Amazon National')
      : (row.cluster || (row.city ? `${row.city} (City Pool)` : 'Unspecified'))
    let clAgg = clusterMap.get(clusterKey)
    if (!clAgg) {
      const clInv = invByCluster.get(clusterKey)
      clAgg = {
        cluster: clusterKey,
        city: cityKey,
        platform: row.platform,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
        currentStock: clInv?.stock ?? null,
        oosNodes: clInv?.oosNodes ?? 0,
      }
      clusterMap.set(clusterKey, clAgg)
    }
    clAgg.grossSales += gross
    clAgg.netRevenue += net
    clAgg.orders += orders

    // SKU Action Grid bucket
    const skuKey = `${row.platform}|${row.sku}`
    let sAgg = skuMap.get(skuKey)
    if (!sAgg) {
      sAgg = {
        key: skuKey,
        platform: row.platform,
        sku: row.sku,
        itemCode: row.itemCode,
        productName: row.productName,
        category: row.category,
        unitsSold: 0,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
      }
      skuMap.set(skuKey, sAgg)
    }
    sAgg.unitsSold += units
    sAgg.grossSales += gross
    sAgg.netRevenue += net
    sAgg.orders += orders
  }

  // Ensure inventory-only SKUs (e.g. stocked out with 0 sales in period) also appear in Action Grid
  for (const [skuKey, inv] of invBySkuKey.entries()) {
    if (!skuMap.has(skuKey)) {
      skuMap.set(skuKey, {
        key: skuKey,
        platform: inv.platform,
        sku: inv.sku,
        itemCode: inv.itemCode,
        productName: inv.productName,
        category: '',
        unitsSold: 0,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
      })
    }
  }

  const dailyTrend = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date))
  const weekendDays = dailyTrend.filter(d => d.isWeekend)
  const weekdayDays = dailyTrend.filter(d => !d.isWeekend)
  const weekendAvgNet = weekendDays.length ? weekendDays.reduce((s, d) => s + d.totalNet, 0) / weekendDays.length : null
  const weekdayAvgNet = weekdayDays.length ? weekdayDays.reduce((s, d) => s + d.totalNet, 0) / weekdayDays.length : null
  const weekendLiftPct = weekendAvgNet != null && weekdayAvgNet > 0
    ? ((weekendAvgNet - weekdayAvgNet) / weekdayAvgNet) * 100
    : null

  const geoByCity = [...cityMap.values()]
    .map(c => ({
      ...c,
      clusterCount: c.clusters.size,
      platforms: [...c.platforms],
      stockoutRate: c.totalNodes > 0 ? (c.oosNodes / c.totalNodes) * 100 : null,
    }))
    .sort((a, b) => b.netRevenue - a.netRevenue)

  const geoByCluster = [...clusterMap.values()].sort((a, b) => b.netRevenue - a.netRevenue)

  const skuActionGrid = [...skuMap.values()].map(row => {
    const inv = invBySkuKey.get(row.key)
    const currentStock = inv ? inv.currentStock : null
    const dailyRunRate = row.unitsSold / activeDays
    const doi = currentStock == null
      ? null
      : (dailyRunRate > 0 ? currentStock / dailyRunRate : (currentStock === 0 ? 0 : null))
    const sheetDoh = inv && inv.dohCount > 0 ? inv.dohSum / inv.dohCount : null
    const effectiveDoi = doi != null ? doi : sheetDoh

    let stockStatus = 'No Stock Feed'
    if (currentStock === 0) stockStatus = 'Out of Stock'
    else if (effectiveDoi != null && effectiveDoi < 7) stockStatus = 'Critical (<7d)'
    else if (effectiveDoi != null && effectiveDoi < 15) stockStatus = 'Low (7-14d)'
    else if (effectiveDoi != null && effectiveDoi > 45) stockStatus = 'Overstock (>45d)'
    else if (currentStock != null) stockStatus = 'Healthy'

    return {
      ...row,
      asp: row.unitsSold > 0 ? row.netRevenue / row.unitsSold : null,
      dailyRunRate,
      currentStock,
      openPoQty: inv ? inv.openPoQty : null,
      doi: effectiveDoi,
      oosNodes: inv ? inv.oosNodes : 0,
      totalNodes: inv ? inv.nodes : 0,
      stockStatus,
    }
  }).sort((a, b) => b.unitsSold - a.unitsSold || b.netRevenue - a.netRevenue)

  return {
    effectiveFrom,
    effectiveTo,
    activeDays,
    kpis,
    dailyTrend,
    weekendAvgNet,
    weekdayAvgNet,
    weekendLiftPct,
    geoByCity,
    geoByCluster,
    skuActionGrid,
    filteredSales,
    filteredInventory,
  }
}
