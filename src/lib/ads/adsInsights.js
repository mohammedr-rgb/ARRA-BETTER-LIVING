import {
  resolveAdsConfig,
  createEmptyAgg,
  addRowToAgg,
  computeMetricsFromTotals,
  filterAdsRows,
  pctDelta,
  getWeekStartIso,
  formatWeekShortLabel,
} from './adsMetrics.js'
import { classifySalesChannel } from '../v2/salesAnalytics.js'

/**
 * Classifies a campaign row into Scale / Maintain / Optimise / Pause.
 * Adapts cleanly between Click+Order channels (Instamart/Amazon) and Impression+ATC+Unit channels (Blinkit).
 */
export function classifyCampaign(c, config = {}) {
  const cfg = resolveAdsConfig(config)
  const { targetRoas, breakEvenRoas, zeroOrderSpendThreshold, minClicksThreshold, minImpressionsThreshold } = cfg

  const hasRev = c.hasRevenue && c.roas != null
  const convCount = (c.orders ?? 0) + (c.units ?? 0)
  const enoughSample = c.hasClicks
    ? (c.clicks ?? 0) >= minClicksThreshold
    : (c.impressions ?? 0) >= minImpressionsThreshold

  if (!hasRev) {
    if (c.spend >= zeroOrderSpendThreshold && !c.hasRevenue && !c.hasClicks) {
      return { action: 'Monitor (No Attribution)', color: '#94a3b8', reason: 'Channel reports spend without revenue attribution' }
    }
    if ((c.clicks ?? 0) >= minClicksThreshold && (c.cpc ?? 0) > 40) {
      return { action: 'Optimise', color: '#facc15', reason: `High CPC ₹${Math.round(c.cpc)} (no revenue column to verify ROAS)` }
    }
    return { action: 'Monitor (Traffic Only)', color: '#38bdf8', reason: 'Reports Spend & Clicks only — verify Vendor Central sales separately' }
  }

  if (convCount === 0 && c.spend >= zeroOrderSpendThreshold && enoughSample) {
    return { action: 'Pause', color: '#f87171', reason: `₹${Math.round(c.spend).toLocaleString('en-IN')} spent with 0 orders/units` }
  }
  if (c.roas >= targetRoas * 1.15 && (c.spendSharePct ?? 0) < 60) {
    return { action: 'Scale', color: '#4ade80', reason: `ROAS ${c.roas.toFixed(2)}x >> ${targetRoas}x target with scale headroom` }
  }
  if (c.roas >= targetRoas * 0.92) {
    return { action: 'Maintain', color: '#38bdf8', reason: `ROAS ${c.roas.toFixed(2)}x healthy near ${targetRoas}x target` }
  }
  if (c.roas < breakEvenRoas && enoughSample) {
    return { action: 'Pause', color: '#f87171', reason: `ROAS ${c.roas.toFixed(2)}x < ${breakEvenRoas.toFixed(1)}x break-even after min sample` }
  }
  return {
    action: 'Optimise',
    color: '#facc15',
    reason: c.roas < breakEvenRoas
      ? `Below break-even (${c.roas.toFixed(2)}x) on low volume — trim bids / refine targeting`
      : `ROAS ${c.roas.toFixed(2)}x between break-even (${breakEvenRoas.toFixed(1)}x) and ${targetRoas}x target`,
  }
}

export function recommendReallocation(platformRows = [], config = {}) {
  const cfg = resolveAdsConfig(config)
  const measured = platformRows.filter(p => p.hasRevenue && p.roas != null && p.spend > 0)
  if (measured.length < 2) return []

  const winners = measured.filter(p => p.roas >= cfg.targetRoas).sort((a, b) => b.roas - a.roas)
  const laggards = measured.filter(p => p.roas < cfg.breakEvenRoas).sort((a, b) => a.roas - b.roas)
  if (!winners.length || !laggards.length) return []

  const recs = []
  const topWinner = winners[0]
  for (const lag of laggards) {
    const shiftSpend = Math.round(lag.spend * 0.25)
    if (shiftSpend <= 0) continue
    const expectedGain = Math.round(shiftSpend * (topWinner.roas - lag.roas))
    recs.push({
      from: lag.key,
      to: topWinner.key,
      shiftSpend,
      fromRoas: lag.roas,
      toRoas: topWinner.roas,
      expectedRevLift: Math.max(0, expectedGain),
    })
  }
  return recs
}

function computeKeywordBidAndSpendPlan(k, status, cfg) {
  const curSpend = Math.round(k.spend ?? 0)
  const curRev = k.adRevenue ?? 0
  const cpm = k.cpm ?? null
  const roas = k.roas ?? 0
  const conv = (k.orders ?? 0) + (k.units ?? 0)
  const atc = k.addToCarts ?? 0

  if (status === 'Negative / Pause') {
    return {
      suggestedSpend: 0,
      spendDelta: -curSpend,
      suggestedCpm: cpm != null ? 0 : null,
      bidActionNote: `Pause keyword & negate exact (saves ₹${curSpend.toLocaleString('en-IN')})`,
    }
  }
  if (status === 'Scale') {
    const suggestedSpend = Math.max(curSpend + 100, Math.round(curSpend * 1.25))
    const maxAffordableCpm = cpm != null ? Math.round(Math.min(cpm * 1.15, Math.max(cpm, cpm * (roas / cfg.targetRoas)))) : null
    return {
      suggestedSpend,
      spendDelta: suggestedSpend - curSpend,
      suggestedCpm: maxAffordableCpm,
      bidActionNote: maxAffordableCpm != null
        ? `Scale +25% spend · raise CPM bid to ₹${maxAffordableCpm} for extra sales`
        : 'Scale +25% spend to grow high-ROAS conversions',
    }
  }
  if (status === 'Keep') {
    const suggestedSpend = curSpend
    const targetCpm = cpm != null ? Math.max(25, Math.round(cpm * Math.min(1, roas / cfg.targetRoas))) : null
    return {
      suggestedSpend,
      spendDelta: 0,
      suggestedCpm: targetCpm,
      bidActionNote: targetCpm != null ? `Hold spend · fine-tune CPM to ₹${targetCpm} to lock ${cfg.targetRoas}x` : 'Hold spend & bid',
    }
  }
  if (status === 'Test') {
    if (conv > 0 && curRev > 0) {
      // Early converter (e.g. 4.06x on low impr): cap CPM at 5x ROAS level and allocate controlled test budget
      const targetCpm = cpm != null ? Math.max(25, Math.round(cpm * Math.min(1.05, roas / cfg.targetRoas))) : null
      const suggestedSpend = Math.max(curSpend, Math.min(Math.max(350, curSpend), Math.round((curRev / cfg.targetRoas) * 1.25)))
      return {
        suggestedSpend,
        spendDelta: suggestedSpend - curSpend,
        suggestedCpm: targetCpm,
        bidActionNote: targetCpm != null
          ? `Early converter (${conv}u) — cap CPM at ₹${targetCpm} to lift ${roas.toFixed(2)}x → ${cfg.targetRoas}x`
          : `Early converter (${conv}u) — validate up to ₹${suggestedSpend}`,
      }
    }
    if (cpm != null && cpm > 600) {
      const capCpm = Math.min(400, Math.round(cpm * 0.45))
      const suggestedSpend = atc > 0 ? Math.max(curSpend, 350) : Math.min(300, Math.max(curSpend, 250))
      return {
        suggestedSpend,
        spendDelta: suggestedSpend - curSpend,
        suggestedCpm: capCpm,
        bidActionNote: `Overpriced CPM (₹${Math.round(cpm)}) — cap CPM ≤ ₹${capCpm}, stop if 0u at ₹${cfg.zeroOrderSpendThreshold}`,
      }
    }
    const targetCpm = cpm != null ? Math.max(25, Math.round(cpm * 0.9)) : null
    const suggestedSpend = atc > 0 ? Math.max(curSpend + 100, 350) : Math.min(350, Math.max(curSpend, 200))
    return {
      suggestedSpend,
      spendDelta: suggestedSpend - curSpend,
      suggestedCpm: targetCpm,
      bidActionNote: atc > 0
        ? `Test up to ₹${suggestedSpend} (${atc} ATC) · cap CPM ≤ ₹${targetCpm ?? '—'}`
        : `Cap test at ₹${suggestedSpend}; pause if 0 units at ₹${cfg.zeroOrderSpendThreshold}`,
    }
  }

  // Optimise
  if (curRev > 0) {
    const target5xSpend = Math.round(curRev / cfg.targetRoas)
    const suggestedSpend = Math.max(100, Math.min(curSpend, target5xSpend))
    const targetCpm = cpm != null ? Math.max(25, Math.round(cpm * Math.max(0.25, roas / cfg.targetRoas))) : null
    return {
      suggestedSpend,
      spendDelta: suggestedSpend - curSpend,
      suggestedCpm: targetCpm,
      bidActionNote: targetCpm != null
        ? `Cut spend to ₹${suggestedSpend.toLocaleString('en-IN')} · cap CPM ₹${targetCpm} (now ₹${Math.round(cpm)}) for ${cfg.targetRoas}x ROAS`
        : `Trim spend to ₹${suggestedSpend.toLocaleString('en-IN')} for ${cfg.targetRoas}x ROAS`,
    }
  }

  const reducedSpend = Math.round(curSpend * 0.5)
  const capCpm = cpm != null ? Math.max(25, Math.round(cpm * 0.7)) : null
  return {
    suggestedSpend: reducedSpend,
    spendDelta: reducedSpend - curSpend,
    suggestedCpm: capCpm,
    bidActionNote: capCpm != null
      ? `${atc} ATC / 0 units — cut spend -50% & cap CPM ₹${capCpm}, verify price/stock`
      : `${atc} ATC / 0 units — cut spend -50% & verify shelf price`,
  }
}

