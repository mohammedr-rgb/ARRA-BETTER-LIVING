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

const NORMAL_BOX_CITIES = new Set([
  'chennai',
  'coimbatore',
  'bangalore',
  'bengaluru',
  'hyderabad',
  'secunderabad',
  'tamil nadu',
  'tamilnadu',
  // Tamil Nadu districts & cities
  'salem',
  'trichy',
  'tiruchirappalli',
  'madurai',
  'tirupur',
  'tiruppur',
  'erode',
  'vellore',
  'thanjavur',
  'tirunelveli',
  'thoothukudi',
  'tuticorin',
  'kanchipuram',
  'kancheepuram',
  'tiruvallur',
  'thiruvallur',
  'chengalpattu',
  'karur',
  'hosur',
  'dindigul',
  'nagercoil',
  'cuddalore',
  'kumbakonam',
  'ranipet',
  'sivakasi',
  'namakkal',
  'pollachi',
  'ambattur',
  'avadi',
  'tambaram',
  'ooty',
  'udagamandalam',
  'krishnagiri',
  'dharmapuri',
  'villupuram',
  'virudhunagar',
  'theni',
  'nagapattinam',
  'pudukkottai',
  'ramanathapuram',
  'ariyalur',
  'perambalur',
  'tenkasi',
  'kallakurichi',
  'tirupattur',
  'mayiladuthurai',
  'nilgiris',
  'kanyakumari',
  'tiruvannamalai',
])

