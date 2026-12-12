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
export const MASTER_PO_GID = '1664329820'
export const MASTER_PO_TAB = 'Master PO_Data'
export const LOGISTICS_COST_GID = MASTER_PO_GID
export const LOGISTICS_COST_TAB = MASTER_PO_TAB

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
  if (/own\s*vehicle/i.test(text)) return 'Own Vehicle'
  if (/shiprocket/i.test(text)) return 'Shiprocket Courier'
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
        entity: String(r['Entity'] || '').trim(),
        city: normalizeCityName(r['City'] ?? r['City '] ?? '', r['FacilityName']) || 'Unspecified',
        state: String(r['State'] ?? '').trim(),
        hubName: String(r['FacilityName'] || '').trim(),
        pincode: String(r['Pincode'] || '').trim(),
        status: String(r['Status'] || '').trim(),
        remarks: String(r['Remarks'] || '').trim(),
        courier: normalizeCarrierName(r['Transporter'] ?? r['Courier']),
        trackingNo: String(r['Tracking No'] || '').trim(),
        appointmentId: String(r['Appointment ID'] || '').trim(),
        grnDetails: String(r['GRN details'] || '').trim(),
        rtoReason: String(r['RTO Reason'] || '').trim(),
        rtoStatus: String(r['RTO Status'] || '').trim(),
        returnTransporter: String(r['Return Transporter Details'] || '').trim(),
        poDateIso: isoFromMMDD(r['DATE(MM-DD-YYYY)']),
        releasedIso: isoFromMMDD(r['PO Released Date(MM-DD-YYYY)']),
        invoiceIso: isoFromMMDD(r['Invoice Date (MM-DD-YYYY)']),
        appointmentIso: isoFromMMDD(r['Appointment Date(MM-DD-YYYY)']),
        expiryIso: isoFromMMDD(r['Expiry Date(MM-DD-YYYY)']),
        actualDeliveryIso: isoFromMMDD(r['Actual Delivery Date(MM-DD-YYYY)']),
        poQty: 0,
        dispatchedQty: 0,
        deliveredQty: 0,
        rejectedQty: 0,
        tonnageKg: 0,
        boxes: 0,
        poValue: 0,
        invoiceValue: 0,
        dnAmount: 0,
        rtoValueAtRisk: 0,
        uniqueCharges: new Set(),
        uniqueInvoices: new Set(),
        uniqueInvoiceValues: new Set(),
        lines: [],
      })
    }
    const agg = byPo.get(key)
    const qty = num(r['PO Qty'])
    const disp = num(r['Dispatched QTY'] ?? r['Dispatched Qty'])
    const del = num(r['Delivered QTY'] ?? r['Delivered Qty'])
    const rej = num(r['Rejected Qty'])
    const prod = String(r['Product'] || '').trim()
    const econ = resolveSaleSheetEconomics({ productName: prod, units: disp > 0 ? disp : qty })
    const w = num(r['Tonnage']) > 0 ? num(r['Tonnage']) : econ.derivedTonnageKg
    const b = num(r['Box Count']) > 0 ? num(r['Box Count']) : econ.derivedBoxes

    agg.poQty += qty
    agg.dispatchedQty += disp
    agg.deliveredQty += del
    agg.rejectedQty += rej
    agg.tonnageKg += w
    agg.boxes += b

    const tc = Math.round(num(r['Transport Charge']) * 100) / 100
    if (tc > 0) agg.uniqueCharges.add(tc)

    const invNo = String(r['Invoice No'] || '').trim()
    if (invNo) agg.uniqueInvoices.add(invNo)

    const pv = num(r['PO Value with Tax'])
    const iv = Math.round(num(r['Invoice Value']) * 100) / 100
    if (pv > agg.poValue) agg.poValue = pv
    if (iv > 0) {
      agg.uniqueInvoiceValues.add(iv)
      if (iv > agg.invoiceValue) agg.invoiceValue = iv
    }

    const dn = num(r['DN amount'])
    if (dn > agg.dnAmount) agg.dnAmount = dn
    const rtoRisk = num(r['RTO Value at Risk'])
    if (rtoRisk > agg.rtoValueAtRisk) agg.rtoValueAtRisk = rtoRisk

    const rowCourier = normalizeCarrierName(r['Transporter'] ?? r['Courier'])
    if (agg.courier === 'Unknown' && rowCourier !== 'Unknown') agg.courier = rowCourier
    if (!agg.trackingNo && r['Tracking No']) agg.trackingNo = String(r['Tracking No']).trim()
    if (!agg.appointmentId && r['Appointment ID']) agg.appointmentId = String(r['Appointment ID']).trim()
    if (!agg.pincode && r['Pincode']) agg.pincode = String(r['Pincode']).trim()
    if (!agg.grnDetails && r['GRN details']) agg.grnDetails = String(r['GRN details']).trim()
    if (!agg.invoiceIso) agg.invoiceIso = isoFromMMDD(r['Invoice Date (MM-DD-YYYY)'])
    if (!agg.releasedIso) agg.releasedIso = isoFromMMDD(r['PO Released Date(MM-DD-YYYY)'])
    if (!agg.poDateIso) agg.poDateIso = isoFromMMDD(r['DATE(MM-DD-YYYY)'])
    if (!agg.actualDeliveryIso) agg.actualDeliveryIso = isoFromMMDD(r['Actual Delivery Date(MM-DD-YYYY)'])
    if (!agg.appointmentIso) agg.appointmentIso = isoFromMMDD(r['Appointment Date(MM-DD-YYYY)'])
    if (!agg.expiryIso) agg.expiryIso = isoFromMMDD(r['Expiry Date(MM-DD-YYYY)'])
    if (!agg.remarks && r['Remarks']) agg.remarks = String(r['Remarks']).trim()
    if (!agg.rtoReason && r['RTO Reason']) agg.rtoReason = String(r['RTO Reason']).trim()
    if (!agg.rtoStatus && r['RTO Status']) agg.rtoStatus = String(r['RTO Status']).trim()
    agg.lines.push({ product: prod, qty: disp > 0 ? disp : qty, tonnageKg: w, boxes: b })
  }

  for (const agg of byPo.values()) {
    agg.uniqueTransportCharge = [...agg.uniqueCharges].reduce((sum, v) => sum + v, 0)
    agg.invoicesJoined = [...agg.uniqueInvoices].join(', ')
  }
  return byPo
}

