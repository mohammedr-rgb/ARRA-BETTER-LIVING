export function parseMoneyPaise(value) {
  if (value == null || String(value).trim() === '' || /^(-|na)$/i.test(String(value).trim())) return null
  let text = String(value).trim()
  const negative = /^\(.*\)$/.test(text)
  text = text.replace(/[()]/g, '').replace(/^[^0-9+-]*/, '').replace(/[^0-9.-]/g, '')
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
  const orderIds = new Set()
  const statusesByOrder = new Map()
  const linesByKey = new Map()
  const linesByOrder = new Map()
  const orderByItemId = new Map()
  const netAmountsByOrder = new Map()
  orders.forEach((order, index) => {
    const orderId = field(order, 'orderId') || field(order, 'orderItemId')
    if (orderId) {
      orderIds.add(orderId)
      orderByItemId.set(orderId, orderId)
      const mappedItemId = field(order, 'orderItemId')
      if (mappedItemId) orderByItemId.set(mappedItemId, orderId)
      if (!statusesByOrder.has(orderId)) statusesByOrder.set(orderId, new Set())
      const status = field(order, 'status').toLowerCase()
      if (status) statusesByOrder.get(orderId).add(status)
      const netAmount = parseMoneyPaise(order.netSalesAmount)
      if (netAmount != null) {
        if (!netAmountsByOrder.has(orderId)) netAmountsByOrder.set(orderId, new Set())
        netAmountsByOrder.get(orderId).add(netAmount)
      }
    }
    const itemId = field(order, 'orderItemId')
    const sku = field(order, 'sku')
    const productName = field(order, 'productName')
    const lineKey = itemId || [orderId, sku || productName].filter(Boolean).join('|') || `row-${index}`
    if (linesByKey.has(lineKey)) return
    const line = { ...order, orderId, sku }
    linesByKey.set(lineKey, line)
    if (!linesByOrder.has(orderId)) linesByOrder.set(orderId, [])
    linesByOrder.get(orderId).push(line)
  })
  const costBySku = new Map(costs.filter(row => field(row, 'sku')).map(row => [field(row, 'sku').toLowerCase(), row]))
  // Main Data's Net Amount is the authoritative net-payable value. Restrict
  // cost/profit to shipments present in Payment Data, and count the net amount
  // once per shipment. Payment Data's disbursement amount repeats at line level.
  const payableOrderIds = new Set(payments.map(row => field(row, 'orderItemId')).filter(Boolean).map(id => orderByItemId.get(id) || id))
  const payoutByOrder = new Map([...netAmountsByOrder]
    .filter(([id]) => payableOrderIds.has(id))
    .map(([id, amounts]) => [id, [...amounts].reduce((sum, amount) => sum + amount, 0)]))
  const statusCounts = {}
  const skuMap = new Map()
  let gmv = 0, netSales = 0, netSalesConflicts = 0, missingNetSales = 0, cogs = 0, packaging = 0, missingCostUnits = 0, delivered = 0, deliveredGmv = 0, deliveredPayout = 0
  for (const id of orderIds) {
    const statuses = statusesByOrder.get(id) || new Set()
    const status = statuses.size === 1 ? [...statuses][0] : (statuses.size ? 'mixed' : 'unknown')
    statusCounts[status] = (statusCounts[status] || 0) + 1
    if (status === 'delivered') delivered += 1
  }
  for (const id of payableOrderIds) {
    const netAmounts = netAmountsByOrder.get(id) || new Set()
    if (!netAmounts.size) missingNetSales += 1
    else {
      netSales += [...netAmounts].reduce((sum, amount) => sum + amount, 0)
      if (netAmounts.size > 1) netSalesConflicts += 1
    }
  }
  for (const [orderId, lines] of linesByOrder) {
    const orderGross = lines.reduce((sum, order) => {
      const rawGross = parseMoneyPaise(order.grossAmount)
      return sum + (rawGross == null ? money(order, 'sellingPrice') * parseQuantity(order.qty) : rawGross)
    }, 0)
    const orderPayout = payoutByOrder.get(orderId) || 0
    const shareByLine = lines.map(order => {
      const rawGross = parseMoneyPaise(order.grossAmount)
      return rawGross == null ? money(order, 'sellingPrice') * parseQuantity(order.qty) : rawGross
    })
    gmv += orderGross
    lines.forEach((order, index) => {
      const lineQty = parseQuantity(order.qty)
      const gross = shareByLine[index]
      const sku = field(order, 'sku')
      const cost = costBySku.get(sku.toLowerCase())
      const lineMrp = parseMoneyPaise(order.mrp) || 0
      const unitCost = parseMoneyPaise(cost?.costPrice)
      const lineCost = unitCost == null ? 0 : unitCost * lineQty
      const linePackaging = parseMoneyPaise(cost?.packagingCost) || 0
      const payable = payoutByOrder.has(orderId)
      if (payable && unitCost == null) missingCostUnits += lineQty
      else if (payable) cogs += lineCost
      if (payable) packaging += linePackaging * lineQty
      const payoutShare = payable ? (orderGross ? Math.round(orderPayout * gross / orderGross) : Math.round(orderPayout / lines.length)) : 0
      const productName = field(order, 'productName') || sku || 'Unmapped'
      const productKey = productName.toLowerCase()
      const product = skuMap.get(productKey) || { sku: sku || 'Unmapped', productName, units: 0, payableUnits: 0, costedUnits: 0, orders: new Set(), deliveredOrders: new Set(), mrp: 0, gmv: 0, cost: 0, packaging: 0, payout: 0 }
      product.units += lineQty
      if (orderId) {
        product.orders.add(orderId)
        if (field(order, 'status').toLowerCase() === 'delivered') product.deliveredOrders.add(orderId)
      }
      if (payable) {
        product.payableUnits += lineQty
        if (unitCost != null) product.costedUnits += lineQty
      }
      product.mrp = Math.max(product.mrp, lineMrp)
      if (payable && field(order, 'status').toLowerCase() === 'delivered' && gross > 0 && payoutShare > 0) {
        product.deliveredGmv = (product.deliveredGmv || 0) + gross
        product.deliveredPayout = (product.deliveredPayout || 0) + payoutShare
        deliveredGmv += gross
        deliveredPayout += payoutShare
      }
      product.gmv += gross; product.cost += payable ? lineCost : 0; product.packaging += payable ? linePackaging * lineQty : 0; product.payout += payoutShare
      skuMap.set(productKey, product)
    })
  }
  const netPayout = netSales
  const fees = payments.reduce((sum, row) => sum + ['commission', 'fixedFee', 'collectionFee', 'shippingFee', 'reverseShippingFee', 'gstOnFees', 'tcs', 'tds'].reduce((n, key) => n + money(row, key), 0), 0)
  const unmatchedPayments = payments.filter(row => field(row, 'orderItemId') && !orderByItemId.has(field(row, 'orderItemId'))).length
  const deliveredRetention = deliveredGmv > 0 ? deliveredPayout / deliveredGmv : null
  const products = [...skuMap.values()].map(row => {
    const estimatedProfit = row.payout - row.cost - row.packaging
    const retention = row.deliveredGmv > 0 ? row.deliveredPayout / row.deliveredGmv : deliveredRetention
    const currentUnitCost = row.costedUnits > 0 ? row.cost / row.costedUnits : null
    const packagingPerUnit = row.payableUnits > 0 ? row.packaging / row.payableUnits : 0
    const targetPrice = currentUnitCost == null || !(retention > 0) ? null : Math.ceil(((currentUnitCost + packagingPerUnit) * 1.05 / retention) / 100) * 100
    const priceCappedByMrp = targetPrice != null && row.mrp > 0 && targetPrice > row.mrp
    const suggestedPrice = targetPrice == null ? null : (row.mrp > 0 ? Math.min(targetPrice, row.mrp) : targetPrice)
    return { ...row, orders: row.orders.size, delivered: row.deliveredOrders.size, suggestedPrice, priceCappedByMrp, estimatedProfit }
  }).sort((a, b) => b.gmv - a.gmv)
  return { orderCount: orderIds.size, itemCount: linesByKey.size, delivered, deliveryRate: orderIds.size ? delivered / orderIds.size : null, gmv, netSales, netSalesConflicts, missingNetSales, cogs, packaging, fees, netPayout, estimatedProfit: netPayout - cogs - packaging, missingCostUnits, unmatchedPayments, statusCounts, products }
}

export function formatINR(paise) {
  if (paise == null || !Number.isFinite(paise)) return '\u2014'
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100)
}
