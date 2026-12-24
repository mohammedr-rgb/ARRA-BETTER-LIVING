import { MONTH_NAME_MAP, normalizeAlias, normalizeInstamartBrand, parseMonthNameNumber, salesDate, salesNumber } from './salesPrimitives.js'
import {
  buildCanonicalProductSignature,
  buildCityCompetitorProfile,
  diagnoseCityGrowthAndFix,
  diagnoseLossAndFix,
  resolveSaleSheetEconomics,
} from './masterPoAnalytics.js'
import { normalizeMasterPoForPlanning } from './demandPlanning.js'
import { sanitizeInstamartSpend, reconcileInstamartRollupRows } from '../ads/adsNormalize.js'

export { normalizeAlias, salesDate, salesNumber }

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
  tiruppur: 'Tirupur',
  tirupur: 'Tirupur',
  'central goa': 'Central Goa',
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
  return ['productCode', 'productName', 'date', 'units', 'grossValue', 'netSales', 'stockQty', 'campaignName', 'month', 'spend'].some(key => {
    const header = mapping?.[key]
    return header && String(row?.[header] || '').trim().toLowerCase() === String(header).trim().toLowerCase()
  })
}

function isTotalRow(row, mapping) {
  const code = String(row?.[mapping?.productCode] ?? row?.[mapping?.campaignId] ?? '').trim()
  const name = String(
    row?.[mapping?.productName] ??
    row?.[mapping?.campaignName] ??
    (mapping?.campaignNameFallback ? row?.[mapping.campaignNameFallback] : '') ??
    ''
  ).trim()
  const monthCell = String(
    row?.[mapping?.month] ??
    (mapping?.monthFallback ? row?.[mapping.monthFallback] : '') ??
    ''
  ).trim()
  return (!code && /^(grand\s+)?total(?:\s+sales)?$/i.test(name)) || /^(grand\s+)?total$/i.test(monthCell)
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : null
}

