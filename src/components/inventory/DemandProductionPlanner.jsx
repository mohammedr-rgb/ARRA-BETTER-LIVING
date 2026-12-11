import { useCallback, useEffect, useMemo, useState } from 'react'
import defaultConfig from '../../../config/sources.json'
import { DataTable } from '../DataTable'
import { CSVButton, StatCard } from '../ui'
import {
  buildDemandAndInventoryPlan,
  buildDetailedPlanCsvLines,
  buildDetailedPlanWorkbookSheets,
} from '../../lib/v2/demandPlanning'
import { downloadCSV, downloadMultiSheetXLSX } from '../../lib/utils'
import { normalizeInventorySource, normalizeSalesSource } from '../../lib/v2/salesAnalytics'
import { loadSalesSources } from '../../lib/v2/salesDataService'

const DEMAND_SOURCE_IDS = new Set([
  'amazon-sales',
  'insta-sales',
  'blinkit-sales',
  'insta-inv',
  'blinkit-inv',
  'amazon-inv',
])

const CONSULTANT_SOURCE = {
  id: 'consultant-working',
  tab: 'Consultant working',
  kind: 'po_working',
  headerRow: 1,
}

const PLATFORM_COLORS = {
  Blinkit: '#eab308',
  'Amazon Vendor': '#3b82f6',
  'Swiggy Instamart': '#f97316',
}

