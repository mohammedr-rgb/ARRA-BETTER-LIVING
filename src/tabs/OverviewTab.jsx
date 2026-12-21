import { useMemo, useState } from 'react'
import { OverviewPriorities } from '../components/OverviewPriorities'
import { FinancePreview } from '../components/FinanceWorkspace'
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip as ReTooltip, XAxis, YAxis,
} from 'recharts'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { buildDashboardSnapshot } from '../lib/ai/dashboardDataHub'
import { buildDataHealthAudit } from '../lib/rulebook'
import { buildOverviewAnalytics } from '../lib/overviewAnalytics'

const PRESETS = [
  { id: 'yesterday', label: 'Yesterday' },
  { id: '2d', label: '2D' },
  { id: '7d', label: '7D (WoW)' },
  { id: 'mtd', label: 'MTD' },
  { id: '30d', label: '30D' },
  { id: 'mom', label: 'MoM' },
  { id: 'custom', label: 'Custom' },
]

const PLATFORMS = ['All', 'Swiggy Instamart', 'Blinkit', 'Amazon Vendor', 'JioMart']

function toOverviewPlatform(p) {
  const raw = String(p || 'All').trim()
  if (!raw || raw === 'All') return 'All'
  const lower = raw.toLowerCase()
  if (lower.includes('swiggy') || lower.includes('instamart')) return 'Swiggy Instamart'
  if (lower.includes('amazon')) return 'Amazon Vendor'
  if (lower.includes('blinkit')) return 'Blinkit'
  if (lower.includes('jio')) return 'JioMart'
  return raw
}

const cardBox = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 14,
  padding: '18px 20px',
  boxShadow: 'var(--shadow-sm)',
}

const controlBox = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-primary)',
  padding: '6px 10px',
  fontSize: 12,
  fontWeight: 500,
}

function fmtInr(val, compact = false) {
  if (val == null || !Number.isFinite(val)) return '—'
  const sign = val < 0 ? '-' : ''
  const abs = Math.abs(val)
  if (compact) {
    if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)}Cr`
    if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)}L`
    if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)}K`
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`
}

function fmtMetric(val, format, est = false) {
  if (val == null || !Number.isFinite(val)) return '—'
  const p = est ? '≈ ' : ''
  if (format === 'inr') return `${p}${fmtInr(val, Math.abs(val) >= 100000)}`
  if (format === 'roas') return `${p}${val.toFixed(2)}x`
  if (format === 'pct') return `${p}${val.toFixed(1)}%`
  return `${p}${Math.round(val).toLocaleString('en-IN')}`
}

function DeltaChip({ delta, unit = '%', higherIsGood = true, label = '' }) {
  if (delta == null || !Number.isFinite(delta)) {
    return (
      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
        {label ? `${label} —` : 'No baseline'}
      </span>
    )
  }
  const pos = delta >= 0
  const good = delta === 0 || higherIsGood == null ? null : (pos ? higherIsGood : !higherIsGood)
  const color = good == null ? 'var(--text-secondary)' : (good ? 'var(--success)' : 'var(--danger)')
  const bg = good == null ? 'var(--bg-subtle)' : (good ? 'var(--success-soft)' : 'var(--danger-soft)')
  const arrow = delta === 0 ? '' : pos ? '▲' : '▼'
  return (
    <span style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 3,
      padding: '2px 7px',
      borderRadius: 999,
      fontSize: 10.5,
      fontWeight: 700,
      background: bg,
      color,
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    }}>
      {label ? `${label} ` : ''}{arrow} {delta > 0 ? '+' : ''}{delta.toFixed(1)}{unit}
    </span>
  )
}

function MiniSparkline({ series = [], color = 'var(--accent)' }) {
  if (!series || series.length < 2 || series.some(p => !Number.isFinite(p.value))) return null
  const vals = series.map(p => Number(p.value) || 0)
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const w = 64
  const h = 22
  const pts = vals.map((v, i) => {
    const x = 2 + (i / (vals.length - 1)) * (w - 4)
    const y = h - 2 - ((v - min) / span) * (h - 4)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flexShrink: 0 }}>
      <polyline fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  )
}

