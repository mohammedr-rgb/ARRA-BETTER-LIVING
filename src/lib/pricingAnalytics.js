import { num, parseCSVRaw } from './utils.js'
import { buildLogisticsAnalytics } from './logisticsService.js'
import { buildLiveStockCoverLookup, getRowLiveStockCover } from './liveStockCover.js'
import { boxTypeForLocation } from './v2/demandPlanning.js'
import { buildCanonicalProductSignature } from './v2/masterPoAnalytics.js'
import { normalizeAlias } from './v2/salesPrimitives.js'

export const PRICING_SPREADSHEET_ID = '14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI'
export const PRICING_DETAILS_GID = '1200702496'
export const PRICING_DETAILS_TAB = 'Pricing Details '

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
} = {}) {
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

  // 3. Inventory Hold (using shared liveStockCover + regional Swiggy split)
  const liveCoverLookup = buildLiveStockCoverLookup({ inventoryRows, salesRows, aliases })
  const regionalInvMap = new Map() // `${plat}|${region}|${sig}`
  for (const inv of inventoryRows || []) {
    const plat = normalizeAlias(inv.platform || '', aliases)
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

    // Inventory Hold & DOI
    const regInv = item.regionScope !== 'all' ? regionalInvMap.get(`${platKey}|${item.regionScope}|${resolvedSig}`) : null
    const platInv = regionalInvMap.get(`${platKey}|all|${resolvedSig}`)
    const inv = regInv || platInv
    const coverFallback = getRowLiveStockCover(
      { Platform: platKey, City: item.regionScope === 'tn' ? 'Chennai' : '', Product: item.productName },
      liveCoverLookup,
      aliases,
    )
    const stockHoldQty = inv?.stockQty ?? coverFallback.stockQty ?? null
    const drr = s.w3Units > 0 ? s.w3Units / 30 : (s.units90d / 90)
    const doiDays = (stockHoldQty != null && drr > 0)
      ? stockHoldQty / drr
      : (coverFallback.doi ?? null)
    const stockHoldValue = (stockHoldQty != null && item.productionCost != null)
      ? stockHoldQty * item.productionCost
      : null

    // Ads Spend per unit (split Blinkit Seller N.t.h vs Blinkit Vendor)
    const adsChannel = platKey === 'Blinkit'
      ? (/^n\.t\.h\b/i.test(item.productName) ? 'Blinkit Seller' : 'Blinkit Vendor')
      : platKey
    const channelAds3m = ads3mByChannel.get(adsChannel) ?? ads3mByChannel.get(platKey) ?? 0
    const chTotals = channelTotals.get(platKey) || { units90d: 0, net90d: 0, gross90d: 0 }
    const adsRatio = chTotals.net90d > 0 ? channelAds3m / chTotals.net90d : 0
    const refSelling = item.sellingPrice ?? avgSellingObserved ?? item.invoiceCost ?? 0
    const adsCostPerUnit = chTotals.units90d > 0
      ? (refSelling > 0 && adsRatio > 0 ? Math.min(refSelling * 0.25, refSelling * adsRatio) : channelAds3m / chTotals.units90d)
      : 0

    // Logistics Cost working per unit
    const kgPerUnit = poKgPerUnitBySig.get(resolvedSig) ?? PACK_KG_BY_ML[item.volumeMl] ?? 0.91
    const regLog = logRateStats.get(`${platKey}|${item.regionScope}`)
      || logRateStats.get(`${platKey}|all`)
      || (item.regionScope === 'tn' ? { cost: 10.5, weightKg: 1 } : item.regionScope === 'outside_tn' ? { cost: 18, weightKg: 1 } : null)
    const logisticsRatePerKg = regLog && regLog.weightKg > 0 ? regLog.cost / regLog.weightKg : 12
    const logisticsCostPerUnit = Math.round(kgPerUnit * logisticsRatePerKg * 100) / 100

    // Unit Economics & Margins
    const prodCost = item.productionCost ?? 0
    const landedCostPerUnit = prodCost + logisticsCostPerUnit + adsCostPerUnit
    const isMarketplaceSeller = item.displayPlatform === 'Amazon Seller'
    // For Amazon Vendor / Swiggy / Blinkit B2B POs: Invoice Cost is our top-line billing price.
    // For Amazon Seller D2C: Selling Price less marketplace referral+closing (~15% default or observed deduction%) is our billing realization.
    const sellerTakePct = deductionPct3m > 0 ? deductionPct3m : 15
    const ourRealizationPerUnit = isMarketplaceSeller && item.sellingPrice != null
      ? item.sellingPrice * (1 - sellerTakePct / 100)
      : (item.invoiceCost ?? 0)
    const netUnitProfit = ourRealizationPerUnit - landedCostPerUnit
    const netMarginPct = ourRealizationPerUnit > 0 ? (netUnitProfit / ourRealizationPerUnit) * 100 : null
    const invSpreadVsProd = item.invoiceCost != null && item.productionCost != null
      ? item.invoiceCost - item.productionCost
      : null
    const portalSpread = item.sellingPrice != null && item.invoiceCost != null
      ? item.sellingPrice - item.invoiceCost
      : null
    const currentMrpDiscountPct = (item.mrp > 0 && item.sellingPrice > 0)
      ? ((item.mrp - item.sellingPrice) / item.mrp) * 100
      : null

    // Revisions: Invoice Cost, Selling Price, MRP, and Offer Strategy
    const targetInvoiceCost = Math.ceil(landedCostPerUnit * 1.12)
    let suggestedInvoiceCost = item.invoiceCost
    let invoiceAction = 'Hold Invoice Cost'
    if (item.invoiceCost != null) {
      if (item.invoiceCost < landedCostPerUnit) {
        suggestedInvoiceCost = targetInvoiceCost
        invoiceAction = `Raise +₹${Math.ceil(targetInvoiceCost - item.invoiceCost)}/u (below landed cost)`
      } else if (netMarginPct != null && netMarginPct < 8) {
        suggestedInvoiceCost = targetInvoiceCost
        invoiceAction = `Lift to ₹${targetInvoiceCost} (thin <8% margin)`
      } else if (portalSpread != null && portalSpread < -5) {
        invoiceAction = 'Portal selling below Invoice — fix Selling Price first'
      }
    }

    const baseInv = suggestedInvoiceCost ?? item.invoiceCost ?? landedCostPerUnit
    const minViableSelling = Math.ceil((isMarketplaceSeller ? landedCostPerUnit / (1 - sellerTakePct / 100) : baseInv) * 1.08)

    let suggestedSellingPrice = item.sellingPrice ?? minViableSelling
    let priceAction = 'Hold Selling Price'

    if (item.sellingPrice != null) {
      if (item.sellingPrice < minViableSelling) {
        // Selling below invoice/viable floor
        suggestedSellingPrice = item.compMedianPrice && item.compMedianPrice > minViableSelling
          ? Math.min(Math.ceil(minViableSelling * 1.04), Math.round(item.compMedianPrice))
          : minViableSelling
        priceAction = `Raise to ₹${suggestedSellingPrice} (+₹${Math.ceil(suggestedSellingPrice - item.sellingPrice)}/u fix)`
      } else if (stockHoldQty != null && doiDays != null && doiDays > 45 && item.compLowestPrice && item.sellingPrice > item.compLowestPrice) {
        suggestedSellingPrice = Math.max(minViableSelling, Math.round(item.compLowestPrice))
        priceAction = suggestedSellingPrice < item.sellingPrice
          ? `Trim to ₹${suggestedSellingPrice} (clear ${Math.round(doiDays)}d excess stock)`
          : 'Hold & run promo for excess stock'
      } else if (trendPct != null && trendPct <= -15 && item.compLowestPrice && item.sellingPrice > item.compLowestPrice * 1.05) {
        const matchTarget = Math.max(minViableSelling, Math.round((item.compLowestPrice + (item.compMedianPrice || item.compLowestPrice)) / 2))
        if (matchTarget < item.sellingPrice - 3) {
          suggestedSellingPrice = matchTarget
          priceAction = `Adjust to ₹${suggestedSellingPrice} (revive -${Math.abs(trendPct).toFixed(0)}% drop vs ${item.compLowestBrand})`
        }
      } else if (stockHoldQty != null && ((doiDays != null && doiDays < 12) || stockHoldQty === 0) && item.compMedianPrice && item.sellingPrice < item.compMedianPrice * 0.92) {
        suggestedSellingPrice = Math.min(item.mrp || item.compMedianPrice, Math.round(item.sellingPrice * 1.05))
        if (suggestedSellingPrice > item.sellingPrice + 2) {
          priceAction = `Lift to ₹${suggestedSellingPrice} (low ${doiDays?.toFixed(0) ?? 0}d DOI · strong room vs comp)`
        }
      }
    }

    // MRP Revision (sweet-spot Q-commerce discount 20%–35% off MRP)
    let suggestedMrp = item.mrp
    let mrpAction = 'MRP Optimal'
    if (item.mrp > 0 && suggestedSellingPrice > 0) {
      const effectiveDisc = ((item.mrp - suggestedSellingPrice) / item.mrp) * 100
      if (effectiveDisc < 16 || suggestedSellingPrice >= item.mrp * 0.92) {
        suggestedMrp = psychologicalMrp(suggestedSellingPrice / 0.72) // gives ~28% shelf discount room
        mrpAction = `Revise MRP ↑ ₹${item.mrp} → ₹${suggestedMrp} (unlock ~28% promo headroom)`
      } else if (effectiveDisc > 48 && item.compMedianPrice && item.mrp > item.compMedianPrice * 1.65) {
        const tighter = psychologicalMrp(suggestedSellingPrice / 0.68)
        if (tighter < item.mrp - 15) {
          suggestedMrp = tighter
          mrpAction = `Rationalize MRP ↓ ₹${item.mrp} → ₹${suggestedMrp} (align >48% gap)`
        }
      }
    }

    // Offer Suggestion based on ongoing Q-Commerce Trend + DOI + Net Margin Headroom
    const headroomPct = suggestedSellingPrice > minViableSelling
      ? Math.min(22, ((suggestedSellingPrice - minViableSelling) / suggestedSellingPrice) * 100)
      : 0
    let suggestedOfferPct = Math.round(Math.min(headroomPct, Math.max(5, offerPct3m)))
    let offerAction = 'Hold Promo (5–8% event deal)'

    if (netUnitProfit < 0 || (portalSpread != null && portalSpread < 0 && item.sellingPrice < minViableSelling)) {
      suggestedOfferPct = 0
      offerAction = 'STOP Extra Offers (0%) — fix negative Invoice/Selling spread first'
    } else if (doiDays != null && doiDays > 45 && s.units90d > 0) {
      suggestedOfferPct = Math.max(8, Math.min(18, Math.round(headroomPct)))
      offerAction = `Run Flash/Bundle Offer (${suggestedOfferPct}%) to clear ${Math.round(doiDays)}d DOI inventory`
    } else if ((doiDays != null && doiDays < 10) || stockHoldQty === 0) {
      suggestedOfferPct = 0
      offerAction = 'Pause Offers (0–3%) — low stock / OOS risk, protect margin'
    } else if (trendPct != null && trendPct <= -15) {
      suggestedOfferPct = Math.max(5, Math.min(14, Math.round(headroomPct)))
      offerAction = `Coupon / Visibility Boost (${suggestedOfferPct}%) to arrest -${Math.abs(trendPct).toFixed(0)}% sales drop`
    } else if (item.compLowestPrice != null && item.sellingPrice != null && item.sellingPrice > item.compLowestPrice * 1.10 && headroomPct >= 6) {
      suggestedOfferPct = Math.max(5, Math.min(12, Math.round(headroomPct)))
      offerAction = `Targeted ${suggestedOfferPct}% Cart Coupon vs ${item.compLowestBrand} (₹${Math.round(item.compLowestPrice)})`
    } else if (trendPct != null && trendPct >= 15) {
      suggestedOfferPct = Math.min(6, Math.round(headroomPct))
      offerAction = `Trim Offer to ${suggestedOfferPct}% — demand accelerating (+${trendPct.toFixed(0)}%)`
    } else {
      suggestedOfferPct = Math.min(10, Math.round(headroomPct))
      offerAction = `Maintain ${suggestedOfferPct}% Q-Com Super-Saver / Search Boost`
    }

    let priorityFlag = 'Healthy'
    if (netUnitProfit < 0 || (portalSpread != null && portalSpread < -2)) priorityFlag = 'Action: Margin Loss'
    else if (suggestedSellingPrice !== item.sellingPrice || suggestedMrp !== item.mrp) priorityFlag = 'Revise Price / MRP'
    else if (doiDays != null && doiDays > 45) priorityFlag = 'Push Offers (Overstock)'
    else if (trendPct != null && trendPct <= -15) priorityFlag = 'Focus: Sales Drop'

    return {
      ...item,
      rowId: `${idx}_${item.skuCode}_${item.displayPlatform}`,
      resolvedSig,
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
      landedCostPerUnit,
      netUnitProfit,
      netMarginPct,
      invSpreadVsProd,
      portalSpread,
      currentMrpDiscountPct,
      minViableInvoice: targetInvoiceCost,
      suggestedInvoiceCost,
      invoiceAction,
      minViableSelling,
      suggestedSellingPrice,
      priceAction,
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
