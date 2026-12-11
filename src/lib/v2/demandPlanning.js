import { buildCanonicalProductSignature } from './masterPoAnalytics.js'
import { normalizeAlias, salesDate, salesNumber } from './salesPrimitives.js'

const CLOSED_PO_STATUSES = new Set([
  'delivered',
  'rto',
  'cancelled',
  'canceled',
  'skipped due to over stock',
])

const PACK_SPEC_BY_ML = {
  5000: { kgPerUnit: 4.55, unitsPerBox: 4 },
  2000: { kgPerUnit: 1.82, unitsPerBox: 10 },
  1000: { kgPerUnit: 0.91, unitsPerBox: 10 },
  500: { kgPerUnit: 0.455, unitsPerBox: 20 },
  250: { kgPerUnit: 0.2275, unitsPerBox: 24 },
  200: { kgPerUnit: 0.182, unitsPerBox: 24 },
}

function shiftIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val))
}

function formatWindowLabel(fromIso, toIso) {
  if (!fromIso || !toIso) return ''
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const [, m1, d1] = fromIso.split('-').map(Number)
  const [, m2, d2] = toIso.split('-').map(Number)
  return `${d1} ${months[m1 - 1]}–${d2} ${months[m2 - 1]}`
}

export function normalizeMasterPoForPlanning(poRows = [], aliases = {}) {
  const specsBySig = new Map()
  const openPosByPlatSig = new Map()
  const allOpenPoRecords = []

  for (const raw of poRows || []) {
    const productName = String(raw['Product'] ?? '').trim()
    if (!productName) continue

    const platform = normalizeAlias(raw['Platform'], aliases) || 'Unknown'
    const sigInfo = buildCanonicalProductSignature(productName)
    const sig = sigInfo.signature

    const poQty = salesNumber(raw['PO Qty']) ?? 0
    const deliveredQty = salesNumber(raw['Delivered QTY']) ?? 0
    const tonnageKg = salesNumber(raw['Tonnage']) ?? 0
    const boxCount = salesNumber(raw['Box Count']) ?? 0
    const mrp = salesNumber(raw['MRP'])

    const spec = specsBySig.get(sig) || {
      signature: sig,
      canonicalName: productName,
      volumeMl: sigInfo.volumeMl,
      tonnageSum: 0,
      tonnageQtySum: 0,
      boxSum: 0,
      boxQtySum: 0,
      mrp: null,
    }
    if (poQty > 0 && tonnageKg > 0) {
      spec.tonnageSum += tonnageKg
      spec.tonnageQtySum += poQty
    }
    if (poQty > 0 && boxCount > 0) {
      spec.boxSum += boxCount
      spec.boxQtySum += poQty
    }
    if (mrp > 0) spec.mrp = mrp
    specsBySig.set(sig, spec)

    const status = String(raw['Status'] ?? '').trim()
    const statusLower = status.toLowerCase()
    const poNumber = String(raw['PO Number'] ?? '').trim()
    if (!poNumber || CLOSED_PO_STATUSES.has(statusLower)) continue

    const remainingQty = Math.max(0, poQty - deliveredQty)
    if (remainingQty <= 0) continue

    const appointmentDate = salesDate(raw['Appointment Date(MM-DD-YYYY)'], 'month-first-auto')
    const releasedDate = salesDate(raw['PO Released Date(MM-DD-YYYY)'], 'month-first-auto')
    const city = String(raw['City'] ?? raw['City '] ?? '').trim()
    const isNoStockBacklog = statusLower.includes('no stock')

    const key = `${platform}|${sig}`
    const agg = openPosByPlatSig.get(key) || {
      platform,
      signature: sig,
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      poCount: 0,
      nextAppointmentDate: null,
      latestReleasedDate: null,
      poRecords: [],
    }
    agg.openPoQty += remainingQty
    if (isNoStockBacklog) agg.noStockBacklogQty += remainingQty
    else agg.incomingPoQty += remainingQty
    agg.poCount += 1
    if (appointmentDate && (!agg.nextAppointmentDate || appointmentDate < agg.nextAppointmentDate)) {
      agg.nextAppointmentDate = appointmentDate
    }
    if (releasedDate && (!agg.latestReleasedDate || releasedDate > agg.latestReleasedDate)) {
      agg.latestReleasedDate = releasedDate
    }
    const rec = {
      poNumber,
      platform,
      city,
      productName,
      qty: remainingQty,
      status: status || 'Open',
      appointmentDate,
      releasedDate,
      isNoStockBacklog,
    }
    agg.poRecords.push(rec)
    openPosByPlatSig.set(key, agg)
    allOpenPoRecords.push(rec)
  }

  const resolvedSpecs = new Map()
  for (const [sig, spec] of specsBySig.entries()) {
    const fallback = PACK_SPEC_BY_ML[spec.volumeMl] || { kgPerUnit: 0.91, unitsPerBox: 10 }
    resolvedSpecs.set(sig, {
      signature: sig,
      canonicalName: spec.canonicalName,
      kgPerUnit: spec.tonnageQtySum > 0 ? spec.tonnageSum / spec.tonnageQtySum : fallback.kgPerUnit,
      unitsPerBox: spec.boxSum > 0 ? spec.boxQtySum / spec.boxSum : fallback.unitsPerBox,
      mrp: spec.mrp,
    })
  }

  return { specsBySig: resolvedSpecs, openPosByPlatSig, allOpenPoRecords }
}

