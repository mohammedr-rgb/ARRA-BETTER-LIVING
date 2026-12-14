import { num, parseCSVRaw, csvEscape } from './utils.js'
import { buildLogisticsAnalytics } from './logisticsService.js'
import { buildLiveStockCoverLookup, getRowLiveStockCover } from './liveStockCover.js'
import { boxTypeForLocation } from './v2/demandPlanning.js'
import { buildCanonicalProductSignature } from './v2/masterPoAnalytics.js'
import { normalizeAlias } from './v2/salesPrimitives.js'

export const PRICING_SPREADSHEET_ID = '14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI'
export const PRICING_DETAILS_GID = '1200702496'
export const PRICING_DETAILS_TAB = 'Pricing Details '

export const ADS_COST_PER_UNIT = 10
export const OFFICE_EXPENSE_PER_UNIT = 5
export const RETURN_LOGISTICS_PER_UNIT = 5
export const INSTAMART_MARKUP_RATE = 0.12
export const BLINKIT_MARKUP_RATE = 0.12
export const AMAZON_COMMISSION_RATE = 0.28
export const AMAZON_FIXED_FEE = 5

export function calcChannelPricingMode(displayPlatform = '') {
  const s = String(displayPlatform).toLowerCase()
  if (s.includes('amazon')) return 'amazon'
  if (s.includes('blinkit')) return 'blinkit'
  return 'instamart'
}

export function deriveSellingFromBilling(channelMode, billingAmount) {
  if (!(billingAmount > 0)) return 0
  if (channelMode === 'amazon') {
    return (billingAmount + AMAZON_FIXED_FEE) / (1 - AMAZON_COMMISSION_RATE)
  }
  return billingAmount * (1 + (channelMode === 'blinkit' ? BLINKIT_MARKUP_RATE : INSTAMART_MARKUP_RATE))
}

export function deriveBillingFromSelling(channelMode, sellingPrice) {
  if (!(sellingPrice > 0)) return 0
  if (channelMode === 'amazon') {
    return sellingPrice * (1 - AMAZON_COMMISSION_RATE) - AMAZON_FIXED_FEE
  }
  return sellingPrice / (1 + (channelMode === 'blinkit' ? BLINKIT_MARKUP_RATE : INSTAMART_MARKUP_RATE))
}

const PACK_KG_BY_ML = {
  5000: 4.55,
  2000: 1.82,
  1000: 0.91,
  500: 0.455,
  250: 0.2275,
  200: 0.182,
}

function cleanNum(raw) {
  const s = String(raw ?? '').trim()
  if (!s || s === '-' || s === '--' || /^n\/?a$/i.test(s)) return null
  const stripped = s.replace(/[^\d.-]/g, '')
  if (!stripped || stripped === '-' || stripped === '.') return null
  const val = Number(stripped)
  return Number.isFinite(val) ? val : null
}

function mapPricingPlatform(rawPlatform) {
  const s = String(rawPlatform ?? '').trim().toLowerCase()
  if (s.includes('swiggy') && s.includes('outside')) {
    return { salesPlatform: 'Swiggy Instamart', regionScope: 'outside_tn', displayPlatform: 'Swiggy OutSide TN' }
  }
  if (s.includes('swiggy')) {
    return { salesPlatform: 'Swiggy Instamart', regionScope: 'tn', displayPlatform: 'Swiggy Tamil Nadu' }
  }
  if (s.includes('amazon') && s.includes('seller')) {
    return { salesPlatform: 'Amazon Seller', regionScope: 'all', displayPlatform: 'Amazon Seller' }
  }
  if (s.includes('amazon')) {
    return { salesPlatform: 'Amazon Vendor', regionScope: 'all', displayPlatform: 'Amazon Vendor' }
  }
  if (s.includes('blinkit')) {
    return { salesPlatform: 'Blinkit', regionScope: 'all', displayPlatform: 'Blinkit' }
  }
  return {
    salesPlatform: String(rawPlatform ?? '').trim() || 'Unknown',
    regionScope: 'all',
    displayPlatform: String(rawPlatform ?? '').trim() || 'Unknown',
  }
}

function isRowInRegion(regionScope, city, state, cluster) {
  if (regionScope === 'all') return true
  const isTn = boxTypeForLocation({ city, state, facilityName: cluster }) === 'Normal Box'
    && (
      String(state || '').toLowerCase().includes('tamil')
      || /chennai|coimbatore|salem|trichy|tiruchirappalli|madurai|tiruppur|tirupur|erode|vellore|thanjavur|tirunelveli|tuticorin|thoothukudi|hosur|pollachi|kanchipuram|nagercoil|ambattur/i.test(`${city} ${cluster}`)
    )
  return regionScope === 'tn' ? isTn : !isTn
}

function shiftIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

function psychologicalMrp(targetPrice) {
  if (!(targetPrice > 0)) return null
  const rounded = Math.ceil(targetPrice / 10) * 10
  return rounded >= 100 ? rounded - 1 : rounded
}

/**
 * Parses raw 2-row-header CSV grid from "Pricing Details " (gid=1200702496).
 * Preserves messy sheet cells like "62]'" (Production Cost) and "103135 55" (Blinkit codes).
 */
export function parsePricingDetailsRows(csvGrid = []) {
  if (!Array.isArray(csvGrid) || csvGrid.length < 3) return []
  const row0 = csvGrid[0] || []
  const row1 = csvGrid[1] || []

  // Competitor brands start at column index 8 (row0[8] === 'Competitor') and live in row1
  const compStartIdx = Math.max(8, row0.findIndex(c => /competitor/i.test(String(c ?? ''))))
  const compBrands = []
  for (let i = compStartIdx; i < Math.max(row0.length, row1.length); i++) {
    const brand = String(row1[i] ?? row0[i] ?? '').trim()
    if (brand) compBrands.push({ idx: i, brand })
  }

  const items = []
  for (let r = 2; r < csvGrid.length; r++) {
    const row = csvGrid[r] || []
    const productName = String(row[2] ?? '').trim()
    const rawPlatform = String(row[3] ?? '').trim()
    if (!productName && !rawPlatform) continue
    if (/^total/i.test(productName) || /^product$/i.test(productName)) continue

    const skuCode = String(row[1] ?? '').replace(/\s+/g, '').trim()
    const productionCost = cleanNum(row[4])
    const invoiceCost = cleanNum(row[5])
    const mrp = cleanNum(row[6])
    const sellingPrice = cleanNum(row[7])

    const competitors = []
    for (const { idx, brand } of compBrands) {
      const price = cleanNum(row[idx])
      if (price != null && price > 0) competitors.push({ brand, price })
    }
    competitors.sort((a, b) => a.price - b.price)

    const prices = competitors.map(c => c.price)
    const compMin = prices.length ? competitors[0] : null
    const compMax = prices.length ? competitors[competitors.length - 1] : null
    const compAvg = prices.length ? prices.reduce((s, v) => s + v, 0) / prices.length : null
    const compMedian = prices.length
      ? (prices.length % 2 === 1
        ? prices[(prices.length - 1) / 2]
        : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2)
      : null

    const mapped = mapPricingPlatform(rawPlatform)
    const sigInfo = buildCanonicalProductSignature(productName)

    items.push({
      sno: String(row[0] ?? '').trim(),
      skuCode,
      productName,
      rawPlatform,
      salesPlatform: mapped.salesPlatform,
      regionScope: mapped.regionScope,
      displayPlatform: mapped.displayPlatform,
      signature: sigInfo.signature,
      volumeMl: sigInfo.volumeMl || 1000,
      productionCost,
      invoiceCost,
      mrp,
      sellingPrice,
      competitors,
      compCount: competitors.length,
      compLowestBrand: compMin?.brand ?? null,
      compLowestPrice: compMin?.price ?? null,
      compHighestBrand: compMax?.brand ?? null,
      compHighestPrice: compMax?.price ?? null,
      compAvgPrice: compAvg,
      compMedianPrice: compMedian,
    })
  }
  return items
}

