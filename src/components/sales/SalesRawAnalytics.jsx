import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis,
} from 'recharts'
import { DataTable } from '../DataTable'
import { ChartEmpty, StatCard, TooltipRow } from '../ui'
import defaultConfig from '../../../config/sources.json'
import {
  autoDetectMapping,
  calculateQCommerceDashboard,
  normalizeInventorySource,
  normalizeSalesSource,
} from '../../lib/v2/salesAnalytics'
import { loadSalesSources } from '../../lib/v2/salesDataService'

const SETTINGS_KEY = 'arra_sales_raw_settings_v2'
const LEGACY_SETTINGS_KEY = 'arra_sales_raw_settings_v1'

const PLATFORM_COLORS = {
  Blinkit: '#eab308',
  'Amazon Vendor': '#3b82f6',
  'Swiggy Instamart': '#f97316',
}

const STATUS_BADGE = {
  'Out of Stock': { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171', border: 'rgba(239, 68, 68, 0.35)' },
  'Critical (<7d)': { bg: 'rgba(249, 115, 22, 0.16)', color: '#fb923c', border: 'rgba(249, 115, 22, 0.35)' },
  'Low (7-14d)': { bg: 'rgba(234, 179, 8, 0.16)', color: '#facc15', border: 'rgba(234, 179, 8, 0.35)' },
  Healthy: { bg: 'rgba(34, 197, 94, 0.14)', color: '#4ade80', border: 'rgba(34, 197, 94, 0.32)' },
  'Overstock (>45d)': { bg: 'rgba(168, 85, 247, 0.16)', color: '#c084fc', border: 'rgba(168, 85, 247, 0.35)' },
  'No Stock Feed': { bg: 'rgba(100, 116, 139, 0.16)', color: '#94a3b8', border: 'rgba(100, 116, 139, 0.3)' },
}

function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')
    const legacy = !saved ? JSON.parse(localStorage.getItem(LEGACY_SETTINGS_KEY) || 'null') : null
    if (!saved) {
      return {
        ...structuredClone(defaultConfig),
        platformAliases: { ...defaultConfig.platformAliases, ...(legacy?.platformAliases || {}) },
        skuMaster: legacy?.skuMaster || {},
      }
    }
    return {
      ...structuredClone(defaultConfig),
      ...saved,
      platformAliases: { ...defaultConfig.platformAliases, ...(saved.platformAliases || {}) },
      skuMaster: saved.skuMaster || {},
      sources: defaultConfig.sources.map(source => {
        const override = saved.sources?.find(row => row.id === source.id) || {}
        return {
          ...source,
          ...override,
          mapping: { ...source.mapping, ...(override.mapping || {}) },
        }
      }),
    }
  } catch {
    return structuredClone(defaultConfig)
  }
}

const currency = value => (value == null || !Number.isFinite(value))
  ? '—'
  : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value)

const number = (value, digits = 0) => (value == null || !Number.isFinite(value))
  ? '—'
  : Number(value).toLocaleString('en-IN', { maximumFractionDigits: digits })

const controlStyle = {
  background: '#1e293b',
  border: '1px solid #334155',
  borderRadius: 8,
  color: '#f1f5f9',
  padding: '7px 10px',
  fontSize: 12,
}

function shiftIso(iso, deltaDays) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}