function summarizeCarrierBuckets(shipments = []) {
  const byCityCarrier = new Map()
  const byPlatCarrier = new Map()
  const byCarrier = new Map()

  const activeMonths = [...new Set(shipments.map(s => s.month).filter(Boolean))].sort()
  // Exclude outdated early contract months (e.g. pre-floor billing) when >= 4 months of history exist
  const floorCutoffMonth = activeMonths.length >= 4 ? activeMonths[activeMonths.length - 4] : ''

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
        recentSmallCosts: [],
        recentAllCosts: [],
      }
      map.set(key, agg)
    }
    agg.shipments++
    agg.tonnageKg += s.weightKg
    agg.cost += s.logisticsAmount
    if (!floorCutoffMonth || (s.month && s.month >= floorCutoffMonth)) {
      agg.recentAllCosts.push(s.logisticsAmount)
      if (s.weightKg > 0 && s.weightKg <= 100) {
        agg.recentSmallCosts.push(s.logisticsAmount)
      }
    }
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

  const finalize = (agg) => {
    const minSmall = agg.recentSmallCosts.length ? Math.min(...agg.recentSmallCosts) : null
    const minAll = agg.recentAllCosts.length >= 2 ? Math.min(...agg.recentAllCosts) : null
    const minDispatchCharge = (minSmall != null && minAll != null)
      ? Math.min(minSmall, minAll)
      : (minSmall ?? minAll ?? null)
    return {
      carrier: agg.carrier,
      shipments: agg.shipments,
      tonnageKg: agg.tonnageKg,
      cost: agg.cost,
      transitSum: agg.transitSum,
      transitCount: agg.transitCount,
      slaMet: agg.slaMet,
      slaTotal: agg.slaTotal,
      rtoCount: agg.rtoCount,
      minDispatchCharge,
      avgRatePerKg: agg.tonnageKg > 0 ? agg.cost / agg.tonnageKg : null,
      avgTransitDays: agg.transitCount > 0 ? agg.transitSum / agg.transitCount : null,
      slaOnTimePct: agg.slaTotal > 0 ? (agg.slaMet / agg.slaTotal) * 100 : null,
      rtoRatePct: agg.shipments > 0 ? (agg.rtoCount / agg.shipments) * 100 : 0,
    }
  }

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
  const fallbackMinByCarrier = new Map(globalCarriers.map(g => [g.carrier, g.minDispatchCharge]))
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
    const baseRate = ponStat?.avgRatePerKg ?? (weightKg > 0 ? 3000 / weightKg : null)
    const ponFloor = ponStat?.minDispatchCharge ?? 1500
    const linearCost = (ponStat?.avgRatePerKg && weightKg > 0) ? ponStat.avgRatePerKg * weightKg : ponFloor
    const estTransitDays = ponStat?.avgTransitDays ?? 1.0
    const estCost = (currentCourier === 'Pon Pure Logistics' && currentCost != null)
      ? currentCost
      : Math.max(linearCost, ponFloor)
    const minFloorApplied = (currentCourier !== 'Pon Pure Logistics' || currentCost == null) && estCost > linearCost + 1
    const estRatePerKg = (weightKg > 0 && estCost > 0) ? estCost / weightKg : baseRate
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
      minFloorApplied,
      potentialSavingsRs: 0,
      daysSaved: (!same && currentTransitDays != null) ? Math.max(0, currentTransitDays - estTransitDays) : 0,
      sameAsCurrent: same,
      scopeLabel: zoneInfo.zone,
      reason: same
        ? `Optimal urgent specialist (${expNote})`
        : `Near-expiry dispatch (${expNote}) — hire Pon Pure Logistics${minFloorApplied ? ` (min ₹${Math.round(ponFloor).toLocaleString('en-IN')} floor)` : ''}`,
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
    const floor = c.minDispatchCharge ?? fallbackMinByCarrier.get(c.carrier) ?? 0
    const linearCost = weightKg > 0 ? c.avgRatePerKg * weightKg : c.cost / Math.max(1, c.shipments)
    const estCost = (weightKg > 0 && floor > 0) ? Math.max(linearCost, floor) : linearCost
    const minFloorApplied = weightKg > 0 && floor > 0 && estCost > linearCost + 1
    const effRate = weightKg > 0 ? estCost / weightKg : c.avgRatePerKg
    return { ...c, estTransit, estCost, linearCost, floor, minFloorApplied, effRate }
  })

  const minRate = Math.min(...enriched.map(c => c.effRate))
  const minTransit = Math.max(0.5, Math.min(...enriched.map(c => c.estTransit)))

  const scored = enriched.map(c => {
    const costRatio = c.effRate / minRate
    const speedRatio = Math.max(0.5, c.estTransit) / minTransit
    const rtoPenalty = 1 + (c.rtoRatePct || 0) / 100
    const score = 0.55 * costRatio + 0.35 * speedRatio + 0.10 * rtoPenalty
    return { ...c, score }
  }).sort((a, b) => a.score - b.score)

  const best = scored[0]
  const bestCostCarrier = [...enriched].sort((a, b) => a.effRate - b.effRate)[0]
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

  let reason = best.minFloorApplied
    ? `Min floor ₹${Math.round(best.floor).toLocaleString('en-IN')} (${best.avgRatePerKg.toFixed(1)}/KG base) · ${best.estTransit.toFixed(1)}d (${scopeLabel})`
    : `₹${best.avgRatePerKg.toFixed(1)}/KG · ${best.estTransit.toFixed(1)}d (${scopeLabel})`
  if (currentIllegalCarrier) {
    reason = `${zoneInfo.zone}: ${currentCourier} not eligible — use ${best.carrier} (${best.minFloorApplied ? `min ₹${Math.round(best.floor).toLocaleString('en-IN')}` : `₹${best.avgRatePerKg.toFixed(1)}/KG`})`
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
    estRatePerKg: best.effRate,
    estCost: best.estCost,
    estTransitDays: best.estTransit,
    minFloorApplied: best.minFloorApplied,
    potentialSavingsRs,
    daysSaved,
    sameAsCurrent,
    scopeLabel,
    reason,
  }
}

