export function salesNumber(value) {
  if (value == null || String(value).trim() === '' || /^(-|na|n\/a)$/i.test(String(value).trim())) return null
  const text = String(value).trim()
  const negative = /^\(.*\)$/.test(text)
  const cleaned = text.replace(/[₹]/g, '').replace(/\b(?:rs|inr)\b\.?/gi, '').replace(/[(),\s]/g, '')
  const parsed = Number(cleaned.replace(/[^0-9.+-]/g, ''))
  return Number.isFinite(parsed) ? parsed * (negative ? -1 : 1) : null
}

export function salesDate(value, format = 'day-first') {
  if (value == null || String(value).trim() === '') return null
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000)
    return date.toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  const serial = Number(text)
  if (/^\d+(?:\.\d+)?$/.test(text) && serial > 20000 && serial < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10)
  }
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return validDate(+iso[1], +iso[2], +iso[3])
  const numeric = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/)
  if (numeric) {
    const a = +numeric[1], b = +numeric[2], year = +numeric[3] < 100 ? 2000 + +numeric[3] : +numeric[3]
    return format === 'month-first' ? validDate(year, a, b) : validDate(year, b, a)
  }
  const namedParts = text.match(/^(\d{1,2})\s+([a-z]{3,9})\s+(\d{4})$/i)
  if (namedParts) {
    const month = new Date(`${namedParts[2]} 1, 2000`).getMonth() + 1
    return validDate(Number(namedParts[3]), month, Number(namedParts[1]))
  }
  const parsedDate = new Date(text)
  return Number.isNaN(parsedDate.getTime()) ? null : parsedDate.toISOString().slice(0, 10)
}

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10) : null
}

export function normalizeAlias(value, aliases = {}) {
  const text = String(value || '').trim()
  if (!text) return ''
  const key = text.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ')
  const entry = Object.entries(aliases).find(([alias]) => alias.toLowerCase().replace(/[._-]+/g, ' ').replace(/\s+/g, ' ') === key)
  return entry?.[1] || text
}

export function normalizeSkuName(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
}

const TONNAGE_FACTORS = {
  "GEM'S GOLD Cold Pressed Groundnut oil 500.0 ml": 9.1,
  "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr": 9.1,
  "GEM'S GOLD Cold Pressed Groundnut oil Bottle 2.0 ltr": 1.82,
  "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr": 9.1,
  "GEM'S GOLD Dosa Spray 200.0 ml": 4.55,
  "Gem's Gold Groundnut Oil Reusable Spray 200.0 ml": 4.55,
  "N.t.h Gold Groundnut Oil Reusable Spray 200.0 ml": 4.55,
  "GEM'S GOLD Cold Pressed Groundnut oil Can 5.0 ltr": 4.55,
  "GEM'S GOLD Physically Refined Sunflower oil Can 5.0 ltr": 4.55,
  "GEM'S GOLD Cold Pressed Mustard oil Bottle 1.0 ltr": 9.1,
  "GEM'S GOLD Physically Refined Sunflower oil Bottle1.0 ltr": 9.1,
  "GEM'S GOLD Physically Refined Sunflower oil Bottle 1.0 ltr": 9.1,
  "GEM'S GOLD Nithyam Gopuram Lamp Oil Bottle 1.0 ltr": 9.1,
  "NTH Cold Pressed Extra Virgin Olive Oil Spray 200.0 ml": 4.55,
  "NTH Cold Pressed Extra Virgin Olive Oil Bottle 1.0 ltr": 9.1,
  "NTH Cold Pressed Extra Virgin Coconut Oil Spray 200.0 ml": 4.55,
  "NTH Cold Pressed Extra Virgin Coconut Oil Bottle 1.0 ltr": 9.1,
  "NTH Cold Pressed Groundnut Oil Spray 200.0 ml": 4.55,
  "GEM'S GOLD Cold Pressed Mustard oil Can 5.0 ltr": 4.55,
  "GEM'S GOLD Physically Refined Sunflower oil Pouch 1.0 ltr": 9.1,
  "N.t.h Extra Virgin Olive Oil(Bottle) 1 ltr": 9.1,
  "n.t.h Cold-Pressed Groundnut Oil Cooking Spray(Bottle) 200 ml": 4.55,
  "N.t.h Unrefined Cold Pressed Sesame Oil(Bottle) 1 ltr": 9.1,
  "n.t.h Cold Pressed Extra Virgin Olive Oil Spray(Bottle) 200 ml": 9.1,
  "n.t.h Cold Pressed Groundnut Oil(Bottle) 1 ltr": 9.1,
  "GEM'S GOLD Cold Pressed Sesame Oil 1.0 ltr": 9.1,
  "Gem's Gold smoke less Nithyam Puja Oil 1 Ltr": 9.1,
  "N.t.h Cold Pressed Virgin Coconut Oil 1 Ltr": 9.1,
  "N.t.h Cold Pressed Virgin Coconut Oil 250ml": 0.2275,
  "SUPREME HARVEST Cold Pressed Groundnut Oil 500.00 ml": 9.1,
  "SUPREME HARVEST Cold Pressed Sesame Oil 500.00 ml": 9.1,
  "SUPREME HARVEST Cold Pressed Sesame Oil (Gingelly) 1.00 ltr": 9.1,
}

