import {
  isClosedPOStatus,
  num,
  parseCSVRaw,
  parseMMDDDate,
  recordsToObjects,
} from './utils.js'
import { resolveSaleSheetEconomics } from './v2/masterPoAnalytics.js'
import { normalizeCityName } from './v2/salesAnalytics.js'
import { normalizeAlias, salesDate } from './v2/salesPrimitives.js'

export const LOGISTICS_SPREADSHEET_ID = '14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI'
export const LOGISTICS_COST_GID = '2067374229'
export const LOGISTICS_COST_TAB = 'Logistics Cost'

export function parseLogisticsDate(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(text)) {
    return salesDate(text, 'year-first')
  }
  if (text.includes('/')) {
    return salesDate(text, 'day-first')
  }
  return salesDate(text, 'month-first-auto')
}

function isoFromMMDD(raw) {
  const d = parseMMDDDate(raw)
  if (!d) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function diffDaysIso(startIso, endIso) {
  if (!startIso || !endIso) return null
  const ms = Date.parse(`${endIso}T00:00:00Z`) - Date.parse(`${startIso}T00:00:00Z`)
  if (!Number.isFinite(ms)) return null
  return Math.round(ms / 86400000)
}

export function normalizeCarrierName(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return 'Unknown'
  if (/rivigo/i.test(text)) return 'Rivigo Courier'
  if (/cxl/i.test(text)) return 'CXL Logistics'
  if (/^lcc/i.test(text)) return 'LCC'
  if (/pon\s*pure/i.test(text)) return 'Pon Pure Logistics'
  return text
}

export function parseLogisticsCostRows(rawObjects = [], aliases = {}) {
  const lines = []
  for (const r of rawObjects) {
    const po = String(r['PO'] ?? r['PO Number'] ?? '').trim()
    const invoiceNo = String(r['INVOICE'] ?? r['Invoice'] ?? '').trim()
    const productName = String(r['Product name'] ?? r['Product'] ?? '').trim()
    const courierRaw = String(r['COURIER'] ?? r['Courier'] ?? '').trim()
    if (!po && !invoiceNo && !productName) continue
    if (/^total/i.test(po) || /^total/i.test(String(r['Location'] ?? ''))) continue

    const rawLocation = String(r['Location'] ?? '').trim()
    const hubName = String(r['HUB NAME'] ?? '').trim()
    const location = normalizeCityName(rawLocation, hubName) || rawLocation || 'Unspecified'
    const platform = normalizeAlias(r['marketplace'] || r['Platform'] || 'Unknown', aliases)
    const qty = num(r['QTY'])
    const rawWeight = num(r['Weight'])
    const rawBox = num(r['BOX'])
    const econ = resolveSaleSheetEconomics({ productName, units: qty })
    const weightKg = rawWeight > 0 ? rawWeight : econ.derivedTonnageKg
    const boxes = rawBox > 0 ? rawBox : econ.derivedBoxes

    const invoiceValue = num(r['INVOICE VALUE'])
    const logisticsAmount = num(r['logistics amount'])
    const invoiceDateIso = parseLogisticsDate(r['INVOICE DATE'])
    const month = invoiceDateIso ? invoiceDateIso.slice(0, 7) : ''

    lines.push({
      location,
      rawLocation,
      platform,
      hubName,
      poNumber: po,
      productName,
      qty,
      weightKg,
      boxes,
      invoiceNo,
      invoiceValue,
      rawInvoiceDate: String(r['INVOICE DATE'] ?? '').trim(),
      invoiceDateIso,
      month,
      courier: normalizeCarrierName(courierRaw),
      logisticsAmount,
    })
  }
  return lines
}

export async function fetchLogisticsCostSheetData(aliases = {}) {
  const urls = [
    `https://docs.google.com/spreadsheets/d/${LOGISTICS_SPREADSHEET_ID}/export?format=csv&gid=${LOGISTICS_COST_GID}&t=${Date.now()}`,
    `https://docs.google.com/spreadsheets/d/${LOGISTICS_SPREADSHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(LOGISTICS_COST_TAB)}&t=${Date.now()}`,
  ]
  let lastError = null
  for (const url of urls) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 25000)
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      if (/^\s*<(?:!doctype|html)/i.test(text)) {
        throw new Error('Returned HTML instead of CSV (check sheet sharing permissions)')
      }
      const parsed = parseCSVRaw(text)
      if (parsed.length < 2) throw new Error('Logistics Cost sheet has no data rows')
      const objects = recordsToObjects(parsed[0], parsed.slice(1))
      const lines = parseLogisticsCostRows(objects, aliases)
      if (!lines.length) throw new Error('Parsed 0 rows from Logistics Cost')
      return {
        success: true,
        lines,
        source: `${LOGISTICS_COST_TAB} (gid ${LOGISTICS_COST_GID})`,
        timestamp: new Date().toISOString(),
      }
    } catch (err) {
      lastError = err
    }
  }
  return {
    success: false,
    lines: [],
    source: `${LOGISTICS_COST_TAB} (gid ${LOGISTICS_COST_GID})`,
    timestamp: new Date().toISOString(),
    error: lastError?.message || 'Failed to load Logistics Cost sheet',
  }
}

