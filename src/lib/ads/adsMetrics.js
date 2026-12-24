import adsConfig from '../../../config/adsConfig.json' with { type: 'json' }
import { resolveYesterdayIso } from '../rulebook.js'
import { normalizeInstamartBrand } from '../v2/salesPrimitives.js'

export function resolveAdsConfig(customConfig = {}) {
  const merged = {
    ...adsConfig,
    ...customConfig,
    alerts: { ...adsConfig.alerts, ...customConfig.alerts },
  }
  const margin = Number(merged.grossMarginPct)
  const breakEvenRoas = merged.breakEvenRoasOverride > 0
    ? Number(merged.breakEvenRoasOverride)
    : (margin > 0 ? 100 / margin : 4)
  return {
    ...merged,
    targetRoas: Number(merged.targetRoas) || 5,
    breakEvenRoas,
    zeroOrderSpendThreshold: Number(merged.zeroOrderSpendThreshold) || 500,
    minClicksThreshold: Number(merged.minClicksThreshold) || 30,
    minImpressionsThreshold: Number(merged.minImpressionsThreshold) || 500,
  }
}

export function createEmptyAgg() {
  return {
    rowCount: 0,
    spend: 0,
    impressions: 0,
    imprSpend: 0,
    hasImpressions: false,
    clicks: 0,
    clickSpend: 0,
    clickImpressions: 0,
    clicksWithImpr: 0,
    hasClicks: false,
    addToCarts: 0,
    directAtc: 0,
    indirectAtc: 0,
    atcImpressions: 0,
    hasAtc: false,
    orders: 0,
    orderSpend: 0,
    orderClicks: 0,
    hasOrders: false,
    units: 0,
    directUnits: 0,
    indirectUnits: 0,
    unitSpend: 0,
    unitImpressions: 0,
    hasUnits: false,
    adRevenue: 0,
    revSpend: 0,
    directSales: 0,
    indirectSales: 0,
    hasDirectSplit: false,
    hasRevenue: false,
    newToBrand: 0,
    hasNewToBrand: false,
    budgetPeriodPool: 0,
    budgetSpendPool: 0,
    hasBudget: false,
    sheetCtrClicks: 0,
    sheetCtrDenom: 0,
  }
}