function formulaTonnage(productName, quantityR, quantityU, mapped) {
  if (!String(productName || '').trim() || !mapped) return null
  const product = String(productName)
  const quantity = /2\.0 ltr|5\.0 ltr|250ml/.test(product) ? quantityR : quantityU
  return (quantity ?? 0) * (TONNAGE_FACTORS[product.trim()] ?? 0)
}

function rowHasContent(row) {
  return Object.entries(row || {}).some(([key, value]) => key !== '__sourceRow' && String(value ?? '').trim() !== '')
}

function mappedCell(row, header) {
  if (!header) return undefined
  if (Object.hasOwn(row || {}, header)) return row[header]
  const normalizedHeader = normalizeSkuName(header)
  const match = Object.keys(row || {}).find(key => normalizeSkuName(key) === normalizedHeader)
  return match ? row[match] : undefined
}

function hasMappedHeader(row, header) {
  if (!header) return false
  return Object.hasOwn(row || {}, header) || Object.keys(row || {}).some(key => normalizeSkuName(key) === normalizeSkuName(header))
}

function isRepeatedHeader(row, mapping) {
  return ['productCode', 'productName', 'date', 'units', 'grossValue', 'netSales'].some(key => {
    const header = mapping?.[key]
    if (!header) return false
    return String(row?.[header] || '').trim().toLowerCase() === String(header).trim().toLowerCase()
  })
}

function isTotalRow(row, mapping) {
  const code = String(row?.[mapping?.productCode] ?? row?.[mapping?.poId] ?? '').trim()
  const item = String(row?.[mapping?.productName] ?? '').trim()
  return !code && /^(grand\s+)?total(?:\s+sales)?$/i.test(item)
}

function sourceDate(row, source, mapping) {
  if (mapping.date) return salesDate(row[mapping.date], source.dateFormat)
  if (mapping.dateDay && mapping.dateMonth && mapping.dateYear) {
    const monthText = String(row[mapping.dateMonth] || '').trim()
    const monthName = new Date(`${monthText} 1, 2000`).getMonth()
    const month = /^\d{1,2}$/.test(monthText) ? Number(monthText) : Number.isNaN(monthName) ? 0 : monthName + 1
    return validDate(Number(row[mapping.dateYear]), month, Number(row[mapping.dateDay]))
  }
  return null
}

