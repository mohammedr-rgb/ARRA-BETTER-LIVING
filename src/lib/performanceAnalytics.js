import { calcFillRate, MONTH_NAMES, num, uniqueByPO } from './utils.js'
import { matchGlobalPlatform } from './rulebook.js'
import { salesDate } from './v2/salesPrimitives.js'

export const PERFORMANCE_AGING_BUCKETS = [
  { key: 'New PO', label: 'New PO' },
  { key: 'Less than 7 days PO', label: '< 7 days' },
  { key: 'Grater than 7 days', label: '> 7 days' },
  { key: 'Grater than 15 days', label: '> 15 days' },
  { key: 'More than 30 days', label: '> 30 days' },
  { key: 'More than 45days', label: '> 45 days' },
  { key: 'More than 60 days', label: '> 60 days' },
  { key: 'N/A', label: 'N/A' },
]

/**
 * Parses Master PO dates uniformly: D/M/YYYY for slash-separated strings,
 * MM-DD-YYYY for hyphenated strings, and YYYY-MM-DD for ISO strings.
 */
export function parsePoDate(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  let iso = null
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(text)) {
    iso = salesDate(text, 'year-first')
  } else if (text.includes('/')) {
    iso = salesDate(text, 'day-first-auto')
  } else {
    iso = salesDate(text, 'month-first-auto')
  }
  if (!iso) return null
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function resolvePoPeriodDate(row) {
  return (
    parsePoDate(row?.['Invoice Date (MM-DD-YYYY)']) ||
    parsePoDate(row?.['PO Released Date(MM-DD-YYYY)'] || row?.['PO Released Date (MM-DD-YYYY)']) ||
    parsePoDate(row?.['DATE(MM-DD-YYYY)'] || row?.['Date (MM-DD-YYYY)'])
  )
}

export function resolvePoFreshnessBucket(row) {
  const raw = String(row?.['PO Freshness'] ?? '').trim()
  if (raw) {
    const match = PERFORMANCE_AGING_BUCKETS.find(b => b.key.toLowerCase() === raw.toLowerCase())
    return match ? match.key : raw
  }
  const agingNum = Number(String(row?.['PO Aging'] ?? '').replace(/[^0-9.-]/g, ''))
  if (!Number.isFinite(agingNum)) return 'N/A'
  if (agingNum <= 1) return 'New PO'
  if (agingNum < 7) return 'Less than 7 days PO'
  if (agingNum <= 15) return 'Grater than 7 days'
  if (agingNum <= 30) return 'Grater than 15 days'
  if (agingNum <= 45) return 'More than 30 days'
  if (agingNum <= 60) return 'More than 45days'
  return 'More than 60 days'
}

export function getPerformanceMonthOptions(rows = []) {
  const map = new Map()
  for (const r of rows) {
    const d = resolvePoPeriodDate(r)
    if (!d) continue
    const mk = d.getFullYear() * 12 + d.getMonth()
    if (!map.has(mk)) {
      map.set(mk, { mk, label: `${MONTH_NAMES[mk % 12]} ${String(Math.floor(mk / 12)).slice(2)}` })
    }
  }
  return [...map.values()].sort((a, b) => b.mk - a.mk)
}

function leadDaysBetween(a, b) {
  const da = parsePoDate(a)
  const db = parsePoDate(b)
  if (!da || !db) return null
  return Math.round((db - da) / 86400000)
}

function effectiveDeliveredQty(row) {
  const poQty = num(row['PO Qty'] ?? row['PO QTY'])
  const delQty = num(row['Delivered QTY'] ?? row['Delivered Qty'])
  const rejQty = num(row['Rejected Qty'] ?? row['Rejected QTY'])
  return {
    poQty,
    effDel: delQty > 0 ? delQty : Math.max(0, poQty - rejQty),
  }
}

