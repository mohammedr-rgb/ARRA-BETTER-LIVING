import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoDetectMapping,
  calculateQCommerceDashboard,
  calculateSalesAnalytics,
  classifySalesChannel,
  normalizeAdsSource,
  normalizeAlias,
  normalizeCityName,
  normalizeCompetitorSource,
  normalizeInventorySource,
  normalizeParitySource,
  normalizeSalesSource,
  salesDate,
  salesNumber,
} from '../src/lib/v2/salesAnalytics.js'
import { buildCanonicalProductSignature, diagnoseLossAndFix } from '../src/lib/v2/masterPoAnalytics.js'

test('parses rupee values, bracketed negatives, missing values, and configured date formats', () => {
  assert.equal(salesNumber('₹1,234.50'), 1234.5)
  assert.equal(salesNumber('(Rs. 24.50)'), -24.5)
  assert.equal(salesNumber('NA'), null)
  assert.equal(salesDate('07/08/2026', 'day-first'), '2026-08-07')
  assert.equal(salesDate('07/08/2026', 'month-first'), '2026-07-08')
  assert.equal(salesDate('2026-08-07', 'day-first'), '2026-08-07')
  assert.equal(salesDate('12 Mar 2025'), '2025-03-12')
  assert.equal(salesDate(45728), '2025-03-12')
})

test('normalizes platform aliases and detects matching raw headers', () => {
  assert.equal(normalizeAlias('Insta', { Insta: 'Swiggy Instamart' }), 'Swiggy Instamart')
  assert.deepEqual(autoDetectMapping(['SKU', 'Product Title', 'Invoice value', 'qty_sold'], 'sales'), {
    productCode: 'SKU', productName: 'Product Title', grossValue: 'Invoice value', units: 'qty_sold',
  })
})

test('keeps valid source rows and rejects repeated headers and totals in memory', () => {
  const source = {
    kind: 'sales', platform: 'Amazon', dateFormat: 'month-first',
    mapping: { productCode: 'asin', productName: 'itemName', dateDay: 'orderDay', dateMonth: 'orderMonth', dateYear: 'orderYear', units: 'grossUnits', grossValue: 'grossSales', netSales: 'netSales' },
  }
  const result = normalizeSalesSource(source, [
    { asin: 'B001', itemName: 'Groundnut Oil', orderDay: '5', orderMonth: '6', orderYear: '2026', grossUnits: '2', grossSales: '500', netSales: '420' },
    { asin: 'asin', itemName: 'itemName', orderDay: 'orderDay', orderMonth: 'orderMonth', orderYear: 'orderYear', grossUnits: 'grossUnits', grossSales: 'grossSales', netSales: 'netSales' },
    { asin: '', itemName: 'Total Sales', orderDay: '', orderMonth: '', orderYear: '', grossUnits: '', grossSales: '', netSales: '' },
  ], source.mapping, { aliases: { Amazon: 'Amazon Vendor' }, skuMaster: { 'Amazon Vendor:B001': 'SKU-GN-1' } })
  assert.equal(result.rows.length, 1)
  assert.equal(result.rows[0].platform, 'Amazon Vendor')
  assert.equal(result.rows[0].sku, 'SKU-GN-1')
  assert.equal(result.rows[0].date, '2026-06-05')
  assert.equal(result.rejected.repeatedHeader, 1)
  assert.equal(result.rejected.total, 1)
})

test('aggregates sales by platform, month, and SKU', () => {
  const result = calculateSalesAnalytics({
    sales: [
      { platform: 'Blinkit', sku: 'SKU-A', productName: 'Oil 1L', itemCode: '100', date: '2026-06-05', month: '2026-06', units: 2, grossValue: 500, netSales: 400 },
      { platform: 'Blinkit', sku: 'SKU-A', productName: 'Oil 1L', itemCode: '100', date: '2026-07-05', month: '2026-07', units: 3, grossValue: 750, netSales: 600 },
    ],
  })
  assert.equal(result.total.netSales, 1000)
  assert.equal(result.total.units, 5)
  assert.equal(result.platforms[0].momGrowth, 0.5)
  assert.equal(result.skuPerformance[0].units, 5)
  assert.equal(result.skuPerformance[0].netSales, 1000)
})

test('handles month-first-auto dates and normalizes city/facility names', () => {
  assert.equal(salesDate('26/10/2026', 'month-first-auto'), '2026-10-26')
  assert.equal(salesDate('11/30/2026', 'month-first-auto'), '2026-11-30')
  assert.equal(salesDate('12/11/2026', 'month-first-auto'), '2026-12-11')
  assert.equal(normalizeCityName('bengaluru'), 'Bangalore')
  assert.equal(normalizeCityName('Bangalore_2'), 'Bangalore')
  assert.equal(normalizeCityName('', 'Bengaluru B5 - Feeder Warehouse'), 'Bangalore')
})

test('normalizes inventory snapshots using only the latest date and computes Blinkit fallback stock', () => {
  const source = {
    id: 'blinkit-inv',
    kind: 'inventory',
    platform: 'Blinkit',
    dateFormat: 'month-first-auto',
    mapping: {
      date: 'created_at',
      city: 'City',
      cluster: 'backend_facility_name',
      productCode: 'item_id',
      productName: 'item_name',
      stockQty: 'Total QTY',
      backendQty: 'backend_inv_qty',
      frontendQty: 'frontend_inv_qty',
    },
  }
  const normalized = normalizeInventorySource(source, [
    { created_at: '12/10/2026', backend_facility_name: 'Bengaluru B5 - Feeder Warehouse', item_id: '101', item_name: 'Oil 1L', City: '', 'Total QTY': '50', backend_inv_qty: '30', frontend_inv_qty: '20' },
    { created_at: '12/11/2026', backend_facility_name: 'Bengaluru B5 - Feeder Warehouse', item_id: '101', item_name: 'Oil 1L', City: '', 'Total QTY': '', backend_inv_qty: '12', frontend_inv_qty: '8' },
    { created_at: '12/11/2026', backend_facility_name: 'Chennai C1 - Feeder Warehouse', item_id: '102', item_name: 'Oil 5L', City: 'Chennai', 'Total QTY': '0', backend_inv_qty: '0', frontend_inv_qty: '0' },
  ])
  assert.equal(normalized.latestDate, '2026-12-11')
  assert.equal(normalized.latestRows.length, 2)
  assert.equal(normalized.latestRows[0].city, 'Bangalore')
  assert.equal(normalized.latestRows[0].stockQty, 20)
  assert.equal(normalized.latestRows[1].stockQty, 0)
})

