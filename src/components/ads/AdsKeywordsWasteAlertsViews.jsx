import { useState, useMemo, useEffect } from 'react'
import {
  deriveKeywordRecommendations,
  computeWastedSpendAndOpportunities,
  buildConsultantSummary,
} from '../../lib/ads/adsInsights'
import { DataTable } from '../DataTable'
import { StatCard } from '../ui'
import { cardStyle, controlStyle, downloadAdsCsv, formatINR, formatNum, roasTone } from './adsUiUtils'

const TRACKER_STORAGE_KEY = 'arra_ads_action_tracker_v1'

export function AdsKeywordsView({
  keywords = [],
  cfg,
  selectedPlatform = 'All',
  onSelectPlatform,
  platformOptions = [],
  selectedCampaign = 'All',
  onSelectCampaign,
  campaignOptions = [],
}) {
  const [kwStatus, setKwStatus] = useState('All')
  const recs = useMemo(() => deriveKeywordRecommendations(keywords, cfg), [keywords, cfg])

  const kwChannels = useMemo(() => {
    const base = platformOptions.length > 0 ? platformOptions : ['All', 'Blinkit', 'Blinkit Vendor', 'Blinkit Seller']
    return base.filter(p => p === 'All' || /blinkit/i.test(p) || p === selectedPlatform)
  }, [platformOptions, selectedPlatform])

  const campaignChoices = useMemo(() => {
    const base = campaignOptions.length > 0 ? campaignOptions : ['All']
    return selectedCampaign && !base.includes(selectedCampaign) ? ['All', selectedCampaign, ...base.filter(c => c !== 'All')] : base
  }, [campaignOptions, selectedCampaign])

  const renderPlatformCampaignControls = () => (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      {typeof onSelectPlatform === 'function' && kwChannels.length > 1 && (
        <div
          aria-label="Keyword platform filter"
          style={{ display: 'flex', gap: 4, flexWrap: 'wrap', background: '#0f172a', padding: 3, borderRadius: 10, border: '1px solid #334155' }}
        >
          {kwChannels.map(p => {
            const active = selectedPlatform === p
            const label = p === 'All' ? 'All Channels' : p === 'Blinkit' ? 'Blinkit (All)' : p
            return (
              <button
                key={p}
                type="button"
                onClick={() => onSelectPlatform(p)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 7,
                  border: 'none',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: active ? '#3b82f6' : 'transparent',
                  color: active ? '#fff' : '#94a3b8',
                }}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
      {typeof onSelectCampaign === 'function' && campaignChoices.length > 1 && (
        <select
          aria-label="Keyword campaign filter"
          value={selectedCampaign}
          onChange={e => onSelectCampaign(e.target.value)}
          style={{ ...controlStyle, minWidth: 190, maxWidth: 270, fontSize: 11, padding: '5px 8px' }}
        >
          {campaignChoices.map(c => (
            <option key={c} value={c}>
              {c === 'All' ? 'All Keyword Campaigns' : c}
            </option>
          ))}
        </select>
      )}
    </div>
  )

  const totalExcessSpend = useMemo(
    () => (recs.roasImprovement || []).reduce((s, r) => s + (r.spendExcess || 0), 0),
    [recs.roasImprovement],
  )

  const handleExportKeywordPlan = () => {
    const planRows = [
      ...(recs.roasImprovement || []).map(r => ({
        bucket: 'ROAS Fix',
        channel: r.channel,
        campaign: r.campaignListText || r.campaignName || '',
        currentKeyword: r.keyword,
        currentSpend: Math.round(r.spend || 0),
        currentRoas: r.roas != null ? r.roas.toFixed(2) : '',
        targetCpm: r.targetCpm ?? '',
        suggestedKeyword: r.suggestedKeyword || '',
        source: r.suggestionSource || r.source,
        action: r.action,
      })),
      ...(recs.dataBacked || []).map(d => ({
        bucket: 'Scale Winner',
        channel: d.channel || selectedPlatform,
        campaign: d.campaignListText || d.campaignName || '',
        currentKeyword: d.keyword,
        currentSpend: Math.round(d.spend || 0),
        currentRoas: d.roas != null ? d.roas.toFixed(2) : '',
        targetCpm: '',
        suggestedKeyword: d.keyword,
        source: d.source,
        action: d.action,
      })),
      ...(recs.ideasToTest || []).map(d => ({
        bucket: 'New Keyword Test',
        channel: selectedPlatform,
        campaign: selectedCampaign && selectedCampaign !== 'All' ? selectedCampaign : '',
        currentKeyword: '',
        currentSpend: '',
        currentRoas: '',
        targetCpm: '',
        suggestedKeyword: d.keyword,
        source: d.source,
        action: `${d.basis} — ${d.action}`,
      })),
      ...(recs.negatives || []).map(k => ({
        bucket: 'Negative / Pause',
        channel: k.channelLabel || selectedPlatform,
        campaign: k.campaignListText || k.campaignName || '',
        currentKeyword: k.keyword,
        currentSpend: Math.round(k.spend || 0),
        currentRoas: k.roas != null ? k.roas.toFixed(2) : '0.00',
        targetCpm: '',
        suggestedKeyword: `Negative: ${k.keyword}`,
        source: 'Data-backed',
        action: `${formatNum(k.impressions)} impr, 0 units — pause or add negative exact`,
      })),
    ]
    downloadAdsCsv(
      'ads_roas_keyword_playbook.csv',
      [
        { key: 'bucket', label: 'Bucket' },
        { key: 'channel', label: 'Channel' },
        { key: 'campaign', label: 'Campaign Name' },
        { key: 'currentKeyword', label: 'Current Keyword' },
        { key: 'currentSpend', label: 'Current Spend (INR)' },
        { key: 'currentRoas', label: 'Current ROAS' },
        { key: 'targetCpm', label: 'Target CPM (INR)' },
        { key: 'suggestedKeyword', label: 'Suggested Keyword' },
        { key: 'source', label: 'Validation Label' },
        { key: 'action', label: 'Recommended Action' },
      ],
      planRows,
    )
  }

  const statusCounts = useMemo(() => {
    const map = new Map()
    for (const k of keywords) map.set(k.status, (map.get(k.status) || 0) + 1)
    return [...map.entries()]
  }, [keywords])

  const shownKeywords = useMemo(
    () => (kwStatus === 'All' ? keywords : keywords.filter(k => k.status === kwStatus)),
    [keywords, kwStatus],
  )

  const columns = [
    {
      key: 'keyword',
      label: 'Keyword · Campaign · Channel',
      accessor: r => `${r.keyword} ${r.campaignListText || ''}`,
      exportAccessor: r => `${r.keyword} | Campaign: ${r.campaignListText || '—'} | ${r.channelLabel}`,
      render: r => (
        <div style={{ whiteSpace: 'normal', maxWidth: 230 }}>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.keyword}</div>
          {r.campaignListText && r.campaignListText !== '—' && (
            <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 1 }} title={r.campaignListText}>
              <span style={{ color: '#94a3b8' }}>Campaign:</span> {r.campaignListText}
            </div>
          )}
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            <span style={{ color: '#38bdf8' }}>{r.channelLabel}</span> · {r.matchType}
            {r.avgPosition != null ? ` · Pos #${r.avgPosition.toFixed(1)}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Class · Bid Direction',
      accessor: r => r.status,
      render: r => (
        <div style={{ whiteSpace: 'normal', maxWidth: 210 }}>
          <span style={{ display: 'inline-block', padding: '1px 7px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: `${r.color}20`, color: r.color, border: `1px solid ${r.color}44` }}>
            {r.status}
          </span>
          <div style={{ fontSize: 10, fontWeight: 700, color: '#cbd5e1', marginTop: 2 }}>{r.bidDirection}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.reason}</div>
        </div>
      ),
    },
    {
      key: 'impressions',
      label: 'Impr / CPM',
      align: 'right',
      accessor: r => r.impressions ?? 0,
      exportAccessor: r => r.impressions ?? 0,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{formatNum(r.impressions)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.cpm != null ? `CPM ₹${Math.round(r.cpm)}` : ''}</div>
        </div>
      ),
    },
    {
      key: 'addToCarts',
      label: 'ATC / Rate',
      align: 'right',
      accessor: r => r.addToCarts ?? 0,
      exportAccessor: r => r.addToCarts ?? 0,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{formatNum(r.addToCarts)} ATC</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.atcRate != null ? `${r.atcRate.toFixed(2)}%` : ''}</div>
        </div>
      ),
    },
    {
      key: 'units',
      label: 'Units Sold',
      align: 'right',
      accessor: r => r.units ?? 0,
      exportAccessor: r => r.units ?? 0,
      render: r => <strong style={{ color: (r.units ?? 0) > 0 ? '#e2e8f0' : '#f87171' }}>{formatNum(r.units)}</strong>,
    },
    {
      key: 'spend',
      label: 'Current Spend',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => <span style={{ fontWeight: 600 }}>{formatINR(r.spend)}</span>,
    },
    {
      key: 'suggestedSpend',
      label: 'Suggested Spend & Bid (ROAS / Conv)',
      align: 'right',
      accessor: r => r.suggestedSpend ?? Math.round(r.spend),
      exportAccessor: r => r.suggestedSpend != null ? `${Math.round(r.suggestedSpend)}${r.suggestedCpm != null ? ` | Target CPM ${Math.round(r.suggestedCpm)}` : ''} | ${r.bidActionNote || ''}` : '',
      render: r => {
        const delta = r.spendDelta ?? 0
        const deltaColor = delta > 0 ? '#4ade80' : delta < 0 ? '#f87171' : '#38bdf8'
        return (
          <div style={{ fontSize: 11, maxWidth: 230, marginLeft: 'auto', whiteSpace: 'normal', textAlign: 'right' }}>
            <div style={{ fontWeight: 800, color: deltaColor }}>
              {r.suggestedSpend === 0 ? '₹0 (Pause)' : formatINR(r.suggestedSpend)}
              {delta !== 0 && r.suggestedSpend !== 0 && (
                <span style={{ fontSize: 10, fontWeight: 600, marginLeft: 4 }}>
                  ({delta > 0 ? '+' : ''}{formatINR(delta)})
                </span>
              )}
            </div>
            {r.suggestedCpm != null && (
              <div style={{ fontSize: 10, color: '#facc15', fontWeight: 700 }}>
                {r.suggestedCpm === 0 ? 'Bid: Pause / Negate' : `Bid CPM: ₹${formatNum(r.suggestedCpm)}`}
              </div>
            )}
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 1 }}>{r.bidActionNote}</div>
          </div>
        )
      },
    },
    {
      key: 'adRevenue',
      label: 'Ad Revenue',
      align: 'right',
      accessor: r => Math.round(r.adRevenue ?? 0),
      exportAccessor: r => Math.round(r.adRevenue ?? 0),
      render: r => <strong style={{ color: '#4ade80' }}>{formatINR(r.adRevenue)}</strong>,
    },
    {
      key: 'roas',
      label: 'ROAS',
      align: 'right',
      accessor: r => r.roas ?? 0,
      exportAccessor: r => r.roas != null ? Number(r.roas.toFixed(2)) : '',
      render: r => {
        const tone = roasTone(r.roas, cfg)
        return (
          <span style={{ padding: '3px 7px', borderRadius: 6, background: tone.bg, color: tone.color, fontWeight: 800 }}>
            {r.roas != null ? `${r.roas.toFixed(2)}x` : '0.00x'}
          </span>
        )
      },
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ROAS IMPROVEMENT & SUGGESTED KEYWORDS PLAYBOOK */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
              Suggested Keywords &amp; ROAS Improvement Playbook
              {selectedPlatform && selectedPlatform !== 'All' ? ` — ${selectedPlatform}` : ''}
              {selectedCampaign && selectedCampaign !== 'All' ? ` · ${selectedCampaign}` : ''}
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Target ROAS <strong style={{ color: '#4ade80' }}>{cfg.targetRoas}x</strong> · Reallocates{' '}
              <strong style={{ color: '#facc15' }}>{formatINR(totalExcessSpend)}</strong> excess spend from sub-target terms into higher-intent exact &amp; long-tail keywords.
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {renderPlatformCampaignControls()}
            <button
              type="button"
              onClick={handleExportKeywordPlan}
              style={{ ...controlStyle, cursor: 'pointer', fontWeight: 700, background: 'rgba(16,185,129,0.16)', border: '1px solid rgba(16,185,129,0.4)', color: '#34d399' }}
            >
              ⬇ Export Keyword Plan (CSV)
            </button>
          </div>
        </div>

        {/* High-Spend Sub-Target ROAS Fixes */}
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#facc15', marginBottom: 8 }}>
            🎯 Top Keyword Fixes to Improve ROAS ({(recs.roasImprovement || []).length}) — Cap Over-Bidding CPM &amp; Shift to Suggested Terms
          </div>
          {(recs.roasImprovement || []).length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8', background: '#0f172a', padding: 10, borderRadius: 8 }}>
              No high-spend keywords below {cfg.targetRoas}x Target ROAS under the active platform filter.
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 8 }}>
              {recs.roasImprovement.slice(0, 6).map((r, i) => (
                <div key={i} style={{ background: '#0f172a', padding: 10, borderRadius: 8, border: '1px solid rgba(250,204,21,0.25)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                    <div>
                      <strong style={{ color: '#f1f5f9', fontSize: 12 }}>{r.keyword}</strong>
                      <span style={{ fontSize: 10, color: '#38bdf8', marginLeft: 6 }}>{r.channel}</span>
                      {r.campaignListText && r.campaignListText !== '—' && (
                        <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 2 }}>
                          Campaign: <strong style={{ color: '#e2e8f0' }}>{r.campaignListText}</strong>
                        </div>
                      )}
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 800, color: (r.roas ?? 0) < cfg.breakEvenRoas ? '#f87171' : '#facc15', whiteSpace: 'nowrap' }}>
                      {(r.roas ?? 0).toFixed(2)}x ROAS
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                    {formatINR(r.spend)} spend → {formatINR(r.adRevenue)} rev
                    {r.targetCpm != null && r.cpm ? ` · CPM ₹${Math.round(r.cpm)} → target ₹${r.targetCpm}` : ''}
                  </div>
                  <div style={{ fontSize: 11, color: '#c084fc', marginTop: 4 }}>
                    → Try: <strong>{r.suggestedKeyword}</strong>
                    {r.matchedWinnerCampaign ? ` (${r.matchedWinnerCampaign})` : ''}{' '}
                    <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 6, background: r.suggestionSource?.startsWith('Data-backed') ? 'rgba(74,222,128,0.15)' : 'rgba(192,132,252,0.15)', color: r.suggestionSource?.startsWith('Data-backed') ? '#4ade80' : '#c084fc' }}>
                      {r.suggestionSource}
                    </span>
                  </div>
                  <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 3 }}>{r.action}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3-Column Scale / Test Ideas / Negatives */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 12 }}>
          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10, border: '1px solid #1e293b' }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#4ade80' }}>
              ✅ Data-Backed Keywords to Scale ({recs.dataBacked.length})
            </h3>
            {recs.dataBacked.length === 0 ? (
              <div style={{ fontSize: 11, color: '#94a3b8' }}>No keywords currently exceed {cfg.targetRoas}x Target ROAS under this filter.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                {recs.dataBacked.map((d, i) => (
                  <div key={i} style={{ background: '#1e293b', padding: 8, borderRadius: 7 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <div>
                        <strong style={{ color: '#f1f5f9', fontSize: 12 }}>{d.keyword}</strong>
                        {d.campaignName && d.campaignName !== '—' && (
                          <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 1 }}>Campaign: {d.campaignName}</div>
                        )}
                      </div>
                      <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'rgba(74,222,128,0.15)', color: '#4ade80', fontWeight: 700, alignSelf: 'flex-start' }}>{d.source}</span>
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{d.basis}</div>
                    <div style={{ fontSize: 11, color: '#38bdf8', marginTop: 2 }}>{d.action}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10, border: '1px solid #1e293b' }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#c084fc' }}>
              🧪 Suggested New Keywords to Test ({recs.ideasToTest.length})
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
              {recs.ideasToTest.map((d, i) => (
                <div key={i} style={{ background: '#1e293b', padding: 8, borderRadius: 7 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <strong style={{ color: '#f1f5f9', fontSize: 12 }}>{d.keyword}</strong>
                    <span style={{ fontSize: 9, padding: '1px 6px', borderRadius: 8, background: 'rgba(192,132,252,0.15)', color: '#c084fc', fontWeight: 700 }}>{d.source}</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{d.basis}</div>
                  <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>{d.action}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10, border: '1px solid #1e293b' }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#f87171' }}>
              🚫 Suggested Negative / Pause Terms ({recs.negatives.length})
            </h3>
            {recs.negatives.length === 0 ? (
              <div style={{ fontSize: 11, color: '#94a3b8' }}>No keywords spent ≥ ₹{cfg.zeroOrderSpendThreshold} with 0 units under this filter.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 240, overflowY: 'auto' }}>
                {recs.negatives.map((k, i) => (
                  <div key={i} style={{ background: '#1e293b', padding: 8, borderRadius: 7, border: '1px solid rgba(248,113,113,0.28)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <div>
                        <strong style={{ color: '#fca5a5', fontSize: 12 }}>{k.keyword}</strong>
                        {k.campaignListText && k.campaignListText !== '—' && (
                          <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 1 }}>Campaign: {k.campaignListText}</div>
                        )}
                      </div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: '#f87171', whiteSpace: 'nowrap' }}>{formatINR(k.spend)} wasted</span>
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{k.channelLabel} · {formatNum(k.impressions)} impr · {formatNum(k.addToCarts)} ATC · 0 units</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* KEYWORD PERFORMANCE TABLE */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
              Keyword Intelligence ({shownKeywords.length} search terms)
              {selectedPlatform && selectedPlatform !== 'All' ? ` — ${selectedPlatform}` : ''}
              {selectedCampaign && selectedCampaign !== 'All' ? ` · ${selectedCampaign}` : ''}
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Source: <strong>Blinkit Seller &amp; Blinkit Vendor PRODUCT_LISTING</strong> (`Targeting Type = Keyword`). <em>Instamart &amp; Amazon Vendor Ads tabs do not contain keyword columns.</em>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
            {renderPlatformCampaignControls()}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setKwStatus('All')}
                style={{
                  padding: '4px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                  border: `1px solid ${kwStatus === 'All' ? '#38bdf8' : '#334155'}`,
                  background: kwStatus === 'All' ? 'rgba(56,189,248,0.18)' : '#0f172a',
                  color: kwStatus === 'All' ? '#38bdf8' : '#94a3b8',
                }}
              >
                All ({keywords.length})
              </button>
              {statusCounts.map(([st, cnt]) => {
                const active = kwStatus === st
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setKwStatus(active ? 'All' : st)}
                    style={{
                      padding: '4px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                      border: `1px solid ${active ? '#38bdf8' : '#334155'}`,
                      background: active ? 'rgba(56,189,248,0.18)' : '#0f172a',
                      color: active ? '#f1f5f9' : '#94a3b8',
                    }}
                  >
                    {st} ({cnt})
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={shownKeywords}
          pageSize={15}
          filename="ads_keyword_intelligence.csv"
          emptyMessage="No keyword rows in current filter (keywords exist on Blinkit PRODUCT_LISTING Seller & Vendor tabs; switch Platform Filter to Blinkit / All Channels)."
        />
      </div>
    </div>
  )
}

export function AdsWastedSpendView({ campaigns = [], keywords = [], platforms = [], cfg }) {
  const waste = useMemo(
    () => computeWastedSpendAndOpportunities(campaigns, keywords, platforms, cfg),
    [campaigns, keywords, platforms, cfg],
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <StatCard label="Zero-Order / Unit Spend" icon="🔥" color="#f87171" value={formatINR(waste.zeroConvSpend, { compact: true })} change="Spend on revenue-tracked campaigns with 0 sales" />
        <StatCard label="Sub-Breakeven Spend" icon="⚠️" color="#f97316" value={formatINR(waste.subBreakevenSpend, { compact: true })} change={`ROAS > 0 but below ${cfg.breakEvenRoas.toFixed(1)}x break-even`} />
        <StatCard label={`Revenue Gap to ${cfg.targetRoas}x ROAS`} icon="📏" color="#eab308" value={formatINR(waste.roas5RevenueGap, { compact: true })} change="Additional attributed revenue required for 5x target" />
        <StatCard
          label="Projected ROAS Uplift"
          icon="🚀"
          color="#4ade80"
          value={`${waste.currentRoas?.toFixed(2) ?? '—'}x → ${waste.projectedRoas?.toFixed(2) ?? '—'}x`}
          valueColor="#4ade80"
          change="If top 5 cuts + top 3 scale actions are executed"
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        {[
          { title: '✂️ Top 10 Savings Opportunities', rows: waste.topSavings, color: '#f87171', tag: 'Spend Cut' },
          { title: '📈 Top 10 Growth Opportunities', rows: waste.topGrowth, color: '#4ade80', tag: 'Rev Upside' },
        ].map(panel => (
          <div key={panel.title} style={cardStyle}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>{panel.title}</h3>
            {panel.rows.length === 0 ? (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>No qualifying items under current filters.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {panel.rows.map((item, idx) => (
                  <div key={idx} style={{ background: '#0f172a', padding: 10, borderRadius: 8, border: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9' }}>{idx + 1}. {item.entity}</div>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{item.note}</div>
                    </div>
                    <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div style={{ fontSize: 12, fontWeight: 800, color: panel.color }}>{formatINR(item.monthlyImpact)}</div>
                      <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 8, background: '#1e293b', color: '#cbd5e1' }}>
                        {item.effort} Effort
                      </span>
                    </div>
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

export function AdsAlertsView({ alerts = [], alertRules, setAlertRules, onResetRules }) {
  const sevStyle = {
    critical: { bg: 'rgba(248,113,113,0.12)', border: 'rgba(248,113,113,0.4)', color: '#f87171', label: 'CRITICAL' },
    warning: { bg: 'rgba(250,204,21,0.12)', border: 'rgba(250,204,21,0.4)', color: '#facc15', label: 'WARNING' },
    healthy: { bg: 'rgba(74,222,128,0.12)', border: 'rgba(74,222,128,0.4)', color: '#4ade80', label: 'HEALTHY' },
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>Configurable Alert Thresholds</h3>
          <button type="button" onClick={onResetRules} style={{ ...controlStyle, cursor: 'pointer', fontSize: 11 }}>Reset Defaults</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {[
            { key: 'roasBelow', label: 'Min Target ROAS (x)' },
            { key: 'roasDropPct', label: 'ROAS Drop Alert (%)' },
            { key: 'cpcRisePct', label: 'CPC Rise Alert (%)' },
            { key: 'cvrDropPct', label: 'CVR / ATC Drop Alert (%)' },
            { key: 'zeroOrderSpend', label: 'Zero-Order Spend Floor (₹)' },
            { key: 'pacingHighPct', label: 'Pacing High Cap (%)' },
            { key: 'pacingLowPct', label: 'Pacing Low Floor (%)' },
          ].map(f => (
            <label key={f.key} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#94a3b8' }}>
              <span>{f.label}</span>
              <input
                type="number"
                value={alertRules[f.key] ?? ''}
                onChange={e => setAlertRules(prev => ({ ...prev, [f.key]: Number(e.target.value) || 0 }))}
                style={controlStyle}
              />
            </label>
          ))}
        </div>
      </div>

      <div style={cardStyle}>
        <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
          Active Alerts Feed ({alerts.length})
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {alerts.map(a => {
            const st = sevStyle[a.severity] || sevStyle.warning
            return (
              <div key={a.id} style={{ background: st.bg, border: `1px solid ${st.border}`, borderRadius: 8, padding: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ color: '#f1f5f9', fontSize: 13 }}>{a.title}</strong>
                  <span style={{ fontSize: 10, fontWeight: 800, color: st.color }}>{st.label}</span>
                </div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}>{a.detail}</div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export function AdsConsultantView({ kpis, platforms = [], campaigns = [], keywords = [], cfg }) {
  const waste = useMemo(
    () => computeWastedSpendAndOpportunities(campaigns, keywords, platforms, cfg),
    [campaigns, keywords, platforms, cfg],
  )
  const summary = useMemo(
    () => buildConsultantSummary({ kpis, platforms, campaigns, waste, cfg }),
    [kpis, platforms, campaigns, waste, cfg],
  )

  const [trackerRows, setTrackerRows] = useState(() => {
    try {
      const saved = localStorage.getItem(TRACKER_STORAGE_KEY)
      if (saved) return JSON.parse(saved)
    } catch {
      // ignore storage errors
    }
    return [
      { id: 1, action: 'Pause zero-unit keywords on Blinkit Seller Listing', platform: 'Blinkit Seller', owner: 'Performance Lead', deadline: 'This Friday', status: 'Pending', result: '' },
      { id: 2, action: 'Reallocate 25% budget toward Blinkit Vendor Listing high-ROAS terms', platform: 'Blinkit Vendor', owner: 'Growth Mgr', deadline: 'Monday', status: 'In Progress', result: '' },
    ]
  })

  useEffect(() => {
    try {
      localStorage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(trackerRows))
    } catch {
      // ignore storage errors
    }
  }, [trackerRows])

  const updateRow = (id, field, val) => {
    setTrackerRows(rows => rows.map(r => (r.id === id ? { ...r, [field]: val } : r)))
  }

  const addTrackerRow = () => {
    setTrackerRows(rows => [
      ...rows,
      { id: Date.now(), action: '', platform: 'Swiggy Instamart', owner: '', deadline: '', status: 'Pending', result: '' },
    ])
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 16 }}>
        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700, color: '#38bdf8' }}>Key Observations &amp; What Changed</h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1', lineHeight: 1.6 }}>
            {summary.observations.map((o, i) => <li key={`obs-${i}`}>{o}</li>)}
            {summary.changedSummary.map((c, i) => <li key={`chg-${i}`} style={{ color: '#facc15' }}>{c}</li>)}
          </ul>
          <h4 style={{ margin: '14px 0 6px', fontSize: 13, color: '#4ade80' }}>Next-Week Priority Plan</h4>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1', lineHeight: 1.6 }}>
            {summary.nextWeekPlan.length === 0 ? <li>No immediate actions flagged in this scope.</li> : summary.nextWeekPlan.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        </div>

        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700, color: '#facc15' }}>Assumptions, Formulas &amp; Data Gaps</h3>
          <div style={{ fontSize: 12, color: '#cbd5e1', lineHeight: 1.55, marginBottom: 10 }}>
            <strong>Plain-English Formulas:</strong> ROAS = Revenue ÷ Attributed Spend (Target {cfg.targetRoas}x; Break-Even = 1 ÷ {cfg.grossMarginPct}% GM = {cfg.breakEvenRoas.toFixed(1)}x) · ACOS = Spend ÷ Revenue · CPM = (Spend ÷ Impr) × 1,000 · CPC = Spend ÷ Clicks · CVR = Orders ÷ Clicks · CPA = Spend ÷ Orders.
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11, color: '#94a3b8', lineHeight: 1.55 }}>
            {summary.dataGaps.map((g, i) => <li key={i}>{g}</li>)}
          </ul>
        </div>
      </div>

      {/* EDITABLE WEEKLY ACTION TRACKER */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>Weekly Action Tracker (Saved Automatically)</h3>
          <button type="button" onClick={addTrackerRow} style={{ background: '#0ea5e9', border: 'none', color: '#fff', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
            + Add Action
          </button>
        </div>
        <div className="table-scroll">
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Action</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Platform</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Owner</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Deadline</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Status</th>
                <th style={{ textAlign: 'left', padding: 8, borderBottom: '1px solid #334155' }}>Result</th>
                <th style={{ padding: 8, borderBottom: '1px solid #334155' }} />
              </tr>
            </thead>
            <tbody>
              {trackerRows.map(row => (
                <tr key={row.id}>
                  <td style={{ padding: 6 }}><input value={row.action} onChange={e => updateRow(row.id, 'action', e.target.value)} style={{ ...controlStyle, width: '100%', minWidth: 220 }} /></td>
                  <td style={{ padding: 6 }}>
                    <select value={row.platform} onChange={e => updateRow(row.id, 'platform', e.target.value)} style={controlStyle}>
                      {['Swiggy Instamart', 'Blinkit Seller', 'Blinkit Vendor', 'Amazon Vendor'].map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: 6 }}><input value={row.owner} onChange={e => updateRow(row.id, 'owner', e.target.value)} style={{ ...controlStyle, width: 120 }} /></td>
                  <td style={{ padding: 6 }}><input value={row.deadline} onChange={e => updateRow(row.id, 'deadline', e.target.value)} style={{ ...controlStyle, width: 110 }} /></td>
                  <td style={{ padding: 6 }}>
                    <select value={row.status} onChange={e => updateRow(row.id, 'status', e.target.value)} style={controlStyle}>
                      {['Pending', 'In Progress', 'Done', 'Paused'].map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: 6 }}><input value={row.result} onChange={e => updateRow(row.id, 'result', e.target.value)} style={{ ...controlStyle, width: 160 }} placeholder="ROAS / ₹ impact…" /></td>
                  <td style={{ padding: 6 }}>
                    <button type="button" onClick={() => setTrackerRows(rs => rs.filter(x => x.id !== row.id))} style={{ background: 'transparent', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: 13 }}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
