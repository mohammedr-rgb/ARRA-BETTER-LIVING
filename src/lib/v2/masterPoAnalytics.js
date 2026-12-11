import { normalizeAlias, salesDate, salesNumber } from './salesPrimitives.js'

function cleanProductText(value) {
  return String(value || '')
    .replace(/Ã¢â‚¬â„¢|â€™|’/g, "'")
    .replace(/ÃƒÂ©|Ã©/g, 'e')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

function detectBrand(text) {
  if (/\bn\.?\s*t\.?\s*h\b/i.test(text)) return 'nth'
  if (/\bsupreme\b/i.test(text)) return 'supreme'
  return 'gems'
}

function detectOilType(text) {
  if (/puja|nithyam/i.test(text)) return 'puja'
  if (/olive/i.test(text)) return 'olive'
  if (/mustard/i.test(text)) return 'mustard'
  if (/sesame|gingelly/i.test(text)) return 'sesame'
  if (/sunflower|sun\s*flower/i.test(text)) return 'sunflower'
  if (/coconut/i.test(text)) return 'coconut'
  if (/groundnut|peanut|dosa\s*spray/i.test(text)) return 'groundnut'
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 3).join('-') || 'other'
}

function detectVolumeMl(text) {
  // Check larger multi-litre packs first (Amazon titles sometimes say "1L (Can 5000 millilitre)")
  if (/\b(?:5000\s*m(?:illi)?l(?:itre|iter)?s?|5(?:\.0+)?\s*(?:l|ltr|litre|liter)s?)\b/i.test(text)) return 5000
  if (/\b(?:2000\s*m(?:illi)?l(?:itre|iter)?s?|2(?:\.0+)?\s*(?:l|ltr|litre|liter)s?)\b/i.test(text)) return 2000
  if (/\b(?:1000\s*m(?:illi)?l(?:itre|iter)?s?|1(?:\.0+)?\s*(?:l|ltr|litre|liter)s?)\b/i.test(text)) return 1000
  if (/\b500(?:\.0+)?\s*m(?:illi)?l(?:itre|iter)?s?\b/i.test(text)) return 500
  if (/\b250(?:\.0+)?\s*m(?:illi)?l(?:itre|iter)?s?\b/i.test(text)) return 250
  if (/\b200(?:\.0+)?\s*m(?:illi)?l(?:itre|iter)?s?\b/i.test(text)) return 200
  return 0
}

function detectPackForm(text, volumeMl, oil) {
  if (/spray/i.test(text)) return 'spray'
  if (volumeMl === 200 && (oil === 'groundnut' || oil === 'olive')) return 'spray'
  if (/pouch/i.test(text)) return 'pouch'
  if (/\bcan\b/i.test(text) || volumeMl === 5000) return 'can'
  return 'bottle'
}

export function buildCanonicalProductSignature(name, variant = '') {
  const joined = cleanProductText(`${name || ''} ${variant || ''}`)
  const brand = detectBrand(joined)
  const oil = detectOilType(joined)
  const volumeMl = detectVolumeMl(joined)
  const form = detectPackForm(joined, volumeMl, oil)
  return {
    signature: `${brand}|${oil}|${volumeMl}ml|${form}`,
    brand,
    oil,
    volumeMl,
    form,
    cleanedName: joined,
  }
}