test('computes four-zone Q-commerce dashboard KPIs, daily channel split, geo clusters, and SKU DOI', () => {
  const result = calculateQCommerceDashboard({
    sales: [
      { platform: 'Blinkit', sku: 'Blinkit:101', itemCode: '101', productName: 'Oil 1L', city: 'Bangalore', cluster: 'Bangalore · B5', date: '2026-12-05', units: 10, grossValue: 2500, netSales: 2000 },
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:201', itemCode: '201', productName: 'Oil 1L', city: 'Bangalore', cluster: 'Bangalore · Koramangala', date: '2026-12-05', units: 20, grossValue: 5000, netSales: 4000 },
      { platform: 'Amazon Vendor', sku: 'Amazon Vendor:B01', itemCode: 'B01', productName: 'Oil 5L', city: 'Gurgaon', cluster: 'Gurgaon · Pin 122001', date: '2026-12-06', units: 5, grossValue: 5000, netSales: 4200 },
    ],
    inventory: [
      { platform: 'Blinkit', sku: 'Blinkit:101', itemCode: '101', productName: 'Oil 1L', city: 'Bangalore', cluster: 'Bangalore · B5', stockQty: 30, openPoQty: 0 },
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:201', itemCode: '201', productName: 'Oil 1L', city: 'Bangalore', cluster: 'Bangalore · Koramangala', stockQty: 0, openPoQty: 50 },
    ],
  })
  assert.equal(result.kpis.grossSales, 12500)
  assert.equal(result.kpis.netRevenue, 10200)
  assert.equal(result.kpis.totalOrders, 35)
  assert.equal(Math.round(result.kpis.aov), 357)
  assert.equal(result.kpis.stockoutRate, 50)
  assert.equal(result.dailyTrend.length, 2)
  assert.equal(result.dailyTrend[0].isWeekend, true)
  assert.equal(result.dailyTrend[0].Blinkit, 2000)
  assert.equal(result.dailyTrend[0]['Swiggy Instamart'], 4000)
  assert.equal(result.geoByCity[0].city, 'Bangalore')
  assert.equal(result.geoByCluster[0].cluster, 'Gurgaon (Amazon Node)')
  const blinkitSku = result.skuActionGrid.find(r => r.key === 'Blinkit|Blinkit:101')
  assert.equal(blinkitSku.unitsSold, 10)
  assert.equal(blinkitSku.currentStock, 30)
  assert.equal(blinkitSku.doi, 6)
  assert.equal(blinkitSku.stockStatus, 'Critical (<7d)')
  const instaSku = result.skuActionGrid.find(r => r.key === 'Swiggy Instamart|Swiggy Instamart:201')
  assert.equal(instaSku.stockStatus, 'Out of Stock')
})

test('matches mismatched product names across Master PO_Data and platform sales sheets', () => {
  const poSig = buildCanonicalProductSignature("GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr")
  const instaSig = buildCanonicalProductSignature("GEM'S GOLD Cold Pressed Groundnut oil Pouch", '1 ltr')
  const amzSig = buildCanonicalProductSignature("GEM'S GOLD Cold Pressed Groundnut oil Pouch 1L Scan the QR")
  assert.equal(poSig.signature, 'gems|groundnut|1000ml|pouch')
  assert.equal(instaSig.signature, poSig.signature)
  assert.equal(amzSig.signature, poSig.signature)

  const can5LSig = buildCanonicalProductSignature('Gems GoldPhysically Refined Sunflower OilSmart Bottle - 1L (Can 5000 millilitre)')
  const poCan5LSig = buildCanonicalProductSignature("GEM'S GOLD Physically Refined Sunflower oil Can 5.0 ltr")
  assert.equal(can5LSig.signature, poCan5LSig.signature)
})

test('uses sales sheet invoice cost and GEM/purchase cost, derives tonnage/boxes, diagnoses loss, and flags drops', () => {
  const dashboard = calculateQCommerceDashboard({
    from: '2026-12-01',
    to: '2026-12-07',
    sales: [
      // Previous week in Chennai (high volume -> drop alert in current week)
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:385204', itemCode: '385204', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Chennai', date: '2026-11-26', units: 40, grossValue: 12600, netSales: 10000, invoiceCost: 7200, gemCost: 6400, purchaseCost: 6400, offerValue: 0 },
      // Current week: sold at heavy loss vs sheet invoice cost ₹2150 (₹215/unit) and GEM cost ₹1750
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:385204', itemCode: '385204', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Chennai', date: '2026-12-05', units: 10, grossValue: 2600, netSales: 1600, invoiceCost: 2150, gemCost: 1750, purchaseCost: 1750, offerValue: 600 },
    ],
  })

  assert.equal(dashboard.kpis.invoiceCostTotal, 2150)
  assert.equal(dashboard.kpis.purchaseCostTotal, 1750)
  assert.equal(dashboard.kpis.netVsInvoice, -550)
  assert.ok(Math.abs(dashboard.kpis.totalTonnageKg - 9.1) < 0.01)
  assert.equal(dashboard.kpis.totalBoxes, 1)
  assert.equal(dashboard.lossSkus.length, 1)
  assert.match(dashboard.lossSkus[0].lossRootCause, /Heavy promo burn/i)
  assert.ok(dashboard.lossSkus[0].suggestedPrice > 260)
  assert.ok(dashboard.lossSkus[0].targetInvoiceCost < 160)
  assert.equal(dashboard.geoByCity[0].focusStatus, 'Focus: Sales Drop')
  assert.ok(dashboard.alerts.some(a => a.type === 'Platform Drop'))
  assert.ok(dashboard.alerts.some(a => a.type === 'City Drop'))
  assert.ok(dashboard.alerts.some(a => a.type === 'Invoice Cost Loss'))

  const diag = diagnoseLossAndFix({ unitsSold: 1, grossSales: 200, netRevenue: 150, invoiceCostTotal: 180, offerTotal: 0, poMrp: 300 })
  assert.equal(diag.isLoss, true)
  assert.equal(diag.breakEvenPrice, 240)
})

