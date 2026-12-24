import { num, parseMMDDDate, uniqueByPO, isClosedPOStatus } from './utils.js'
import { resolveSaleSheetEconomics } from './v2/masterPoAnalytics.js'
import { normalizeInstamartBrand } from './v2/salesPrimitives.js'
import { parseSheetDate, parseMoneyPaise, parseQuantity } from './jiomartAnalytics.js'

export const METRIC_DEFINITIONS = {
  net_sales: {
    id: 'net_sales',
    group: 'revenue',
    label: 'Net Sales',
    formula: 'Net Sales = Q-Commerce Net Revenue (Instamart + Blinkit + Amazon) + JioMart Net Payable Sales',
    sources: ['Raw Sales (3 tabs)', 'JioMart Main/Payment'],
  },
  orders: {
    id: 'orders',
    group: 'revenue',
    label: 'Orders',
    formula: 'Orders = Q-Commerce Orders (or Units when order count is absent) + JioMart Unique Orders',
    sources: ['Raw Sales (3 tabs)', 'JioMart Main Data'],
  },
  aov: {
    id: 'aov',
    group: 'revenue',
    label: 'Avg Order Value',
    formula: 'AOV = Net Sales ÷ Orders across active channels in the selected window',
    sources: ['Raw Sales (3 tabs)', 'JioMart Main Data'],
  },
  ad_spend: {
    id: 'ad_spend',
    group: 'efficiency',
    label: 'Ad Spend',
    formula: 'Ad Spend = Sum of spend across Instamart, Amazon Vendor, Blinkit Seller & Blinkit Vendor daily/period tabs',
    sources: ['Ads (7 tabs)'],
  },
  mer: {
    id: 'mer',
    group: 'efficiency',
    label: 'MER (Blended ROAS)',
    formula: 'MER = Total Channel Net Sales ÷ Total Ad Spend (higher = more efficient acquisition)',
    sources: ['Raw Sales', 'JioMart', 'Ads (7 tabs)'],
  },
  logistics_pct: {
    id: 'logistics_pct',
    group: 'efficiency',
    label: 'Logistics Cost %',
    formula: 'Logistics Cost % = Unique PO/Invoice Freight ÷ Delivered/Invoiced PO Value × 100',
    sources: ['Master PO_Data'],
  },
  rto_rate: {
    id: 'rto_rate',
    group: 'profit',
    label: 'RTO & Return Rate',
    formula: 'RTO/Return % = (RTO POs + JioMart Returned/Cancelled Orders) ÷ (Total Closed POs + JioMart Orders) × 100',
    sources: ['Master PO_Data', 'JioMart'],
  },
  contribution_margin: {
    id: 'contribution_margin',
    group: 'profit',
    label: 'Contribution Margin',
    formula: 'Contribution = Net Sales − COGS (Prod/GEM/Invoice Cost) − Ad Spend − Allocated Freight',
    sources: ['Raw Sales', 'JioMart', 'Ads', 'Master PO_Data'],
  },
}

