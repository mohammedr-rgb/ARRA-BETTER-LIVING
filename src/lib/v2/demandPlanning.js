import { buildCanonicalProductSignature } from './masterPoAnalytics.js'
import { normalizeAlias, normalizeCityName, salesDate, salesNumber } from './salesPrimitives.js'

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

function boxesForQty(qty, unitsPerBox) {
  if (!(qty > 0)) return 0
  const perBox = unitsPerBox > 0 ? unitsPerBox : 10
  return Math.max(1, Math.round(qty / perBox))
}

function shiftIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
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

function round1(val) {
  return Math.round((Number(val) || 0) * 10) / 10
}

function normalizeCityFilterValue(cityFilter) {
  const raw = String(cityFilter ?? '').trim()
  if (!raw || raw.toLowerCase() === 'all') return 'All'
  return normalizeCityName(raw) || raw
}

export function normalizeMasterPoForPlanning(poRows = [], aliases = {}, { cityFilter = 'All' } = {}) {
  const activeCity = normalizeCityFilterValue(cityFilter)
  const specsBySig = new Map()
  const openPosByPlatSig = new Map()
  const openPosByPlatBoxSig = new Map()
  const openPosByDetailKey = new Map()
  const allOpenPoRecords = []
  const availableCities = new Set()
  const citiesByPlatform = new Map()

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
    const rawCity = String(raw['City'] ?? raw['City '] ?? raw['CITY'] ?? '').trim()
    const state = String(raw['State'] ?? '').trim()
    const facilityName = String(raw['FacilityName'] ?? '').trim()
    const city = normalizeCityName(rawCity, facilityName)
    if (city && city !== 'Unspecified') {
      availableCities.add(city)
      if (!citiesByPlatform.has(platform)) citiesByPlatform.set(platform, new Set())
      citiesByPlatform.get(platform).add(city)
    }
    if (activeCity !== 'All' && city !== activeCity) continue

    const boxType = boxTypeForLocation({ platform, city: rawCity || city, state, facilityName })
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

    const pbKey = `${platform}|${boxType}|${sig}`
    const pbAgg = openPosByPlatBoxSig.get(pbKey) || {
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      nextAppointmentDate: null,
      cities: new Set(),
    }
    pbAgg.openPoQty += remainingQty
    if (isNoStockBacklog) pbAgg.noStockBacklogQty += remainingQty
    else pbAgg.incomingPoQty += remainingQty
    if (city) pbAgg.cities.add(city)
    if (appointmentDate && (!pbAgg.nextAppointmentDate || appointmentDate < pbAgg.nextAppointmentDate)) {
      pbAgg.nextAppointmentDate = appointmentDate
    }
    openPosByPlatBoxSig.set(pbKey, pbAgg)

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

  return {
    specsBySig: resolvedSpecs,
    openPosByPlatSig,
    openPosByPlatBoxSig,
    openPosByDetailKey,
    allOpenPoRecords,
    availableCities,
    citiesByPlatform,
  }
}

function emptyBoxDem() {
  return {
    normalWeighted: 0,
    whiteWeighted: 0,
    normalW1: 0,
    normalW2: 0,
    normalW3: 0,
    whiteW1: 0,
    whiteW2: 0,
    whiteW3: 0,
    normalCities: new Set(),
    whiteCities: new Set(),
  }
}