function daysInPeriod(row) {
  if (row.granularity === 'day') return 1
  if (!row.month) return 30
  const [y, m] = row.month.split('-').map(Number)
  if (!y || !m) return 30
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function addRowToAgg(agg, r) {
  agg.rowCount += 1
  const sp = r.spend ?? 0
  agg.spend += sp

  if (r.impressions != null) {
    agg.hasImpressions = true
    agg.impressions += r.impressions
    agg.imprSpend += sp
  }
  if (r.clicks != null) {
    agg.hasClicks = true
    agg.clicks += r.clicks
    agg.clickSpend += sp
    if (r.impressions != null && r.impressions > 0) {
      agg.clicksWithImpr += r.clicks
      agg.clickImpressions += r.impressions
    } else if (r.clicks > 0 && r.sheet_ctr != null && r.sheet_ctr > 0) {
      const ratio = r.sheet_ctr <= 0.15 ? r.sheet_ctr : r.sheet_ctr / 100
      if (ratio > 0) {
        agg.sheetCtrClicks += r.clicks
        agg.sheetCtrDenom += r.clicks / ratio
      }
    }
  }
  if (r.add_to_carts != null) {
    agg.hasAtc = true
    agg.addToCarts += r.add_to_carts
    agg.directAtc += r.direct_atc ?? 0
    agg.indirectAtc += r.indirect_atc ?? 0
    if (r.impressions != null) agg.atcImpressions += r.impressions
  }
  if (r.orders != null) {
    agg.hasOrders = true
    agg.orders += r.orders
    agg.orderSpend += sp
    if (r.clicks != null) agg.orderClicks += r.clicks
  }
  if (r.units != null) {
    agg.hasUnits = true
    agg.units += r.units
    agg.directUnits += r.direct_units ?? 0
    agg.indirectUnits += r.indirect_units ?? 0
    agg.unitSpend += sp
    if (r.impressions != null) agg.unitImpressions += r.impressions
  }
  if (r.ad_revenue != null) {
    agg.hasRevenue = true
    agg.adRevenue += r.ad_revenue
    agg.revSpend += sp
    if (r.direct_sales != null || r.indirect_sales != null) {
      agg.hasDirectSplit = true
      agg.directSales += r.direct_sales ?? 0
      agg.indirectSales += r.indirect_sales ?? 0
    }
  }
  if (r.new_to_brand != null) {
    agg.hasNewToBrand = true
    agg.newToBrand += r.new_to_brand
  }
  if (r.budget_daily != null && r.budget_daily > 0) {
    agg.hasBudget = true
    agg.budgetPeriodPool += r.budget_daily * daysInPeriod(r)
    agg.budgetSpendPool += sp
  }
  return agg
}

/**
 * Derives clean performance metrics from raw accumulated numerators & denominators.
 * Never invents missing metrics: returns null when denominator or source field is absent.
 */
export function computeMetricsFromTotals(agg, totalSpendScope = null) {
  const spend = agg.spend
  const impressions = agg.hasImpressions ? agg.impressions : null
  const clicks = agg.hasClicks ? agg.clicks : null
  const addToCarts = agg.hasAtc ? agg.addToCarts : null
  const orders = agg.hasOrders ? agg.orders : null
  const units = agg.hasUnits ? agg.units : null
  const adRevenue = agg.hasRevenue ? agg.adRevenue : null

  const cpm = (agg.hasImpressions && agg.impressions > 0) ? (agg.imprSpend / agg.impressions) * 1000 : null
  const hasImprCtr = agg.hasClicks && agg.clickImpressions > 0
  const ctr = hasImprCtr
    ? (agg.clicksWithImpr / agg.clickImpressions) * 100
    : (agg.sheetCtrDenom > 0 ? (agg.sheetCtrClicks / agg.sheetCtrDenom) * 100 : null)
  const ctrFromSheet = !hasImprCtr && agg.sheetCtrDenom > 0
  const cpc = (agg.hasClicks && agg.clicks > 0) ? agg.clickSpend / agg.clicks : null
  const revPerClick = (agg.hasRevenue && agg.hasClicks && agg.clicks > 0) ? agg.adRevenue / agg.clicks : null
  const atcRate = (agg.hasAtc && agg.atcImpressions > 0) ? (agg.addToCarts / agg.atcImpressions) * 100 : null

  const cvr = (agg.hasOrders && agg.orderClicks > 0) ? (agg.orders / agg.orderClicks) * 100 : null
  const cpa = (agg.hasOrders && agg.orders > 0) ? agg.orderSpend / agg.orders : null
  const costPerUnit = (agg.hasUnits && agg.units > 0) ? agg.unitSpend / agg.units : null
  const unitPerImprPct = (agg.hasUnits && agg.unitImpressions > 0) ? (agg.units / agg.unitImpressions) * 100 : null

  const roas = (agg.hasRevenue && agg.revSpend > 0) ? agg.adRevenue / agg.revSpend : null
  const blendedRoas = (agg.hasRevenue && spend > 0) ? agg.adRevenue / spend : null
  const acos = (agg.hasRevenue && agg.adRevenue > 0) ? (agg.revSpend / agg.adRevenue) * 100 : null

  let aov = null
  let aovBasis = null
  if (agg.hasRevenue && agg.hasOrders && agg.orders > 0) {
    aov = agg.adRevenue / agg.orders
    aovBasis = 'order'
  } else if (agg.hasRevenue && agg.hasUnits && agg.units > 0) {
    aov = agg.adRevenue / agg.units
    aovBasis = 'unit'
  }

  const conversionsCount = (orders ?? 0) + (units ?? 0)
  const directSales = agg.hasDirectSplit ? agg.directSales : null
  const indirectSales = agg.hasDirectSplit ? agg.indirectSales : null
  const directSharePct = (agg.hasDirectSplit && agg.adRevenue > 0) ? (agg.directSales / agg.adRevenue) * 100 : null
  const newToBrand = agg.hasNewToBrand ? agg.newToBrand : null
  const budgetEst = agg.hasBudget ? agg.budgetPeriodPool : null
  const pacingPct = (agg.hasBudget && agg.budgetPeriodPool > 0) ? (agg.budgetSpendPool / agg.budgetPeriodPool) * 100 : null
  const spendSharePct = (totalSpendScope != null && totalSpendScope > 0) ? (spend / totalSpendScope) * 100 : null

  return {
    rowCount: agg.rowCount,
    spend,
    spendSharePct,
    attributedSpend: agg.revSpend,
    impressions,
    cpm,
    clicks,
    ctr,
    ctrFromSheet,
    cpc,
    revPerClick,
    addToCarts,
    atcRate,
    orders,
    cvr,
    cpa,
    units,
    costPerUnit,
    unitPerImprPct,
    conversionsCount,
    adRevenue,
    roas,
    blendedRoas,
    acos,
    aov,
    aovBasis,
    directSales,
    indirectSales,
    directSharePct,
    newToBrand,
    budgetEst,
    pacingPct,
    hasOrders: agg.hasOrders,
    hasUnits: agg.hasUnits,
    hasClicks: agg.hasClicks,
    hasAtc: agg.hasAtc,
    hasRevenue: agg.hasRevenue,
    hasImpressions: agg.hasImpressions,
    hasBudget: agg.hasBudget,
  }
}

export function filterAdsRows(rows = [], filters = {}) {
  const {
    accountType = 'Seller',
    platform = 'All',
    adType = 'All',
    campaign = 'All',
    brand = 'All',
    search = '',
    dateFrom = '',
    dateTo = '',
  } = filters || {}
  const q = String(search || '').trim().toLowerCase()
  const monthFrom = dateFrom ? dateFrom.slice(0, 7) : ''
  const monthTo = dateTo ? dateTo.slice(0, 7) : ''

  return (rows || []).filter((r) => {
    if (accountType && accountType !== 'All' && r.account_type !== accountType) return false
    if (platform && platform !== 'All' && r.platform !== platform && r.channel_label !== platform) return false
    if (adType && adType !== 'All' && r.ad_type !== adType && r.ad_type_detail !== adType) return false
    if (campaign && campaign !== 'All' && r.campaign_name !== campaign && r.campaign_id !== campaign) return false
    if (brand && brand !== 'All') {
      const targetBrand = normalizeInstamartBrand(brand).toLowerCase()
      const rowBrand = normalizeInstamartBrand(r.brand_name || '').toLowerCase()
      if (rowBrand !== targetBrand) return false
    }
    if (dateFrom || dateTo) {
      if (r.date) {
        if (dateFrom && r.date < dateFrom) return false
        if (dateTo && r.date > dateTo) return false
      } else if (r.month) {
        if (monthFrom && r.month < monthFrom) return false
        if (monthTo && r.month > monthTo) return false
      }
    }
    if (q) {
      const hay = `${r.campaign_name} ${r.campaign_id} ${r.platform} ${r.ad_type_detail} ${r.keyword_search_term || ''} ${r.targeting_value || ''} ${r.ad_group || ''}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

function shiftIsoDate(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

function shiftIsoMonth(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Splits rows (filtered by non-date dimensions) into aligned Current vs Previous period windows
 * so KPI % changes and alerts are mathematically consistent across daily & monthly sheets.
 */
export function splitPeriodWindows(dimensionFilteredRows = [], dateFrom = '', dateTo = '') {
  const dailyDates = [...new Set(dimensionFilteredRows.map(r => r.date).filter(Boolean))].sort()
  const months = [...new Set(dimensionFilteredRows.map(r => r.month).filter(Boolean))].sort()

  let curStart = dateFrom
  let curEnd = dateTo
  if (!curStart && !curEnd) {
    if (dailyDates.length >= 2) {
      curEnd = dailyDates[dailyDates.length - 1]
      curStart = shiftIsoDate(curEnd, -29) // default 30-day window vs prior 30 days
    } else if (months.length >= 1) {
      curEnd = `${months[months.length - 1]}-31`
      curStart = `${months[months.length - 1]}-01`
    }
  } else if (curStart && !curEnd) {
    curEnd = dailyDates[dailyDates.length - 1] || `${months[months.length - 1] || curStart.slice(0, 7)}-31`
  } else if (!curStart && curEnd) {
    curStart = dailyDates[0] || `${months[0] || curEnd.slice(0, 7)}-01`
  }

  let prevStart = ''
  let prevEnd = ''
  if (curStart && curEnd) {
    const startMs = Date.parse(`${curStart.slice(0, 10)}T00:00:00Z`)
    const endMs = Date.parse(`${curEnd.slice(0, 10)}T00:00:00Z`)
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
      prevEnd = shiftIsoDate(curStart, -1)
      prevStart = shiftIsoDate(prevEnd, -(spanDays - 1))
    } else {
      const mStart = curStart.slice(0, 7)
      const mEnd = curEnd.slice(0, 7)
      prevStart = `${shiftIsoMonth(mStart, -1)}-01`
      prevEnd = `${shiftIsoMonth(mEnd, -1)}-31`
    }
  }

  const inRange = (r, from, to) => {
    if (!from && !to) return true
    if (r.date) return (!from || r.date >= from) && (!to || r.date <= to)
    if (r.month) {
      const mFrom = from ? from.slice(0, 7) : ''
      const mTo = to ? to.slice(0, 7) : ''
      return (!mFrom || r.month >= mFrom) && (!mTo || r.month <= mTo)
    }
    return false
  }

  const currentRows = (!dateFrom && !dateTo && !dailyDates.length && months.length <= 1)
    ? dimensionFilteredRows
    : dimensionFilteredRows.filter(r => inRange(r, curStart, curEnd))
  const previousRows = (prevStart && prevEnd)
    ? dimensionFilteredRows.filter(r => inRange(r, prevStart, prevEnd))
    : []

  return {
    currentRows,
    previousRows,
    window: { curStart, curEnd, prevStart, prevEnd },
  }
}

export function pctDelta(current, previous) {
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) {
    return null
  }
  return ((current - previous) / Math.abs(previous)) * 100
}

export function aggregateRows(rows = [], totalSpendScope = null) {
  const agg = createEmptyAgg()
  for (const r of rows || []) addRowToAgg(agg, r)
  return computeMetricsFromTotals(agg, totalSpendScope ?? agg.spend)
}

export function computeComparisonKPIs(allRows = [], filters = {}) {
  const baseRows = filterAdsRows(allRows, { ...filters, dateFrom: '', dateTo: '' })
  const activeRows = filterAdsRows(allRows, filters)

  const { currentRows: periodRows, previousRows, window } = splitPeriodWindows(
    baseRows,
    filters.dateFrom || '',
    filters.dateTo || '',
  )

  // Note: If user did NOT set a date filter, main KPIs summarize activeRows (full selected history)
  // OR period window? Let's provide BOTH: activeMetrics (matching selected filters) AND period-vs-previous comparison!
  const active = aggregateRows(activeRows)
  const cmpCurrent = aggregateRows(periodRows)
  const cmpPrev = aggregateRows(previousRows)

  const deltas = {
    spend: pctDelta(cmpCurrent.spend, cmpPrev.spend),
    adRevenue: pctDelta(cmpCurrent.adRevenue, cmpPrev.adRevenue),
    roas: pctDelta(cmpCurrent.roas, cmpPrev.roas),
    acos: pctDelta(cmpCurrent.acos, cmpPrev.acos),
    orders: pctDelta(cmpCurrent.orders ?? cmpCurrent.units, cmpPrev.orders ?? cmpPrev.units),
    clicks: pctDelta(cmpCurrent.clicks, cmpPrev.clicks),
    ctr: pctDelta(cmpCurrent.ctr, cmpPrev.ctr),
    cpc: pctDelta(cmpCurrent.cpc, cmpPrev.cpc),
    revPerClick: pctDelta(cmpCurrent.revPerClick, cmpPrev.revPerClick),
    cvr: pctDelta(cmpCurrent.cvr ?? cmpCurrent.atcRate, cmpPrev.cvr ?? cmpPrev.atcRate),
    cpa: pctDelta(cmpCurrent.cpa ?? cmpCurrent.costPerUnit, cmpPrev.cpa ?? cmpPrev.costPerUnit),
  }

  return {
    activeRows,
    periodRows,
    previousRows,
    window,
    active,
    cmpCurrent,
    cmpPrev,
    deltas,
  }
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Returns the Monday ISO date (YYYY-MM-DD) for the calendar week containing `iso`.
 */
export function getWeekStartIso(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (!Number.isFinite(dt.getTime())) return ''
  const dow = dt.getUTCDay() || 7
  dt.setUTCDate(dt.getUTCDate() - (dow - 1))
  return dt.toISOString().slice(0, 10)
}

/**
 * Formats a Monday ISO week start into a compact label (e.g. "Dec 07–13" or "Nov 30–Dec 06").
 */
export function formatWeekShortLabel(weekStartIso) {
  if (!weekStartIso || !/^\d{4}-\d{2}-\d{2}/.test(weekStartIso)) return weekStartIso || '—'
  const weekEndIso = shiftIsoDate(weekStartIso, 6)
  const [, sm, sd] = weekStartIso.split('-').map(Number)
  const [, em, ed] = weekEndIso.split('-').map(Number)
  const sMon = SHORT_MONTHS[sm - 1] || ''
  const eMon = SHORT_MONTHS[em - 1] || ''
  const sdStr = String(sd).padStart(2, '0')
  const edStr = String(ed).padStart(2, '0')
  return sm === em ? `${sMon} ${sdStr}–${edStr}` : `${sMon} ${sdStr}–${eMon} ${edStr}`
}

export function buildTrendSeries(rows = [], { granularity = 'auto' } = {}) {
  const hasDaily = rows.some(r => Boolean(r.date))
  const mode = granularity === 'auto' ? (hasDaily && rows.every(r => r.granularity === 'day') ? 'day' : 'month') : granularity
  const map = new Map()
  for (const r of rows) {
    let key = ''
    if (mode === 'week') {
      if (!r.date) continue
      key = getWeekStartIso(r.date)
    } else if (mode === 'day') {
      key = r.date || r.month
    } else {
      key = r.month || (r.date ? r.date.slice(0, 7) : '')
    }
    if (!key) continue
    let entry = map.get(key)
    if (!entry) {
      entry = { agg: createEmptyAgg(), dates: new Set() }
      map.set(key, entry)
    }
    addRowToAgg(entry.agg, r)
    if (r.date) entry.dates.add(r.date)
  }

  const points = [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, entry]) => {
      const m = computeMetricsFromTotals(entry.agg)
      const sortedDates = [...entry.dates].sort()
      const activeDays = mode === 'week' ? sortedDates.length : (mode === 'day' ? 1 : sortedDates.length || null)
      const spend = Math.round(m.spend * 100) / 100
      const adRevenue = m.adRevenue != null ? Math.round(m.adRevenue * 100) / 100 : null
      const roas = m.roas != null ? Number(m.roas.toFixed(2)) : null
      const dailyAvgSpend = mode === 'week' && activeDays > 0 ? Math.round((spend / activeDays) * 100) / 100 : null
      const dailyAvgAdRevenue = mode === 'week' && activeDays > 0 && adRevenue != null ? Math.round((adRevenue / activeDays) * 100) / 100 : null
      return {
        period: mode === 'week' ? formatWeekShortLabel(key) : key,
        periodKey: key,
        granularity: mode,
        weekStart: mode === 'week' ? key : null,
        weekEnd: mode === 'week' ? shiftIsoDate(key, 6) : null,
        minDate: sortedDates[0] || null,
        maxDate: sortedDates[sortedDates.length - 1] || null,
        activeDays,
        spend,
        adRevenue,
        roas,
        dailyAvgSpend,
        dailyAvgAdRevenue,
        impressions: m.impressions,
        clicks: m.clicks,
        ordersOrUnits: m.conversionsCount,
      }
    })

  return points.map((pt, idx) => {
    const prev = idx > 0 ? points[idx - 1] : null
    return {
      ...pt,
      prevPeriod: prev ? prev.period : null,
      prevSpend: prev ? prev.spend : null,
      prevAdRevenue: prev ? prev.adRevenue : null,
      prevRoas: prev ? prev.roas : null,
      spendWowPct: prev ? pctDelta(pt.spend, prev.spend) : null,
      revWowPct: prev ? pctDelta(pt.adRevenue, prev.adRevenue) : null,
      roasWowDelta: (prev && pt.roas != null && prev.roas != null) ? Number((pt.roas - prev.roas).toFixed(2)) : null,
      roasWowPct: prev ? pctDelta(pt.roas, prev.roas) : null,
      paceSpendWowPct: (prev && pt.dailyAvgSpend != null && prev.dailyAvgSpend != null) ? pctDelta(pt.dailyAvgSpend, prev.dailyAvgSpend) : null,
      paceRevWowPct: (prev && pt.dailyAvgAdRevenue != null && prev.dailyAvgAdRevenue != null) ? pctDelta(pt.dailyAvgAdRevenue, prev.dailyAvgAdRevenue) : null,
      imprWowPct: prev ? pctDelta(pt.impressions, prev.impressions) : null,
      clicksWowPct: prev ? pctDelta(pt.clicks, prev.clicks) : null,
      convWowPct: prev ? pctDelta(pt.ordersOrUnits, prev.ordersOrUnits) : null,
    }
  })
}

export function buildPlatformBreakdown(rows = []) {
  const totalAgg = createEmptyAgg()
  for (const r of rows) addRowToAgg(totalAgg, r)
  const totalSpend = totalAgg.spend
  const totalRev = totalAgg.hasRevenue ? totalAgg.adRevenue : 0

  const byPlat = new Map()
  for (const r of rows) {
    const label = r.channel_label || (r.platform === 'Swiggy Instamart' ? 'Swiggy Instamart' : `${r.platform} ${r.account_type}`)
    const entry = byPlat.get(label) || {
      key: label,
      platform: r.platform,
      accountType: r.account_type,
      agg: createEmptyAgg(),
    }
    addRowToAgg(entry.agg, r)
    byPlat.set(label, entry)
  }

  return [...byPlat.values()]
    .map((entry) => {
      const m = computeMetricsFromTotals(entry.agg, totalSpend)
      const revenueSharePct = (totalRev > 0 && m.adRevenue != null) ? (m.adRevenue / totalRev) * 100 : null
      return {
        ...entry,
        ...m,
        revenueSharePct,
        shareGapPct: (revenueSharePct != null && m.spendSharePct != null) ? revenueSharePct - m.spendSharePct : null,
      }
    })
    .sort((a, b) => b.spend - a.spend)
}

export function buildAdTypeBreakdown(rows = []) {
  const totalSpend = rows.reduce((s, r) => s + (r.spend ?? 0), 0)
  const map = new Map()
  for (const r of rows) {
    const chLabel = r.channel_label || (r.platform === 'Swiggy Instamart' ? 'Swiggy Instamart' : `${r.platform} ${r.account_type}`)
    const key = `${chLabel}|${r.ad_type_detail}`
    const entry = map.get(key) || {
      key,
      channelLabel: chLabel,
      platform: r.platform,
      accountType: r.account_type,
      adType: r.ad_type_detail,
      agg: createEmptyAgg(),
    }
    addRowToAgg(entry.agg, r)
    map.set(key, entry)
  }
  return [...map.values()]
    .map(e => ({ ...e, ...computeMetricsFromTotals(e.agg, totalSpend) }))
    .sort((a, b) => b.spend - a.spend)
}

export function buildCampaignBreakdown(rows = []) {
  const totalSpend = rows.reduce((s, r) => s + (r.spend ?? 0), 0)
  const map = new Map()
  for (const r of rows) {
    const chLabel = r.channel_label || (r.platform === 'Swiggy Instamart' ? 'Swiggy Instamart' : `${r.platform} ${r.account_type}`)
    const key = `${chLabel}|${r.campaign_id || r.campaign_name}`
    const entry = map.get(key) || {
      key,
      channelLabel: chLabel,
      campaignId: r.campaign_id,
      campaignName: r.campaign_name || r.campaign_id || 'Unnamed Campaign',
      platform: r.platform,
      accountType: r.account_type,
      adType: r.ad_type_detail,
      status: r.campaign_status,
      agg: createEmptyAgg(),
    }
    if (r.campaign_status) entry.status = r.campaign_status
    addRowToAgg(entry.agg, r)
    map.set(key, entry)
  }
  return [...map.values()]
    .map(e => ({ ...e, ...computeMetricsFromTotals(e.agg, totalSpend) }))
    .sort((a, b) => b.spend - a.spend)
}

export function buildKeywordBreakdown(rows = []) {
  const kwRows = (rows || []).filter(r => r.keyword_search_term)
  const totalSpend = kwRows.reduce((s, r) => s + (r.spend ?? 0), 0)
  const map = new Map()
  for (const r of kwRows) {
    const kw = r.keyword_search_term.trim()
    const chLabel = r.channel_label || (r.platform === 'Swiggy Instamart' ? 'Swiggy Instamart' : `${r.platform} ${r.account_type}`)
    const key = `${chLabel}|${kw.toLowerCase()}`
    const entry = map.get(key) || {
      key,
      channelLabel: chLabel,
      keyword: kw,
      platform: r.platform,
      accountType: r.account_type,
      matchTypes: new Set(),
      campaigns: new Set(),
      campaignSpend: new Map(),
      posSum: 0,
      posCount: 0,
      agg: createEmptyAgg(),
    }
    if (r.match_type) entry.matchTypes.add(r.match_type)
    if (r.campaign_name) {
      const camp = String(r.campaign_name).trim()
      if (camp) {
        entry.campaigns.add(camp)
        entry.campaignSpend.set(camp, (entry.campaignSpend.get(camp) || 0) + (r.spend || 0))
      }
    }
    if (r.most_viewed_position != null) {
      entry.posSum += r.most_viewed_position
      entry.posCount += 1
    }
    addRowToAgg(entry.agg, r)
    map.set(key, entry)
  }
  return [...map.values()]
    .map(e => {
      const campaignNames = [...e.campaignSpend.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([name]) => name)
      const primaryCampaign = campaignNames[0] || ''
      const campaignName = campaignNames.length > 1
        ? `${primaryCampaign} (+${campaignNames.length - 1})`
        : primaryCampaign || '—'
      const campaignListText = campaignNames.join(', ') || '—'
      return {
        ...computeMetricsFromTotals(e.agg, totalSpend),
        key: e.key,
        channelLabel: e.channelLabel,
        keyword: e.keyword,
        platform: e.platform,
        accountType: e.accountType,
        matchType: [...e.matchTypes].join(', ') || '—',
        campaignsCount: e.campaigns.size,
        campaignNames,
        primaryCampaign,
        campaignName,
        campaignListText,
        avgPosition: e.posCount > 0 ? e.posSum / e.posCount : null,
      }
    })
    .sort((a, b) => b.spend - a.spend)
}

export function computeQuickDateRange(rows = [], preset = 'all') {
  if (!preset || preset === 'all' || preset === 0) {
    return { dateFrom: '', dateTo: '' }
  }
  let maxIso = ''
  let maxMonth = ''
  for (const r of rows || []) {
    if (r.date && r.date > maxIso) maxIso = r.date
    if (r.month && r.month > maxMonth) maxMonth = r.month
  }
  if (!maxIso && !maxMonth) return { dateFrom: '', dateTo: '' }
  if (!maxIso && maxMonth) {
    const [y, m] = maxMonth.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    maxIso = `${maxMonth}-${String(lastDay).padStart(2, '0')}`
  }

  if (preset === 'yesterday' || preset === '1d') {
    const yIso = resolveYesterdayIso(maxIso)
    return { dateFrom: yIso, dateTo: yIso }
  }

  if (preset === 'mtd') {
    return { dateFrom: `${maxIso.slice(0, 7)}-01`, dateTo: maxIso }
  }

  const days = typeof preset === 'number' ? preset : parseInt(String(preset).replace(/\D/g, ''), 10)
  if (!Number.isFinite(days) || days <= 0) {
    return { dateFrom: '', dateTo: '' }
  }
  const [y, mn, dy] = maxIso.split('-').map(Number)
  const start = new Date(Date.UTC(y, mn - 1, dy - (days - 1))).toISOString().slice(0, 10)
  return { dateFrom: start, dateTo: maxIso }
}