test('analyzes loss-making cities with sheet invoice costs, offers, competitor prices, and suggests max invoice cost', () => {
  const competitors = normalizeCompetitorSource({ dateFormat: 'year-first' }, [
    { Date: '2026-12-07', City: 'CHENNAI', Product: 'Pouch 1 L', Brand: 'Gem', Price: '₹235' },
    { Date: '2026-12-07', City: 'CHENNAI', Product: 'Pouch 1 L', Brand: 'VVD', Price: '₹210' },
    { Date: '2026-12-07', City: 'CHENNAI', Product: 'Pouch 1 L', Brand: 'Mr. Gold', Price: '₹218' },
  ]).rows

  const parity = normalizeParitySource({ dateFormat: 'year-first' }, [
    { Date: '2026-12-10', City: 'CHENNAI', Product: '1l pouch', Availability: 'Available', MRP: '₹275', Gem: '₹235' },
  ]).rows

  const dashboard = calculateQCommerceDashboard({
    competitors,
    parity,
    from: '2026-12-01',
    to: '2026-12-07',
    sales: [
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:385204', itemCode: '385204', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Chennai', date: '2026-12-05', units: 10, grossValue: 2750, netSales: 1700, invoiceCost: 2050, gemCost: 1780, purchaseCost: 1780, offerValue: 550 },
    ],
  })

  assert.equal(dashboard.lossCities.length, 1)
  const chennai = dashboard.cityGrowthTable.find(c => c.city === 'Chennai')
  assert.ok(chennai)
  assert.equal(chennai.isLossCity, true)
  assert.equal(chennai.displayStatus, 'Loss Making')
  assert.equal(chennai.compLowestBrand, 'VVD')
  assert.equal(chennai.compLowestPrice, 210)
  assert.ok(chennai.offerPctOfGmv >= 20)
  assert.ok(chennai.suggestedMaxInvoiceCost < 205)
  assert.ok(chennai.costReductionNeeded > 0)
  assert.match(chennai.cityRootCause, /VVD undercuts/i)
  assert.match(chennai.citySuggestion, /Invoice Cost/i)
  assert.ok(dashboard.alerts.some(a => a.type === 'Loss-Making Cities'))
})

