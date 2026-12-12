import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildLogisticsAnalytics,
  parseLogisticsCostRows,
  parseLogisticsDate,
  summarizeLogisticsSlice,
} from '../src/lib/logisticsService.js'

test('parseLogisticsDate parses D/M/YYYY slashes vs MM-DD-YYYY hyphens accurately', () => {
  assert.equal(parseLogisticsDate('2/9/2026'), '2026-09-02')
  assert.equal(parseLogisticsDate('9/9/2026'), '2026-09-09')
  assert.equal(parseLogisticsDate('11-30-2026'), '2026-11-30')
  assert.equal(parseLogisticsDate('2/10/2026'), '2026-10-02')
})

test('deduplicates repeated PO/Invoice freight across SKU lines, integrates Master PO + Sales + Ads, and suggests optimal transporter', () => {
  const lines = parseLogisticsCostRows([
    // PO1 (2 SKU lines sharing same invoice INV-101 & logistics amount ₹4,000, weight 200 KG total -> ₹20/KG via CXL)
    { Location: 'MUMBAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO1', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '100', Weight: '91', BOX: '10', INVOICE: 'INV-101', 'INVOICE VALUE': '25,000', 'INVOICE DATE': '2/9/2026', COURIER: 'CXL Logistics', 'logistics amount': '4,000' },
    { Location: 'MUMBAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO1', 'Product name': 'GEM Pouch 1.0 ltr', QTY: '120', Weight: '109', BOX: '12', INVOICE: 'INV-101', 'INVOICE VALUE': '25,000', 'INVOICE DATE': '2/9/2026', COURIER: 'CXL Logistics', 'logistics amount': '4000' },
    // PO2 (same Mumbai lane via Rivigo at ₹2,000 for 200 KG -> ₹10/KG + faster delivery -> optimal)
    { Location: 'MUMBAI', marketplace: 'Swiggy', 'HUB NAME': 'Hub A', PO: 'PO2', 'Product name': 'GEM Bottle 1.0 ltr', QTY: '220', Weight: '200', BOX: '22', INVOICE: 'INV-102', 'INVOICE VALUE': '30,000', 'INVOICE DATE': '5/9/2026', COURIER: 'Rivigo Courier', 'logistics amount': '2,000' },
  ], { Swiggy: 'Swiggy Instamart' })

  const masterPoRows = [
    { 'PO Number': 'PO1', Platform: 'Swiggy', City: 'Mumbai', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-01-2026', 'Invoice Date (MM-DD-YYYY)': '09-02-2026', 'Appointment Date(MM-DD-YYYY)': '09-06-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-08-2026', 'PO Qty': '220', Tonnage: '200', 'Box Count': '22' },
    { 'PO Number': 'PO2', Platform: 'Swiggy', City: 'Mumbai', Status: 'Delivered', 'PO Released Date(MM-DD-YYYY)': '09-04-2026', 'Invoice Date (MM-DD-YYYY)': '09-05-2026', 'Appointment Date(MM-DD-YYYY)': '09-08-2026', 'Actual Delivery Date(MM-DD-YYYY)': '09-07-2026', 'PO Qty': '220', Tonnage: '200', 'Box Count': '22' },
    { 'PO Number': 'PO-OPEN-1', Platform: 'Swiggy', City: 'Mumbai', Status: 'Pending for Dispatch', 'PO Released Date(MM-DD-YYYY)': '09-10-2026', 'Appointment Date(MM-DD-YYYY)': '09-15-2026', 'PO Qty': '200', Tonnage: '200', 'Box Count': '20', 'PO Value with Tax': '40000' },
  ]

  const salesRows = [
    { platform: 'Swiggy Instamart', productName: 'GEM Bottle 1.0 ltr', units: 200, grossValue: 60000, netSales: 50000, invoiceCost: 35000 },
  ]
  const adsRows = [
    { platform: 'Swiggy Instamart', spend: 3000 },
  ]

  const analytics = buildLogisticsAnalytics({
    logisticsLines: lines,
    masterPoRows,
    salesRows,
    adsRows,
    aliases: { Swiggy: 'Swiggy Instamart' },
  })

  assert.equal(analytics.shipments.length, 2)
  const po1 = analytics.shipments.find(s => s.poNumber === 'PO1')
  assert.equal(po1.logisticsAmount, 4000) // not 8000!
  assert.equal(po1.invoiceValue, 25000)
  assert.equal(po1.transitDays, 6) // 2026-09-02 to 2026-09-08
  assert.equal(po1.slaMet, false)
  assert.equal(po1.recommendedCarrier, 'Rivigo Courier')
  assert.equal(Math.round(po1.potentialSavingsRs), 2000)

  const po2 = analytics.shipments.find(s => s.poNumber === 'PO2')
  assert.equal(po2.transitDays, 2) // 2026-09-05 to 2026-09-07
  assert.equal(po2.slaMet, true)
  assert.equal(po2.isOptimalCarrier, true)

  assert.equal(analytics.openPoRecommendations.length, 1)
  assert.equal(analytics.openPoRecommendations[0].poNumber, 'PO-OPEN-1')
  assert.equal(analytics.openPoRecommendations[0].recommendedCarrier, 'Rivigo Courier')

  const kpis = summarizeLogisticsSlice({
    shipments: analytics.shipments,
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    benchmarks: analytics.benchmarks,
  })
  assert.equal(kpis.totalCost, 6000)
  assert.equal(kpis.totalTonnage, 400)
  assert.equal(kpis.platforms[0].netAfterAllCosts, 50000 - 35000 - 3000 - 6000)
  assert.equal(kpis.platforms[0].recommendedCarrier, 'Rivigo Courier')
})
