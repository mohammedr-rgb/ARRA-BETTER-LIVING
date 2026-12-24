import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateJioMartMetrics, parseMoneyPaise, parseSheetDate } from '../src/lib/jiomartAnalytics.js'
import { JIOMART_CONFIG_KEY, loadJioMartConfig } from '../src/lib/jiomartConfig.js'

test('parses currency strings and parentheses as negative values in paise', () => {
  assert.equal(parseMoneyPaise('\u20b91,234.56'), 123456)
  assert.equal(parseMoneyPaise('(Rs. 24.50)'), -2450)
  assert.equal(parseMoneyPaise('NA'), null)
})

test('parses Indian day-first dates and Google Sheets serial dates', () => {
  assert.equal(parseSheetDate('12/03/2025').toISOString().slice(0, 10), '2025-03-12')
  assert.equal(parseSheetDate(45728).toISOString().slice(0, 10), '2025-03-12')
})

test('uses the supplied saved-source defaults when browser storage contains only an empty prior setup', () => {
  const previousStorage = globalThis.localStorage
  const values = new Map([[JIOMART_CONFIG_KEY, JSON.stringify({ spreadsheetUrl: '', datasets: { orders: { tab: '' } } })]])
  globalThis.localStorage = { getItem: key => values.get(key) ?? null }
  try {
    const config = loadJioMartConfig()
    assert.match(config.spreadsheetUrl, /1vocnshtKn8ezovFFsPr-bOkf7vqDIuhX9RXU3YWI2yQ/)
    assert.equal(config.datasets.orders.tab, 'Main Data')
    assert.equal(config.datasets.payments.tab, 'Payment Data')
    assert.equal(config.datasets.costs.tab, 'Price working')
    assert.equal(config.datasets.costs.mapping.sku, 'Item Code')
    assert.equal(config.datasets.orders.mapping.orderDate, 'Main Data')
    assert.equal(config.datasets.orders.gid, '0')
    assert.equal(config.datasets.orders.mapping.netSalesAmount, 'Net Amount (Invoice value minus TCS,TDS and SI)')
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
  }
})

test('upgrades saved localStorage JioMart config when orderDate or gid is missing', () => {
  const previousStorage = globalThis.localStorage
  const legacySaved = {
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/1vocnshtKn8ezovFFsPr-bOkf7vqDIuhX9RXU3YWI2yQ/edit',
    datasets: {
      orders: { tab: 'Main Data', mapping: { orderId: 'Shipment Number' } },
      payments: { tab: 'Payment Data', mapping: { orderItemId: 'Shipment Number' } },
      costs: { tab: 'Price working', mapping: { sku: 'Item Code' } },
    },
  }
  globalThis.localStorage = { getItem: key => (key === JIOMART_CONFIG_KEY ? JSON.stringify(legacySaved) : null) }
  try {
    const config = loadJioMartConfig()
    assert.equal(config.datasets.orders.mapping.orderDate, 'Main Data')
    assert.equal(config.datasets.orders.gid, '0')
    assert.equal(config.datasets.payments.gid, '115123353')
    assert.equal(config.datasets.costs.gid, '1856174496')
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
  }
})

test('recomputes order metrics from mapped raw columns and reports missing joins/costs', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'O1', orderItemId: 'I1', sku: 'SKU1', qty: '2', sellingPrice: '100', grossAmount: '180', netSalesAmount: '150', status: 'Delivered' },
      { orderId: 'O2', orderItemId: 'I2', sku: 'SKU2', qty: '1', sellingPrice: '50', status: 'Cancelled' },
    ],
    payments: [{ orderItemId: 'I1', netPayout: '180', commission: '10' }, { orderItemId: 'IX', netPayout: '20' }],
    costs: [{ sku: 'SKU1', costPrice: '40', packagingCost: '2' }],
  })
  assert.equal(metrics.orderCount, 2)
  assert.equal(metrics.gmv, 23000)
  assert.equal(metrics.netPayout, 15000)
  assert.equal(metrics.cogs, 8000)
  assert.equal(metrics.missingCostUnits, 0)
  assert.equal(metrics.unmatchedPayments, 1)
})

test('keeps multiple SKU lines for one shipment and allocates payout by raw gross amount', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'S1', sku: 'A', qty: '2', grossAmount: '100', netSalesAmount: '135', status: 'Delivered' },
      { orderId: 'S1', sku: 'B', qty: '1', grossAmount: '50', netSalesAmount: '135', status: 'Delivered' },
    ],
    payments: [{ orderItemId: 'S1', netPayout: '135' }],
    costs: [{ sku: 'A', costPrice: '30' }, { sku: 'B', costPrice: '40' }],
  })
  assert.equal(metrics.orderCount, 1)
  assert.equal(metrics.itemCount, 2)
  assert.equal(metrics.gmv, 15000)
  assert.equal(metrics.delivered, 1)
  assert.equal(metrics.netPayout, 13500)
  assert.equal(metrics.products.find(row => row.sku === 'A').payout, 9000)
  assert.equal(metrics.products.find(row => row.sku === 'B').payout, 4500)
})

test('counts each shipment net amount once while summing distinct amounts within a shipment', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'S1', sku: 'A', qty: '1', grossAmount: '100', netSalesAmount: '50' },
      { orderId: 'S1', sku: 'A', qty: '1', grossAmount: '100', netSalesAmount: '50' },
      { orderId: 'S1', sku: 'B', qty: '1', grossAmount: '30', netSalesAmount: '20' },
      { orderId: 'S2', sku: 'C', qty: '1', grossAmount: '40', netSalesAmount: '10' },
    ],
    payments: [{ orderItemId: 'S1' }, { orderItemId: 'S2' }],
  })
  assert.equal(metrics.orderCount, 2)
  assert.equal(metrics.gmv, 17000)
  assert.equal(metrics.netSales, 8000)
  assert.equal(metrics.netPayout, 8000)
  assert.equal(metrics.netSalesConflicts, 1)
  assert.equal(metrics.missingNetSales, 0)
})

test('uses unique Main Data net amounts for payable shipments, not repeated disbursement rows', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'S1', sku: 'A', qty: '2', grossAmount: '100', netSalesAmount: '75' },
      { orderId: 'S2', sku: 'B', qty: '1', grossAmount: '50', netSalesAmount: '25' },
    ],
    payments: [
      { orderItemId: 'S1', netPayout: '75' },
      { orderItemId: 'S1', netPayout: '75' },
    ],
    costs: [{ sku: 'A', costPrice: '10' }, { sku: 'B', costPrice: '20' }],
  })
  assert.equal(metrics.netPayout, 7500)
  assert.equal(metrics.cogs, 2000)
  assert.equal(metrics.estimatedProfit, 5500)
})

test('leaves suggestedPrice null when SKU has no cost price instead of inventing 0', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'S1', sku: 'NOCOST', qty: '1', grossAmount: '200', netSalesAmount: '120' },
    ],
    payments: [],
    costs: [],
  })
  const row = metrics.products.find(r => r.sku === 'NOCOST')
  assert.ok(row)
  assert.equal(row.suggestedPrice, null)
})