function internalSku(platform, code, name, skuMaster = {}) {
  const codeKey = `${platform}:${String(code || '').trim()}`
  const nameKey = normalizeSkuName(name)
  return skuMaster[codeKey] || skuMaster[nameKey] || (code ? `${platform}:${String(code).trim()}` : `name:${nameKey}`)
}

export function normalizeSalesSource(source, rows, mapping = source.mapping, { aliases = {}, skuMaster = {} } = {}) {
  const accepted = []
  const rejected = { blank: 0, repeatedHeader: 0, total: 0, missingDate: 0, missingItem: 0 }
  for (const raw of rows || []) {
    if (!rowHasContent(raw)) { rejected.blank++; continue }
    if (isRepeatedHeader(raw, mapping)) { rejected.repeatedHeader++; continue }
    const joined = Object.values(raw).join(' ').toLowerCase()
    const code = String(raw[mapping.productCode] ?? '').trim()
    const name = String(raw[mapping.productName] ?? '').trim()
    if (isTotalRow(raw, mapping) || (/\bgrand total\b|\btotal sales\b/.test(joined) && !code)) { rejected.total++; continue }
    const date = sourceDate(raw, source, mapping)
    if (!date) { rejected.missingDate++; continue }
    if (!code && !name) { rejected.missingItem++; continue }
    const platform = normalizeAlias(source.platform || raw[mapping.platform], aliases)
    const units = salesNumber(raw[mapping.units])
    const grossValue = salesNumber(raw[mapping.grossValue])
    const netSales = salesNumber(raw[mapping.netSales])
    accepted.push({
      platform,
      date,
      month: date.slice(0, 7),
      sku: internalSku(platform, code, name, skuMaster),
      itemCode: code,
      productName: name || code,
      category: String(raw[mapping.category] ?? '').trim(),
      city: String(raw[mapping.city] ?? '').trim(),
      state: String(raw[mapping.state] ?? '').trim(),
      units,
      grossValue,
      netSales,
    })
  }
  return { rows: accepted, rejected }
}

export function normalizeInventorySource(source, rows, mapping = source.mapping, { aliases = {}, skuMaster = {} } = {}) {
  const accepted = []
  let rejected = 0
  for (const raw of rows || []) {
    if (!rowHasContent(raw) || isRepeatedHeader(raw, mapping) || isTotalRow(raw, mapping)) { rejected++; continue }
    const code = String(raw[mapping.productCode] ?? '').trim()
    const name = String(raw[mapping.productName] ?? '').trim()
    if (!code && !name) { rejected++; continue }
    const platform = normalizeAlias(source.platform, aliases)
    accepted.push({
      platform,
      sku: internalSku(platform, code, name, skuMaster),
      productName: name || code,
      formulaProductName: name,
      itemCode: code,
      city: String(raw[mapping.city] ?? '').trim(),
      warehouse: String(raw[mapping.warehouse] ?? '').trim(),
      snapshotDate: salesDate(raw[mapping.snapshotDate], source.dateFormat),
      onHand: salesNumber(raw[mapping.onHand]),
      backendOnHand: salesNumber(raw[mapping.backendOnHand]),
      unsellable: salesNumber(raw[mapping.unsellable]),
      aged90: salesNumber(raw[mapping.aged90]),
      inTransit: salesNumber(raw[mapping.inTransit]),
      inventoryValue: salesNumber(raw[mapping.inventoryValue]),
      daysOnHand: salesNumber(raw[mapping.daysOnHand]),
      tonnageQtyR: salesNumber(mappedCell(raw, mapping.tonnageQtyR)),
      tonnageQtyU: salesNumber(mappedCell(raw, mapping.tonnageQtyU)),
      tonnageFormulaMapped: hasMappedHeader(raw, mapping.tonnageQtyR) && hasMappedHeader(raw, mapping.tonnageQtyU),
    })
  }
  return { rows: accepted, rejected }
}

