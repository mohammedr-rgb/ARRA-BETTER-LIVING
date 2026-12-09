import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoDetectMapping,
  calculateSalesAnalytics,
  normalizeAlias,
  normalizeSalesSource,
  salesDate,
  salesNumber,
} from '../src/lib/v2/salesAnalytics.js'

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

test('aggregates platform and SKU performance, month growth, latest inventory snapshot, and open PO units', () => {
  const result = calculateSalesAnalytics({
    sales: [
      { platform: 'Blinkit', sku: 'SKU-A', productName: 'Oil 1L', itemCode: '100', date: '2026-06-05', month: '2026-06', units: 2, grossValue: 500, netSales: 400 },
      { platform: 'Blinkit', sku: 'SKU-A', productName: 'Oil 1L', itemCode: '100', date: '2026-07-05', month: '2026-07', units: 3, grossValue: 750, netSales: 600 },
    ],
    inventory: [
      { platform: 'Blinkit', sku: 'SKU-A', snapshotDate: '2026-07-01', onHand: 15, inventoryValue: 3000, inTransit: 2 },
      { platform: 'Blinkit', sku: 'SKU-A', snapshotDate: '2026-08-01', onHand: 8, inventoryValue: 1600, inTransit: 1 },
    ],
    purchaseOrders: [{ platform: 'Blinkit', sku: 'SKU-A', poId: 'PO-1', poUnits: 20, deliveredUnits: 12, unitCost: 200, poValue: 4000 }],
  })
  assert.equal(result.total.netSales, 1000)
  assert.equal(result.total.units, 5)
  assert.equal(result.platforms[0].momGrowth, 0.5)
  assert.equal(result.skuPerformance[0].inventory.onHand, 8)
  assert.equal(result.skuPerformance[0].po.openUnits, 8)
})
