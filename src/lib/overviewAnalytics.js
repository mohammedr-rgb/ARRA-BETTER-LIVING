import {
  resolveAnchorDate,
  computeAlignedWindows,
  summarizeWindowSlice,
  shiftIso,
  daysBetweenIso,
  pctDelta,
  ppDelta,
  matchGlobalPlatform,
} from './rulebook.js'
import { calculateQCommerceDashboard } from './v2/salesAnalytics.js'
import { normalizeInstamartBrand } from './v2/salesPrimitives.js'
import { getWeekStartIso, formatWeekShortLabel } from './ads/adsMetrics.js'

const OVERVIEW_PLATFORMS = [
  { id: 'Swiggy Instamart', label: 'Swiggy Instamart', color: '#EA580C', tab: 'sales' },
  { id: 'Blinkit', label: 'Blinkit', color: '#D97706', tab: 'sales' },
  { id: 'Amazon Vendor', label: 'Amazon Vendor', color: '#2563EB', tab: 'sales' },
  { id: 'JioMart', label: 'JioMart', color: '#7C3AED', tab: 'jiomart' },
]

function buildCustomWindowPair(fromIso, toIso) {
  if (!fromIso || !toIso) return null
  const start = fromIso <= toIso ? fromIso : toIso
  const end = fromIso <= toIso ? toIso : fromIso
  const span = daysBetweenIso(start, end)
  const prevTo = shiftIso(start, -1)
  const prevFrom = shiftIso(prevTo, -(span - 1))
  return {
    preset: 'custom',
    current: { from: start, to: end, label: `${start} .. ${end}` },
    previous: { from: prevFrom, to: prevTo, label: `${prevFrom} .. ${prevTo}` },
  }
}

function resolveFeedFreshnessCutoff(salesFeed, extraData, globalPlatform) {
  const salesRows = salesFeed?.sourceData?.sales || []
  const adsRows = extraData?.adsRows?.length ? extraData.adsRows : (salesFeed?.sourceData?.ads || [])
  let maxSales = ''
  let maxAds = ''
  for (const r of salesRows) {
    if (!r?.date || !matchGlobalPlatform(r.platform, globalPlatform)) continue
    if (r.date > maxSales) maxSales = r.date
  }
  for (const r of adsRows) {
    if (!r?.date || !matchGlobalPlatform(r.platform, globalPlatform)) continue
    if (r.date > maxAds) maxAds = r.date
  }
  return { maxSales, maxAds }
}

function safeRate(num, den, mult = 1) {
  return den > 0 ? (num / den) * mult : null
}

function filterInstamartBrand(ad, instamartBrand) {
  if (!instamartBrand || instamartBrand === 'All') return true
  const b = normalizeInstamartBrand(ad?.brand_name || ad?.brand || '').toLowerCase()
  const target = normalizeInstamartBrand(instamartBrand).toLowerCase()
  const p = String(ad?.platform || '').toLowerCase()
  if (p.includes('instamart') || b) {
    return b === target
  }
  return true
}