export function buildDemandAndInventoryPlan({
  salesRows = [],
  inventoryRows = [],
  masterPoRows = [],
  aliases = {},
  targetCoverDays = 15,
  safetyDays = 0,
  cityFilter = 'All',
} = {}) {
  const activeCity = normalizeCityFilterValue(cityFilter)
  const poData = normalizeMasterPoForPlanning(masterPoRows, aliases, { cityFilter: activeCity })

  // Determine 3 rolling 30-day windows AND exact 91-day window (13 weeks inclusive) ending on max sales date across all cities
  const maxSalesDate = salesRows.reduce((max, r) => (!max || r.date > max ? r.date : max), '')
  const w3End = maxSalesDate || new Date().toISOString().slice(0, 10)
  const w3Start = shiftIso(w3End, -29)
  const w2End = shiftIso(w3Start, -1)
  const w2Start = shiftIso(w2End, -29)
  const w1End = shiftIso(w2Start, -1)
  const w1Start = shiftIso(w1End, -29)
  const sales91dStart = shiftIso(w3End, -90)
  const minWindowStart = sales91dStart < w1Start ? sales91dStart : w1Start

  const windows = {
    w1: { start: w1Start, end: w1End, label: formatWindowLabel(w1Start, w1End) },
    w2: { start: w2Start, end: w2End, label: formatWindowLabel(w2Start, w2End) },
    w3: { start: w3Start, end: w3End, label: formatWindowLabel(w3Start, w3End) },
    last91d: { start: sales91dStart, end: w3End, days: 91, label: formatWindowLabel(sales91dStart, w3End) },
  }

  const allCitiesSet = new Set(poData.availableCities || [])
  const citiesByPlatSet = new Map()
  for (const [plat, set] of (poData.citiesByPlatform || new Map()).entries()) {
    citiesByPlatSet.set(plat, new Set(set))
  }
  const trackCity = (platform, city) => {
    if (!city || city === 'Unspecified') return
    allCitiesSet.add(city)
    if (!platform) return
    if (!citiesByPlatSet.has(platform)) citiesByPlatSet.set(platform, new Set())
    citiesByPlatSet.get(platform).add(city)
  }

  // Aggregate sales by (platform, signature) and detailed (platform, city, boxType, signature)
  const salesByPlatSig = new Map()
  const salesDetailMap = new Map()
  const boxDemandByPlatSig = new Map()
  const sigByPlatCode = new Map()

  for (const row of salesRows) {
    if (!row.date || row.date < minWindowStart || row.date > w3End) continue
    const sigInfo = buildCanonicalProductSignature(row.productName, row.variant)
    const sig = sigInfo.signature
    if (row.itemCode) sigByPlatCode.set(`${row.platform}|${row.itemCode}`, sig)

    const rawCity = String(row.city || '').trim()
    const normalizedCity = normalizeCityName(rawCity, row.cluster)
    trackCity(row.platform, normalizedCity)
    if (activeCity !== 'All' && normalizedCity !== activeCity) continue

    const units = row.units ?? 0
    const cityLabel = normalizedCity || rawCity || 'Unspecified'
    const stateLabel = String(row.state || '').trim()
    const boxType = boxTypeForLocation({ platform: row.platform, city: rawCity || cityLabel, state: stateLabel, facilityName: row.cluster })

    const key = `${row.platform}|${sig}`
    const agg = salesByPlatSig.get(key) || {
      platform: row.platform,
      signature: sig,
      productName: row.variant ? `${row.productName} (${row.variant})` : row.productName,
      itemCode: row.itemCode,
      sales91dUnits: 0,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
      w3NetRevenue: 0,
      volumeMl: sigInfo.volumeMl,
    }
    if (row.date >= sales91dStart) {
      agg.sales91dUnits += units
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

    // Platform + SKU box-type split using last 3 months (91d) sales volume
    const pBoxAgg = boxDemandByPlatSig.get(key) || emptyBoxDem()
    if (row.date >= sales91dStart) {
      if (boxType === 'Normal Box') {
        pBoxAgg.normalWeighted += units
        if (cityLabel !== 'Unspecified') pBoxAgg.normalCities.add(cityLabel)
      } else {
        pBoxAgg.whiteWeighted += units
        if (cityLabel !== 'Unspecified') pBoxAgg.whiteCities.add(cityLabel)
      }
    }
    if (row.date >= w1Start) {
      if (boxType === 'Normal Box') {
        if (row.date >= w3Start) pBoxAgg.normalW3 += units
        else if (row.date >= w2Start) pBoxAgg.normalW2 += units
        else pBoxAgg.normalW1 += units
      } else {
        if (row.date >= w3Start) pBoxAgg.whiteW3 += units
        else if (row.date >= w2Start) pBoxAgg.whiteW2 += units
        else pBoxAgg.whiteW1 += units
      }
    }
    boxDemandByPlatSig.set(key, pBoxAgg)

    // Granular (platform, city, boxType, signature) sales for CSV/XLSX breakdown
    const dKey = `${row.platform}|${cityLabel}|${boxType}|${sig}`
    const dAgg = salesDetailMap.get(dKey) || {
      platform: row.platform,
      city: cityLabel,
      state: stateLabel,
      boxType,
      signature: sig,
      productName: row.variant ? `${row.productName} (${row.variant})` : row.productName,
      volumeMl: sigInfo.volumeMl,
      sales91dUnits: 0,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
    }
    if (stateLabel && !dAgg.state) dAgg.state = stateLabel
    if (row.date >= sales91dStart) dAgg.sales91dUnits += units
    if (row.date < w1Start) {
      salesDetailMap.set(dKey, dAgg)
      continue
    }
    if (row.date >= w3Start) dAgg.w3Units += units
    else if (row.date >= w2Start) dAgg.w2Units += units
    else if (row.date >= w1Start) dAgg.w1Units += units
    salesDetailMap.set(dKey, dAgg)
  }

  // Fallback box-type demand weight from open POs when a platform-SKU has no recent sales
  for (const poRec of poData.allOpenPoRecords) {
    const sig = buildCanonicalProductSignature(poRec.productName).signature
    const key = `${poRec.platform}|${sig}`
    const pBoxAgg = boxDemandByPlatSig.get(key) || emptyBoxDem()
    if (poRec.boxType === 'Normal Box') {
      pBoxAgg.normalWeighted += poRec.qty * 0.01
      if (poRec.city) pBoxAgg.normalCities.add(poRec.city)
    } else {
      pBoxAgg.whiteWeighted += poRec.qty * 0.01
      if (poRec.city) pBoxAgg.whiteCities.add(poRec.city)
    }
    boxDemandByPlatSig.set(key, pBoxAgg)
  }

  // Aggregate latest inventory snapshot by (platform, signature)
  const invByPlatSig = new Map()
  for (const row of inventoryRows) {
    const normalizedCity = normalizeCityName(row.city, row.cluster)
    trackCity(row.platform, normalizedCity)
    if (activeCity !== 'All' && normalizedCity !== activeCity) continue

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
  const platformBoxPlanRows = []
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
    const sales91dUnits = s?.sales91dUnits ?? total90dUnits
    const avgMonthlySalesQty = sales91dUnits / 3
    const avgMonthlySalesTonnageKg = avgMonthlySalesQty * kgPerUnit

    // Last 3 months (91-day) sales run rate used uniformly across RR, DOH, Forecast, and Production Plan
    const priorAvg = (w1Units + w2Units) / 2
    const trendPct = priorAvg > 0 ? ((w3Units - priorAvg) / priorAvg) * 100 : (w3Units > 0 && total90dUnits === w3Units ? 0 : null)

    const rr91d = sales91dUnits / 91
    const dailyRunRate = rr91d
    const forecastDailyRunRate = rr91d
    const forecast30dDemand = Math.round(rr91d * 30)
    const forecast15dDemand = Math.round(rr91d * 15)
    const forecast15dTonnageKg = forecast15dDemand * kgPerUnit
    const forecastTonnageKg = forecast30dDemand * kgPerUnit
    const last30dRunRate = w3Units / 30

    const stockHoldQty = inv?.stockHoldQty ?? 0
    const hasStockFeed = Boolean(inv)
    const doh91d = rr91d > 0
      ? stockHoldQty / rr91d
      : (hasStockFeed && stockHoldQty === 0 ? 0 : (inv?.dohCount > 0 ? inv.dohSum / inv.dohCount : null))
    const daysOnStockHold = doh91d

    const masterOpenPoQty = po?.openPoQty ?? 0
    const masterIncomingPoQty = po?.incomingPoQty ?? 0
    const noStockBacklogQty = po?.noStockBacklogQty ?? 0
    const platformOpenPoQty = inv?.platformOpenPoQty ?? 0
    const effectiveOpenPoQty = Math.max(masterOpenPoQty, platformOpenPoQty)
    const effectiveIncomingPoQty = masterIncomingPoQty > 0 ? masterIncomingPoQty : platformOpenPoQty
    const nextAppointmentDate = po?.nextAppointmentDate ?? null

    // Target stock cover = exact forecast horizon (default 15d, zero additional buffer)
    const grossTargetUnits = Math.round(forecastDailyRunRate * (targetCoverDays + safetyDays))
    const netPosition = stockHoldQty + effectiveIncomingPoQty
    const recommendedPlanQty = Math.max(0, grossTargetUnits - netPosition) + noStockBacklogQty

    // Platform-SKU Box-Type split (Normal Box vs White Box)
    const pBoxDem = boxDemandByPlatSig.get(key) || emptyBoxDem()
    const totalBoxWeight = pBoxDem.normalWeighted + pBoxDem.whiteWeighted
    const normalShare = totalBoxWeight > 0 ? pBoxDem.normalWeighted / totalBoxWeight : 1
    const normalPlanQty = recommendedPlanQty > 0 ? Math.round(recommendedPlanQty * normalShare) : 0
    const whitePlanQty = recommendedPlanQty > 0 ? Math.max(0, recommendedPlanQty - normalPlanQty) : 0
    const normalPlanBoxes = boxesForQty(normalPlanQty, unitsPerBox)
    const whitePlanBoxes = boxesForQty(whitePlanQty, unitsPerBox)

    const dohWithPo91d = rr91d > 0
      ? (stockHoldQty + effectiveIncomingPoQty) / rr91d
      : doh91d
    const daysAfterIncomingPo = dohWithPo91d

    let refillStatus = 'Healthy'
    let refillAction = 'Sufficient cover'
    if (noStockBacklogQty > 0) {
      refillStatus = 'Urgent: No Stock PO'
      refillAction = `Produce & ship ${noStockBacklogQty.toLocaleString('en-IN')} backlog units immediately`
    } else if (hasStockFeed && stockHoldQty === 0 && effectiveIncomingPoQty === 0 && (rr91d > 0 || forecastDailyRunRate > 0)) {
      const targetRefill = Math.max(1, grossTargetUnits)
      refillStatus = 'Urgent Refill'
      refillAction = `Out of stock — refill ${targetRefill.toLocaleString('en-IN')} units (${boxesForQty(targetRefill, unitsPerBox)} boxes)`
    } else if (daysOnStockHold != null && daysOnStockHold < targetCoverDays) {
      if (effectiveIncomingPoQty > 0 && daysAfterIncomingPo != null && daysAfterIncomingPo >= targetCoverDays) {
        refillStatus = 'Incoming PO Covered'
        refillAction = `PO qty ${effectiveIncomingPoQty.toLocaleString('en-IN')} arrives ${nextAppointmentDate || 'pending appt'} (extends cover to ${daysAfterIncomingPo.toFixed(0)}d)`
      } else {
        refillStatus = 'Refill Soon'
        refillAction = `Refill ${recommendedPlanQty.toLocaleString('en-IN')} units (${boxesForQty(recommendedPlanQty, unitsPerBox)} boxes) — ${daysOnStockHold.toFixed(1)}d stock left`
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
      sales91dUnits,
      w1Units,
      w2Units,
      w3Units,
      avgMonthlySalesQty,
      avgMonthlySalesTonnageKg,
      trendPct,
      forecast15dDemand,
      forecast15dTonnageKg,
      forecast30dDemand,
      forecastTonnageKg,
      rr91d,
      forecastDailyRunRate,
      dailyRunRate,
      last30dRunRate,
      stockHoldQty,
      hasStockFeed,
      doh91d,
      dohWithPo91d,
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
      recommendedBoxes: normalPlanBoxes + whitePlanBoxes,
      recommendedTonnageKg: recommendedPlanQty * kgPerUnit,
      normalBoxQty: normalPlanQty,
      normalBoxCount: normalPlanBoxes,
      whiteBoxQty: whitePlanQty,
      whiteBoxCount: whitePlanBoxes,
      kgPerUnit,
      unitsPerBox,
      refillStatus,
      refillAction,
    }
    platformSkuInventory.push(platRow)

    // Emit Platform x Box Type x SKU detailed rows (Normal Box and White Box)
    for (const boxType of ['Normal Box', 'White Box']) {
      const share = boxType === 'Normal Box' ? normalShare : 1 - normalShare
      const bw1 = boxType === 'Normal Box' ? pBoxDem.normalW1 : pBoxDem.whiteW1
      const bw2 = boxType === 'Normal Box' ? pBoxDem.normalW2 : pBoxDem.whiteW2
      const bw3 = boxType === 'Normal Box' ? pBoxDem.normalW3 : pBoxDem.whiteW3
      const boxPo = poData.openPosByPlatBoxSig.get(`${platform}|${boxType}|${sig}`)
      const bAvgQty = (bw1 + bw2 + bw3) / 3
      const bPlanQty = boxType === 'Normal Box' ? normalPlanQty : whitePlanQty
      const bPlanBoxes = boxType === 'Normal Box' ? normalPlanBoxes : whitePlanBoxes
      const bOpenPo = boxPo?.openPoQty ?? 0
      const bIncomingPo = boxPo?.incomingPoQty ?? 0
      const bBacklogPo = boxPo?.noStockBacklogQty ?? 0
      const bHold = Math.round(stockHoldQty * share)
      const bForecast15d = Math.round(forecast15dDemand * share)
      const bCitiesSet = new Set([
        ...(boxType === 'Normal Box' ? pBoxDem.normalCities : pBoxDem.whiteCities),
        ...(boxPo?.cities || []),
      ])

      const hasBoxActivity = bAvgQty > 0 || bPlanQty > 0 || bOpenPo > 0 || bHold > 0
      if (!hasBoxActivity) continue

      platformBoxPlanRows.push({
        platform,
        boxType,
        citiesCovered: [...bCitiesSet].sort().join(', '),
        signature: sig,
        canonicalName,
        mrp: spec?.mrp ?? null,
        unitsPerBox,
        kgPerUnit,
        w1Units: bw1,
        w2Units: bw2,
        w3Units: bw3,
        avgMonthlySalesQty: bAvgQty,
        avgMonthlySalesTonnageKg: bAvgQty * kgPerUnit,
        dailyRunRate: dailyRunRate * share,
        forecast15dDemand: bForecast15d,
        forecast15dTonnageKg: bForecast15d * kgPerUnit,
        stockHoldQty: bHold,
        openPoQty: bOpenPo,
        incomingPoQty: bIncomingPo,
        noStockBacklogQty: bBacklogPo,
        nextAppointmentDate: boxPo?.nextAppointmentDate || nextAppointmentDate,
        planQty: bPlanQty,
        planBoxes: bPlanBoxes,
        planTonnageKg: bPlanQty * kgPerUnit,
        refillStatus,
      })
    }

    // Consolidate by canonical SKU for the Factory Production Plan Summary table
    const pAgg = skuPlanMap.get(sig) || {
      signature: sig,
      canonicalName,
      mrp: spec?.mrp ?? null,
      kgPerUnit,
      unitsPerBox,
      platforms: new Set(),
      sales91dUnits: 0,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
      forecast15dDemand: 0,
      forecast30dDemand: 0,
      stockHoldQty: 0,
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      nextAppointmentDate: null,
      recommendedPlanQty: 0,
      normalAvgSalesQty: 0,
      whiteAvgSalesQty: 0,
      normalBoxQty: 0,
      normalBoxCount: 0,
      whiteBoxQty: 0,
      whiteBoxCount: 0,
    }
    pAgg.platforms.add(platform)
    pAgg.sales91dUnits += sales91dUnits
    pAgg.w1Units += w1Units
    pAgg.w2Units += w2Units
    pAgg.w3Units += w3Units
    pAgg.forecast15dDemand += forecast15dDemand
    pAgg.forecast30dDemand += forecast30dDemand
    pAgg.stockHoldQty += stockHoldQty
    pAgg.openPoQty += effectiveOpenPoQty
    pAgg.incomingPoQty += effectiveIncomingPoQty
    pAgg.noStockBacklogQty += noStockBacklogQty
    if (nextAppointmentDate && (!pAgg.nextAppointmentDate || nextAppointmentDate < pAgg.nextAppointmentDate)) {
      pAgg.nextAppointmentDate = nextAppointmentDate
    }
    pAgg.recommendedPlanQty += recommendedPlanQty
    pAgg.normalAvgSalesQty += (pBoxDem.normalW1 + pBoxDem.normalW2 + pBoxDem.normalW3) / 3
    pAgg.whiteAvgSalesQty += (pBoxDem.whiteW1 + pBoxDem.whiteW2 + pBoxDem.whiteW3) / 3
    pAgg.normalBoxQty += normalPlanQty
    pAgg.normalBoxCount += normalPlanBoxes
    pAgg.whiteBoxQty += whitePlanQty
    pAgg.whiteBoxCount += whitePlanBoxes
    skuPlanMap.set(sig, pAgg)
  }

  const productionPlanRows = [...skuPlanMap.values()].map(r => {
    const avgMonthlySalesQty = r.sales91dUnits / 3
    const avgMonthlySalesTonnageKg = avgMonthlySalesQty * r.kgPerUnit
    const forecast15dTonnageKg = r.forecast15dDemand * r.kgPerUnit
    const forecastTonnageKg = r.forecast30dDemand * r.kgPerUnit
    const rr91d = r.sales91dUnits / 91
    const dailyRunRate = rr91d
    const priorAvg = (r.w1Units + r.w2Units) / 2
    const trendPct = priorAvg > 0 ? ((r.w3Units - priorAvg) / priorAvg) * 100 : null
    const netPosition = r.stockHoldQty + r.incomingPoQty
    const daysOnStockHold = dailyRunRate > 0 ? r.stockHoldQty / dailyRunRate : null
    const planQty = r.recommendedPlanQty
    const planBoxes = r.normalBoxCount + r.whiteBoxCount
    const planTonnageKg = planQty * r.kgPerUnit

    let planStatus = 'Healthy'
    if (r.noStockBacklogQty > 0 || (daysOnStockHold != null && daysOnStockHold < 7 && planQty > 0)) {
      planStatus = 'Urgent Produce'
    } else if (planQty > 0) {
      planStatus = 'Refill Soon'
    } else if (r.incomingPoQty > 0 && daysOnStockHold != null && daysOnStockHold < targetCoverDays) {
      planStatus = 'PO Covered'
    } else if (daysOnStockHold != null && daysOnStockHold > 45) {
      planStatus = 'Overstock'
    }

    return {
      ...r,
      platforms: [...r.platforms].sort(),
      sales91dUnits: r.sales91dUnits,
      avgMonthlySalesQty,
      avgMonthlySalesTonnageKg,
      forecast15dTonnageKg,
      forecastTonnageKg,
      rr91d,
      dailyRunRate,
      trendPct,
      netPosition,
      daysOnStockHold,
      planQty,
      planBoxes,
      planTonnageKg,
      normalAvgSalesTonnageKg: r.normalAvgSalesQty * r.kgPerUnit,
      whiteAvgSalesTonnageKg: r.whiteAvgSalesQty * r.kgPerUnit,
      normalBoxTonnageKg: r.normalBoxQty * r.kgPerUnit,
      whiteBoxTonnageKg: r.whiteBoxQty * r.kgPerUnit,
      planStatus,
    }
  }).sort((a, b) => b.planQty - a.planQty || b.forecast15dDemand - a.forecast15dDemand)

  // Platform x Box Type rollup summary
  const pbSummaryMap = new Map()
  for (const row of platformBoxPlanRows) {
    const key = `${row.platform}|${row.boxType}`
    const agg = pbSummaryMap.get(key) || {
      platform: row.platform,
      boxType: row.boxType,
      skuCount: 0,
      avgMonthlySalesQty: 0,
      avgMonthlySalesTonnageKg: 0,
      forecast15dDemand: 0,
      forecast15dTonnageKg: 0,
      stockHoldQty: 0,
      openPoQty: 0,
      planQty: 0,
      planBoxes: 0,
      planTonnageKg: 0,
    }
    agg.skuCount += 1
    agg.avgMonthlySalesQty += row.avgMonthlySalesQty
    agg.avgMonthlySalesTonnageKg += row.avgMonthlySalesTonnageKg
    agg.forecast15dDemand += row.forecast15dDemand
    agg.forecast15dTonnageKg += row.forecast15dTonnageKg
    agg.stockHoldQty += row.stockHoldQty
    agg.openPoQty += row.openPoQty
    agg.planQty += row.planQty
    agg.planBoxes += row.planBoxes
    agg.planTonnageKg += row.planTonnageKg
    pbSummaryMap.set(key, agg)
  }
  const platformBoxSummary = [...pbSummaryMap.values()].sort((a, b) =>
    a.platform.localeCompare(b.platform) || a.boxType.localeCompare(b.boxType))

  platformBoxPlanRows.sort((a, b) =>
    a.platform.localeCompare(b.platform)
    || a.boxType.localeCompare(b.boxType)
    || b.planQty - a.planQty
    || b.avgMonthlySalesQty - a.avgMonthlySalesQty)

  // Detailed (Platform, City, Box Type, SKU) breakdown
  const planByPlatSig = new Map(platformSkuInventory.map(r => [`${r.platform}|${r.signature}`, r]))
  const planBySig = new Map(productionPlanRows.map(r => [r.signature, r]))
  const allDetailKeys = new Set([...salesDetailMap.keys(), ...poData.openPosByDetailKey.keys()])
  const detailWeightedTotalByPlatSig = new Map()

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

    const sales91dUnits = s?.sales91dUnits ?? 0
    const w1Units = s?.w1Units ?? 0
    const w2Units = s?.w2Units ?? 0
    const w3Units = s?.w3Units ?? 0
    const weighted = (sales91dUnits || (w1Units + w2Units + w3Units)) + ((po?.noStockBacklogQty ?? 0) * 0.5)
    const psKey = `${platform}|${sig}`
    detailWeightedTotalByPlatSig.set(psKey, (detailWeightedTotalByPlatSig.get(psKey) || 0) + weighted)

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
    const platSummary = planByPlatSig.get(`${r.platform}|${r.signature}`)
    const totalWeight = detailWeightedTotalByPlatSig.get(`${r.platform}|${r.signature}`) || 0
    const share = totalWeight > 0 ? r.weighted / totalWeight : 0
    const forecast15dDemand = platSummary ? Math.round(platSummary.forecast15dDemand * share) : 0
    const allocatedPlanQty = platSummary ? Math.round(platSummary.recommendedPlanQty * share) : 0
    const allocatedPlanBoxes = boxesForQty(allocatedPlanQty, r.unitsPerBox)
    const allocatedPlanTonnageKg = allocatedPlanQty * r.kgPerUnit
    return {
      ...r,
      forecast15dDemand,
      forecast15dTonnageKg: forecast15dDemand * r.kgPerUnit,
      allocatedPlanQty,
      allocatedPlanBoxes,
      allocatedPlanTonnageKg,
    }
  }).sort((a, b) => b.allocatedPlanQty - a.allocatedPlanQty || b.avgMonthlySalesQty - a.avgMonthlySalesQty)

  platformSkuInventory.sort((a, b) => {
    const rank = s => (s.startsWith('Urgent') ? 0 : s === 'Refill Soon' ? 1 : s === 'Incoming PO Covered' ? 2 : s === 'Healthy' ? 3 : 4)
    return rank(a.refillStatus) - rank(b.refillStatus) || b.forecast15dDemand - a.forecast15dDemand
  })

  const totals = productionPlanRows.reduce((acc, r) => ({
    sales91dUnits: acc.sales91dUnits + r.sales91dUnits,
    w1Units: acc.w1Units + r.w1Units,
    w2Units: acc.w2Units + r.w2Units,
    w3Units: acc.w3Units + r.w3Units,
    avgMonthlySalesQty: acc.avgMonthlySalesQty + r.avgMonthlySalesQty,
    avgMonthlySalesTonnageKg: acc.avgMonthlySalesTonnageKg + r.avgMonthlySalesTonnageKg,
    forecast15dDemand: acc.forecast15dDemand + r.forecast15dDemand,
    forecast15dTonnageKg: acc.forecast15dTonnageKg + r.forecast15dTonnageKg,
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
    sales91dUnits: 0,
    w1Units: 0,
    w2Units: 0,
    w3Units: 0,
    avgMonthlySalesQty: 0,
    avgMonthlySalesTonnageKg: 0,
    forecast15dDemand: 0,
    forecast15dTonnageKg: 0,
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
  totals.rr91d = totals.sales91dUnits / 91
  totals.rr30d = totals.w3Units / 30
  totals.doh91d = totals.rr91d > 0 ? totals.stockHoldQty / totals.rr91d : null
  totals.dohWithPo91d = totals.rr91d > 0 ? (totals.stockHoldQty + totals.incomingPoQty) / totals.rr91d : null

  // Platform-Wise Summary Rollup (91-day Sales RR, Stock Hold, DOH, Open POs, 15d Plan)
  const platSummaryMap = new Map()
  for (const row of platformSkuInventory) {
    const agg = platSummaryMap.get(row.platform) || {
      platform: row.platform,
      skuCount: 0,
      sales91dUnits: 0,
      w1Units: 0,
      w2Units: 0,
      w3Units: 0,
      stockHoldQty: 0,
      oosNodes: 0,
      totalNodes: 0,
      openPoQty: 0,
      incomingPoQty: 0,
      noStockBacklogQty: 0,
      forecast15dDemand: 0,
      recommendedPlanQty: 0,
      recommendedBoxes: 0,
      recommendedTonnageKg: 0,
    }
    agg.skuCount += 1
    agg.sales91dUnits += row.sales91dUnits || 0
    agg.w1Units += row.w1Units || 0
    agg.w2Units += row.w2Units || 0
    agg.w3Units += row.w3Units || 0
    agg.stockHoldQty += row.stockHoldQty || 0
    agg.oosNodes += row.oosNodes || 0
    agg.totalNodes += row.totalNodes || 0
    agg.openPoQty += row.openPoQty || 0
    agg.incomingPoQty += row.incomingPoQty || 0
    agg.noStockBacklogQty += row.noStockBacklogQty || 0
    agg.forecast15dDemand += row.forecast15dDemand || 0
    agg.recommendedPlanQty += row.recommendedPlanQty || 0
    agg.recommendedBoxes += row.recommendedBoxes || 0
    agg.recommendedTonnageKg += row.recommendedTonnageKg || 0
    platSummaryMap.set(row.platform, agg)
  }
  const platformSummaryRows = [...platSummaryMap.values()]
    .map(p => {
      const rr91d = p.sales91dUnits / 91
      const rr30d = p.w3Units / 30
      const doh91d = rr91d > 0 ? p.stockHoldQty / rr91d : (p.stockHoldQty === 0 ? 0 : null)
      const dohWithPo91d = rr91d > 0 ? (p.stockHoldQty + p.incomingPoQty) / rr91d : doh91d
      return {
        ...p,
        rr91d,
        rr30d,
        doh91d,
        dohWithPo91d,
      }
    })
    .sort((a, b) => b.rr91d - a.rr91d || b.stockHoldQty - a.stockHoldQty)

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

  const availableCities = [...allCitiesSet].sort((a, b) => a.localeCompare(b))
  const citiesByPlatform = {}
  for (const [plat, set] of citiesByPlatSet.entries()) {
    citiesByPlatform[plat] = [...set].sort((a, b) => a.localeCompare(b))
  }

  return {
    windows,
    targetCoverDays,
    cityFilter: activeCity,
    availableCities,
    citiesByPlatform,
    productionPlanRows,
    platformBoxPlanRows,
    platformBoxSummary,
    platformSummaryRows,
    detailedPlanRows,
    boxTypeSummary,
    platformSkuInventory,
    openPoRecords: poData.allOpenPoRecords,
    totals,
  }
}

/**
 * Generates structured multi-sheet arrays-of-arrays (AOA) for detailed XLSX export
 * covering Platform x Box Type Summary, Platform x Box Type x SKU Production Plan,
 * SKU Summary, City Breakdown, and Platform Inventory Refills.
 */
export function buildDetailedPlanWorkbookSheets(plan) {
  const w = plan.windows

  const summaryAoa = [
    [`Platform & Box Type Summary — Next ${plan.targetCoverDays} Days Forecast (No Buffer)`],
    [`Sales Windows: ${w.w1.label} -> ${w.w2.label} -> ${w.w3.label}`],
    [],
    [
      'Platform', 'Box Type', 'SKUs', 'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)',
      '15d Forecast Qty', '15d Forecast Tonnage (KG)', 'Stock Hold Qty', 'Open PO Qty',
      'Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)',
    ],
    ...plan.platformBoxSummary.map(r => [
      r.platform,
      r.boxType,
      r.skuCount,
      Math.round(r.avgMonthlySalesQty),
      round1(r.avgMonthlySalesTonnageKg),
      Math.round(r.forecast15dDemand),
      round1(r.forecast15dTonnageKg),
      Math.round(r.stockHoldQty),
      Math.round(r.openPoQty),
      Math.round(r.planQty),
      Math.round(r.planBoxes),
      round1(r.planTonnageKg),
    ]),
    [
      'TOTAL', '', '',
      Math.round(plan.totals.avgMonthlySalesQty),
      round1(plan.totals.avgMonthlySalesTonnageKg),
      Math.round(plan.totals.forecast15dDemand),
      round1(plan.totals.forecast15dTonnageKg),
      Math.round(plan.totals.stockHoldQty),
      Math.round(plan.totals.openPoQty),
      Math.round(plan.totals.planQty),
      Math.round(plan.totals.planBoxes),
      round1(plan.totals.planTonnageKg),
    ],
    [],
    ['Box Type Rollup', 'Cities Rule', 'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)', 'Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)'],
    ...plan.boxTypeSummary.map(bt => [
      bt.boxType,
      bt.citiesRule,
      Math.round(bt.avgMonthlySalesQty),
      round1(bt.avgMonthlySalesTonnageKg),
      Math.round(bt.planQty),
      Math.round(bt.planBoxes),
      round1(bt.planTonnageKg),
    ]),
  ]

  const platformBoxPlanAoa = [
    [
      'Platform', 'Box Type', 'Cities Covered', 'Product / SKU', 'MRP', 'Units/Box', 'KG/Unit',
      `Sales ${w.w1.label}`, `Sales ${w.w2.label}`, `Sales ${w.w3.label}`,
      'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)', 'Daily Run Rate',
      '15d Forecast Qty', '15d Forecast Tonnage (KG)',
      'Stock Hold Qty', 'Open PO Qty', 'Incoming PO Qty', 'No Stock Backlog Qty', 'Next Appointment Date',
      'Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)', 'Status',
    ],
    ...plan.platformBoxPlanRows.map(r => [
      r.platform,
      r.boxType,
      r.citiesCovered,
      r.canonicalName,
      r.mrp ?? '',
      round1(r.unitsPerBox),
      round1(r.kgPerUnit * 100) / 100,
      Math.round(r.w1Units),
      Math.round(r.w2Units),
      Math.round(r.w3Units),
      Math.round(r.avgMonthlySalesQty),
      round1(r.avgMonthlySalesTonnageKg),
      round1(r.dailyRunRate),
      Math.round(r.forecast15dDemand),
      round1(r.forecast15dTonnageKg),
      Math.round(r.stockHoldQty),
      Math.round(r.openPoQty),
      Math.round(r.incomingPoQty),
      Math.round(r.noStockBacklogQty),
      r.nextAppointmentDate || '',
      Math.round(r.planQty),
      Math.round(r.planBoxes),
      round1(r.planTonnageKg),
      r.refillStatus,
    ]),
  ]

  const skuSummaryAoa = [
    [
      'Product / SKU', 'Platforms', 'Units/Box', 'KG/Unit',
      `Sales ${w.w1.label}`, `Sales ${w.w2.label}`, `Sales ${w.w3.label}`,
      'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)', 'Trend % vs Prior 2M',
      '15d Forecast Qty', '15d Forecast Tonnage (KG)', 'Daily Run Rate',
      'Stock Hold Qty', 'Days on Stock Hold', 'Incoming PO Qty', 'No Stock Backlog Qty',
      'Net Position', 'Plan Qty', 'Plan Boxes', 'Plan Tonnage (KG)',
      'Normal Box Qty', 'Normal Box Count', 'Normal Box Tonnage (KG)',
      'White Box Qty', 'White Box Count', 'White Box Tonnage (KG)',
      'Next Appointment Date', 'Priority Status',
    ],
    ...plan.productionPlanRows.map(r => [
      r.canonicalName,
      r.platforms.join(' | '),
      round1(r.unitsPerBox),
      Math.round(r.kgPerUnit * 1000) / 1000,
      Math.round(r.w1Units),
      Math.round(r.w2Units),
      Math.round(r.w3Units),
      Math.round(r.avgMonthlySalesQty),
      round1(r.avgMonthlySalesTonnageKg),
      r.trendPct != null ? round1(r.trendPct) : '',
      Math.round(r.forecast15dDemand),
      round1(r.forecast15dTonnageKg),
      round1(r.dailyRunRate),
      Math.round(r.stockHoldQty),
      r.daysOnStockHold != null ? round1(r.daysOnStockHold) : '',
      Math.round(r.incomingPoQty),
      Math.round(r.noStockBacklogQty),
      Math.round(r.netPosition),
      Math.round(r.planQty),
      Math.round(r.planBoxes),
      round1(r.planTonnageKg),
      Math.round(r.normalBoxQty),
      Math.round(r.normalBoxCount),
      round1(r.normalBoxTonnageKg),
      Math.round(r.whiteBoxQty),
      Math.round(r.whiteBoxCount),
      round1(r.whiteBoxTonnageKg),
      r.nextAppointmentDate || '',
      r.planStatus,
    ]),
  ]

  const cityDetailAoa = [
    [
      'Platform', 'City', 'State', 'Box Type', 'Product / SKU', 'MRP',
      `Sales ${w.w1.label}`, `Sales ${w.w2.label}`, `Sales ${w.w3.label}`,
      'Avg Monthly Sales Qty', 'Avg Monthly Sales Tonnage (KG)',
      '15d Forecast Qty', '15d Forecast Tonnage (KG)',
      'Open PO Qty', 'Incoming PO Qty', 'No Stock Backlog Qty', 'Next Appointment Date',
      'Allocated Plan Qty', 'Allocated Plan Boxes', 'Allocated Plan Tonnage (KG)',
    ],
    ...plan.detailedPlanRows.map(d => [
      d.platform,
      d.city,
      d.state,
      d.boxType,
      d.canonicalName,
      d.mrp ?? '',
      Math.round(d.w1Units),
      Math.round(d.w2Units),
      Math.round(d.w3Units),
      Math.round(d.avgMonthlySalesQty),
      round1(d.avgMonthlySalesTonnageKg),
      Math.round(d.forecast15dDemand),
      round1(d.forecast15dTonnageKg),
      Math.round(d.openPoQty),
      Math.round(d.incomingPoQty),
      Math.round(d.noStockBacklogQty),
      d.nextAppointmentDate || '',
      Math.round(d.allocatedPlanQty),
      Math.round(d.allocatedPlanBoxes),
      round1(d.allocatedPlanTonnageKg),
    ]),
  ]

  const refillsAoa = [
    [
      'Platform', 'Product / SKU', 'Item Code', 'Stock Hold Qty', 'OOS Nodes', 'Total Nodes',
      '91d Sales Qty', '30d Sales Qty', 'Daily RR (91d)', 'Days on Stock Hold (DOH)', 'DOH (Stock + Open PO)',
      'Open PO Qty', 'Incoming PO Qty', 'No Stock Backlog Qty',
      '15d Forecast Qty', '15d Plan Qty', '15d Plan Boxes', '15d Plan Tonnage (KG)',
      'Open PO Numbers', 'Next Appointment Date', 'Refill Status', 'Refill Action',
    ],
    ...plan.platformSkuInventory.map(p => [
      p.platform,
      p.canonicalName,
      p.itemCode,
      Math.round(p.stockHoldQty),
      p.oosNodes,
      p.totalNodes,
      Math.round(p.sales91dUnits ?? 0),
      Math.round(p.w3Units ?? 0),
      round1(p.rr91d ?? p.dailyRunRate),
      p.daysOnStockHold != null ? round1(p.daysOnStockHold) : '',
      p.dohWithPo91d != null ? round1(p.dohWithPo91d) : '',
      Math.round(p.openPoQty),
      Math.round(p.incomingPoQty),
      Math.round(p.noStockBacklogQty),
      Math.round(p.forecast15dDemand),
      Math.round(p.recommendedPlanQty),
      Math.round(p.recommendedBoxes),
      round1(p.recommendedTonnageKg),
      p.poRecords.map(rec => `${rec.poNumber} (${rec.city || '-'}, ${rec.boxType}, ${rec.qty}u, ${rec.status})`).join('; '),
      p.nextAppointmentDate || '',
      p.refillStatus,
      p.refillAction,
    ]),
  ]

  return [
    { name: 'Platform & Box Summary', aoa: summaryAoa },
    { name: 'Platform & Box Plan', aoa: platformBoxPlanAoa },
    { name: 'SKU Summary', aoa: skuSummaryAoa },
    { name: 'City Breakdown', aoa: cityDetailAoa },
    { name: 'Platform Inventory Refills', aoa: refillsAoa },
  ]
}

/**
 * Generates full multi-section CSV lines for ⬇ Download Plan and ⬇ CSV exports,
 * including Platform-wise & Box-Type-wise summaries, tonnage, and 15-day forecasts.
 */
export function buildDetailedPlanCsvLines(plan) {
  const sheets = buildDetailedPlanWorkbookSheets(plan)
  const lines = []
  sheets.forEach((sheet, idx) => {
    if (idx > 0) lines.push('')
    lines.push(`=== ${sheet.name.toUpperCase()} ===`)
    for (const row of sheet.aoa) {
      lines.push(row.map(csvCell).join(','))
    }
  })
  return lines
}
