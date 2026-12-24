import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanAdNumber, standardizeAdDate, normalizeAdsTabRows } from '../src/lib/ads/adsNormalize.js'
import { normalizeAdsSource } from '../src/lib/v2/salesAnalytics.js'
import {
  resolveAdsConfig,
  filterAdsRows,
  computeComparisonKPIs,
  buildTrendSeries,
  getWeekStartIso,
  formatWeekShortLabel,
  buildPlatformBreakdown,
  buildCampaignBreakdown,
  buildKeywordBreakdown,
  computeQuickDateRange,
} from '../src/lib/ads/adsMetrics.js'
import {
  classifyCampaign,
  classifyKeyword,
  deriveKeywordRecommendations,
  computeWastedSpendAndOpportunities,
  evaluateAdsAlerts,
  buildPlatformOverviewWithRca,
  buildLastTwoPeriodsAdsComparison,
  buildNovVsMtdOrganicWeekdaySummary,
} from '../src/lib/ads/adsInsights.js'

test('cleanAdNumber and standardizeAdDate handle Indian commas, NA, <5%, DD-MM-YYYY days 13-31, and Month-YYYY', () => {
  assert.equal(cleanAdNumber('1,31,033.83'), 131033.83)
  assert.equal(cleanAdNumber('₹2,450.50'), 2450.5)
  assert.equal(cleanAdNumber('32.82%'), 32.82)
  assert.equal(cleanAdNumber('2252,39'), 2252.39)
  assert.equal(cleanAdNumber('0,5'), 0.5)
  assert.equal(cleanAdNumber('1,34%'), 1.34)
  assert.equal(cleanAdNumber('NA'), null)
  assert.equal(cleanAdNumber('<5%'), null)
  assert.equal(cleanAdNumber(''), null)

  assert.equal(standardizeAdDate('13-05-2026', 'day').date, '2026-05-13')
  assert.equal(standardizeAdDate('02-09-2026', 'day').date, '2026-09-02')
  assert.equal(standardizeAdDate('Dec-2025', 'month').month, '2025-12')
  assert.equal(standardizeAdDate('January-2026', 'month').month, '2026-01')
  assert.equal(standardizeAdDate('', 'day').date, null)
})

test('normalizeAdsTabRows drops exact duplicates, maps schema + source_sheet, preserves unknown columns, never guesses SKU', () => {
  const tabCfg = {
    id: 'ads-blinkit-vendor-listing',
    tab: 'Ads - Blinkit Vendor PRODUCT_LISTING',
    platform: 'Blinkit',
    account_type: 'Vendor',
    ad_type: 'PRODUCT_LISTING',
    granularity: 'day',
  }
  const grid = [
    ['Date', 'Campaign ID', 'Campaign Name', 'Targeting Type', 'Targeting Value', 'Match Type', 'Most Viewed Position', 'Pacing Type', 'CPM', 'Impressions', 'Direct ATC', 'Indirect ATC', 'Direct Quantities Sold', 'Indirect Quantities Sold', 'Direct Sales', 'Indirect Sales', 'New Users Acquired', 'Estimated Budget Consumed', 'Direct RoAS', 'Total RoAS', 'Future Metric'],
    ['13-09-2026', '618685', 'COLD PRESSED OIL', 'Keyword', 'groundnut oil', 'EXACT', '5', 'DAILY', '300', '1000', '4', '2', '2', '1', '500', '300', '2', '300', '1.66', '2.66', 'X1'],
    // Exact duplicate pasted block row
    ['13-09-2026', '618685', 'COLD PRESSED OIL', 'Keyword', 'groundnut oil', 'EXACT', '5', 'DAILY', '300', '1000', '4', '2', '2', '1', '500', '300', '2', '300', '1.66', '2.66', 'X1'],
    // Non-duplicate keyword row on same day
    ['13-09-2026', '618685', 'COLD PRESSED OIL', 'Keyword', 'sesame oil', 'EXACT', '9', 'DAILY', '250', '800', '1', '0', '0', '0', '0', '0', '0', '600', '0', '0', ''],
  ]

  const res = normalizeAdsTabRows(tabCfg, grid)
  assert.equal(res.health.rawRows, 3)
  assert.equal(res.health.duplicatesDropped, 1)
  assert.equal(res.rows.length, 2)

  const kw1 = res.rows[0]
  assert.equal(kw1.source_sheet, 'Ads - Blinkit Vendor PRODUCT_LISTING')
  assert.equal(kw1.account_type, 'Vendor')
  assert.equal(kw1.date, '2026-09-13')
  assert.equal(kw1.keyword_search_term, 'groundnut oil')
  assert.equal(kw1.clicks, null) // Blinkit Listing has no clicks column — never guessed
  assert.equal(kw1.orders, null) // Blinkit Listing has Units, not Orders
  assert.equal(kw1.sku_product, null)
  assert.equal(kw1.add_to_carts, 6)
  assert.equal(kw1.units, 3)
  assert.equal(kw1.ad_revenue, 800)
  assert.equal(kw1.extra_fields['Future Metric'], 'X1')
})