export function normalizePoSource(source, rows, mapping = source.mapping, { aliases = {}, skuMaster = {} } = {}) {
  const accepted = []
  let rejected = 0
  for (const raw of rows || []) {
    if (!rowHasContent(raw) || isRepeatedHeader(raw, mapping) || isTotalRow(raw, mapping)) { rejected++; continue }
    const name = String(raw[mapping.productName] ?? '').trim()
    if (!name) { rejected++; continue }
    const platform = normalizeAlias(raw[mapping.platform], aliases)
    const code = String(raw[mapping.productCode] ?? '').trim()
    accepted.push({
      platform,
      sku: internalSku(platform, code, name, skuMaster),
      productName: name,
      date: salesDate(raw[mapping.date], source.dateFormat),
      city: String(raw[mapping.city] ?? '').trim(),
      poId: String(raw[mapping.poId] ?? '').trim(),
      status: String(raw[mapping.status] ?? '').trim(),
      poUnits: salesNumber(raw[mapping.poUnits]),
      deliveredUnits: salesNumber(raw[mapping.deliveredUnits]),
      unitCost: salesNumber(raw[mapping.unitCost]),
      poValue: salesNumber(raw[mapping.poValue]),
    })
  }
  return { rows: accepted, rejected }
}

export function autoDetectMapping(headers, kind) {
  const candidates = {
    sales: {
      productCode: ['asin', 'item code', 'sku', 'item id', 'skucode'], productName: ['item name', 'product name', 'sku title', 'product title'],
      date: ['date', 'ordered date', 'order date'], units: ['units sold', 'net units', 'gross units', 'qty sold', 'quantity'],
      grossValue: ['gmv', 'gross sales', 'invoice value', 'mrp sales'], netSales: ['final net', 'net sales', 'net'],
      city: ['city', 'city name'], state: ['state', 'state name'], category: ['category', 'subcategory'],
    },
    inventory: {
      productCode: ['asin', 'sku code', 'sku', 'item id'], productName: ['product title', 'sku description', 'item name'],
      snapshotDate: ['date', 'created at'], onHand: ['sellable on hand units', 'frontend inv qty', 'warehouse qty available'],
      inTransit: ['open purchase order quantity', 'open po quantity'], city: ['city'], warehouse: ['facility name', 'backend facility name'],
      tonnageQtyR: ['tonnage quantity r', 'quantity r', 'special tonnage quantity'],
      tonnageQtyU: ['tonnage quantity u', 'quantity u', 'default tonnage quantity'],
    },
    'purchase-orders': {
      productName: ['product', 'purchase products'], date: ['po released date', 'date'], platform: ['platform'],
      poId: ['po number'], poUnits: ['po qty'], deliveredUnits: ['delivered qty'], unitCost: ['unit cost'], poValue: ['po value with tax'],
    },
  }[kind] || {}
  const keyFor = header => String(header).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
  const result = {}
  for (const [field, names] of Object.entries(candidates)) {
    const header = headers.find(value => names.includes(keyFor(value)))
      || headers.find(value => names.some(name => keyFor(value).includes(name) || name.includes(keyFor(value))))
    if (header) result[field] = header
  }
  return result
}

function blankAggregate(row) {
  return row || { grossValue: 0, netSales: 0, units: 0, missingNetRows: 0, rows: 0 }
}

