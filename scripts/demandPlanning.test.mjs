import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boxTypeForLocation,
  buildDemandAndInventoryPlan,
  buildDetailedPlanCsvLines,
  buildDetailedPlanWorkbookSheets,
  normalizeMasterPoForPlanning,
} from '../src/lib/v2/demandPlanning.js'

const ALIASES = {
  Swiggy: 'Swiggy Instamart',
  Blinkit: 'Blinkit',
  'Amazon Vendor': 'Amazon Vendor',
}

test('extracts open PO quantities, no-stock backlog, and earliest appointment date from Master PO rows', () => {
  const poData = normalizeMasterPoForPlanning([
    {
      Platform: 'Swiggy',
      Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      'PO Number': 'PO-DEL',
      'PO Qty': '100',
      'Delivered QTY': '100',
      Tonnage: "91.0 KG'S",
      'Box Count': '10',
      Status: 'Delivered',
      'Appointment Date(MM-DD-YYYY)': '12-01-2026',
    },
    {
      Platform: 'Swiggy',
      Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      'PO Number': 'PO-TRANSIT',
      'PO Qty': '90',
      'Delivered QTY': '0',
      Tonnage: "81.9 KG'S",
      'Box Count': '9',
      Status: 'Pending for Dispatch',
      'Appointment Date(MM-DD-YYYY)': '12-19-2026',
    },
    {
      Platform: 'Swiggy',
      Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      'PO Number': 'PO-NOSTK',
      'PO Qty': '30',
      'Delivered QTY': '',
      Tonnage: "27.3 KG'S",
      'Box Count': '3',
      Status: 'No Stock in gem',
      'Appointment Date(MM-DD-YYYY)': '',
    },
  ], ALIASES)

  const entry = poData.openPosByPlatSig.get('Swiggy Instamart|gems|groundnut|1000ml|pouch')
  assert.ok(entry)
  assert.equal(entry.openPoQty, 120)
  assert.equal(entry.incomingPoQty, 90)
  assert.equal(entry.noStockBacklogQty, 30)
  assert.equal(entry.nextAppointmentDate, '2026-12-19')
})