export default function OverviewTab({
  masterPoRows = [],
  extraData = null,
  globalPlatform = 'All',
  onPlatformChange,
  onSelectTab,
  onOpenPO,
  orderSource,
  onRefresh,
  isRefreshing = false,
}) {
  const salesFeed = useSalesFeed()
  const [preset, setPreset] = useState('yesterday')
  const [section, setSection] = useState('Summary')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [show2dPicker, setShow2dPicker] = useState(false)
  const [twoDayFrom, setTwoDayFrom] = useState('')
  const [twoDayTo, setTwoDayTo] = useState('')
  const [instamartBrand, setInstamartBrand] = useState("GEM'S GOLD")
  const [trendGranularity, setTrendGranularity] = useState('daily')
  const [adsChartMetric, setAdsChartMetric] = useState('spend')
  const [growView, setGrowView] = useState('platform') // 'platform' | 'sku' | 'city'
  const [waterfallBasis, setWaterfallBasis] = useState('gem') // 'gem' | 'inv'
  const [showFreshness, setShowFreshness] = useState(false)

  const normalizedPlatform = toOverviewPlatform(globalPlatform)

  const snapshot = useMemo(
    () => buildDashboardSnapshot({ masterPoRows, salesFeed, extraData, globalPlatform: normalizedPlatform }),
    [masterPoRows, salesFeed, extraData, normalizedPlatform],
  )

  const adsBrands = useMemo(() => {
    const all = extraData?.adsRows?.length ? extraData.adsRows : (salesFeed?.sourceData?.ads || [])
    return [...new Set(all.map(a => a.brand_name || a.brand).filter(Boolean))].sort()
  }, [extraData?.adsRows, salesFeed?.sourceData?.ads])

  const overview = useMemo(
    () => buildOverviewAnalytics({
      masterPoRows,
      salesFeed,
      extraData,
      snapshot,
      globalPlatform: normalizedPlatform,
      instamartBrand,
      preset,
      customFrom,
      customTo,
      twoDayFrom,
      twoDayTo,
      trendGranularity,
    }),
    [
      masterPoRows, salesFeed, extraData, snapshot, normalizedPlatform,
      instamartBrand, preset, customFrom, customTo, twoDayFrom, twoDayTo, trendGranularity,
    ],
  )

  const healthAudit = useMemo(
    () => buildDataHealthAudit({ masterPoRows, salesFeed, extraData, rulebook: null }),
    [masterPoRows, salesFeed, extraData],
  )

  const checking = isRefreshing || salesFeed?.loading || !extraData
  const issues = healthAudit.feeds.filter(f => f.status !== 'fresh')
  const showSection = name => section === name || section === 'Full report'

  const waterfallChartData = useMemo(
    () => (waterfallBasis === 'inv' ? overview.waterfallInv : overview.waterfall).map(step => ({
      ...step,
      fill: step.kind === 'total'
        ? '#2563EB'
        : step.kind === 'subtotal'
          ? '#0F172A'
          : step.kind === 'negative'
            ? '#DC2626'
            : '#E11D48',
    })),
    [overview.waterfall, overview.waterfallInv, waterfallBasis],
  )

  const openDrill = (tab, platform = normalizedPlatform, from = overview.activeWindow.current.from, to = overview.activeWindow.current.to) => {
    if (onSelectTab) {
      onSelectTab(tab, {
        platform: platform || 'All',
        from,
        to,
        brand: instamartBrand,
      })
    }
  }

  const tooltipStyle = {
    background: 'var(--bg-card)',
    border: '1px solid var(--border)',
    borderRadius: 10,
    color: 'var(--text-primary)',
    fontSize: 12,
    boxShadow: 'var(--shadow-md)',
  }

  return (
    <div className="business-overview">
      <div className="overview-head" style={{
        ...cardBox,
        padding: '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                Business Overview
              </h1>
              <span style={{
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                background: 'var(--accent-soft)',
                color: 'var(--accent)',
                border: '1px solid var(--accent-soft-border)',
              }}>
                {overview.activeWindow.current.from}{overview.activeWindow.current.from !== overview.activeWindow.current.to && ' → '+overview.activeWindow.current.to}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                vs {overview.activeWindow.previous.from}{overview.activeWindow.previous.from !== overview.activeWindow.previous.to && ' → '+overview.activeWindow.previous.to}
              </span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              Sales through {overview.freshness.maxSales || '—'} · Ads through {overview.freshness.maxAds || '—'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              aria-expanded={showFreshness} onClick={() => setShowFreshness(v => !v)}
              style={{
                ...controlBox,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: issues.length > 0 || checking ? 'var(--warning-soft)' : 'var(--success-soft)',
                color: issues.length > 0 || checking ? 'var(--warning)' : 'var(--success)',
                borderColor: 'transparent',
                fontWeight: 700,
              }}
            >
              {checking ? 'Checking sources…' : issues.length ? issues.length+(issues.length === 1 ? ' source to check' : ' sources to check') : 'Source dates aligned'}
            </button>
            <button
              type="button"
              onClick={() => onRefresh?.()}
              disabled={isRefreshing || salesFeed?.loading}
              style={{
                background: 'var(--accent)',
                color: '#fff',
                border: 'none',
                borderRadius: 8,
                padding: '7px 14px',
                fontSize: 12,
                fontWeight: 700,
                cursor: (isRefreshing || salesFeed?.loading) ? 'wait' : 'pointer',
              }}
            >
              {isRefreshing || salesFeed?.loading ? 'Syncing…' : '↻ Sync Live'}
            </button>
          </div>
        </div>

        {/* FILTER STRIP */}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--border-soft)' }}>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', background: 'var(--bg-elevated)', padding: 3, borderRadius: 10, border: '1px solid var(--border)' }}>
            {PRESETS.map(p => {
              const active = preset === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setPreset(p.id)
                    if (p.id === 'custom' && !customFrom) {
                      setCustomFrom(overview.activeWindow.current.from)
                      setCustomTo(overview.activeWindow.current.to)
                    }
                  }}
                  style={{
                    padding: '5px 11px',
                    borderRadius: 7,
                    border: 'none',
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? '#fff' : 'var(--text-secondary)',
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          {preset === 'custom' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="date" aria-label="Custom start date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={controlBox} />
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>→</span>
              <input type="date" aria-label="Custom end date" value={customTo} onChange={e => setCustomTo(e.target.value)} style={controlBox} />
            </div>
          )}

          <select
            aria-label="Overview platform filter"
            value={normalizedPlatform}
            onChange={e => onPlatformChange?.(e.target.value)}
            style={controlBox}
          >
            {!PLATFORMS.includes(normalizedPlatform) && <option>{normalizedPlatform}</option>}
            {PLATFORMS.map(p => <option key={p} value={p}>{p === 'All' ? 'All Platforms' : p}</option>)}
          </select>

          {adsBrands.length > 0 && (normalizedPlatform === 'All' || normalizedPlatform === 'Swiggy Instamart') && (
            <select
              aria-label="Instamart Ads brand scope"
              value={instamartBrand}
              onChange={e => setInstamartBrand(e.target.value)}
              style={controlBox}
              title="Scope Swiggy Instamart Ads Brand (GEM'S GOLD matches Raw Sales -Insta)"
            >
              <option value="All">Instamart Ads: All Brands</option>
              {instamartBrand !== 'All' && !adsBrands.includes(instamartBrand) && <option value={instamartBrand}>{instamartBrand} (no rows)</option>}
              {adsBrands.map(b => <option key={b} value={b}>Instamart Ads: {b}</option>)}
            </select>
          )}

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => openDrill('sales')}
              style={{ ...controlBox, color: 'var(--accent)', fontWeight: 700, cursor: 'pointer', background: 'var(--accent-soft)', borderColor: 'var(--accent-soft-border)' }}
            >
              Open sales →
            </button>
          </div>
        </div>

        {showFreshness && <div className="overview-health">
          <p>All sources · Dates are compared with the newest available record ({healthAudit.referenceIso || 'unknown'}). They may lag today.</p>
          {healthAudit.feeds.map(f => <div key={f.id}>
            <strong>{f.label}</strong><span>{f.latestDate || 'No date'} · {f.rows.toLocaleString('en-IN')} rows</span>
            <b data-ok={f.status === 'fresh'}>{f.status === 'ok' ? 'Undated' : f.status}</b>
          </div>)}
        </div>}
      </div>
      <div className="overview-sections" role="group" aria-label="Overview sections">
        {['Summary','Growth','Trends','Profitability','Advertising','Finance','Full report'].map(name =>
          <button key={name} aria-pressed={section === name} onClick={() => setSection(name)}>{name}</button>)}
      </div>
      {section === 'Finance' && <FinancePreview platform={globalPlatform} refreshKey={isRefreshing} open={() => onSelectTab('finance')} />}
      {showSection('Summary') && <>
      <OverviewPriorities rows={masterPoRows} platform={globalPlatform} issues={issues}
        orderSource={orderSource} causes={overview.rootCauses} openDrill={openDrill} onSelectTab={onSelectTab}
        onOpenPO={onOpenPO} onHealth={() => { setShowFreshness(true); window.scrollTo(0,0) }} />
      {/* BAND 1: HEADLINE KPIs (8 TILES: COMMERCIAL + MARKETING EFFICIENCY) */}
      <div className="metric-grid">
        {overview.headlineKpis.map(k => (
          <button key={k.id} className={"overview-metric " + k.group} onClick={() => openDrill(k.group === 'efficiency' ? 'ads' : 'sales')} title={k.group === 'efficiency' ? 'Open Ads' : 'Open Sales'}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                {k.label}
              </span>
              <MiniSparkline series={k.sparkline} color={k.group === 'commercial' ? '#2563EB' : '#059669'} />
            </div>

            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                {fmtMetric(k.value, k.format, k.isEstimated)}
              </span>
              <DeltaChip delta={k.deltaPct} unit={k.deltaUnit || '%'} higherIsGood={k.higherIsGood} />
            </div>

            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{k.subline}</div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 6, borderTop: '1px solid var(--border-soft)' }}>
              <DeltaChip label="2D" delta={k.horizons?.twoDay} unit={k.deltaUnit || '%'} higherIsGood={k.higherIsGood} />
              <DeltaChip label="WoW" delta={k.horizons?.wow} unit={k.deltaUnit || '%'} higherIsGood={k.higherIsGood} />
              <DeltaChip label="MoM" delta={k.horizons?.mom} unit={k.deltaUnit || '%'} higherIsGood={k.higherIsGood} />
            </div>
          </button>
        ))}
      </div>

      {/* BAND 1B: CURRENT MONTH TONNAGE + DUAL P&L (INVOICE VS GEM/PRODUCTION) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 290px), 1fr))', gap: 14 }}>
        <div style={{ ...cardBox, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Current Month Tonnage ({overview.currentMonthTonnage.month} MTD)
            </span>
            <DeltaChip delta={overview.currentMonthTonnage.salesTonnageMomPct} label="MoM" />
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>
                {Math.round(overview.currentMonthTonnage.salesTonnageKg).toLocaleString('en-IN')} KG
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', marginLeft: 8 }}>
                  ({overview.currentMonthTonnage.salesTonnageMt.toFixed(2)} MT)
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {Math.round(overview.currentMonthTonnage.salesBoxes).toLocaleString('en-IN')} boxes · {Math.round(overview.currentMonthTonnage.salesUnits).toLocaleString('en-IN')} sold units
              </div>
            </div>
            <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>MASTER PO DISPATCH</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--text-primary)' }}>
                {Math.round(overview.currentMonthTonnage.poTotalTonnageKg).toLocaleString('en-IN')} KG
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {Math.round(overview.currentMonthTonnage.poDeliveredTonnageKg).toLocaleString('en-IN')} KG deliv · {Math.round(overview.currentMonthTonnage.poBoxes).toLocaleString('en-IN')} boxes
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid var(--border-soft)' }}>
            {overview.currentMonthTonnage.byPlatform.map(tp => (
              <span key={tp.id} style={{ fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 8, background: 'var(--bg-elevated)', border: '1px solid var(--border-soft)', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: tp.color, marginRight: 5 }} />
                {tp.label}: <strong>{Math.round(tp.salesTonnageKg).toLocaleString('en-IN')} KG</strong> ({tp.salesTonnageMt.toFixed(1)} MT)
              </span>
            ))}
          </div>
        </div>

        <div style={{ ...cardBox, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              Invoice Cost vs Profit &amp; Loss
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
              NLC / INV-SOLD / Invoice Sold
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
            <div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Post-Ads Inv P&amp;L</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: (overview.pnlSummary.invPnlPostAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                {overview.pnlSummary.invPnlPostAds != null ? fmtInr(overview.pnlSummary.invPnlPostAds, Math.abs(overview.pnlSummary.invPnlPostAds) >= 100000) : '—'}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Pre-Ads Inv P&amp;L</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: (overview.pnlSummary.invPnlPreAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                {overview.pnlSummary.invPnlPreAds != null ? fmtInr(overview.pnlSummary.invPnlPreAds, Math.abs(overview.pnlSummary.invPnlPreAds) >= 100000) : '—'}
                {overview.pnlSummary.invMarginPrePct != null ? ` (${overview.pnlSummary.invMarginPrePct.toFixed(1)}%)` : ''}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', paddingTop: 8, borderTop: '1px solid var(--border-soft)', fontVariantNumeric: 'tabular-nums' }}>
            <span>Net Sales: <strong>{fmtInr(overview.pnlSummary.netSales, true)}</strong></span>
            <span>Inv Cost: <strong>{overview.pnlSummary.invoiceCost != null ? fmtInr(overview.pnlSummary.invoiceCost, true) : '—'}</strong></span>
            <span>Ads: <strong>{fmtInr(overview.pnlSummary.adSpend, true)}</strong></span>
          </div>
        </div>

        <div style={{ ...cardBox, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              GEM / Production Cost vs Profit &amp; Loss
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
              Prod Cost / PRD Sold / Purchase
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
            <div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Post-Ads GEM / Prod P&amp;L</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: (overview.pnlSummary.gemPnlPostAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                {overview.pnlSummary.gemPnlPostAds != null ? fmtInr(overview.pnlSummary.gemPnlPostAds, Math.abs(overview.pnlSummary.gemPnlPostAds) >= 100000) : '—'}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Pre-Ads GEM / Prod P&amp;L</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: (overview.pnlSummary.gemPnlPreAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                {overview.pnlSummary.gemPnlPreAds != null ? fmtInr(overview.pnlSummary.gemPnlPreAds, Math.abs(overview.pnlSummary.gemPnlPreAds) >= 100000) : '—'}
                {overview.pnlSummary.gemMarginPrePct != null ? ` (${overview.pnlSummary.gemMarginPrePct.toFixed(1)}%)` : ''}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)', paddingTop: 8, borderTop: '1px solid var(--border-soft)', fontVariantNumeric: 'tabular-nums' }}>
            <span>Net Sales: <strong>{fmtInr(overview.pnlSummary.netSales, true)}</strong></span>
            <span>GEM/Prod Cost: <strong>{overview.pnlSummary.gemCost != null ? fmtInr(overview.pnlSummary.gemCost, true) : '—'}</strong></span>
            <span>Margin: <strong>{overview.pnlSummary.gemMarginPostPct != null ? `${overview.pnlSummary.gemMarginPostPct.toFixed(1)}%` : '—'}</strong></span>
          </div>
        </div>
      </div>

      </>}
      {showSection('Growth') && <>
      {/* BAND 2: GROW / DEGROW STATUS & PLATFORM PERFORMANCE MATRIX */}
      <div style={cardBox}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Growth by platform, product and city
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Multi-horizon momentum (`2D`, `WoW`, `MoM`) paired with volume, stockout &amp; ROAS drivers
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4, background: 'var(--bg-elevated)', padding: 3, borderRadius: 9, border: '1px solid var(--border)' }}>
            {[
              { id: 'platform', label: 'By Platform' },
              { id: 'sku', label: 'By SKU Movers' },
              { id: 'city', label: 'By City' },
            ].map(t => (
              <button
                key={t.id}
                type="button"
                onClick={() => setGrowView(t.id)}
                style={{
                  padding: '5px 12px',
                  borderRadius: 6,
                  border: 'none',
                  background: growView === t.id ? 'var(--accent)' : 'transparent',
                  color: growView === t.id ? '#fff' : 'var(--text-secondary)',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {growView === 'platform' && (
          <div className="table-scroll">
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>PLATFORM</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>GMV</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>NET SALES</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>CUR MONTH TONNAGE</th>
                  <th style={{ textAlign: 'left', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>GROW / DEGROW (2D / WOW / MOM)</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>ADS SPEND &amp; ROAS</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>INV COST VS P&amp;L</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>GEM / PROD VS P&amp;L</th>
                  <th style={{ textAlign: 'right', padding: '10px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>DRILL</th>
                </tr>
              </thead>
              <tbody>
                {overview.platformGrowDegrow.map(p => (
                  <tr key={p.id}>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', fontWeight: 700, color: 'var(--text-primary)' }}>
                      <span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: '50%', background: p.color, marginRight: 7 }} />
                      {p.label}
                      <div style={{ fontSize: 10.5, fontWeight: 500, color: 'var(--text-muted)', marginLeft: 16 }}>
                        {Math.round(p.units).toLocaleString('en-IN')} units
                        {p.stockoutPct != null ? ` · ${p.stockoutPct.toFixed(1)}% OOS` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>
                      {fmtInr(p.grossSales, Math.abs(p.grossSales) >= 100000)}
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{fmtInr(p.netSales, Math.abs(p.netSales) >= 100000)}</div>
                      {p.realizationPct != null && (
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{p.realizationPct.toFixed(1)}% of GMV</div>
                      )}
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {Math.round(p.currentMonthTonnageKg).toLocaleString('en-IN')} KG
                      </div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span>{p.currentMonthTonnageMt.toFixed(2)} MT</span>
                        {p.currentMonthTonnageMomPct != null && <DeltaChip delta={p.currentMonthTonnageMomPct} />}
                      </div>
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', minWidth: 215 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginBottom: 4 }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '2px 8px',
                          borderRadius: 999,
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: p.status === 'Growing' ? 'var(--success-soft)' : p.status === 'Degrowing' ? 'var(--danger-soft)' : 'var(--bg-subtle)',
                          color: p.status === 'Growing' ? 'var(--success)' : p.status === 'Degrowing' ? 'var(--danger)' : 'var(--text-secondary)',
                        }}>
                          {p.status}
                        </span>
                        <DeltaChip label="2D" delta={p.twoDayPct} />
                        <DeltaChip label="W" delta={p.wowPct} />
                        <DeltaChip label="M" delta={p.momPct} />
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{p.primaryDriver}</div>
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      <div style={{ fontWeight: 700, color: '#D97706' }}>{p.adSpend > 0 ? fmtInr(p.adSpend, Math.abs(p.adSpend) >= 100000) : '₹0'}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', fontWeight: 600 }}>
                        {p.roas != null ? `ROAS ${p.roas.toFixed(2)}x` : '—'}
                        {p.acos != null ? ` · ${p.acos.toFixed(1)}%` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {p.invPnlPostAds != null ? (
                        <>
                          <div style={{ fontWeight: 800, color: p.invPnlPostAds >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                            {p.invPnlPostAds >= 0 ? '+' : ''}{fmtInr(p.invPnlPostAds, Math.abs(p.invPnlPostAds) >= 100000)}
                            {p.invMarginPostPct != null ? ` (${p.invMarginPostPct.toFixed(1)}%)` : ''}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            Inv {fmtInr(p.invoiceCost, true)} · Pre {p.invPnlPreAds >= 0 ? '+' : ''}{fmtInr(p.invPnlPreAds, true)}
                          </div>
                        </>
                      ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {p.gemPnlPostAds != null ? (
                        <>
                          <div style={{ fontWeight: 800, color: p.gemPnlPostAds >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                            {p.gemPnlPostAds >= 0 ? '+' : ''}{fmtInr(p.gemPnlPostAds, Math.abs(p.gemPnlPostAds) >= 100000)}
                            {p.gemMarginPostPct != null ? ` (${p.gemMarginPostPct.toFixed(1)}%)` : ''}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                            Prod {fmtInr(p.gemCost, true)} · Pre {p.gemPnlPreAds >= 0 ? '+' : ''}{fmtInr(p.gemPnlPreAds, true)}
                          </div>
                        </>
                      ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                    </td>
                    <td style={{ padding: '11px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => openDrill(p.tab, p.id === 'JioMart' ? 'All' : p.id)}
                        style={{ background: 'transparent', border: 'none', color: 'var(--accent)', fontWeight: 700, fontSize: 11.5, cursor: 'pointer', whiteSpace: 'nowrap' }}
                      >
                        View details →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              {overview.platformGrowDegrow.length > 1 && (
                <tfoot>
                  <tr style={{ background: 'var(--bg-elevated)', fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', color: 'var(--text-primary)' }}>
                      Total ({overview.platformGrowDegrow.length} channels)
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: 'var(--text-primary)' }}>
                      {fmtInr(overview.pnlSummary.grossSales, true)}
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: 'var(--text-primary)' }}>
                      {fmtInr(overview.pnlSummary.netSales, true)}
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: 'var(--text-primary)' }}>
                      {Math.round(overview.currentMonthTonnage.salesTonnageKg).toLocaleString('en-IN')} KG
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)' }}>
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <DeltaChip label="2D" delta={overview.timeComparisons.twoDay.netDeltaPct} />
                        <DeltaChip label="W" delta={overview.timeComparisons.wow.netDeltaPct} />
                        <DeltaChip label="M" delta={overview.timeComparisons.mom.netDeltaPct} />
                      </div>
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: '#D97706' }}>
                      {fmtInr(overview.pnlSummary.adSpend, true)}
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: (overview.pnlSummary.invPnlPostAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                      {overview.pnlSummary.invPnlPostAds != null ? fmtInr(overview.pnlSummary.invPnlPostAds, true) : '—'}
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)', textAlign: 'right', color: (overview.pnlSummary.gemPnlPostAds ?? 0) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                      {overview.pnlSummary.gemPnlPostAds != null ? fmtInr(overview.pnlSummary.gemPnlPostAds, true) : '—'}
                    </td>
                    <td style={{ padding: '11px 10px', borderTop: '2px solid var(--border)' }} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {growView === 'sku' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
            {[
              { title: 'Top Growing SKUs', rows: overview.skuGrowDegrow.gainers, positive: true },
              { title: 'Top Dropping SKUs', rows: overview.skuGrowDegrow.decliners, positive: false },
            ].map(col => (
              <div key={col.title} style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: col.positive ? 'var(--success)' : 'var(--danger)', marginBottom: 10 }}>
                  {col.positive ? '▲' : '▼'} {col.title}
                </div>
                {col.rows.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No SKU variance in selected period.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {col.rows.map(s => (
                      <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 10px', background: 'var(--bg-card)', border: '1px solid var(--border-soft)', borderRadius: 9 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{s.platform} · {s.primaryDriver}</div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)' }}>{fmtInr(s.netSales, true)}</div>
                          <DeltaChip delta={s.deltaPct} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {growView === 'city' && (
          <div className="table-scroll">
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>CITY</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>NET SALES</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>MOMENTUM</th>
                  <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>OOS %</th>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>DRIVER</th>
                </tr>
              </thead>
              <tbody>
                {overview.cityGrowDegrow.map(c => (
                  <tr key={c.city}>
                    <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-soft)', fontWeight: 700 }}>{c.city}</td>
                    <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmtInr(c.netSales)}</td>
                    <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right' }}><DeltaChip delta={c.deltaPct} /></td>
                    <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{c.stockoutRate != null ? `${c.stockoutRate.toFixed(1)}%` : '—'}</td>
                    <td style={{ padding: '9px 10px', borderBottom: '1px solid var(--border-soft)', color: 'var(--text-secondary)' }}>{c.primaryDriver}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </>}
      {showSection('Trends') && <>
      {/* BAND 3: TIME HORIZON CARDS + DAILY/WEEKLY/MONTHLY TREND */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
        {[overview.timeComparisons.twoDay, overview.timeComparisons.wow, overview.timeComparisons.mom].map(tc => (
          <div key={tc.id} style={cardBox}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{tc.title}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {tc.id === 'twoDay' && (
                  <button
                    type="button"
                    onClick={() => setShow2dPicker(v => !v)}
                    style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text-secondary)', fontSize: 10.5, fontWeight: 600, padding: '2px 7px', cursor: 'pointer' }}
                  >
                    {show2dPicker ? 'Hide Dates' : 'Set 2D'}
                  </button>
                )}
                <DeltaChip delta={tc.netDeltaPct} />
              </div>
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 10 }}>
              {tc.currentLabel} vs {tc.previousLabel}
            </div>
            {tc.id === 'twoDay' && show2dPicker && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="date" aria-label="2D From" value={twoDayFrom} onChange={e => setTwoDayFrom(e.target.value)} style={{ ...controlBox, padding: '4px 6px', fontSize: 11 }} />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>→</span>
                <input type="date" aria-label="2D To" value={twoDayTo} onChange={e => setTwoDayTo(e.target.value)} style={{ ...controlBox, padding: '4px 6px', fontSize: 11 }} />
                {(twoDayFrom || twoDayTo) && (
                  <button type="button" onClick={() => { setTwoDayFrom(''); setTwoDayTo('') }} style={{ ...controlBox, padding: '4px 7px', fontSize: 10.5, cursor: 'pointer' }}>Auto</button>
                )}
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
              <div><div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Net Sales</div><div style={{ fontWeight: 800, color: 'var(--text-primary)' }}>{fmtInr(tc.netSales, true)}</div></div>
              <div><div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Orders</div><div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{Math.round(tc.orders).toLocaleString('en-IN')}</div></div>
              <div><div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Ad Spend</div><div style={{ fontWeight: 700, color: '#D97706' }}>{fmtInr(tc.adSpend, true)}</div></div>
              <div><div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>ROAS · ACOS</div><div style={{ fontWeight: 700, color: 'var(--accent)' }}>{tc.roas != null ? `${tc.roas.toFixed(2)}x` : '—'} · {tc.acos != null ? `${tc.acos.toFixed(1)}%` : '—'}</div></div>
            </div>
          </div>
        ))}
      </div>

      <div style={cardBox}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Revenue, Ad Spend &amp; MER Trend
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Toggle between Daily, Weekly (Mon–Sun), and Monthly buckets</div>
          </div>
          <div style={{ display: 'flex', gap: 4, background: 'var(--bg-elevated)', padding: 3, borderRadius: 9, border: '1px solid var(--border)' }}>
            {['daily', 'weekly', 'monthly'].map(g => (
              <button
                key={g}
                type="button"
                onClick={() => setTrendGranularity(g)}
                style={{
                  padding: '5px 11px',
                  borderRadius: 6,
                  border: 'none',
                  background: trendGranularity === g ? 'var(--accent)' : 'transparent',
                  color: trendGranularity === g ? '#fff' : 'var(--text-secondary)',
                  fontSize: 11.5,
                  fontWeight: 700,
                  textTransform: 'capitalize',
                  cursor: 'pointer',
                }}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
        <div style={{ height: 270 }}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={overview.trendSeries} margin={{ top: 8, right: 14, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" vertical={false} />
              <XAxis dataKey="label" stroke="var(--text-muted)" fontSize={11} />
              <YAxis yAxisId="left" stroke="var(--text-muted)" fontSize={11} tickFormatter={v => fmtInr(v, true)} />
              <YAxis yAxisId="right" orientation="right" stroke="#7C3AED" fontSize={11} tickFormatter={v => `${v}x`} />
              <ReTooltip
                contentStyle={tooltipStyle}
                formatter={(val, name) => name.includes('MER') || name.includes('ROAS') ? [`${val}x`, name] : [fmtInr(val), name]}
              />
              <Legend wrapperStyle={{ fontSize: 11.5 }} />
              <Bar yAxisId="left" dataKey="netSales" name="Net Sales (₹)" fill="#2563EB" radius={[4, 4, 0, 0]} />
              <Bar yAxisId="left" dataKey="adSpend" name="Ad Spend (₹)" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              <Line yAxisId="right" type="monotone" dataKey="mer" name="MER (x)" stroke="#7C3AED" strokeWidth={2.5} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      </>}
      {showSection('Profitability') && <>
      {/* BAND 4: P&L WATERFALL + SPENDING DETAILS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
        <div style={{ ...cardBox, gridColumn: 'span 1' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Profit &amp; Loss Waterfall
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                GMV → Promos &amp; Returns → Net Sales → {waterfallBasis === 'inv' ? 'Invoice Cost' : 'GEM / Prod COGS'}, Logistics &amp; Ads → Margin
              </div>
            </div>
            <div style={{ display: 'flex', gap: 4, background: 'var(--bg-elevated)', padding: 3, borderRadius: 8, border: '1px solid var(--border)' }}>
              {[
                { id: 'gem', label: 'GEM / Prod Cost' },
                { id: 'inv', label: 'Invoice Cost' },
              ].map(b => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setWaterfallBasis(b.id)}
                  style={{
                    padding: '4px 9px',
                    borderRadius: 6,
                    border: 'none',
                    background: waterfallBasis === b.id ? 'var(--accent)' : 'transparent',
                    color: waterfallBasis === b.id ? '#fff' : 'var(--text-secondary)',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
          <div style={{ height: 250 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={waterfallChartData} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" vertical={false} />
                <XAxis dataKey="label" stroke="var(--text-muted)" fontSize={10} interval={0} angle={-15} textAnchor="end" height={54} />
                <YAxis stroke="var(--text-muted)" fontSize={11} tickFormatter={v => fmtInr(v, true)} />
                <ReTooltip
                  contentStyle={tooltipStyle}
                  formatter={(_v, _n, props) => [fmtInr(props?.payload?.value), props?.payload?.label]}
                />
                <Bar dataKey="range" name="P&L Bridge" radius={[4, 4, 0, 0]}>
                  {waterfallChartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div style={cardBox}>
          <h2 style={{ margin: '0 0 4px', fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            Spending Efficiency Details
          </h2>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14 }}>
            Marketing, logistics &amp; promo spend as % of sales with WoW and MoM changes
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {overview.spendingDetails.map(sp => (
              <div key={sp.id} style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border-soft)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{sp.label}</span>
                  <span style={{ fontSize: 15, fontWeight: 800, color: 'var(--text-primary)', fontVariantNumeric: 'tabular-nums' }}>{fmtInr(sp.amount)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent)' }}>
                    {sp.pctOfNet != null ? `${sp.pctOfNet.toFixed(1)}% of sales` : '—'}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <DeltaChip label="WoW" delta={sp.wowPct} higherIsGood={false} />
                    <DeltaChip label="MoM" delta={sp.momPct} higherIsGood={false} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      </>}
      {showSection('Advertising') && <>
      {/* BAND 5: ADS PERFORMANCE + PER-PLATFORM TREND + ROOT CAUSE PANEL */}
      <div style={cardBox}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
              Ads Performance &amp; Organic Share by Platform
            </h2>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Platform-wise Spend WoW/MoM, ROAS, ACOS, CTR, Orders/Impr CVR &amp; Organic vs Paid revenue mix
            </div>
          </div>
          <button
            type="button"
            onClick={() => openDrill('ads')}
            style={{ ...controlBox, color: 'var(--accent)', fontWeight: 700, cursor: 'pointer', background: 'var(--accent-soft)', borderColor: 'var(--accent-soft-border)' }}
          >
            Open Ads Workspace →
          </button>
        </div>

        <div className="table-scroll" style={{ marginBottom: 18 }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>CHANNEL</th>
                <th style={{ textAlign: 'right', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>SPEND (WOW / MOM)</th>
                <th style={{ textAlign: 'right', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>AD REVENUE</th>
                <th style={{ textAlign: 'right', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>ROAS</th>
                <th style={{ textAlign: 'right', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>ACOS %</th>
                <th style={{ textAlign: 'right', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>CTR / PORTAL CVR</th>
                <th style={{ textAlign: 'left', padding: '9px 10px', borderBottom: '1px solid var(--border)', color: 'var(--text-muted)', fontSize: 11 }}>ORGANIC VS AD SHARE</th>
              </tr>
            </thead>
            <tbody>
              {overview.adsPerformance.platforms.map(ap => (
                <tr key={ap.key}>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', fontWeight: 700, color: 'var(--text-primary)' }}>{ap.key}</td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ fontWeight: 700 }}>{fmtInr(ap.spend)}</div>
                    <div style={{ display: 'inline-flex', gap: 4, marginTop: 2 }}>
                      <DeltaChip label="W" delta={ap.spendWowPct} higherIsGood={null} />
                      <DeltaChip label="M" delta={ap.spendMomPct} higherIsGood={null} />
                    </div>
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontWeight: 700, color: 'var(--success)', fontVariantNumeric: 'tabular-nums' }}>
                    {ap.adRevenue > 0 ? fmtInr(ap.adRevenue) : '—'}
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontWeight: 800, color: 'var(--accent)', fontVariantNumeric: 'tabular-nums' }}>
                    {ap.roas != null ? `${ap.roas.toFixed(2)}x` : '—'}
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {ap.acos != null ? `${ap.acos.toFixed(1)}%` : '—'}
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                    <div>{ap.ctr != null ? `CTR ${ap.ctr.toFixed(2)}%` : '—'}</div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {ap.portalCvr != null ? `CVR ${ap.portalCvr.toFixed(2)}%` : ap.impressions > 0 ? `${Math.round(ap.impressions).toLocaleString('en-IN')} impr` : ''}
                    </div>
                  </td>
                  <td style={{ padding: '10px', borderBottom: '1px solid var(--border-soft)', minWidth: 165 }}>
                    {ap.adSharePct != null ? (
                      <div>
                        <div style={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--bg-subtle)' }}>
                          <div style={{ width: `${ap.organicSharePct}%`, background: '#059669' }} title={`Organic ${ap.organicSharePct.toFixed(0)}%`} />
                          <div style={{ width: `${ap.adSharePct}%`, background: '#2563EB' }} title={`Ad ${ap.adSharePct.toFixed(0)}%`} />
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                          Org {ap.organicSharePct.toFixed(0)}% · Ads {ap.adSharePct.toFixed(0)}%
                        </div>
                      </div>
                    ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: 16 }}>
          {/* PER-PLATFORM ADS TREND */}
          <div style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)' }}>Per-Platform Ads Trend</div>
              <div style={{ display: 'flex', gap: 4 }}>
                {[{ id: 'spend', label: 'Spend (₹)' }, { id: 'roas', label: 'ROAS (x)' }].map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAdsChartMetric(m.id)}
                    style={{
                      padding: '4px 9px',
                      borderRadius: 6,
                      border: '1px solid var(--border)',
                      background: adsChartMetric === m.id ? 'var(--accent)' : 'var(--bg-card)',
                      color: adsChartMetric === m.id ? '#fff' : 'var(--text-secondary)',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ height: 220 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={overview.trendSeries} margin={{ top: 6, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" vertical={false} />
                  <XAxis dataKey="label" stroke="var(--text-muted)" fontSize={10.5} />
                  <YAxis stroke="var(--text-muted)" fontSize={10.5} tickFormatter={v => adsChartMetric === 'roas' ? `${v}x` : fmtInr(v, true)} />
                  <ReTooltip
                    contentStyle={tooltipStyle}
                    formatter={(val, name) => [adsChartMetric === 'roas' ? `${val}x` : fmtInr(val), name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey={adsChartMetric === 'roas' ? 'instamartRoas' : 'instamartSpend'} name="Swiggy Instamart" stroke="#EA580C" strokeWidth={2.2} dot={false} />
                  <Line type="monotone" dataKey={adsChartMetric === 'roas' ? 'blinkitRoas' : 'blinkitSpend'} name="Blinkit" stroke="#D97706" strokeWidth={2.2} dot={false} />
                  <Line type="monotone" dataKey={adsChartMetric === 'roas' ? 'amazonRoas' : 'amazonSpend'} name="Amazon Vendor" stroke="#2563EB" strokeWidth={2.2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* ROOT CAUSE & OPTIMIZATION PANEL */}
          <div style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 12, padding: 14 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 10 }}>
              Root Cause &amp; Optimisation Actions
            </div>
            {overview.rootCauses.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '20px 0' }}>
                No alerts found in available records.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                {overview.rootCauses.map(rc => {
                  const tone = rc.priority === 'P0'
                    ? { color: 'var(--danger)', bg: 'var(--danger-soft)' }
                    : rc.priority === 'P1'
                      ? { color: 'var(--warning)', bg: 'var(--warning-soft)' }
                      : { color: 'var(--success)', bg: 'var(--success-soft)' }
                  return (
                    <div key={rc.id} style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--bg-card)', border: '1px solid var(--border)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                        <span style={{ padding: '1px 7px', borderRadius: 999, fontSize: 10, fontWeight: 800, background: tone.bg, color: tone.color }}>
                          {rc.priority} · {rc.category}
                        </span>
                        <button
                          type="button"
                          onClick={() => openDrill(rc.tab, rc.platform)}
                          style={{ background: 'transparent', border: 'none', color: 'var(--accent)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                        >
                          View details →
                        </button>
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>{rc.title}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>{rc.explanation}</div>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--success)', marginTop: 4 }}>→ {rc.action}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
      </>}
    </div>
  )
}