test('adsMetrics enforces Seller vs Vendor default isolation, divide-by-zero safety, and accurate ROAS/period deltas', () => {
  const sellerInstamart = normalizeAdsTabRows(
    { id: 'ads-instamart', tab: 'Ads - Instamart', platform: 'Swiggy Instamart', account_type: 'Seller', ad_type: 'INSTAMART_CAMPAIGNS', granularity: 'month' },
    [
      ['Month', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'GOAL', 'CAMPAIGN_STATUS', 'BIDDING_TYPE', 'BUDGET_TYPE', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_A2C', 'TOTAL_GMV', 'TOTAL_CONVERSIONS', 'TOTAL_DIRECT_GMV_14_DAYS', 'TOTAL_ATTRIBUTED_USER_COUNT'],
      ['October-2026', 'c1', 'Brand SOV', 'NA', 'PAUSED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', '10000', '1000', '2000', '200', '80', '8000', '25', '7000', 'NA'],
      ['November-2026', 'c1', 'Brand SOV', 'NA', 'BOOKED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', '15000', '1500', '2500', '350', '120', '15000', '50', '13000', 'NA'],
    ],
  ).rows

  const vendorAmazon = normalizeAdsTabRows(
    { id: 'ads-amazon-vendor', tab: 'Ads - Amazon Vendor', platform: 'Amazon', account_type: 'Vendor', ad_type: 'AMAZON_VENDOR_ADS', granularity: 'month' },
    [
      ['Month-Year', 'State', 'Campaign name', 'Campaign ID', 'Status', 'Type', 'Targeting', 'Campaign budget amount', 'Clicks', 'CTR', 'Total cost', 'Top-of-search impression share'],
      ['November-2026', 'ENABLED', 'Mustard 1L', 'a1', 'Delivering', 'SP', 'MANUAL', '1,000.00', '100', '0.005', '10,000.00', '<5%'],
    ],
  ).rows

  const all = [...sellerInstamart, ...vendorAmazon]
  const sellerOnly = filterAdsRows(all, { accountType: 'Seller' })
  assert.equal(sellerOnly.length, 2)

  // Seller Nov vs Oct period comparison
  const cmp = computeComparisonKPIs(all, { accountType: 'Seller', dateFrom: '2026-11-01', dateTo: '2026-11-30' })
  assert.equal(cmp.active.spend, 2500)
  assert.equal(cmp.active.adRevenue, 15000)
  assert.equal(cmp.active.roas, 6) // 15000 / 2500
  assert.equal(cmp.cmpPrev.spend, 2000)
  assert.equal(cmp.deltas.spend, 25) // +25% Nov vs Oct
  assert.equal(cmp.deltas.roas, 50) // 4x -> 6x = +50%

  // Amazon Vendor maps Campaign budget amount -> spend (1,000) and Total cost -> ad_revenue (10,000) => ROAS = 10x
  const vendorBreakdown = buildPlatformBreakdown(filterAdsRows(all, { accountType: 'Vendor' }))
  assert.equal(vendorBreakdown[0].spend, 1000)
  assert.equal(vendorBreakdown[0].adRevenue, 10000)
  assert.equal(vendorBreakdown[0].roas, 10)
  assert.equal(vendorBreakdown[0].cpc, 10)
  assert.equal(vendorBreakdown[0].impressions, null)

  // Combined "All" calculates exact combined ROAS across Instamart + Amazon Vendor
  const allCmp = computeComparisonKPIs(all, { accountType: 'All' })
  assert.equal(allCmp.active.spend, 5500)
  assert.equal(allCmp.active.adRevenue, 33000)
  assert.ok(Math.abs(allCmp.active.roas - 33000 / 5500) < 0.01)
})

test('adsInsights classifies campaigns, keywords, wasted spend projections, and alerts accurately', () => {
  const cfg = resolveAdsConfig({ grossMarginPct: 25 }) // breakEvenRoas = 4.0, targetRoas = 5.0
  assert.equal(cfg.breakEvenRoas, 4)

  const blinkitRows = normalizeAdsTabRows(
    { id: 'ads-blinkit-vendor-listing', tab: 'Ads - Blinkit Vendor PRODUCT_LISTING', platform: 'Blinkit', account_type: 'Vendor', ad_type: 'PRODUCT_LISTING', granularity: 'day' },
    [
      ['Date', 'Campaign ID', 'Campaign Name', 'Targeting Type', 'Targeting Value', 'Match Type', 'Most Viewed Position', 'Pacing Type', 'CPM', 'Impressions', 'Direct ATC', 'Indirect ATC', 'Direct Quantities Sold', 'Indirect Quantities Sold', 'Direct Sales', 'Indirect Sales', 'New Users Acquired', 'Estimated Budget Consumed'],
      ['10-12-2026', '101', 'Winner Groundnut', 'Keyword', 'groundnut oil', 'EXACT', '2', 'DAILY', '250', '4000', '20', '5', '15', '5', '4000', '2000', '10', '1000'],
      ['10-12-2026', '102', 'Waste Burner', 'Keyword', 'cooking oil generic', 'SMART', '15', 'DAILY', '400', '3000', '1', '0', '0', '0', '0', '0', '0', '1200'],
    ],
  ).rows

  const campaigns = buildCampaignBreakdown(blinkitRows).map(c => ({ ...c, ...classifyCampaign(c, cfg) }))
  const winner = campaigns.find(c => c.campaignId === '101')
  const loser = campaigns.find(c => c.campaignId === '102')
  assert.equal(winner.action, 'Scale') // 6.0x ROAS >= 5.75 (Wait: 1000/2200 = 45% share! Wait check share threshold!)
  assert.equal(loser.action, 'Pause') // 0 units, spend 1200 >= 500, impr 3000 >= 500

  const kws = buildKeywordBreakdown(blinkitRows).map(k => ({ ...k, ...classifyKeyword(k, cfg) }))
  assert.equal(kws.find(k => k.keyword === 'cooking oil generic').status, 'Negative / Pause')
  const kwRecs = deriveKeywordRecommendations(kws, cfg)
  assert.ok(kwRecs.dataBacked.some(d => d.source === 'Data-backed' && d.keyword === 'groundnut oil'))
  assert.ok(kwRecs.ideasToTest.every(d => d.source === 'Idea to test (not validated by data)'))
  assert.equal(kwRecs.negatives.length, 1)

  const platRows = buildPlatformBreakdown(blinkitRows)
  const waste = computeWastedSpendAndOpportunities(campaigns, kws, platRows, cfg)
  assert.equal(waste.zeroConvSpend, 1200)
  assert.ok(waste.projectedRoas > waste.currentRoas)

  const alerts = evaluateAdsAlerts(
    { roas: 2.7, cpc: 50, spend: 2200, pacingPct: null },
    { roas: 5.0, cpc: 30 },
    campaigns,
    kws,
    {},
    cfg,
  )
  assert.ok(alerts.some(a => a.id === 'roas-breakeven' && a.severity === 'critical'))
  assert.ok(alerts.some(a => a.id === 'roas-drop' && a.severity === 'critical'))
  assert.ok(alerts.some(a => a.id === 'cpc-rise' && a.severity === 'warning'))
  assert.ok(alerts.some(a => a.id === 'zero-orders' && a.severity === 'critical'))
})

test('deriveKeywordRecommendations builds ROAS improvement actions and filterAdsRows isolates Blinkit channels', () => {
  const cfg = resolveAdsConfig({ targetRoas: 5, grossMarginPct: 25, zeroOrderSpendThreshold: 500, minImpressionsThreshold: 500 })
  const classified = [
    {
      keyword: 'cold pressed groundnut oil',
      channelLabel: 'Blinkit Vendor',
      platform: 'Blinkit',
      accountType: 'Vendor',
      impressions: 2000,
      cpm: 250,
      addToCarts: 50,
      atcRate: 2.5,
      units: 12,
      orders: 0,
      spend: 500,
      adRevenue: 3000,
      roas: 6.0,
      status: 'Scale',
    },
    {
      keyword: 'oil',
      channelLabel: 'Blinkit Vendor',
      platform: 'Blinkit',
      accountType: 'Vendor',
      impressions: 50000,
      cpm: 200,
      addToCarts: 140,
      atcRate: 0.28,
      units: 90,
      orders: 0,
      spend: 10000,
      adRevenue: 25000,
      roas: 2.5,
      status: 'Optimise',
    },
    {
      keyword: 'groundnut oil',
      channelLabel: 'Blinkit Seller',
      platform: 'Blinkit',
      accountType: 'Seller',
      impressions: 4000,
      cpm: 750,
      addToCarts: 8,
      atcRate: 0.2,
      units: 4,
      orders: 0,
      spend: 3000,
      adRevenue: 1200,
      roas: 0.4,
      status: 'Optimise',
    },
  ]

  const recs = deriveKeywordRecommendations(classified, cfg)
  assert.ok(recs.roasImprovement.length >= 2)
  const oilFix = recs.roasImprovement.find(r => r.keyword === 'oil' && r.channel === 'Blinkit Vendor')
  assert.ok(oilFix)
  assert.equal(oilFix.targetCpm, 100) // 200 * (2.5 / 5)
  assert.equal(oilFix.spendExcess, 5000) // 10000 - (25000 / 5)
  assert.equal(oilFix.suggestedKeyword, 'cold pressed groundnut oil')
  assert.ok(oilFix.suggestionSource.startsWith('Data-backed'))

  const sellerFix = recs.roasImprovement.find(r => r.channel === 'Blinkit Seller')
  assert.ok(sellerFix)
  assert.equal(sellerFix.suggestedKeyword, 'cold pressed groundnut oil')
  assert.equal(sellerFix.suggestionSource, 'Idea to test (not validated by data)')

  const channelRows = [
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', campaign_name: 'V1', ad_type_detail: 'PRODUCT_LISTING', date: '2026-12-10' },
    { platform: 'Blinkit', account_type: 'Seller', channel_label: 'Blinkit Seller', campaign_name: 'S1', ad_type_detail: 'PRODUCT_LISTING', date: '2026-12-10' },
    { platform: 'Swiggy Instamart', account_type: 'Seller', channel_label: 'Swiggy Instamart', campaign_name: 'I1', ad_type_detail: 'Display', month: '2026-12' },
  ]
  assert.equal(filterAdsRows(channelRows, { accountType: 'All', platform: 'Blinkit Vendor' }).length, 1)
  assert.equal(filterAdsRows(channelRows, { accountType: 'All', platform: 'Blinkit Seller' }).length, 1)
  assert.equal(filterAdsRows(channelRows, { accountType: 'All', platform: 'Blinkit' }).length, 2)

  const dateRows = [{ date: '2026-11-20' }, { date: '2026-12-11' }]
  assert.deepEqual(computeQuickDateRange(dateRows, '7d'), { dateFrom: '2026-12-05', dateTo: '2026-12-11' })
  assert.deepEqual(computeQuickDateRange(dateRows, 'mtd'), { dateFrom: '2026-12-01', dateTo: '2026-12-11' })
  assert.deepEqual(computeQuickDateRange(dateRows, '30d'), { dateFrom: '2026-11-12', dateTo: '2026-12-11' })
  assert.deepEqual(computeQuickDateRange(dateRows, 'all'), { dateFrom: '', dateTo: '' })

  const amazonRows = [
    {
      source_sheet: 'Ads - Amazon Vendor',
      granularity: 'month',
      month: '2026-12',
      period: '2026-12',
      platform: 'Amazon',
      account_type: 'Vendor',
      channel_label: 'Amazon Vendor',
      ad_type_detail: 'SP',
      campaign_name: 'Amz C1',
      impressions: null,
      clicks: 800,
      spend: 1000,
      ad_revenue: 16000,
      sheet_ctr: 0.008, // 0.80%
      orders: null,
      units: null,
    },
    {
      source_sheet: 'Ads - Amazon Vendor',
      granularity: 'month',
      month: '2026-12',
      period: '2026-12',
      platform: 'Amazon',
      account_type: 'Vendor',
      channel_label: 'Amazon Vendor',
      ad_type_detail: 'SP',
      campaign_name: 'Amz C2',
      impressions: null,
      clicks: 200,
      spend: 500,
      ad_revenue: 4000,
      sheet_ctr: 0.002, // 0.20%
      orders: null,
      units: null,
    },
  ]
  const amzKpis = computeComparisonKPIs(amazonRows, { accountType: 'All', platform: 'Amazon Vendor' })
  assert.equal(amzKpis.active.orders, null)
  assert.equal(amzKpis.active.units, null)
  assert.equal(amzKpis.active.clicks, 1000)
  assert.equal(amzKpis.active.cpc, 1.5)
  assert.equal(amzKpis.active.revPerClick, 20)
  assert.equal(amzKpis.active.ctrFromSheet, true)
  // Harmonic-weighted CTR: (800 + 200) / (800/0.008 + 200/0.002) = 1000 / 200000 = 0.50%
  assert.ok(Math.abs(amzKpis.active.ctr - 0.5) < 1e-6)
})

test('buildPlatformOverviewWithRca and buildLastTwoPeriodsAdsComparison generate platform RCA and 2-period drop diagnostics', () => {
  const cfg = resolveAdsConfig({ targetRoas: 5, grossMarginPct: 25, zeroOrderSpendThreshold: 500 })
  const rows = [
    {
      source_sheet: 'Ads - Blinkit Vendor PRODUCT_LISTING',
      granularity: 'day',
      date: '2026-12-13',
      month: '2026-12',
      period: '2026-12-13',
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      ad_type_detail: 'PRODUCT_LISTING',
      campaign_id: 'BV1',
      campaign_name: 'Gem Gold GN',
      impressions: 10000,
      add_to_carts: 200,
      units: 50,
      spend: 2000, // CPM 200
      ad_revenue: 12000, // 6.0x ROAS
    },
    {
      source_sheet: 'Ads - Blinkit Vendor PRODUCT_LISTING',
      granularity: 'day',
      date: '2026-12-14',
      month: '2026-12',
      period: '2026-12-14',
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      ad_type_detail: 'PRODUCT_LISTING',
      campaign_id: 'BV1',
      campaign_name: 'Gem Gold GN',
      impressions: 5000,
      add_to_carts: 60,
      units: 20,
      spend: 2000, // CPM jumped to 400 (+100%)
      ad_revenue: 4000, // 2.0x ROAS
    },
    {
      source_sheet: 'Ads - Blinkit Seller PRODUCT_LISTING',
      granularity: 'day',
      date: '2026-12-14',
      month: '2026-12',
      period: '2026-12-14',
      platform: 'Blinkit',
      account_type: 'Seller',
      channel_label: 'Blinkit Seller',
      ad_type_detail: 'PRODUCT_LISTING',
      campaign_id: 'BS1',
      campaign_name: 'NTH Zero',
      impressions: 3000,
      add_to_carts: 5,
      units: 0,
      spend: 1200,
      ad_revenue: 0,
    },
    {
      source_sheet: 'Ads - Amazon Vendor',
      granularity: 'month',
      date: null,
      month: '2026-11',
      period: '2026-11',
      platform: 'Amazon',
      account_type: 'Vendor',
      channel_label: 'Amazon Vendor',
      ad_type_detail: 'SP',
      campaign_id: 'A1',
      campaign_name: 'Amz Main',
      clicks: 1000,
      spend: 10000,
      ad_revenue: 60000,
      sheet_ctr: 0.01,
    },
    {
      source_sheet: 'Ads - Amazon Vendor',
      granularity: 'month',
      date: null,
      month: '2026-12',
      period: '2026-12',
      platform: 'Amazon',
      account_type: 'Vendor',
      channel_label: 'Amazon Vendor',
      ad_type_detail: 'SP',
      campaign_id: 'A1',
      campaign_name: 'Amz Main',
      clicks: 500,
      spend: 10000,
      ad_revenue: 25000,
      sheet_ctr: 0.008,
    },
  ]

  const platBreakdown = buildPlatformBreakdown(rows)
  const campBreakdown = buildCampaignBreakdown(rows).map(c => ({ ...c, ...classifyCampaign(c, cfg) }))
  const platRca = buildPlatformOverviewWithRca(platBreakdown, campBreakdown, [], cfg)
  const bs = platRca.find(p => p.key === 'Blinkit Seller')
  assert.equal(bs.status, 'Critical Bleed')
  assert.match(bs.rca, /zero-sale spend|Bleeder/i)
  assert.match(bs.suggestion, /NTH Zero/i)

  const two = buildLastTwoPeriodsAdsComparison(rows, { accountType: 'All', dateTo: '2026-12-14' }, cfg)
  assert.ok(two.daily)
  assert.equal(two.daily.prevKey, '2026-12-13')
  assert.equal(two.daily.curKey, '2026-12-14')
  assert.equal(two.daily.recoveryGapRev, 8000)
  const bvSeg = two.daily.segments.find(s => s.channelLabel === 'Blinkit Vendor')
  assert.ok(bvSeg)
  assert.match(bvSeg.rca, /CPM jumped/i)
  assert.match(bvSeg.suggestion, /CPM/i)

  assert.ok(two.monthly)
  assert.equal(two.monthly.prevKey, '2026-11')
  assert.equal(two.monthly.curKey, '2026-12')
  assert.equal(two.monthly.sumRevDelta, -35000)
  assert.equal(two.monthly.prevDays, 30)
  assert.equal(two.monthly.curDays, 14)
  assert.ok(two.combinedSegments.some(s => s.channelLabel === 'Blinkit Vendor' && s.periodGranularity === 'Daily'))
  assert.ok(two.combinedSegments.some(s => s.channelLabel === 'Amazon Vendor' && s.periodGranularity === 'Monthly'))

  const dailyInstamart = normalizeAdsTabRows(
    { id: 'ads-instamart', tab: 'Ads - Instamart', platform: 'Swiggy Instamart', account_type: 'Seller', ad_type: 'INSTAMART_CAMPAIGNS', granularity: 'month' },
    [
      ['Month', 'Date', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'TOTAL_IMPRESSIONS', 'TOTAL_CLICKS', 'TOTAL_A2C', 'TOTAL_BUDGET_BURNT', 'TOTAL_CONVERSIONS', 'TOTAL_GMV'],
      ['December-2026', '13-12-2026', 'C1', 'IM Groundnut', '2000', '100', '40', '1000', '15', '6000'],
      ['December-2026', '14-12-2026', 'C1', 'IM Groundnut', '1200', '60', '20', '1000', '8', '3200'],
    ],
  )
  assert.equal(dailyInstamart.rows.length, 2)
  assert.equal(dailyInstamart.rows[0].granularity, 'day')
  assert.equal(dailyInstamart.rows[0].date, '2026-12-13')
  const imDailyTwo = buildLastTwoPeriodsAdsComparison(dailyInstamart.rows, { accountType: 'All' }, cfg)
  assert.ok(imDailyTwo.daily)
  assert.equal(imDailyTwo.daily.prevKey, '2026-12-13')
  assert.equal(imDailyTwo.daily.curKey, '2026-12-14')
  assert.equal(imDailyTwo.daily.segments[0].channelLabel, 'Swiggy Instamart')
})

test('classifyKeyword computes suggestedSpend, spendDelta, and suggestedCpm bid targets across classes', () => {
  const cfg = resolveAdsConfig({ targetRoas: 5, grossMarginPct: 25, zeroOrderSpendThreshold: 500, minImpressionsThreshold: 500 })

  const scaleKw = classifyKeyword({ impressions: 2000, cpm: 250, addToCarts: 50, atcRate: 2.5, units: 15, spend: 1000, adRevenue: 7000, roas: 7.0, spendSharePct: 5 }, cfg)
  assert.equal(scaleKw.status, 'Scale')
  assert.equal(scaleKw.suggestedSpend, 1250)
  assert.equal(scaleKw.spendDelta, 250)
  assert.ok(scaleKw.suggestedCpm > 250)

  const optKw = classifyKeyword({ impressions: 10000, cpm: 500, addToCarts: 50, atcRate: 0.5, units: 20, spend: 5000, adRevenue: 10000, roas: 2.0 }, cfg)
  assert.equal(optKw.status, 'Optimise')
  assert.equal(optKw.suggestedSpend, 2000)
  assert.equal(optKw.spendDelta, -3000)
  assert.equal(optKw.suggestedCpm, 200)

  const testConvKw = classifyKeyword({ impressions: 75, cpm: 3611, addToCarts: 1, atcRate: 1.33, units: 1, spend: 271, adRevenue: 1099, roas: 4.06 }, cfg)
  assert.equal(testConvKw.status, 'Test')
  assert.ok(testConvKw.suggestedCpm < 3611 && testConvKw.suggestedCpm > 2500)

  const testOverpriced = classifyKeyword({ impressions: 28, cpm: 6929, addToCarts: 0, atcRate: 0, units: 0, spend: 194, adRevenue: 0, roas: 0 }, cfg)
  assert.equal(testOverpriced.status, 'Test')
  assert.equal(testOverpriced.bidDirection, 'Cap High CPM')
  assert.equal(testOverpriced.suggestedCpm, 400)

  const pauseKw = classifyKeyword({ impressions: 3000, cpm: 300, addToCarts: 0, units: 0, spend: 900, adRevenue: 0, roas: 0 }, cfg)
  assert.equal(pauseKw.status, 'Negative / Pause')
  assert.equal(pauseKw.suggestedSpend, 0)
  assert.equal(pauseKw.suggestedCpm, 0)
})

test('buildKeywordBreakdown and deriveKeywordRecommendations preserve spend-sorted campaign names', () => {
  const cfg = resolveAdsConfig({ targetRoas: 5, grossMarginPct: 25, zeroOrderSpendThreshold: 400, minImpressionsThreshold: 500 })
  const rows = [
    {
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      campaign_name: 'Oil_product booster_c2',
      keyword_search_term: 'groundnut oil',
      match_type: 'EXACT',
      impressions: 2000,
      spend: 700,
      ad_revenue: 1400,
      units: 3,
      add_to_carts: 10,
      orders: null,
      most_viewed_position: 4,
    },
    {
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      campaign_name: 'GN_Generic_Small',
      keyword_search_term: 'groundnut oil',
      match_type: 'EXACT',
      impressions: 400,
      spend: 150,
      ad_revenue: 250,
      units: 1,
      add_to_carts: 2,
      orders: null,
      most_viewed_position: 6,
    },
    {
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      campaign_name: 'GN_Winner_Exact',
      keyword_search_term: 'cold pressed groundnut oil',
      match_type: 'EXACT',
      impressions: 1200,
      spend: 500,
      ad_revenue: 3500,
      units: 8,
      add_to_carts: 20,
      orders: null,
      most_viewed_position: 2,
    },
  ]

  const kw = buildKeywordBreakdown(rows)
  const leaky = kw.find(k => k.keyword === 'groundnut oil')
  assert.deepEqual(leaky.campaignNames, ['Oil_product booster_c2', 'GN_Generic_Small'])
  assert.equal(leaky.primaryCampaign, 'Oil_product booster_c2')
  assert.equal(leaky.campaignName, 'Oil_product booster_c2 (+1)')
  assert.equal(leaky.campaignListText, 'Oil_product booster_c2, GN_Generic_Small')

  const classified = kw.map(k => ({ ...k, ...classifyKeyword(k, cfg) }))
  const recs = deriveKeywordRecommendations(classified, cfg)
  assert.equal(recs.roasImprovement.length, 1)
  assert.equal(recs.roasImprovement[0].campaignName, 'Oil_product booster_c2 (+1)')
  assert.equal(recs.roasImprovement[0].campaignListText, 'Oil_product booster_c2, GN_Generic_Small')
  assert.equal(recs.roasImprovement[0].suggestedKeyword, 'cold pressed groundnut oil')
  assert.equal(recs.roasImprovement[0].matchedWinnerCampaign, 'GN_Winner_Exact')
  assert.equal(recs.dataBacked[0].campaignName, 'GN_Winner_Exact')
})

test('buildNovVsMtdOrganicWeekdaySummary compares Nov vs Current MTD spend, Organic vs Inorganic GMV, ACOS/ROAS & Weekday vs Weekend', () => {
  const adsRows = [
    { platform: 'Swiggy Instamart', channel_label: 'Swiggy Instamart', month: '2026-11', granularity: 'month', spend: 100000, ad_revenue: 400000 },
    { platform: 'Swiggy Instamart', channel_label: 'Swiggy Instamart', month: '2026-12', granularity: 'month', spend: 60000, ad_revenue: 240000 },
    { platform: 'Amazon Vendor', channel_label: 'Amazon Vendor', month: '2026-11', granularity: 'month', spend: 40000, ad_revenue: 160000 },
    { platform: 'Amazon Vendor', channel_label: 'Amazon Vendor', month: '2026-12', granularity: 'month', spend: 20000, ad_revenue: 80000 },
    // Blinkit Vendor: Fri 2026-12-11 (weekday), Sat 2026-12-12 & Sun 2026-12-13 (weekend)
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', date: '2026-11-15', month: '2026-11', granularity: 'day', spend: 5000, ad_revenue: 15000 },
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', date: '2026-12-11', month: '2026-12', granularity: 'day', spend: 1000, ad_revenue: 2500 },
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', date: '2026-12-12', month: '2026-12', granularity: 'day', spend: 2000, ad_revenue: 10000 },
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', date: '2026-12-13', month: '2026-12', granularity: 'day', spend: 2000, ad_revenue: 10000 },
    // Blinkit Seller (N.t.h)
    { platform: 'Blinkit', account_type: 'Seller', channel_label: 'Blinkit Seller', date: '2026-11-10', month: '2026-11', granularity: 'day', spend: 3000, ad_revenue: 6000 },
    { platform: 'Blinkit', account_type: 'Seller', channel_label: 'Blinkit Seller', date: '2026-12-11', month: '2026-12', granularity: 'day', spend: 500, ad_revenue: 1500 },
  ]

  const salesRows = [
    // Instamart Fri vs Sat
    { platform: 'Swiggy Instamart', date: '2026-12-11', month: '2026-12', productName: 'Gem Groundnut 1L', grossValue: 200000, netSales: 140000 },
    { platform: 'Swiggy Instamart', date: '2026-12-12', month: '2026-12', productName: 'Gem Groundnut 1L', grossValue: 300000, netSales: 210000 },
    // Amazon Vendor Fri vs Sun
    { platform: 'Amazon Vendor', date: '2026-12-11', month: '2026-12', productName: 'Gem Groundnut 1L', grossValue: 100000, netSales: 70000 },
    { platform: 'Amazon Vendor', date: '2026-12-13', month: '2026-12', productName: 'Gem Groundnut 1L', grossValue: 150000, netSales: 105000 },
    // Blinkit Vendor (Gem) Fri vs Sat & Sun
    { platform: 'Blinkit', date: '2026-12-11', month: '2026-12', productName: 'Gem Gold 1L', grossValue: 20000, netSales: 14000 },
    { platform: 'Blinkit', date: '2026-12-12', month: '2026-12', productName: 'Gem Gold 1L', grossValue: 30000, netSales: 21000 },
    { platform: 'Blinkit', date: '2026-12-13', month: '2026-12', productName: 'Gem Gold 1L', grossValue: 30000, netSales: 21000 },
    // Blinkit Seller (N.t.h)
    { platform: 'Blinkit', date: '2026-12-11', month: '2026-12', productName: 'N.t.h Cold Pressed 1L', grossValue: 10000, netSales: 6500 },
  ]

  const out = buildNovVsMtdOrganicWeekdaySummary({ adsRows, salesRows, windowScope: 'mtd' })
  assert.equal(out.novMonth, '2026-11')
  assert.equal(out.curMonth, '2026-12')
  assert.equal(out.curMtdDays, 13)
  assert.equal(out.rows.length, 4)

  const im = out.rows.find(r => r.key === 'Swiggy Instamart')
  assert.equal(im.novSpend, 100000)
  assert.equal(im.curMtdSpend, 60000)
  assert.equal(im.totalGmvSales, 500000)
  assert.equal(im.inorganicSales, 240000)
  assert.equal(im.organicSales, 260000)
  assert.equal(Number(im.roas.toFixed(2)), 8.33)
  assert.equal(im.adRoas, 4)
  assert.equal(im.tacosPct, 12)
  assert.equal(im.adAcosPct, 25)
  assert.equal(im.wkSales.wkdyGmvAvg, 200000)
  assert.equal(im.wkSales.wkndGmvAvg, 300000)
  assert.equal(im.wkSales.liftPct, 50)
  assert.equal(im.wkAds.hasDaily, false)
  assert.ok(im.wkAds.wkdyGmvRoas > 0 && im.wkAds.wkndGmvRoas > im.wkAds.wkdyGmvRoas)

  const bv = out.rows.find(r => r.key === 'Blinkit Vendor')
  assert.equal(bv.novSpend, 5000)
  assert.equal(bv.curMtdSpend, 5000)
  assert.equal(bv.totalGmvSales, 80000)
  assert.equal(bv.inorganicSales, 22500)
  assert.equal(bv.organicSales, 57500)
  assert.equal(bv.roas, 16)
  assert.equal(bv.tacosPct, 6.25)
  assert.equal(bv.adRoas, 4.5)
  assert.equal(bv.wkSales.wkdyGmvAvg, 20000)
  assert.equal(bv.wkSales.wkndGmvAvg, 30000)
  assert.equal(bv.wkAds.hasDaily, true)
  assert.equal(bv.wkAds.wkdyGmvRoas, 20)
  assert.equal(bv.wkAds.wkndGmvRoas, 15)
  assert.equal(bv.wkAds.wkdyRoas, 2.5)
  assert.equal(bv.wkAds.wkndRoas, 5)
})

test('buildTrendSeries weekly granularity and buildLastTwoPeriodsAdsComparison weekly compute Week-on-Week (WoW) metrics and daily pace', () => {
  assert.equal(getWeekStartIso('2026-12-06'), '2026-11-30') // Sunday -> prior Monday
  assert.equal(getWeekStartIso('2026-12-07'), '2026-12-07') // Monday -> itself
  assert.equal(formatWeekShortLabel('2026-11-30'), 'Nov 30–Dec 06')
  assert.equal(formatWeekShortLabel('2026-12-07'), 'Dec 07–13')

  const rows = [
    // Monthly-only row should be excluded from weekly buckets
    { platform: 'Swiggy Instamart', account_type: 'Seller', channel_label: 'Swiggy Instamart', granularity: 'month', month: '2026-12', date: null, spend: 50000, ad_revenue: 250000 },
    // Week 1 (Nov 30 - Dec 06): 2 active days, spend 2000, rev 8000 (4.0x), 10 units
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', ad_type_detail: 'PRODUCT_LISTING', campaign_id: 'C1', campaign_name: 'GN 1L', granularity: 'day', date: '2026-12-01', month: '2026-12', impressions: 4000, units: 5, spend: 1000, ad_revenue: 4000 },
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', ad_type_detail: 'PRODUCT_LISTING', campaign_id: 'C1', campaign_name: 'GN 1L', granularity: 'day', date: '2026-12-05', month: '2026-12', impressions: 4000, units: 5, spend: 1000, ad_revenue: 4000 },
    // Week 2 (Dec 07 - Dec 13): 2 active days, spend 3000 (+50% WoW), rev 15000 (+87.5% WoW), 20 units (+100% WoW), ROAS 5.0x (+1.0x WoW)
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', ad_type_detail: 'PRODUCT_LISTING', campaign_id: 'C1', campaign_name: 'GN 1L', granularity: 'day', date: '2026-12-08', month: '2026-12', impressions: 5000, units: 10, spend: 1500, ad_revenue: 7500 },
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', ad_type_detail: 'PRODUCT_LISTING', campaign_id: 'C1', campaign_name: 'GN 1L', granularity: 'day', date: '2026-12-12', month: '2026-12', impressions: 5000, units: 10, spend: 1500, ad_revenue: 7500 },
    // Week 3 (Dec 14 - Dec 20, partial 1 day): spend 1000 (-66.7% total WoW), rev 6000 (-60% total WoW, but daily avg 6000 vs 7500 = -20% pace/d), ROAS 6.0x (+1.0x WoW)
    { platform: 'Blinkit', account_type: 'Vendor', channel_label: 'Blinkit Vendor', ad_type_detail: 'PRODUCT_LISTING', campaign_id: 'C1', campaign_name: 'GN 1L', granularity: 'day', date: '2026-12-14', month: '2026-12', impressions: 3000, units: 8, spend: 1000, ad_revenue: 6000 },
  ]

  const weeklyTrend = buildTrendSeries(rows, { granularity: 'week' })
  assert.equal(weeklyTrend.length, 3)
  assert.equal(weeklyTrend[0].period, 'Nov 30–Dec 06')
  assert.equal(weeklyTrend[0].spendWowPct, null)

  assert.equal(weeklyTrend[1].period, 'Dec 07–13')
  assert.equal(weeklyTrend[1].spend, 3000)
  assert.equal(weeklyTrend[1].adRevenue, 15000)
  assert.equal(weeklyTrend[1].roas, 5)
  assert.equal(weeklyTrend[1].spendWowPct, 50)
  assert.equal(weeklyTrend[1].revWowPct, 87.5)
  assert.equal(weeklyTrend[1].roasWowDelta, 1)
  assert.equal(weeklyTrend[1].convWowPct, 100)

  assert.equal(weeklyTrend[2].period, 'Dec 14–20')
  assert.equal(weeklyTrend[2].activeDays, 1)
  assert.equal(weeklyTrend[2].dailyAvgAdRevenue, 6000)
  assert.equal(weeklyTrend[2].revWowPct, -60)
  assert.equal(weeklyTrend[2].paceRevWowPct, -20)
  assert.equal(weeklyTrend[2].roasWowDelta, 1)

  const cmp = buildLastTwoPeriodsAdsComparison(rows, { accountType: 'All' }, resolveAdsConfig())
  assert.ok(cmp.weekly)
  assert.equal(cmp.weekly.prevKey, '2026-12-07')
  assert.equal(cmp.weekly.curKey, '2026-12-14')
  assert.equal(cmp.weekly.prevLabel, 'Dec 07–13')
  assert.equal(cmp.weekly.curLabel, 'Dec 14–20')
  assert.equal(cmp.weekly.prevDays, 2)
  assert.equal(cmp.weekly.curDays, 1)
  assert.equal(cmp.weekly.sumRevChangePct, -60)
  assert.equal(cmp.weekly.paceRevChangePct, -20)
  assert.equal(cmp.weekly.segments.length, 1)
  assert.equal(cmp.weekly.segments[0].periodGranularity, 'Weekly')
  assert.equal(cmp.weekly.segments[0].paceRevChangePct, -20)
})

test('normalizeAdsTabRows parses Ads - Instamart CAMPAIGN_START_DATE / CAMPAIGN_END_DATE (M/D/YYYY) when Month column is absent', () => {
  const tabCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'month',
  }
  const grid = [
    ['CAMPAIGN_ID', 'CAMPAIGN_NAME', 'GOAL', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE', 'CAMPAIGN_STATUS', 'BIDDING_TYPE', 'BUDGET_TYPE', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_A2C', 'TOTAL_GMV', 'TOTAL_CONVERSIONS', 'TOTAL_DIRECT_GMV_7_DAYS', 'TOTAL_DIRECT_GMV_14_DAYS'],
    ['c1', 'Incremental ads - Collection ads', 'NA', '12/3/2026', '12/31/2026', 'CAMPAIGN_STATUS_BOOKED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', '30000', '2000', '22575.15', '400', '80', '90360', '240', '78000', '90360'],
    ['c2', 'Kerela- Sep - Plan', 'NA', '8/29/2026', '9/13/2026', 'CAMPAIGN_STATUS_PAUSED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', '15000', '1000', '13816.30', '120', '30', '7245', '20', '6000', '7245'],
    ['c3', 'ItemAds_15Dec_0442PM', 'NA', '12/15/2026', '', 'CAMPAIGN_STATUS_BOOKED', 'BIDDING_STRATEGY_TYPE_CPC', 'Daily', '1200', '500', '1636.02', '25', '5', '260', '1', '260', '260'],
  ]

  const res = normalizeAdsTabRows(tabCfg, grid)
  assert.equal(res.health.acceptedRows, 3)
  assert.equal(res.health.warnings.length, 0)
  // 12/3/2026 must parse as Dec 3 (2026-12), NOT Mar 12 (2026-03)
  assert.equal(res.rows[0].month, '2026-12')
  assert.equal(res.rows[0].campaign_start_date, '2026-12-03')
  assert.equal(res.rows[0].campaign_end_date, '2026-12-31')
  assert.equal(res.rows[0].granularity, 'month')
  // Midpoint of 8/29/2026 -> 9/13/2026 resolves to Sep 2026
  assert.equal(res.rows[1].month, '2026-09')
  // Open-ended campaign falls back to start date month
  assert.equal(res.rows[2].month, '2026-12')
  assert.equal(res.rows[2].campaign_end_date, null)
})