function buildTrendBuckets({
  from,
  to,
  granularity = 'daily',
  salesRows = [],
  adsRows = [],
  masterPoRows = [],
  jiomart = null,
  globalPlatform = 'All',
  instamartBrand = 'All',
  logisticsAvgRatePerKg = 0,
}) {
  // Build day-by-day summary cleanly across active range, then roll up to Weekly or Monthly if requested
  const curSummary = summarizeWindowSlice({
    from,
    to,
    salesRows,
    adsRows,
    masterPoRows,
    jiomart,
    globalPlatform,
    instamartBrand,
    logisticsAvgRatePerKg,
  })

  const buckets = new Map()
  const bucketKeyFor = (iso) => {
    if (granularity === 'monthly') return iso.slice(0, 7)
    if (granularity === 'weekly') return getWeekStartIso(iso)
    return iso
  }
  const bucketLabelFor = (key) => {
    if (granularity === 'monthly') {
      const [y, m] = key.split('-').map(Number)
      return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    }
    if (granularity === 'weekly') return formatWeekShortLabel(key)
    return key.slice(5)
  }

  const ensureBucket = (iso) => {
    const key = bucketKeyFor(iso)
    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        label: bucketLabelFor(key),
        netSales: 0,
        grossSales: 0,
        orders: 0,
        cogs: 0,
        freight: 0,
        adSpend: 0,
        adRevenue: 0,
        adAttributedSpend: 0,
        instamartSpend: 0,
        instamartRev: 0,
        blinkitSpend: 0,
        blinkitRev: 0,
        amazonSpend: 0,
        amazonRev: 0,
      })
    }
    return buckets.get(key)
  }

  for (const r of salesRows) {
    if (!r?.date || r.date < from || r.date > to) continue
    if (!matchGlobalPlatform(r.platform, globalPlatform)) continue
    const b = ensureBucket(r.date)
    b.netSales += r.netSales ?? 0
    b.grossSales += r.grossValue ?? r.netSales ?? 0
    b.orders += r.orders != null ? r.orders : (r.units ?? 0)
  }

  for (const p of curSummary.spark.contribution_margin || []) {
    const b = ensureBucket(p.date)
    // Approximate daily contribution directly from daily net - cogs - ad - freight
    void b
  }

  for (const r of adsRows) {
    if (!matchGlobalPlatform(r?.platform, globalPlatform)) continue
    if (!filterInstamartBrand(r, instamartBrand)) continue
    const sp = r?.spend ?? 0
    const rev = r?.adRevenue ?? r?.ad_revenue ?? r?.attributedSales ?? 0
    if (!sp && !rev) continue

    const plat = String(r?.platform || '').toLowerCase()
    const assignPlat = (target, factor = 1) => {
      const s = sp * factor
      const v = rev * factor
      target.adSpend += s
      target.adRevenue += v
      if (plat.includes('instamart') || plat.includes('swiggy')) {
        target.instamartSpend += s
        target.instamartRev += v
      } else if (plat.includes('blinkit')) {
        target.blinkitSpend += s
        target.blinkitRev += v
      } else if (plat.includes('amazon')) {
        target.amazonSpend += s
        target.amazonRev += v
      }
    }

    if (r.date) {
      if (r.date < from || r.date > to) continue
      assignPlat(ensureBucket(r.date), 1)
    } else if (r.month) {
      const [ymY, ymM] = r.month.split('-').map(Number)
      if (!ymY || !ymM) continue
      const mLastDay = new Date(Date.UTC(ymY, ymM, 0)).getUTCDate()
      const mStart = `${r.month}-01`
      const mEnd = `${r.month}-${String(mLastDay).padStart(2, '0')}`
      const oStart = from > mStart ? from : mStart
      const oEnd = to < mEnd ? to : mEnd
      if (oStart <= oEnd) {
        if (granularity === 'monthly') {
          const factor = daysBetweenIso(oStart, oEnd) / mLastDay
          assignPlat(ensureBucket(oStart), factor)
        } else {
          // Spread evenly across active days in the overlap so weekly/daily ROAS lines aren't distorted
          const days = daysBetweenIso(oStart, oEnd)
          for (let i = 0; i < days; i++) {
            assignPlat(ensureBucket(shiftIso(oStart, i)), 1 / mLastDay)
          }
        }
      }
    }
  }

  // Merge daily contribution & freight from curSummary.spark
  const cogsDay = new Map((curSummary.spark.contribution_margin || []).map(x => [x.date, x.value]))
  for (const [iso, marginVal] of cogsDay.entries()) {
    const b = ensureBucket(iso)
    b._marginAcc = (b._marginAcc || 0) + marginVal
  }

  return [...buckets.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(b => ({
      ...b,
      netSales: Math.round(b.netSales),
      adSpend: Math.round(b.adSpend),
      adRevenue: Math.round(b.adRevenue),
      mer: b.adSpend > 0 ? Number((b.netSales / b.adSpend).toFixed(2)) : null,
      roas: b.adRevenue > 0 && b.adSpend > 0 ? Number((b.adRevenue / b.adSpend).toFixed(2)) : null,
      acos: b.adRevenue > 0 && b.adSpend > 0 ? Number(((b.adSpend / b.adRevenue) * 100).toFixed(1)) : null,
      marginPct: b.netSales > 0 && b._marginAcc != null ? Number(((b._marginAcc / b.netSales) * 100).toFixed(1)) : null,
      instamartSpend: Math.round(b.instamartSpend),
      instamartRoas: b.instamartSpend > 0 && b.instamartRev > 0 ? Number((b.instamartRev / b.instamartSpend).toFixed(2)) : null,
      blinkitSpend: Math.round(b.blinkitSpend),
      blinkitRoas: b.blinkitSpend > 0 && b.blinkitRev > 0 ? Number((b.blinkitRev / b.blinkitSpend).toFixed(2)) : null,
      amazonSpend: Math.round(b.amazonSpend),
      amazonRoas: b.amazonSpend > 0 && b.amazonRev > 0 ? Number((b.amazonRev / b.amazonSpend).toFixed(2)) : null,
    }))
}