export function classifyDispatchBucket(status = '') {
  const s = String(status ?? '').trim().toLowerCase()
  if (/pending/.test(s)) return 'pending_dispatch'
  if (/in[-\s]*transit/.test(s)) return 'in_transit'
  if (/delivered/.test(s)) return 'delivered'
  if (/rto|cancel|no\s*dispatch|no\s*stock|skipped|short/.test(s)) return 'exception'
  return 'unmatched'
}

function classifyRcaCategory(s) {
  if (s.operatingZone === 'Coimbatore (Own Fleet)' && !s.isOptimalCarrier) {
    return 'Coimbatore External Freight (Use Own Vehicle)'
  }
  if (!s.isOptimalCarrier && /not eligible/i.test(s.recommendationReason || '')) {
    return 'Zone Eligibility Mismatch'
  }
  if (classifyDispatchBucket(s.poStatus) === 'exception') {
    return 'Delivery Exception (RTO / Cancelled / No Stock)'
  }
  if (s.logisticsAmount <= 0 && s.courier !== 'Own Vehicle' && s.courier !== 'Unknown') {
    return 'Awaiting Transport Charge Entry'
  }
  if (s.slaMet === false) {
    return 'Appointment SLA Breach'
  }
  if (!s.isOptimalCarrier && (s.potentialSavingsRs || 0) > 25) {
    return 'Excess Freight Rate / Slower Carrier'
  }
  return 'Optimal Execution'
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

  const rawShipments = []
  if (logisticsLines && logisticsLines.length > 0) {
    // Legacy / optional Logistics Cost line grouping (kept for unit tests or fallback)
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
      const ratePerKg = (logisticsAmount > 0 && weightKg > 0) ? logisticsAmount / weightKg : null
      const freightPctOfInv = invoiceValue > 0 ? (logisticsAmount / invoiceValue) * 100 : null

      rawShipments.push({
        poNumber: g.poNumber,
        invoice: [...g.invoices].join(', '),
        trackingNo: poMaster?.trackingNo || '',
        pincode: poMaster?.pincode || '',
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
        rtoReason: poMaster?.rtoReason || '',
        rtoStatus: poMaster?.rtoStatus || '',
        grnDetails: poMaster?.grnDetails || '',
        dnAmount: poMaster?.dnAmount || 0,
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
        dispatchBucket: classifyDispatchBucket(poMaster?.status || 'Unmatched PO'),
      })
    }
  } else {
    // Primary Master PO_Data mode: aggregate PO-level using unique Transport Charge and all Master PO columns
    for (const po of poMap.values()) {
      const bucket = classifyDispatchBucket(po.status)
      if (bucket === 'pending_dispatch') continue
      const hasCharge = po.uniqueTransportCharge > 0
      const hasCarrier = Boolean(po.courier && po.courier !== 'Unknown')
      // Only include POs that were actually dispatched, delivered, assigned a transporter, or billed
      if (!hasCharge && !hasCarrier && bucket !== 'delivered') continue

      const startIso = po.invoiceIso || po.releasedIso || po.poDateIso || null
      const deliveryIso = po.actualDeliveryIso || null
      const transitDays = (startIso && deliveryIso) ? Math.max(0, diffDaysIso(startIso, deliveryIso)) : null
      const poLeadDays = (po.releasedIso && deliveryIso) ? Math.max(0, diffDaysIso(po.releasedIso, deliveryIso)) : null
      const delayDays = (po.appointmentIso && deliveryIso) ? diffDaysIso(po.appointmentIso, deliveryIso) : null
      const slaMet = delayDays != null ? delayDays <= 0 : null
      const invoiceValue = po.invoiceValue || po.poValue || 0
      const logisticsAmount = po.uniqueTransportCharge
      const weightKg = po.tonnageKg || 0
      const ratePerKg = (logisticsAmount > 0 && weightKg > 0) ? logisticsAmount / weightKg : (po.courier === 'Own Vehicle' ? 0 : null)
      const freightPctOfInv = invoiceValue > 0 ? (logisticsAmount / invoiceValue) * 100 : null

      rawShipments.push({
        poNumber: po.poNumber,
        invoice: po.invoicesJoined || '',
        trackingNo: po.trackingNo,
        pincode: po.pincode,
        invoiceDateIso: startIso,
        month: startIso ? startIso.slice(0, 7) : '',
        location: po.city,
        platform: po.platform,
        hubName: po.hubName,
        courier: po.courier,
        qty: po.dispatchedQty > 0 ? po.dispatchedQty : po.poQty,
        weightKg,
        boxes: po.boxes,
        invoiceValue,
        logisticsAmount,
        ratePerKg,
        freightPctOfInv,
        skuCount: po.lines.length,
        skuSummary: po.lines.map(l => l.product).filter(Boolean).join(', '),
        poStatus: po.status || 'Unknown',
        poState: po.state,
        poRemarks: po.remarks,
        rtoReason: po.rtoReason,
        rtoStatus: po.rtoStatus,
        grnDetails: po.grnDetails,
        dnAmount: po.dnAmount,
        poReleasedIso: po.releasedIso,
        appointmentIso: po.appointmentIso,
        expiryIso: po.expiryIso,
        actualDeliveryIso: deliveryIso,
        refDateIso: startIso,
        transitDays,
        poLeadDays,
        delayDays,
        slaMet,
        rejectedQty: po.rejectedQty,
        deliveredQty: po.deliveredQty,
        poMatched: true,
        dispatchBucket: bucket,
      })
    }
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
    const enriched = {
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
    enriched.rcaCategory = classifyRcaCategory(enriched)
    return enriched
  }).sort((a, b) => (b.invoiceDateIso || '').localeCompare(a.invoiceDateIso || '') || b.logisticsAmount - a.logisticsAmount)

  // Open / Pending & In-Transit PO Transporter Advisor for Master POs not yet in Logistics Cost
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
    const poMonth = (po.invoiceIso || po.appointmentIso || po.releasedIso || '').slice(0, 7) || ''
    openPoRecommendations.push({
      poNumber: po.poNumber,
      platform: po.platform,
      city: po.city,
      hubName: po.hubName,
      status: po.status,
      dispatchBucket: classifyDispatchBucket(po.status),
      poMonth,
      releasedIso: po.releasedIso,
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
      minFloorApplied: Boolean(rec?.minFloorApplied),
      recommendationReason: rec?.reason || 'Insufficient lane history',
    })
  }
  openPoRecommendations.sort((a, b) => (a.appointmentIso || a.releasedIso || '9999').localeCompare(b.appointmentIso || b.releasedIso || '9999'))

  const pendingDispatchPos = openPoRecommendations.filter(p => p.dispatchBucket === 'pending_dispatch')
  const inTransitUnbilledPos = openPoRecommendations.filter(p => p.dispatchBucket !== 'pending_dispatch')

  // Integrate Sales & Ads by platform AND by month|platform so full-tab month filtering works end-to-end
  const salesByPlat = new Map()
  const salesByMonthPlat = new Map()
  for (const row of salesRows || []) {
    const plat = row.platform || 'Unknown'
    const month = row.month || (row.date ? String(row.date).slice(0, 7) : '')
    const econ = resolveSaleSheetEconomics(row)
    const gross = row.grossValue ?? row.netSales ?? 0
    const net = row.netSales ?? 0
    const invCost = econ.invoiceCostTotal ?? 0

    const s = salesByPlat.get(plat) || { grossSales: 0, netRevenue: 0, sheetInvoiceCost: 0 }
    s.grossSales += gross
    s.netRevenue += net
    s.sheetInvoiceCost += invCost
    salesByPlat.set(plat, s)

    if (month) {
      const mKey = `${month}|${plat}`
      const ms = salesByMonthPlat.get(mKey) || { grossSales: 0, netRevenue: 0, sheetInvoiceCost: 0 }
      ms.grossSales += gross
      ms.netRevenue += net
      ms.sheetInvoiceCost += invCost
      salesByMonthPlat.set(mKey, ms)
    }
  }

  const adsByPlat = new Map()
  const adsByMonthPlat = new Map()
  for (const ad of adsRows || []) {
    const plat = ad.platform || 'Unknown'
    const month = ad.month || (ad.date ? String(ad.date).slice(0, 7) : '')
    const spend = ad.spend || 0
    adsByPlat.set(plat, (adsByPlat.get(plat) || 0) + spend)
    if (month) {
      const mKey = `${month}|${plat}`
      adsByMonthPlat.set(mKey, (adsByMonthPlat.get(mKey) || 0) + spend)
    }
  }

  const trendsAndForecast = computeMonthlyTrendsAndForecast({
    shipments,
    pendingPos: pendingDispatchPos,
    salesByMonthPlat,
    adsByMonthPlat,
  })

  return {
    shipments,
    openPoRecommendations,
    pendingDispatchPos,
    inTransitUnbilledPos,
    benchmarks,
    salesByPlat,
    salesByMonthPlat,
    adsByPlat,
    adsByMonthPlat,
    trendsAndForecast,
  }
}

