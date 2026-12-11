import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boxTypeForLocation,
  buildDemandAndInventoryPlan,
  buildDetailedPlanCsvLines,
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

test('computes 3-month trend demand forecast, net production plan, and platform refill actions', () => {
  const plan = buildDemandAndInventoryPlan({
    aliases: ALIASES,
    targetCoverDays: 40,
    safetyDays: 10,
    masterPoRows: [
      {
        Platform: 'Swiggy',
        Product: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr",
        'PO Number': 'CMMPO1',
        'PO Qty': '150',
        'Delivered QTY': '0',
        Tonnage: "136.5 KG'S",
        'Box Count': '15',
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
      // Swiggy Pouch 1L growing across Chennai (Normal Box) & Mumbai (White Box)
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
      { platform: 'Swiggy Instamart', productName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", stockQty: 90 },
      { platform: 'Blinkit', productName: "Gem's Gold Cold Pressed Groundnut Oil 1 ltr", stockQty: 20 },
    ],
  })

  const swiggyPouch = plan.platformSkuInventory.find(r => r.platform === 'Swiggy Instamart')
  assert.ok(swiggyPouch)
  assert.ok(swiggyPouch.forecast30dDemand > 260)
  assert.equal(swiggyPouch.incomingPoQty, 150)
  assert.equal(swiggyPouch.nextAppointmentDate, '2026-12-19')
  assert.equal(swiggyPouch.refillStatus, 'Incoming PO Covered')
  assert.ok(swiggyPouch.recommendedPlanQty > 0)

  const blinkitBottle = plan.platformSkuInventory.find(r => r.platform === 'Blinkit')
  assert.ok(blinkitBottle)
  assert.equal(blinkitBottle.noStockBacklogQty, 40)
  assert.equal(blinkitBottle.refillStatus, 'Urgent: No Stock PO')
  assert.ok(blinkitBottle.recommendedPlanQty >= 140)

  const prodPlanBlinkit = plan.productionPlanRows.find(r => r.signature === 'gems|groundnut|1000ml|bottle')
  assert.equal(prodPlanBlinkit.planStatus, 'Urgent Produce')
  assert.ok(plan.totals.planQty > 0)
  assert.ok(plan.totals.planBoxes > 0)
  assert.ok(plan.totals.planTonnageKg > 0)
  assert.ok(plan.totals.avgMonthlySalesQty > 0)
  assert.ok(plan.totals.avgMonthlySalesTonnageKg > 0)
  assert.ok(plan.totals.normalBoxQty > 0)
  assert.ok(plan.totals.whiteBoxQty > 0)
  assert.equal(plan.totals.normalBoxQty + plan.totals.whiteBoxQty, plan.totals.planQty)
  assert.ok(plan.detailedPlanRows.length >= 4)

  const csvText = buildDetailedPlanCsvLines(plan).join('\n')
  assert.match(csvText, /BOX TYPE SUMMARY/)
  assert.match(csvText, /Normal Box/)
  assert.match(csvText, /White Box/)
  assert.match(csvText, /DETAILED PLATFORM, CITY & BOX TYPE BREAKDOWN/)
  assert.match(csvText, /Avg Monthly Sales Tonnage \(KG\)/)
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
