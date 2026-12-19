import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from 'recharts'
import {
  LOGISTICS_SPREADSHEET_ID,
  MASTER_PO_GID,
  MASTER_PO_TAB,
  buildLogisticsAnalytics,
  summarizeLogisticsSlice,
} from '../lib/logisticsService'
import { MONTH_NAMES } from '../lib/utils'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { StatCard, ProfileSection, TooltipRow, ChartEmpty } from '../components/ui'
import { DataTable } from '../components/DataTable'

const CARRIER_COLORS = {
  'Rivigo Courier': '#f97316',
  'CXL Logistics': '#3b82f6',
  LCC: '#a855f7',
  'Pon Pure Logistics': '#22c55e',
  'Own Vehicle': '#14b8a6',
  'Shiprocket Courier': '#ec4899',
  Unknown: '#64748b',
}

const PLATFORM_COLORS = {
  Blinkit: '#f59e0b',
  'Swiggy Instamart': '#fb7185',
  Swiggy: '#fb7185',
  'Amazon Vendor': '#38bdf8',
  Amazon: '#38bdf8',
  Zepto: '#a855f7',
  'Jio Mart': '#22c55e',
}

const FALLBACK_PALETTE = ['#38bdf8', '#f59e0b', '#a855f7', '#22c55e', '#fb7185', '#14b8a6', '#eab308']

const RCA_STATUS_FILTERS = [
  { id: 'All', label: 'All Dispatched POs' },
  { id: 'delivered', label: 'Delivered' },
  { id: 'in_transit', label: 'In-Transit' },
  { id: 'exception', label: 'RTO / Cancelled / No Stock' },
  { id: 'unmatched', label: 'Unmatched PO' },
]

const currency = v => (v == null || !Number.isFinite(v))
  ? '—'
  : `₹${Math.round(v).toLocaleString('en-IN')}`

const formatMonthLabel = (ym) => {
  if (!ym || !ym.includes('-')) return ym
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return `${MONTH_NAMES[m - 1]} ${String(y).slice(2)}`
}