const PLAN_BADGE = {
  'Urgent Produce': { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171', border: 'rgba(239, 68, 68, 0.35)' },
  'Refill Soon': { bg: 'rgba(234, 179, 8, 0.16)', color: '#facc15', border: 'rgba(234, 179, 8, 0.35)' },
  'PO Covered': { bg: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: 'rgba(56, 189, 248, 0.35)' },
  Healthy: { bg: 'rgba(34, 197, 94, 0.14)', color: '#4ade80', border: 'rgba(34, 197, 94, 0.32)' },
  Overstock: { bg: 'rgba(168, 85, 247, 0.16)', color: '#c084fc', border: 'rgba(168, 85, 247, 0.35)' },
}

const REFILL_BADGE = {
  'Urgent: No Stock PO': { bg: 'rgba(239, 68, 68, 0.18)', color: '#f87171', border: 'rgba(239, 68, 68, 0.4)' },
  'Urgent Refill': { bg: 'rgba(249, 115, 22, 0.16)', color: '#fb923c', border: 'rgba(249, 115, 22, 0.35)' },
  'Refill Soon': { bg: 'rgba(234, 179, 8, 0.16)', color: '#facc15', border: 'rgba(234, 179, 8, 0.35)' },
  'Incoming PO Covered': { bg: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', border: 'rgba(56, 189, 248, 0.35)' },
  Healthy: { bg: 'rgba(34, 197, 94, 0.14)', color: '#4ade80', border: 'rgba(34, 197, 94, 0.32)' },
  Overstock: { bg: 'rgba(168, 85, 247, 0.16)', color: '#c084fc', border: 'rgba(168, 85, 247, 0.35)' },
  'No Stock Feed': { bg: 'rgba(100, 116, 139, 0.16)', color: '#94a3b8', border: 'rgba(100, 116, 139, 0.3)' },
}

const number = (value, digits = 0) => (value == null || !Number.isFinite(value))
  ? '—'
  : Number(value).toLocaleString('en-IN', { maximumFractionDigits: digits })

const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  color: '#f1f5f9',
  padding: '6px 10px',
  fontSize: 12,
}

export default function DemandProductionPlanner({ masterPoRows = [] }) {
  const [rawSources, setRawSources] = useState([])
  const [loading, setLoading] = useState(false)
  const [lastSynced, setLastSynced] = useState('')
  const [targetCoverDays, setTargetCoverDays] = useState(15)
  const [planFilter, setPlanFilter] = useState('All')
  const [planSearch, setPlanSearch] = useState('')
  const [invPlatformFilter, setInvPlatformFilter] = useState('All')
  const [refillFilter, setRefillFilter] = useState('All')
  const [invSearch, setInvSearch] = useState('')

  const sourcesToLoad = useMemo(
    () => [
      ...defaultConfig.sources.filter(s => DEMAND_SOURCE_IDS.has(s.id)),
      CONSULTANT_SOURCE,
    ],
    [],
  )

  const refresh = useCallback(async () => {
    setLoading(true)
    const results = await loadSalesSources(sourcesToLoad, defaultConfig.spreadsheetUrl)
    setRawSources(results)
    const newest = results.map(r => r.syncedAt).filter(Boolean).sort().at(-1)
    if (newest) setLastSynced(newest)
    setLoading(false)
  }, [sourcesToLoad])

  useEffect(() => { refresh() }, [refresh])

  const parsedInputs = useMemo(() => {
    const salesRows = []
    const inventoryRows = []
    let consultantRows = []
    const health = []

    for (const source of sourcesToLoad) {
      const result = rawSources.find(r => r.id === source.id)
      if (!result) continue
      const options = { aliases: defaultConfig.platformAliases }
      if (source.kind === 'po_working') {
        consultantRows = result.rows || []
        health.push({ id: source.id, tab: source.tab, mode: result.mode, rows: consultantRows.length })
      } else if (source.kind === 'inventory') {
        const normalized = normalizeInventorySource(source, result.rows, source.mapping, options)
        inventoryRows.push(...normalized.latestRows)
        health.push({ id: source.id, tab: source.tab, mode: result.mode, rows: normalized.latestRows.length })
      } else {
        const normalized = normalizeSalesSource(source, result.rows, source.mapping, options)
        salesRows.push(...normalized.rows)
        health.push({ id: source.id, tab: source.tab, mode: result.mode, rows: normalized.rows.length })
      }
    }

    // Prefer live Master PO_Data from app state when available; supplement with Consultant working if empty
    const effectivePoRows = masterPoRows?.length ? masterPoRows : consultantRows
    return { salesRows, inventoryRows, effectivePoRows, health }
  }, [sourcesToLoad, rawSources, masterPoRows])

  const plan = useMemo(() => buildDemandAndInventoryPlan({
    salesRows: parsedInputs.salesRows,
    inventoryRows: parsedInputs.inventoryRows,
    masterPoRows: parsedInputs.effectivePoRows,
    aliases: defaultConfig.platformAliases,
    targetCoverDays,
    safetyDays: 0,
  }), [parsedInputs, targetCoverDays])

  const downloadDetailedCsv = useCallback(() => {
    downloadCSV(buildDetailedPlanCsvLines(plan), 'production_plan_detailed.csv')
  }, [plan])

  const downloadDetailedXlsx = useCallback(() => {
    downloadMultiSheetXLSX(buildDetailedPlanWorkbookSheets(plan), 'production_plan_detailed.xlsx')
  }, [plan])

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
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.canonicalName}>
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
          <div style={{ fontWeight: 700, color: '#4ade80' }}>{number(r.avgMonthlySalesQty, 0)} u/mo</div>
          <div style={{ fontSize: 10, color: '#cbd5e1' }}>{number(r.avgMonthlySalesTonnageKg, 1)} KG/mo</div>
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
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>{number(r.forecast15dDemand)} u</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {number(r.forecast15dTonnageKg, 1)} KG
            {r.trendPct != null && (
              <span style={{ marginLeft: 5, fontWeight: 700, color: r.trendPct >= 0 ? '#4ade80' : '#f87171' }}>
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
          <div style={{ fontWeight: 700, color: r.stockHoldQty === 0 ? '#f87171' : '#f1f5f9' }}>{number(r.stockHoldQty)} u</div>
          <div style={{ fontSize: 10, color: r.daysOnStockHold != null && r.daysOnStockHold < 14 ? '#facc15' : '#64748b' }}>
            {r.daysOnStockHold != null ? `${r.daysOnStockHold.toFixed(1)}d hold` : '—'}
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
          <div style={{ color: '#cbd5e1', fontWeight: 600 }}>In: {number(r.incomingPoQty)} u</div>
          {r.noStockBacklogQty > 0 ? (
            <div style={{ fontSize: 10, color: '#f87171', fontWeight: 700 }}>No Stock: {number(r.noStockBacklogQty)}</div>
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
          <div style={{ fontWeight: 800, fontSize: 13, color: '#3b82f6' }}>{number(r.planQty)} u</div>
          <div style={{ fontSize: 10, color: '#eab308' }}>{number(r.planBoxes)} boxes · {number(r.planTonnageKg, 1)} KG</div>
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
          <div style={{ color: '#4ade80' }}>Normal: {number(r.normalBoxCount)}b ({number(r.normalBoxQty)}u)</div>
          <div style={{ color: '#cbd5e1' }}>White: {number(r.whiteBoxCount)}b ({number(r.whiteBoxQty)}u)</div>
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
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.canonicalName}>
            {r.canonicalName}
          </div>
          {r.itemCode && <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>{r.itemCode}</div>}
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
          <div style={{ fontWeight: 700, color: r.hasStockFeed && r.stockHoldQty === 0 ? '#f87171' : '#f1f5f9' }}>
            {r.hasStockFeed ? number(r.stockHoldQty) : '—'}
          </div>
          {r.totalNodes > 0 && (
            <div style={{ fontSize: 10, color: r.oosNodes > 0 ? '#fb923c' : '#64748b' }}>
              {r.oosNodes}/{r.totalNodes} nodes OOS
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'dailyRunRate',
      label: 'Daily Run Rate',
      align: 'right',
      accessor: r => r.dailyRunRate,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>{number(r.dailyRunRate, 1)} / day</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>Last 30d: {number(r.w3Units)} u</div>
        </div>
      ),
    },
    {
      key: 'daysOnStockHold',
      label: 'Days on Stock Hold',
      align: 'right',
      accessor: r => r.daysOnStockHold ?? 99999,
      render: r => {
        if (r.daysOnStockHold == null) return <span style={{ color: '#64748b' }}>—</span>
        const color = r.daysOnStockHold === 0 ? '#f87171' : r.daysOnStockHold < 7 ? '#fb923c' : r.daysOnStockHold < 14 ? '#facc15' : r.daysOnStockHold > 45 ? '#c084fc' : '#4ade80'
        return <span style={{ fontWeight: 800, color, fontVariantNumeric: 'tabular-nums' }}>{r.daysOnStockHold.toFixed(1)}d</span>
      },
    },
    {
      key: 'openPoQty',
      label: 'Open PO Qty & Details',
      align: 'right',
      accessor: r => r.openPoQty,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', minWidth: 135 }}>
          <div style={{ fontWeight: 700, color: r.openPoQty > 0 ? '#f8fafc' : '#64748b' }}>
            {number(r.openPoQty)} u {r.poCount > 0 ? `(${r.poCount} PO${r.poCount > 1 ? 's' : ''})` : ''}
          </div>
          {r.poRecords.length > 0 && (
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }} title={r.poRecords.map(p => `${p.poNumber}: ${p.qty}u (${p.status})`).join(', ')}>
              {r.poRecords.slice(0, 2).map(p => `${p.poNumber} (${p.qty})`).join(', ')}
              {r.poRecords.length > 2 ? ` +${r.poRecords.length - 2}` : ''}
            </div>
          )}
          {r.noStockBacklogQty > 0 && (
            <div style={{ fontSize: 10, color: '#f87171', fontWeight: 700 }}>No Stock in Gem: {number(r.noStockBacklogQty)}</div>
          )}
        </div>
      ),
    },
    {
      key: 'nextAppointmentDate',
      label: 'Appointment Date',
      accessor: r => r.nextAppointmentDate || '9999-12-31',
      render: r => r.nextAppointmentDate
        ? <span style={{ color: '#38bdf8', fontWeight: 700, whiteSpace: 'nowrap' }}>{r.nextAppointmentDate}</span>
        : <span style={{ color: '#64748b', fontSize: 11 }}>{r.openPoQty > 0 ? 'Pending Appt' : '—'}</span>,
    },
    {
      key: 'recommendedTonnageKg',
      label: `${targetCoverDays}d Plan (Qty & KG)`,
      align: 'right',
      accessor: r => r.recommendedTonnageKg,
      render: r => r.recommendedPlanQty > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#3b82f6' }}>{number(r.recommendedPlanQty)} u ({number(r.recommendedBoxes)}b)</div>
          <div style={{ fontSize: 10, color: '#eab308' }}>{number(r.recommendedTonnageKg, 1)} KG</div>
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
            <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 3, lineHeight: 1.35 }}>{r.refillAction}</div>
          </div>
        )
      },
    },
  ]

  return (
    <div style={{ marginTop: 24 }}>
      {/* SECTION 1: DEMAND PLANNING & PRODUCTION PLAN */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="orders-title">Demand Planning &amp; Production Plan (Summary)</div>
            <div className="chart-period">
              3-Month Sales ({plan.windows.w1.label} → {plan.windows.w2.label} → {plan.windows.w3.label}) · Next {targetCoverDays}d Forecast (No Buffer) · Platform &amp; Box-Type breakdown in CSV / XLSX
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 6 }}>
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
              filename="production_plan_detailed.csv"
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
            change={`Against ${number(plan.totals.forecast15dDemand)} u (${number(plan.totals.forecast15dTonnageKg, 0)} KG) 15d forecast`}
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
            label="Avg Monthly Sales Qty"
            icon="📈"
            color="#22c55e"
            value={number(plan.totals.avgMonthlySalesQty, 0)}
            change={`${number(plan.totals.avgMonthlySalesTonnageKg, 0)} KG avg/mo (3-month avg)`}
          />
          <StatCard
            label="Avg Monthly Sales Tonnage"
            icon="⚖️"
            color="#10b981"
            value={`${number(plan.totals.avgMonthlySalesTonnageKg, 0)} KG`}
            change={`${(plan.totals.avgMonthlySalesTonnageKg / 1000).toFixed(2)} MT avg monthly weight`}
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
            const color = bt.boxType === 'Normal Box' ? '#22c55e' : '#38bdf8'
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
                  background: `${color}1a`,
                  color,
                  border: `1px solid ${color}40`,
                }}
              >
                {bt.boxType}: {number(bt.planBoxes)} boxes · {number(bt.planQty)} qty · {number(bt.planTonnageKg, 0)} KG
                <span style={{ color: '#94a3b8', fontWeight: 500, marginLeft: 6 }}>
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
                  background: active ? (b ? b.bg : 'rgba(59,130,246,0.2)') : '#0f172a',
                  color: active ? (b ? b.color : '#60a5fa') : '#94a3b8',
                  border: `1px solid ${active ? (b ? b.border : '#3b82f6') : '#334155'}`,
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
          filename="demand_production_plan.csv"
          onExportCSV={downloadDetailedCsv}
          onExportXLSX={downloadDetailedXlsx}
          emptyMessage={loading ? 'Computing demand forecast & production plan…' : 'No SKUs match the selected filters.'}
        />
      </section>

      {/* SECTION 2: PLATFORM-WISE & SKU-WISE INVENTORY HOLD, RUN RATE & OPEN PO REFILL TRACKER */}
      <section className="recent-orders" style={{ padding: 20 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <div className="orders-title">Platform-Wise &amp; SKU-Wise Inventory Hold, Run Rate &amp; Open PO Refills</div>
            <div className="chart-period">
              Live warehouse stock hold, days on stock hold (DOH), daily run rate, open PO quantities, appointment dates, and refill actions
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select aria-label="Inventory platform filter" value={invPlatformFilter} onChange={e => setInvPlatformFilter(e.target.value)} style={controlStyle}>
              <option value="All">All Platforms</option>
              <option value="Swiggy Instamart">Swiggy Instamart</option>
              <option value="Blinkit">Blinkit</option>
              <option value="Amazon Vendor">Amazon Vendor</option>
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
                  background: active ? (b ? b.bg : 'rgba(59,130,246,0.2)') : '#0f172a',
                  color: active ? (b ? b.color : '#60a5fa') : '#94a3b8',
                  border: `1px solid ${active ? (b ? b.border : '#3b82f6') : '#334155'}`,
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
          filename="platform_sku_inventory_open_po_refills.csv"
          emptyMessage={loading ? 'Loading platform inventory & open POs…' : 'No platform SKU inventory rows match the active filters.'}
        />
      </section>
    </div>
  )
}