test('normalizeAdsTabRows and normalizeAdsSource handle daily Ads - Instamart Date, DD/MM/YYYY starts, comma-decimals & scaled spend', () => {
  const tabCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
  }
  const grid = [
    ['Date', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'GOAL', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE', 'CAMPAIGN_STATUS', 'BIDDING_TYPE', 'BUDGET_TYPE', 'BRAND_NAME', 'eCPM', 'eCPC', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_CTR', 'TOTAL_A2C', 'TOTAL_GMV', 'TOTAL_CONVERSIONS'],
    ['2026-12-16', 'c1', 'Incremental ads - Collection ads', 'NA', '03/12/2026', '31/12/2026', 'CAMPAIGN_STATUS_BOOKED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', 'GEM EDIBLE OILS PVT LIMITED', '0.65', 'NA', '2,324', '100', '1,502.15', '19', '0.82%', '0', '3,872', '13'],
    ['2026-08-31', 'c2', 'ItemAds_06Aug_CHENNAI', 'NA', '06/08/2026', '', 'CAMPAIGN_STATUS_PAUSED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', "GEM'S GOLD", '3,72', 'NA', '1,344', '4,961', '50,004,442.00', '22', '1,64%', '11', '3,405', '8'],
    ['2026-08-01', 'c3', 'ItemAds_CPC_01Aug_COIMBATORE', 'NA', '01/08/2026', '', 'CAMPAIGN_STATUS_STOPPED', 'BIDDING_STRATEGY_TYPE_CPC', 'Daily', "GEM'S GOLD", 'NA', '132,49', '796', '1,500', '2252,39', '17', '2,14%', '10', '2,560', '7'],
  ]

  const res = normalizeAdsTabRows(tabCfg, grid)
  assert.equal(res.rows.length, 3)
  assert.equal(res.rows[0].date, '2026-12-16')
  assert.equal(res.rows[0].granularity, 'day')
  assert.equal(res.rows[0].campaign_start_date, '2026-12-03')
  assert.equal(res.rows[0].sheet_ctr, 0.82)
  assert.equal(res.rows[0].spend, 1502.15)
  // 50,004,442.00 scaled down by 10,000 -> 5000.44 matching eCPM 3.72 * 1344 = 4999.68
  assert.equal(res.rows[1].spend, 5000.44)
  // Comma-decimal 2252,39 -> 2252.39
  assert.equal(res.rows[2].spend, 2252.39)

  // Verify SalesFeed normalizeAdsSource handles the same rows cleanly
  const objs = grid.slice(1).map(row => Object.fromEntries(grid[0].map((h, i) => [h, row[i]])))
  const v2 = normalizeAdsSource({
    id: 'ads-instamart',
    platform: 'Swiggy Instamart',
    subChannel: 'Swiggy Instamart',
    adType: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
    dateFormat: 'year-first',
  }, objs, {
    date: 'Date',
    startDate: 'CAMPAIGN_START_DATE',
    endDate: 'CAMPAIGN_END_DATE',
    campaignId: 'CAMPAIGN_ID',
    campaignName: 'CAMPAIGN_NAME',
    brand: 'BRAND_NAME',
    impressions: 'TOTAL_IMPRESSIONS',
    clicks: 'TOTAL_CLICKS',
    spend: 'TOTAL_BUDGET_BURNT',
    attributedGmv: 'TOTAL_GMV',
    conversions: 'TOTAL_CONVERSIONS',
    ecpm: 'eCPM',
    ecpc: 'eCPC',
  })
  assert.equal(v2.rows.length, 3)
  assert.equal(v2.latestPeriod, '2026-12-16')
  assert.equal(Math.round(v2.totalSpend * 100) / 100, 8754.98)
})

