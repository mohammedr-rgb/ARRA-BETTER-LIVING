import { useState, useMemo, useCallback, Fragment } from 'react'
import { num, uniqueByPO, sumField, csvEscape, parseMMDDDate, MONTH_NAMES } from '../lib/utils'
import { TooltipRow, StatCard, CSVButton } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { PONumberLink } from '../components/PONumberLink'
import { buildRTRiskContext, calculateRTRisk, getRiskLevel } from '../lib/rtrisk'
import { boxTypeForLocation } from '../lib/v2/demandPlanning'
import { buildOilDispatchSummary } from '../lib/oilSummary'
import { buildLiveStockCoverLookup, getRowLiveStockCover, summarizePOStockCover } from '../lib/liveStockCover'
import { buildLogisticsAnalytics } from '../lib/logisticsService'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import {
  SWIGGY_TAG_ALL,
  SWIGGY_TAG_SUPREME,
  SWIGGY_TAG_BAU,
  SWIGGY_TAG_MIXED,
  SWIGGY_PRODUCT_FILTER_OPTIONS,
  isSwiggyPlatform,
  getLineProductTag,
  getPOProductTag,
  matchesSwiggyProductTag,
} from '../lib/dispatchBrandTag'

const TRANSPORTER_COLORS = {
  'Rivigo Courier': '#f97316',
  'CXL Logistics': '#3b82f6',
  LCC: '#a855f7',
  'Pon Pure Logistics': '#22c55e',
  'Own Vehicle': '#14b8a6',
}

function getBoxType(row) {
  return boxTypeForLocation({
    platform: row['Platform'] || '',
    city: row['City'] ?? row['City '] ?? row['CITY'] ?? '',
    state: row['State'] ?? '',
    facilityName: row['FacilityName'] || '',
  })
}

const PRIORITY_STYLE = {
  0: { label: 'Critical', color: '#dc2626' },
  1: { label: 'High', color: '#ef4444' },
  2: { label: 'Medium', color: '#eab308' },
  3: { label: 'Low', color: '#22c55e' },
  4: { label: '—', color: '#64748b' },
}

function priorityFor(row) {
  const d = parseMMDDDate(row['Appointment Date(MM-DD-YYYY)'])
  if (!d) return { rank: 4, label: '—' }
  const today = new Date()
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const days = Math.floor((d - base) / 86400000)
  if (days < 0) return { rank: 0, label: 'Critical' }
  if (days <= 7) return { rank: 1, label: 'High' }
  if (days <= 14) return { rank: 2, label: 'Medium' }
  return { rank: 3, label: 'Low' }
}

function productionAlertFor(row, today = new Date()) {
  const expiry = parseMMDDDate(row['Expiry Date(MM-DD-YYYY)'])
  const appointment = parseMMDDDate(row['Appointment Date(MM-DD-YYYY)'])
  const targetDate = [expiry, appointment].filter(Boolean).sort((a, b) => a - b)[0]
  if (!targetDate) return { targetDate: null, startBy: null, daysUntilStart: null, alert: 'Date missing', rank: 3 }

  const startBy = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate() - 5)
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const daysUntilStart = Math.round((startBy - todayStart) / 86400000)
  if (daysUntilStart < 0) return { targetDate, startBy, daysUntilStart, alert: 'Production overdue', rank: 0 }
  if (daysUntilStart <= 2) return { targetDate, startBy, daysUntilStart, alert: 'Start production now', rank: 1 }
  return { targetDate, startBy, daysUntilStart, alert: 'On track', rank: 2 }
}

function formatDate(date) {
  return date ? date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
}

function ProductionAlertPill({ alert }) {
  const colors = {
    'Production overdue': '#ef4444',
    'Start production now': '#f59e0b',
    'On track': '#22c55e',
    'Date missing': '#94a3b8',
  }
  const color = colors[alert] || '#94a3b8'
  return (
    <span style={{ display: 'inline-block', padding: '4px 9px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: `${color}1a`, color, border: `1px solid ${color}40` }}>
      {alert}
    </span>
  )
}

function buildPriorityPOs(rows) {
  const byPO = new Map()
  for (const row of rows) {
    const po = row['PO Number']
    if (!po) continue
    if (!byPO.has(po)) byPO.set(po, { ...row, qty: 0, tonnage: 0, boxes: 0, lineItems: [] })
    const poRow = byPO.get(po)
    poRow.qty += num(row['PO Qty'])
    poRow.tonnage += num(row['Tonnage'])
    poRow.boxes += num(row['Box Count'])
    poRow.lineItems.push(row)
    if (!poRow['Appointment Date(MM-DD-YYYY)'] && row['Appointment Date(MM-DD-YYYY)']) poRow['Appointment Date(MM-DD-YYYY)'] = row['Appointment Date(MM-DD-YYYY)']
    if (!poRow['Expiry Date(MM-DD-YYYY)'] && row['Expiry Date(MM-DD-YYYY)']) poRow['Expiry Date(MM-DD-YYYY)'] = row['Expiry Date(MM-DD-YYYY)']
  }
  return [...byPO.values()].map(row => ({
    ...row,
    productTag: getPOProductTag(row.lineItems, row['Platform']),
    ...productionAlertFor(row),
  }))
    .sort((a, b) => a.rank - b.rank || (a.startBy || Infinity) - (b.startBy || Infinity))
}

const SWIGGY_TAG_COLORS = {
  [SWIGGY_TAG_SUPREME]: '#f59e0b',
  [SWIGGY_TAG_BAU]: '#38bdf8',
  [SWIGGY_TAG_MIXED]: '#a855f7',
}

function SwiggyProductTagPill({ tag }) {
  if (!tag) return <span style={{ color: '#64748b' }}>—</span>
  const color = SWIGGY_TAG_COLORS[tag] || '#94a3b8'
  return (
    <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 20, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', background: `${color}1a`, color, border: `1px solid ${color}40` }}>
      {tag}
    </span>
  )
}

function countSwiggyTagPOs(rows) {
  const all = new Set()
  const supreme = new Set()
  const bau = new Set()
  for (const row of rows) {
    if (!isSwiggyPlatform(row?.['Platform'])) continue
    const po = row['PO Number']
    if (!po) continue
    all.add(po)
    if (getLineProductTag(row) === SWIGGY_TAG_SUPREME) supreme.add(po)
    else bau.add(po)
  }
  return {
    [SWIGGY_TAG_ALL]: all.size,
    [SWIGGY_TAG_SUPREME]: supreme.size,
    [SWIGGY_TAG_BAU]: bau.size,
  }
}

function SwiggyTagFilterBar({ value, onChange, counts }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
      <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600, letterSpacing: 0.5, marginRight: 2 }}>
        SWIGGY PRODUCT
      </span>
      {SWIGGY_PRODUCT_FILTER_OPTIONS.map(opt => {
        const active = value === opt
        const accent = SWIGGY_TAG_COLORS[opt] || '#3b82f6'
        const label = opt === SWIGGY_TAG_ALL ? 'All Swiggy' : opt
        const count = counts?.[opt]
        return (
          <button
            key={opt}
            onClick={() => onChange(opt)}
            style={{
              padding: '4px 11px',
              borderRadius: 18,
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              background: active ? `${accent}26` : 'rgba(100,116,139,0.1)',
              color: active ? accent : '#94a3b8',
              border: `1px solid ${active ? `${accent}80` : 'rgba(100,116,139,0.25)'}`,
            }}
          >
            {label}{count != null ? ` • ${count} POs` : ''}
          </button>
        )
      })}
    </div>
  )
}

function PriorityPill({ rank }) {
  const s = PRIORITY_STYLE[rank] || PRIORITY_STYLE[4]
  return (
    <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap', background: `${s.color}1a`, color: s.color, border: `1px solid ${s.color}40` }}>
      {s.label}
    </span>
  )
}

const DISPATCH_STATUSES = new Set(['Ready for Dispatch', 'Pending for Dispatch', 'Pending for Schedule'])
const PRIORITY_STATUS_OPTIONS = ['All SLA', 'Pending for Dispatch', 'Pending for Schedule', 'Ready for Dispatch']