function ToggleGroup({ options, value, onChange }) {
  return (
    <div style={{ display: 'inline-flex', background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: 2, gap: 2 }}>
      {options.map(opt => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            style={{
              background: active ? '#2563eb' : 'transparent',
              color: active ? '#fff' : '#94a3b8',
              border: 0,
              borderRadius: 6,
              padding: '5px 10px',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export default function SalesRawAnalytics() {
  const [config, setConfig] = useState(readSettings)
  const [rawSources, setRawSources] = useState([])
  const [loading, setLoading] = useState(false)
  const [lastSynced, setLastSynced] = useState('')

  // Global dashboard filters
  const [rangePreset, setRangePreset] = useState('30D')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [platformFilter, setPlatformFilter] = useState('All')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [cityFilter, setCityFilter] = useState('All')

  // Zone-specific controls
  const [trendMetric, setTrendMetric] = useState('net') // 'net' | 'gmv' | 'orders'
  const [trendChartType, setTrendChartType] = useState('area') // 'area' | 'line'
  const [geoMode, setGeoMode] = useState('city') // 'city' | 'cluster'
  const [geoMetric, setGeoMetric] = useState('netRevenue') // 'netRevenue' | 'orders'
  const [skuSearch, setSkuSearch] = useState('')
  const [stockStatusFilter, setStockStatusFilter] = useState('All')

  // Settings / mapping drafts
  const [selectedSource, setSelectedSource] = useState(defaultConfig.sources[0].id)
  const [mappingDrafts, setMappingDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, JSON.stringify(source.mapping, null, 2)])))
  const [tabsDrafts, setTabsDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, source.tab])))
  const [headerRowsDrafts, setHeaderRowsDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, source.headerRow || 1])))
  const [spreadsheetUrlDraft, setSpreadsheetUrlDraft] = useState(() => readSettings().spreadsheetUrl)
  const [aliasesDraft, setAliasesDraft] = useState(() => JSON.stringify(readSettings().platformAliases, null, 2))
  const [skuDraft, setSkuDraft] = useState(() => JSON.stringify(readSettings().skuMaster || {}, null, 2))
  const [configError, setConfigError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    const results = await loadSalesSources(config.sources, config.spreadsheetUrl)
    setRawSources(results)
    const newest = results.map(row => row.syncedAt).filter(Boolean).sort().at(-1)
    if (newest) setLastSynced(newest)
    setLoading(false)
  }, [config.sources, config.spreadsheetUrl])

  useEffect(() => { refresh() }, [refresh])

  const sourceData = useMemo(() => {
    const data = { sales: [], inventory: [], health: [] }
    for (const source of config.sources) {
      const result = rawSources.find(row => row.id === source.id)
      if (!result) continue
      const options = { aliases: config.platformAliases, skuMaster: config.skuMaster }
      const mapping = source.mapping || {}
      if (source.kind === 'inventory') {
        const normalized = normalizeInventorySource(source, result.rows, mapping, options)
        data.inventory.push(...normalized.latestRows)
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: normalized.latestRows.length,
          rejected: normalized.rejected,
          latestDate: normalized.latestDate,
        })
      } else {
        const normalized = normalizeSalesSource(source, result.rows, mapping, options)
        data.sales.push(...normalized.rows)
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: normalized.rows.length,
          rejected: normalized.rejected,
        })
      }
    }
    return data
  }, [config, rawSources])

  const dateBounds = useMemo(() => {
    let min = ''
    let max = ''
    for (const row of sourceData.sales) {
      if (!min || row.date < min) min = row.date
      if (!max || row.date > max) max = row.date
    }
    return { min, max }
  }, [sourceData.sales])

  const effectiveRange = useMemo(() => {
    if (rangePreset === 'CUSTOM') return { from, to }
    if (!dateBounds.max || rangePreset === 'ALL') return { from: '', to: '' }
    if (rangePreset === '7D') return { from: shiftIso(dateBounds.max, -6), to: dateBounds.max }
    if (rangePreset === '30D') return { from: shiftIso(dateBounds.max, -29), to: dateBounds.max }
    if (rangePreset === '90D') return { from: shiftIso(dateBounds.max, -89), to: dateBounds.max }
    if (rangePreset === 'MTD') return { from: `${dateBounds.max.slice(0, 7)}-01`, to: dateBounds.max }
    return { from, to }
  }, [rangePreset, dateBounds.max, from, to])

  const platforms = useMemo(() => [...new Set(sourceData.sales.map(row => row.platform))].sort(), [sourceData.sales])
  const categories = useMemo(() => [...new Set(sourceData.sales.map(row => row.category).filter(Boolean))].sort(), [sourceData.sales])
  const cities = useMemo(() => [...new Set(sourceData.sales.map(row => row.city).filter(Boolean))].sort(), [sourceData.sales])

  const dashboard = useMemo(() => calculateQCommerceDashboard({
    sales: sourceData.sales,
    inventory: sourceData.inventory,
    from: effectiveRange.from,
    to: effectiveRange.to,
    platform: platformFilter,
    category: categoryFilter,
    city: cityFilter,
    skuSearch: '',
  }), [sourceData.sales, sourceData.inventory, effectiveRange, platformFilter, categoryFilter, cityFilter])

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase()
    return dashboard.skuActionGrid.filter(row => {
      if (stockStatusFilter !== 'All' && row.stockStatus !== stockStatusFilter) return false
      if (q && !`${row.productName} ${row.itemCode} ${row.platform}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [dashboard.skuActionGrid, skuSearch, stockStatusFilter])

  const stockStatusCounts = useMemo(() => {
    const counts = { All: dashboard.skuActionGrid.length }
    for (const row of dashboard.skuActionGrid) {
      counts[row.stockStatus] = (counts[row.stockStatus] || 0) + 1
    }
    return counts
  }, [dashboard.skuActionGrid])

  const geoChartData = useMemo(() => {
    const rows = geoMode === 'city' ? dashboard.geoByCity : dashboard.geoByCluster
    return rows.slice(0, 12).map(row => ({
      ...row,
      name: geoMode === 'city' ? row.city : row.cluster,
    }))
  }, [geoMode, dashboard.geoByCity, dashboard.geoByCluster])

  const activePlatformsInTrend = useMemo(() => {
    const all = ['Blinkit', 'Amazon Vendor', 'Swiggy Instamart']
    return platformFilter === 'All' ? all : all.filter(p => p === platformFilter)
  }, [platformFilter])

  const trendSeriesKey = (p) => {
    if (trendMetric === 'gmv') return `${p}Gmv`
    if (trendMetric === 'orders') return `${p}Orders`
    return p
  }

  const activeSource = config.sources.find(source => source.id === selectedSource)
  const activeSourceData = rawSources.find(source => source.id === selectedSource)
  const previewRows = activeSourceData?.rows?.slice(0, 5) || []
  const previewHeaders = previewRows.length ? Object.keys(previewRows[0]).slice(0, 10) : []

  const applySettings = () => {
    try {
      const sources = config.sources.map(source => ({
        ...source,
        tab: tabsDrafts[source.id] || source.tab,
        headerRow: Number(headerRowsDrafts[source.id]) || 1,
        mapping: JSON.parse(mappingDrafts[source.id] || '{}'),
      }))
      const platformAliases = JSON.parse(aliasesDraft || '{}')
      const skuMaster = JSON.parse(skuDraft || '{}')
      const next = { ...config, spreadsheetUrl: spreadsheetUrlDraft, sources, platformAliases, skuMaster }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      setConfig(next)
      setConfigError('')
    } catch (error) {
      setConfigError(`Settings JSON is invalid: ${error.message}`)
    }
  }

  const detectMapping = () => {
    const headers = Object.keys(activeSourceData?.rows?.[0] || {})
    const detected = { ...activeSource.mapping, ...autoDetectMapping(headers, activeSource.kind) }
    setMappingDrafts(current => ({ ...current, [activeSource.id]: JSON.stringify(detected, null, 2) }))
  }

  const skuColumns = [
    {
      key: 'productName',
      label: 'Product / SKU',
      accessor: r => r.productName,
      render: r => (
        <div style={{ maxWidth: 300 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.productName}>
            {r.productName}
          </div>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{r.itemCode || r.sku}</div>
        </div>
      ),
    },
    {
      key: 'platform',
      label: 'Platform',
      accessor: r => r.platform,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#94a3b8'
        return (
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: `${c}20`, color: c, border: `1px solid ${c}44`, whiteSpace: 'nowrap' }}>
            {r.platform}
          </span>
        )
      },
    },
    {
      key: 'unitsSold',
      label: 'Units Sold',
      align: 'right',
      accessor: r => r.unitsSold,
      render: r => <span style={{ fontWeight: 700, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>{number(r.unitsSold)}</span>,
    },
    {
      key: 'netRevenue',
      label: 'Net Revenue',
      align: 'right',
      accessor: r => r.netRevenue,
      render: r => <span style={{ color: '#38bdf8', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{currency(r.netRevenue)}</span>,
    },
    {
      key: 'grossSales',
      label: 'GMV',
      align: 'right',
      accessor: r => r.grossSales,
      render: r => <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>{currency(r.grossSales)}</span>,
    },
    {
      key: 'currentStock',
      label: 'Current Stock',
      align: 'right',
      accessor: r => r.currentStock ?? -1,
      render: r => r.currentStock == null
        ? <span style={{ color: '#64748b' }}>—</span>
        : <span style={{ fontWeight: 700, color: r.currentStock === 0 ? '#f87171' : '#f1f5f9', fontVariantNumeric: 'tabular-nums' }}>{number(r.currentStock)}</span>,
    },
    {
      key: 'doi',
      label: 'Days of Inventory (DOI)',
      align: 'right',
      accessor: r => r.doi ?? 99999,
      render: r => {
        if (r.doi == null) return <span style={{ color: '#64748b' }}>—</span>
        const color = r.doi === 0 ? '#f87171' : r.doi < 7 ? '#fb923c' : r.doi < 15 ? '#facc15' : r.doi > 45 ? '#c084fc' : '#4ade80'
        return <span style={{ fontWeight: 700, color, fontVariantNumeric: 'tabular-nums' }}>{r.doi.toFixed(1)}d</span>
      },
    },
    {
      key: 'openPoQty',
      label: 'Open PO',
      align: 'right',
      accessor: r => r.openPoQty ?? 0,
      render: r => r.openPoQty == null ? <span style={{ color: '#64748b' }}>—</span> : number(r.openPoQty),
    },
    {
      key: 'stockStatus',
      label: 'Inventory Action',
      accessor: r => r.stockStatus,
      render: r => {
        const badge = STATUS_BADGE[r.stockStatus] || STATUS_BADGE['No Stock Feed']
        return (
          <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: badge.bg, color: badge.color, border: `1px solid ${badge.border}`, whiteSpace: 'nowrap' }}>
            {r.stockStatus}
          </span>
        )
      },
    },
  ]

  const { kpis } = dashboard
  const stockoutColor = kpis.stockoutRate == null ? '#94a3b8' : kpis.stockoutRate >= 25 ? '#ef4444' : kpis.stockoutRate >= 12 ? '#eab308' : '#22c55e'

  return (
    <div>
      {/* Filter & Sync Control Bar */}
      <div style={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 12, padding: '12px 16px', marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {['7D', '30D', '90D', 'MTD', 'ALL'].map(preset => (
              <button
                key={preset}
                type="button"
                onClick={() => setRangePreset(preset)}
                style={{
                  padding: '6px 10px',
                  borderRadius: 7,
                  border: `1px solid ${rangePreset === preset ? '#3b82f6' : '#334155'}`,
                  background: rangePreset === preset ? 'rgba(59,130,246,0.18)' : '#0f172a',
                  color: rangePreset === preset ? '#60a5fa' : '#94a3b8',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {preset === 'ALL' ? 'All' : preset}
              </button>
            ))}
          </div>
          <input
            type="date"
            aria-label="From date"
            value={effectiveRange.from}
            min={dateBounds.min}
            max={dateBounds.max}
            onChange={e => { setRangePreset('CUSTOM'); setFrom(e.target.value); if (!to) setTo(dateBounds.max) }}
            style={controlStyle}
          />
          <span style={{ color: '#64748b', fontSize: 12 }}>to</span>
          <input
            type="date"
            aria-label="To date"
            value={effectiveRange.to}
            min={dateBounds.min}
            max={dateBounds.max}
            onChange={e => { setRangePreset('CUSTOM'); setTo(e.target.value); if (!from) setFrom(dateBounds.min) }}
            style={controlStyle}
          />
          <select aria-label="Platform filter" value={platformFilter} onChange={e => setPlatformFilter(e.target.value)} style={controlStyle}>
            <option value="All">All Platforms</option>
            {platforms.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select aria-label="Category filter" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} style={controlStyle}>
            <option value="All">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="City filter" value={cityFilter} onChange={e => setCityFilter(e.target.value)} style={controlStyle}>
            <option value="All">All Cities</option>
            {cities.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {(platformFilter !== 'All' || categoryFilter !== 'All' || cityFilter !== 'All' || rangePreset !== '30D') && (
            <button
              type="button"
              onClick={() => { setRangePreset('30D'); setFrom(''); setTo(''); setPlatformFilter('All'); setCategoryFilter('All'); setCityFilter('All') }}
              style={{ ...controlStyle, background: '#334155', cursor: 'pointer', fontWeight: 600 }}
            >
              Reset
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ color: '#64748b', fontSize: 11 }}>
            {loading ? 'Syncing 6 sheets…' : lastSynced ? `Synced ${new Date(lastSynced).toLocaleTimeString()}` : 'Not synced'}
          </span>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            style={{ background: '#2563eb', border: 0, borderRadius: 8, padding: '7px 14px', color: '#fff', fontSize: 12, fontWeight: 700, cursor: loading ? 'wait' : 'pointer' }}
          >
            {loading ? 'Syncing…' : '↻ Sync Live'}
          </button>
        </div>
      </div>

      {sourceData.health.some(s => s.mode === 'missing') && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)', borderRadius: 10, padding: '10px 14px', marginBottom: 14, color: '#fca5a5', fontSize: 12 }}>
          {sourceData.health.filter(s => s.mode === 'missing').map(s => (
            <div key={s.id}>{s.source.tab}: {s.error}</div>
          ))}
        </div>
      )}

      {/* ZONE 1: TOP ROW — EXECUTIVE KPI CARDS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 20 }}>
        <StatCard
          label="Gross Sales (GMV)"
          icon="🛒"
          color="#3b82f6"
          value={currency(kpis.grossSales)}
          change={`${dashboard.activeDays}d window · ${dashboard.effectiveFrom || '—'} → ${dashboard.effectiveTo || '—'}`}
          delta={kpis.deltas.grossSales}
          deltaTitle="vs preceding period"
        />
        <StatCard
          label="Net Revenue (Post-Discounts)"
          icon="💰"
          color="#22c55e"
          value={currency(kpis.netRevenue)}
          change={kpis.discountRate != null ? `${kpis.discountRate.toFixed(1)}% promo/fee deduction vs GMV` : 'Post-discount net realization'}
          changeColor="#94a3b8"
          delta={kpis.deltas.netRevenue}
          deltaTitle="vs preceding period"
        />
        <StatCard
          label="Total Orders"
          icon="📦"
          color="#a855f7"
          value={number(kpis.totalOrders)}
          change={`${number(kpis.orderLines)} store/city line records`}
          delta={kpis.deltas.totalOrders}
          deltaTitle="vs preceding period"
        />
        <StatCard
          label="Average Order Value (AOV)"
          icon="🏷️"
          color="#06b6d4"
          value={currency(kpis.aov)}
          change={kpis.netAov != null ? `Net realization/unit: ${currency(kpis.netAov)}` : 'GMV ÷ Orders'}
          delta={kpis.deltas.aov}
          deltaTitle="vs preceding period"
        />
        <StatCard
          label="% Stockout Rate"
          icon="⚠️"
          color={stockoutColor}
          value={kpis.stockoutRate != null ? `${kpis.stockoutRate.toFixed(1)}%` : '—'}
          valueColor={stockoutColor}
          change={kpis.totalInvNodes > 0 ? `${kpis.stockedOutNodes} / ${kpis.totalInvNodes} active nodes at 0 stock` : 'Awaiting inventory feed'}
          changeColor={stockoutColor}
          tooltip={kpis.oosByPlatform.length > 0 ? (
            <div style={{ minWidth: 230 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>Latest Snapshot OOS Breakdown</div>
              {kpis.oosByPlatform.map(p => (
                <TooltipRow
                  key={p.platform}
                  label={p.platform}
                  value={`${p.stockoutRate.toFixed(1)}% (${p.oosNodes}/${p.nodes} · ${number(p.stockUnits)} units)`}
                  valueColor={p.stockoutRate >= 25 ? '#f87171' : p.stockoutRate >= 10 ? '#facc15' : '#4ade80'}
                />
              ))}
              {kpis.amazonSourceableOosPct != null && (
                <TooltipRow label="Amazon Sourceable OOS" value={`${kpis.amazonSourceableOosPct.toFixed(1)}%`} valueColor="#60a5fa" />
              )}
            </div>
          ) : undefined}
        />
      </div>

      {/* ZONES 2 & 3: MIDDLE ROW — CHANNEL & TREND VIEW (LEFT) + GEOGRAPHIC PERFORMANCE (RIGHT) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(440px, 1fr))', gap: 18, marginBottom: 20 }}>
        {/* ZONE 2: MIDDLE LEFT — CHANNEL & TREND VIEW */}
        <section className="chart-card" style={{ padding: 20 }}>
          <div className="chart-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="chart-title">Channel &amp; Daily Sales Trend</div>
              <div className="chart-period">
                Blinkit vs. Amazon Vendor vs. Swiggy Instamart
                {dashboard.weekendLiftPct != null && (
                  <span style={{ marginLeft: 8, color: dashboard.weekendLiftPct >= 0 ? '#4ade80' : '#fb923c', fontWeight: 700 }}>
                    · Weekend {dashboard.weekendLiftPct >= 0 ? '+' : ''}{dashboard.weekendLiftPct.toFixed(1)}% vs weekday
                  </span>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <ToggleGroup
                value={trendMetric}
                onChange={setTrendMetric}
                options={[
                  { value: 'net', label: 'Net Rev' },
                  { value: 'gmv', label: 'GMV' },
                  { value: 'orders', label: 'Orders' },
                ]}
              />
              <ToggleGroup
                value={trendChartType}
                onChange={setTrendChartType}
                options={[
                  { value: 'area', label: 'Stacked Area' },
                  { value: 'line', label: 'Lines' },
                ]}
              />
            </div>
          </div>

          {dashboard.dailyTrend.length === 0 ? (
            <ChartEmpty icon="📈" message={loading ? 'Loading daily channel trends…' : 'No sales data for the selected filters'} />
          ) : (
            <ResponsiveContainer width="100%" height={310}>
              {trendChartType === 'area' ? (
                <AreaChart data={dashboard.dailyTrend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={v => trendMetric === 'orders' ? number(v) : `₹${(v / 1000).toFixed(0)}k`} />
                  <ReTooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const row = payload[0].payload
                      const total = activePlatformsInTrend.reduce((s, p) => s + (row[trendSeriesKey(p)] || 0), 0)
                      return (
                        <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                          <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>
                            {row.date} ({row.dayOfWeek}) {row.isWeekend && <span style={{ color: '#facc15', fontSize: 10 }}>WEEKEND</span>}
                          </div>
                          {activePlatformsInTrend.map(p => (
                            <div key={p} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: '#cbd5e1', marginBottom: 3 }}>
                              <span style={{ color: PLATFORM_COLORS[p] }}>{p}</span>
                              <span style={{ fontWeight: 700 }}>{trendMetric === 'orders' ? number(row[trendSeriesKey(p)]) : currency(row[trendSeriesKey(p)])}</span>
                            </div>
                          ))}
                          <div style={{ borderTop: '1px solid #334155', marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', color: '#f8fafc', fontWeight: 700 }}>
                            <span>Total</span>
                            <span>{trendMetric === 'orders' ? number(total) : currency(total)}</span>
                          </div>
                        </div>
                      )
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {activePlatformsInTrend.map(p => (
                    <Area
                      key={p}
                      type="monotone"
                      dataKey={trendSeriesKey(p)}
                      name={p}
                      stackId="1"
                      stroke={PLATFORM_COLORS[p]}
                      fill={PLATFORM_COLORS[p]}
                      fillOpacity={0.28}
                      strokeWidth={2}
                    />
                  ))}
                </AreaChart>
              ) : (
                <LineChart data={dashboard.dailyTrend} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                  <YAxis stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={v => trendMetric === 'orders' ? number(v) : `₹${(v / 1000).toFixed(0)}k`} />
                  <ReTooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const row = payload[0].payload
                      return (
                        <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                          <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>
                            {row.date} ({row.dayOfWeek}) {row.isWeekend && <span style={{ color: '#facc15', fontSize: 10 }}>WEEKEND</span>}
                          </div>
                          {activePlatformsInTrend.map(p => (
                            <div key={p} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: '#cbd5e1', marginBottom: 3 }}>
                              <span style={{ color: PLATFORM_COLORS[p] }}>{p}</span>
                              <span style={{ fontWeight: 700 }}>{trendMetric === 'orders' ? number(row[trendSeriesKey(p)]) : currency(row[trendSeriesKey(p)])}</span>
                            </div>
                          ))}
                        </div>
                      )
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {activePlatformsInTrend.map(p => (
                    <Line
                      key={p}
                      type="monotone"
                      dataKey={trendSeriesKey(p)}
                      name={p}
                      stroke={PLATFORM_COLORS[p]}
                      strokeWidth={2.2}
                      dot={false}
                    />
                  ))}
                </LineChart>
              )}
            </ResponsiveContainer>
          )}
        </section>

        {/* ZONE 3: MIDDLE RIGHT — GEOGRAPHIC PERFORMANCE */}
        <section className="chart-card" style={{ padding: 20 }}>
          <div className="chart-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="chart-title">Geographic Performance</div>
              <div className="chart-period">
                {geoMode === 'city'
                  ? `Top cities (${dashboard.geoByCity.length} total) · click a bar to filter`
                  : `Top dark-store & fulfillment clusters (${dashboard.geoByCluster.length} total)`}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <ToggleGroup
                value={geoMode}
                onChange={setGeoMode}
                options={[
                  { value: 'city', label: 'Cities' },
                  { value: 'cluster', label: 'Dark-Store Clusters' },
                ]}
              />
              <ToggleGroup
                value={geoMetric}
                onChange={setGeoMetric}
                options={[
                  { value: 'netRevenue', label: 'Revenue' },
                  { value: 'orders', label: 'Orders' },
                ]}
              />
            </div>
          </div>

          {geoChartData.length === 0 ? (
            <ChartEmpty icon="🗺️" message={loading ? 'Loading geographic breakdown…' : 'No geographic data for the selected filters'} />
          ) : (
            <ResponsiveContainer width="100%" height={310}>
              <BarChart data={geoChartData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" horizontal={false} />
                <XAxis
                  type="number"
                  stroke="#64748b"
                  tick={{ fontSize: 11 }}
                  tickFormatter={v => geoMetric === 'orders' ? number(v) : `₹${(v / 1000).toFixed(0)}k`}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={150}
                  stroke="#94a3b8"
                  tick={{ fontSize: 11 }}
                />
                <ReTooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null
                    const row = payload[0].payload
                    return (
                      <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                        <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>{row.name}</div>
                        <div style={{ color: '#94a3b8' }}>Net Revenue: <span style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(row.netRevenue)}</span></div>
                        <div style={{ color: '#94a3b8' }}>Gross Sales (GMV): <span style={{ color: '#cbd5e1', fontWeight: 600 }}>{currency(row.grossSales)}</span></div>
                        <div style={{ color: '#94a3b8' }}>Order Volume: <span style={{ color: '#a855f7', fontWeight: 700 }}>{number(row.orders)}</span></div>
                        {row.currentStock != null && (
                          <div style={{ color: '#94a3b8' }}>Latest Stock: <span style={{ color: '#4ade80', fontWeight: 600 }}>{number(row.currentStock)} units</span></div>
                        )}
                        {row.stockoutRate != null && (
                          <div style={{ color: '#94a3b8' }}>Node Stockout Rate: <span style={{ color: row.stockoutRate >= 25 ? '#f87171' : '#facc15', fontWeight: 600 }}>{row.stockoutRate.toFixed(1)}%</span></div>
                        )}
                      </div>
                    )
                  }}
                />
                <Bar
                  dataKey={geoMetric}
                  name={geoMetric === 'orders' ? 'Order Volume' : 'Net Revenue'}
                  fill={geoMetric === 'orders' ? '#a855f7' : '#3b82f6'}
                  radius={[0, 6, 6, 0]}
                  style={{ cursor: geoMode === 'city' ? 'pointer' : 'default' }}
                  onClick={bar => {
                    const clickedCity = bar?.city
                    if (geoMode === 'city' && clickedCity && clickedCity !== 'Unspecified') {
                      setCityFilter(prev => prev === clickedCity ? 'All' : clickedCity)
                    }
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>

      {/* ZONE 4: BOTTOM TABLE — SKU-LEVEL ACTION GRID */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <div>
            <div className="orders-title">SKU-Level Action Grid</div>
            <div className="chart-period">
              Top SKUs across Q-Commerce &amp; E-Commerce · DOI = Current Stock ÷ {dashboard.activeDays}-day avg daily units sold
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="search"
              aria-label="Search SKUs"
              value={skuSearch}
              onChange={e => setSkuSearch(e.target.value)}
              placeholder="Search SKU, product name, or code…"
              style={{ ...controlStyle, minWidth: 250, padding: '8px 12px' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {['All', 'Out of Stock', 'Critical (<7d)', 'Low (7-14d)', 'Healthy', 'Overstock (>45d)', 'No Stock Feed'].map(status => {
            const count = stockStatusCounts[status] || 0
            if (status !== 'All' && count === 0) return null
            const active = stockStatusFilter === status
            const badge = STATUS_BADGE[status]
            return (
              <button
                key={status}
                type="button"
                onClick={() => setStockStatusFilter(status)}
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: active ? (badge ? badge.bg : 'rgba(59,130,246,0.2)') : '#0f172a',
                  color: active ? (badge ? badge.color : '#60a5fa') : '#94a3b8',
                  border: `1px solid ${active ? (badge ? badge.border : '#3b82f6') : '#334155'}`,
                }}
              >
                {status} ({count})
              </button>
            )
          })}
        </div>

        <DataTable
          columns={skuColumns}
          rows={filteredSkus}
          pageSize={15}
          filename="qcommerce_sku_action_grid.csv"
          emptyMessage={loading ? 'Loading SKU sales & inventory…' : 'No SKUs match the active filters.'}
        />
      </section>

      {/* Collapsible Data Health & Sheet Mapping Configuration */}
      <details className="recent-orders" style={{ padding: 16 }}>
        <summary style={{ color: '#cbd5e1', fontWeight: 700, cursor: 'pointer', fontSize: 13 }}>
          Data sources, sync health &amp; column mappings ({sourceData.health.filter(h => h.mode === 'live').length}/{config.sources.length} live)
        </summary>
        <div style={{ overflowX: 'auto', margin: '12px 0 16px' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr style={{ color: '#94a3b8', textAlign: 'left' }}>
                {['Sheet Tab', 'Kind', 'Platform', 'Status', 'Rows Read', 'Active Rows', 'Latest Snapshot'].map(label => (
                  <th key={label} style={{ padding: 8 }}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sourceData.health.map(row => (
                <tr key={row.id} style={{ borderTop: '1px solid #334155', color: '#cbd5e1' }}>
                  <td style={{ padding: 8 }}>{row.source.tab}</td>
                  <td style={{ padding: 8, textTransform: 'capitalize' }}>{row.source.kind}</td>
                  <td style={{ padding: 8 }}>{row.source.platform}</td>
                  <td style={{ padding: 8, color: row.mode === 'live' ? '#4ade80' : row.mode === 'cached' ? '#fbbf24' : '#f87171', fontWeight: 600 }}>{row.mode}</td>
                  <td style={{ padding: 8 }}>{number(row.rawCount)}</td>
                  <td style={{ padding: 8 }}>{number(row.accepted)}</td>
                  <td style={{ padding: 8 }}>{row.latestDate || (row.syncedAt ? new Date(row.syncedAt).toLocaleString() : '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ color: '#94a3b8', fontSize: 12, marginBottom: 10 }}>Workbook URL, source tabs, per-sheet column mapping, platform aliases, and SKU crosswalk save in this browser only.</div>
        <label style={{ display: 'block', color: '#94a3b8', fontSize: 11 }}>
          Spreadsheet URL
          <input value={spreadsheetUrlDraft} onChange={event => setSpreadsheetUrlDraft(event.target.value)} style={{ display: 'block', width: '100%', background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: 8, marginTop: 4 }} />
        </label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '12px 0' }}>
          {config.sources.map(source => (
            <button key={source.id} type="button" onClick={() => setSelectedSource(source.id)} style={{ background: selectedSource === source.id ? '#2563eb' : '#334155', color: 'white', border: 0, borderRadius: 6, padding: '7px 9px', cursor: 'pointer', fontSize: 12 }}>
              {source.tab}
            </button>
          ))}
        </div>
        <div style={{ color: '#cbd5e1', fontSize: 12, marginBottom: 6 }}>Preview: {activeSource?.tab} · first five rows</div>
        <div style={{ overflowX: 'auto', marginBottom: 10 }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 10, whiteSpace: 'nowrap' }}>
            <thead>
              <tr>{previewHeaders.map(header => <th key={header} style={{ textAlign: 'left', padding: 5, color: '#94a3b8', borderBottom: '1px solid #334155' }}>{header}</th>)}</tr>
            </thead>
            <tbody>
              {previewRows.map((row, index) => (
                <tr key={index}>{previewHeaders.map(header => <td key={header} style={{ padding: 5, color: '#cbd5e1', borderBottom: '1px solid #1e293b' }}>{String(row[header] ?? '').slice(0, 60)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
          <span style={{ color: '#94a3b8', fontSize: 11 }}>Canonical field → sheet header JSON</span>
          <button type="button" onClick={detectMapping} style={{ background: '#334155', color: '#f8fafc', border: 0, borderRadius: 5, padding: '5px 8px', cursor: 'pointer', fontSize: 11 }}>Auto-detect headers</button>
        </div>
        <label style={{ color: '#94a3b8', fontSize: 11, display: 'inline-block', margin: '4px 0 8px' }}>
          Sheet tab
          <input value={tabsDrafts[selectedSource] || activeSource?.tab || ''} onChange={event => setTabsDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} style={{ display: 'block', background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 5, padding: 6, marginTop: 3 }} />
        </label>
        <label style={{ color: '#94a3b8', fontSize: 11, display: 'inline-block', margin: '4px 0 8px 8px' }}>
          Header row
          <input type="number" min="1" value={headerRowsDrafts[selectedSource] || activeSource?.headerRow || 1} onChange={event => setHeaderRowsDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} style={{ display: 'block', width: 90, background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 5, padding: 6, marginTop: 3 }} />
        </label>
        <textarea value={mappingDrafts[selectedSource] || '{}'} onChange={event => setMappingDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} rows={7} style={{ width: '100%', boxSizing: 'border-box', background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px,1fr))', gap: 10, marginTop: 10 }}>
          <label style={{ color: '#94a3b8', fontSize: 11 }}>
            Platform aliases JSON
            <textarea value={aliasesDraft} onChange={event => setAliasesDraft(event.target.value)} rows={6} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} />
          </label>
          <label style={{ color: '#94a3b8', fontSize: 11 }}>
            SKU crosswalk JSON
            <textarea value={skuDraft} onChange={event => setSkuDraft(event.target.value)} rows={6} placeholder={'{ "Amazon Vendor:B0...": "INTERNAL-SKU", "748784": "INTERNAL-SKU" }'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} />
          </label>
        </div>
        {configError && <div style={{ color: '#f87171', fontSize: 12, marginTop: 8 }}>{configError}</div>}
        <button type="button" onClick={applySettings} style={{ background: '#059669', color: 'white', border: 0, borderRadius: 6, padding: '8px 12px', marginTop: 10, cursor: 'pointer', fontWeight: 700 }}>Save mappings</button>
      </details>
    </div>
  )
}