export function computeSupplyChainPerformance(periodData = [], platformFilter = 'All') {
  const filtered = platformFilter === 'All'
    ? periodData
    : periodData.filter(r => matchGlobalPlatform(r['Platform'], platformFilter))
  const poData = uniqueByPO(filtered)

  // 1. PO Booking Analysis — Freshness & Aging buckets
  const pocMap = {}
  for (const r of poData) {
    const p = r['Platform']
    if (!p) continue
    if (!pocMap[p]) pocMap[p] = { platform: p, count: 0, aging: {} }
    pocMap[p].count += 1
    const bucket = resolvePoFreshnessBucket(r)
    pocMap[p].aging[bucket] = (pocMap[p].aging[bucket] || 0) + 1
  }

  // 2. Transporter Cost Analysis — deduplicate PO-level Transport Charge & PO Value, sum SKU-level Tonnage
  const poAgg = {}
  for (const r of filtered) {
    const po = r['PO Number']
    if (!po) continue
    if (!poAgg[po]) {
      poAgg[po] = { transporter: r['Transporter'], charge: 0, tonnage: 0, value: 0 }
    } else if (!poAgg[po].transporter && r['Transporter']) {
      poAgg[po].transporter = r['Transporter']
    }
    const tc = num(r['Transport Charge'])
    if (tc > poAgg[po].charge) poAgg[po].charge = tc
    poAgg[po].tonnage += num(r['Tonnage'])
    const pv = num(r['PO Value with Tax'] ?? r['PO Value With Tax'])
    if (pv > poAgg[po].value) poAgg[po].value = pv
  }

  const transportMap = {}
  for (const agg of Object.values(poAgg)) {
    const t = agg.transporter
    if (!t) continue
    if (!transportMap[t]) transportMap[t] = { transporter: t, charge: 0, tonnage: 0, value: 0, count: 0 }
    transportMap[t].charge += agg.charge
    transportMap[t].tonnage += agg.tonnage
    transportMap[t].value += agg.value
    transportMap[t].count += 1
  }

  const transportData = Object.values(transportMap)
    .map(x => ({
      ...x,
      costPerKG: x.tonnage ? x.charge / x.tonnage : 0,
      costPct: x.value ? (x.charge / x.value) * 100 : 0,
    }))
    .sort((a, b) => b.charge - a.charge)

  // 3. Lead Time Analysis (PO Released -> Appointment -> Actual Delivery)
  const allBooking = []
  const allDelivery = []
  const leadMap = {}
  for (const r of poData) {
    const released = r['PO Released Date(MM-DD-YYYY)'] || r['PO Released Date (MM-DD-YYYY)']
    const appt = r['Appointment Date(MM-DD-YYYY)'] || r['Appointment Date (MM-DD-YYYY)']
    const delivered = r['Actual Delivery Date(MM-DD-YYYY)'] || r['Actual Delivery Date (MM-DD-YYYY)']
    const t1 = leadDaysBetween(released, appt)
    const t2 = leadDaysBetween(appt, delivered)
    if (t1 === null && t2 === null) continue
    if (t1 !== null && t1 >= 0) allBooking.push(t1)
    if (t2 !== null && t2 >= 0) allDelivery.push(t2)
    const p = r['Platform']
    if (!p) continue
    if (!leadMap[p]) leadMap[p] = { platform: p, bookingDays: [], deliveryDays: [], totalDays: [] }
    if (t1 !== null && t1 >= 0) leadMap[p].bookingDays.push(t1)
    if (t2 !== null && t2 >= 0) leadMap[p].deliveryDays.push(t2)
    if (t1 !== null && t2 !== null && t1 >= 0 && t2 >= 0) leadMap[p].totalDays.push(t1 + t2)
  }

  const leadData = Object.values(leadMap)
    .map(x => ({
      platform: x.platform,
      avgBooking: x.bookingDays.length ? Math.round(x.bookingDays.reduce((s, v) => s + v, 0) / x.bookingDays.length) : '—',
      avgDelivery: x.deliveryDays.length ? Math.round(x.deliveryDays.reduce((s, v) => s + v, 0) / x.deliveryDays.length) : '—',
      avgTotal: x.totalDays.length ? Math.round(x.totalDays.reduce((s, v) => s + v, 0) / x.totalDays.length) : '—',
      samples: x.totalDays.length,
    }))
    .sort((a, b) => (b.avgTotal === '—' ? 0 : b.avgTotal) - (a.avgTotal === '—' ? 0 : a.avgTotal))

  const overallBooking = allBooking.length ? Math.round(allBooking.reduce((s, v) => s + v, 0) / allBooking.length) : null
  const overallDelivery = allDelivery.length ? Math.round(allDelivery.reduce((s, v) => s + v, 0) / allDelivery.length) : null

  // 4 & 5. Delivered Fill Rate Analysis by Product & City (matches calcFillRate: Delivered rows only)
  const fillMap = {}
  const cityAvail = {}
  const cityPoSet = {}

  for (const r of filtered) {
    const isDelivered = String(r['Status'] ?? '').trim().toLowerCase() === 'delivered'
    const product = r['Product']
    const city = r['City']

    if (city) {
      if (!cityAvail[city]) {
        cityAvail[city] = { city, totalPOQty: 0, totalDelQty: 0 }
        cityPoSet[city] = new Set()
      }
      if (isDelivered) {
        const { poQty, effDel } = effectiveDeliveredQty(r)
        cityAvail[city].totalPOQty += poQty
        cityAvail[city].totalDelQty += effDel
        if (r['PO Number']) cityPoSet[city].add(r['PO Number'])
      }
    }

    if (!isDelivered || !product) continue
    if (!fillMap[product]) fillMap[product] = { product, poQty: 0, delQty: 0, tonnage: 0 }
    const { poQty, effDel } = effectiveDeliveredQty(r)
    fillMap[product].poQty += poQty
    fillMap[product].delQty += effDel
    fillMap[product].tonnage += num(r['Dispatch Tonnage']) || num(r['Tonnage'])
  }

  const fillData = Object.values(fillMap)
    .map(x => {
      const avgFinal = x.poQty ? Math.round((x.delQty / x.poQty) * 100) : 0
      return {
        product: x.product,
        avgFinal,
        gap: x.poQty ? Math.max(0, 100 - avgFinal) : 0,
        samples: x.poQty,
        tonnage: x.tonnage,
      }
    })
    .sort((a, b) => a.avgFinal - b.avgFinal)

  const cityFillData = Object.values(cityAvail)
    .map(x => ({
      city: x.city,
      avgFinal: x.totalPOQty ? Math.round((x.totalDelQty / x.totalPOQty) * 100) : null,
      samples: cityPoSet[x.city].size,
    }))
    .sort((a, b) => a.city.localeCompare(b.city))

  // 6. RTO Root Cause Analysis
  const rtoReasons = {}
  const seenRtoPO = new Set()
  for (const r of filtered) {
    if (String(r['Status'] ?? '').trim().toLowerCase() !== 'rto') continue
    const po = r['PO Number']
    const reason = String(r['RTO Reason'] ?? '').trim() || 'Unspecified Reason'
    if (!rtoReasons[reason]) rtoReasons[reason] = { reason, count: 0, tonnage: 0, value: 0 }
    rtoReasons[reason].tonnage += num(r['RTO Tonnage (MT)'])
    if (!po || !seenRtoPO.has(`${reason}||${po}`)) {
      if (po) seenRtoPO.add(`${reason}||${po}`)
      rtoReasons[reason].count += 1
      rtoReasons[reason].value += num(r['RTO Value At Risk'] ?? r['RTO Value at Risk'])
    }
  }
  const rtoData = Object.values(rtoReasons).sort((a, b) => b.count - a.count)

  const overallFillRate = filtered.some(r => String(r['Status'] ?? '').trim().toLowerCase() === 'delivered')
    ? calcFillRate(filtered)
    : null
  const totalCharge = transportData.reduce((s, x) => s + x.charge, 0)
  const totalTonnage = transportData.reduce((s, x) => s + x.tonnage, 0)
  const overallCostPerKG = totalTonnage ? totalCharge / totalTonnage : null

  return {
    pocMap,
    transportData,
    leadData,
    fillData,
    rtoData,
    cityFillData,
    overallBooking,
    overallDelivery,
    overallFillRate,
    overallCostPerKG,
  }
}