function summarizeAdsByPlatform({
  from,
  to,
  adsRows = [],
  salesRows = [],
  globalPlatform = 'All',
  instamartBrand = 'All',
}) {
  const channels = ['Swiggy Instamart', 'Blinkit Vendor', 'Blinkit Seller', 'Amazon Vendor']
  const byPlat = new Map(channels.map(c => [c, {
    key: c,
    platform: c.startsWith('Blinkit') ? 'Blinkit' : c,
    spend: 0,
    adRevenue: 0,
    adAttributedSpend: 0,
    impressions: 0,
    clicks: 0,
    orders: 0,
    units: 0,
    grossSales: 0,
    netSales: 0,
  }]))

  for (const r of adsRows) {
    if (!matchGlobalPlatform(r?.platform, globalPlatform)) continue
    if (!filterInstamartBrand(r, instamartBrand)) continue
    const ch = String(r?.channel_label || r?.salesChannel || '').trim() || (
      String(r?.platform || '').toLowerCase().includes('blinkit')
        ? (String(r?.account_type || '').toLowerCase() === 'seller' ? 'Blinkit Seller' : 'Blinkit Vendor')
        : String(r?.platform || '').toLowerCase().includes('amazon')
          ? 'Amazon Vendor'
          : 'Swiggy Instamart'
    )
    const entry = byPlat.get(ch)
    if (!entry) continue

    let factor = 0
    if (r.date) {
      if (r.date < from || r.date > to) continue
      factor = 1
    } else if (r.month) {
      const [ymY, ymM] = r.month.split('-').map(Number)
      if (!ymY || !ymM) continue
      const mLastDay = new Date(Date.UTC(ymY, ymM, 0)).getUTCDate()
      const mStart = `${r.month}-01`
      const mEnd = `${r.month}-${String(mLastDay).padStart(2, '0')}`
      const oStart = from > mStart ? from : mStart
      const oEnd = to < mEnd ? to : mEnd
      if (oStart <= oEnd) factor = daysBetweenIso(oStart, oEnd) / mLastDay
    }
    if (factor <= 0) continue

    const sp = (r.spend || 0) * factor
    const rev = (r.ad_revenue ?? r.adRevenue ?? r.attributedSales ?? 0) * factor
    entry.spend += sp
    entry.adRevenue += rev
    if (rev > 0) entry.adAttributedSpend += sp
    entry.impressions += (r.impressions || 0) * factor
    entry.clicks += (r.clicks || 0) * factor
    entry.orders += (r.orders ?? r.conversions ?? 0) * factor
    entry.units += (r.units || 0) * factor
  }

  for (const s of salesRows) {
    if (!s?.date || s.date < from || s.date > to) continue
    if (!matchGlobalPlatform(s.platform, globalPlatform)) continue
    let key = s.platform
    if (s.platform === 'Blinkit') {
      const pName = String(s.productName || '').toLowerCase()
      key = /\bn\.?t\.?h\b/.test(pName) ? 'Blinkit Seller' : 'Blinkit Vendor'
    }
    const entry = byPlat.get(key)
    if (!entry) continue
    entry.grossSales += s.grossValue ?? s.netSales ?? 0
    entry.netSales += s.netSales ?? 0
  }

  return [...byPlat.values()].map(x => {
    const roas = x.spend > 0 && x.adRevenue > 0 ? x.adRevenue / x.spend : null
    const acos = x.adRevenue > 0 && x.spend > 0 ? (x.spend / x.adRevenue) * 100 : null
    const ctr = safeRate(x.clicks, x.impressions, 100)
    const cpc = safeRate(x.spend, x.clicks, 1)
    const portalCvr = safeRate(x.orders, x.impressions, 100)
    const clickCvr = safeRate(x.orders, x.clicks, 100)
    const baseSales = x.grossSales > 0 ? x.grossSales : x.netSales
    const adSharePct = baseSales > 0 && x.adRevenue > 0 ? Math.min(100, (x.adRevenue / baseSales) * 100) : null
    const organicSales = baseSales > 0 ? Math.max(0, baseSales - x.adRevenue) : null
    const organicSharePct = adSharePct != null ? Math.max(0, 100 - adSharePct) : null
    return {
      ...x,
      roas,
      acos,
      ctr,
      cpc,
      portalCvr,
      clickCvr,
      baseSales,
      organicSales,
      adSharePct,
      organicSharePct,
    }
  })
}

/**
 * Computes the complete executive Sales Overview model for ?tab=overview.
 */
