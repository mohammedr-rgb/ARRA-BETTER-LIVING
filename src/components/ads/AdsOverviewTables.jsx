import { useState, useMemo } from 'react'
import { DataTable } from '../DataTable'
import { cardStyle, formatINR, formatNum, roasTone } from './adsUiUtils'

export function AdsOverviewTables({
  platformRcaRows = [],
  twoPeriods = { daily: null, monthly: null },
  selectedPlatform = 'All',
  cfg,
}) {
  const onlyMonthlySelected = /instamart|amazon/i.test(selectedPlatform || '')
  const [periodMode, setPeriodMode] = useState('auto') // 'auto' | 'daily' | 'monthly'

  const effectiveMode = useMemo(() => {
    if (periodMode === 'daily' && twoPeriods.daily) return 'daily'
    if (periodMode === 'monthly' && twoPeriods.monthly) return 'monthly'
    if (onlyMonthlySelected && twoPeriods.monthly) return 'monthly'
    if (twoPeriods.daily) return 'daily'
    if (twoPeriods.monthly) return 'monthly'
    return 'daily'
  }, [periodMode, onlyMonthlySelected, twoPeriods.daily, twoPeriods.monthly])

  const activePair = effectiveMode === 'monthly' ? twoPeriods.monthly : twoPeriods.daily

  const platformColumns = [
    {
      key: 'key',
      label: 'Platform Channel',
      accessor: r => r.key,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.key}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.accountType} Side · {r.rowCount} rows
          </div>
        </div>
      ),
    },
    {
      key: 'spend',
      label: 'Spend / Share',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>{formatINR(r.spend)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.spendSharePct != null ? `${r.spendSharePct.toFixed(1)}% share` : '—'}</div>
        </div>
      ),
    },
    {
      key: 'adRevenue',
      label: 'Ad Revenue / Share',
      align: 'right',
      accessor: r => r.adRevenue ?? -1,
      exportAccessor: r => r.adRevenue != null ? Math.round(r.adRevenue) : '',
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: r.hasRevenue ? '#4ade80' : '#64748b' }}>
            {r.hasRevenue ? formatINR(r.adRevenue) : 'Not reported'}
          </div>
          {r.revenueSharePct != null && (
            <div style={{ fontSize: 10, color: (r.shareGapPct ?? 0) >= 2 ? '#4ade80' : (r.shareGapPct ?? 0) <= -2 ? '#f87171' : '#94a3b8' }}>
              {r.revenueSharePct.toFixed(1)}% rev share
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'roas',
      label: 'ROAS / ACOS',
      align: 'right',
      accessor: r => r.roas ?? -1,
      exportAccessor: r => r.roas != null ? Number(r.roas.toFixed(2)) : '',
      render: r => {
        const tone = roasTone(r.roas, cfg)
        return (
          <div style={{ background: tone.bg, padding: '4px 8px', borderRadius: 6, display: 'inline-block', textAlign: 'right' }}>
            <div style={{ fontWeight: 800, color: tone.color }}>{r.roas != null ? `${r.roas.toFixed(2)}x` : 'N/A'}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.acos != null ? `ACOS ${r.acos.toFixed(1)}%` : 'No rev'}</div>
          </div>
        )
      },
    },
    {
      key: 'efficiency',
      label: 'Funnel & Cost Metrics',
      align: 'right',
      accessor: r => r.conversionsCount || r.clicks || 0,
      exportAccessor: r => r.hasOrders ? r.orders : r.hasUnits ? r.units : (r.clicks ?? 0),
      render: r => (
        <div style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#e2e8f0' }}>
            {r.hasOrders ? `${formatNum(r.orders)} ord` : r.hasUnits ? `${formatNum(r.units)} units` : `${formatNum(r.clicks)} clicks`}
          </div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.ctr != null ? `CTR ${r.ctr.toFixed(2)}%` : r.atcRate != null ? `ATC ${r.atcRate.toFixed(2)}%` : ''}
            {r.cpc != null ? ` · CPC ₹${r.cpc.toFixed(1)}` : r.cpm != null ? ` · CPM ₹${Math.round(r.cpm)}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'rca',
      label: 'Status & Root Cause (RCA)',
      accessor: r => r.rca,
      render: r => (
        <div style={{ maxWidth: 280, fontSize: 11, lineHeight: 1.45 }}>
          <span style={{ display: 'inline-block', padding: '1px 7px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: `${r.statusColor}20`, color: r.statusColor, border: `1px solid ${r.statusColor}44`, marginBottom: 3 }}>
            {r.status}
          </span>
          <div style={{ color: '#cbd5e1' }}>{r.rca}</div>
        </div>
      ),
    },
    {
      key: 'suggestion',
      label: 'Improvement Suggestion',
      accessor: r => r.suggestion,
      render: r => (
        <div style={{ maxWidth: 310, fontSize: 11, lineHeight: 1.45, color: '#4ade80' }}>
          → {r.suggestion}
        </div>
      ),
    },
  ]

  const twoPeriodColumns = [
    {
      key: 'channelLabel',
      label: effectiveMode === 'monthly' ? 'Platform Channel' : 'Channel · Ad Format',
      accessor: r => r.channelLabel,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.channelLabel}</div>
          <div style={{ fontSize: 10, color: '#38bdf8' }}>{r.adType}</div>
        </div>
      ),
    },
    {
      key: 'prevRev',
      label: `Prev (${activePair?.prevKey || 'Prior'})`,
      align: 'right',
      accessor: r => r.prevRev,
      exportAccessor: r => Math.round(r.prevRev),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#e2e8f0' }}>Rev {formatINR(r.prevRev)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            Spend {formatINR(r.prevSpend)} · {r.prevRoas != null ? `${r.prevRoas.toFixed(2)}x` : 'N/A'}
            {r.prevUnits > 0 ? ` · ${formatNum(r.prevUnits)}u` : r.prevClicks != null ? ` · ${formatNum(r.prevClicks)} clk` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'curRev',
      label: `Latest (${activePair?.curKey || 'Latest'})`,
      align: 'right',
      accessor: r => r.curRev,
      exportAccessor: r => Math.round(r.curRev),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>Rev {formatINR(r.curRev)}</div>
          <div style={{ fontSize: 10, color: r.achievedRevPct >= 100 ? '#4ade80' : '#facc15', fontWeight: 600 }}>
            {r.achievedRevPct.toFixed(1)}% achieved · Spend {formatINR(r.curSpend)} · {r.curRoas != null ? `${r.curRoas.toFixed(2)}x` : 'N/A'}
          </div>
        </div>
      ),
    },
    {
      key: 'revDelta',
      label: 'Rev & ROAS Shift %',
      align: 'right',
      accessor: r => r.revDelta,
      exportAccessor: r => Math.round(r.revDelta),
      render: r => {
        const isDrop = r.revDelta < 0
        const pct = r.revChangePct
        const tone = (pct != null && pct <= -20) ? '#ef4444' : isDrop ? '#f59e0b' : '#22c55e'
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 800, background: `${tone}20`, color: tone, border: `1px solid ${tone}44` }}>
              {pct != null ? `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%` : (isDrop ? '▼ Drop' : '▲ Up')}
            </span>
            <div style={{ fontSize: 10, color: isDrop ? '#fca5a5' : '#86efac', marginTop: 3 }}>
              {r.revDelta >= 0 ? '+' : ''}{formatINR(r.revDelta)}
              {r.roasDelta != null ? ` · ROAS ${r.roasDelta >= 0 ? '+' : ''}${r.roasDelta.toFixed(2)}x` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'rca',
      label: 'Root Cause (RCA)',
      accessor: r => r.rca,
      render: r => (
        <div style={{ maxWidth: 270, fontSize: 11, lineHeight: 1.4, color: r.revDelta < 0 ? '#fca5a5' : '#cbd5e1' }}>
          {r.rca}
        </div>
      ),
    },
    {
      key: 'suggestion',
      label: 'Improvement Suggestion',
      accessor: r => r.suggestion,
      render: r => (
        <div style={{ maxWidth: 310, fontSize: 11, lineHeight: 1.4, color: '#4ade80' }}>
          → {r.suggestion}
        </div>
      ),
    },
  ]

  const campColumns = [
    {
      key: 'campaignName',
      label: 'Campaign · Channel',
      accessor: r => r.campaignName,
      render: r => (
        <div style={{ maxWidth: 240 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.campaignName}>{r.campaignName}</div>
          <div style={{ fontSize: 10, color: '#38bdf8' }}>{r.channelLabel} {r.adType ? `· ${r.adType}` : ''}</div>
        </div>
      ),
    },
    {
      key: 'prevRev',
      label: `Prev (${activePair?.prevKey || ''})`,
      align: 'right',
      accessor: r => r.prevRev,
      exportAccessor: r => Math.round(r.prevRev),
      render: r => <div style={{ fontSize: 11 }}>{formatINR(r.prevRev)} <span style={{ color: '#94a3b8' }}>({r.prevRoas != null ? `${r.prevRoas.toFixed(2)}x` : 'N/A'})</span></div>,
    },
    {
      key: 'curRev',
      label: `Latest (${activePair?.curKey || ''})`,
      align: 'right',
      accessor: r => r.curRev,
      exportAccessor: r => Math.round(r.curRev),
      render: r => <div style={{ fontSize: 11, color: '#38bdf8' }}>{formatINR(r.curRev)} <span style={{ color: '#94a3b8' }}>({r.curRoas != null ? `${r.curRoas.toFixed(2)}x` : 'N/A'})</span></div>,
    },
    {
      key: 'revDelta',
      label: 'Rev Variance',
      align: 'right',
      accessor: r => r.revDelta,
      exportAccessor: r => Math.round(r.revDelta),
      render: r => (
        <span style={{ fontWeight: 700, color: r.revDelta < 0 ? '#f87171' : '#4ade80' }}>
          {r.revDelta >= 0 ? '+' : ''}{formatINR(r.revDelta)}
        </span>
      ),
    },
    {
      key: 'rca',
      label: 'RCA & Fix Suggestion',
      accessor: r => r.rca,
      render: r => (
        <div style={{ maxWidth: 320, fontSize: 11, lineHeight: 1.4 }}>
          <div style={{ color: '#fca5a5' }}>{r.rca}</div>
          <div style={{ color: '#4ade80', marginTop: 2 }}>→ {r.suggestion}</div>
        </div>
      ),
    },
  ]

  return (
    <>
      {/* TABLE 1: PLATFORM-WISE VIEW WITH RCA & OPTIMIZATION */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
              Platform-Wise Ads View, Root Cause Analysis &amp; ROAS Improvement Plan
            </h3>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Side-by-side performance for <strong>Swiggy Instamart</strong>, <strong>Blinkit Vendor</strong>, <strong>Blinkit Seller</strong> &amp; <strong>Amazon Vendor</strong> with automated RCA &amp; budget actions.
            </div>
          </div>
        </div>
        <DataTable
          columns={platformColumns}
          rows={platformRcaRows}
          pageSize={10}
          filename="ads_platform_rca_overview.csv"
          emptyMessage="No platform Ads data matches current filters."
        />
      </div>

      {/* TABLE 2: LAST 2 DAYS / PERIODS ADS PERFORMANCE, DROP RCA & IMPROVEMENT */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
              {effectiveMode === 'monthly' ? 'Last 2 Months Ads Performance, RCA & Improvement' : 'Last 2 Days Ads Performance, RCA & Improvement'}
              {activePair ? ` (${activePair.curKey} vs ${activePair.prevKey})` : ''}
            </h3>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              {effectiveMode === 'monthly'
                ? 'Compares the latest 2 reporting months (Amazon Vendor & Swiggy Instamart publish monthly sheets).'
                : 'Compares the latest 2 daily dates (Blinkit Seller & Blinkit Vendor report daily granularity); switch to Monthly to inspect Amazon Vendor & Instamart.'}
            </div>
          </div>
          {(twoPeriods.daily || twoPeriods.monthly) && (
            <div style={{ display: 'inline-flex', background: '#0f172a', padding: 3, borderRadius: 8, border: '1px solid #334155', gap: 3 }}>
              {twoPeriods.daily && (
                <button
                  type="button"
                  onClick={() => setPeriodMode('daily')}
                  style={{
                    padding: '5px 10px', borderRadius: 6, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    background: effectiveMode === 'daily' ? '#3b82f6' : 'transparent',
                    color: effectiveMode === 'daily' ? '#fff' : '#94a3b8',
                  }}
                >
                  Last 2 Days (Daily)
                </button>
              )}
              {twoPeriods.monthly && (
                <button
                  type="button"
                  onClick={() => setPeriodMode('monthly')}
                  style={{
                    padding: '5px 10px', borderRadius: 6, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    background: effectiveMode === 'monthly' ? '#3b82f6' : 'transparent',
                    color: effectiveMode === 'monthly' ? '#fff' : '#94a3b8',
                  }}
                >
                  Last 2 Months (Monthly)
                </button>
              )}
            </div>
          )}
        </div>

        {!activePair ? (
          <div style={{ background: '#0f172a', padding: 14, borderRadius: 8, fontSize: 12, color: '#94a3b8', border: '1px solid #334155' }}>
            Need at least 2 distinct {effectiveMode === 'monthly' ? 'months' : 'days'} under the active channel filter to run a 2-period Ads comparison.
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Prev Period ({activePair.prevKey})</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#f1f5f9', marginTop: 2 }}>{formatINR(activePair.prevSum.adRevenue)}</div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  Spend {formatINR(activePair.prevSum.spend)} · ROAS {activePair.prevSum.roas != null ? `${activePair.prevSum.roas.toFixed(2)}x` : 'N/A'}
                </div>
              </div>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Latest Achieved ({activePair.curKey})</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>{formatINR(activePair.curSum.adRevenue)}</div>
                <div style={{ fontSize: 11, color: activePair.sumAchievedRevPct >= 100 ? '#4ade80' : '#facc15', fontWeight: 600, marginTop: 2 }}>
                  {activePair.sumAchievedRevPct.toFixed(1)}% of prev · Spend {formatINR(activePair.curSum.spend)} · {activePair.curSum.roas != null ? `${activePair.curSum.roas.toFixed(2)}x` : 'N/A'}
                </div>
              </div>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Ad Rev &amp; ROAS Shift</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: activePair.sumRevDelta < 0 ? '#f87171' : '#4ade80', marginTop: 2 }}>
                  {activePair.sumRevChangePct != null ? `${activePair.sumRevChangePct >= 0 ? '▲ +' : '▼ '}${activePair.sumRevChangePct.toFixed(1)}%` : '—'}
                </div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                  Rev {activePair.sumRevDelta >= 0 ? '+' : ''}{formatINR(activePair.sumRevDelta)}
                  {activePair.roasDelta != null ? ` · ROAS ${activePair.roasDelta >= 0 ? '+' : ''}${activePair.roasDelta.toFixed(2)}x` : ''}
                </div>
              </div>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Gap to Prev / {cfg.targetRoas}x Target</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: activePair.recoveryGapRev > 0 ? '#fbbf24' : '#4ade80', marginTop: 2 }}>
                  {activePair.recoveryGapRev > 0 ? `+${formatINR(activePair.recoveryGapRev)}` : 'On Track'}
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  {activePair.roasTargetRevGap > 0 ? `${formatINR(activePair.roasTargetRevGap)} gap to ${cfg.targetRoas}x ROAS` : `Above ${cfg.targetRoas}x target`}
                </div>
              </div>
            </div>

            <DataTable
              columns={twoPeriodColumns}
              rows={activePair.segments}
              pageSize={10}
              filename={`ads_last_2_${effectiveMode}_rca.csv`}
              emptyMessage="No 2-period comparison segments available."
            />

            {activePair.droppingCampaigns?.length > 0 && (
              <details style={{ marginTop: 14, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#fca5a5' }}>
                  🔍 Top {activePair.droppingCampaigns.length} Campaign Drivers ({activePair.prevKey} → {activePair.curKey}) — RCA &amp; Fix Suggestions
                </summary>
                <div style={{ marginTop: 12 }}>
                  <DataTable
                    columns={campColumns}
                    rows={activePair.droppingCampaigns}
                    pageSize={10}
                    filename={`ads_last_2_${effectiveMode}_campaigns_rca.csv`}
                    emptyMessage="No dropping campaigns in these 2 periods."
                  />
                </div>
              </details>
            )}
          </>
        )}
      </div>
    </>
  )
}