export function computeWoWCityComparison(data = [], { dateFrom = '', dateTo = '', platformFilter = 'All' } = {}) {
  const toRaw = parsePoDate(dateTo)
  if (!toRaw) return []
  const to = new Date(toRaw.getFullYear(), toRaw.getMonth(), toRaw.getDate(), 23, 59, 59, 999)
  const from = dateFrom ? parsePoDate(dateFrom) : null
  const currStart = from || new Date(toRaw.getFullYear(), toRaw.getMonth(), toRaw.getDate() - 6)
  const spanDays = Math.max(1, Math.round((new Date(toRaw.getFullYear(), toRaw.getMonth(), toRaw.getDate()) - currStart) / 86400000) + 1)
  const prevStart = new Date(currStart.getFullYear(), currStart.getMonth(), currStart.getDate() - spanDays)

  const map = {}
  const currValueMap = {}
  const prevValueMap = {}

  for (const r of data) {
    const d = parsePoDate(r['DATE(MM-DD-YYYY)'] || r['Date (MM-DD-YYYY)'])
    if (!d || d < prevStart || d > to) continue
    if (platformFilter !== 'All' && !matchGlobalPlatform(r['Platform'], platformFilter)) continue
    const c = r['City']
    if (!c) continue
    const po = r['PO Number']
    if (!map[c]) {
      map[c] = { city: c, currOrders: new Set(), currValue: 0, currTonnage: 0, prevOrders: new Set(), prevValue: 0, prevTonnage: 0 }
      currValueMap[c] = {}
      prevValueMap[c] = {}
    }
    const pv = num(r['PO Value with Tax'] ?? r['PO Value With Tax'])
    if (d >= currStart) {
      if (po) map[c].currOrders.add(po)
      if (po && pv > (currValueMap[c][po] || 0)) currValueMap[c][po] = pv
      map[c].currTonnage += num(r['Tonnage'])
    } else {
      if (po) map[c].prevOrders.add(po)
      if (po && pv > (prevValueMap[c][po] || 0)) prevValueMap[c][po] = pv
      map[c].prevTonnage += num(r['Tonnage'])
    }
  }

  for (const x of Object.values(map)) {
    x.currOrders = x.currOrders.size
    x.prevOrders = x.prevOrders.size
    x.currValue = Object.values(currValueMap[x.city] || {}).reduce((s, v) => s + v, 0)
    x.prevValue = Object.values(prevValueMap[x.city] || {}).reduce((s, v) => s + v, 0)
  }

  return Object.values(map).sort((a, b) => b.currOrders - a.currOrders)
}