test('reconcileInstamartRollupRows strips prior-month duplicates on YYYY-MM-01, moves missing campaigns to prior month, and supports Brand filter', () => {
  const tabCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
  }
  const grid = [
    ['Date', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE', 'BRAND_NAME', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_GMV', 'TOTAL_CONVERSIONS'],
    // Daily Nov rows for Camp A (sum = 3000)
    ['2026-11-15', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '3000', '1500', '20', '5000', '10'],
    ['2026-11-30', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '3000', '1500', '20', '5000', '10'],
    // 2026-12-01 prior-month rollup dump: cA duplicates Nov (3000), cB only ran in Nov (end 30/11/2026, spend 60000)
    ['2026-12-01', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '6000', '3000', '40', '10000', '20'],
    ['2026-12-01', 'cB', 'Incremental - SILB', '01/11/2026', '30/11/2026', 'GEM EDIBLE OILS PVT LIMITED', '150000', '60000', '900', '250000', '500'],
    // Normal Dec daily rows
    ['2026-12-02', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '2000', '1000', '15', '8000', '15'],
    ['2026-12-03', 'cC', 'GOPINATH', '30/09/2026', '', 'GEM EDIBLE OILS PVT LIMITED', '4000', '2000', '30', '9000', '20'],
  ]

  const res = normalizeAdsTabRows(tabCfg, grid)
  // Duplicate cA on 2026-12-01 is dropped -> 5 rows total
  assert.equal(res.rows.length, 5)
  // cB moved from 2026-12-01 to monthly 2026-11
  const movedB = res.rows.find(r => r.campaign_id === 'cB')
  assert.equal(movedB.month, '2026-11')
  assert.equal(movedB.date, null)
  assert.equal(movedB.granularity, 'month')

  // Dec contains ONLY true Dec daily rows (1000 + 2000 = 3000, not 66000)
  const decAll = filterAdsRows(res.rows, { accountType: 'All', platform: 'Swiggy Instamart', dateFrom: '2026-12-01', dateTo: '2026-12-31' })
  assert.equal(decAll.reduce((s, r) => s + r.spend, 0), 3000)

  // GEM'S GOLD merges GEM'S GOLD + GEM EDIBLE OILS PVT LIMITED into single brand (1000 + 2000 = 3000)
  const decGold = filterAdsRows(res.rows, { accountType: 'All', platform: 'Swiggy Instamart', brand: "GEM'S GOLD", dateFrom: '2026-12-01', dateTo: '2026-12-31' })
  assert.equal(decGold.reduce((s, r) => s + r.spend, 0), 3000)
  assert.equal(decGold.every(r => r.brand_name === "GEM'S GOLD"), true)
})