const formatPctDelta = (pct) => {
  if (pct == null || !Number.isFinite(pct)) return '—'
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(1)}%`
}

const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  padding: '8px 12px',
  color: '#f1f5f9',
  fontSize: 13,
}

export default function LogisticsTab({ data = [], allData = [], globalPlatform = 'All', onOpenPO, onRefresh, isRefreshing = false }) {
  const feed = useSalesFeed()
  const salesRows = feed?.sourceData?.sales || []
  const adsRows = feed?.sourceData?.ads || []
  const aliases = feed?.config?.platformAliases || {}
  const masterPoRows = allData?.length ? allData : data
  const isLoading = Boolean(isRefreshing || feed?.loading)
  const isLiveSync = masterPoRows.length > 0

  // Tab-wide Filters (Month applies to the entire Logistics tab: KPIs, Platform P&L, Scorecard, Pending POs, RCA POs)
  const [selectedMonth, setSelectedMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const [selectedPlatform, setSelectedPlatform] = useState(globalPlatform || 'All')
  const [selectedCarrier, setSelectedCarrier] = useState('All')
  const [selectedCity, setSelectedCity] = useState('All')
  const [rcaStatusFilter, setRcaStatusFilter] = useState('All')
  const [selectedRcaCause, setSelectedRcaCause] = useState('All')
  const [onlySavings, setOnlySavings] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    setSelectedPlatform(globalPlatform || 'All')
  }, [globalPlatform])

  const analytics = useMemo(() => buildLogisticsAnalytics({
    masterPoRows,
    salesRows,
    adsRows,
    aliases,
  }), [masterPoRows, salesRows, adsRows, aliases])

  const trends = analytics.trendsAndForecast
  const forecast = trends.forecast

  const monthOptions = useMemo(() => {
    const set = new Set()
    for (const s of analytics.shipments) if (s.month) set.add(s.month)
    for (const po of analytics.pendingDispatchPos || []) if (po.poMonth) set.add(po.poMonth)
    return [...set].sort().reverse()
  }, [analytics.shipments, analytics.pendingDispatchPos])

  const monthBadgeInfo = useMemo(() => {
    const counts = new Map()
    for (const s of analytics.shipments) {
      if (!s.month) continue
      const c = counts.get(s.month) || { shipped: 0, pending: 0 }
      c.shipped++
      counts.set(s.month, c)
    }
    for (const p of analytics.pendingDispatchPos || []) {
      if (!p.poMonth) continue
      const c = counts.get(p.poMonth) || { shipped: 0, pending: 0 }
      c.pending++
      counts.set(p.poMonth, c)
    }
    return counts
  }, [analytics.shipments, analytics.pendingDispatchPos])

  const carrierOptions = useMemo(
    () => ['All', ...[...new Set([
      ...analytics.shipments.map(s => s.courier),
      ...(analytics.pendingDispatchPos || []).map(p => p.recommendedCarrier),
    ].filter(c => c && c !== '—'))].sort()],
    [analytics.shipments, analytics.pendingDispatchPos],
  )

  const cityOptions = useMemo(
    () => ['All', ...[...new Set([
      ...analytics.shipments.map(s => s.location),
      ...(analytics.pendingDispatchPos || []).map(p => p.city),
    ].filter(Boolean))].sort()],
    [analytics.shipments, analytics.pendingDispatchPos],
  )

  const platformOptions = useMemo(
    () => ['All', ...[...new Set([
      ...analytics.shipments.map(s => s.platform),
      ...(analytics.pendingDispatchPos || []).map(p => p.platform),
    ].filter(Boolean))].sort()],
    [analytics.shipments, analytics.pendingDispatchPos],
  )

  // PRIORITY #1: Pending for Dispatch POs (filtered by tab-wide month, platform, city, recommended carrier, search)
  const filteredPendingPos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return (analytics.pendingDispatchPos || []).filter(po => {
      if (selectedMonth !== 'All' && po.poMonth && po.poMonth !== selectedMonth) return false
      if (selectedMonth !== 'All' && !po.poMonth) return false
      if (selectedPlatform !== 'All' && po.platform !== selectedPlatform) return false
      if (selectedCarrier !== 'All' && po.recommendedCarrier !== selectedCarrier) return false
      if (selectedCity !== 'All' && po.city !== selectedCity) return false
      if (q) {
        const hay = `${po.poNumber} ${po.city} ${po.hubName} ${po.platform} ${po.recommendedCarrier} ${po.operatingZone}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [analytics.pendingDispatchPos, selectedMonth, selectedPlatform, selectedCarrier, selectedCity, searchQuery])

  // Secondary open unbilled In-Transit POs
  const filteredInTransitUnbilled = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return (analytics.inTransitUnbilledPos || []).filter(po => {
      if (selectedMonth !== 'All' && po.poMonth !== selectedMonth) return false
      if (selectedPlatform !== 'All' && po.platform !== selectedPlatform) return false
      if (selectedCity !== 'All' && po.city !== selectedCity) return false
      if (q && !`${po.poNumber} ${po.city} ${po.hubName} ${po.platform}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [analytics.inTransitUnbilledPos, selectedMonth, selectedPlatform, selectedCity, searchQuery])

  // HISTORICAL RCA: Already dispatched / billed POs from Logistics Cost joined with Master PO AL Status
  const baseScopedShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return analytics.shipments.filter(s => {
      if (selectedMonth !== 'All' && s.month !== selectedMonth) return false
      if (selectedPlatform !== 'All' && s.platform !== selectedPlatform) return false
      if (selectedCarrier !== 'All' && s.courier !== selectedCarrier) return false
      if (selectedCity !== 'All' && s.location !== selectedCity) return false
      if (q) {
        const hay = `${s.poNumber} ${s.invoice} ${s.location} ${s.hubName} ${s.platform} ${s.courier} ${s.skuSummary} ${s.recommendedCarrier} ${s.poStatus} ${s.rcaCategory}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [analytics.shipments, selectedMonth, selectedPlatform, selectedCarrier, selectedCity, searchQuery])

  const rcaStatusCounts = useMemo(() => {
    const counts = { All: baseScopedShipments.length, delivered: 0, in_transit: 0, exception: 0, unmatched: 0 }
    for (const s of baseScopedShipments) {
      counts[s.dispatchBucket] = (counts[s.dispatchBucket] || 0) + 1
    }
    return counts
  }, [baseScopedShipments])

  const rcaCauseSummary = useMemo(() => {
    const map = new Map()
    for (const s of baseScopedShipments) {
      if (rcaStatusFilter !== 'All' && s.dispatchBucket !== rcaStatusFilter) continue
      const key = s.rcaCategory || 'Optimal Execution'
      const cur = map.get(key) || { cause: key, count: 0, spend: 0, savings: 0 }
      cur.count++
      cur.spend += s.logisticsAmount || 0
      cur.savings += s.potentialSavingsRs || 0
      map.set(key, cur)
    }
    return [...map.values()].sort((a, b) => b.count - a.count)
  }, [baseScopedShipments, rcaStatusFilter])

  const filteredRcaShipments = useMemo(() => baseScopedShipments.filter(s => {
    if (rcaStatusFilter !== 'All' && s.dispatchBucket !== rcaStatusFilter) return false
    if (selectedRcaCause !== 'All' && s.rcaCategory !== selectedRcaCause) return false
    if (onlySavings && (s.isOptimalCarrier || (s.potentialSavingsRs <= 25 && s.daysSaved < 0.5))) return false
    return true
  }), [baseScopedShipments, rcaStatusFilter, selectedRcaCause, onlySavings])

  // KPI / Scorecard slice strictly respects selectedMonth across Logistics, Sales Net, Invoice Cost, and Ads!
  const kpiData = useMemo(() => summarizeLogisticsSlice({
    shipments: baseScopedShipments,
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    salesByMonthPlat: analytics.salesByMonthPlat,
    adsByMonthPlat: analytics.adsByMonthPlat,
    selectedMonth,
    benchmarks: analytics.benchmarks,
  }), [baseScopedShipments, analytics.salesByPlat, analytics.adsByPlat, analytics.salesByMonthPlat, analytics.adsByMonthPlat, selectedMonth, analytics.benchmarks])

  const carrierPieData = useMemo(() => (kpiData.carriers || []).map(c => ({
    name: c.carrier,
    value: Math.round(c.cost),
    color: CARRIER_COLORS[c.carrier] || '#64748b',
  })).filter(x => x.value > 0), [kpiData.carriers])

  const destChartData = useMemo(() => (kpiData.destinations || []).slice(0, 10).map(d => ({
    destination: d.destination.length > 13 ? `${d.destination.slice(0, 11)}…` : d.destination,
    fullName: d.destination,
    spend: Math.round(d.cost),
    tonnage: Math.round(d.tonnage),
    rate: d.avgRate,
  })), [kpiData.destinations])

  // Month-on-Month chart data (+ Predicted target month bar at the right edge)
  const platformMomChartData = useMemo(() => {
    const hist = trends.monthlySummary.map(m => {
      const row = {
        label: m.isPartialMtd ? `${formatMonthLabel(m.month)} (MTD)` : formatMonthLabel(m.month),
        month: m.month,
      }
      for (const p of trends.platformKeys) {
        row[p] = Math.round(m.platformBreakdown[p] || 0)
      }
      return row
    })
    if (forecast.targetMonth && trends.platformTrends.length > 0) {
      const predRow = {
        label: `${formatMonthLabel(forecast.targetMonth)} (Pred)`,
        month: forecast.targetMonth,
      }
      for (const pt of trends.platformTrends) {
        predRow[pt.platform] = Math.round(pt.predictedUpcomingCost || 0)
      }
      hist.push(predRow)
    }
    return hist
  }, [trends, forecast.targetMonth])

  const carrierMomChartData = useMemo(() => {
    const hist = trends.monthlySummary.map(m => {
      const row = {
        label: m.isPartialMtd ? `${formatMonthLabel(m.month)} (MTD)` : formatMonthLabel(m.month),
        month: m.month,
      }
      for (const c of trends.carrierKeys) {
        row[c] = Math.round(m.carrierBreakdown[c] || 0)
      }
      return row
    })
    if (forecast.targetMonth && trends.carrierTrends.length > 0) {
      const predRow = {
        label: `${formatMonthLabel(forecast.targetMonth)} (Pred)`,
        month: forecast.targetMonth,
      }
      for (const ct of trends.carrierTrends) {
        predRow[ct.carrier] = Math.round(ct.predictedUpcomingCost || 0)
      }
      hist.push(predRow)
    }
    return hist
  }, [trends, forecast.targetMonth])

  const buildMomColumns = useCallback((dimKey, dimLabel) => {
    const cols = [
      {
        key: dimKey,
        label: dimLabel,
        accessor: r => r[dimKey],
        render: r => dimKey === 'carrier' ? (
          <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: `${CARRIER_COLORS[r.carrier] || '#64748b'}20`, color: CARRIER_COLORS[r.carrier] || '#cbd5e1', border: `1px solid ${CARRIER_COLORS[r.carrier] || '#64748b'}44` }}>
            {r.carrier}
          </span>
        ) : <strong style={{ color: '#f1f5f9' }}>{r.platform}</strong>,
      },
      ...trends.months.map(ym => {
        const isPartial = trends.monthlySummary.find(m => m.month === ym)?.isPartialMtd
        return {
          key: `m_${ym}`,
          label: isPartial ? `${formatMonthLabel(ym)} (MTD)` : formatMonthLabel(ym),
          align: 'right',
          accessor: r => r.monthly[ym]?.cost || 0,
          exportAccessor: r => Math.round(r.monthly[ym]?.cost || 0),
          render: r => {
            const cell = r.monthly[ym]
            if (!cell || (!cell.cost && !cell.shipments)) return <span style={{ color: '#475569' }}>—</span>
            return (
              <div style={{ whiteSpace: 'nowrap' }}>
                <div style={{ fontWeight: 600, color: ym === selectedMonth ? '#38bdf8' : '#e2e8f0' }}>{currency(cell.cost)}</div>
                <div style={{ fontSize: 10, color: '#64748b' }}>
                  {cell.shipments} PO{cell.shipments !== 1 ? 's' : ''}{cell.avgRate != null ? ` · ₹${cell.avgRate.toFixed(1)}/KG` : ''}
                </div>
              </div>
            )
          },
        }
      }),
      {
        key: 'momCostPct',
        label: `MoM Δ (${forecast.priorMonth ? formatMonthLabel(forecast.priorMonth) : 'Prev'} → ${forecast.baselineMonth ? formatMonthLabel(forecast.baselineMonth) : 'Last'})`,
        align: 'right',
        accessor: r => r.momCostPct ?? -999,
        render: r => {
          if (r.momCostPct == null) return <span style={{ color: '#64748b' }}>—</span>
          const up = r.momCostPct > 0
          return (
            <span style={{ fontWeight: 700, color: up ? '#f87171' : '#4ade80' }}>
              {formatPctDelta(r.momCostPct)}
            </span>
          )
        },
      },
      {
        key: 'pendingEstCost',
        label: 'Pending PO Pipeline',
        align: 'right',
        accessor: r => r.pendingEstCost || 0,
        render: r => r.pendingPos > 0 ? (
          <div style={{ whiteSpace: 'nowrap' }}>
            <div style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(r.pendingEstCost)}</div>
            <div style={{ fontSize: 10, color: '#64748b' }}>{r.pendingPos} PO{r.pendingPos !== 1 ? 's' : ''} · {Math.round(r.pendingWeightKg)} KG</div>
          </div>
        ) : <span style={{ color: '#475569' }}>0 POs</span>,
      },
      {
        key: 'predictedUpcomingCost',
        label: `Predicted ${forecast.targetMonth ? formatMonthLabel(forecast.targetMonth) : 'Next Mo'}`,
        align: 'right',
        accessor: r => r.predictedUpcomingCost || 0,
        render: r => (
          <div style={{ whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 800, color: '#facc15' }}>{currency(r.predictedUpcomingCost)}</div>
            <div style={{ fontSize: 10, color: '#4ade80' }}>Opt: {currency(r.optimizedPredictedCost)}</div>
          </div>
        ),
      },
    ]
    return cols
  }, [trends.months, trends.monthlySummary, selectedMonth, forecast.priorMonth, forecast.baselineMonth, forecast.targetMonth])

  const platformMomColumns = useMemo(() => buildMomColumns('platform', 'Platform'), [buildMomColumns])
  const carrierMomColumns = useMemo(() => buildMomColumns('carrier', 'Transporter / Courier'), [buildMomColumns])

  const pendingDispatchColumns = [
    {
      key: 'poNumber',
      label: 'Pending PO #',
      accessor: r => r.poNumber,
      render: r => r.poNumber && onOpenPO ? (
        <button type="button" onClick={() => onOpenPO({ 'PO Number': r.poNumber })} style={{ background: 'none', border: 0, padding: 0, fontFamily: 'monospace', fontWeight: 700, color: '#38bdf8', cursor: 'pointer', textDecoration: 'underline' }}>{r.poNumber}</button>
      ) : r.poNumber,
    },
    { key: 'platform', label: 'Platform', accessor: r => r.platform, render: r => <strong>{r.platform}</strong> },
    {
      key: 'city',
      label: 'Destination & Hub',
      accessor: r => r.city,
      render: r => (
        <div style={{ maxWidth: 185 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{r.city}</div>
          <div style={{ fontSize: 10, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.hubName}>{r.hubName || '—'}</div>
        </div>
      ),
    },
    {
      key: 'operatingZone',
      label: 'Operating Zone',
      accessor: r => r.operatingZone,
      render: r => {
        const urgent = r.operatingZone === 'Near Expiry Urgent'
        const own = r.operatingZone === 'Coimbatore (Own Fleet)'
        const color = urgent ? '#f87171' : own ? '#14b8a6' : r.operatingZone === 'TN / KA / HYD' ? '#38bdf8' : '#f97316'
        return (
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 6, fontSize: 10, fontWeight: 700, background: `${color}1f`, color, border: `1px solid ${color}44`, whiteSpace: 'nowrap' }}>
            {r.operatingZone}
          </span>
        )
      },
    },
    {
      key: 'dates',
      label: 'Appt / Expiry Date',
      accessor: r => r.appointmentIso || r.releasedIso || '9999',
      render: r => (
        <div style={{ whiteSpace: 'nowrap', fontSize: 11 }}>
          <div>{r.appointmentIso ? `Appt: ${r.appointmentIso}` : (r.releasedIso ? `Rel: ${r.releasedIso}` : 'No dates')}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.expiryIso ? `Exp: ${r.expiryIso}` : 'No expiry'}</div>
        </div>
      ),
    },
    { key: 'tonnageKg', label: 'Weight / Boxes', align: 'right', accessor: r => r.tonnageKg, render: r => `${Math.round(r.tonnageKg).toLocaleString()} kg · ${Math.round(r.boxes)}b` },
    {
      key: 'recommendedCarrier',
      label: 'Priority Transporter Assignment',
      accessor: r => r.recommendedCarrier,
      render: r => {
        const c = CARRIER_COLORS[r.recommendedCarrier] || '#4ade80'
        return (
          <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 800, background: `${c}20`, color: c, border: `1px solid ${c}55`, whiteSpace: 'nowrap' }}>
            ★ {r.recommendedCarrier}
          </span>
        )
      },
    },
    {
      key: 'estFreightCost',
      label: 'Est. Freight',
      align: 'right',
      accessor: r => r.estFreightCost ?? -1,
      exportAccessor: r => r.estFreightCost != null ? `${Math.round(r.estFreightCost)} (${r.minFloorApplied ? 'min floor' : `${r.estRatePerKg?.toFixed(1)}/KG`})` : '',
      render: r => {
        if (r.estFreightCost == null) return '—'
        return (
          <div style={{ whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: r.estFreightCost === 0 ? '#14b8a6' : '#f1f5f9' }}>{currency(r.estFreightCost)}</div>
            <div style={{ fontSize: 10, color: r.minFloorApplied ? '#facc15' : '#94a3b8' }}>
              {r.estFreightCost === 0 ? 'Own Fleet' : (r.minFloorApplied ? 'min dispatch floor' : `${r.estRatePerKg?.toFixed(1)}/KG`)}
            </div>
          </div>
        )
      },
    },
    { key: 'estTransitDays', label: 'Est. SLA', align: 'right', accessor: r => r.estTransitDays ?? 999, render: r => r.estTransitDays != null ? `${r.estTransitDays.toFixed(1)}d` : '—' },
    { key: 'recommendationReason', label: 'Dispatch Instruction', accessor: r => r.recommendationReason, render: r => <span style={{ fontSize: 11, color: '#cbd5e1' }}>{r.recommendationReason}</span> },
  ]

  const platformColumns = [
    { key: 'platform', label: 'Platform', accessor: r => r.platform, render: r => <strong style={{ color: '#f1f5f9' }}>{r.platform}</strong> },
    { key: 'shipments', label: 'POs / Units', align: 'right', accessor: r => r.shipments, render: r => `${r.shipments} POs · ${Math.round(r.qty).toLocaleString()}u` },
    {
      key: 'tonnage',
      label: 'Weight & Boxes',
      align: 'right',
      accessor: r => r.tonnage,
      render: r => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 600 }}>{Math.round(r.tonnage).toLocaleString()} KG</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>{Math.round(r.boxes).toLocaleString()} boxes</div>
        </div>
      ),
    },
    {
      key: 'cost',
      label: 'Logistics Spend',
      align: 'right',
      accessor: r => r.cost,
      render: r => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ color: '#f59e0b', fontWeight: 700 }}>{currency(r.cost)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>₹{r.costPerBox.toFixed(0)}/box · {r.costShare.toFixed(1)}% share</div>
        </div>
      ),
    },
    {
      key: 'avgRate',
      label: 'Avg Cost / KG',
      align: 'right',
      accessor: r => r.avgRate ?? 0,
      exportAccessor: r => (r.avgRate ?? 0).toFixed(2),
      render: r => {
        const blended = r.tonnage > 0 ? r.cost / r.tonnage : 0
        const hasOwnDiff = Math.abs(blended - r.avgRate) >= 0.25 && r.tonnage > r.billedTonnage
        return (
          <div style={{ whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 800, color: r.avgRate <= 16 ? '#4ade80' : r.avgRate <= 22 ? '#facc15' : '#f87171' }}>
              ₹{r.avgRate.toFixed(2)}/KG
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {hasOwnDiff ? `All-in ₹${blended.toFixed(2)}/KG (incl. 0-cost)` : `${r.billedShipments}/${r.shipments} billed POs`}
            </div>
          </div>
        )
      },
    },
    {
      key: 'freightShare',
      label: 'Freight % Inv / Net',
      align: 'right',
      accessor: r => r.freightPctOfInv ?? -1,
      render: r => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div>{r.freightPctOfInv != null ? `${r.freightPctOfInv.toFixed(1)}% Inv` : '—'}</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>{r.logisticsPctOfNet != null ? `${r.logisticsPctOfNet.toFixed(1)}% Sales Net` : '—'}</div>
        </div>
      ),
    },
    {
      key: 'salesAndAds',
      label: selectedMonth === 'All' ? 'Sales Net / Inv / Ads' : `${formatMonthLabel(selectedMonth)} Sales / Ads`,
      align: 'right',
      accessor: r => r.netRevenue,
      render: r => r.netRevenue > 0 ? (
        <div style={{ whiteSpace: 'nowrap', fontSize: 11 }}>
          <div style={{ color: '#38bdf8', fontWeight: 700 }}>Net {currency(r.netRevenue)}</div>
          <div style={{ color: '#94a3b8', fontSize: 10 }}>Inv {currency(r.sheetInvoiceCost)} · Ads {currency(r.adsSpend)}</div>
        </div>
      ) : '—',
    },
    {
      key: 'netAfterAllCosts',
      label: 'Net P&L (After Inv + Ads + Freight)',
      align: 'right',
      accessor: r => r.netAfterAllCosts ?? -99999999,
      render: r => {
        if (r.netAfterAllCosts == null) return '—'
        const pos = r.netAfterAllCosts >= 0
        return <span style={{ fontWeight: 800, color: pos ? '#4ade80' : '#f87171' }}>{pos ? '+' : ''}{currency(r.netAfterAllCosts)}</span>
      },
    },
    {
      key: 'avgTransitDays',
      label: 'Delivery Time & SLA',
      align: 'right',
      accessor: r => r.avgTransitDays ?? 999,
      render: r => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 600 }}>{r.avgTransitDays != null ? `${r.avgTransitDays.toFixed(1)}d avg` : '—'}</div>
          <div style={{ fontSize: 10, color: r.slaOnTimePct >= 75 ? '#4ade80' : '#fbbf24' }}>
            {r.slaOnTimePct != null ? `${r.slaOnTimePct.toFixed(0)}% on-time` : 'No appt'} · RTO {r.rtoRatePct.toFixed(1)}%
          </div>
        </div>
      ),
    },
    {
      key: 'recommendedCarrier',
      label: 'Platform Transporter Policy & Suggestion',
      accessor: r => r.recommendedCarrier,
      exportAccessor: r => `South (TN/KA/HYD): ${r.recommendedCarrier} | Pan-India: ${r.panIndiaCarrier || 'Rivigo Courier'} | Coimbatore: Own Vehicle | Near Expiry: Pon Pure Logistics`,
      render: r => (
        <div style={{ minWidth: 220, fontSize: 11, lineHeight: 1.4 }}>
          <div style={{ fontWeight: 700, color: '#4ade80' }}>South (TN/KA/HYD): ★ {r.recommendedCarrier}</div>
          <div style={{ color: '#94a3b8', fontSize: 10 }}>
            Low Cost: <strong style={{ color: '#38bdf8' }}>{r.bestCostCarrier}</strong> · Fast: <strong style={{ color: '#facc15' }}>{r.fastestCarrier}</strong>
          </div>
          <div style={{ color: '#94a3b8', fontSize: 10 }}>
            Pan-India: <strong style={{ color: '#f97316' }}>Rivigo</strong> · CBE: <strong style={{ color: '#14b8a6' }}>Own Vehicle</strong> · Exp: <strong style={{ color: '#22c55e' }}>Pon Pure</strong>
          </div>
        </div>
      ),
    },
  ]

  const carrierColumns = [
    {
      key: 'carrier',
      label: 'Carrier / Transporter',
      accessor: r => r.carrier,
      render: r => (
        <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: `${CARRIER_COLORS[r.carrier] || '#64748b'}20`, color: CARRIER_COLORS[r.carrier] || '#cbd5e1', border: `1px solid ${CARRIER_COLORS[r.carrier] || '#64748b'}44` }}>
          {r.carrier}
        </span>
      ),
    },
    { key: 'shipments', label: 'PO Dispatches', align: 'right', accessor: r => r.shipments },
    { key: 'tonnage', label: 'Weight (KG)', align: 'right', accessor: r => r.tonnage, render: r => `${Math.round(r.tonnage).toLocaleString()} kg` },
    { key: 'volumeShare', label: 'Vol Share', align: 'right', accessor: r => r.volumeShare, render: r => `${r.volumeShare.toFixed(1)}%` },
    { key: 'cost', label: 'Total Spend', align: 'right', accessor: r => r.cost, render: r => <span style={{ color: '#22c55e', fontWeight: 700 }}>{currency(r.cost)}</span> },
    { key: 'avgRate', label: 'Avg ₹/KG', align: 'right', accessor: r => r.avgRate, render: r => <span style={{ fontWeight: 700, color: r.avgRate <= 18 ? '#4ade80' : r.avgRate <= 25 ? '#facc15' : '#f87171' }}>₹{r.avgRate.toFixed(2)}</span> },
    { key: 'avgTransitDays', label: 'Avg Delivery Time', align: 'right', accessor: r => r.avgTransitDays ?? 999, render: r => r.avgTransitDays != null ? `${r.avgTransitDays.toFixed(1)}d` : '—' },
    { key: 'slaOnTimePct', label: 'Appt On-Time %', align: 'right', accessor: r => r.slaOnTimePct ?? -1, render: r => r.slaOnTimePct != null ? `${r.slaOnTimePct.toFixed(1)}%` : '—' },
    { key: 'rtoRatePct', label: 'RTO %', align: 'right', accessor: r => r.rtoRatePct, render: r => `${r.rtoRatePct.toFixed(1)}%` },
    { key: 'costShare', label: 'Spend Share', align: 'right', accessor: r => r.costShare, render: r => `${r.costShare.toFixed(1)}%` },
  ]

  const rcaShipmentColumns = [
    {
      key: 'poNumber',
      label: 'PO Number',
      accessor: r => r.poNumber || '',
      render: r => r.poNumber && onOpenPO ? (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); onOpenPO({ 'PO Number': r.poNumber }) }}
          style={{ background: 'none', border: 0, padding: 0, fontFamily: 'monospace', fontWeight: 700, color: '#38bdf8', cursor: 'pointer', textDecoration: 'underline' }}
        >
          {r.poNumber}
        </button>
      ) : (r.poNumber || '—'),
    },
    { key: 'invoiceDateIso', label: 'Invoice Date', accessor: r => r.invoiceDateIso || '', render: r => r.invoiceDateIso || '—' },
    { key: 'platform', label: 'Platform', accessor: r => r.platform },
    {
      key: 'location',
      label: 'Location & Hub',
      accessor: r => r.location,
      render: r => (
        <div style={{ maxWidth: 185 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{r.location}</div>
          <div style={{ fontSize: 10, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.hubName}>{r.hubName || '—'}</div>
        </div>
      ),
    },
    {
      key: 'poStatus',
      label: 'Master PO Status (AL)',
      accessor: r => r.poStatus,
      render: r => {
        const b = r.dispatchBucket
        const c = b === 'delivered' ? '#4ade80' : b === 'in_transit' ? '#38bdf8' : b === 'exception' ? '#f87171' : '#94a3b8'
        return (
          <div style={{ whiteSpace: 'nowrap', fontSize: 11 }}>
            <span style={{ display: 'inline-block', padding: '2px 7px', borderRadius: 6, fontWeight: 700, background: `${c}1f`, color: c, border: `1px solid ${c}44` }}>{r.poStatus}</span>
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
              {r.transitDays != null ? `${r.transitDays}d transit` : 'No delivery date'}
              {r.slaMet === true ? ' · SLA ✓' : r.slaMet === false ? ` · +${r.delayDays}d late` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'weightKg',
      label: 'Weight / Box',
      align: 'right',
      accessor: r => r.weightKg,
      render: r => (
        <div style={{ whiteSpace: 'nowrap', fontSize: 11 }}>
          <div><strong>{Math.round(r.weightKg).toLocaleString()} kg</strong> · {Math.round(r.boxes)}b</div>
          <div style={{ color: '#64748b', fontSize: 10 }}>{Math.round(r.qty).toLocaleString()}u ({r.skuCount} SKUs)</div>
        </div>
      ),
    },
    {
      key: 'courier',
      label: 'Dispatched Via',
      accessor: r => r.courier,
      render: r => {
        const color = CARRIER_COLORS[r.courier] || '#94a3b8'
        return (
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: `${color}20`, color, border: `1px solid ${color}40`, whiteSpace: 'nowrap' }}>
            {r.courier}
          </span>
        )
      },
    },
    {
      key: 'logisticsAmount',
      label: 'Transport Charge',
      align: 'right',
      accessor: r => r.logisticsAmount,
      render: r => {
        if (r.logisticsAmount <= 0 && r.courier === 'Own Vehicle') {
          return <span style={{ fontSize: 11, fontWeight: 700, color: '#14b8a6', whiteSpace: 'nowrap' }}>Own Fleet (₹0)</span>
        }
        if (r.logisticsAmount <= 0) {
          return <span style={{ fontSize: 11, fontWeight: 600, color: '#fbbf24', whiteSpace: 'nowrap' }}>Charge Pending</span>
        }
        return (
          <div style={{ whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: '#22c55e' }}>{currency(r.logisticsAmount)}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {r.ratePerKg != null ? `₹${r.ratePerKg.toFixed(1)}/KG` : '—'}
              {r.freightPctOfInv != null ? ` · ${r.freightPctOfInv.toFixed(1)}% Inv` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'rcaCategory',
      label: 'RCA Finding & Optimal Benchmark',
      accessor: r => r.potentialSavingsRs || 0,
      exportAccessor: r => `${r.rcaCategory} | Should Use ${r.recommendedCarrier} [${r.operatingZone}]: ${r.recommendationReason}`,
      render: r => (
        <div style={{ maxWidth: 270, fontSize: 11, lineHeight: 1.35 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, color: r.rcaCategory === 'Optimal Execution' ? '#4ade80' : '#fbbf24' }}>
              {r.rcaCategory}
            </span>
          </div>
          <div style={{ color: '#cbd5e1', fontSize: 10, marginTop: 2 }}>
            Policy: <strong>{r.recommendedCarrier}</strong> ({r.operatingZone}) — {r.recommendationReason}
          </div>
        </div>
      ),
    },
  ]

  const pendingFreightTotal = filteredPendingPos.reduce((a, p) => a + (p.estFreightCost ?? 0), 0)
  const pendingOwnCount = filteredPendingPos.filter(p => p.recommendedCarrier === 'Own Vehicle').length
  const pendingPonCount = filteredPendingPos.filter(p => p.recommendedCarrier === 'Pon Pure Logistics').length
  const activeScopeLabel = selectedMonth === 'All' ? 'All Months' : formatMonthLabel(selectedMonth)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* HEADER + GLOBAL TAB-WIDE MONTH & DIMENSION FILTER BAR */}
      <ProfileSection />
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Logistics Dispatch Priority, RCA, MoM Trends &amp; Cost Forecast
              </h1>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 16, fontSize: 11, fontWeight: 600,
                background: isLiveSync ? '#10b98120' : '#f59e0b20',
                color: isLiveSync ? '#10b981' : '#fbbf24',
                border: `1px solid ${isLiveSync ? '#10b98150' : '#f59e0b50'}`,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: isLiveSync ? '#10b981' : '#fbbf24' }} />
                {isLiveSync ? `Source: ${MASTER_PO_TAB} (gid=${MASTER_PO_GID})` : (isLoading ? 'Syncing Sheet…' : 'Awaiting Master PO Data')}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
              Active Scope: <strong style={{ color: '#38bdf8' }}>{activeScopeLabel}</strong> · Master PO AL <code>Status</code> split into{' '}
              <strong style={{ color: '#4ade80' }}>{analytics.pendingDispatchPos?.length || 0} Pending for Dispatch</strong> (Priority Queue) vs{' '}
              <strong style={{ color: '#cbd5e1' }}>{analytics.shipments.length} Dispatched POs</strong> (RCA) · Unique <code>Transport Charge</code> per PO
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => { onRefresh?.(); if (!onRefresh) feed?.refresh?.() }}
              disabled={isLoading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#1e293b', border: '1px solid #334155', color: '#f1f5f9', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: isLoading ? 'wait' : 'pointer' }}
            >
              ↻ {isLoading ? 'Syncing…' : 'Refresh Live Sheets'}
            </button>
            <a
              href={`https://docs.google.com/spreadsheets/d/${LOGISTICS_SPREADSHEET_ID}/edit#gid=${MASTER_PO_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#0ea5e9', color: '#fff', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, textDecoration: 'none' }}
            >
              📊 Open {MASTER_PO_TAB} Sheet
            </a>
          </div>
        </div>

        {/* TAB-WIDE MONTH FILTER + CROSS-FILTER CONTROLS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16, paddingTop: 14, borderTop: '1px solid #334155' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8' }}>📅 MONTH FILTER (ENTIRE TAB):</span>
            {['All', ...monthOptions].map(m => {
              const active = selectedMonth === m
              const info = monthBadgeInfo.get(m)
              const mSummary = trends.monthlySummary.find(x => x.month === m)
              return (
                <button
                  key={m}
                  onClick={() => setSelectedMonth(m)}
                  style={{
                    padding: '5px 12px', borderRadius: 16, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                    background: active ? 'rgba(56, 189, 248, 0.2)' : '#0f172a',
                    color: active ? '#38bdf8' : '#94a3b8',
                  }}
                >
                  {m === 'All'
                    ? `All Months (${analytics.shipments.length} + ${analytics.pendingDispatchPos?.length || 0} Pending)`
                    : `${formatMonthLabel(m)}${mSummary?.isPartialMtd ? ' · MTD' : ''} (${info ? info.shipped + (info.pending ? `+${info.pending}P` : '') : 0})`}
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="search"
              placeholder="Search PO #, Invoice, City, Hub, Carrier, RCA…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              style={{ ...controlStyle, flex: 1, minWidth: 220 }}
            />
            <select aria-label="Platform filter" value={selectedPlatform} onChange={e => setSelectedPlatform(e.target.value)} style={controlStyle}>
              {platformOptions.map(p => <option key={p} value={p}>{p === 'All' ? 'All Platforms' : p}</option>)}
            </select>
            <select aria-label="Carrier filter" value={selectedCarrier} onChange={e => setSelectedCarrier(e.target.value)} style={controlStyle}>
              {carrierOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Transporters' : c}</option>)}
            </select>
            <select aria-label="Location filter" value={selectedCity} onChange={e => setSelectedCity(e.target.value)} style={controlStyle}>
              {cityOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Locations' : c}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* SECTION 2: KRA SUMMARY CARDS (RESPECTING TAB-WIDE MONTH + FILTERS) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <StatCard
          label={`Dispatched Spend (${activeScopeLabel})`}
          icon="💳"
          color="#3b82f6"
          value={currency(kpiData.totalCost)}
          change={`${kpiData.freightPctOfInv != null ? `${kpiData.freightPctOfInv.toFixed(1)}% of Invoice Val · ` : ''}${kpiData.poMatchedCount}/${kpiData.totalShipments} matched Master PO`}
          tooltip={kpiData.platforms.length > 0 ? (
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>Spend by Platform ({activeScopeLabel})</div>
              {kpiData.platforms.map(p => (
                <TooltipRow key={p.platform} label={`${p.platform} (${p.shipments} POs)`} value={`${currency(p.cost)} (${p.costShare.toFixed(1)}%)`} valueColor="#38bdf8" />
              ))}
            </div>
          ) : undefined}
        />

        <StatCard
          label="Dispatched Weight & Boxes"
          icon="⚖️"
          color="#10b981"
          value={`${Math.round(kpiData.totalTonnage).toLocaleString()} KG`}
          change={`${(kpiData.totalTonnage / 1000).toFixed(2)} MT · ${Math.round(kpiData.totalBoxes).toLocaleString()} boxes · ${Math.round(kpiData.totalQty).toLocaleString()}u`}
          tooltip={kpiData.carriers.length > 0 ? (
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>Carrier Volume Share</div>
              {kpiData.carriers.map(c => (
                <TooltipRow key={c.carrier} label={`${c.carrier} (${c.shipments} POs)`} value={`${Math.round(c.tonnage).toLocaleString()} KG (${c.volumeShare.toFixed(1)}%)`} valueColor={CARRIER_COLORS[c.carrier]} />
              ))}
            </div>
          ) : undefined}
        />

        <StatCard
          label="Rate & Box Economics"
          icon="🎯"
          color="#a855f7"
          value={`₹${kpiData.avgRate.toFixed(2)} / KG`}
          change={`₹${kpiData.costPerBox.toFixed(0)}/box · ₹${kpiData.costPerUnit.toFixed(2)}/unit`}
        />

        <StatCard
          label="Delivery Time & SLA KRA"
          icon="⏱️"
          color="#06b6d4"
          value={kpiData.avgTransitDays != null ? `${kpiData.avgTransitDays.toFixed(1)} Days` : '—'}
          change={`${kpiData.slaOnTimePct != null ? `${kpiData.slaOnTimePct.toFixed(1)}% Appt SLA ✓ · ` : ''}RTO ${kpiData.rtoRatePct.toFixed(1)}%`}
        />

        <StatCard
          label="RCA Avoidable Freight Variance"
          icon="🔎"
          color="#eab308"
          value={currency(kpiData.totalPotentialSavings)}
          valueColor={kpiData.totalPotentialSavings > 0 ? '#facc15' : '#4ade80'}
          change={`${baseScopedShipments.filter(s => !s.isOptimalCarrier && s.potentialSavingsRs > 25).length} dispatched POs deviated from optimal rule`}
        />
      </div>

      {/* SECTION 3: UPCOMING LOGISTICS COST PREDICTION & MONTH-ON-MONTH TRENDS */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div>
          <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
            Month-on-Month (MoM) Trends &amp; Upcoming Logistics Cost Forecast
          </h2>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
            Baseline anchored on completed months
            {forecast.baselineMonth ? ` (${forecast.priorMonth ? `${formatMonthLabel(forecast.priorMonth)} → ` : ''}${formatMonthLabel(forecast.baselineMonth)})` : ''}
            {forecast.isCurrentMonthPartialMtd ? ` · Excludes partial MTD ${formatMonthLabel(trends.months[trends.months.length - 1])} (${forecast.mtdShipments} PO) from shrinking trend` : ''}
          </div>
        </div>

        {/* FORECAST KPI STRIP */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))', gap: 12 }}>
          <div style={{ background: '#0f172a', borderRadius: 10, padding: 14, border: '1px solid #334155' }}>
            <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>
              LAST COMPLETED MONTH ({forecast.baselineMonth ? formatMonthLabel(forecast.baselineMonth) : '—'})
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#f1f5f9', marginTop: 4 }}>{currency(forecast.lastFullMonthCost)}</div>
            <div style={{ fontSize: 11, color: forecast.momChangePct > 0 ? '#f87171' : '#4ade80', marginTop: 4, fontWeight: 600 }}>
              {forecast.momChangePct != null
                ? `${formatPctDelta(forecast.momChangePct)} MoM vs ${formatMonthLabel(forecast.priorMonth)} (${currency(forecast.priorFullMonthCost)})`
                : 'Baseline month'}
            </div>
          </div>

          <div style={{ background: 'rgba(234, 179, 8, 0.08)', borderRadius: 10, padding: 14, border: '1px solid rgba(234, 179, 8, 0.35)' }}>
            <div style={{ fontSize: 11, color: '#facc15', fontWeight: 700 }}>
              PREDICTED COST ({forecast.targetMonth ? formatMonthLabel(forecast.targetMonth) : 'UPCOMING'})
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#fde047', marginTop: 4 }}>{currency(forecast.predictedUpcomingCost)}</div>
            <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}>
              {formatPctDelta(forecast.weightedTrendGrowthPct)} trend vs {forecast.baselineMonth ? formatMonthLabel(forecast.baselineMonth) : 'last mo'} · Rate×Vol: {currency(forecast.rateModelCost)}
            </div>
          </div>

          <div style={{ background: 'rgba(16, 185, 129, 0.08)', borderRadius: 10, padding: 14, border: '1px solid rgba(16, 185, 129, 0.35)' }}>
            <div style={{ fontSize: 11, color: '#4ade80', fontWeight: 700 }}>
              ZONE-OPTIMIZED BUDGET TARGET
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#4ade80', marginTop: 4 }}>{currency(forecast.optimizedPredictedCost)}</div>
            <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}>
              Saves ~{currency(Math.max(0, forecast.predictedUpcomingCost - forecast.optimizedPredictedCost))} with Own Vehicle &amp; optimal zone routing
            </div>
          </div>

          <div style={{ background: '#0f172a', borderRadius: 10, padding: 14, border: '1px solid #334155' }}>
            <div style={{ fontSize: 11, color: '#38bdf8', fontWeight: 700 }}>
              ACTIVE MTD + PENDING DISPATCH QUEUE
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, color: '#38bdf8', marginTop: 4 }}>
              {currency(forecast.mtdActualCost + forecast.pendingPipelineCost)}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
              MTD Billed: {currency(forecast.mtdActualCost)} ({forecast.mtdShipments}) · Pending: {currency(forecast.pendingPipelineCost)} ({forecast.pendingPoCount} POs)
            </div>
          </div>
        </div>

        {/* MoM CHARTS SIDE-BY-SIDE (PLATFORM-WISE + TRANSPORTER-WISE) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
          <div style={{ background: '#0f172a', borderRadius: 10, padding: 14, border: '1px solid #334155' }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 10px', color: '#f1f5f9' }}>
              Platform-Wise MoM Spend &amp; Forecast
            </h3>
            {platformMomChartData.length === 0 ? (
              <ChartEmpty icon="📈" message="Monthly data unavailable yet" />
            ) : (
              <div style={{ height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={platformMomChartData} margin={{ top: 8, right: 10, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                    <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `₹${(v / 1000).toFixed(0)}k`} />
                    <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} formatter={v => currency(v)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {trends.platformKeys.map((plat, i) => (
                      <Bar
                        key={plat}
                        dataKey={plat}
                        stackId="plat"
                        fill={PLATFORM_COLORS[plat] || FALLBACK_PALETTE[i % FALLBACK_PALETTE.length]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div style={{ background: '#0f172a', borderRadius: 10, padding: 14, border: '1px solid #334155' }}>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 10px', color: '#f1f5f9' }}>
              Transporter-Wise MoM Spend &amp; Forecast
            </h3>
            {carrierMomChartData.length === 0 ? (
              <ChartEmpty icon="🚚" message="Transporter monthly trend unavailable yet" />
            ) : (
              <div style={{ height: 240 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={carrierMomChartData} margin={{ top: 8, right: 10, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                    <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `₹${(v / 1000).toFixed(0)}k`} />
                    <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} formatter={v => currency(v)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    {trends.carrierKeys.map((car, i) => (
                      <Bar
                        key={car}
                        dataKey={car}
                        stackId="car"
                        fill={CARRIER_COLORS[car] || FALLBACK_PALETTE[i % FALLBACK_PALETTE.length]}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        {/* MoM + PREDICTION TABLES (PLATFORM-WISE & TRANSPORTER-WISE) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 8px', color: '#f1f5f9' }}>
              Platform-Wise Month-on-Month Spend &amp; Predicted Next Month Cost
            </h3>
            <DataTable
              columns={platformMomColumns}
              rows={trends.platformTrends}
              pageSize={10}
              filename="logistics_platform_mom_forecast.csv"
            />
          </div>

          <div>
            <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 8px', color: '#f1f5f9' }}>
              Transporter-Wise Month-on-Month Spend &amp; Predicted Next Month Cost
            </h3>
            <DataTable
              columns={carrierMomColumns}
              rows={trends.carrierTrends}
              pageSize={10}
              filename="logistics_transporter_mom_forecast.csv"
            />
          </div>
        </div>
      </div>

      {/* SECTION 4: CHARTS FOR SELECTED MONTH / SLICE */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
            Freight Cost Share by Courier ({activeScopeLabel})
          </h3>
          {carrierPieData.length === 0 ? (
            <ChartEmpty icon="🚚" message={isLoading ? 'Loading carrier share…' : 'No freight spend for active filters'} />
          ) : (
            <>
              <div style={{ height: 220 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={carrierPieData} cx="50%" cy="50%" innerRadius={52} outerRadius={80} paddingAngle={4} dataKey="value">
                      {carrierPieData.map((entry, idx) => <Cell key={idx} fill={entry.color} stroke="none" />)}
                    </Pie>
                    <ReTooltip
                      contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12, color: '#f1f5f9' }}
                      formatter={val => currency(val)}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 14, flexWrap: 'wrap', marginTop: 8 }}>
                {carrierPieData.map(c => (
                  <div key={c.name} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#cbd5e1' }}>
                    <span style={{ width: 9, height: 9, borderRadius: '50%', background: c.color }} />
                    <span>{c.name}: <strong>{currency(c.value)}</strong></span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
            Top Destination Locations — Freight Spend &amp; Weight ({activeScopeLabel})
          </h3>
          {destChartData.length === 0 ? (
            <ChartEmpty icon="📍" message="No destination records match active filters" />
          ) : (
            <div style={{ height: 250 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={destChartData} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                  <XAxis dataKey="destination" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `₹${(v / 1000).toFixed(0)}k`} />
                  <ReTooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
                    formatter={(value, name) => [name === 'spend' ? currency(value) : `${value} KG`, name === 'spend' ? 'Logistics Spend' : 'Weight']}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                  />
                  <Bar dataKey="spend" name="spend" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* SECTION 5: PLATFORM-WISE KRA, P&L & TRANSPORTER SUGGESTIONS */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
            Platform-Wise Logistics KRA, Integrated P&amp;L &amp; Policy Recommendation ({activeScopeLabel})
          </h3>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
            Combines Master PO delivery/SLA dates, {activeScopeLabel} Sales Net Revenue, Ads spend, and Logistics Cost
          </div>
        </div>
        <DataTable columns={platformColumns} rows={kpiData.platforms} pageSize={10} filename={`logistics_platform_kra_pnl_${selectedMonth}.csv`} />
      </div>

      {/* SECTION 6: CARRIER SCORECARD */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
          Transporter / Courier KRA Scorecard ({activeScopeLabel})
        </h3>
        <DataTable columns={carrierColumns} rows={kpiData.carriers} pageSize={10} filename={`logistics_carrier_scorecard_${selectedMonth}.csv`} />
      </div>

      {/* PRIORITY #1: PENDING FOR DISPATCH — ACTIONABLE TRANSPORTER QUEUE */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid rgba(16, 185, 129, 0.45)', boxShadow: '0 0 0 1px rgba(16,185,129,0.1)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 10, background: 'rgba(16,185,129,0.2)', color: '#4ade80', border: '1px solid rgba(16,185,129,0.45)', letterSpacing: '0.04em' }}>
                PRIORITY · PRE-DISPATCH ACTION
              </span>
              <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Pending for Dispatch — Unique Transporter Assignment ({filteredPendingPos.length} POs)
              </h2>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
              Master PO AL <code>Status = Pending for Dispatch</code> · Assign transporter before gate-out:
              Coimbatore → <strong style={{ color: '#14b8a6' }}>Own Vehicle ({pendingOwnCount})</strong>,
              Near-Expiry → <strong style={{ color: '#22c55e' }}>Pon Pure ({pendingPonCount})</strong>,
              TN/KA/HYD → <strong style={{ color: '#38bdf8' }}>Best of CXL/LCC/Rivigo</strong>,
              Pan-India → <strong style={{ color: '#f97316' }}>Rivigo</strong>.
            </div>
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1', textAlign: 'right' }}>
            <div>Est. Pre-Dispatch Budget: <strong style={{ color: '#4ade80', fontSize: 14 }}>{currency(pendingFreightTotal)}</strong></div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>Scope: {activeScopeLabel}</div>
          </div>
        </div>
        <DataTable
          columns={pendingDispatchColumns}
          rows={filteredPendingPos}
          pageSize={10}
          filename={`pending_dispatch_transporter_plan_${selectedMonth}.csv`}
          emptyMessage={`No Pending for Dispatch POs match the current filters (${activeScopeLabel}).`}
        />
      </div>

      {/* SECTION 7: ALREADY DISPATCHED POs — FREIGHT AUDIT & RCA (SPLIT BY MASTER PO AL STATUS) */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 10, fontWeight: 800, padding: '3px 8px', borderRadius: 10, background: 'rgba(148,163,184,0.18)', color: '#cbd5e1', border: '1px solid rgba(148,163,184,0.35)', letterSpacing: '0.04em' }}>
                HISTORICAL AUDIT &amp; RCA
              </span>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Already Dispatched POs — Freight &amp; Carrier RCA ({filteredRcaShipments.length} POs)
              </h3>
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
              Dispatched/billed POs segmented by Master PO AL <code>Status</code> for cost &amp; SLA root-cause review (Pending POs are separated in Priority Queue above)
            </div>
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1' }}>
            RCA Spend: <strong style={{ color: '#22c55e' }}>{currency(filteredRcaShipments.reduce((a, s) => a + s.logisticsAmount, 0))}</strong> · Variance:{' '}
            <strong style={{ color: '#facc15' }}>{currency(filteredRcaShipments.reduce((a, s) => a + (s.potentialSavingsRs || 0), 0))}</strong>
          </div>
        </div>

        {/* AL Status split pills */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>Master PO Status:</span>
          {RCA_STATUS_FILTERS.map(st => {
            const active = rcaStatusFilter === st.id
            const cnt = rcaStatusCounts[st.id] || 0
            return (
              <button
                key={st.id}
                onClick={() => setRcaStatusFilter(st.id)}
                style={{
                  padding: '4px 11px', borderRadius: 14, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                  background: active ? 'rgba(56, 189, 248, 0.2)' : '#0f172a',
                  color: active ? '#38bdf8' : '#94a3b8',
                }}
              >
                {st.label} ({cnt})
              </button>
            )
          })}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#cbd5e1', cursor: 'pointer', marginLeft: 'auto' }}>
            <input type="checkbox" checked={onlySavings} onChange={e => setOnlySavings(e.target.checked)} />
            Only Avoidable Variance
          </label>
        </div>

        {/* RCA Root-Cause clickable pills */}
        {rcaCauseSummary.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14, padding: '8px 10px', background: '#0f172a', borderRadius: 8, border: '1px solid #334155' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>RCA Root Cause:</span>
            <button
              onClick={() => setSelectedRcaCause('All')}
              style={{
                padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                border: `1px solid ${selectedRcaCause === 'All' ? '#38bdf8' : '#334155'}`,
                background: selectedRcaCause === 'All' ? 'rgba(56,189,248,0.18)' : 'transparent',
                color: selectedRcaCause === 'All' ? '#38bdf8' : '#94a3b8',
              }}
            >
              All Causes
            </button>
            {rcaCauseSummary.map(c => {
              const active = selectedRcaCause === c.cause
              const opt = c.cause === 'Optimal Execution'
              return (
                <button
                  key={c.cause}
                  onClick={() => setSelectedRcaCause(active ? 'All' : c.cause)}
                  style={{
                    padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    border: `1px solid ${active ? '#facc15' : '#334155'}`,
                    background: active ? 'rgba(250,204,21,0.16)' : 'transparent',
                    color: active ? '#fde047' : opt ? '#4ade80' : '#cbd5e1',
                  }}
                >
                  {c.cause}: {c.count} POs{c.savings > 25 ? ` (${currency(c.savings)})` : ''}
                </button>
              )
            })}
          </div>
        )}

        <DataTable
          columns={rcaShipmentColumns}
          rows={filteredRcaShipments}
          pageSize={15}
          filename={`logistics_dispatched_rca_${selectedMonth}_${rcaStatusFilter}.csv`}
          emptyMessage={isLoading ? 'Loading Logistics Cost sheet & Master PO joins…' : 'No dispatched PO records match your active filters.'}
        />

        {filteredInTransitUnbilled.length > 0 && (
          <details style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #334155' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13, color: '#94a3b8' }}>
              🚚 In-Transit Master POs without Logistics Cost entry yet ({filteredInTransitUnbilled.length} POs)
            </summary>
            <div style={{ marginTop: 10 }}>
              <DataTable
                columns={pendingDispatchColumns}
                rows={filteredInTransitUnbilled}
                pageSize={10}
                filename={`intransit_unbilled_pos_${selectedMonth}.csv`}
              />
            </div>
          </details>
        )}
      </div>
    </div>
  )
}