function cleanGeoToken(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:city|district|feeder|warehouse)\b/g, ' ')
    .replace(/[-_,./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Classifies carton requirement for dispatch and planning across all platforms
 * (Swiggy Instamart, Amazon Vendor, Blinkit, etc.):
 * - Normal Box: Chennai, Coimbatore, Tamil Nadu cities/state, Bangalore (Bengaluru), Hyderabad
 * - White Box: All other cities
 */
export function boxTypeForLocation({ city = '', state = '', facilityName = '' } = {}) {
  const normState = cleanGeoToken(state)
  if (normState === 'tamil nadu' || normState === 'tamilnadu' || normState === 'tn') {
    return 'Normal Box'
  }

  const normCity = cleanGeoToken(city)
  if (normCity) {
    if (normCity.includes('tamil nadu') || normCity.includes('tamilnadu')) return 'Normal Box'
    if (NORMAL_BOX_CITIES.has(normCity)) return 'Normal Box'
    const firstWord = normCity.split(' ')[0]
    if (NORMAL_BOX_CITIES.has(firstWord)) return 'Normal Box'
    for (const token of NORMAL_BOX_CITIES) {
      if (token.length >= 5 && normCity.includes(token)) return 'Normal Box'
    }
    return 'White Box'
  }

  const normFacility = cleanGeoToken(facilityName)
  if (normFacility) {
    for (const token of NORMAL_BOX_CITIES) {
      if (token.length >= 5 && normFacility.includes(token)) return 'Normal Box'
    }
  }

  return 'White Box'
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

function csvCell(value) {
  if (value == null) return ''
  const s = String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function normalizeMasterPoForPlanning(poRows = [], aliases = {}) {
  const specsBySig = new Map()
  const openPosByPlatSig = new Map()
  const openPosByDetailKey = new Map()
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
    const city = String(raw['City'] ?? raw['City '] ?? raw['CITY'] ?? '').trim()
    const state = String(raw['State'] ?? '').trim()
    const facilityName = String(raw['FacilityName'] ?? '').trim()
    const boxType = boxTypeForLocation({ platform, city, state, facilityName })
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
      boxType,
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

    const cityLabel = city || 'Unspecified'
    const dKey = `${platform}|${cityLabel}|${boxType}|${sig}`
    const dAgg = openPosByDetailKey.get(dKey) || {
      platform,
      city: cityLabel,
      state,
      boxType,
      signature: sig,
      productName,
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      nextAppointmentDate: null,
    }
    dAgg.openPoQty += remainingQty
    if (isNoStockBacklog) dAgg.noStockBacklogQty += remainingQty
    else dAgg.incomingPoQty += remainingQty
    if (appointmentDate && (!dAgg.nextAppointmentDate || appointmentDate < dAgg.nextAppointmentDate)) {
      dAgg.nextAppointmentDate = appointmentDate
    }
    openPosByDetailKey.set(dKey, dAgg)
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

  return { specsBySig: resolvedSpecs, openPosByPlatSig, openPosByDetailKey, allOpenPoRecords }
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

  // Aggregate sales by (platform, signature) and detailed (platform, city, boxType, signature)
  const salesByPlatSig = new Map()
  const salesDetailMap = new Map()
  const boxDemandBySig = new Map()
  const sigByPlatCode = new Map()

  for (const row of salesRows) {
    if (!row.date || row.date < w1Start || row.date > w3End) continue
    const sigInfo = buildCanonicalProductSignature(row.productName, row.variant)
    const sig = sigInfo.signature
    if (row.itemCode) sigByPlatCode.set(`${row.platform}|${row.itemCode}`, sig)

    const units = row.units ?? 0
    const cityLabel = String(row.city || '').trim() || 'Unspecified'
    const stateLabel = String(row.state || '').trim()
    const boxType = boxTypeForLocation({ platform: row.platform, city: cityLabel, state: stateLabel, facilityName: row.cluster })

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
    if (row.date >= w3Start) {
      agg.w3Units += units
      agg.w3NetRevenue += row.netSales ?? 0
    } else if (row.date >= w2Start) {
      agg.w2Units += units
    } else if (row.date >= w1Start) {
      agg.w1Units += units
    }
    salesByPlatSig.set(key, agg)

    // Box split weighted by 3-month demand per SKU
    const boxAgg = boxDemandBySig.get(sig) || { normalWeighted: 0, whiteWeighted: 0, normalAvgUnits: 0, whiteAvgUnits: 0 }
    const weight = row.date >= w3Start ? 0.5 : row.date >= w2Start ? 0.3 : 0.2
    if (boxType === 'Normal Box') {
      boxAgg.normalWeighted += units * weight
      boxAgg.normalAvgUnits += units / 3
    } else {
      boxAgg.whiteWeighted += units * weight
      boxAgg.whiteAvgUnits += units / 3
    }
    boxDemandBySig.set(sig, boxAgg)

    // Granular (platform, city, boxType, signature) sales for Detailed Plan CSV export
    const dKey = `${row.platform}|${cityLabel}|${boxType}|${sig}`
    const dAgg = salesDetailMap.get(dKey) || {
      platform: row.platform,
      city: cityLabel,
      state: stateLabel,
      boxType,
      signature: sig,
      productName: row.variant ? `${row.productName} (${row.variant})` : row.productName,
      volumeMl: sigInfo.volumeMl,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
    }
    if (stateLabel && !dAgg.state) dAgg.state = stateLabel
    if (row.date >= w3Start) dAgg.w3Units += units
    else if (row.date >= w2Start) dAgg.w2Units += units
    else if (row.date >= w1Start) dAgg.w1Units += units
    salesDetailMap.set(dKey, dAgg)
  }

  // Fallback box-type demand weight from open POs when SKU has no recent sales
  for (const poRec of poData.allOpenPoRecords) {
    const sig = buildCanonicalProductSignature(poRec.productName).signature
    const boxAgg = boxDemandBySig.get(sig) || { normalWeighted: 0, whiteWeighted: 0, normalAvgUnits: 0, whiteAvgUnits: 0 }
    if (poRec.boxType === 'Normal Box') boxAgg.normalWeighted += poRec.qty * 0.01
    else boxAgg.whiteWeighted += poRec.qty * 0.01
    boxDemandBySig.set(sig, boxAgg)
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
    const avgMonthlySalesQty = total90dUnits / 3
    const avgMonthlySalesTonnageKg = avgMonthlySalesQty * kgPerUnit

    // Trend-weighted monthly velocity: 50% latest 30d + 30% prior 30d + 20% 60-90d ago
    const baseMonthlyVelocity = (0.5 * w3Units) + (0.3 * w2Units) + (0.2 * w1Units)
    const priorAvg = (w1Units + w2Units) / 2
    const trendPct = priorAvg > 0 ? ((w3Units - priorAvg) / priorAvg) * 100 : (w3Units > 0 && total90dUnits === w3Units ? 0 : null)
    const trendMultiplier = trendPct != null ? clamp(1 + (trendPct / 100) * 0.25, 0.80, 1.30) : 1

    const forecast30dDemand = Math.round(baseMonthlyVelocity * trendMultiplier)
    const forecastTonnageKg = forecast30dDemand * kgPerUnit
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
      avgMonthlySalesQty,
      avgMonthlySalesTonnageKg,
      trendPct,
      forecast30dDemand,
      forecastTonnageKg,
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

    // Consolidate by canonical SKU for the Factory Production Plan Summary table
    const pAgg = skuPlanMap.get(sig) || {
      signature: sig,
      canonicalName,
      mrp: spec?.mrp ?? null,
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
    const avgMonthlySalesQty = (r.w1Units + r.w2Units + r.w3Units) / 3
    const avgMonthlySalesTonnageKg = avgMonthlySalesQty * r.kgPerUnit
    const forecastTonnageKg = r.forecast30dDemand * r.kgPerUnit
    const dailyRunRate = r.forecast30dDemand / 30
    const priorAvg = (r.w1Units + r.w2Units) / 2
    const trendPct = priorAvg > 0 ? ((r.w3Units - priorAvg) / priorAvg) * 100 : null
    const netPosition = r.stockHoldQty + r.incomingPoQty
    const daysOnStockHold = dailyRunRate > 0 ? r.stockHoldQty / dailyRunRate : null
    const planQty = r.recommendedPlanQty
    const planBoxes = Math.ceil(planQty / r.unitsPerBox)
    const planTonnageKg = planQty * r.kgPerUnit

    const boxDem = boxDemandBySig.get(r.signature) || { normalWeighted: 1, whiteWeighted: 0, normalAvgUnits: 0, whiteAvgUnits: 0 }
    const totalBoxWeight = boxDem.normalWeighted + boxDem.whiteWeighted
    const normalShare = totalBoxWeight > 0 ? boxDem.normalWeighted / totalBoxWeight : 1
    const normalBoxQty = planQty > 0 ? Math.round(planQty * normalShare) : 0
    const whiteBoxQty = planQty > 0 ? Math.max(0, planQty - normalBoxQty) : 0
    const normalBoxCount = normalBoxQty > 0 ? Math.max(1, Math.ceil(normalBoxQty / r.unitsPerBox)) : 0
    const whiteBoxCount = whiteBoxQty > 0 ? Math.max(1, Math.ceil(whiteBoxQty / r.unitsPerBox)) : 0
    const normalBoxTonnageKg = normalBoxQty * r.kgPerUnit
    const whiteBoxTonnageKg = whiteBoxQty * r.kgPerUnit

    let planStatus = 'Healthy'
    if (r.noStockBacklogQty > 0 || (daysOnStockHold != null && daysOnStockHold < 7 && planQty > 0)) {
      planStatus = 'Urgent Produce'
    } else if (planQty > 0) {
      planStatus = 'Refill Soon'
    } else if (r.incomingPoQty > 0 && daysOnStockHold != null && daysOnStockHold < 15) {
      planStatus = 'PO Covered'
    } else if (daysOnStockHold != null && daysOnStockHold > 45) {
      planStatus = 'Overstock'
    }

    return {
      ...r,
      platforms: [...r.platforms].sort(),
      avgMonthlySalesQty,
      avgMonthlySalesTonnageKg,
      forecastTonnageKg,
      dailyRunRate,
      trendPct,
      netPosition,
      daysOnStockHold,
      planQty,
      planBoxes,
      planTonnageKg,
      normalAvgSalesQty: boxDem.normalAvgUnits,
      normalAvgSalesTonnageKg: boxDem.normalAvgUnits * r.kgPerUnit,
      whiteAvgSalesQty: boxDem.whiteAvgUnits,
      whiteAvgSalesTonnageKg: boxDem.whiteAvgUnits * r.kgPerUnit,
      normalBoxQty,
      normalBoxCount,
      normalBoxTonnageKg,
      whiteBoxQty,
      whiteBoxCount,
      whiteBoxTonnageKg,
      planStatus,
    }
  }).sort((a, b) => b.planQty - a.planQty || b.forecast30dDemand - a.forecast30dDemand)

  // Detailed (Platform, City, Box Type, SKU) breakdown for ⬇ Download Plan export
  const planBySig = new Map(productionPlanRows.map(r => [r.signature, r]))
  const allDetailKeys = new Set([...salesDetailMap.keys(), ...poData.openPosByDetailKey.keys()])
  const detailWeightedTotalBySig = new Map()

  const rawDetailedRows = [...allDetailKeys].map(dKey => {
    const s = salesDetailMap.get(dKey)
    const po = poData.openPosByDetailKey.get(dKey)
    const parts = dKey.split('|')
    const platform = parts[0]
    const city = parts[1]
    const boxType = parts[2]
    const sig = parts.slice(3).join('|')
    const skuSummary = planBySig.get(sig)
    const spec = poData.specsBySig.get(sig)
    const volumeMl = s?.volumeMl || 1000
    const packFallback = PACK_SPEC_BY_ML[volumeMl] || { kgPerUnit: 0.91, unitsPerBox: 10 }
    const kgPerUnit = skuSummary?.kgPerUnit ?? spec?.kgPerUnit ?? packFallback.kgPerUnit
    const unitsPerBox = skuSummary?.unitsPerBox ?? spec?.unitsPerBox ?? packFallback.unitsPerBox
    const canonicalName = skuSummary?.canonicalName || spec?.canonicalName || s?.productName || po?.productName || sig

    const w1Units = s?.w1Units ?? 0
    const w2Units = s?.w2Units ?? 0
    const w3Units = s?.w3Units ?? 0
    const weighted = (0.5 * w3Units) + (0.3 * w2Units) + (0.2 * w1Units) + ((po?.noStockBacklogQty ?? 0) * 0.5)
    detailWeightedTotalBySig.set(sig, (detailWeightedTotalBySig.get(sig) || 0) + weighted)

    return {
      platform,
      city,
      state: s?.state || po?.state || '',
      boxType,
      signature: sig,
      canonicalName,
      mrp: spec?.mrp ?? skuSummary?.mrp ?? null,
      unitsPerBox,
      kgPerUnit,
      w1Units,
      w2Units,
      w3Units,
      avgMonthlySalesQty: (w1Units + w2Units + w3Units) / 3,
      avgMonthlySalesTonnageKg: ((w1Units + w2Units + w3Units) / 3) * kgPerUnit,
      openPoQty: po?.openPoQty ?? 0,
      incomingPoQty: po?.incomingPoQty ?? 0,
      noStockBacklogQty: po?.noStockBacklogQty ?? 0,
      nextAppointmentDate: po?.nextAppointmentDate ?? null,
      weighted,
    }
  })

  const detailedPlanRows = rawDetailedRows.map(r => {
    const skuSummary = planBySig.get(r.signature)
    const totalWeight = detailWeightedTotalBySig.get(r.signature) || 0
    const share = totalWeight > 0 ? r.weighted / totalWeight : 0
    const forecast30dDemand = skuSummary ? Math.round(skuSummary.forecast30dDemand * share) : 0
    const allocatedPlanQty = skuSummary ? Math.round(skuSummary.planQty * share) : 0
    const allocatedPlanBoxes = allocatedPlanQty > 0 ? Math.max(1, Math.ceil(allocatedPlanQty / r.unitsPerBox)) : 0
    const allocatedPlanTonnageKg = allocatedPlanQty * r.kgPerUnit
    return {
      ...r,
      forecast30dDemand,
      forecastTonnageKg: forecast30dDemand * r.kgPerUnit,
      allocatedPlanQty,
      allocatedPlanBoxes,
      allocatedPlanTonnageKg,
    }
  }).sort((a, b) => b.allocatedPlanQty - a.allocatedPlanQty || b.avgMonthlySalesQty - a.avgMonthlySalesQty)

  platformSkuInventory.sort((a, b) => {
    const rank = s => (s.startsWith('Urgent') ? 0 : s === 'Refill Soon' ? 1 : s === 'Incoming PO Covered' ? 2 : s === 'Healthy' ? 3 : 4)
    return rank(a.refillStatus) - rank(b.refillStatus) || b.forecast30dDemand - a.forecast30dDemand
  })

  const totals = productionPlanRows.reduce((acc, r) => ({
    w1Units: acc.w1Units + r.w1Units,
    w2Units: acc.w2Units + r.w2Units,
    w3Units: acc.w3Units + r.w3Units,
    avgMonthlySalesQty: acc.avgMonthlySalesQty + r.avgMonthlySalesQty,
    avgMonthlySalesTonnageKg: acc.avgMonthlySalesTonnageKg + r.avgMonthlySalesTonnageKg,
    forecast30dDemand: acc.forecast30dDemand + r.forecast30dDemand,
    forecastTonnageKg: acc.forecastTonnageKg + r.forecastTonnageKg,
    stockHoldQty: acc.stockHoldQty + r.stockHoldQty,
    openPoQty: acc.openPoQty + r.openPoQty,
    incomingPoQty: acc.incomingPoQty + r.incomingPoQty,
    noStockBacklogQty: acc.noStockBacklogQty + r.noStockBacklogQty,
    planQty: acc.planQty + r.planQty,
    planBoxes: acc.planBoxes + r.planBoxes,
    planTonnageKg: acc.planTonnageKg + r.planTonnageKg,
    normalAvgSalesQty: acc.normalAvgSalesQty + r.normalAvgSalesQty,
    normalAvgSalesTonnageKg: acc.normalAvgSalesTonnageKg + r.normalAvgSalesTonnageKg,
    normalBoxQty: acc.normalBoxQty + r.normalBoxQty,
    normalBoxCount: acc.normalBoxCount + r.normalBoxCount,
    normalBoxTonnageKg: acc.normalBoxTonnageKg + r.normalBoxTonnageKg,
    whiteAvgSalesQty: acc.whiteAvgSalesQty + r.whiteAvgSalesQty,
    whiteAvgSalesTonnageKg: acc.whiteAvgSalesTonnageKg + r.whiteAvgSalesTonnageKg,
    whiteBoxQty: acc.whiteBoxQty + r.whiteBoxQty,
    whiteBoxCount: acc.whiteBoxCount + r.whiteBoxCount,
    whiteBoxTonnageKg: acc.whiteBoxTonnageKg + r.whiteBoxTonnageKg,
  }), {
    w1Units: 0,
    w2Units: 0,
    w3Units: 0,
    avgMonthlySalesQty: 0,
    avgMonthlySalesTonnageKg: 0,
    forecast30dDemand: 0,
    forecastTonnageKg: 0,
    stockHoldQty: 0,
    openPoQty: 0,
    incomingPoQty: 0,
    noStockBacklogQty: 0,
    planQty: 0,
    planBoxes: 0,
    planTonnageKg: 0,
    normalAvgSalesQty: 0,
    normalAvgSalesTonnageKg: 0,
    normalBoxQty: 0,
    normalBoxCount: 0,
    normalBoxTonnageKg: 0,
    whiteAvgSalesQty: 0,
    whiteAvgSalesTonnageKg: 0,
    whiteBoxQty: 0,
    whiteBoxCount: 0,
    whiteBoxTonnageKg: 0,
  })

  const boxTypeSummary = [
    {
      boxType: 'Normal Box',
      citiesRule: 'Chennai, Coimbatore, Tamil Nadu, Bangalore, Hyderabad (all platforms incl. Amazon Vendor)',
      avgMonthlySalesQty: totals.normalAvgSalesQty,
      avgMonthlySalesTonnageKg: totals.normalAvgSalesTonnageKg,
      planQty: totals.normalBoxQty,
      planBoxes: totals.normalBoxCount,
      planTonnageKg: totals.normalBoxTonnageKg,
    },
    {
      boxType: 'White Box',
      citiesRule: 'Other cities (all platforms incl. Amazon Vendor)',
      avgMonthlySalesQty: totals.whiteAvgSalesQty,
      avgMonthlySalesTonnageKg: totals.whiteAvgSalesTonnageKg,
      planQty: totals.whiteBoxQty,
      planBoxes: totals.whiteBoxCount,
      planTonnageKg: totals.whiteBoxTonnageKg,
    },
  ]

  return {
    windows,
    targetCoverDays,
    productionPlanRows,
    detailedPlanRows,
    boxTypeSummary,
    platformSkuInventory,
    openPoRecords: poData.allOpenPoRecords,
    totals,
  }
}

/**
 * Generates full multi-section CSV lines for the ⬇ Download Plan export, keeping
 * granular 3-month, city, platform, box-type, open PO, and inventory details intact.
 */
export function buildDetailedPlanCsvLines(plan) {
  const lines = []
  const w = plan.windows
  lines.push(`Demand Planning & Detailed Production Plan (${plan.targetCoverDays}d Cover)`)
  lines.push(`3-Month Sales Windows,${w.w1.label} -> ${w.w2.label} -> ${w.w3.label}`)
  lines.push('')

  // 1. Box Type Summary
  lines.push('BOX TYPE SUMMARY (Normal Box vs White Box)')
  lines.push([
    'Box Type', 'Cities Rule', 'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)',
    'Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)',
  ].map(csvCell).join(','))
  for (const bt of plan.boxTypeSummary) {
    lines.push([
      bt.boxType,
      bt.citiesRule,
      Math.round(bt.avgMonthlySalesQty),
      bt.avgMonthlySalesTonnageKg.toFixed(1),
      Math.round(bt.planQty),
      Math.round(bt.planBoxes),
      bt.planTonnageKg.toFixed(1),
    ].map(csvCell).join(','))
  }
  lines.push([
    'TOTAL', '',
    Math.round(plan.totals.avgMonthlySalesQty),
    plan.totals.avgMonthlySalesTonnageKg.toFixed(1),
    Math.round(plan.totals.planQty),
    Math.round(plan.totals.planBoxes),
    plan.totals.planTonnageKg.toFixed(1),
  ].map(csvCell).join(','))

  // 2. SKU-wise Full Production Plan
  lines.push('')
  lines.push('SKU-WISE DEMAND & PRODUCTION PLAN')
  lines.push([
    'Product / SKU', 'Platforms', 'Units/Box', 'KG/Unit',
    `Sales ${w.w1.label} (Qty)`, `Sales ${w.w2.label} (Qty)`, `Sales ${w.w3.label} (Qty)`,
    'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)', 'Trend % vs Prior 2M',
    '30d Forecast Qty', '30d Forecast Tonnage (KG)', 'Daily Run Rate',
    'Stock Hold Qty', 'Days on Stock Hold', 'Incoming Open PO Qty', 'No Stock Backlog Qty',
    'Net Position', 'Recommended Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)',
    'Normal Box Qty', 'Normal Box Count', 'Normal Box Tonnage (KG)',
    'White Box Qty', 'White Box Count', 'White Box Tonnage (KG)',
    'Next Appointment Date', 'Priority Status',
  ].map(csvCell).join(','))

  for (const r of plan.productionPlanRows) {
    lines.push([
      r.canonicalName,
      r.platforms.join(' | '),
      r.unitsPerBox.toFixed(1),
      r.kgPerUnit.toFixed(3),
      r.w1Units,
      r.w2Units,
      r.w3Units,
      Math.round(r.avgMonthlySalesQty),
      r.avgMonthlySalesTonnageKg.toFixed(1),
      r.trendPct != null ? r.trendPct.toFixed(1) : '',
      r.forecast30dDemand,
      r.forecastTonnageKg.toFixed(1),
      r.dailyRunRate.toFixed(2),
      r.stockHoldQty,
      r.daysOnStockHold != null ? r.daysOnStockHold.toFixed(1) : '',
      r.incomingPoQty,
      r.noStockBacklogQty,
      r.netPosition,
      r.planQty,
      r.planBoxes,
      r.planTonnageKg.toFixed(1),
      r.normalBoxQty,
      r.normalBoxCount,
      r.normalBoxTonnageKg.toFixed(1),
      r.whiteBoxQty,
      r.whiteBoxCount,
      r.whiteBoxTonnageKg.toFixed(1),
      r.nextAppointmentDate || '',
      r.planStatus,
    ].map(csvCell).join(','))
  }

  // 3. Detailed Platform x City x Box Type x SKU Breakdown
  lines.push('')
  lines.push('DETAILED PLATFORM, CITY & BOX TYPE BREAKDOWN')
  lines.push([
    'Platform', 'City', 'State', 'Box Type', 'Product / SKU', 'MRP',
    `Sales ${w.w1.label}`, `Sales ${w.w2.label}`, `Sales ${w.w3.label}`,
    'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)',
    '30d Forecast Qty', '30d Forecast Tonnage (KG)',
    'Open PO Qty', 'Incoming PO Qty', 'No Stock Backlog Qty', 'Next Appointment Date',
    'Allocated Plan Qty', 'Allocated Plan Boxes', 'Allocated Plan Tonnage (KG)',
  ].map(csvCell).join(','))

  for (const d of plan.detailedPlanRows) {
    lines.push([
      d.platform,
      d.city,
      d.state,
      d.boxType,
      d.canonicalName,
      d.mrp ?? '',
      d.w1Units,
      d.w2Units,
      d.w3Units,
      Math.round(d.avgMonthlySalesQty),
      d.avgMonthlySalesTonnageKg.toFixed(1),
      d.forecast30dDemand,
      d.forecastTonnageKg.toFixed(1),
      d.openPoQty,
      d.incomingPoQty,
      d.noStockBacklogQty,
      d.nextAppointmentDate || '',
      d.allocatedPlanQty,
      d.allocatedPlanBoxes,
      d.allocatedPlanTonnageKg.toFixed(1),
    ].map(csvCell).join(','))
  }

  // 4. Platform x SKU Inventory Hold, Run Rate & Open PO Details
  lines.push('')
  lines.push('PLATFORM-WISE INVENTORY HOLD, RUN RATE & OPEN PO DETAILS')
  lines.push([
    'Platform', 'Product / SKU', 'Item Code', 'Stock Hold Qty', 'OOS Nodes', 'Total Nodes',
    'Daily Run Rate', 'Days on Stock Hold', 'Open PO Qty', 'Incoming PO Qty', 'No Stock Backlog Qty',
    'Open PO Numbers', 'Next Appointment Date', 'Refill Status', 'Refill Action',
  ].map(csvCell).join(','))

  for (const p of plan.platformSkuInventory) {
    lines.push([
      p.platform,
      p.canonicalName,
      p.itemCode,
      p.stockHoldQty,
      p.oosNodes,
      p.totalNodes,
      p.dailyRunRate.toFixed(2),
      p.daysOnStockHold != null ? p.daysOnStockHold.toFixed(1) : '',
      p.openPoQty,
      p.incomingPoQty,
      p.noStockBacklogQty,
      p.poRecords.map(rec => `${rec.poNumber} (${rec.city || '-'}, ${rec.boxType}, ${rec.qty}u, ${rec.status})`).join('; '),
      p.nextAppointmentDate || '',
      p.refillStatus,
      p.refillAction,
    ].map(csvCell).join(','))
  }

  return lines
}