function sourceDate(row, source, mapping) {
  if (mapping.date) {
    const monthHint = source.dateFormat === 'mixed-blinkit'
      ? (row[mapping.dateMonthHint || 'Month'] ?? row['Month'])
      : undefined
    return salesDate(row[mapping.date], source.dateFormat, monthHint ? { monthHint } : undefined)
  }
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
    const rawUnits = salesNumber(raw[mapping.units])
    const grossUnits = mapping.grossUnits ? salesNumber(raw[mapping.grossUnits]) : null
    const units = rawUnits ?? grossUnits
    const returnedUnits = grossUnits != null && units != null && grossUnits > units ? grossUnits - units : 0
    const grossValue = salesNumber(raw[mapping.grossValue])
    const netSalesPreDeduction = mapping.netSalesPreDeduction ? salesNumber(raw[mapping.netSalesPreDeduction]) : null
    const returnsValue = grossValue != null && netSalesPreDeduction != null && grossValue > netSalesPreDeduction
      ? grossValue - netSalesPreDeduction
      : 0
    const netUnit = mapping.netUnitSales ? salesNumber(raw[mapping.netUnitSales]) : null
    const netFromUnit = netUnit != null && units > 0 ? netUnit * units : null
    const netSales = netPrimary ?? netFallback ?? netFromUnit
    const gemUnitCost = mapping.gemUnitCost ? salesNumber(raw[mapping.gemUnitCost]) : null
    const rawGemCost = mapping.gemCost ? salesNumber(raw[mapping.gemCost]) : null
    const gemCost = rawGemCost ?? (gemUnitCost != null && units > 0 ? gemUnitCost * units : null)
    const rawInvCost = mapping.invoiceCost ? salesNumber(raw[mapping.invoiceCost]) : null
    const fbInvCost = mapping.invoiceCostFallback ? salesNumber(raw[mapping.invoiceCostFallback]) : null
    const invUnitPrimary = mapping.invoiceUnitCost ? salesNumber(raw[mapping.invoiceUnitCost]) : null
    const invUnitFallback = mapping.invoiceUnitCostFallback ? salesNumber(raw[mapping.invoiceUnitCostFallback]) : null
    const invoiceUnitCost = invUnitPrimary ?? invUnitFallback
    const invoiceCost = rawInvCost ?? fbInvCost ?? (invoiceUnitCost != null && units > 0 ? invoiceUnitCost * units : null)
    const purchUnitCost = mapping.purchaseUnitCost ? salesNumber(raw[mapping.purchaseUnitCost]) : null
    const rawPurchCost = mapping.purchaseCost ? salesNumber(raw[mapping.purchaseCost]) : null
    const purchaseCost = rawPurchCost ?? (purchUnitCost != null && units > 0 ? purchUnitCost * units : null)
    const sellingUnitCost = mapping.sellingUnitCost ? salesNumber(raw[mapping.sellingUnitCost]) : null
    const sellingTotal = sellingUnitCost != null && units > 0 ? sellingUnitCost * units : null
    const netAfterCommission = mapping.netAfterCommission ? salesNumber(raw[mapping.netAfterCommission]) : null
    const commissionPct = mapping.commissionPct ? salesNumber(raw[mapping.commissionPct]) : null
    const commissionValue = netAfterCommission != null && grossValue != null && grossValue > netAfterCommission
      ? grossValue - netAfterCommission
      : null
    const explicitOffer = mapping.offerValue ? salesNumber(raw[mapping.offerValue]) : null
    const derivedOffer = netAfterCommission != null && netSales != null && netAfterCommission >= netSales
      ? netAfterCommission - netSales
      : (sellingTotal != null && netSales != null && sellingTotal >= netSales ? sellingTotal - netSales : null)
    const sheetUnitProfitLoss = mapping.sheetUnitProfitLoss ? salesNumber(raw[mapping.sheetUnitProfitLoss]) : null
    const sheetGemPnl = mapping.sheetGemPnl ? salesNumber(raw[mapping.sheetGemPnl]) : (sheetUnitProfitLoss != null && units > 0 ? sheetUnitProfitLoss * units : null)
    const sheetInvoicePnl = mapping.sheetInvoicePnl ? salesNumber(raw[mapping.sheetInvoicePnl]) : null
    accepted.push({
      platform,
      date,
      month: date.slice(0, 7),
      sku: internalSku(platform, code, name, skuMaster),
      itemCode: code,
      productName: name || code,
      brand: mapping.brand
        ? (platform === 'Swiggy Instamart' ? normalizeInstamartBrand(raw[mapping.brand]) : String(raw[mapping.brand] ?? '').trim())
        : '',
      variant: mapping.variant ? String(raw[mapping.variant] ?? '').trim() : '',
      category: String(raw[mapping.category] ?? '').trim(),
      city,
      state: String(raw[mapping.state] ?? '').trim(),
      cluster: formatClusterLabel(rawCluster, city, platform),
      storeId: String(raw[mapping.storeId] ?? '').trim(),
      orders: mapping.orders ? salesNumber(raw[mapping.orders]) : null,
      units,
      grossUnits,
      returnedUnits,
      grossValue,
      netSalesPreDeduction,
      returnsValue,
      invoiceValue: mapping.invoiceValue ? salesNumber(raw[mapping.invoiceValue]) : null,
      invoiceCost,
      invoiceUnitCost,
      sellingUnitCost,
      sellingTotal,
      netAfterCommission,
      commissionPct,
      commissionValue,
      netSales,
      offerValue: explicitOffer ?? derivedOffer,
      gemUnitCost,
      gemCost,
      purchaseCost,
      sheetInvoicePnl,
      sheetGemPnl,
      mrp: mapping.mrp ? salesNumber(raw[mapping.mrp]) : null,
      asp: mapping.asp ? salesNumber(raw[mapping.asp]) : null,
      ccogs: mapping.ccogs ? salesNumber(raw[mapping.ccogs]) : null,
      glanceViews: mapping.glanceViews ? salesNumber(raw[mapping.glanceViews]) : null,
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

export function normalizeCompetitorSource(source, rows, mapping = source?.mapping || {}) {
  const accepted = []
  for (const raw of rows || []) {
    if (!rowHasContent(raw)) continue
    const date = salesDate(raw[mapping.date || 'Date'], source.dateFormat || 'year-first')
    const city = normalizeCityName(raw[mapping.city || 'City'])
    const productName = String(raw[mapping.productName || 'Product'] ?? '').trim()
    const brand = String(raw[mapping.brand || 'Brand'] ?? '').trim()
    const price = salesNumber(raw[mapping.price || 'Price'])
    if (!date || !city || !brand || !(price > 0) || city.toLowerCase() === 'city') continue
    accepted.push({ date, city, productName, brand, price })
  }
  const latestDate = accepted.reduce((max, row) => (!max || row.date > max ? row.date : max), null)
  return { rows: accepted, latestDate }
}

export function normalizeParitySource(source, rows, mapping = source?.mapping || {}) {
  const accepted = []
  for (const raw of rows || []) {
    if (!rowHasContent(raw)) continue
    const date = salesDate(raw[mapping.date || 'Date'], source.dateFormat || 'year-first')
    const city = normalizeCityName(raw[mapping.city || 'City'])
    const productName = String(raw[mapping.productName || 'Product'] ?? '').trim()
    const availability = String(raw[mapping.availability || 'Availability'] ?? '').trim()
    const mrp = salesNumber(raw[mapping.mrp || 'MRP'])
    const sellingPrice = salesNumber(raw[mapping.sellingPrice || 'Gem'])
    if (!date || !city || !productName || productName.toLowerCase() === 'product') continue
    accepted.push({ date, city, productName, availability, mrp, sellingPrice })
  }
  const latestDate = accepted.reduce((max, row) => (!max || row.date > max ? row.date : max), null)
  return { rows: accepted, latestDate }
}

export function classifySalesChannel(platform, productName = '', brand = '') {
  if (platform === 'Blinkit') {
    return /\bn\.?\s*t\.?\s*h\b/i.test(`${productName || ''} ${brand || ''}`)
      ? 'Blinkit Seller'
      : 'Blinkit Vendor'
  }
  return platform || 'Other'
}

export function parseAdsMonth(value, { defaultYear = null } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return null
  const ym = text.match(/^(\d{4})[-/](\d{1,2})/)
  if (ym) {
    const m = Number(ym[2])
    return m >= 1 && m <= 12 ? `${ym[1]}-${String(m).padStart(2, '0')}` : null
  }
  const named = text.match(/^([a-z]{3,9})[-\s,/]+(\d{2,4})$/i)
  if (named) {
    const m = MONTH_NAME_MAP[named[1].toLowerCase()]
    if (!m) return null
    const y = Number(named[2]) < 100 ? 2000 + Number(named[2]) : Number(named[2])
    return `${y}-${String(m).padStart(2, '0')}`
  }
  if (defaultYear) {
    const monthOnly = parseMonthNameNumber(text)
    if (monthOnly && !/^\d+$/.test(text)) {
      return `${defaultYear}-${String(monthOnly).padStart(2, '0')}`
    }
  }
  return null
}

function inferAdsSheetYear(rows, mapping) {
  let maxYear = 0
  for (const raw of rows || []) {
    const rawMonth = raw?.[mapping.month || 'Month'] ?? (mapping.monthFallback ? raw?.[mapping.monthFallback] : '')
    const explicit = parseAdsMonth(rawMonth)
    if (explicit) {
      const y = Number(explicit.slice(0, 4))
      if (y > maxYear) maxYear = y
    }
    const rawStart = raw?.[mapping.startDate || 'Start Date'] ?? raw?.['CAMPAIGN_START_DATE']
    const startIso = rawStart ? salesDate(rawStart, 'day-first-auto') : null
    if (startIso) {
      const y = Number(startIso.slice(0, 4))
      if (y > maxYear) maxYear = y
    }
  }
  return maxYear || new Date().getFullYear()
}

function resolveAdsCampaignMonth(startIso, endIso) {
  if (startIso && endIso) {
    const startMs = Date.parse(`${startIso}T00:00:00Z`)
    const endMs = Date.parse(`${endIso}T00:00:00Z`)
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      return new Date(Math.round((startMs + endMs) / 2)).toISOString().slice(0, 7)
    }
  }
  const chosen = startIso || endIso
  return chosen ? chosen.slice(0, 7) : null
}

function adField(raw, mapping, key, defaultCol = null) {
  const col = mapping?.[key] || defaultCol
  const primary = col ? raw?.[col] : undefined
  if (primary !== undefined && String(primary).trim() !== '') return primary
  const fbCol = mapping?.[`${key}Fallback`]
  return fbCol ? raw?.[fbCol] : primary
}

export function normalizeAdsSource(source, rows, mapping = source?.mapping || {}) {
  const accepted = []
  let totalSpend = 0
  let latestPeriod = ''
  const defaultYear = (source?.granularity === 'month' || (!mapping.date && mapping.month))
    ? inferAdsSheetYear(rows, mapping)
    : null
  for (const raw of rows || []) {
    if (!rowHasContent(raw) || isRepeatedHeader(raw, mapping) || isTotalRow(raw, mapping)) continue
    let date = null
    let month = null
    let campaignStartDate = null
    let campaignEndDate = null
    const rawDateCell = raw[mapping.date || 'Date'] ?? raw['Date'] ?? raw['DATE']
    const parsedDaily = rawDateCell ? salesDate(rawDateCell, source?.dateFormat || 'day-first') : null
    if (parsedDaily && (source?.granularity === 'day' || mapping.date || source?.id === 'ads-instamart')) {
      date = parsedDaily
      month = date.slice(0, 7)
      const rawStart = adField(raw, mapping, 'startDate', 'CAMPAIGN_START_DATE')
      const rawEnd = adField(raw, mapping, 'endDate', 'CAMPAIGN_END_DATE')
      campaignStartDate = rawStart ? salesDate(rawStart, 'day-first-auto') : null
      campaignEndDate = rawEnd ? salesDate(rawEnd, 'day-first-auto') : null
    } else if (source?.granularity === 'day' || (mapping.date && !mapping.month)) {
      date = parsedDaily
      if (!date) continue
      month = date.slice(0, 7)
    } else {
      const rawMonthCell = adField(raw, mapping, 'month', 'Month')
      const rawStart = adField(raw, mapping, 'startDate', 'CAMPAIGN_START_DATE')
      const rawEnd = adField(raw, mapping, 'endDate', 'CAMPAIGN_END_DATE')
      const campaignFmt = source?.dateFormat && source.dateFormat !== 'month-name-year' ? source.dateFormat : 'day-first-auto'
      campaignStartDate = rawStart ? salesDate(rawStart, campaignFmt) : null
      campaignEndDate = rawEnd ? salesDate(rawEnd, campaignFmt) : null
      month = parseAdsMonth(rawMonthCell, { defaultYear })
      if (!month) {
        month = resolveAdsCampaignMonth(campaignStartDate, campaignEndDate)
      }
      if (!month) continue
    }
    const rawSpend = salesNumber(adField(raw, mapping, 'spend')) ?? 0
    const directSales = mapping.directSales ? (salesNumber(raw[mapping.directSales]) ?? 0) : 0
    const indirectSales = mapping.indirectSales ? (salesNumber(raw[mapping.indirectSales]) ?? 0) : 0
    const attributedGmv = (mapping.attributedGmv || mapping.attributedGmvFallback)
      ? (salesNumber(adField(raw, mapping, 'attributedGmv')) ?? 0)
      : 0
    const attributedSales = attributedGmv > 0 ? attributedGmv : (directSales + indirectSales)
    const impressions = (mapping.impressions || mapping.impressionsFallback)
      ? (salesNumber(adField(raw, mapping, 'impressions')) ?? 0)
      : 0
    const clicks = (mapping.clicks || mapping.clicksFallback)
      ? (salesNumber(adField(raw, mapping, 'clicks')) ?? 0)
      : 0
    const ecpm = salesNumber(raw[mapping.ecpm || 'eCPM'])
    const ecpc = salesNumber(raw[mapping.ecpc || 'eCPC'])
    const spend = (source?.platform === 'Swiggy Instamart' || source?.id === 'ads-instamart')
      ? (sanitizeInstamartSpend({ rawSpend, clicks, ecpc, impressions, ecpm }).spend ?? 0)
      : rawSpend
    const directUnits = mapping.directUnits ? (salesNumber(raw[mapping.directUnits]) ?? 0) : 0
    const indirectUnits = mapping.indirectUnits ? (salesNumber(raw[mapping.indirectUnits]) ?? 0) : 0
    const convField = (mapping.conversions || mapping.conversionsFallback)
      ? (salesNumber(adField(raw, mapping, 'conversions')) ?? 0)
      : 0
    const conversions = convField || (directUnits + indirectUnits)

    if (spend === 0 && attributedSales === 0 && clicks === 0 && impressions === 0) continue

    const platform = source?.platform || 'Unknown'
    const salesChannel = source?.subChannel || platform
    const adType = source?.adType || 'ALL'
    const period = date || month
    if (period > latestPeriod) latestPeriod = period
    totalSpend += spend

    const campaignId = String(adField(raw, mapping, 'campaignId') ?? '').trim()
    const campaignName = String(adField(raw, mapping, 'campaignName') ?? '').trim()
    const rawBrand = String(adField(raw, mapping, 'brand') ?? '').trim()
    const brand = platform === 'Swiggy Instamart' ? normalizeInstamartBrand(rawBrand) : rawBrand

    accepted.push({
      platform,
      salesChannel,
      adType,
      campaignId,
      campaignName,
      brand,
      granularity: date ? 'day' : 'month',
      date,
      month,
      campaignStartDate,
      campaignEndDate,
      spend,
      attributedSales,
      impressions,
      clicks,
      conversions,
    })
  }
  const finalAccepted = (source?.platform === 'Swiggy Instamart' || source?.id === 'ads-instamart')
    ? reconcileInstamartRollupRows(accepted, null, {
      getDate: r => r.date,
      getSpend: r => r.spend || 0,
      getCampaignKey: r => r.campaignId || r.campaignName || '',
      getEndDate: r => r.campaignEndDate || null,
      asMonthly: (r, prevYm) => ({ ...r, granularity: 'month', date: null, month: prevYm }),
    })
    : accepted

  const finalSpend = finalAccepted.reduce((s, r) => s + (r.spend || 0), 0)
  const finalLatest = finalAccepted.reduce((max, r) => {
    const p = r.date || r.month || ''
    return p > max ? p : max
  }, '')
  return { rows: finalAccepted, latestPeriod: finalLatest || null, totalSpend: finalSpend }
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

function addSalesRowToDailyMap(dailyMap, row, econ, gross, net, orders) {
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
      BlinkitTonnage: 0,
      'Amazon VendorTonnage': 0,
      'Swiggy InstamartTonnage': 0,
      totalNet: 0,
      totalGross: 0,
      totalOrders: 0,
      totalTonnage: 0,
    }
    dailyMap.set(row.date, day)
  }
  const plat = row.platform || 'Other'
  day[plat] = (day[plat] || 0) + net
  day[`${plat}Gmv`] = (day[`${plat}Gmv`] || 0) + gross
  day[`${plat}Orders`] = (day[`${plat}Orders`] || 0) + orders
  day[`${plat}Tonnage`] = (day[`${plat}Tonnage`] || 0) + econ.derivedTonnageKg
  day.totalNet += net
  day.totalGross += gross
  day.totalOrders += orders
  day.totalTonnage += econ.derivedTonnageKg
  const cityKey = row.city || 'Unspecified'
  day[`city:${cityKey}`] = (day[`city:${cityKey}`] || 0) + net
  return day
}

function computeWeekendLift(trendRows) {
  const weekendDays = trendRows.filter(d => d.isWeekend)
  const weekdayDays = trendRows.filter(d => !d.isWeekend)
  const weekendAvgNet = weekendDays.length ? weekendDays.reduce((s, d) => s + d.totalNet, 0) / weekendDays.length : null
  const weekdayAvgNet = weekdayDays.length ? weekdayDays.reduce((s, d) => s + d.totalNet, 0) / weekdayDays.length : null
  const weekendLiftPct = weekendAvgNet != null && weekdayAvgNet > 0
    ? ((weekendAvgNet - weekdayAvgNet) / weekdayAvgNet) * 100
    : null
  return { weekendAvgNet, weekdayAvgNet, weekendLiftPct }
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

function monthOverlapWeight(month, effectiveFrom, effectiveTo) {
  if (!month) return 0
  if (!effectiveFrom && !effectiveTo) return 1
  const [y, m] = month.split('-').map(Number)
  if (!y || !m) return 0
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const mStart = `${month}-01`
  const mEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`
  const start = effectiveFrom && effectiveFrom > mStart ? effectiveFrom : mStart
  const end = effectiveTo && effectiveTo < mEnd ? effectiveTo : mEnd
  if (start > end) return 0
  return daysBetweenInclusive(start, end) / daysInMonth
}

function formatINRShort(value) {
  return `₹${Math.round(Math.abs(value || 0)).toLocaleString('en-IN')}`
}

function buildDropDrivers(items, prevKey, curKey, skuInfoByKey = null) {
  return [...items]
    .map(item => {
      const prev = item[prevKey] ?? 0
      const cur = item[curKey] ?? 0
      const delta = cur - prev
      const info = skuInfoByKey ? skuInfoByKey.get(item.sku) : null
      return {
        ...item,
        delta,
        unitsDelta: (item.curUnits ?? 0) - (item.prevUnits ?? 0),
        changePct: prev > 0 ? (delta / prev) * 100 : null,
        ...(info !== undefined
          ? {
              currentStock: info?.currentStock ?? null,
              doi: info?.doi ?? null,
              oosNodes: info?.oosNodes ?? 0,
            }
          : {}),
      }
    })
    .filter(x => x.delta < 0)
    .sort((a, b) => a.delta - b.delta)
    .slice(0, 2)
}

function summarizePairMetric(prevVal, curVal, hasMetric = true) {
  if (!hasMetric) {
    return { delta: null, changePct: null, achievedPct: null, dropPct: null, recoveryGap: null }
  }
  const delta = curVal - prevVal
  const changePct = prevVal > 0 ? (delta / prevVal) * 100 : (curVal > 0 ? 100 : 0)
  const achievedPct = prevVal > 0 ? (curVal / prevVal) * 100 : (curVal > 0 ? 100 : 0)
  return {
    delta,
    changePct,
    achievedPct,
    dropPct: changePct < 0 ? Math.abs(changePct) : 0,
    recoveryGap: delta < 0 ? Math.abs(delta) : 0,
  }
}

export function buildLastTwoDaysComparison({
  baseSales = [],
  effectiveTo = '',
  oosByPlatform = new Map(),
  skuActionGrid = [],
  channelEconomics = [],
} = {}) {
  const distinctDates = [...new Set((baseSales || []).map(r => r.date).filter(Boolean))]
    .filter(d => !effectiveTo || d <= effectiveTo)
    .sort()

  if (distinctDates.length < 2) {
    return {
      hasTwoDays: false,
      prevDate: null,
      latestDate: distinctDates[0] || null,
      summary: null,
      channels: [],
      topDroppingSkus: [],
    }
  }

  const prevDate = distinctDates[distinctDates.length - 2]
  const latestDate = distinctDates[distinctDates.length - 1]
  const prevRows = baseSales.filter(r => r.date === prevDate)
  const curRows = baseSales.filter(r => r.date === latestDate)

  const skuInfoByKey = new Map()
  for (const s of skuActionGrid || []) skuInfoByKey.set(s.sku, s)
  const chEconByName = new Map()
  for (const ch of channelEconomics || []) chEconByName.set(ch.channel, ch)

  const chMap = new Map()
  const skuMap = new Map()
  const totals = {
    prevNet: 0, prevGmv: 0, prevProdCost: 0, prevGemCost: 0, prevUnits: 0, prevOrders: 0,
    curNet: 0, curGmv: 0, curProdCost: 0, curGemCost: 0, curUnits: 0, curOrders: 0,
    hasPrevProdCost: false, hasCurProdCost: false,
    hasPrevGemCost: false, hasCurGemCost: false,
  }

  const ensureCh = (channel, platform) => {
    let entry = chMap.get(channel)
    if (!entry) {
      entry = {
        channel,
        platform,
        prevNet: 0, prevGmv: 0, prevProdCost: 0, prevGemCost: 0, prevUnits: 0, prevOrders: 0,
        curNet: 0, curGmv: 0, curProdCost: 0, curGemCost: 0, curUnits: 0, curOrders: 0,
        hasPrevProdCost: false, hasCurProdCost: false,
        hasPrevGemCost: false, hasCurGemCost: false,
        cityPairs: new Map(),
        skuPairs: new Map(),
      }
      chMap.set(channel, entry)
    }
    return entry
  }

  const accumulate = (rows, side) => {
    const capSide = side === 'prev' ? 'Prev' : 'Cur'
    for (const r of rows) {
      const chName = classifySalesChannel(r.platform, r.productName)
      const ch = ensureCh(chName, r.platform)
      const net = r.netSales ?? 0
      const gmv = r.grossValue ?? r.netSales ?? 0
      const units = r.units ?? 0
      const orders = r.orders != null ? r.orders : units
      const econ = resolveSaleSheetEconomics(r)
      const prodCost = econ.purchaseCostTotal
      const gemCost = econ.gemCostTotal

      totals[`${side}Net`] += net
      totals[`${side}Gmv`] += gmv
      totals[`${side}Units`] += units
      totals[`${side}Orders`] += orders

      ch[`${side}Net`] += net
      ch[`${side}Gmv`] += gmv
      ch[`${side}Units`] += units
      ch[`${side}Orders`] += orders

      if (prodCost != null) {
        totals[`${side}ProdCost`] += prodCost
        totals[`has${capSide}ProdCost`] = true
        ch[`${side}ProdCost`] += prodCost
        ch[`has${capSide}ProdCost`] = true
      }
      if (gemCost != null) {
        totals[`${side}GemCost`] += gemCost
        totals[`has${capSide}GemCost`] = true
        ch[`${side}GemCost`] += gemCost
        ch[`has${capSide}GemCost`] = true
      }

      if (r.city) {
        const cObj = ch.cityPairs.get(r.city) || {
          city: r.city,
          prevNet: 0, curNet: 0,
          prevGmv: 0, curGmv: 0,
          prevProdCost: 0, curProdCost: 0,
          prevGemCost: 0, curGemCost: 0,
          prevUnits: 0, curUnits: 0,
        }
        cObj[`${side}Net`] += net
        cObj[`${side}Gmv`] += gmv
        if (prodCost != null) cObj[`${side}ProdCost`] += prodCost
        if (gemCost != null) cObj[`${side}GemCost`] += gemCost
        cObj[`${side}Units`] += units
        ch.cityPairs.set(r.city, cObj)
      }

      const skuKey = `${chName}|${r.sku || r.productName}`
      const initSkuPair = () => ({
        sku: r.sku,
        channel: chName,
        platform: r.platform,
        productName: r.productName,
        prevNet: 0, curNet: 0,
        prevGmv: 0, curGmv: 0,
        prevProdCost: 0, curProdCost: 0,
        prevGemCost: 0, curGemCost: 0,
        hasPrevProdCost: false, hasCurProdCost: false,
        hasPrevGemCost: false, hasCurGemCost: false,
        prevUnits: 0, curUnits: 0,
      })

      const cSku = ch.skuPairs.get(skuKey) || initSkuPair()
      cSku[`${side}Net`] += net
      cSku[`${side}Gmv`] += gmv
      if (prodCost != null) {
        cSku[`${side}ProdCost`] += prodCost
        cSku[`has${capSide}ProdCost`] = true
      }
      if (gemCost != null) {
        cSku[`${side}GemCost`] += gemCost
        cSku[`has${capSide}GemCost`] = true
      }
      cSku[`${side}Units`] += units
      ch.skuPairs.set(skuKey, cSku)

      const gSku = skuMap.get(skuKey) || initSkuPair()
      gSku[`${side}Net`] += net
      gSku[`${side}Gmv`] += gmv
      if (prodCost != null) {
        gSku[`${side}ProdCost`] += prodCost
        gSku[`has${capSide}ProdCost`] = true
      }
      if (gemCost != null) {
        gSku[`${side}GemCost`] += gemCost
        gSku[`has${capSide}GemCost`] = true
      }
      gSku[`${side}Units`] += units
      skuMap.set(skuKey, gSku)
    }
  }

  accumulate(prevRows, 'prev')
  accumulate(curRows, 'cur')

  const channels = [...chMap.values()].map(ch => {
    const netStats = summarizePairMetric(ch.prevNet, ch.curNet, true)
    const gmvStats = summarizePairMetric(ch.prevGmv, ch.curGmv, true)
    const hasProdCost = ch.hasPrevProdCost || ch.hasCurProdCost
    const hasGemCost = ch.hasPrevGemCost || ch.hasCurGemCost
    const prodStats = summarizePairMetric(ch.prevProdCost, ch.curProdCost, hasProdCost)
    const gemStats = summarizePairMetric(ch.prevGemCost, ch.curGemCost, hasGemCost)

    const unitsDelta = ch.curUnits - ch.prevUnits
    const unitsChangePct = ch.prevUnits > 0 ? (unitsDelta / ch.prevUnits) * 100 : (ch.curUnits > 0 ? 100 : 0)

    const pInv = oosByPlatform.get(ch.platform)
    const stockoutRate = pInv && pInv.nodes > 0 ? (pInv.oosNodes / pInv.nodes) * 100 : null
    const chEcon = chEconByName.get(ch.channel)

    const prevDisc = ch.prevGmv > 0 ? ((ch.prevGmv - ch.prevNet) / ch.prevGmv) * 100 : 0
    const curDisc = ch.curGmv > 0 ? ((ch.curGmv - ch.curNet) / ch.curGmv) * 100 : 0
    const discShift = curDisc - prevDisc

    const cityValues = [...ch.cityPairs.values()]
    const topDropCities = buildDropDrivers(cityValues, 'prevNet', 'curNet')
    const topDropGmvCities = buildDropDrivers(cityValues, 'prevGmv', 'curGmv')
    const topDropProdCostCities = hasProdCost ? buildDropDrivers(cityValues, 'prevProdCost', 'curProdCost') : []
    const topDropGemCostCities = hasGemCost ? buildDropDrivers(cityValues, 'prevGemCost', 'curGemCost') : []

    const skuValues = [...ch.skuPairs.values()]
    const topDropSkus = buildDropDrivers(skuValues, 'prevNet', 'curNet', skuInfoByKey)
    const topDropGmvSkus = buildDropDrivers(skuValues, 'prevGmv', 'curGmv', skuInfoByKey)
    const topDropProdCostSkus = hasProdCost ? buildDropDrivers(skuValues, 'prevProdCost', 'curProdCost', skuInfoByKey) : []
    const topDropGemCostSkus = hasGemCost ? buildDropDrivers(skuValues, 'prevGemCost', 'curGemCost', skuInfoByKey) : []

    const topGainSku = skuValues
      .filter(s => s.curNet > s.prevNet)
      .sort((a, b) => (b.curNet - b.prevNet) - (a.curNet - a.prevNet))[0]

    const status = netStats.changePct <= -20
      ? 'Steep Drop'
      : netStats.changePct < -2
        ? 'Dropped'
        : netStats.changePct >= 5
          ? 'Grew'
          : 'Stable'

    const actions = []
    if (netStats.delta < 0) {
      if (stockoutRate != null && stockoutRate >= 15) {
        const oosSkuNames = topDropSkus.filter(s => s.oosNodes > 0 || (s.currentStock != null && s.currentStock <= 0)).map(s => s.productName).slice(0, 2)
        actions.push(
          `Urgent refill (${pInv.oosNodes}/${pInv.nodes} nodes OOS at ${stockoutRate.toFixed(1)}%): prioritize PO/dispatch${oosSkuNames.length ? ` for ${oosSkuNames.join(', ')}` : ''}`,
        )
      }
      if (topDropCities.length > 0) {
        const cityList = topDropCities.map(c => `${c.city} (-${formatINRShort(c.delta)})`).join(', ')
        actions.push(`Target ${cityList} with local flash promo / inventory rebalance`)
      }
      if (topDropSkus.length > 0) {
        const unitsNeeded = Math.max(1, Math.abs(Math.round(unitsDelta)))
        actions.push(`Push +${unitsNeeded} u/day on ${topDropSkus[0].productName} to close ${formatINRShort(netStats.delta)} gap`)
      }
      if (discShift <= -3 && ch.prevUnits > ch.curUnits) {
        actions.push(`Promo support dipped ${Math.abs(discShift).toFixed(1)}pp — restore 3–5% coupon offer to lift conversion`)
      } else if (chEcon?.adsRoas != null && chEcon.adsRoas >= 3) {
        actions.push(`Scale high-ROAS (${chEcon.adsRoas.toFixed(1)}x) search ads on top converters`)
      } else if (ch.channel === 'Blinkit Seller') {
        actions.push('Reallocate Seller listing budget to exact-match 1L terms & check Buy-Box share')
      }
    } else {
      actions.push(
        `Maintain momentum (+${formatINRShort(netStats.delta)} vs ${prevDate})${topGainSku ? ` led by ${topGainSku.productName}` : ''}; protect DOI > 12d`,
      )
    }

    return {
      channel: ch.channel,
      platform: ch.platform,
      prevDate,
      latestDate,
      prevNet: ch.prevNet,
      prevGmv: ch.prevGmv,
      prevProdCost: hasProdCost ? ch.prevProdCost : null,
      prevGemCost: hasGemCost ? ch.prevGemCost : null,
      hasProdCost,
      hasGemCost,
      prevUnits: ch.prevUnits,
      curNet: ch.curNet,
      curGmv: ch.curGmv,
      curProdCost: hasProdCost ? ch.curProdCost : null,
      curGemCost: hasGemCost ? ch.curGemCost : null,
      curUnits: ch.curUnits,
      achievedPct: netStats.achievedPct,
      gmvAchievedPct: gmvStats.achievedPct,
      prodCostAchievedPct: prodStats.achievedPct,
      gemCostAchievedPct: gemStats.achievedPct,
      netDelta: netStats.delta,
      netChangePct: netStats.changePct,
      gmvDelta: gmvStats.delta,
      gmvChangePct: gmvStats.changePct,
      prodCostDelta: prodStats.delta,
      prodCostChangePct: prodStats.changePct,
      gemCostDelta: gemStats.delta,
      gemCostChangePct: gemStats.changePct,
      unitsDelta,
      unitsChangePct,
      dropPct: netStats.dropPct,
      gmvDropPct: gmvStats.dropPct,
      prodCostDropPct: prodStats.dropPct,
      gemCostDropPct: gemStats.dropPct,
      stockoutRate,
      oosNodes: pInv?.oosNodes ?? 0,
      totalNodes: pInv?.nodes ?? 0,
      status,
      topDropCities,
      topDropGmvCities,
      topDropProdCostCities,
      topDropGemCostCities,
      topDropSkus,
      topDropGmvSkus,
      topDropProdCostSkus,
      topDropGemCostSkus,
      recoverySuggestion: actions.slice(0, 2).join(' · ') || 'Monitor daily velocity and dark-store fill rate.',
    }
  }).sort((a, b) => a.netDelta - b.netDelta)

  const sumNetStats = summarizePairMetric(totals.prevNet, totals.curNet, true)
  const sumGmvStats = summarizePairMetric(totals.prevGmv, totals.curGmv, true)
  const hasProdCost = totals.hasPrevProdCost || totals.hasCurProdCost
  const hasGemCost = totals.hasPrevGemCost || totals.hasCurGemCost
  const sumProdStats = summarizePairMetric(totals.prevProdCost, totals.curProdCost, hasProdCost)
  const sumGemStats = summarizePairMetric(totals.prevGemCost, totals.curGemCost, hasGemCost)
  const sumUnitsDelta = totals.curUnits - totals.prevUnits
  const summary = {
    prevDate,
    latestDate,
    ...totals,
    hasProdCost,
    hasGemCost,
    prevProdCost: hasProdCost ? totals.prevProdCost : null,
    curProdCost: hasProdCost ? totals.curProdCost : null,
    prevGemCost: hasGemCost ? totals.prevGemCost : null,
    curGemCost: hasGemCost ? totals.curGemCost : null,
    netDelta: sumNetStats.delta,
    gmvDelta: sumGmvStats.delta,
    prodCostDelta: sumProdStats.delta,
    gemCostDelta: sumGemStats.delta,
    unitsDelta: sumUnitsDelta,
    netChangePct: sumNetStats.changePct,
    gmvChangePct: sumGmvStats.changePct,
    prodCostChangePct: sumProdStats.changePct,
    gemCostChangePct: sumGemStats.changePct,
    unitsChangePct: totals.prevUnits > 0 ? (sumUnitsDelta / totals.prevUnits) * 100 : (totals.curUnits > 0 ? 100 : 0),
    achievedPct: sumNetStats.achievedPct,
    gmvAchievedPct: sumGmvStats.achievedPct,
    prodCostAchievedPct: sumProdStats.achievedPct,
    gemCostAchievedPct: sumGemStats.achievedPct,
    recoveryGapNet: sumNetStats.recoveryGap,
    recoveryGapGmv: sumGmvStats.recoveryGap,
    recoveryGapProdCost: sumProdStats.recoveryGap,
    recoveryGapGemCost: sumGemStats.recoveryGap,
    recoveryGapUnits: sumUnitsDelta < 0 ? Math.abs(sumUnitsDelta) : 0,
  }

  const topDroppingSkus = [...skuMap.values()]
    .map(s => {
      const netDelta = s.curNet - s.prevNet
      const gmvDelta = s.curGmv - s.prevGmv
      const sHasProd = s.hasPrevProdCost || s.hasCurProdCost
      const sHasGem = s.hasPrevGemCost || s.hasCurGemCost
      const prodCostDelta = sHasProd ? s.curProdCost - s.prevProdCost : null
      const gemCostDelta = sHasGem ? s.curGemCost - s.prevGemCost : null
      const unitsDelta = s.curUnits - s.prevUnits
      const netChangePct = s.prevNet > 0 ? (netDelta / s.prevNet) * 100 : null
      const gmvChangePct = s.prevGmv > 0 ? (gmvDelta / s.prevGmv) * 100 : null
      const prodCostChangePct = (sHasProd && s.prevProdCost > 0) ? (prodCostDelta / s.prevProdCost) * 100 : null
      const gemCostChangePct = (sHasGem && s.prevGemCost > 0) ? (gemCostDelta / s.prevGemCost) * 100 : null
      const info = skuInfoByKey.get(s.sku)
      const oosFlag = (info?.oosNodes ?? 0) > 0 || (info?.currentStock != null && info.currentStock <= 0)
      const recoveryAction = oosFlag
        ? `Refill stock (${info?.oosNodes || 0} OOS nodes, ${info?.doi != null ? `${info.doi.toFixed(0)}d DOI` : '0 stock'}) to recover +${Math.abs(Math.round(unitsDelta))} u/day`
        : `Recover +${Math.abs(Math.round(unitsDelta))} u/day (${formatINRShort(netDelta)} net / ${formatINRShort(gmvDelta)} GMV) via search visibility / targeted offer`
      return {
        ...s,
        hasProdCost: sHasProd,
        hasGemCost: sHasGem,
        prevProdCost: sHasProd ? s.prevProdCost : null,
        curProdCost: sHasProd ? s.curProdCost : null,
        prevGemCost: sHasGem ? s.prevGemCost : null,
        curGemCost: sHasGem ? s.curGemCost : null,
        netDelta,
        gmvDelta,
        prodCostDelta,
        gemCostDelta,
        unitsDelta,
        netChangePct,
        gmvChangePct,
        prodCostChangePct,
        gemCostChangePct,
        currentStock: info?.currentStock ?? null,
        doi: info?.doi ?? null,
        oosNodes: info?.oosNodes ?? 0,
        recoveryAction,
      }
    })
    .filter(s => s.netDelta < 0 || s.gmvDelta < 0 || (s.prodCostDelta != null && s.prodCostDelta < 0) || (s.gemCostDelta != null && s.gemCostDelta < 0))
    .sort((a, b) => a.netDelta - b.netDelta)
    .slice(0, 12)

  return {
    hasTwoDays: true,
    prevDate,
    latestDate,
    summary,
    channels,
    topDroppingSkus,
  }
}

export function calculateQCommerceDashboard({
  sales = [],
  inventory = [],
  competitors = [],
  parity = [],
  ads = [],
  masterPoRows = [],
  aliases = {},
  from = '',
  to = '',
  platform = 'All',
  category = 'All',
  city = 'All',
  skuSearch = '',
  adsBrand = 'All',
} = {}) {
  const poLookup = masterPoRows?.length
    ? normalizeMasterPoForPlanning(masterPoRows, aliases)
    : { specsBySig: new Map(), openPosByPlatSig: new Map() }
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

  // Previous equal-length window for period delta badges; fallback to trailing 7d vs prior 7d when viewing "All"
  let prevRows = []
  let momentumCurrentRows = filteredSales
  let momentumPrevRows = []
  let momentumLabel = 'vs preceding period'
  if (effectiveFrom && effectiveTo && (from || to)) {
    const prevTo = shiftIsoDate(effectiveFrom, -1)
    const prevFrom = shiftIsoDate(effectiveFrom, -activeDays)
    prevRows = baseSales.filter(row => row.date >= prevFrom && row.date <= prevTo)
    momentumPrevRows = prevRows
  } else if (effectiveTo && activeDays >= 14) {
    const cur7From = shiftIsoDate(effectiveTo, -6)
    const prev7To = shiftIsoDate(cur7From, -1)
    const prev7From = shiftIsoDate(cur7From, -7)
    momentumCurrentRows = baseSales.filter(row => row.date >= cur7From && row.date <= effectiveTo)
    momentumPrevRows = baseSales.filter(row => row.date >= prev7From && row.date <= prev7To)
    momentumLabel = 'last 7d vs prior 7d'
  }
  const prevSummary = prevRows.length > 0 ? summarizeSalesSlice(prevRows) : null

  const currentSummary = summarizeSalesSlice(filteredSales)

  // Filter latest inventory snapshot rows by active non-date filters without leaking unmapped cities/categories
  const filteredInventory = inventory.filter(row =>
    (platform === 'All' || row.platform === platform)
    && (city === 'All' || row.city === city)
    && (category === 'All' || row.category === category)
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

  // Momentum maps by platform & city for sales-drop alerts and city focus matrix
  const momentumCurByPlat = new Map(), momentumPrevByPlat = new Map()
  const momentumCurByCity = new Map(), momentumPrevByCity = new Map()
  for (const row of momentumCurrentRows) {
    const net = row.netSales ?? 0
    momentumCurByPlat.set(row.platform, (momentumCurByPlat.get(row.platform) || 0) + net)
    const c = row.city || 'Unspecified'
    momentumCurByCity.set(c, (momentumCurByCity.get(c) || 0) + net)
  }
  for (const row of momentumPrevRows) {
    const net = row.netSales ?? 0
    momentumPrevByPlat.set(row.platform, (momentumPrevByPlat.get(row.platform) || 0) + net)
    const c = row.city || 'Unspecified'
    momentumPrevByCity.set(c, (momentumPrevByCity.get(c) || 0) + net)
  }

  // Zone 2, 3, 4 & Sheet Economics aggregation
  const dailyMap = new Map()
  const platformMap = new Map()
  const channelMap = new Map()
  const cityMap = new Map()
  const clusterMap = new Map()
  const skuMap = new Map()

  let totalInvoiceCost = 0
  let totalPurchaseCost = 0
  let totalGemCost = 0
  let invoiceCostUnits = 0
  let purchaseCostUnits = 0
  let gemCostUnits = 0
  let totalTonnageKg = 0
  let totalBoxes = 0

  for (const row of filteredSales) {
    const gross = row.grossValue ?? row.netSales ?? 0
    const net = row.netSales ?? 0
    const orders = row.orders != null ? row.orders : (row.units ?? 0)
    const units = row.units ?? 0
    const offer = row.offerValue != null ? row.offerValue : (row.invoiceValue != null ? Math.max(0, gross - row.invoiceValue) : 0)

    const econ = resolveSaleSheetEconomics(row)
    const salesChannel = classifySalesChannel(row.platform, row.productName)
    const rowInvCost = econ.invoiceCostTotal ?? 0
    const rowPurchCost = econ.purchaseCostTotal ?? 0
    const rowGemCost = econ.gemCostTotal ?? 0
    if (econ.invoiceCostTotal != null) {
      totalInvoiceCost += econ.invoiceCostTotal
      invoiceCostUnits += units
    }
    if (econ.purchaseCostTotal != null) {
      totalPurchaseCost += econ.purchaseCostTotal
      purchaseCostUnits += units
    }
    if (econ.gemCostTotal != null) {
      totalGemCost += econ.gemCostTotal
      gemCostUnits += units
    }
    totalTonnageKg += econ.derivedTonnageKg
    totalBoxes += econ.derivedBoxes

    // Daily bucket
    addSalesRowToDailyMap(dailyMap, row, econ, gross, net, orders)

    // Platform bucket
    let pAgg = platformMap.get(row.platform)
    if (!pAgg) {
      const pInv = oosByPlatform.get(row.platform)
      pAgg = {
        platform: row.platform,
        grossSales: 0,
        netRevenue: 0,
        invoiceCostTotal: 0,
        hasInvoiceCost: false,
        invoiceCostUnits: 0,
        purchaseCostTotal: 0,
        hasPurchaseCost: false,
        purchaseCostUnits: 0,
        unitsSold: 0,
        orders: 0,
        tonnageKg: 0,
        boxes: 0,
        cities: new Set(),
        stockoutRate: pInv && pInv.nodes > 0 ? (pInv.oosNodes / pInv.nodes) * 100 : null,
      }
      platformMap.set(row.platform, pAgg)
    }
    pAgg.grossSales += gross
    pAgg.netRevenue += net
    if (econ.invoiceCostTotal != null) {
      pAgg.invoiceCostTotal += rowInvCost
      pAgg.hasInvoiceCost = true
      pAgg.invoiceCostUnits += units
    }
    if (econ.purchaseCostTotal != null) {
      pAgg.purchaseCostTotal += rowPurchCost
      pAgg.hasPurchaseCost = true
      pAgg.purchaseCostUnits += units
    }
    if (econ.gemCostTotal != null) pAgg.gemCostTotal = (pAgg.gemCostTotal || 0) + rowGemCost
    pAgg.unitsSold += units
    pAgg.orders += orders
    pAgg.tonnageKg += econ.derivedTonnageKg
    pAgg.boxes += econ.derivedBoxes
    if (row.city) pAgg.cities.add(row.city)

    // Channel bucket (splits Blinkit into Blinkit Seller [N.t.h] vs Blinkit Vendor [Other])
    let chAgg = channelMap.get(salesChannel)
    if (!chAgg) {
      chAgg = {
        channel: salesChannel,
        platform: row.platform,
        productScope: salesChannel === 'Blinkit Seller' ? 'N.t.h Products' : salesChannel === 'Blinkit Vendor' ? 'Gem & Other Products' : 'All Products',
        grossSales: 0,
        netRevenue: 0,
        offerTotal: 0,
        invoiceCostTotal: 0,
        hasInvoiceCost: false,
        purchaseCostTotal: 0,
        hasPurchaseCost: false,
        purchaseCostUnits: 0,
        gemCostTotal: 0,
        hasGemCost: false,
        gemCostUnits: 0,
        unitsSold: 0,
        orders: 0,
        tonnageKg: 0,
        boxes: 0,
      }
      channelMap.set(salesChannel, chAgg)
    }
    chAgg.grossSales += gross
    chAgg.netRevenue += net
    chAgg.offerTotal += offer
    if (econ.invoiceCostTotal != null) {
      chAgg.invoiceCostTotal += rowInvCost
      chAgg.hasInvoiceCost = true
    }
    if (econ.purchaseCostTotal != null) {
      chAgg.purchaseCostTotal += rowPurchCost
      chAgg.hasPurchaseCost = true
      chAgg.purchaseCostUnits += units
    }
    if (econ.gemCostTotal != null) {
      chAgg.gemCostTotal += rowGemCost
      chAgg.hasGemCost = true
      chAgg.gemCostUnits += units
    }
    chAgg.unitsSold += units
    chAgg.orders += orders
    chAgg.tonnageKg += econ.derivedTonnageKg
    chAgg.boxes += econ.derivedBoxes

    // City bucket
    const cityKey = row.city || 'Unspecified'
    let cAgg = cityMap.get(cityKey)
    if (!cAgg) {
      const cInv = invByCity.get(cityKey)
      cAgg = {
        city: cityKey,
        grossSales: 0,
        netRevenue: 0,
        offerTotal: 0,
        invoiceCostTotal: 0,
        hasInvoiceCost: false,
        unitsSold: 0,
        orders: 0,
        tonnageKg: 0,
        boxes: 0,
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
    cAgg.offerTotal += offer
    cAgg.unitsSold += units
    if (econ.invoiceCostTotal != null) {
      cAgg.invoiceCostTotal += rowInvCost
      cAgg.hasInvoiceCost = true
    }
    cAgg.orders += orders
    cAgg.tonnageKg += econ.derivedTonnageKg
    cAgg.boxes += econ.derivedBoxes
    cAgg.platforms.add(row.platform)
    if (row.cluster) cAgg.clusters.add(row.cluster)

    // Cluster / Dark-store bucket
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
        tonnageKg: 0,
        currentStock: clInv?.stock ?? null,
        oosNodes: clInv?.oosNodes ?? 0,
      }
      clusterMap.set(clusterKey, clAgg)
    }
    clAgg.grossSales += gross
    clAgg.netRevenue += net
    clAgg.orders += orders
    clAgg.tonnageKg += econ.derivedTonnageKg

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
        canonicalName: econ.canonicalName,
        signature: econ.signature,
        salesChannel,
        category: row.category,
        unitsSold: 0,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
        offerTotal: 0,
        invoiceCostTotal: 0,
        invoiceCostUnits: 0,
        purchaseCostTotal: 0,
        purchaseCostUnits: 0,
        gemCostTotal: 0,
        gemCostUnits: 0,
        derivedTonnageKg: 0,
        derivedBoxes: 0,
        poMrp: null,
      }
      skuMap.set(skuKey, sAgg)
    }
    sAgg.unitsSold += units
    sAgg.grossSales += gross
    sAgg.netRevenue += net
    sAgg.orders += orders
    sAgg.offerTotal += offer
    if (econ.invoiceCostTotal != null) {
      sAgg.invoiceCostTotal += econ.invoiceCostTotal
      sAgg.invoiceCostUnits += units
    }
    if (econ.purchaseCostTotal != null) {
      sAgg.purchaseCostTotal += econ.purchaseCostTotal
      sAgg.purchaseCostUnits += units
    }
    if (econ.gemCostTotal != null) {
      sAgg.gemCostTotal += econ.gemCostTotal
      sAgg.gemCostUnits += units
    }
    sAgg.derivedTonnageKg += econ.derivedTonnageKg
    sAgg.derivedBoxes += econ.derivedBoxes
  }

  // Populate latest MRP lookup by canonical signature from Instamart parity rows
  const mrpBySig = new Map()
  for (const pRow of parity) {
    if (!(pRow.mrp > 0) || !pRow.productName) continue
    const pSig = buildCanonicalProductSignature(pRow.productName).signature
    mrpBySig.set(pSig, Math.max(mrpBySig.get(pSig) || 0, pRow.mrp))
  }
  for (const [skuKey, inv] of invBySkuKey.entries()) {
    if (!skuMap.has(skuKey)) {
      skuMap.set(skuKey, {
        key: skuKey,
        platform: inv.platform,
        sku: inv.sku,
        itemCode: inv.itemCode,
        productName: inv.productName,
        canonicalName: inv.productName,
        signature: '',
        salesChannel: classifySalesChannel(inv.platform, inv.productName),
        category: '',
        unitsSold: 0,
        grossSales: 0,
        netRevenue: 0,
        orders: 0,
        offerTotal: 0,
        invoiceCostTotal: 0,
        invoiceCostUnits: 0,
        purchaseCostTotal: 0,
        purchaseCostUnits: 0,
        gemCostTotal: 0,
        gemCostUnits: 0,
        derivedTonnageKg: 0,
        derivedBoxes: 0,
        poMrp: null,
      })
    }
  }

  const dailyTrend = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date))
  const { weekendAvgNet, weekdayAvgNet, weekendLiftPct } = computeWeekendLift(dailyTrend)

  // Provide a 14-day trailing daily trend ending on effectiveTo when the active filter is a single day
  let trendSeries = dailyTrend
  let isTrailingTrend = false
  let trendWeekendLiftPct = weekendLiftPct
  if (dailyTrend.length <= 1 && effectiveTo) {
    const trailFrom = shiftIsoDate(effectiveTo, -13)
    const trailMap = new Map()
    for (const row of baseSales) {
      if (row.date < trailFrom || row.date > effectiveTo) continue
      const gross = row.grossValue ?? row.netSales ?? 0
      const net = row.netSales ?? 0
      const orders = row.orders != null ? row.orders : (row.units ?? 0)
      const econ = resolveSaleSheetEconomics(row)
      addSalesRowToDailyMap(trailMap, row, econ, gross, net, orders)
    }
    const trailing = [...trailMap.values()].sort((a, b) => a.date.localeCompare(b.date))
    if (trailing.length > dailyTrend.length) {
      trendSeries = trailing
      isTrailingTrend = true
      trendWeekendLiftPct = computeWeekendLift(trailing).weekendLiftPct
    }
  }

  // Aggregate Ads spend across active window, platforms & Blinkit Seller (N.t.h) vs Blinkit Vendor (Other)
  const adsByPlatform = new Map()
  const adsByChannel = new Map()
  const adsByBrandMap = new Map()
  const adsTypeMap = new Map()
  let adsSpendTotal = 0
  let adsAttributedSales = 0
  let adsImpressionsTotal = 0
  let adsClicksTotal = 0
  let adsConversionsTotal = 0
  const targetBrandNorm = adsBrand && adsBrand !== 'All'
    ? normalizeInstamartBrand(adsBrand).toLowerCase()
    : ''

  for (const ad of ads || []) {
    const adPlatformRaw = ad.platform || 'Other'
    const adPlatform = adPlatformRaw === 'Amazon' ? 'Amazon Vendor' : adPlatformRaw
    if (platform !== 'All' && adPlatform !== platform) continue
    const rawAdBrand = String(ad.brand || ad.brand_name || '').trim()
    const adBrand = adPlatform === 'Swiggy Instamart' ? normalizeInstamartBrand(rawAdBrand) : rawAdBrand
    if (targetBrandNorm) {
      const adBrandNorm = adBrand.toLowerCase()
      if (adPlatform === 'Swiggy Instamart' || adBrandNorm) {
        if (adBrandNorm !== targetBrandNorm) continue
      }
    }
    const weight = ad.granularity === 'day'
      ? ((!effectiveFrom || ad.date >= effectiveFrom) && (!effectiveTo || ad.date <= effectiveTo) ? 1 : 0)
      : monthOverlapWeight(ad.month, effectiveFrom, effectiveTo)
    if (weight <= 0) continue

    const adSalesChannel = String(
      ad.salesChannel || ad.channel_label || (
        adPlatform === 'Blinkit'
          ? (String(ad.account_type || '').toLowerCase() === 'seller' ? 'Blinkit Seller' : 'Blinkit Vendor')
          : adPlatform
      ),
    ).trim()
    const adType = ad.adType || ad.ad_type || 'ALL'

    const spend = (ad.spend || 0) * weight
    const attrSales = (ad.attributedSales ?? ad.ad_revenue ?? 0) * weight
    const imps = (ad.impressions || 0) * weight
    const clicks = (ad.clicks || 0) * weight
    const convs = (ad.conversions ?? ad.orders ?? 0) * weight
    adsSpendTotal += spend
    adsAttributedSales += attrSales
    adsImpressionsTotal += imps
    adsClicksTotal += clicks
    adsConversionsTotal += convs

    const pAd = adsByPlatform.get(adPlatform) || { spend: 0, attributedSales: 0, impressions: 0, clicks: 0, conversions: 0 }
    pAd.spend += spend
    pAd.attributedSales += attrSales
    pAd.impressions += imps
    pAd.clicks += clicks
    pAd.conversions += convs
    adsByPlatform.set(adPlatform, pAd)

    const chAd = adsByChannel.get(adSalesChannel) || { spend: 0, attributedSales: 0, impressions: 0, clicks: 0, conversions: 0 }
    chAd.spend += spend
    chAd.attributedSales += attrSales
    chAd.impressions += imps
    chAd.clicks += clicks
    chAd.conversions += convs
    adsByChannel.set(adSalesChannel, chAd)

    if (adBrand) {
      const bKey = `${adPlatform}|${adBrand}`
      const bAgg = adsByBrandMap.get(bKey) || {
        platform: adPlatform,
        brand: adBrand,
        spend: 0,
        attributedSales: 0,
        impressions: 0,
        clicks: 0,
        conversions: 0,
      }
      bAgg.spend += spend
      bAgg.attributedSales += attrSales
      bAgg.impressions += imps
      bAgg.clicks += clicks
      bAgg.conversions += convs
      adsByBrandMap.set(bKey, bAgg)
    }

    const tKey = `${adSalesChannel}|${adType}|${adBrand}`
    const tAgg = adsTypeMap.get(tKey) || {
      channel: adSalesChannel,
      platform: adPlatform,
      adType,
      brand: adBrand,
      spend: 0,
      attributedSales: 0,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      campaignCount: 0,
    }
    tAgg.spend += spend
    tAgg.attributedSales += attrSales
    tAgg.impressions += imps
    tAgg.clicks += clicks
    tAgg.conversions += convs
    tAgg.campaignCount++
    adsTypeMap.set(tKey, tAgg)
  }

  // Ensure ads-only channels still appear in channel economics if sales rows are missing for that window
  for (const [channel, chAd] of adsByChannel.entries()) {
    if (!channelMap.has(channel) && chAd.spend > 0) {
      channelMap.set(channel, {
        channel,
        platform: String(channel || '').startsWith('Blinkit') ? 'Blinkit' : channel,
        productScope: channel === 'Blinkit Seller' ? 'N.t.h Products' : channel === 'Blinkit Vendor' ? 'Gem & Other Products' : 'All Products',
        grossSales: 0,
        netRevenue: 0,
        offerTotal: 0,
        invoiceCostTotal: 0,
        hasInvoiceCost: false,
        purchaseCostTotal: 0,
        hasPurchaseCost: false,
        purchaseCostUnits: 0,
        gemCostTotal: 0,
        hasGemCost: false,
        gemCostUnits: 0,
        unitsSold: 0,
        orders: 0,
        tonnageKg: 0,
        boxes: 0,
      })
    }
  }

  // Average MRP per platform/channel from skuMap + parity/PO specs for MRP Fixation
  const channelMrpTotals = new Map()
  const platformMrpTotals = new Map()
  for (const row of skuMap.values()) {
    const sig = row.signature || buildCanonicalProductSignature(row.productName).signature
    const spec = poLookup.specsBySig.get(sig)
    const mrp = row.poMrp || mrpBySig.get(sig) || spec?.mrp || null
    if (!(mrp > 0) || !(row.unitsSold > 0)) continue
    const chKey = row.salesChannel || classifySalesChannel(row.platform, row.productName)
    const chM = channelMrpTotals.get(chKey) || { mrpVal: 0, units: 0 }
    chM.mrpVal += mrp * row.unitsSold
    chM.units += row.unitsSold
    channelMrpTotals.set(chKey, chM)

    const pM = platformMrpTotals.get(row.platform) || { mrpVal: 0, units: 0 }
    pM.mrpVal += mrp * row.unitsSold
    pM.units += row.unitsSold
    platformMrpTotals.set(row.platform, pM)
  }

  const channelEconomics = [...channelMap.values()].map(ch => {
    const ad = adsByChannel.get(ch.channel) || { spend: 0, attributedSales: 0, impressions: 0, clicks: 0 }
    const adsSpend = ad.spend
    const netVsInvoice = ch.hasInvoiceCost ? ch.netRevenue - ch.invoiceCostTotal : null
    const netVsInvoicePct = ch.hasInvoiceCost && ch.invoiceCostTotal > 0 ? (netVsInvoice / ch.invoiceCostTotal) * 100 : null
    const netProfitAfterAds = ch.hasInvoiceCost ? (ch.netRevenue - ch.invoiceCostTotal - adsSpend) : (adsSpend > 0 ? ch.netRevenue - adsSpend : null)
    const totalOutflow = (ch.hasInvoiceCost ? ch.invoiceCostTotal : 0) + adsSpend
    const netProfitAfterAdsPct = netProfitAfterAds != null && totalOutflow > 0 ? (netProfitAfterAds / totalOutflow) * 100 : null

    const netVsProd = ch.hasPurchaseCost ? ch.netRevenue - ch.purchaseCostTotal : null
    const prodOutflow = (ch.hasPurchaseCost ? ch.purchaseCostTotal : 0) + adsSpend
    const netProfitVsProdAfterAds = ch.hasPurchaseCost ? (ch.netRevenue - ch.purchaseCostTotal - adsSpend) : null
    const netProfitVsProdAfterAdsPct = netProfitVsProdAfterAds != null && prodOutflow > 0 ? (netProfitVsProdAfterAds / prodOutflow) * 100 : null

    const netVsGem = ch.hasGemCost ? ch.netRevenue - ch.gemCostTotal : null
    const gemOutflow = (ch.hasGemCost ? ch.gemCostTotal : 0) + adsSpend
    const netProfitVsGemAfterAds = ch.hasGemCost ? (ch.netRevenue - ch.gemCostTotal - adsSpend) : null
    const netProfitVsGemAfterAdsPct = netProfitVsGemAfterAds != null && gemOutflow > 0 ? (netProfitVsGemAfterAds / gemOutflow) * 100 : null

    const mrpStat = channelMrpTotals.get(ch.channel)
    const avgMrp = mrpStat?.units > 0 ? mrpStat.mrpVal / mrpStat.units : null
    const diag = diagnoseLossAndFix({
      unitsSold: ch.unitsSold,
      grossSales: ch.grossSales,
      netRevenue: ch.netRevenue,
      invoiceCostTotal: ch.hasInvoiceCost ? ch.invoiceCostTotal : null,
      adsCostTotal: adsSpend,
      offerTotal: ch.offerTotal,
      poMrp: avgMrp,
    })
    return {
      ...ch,
      adsSpend,
      attributedSales: ad.attributedSales,
      adsRoas: adsSpend > 0 ? (ad.attributedSales > 0 ? ad.attributedSales / adsSpend : ch.netRevenue / adsSpend) : null,
      adsPctOfNet: ch.netRevenue > 0 ? (adsSpend / ch.netRevenue) * 100 : null,
      adsPerUnit: ch.unitsSold > 0 ? adsSpend / ch.unitsSold : null,
      currentInvCostPerUnit: ch.hasInvoiceCost && ch.unitsSold > 0 ? ch.invoiceCostTotal / ch.unitsSold : null,
      purchaseCostTotal: ch.hasPurchaseCost ? ch.purchaseCostTotal : null,
      currentProdCostPerUnit: ch.hasPurchaseCost && ch.purchaseCostUnits > 0 ? ch.purchaseCostTotal / ch.purchaseCostUnits : null,
      gemCostTotal: ch.hasGemCost ? ch.gemCostTotal : null,
      currentGemCostPerUnit: ch.hasGemCost && ch.gemCostUnits > 0 ? ch.gemCostTotal / ch.gemCostUnits : null,
      netVsProd,
      netProfitVsProdAfterAds,
      netProfitVsProdAfterAdsPct,
      netVsGem,
      netProfitVsGemAfterAds,
      netProfitVsGemAfterAdsPct,
      avgGmvPerUnit: ch.unitsSold > 0 ? ch.grossSales / ch.unitsSold : null,
      avgNetPerUnit: ch.unitsSold > 0 ? ch.netRevenue / ch.unitsSold : null,
      avgMrp,
      netVsInvoice,
      netVsInvoicePct,
      netProfitAfterAds,
      netProfitAfterAdsPct,
      suggestedMaxInvoiceCost: diag.suggestedMaxInvoiceCost,
      costReductionNeeded: diag.costReductionNeeded,
      suggestedSellingPrice: diag.suggestedSellingPrice,
      suggestedMrpFixation: diag.suggestedMrpFixation,
      mrpIncreaseNeeded: diag.mrpIncreaseNeeded,
      isLossAfterAds: diag.isLossAfterAds,
    }
  }).sort((a, b) => b.netRevenue - a.netRevenue || b.adsSpend - a.adsSpend)

  const adsBreakdown = [...adsTypeMap.values()].map(row => ({
    ...row,
    roas: row.spend > 0 ? row.attributedSales / row.spend : null,
    ctr: row.impressions > 0 ? (row.clicks / row.impressions) * 100 : null,
    cvr: row.impressions > 0 ? (row.conversions / row.impressions) * 100 : null,
    clickCvr: row.clicks > 0 ? (row.conversions / row.clicks) * 100 : null,
  })).sort((a, b) => b.spend - a.spend)

  const adsByBrand = [...adsByBrandMap.values()].map(row => ({
    ...row,
    roas: row.spend > 0 ? row.attributedSales / row.spend : null,
    ctr: row.impressions > 0 ? (row.clicks / row.impressions) * 100 : null,
    cvr: row.impressions > 0 ? (row.conversions / row.impressions) * 100 : null,
  })).sort((a, b) => b.spend - a.spend)

  // Allocate each channel's ads spend proportionally to its SKUs so SKU-level P&L and fixes account for Ads
  const channelRevenueWeights = new Map()
  for (const row of skuMap.values()) {
    const chKey = row.salesChannel || classifySalesChannel(row.platform, row.productName)
    const w = row.netRevenue > 0 ? row.netRevenue : (row.grossSales > 0 ? row.grossSales : row.unitsSold)
    channelRevenueWeights.set(chKey, (channelRevenueWeights.get(chKey) || 0) + w)
  }

  const platformComparison = [...platformMap.values()].map(p => {
    const ad = adsByPlatform.get(p.platform) || { spend: 0, attributedSales: 0 }
    const adsSpend = ad.spend
    const netVsInvoice = p.hasInvoiceCost ? p.netRevenue - p.invoiceCostTotal : null
    const netVsInvoicePct = p.hasInvoiceCost && p.invoiceCostTotal > 0 ? (netVsInvoice / p.invoiceCostTotal) * 100 : null
    const netProfitAfterAds = p.hasInvoiceCost ? (p.netRevenue - p.invoiceCostTotal - adsSpend) : null
    const netProfitAfterAdsPct = p.hasInvoiceCost && (p.invoiceCostTotal + adsSpend) > 0
      ? (netProfitAfterAds / (p.invoiceCostTotal + adsSpend)) * 100
      : null
    const hasProd = p.hasPurchaseCost || (p.gemCostTotal != null && p.gemCostTotal > 0)
    const prodCostTotal = p.hasPurchaseCost ? p.purchaseCostTotal : (p.gemCostTotal || 0)
    const netVsProduction = hasProd ? p.netRevenue - prodCostTotal : null
    const netVsProductionPct = hasProd && prodCostTotal > 0 ? (netVsProduction / prodCostTotal) * 100 : null
    const netVsProdAfterAds = hasProd ? (p.netRevenue - prodCostTotal - adsSpend) : null
    const netVsProdAfterAdsPct = hasProd && (prodCostTotal + adsSpend) > 0
      ? (netVsProdAfterAds / (prodCostTotal + adsSpend)) * 100
      : null
    const pMrpStat = platformMrpTotals.get(p.platform)
    const avgMrp = pMrpStat?.units > 0 ? pMrpStat.mrpVal / pMrpStat.units : null
    const diag = diagnoseLossAndFix({
      unitsSold: p.unitsSold,
      grossSales: p.grossSales,
      netRevenue: p.netRevenue,
      invoiceCostTotal: p.hasInvoiceCost ? p.invoiceCostTotal : null,
      adsCostTotal: adsSpend,
      poMrp: avgMrp,
    })
    const curM = momentumCurByPlat.get(p.platform) ?? 0
    const prevM = momentumPrevByPlat.get(p.platform) ?? 0
    const growthPct = momentumPrevRows.length > 0 && prevM > 0 ? pctDelta(curM, prevM) : null
    return {
      ...p,
      cityCount: p.cities.size,
      aov: p.orders > 0 ? p.grossSales / p.orders : null,
      adsSpend,
      adsRoas: adsSpend > 0 ? (ad.attributedSales > 0 ? ad.attributedSales / adsSpend : p.netRevenue / adsSpend) : null,
      netVsInvoice,
      netVsInvoicePct,
      netProfitAfterAds,
      netProfitAfterAdsPct,
      purchaseCostTotal: hasProd ? prodCostTotal : null,
      gemCostTotal: p.gemCostTotal ?? (hasProd ? prodCostTotal : null),
      invCostPerSoldUnit: p.invoiceCostUnits > 0 ? p.invoiceCostTotal / p.invoiceCostUnits : null,
      prodCostPerSoldUnit: p.purchaseCostUnits > 0 ? p.purchaseCostTotal / p.purchaseCostUnits : null,
      netVsProduction,
      netVsProductionPct,
      netVsProdAfterAds,
      netVsProdAfterAdsPct,
      currentInvCostPerUnit: p.hasInvoiceCost && p.unitsSold > 0 ? p.invoiceCostTotal / p.unitsSold : null,
      suggestedMaxInvoiceCost: diag.suggestedMaxInvoiceCost,
      avgMrp,
      suggestedSellingPrice: diag.suggestedSellingPrice,
      suggestedMrpFixation: diag.suggestedMrpFixation,
      growthPct,
    }
  }).sort((a, b) => b.netRevenue - a.netRevenue)

  const geoByCityRaw = [...cityMap.values()].map(c => {
    const stockout = c.totalNodes > 0 ? (c.oosNodes / c.totalNodes) * 100 : null
    const netVsInvoice = c.hasInvoiceCost ? c.netRevenue - c.invoiceCostTotal : null
    const curM = momentumCurByCity.get(c.city) ?? 0
    const prevM = momentumPrevByCity.get(c.city) ?? 0
    const cityGrowthPct = momentumPrevRows.length > 0 && prevM > 0 ? pctDelta(curM, prevM) : null
    return {
      ...c,
      clusterCount: c.clusters.size,
      platforms: [...c.platforms],
      stockoutRate: stockout,
      netVsInvoice,
      netVsInvoicePct: c.hasInvoiceCost && c.invoiceCostTotal > 0 ? (netVsInvoice / c.invoiceCostTotal) * 100 : null,
      prevNetRevenue: prevM || null,
      cityGrowthPct,
    }
  }).sort((a, b) => b.netRevenue - a.netRevenue)

  const medianCityRev = geoByCityRaw.length
    ? geoByCityRaw[Math.floor(geoByCityRaw.length / 2)].netRevenue
    : 0

  const geoByCity = geoByCityRaw.map(c => {
    let focusStatus = 'Watch'
    let focusReason = 'Steady baseline'
    if (c.cityGrowthPct != null && c.cityGrowthPct <= -15 && (c.prevNetRevenue || 0) >= 3000) {
      focusStatus = 'Focus: Sales Drop'
      focusReason = `Revenue dropped ${Math.abs(c.cityGrowthPct).toFixed(1)}% (${momentumLabel})`
    } else if (c.stockoutRate != null && c.stockoutRate >= 25) {
      focusStatus = 'Focus: Stockouts'
      focusReason = `${c.stockoutRate.toFixed(1)}% of nodes stocked out`
    } else if (c.netVsInvoice != null && c.netVsInvoice < 0) {
      focusStatus = 'Focus: Margin Loss'
      focusReason = `Net below invoice cost by ₹${Math.round(Math.abs(c.netVsInvoice)).toLocaleString('en-IN')}`
    } else if (c.netRevenue >= medianCityRev && (c.cityGrowthPct == null || c.cityGrowthPct > -10)) {
      focusStatus = 'Performing'
      focusReason = c.cityGrowthPct != null && c.cityGrowthPct > 0
        ? `Growing +${c.cityGrowthPct.toFixed(1)}% with healthy stock`
        : 'High revenue contributor'
    }
    return { ...c, focusStatus, focusReason }
  })

  const geoByCluster = [...clusterMap.values()].sort((a, b) => b.netRevenue - a.netRevenue)

  const skuActionGrid = [...skuMap.values()].map(row => {
    const inv = invBySkuKey.get(row.key)
    const sig = row.signature || buildCanonicalProductSignature(row.productName).signature
    const spec = poLookup.specsBySig.get(sig)
    const poEntry = poLookup.openPosByPlatSig.get(`${row.platform}|${sig}`)
    const effectivePoMrp = row.poMrp || mrpBySig.get(sig) || spec?.mrp || null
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

    const chKey = row.salesChannel || classifySalesChannel(row.platform, row.productName)
    const chAd = adsByChannel.get(chKey)
    const chWeightTotal = channelRevenueWeights.get(chKey) || 0
    const skuWeight = row.netRevenue > 0 ? row.netRevenue : (row.grossSales > 0 ? row.grossSales : row.unitsSold)
    const skuAdsSpend = chAd?.spend > 0 && chWeightTotal > 0 ? (chAd.spend * (skuWeight / chWeightTotal)) : 0

    const hasInvoiceCost = row.invoiceCostUnits > 0
    const diagnosis = diagnoseLossAndFix({
      unitsSold: row.unitsSold,
      grossSales: row.grossSales,
      netRevenue: row.netRevenue,
      invoiceCostTotal: hasInvoiceCost ? row.invoiceCostTotal : null,
      adsCostTotal: skuAdsSpend,
      offerTotal: row.offerTotal,
      poMrp: effectivePoMrp,
    })

    const combinedOpenPoQty = (inv?.openPoQty || poEntry?.openPoQty)
      ? Math.max(inv?.openPoQty ?? 0, poEntry?.openPoQty ?? 0)
      : (inv ? inv.openPoQty : null)

    return {
      ...row,
      salesChannel: chKey,
      poMrp: effectivePoMrp,
      asp: row.unitsSold > 0 ? row.netRevenue / row.unitsSold : null,
      gmvPerUnit: row.unitsSold > 0 ? row.grossSales / row.unitsSold : null,
      netPerUnit: row.unitsSold > 0 ? row.netRevenue / row.unitsSold : null,
      invCostPerUnit: hasInvoiceCost && row.unitsSold > 0 ? row.invoiceCostTotal / row.unitsSold : null,
      purchCostPerUnit: row.purchaseCostUnits > 0 && row.unitsSold > 0 ? row.purchaseCostTotal / row.unitsSold : null,
      gemCostPerUnit: row.gemCostUnits > 0 && row.unitsSold > 0 ? row.gemCostTotal / row.unitsSold : null,
      invoiceCostTotal: hasInvoiceCost ? row.invoiceCostTotal : null,
      purchaseCostTotal: row.purchaseCostUnits > 0 ? row.purchaseCostTotal : null,
      gemCostTotal: row.gemCostUnits > 0 ? row.gemCostTotal : null,
      adsSpend: skuAdsSpend,
      adsPerUnit: row.unitsSold > 0 ? skuAdsSpend / row.unitsSold : null,
      netVsPurchase: row.purchaseCostUnits > 0 ? row.netRevenue - row.purchaseCostTotal : null,
      netVsPurchaseAfterAds: row.purchaseCostUnits > 0 ? row.netRevenue - row.purchaseCostTotal - skuAdsSpend : null,
      netVsGem: row.gemCostUnits > 0 ? row.netRevenue - row.gemCostTotal : null,
      netVsGemAfterAds: row.gemCostUnits > 0 ? row.netRevenue - row.gemCostTotal - skuAdsSpend : null,
      ...diagnosis,
      dailyRunRate,
      currentStock,
      openPoQty: combinedOpenPoQty,
      incomingPoQty: poEntry?.incomingPoQty ?? 0,
      noStockBacklogQty: poEntry?.noStockBacklogQty ?? 0,
      nextAppointmentDate: poEntry?.nextAppointmentDate ?? null,
      openPoRecords: poEntry?.poRecords ?? [],
      doi: effectiveDoi,
      oosNodes: inv ? inv.oosNodes : 0,
      totalNodes: inv ? inv.nodes : 0,
      stockStatus,
    }
  }).sort((a, b) => b.unitsSold - a.unitsSold || b.netRevenue - a.netRevenue)

  const lossSkus = skuActionGrid.filter(s => s.isLoss).sort((a, b) => (a.netVsInvoiceAfterAds ?? a.netVsInvoice) - (b.netVsInvoiceAfterAds ?? b.netVsInvoice))
  const totalLossAmount = lossSkus.reduce((s, r) => s + Math.abs(r.netVsInvoiceAfterAds ?? r.netVsInvoice), 0)
  const netVsInvoice = invoiceCostUnits > 0 ? currentSummary.netRevenue - totalInvoiceCost : null
  const netVsInvoicePct = totalInvoiceCost > 0 ? (netVsInvoice / totalInvoiceCost) * 100 : null
  const netVsInvoiceAfterAds = invoiceCostUnits > 0 ? currentSummary.netRevenue - totalInvoiceCost - adsSpendTotal : null
  const netVsInvoiceAfterAdsPct = invoiceCostUnits > 0 && (totalInvoiceCost + adsSpendTotal) > 0
    ? (netVsInvoiceAfterAds / (totalInvoiceCost + adsSpendTotal)) * 100
    : null
  const netVsProdAfterAds = purchaseCostUnits > 0 ? currentSummary.netRevenue - totalPurchaseCost - adsSpendTotal : null
  const netVsProdAfterAdsPct = purchaseCostUnits > 0 && (totalPurchaseCost + adsSpendTotal) > 0
    ? (netVsProdAfterAds / (totalPurchaseCost + adsSpendTotal)) * 100
    : null
  const netVsGemAfterAds = gemCostUnits > 0 ? currentSummary.netRevenue - totalGemCost - adsSpendTotal : null
  const netVsGemAfterAdsPct = gemCostUnits > 0 && (totalGemCost + adsSpendTotal) > 0
    ? (netVsGemAfterAds / (totalGemCost + adsSpendTotal)) * 100
    : null

  const alerts = []
  for (const p of platformComparison) {
    if (p.growthPct != null && p.growthPct <= -10) {
      alerts.push({
        id: `drop-plat-${p.platform}`,
        severity: p.growthPct <= -20 ? 'danger' : 'warn',
        type: 'Platform Drop',
        title: `${p.platform} down ${Math.abs(p.growthPct).toFixed(1)}% (${momentumLabel})`,
        detail: `Current net ${Math.round(p.netRevenue).toLocaleString('en-IN')} · Stockout rate ${p.stockoutRate != null ? p.stockoutRate.toFixed(1) + '%' : '—'}`,
      })
    }
  }
  const droppingCities = geoByCity
    .filter(c => c.cityGrowthPct != null && c.cityGrowthPct <= -15 && (c.prevNetRevenue || 0) >= 3000)
    .slice(0, 3)
  for (const c of droppingCities) {
    alerts.push({
      id: `drop-city-${c.city}`,
      severity: c.cityGrowthPct <= -25 ? 'danger' : 'warn',
      type: 'City Drop',
      title: `${c.city} sales dropped ${Math.abs(c.cityGrowthPct).toFixed(1)}%`,
      detail: `Focus needed · Stockout ${c.stockoutRate != null ? c.stockoutRate.toFixed(1) + '%' : '—'} · ${c.platforms.join(', ')}`,
    })
  }
  if (lossSkus.length > 0) {
    const worst = lossSkus[0]
    alerts.push({
      id: 'margin-loss',
      severity: 'danger',
      type: 'Invoice Cost Loss',
      title: `${lossSkus.length} SKU-channel${lossSkus.length > 1 ? 's' : ''} losing ₹${Math.round(totalLossAmount).toLocaleString('en-IN')} vs Sheet Invoice Cost`,
      detail: `Worst: ${worst.canonicalName} (${worst.platform}) — ${worst.lossRootCause}`,
    })
  }
  const oosTopSkus = skuActionGrid.filter(s => s.stockStatus === 'Out of Stock' || s.stockStatus === 'Critical (<7d)')
  if (oosTopSkus.length > 0) {
    alerts.push({
      id: 'stockout-risk',
      severity: 'warn',
      type: 'Stock Risk',
      title: `${oosTopSkus.length} SKU-channel${oosTopSkus.length > 1 ? 's' : ''} Out of Stock or <7d DOI`,
      detail: `Top impacted: ${oosTopSkus.slice(0, 2).map(s => `${s.canonicalName} (${s.platform})`).join(', ')}`,
    })
  }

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
    invoiceCostTotal: invoiceCostUnits > 0 ? totalInvoiceCost : null,
    invoiceCostUnits,
    invCostPerSoldUnit: invoiceCostUnits > 0 ? totalInvoiceCost / invoiceCostUnits : null,
    purchaseCostTotal: purchaseCostUnits > 0 ? totalPurchaseCost : null,
    purchaseCostUnits,
    prodCostPerSoldUnit: purchaseCostUnits > 0 ? totalPurchaseCost / purchaseCostUnits : null,
    gemCostTotal: gemCostUnits > 0 ? totalGemCost : null,
    gemCostUnits,
    gemCostPerSoldUnit: gemCostUnits > 0 ? totalGemCost / gemCostUnits : null,
    adsSpendTotal,
    adsAttributedSales,
    adsImpressionsTotal,
    adsClicksTotal,
    adsConversionsTotal,
    adsCtr: adsImpressionsTotal > 0 ? (adsClicksTotal / adsImpressionsTotal) * 100 : null,
    adsCvr: adsImpressionsTotal > 0 ? (adsConversionsTotal / adsImpressionsTotal) * 100 : null,
    adsRoas: adsSpendTotal > 0 ? (adsAttributedSales > 0 ? adsAttributedSales / adsSpendTotal : currentSummary.netRevenue / adsSpendTotal) : null,
    adsPctOfNet: currentSummary.netRevenue > 0 ? (adsSpendTotal / currentSummary.netRevenue) * 100 : null,
    blinkitSellerAds: adsByChannel.get('Blinkit Seller')?.spend || 0,
    blinkitVendorAds: adsByChannel.get('Blinkit Vendor')?.spend || 0,
    netVsInvoice,
    netVsInvoicePct,
    netVsInvoiceAfterAds,
    netVsInvoiceAfterAdsPct,
    netVsPurchase: purchaseCostUnits > 0 ? currentSummary.netRevenue - totalPurchaseCost : null,
    netVsProductionPct: totalPurchaseCost > 0 ? ((currentSummary.netRevenue - totalPurchaseCost) / totalPurchaseCost) * 100 : null,
    netVsProdAfterAds,
    netVsProdAfterAdsPct,
    netVsGem: gemCostUnits > 0 ? currentSummary.netRevenue - totalGemCost : null,
    netVsGemAfterAds,
    netVsGemAfterAdsPct,
    gmvVsInvoice: invoiceCostUnits > 0 ? currentSummary.grossSales - totalInvoiceCost : null,
    totalTonnageKg,
    totalBoxes,
    lossSkuCount: lossSkus.length,
    totalLossAmount,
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

  const competitorProfileByCity = buildCityCompetitorProfile(competitors, parity)
  const cityGrowthTable = geoByCity.map(c => {
    const compProfile = competitorProfileByCity.get(c.city) || null
    const diag = diagnoseCityGrowthAndFix(c, compProfile, momentumLabel)
    const displayStatus = diag.isLossCity && c.focusStatus !== 'Focus: Sales Drop'
      ? 'Loss Making'
      : c.focusStatus
    return {
      ...c,
      ...diag,
      displayStatus,
    }
  })

  const lossCities = cityGrowthTable.filter(c => c.isLossCity)
  if (lossCities.length > 0) {
    const worstCity = [...lossCities].sort((a, b) => a.netVsInvoice - b.netVsInvoice)[0]
    alerts.push({
      id: 'loss-cities',
      severity: 'danger',
      type: 'Loss-Making Cities',
      title: `${lossCities.length} cit${lossCities.length > 1 ? 'ies' : 'y'} below Sheet Invoice Cost`,
      detail: `Worst: ${worstCity.city} (${Math.round(worstCity.netVsInvoice).toLocaleString('en-IN')}) — ${worstCity.cityRootCause}`,
    })
  }

  const lastTwoDays = buildLastTwoDaysComparison({
    baseSales,
    effectiveTo,
    oosByPlatform,
    skuActionGrid,
    channelEconomics,
  })

  return {
    effectiveFrom,
    effectiveTo,
    activeDays,
    momentumLabel,
    kpis,
    alerts,
    platformComparison,
    channelEconomics,
    lastTwoDays,
    adsBreakdown,
    adsByBrand,
    dailyTrend,
    trendSeries,
    isTrailingTrend,
    trendWeekendLiftPct,
    weekendAvgNet,
    weekdayAvgNet,
    weekendLiftPct,
    geoByCity,
    geoByCluster,
    cityGrowthTable,
    lossCities,
    skuActionGrid,
    lossSkus,
    filteredSales,
    filteredInventory,
  }
}