export async function fetchPricingDetailsSheetData() {
  const urls = [
    `https://docs.google.com/spreadsheets/d/${PRICING_SPREADSHEET_ID}/export?format=csv&gid=${PRICING_DETAILS_GID}&t=${Date.now()}`,
    `https://docs.google.com/spreadsheets/d/${PRICING_SPREADSHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(PRICING_DETAILS_TAB)}&t=${Date.now()}`,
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
        throw new Error('Returned HTML instead of CSV')
      }
      const grid = parseCSVRaw(text)
      const rows = parsePricingDetailsRows(grid)
      if (!rows.length) throw new Error('Parsed 0 pricing rows')
      return {
        success: true,
        rows,
        source: `${PRICING_DETAILS_TAB.trim()} (gid ${PRICING_DETAILS_GID})`,
        timestamp: new Date().toISOString(),
      }
    } catch (err) {
      lastError = err
    }
  }
  return {
    success: false,
    rows: [],
    source: `${PRICING_DETAILS_TAB.trim()} (gid ${PRICING_DETAILS_GID})`,
    timestamp: new Date().toISOString(),
    error: lastError?.message || 'Failed to load Pricing Details sheet',
  }
}

export function buildPricingAnalytics({
  pricingRows = [],
  salesRows = [],
  adsRows = [],
  inventoryRows = [],
  masterPoRows = [],
  aliases = {},
  targetMarginPct = 10,
  compCapMode = 'lowest',
} = {}) {
  // Never alias Amazon Seller -> Amazon Vendor so Vendor-Inv & Vendor sales never leak into Amazon Seller rows
  const invAliases = Object.fromEntries(
    Object.entries(aliases || {}).filter(([k]) => !/amazon\s*seller/i.test(k)),
  )
  // 1. Last 3 months Sales window (90 days split into three 30d buckets w1/w2/w3)
  const maxSalesDate = (salesRows || []).reduce((m, r) => (!m || (r.date && r.date > m) ? r.date : m), '')
  const w3End = maxSalesDate || new Date().toISOString().slice(0, 10)
  const w3Start = shiftIso(w3End, -29)
  const w2End = shiftIso(w3Start, -1)
  const w2Start = shiftIso(w2End, -29)
  const w1End = shiftIso(w2Start, -1)
  const w1Start = shiftIso(w1End, -29)
  const windowMonthSet = new Set([w1Start.slice(0, 7), w2Start.slice(0, 7), w3Start.slice(0, 7), w3End.slice(0, 7)])

  const sigByPlatCode = new Map()
  const salesBuckets = new Map() // key: `${plat}|${region}|${sig}`
  const channelTotals = new Map() // key: salesPlatform -> 90d units & net

  const touchSales = (key, row, bucketWeight = 1) => {
    void bucketWeight
    const agg = salesBuckets.get(key) || {
      w1Units: 0, w2Units: 0, w3Units: 0,
      units90d: 0, gross90d: 0, net90d: 0, offer90d: 0, orders90d: 0,
    }
    const u = row.units ?? 0
    const g = row.grossValue ?? row.netSales ?? 0
    const n = row.netSales ?? 0
    const off = row.offerValue ?? 0
    const ord = row.orders ?? 0

    agg.units90d += u
    agg.gross90d += g
    agg.net90d += n
    agg.offer90d += off
    agg.orders90d += ord
    if (row.date >= w3Start) agg.w3Units += u
    else if (row.date >= w2Start) agg.w2Units += u
    else if (row.date >= w1Start) agg.w1Units += u
    salesBuckets.set(key, agg)
  }

  for (const s of salesRows || []) {
    const plat = normalizeAlias(s.platform || '', aliases)
    const sig = buildCanonicalProductSignature(s.productName, s.variant).signature
    if (s.itemCode) sigByPlatCode.set(`${plat}|${String(s.itemCode).replace(/\s+/g, '')}`, sig)
    if (!s.date || s.date < w1Start || s.date > w3End) continue

    const isTn = isRowInRegion('tn', s.city, s.state, s.cluster)
    const reg = plat === 'Swiggy Instamart' ? (isTn ? 'tn' : 'outside_tn') : 'all'
    touchSales(`${plat}|all|${sig}`, s)
    if (reg !== 'all') touchSales(`${plat}|${reg}|${sig}`, s)

    const ct = channelTotals.get(plat) || { units90d: 0, net90d: 0, gross90d: 0 }
    ct.units90d += s.units ?? 0
    ct.net90d += s.netSales ?? 0
    ct.gross90d += s.grossValue ?? s.netSales ?? 0
    channelTotals.set(plat, ct)
  }

  // 2. Last 3 Months Ads Spend by Channel (+ Blinkit Seller vs Vendor split for N.t.h products)
  const ads3mByChannel = new Map()
  let total3mAdsSpend = 0
  for (const ad of adsRows || []) {
    const month = ad.month || (ad.date ? ad.date.slice(0, 7) : '')
    if (month && windowMonthSet.size > 0 && !windowMonthSet.has(month)) continue
    const spend = ad.spend || 0
    total3mAdsSpend += spend
    const ch = ad.salesChannel || normalizeAlias(ad.platform || '', aliases)
    ads3mByChannel.set(ch, (ads3mByChannel.get(ch) || 0) + spend)
    const p = normalizeAlias(ad.platform || '', aliases)
    if (p && p !== ch) ads3mByChannel.set(p, (ads3mByChannel.get(p) || 0) + spend)
  }

  // 3. Inventory Hold (using shared liveStockCover + regional Swiggy split; Amazon Seller strictly isolated from Amazon Vendor-Inv)
  const liveCoverLookup = buildLiveStockCoverLookup({ inventoryRows, salesRows, aliases: invAliases })
  const regionalInvMap = new Map() // `${plat}|${region}|${sig}`
  for (const inv of inventoryRows || []) {
    const plat = normalizeAlias(inv.platform || '', invAliases)
    const code = String(inv.itemCode || '').replace(/\s+/g, '')
    const sig = (code && sigByPlatCode.get(`${plat}|${code}`)) || buildCanonicalProductSignature(inv.productName).signature
    const reg = plat === 'Swiggy Instamart'
      ? (isRowInRegion('tn', inv.city, '', inv.cluster) ? 'tn' : 'outside_tn')
      : 'all'
    for (const rKey of reg === 'all' ? ['all'] : ['all', reg]) {
      const k = `${plat}|${rKey}|${sig}`
      const cur = regionalInvMap.get(k) || { stockQty: 0, openPoQty: 0, oosNodes: 0, nodes: 0 }
      cur.stockQty += inv.stockQty ?? 0
      cur.openPoQty += inv.openPoQty ?? 0
      cur.nodes += 1
      if (inv.stockQty != null && inv.stockQty <= 0) cur.oosNodes += 1
      regionalInvMap.set(k, cur)
    }
  }

  // 4. Master PO Logistics Cost working per Platform + Zone (from Master PO_Data)
  const logistics = buildLogisticsAnalytics({ masterPoRows, salesRows, adsRows, aliases })
  const logRateStats = new Map() // `${plat}|${reg}` -> { cost, weightKg }
  const poKgPerUnitBySig = new Map()
  for (const r of masterPoRows || []) {
    const sig = buildCanonicalProductSignature(r['Product'] || '').signature
    const qty = num(r['PO Qty'])
    const kg = num(r['Tonnage'])
    if (sig && qty > 0 && kg > 0 && !poKgPerUnitBySig.has(sig)) {
      poKgPerUnitBySig.set(sig, kg / qty)
    }
  }
  for (const s of logistics.shipments || []) {
    if (!(s.logisticsAmount > 0 && s.weightKg > 0)) continue
    const plat = normalizeAlias(s.platform || '', aliases)
    const isTn = isRowInRegion('tn', s.location, s.poState, s.hubName)
    const reg = plat === 'Swiggy Instamart' ? (isTn ? 'tn' : 'outside_tn') : 'all'
    for (const rKey of reg === 'all' ? ['all'] : ['all', reg]) {
      const k = `${plat}|${rKey}`
      const agg = logRateStats.get(k) || { cost: 0, weightKg: 0 }
      agg.cost += s.logisticsAmount
      agg.weightKg += s.weightKg
      logRateStats.set(k, agg)
    }
  }

  // 5. Evaluate every row of Pricing Details
  const rows = (pricingRows || []).map((item, idx) => {
    const platKey = item.salesPlatform
    const resolvedSig = (item.skuCode && sigByPlatCode.get(`${platKey}|${item.skuCode}`)) || item.signature

    // Pull Sales (prefer regional TN / Outside TN for Swiggy when present, else platform-wide)
    const regSales = item.regionScope !== 'all' ? salesBuckets.get(`${platKey}|${item.regionScope}|${resolvedSig}`) : null
    const platSales = salesBuckets.get(`${platKey}|all|${resolvedSig}`)
    const s = (regSales && regSales.units90d > 0) ? regSales : (platSales || {
      w1Units: 0, w2Units: 0, w3Units: 0, units90d: 0, gross90d: 0, net90d: 0, offer90d: 0, orders90d: 0,
    })

    const salesScope = (regSales && regSales.units90d > 0) ? item.regionScope : 'platform'
    const avgMonthlyUnits = s.units90d / 3
    const priorAvgUnits = (s.w1Units + s.w2Units) / 2
    const trendPct = priorAvgUnits > 0
      ? ((s.w3Units - priorAvgUnits) / priorAvgUnits) * 100
      : (s.w3Units > 0 && s.units90d === s.w3Units ? 0 : null)
    const trendStatus = trendPct == null
      ? (s.units90d > 0 ? 'Steady' : 'No Sales Data')
      : trendPct >= 15 ? 'Accelerating' : trendPct <= -15 ? 'Dropping' : trendPct < 0 ? 'Softening' : 'Steady'

    const avgSellingObserved = s.units90d > 0 && s.gross90d > 0 ? s.gross90d / s.units90d : null
    const avgNetPerUnit = s.units90d > 0 && s.net90d > 0 ? s.net90d / s.units90d : null
    const offerPct3m = s.gross90d > 0 ? (s.offer90d / s.gross90d) * 100 : 0
    const deductionPct3m = s.gross90d > 0 ? Math.max(0, ((s.gross90d - s.net90d) / s.gross90d) * 100) : 0

    // Inventory Hold & DOI (Amazon Seller has no inventory feed — never fall back to Amazon Vendor-Inv)
    const isAmazonSeller = platKey === 'Amazon Seller'
    const regInv = !isAmazonSeller && item.regionScope !== 'all'
      ? regionalInvMap.get(`${platKey}|${item.regionScope}|${resolvedSig}`)
      : null
    const platInv = !isAmazonSeller ? regionalInvMap.get(`${platKey}|all|${resolvedSig}`) : null
    const inv = regInv || platInv
    const coverFallback = isAmazonSeller
      ? { stockQty: null, doi: null }
      : getRowLiveStockCover(
          { Platform: platKey, City: item.regionScope === 'tn' ? 'Chennai' : '', Product: item.productName },
          liveCoverLookup,
          invAliases,
        )
    const stockHoldQty = inv?.stockQty ?? coverFallback.stockQty ?? null
    const drr = s.w3Units > 0 ? s.w3Units / 30 : (s.units90d / 90)
    const doiDays = (stockHoldQty != null && drr > 0)
      ? stockHoldQty / drr
      : (coverFallback.doi ?? null)
    const stockHoldValue = (stockHoldQty != null && item.productionCost != null)
      ? stockHoldQty * item.productionCost
      : null

    // Ads Spend per unit: flat ₹10 across all platforms (keep 3M observed ads/u as reference)
    const adsChannel = platKey === 'Blinkit'
      ? (/^n\.t\.h\b/i.test(item.productName) ? 'Blinkit Seller' : 'Blinkit Vendor')
      : platKey
    const channelAds3m = ads3mByChannel.get(adsChannel) ?? ads3mByChannel.get(platKey) ?? 0
    const chTotals = channelTotals.get(platKey) || { units90d: 0, net90d: 0, gross90d: 0 }
    const adsRatio = chTotals.net90d > 0 ? channelAds3m / chTotals.net90d : 0
    const refSelling = item.sellingPrice ?? avgSellingObserved ?? item.invoiceCost ?? 0
    const observedAdsPerUnit = chTotals.units90d > 0
      ? (refSelling > 0 && adsRatio > 0 ? Math.min(refSelling * 0.25, refSelling * adsRatio) : channelAds3m / chTotals.units90d)
      : 0
    const adsCostPerUnit = ADS_COST_PER_UNIT

    // Logistics Cost working per unit
    const kgPerUnit = poKgPerUnitBySig.get(resolvedSig) ?? PACK_KG_BY_ML[item.volumeMl] ?? 0.91
    const regLog = logRateStats.get(`${platKey}|${item.regionScope}`)
      || logRateStats.get(`${platKey}|all`)
      || (item.regionScope === 'tn' ? { cost: 10.5, weightKg: 1 } : item.regionScope === 'outside_tn' ? { cost: 18, weightKg: 1 } : null)
    const logisticsRatePerKg = regLog && regLog.weightKg > 0 ? regLog.cost / regLog.weightKg : 12
    const logisticsCostPerUnit = Math.round(kgPerUnit * logisticsRatePerKg * 100) / 100

    // Unit Economics & Exact 5-Head Cost Stack (Prod + Ads + Logs + ₹5 Office + ₹5 Return Logs)
    const prodCost = item.productionCost ?? 0
    const officeExpensePerUnit = OFFICE_EXPENSE_PER_UNIT
    const returnLogisticsPerUnit = RETURN_LOGISTICS_PER_UNIT
    const totalCostPerUnit = prodCost + logisticsCostPerUnit + adsCostPerUnit + officeExpensePerUnit + returnLogisticsPerUnit
    const landedCostPerUnit = totalCostPerUnit

    const channelMode = calcChannelPricingMode(item.displayPlatform)
    // Channel realization rules:
    // - Instamart: Selling = NLC * 1.12 => Realization = NLC (Invoice Cost)
    // - Blinkit:   Selling = Invoice Cost * 1.12 => Realization = Invoice Cost
    // - Amazon:    Realization = ASP * (1 - 28%) - ₹5 = 0.72 * ASP - 5
    const currentRealizationPerUnit = channelMode === 'amazon'
      ? (item.sellingPrice != null ? deriveBillingFromSelling('amazon', item.sellingPrice) : (item.invoiceCost ?? 0))
      : (item.invoiceCost ?? (item.sellingPrice != null ? deriveBillingFromSelling(channelMode, item.sellingPrice) : 0))

    const currentExpectedSelling = channelMode === 'amazon'
      ? item.sellingPrice
      : (item.invoiceCost != null ? Math.round(deriveSellingFromBilling(channelMode, item.invoiceCost)) : item.sellingPrice)

    const netUnitProfit = currentRealizationPerUnit - totalCostPerUnit
    const netMarginPct = currentRealizationPerUnit > 0 ? (netUnitProfit / currentRealizationPerUnit) * 100 : null
    const invSpreadVsProd = item.invoiceCost != null && item.productionCost != null
      ? item.invoiceCost - item.productionCost
      : null
    const portalSpread = item.sellingPrice != null && item.invoiceCost != null
      ? item.sellingPrice - item.invoiceCost
      : null
    const currentMrpDiscountPct = (item.mrp > 0 && item.sellingPrice > 0)
      ? ((item.mrp - item.sellingPrice) / item.mrp) * 100
      : null

    // Break-even & Target Net Margin Floors
    const clampedTargetMargin = Math.min(0.35, Math.max(0.02, (Number(targetMarginPct) || 10) / 100))
    const breakEvenRealization = Math.ceil(totalCostPerUnit)
    const safeFloorRealization = totalCostPerUnit * 1.05 // minimum +5% safety buffer above break-even
    const idealTargetRealization = totalCostPerUnit / (1 - clampedTargetMargin)

    const breakEvenSellingPrice = Math.ceil(deriveSellingFromBilling(channelMode, breakEvenRealization))
    const safeFloorSell = Math.ceil(deriveSellingFromBilling(channelMode, safeFloorRealization))
    const idealSell = Math.round(deriveSellingFromBilling(channelMode, idealTargetRealization))

    const hasComp = item.compCount > 0 && item.compLowestPrice != null
    const compLow = item.compLowestPrice
    const compMed = item.compMedianPrice
    const compAnchorPrice = hasComp
      ? (compCapMode === 'median' && compMed != null ? compMed : compLow)
      : null
    const compAnchorLabel = hasComp
      ? (compCapMode === 'median' ? 'Comp Med' : (item.compLowestBrand || 'Min Rival'))
      : ''

    // Zero-Loss Base Pricing Solver + Competitor-Gap Promo Offer Conversion
    // 1) Never recommend a Base NLC / Invoice / ASP below safe profit floor (no loss!).
    // 2) If Competitor sits below our profitable base price, convert the gap into Suggested Promo Offers.
    const refCurSell = item.sellingPrice ?? currentExpectedSelling ?? safeFloorSell
    let candidateSell = refCurSell
    let priceReason = 'Optimal vs Cost & Competitors'
    let compCapped = false
    let compPromoConverted = false
    let compCeilingAlert = null

    if (netUnitProfit < 0 || currentRealizationPerUnit < safeFloorRealization) {
      // PRIORITY 1: Overcome current loss! Base MUST stay profitable (>= safeFloorRealization)
      if (hasComp && compAnchorPrice != null) {
        if (idealSell <= compAnchorPrice - 2) {
          // Comfortable headroom below competitor: earn target margin (+ modest lift if well below rival)
          const boostCap = Math.min(
            Math.round(deriveSellingFromBilling(channelMode, totalCostPerUnit * 1.22)),
            Math.floor(compAnchorPrice) - 1,
          )
          candidateSell = Math.max(idealSell, Math.min(Math.round(idealSell * 1.05), boostCap))
          priceReason = `Fixes loss & stays < ${compAnchorLabel} (₹${Math.round(compAnchorPrice)})`
        } else if (safeFloorSell <= compAnchorPrice) {
          // Tight vs target margin, yet profitable at or below competitor! Fit base <= competitor without loss
          candidateSell = Math.floor(compAnchorPrice)
          compCapped = true
          priceReason = `Fits ≤ ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} (+5% profitable base)`
        } else {
          // Competitor sells BELOW even our minimum break-even/safe floor:
          // Hold Base at +5% zero-loss floor (NEVER take a loss!), convert remaining rival gap into Promo Offer!
          candidateSell = safeFloorSell
          compPromoConverted = true
          priceReason = `Zero-loss base (+5% above Cost); convert ₹${Math.ceil(safeFloorSell - compAnchorPrice)} gap to Promo`
        }
      } else {
        candidateSell = idealSell
        priceReason = `Fixes ₹${Math.abs(Math.round(netUnitProfit))}/u loss (${Math.round(clampedTargetMargin * 100)}% target margin)`
      }
    } else if (hasComp && compAnchorPrice != null) {
      // PRIORITY 2: Already profitable -> Optimize against Competitor Selling Price without losing money
      if (candidateSell > compAnchorPrice) {
        if (safeFloorSell <= compAnchorPrice) {
          candidateSell = Math.floor(compAnchorPrice)
          compCapped = true
          priceReason = `Align base ≤ ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} (Profitable)`
        } else {
          // Trim safely only down to +5% floor (never into loss), bridge rest via Promo Offer
          candidateSell = Math.min(candidateSell, Math.max(safeFloorSell, Math.floor(compAnchorPrice)))
          compPromoConverted = candidateSell > compAnchorPrice
          priceReason = compPromoConverted
            ? `Zero-loss base ₹${Math.round(candidateSell)}; bridge to ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} via Promo`
            : `Align ≤ ${compAnchorLabel} ₹${Math.round(compAnchorPrice)}`
        }
      } else if (
        ((doiDays != null && doiDays > 45) || (trendPct != null && trendPct <= -15))
        && compLow != null
        && refCurSell > compLow
        && currentRealizationPerUnit > safeFloorRealization * 1.03
      ) {
        candidateSell = Math.max(safeFloorSell, Math.floor(compLow))
        if (candidateSell < refCurSell - 2) {
          priceReason = doiDays != null && doiDays > 45
            ? `Trim ≤ ${item.compLowestBrand} ₹${Math.round(compLow)} to clear ${Math.round(doiDays)}d DOI`
            : `Trim ≤ ${item.compLowestBrand} ₹${Math.round(compLow)} to reverse ${trendPct.toFixed(0)}% drop`
        } else {
          candidateSell = refCurSell
        }
      } else if (
        refCurSell < compAnchorPrice * 0.88
        && (doiDays == null || doiDays < 38)
        && (trendPct == null || trendPct >= -10)
      ) {
        const lifted = Math.min(Math.floor(compAnchorPrice) - 1, Math.round(refCurSell * 1.10))
        if (lifted > refCurSell + 3 && lifted <= compAnchorPrice) {
          candidateSell = lifted
          priceReason = `Underpriced vs ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} — lift while staying < rival`
        }
      }
    }

    // Channel-specific exact Base outputs (strictly loss-free: >= safeFloorRealization whenever costs exist)
    // - Instamart -> Suggested NLC Cost & Selling Price = NLC * 1.12
    // - Blinkit   -> Suggested Invoice Cost & Selling Price = Inv * 1.12
    // - Amazon    -> Suggested ASP = (Target Realization + 5) / 0.72 & Payout = ASP * 0.72 - 5
    let suggestedNlc = null
    let suggestedInvoiceCost = item.invoiceCost
    let suggestedAsp = null
    let suggestedSellingPrice = item.sellingPrice

    const isHold = netUnitProfit >= 0 && currentRealizationPerUnit >= safeFloorRealization && priceReason === 'Optimal vs Cost & Competitors'

    if (channelMode === 'amazon') {
      suggestedAsp = isHold && item.sellingPrice != null
        ? item.sellingPrice
        : Math.max(breakEvenSellingPrice, Math.round(candidateSell))
      suggestedSellingPrice = suggestedAsp
      suggestedNlc = Math.round(deriveBillingFromSelling('amazon', suggestedAsp))
      suggestedInvoiceCost = item.displayPlatform === 'Amazon Seller' ? suggestedAsp : suggestedNlc
    } else {
      let targetBill
      if (isHold && item.invoiceCost != null) {
        targetBill = Math.max(breakEvenRealization, Math.round(item.invoiceCost))
      } else if (compCapped && compAnchorPrice != null && safeFloorSell <= compAnchorPrice) {
        // Fit billing so Selling <= compAnchorPrice while remaining >= breakEvenRealization (profit >= 0)
        targetBill = Math.max(breakEvenRealization, Math.floor(deriveBillingFromSelling(channelMode, Math.floor(compAnchorPrice))))
        if (Math.round(deriveSellingFromBilling(channelMode, targetBill)) > Math.floor(compAnchorPrice) && targetBill - 1 >= breakEvenRealization) {
          targetBill -= 1
        }
      } else {
        targetBill = Math.max(Math.ceil(safeFloorRealization), Math.round(deriveBillingFromSelling(channelMode, candidateSell)))
      }
      suggestedInvoiceCost = targetBill
      if (channelMode === 'instamart') suggestedNlc = targetBill
      suggestedSellingPrice = Math.round(deriveSellingFromBilling(channelMode, targetBill))
    }

    const projectedRealization = channelMode === 'amazon'
      ? deriveBillingFromSelling('amazon', suggestedAsp ?? suggestedSellingPrice)
      : suggestedInvoiceCost
    const projectedUnitProfit = projectedRealization - totalCostPerUnit
    const projectedMarginPct = projectedRealization > 0 ? (projectedUnitProfit / projectedRealization) * 100 : null
    const costGapPerUnit = (hasComp && compAnchorPrice != null && suggestedSellingPrice > compAnchorPrice)
      ? Math.max(0, Math.ceil(totalCostPerUnit - deriveBillingFromSelling(channelMode, compAnchorPrice)))
      : 0

    // Competitor Gap -> Suggested Promo Offer Conversion (zero-loss safe offer + full rival-match promo reference)
    const compMatchGapRs = (hasComp && compAnchorPrice != null && suggestedSellingPrice > compAnchorPrice)
      ? Math.ceil(suggestedSellingPrice - compAnchorPrice)
      : 0
    const compMatchPromoPct = compMatchGapRs > 0 && suggestedSellingPrice > 0
      ? Math.min(75, Math.ceil((compMatchGapRs / suggestedSellingPrice) * 100))
      : 0

    const maxZeroLossPromoRs = channelMode === 'amazon'
      ? Math.max(0, Math.floor((suggestedAsp ?? suggestedSellingPrice) - breakEvenSellingPrice))
      : Math.max(0, Math.floor(projectedUnitProfit))
    const maxZeroLossPromoPct = suggestedSellingPrice > 0
      ? Math.min(35, Math.floor((maxZeroLossPromoRs / suggestedSellingPrice) * 100))
      : 0

    let suggestedOfferPct = 0
    let suggestedPromoRs = 0
    let effectivePromoSell = suggestedSellingPrice
    let offerAction = 'Hold Promo (0%)'

    if (compMatchGapRs > 0) {
      if (compMatchGapRs <= maxZeroLossPromoRs) {
        // Can match competitor 100% via Promo Offer WITHOUT taking a loss!
        suggestedOfferPct = compMatchPromoPct
        suggestedPromoRs = compMatchGapRs
        effectivePromoSell = Math.max(Math.floor(compAnchorPrice), suggestedSellingPrice - suggestedPromoRs)
        offerAction = `Promo ${suggestedOfferPct}% (₹${suggestedPromoRs} off) → Eff ₹${Math.round(effectivePromoSell)} (Matches ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} · Zero Loss)`
      } else {
        // Offer maximum loss-free promo headroom, and flag exact Co-Funded / Platform Coupon % needed to match rival
        suggestedOfferPct = maxZeroLossPromoPct
        suggestedPromoRs = maxZeroLossPromoRs
        effectivePromoSell = suggestedSellingPrice - suggestedPromoRs
        compCeilingAlert = `Safe Promo ${suggestedOfferPct}% (₹${suggestedPromoRs} off → Eff ₹${Math.round(effectivePromoSell)}) · Match ${compAnchorLabel} ₹${Math.round(compAnchorPrice)} needs ${compMatchPromoPct}% (₹${compMatchGapRs} Co-Fund/Coupon)`
        offerAction = compCeilingAlert
      }
    } else if (doiDays != null && doiDays > 45 && s.units90d > 0) {
      suggestedOfferPct = Math.min(maxZeroLossPromoPct, Math.max(0, Math.min(15, maxZeroLossPromoPct)))
      suggestedPromoRs = Math.round((suggestedSellingPrice * suggestedOfferPct) / 100)
      effectivePromoSell = suggestedSellingPrice - suggestedPromoRs
      offerAction = `Flash/Bundle Promo ${suggestedOfferPct}% (₹${suggestedPromoRs} off → Eff ₹${Math.round(effectivePromoSell)}) to clear ${Math.round(doiDays)}d DOI (Zero Loss)`
    } else if ((doiDays != null && doiDays < 10) || stockHoldQty === 0) {
      suggestedOfferPct = 0
      offerAction = 'Pause Offers (0%) — low stock / OOS risk, protect margin'
    } else if (trendPct != null && trendPct <= -15) {
      suggestedOfferPct = Math.min(maxZeroLossPromoPct, 10)
      suggestedPromoRs = Math.round((suggestedSellingPrice * suggestedOfferPct) / 100)
      effectivePromoSell = suggestedSellingPrice - suggestedPromoRs
      offerAction = suggestedOfferPct > 0
        ? `Promo Boost ${suggestedOfferPct}% (₹${suggestedPromoRs} off → Eff ₹${Math.round(effectivePromoSell)}) to arrest -${Math.abs(trendPct).toFixed(0)}% drop`
        : 'Base already lean — defend conversion via search visibility'
    } else if (trendPct != null && trendPct >= 15) {
      suggestedOfferPct = Math.min(maxZeroLossPromoPct, 5)
      suggestedPromoRs = Math.round((suggestedSellingPrice * suggestedOfferPct) / 100)
      effectivePromoSell = suggestedSellingPrice - suggestedPromoRs
      offerAction = `Trim Offer to ${suggestedOfferPct}% — demand accelerating (+${trendPct.toFixed(0)}%)`
    } else {
      suggestedOfferPct = Math.min(maxZeroLossPromoPct, 5)
      suggestedPromoRs = Math.round((suggestedSellingPrice * suggestedOfferPct) / 100)
      effectivePromoSell = suggestedSellingPrice - suggestedPromoRs
      offerAction = suggestedOfferPct > 0
        ? `Up to ${suggestedOfferPct}% Safe Coupon (Eff ₹${Math.round(effectivePromoSell)}) — Competitive & Profitable`
        : 'Hold Base Price (0% extra promo) — Zero Loss'
    }

    let invoiceAction = 'Hold Cost'
    if (channelMode === 'instamart') {
      const diff = suggestedNlc - (item.invoiceCost ?? suggestedNlc)
      invoiceAction = Math.abs(diff) <= 1
        ? `Hold NLC ₹${suggestedNlc}`
        : `${diff > 0 ? 'Raise' : 'Adjust'} NLC ${diff > 0 ? `+₹${Math.round(diff)}` : `-₹${Math.abs(Math.round(diff))}`} → ₹${suggestedNlc}`
    } else if (channelMode === 'blinkit') {
      const diff = suggestedInvoiceCost - (item.invoiceCost ?? suggestedInvoiceCost)
      invoiceAction = Math.abs(diff) <= 1
        ? `Hold Inv ₹${suggestedInvoiceCost}`
        : `${diff > 0 ? 'Raise' : 'Adjust'} Inv ${diff > 0 ? `+₹${Math.round(diff)}` : `-₹${Math.abs(Math.round(diff))}`} → ₹${suggestedInvoiceCost}`
    } else {
      const diff = suggestedAsp - (item.sellingPrice ?? suggestedAsp)
      invoiceAction = Math.abs(diff) <= 2
        ? `Hold ASP ₹${suggestedAsp}`
        : `${diff > 0 ? 'Raise' : 'Adjust'} ASP ${diff > 0 ? `+₹${Math.round(diff)}` : `-₹${Math.abs(Math.round(diff))}`} → ₹${suggestedAsp}`
    }

    const sellDelta = suggestedSellingPrice - (item.sellingPrice ?? suggestedSellingPrice)
    const priceAction = Math.abs(sellDelta) <= 2 ? 'Hold Selling Price' : priceReason

    // Suggested MRP: must stay above Suggested Selling Price with extra shelf room when Promo Offers are needed
    let suggestedMrp = item.mrp
    let mrpAction = 'MRP Optimal'
    if (suggestedSellingPrice > 0) {
      if (!(item.mrp > 0)) {
        suggestedMrp = psychologicalMrp(suggestedSellingPrice / 0.72)
        mrpAction = `Set MRP ₹${suggestedMrp} (~28% shelf disc)`
      } else {
        const effectiveDisc = ((item.mrp - suggestedSellingPrice) / item.mrp) * 100
        if (suggestedSellingPrice >= item.mrp * 0.88 || effectiveDisc < 16) {
          suggestedMrp = psychologicalMrp(suggestedSellingPrice / 0.72) // ~28% off MRP headroom for promos
          if (suggestedMrp <= suggestedSellingPrice) suggestedMrp = psychologicalMrp(suggestedSellingPrice * 1.25)
          mrpAction = `Revise MRP ↑ ₹${item.mrp} → ₹${suggestedMrp} (${Math.round(((suggestedMrp - suggestedSellingPrice) / suggestedMrp) * 100)}% off)`
        } else if (effectiveDisc > 48 && item.compMedianPrice && item.mrp > item.compMedianPrice * 1.65) {
          const tighter = psychologicalMrp(suggestedSellingPrice / 0.70)
          if (tighter < item.mrp - 15 && tighter > suggestedSellingPrice * 1.18) {
            suggestedMrp = tighter
            mrpAction = `Rationalize MRP ↓ ₹${item.mrp} → ₹${suggestedMrp}`
          }
        }
      }
    }

    const minViableSelling = safeFloorSell

    let priorityFlag = 'Healthy'
    if (netUnitProfit < 0) priorityFlag = 'Action: Margin Loss'
    else if (
      (suggestedMrp != null && item.mrp != null && suggestedMrp !== item.mrp)
      || priceReason !== 'Optimal vs Cost & Competitors'
    ) priorityFlag = 'Revise Price / MRP'
    else if (doiDays != null && doiDays > 45) priorityFlag = 'Push Offers (Overstock)'
    else if (trendPct != null && trendPct <= -15) priorityFlag = 'Focus: Sales Drop'

    return {
      ...item,
      rowId: `${idx}_${item.skuCode}_${item.displayPlatform}`,
      resolvedSig,
      channelMode,
      salesScope,
      units90d: s.units90d,
      w1Units: s.w1Units,
      w2Units: s.w2Units,
      w3Units: s.w3Units,
      avgMonthlyUnits,
      drr,
      trendPct,
      trendStatus,
      gross90d: s.gross90d,
      net90d: s.net90d,
      offer90d: s.offer90d,
      offerPct3m,
      deductionPct3m,
      avgSellingObserved,
      avgNetPerUnit,
      stockHoldQty,
      stockHoldValue,
      doiDays,
      openPoQty: inv?.openPoQty ?? 0,
      oosPct: inv?.nodes > 0 ? (inv.oosNodes / inv.nodes) * 100 : null,
      kgPerUnit,
      logisticsRatePerKg,
      logisticsCostPerUnit,
      adsChannel,
      adsCostPerUnit,
      observedAdsPerUnit,
      officeExpensePerUnit,
      returnLogisticsPerUnit,
      totalCostPerUnit,
      landedCostPerUnit,
      currentRealizationPerUnit,
      currentExpectedSelling,
      netUnitProfit,
      netMarginPct,
      invSpreadVsProd,
      portalSpread,
      currentMrpDiscountPct,
      breakEvenRealization,
      breakEvenSellingPrice,
      minViableInvoice: Math.ceil(safeFloorRealization),
      suggestedNlc,
      suggestedInvoiceCost,
      suggestedAsp,
      invoiceAction,
      minViableSelling,
      suggestedSellingPrice,
      priceAction,
      projectedRealization,
      projectedUnitProfit,
      projectedMarginPct,
      costGapPerUnit,
      compCapped,
      compPromoConverted,
      compAnchorPrice,
      compMatchGapRs,
      compMatchPromoPct,
      maxZeroLossPromoRs,
      maxZeroLossPromoPct,
      suggestedPromoRs,
      effectivePromoSell,
      compCeilingAlert,
      suggestedMrp,
      mrpAction,
      suggestedOfferPct,
      offerAction,
      priorityFlag,
    }
  })

  // Summary metrics
  const total3mNetSales = rows.reduce((a, r) => a + r.net90d, 0)
  const total3mUnits = rows.reduce((a, r) => a + r.units90d, 0)
  const totalStockHoldVal = rows.reduce((a, r) => a + (r.stockHoldValue || 0), 0)
  const totalStockHoldQty = rows.reduce((a, r) => a + (r.stockHoldQty || 0), 0)
  const lossSkus = rows.filter(r => r.netUnitProfit < 0).length
  const mrpRevisionCount = rows.filter(r => r.suggestedMrp != null && r.mrp != null && r.suggestedMrp !== r.mrp).length
  const priceRevisionCount = rows.filter(r => r.suggestedSellingPrice != null && r.sellingPrice != null && r.suggestedSellingPrice !== r.sellingPrice).length

  return {
    rows,
    windows: { w1Start, w2Start, w3Start, w3End },
    summary: {
      skuCount: rows.length,
      lossSkus,
      mrpRevisionCount,
      priceRevisionCount,
      total3mUnits,
      total3mNetSales,
      totalStockHoldQty,
      totalStockHoldVal,
      total3mAdsSpend,
    },
  }
}

