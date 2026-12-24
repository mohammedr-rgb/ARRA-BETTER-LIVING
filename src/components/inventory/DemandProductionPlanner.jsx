import { useCallback, useEffect, useMemo, useState } from 'react'
import { DataTable } from '../DataTable'
import { CSVButton, StatCard } from '../ui'
import {
  buildDemandAndInventoryPlan,
  buildDetailedPlanCsvLines,
  buildDetailedPlanWorkbookSheets,
} from '../../lib/v2/demandPlanning'
import { downloadCSV, downloadMultiSheetXLSX } from '../../lib/utils'
import { useSalesFeed } from '../../lib/v2/salesFeedState'

const PLATFORM_COLORS = {
  Blinkit: '#b45309',
  'Amazon Vendor': '#1d4ed8',
  'Swiggy Instamart': '#c2410c',
}

const PLAN_BADGE = {
  'Urgent Produce': { bg: 'rgba(220, 38, 38, 0.10)', color: '#b91c1c', border: 'rgba(220, 38, 38, 0.30)' },
  'Refill Soon': { bg: 'rgba(217, 119, 6, 0.10)', color: '#b45309', border: 'rgba(217, 119, 6, 0.30)' },
  'PO Covered': { bg: 'rgba(2, 132, 199, 0.10)', color: '#0369a1', border: 'rgba(2, 132, 199, 0.30)' },
  Healthy: { bg: 'rgba(22, 163, 74, 0.10)', color: '#15803d', border: 'rgba(22, 163, 74, 0.30)' },
  Overstock: { bg: 'rgba(126, 34, 206, 0.10)', color: '#7e22ce', border: 'rgba(126, 34, 206, 0.30)' },
}

const REFILL_BADGE = {
  'Urgent: No Stock PO': { bg: 'rgba(220, 38, 38, 0.12)', color: '#b91c1c', border: 'rgba(220, 38, 38, 0.32)' },
  'Urgent Refill': { bg: 'rgba(234, 88, 12, 0.12)', color: '#c2410c', border: 'rgba(234, 88, 12, 0.32)' },
  'Refill Soon': { bg: 'rgba(217, 119, 6, 0.12)', color: '#b45309', border: 'rgba(217, 119, 6, 0.32)' },
  'Incoming PO Covered': { bg: 'rgba(2, 132, 199, 0.10)', color: '#0369a1', border: 'rgba(2, 132, 199, 0.30)' },
  Healthy: { bg: 'rgba(22, 163, 74, 0.10)', color: '#15803d', border: 'rgba(22, 163, 74, 0.30)' },
  Overstock: { bg: 'rgba(126, 34, 206, 0.10)', color: '#7e22ce', border: 'rgba(126, 34, 206, 0.30)' },
  'No Stock Feed': { bg: 'rgba(100, 116, 139, 0.12)', color: '#475569', border: 'rgba(100, 116, 139, 0.30)' },
}

const number = (value, digits = 0) => (value == null || !Number.isFinite(value))
  ? '—'
  : Number(value).toLocaleString('en-IN', { maximumFractionDigits: digits })

const dohTextColor = (doh) => {
  if (doh == null) return '#64748b'
  if (doh === 0) return '#dc2626'
  if (doh < 7) return '#c2410c'
  if (doh < 14) return '#b45309'
  if (doh > 45) return '#7e22ce'
  return '#15803d'
}

const controlStyle = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-primary)',
  padding: '6px 10px',
  fontSize: 12,
}

