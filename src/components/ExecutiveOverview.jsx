import { useState, useMemo, useEffect } from 'react'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { buildDashboardSnapshot } from '../lib/ai/dashboardDataHub'
import {
  buildExecutiveRulebook,
  buildDataHealthAudit,
  buildUnifiedActionAlerts,
} from '../lib/rulebook'

const GROUP_META = {
  revenue: {
    title: 'REVENUE',
    question: 'Are we growing?',
    accent: '#3b82f6',
  },
  efficiency: {
    title: 'EFFICIENCY',
    question: 'Are we acquiring profitably?',
    accent: '#f59e0b',
  },
  profit: {
    title: 'PROFIT & LEAKAGE',
    question: 'Are we actually making money?',
    accent: '#22c55e',
  },
}

const PRESET_OPTIONS = [
  { id: '7d', label: 'Last 7D vs Prev 7D' },
  { id: 'mtd', label: 'MTD vs Prev Month' },
  { id: '30d', label: 'Last 30D vs Prev 30D' },
]

const PLATFORM_FILTER_OPTIONS = [
  { id: 'All', label: 'All Platforms' },
  { id: 'Swiggy Instamart', label: 'Swiggy Instamart' },
  { id: 'Blinkit', label: 'Blinkit' },
  { id: 'Amazon Vendor', label: 'Amazon Vendor' },
  { id: 'JioMart', label: 'JioMart' },
]

function formatTileValue(val, format, isEstimated = false) {
  if (val == null || !Number.isFinite(val)) return '—'
  const prefix = isEstimated ? '≈ ' : ''
  if (format === 'inr') {
    const abs = Math.abs(val)
    const sign = val < 0 ? '-' : ''
    if (abs >= 10000000) return `${prefix}${sign}₹${(abs / 10000000).toFixed(2)}Cr`
    if (abs >= 100000) return `${prefix}${sign}₹${(abs / 100000).toFixed(2)}L`
    return `${prefix}${sign}₹${Math.round(abs).toLocaleString('en-IN')}`
  }
  if (format === 'roas') return `${prefix}${val.toFixed(2)}x`
  if (format === 'pct') return `${prefix}${val.toFixed(1)}%`
  return `${prefix}${Math.round(val).toLocaleString('en-IN')}`
}

function Sparkline({ series = [], color = '#3b82f6' }) {
  if (!series || series.length < 2) {
    return <div style={{ width: 68, height: 24, borderBottom: '1px dashed #334155', opacity: 0.5 }} />
  }
  const vals = series.map(p => Number(p.value) || 0)
  const min = Math.min(...vals)
  const max = Math.max(...vals)
  const span = max - min || 1
  const w = 68
  const h = 24
  const pad = 2
  const pts = vals.map((v, idx) => {
    const x = pad + (idx / (vals.length - 1)) * (w - pad * 2)
    const y = h - pad - ((v - min) / span) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flexShrink: 0 }}>
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  )
}