export function classifyKeyword(k, config = {}) {
  const cfg = resolveAdsConfig(config)
  const { targetRoas, breakEvenRoas, zeroOrderSpendThreshold, minImpressionsThreshold } = cfg
  const conv = (k.orders ?? 0) + (k.units ?? 0)
  const roas = k.roas ?? 0
  const impr = k.impressions ?? 0
  const atc = k.addToCarts ?? 0

  let base
  if (conv === 0 && k.spend >= zeroOrderSpendThreshold) {
    base = {
      status: 'Negative / Pause',
      color: '#f87171',
      bidDirection: 'Reduce / Negate',
      reason: `₹${Math.round(k.spend)} spent, 0 units sold (${impr} impr, ${atc} ATC)`,
    }
  } else if (roas >= targetRoas && (k.spendSharePct ?? 0) < 25) {
    base = {
      status: 'Scale',
      color: '#4ade80',
      bidDirection: 'Increase CPM/Bid (+10–15%)',
      reason: `High ROAS ${roas.toFixed(2)}x (≥ ${targetRoas}x) at low ${k.spendSharePct?.toFixed(1) ?? 0}% share`,
    }
  } else if (roas >= targetRoas * 0.9) {
    base = {
      status: 'Keep',
      color: '#38bdf8',
      bidDirection: 'Hold',
      reason: `Profitable core term at ${roas.toFixed(2)}x ROAS`,
    }
  } else if (impr < minImpressionsThreshold && (atc > 0 || (k.atcRate ?? 0) >= 0.8)) {
    base = {
      status: 'Test',
      color: '#c084fc',
      bidDirection: 'Increase Slightly (+5%)',
      reason: `Early intent signal (${(k.atcRate ?? 0).toFixed(2)}% ATC rate) — needs more impressions`,
    }
  } else if (roas > 0 && roas < breakEvenRoas && impr >= minImpressionsThreshold) {
    base = {
      status: 'Optimise',
      color: '#facc15',
      bidDirection: 'Reduce CPM (-15–20%)',
      reason: `High traffic (${impr} impr, ${atc} ATC) converting at ${roas.toFixed(2)}x < ${breakEvenRoas.toFixed(1)}x break-even`,
    }
  } else if (impr >= minImpressionsThreshold && atc > 0 && conv === 0) {
    base = {
      status: 'Optimise',
      color: '#facc15',
      bidDirection: 'Reduce CPM (-10%) & Check PDP Price',
      reason: `${atc} ATCs without purchase — check shelf price vs competitors`,
    }
  } else {
    const isTest = impr < minImpressionsThreshold
    base = {
      status: isTest ? 'Test' : 'Optimise',
      color: isTest ? '#c084fc' : '#facc15',
      bidDirection: isTest ? ((k.cpm ?? 0) > 600 ? 'Cap High CPM' : 'Hold & Gather Data') : 'Reduce (-10%)',
      reason: `ROAS ${roas.toFixed(2)}x on ${impr} impressions`,
    }
  }

  return {
    ...base,
    ...computeKeywordBidAndSpendPlan(k, base.status, cfg),
  }
}

export function deriveKeywordRecommendations(classifiedKeywords = [], config = {}) {
  const cfg = resolveAdsConfig(config)
  const existingSet = new Set(classifiedKeywords.map(k => k.keyword.toLowerCase().trim()))

  const winners = classifiedKeywords
    .filter(k => (k.roas ?? 0) >= cfg.targetRoas && ((k.units ?? 0) + (k.orders ?? 0)) > 0)
    .sort((a, b) => (b.adRevenue ?? 0) - (a.adRevenue ?? 0))

  const nearWinners = classifiedKeywords
    .filter(k => (k.roas ?? 0) >= cfg.breakEvenRoas && (k.roas ?? 0) < cfg.targetRoas && ((k.units ?? 0) + (k.orders ?? 0)) > 0)
    .sort((a, b) => (b.adRevenue ?? 0) - (a.adRevenue ?? 0))

  const negatives = classifiedKeywords
    .filter(k => k.status === 'Negative / Pause' || ((k.units ?? 0) === 0 && (k.orders ?? 0) === 0 && k.spend >= cfg.zeroOrderSpendThreshold))
    .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0))
    .slice(0, 15)

  const dataBacked = []
  const ideasToTest = []
  const seenIdeas = new Set()

  const addIdea = (keyword, basis, action) => {
    const norm = keyword.toLowerCase().trim()
    if (!norm || existingSet.has(norm) || seenIdeas.has(norm)) return
    seenIdeas.add(norm)
    ideasToTest.push({
      keyword: keyword.trim(),
      source: 'Idea to test (not validated by data)',
      basis,
      action,
    })
  }

  // Derive Data-backed variations strictly from observed top converters
  for (const w of winners.slice(0, 8)) {
    const base = w.keyword.trim()
    const channel = w.channelLabel || `${w.platform} ${w.accountType}`.trim()
    const campaignName = w.campaignName || (Array.isArray(w.campaignNames) ? w.campaignNames[0] : '') || '—'
    const campaignListText = w.campaignListText || campaignName
    dataBacked.push({
      keyword: base,
      channel,
      campaignName,
      campaignListText,
      roas: w.roas,
      spend: w.spend,
      adRevenue: w.adRevenue,
      units: w.units ?? 0,
      source: 'Data-backed',
      basis: `${w.roas.toFixed(2)}x ROAS · ₹${Math.round(w.adRevenue)} rev on ₹${Math.round(w.spend)} spend (${channel} · ${campaignName})`,
      action: `Scale daily budget & lock exact-match bid`,
    })
    if (!/cold pressed|wood pressed|chekku/i.test(base) && /groundnut|sesame|gingelly|mustard|coconut|sunflower|oil/i.test(base)) {
      addIdea(
        `cold pressed ${base}`,
        `High-intent purity modifier off winning "${base}" (${w.roas.toFixed(2)}x ROAS)`,
        'Test exact match with starter CPM cap',
      )
    }
    if (!/\b1\s*l|\b500\s*ml|\b2\s*l|\b5\s*l/i.test(base) && /oil/i.test(base)) {
      addIdea(
        `${base} 1 ltr`,
        `Pack-size qualifier off winning "${base}" (${w.roas.toFixed(2)}x ROAS)`,
        'Test on high-AOV 1L pouch/bottle SKUs',
      )
    }
  }

  // Build ROAS Improvement Playbook from high-spend terms currently below Target ROAS
  const underperformers = classifiedKeywords
    .filter(k => (k.spend ?? 0) >= cfg.zeroOrderSpendThreshold && (k.roas ?? 0) < cfg.targetRoas)
    .map(k => {
      const spendExcess = Math.max(0, (k.spend ?? 0) - ((k.adRevenue ?? 0) / cfg.targetRoas))
      const targetCpm = k.cpm && k.cpm > 0 ? Math.max(10, Math.round(k.cpm * ((k.roas ?? 0) / cfg.targetRoas))) : null
      return { ...k, spendExcess, targetCpm }
    })
    .sort((a, b) => b.spendExcess - a.spendExcess)

  const roasImprovement = underperformers.slice(0, 12).map(k => {
    const base = k.keyword.trim()
    const channel = k.channelLabel || `${k.platform} ${k.accountType}`.trim()
    const words = base.toLowerCase().split(/\s+/).filter(w => w.length > 2 && w !== 'oil')
    const matchedWinner = [...winners, ...nearWinners].find(w =>
      w.keyword.toLowerCase() !== base.toLowerCase() &&
      (!w.channelLabel || !channel || w.channelLabel === channel) &&
      (words.length > 0 ? words.some(tok => w.keyword.toLowerCase().includes(tok)) : w.keyword.toLowerCase().includes('oil'))
    )

    let suggestedKeyword = null
    let suggestionSource = 'Idea to test (not validated by data)'
    if (matchedWinner) {
      suggestedKeyword = matchedWinner.keyword
      suggestionSource = `Data-backed (${matchedWinner.roas.toFixed(2)}x ROAS)`
    } else if (/^oil$|^cooking oil$/i.test(base)) {
      suggestedKeyword = 'cold pressed groundnut oil 1l'
      addIdea(suggestedKeyword, `High-intent replacement for broad leaky "${base}" (${k.roas.toFixed(2)}x ROAS)`, 'Run exact match instead of generic head term')
    } else if (!/cold pressed|wood pressed|chekku/i.test(base) && /oil/i.test(base)) {
      suggestedKeyword = `cold pressed ${base}`
      addIdea(suggestedKeyword, `Intent-narrowing replacement for "${base}" (${k.roas.toFixed(2)}x ROAS on ₹${Math.round(k.spend)})`, 'Shift 30–50% budget from broad term to long-tail exact')
    } else {
      suggestedKeyword = `${base} bottle`
      addIdea(suggestedKeyword, `SKU-format refinement for "${base}" (${k.roas.toFixed(2)}x ROAS)`, 'Test exact match on primary SKU format')
    }

    const cpmNote = k.targetCpm && k.cpm
      ? `Cap CPM to ₹${k.targetCpm} (now ₹${Math.round(k.cpm)})`
      : 'Reduce bid -20% to -30%'
    const action = (k.units ?? 0) === 0 && (k.orders ?? 0) === 0
      ? `Pause/Negative on ${channel} (₹${Math.round(k.spend)}, 0 units); test "${suggestedKeyword}"`
      : `${cpmNote}; reallocate ₹${Math.round(k.spendExcess)} excess into "${suggestedKeyword}"`

    const campaignName = k.campaignName || (Array.isArray(k.campaignNames) ? k.campaignNames[0] : '') || '—'
    const campaignListText = k.campaignListText || campaignName
    const matchedWinnerCampaign = matchedWinner?.campaignName || matchedWinner?.campaignListText || null

    return {
      keyword: base,
      channel,
      campaignName,
      campaignListText,
      matchedWinnerCampaign,
      platform: k.platform,
      accountType: k.accountType,
      spend: k.spend,
      adRevenue: k.adRevenue,
      roas: k.roas,
      cpm: k.cpm,
      targetCpm: k.targetCpm,
      spendExcess: Math.round(k.spendExcess),
      suggestedKeyword,
      suggestionSource,
      source: 'Data-backed',
      basis: `${k.roas.toFixed(2)}x ROAS · ₹${Math.round(k.spend)} spend → ₹${Math.round(k.adRevenue)} rev (${k.units ?? 0}u, ${k.impressions ? `${k.impressions} impr` : '0 impr'})`,
      action,
    }
  })

  // Category & brand discovery tests (strictly labelled non-validated ideas to test)
  const domainSeeds = [
    { kw: 'wood pressed groundnut oil', basis: 'High-intent cold/wood-pressed modifier for top edible-oil category' },
    { kw: 'chekku groundnut oil', basis: 'Regional South-India high-intent query (high conversion potential)' },
    { kw: 'cold pressed sesame oil 1 ltr', basis: 'High-AOV 1L variant for gingelly/sesame segment' },
    { kw: 'kachi ghani mustard oil 1l', basis: 'High-intent mustard oil pack-size variant' },
    { kw: 'virgin coconut oil cold pressed', basis: 'Specific quality modifier vs broad coconut oil terms' },
    { kw: 'groundnut oil cooking spray', basis: 'Niche format term matching Aara spray SKU (low competition)' },
    { kw: 'gems gold groundnut oil', basis: 'Brand-defense exact term to capture branded search' },
    { kw: 'aara cold pressed oil', basis: 'Parent brand search capture (exact match)' },
  ]
  for (const s of domainSeeds) {
    if (ideasToTest.length >= 12) break
    addIdea(s.kw, s.basis, 'Low-budget exact test (pause if 0 units after ₹500)')
  }

  return { dataBacked, roasImprovement, ideasToTest, negatives }
}