export function normalizeMasterPoRows(rows, mapping = {}, { aliases = {} } = {}) {
  const specsMap = new Map()
  const costsByPlatformSig = new Map()
  const costsBySig = new Map()
  const accepted = []

  for (const raw of rows || []) {
    const productName = String(raw[mapping.productName || 'Product'] ?? '').trim()
    if (!productName || productName.toLowerCase() === 'product') continue
    const platform = normalizeAlias(raw[mapping.platform || 'Platform'], aliases)
    const sigInfo = buildCanonicalProductSignature(productName)
    const sig = sigInfo.signature

    const invoiceDate = salesDate(raw[mapping.invoiceDate || 'Invoice Date (MM-DD-YYYY)'], 'month-first-auto')
    const poReleasedDate = salesDate(raw[mapping.poReleasedDate || 'PO Released Date(MM-DD-YYYY)'], 'month-first-auto')
    const effectiveDate = invoiceDate || poReleasedDate || ''

    const unitCost = salesNumber(raw[mapping.unitCost || 'Unit Cost'])
    const purchaseCost = salesNumber(raw[mapping.purchaseCost || 'Purchase Cost'])
    const mrp = salesNumber(raw[mapping.mrp || 'MRP'])
    const poQty = salesNumber(raw[mapping.poQty || 'PO Qty'])
    const tonnageKg = salesNumber(raw[mapping.tonnage || 'Tonnage'])
    const boxCount = salesNumber(raw[mapping.boxCount || 'Box Count'])

    const spec = specsMap.get(sig) || {
      signature: sig,
      canonicalName: productName,
      volumeMl: sigInfo.volumeMl,
      tonnageSum: 0,
      tonnageQtySum: 0,
      boxSum: 0,
      boxQtySum: 0,
      latestMrp: null,
      latestPurchaseCost: null,
      latestPurchaseDate: '',
    }
    if (poQty > 0 && tonnageKg > 0) {
      spec.tonnageSum += tonnageKg
      spec.tonnageQtySum += poQty
    }
    if (poQty > 0 && boxCount > 0) {
      spec.boxSum += boxCount
      spec.boxQtySum += poQty
    }
    if (mrp > 0) spec.latestMrp = mrp
    if (purchaseCost > 0 && (!spec.latestPurchaseDate || effectiveDate >= spec.latestPurchaseDate)) {
      spec.latestPurchaseCost = purchaseCost
      spec.latestPurchaseDate = effectiveDate
    }
    specsMap.set(sig, spec)

    if (unitCost > 0) {
      const entry = {
        date: effectiveDate,
        hasInvoiceDate: Boolean(invoiceDate),
        unitCost,
        purchaseCost: purchaseCost > 0 ? purchaseCost : null,
        mrp: mrp > 0 ? mrp : null,
      }
      if (platform) {
        const key = `${platform}|${sig}`
        if (!costsByPlatformSig.has(key)) costsByPlatformSig.set(key, [])
        costsByPlatformSig.get(key).push(entry)
      }
      if (!costsBySig.has(sig)) costsBySig.set(sig, [])
      costsBySig.get(sig).push(entry)
    }

    accepted.push({
      platform,
      productName,
      signature: sig,
      invoiceDate,
      poReleasedDate,
      unitCost,
      purchaseCost,
      mrp,
      poQty,
      tonnageKg,
      boxCount,
    })
  }

  const sortEntries = list => list.sort((a, b) => {
    if (a.hasInvoiceDate !== b.hasInvoiceDate) return a.hasInvoiceDate ? -1 : 1
    return (a.date || '').localeCompare(b.date || '')
  })
  for (const list of costsByPlatformSig.values()) sortEntries(list)
  for (const list of costsBySig.values()) sortEntries(list)

  const specsBySig = new Map()
  for (const [sig, spec] of specsMap.entries()) {
    const derivedKgPerUnit = spec.tonnageQtySum > 0
      ? spec.tonnageSum / spec.tonnageQtySum
      : (spec.volumeMl > 0 ? (spec.volumeMl * 0.91) / 1000 : 0)
    const derivedUnitsPerBox = spec.boxSum > 0 ? spec.boxQtySum / spec.boxSum : null
    specsBySig.set(sig, {
      signature: sig,
      canonicalName: spec.canonicalName,
      kgPerUnit: derivedKgPerUnit,
      unitsPerBox: derivedUnitsPerBox,
      latestMrp: spec.latestMrp,
      latestPurchaseCost: spec.latestPurchaseCost,
    })
  }

  return { rows: accepted, specsBySig, costsByPlatformSig, costsBySig }
}

function pickDateEffectiveCost(entries, saleDate) {
  if (!entries?.length) return null
  const invoiced = entries.filter(e => e.hasInvoiceDate && e.date)
  const pool = invoiced.length ? invoiced : entries
  if (!saleDate) return pool[pool.length - 1]
  let match = null
  for (const entry of pool) {
    if (!entry.date || entry.date <= saleDate) match = entry
    else break
  }
  return match || pool[0]
}

export function resolveSalePoEconomics(sale, masterPoCatalog) {
  const sigInfo = buildCanonicalProductSignature(sale.productName, sale.variant)
  const sig = sigInfo.signature
  const spec = masterPoCatalog?.specsBySig?.get(sig) || null
  const platEntries = masterPoCatalog?.costsByPlatformSig?.get(`${sale.platform}|${sig}`)
  const globalEntries = masterPoCatalog?.costsBySig?.get(sig)
  const costEntry = pickDateEffectiveCost(platEntries, sale.date) || pickDateEffectiveCost(globalEntries, sale.date)

  const units = sale.units ?? 0
  const fallbackUnitInvoice = units > 0 && sale.invoiceValue != null ? sale.invoiceValue / units : null
  const poInvoiceUnitCost = costEntry?.unitCost ?? fallbackUnitInvoice
  const poPurchaseUnitCost = costEntry?.purchaseCost ?? spec?.latestPurchaseCost
    ?? (units > 0 && sale.purchaseCost != null ? sale.purchaseCost / units : null)
    ?? (units > 0 && sale.gemCost != null ? sale.gemCost / units : null)

  const kgPerUnit = spec?.kgPerUnit ?? (sigInfo.volumeMl > 0 ? (sigInfo.volumeMl * 0.91) / 1000 : 0)
  const unitsPerBox = spec?.unitsPerBox ?? (sigInfo.volumeMl === 5000 ? 4 : sigInfo.volumeMl === 200 ? 24 : sigInfo.volumeMl === 500 ? 20 : 10)

  return {
    signature: sig,
    canonicalName: spec?.canonicalName || sale.productName,
    matchedToPo: Boolean(spec || costEntry),
    poInvoiceUnitCost,
    poPurchaseUnitCost,
    poMrp: costEntry?.mrp ?? spec?.latestMrp ?? null,
    kgPerUnit,
    unitsPerBox,
    derivedTonnageKg: units * kgPerUnit,
    derivedBoxes: unitsPerBox > 0 ? units / unitsPerBox : 0,
    invoiceCostTotal: poInvoiceUnitCost != null ? units * poInvoiceUnitCost : null,
    purchaseCostTotal: poPurchaseUnitCost != null ? units * poPurchaseUnitCost : null,
  }
}

