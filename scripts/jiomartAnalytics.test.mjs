import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateJioMartMetrics, parseMoneyPaise, parseSheetDate } from '../src/lib/jiomartAnalytics.js'

test('parses currency strings and parentheses as negative values in paise', () => {
  assert.equal(parseMoneyPaise('₹1,234.56'), 123456)
  assert.equal(parseMoneyPaise('(Rs. 24.50)'), -2450)
  assert.equal(parseMoneyPaise('NA'), null)
})

test('parses Indian day-first dates and Google Sheets serial dates', () => {
  assert.equal(parseSheetDate('12/03/2025').toISOString().slice(0, 10), '2025-03-12')
  assert.equal(parseSheetDate(45728).toISOString().slice(0, 10), '2025-03-12')
})

test('recomputes order metrics from mapped raw columns and reports missing joins/costs', () => {
  const metrics = calculateJioMartMetrics({
    orders: [
      { orderId: 'O1', orderItemId: 'I1', sku: 'SKU1', qty: '2', sellingPrice: '100', status: 'Delivered' },
      { orderId: 'O2', orderItemId: 'I2', sku: 'SKU2', qty: '1', sellingPrice: '50', status: 'Cancelled' },
    ],
    payments: [{ orderItemId: 'I1', netPayout: '180', commission: '10' }, { orderItemId: 'IX', netPayout: '20' }],
    costs: [{ sku: 'SKU1', costPrice: '40', packagingCost: '2' }],
  })
  assert.equal(metrics.orderCount, 2)
  assert.equal(metrics.gmv, 25000)
  assert.equal(metrics.netPayout, 20000)
  assert.equal(metrics.cogs, 8000)
  assert.equal(metrics.missingCostUnits, 1)
  assert.equal(metrics.unmatchedPayments, 1)
})
