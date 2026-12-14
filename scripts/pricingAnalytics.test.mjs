import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPricingAnalytics, parsePricingDetailsRows } from '../src/lib/pricingAnalytics.js'

test('parsePricingDetailsRows handles 2-row merged header, messy quotes/spaces, and 24 competitor columns', () => {
  const grid = [
    ['S.NO', 'ASIN/ Product code', '', '', 'Production Cost with Tax', 'Invoice Cost with Tax', 'MRP', 'Selling Price', 'Competitor', '', ''],
    ['', '', 'PRODUCT', 'PLATFORM', '', '', '', '', 'Mr.Gold', 'Jivo', 'TATA'],
    ['29', 'B0F4DVJ35R', "Gem's Gold Groundnut Oil Reusable Spray 200.0 ml", 'Amazon Vendor', "62]'", '150', '249', '210', '-', '-', '258'],
    ['36', '103043 07', "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", 'Blinkit', '339', '321', '449', '359', '-', '--', '299'],
  ]

  const parsed = parsePricingDetailsRows(grid)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].productionCost, 62)
  assert.equal(parsed[0].salesPlatform, 'Amazon Vendor')
  assert.equal(parsed[0].compLowestBrand, 'TATA')
  assert.equal(parsed[0].compLowestPrice, 258)

  assert.equal(parsed[1].skuCode, '10304307')
  assert.equal(parsed[1].invoiceCost, 321)
  assert.equal(parsed[1].competitors.length, 1)
})

test('buildPricingAnalytics combines 3M Sales, Ads, Inventory DOI, Master PO Logistics, and generates Price/MRP/Offer actions', () => {
  const pricingRows = [
    // Negative invoice spread case: Prod 339 + Log + Ads > Inv 321 -> must flag Margin Loss, raise Inv & Selling Price, STOP extra offers
    {
      sno: '36', skuCode: '10304307', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr",
      rawPlatform: 'Blinkit', salesPlatform: 'Blinkit', regionScope: 'all', displayPlatform: 'Blinkit',
      signature: 'gem_sesame_1000ml', volumeMl: 1000,
      productionCost: 339, invoiceCost: 321, mrp: 449, sellingPrice: 359,
      competitors: [{ brand: 'TATA', price: 299 }, { brand: 'SAFFOLA', price: 533 }],
      compCount: 2, compLowestBrand: 'TATA', compLowestPrice: 299, compMedianPrice: 416, compAvgPrice: 416,
    },
    // Swiggy TN Groundnut 1L Pouch with low 0% MRP gap or overstocked DOI -> validates regional TN sales/logistics/inventory & offer boost
    {
      sno: '1', skuCode: '385204', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      rawPlatform: 'Swiggy Tamil Nadu', salesPlatform: 'Swiggy Instamart', regionScope: 'tn', displayPlatform: 'Swiggy Tamil Nadu',
      signature: 'gem_groundnut_pouch_1000ml', volumeMl: 1000,
      productionCost: 187, invoiceCost: 245, mrp: 260, sellingPrice: 255,
      competitors: [{ brand: 'Mr.Gold', price: 206 }, { brand: 'Fortune', price: 195 }],
      compCount: 2, compLowestBrand: 'Fortune', compLowestPrice: 195, compMedianPrice: 200.5, compAvgPrice: 200.5,
    },
  ]

  const salesRows = [
    // Sesame on Blinkit steady 30u/mo
    { platform: 'Blinkit', city: 'Bangalore', date: '2026-10-15', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', units: 30, grossValue: 11000, netSales: 9600, offerValue: 600 },
    { platform: 'Blinkit', city: 'Bangalore', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', units: 30, grossValue: 11000, netSales: 9600, offerValue: 600 },
    // Groundnut Pouch 1L in Chennai TN slowing with huge stock hold (1000u vs ~6.7u/day = ~150d DOI)
    { platform: 'Swiggy Instamart', city: 'Chennai', state: 'Tamil Nadu', date: '2026-10-15', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', units: 200, grossValue: 45000, netSales: 40000, offerValue: 2000 },
    { platform: 'Swiggy Instamart', city: 'Chennai', state: 'Tamil Nadu', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', units: 100, grossValue: 22500, netSales: 20000, offerValue: 1000 },
  ]

  const adsRows = [
    { platform: 'Blinkit', salesChannel: 'Blinkit Vendor', month: '2026-11', spend: 1000 },
    { platform: 'Swiggy Instamart', salesChannel: 'Swiggy Instamart', month: '2026-11', spend: 1500 },
  ]

  const inventoryRows = [
    { platform: 'Swiggy Instamart', city: 'Chennai', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', stockQty: 600, openPoQty: 50 },
    { platform: 'Blinkit', city: 'Bangalore', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', stockQty: 25 },
  ]

  const masterPoRows = [
    { 'PO Number': 'P-TN', Platform: 'Swiggy', City: 'Chennai', State: 'Tamil Nadu', Status: 'Delivered', Transporter: 'LCC', 'Transport Charge': '2000', 'Invoice Date (MM-DD-YYYY)': '11-10-2026', 'PO Qty': '220', 'Dispatched QTY': '220', Tonnage: '200' },
  ]

  const result = buildPricingAnalytics({ pricingRows, salesRows, adsRows, inventoryRows, masterPoRows })
  assert.equal(result.rows.length, 2)

  const sesame = result.rows.find(r => r.skuCode === '10304307')
  assert.ok(sesame.netUnitProfit < 0)
  assert.equal(sesame.priorityFlag, 'Action: Margin Loss')
  assert.ok(sesame.suggestedInvoiceCost > 339)
  assert.equal(sesame.suggestedOfferPct, 0) // stop burning promos on negative margin

  const pouchTn = result.rows.find(r => r.skuCode === '385204')
  assert.equal(pouchTn.salesScope, 'tn')
  assert.ok(pouchTn.logisticsRatePerKg > 9 && pouchTn.logisticsRatePerKg < 11)
  assert.ok(pouchTn.doiDays > 45)
  assert.ok(pouchTn.suggestedMrp > 260) // Sell 255 / MRP 260 has <2% off -> suggests raising MRP for promo headroom
  assert.ok(pouchTn.suggestedOfferPct >= 8) // overstocked >45d DOI triggers promo clearance offer
})