test('computes 3-month trend 15d forecast with zero buffer, platform+box plan, and workbook sheets', () => {
  const plan = buildDemandAndInventoryPlan({
    aliases: ALIASES,
    masterPoRows: [
      {
        Platform: 'Swiggy',
        Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
        'PO Number': 'CMMPO1',
        'PO Qty': '50',
        'Delivered QTY': '0',
        Tonnage: "45.5 KG'S",
        'Box Count': '5',
        Status: 'In-Transit',
        'Appointment Date(MM-DD-YYYY)': '12-19-2026',
      },
      {
        Platform: 'Blinkit',
        Product: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr",
        'PO Number': 'BLKPO2',
        'PO Qty': '40',
        'Delivered QTY': '0',
        Tonnage: "36.4 KG'S",
        'Box Count': '4',
        Status: 'No Stock in gem',
      },
    ],
    salesRows: [
      // Swiggy Pouch 1L growing across Chennai/Bangalore/Hyderabad (Normal Box) & Mumbai (White Box)
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Chennai', state: 'Tamil Nadu', date: '2026-10-01', units: 200 },
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Bangalore', state: 'Karnataka', date: '2026-11-01', units: 150 },
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Mumbai', state: 'Maharashtra', date: '2026-11-01', units: 100 },
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch", variant: '1 ltr', city: 'Hyderabad', state: 'Telangana', date: '2026-12-05', units: 300 },
      // Blinkit Bottle 1L steady: W1=90, W2=90, W3=90 (Pune = White Box)
      { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Pune', state: 'Maharashtra', date: '2026-10-01', units: 90 },
      { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Pune', state: 'Maharashtra', date: '2026-11-01', units: 90 },
      { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Pune', state: 'Maharashtra', date: '2026-12-05', units: 90 },
    ],
    inventoryRows: [
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", stockQty: 40 },
      { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", stockQty: 20 },
    ],
  })

  assert.equal(plan.targetCoverDays, 15)
  const swiggyPouch = plan.platformSkuInventory.find(r => r.platform === 'Swiggy Instamart')
  assert.ok(swiggyPouch)
  assert.equal(plan.windows.last91d.days, 91)
  assert.equal(swiggyPouch.sales91dUnits, 750)
  assert.ok(Math.abs(swiggyPouch.rr91d - 750 / 91) < 1e-9)
  assert.ok(Math.abs(swiggyPouch.doh91d - 40 / (750 / 91)) < 1e-9)
  assert.equal(swiggyPouch.forecast15dDemand, Math.round((750 / 91) * 15))
  assert.equal(swiggyPouch.incomingPoQty, 50)
  assert.equal(swiggyPouch.nextAppointmentDate, '2026-12-19')
  assert.equal(swiggyPouch.recommendedPlanQty, Math.round((750 / 91) * 15) - 90)

  const swiggyPlatSummary = plan.platformSummaryRows.find(r => r.platform === 'Swiggy Instamart')
  assert.ok(swiggyPlatSummary)
  assert.equal(swiggyPlatSummary.sales91dUnits, 750)
  assert.equal(swiggyPlatSummary.stockHoldQty, 40)
  assert.ok(Math.abs(swiggyPlatSummary.doh91d - 40 / (750 / 91)) < 1e-9)

  const blinkitBottle = plan.platformSkuInventory.find(r => r.platform === 'Blinkit')
  assert.ok(blinkitBottle)
  assert.equal(blinkitBottle.noStockBacklogQty, 40)
  assert.equal(blinkitBottle.refillStatus, 'Urgent: No Stock PO')
  // 15d demand (45) - stockHold (20) + noStockBacklog (40) = 65 (no 30d/40d buffer!)
  assert.equal(blinkitBottle.recommendedPlanQty, 65)

  const prodPlanBlinkit = plan.productionPlanRows.find(r => r.signature === 'gems|groundnut|1000ml|bottle')
  assert.equal(prodPlanBlinkit.planStatus, 'Urgent Produce')
  assert.ok(plan.totals.planQty > 0)
  assert.ok(plan.totals.planBoxes > 0)
  assert.equal(plan.totals.normalBoxCount + plan.totals.whiteBoxCount, plan.totals.planBoxes)
  assert.ok(plan.totals.planTonnageKg > 0)
  assert.ok(plan.totals.avgMonthlySalesQty > 0)
  assert.ok(plan.totals.avgMonthlySalesTonnageKg > 0)
  assert.ok(plan.totals.normalBoxQty > 0)
  assert.ok(plan.totals.whiteBoxQty > 0)
  assert.equal(plan.totals.normalBoxQty + plan.totals.whiteBoxQty, plan.totals.planQty)
  assert.ok(plan.platformBoxPlanRows.length >= 3)
  assert.equal(
    plan.platformBoxSummary.reduce((s, r) => s + r.planQty, 0),
    plan.totals.planQty,
  )
  assert.equal(
    plan.platformBoxSummary.reduce((s, r) => s + r.planBoxes, 0),
    plan.totals.planBoxes,
  )

  const sheets = buildDetailedPlanWorkbookSheets(plan)
  assert.deepEqual(
    sheets.map(s => s.name),
    ['Platform & Box Summary', 'Platform & Box Plan', 'SKU Summary', 'City Breakdown', 'Platform Inventory Refills'],
  )

  const csvText = buildDetailedPlanCsvLines(plan).join('\n')
  assert.match(csvText, /PLATFORM & BOX SUMMARY/)
  assert.match(csvText, /PLATFORM & BOX PLAN/)
  assert.match(csvText, /Normal Box/)
  assert.match(csvText, /White Box/)
  assert.match(csvText, /15d Forecast Qty/)
  assert.match(csvText, /91d Sales Qty/)
  assert.match(csvText, /Daily RR \(91d\)/)
  assert.match(csvText, /Plan Tonnage \(KG\)/)
})

test('includes day -90 (full 91 inclusive days) in 91-day sales RR & DOH and excludes day -91', () => {
  const plan = buildDemandAndInventoryPlan({
    aliases: ALIASES,
    salesRows: [
      // maxSalesDate = 2026-12-23 -> 91d start inclusive = 2026-09-24
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", date: '2026-09-23', units: 500 },
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", date: '2026-09-24', units: 91 },
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", date: '2026-12-23', units: 91 },
    ],
    inventoryRows: [
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", stockQty: 40 },
    ],
  })
  assert.equal(plan.windows.last91d.start, '2026-09-24')
  assert.equal(plan.windows.last91d.end, '2026-12-23')
  const row = plan.platformSkuInventory.find(r => r.platform === 'Swiggy Instamart')
  assert.equal(row.sales91dUnits, 182)
  assert.equal(row.rr91d, 2)
  assert.equal(row.doh91d, 20)
  assert.equal(row.daysOnStockHold, 20)
})

test('classifies Normal Box vs White Box uniformly across cities and Amazon Vendor', () => {
  for (const platform of ['Swiggy', 'Swiggy Instamart', 'Amazon Vendor', 'Blinkit']) {
    assert.equal(boxTypeForLocation({ platform, city: 'Chennai' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'COIMBATORE' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'BENGALURU ' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Bangalore' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Hyderabad' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Salem' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Kanchipuram', state: 'TAMIL NADU' }), 'Normal Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Mumbai', state: 'Maharashtra' }), 'White Box')
    assert.equal(boxTypeForLocation({ platform, city: 'GURGAON -HARYANA' }), 'White Box')
    assert.equal(boxTypeForLocation({ platform, city: 'Kolkata' }), 'White Box')
  }
})

test('filters 91d RR, stock hold, DOH, open POs, and production plan by normalized city while keeping window anchor and specs', () => {
  const salesRows = [
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'bengaluru', date: '2026-10-10', units: 91 },
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'Bangalore_2', date: '2026-12-20', units: 91 },
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'Chennai', date: '2026-12-23', units: 182 },
    { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Chennai', date: '2026-12-22', units: 91 },
  ]
  const inventoryRows = [
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'Bangalore', stockQty: 30 },
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'Bangalore_2', stockQty: 10 },
    { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", city: 'Chennai', stockQty: 20 },
    { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", city: 'Chennai', stockQty: 15 },
  ]
  const masterPoRows = [
    {
      Platform: 'Swiggy',
      Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      City: 'BENGALURU ',
      'PO Number': 'PO-BLR-1',
      'PO Qty': '24',
      'Delivered QTY': '0',
      Tonnage: "21.84 KG'S",
      'Box Count': '2',
      Status: 'In-Transit',
      'Appointment Date(MM-DD-YYYY)': '12-26-2026',
    },
    {
      Platform: 'Swiggy',
      Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
      City: 'CHENNAI',
      'PO Number': 'PO-MAA-1',
      'PO Qty': '50',
      'Delivered QTY': '0',
      Tonnage: "45.5 KG'S",
      'Box Count': '',
      Status: 'Pending for Dispatch',
      'Appointment Date(MM-DD-YYYY)': '12-25-2026',
    },
  ]

  const blrPlan = buildDemandAndInventoryPlan({
    aliases: ALIASES,
    salesRows,
    inventoryRows,
    masterPoRows,
    cityFilter: 'Bangalore',
  })

  assert.equal(blrPlan.cityFilter, 'Bangalore')
  assert.deepEqual(blrPlan.availableCities, ['Bangalore', 'Chennai'])
  assert.deepEqual(blrPlan.citiesByPlatform['Swiggy Instamart'], ['Bangalore', 'Chennai'])
  assert.deepEqual(blrPlan.citiesByPlatform['Blinkit'], ['Chennai'])
  // Window remains anchored to global max sales date (2026-12-23)
  assert.equal(blrPlan.windows.last91d.end, '2026-12-23')
  assert.equal(blrPlan.windows.last91d.start, '2026-09-24')

  const swiggyBlr = blrPlan.platformSummaryRows.find(r => r.platform === 'Swiggy Instamart')
  assert.ok(swiggyBlr)
  assert.equal(swiggyBlr.sales91dUnits, 182)
  assert.equal(swiggyBlr.rr91d, 2)
  assert.equal(swiggyBlr.stockHoldQty, 40)
  assert.equal(swiggyBlr.doh91d, 20)
  assert.equal(swiggyBlr.openPoQty, 24)
  assert.equal(blrPlan.platformSummaryRows.find(r => r.platform === 'Blinkit'), undefined)

  const chennaiPlan = buildDemandAndInventoryPlan({
    aliases: ALIASES,
    salesRows,
    inventoryRows,
    masterPoRows,
    cityFilter: 'Chennai',
  })
  assert.equal(chennaiPlan.totals.sales91dUnits, 273)
  assert.equal(chennaiPlan.totals.stockHoldQty, 35)
  assert.equal(chennaiPlan.totals.openPoQty, 50)
  assert.equal(chennaiPlan.platformSummaryRows.length, 2)
  const swiggyChennaiSku = chennaiPlan.platformSkuInventory.find(r => r.platform === 'Swiggy Instamart')
  assert.equal(swiggyChennaiSku.poCount, 1)
  assert.equal(swiggyChennaiSku.poRecords[0].poNumber, 'PO-MAA-1')
  // Preserves unitsPerBox learned from masterPoRows
  assert.equal(swiggyChennaiSku.unitsPerBox, 12)
})