function normalizeChannelCode(name) {
  const raw = String(name || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()
  if (lower.includes('swiggy') || lower.includes('instamart')) return 'SW'
  if (lower.includes('blinkit')) return 'BL'
  if (lower.includes('amazon')) return 'AMZ'
  if (lower.includes('jiomart') || lower.includes('jio')) return 'JM'
  if (lower.includes('master po') || lower === 'po') return 'PO'
  return raw.slice(0, 3).toUpperCase()
}

export function toIsoDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return ''
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function toUtcIsoDate(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return ''
  return d.toISOString().slice(0, 10)
}

export function shiftIso(iso, deltaDays) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

export function daysBetweenIso(fromIso, toIso) {
  if (!fromIso || !toIso) return 0
  const [fy, fm, fd] = fromIso.split('-').map(Number)
  const [ty, tm, td] = toIso.split('-').map(Number)
  return Math.max(1, Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1)
}

export function pctDelta(curr, prev) {
  if (curr == null || prev == null || prev === 0) return null
  return ((curr - prev) / Math.abs(prev)) * 100
}

export function ppDelta(curr, prev) {
  if (curr == null || prev == null) return null
  return curr - prev
}

export function matchGlobalPlatform(platformName, globalPlatform) {
  if (!globalPlatform || globalPlatform === 'All') return true
  const p = String(platformName || '').toLowerCase()
  const g = String(globalPlatform || '').toLowerCase()
  if (g.includes('swiggy') || g.includes('instamart')) return p.includes('swiggy') || p.includes('instamart')
  if (g.includes('blinkit')) return p.includes('blinkit')
  if (g.includes('amazon')) return p.includes('amazon')
  if (g.includes('jiomart') || g.includes('jio')) return p.includes('jio')
  return p.includes(g)
}

function collectChannelCodes(set) {
  return [...new Set([...set].map(normalizeChannelCode).filter(Boolean))]
}

export function buildJioMartSettlementMap(jiomart) {
  const map = new Map()
  for (const p of jiomart?.payments || []) {
    const id = String(p?.orderItemId || '').trim()
    const iso = toUtcIsoDate(parseSheetDate(p?.settlementDate))
    if (id && iso && !map.has(id)) map.set(id, iso)
  }
  return map
}

export function resolveJioMartOrderIso(order, settlementById) {
  const ordIso = toUtcIsoDate(parseSheetDate(order?.orderDate))
  if (ordIso) return ordIso
  const id = String(order?.orderId || order?.orderItemId || '').trim()
  return (id && settlementById?.get(id)) || ''
}

export function resolveAnchorDate({ salesRows = [], adsRows = [], masterPoRows = [], jiomartOrders = [] }) {
  let maxIso = ''
  for (const r of salesRows) {
    if (r?.date && r.date > maxIso) maxIso = r.date
  }
  if (!maxIso) {
    for (const r of adsRows) {
      if (r?.date && r.date > maxIso) maxIso = r.date
    }
  }
  if (!maxIso) {
    for (const r of masterPoRows) {
      const d = parseMMDDDate(r?.['DATE(MM-DD-YYYY)']) || parseMMDDDate(r?.['PO Released Date(MM-DD-YYYY)'])
      const iso = toIsoDate(d)
      if (iso && iso > maxIso) maxIso = iso
    }
  }
  if (!maxIso) {
    const jmSettlement = buildJioMartSettlementMap({ orders: jiomartOrders, payments: [] })
    for (const r of jiomartOrders) {
      const iso = resolveJioMartOrderIso(r, jmSettlement)
      if (iso && iso > maxIso) maxIso = iso
    }
  }
  return maxIso || toIsoDate(new Date())
}

export function resolveYesterdayIso(maxIso = '') {
  const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const calYesterday = shiftIso(todayIst, -1)
  if (!maxIso) return calYesterday
  return maxIso >= calYesterday ? calYesterday : maxIso
}

export function computeAlignedWindows(anchorIso, preset = '7d') {
  if (preset === 'yesterday' || preset === '1d') {
    const curIso = resolveYesterdayIso(anchorIso)
    const prevIso = shiftIso(curIso, -1)
    return {
      preset: 'yesterday',
      current: { from: curIso, to: curIso, label: curIso },
      previous: { from: prevIso, to: prevIso, label: prevIso },
    }
  }
  if (preset === 'mtd' || preset === 'mom') {
    const curFrom = `${anchorIso.slice(0, 7)}-01`
    const [y, m, d] = anchorIso.split('-').map(Number)
    const prevMonthDate = new Date(Date.UTC(y, m - 2, 1))
    const prevYm = prevMonthDate.toISOString().slice(0, 7)
    const prevMaxDay = new Date(Date.UTC(prevMonthDate.getUTCFullYear(), prevMonthDate.getUTCMonth() + 1, 0)).getUTCDate()
    const prevToDay = preset === 'mom' ? prevMaxDay : Math.min(d, prevMaxDay)
    const prevFrom = `${prevYm}-01`
    const prevTo = `${prevYm}-${String(prevToDay).padStart(2, '0')}`
    return {
      preset,
      current: { from: curFrom, to: anchorIso, label: `${curFrom} .. ${anchorIso}` },
      previous: { from: prevFrom, to: prevTo, label: `${prevFrom} .. ${prevTo}` },
    }
  }

  const span = preset === '30d' ? 30 : preset === '2d' ? 2 : 7
  const curFrom = shiftIso(anchorIso, -(span - 1))
  const prevTo = shiftIso(curFrom, -1)
  const prevFrom = shiftIso(prevTo, -(span - 1))
  return {
    preset: span === 30 ? '30d' : span === 2 ? '2d' : '7d',
    current: { from: curFrom, to: anchorIso, label: `${curFrom} .. ${anchorIso}` },
    previous: { from: prevFrom, to: prevTo, label: `${prevFrom} .. ${prevTo}` },
  }
}

export function summarizeWindowSlice({
  from,
  to,
  salesRows = [],
  adsRows = [],
  masterPoRows = [],
  jiomart = null,
  globalPlatform = 'All',
  instamartBrand = 'All',
  logisticsAvgRatePerKg = 0,
}) {
  const days = new Map()
  const ensureDay = (iso) => {
    if (!days.has(iso)) {
      days.set(iso, {
        date: iso,
        netSales: 0,
        orders: 0,
        adSpend: 0,
        cogs: 0,
        freight: 0,
        rtoCount: 0,
        totalOutcomes: 0,
      })
    }
    return days.get(iso)
  }

  const channels = new Set()
  let netSales = 0
  let grossSales = 0
  let promoDeductions = 0
  let returnsValue = 0
  let offerSpend = 0
  let commissionFees = 0
  let orders = 0
  let cogs = 0
  let invoiceCost = 0
  let invCostUnits = 0
  let gemCost = 0
  let gemCostUnits = 0
  let totalUnits = 0
  let coveredCostUnits = 0
  let tonnageKg = 0
  let boxes = 0

  for (const r of salesRows) {
    if (!r?.date || r.date < from || r.date > to) continue
    if (!matchGlobalPlatform(r.platform, globalPlatform)) continue
    channels.add(r.platform)
    const net = r.netSales ?? 0
    const gross = r.grossValue ?? net
    const units = r.units ?? 0
    const ord = r.orders != null ? r.orders : units
    const econ = resolveSaleSheetEconomics(r)
    const rowCost = econ.purchaseCostTotal ?? econ.gemCostTotal ?? econ.invoiceCostTotal
    const rowInv = econ.invoiceCostTotal
    const rowGem = econ.purchaseCostTotal ?? econ.gemCostTotal

    netSales += net
    grossSales += gross
    if (gross > net) {
      const rowDeduction = gross - net
      const rowReturns = Math.min(rowDeduction, r.returnsValue ?? 0)
      returnsValue += rowReturns
      promoDeductions += Math.max(0, rowDeduction - rowReturns)
    }
    if (econ.offerTotal != null) offerSpend += econ.offerTotal
    if (econ.commissionValue != null) commissionFees += econ.commissionValue
    orders += ord
    totalUnits += units
    tonnageKg += econ.derivedTonnageKg
    boxes += econ.derivedBoxes || 0
    if (rowCost != null) {
      cogs += rowCost
      coveredCostUnits += units
    }
    if (rowInv != null) {
      invoiceCost += rowInv
      invCostUnits += units
    }
    if (rowGem != null) {
      gemCost += rowGem
      gemCostUnits += units
    }

    const day = ensureDay(r.date)
    day.netSales += net
    day.orders += ord
    day.cogs += rowCost ?? 0
  }

  // JioMart integration when matching platform filter
  const jmOrders = jiomart?.orders || []
  if (jmOrders.length > 0 && matchGlobalPlatform('JioMart', globalPlatform)) {
    const jmSettlementMap = buildJioMartSettlementMap(jiomart)
    const costBySku = new Map(
      (jiomart?.costs || [])
        .filter(c => String(c?.sku || '').trim())
        .map(c => [String(c.sku).trim().toLowerCase(), c]),
    )
    const seenOrders = new Set()
    for (const o of jmOrders) {
      const iso = resolveJioMartOrderIso(o, jmSettlementMap)
      if (!iso || iso < from || iso > to) continue
      channels.add('JioMart')
      const orderId = String(o.orderId || o.orderItemId || '').trim()
      const netPaise = parseMoneyPaise(o.netSalesAmount)
      const grossPaise = parseMoneyPaise(o.grossAmount)
      const qty = parseQuantity(o.qty)
      const lineNet = netPaise != null ? netPaise / 100 : (grossPaise != null ? grossPaise / 100 : 0)
      const lineGross = grossPaise != null ? grossPaise / 100 : lineNet
      const status = String(o.status || '').trim().toLowerCase()
      const isReturn = /return|rto|cancel/i.test(status)

      const day = ensureDay(iso)
      if (!isReturn) {
        netSales += lineNet
        grossSales += lineGross
        if (lineGross > lineNet) promoDeductions += (lineGross - lineNet)
        day.netSales += lineNet
      } else {
        grossSales += lineGross
        returnsValue += lineGross
      }
      if (orderId && !seenOrders.has(orderId)) {
        seenOrders.add(orderId)
        orders += 1
        day.orders += 1
        day.totalOutcomes += 1
        if (isReturn) day.rtoCount += 1
      }
      const skuCost = costBySku.get(String(o.sku || '').trim().toLowerCase())
      const unitCostPaise = parseMoneyPaise(skuCost?.costPrice)
      totalUnits += qty
      if (unitCostPaise != null && qty > 0 && !isReturn) {
        const lineCogs = (unitCostPaise * qty) / 100
        cogs += lineCogs
        gemCost += lineCogs
        coveredCostUnits += qty
        gemCostUnits += qty
        day.cogs += lineCogs
      }
    }
  }

  // Ad Spend: use daily rows directly when inside window, prorate monthly rows by day overlap
  let adSpend = 0
  let adRevenue = 0
  let adImpressions = 0
  let adClicks = 0
  let adOrders = 0
  const adChannelStats = new Map()
  const dailyChannels = new Map()
  let hasMonthlyAds = false
  const brandTargetNorm = instamartBrand && instamartBrand !== 'All'
    ? normalizeInstamartBrand(instamartBrand).toLowerCase()
    : ''
  const windowDays = daysBetweenIso(from, to)
  for (const r of adsRows) {
    if (!matchGlobalPlatform(r?.platform, globalPlatform)) continue
    if (brandTargetNorm) {
      const rb = normalizeInstamartBrand(r?.brand_name || r?.brand || '').toLowerCase()
      if ((String(r?.platform || '').toLowerCase().includes('instamart') || rb) && rb !== brandTargetNorm) continue
    }
    const sp = r?.spend ?? 0
    const rev = r?.adRevenue ?? r?.ad_revenue ?? r?.attributedSales ?? 0
    const imps = r?.impressions ?? 0
    const clk = r?.clicks ?? 0
    const ord = r?.orders ?? r?.conversions ?? 0
    if (!sp && !rev && !imps) continue
    let factor = 0
    if (r.date) {
      if (r.date < from || r.date > to) continue
      factor = 1
      const day = ensureDay(r.date)
      day.adSpend += sp
    } else if (r.month) {
      const [ymY, ymM] = r.month.split('-').map(Number)
      if (!ymY || !ymM) continue
      const mStart = `${r.month}-01`
      const mLastDay = new Date(Date.UTC(ymY, ymM, 0)).getUTCDate()
      const mEnd = `${r.month}-${String(mLastDay).padStart(2, '0')}`
      const overlapStart = from > mStart ? from : mStart
      const overlapEnd = to < mEnd ? to : mEnd
      if (overlapStart <= overlapEnd) {
        const overlapDays = daysBetweenIso(overlapStart, overlapEnd)
        factor = overlapDays / mLastDay
      }
    }
    if (factor <= 0) continue
    const chKey = String(r?.channel_label || r?.salesChannel || r?.platform || 'Other')
    if (r.date) {
      if (!dailyChannels.has(r.date)) dailyChannels.set(r.date, new Map())
      const channels = dailyChannels.get(r.date)
      const stat = channels.get(chKey) || { spend: 0, rev: 0 }
      stat.spend += sp
      stat.rev += rev
      channels.set(chKey, stat)
    } else {
      hasMonthlyAds = true
    }
    const chStat = adChannelStats.get(chKey) || { spend: 0, rev: 0 }
    chStat.spend += sp * factor
    chStat.rev += rev * factor
    adChannelStats.set(chKey, chStat)

    adSpend += sp * factor
    adRevenue += rev * factor
    adImpressions += imps * factor
    adClicks += clk * factor
    adOrders += ord * factor
  }
  let adAttributedSpend = 0
  for (const st of adChannelStats.values()) {
    if (st.rev > 0) adAttributedSpend += st.spend
  }

  // Master PO Freight, Tonnage, Boxes & RTO inside window
  const poMap = new Map()
  let poTonnageKg = 0
  let poDeliveredTonnageKg = 0
  let poBoxes = 0
  for (const r of masterPoRows) {
    if (!matchGlobalPlatform(r?.['Platform'], globalPlatform)) continue
    const d = parseMMDDDate(r?.['Invoice Date (MM-DD-YYYY)']) || parseMMDDDate(r?.['DATE(MM-DD-YYYY)'])
    const iso = toIsoDate(d)
    if (!iso || iso < from || iso > to) continue
    const lineTon = num(r?.['Tonnage'])
    const lineDelTon = num(r?.['Delivered Tonnage'])
    const lineBox = num(r?.['Box Count'])
    poTonnageKg += lineTon
    poBoxes += lineBox
    const st = String(r?.['Status'] || '').trim().toLowerCase()
    if (st === 'delivered' || st === 'in-transit') {
      poDeliveredTonnageKg += lineDelTon > 0 ? lineDelTon : lineTon
    }
    const po = String(r?.['PO Number'] || '').trim()
    if (!po) continue
    if (!poMap.has(po)) {
      poMap.set(po, {
        iso,
        status: String(r?.['Status'] || '').trim(),
        poValue: 0,
        freight: 0,
      })
    }
    const entry = poMap.get(po)
    const val = num(r?.['Invoice Value']) || num(r?.['PO Value with Tax'])
    const tc = num(r?.['Transport Charge']) || num(r?.['Freight']) || num(r?.['Transport Cost'])
    if (val > entry.poValue) entry.poValue = val
    if (tc > entry.freight) entry.freight = tc
  }

  let poInvoicedValue = 0
  let poFreight = 0
  let rtoCount = 0
  let totalOutcomes = 0
  for (const p of poMap.values()) {
    poInvoicedValue += p.poValue
    poFreight += p.freight
    const st = p.status.toLowerCase()
    if (isClosedPOStatus(p.status) || st === 'delivered' || st === 'rto') {
      totalOutcomes += 1
      if (st === 'rto') rtoCount += 1
    }
    const day = ensureDay(p.iso)
    day.freight += p.freight
    if (isClosedPOStatus(p.status) || st === 'delivered' || st === 'rto') {
      day.totalOutcomes += 1
      if (st === 'rto') day.rtoCount += 1
    }
  }

  // Also include JioMart return outcomes in RTO/Return rate
  for (const d of days.values()) {
    if (d.totalOutcomes > 0 && poMap.size === 0) {
      rtoCount += d.rtoCount
      totalOutcomes += d.totalOutcomes
    }
  }

  // Freight allocation for contribution margin: prefer window PO freight if available, else tonnage * avg rate
  const allocatedFreight = poFreight > 0
    ? poFreight
    : (logisticsAvgRatePerKg > 0 && tonnageKg > 0 ? tonnageKg * logisticsAvgRatePerKg : 0)

  const costCoveragePct = totalUnits > 0 ? (coveredCostUnits / totalUnits) * 100 : (netSales > 0 ? 0 : 100)
  const invCoveragePct = totalUnits > 0 ? (invCostUnits / totalUnits) * 100 : 0
  const gemCoveragePct = totalUnits > 0 ? (gemCostUnits / totalUnits) * 100 : 0
  const hasEstimatedCost = costCoveragePct < 95 || (poFreight === 0 && allocatedFreight > 0)
  const contributionMargin = netSales - cogs - adSpend - allocatedFreight
  const hasInvoiceCost = invCostUnits > 0
  const hasGemCost = gemCostUnits > 0
  const invPnlPreAds = hasInvoiceCost ? netSales - invoiceCost : null
  const invPnlPostAds = hasInvoiceCost ? netSales - invoiceCost - adSpend : null
  const gemPnlPreAds = hasGemCost ? netSales - gemCost : null
  const gemPnlPostAds = hasGemCost ? netSales - gemCost - adSpend : null

  const aov = orders > 0 ? netSales / orders : null
  const mer = adSpend > 0 ? netSales / adSpend : null
  const adRoas = adRevenue > 0 && adAttributedSpend > 0 ? adRevenue / adAttributedSpend : null
  const adAcos = adRevenue > 0 && adAttributedSpend > 0 ? (adAttributedSpend / adRevenue) * 100 : null
  const tacosPct = netSales > 0 ? (adSpend / netSales) * 100 : null
  const logisticsPct = poInvoicedValue > 0 && poFreight > 0 ? (poFreight / poInvoicedValue) * 100 : null
  const rtoRate = totalOutcomes > 0 ? (rtoCount / totalOutcomes) * 100 : null

  // Build sorted sparkline series
  const sortedDays = [...days.values()].sort((a, b) => a.date.localeCompare(b.date))
  const avgDailyAd = windowDays > 0 && adSpend > 0 ? adSpend / windowDays : 0
  const spark = {
    // A monthly allocation cannot establish actual day-by-day ad returns.
    roas: hasMonthlyAds ? [] : sortedDays.map(({ date }) => {
      let spend = 0, revenue = 0
      for (const row of dailyChannels.get(date)?.values() || []) {
        revenue += row.rev
        if (row.rev > 0) spend += row.spend
      }
      return { date, value: spend > 0 && revenue > 0 ? revenue / spend : null }
    }),
    net_sales: sortedDays.map(d => ({ date: d.date, value: d.netSales })),
    orders: sortedDays.map(d => ({ date: d.date, value: d.orders })),
    aov: sortedDays.map(d => ({ date: d.date, value: d.orders > 0 ? d.netSales / d.orders : 0 })),
    ad_spend: sortedDays.map(d => ({ date: d.date, value: d.adSpend > 0 ? d.adSpend : avgDailyAd })),
    mer: sortedDays.map(d => {
      const sp = d.adSpend > 0 ? d.adSpend : avgDailyAd
      return { date: d.date, value: sp > 0 ? d.netSales / sp : 0 }
    }),
    logistics_pct: sortedDays.map(d => ({ date: d.date, value: d.netSales > 0 && d.freight > 0 ? (d.freight / d.netSales) * 100 : 0 })),
    rto_rate: sortedDays.map(d => ({ date: d.date, value: d.totalOutcomes > 0 ? (d.rtoCount / d.totalOutcomes) * 100 : 0 })),
    contribution_margin: sortedDays.map(d => {
      const sp = d.adSpend > 0 ? d.adSpend : avgDailyAd
      return { date: d.date, value: d.netSales - d.cogs - sp - d.freight }
    }),
  }

  return {
    netSales,
    grossSales,
    promoDeductions,
    returnsValue,
    offerSpend,
    commissionFees,
    orders,
    totalUnits,
    tonnageKg,
    boxes,
    poTonnageKg,
    poDeliveredTonnageKg,
    poBoxes,
    aov,
    adSpend,
    adRevenue,
    adAttributedSpend,
    adImpressions,
    adClicks,
    adOrders,
    mer,
    adRoas,
    adAcos,
    tacosPct,
    logisticsPct,
    rtoRate,
    contributionMargin,
    cogs,
    invoiceCost: hasInvoiceCost ? invoiceCost : null,
    invPnlPreAds,
    invPnlPostAds,
    invCoveragePct,
    hasInvoiceCost,
    gemCost: hasGemCost ? gemCost : null,
    gemPnlPreAds,
    gemPnlPostAds,
    gemCoveragePct,
    hasGemCost,
    allocatedFreight,
    poFreight,
    poInvoicedValue,
    costCoveragePct,
    hasEstimatedCost,
    channels: collectChannelCodes(channels),
    spark,
  }
}

/**
 * Single Rulebook builder for the 8-tile Executive Overview.
 */
export function buildExecutiveRulebook({
  masterPoRows = [],
  salesFeed = null,
  extraData = null,
  snapshot = null,
  globalPlatform = 'All',
  preset = '7d',
} = {}) {
  const salesRows = salesFeed?.sourceData?.sales || []
  const detailedAds = extraData?.adsRows || []
  const adsRows = detailedAds.length > 0 ? detailedAds : (salesFeed?.sourceData?.ads || [])
  const jiomart = extraData?.jiomart || null
  const logisticsAvgRatePerKg = snapshot?.logisticsSummary?.avgRate || 0

  const anchorIso = resolveAnchorDate({
    salesRows,
    adsRows,
    masterPoRows,
    jiomartOrders: jiomart?.orders || [],
  })
  const windows = computeAlignedWindows(anchorIso, preset)

  const cur = summarizeWindowSlice({
    from: windows.current.from,
    to: windows.current.to,
    salesRows,
    adsRows,
    masterPoRows,
    jiomart,
    globalPlatform,
    logisticsAvgRatePerKg,
  })

  const prev = summarizeWindowSlice({
    from: windows.previous.from,
    to: windows.previous.to,
    salesRows,
    adsRows,
    masterPoRows,
    jiomart,
    globalPlatform,
    logisticsAvgRatePerKg,
  })

  const adChannelCodes = adsRows.length > 0
    ? collectChannelCodes(new Set(adsRows.filter(r => matchGlobalPlatform(r?.platform, globalPlatform)).map(r => r.platform)))
    : []
  const poChannelCodes = masterPoRows.length > 0 ? ['PO'] : []

  const tiles = [
    {
      ...METRIC_DEFINITIONS.net_sales,
      value: cur.netSales,
      prevValue: prev.netSales,
      deltaPct: pctDelta(cur.netSales, prev.netSales),
      deltaUnit: '%',
      format: 'inr',
      isEstimated: false,
      channels: cur.channels,
      sparkline: cur.spark.net_sales,
      higherIsGood: true,
    },
    {
      ...METRIC_DEFINITIONS.orders,
      value: cur.orders,
      prevValue: prev.orders,
      deltaPct: pctDelta(cur.orders, prev.orders),
      deltaUnit: '%',
      format: 'int',
      isEstimated: false,
      channels: cur.channels,
      sparkline: cur.spark.orders,
      higherIsGood: true,
    },
    {
      ...METRIC_DEFINITIONS.aov,
      value: cur.aov,
      prevValue: prev.aov,
      deltaPct: pctDelta(cur.aov, prev.aov),
      deltaUnit: '%',
      format: 'inr',
      isEstimated: false,
      channels: cur.channels,
      sparkline: cur.spark.aov,
      higherIsGood: true,
    },
    {
      ...METRIC_DEFINITIONS.ad_spend,
      value: cur.adSpend,
      prevValue: prev.adSpend,
      deltaPct: pctDelta(cur.adSpend, prev.adSpend),
      deltaUnit: '%',
      format: 'inr',
      isEstimated: false,
      channels: adChannelCodes.length ? adChannelCodes : cur.channels,
      sparkline: cur.spark.ad_spend,
      higherIsGood: null,
    },
    {
      ...METRIC_DEFINITIONS.mer,
      value: cur.mer,
      prevValue: prev.mer,
      deltaPct: pctDelta(cur.mer, prev.mer),
      deltaUnit: '%',
      format: 'roas',
      isEstimated: false,
      channels: [...new Set([...cur.channels, ...adChannelCodes])],
      sparkline: cur.spark.mer,
      higherIsGood: true,
    },
    {
      ...METRIC_DEFINITIONS.logistics_pct,
      value: cur.logisticsPct,
      prevValue: prev.logisticsPct,
      deltaPct: ppDelta(cur.logisticsPct, prev.logisticsPct),
      deltaUnit: ' pp',
      format: 'pct',
      isEstimated: false,
      channels: poChannelCodes,
      sparkline: cur.spark.logistics_pct,
      higherIsGood: false,
    },
    {
      ...METRIC_DEFINITIONS.rto_rate,
      value: cur.rtoRate,
      prevValue: prev.rtoRate,
      deltaPct: ppDelta(cur.rtoRate, prev.rtoRate),
      deltaUnit: ' pp',
      format: 'pct',
      isEstimated: false,
      channels: [...new Set([...poChannelCodes, ...(cur.channels.includes('JM') ? ['JM'] : [])])],
      sparkline: cur.spark.rto_rate,
      higherIsGood: false,
    },
    {
      ...METRIC_DEFINITIONS.contribution_margin,
      value: cur.contributionMargin,
      prevValue: prev.contributionMargin,
      deltaPct: pctDelta(cur.contributionMargin, prev.contributionMargin),
      deltaUnit: '%',
      format: 'inr',
      isEstimated: cur.hasEstimatedCost,
      costCoveragePct: cur.costCoveragePct,
      channels: [...new Set([...cur.channels, ...adChannelCodes])],
      sparkline: cur.spark.contribution_margin,
      higherIsGood: true,
    },
  ]

  return {
    anchorIso,
    windows,
    tiles,
    current: cur,
    previous: prev,
  }
}

/**
 * Audits freshness, lag, missing COGS coverage, and cross-channel discrepancies.
 */
export function buildDataHealthAudit({
  masterPoRows = [],
  salesFeed = null,
  extraData = null,
  rulebook = null,
} = {}) {
  const salesRows = salesFeed?.sourceData?.sales || []
  const feedHealth = salesFeed?.sourceData?.health || []
  const detailedAds = extraData?.adsRows || []
  const jiomart = extraData?.jiomart || null

  const feeds = []

  // 1. Master POs
  let poMax = ''
  for (const r of masterPoRows) {
    const iso = toIsoDate(parseMMDDDate(r?.['DATE(MM-DD-YYYY)']) || parseMMDDDate(r?.['PO Released Date(MM-DD-YYYY)']))
    if (iso && iso > poMax) poMax = iso
  }
  feeds.push({ id: 'master_po', label: 'Master POs', rows: uniqueByPO(masterPoRows).length, latestDate: poMax || null })

  // 2. Q-Commerce Sales by Platform
  const salesMaxByPlat = new Map()
  const salesCountByPlat = new Map()
  for (const r of salesRows) {
    if (!r?.platform) continue
    salesCountByPlat.set(r.platform, (salesCountByPlat.get(r.platform) || 0) + 1)
    if (r.date && (!salesMaxByPlat.get(r.platform) || r.date > salesMaxByPlat.get(r.platform))) {
      salesMaxByPlat.set(r.platform, r.date)
    }
  }
  for (const plat of ['Swiggy Instamart', 'Blinkit', 'Amazon Vendor']) {
    feeds.push({
      id: `sales_${plat.toLowerCase().replace(/\s+/g, '_')}`,
      label: `Sales · ${plat}`,
      rows: salesCountByPlat.get(plat) || 0,
      latestDate: salesMaxByPlat.get(plat) || null,
    })
  }

  // 3. Inventory latest dates
  const invSources = feedHealth.filter(h => h?.source?.kind === 'inventory')
  for (const inv of invSources) {
    feeds.push({
      id: `inv_${inv.source.id}`,
      label: `Stock · ${inv.source.platform || inv.source.tab}`,
      rows: inv.accepted || 0,
      latestDate: inv.latestDate || null,
      error: inv.error || '',
    })
  }

  // 4. Detailed Ads
  let adsMax = ''
  for (const r of detailedAds) {
    if (r?.date && r.date > adsMax) adsMax = r.date
  }
  feeds.push({
    id: 'ads',
    label: 'Ads (7 Tabs)',
    rows: detailedAds.length,
    latestDate: adsMax || null,
    error: extraData?.adsError || '',
  })

  // 5. JioMart
  const jmSettlementMap = buildJioMartSettlementMap(jiomart)
  let jmMax = ''
  for (const o of jiomart?.orders || []) {
    const iso = resolveJioMartOrderIso(o, jmSettlementMap)
    if (iso && iso > jmMax) jmMax = iso
  }
  feeds.push({
    id: 'jiomart',
    label: 'JioMart Orders',
    rows: jiomart?.orders?.length || 0,
    latestDate: jmMax || null,
    error: jiomart?.error || '',
  })

  const referenceIso = feeds.reduce((max, f) => (f.latestDate && f.latestDate > max ? f.latestDate : max), '')

  const evaluatedFeeds = feeds.map(f => {
    if (f.error) return { ...f, status: 'error', lagDays: null }
    if (!f.rows) return { ...f, status: 'missing', lagDays: null }
    if (!f.latestDate || !referenceIso) return { ...f, status: 'ok', lagDays: 0 }
    const lagDays = Math.max(0, daysBetweenIso(f.latestDate, referenceIso) - 1)
    const status = lagDays >= 4 ? 'stale' : lagDays >= 2 ? 'lag' : 'fresh'
    return { ...f, status, lagDays }
  })

  const laggingFeeds = evaluatedFeeds.filter(f => f.status === 'lag' || f.status === 'stale')
  const errorFeeds = evaluatedFeeds.filter(f => f.status === 'error')

  // Discrepancies (PACX Slide 1 "more than the bank" & missing COGS check)
  const discrepancies = []
  const cur = rulebook?.current
  if (cur && cur.adRevenue > 0 && cur.netSales > 0 && cur.adRevenue > cur.netSales * 1.05) {
    discrepancies.push({
      id: 'ad_over_attribution',
      severity: 'warn',
      title: 'Ad revenue exceeds realized Net Sales',
      detail: `Ad platforms report ₹${Math.round(cur.adRevenue).toLocaleString('en-IN')} vs ₹${Math.round(cur.netSales).toLocaleString('en-IN')} net sales in ${rulebook.windows.current.label}.`,
    })
  }
  if (cur && cur.netSales > 0 && cur.costCoveragePct < 95) {
    discrepancies.push({
      id: 'missing_cogs',
      severity: 'warn',
      title: `COGS missing on ${(100 - cur.costCoveragePct).toFixed(0)}% of units`,
      detail: `Contribution margin is marked ≈ (estimated) until Product/GEM cost is mapped for all SKUs.`,
    })
  }
  if (jiomart?.metrics?.missingCostUnits > 0) {
    discrepancies.push({
      id: 'jiomart_missing_cost',
      severity: 'info',
      title: `${jiomart.metrics.missingCostUnits} JioMart units missing cost`,
      detail: 'Update Price working tab in JioMart sheet for exact profit.',
    })
  }

  const overallStatus = errorFeeds.length > 0 || laggingFeeds.some(f => f.status === 'stale')
    ? 'warn'
    : laggingFeeds.length > 0 || discrepancies.length > 0
      ? 'attention'
      : 'synced'

  return {
    referenceIso,
    overallStatus,
    feeds: evaluatedFeeds,
    laggingFeeds,
    errorFeeds,
    discrepancies,
  }
}

/**
 * Unifies top urgent action pills across Dispatch, Stock, Ads, Pricing, and Data Health.
 */
export function buildUnifiedActionAlerts({ snapshot = null, healthAudit = null } = {}) {
  const alerts = []
  const nearExpiry = snapshot?.poSummary?.nearExpiryCount || 0
  if (nearExpiry > 0) {
    alerts.push({
      id: 'dispatch_near_expiry',
      severity: 'critical',
      tab: 'dispatch',
      label: `${nearExpiry} Near-Expiry / Overdue POs`,
      detail: 'Open Dispatch SLA Queue',
    })
  }

  const stockoutPct = snapshot?.qcommerce?.kpis?.stockoutRate
  const lowDoiCount = (snapshot?.qcommerce?.skuPerformance || []).filter(s => s.stockStatus === 'OOS' || (s.doiDays != null && s.doiDays < 7)).length
  if (lowDoiCount > 0 || (stockoutPct != null && stockoutPct >= 10)) {
    alerts.push({
      id: 'stock_oos_doi',
      severity: 'warn',
      tab: 'stock',
      label: lowDoiCount > 0 ? `${lowDoiCount} SKUs OOS / <7d DOI` : `${stockoutPct.toFixed(1)}% Nodes OOS`,
      detail: 'Inspect Channel Stock',
    })
  }

  const zeroOrderWaste = snapshot?.ads?.waste?.zeroOrderSpend || 0
  if (zeroOrderWaste >= 500) {
    alerts.push({
      id: 'ads_waste',
      severity: 'warn',
      tab: 'ads',
      label: `₹${Math.round(zeroOrderWaste).toLocaleString('en-IN')} Zero-Order Ad Spend`,
      detail: 'Review Wasted Spend',
    })
  }

  const lossSkus = snapshot?.pricing?.summary?.lossSkus || 0
  if (lossSkus > 0) {
    alerts.push({
      id: 'pricing_loss',
      severity: 'warn',
      tab: 'pricing',
      label: `${lossSkus} Margin-Loss SKUs`,
      detail: 'Fix NLC / MRP',
    })
  }

  if (healthAudit?.laggingFeeds?.length > 0) {
    const first = healthAudit.laggingFeeds[0]
    alerts.push({
      id: 'data_lag',
      severity: 'info',
      tab: 'settings',
      label: `Lag: ${first.label} (${first.latestDate || 'no date'})`,
      detail: `${healthAudit.laggingFeeds.length} lagging feed(s)`,
    })
  }

  return alerts
}