export function diagnoseLossAndFix({
  unitsSold = 0,
  grossSales = 0,
  netRevenue = 0,
  invoiceCostTotal = null,
  offerTotal = 0,
  poMrp = null,
}) {
  if (invoiceCostTotal == null || unitsSold <= 0) {
    return {
      netVsInvoice: null,
      netVsInvoicePct: null,
      gmvVsInvoice: null,
      isLoss: false,
      lossRootCause: null,
      suggestedPrice: null,
      breakEvenPrice: null,
      targetInvoiceCost: null,
      costReductionNeeded: null,
      priceExceedsMrp: false,
    }
  }

  const netVsInvoice = netRevenue - invoiceCostTotal
  const netVsInvoicePct = invoiceCostTotal > 0 ? (netVsInvoice / invoiceCostTotal) * 100 : null
  const gmvVsInvoice = grossSales - invoiceCostTotal
  const isLoss = netVsInvoice < -0.5

  if (!isLoss) {
    return {
      netVsInvoice,
      netVsInvoicePct,
      gmvVsInvoice,
      isLoss: false,
      lossRootCause: null,
      suggestedPrice: null,
      breakEvenPrice: null,
      targetInvoiceCost: null,
      costReductionNeeded: null,
      priceExceedsMrp: false,
    }
  }

  const invCostPerUnit = invoiceCostTotal / unitsSold
  const netPerUnit = netRevenue / unitsSold
  const gmvPerUnit = grossSales / unitsSold
  const offerPerUnit = offerTotal / unitsSold
  const lossPerUnit = Math.abs(netVsInvoice) / unitsSold
  const retentionRatio = grossSales > 0 ? Math.max(0.05, netRevenue / grossSales) : null
  const retentionPct = grossSales > 0 ? (netRevenue / grossSales) * 100 : null

  let lossRootCause = `Invoice cost (₹${invCostPerUnit.toFixed(0)}/u) exceeds realized net (₹${netPerUnit.toFixed(0)}/u)`
  if (netPerUnit <= 0) {
    lossRootCause = `Negative net realization (₹${netPerUnit.toFixed(0)}/u) after promos & fees`
  } else if (offerPerUnit > 0 && offerPerUnit >= lossPerUnit * 0.6 && gmvPerUnit > 0 && (offerPerUnit / gmvPerUnit) >= 0.12) {
    lossRootCause = `Heavy promo burn (₹${offerPerUnit.toFixed(0)}/u offer vs ₹${lossPerUnit.toFixed(0)}/u loss)`
  } else if (retentionPct != null && retentionPct < 72) {
    lossRootCause = `High platform fees/discounts (only ${retentionPct.toFixed(0)}% net retention)`
  } else if (poMrp > 0 && gmvPerUnit > 0 && gmvPerUnit < poMrp * 0.85) {
    lossRootCause = `Discounted selling (₹${gmvPerUnit.toFixed(0)} vs MRP ₹${poMrp.toFixed(0)})`
  }

  const breakEvenPrice = retentionRatio && netPerUnit > 0 ? Math.ceil(invCostPerUnit / retentionRatio) : null
  const suggestedPrice = retentionRatio && netPerUnit > 0 ? Math.ceil((invCostPerUnit * 1.05) / retentionRatio) : null
  const targetInvoiceCost = netPerUnit > 0 ? Math.floor((netPerUnit / 1.05) * 100) / 100 : null
  const costReductionNeeded = targetInvoiceCost != null ? Math.max(0, invCostPerUnit - targetInvoiceCost) : null
  const priceExceedsMrp = Boolean(poMrp > 0 && suggestedPrice != null && suggestedPrice > poMrp)

  return {
    netVsInvoice,
    netVsInvoicePct,
    gmvVsInvoice,
    isLoss: true,
    lossRootCause,
    suggestedPrice,
    breakEvenPrice,
    targetInvoiceCost,
    costReductionNeeded,
    priceExceedsMrp,
  }
}