test('reconcileInstamartRollupRows preserves real YYYY-MM-01 daily rows added alongside prior-month rollups', () => {
  const tabCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
  }
  const grid = [
    ['Date', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE', 'BRAND_NAME', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_GMV', 'TOTAL_CONVERSIONS'],
    ['2026-11-15', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '10000', '5000', '50', '15000', '30'],
    ['2026-11-30', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '10000', '5000', '50', '15000', '30'],
    // 2026-12-01 contains BOTH a real Dec 1 daily row for cA (~2107) AND the Nov rollup duplicate (10000) AND ended Nov campaign cB (60000)
    ['2026-12-01', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '4217', '2107', '86', '23439', '69'],
    ['2026-12-01', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '20000', '10000', '100', '30000', '60'],
    ['2026-12-01', 'cB', 'Incremental - SILB', '01/11/2026', '30/11/2026', 'GEM EDIBLE OILS PVT LIMITED', '150000', '60000', '900', '250000', '500'],
    // Dec 02 daily row for cA
    ['2026-12-02', 'cA', 'Ads', '01/10/2026', '', "GEM'S GOLD", '5499', '2747.50', '91', '22000', '55'],
  ]

  const res = normalizeAdsTabRows(tabCfg, grid)
  const decGold = filterAdsRows(res.rows, { accountType: 'All', platform: 'Swiggy Instamart', brand: "GEM'S GOLD", dateFrom: '2026-12-01', dateTo: '2026-12-31' })
  // 2107 (Dec 1 real) + 2747.50 (Dec 2 real) = 4854.50; 10000 Nov duplicate is dropped and cB moved to 2026-11
  assert.equal(decGold.length, 2)
  assert.equal(decGold.reduce((s, r) => s + r.spend, 0), 4854.5)
  assert.equal(res.health.reconciledRollups?.[0]?.keptDailyCount, 1)
  assert.equal(res.health.reconciledRollups?.[0]?.droppedDups, 1)
  assert.equal(res.health.reconciledRollups?.[0]?.movedCount, 1)
})

