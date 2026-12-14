import { useState, useMemo } from 'react'
import {
  ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Legend, ReferenceLine, Cell,
} from 'recharts'
import { buildTrendSeries } from '../../lib/ads/adsMetrics'
import { DataTable } from '../DataTable'
import { ChartEmpty } from '../ui'
import { cardStyle, formatINR, formatNum, roasTone } from './adsUiUtils'

function funnelRoleForAdType(adType = '') {
  const s = String(adType).toUpperCase()
  if (s.includes('PRODUCT_LISTING') || s.includes('CPC') || s.includes('SP')) return 'Bottom Funnel · Search & High Intent'
  if (s.includes('RECOMMENDATION') || s.includes('SD')) return 'Mid Funnel · Cross-Sell & Retargeting'
  return 'Top Funnel · Brand Discovery & Reach'
}

export function AdsCampaignsView({ campaigns = [], filteredRawRows = [], cfg }) {
  const [actionFilter, setActionFilter] = useState('All')
  const [selectedCampaignKey, setSelectedCampaignKey] = useState(null)

  const actions = useMemo(() => {
    const counts = new Map()
    for (const c of campaigns) counts.set(c.action, (counts.get(c.action) || 0) + 1)
    return [...counts.entries()]
  }, [campaigns])

  const shownCampaigns = useMemo(
    () => (actionFilter === 'All' ? campaigns : campaigns.filter(c => c.action === actionFilter)),
    [campaigns, actionFilter],
  )

  const selectedCampaign = useMemo(
    () => campaigns.find(c => c.key === selectedCampaignKey) || null,
    [campaigns, selectedCampaignKey],
  )

  const selectedTrend = useMemo(() => {
    if (!selectedCampaign) return []
    const matchRows = filteredRawRows.filter(r =>
      (r.channel_label || `${r.platform} ${r.account_type}`) === selectedCampaign.channelLabel
      && (r.campaign_id === selectedCampaign.campaignId || r.campaign_name === selectedCampaign.campaignName),
    )
    return buildTrendSeries(matchRows, { granularity: 'auto' })
  }, [selectedCampaign, filteredRawRows])

  const top10 = useMemo(
    () => [...campaigns].filter(c => c.hasRevenue && c.spend >= 500).sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0)).slice(0, 10),
    [campaigns],
  )
  const bottom10 = useMemo(
    () => [...campaigns].filter(c => c.hasRevenue && c.spend >= 500).sort((a, b) => (a.roas ?? 0) - (b.roas ?? 0)).slice(0, 10),
    [campaigns],
  )

  const columns = [
    {
      key: 'campaignName',
      label: 'Campaign · Channel',
      accessor: r => r.campaignName,
      render: r => (
        <div style={{ whiteSpace: 'normal', maxWidth: 240 }}>
          <div style={{ fontWeight: 700, color: '#f1f5f9', fontSize: 12 }}>{r.campaignName}</div>
          <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>
            <span style={{ color: '#38bdf8', fontWeight: 600 }}>{r.channelLabel}</span> · {r.adType}
            {r.status ? ` · ${r.status.replace('CAMPAIGN_STATUS_', '')}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'action',
      label: 'Decision',
      accessor: r => r.action,
      render: r => (
        <div style={{ whiteSpace: 'normal', maxWidth: 200 }}>
          <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: `${r.color}20`, color: r.color, border: `1px solid ${r.color}44` }}>
            {r.action}
          </span>
          <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2 }}>{r.reason}</div>
        </div>
      ),
    },
    {
      key: 'spend',
      label: 'Spend',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => <strong style={{ color: '#e2e8f0' }}>{formatINR(r.spend)}</strong>,
    },
    {
      key: 'adRevenue',
      label: 'Ad Revenue',
      align: 'right',
      accessor: r => r.adRevenue ?? -1,
      exportAccessor: r => r.adRevenue != null ? Math.round(r.adRevenue) : '',
      render: r => <span style={{ color: r.hasRevenue ? '#4ade80' : '#64748b', fontWeight: 700 }}>{r.hasRevenue ? formatINR(r.adRevenue) : 'N/A'}</span>,
    },
    {
      key: 'roas',
      label: 'ROAS',
      align: 'right',
      accessor: r => r.roas ?? -1,
      exportAccessor: r => r.roas != null ? Number(r.roas.toFixed(2)) : '',
      render: r => {
        const tone = roasTone(r.roas, cfg)
        return (
          <span style={{ padding: '3px 7px', borderRadius: 6, background: tone.bg, color: tone.color, fontWeight: 800, fontSize: 12 }}>
            {r.roas != null ? `${r.roas.toFixed(2)}x` : 'N/A'}
          </span>
        )
      },
    },
    {
      key: 'ctrOrAtc',
      label: 'CTR / ATC %',
      align: 'right',
      accessor: r => r.ctr ?? r.atcRate ?? -1,
      exportAccessor: r => r.ctr != null ? Number(r.ctr.toFixed(2)) : r.atcRate != null ? Number(r.atcRate.toFixed(2)) : '',
      render: r => {
        const val = r.ctr ?? r.atcRate
        const tag = r.ctr != null ? 'CTR' : r.atcRate != null ? 'ATC' : ''
        if (val == null) return <span style={{ color: '#64748b' }}>—</span>
        const c = val >= 2 ? '#4ade80' : val >= 0.8 ? '#facc15' : '#f87171'
        return <span style={{ color: c, fontWeight: 600 }}>{val.toFixed(2)}% <span style={{ fontSize: 9, color: '#94a3b8' }}>{tag}</span></span>
      },
    },
    {
      key: 'cvrOrUnit',
      label: 'CVR / Unit %',
      align: 'right',
      accessor: r => r.cvr ?? r.unitPerImprPct ?? -1,
      exportAccessor: r => r.cvr != null ? Number(r.cvr.toFixed(2)) : r.unitPerImprPct != null ? Number(r.unitPerImprPct.toFixed(2)) : '',
      render: r => {
        const val = r.cvr ?? r.unitPerImprPct
        const tag = r.cvr != null ? 'CVR' : r.unitPerImprPct != null ? 'U/Impr' : ''
        if (val == null) return <span style={{ color: '#64748b' }}>—</span>
        const c = val >= 15 ? '#4ade80' : val >= 1 ? '#facc15' : '#f87171'
        return <span style={{ color: c, fontWeight: 600 }}>{val.toFixed(2)}% <span style={{ fontSize: 9, color: '#94a3b8' }}>{tag}</span></span>
      },
    },
    {
      key: 'clicksOrImpr',
      label: 'Impr / Clicks',
      align: 'right',
      accessor: r => r.clicks ?? r.impressions ?? 0,
      exportAccessor: r => r.clicks ?? r.impressions ?? 0,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{r.impressions != null ? `${formatNum(r.impressions)} impr` : `${formatNum(r.clicks)} clicks`}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.cpc != null ? `CPC ₹${r.cpc.toFixed(1)}` : r.cpm != null ? `CPM ₹${Math.round(r.cpm)}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'conversionsCount',
      label: 'Orders / Units',
      align: 'right',
      accessor: r => r.conversionsCount,
      exportAccessor: r => r.conversionsCount,
      render: r => (
        <span style={{ fontWeight: 700, color: r.conversionsCount > 0 ? '#e2e8f0' : '#f87171' }}>
          {r.hasOrders ? `${formatNum(r.orders)} ord` : r.hasUnits ? `${formatNum(r.units)} u` : '—'}
        </span>
      ),
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
              Campaign Performance &amp; Decision Matrix ({shownCampaigns.length} campaigns)
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Click any row to inspect that campaign&apos;s period-by-period trend chart · Heatmap coded against Target {cfg.targetRoas}x &amp; Break-Even {cfg.breakEvenRoas.toFixed(1)}x.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setActionFilter('All')}
              style={{
                padding: '4px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                border: `1px solid ${actionFilter === 'All' ? '#38bdf8' : '#334155'}`,
                background: actionFilter === 'All' ? 'rgba(56,189,248,0.18)' : '#0f172a',
                color: actionFilter === 'All' ? '#38bdf8' : '#94a3b8',
              }}
            >
              All ({campaigns.length})
            </button>
            {actions.map(([act, cnt]) => {
              const active = actionFilter === act
              return (
                <button
                  key={act}
                  type="button"
                  onClick={() => setActionFilter(active ? 'All' : act)}
                  style={{
                    padding: '4px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                    background: active ? 'rgba(56,189,248,0.18)' : '#0f172a',
                    color: active ? '#f1f5f9' : '#94a3b8',
                  }}
                >
                  {act} ({cnt})
                </button>
              )
            })}
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={shownCampaigns}
          pageSize={15}
          filename="ads_campaign_performance.csv"
          onRowClick={r => setSelectedCampaignKey(prev => (prev === r.key ? null : r.key))}
          emptyMessage="No campaigns match filters."
        />
      </div>

      {/* CLICKED CAMPAIGN TREND DRILLDOWN */}
      {selectedCampaign && (
        <div style={{ ...cardStyle, borderColor: '#38bdf8' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#38bdf8' }}>
                Campaign Trend: {selectedCampaign.campaignName} ({selectedCampaign.channelLabel})
              </h3>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Spend: {formatINR(selectedCampaign.spend)} · Rev: {selectedCampaign.hasRevenue ? formatINR(selectedCampaign.adRevenue) : 'N/A'} · Decision: {selectedCampaign.action}
              </div>
            </div>
            <button type="button" onClick={() => setSelectedCampaignKey(null)} style={{ background: '#0f172a', border: '1px solid #334155', color: '#cbd5e1', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12 }}>
              ✕ Close
            </button>
          </div>
          {selectedTrend.length === 0 ? (
            <ChartEmpty icon="📈" message="No time-series points for this campaign" />
          ) : (
            <div style={{ height: 240 }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={selectedTrend} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                  <XAxis dataKey="period" stroke="#94a3b8" fontSize={11} />
                  <YAxis yAxisId="left" stroke="#94a3b8" fontSize={11} tickFormatter={v => formatINR(v, { compact: true })} />
                  <YAxis yAxisId="right" orientation="right" stroke="#facc15" fontSize={11} tickFormatter={v => `${v}x`} />
                  <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <ReferenceLine yAxisId="right" y={cfg.targetRoas} stroke="#4ade80" strokeDasharray="4 4" />
                  <Bar yAxisId="left" dataKey="spend" name="Spend (₹)" fill="#3b82f6" />
                  <Bar yAxisId="left" dataKey="adRevenue" name="Ad Revenue (₹)" fill="#10b981" />
                  <Line yAxisId="right" type="monotone" dataKey="roas" name="ROAS" stroke="#facc15" strokeWidth={2} connectNulls />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* TOP 10 vs BOTTOM 10 CAMPAIGNS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        {[
          { title: '🏆 Top 10 Campaigns by ROAS (Spend ≥ ₹500)', rows: top10, pos: true },
          { title: '⚠️ Bottom 10 Campaigns by ROAS (Spend ≥ ₹500)', rows: bottom10, pos: false },
        ].map(panel => (
          <div key={panel.title} style={cardStyle}>
            <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>{panel.title}</h3>
            {panel.rows.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>No revenue-attributed campaigns ≥ ₹500 in current scope.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {panel.rows.map(c => (
                  <div
                    key={c.key}
                    onClick={() => setSelectedCampaignKey(c.key)}
                    style={{ background: '#0f172a', padding: '8px 10px', borderRadius: 8, border: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, cursor: 'pointer' }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.campaignName}</div>
                      <div style={{ fontSize: 10, color: '#94a3b8' }}>{c.channelLabel} · Spend {formatINR(c.spend)} → Rev {formatINR(c.adRevenue)}</div>
                    </div>
                    <span style={{ fontWeight: 800, fontSize: 12, color: roasTone(c.roas, cfg).color, whiteSpace: 'nowrap' }}>
                      {c.roas?.toFixed(2)}x
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function AdsAdTypesView({ adTypes = [], cfg }) {
  const columns = [
    {
      key: 'adType',
      label: 'Ad Type & Channel',
      accessor: r => r.adType,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.adType}</div>
          <div style={{ fontSize: 10, color: '#38bdf8' }}>{r.channelLabel}</div>
        </div>
      ),
    },
    {
      key: 'funnelRole',
      label: 'Funnel Role',
      accessor: r => funnelRoleForAdType(r.adType),
      render: r => <span style={{ fontSize: 11, color: '#cbd5e1' }}>{funnelRoleForAdType(r.adType)}</span>,
    },
    {
      key: 'spend',
      label: 'Spend (Share)',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => (
        <div>
          <div style={{ fontWeight: 700 }}>{formatINR(r.spend)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.spendSharePct?.toFixed(1) ?? 0}% share</div>
        </div>
      ),
    },
    {
      key: 'adRevenue',
      label: 'Ad Revenue',
      align: 'right',
      accessor: r => r.adRevenue ?? -1,
      exportAccessor: r => r.adRevenue != null ? Math.round(r.adRevenue) : '',
      render: r => <span style={{ fontWeight: 700, color: r.hasRevenue ? '#4ade80' : '#64748b' }}>{r.hasRevenue ? formatINR(r.adRevenue) : 'N/A'}</span>,
    },
    {
      key: 'roas',
      label: 'ROAS',
      align: 'right',
      accessor: r => r.roas ?? -1,
      exportAccessor: r => r.roas != null ? Number(r.roas.toFixed(2)) : '',
      render: r => {
        const tone = roasTone(r.roas, cfg)
        return <span style={{ fontWeight: 800, color: tone.color }}>{r.roas != null ? `${r.roas.toFixed(2)}x` : 'N/A'}</span>
      },
    },
    {
      key: 'efficiency',
      label: 'CPM / CPC',
      align: 'right',
      accessor: r => r.cpm ?? r.cpc ?? 0,
      exportAccessor: r => r.cpm ?? r.cpc ?? 0,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{r.cpm != null ? `CPM ₹${Math.round(r.cpm)}` : r.cpc != null ? `CPC ₹${r.cpc.toFixed(1)}` : '—'}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.ctr != null ? `CTR ${r.ctr.toFixed(2)}%` : r.atcRate != null ? `ATC ${r.atcRate.toFixed(2)}%` : ''}</div>
        </div>
      ),
    },
    {
      key: 'conversions',
      label: 'Orders / Units',
      align: 'right',
      accessor: r => r.conversionsCount,
      exportAccessor: r => r.conversionsCount,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{r.hasOrders ? `${formatNum(r.orders)} ord` : r.hasUnits ? `${formatNum(r.units)} units` : '—'}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.cvr != null ? `CVR ${r.cvr.toFixed(1)}%` : r.unitPerImprPct != null ? `U/Impr ${r.unitPerImprPct.toFixed(2)}%` : ''}</div>
        </div>
      ),
    },
  ]

  const roasChartData = adTypes.filter(a => a.roas != null).map(a => ({
    label: `${a.channelLabel} · ${a.adType}`,
    roas: Number(a.roas.toFixed(2)),
  }))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={cardStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
          Ad Type &amp; Funnel Comparison (Listing vs Recommendation vs Brand Booster vs Instamart / Amazon Formats)
        </h2>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: '#94a3b8' }}>
          Compares search/listing capture vs browse/cross-sell placements vs awareness formats cleanly within their native metrics.
        </p>
        <DataTable columns={columns} rows={adTypes} pageSize={15} filename="ads_type_comparison.csv" emptyMessage="No ad types match filters." />
      </div>

      <div style={cardStyle}>
        <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>ROAS by Ad Format (Target {cfg.targetRoas}x)</h3>
        {roasChartData.length === 0 ? (
          <ChartEmpty icon="🎯" message="No revenue-attributed ad formats in current filter" />
        ) : (
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={roasChartData} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={10} />
                <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `${v}x`} />
                <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} formatter={v => `${v}x`} />
                <ReferenceLine y={cfg.targetRoas} stroke="#4ade80" strokeDasharray="4 4" />
                <ReferenceLine y={cfg.breakEvenRoas} stroke="#f87171" strokeDasharray="2 3" />
                <Bar dataKey="roas" name="ROAS" radius={[4, 4, 0, 0]}>
                  {roasChartData.map((r, i) => <Cell key={i} fill={roasTone(r.roas, cfg).color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  )
}
