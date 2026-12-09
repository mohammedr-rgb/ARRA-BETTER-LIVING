export function parseMoneyPaise(value) {
  if (value == null || String(value).trim() === '' || /^(-|na)$/i.test(String(value).trim())) return null
  let text = String(value).trim().replace(/[₹,\s]|Rs\.?/gi, '')
  const negative = /^\(.*\)$/.test(text)
  text = text.replace(/[()]/g, '')
  const amount = Number(text)
  return Number.isFinite(amount) ? Math.round(amount * 100) * (negative ? -1 : 1) : null
}

export function parseQuantity(value) {
  if (value == null || String(value).trim() === '') return 0
  const number = Number(String(value).replace(/,/g, '').trim())
  return Number.isFinite(number) ? number : 0
}

export function parseSheetDate(value, dayFirst = true) {
  if (value == null || value === '') return null
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const text = String(value).trim()
  let match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/)
  if (match) {
    const a = Number(match[1]), b = Number(match[2]), year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3])
    const day = dayFirst ? a : b, month = dayFirst ? b : a
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null
  }
  match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function normalizeRows(rows, mapping) {
  return (rows || []).map(raw => Object.fromEntries(Object.entries(mapping || {}).map(([canonical, header]) => [canonical, raw[header] ?? ''])))
}

const field = (row, key) => String(row?.[key] ?? '').trim()
const money = (row, key) => parseMoneyPaise(row?.[key]) ?? 0

export function calculateJioMartMetrics({ orders = [], payments = [], costs = [] }) {
  const orderMap = new Map()
  for (const order of orders) {
    const key = field(order, 'orderItemId') || field(order, 'orderId')
    if (key && !orderMap.has(key)) orderMap.set(key, order)
  }
  const costBySku = new Map(costs.filter(row => field(row, 'sku')).map(row => [field(row, 'sku').toLowerCase(), row]))
  const paymentByItem = new Map()
  for (const payment of payments) {
    const key = field(payment, 'orderItemId')
    if (!key) continue
    if (!paymentByItem.has(key)) paymentByItem.set(key, [])
    paymentByItem.get(key).push(payment)
  }
  const statusCounts = {}
  const skuMap = new Map()
  let gmv = 0, cogs = 0, packaging = 0, missingCostUnits = 0, delivered = 0
  const seenOrderIds = new Set()
  for (const order of orderMap.values()) {
    const id = field(order, 'orderId') || field(order, 'orderItemId')
    if (id) seenOrderIds.add(id)
    const status = field(order, 'status').toLowerCase() || 'unknown'
    statusCounts[status] = (statusCounts[status] || 0) + 1
    if (status === 'delivered') delivered += 1
    const qty = parseQuantity(order.qty)
    const gross = money(order, 'sellingPrice') * qty
    gmv += gross
    const sku = field(order, 'sku')
    const cost = costBySku.get(sku.toLowerCase())
    if (!cost || parseMoneyPaise(cost.costPrice) == null) missingCostUnits += qty
    else cogs += (parseMoneyPaise(cost.costPrice) || 0) * qty
    if (cost) packaging += (parseMoneyPaise(cost.packagingCost) || 0) * qty
    const itemKey = field(order, 'orderItemId')
    const orderPayments = paymentByItem.get(itemKey) || []
    const payout = orderPayments.reduce((sum, row) => sum + money(row, 'netPayout'), 0)
    const fee = orderPayments.reduce((sum, row) => sum + ['commission', 'fixedFee', 'collectionFee', 'shippingFee', 'reverseShippingFee', 'gstOnFees', 'tcs', 'tds'].reduce((n, key) => n + money(row, key), 0), 0)
    const product = skuMap.get(sku) || { sku: sku || 'Unmapped', units: 0, orders: 0, gmv: 0, cost: 0, payout: 0, fees: 0 }
    product.units += qty; product.orders += 1; product.gmv += gross; product.cost += cost ? (parseMoneyPaise(cost.costPrice) || 0) * qty : 0; product.payout += payout; product.fees += fee
    skuMap.set(sku, product)
  }
  const netPayout = payments.reduce((sum, row) => sum + money(row, 'netPayout'), 0)
  const fees = payments.reduce((sum, row) => sum + ['commission', 'fixedFee', 'collectionFee', 'shippingFee', 'reverseShippingFee', 'gstOnFees', 'tcs', 'tds'].reduce((n, key) => n + money(row, key), 0), 0)
  const unmatchedPayments = payments.filter(row => field(row, 'orderItemId') && !orderMap.has(field(row, 'orderItemId'))).length
  const products = [...skuMap.values()].map(row => ({ ...row, estimatedProfit: row.payout - row.cost })).sort((a, b) => b.gmv - a.gmv)
  return { orderCount: seenOrderIds.size, itemCount: orderMap.size, delivered, deliveryRate: orderMap.size ? delivered / orderMap.size : null, gmv, cogs, packaging, fees, netPayout, estimatedProfit: netPayout - cogs - packaging, missingCostUnits, unmatchedPayments, statusCounts, products }
}

export function formatINR(paise) {
  if (paise == null || !Number.isFinite(paise)) return '—'
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100)
}