test('parses updated Ads - Amazon Vendor schema (month-only labels, repeated headers, Total rows) and skips blank-Date Instamart rows', () => {
  const amazonCfg = {
    id: 'ads-amazon-vendor',
    tab: 'Ads - Amazon Vendor',
    platform: 'Amazon',
    account_type: 'Vendor',
    ad_type: 'AMAZON_VENDOR_ADS',
    granularity: 'month',
  }
  const amazonGrid = [
    ['Month', 'Campaign Name', 'Start Date', 'Budget Amount', 'Clicks', 'Impressions', 'Ad Revenue', 'Ad Spend', 'Total Orders', 'ACOS', 'ROAS', 'CVR %', 'CTR %', 'CPC', 'Top-of-search Impression', 'Purchase (NTB)', '% Purchases (NTB)', 'Sales (NTB)', '% Sales (NTB)', 'CPM', 'Viewable Impresson'],
    ['September', 'GN 1L SP', '01-09-2026', '5000', '120', '24000', '18000', '3000', '45', '16.67%', '6.0', '37.5%', '0.50%', '25', '12%', '18', '40%', '7200', '40%', '125', '19000'],
    ['Total', '', '', '5000', '120', '24000', '18000', '3000', '45', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['Month', 'Campaign Name', 'Start Date', 'Budget Amount', 'Clicks', 'Impressions', 'Ad Revenue', 'Ad Spend', 'Total Orders', 'ACOS', 'ROAS', 'CVR %', 'CTR %', 'CPC', 'Top-of-search Impression', 'Purchase (NTB)', '% Purchases (NTB)', 'Sales (NTB)', '% Sales (NTB)', 'CPM', 'Viewable Impresson'],
    ['December', 'Mustard 1L SP', '01-12-2026', '6000', '90', '15000', '12000', '2000', '30', '16.67%', '6.0', '33.3%', '0.60%', '22.22', '18%', '10', '33%', '4000', '33%', '133', '11000'],
  ]
  const amz = normalizeAdsTabRows(amazonCfg, amazonGrid)
  assert.equal(amz.health.unknownColumns.length, 0)
  assert.equal(amz.rows.length, 2)
  assert.equal(amz.rows[0].month, '2026-09')
  assert.equal(amz.rows[0].spend, 3000)
  assert.equal(amz.rows[0].ad_revenue, 18000)
  assert.equal(amz.rows[0].orders, 45)
  assert.equal(amz.rows[0].new_to_brand, 18)
  assert.equal(amz.rows[1].month, '2026-12')

  const v2Objs = amazonGrid.slice(1).map(row => Object.fromEntries(amazonGrid[0].map((h, i) => [h, row[i]])))
  const v2Amz = normalizeAdsSource({
    id: 'ads-amazon',
    platform: 'Amazon Vendor',
    subChannel: 'Amazon Vendor',
    adType: 'AMAZON_SPONSORED',
    granularity: 'month',
    dateFormat: 'month-name-year',
  }, v2Objs, {
    month: 'Month',
    monthFallback: 'Month-Year',
    startDate: 'Start Date',
    budget: 'Budget Amount',
    campaignName: 'Campaign Name',
    campaignNameFallback: 'Campaign name',
    impressions: 'Impressions',
    clicks: 'Clicks',
    attributedGmv: 'Ad Revenue',
    spend: 'Ad Spend',
    spendFallback: 'Total cost',
    conversions: 'Total Orders',
  })
  assert.equal(v2Amz.rows.length, 2)
  assert.equal(v2Amz.totalSpend, 5000)
  assert.equal(v2Amz.latestPeriod, '2026-12')

  const instaDailyCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
  }
  const instaGrid = [
    ['Date', 'Month', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE', 'TOTAL_IMPRESSIONS', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_GMV', 'TOTAL_CONVERSIONS'],
    ['22/12/2026', 'December', 'c1', 'Ads 1', '01/12/2026', '31/12/2026', '2000', '1000', '20', '5000', '10'],
    ['', 'December', 'c1', 'Ads 1', '01/12/2026', '31/12/2026', '2000', '1000', '20', '5000', '10'],
  ]
  const instaRes = normalizeAdsTabRows(instaDailyCfg, instaGrid)
  assert.equal(instaRes.rows.length, 1)
  assert.equal(instaRes.rows[0].date, '2026-12-22')
})

