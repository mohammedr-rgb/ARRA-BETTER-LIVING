import test from 'node:test'
import assert from 'node:assert/strict'
import { buildLiveStockCoverLookup, getRowLiveStockCover, summarizePOStockCover } from '../src/lib/liveStockCover.js'

test('buildLiveStockCoverLookup matches Inventory + Sales by product signature, itemCode fallback, and city vs platform scope', () => {
  const salesRows = [
    // 10 days x 10u = 100u over 30d window (DRR = 100/10 = 10/d in Bangalore, or platform totals)
    { platform: 'Swiggy Instamart', city: 'Bangalore', date: '2026-12-01', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", itemCode: 'SW-GN-1L', units: 100 },
    { platform: 'Swiggy Instamart', city: 'Chennai', date: '2026-12-01', productName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", itemCode: 'SW-GN-1L', units: 200 },
    { platform: 'Amazon Vendor', city: 'Hyderabad', date: '2026-12-10', productName: 'GEM Groundnut Oil 1L Bottle', itemCode: 'B09ABC123', units: 300 },
  ]
  const inventoryRows = [
    // City-specific Swiggy inventory (50u in Bangalore)
    { platform: 'Swiggy Instamart', city: 'Bangalore', productName: 'Gem Cold Pressed Groundnut Oil 1 Ltr Bottle', stockQty: 50, daysOnHand: 6 },
    { platform: 'Swiggy Instamart', city: 'Chennai', productName: 'Gem Cold Pressed Groundnut Oil 1 Ltr Bottle', stockQty: 400, daysOnHand: 20 },
    // Amazon inventory matched by ASIN itemCode when title varies completely
    { platform: 'Amazon Vendor', city: '', productName: 'Assorted Cooking Oil Pack', itemCode: 'B09ABC123', stockQty: 90 },
  ]

  const lookup = buildLiveStockCoverLookup({ inventoryRows, salesRows, aliases: { Swiggy: 'Swiggy Instamart' } })

  // City match takes precedence for Swiggy Bangalore PO -> 50u / (100u / 2 distinct dates = 50u/d) = 1.0d DOI
  const blrRes = getRowLiveStockCover(
    { Platform: 'Swiggy', City: 'BANGALORE', Product: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", 'PO Qty': '100' },
    lookup,
    { Swiggy: 'Swiggy Instamart' },
  )
  assert.equal(blrRes.scope, 'city')
  assert.equal(blrRes.stockQty, 50)
  assert.equal(blrRes.drr, 50)
  assert.equal(blrRes.doi, 1)

  // Amazon matches via itemCode fallback & platform scope -> 90u, DRR = 300/2 = 150/d -> 0.6d DOI
  const amzRes = getRowLiveStockCover(
    { Platform: 'Amazon Vendor', City: 'Bhiwandi', Product: 'GEM Groundnut Oil 1L Bottle', 'PO Qty': '50' },
    lookup,
    { Swiggy: 'Swiggy Instamart' },
  )
  assert.equal(amzRes.scope, 'platform')
  assert.equal(amzRes.stockQty, 90)
  assert.ok(amzRes.doi < 1)

  const summary = summarizePOStockCover(
    [
      { Platform: 'Swiggy', City: 'BANGALORE', Product: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", 'PO Qty': '100' },
      { Platform: 'Amazon Vendor', City: 'Bhiwandi', Product: 'GEM Groundnut Oil 1L Bottle', 'PO Qty': '50' },
    ],
    lookup,
    { Swiggy: 'Swiggy Instamart' },
  )
  assert.equal(summary.checked, 2)
  assert.equal(summary.short, 1) // 50 < 100 on Bangalore line, 90 >= 50 on Amazon line
  assert.equal(summary.totalStockQty, 140)
})
