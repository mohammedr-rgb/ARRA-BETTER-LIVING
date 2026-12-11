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

export function buildCityCompetitorProfile(competitorRows = [], parityRows = []) {
  const byCity = new Map()
  const ensure = city => {
    if (!byCity.has(city)) {
      byCity.set(city, {
        city,
        latestCompDate: '',
        compEntries: [],
        latestParityDate: '',
        parityEntries: [],
      })
    }
    return byCity.get(city)
  }

  for (const row of competitorRows) {
    if (!row.city || !(row.price > 0)) continue
    const bucket = ensure(row.city)
    if (!bucket.latestCompDate || row.date > bucket.latestCompDate) {
      bucket.latestCompDate = row.date
      bucket.compEntries = [row]
    } else if (row.date === bucket.latestCompDate) {
      bucket.compEntries.push(row)
    }
  }

  for (const row of parityRows) {
    if (!row.city) continue
    const bucket = ensure(row.city)
    if (!bucket.latestParityDate || row.date > bucket.latestParityDate) {
      bucket.latestParityDate = row.date
      bucket.parityEntries = [row]
    } else if (row.date === bucket.latestParityDate) {
      bucket.parityEntries.push(row)
    }
  }

  const profileMap = new Map()
  for (const [city, bucket] of byCity.entries()) {
    const gemPrices = []
    const rivals = []
    for (const r of bucket.compEntries) {
      if (/^gem\b/i.test(r.brand)) gemPrices.push(r.price)
      else rivals.push({ brand: r.brand, product: r.productName, price: r.price })
    }
    rivals.sort((a, b) => a.price - b.price)
    const gemAvgPrice = gemPrices.length ? gemPrices.reduce((s, p) => s + p, 0) / gemPrices.length : null
    const compLowest = rivals[0] || null
    const compAvgPrice = rivals.length ? rivals.reduce((s, r) => s + r.price, 0) / rivals.length : null

    const parityDiscounts = []
    const parityMrps = []
    const parityGemPrices = []
    let instaOosCount = 0
    for (const p of bucket.parityEntries) {
      const av = String(p.availability || '').toLowerCase()
      if (av.includes('out') || av.includes('miss')) instaOosCount++
      if (p.mrp > 0) parityMrps.push(p.mrp)
      if (p.sellingPrice > 0) parityGemPrices.push(p.sellingPrice)
      if (p.mrp > 0 && p.sellingPrice > 0 && p.sellingPrice <= p.mrp) {
        parityDiscounts.push(((p.mrp - p.sellingPrice) / p.mrp) * 100)
      }
    }

    const instaAvgMrp = parityMrps.length ? parityMrps.reduce((s, v) => s + v, 0) / parityMrps.length : null
    const instaAvgPrice = parityGemPrices.length ? parityGemPrices.reduce((s, v) => s + v, 0) / parityGemPrices.length : null
    const instaShelfDiscountPct = parityDiscounts.length
      ? parityDiscounts.reduce((s, v) => s + v, 0) / parityDiscounts.length
      : null
    const compDiscountVsGemMrpPct = instaAvgMrp > 0 && compLowest?.price > 0 && compLowest.price <= instaAvgMrp
      ? ((instaAvgMrp - compLowest.price) / instaAvgMrp) * 100
      : null

    profileMap.set(city, {
      city,
      latestCompDate: bucket.latestCompDate || null,
      latestParityDate: bucket.latestParityDate || null,
      gemAvgPrice: gemAvgPrice ?? instaAvgPrice,
      compLowestBrand: compLowest?.brand ?? null,
      compLowestPrice: compLowest?.price ?? null,
      compLowestProduct: compLowest?.product ?? null,
      compAvgPrice,
      topCompetitors: rivals.slice(0, 3),
      instaAvgMrp,
      instaAvgPrice,
      instaShelfDiscountPct,
      compDiscountVsGemMrpPct,
      instaOosCount,
    })
  }
  return profileMap
}