export default function DispatchTab({ data, allData, onOpenPO }) {
  const feed = useSalesFeed()
  const config = feed?.config || { platformAliases: {} }
  const sourceData = feed?.sourceData || { inventory: [], sales: [], ads: [] }
  const [selectedMonths, setSelectedMonths] = useState(() => {
    const now = new Date()
    return new Set([now.getFullYear() * 12 + now.getMonth()])
  })
  const [priorityPlatformFilter, setPriorityPlatformFilter] = useState('All')
  const [prioritySwiggyTagFilter, setPrioritySwiggyTagFilter] = useState(SWIGGY_TAG_ALL)
  const [priorityStatusFilter, setPriorityStatusFilter] = useState('All SLA')
  const [oilStatusScope, setOilStatusScope] = useState('all_active')
  const [oilPlatformFilter, setOilPlatformFilter] = useState('All')
  const [expandedOil, setExpandedOil] = useState(null)

  const rtContext = useMemo(() => buildRTRiskContext(allData || data), [allData, data])

  const liveSkuLookup = useMemo(() => buildLiveStockCoverLookup({
    inventoryRows: sourceData.inventory,
    salesRows: sourceData.sales,
    aliases: config.platformAliases,
  }), [sourceData.inventory, sourceData.sales, config.platformAliases])

  const getLiveStockForRow = useCallback(
    (row) => getRowLiveStockCover(row, liveSkuLookup, config.platformAliases),
    [liveSkuLookup, config.platformAliases],
  )

  const poTransporterLookup = useMemo(() => {
    const logistics = buildLogisticsAnalytics({
      masterPoRows: allData || data,
      salesRows: sourceData.sales,
      adsRows: sourceData.ads,
      aliases: config.platformAliases,
    })
    const map = new Map()
    for (const rec of logistics.openPoRecommendations || []) {
      if (rec.poNumber) map.set(rec.poNumber.toUpperCase(), rec)
    }
    for (const s of logistics.shipments || []) {
      const key = s.poNumber?.toUpperCase()
      if (key && !map.has(key)) {
        map.set(key, {
          recommendedCarrier: s.recommendedCarrier,
          operatingZone: s.operatingZone,
          estFreightCost: s.estRecommendedCost,
          recommendationReason: s.recommendationReason,
          minFloorApplied: false,
        })
      }
    }
    return map
  }, [allData, data, sourceData.sales, sourceData.ads, config.platformAliases])

  const getTransporterForPO = useCallback((poNumber) => {
    const key = String(poNumber ?? '').trim().toUpperCase()
    return key ? poTransporterLookup.get(key) || null : null
  }, [poTransporterLookup])

  const getRTRiskForRow = useCallback((row) => {
    const risk = calculateRTRisk(row, allData || data, rtContext)
    return { ...risk, ...getRiskLevel(risk.score) }
  }, [allData, data, rtContext])

  const monthOptions = useMemo(() => {
    const map = {}
    data.forEach(r => {
      const d = parseMMDDDate(r['PO Released Date(MM-DD-YYYY)'])
      if (!d) return
      const mk = d.getFullYear() * 12 + d.getMonth()
      if (!map[mk]) map[mk] = `${MONTH_NAMES[mk % 12]} ${String(Math.floor(mk / 12)).slice(2)}`
    })
    return Object.entries(map).sort((a, b) => Number(b[0]) - Number(a[0])).map(([mk, label]) => ({ mk: Number(mk), label }))
  }, [data])

  const toggleMonth = (mk) => {
    setSelectedMonths(prev => {
      const next = new Set(prev)
      if (next.has(mk)) next.delete(mk)
      else next.add(mk)
      return next
    })
  }

  const resetMonths = () => setSelectedMonths(new Set())

  const periodData = useMemo(() => {
    if (!selectedMonths.size) return data
    return data.filter(r => {
      const d = parseMMDDDate(r['PO Released Date(MM-DD-YYYY)'])
      return d && selectedMonths.has(d.getFullYear() * 12 + d.getMonth())
    })
  }, [data, selectedMonths])

  const scopeLabel = useMemo(() => {
    if (!selectedMonths.size) return 'All months'
    return [...selectedMonths]
      .sort((a, b) => a - b)
      .map(mk => MONTH_NAMES[mk % 12] + ' ' + String(Math.floor(mk / 12)).slice(2))
      .join(', ')
  }, [selectedMonths])

  const invoicePeriodData = useMemo(() => {
    if (!selectedMonths.size) return data
    return data.filter(r => {
      const d = parseMMDDDate(r['Invoice Date (MM-DD-YYYY)'])
      return d && selectedMonths.has(d.getFullYear() * 12 + d.getMonth())
    })
  }, [data, selectedMonths])

  const tonnageByStatus = useMemo(() => {
    const map = {}
    for (const r of invoicePeriodData) {
      const s = r['Status'] || 'Unknown'
      if (!map[s]) map[s] = { status: s, tonnage: 0, count: 0 }
      map[s].tonnage += num(r['Tonnage'])
      map[s].count++
    }
    return Object.values(map).sort((a, b) => b.tonnage - a.tonnage)
  }, [invoicePeriodData])

  const totalRecon = tonnageByStatus.reduce((s, r) => s + r.tonnage, 0)
  const [pendingFilter, setPendingFilter] = useState(null)
  const [pendingSwiggyTagFilter, setPendingSwiggyTagFilter] = useState(SWIGGY_TAG_ALL)

  const pendingData = useMemo(() => {
    const seen = new Set()
    return periodData.filter(r => {
      if (!DISPATCH_STATUSES.has(r['Status'])) return false
      const key = r['PO Number'] + '|' + r['Product']
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [periodData])

  const pendingBaseData = useMemo(() => {
    if (!pendingFilter) return pendingData
    return pendingData.filter(r => (r['Platform'] || 'Unknown') === pendingFilter)
  }, [pendingData, pendingFilter])

  const isPendingSwiggy = isSwiggyPlatform(pendingFilter)
  const pendingSwiggyTagCounts = useMemo(
    () => (isPendingSwiggy ? countSwiggyTagPOs(pendingBaseData) : null),
    [isPendingSwiggy, pendingBaseData],
  )

  const filteredPendingData = useMemo(() => {
    if (!isPendingSwiggy || pendingSwiggyTagFilter === SWIGGY_TAG_ALL) return pendingBaseData
    return pendingBaseData.filter(r => matchesSwiggyProductTag(r, pendingSwiggyTagFilter))
  }, [pendingBaseData, isPendingSwiggy, pendingSwiggyTagFilter])

  const priorityDispatchBaseRows = useMemo(() => pendingData.filter(row => {
    const status = (row['Status'] || '').trim()
    if (priorityStatusFilter === 'All SLA') {
      if (!DISPATCH_STATUSES.has(status)) return false
    } else if (status !== priorityStatusFilter) {
      return false
    }
    return priorityPlatformFilter === 'All' || (row['Platform'] || '').toLowerCase().includes(priorityPlatformFilter.toLowerCase())
  }), [pendingData, priorityStatusFilter, priorityPlatformFilter])

  const isPrioritySwiggy = priorityPlatformFilter === 'Swiggy'
  const prioritySwiggyTagCounts = useMemo(
    () => (isPrioritySwiggy ? countSwiggyTagPOs(priorityDispatchBaseRows) : null),
    [isPrioritySwiggy, priorityDispatchBaseRows],
  )

  const priorityDispatchRows = useMemo(() => {
    if (!isPrioritySwiggy || prioritySwiggyTagFilter === SWIGGY_TAG_ALL) return priorityDispatchBaseRows
    return priorityDispatchBaseRows.filter(row => matchesSwiggyProductTag(row, prioritySwiggyTagFilter))
  }, [priorityDispatchBaseRows, isPrioritySwiggy, prioritySwiggyTagFilter])

  const priorityPOs = useMemo(() => buildPriorityPOs(priorityDispatchRows), [priorityDispatchRows])

  const priorityProductSummary = useMemo(() => {
    const products = new Map()
    for (const row of priorityDispatchRows) {
      const product = (row['Product'] || 'Unknown').trim()
      if (!products.has(product)) {
        products.set(product, {
          product,
          tag: getLineProductTag(row),
          qty: 0,
          boxes: 0,
          tonnage: 0,
        })
      }
      const summary = products.get(product)
      if (!summary.tag) summary.tag = getLineProductTag(row)
      summary.qty += num(row['PO Qty'])
      summary.boxes += num(row['Box Count'])
      summary.tonnage += num(row['Tonnage'])
    }
    return [...products.values()].sort((a, b) => b.tonnage - a.tonnage)
  }, [priorityDispatchRows])

  const priorityProductCSVRows = useCallback(() => {
    const out = [
      ['Product', 'Product Tag', 'Qty', 'Box Count', 'Tonnage (KG)'].map(csvEscape).join(','),
    ]
    for (const r of priorityProductSummary) {
      out.push([
        csvEscape(r.product),
        csvEscape(r.tag || '—'),
        Math.round(r.qty),
        Math.round(r.boxes),
        Math.round(r.tonnage),
      ].join(','))
    }
    out.push([
      'TOTAL',
      '',
      Math.round(priorityProductSummary.reduce((s, r) => s + r.qty, 0)),
      Math.round(priorityProductSummary.reduce((s, r) => s + r.boxes, 0)),
      Math.round(priorityProductSummary.reduce((s, r) => s + r.tonnage, 0)),
    ].join(','))
    return out
  }, [priorityProductSummary])

  const oilScopedRows = useMemo(() => {
    let base
    if (oilStatusScope === 'dispatched') {
      base = invoicePeriodData
    } else if (oilStatusScope === 'pending' || oilStatusScope === 'all') {
      base = periodData
    } else {
      // Align with top KPI cards: Dispatched (Delivered/In-Transit) by Invoice Date + Pending/Ready by PO Released Date
      const dispSet = new Set(['delivered', 'in-transit', 'in transit', 'dispatched'])
      const pendSet = new Set(['pending for dispatch', 'pending for schedule', 'ready for dispatch'])
      base = [
        ...invoicePeriodData.filter(r => dispSet.has((r['Status'] || '').trim().toLowerCase())),
        ...periodData.filter(r => pendSet.has((r['Status'] || '').trim().toLowerCase())),
      ]
    }
    if (oilPlatformFilter === 'All') return base
    return base.filter(r => (r['Platform'] || '').toLowerCase().includes(oilPlatformFilter.toLowerCase()))
  }, [periodData, invoicePeriodData, oilStatusScope, oilPlatformFilter])

  const oilSummary = useMemo(
    () => buildOilDispatchSummary(oilScopedRows, { statusScope: oilStatusScope }),
    [oilScopedRows, oilStatusScope],
  )

  const oilCSVRows = useCallback(() => {
    const out = [
      'Oil-Wise Dispatch Summary',
      `Scope: ${scopeLabel} | Platform: ${oilPlatformFilter} | Stage: ${oilStatusScope}`,
      '',
      ['Oil Family', 'Variants', 'Dispatched Qty', 'Dispatched Boxes', 'Dispatched KG', 'Pending Qty', 'Pending Boxes', 'Pending KG', 'Total Qty', 'Total Boxes', 'Total Tonnage KG', 'Share %'].map(csvEscape).join(','),
    ]
    for (const r of oilSummary.rows) {
      out.push([
        csvEscape(r.oilCategory),
        r.variantCount,
        Math.round(r.dispatchedQty),
        Math.round(r.dispatchedBoxes),
        Math.round(r.dispatchedTonnage),
        Math.round(r.pendingQty),
        Math.round(r.pendingBoxes),
        Math.round(r.pendingTonnage),
        Math.round(r.qty),
        Math.round(r.boxes),
        Math.round(r.tonnage),
        r.tonnageSharePct.toFixed(1) + '%',
      ].join(','))
    }
    const t = oilSummary.totals
    out.push([
      'TOTAL',
      oilSummary.rows.reduce((s, r) => s + r.variantCount, 0),
      Math.round(t.dispatchedQty),
      Math.round(t.dispatchedBoxes),
      Math.round(t.dispatchedTonnage),
      Math.round(t.pendingQty),
      Math.round(t.pendingBoxes),
      Math.round(t.pendingTonnage),
      Math.round(t.qty),
      Math.round(t.boxes),
      Math.round(t.tonnage),
      '100%',
    ].join(','))
    return out
  }, [oilSummary, scopeLabel, oilPlatformFilter, oilStatusScope])

  const pendingPlatformData = useMemo(() => {
    const map = {}
    for (const r of pendingData) {
      const p = r['Platform'] || 'Unknown'
      if (!map[p]) map[p] = { platform: p, pos: new Set() }
      map[p].pos.add(r['PO Number'])
    }
    return Object.values(map).map(x => ({ platform: x.platform, pos: x.pos.size })).sort((a, b) => b.pos - a.pos)
  }, [pendingData])

  const openDispatchLines = useMemo(
    () => periodData.filter(r => ['Pending for Dispatch', 'Pending for Schedule'].includes((r['Status'] || '').trim())),
    [periodData],
  )

  const openDispatchPOs = useMemo(() => uniqueByPO(openDispatchLines), [openDispatchLines])

  const openMetrics = useMemo(() => {
    const lines = openDispatchLines
    const pos = uniqueByPO(lines)
    const byStatus = {}
    for (const r of lines) {
      const s = (r['Status'] || 'Unknown').trim()
      if (!byStatus[s]) byStatus[s] = { status: s, tonnage: 0, count: 0 }
      byStatus[s].tonnage += num(r['Tonnage'])
      byStatus[s].count++
    }
    const byStatusArr = Object.values(byStatus).sort((a, b) => b.tonnage - a.tonnage)
    return {
      pos: pos.length,
      lines: lines.length,
      qty: sumField(lines, 'PO Qty'),
      boxes: sumField(lines, 'Box Count'),
      tonnage: sumField(lines, 'Tonnage'),
      value: sumField(lines, 'PO Value with Tax'),
      byStatus: byStatusArr,
    }
  }, [openDispatchLines])

  const readyMetrics = useMemo(() => {
    const lines = periodData.filter(r => (r['Status'] || '').trim() === 'Ready for Dispatch')
    const pos = uniqueByPO(lines)
    return {
      pos: pos.length,
      lines: lines.length,
      qty: sumField(lines, 'PO Qty'),
      boxes: sumField(lines, 'Box Count'),
      tonnage: sumField(lines, 'Tonnage'),
      value: sumField(lines, 'PO Value with Tax'),
    }
  }, [periodData])

  const deliveredMetrics = useMemo(() => {
    const lines = invoicePeriodData.filter(r => (r['Status'] || '').trim() === 'Delivered')
    const pos = uniqueByPO(lines)
    return {
      pos: pos.length,
      lines: lines.length,
      qty: sumField(lines, 'PO Qty'),
      boxes: sumField(lines, 'Box Count'),
      tonnage: sumField(lines, 'Tonnage'),
      value: sumField(lines, 'PO Value with Tax'),
    }
  }, [invoicePeriodData])

  const inTransitLines = useMemo(
    () => invoicePeriodData.filter(r => ['In-Transit', 'In Transit', 'Dispatched'].includes((r['Status'] || '').trim())),
    [invoicePeriodData],
  )

  const inTransitPOs = useMemo(() => uniqueByPO(inTransitLines), [inTransitLines])

  const inTransitMetrics = useMemo(() => {
    const lines = inTransitLines
    const pos = uniqueByPO(lines)
    const byStatus = {}
    for (const r of lines) {
      const s = (r['Status'] || 'Unknown').trim()
      if (!byStatus[s]) byStatus[s] = { status: s, tonnage: 0, count: 0 }
      byStatus[s].tonnage += num(r['Tonnage'])
      byStatus[s].count++
    }
    const byStatusArr = Object.values(byStatus).sort((a, b) => b.tonnage - a.tonnage)
    return {
      pos: pos.length,
      lines: lines.length,
      qty: sumField(lines, 'PO Qty'),
      boxes: sumField(lines, 'Box Count'),
      tonnage: sumField(lines, 'Tonnage'),
      value: sumField(lines, 'PO Value with Tax'),
      byStatus: byStatusArr,
    }
  }, [inTransitLines])

  const downloadPendingCSV = () => {
    const filtered = filteredPendingData
    if (!filtered.length) return
    const sorted = [...filtered].sort((a, b) => {
      const rankDiff = priorityFor(a).rank - priorityFor(b).rank
      if (rankDiff !== 0) return rankDiff
      const da = parseMMDDDate(a['Appointment Date(MM-DD-YYYY)'])?.getTime() || Infinity
      const db = parseMMDDDate(b['Appointment Date(MM-DD-YYYY)'])?.getTime() || Infinity
      return da - db
    })
    const cols = [
      ['City', 'City'],
      ['FacilityName', 'Facility Name'],
      ['Pincode', 'Pincode'],
      ['Platform', 'Platform'],
      ['__productTag', 'Product Tag'],
      ['Box Type', 'Box Type'],
      ['PO Number', 'PO Number'],
      ['Product', 'Product'],
      ['PO Qty', 'QTY'],
      ['Tonnage', 'Tonnage'],
      ['Box Count', 'Box Count'],
      ['__stock', 'Live Stock (Units)'],
      ['__doi', 'Live DOI (Days)'],
      ['__transporter', 'Suggested Transporter'],
      ['__estFreight', 'Est. Freight (₹)'],
      ['MRP', 'MRP'],
      ['Expiry Date(MM-DD-YYYY)', 'PO Expiry Date'],
      ['Appointment Date(MM-DD-YYYY)', 'Appointment Date'],
      ['__priority', 'Priority'],
      ['__rtoRisk', 'RTO Risk Score'],
      ['PO Released Date(MM-DD-YYYY)', 'PO Released Date'],
      ['Status', 'Status'],
    ]
    const header = cols.map(c => csvEscape(c[1])).join(',')
    const body = sorted.map(r => cols.map(([k]) => {
      if (k === '__priority') return csvEscape(priorityFor(r).label)
      if (k === '__rtoRisk') {
        const risk = getRTRiskForRow(r)
        return csvEscape(`${risk.level} (${risk.score})`)
      }
      if (k === '__stock') {
        const { stockQty } = getLiveStockForRow(r)
        return stockQty == null ? '' : stockQty
      }
      if (k === '__doi') {
        const { doi } = getLiveStockForRow(r)
        return doi == null ? '' : doi.toFixed(1)
      }
      if (k === '__transporter') {
        const tr = getTransporterForPO(r['PO Number'])
        return csvEscape(tr ? `${tr.recommendedCarrier} (${tr.operatingZone})` : '')
      }
      if (k === '__estFreight') {
        const tr = getTransporterForPO(r['PO Number'])
        return tr?.estFreightCost != null ? Math.round(tr.estFreightCost) : ''
      }
      if (k === '__productTag') return csvEscape(getLineProductTag(r) || '')
      if (k === 'Box Type') return csvEscape(getBoxType(r))
      if (k === 'Tonnage' || k === 'Box Count' || k === 'PO Qty' || k === 'MRP') return num(r[k])
      return csvEscape(r[k] ?? '')
    }).join(',')).join('\n')

    const byProductMRP = {}
    for (const r of filtered) {
      const bt = getBoxType(r)
      const prod = r['Product'] || 'Unknown'
      const plat = r['Platform'] || 'Unknown'
      const mrp = r['MRP'] || ''
      const key = prod + ' | ' + plat + ' | ' + bt + ' | ' + mrp
      if (!byProductMRP[key]) byProductMRP[key] = { product: prod, platform: plat, boxType: bt, mrp: mrp, boxes: 0, tonnage: 0 }
      byProductMRP[key].boxes += num(r['Box Count'])
      byProductMRP[key].tonnage += num(r['Tonnage'])
    }
    const summaryLines = []
    summaryLines.push('')
    summaryLines.push('Product-wise Summary')
    summaryLines.push(['Product', 'Platform', 'Box Type', 'MRP', 'Total Box Count', 'Total Tonnage'].map(csvEscape).join(','))
    for (const [, v] of Object.entries(byProductMRP).sort((a, b) => b[1].tonnage - a[1].tonnage)) {
      summaryLines.push([v.product, v.platform, v.boxType, v.mrp, Math.round(v.boxes), Math.round(v.tonnage)].map(csvEscape).join(','))
    }
    const prodTotal = Object.values(byProductMRP).reduce((s, v) => ({ boxes: s.boxes + v.boxes, tonnage: s.tonnage + v.tonnage }), { boxes: 0, tonnage: 0 })
    summaryLines.push(['TOTAL', '', '', '', Math.round(prodTotal.boxes), Math.round(prodTotal.tonnage)].map(csvEscape).join(','))

    const blob = new Blob(['\uFEFF' + header + '\n' + body + '\n' + summaryLines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = 'pending_dispatch_schedule.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <header>
        <div>
          <h1>Dispatch Overview</h1>
          <div className="date">{readyMetrics.pos} ready POs • {openMetrics.pos} pending POs • {pendingData.length} product lines{selectedMonths.size > 0 ? ` • ${scopeLabel}` : ''}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button onClick={downloadPendingCSV} style={{ background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 8, color: '#22c55e', padding: '8px 14px', fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
            ⬇ Download Pending Data
          </button>
        </div>
      </header>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600, letterSpacing: 0.5 }}>PERIOD</span>
          <button
            onClick={resetMonths}
            style={{ padding: '4px 10px', borderRadius: 16, border: '1px solid ' + (selectedMonths.size === 0 ? '#3b82f6' : '#334155'), background: selectedMonths.size === 0 ? 'rgba(59,130,246,0.15)' : '#1e293b', color: selectedMonths.size === 0 ? '#3b82f6' : '#94a3b8', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
          >
            All
          </button>
          {monthOptions.map(m => {
            const on = selectedMonths.has(m.mk)
            return (
              <button
                key={m.mk}
                onClick={() => toggleMonth(m.mk)}
                style={{ padding: '4px 10px', borderRadius: 16, border: '1px solid ' + (on ? '#22c55e' : '#334155'), background: on ? 'rgba(34,197,94,0.15)' : '#1e293b', color: on ? '#22c55e' : '#94a3b8', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
              >
                {m.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
        <StatCard
          label="Open Dispatches" icon="🚚" color="#3b82f6"
          value={Math.round(openMetrics.tonnage).toLocaleString() + ' KG'}
          change={`${openMetrics.pos} POs • ₹${Math.round(openMetrics.value).toLocaleString()}`}
          tooltip={
            <>
              <div style={{ fontSize: 13, color: '#f1f5f9', fontWeight: 600, marginBottom: 8 }}>Open Dispatches (Pending Dispatch &amp; Schedule)</div>
              <TooltipRow label="Unique POs" value={openMetrics.pos} valueColor="#3b82f6" />
              <TooltipRow label="Product Lines" value={openMetrics.lines} valueColor="#3b82f6" />
              <TooltipRow label="PO Qty (Units)" value={Math.round(openMetrics.qty).toLocaleString()} valueColor="#3b82f6" />
              <TooltipRow label="Box Count" value={Math.round(openMetrics.boxes).toLocaleString()} valueColor="#3b82f6" />
              <TooltipRow label="Tonnage" value={Math.round(openMetrics.tonnage).toLocaleString() + ' KG'} valueColor="#3b82f6" />
              <TooltipRow label="PO Value (Tax Inc)" value={'₹' + Math.round(openMetrics.value).toLocaleString()} valueColor="#3b82f6" />
              {openMetrics.byStatus.length > 0 && (
                <>
                  <div style={{ fontSize: 12, color: '#94a3b8', margin: '8px 0 4px', fontWeight: 600 }}>Tonnage by Status</div>
                  {openMetrics.byStatus.map(s => (
                    <TooltipRow key={s.status} label={s.status} value={`${Math.round(s.tonnage).toLocaleString()} KG • ${s.count} lines`} valueColor="#3b82f6" />
                  ))}
                </>
              )}
              <div style={{ fontSize: 12, color: '#94a3b8', margin: '10px 0 6px', fontWeight: 600 }}>Purchase orders • click a PO to view details</div>
              <div style={{ maxHeight: 220, overflowY: 'auto', paddingRight: 4 }}>
                {openDispatchPOs.map(row => (
                  <div key={row['PO Number']} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderTop: '1px solid #334155' }}>
                    <PONumberLink row={row} onOpenPO={onOpenPO} />
                    <span style={{ fontSize: 11, color: '#94a3b8', textAlign: 'right' }}>{row['City'] || '—'} • {row['Platform'] || '—'} • {row['Status']}</span>
                  </div>
                ))}
                {!openDispatchPOs.length && <div style={{ fontSize: 12, color: '#64748b' }}>No open dispatch POs in this period</div>}
              </div>
            </>
          }
          tooltipStyle={{ zIndex: 100 }}
          clickToToggleTooltip
        />
        <StatCard
          label="Ready for Dispatch" icon="📦" color="#22c55e"
          value={Math.round(readyMetrics.tonnage).toLocaleString() + ' KG'}
          change={`${readyMetrics.pos} POs • ₹${Math.round(readyMetrics.value).toLocaleString()}`}
          tooltip={
            <>
              <div style={{ fontSize: 13, color: '#f1f5f9', fontWeight: 600, marginBottom: 8 }}>Ready for Dispatch Details</div>
              <TooltipRow label="Unique POs" value={readyMetrics.pos} valueColor="#22c55e" />
              <TooltipRow label="Product Lines" value={readyMetrics.lines} valueColor="#22c55e" />
              <TooltipRow label="PO Qty (Units)" value={Math.round(readyMetrics.qty).toLocaleString()} valueColor="#22c55e" />
              <TooltipRow label="Box Count" value={Math.round(readyMetrics.boxes).toLocaleString()} valueColor="#22c55e" />
              <TooltipRow label="Tonnage" value={Math.round(readyMetrics.tonnage).toLocaleString() + ' KG'} valueColor="#22c55e" />
              <TooltipRow label="PO Value (Tax Inc)" value={'₹' + Math.round(readyMetrics.value).toLocaleString()} valueColor="#22c55e" />
            </>
          }
          tooltipStyle={{ zIndex: 100 }}
        />
        <StatCard
          label="Delivered" icon="✅" color="#22c55e"
          value={Math.round(deliveredMetrics.tonnage).toLocaleString() + ' KG'}
          change={`${deliveredMetrics.pos} POs • ₹${Math.round(deliveredMetrics.value).toLocaleString()}`}
          tooltip={
            <>
              <div style={{ fontSize: 13, color: '#f1f5f9', fontWeight: 600, marginBottom: 8 }}>Delivered Details</div>
              <TooltipRow label="Unique POs" value={deliveredMetrics.pos} valueColor="#22c55e" />
              <TooltipRow label="Product Lines" value={deliveredMetrics.lines} valueColor="#22c55e" />
              <TooltipRow label="PO Qty (Units)" value={Math.round(deliveredMetrics.qty).toLocaleString()} valueColor="#22c55e" />
              <TooltipRow label="Box Count" value={Math.round(deliveredMetrics.boxes).toLocaleString()} valueColor="#22c55e" />
              <TooltipRow label="Tonnage" value={Math.round(deliveredMetrics.tonnage).toLocaleString() + ' KG'} valueColor="#22c55e" />
              <TooltipRow label="PO Value (Tax Inc)" value={'₹' + Math.round(deliveredMetrics.value).toLocaleString()} valueColor="#22c55e" />
            </>
          }
          tooltipStyle={{ zIndex: 100 }}
        />
        <StatCard
          label="In-Transit" icon="🚛" color="#a855f7"
          value={Math.round(inTransitMetrics.tonnage).toLocaleString() + ' KG'}
          change={`${inTransitMetrics.pos} POs • ₹${Math.round(inTransitMetrics.value).toLocaleString()}`}
          tooltip={
            <>
              <div style={{ fontSize: 13, color: '#f1f5f9', fontWeight: 600, marginBottom: 8 }}>In-Transit / Dispatched Details</div>
              <TooltipRow label="Unique POs" value={inTransitMetrics.pos} valueColor="#a855f7" />
              <TooltipRow label="Product Lines" value={inTransitMetrics.lines} valueColor="#a855f7" />
              <TooltipRow label="PO Qty (Units)" value={Math.round(inTransitMetrics.qty).toLocaleString()} valueColor="#a855f7" />
              <TooltipRow label="Box Count" value={Math.round(inTransitMetrics.boxes).toLocaleString()} valueColor="#a855f7" />
              <TooltipRow label="Tonnage" value={Math.round(inTransitMetrics.tonnage).toLocaleString() + ' KG'} valueColor="#a855f7" />
              <TooltipRow label="PO Value (Tax Inc)" value={'₹' + Math.round(inTransitMetrics.value).toLocaleString()} valueColor="#a855f7" />
              {inTransitMetrics.byStatus.length > 0 && (
                <>
                  <div style={{ fontSize: 12, color: '#94a3b8', margin: '8px 0 4px', fontWeight: 600 }}>Tonnage by Status</div>
                  {inTransitMetrics.byStatus.map(s => (
                    <TooltipRow key={s.status} label={s.status} value={`${Math.round(s.tonnage).toLocaleString()} KG • ${s.count} lines`} valueColor="#a855f7" />
                  ))}
                </>
              )}
              <div style={{ fontSize: 12, color: '#94a3b8', margin: '10px 0 6px', fontWeight: 600 }}>Purchase orders • click a PO to view details</div>
              <div style={{ maxHeight: 220, overflowY: 'auto', paddingRight: 4 }}>
                {inTransitPOs.map(row => (
                  <div key={row['PO Number']} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', borderTop: '1px solid #334155' }}>
                    <PONumberLink row={row} onOpenPO={onOpenPO} />
                    <span style={{ fontSize: 11, color: '#94a3b8', textAlign: 'right' }}>{row['City'] || '—'} • {row['Platform'] || '—'} • {row['Status']}</span>
                  </div>
                ))}
                {!inTransitPOs.length && <div style={{ fontSize: 12, color: '#64748b' }}>No in-transit POs in this period</div>}
              </div>
            </>
          }
          tooltipStyle={{ zIndex: 100 }}
          clickToToggleTooltip
        />
      </div>

      <div className="recent-orders" style={{ marginTop: 0, marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">Priority PO Dispatch SLA Queue</div>
          <div className="chart-period">{priorityPOs.length} POs ({priorityStatusFilter}) • production lead time: 5 days</div>
        </div>
        <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 14 }}>
          Production should start 5 days before the earlier of the PO expiry date and appointment date. Past start-by dates are flagged as overdue.
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PRIORITY_STATUS_OPTIONS.map(st => {
              const active = priorityStatusFilter === st
              return (
                <button
                  key={st}
                  onClick={() => setPriorityStatusFilter(st)}
                  style={{ padding: '5px 12px', borderRadius: 18, fontSize: 11, fontWeight: 600, cursor: 'pointer', background: active ? 'rgba(34,197,94,0.18)' : 'rgba(100,116,139,0.1)', color: active ? '#4ade80' : '#94a3b8', border: `1px solid ${active ? 'rgba(34,197,94,0.5)' : 'rgba(100,116,139,0.25)'}` }}
                >
                  {st}
                </button>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {['All', 'Amazon', 'Swiggy', 'Blinkit'].map(platform => {
              const active = priorityPlatformFilter === platform
              const color = active ? '#3b82f6' : '#94a3b8'
              return (
                <button
                  key={platform}
                  onClick={() => {
                    setPriorityPlatformFilter(platform)
                    if (platform !== 'Swiggy') setPrioritySwiggyTagFilter(SWIGGY_TAG_ALL)
                  }}
                  style={{ padding: '5px 12px', borderRadius: 18, fontSize: 11, fontWeight: 600, cursor: 'pointer', background: active ? 'rgba(59,130,246,0.18)' : 'rgba(100,116,139,0.1)', color, border: `1px solid ${active ? 'rgba(59,130,246,0.5)' : 'rgba(100,116,139,0.25)'}` }}
                >
                  {platform === 'All' ? 'All Platforms' : platform}
                </button>
              )
            })}
          </div>
        </div>
        {isPrioritySwiggy && (
          <SwiggyTagFilterBar
            value={prioritySwiggyTagFilter}
            onChange={setPrioritySwiggyTagFilter}
            counts={prioritySwiggyTagCounts}
          />
        )}
        <DataTable
          columns={[
            { key: 'po', label: 'PO #', accessor: r => r['PO Number'], render: r => <PONumberLink row={r} onOpenPO={onOpenPO} /> },
            { key: 'city', label: 'City', accessor: r => r['City'] },
            { key: 'platform', label: 'Platform', accessor: r => r['Platform'] },
            { key: 'productTag', label: 'Product Tag', accessor: r => r.productTag || 'zzz', exportAccessor: r => r.productTag || '—', render: r => <SwiggyProductTagPill tag={r.productTag} /> },
            { key: 'boxType', label: 'Box Type', accessor: r => getBoxType(r) },
            { key: 'status', label: 'Stage', accessor: r => r['Status'] },
            { key: 'qty', label: 'PO Qty', accessor: r => r.qty, align: 'right' },
            { key: 'boxes', label: 'Box Count', accessor: r => Math.round(r.boxes), align: 'right' },
            { key: 'tonnage', label: 'Tonnage', accessor: r => Math.round(r.tonnage), align: 'right' },
            { key: 'expiry', label: 'PO Expiry', accessor: r => parseMMDDDate(r['Expiry Date(MM-DD-YYYY)'])?.getTime() || 0, exportAccessor: r => formatDate(parseMMDDDate(r['Expiry Date(MM-DD-YYYY)'])), render: r => formatDate(parseMMDDDate(r['Expiry Date(MM-DD-YYYY)'])) },
            { key: 'appointment', label: 'Appointment', accessor: r => parseMMDDDate(r['Appointment Date(MM-DD-YYYY)'])?.getTime() || 0, exportAccessor: r => formatDate(parseMMDDDate(r['Appointment Date(MM-DD-YYYY)'])), render: r => formatDate(parseMMDDDate(r['Appointment Date(MM-DD-YYYY)'])) },
            { key: 'startBy', label: 'Production Start By', accessor: r => r.startBy?.getTime() || 0, exportAccessor: r => formatDate(r.startBy), render: r => formatDate(r.startBy) },
            { key: 'alert', label: 'Production Alert', accessor: r => r.rank, exportAccessor: r => r.alert, render: r => <ProductionAlertPill alert={r.alert} /> },
            {
              key: 'stockCover',
              label: 'Live Stock Cover (Sales + Inv)',
              accessor: r => {
                const { checked, short, minDoi } = summarizePOStockCover(r.lineItems, liveSkuLookup, config.platformAliases)
                if (!checked) return 99999
                if (short > 0) return -1000 + (minDoi ?? 0)
                return minDoi ?? 9999
              },
              exportAccessor: r => {
                const { checked, short, minDoi, totalStockQty, totalDrr } = summarizePOStockCover(r.lineItems, liveSkuLookup, config.platformAliases)
                if (!checked) return 'No stock feed'
                const doiTxt = minDoi != null ? `${minDoi.toFixed(1)}d DOI` : 'No DRR'
                return `${Math.round(totalStockQty)}u (${doiTxt} · ${totalDrr.toFixed(1)}/d)${short > 0 ? ` · ${short}/${checked} short` : ''}`
              },
              render: r => {
                const { checked, short, minDoi, totalStockQty, totalDrr, scope } = summarizePOStockCover(r.lineItems, liveSkuLookup, config.platformAliases)
                if (!checked) return <span style={{ color: '#64748b', fontSize: 11 }}>No live feed</span>
                const isCritical = short > 0 || totalStockQty === 0 || (minDoi != null && minDoi < 7)
                const isWarn = !isCritical && minDoi != null && minDoi < 15
                const badgeColor = isCritical ? '#f87171' : isWarn ? '#fbbf24' : '#4ade80'
                return (
                  <div style={{ whiteSpace: 'nowrap', fontSize: 11, lineHeight: 1.35 }}>
                    <div style={{ fontWeight: 700, color: badgeColor }}>
                      {totalStockQty === 0 ? '0u OOS' : `${Math.round(totalStockQty).toLocaleString('en-IN')}u`}
                      {minDoi != null ? ` · ${minDoi.toFixed(1)}d DOI` : ''}
                      {short > 0 ? ` (${short} short)` : ''}
                    </div>
                    <div style={{ fontSize: 10, color: '#94a3b8' }}>
                      DRR {totalDrr.toFixed(1)}/d · {scope === 'city' ? 'City Inv' : 'Plat Inv'}
                    </div>
                  </div>
                )
              },
            },
            {
              key: 'transporter',
              label: 'Transporter Suggestion',
              accessor: r => getTransporterForPO(r['PO Number'])?.recommendedCarrier || 'zzz',
              exportAccessor: r => {
                const tr = getTransporterForPO(r['PO Number'])
                return tr ? `${tr.recommendedCarrier} [${tr.operatingZone}] Est ₹${Math.round(tr.estFreightCost ?? 0)}` : '—'
              },
              render: r => {
                const tr = getTransporterForPO(r['PO Number'])
                if (!tr || !tr.recommendedCarrier || tr.recommendedCarrier === '—') {
                  return <span style={{ color: '#64748b', fontSize: 11 }}>—</span>
                }
                const c = TRANSPORTER_COLORS[tr.recommendedCarrier] || '#38bdf8'
                return (
                  <div style={{ whiteSpace: 'nowrap', fontSize: 11, lineHeight: 1.35 }}>
                    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontWeight: 700, background: `${c}20`, color: c, border: `1px solid ${c}44` }}>
                      ★ {tr.recommendedCarrier}
                    </span>
                    <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
                      {tr.operatingZone}
                      {tr.estFreightCost != null ? ` · ₹${Math.round(tr.estFreightCost).toLocaleString('en-IN')}` : ''}
                      {tr.minFloorApplied ? ' (min)' : ''}
                    </div>
                  </div>
                )
              },
            },
            {
              key: 'rtoRisk',
              label: 'RTO Risk',
              accessor: r => getRTRiskForRow(r).score,
              exportAccessor: r => { const k = getRTRiskForRow(r); return `${k.level} (${k.score})` },
              render: r => {
                const k = getRTRiskForRow(r)
                return <span style={{ padding: '2px 7px', borderRadius: 12, fontSize: 10, fontWeight: 700, background: k.bg, color: k.color }}>{k.level} ({k.score})</span>
              },
            },
          ]}
          rows={priorityPOs}
          pageSize={10}
          filename="priority_po_dispatch.csv"
          onRowClick={onOpenPO}
          emptyMessage="No open dispatch POs"
        />
        <div style={{ marginTop: 20 }}>
          <div className="orders-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="orders-title">Unique Product Summary</div>
              <div className="chart-period">
                {priorityProductSummary.length} products • follows stage, platform, Swiggy product, and period filters
              </div>
            </div>
            {priorityProductSummary.length > 0 && (
              <CSVButton makeRows={priorityProductCSVRows} filename="unique_product_summary.csv" />
            )}
          </div>
          <div className="table-scroll">
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 620 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '12px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>PRODUCT</th>
                  <th style={{ textAlign: 'left', padding: '12px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>PRODUCT TAG</th>
                  <th style={{ textAlign: 'right', padding: '12px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>QTY</th>
                  <th style={{ textAlign: 'right', padding: '12px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>BOX COUNT</th>
                  <th style={{ textAlign: 'right', padding: '12px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>TONNAGE (KG)</th>
                </tr>
              </thead>
              <tbody>
                {priorityProductSummary.length === 0 ? (
                  <tr><td colSpan={5} style={{ padding: 16, textAlign: 'center', color: '#64748b' }}>No dispatch products for these filters</td></tr>
                ) : priorityProductSummary.map(row => (
                  <tr key={row.product}>
                    <td style={{ padding: '12px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.product}</td>
                    <td style={{ padding: '12px 10px', fontSize: 12, borderBottom: '1px solid #1e293b' }}><SwiggyProductTagPill tag={row.tag} /></td>
                    <td style={{ padding: '12px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Math.round(row.qty).toLocaleString()}</td>
                    <td style={{ padding: '12px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Math.round(row.boxes).toLocaleString()}</td>
                    <td style={{ padding: '12px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{Math.round(row.tonnage).toLocaleString()}</td>
                  </tr>
                ))}
                {priorityProductSummary.length > 0 && (
                  <tr style={{ fontWeight: 700, borderTop: '2px solid #334155' }}>
                    <td style={{ padding: '12px 10px' }} colSpan={2}>TOTAL</td>
                    <td style={{ padding: '12px 10px', textAlign: 'right' }}>{Math.round(priorityProductSummary.reduce((sum, row) => sum + row.qty, 0)).toLocaleString()}</td>
                    <td style={{ padding: '12px 10px', textAlign: 'right' }}>{Math.round(priorityProductSummary.reduce((sum, row) => sum + row.boxes, 0)).toLocaleString()}</td>
                    <td style={{ padding: '12px 10px', textAlign: 'right' }}>{Math.round(priorityProductSummary.reduce((sum, row) => sum + row.tonnage, 0)).toLocaleString()}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="recent-orders" style={{ marginTop: 0, marginBottom: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div className="orders-title">Oil-Wise Dispatch Summary</div>
            <div className="chart-period">
              Consolidated across all pack sizes &amp; brands (Groundnut = all Groundnut variants + Dosa Spray, Sunflower, Sesame, Mustard, Olive, Coconut, Puja, Other) • {scopeLabel}
            </div>
          </div>
          <CSVButton makeRows={oilCSVRows} filename={`oil_wise_dispatch_summary_${oilPlatformFilter.toLowerCase()}.csv`} />
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              { id: 'all_active', label: 'Dispatched + Pending' },
              { id: 'dispatched', label: 'Dispatched Only (Delivered + In-Transit)' },
              { id: 'pending', label: 'Pending / Ready Only' },
              { id: 'all', label: 'All PO Statuses' },
            ].map(opt => {
              const active = oilStatusScope === opt.id
              return (
                <button
                  key={opt.id}
                  onClick={() => setOilStatusScope(opt.id)}
                  style={{
                    padding: '5px 12px', borderRadius: 18, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    background: active ? 'rgba(34,197,94,0.18)' : 'rgba(100,116,139,0.1)',
                    color: active ? '#4ade80' : '#94a3b8',
                    border: `1px solid ${active ? 'rgba(34,197,94,0.5)' : 'rgba(100,116,139,0.25)'}`,
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {['All', 'Amazon', 'Swiggy', 'Blinkit'].map(plat => {
              const active = oilPlatformFilter === plat
              return (
                <button
                  key={plat}
                  onClick={() => setOilPlatformFilter(plat)}
                  style={{
                    padding: '5px 12px', borderRadius: 18, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    background: active ? 'rgba(59,130,246,0.18)' : 'rgba(100,116,139,0.1)',
                    color: active ? '#60a5fa' : '#94a3b8',
                    border: `1px solid ${active ? 'rgba(59,130,246,0.5)' : 'rgba(100,116,139,0.25)'}`,
                  }}
                >
                  {plat === 'All' ? 'All Platforms' : plat}
                </button>
              )
            })}
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', minWidth: 680 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>OIL CATEGORY (CLICK TO EXPAND SKUS)</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>DISPATCHED (POs / KG)</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>PENDING (POs / KG)</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>TOTAL QTY</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>TOTAL BOXES</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>TOTAL TONNAGE (KG)</th>
                <th style={{ textAlign: 'right', padding: '10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #334155' }}>SHARE</th>
              </tr>
            </thead>
            <tbody>
              {oilSummary.rows.map(row => {
                const isExpanded = expandedOil === row.oilCategory
                return (
                  <Fragment key={row.oilCategory}>
                    <tr
                      onClick={() => row.variants.length > 0 && setExpandedOil(isExpanded ? null : row.oilCategory)}
                      style={{ cursor: row.variants.length > 0 ? 'pointer' : 'default' }}
                    >
                      <td style={{ padding: '11px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', fontWeight: 700, color: '#f1f5f9' }}>
                        <span style={{ display: 'inline-block', width: 16, fontSize: 10, color: '#94a3b8' }}>
                          {row.variants.length > 0 ? (isExpanded ? '▼' : '▶') : ''}
                        </span>
                        {row.oilCategory}
                        <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 500, color: '#64748b' }}>
                          ({row.variantCount} SKU{row.variantCount !== 1 ? 's' : ''})
                        </span>
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 12, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#4ade80' }}>
                        {row.dispatchedTonnage > 0 || row.dispatchedPoCount > 0
                          ? `${Math.round(row.dispatchedTonnage).toLocaleString()} KG · ${row.dispatchedPoCount} POs`
                          : '—'}
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 12, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: row.pendingTonnage > 0 ? '#facc15' : '#64748b' }}>
                        {row.pendingTonnage > 0 || row.pendingPoCount > 0
                          ? `${Math.round(row.pendingTonnage).toLocaleString()} KG · ${row.pendingPoCount} POs`
                          : '—'}
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        {Math.round(row.qty).toLocaleString()}
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                        {Math.round(row.boxes).toLocaleString()}
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 13, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: '#38bdf8' }}>
                        {Math.round(row.tonnage).toLocaleString()} KG
                      </td>
                      <td style={{ padding: '11px 10px', fontSize: 12, borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#cbd5e1' }}>
                        {row.tonnageSharePct.toFixed(1)}%
                      </td>
                    </tr>
                    {isExpanded && row.variants.map(v => (
                      <tr key={v.product} style={{ background: 'rgba(15, 23, 42, 0.55)' }}>
                        <td style={{ padding: '7px 10px 7px 32px', fontSize: 12, color: '#cbd5e1', borderBottom: '1px solid #1e293b' }}>
                          ↳ {v.product}
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#86efac', borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {v.dispatchedTonnage > 0 ? `${Math.round(v.dispatchedTonnage).toLocaleString()} KG (${Math.round(v.dispatchedQty).toLocaleString()}u)` : '—'}
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#fde047', borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {v.pendingTonnage > 0 ? `${Math.round(v.pendingTonnage).toLocaleString()} KG (${Math.round(v.pendingQty).toLocaleString()}u)` : '—'}
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#94a3b8', borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {Math.round(v.qty).toLocaleString()}
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#94a3b8', borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          {Math.round(v.boxes).toLocaleString()}
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#e2e8f0', borderBottom: '1px solid #1e293b', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {Math.round(v.tonnage).toLocaleString()} KG
                        </td>
                        <td style={{ padding: '7px 10px', fontSize: 11, color: '#64748b', borderBottom: '1px solid #1e293b', textAlign: 'right' }}>
                          {row.tonnage > 0 ? `${((v.tonnage / row.tonnage) * 100).toFixed(1)}%` : '0%'}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
              <tr style={{ borderTop: '2px solid #334155', fontWeight: 700, color: '#f1f5f9' }}>
                <td style={{ padding: '12px 10px' }}>TOTAL</td>
                <td style={{ padding: '12px 10px', textAlign: 'right', color: '#4ade80' }}>{Math.round(oilSummary.totals.dispatchedTonnage).toLocaleString()} KG</td>
                <td style={{ padding: '12px 10px', textAlign: 'right', color: '#facc15' }}>{Math.round(oilSummary.totals.pendingTonnage).toLocaleString()} KG</td>
                <td style={{ padding: '12px 10px', textAlign: 'right' }}>{Math.round(oilSummary.totals.qty).toLocaleString()}</td>
                <td style={{ padding: '12px 10px', textAlign: 'right' }}>{Math.round(oilSummary.totals.boxes).toLocaleString()}</td>
                <td style={{ padding: '12px 10px', textAlign: 'right', color: '#38bdf8' }}>{Math.round(oilSummary.totals.tonnage).toLocaleString()} KG</td>
                <td style={{ padding: '12px 10px', textAlign: 'right' }}>100%</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="recent-orders" style={{ marginTop: 0, marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">Tonnage Reconciliation</div>
          <div className="chart-period">by Invoice Date • {scopeLabel} • matches total tonnage on Dashboard/Inventory</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Tonnage (KG)</th>
              <th style={{ textAlign: 'right' }}>% of Total</th>
              <th style={{ textAlign: 'right' }}>POs</th>
            </tr>
          </thead>
          <tbody>
            {tonnageByStatus.map(row => (
              <tr key={row.status}>
                <td>{row.status}</td>
                <td style={{ textAlign: 'right' }}>{Math.round(row.tonnage).toLocaleString()}</td>
                <td style={{ textAlign: 'right' }}>{totalRecon ? Math.round(row.tonnage / totalRecon * 100) : 0}%</td>
                <td style={{ textAlign: 'right' }}>{row.count}</td>
              </tr>
            ))}
            <tr style={{ borderTop: '2px solid #334155', fontWeight: 700 }}>
              <td>TOTAL</td>
              <td style={{ textAlign: 'right' }}>{Math.round(totalRecon).toLocaleString()}</td>
              <td style={{ textAlign: 'right' }}>100%</td>
              <td style={{ textAlign: 'right' }}>{tonnageByStatus.reduce((s, r) => s + r.count, 0)}</td>
            </tr>
          </tbody>
        </table>
        <div style={{ fontSize: 11, color: '#64748b', marginTop: 8 }}>
          The 4 cards above use <b>PO Released Date</b> (all-time on "All"); this table uses <b>Invoice Date</b>. The gap vs the cards = tonnage in non-dispatch statuses (e.g. RTO, Open) + rows whose released date ≠ invoice date.
        </div>
      </div>

      <div className="recent-orders">
        <div className="orders-header">
          <div className="orders-title">Ready for Dispatch / Pending for Dispatch &amp; Schedule</div>
          <div className="chart-period">{filteredPendingData.length} lines{pendingFilter ? ` • ${pendingFilter}` : ''}{isPendingSwiggy && pendingSwiggyTagFilter !== SWIGGY_TAG_ALL ? ` • ${pendingSwiggyTagFilter}` : ''} • Status: Ready for Dispatch, Pending for Dispatch, Pending for Schedule</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <button
            onClick={() => {
              setPendingFilter(null)
              setPendingSwiggyTagFilter(SWIGGY_TAG_ALL)
            }}
            style={{ padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: 'pointer', background: pendingFilter === null ? 'rgba(59,130,246,0.2)' : 'rgba(100,116,139,0.1)', color: pendingFilter === null ? '#3b82f6' : '#94a3b8', border: pendingFilter === null ? '1px solid rgba(59,130,246,0.5)' : '1px solid rgba(100,116,139,0.2)' }}
          >
            All Platforms
          </button>
          {pendingPlatformData.map(p => (
            <button
              key={p.platform}
              onClick={() => {
                const next = pendingFilter === p.platform ? null : p.platform
                setPendingFilter(next)
                if (!isSwiggyPlatform(next)) setPendingSwiggyTagFilter(SWIGGY_TAG_ALL)
              }}
              style={{ padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', background: pendingFilter === p.platform ? 'rgba(59,130,246,0.2)' : 'rgba(59,130,246,0.1)', color: pendingFilter === p.platform ? '#60a5fa' : '#3b82f6', border: pendingFilter === p.platform ? '1px solid rgba(59,130,246,0.5)' : '1px solid rgba(59,130,246,0.2)' }}
            >
              {p.platform} • {p.pos} POs
            </button>
          ))}
        </div>
        {isPendingSwiggy && (
          <SwiggyTagFilterBar
            value={pendingSwiggyTagFilter}
            onChange={setPendingSwiggyTagFilter}
            counts={pendingSwiggyTagCounts}
          />
        )}
        <DataTable
          columns={[
            { key: 'po', label: 'PO #', accessor: r => r['PO Number'], render: r => <PONumberLink row={r} onOpenPO={onOpenPO} /> },
            { key: 'city', label: 'City', accessor: r => r['City'] },
            { key: 'platform', label: 'Platform', accessor: r => r['Platform'] },
            { key: 'productTag', label: 'Product Tag', accessor: r => getLineProductTag(r) || 'zzz', exportAccessor: r => getLineProductTag(r) || '—', render: r => <SwiggyProductTagPill tag={getLineProductTag(r)} /> },
            { key: 'boxType', label: 'Box Type', accessor: r => getBoxType(r) },
            { key: 'product', label: 'Product', accessor: r => r['Product'], render: r => <span style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r['Product']}</span>, filterable: true },
            { key: 'qty', label: 'PO Qty', accessor: r => num(r['PO Qty']), align: 'right' },
            { key: 'tonnage', label: 'Tonnage', accessor: r => num(r['Tonnage']), align: 'right' },
            { key: 'box', label: 'Box', accessor: r => num(r['Box Count']), align: 'right' },
            {
              key: 'liveStock',
              label: 'Live Stock / DOI',
              align: 'right',
              accessor: r => getLiveStockForRow(r).stockQty ?? -1,
              exportAccessor: r => {
                const { stockQty, doi } = getLiveStockForRow(r)
                return stockQty == null ? '' : `${stockQty}u (${doi != null ? doi.toFixed(1) + 'd' : 'no DRR'})`
              },
              render: r => {
                const { stockQty, doi } = getLiveStockForRow(r)
                if (stockQty == null) return <span style={{ color: '#64748b' }}>—</span>
                const color = stockQty === 0 ? '#f87171' : (doi != null && doi < 7) ? '#fb923c' : '#4ade80'
                return (
                  <span style={{ color, fontWeight: 600, fontSize: 12, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {Math.round(stockQty).toLocaleString()}u{doi != null ? ` · ${doi.toFixed(1)}d` : ''}
                  </span>
                )
              },
            },
            {
              key: 'rtoRisk',
              label: 'RTO Risk',
              accessor: r => getRTRiskForRow(r).score,
              exportAccessor: r => { const k = getRTRiskForRow(r); return `${k.level} (${k.score})` },
              render: r => {
                const k = getRTRiskForRow(r)
                return <span style={{ padding: '2px 7px', borderRadius: 12, fontSize: 10, fontWeight: 700, background: k.bg, color: k.color, whiteSpace: 'nowrap' }}>{k.level} ({k.score})</span>
              },
            },
            { key: 'mrp', label: 'MRP', accessor: r => r['MRP'] || '—', align: 'right' },
            { key: 'cost', label: 'Unit Cost', accessor: r => r['Unit Cost'] || '—', align: 'right' },
            { key: 'appt', label: 'Appointment / Status', accessor: r => r['Appointment Date(MM-DD-YYYY)'] || r['Status'], render: r => r['Appointment Date(MM-DD-YYYY)'] ? r['Appointment Date(MM-DD-YYYY)'] : <span style={{ color: '#eab308' }}>{r['Status']}</span> },
            { key: 'priority', label: 'Priority', accessor: r => priorityFor(r).rank, exportAccessor: r => priorityFor(r).label, render: r => <PriorityPill rank={priorityFor(r).rank} /> },
          ]}
          rows={filteredPendingData}
          pageSize={10}
          filename="pending_dispatch_schedule.csv"
          onRowClick={onOpenPO}
          emptyMessage="No ready or pending records"
        />
      </div>
    </>
  )
}
