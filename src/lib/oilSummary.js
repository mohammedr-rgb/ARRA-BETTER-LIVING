import { num } from './utils.js'

export const OIL_CATEGORIES = [
  'Groundnut Oil',
  'Sunflower Oil',
  'Sesame (Gingelly) Oil',
  'Mustard Oil',
  'Olive Oil',
  'Coconut Oil',
  'Nithyam Puja Oil',
]

// Match specific non-groundnut oils before brand-level Groundnut defaults (e.g. "GEM'S GOLD ... Mustard" stays Mustard)
const OIL_MATCHERS = [
  { category: 'Sunflower Oil', pattern: /\bsunflower\b/i },
  { category: 'Sesame (Gingelly) Oil', pattern: /\bsesame\b|\bgingelly\b/i },
  { category: 'Mustard Oil', pattern: /\bmustard\b/i },
  { category: 'Olive Oil', pattern: /\bolive\b/i },
  { category: 'Coconut Oil', pattern: /\bcoconut\b/i },
  { category: 'Nithyam Puja Oil', pattern: /\bnithyam\b|\bpuja\b/i },
  { category: 'Groundnut Oil', pattern: /\bgroundnut\b|\bdosa\s*spray\b/i },
]

const DISPATCHED_STATUSES = new Set(['delivered', 'in-transit', 'in transit', 'dispatched'])
const PENDING_STATUSES = new Set(['pending for dispatch', 'pending for schedule', 'ready for dispatch'])

export function classifyOilCategory(productName = '') {
  const clean = String(productName ?? '').trim()
  if (!clean) return 'Other SKUs'
  for (const { category, pattern } of OIL_MATCHERS) {
    if (pattern.test(clean)) return category
  }
  return 'Other SKUs'
}

export function buildOilDispatchSummary(rows = [], { statusScope = 'all_active' } = {}) {
  const buckets = new Map()
  for (const cat of [...OIL_CATEGORIES, 'Other SKUs']) {
    buckets.set(cat, {
      oilCategory: cat,
      variants: new Map(),
      dispatchedPos: new Set(),
      pendingPos: new Set(),
      allPos: new Set(),
      dispatchedQty: 0,
      dispatchedBoxes: 0,
      dispatchedTonnage: 0,
      pendingQty: 0,
      pendingBoxes: 0,
      pendingTonnage: 0,
      qty: 0,
      boxes: 0,
      tonnage: 0,
      value: 0,
    })
  }

  for (const r of rows || []) {
    const product = String(r['Product'] ?? '').trim()
    if (!product) continue
    const statusNorm = String(r['Status'] ?? '').trim().toLowerCase()
    const isDispatched = DISPATCHED_STATUSES.has(statusNorm)
    const isPending = PENDING_STATUSES.has(statusNorm)
    if (statusScope === 'dispatched' && !isDispatched) continue
    if (statusScope === 'pending' && !isPending) continue
    if (statusScope === 'all_active' && !isDispatched && !isPending) continue
    // statusScope === 'all' includes every Master PO row regardless of status

    const cat = classifyOilCategory(product)
    const entry = buckets.get(cat)
    const qty = num(r['PO Qty'])
    const boxes = num(r['Box Count'])
    const tonnage = num(r['Tonnage'])
    const val = num(r['PO Value with Tax'])
    const po = String(r['PO Number'] ?? '').trim()

    entry.qty += qty
    entry.boxes += boxes
    entry.tonnage += tonnage
    entry.value += val
    if (po) entry.allPos.add(po)

    if (isDispatched) {
      if (po) entry.dispatchedPos.add(po)
      entry.dispatchedQty += qty
      entry.dispatchedBoxes += boxes
      entry.dispatchedTonnage += tonnage
    } else if (isPending) {
      if (po) entry.pendingPos.add(po)
      entry.pendingQty += qty
      entry.pendingBoxes += boxes
      entry.pendingTonnage += tonnage
    }

    const vKey = product
    if (!entry.variants.has(vKey)) {
      entry.variants.set(vKey, {
        product,
        dispatchedQty: 0,
        dispatchedBoxes: 0,
        dispatchedTonnage: 0,
        pendingQty: 0,
        pendingBoxes: 0,
        pendingTonnage: 0,
        qty: 0,
        boxes: 0,
        tonnage: 0,
      })
    }
    const v = entry.variants.get(vKey)
    v.qty += qty
    v.boxes += boxes
    v.tonnage += tonnage
    if (isDispatched) {
      v.dispatchedQty += qty
      v.dispatchedBoxes += boxes
      v.dispatchedTonnage += tonnage
    } else if (isPending) {
      v.pendingQty += qty
      v.pendingBoxes += boxes
      v.pendingTonnage += tonnage
    }
  }

  const grandTonnage = [...buckets.values()].reduce((s, b) => s + b.tonnage, 0)

  const summaryRows = [...buckets.values()]
    .filter(b => b.oilCategory !== 'Other SKUs' || b.qty > 0 || b.tonnage > 0 || b.variants.size > 0)
    .map(b => ({
      oilCategory: b.oilCategory,
      variantCount: b.variants.size,
      variants: [...b.variants.values()].sort((a, x) => x.tonnage - a.tonnage),
      dispatchedPoCount: b.dispatchedPos.size,
      pendingPoCount: b.pendingPos.size,
      totalPoCount: b.allPos.size,
      dispatchedQty: b.dispatchedQty,
      dispatchedBoxes: b.dispatchedBoxes,
      dispatchedTonnage: b.dispatchedTonnage,
      pendingQty: b.pendingQty,
      pendingBoxes: b.pendingBoxes,
      pendingTonnage: b.pendingTonnage,
      qty: b.qty,
      boxes: b.boxes,
      tonnage: b.tonnage,
      tonnageSharePct: grandTonnage > 0 ? (b.tonnage / grandTonnage) * 100 : 0,
    }))
    .sort((a, b) => b.tonnage - a.tonnage || a.oilCategory.localeCompare(b.oilCategory))

  const totals = summaryRows.reduce((acc, r) => ({
    dispatchedQty: acc.dispatchedQty + r.dispatchedQty,
    dispatchedBoxes: acc.dispatchedBoxes + r.dispatchedBoxes,
    dispatchedTonnage: acc.dispatchedTonnage + r.dispatchedTonnage,
    pendingQty: acc.pendingQty + r.pendingQty,
    pendingBoxes: acc.pendingBoxes + r.pendingBoxes,
    pendingTonnage: acc.pendingTonnage + r.pendingTonnage,
    qty: acc.qty + r.qty,
    boxes: acc.boxes + r.boxes,
    tonnage: acc.tonnage + r.tonnage,
  }), {
    dispatchedQty: 0,
    dispatchedBoxes: 0,
    dispatchedTonnage: 0,
    pendingQty: 0,
    pendingBoxes: 0,
    pendingTonnage: 0,
    qty: 0,
    boxes: 0,
    tonnage: 0,
  })

  return { rows: summaryRows, totals }
}
