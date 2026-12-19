import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ReTooltip,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts'
import adsConfig from '../../config/adsConfig.json'
import { loadAllAdsTabs } from '../lib/ads/adsNormalize'
import {
  resolveAdsConfig,
  computeComparisonKPIs,
  buildTrendSeries,
  buildPlatformBreakdown,
  buildAdTypeBreakdown,
  buildCampaignBreakdown,
  buildKeywordBreakdown,
  computeQuickDateRange,
} from '../lib/ads/adsMetrics'
import {
  classifyCampaign,
  classifyKeyword,
  evaluateAdsAlerts,
  buildPlatformOverviewWithRca,
  buildLastTwoPeriodsAdsComparison,
  buildNovVsMtdOrganicWeekdaySummary,
} from '../lib/ads/adsInsights'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { StatCard, ChartEmpty, ProfileSection } from '../components/ui'
import AdsPlatformBudgetView from '../components/ads/AdsPlatformBudgetView'
import { AdsOverviewTables } from '../components/ads/AdsOverviewTables'
import { AdsCampaignsView, AdsAdTypesView } from '../components/ads/AdsCampaignAdTypeViews'
import {
  AdsKeywordsView,
  AdsWastedSpendView,
  AdsAlertsView,
  AdsConsultantView,
} from '../components/ads/AdsKeywordsWasteAlertsViews'
import {
  controlStyle,
  cardStyle,
  formatINR,
  formatNum,
  formatDeltaText,
  roasTone,
} from '../components/ads/adsUiUtils'

const SUB_VIEWS = [
  { id: 'overview', label: '1. Overview' },
  { id: 'platform', label: '2. Platform & Budget' },
  { id: 'campaigns', label: '3. Campaigns' },
  { id: 'adtypes', label: '5. Ad Types' },
  { id: 'keywords', label: '6. Keywords' },
  { id: 'waste', label: '7. Wasted Spend' },
  { id: 'alerts', label: '8. Alerts' },
  { id: 'consultant', label: '9. Consultant' },
]

const TREND_GRANULARITIES = [
  { id: 'auto', label: 'Auto' },
  { id: 'day', label: 'Daily' },
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' },
]

function formatWowBadge(pct, { invertGood = false, suffix = 'WoW' } = {}) {
  if (pct == null || !Number.isFinite(pct)) return null
  const sign = pct > 0 ? '+' : ''
  const good = invertGood ? pct <= 0 : pct >= 0
  return {
    text: `${pct >= 0 ? '▲' : '▼'} ${sign}${pct.toFixed(1)}%${suffix ? ` ${suffix}` : ''}`,
    color: good ? '#4ade80' : '#f87171',
  }
}

function AdsTrendTooltip({ active, payload, label, isWeekly }) {
  if (!active || !payload || payload.length === 0) return null
  const pt = payload[0]?.payload || {}
  const spendWow = formatWowBadge(pt.spendWowPct, { invertGood: true, suffix: isWeekly ? 'WoW' : 'prev' })
  const revWow = formatWowBadge(pt.revWowPct, { suffix: isWeekly ? 'WoW' : 'prev' })
  const paceRevWow = isWeekly && pt.activeDays < 7
    ? formatWowBadge(pt.paceRevWowPct, { suffix: 'pace/d' })
    : null
  const roasDiff = pt.roasWowDelta
  return (
    <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '8px 11px', fontSize: 12, color: '#f1f5f9', minWidth: 210 }}>
      <div style={{ fontWeight: 700, color: '#f8fafc', marginBottom: 4 }}>
        {label}
        {pt.weekStart && (
          <span style={{ fontWeight: 500, fontSize: 10, color: '#94a3b8', marginLeft: 6 }}>
            ({pt.minDate || pt.weekStart} → {pt.maxDate || pt.weekEnd} · {pt.activeDays}d)
          </span>
        )}
      </div>
      {pt.adRevenue != null && (
        <div style={{ color: '#4ade80', marginTop: 2 }}>
          Ad Revenue (₹): <strong>{formatINR(pt.adRevenue)}</strong>
          {revWow && <span style={{ color: revWow.color, fontSize: 10, marginLeft: 6 }}>({revWow.text})</span>}
          {paceRevWow && <div style={{ color: paceRevWow.color, fontSize: 10 }}>Daily avg: {formatINR(pt.dailyAvgAdRevenue)}/d ({paceRevWow.text})</div>}
        </div>
      )}
      {pt.roas != null && (
        <div style={{ color: '#facc15', marginTop: 2 }}>
          ROAS: <strong>{pt.roas.toFixed(2)}x</strong>
          {roasDiff != null && (
            <span style={{ color: roasDiff >= 0 ? '#4ade80' : '#f87171', fontSize: 10, marginLeft: 6 }}>
              ({roasDiff >= 0 ? '+' : ''}{roasDiff.toFixed(2)}x {isWeekly ? 'WoW' : 'prev'})
            </span>
          )}
        </div>
      )}
      <div style={{ color: '#60a5fa', marginTop: 2 }}>
        Spend (₹): <strong>{formatINR(pt.spend)}</strong>
        {spendWow && <span style={{ color: spendWow.color, fontSize: 10, marginLeft: 6 }}>({spendWow.text})</span>}
      </div>
    </div>
  )
}

