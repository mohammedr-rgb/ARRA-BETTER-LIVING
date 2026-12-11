import test from 'node:test'
import assert from 'node:assert/strict'
import {
  autoDetectMapping,
  calculateQCommerceDashboard,
  calculateSalesAnalytics,
  normalizeAlias,
  normalizeCityName,
  normalizeInventorySource,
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