function buildMasterPoLookup(masterPoRows = [], aliases = {}) {
  const byPo = new Map()
  for (const r of masterPoRows) {
    const po = String(r['PO Number'] ?? '').trim()
    if (!po) continue
    const key = po.toUpperCase()
    if (!byPo.has(key)) {
      byPo.set(key, {
        poNumber: po,
        platform: normalizeAlias(r['Platform'] || 'Unknown', aliases),
        city: normalizeCityName(r['City'] ?? r['City '] ?? '', r['FacilityName']) || 'Unspecified',
        state: String(r['State'] ?? '').trim(),
        hubName: String(r['FacilityName'] || '').trim(),
        status: String(r['Status'] || '').trim(),
        remarks: String(r['Remarks'] || '').trim(),
        releasedIso: isoFromMMDD(r['PO Released Date(MM-DD-YYYY)']),
        invoiceIso: isoFromMMDD(r['Invoice Date (MM-DD-YYYY)']),
        appointmentIso: isoFromMMDD(r['Appointment Date(MM-DD-YYYY)']),
        expiryIso: isoFromMMDD(r['Expiry Date(MM-DD-YYYY)']),
        actualDeliveryIso: isoFromMMDD(r['Actual Delivery Date(MM-DD-YYYY)']),
        poQty: 0,
        deliveredQty: 0,
        rejectedQty: 0,
        tonnageKg: 0,
        boxes: 0,
        poValue: 0,
        invoiceValue: 0,
        lines: [],
      })
    }
    const agg = byPo.get(key)
    const qty = num(r['PO Qty'])
    const del = num(r['Delivered QTY'] ?? r['Delivered Qty'])
    const rej = num(r['Rejected Qty'])
    const prod = String(r['Product'] || '').trim()
    const econ = resolveSaleSheetEconomics({ productName: prod, units: qty })
    const w = num(r['Tonnage']) > 0 ? num(r['Tonnage']) : econ.derivedTonnageKg
    const b = num(r['Box Count']) > 0 ? num(r['Box Count']) : econ.derivedBoxes

    agg.poQty += qty
    agg.deliveredQty += del
    agg.rejectedQty += rej
    agg.tonnageKg += w
    agg.boxes += b
    const pv = num(r['PO Value with Tax'])
    const iv = num(r['Invoice Value'])
    if (pv > agg.poValue) agg.poValue = pv
    if (iv > agg.invoiceValue) agg.invoiceValue = iv
    if (!agg.actualDeliveryIso) agg.actualDeliveryIso = isoFromMMDD(r['Actual Delivery Date(MM-DD-YYYY)'])
    if (!agg.appointmentIso) agg.appointmentIso = isoFromMMDD(r['Appointment Date(MM-DD-YYYY)'])
    if (!agg.expiryIso) agg.expiryIso = isoFromMMDD(r['Expiry Date(MM-DD-YYYY)'])
    if (!agg.remarks && r['Remarks']) agg.remarks = String(r['Remarks']).trim()
    agg.lines.push({ product: prod, qty, tonnageKg: w, boxes: b })
  }
  return byPo
}

function summarizeCarrierBuckets(shipments = []) {
  const byCityCarrier = new Map()
  const byPlatCarrier = new Map()
  const byCarrier = new Map()

  const add = (map, key, s) => {
    let agg = map.get(key)
    if (!agg) {
      agg = {
        carrier: s.courier,
        shipments: 0,
        tonnageKg: 0,
        cost: 0,
        transitSum: 0,
        transitCount: 0,
        slaMet: 0,
        slaTotal: 0,
        rtoCount: 0,
      }
      map.set(key, agg)
    }
    agg.shipments++
    agg.tonnageKg += s.weightKg
    agg.cost += s.logisticsAmount
    if (s.transitDays != null && s.transitDays >= 0) {
      agg.transitSum += s.transitDays
      agg.transitCount++
    }
    if (s.slaMet != null) {
      agg.slaTotal++
      if (s.slaMet) agg.slaMet++
    }
    if (String(s.poStatus || '').trim().toLowerCase() === 'rto') {
      agg.rtoCount++
    }
  }

  for (const s of shipments) {
    if (!s.courier || s.courier === 'Unknown' || s.weightKg <= 0 || s.logisticsAmount <= 0) continue
    add(byCarrier, s.courier, s)
    if (s.location && s.location !== 'Unspecified') {
      add(byCityCarrier, `${s.location}|${s.courier}`, s)
    }
    if (s.platform && s.platform !== 'Unknown') {
      add(byPlatCarrier, `${s.platform}|${s.courier}`, s)
    }
  }

  const finalize = (agg) => ({
    ...agg,
    avgRatePerKg: agg.tonnageKg > 0 ? agg.cost / agg.tonnageKg : null,
    avgTransitDays: agg.transitCount > 0 ? agg.transitSum / agg.transitCount : null,
    slaOnTimePct: agg.slaTotal > 0 ? (agg.slaMet / agg.slaTotal) * 100 : null,
    rtoRatePct: agg.shipments > 0 ? (agg.rtoCount / agg.shipments) * 100 : 0,
  })

  const globalCarriers = [...byCarrier.values()].map(finalize)
  const cityCarriers = new Map()
  for (const [k, v] of byCityCarrier.entries()) cityCarriers.set(k, finalize(v))
  const platCarriers = new Map()
  for (const [k, v] of byPlatCarrier.entries()) platCarriers.set(k, finalize(v))

  return { globalCarriers, cityCarriers, platCarriers }
}