export default function DemandProductionPlanner({ masterPoRows = [], globalPlatform = 'All', onOpenPO }) {
  const { config, sourceData, loading, lastSynced, refresh } = useSalesFeed()
  const [targetCoverDays, setTargetCoverDays] = useState(15)
  const [planFilter, setPlanFilter] = useState('All')
  const [planSearch, setPlanSearch] = useState('')
  const [cityFilter, setCityFilter] = useState('All')
  const [invPlatformFilter, setInvPlatformFilter] = useState(globalPlatform || 'All')
  const [expandedPlatform, setExpandedPlatform] = useState(null)
  const [drillSearch, setDrillSearch] = useState('')
  const [refillFilter, setRefillFilter] = useState('All')
  const [invSearch, setInvSearch] = useState('')

  useEffect(() => {
    setInvPlatformFilter(globalPlatform || 'All')
    setExpandedPlatform(null)
  }, [globalPlatform])

  const effectivePoRows = useMemo(
    () => (masterPoRows?.length ? masterPoRows : (sourceData.consultantRows || [])),
    [masterPoRows, sourceData.consultantRows],
  )

  const plan = useMemo(() => buildDemandAndInventoryPlan({
    salesRows: sourceData.sales,
    inventoryRows: sourceData.inventory,
    masterPoRows: effectivePoRows,
    aliases: config.platformAliases,
    targetCoverDays,
    safetyDays: 0,
    cityFilter,
  }), [sourceData.sales, sourceData.inventory, effectivePoRows, config.platformAliases, targetCoverDays, cityFilter])

  const cityOptions = useMemo(() => {
    if (globalPlatform && globalPlatform !== 'All') {
      return plan.citiesByPlatform?.[globalPlatform] || plan.availableCities || []
    }
    return plan.availableCities || []
  }, [plan.availableCities, plan.citiesByPlatform, globalPlatform])

  useEffect(() => {
    if (cityFilter !== 'All' && cityOptions.length > 0 && !cityOptions.includes(cityFilter)) {
      setCityFilter('All')
    }
  }, [cityFilter, cityOptions])

  const citySlug = useMemo(
    () => (cityFilter !== 'All' ? `_${cityFilter.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}` : ''),
    [cityFilter],
  )

  const downloadDetailedCsv = useCallback(() => {
    downloadCSV(buildDetailedPlanCsvLines(plan), `production_plan_detailed${citySlug}.csv`)
  }, [plan, citySlug])

  const downloadDetailedXlsx = useCallback(() => {
    downloadMultiSheetXLSX(buildDetailedPlanWorkbookSheets(plan), `production_plan_detailed${citySlug}.xlsx`)
  }, [plan, citySlug])

  const filteredPlanRows = useMemo(() => {
    const q = planSearch.trim().toLowerCase()
    return plan.productionPlanRows.filter(row => {
      if (planFilter === 'Need Production' && row.planQty <= 0) return false
      else if (planFilter !== 'All' && planFilter !== 'Need Production' && row.planStatus !== planFilter) return false
      if (q && !`${row.canonicalName} ${row.platforms.join(' ')}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [plan.productionPlanRows, planFilter, planSearch])

  const planStatusCounts = useMemo(() => {
    const counts = { All: plan.productionPlanRows.length, 'Need Production': 0 }
    for (const r of plan.productionPlanRows) {
      if (r.planQty > 0) counts['Need Production']++
      counts[r.planStatus] = (counts[r.planStatus] || 0) + 1
    }
    return counts
  }, [plan.productionPlanRows])

  const filteredInvRows = useMemo(() => {
    const q = invSearch.trim().toLowerCase()
    return plan.platformSkuInventory.filter(row => {
      if (invPlatformFilter !== 'All' && row.platform !== invPlatformFilter) return false
      if (refillFilter !== 'All' && row.refillStatus !== refillFilter) return false
      if (q && !`${row.canonicalName} ${row.itemCode} ${row.platform} ${row.poRecords.map(p => p.poNumber).join(' ')}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [plan.platformSkuInventory, invPlatformFilter, refillFilter, invSearch])

  const expandedPlatformSkuRows = useMemo(() => {
    if (!expandedPlatform) return []
    const q = drillSearch.trim().toLowerCase()
    return plan.platformSkuInventory.filter(row => {
      if (expandedPlatform !== 'ALL' && row.platform !== expandedPlatform) return false
      if (q && !`${row.canonicalName} ${row.itemCode} ${row.platform} ${row.poRecords.map(p => p.poNumber).join(' ')}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [plan.platformSkuInventory, expandedPlatform, drillSearch])

  const handleTogglePlatformDrill = useCallback((platformName) => {
    setDrillSearch('')
    setExpandedPlatform(curr => {
      const next = curr === platformName ? null : platformName
      if (next && next !== 'ALL') setInvPlatformFilter(next)
      else if (!next && globalPlatform === 'All') setInvPlatformFilter('All')
      return next
    })
  }, [globalPlatform])

  const refillCounts = useMemo(() => {
    const counts = { All: plan.platformSkuInventory.length }
    for (const r of plan.platformSkuInventory) {
      if (invPlatformFilter !== 'All' && r.platform !== invPlatformFilter) continue
      counts[r.refillStatus] = (counts[r.refillStatus] || 0) + 1
    }
    if (invPlatformFilter !== 'All') {
      counts.All = plan.platformSkuInventory.filter(r => r.platform === invPlatformFilter).length
    }
    return counts
  }, [plan.platformSkuInventory, invPlatformFilter])

  const planColumns = [
    {
      key: 'canonicalName',
      label: 'Product / SKU',
      accessor: r => r.canonicalName,
      render: r => (
        <div style={{ maxWidth: 250 }}>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.canonicalName}>
            {r.canonicalName}
          </div>
          <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
            {r.platforms.join(' · ')} · {r.unitsPerBox} u/box · {r.kgPerUnit} kg/u
          </div>
        </div>
      ),
    },
    {
      key: 'avgMonthlySalesQty',
      label: 'Avg Monthly Sales (Qty & KG)',
      align: 'right',
      accessor: r => r.avgMonthlySalesQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#15803d' }}>{number(r.avgMonthlySalesQty, 0)} u/mo</div>
          <div style={{ fontSize: 10, color: '#475569' }}>{number(r.avgMonthlySalesTonnageKg, 1)} KG/mo · 91d: {number(r.sales91dUnits)} u</div>
        </div>
      ),
    },
    {
      key: 'forecast15dDemand',
      label: '15d Forecast (Qty & KG)',
      align: 'right',
      accessor: r => r.forecast15dDemand,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#0369a1' }}>{number(r.forecast15dDemand)} u</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>
            {number(r.forecast15dTonnageKg, 1)} KG
            {r.trendPct != null && (
              <span style={{ marginLeft: 5, fontWeight: 700, color: r.trendPct >= 0 ? '#15803d' : '#dc2626' }}>
                ({r.trendPct >= 0 ? '▲' : '▼'}{Math.abs(r.trendPct).toFixed(0)}%)
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'stockHoldQty',
      label: 'Stock Hold',
      align: 'right',
      accessor: r => r.stockHoldQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: r.stockHoldQty === 0 ? '#dc2626' : 'var(--text-primary)' }}>{number(r.stockHoldQty)} u</div>
          <div style={{ fontSize: 10, color: dohTextColor(r.daysOnStockHold), fontWeight: 600 }}>
            {r.daysOnStockHold != null ? `${r.daysOnStockHold.toFixed(1)}d DOH (91d)` : '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'openPoQty',
      label: 'Open POs',
      align: 'right',
      accessor: r => r.openPoQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#334155', fontWeight: 600 }}>In: {number(r.incomingPoQty)} u</div>
          {r.noStockBacklogQty > 0 ? (
            <div style={{ fontSize: 10, color: '#dc2626', fontWeight: 700 }}>No Stock: {number(r.noStockBacklogQty)}</div>
          ) : (
            <div style={{ fontSize: 10, color: '#64748b' }}>{r.nextAppointmentDate ? `Appt ${r.nextAppointmentDate}` : 'No backlog'}</div>
          )}
        </div>
      ),
    },
    {
      key: 'planQty',
      label: `Production Plan (${targetCoverDays}d)`,
      align: 'right',
      accessor: r => r.planQty,
      render: r => r.planQty > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 800, fontSize: 13, color: '#1d4ed8' }}>{number(r.planQty)} u</div>
          <div style={{ fontSize: 10, color: '#b45309', fontWeight: 600 }}>{number(r.planBoxes)} boxes · {number(r.planTonnageKg, 1)} KG</div>
        </div>
      ) : <span style={{ color: '#64748b' }}>0</span>,
    },
    {
      key: 'normalBoxCount',
      label: 'Box Split (Normal / White)',
      align: 'right',
      accessor: r => r.normalBoxCount + r.whiteBoxCount,
      render: r => r.planQty > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', fontSize: 11 }}>
          <div style={{ color: '#15803d', fontWeight: 600 }}>Normal: {number(r.normalBoxCount)}b ({number(r.normalBoxQty)}u)</div>
          <div style={{ color: '#475569' }}>White: {number(r.whiteBoxCount)}b ({number(r.whiteBoxQty)}u)</div>
        </div>
      ) : '—',
    },
    {
      key: 'planStatus',
      label: 'Priority',
      accessor: r => r.planStatus,
      render: r => {
        const b = PLAN_BADGE[r.planStatus] || PLAN_BADGE.Healthy
        return (
          <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: b.bg, color: b.color, border: `1px solid ${b.border}`, whiteSpace: 'nowrap' }}>
            {r.planStatus}
          </span>
        )
      },
    },
  ]

  const platformInvColumns = [
    {
      key: 'platform',
      label: 'Platform',
      accessor: r => r.platform,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#94a3b8'
        return (
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: `${c}20`, color: c, border: `1px solid ${c}44`, whiteSpace: 'nowrap' }}>
            {r.platform}
          </span>
        )
      },
    },
    {
      key: 'canonicalName',
      label: 'SKU / Product',
      accessor: r => r.canonicalName,
      render: r => (
        <div style={{ maxWidth: 250 }}>
          <div style={{ fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.canonicalName}>
            {r.canonicalName}
          </div>
          {r.itemCode && <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>{r.itemCode}</div>}
        </div>
      ),
    },
    {
      key: 'sales91dUnits',
      label: '91d Sales',
      align: 'right',
      accessor: r => r.sales91dUnits,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{number(r.sales91dUnits)} u</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>Last 30d: {number(r.w3Units)} u</div>
        </div>
      ),
    },
    {
      key: 'stockHoldQty',
      label: 'Stock Hold (Units)',
      align: 'right',
      accessor: r => r.stockHoldQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: r.hasStockFeed && r.stockHoldQty === 0 ? '#dc2626' : 'var(--text-primary)' }}>
            {r.hasStockFeed ? number(r.stockHoldQty) : '—'}
          </div>
          {r.totalNodes > 0 && (
            <div style={{ fontSize: 10, color: r.oosNodes > 0 ? '#c2410c' : '#64748b' }}>
              {r.oosNodes}/{r.totalNodes} nodes OOS
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'rr91d',
      label: 'Daily RR (91d)',
      align: 'right',
      accessor: r => r.rr91d,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#0369a1' }}>{number(r.rr91d, 1)} / day</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>30d RR: {number(r.last30dRunRate, 1)}/d</div>
        </div>
      ),
    },
    {
      key: 'daysOnStockHold',
      label: 'DOH (91d RR)',
      align: 'right',
      accessor: r => r.daysOnStockHold ?? 99999,
      render: r => {
        if (r.daysOnStockHold == null) return <span style={{ color: '#64748b' }}>—</span>
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 800, color: dohTextColor(r.daysOnStockHold) }}>{r.daysOnStockHold.toFixed(1)}d</div>
            {r.dohWithPo91d != null && r.incomingPoQty > 0 && (
              <div style={{ fontSize: 10, color: '#64748b' }}>+PO: {r.dohWithPo91d.toFixed(1)}d</div>
            )}
          </div>
        )
      },
    },
    {
      key: 'openPoQty',
      label: 'Open PO Qty & Details',
      align: 'right',
      accessor: r => r.openPoQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', minWidth: 135 }}>
          <div style={{ fontWeight: 700, color: r.openPoQty > 0 ? 'var(--text-primary)' : '#64748b' }}>
            {number(r.openPoQty)} u {r.poCount > 0 ? `(${r.poCount} PO${r.poCount > 1 ? 's' : ''})` : ''}
          </div>
          {r.poRecords.length > 0 && (
            <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 3 }}>
              {r.poRecords.slice(0, 2).map(p => (
                <button
                  key={p.poNumber}
                  type="button"
                  onClick={() => onOpenPO?.({ 'PO Number': p.poNumber })}
                  title={`${p.poNumber}: ${p.qty}u (${p.status})`}
                  style={{ background: 'rgba(37,99,235,0.10)', border: '1px solid rgba(37,99,235,0.32)', color: '#1d4ed8', borderRadius: 4, padding: '1px 5px', fontSize: 10, cursor: 'pointer', fontFamily: 'monospace', fontWeight: 600 }}
                >
                  {p.poNumber} ({p.qty})
                </button>
              ))}
              {r.poRecords.length > 2 && <span style={{ fontSize: 10, color: '#64748b' }}>+{r.poRecords.length - 2}</span>}
            </div>
          )}
          {r.noStockBacklogQty > 0 && (
            <div style={{ fontSize: 10, color: '#dc2626', fontWeight: 700 }}>No Stock in Gem: {number(r.noStockBacklogQty)}</div>
          )}
        </div>
      ),
    },
    {
      key: 'nextAppointmentDate',
      label: 'Appointment Date',
      accessor: r => r.nextAppointmentDate || '9999-12-31',
      render: r => r.nextAppointmentDate
        ? <span style={{ color: '#0369a1', fontWeight: 700, whiteSpace: 'nowrap' }}>{r.nextAppointmentDate}</span>
        : <span style={{ color: '#64748b', fontSize: 11 }}>{r.openPoQty > 0 ? 'Pending Appt' : '—'}</span>,
    },
    {
      key: 'recommendedTonnageKg',
      label: `${targetCoverDays}d Plan (Qty & KG)`,
      align: 'right',
      accessor: r => r.recommendedTonnageKg,
      render: r => r.recommendedPlanQty > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#1d4ed8' }}>{number(r.recommendedPlanQty)} u ({number(r.recommendedBoxes)}b)</div>
          <div style={{ fontSize: 10, color: '#b45309', fontWeight: 600 }}>{number(r.recommendedTonnageKg, 1)} KG</div>
        </div>
      ) : <span style={{ color: '#64748b' }}>0</span>,
    },
    {
      key: 'refillAction',
      label: 'Refill Plan & Action',
      accessor: r => r.refillStatus,
      exportAccessor: r => `${r.refillStatus}: ${r.refillAction}`,
      render: r => {
        const b = REFILL_BADGE[r.refillStatus] || REFILL_BADGE.Healthy
        return (
          <div style={{ maxWidth: 280 }}>
            <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700, background: b.bg, color: b.color, border: `1px solid ${b.border}` }}>
              {r.refillStatus}
            </span>
            <div style={{ fontSize: 11, color: '#475569', marginTop: 3, lineHeight: 1.35 }}>{r.refillAction}</div>
          </div>
        )
      },
    },
  ]

  return (
    <div style={{ marginTop: 24 }}>
      {/* PLATFORM-WISE RR & DOH SUMMARY (91-DAY SALES BASIS) */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="orders-title">
              Platform-Wise Run Rate (RR) &amp; Days on Hand (DOH) — 91-Day Sales
              {cityFilter !== 'All' && (
                <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: '#1d4ed8' }}>
                  · {cityFilter}
                </span>
              )}
            </div>
            <div className="chart-period">
              91-Day (Last 3 Months) Window: {plan.windows.last91d?.label || `${plan.windows.w1.label} → ${plan.windows.w3.label}`} · Daily RR = 91d Sales ÷ 91 · DOH = Stock Hold ÷ 91d RR · Click any platform row to expand SKU details below
              {cityFilter !== 'All' && ' · City-level stock is tracked for Swiggy Instamart & Blinkit (Amazon Vendor stock feed is national)'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, color: '#475569', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              City
              <select aria-label="City filter" value={cityFilter} onChange={e => setCityFilter(e.target.value)} style={controlStyle}>
                <option value="All">All Cities ({cityOptions.length})</option>
                {cityOptions.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            {cityFilter !== 'All' && (
              <button
                type="button"
                onClick={() => setCityFilter('All')}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: 'rgba(217, 119, 6, 0.12)',
                  color: '#b45309',
                  border: '1px solid rgba(217, 119, 6, 0.30)',
                }}
              >
                City: {cityFilter} · ✕ Clear
              </button>
            )}
            {expandedPlatform && (
              <button
                type="button"
                onClick={() => { setExpandedPlatform(null); if (globalPlatform === 'All') setInvPlatformFilter('All') }}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: 'rgba(37, 99, 235, 0.10)',
                  color: '#1d4ed8',
                  border: '1px solid rgba(37, 99, 235, 0.30)',
                }}
              >
                Showing {expandedPlatform === 'ALL' ? 'All Platforms' : expandedPlatform} SKUs · ✕ Close
              </button>
            )}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Platform</th>
                <th style={{ textAlign: 'right' }}>SKUs</th>
                <th style={{ textAlign: 'right' }}>91d Sales (Units)</th>
                <th style={{ textAlign: 'right' }}>Last 30d Sales</th>
                <th style={{ textAlign: 'right' }}>Daily RR (91d)</th>
                <th style={{ textAlign: 'right' }}>30d RR</th>
                <th style={{ textAlign: 'right' }}>Stock Hold (Units)</th>
                <th style={{ textAlign: 'right' }}>DOH (91d RR)</th>
                <th style={{ textAlign: 'right' }}>Open POs</th>
                <th style={{ textAlign: 'right' }}>DOH (Stock + PO)</th>
                <th style={{ textAlign: 'right' }}>{targetCoverDays}d Plan</th>
              </tr>
            </thead>
            <tbody>
              {(plan.platformSummaryRows || []).length === 0 ? (
                <tr>
                  <td colSpan={11} style={{ textAlign: 'center', padding: 18, color: '#64748b' }}>
                    {loading ? 'Syncing platform-wise 91-day sales, inventory, and open PO feeds…' : 'No platform RR / DOH rows available yet.'}
                  </td>
                </tr>
              ) : (
                <>
                  {(plan.platformSummaryRows || []).map(row => {
                    const c = PLATFORM_COLORS[row.platform] || '#475569'
                    const active = expandedPlatform === row.platform
                    return (
                      <tr
                        key={row.platform}
                        onClick={() => handleTogglePlatformDrill(row.platform)}
                        style={{
                          cursor: 'pointer',
                          background: active ? 'rgba(37, 99, 235, 0.08)' : undefined,
                        }}
                        title={`Click to ${active ? 'hide' : 'show'} ${row.skuCount} SKU details for ${row.platform}`}
                      >
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: `${c}18`, color: c, border: `1px solid ${c}44`, whiteSpace: 'nowrap' }}>
                            <span>{active ? '▾' : '▸'}</span>
                            <span>{row.platform}</span>
                          </span>
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{row.skuCount}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{number(row.sales91dUnits)} u</td>
                        <td style={{ textAlign: 'right', color: '#475569', fontVariantNumeric: 'tabular-nums' }}>{number(row.w3Units)} u</td>
                        <td style={{ textAlign: 'right', fontWeight: 800, color: '#0369a1', fontVariantNumeric: 'tabular-nums' }}>{number(row.rr91d, 1)} / day</td>
                        <td style={{ textAlign: 'right', color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{number(row.rr30d, 1)} / day</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {number(row.stockHoldQty)} u
                          {row.totalNodes > 0 && (
                            <div style={{ fontSize: 10, color: row.oosNodes > 0 ? '#c2410c' : '#64748b', fontWeight: 500 }}>
                              {row.oosNodes}/{row.totalNodes} OOS nodes
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 800, color: dohTextColor(row.doh91d), fontVariantNumeric: 'tabular-nums' }}>
                          {row.doh91d != null ? `${row.doh91d.toFixed(1)}d` : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          <span style={{ fontWeight: 700 }}>{number(row.openPoQty)} u</span>
                          {row.noStockBacklogQty > 0 && (
                            <div style={{ fontSize: 10, color: '#dc2626', fontWeight: 700 }}>No Stock: {number(row.noStockBacklogQty)}</div>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: dohTextColor(row.dohWithPo91d), fontVariantNumeric: 'tabular-nums' }}>
                          {row.dohWithPo91d != null ? `${row.dohWithPo91d.toFixed(1)}d` : '—'}
                        </td>
                        <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          <span style={{ fontWeight: 700, color: row.recommendedPlanQty > 0 ? '#1d4ed8' : '#64748b' }}>
                            {number(row.recommendedPlanQty)} u
                          </span>
                          {row.recommendedBoxes > 0 && (
                            <div style={{ fontSize: 10, color: '#b45309', fontWeight: 600 }}>{number(row.recommendedBoxes)}b</div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  <tr
                    onClick={() => handleTogglePlatformDrill('ALL')}
                    style={{
                      background: expandedPlatform === 'ALL' ? 'rgba(37, 99, 235, 0.10)' : 'rgba(37, 99, 235, 0.06)',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                    title="Click to show all platform SKU details below"
                  >
                    <td style={{ borderTop: '2px solid var(--border)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <span>{expandedPlatform === 'ALL' ? '▾' : '▸'}</span>
                        <span>ALL PLATFORMS</span>
                      </span>
                    </td>
                    <td style={{ textAlign: 'right', borderTop: '2px solid var(--border)' }}>
                      {(plan.platformSummaryRows || []).reduce((s, r) => s + r.skuCount, 0)}
                    </td>
                    <td style={{ textAlign: 'right', borderTop: '2px solid var(--border)' }}>{number(plan.totals.sales91dUnits)} u</td>
                    <td style={{ textAlign: 'right', borderTop: '2px solid var(--border)' }}>{number(plan.totals.w3Units)} u</td>
                    <td style={{ textAlign: 'right', color: '#0369a1', borderTop: '2px solid var(--border)' }}>{number(plan.totals.rr91d, 1)} / day</td>
                    <td style={{ textAlign: 'right', color: '#64748b', borderTop: '2px solid var(--border)' }}>{number(plan.totals.rr30d, 1)} / day</td>
                    <td style={{ textAlign: 'right', borderTop: '2px solid var(--border)' }}>{number(plan.totals.stockHoldQty)} u</td>
                    <td style={{ textAlign: 'right', color: dohTextColor(plan.totals.doh91d), borderTop: '2px solid var(--border)' }}>
                      {plan.totals.doh91d != null ? `${plan.totals.doh91d.toFixed(1)}d` : '—'}
                    </td>
                    <td style={{ textAlign: 'right', borderTop: '2px solid var(--border)' }}>{number(plan.totals.openPoQty)} u</td>
                    <td style={{ textAlign: 'right', color: dohTextColor(plan.totals.dohWithPo91d), borderTop: '2px solid var(--border)' }}>
                      {plan.totals.dohWithPo91d != null ? `${plan.totals.dohWithPo91d.toFixed(1)}d` : '—'}
                    </td>
                    <td style={{ textAlign: 'right', color: '#1d4ed8', borderTop: '2px solid var(--border)' }}>{number(plan.totals.planQty)} u</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        {expandedPlatform && (
          <div style={{ marginTop: 16, paddingTop: 16, borderTop: '2px solid rgba(37, 99, 235, 0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-primary)' }}>
                  {expandedPlatform === 'ALL' ? 'All Platforms' : expandedPlatform}
                  {cityFilter !== 'All' ? ` (${cityFilter})` : ''} — SKU-Level 91d Run Rate, DOH &amp; Open PO Details ({expandedPlatformSkuRows.length} SKUs)
                </div>
                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                  91d Sales ({plan.windows.last91d?.label}){cityFilter !== 'All' ? ` · City: ${cityFilter}` : ''} · Daily RR = 91d Sales ÷ 91 · DOH = Stock Hold ÷ 91d RR
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="search"
                  aria-label="Filter expanded platform SKUs"
                  value={drillSearch}
                  onChange={e => setDrillSearch(e.target.value)}
                  placeholder="Search SKU or PO #…"
                  style={{ ...controlStyle, minWidth: 190 }}
                />
                <button
                  type="button"
                  onClick={() => { setExpandedPlatform(null); if (globalPlatform === 'All') setInvPlatformFilter('All') }}
                  style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 8, color: '#475569', padding: '6px 10px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                >
                  ✕ Collapse
                </button>
              </div>
            </div>
            <DataTable
              columns={platformInvColumns}
              rows={expandedPlatformSkuRows}
              pageSize={20}
              filename={`${(expandedPlatform === 'ALL' ? 'all_platforms' : expandedPlatform.toLowerCase().replace(/\s+/g, '_'))}${citySlug}_sku_rr_doh.csv`}
              emptyMessage="No SKUs match your search in this platform."
            />
          </div>
        )}
      </section>

      {/* SECTION 1: DEMAND PLANNING & PRODUCTION PLAN */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="orders-title">
              Demand Planning &amp; Production Plan (Summary)
              {cityFilter !== 'All' && (
                <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: '#1d4ed8' }}>
                  · {cityFilter}
                </span>
              )}
            </div>
            <div className="chart-period">
              Last 3 Months / 91d Sales ({plan.windows.last91d?.label}) · Daily RR = 91d Sales ÷ 91 · Next {targetCoverDays}d Forecast = {targetCoverDays} × 91d RR (No Buffer){cityFilter !== 'All' ? ` · Filtered to ${cityFilter}` : ''}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, color: '#475569', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
              Forecast Horizon
              <select value={targetCoverDays} onChange={e => setTargetCoverDays(Number(e.target.value))} style={controlStyle}>
                <option value={15}>15d (No Buffer)</option>
                <option value={20}>20d</option>
                <option value={30}>30d</option>
              </select>
            </label>
            <input
              type="search"
              aria-label="Search production plan"
              value={planSearch}
              onChange={e => setPlanSearch(e.target.value)}
              placeholder="Search SKU or platform…"
              style={{ ...controlStyle, minWidth: 180 }}
            />
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              style={{ background: '#2563eb', border: 0, borderRadius: 8, padding: '8px 12px', color: '#fff', fontSize: 12, fontWeight: 700, cursor: loading ? 'wait' : 'pointer' }}
            >
              {loading ? 'Syncing…' : '↻ Sync Live Feeds'}
            </button>
            <CSVButton
              makeRows={() => buildDetailedPlanCsvLines(plan)}
              filename={`production_plan_detailed${citySlug}.csv`}
            >
              ⬇ Download Plan
            </CSVButton>
          </div>
        </div>

        <div className="stats-grid" style={{ marginTop: 0, marginBottom: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))' }}>
          <StatCard
            label="Recommended Production Qty"
            icon="🏭"
            color="#3b82f6"
            value={number(plan.totals.planQty)}
            change={`Against ${number(plan.totals.forecast15dDemand)} u (${number(plan.totals.forecast15dTonnageKg, 0)} KG) ${targetCoverDays}d forecast`}
          />
          <StatCard
            label="Production Tonnage"
            icon="⚖️"
            color="#eab308"
            value={`${number(plan.totals.planTonnageKg, 0)} KG`}
            change={`${(plan.totals.planTonnageKg / 1000).toFixed(2)} MT total weight`}
          />
          <StatCard
            label="Production Boxes"
            icon="📦"
            color="#a855f7"
            value={number(plan.totals.planBoxes)}
            change={`Normal: ${number(plan.totals.normalBoxCount)} · White: ${number(plan.totals.whiteBoxCount)}`}
          />
          <StatCard
            label="91d Daily RR / Monthly Avg"
            icon="📈"
            color="#22c55e"
            value={`${number(plan.totals.rr91d, 1)} / day`}
            change={`91d: ${number(plan.totals.sales91dUnits)} u · ${number(plan.totals.avgMonthlySalesQty, 0)} u/mo (${number(plan.totals.avgMonthlySalesTonnageKg, 0)} KG)`}
          />
          <StatCard
            label="Overall DOH (91d RR)"
            icon="⏱️"
            color="#10b981"
            value={plan.totals.doh91d != null ? `${plan.totals.doh91d.toFixed(1)}d` : '—'}
            change={`${number(plan.totals.stockHoldQty)} u hold · +PO: ${plan.totals.dohWithPo91d != null ? `${plan.totals.dohWithPo91d.toFixed(1)}d` : '—'}`}
          />
          <StatCard
            label="Stock Hold + Open POs"
            icon="🚚"
            color="#38bdf8"
            value={number(plan.totals.stockHoldQty + plan.totals.incomingPoQty)}
            change={`Hold: ${number(plan.totals.stockHoldQty)} · In-Transit/Open: ${number(plan.totals.incomingPoQty)}${plan.totals.noStockBacklogQty > 0 ? ` · Backlog: ${number(plan.totals.noStockBacklogQty)}` : ''}`}
          />
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          {plan.boxTypeSummary.map(bt => {
            const color = bt.boxType === 'Normal Box' ? '#15803d' : '#0369a1'
            return (
              <span
                key={bt.boxType}
                title={bt.citiesRule}
                style={{
                  display: 'inline-block',
                  padding: '5px 12px',
                  borderRadius: 20,
                  fontSize: 12,
                  fontWeight: 600,
                  background: `${color}14`,
                  color,
                  border: `1px solid ${color}35`,
                }}
              >
                {bt.boxType}: {number(bt.planBoxes)} boxes · {number(bt.planQty)} qty · {number(bt.planTonnageKg, 0)} KG
                <span style={{ color: '#475569', fontWeight: 500, marginLeft: 6 }}>
                  ({bt.boxType === 'Normal Box' ? 'Chennai, Coimbatore, TN, Bangalore, Hyderabad' : 'Other Cities'})
                </span>
              </span>
            )
          })}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
          {['All', 'Need Production', 'Urgent Produce', 'Refill Soon', 'PO Covered', 'Healthy', 'Overstock'].map(status => {
            const count = planStatusCounts[status] || 0
            if (status !== 'All' && count === 0) return null
            const active = planFilter === status
            const b = PLAN_BADGE[status]
            return (
              <button
                key={status}
                type="button"
                onClick={() => setPlanFilter(status)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: active ? (b ? b.bg : 'rgba(37,99,235,0.14)') : 'var(--bg-elevated)',
                  color: active ? (b ? b.color : '#1d4ed8') : '#475569',
                  border: `1px solid ${active ? (b ? b.border : '#2563eb') : 'var(--border)'}`,
                }}
              >
                {status} ({count})
              </button>
            )
          })}
          {lastSynced && (
            <span style={{ marginLeft: 'auto', fontSize: 11, color: '#64748b' }}>
              Feeds synced {new Date(lastSynced).toLocaleTimeString()}
            </span>
          )}
        </div>

        <DataTable
          columns={planColumns}
          rows={filteredPlanRows}
          pageSize={15}
          filename={`demand_production_plan${citySlug}.csv`}
          onExportCSV={downloadDetailedCsv}
          onExportXLSX={downloadDetailedXlsx}
          emptyMessage={loading ? 'Computing demand forecast & production plan…' : 'No SKUs match the selected filters.'}
        />
      </section>

      {/* SECTION 2: PLATFORM-WISE & SKU-WISE INVENTORY HOLD, RUN RATE & OPEN PO REFILL TRACKER */}
      <section className="recent-orders" style={{ padding: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="orders-title">
              Platform-Wise &amp; SKU-Wise Inventory Hold, 91d Run Rate &amp; Open PO Refills
              {cityFilter !== 'All' && (
                <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 700, color: '#1d4ed8' }}>
                  · {cityFilter}
                </span>
              )}
            </div>
            <div className="chart-period">
              Live warehouse stock hold, last 3 months (91-day) daily run rate (91d Sales ÷ 91), days on stock hold (DOH = Hold ÷ 91d RR), open PO quantities, appointment dates, and refill actions
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select aria-label="Inventory platform filter" value={invPlatformFilter} onChange={e => setInvPlatformFilter(e.target.value)} style={controlStyle}>
              <option value="All">All Platforms</option>
              <option value="Swiggy Instamart">Swiggy Instamart</option>
              <option value="Blinkit">Blinkit</option>
              <option value="Amazon Vendor">Amazon Vendor</option>
            </select>
            <select aria-label="Inventory city filter" value={cityFilter} onChange={e => setCityFilter(e.target.value)} style={controlStyle}>
              <option value="All">All Cities ({cityOptions.length})</option>
              {cityOptions.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              type="search"
              aria-label="Search platform inventory"
              value={invSearch}
              onChange={e => setInvSearch(e.target.value)}
              placeholder="Search SKU, item code, or PO #…"
              style={{ ...controlStyle, minWidth: 210 }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {['All', 'Urgent: No Stock PO', 'Urgent Refill', 'Refill Soon', 'Incoming PO Covered', 'Healthy', 'Overstock', 'No Stock Feed'].map(status => {
            const count = refillCounts[status] || 0
            if (status !== 'All' && count === 0) return null
            const active = refillFilter === status
            const b = REFILL_BADGE[status]
            return (
              <button
                key={status}
                type="button"
                onClick={() => setRefillFilter(status)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: active ? (b ? b.bg : 'rgba(37,99,235,0.14)') : 'var(--bg-elevated)',
                  color: active ? (b ? b.color : '#1d4ed8') : '#475569',
                  border: `1px solid ${active ? (b ? b.border : '#2563eb') : 'var(--border)'}`,
                }}
              >
                {status} ({count})
              </button>
            )
          })}
        </div>

        <DataTable
          columns={platformInvColumns}
          rows={filteredInvRows}
          pageSize={15}
          filename={`platform_sku_inventory_open_po_refills${citySlug}.csv`}
          emptyMessage={loading ? 'Loading platform inventory & open POs…' : 'No platform SKU inventory rows match the active filters.'}
        />
      </section>
    </div>
  )
}