export function calculateSalesAnalytics({ sales = [], inventory = [], purchaseOrders = [], from = '', to = '', platform = 'All' } = {}) {
  const filteredSales = sales.filter(row => (!from || row.date >= from) && (!to || row.date <= to) && (platform === 'All' || row.platform === platform))
  const byPlatform = new Map(), byMonth = new Map(), bySku = new Map()
  for (const row of filteredSales) {
    const platformKey = row.platform
    const monthKey = `${row.month}|${row.platform}`
    const skuKey = `${row.platform}|${row.sku}`
    for (const [map, key] of [[byPlatform, platformKey], [byMonth, monthKey], [bySku, skuKey]]) {
      const agg = blankAggregate(map.get(key))
      agg.rows++
      agg.grossValue += row.grossValue ?? 0
      if (row.netSales == null) agg.missingNetRows++
      else agg.netSales += row.netSales
      if (row.units != null) agg.units += row.units
      if (map === byPlatform) agg.platform = row.platform
      if (map === byMonth) { agg.month = row.month; agg.platform = row.platform }
      if (map === bySku) {
        agg.platform = row.platform; agg.sku = row.sku; agg.productName = row.productName
        agg.itemCode = row.itemCode
        agg.productNames ||= new Set(); agg.productNames.add(row.productName)
        agg.cities ||= new Set(); if (row.city) agg.cities.add(row.city)
      }
      map.set(key, agg)
    }
  }
  const inventoryMap = new Map()
  const inventoryTotals = new Map()
  const latestSnapshotByPlatform = new Map()
  for (const row of inventory) {
    if (!row.snapshotDate) continue
    const current = latestSnapshotByPlatform.get(row.platform)
    if (!current || row.snapshotDate > current) latestSnapshotByPlatform.set(row.platform, row.snapshotDate)
  }
  const currentInventory = inventory.filter(row => (platform === 'All' || row.platform === platform)
    && (!row.snapshotDate || !latestSnapshotByPlatform.has(row.platform) || row.snapshotDate === latestSnapshotByPlatform.get(row.platform)))
  for (const row of currentInventory) {
    const key = `${row.platform}|${row.sku}`
    const agg = inventoryMap.get(key) || { onHand: 0, onHandRows: 0, inTransit: 0, inTransitRows: 0, value: 0, valueRows: 0, rows: 0, lastSnapshot: '' }
    if (row.onHand != null) { agg.onHand += row.onHand; agg.onHandRows++ }
    if (row.inTransit != null) { agg.inTransit += row.inTransit; agg.inTransitRows++ }
    if (row.inventoryValue != null) { agg.value += row.inventoryValue; agg.valueRows++ }
    agg.rows++
    if (row.snapshotDate && (!agg.lastSnapshot || row.snapshotDate > agg.lastSnapshot)) agg.lastSnapshot = row.snapshotDate
    inventoryMap.set(key, agg)
    const p = inventoryTotals.get(row.platform) || { onHand: 0, onHandRows: 0, inTransit: 0, inTransitRows: 0, value: 0, valueRows: 0, records: 0 }
    if (row.onHand != null) { p.onHand += row.onHand; p.onHandRows++ }
    if (row.inTransit != null) { p.inTransit += row.inTransit; p.inTransitRows++ }
    if (row.inventoryValue != null) { p.value += row.inventoryValue; p.valueRows++ }
    p.records++
    inventoryTotals.set(row.platform, p)
  }
  const poMap = new Map(), poNameMap = new Map(), poTotals = new Map()
  for (const row of purchaseOrders.filter(item => platform === 'All' || item.platform === platform)) {
    const key = `${row.platform}|${row.sku}`
    const closed = /cancel|reject|rto|closed/i.test(row.status || '')
    const openUnits = closed ? 0 : Math.max(0, (row.poUnits || 0) - (row.deliveredUnits || 0))
    const addPoRow = agg => {
      if (row.poUnits != null && row.deliveredUnits != null) { agg.openUnits += openUnits; agg.openRows++ }
      if (row.poUnits != null) agg.poUnits += row.poUnits
      if (row.deliveredUnits != null) agg.deliveredUnits += row.deliveredUnits
      if (row.unitCost != null) agg.unitCost = row.unitCost
      return agg
    }
    poMap.set(key, addPoRow(poMap.get(key) || { openUnits: 0, openRows: 0, poUnits: 0, deliveredUnits: 0, unitCost: null }))
    // Master PO_Data has product descriptions but no ASIN/item-code field.
    // Match exact normalized product names as a fallback for code-keyed sales rows.
    const nameKey = `${row.platform}|${normalizeSkuName(row.productName)}`
    if (normalizeSkuName(row.productName)) {
      poNameMap.set(nameKey, addPoRow(poNameMap.get(nameKey) || { openUnits: 0, openRows: 0, poUnits: 0, deliveredUnits: 0, unitCost: null }))
    }
    const p = poTotals.get(row.platform) || { openUnits: 0, openRows: 0, poCount: 0, poValue: 0 }
    if (row.poUnits != null && row.deliveredUnits != null) { p.openUnits += openUnits; p.openRows++ }
    p.poCount += row.poId ? 1 : 0; p.poValue += row.poValue || 0
    poTotals.set(row.platform, p)
  }
  const invoiceByMonth = new Map([...byMonth.values()].map(row => [`${row.platform}|${row.month}`, row.grossValue]))
  const poCostsByKey = new Map()
  for (const po of purchaseOrders) {
    if (po.unitCost == null) continue
    for (const key of [`${po.platform}|${po.sku}`, `${po.platform}|name:${normalizeSkuName(po.productName)}`]) {
      const rows = poCostsByKey.get(key) || []
      rows.push(po)
      poCostsByKey.set(key, rows)
    }
  }
  for (const rows of poCostsByKey.values()) rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
  const costForInventory = row => {
    const keys = [`${row.platform}|${row.sku}`, `${row.platform}|name:${normalizeSkuName(row.productName)}`]
    for (const key of keys) {
      const match = (poCostsByKey.get(key) || []).find(po => !po.date || po.date <= row.snapshotDate)
      if (match) return match.unitCost
    }
    return null
  }
  const latestInventorySnapshotByMonth = new Map()
  for (const row of inventory) {
    if (!row.snapshotDate || (platform !== 'All' && row.platform !== platform)) continue
    const month = row.snapshotDate.slice(0, 7)
    if ((from && month < from.slice(0, 7)) || (to && month > to.slice(0, 7))) continue
    const key = `${row.platform}|${month}`
    const current = latestInventorySnapshotByMonth.get(key)
    if (!current || row.snapshotDate > current) latestInventorySnapshotByMonth.set(key, row.snapshotDate)
  }
  const monthlyInventoryMap = new Map()
  for (const row of inventory) {
    if (!row.snapshotDate || (platform !== 'All' && row.platform !== platform)) continue
    const month = row.snapshotDate.slice(0, 7)
    if ((from && month < from.slice(0, 7)) || (to && month > to.slice(0, 7))) continue
    const key = `${row.platform}|${month}`
    if (row.snapshotDate !== latestInventorySnapshotByMonth.get(key)) continue
    const agg = monthlyInventoryMap.get(key) || { platform: row.platform, month, snapshotDate: row.snapshotDate, rows: 0, tonnageValue: 0, tonnageRows: 0, onHand: 0, onHandRows: 0, inventoryValue: 0, inventoryValueRows: 0, gemCostValue: 0, costRows: 0 }
    agg.rows++
    const tonnageRow = formulaTonnage(row.formulaProductName, row.tonnageQtyR, row.tonnageQtyU, row.tonnageFormulaMapped)
    if (tonnageRow != null) { agg.tonnageValue += tonnageRow; agg.tonnageRows++ }
    if (row.onHand != null) {
      agg.onHand += row.onHand
      agg.onHandRows++
      const unitCost = costForInventory(row)
      if (unitCost != null) { agg.gemCostValue += row.onHand * unitCost; agg.costRows++ }
    }
    if (row.inventoryValue != null) { agg.inventoryValue += row.inventoryValue; agg.inventoryValueRows++ }
    monthlyInventoryMap.set(key, agg)
  }
  const monthlyInventory = [...monthlyInventoryMap.values()].map(row => ({
    ...row,
    invoiceValue: invoiceByMonth.get(`${row.platform}|${row.month}`) ?? null,
    onHand: row.onHandRows ? row.onHand : null,
    tonnage: row.rows && row.tonnageRows === row.rows ? row.tonnageValue : null,
    inventoryValue: row.inventoryValueRows ? row.inventoryValue : null,
    gemCostValue: row.onHandRows && row.costRows === row.onHandRows ? row.gemCostValue : null,
    tonnageCoverage: row.rows ? row.tonnageRows / row.rows : 0,
    costCoverage: row.onHandRows ? row.costRows / row.onHandRows : 0,
  })).sort((a, b) => a.month.localeCompare(b.month) || a.platform.localeCompare(b.platform))
  const months = [...new Set(filteredSales.map(row => row.month))].sort()
  const latestMonth = months.at(-1), previousMonth = months.at(-2)
  const latestByPlatform = new Map([...byMonth.values()].filter(row => row.month === latestMonth).map(row => [row.platform, row]))
  const previousByPlatform = new Map([...byMonth.values()].filter(row => row.month === previousMonth).map(row => [row.platform, row]))
  const platforms = [...byPlatform.values()].map(row => {
    const current = latestByPlatform.get(row.platform)
    const previous = previousByPlatform.get(row.platform)
    const inventoryRow = inventoryTotals.get(row.platform)
    const poRow = poTotals.get(row.platform)
    return { ...row, asp: row.units ? row.netSales / row.units : null,
      latestMonth, latestMonthNet: current?.netSales ?? null, previousMonthNet: previous?.netSales ?? null,
      momGrowth: previous?.netSales && current?.netSales != null ? (current.netSales - previous.netSales) / previous.netSales : null,
      inventory: inventoryRow ? { ...inventoryRow, onHand: inventoryRow.onHandRows ? inventoryRow.onHand : null, value: inventoryRow.valueRows ? inventoryRow.value : null } : null,
      po: poRow ? { ...poRow, openUnits: poRow.openRows ? poRow.openUnits : null } : null }
  }).sort((a, b) => b.netSales - a.netSales)
  const skuPerformance = [...bySku.values()].map(row => {
    const key = `${row.platform}|${row.sku}`
    const inventoryRow = inventoryMap.get(key)
    const namePo = poNameMap.get(`${row.platform}|${normalizeSkuName(row.productName)}`)
    const skuPo = poMap.get(key)
    const matchedPo = skuPo || namePo
    return { ...row, asp: row.units ? row.netSales / row.units : null, cities: [...(row.cities || [])].join(', '),
      inventory: inventoryRow ? { ...inventoryRow, onHand: inventoryRow.onHandRows ? inventoryRow.onHand : null, inTransit: inventoryRow.inTransitRows ? inventoryRow.inTransit : null, value: inventoryRow.valueRows ? inventoryRow.value : null } : null,
      po: matchedPo ? { ...matchedPo, openUnits: matchedPo.openRows ? matchedPo.openUnits : null } : null }
  }).sort((a, b) => b.netSales - a.netSales)
  return {
    filteredSales,
    total: { netSales: filteredSales.reduce((sum, row) => sum + (row.netSales || 0), 0), grossValue: filteredSales.reduce((sum, row) => sum + (row.grossValue || 0), 0), units: filteredSales.reduce((sum, row) => sum + (row.units || 0), 0), missingNetRows: filteredSales.filter(row => row.netSales == null).length },
    platforms,
    months,
    byMonth: [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month) || a.platform.localeCompare(b.platform)),
    skuPerformance,
    inventoryTotals: [...inventoryTotals.entries()].map(([platform, values]) => ({ platform, ...values, onHand: values.onHandRows ? values.onHand : null, inTransit: values.inTransitRows ? values.inTransit : null, value: values.valueRows ? values.value : null })),
    monthlyInventory,
    poTotals: [...poTotals.entries()].map(([platform, values]) => ({ platform, ...values, openUnits: values.openRows ? values.openUnits : null })),
  }
}