const SOUTH_OPERATED_LOCATIONS = new Set([
  // Tamil Nadu (CXL + LCC operate; Coimbatore uses Own Vehicle separately)
  'chennai', 'coimbatore', 'salem', 'trichy', 'tiruchirappalli', 'madurai',
  'tirupur', 'tiruppur', 'erode', 'vellore', 'thanjavur', 'tirunelveli',
  'thoothukudi', 'tuticorin', 'kanchipuram', 'kancheepuram', 'tiruvallur',
  'thiruvallur', 'chengalpattu', 'karur', 'hosur', 'dindigul', 'nagercoil',
  'cuddalore', 'kumbakonam', 'ranipet', 'sivakasi', 'namakkal', 'pollachi',
  'ambattur', 'avadi', 'tambaram', 'ooty', 'udagamandalam', 'krishnagiri',
  'dharmapuri', 'villupuram', 'virudhunagar', 'theni', 'nagapattinam',
  'pudukkottai', 'ramanathapuram', 'ariyalur', 'perambalur', 'tenkasi',
  'kallakurichi', 'tirupattur', 'mayiladuthurai', 'nilgiris', 'kanyakumari',
  'tiruvannamalai', 'sriperumbudur', 'oragadam', 'gummidipoondi', 'maraimalai',
  'pondicherry', 'puducherry', 'tamil nadu', 'tamilnadu',
  // Karnataka (CXL + LCC operate)
  'bangalore', 'bengaluru', 'mysore', 'mysuru', 'mangalore', 'hubli',
  'hubballi', 'belgaum', 'belagavi', 'tumkur', 'davangere', 'dharwad',
  'shimoga', 'bellary', 'udupi', 'narasapura', 'hoskote', 'malur', 'kolar',
  'karnataka',
  // Hyderabad metro (CXL + LCC operate)
  'hyderabad', 'secunderabad', 'shamshabad', 'medchal', 'patancheru',
  'kothur', 'sangareddy', 'cyberabad',
])

