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
} from '../lib/ads/adsMetrics'
import {
  classifyCampaign,
  classifyKeyword,
  evaluateAdsAlerts,
} from '../lib/ads/adsInsights'
import { StatCard, ChartEmpty, ProfileSection } from '../components/ui'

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

const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  padding: '7px 10px',
  color: '#f1f5f9',
  fontSize: 12,
}

export function formatINR(val, { compact = false } = {}) {
  if (val == null || !Number.isFinite(val)) return '—'
  const abs = Math.abs(val)
  const sign = val < 0 ? '-' : ''
  if (compact) {
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`
}

function formatNum(val, decimals = 0) {
  if (val == null || !Number.isFinite(val)) return '—'
  if (decimals > 0) return Number(val).toFixed(decimals)
  return Math.round(val).toLocaleString('en-IN')
}

function formatDeltaText(deltaPct, label = 'vs prev', invertGood = false) {
  if (deltaPct == null || !Number.isFinite(deltaPct)) return `${label}: No prior data`
  const sign = deltaPct > 0 ? '+' : ''
  const good = invertGood ? deltaPct <= 0 : deltaPct >= 0
  return `${good ? '▲' : '▼'} ${sign}${deltaPct.toFixed(1)}% ${label}`
}

export default function AdsTab({ globalPlatform = 'All' }) {
  const cfg = useMemo(() => resolveAdsConfig(adsConfig), [])
  const [rawRows, setRawRows] = useState([])
  const [health, setHealth] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [lastSynced, setLastSynced] = useState('')

  // Sub-view + Global filters
  const [activeView, setActiveView] = useState('overview')
  const [accountType, setAccountType] = useState(cfg.defaultAccountType || 'Seller')
  const [selectedPlatform, setSelectedPlatform] = useState('All')
  const [selectedAdType, setSelectedAdType] = useState('All')
  const [selectedCampaign, setSelectedCampaign] = useState('All')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')
  const [trendGranularity, setTrendGranularity] = useState('auto')

  useEffect(() => {
    if (!globalPlatform || globalPlatform === 'All') {
      setSelectedPlatform('All')
    } else if (globalPlatform.toLowerCase().includes('swiggy')) {
      setSelectedPlatform('Swiggy Instamart')
    } else if (globalPlatform.toLowerCase().includes('amazon')) {
      setSelectedPlatform('Amazon')
      setAccountType('Vendor')
    } else if (globalPlatform.toLowerCase().includes('blinkit')) {
      setSelectedPlatform('Blinkit')
    }
  }, [globalPlatform])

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

  // Dimension dropdown options scoped to selected Account Type
  const accountScopedRows = useMemo(
    () => (accountType === 'All' ? rawRows : rawRows.filter(r => r.account_type === accountType)),
    [rawRows, accountType],
  )

  const platformOptions = useMemo(
    () => ['All', ...[...new Set(accountScopedRows.map(r => r.platform))].sort()],
    [accountScopedRows],
  )
  const adTypeOptions = useMemo(
    () => ['All', ...[...new Set(accountScopedRows.map(r => r.ad_type_detail))].sort()],
    [accountScopedRows],
  )
  const campaignOptions = useMemo(
    () => ['All', ...[...new Set(accountScopedRows.map(r => r.campaign_name).filter(Boolean))].sort()],
    [accountScopedRows],
  )

  const filters = useMemo(() => ({
    accountType,
    platform: selectedPlatform,
    adType: selectedAdType,
    campaign: selectedCampaign,
    dateFrom,
    dateTo,
    search,
  }), [accountType, selectedPlatform, selectedAdType, selectedCampaign, dateFrom, dateTo, search])

  const kpis = useMemo(() => computeComparisonKPIs(rawRows, filters), [rawRows, filters])

  const activePlatforms = useMemo(() => buildPlatformBreakdown(kpis.activeRows), [kpis.activeRows])
  const _activeAdTypes = useMemo(() => buildAdTypeBreakdown(kpis.activeRows), [kpis.activeRows])
  const activeCampaigns = useMemo(
    () => buildCampaignBreakdown(kpis.activeRows).map(c => ({ ...c, ...classifyCampaign(c, cfg) })),
    [kpis.activeRows, cfg],
  )
  const activeKeywords = useMemo(
    () => buildKeywordBreakdown(kpis.activeRows).map(k => ({ ...k, ...classifyKeyword(k, cfg) })),
    [kpis.activeRows, cfg],
  )
  void _activeAdTypes

  const alerts = useMemo(
    () => evaluateAdsAlerts(kpis.cmpCurrent, kpis.cmpPrev, activeCampaigns, activeKeywords, {}, cfg),
    [kpis.cmpCurrent, kpis.cmpPrev, activeCampaigns, activeKeywords, cfg],
  )

  const trendData = useMemo(
    () => buildTrendSeries(kpis.activeRows, { granularity: trendGranularity }),
    [kpis.activeRows, trendGranularity],
  )

  const applyQuickRange = (days) => {
    if (!days) {
      setDateFrom('')
      setDateTo('')
      return
    }
    const maxIso = rawRows.reduce((m, r) => (r.date && r.date > m ? r.date : m), '')
    if (!maxIso) return
    const [y, m, d] = maxIso.split('-').map(Number)
    const start = new Date(Date.UTC(y, m - 1, d - (days - 1))).toISOString().slice(0, 10)
    setDateFrom(start)
    setDateTo(maxIso)
  }

  const m = kpis.active
  const d = kpis.deltas
  const roasColor = m.roas == null
    ? '#94a3b8'
    : m.roas >= cfg.targetRoas
      ? '#4ade80'
      : m.roas >= cfg.breakEvenRoas
        ? '#facc15'
        : '#f87171'

  const criticalAlerts = alerts.filter(a => a.severity === 'critical')
  const warningAlerts = alerts.filter(a => a.severity === 'warning')
  const bannerColor = criticalAlerts.length > 0 ? '#f87171' : warningAlerts.length > 0 ? '#facc15' : '#4ade80'

  const totalHealthRows = health.reduce((s, h) => s + h.acceptedRows, 0)
  const totalDuplicatesDropped = health.reduce((s, h) => s + h.duplicatesDropped, 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <ProfileSection />

      {/* HEADER + SELLER/VENDOR SWITCH + GLOBAL FILTERS */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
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
            {/* Seller / Vendor / All Attribution Switch */}
            <div style={{ display: 'inline-flex', background: '#0f172a', borderRadius: 8, border: '1px solid #334155', padding: 3 }}>
              {['Seller', 'Vendor', 'All'].map(opt => {
                const active = accountType === opt
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      setAccountType(opt)
                      setSelectedPlatform('All')
                      setSelectedAdType('All')
                      setSelectedCampaign('All')
                    }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 6,
                      border: 'none',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: active ? '#3b82f6' : 'transparent',
                      color: active ? '#fff' : '#94a3b8',
                    }}
                  >
                    {opt === 'All' ? 'All Accounts' : `${opt} Side`}
                  </button>
                )
              })}
            </div>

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
          <strong>Attribution Note:</strong> Viewing <strong>{accountType === 'All' ? 'Seller + Vendor Combined' : `${accountType} Only`}</strong>.
          Seller &amp; Vendor accounts are separated by default because attribution windows &amp; columns differ (Instamart reports Monthly 7d/14d Orders &amp; GMV; Blinkit reports Daily ATC, Quantities Sold &amp; Direct/Indirect Sales without Clicks; Amazon Vendor reports Monthly Spend &amp; Clicks without Revenue).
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
          <select aria-label="Ads platform filter" value={selectedPlatform} onChange={e => setSelectedPlatform(e.target.value)} style={controlStyle}>
            {platformOptions.map(p => <option key={p} value={p}>{p === 'All' ? 'All Platforms' : p}</option>)}
          </select>
          <select aria-label="Ads type filter" value={selectedAdType} onChange={e => setSelectedAdType(e.target.value)} style={controlStyle}>
            {adTypeOptions.map(t => <option key={t} value={t}>{t === 'All' ? 'All Ad Types' : t}</option>)}
          </select>
          <select aria-label="Campaign filter" value={selectedCampaign} onChange={e => setSelectedCampaign(e.target.value)} style={{ ...controlStyle, maxWidth: 220 }}>
            {campaignOptions.map(c => <option key={c} value={c}>{c === 'All' ? 'All Campaigns' : c}</option>)}
          </select>
          <input type="date" aria-label="Date from" value={dateFrom} onChange={e => setDateFrom(e.target.value)} style={controlStyle} />
          <input type="date" aria-label="Date to" value={dateTo} onChange={e => setDateTo(e.target.value)} style={controlStyle} />
          <div style={{ display: 'flex', gap: 4 }}>
            {[{ l: '30d', d: 30 }, { l: '90d', d: 90 }, { l: 'All', d: 0 }].map(x => (
              <button
                key={x.l}
                type="button"
                onClick={() => applyQuickRange(x.d)}
                style={{ ...controlStyle, cursor: 'pointer', padding: '6px 9px', fontSize: 11, fontWeight: 600 }}
              >
                {x.l}
              </button>
            ))}
          </div>
        </div>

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
                ? `🚨 ${criticalAlerts.length} Critical Alert(s)`
                : warningAlerts.length > 0
                  ? `⚠️ ${warningAlerts.length} Warning Alert(s)`
                  : '✅ All Monitored Rules Healthy'}
            </strong>
            {' — '}
            <span style={{ color: '#cbd5e1' }}>{alerts[0]?.title}</span>
          </div>
          <span style={{ fontSize: 11, color: '#94a3b8' }}>
            Comparison period: {kpis.window.curStart || '—'} → {kpis.window.curEnd || '—'} vs {kpis.window.prevStart || '—'} → {kpis.window.prevEnd || '—'}
          </span>
        </div>
      )}

      {/* VIEW 1: OVERVIEW */}
      {activeView === 'overview' && (
        <>
          {isLoading ? (
            <div style={{ background: '#1e293b', borderRadius: 12, padding: 36, textAlign: 'center', color: '#94a3b8', border: '1px solid #334155' }}>
              Loading &amp; normalizing all 7 Google Sheet Ads tabs…
            </div>
          ) : kpis.activeRows.length === 0 ? (
            <div style={{ background: '#1e293b', borderRadius: 12, padding: 36, textAlign: 'center', color: '#94a3b8', border: '1px solid #334155' }}>
              No Ads records match your current filters. Clear date range or switch to <strong>All Accounts</strong>.
            </div>
          ) : (
            <>
              {/* 9 OVERVIEW KPI CARDS */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <StatCard
                  label="Total Ad Spend"
                  icon="💸"
                  color="#3b82f6"
                  value={formatINR(m.spend, { compact: true })}
                  change={formatDeltaText(d.spend, 'vs prior period', true)}
                />
                <StatCard
                  label="Ad Revenue (Attributed)"
                  icon="💰"
                  color="#10b981"
                  value={formatINR(m.adRevenue, { compact: true })}
                  change={formatDeltaText(d.adRevenue, 'vs prior period')}
                />
                <StatCard
                  label={`ROAS (Target ${cfg.targetRoas}x)`}
                  icon="🎯"
                  color={roasColor}
                  value={m.roas != null ? `${m.roas.toFixed(2)}x` : 'N/A'}
                  valueColor={roasColor}
                  change={`${m.roas != null && m.roas >= cfg.targetRoas ? 'Above Target' : m.roas != null && m.roas >= cfg.breakEvenRoas ? 'Above Break-Even (<5x)' : m.roas != null ? 'Below Break-Even' : 'No Revenue Col'} · ${formatDeltaText(d.roas, 'prev')}`}
                />
                <StatCard
                  label="ACOS"
                  icon="📉"
                  color="#eab308"
                  value={m.acos != null ? `${m.acos.toFixed(1)}%` : 'N/A'}
                  change={formatDeltaText(d.acos, 'vs prior period', true)}
                />
                <StatCard
                  label={m.orders != null && m.units != null ? 'Orders + Units Sold' : m.orders != null ? 'Orders' : 'Units Sold (Blinkit)'}
                  icon="🛒"
                  color="#8b5cf6"
                  value={formatNum((m.orders ?? 0) + (m.units ?? 0))}
                  change={`${m.orders != null ? `Ord: ${formatNum(m.orders)}` : ''}${m.orders != null && m.units != null ? ' · ' : ''}${m.units != null ? `Units: ${formatNum(m.units)}` : ''} · ${formatDeltaText(d.orders, 'prev')}`}
                />
                <StatCard
                  label={m.ctr != null ? 'CTR' : 'ATC Rate (Blinkit)'}
                  icon="👆"
                  color="#06b6d4"
                  value={m.ctr != null ? `${m.ctr.toFixed(2)}%` : (m.atcRate != null ? `${m.atcRate.toFixed(2)}%` : 'N/A')}
                  change={m.ctr != null ? `Clicks: ${formatNum(m.clicks)} · ${formatDeltaText(d.ctr, 'prev')}` : `ATC: ${formatNum(m.addToCarts)} (Clicks N/A on Blinkit)`}
                />
                <StatCard
                  label={m.cpc != null ? 'CPC' : 'CPM (Blinkit)'}
                  icon="⚡"
                  color="#f97316"
                  value={m.cpc != null ? `₹${m.cpc.toFixed(2)}` : (m.cpm != null ? `₹${Math.round(m.cpm)}` : 'N/A')}
                  change={m.cpc != null ? `${formatDeltaText(d.cpc, 'prev', true)} · Impr: ${formatNum(m.impressions)}` : `Impr: ${formatNum(m.impressions)} (CPC N/A on Blinkit)`}
                />
                <StatCard
                  label={m.cvr != null ? 'Conversion Rate' : 'Unit / Impr Rate'}
                  icon="🔄"
                  color="#ec4899"
                  value={m.cvr != null ? `${m.cvr.toFixed(2)}%` : (m.unitPerImprPct != null ? `${m.unitPerImprPct.toFixed(2)}%` : 'N/A')}
                  change={m.cvr != null ? `Orders / Clicks · ${formatDeltaText(d.cvr, 'prev')}` : `Direct/Indirect Units / Impr · ${formatDeltaText(d.cvr, 'prev')}`}
                />
                <StatCard
                  label={m.cpa != null ? 'CPA (Spend / Order)' : 'Cost / Unit Sold'}
                  icon="🧾"
                  color="#14b8a6"
                  value={m.cpa != null ? formatINR(m.cpa) : formatINR(m.costPerUnit)}
                  change={m.aov != null ? `AOV (${m.aovBasis}): ${formatINR(m.aov)} · ${formatDeltaText(d.cpa, 'prev', true)}` : formatDeltaText(d.cpa, 'prev', true)}
                />
              </div>

              {/* CHARTS */}
              <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    Spend vs Ad Revenue &amp; ROAS Trend (Target ROAS = {cfg.targetRoas}x · Break-Even = {cfg.breakEvenRoas.toFixed(1)}x)
                  </h3>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {['auto', 'day', 'month'].map(g => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setTrendGranularity(g)}
                        style={{
                          ...controlStyle,
                          padding: '4px 10px',
                          fontSize: 11,
                          cursor: 'pointer',
                          borderColor: trendGranularity === g ? '#38bdf8' : '#334155',
                          color: trendGranularity === g ? '#38bdf8' : '#94a3b8',
                        }}
                      >
                        {g === 'auto' ? 'Auto' : g === 'day' ? 'Daily' : 'Monthly'}
                      </button>
                    ))}
                  </div>
                </div>
                {trendData.length === 0 ? (
                  <ChartEmpty icon="📈" message="No trend points for selected filter" />
                ) : (
                  <div style={{ height: 300 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={trendData} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                        <XAxis dataKey="period" stroke="#94a3b8" fontSize={11} />
                        <YAxis yAxisId="left" stroke="#94a3b8" fontSize={11} tickFormatter={v => formatINR(v, { compact: true })} />
                        <YAxis yAxisId="right" orientation="right" stroke="#facc15" fontSize={11} tickFormatter={v => `${v}x`} />
                        <ReTooltip
                          contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
                          formatter={(val, name) => (name === 'ROAS' ? [`${val}x`, name] : [formatINR(val), name])}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <ReferenceLine yAxisId="right" y={cfg.targetRoas} stroke="#4ade80" strokeDasharray="4 4" label={{ value: `Target ${cfg.targetRoas}x`, fill: '#4ade80', fontSize: 10, position: 'right' }} />
                        <ReferenceLine yAxisId="right" y={cfg.breakEvenRoas} stroke="#f87171" strokeDasharray="2 3" />
                        <Bar yAxisId="left" dataKey="spend" name="Spend (₹)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                        <Bar yAxisId="left" dataKey="adRevenue" name="Ad Revenue (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                        <Line yAxisId="right" type="monotone" dataKey="roas" name="ROAS" stroke="#facc15" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
                <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    Spend Share &amp; Spend vs Revenue by Platform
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
                            formatter={(v, n) => [formatINR(v), n]}
                          />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar dataKey="spend" name="Spend (₹)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="adRevenue" name="Ad Revenue (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
                  <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                    ROAS by Platform (Target = {cfg.targetRoas}x · Break-Even = {cfg.breakEvenRoas.toFixed(1)}x)
                  </h3>
                  {activePlatforms.every(p => p.roas == null) ? (
                    <ChartEmpty icon="🎯" message="Selected platforms report Spend/Clicks only (no attributed Ad Revenue column)" />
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
                              <Cell
                                key={idx}
                                fill={p.roas >= cfg.targetRoas ? '#4ade80' : p.roas >= cfg.breakEvenRoas ? '#facc15' : '#f87171'}
                              />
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
        </>
      )}

      {/* PLACEHOLDER FOR VIEWS 2-9 (BUILT INCREMENTALLY NEXT) */}
      {activeView !== 'overview' && (
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 28, textAlign: 'center', border: '1px solid #334155' }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#38bdf8', marginBottom: 6 }}>
            {SUB_VIEWS.find(v => v.id === activeView)?.label} — Scheduled Next
          </div>
          <div style={{ fontSize: 13, color: '#94a3b8' }}>
            View 1 (Overview) is live now for testing. Reply with your go-ahead to build Views 2–9 incrementally in order.
          </div>
        </div>
      )}

      {/* DATA HEALTH PANEL */}
      <details style={{ background: '#1e293b', borderRadius: 12, padding: 16, border: '1px solid #334155' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 14, color: '#38bdf8' }}>
          🩺 Ads Data Health Panel ({health.length} source tabs · {totalHealthRows.toLocaleString('en-IN')} accepted rows · {totalDuplicatesDropped} exact duplicates dropped)
        </summary>
        <div className="table-scroll" style={{ marginTop: 12 }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Source Sheet</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Side · Platform</th>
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
                  <td style={{ padding: 8, borderBottom: '1px solid #1e293b', color: '#94a3b8' }}>{h.account_type} · {h.platform}</td>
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