export function computeWastedSpendAndOpportunities(campaigns = [], keywords = [], platformRows = [], config = {}) {
  const cfg = resolveAdsConfig(config)
  const measuredCampaigns = campaigns.filter(c => c.hasRevenue)

  let zeroConvSpend = 0
  let subBreakevenSpend = 0
  let totalMeasuredSpend = 0
  let totalMeasuredRev = 0

  for (const c of measuredCampaigns) {
    totalMeasuredSpend += c.spend
    totalMeasuredRev += c.adRevenue ?? 0
    const conv = (c.orders ?? 0) + (c.units ?? 0)
    if (conv === 0) zeroConvSpend += c.spend
    else if ((c.roas ?? 0) < cfg.breakEvenRoas) subBreakevenSpend += c.spend
  }

  const roas5RevenueGap = Math.max(0, totalMeasuredSpend * cfg.targetRoas - totalMeasuredRev)

  // Ranked Top 10 Savings (cut waste from zero-conv & sub-breakeven campaigns/keywords)
  const savingsPool = []
  for (const c of measuredCampaigns) {
    const conv = (c.orders ?? 0) + (c.units ?? 0)
    if (conv === 0 && c.spend >= cfg.zeroOrderSpendThreshold * 0.5) {
      savingsPool.push({
        type: 'Saving',
        entity: `${c.campaignName} (${c.platform} ${c.accountType})`,
        monthlyImpact: Math.round(c.spend),
        effort: 'Low',
        note: `Pause zero-conversion campaign (₹${Math.round(c.spend)} spent, 0 sales)`,
        spendSaved: c.spend,
        revLost: 0,
      })
    } else if ((c.roas ?? 0) > 0 && c.roas < cfg.breakEvenRoas && c.spend >= cfg.zeroOrderSpendThreshold) {
      const cutAmt = Math.round(c.spend * 0.5)
      savingsPool.push({
        type: 'Saving',
        entity: `${c.campaignName} (${c.platform} ${c.accountType})`,
        monthlyImpact: cutAmt,
        effort: 'Med',
        note: `Cut 50% of sub-breakeven spend (${c.roas.toFixed(2)}x ROAS vs ${cfg.breakEvenRoas.toFixed(1)}x BE)`,
        spendSaved: cutAmt,
        revLost: cutAmt * c.roas,
      })
    }
  }
  for (const k of keywords) {
    if ((k.units ?? 0) + (k.orders ?? 0) === 0 && k.spend >= cfg.zeroOrderSpendThreshold) {
      savingsPool.push({
        type: 'Saving',
        entity: `Keyword "${k.keyword}" (${k.platform} ${k.accountType})`,
        monthlyImpact: Math.round(k.spend),
        effort: 'Low',
        note: `Negate non-converting keyword (₹${Math.round(k.spend)} spend, 0 units)`,
        spendSaved: k.spend * 0.5, // conservative overlap discount vs campaign cut
        revLost: 0,
      })
    }
  }
  const topSavings = savingsPool.sort((a, b) => b.monthlyImpact - a.monthlyImpact).slice(0, 10)

  // Ranked Top 10 Growth (scale high-ROAS campaigns & keywords + platform shifts)
  const growthPool = []
  for (const c of measuredCampaigns) {
    if ((c.roas ?? 0) >= cfg.targetRoas && c.spend > 0) {
      const addSpend = Math.round(Math.max(1000, c.spend * 0.25))
      const expectedRev = Math.round(addSpend * c.roas)
      growthPool.push({
        type: 'Growth',
        entity: `${c.campaignName} (${c.platform} ${c.accountType})`,
        monthlyImpact: expectedRev,
        effort: 'Low',
        note: `Scale budget +25% (+₹${addSpend.toLocaleString('en-IN')}) at ${c.roas.toFixed(2)}x ROAS`,
        extraSpend: addSpend,
        extraRev: expectedRev,
      })
    }
  }
  for (const k of keywords) {
    if ((k.roas ?? 0) >= cfg.targetRoas * 1.1 && k.spend > 0) {
      const addSpend = Math.round(Math.max(500, k.spend * 0.3))
      growthPool.push({
        type: 'Growth',
        entity: `Scale KW "${k.keyword}" (${k.platform} ${k.accountType})`,
        monthlyImpact: Math.round(addSpend * k.roas),
        effort: 'Low',
        note: `Increase CPM/bid +15% on ${k.roas.toFixed(2)}x ROAS winner`,
        extraSpend: addSpend * 0.5,
        extraRev: Math.round(addSpend * k.roas * 0.5),
      })
    }
  }
  for (const r of recommendReallocation(platformRows, cfg)) {
    growthPool.push({
      type: 'Growth',
      entity: `Shift ₹${r.shiftSpend.toLocaleString('en-IN')} (${r.from} → ${r.to})`,
      monthlyImpact: r.expectedRevLift,
      effort: 'Med',
      note: `Move 25% of ${r.fromRoas.toFixed(2)}x channel spend into ${r.toRoas.toFixed(2)}x winner`,
      extraSpend: 0,
      extraRev: r.expectedRevLift,
    })
  }
  const topGrowth = growthPool.sort((a, b) => b.monthlyImpact - a.monthlyImpact).slice(0, 10)

  // Conservative projection avoiding double count: take top 5 non-overlapping savings & top 5 growth
  const netSavedSpend = Math.min(totalMeasuredSpend * 0.4, topSavings.slice(0, 5).reduce((s, x) => s + x.spendSaved, 0))
  const lostRevFromCuts = topSavings.slice(0, 5).reduce((s, x) => s + x.revLost, 0)
  const reinvestedRev = topGrowth.slice(0, 3).reduce((s, x) => s + x.extraRev, 0)
  const reinvestedSpend = topGrowth.slice(0, 3).reduce((s, x) => s + x.extraSpend, 0)

  const currentRoas = totalMeasuredSpend > 0 ? totalMeasuredRev / totalMeasuredSpend : null
  const projSpend = Math.max(1, totalMeasuredSpend - netSavedSpend + reinvestedSpend)
  const projRev = Math.max(0, totalMeasuredRev - lostRevFromCuts + reinvestedRev)
  const projectedRoas = currentRoas != null ? projRev / projSpend : null

  return {
    zeroConvSpend,
    subBreakevenSpend,
    roas5RevenueGap,
    topSavings,
    topGrowth,
    currentRoas,
    projectedRoas,
  }
}

export function evaluateAdsAlerts(currentMetrics, prevMetrics, campaigns = [], keywords = [], customAlerts = {}, config = {}) {
  const cfg = resolveAdsConfig({ ...config, alerts: { ...config.alerts, ...customAlerts } })
  const rules = cfg.alerts
  const alerts = []

  // 1. Portfolio ROAS below target
  if (currentMetrics.roas != null) {
    if (currentMetrics.roas < cfg.breakEvenRoas) {
      alerts.push({
        id: 'roas-breakeven',
        severity: 'critical',
        title: `Portfolio ROAS ${currentMetrics.roas.toFixed(2)}x is below Break-Even (${cfg.breakEvenRoas.toFixed(1)}x)`,
        detail: `Every ₹100 spent yields ₹${Math.round(currentMetrics.roas * 100)} revenue — cut zero-order spend immediately.`,
      })
    } else if (currentMetrics.roas < rules.roasBelow) {
      alerts.push({
        id: 'roas-target',
        severity: 'warning',
        title: `Portfolio ROAS ${currentMetrics.roas.toFixed(2)}x is below Target (${rules.roasBelow}x)`,
        detail: `Profitable above ${cfg.breakEvenRoas.toFixed(1)}x break-even but needs optimisation to cross ${rules.roasBelow}x.`,
      })
    }
  }

  // 2. ROAS drop > threshold vs previous period
  if (currentMetrics.roas != null && prevMetrics?.roas > 0) {
    const roasDrop = ((prevMetrics.roas - currentMetrics.roas) / prevMetrics.roas) * 100
    if (roasDrop > rules.roasDropPct) {
      alerts.push({
        id: 'roas-drop',
        severity: 'critical',
        title: `ROAS dropped ${roasDrop.toFixed(1)}% vs prior period (${prevMetrics.roas.toFixed(2)}x → ${currentMetrics.roas.toFixed(2)}x)`,
        detail: `Exceeds configured ${rules.roasDropPct}% drop threshold.`,
      })
    }
  }

  // 3. CPC rise > threshold vs previous period
  if (currentMetrics.cpc != null && prevMetrics?.cpc > 0) {
    const cpcRise = ((currentMetrics.cpc - prevMetrics.cpc) / prevMetrics.cpc) * 100
    if (cpcRise > rules.cpcRisePct) {
      alerts.push({
        id: 'cpc-rise',
        severity: 'warning',
        title: `CPC rose +${cpcRise.toFixed(1)}% (₹${prevMetrics.cpc.toFixed(1)} → ₹${currentMetrics.cpc.toFixed(1)})`,
        detail: `Exceeds +${rules.cpcRisePct}% inflation rule.`,
      })
    }
  }

  // 4. Conversion rate / ATC rate drop > threshold
  const curConv = currentMetrics.cvr ?? currentMetrics.atcRate
  const prevConv = prevMetrics?.cvr ?? prevMetrics?.atcRate
  if (curConv != null && prevConv > 0) {
    const drop = ((prevConv - curConv) / prevConv) * 100
    if (drop > rules.cvrDropPct) {
      alerts.push({
        id: 'cvr-drop',
        severity: 'warning',
        title: `${currentMetrics.cvr != null ? 'CVR' : 'ATC Rate'} fell -${drop.toFixed(1)}% (${prevConv.toFixed(2)}% → ${curConv.toFixed(2)}%)`,
        detail: `Exceeds -${rules.cvrDropPct}% conversion drop threshold.`,
      })
    }
  }

  // 5. High-spend zero-conversion campaigns / keywords
  const zeroOrderCamps = campaigns.filter(c => c.hasRevenue && (c.orders ?? 0) + (c.units ?? 0) === 0 && c.spend >= rules.zeroOrderSpend)
  const zeroOrderKws = keywords.filter(k => (k.orders ?? 0) + (k.units ?? 0) === 0 && k.spend >= rules.zeroOrderSpend)
  if (zeroOrderCamps.length > 0 || zeroOrderKws.length > 0) {
    const waste = zeroOrderCamps.reduce((s, c) => s + c.spend, 0)
    alerts.push({
      id: 'zero-orders',
      severity: 'critical',
      title: `${zeroOrderCamps.length} campaign(s) & ${zeroOrderKws.length} keyword(s) spent ≥₹${rules.zeroOrderSpend} with 0 conversions`,
      detail: `₹${Math.round(waste).toLocaleString('en-IN')} campaign spend yielded zero orders/units.`,
    })
  }

  // 6. Pacing alerts
  if (currentMetrics.pacingPct != null) {
    if (currentMetrics.pacingPct > rules.pacingHighPct) {
      alerts.push({
        id: 'pacing-high',
        severity: 'warning',
        title: `Budget pacing hot at ${currentMetrics.pacingPct.toFixed(0)}% (> ${rules.pacingHighPct}%)`,
        detail: 'Risk of early daily budget exhaustion on Instamart/Amazon.',
      })
    } else if (currentMetrics.pacingPct < rules.pacingLowPct && currentMetrics.spend > 0) {
      alerts.push({
        id: 'pacing-low',
        severity: 'warning',
        title: `Budget under-pacing at ${currentMetrics.pacingPct.toFixed(0)}% (< ${rules.pacingLowPct}%)`,
        detail: 'Low bid competitiveness or paused targeting limiting delivery.',
      })
    }
  }

  if (!alerts.length) {
    alerts.push({
      id: 'all-healthy',
      severity: 'healthy',
      title: 'All monitored Ads thresholds are within healthy bounds',
      detail: `ROAS, pacing, and waste checks clear under target ${rules.roasBelow}x.`,
    })
  }

  return alerts
}