function cleanLocText(v) {
  return String(v ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function localTodayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function classifyOperatingZone({
  location = '',
  state = '',
  hubName = '',
  expiryIso = null,
  refDateIso = null,
  remarks = '',
} = {}) {
  const normLoc = cleanLocText(location)
  const normState = cleanLocText(state)
  const combined = `${normLoc} ${normState} ${cleanLocText(hubName)}`.trim()

  // Priority 1: Near-expiry urgent dispatch (within 3 days of PO expiry, or up to 7 days overrun at dispatch, or explicitly tagged) -> Pon Pure Logistics only
  const daysToExpiry = (expiryIso && refDateIso) ? diffDaysIso(refDateIso, expiryIso) : null
  if ((daysToExpiry != null && daysToExpiry >= -7 && daysToExpiry <= 3) || /near\s*expir/i.test(remarks || '')) {
    return {
      zone: 'Near Expiry Urgent',
      eligibleCarriers: ['Pon Pure Logistics'],
      fixedCarrier: 'Pon Pure Logistics',
      daysToExpiry,
    }
  }

  // Priority 2: Coimbatore in Tamil Nadu -> Own Vehicle
  if (/\b(coimbatore|pollachi)\b/.test(combined)) {
    return {
      zone: 'Coimbatore (Own Fleet)',
      eligibleCarriers: ['Own Vehicle'],
      fixedCarrier: 'Own Vehicle',
      daysToExpiry,
    }
  }

  // Priority 3: Tamil Nadu, Karnataka & Hyderabad -> CXL Logistics, LCC, or Rivigo Courier (never Pon Pure)
  const southByState = /\b(tamil\s*nadu|tamilnadu|karnataka|hyderabad)\b/.test(normState)
  const southByCity = SOUTH_OPERATED_LOCATIONS.has(normLoc)
    || [...SOUTH_OPERATED_LOCATIONS].some(token => token.length >= 4 && new RegExp(`\\b${token}\\b`).test(combined))
  if (southByState || southByCity) {
    return {
      zone: 'TN / KA / HYD',
      eligibleCarriers: ['CXL Logistics', 'LCC', 'Rivigo Courier'],
      fixedCarrier: null,
      daysToExpiry,
    }
  }

  // Priority 4: Rest of India -> Rivigo Courier only (CXL & LCC do not operate outside TN/KA/HYD)
  return {
    zone: 'Pan-India',
    eligibleCarriers: ['Rivigo Courier'],
    fixedCarrier: 'Rivigo Courier',
    daysToExpiry,
  }
}

/**
 * Recommends a unique optimal transporter per PO strictly enforcing:
 * 1. Near-expiry dispatch -> Pon Pure Logistics
 * 2. Coimbatore (TN) -> Own Vehicle
 * 3. Tamil Nadu, Karnataka, Hyderabad -> CXL Logistics, LCC, or Rivigo Courier (scored 55% lowest Rs/KG, 35% fastest transit, 10% low RTO)
 * 4. Rest of India -> Rivigo Courier only (Pan-India)
 */
export function recommendTransporter({
  location,
  state = '',
  hubName = '',
  platform,
  weightKg,
  currentCourier = '',
  currentCost = null,
  currentTransitDays = null,
  expiryIso = null,
  refDateIso = null,
  remarks = '',
  benchmarks,
}) {
  const zoneInfo = classifyOperatingZone({ location, state, hubName, expiryIso, refDateIso, remarks })
  const { globalCarriers = [], cityCarriers = new Map(), platCarriers = new Map() } = benchmarks || {}
  const fallbackTransitByCarrier = new Map(globalCarriers.map(g => [g.carrier, g.avgTransitDays]))
  const globalByName = new Map(globalCarriers.map(g => [g.carrier, g]))

  if (zoneInfo.fixedCarrier === 'Own Vehicle') {
    const savings = currentCourier && currentCourier !== 'Own Vehicle' ? Math.max(0, currentCost ?? 0) : 0
    return {
      operatingZone: zoneInfo.zone,
      recommendedCarrier: 'Own Vehicle',
      bestCostCarrier: 'Own Vehicle',
      fastestCarrier: 'Own Vehicle',
      estRatePerKg: 0,
      estCost: 0,
      estTransitDays: 1,
      potentialSavingsRs: savings,
      daysSaved: currentTransitDays != null ? Math.max(0, currentTransitDays - 1) : 0,
      sameAsCurrent: currentCourier === 'Own Vehicle',
      scopeLabel: zoneInfo.zone,
      reason: savings > 0
        ? `Coimbatore local fleet — use Own Vehicle (saves ₹${Math.round(savings).toLocaleString('en-IN')} external freight)`
        : 'Coimbatore dispatch — assign Own Vehicle (zero third-party freight)',
    }
  }

  if (zoneInfo.fixedCarrier === 'Pon Pure Logistics') {
    const ponStat = globalByName.get('Pon Pure Logistics')
    const estRatePerKg = ponStat?.avgRatePerKg ?? (weightKg > 0 ? 3000 / weightKg : null)
    const estTransitDays = ponStat?.avgTransitDays ?? 1.0
    const estCost = currentCourier === 'Pon Pure Logistics' && currentCost != null
      ? currentCost
      : (ponStat?.avgRatePerKg && weightKg > 0 ? ponStat.avgRatePerKg * weightKg : 3000)
    const same = currentCourier === 'Pon Pure Logistics'
    const expNote = zoneInfo.daysToExpiry != null ? `${zoneInfo.daysToExpiry}d to expiry` : 'Near-expiry SLA'
    return {
      operatingZone: zoneInfo.zone,
      recommendedCarrier: 'Pon Pure Logistics',
      bestCostCarrier: 'Pon Pure Logistics',
      fastestCarrier: 'Pon Pure Logistics',
      estRatePerKg,
      estCost,
      estTransitDays,
      potentialSavingsRs: 0,
      daysSaved: (!same && currentTransitDays != null) ? Math.max(0, currentTransitDays - estTransitDays) : 0,
      sameAsCurrent: same,
      scopeLabel: zoneInfo.zone,
      reason: same
        ? `Optimal urgent specialist (${expNote})`
        : `Near-expiry dispatch (${expNote}) — hire Pon Pure Logistics`,
    }
  }

  // Allowed carriers for TN/KA/HYD (['CXL Logistics', 'LCC', 'Rivigo Courier']) or Pan-India (['Rivigo Courier'])
  const allowed = new Set(zoneInfo.eligibleCarriers)
  const filterPool = (list) => list.filter(c => c && c.avgRatePerKg > 0 && allowed.has(c.carrier))

  const cityCandidates = location
    ? filterPool([...allowed].map(name => cityCarriers.get(`${location}|${name}`)))
    : []
  const platCandidates = platform
    ? filterPool([...allowed].map(name => platCarriers.get(`${platform}|${name}`)))
    : []
  const globalPool = filterPool(globalCarriers)

  let scopeLabel = zoneInfo.zone
  let pool = globalPool
  if (zoneInfo.fixedCarrier === 'Rivigo Courier') {
    const cityRiv = cityCarriers.get(`${location}|Rivigo Courier`)
    const platRiv = platCarriers.get(`${platform}|Rivigo Courier`)
    const globRiv = globalByName.get('Rivigo Courier')
    const chosen = (cityRiv?.avgRatePerKg > 0 && cityRiv) || (platRiv?.avgRatePerKg > 0 && platRiv) || globRiv
    if (!chosen) {
      return {
        operatingZone: zoneInfo.zone,
        recommendedCarrier: 'Rivigo Courier',
        bestCostCarrier: 'Rivigo Courier',
        fastestCarrier: 'Rivigo Courier',
        estRatePerKg: null,
        estCost: currentCost,
        estTransitDays: null,
        potentialSavingsRs: 0,
        daysSaved: 0,
        sameAsCurrent: currentCourier === 'Rivigo Courier',
        scopeLabel: zoneInfo.zone,
        reason: 'Pan-India lane outside TN/KA/HYD — Rivigo Courier only',
      }
    }
    pool = [chosen]
  } else if (cityCandidates.length >= 2) {
    pool = cityCandidates
    scopeLabel = `${location} (${zoneInfo.zone})`
  } else if (platCandidates.length >= 2) {
    pool = platCandidates
    scopeLabel = `${platform} · ${zoneInfo.zone}`
  }

  if (!pool.length) {
    return {
      operatingZone: zoneInfo.zone,
      recommendedCarrier: zoneInfo.eligibleCarriers[0] || 'Rivigo Courier',
      bestCostCarrier: zoneInfo.eligibleCarriers[0] || 'Rivigo Courier',
      fastestCarrier: zoneInfo.eligibleCarriers[0] || 'Rivigo Courier',
      estRatePerKg: null,
      estCost: currentCost,
      estTransitDays: null,
      potentialSavingsRs: 0,
      daysSaved: 0,
      sameAsCurrent: currentCourier === (zoneInfo.eligibleCarriers[0] || 'Rivigo Courier'),
      scopeLabel: zoneInfo.zone,
      reason: `${zoneInfo.zone} default carrier (awaiting lane rate benchmark)`,
    }
  }

  const enriched = pool.map(c => {
    const estTransit = c.avgTransitDays ?? fallbackTransitByCarrier.get(c.carrier) ?? 4.0
    const estCost = weightKg > 0 ? c.avgRatePerKg * weightKg : c.cost / Math.max(1, c.shipments)
    return { ...c, estTransit, estCost }
  })

  const minRate = Math.min(...enriched.map(c => c.avgRatePerKg))
  const minTransit = Math.max(0.5, Math.min(...enriched.map(c => c.estTransit)))

  const scored = enriched.map(c => {
    const costRatio = c.avgRatePerKg / minRate
    const speedRatio = Math.max(0.5, c.estTransit) / minTransit
    const rtoPenalty = 1 + (c.rtoRatePct || 0) / 100
    const score = 0.55 * costRatio + 0.35 * speedRatio + 0.10 * rtoPenalty
    return { ...c, score }
  }).sort((a, b) => a.score - b.score)

  const best = scored[0]
  const bestCostCarrier = [...enriched].sort((a, b) => a.avgRatePerKg - b.avgRatePerKg)[0]
  const fastestCarrier = [...enriched].sort((a, b) => a.estTransit - b.estTransit)[0]

  const currentIllegalCarrier = Boolean(currentCourier && !allowed.has(currentCourier))
  const sameAsCurrent = Boolean(currentCourier && best.carrier === currentCourier && !currentIllegalCarrier)
  const actualCost = currentCost != null ? currentCost : (weightKg > 0 ? best.estCost : null)
  const potentialSavingsRs = (!sameAsCurrent && actualCost != null && weightKg > 0)
    ? Math.max(0, actualCost - best.estCost)
    : 0
  const daysSaved = (!sameAsCurrent && currentTransitDays != null && best.estTransit != null)
    ? currentTransitDays - best.estTransit
    : 0

  let reason = `₹${best.avgRatePerKg.toFixed(1)}/KG · ${best.estTransit.toFixed(1)}d (${scopeLabel})`
  if (currentIllegalCarrier) {
    reason = `${zoneInfo.zone}: ${currentCourier} not eligible — use ${best.carrier} (₹${best.avgRatePerKg.toFixed(1)}/KG)`
  } else if (sameAsCurrent) {
    reason = `Optimal in ${zoneInfo.zone} (${reason})`
  } else if (potentialSavingsRs > 25 || daysSaved >= 0.5) {
    const parts = []
    if (potentialSavingsRs > 25) parts.push(`saves ~₹${Math.round(potentialSavingsRs).toLocaleString('en-IN')}`)
    if (daysSaved >= 0.5) parts.push(`${daysSaved.toFixed(1)}d faster`)
    reason = `${best.carrier} (${scopeLabel}): ${parts.join(', ')}`
  }

  return {
    operatingZone: zoneInfo.zone,
    recommendedCarrier: best.carrier,
    bestCostCarrier: bestCostCarrier.carrier,
    fastestCarrier: fastestCarrier.carrier,
    estRatePerKg: best.avgRatePerKg,
    estCost: best.estCost,
    estTransitDays: best.estTransit,
    potentialSavingsRs,
    daysSaved,
    sameAsCurrent,
    scopeLabel,
    reason,
  }
}

export function buildLogisticsAnalytics({
  logisticsLines = [],
  masterPoRows = [],
  salesRows = [],
  adsRows = [],
  aliases = {},
  todayIso = localTodayIso(),
} = {}) {
  const poMap = buildMasterPoLookup(masterPoRows, aliases)

  // Group Logistics Cost rows into unique PO shipments, avoiding invoice freight duplication across SKUs
  const poGroupMap = new Map()
  for (let i = 0; i < logisticsLines.length; i++) {
    const line = logisticsLines[i]
    const key = line.poNumber ? line.poNumber.toUpperCase() : (line.invoiceNo ? `INV:${line.invoiceNo}` : `ROW:${i}`)
    if (!poGroupMap.has(key)) {
      poGroupMap.set(key, {
        poNumber: line.poNumber,
        location: line.location,
        platform: line.platform,
        hubName: line.hubName,
        courier: line.courier,
        invoiceDateIso: line.invoiceDateIso,
        month: line.month,
        qty: 0,
        weightKg: 0,
        boxes: 0,
        invoiceBuckets: new Map(),
        invoices: new Set(),
        skuLines: [],
      })
    }
    const g = poGroupMap.get(key)
    g.qty += line.qty
    g.weightKg += line.weightKg
    g.boxes += line.boxes
    if (line.invoiceNo) g.invoices.add(line.invoiceNo)
    const invKey = line.invoiceNo || '__default__'
    const invAgg = g.invoiceBuckets.get(invKey) || { logisticsAmount: 0, invoiceValue: 0 }
    if (line.logisticsAmount > invAgg.logisticsAmount) invAgg.logisticsAmount = line.logisticsAmount
    if (line.invoiceValue > invAgg.invoiceValue) invAgg.invoiceValue = line.invoiceValue
    g.invoiceBuckets.set(invKey, invAgg)
    g.skuLines.push({ productName: line.productName, qty: line.qty, weightKg: line.weightKg, boxes: line.boxes })
  }

  const rawShipments = []
  for (const g of poGroupMap.values()) {
    let logisticsAmount = 0
    let invoiceValue = 0
    for (const inv of g.invoiceBuckets.values()) {
      logisticsAmount += inv.logisticsAmount
      invoiceValue += inv.invoiceValue
    }
    const poMaster = g.poNumber ? poMap.get(g.poNumber.toUpperCase()) : null
    if (!invoiceValue && poMaster) invoiceValue = poMaster.invoiceValue || poMaster.poValue || 0
    const weightKg = g.weightKg > 0 ? g.weightKg : (poMaster?.tonnageKg || 0)
    const startIso = g.invoiceDateIso || poMaster?.invoiceIso || poMaster?.releasedIso || null
    const deliveryIso = poMaster?.actualDeliveryIso || null
    const transitDays = (startIso && deliveryIso) ? Math.max(0, diffDaysIso(startIso, deliveryIso)) : null
    const poLeadDays = (poMaster?.releasedIso && deliveryIso) ? Math.max(0, diffDaysIso(poMaster.releasedIso, deliveryIso)) : null
    const delayDays = (poMaster?.appointmentIso && deliveryIso) ? diffDaysIso(poMaster.appointmentIso, deliveryIso) : null
    const slaMet = delayDays != null ? delayDays <= 0 : null
    const ratePerKg = weightKg > 0 ? logisticsAmount / weightKg : null
    const freightPctOfInv = invoiceValue > 0 ? (logisticsAmount / invoiceValue) * 100 : null

    rawShipments.push({
      poNumber: g.poNumber,
      invoice: [...g.invoices].join(', '),
      invoiceDateIso: g.invoiceDateIso,
      month: g.month || (startIso ? startIso.slice(0, 7) : ''),
      location: (g.location && g.location !== 'Unspecified') ? g.location : (poMaster?.city || 'Unspecified'),
      platform: (g.platform && g.platform !== 'Unknown') ? g.platform : (poMaster?.platform || 'Unknown'),
      hubName: g.hubName || poMaster?.hubName || '',
      courier: g.courier,
      qty: g.qty,
      weightKg,
      boxes: g.boxes,
      invoiceValue,
      logisticsAmount,
      ratePerKg,
      freightPctOfInv,
      skuCount: g.skuLines.length,
      skuSummary: g.skuLines.map(s => s.productName).filter(Boolean).join(', '),
      poStatus: poMaster?.status || 'Unmatched PO',
      poState: poMaster?.state || '',
      poRemarks: poMaster?.remarks || '',
      poReleasedIso: poMaster?.releasedIso || null,
      appointmentIso: poMaster?.appointmentIso || null,
      expiryIso: poMaster?.expiryIso || null,
      actualDeliveryIso: deliveryIso,
      refDateIso: startIso,
      transitDays,
      poLeadDays,
      delayDays,
      slaMet,
      rejectedQty: poMaster?.rejectedQty || 0,
      deliveredQty: poMaster?.deliveredQty || 0,
      poMatched: Boolean(poMaster),
    })
  }

  const benchmarks = summarizeCarrierBuckets(rawShipments)

  const shipments = rawShipments.map(s => {
    const rec = recommendTransporter({
      location: s.location,
      state: s.poState,
      hubName: s.hubName,
      platform: s.platform,
      weightKg: s.weightKg,
      currentCourier: s.courier,
      currentCost: s.logisticsAmount,
      currentTransitDays: s.transitDays,
      expiryIso: s.expiryIso,
      refDateIso: s.refDateIso,
      remarks: s.poRemarks,
      benchmarks,
    })
    return {
      ...s,
      operatingZone: rec?.operatingZone || 'Pan-India',
      recommendedCarrier: rec?.recommendedCarrier || s.courier,
      bestCostCarrier: rec?.bestCostCarrier || s.courier,
      fastestCarrier: rec?.fastestCarrier || s.courier,
      estRecommendedCost: rec?.estCost ?? s.logisticsAmount,
      estRecommendedDays: rec?.estTransitDays ?? s.transitDays,
      potentialSavingsRs: rec?.potentialSavingsRs ?? 0,
      daysSaved: rec?.daysSaved ?? 0,
      recommendationReason: rec?.reason || '—',
      isOptimalCarrier: rec ? rec.sameAsCurrent : true,
    }
  }).sort((a, b) => (b.invoiceDateIso || '').localeCompare(a.invoiceDateIso || '') || b.logisticsAmount - a.logisticsAmount)

  // Open / Active PO Transporter Advisor for Master POs not yet in Logistics Cost
  const shippedPoSet = new Set(shipments.map(s => s.poNumber?.toUpperCase()).filter(Boolean))
  const openPoRecommendations = []
  for (const po of poMap.values()) {
    if (shippedPoSet.has(po.poNumber.toUpperCase())) continue
    if (isClosedPOStatus(po.status)) continue
    const rec = recommendTransporter({
      location: po.city,
      state: po.state,
      hubName: po.hubName,
      platform: po.platform,
      weightKg: po.tonnageKg,
      expiryIso: po.expiryIso,
      refDateIso: todayIso,
      remarks: po.remarks,
      benchmarks,
    })
    openPoRecommendations.push({
      poNumber: po.poNumber,
      platform: po.platform,
      city: po.city,
      hubName: po.hubName,
      status: po.status,
      appointmentIso: po.appointmentIso,
      expiryIso: po.expiryIso,
      poQty: po.poQty,
      tonnageKg: po.tonnageKg,
      boxes: po.boxes,
      poValue: po.poValue,
      operatingZone: rec?.operatingZone || 'Pan-India',
      recommendedCarrier: rec?.recommendedCarrier || '—',
      bestCostCarrier: rec?.bestCostCarrier || '—',
      fastestCarrier: rec?.fastestCarrier || '—',
      estRatePerKg: rec?.estRatePerKg ?? null,
      estFreightCost: rec?.estCost ?? null,
      estTransitDays: rec?.estTransitDays ?? null,
      recommendationReason: rec?.reason || 'Insufficient lane history',
    })
  }
  openPoRecommendations.sort((a, b) => (a.appointmentIso || '9999').localeCompare(b.appointmentIso || '9999'))

  // Integrate Sales & Ads by platform
  const salesByPlat = new Map()
  for (const row of salesRows || []) {
    const plat = row.platform || 'Unknown'
    const s = salesByPlat.get(plat) || { grossSales: 0, netRevenue: 0, sheetInvoiceCost: 0 }
    s.grossSales += row.grossValue ?? row.netSales ?? 0
    s.netRevenue += row.netSales ?? 0
    const econ = resolveSaleSheetEconomics(row)
    if (econ.invoiceCostTotal != null) s.sheetInvoiceCost += econ.invoiceCostTotal
    salesByPlat.set(plat, s)
  }
  const adsByPlat = new Map()
  for (const ad of adsRows || []) {
    const plat = ad.platform || 'Unknown'
    adsByPlat.set(plat, (adsByPlat.get(plat) || 0) + (ad.spend || 0))
  }

  return {
    shipments,
    openPoRecommendations,
    benchmarks,
    salesByPlat,
    adsByPlat,
  }
}

export function summarizeLogisticsSlice({ shipments = [], salesByPlat = new Map(), adsByPlat = new Map(), benchmarks }) {
  let totalShipments = 0
  let totalTonnage = 0
  let totalCost = 0
  let totalInvoiceValue = 0
  let totalQty = 0
  let totalBoxes = 0
  let totalPotentialSavings = 0
  let transitSum = 0
  let transitCount = 0
  let slaMet = 0
  let slaTotal = 0
  let rtoCount = 0
  let poMatchedCount = 0

  const carrierMap = new Map()
  const destMap = new Map()
  const platformMap = new Map()

  const touchBucket = (map, key, extra, s) => {
    let agg = map.get(key)
    if (!agg) {
      agg = {
        ...extra,
        shipments: 0,
        tonnage: 0,
        cost: 0,
        invoiceValue: 0,
        qty: 0,
        boxes: 0,
        potentialSavings: 0,
        transitSum: 0,
        transitCount: 0,
        slaMet: 0,
        slaTotal: 0,
        rtoCount: 0,
        carriers: new Set(),
      }
      map.set(key, agg)
    }
    agg.shipments++
    agg.tonnage += s.weightKg
    agg.cost += s.logisticsAmount
    agg.invoiceValue += s.invoiceValue
    agg.qty += s.qty
    agg.boxes += s.boxes
    agg.potentialSavings += s.potentialSavingsRs || 0
    if (s.transitDays != null) { agg.transitSum += s.transitDays; agg.transitCount++ }
    if (s.slaMet != null) { agg.slaTotal++; if (s.slaMet) agg.slaMet++ }
    if (String(s.poStatus || '').trim().toLowerCase() === 'rto') agg.rtoCount++
    agg.carriers.add(s.courier)
    return agg
  }

  for (const s of shipments) {
    totalShipments++
    totalTonnage += s.weightKg
    totalCost += s.logisticsAmount
    totalInvoiceValue += s.invoiceValue
    totalQty += s.qty
    totalBoxes += s.boxes
    totalPotentialSavings += s.potentialSavingsRs || 0
    if (s.poMatched) poMatchedCount++
    if (s.transitDays != null) { transitSum += s.transitDays; transitCount++ }
    if (s.slaMet != null) { slaTotal++; if (s.slaMet) slaMet++ }
    if (String(s.poStatus || '').trim().toLowerCase() === 'rto') rtoCount++

    touchBucket(carrierMap, s.courier, { carrier: s.courier }, s)
    touchBucket(destMap, s.location, { destination: s.location }, s)
    touchBucket(platformMap, s.platform, { platform: s.platform }, s)
  }

  const finalizeBucket = (agg) => ({
    ...agg,
    carrierList: [...agg.carriers].join(', '),
    avgRate: agg.tonnage > 0 ? agg.cost / agg.tonnage : 0,
    costPerBox: agg.boxes > 0 ? agg.cost / agg.boxes : 0,
    freightPctOfInv: agg.invoiceValue > 0 ? (agg.cost / agg.invoiceValue) * 100 : null,
    avgTransitDays: agg.transitCount > 0 ? agg.transitSum / agg.transitCount : null,
    slaOnTimePct: agg.slaTotal > 0 ? (agg.slaMet / agg.slaTotal) * 100 : null,
    rtoRatePct: agg.shipments > 0 ? (agg.rtoCount / agg.shipments) * 100 : 0,
    volumeShare: totalTonnage > 0 ? (agg.tonnage / totalTonnage) * 100 : 0,
    costShare: totalCost > 0 ? (agg.cost / totalCost) * 100 : 0,
  })

  const carriers = [...carrierMap.values()].map(finalizeBucket).sort((a, b) => b.cost - a.cost)
  const destinations = [...destMap.values()].map(finalizeBucket).sort((a, b) => b.cost - a.cost)
  const platforms = [...platformMap.values()].map(p => {
    const base = finalizeBucket(p)
    const sale = salesByPlat.get(p.platform) || { grossSales: 0, netRevenue: 0, sheetInvoiceCost: 0 }
    const adsSpend = adsByPlat.get(p.platform) || 0
    const netAfterAll = sale.sheetInvoiceCost > 0
      ? sale.netRevenue - sale.sheetInvoiceCost - adsSpend - base.cost
      : null
    const southRec = recommendTransporter({
      location: 'Chennai',
      state: 'Tamil Nadu',
      platform: p.platform,
      weightKg: base.tonnage,
      benchmarks,
    })
    return {
      ...base,
      grossSales: sale.grossSales,
      netRevenue: sale.netRevenue,
      sheetInvoiceCost: sale.sheetInvoiceCost,
      adsSpend,
      logisticsPctOfNet: sale.netRevenue > 0 ? (base.cost / sale.netRevenue) * 100 : null,
      netAfterAllCosts: netAfterAll,
      recommendedCarrier: southRec?.recommendedCarrier || '—',
      bestCostCarrier: southRec?.bestCostCarrier || '—',
      fastestCarrier: southRec?.fastestCarrier || '—',
      panIndiaCarrier: 'Rivigo Courier',
      coimbatoreCarrier: 'Own Vehicle',
      nearExpiryCarrier: 'Pon Pure Logistics',
      recommendationReason: southRec?.reason || '—',
    }
  }).sort((a, b) => b.cost - a.cost)

  return {
    totalShipments,
    poMatchedCount,
    totalTonnage,
    totalCost,
    totalInvoiceValue,
    totalQty,
    totalBoxes,
    totalPotentialSavings,
    avgRate: totalTonnage > 0 ? totalCost / totalTonnage : 0,
    costPerUnit: totalQty > 0 ? totalCost / totalQty : 0,
    costPerBox: totalBoxes > 0 ? totalCost / totalBoxes : 0,
    freightPctOfInv: totalInvoiceValue > 0 ? (totalCost / totalInvoiceValue) * 100 : null,
    avgTransitDays: transitCount > 0 ? transitSum / transitCount : null,
    slaOnTimePct: slaTotal > 0 ? (slaMet / slaTotal) * 100 : null,
    rtoRatePct: totalShipments > 0 ? (rtoCount / totalShipments) * 100 : 0,
    carriers,
    destinations,
    platforms,
  }
}