const EXPORT_DETAIL_HEADERS = [
  'Platform',
  'ASIN / Product Code',
  'Product Name',
  'Current MRP',
  'Current Invoice / NLC',
  'Current Sell (ASP)',
  'Current Net Realization',
  'Prod Cost',
  'Ads / u (Flat)',
  'Logs / u',
  'Office / u',
  'Return Log / u',
  'Total Cost / u',
  'Current P&L / u',
  'Current Margin %',
  'Comp Min Brand',
  'Comp Min Sell',
  'Comp Med Sell',
  'Comp Max Sell',
  'Sugg NLC / Inv',
  'Sugg Sell / ASP',
  'Suggested MRP',
  'Post-Fix Zero-Loss P&L / u',
  'Post-Fix Margin %',
  'Safe Promo %',
  'Safe Promo Rs',
  'Eff Sell After Promo',
  'Match Rival Promo %',
  'Match Rival Promo Rs',
  '3M Avg Monthly Units',
  '30d Trend %',
  'Stock Hold Qty',
  'DOI Days',
  'Priority Flag',
  'Recommended Action',
]

function roundOrBlank(v, decimals = 0) {
  if (v == null || !Number.isFinite(v)) return ''
  const factor = 10 ** decimals
  return Math.round(v * factor) / factor
}

