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

const PACK_SPEC_BY_ML = {
  5000: { kgPerUnit: 4.55, unitsPerBox: 4 },
  2000: { kgPerUnit: 1.82, unitsPerBox: 10 },
  1000: { kgPerUnit: 0.91, unitsPerBox: 10 },
  500: { kgPerUnit: 0.455, unitsPerBox: 20 },
  250: { kgPerUnit: 0.2275, unitsPerBox: 24 },
  200: { kgPerUnit: 0.182, unitsPerBox: 24 },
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

export function resolveSaleSheetEconomics(sale) {
  const sigInfo = buildCanonicalProductSignature(sale.productName, sale.variant)
  const units = sale.units ?? 0
  const invoiceCostTotal = sale.invoiceCost != null
    ? sale.invoiceCost
    : (sale.invoiceUnitCost != null && units > 0 ? sale.invoiceUnitCost * units : null)
  const gemCostTotal = sale.gemCost ?? (sale.gemUnitCost != null && units > 0 ? sale.gemUnitCost * units : null)
  const purchaseCostTotal = sale.purchaseCost ?? null

  const spec = PACK_SPEC_BY_ML[sigInfo.volumeMl] || null
  const kgPerUnit = spec ? spec.kgPerUnit : (sigInfo.volumeMl > 0 ? (sigInfo.volumeMl * 0.91) / 1000 : 0)
  const unitsPerBox = spec ? spec.unitsPerBox : 10

  return {
    signature: sigInfo.signature,
    canonicalName: sale.variant ? `${sale.productName} (${sale.variant})` : sale.productName,
    kgPerUnit,
    unitsPerBox,
    derivedTonnageKg: units * kgPerUnit,
    derivedBoxes: unitsPerBox > 0 ? units / unitsPerBox : 0,
    invoiceCostTotal,
    gemCostTotal,
    purchaseCostTotal,
    sellingTotal: sale.sellingTotal ?? (sale.sellingUnitCost != null && units > 0 ? sale.sellingUnitCost * units : null),
    commissionValue: sale.commissionValue ?? null,
    offerTotal: sale.offerValue ?? null,
    returnsValue: sale.returnsValue ?? 0,
    sheetInvoicePnl: sale.sheetInvoicePnl ?? (invoiceCostTotal != null && sale.netSales != null ? sale.netSales - invoiceCostTotal : null),
    sheetGemPnl: sale.sheetGemPnl ?? (gemCostTotal != null && sale.netSales != null ? sale.netSales - gemCostTotal : null),
  }
}

export function diagnoseLossAndFix({
  unitsSold = 0,
  grossSales = 0,
  netRevenue = 0,
  invoiceCostTotal = null,
  adsCostTotal = 0,
  offerTotal = 0,
  poMrp = null,
}) {
  if (invoiceCostTotal == null || unitsSold <= 0) {
    return {
      netVsInvoice: null,
      netVsInvoicePct: null,
      netVsInvoiceAfterAds: null,
      netVsInvoiceAfterAdsPct: null,
      gmvVsInvoice: null,
      isLoss: false,
      isLossAfterAds: false,
      lossRootCause: null,
      suggestedPrice: null,
      breakEvenPrice: null,
      targetInvoiceCost: null,
      suggestedMaxInvoiceCost: null,
      suggestedSellingPrice: null,
      suggestedMrpFixation: poMrp || null,
      mrpIncreaseNeeded: 0,
      costReductionNeeded: null,
      priceExceedsMrp: false,
    }
  }

  const ads = adsCostTotal || 0
  const netVsInvoice = netRevenue - invoiceCostTotal
  const netVsInvoicePct = invoiceCostTotal > 0 ? (netVsInvoice / invoiceCostTotal) * 100 : null
  const netVsInvoiceAfterAds = netVsInvoice - ads
  const netVsInvoiceAfterAdsPct = invoiceCostTotal > 0 ? (netVsInvoiceAfterAds / invoiceCostTotal) * 100 : null
  const gmvVsInvoice = grossSales - invoiceCostTotal
  const isLossPreAds = netVsInvoice < -0.5
  const isLossAfterAds = netVsInvoiceAfterAds < -0.5
  const isLoss = isLossAfterAds

  const invCostPerUnit = invoiceCostTotal / unitsSold
  const adsPerUnit = ads / unitsSold
  const netPerUnit = netRevenue / unitsSold
  const gmvPerUnit = grossSales / unitsSold
  const offerPerUnit = offerTotal / unitsSold
  const lossPerUnit = Math.abs(netVsInvoiceAfterAds) / unitsSold
  const retentionRatio = grossSales > 0 ? Math.max(0.05, netRevenue / grossSales) : null
  const retentionPct = grossSales > 0 ? (netRevenue / grossSales) * 100 : null

  const effectiveRetention = retentionRatio || 0.85
  const breakEvenPrice = retentionRatio && netPerUnit > 0
    ? Math.ceil((invCostPerUnit + adsPerUnit) / retentionRatio)
    : Math.ceil((invCostPerUnit + adsPerUnit) * 1.10)
  const suggestedSellingPrice = retentionRatio && netPerUnit > 0
    ? Math.ceil((invCostPerUnit * 1.05 + adsPerUnit) / retentionRatio)
    : Math.ceil((invCostPerUnit + adsPerUnit) * 1.15)
  const suggestedMaxInvoiceCost = netPerUnit > 0
    ? Math.max(0, Math.floor(((netPerUnit - adsPerUnit) / 1.05) * 100) / 100)
    : 0

  // Shelf discount vs MRP (e.g., if MRP ₹275 and selling GMV/u ₹220 -> 20% markdown); project fixed MRP at same markdown
  const shelfDiscountRatio = (poMrp > 0 && gmvPerUnit > 0 && gmvPerUnit < poMrp)
    ? Math.min(0.6, Math.max(0, 1 - gmvPerUnit / poMrp))
    : 0
  const computedMrp = Math.ceil(suggestedSellingPrice / Math.max(0.4, 1 - shelfDiscountRatio))
  const suggestedMrpFixation = poMrp > 0 ? Math.max(poMrp, computedMrp) : computedMrp
  const mrpIncreaseNeeded = poMrp > 0 ? Math.max(0, suggestedMrpFixation - poMrp) : 0

  if (!isLoss) {
    return {
      netVsInvoice,
      netVsInvoicePct,
      netVsInvoiceAfterAds,
      netVsInvoiceAfterAdsPct,
      gmvVsInvoice,
      isLoss: false,
      isLossAfterAds: false,
      lossRootCause: null,
      suggestedPrice: null,
      breakEvenPrice: null,
      targetInvoiceCost: null,
      suggestedMaxInvoiceCost,
      suggestedSellingPrice,
      suggestedMrpFixation,
      mrpIncreaseNeeded,
      costReductionNeeded: 0,
      priceExceedsMrp: Boolean(poMrp > 0 && suggestedSellingPrice > poMrp),
    }
  }

  let lossRootCause = adsPerUnit > 0
    ? `Invoice cost (₹${invCostPerUnit.toFixed(0)}/u) + Ads (₹${adsPerUnit.toFixed(0)}/u) exceed net (₹${netPerUnit.toFixed(0)}/u)`
    : `Invoice cost (₹${invCostPerUnit.toFixed(0)}/u) exceeds realized net (₹${netPerUnit.toFixed(0)}/u)`
  if (netPerUnit <= 0) {
    lossRootCause = `Negative net realization (₹${netPerUnit.toFixed(0)}/u) after promos & fees`
  } else if (!isLossPreAds && isLossAfterAds) {
    lossRootCause = `Pre-ads profit (+₹${(netVsInvoice / unitsSold).toFixed(0)}/u) wiped out by ₹${adsPerUnit.toFixed(0)}/u Ads burn`
  } else if (adsPerUnit > 0 && adsPerUnit >= lossPerUnit * 0.45 && (adsPerUnit / Math.max(1, netPerUnit)) >= 0.1) {
    lossRootCause = `High Ads + promo burn (Ads ₹${adsPerUnit.toFixed(0)}/u${offerPerUnit > 0 ? `, Offer ₹${offerPerUnit.toFixed(0)}/u` : ''} vs ₹${lossPerUnit.toFixed(0)}/u loss)`
  } else if (offerPerUnit > 0 && offerPerUnit >= lossPerUnit * 0.6 && gmvPerUnit > 0 && (offerPerUnit / gmvPerUnit) >= 0.12) {
    lossRootCause = `Heavy promo burn (₹${offerPerUnit.toFixed(0)}/u offer vs ₹${lossPerUnit.toFixed(0)}/u loss)`
  } else if (retentionPct != null && retentionPct < 72) {
    lossRootCause = `High platform fees/discounts (only ${retentionPct.toFixed(0)}% net retention${adsPerUnit > 0 ? ` + ₹${adsPerUnit.toFixed(0)}/u ads` : ''})`
  } else if (poMrp > 0 && gmvPerUnit > 0 && gmvPerUnit < poMrp * 0.85) {
    lossRootCause = `Discounted selling (₹${gmvPerUnit.toFixed(0)} vs MRP ₹${poMrp.toFixed(0)}${adsPerUnit > 0 ? ` + ₹${adsPerUnit.toFixed(0)}/u ads` : ''})`
  }

  const targetInvoiceCost = suggestedMaxInvoiceCost
  const costReductionNeeded = Math.max(0, invCostPerUnit - targetInvoiceCost)
  const priceExceedsMrp = Boolean(poMrp > 0 && suggestedSellingPrice > poMrp)

  return {
    netVsInvoice,
    netVsInvoicePct,
    netVsInvoiceAfterAds,
    netVsInvoiceAfterAdsPct,
    gmvVsInvoice,
    isLoss: true,
    isLossAfterAds: true,
    lossRootCause,
    suggestedPrice: suggestedSellingPrice,
    breakEvenPrice,
    targetInvoiceCost,
    suggestedMaxInvoiceCost,
    suggestedSellingPrice,
    suggestedMrpFixation,
    mrpIncreaseNeeded,
    costReductionNeeded,
    priceExceedsMrp,
    adsPerUnit,
    effectiveRetention,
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
    const allEntries = bucket.compEntries.map(r => ({
      ...r,
      vol: detectVolumeMl(r.productName || ''),
    }))
    // Prefer comparing pack-matched SKUs (e.g., dominant 1000ml tier) so 200ml sprays don't dilute 1L benchmarks
    const benchVolEntries = allEntries.filter(r => r.vol === 1000)
    const scopedEntries = benchVolEntries.length >= 2 ? benchVolEntries : allEntries

    const gemPrices = []
    const rivals = []
    for (const r of scopedEntries) {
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

  let suggestedOfferCapPct = null
  if (gross > 0 && invCostTotal != null) {
    const platformTake = Math.max(0, gross - net - offerTotal)
    const headroom = gross - platformTake - (invCostTotal * 1.05)
    suggestedOfferCapPct = Math.max(0, Math.min(40, (headroom / gross) * 100))
  }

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
      citySuggestion = `Target shelf price ₹${Math.round(compLowestPrice)} with offers ≤ ${capText}; cut Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u${costReductionNeeded > 0 ? ` (-₹${costReductionNeeded.toFixed(0)}/u)` : ''}`
    } else if (offerPctOfGmv >= 12 || totalDeductionPct >= 30) {
      cityRootCause = `Heavy promo & fee burn (${offerPctOfGmv.toFixed(1)}% offer, ${totalDeductionPct.toFixed(1)}% total deduction) pulls net below invoice cost by ₹${lossRs}`
      citySuggestion = compLowestPrice > 0 && gemBenchPrice < compLowestPrice
        ? `Gem is ₹${Math.round(compLowestPrice - gemBenchPrice)} cheaper than ${compLowestBrand}; lift avg price toward ₹${Math.min(suggestedTargetPrice || compLowestPrice, Math.round(compLowestPrice))} & cap offers at ${capText}`
        : `Cap offers at ${capText} (target price ₹${suggestedTargetPrice ?? '—'}/u) or lower Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u`
    } else {
      cityRootCause = `Invoice cost (₹${invCostPerUnit?.toFixed(0) ?? '—'}/u) exceeds net realization (₹${netPerUnit?.toFixed(0) ?? '—'}/u) → ₹${lossRs} loss`
      citySuggestion = `Reduce Invoice Cost to ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u or lift selling price to ₹${suggestedTargetPrice ?? '—'}/u`
    }
  } else if (cityRow.focusStatus === 'Focus: Sales Drop') {
    const dropPct = Math.abs(cityRow.cityGrowthPct || 0).toFixed(1)
    if ((cityRow.stockoutRate != null && cityRow.stockoutRate >= 20) || (compProfile?.instaOosCount || 0) > 0) {
      cityRootCause = `-${dropPct}% drop (${momentumLabel}) linked to stockouts (${cityRow.stockoutRate != null ? cityRow.stockoutRate.toFixed(0) + '% node OOS' : `${compProfile.instaOosCount} Instamart OOS`})`
      citySuggestion = `Expedite replenishment for OOS nodes; keep offers ≤ ${capText}`
    } else if (compLowestPrice > 0 && gemBenchPrice > compLowestPrice * 1.03) {
      cityRootCause = `-${dropPct}% drop; ${compLowestBrand} cheaper at ₹${Math.round(compLowestPrice)} vs Gem ₹${Math.round(gemBenchPrice)}`
      citySuggestion = `Run targeted discount up to ${capText} to match ₹${Math.round(compLowestPrice)}; hold Invoice Cost ≤ ₹${suggestedMaxInvoiceCost ?? '—'}/u`
    } else {
      cityRootCause = `Volume slowdown (-${dropPct}% ${momentumLabel}) despite ${offerPctOfGmv.toFixed(1)}% offers`
      citySuggestion = `Activate city bundle/flash promo (max ${capText} offer cap) & review store-level visibility`
    }
  } else if (cityRow.focusStatus === 'Focus: Stockouts') {
    cityRootCause = `${cityRow.stockoutRate?.toFixed(1)}% dark-store/warehouse nodes at 0 stock`
    citySuggestion = `Rebalance stock & increase replenishment allocation; hold promos at ${offerPctOfGmv.toFixed(1)}%`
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
