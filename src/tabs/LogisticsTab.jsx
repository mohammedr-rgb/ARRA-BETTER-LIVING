import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer,
  PieChart, Pie, Cell,
} from 'recharts'
import {
  LOGISTICS_SPREADSHEET_ID,
  LOGISTICS_COST_GID,
  LOGISTICS_COST_TAB,
  fetchLogisticsCostSheetData,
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
  Unknown: '#64748b',
}

const currency = v => (v == null || !Number.isFinite(v))
  ? '—'
  : `₹${Math.round(v).toLocaleString('en-IN')}`

const formatMonthLabel = (ym) => {
  if (!ym || !ym.includes('-')) return ym
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return `${MONTH_NAMES[m - 1]} ${String(y).slice(2)}`
}

const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  padding: '8px 12px',
  color: '#f1f5f9',
  fontSize: 13,
}

export default function LogisticsTab({ data = [], allData = [], globalPlatform = 'All', onOpenPO }) {
  const feed = useSalesFeed()
  const salesRows = feed?.sourceData?.sales || []
  const adsRows = feed?.sourceData?.ads || []
  const aliases = feed?.config?.platformAliases || {}
  const masterPoRows = allData?.length ? allData : data

  const [logisticsLines, setLogisticsLines] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [isLiveSync, setIsLiveSync] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [lastSynced, setLastSynced] = useState('')

  // Filters
  const [selectedMonth, setSelectedMonth] = useState('All')
  const [selectedPlatform, setSelectedPlatform] = useState(globalPlatform || 'All')
  const [selectedCarrier, setSelectedCarrier] = useState('All')
  const [selectedCity, setSelectedCity] = useState('All')
  const [onlySavings, setOnlySavings] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    setSelectedPlatform(globalPlatform || 'All')
  }, [globalPlatform])

  const loadLiveData = useCallback(async () => {
    setIsLoading(true)
    setSyncError('')
    const result = await fetchLogisticsCostSheetData(aliases)
    if (result.success) {
      setLogisticsLines(result.lines)
      setIsLiveSync(true)
      setLastSynced(result.timestamp)
    } else {
      setIsLiveSync(false)
      setSyncError(result.error || 'Could not load Logistics Cost sheet')
    }
    setIsLoading(false)
  }, [aliases])

  useEffect(() => {
    loadLiveData()
  }, [loadLiveData])

  const analytics = useMemo(() => buildLogisticsAnalytics({
    logisticsLines,
    masterPoRows,
    salesRows,
    adsRows,
    aliases,
  }), [logisticsLines, masterPoRows, salesRows, adsRows, aliases])

  const monthOptions = useMemo(() => {
    const months = [...new Set(analytics.shipments.map(s => s.month).filter(Boolean))].sort().reverse()
    return months
  }, [analytics.shipments])

  const carrierOptions = useMemo(
    () => ['All', ...[...new Set(analytics.shipments.map(s => s.courier).filter(Boolean))].sort()],
    [analytics.shipments],
  )

  const cityOptions = useMemo(
    () => ['All', ...[...new Set(analytics.shipments.map(s => s.location).filter(Boolean))].sort()],
    [analytics.shipments],
  )

  const platformOptions = useMemo(
    () => ['All', ...[...new Set(analytics.shipments.map(s => s.platform).filter(Boolean))].sort()],
    [analytics.shipments],
  )

  const filteredShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return analytics.shipments.filter(s => {
      if (selectedMonth !== 'All' && s.month !== selectedMonth) return false
      if (selectedPlatform !== 'All' && s.platform !== selectedPlatform) return false
      if (selectedCarrier !== 'All' && s.courier !== selectedCarrier) return false
      if (selectedCity !== 'All' && s.location !== selectedCity) return false
      if (onlySavings && (s.isOptimalCarrier || (s.potentialSavingsRs <= 25 && s.daysSaved < 0.5))) return false
      if (q) {
        const hay = `${s.poNumber} ${s.invoice} ${s.location} ${s.hubName} ${s.platform} ${s.courier} ${s.skuSummary} ${s.recommendedCarrier}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [analytics.shipments, selectedMonth, selectedPlatform, selectedCarrier, selectedCity, onlySavings, searchQuery])

  const filteredOpenPos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return analytics.openPoRecommendations.filter(po => {
      if (selectedPlatform !== 'All' && po.platform !== selectedPlatform) return false
      if (selectedCity !== 'All' && po.city !== selectedCity) return false
      if (q && !`${po.poNumber} ${po.city} ${po.hubName} ${po.platform} ${po.recommendedCarrier}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [analytics.openPoRecommendations, selectedPlatform, selectedCity, searchQuery])

  const kpiData = useMemo(() => summarizeLogisticsSlice({
    shipments: filteredShipments,
    salesByPlat: analytics.salesByPlat,
    adsByPlat: analytics.adsByPlat,
    benchmarks: analytics.benchmarks,
  }), [filteredShipments, analytics.salesByPlat, analytics.adsByPlat, analytics.benchmarks])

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
          <div style={{ fontSize: 10, color: '#94a3b8' }}>₹{r.avgRate.toFixed(1)}/KG · ₹{r.costPerBox.toFixed(0)}/box</div>
        </div>
      ),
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
      label: 'Sales Net / Inv / Ads',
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

  const poShipmentColumns = [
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
        <div style={{ maxWidth: 190 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{r.location}</div>
          <div style={{ fontSize: 10, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.hubName}>{r.hubName || '—'}</div>
        </div>
      ),
    },
    {
      key: 'weightKg',
      label: 'Qty / KG / Box',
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
      label: 'Actual Courier',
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
      label: 'Logistics Cost',
      align: 'right',
      accessor: r => r.logisticsAmount,
      render: r => (
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#22c55e' }}>{currency(r.logisticsAmount)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.ratePerKg != null ? `₹${r.ratePerKg.toFixed(1)}/KG` : '—'}
            {r.freightPctOfInv != null ? ` · ${r.freightPctOfInv.toFixed(1)}% Inv` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'poStatus',
      label: 'Master PO & Delivery SLA',
      accessor: r => r.transitDays ?? 999,
      exportAccessor: r => `${r.poStatus} · ${r.transitDays != null ? `${r.transitDays}d` : 'pending'}`,
      render: r => (
        <div style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 600, color: r.poStatus === 'Delivered' ? '#4ade80' : r.poStatus === 'RTO' ? '#f87171' : '#facc15' }}>{r.poStatus}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.transitDays != null ? `${r.transitDays}d transit` : 'No delivery date'}
            {r.slaMet === true ? ' · SLA ✓' : r.slaMet === false ? ` · +${r.delayDays}d late` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'recommendedCarrier',
      label: 'Transporter Suggestion (Zone + Cost + SLA)',
      accessor: r => r.potentialSavingsRs || 0,
      exportAccessor: r => `${r.recommendedCarrier} [${r.operatingZone}]: ${r.recommendationReason}`,
      render: r => (
        <div style={{ maxWidth: 265, fontSize: 11, lineHeight: 1.35 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 700, color: r.isOptimalCarrier ? '#4ade80' : '#38bdf8' }}>
              {r.isOptimalCarrier ? `✓ ${r.recommendedCarrier}` : `→ ${r.recommendedCarrier}`}
            </span>
            <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 4, background: 'rgba(148,163,184,0.16)', color: '#cbd5e1', fontWeight: 600 }}>
              {r.operatingZone}
            </span>
          </div>
          <div style={{ color: '#cbd5e1', fontSize: 10, marginTop: 2 }}>{r.recommendationReason}</div>
        </div>
      ),
    },
  ]

  const openPoColumns = [
    {
      key: 'poNumber',
      label: 'Open PO #',
      accessor: r => r.poNumber,
      render: r => r.poNumber && onOpenPO ? (
        <button type="button" onClick={() => onOpenPO({ 'PO Number': r.poNumber })} style={{ background: 'none', border: 0, padding: 0, fontFamily: 'monospace', fontWeight: 700, color: '#38bdf8', cursor: 'pointer', textDecoration: 'underline' }}>{r.poNumber}</button>
      ) : r.poNumber,
    },
    { key: 'platform', label: 'Platform', accessor: r => r.platform },
    { key: 'city', label: 'Destination', accessor: r => r.city },
    { key: 'operatingZone', label: 'Operating Zone', accessor: r => r.operatingZone },
    { key: 'status', label: 'Stage', accessor: r => r.status },
    { key: 'appointmentIso', label: 'Appt Date', accessor: r => r.appointmentIso || '9999', render: r => r.appointmentIso || '—' },
    { key: 'tonnageKg', label: 'Weight / Boxes', align: 'right', accessor: r => r.tonnageKg, render: r => `${Math.round(r.tonnageKg).toLocaleString()} kg · ${Math.round(r.boxes)}b` },
    { key: 'recommendedCarrier', label: 'Recommended Transporter', accessor: r => r.recommendedCarrier, render: r => <strong style={{ color: '#4ade80' }}>★ {r.recommendedCarrier}</strong> },
    { key: 'estFreightCost', label: 'Est Freight', align: 'right', accessor: r => r.estFreightCost ?? -1, render: r => r.estFreightCost != null ? `${currency(r.estFreightCost)} (${r.estRatePerKg?.toFixed(1)}/KG)` : '—' },
    { key: 'estTransitDays', label: 'Est Transit', align: 'right', accessor: r => r.estTransitDays ?? 999, render: r => r.estTransitDays != null ? `${r.estTransitDays.toFixed(1)}d` : '—' },
    { key: 'recommendationReason', label: 'Routing Basis', accessor: r => r.recommendationReason, render: r => <span style={{ fontSize: 11, color: '#cbd5e1' }}>{r.recommendationReason}</span> },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* HEADER */}
      <ProfileSection>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Logistics Cost, P&amp;L &amp; Transporter Advisor
              </h1>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 16, fontSize: 11, fontWeight: 600,
                background: isLiveSync ? '#10b98120' : '#f59e0b20',
                color: isLiveSync ? '#10b981' : '#fbbf24',
                border: `1px solid ${isLiveSync ? '#10b98150' : '#f59e0b50'}`,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: isLiveSync ? '#10b981' : '#fbbf24' }} />
                {isLiveSync ? `Live Synced (${LOGISTICS_COST_TAB})` : (isLoading ? 'Syncing Sheet…' : 'Sync Issue')}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
              Source: <strong>{LOGISTICS_COST_TAB}</strong> (gid={LOGISTICS_COST_GID}) joined with Master PO_Data, Sales &amp; Ads • {analytics.shipments.length} unique shipped POs ({logisticsLines.length} SKU lines)
              {lastSynced ? ` · Synced ${new Date(lastSynced).toLocaleTimeString()}` : ''}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => { loadLiveData(); feed?.refresh?.() }}
              disabled={isLoading || feed?.loading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#1e293b', border: '1px solid #334155', color: '#f1f5f9', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: isLoading ? 'wait' : 'pointer' }}
            >
              ↻ {isLoading || feed?.loading ? 'Syncing…' : 'Refresh Live Sheets'}
            </button>
            <a
              href={`https://docs.google.com/spreadsheets/d/${LOGISTICS_SPREADSHEET_ID}/edit#gid=${LOGISTICS_COST_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#0ea5e9', color: '#fff', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, textDecoration: 'none' }}
            >
              📊 Open Logistics Cost Sheet
            </a>
          </div>
        </div>

        {syncError && (
          <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: 12 }}>
            {syncError}
          </div>
        )}

        {/* Month filter pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 16, paddingTop: 14, borderTop: '1px solid #334155' }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: '#94a3b8' }}>📅 INVOICE MONTH:</span>
          {['All', ...monthOptions].map(m => {
            const active = selectedMonth === m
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
                {m === 'All' ? `All Months (${analytics.shipments.length})` : formatMonthLabel(m)}
              </button>
            )
          })}
        </div>
      </ProfileSection>

      {/* KRA METRICS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <StatCard
          label="Total Logistics Spend"
          icon="💳"
          color="#3b82f6"
          value={currency(kpiData.totalCost)}
          change={`${kpiData.freightPctOfInv != null ? `${kpiData.freightPctOfInv.toFixed(1)}% of Invoice Val · ` : ''}${kpiData.poMatchedCount}/${kpiData.totalShipments} matched Master PO`}
          tooltip={kpiData.platforms.length > 0 ? (
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>Spend by Platform</div>
              {kpiData.platforms.map(p => (
                <TooltipRow key={p.platform} label={`${p.platform} (${p.shipments} POs)`} value={`${currency(p.cost)} (${p.costShare.toFixed(1)}%)`} valueColor="#38bdf8" />
              ))}
            </div>
          ) : undefined}
        />

        <StatCard
          label="Total Weight & Boxes"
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
          tooltip={kpiData.carriers.length > 0 ? (
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>Carrier Freight Rates (₹/KG)</div>
              {kpiData.carriers.map(c => (
                <TooltipRow key={c.carrier} label={c.carrier} value={`₹${c.avgRate.toFixed(2)}/KG`} valueColor={CARRIER_COLORS[c.carrier]} />
              ))}
            </div>
          ) : undefined}
        />

        <StatCard
          label="Delivery Time & SLA KRA"
          icon="⏱️"
          color="#06b6d4"
          value={kpiData.avgTransitDays != null ? `${kpiData.avgTransitDays.toFixed(1)} Days` : '—'}
          change={`${kpiData.slaOnTimePct != null ? `${kpiData.slaOnTimePct.toFixed(1)}% Appt SLA ✓ · ` : ''}RTO ${kpiData.rtoRatePct.toFixed(1)}%`}
        />

        <StatCard
          label="Transporter Savings Potential"
          icon="💡"
          color="#eab308"
          value={currency(kpiData.totalPotentialSavings)}
          valueColor={kpiData.totalPotentialSavings > 0 ? '#facc15' : '#4ade80'}
          change={`${filteredShipments.filter(s => !s.isOptimalCarrier && s.potentialSavingsRs > 25).length} POs can switch to lower cost/faster carrier`}
        />
      </div>

      {/* CHARTS ROW */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
            Freight Cost Share by Courier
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
            Top Destination Locations — Freight Spend &amp; Weight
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

      {/* PLATFORM-WISE INTEGRATED KRA, P&L & TRANSPORTER SUGGESTIONS */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
            Platform-Wise Logistics KRA, Integrated P&amp;L (Sales + Invoice + Ads + Freight) &amp; Transporter Recommendation
          </h3>
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
            Combines Master PO delivery/SLA dates, Sales Net Revenue, Ads spend, and Logistics Cost to rank optimal carrier per platform
          </div>
        </div>
        <DataTable columns={platformColumns} rows={kpiData.platforms} pageSize={10} filename="logistics_platform_kra_pnl.csv" />
      </div>

      {/* CARRIER SCORECARD */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
          Transporter / Courier KRA Scorecard (Cost vs. Delivery Time vs. SLA)
        </h3>
        <DataTable columns={carrierColumns} rows={kpiData.carriers} pageSize={10} filename="logistics_carrier_scorecard.csv" />
      </div>

      {/* FILTERS + PO-WISE TRANSPORTER SUGGESTION & SHIPMENT TABLE */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          <input
            type="search"
            placeholder="Search PO #, Invoice, Hub, City, SKU, Carrier…"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{ ...controlStyle, flex: 1, minWidth: 220 }}
          />
          <select aria-label="Platform filter" value={selectedPlatform} onChange={e => setSelectedPlatform(e.target.value)} style={controlStyle}>
            {platformOptions.map(p => <option key={p} value={p}>{p === 'All' ? 'All Platforms' : p}</option>)}
          </select>
          <select aria-label="Carrier filter" value={selectedCarrier} onChange={e => setSelectedCarrier(e.target.value)} style={controlStyle}>
            {carrierOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Couriers' : c}</option>)}
          </select>
          <select aria-label="Location filter" value={selectedCity} onChange={e => setSelectedCity(e.target.value)} style={controlStyle}>
            {cityOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Locations' : c}</option>)}
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#cbd5e1', cursor: 'pointer' }}>
            <input type="checkbox" checked={onlySavings} onChange={e => setOnlySavings(e.target.checked)} />
            Only Optimization Savings
          </label>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
              PO-Wise Logistics Records &amp; Transporter Suggestions ({filteredShipments.length} POs)
            </h3>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>
              Click any PO # to inspect full PO lines, appointment SLA, and invoice cost
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1' }}>
            Filtered Spend: <strong style={{ color: '#22c55e' }}>{currency(kpiData.totalCost)}</strong> · Potential Savings: <strong style={{ color: '#facc15' }}>{currency(kpiData.totalPotentialSavings)}</strong>
          </div>
        </div>

        <DataTable
          columns={poShipmentColumns}
          rows={filteredShipments}
          pageSize={15}
          filename={`logistics_po_transporter_suggestions_${selectedCarrier}.csv`}
          emptyMessage={isLoading ? 'Loading Logistics Cost sheet & Master PO joins…' : 'No PO dispatches match your filters.'}
        />
      </div>

      {/* OPEN PO PRE-DISPATCH TRANSPORTER ADVISOR */}
      {filteredOpenPos.length > 0 && (
        <details className="recent-orders" style={{ padding: 18 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, color: '#38bdf8' }}>
            🚚 Open Master POs — Pre-Dispatch Transporter Suggestions ({filteredOpenPos.length} upcoming POs awaiting dispatch)
          </summary>
          <div style={{ marginTop: 12 }}>
            <DataTable
              columns={openPoColumns}
              rows={filteredOpenPos}
              pageSize={15}
              filename="open_po_transporter_recommendations.csv"
            />
          </div>
        </details>
      )}
    </div>
  )
}