function buildDetailExportRow(r) {
  const suggBilling = r.channelMode === 'amazon'
    ? r.suggestedNlc
    : (r.channelMode === 'instamart' ? r.suggestedNlc : r.suggestedInvoiceCost)
  const suggSellOrAsp = r.channelMode === 'amazon' ? r.suggestedAsp : r.suggestedSellingPrice
  return [
    r.displayPlatform || r.salesPlatform || '',
    r.skuCode || '',
    r.productName || '',
    roundOrBlank(r.mrp),
    roundOrBlank(r.invoiceCost),
    roundOrBlank(r.sellingPrice),
    roundOrBlank(r.currentRealizationPerUnit),
    roundOrBlank(r.productionCost),
    roundOrBlank(r.adsCostPerUnit),
    roundOrBlank(r.logisticsCostPerUnit, 2),
    roundOrBlank(r.officeExpensePerUnit),
    roundOrBlank(r.returnLogisticsPerUnit),
    roundOrBlank(r.totalCostPerUnit),
    roundOrBlank(r.netUnitProfit),
    roundOrBlank(r.netMarginPct, 1),
    r.compLowestBrand || '',
    roundOrBlank(r.compLowestPrice),
    roundOrBlank(r.compMedianPrice),
    roundOrBlank(r.compHighestPrice),
    roundOrBlank(suggBilling),
    roundOrBlank(suggSellOrAsp),
    roundOrBlank(r.suggestedMrp),
    roundOrBlank(r.projectedUnitProfit),
    roundOrBlank(r.projectedMarginPct, 1),
    roundOrBlank(r.suggestedOfferPct),
    roundOrBlank(r.suggestedPromoRs),
    roundOrBlank(r.effectivePromoSell),
    roundOrBlank(r.compMatchPromoPct),
    roundOrBlank(r.compMatchGapRs),
    roundOrBlank(r.avgMonthlyUnits),
    roundOrBlank(r.trendPct, 1),
    r.stockHoldQty != null ? Math.round(r.stockHoldQty) : '',
    roundOrBlank(r.doiDays, 1),
    r.priorityFlag || '',
    r.offerAction || '',
  ]
}