export function buildConsultantSummary({ kpis, platforms, campaigns, waste, cfg }) {
  const a = kpis.active
  const cCur = kpis.cmpCurrent
  const cPrev = kpis.cmpPrev
  const d = kpis.deltas

  const observations = []
  if (a.roas != null) {
    observations.push(
      `Measured ROAS is ${a.roas.toFixed(2)}x (ACOS ${a.acos?.toFixed(1) ?? '—'}%) on ₹${Math.round(a.attributedSpend).toLocaleString('en-IN')} attributed spend vs ${cfg.targetRoas}x target and ${cfg.breakEvenRoas.toFixed(1)}x break-even.`,
    )
  }
  const topPlat = platforms[0]
  if (topPlat) {
    observations.push(
      `Top spender is ${topPlat.key} (₹${Math.round(topPlat.spend).toLocaleString('en-IN')}, ${topPlat.spendSharePct?.toFixed(1) ?? 0}% share${topPlat.roas != null ? `, ${topPlat.roas.toFixed(2)}x ROAS` : ', traffic-only'}).`,
    )
  }
  if (waste.zeroConvSpend > 0 || waste.subBreakevenSpend > 0) {
    observations.push(
      `Wasted & inefficient spend totals ₹${Math.round(waste.zeroConvSpend).toLocaleString('en-IN')} (zero-order) + ₹${Math.round(waste.subBreakevenSpend).toLocaleString('en-IN')} (sub-breakeven); shifting top opportunities lifts projected ROAS from ${waste.currentRoas?.toFixed(2) ?? '—'}x → ${waste.projectedRoas?.toFixed(2) ?? '—'}x.`,
    )
  }

  const changedSummary = []
  if (cPrev.spend > 0) {
    if (d.spend != null) changedSummary.push(`Period spend ${d.spend >= 0 ? 'increased' : 'decreased'} ${Math.abs(d.spend).toFixed(1)}% (₹${Math.round(cPrev.spend).toLocaleString('en-IN')} → ₹${Math.round(cCur.spend).toLocaleString('en-IN')}).`)
    if (d.roas != null) changedSummary.push(`ROAS moved ${d.roas >= 0 ? '+' : ''}${d.roas.toFixed(1)}% (${cPrev.roas?.toFixed(2) ?? '—'}x → ${cCur.roas?.toFixed(2) ?? '—'}x) driven by ${cCur.cpm != null && cPrev.cpm != null ? `CPM moving ₹${Math.round(cPrev.cpm)} → ₹${Math.round(cCur.cpm)}` : 'channel mix shift'}.`)
  } else {
    changedSummary.push('No prior comparison window has activity under the current filters — widen dates or switch to All periods to inspect trend drivers.')
  }

  const nextWeekPlan = [
    ...waste.topSavings.slice(0, 2).map(s => `[Cut Waste] ${s.entity}: ${s.note} (~₹${s.monthlyImpact.toLocaleString('en-IN')}/mo saved)`),
    ...waste.topGrowth.slice(0, 2).map(g => `[Scale Winner] ${g.entity}: ${g.note} (~₹${g.monthlyImpact.toLocaleString('en-IN')}/mo upside)`),
  ]

  const dataGaps = [
    'Ads - Amazon Vendor maps Campaign budget amount → Total Spend and Total cost → Ad Revenue per sheet setup; Impressions, Orders, Units, and Search Terms are not exported (ROAS & ACOS compute directly from those columns).',
    'Ads - Blinkit Seller/Vendor PRODUCT_LISTING & PRODUCT_RECOMMENDATION report Impressions, CPM, Direct/Indirect ATC, Quantities Sold (Units), Direct/Indirect Sales, and New Users Acquired — Clicks, CTR, CPC, Orders, and ₹ Budget are absent.',
    'Ads - Blinkit Seller BRAND_BOOSTER contains only 2 historical rows (Jul 2026) with Impressions, Reach, Unique Clicks, CTR, and Spend — zero sales/conversion attribution.',
    'Ads - Instamart reports Monthly campaign totals (no daily rows or keyword text); TOTAL_ATTRIBUTED_USER_COUNT is NA on 167/168 rows; Blinkit & Amazon lack explicit SKU/ASIN columns.',
    `Pause-threshold checks evaluate Clicks >= ${cfg.minClicksThreshold} on Instamart/Amazon/Brand Booster, and Impressions >= ${cfg.minImpressionsThreshold} + ATC/Units on Blinkit.`,
  ]

  return {
    observations,
    changedSummary,
    nextWeekPlan,
    dataGaps,
    campaignCount: campaigns.length,
  }
}

export function buildPlatformOverviewWithRca(platforms = [], campaigns = [], keywords = [], config = {}) {
  const cfg = resolveAdsConfig(config)
  const campByChan = new Map()
  for (const c of campaigns || []) {
    const ch = c.channelLabel || `${c.platform} ${c.accountType}`.trim()
    if (!campByChan.has(ch)) campByChan.set(ch, [])
    campByChan.get(ch).push(c)
  }
  const kwByChan = new Map()
  for (const k of keywords || []) {
    const ch = k.channelLabel || `${k.platform} ${k.accountType}`.trim()
    if (!kwByChan.has(ch)) kwByChan.set(ch, [])
    kwByChan.get(ch).push(k)
  }

  return (platforms || []).map(p => {
    const chanCamps = campByChan.get(p.key) || []
    const chanKws = kwByChan.get(p.key) || []
    const zeroSpend = chanCamps
      .filter(c => c.hasRevenue && (c.orders ?? 0) + (c.units ?? 0) === 0 && (c.adRevenue ?? 0) === 0 && c.spend > 0)
      .reduce((s, c) => s + c.spend, 0)
    const subBeSpend = chanCamps
      .filter(c => c.roas != null && c.roas > 0 && c.roas < cfg.breakEvenRoas)
      .reduce((s, c) => s + c.spend, 0)
    const worstCamp = [...chanCamps]
      .filter(c => c.spend > 0 && (c.roas == null || c.roas < cfg.targetRoas))
      .sort((a, b) => (a.roas ?? 99) - (b.roas ?? 99) || b.spend - a.spend)[0]
    const bestCamp = [...chanCamps]
      .filter(c => (c.roas ?? 0) >= cfg.breakEvenRoas && c.spend > 0)
      .sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0) || (b.adRevenue ?? 0) - (a.adRevenue ?? 0))[0]
    const worstKw = [...chanKws]
      .filter(k => (k.roas ?? 0) < cfg.breakEvenRoas && k.spend >= cfg.zeroOrderSpendThreshold)
      .sort((a, b) => b.spend - a.spend)[0]

    const revGapTo5x = (p.hasRevenue && p.spend > 0)
      ? Math.max(0, Math.round(p.spend * cfg.targetRoas - (p.adRevenue ?? 0)))
      : 0

    let status = 'Healthy'
    let statusColor = '#4ade80'
    let rca = ''
    let suggestion = ''

    if (!p.hasRevenue || p.roas == null) {
      status = 'No Attribution'
      statusColor = '#94a3b8'
      rca = `Traffic-only format (${Math.round(p.spend).toLocaleString('en-IN')} spent, no revenue column in sheet)`
      suggestion = p.clicks ? `Monitor CPC (₹${p.cpc?.toFixed(1) ?? '—'}) & shift awareness spend if conversions aren't measurable` : 'Track branded search lift alongside listing ads'
    } else if (p.roas >= cfg.targetRoas) {
      status = 'Scale Winner'
      statusColor = '#4ade80'
      const shareNote = (p.shareGapPct ?? 0) >= 2 ? ` · Under-invested (+${p.shareGapPct.toFixed(1)}% rev vs spend share)` : ''
      rca = `Exceeds ${cfg.targetRoas}x target (${p.roas.toFixed(2)}x ROAS)${shareNote}${bestCamp ? ` · Top driver: ${bestCamp.campaignName}` : ''}`
      const addSpend = Math.round(Math.max(500, p.spend * 0.25))
      suggestion = `Scale budget +25% (+₹${addSpend.toLocaleString('en-IN')}) on ${bestCamp?.campaignName || p.key} (+₹${Math.round(addSpend * p.roas).toLocaleString('en-IN')} est. rev)`
    } else if (p.roas >= cfg.breakEvenRoas) {
      status = 'Optimise to 5x'
      statusColor = '#facc15'
      rca = `Profitable (${p.roas.toFixed(2)}x ≥ ${cfg.breakEvenRoas.toFixed(1)}x BE) but ₹${revGapTo5x.toLocaleString('en-IN')} below 5x target${worstCamp ? ` · Drag: ${worstCamp.campaignName} (${worstCamp.roas?.toFixed(2) ?? '0'}x)` : ''}`
      suggestion = `Trim bids -15% on ${worstCamp?.campaignName || 'sub-5x campaigns'}${bestCamp ? ` & shift to ${bestCamp.campaignName} (${bestCamp.roas.toFixed(2)}x)` : ''}${worstKw ? `; cap "${worstKw.keyword}" CPM` : ''}`
    } else {
      status = 'Critical Bleed'
      statusColor = '#f87171'
      const wasteNote = zeroSpend >= cfg.zeroOrderSpendThreshold ? `₹${Math.round(zeroSpend).toLocaleString('en-IN')} zero-sale spend` : `₹${Math.round(subBeSpend).toLocaleString('en-IN')} sub-BE spend`
      rca = `ROAS ${p.roas.toFixed(2)}x < ${cfg.breakEvenRoas.toFixed(1)}x BE (${wasteNote})${worstCamp ? ` · Bleeder: ${worstCamp.campaignName} (${worstCamp.roas?.toFixed(2) ?? '0'}x)` : ''}`
      const cpmFix = p.cpm ? `cap CPM to ₹${Math.max(20, Math.round(p.cpm * (p.roas / cfg.targetRoas)))} (now ₹${Math.round(p.cpm)})` : `cut CPC -20% (now ₹${p.cpc?.toFixed(1) ?? '—'})`
      suggestion = `Cut ₹${Math.round(zeroSpend || subBeSpend * 0.5).toLocaleString('en-IN')} in ${worstCamp?.campaignName || 'bleeding campaigns'}; ${cpmFix}${worstKw ? `; pause KW "${worstKw.keyword}"` : ''}`
    }

    return {
      ...p,
      status,
      statusColor,
      revGapTo5x,
      zeroSpend,
      rca,
      suggestion,
    }
  })
}