function DeltaBadge({ delta, unit = '%', higherIsGood = true }) {
  if (delta == null || !Number.isFinite(delta)) {
    return <span style={{ fontSize: 10.5, color: '#64748b' }}>No prior baseline</span>
  }
  const positive = delta >= 0
  const good = higherIsGood == null ? null : (positive ? higherIsGood : !higherIsGood)
  const color = good == null ? '#94a3b8' : (good ? '#4ade80' : '#f87171')
  const bg = good == null ? 'rgba(148,163,184,0.12)' : (good ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.14)')
  const arrow = positive ? '↗' : '↘'
  const formatted = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}${unit}`
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '2px 7px', borderRadius: 12, fontSize: 10.5, fontWeight: 700, background: bg, color }}>
      {arrow} {formatted}
    </span>
  )
}

export function ExecutiveOverview({
  masterPoRows = [],
  extraData = null,
  globalPlatform = 'All',
  onSelectTab,
  onRefresh,
  isRefreshing = false,
}) {
  const salesFeed = useSalesFeed()
  const [preset, setPreset] = useState('7d')
  const [platformScope, setPlatformScope] = useState(globalPlatform || 'All')
  const [showHealthPanel, setShowHealthPanel] = useState(false)
  const [activeFormulaId, setActiveFormulaId] = useState(null)

  useEffect(() => {
    setPlatformScope(globalPlatform || 'All')
  }, [globalPlatform])

  const snapshot = useMemo(
    () => buildDashboardSnapshot({ masterPoRows, salesFeed, extraData, globalPlatform: platformScope }),
    [masterPoRows, salesFeed, extraData, platformScope],
  )

  const rulebook = useMemo(
    () => buildExecutiveRulebook({
      masterPoRows,
      salesFeed,
      extraData,
      snapshot,
      globalPlatform: platformScope,
      preset,
    }),
    [masterPoRows, salesFeed, extraData, snapshot, platformScope, preset],
  )

  const healthAudit = useMemo(
    () => buildDataHealthAudit({ masterPoRows, salesFeed, extraData, rulebook }),
    [masterPoRows, salesFeed, extraData, rulebook],
  )

  const alerts = useMemo(
    () => buildUnifiedActionAlerts({ snapshot, healthAudit }),
    [snapshot, healthAudit],
  )

  const healthColor = healthAudit.overallStatus === 'synced'
    ? '#4ade80'
    : healthAudit.overallStatus === 'attention'
      ? '#fbbf24'
      : '#f87171'
  const healthBg = healthAudit.overallStatus === 'synced'
    ? 'rgba(34,197,94,0.12)'
    : healthAudit.overallStatus === 'attention'
      ? 'rgba(245,158,11,0.14)'
      : 'rgba(239,68,68,0.14)'
  const healthLabel = healthAudit.overallStatus === 'synced'
    ? `Synced • Latest ${healthAudit.referenceIso || 'Today'}`
    : healthAudit.laggingFeeds.length > 0
      ? `Lag: ${healthAudit.laggingFeeds[0].label} (${healthAudit.laggingFeeds[0].latestDate || 'no date'})`
      : `${healthAudit.discrepancies.length} Data Check${healthAudit.discrepancies.length === 1 ? '' : 's'}`

  const groups = ['revenue', 'efficiency', 'profit']

  return (
    <section
      style={{
        background: 'linear-gradient(180deg, rgba(15,23,42,0.92) 0%, rgba(15,23,42,0.72) 100%)',
        border: '1px solid #334155',
        borderRadius: 14,
        padding: 18,
        marginBottom: 20,
      }}
    >
      {/* Top Executive Header + Data Health Strip */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f8fafc' }}>
              Business at a Glance
            </h2>
            <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>
              8 METRICS • ONE DEFINITION EACH
            </span>
            <button
              type="button"
              onClick={() => setShowHealthPanel(v => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                background: healthBg,
                color: healthColor,
                border: `1px solid ${healthColor}4d`,
              }}
            >
              <span>●</span>
              <span>{healthLabel}</span>
              <span style={{ fontSize: 10, opacity: 0.85 }}>{showHealthPanel ? '▲' : '▼'}</span>
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 4 }}>
            Window: <strong style={{ color: '#cbd5e1' }}>{rulebook.windows.current.label}</strong> vs{' '}
            <span>{rulebook.windows.previous.label}</span>
            {platformScope !== 'All' ? ` • Platform: ${platformScope}` : ''}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {PRESET_OPTIONS.map(opt => {
            const active = preset === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPreset(opt.id)}
                style={{
                  padding: '5px 11px',
                  borderRadius: 16,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: active ? 'rgba(59,130,246,0.2)' : '#1e293b',
                  color: active ? '#60a5fa' : '#94a3b8',
                  border: `1px solid ${active ? 'rgba(59,130,246,0.5)' : '#334155'}`,
                }}
              >
                {opt.label}
              </button>
            )
          })}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing || salesFeed?.loading}
              style={{
                padding: '5px 10px',
                borderRadius: 16,
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
                background: '#0f172a',
                color: '#cbd5e1',
                border: '1px solid #334155',
                opacity: (isRefreshing || salesFeed?.loading) ? 0.6 : 1,
              }}
            >
              ↻ Sync
            </button>
          )}
        </div>
      </div>

      {/* Platform Filter Pills */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 0.6, color: '#64748b', marginRight: 2 }}>
          PLATFORM
        </span>
        {PLATFORM_FILTER_OPTIONS.map(opt => {
          const active = platformScope === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPlatformScope(opt.id)}
              style={{
                padding: '4px 11px',
                borderRadius: 16,
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
                background: active ? 'rgba(59,130,246,0.2)' : '#111c2e',
                color: active ? '#60a5fa' : '#94a3b8',
                border: `1px solid ${active ? 'rgba(59,130,246,0.55)' : '#1e293b'}`,
              }}
            >
              {opt.label}
            </button>
          )
        })}
      </div>

      {/* Expandable Data Health & Reconciliation Panel */}
      {showHealthPanel && (
        <div
          style={{
            background: '#0b1220',
            border: '1px solid #334155',
            borderRadius: 10,
            padding: 12,
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
            <strong style={{ fontSize: 12, color: '#e2e8f0' }}>Feed Freshness &amp; Reconciliation Audit</strong>
            <span style={{ fontSize: 11, color: '#64748b' }}>Reference date: {healthAudit.referenceIso || '—'}</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 8, marginBottom: healthAudit.discrepancies.length ? 10 : 0 }}>
            {healthAudit.feeds.map(f => {
              const stColor = f.status === 'fresh' || f.status === 'ok'
                ? '#4ade80'
                : f.status === 'lag'
                  ? '#fbbf24'
                  : f.status === 'stale' || f.status === 'error'
                    ? '#f87171'
                    : '#94a3b8'
              return (
                <div key={f.id} style={{ background: '#111c2e', border: '1px solid #1e293b', borderRadius: 8, padding: '8px 10px', fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, color: '#e2e8f0', fontWeight: 600 }}>
                    <span>{f.label}</span>
                    <span style={{ color: stColor, textTransform: 'uppercase', fontSize: 10 }}>
                      {f.status === 'lag' || f.status === 'stale' ? `-${f.lagDays}d` : f.status}
                    </span>
                  </div>
                  <div style={{ color: '#94a3b8', marginTop: 3 }}>
                    {f.rows.toLocaleString()} rows · Latest: <strong style={{ color: '#cbd5e1' }}>{f.latestDate || '—'}</strong>
                  </div>
                </div>
              )
            })}
          </div>
          {healthAudit.discrepancies.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderTop: '1px solid #1e293b', paddingTop: 8 }}>
              {healthAudit.discrepancies.map(d => (
                <div key={d.id} style={{ fontSize: 11.5, color: '#fbbf24' }}>
                  <strong>⚠ {d.title}:</strong> <span style={{ color: '#cbd5e1' }}>{d.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3 Question-Driven Metric Groups (8 Tiles Total) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {groups.map(groupKey => {
          const meta = GROUP_META[groupKey]
          const groupTiles = rulebook.tiles.filter(t => t.group === groupKey)
          return (
            <div key={groupKey}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
                <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 0.8, color: meta.accent }}>
                  ● {meta.title}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#cbd5e1' }}>
                  {meta.question}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(225px, 1fr))', gap: 10 }}>
                {groupTiles.map(tile => {
                  const isFormulaOpen = activeFormulaId === tile.id
                  const sparkColor = tile.deltaPct == null
                    ? meta.accent
                    : tile.higherIsGood == null
                      ? meta.accent
                      : ((tile.deltaPct >= 0 ? tile.higherIsGood : !tile.higherIsGood) ? '#22c55e' : '#ef4444')
                  return (
                    <div
                      key={tile.id}
                      style={{
                        background: '#111c2e',
                        border: `1px solid ${isFormulaOpen ? meta.accent : '#1e293b'}`,
                        borderRadius: 10,
                        padding: '12px 14px',
                        position: 'relative',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      {/* Tile Header: Label + Channel Pills + Formula Toggle */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>{tile.label}</span>
                          {tile.channels.map(ch => (
                            <span
                              key={ch}
                              style={{
                                fontSize: 9.5,
                                fontWeight: 700,
                                padding: '1px 5px',
                                borderRadius: 4,
                                background: 'rgba(148,163,184,0.14)',
                                color: '#cbd5e1',
                              }}
                            >
                              {ch}
                            </span>
                          ))}
                        </div>
                        <button
                          type="button"
                          title={tile.formula}
                          onClick={() => setActiveFormulaId(prev => (prev === tile.id ? null : tile.id))}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: '50%',
                            border: '1px solid #334155',
                            background: isFormulaOpen ? `${meta.accent}33` : '#0f172a',
                            color: isFormulaOpen ? meta.accent : '#94a3b8',
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                            flexShrink: 0,
                            lineHeight: 1,
                          }}
                        >
                          i
                        </button>
                      </div>

                      {/* Headline Value + Sparkline */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <div style={{ fontSize: 22, fontWeight: 800, color: '#f8fafc', fontVariantNumeric: 'tabular-nums', letterSpacing: -0.3 }}>
                          {formatTileValue(tile.value, tile.format, tile.isEstimated)}
                        </div>
                        <Sparkline series={tile.sparkline} color={sparkColor} />
                      </div>

                      {/* Delta + Prior Baseline */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <DeltaBadge delta={tile.deltaPct} unit={tile.deltaUnit} higherIsGood={tile.higherIsGood} />
                        {tile.prevValue != null && (
                          <span style={{ fontSize: 11, color: '#64748b' }}>
                            Was {formatTileValue(tile.prevValue, tile.format, false)}
                          </span>
                        )}
                      </div>

                      {isFormulaOpen && (
                        <div
                          style={{
                            marginTop: 4,
                            paddingTop: 8,
                            borderTop: '1px solid #1e293b',
                            fontSize: 11,
                            color: '#cbd5e1',
                            lineHeight: 1.45,
                          }}
                        >
                          <div><strong style={{ color: meta.accent }}>Rule:</strong> {tile.formula}</div>
                          <div style={{ color: '#64748b', marginTop: 2 }}>Sources: {tile.sources.join(' · ')}</div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* Unified Always-On Action Strip */}
      {alerts.length > 0 && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #1e293b', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 10.5, fontWeight: 700, color: '#94a3b8', letterSpacing: 0.5 }}>ACTION ALERTS</span>
          {alerts.map(al => {
            const c = al.severity === 'critical' ? '#f87171' : al.severity === 'warn' ? '#fbbf24' : '#38bdf8'
            return (
              <button
                key={al.id}
                type="button"
                onClick={() => onSelectTab?.(al.tab)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: `${c}1a`,
                  color: c,
                  border: `1px solid ${c}4d`,
                }}
              >
                <span>{al.label}</span>
                <span style={{ opacity: 0.8 }}>→</span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