export function summarizeLogisticsSlice({
  shipments = [],
  salesByPlat = new Map(),
  adsByPlat = new Map(),
  salesByMonthPlat,
  adsByMonthPlat,
  selectedMonth = 'All',
  benchmarks,
}) {
  let totalShipments = 0
  let totalTonnage = 0
  let totalBilledTonnage = 0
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
        billedShipments: 0,
        tonnage: 0,
        billedTonnage: 0,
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
    if (s.logisticsAmount > 0) {
      agg.billedShipments++
      agg.billedTonnage += s.weightKg
    }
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
    if (s.logisticsAmount > 0) totalBilledTonnage += s.weightKg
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
    avgRate: agg.billedTonnage > 0 ? agg.cost / agg.billedTonnage : (agg.tonnage > 0 ? agg.cost / agg.tonnage : 0),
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
  const useMonthSlice = Boolean(selectedMonth && selectedMonth !== 'All' && salesByMonthPlat && adsByMonthPlat)
  const platforms = [...platformMap.values()].map(p => {
    const base = finalizeBucket(p)
    const sale = (useMonthSlice
      ? salesByMonthPlat.get(`${selectedMonth}|${p.platform}`)
      : salesByPlat.get(p.platform)) || { grossSales: 0, netRevenue: 0, sheetInvoiceCost: 0 }
    const adsSpend = (useMonthSlice
      ? adsByMonthPlat.get(`${selectedMonth}|${p.platform}`)
      : adsByPlat.get(p.platform)) || 0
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
    totalBilledTonnage,
    totalCost,
    totalInvoiceValue,
    totalQty,
    totalBoxes,
    totalPotentialSavings,
    avgRate: totalBilledTonnage > 0 ? totalCost / totalBilledTonnage : (totalTonnage > 0 ? totalCost / totalTonnage : 0),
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

function nextMonthIso(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ''
  const [y, m] = ym.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v))
}

function buildDimensionMomForecast({
  shipments = [],
  pendingPos = [],
  months = [],
  completedMonths = [],
  latestMonth = null,
  isPartialMtd = false,
  getShipKey,
  getPendingKey,
  labelKey = 'name',
}) {
  const bucketMap = new Map()
  const touch = (key) => {
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        [labelKey]: key,
        byMonth: new Map(),
        pendingPos: 0,
        pendingWeightKg: 0,
        pendingEstCost: 0,
      })
    }
    return bucketMap.get(key)
  }

  for (const s of shipments) {
    if (!s.month) continue
    const key = getShipKey(s) || 'Unknown'
    const entry = touch(key)
    const m = entry.byMonth.get(s.month) || {
      month: s.month,
      cost: 0,
      weightKg: 0,
      boxes: 0,
      shipments: 0,
      transitSum: 0,
      transitCount: 0,
      potentialSavings: 0,
    }
    m.cost += s.logisticsAmount || 0
    m.weightKg += s.weightKg || 0
    m.boxes += s.boxes || 0
    m.shipments++
    m.potentialSavings += s.potentialSavingsRs || 0
    if (s.transitDays != null) {
      m.transitSum += s.transitDays
      m.transitCount++
    }
    entry.byMonth.set(s.month, m)
  }

  for (const po of pendingPos) {
    const key = getPendingKey(po) || 'Unknown'
    const entry = touch(key)
    entry.pendingPos++
    entry.pendingWeightKg += po.tonnageKg || 0
    entry.pendingEstCost += po.estFreightCost ?? 0
  }

  const lastFullMonth = completedMonths[completedMonths.length - 1] || null
  const prevFullMonth = completedMonths[completedMonths.length - 2] || null

  return [...bucketMap.values()].map(entry => {
    let totalCost = 0
    let totalWeight = 0
    let totalShipments = 0
    let totalSavings = 0
    let transitSum = 0
    let transitCount = 0
    const monthly = {}

    for (const ym of months) {
      const m = entry.byMonth.get(ym)
      if (!m) {
        monthly[ym] = { month: ym, cost: 0, weightKg: 0, shipments: 0, avgRate: null, avgTransitDays: null }
        continue
      }
      totalCost += m.cost
      totalWeight += m.weightKg
      totalShipments += m.shipments
      totalSavings += m.potentialSavings
      transitSum += m.transitSum
      transitCount += m.transitCount
      monthly[ym] = {
        month: ym,
        cost: m.cost,
        weightKg: m.weightKg,
        shipments: m.shipments,
        avgRate: m.weightKg > 0 ? m.cost / m.weightKg : null,
        avgTransitDays: m.transitCount > 0 ? m.transitSum / m.transitCount : null,
      }
    }

    const lastFull = lastFullMonth ? (monthly[lastFullMonth]?.cost || 0) : 0
    const prevFull = prevFullMonth ? (monthly[prevFullMonth]?.cost || 0) : 0
    const mtdCost = isPartialMtd && latestMonth ? (monthly[latestMonth]?.cost || 0) : 0
    const momCostPct = prevFull > 0 ? ((lastFull - prevFull) / prevFull) * 100 : null

    const recentCosts = completedMonths.slice(-3).map(ym => monthly[ym]?.cost || 0)
    const weights = [0.15, 0.30, 0.55].slice(-recentCosts.length)
    const wSum = weights.reduce((a, b) => a + b, 0) || 1
    const weightedAvgCost = recentCosts.reduce((sum, c, idx) => sum + c * weights[idx], 0) / wSum

    // Damped MoM momentum anchored to last completed month (clamped [-25%, +25%] so single peaks stay realistic)
    const dampedGrowth = prevFull > 0 ? clamp(((lastFull - prevFull) / prevFull) * 0.5, -0.25, 0.25) : 0
    const predictedUpcomingCost = lastFull > 0
      ? Math.round(lastFull * (1 + dampedGrowth))
      : Math.round(entry.pendingEstCost)

    const savingsRatio = totalCost > 0 ? clamp(totalSavings / totalCost, 0, 0.35) : 0
    const optimizedPredictedCost = Math.round(predictedUpcomingCost * (1 - savingsRatio))

    return {
      [labelKey]: entry[labelKey],
      monthly,
      totalCost,
      totalWeight,
      totalShipments,
      avgRate: totalWeight > 0 ? totalCost / totalWeight : null,
      avgTransitDays: transitCount > 0 ? transitSum / transitCount : null,
      lastFullCost: lastFull,
      prevFullCost: prevFull,
      mtdCost,
      weightedAvgCost,
      momCostPct,
      dampedGrowthPct: dampedGrowth * 100,
      predictedUpcomingCost,
      optimizedPredictedCost,
      pendingPos: entry.pendingPos,
      pendingWeightKg: entry.pendingWeightKg,
      pendingEstCost: entry.pendingEstCost,
    }
  }).sort((a, b) => (b.predictedUpcomingCost - a.predictedUpcomingCost) || (b.totalCost - a.totalCost))
}

