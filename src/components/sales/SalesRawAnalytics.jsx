import { useEffect, useMemo, useState } from 'react'
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis,
} from 'recharts'
import { DataTable } from '../DataTable'
import { ChartEmpty, StatCard, TooltipRow } from '../ui'
import { calculateQCommerceDashboard } from '../../lib/v2/salesAnalytics'
import { useSalesFeed } from '../../lib/v2/salesFeedState'
import { resolveYesterdayIso } from '../../lib/rulebook'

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

const TWO_DAY_METRIC_SPEC = {
  net: {
    id: 'net',
    title: 'Net Revenue',
    shortLabel: 'Net',
    prevKey: 'prevNet',
    curKey: 'curNet',
    deltaKey: 'netDelta',
    pctKey: 'netChangePct',
    achKey: 'achievedPct',
    gapKey: 'recoveryGapNet',
    citiesKey: 'topDropCities',
    skusKey: 'topDropSkus',
  },
  gmv: {
    id: 'gmv',
    title: 'GMV',
    shortLabel: 'GMV',
    prevKey: 'prevGmv',
    curKey: 'curGmv',
    deltaKey: 'gmvDelta',
    pctKey: 'gmvChangePct',
    achKey: 'gmvAchievedPct',
    gapKey: 'recoveryGapGmv',
    citiesKey: 'topDropGmvCities',
    skusKey: 'topDropGmvSkus',
  },
  prod: {
    id: 'prod',
    title: 'Production Cost',
    shortLabel: 'Prod Cost',
    prevKey: 'prevProdCost',
    curKey: 'curProdCost',
    deltaKey: 'prodCostDelta',
    pctKey: 'prodCostChangePct',
    achKey: 'prodCostAchievedPct',
    gapKey: 'recoveryGapProdCost',
    citiesKey: 'topDropProdCostCities',
    skusKey: 'topDropProdCostSkus',
  },
  gem: {
    id: 'gem',
    title: 'GEM Cost',
    shortLabel: 'GEM Cost',
    prevKey: 'prevGemCost',
    curKey: 'curGemCost',
    deltaKey: 'gemCostDelta',
    pctKey: 'gemCostChangePct',
    achKey: 'gemCostAchievedPct',
    gapKey: 'recoveryGapGemCost',
    citiesKey: 'topDropGemCostCities',
    skusKey: 'topDropGemCostSkus',
  },
}

function formatCompactChange(label, pct, delta) {
  if (pct == null || !Number.isFinite(pct)) return null
  const color = delta < 0 ? '#fca5a5' : '#86efac'
  return { label, text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, color }
}