test('normalizes monthly & daily Ads sheets, splits Blinkit Seller (N.t.h) vs Vendor, deducts Ads in P&L, and suggests Invoice Cost & MRP fixation', () => {
  assert.equal(classifySalesChannel('Blinkit', 'N.t.h Extra Virgin Olive Oil 1 ltr'), 'Blinkit Seller')
  assert.equal(classifySalesChannel('Blinkit', "Gem's Gold Cold Pressed Groundnut Oil 1 ltr"), 'Blinkit Vendor')
  assert.equal(classifySalesChannel('Swiggy Instamart', "GEM'S GOLD Pouch 1 ltr"), 'Swiggy Instamart')

  const instamartAds = normalizeAdsSource(
    { id: 'ads-instamart', platform: 'Swiggy Instamart', subChannel: 'Swiggy Instamart', adType: 'INSTAMART_CAMPAIGNS', granularity: 'month' },
    [{ Month: 'January-2026', CAMPAIGN_NAME: 'Brand Oil', TOTAL_BUDGET_BURNT: '6200', TOTAL_GMV: '18600', TOTAL_IMPRESSIONS: '10000', TOTAL_CLICKS: '200', TOTAL_CONVERSIONS: '40' }],
    { month: 'Month', campaignName: 'CAMPAIGN_NAME', spend: 'TOTAL_BUDGET_BURNT', attributedGmv: 'TOTAL_GMV', impressions: 'TOTAL_IMPRESSIONS', clicks: 'TOTAL_CLICKS', conversions: 'TOTAL_CONVERSIONS' },
  )
  assert.equal(instamartAds.rows.length, 1)
  assert.equal(instamartAds.rows[0].month, '2026-01')
  assert.equal(instamartAds.totalSpend, 6200)

  // Also verify updated Ads - Instamart schema (no Month column, M/D/YYYY CAMPAIGN_START_DATE / CAMPAIGN_END_DATE)
  const instamartCampaignDates = normalizeAdsSource(
    { id: 'ads-instamart', platform: 'Swiggy Instamart', subChannel: 'Swiggy Instamart', adType: 'INSTAMART_CAMPAIGNS', granularity: 'month', dateFormat: 'month-first' },
    [
      { CAMPAIGN_NAME: 'Dec Collection', CAMPAIGN_START_DATE: '12/3/2026', CAMPAIGN_END_DATE: '12/31/2026', TOTAL_BUDGET_BURNT: '22575', TOTAL_GMV: '90360' },
      { CAMPAIGN_NAME: 'Sep Plan', CAMPAIGN_START_DATE: '8/29/2026', CAMPAIGN_END_DATE: '9/13/2026', TOTAL_BUDGET_BURNT: '13816', TOTAL_GMV: '7245' },
    ],
    { month: 'Month', startDate: 'CAMPAIGN_START_DATE', endDate: 'CAMPAIGN_END_DATE', campaignName: 'CAMPAIGN_NAME', spend: 'TOTAL_BUDGET_BURNT', attributedGmv: 'TOTAL_GMV' },
  )
  assert.equal(instamartCampaignDates.rows.length, 2)
  assert.equal(instamartCampaignDates.rows[0].month, '2026-12')
  assert.equal(instamartCampaignDates.rows[1].month, '2026-09')

  const sellerListingAds = normalizeAdsSource(
    { id: 'ads-blinkit-seller-listing', platform: 'Blinkit', subChannel: 'Blinkit Seller', adType: 'PRODUCT_LISTING', granularity: 'day', dateFormat: 'day-first' },
    [{ Date: '10-01-2026', 'Campaign Name': 'NTH Olive Oil', Impressions: '500', 'Estimated Budget Consumed': '1200', 'Direct Sales': '2000', 'Indirect Sales': '500' }],
    { date: 'Date', campaignName: 'Campaign Name', impressions: 'Impressions', spend: 'Estimated Budget Consumed', directSales: 'Direct Sales', indirectSales: 'Indirect Sales' },
  )
  const vendorListingAds = normalizeAdsSource(
    { id: 'ads-blinkit-vendor-listing', platform: 'Blinkit', subChannel: 'Blinkit Vendor', adType: 'PRODUCT_LISTING', granularity: 'day', dateFormat: 'day-first' },
    [{ Date: '10-01-2026', 'Campaign Name': "GEM'S GOLD", Impressions: '800', 'Estimated Budget Consumed': '800', 'Direct Sales': '3000', 'Indirect Sales': '1000' }],
    { date: 'Date', campaignName: 'Campaign Name', impressions: 'Impressions', spend: 'Estimated Budget Consumed', directSales: 'Direct Sales', indirectSales: 'Indirect Sales' },
  )

  const dashboard = calculateQCommerceDashboard({
    from: '2026-01-01',
    to: '2026-01-31',
    ads: [...instamartAds.rows, ...sellerListingAds.rows, ...vendorListingAds.rows],
    parity: [
      { date: '2026-01-10', city: 'Chennai', productName: "GEM'S GOLD Groundnut Pouch 1 ltr", availability: 'Available', mrp: 290, sellingPrice: 240 },
    ],
    sales: [
      // Blinkit Seller (N.t.h): Net 3000, Inv 2500 -> Pre-Ads +500, minus Seller Ads 1200 -> Post-Ads -700 LOSS!
      { platform: 'Blinkit', sku: 'Blinkit:NTH1', itemCode: 'NTH1', productName: 'N.t.h Extra Virgin Olive Oil 1 ltr', city: 'Chennai', date: '2026-01-10', units: 10, grossValue: 4000, netSales: 3000, invoiceCost: 2500, offerValue: 200 },
      // Blinkit Vendor (Gem's): Net 4200, Inv 2800 -> Pre-Ads +1400, minus Vendor Ads 800 -> Post-Ads +600 Profitable
      { platform: 'Blinkit', sku: 'Blinkit:GEM1', itemCode: 'GEM1', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Chennai', date: '2026-01-10', units: 15, grossValue: 4500, netSales: 4200, invoiceCost: 2800, offerValue: 0 },
      // Swiggy Instamart: full Jan 2026 overlaps -> 6200 Ads spend
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:101', itemCode: '101', productName: "GEM'S GOLD Groundnut Pouch", variant: '1 ltr', city: 'Chennai', date: '2026-01-10', units: 40, grossValue: 11000, netSales: 9600, invoiceCost: 7000, purchaseCost: 5600, gemCost: 6000, offerValue: 0 },
    ],
  })

  assert.equal(dashboard.kpis.adsSpendTotal, 8200)
  assert.equal(dashboard.kpis.blinkitSellerAds, 1200)
  assert.equal(dashboard.kpis.blinkitVendorAds, 800)
  assert.equal(dashboard.kpis.invoiceCostTotal, 12300)
  assert.equal(dashboard.kpis.invoiceCostUnits, 65)
  assert.equal(Math.round(dashboard.kpis.invCostPerSoldUnit), 189)
  assert.equal(dashboard.kpis.purchaseCostTotal, 5600)
  assert.equal(dashboard.kpis.purchaseCostUnits, 40)
  assert.equal(dashboard.kpis.prodCostPerSoldUnit, 140)
  assert.equal(dashboard.kpis.gemCostTotal, 6000)
  const swiggyPlat = dashboard.platformComparison.find(p => p.platform === 'Swiggy Instamart')
  assert.equal(swiggyPlat.invCostPerSoldUnit, 175)
  assert.equal(swiggyPlat.prodCostPerSoldUnit, 140)
  const swiggyChan = dashboard.channelEconomics.find(c => c.channel === 'Swiggy Instamart')
  assert.equal(swiggyChan.purchaseCostTotal, 5600)
  assert.equal(swiggyChan.gemCostTotal, 6000)
  // Swiggy Net 9600 - Prod 5600 - Ads 6200 = -2200; Net 9600 - GEM 6000 - Ads 6200 = -2600
  assert.equal(swiggyChan.netVsProd, 4000)
  assert.equal(swiggyChan.netProfitVsProdAfterAds, -2200)
  assert.equal(swiggyChan.netProfitVsGemAfterAds, -2600)
  const swiggySku = dashboard.skuActionGrid.find(s => s.sku === 'Swiggy Instamart:101')
  assert.equal(swiggySku.netVsPurchaseAfterAds, -2200)
  assert.equal(swiggySku.netVsGemAfterAds, -2600)

  const sellerChan = dashboard.channelEconomics.find(c => c.channel === 'Blinkit Seller')
  assert.ok(sellerChan)
  assert.equal(sellerChan.netVsInvoice, 500)
  assert.equal(sellerChan.netProfitAfterAds, -700)
  assert.equal(sellerChan.isLossAfterAds, true)
  // Max Inv Cost / u at +5% post-ads margin: (300 - 120) / 1.05 = 171.42
  assert.ok(sellerChan.suggestedMaxInvoiceCost < 175)
  assert.ok(sellerChan.suggestedMrpFixation > 400)

  const vendorChan = dashboard.channelEconomics.find(c => c.channel === 'Blinkit Vendor')
  assert.ok(vendorChan)
  assert.equal(vendorChan.netProfitAfterAds, 600)
  assert.equal(vendorChan.isLossAfterAds, false)

  const nthSku = dashboard.skuActionGrid.find(s => s.sku === 'Blinkit:NTH1')
  assert.equal(nthSku.salesChannel, 'Blinkit Seller')
  assert.equal(nthSku.adsSpend, 1200)
  assert.equal(nthSku.isLoss, true)
  assert.match(nthSku.lossRootCause, /Ads burn/i)
})

test('builds last 2 days sales comparison, drop %, achieved %, and recovery suggestions even on single-day view', () => {
  const dash = calculateQCommerceDashboard({
    from: '2026-01-11',
    to: '2026-01-11',
    sales: [
      { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: 'Groundnut 1L', city: 'Chennai', date: '2026-01-10', units: 20, grossValue: 6000, netSales: 5000 },
      { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: 'Groundnut 1L', city: 'Bangalore', date: '2026-01-10', units: 20, grossValue: 6000, netSales: 5000 },
      { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: 'Groundnut 1L', city: 'Chennai', date: '2026-01-11', units: 16, grossValue: 4800, netSales: 4000 },
      { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: 'Groundnut 1L', city: 'Bangalore', date: '2026-01-11', units: 12, grossValue: 3600, netSales: 3000 },
      { platform: 'Blinkit', sku: 'BL:NTH', itemCode: 'NTH', productName: 'N.t.h Olive Oil 1L', city: 'Chennai', date: '2026-01-10', units: 10, grossValue: 4000, netSales: 3000 },
      { platform: 'Blinkit', sku: 'BL:NTH', itemCode: 'NTH', productName: 'N.t.h Olive Oil 1L', city: 'Chennai', date: '2026-01-11', units: 5, grossValue: 2000, netSales: 1500 },
    ],
    inventory: [
      { platform: 'Blinkit', sku: 'BL:NTH', city: 'Chennai', productName: 'N.t.h Olive Oil 1L', stockQty: 0 },
      { platform: 'Blinkit', sku: 'BL:NTH', city: 'Mumbai', productName: 'N.t.h Olive Oil 1L', stockQty: 0 },
    ],
  })

  const l2 = dash.lastTwoDays
  assert.equal(l2.hasTwoDays, true)
  assert.equal(l2.prevDate, '2026-01-10')
  assert.equal(l2.latestDate, '2026-01-11')
  assert.equal(l2.summary.prevNet, 13000)
  assert.equal(l2.summary.curNet, 8500)
  assert.equal(l2.summary.netDelta, -4500)
  assert.equal(l2.summary.recoveryGapNet, 4500)
  assert.equal(l2.summary.prevGmv, 16000)
  assert.equal(l2.summary.curGmv, 10400)
  assert.equal(l2.summary.gmvDelta, -5600)
  assert.equal(l2.summary.recoveryGapGmv, 5600)
  assert.equal(l2.summary.recoveryGapUnits, 17)

  const im = l2.channels.find(c => c.channel === 'Swiggy Instamart')
  assert.ok(im)
  assert.equal(Math.round(im.achievedPct), 70)
  assert.equal(Math.round(im.dropPct), 30)
  assert.equal(Math.round(im.gmvAchievedPct), 70)
  assert.equal(Math.round(im.gmvDropPct), 30)
  assert.equal(im.topDropCities[0].city, 'Bangalore')
  assert.equal(im.topDropGmvCities[0].city, 'Bangalore')
  assert.match(im.recoverySuggestion, /Bangalore/i)

  const blSeller = l2.channels.find(c => c.channel === 'Blinkit Seller')
  assert.ok(blSeller)
  assert.equal(blSeller.dropPct, 50)
  assert.equal(blSeller.gmvDropPct, 50)
  assert.match(blSeller.recoverySuggestion, /refill|OOS/i)
  assert.ok(l2.topDroppingSkus.length >= 2)
  const imTopSku = l2.topDroppingSkus.find(s => s.channel === 'Swiggy Instamart')
  assert.equal(imTopSku.prevNet, 10000)
  assert.equal(imTopSku.curNet, 7000)
  assert.equal(imTopSku.gmvDelta, -3600)
  assert.equal(l2.summary.hasProdCost, false)
  assert.equal(l2.summary.hasGemCost, false)
  assert.equal(l2.summary.prodCostDelta, null)
})

test('last 2 days comparison computes Production Cost and GEM Cost drop/change metrics and drivers', () => {
  const dash = calculateQCommerceDashboard({
    from: '2026-01-11',
    to: '2026-01-11',
    sales: [
      { platform: 'Blinkit', sku: 'BL:GEM', itemCode: 'GEM', productName: 'Gem Groundnut 1L', city: 'Chennai', date: '2026-01-10', units: 10, grossValue: 4000, netSales: 3000, purchaseCost: 2000, gemCost: 2200 },
      { platform: 'Blinkit', sku: 'BL:GEM', itemCode: 'GEM', productName: 'Gem Groundnut 1L', city: 'Bangalore', date: '2026-01-10', units: 10, grossValue: 4000, netSales: 3000, purchaseCost: 2000, gemCost: 2200 },
      { platform: 'Blinkit', sku: 'BL:GEM', itemCode: 'GEM', productName: 'Gem Groundnut 1L', city: 'Chennai', date: '2026-01-11', units: 8, grossValue: 3200, netSales: 2400, purchaseCost: 1600, gemCost: 1760 },
      { platform: 'Blinkit', sku: 'BL:GEM', itemCode: 'GEM', productName: 'Gem Groundnut 1L', city: 'Bangalore', date: '2026-01-11', units: 2, grossValue: 800, netSales: 600, purchaseCost: 400, gemCost: 440 },
    ],
  })

  const l2 = dash.lastTwoDays
  assert.equal(l2.summary.hasProdCost, true)
  assert.equal(l2.summary.hasGemCost, true)
  assert.equal(l2.summary.prevProdCost, 4000)
  assert.equal(l2.summary.curProdCost, 2000)
  assert.equal(l2.summary.prodCostDelta, -2000)
  assert.equal(l2.summary.prodCostChangePct, -50)
  assert.equal(l2.summary.recoveryGapProdCost, 2000)
  assert.equal(l2.summary.prevGemCost, 4400)
  assert.equal(l2.summary.curGemCost, 2200)
  assert.equal(l2.summary.gemCostDelta, -2200)
  assert.equal(l2.summary.gemCostChangePct, -50)

  const bv = l2.channels.find(c => c.channel === 'Blinkit Vendor')
  assert.ok(bv)
  assert.equal(bv.prodCostDropPct, 50)
  assert.equal(bv.gemCostDropPct, 50)
  assert.equal(bv.topDropProdCostCities[0].city, 'Bangalore')
  assert.equal(bv.topDropGemCostCities[0].city, 'Bangalore')
  assert.equal(l2.topDroppingSkus[0].prodCostDelta, -2000)
  assert.equal(l2.topDroppingSkus[0].gemCostDelta, -2200)
})

test('Blinkit sales normalization uses Col O (Net) and Col P/Q (GEM Cost / Gem Sold) separately from PRD', () => {
  const source = {
    id: 'blinkit-sales',
    platform: 'Blinkit',
    dateFormat: 'month-first',
    mapping: {
      productCode: 'item_id',
      productName: 'SKU',
      date: 'date',
      category: 'category',
      city: 'city_name',
      units: 'qty_sold',
      grossValue: 'mrp',
      invoiceValue: 'Invoice value',
      invoiceCost: 'Actual invoice',
      netSales: 'Net',
      netSalesFallback: 'Final Net',
      offerValue: 'OFFER VALUE',
      gemUnitCost: 'GEM Cost',
      gemCost: 'Gem Sold',
      purchaseCost: 'PRD',
    },
  }
  const norm = normalizeSalesSource(source, [
    {
      item_id: '101',
      SKU: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr",
      date: '12/14/2026',
      category: 'Oil',
      city_name: 'Chennai',
      qty_sold: '2',
      mrp: '550',
      'Invoice value': '426',
      'OFFER VALUE': '124',
      Net: '302',
      'GEM Cost': '186',
      'Gem Sold': '372',
      'Final Net': '362',
      'Actual invoice': '406',
      PRD: '390',
    },
    {
      item_id: '102',
      SKU: 'N.t.h Cold Pressed Groundnut Oil 1 ltr',
      date: '12/10/2026',
      category: 'Oil',
      city_name: 'Chennai',
      qty_sold: '4',
      mrp: '1796',
      'Invoice value': '',
      'OFFER VALUE': '',
      Net: '',
      'GEM Cost': '200',
      'Gem Sold': '',
      'Final Net': '',
      'Actual invoice': '1396',
      PRD: '840',
    },
  ])
  assert.equal(norm.rows[0].netSales, 302) // Uses Net (Col O), not Final Net (362)
  assert.equal(norm.rows[0].gemCost, 372) // Uses Gem Sold (Col Q)
  assert.equal(norm.rows[0].purchaseCost, 390) // Uses PRD (Col U)
  assert.equal(norm.rows[1].gemCost, 800) // Falls back to GEM Cost (200) * qty (4), not PRD (840)
  assert.equal(norm.rows[1].purchaseCost, 840)
})

test('calculateQCommerceDashboard merges GEM\'S GOLD and GEM EDIBLE OILS PVT LIMITED into single Instamart brand and exposes Portal CVR metrics', () => {
  const ads = [
    { platform: 'Swiggy Instamart', salesChannel: 'Swiggy Instamart', adType: 'INSTAMART_CAMPAIGNS', brand: "GEM'S GOLD", granularity: 'day', date: '2026-12-02', month: '2026-12', spend: 2747.5, attributedSales: 18000, impressions: 5499, clicks: 91, conversions: 55 },
    { platform: 'Swiggy Instamart', salesChannel: 'Swiggy Instamart', adType: 'INSTAMART_CAMPAIGNS', brand: 'GEM EDIBLE OILS PVT LIMITED', granularity: 'day', date: '2026-12-02', month: '2026-12', spend: 4532.13, attributedSales: 15000, impressions: 7491, clicks: 45, conversions: 40 },
    { platform: 'Blinkit', salesChannel: 'Blinkit Vendor', adType: 'PRODUCT_LISTING', brand: '', granularity: 'day', date: '2026-12-02', month: '2026-12', spend: 1000, attributedSales: 4000, impressions: 5000, clicks: 0, conversions: 20 },
  ]
  const sales = [
    { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: "GEM'S GOLD Groundnut Oil", city: 'Chennai', date: '2026-12-02', units: 20, grossValue: 6000, netSales: 5000, invoiceCost: 3000 },
  ]

  const allBrandDash = calculateQCommerceDashboard({ sales, ads, from: '2026-12-01', to: '2026-12-16', platform: 'Swiggy Instamart', adsBrand: 'All' })
  assert.equal(Math.round(allBrandDash.kpis.adsSpendTotal * 100) / 100, 7279.63)
  assert.equal(allBrandDash.adsByBrand.length, 1)
  assert.equal(allBrandDash.adsByBrand[0].brand, "GEM'S GOLD")
  assert.equal(allBrandDash.adsBreakdown.length, 1)

  const gemsDash = calculateQCommerceDashboard({ sales, ads, from: '2026-12-01', to: '2026-12-16', platform: 'Swiggy Instamart', adsBrand: "GEM'S GOLD" })
  assert.equal(Math.round(gemsDash.kpis.adsSpendTotal * 100) / 100, 7279.63)
  assert.equal(gemsDash.kpis.adsImpressionsTotal, 12990)
  assert.equal(gemsDash.kpis.adsConversionsTotal, 95)
  assert.ok(Math.abs(gemsDash.kpis.adsCvr - (95 / 12990) * 100) < 0.001)
  assert.equal(gemsDash.adsByBrand.length, 1)
  assert.equal(gemsDash.adsByBrand[0].brand, "GEM'S GOLD")

  // Cross-platform with adsBrand=GEM'S GOLD keeps merged Instamart + Blinkit/Amazon unbranded ads
  const multiDash = calculateQCommerceDashboard({ sales, ads, from: '2026-12-01', to: '2026-12-16', platform: 'All', adsBrand: "GEM'S GOLD" })
  assert.equal(Math.round(multiDash.kpis.adsSpendTotal * 100) / 100, 8279.63)
})

test('normalizeSalesSource parses updated live sheet schemas (Instamart Selling Cost/Profit Loss, Blinkit Commissions/Final NET, Amazon netUnits/NET/INV -SOLD/PRD-SOLD)', () => {
  const insta = normalizeSalesSource(
    { id: 'insta-sales', platform: 'Swiggy Instamart', dateFormat: 'year-first' },
    [{
      ORDERED_DATE: '2026-12-18',
      CITY: 'Bangalore',
      ITEM_CODE: '804415',
      PRODUCT_NAME: "GEM'S GOLD Cold Pressed Groundnut oil Bottle",
      VARIANT: '1 ltr',
      UNITS_SOLD: '2',
      BASE_MRP: '340',
      GMV: '680',
      'NLC COST': '241',
      'Selling Cost': '277',
      'Offer Cost': '229',
      'Production cost': '200',
      'Profit/ Loss': '29',
    }],
    {
      productCode: 'ITEM_CODE',
      productName: 'PRODUCT_NAME',
      variant: 'VARIANT',
      date: 'ORDERED_DATE',
      city: 'CITY',
      units: 'UNITS_SOLD',
      mrp: 'BASE_MRP',
      grossValue: 'GMV',
      invoiceUnitCost: 'NLC COST',
      sellingUnitCost: 'Selling Cost',
      netSales: 'Final Net',
      netUnitSales: 'Offer Cost',
      gemUnitCost: 'Production cost',
      purchaseUnitCost: 'Production cost',
      sheetUnitProfitLoss: 'Profit/ Loss',
    },
  )
  assert.equal(insta.rows[0].netSales, 458) // 229 * 2
  assert.equal(insta.rows[0].invoiceCost, 482) // 241 * 2
  assert.equal(insta.rows[0].purchaseCost, 400) // 200 * 2
  assert.equal(insta.rows[0].sellingTotal, 554) // 277 * 2
  assert.equal(insta.rows[0].offerValue, 96) // (277 - 229) * 2
  assert.equal(insta.rows[0].sheetGemPnl, 58) // 29 * 2

  const amazon = normalizeSalesSource(
    { id: 'amazon-sales', platform: 'Amazon Vendor', dateFormat: 'month-first' },
    [{
      asin: 'B0HRSNRJL1',
      itemName: "Gem's Gold Cold Pressed Groundnut oil Oval Pet Bottle 1L",
      orderDay: '18',
      orderMonth: '12',
      orderYear: '2026',
      city: 'NELLORE',
      grossUnits: '5',
      netUnits: '3',
      grossSales: '1030',
      netSales: '618',
      NET: '440',
      INV: '225',
      'INV -SOLD': '675',
      'Invoice sold': '-235',
      PRD: '204',
      'PRD Sold': '612',
      'PRD-SOLD': '-172',
      MRP: '299',
      CCOGS: '47',
    }],
    {
      productCode: 'asin',
      productName: 'itemName',
      dateDay: 'orderDay',
      dateMonth: 'orderMonth',
      dateYear: 'orderYear',
      city: 'city',
      units: 'netUnits',
      grossUnits: 'grossUnits',
      grossValue: 'grossSales',
      netSalesPreDeduction: 'netSales',
      netSales: 'NET',
      invoiceUnitCost: 'INV',
      invoiceCost: 'INV -SOLD',
      sheetInvoicePnl: 'Invoice sold',
      gemUnitCost: 'PRD',
      gemCost: 'PRD Sold',
      purchaseUnitCost: 'PRD',
      purchaseCost: 'PRD Sold',
      sheetGemPnl: 'PRD-SOLD',
      mrp: 'MRP',
      offerValue: 'CCOGS',
      ccogs: 'CCOGS',
    },
  )
  assert.equal(amazon.rows[0].units, 3)
  assert.equal(amazon.rows[0].returnedUnits, 2)
  assert.equal(amazon.rows[0].returnsValue, 412) // 1030 - 618
  assert.equal(amazon.rows[0].netSales, 440)
  assert.equal(amazon.rows[0].invoiceCost, 675)
  assert.equal(amazon.rows[0].purchaseCost, 612)
  assert.equal(amazon.rows[0].sheetInvoicePnl, -235)
  assert.equal(amazon.rows[0].sheetGemPnl, -172)

  const blinkit = normalizeSalesSource(
    { id: 'blinkit-sales', platform: 'Blinkit', dateFormat: 'month-first' },
    [{
      date: '12/1/2026',
      city_name: 'Hyderabad',
      item_id: '10271526',
      SKU: 'N.t.h Cold Pressed Groundnut Oil 1 ltr',
      qty_sold: '7',
      mrp: '3143',
      Commisions: '22.27%',
      'Net( After Commisions)': '2443',
      'Final NET( After offer spend)': '2199',
      'Purchase cost': '200',
      'Purchase Sold': '1400',
      'Invoice cost': '349',
      'Invoice sold': '2443',
    }],
    {
      productCode: 'item_id',
      productName: 'SKU',
      date: 'date',
      city: 'city_name',
      units: 'qty_sold',
      grossValue: 'mrp',
      commissionPct: 'Commisions',
      netAfterCommission: 'Net( After Commisions)',
      netSales: 'Final NET( After offer spend)',
      netSalesFallback: 'Net( After Commisions)',
      invoiceCost: 'Invoice sold',
      invoiceUnitCost: 'Invoice cost',
      purchaseCost: 'Purchase Sold',
      purchaseUnitCost: 'Purchase cost',
      gemCost: 'Purchase Sold',
      gemUnitCost: 'Purchase cost',
    },
  )
  assert.equal(blinkit.rows[0].netSales, 2199)
  assert.equal(blinkit.rows[0].invoiceCost, 2443)
  assert.equal(blinkit.rows[0].purchaseCost, 1400)
  assert.equal(blinkit.rows[0].commissionValue, 700) // 3143 - 2443
  assert.equal(blinkit.rows[0].offerValue, 244) // 2443 - 2199
})

test('handles mixed-blinkit dates with Month hints, updated Raw Sales - Insta costs, and DD/MM/YYYY inventory headers', () => {
  const blinkitMixed = normalizeSalesSource(
    { id: 'blinkit-sales', platform: 'Blinkit', dateFormat: 'mixed-blinkit' },
    [
      { date: '8/20/2026', Month: 'August', city_name: 'Bangalore', item_id: '101', SKU: 'GN 1L', qty_sold: '2', mrp: '900', 'Final NET( After offer spend)': '600', 'Blinkitt vendor Offer': '50' },
      { date: '22-12-2026', Month: 'December', city_name: 'Bangalore', item_id: '101', SKU: 'GN 1L', qty_sold: '3', mrp: '1350', 'Final NET( After offer spend)': '900', 'Blinkitt vendor Offer': '75' },
      { date: '12-10-2026', Month: 'December', city_name: 'Chennai', item_id: '102', SKU: 'SS 1L', qty_sold: '1', mrp: '450', 'Final NET( After offer spend)': '300', 'Blinkitt vendor Offer': '0' },
    ],
    {
      productCode: 'item_id',
      productName: 'SKU',
      date: 'date',
      dateMonthHint: 'Month',
      city: 'city_name',
      units: 'qty_sold',
      grossValue: 'mrp',
      netSales: 'Final NET( After offer spend)',
      offerValue: 'Blinkitt vendor Offer',
    },
  )
  assert.equal(blinkitMixed.rows.length, 3)
  assert.deepEqual(blinkitMixed.rows.map(r => r.date), ['2026-08-20', '2026-12-22', '2026-12-10'])
  assert.equal(blinkitMixed.rows[1].offerValue, 75)

  const instaUpdated = normalizeSalesSource(
    { id: 'insta-sales', platform: 'Swiggy Instamart', dateFormat: 'year-first' },
    [{
      ORDERED_DATE: '2026-12-23',
      CITY: 'Hyderabad',
      ITEM_CODE: '240961',
      PRODUCT_NAME: "Gem's Gold Oil 1L",
      UNITS_SOLD: '4',
      GMV: '1800',
      'NLC COST': '300',
      'Selling Cost': '380',
      'Offer Cost': '340',
      'Production cost': '220',
      'Profit/ Loss': '120',
    }],
    {
      productCode: 'ITEM_CODE',
      productName: 'PRODUCT_NAME',
      date: 'ORDERED_DATE',
      city: 'CITY',
      units: 'UNITS_SOLD',
      grossValue: 'GMV',
      invoiceUnitCost: 'NLC COST',
      sellingUnitCost: 'Selling Cost',
      netUnitSales: 'Offer Cost',
      gemUnitCost: 'Production cost',
      purchaseUnitCost: 'Production cost',
      sheetUnitProfitLoss: 'Profit/ Loss',
    },
  )
  assert.equal(instaUpdated.rows[0].date, '2026-12-23')
  assert.equal(instaUpdated.rows[0].invoiceCost, 1200)
  assert.equal(instaUpdated.rows[0].netSales, 1360)
  assert.equal(instaUpdated.rows[0].purchaseCost, 880)
  assert.equal(instaUpdated.rows[0].offerValue, 160) // 380*4 - 340*4
  assert.equal(instaUpdated.rows[0].sheetGemPnl, 480) // 120*4

  const invRes = normalizeInventorySource(
    { id: 'insta-inv', platform: 'Swiggy Instamart', dateFormat: 'day-first-auto' },
    [
      { Date: '23/12/2026', City: 'Bangalore', 'Facility Name': 'BLR POD 1', 'SKU Code': 'SKU1', 'SKU Description': 'Oil 1L', L2: 'Edible Oil', 'Warehouse QTY Available': '42', 'Days on Hand': '9', 'Open PO Quantity': '20', 'Potential GMV Loss': '500' },
    ],
    {
      date: 'Date',
      city: 'City',
      cluster: 'Facility Name',
      productCode: 'SKU Code',
      productName: 'SKU Description',
      category: 'L2',
      stockQty: 'Warehouse QTY Available',
      daysOnHand: 'Days on Hand',
      openPoQty: 'Open PO Quantity',
      potentialGmvLoss: 'Potential GMV Loss',
    },
  )
  assert.equal(invRes.latestDate, '2026-12-23')
  assert.equal(invRes.rows[0].stockQty, 42)
  assert.equal(invRes.rows[0].openPoQty, 20)
})

test('provides 14-day trailingDailyTrend on single-day Yesterday filters while keeping dailyTrend scoped', () => {
  const dash = calculateQCommerceDashboard({
    from: '2026-12-23',
    to: '2026-12-23',
    sales: [
      { platform: 'Blinkit', sku: 'Blinkit:1', itemCode: '1', productName: 'Oil 1L', city: 'Bangalore', date: '2026-12-12', units: 4, grossValue: 1600, netSales: 1200 },
      { platform: 'Amazon Vendor', sku: 'Amazon Vendor:B1', itemCode: 'B1', productName: 'Oil 1L', city: 'Bangalore', date: '2026-12-22', units: 10, grossValue: 4000, netSales: 3200 },
      { platform: 'Swiggy Instamart', sku: 'Swiggy Instamart:2', itemCode: '2', productName: 'Oil 1L', city: 'Chennai', date: '2026-12-23', units: 8, grossValue: 3200, netSales: 2500 },
    ],
  })
  assert.equal(dash.dailyTrend.length, 1)
  assert.equal(dash.isTrailingTrend, true)
  assert.equal(dash.trendSeries.length, 3)
  assert.deepEqual(dash.trendSeries.map(d => d.date), ['2026-12-12', '2026-12-22', '2026-12-23'])
  assert.ok(dash.trendWeekendLiftPct != null)
})