/**
 * Computes chronological Month-on-Month (MoM) freight metrics by platform and transporter,
 * detects partial MTD months so incomplete months do not skew historical growth,
 * and predicts upcoming month logistics spend anchored on previous completed month costs.
 */
export function computeMonthlyTrendsAndForecast({
  shipments = [],
  pendingPos = [],
  salesByMonthPlat = new Map(),
  adsByMonthPlat = new Map(),
} = {}) {
  const monthBuckets = new Map()
  const platformKeys = new Set()
  const carrierKeys = new Set()

  for (const s of shipments) {
    if (!s.month || !/^\d{4}-\d{2}$/.test(s.month)) continue
    if (!monthBuckets.has(s.month)) {
      monthBuckets.set(s.month, {
        month: s.month,
        shipments: 0,
        weightKg: 0,
        boxes: 0,
        cost: 0,
        potentialSavings: 0,
        transitSum: 0,
        transitCount: 0,
        byPlatform: new Map(),
        byCarrier: new Map(),
      })
    }
    const mb = monthBuckets.get(s.month)
    const plat = s.platform || 'Unknown'
    const carrier = s.courier || 'Unknown'
    platformKeys.add(plat)
    carrierKeys.add(carrier)

    mb.shipments++
    mb.weightKg += s.weightKg || 0
    mb.boxes += s.boxes || 0
    mb.cost += s.logisticsAmount || 0
    mb.potentialSavings += s.potentialSavingsRs || 0
    if (s.transitDays != null) {
      mb.transitSum += s.transitDays
      mb.transitCount++
    }
    mb.byPlatform.set(plat, (mb.byPlatform.get(plat) || 0) + (s.logisticsAmount || 0))
    mb.byCarrier.set(carrier, (mb.byCarrier.get(carrier) || 0) + (s.logisticsAmount || 0))
  }

  for (const po of pendingPos) {
    if (po.platform) platformKeys.add(po.platform)
    if (po.recommendedCarrier && po.recommendedCarrier !== '—') carrierKeys.add(po.recommendedCarrier)
  }

  const months = [...monthBuckets.keys()].sort()
  if (!months.length) {
    return {
      months: [],
      completedMonths: [],
      monthlySummary: [],
      platformTrends: [],
      carrierTrends: [],
      platformKeys: [],
      carrierKeys: [],
      forecast: {
        baselineMonth: null,
        priorMonth: null,
        targetMonth: null,
        isCurrentMonthPartialMtd: false,
        lastFullMonthCost: 0,
        priorFullMonthCost: 0,
        momChangePct: null,
        weightedTrendGrowthPct: 0,
        mtdActualCost: 0,
        mtdShipments: 0,
        pendingPipelineCost: pendingPos.reduce((a, p) => a + (p.estFreightCost ?? 0), 0),
        pendingPoCount: pendingPos.length,
        pendingPoWeightKg: pendingPos.reduce((a, p) => a + (p.tonnageKg || 0), 0),
        predictedUpcomingCost: 0,
        optimizedPredictedCost: 0,
        rateModelCost: 0,
      },
    }
  }

  // Detect whether the latest month is a partial MTD month (under 25% of prior month volume when prior month has >= 10 POs)
  const latestMonth = months[months.length - 1]
  const prevToLatestMonth = months.length >= 2 ? months[months.length - 2] : null
  const latestCount = monthBuckets.get(latestMonth)?.shipments || 0
  const prevToLatestCount = prevToLatestMonth ? (monthBuckets.get(prevToLatestMonth)?.shipments || 0) : 0
  const isPartialMtd = Boolean(prevToLatestMonth && prevToLatestCount >= 10 && latestCount < prevToLatestCount * 0.25)
  const completedMonths = isPartialMtd ? months.slice(0, -1) : months

  const salesByMonthTotal = new Map()
  for (const [mKey, val] of salesByMonthPlat.entries()) {
    const [m] = mKey.split('|')
    salesByMonthTotal.set(m, (salesByMonthTotal.get(m) || 0) + (val.netRevenue || 0))
  }
  const adsByMonthTotal = new Map()
  for (const [mKey, val] of adsByMonthPlat.entries()) {
    const [m] = mKey.split('|')
    adsByMonthTotal.set(m, (adsByMonthTotal.get(m) || 0) + (val || 0))
  }

  const monthlySummary = months.map((ym, idx) => {
    const mb = monthBuckets.get(ym)
    const prevMb = idx > 0 ? monthBuckets.get(months[idx - 1]) : null
    const avgRate = mb.weightKg > 0 ? mb.cost / mb.weightKg : 0
    const prevAvgRate = prevMb && prevMb.weightKg > 0 ? prevMb.cost / prevMb.weightKg : null
    const netSales = salesByMonthTotal.get(ym) || 0
    const adsSpend = adsByMonthTotal.get(ym) || 0
    const partialFlag = isPartialMtd && ym === latestMonth
    const prevValid = prevMb && !partialFlag
    return {
      month: ym,
      shipments: mb.shipments,
      weightKg: mb.weightKg,
      boxes: mb.boxes,
      cost: mb.cost,
      potentialSavings: mb.potentialSavings,
      avgRate,
      avgTransitDays: mb.transitCount > 0 ? mb.transitSum / mb.transitCount : null,
      momCostPct: (prevValid && prevMb.cost > 0) ? ((mb.cost - prevMb.cost) / prevMb.cost) * 100 : null,
      momRatePct: (prevValid && prevAvgRate > 0) ? ((avgRate - prevAvgRate) / prevAvgRate) * 100 : null,
      netSales,
      adsSpend,
      freightPctOfNet: netSales > 0 ? (mb.cost / netSales) * 100 : null,
      isPartialMtd: partialFlag,
      platformBreakdown: Object.fromEntries(mb.byPlatform.entries()),
      carrierBreakdown: Object.fromEntries(mb.byCarrier.entries()),
    }
  })

  const platformTrends = buildDimensionMomForecast({
    shipments,
    pendingPos,
    months,
    completedMonths,
    latestMonth,
    isPartialMtd,
    getShipKey: s => s.platform,
    getPendingKey: p => p.platform,
    labelKey: 'platform',
  })

  const carrierTrends = buildDimensionMomForecast({
    shipments,
    pendingPos,
    months,
    completedMonths,
    latestMonth,
    isPartialMtd,
    getShipKey: s => s.courier,
    getPendingKey: p => (p.recommendedCarrier && p.recommendedCarrier !== '—') ? p.recommendedCarrier : 'Rivigo Courier',
    labelKey: 'carrier',
  })

  const baselineMonth = completedMonths[completedMonths.length - 1] || latestMonth
  const priorMonth = completedMonths.length >= 2 ? completedMonths[completedMonths.length - 2] : null
  const baselineRow = monthlySummary.find(m => m.month === baselineMonth)
  const priorRow = priorMonth ? monthlySummary.find(m => m.month === priorMonth) : null
  const mtdRow = isPartialMtd ? monthlySummary.find(m => m.month === latestMonth) : null

  const lastFullMonthCost = baselineRow?.cost || 0
  const priorFullMonthCost = priorRow?.cost || 0
  const momChangePct = priorFullMonthCost > 0 ? ((lastFullMonthCost - priorFullMonthCost) / priorFullMonthCost) * 100 : null

  // Reconcile headline forecast directly to sum of platform forecasts so tables and KPI cards match to the rupee
  const predictedUpcomingCost = platformTrends.reduce((sum, p) => sum + p.predictedUpcomingCost, 0)
  const optimizedPredictedCost = platformTrends.reduce((sum, p) => sum + p.optimizedPredictedCost, 0)
  const weightedTrendGrowthPct = lastFullMonthCost > 0
    ? ((predictedUpcomingCost - lastFullMonthCost) / lastFullMonthCost) * 100
    : 0

  const pendingPipelineCost = pendingPos.reduce((a, p) => a + (p.estFreightCost ?? 0), 0)
  const pendingPoWeightKg = pendingPos.reduce((a, p) => a + (p.tonnageKg || 0), 0)

  // Volume × Rate cross-check estimate using prior completed months' weighted weight growth × last completed ₹/KG
  const prevWeight = priorRow?.weightKg || 0
  const lastWeight = baselineRow?.weightKg || 0
  const dampedWeightGrowth = prevWeight > 0 ? clamp(((lastWeight - prevWeight) / prevWeight) * 0.5, -0.25, 0.25) : 0
  const rateModelCost = Math.round((lastWeight * (1 + dampedWeightGrowth)) * (baselineRow?.avgRate || 0))

  return {
    months,
    completedMonths,
    monthlySummary,
    platformTrends,
    carrierTrends,
    platformKeys: [...platformKeys].sort(),
    carrierKeys: [...carrierKeys].sort(),
    forecast: {
      baselineMonth,
      priorMonth,
      targetMonth: isPartialMtd ? latestMonth : nextMonthIso(baselineMonth),
      isCurrentMonthPartialMtd: isPartialMtd,
      lastFullMonthCost,
      priorFullMonthCost,
      momChangePct,
      weightedTrendGrowthPct,
      mtdActualCost: mtdRow?.cost || 0,
      mtdShipments: mtdRow?.shipments || 0,
      pendingPipelineCost,
      pendingPoCount: pendingPos.length,
      pendingPoWeightKg,
      predictedUpcomingCost,
      optimizedPredictedCost,
      rateModelCost,
    },
  }
}