function ToggleGroup({ options, value, onChange }) {
  return (
    <div style={{ display: 'inline-flex', flexWrap: 'wrap', background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: 2, gap: 2 }}>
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

function toQCommercePlatform(p) {
  const raw = String(p || 'All').trim()
  if (!raw || raw === 'All') return 'All'
  const lower = raw.toLowerCase()
  if (lower.includes('swiggy') || lower.includes('instamart')) return 'Swiggy Instamart'
  if (lower.includes('amazon')) return 'Amazon Vendor'
  if (lower.includes('blinkit')) return 'Blinkit'
  return raw
}

export default function SalesRawAnalytics({ globalPlatform = 'All', masterPoRows = [], onOpenPO, drillContext = null }) {
  const { config, sourceData, loading, lastSynced, refresh } = useSalesFeed()

  // Global dashboard filters
  const [rangePreset, setRangePreset] = useState('YESTERDAY')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const initialQcPlatform = toQCommercePlatform(globalPlatform)
  const [platformFilter, setPlatformFilter] = useState(initialQcPlatform)
  const [adsBrandFilter, setAdsBrandFilter] = useState(
    initialQcPlatform === 'Swiggy Instamart' ? "GEM'S GOLD" : 'All',
  )
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [cityFilter, setCityFilter] = useState('All')

  const adsBrands = useMemo(
    () => [...new Set((sourceData.ads || []).map(a => a.brand).filter(Boolean))].sort(),
    [sourceData.ads],
  )

  const handleSelectPlatform = (nextPlatform) => {
    setPlatformFilter(nextPlatform)
    if (nextPlatform === 'Swiggy Instamart') {
      const gems = adsBrands.find(b => b.toLowerCase() === "gem's gold")
      setAdsBrandFilter(gems || "GEM'S GOLD")
    } else if (nextPlatform !== 'All') {
      setAdsBrandFilter('All')
    } else {
      setAdsBrandFilter('All')
    }
  }

  // Sync sidebar Platform selector into Sales sub-dashboard filter
  useEffect(() => {
    const nextPlatform = toQCommercePlatform(globalPlatform)
    setPlatformFilter(nextPlatform)
    if (nextPlatform === 'Swiggy Instamart') {
      const gems = adsBrands.find(b => b.toLowerCase() === "gem's gold")
      setAdsBrandFilter(gems || "GEM'S GOLD")
    } else {
      setAdsBrandFilter('All')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalPlatform])

  // Sync Overview deep-link drillContext (date window & brand) when navigated from Overview "View details ->"
  useEffect(() => {
    if (!drillContext) return
    if (drillContext.from && drillContext.to) {
      setRangePreset('CUSTOM')
      setFrom(drillContext.from)
      setTo(drillContext.to)
    }
    if (drillContext.brand && platformFilter === 'Swiggy Instamart') {
      setAdsBrandFilter(drillContext.brand)
    }
  }, [drillContext, platformFilter])

  // Normalize default GEM'S GOLD casing once adsBrands loads while on Swiggy Instamart
  useEffect(() => {
    if (platformFilter !== 'Swiggy Instamart' || !adsBrands.length) return
    const gems = adsBrands.find(b => b.toLowerCase() === "gem's gold")
    if (gems) {
      setAdsBrandFilter(prev => (prev.toLowerCase() === "gem's gold" ? gems : prev))
    }
  }, [adsBrands, platformFilter])

  // Zone-specific controls
  const [trendMetric, setTrendMetric] = useState('net') // 'net' | 'gmv' | 'orders' | 'tonnage'
  const [twoDayMetric, setTwoDayMetric] = useState('net') // 'net' | 'gmv' | 'prod' | 'gem'
  const [trendChartType, setTrendChartType] = useState('area') // 'area' | 'line'
  const [geoMode, setGeoMode] = useState('city') // 'city' | 'cluster'
  const [geoMetric, setGeoMetric] = useState('netRevenue') // 'netRevenue' | 'orders' | 'tonnageKg'
  const [cityTrendMode, setCityTrendMode] = useState('focus') // 'focus' | 'top'
  const [cityGrowthFilter, setCityGrowthFilter] = useState('All')
  const [citySearch, setCitySearch] = useState('')
  const [skuSearch, setSkuSearch] = useState('')
  const [stockStatusFilter, setStockStatusFilter] = useState('All')

  const dateBounds = useMemo(() => {
    let min = ''
    let max = ''
    for (const row of sourceData.sales) {
      if (!min || row.date < min) min = row.date
      if (!max || row.date > max) max = row.date
    }
    return { min, max }
  }, [sourceData.sales])

  const availableMonths = useMemo(() => {
    const months = new Set()
    for (const row of sourceData.sales) {
      const ym = row.date && /^\d{4}-\d{2}/.test(row.date) ? row.date.slice(0, 7) : ''
      if (ym && ym >= '2026-07') months.add(ym)
    }
    for (const ad of sourceData.ads || []) {
      const ym = ad.date ? ad.date.slice(0, 7) : (ad.month || '')
      if (/^\d{4}-\d{2}$/.test(ym) && ym >= '2026-07') months.add(ym)
    }
    return [...months].sort((a, b) => b.localeCompare(a))
  }, [sourceData.sales, sourceData.ads])

  const effectiveRange = useMemo(() => {
    if (rangePreset === 'CUSTOM') return { from, to }
    if (/^\d{4}-\d{2}$/.test(rangePreset)) {
      const [y, m] = rangePreset.split('-').map(Number)
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
      return { from: `${rangePreset}-01`, to: `${rangePreset}-${String(lastDay).padStart(2, '0')}` }
    }
    if (!dateBounds.max || rangePreset === 'ALL') return { from: '', to: '' }
    if (rangePreset === 'YESTERDAY') {
      const yIso = resolveYesterdayIso(dateBounds.max)
      return { from: yIso, to: yIso }
    }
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
    competitors: sourceData.competitors,
    parity: sourceData.parity,
    ads: sourceData.ads,
    masterPoRows,
    from: effectiveRange.from,
    to: effectiveRange.to,
    platform: platformFilter,
    category: categoryFilter,
    city: cityFilter,
    skuSearch: '',
    adsBrand: adsBrandFilter,
  }), [sourceData, masterPoRows, effectiveRange, platformFilter, categoryFilter, cityFilter, adsBrandFilter])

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
    const canonicalOrder = ['Blinkit', 'Amazon Vendor', 'Swiggy Instamart']
    const detectedSet = new Set(platforms.length > 0 ? platforms : canonicalOrder)
    const ordered = canonicalOrder.filter(p => detectedSet.has(p))
    for (const p of platforms) {
      if (!canonicalOrder.includes(p)) ordered.push(p)
    }
    return platformFilter === 'All' ? ordered : ordered.filter(p => p === platformFilter)
  }, [platforms, platformFilter])

  const trendData = useMemo(
    () => (dashboard.trendSeries?.length ? dashboard.trendSeries : dashboard.dailyTrend),
    [dashboard.trendSeries, dashboard.dailyTrend],
  )

  const formatAxisMetric = (v) => {
    if (trendMetric === 'orders') return number(v)
    if (trendMetric === 'tonnage') return `${number(v)}kg`
    if (Math.abs(v) >= 100000) return `₹${(v / 100000).toFixed(v % 100000 === 0 ? 0 : 1)}L`
    return `₹${(v / 1000).toFixed(0)}k`
  }

  const trendSeriesKey = (p) => {
    if (trendMetric === 'gmv') return `${p}Gmv`
    if (trendMetric === 'orders') return `${p}Orders`
    if (trendMetric === 'tonnage') return `${p}Tonnage`
    return p
  }

  const renderTrendTooltip = ({ active, payload }) => {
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
            <span style={{ color: PLATFORM_COLORS[p] || '#94a3b8' }}>{p}</span>
            <span style={{ fontWeight: 700 }}>{fmtVal(row[trendSeriesKey(p)])}</span>
          </div>
        ))}
        <div style={{ borderTop: '1px solid #334155', marginTop: 6, paddingTop: 6, display: 'flex', justifyContent: 'space-between', color: '#f8fafc', fontWeight: 700 }}>
          <span>Total</span>
          <span>{fmtVal(total)}</span>
        </div>
      </div>
    )
  }

  const channelEconomicsColumns = [
    {
      key: 'channel',
      label: 'Platform / Channel',
      accessor: r => r.channel,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#94a3b8'
        return (
          <div>
            <div style={{ fontWeight: 700, color: c }}>{r.channel}</div>
            <div style={{ fontSize: 10, color: '#64748b' }}>{r.productScope}</div>
          </div>
        )
      },
    },
    { key: 'grossSales', label: 'GMV', align: 'right', accessor: r => r.grossSales, render: r => currency(r.grossSales) },
    { key: 'netRevenue', label: 'Net Revenue', align: 'right', accessor: r => r.netRevenue, render: r => <span style={{ color: '#38bdf8', fontWeight: 700 }}>{currency(r.netRevenue)}</span> },
    {
      key: 'invoiceCostTotal',
      label: 'Invoice Cost',
      align: 'right',
      accessor: r => r.invoiceCostTotal,
      render: r => r.hasInvoiceCost ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div>{currency(r.invoiceCostTotal)}</div>
          {r.currentInvCostPerUnit != null && <div style={{ fontSize: 10, color: '#64748b' }}>₹{number(r.currentInvCostPerUnit, 1)}/u</div>}
        </div>
      ) : '—',
    },
    {
      key: 'purchaseCostTotal',
      label: 'GEM / Prod Cost',
      align: 'right',
      accessor: r => r.purchaseCostTotal ?? r.gemCostTotal ?? -1,
      exportAccessor: r => r.purchaseCostTotal != null ? Math.round(r.purchaseCostTotal) : (r.gemCostTotal != null ? Math.round(r.gemCostTotal) : ''),
      render: r => {
        const hasProd = r.purchaseCostTotal != null
        const hasGem = r.gemCostTotal != null
        if (!hasProd && !hasGem) return <span style={{ color: '#64748b' }}>—</span>
        const distinctGem = hasProd && hasGem && Math.abs(r.gemCostTotal - r.purchaseCostTotal) > 1
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ color: '#c084fc', fontWeight: 600 }}>
              {hasProd ? currency(r.purchaseCostTotal) : currency(r.gemCostTotal)}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {hasProd && r.currentProdCostPerUnit != null ? `${distinctGem ? 'Prod ' : 'GEM/Prod '}₹${number(r.currentProdCostPerUnit, 1)}/u` : ''}
              {distinctGem ? ` · GEM ${currency(r.gemCostTotal)} (₹${number(r.currentGemCostPerUnit, 1)}/u)` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'adsSpend',
      label: 'Ads Spend',
      align: 'right',
      accessor: r => r.adsSpend,
      render: r => r.adsSpend > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#f59e0b', fontWeight: 700 }}>{currency(r.adsSpend)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.adsPerUnit != null ? `₹${number(r.adsPerUnit, 1)}/u · ` : ''}
            {r.adsRoas != null ? `ROAS ${r.adsRoas.toFixed(1)}x` : ''}
          </div>
        </div>
      ) : <span style={{ color: '#64748b' }}>₹0</span>,
    },
    {
      key: 'netProfitAfterAds',
      label: 'P&L vs Inv (After Ads)',
      align: 'right',
      accessor: r => r.netProfitAfterAds ?? -99999999,
      render: r => {
        if (r.netProfitAfterAds == null) return '—'
        const pos = r.netProfitAfterAds >= 0
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>
              {pos ? '+' : ''}{currency(r.netProfitAfterAds)}
              {r.netProfitAfterAdsPct != null ? ` (${r.netProfitAfterAdsPct >= 0 ? '+' : ''}${r.netProfitAfterAdsPct.toFixed(1)}%)` : ''}
            </div>
            {r.netVsInvoice != null && (
              <div style={{ fontSize: 10, color: '#64748b' }}>Pre-Ads: {r.netVsInvoice >= 0 ? '+' : ''}{currency(r.netVsInvoice)}</div>
            )}
          </div>
        )
      },
    },
    {
      key: 'netProfitVsProdAfterAds',
      label: 'P&L vs GEM / Prod (After Ads)',
      align: 'right',
      accessor: r => (r.netProfitVsProdAfterAds ?? r.netProfitVsGemAfterAds) ?? -99999999,
      exportAccessor: r => {
        const v = r.netProfitVsProdAfterAds ?? r.netProfitVsGemAfterAds
        return v != null ? Math.round(v) : ''
      },
      render: r => {
        const val = r.netProfitVsProdAfterAds ?? r.netProfitVsGemAfterAds
        if (val == null) return <span style={{ color: '#64748b' }}>—</span>
        const pos = val >= 0
        const pct = r.netProfitVsProdAfterAdsPct ?? r.netProfitVsGemAfterAdsPct
        const preAds = r.netVsProd ?? r.netVsGem
        const distinctGem = r.netProfitVsProdAfterAds != null && r.netProfitVsGemAfterAds != null && Math.abs(r.netProfitVsGemAfterAds - r.netProfitVsProdAfterAds) > 1
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>
              {pos ? '+' : ''}{currency(val)}
              {pct != null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : ''}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {preAds != null ? `Pre-Ads: ${preAds >= 0 ? '+' : ''}${currency(preAds)}` : ''}
              {distinctGem ? ` · GEM: ${r.netProfitVsGemAfterAds >= 0 ? '+' : ''}${currency(r.netProfitVsGemAfterAds)}` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'suggestedMaxInvoiceCost',
      label: 'Suggested Invoice Cost / u',
      align: 'right',
      accessor: r => r.suggestedMaxInvoiceCost ?? -1,
      render: r => r.suggestedMaxInvoiceCost != null ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>Max ₹{number(r.suggestedMaxInvoiceCost, 1)}/u</div>
          {r.currentInvCostPerUnit != null && (
            <div style={{ fontSize: 10, color: r.costReductionNeeded > 0 ? '#fbbf24' : '#4ade80' }}>
              Cur ₹{number(r.currentInvCostPerUnit, 1)}/u{r.costReductionNeeded > 0 ? ` (Cut -₹${number(r.costReductionNeeded, 1)})` : ' ✓'}
            </div>
          )}
        </div>
      ) : '—',
    },
    {
      key: 'suggestedMrpFixation',
      label: 'Suggested MRP Fixation',
      align: 'right',
      accessor: r => r.suggestedMrpFixation ?? -1,
      render: r => r.suggestedMrpFixation != null ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: r.mrpIncreaseNeeded > 0 ? '#facc15' : '#4ade80' }}>
            Fix MRP: ₹{number(r.suggestedMrpFixation)}
            {r.mrpIncreaseNeeded > 0 ? ` (+₹${number(r.mrpIncreaseNeeded)})` : ''}
          </div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            Target Sell: ₹{number(r.suggestedSellingPrice)}/u{r.avgMrp ? ` · Cur MRP ₹${number(r.avgMrp)}` : ''}
          </div>
        </div>
      ) : '—',
    },
    {
      key: 'unitsSold',
      label: 'Units / KG',
      align: 'right',
      accessor: r => r.unitsSold,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 600 }}>{number(r.unitsSold)}</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>{number(r.tonnageKg, 0)} KG</div>
        </div>
      ),
    },
  ]

  const adsBreakdownColumns = [
    {
      key: 'channel',
      label: 'Channel',
      accessor: r => r.channel,
      render: r => (
        <div>
          <strong style={{ color: PLATFORM_COLORS[r.platform] || '#f1f5f9' }}>{r.channel}</strong>
          {r.brand && <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.brand}</div>}
        </div>
      ),
    },
    { key: 'adType', label: 'Ad Format / Sheet', accessor: r => r.adType },
    { key: 'spend', label: 'Ad Spend (₹)', align: 'right', accessor: r => r.spend, render: r => <span style={{ color: '#f59e0b', fontWeight: 700 }}>{currency(r.spend)}</span> },
    { key: 'attributedSales', label: 'Ad Sales (₹)', align: 'right', accessor: r => r.attributedSales, render: r => r.attributedSales > 0 ? currency(r.attributedSales) : '—' },
    { key: 'roas', label: 'ROAS', align: 'right', accessor: r => r.roas ?? -1, render: r => r.roas != null && r.attributedSales > 0 ? `${r.roas.toFixed(2)}x` : '—' },
    { key: 'impressions', label: 'Impressions', align: 'right', accessor: r => r.impressions, render: r => r.impressions > 0 ? number(r.impressions) : '—' },
    {
      key: 'clicks',
      label: 'Clicks / CTR',
      align: 'right',
      accessor: r => r.clicks,
      render: r => r.clicks > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div>{number(r.clicks)}</div>
          {r.ctr != null && <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.ctr.toFixed(2)}% CTR</div>}
        </div>
      ) : '—',
    },
    {
      key: 'conversions',
      label: 'Orders / CVR',
      align: 'right',
      accessor: r => r.conversions || 0,
      render: r => r.conversions > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div>{number(r.conversions)}</div>
          {r.cvr != null && <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.cvr.toFixed(2)}% Impr CVR</div>}
        </div>
      ) : '—',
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
      label: 'Invoice Cost & Net P&L',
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

  const lastTwoDays = dashboard.lastTwoDays
  const twoDaySpec = TWO_DAY_METRIC_SPEC[twoDayMetric] || TWO_DAY_METRIC_SPEC.net
  const buildSecondaryChangeBadges = (row) => [
    twoDayMetric !== 'net' ? formatCompactChange('Net', row.netChangePct, row.netDelta) : null,
    twoDayMetric !== 'gmv' ? formatCompactChange('GMV', row.gmvChangePct, row.gmvDelta) : null,
    twoDayMetric !== 'prod' ? formatCompactChange('Prod', row.prodCostChangePct, row.prodCostDelta) : null,
    twoDayMetric !== 'gem' ? formatCompactChange('GEM', row.gemCostChangePct, row.gemCostDelta) : null,
  ].filter(Boolean)

  const lastTwoDaysColumns = [
    {
      key: 'channel',
      label: 'Channel / Platform',
      accessor: r => r.channel,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#38bdf8'
        return (
          <div>
            <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: `${c}20`, color: c, border: `1px solid ${c}44`, whiteSpace: 'nowrap' }}>
              {r.channel}
            </span>
            {r.stockoutRate != null && (
              <div style={{ fontSize: 10, color: r.stockoutRate >= 20 ? '#fca5a5' : '#94a3b8', marginTop: 3 }}>
                Stockout: {r.stockoutRate.toFixed(1)}% ({r.oosNodes}/{r.totalNodes} nodes)
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: twoDaySpec.prevKey,
      label: `Prev Day ${twoDaySpec.shortLabel} (${lastTwoDays?.prevDate || 'Day -1'})`,
      align: 'right',
      accessor: r => r[twoDaySpec.prevKey] ?? -1,
      exportAccessor: r => (r[twoDaySpec.prevKey] != null ? Math.round(r[twoDaySpec.prevKey]) : ''),
      render: r => {
        const primary = r[twoDaySpec.prevKey]
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: '#e2e8f0' }}>{primary != null ? currency(primary) : 'N/A'}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {twoDayMetric !== 'gmv' ? `GMV ${currency(r.prevGmv)}` : `Net ${currency(r.prevNet)}`} · {number(r.prevUnits)}u
            </div>
            {(r.prevProdCost != null || r.prevGemCost != null) && twoDayMetric !== 'prod' && twoDayMetric !== 'gem' && (
              <div style={{ fontSize: 10, color: '#64748b' }}>
                {r.prevProdCost != null ? `Prod ${currency(r.prevProdCost)}` : ''}
                {r.prevProdCost != null && r.prevGemCost != null ? ' · ' : ''}
                {r.prevGemCost != null ? `GEM ${currency(r.prevGemCost)}` : ''}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: twoDaySpec.curKey,
      label: `Latest Day ${twoDaySpec.shortLabel} (${lastTwoDays?.latestDate || 'Latest'})`,
      align: 'right',
      accessor: r => r[twoDaySpec.curKey] ?? -1,
      exportAccessor: r => (r[twoDaySpec.curKey] != null ? Math.round(r[twoDaySpec.curKey]) : ''),
      render: r => {
        const primary = r[twoDaySpec.curKey]
        const ach = r[twoDaySpec.achKey]
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: '#38bdf8' }}>{primary != null ? currency(primary) : 'N/A'}</div>
            <div style={{ fontSize: 10, color: ach != null && ach >= 100 ? '#4ade80' : '#facc15', fontWeight: 600 }}>
              {ach != null ? `${ach.toFixed(1)}% achieved` : 'Cost N/A'} · {number(r.curUnits)}u
            </div>
            {(r.curProdCost != null || r.curGemCost != null) && twoDayMetric !== 'prod' && twoDayMetric !== 'gem' && (
              <div style={{ fontSize: 10, color: '#64748b' }}>
                {r.curProdCost != null ? `Prod ${currency(r.curProdCost)}` : ''}
                {r.curProdCost != null && r.curGemCost != null ? ' · ' : ''}
                {r.curGemCost != null ? `GEM ${currency(r.curGemCost)}` : ''}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: twoDaySpec.pctKey,
      label: `${twoDaySpec.shortLabel} Drop / Change %`,
      align: 'right',
      accessor: r => r[twoDaySpec.pctKey] ?? -999999,
      exportAccessor: r => {
        const p = r[twoDaySpec.pctKey]
        const parts = [p != null ? `${twoDaySpec.shortLabel} ${p.toFixed(1)}%` : `${twoDaySpec.shortLabel} N/A`]
        if (r.gmvChangePct != null && twoDayMetric !== 'gmv') parts.push(`GMV ${r.gmvChangePct.toFixed(1)}%`)
        if (r.prodCostChangePct != null && twoDayMetric !== 'prod') parts.push(`Prod ${r.prodCostChangePct.toFixed(1)}%`)
        if (r.gemCostChangePct != null && twoDayMetric !== 'gem') parts.push(`GEM ${r.gemCostChangePct.toFixed(1)}%`)
        return parts.join(' | ')
      },
      render: r => {
        const delta = r[twoDaySpec.deltaKey]
        const pct = r[twoDaySpec.pctKey]
        const isDrop = delta != null && delta < 0
        const tone = pct == null ? '#64748b' : pct <= -20 ? '#ef4444' : isDrop ? '#f59e0b' : '#22c55e'
        const secondary = buildSecondaryChangeBadges(r)
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 800, background: `${tone}20`, color: tone, border: `1px solid ${tone}44` }}>
              {pct != null ? `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}% ${isDrop ? 'drop' : 'up'}` : 'N/A'}
            </span>
            <div style={{ fontSize: 10, color: isDrop ? '#fca5a5' : '#86efac', marginTop: 3 }}>
              {delta != null ? `${delta >= 0 ? '+' : ''}${currency(delta)}` : '—'} ({r.unitsDelta >= 0 ? '+' : ''}{number(r.unitsDelta)}u)
            </div>
            {secondary.length > 0 && (
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
                {secondary.map((b, idx) => (
                  <span key={b.label}>
                    {idx > 0 ? ' · ' : ''}
                    {b.label}: <strong style={{ color: b.color }}>{b.text}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'topDrivers',
      label: 'Drop Drivers (Cities & SKUs)',
      accessor: r => r[twoDaySpec.citiesKey]?.[0]?.delta ?? 0,
      exportAccessor: r => (r[twoDaySpec.citiesKey] || []).map(c => `${c.city}: ${Math.round(c.delta)}`).join('; '),
      render: r => {
        const cities = r[twoDaySpec.citiesKey] || []
        const skus = r[twoDaySpec.skusKey] || []
        return (
          <div style={{ maxWidth: 260, fontSize: 11, lineHeight: 1.4 }}>
            {cities.length > 0 && (
              <div style={{ color: '#fca5a5' }}>
                <strong>Cities:</strong> {cities.map(c => `${c.city} (${currency(c.delta)})`).join(', ')}
              </div>
            )}
            {skus.length > 0 ? (
              <div style={{ color: '#cbd5e1', marginTop: 2 }}>
                <strong>SKUs:</strong> {skus.map(s => `${s.productName} (${number(s.unitsDelta)}u)`).join(', ')}
              </div>
            ) : (
              <div style={{ color: '#4ade80' }}>No dropping SKUs vs prev day</div>
            )}
          </div>
        )
      },
    },
    {
      key: 'recoverySuggestion',
      label: 'Suggestion for Recovery',
      accessor: r => r.recoverySuggestion,
      render: r => (
        <div style={{ maxWidth: 340, fontSize: 11, lineHeight: 1.45, color: (r[twoDaySpec.deltaKey] ?? 0) < 0 ? '#4ade80' : '#94a3b8' }}>
          → {r.recoverySuggestion}
        </div>
      ),
    },
  ]

  const droppingSku2dColumns = [
    {
      key: 'productName',
      label: 'Product / SKU',
      accessor: r => r.productName,
      render: r => (
        <div style={{ maxWidth: 260 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.productName}>{r.productName}</div>
          <div style={{ fontSize: 10, color: '#38bdf8', marginTop: 2 }}>{r.channel}</div>
        </div>
      ),
    },
    {
      key: twoDaySpec.prevKey,
      label: `Prev ${twoDaySpec.shortLabel} (${lastTwoDays?.prevDate || ''})`,
      align: 'right',
      accessor: r => r[twoDaySpec.prevKey] ?? -1,
      exportAccessor: r => (r[twoDaySpec.prevKey] != null ? Math.round(r[twoDaySpec.prevKey]) : ''),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums' }}>
          {r[twoDaySpec.prevKey] != null ? currency(r[twoDaySpec.prevKey]) : 'N/A'} <span style={{ fontSize: 10, color: '#94a3b8' }}>({number(r.prevUnits)}u)</span>
        </div>
      ),
    },
    {
      key: twoDaySpec.curKey,
      label: `Latest ${twoDaySpec.shortLabel} (${lastTwoDays?.latestDate || ''})`,
      align: 'right',
      accessor: r => r[twoDaySpec.curKey] ?? -1,
      exportAccessor: r => (r[twoDaySpec.curKey] != null ? Math.round(r[twoDaySpec.curKey]) : ''),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', color: '#38bdf8' }}>
          {r[twoDaySpec.curKey] != null ? currency(r[twoDaySpec.curKey]) : 'N/A'} <span style={{ fontSize: 10, color: '#94a3b8' }}>({number(r.curUnits)}u)</span>
        </div>
      ),
    },
    {
      key: twoDaySpec.deltaKey,
      label: `${twoDaySpec.shortLabel} Drop % & Gap`,
      align: 'right',
      accessor: r => r[twoDaySpec.deltaKey] ?? 0,
      exportAccessor: r => (r[twoDaySpec.deltaKey] != null ? Math.round(r[twoDaySpec.deltaKey]) : ''),
      render: r => {
        const pct = r[twoDaySpec.pctKey]
        const delta = r[twoDaySpec.deltaKey]
        const secondary = buildSecondaryChangeBadges(r)
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums' }}>
            <div style={{ color: delta != null && delta < 0 ? '#f87171' : '#4ade80', fontWeight: 700 }}>
              {pct != null ? `${pct.toFixed(1)}%` : '—'} ({delta != null ? currency(delta) : 'N/A'})
            </div>
            {secondary.length > 0 && (
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
                {secondary.map((b, idx) => (
                  <span key={b.label}>
                    {idx > 0 ? ' · ' : ''}
                    {b.label}: <span style={{ color: b.color }}>{b.text}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'recoveryAction',
      label: 'SKU Recovery Suggestion',
      accessor: r => r.recoveryAction,
      render: r => <div style={{ maxWidth: 320, fontSize: 11, color: '#4ade80' }}>→ {r.recoveryAction}</div>,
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
      label: 'Platform / Channel',
      accessor: r => r.salesChannel || r.platform,
      render: r => {
        const c = PLATFORM_COLORS[r.platform] || '#94a3b8'
        return (
          <div>
            <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, background: `${c}20`, color: c, border: `1px solid ${c}44`, whiteSpace: 'nowrap' }}>
              {r.platform}
            </span>
            {r.salesChannel && r.salesChannel !== r.platform && (
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>{r.salesChannel}</div>
            )}
          </div>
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
      label: 'Invoice Cost',
      align: 'right',
      accessor: r => r.invoiceCostTotal ?? -1,
      render: r => r.invoiceCostTotal == null
        ? <span style={{ color: '#64748b' }}>—</span>
        : (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div>{currency(r.invoiceCostTotal)}</div>
            {r.invCostPerUnit != null && (
              <div style={{ fontSize: 10, color: '#64748b' }}>
                {currency(r.invCostPerUnit)}/u{r.purchCostPerUnit != null ? ` · GEM ${currency(r.purchCostPerUnit)}/u` : ''}
              </div>
            )}
          </div>
        ),
    },
    {
      key: 'adsSpend',
      label: 'Ads Spend',
      align: 'right',
      accessor: r => r.adsSpend ?? 0,
      render: r => r.adsSpend > 0 ? (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ color: '#f59e0b', fontWeight: 600 }}>{currency(r.adsSpend)}</div>
          {r.adsPerUnit != null && <div style={{ fontSize: 10, color: '#64748b' }}>₹{number(r.adsPerUnit, 1)}/u</div>}
        </div>
      ) : <span style={{ color: '#64748b' }}>—</span>,
    },
    {
      key: 'netVsInvoiceAfterAds',
      label: 'Net P&L (Incl. Ads)',
      align: 'right',
      accessor: r => (r.netVsInvoiceAfterAds ?? r.netVsInvoice) ?? -99999999,
      render: r => {
        const val = r.netVsInvoiceAfterAds ?? r.netVsInvoice
        if (val == null && r.netVsPurchaseAfterAds == null) return <span style={{ color: '#64748b' }}>—</span>
        const pos = (val ?? 0) >= 0
        const pct = r.netVsInvoiceAfterAdsPct ?? r.netVsInvoicePct
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {val != null && (
              <div style={{ fontWeight: 700, color: pos ? '#4ade80' : '#f87171' }}>
                {pos ? '+' : ''}{currency(val)}
                {pct != null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%)` : ''}
              </div>
            )}
            {r.netVsPurchaseAfterAds != null && (
              <div style={{ fontSize: 10, color: r.netVsPurchaseAfterAds >= 0 ? '#86efac' : '#fca5a5' }}>
                vs Prod/GEM: {r.netVsPurchaseAfterAds >= 0 ? '+' : ''}{currency(r.netVsPurchaseAfterAds)}
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'lossRootCause',
      label: 'Cost & MRP Fixation (Post-Ads +5%)',
      accessor: r => r.lossRootCause || (r.suggestedMrpFixation ? `Fix MRP ₹${r.suggestedMrpFixation}` : ''),
      render: r => {
        if (!r.isLoss) {
          return r.netVsInvoice != null ? (
            <div style={{ fontSize: 11, lineHeight: 1.35 }}>
              <span style={{ color: '#4ade80', fontWeight: 600 }}>Profitable</span>
              {r.suggestedMaxInvoiceCost != null && (
                <div style={{ color: '#94a3b8', fontSize: 10 }}>
                  Max Inv: ₹{number(r.suggestedMaxInvoiceCost, 1)}/u
                  {r.suggestedMrpFixation ? ` · MRP ₹${number(r.suggestedMrpFixation)}` : ''}
                </div>
              )}
            </div>
          ) : <span style={{ color: '#64748b', fontSize: 11 }}>—</span>
        }
        return (
          <div style={{ maxWidth: 280, fontSize: 11, lineHeight: 1.35 }}>
            <div style={{ color: '#fca5a5', fontWeight: 600 }}>{r.lossRootCause}</div>
            <div style={{ color: '#cbd5e1', marginTop: 3 }}>
              {r.suggestedSellingPrice != null && (
                <span>
                  Sell: <strong style={{ color: r.priceExceedsMrp ? '#facc15' : '#4ade80' }}>₹{number(r.suggestedSellingPrice)}/u</strong>
                </span>
              )}
              {r.suggestedMrpFixation != null && (
                <span> · Fix MRP: <strong style={{ color: '#facc15' }}>₹{number(r.suggestedMrpFixation)}</strong></span>
              )}
              {r.targetInvoiceCost != null && (
                <span> · Max Inv: <strong style={{ color: '#38bdf8' }}>₹{number(r.targetInvoiceCost, 1)}/u</strong></span>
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
      key: 'openPoQty',
      label: 'Open POs & Dispatch',
      align: 'right',
      accessor: r => r.openPoQty ?? 0,
      render: r => {
        if (!r.openPoQty && !r.openPoRecords?.length) return <span style={{ color: '#64748b' }}>—</span>
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right', minWidth: 110 }}>
            <div style={{ color: '#38bdf8', fontWeight: 700 }}>
              Open: {number(r.openPoQty)}u
              {r.incomingPoQty > 0 ? <span style={{ color: '#64748b', fontWeight: 500 }}> ({number(r.incomingPoQty)} in)</span> : null}
            </div>
            {r.noStockBacklogQty > 0 && (
              <div style={{ color: '#f87171', fontSize: 10, fontWeight: 600 }}>Backlog: {number(r.noStockBacklogQty)}u</div>
            )}
            {r.nextAppointmentDate && (
              <div style={{ color: '#94a3b8', fontSize: 10 }}>Appt: {r.nextAppointmentDate}</div>
            )}
            {r.openPoRecords?.length > 0 && (
              <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 2 }}>
                {r.openPoRecords.slice(0, 2).map(po => (
                  <button
                    key={po.poNumber}
                    type="button"
                    onClick={() => onOpenPO?.({ 'PO Number': po.poNumber })}
                    title={`${po.poNumber}: ${po.qty}u (${po.status})`}
                    style={{ background: 'rgba(59,130,246,0.14)', border: '1px solid rgba(59,130,246,0.35)', color: '#60a5fa', borderRadius: 4, padding: '1px 5px', fontSize: 10, cursor: 'pointer', fontFamily: 'monospace' }}
                  >
                    {po.poNumber}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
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
  const netAfterAds = kpis.netVsInvoiceAfterAds ?? kpis.netVsInvoice
  const netAfterAdsPct = kpis.netVsInvoiceAfterAdsPct ?? kpis.netVsInvoicePct
  const netPnlColor = netAfterAds == null ? '#94a3b8' : netAfterAds >= 0 ? '#22c55e' : '#ef4444'

  return (
    <div>
      {/* Filter & Sync Control Bar */}
      <div style={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 12, padding: '12px 16px', marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
            {['YESTERDAY', '7D', '30D', '90D', 'MTD', 'ALL'].map(preset => (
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
                {preset === 'ALL' ? 'All' : preset === 'YESTERDAY' ? 'Yesterday' : preset}
              </button>
            ))}
            {availableMonths.map(ym => {
              const [y, m] = ym.split('-')
              const label = new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
              const active = rangePreset === ym
              return (
                <button
                  key={ym}
                  type="button"
                  onClick={() => setRangePreset(ym)}
                  style={{
                    padding: '6px 9px',
                    borderRadius: 7,
                    border: `1px solid ${active ? '#34d399' : '#334155'}`,
                    background: active ? 'rgba(16,185,129,0.18)' : '#0f172a',
                    color: active ? '#6ee7b7' : '#94a3b8',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {label}
                </button>
              )
            })}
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
          <select aria-label="Platform filter" value={platformFilter} onChange={e => handleSelectPlatform(e.target.value)} style={controlStyle}>
            <option value="All">All Platforms</option>
            {platforms.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          {adsBrands.length > 0 && (platformFilter === 'All' || platformFilter === 'Swiggy Instamart') && (
            <select aria-label="Ads brand filter" value={adsBrandFilter} onChange={e => setAdsBrandFilter(e.target.value)} style={controlStyle}>
              <option value="All">All Ads Brands</option>
              {adsBrands.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          )}
          <select aria-label="Category filter" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} style={controlStyle}>
            <option value="All">All Categories</option>
            {categories.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <select aria-label="City filter" value={cityFilter} onChange={e => setCityFilter(e.target.value)} style={controlStyle}>
            <option value="All">All Cities</option>
            {cities.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          {(platformFilter !== 'All' || adsBrandFilter !== 'All' || categoryFilter !== 'All' || cityFilter !== 'All' || rangePreset !== 'YESTERDAY') && (
            <button
              type="button"
              onClick={() => { setRangePreset('YESTERDAY'); setFrom(''); setTo(''); setPlatformFilter('All'); setAdsBrandFilter('All'); setCategoryFilter('All'); setCityFilter('All') }}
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
          label="Total Units Sold"
          icon="📦"
          color="#a855f7"
          value={number(kpis.totalOrders)}
          change={`${number(kpis.orderLines)} store/city line records${kpis.invCostPerSoldUnit != null || kpis.prodCostPerSoldUnit != null ? ' · Hover for Inv & Prod cost/u' : ''}`}
          delta={kpis.deltas.totalOrders}
          deltaTitle="vs preceding period"
          tooltipStyle={{ minWidth: 310, maxWidth: 420 }}
          tooltip={(kpis.invoiceCostTotal != null || kpis.purchaseCostTotal != null) ? (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>
                Invoice &amp; Production Cost vs Sold Qty
              </div>
              <TooltipRow label="Total Sold Qty" value={`${number(kpis.totalUnits)} units`} />
              {kpis.invoiceCostTotal != null && (
                <TooltipRow
                  label="Invoice Cost vs Sold Qty"
                  value={`${currency(kpis.invoiceCostTotal)} (${currency(kpis.invCostPerSoldUnit)}/u · ${number(kpis.invoiceCostUnits)} u)`}
                  valueColor="#38bdf8"
                />
              )}
              {kpis.purchaseCostTotal != null && (
                <TooltipRow
                  label="Production Cost vs Sold Qty"
                  value={`${currency(kpis.purchaseCostTotal)} (${currency(kpis.prodCostPerSoldUnit)}/u · ${number(kpis.purchaseCostUnits)} u)`}
                  valueColor="#c084fc"
                />
              )}
              {kpis.netVsPurchase != null && (
                <TooltipRow
                  label="Net Margin vs Prod Cost"
                  value={`${kpis.netVsPurchase >= 0 ? '+' : ''}${currency(kpis.netVsPurchase)}${kpis.netVsProductionPct != null ? ` (${kpis.netVsProductionPct >= 0 ? '+' : ''}${kpis.netVsProductionPct.toFixed(1)}%)` : ''}`}
                  valueColor={kpis.netVsPurchase >= 0 ? '#4ade80' : '#f87171'}
                />
              )}
              {dashboard.platformComparison.length > 0 && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid #334155' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#cbd5e1', marginBottom: 4 }}>Platform-Wise Cost / Sold Unit</div>
                  {dashboard.platformComparison.map(p => (
                    <TooltipRow
                      key={p.platform}
                      label={`${p.platform} (${number(p.unitsSold)}u)`}
                      value={`Inv ${p.hasInvoiceCost ? `${currency(p.invoiceCostTotal)} (${currency(p.invCostPerSoldUnit)}/u)` : '—'} · Prod ${p.purchaseCostTotal != null ? `${currency(p.purchaseCostTotal)} (${currency(p.prodCostPerSoldUnit)}/u)` : '—'}`}
                      valueColor="#e2e8f0"
                    />
                  ))}
                </div>
              )}
            </div>
          ) : undefined}
        />
        <StatCard
          label="Avg GMV / Unit"
          icon="🏷️"
          color="#06b6d4"
          value={currency(kpis.aov)}
          change={kpis.netAov != null ? `Net realization/unit: ${currency(kpis.netAov)}` : 'GMV ÷ Units Sold'}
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

      {/* Sheet Invoice Cost, Ads Spend, Net P&L After Ads, Tonnage & Loss Summary Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
        <StatCard
          label="Net P&L (After Inv & Ads)"
          icon="🧾"
          color={netPnlColor}
          value={netAfterAds != null ? `${netAfterAds >= 0 ? '+' : ''}${currency(netAfterAds)}` : '—'}
          valueColor={netPnlColor}
          change={kpis.invoiceCostTotal != null
            ? `Inv P&L · ${kpis.netVsProdAfterAds != null ? `Prod P&L: ${kpis.netVsProdAfterAds >= 0 ? '+' : ''}${currency(kpis.netVsProdAfterAds)}` : ''} · Ads: ${currency(kpis.adsSpendTotal)} (${netAfterAdsPct >= 0 ? '+' : ''}${netAfterAdsPct?.toFixed(1)}%)`
            : 'Loading sheet invoice cost…'}
          changeColor="#94a3b8"
          tooltipStyle={{ minWidth: 320, maxWidth: 440 }}
          tooltip={kpis.invoiceCostTotal != null ? (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>Net P&amp;L vs Invoice, GEM &amp; Production Cost</div>
              <TooltipRow label="GMV" value={currency(kpis.grossSales)} />
              <TooltipRow label="Net Revenue" value={currency(kpis.netRevenue)} valueColor="#38bdf8" />
              <TooltipRow label="Total Sold Qty" value={`${number(kpis.totalUnits)} units`} />
              <TooltipRow
                label="Invoice Cost vs Sold Qty"
                value={`${currency(kpis.invoiceCostTotal)} (${currency(kpis.invCostPerSoldUnit)}/u)`}
                valueColor="#38bdf8"
              />
              {kpis.purchaseCostTotal != null && (
                <TooltipRow
                  label="Production Cost vs Sold Qty"
                  value={`${currency(kpis.purchaseCostTotal)} (${currency(kpis.prodCostPerSoldUnit)}/u)`}
                  valueColor="#c084fc"
                />
              )}
              {kpis.gemCostTotal != null && kpis.purchaseCostTotal != null && Math.abs(kpis.gemCostTotal - kpis.purchaseCostTotal) > 1 && (
                <TooltipRow
                  label="GEM Cost vs Sold Qty"
                  value={`${currency(kpis.gemCostTotal)} (${currency(kpis.gemCostPerSoldUnit)}/u)`}
                  valueColor="#c084fc"
                />
              )}
              <TooltipRow label="Total Ads Cost" value={`-${currency(kpis.adsSpendTotal)}`} valueColor="#f59e0b" />
              <TooltipRow label="P&L vs Invoice (After Ads)" value={`${netAfterAds >= 0 ? '+' : ''}${currency(netAfterAds)}`} valueColor={netPnlColor} />
              {kpis.netVsProdAfterAds != null && (
                <TooltipRow
                  label="P&L vs Prod Cost (After Ads)"
                  value={`${kpis.netVsProdAfterAds >= 0 ? '+' : ''}${currency(kpis.netVsProdAfterAds)}${kpis.netVsProdAfterAdsPct != null ? ` (${kpis.netVsProdAfterAdsPct >= 0 ? '+' : ''}${kpis.netVsProdAfterAdsPct.toFixed(1)}%)` : ''}`}
                  valueColor={kpis.netVsProdAfterAds >= 0 ? '#4ade80' : '#f87171'}
                />
              )}
              {kpis.netVsGemAfterAds != null && kpis.netVsProdAfterAds != null && Math.abs(kpis.netVsGemAfterAds - kpis.netVsProdAfterAds) > 1 && (
                <TooltipRow
                  label="P&L vs GEM Cost (After Ads)"
                  value={`${kpis.netVsGemAfterAds >= 0 ? '+' : ''}${currency(kpis.netVsGemAfterAds)}${kpis.netVsGemAfterAdsPct != null ? ` (${kpis.netVsGemAfterAdsPct >= 0 ? '+' : ''}${kpis.netVsGemAfterAdsPct.toFixed(1)}%)` : ''}`}
                  valueColor={kpis.netVsGemAfterAds >= 0 ? '#4ade80' : '#f87171'}
                />
              )}
              {dashboard.platformComparison.length > 0 && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid #334155' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#cbd5e1', marginBottom: 4 }}>Platform Breakdown (Cost vs Sold Qty)</div>
                  {dashboard.platformComparison.map(p => (
                    <TooltipRow
                      key={p.platform}
                      label={`${p.platform} (${number(p.unitsSold)}u)`}
                      value={`Inv ${p.hasInvoiceCost ? `${currency(p.invoiceCostTotal)} (${currency(p.invCostPerSoldUnit)}/u)` : '—'} · Prod ${p.purchaseCostTotal != null ? `${currency(p.purchaseCostTotal)} (${currency(p.prodCostPerSoldUnit)}/u)` : '—'}`}
                      valueColor="#e2e8f0"
                    />
                  ))}
                </div>
              )}
            </div>
          ) : undefined}
        />
        <StatCard
          label={adsBrandFilter !== 'All' && (platformFilter === 'Swiggy Instamart' || platformFilter === 'All')
            ? `Total Ads Spend & ROAS (${adsBrandFilter})`
            : 'Total Ads Spend & ROAS'}
          icon="📣"
          color="#f59e0b"
          value={currency(kpis.adsSpendTotal)}
          valueColor="#f59e0b"
          change={kpis.adsRoas != null
            ? `${kpis.adsPctOfNet != null ? `${kpis.adsPctOfNet.toFixed(1)}% of Net` : ''} · ROAS ${kpis.adsRoas.toFixed(2)}x${kpis.adsImpressionsTotal > 0 ? ` · ${number(kpis.adsImpressionsTotal)} impr` : ''}`
            : `Blinkit Seller: ${currency(kpis.blinkitSellerAds)} · Vendor: ${currency(kpis.blinkitVendorAds)}`}
          changeColor="#94a3b8"
          tooltip={(
            <div style={{ minWidth: 260 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', marginBottom: 8 }}>Channel Ads Spend Split</div>
              {dashboard.channelEconomics.map(ch => (
                <TooltipRow
                  key={ch.channel}
                  label={ch.channel}
                  value={`${currency(ch.adsSpend)}${ch.adsPctOfNet != null ? ` (${ch.adsPctOfNet.toFixed(1)}% net)` : ''}`}
                  valueColor="#f59e0b"
                />
              ))}
              {dashboard.adsByBrand?.length > 0 && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid #334155' }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#cbd5e1', marginBottom: 4 }}>Instamart Brand Split</div>
                  {dashboard.adsByBrand.map(b => (
                    <TooltipRow
                      key={`${b.platform}-${b.brand}`}
                      label={b.brand}
                      value={`${currency(b.spend)} · ${b.roas != null ? `${b.roas.toFixed(2)}x` : '—'}${b.cvr != null ? ` · CVR ${b.cvr.toFixed(2)}%` : ''}`}
                      valueColor="#38bdf8"
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        />
        <StatCard
          label="Derived Sales Tonnage & Boxes"
          icon="⚖️"
          color="#14b8a6"
          value={`${number(kpis.totalTonnageKg, 0)} KG`}
          change={`${(kpis.totalTonnageKg / 1000).toFixed(2)} MT · ${number(kpis.totalBoxes, 0)} boxes`}
        />
        <StatCard
          label="Loss SKUs & Sales Alerts"
          icon="🚨"
          color={kpis.lossSkuCount > 0 ? '#ef4444' : '#22c55e'}
          value={kpis.lossSkuCount > 0 ? `${kpis.lossSkuCount} Loss SKUs` : '0 Loss SKUs'}
          valueColor={kpis.lossSkuCount > 0 ? '#f87171' : '#4ade80'}
          change={kpis.lossSkuCount > 0
            ? `-${currency(kpis.totalLossAmount)} loss incl. Ads · ${dashboard.alerts.length} alerts`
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))', gap: 18, marginBottom: 20 }}>
        {/* ZONE 2: MIDDLE LEFT — CHANNEL & TREND VIEW */}
        <section className="chart-card" style={{ padding: 20, minWidth: 0 }}>
          <div className="chart-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="chart-title">Channel &amp; Daily Sales Trend</div>
              <div className="chart-period">
                {platformFilter === 'All' ? 'Blinkit vs. Amazon Vendor vs. Swiggy Instamart' : platformFilter}
                {dashboard.isTrailingTrend && trendData.length > 1 && (
                  <span style={{ marginLeft: 8, color: '#38bdf8', fontWeight: 700 }}>
                    · Trailing {trendData.length}d ({trendData[0].label} – {trendData[trendData.length - 1].label})
                  </span>
                )}
                {(dashboard.trendWeekendLiftPct ?? dashboard.weekendLiftPct) != null && (
                  <span style={{ marginLeft: 8, color: (dashboard.trendWeekendLiftPct ?? dashboard.weekendLiftPct) >= 0 ? '#4ade80' : '#fb923c', fontWeight: 700 }}>
                    · Weekend {(dashboard.trendWeekendLiftPct ?? dashboard.weekendLiftPct) >= 0 ? '+' : ''}{(dashboard.trendWeekendLiftPct ?? dashboard.weekendLiftPct).toFixed(1)}% vs weekday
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
                  { value: 'bar', label: 'Stacked Bar' },
                  { value: 'line', label: 'Lines' },
                ]}
              />
            </div>
          </div>

          {trendData.length === 0 ? (
            <ChartEmpty icon="📈" message={loading ? 'Loading daily channel trends…' : 'No sales data for the selected filters'} />
          ) : (
            <ResponsiveContainer width="100%" height={310}>
              {(trendChartType === 'bar' || trendData.length === 1) ? (
                <BarChart data={trendData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                  <YAxis stroke="#64748b" width={54} tick={{ fontSize: 11 }} tickFormatter={formatAxisMetric} />
                  <ReTooltip content={renderTrendTooltip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {activePlatformsInTrend.map(p => (
                    <Bar
                      key={p}
                      dataKey={trendSeriesKey(p)}
                      name={p}
                      stackId="1"
                      fill={PLATFORM_COLORS[p] || '#94a3b8'}
                      radius={[2, 2, 0, 0]}
                    />
                  ))}
                </BarChart>
              ) : trendChartType === 'area' ? (
                <AreaChart data={trendData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                  <YAxis stroke="#64748b" width={54} tick={{ fontSize: 11 }} tickFormatter={formatAxisMetric} />
                  <ReTooltip content={renderTrendTooltip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {activePlatformsInTrend.map(p => (
                    <Area
                      key={p}
                      type="monotone"
                      dataKey={trendSeriesKey(p)}
                      name={p}
                      stackId="1"
                      baseValue={0}
                      stroke={PLATFORM_COLORS[p] || '#94a3b8'}
                      fill={PLATFORM_COLORS[p] || '#94a3b8'}
                      fillOpacity={0.28}
                      strokeWidth={2}
                      dot={trendData.length <= 4 ? { r: 3 } : false}
                    />
                  ))}
                </AreaChart>
              ) : (
                <LineChart data={trendData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                  <XAxis dataKey="label" stroke="#64748b" tick={{ fontSize: 11 }} minTickGap={18} />
                  <YAxis stroke="#64748b" width={54} tick={{ fontSize: 11 }} tickFormatter={formatAxisMetric} />
                  <ReTooltip content={renderTrendTooltip} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {activePlatformsInTrend.map(p => (
                    <Line
                      key={p}
                      type="monotone"
                      dataKey={trendSeriesKey(p)}
                      name={p}
                      stroke={PLATFORM_COLORS[p] || '#94a3b8'}
                      strokeWidth={2.2}
                      dot={trendData.length <= 4 ? { r: 3 } : false}
                    />
                  ))}
                </LineChart>
              )}
            </ResponsiveContainer>
          )}
        </section>

        {/* ZONE 3: MIDDLE RIGHT — GEOGRAPHIC PERFORMANCE & FOCUS CITIES */}
        <section className="chart-card" style={{ padding: 20, minWidth: 0 }}>
          <div className="chart-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div className="chart-title">Geographic Performance</div>
              <div className="chart-period">
                {geoMode === 'city'
                  ? `Top cities (${dashboard.geoByCity.length} total) · click bar to filter`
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
                  { value: 'orders', label: 'Units' },
                  { value: 'tonnageKg', label: 'Tonnage' },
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
                    const clickedCity = bar?.payload?.city ?? bar?.city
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

      {/* Platform & Channel-Wise Sales, Ads P&L, Suggested Invoice Cost & MRP Fixation */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <div>
            <div className="orders-title">Platform-Wise Sales, Ads P&amp;L, Suggested Invoice Cost &amp; MRP Fixation</div>
            <div className="chart-period">
              Splits Blinkit into Blinkit Seller (N.t.h) vs Blinkit Vendor (Gem &amp; Other), deducts Ads spend from P&amp;L, and computes Max Invoice Cost &amp; MRP for +5% post-Ads margin
            </div>
          </div>
        </div>
        <DataTable
          columns={channelEconomicsColumns}
          rows={dashboard.channelEconomics}
          pageSize={10}
          filename="qcommerce_platform_ads_pnl_mrp_fixation.csv"
          emptyMessage={loading ? 'Computing platform Ads P&L & MRP fixation…' : 'No platform metrics for the selected filters.'}
        />

        {dashboard.adsBreakdown?.length > 0 && (
          <details style={{ marginTop: 14, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#f59e0b' }}>
              📣 View Ads Spend Breakdown by Campaign Format ({dashboard.adsBreakdown.length} formats · {currency(kpis.adsSpendTotal)} total)
            </summary>
            <div style={{ marginTop: 12 }}>
              <DataTable
                columns={adsBreakdownColumns}
                rows={dashboard.adsBreakdown}
                pageSize={10}
                filename="qcommerce_ads_format_breakdown.csv"
                emptyMessage="No Ads records in this date window."
              />
            </div>
          </details>
        )}
      </section>

      {/* Last 2 Days Sales Comparison, Drop % & Recovery Suggestions */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <div className="orders-title">
              Last 2 Days Sales Comparison, Drop % &amp; Recovery Plan ({twoDaySpec.title})
              {lastTwoDays?.hasTwoDays ? ` · ${lastTwoDays.latestDate} vs ${lastTwoDays.prevDate}` : ''}
            </div>
            <div className="chart-period">
              Compares the latest day achieved against the immediately preceding sales day — switch across Net Revenue, GMV, Production Cost &amp; GEM Cost
            </div>
          </div>
          <ToggleGroup
            value={twoDayMetric}
            onChange={setTwoDayMetric}
            options={[
              { value: 'net', label: 'Net Revenue View' },
              { value: 'gmv', label: 'GMV View' },
              { value: 'prod', label: 'Production Cost View' },
              { value: 'gem', label: 'GEM Cost View' },
            ]}
          />
        </div>

        {!lastTwoDays?.hasTwoDays ? (
          <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: 16, fontSize: 12, color: '#94a3b8' }}>
            Need at least 2 distinct sales dates up to {dashboard.effectiveTo || 'the latest date'} under the active Platform/Category/City filters to compute a 2-day comparison.
          </div>
        ) : (() => {
          const s = lastTwoDays.summary
          const prevVal = s[twoDaySpec.prevKey]
          const curVal = s[twoDaySpec.curKey]
          const achPct = s[twoDaySpec.achKey]
          const chgPct = s[twoDaySpec.pctKey]
          const valDelta = s[twoDaySpec.deltaKey]
          const gapVal = s[twoDaySpec.gapKey]
          const secondarySummary = buildSecondaryChangeBadges(s)
          const sortedDroppingSkus = [...(lastTwoDays.topDroppingSkus || [])].sort(
            (a, b) => (a[twoDaySpec.deltaKey] ?? 0) - (b[twoDaySpec.deltaKey] ?? 0),
          )
          return (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
                <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                  <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Prev Day {twoDaySpec.shortLabel} ({lastTwoDays.prevDate})</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#f1f5f9', marginTop: 2 }}>{prevVal != null ? currency(prevVal) : 'N/A'}</div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    {twoDayMetric !== 'gmv' ? `GMV ${currency(s.prevGmv)}` : `Net ${currency(s.prevNet)}`} · {number(s.prevUnits)} units
                  </div>
                </div>
                <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                  <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Latest Day Achieved ({lastTwoDays.latestDate})</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>{curVal != null ? currency(curVal) : 'N/A'}</div>
                  <div style={{ fontSize: 11, color: achPct != null && achPct >= 100 ? '#4ade80' : '#facc15', fontWeight: 600, marginTop: 2 }}>
                    {achPct != null ? `${achPct.toFixed(1)}% of prev day` : 'Cost N/A'} · {number(s.curUnits)} units
                  </div>
                </div>
                <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                  <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Day-over-Day {twoDaySpec.shortLabel} Drop / Growth</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: valDelta == null ? '#94a3b8' : valDelta < 0 ? '#f87171' : '#4ade80', marginTop: 2 }}>
                    {chgPct != null ? `${chgPct >= 0 ? '▲ +' : '▼ '}${chgPct.toFixed(1)}%` : 'N/A'}
                  </div>
                  <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                    {valDelta != null ? `${valDelta >= 0 ? '+' : ''}${currency(valDelta)}` : '—'} · {s.unitsDelta >= 0 ? '+' : ''}{number(s.unitsDelta)} units
                  </div>
                  {secondarySummary.length > 0 && (
                    <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 3 }}>
                      {secondarySummary.map((b, idx) => (
                        <span key={b.label}>
                          {idx > 0 ? ' · ' : ''}
                          {b.label}: <strong style={{ color: b.color }}>{b.text}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                  <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Daily {twoDaySpec.shortLabel} Recovery Target</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: gapVal != null && gapVal > 0 ? '#fbbf24' : '#4ade80', marginTop: 2 }}>
                    {gapVal == null ? 'N/A' : gapVal > 0 ? `+${currency(gapVal)}` : 'On Track'}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    {s.recoveryGapUnits > 0
                      ? `Need +${number(s.recoveryGapUnits)} units/day to match ${lastTwoDays.prevDate}`
                      : `Matching/beating ${lastTwoDays.prevDate} baseline`}
                  </div>
                </div>
              </div>

              <DataTable
                columns={lastTwoDaysColumns}
                rows={lastTwoDays.channels}
                pageSize={10}
                filename={`qcommerce_last_2_days_${twoDayMetric}_recovery.csv`}
                emptyMessage="No channel data for the last 2 days."
              />

              {sortedDroppingSkus.length > 0 && (
                <details style={{ marginTop: 14, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                  <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#fca5a5' }}>
                    📉 Top {sortedDroppingSkus.length} Dropping SKUs ({lastTwoDays.prevDate} → {lastTwoDays.latestDate}) &amp; SKU Recovery Actions
                  </summary>
                  <div style={{ marginTop: 12 }}>
                    <DataTable
                      columns={droppingSku2dColumns}
                      rows={sortedDroppingSkus}
                      pageSize={10}
                      filename={`qcommerce_last_2_days_dropping_skus_${twoDayMetric}.csv`}
                      emptyMessage="No dropping SKUs between the last 2 days."
                    />
                  </div>
                </details>
              )}
            </>
          )
        })()}
      </section>

      {/* City-Wise Sales Trend, Loss-Making Cities, Offer/Discount Burn & Competitor Cost Planner */}
      <section className="recent-orders" style={{ padding: 20, marginBottom: 18 }}>
        <div className="orders-header" style={{ flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
          <div>
            <div className="orders-title">City-Wise Sales Growth, Offers/Discounts &amp; Competitor Cost Planner</div>
            <div className="chart-period">
              City sales trend ({dashboard.momentumLabel}), loss-making city root causes, offer burn vs. competitor shelf prices, and max invoice cost suggestions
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

        {trendData.length > 0 && cityTrendCities.length > 0 && (
          <div style={{ marginBottom: 18, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '14px 14px 6px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1', marginBottom: 8 }}>
              Daily City Net Sales Trend — {cityTrendMode === 'focus' ? 'Focus & Loss-Making Cities' : 'Top Revenue Cities'}
              {dashboard.isTrailingTrend && trendData.length > 1 && (
                <span style={{ marginLeft: 8, color: '#38bdf8', fontWeight: 600 }}>
                  (Trailing {trendData.length}d: {trendData[0].label} – {trendData[trendData.length - 1].label})
                </span>
              )}
            </div>
            <ResponsiveContainer width="100%" height={230}>
              <LineChart data={trendData} margin={{ top: 6, right: 14, left: 0, bottom: 0 }}>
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
                    dot={trendData.length <= 4 ? { r: 3 } : false}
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
              Sales sheet costs, inventory &amp; DOI · Target price &amp; max invoice cost aim for +5% profit over sheet invoice cost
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

      {/* Collapsible Data Health Summary */}
      <details className="recent-orders" style={{ padding: 16 }}>
        <summary style={{ color: '#cbd5e1', fontWeight: 700, cursor: 'pointer', fontSize: 13 }}>
          Data sources &amp; sync health ({sourceData.health.filter(h => h.mode === 'live').length}/{sourceData.health.length || config.sources.length} live)
        </summary>
        <div style={{ overflowX: 'auto', margin: '12px 0 8px' }}>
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
        <div style={{ color: '#94a3b8', fontSize: 12 }}>
          Spreadsheet URL, tab mappings, platform aliases, and SKU crosswalks can be edited in <strong>Settings → Q-Commerce &amp; Master PO Feeds</strong>.
        </div>
      </details>
    </div>
  )
}
