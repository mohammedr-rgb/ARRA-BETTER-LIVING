import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPricingAnalytics,
  buildPricingExportData,
  parsePricingDetailsRows,
  deriveSellingFromBilling,
  deriveBillingFromSelling,
  ADS_COST_PER_UNIT,
  OFFICE_EXPENSE_PER_UNIT,
  RETURN_LOGISTICS_PER_UNIT,
} from '../src/lib/pricingAnalytics.js'

test('channel conversion helpers follow exact Instamart (+12%), Blinkit (+12%), and Amazon (28%, -5rs) rules', () => {
  assert.equal(Math.round(deriveSellingFromBilling('instamart', 200)), 224)
  assert.equal(Math.round(deriveSellingFromBilling('blinkit', 213)), 239)
  assert.equal(Math.round(deriveBillingFromSelling('amazon', 249)), 174)
  const neededAsp = Math.ceil(deriveSellingFromBilling('amazon', 250))
  assert.ok(deriveBillingFromSelling('amazon', neededAsp) >= 250)
})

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

test('buildPricingAnalytics applies Prod+Ads+Log+5rs Office+5rs Return Log, overcomes losses via Suggested NLC/Inv/ASP, and optimizes vs competitors', () => {
  const pricingRows = [
    // Blinkit Sesame 1L: Prod 339 + Log + Ads + 5 Office + 5 Return > Inv 321 -> loss, fix Inv & Sell = Inv * 1.12
    {
      sno: '36', skuCode: '10304307', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr",
      rawPlatform: 'Blinkit', salesPlatform: 'Blinkit', regionScope: 'all', displayPlatform: 'Blinkit',
      signature: 'gem_sesame_1000ml', volumeMl: 1000,
      productionCost: 339, invoiceCost: 321, mrp: 449, sellingPrice: 359,
      competitors: [{ brand: 'TATA', price: 299 }, { brand: 'GULAB', price: 523 }, { brand: 'ANVESHAN', price: 531 }, { brand: 'SAFFOLA', price: 533 }],
      compCount: 4, compLowestBrand: 'TATA', compLowestPrice: 299, compHighestBrand: 'SAFFOLA', compHighestPrice: 533, compMedianPrice: 527, compAvgPrice: 471.5,
    },
    // Swiggy TN Groundnut 1L Pouch: Prod 187, NLC 195 -> loss after Ads + Log + ₹10 fixed, must suggest NLC >= Total Cost & Sell = NLC * 1.12
    {
      sno: '1', skuCode: '385204', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      rawPlatform: 'Swiggy Tamil Nadu', salesPlatform: 'Swiggy Instamart', regionScope: 'tn', displayPlatform: 'Swiggy Tamil Nadu',
      signature: 'gem_groundnut_pouch_1000ml', volumeMl: 1000,
      productionCost: 187, invoiceCost: 195, mrp: 260, sellingPrice: 213,
      competitors: [{ brand: 'Fortune', price: 195 }, { brand: 'Mr.Gold', price: 206 }],
      compCount: 2, compLowestBrand: 'Fortune', compLowestPrice: 195, compHighestBrand: 'Mr.Gold', compHighestPrice: 206, compMedianPrice: 200.5, compAvgPrice: 200.5,
    },
    // Amazon Seller Groundnut Bottle 1L: ASP 249 -> Payout 249*0.72-5 = 174.3 < Prod 201 + 10 = loss -> suggest higher ASP above TATA/2 Brothers range check
    {
      sno: '39', skuCode: 'B0F4DXDXPR', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr",
      rawPlatform: 'Amazon Seller', salesPlatform: 'Amazon Seller', regionScope: 'all', displayPlatform: 'Amazon Seller',
      signature: 'gem_groundnut_bottle_1000ml', volumeMl: 1000,
      productionCost: 201, invoiceCost: 249, mrp: 399, sellingPrice: 249,
      competitors: [{ brand: 'Jivo', price: 229 }, { brand: 'TATA', price: 402 }, { brand: '2 BROTHERS', price: 419 }],
      compCount: 3, compLowestBrand: 'Jivo', compLowestPrice: 229, compHighestBrand: '2 BROTHERS', compHighestPrice: 419, compMedianPrice: 402, compAvgPrice: 350,
    },
  ]

  const salesRows = [
    { platform: 'Blinkit', city: 'Bangalore', date: '2026-10-15', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', units: 30, grossValue: 11000, netSales: 9600, offerValue: 600 },
    { platform: 'Blinkit', city: 'Bangalore', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', units: 30, grossValue: 11000, netSales: 9600, offerValue: 600 },
    { platform: 'Swiggy Instamart', city: 'Chennai', state: 'Tamil Nadu', date: '2026-10-15', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', units: 200, grossValue: 45000, netSales: 40000, offerValue: 2000 },
    { platform: 'Swiggy Instamart', city: 'Chennai', state: 'Tamil Nadu', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', units: 100, grossValue: 22500, netSales: 20000, offerValue: 1000 },
    { platform: 'Amazon Seller', city: 'Mumbai', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", itemCode: 'B0F4DXDXPR', units: 40, grossValue: 9960, netSales: 7200, offerValue: 200 },
  ]

  const adsRows = [
    { platform: 'Blinkit', salesChannel: 'Blinkit Vendor', month: '2026-11', spend: 1000 },
    { platform: 'Swiggy Instamart', salesChannel: 'Swiggy Instamart', month: '2026-11', spend: 1500 },
    { platform: 'Amazon Seller', salesChannel: 'Amazon Seller', month: '2026-11', spend: 600 },
  ]

  const inventoryRows = [
    { platform: 'Swiggy Instamart', city: 'Chennai', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", itemCode: '385204', stockQty: 600, openPoQty: 50 },
    { platform: 'Blinkit', city: 'Bangalore', productName: "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr", itemCode: '10304307', stockQty: 25 },
  ]

  const masterPoRows = [
    { 'PO Number': 'P-TN', Platform: 'Swiggy', City: 'Chennai', State: 'Tamil Nadu', Status: 'Delivered', Transporter: 'LCC', 'Transport Charge': '2000', 'Invoice Date (MM-DD-YYYY)': '11-10-2026', 'PO Qty': '220', 'Dispatched QTY': '220', Tonnage: '200' },
  ]

  // Swiggy TN 500ml: cost fits comfortably BELOW Comp Min ₹212 -> fixes loss and stays < ₹212 with positive profit
  const sku500 = {
    sno: '2', skuCode: '748784', productName: "GEM'S GOLD Cold Pressed Groundnut oil 500.0 ml",
    rawPlatform: 'Swiggy Tamil Nadu', salesPlatform: 'Swiggy Instamart', regionScope: 'tn', displayPlatform: 'Swiggy Tamil Nadu',
    signature: 'gem_groundnut_500ml', volumeMl: 500,
    productionCost: 102, invoiceCost: 110, mrp: 180, sellingPrice: 170,
    competitors: [{ brand: 'Gramiyaa', price: 212 }, { brand: 'Conscious', price: 241 }],
    compCount: 2, compLowestBrand: 'Gramiyaa', compLowestPrice: 212, compHighestBrand: 'Conscious', compHighestPrice: 241, compMedianPrice: 226.5, compAvgPrice: 226.5,
  }

  // 1) Zero-Loss Base + Promo Offer Conversion (compCapMode: 'lowest'):
  //    Base Suggested NLC / Inv / ASP NEVER takes a loss (projectedUnitProfit >= 0),
  //    and competitor price gap converts into Suggested Promo Offers!
  const strict = buildPricingAnalytics({
    pricingRows: [...pricingRows, sku500],
    salesRows,
    adsRows,
    inventoryRows,
    masterPoRows,
    compCapMode: 'lowest',
  })
  assert.equal(strict.rows.length, 4)

  const sesameStrict = strict.rows.find(r => r.skuCode === '10304307')
  assert.equal(sesameStrict.adsCostPerUnit, ADS_COST_PER_UNIT)
  assert.equal(sesameStrict.officeExpensePerUnit, OFFICE_EXPENSE_PER_UNIT)
  assert.equal(sesameStrict.returnLogisticsPerUnit, RETURN_LOGISTICS_PER_UNIT)
  assert.ok(sesameStrict.netUnitProfit < 0)
  assert.equal(sesameStrict.priorityFlag, 'Action: Margin Loss')
  assert.ok(sesameStrict.projectedUnitProfit >= 0) // ZERO BASE LOSS!
  assert.equal(sesameStrict.suggestedSellingPrice, Math.round(sesameStrict.suggestedInvoiceCost * 1.12))
  assert.ok(sesameStrict.compMatchPromoPct > 0) // rival gap vs TATA 299 converted to Promo Offer suggestion!
  assert.ok(sesameStrict.suggestedOfferPct <= sesameStrict.maxZeroLossPromoPct) // suggested promo itself never takes a loss!

  const pouchStrict = strict.rows.find(r => r.skuCode === '385204')
  assert.equal(pouchStrict.adsCostPerUnit, 10)
  assert.equal(pouchStrict.salesScope, 'tn')
  assert.ok(pouchStrict.projectedUnitProfit >= 0) // ZERO BASE LOSS!
  assert.equal(pouchStrict.suggestedSellingPrice, Math.round(pouchStrict.suggestedNlc * 1.12))
  assert.ok(pouchStrict.compPromoConverted)
  assert.ok(pouchStrict.compMatchPromoPct > 0 && pouchStrict.suggestedOfferPct > 0)
  assert.ok(pouchStrict.effectivePromoSell < pouchStrict.suggestedSellingPrice)

  const amzStrict = strict.rows.find(r => r.skuCode === 'B0F4DXDXPR')
  assert.equal(amzStrict.adsCostPerUnit, 10)
  assert.equal(amzStrict.channelMode, 'amazon')
  assert.ok(Math.abs(amzStrict.currentRealizationPerUnit - (249 * 0.72 - 5)) < 0.01)
  assert.ok(amzStrict.projectedUnitProfit >= 0) // ZERO BASE LOSS on Amazon ASP!
  assert.ok(amzStrict.suggestedAsp > 249)
  assert.ok(amzStrict.compMatchPromoPct > 0) // Jivo ₹229 gap converted to Promo Offer!

  const sku500Res = strict.rows.find(r => r.skuCode === '748784')
  assert.ok(sku500Res.suggestedSellingPrice < 212) // fits cleanly below Gramiyaa ₹212 without promo needed
  assert.ok(sku500Res.projectedUnitProfit > 0)

  // 2) Market Median benchmark mode: fits <= compMedianPrice & earns profit cleanly
  const medianMode = buildPricingAnalytics({ pricingRows, salesRows, adsRows, inventoryRows, masterPoRows, compCapMode: 'median' })
  const sesameMed = medianMode.rows.find(r => r.skuCode === '10304307')
  assert.ok(sesameMed.suggestedSellingPrice <= 527)
  assert.ok(sesameMed.projectedUnitProfit > 0)
  assert.ok(sesameMed.suggestedMrp > sesameMed.suggestedSellingPrice)
  const amzMed = medianMode.rows.find(r => r.skuCode === 'B0F4DXDXPR')
  assert.ok(amzMed.suggestedAsp <= 402 && amzMed.projectedUnitProfit > 0)

  // 3) CSV & Multi-Sheet XLSX export includes Platform-wise sheets/summary + explicit ASIN / Product Code column
  const exp = buildPricingExportData(strict.rows)
  assert.equal(exp.sheets[0].name, 'Platform Summary')
  assert.equal(exp.sheets[1].name, 'All SKUs (Platform Wise)')
  assert.ok(exp.sheets.some(s => s.name === 'Swiggy Tamil Nadu'))
  assert.ok(exp.sheets.some(s => s.name === 'Blinkit'))
  assert.ok(exp.sheets.some(s => s.name === 'Amazon Seller'))
  assert.equal(exp.detailAoa[0][0], 'Platform')
  assert.equal(exp.detailAoa[0][1], 'ASIN / Product Code')
  assert.ok(exp.detailAoa.slice(1).some(r => r[1] === '385204' && r[0] === 'Swiggy Tamil Nadu'))
  assert.ok(exp.detailAoa.slice(1).some(r => r[1] === 'B0F4DXDXPR' && r[0] === 'Amazon Seller'))
  assert.ok(exp.csvLines.some(l => l.includes('ASIN / Product Code') && l.includes('Platform')))

  // 4) Amazon Seller MUST NEVER inherit Amazon Vendor-Inv stock even when config aliases map Amazon Seller -> Amazon Vendor
  const vendorAndSellerRes = buildPricingAnalytics({
    pricingRows: [
      {
        sno: '18', skuCode: 'B0F4DXDXPR', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr",
        rawPlatform: 'Amazon Vendor', salesPlatform: 'Amazon Vendor', regionScope: 'all', displayPlatform: 'Amazon Vendor',
        signature: 'gem_groundnut_bottle_1000ml', volumeMl: 1000,
        productionCost: 201, invoiceCost: 273, mrp: 399, sellingPrice: 249,
        competitors: [], compCount: 0,
      },
      {
        sno: '39', skuCode: 'B0F4DXDXPR', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr",
        rawPlatform: 'Amazon Seller', salesPlatform: 'Amazon Seller', regionScope: 'all', displayPlatform: 'Amazon Seller',
        signature: 'gem_groundnut_bottle_1000ml', volumeMl: 1000,
        productionCost: 201, invoiceCost: 249, mrp: 399, sellingPrice: 249,
        competitors: [], compCount: 0,
      },
    ],
    salesRows: [
      { platform: 'Amazon Vendor', city: 'Mumbai', date: '2026-12-05', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", itemCode: 'B0F4DXDXPR', units: 60, grossValue: 14940, netSales: 11000 },
    ],
    inventoryRows: [
      { platform: 'Amazon Vendor', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", itemCode: 'B0F4DXDXPR', stockQty: 420, openPoQty: 100 },
    ],
    aliases: { 'Amazon Seller': 'Amazon Vendor', 'Amazon Vendor': 'Amazon Vendor' },
  })
  const vRow = vendorAndSellerRes.rows.find(r => r.displayPlatform === 'Amazon Vendor')
  const sRow = vendorAndSellerRes.rows.find(r => r.displayPlatform === 'Amazon Seller')
  assert.equal(vRow.stockHoldQty, 420)
  assert.equal(vRow.openPoQty, 100)
  assert.equal(sRow.stockHoldQty, null)
  assert.equal(sRow.doiDays, null)
  assert.equal(sRow.stockHoldValue, null)
  assert.equal(sRow.openPoQty, 0)
})