/**
 * Builds structured Platform-wise Summary + All-SKU + Per-Platform workbook sheets
 * and combined CSV lines, preserving ASIN/Product Code & Platform columns cleanly.
 */
export function buildPricingExportData(rows = []) {
  const sortedRows = [...(rows || [])].sort((a, b) => {
    const pCmp = String(a.displayPlatform || '').localeCompare(String(b.displayPlatform || ''))
    if (pCmp !== 0) return pCmp
    return String(a.productName || '').localeCompare(String(b.productName || ''))
  })

  const byPlat = new Map()
  for (const r of sortedRows) {
    const k = r.displayPlatform || r.salesPlatform || 'Unknown'
    const list = byPlat.get(k) || []
    list.push(r)
    byPlat.set(k, list)
  }

  const avg = (list, pick) => {
    const vals = list.map(pick).filter(v => v != null && Number.isFinite(v))
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  }

  const summaryHeaders = [
    'Platform',
    'Total SKUs',
    'Current Loss SKUs',
    'Avg Current Sell (ASP)',
    'Avg Total Cost / u',
    'Avg Current P&L / u',
    'Avg Sugg NLC / Inv',
    'Avg Sugg Sell / ASP',
    'Avg Suggested MRP',
    'Avg Post-Fix Margin %',
    'Avg Safe Promo %',
    '3M Net Sales',
    'Stock Hold Units',
  ]

  const summaryRows = []
  const platformSheets = []

  for (const [plat, list] of byPlat.entries()) {
    const suggBillingAvg = avg(list, r => (r.channelMode === 'amazon' ? r.suggestedNlc : (r.channelMode === 'instamart' ? r.suggestedNlc : r.suggestedInvoiceCost)))
    const suggSellAvg = avg(list, r => (r.channelMode === 'amazon' ? r.suggestedAsp : r.suggestedSellingPrice))
    summaryRows.push([
      plat,
      list.length,
      list.filter(r => r.netUnitProfit < 0).length,
      roundOrBlank(avg(list, r => r.sellingPrice)),
      roundOrBlank(avg(list, r => r.totalCostPerUnit)),
      roundOrBlank(avg(list, r => r.netUnitProfit)),
      roundOrBlank(suggBillingAvg),
      roundOrBlank(suggSellAvg),
      roundOrBlank(avg(list, r => r.suggestedMrp)),
      roundOrBlank(avg(list, r => r.projectedMarginPct), 1),
      roundOrBlank(avg(list, r => r.suggestedOfferPct), 1),
      Math.round(list.reduce((a, r) => a + (r.net90d || 0), 0)),
      Math.round(list.reduce((a, r) => a + (r.stockHoldQty || 0), 0)),
    ])
    platformSheets.push({
      name: plat,
      aoa: [EXPORT_DETAIL_HEADERS, ...list.map(buildDetailExportRow)],
    })
  }

  if (sortedRows.length > 0) {
    const allBillingAvg = avg(sortedRows, r => (r.channelMode === 'amazon' ? r.suggestedNlc : (r.channelMode === 'instamart' ? r.suggestedNlc : r.suggestedInvoiceCost)))
    const allSellAvg = avg(sortedRows, r => (r.channelMode === 'amazon' ? r.suggestedAsp : r.suggestedSellingPrice))
    summaryRows.push([
      'ALL PLATFORMS',
      sortedRows.length,
      sortedRows.filter(r => r.netUnitProfit < 0).length,
      roundOrBlank(avg(sortedRows, r => r.sellingPrice)),
      roundOrBlank(avg(sortedRows, r => r.totalCostPerUnit)),
      roundOrBlank(avg(sortedRows, r => r.netUnitProfit)),
      roundOrBlank(allBillingAvg),
      roundOrBlank(allSellAvg),
      roundOrBlank(avg(sortedRows, r => r.suggestedMrp)),
      roundOrBlank(avg(sortedRows, r => r.projectedMarginPct), 1),
      roundOrBlank(avg(sortedRows, r => r.suggestedOfferPct), 1),
      Math.round(sortedRows.reduce((a, r) => a + (r.net90d || 0), 0)),
      Math.round(sortedRows.reduce((a, r) => a + (r.stockHoldQty || 0), 0)),
    ])
  }

  const detailAoa = [EXPORT_DETAIL_HEADERS, ...sortedRows.map(buildDetailExportRow)]
  const summaryAoa = [summaryHeaders, ...summaryRows]

  const csvLines = [
    ...summaryAoa.map(row => row.map(v => csvEscape(v)).join(',')),
    '',
    ...detailAoa.map(row => row.map(v => csvEscape(v)).join(',')),
  ]

  const sheets = [
    { name: 'Platform Summary', aoa: summaryAoa },
    { name: 'All SKUs (Platform Wise)', aoa: detailAoa },
    ...platformSheets,
  ]

  return { csvLines, sheets, sortedRows, summaryAoa, detailAoa }
}