function buildPeriodPairComparison(rows = [], periodSpec = 'date', prevKey = '', curKey = '', cfg = {}) {
  if (!prevKey || !curKey) return null
  const opts = typeof periodSpec === 'string'
    ? {
        getKey: r => r[periodSpec],
        splitByAdType: periodSpec === 'date',
        periodGranularity: periodSpec === 'date' ? 'Daily' : 'Monthly',
      }
    : periodSpec
  const { getKey, splitByAdType, periodGranularity } = opts
  const prevRows = rows.filter(r => getKey(r) === prevKey)
  const curRows = rows.filter(r => getKey(r) === curKey)

  const prevTotAgg = createEmptyAgg()
  const curTotAgg = createEmptyAgg()
  for (const r of prevRows) addRowToAgg(prevTotAgg, r)
  for (const r of curRows) addRowToAgg(curTotAgg, r)

  const prevSum = computeMetricsFromTotals(prevTotAgg)
  const curSum = computeMetricsFromTotals(curTotAgg)

  const pairMap = new Map()
  const campPairMap = new Map()

  const feedRows = (list, side) => {
    for (const r of list) {
      const ch = r.channel_label || `${r.platform} ${r.account_type}`.trim()
      const rowKey = splitByAdType ? `${ch}|${r.ad_type_detail || 'ALL'}` : ch
      let entry = pairMap.get(rowKey)
      if (!entry) {
        entry = {
          key: rowKey,
          channelLabel: ch,
          platform: r.platform,
          accountType: r.account_type,
          adType: splitByAdType ? (r.ad_type_detail || 'ALL') : 'ALL FORMATS',
          prevAgg: createEmptyAgg(),
          curAgg: createEmptyAgg(),
        }
        pairMap.set(rowKey, entry)
      }
      addRowToAgg(entry[`${side}Agg`], r)

      if (r.campaign_name || r.campaign_id) {
        const cKey = `${ch}|${r.campaign_id || r.campaign_name}`
        let ce = campPairMap.get(cKey)
        if (!ce) {
          ce = {
            key: cKey,
            channelLabel: ch,
            adType: r.ad_type_detail || '',
            campaignName: r.campaign_name || r.campaign_id,
            prevAgg: createEmptyAgg(),
            curAgg: createEmptyAgg(),
          }
          campPairMap.set(cKey, ce)
        }
        addRowToAgg(ce[`${side}Agg`], r)
      }
    }
  }

  feedRows(prevRows, 'prev')
  feedRows(curRows, 'cur')

  const campPairs = [...campPairMap.values()].map(ce => {
    const pm = computeMetricsFromTotals(ce.prevAgg)
    const cm = computeMetricsFromTotals(ce.curAgg)
    const revDelta = (cm.adRevenue ?? 0) - (pm.adRevenue ?? 0)
    const spendDelta = cm.spend - pm.spend
    const roasDelta = (cm.roas != null && pm.roas != null) ? cm.roas - pm.roas : null
    const revChangePct = pctDelta(cm.adRevenue ?? 0, pm.adRevenue ?? 0)
    const spendChangePct = pctDelta(cm.spend, pm.spend)

    let rca = 'Steady vs prior period'
    let suggestion = 'Maintain bid & daily budget'
    if (revDelta < 0 || (roasDelta != null && roasDelta < -0.3)) {
      if (pm.cpm && cm.cpm && cm.cpm > pm.cpm * 1.15) {
        rca = `CPM rose +${Math.round(((cm.cpm - pm.cpm) / pm.cpm) * 100)}% (₹${Math.round(pm.cpm)} → ₹${Math.round(cm.cpm)})`
        suggestion = `Cap CPM back near ₹${Math.round(pm.cpm)} & review high-cost placements`
      } else if (pm.impressions > 0 && cm.impressions != null && cm.impressions < pm.impressions * 0.8) {
        rca = `Impressions dropped ${Math.round(((cm.impressions - pm.impressions) / pm.impressions) * 100)}% (delivery/budget cap)`
        suggestion = 'Check budget exhaustion or competitor outbid on core terms'
      } else if (cm.spend >= cfg.zeroOrderSpendThreshold && (cm.orders ?? 0) + (cm.units ?? 0) === 0) {
        rca = `₹${Math.round(cm.spend)} spent with 0 conversions on ${curKey}`
        suggestion = 'Pause campaign or shift budget into exact-match winners'
      } else {
        rca = `Rev ${revDelta >= 0 ? '+' : '-'}₹${Math.round(Math.abs(revDelta)).toLocaleString('en-IN')}${roasDelta != null ? ` · ROAS ${roasDelta >= 0 ? '+' : ''}${roasDelta.toFixed(2)}x` : ''}`
        suggestion = (cm.roas != null && cm.roas < cfg.breakEvenRoas) ? 'Reduce bid -20% & pause zero-unit terms' : 'Boost offer/Buy-Box visibility & bid on proven SKUs'
      }
    } else if (revDelta > 0) {
      rca = `Rev +₹${Math.round(revDelta).toLocaleString('en-IN')}${roasDelta != null ? ` (${roasDelta >= 0 ? '+' : ''}${roasDelta.toFixed(2)}x ROAS)` : ''}`
      suggestion = (cm.roas ?? 0) >= cfg.targetRoas ? 'Scale daily budget +20% while ROAS > 5x' : 'Keep bid steady and protect ROAS efficiency'
    }

    return {
      key: ce.key,
      channelLabel: ce.channelLabel,
      adType: ce.adType,
      campaignName: ce.campaignName,
      prevSpend: pm.spend,
      curSpend: cm.spend,
      spendDelta,
      spendChangePct,
      prevRev: pm.adRevenue ?? 0,
      curRev: cm.adRevenue ?? 0,
      revDelta,
      revChangePct,
      prevRoas: pm.roas,
      curRoas: cm.roas,
      roasDelta,
      prevUnits: (pm.units ?? 0) + (pm.orders ?? 0),
      curUnits: (cm.units ?? 0) + (cm.orders ?? 0),
      rca,
      suggestion,
    }
  })

  const segments = [...pairMap.values()].map(e => {
    const pm = computeMetricsFromTotals(e.prevAgg)
    const cm = computeMetricsFromTotals(e.curAgg)
    const spendDelta = cm.spend - pm.spend
    const revDelta = (cm.adRevenue ?? 0) - (pm.adRevenue ?? 0)
    const roasDelta = (cm.roas != null && pm.roas != null) ? cm.roas - pm.roas : null
    const spendChangePct = pctDelta(cm.spend, pm.spend)
    const revChangePct = pctDelta(cm.adRevenue ?? 0, pm.adRevenue ?? 0)
    const achievedRevPct = (pm.adRevenue ?? 0) > 0 ? ((cm.adRevenue ?? 0) / pm.adRevenue) * 100 : ((cm.adRevenue ?? 0) > 0 ? 100 : 0)

    const segCamps = campPairs.filter(cp => cp.channelLabel === e.channelLabel && (!splitByAdType || cp.adType === e.adType))
    const worstCamp = [...segCamps].filter(c => c.revDelta < 0).sort((a, b) => a.revDelta - b.revDelta)[0]
    const bestCamp = [...segCamps].filter(c => (c.curRoas ?? 0) >= cfg.targetRoas).sort((a, b) => b.curRev - a.curRev)[0]

    const reasons = []
    const fixes = []
    if (pm.cpm && cm.cpm && cm.cpm > pm.cpm * 1.15) {
      reasons.push(`CPM jumped +${Math.round(((cm.cpm - pm.cpm) / pm.cpm) * 100)}% (₹${Math.round(pm.cpm)}→₹${Math.round(cm.cpm)})`)
      fixes.push(`Cap CPM back to ₹${Math.round(pm.cpm)}`)
    }
    if (pm.impressions > 0 && cm.impressions != null && cm.impressions < pm.impressions * 0.8) {
      reasons.push(`Impr fell ${Math.round(((cm.impressions - pm.impressions) / pm.impressions) * 100)}%`)
      fixes.push('Unblock daily budget / bid floor')
    } else if (pm.clicks > 0 && cm.clicks != null && cm.clicks < pm.clicks * 0.8) {
      reasons.push(`Clicks fell ${Math.round(((cm.clicks - pm.clicks) / pm.clicks) * 100)}%`)
      fixes.push('Review Sponsored Ad rank & top-of-search bids')
    }
    if (pm.atcRate != null && cm.atcRate != null && cm.atcRate < pm.atcRate * 0.85) {
      reasons.push(`ATC rate dipped ${pm.atcRate.toFixed(2)}%→${cm.atcRate.toFixed(2)}%`)
      fixes.push('Check dark-store OOS & price parity')
    }
    if (worstCamp) {
      reasons.push(`Top drop: ${worstCamp.campaignName} (${worstCamp.revDelta >= 0 ? '+' : '-'}₹${Math.round(Math.abs(worstCamp.revDelta)).toLocaleString('en-IN')})`)
      fixes.push(worstCamp.suggestion)
    }
    if (reasons.length === 0) {
      reasons.push(revDelta >= 0 ? `Grew +₹${Math.round(revDelta).toLocaleString('en-IN')} vs ${prevKey}` : `Lower efficiency vs ${prevKey} (${cm.roas?.toFixed(2) ?? '—'}x ROAS)`)
    }
    if (fixes.length === 0) {
      fixes.push(bestCamp ? `Scale ${bestCamp.campaignName} (${bestCamp.curRoas.toFixed(2)}x ROAS)` : 'Trim sub-breakeven bids -15% & shift to top exact keywords')
    }

    return {
      key: e.key,
      channelLabel: e.channelLabel,
      platform: e.platform,
      adType: e.adType,
      periodGranularity,
      prevPeriodLabel: prevKey,
      curPeriodLabel: curKey,
      prevSpend: pm.spend,
      curSpend: cm.spend,
      spendDelta,
      spendChangePct,
      prevRev: pm.adRevenue ?? 0,
      curRev: cm.adRevenue ?? 0,
      revDelta,
      revChangePct,
      achievedRevPct,
      prevRoas: pm.roas,
      curRoas: cm.roas,
      roasDelta,
      prevCpm: pm.cpm,
      curCpm: cm.cpm,
      prevUnits: (pm.units ?? 0) + (pm.orders ?? 0),
      curUnits: (cm.units ?? 0) + (cm.orders ?? 0),
      prevClicks: pm.clicks,
      curClicks: cm.clicks,
      rca: reasons.slice(0, 2).join(' · '),
      suggestion: fixes.slice(0, 2).join(' · '),
    }
  }).sort((a, b) => a.revDelta - b.revDelta)

  const sumRevDelta = (curSum.adRevenue ?? 0) - (prevSum.adRevenue ?? 0)
  const sumSpendDelta = curSum.spend - prevSum.spend
  const sumRevChangePct = pctDelta(curSum.adRevenue ?? 0, prevSum.adRevenue ?? 0)
  const sumSpendChangePct = pctDelta(curSum.spend, prevSum.spend)
  const sumAchievedRevPct = (prevSum.adRevenue ?? 0) > 0 ? ((curSum.adRevenue ?? 0) / prevSum.adRevenue) * 100 : ((curSum.adRevenue ?? 0) > 0 ? 100 : 0)

  return {
    prevKey,
    curKey,
    prevSum,
    curSum,
    sumRevDelta,
    sumSpendDelta,
    sumRevChangePct,
    sumSpendChangePct,
    sumAchievedRevPct,
    roasDelta: (curSum.roas != null && prevSum.roas != null) ? curSum.roas - prevSum.roas : null,
    recoveryGapRev: sumRevDelta < 0 ? Math.abs(sumRevDelta) : 0,
    roasTargetRevGap: (curSum.roas != null && curSum.roas < cfg.targetRoas && curSum.attributedSpend > 0)
      ? Math.max(0, curSum.attributedSpend * cfg.targetRoas - (curSum.adRevenue ?? 0))
      : 0,
    segments,
    droppingCampaigns: campPairs.filter(c => c.revDelta < 0 || (c.spendDelta > 0 && (c.curRoas ?? 0) < cfg.breakEvenRoas)).sort((a, b) => a.revDelta - b.revDelta).slice(0, 12),
  }
}

