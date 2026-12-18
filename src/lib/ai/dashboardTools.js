import { uniqueByPO, num, isClosedPOStatus, parseMMDDDate, MONTH_NAMES } from '../utils.js'
import { buildOilDispatchSummary } from '../oilSummary.js'
import { buildExecutiveRulebook, buildDataHealthAudit, METRIC_DEFINITIONS } from '../rulebook.js'

const inr = v => (v == null || !Number.isFinite(v) ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`)
const pct = v => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`)
const kgFmt = v => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v).toLocaleString('en-IN')} KG`)
const normMatch = (val, q) => String(val ?? '').toLowerCase().includes(String(q ?? '').trim().toLowerCase())

export const AI_TOOL_DECLARATIONS = [
  {
    name: 'get_executive_overview',
    description: 'Get cross-tab KPI snapshot across Master POs, Q-Commerce Sales & P&L, Ads & ROAS, Logistics Freight, Pricing Loss SKUs, Stockout Risk, and JioMart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional platform filter e.g. All, Blinkit, Swiggy Instamart, Amazon Vendor' },
      },
    },
  },
  {
    name: 'query_sales_and_drop',
    description: 'Inspect Q-Commerce Sales GMV, Net Revenue, Units, Pre/Post-Ads P&L vs Invoice/GEM/Prod cost, channel economics (Instamart, Amazon Vendor, Blinkit Seller, Blinkit Vendor), top loss SKUs, and Last 2 Days drop drivers & recovery plan.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional platform/channel filter' },
        month: { type: 'STRING', description: 'Optional month filter e.g. dec, december, 2026-12, nov' },
        skuQuery: { type: 'STRING', description: 'Optional SKU / product substring filter' },
        focus: { type: 'STRING', description: 'summary | last_2_days | loss_skus | top_skus | cities' },
      },
    },
  },
  {
    name: 'query_ads_and_keywords',
    description: 'Query live Ads sheets (Instamart, Amazon Vendor, Blinkit Seller/Vendor) including spend, revenue, ROAS, campaigns, 2-day/2-month drop RCA, wasted spend, and keyword intelligence with campaign names and suggested bids/CPMs.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional channel/platform filter' },
        campaignQuery: { type: 'STRING', description: 'Optional campaign name substring filter' },
        focus: { type: 'STRING', description: 'overview | keywords | wasted | campaigns | two_periods' },
      },
    },
  },
  {
    name: 'query_orders_dispatch_po',
    description: 'Search Master POs, open/pending POs, fill rate, near-expiry urgency, Priority Dispatch SLA queue, and Oil-wise Dispatch Tonnage summary.',
    parameters: {
      type: 'OBJECT',
      properties: {
        poNumber: { type: 'STRING', description: 'Specific PO number lookup' },
        platform: { type: 'STRING', description: 'Optional platform filter' },
        city: { type: 'STRING', description: 'Optional city filter' },
        status: { type: 'STRING', description: 'Optional status filter: open, delivered, pending, near_expiry, rto' },
        month: { type: 'STRING', description: 'Optional month filter e.g. dec, dec 26, 2026-12, nov' },
        oilSummary: { type: 'BOOLEAN', description: 'Set true to include Oil-wise Dispatch Summary by oil family' },
      },
    },
  },
  {
    name: 'query_logistics_freight',
    description: 'Query Logistics freight cost, cost per KG, carrier KRA scorecard (Rivigo, CXL, LCC, Pon Pure, Own Vehicle), MoM forecast, and PO-wise transporter recommendations on pending POs.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional platform filter' },
        transporter: { type: 'STRING', description: 'Optional carrier/transporter name filter' },
        pendingOnly: { type: 'BOOLEAN', description: 'Return pending PO transporter recommendations' },
      },
    },
  },
  {
    name: 'query_pricing_margins',
    description: 'Query Pricing & MRP sheet analysis: Prod cost, Ads/u, Logs/u, Office/u, Return/u, Current P&L, Competitor prices, Suggested NLC/Invoice/ASP, Suggested MRP, and Safe Promo Offers.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional platform filter' },
        skuQuery: { type: 'STRING', description: 'Optional SKU or product name filter' },
        priority: { type: 'STRING', description: 'Optional priority filter e.g. Margin Loss, Revise Price' },
      },
    },
  },
  {
    name: 'query_inventory_stock',
    description: 'Query channel Inventory, stock units, Days of Inventory (DOI), OOS/Stockout nodes across Instamart, Blinkit, Amazon Vendor (not Seller), and open PO cover.',
    parameters: {
      type: 'OBJECT',
      properties: {
        platform: { type: 'STRING', description: 'Optional platform filter' },
        skuQuery: { type: 'STRING', description: 'Optional SKU / product substring filter' },
        oosOnly: { type: 'BOOLEAN', description: 'Only return out-of-stock or <7d DOI risk SKUs' },
      },
    },
  },
  {
    name: 'query_jiomart_and_lookup',
    description: 'Query JioMart orders/payouts/margins OR perform a cross-tab entity lookup for any SKU, PO number, city, or campaign across every loaded sheet.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Free-text search term (PO number, SKU, product, city, campaign, keyword, or "jiomart")' },
      },
    },
  },
  {
    name: 'audit_data_health',
    description: 'Audit sheet freshness, date lag across channels, missing COGS/cost coverage, and Ad-vs-Sales revenue discrepancies.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
]

function filterRowsByPlat(rows = [], platform, getter = r => r.platform) {
  if (!platform || /^all$/i.test(platform.trim())) return rows
  const p = platform.trim().toLowerCase()
  return rows.filter(r => {
    const val = String(getter(r) || '').toLowerCase()
    const ch = String(r.channelLabel || r.channel || r.displayPlatform || r.salesChannel || '').toLowerCase()
    return val.includes(p) || ch.includes(p)
  })
}

export function executeDashboardTool(toolName, args = {}, snapshot = {}) {
  const poSummary = snapshot.poSummary || {}
  const qc = snapshot.qcommerce || null
  const ads = snapshot.ads || null
  const logi = snapshot.logistics || null
  const logiSum = snapshot.logisticsSummary || null
  const pricing = snapshot.pricing || null
  const jiomart = snapshot.jiomart || null

  switch (toolName) {
    case 'get_executive_overview': {
      return {
        dataHealth: snapshot.dataHealth,
        masterPOs: {
          uniquePOs: poSummary.uniquePoCount ?? 0,
          openPOs: poSummary.openPoCount ?? 0,
          deliveredPOs: poSummary.deliveredCount ?? 0,
          fillRatePct: poSummary.fillRatePct ?? 0,
          totalInvoiceValue: poSummary.totalInvoiceValue ?? 0,
          totalTonnageKg: Math.round(poSummary.totalTonnageKg ?? 0),
          nearExpiryUrgentPOs: poSummary.nearExpiryCount ?? 0,
        },
        qcommerceSales: qc ? {
          window: `${qc.effectiveFrom} to ${qc.effectiveTo}`,
          gmv: Math.round(qc.kpis.grossSales),
          netRevenue: Math.round(qc.kpis.netRevenue),
          unitsSold: Math.round(qc.kpis.totalUnits),
          stockoutRatePct: qc.kpis.stockoutRate != null ? Number(qc.kpis.stockoutRate.toFixed(1)) : null,
          netPnlAfterAdsVsInvoice: qc.kpis.netVsInvoiceAfterAds != null ? Math.round(qc.kpis.netVsInvoiceAfterAds) : null,
          netPnlAfterAdsVsGem: qc.kpis.netVsGemAfterAds != null ? Math.round(qc.kpis.netVsGemAfterAds) : null,
          adsSpendTotal: Math.round(qc.kpis.adsSpendTotal || 0),
          lossSkuCount: qc.kpis.lossSkuCount,
          last2DaysNetDelta: qc.lastTwoDays?.summary ? Math.round(qc.lastTwoDays.summary.netDelta) : null,
          last2DaysChangePct: qc.lastTwoDays?.summary ? Number(qc.lastTwoDays.summary.netChangePct.toFixed(1)) : null,
        } : null,
        adsModule: ads ? {
          rowsLoaded: ads.rowCount,
          totalSpend: Math.round(ads.kpis.spend),
          adRevenue: Math.round(ads.kpis.adRevenue),
          roas: ads.kpis.roas != null ? Number(ads.kpis.roas.toFixed(2)) : null,
          wastedZeroOrderSpend: Math.round(ads.waste?.zeroOrderSpend || 0),
          activeAlerts: (ads.alerts || []).length,
        } : null,
        logistics: logiSum ? {
          shipments: logiSum.totalShipments,
          totalFreightCost: Math.round(logiSum.totalCost),
          avgRatePerKg: Number((logiSum.avgRate || 0).toFixed(2)),
          slaOnTimePct: logiSum.slaOnTimePct != null ? Number(logiSum.slaOnTimePct.toFixed(1)) : null,
          pendingDispatchPOs: logi?.pendingDispatchPos?.length || 0,
          potentialSavingsRs: Math.round(logiSum.totalPotentialSavings || 0),
        } : null,
        pricing: pricing?.summary || null,
        jiomart: jiomart?.metrics ? {
          orders: jiomart.metrics.totalOrders ?? jiomart.orders?.length ?? 0,
          gmvPaise: jiomart.metrics.gmv,
          netSalesPaise: jiomart.metrics.netSales,
        } : null,
        topAlerts: (qc?.alerts || []).slice(0, 6),
      }
    }

    case 'query_sales_and_drop': {
      if (!qc) return { available: false, reason: 'Q-Commerce sales feed not loaded yet.' }
      const channels = filterRowsByPlat(qc.channelEconomics || [], args.platform, c => c.platform)
      const lossSkus = filterRowsByPlat(
        (qc.lossSkus || []).filter(s => !args.skuQuery || normMatch(s.canonicalName || s.productName, args.skuQuery)),
        args.platform,
        s => s.platform,
      ).slice(0, 12)
      const topSkus = filterRowsByPlat(
        (qc.skuActionGrid || []).filter(s => !args.skuQuery || normMatch(s.canonicalName || s.productName, args.skuQuery)),
        args.platform,
        s => s.platform,
      ).slice(0, 12)
      const dropChannels = filterRowsByPlat(qc.lastTwoDays?.channels || [], args.platform, c => c.platform)

      const salesMonthTarget = resolveMonthFilter(args.month)
      const salesFilteredRows = filterRowsByPlat(snapshot.salesRows || [], args.platform, r => r.platform)
        .filter(r => {
          if (salesMonthTarget == null) return true
          const m = String(r.month || (r.date ? String(r.date).slice(0, 7) : ''))
          if (!m) return false
          if (typeof salesMonthTarget === 'string') return m === salesMonthTarget
          const parts = m.split('-')
          return parts.length === 2 && Number(parts[1]) - 1 === salesMonthTarget
        })

      const cityAggMap = new Map()
      let scopedNet = 0
      let scopedGmv = 0
      let scopedUnits = 0
      for (const r of salesFilteredRows) {
        const net = Number(r.netSales || 0)
        const gmv = Number(r.grossValue ?? r.netSales ?? 0)
        const units = Number(r.units || 0)
        scopedNet += net
        scopedGmv += gmv
        scopedUnits += units
        const cityName = String(r.city || 'Unknown').trim() || 'Unknown'
        const cur = cityAggMap.get(cityName) || { city: cityName, netRevenue: 0, grossSales: 0, units: 0, orders: 0 }
        cur.netRevenue += net
        cur.grossSales += gmv
        cur.units += units
        cur.orders += Number(r.orders ?? units)
        cityAggMap.set(cityName, cur)
      }
      const topCities = [...cityAggMap.values()]
        .sort((a, b) => b.netRevenue - a.netRevenue || b.grossSales - a.grossSales)
        .slice(0, 15)
        .map(c => ({
          city: c.city,
          netRevenue: Math.round(c.netRevenue),
          grossSales: Math.round(c.grossSales),
          units: Math.round(c.units),
          orders: Math.round(c.orders),
        }))

      return {
        window: salesMonthTarget != null ? `Month filter: ${args.month}` : `${qc.effectiveFrom} to ${qc.effectiveTo}`,
        scopedSummary: salesMonthTarget != null || (args.platform && !/^all$/i.test(args.platform))
          ? {
            rowCount: salesFilteredRows.length,
            grossSales: Math.round(scopedGmv),
            netRevenue: Math.round(scopedNet),
            unitsSold: Math.round(scopedUnits),
          }
          : null,
        topCities,
        kpis: {
          grossSales: Math.round(qc.kpis.grossSales),
          netRevenue: Math.round(qc.kpis.netRevenue),
          unitsSold: Math.round(qc.kpis.totalUnits),
          adsSpend: Math.round(qc.kpis.adsSpendTotal || 0),
          netVsInvoiceAfterAds: qc.kpis.netVsInvoiceAfterAds != null ? Math.round(qc.kpis.netVsInvoiceAfterAds) : null,
          netVsProdAfterAds: qc.kpis.netVsProdAfterAds != null ? Math.round(qc.kpis.netVsProdAfterAds) : null,
          netVsGemAfterAds: qc.kpis.netVsGemAfterAds != null ? Math.round(qc.kpis.netVsGemAfterAds) : null,
        },
        channels: channels.map(c => ({
          channel: c.channel,
          gmv: Math.round(c.grossSales),
          netRevenue: Math.round(c.netRevenue),
          units: Math.round(c.unitsSold),
          adsSpend: Math.round(c.adsSpend || 0),
          netProfitAfterAds: c.netProfitAfterAds != null ? Math.round(c.netProfitAfterAds) : null,
          gemOrProdNetAfterAds: c.netVsGemAfterAds != null ? Math.round(c.netVsGemAfterAds) : (c.netVsProdAfterAds != null ? Math.round(c.netVsProdAfterAds) : null),
          suggestedMaxInvCost: c.suggestedMaxInvoiceCost != null ? Number(c.suggestedMaxInvoiceCost.toFixed(1)) : null,
          suggestedMrpFixation: c.suggestedMrpFixation != null ? Math.round(c.suggestedMrpFixation) : null,
        })),
        lastTwoDays: {
          hasTwoDays: qc.lastTwoDays?.hasTwoDays,
          prevDate: qc.lastTwoDays?.prevDate,
          latestDate: qc.lastTwoDays?.latestDate,
          summary: qc.lastTwoDays?.summary ? {
            prevNet: Math.round(qc.lastTwoDays.summary.prevNet),
            curNet: Math.round(qc.lastTwoDays.summary.curNet),
            netDelta: Math.round(qc.lastTwoDays.summary.netDelta),
            netChangePct: Number(qc.lastTwoDays.summary.netChangePct.toFixed(1)),
            achievedPct: Number(qc.lastTwoDays.summary.achievedPct.toFixed(1)),
          } : null,
          channels: dropChannels.map(d => ({
            channel: d.channel,
            prevNet: Math.round(d.prevNet),
            curNet: Math.round(d.curNet),
            netChangePct: d.netChangePct != null ? Number(d.netChangePct.toFixed(1)) : null,
            achievedPct: d.achievedPct != null ? Number(d.achievedPct.toFixed(1)) : null,
            stockoutRate: d.stockoutRate != null ? Number(d.stockoutRate.toFixed(1)) : null,
            topDropCities: d.topDropCities?.slice(0, 3) || [],
            topDropSkus: d.topDropSkus?.slice(0, 3) || [],
            recoverySuggestion: d.recoverySuggestion,
          })),
          topDroppingSkus: (qc.lastTwoDays?.topDroppingSkus || []).slice(0, 8).map(s => ({
            sku: s.canonicalName,
            platform: s.platform,
            netDelta: Math.round(s.netDelta),
            unitsDelta: Math.round(s.unitsDelta),
            recoveryAction: s.recoveryAction,
          })),
        },
        lossSkus: lossSkus.map(s => ({
          sku: s.canonicalName,
          channel: s.salesChannel || s.platform,
          unitsSold: s.unitsSold,
          netRevenue: Math.round(s.netRevenue),
          netVsInvoiceAfterAds: s.netVsInvoiceAfterAds != null ? Math.round(s.netVsInvoiceAfterAds) : null,
          lossRootCause: s.lossRootCause,
        })),
        topSkus: topSkus.map(s => ({
          sku: s.canonicalName,
          channel: s.salesChannel || s.platform,
          unitsSold: s.unitsSold,
          netRevenue: Math.round(s.netRevenue),
          asp: s.asp != null ? Math.round(s.asp) : null,
          stockStatus: s.stockStatus,
        })),
      }
    }

    case 'query_ads_and_keywords': {
      if (!ads) return { available: false, reason: snapshot.dataHealth?.adsError || 'Ads sheets not synced yet.' }
      const campQ = (args.campaignQuery || '').trim().toLowerCase()
      const platforms = filterRowsByPlat(ads.platforms || [], args.platform, p => p.platform)
      const campaigns = filterRowsByPlat(
        (ads.campaigns || []).filter(c => !campQ || normMatch(c.campaignName, campQ)),
        args.platform,
        c => c.platform,
      ).slice(0, 15)
      const keywords = filterRowsByPlat(
        (ads.keywords || []).filter(k => !campQ || (k.campaignNames || []).some(n => normMatch(n, campQ)) || normMatch(k.keyword, campQ)),
        args.platform,
        k => k.platform,
      ).slice(0, 20)
      const roasFixes = filterRowsByPlat(
        (ads.keywordRecs?.roasImprovement || []).filter(r => !campQ || normMatch(r.campaignListText, campQ) || normMatch(r.keyword, campQ)),
        args.platform,
        r => r.platform,
      ).slice(0, 10)

      return {
        kpis: {
          spend: Math.round(ads.kpis.spend),
          adRevenue: Math.round(ads.kpis.adRevenue),
          roas: ads.kpis.roas != null ? Number(ads.kpis.roas.toFixed(2)) : null,
          impressions: ads.kpis.impressions,
          units: ads.kpis.units,
        },
        platforms: platforms.map(p => ({
          channel: p.channelLabel || `${p.platform} ${p.accountType}`,
          spend: Math.round(p.spend),
          adRevenue: Math.round(p.adRevenue),
          roas: p.roas != null ? Number(p.roas.toFixed(2)) : null,
          units: p.units,
        })),
        campaigns: campaigns.map(c => ({
          campaignName: c.campaignName,
          channel: c.channelLabel || `${c.platform} ${c.accountType}`,
          status: c.status,
          spend: Math.round(c.spend),
          adRevenue: Math.round(c.adRevenue),
          roas: c.roas != null ? Number(c.roas.toFixed(2)) : null,
          recommendedAction: c.recommendedAction,
        })),
        keywordSummary: {
          totalKeywords: ads.keywords?.length || 0,
          matchedKeywords: keywords.length,
          topKeywords: keywords.slice(0, 12).map(k => ({
            keyword: k.keyword,
            channel: k.channelLabel,
            campaignName: k.campaignListText,
            status: k.status,
            bidDirection: k.bidDirection,
            spend: Math.round(k.spend),
            suggestedSpend: k.suggestedSpend,
            suggestedCpm: k.suggestedCpm,
            adRevenue: Math.round(k.adRevenue),
            roas: k.roas != null ? Number(k.roas.toFixed(2)) : null,
            units: k.units,
          })),
          roasFixes: roasFixes.map(r => ({
            keyword: r.keyword,
            channel: r.channel,
            campaignName: r.campaignListText,
            spend: Math.round(r.spend),
            roas: r.roas != null ? Number(r.roas.toFixed(2)) : null,
            suggestedKeyword: r.suggestedKeyword,
            matchedWinnerCampaign: r.matchedWinnerCampaign,
            targetCpm: r.targetCpm,
            action: r.action,
          })),
        },
        waste: {
          zeroOrderSpend: Math.round(ads.waste?.zeroOrderSpend || 0),
          belowBreakEvenSpend: Math.round(ads.waste?.belowBreakEvenSpend || 0),
          projectedRoas: ads.waste?.projectedRoas != null ? Number(ads.waste.projectedRoas.toFixed(2)) : null,
        },
        twoPeriods: ads.twoPeriods ? {
          daily: ads.twoPeriods.daily ? {
            prevKey: ads.twoPeriods.daily.prevKey,
            curKey: ads.twoPeriods.daily.curKey,
            segments: (ads.twoPeriods.daily.segments || []).slice(0, 6),
          } : null,
          monthly: ads.twoPeriods.monthly ? {
            prevKey: ads.twoPeriods.monthly.prevKey,
            curKey: ads.twoPeriods.monthly.curKey,
            segments: (ads.twoPeriods.monthly.segments || []).slice(0, 6),
          } : null,
        } : null,
      }
    }

function resolveMonthFilter(raw = '') {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return null
  if (/^\d{4}-\d{2}$/.test(s)) return s
  const idx = MONTH_NAMES.findIndex(m => s === m.toLowerCase() || s.startsWith(m.toLowerCase()))
  return idx >= 0 ? idx : null
}

function rowMatchesMonth(row, target) {
  if (target == null) return true
  const d = parseMMDDDate(row?.['PO Date(MM-DD-YYYY)'] || row?.['PO Date'] || row?.['Date'])
  if (!d) return false
  if (typeof target === 'string') {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    return key === target
  }
  return d.getMonth() === target
}

    case 'query_orders_dispatch_po': {
      const rows = snapshot.masterPoRows || []
      const uniq = uniqueByPO(rows)
      const today = new Date()
      const baseDate = new Date(today.getFullYear(), today.getMonth(), today.getDate())
      const monthTarget = resolveMonthFilter(args.month)

      let matches = uniq
      let filteredRaw = rows
      if (monthTarget != null) {
        matches = matches.filter(r => rowMatchesMonth(r, monthTarget))
        filteredRaw = filteredRaw.filter(r => rowMatchesMonth(r, monthTarget))
      }
      if (args.poNumber) {
        matches = matches.filter(r => normMatch(r['PO Number'], args.poNumber))
      }
      if (args.platform && !/^all$/i.test(args.platform)) {
        matches = matches.filter(r => normMatch(r['Platform'], args.platform))
        filteredRaw = filteredRaw.filter(r => normMatch(r['Platform'], args.platform))
      }
      if (args.city) {
        matches = matches.filter(r => normMatch(r['City'] ?? r['City '] ?? r['CITY'], args.city))
      }
      if (args.status) {
        const st = args.status.toLowerCase()
        if (st === 'open' || st === 'pending') {
          matches = matches.filter(r => !isClosedPOStatus(r['Status']))
        } else if (st === 'near_expiry') {
          matches = matches.filter(r => {
            if (isClosedPOStatus(r['Status'])) return false
            const exp = parseMMDDDate(r['PO Expiry Date'] || r['PO Expiry(MM-DD-YYYY)'] || r['Expiry Date'] || r['Appointment Date(MM-DD-YYYY)'])
            return exp && Math.round((exp - baseDate) / 86400000) <= 3
          })
        } else {
          matches = matches.filter(r => normMatch(r['Status'], st))
        }
      }

      const byPlatMap = new Map()
      let totalTonnageKg = 0
      let dispatchedTonnageKg = 0
      let pendingTonnageKg = 0
      for (const r of matches) {
        const plat = r['Platform'] || 'Unknown'
        const wt = num(r['Tonnage']) || num(r['Weight KG'])
        const inv = num(r['Invoice Value']) || num(r['PO Value']) || num(r['Landing Cost'])
        const st = String(r['Status'] || '').trim().toLowerCase()
        const isDisp = st === 'delivered' || st === 'in-transit' || st === 'in transit' || st === 'dispatched'
        totalTonnageKg += wt
        if (isDisp) dispatchedTonnageKg += wt
        else if (!isClosedPOStatus(r['Status'])) pendingTonnageKg += wt
        const cur = byPlatMap.get(plat) || { platform: plat, pos: 0, tonnageKg: 0, value: 0 }
        cur.pos += 1
        cur.tonnageKg += wt
        cur.value += inv
        byPlatMap.set(plat, cur)
      }

      const effectiveOil = monthTarget != null || (args.platform && !/^all$/i.test(args.platform))
        ? buildOilDispatchSummary(filteredRaw)
        : snapshot.oilSummary

      const poDetails = matches.slice(0, 15).map(r => {
        const exp = parseMMDDDate(r['PO Expiry Date'] || r['PO Expiry(MM-DD-YYYY)'] || r['Expiry Date'] || r['Appointment Date(MM-DD-YYYY)'])
        const daysLeft = exp ? Math.round((exp - baseDate) / 86400000) : null
        return {
          poNumber: r['PO Number'],
          platform: r['Platform'],
          city: r['City'] ?? r['City '] ?? r['CITY'] ?? '',
          state: r['State'] || '',
          status: r['Status'] || '',
          poDate: r['PO Date(MM-DD-YYYY)'] || r['PO Date'] || '',
          appointmentDate: r['Appointment Date(MM-DD-YYYY)'] || '',
          expiryDaysLeft: daysLeft,
          poQty: num(r['PO Qty']),
          deliveredQty: num(r['Delivered QTY'] ?? r['Delivered Qty']),
          weightKg: num(r['Tonnage']) || num(r['Weight KG']),
          invoiceValue: num(r['Invoice Value']) || num(r['PO Value']) || num(r['Landing Cost']),
          transporter: r['Transporter'] || r['Courier'] || '',
        }
      })

      return {
        summary: {
          uniquePOs: poSummary.uniquePoCount ?? 0,
          openPOs: poSummary.openPoCount ?? 0,
          deliveredPOs: poSummary.deliveredCount ?? 0,
          fillRatePct: poSummary.fillRatePct ?? 0,
          nearExpiryUrgent: poSummary.nearExpiryCount ?? 0,
          byMonth: (poSummary.byMonth || []).map(m => ({
            monthKey: m.monthKey,
            label: m.label,
            pos: m.totalPos,
            openPos: m.openPos,
            totalTonnageKg: Math.round(m.totalTonnageKg),
            dispatchedTonnageKg: Math.round(m.dispatchedTonnageKg),
            pendingTonnageKg: Math.round(m.pendingTonnageKg),
          })),
        },
        scopeTonnage: {
          month: args.month || 'All',
          matchedPOs: matches.length,
          totalTonnageKg: Math.round(totalTonnageKg),
          dispatchedTonnageKg: Math.round(dispatchedTonnageKg),
          pendingTonnageKg: Math.round(pendingTonnageKg),
          byPlatform: [...byPlatMap.values()].sort((a, b) => b.tonnageKg - a.tonnageKg).map(p => ({ ...p, tonnageKg: Math.round(p.tonnageKg), value: Math.round(p.value) })),
        },
        matchedCount: matches.length,
        matchedPOs: poDetails,
        oilDispatchSummary: args.oilSummary !== false ? {
          rows: (effectiveOil?.rows || []).map(o => ({
            oilCategory: o.oilCategory,
            totalPoCount: o.totalPoCount,
            tonnageKg: Math.round(o.tonnage),
            dispatchedTonnageKg: Math.round(o.dispatchedTonnage),
            pendingTonnageKg: Math.round(o.pendingTonnage),
            boxes: Math.round(o.boxes),
            sharePct: Number(o.tonnageSharePct.toFixed(1)),
          })),
          totals: effectiveOil?.totals ? {
            tonnageKg: Math.round(effectiveOil.totals.tonnage),
            dispatchedTonnageKg: Math.round(effectiveOil.totals.dispatchedTonnage),
            pendingTonnageKg: Math.round(effectiveOil.totals.pendingTonnage),
          } : null,
        } : undefined,
      }
    }

    case 'query_logistics_freight': {
      if (!logi || !logiSum) return { available: false, reason: 'Master PO logistics data not loaded.' }
      const carriers = (logiSum.carriers || [])
        .filter(c => !args.transporter || normMatch(c.carrier, args.transporter))
        .map(c => ({
          carrier: c.carrier,
          shipments: c.shipments,
          cost: Math.round(c.cost),
          tonnageKg: Math.round(c.tonnage),
          avgRatePerKg: Number((c.avgRate || 0).toFixed(2)),
          avgTransitDays: c.avgTransitDays != null ? Number(c.avgTransitDays.toFixed(1)) : null,
          slaOnTimePct: c.slaOnTimePct != null ? Number(c.slaOnTimePct.toFixed(1)) : null,
          rtoRatePct: Number((c.rtoRatePct || 0).toFixed(1)),
        }))
      const platforms = filterRowsByPlat(logiSum.platforms || [], args.platform, p => p.platform)
        .map(p => ({
          platform: p.platform,
          shipments: p.shipments,
          freightCost: Math.round(p.cost),
          tonnageKg: Math.round(p.tonnage),
          avgCostPerKg: Number((p.avgRate || 0).toFixed(2)),
          recommendedCarrier: p.recommendedCarrier,
        }))
      const pending = filterRowsByPlat(logi.pendingDispatchPos || [], args.platform, p => p.platform)
        .filter(p => !args.transporter || normMatch(p.recommendedCarrier, args.transporter))
        .slice(0, 15)
        .map(p => ({
          poNumber: p.poNumber,
          platform: p.platform,
          location: p.location,
          operatingZone: p.operatingZone,
          weightKg: Math.round(p.weightKg || 0),
          recommendedCarrier: p.recommendedCarrier,
          estCost: p.estCost != null ? Math.round(p.estCost) : null,
          reason: p.recommendationReason,
          nearExpiry: Boolean(p.isNearExpiry),
        }))

      return {
        overview: {
          shipments: logiSum.totalShipments,
          totalCost: Math.round(logiSum.totalCost),
          totalTonnageKg: Math.round(logiSum.totalTonnage),
          avgCostPerKg: Number((logiSum.avgRate || 0).toFixed(2)),
          slaOnTimePct: logiSum.slaOnTimePct != null ? Number(logiSum.slaOnTimePct.toFixed(1)) : null,
          pendingDispatchCount: (logi.pendingDispatchPos || []).length,
          potentialSavingsRs: Math.round(logiSum.totalPotentialSavings || 0),
        },
        carriers,
        platforms,
        pendingRecommendations: pending,
      }
    }

    case 'query_pricing_margins': {
      if (!pricing) return { available: false, reason: snapshot.dataHealth?.pricingError || 'Pricing Details sheet not loaded yet.' }
      let rows = filterRowsByPlat(pricing.rows || [], args.platform, r => r.displayPlatform || r.salesPlatform)
      if (args.skuQuery) rows = rows.filter(r => normMatch(r.productName, args.skuQuery) || normMatch(r.skuCode, args.skuQuery))
      if (args.priority) rows = rows.filter(r => normMatch(r.priorityFlag, args.priority))
      const sorted = [...rows].sort((a, b) => (a.netUnitProfit ?? 0) - (b.netUnitProfit ?? 0))
      return {
        summary: pricing.summary,
        matchedCount: sorted.length,
        skus: sorted.slice(0, 15).map(r => ({
          platform: r.displayPlatform,
          skuCode: r.skuCode,
          productName: r.productName,
          mrp: r.mrp,
          sellingPrice: r.sellingPrice,
          totalCostPerUnit: r.totalCostPerUnit != null ? Number(r.totalCostPerUnit.toFixed(1)) : null,
          netUnitProfit: r.netUnitProfit != null ? Number(r.netUnitProfit.toFixed(1)) : null,
          suggestedBilling: r.channelMode === 'blinkit' ? r.suggestedInvoiceCost : r.suggestedNlc,
          suggestedSellingOrAsp: r.channelMode === 'amazon' ? r.suggestedAsp : r.suggestedSellingPrice,
          suggestedMrp: r.suggestedMrp,
          safePromoPct: r.suggestedOfferPct != null ? Number(r.suggestedOfferPct.toFixed(1)) : null,
          compMinBrand: r.compMinBrand,
          compMinPrice: r.compMinPrice,
          doiDays: r.doiDays != null ? Math.round(r.doiDays) : null,
          priorityFlag: r.priorityFlag,
          action: r.priceAction,
        })),
      }
    }

    case 'query_inventory_stock': {
      if (!qc) return { available: false, reason: 'Inventory feed not loaded yet.' }
      let rows = filterRowsByPlat(qc.skuActionGrid || [], args.platform, r => r.platform)
      if (args.skuQuery) rows = rows.filter(r => normMatch(r.canonicalName || r.productName, args.skuQuery))
      if (args.oosOnly) {
        rows = rows.filter(r => r.stockStatus === 'Out of Stock' || r.stockStatus === 'Critical (<7d)' || (r.oosNodes ?? 0) > 0)
      }
      return {
        overallStockoutRatePct: qc.kpis.stockoutRate != null ? Number(qc.kpis.stockoutRate.toFixed(1)) : null,
        stockedOutNodes: qc.kpis.stockedOutNodes,
        totalInvNodes: qc.kpis.totalInvNodes,
        totalStockUnits: Math.round(qc.kpis.totalStockUnits || 0),
        amazonVendorSourceableOosPct: qc.kpis.amazonSourceableOosPct != null ? Number(qc.kpis.amazonSourceableOosPct.toFixed(1)) : null,
        matchedCount: rows.length,
        skus: rows.slice(0, 18).map(s => ({
          sku: s.canonicalName,
          platform: s.salesChannel || s.platform,
          currentStock: s.currentStock,
          dailyRunRate: s.dailyRunRate != null ? Number(s.dailyRunRate.toFixed(1)) : null,
          doiDays: s.doi != null ? Math.round(s.doi) : null,
          oosNodes: s.oosNodes,
          totalNodes: s.totalNodes,
          openPoQty: s.openPoQty,
          stockStatus: s.stockStatus,
        })),
      }
    }

    case 'query_jiomart_and_lookup': {
      const q = (args.query || '').trim()
      const ql = q.toLowerCase()
      const pos = uniqueByPO(snapshot.masterPoRows || [])
        .filter(r => ql && (normMatch(r['PO Number'], ql) || normMatch(r['Product'] || r['SKU Name'], ql) || normMatch(r['City'] ?? r['City '] ?? r['CITY'], ql)))
        .slice(0, 6)
        .map(r => ({
          poNumber: r['PO Number'],
          platform: r['Platform'],
          city: r['City'] ?? r['City '] ?? r['CITY'] ?? '',
          status: r['Status'],
          invoiceValue: num(r['Invoice Value']) || num(r['PO Value']),
        }))
      const salesSkus = (qc?.skuActionGrid || [])
        .filter(s => ql && normMatch(s.canonicalName || s.productName, ql))
        .slice(0, 6)
        .map(s => ({
          sku: s.canonicalName,
          platform: s.salesChannel || s.platform,
          unitsSold: s.unitsSold,
          netRevenue: Math.round(s.netRevenue),
          currentStock: s.currentStock,
          stockStatus: s.stockStatus,
        }))
      const pricingSkus = (pricing?.rows || [])
        .filter(r => ql && (normMatch(r.productName, ql) || normMatch(r.skuCode, ql)))
        .slice(0, 6)
        .map(r => ({
          platform: r.displayPlatform,
          skuCode: r.skuCode,
          productName: r.productName,
          netUnitProfit: Math.round(r.netUnitProfit || 0),
          suggestedMrp: r.suggestedMrp,
        }))
      const kwMatches = (ads?.keywords || [])
        .filter(k => ql && (normMatch(k.keyword, ql) || normMatch(k.campaignListText, ql)))
        .slice(0, 6)
        .map(k => ({
          keyword: k.keyword,
          campaignName: k.campaignListText,
          channel: k.channelLabel,
          spend: Math.round(k.spend),
          roas: k.roas != null ? Number(k.roas.toFixed(2)) : null,
        }))
      return {
        query: q,
        jiomart: jiomart?.metrics ? {
          orders: jiomart.metrics.totalOrders ?? jiomart.orders?.length ?? 0,
          gmvRs: Math.round((jiomart.metrics.gmv || 0) / 100),
          netSalesRs: Math.round((jiomart.metrics.netSales || 0) / 100),
          deliveredOrders: jiomart.metrics.delivered ?? 0,
        } : { available: false, reason: jiomart?.error || 'JioMart sheet not synced.' },
        matches: { pos, salesSkus, pricingSkus, kwMatches },
      }
    }

    case 'audit_data_health': {
      const pseudoFeed = {
        sourceData: {
          sales: snapshot.salesRows || [],
          ads: [],
          health: snapshot.dataHealth?.feedHealth || [],
        },
      }
      const pseudoExtra = {
        adsRows: snapshot.dataHealth?.detailedAdsRows || [],
        adsError: snapshot.dataHealth?.adsError || '',
        jiomart: snapshot.jiomart || null,
      }
      const rulebook = buildExecutiveRulebook({
        masterPoRows: snapshot.masterPoRows || [],
        salesFeed: pseudoFeed,
        extraData: pseudoExtra,
        snapshot,
        globalPlatform: snapshot.globalPlatform || 'All',
        preset: '7d',
      })
      return buildDataHealthAudit({
        masterPoRows: snapshot.masterPoRows || [],
        salesFeed: pseudoFeed,
        extraData: pseudoExtra,
        rulebook,
      })
    }

    default:
      return { error: `Unknown tool: ${toolName}` }
  }
}

const TOOL_PROVENANCE_MAP = {
  get_executive_overview: `${METRIC_DEFINITIONS.contribution_margin.formula} | Sources: Master PO_Data, Raw Sales, Ads (7 tabs), JioMart`,
  query_sales_and_drop: `${METRIC_DEFINITIONS.net_sales.formula} | Sources: Raw Sales (Amazon, Instamart, Blinkit), Ads`,
  query_ads_and_keywords: `${METRIC_DEFINITIONS.ad_spend.formula} · ROAS = Ad Revenue ÷ Spend | Sources: Ads (7 tabs)`,
  query_orders_dispatch_po: `Unique PO totals by PO Number; Fill Rate = Delivered Qty ÷ PO Qty × 100 | Source: Master PO_Data`,
  query_logistics_freight: `${METRIC_DEFINITIONS.logistics_pct.formula} | Sources: Master PO_Data + Carrier Rules`,
  query_pricing_margins: `Unit P&L = Billing/ASP − (Prod + Ads/u + Freight/u + ₹5 Office + ₹5 Return) | Sources: Pricing Details, Sales, Inventory`,
  query_inventory_stock: `DOI = Current Stock ÷ Daily Run Rate (DRR); <7d DOI = Critical | Sources: Channel Inventory + Raw Sales`,
  query_jiomart_and_lookup: `JioMart Net = Unique shipment Net Payable (Main Data ∩ Payment Data) | Sources: JioMart + All Sheets`,
  audit_data_health: `Compares max date per feed vs newest active date; flags >1d lag, missing COGS, and Ad-vs-Net discrepancy`,
}

function withProvenance(res) {
  const unique = [...new Set(res?.usedTools || [])]
  const lines = unique.map(t => TOOL_PROVENANCE_MAP[t]).filter(Boolean)
  return {
    ...res,
    provenance: lines[0] || TOOL_PROVENANCE_MAP.get_executive_overview,
  }
}

function detectPlatform(ql) {
  const norm = ql.replace(/\bblink\s+it\b/g, 'blinkit')
  if (norm.includes('blinkit seller') || /\bn\.?t\.?h\b/.test(norm)) return 'Blinkit Seller'
  if (norm.includes('blinkit vendor')) return 'Blinkit Vendor'
  if (norm.includes('blinkit')) return 'Blinkit'
  if (norm.includes('instamart') || norm.includes('swiggy')) return 'Swiggy Instamart'
  if (norm.includes('amazon')) return 'Amazon Vendor'
  return 'All'
}

export function runLocalSmartQuery(question = '', snapshot = {}) {
  const res = runLocalSmartQueryCore(question, snapshot)
  return withProvenance(res)
}

function runLocalSmartQueryCore(question = '', snapshot = {}) {
  const q = String(question || '').trim()
  const ql = q.toLowerCase()
  const platform = detectPlatform(ql)
  const actions = []
  const usedTools = []

  // 0. Data health, sheet lag, missing cost, or discrepancy audit
  if (/data\s*health|sheet\s*lag|freshness|discrepanc|audit|missing\s*cost|unmapped|stale/i.test(ql)) {
    usedTools.push('audit_data_health')
    const audit = executeDashboardTool('audit_data_health', {}, snapshot)
    actions.push({ type: 'tab', label: 'Dashboard Overview', tab: 'dashboard' })
    actions.push({ type: 'tab', label: 'Settings & Sources', tab: 'settings' })
    const lines = [
      `### Data Health & Reconciliation Audit (${audit.overallStatus.toUpperCase()})`,
      `- **Reference Date:** ${audit.referenceIso || '—'} · **Lagging Feeds:** ${audit.laggingFeeds.length} · **Discrepancies:** ${audit.discrepancies.length}`,
      '',
      '**Feed Freshness:**',
      ...audit.feeds.map(f => `- **${f.label}:** ${f.rows.toLocaleString('en-IN')} rows · Latest **${f.latestDate || '—'}** (${f.status}${f.lagDays ? `, -${f.lagDays}d` : ''})`),
    ]
    if (audit.discrepancies.length > 0) {
      lines.push('', '**Discrepancies & Cost Gaps:**')
      for (const d of audit.discrepancies) {
        lines.push(`- **${d.title}:** ${d.detail}`)
      }
    }
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 1. Direct PO number lookup
  const poMatch = q.match(/\b(PO[-/\w\d]{3,}|\d{7,})\b/i)
  if (poMatch) {
    usedTools.push('query_orders_dispatch_po', 'query_logistics_freight')
    const poRes = executeDashboardTool('query_orders_dispatch_po', { poNumber: poMatch[1] }, snapshot)
    const logiRes = executeDashboardTool('query_logistics_freight', {}, snapshot)
    const matched = poRes.matchedPOs || []
    if (matched.length > 0) {
      const p = matched[0]
      const pendingRec = (logiRes.pendingRecommendations || []).find(x => normMatch(x.poNumber, p.poNumber))
      actions.push({ type: 'po', label: `Open PO ${p.poNumber}`, poNumber: p.poNumber })
      actions.push({ type: 'tab', label: 'Go to Orders', tab: 'orders' })
      const lines = [
        `### PO Lookup: \`${p.poNumber}\``,
        `- **Platform & City:** ${p.platform} · ${p.city || '—'} ${p.state ? `(${p.state})` : ''}`,
        `- **Status:** ${p.status} · **Fill / Qty:** ${p.deliveredQty}/${p.poQty} units (${kgFmt(p.weightKg)})`,
        `- **Invoice / PO Value:** ${inr(p.invoiceValue)} · **Expiry Urgency:** ${p.expiryDaysLeft != null ? `${p.expiryDaysLeft} days` : '—'}`,
      ]
      if (pendingRec) {
        lines.push(`- **Suggested Transporter:** **${pendingRec.recommendedCarrier}** (${pendingRec.operatingZone}) · Est. Freight ${inr(pendingRec.estCost)} — ${pendingRec.reason}`)
        actions.push({ type: 'tab', label: 'View in Logistics', tab: 'logistics' })
      } else if (p.transporter) {
        lines.push(`- **Assigned Transporter:** ${p.transporter}`)
      }
      return { markdown: lines.join('\n'), actions, usedTools }
    }
  }

  // 2. Last 2 Days Drop / Recovery
  if (/drop|last\s*2\s*days|yesterday|recover|declin|down/i.test(ql)) {
    usedTools.push('query_sales_and_drop')
    const s = executeDashboardTool('query_sales_and_drop', { platform }, snapshot)
    if (s.available === false) {
      return { markdown: `Q-Commerce Sales data is still loading or unavailable. Click **Sync All Live Sheets** above.`, actions: [{ type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' }], usedTools }
    }
    actions.push({ type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' })
    const sum = s.lastTwoDays?.summary
    const lines = [
      `### Last 2 Days Performance (${s.lastTwoDays?.prevDate || 'Prev'} → ${s.lastTwoDays?.latestDate || 'Latest'})`,
      sum
        ? `- **Total Net:** ${inr(sum.prevNet)} → **${inr(sum.curNet)}** (**${pct(sum.netChangePct)}**, ${sum.achievedPct}% achieved)`
        : '- Two daily dates not yet separated in the active sales rows.',
      '',
      '**Channel Breakdown:**',
      ...(s.lastTwoDays?.channels || []).map(c =>
        `- **${c.channel}:** ${inr(c.prevNet)} → ${inr(c.curNet)} (${c.netChangePct != null ? pct(c.netChangePct) : '—'}) · Stockout: ${c.stockoutRate != null ? `${c.stockoutRate}%` : '—'}\n  - *Recovery:* ${c.recoverySuggestion}`
      ),
    ]
    if ((s.lastTwoDays?.topDroppingSkus || []).length > 0) {
      lines.push('', '**Top Dropping SKUs:**')
      for (const sk of s.lastTwoDays.topDroppingSkus.slice(0, 5)) {
        lines.push(`- **${sk.sku}** (${sk.platform}): ${inr(sk.netDelta)} (${sk.unitsDelta}u) — ${sk.recoveryAction}`)
      }
    }
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 3. Ads, ROAS, Keywords, Campaigns, Wasted Spend
  if (/ad\b|ads\b|roas|keyword|campaign|wasted|cpm|acos|booster/i.test(ql)) {
    usedTools.push('query_ads_and_keywords')
    const a = executeDashboardTool('query_ads_and_keywords', { platform }, snapshot)
    if (a.available === false) {
      return { markdown: `Ads data failed or is still loading (${a.reason}).`, actions: [{ type: 'tab', label: 'Open Ads Tab', tab: 'ads' }], usedTools }
    }
    actions.push({ type: 'tab', label: 'Open Ads & Keywords', tab: 'ads' })
    const lines = [
      `### Live Ads & Keyword Intelligence (${platform})`,
      `- **Total Spend:** ${inr(a.kpis.spend)} · **Ad Revenue:** ${inr(a.kpis.adRevenue)} · **Blended ROAS:** ${a.kpis.roas != null ? `${a.kpis.roas}x` : '—'}`,
      `- **Zero-Order Wasted Spend:** ${inr(a.waste.zeroOrderSpend)} · **Below Break-Even Spend:** ${inr(a.waste.belowBreakEvenSpend)}`,
      '',
      '**Channel Breakdown:**',
      ...(a.platforms || []).map(p => `- **${p.channel}:** Spend ${inr(p.spend)} → Rev ${inr(p.adRevenue)} (**${p.roas ?? 0}x ROAS**) · ${p.units ?? 0} units`),
    ]
    if ((a.keywordSummary?.roasFixes || []).length > 0) {
      lines.push('', '**Top Keyword ROAS Fixes (with Campaign Name):**')
      for (const r of a.keywordSummary.roasFixes.slice(0, 5)) {
        lines.push(`- **${r.keyword}** (*${r.campaignName}* · ${r.channel}): ${inr(r.spend)} at ${r.roas}x → Try **${r.suggestedKeyword}** · ${r.action}`)
      }
    } else if ((a.campaigns || []).length > 0) {
      lines.push('', '**Top Campaigns:**')
      for (const c of a.campaigns.slice(0, 5)) {
        lines.push(`- **${c.campaignName}** (${c.channel}): ${c.status} · Spend ${inr(c.spend)}, ROAS ${c.roas ?? 0}x — ${c.recommendedAction}`)
      }
    }
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 4. Pricing, MRP, Margin, Competitor, Promo
  if (/pric|mrp|margin|competitor|promo|offer|nlc|asp|invoice cost/i.test(ql)) {
    usedTools.push('query_pricing_margins')
    const p = executeDashboardTool('query_pricing_margins', { platform }, snapshot)
    if (p.available === false) {
      return { markdown: `Pricing sheet could not be loaded (${p.reason}).`, actions: [{ type: 'tab', label: 'Open Pricing & MRP', tab: 'pricing' }], usedTools }
    }
    actions.push({ type: 'tab', label: 'Open Pricing & MRP', tab: 'pricing' })
    const lines = [
      `### Pricing, Margins & MRP Fixation (${p.matchedCount} SKUs matched)`,
      `- **Portfolio Summary:** ${p.summary?.skuCount || 0} SKUs · **${p.summary?.lossSkus || 0} Loss SKUs** · **${p.summary?.mrpRevisionCount || 0} Need MRP Revision**`,
      '',
      '**Lowest-Margin / Priority SKUs:**',
      ...(p.skus || []).slice(0, 6).map(r =>
        `- **${r.productName}** (${r.platform}): Sell ${inr(r.sellingPrice)} vs Cost ${inr(r.totalCostPerUnit)} (P&L **${inr(r.netUnitProfit)}/u**) · Suggested Sell **${inr(r.suggestedSellingOrAsp)}**, MRP **${inr(r.suggestedMrp)}**, Safe Promo **${r.safePromoPct != null ? `${r.safePromoPct}%` : '—'}** (${r.compMinBrand ? `${r.compMinBrand}: ${inr(r.compMinPrice)}` : 'No comp'})`
      ),
    ]
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 5. Logistics, Transporter, Freight, Rivigo, CXL, LCC, Own Vehicle, Pon Pure
  if (/logistic|freight|transporter|courier|rivigo|cxl|lcc|own vehicle|pon pure|cost per kg/i.test(ql)) {
    usedTools.push('query_logistics_freight')
    const l = executeDashboardTool('query_logistics_freight', { platform }, snapshot)
    if (l.available === false) {
      return { markdown: `Logistics data not available yet.`, actions: [{ type: 'tab', label: 'Open Logistics', tab: 'logistics' }], usedTools }
    }
    actions.push({ type: 'tab', label: 'Open Logistics Tab', tab: 'logistics' })
    const lines = [
      `### Logistics Cost & Transporter Recommendations`,
      `- **Dispatched Shipments:** ${l.overview.shipments} · **Total Freight:** ${inr(l.overview.totalCost)} · **Avg Cost/KG:** ₹${l.overview.avgCostPerKg}/KG · **SLA On-Time:** ${l.overview.slaOnTimePct ?? '—'}%`,
      `- **Pending Dispatch Queue:** ${l.overview.pendingDispatchCount} POs · **Potential Savings:** ${inr(l.overview.potentialSavingsRs)}`,
      '',
      '**Carrier Scorecard:**',
      ...(l.carriers || []).slice(0, 6).map(c => `- **${c.carrier}:** ${c.shipments} POs · ${inr(c.cost)} (₹${c.avgRatePerKg}/KG · ${c.avgTransitDays ?? '—'}d transit · RTO ${c.rtoRatePct}%)`),
      '',
      '**Top Pending PO Suggestions:**',
      ...(l.pendingRecommendations || []).slice(0, 5).map(p => `- **${p.poNumber}** (${p.platform} · ${p.location}): Use **${p.recommendedCarrier}** (${kgFmt(p.weightKg)}, est. ${inr(p.estCost)})`),
    ]
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 6. Stock / Inventory / OOS / DOI
  if (/stock|inventory|oos|stockout|doi|out of stock/i.test(ql)) {
    usedTools.push('query_inventory_stock')
    const inv = executeDashboardTool('query_inventory_stock', { platform, oosOnly: /oos|out of stock|stockout|low/i.test(ql) }, snapshot)
    if (inv.available === false) {
      return { markdown: `Inventory data not synced yet.`, actions: [{ type: 'tab', label: 'Open Inventory', tab: 'inventory' }, { type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' }], usedTools }
    }
    actions.push({ type: 'tab', label: 'Open Channel Stock', tab: 'stock' }, { type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' })
    const lines = [
      `### Inventory & Stockout Health`,
      `- **Overall Stockout Rate:** ${inv.overallStockoutRatePct ?? '—'}% (${inv.stockedOutNodes}/${inv.totalInvNodes} nodes OOS) · **Live Stock:** ${inv.totalStockUnits?.toLocaleString('en-IN') || 0} units`,
      `- **Amazon Vendor Sourceable OOS:** ${inv.amazonVendorSourceableOosPct != null ? `${inv.amazonVendorSourceableOosPct}%` : '—'}`,
      '',
      '**Priority Stock Rows:**',
      ...(inv.skus || []).slice(0, 8).map(s => `- **${s.sku}** (${s.platform}): **${s.stockStatus}** · Stock ${s.currentStock ?? '—'}u · DOI ${s.doiDays ?? '—'}d · Open PO ${s.openPoQty ?? 0}u`),
    ]
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 7. Dispatch, Tonnage, Oil-wise summary, Near Expiry, Pending POs
  const monthHit = ql.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\b/i)
  if (/tonnage|dispatch|oil|groundnut|sunflower|coconut|sesame|mustard|olive|puja|expiry|pending po|open po|fill rate/i.test(ql)) {
    usedTools.push('query_orders_dispatch_po')
    const d = executeDashboardTool('query_orders_dispatch_po', {
      platform,
      month: monthHit ? monthHit[1] : undefined,
      status: /expiry|pending|open/i.test(ql) ? (/expiry/i.test(ql) ? 'near_expiry' : 'open') : undefined,
      oilSummary: true,
    }, snapshot)
    actions.push({ type: 'tab', label: 'Open Dispatch Tab', tab: 'dispatch' }, { type: 'tab', label: 'Open Orders Tab', tab: 'orders' })
    const scope = d.scopeTonnage || {}
    const lines = [
      `### ${monthHit ? `${monthHit[1].toUpperCase()} ` : ''}PO Dispatch & Tonnage Summary`,
      `- **Matched POs:** ${scope.matchedPOs ?? d.summary.uniquePOs} · **Total Tonnage:** **${kgFmt(scope.totalTonnageKg)}** (**Dispatched:** ${kgFmt(scope.dispatchedTonnageKg)} · **Pending:** ${kgFmt(scope.pendingTonnageKg)})`,
      `- **All-Months Totals:** ${d.summary.uniquePOs} POs · ${d.summary.openPOs} Open · Fill Rate **${d.summary.fillRatePct}%** · ${d.summary.nearExpiryUrgent} Near-Expiry (≤3d)`,
    ]
    if ((scope.byPlatform || []).length > 0) {
      lines.push('', '**Platform Tonnage Breakdown:**', ...scope.byPlatform.map(p => `- **${p.platform}:** ${p.pos} POs · **${kgFmt(p.tonnageKg)}** (${inr(p.value)})`))
    }
    lines.push(
      '',
      '**Oil-Wise Tonnage Summary:**',
      ...(d.oilDispatchSummary?.rows || []).slice(0, 8).map(o => `- **${o.oilCategory}:** ${kgFmt(o.tonnageKg)} total (${o.sharePct}%) — Dispatched ${kgFmt(o.dispatchedTonnageKg)} · Pending ${kgFmt(o.pendingTonnageKg)}`),
    )
    if ((d.matchedPOs || []).length > 0 && /expiry|pending|open/i.test(ql)) {
      lines.push('', '**Urgent Open / Matched POs:**')
      for (const p of d.matchedPOs.slice(0, 5)) {
        lines.push(`- **${p.poNumber}** (${p.platform} · ${p.city}): ${p.status} · ${kgFmt(p.weightKg)} · Expiry ${p.expiryDaysLeft != null ? `${p.expiryDaysLeft}d` : '—'}`)
      }
    }
    return { markdown: lines.join('\n'), actions, usedTools }
  }

  // 8. JioMart or Specific SKU / Entity Lookup
  if (/jiomart|jio mart/i.test(ql)) {
    usedTools.push('query_jiomart_and_lookup')
    const j = executeDashboardTool('query_jiomart_and_lookup', { query: 'jiomart' }, snapshot)
    actions.push({ type: 'tab', label: 'Open Jio Mart Tab', tab: 'jiomart' })
    return {
      markdown: j.jiomart?.available === false
        ? `### JioMart Summary\nJioMart tabs are not loaded yet (${j.jiomart.reason}).`
        : `### JioMart Summary\n- **Orders:** ${j.jiomart.orders} (Delivered: ${j.jiomart.deliveredOrders})\n- **GMV:** ${inr(j.jiomart.gmvRs)} · **Net Payable Sales:** ${inr(j.jiomart.netSalesRs)}`,
      actions,
      usedTools,
    }
  }

  // 9. P&L / Sales / Cities / Channel comparison
  if (/city|cities|selling|sales|gmv|p&l|pnl|profit|loss|revenue|blinkit|blink\s+it|instamart|amazon/i.test(ql)) {
    usedTools.push('query_sales_and_drop')
    const s = executeDashboardTool('query_sales_and_drop', {
      platform,
      month: monthHit ? monthHit[1] : undefined,
      focus: /city|cities/i.test(ql) ? 'cities' : undefined,
    }, snapshot)
    if (s.available !== false) {
      actions.push({ type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' })
      const scope = s.scopedSummary
      const scopeLabel = `${platform !== 'All' ? `${platform} · ` : ''}${monthHit ? monthHit[1].toUpperCase() : s.window}`
      const lines = [
        `### Q-Commerce Sales & City Performance (${scopeLabel})`,
        scope
          ? `- **Scoped Sales:** GMV **${inr(scope.grossSales)}** · Net **${inr(scope.netRevenue)}** · Units **${scope.unitsSold.toLocaleString('en-IN')}** (${scope.rowCount} records)`
          : `- **GMV:** ${inr(s.kpis.grossSales)} · **Net Revenue:** ${inr(s.kpis.netRevenue)} · **Units:** ${s.kpis.unitsSold.toLocaleString('en-IN')}`,
        `- **Post-Ads P&L vs Invoice:** ${inr(s.kpis.netVsInvoiceAfterAds)} · **vs GEM/Prod:** ${inr(s.kpis.netVsGemAfterAds ?? s.kpis.netVsProdAfterAds)}`,
      ]
      if (/city|cities/i.test(ql) && (s.topCities || []).length > 0) {
        lines.push('', `**Top Selling Cities (${scopeLabel}):**`)
        for (const c of s.topCities.slice(0, 10)) {
          lines.push(`- **${c.city}:** Net **${inr(c.netRevenue)}** · GMV ${inr(c.grossSales)} · ${c.units.toLocaleString('en-IN')} units`)
        }
      } else {
        lines.push(
          '',
          '**Channel Economics:**',
          ...(s.channels || []).map(c => `- **${c.channel}:** GMV ${inr(c.gmv)} · Net ${inr(c.netRevenue)} · Ads ${inr(c.adsSpend)} · Post-Ads P&L ${inr(c.netProfitAfterAds)}`),
        )
        if ((s.topCities || []).length > 0) {
          lines.push('', '**Top Selling Cities:**', ...s.topCities.slice(0, 5).map(c => `- **${c.city}:** Net ${inr(c.netRevenue)} · ${c.units.toLocaleString('en-IN')}u`))
        }
      }
      if ((s.lossSkus || []).length > 0 && !/city|cities/i.test(ql)) {
        lines.push('', '**Top Loss-Making SKUs:**')
        for (const sk of s.lossSkus.slice(0, 5)) {
          lines.push(`- **${sk.sku}** (${sk.channel}): ${inr(sk.netVsInvoiceAfterAds)} (${sk.lossRootCause})`)
        }
      }
      return { markdown: lines.join('\n'), actions, usedTools }
    }
  }

  // 10. Specific entity lookup OR default full Executive Cross-Tab Overview
  const words = q.replace(/[^a-z0-9\s]/gi, ' ').trim().split(/\s+/).filter(w => w.length >= 3 && !/what|show|tell|give|all|tabs|sheets|dashboard|summary|overview|how|many|which|the|and|for|with|are|our/i.test(w))
  if (words.length > 0 && words.length <= 3 && !/summary|overview|everything|all/i.test(ql)) {
    usedTools.push('query_jiomart_and_lookup')
    const hit = executeDashboardTool('query_jiomart_and_lookup', { query: words.join(' ') }, snapshot)
    const m = hit.matches || {}
    if ((m.pos?.length || 0) + (m.salesSkus?.length || 0) + (m.pricingSkus?.length || 0) + (m.kwMatches?.length || 0) > 0) {
      const lines = [`### Cross-Tab Search Results for "${words.join(' ')}"`]
      if (m.salesSkus?.length) {
        lines.push('', '**Q-Commerce Sales & Stock:**', ...m.salesSkus.map(s => `- **${s.sku}** (${s.platform}): ${s.unitsSold}u · ${inr(s.netRevenue)} · ${s.stockStatus}`))
        actions.push({ type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' })
      }
      if (m.pricingSkus?.length) {
        lines.push('', '**Pricing & MRP:**', ...m.pricingSkus.map(r => `- **${r.productName}** (${r.platform}): P&L ${inr(r.netUnitProfit)}/u · Sugg MRP ${inr(r.suggestedMrp)}`))
        actions.push({ type: 'tab', label: 'Open Pricing & MRP', tab: 'pricing' })
      }
      if (m.kwMatches?.length) {
        lines.push('', '**Ads Keywords:**', ...m.kwMatches.map(k => `- **${k.keyword}** (*${k.campaignName}* · ${k.channel}): ${inr(k.spend)} · ${k.roas ?? 0}x ROAS`))
        actions.push({ type: 'tab', label: 'Open Ads', tab: 'ads' })
      }
      if (m.pos?.length) {
        lines.push('', '**Master POs:**', ...m.pos.map(p => `- **${p.poNumber}** (${p.platform} · ${p.city}): ${p.status} · ${inr(p.invoiceValue)}`))
        actions.push({ type: 'po', label: `Open PO ${m.pos[0].poNumber}`, poNumber: m.pos[0].poNumber })
      }
      return { markdown: lines.join('\n'), actions, usedTools }
    }
  }

  usedTools.push('get_executive_overview')
  const ov = executeDashboardTool('get_executive_overview', { platform }, snapshot)
  actions.push(
    { type: 'tab', label: 'Dashboard', tab: 'dashboard' },
    { type: 'tab', label: 'Q-Commerce Sales', tab: 'sales' },
    { type: 'tab', label: 'Ads', tab: 'ads' },
    { type: 'tab', label: 'Pricing & MRP', tab: 'pricing' },
  )
  const lines = [
    `### Full Dashboard Executive Pulse (All Sheets & Tabs)`,
    `- **Master POs & Dispatch:** ${ov.masterPOs.uniquePOs} POs (**${ov.masterPOs.openPOs} open**, **${ov.masterPOs.nearExpiryUrgentPOs} near expiry ≤3d**) · Fill Rate **${ov.masterPOs.fillRatePct}%** · Tonnage **${kgFmt(ov.masterPOs.totalTonnageKg)}**`,
    ov.qcommerceSales
      ? `- **Q-Commerce Sales (${ov.qcommerceSales.window}):** GMV **${inr(ov.qcommerceSales.gmv)}** · Net **${inr(ov.qcommerceSales.netRevenue)}** · Post-Ads P&L **${inr(ov.qcommerceSales.netPnlAfterAdsVsInvoice)}** · Stockout **${ov.qcommerceSales.stockoutRatePct ?? '—'}%** · Last 2d Net **${ov.qcommerceSales.last2DaysChangePct != null ? `${ov.qcommerceSales.last2DaysChangePct}%` : '—'}**`
      : '- **Q-Commerce Sales:** Still loading live sheets',
    ov.adsModule
      ? `- **Ads (7 Tabs):** Spend **${inr(ov.adsModule.totalSpend)}** → Rev **${inr(ov.adsModule.adRevenue)}** (**${ov.adsModule.roas ?? 0}x ROAS**) · Zero-Order Waste **${inr(ov.adsModule.wastedZeroOrderSpend)}**`
      : '- **Ads:** Click *Sync All Live Sheets* to inspect detailed Ads & Keywords',
    ov.logistics
      ? `- **Logistics:** ${ov.logistics.shipments} Shipments · Freight **${inr(ov.logistics.totalFreightCost)}** (Avg **₹${ov.logistics.avgRatePerKg}/KG**) · SLA **${ov.logistics.slaOnTimePct ?? '—'}%** · Pending POs **${ov.logistics.pendingDispatchPOs}**`
      : '- **Logistics:** No freight records loaded',
    ov.pricing
      ? `- **Pricing & MRP:** ${ov.pricing.skuCount} SKUs (**${ov.pricing.lossSkus} loss SKUs**, **${ov.pricing.mrpRevisionCount} need MRP fix**)`
      : '- **Pricing & MRP:** Sheet not synced yet',
  ]
  if ((ov.topAlerts || []).length > 0) {
    lines.push('', '**Active Cross-Tab Alerts:**')
    for (const al of ov.topAlerts.slice(0, 4)) {
      lines.push(`- **${al.type}:** ${al.title} — ${al.detail}`)
    }
  }
  return { markdown: lines.join('\n'), actions, usedTools }
}
