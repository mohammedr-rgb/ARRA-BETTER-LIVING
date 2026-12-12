import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildLogisticsAnalytics,
  classifyDispatchBucket,
  classifyOperatingZone,
  computeMonthlyTrendsAndForecast,
  parseLogisticsCostRows,
  parseLogisticsDate,
  summarizeLogisticsSlice,
} from '../src/lib/logisticsService.js'

test('classifyOperatingZone enforces Coimbatore Own Vehicle, TN/KA/HYD CXL+LCC+Rivigo, Pan-India Rivigo, and Near Expiry Pon Pure', () => {
  assert.equal(classifyOperatingZone({ location: 'COIMBATORE', expiryIso: '2026-10-20', refDateIso: '2026-10-05' }).fixedCarrier, 'Own Vehicle')
  assert.equal(classifyOperatingZone({ location: 'COIMBATORE', expiryIso: '2026-10-07', refDateIso: '2026-10-05' }).fixedCarrier, 'Pon Pure Logistics')
  assert.deepEqual(classifyOperatingZone({ location: 'CHENNAI', expiryIso: '2026-10-25', refDateIso: '2026-10-05' }).eligibleCarriers, ['CXL Logistics', 'LCC', 'Rivigo Courier'])
  assert.deepEqual(classifyOperatingZone({ location: 'BANGALORE', expiryIso: '2026-10-25', refDateIso: '2026-10-05' }).eligibleCarriers, ['CXL Logistics', 'LCC', 'Rivigo Courier'])
  assert.deepEqual(classifyOperatingZone({ location: 'HYDERABAD', expiryIso: '2026-10-25', refDateIso: '2026-10-05' }).eligibleCarriers, ['CXL Logistics', 'LCC', 'Rivigo Courier'])
  assert.equal(classifyOperatingZone({ location: 'KOCHI', expiryIso: '2026-10-25', refDateIso: '2026-10-05' }).fixedCarrier, 'Rivigo Courier')
  assert.equal(classifyOperatingZone({ location: 'MUMBAI', expiryIso: '2026-10-25', refDateIso: '2026-10-05' }).fixedCarrier, 'Rivigo Courier')
})

test('parseLogisticsDate parses D/M/YYYY slashes vs MM-DD-YYYY hyphens accurately', () => {
  assert.equal(parseLogisticsDate('2/9/2026'), '2026-09-02')
  assert.equal(parseLogisticsDate('9/9/2026'), '2026-09-09')
  assert.equal(parseLogisticsDate('11-30-2026'), '2026-11-30')
  assert.equal(parseLogisticsDate('2/10/2026'), '2026-10-02')
})