export function buildLastTwoPeriodsAdsComparison(rawRows = [], filters = {}, config = {}) {
  const cfg = resolveAdsConfig(config)
  const baseRows = filterAdsRows(rawRows, { ...filters, dateFrom: '', dateTo: '' })
  const upperDate = filters?.dateTo || ''
  const upperMonth = upperDate ? upperDate.slice(0, 7) : ''

  const allDailyDates = [...new Set(rawRows.filter(r => r.date && (!upperDate || r.date <= upperDate)).map(r => r.date))].sort()
  const latestDailyIso = allDailyDates[allDailyDates.length - 1] || ''

  const dailyRows = baseRows.filter(r => r.date && (!upperDate || r.date <= upperDate))
  const dailyDates = [...new Set(dailyRows.map(r => r.date))].sort()
  const daily = dailyDates.length >= 2
    ? buildPeriodPairComparison(dailyRows, 'date', dailyDates[dailyDates.length - 2], dailyDates[dailyDates.length - 1], cfg)
    : null

  const weekStarts = [...new Set(dailyRows.map(r => getWeekStartIso(r.date)).filter(Boolean))].sort()
  const weeklyRaw = weekStarts.length >= 2
    ? buildPeriodPairComparison(
        dailyRows,
        { getKey: r => getWeekStartIso(r.date), splitByAdType: true, periodGranularity: 'Weekly' },
        weekStarts[weekStarts.length - 2],
        weekStarts[weekStarts.length - 1],
        cfg,
      )
    : null

  let weekly = null
  if (weeklyRaw) {
    const prevWeekDates = new Set(dailyRows.filter(r => getWeekStartIso(r.date) === weeklyRaw.prevKey).map(r => r.date))
    const curWeekDates = new Set(dailyRows.filter(r => getWeekStartIso(r.date) === weeklyRaw.curKey).map(r => r.date))
    const prevDays = Math.max(1, prevWeekDates.size)
    const curDays = Math.max(1, curWeekDates.size)
    const prevLabel = formatWeekShortLabel(weeklyRaw.prevKey)
    const curLabel = formatWeekShortLabel(weeklyRaw.curKey)
    const prevDailyAvgRev = (weeklyRaw.prevSum.adRevenue ?? 0) / prevDays
    const curDailyAvgRev = (weeklyRaw.curSum.adRevenue ?? 0) / curDays
    const prevDailyAvgSpend = weeklyRaw.prevSum.spend / prevDays
    const curDailyAvgSpend = weeklyRaw.curSum.spend / curDays
    weekly = {
      ...weeklyRaw,
      prevLabel,
      curLabel,
      prevDays,
      curDays,
      prevDailyAvgRev,
      curDailyAvgRev,
      prevDailyAvgSpend,
      curDailyAvgSpend,
      paceRevChangePct: pctDelta(curDailyAvgRev, prevDailyAvgRev),
      paceSpendChangePct: pctDelta(curDailyAvgSpend, prevDailyAvgSpend),
      segments: weeklyRaw.segments.map(s => {
        const sPrevAvgRev = s.prevRev / prevDays
        const sCurAvgRev = s.curRev / curDays
        const sPrevAvgSpend = s.prevSpend / prevDays
        const sCurAvgSpend = s.curSpend / curDays
        return {
          ...s,
          prevPeriodLabel: prevLabel,
          curPeriodLabel: curLabel,
          prevDailyAvgRev: sPrevAvgRev,
          curDailyAvgRev: sCurAvgRev,
          prevDailyAvgSpend: sPrevAvgSpend,
          curDailyAvgSpend: sCurAvgSpend,
          paceRevChangePct: pctDelta(sCurAvgRev, sPrevAvgRev),
          paceSpendChangePct: pctDelta(sCurAvgSpend, sPrevAvgSpend),
        }
      }),
    }
  }

  const monthlyRows = baseRows.filter(r => (r.granularity === 'month' || !r.date) && r.month && (!upperMonth || r.month <= upperMonth))
  const months = [...new Set(monthlyRows.map(r => r.month))].sort()
  const monthlyRaw = months.length >= 2
    ? buildPeriodPairComparison(monthlyRows, 'month', months[months.length - 2], months[months.length - 1], cfg)
    : null

  let monthly = monthlyRaw
  if (monthlyRaw) {
    const daysInYm = (ym) => {
      const [y, m] = ym.split('-').map(Number)
      return y && m ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 30
    }
    const prevDays = daysInYm(monthlyRaw.prevKey)
    const curDays = (latestDailyIso && monthlyRaw.curKey === latestDailyIso.slice(0, 7))
      ? Math.max(1, Number(latestDailyIso.slice(8, 10)))
      : daysInYm(monthlyRaw.curKey)
    monthly = {
      ...monthlyRaw,
      prevDays,
      curDays,
      segments: monthlyRaw.segments.map(s => ({
        ...s,
        prevDailyAvgRev: prevDays > 0 ? s.prevRev / prevDays : null,
        curDailyAvgRev: curDays > 0 ? s.curRev / curDays : null,
        prevDailyAvgSpend: prevDays > 0 ? s.prevSpend / prevDays : null,
        curDailyAvgSpend: curDays > 0 ? s.curSpend / curDays : null,
      })),
    }
  }

  const combinedSegments = [
    ...(daily?.segments || []),
    ...(monthly?.segments || []),
  ]
  const combinedDroppingCampaigns = [
    ...(daily?.droppingCampaigns || []).map(c => ({ ...c, periodGranularity: 'Daily', prevPeriodLabel: daily.prevKey, curPeriodLabel: daily.curKey })),
    ...(monthly?.droppingCampaigns || []).map(c => ({ ...c, periodGranularity: 'Monthly', prevPeriodLabel: monthly.prevKey, curPeriodLabel: monthly.curKey })),
  ].sort((a, b) => a.revDelta - b.revDelta)

  return { daily, weekly, monthly, combinedSegments, combinedDroppingCampaigns }
}

const NOV_MTD_CHANNEL_SPECS = [
  {
    key: 'Swiggy Instamart',
    platform: 'Swiggy Instamart',
    accountType: 'Seller',
    matchAds: r => r.platform === 'Swiggy Instamart' || r.channel_label === 'Swiggy Instamart',
    matchSales: s => s.platform === 'Swiggy Instamart',
  },
  {
    key: 'Amazon Vendor',
    platform: 'Amazon Vendor',
    accountType: 'Vendor',
    matchAds: r => r.platform === 'Amazon Vendor' || r.channel_label === 'Amazon Vendor',
    matchSales: s => s.platform === 'Amazon Vendor',
  },
  {
    key: 'Blinkit Vendor',
    platform: 'Blinkit',
    accountType: 'Vendor',
    matchAds: r => r.channel_label === 'Blinkit Vendor',
    matchSales: s => s.platform === 'Blinkit' && (s.salesChannel || classifySalesChannel(s.platform, s.productName)) === 'Blinkit Vendor',
  },
  {
    key: 'Blinkit Seller',
    platform: 'Blinkit',
    accountType: 'Seller',
    matchAds: r => r.channel_label === 'Blinkit Seller',
    matchSales: s => s.platform === 'Blinkit' && (s.salesChannel || classifySalesChannel(s.platform, s.productName)) === 'Blinkit Seller',
  },
]