export function diagnoseCityGrowthAndFix(cityRow, compProfile = null, momentumLabel = 'vs prior period') {
  const units = cityRow.unitsSold || cityRow.orders || 0
  const gross = cityRow.grossSales || 0
  const net = cityRow.netRevenue || 0
  const offerTotal = cityRow.offerTotal || 0
  const invCostTotal = cityRow.hasInvoiceCost ? cityRow.invoiceCostTotal : null
  const netVsInvoice = invCostTotal != null ? net - invCostTotal : null
  const isLossCity = netVsInvoice != null && netVsInvoice < -0.5

  const offerPctOfGmv = gross > 0 ? (offerTotal / gross) * 100 : 0
  const totalDeductionPct = gross > 0 ? ((gross - net) / gross) * 100 : 0
  const retentionRatio = gross > 0 ? Math.max(0.05, net / gross) : null

  const gmvPerUnit = units > 0 ? gross / units : null
  const netPerUnit = units > 0 ? net / units : null
  const invCostPerUnit = invCostTotal != null && units > 0 ? invCostTotal / units : null
  const offerPerUnit = units > 0 ? offerTotal / units : 0

  const gemBenchPrice = compProfile?.gemAvgPrice ?? gmvPerUnit
  const compLowestPrice = compProfile?.compLowestPrice ?? null
  const compLowestBrand = compProfile?.compLowestBrand ?? null
  const compPriceGapPct = gemBenchPrice > 0 && compLowestPrice > 0
    ? ((gemBenchPrice - compLowestPrice) / compLowestPrice) * 100
    : null

  // Max offer % of GMV that keeps net margin >= +5% over PO invoice cost
  let suggestedOfferCapPct = null
  if (gross > 0 && invCostTotal != null) {
    const platformTake = Math.max(0, gross - net - offerTotal)
    const headroom = gross - platformTake - (invCostTotal * 1.05)
    suggestedOfferCapPct = Math.max(0, Math.min(40, (headroom / gross) * 100))
  }

  // Competitive target price & max landed PO invoice cost/unit (to stay competitive + earn +5% margin)
  let suggestedTargetPrice = null
  if (isLossCity && invCostPerUnit != null && retentionRatio > 0) {
    suggestedTargetPrice = Math.ceil((invCostPerUnit * 1.05) / retentionRatio)
  } else if (compLowestPrice > 0) {
    suggestedTargetPrice = Math.round(compLowestPrice)
  }

  const currentMaxInvoiceCost = netPerUnit > 0 ? Math.floor((netPerUnit / 1.05) * 100) / 100 : null
  let suggestedMaxInvoiceCost = currentMaxInvoiceCost
  if (compLowestPrice > 0 && retentionRatio > 0 && (isLossCity || (compPriceGapPct != null && compPriceGapPct > 0))) {
    const competitiveNetPerUnit = compLowestPrice * retentionRatio
    const compAlignedCost = Math.floor((competitiveNetPerUnit / 1.05) * 100) / 100
    suggestedMaxInvoiceCost = currentMaxInvoiceCost != null
      ? Math.min(currentMaxInvoiceCost, compAlignedCost)
      : compAlignedCost
  }
  const costReductionNeeded = invCostPerUnit != null && suggestedMaxInvoiceCost != null
    ? Math.max(0, Math.round((invCostPerUnit - suggestedMaxInvoiceCost) * 100) / 100)
    : null

  const capText = suggestedOfferCapPct != null ? `${suggestedOfferCapPct.toFixed(1)}%` : '10%'
  let cityRootCause = 'Healthy demand, pricing, and dark-store fill'
  let citySuggestion = `Hold offers ≤ ${capText} of GMV; keep city inventory DOI 15–25d`

  if (isLossCity) {
    const lossRs = Math.round(Math.abs(netVsInvoice)).toLocaleString('en-IN')
    if (compLowestPrice > 0 && gemBenchPrice > compLowestPrice * 1.03) {
      cityRootCause = `${compLowestBrand} undercuts at ₹${Math.round(compLowestPrice)} vs Gem ₹${Math.round(gemBenchPrice)} (+${compPriceGapPct.toFixed(1)}% gap), forcing ${offerPctOfGmv.toFixed(1)}% offer burn → ₹${lossRs} loss`
      citySuggestion = `Target shelf price ₹${Math.round(compLowestPrice)} with offers ≤ ${capText}; cut PO Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u${costReductionNeeded > 0 ? ` (-₹${costReductionNeeded.toFixed(0)}/u)` : ''}`
    } else if (offerPctOfGmv >= 12 || totalDeductionPct >= 30) {
      cityRootCause = `Heavy promo & fee burn (${offerPctOfGmv.toFixed(1)}% offer, ${totalDeductionPct.toFixed(1)}% total deduction) pulls net below invoice cost by ₹${lossRs}`
      citySuggestion = compLowestPrice > 0 && gemBenchPrice < compLowestPrice
        ? `Gem is ₹${Math.round(compLowestPrice - gemBenchPrice)} cheaper than ${compLowestBrand}; lift avg price toward ₹${Math.min(suggestedTargetPrice || compLowestPrice, Math.round(compLowestPrice))} & cap offers at ${capText}`
        : `Cap offers at ${capText} (target price ₹${suggestedTargetPrice ?? '—'}/u) or lower Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u`
    } else {
      cityRootCause = `PO invoice cost (₹${invCostPerUnit?.toFixed(0) ?? '—'}/u) exceeds net realization (₹${netPerUnit?.toFixed(0) ?? '—'}/u) → ₹${lossRs} loss`
      citySuggestion = `Reduce landed PO Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u or lift selling price to ₹${suggestedTargetPrice ?? '—'}/u`
    }
  } else if (cityRow.focusStatus === 'Focus: Sales Drop') {
    const dropPct = Math.abs(cityRow.cityGrowthPct || 0).toFixed(1)
    if ((cityRow.stockoutRate != null && cityRow.stockoutRate >= 20) || (compProfile?.instaOosCount || 0) > 0) {
      cityRootCause = `-${dropPct}% drop (${momentumLabel}) linked to stockouts (${cityRow.stockoutRate != null ? cityRow.stockoutRate.toFixed(0) + '% node OOS' : `${compProfile.instaOosCount} Instamart OOS`})`
      citySuggestion = `Expedite replenishment POs for OOS nodes; keep offers ≤ ${capText}`
    } else if (compLowestPrice > 0 && gemBenchPrice > compLowestPrice * 1.03) {
      cityRootCause = `-${dropPct}% drop; ${compLowestBrand} cheaper at ₹${Math.round(compLowestPrice)} vs Gem ₹${Math.round(gemBenchPrice)}`
      citySuggestion = `Run targeted discount up to ${capText} to match ₹${Math.round(compLowestPrice)}; hold Invoice Cost ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u`
    } else {
      cityRootCause = `Volume slowdown (-${dropPct}% ${momentumLabel}) despite ${offerPctOfGmv.toFixed(1)}% offers`
      citySuggestion = `Activate city bundle/flash promo (max ${capText} offer cap) & review store-level visibility`
    }
  } else if (cityRow.focusStatus === 'Focus: Stockouts') {
    cityRootCause = `${cityRow.stockoutRate?.toFixed(1)}% dark-store/warehouse nodes at 0 stock`
    citySuggestion = `Rebalance stock & increase PO allocation; hold promos at ${offerPctOfGmv.toFixed(1)}%`
  } else if (cityRow.cityGrowthPct != null && cityRow.cityGrowthPct > 0) {
    cityRootCause = `Growing +${cityRow.cityGrowthPct.toFixed(1)}% (${momentumLabel}) with positive net margin`
    citySuggestion = compLowestPrice > 0 && gemBenchPrice < compLowestPrice * 0.95
      ? `Room to trim offers (currently ${offerPctOfGmv.toFixed(1)}%) toward ₹${Math.round(compLowestPrice)} & expand margin`
      : `Scale inventory depth; maintain offers ≤ ${capText}`
  }

  return {
    offerTotal,
    offerPctOfGmv,
    totalDeductionPct,
    offerPerUnit,
    gmvPerUnit,
    netPerUnit,
    invCostPerUnit,
    isLossCity,
    gemBenchPrice,
    compLowestBrand,
    compLowestPrice,
    compAvgPrice: compProfile?.compAvgPrice ?? null,
    topCompetitors: compProfile?.topCompetitors ?? [],
    compPriceGapPct,
    instaShelfDiscountPct: compProfile?.instaShelfDiscountPct ?? null,
    compDiscountVsGemMrpPct: compProfile?.compDiscountVsGemMrpPct ?? null,
    instaOosCount: compProfile?.instaOosCount ?? 0,
    suggestedOfferCapPct,
    suggestedTargetPrice,
    suggestedMaxInvoiceCost,
    costReductionNeeded,
    cityRootCause,
    citySuggestion,
  }
}
