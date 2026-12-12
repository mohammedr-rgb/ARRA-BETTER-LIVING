import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOilDispatchSummary, classifyOilCategory } from '../src/lib/oilSummary.js'

test('classifyOilCategory maps all Groundnut, Sunflower, Coconut, Sesame, Mustard, Olive, Puja, and Other variants accurately', () => {
  assert.equal(classifyOilCategory("GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr"), 'Groundnut Oil')
  assert.equal(classifyOilCategory("GEM'S GOLD Dosa Spray 200.0 ml"), 'Groundnut Oil')
  assert.equal(classifyOilCategory('N.t.h Gold Groundnut Oil Reusable Spray 200.0 ml'), 'Groundnut Oil')
  assert.equal(classifyOilCategory('SUPREME HARVEST Cold Pressed Groundnut Oil 500.00 ml'), 'Groundnut Oil')

  // Brand prefix "GEM'S GOLD" must NOT misclassify Sunflower, Mustard, or Sesame as Groundnut
  assert.equal(classifyOilCategory("GEM'S GOLD Physically Refined Sunflower oil Bottle1.0 ltr"), 'Sunflower Oil')
  assert.equal(classifyOilCategory("GEM'S GOLD Cold Pressed Mustard oil Bottle 1.0 ltr"), 'Mustard Oil')
  assert.equal(classifyOilCategory("GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr"), 'Sesame (Gingelly) Oil')
  assert.equal(classifyOilCategory('SUPREME HARVEST Cold Pressed Sesame Oil (Gingelly) 1.00 ltr'), 'Sesame (Gingelly) Oil')

  assert.equal(classifyOilCategory('N.t.h Cold Pressed Virgin Coconut Oil 1 Ltr'), 'Coconut Oil')
  assert.equal(classifyOilCategory('N.t.h Cold Pressed Virgin Coconut Oil 250ml'), 'Coconut Oil')
  assert.equal(classifyOilCategory('N.t.h Extra Virgin Olive Oil(Bottle) 1 ltr'), 'Olive Oil')
  assert.equal(classifyOilCategory("Gem's Gold smoke less Nithyam Puja Oil 1 Ltr"), 'Nithyam Puja Oil')
  assert.equal(classifyOilCategory('Cold Pressed Castor Oil 500 ml'), 'Other SKUs')
})

test('buildOilDispatchSummary aggregates variants by oil family across Dispatched and Pending statuses', () => {
  const rows = [
    { 'PO Number': 'PO1', Status: 'Delivered', Product: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", 'PO Qty': '100', 'Box Count': '10', Tonnage: "91 KG'S" },
    { 'PO Number': 'PO1', Status: 'Delivered', Product: "GEM'S GOLD Dosa Spray 200.0 ml", 'PO Qty': '20', 'Box Count': '2', Tonnage: '4' },
    { 'PO Number': 'PO2', Status: 'Pending for Dispatch', Product: 'N.t.h Cold Pressed Groundnut Oil(Bottle) 1 ltr', 'PO Qty': '50', 'Box Count': '5', Tonnage: '45.5' },
    { 'PO Number': 'PO3', Status: 'In-Transit', Product: "GEM'S GOLD Physically Refined Sunflower oil Can 5.0 ltr", 'PO Qty': '12', 'Box Count': '3', Tonnage: '54.6' },
    { 'PO Number': 'PO4', Status: 'Pending for Dispatch', Product: 'N.t.h Cold Pressed Virgin Coconut Oil 1 Ltr', 'PO Qty': '10', 'Box Count': '1', Tonnage: '9.1' },
    { 'PO Number': 'PO5', Status: 'Cancelled', Product: 'N.t.h Cold Pressed Virgin Coconut Oil 250ml', 'PO Qty': '40', 'Box Count': '2', Tonnage: '10' },
  ]

  const allActive = buildOilDispatchSummary(rows, { statusScope: 'all_active' })
  const gn = allActive.rows.find(r => r.oilCategory === 'Groundnut Oil')
  assert.equal(gn.variantCount, 3)
  assert.equal(gn.dispatchedPoCount, 1)
  assert.equal(gn.pendingPoCount, 1)
  assert.equal(gn.dispatchedQty, 120)
  assert.equal(gn.pendingQty, 50)
  assert.equal(gn.qty, 170)
  assert.equal(gn.tonnage, 140.5)

  const coc = allActive.rows.find(r => r.oilCategory === 'Coconut Oil')
  // Cancelled PO5 must not enter all_active dispatch summary
  assert.equal(coc.qty, 10)
  assert.equal(coc.pendingTonnage, 9.1)

  const pendingOnly = buildOilDispatchSummary(rows, { statusScope: 'pending' })
  assert.equal(pendingOnly.totals.tonnage, 54.6)

  const allStatuses = buildOilDispatchSummary(rows, { statusScope: 'all' })
  const cocAll = allStatuses.rows.find(r => r.oilCategory === 'Coconut Oil')
  assert.equal(cocAll.qty, 50)
  assert.equal(cocAll.tonnage, 19.1)
})