export function buildDemandAndInventoryPlan({
  salesRows = [],
  inventoryRows = [],
  masterPoRows = [],
  aliases = {},
  targetCoverDays = 40,
  safetyDays = 10,
} = {}) {
  const poData = normalizeMasterPoForPlanning(masterPoRows, aliases)

  // Determine 3 rolling 30-day windows ending on max sales date
  const maxSalesDate = salesRows.reduce((max, r) => (!max || r.date > max ? r.date : max), '')
  const w3End = maxSalesDate || new Date().toISOString().slice(0, 10)
  const w3Start = shiftIso(w3End, -29)
  const w2End = shiftIso(w3Start, -1)
  const w2Start = shiftIso(w2End, -29)
  const w1End = shiftIso(w2Start, -1)
  const w1Start = shiftIso(w1End, -29)

  const windows = {
    w1: { start: w1Start, end: w1End, label: formatWindowLabel(w1Start, w1End) },
    w2: { start: w2Start, end: w2End, label: formatWindowLabel(w2Start, w2End) },
    w3: { start: w3Start, end: w3End, label: formatWindowLabel(w3Start, w3End) },
  }

  // Aggregate sales by (platform, signature) across the 3 rolling 30-day windows
  const salesByPlatSig = new Map()
  const sigByPlatCode = new Map()
  for (const row of salesRows) {
    if (!row.date || row.date < w1Start || row.date > w3End) continue
    const sigInfo = buildCanonicalProductSignature(row.productName, row.variant)
    const sig = sigInfo.signature
    if (row.itemCode) sigByPlatCode.set(`${row.platform}|${row.itemCode}`, sig)
    const key = `${row.platform}|${sig}`
    const agg = salesByPlatSig.get(key) || {
      platform: row.platform,
      signature: sig,
      productName: row.variant ? `${row.productName} (${row.variant})` : row.productName,
      itemCode: row.itemCode,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
      w3NetRevenue: 0,
      volumeMl: sigInfo.volumeMl,
    }
    const units = row.units ?? 0
    if (row.date >= w3Start) {
      agg.w3Units += units
      agg.w3NetRevenue += row.netSales ?? 0
    } else if (row.date >= w2Start) {
      agg.w2Units += units
    } else if (row.date >= w1Start) {
      agg.w1Units += units
    }
    salesByPlatSig.set(key, agg)
  }

  // Aggregate latest inventory snapshot by (platform, signature)
  const invByPlatSig = new Map()
  for (const row of inventoryRows) {
    const sigInfo = buildCanonicalProductSignature(row.productName)
    const sig = (row.itemCode && sigByPlatCode.get(`${row.platform}|${row.itemCode}`)) || sigInfo.signature
    const key = `${row.platform}|${sig}`
    const agg = invByPlatSig.get(key) || {
      platform: row.platform,
      signature: sig,
      productName: row.productName,
      itemCode: row.itemCode,
      stockHoldQty: 0,
      platformOpenPoQty: 0,
      nodes: 0,
      oosNodes: 0,
      dohSum: 0,
      dohCount: 0,
      volumeMl: sigInfo.volumeMl,
    }
    const qty = row.stockQty ?? 0
    agg.stockHoldQty += qty
    agg.platformOpenPoQty += row.openPoQty ?? 0
    agg.nodes += 1
    if (row.stockQty != null && row.stockQty <= 0) agg.oosNodes += 1
    if (row.daysOnHand != null) {
      agg.dohSum += row.daysOnHand
      agg.dohCount += 1
    }
    invByPlatSig.set(key, agg)
  }

  // Union of all active (platform, signature) keys from sales, inventory, and open POs
  const allKeys = new Set([
    ...salesByPlatSig.keys(),
    ...invByPlatSig.keys(),
    ...poData.openPosByPlatSig.keys(),
  ])

  const platformSkuInventory = []
  const skuPlanMap = new Map()

  for (const key of allKeys) {
    const s = salesByPlatSig.get(key)
    const inv = invByPlatSig.get(key)
    const po = poData.openPosByPlatSig.get(key)
    const sep = key.indexOf('|')
    const platform = key.slice(0, sep)
    const sig = key.slice(sep + 1)
    const spec = poData.specsBySig.get(sig)
    const volumeMl = s?.volumeMl || inv?.volumeMl || 1000
    const packFallback = PACK_SPEC_BY_ML[volumeMl] || { kgPerUnit: 0.91, unitsPerBox: 10 }
    const kgPerUnit = spec?.kgPerUnit ?? packFallback.kgPerUnit
    const unitsPerBox = spec?.unitsPerBox ?? packFallback.unitsPerBox
    const canonicalName = spec?.canonicalName || s?.productName || inv?.productName || po?.poRecords?.[0]?.productName || sig

    const w1Units = s?.w1Units ?? 0
    const w2Units = s?.w2Units ?? 0
    const w3Units = s?.w3Units ?? 0
    const total90dUnits = w1Units + w2Units + w3Units

    // Trend-weighted monthly velocity: 50% latest 30d + 30% prior 30d + 20% 60-90d ago
    const baseMonthlyVelocity = (0.5 * w3Units) + (0.3 * w2Units) + (0.2 * w1Units)
    const priorAvg = (w1Units + w2Units) / 2
    const trendPct = priorAvg > 0 ? ((w3Units - priorAvg) / priorAvg) * 100 : (w3Units > 0 && total90dUnits === w3Units ? 0 : null)
    const trendMultiplier = trendPct != null ? clamp(1 + (trendPct / 100) * 0.25, 0.80, 1.30) : 1

    const forecast30dDemand = Math.round(baseMonthlyVelocity * trendMultiplier)
    const dailyRunRate = forecast30dDemand / 30
    const last30dRunRate = w3Units / 30

    const stockHoldQty = inv?.stockHoldQty ?? 0
    const hasStockFeed = Boolean(inv)
    const daysOnStockHold = dailyRunRate > 0
      ? stockHoldQty / dailyRunRate
      : (hasStockFeed && stockHoldQty === 0 ? 0 : (inv?.dohCount > 0 ? inv.dohSum / inv.dohCount : null))

    const masterOpenPoQty = po?.openPoQty ?? 0
    const masterIncomingPoQty = po?.incomingPoQty ?? 0
    const noStockBacklogQty = po?.noStockBacklogQty ?? 0
    const platformOpenPoQty = inv?.platformOpenPoQty ?? 0
    const effectiveOpenPoQty = Math.max(masterOpenPoQty, platformOpenPoQty)
    const effectiveIncomingPoQty = masterIncomingPoQty > 0 ? masterIncomingPoQty : platformOpenPoQty
    const nextAppointmentDate = po?.nextAppointmentDate ?? null

    // Target stock cover = forecast30dDemand * (targetCoverDays / 30)
    const grossTargetUnits = Math.round(dailyRunRate * targetCoverDays)
    const netPosition = stockHoldQty + effectiveIncomingPoQty
    const recommendedPlanQty = Math.max(0, grossTargetUnits - netPosition) + noStockBacklogQty

    // Refill action for platform-SKU inventory view
    const daysAfterIncomingPo = dailyRunRate > 0
      ? (stockHoldQty + effectiveIncomingPoQty) / dailyRunRate
      : daysOnStockHold

    let refillStatus = 'Healthy'
    let refillAction = 'Sufficient cover'
    if (noStockBacklogQty > 0) {
      refillStatus = 'Urgent: No Stock PO'
      refillAction = `Produce & ship ${noStockBacklogQty.toLocaleString('en-IN')} backlog units immediately`
    } else if (hasStockFeed && stockHoldQty === 0 && effectiveIncomingPoQty === 0 && dailyRunRate > 0) {
      refillStatus = 'Urgent Refill'
      refillAction = `Out of stock — refill ${Math.max(1, Math.round(dailyRunRate * (30 + safetyDays))).toLocaleString('en-IN')} units (${Math.ceil(Math.max(1, dailyRunRate * (30 + safetyDays)) / unitsPerBox)} boxes)`
    } else if (daysOnStockHold != null && daysOnStockHold < 14) {
      if (effectiveIncomingPoQty > 0 && daysAfterIncomingPo != null && daysAfterIncomingPo >= 18) {
        refillStatus = 'Incoming PO Covered'
        refillAction = `PO qty ${effectiveIncomingPoQty.toLocaleString('en-IN')} arrives ${nextAppointmentDate || 'pending appt'} (extends cover to ${daysAfterIncomingPo.toFixed(0)}d)`
      } else {
        refillStatus = 'Refill Soon'
        refillAction = `Refill ${recommendedPlanQty.toLocaleString('en-IN')} units (${Math.ceil(recommendedPlanQty / unitsPerBox)} boxes) — ${daysOnStockHold.toFixed(1)}d stock left`
      }
    } else if (daysOnStockHold != null && daysOnStockHold > 45) {
      refillStatus = 'Overstock'
      refillAction = `Pause refills (${daysOnStockHold.toFixed(0)}d cover on hand)`
    } else if (!hasStockFeed && recommendedPlanQty === 0) {
      refillStatus = 'No Stock Feed'
      refillAction = 'Awaiting latest warehouse stock snapshot'
    }

    const platRow = {
      key,
      platform,
      signature: sig,
      canonicalName,
      itemCode: s?.itemCode || inv?.itemCode || '',
      w1Units,
      w2Units,
      w3Units,
      trendPct,
      forecast30dDemand,
      dailyRunRate,
      last30dRunRate,
      stockHoldQty,
      hasStockFeed,
      daysOnStockHold,
      oosNodes: inv?.oosNodes ?? 0,
      totalNodes: inv?.nodes ?? 0,
      openPoQty: effectiveOpenPoQty,
      incomingPoQty: effectiveIncomingPoQty,
      noStockBacklogQty,
      poCount: po?.poCount ?? 0,
      nextAppointmentDate,
      poRecords: po?.poRecords ?? [],
      netPosition,
      recommendedPlanQty,
      recommendedBoxes: Math.ceil(recommendedPlanQty / unitsPerBox),
      recommendedTonnageKg: recommendedPlanQty * kgPerUnit,
      kgPerUnit,
      unitsPerBox,
      refillStatus,
      refillAction,
    }
    platformSkuInventory.push(platRow)

    // Consolidate by canonical SKU for the Factory Production Plan table
    const pAgg = skuPlanMap.get(sig) || {
      signature: sig,
      canonicalName,
      kgPerUnit,
      unitsPerBox,
      platforms: new Set(),
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
      forecast30dDemand: 0,
      stockHoldQty: 0,
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      nextAppointmentDate: null,
      recommendedPlanQty: 0,
    }
    pAgg.platforms.add(platform)
    pAgg.w1Units += w1Units
    pAgg.w2Units += w2Units
    pAgg.w3Units += w3Units
    pAgg.forecast30dDemand += forecast30dDemand
    pAgg.stockHoldQty += stockHoldQty
    pAgg.openPoQty += effectiveOpenPoQty
    pAgg.incomingPoQty += effectiveIncomingPoQty
    pAgg.noStockBacklogQty += noStockBacklogQty
    if (nextAppointmentDate && (!pAgg.nextAppointmentDate || nextAppointmentDate < pAgg.nextAppointmentDate)) {
      pAgg.nextAppointmentDate = nextAppointmentDate
    }
    pAgg.recommendedPlanQty += recommendedPlanQty
    skuPlanMap.set(sig, pAgg)
  }

  const productionPlanRows = [...skuPlanMap.values()].map(r => {
    const dailyRunRate = r.forecast30dDemand / 30
    const priorAvg = (r.w1Units + r.w2Units) / 2
    const trendPct = priorAvg > 0 ? ((r.w3Units - priorAvg) / priorAvg) * 100 : null
    const netPosition = r.stockHoldQty + r.incomingPoQty
    const daysOnStockHold = dailyRunRate > 0 ? r.stockHoldQty / dailyRunRate : null
    const planBoxes = Math.ceil(r.recommendedPlanQty / r.unitsPerBox)
    const planTonnageKg = r.recommendedPlanQty * r.kgPerUnit

    let planStatus = 'Healthy'
    if (r.noStockBacklogQty > 0 || (daysOnStockHold != null && daysOnStockHold < 7 && r.recommendedPlanQty > 0)) {
      planStatus = 'Urgent Produce'
    } else if (r.recommendedPlanQty > 0) {
      planStatus = 'Refill Soon'
    } else if (r.incomingPoQty > 0 && daysOnStockHold != null && daysOnStockHold < 15) {
      planStatus = 'PO Covered'
    } else if (daysOnStockHold != null && daysOnStockHold > 45) {
      planStatus = 'Overstock'
    }

    return {
      ...r,
      platforms: [...r.platforms].sort(),
      dailyRunRate,
      trendPct,
      netPosition,
      daysOnStockHold,
      planQty: r.recommendedPlanQty,
      planBoxes,
      planTonnageKg,
      planStatus,
    }
  }).sort((a, b) => b.planQty - a.planQty || b.forecast30dDemand - a.forecast30dDemand)

  platformSkuInventory.sort((a, b) => {
    const rank = s => (s.startsWith('Urgent') ? 0 : s === 'Refill Soon' ? 1 : s === 'Incoming PO Covered' ? 2 : s === 'Healthy' ? 3 : 4)
    return rank(a.refillStatus) - rank(b.refillStatus) || b.forecast30dDemand - a.forecast30dDemand
  })

  const totals = productionPlanRows.reduce((acc, r) => ({
    w1Units: acc.w1Units + r.w1Units,
    w2Units: acc.w2Units + r.w2Units,
    w3Units: acc.w3Units + r.w3Units,
    forecast30dDemand: acc.forecast30dDemand + r.forecast30dDemand,
    stockHoldQty: acc.stockHoldQty + r.stockHoldQty,
    openPoQty: acc.openPoQty + r.openPoQty,
    incomingPoQty: acc.incomingPoQty + r.incomingPoQty,
    noStockBacklogQty: acc.noStockBacklogQty + r.noStockBacklogQty,
    planQty: acc.planQty + r.planQty,
    planBoxes: acc.planBoxes + r.planBoxes,
    planTonnageKg: acc.planTonnageKg + r.planTonnageKg,
  }), {
    w1Units: 0,
    w2Units: 0,
    w3Units: 0,
    forecast30dDemand: 0,
    stockHoldQty: 0,
    openPoQty: 0,
    incomingPoQty: 0,
    noStockBacklogQty: 0,
    planQty: 0,
    planBoxes: 0,
    planTonnageKg: 0,
  })

  return {
    windows,
    targetCoverDays,
    productionPlanRows,
    platformSkuInventory,
    openPoRecords: poData.allOpenPoRecords,
    totals,
  }
}