test('normalizes Title Case Ads - Instamart columns across both normalizeAdsTabRows and normalizeAdsSource', () => {
  const instaCfg = {
    id: 'ads-instamart',
    tab: 'Ads - Instamart',
    platform: 'Swiggy Instamart',
    account_type: 'Seller',
    ad_type: 'INSTAMART_CAMPAIGNS',
    granularity: 'day',
  }
  const grid = [
    ['Date', 'Campaign ID', 'Campaign Name', 'Goal', 'Campaign Start Date', 'Campaign End Date', 'Campaign Status', 'Bidding Type', 'Budget Type', 'Brand Name', 'eCPM', 'eCPC', 'Total Impressions', 'Total Budget', 'Total Budget Burnt', 'Total Clicks', 'Total CTR', 'Total A2C', 'A2C Rate', 'Total GMV', 'Total Conversions', 'Total Direct GMV (7 Days)', 'Total Direct GMV (14 Days)'],
    ['22/12/2026', 'c1', 'Ads 1', 'VISIBILITY', '01/12/2026', '31/12/2026', 'BOOKED', 'BIDDING_STRATEGY_TYPE_CPM', 'Daily', "GEM'S GOLD", '0.50', 'NA', '2,002', '1000', '1,000.00', '19', '0.95%', '10', '52.6%', '8,856', '25', '7,000', '8,000'],
  ]
  const res = normalizeAdsTabRows(instaCfg, grid)
  assert.equal(res.health.unknownColumns.length, 0)
  assert.equal(res.rows.length, 1)
  assert.equal(res.rows[0].date, '2026-12-22')
  assert.equal(res.rows[0].brand_name, "GEM'S GOLD")
  assert.equal(res.rows[0].spend, 1000)
  assert.equal(res.rows[0].ad_revenue, 8856)
  assert.equal(res.rows[0].impressions, 2002)
  assert.equal(res.rows[0].clicks, 19)
  assert.equal(res.rows[0].orders, 25)
  assert.equal(res.rows[0].ad_type_detail, 'INSTAMART_CPM')

  const objs = [Object.fromEntries(grid[0].map((h, i) => [h, grid[1][i]]))]
  const v2 = normalizeAdsSource(
    { id: 'ads-instamart', platform: 'Swiggy Instamart', subChannel: 'Swiggy Instamart', adType: 'INSTAMART_CAMPAIGNS', granularity: 'day', dateFormat: 'day-first' },
    objs,
    {
      date: 'Date',
      startDate: 'Campaign Start Date',
      endDate: 'Campaign End Date',
      campaignId: 'Campaign ID',
      campaignName: 'Campaign Name',
      brand: 'Brand Name',
      impressions: 'Total Impressions',
      clicks: 'Total Clicks',
      spend: 'Total Budget Burnt',
      attributedGmv: 'Total GMV',
      conversions: 'Total Conversions',
    },
  )
  assert.equal(v2.rows.length, 1)
  assert.equal(v2.totalSpend, 1000)
  assert.equal(v2.rows[0].brand, "GEM'S GOLD")
  assert.equal(v2.rows[0].attributedSales, 8856)
})