function isWeekendIso(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return dow === 0 || dow === 6
}

function daysInYm(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return 30
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function shiftYm(ym, delta) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ''
  const [y, m] = ym.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

function formatMonthTag(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '—'
  const [y, m] = ym.split('-').map(Number)
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${names[m - 1]} ${y}`
}

function summarizeWeekdayWeekendSales(rows = []) {
  const wkdyDates = new Set()
  const wkndDates = new Set()
  let wkdyGmv = 0
  let wkdyNet = 0
  let wkndGmv = 0
  let wkndNet = 0
  for (const r of rows) {
    const wknd = isWeekendIso(r.date)
    if (wknd == null) continue
    const gmv = r.grossValue ?? r.netSales ?? 0
    const net = r.netSales ?? 0
    if (wknd) {
      wkndDates.add(r.date)
      wkndGmv += gmv
      wkndNet += net
    } else {
      wkdyDates.add(r.date)
      wkdyGmv += gmv
      wkdyNet += net
    }
  }
  const wkdyDays = wkdyDates.size
  const wkndDays = wkndDates.size
  const wkdyGmvAvg = wkdyDays > 0 ? wkdyGmv / wkdyDays : null
  const wkndGmvAvg = wkndDays > 0 ? wkndGmv / wkndDays : null
  const liftPct = (wkdyGmvAvg && wkdyGmvAvg > 0 && wkndGmvAvg != null)
    ? ((wkndGmvAvg - wkdyGmvAvg) / wkdyGmvAvg) * 100
    : null
  return {
    hasDaily: wkdyDays > 0 || wkndDays > 0,
    wkdyDays,
    wkndDays,
    wkdyGmv,
    wkndGmv,
    wkdyNet,
    wkndNet,
    wkdyGmvAvg,
    wkndGmvAvg,
    liftPct,
  }
}

function summarizeWeekdayWeekendAds(rows = []) {
  const wkdyDates = new Set()
  const wkndDates = new Set()
  const wkdyAgg = createEmptyAgg()
  const wkndAgg = createEmptyAgg()
  for (const r of rows) {
    const wknd = isWeekendIso(r.date)
    if (wknd == null) continue
    if (wknd) {
      wkndDates.add(r.date)
      addRowToAgg(wkndAgg, r)
    } else {
      wkdyDates.add(r.date)
      addRowToAgg(wkdyAgg, r)
    }
  }
  const wkdyDays = wkdyDates.size
  const wkndDays = wkndDates.size
  const wkdyM = computeMetricsFromTotals(wkdyAgg)
  const wkndM = computeMetricsFromTotals(wkndAgg)
  const wkdySpendAvg = wkdyDays > 0 ? wkdyM.spend / wkdyDays : null
  const wkndSpendAvg = wkndDays > 0 ? wkndM.spend / wkndDays : null
  const wkdyRevAvg = wkdyDays > 0 ? (wkdyM.adRevenue ?? 0) / wkdyDays : null
  const wkndRevAvg = wkndDays > 0 ? (wkndM.adRevenue ?? 0) / wkndDays : null
  const revLiftPct = (wkdyRevAvg && wkdyRevAvg > 0 && wkndRevAvg != null)
    ? ((wkndRevAvg - wkdyRevAvg) / wkdyRevAvg) * 100
    : null
  return {
    hasDaily: wkdyDays > 0 || wkndDays > 0,
    wkdyDays,
    wkndDays,
    wkdySpendAvg,
    wkndSpendAvg,
    wkdyRevAvg,
    wkndRevAvg,
    wkdyRoas: wkdyM.roas,
    wkndRoas: wkndM.roas,
    wkdyAcos: wkdyM.acos,
    wkndAcos: wkndM.acos,
    revLiftPct,
  }
}

/**
 * Compares November vs Current Month Till Date (MTD) Ads spending, separates
 * Ad Revenue (Inorganic Sales) vs GMV / Organic Sales, computes ACOS & ROAS,
 * and measures Weekday (Mon-Fri) vs Weekend (Sat-Sun) performance across
 * Swiggy Instamart, Amazon Vendor, Blinkit Vendor, and Blinkit Seller.
 */
export function buildNovVsMtdOrganicWeekdaySummary({
  adsRows = [],
  salesRows = [],
  selectedPlatform = 'All',
  windowScope = 'mtd',
  config = {},
} = {}) {
  const cfg = resolveAdsConfig(config)
  const months = [...new Set([
    ...adsRows.map(r => r.month || (r.date ? r.date.slice(0, 7) : '')),
    ...salesRows.map(r => r.month || (r.date ? r.date.slice(0, 7) : '')),
  ].filter(m => /^\d{4}-\d{2}$/.test(m)))].sort()

  const curMonth = months[months.length - 1] || ''
  const explicitNov = [...months].reverse().find(m => m.endsWith('-11') && m < curMonth)
  const novMonth = explicitNov || (curMonth ? shiftYm(curMonth, -1) : '')

  const curDailyDates = [...new Set([
    ...adsRows.filter(r => r.date && r.date.startsWith(curMonth)).map(r => r.date),
    ...salesRows.filter(r => r.date && r.date.startsWith(curMonth)).map(r => r.date),
  ])].sort()
  const latestCurDate = curDailyDates[curDailyDates.length - 1] || ''
  const curMtdDays = latestCurDate ? Math.max(1, Number(latestCurDate.slice(8, 10))) : daysInYm(curMonth)
  const novTotalDays = daysInYm(novMonth)

  const filterScopeRows = (rows, dateField = 'date', monthField = 'month') => {
    if (windowScope === 'all') return rows
    const targetYm = windowScope === 'nov' ? novMonth : curMonth
    if (!targetYm) return rows
    return rows.filter(r => {
      const m = r[monthField] || (r[dateField] ? r[dateField].slice(0, 7) : '')
      if (m !== targetYm) return false
      if (windowScope === 'mtd' && r[dateField] && latestCurDate) {
        return r[dateField] <= latestCurDate
      }
      return true
    })
  }

  const activeSpecs = NOV_MTD_CHANNEL_SPECS.filter(spec => {
    if (!selectedPlatform || selectedPlatform === 'All') return true
    if (selectedPlatform === 'Blinkit') return spec.platform === 'Blinkit'
    return spec.key === selectedPlatform || spec.platform === selectedPlatform
  })

  const rows = activeSpecs.map(spec => {
    const chAds = adsRows.filter(spec.matchAds)
    const chSales = salesRows.filter(spec.matchSales)

    // Nov vs Current MTD Ads spend & revenue
    const novAds = chAds.filter(r => (r.month || (r.date ? r.date.slice(0, 7) : '')) === novMonth)
    const curMtdAds = chAds.filter(r => {
      const m = r.month || (r.date ? r.date.slice(0, 7) : '')
      if (m !== curMonth) return false
      return !(r.date && latestCurDate && r.date > latestCurDate)
    })

    const novAgg = createEmptyAgg()
    novAds.forEach(r => addRowToAgg(novAgg, r))
    const curAgg = createEmptyAgg()
    curMtdAds.forEach(r => addRowToAgg(curAgg, r))
    const novM = computeMetricsFromTotals(novAgg)
    const curM = computeMetricsFromTotals(curAgg)

    const novDailyAvgSpend = novTotalDays > 0 ? novM.spend / novTotalDays : null
    const curMtdDailyAvgSpend = curMtdDays > 0 ? curM.spend / curMtdDays : null
    const spendRunRateDeltaPct = pctDelta(curMtdDailyAvgSpend, novDailyAvgSpend)
    const spendTotalDeltaPct = pctDelta(curM.spend, novM.spend)

    // Scoped Ads + Sales (Organic vs Inorganic)
    const scopedAds = filterScopeRows(chAds)
    const scopedSales = filterScopeRows(chSales)
    const scopedAdsAgg = createEmptyAgg()
    scopedAds.forEach(r => addRowToAgg(scopedAdsAgg, r))
    const scopedAdsM = computeMetricsFromTotals(scopedAdsAgg)

    const novSalesGmv = chSales
      .filter(s => (s.month || (s.date ? s.date.slice(0, 7) : '')) === novMonth)
      .reduce((acc, s) => acc + (s.grossValue ?? s.netSales ?? 0), 0)
    const curMtdSalesGmv = chSales
      .filter(s => {
        const m = s.month || (s.date ? s.date.slice(0, 7) : '')
        if (m !== curMonth) return false
        return !(s.date && latestCurDate && s.date > latestCurDate)
      })
      .reduce((acc, s) => acc + (s.grossValue ?? s.netSales ?? 0), 0)

    const totalGmvSales = scopedSales.reduce((acc, s) => acc + (s.grossValue ?? s.netSales ?? 0), 0)
    const totalNetSales = scopedSales.reduce((acc, s) => acc + (s.netSales ?? 0), 0)
    const inorganicSales = scopedAdsM.adRevenue ?? 0
    const organicSales = totalGmvSales > 0 ? Math.max(0, totalGmvSales - inorganicSales) : null
    const organicSharePct = totalGmvSales > 0 ? (organicSales / totalGmvSales) * 100 : null
    const inorganicSharePct = totalGmvSales > 0 ? Math.min(100, (inorganicSales / totalGmvSales) * 100) : null
    const attributionOverlapFlag = totalGmvSales > 0 && inorganicSales > totalGmvSales

    // GMV-anchored ROAS, ACOS & TACOS (plus Ad-attributed ROAS/ACOS)
    const adRoas = scopedAdsM.roas
    const adAcosPct = scopedAdsM.acos
    const gmvRoas = scopedAdsM.spend > 0 && totalGmvSales > 0 ? totalGmvSales / scopedAdsM.spend : scopedAdsM.roas
    const tacosPct = totalGmvSales > 0 ? (scopedAdsM.spend / totalGmvSales) * 100 : null
    const novGmvRoas = novM.spend > 0 && novSalesGmv > 0 ? novSalesGmv / novM.spend : novM.roas
    const novTacosPct = novSalesGmv > 0 ? (novM.spend / novSalesGmv) * 100 : null
    const curMtdGmvRoas = curM.spend > 0 && curMtdSalesGmv > 0 ? curMtdSalesGmv / curM.spend : curM.roas
    const curMtdTacosPct = curMtdSalesGmv > 0 ? (curM.spend / curMtdSalesGmv) * 100 : null

    // Weekday vs Weekend breakdown (daily sales GMV across all 4 + daily ads where Date exists)
    const wkSales = summarizeWeekdayWeekendSales(scopedSales)
    const wkAds = summarizeWeekdayWeekendAds(scopedAds)

    const scopedTotalDays = (wkSales.wkdyDays + wkSales.wkndDays) || (windowScope === 'nov' ? novTotalDays : windowScope === 'mtd' ? curMtdDays : novTotalDays + curMtdDays)
    const proratedDailySpend = (!wkAds.hasDaily && scopedTotalDays > 0 && scopedAdsM.spend > 0)
      ? scopedAdsM.spend / scopedTotalDays
      : null
    const wkdySpendEff = wkAds.hasDaily ? wkAds.wkdySpendAvg : proratedDailySpend
    const wkndSpendEff = wkAds.hasDaily ? wkAds.wkndSpendAvg : proratedDailySpend
    const wkdyGmvRoas = (wkSales.wkdyGmvAvg && wkdySpendEff > 0) ? wkSales.wkdyGmvAvg / wkdySpendEff : null
    const wkndGmvRoas = (wkSales.wkndGmvAvg && wkndSpendEff > 0) ? wkSales.wkndGmvAvg / wkndSpendEff : null
    const wkdyTacosPct = (wkSales.wkdyGmvAvg > 0 && wkdySpendEff != null) ? (wkdySpendEff / wkSales.wkdyGmvAvg) * 100 : null
    const wkndTacosPct = (wkSales.wkndGmvAvg > 0 && wkndSpendEff != null) ? (wkndSpendEff / wkSales.wkndGmvAvg) * 100 : null

    let verdict = 'Balanced Week'
    if (wkSales.liftPct != null) {
      if (wkSales.liftPct >= 10) {
        verdict = `Weekend Surge (+${wkSales.liftPct.toFixed(0)}% GMV/d)`
      } else if (wkSales.liftPct <= -10) {
        verdict = `Weekday Driven (${wkSales.liftPct.toFixed(0)}% Wknd GMV/d)`
      } else {
        verdict = `Steady Week (${wkSales.liftPct >= 0 ? '+' : ''}${wkSales.liftPct.toFixed(0)}% Wknd)`
      }
    } else if (wkAds.revLiftPct != null) {
      verdict = wkAds.revLiftPct >= 0
        ? `Weekend Ad Rev +${wkAds.revLiftPct.toFixed(0)}%/d`
        : `Weekday Ad Rev (${wkAds.revLiftPct.toFixed(0)}% Wknd)`
    } else {
      verdict = 'Monthly Ads Only (Daily Sales pending)'
    }

    let actionTip = 'Hold current day-of-week budget split'
    if (wkAds.hasDaily && wkAds.wkndRoas != null && wkAds.wkdyRoas != null) {
      if (wkAds.wkndRoas >= cfg.targetRoas && wkAds.wkndRoas > wkAds.wkdyRoas + 0.4) {
        actionTip = `Shift +20% Ads budget to Sat–Sun (${wkAds.wkndRoas.toFixed(2)}x wknd Ad ROAS vs ${wkAds.wkdyRoas.toFixed(2)}x wkdy)`
      } else if (wkAds.wkdyRoas >= wkAds.wkndRoas + 0.5) {
        actionTip = `Focus bids Mon–Fri (${wkAds.wkdyRoas.toFixed(2)}x wkdy Ad ROAS); cap Sat–Sun spend`
      }
    } else if (wkndGmvRoas != null && wkdyGmvRoas != null && wkSales.liftPct != null) {
      if (wkSales.liftPct >= 10) actionTip = `Boost Fri–Sun stock & bids (+${wkSales.liftPct.toFixed(0)}% wknd GMV/d · ${wkndGmvRoas.toFixed(1)}x GMV ROAS)`
      else if (wkSales.liftPct <= -10) actionTip = `Focus Mon–Fri visibility (${wkdyGmvRoas.toFixed(1)}x wkdy GMV ROAS vs ${wkndGmvRoas.toFixed(1)}x wknd)`
    } else if (wkSales.liftPct != null) {
      if (wkSales.liftPct >= 10) actionTip = `Boost Fri–Sun stock & ad budget (+${wkSales.liftPct.toFixed(0)}% weekend GMV/d)`
      else if (wkSales.liftPct <= -10) actionTip = `Prioritize Mon–Fri visibility (${Math.abs(wkSales.liftPct).toFixed(0)}% stronger weekday GMV/d)`
    }

    return {
      key: spec.key,
      platform: spec.platform,
      accountType: spec.accountType,
      novMonth,
      curMonth,
      novSpend: novM.spend,
      novDailyAvgSpend,
      novAdRevenue: novM.adRevenue ?? 0,
      novRoas: novGmvRoas,
      novAdRoas: novM.roas,
      novAcos: novTacosPct ?? novM.acos,
      novAdAcos: novM.acos,
      novTacosPct,
      novSalesGmv,
      curMtdSpend: curM.spend,
      curMtdDailyAvgSpend,
      curMtdAdRevenue: curM.adRevenue ?? 0,
      curMtdRoas: curMtdGmvRoas,
      curMtdAdRoas: curM.roas,
      curMtdAcos: curMtdTacosPct ?? curM.acos,
      curMtdAdAcos: curM.acos,
      curMtdTacosPct,
      curMtdSalesGmv,
      spendRunRateDeltaPct,
      spendTotalDeltaPct,
      adSpend: scopedAdsM.spend,
      inorganicSales,
      totalGmvSales,
      totalNetSales,
      organicSales,
      organicSharePct,
      inorganicSharePct,
      attributionOverlapFlag,
      roas: gmvRoas,
      adRoas,
      acosPct: tacosPct ?? adAcosPct,
      adAcosPct,
      tacosPct,
      wkSales,
      wkAds: {
        ...wkAds,
        wkdyGmvRoas,
        wkndGmvRoas,
        wkdyTacosPct,
        wkndTacosPct,
        spendIsProrated: Boolean(proratedDailySpend),
      },
      verdict,
      actionTip,
    }
  })

  const totals = rows.reduce((acc, r) => ({
    novSpend: acc.novSpend + r.novSpend,
    novAdRevenue: acc.novAdRevenue + r.novAdRevenue,
    novSalesGmv: acc.novSalesGmv + r.novSalesGmv,
    curMtdSpend: acc.curMtdSpend + r.curMtdSpend,
    curMtdAdRevenue: acc.curMtdAdRevenue + r.curMtdAdRevenue,
    curMtdSalesGmv: acc.curMtdSalesGmv + r.curMtdSalesGmv,
    adSpend: acc.adSpend + r.adSpend,
    inorganicSales: acc.inorganicSales + r.inorganicSales,
    totalGmvSales: acc.totalGmvSales + r.totalGmvSales,
    wkdyGmvTotal: acc.wkdyGmvTotal + r.wkSales.wkdyGmv,
    wkndGmvTotal: acc.wkndGmvTotal + r.wkSales.wkndGmv,
  }), {
    novSpend: 0,
    novAdRevenue: 0,
    novSalesGmv: 0,
    curMtdSpend: 0,
    curMtdAdRevenue: 0,
    curMtdSalesGmv: 0,
    adSpend: 0,
    inorganicSales: 0,
    totalGmvSales: 0,
    wkdyGmvTotal: 0,
    wkndGmvTotal: 0,
  })

  const totalOrganicSales = totals.totalGmvSales > 0 ? Math.max(0, totals.totalGmvSales - totals.inorganicSales) : 0
  const totalNovDaily = novTotalDays > 0 ? totals.novSpend / novTotalDays : 0
  const totalCurMtdDaily = curMtdDays > 0 ? totals.curMtdSpend / curMtdDays : 0

  return {
    novMonth,
    novLabel: formatMonthTag(novMonth),
    novTotalDays,
    curMonth,
    curLabel: formatMonthTag(curMonth),
    latestCurDate,
    curMtdDays,
    windowScope,
    rows,
    totals: {
      ...totals,
      totalOrganicSales,
      organicSharePct: totals.totalGmvSales > 0 ? (totalOrganicSales / totals.totalGmvSales) * 100 : null,
      inorganicSharePct: totals.totalGmvSales > 0 ? Math.min(100, (totals.inorganicSales / totals.totalGmvSales) * 100) : null,
      roas: totals.adSpend > 0 && totals.totalGmvSales > 0 ? totals.totalGmvSales / totals.adSpend : (totals.adSpend > 0 ? totals.inorganicSales / totals.adSpend : null),
      adRoas: totals.adSpend > 0 ? totals.inorganicSales / totals.adSpend : null,
      acosPct: totals.totalGmvSales > 0 ? (totals.adSpend / totals.totalGmvSales) * 100 : (totals.inorganicSales > 0 ? (totals.adSpend / totals.inorganicSales) * 100 : null),
      adAcosPct: totals.inorganicSales > 0 ? (totals.adSpend / totals.inorganicSales) * 100 : null,
      tacosPct: totals.totalGmvSales > 0 ? (totals.adSpend / totals.totalGmvSales) * 100 : null,
      novRoas: totals.novSpend > 0 && totals.novSalesGmv > 0 ? totals.novSalesGmv / totals.novSpend : (totals.novSpend > 0 ? totals.novAdRevenue / totals.novSpend : null),
      novAdRoas: totals.novSpend > 0 ? totals.novAdRevenue / totals.novSpend : null,
      novAcosPct: totals.novSalesGmv > 0 ? (totals.novSpend / totals.novSalesGmv) * 100 : (totals.novAdRevenue > 0 ? (totals.novSpend / totals.novAdRevenue) * 100 : null),
      curMtdRoas: totals.curMtdSpend > 0 && totals.curMtdSalesGmv > 0 ? totals.curMtdSalesGmv / totals.curMtdSpend : (totals.curMtdSpend > 0 ? totals.curMtdAdRevenue / totals.curMtdSpend : null),
      curMtdAdRoas: totals.curMtdSpend > 0 ? totals.curMtdAdRevenue / totals.curMtdSpend : null,
      curMtdAcosPct: totals.curMtdSalesGmv > 0 ? (totals.curMtdSpend / totals.curMtdSalesGmv) * 100 : (totals.curMtdAdRevenue > 0 ? (totals.curMtdSpend / totals.curMtdAdRevenue) * 100 : null),
      novDailyAvgSpend: totalNovDaily,
      curMtdDailyAvgSpend: totalCurMtdDaily,
      spendRunRateDeltaPct: pctDelta(totalCurMtdDaily, totalNovDaily),
    },
  }
}