export default function AdsTab({ globalPlatform = 'All', drillContext = null }) {
  const salesFeed = useSalesFeed()
  const salesRows = useMemo(() => salesFeed?.sourceData?.sales || [], [salesFeed])
  const [alertRules, setAlertRules] = useState(() => ({ ...adsConfig.alerts }))
  const cfg = useMemo(() => resolveAdsConfig({ ...adsConfig, alerts: alertRules }), [alertRules])
  const [novMtdScope, setNovMtdScope] = useState('mtd')

  const [rawRows, setRawRows] = useState([])
  const [health, setHealth] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [lastSynced, setLastSynced] = useState('')

  // Sub-view + Global filters
  const [activeView, setActiveView] = useState('overview')
  const [selectedPlatform, setSelectedPlatform] = useState('All')
  const [selectedAdType, setSelectedAdType] = useState('All')
  const [selectedCampaign, setSelectedCampaign] = useState('All')
  const [selectedBrand, setSelectedBrand] = useState('All')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [activeRange, setActiveRange] = useState('yesterday')
  const [search, setSearch] = useState('')
  const [trendGranularity, setTrendGranularity] = useState('auto')

  useEffect(() => {
    if (!rawRows.length || activeRange !== 'yesterday' || dateFrom || dateTo || drillContext?.from || drillContext?.to) return
    const { dateFrom: yFrom, dateTo: yTo } = computeQuickDateRange(rawRows, 'yesterday')
    if (yFrom && yTo) {
      setDateFrom(yFrom)
      setDateTo(yTo)
    }
  }, [rawRows, activeRange, dateFrom, dateTo, drillContext])

  useEffect(() => {
    if (!drillContext) return
    if (drillContext.from) setDateFrom(drillContext.from)
    if (drillContext.to) setDateTo(drillContext.to)
    if (drillContext.from || drillContext.to) setActiveRange('')
    if (drillContext.brand && (/instamart|swiggy/i.test(globalPlatform || '') || !globalPlatform || globalPlatform === 'All')) {
      setSelectedBrand(drillContext.brand)
    }
  }, [drillContext, globalPlatform])

  const handleSelectPlatform = useCallback((p) => {
    setSelectedPlatform(p)
    setSelectedAdType('All')
    setSelectedCampaign('All')
    setSelectedBrand(/instamart|swiggy/i.test(p || '') ? "GEM'S GOLD" : 'All')
  }, [])

  useEffect(() => {
    if (!globalPlatform || globalPlatform === 'All') {
      handleSelectPlatform('All')
    } else if (globalPlatform.toLowerCase().includes('swiggy')) {
      handleSelectPlatform('Swiggy Instamart')
    } else if (globalPlatform.toLowerCase().includes('amazon')) {
      handleSelectPlatform('Amazon Vendor')
    } else if (globalPlatform.toLowerCase().includes('blinkit')) {
      handleSelectPlatform('Blinkit')
    }
  }, [globalPlatform, handleSelectPlatform])

  const syncSheets = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const res = await loadAllAdsTabs(adsConfig)
      setRawRows(res.rows)
      setHealth(res.health)
      setLastSynced(res.timestamp)
      const errors = res.health.filter(h => h.error)
      if (errors.length === res.health.length && res.health.length > 0) {
        setLoadError('Could not load any Ads sheets — check workbook viewing permissions.')
      }
    } catch (err) {
      setLoadError(err?.message || 'Failed to load Ads tabs')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    syncSheets()
  }, [syncSheets])

  const platformScopedRows = useMemo(
    () => (
      selectedPlatform === 'All'
        ? rawRows
        : rawRows.filter(r => r.platform === selectedPlatform || r.channel_label === selectedPlatform)
    ),
    [rawRows, selectedPlatform],
  )

  const allChannelOptions = useMemo(() => {
    const channels = [...new Set(rawRows.map(r => r.channel_label || r.platform).filter(Boolean))].sort()
    const hasBothBlinkit = channels.includes('Blinkit Seller') && channels.includes('Blinkit Vendor')
    return hasBothBlinkit ? ['All', 'Blinkit', ...channels] : ['All', ...channels]
  }, [rawRows])

  const adTypeOptions = useMemo(
    () => ['All', ...[...new Set(platformScopedRows.map(r => r.ad_type_detail))].sort()],
    [platformScopedRows],
  )

  const brandOptions = useMemo(
    () => ['All', ...[...new Set(platformScopedRows.map(r => r.brand_name).filter(Boolean))].sort()],
    [platformScopedRows],
  )

  const campaignOptions = useMemo(
    () => ['All', ...[...new Set(platformScopedRows.map(r => r.campaign_name).filter(Boolean))].sort()],
    [platformScopedRows],
  )
  const keywordCampaignOptions = useMemo(
    () => ['All', ...[...new Set(platformScopedRows.filter(r => r.keyword_search_term).map(r => r.campaign_name).filter(Boolean))].sort()],
    [platformScopedRows],
  )

  const filters = useMemo(() => ({
    accountType: 'All',
    platform: selectedPlatform,
    adType: selectedAdType,
    campaign: selectedCampaign,
    brand: selectedBrand,
    dateFrom,
    dateTo,
    search,
  }), [selectedPlatform, selectedAdType, selectedCampaign, selectedBrand, dateFrom, dateTo, search])

  const kpis = useMemo(() => computeComparisonKPIs(rawRows, filters), [rawRows, filters])

  const activePlatforms = useMemo(() => buildPlatformBreakdown(kpis.activeRows), [kpis.activeRows])
  const activeAdTypes = useMemo(() => buildAdTypeBreakdown(kpis.activeRows), [kpis.activeRows])
  const activeCampaigns = useMemo(
    () => buildCampaignBreakdown(kpis.activeRows).map(c => ({ ...c, ...classifyCampaign(c, cfg) })),
    [kpis.activeRows, cfg],
  )
  const activeKeywords = useMemo(
    () => buildKeywordBreakdown(kpis.activeRows).map(k => ({ ...k, ...classifyKeyword(k, cfg) })),
    [kpis.activeRows, cfg],
  )

  const alerts = useMemo(
    () => evaluateAdsAlerts(kpis.cmpCurrent, kpis.cmpPrev, activeCampaigns, activeKeywords, alertRules, cfg),
    [kpis.cmpCurrent, kpis.cmpPrev, activeCampaigns, activeKeywords, alertRules, cfg],
  )

  const trendData = useMemo(
    () => buildTrendSeries(kpis.activeRows, { granularity: trendGranularity }),
    [kpis.activeRows, trendGranularity],
  )
  const monthlyOnlyChannelsInScope = useMemo(
    () => [...new Set(kpis.activeRows.filter(r => !r.date).map(r => r.channel_label || r.platform).filter(Boolean))],
    [kpis.activeRows],
  )

  const platformRcaRows = useMemo(
    () => buildPlatformOverviewWithRca(activePlatforms, activeCampaigns, activeKeywords, cfg),
    [activePlatforms, activeCampaigns, activeKeywords, cfg],
  )

  const twoPeriods = useMemo(
    () => buildLastTwoPeriodsAdsComparison(rawRows, filters, cfg),
    [rawRows, filters, cfg],
  )

  const brandScopedRows = useMemo(
    () => (selectedBrand && selectedBrand !== 'All'
      ? rawRows.filter(r => !r.brand_name || r.brand_name === selectedBrand)
      : rawRows),
    [rawRows, selectedBrand],
  )

  const availableMonths = useMemo(() => {
    const months = new Set()
    for (const r of rawRows) {
      const ym = r.period && /^\d{4}-\d{2}$/.test(r.period)
        ? r.period
        : (r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date.slice(0, 7) : '')
      if (ym && ym >= '2026-07') months.add(ym)
    }
    return [...months].sort((a, b) => b.localeCompare(a))
  }, [rawRows])

  const instamartCoverageNote = useMemo(() => {
    if (selectedPlatform !== 'Swiggy Instamart') return ''
    const instHealth = health.find(h => h.id === 'ads-instamart')
    const rollups = instHealth?.reconciledRollups || []
    const activeStart = filters.dateFrom || (filters.dateTo ? `${filters.dateTo.slice(0, 7)}-01` : '')
    const missingFirst = rollups.find(r =>
      r.keptDailyCount === 0 &&
      (!filters.dateFrom || r.date >= filters.dateFrom) &&
      (!filters.dateTo || r.date <= filters.dateTo)
    )
    if (!missingFirst && (!activeStart || !activeStart.endsWith('-01'))) return ''
    if (missingFirst) {
      return `Sheet coverage excludes ${missingFirst.date} (${missingFirst.date} in sheet holds ${missingFirst.prevYm} monthly rollup only — daily ${missingFirst.date} rows are not exported yet).`
    }
    return ''
  }, [selectedPlatform, health, filters.dateFrom, filters.dateTo])

  const novVsMtdSummary = useMemo(
    () => buildNovVsMtdOrganicWeekdaySummary({
      adsRows: brandScopedRows,
      salesRows,
      selectedPlatform,
      windowScope: novMtdScope,
      config: cfg,
    }),
    [brandScopedRows, salesRows, selectedPlatform, novMtdScope, cfg],
  )

  const applyQuickRange = (preset) => {
    const key = String(preset || '')
    if (/^\d{4}-\d{2}$/.test(key)) {
      const [y, mon] = key.split('-').map(Number)
      const lastDay = new Date(Date.UTC(y, mon, 0)).getUTCDate()
      setDateFrom(`${key}-01`)
      setDateTo(`${key}-${String(lastDay).padStart(2, '0')}`)
      setActiveRange(key)
      return
    }
    const { dateFrom: nextFrom, dateTo: nextTo } = computeQuickDateRange(rawRows, preset)
    setDateFrom(nextFrom)
    setDateTo(nextTo)
    setActiveRange(key)
  }

  const m = kpis.active
  const d = kpis.deltas
  const roasColor = roasTone(m.roas, cfg).color
  const activeCampaignCount = useMemo(
    () => activeCampaigns.filter(c => (c.spend ?? 0) > 0 || (c.clicks ?? 0) > 0 || (c.adRevenue ?? 0) > 0).length,
    [activeCampaigns],
  )

  const criticalAlerts = alerts.filter(a => a.severity === 'critical')
  const warningAlerts = alerts.filter(a => a.severity === 'warning')
  const bannerColor = criticalAlerts.length > 0 ? '#f87171' : warningAlerts.length > 0 ? '#facc15' : '#4ade80'

  const totalHealthRows = health.reduce((s, h) => s + h.acceptedRows, 0)
  const totalDuplicatesDropped = health.reduce((s, h) => s + h.duplicatesDropped, 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <ProfileSection />

      {/* HEADER + ATTRIBUTION SWITCH + GLOBAL FILTERS */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                📣 Quick-Commerce &amp; E-Commerce Ads Intelligence
              </h1>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 16, fontSize: 11, fontWeight: 600,
                background: isLoading ? '#f59e0b20' : '#10b98120',
                color: isLoading ? '#fbbf24' : '#10b981',
                border: `1px solid ${isLoading ? '#f59e0b50' : '#10b98150'}`,
              }}>
                {isLoading ? 'Syncing 7 Ads Tabs…' : `${totalHealthRows.toLocaleString('en-IN')} clean rows (${totalDuplicatesDropped} dups removed)`}
              </span>
            </div>
            <p style={{ margin: '5px 0 0', fontSize: 12, color: '#94a3b8' }}>
              Target ROAS: <strong style={{ color: '#4ade80' }}>{cfg.targetRoas}x</strong> · Break-even ROAS: <strong style={{ color: '#facc15' }}>{cfg.breakEvenRoas.toFixed(1)}x</strong> ({cfg.grossMarginPct}% GM)
              {lastSynced ? ` · Synced ${new Date(lastSynced).toLocaleTimeString()}` : ''}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={syncSheets}
              disabled={isLoading}
              style={{ ...controlStyle, fontWeight: 600, cursor: isLoading ? 'wait' : 'pointer', background: '#1e293b' }}
            >
              ↻ {isLoading ? 'Syncing…' : 'Refresh Ads Sheets'}
            </button>
          </div>
        </div>

        {/* ATTRIBUTION NOTICE */}
        <div style={{ marginTop: 10, padding: '7px 12px', borderRadius: 8, background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.22)', color: '#bae6fd', fontSize: 11 }}>
          <strong>Channel Attribution Note:</strong>
          {' '}<strong>Swiggy Instamart</strong> reports Daily campaign Impressions, Clicks, ATC, Orders &amp; GMV across <em>GEM&apos;S GOLD</em> and <em>GEM EDIBLE OILS PVT LIMITED</em> (use Brand filter to match individual portal accounts) · <strong>Blinkit Seller</strong> &amp; <strong>Blinkit Vendor</strong> report Daily Impressions, ATC &amp; Quantities Sold · <strong>Amazon Vendor</strong> maps <em>Campaign budget amount</em> → Total Spend &amp; <em>Total cost</em> → Ad Revenue (Monthly).
        </div>

        {loadError && (
          <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: 12 }}>
            {loadError}
          </div>
        )}

        {/* GLOBAL FILTER BAR */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 12, paddingTop: 12, borderTop: '1px solid #334155' }}>
          <input
            type="search"
            placeholder="Search campaign, keyword, placement…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ ...controlStyle, flex: 1, minWidth: 190 }}
          />
          <select aria-label="Ads platform filter" value={selectedPlatform} onChange={e => handleSelectPlatform(e.target.value)} style={controlStyle}>
            {allChannelOptions.map(p => <option key={p} value={p}>{p === 'All' ? 'All Channels' : p === 'Blinkit' ? 'All Blinkit (Seller + Vendor)' : p}</option>)}
          </select>
          <select aria-label="Ads type filter" value={selectedAdType} onChange={e => setSelectedAdType(e.target.value)} style={controlStyle}>
            {adTypeOptions.map(t => <option key={t} value={t}>{t === 'All' ? 'All Ad Types' : t}</option>)}
          </select>
          {brandOptions.length > 1 && (
            <select aria-label="Brand filter" value={selectedBrand} onChange={e => setSelectedBrand(e.target.value)} style={controlStyle}>
              {brandOptions.map(b => <option key={b} value={b}>{b === 'All' ? 'All Brands' : b}</option>)}
            </select>
          )}
          <select aria-label="Campaign filter" value={selectedCampaign} onChange={e => setSelectedCampaign(e.target.value)} style={{ ...controlStyle, maxWidth: 220 }}>
            {campaignOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Campaigns' : c}</option>)}
          </select>
          <input type="date" aria-label="Date from" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setActiveRange('') }} style={controlStyle} />
          <input type="date" aria-label="Date to" value={dateTo} onChange={e => { setDateTo(e.target.value); setActiveRange('') }} style={controlStyle} />
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {[
              { l: 'Yesterday', p: 'yesterday', title: 'Yesterday / latest completed day' },
              { l: '7d', p: '7d', title: 'Last 7 days' },
              { l: 'MTD', p: 'mtd', title: 'Month to date' },
              { l: '30d', p: '30d', title: 'Last 30 days' },
              { l: '90d', p: '90d', title: 'Last 90 days' },
              { l: 'All', p: 'all', title: 'All dates' },
            ].map(x => {
              const active = activeRange === x.p
              return (
                <button
                  key={x.l}
                  type="button"
                  title={x.title}
                  onClick={() => applyQuickRange(x.p)}
                  style={{
                    ...controlStyle,
                    cursor: 'pointer',
                    padding: '6px 9px',
                    fontSize: 11,
                    fontWeight: 700,
                    background: active ? 'rgba(59,130,246,0.22)' : controlStyle.background,
                    border: `1px solid ${active ? '#60a5fa' : '#334155'}`,
                    color: active ? '#93c5fd' : '#cbd5e1',
                  }}
                >
                  {x.l}
                </button>
              )
            })}
          </div>
        </div>

        {/* MONTH QUICK FILTER PILLS */}
        {availableMonths.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', marginRight: 2 }}>Month:</span>
            {availableMonths.map(ym => {
              const [y, mo] = ym.split('-')
              const label = new Date(Date.UTC(Number(y), Number(mo) - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
              const active = activeRange === ym || (dateFrom && dateTo && dateFrom.startsWith(ym) && dateTo.startsWith(ym) && dateFrom.endsWith('-01'))
              return (
                <button
                  key={ym}
                  type="button"
                  onClick={() => applyQuickRange(ym)}
                  style={{
                    ...controlStyle,
                    cursor: 'pointer',
                    padding: '4px 9px',
                    fontSize: 11,
                    fontWeight: 700,
                    background: active ? 'rgba(16,185,129,0.18)' : '#0f172a',
                    border: `1px solid ${active ? '#34d399' : '#334155'}`,
                    color: active ? '#6ee7b7' : '#cbd5e1',
                  }}
                >
                  {label}
                </button>
              )
            })}
            {instamartCoverageNote && (
              <span style={{ fontSize: 11, color: '#fbbf24', marginLeft: 6 }}>
                ⓘ {instamartCoverageNote}
              </span>
            )}
          </div>
        )}

        {/* PLATFORM QUICK FILTER PILLS */}
        {allChannelOptions.length > 1 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', marginRight: 2 }}>Platform Filter:</span>
            {allChannelOptions.map(p => {
              const active = selectedPlatform === p
              const label = p === 'All' ? 'All Channels' : p === 'Blinkit' ? 'Blinkit (All)' : p
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleSelectPlatform(p)}
                  style={{
                    padding: '4px 11px',
                    borderRadius: 14,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: `1px solid ${active ? '#60a5fa' : '#334155'}`,
                    background: active ? 'rgba(59,130,246,0.22)' : '#0f172a',
                    color: active ? '#93c5fd' : '#cbd5e1',
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}

        {/* SUB-VIEW TABS */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12, paddingTop: 12, borderTop: '1px solid #334155' }}>
          {SUB_VIEWS.map(v => {
            const active = activeView === v.id
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setActiveView(v.id)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 16,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                  background: active ? 'rgba(56,189,248,0.18)' : '#0f172a',
                  color: active ? '#38bdf8' : '#94a3b8',
                }}
              >
                {v.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* TOP ALERT BANNER */}
      {!isLoading && (
        <div style={{ background: `${bannerColor}14`, border: `1px solid ${bannerColor}44`, borderRadius: 10, padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ fontSize: 12, color: '#f1f5f9' }}>
            <strong style={{ color: bannerColor }}>
              {criticalAlerts.length > 0
                ? `🚨 ${criticalAlerts.length} Critical`
                : warningAlerts.length > 0
                  ? `⚠️ ${warningAlerts.length} Warning`
                  : '✅ Healthy'}
            </strong>
            {' — '}
            <span style={{ color: '#cbd5e1' }}>{alerts[0]?.title}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 11, color: '#94a3b8' }}>
              Comparison: {kpis.window.curStart || '—'} → {kpis.window.curEnd || '—'}
            </span>
            <button type="button" onClick={() => setActiveView('alerts')} style={{ background: 'transparent', border: '1px solid #334155', color: '#38bdf8', borderRadius: 6, padding: '3px 9px', fontSize: 11, cursor: 'pointer' }}>
              View Alerts ({alerts.length}) →
            </button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div style={{ ...cardStyle, padding: 36, textAlign: 'center', color: '#94a3b8' }}>
          Loading &amp; normalizing all 7 Google Sheet Ads tabs…
        </div>
      ) : kpis.activeRows.length === 0 ? (
        <div style={{ ...cardStyle, padding: 36, textAlign: 'center', color: '#94a3b8' }}>
          No Ads records match your current filters. Click <strong>All</strong> in the date range or switch channels.
        </div>
      ) : (
        <>
          {/* VIEW 1: OVERVIEW */}
          {activeView === 'overview' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <StatCard
                  label="Total Ad Spend"
                  icon="💸"
                  color="#3b82f6"
                  value={formatINR(m.spend, { compact: true })}
                  change={`Rev-tracked: ${formatINR(m.attributedSpend, { compact: true })} · ${formatDeltaText(d.spend, 'prev', true)}`}
                />
                <StatCard
                  label="Ad Revenue (Attributed)"
                  icon="💰"
                  color="#10b981"
                  value={formatINR(m.adRevenue, { compact: true })}
                  change={formatDeltaText(d.adRevenue, 'vs prior period')}
                />
                <StatCard
                  label={`Measured ROAS (Target ${cfg.targetRoas}x)`}
                  icon="🎯"
                  color={roasColor}
                  value={m.roas != null ? `${m.roas.toFixed(2)}x` : 'N/A'}
                  valueColor={roasColor}
                  change={`${m.roas != null && m.roas >= cfg.targetRoas ? 'Above Target' : m.roas != null && m.roas >= cfg.breakEvenRoas ? 'Above Break-Even' : m.roas != null ? 'Below Break-Even' : 'Spend/Clicks only'} · ${formatDeltaText(d.roas, 'prev')}`}
                />
                <StatCard
                  label="ACOS"
                  icon="📉"
                  color="#eab308"
                  value={m.acos != null ? `${m.acos.toFixed(1)}%` : 'N/A'}
                  change={formatDeltaText(d.acos, 'vs prior period', true)}
                />
                <StatCard
                  label={
                    m.orders != null && m.units != null
                      ? 'Orders + Units Sold'
                      : m.orders != null
                        ? 'Orders (Instamart)'
                        : m.units != null
                          ? 'Units Sold (Blinkit)'
                          : m.clicks != null
                            ? 'Total Clicks'
                            : 'Orders / Units'
                  }
                  icon="🛒"
                  color="#8b5cf6"
                  value={
                    (m.orders != null || m.units != null)
                      ? formatNum((m.orders ?? 0) + (m.units ?? 0))
                      : (m.clicks != null ? formatNum(m.clicks) : 'N/A')
                  }
                  change={
                    (m.orders != null || m.units != null)
                      ? `${m.orders != null ? `Ord: ${formatNum(m.orders)}` : ''}${m.orders != null && m.units != null ? ' · ' : ''}${m.units != null ? `Units: ${formatNum(m.units)}` : ''} · ${formatDeltaText(d.orders, 'prev')}`
                      : (m.clicks != null ? `Orders/Units N/A in sheet · ${formatDeltaText(d.clicks, 'prev')}` : 'No volume metrics in selected sheet')
                  }
                />
                <StatCard
                  label={m.ctr != null ? `CTR (${m.ctrFromSheet ? 'Sheet Avg' : 'Clicks / Impr'})` : m.atcRate != null ? 'ATC Rate (Blinkit)' : 'CTR / ATC Rate'}
                  icon="👆"
                  color="#06b6d4"
                  value={m.ctr != null ? `${m.ctr.toFixed(2)}%` : (m.atcRate != null ? `${m.atcRate.toFixed(2)}%` : 'N/A')}
                  change={
                    m.ctr != null
                      ? `Clicks: ${formatNum(m.clicks)} · ${formatDeltaText(d.ctr, 'prev')}`
                      : m.atcRate != null
                        ? `ATC: ${formatNum(m.addToCarts)} (Clicks N/A on Blinkit)`
                        : 'CTR & ATC absent in selected rows'
                  }
                />
                <StatCard
                  label={m.cpc != null ? 'CPC' : m.cpm != null ? 'CPM (Blinkit)' : 'CPC / CPM'}
                  icon="⚡"
                  color="#f97316"
                  value={m.cpc != null ? `₹${m.cpc.toFixed(2)}` : (m.cpm != null ? `₹${Math.round(m.cpm)}` : 'N/A')}
                  change={
                    m.cpc != null
                      ? `${formatDeltaText(d.cpc, 'prev', true)} · ${m.impressions != null ? `Impr: ${formatNum(m.impressions)}` : `Clicks: ${formatNum(m.clicks)}`}`
                      : `Impr: ${formatNum(m.impressions)}`
                  }
                />
                {(() => {
                  const portalCvr = (m.orders != null && m.impressions > 0)
                    ? (m.orders / m.impressions) * 100
                    : null
                  const usePortalCvr = selectedPlatform === 'Swiggy Instamart' && portalCvr != null
                  return (
                    <StatCard
                      label={usePortalCvr ? 'CVR (Orders / Impr)' : m.cvr != null ? 'Conversion Rate' : m.unitPerImprPct != null ? 'Unit / Impr Rate' : m.revPerClick != null ? 'Revenue / Click (EPC)' : 'Conversion Rate'}
                      icon="🔄"
                      color="#ec4899"
                      value={
                        usePortalCvr
                          ? `${portalCvr.toFixed(2)}%`
                          : m.cvr != null
                            ? `${m.cvr.toFixed(2)}%`
                            : m.unitPerImprPct != null
                              ? `${m.unitPerImprPct.toFixed(2)}%`
                              : m.revPerClick != null
                                ? formatINR(m.revPerClick)
                                : 'N/A'
                      }
                      change={
                        usePortalCvr
                          ? `Orders ÷ Impr (Portal CVR)${m.cvr != null ? ` · Click CVR ${m.cvr.toFixed(2)}%` : ''}`
                          : m.cvr != null
                            ? `Orders / Clicks${portalCvr != null ? ` · Impr CVR ${portalCvr.toFixed(2)}%` : ''} · ${formatDeltaText(d.cvr, 'prev')}`
                            : m.unitPerImprPct != null
                              ? `Units / Impr · ${formatDeltaText(d.cvr, 'prev')}`
                              : m.revPerClick != null
                                ? `Ad Rev ÷ Clicks (Orders N/A) · ${formatDeltaText(d.revPerClick, 'prev')}`
                                : 'Orders/Units N/A in selected sheet'
                      }
                    />
                  )
                })()}
                <StatCard
                  label={m.cpa != null ? 'CPA (Spend / Order)' : m.costPerUnit != null ? 'Cost / Unit Sold' : 'Active Campaigns'}
                  icon="🧾"
                  color="#14b8a6"
                  value={
                    m.cpa != null
                      ? formatINR(m.cpa)
                      : m.costPerUnit != null
                        ? formatINR(m.costPerUnit)
                        : `${activeCampaignCount} / ${activeCampaigns.length}`
                  }
                  change={
                    (m.cpa != null || m.costPerUnit != null)
                      ? (m.aov != null ? `AOV (${m.aovBasis}): ${formatINR(m.aov)} · ${formatDeltaText(d.cpa, 'prev', true)}` : formatDeltaText(d.cpa, 'prev', true))
                      : 'With spend/clicks · Orders/Units N/A in sheet'
                  }
                />
              </div>

              <div style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    Spend vs Ad Revenue &amp; ROAS Trend (Target = {cfg.targetRoas}x · Break-Even = {cfg.breakEvenRoas.toFixed(1)}x)
                  </h3>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {TREND_GRANULARITIES.map(g => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => setTrendGranularity(g.id)}
                        style={{
                          ...controlStyle,
                          padding: '4px 10px',
                          fontSize: 11,
                          cursor: 'pointer',
                          borderColor: trendGranularity === g.id ? '#38bdf8' : '#334155',
                          color: trendGranularity === g.id ? '#38bdf8' : '#94a3b8',
                        }}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
                {trendGranularity === 'week' && monthlyOnlyChannelsInScope.length > 0 && (
                  <div style={{ marginBottom: 10, padding: '6px 10px', borderRadius: 8, background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.22)', color: '#bae6fd', fontSize: 11 }}>
                    Weekly view buckets daily <code>Date</code> rows (Mon–Sun) with Week-on-Week (WoW) % deltas. Monthly-only channels ({monthlyOnlyChannelsInScope.join(', ')}) are included under <strong>Monthly</strong>.
                  </div>
                )}
                {trendData.length === 0 ? (
                  <ChartEmpty
                    icon="📈"
                    message={
                      trendGranularity === 'week'
                        ? 'Weekly trend requires daily Date rows (switch to Monthly for Swiggy Instamart / Amazon Vendor)'
                        : 'No trend points for selected filter'
                    }
                  />
                ) : (
                  <>
                    <div style={{ height: 300 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={trendData} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                          <XAxis dataKey="period" stroke="#94a3b8" fontSize={11} />
                          <YAxis yAxisId="left" stroke="#94a3b8" fontSize={11} tickFormatter={v => formatINR(v, { compact: true })} />
                          <YAxis yAxisId="right" orientation="right" stroke="#facc15" fontSize={11} tickFormatter={v => `${v}x`} />
                          <ReTooltip content={<AdsTrendTooltip isWeekly={trendGranularity === 'week'} />} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <ReferenceLine yAxisId="right" y={cfg.targetRoas} stroke="#4ade80" strokeDasharray="4 4" label={{ value: `Target ${cfg.targetRoas}x`, fill: '#4ade80', fontSize: 10, position: 'right' }} />
                          <ReferenceLine yAxisId="right" y={cfg.breakEvenRoas} stroke="#f87171" strokeDasharray="2 3" />
                          <Bar yAxisId="left" dataKey="spend" name="Spend (₹)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                          <Bar yAxisId="left" dataKey="adRevenue" name="Ad Revenue (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                          <Line yAxisId="right" type="monotone" dataKey="roas" name="ROAS" stroke="#facc15" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>

                    {trendGranularity === 'week' && (() => {
                      const latestWk = trendData[trendData.length - 1]
                      const prevWk = trendData.length >= 2 ? trendData[trendData.length - 2] : null
                      const spendWow = formatWowBadge(latestWk?.spendWowPct, { invertGood: true })
                      const revWow = formatWowBadge(latestWk?.revWowPct)
                      const paceRevWow = latestWk?.activeDays < 7 ? formatWowBadge(latestWk?.paceRevWowPct, { suffix: 'pace/d' }) : null
                      const convWow = formatWowBadge(latestWk?.convWowPct)
                      return (
                        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {prevWk && (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 10 }}>
                              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '9px 12px' }}>
                                <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>Latest Week Spend ({latestWk.period} · {latestWk.activeDays}d)</div>
                                <div style={{ fontSize: 16, fontWeight: 800, color: '#60a5fa', marginTop: 2 }}>{formatINR(latestWk.spend)}</div>
                                <div style={{ fontSize: 11, marginTop: 2, color: spendWow ? spendWow.color : '#94a3b8' }}>
                                  {spendWow ? spendWow.text : '—'} vs {prevWk.period} ({formatINR(prevWk.spend)})
                                </div>
                              </div>
                              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '9px 12px' }}>
                                <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>Latest Week Ad Revenue</div>
                                <div style={{ fontSize: 16, fontWeight: 800, color: '#4ade80', marginTop: 2 }}>{formatINR(latestWk.adRevenue)}</div>
                                <div style={{ fontSize: 11, marginTop: 2, color: revWow ? revWow.color : '#94a3b8' }}>
                                  {revWow ? revWow.text : '—'} vs {prevWk.period} ({formatINR(prevWk.adRevenue)})
                                  {paceRevWow && <span style={{ color: paceRevWow.color }}> · {paceRevWow.text}</span>}
                                </div>
                              </div>
                              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '9px 12px' }}>
                                <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>Latest Week ROAS (WoW)</div>
                                <div style={{ fontSize: 16, fontWeight: 800, color: roasTone(latestWk.roas, cfg).color, marginTop: 2 }}>
                                  {latestWk.roas != null ? `${latestWk.roas.toFixed(2)}x` : 'N/A'}
                                </div>
                                <div style={{ fontSize: 11, marginTop: 2, color: latestWk.roasWowDelta == null ? '#94a3b8' : latestWk.roasWowDelta >= 0 ? '#4ade80' : '#f87171' }}>
                                  {latestWk.roasWowDelta != null ? `${latestWk.roasWowDelta >= 0 ? '+' : ''}${latestWk.roasWowDelta.toFixed(2)}x WoW` : '—'} vs {prevWk.roas != null ? `${prevWk.roas.toFixed(2)}x` : 'N/A'}
                                </div>
                              </div>
                              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '9px 12px' }}>
                                <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 600 }}>Orders / Units Sold (WoW)</div>
                                <div style={{ fontSize: 16, fontWeight: 800, color: '#c084fc', marginTop: 2 }}>{formatNum(latestWk.ordersOrUnits)}</div>
                                <div style={{ fontSize: 11, marginTop: 2, color: convWow ? convWow.color : '#94a3b8' }}>
                                  {convWow ? convWow.text : '—'} vs {prevWk.period} ({formatNum(prevWk.ordersOrUnits)})
                                </div>
                              </div>
                            </div>
                          )}

                          <div className="table-scroll">
                            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                              <thead>
                                <tr style={{ color: '#94a3b8' }}>
                                  <th style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Week (Mon–Sun)</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Days</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Spend</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Spend WoW</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Ad Revenue</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Rev WoW</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Rev / Day (Pace)</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>ROAS</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>ROAS WoW</th>
                                  <th style={{ textAlign: 'right', padding: '6px 8px', borderBottom: '1px solid #334155' }}>Units / Ord</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[...trendData].reverse().map(w => {
                                  const sBadge = formatWowBadge(w.spendWowPct, { invertGood: true, suffix: '' })
                                  const rBadge = formatWowBadge(w.revWowPct, { suffix: '' })
                                  const pBadge = w.activeDays < 7 ? formatWowBadge(w.paceRevWowPct, { suffix: '/d' }) : null
                                  return (
                                    <tr key={w.weekStart || w.period}>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', fontWeight: 700, color: '#f1f5f9', whiteSpace: 'nowrap' }}>
                                        {w.period}
                                        <div style={{ fontSize: 10, fontWeight: 400, color: '#64748b' }}>{w.minDate || w.weekStart} → {w.maxDate || w.weekEnd}</div>
                                      </td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: w.activeDays < 7 ? '#facc15' : '#94a3b8' }}>{w.activeDays}d</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: '#60a5fa', fontWeight: 600 }}>{formatINR(w.spend)}</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: sBadge ? sBadge.color : '#64748b', fontWeight: 600 }}>{sBadge ? sBadge.text : '—'}</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: '#4ade80', fontWeight: 700 }}>{formatINR(w.adRevenue)}</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: rBadge ? rBadge.color : '#64748b', fontWeight: 700 }}>{rBadge ? rBadge.text : '—'}</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: '#cbd5e1' }}>
                                        {formatINR(w.dailyAvgAdRevenue)}/d
                                        {pBadge && <div style={{ fontSize: 10, color: pBadge.color }}>{pBadge.text}</div>}
                                      </td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', fontWeight: 700, color: roasTone(w.roas, cfg).color }}>{w.roas != null ? `${w.roas.toFixed(2)}x` : 'N/A'}</td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', fontWeight: 600, color: w.roasWowDelta == null ? '#64748b' : w.roasWowDelta >= 0 ? '#4ade80' : '#f87171' }}>
                                        {w.roasWowDelta != null ? `${w.roasWowDelta >= 0 ? '+' : ''}${w.roasWowDelta.toFixed(2)}x` : '—'}
                                      </td>
                                      <td style={{ padding: '6px 8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: '#e2e8f0' }}>{formatNum(w.ordersOrUnits)}</td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )
                    })()}
                  </>
                )}
              </div>

              <AdsOverviewTables
                platformRcaRows={platformRcaRows}
                twoPeriods={twoPeriods}
                novVsMtdSummary={novVsMtdSummary}
                novMtdScope={novMtdScope}
                onChangeNovMtdScope={setNovMtdScope}
                selectedPlatform={selectedPlatform}
                cfg={cfg}
              />

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
                <div style={cardStyle}>
                  <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    Spend vs Attributed Revenue Across Platforms
                  </h3>
                  {activePlatforms.length === 0 ? (
                    <ChartEmpty icon="📊" message="No platform spend data" />
                  ) : (
                    <div style={{ height: 250 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={activePlatforms} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                          <XAxis dataKey="key" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => formatINR(v, { compact: true })} />
                          <ReTooltip
                            contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
                            formatter={(v, n) => [v != null ? formatINR(v) : 'N/A', n]}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="spend" name="Spend (₹)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="adRevenue" name="Ad Revenue (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div style={cardStyle}>
                  <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    ROAS by Platform (Target = {cfg.targetRoas}x · Break-Even = {cfg.breakEvenRoas.toFixed(1)}x)
                  </h3>
                  {activePlatforms.every(p => p.roas == null) ? (
                    <ChartEmpty icon="🎯" message="Amazon Vendor reports Spend & Clicks only (no attributed Ad Revenue column)" />
                  ) : (
                    <div style={{ height: 250 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={activePlatforms.filter(p => p.roas != null)} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                          <XAxis dataKey="key" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `${v}x`} />
                          <ReTooltip
                            contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
                            formatter={v => [`${Number(v).toFixed(2)}x`, 'ROAS']}
                          />
                          <ReferenceLine y={cfg.targetRoas} stroke="#4ade80" strokeDasharray="4 4" />
                          <ReferenceLine y={cfg.breakEvenRoas} stroke="#f87171" strokeDasharray="2 3" />
                          <Bar dataKey="roas" name="ROAS" radius={[4, 4, 0, 0]}>
                            {activePlatforms.filter(p => p.roas != null).map((p, idx) => (
                              <Cell key={idx} fill={roasTone(p.roas, cfg).color} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {activeView === 'platform' && <AdsPlatformBudgetView platforms={activePlatforms} cfg={cfg} />}
          {activeView === 'campaigns' && <AdsCampaignsView campaigns={activeCampaigns} filteredRawRows={kpis.activeRows} cfg={cfg} />}
          {activeView === 'adtypes' && <AdsAdTypesView adTypes={activeAdTypes} cfg={cfg} />}
          {activeView === 'keywords' && (
            <AdsKeywordsView
              keywords={activeKeywords}
              cfg={cfg}
              selectedPlatform={selectedPlatform}
              onSelectPlatform={handleSelectPlatform}
              platformOptions={allChannelOptions}
              selectedCampaign={selectedCampaign}
              onSelectCampaign={setSelectedCampaign}
              campaignOptions={keywordCampaignOptions}
            />
          )}
          {activeView === 'waste' && <AdsWastedSpendView campaigns={activeCampaigns} keywords={activeKeywords} platforms={activePlatforms} cfg={cfg} />}
          {activeView === 'alerts' && (
            <AdsAlertsView
              alerts={alerts}
              alertRules={alertRules}
              setAlertRules={setAlertRules}
              onResetRules={() => setAlertRules({ ...adsConfig.alerts })}
            />
          )}
          {activeView === 'consultant' && (
            <AdsConsultantView
              kpis={kpis}
              platforms={activePlatforms}
              campaigns={activeCampaigns}
              keywords={activeKeywords}
              cfg={cfg}
            />
          )}
        </>
      )}

      {/* DATA HEALTH PANEL */}
      <details style={{ ...cardStyle, padding: 16 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, color: '#38bdf8' }}>
          🩺 Ads Data Health Panel ({health.length} source tabs · {totalHealthRows.toLocaleString('en-IN')} accepted rows · {totalDuplicatesDropped} exact duplicates dropped)
        </summary>
        <div className="table-scroll" style={{ marginTop: 12 }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Source Sheet</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Channel · Side</th>
                <th style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid #334155' }}>Raw Rows</th>
                <th style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid #334155' }}>Exact Dups Dropped</th>
                <th style={{ textAlign: 'right', padding: 8, borderBottom: '1px solid #334155' }}>Clean Rows</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Period Range</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Parsing Warnings</th>
              </tr>
            </thead>
            <tbody>
              {health.map(h => (
                <tr key={h.id}>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', fontWeight: 600, color: '#f1f5f9' }}>{h.source_sheet}</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', color: '#94a3b8' }}>{h.platform} ({h.account_type})</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', textAlign: 'right' }}>{h.rawRows.toLocaleString('en-IN')}</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', textAlign: 'right', color: h.duplicatesDropped > 0 ? '#fbbf24' : '#64748b' }}>{h.duplicatesDropped}</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', textAlign: 'right', fontWeight: 700, color: '#4ade80' }}>{h.acceptedRows.toLocaleString('en-IN')}</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', color: '#cbd5e1' }}>{h.earliestPeriod || '—'} → {h.latestPeriod || '—'}</td>
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', color: h.error ? '#f87171' : '#94a3b8', fontSize: 11 }}>
                    {h.error || (h.warnings.length ? h.warnings.join(' · ') : 'Clean')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}