export function buildOverviewAnalytics({
  masterPoRows = [],
  salesFeed = null,
  extraData = null,
  snapshot = null,
  globalPlatform = 'All',
  instamartBrand = "GEM'S GOLD",
  preset = '7d',
  customFrom = '',
  customTo = '',
  twoDayFrom = '',
  twoDayTo = '',
  trendGranularity = 'daily',
} = {}) {
  const salesRows = salesFeed?.sourceData?.sales || []
  const detailedAds = extraData?.adsRows || []
  const adsRows = detailedAds.length > 0 ? detailedAds : (salesFeed?.sourceData?.ads || [])
  const inventoryRows = salesFeed?.sourceData?.inventory || []
  const parityRows = salesFeed?.sourceData?.parity || []
  const competitorRows = salesFeed?.sourceData?.competitors || []
  const jiomart = extraData?.jiomart || null
  const logisticsAvgRatePerKg = snapshot?.logisticsSummary?.avgRate || 0

  const anchorIso = resolveAnchorDate({
    salesRows,
    adsRows,
    masterPoRows,
    jiomartOrders: jiomart?.orders || [],
  })

  const activeWindow = preset === 'custom' && customFrom && customTo
    ? buildCustomWindowPair(customFrom, customTo)
    : computeAlignedWindows(anchorIso, preset)

  const twoDayWindow = twoDayFrom && twoDayTo
    ? buildCustomWindowPair(twoDayFrom, twoDayTo)
    : computeAlignedWindows(anchorIso, '2d')
  const wowWindow = computeAlignedWindows(anchorIso, '7d')
  const mtdWindow = computeAlignedWindows(anchorIso, 'mtd')
  const momWindow = computeAlignedWindows(anchorIso, 'mom')

  const summarize = (win) => summarizeWindowSlice({
    from: win.from,
    to: win.to,
    salesRows,
    adsRows,
    masterPoRows,
    jiomart,
    globalPlatform,
    instamartBrand,
    logisticsAvgRatePerKg,
  })

  const cur = summarize(activeWindow.current)
  const prev = summarize(activeWindow.previous)

  const cur2d = summarize(twoDayWindow.current)
  const prev2d = summarize(twoDayWindow.previous)
  const curWow = summarize(wowWindow.current)
  const prevWow = summarize(wowWindow.previous)
  const curMom = summarize(mtdWindow.current)
  const prevMom = summarize(mtdWindow.previous)
  const curFullMom = summarize(momWindow.current)
  const prevFullMom = summarize(momWindow.previous)

  const buildHorizons = (getter) => ({
    twoDay: pctDelta(getter(cur2d), getter(prev2d)),
    wow: pctDelta(getter(curWow), getter(prevWow)),
    mom: pctDelta(getter(curMom), getter(prevMom)),
  })

  const headlineKpis = [
    {
      id: 'net_sales',
      group: 'commercial',
      label: 'Net Sales',
      value: cur.netSales,
      prevValue: prev.netSales,
      deltaPct: pctDelta(cur.netSales, prev.netSales),
      horizons: buildHorizons(s => s.netSales),
      format: 'inr',
      higherIsGood: true,
      subline: `GMV ₹${Math.round(cur.grossSales).toLocaleString('en-IN')}`,
      sparkline: cur.spark.net_sales,
    },
    {
      id: 'orders',
      group: 'commercial',
      label: 'Orders',
      value: cur.orders,
      prevValue: prev.orders,
      deltaPct: pctDelta(cur.orders, prev.orders),
      horizons: buildHorizons(s => s.orders),
      format: 'int',
      higherIsGood: true,
      subline: `${Math.round(cur.totalUnits).toLocaleString('en-IN')} units sold`,
      sparkline: cur.spark.orders,
    },
    {
      id: 'aov',
      group: 'commercial',
      label: 'Avg Order Value',
      value: cur.aov,
      prevValue: prev.aov,
      deltaPct: pctDelta(cur.aov, prev.aov),
      horizons: buildHorizons(s => s.aov),
      format: 'inr',
      higherIsGood: true,
      subline: cur.totalUnits > 0 ? `₹${Math.round(cur.netSales / cur.totalUnits)} / unit` : 'Net ÷ Orders',
      sparkline: cur.spark.aov,
    },
    {
      id: 'contribution_margin',
      group: 'commercial',
      label: 'Contribution Margin',
      value: cur.contributionMargin,
      prevValue: prev.contributionMargin,
      deltaPct: pctDelta(cur.contributionMargin, prev.contributionMargin),
      horizons: buildHorizons(s => s.contributionMargin),
      format: 'inr',
      higherIsGood: true,
      isEstimated: cur.hasEstimatedCost,
      subline: `${cur.netSales > 0 ? ((cur.contributionMargin / cur.netSales) * 100).toFixed(1) : '0.0'}% of Net · ${cur.costCoveragePct.toFixed(0)}% COGS mapped`,
      sparkline: cur.spark.contribution_margin,
    },
    {
      id: 'ad_spend',
      group: 'efficiency',
      label: 'Ad Spend',
      value: cur.adSpend,
      prevValue: prev.adSpend,
      deltaPct: pctDelta(cur.adSpend, prev.adSpend),
      horizons: buildHorizons(s => s.adSpend),
      format: 'inr',
      higherIsGood: null,
      subline: cur.tacosPct != null ? `TACoS ${cur.tacosPct.toFixed(1)}% of Net` : 'Spend across active ads',
      sparkline: cur.spark.ad_spend,
    },
    {
      id: 'mer',
      group: 'efficiency',
      label: 'MER (Blended ROAS)',
      value: cur.mer,
      prevValue: prev.mer,
      deltaPct: pctDelta(cur.mer, prev.mer),
      horizons: buildHorizons(s => s.mer),
      format: 'roas',
      higherIsGood: true,
      subline: 'Net Sales ÷ Total Ad Spend',
      sparkline: cur.spark.mer,
    },
    {
      id: 'roas',
      group: 'efficiency',
      label: 'Ad ROAS',
      value: cur.adRoas,
      prevValue: prev.adRoas,
      deltaPct: pctDelta(cur.adRoas, prev.adRoas),
      horizons: buildHorizons(s => s.adRoas),
      format: 'roas',
      higherIsGood: true,
      subline: cur.adRevenue > 0 ? `Ad Sales ₹${Math.round(cur.adRevenue).toLocaleString('en-IN')}` : 'Revenue-attributed channels',
      sparkline: cur.spark.roas,
    },
    {
      id: 'acos',
      group: 'efficiency',
      label: 'ACOS %',
      value: cur.adAcos,
      prevValue: prev.adAcos,
      deltaPct: ppDelta(cur.adAcos, prev.adAcos),
      deltaUnit: ' pp',
      horizons: {
        twoDay: ppDelta(cur2d.adAcos, prev2d.adAcos),
        wow: ppDelta(curWow.adAcos, prevWow.adAcos),
        mom: ppDelta(curMom.adAcos, prevMom.adAcos),
      },
      format: 'pct',
      higherIsGood: false,
      subline: 'Ad Spend ÷ Attributed Ad Sales',
      sparkline: [],
    },
  ]

  const formatComp = (id, title, win, c, p) => ({
    id,
    title,
    currentLabel: win.current.label,
    previousLabel: win.previous.label,
    netSales: c.netSales,
    prevNetSales: p.netSales,
    netDeltaPct: pctDelta(c.netSales, p.netSales),
    orders: c.orders,
    orderDeltaPct: pctDelta(c.orders, p.orders),
    adSpend: c.adSpend,
    adSpendDeltaPct: pctDelta(c.adSpend, p.adSpend),
    roas: c.adRoas,
    acos: c.adAcos,
    mer: c.mer,
    contributionMargin: c.contributionMargin,
    marginDeltaPct: pctDelta(c.contributionMargin, p.contributionMargin),
  })

  const timeComparisons = {
    twoDay: formatComp('twoDay', 'Last 2D vs Prev 2D', twoDayWindow, cur2d, prev2d),
    wow: formatComp('wow', 'Week on Week (WoW)', wowWindow, curWow, prevWow),
    mom: formatComp('mom', 'Month Pace (MTD MoM)', mtdWindow, curMom, prevMom),
    fullMom: formatComp('fullMom', 'Current Month vs Full Prev Month', momWindow, curFullMom, prevFullMom),
  }

  // Trend chart series: for monthly use 6 months ending at activeWindow.current.to; otherwise active window (minimum 14d for daily/weekly readability)
  const trendFrom = trendGranularity === 'monthly'
    ? shiftIso(`${anchorIso.slice(0, 7)}-01`, -150).slice(0, 7) + '-01'
    : (daysBetweenIso(activeWindow.current.from, activeWindow.current.to) < 14
      ? shiftIso(activeWindow.current.to, -29)
      : activeWindow.current.from)
  const trendSeries = buildTrendBuckets({
    from: trendFrom,
    to: activeWindow.current.to,
    granularity: trendGranularity,
    salesRows,
    adsRows,
    masterPoRows,
    jiomart,
    globalPlatform,
    instamartBrand,
    logisticsAvgRatePerKg,
  })

  // Q-Commerce SKU & City Grow/Degrow via salesAnalytics (respecting activeWindow & instamartBrand)
  const qDash = calculateQCommerceDashboard({
    sales: salesRows,
    inventory: inventoryRows,
    competitors: competitorRows,
    parity: parityRows,
    ads: adsRows,
    masterPoRows,
    from: activeWindow.current.from,
    to: activeWindow.current.to,
    platform: globalPlatform === 'JioMart' ? 'All' : globalPlatform,
    adsBrand: instamartBrand,
  })
  const qPrevDash = calculateQCommerceDashboard({
    sales: salesRows,
    inventory: inventoryRows,
    competitors: competitorRows,
    parity: parityRows,
    ads: adsRows,
    masterPoRows,
    from: activeWindow.previous.from,
    to: activeWindow.previous.to,
    platform: globalPlatform === 'JioMart' ? 'All' : globalPlatform,
    adsBrand: instamartBrand,
  })

  const oosByPlatMap = new Map((qDash.kpis?.oosByPlatform || []).map(p => [p.platform, p]))

  const platformGrowDegrow = OVERVIEW_PLATFORMS
    .filter(p => globalPlatform === 'All' || matchGlobalPlatform(p.id, globalPlatform))
    .map(p => {
      const cWin = summarizeWindowSlice({ ...activeWindow.current, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const pWin = summarizeWindowSlice({ ...activeWindow.previous, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const c2 = summarizeWindowSlice({ ...twoDayWindow.current, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const p2 = summarizeWindowSlice({ ...twoDayWindow.previous, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const cw = summarizeWindowSlice({ ...wowWindow.current, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const pw = summarizeWindowSlice({ ...wowWindow.previous, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const cm = summarizeWindowSlice({ ...mtdWindow.current, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })
      const pm = summarizeWindowSlice({ ...mtdWindow.previous, salesRows, adsRows, masterPoRows, jiomart, globalPlatform: p.id, instamartBrand, logisticsAvgRatePerKg })

      const activeDeltaPct = pctDelta(cWin.netSales, pWin.netSales)
      const twoDayPct = pctDelta(c2.netSales, p2.netSales)
      const wowPct = pctDelta(cw.netSales, pw.netSales)
      const momPct = pctDelta(cm.netSales, pm.netSales)
      const oos = oosByPlatMap.get(p.id)?.stockoutRate ?? null

      let status = 'Steady'
      if (activeDeltaPct != null) {
        if (activeDeltaPct >= 5) status = 'Growing'
        else if (activeDeltaPct <= -5) status = 'Degrowing'
      }

      const drivers = []
      const volPct = pctDelta(cWin.totalUnits, pWin.totalUnits)
      const spDelta = pctDelta(cWin.adSpend, pWin.adSpend)
      if (volPct != null && Math.abs(volPct) >= 8) {
        drivers.push(`Units ${volPct >= 0 ? '+' : ''}${volPct.toFixed(0)}%`)
      }
      if (oos != null && oos >= 18) {
        drivers.push(`${oos.toFixed(0)}% OOS`)
      }
      if (cWin.adRoas != null && pWin.adRoas != null && Math.abs(cWin.adRoas - pWin.adRoas) >= 0.4) {
        drivers.push(`ROAS ${pWin.adRoas.toFixed(1)}x→${cWin.adRoas.toFixed(1)}x`)
      } else if (spDelta != null && Math.abs(spDelta) >= 15) {
        drivers.push(`Ads ${spDelta >= 0 ? '+' : ''}${spDelta.toFixed(0)}%`)
      }
      if (!drivers.length && activeDeltaPct != null) {
        drivers.push(activeDeltaPct >= 0 ? 'Steady demand gain' : 'Softer order velocity')
      }

      return {
        ...p,
        grossSales: cWin.grossSales,
        prevGrossSales: pWin.grossSales,
        netSales: cWin.netSales,
        prevNetSales: pWin.netSales,
        realizationPct: cWin.grossSales > 0 ? (cWin.netSales / cWin.grossSales) * 100 : null,
        units: cWin.totalUnits,
        orders: cWin.orders,
        tonnageKg: cWin.tonnageKg,
        boxes: cWin.boxes,
        currentMonthTonnageKg: cm.tonnageKg,
        currentMonthTonnageMt: cm.tonnageKg / 1000,
        currentMonthBoxes: cm.boxes,
        currentMonthTonnageMomPct: pctDelta(cm.tonnageKg, pm.tonnageKg),
        currentMonthPoTonnageKg: cm.poTonnageKg,
        currentMonthPoDeliveredTonnageKg: cm.poDeliveredTonnageKg,
        currentMonthPoBoxes: cm.poBoxes,
        invoiceCost: cWin.invoiceCost,
        invPnlPreAds: cWin.invPnlPreAds,
        invPnlPostAds: cWin.invPnlPostAds,
        invMarginPrePct: cWin.netSales > 0 && cWin.invPnlPreAds != null ? (cWin.invPnlPreAds / cWin.netSales) * 100 : null,
        invMarginPostPct: cWin.netSales > 0 && cWin.invPnlPostAds != null ? (cWin.invPnlPostAds / cWin.netSales) * 100 : null,
        gemCost: cWin.gemCost,
        gemPnlPreAds: cWin.gemPnlPreAds,
        gemPnlPostAds: cWin.gemPnlPostAds,
        gemMarginPrePct: cWin.netSales > 0 && cWin.gemPnlPreAds != null ? (cWin.gemPnlPreAds / cWin.netSales) * 100 : null,
        gemMarginPostPct: cWin.netSales > 0 && cWin.gemPnlPostAds != null ? (cWin.gemPnlPostAds / cWin.netSales) * 100 : null,
        activeDeltaPct,
        twoDayPct,
        wowPct,
        momPct,
        adSpend: cWin.adSpend,
        roas: cWin.adRoas,
        acos: cWin.adAcos,
        stockoutPct: oos,
        status,
        primaryDriver: drivers.join(' · ') || 'Baseline active',
      }
    })
    .filter(p => p.netSales > 0 || p.prevNetSales > 0 || p.adSpend > 0 || p.currentMonthTonnageKg > 0)
    .sort((a, b) => b.netSales - a.netSales)

  const currentMonthTonnage = {
    month: mtdWindow.current.from.slice(0, 7),
    from: mtdWindow.current.from,
    to: mtdWindow.current.to,
    salesTonnageKg: curMom.tonnageKg,
    salesTonnageMt: curMom.tonnageKg / 1000,
    salesBoxes: curMom.boxes,
    salesUnits: curMom.totalUnits,
    prevSalesTonnageKg: prevMom.tonnageKg,
    salesTonnageMomPct: pctDelta(curMom.tonnageKg, prevMom.tonnageKg),
    poTotalTonnageKg: curMom.poTonnageKg,
    poTotalTonnageMt: curMom.poTonnageKg / 1000,
    poDeliveredTonnageKg: curMom.poDeliveredTonnageKg,
    poBoxes: curMom.poBoxes,
    prevPoTonnageKg: prevMom.poTonnageKg,
    poTonnageMomPct: pctDelta(curMom.poTonnageKg, prevMom.poTonnageKg),
    byPlatform: platformGrowDegrow.map(p => ({
      id: p.id,
      label: p.label,
      color: p.color,
      salesTonnageKg: p.currentMonthTonnageKg,
      salesTonnageMt: p.currentMonthTonnageMt,
      boxes: p.currentMonthBoxes,
      momPct: p.currentMonthTonnageMomPct,
      sharePct: curMom.tonnageKg > 0 ? (p.currentMonthTonnageKg / curMom.tonnageKg) * 100 : 0,
      poTonnageKg: p.currentMonthPoTonnageKg,
      poBoxes: p.currentMonthPoBoxes,
    })),
  }

  const pnlSummary = {
    grossSales: cur.grossSales,
    netSales: cur.netSales,
    adSpend: cur.adSpend,
    allocatedFreight: cur.allocatedFreight,
    returnsValue: cur.returnsValue,
    offerSpend: cur.offerSpend,
    commissionFees: cur.commissionFees,
    invoiceCost: cur.invoiceCost,
    invPnlPreAds: cur.invPnlPreAds,
    invPnlPostAds: cur.invPnlPostAds,
    invMarginPrePct: cur.netSales > 0 && cur.invPnlPreAds != null ? (cur.invPnlPreAds / cur.netSales) * 100 : null,
    invMarginPostPct: cur.netSales > 0 && cur.invPnlPostAds != null ? (cur.invPnlPostAds / cur.netSales) * 100 : null,
    invCoveragePct: cur.invCoveragePct,
    gemCost: cur.gemCost,
    gemPnlPreAds: cur.gemPnlPreAds,
    gemPnlPostAds: cur.gemPnlPostAds,
    gemMarginPrePct: cur.netSales > 0 && cur.gemPnlPreAds != null ? (cur.gemPnlPreAds / cur.netSales) * 100 : null,
    gemMarginPostPct: cur.netSales > 0 && cur.gemPnlPostAds != null ? (cur.gemPnlPostAds / cur.netSales) * 100 : null,
    gemCoveragePct: cur.gemCoveragePct,
  }

  // SKU Grow / Degrow across current vs previous window
  const prevSkuMap = new Map((qPrevDash.skuActionGrid || []).map(s => [s.key, s]))
  const skuDeltas = (qDash.skuActionGrid || [])
    .map(s => {
      const prevSku = prevSkuMap.get(s.key)
      const prevNet = prevSku?.netRevenue || 0
      const deltaRs = s.netRevenue - prevNet
      const deltaPct = prevNet > 0 ? (deltaRs / prevNet) * 100 : null
      let driver = s.stockStatus === 'Out of Stock' || s.stockStatus === 'Critical (<7d)'
        ? `${s.stockStatus} (${s.oosNodes} nodes)`
        : s.isLoss
          ? (s.lossRootCause || 'Margin compressed')
          : (deltaRs >= 0 ? 'Volume / realization lift' : 'Demand dip')
      return {
        key: s.key,
        name: s.canonicalName || s.productName,
        platform: s.platform,
        netSales: s.netRevenue,
        prevNetSales: prevNet,
        deltaRs,
        deltaPct,
        units: s.unitsSold,
        stockStatus: s.stockStatus,
        primaryDriver: driver,
      }
    })
    .filter(s => s.netSales > 0 || s.prevNetSales > 0)

  const skuGrowDegrow = {
    gainers: [...skuDeltas].filter(s => s.deltaRs > 0).sort((a, b) => b.deltaRs - a.deltaRs).slice(0, 6),
    decliners: [...skuDeltas].filter(s => s.deltaRs < 0).sort((a, b) => a.deltaRs - b.deltaRs).slice(0, 6),
  }

  const cityGrowDegrow = [...(qDash.cityGrowthTable || [])]
    .slice(0, 12)
    .map(c => ({
      city: c.city,
      platforms: c.platforms,
      netSales: c.netRevenue,
      deltaPct: c.cityGrowthPct,
      stockoutRate: c.stockoutRate,
      status: c.displayStatus,
      primaryDriver: c.cityRootCause || c.focusReason || 'Steady',
    }))

  // True P&L Waterfall helper (GMV -> Promos/Deductions -> Returns -> Net Sales -> Cost Basis -> Logistics -> Ad Spend -> Contribution)
  const buildWaterfall = (cogsVal, cogsLabel = 'Product COGS') => {
    let running = cur.grossSales
    const stepBar = (id, label, delta, kind = 'cost') => {
      const start = kind === 'total' ? 0 : (delta >= 0 ? running : running + delta)
      const end = kind === 'total' ? delta : (delta >= 0 ? running + delta : running)
      if (kind !== 'total') running += delta
      const low = Math.min(start, end)
      const high = Math.max(start, end)
      return {
        id,
        label,
        value: delta,
        kind,
        range: [Math.round(low), Math.round(high)],
        wfBase: Math.round(Math.max(0, low)),
        wfSpan: Math.round(high - Math.max(0, low)),
        pctOfGross: cur.grossSales > 0 ? (Math.abs(delta) / cur.grossSales) * 100 : 0,
      }
    }
    const costAmount = cogsVal ?? 0
    const marginVal = cur.netSales - costAmount - cur.allocatedFreight - cur.adSpend
    return [
      stepBar('gross', 'Gross Sales (GMV)', cur.grossSales, 'total'),
      stepBar('promos', 'Promos & Deductions', -cur.promoDeductions, 'cost'),
      stepBar('returns', 'Returns / RTO', -cur.returnsValue, 'cost'),
      {
        id: 'net',
        label: 'Net Sales Realized',
        value: cur.netSales,
        kind: 'subtotal',
        range: [0, Math.round(cur.netSales)],
        wfBase: 0,
        wfSpan: Math.round(Math.max(0, cur.netSales)),
        pctOfGross: cur.grossSales > 0 ? (cur.netSales / cur.grossSales) * 100 : 0,
      },
      ...(running = cur.netSales, [
        stepBar('cogs', cogsLabel, -costAmount, 'cost'),
        stepBar('logistics', 'Logistics & Freight', -cur.allocatedFreight, 'cost'),
        stepBar('ads', 'Ad Spend', -cur.adSpend, 'cost'),
        {
          id: 'contribution',
          label: 'Contribution Margin',
          value: marginVal,
          kind: marginVal >= 0 ? 'total' : 'negative',
          range: [Math.min(0, Math.round(marginVal)), Math.max(0, Math.round(marginVal))],
          wfBase: 0,
          wfSpan: Math.round(marginVal),
          pctOfGross: cur.grossSales > 0 ? (marginVal / cur.grossSales) * 100 : 0,
        },
      ]),
    ]
  }
  const waterfall = buildWaterfall(cur.cogs, 'GEM / Prod COGS')
  const waterfallInv = buildWaterfall(cur.invoiceCost ?? cur.cogs, 'Invoice Cost')

  // Spending efficiency breakdown (WoW & MoM + % of Net Sales)
  const buildSpendRow = (id, label, valCur, valWow, valPrevWow, valMom, valPrevMom, netBase) => ({
    id,
    label,
    amount: valCur,
    pctOfNet: netBase > 0 ? (valCur / netBase) * 100 : null,
    wowPct: pctDelta(valWow, valPrevWow),
    momPct: pctDelta(valMom, valPrevMom),
  })
  const spendingDetails = [
    buildSpendRow('ads', 'Ad Spend (Marketing)', cur.adSpend, curWow.adSpend, prevWow.adSpend, curMom.adSpend, prevMom.adSpend, cur.netSales),
    buildSpendRow('logistics', 'Logistics & Freight', cur.allocatedFreight, curWow.allocatedFreight, prevWow.allocatedFreight, curMom.allocatedFreight, prevMom.allocatedFreight, cur.netSales),
    buildSpendRow('promos', 'Promos, Offers & Deductions', cur.promoDeductions, curWow.promoDeductions, prevWow.promoDeductions, curMom.promoDeductions, prevMom.promoDeductions, cur.grossSales || cur.netSales),
  ]

  // Platform-wise Ads Performance + WoW/MoM + Organic vs Ad Share
  const adCurByPlat = summarizeAdsByPlatform({ ...activeWindow.current, adsRows, salesRows, globalPlatform, instamartBrand })
  const adWowCur = new Map(summarizeAdsByPlatform({ ...wowWindow.current, adsRows, salesRows, globalPlatform, instamartBrand }).map(x => [x.key, x]))
  const adWowPrev = new Map(summarizeAdsByPlatform({ ...wowWindow.previous, adsRows, salesRows, globalPlatform, instamartBrand }).map(x => [x.key, x]))
  const adMomCur = new Map(summarizeAdsByPlatform({ ...mtdWindow.current, adsRows, salesRows, globalPlatform, instamartBrand }).map(x => [x.key, x]))
  const adMomPrev = new Map(summarizeAdsByPlatform({ ...mtdWindow.previous, adsRows, salesRows, globalPlatform, instamartBrand }).map(x => [x.key, x]))

  const adsPerformancePlatforms = adCurByPlat
    .filter(p => p.spend > 0 || p.adRevenue > 0)
    .map(p => {
      const wc = adWowCur.get(p.key)
      const wp = adWowPrev.get(p.key)
      const mc = adMomCur.get(p.key)
      const mp = adMomPrev.get(p.key)
      return {
        ...p,
        spendWowPct: pctDelta(wc?.spend, wp?.spend),
        spendMomPct: pctDelta(mc?.spend, mp?.spend),
        roasPrevWow: wp?.roas ?? null,
        cpcPrevWow: wp?.cpc ?? null,
        cvrPrevWow: wp?.portalCvr ?? null,
        roasCurWow: wc?.roas ?? null,
        cpcCurWow: wc?.cpc ?? null,
        cvrCurWow: wc?.portalCvr ?? null,
      }
    })
    .sort((a, b) => b.spend - a.spend)

  // Root Cause & Optimization Engine (CPC / CTR / CVR / Stockouts / Margin / Spend Mix)
  const rootCauses = []
  for (const ap of adsPerformancePlatforms) {
    if (ap.roasCurWow != null && ap.roasPrevWow != null && ap.roasCurWow < ap.roasPrevWow * 0.85 && ap.spend >= 1000) {
      const roasDrop = pctDelta(ap.roasCurWow, ap.roasPrevWow)
      const cpcShift = pctDelta(ap.cpcCurWow, ap.cpcPrevWow)
      const cvrShift = pctDelta(ap.cvrCurWow, ap.cvrPrevWow)
      const causes = []
      if (cpcShift != null && cpcShift > 5) causes.push(`CPC rose +${cpcShift.toFixed(0)}%`)
      if (cvrShift != null && cvrShift < -5) causes.push(`CVR fell ${cvrShift.toFixed(0)}%`)
      if (!causes.length) causes.push(`Ad Revenue lagged spend growth`)
      rootCauses.push({
        id: `rca-roas-${ap.key}`,
        priority: 'P0',
        category: 'Ads ROAS',
        platform: ap.platform,
        title: `${ap.key} ROAS dropped ${Math.abs(roasDrop).toFixed(0)}% (${ap.roasPrevWow.toFixed(2)}x → ${ap.roasCurWow.toFixed(2)}x)`,
        explanation: `${causes.join(' while ')} (current ACOS ${ap.acos != null ? `${ap.acos.toFixed(1)}%` : '—'}).`,
        action: `Cap CPC bids & pause low-CVR campaigns on ${ap.key}`,
        tab: 'ads',
        drillPlatform: ap.key,
      })
    }
  }

  for (const plat of platformGrowDegrow) {
    if (plat.stockoutPct != null && plat.stockoutPct >= 18) {
      rootCauses.push({
        id: `rca-oos-${plat.id}`,
        priority: plat.stockoutPct >= 28 ? 'P0' : 'P1',
        category: 'Availability',
        platform: plat.label,
        title: `${plat.label} has ${plat.stockoutPct.toFixed(1)}% dark-store stockouts`,
        explanation: `High OOS directly caps organic velocity and wastes paid impressions (${plat.activeDeltaPct != null ? `Net ${plat.activeDeltaPct.toFixed(0)}%` : 'watch velocity'}).`,
        action: `Trigger immediate stock replenishment & pause OOS store ads`,
        tab: 'sales',
        drillPlatform: plat.id,
      })
    }
  }

  if (qDash.lossSkus?.length > 0) {
    const worst = qDash.lossSkus[0]
    rootCauses.push({
      id: 'rca-margin-sku',
      priority: 'P1',
      category: 'Unit Economics',
      platform: worst.platform,
      title: `${qDash.lossSkus.length} SKU-channel(s) losing ₹${Math.round(qDash.kpis.totalLossAmount || 0).toLocaleString('en-IN')} post-Ads`,
      explanation: `Worst impact: ${worst.canonicalName || worst.productName} on ${worst.platform} (${worst.lossRootCause || 'Invoice/Ads compression'}).`,
      action: worst.suggestedMrpFixation ? `Review Invoice Cost or MRP target ₹${Math.round(worst.suggestedMrpFixation)}` : 'Audit Invoice cost vs promo offer depth',
      tab: 'sales',
      drillPlatform: worst.platform,
    })
  }

  const bestAds = [...adsPerformancePlatforms].filter(p => p.roas != null && p.roas >= 6).sort((a, b) => b.roas - a.roas)[0]
  if (bestAds) {
    rootCauses.push({
      id: `rca-scale-${bestAds.key}`,
      priority: 'P2',
      category: 'Scale Opportunity',
      platform: bestAds.platform,
      title: `${bestAds.key} delivering ${bestAds.roas.toFixed(2)}x ROAS (${bestAds.acos?.toFixed(1)}% ACOS)`,
      explanation: `Strong acquisition efficiency with ${bestAds.organicSharePct != null ? `${bestAds.organicSharePct.toFixed(0)}% organic share` : 'healthy conversion'}.`,
      action: `Scale high-intent budget +15–20% where node stock is healthy`,
      tab: 'ads',
      drillPlatform: bestAds.key,
    })
  }

  const freshness = resolveFeedFreshnessCutoff(salesFeed, extraData, globalPlatform)

  return {
    anchorIso,
    activeWindow,
    freshness,
    headlineKpis,
    timeComparisons,
    trendSeries,
    platformGrowDegrow,
    skuGrowDegrow,
    cityGrowDegrow,
    waterfall,
    waterfallInv,
    currentMonthTonnage,
    pnlSummary,
    spendingDetails,
    adsPerformance: {
      platforms: adsPerformancePlatforms,
    },
    rootCauses: rootCauses.slice(0, 6),
    qCommerceDashboard: qDash,
  }
}