test('deduplicates repeated PO/Invoice freight across SKU lines, integrates Master PO + Sales + Ads, and suggests optimal transporter', () => {
  const lines = parseLogisticsCostRows([
    // PO1 (Chennai TN lane: CXL Logistics vs LCC -> LCC is lower cost & faster in Chennai)
    { Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO1', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '100', Weight: '91', BOX: '10', INVOICE: 'INV-101', 'INVOICE VALUE': '25,000', 'INVOICE DATE': '2/9/2026', COURIER: 'CXL Logistics', 'logistics amount': '4,000' },
    { Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO1', 'Product name': 'GEM Pouch 1.0 ltr', QTY: '120', Weight: '109', BOX: '12', INVOICE: 'INV-101', 'INVOICE VALUE': '25,000', 'INVOICE DATE': '2/9/2026', COURIER: 'CXL Logistics', 'logistics amount': '4000' },
    // PO2 (Chennai TN lane via LCC at ₹2,000 for 200 KG -> ₹10/KG + 2d transit)
    { Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO2', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '220', Weight: '200', BOX: '22', INVOICE: 'INV-102', 'INVOICE VALUE': '30,000', 'INVOICE DATE': '5/9/2026', COURIER: 'LCC', 'logistics amount': '2,000' },
    // PO3 (Mumbai Pan-India -> must suggest Rivigo Courier even if benchmarked against TN LCC)
    { Location: 'MUMBAI', marketplace: 'Swiggy', 'HUB NAME': 'Mum Hub', PO: 'PO3', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '200', Weight: '200', BOX: '20', INVOICE: 'INV-103', 'INVOICE VALUE': '30,000', 'INVOICE DATE': '6/9/2026', COURIER: 'Rivigo Courier', 'logistics amount': '5,000' },
    // PO4 (Coimbatore standard -> must suggest Own Vehicle, saving LCC fee)
    { Location: 'COIMBATORE', marketplace: 'Blinkit', 'HUB NAME': 'CBE Hub', PO: 'PO4', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '100', Weight: '100', BOX: '10', INVOICE: 'INV-104', 'INVOICE VALUE': '18,000', 'INVOICE DATE': '7/9/2026', COURIER: 'LCC', 'logistics amount': '2,400' },
    // PO5 (Coimbatore Near Expiry -> must suggest Pon Pure Logistics)
    { Location: 'COIMBATORE', marketplace: 'Swiggy', 'HUB NAME': 'CBE Hub', PO: 'PO5', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '100', Weight: '100', BOX: '10', INVOICE: 'INV-105', 'INVOICE VALUE': '18,000', 'INVOICE DATE': '8/9/2026', COURIER: 'Pon Pure Logistics', 'logistics amount': '3,000' },
  ], { Swiggy: 'Swiggy Instamart', Blinkit: 'Blinkit' })

  const masterPoRows = [
    { 'PO Number': 'PO1', Platform: 'Swiggy', City: 'Chennai', State: 'Tamil Nadu', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-01-2026', 'Invoice Date (MM-DD-YYYY)': '09-02-2026', 'Appointment Date(MM-DD-YYYY)': '09-06-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-08-2026', 'Expiry Date(MM-DD-YYYY)': '09-25-2026', 'PO Qty': '220', Tonnage: '200', 'Box Count': '22' },
    { 'PO Number': 'PO2', Platform: 'Swiggy', City: 'Chennai', State: 'Tamil Nadu', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-04-2026', 'Invoice Date (MM-DD-YYYY)': '09-05-2026', 'Appointment Date(MM-DD-YYYY)': '09-08-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-07-2026', 'Expiry Date(MM-DD-YYYY)': '09-25-2026', 'PO Qty': '220', Tonnage: '200', 'Box Count': '22' },
    { 'PO Number': 'PO3', Platform: 'Swiggy', City: 'Mumbai', State: 'Maharashtra', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-05-2026', 'Invoice Date (MM-DD-YYYY)': '09-06-2026', 'Appointment Date(MM-DD-YYYY)': '09-12-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-10-2026', 'Expiry Date(MM-DD-YYYY)': '09-30-2026', 'PO Qty': '200', Tonnage: '200', 'Box Count': '20' },
    { 'PO Number': 'PO4', Platform: 'Blinkit', City: 'Coimbatore', State: 'Tamil Nadu', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-06-2026', 'Invoice Date (MM-DD-YYYY)': '09-07-2026', 'Appointment Date(MM-DD-YYYY)': '09-10-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-09-2026', 'Expiry Date(MM-DD-YYYY)': '09-28-2026', 'PO Qty': '100', Tonnage: '100', 'Box Count': '10' },
    { 'PO Number': 'PO5', Platform: 'Swiggy', City: 'Coimbatore', State: 'Tamil Nadu', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-07-2026', 'Invoice Date (MM-DD-YYYY)': '09-08-2026', 'Appointment Date(MM-DD-YYYY)': '09-09-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-09-2026', 'Expiry Date(MM-DD-YYYY)': '09-09-2026', 'PO Qty': '100', Tonnage: '100', 'Box Count': '10' },
    { 'PO Number': 'PO-OPEN-1', Platform: 'Swiggy', City: 'Kochi', State: 'Kerala', Status: 'Pending for Dispatch', 'PO Released Date(MM-DD-YYYY)': '09-10-2026', 'Appointment Date(MM-DD-YYYY)': '09-15-2026', 'Expiry Date(MM-DD-YYYY)': '10-15-2026', 'PO Qty': '200', Tonnage: '200', 'Box Count': '20', 'PO Value with Tax': '40000' },
  ]

  const salesRows = [
    { platform: 'Swiggy Instamart', productName: 'GEM Bottle 1.0 ltr', units: 200, grossValue: 60000, netSales: 50000, invoiceCost: 30000 },
  ]
  const adsRows = [
    { platform: 'Swiggy Instamart', spend: 3000 },
  ]

  const analytics = buildLogisticsAnalytics({
    logisticsLines: lines,
    masterPoRows,
    salesRows,
    adsRows,
    aliases: { Swiggy: 'Swiggy Instamart', Blinkit: 'Blinkit' },
    todayIso: '2026-09-12',
  })

  assert.equal(analytics.shipments.length, 5)
  const po1 = analytics.shipments.find(s => s.poNumber === 'PO1')
  assert.equal(po1.logisticsAmount, 4000) // not 8000!
  assert.equal(po1.invoiceValue, 25000)
  assert.equal(po1.transitDays, 6) // 2026-09-02 to 2026-09-08
  assert.equal(po1.slaMet, false)
  assert.equal(po1.recommendedCarrier, 'LCC')
  assert.equal(Math.round(po1.potentialSavingsRs), 2000)

  const po2 = analytics.shipments.find(s => s.poNumber === 'PO2')
  assert.equal(po2.transitDays, 2) // 2026-09-05 to 2026-09-07
  assert.equal(po2.slaMet, true)
  assert.equal(po2.isOptimalCarrier, true)

  const po3 = analytics.shipments.find(s => s.poNumber === 'PO3')
  assert.equal(po3.operatingZone, 'Pan-India')
  assert.equal(po3.recommendedCarrier, 'Rivigo Courier')

  const po4 = analytics.shipments.find(s => s.poNumber === 'PO4')
  assert.equal(po4.operatingZone, 'Coimbatore (Own Fleet)')
  assert.equal(po4.recommendedCarrier, 'Own Vehicle')
  assert.equal(po4.potentialSavingsRs, 2400)

  const po5 = analytics.shipments.find(s => s.poNumber === 'PO5')
  assert.equal(po5.operatingZone, 'Near Expiry Urgent')
  assert.equal(po5.recommendedCarrier, 'Pon Pure Logistics')
  assert.equal(po5.isOptimalCarrier, true)

  assert.equal(analytics.openPoRecommendations.length, 1)
  assert.equal(analytics.pendingDispatchPos.length, 1)
  assert.equal(analytics.openPoRecommendations[0].poNumber, 'PO-OPEN-1')
  assert.equal(analytics.openPoRecommendations[0].recommendedCarrier, 'Rivigo Courier')
  assert.equal(classifyDispatchBucket('Pending for Dispatch'), 'pending_dispatch')
  assert.equal(classifyDispatchBucket('Delivered'), 'delivered')
  assert.equal(po4.rcaCategory, 'Coimbatore External Freight (Use Own Vehicle)')

  const kpis = summarizeLogisticsSlice({
    shipments: analytics.shipments.filter(s => s.platform === 'Swiggy Instamart'),
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    benchmarks: analytics.benchmarks,
  })
  assert.equal(kpis.totalCost, 14000)
  assert.equal(kpis.platforms[0].netAfterAllCosts, 50000 - 30000 - 3000 - 14000)
  assert.equal(kpis.platforms[0].recommendedCarrier, 'LCC')
})

test('computes full-tab month slicing, MoM trends by platform & carrier, and upcoming cost prediction', () => {
  const lines = []
  // 10 POs in 2026-10 totaling ₹20,000 (Swiggy 12k via LCC, Blinkit 8k via Rivigo)
  for (let i = 1; i <= 6; i++) {
    lines.push({ Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'H', PO: `OCT-S-${i}`, 'Product name': 'GEM', QTY: '100', Weight: '100', BOX: '10', INVOICE: `IO-S-${i}`, 'INVOICE VALUE': '10000', 'INVOICE DATE': '10-10-2026', COURIER: 'LCC', 'logistics amount': '2000' })
  }
  for (let i = 1; i <= 4; i++) {
    lines.push({ Location: 'MUMBAI', marketplace: 'Blinkit', 'HUB NAME': 'M', PO: `OCT-B-${i}`, 'Product name': 'GEM', QTY: '100', Weight: '100', BOX: '10', INVOICE: `IO-B-${i}`, 'INVOICE VALUE': '10000', 'INVOICE DATE': '10-12-2026', COURIER: 'Rivigo Courier', 'logistics amount': '2000' })
  }
  // 12 POs in 2026-11 totaling ₹28,000 (+40% total: Swiggy 16k +33.3%, Blinkit 12k +50%)
  for (let i = 1; i <= 8; i++) {
    lines.push({ Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'H', PO: `NOV-S-${i}`, 'Product name': 'GEM', QTY: '100', Weight: '100', BOX: '10', INVOICE: `IN-S-${i}`, 'INVOICE VALUE': '10000', 'INVOICE DATE': '11-10-2026', COURIER: 'LCC', 'logistics amount': '2000' })
  }
  for (let i = 1; i <= 4; i++) {
    lines.push({ Location: 'MUMBAI', marketplace: 'Blinkit', 'HUB NAME': 'M', PO: `NOV-B-${i}`, 'Product name': 'GEM', QTY: '150', Weight: '150', BOX: '15', INVOICE: `IN-B-${i}`, 'INVOICE VALUE': '15000', 'INVOICE DATE': '11-14-2026', COURIER: 'Rivigo Courier', 'logistics amount': '3000' })
  }
  // 1 partial MTD PO in 2026-12 (< 25% of Nov 12 POs -> detected as MTD partial so Nov remains baseline)
  lines.push({ Location: 'CHENNAI', marketplace: 'Swiggy', 'HUB NAME': 'H', PO: 'DEC-S-1', 'Product name': 'GEM', QTY: '50', Weight: '50', BOX: '5', INVOICE: 'ID-S-1', 'INVOICE VALUE': '5000', 'INVOICE DATE': '12-03-2026', COURIER: 'LCC', 'logistics amount': '1000' })

  const parsedLines = parseLogisticsCostRows(lines, { Swiggy: 'Swiggy Instamart', Blinkit: 'Blinkit' })
  const salesRows = [
    { platform: 'Swiggy Instamart', month: '2026-10', netSales: 100000, invoiceCost: 60000 },
    { platform: 'Swiggy Instamart', month: '2026-11', netSales: 140000, invoiceCost: 84000 },
    { platform: 'Blinkit', month: '2026-10', netSales: 80000, invoiceCost: 50000 },
  ]
  const adsRows = [
    { platform: 'Swiggy Instamart', month: '2026-10', spend: 5000 },
    { platform: 'Swiggy Instamart', month: '2026-11', spend: 7000 },
  ]

  const analytics = buildLogisticsAnalytics({
    logisticsLines: parsedLines,
    masterPoRows: [],
    salesRows,
    adsRows,
    aliases: { Swiggy: 'Swiggy Instamart', Blinkit: 'Blinkit' },
  })

  // Month-sliced summary only pulls Nov sales (140k) & ads (7k), not Oct (100k + 5k)
  const novSummary = summarizeLogisticsSlice({
    shipments: analytics.shipments.filter(s => s.month === '2026-11'),
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    salesByMonthPlat: analytics.salesByMonthPlat,
    adsByMonthPlat: analytics.adsByMonthPlat,
    selectedMonth: '2026-11',
    benchmarks: analytics.benchmarks,
  })
  const novSwiggy = novSummary.platforms.find(p => p.platform === 'Swiggy Instamart')
  assert.equal(novSwiggy.netRevenue, 140000)
  assert.equal(novSwiggy.adsSpend, 7000)
  assert.equal(novSwiggy.cost, 16000)

  const { forecast, platformTrends, carrierTrends } = analytics.trendsAndForecast
  assert.equal(forecast.isCurrentMonthPartialMtd, true)
  assert.equal(forecast.baselineMonth, '2026-11')
  assert.equal(forecast.priorMonth, '2026-10')
  assert.equal(forecast.lastFullMonthCost, 28000)
  assert.equal(forecast.priorFullMonthCost, 20000)
  assert.equal(forecast.mtdActualCost, 1000)
  // Swiggy: 12k -> 16k (+33.3% -> damped +16.67% = 18,667); Blinkit: 8k -> 12k (+50% -> clamped +25% = 15,000)
  const swiggyTrend = platformTrends.find(p => p.platform === 'Swiggy Instamart')
  const blinkitTrend = platformTrends.find(p => p.platform === 'Blinkit')
  assert.equal(swiggyTrend.predictedUpcomingCost, 18667)
  assert.equal(blinkitTrend.predictedUpcomingCost, 15000)
  assert.equal(forecast.predictedUpcomingCost, 18667 + 15000)
  assert.ok(carrierTrends.some(c => c.carrier === 'LCC' && c.predictedUpcomingCost === 18667))
  assert.equal(typeof computeMonthlyTrendsAndForecast, 'function')
})

test('derives logistics analytics directly from Master PO_Data using unique Transport Charge and Own Vehicle / Pending split', () => {
  const masterPoRows = [
    // Multi-SKU PO where Transport Charge 2,319.98 is repeated across lines & missing Invoice No on one line
    { 'PO Number': '584P1K7L', Platform: 'Amazon Vendor', City: 'BANGALORE', State: 'Karnataka', Status: 'Delivered', Transporter: 'CXL Logistics', 'Transport Charge': '2,319.98', 'Invoice No': 'INV-144', 'Invoice Value': '30,000', 'Invoice Date (MM-DD-YYYY)': '11-10-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-12-2026', 'PO Qty': '50', 'Dispatched QTY': '50', Tonnage: "100 KG'S", 'Box Count': '5' },
    { 'PO Number': '584P1K7L', Platform: 'Amazon Vendor', City: 'BANGALORE', State: 'Karnataka', Status: 'Delivered', Transporter: 'CXL Logistics', 'Transport Charge': '2,319.98', 'Invoice No': '', 'Invoice Value': '30,000', 'Invoice Date (MM-DD-YYYY)': '11-10-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-12-2026', 'PO Qty': '50', 'Dispatched QTY': '50', Tonnage: "100 KG'S", 'Box Count': '5' },
    // Own Vehicle Coimbatore dispatch at ₹0 external charge -> must appear in shipments at ₹0 and NOT dilute billed ₹/KG rate
    { 'PO Number': 'JCE-OWN-1', Platform: 'Swiggy', City: 'COIMBATORE', State: 'Tamil Nadu', Status: 'Delivered', Transporter: 'Own Vehicle', 'Transport Charge': '0.00', 'Invoice No': 'INV-170', 'Invoice Date (MM-DD-YYYY)': '11-11-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-12-2026', 'PO Qty': '200', 'Dispatched QTY': '200', Tonnage: "200 KG'S", 'Box Count': '20' },
    // Pending for Dispatch PO -> goes strictly to pendingDispatchPos
    { 'PO Number': 'PEND-1', Platform: 'Blinkit', City: 'COIMBATORE', State: 'Tamil Nadu', Status: 'Pending for Dispatch', 'PO Released Date(MM-DD-YYYY)': '12-10-2026', 'Expiry Date(MM-DD-YYYY)': '12-25-2026', 'PO Qty': '100', Tonnage: "100 KG'S", 'Box Count': '10' },
    // Un-dispatched Cancelled PO (no transporter, no charge) -> excluded from dispatched RCA
    { 'PO Number': 'CANC-0', Platform: 'Swiggy', City: 'MUMBAI', State: 'Maharashtra', Status: 'Cancelled', 'PO Released Date(MM-DD-YYYY)': '11-05-2026', 'PO Qty': '40', Tonnage: "40 KG'S", 'Box Count': '4' },
  ]

  const analytics = buildLogisticsAnalytics({
    masterPoRows,
    aliases: { Swiggy: 'Swiggy Instamart' },
    todayIso: '2026-12-12',
  })

  assert.equal(analytics.shipments.length, 2)
  const cxlPo = analytics.shipments.find(s => s.poNumber === '584P1K7L')
  assert.equal(Math.round(cxlPo.logisticsAmount * 100) / 100, 2319.98)
  assert.equal(cxlPo.weightKg, 200)
  assert.equal(cxlPo.invoiceValue, 30000)

  const ownPo = analytics.shipments.find(s => s.poNumber === 'JCE-OWN-1')
  assert.equal(ownPo.courier, 'Own Vehicle')
  assert.equal(ownPo.logisticsAmount, 0)
  assert.equal(ownPo.isOptimalCarrier, true)

  assert.equal(analytics.pendingDispatchPos.length, 1)
  assert.equal(analytics.pendingDispatchPos[0].poNumber, 'PEND-1')
  assert.equal(analytics.pendingDispatchPos[0].recommendedCarrier, 'Own Vehicle')

  const kpis = summarizeLogisticsSlice({
    shipments: analytics.shipments,
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    benchmarks: analytics.benchmarks,
  })
  assert.equal(Math.round(kpis.totalCost * 100) / 100, 2319.98)
  // Billed tonnage is only the 200 KG on 584P1K7L (not diluted by Own Vehicle's 200 KG at ₹0)
  assert.equal(Math.round(kpis.avgRate * 100) / 100, 11.60)
})

test('enforces carrier minimum dispatch billing floor for small <100 KG POs using recent invoices', () => {
  const masterPoRows = [
    // Bulk Bangalore CXL PO (1000 KG @ ₹7,500 = ₹7.5/KG)
    { 'PO Number': 'BLR-BULK', Platform: 'Swiggy', City: 'Bangalore', State: 'Karnataka', Status: 'Delivered', Transporter: 'CXL Logistics', 'Transport Charge': '7500', 'Invoice Date (MM-DD-YYYY)': '11-05-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-08-2026', 'PO Qty': '1000', 'Dispatched QTY': '1000', Tonnage: '1000' },
    // Small Bangalore CXL PO (10 KG billed at ₹1,916 docket minimum)
    { 'PO Number': 'BLR-SM', Platform: 'Swiggy', City: 'Bangalore', State: 'Karnataka', Status: 'Delivered', Transporter: 'CXL Logistics', 'Transport Charge': '1916', 'Invoice Date (MM-DD-YYYY)': '11-12-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-15-2026', 'PO Qty': '10', 'Dispatched QTY': '10', Tonnage: '10' },
    // Historical Pon Pure <100 KG urgent PO billed at ₹1,500 minimum
    { 'PO Number': 'PON-SM', Platform: 'Swiggy', City: 'Coimbatore', State: 'Tamil Nadu', Status: 'Delivered', Transporter: 'Pon Pure Logistics', 'Transport Charge': '1500', 'Invoice Date (MM-DD-YYYY)': '11-10-2026', 'Actual Delivery Date(MM-DD-YYYY)': '11-11-2026', 'Expiry Date(MM-DD-YYYY)': '11-11-2026', 'PO Qty': '90', 'Dispatched QTY': '90', Tonnage: '90' },
    // Pending 82 KG Bangalore PO -> must apply ₹1,916 minimum floor instead of linear 82 * ₹9.3 = ₹764
    { 'PO Number': 'PEND-BLR-82', Platform: 'Swiggy', City: 'Bangalore', State: 'Karnataka', Status: 'Pending for Dispatch', 'PO Released Date(MM-DD-YYYY)': '12-08-2026', 'Expiry Date(MM-DD-YYYY)': '12-28-2026', 'PO Qty': '82', Tonnage: '82', 'Box Count': '9' },
    // Pending 16 KG CBE Near Expiry PO -> must apply ₹1,500 Pon Pure minimum floor instead of ₹266
    { 'PO Number': 'PEND-PON-16', Platform: 'Swiggy', City: 'Coimbatore', State: 'Tamil Nadu', Status: 'Pending for Dispatch', 'PO Released Date(MM-DD-YYYY)': '12-08-2026', 'Appointment Date(MM-DD-YYYY)': '12-10-2026', 'Expiry Date(MM-DD-YYYY)': '12-14-2026', 'PO Qty': '16', Tonnage: '16', 'Box Count': '2' },
  ]

  const analytics = buildLogisticsAnalytics({ masterPoRows, todayIso: '2026-12-12' })
  const blrPending = analytics.pendingDispatchPos.find(p => p.poNumber === 'PEND-BLR-82')
  assert.equal(blrPending.recommendedCarrier, 'CXL Logistics')
  assert.equal(blrPending.minFloorApplied, true)
  assert.ok(blrPending.estFreightCost >= 1916)

  const ponPending = analytics.pendingDispatchPos.find(p => p.poNumber === 'PEND-PON-16')
  assert.equal(ponPending.recommendedCarrier, 'Pon Pure Logistics')
  assert.equal(ponPending.minFloorApplied, true)
  assert.equal(ponPending.estFreightCost, 1500)
})
