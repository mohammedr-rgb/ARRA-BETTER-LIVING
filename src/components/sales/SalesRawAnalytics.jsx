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
  normalizeCompetitorSource,
  normalizeInventorySource,
  normalizeMasterPoRows,
  normalizeParitySource,
  normalizeSalesSource,
} from '../../lib/v2/salesAnalytics'
import { loadSalesSources } from '../../lib/v2/salesDataService'

const SETTINGS_KEY = 'arra_sales_raw_settings_v4'
const LEGACY_SETTINGS_KEY = 'arra_sales_raw_settings_v3'

const CITY_LINE_COLORS = ['#38bdf8', '#22c55e', '#f59e0b', '#f87171', '#a855f7', '#ec4899']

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

const FOCUS_BADGE = {
  Performing: { bg: 'rgba(34, 197, 94, 0.14)', color: '#4ade80', border: 'rgba(34, 197, 94, 0.32)' },
  'Loss Making': { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171', border: 'rgba(239, 68, 68, 0.35)' },
  'Focus: Sales Drop': { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171', border: 'rgba(239, 68, 68, 0.35)' },
  'Focus: Stockouts': { bg: 'rgba(249, 115, 22, 0.16)', color: '#fb923c', border: 'rgba(249, 115, 22, 0.35)' },
  'Focus: Margin Loss': { bg: 'rgba(234, 179, 8, 0.16)', color: '#facc15', border: 'rgba(234, 179, 8, 0.35)' },
  Watch: { bg: 'rgba(100, 116, 139, 0.16)', color: '#94a3b8', border: 'rgba(100, 116, 139, 0.3)' },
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
  const [trendMetric, setTrendMetric] = useState('net') // 'net' | 'gmv' | 'orders' | 'tonnage'
  const [trendChartType, setTrendChartType] = useState('area') // 'area' | 'line'
  const [geoMode, setGeoMode] = useState('city') // 'city' | 'cluster' | 'focus'
  const [geoMetric, setGeoMetric] = useState('netRevenue') // 'netRevenue' | 'orders' | 'tonnageKg'
  const [cityTrendMode, setCityTrendMode] = useState('focus') // 'focus' | 'top'
  const [cityGrowthFilter, setCityGrowthFilter] = useState('All')
  const [citySearch, setCitySearch] = useState('')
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
    const data = { sales: [], inventory: [], masterPoRows: [], competitors: [], parity: [], health: [] }
    let masterPoCatalog = null
    for (const source of config.sources) {
      const result = rawSources.find(row => row.id === source.id)
      if (!result) continue
      const options = { aliases: config.platformAliases, skuMaster: config.skuMaster }
      const mapping = source.mapping || {}
      if (source.kind === 'master_po') {
        masterPoCatalog = normalizeMasterPoRows(result.rows, mapping, options)
        data.masterPoRows = masterPoCatalog.rows
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: masterPoCatalog.rows.length,
          latestDate: `${masterPoCatalog.specsBySig.size} products mapped`,
        })
      } else if (source.kind === 'competitor') {
        const normalized = normalizeCompetitorSource(source, result.rows, mapping)
        data.competitors.push(...normalized.rows)
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: normalized.rows.length,
          latestDate: normalized.latestDate,
        })
      } else if (source.kind === 'parity') {
        const normalized = normalizeParitySource(source, result.rows, mapping)
        data.parity.push(...normalized.rows)
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: normalized.rows.length,
          latestDate: normalized.latestDate,
        })
      } else if (source.kind === 'inventory') {
        const normalized = normalizeInventorySource(source, result.rows, mapping, options)
        data.inventory.push(...normalized.latestRows)
        data.health.push({
          source,
          ...result,
          rawCount: result.rows.length,
          accepted: normalized.latestRows.length,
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
        })
      }
    }
    return { ...data, masterPoCatalog }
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
    masterPoCatalog: sourceData.masterPoCatalog,
    competitors: sourceData.competitors,
    parity: sourceData.parity,
    from: effectiveRange.from,
    to: effectiveRange.to,
    platform: platformFilter,
    category: categoryFilter,
    city: cityFilter,
    skuSearch: '',
  }), [sourceData, effectiveRange, platformFilter, categoryFilter, cityFilter])

  const cityTrendCities = useMemo(() => {
    if (cityTrendMode === 'focus') {
      const focus = dashboard.cityGrowthTable
        .filter(c => c.isLossCity || c.displayStatus.startsWith('Focus'))
        .slice(0, 6)
        .map(c => c.city)
      if (focus.length > 0) return focus
    }
    return dashboard.cityGrowthTable.slice(0, 6).map(c => c.city)
  }, [dashboard.cityGrowthTable, cityTrendMode])

  const filteredCityGrowth = useMemo(() => {
    const q = citySearch.trim().toLowerCase()
    return dashboard.cityGrowthTable.filter(row => {
      if (cityGrowthFilter !== 'All' && row.displayStatus !== cityGrowthFilter) return false
      if (q && !`${row.city} ${row.cityRootCause} ${row.compLowestBrand || ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [dashboard.cityGrowthTable, cityGrowthFilter, citySearch])

  const cityGrowthCounts = useMemo(() => {
    const counts = { All: dashboard.cityGrowthTable.length }
    for (const row of dashboard.cityGrowthTable) {
      counts[row.displayStatus] = (counts[row.displayStatus] || 0) + 1
    }
    return counts
  }, [dashboard.cityGrowthTable])

  const filteredSkus = useMemo(() => {
    const q = skuSearch.trim().toLowerCase()
    return dashboard.skuActionGrid.filter(row => {
      if (stockStatusFilter === 'Loss vs Invoice') {
        if (!row.isLoss) return false
      } else if (stockStatusFilter !== 'All' && row.stockStatus !== stockStatusFilter) {
        return false
      }
      if (q && !`${row.productName} ${row.canonicalName} ${row.itemCode} ${row.platform}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [dashboard.skuActionGrid, skuSearch, stockStatusFilter])

  const stockStatusCounts = useMemo(() => {
    const counts = { All: dashboard.skuActionGrid.length, 'Loss vs Invoice': 0 }
    for (const row of dashboard.skuActionGrid) {
      counts[row.stockStatus] = (counts[row.stockStatus] || 0) + 1
      if (row.isLoss) counts['Loss vs Invoice']++
    }
    return counts
  }, [dashboard.skuActionGrid])

  const geoChartData = useMemo(() => {
    const rows = geoMode === 'cluster' ? dashboard.geoByCluster : dashboard.geoByCity
    return rows.slice(0, 12).map(row => ({
      ...row,
      name: geoMode === 'cluster' ? row.cluster : row.city,
    }))
  }, [geoMode, dashboard.geoByCity, dashboard.geoByCluster])

  const activePlatformsInTrend = useMemo(() => {
    const all = ['Blinkit', 'Amazon Vendor', 'Swiggy Instamart']
    return platformFilter === 'All' ? all : all.filter(p => p === platformFilter)
  }, [platformFilter])

  const trendSeriesKey = (p) => {
    if (trendMetric === 'gmv') return `${p}Gmv`
    if (trendMetric === 'orders') return `${p}Orders`
    if (trendMetric === 'tonnage') return `${p}Tonnage`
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

  const platformComparisonColumns = [
    {
      key: 'platform',
      label: 'Platform',
      accessor: r => r.platform,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#94a3b8'
        return <span style={{ fontWeight: 700, color: c }}>{r.platform}</span>
      },
    },
    { key: 'grossSales', label: 'GMV', align: 'right', accessor: r => r.grossSales, render: r => currency(r.grossSales) },
    { key: 'netRevenue', label: 'Net Revenue', align: 'right', accessor: r => r.netRevenue, render: r => <span style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(r.netRevenue)}</span> },
    { key: 'invoiceCostTotal', label: 'PO Invoice Cost', align: 'right', accessor: r => r.invoiceCostTotal, render: r => r.hasInvoiceCost ? currency(r.invoiceCostTotal) : '—' },
    {
      key: 'netVsInvoice',
      label: 'Net P&L vs Inv',
      align: 'right',
      accessor: r => r.netVsInvoice ?? -99999999,
      render: r => {
        if (r.netVsInvoice == null) return '—'
        const pos = r.netVsInvoice >= 0
        return (
          <span style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>
            {pos ? '+' : ''}{currency(r.netVsInvoice)} {r.netVsInvoicePct != null ? `(${r.netVsInvoicePct >= 0 ? '+' : ''}${r.netVsInvoicePct.toFixed(1)}%)` : ''}
          </span>
        )
      },
    },
    { key: 'unitsSold', label: 'Units', align: 'right', accessor: r => r.unitsSold, render: r => number(r.unitsSold) },
    { key: 'tonnageKg', label: 'Tonnage', align: 'right', accessor: r => r.tonnageKg, render: r => `${number(r.tonnageKg, 1)} KG` },
    { key: 'boxes', label: 'Boxes', align: 'right', accessor: r => r.boxes, render: r => number(r.boxes, 1) },
    {
      key: 'growthPct',
      label: 'Momentum',
      align: 'right',
      accessor: r => r.growthPct ?? -999,
      render: r => r.growthPct == null
        ? '—'
        : <span style={{ fontWeight: 700, color: r.growthPct >= 0 ? '#4ade80' : '#f87171' }}>{r.growthPct >= 0 ? '▲' : '▼'} {Math.abs(r.growthPct).toFixed(1)}%</span>,
    },
    {
      key: 'stockoutRate',
      label: 'OOS %',
      align: 'right',
      accessor: r => r.stockoutRate ?? -1,
      render: r => r.stockoutRate == null ? '—' : <span style={{ color: r.stockoutRate >= 25 ? '#f87171' : r.stockoutRate >= 12 ? '#facc15' : '#4ade80', fontWeight: 700 }}>{r.stockoutRate.toFixed(1)}%</span>,
    },
  ]

  const cityFocusColumns = [
    { key: 'city', label: 'City', accessor: r => r.city, render: r => <strong style={{ color: '#f1f5f9' }}>{r.city}</strong> },
    { key: 'netRevenue', label: 'Net Revenue', align: 'right', accessor: r => r.netRevenue, render: r => <span style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(r.netRevenue)}</span> },
    {
      key: 'cityGrowthPct',
      label: 'Trend',
      align: 'right',
      accessor: r => r.cityGrowthPct ?? -999,
      render: r => r.cityGrowthPct == null
        ? '—'
        : <span style={{ fontWeight: 700, color: r.cityGrowthPct >= 0 ? '#4ade80' : '#f87171' }}>{r.cityGrowthPct >= 0 ? '▲' : '▼'} {Math.abs(r.cityGrowthPct).toFixed(1)}%</span>,
    },
    { key: 'tonnageKg', label: 'Tonnage', align: 'right', accessor: r => r.tonnageKg, render: r => `${number(r.tonnageKg, 1)} KG` },
    { key: 'boxes', label: 'Boxes', align: 'right', accessor: r => r.boxes, render: r => number(r.boxes, 1) },
    {
      key: 'netVsInvoice',
      label: 'Net P&L',
      align: 'right',
      accessor: r => r.netVsInvoice ?? -99999999,
      render: r => r.netVsInvoice == null ? '—' : <span style={{ fontWeight: 700, color: r.netVsInvoice >= 0 ? '#4ade80' : '#f87171' }}>{currency(r.netVsInvoice)}</span>,
    },
    {
      key: 'stockoutRate',
      label: 'OOS %',
      align: 'right',
      accessor: r => r.stockoutRate ?? -1,
      render: r => r.stockoutRate == null ? '—' : `${r.stockoutRate.toFixed(1)}%`,
    },
    {
      key: 'focusStatus',
      label: 'Status / Action',
      accessor: r => r.focusStatus,
      render: r => {
        const b = FOCUS_BADGE[r.focusStatus] || FOCUS_BADGE.Watch
        return (
          <div>
            <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, background: b.bg, color: b.color, border: `1px solid ${b.border}` }}>
              {r.focusStatus}
            </span>
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>{r.focusReason}</div>
          </div>
        )
      },
    },
  ]

  const cityGrowthPlannerColumns = [
    {
      key: 'city',
      label: 'City & Status',
      accessor: r => r.city,
      render: r => {
        const b = FOCUS_BADGE[r.displayStatus] || FOCUS_BADGE.Watch
        return (
          <div style={{ minWidth: 120 }}>
            <div style={{ fontWeight: 700, color: '#f8fafc' }}>{r.city}</div>
            <span style={{ display: 'inline-block', marginTop: 3, padding: '2px 7px', borderRadius: 6, fontSize: 10, fontWeight: 700, background: b.bg, color: b.color, border: `1px solid ${b.border}` }}>
              {r.displayStatus}
            </span>
          </div>
        )
      },
    },
    {
      key: 'netRevenue',
      label: 'Net Sales & Growth',
      align: 'right',
      accessor: r => r.netRevenue,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(r.netRevenue)}</div>
          <div style={{ fontSize: 10, fontWeight: 700, color: r.cityGrowthPct == null ? '#64748b' : r.cityGrowthPct >= 0 ? '#4ade80' : '#f87171' }}>
            {r.cityGrowthPct == null ? 'No prior comp' : `${r.cityGrowthPct >= 0 ? '▲' : '▼'} ${Math.abs(r.cityGrowthPct).toFixed(1)}%`}
          </div>
        </div>
      ),
    },
    {
      key: 'offerPctOfGmv',
      label: 'Offers & Discounts',
      align: 'right',
      accessor: r => r.offerPctOfGmv,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: r.offerPctOfGmv >= 15 ? '#fb923c' : '#f1f5f9', fontWeight: 700 }}>
            {currency(r.offerTotal)} ({r.offerPctOfGmv.toFixed(1)}%)
          </div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            Total ded: {r.totalDeductionPct.toFixed(1)}%
            {r.instaShelfDiscountPct != null ? ` · Shelf ${r.instaShelfDiscountPct.toFixed(0)}%` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'netVsInvoice',
      label: 'PO Cost & Net P&L',
      align: 'right',
      accessor: r => r.netVsInvoice ?? -99999999,
      render: r => {
        if (r.netVsInvoice == null) return <span style={{ color: '#64748b' }}>—</span>
        const pos = r.netVsInvoice >= 0
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>
              {pos ? '+' : ''}{currency(r.netVsInvoice)} {r.netVsInvoicePct != null ? `(${r.netVsInvoicePct >= 0 ? '+' : ''}${r.netVsInvoicePct.toFixed(1)}%)` : ''}
            </div>
            <div style={{ fontSize: 10, color: '#64748b' }}>Inv Cost: {currency(r.invoiceCostTotal)}</div>
          </div>
        )
      },
    },
    {
      key: 'compLowestPrice',
      label: 'Competitor Price & Gap',
      align: 'right',
      accessor: r => r.compPriceGapPct ?? -999,
      render: r => {
        if (!r.compLowestPrice) return <span style={{ color: '#64748b', fontSize: 11 }}>No city parity feed</span>
        const overpriced = r.compPriceGapPct != null && r.compPriceGapPct > 0
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: overpriced ? '#f87171' : '#4ade80' }}>
              {r.compLowestBrand}: ₹{number(r.compLowestPrice)}
              {r.compPriceGapPct != null ? ` (${overpriced ? '+' : ''}${r.compPriceGapPct.toFixed(1)}%)` : ''}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              Gem: ₹{number(r.gemBenchPrice)}
              {r.compDiscountVsGemMrpPct != null ? ` · Rival disc ~${r.compDiscountVsGemMrpPct.toFixed(0)}%` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'suggestedMaxInvoiceCost',
      label: 'Suggested Cost & Offer Cap',
      align: 'right',
      accessor: r => r.suggestedMaxInvoiceCost ?? 99999,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#38bdf8', fontWeight: 700 }}>
            Max Cost: {r.suggestedMaxInvoiceCost != null ? `₹${number(r.suggestedMaxInvoiceCost, 1)}/u` : '—'}
          </div>
          <div style={{ fontSize: 10, color: r.costReductionNeeded > 0 ? '#fbbf24' : '#94a3b8' }}>
            {r.costReductionNeeded > 0 ? `Cut -₹${r.costReductionNeeded.toFixed(0)}/u · ` : ''}
            Offer Cap: {r.suggestedOfferCapPct != null ? `${r.suggestedOfferCapPct.toFixed(1)}%` : '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'cityRootCause',
      label: 'Root Cause & Growth Suggestion',
      accessor: r => r.cityRootCause,
      render: r => (
        <div style={{ maxWidth: 330, fontSize: 11, lineHeight: 1.4 }}>
          <div style={{ color: r.isLossCity || r.displayStatus.startsWith('Focus') ? '#fca5a5' : '#cbd5e1', fontWeight: 600 }}>
            {r.cityRootCause}
          </div>
          <div style={{ color: '#4ade80', marginTop: 3 }}>→ {r.citySuggestion}</div>
        </div>
      ),
    },
  ]

  const skuColumns = [
    {
      key: 'productName',
      label: 'Product / SKU',
      accessor: r => r.canonicalName || r.productName,
      render: r => (
        <div style={{ maxWidth: 260 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.canonicalName || r.productName}>
            {r.canonicalName || r.productName}
          </div>
          <div style={{ fontSize: 10, color: '#64748b', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.productName}>
            {r.itemCode || r.sku}{r.canonicalName && r.canonicalName !== r.productName ? ` · ${r.productName}` : ''}
          </div>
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
      key: 'derivedTonnageKg',
      label: 'Tonnage / Boxes',
      align: 'right',
      accessor: r => r.derivedTonnageKg,
      render: r => r.unitsSold > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#cbd5e1', fontWeight: 600 }}>{number(r.derivedTonnageKg, 1)} KG</div>
          <div style={{ color: '#64748b', fontSize: 10 }}>{number(r.derivedBoxes, 1)} boxes</div>
        </div>
      ) : '—',
    },
    {
      key: 'grossSales',
      label: 'GMV',
      align: 'right',
      accessor: r => r.grossSales,
      render: r => <span style={{ color: '#cbd5e1', fontVariantNumeric: 'tabular-nums' }}>{currency(r.grossSales)}</span>,
    },
    {
      key: 'netRevenue',
      label: 'Net Revenue',
      align: 'right',
      accessor: r => r.netRevenue,
      render: r => <span style={{ color: '#38bdf8', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{currency(r.netRevenue)}</span>,
    },
    {
      key: 'invoiceCostTotal',
      label: 'PO Invoice Cost',
      align: 'right',
      accessor: r => r.invoiceCostTotal ?? -1,
      render: r => r.invoiceCostTotal == null
        ? <span style={{ color: '#64748b' }}>—</span>
        : (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div>{currency(r.invoiceCostTotal)}</div>
            {r.invCostPerUnit != null && <div style={{ fontSize: 10, color: '#64748b' }}>{currency(r.invCostPerUnit)}/u</div>}
          </div>
        ),
    },
    {
      key: 'netVsInvoice',
      label: 'Net P&L vs Inv',
      align: 'right',
      accessor: r => r.netVsInvoice ?? -99999999,
      render: r => {
        if (r.netVsInvoice == null) return <span style={{ color: '#64748b' }}>—</span>
        const pos = r.netVsInvoice >= 0
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>{pos ? '+' : ''}{currency(r.netVsInvoice)}</div>
            {r.netVsInvoicePct != null && <div style={{ fontSize: 10, color: pos ? '#4ade80' : '#fca5a5' }}>{r.netVsInvoicePct >= 0 ? '+' : ''}{r.netVsInvoicePct.toFixed(1)}%</div>}
          </div>
        )
      },
    },
    {
      key: 'lossRootCause',
      label: 'Root Cause & Fix (to +5% Profit)',
      accessor: r => r.lossRootCause || '',
      render: r => {
        if (!r.isLoss) {
          return r.netVsInvoice != null
            ? <span style={{ color: '#4ade80', fontSize: 11, fontWeight: 600 }}>Profitable</span>
            : <span style={{ color: '#64748b', fontSize: 11 }}>—</span>
        }
        return (
          <div style={{ maxWidth: 270, fontSize: 11, lineHeight: 1.35 }}>
            <div style={{ color: '#fca5a5', fontWeight: 600 }}>{r.lossRootCause}</div>
            <div style={{ color: '#cbd5e1', marginTop: 3 }}>
              {r.suggestedPrice != null && (
                <span>
                  Target Price: <strong style={{ color: r.priceExceedsMrp ? '#facc15' : '#4ade80' }}>₹{number(r.suggestedPrice)}/u</strong>
                  {r.priceExceedsMrp && r.poMrp ? <span style={{ color: '#facc15' }}> (MRP ₹{number(r.poMrp)})</span> : null}
                </span>
              )}
              {r.suggestedPrice != null && r.targetInvoiceCost != null && ' · '}
              {r.targetInvoiceCost != null && (
                <span>Max Cost: <strong style={{ color: '#38bdf8' }}>₹{number(r.targetInvoiceCost, 1)}/u</strong></span>
              )}
            </div>
          </div>
        )
      },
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
  const netPnlColor = kpis.netVsInvoice == null ? '#94a3b8' : kpis.netVsInvoice >= 0 ? '#22c55e' : '#ef4444'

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
            {loading ? 'Syncing 7 sheets…' : lastSynced ? `Synced ${new Date(lastSynced).toLocaleTimeString()}` : 'Not synced'}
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 14 }}>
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

      {/* Master PO Invoice Cost, Derived Tonnage/Boxes & Loss Summary Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
        <StatCard
          label="Net vs Master PO Invoice Cost"
          icon="🧾"
          color={netPnlColor}
          value={kpis.netVsInvoice != null ? `${kpis.netVsInvoice >= 0 ? '+' : ''}${currency(kpis.netVsInvoice)}` : '—'}
          valueColor={netPnlColor}
          change={kpis.invoiceCostTotal != null
            ? `PO Invoice Cost: ${currency(kpis.invoiceCostTotal)} (${kpis.netVsInvoicePct >= 0 ? '+' : ''}${kpis.netVsInvoicePct?.toFixed(1)}%)`
            : 'Matching against Master PO_Data…'}
          changeColor="#94a3b8"
          tooltip={kpis.invoiceCostTotal != null ? (
            <div style={{ minWidth: 240 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>Master PO Economics</div>
              <TooltipRow label="GMV" value={currency(kpis.grossSales)} />
              <TooltipRow label="Net Revenue" value={currency(kpis.netRevenue)} valueColor="#38bdf8" />
              <TooltipRow label="PO Invoice Cost" value={currency(kpis.invoiceCostTotal)} />
              {kpis.purchaseCostTotal != null && <TooltipRow label="PO Purchase Cost" value={currency(kpis.purchaseCostTotal)} />}
              <TooltipRow label="GMV vs Invoice" value={currency(kpis.gmvVsInvoice)} valueColor={kpis.gmvVsInvoice >= 0 ? '#4ade80' : '#f87171'} />
              <TooltipRow label="Net vs Invoice" value={currency(kpis.netVsInvoice)} valueColor={netPnlColor} />
            </div>
          ) : undefined}
        />
        <StatCard
          label="Derived Sales Tonnage & Boxes"
          icon="⚖️"
          color="#14b8a6"
          value={`${number(kpis.totalTonnageKg, 0)} KG`}
          change={`${(kpis.totalTonnageKg / 1000).toFixed(2)} MT · ${number(kpis.totalBoxes, 0)} boxes (from PO specs)`}
        />
        <StatCard
          label="Loss SKUs & Sales Alerts"
          icon="🚨"
          color={kpis.lossSkuCount > 0 ? '#ef4444' : '#22c55e'}
          value={kpis.lossSkuCount > 0 ? `${kpis.lossSkuCount} Loss SKUs` : '0 Loss SKUs'}
          valueColor={kpis.lossSkuCount > 0 ? '#f87171' : '#4ade80'}
          change={kpis.lossSkuCount > 0
            ? `-${currency(kpis.totalLossAmount)} loss vs Invoice Cost · ${dashboard.alerts.length} alerts`
            : `${dashboard.alerts.length} active operational alerts`}
        />
      </div>

      {/* Automated Alerts Strip (Sales Drops, Invoice Cost Losses, Stockouts) */}
      {dashboard.alerts.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10, marginBottom: 18 }}>
          {dashboard.alerts.map(alert => {
            const isDanger = alert.severity === 'danger'
            return (
              <div
                key={alert.id}
                style={{
                  background: isDanger ? 'rgba(239, 68, 68, 0.10)' : 'rgba(234, 179, 8, 0.10)',
                  border: `1px solid ${isDanger ? 'rgba(239, 68, 68, 0.30)' : 'rgba(234, 179, 8, 0.30)'}`,
                  borderRadius: 10,
                  padding: '10px 14px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: isDanger ? '#f87171' : '#facc15' }}>
                  <span>{isDanger ? '🔴' : '🟡'}</span>
                  <span>{alert.type}</span>
                </div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', marginTop: 4 }}>{alert.title}</div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>{alert.detail}</div>
              </div>
            )
          })}
        </div>
      )}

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
                  { value: 'tonnage', label: 'Tonnage' },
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
                  <YAxis
                    stroke="#64748b"
                    tick={{ fontSize: 11 }}
                    tickFormatter={v => trendMetric === 'orders' ? number(v) : trendMetric === 'tonnage' ? `${number(v)}kg` : `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <ReTooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const row = payload[0].payload
                      const total = activePlatformsInTrend.reduce((s, p) => s + (row[trendSeriesKey(p)] || 0), 0)
                      const fmtVal = v => trendMetric === 'orders' ? number(v) : trendMetric === 'tonnage' ? `${number(v, 1)} KG` : currency(v)
                      return (
                        <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                          <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>
                            {row.date} ({row.dayOfWeek}) {row.isWeekend && <span style={{ color: '#facc15', fontSize: 10 }}>WEEKEND</span>}
                          </div>
                          {activePlatformsInTrend.map(p => (
                            <div key={p} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: '#cbd5e1', marginBottom: 3 }}>
                              <span style={{ color: PLATFORM_COLORS[p] }}>{p}</span>
                              <span style={{ fontWeight: 700 }}>{fmtVal(row[trendSeriesKey(p)])}</span>
                            </div>
                          ))}
                          <div style={{ borderTop: '1px solid #334155', marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', color: '#f8fafc', fontWeight: 700 }}>
                            <span>Total</span>
                            <span>{fmtVal(total)}</span>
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
                  <YAxis
                    stroke="#64748b"
                    tick={{ fontSize: 11 }}
                    tickFormatter={v => trendMetric === 'orders' ? number(v) : trendMetric === 'tonnage' ? `${number(v)}kg` : `₹${(v / 1000).toFixed(0)}k`}
                  />
                  <ReTooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const row = payload[0].payload
                      const fmtVal = v => trendMetric === 'orders' ? number(v) : trendMetric === 'tonnage' ? `${number(v, 1)} KG` : currency(v)
                      return (
                        <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                          <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>
                            {row.date} ({row.dayOfWeek}) {row.isWeekend && <span style={{ color: '#facc15', fontSize: 10 }}>WEEKEND</span>}
                          </div>
                          {activePlatformsInTrend.map(p => (
                            <div key={p} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: '#cbd5e1', marginBottom: 3 }}>
                              <span style={{ color: PLATFORM_COLORS[p] }}>{p}</span>
                              <span style={{ fontWeight: 700 }}>{fmtVal(row[trendSeriesKey(p)])}</span>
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

        {/* ZONE 3: MIDDLE RIGHT — GEOGRAPHIC PERFORMANCE & FOCUS CITIES */}
        <section className="chart-card" style={{ padding: 20 }}>
          <div className="chart-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="chart-title">Geographic Performance</div>
              <div className="chart-period">
                {geoMode === 'city'
                  ? `Top cities (${dashboard.geoByCity.length} total) · click bar to filter`
                  : geoMode === 'cluster'
                    ? `Top dark-store & fulfillment clusters (${dashboard.geoByCluster.length} total)`
                    : 'Performing cities vs focus cities needing attention'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <ToggleGroup
                value={geoMode}
                onChange={setGeoMode}
                options={[
                  { value: 'city', label: 'Cities' },
                  { value: 'cluster', label: 'Dark-Store Clusters' },
                  { value: 'focus', label: 'City Focus Matrix' },
                ]}
              />
              {geoMode !== 'focus' && (
                <ToggleGroup
                  value={geoMetric}
                  onChange={setGeoMetric}
                  options={[
                    { value: 'netRevenue', label: 'Revenue' },
                    { value: 'orders', label: 'Orders' },
                    { value: 'tonnageKg', label: 'Tonnage' },
                  ]}
                />
              )}
            </div>
          </div>

          {geoMode === 'focus' ? (
            <DataTable
              columns={cityFocusColumns}
              rows={dashboard.geoByCity}
              pageSize={6}
              filename="qcommerce_city_focus_matrix.csv"
              emptyMessage="No city performance rows available."
            />
          ) : geoChartData.length === 0 ? (
            <ChartEmpty icon="🗺️" message={loading ? 'Loading geographic breakdown…' : 'No geographic data for the selected filters'} />
          ) : (
            <ResponsiveContainer width="100%" height={310}>
              <BarChart data={geoChartData} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" horizontal={false} />
                <XAxis
                  type="number"
                  stroke="#64748b"
                  tick={{ fontSize: 11 }}
                  tickFormatter={v => geoMetric === 'orders' ? number(v) : geoMetric === 'tonnageKg' ? `${number(v)}kg` : `₹${(v / 1000).toFixed(0)}k`}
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
                        <div style={{ color: '#94a3b8' }}>Tonnage: <span style={{ color: '#14b8a6', fontWeight: 600 }}>{number(row.tonnageKg, 1)} KG</span></div>
                        {row.cityGrowthPct != null && (
                          <div style={{ color: '#94a3b8' }}>Momentum: <span style={{ color: row.cityGrowthPct >= 0 ? '#4ade80' : '#f87171', fontWeight: 700 }}>{row.cityGrowthPct >= 0 ? '+' : ''}{row.cityGrowthPct.toFixed(1)}%</span></div>
                        )}
                        {row.netVsInvoice != null && (
                          <div style={{ color: '#94a3b8' }}>Net P&amp;L vs Inv: <span style={{ color: row.netVsInvoice >= 0 ? '#4ade80' : '#f87171', fontWeight: 700 }}>{currency(row.netVsInvoice)}</span></div>
                        )}
                        {row.stockoutRate != null && (
                          <div style={{ color: '#94a3b8' }}>Node Stockout Rate: <span style={{ color: row.stockoutRate >= 25 ? '#f87171' : '#facc15', fontWeight: 600 }}>{row.stockoutRate.toFixed(1)}%</span></div>
                        )}
                        {row.focusStatus && (
                          <div style={{ color: '#cbd5e1', marginTop: 4, fontSize: 11 }}><strong>{row.focusStatus}</strong>: {row.focusReason}</div>
                        )}
                      </div>
                    )
                  }}
                />
                <Bar
                  dataKey={geoMetric}
                  name={geoMetric === 'orders' ? 'Order Volume' : geoMetric === 'tonnageKg' ? 'Tonnage (KG)' : 'Net Revenue'}
                  fill={geoMetric === 'orders' ? '#a855f7' : geoMetric === 'tonnageKg' ? '#14b8a6' : '#3b82f6'}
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

      {/* Platform-Wise Comparison vs Master PO Invoice Cost */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <div>
            <div className="orders-title">Platform-Wise Sales &amp; Margin Comparison</div>
            <div className="chart-period">
              GMV, Net Revenue, Master PO Invoice Cost (by invoice date), derived Tonnage &amp; Boxes, and {dashboard.momentumLabel} momentum
            </div>
          </div>
        </div>
        <DataTable
          columns={platformComparisonColumns}
          rows={dashboard.platformComparison}
          pageSize={10}
          filename="qcommerce_platform_comparison.csv"
          emptyMessage={loading ? 'Comparing platforms…' : 'No platform metrics for the selected filters.'}
        />
      </section>

      {/* City-Wise Sales Trend, Loss-Making Cities, Offer/Discount Burn & Competitor Cost Planner */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <div>
            <div className="orders-title">City-Wise Sales Growth, Offers/Discounts &amp; Competitor Cost Planner</div>
            <div className="chart-period">
              City sales trend ({dashboard.momentumLabel}), loss-making city root causes, offer burn vs. competitor shelf prices, and max PO cost suggestions
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <ToggleGroup
              value={cityTrendMode}
              onChange={setCityTrendMode}
              options={[
                { value: 'focus', label: 'Focus & Loss Cities Trend' },
                { value: 'top', label: 'Top 6 Cities Trend' },
              ]}
            />
            <input
              type="search"
              aria-label="Search cities"
              value={citySearch}
              onChange={e => setCitySearch(e.target.value)}
              placeholder="Search city, rival brand, or cause…"
              style={{ ...controlStyle, minWidth: 220, padding: '7px 10px' }}
            />
          </div>
        </div>

        {dashboard.dailyTrend.length > 0 && cityTrendCities.length > 0 && (
          <div style={{ marginBottom: 18, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '14px 14px 6px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1', marginBottom: 8 }}>
              Daily City Net Sales Trend — {cityTrendMode === 'focus' ? 'Focus & Loss-Making Cities' : 'Top Revenue Cities'}
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <LineChart data={dashboard.dailyTrend} margin={{ top: 6, right: 14, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                <YAxis stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v / 1000).toFixed(0)}k`} />
                <ReTooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null
                    const row = payload[0].payload
                    return (
                      <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '10px 14px', fontSize: 12 }}>
                        <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 6 }}>{row.date} ({row.dayOfWeek})</div>
                        {cityTrendCities.map((c, idx) => (
                          <div key={c} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 2 }}>
                            <span style={{ color: CITY_LINE_COLORS[idx % CITY_LINE_COLORS.length] }}>{c}</span>
                            <span style={{ color: '#f1f5f9', fontWeight: 700 }}>{currency(row[`city:${c}`] || 0)}</span>
                          </div>
                        ))}
                      </div>
                    )
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {cityTrendCities.map((c, idx) => (
                  <Line
                    key={c}
                    type="monotone"
                    dataKey={`city:${c}`}
                    name={c}
                    stroke={CITY_LINE_COLORS[idx % CITY_LINE_COLORS.length]}
                    strokeWidth={2}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
          {['All', 'Loss Making', 'Focus: Sales Drop', 'Focus: Stockouts', 'Performing', 'Watch'].map(status => {
            const count = cityGrowthCounts[status] || 0
            if (status !== 'All' && count === 0) return null
            const active = cityGrowthFilter === status
            const badge = FOCUS_BADGE[status]
            return (
              <button
                key={status}
                type="button"
                onClick={() => setCityGrowthFilter(status)}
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
          columns={cityGrowthPlannerColumns}
          rows={filteredCityGrowth}
          pageSize={12}
          filename="qcommerce_city_growth_competitor_plan.csv"
          emptyMessage={loading ? 'Analyzing city sales, offers & competitor prices…' : 'No cities match the active filters.'}
        />
      </section>

      {/* ZONE 4: BOTTOM TABLE — SKU-LEVEL ACTION GRID */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <div>
            <div className="orders-title">SKU-Level Action Grid &amp; Loss Fix Planner</div>
            <div className="chart-period">
              Matched across Master PO_Data, Sales &amp; Inventory · Target price &amp; max invoice cost aim for +5% profit over invoice cost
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
          {['All', 'Loss vs Invoice', 'Out of Stock', 'Critical (<7d)', 'Low (7-14d)', 'Healthy', 'Overstock (>45d)', 'No Stock Feed'].map(status => {
            const count = stockStatusCounts[status] || 0
            if (status !== 'All' && count === 0) return null
            const active = stockStatusFilter === status
            const badge = status === 'Loss vs Invoice'
              ? { bg: 'rgba(239, 68, 68, 0.16)', color: '#f87171', border: 'rgba(239, 68, 68, 0.35)' }
              : STATUS_BADGE[status]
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
          emptyMessage={loading ? 'Loading SKU sales, PO costs & inventory…' : 'No SKUs match the active filters.'}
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
                {['Sheet Tab', 'Kind', 'Platform', 'Status', 'Rows Read', 'Active Rows', 'Latest Snapshot / Notes'].map(label => (
                  <th key={label} style={{ padding: 8 }}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sourceData.health.map(row => (
                <tr key={row.id} style={{ borderTop: '1px solid #334155', color: '#cbd5e1' }}>
                  <td style={{ padding: 8 }}>{row.source.tab}</td>
                  <td style={{ padding: 8, textTransform: 'capitalize' }}>{row.source.kind.replace('_', ' ')}</td>
                  <td style={{ padding: 8 }}>{row.source.platform || 'All'}</td>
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
