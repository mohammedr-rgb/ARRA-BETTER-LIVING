import { num } from './utils.js'
import { buildCanonicalProductSignature } from './v2/masterPoAnalytics.js'
import { normalizeCityName } from './v2/salesAnalytics.js'
import { normalizeAlias } from './v2/salesPrimitives.js'

export function buildLiveStockCoverLookup({
  inventoryRows = [],
  salesRows = [],
  aliases = {},
} = {}) {
  const safeAliases = Object.fromEntries(
    Object.entries(aliases || {}).filter(([k]) => !/amazon\s*seller/i.test(k)),
  )
  const sigByPlatCode = new Map()
  let maxDate = ''
  for (const s of salesRows || []) {
    if (s.date && s.date > maxDate) maxDate = s.date
    const sig = buildCanonicalProductSignature(s.productName, s.variant).signature
    if (s.itemCode) {
      const plat = normalizeAlias(s.platform || '', safeAliases)
      sigByPlatCode.set(`${plat}|${s.itemCode}`, sig)
    }
  }

  const cutoff = maxDate
    ? new Date(Date.parse(`${maxDate}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10)
    : ''

  const salesByPlatSig = new Map()
  const salesByCitySig = new Map()
  const distinctDates = new Set()

  for (const s of salesRows || []) {
    if (cutoff && (!s.date || s.date < cutoff)) continue
    if (s.date) distinctDates.add(s.date)
    const plat = normalizeAlias(s.platform || '', safeAliases)
    const sig = buildCanonicalProductSignature(s.productName, s.variant).signature
    const units = s.units || 0
    const pKey = `${plat}|${sig}`
    salesByPlatSig.set(pKey, (salesByPlatSig.get(pKey) || 0) + units)

    const city = normalizeCityName(s.city || '', s.cluster || '')
    if (city && city !== 'Unspecified') {
      const cKey = `${plat}|${city}|${sig}`
      salesByCitySig.set(cKey, (salesByCitySig.get(cKey) || 0) + units)
    }
  }

  const spanDays = Math.max(1, Math.min(30, distinctDates.size || 30))

  const invByPlatSig = new Map()
  const invByCitySig = new Map()

  const touchInv = (map, key, row) => {
    const agg = map.get(key) || { stockQty: 0, dohSum: 0, dohCount: 0, nodes: 0, oosNodes: 0 }
    agg.stockQty += row.stockQty ?? 0
    agg.nodes += 1
    if (row.stockQty != null && row.stockQty <= 0) agg.oosNodes += 1
    if (row.daysOnHand != null && Number.isFinite(row.daysOnHand)) {
      agg.dohSum += row.daysOnHand
      agg.dohCount += 1
    }
    map.set(key, agg)
  }

  for (const inv of inventoryRows || []) {
    const plat = normalizeAlias(inv.platform || '', safeAliases)
    const sig = (inv.itemCode && sigByPlatCode.get(`${plat}|${inv.itemCode}`))
      || buildCanonicalProductSignature(inv.productName).signature
    touchInv(invByPlatSig, `${plat}|${sig}`, inv)

    const city = normalizeCityName(inv.city || '', inv.cluster || '')
    if (city && city !== 'Unspecified') {
      touchInv(invByCitySig, `${plat}|${city}|${sig}`, inv)
    }
  }

  return {
    invByPlatSig,
    invByCitySig,
    salesByPlatSig,
    salesByCitySig,
    spanDays,
  }
}

export function getRowLiveStockCover(row, lookup, aliases = {}) {
  if (!row || !lookup) return { stockQty: null, doi: null, drr: 0, scope: null, oosNodes: 0, nodes: 0 }
  const safeAliases = Object.fromEntries(
    Object.entries(aliases || {}).filter(([k]) => !/amazon\s*seller/i.test(k)),
  )
  const plat = normalizeAlias(row['Platform'] || '', safeAliases)
  const sig = buildCanonicalProductSignature(row['Product'] || '').signature
  const city = normalizeCityName(row['City'] ?? row['City '] ?? row['CITY'] ?? '', row['FacilityName'] || '')

  const cityInv = (city && city !== 'Unspecified') ? lookup.invByCitySig.get(`${plat}|${city}|${sig}`) : null
  const platInv = lookup.invByPlatSig.get(`${plat}|${sig}`)
  const inv = cityInv || platInv
  if (!inv) return { stockQty: null, doi: null, drr: 0, scope: null, oosNodes: 0, nodes: 0 }

  const scope = cityInv ? 'city' : 'platform'
  const salesUnits = cityInv
    ? (lookup.salesByCitySig.get(`${plat}|${city}|${sig}`) || 0)
    : (lookup.salesByPlatSig.get(`${plat}|${sig}`) || 0)
  const drr = salesUnits / lookup.spanDays

  let doi = null
  if (drr > 0) {
    doi = inv.stockQty / drr
  } else if (inv.dohCount > 0) {
    doi = inv.dohSum / inv.dohCount
  } else if (inv.stockQty === 0) {
    doi = 0
  }

  return {
    stockQty: inv.stockQty,
    doi,
    drr,
    scope,
    oosNodes: inv.oosNodes,
    nodes: inv.nodes,
  }
}

export function summarizePOStockCover(lineItems = [], lookup, aliases = {}) {
  let checked = 0
  let short = 0
  let lowDoiCount = 0
  let minDoi = null
  let totalStockQty = 0
  let totalDrr = 0
  let primaryScope = null

  for (const line of lineItems) {
    const res = getRowLiveStockCover(line, lookup, aliases)
    if (res.stockQty == null) continue
    checked++
    totalStockQty += res.stockQty
    totalDrr += res.drr
    if (!primaryScope) primaryScope = res.scope
    if (res.stockQty < num(line['PO Qty'])) short++
    if (res.doi != null) {
      if (minDoi == null || res.doi < minDoi) minDoi = res.doi
      if (res.doi < 7) lowDoiCount++
    }
  }

  const avgDoi = totalDrr > 0 ? totalStockQty / totalDrr : minDoi

  return {
    checked,
    short,
    lowDoiCount,
    minDoi,
    avgDoi,
    totalStockQty,
    totalDrr,
    scope: primaryScope,
  }
}
