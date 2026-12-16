import { useState } from 'react'
import { DataTable } from '../DataTable'
import { cardStyle, formatINR, formatNum, roasTone } from './adsUiUtils'

export function AdsOverviewTables({
  platformRcaRows = [],
  twoPeriods = { daily: null, weekly: null },
  novVsMtdSummary = null,
  novMtdScope = 'mtd',
  onChangeNovMtdScope,
  selectedPlatform = 'All',
  cfg,
}) {
  const [cmpMode, setCmpMode] = useState('daily')
  const isWeeklyCmp = cmpMode === 'weekly'
  const activePair = isWeeklyCmp ? (twoPeriods?.weekly || null) : (twoPeriods?.daily || null)
  const activeSegments = activePair?.segments || []
  const activeCampaigns = activePair?.droppingCampaigns || []

  const hasInstamartDaily = activeSegments.some(s => /instamart/i.test(s.channelLabel))
  const hasAmazonDaily = activeSegments.some(s => /amazon/i.test(s.channelLabel))
  const missingDailyChannels = []
  if ((selectedPlatform === 'All' || /instamart/i.test(selectedPlatform)) && !hasInstamartDaily) {
    missingDailyChannels.push('Swiggy Instamart (Ads - Instamart)')
  }
  if ((selectedPlatform === 'All' || /amazon/i.test(selectedPlatform)) && !hasAmazonDaily) {
    missingDailyChannels.push('Amazon Vendor (Ads - Amazon Vendor)')
  }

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

  const prevPeriodTag = isWeeklyCmp
    ? (activePair?.prevLabel ? `${activePair.prevLabel} (${activePair.prevDays}d)` : 'Prev Week')
    : (activePair?.prevKey || 'Day -1')
  const curPeriodTag = isWeeklyCmp
    ? (activePair?.curLabel ? `${activePair.curLabel} (${activePair.curDays}d)` : 'Latest Week')
    : (activePair?.curKey || 'Latest')

  const twoDayColumns = [
    {
      key: 'channelLabel',
      label: 'Platform · Ad Format',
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
      label: `${isWeeklyCmp ? 'Prev Week' : 'Prev Day'} (${prevPeriodTag})`,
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
          {isWeeklyCmp && r.prevDailyAvgRev != null && (
            <div style={{ fontSize: 10, color: '#64748b' }}>
              {formatINR(r.prevDailyAvgRev)}/d rev · {formatINR(r.prevDailyAvgSpend)}/d spend
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'curRev',
      label: `${isWeeklyCmp ? 'Latest Week' : 'Latest Day'} (${curPeriodTag})`,
      align: 'right',
      accessor: r => r.curRev,
      exportAccessor: r => Math.round(r.curRev),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>Rev {formatINR(r.curRev)}</div>
          <div style={{ fontSize: 10, color: r.achievedRevPct >= 100 ? '#4ade80' : '#facc15', fontWeight: 600 }}>
            {r.achievedRevPct.toFixed(1)}% achieved · Spend {formatINR(r.curSpend)} · {r.curRoas != null ? `${r.curRoas.toFixed(2)}x` : 'N/A'}
          </div>
          {isWeeklyCmp && r.curDailyAvgRev != null && (
            <div style={{ fontSize: 10, color: (r.paceRevChangePct ?? 0) >= 0 ? '#4ade80' : '#fca5a5' }}>
              {formatINR(r.curDailyAvgRev)}/d rev
              {r.paceRevChangePct != null ? ` (${r.paceRevChangePct >= 0 ? '+' : ''}${r.paceRevChangePct.toFixed(1)}% pace/d)` : ''}
            </div>
          )}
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
      label: 'Suggestion to Fix RCA',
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
      label: `Prev (${prevPeriodTag})`,
      align: 'right',
      accessor: r => r.prevRev,
      exportAccessor: r => Math.round(r.prevRev),
      render: r => <div style={{ fontSize: 11 }}>{formatINR(r.prevRev)} <span style={{ color: '#94a3b8' }}>({r.prevRoas != null ? `${r.prevRoas.toFixed(2)}x` : 'N/A'})</span></div>,
    },
    {
      key: 'curRev',
      label: `Latest (${curPeriodTag})`,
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

  const novMtdRows = novVsMtdSummary?.rows || []
  const novMtdTotals = novVsMtdSummary?.totals || {}

  const novMtdColumns = [
    {
      key: 'key',
      label: 'Platform Channel',
      accessor: r => r.key,
      exportAccessor: r => r.key,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.key}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>{r.accountType} Side</div>
        </div>
      ),
    },
    {
      key: 'novSpend',
      label: `${novVsMtdSummary?.novLabel || 'Nov'} Spend`,
      align: 'right',
      accessor: r => Math.round(r.novSpend),
      exportAccessor: r => Math.round(r.novSpend),
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          <div style={{ fontWeight: 700, color: '#e2e8f0' }}>{formatINR(r.novSpend)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.novDailyAvgSpend != null ? `${formatINR(r.novDailyAvgSpend)}/day` : '—'}
            {r.novRoas != null ? ` · ${r.novRoas.toFixed(2)}x` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'curMtdSpend',
      label: `${novVsMtdSummary?.curLabel || 'Current'} MTD Spend`,
      align: 'right',
      accessor: r => Math.round(r.curMtdSpend),
      exportAccessor: r => Math.round(r.curMtdSpend),
      render: r => {
        const delta = r.spendRunRateDeltaPct
        const tone = delta == null ? '#94a3b8' : delta > 10 ? '#facc15' : delta < -15 ? '#f87171' : '#38bdf8'
        return (
          <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 700, color: '#38bdf8' }}>{formatINR(r.curMtdSpend)}</div>
            <div style={{ fontSize: 10, color: tone }}>
              {r.curMtdDailyAvgSpend != null ? `${formatINR(r.curMtdDailyAvgSpend)}/day` : '—'}
              {delta != null ? ` (${delta >= 0 ? '+' : ''}${delta.toFixed(1)}% pace)` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'inorganicVsOrganic',
      label: 'Organic (GMV) vs Inorganic (Ads)',
      align: 'right',
      accessor: r => Math.round(r.totalGmvSales || r.inorganicSales || 0),
      exportAccessor: r => `GMV ${Math.round(r.totalGmvSales || 0)} | Inorganic ${Math.round(r.inorganicSales || 0)} | Organic ${r.organicSales != null ? Math.round(r.organicSales) : 'N/A'}`,
      render: r => (
        <div style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', textAlign: 'right' }}>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>GMV {formatINR(r.totalGmvSales)}</div>
          <div style={{ fontSize: 10, color: '#c084fc' }}>
            Inorganic (Ads): <strong>{formatINR(r.inorganicSales)}</strong>
            {r.inorganicSharePct != null ? ` (${r.inorganicSharePct.toFixed(1)}%)` : ''}
          </div>
          <div style={{ fontSize: 10, color: '#4ade80' }}>
            Organic: <strong>{r.organicSales != null ? formatINR(r.organicSales) : 'N/A'}</strong>
            {r.organicSharePct != null ? ` (${r.organicSharePct.toFixed(1)}%)` : ''}
            {r.attributionOverlapFlag ? ' *' : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'acosRoas',
      label: 'GMV ROAS · ACOS · TACoS',
      align: 'right',
      accessor: r => r.roas ?? -1,
      exportAccessor: r => `GMV ROAS ${r.roas != null ? r.roas.toFixed(2) : 'N/A'}x | TACoS (GMV) ${r.tacosPct != null ? r.tacosPct.toFixed(1) : 'N/A'}% | Ad ROAS ${r.adRoas != null ? r.adRoas.toFixed(2) : 'N/A'}x | Ad ACOS ${r.adAcosPct != null ? r.adAcosPct.toFixed(1) : 'N/A'}%`,
      render: r => {
        const tone = roasTone(r.roas, cfg)
        return (
          <div style={{ background: tone.bg, padding: '4px 8px', borderRadius: 6, display: 'inline-block', textAlign: 'right', whiteSpace: 'nowrap' }}>
            <div style={{ fontWeight: 800, color: tone.color }}>{r.roas != null ? `${r.roas.toFixed(2)}x GMV ROAS` : 'N/A'}</div>
            <div style={{ fontSize: 10, color: '#cbd5e1' }}>
              {r.tacosPct != null ? `TACoS ${r.tacosPct.toFixed(1)}%` : 'TACoS —'}
              {r.adAcosPct != null ? ` · Ad ACOS ${r.adAcosPct.toFixed(1)}% (${r.adRoas != null ? `${r.adRoas.toFixed(2)}x` : '—'})` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'weekdayWeekend',
      label: 'Weekdays (Mon–Fri) vs Weekends (Sat–Sun)',
      accessor: r => r.wkSales?.liftPct ?? -999,
      exportAccessor: r => {
        const ws = r.wkSales || {}
        const wa = r.wkAds || {}
        const salesTxt = ws.hasDaily
          ? `Sales GMV/d Wkdy ${Math.round(ws.wkdyGmvAvg || 0)} (${ws.wkdyDays}d) vs Wknd ${Math.round(ws.wkndGmvAvg || 0)} (${ws.wkndDays}d) [${ws.liftPct != null ? `${ws.liftPct >= 0 ? '+' : ''}${ws.liftPct.toFixed(1)}%` : '—'}]`
          : 'Sales daily N/A'
        const gmvTxt = wa.wkdyGmvRoas != null
          ? `GMV ROAS Wkdy ${wa.wkdyGmvRoas.toFixed(2)}x (${wa.wkdyTacosPct?.toFixed(1)}% TACoS) vs Wknd ${wa.wkndGmvRoas != null ? `${wa.wkndGmvRoas.toFixed(2)}x (${wa.wkndTacosPct?.toFixed(1)}% TACoS)` : '—'}`
          : ''
        const adsTxt = wa.hasDaily
          ? `Ads/d Wkdy ${Math.round(wa.wkdySpendAvg || 0)} (${wa.wkdyRoas != null ? wa.wkdyRoas.toFixed(2) : '—'}x Ad) vs Wknd ${Math.round(wa.wkndSpendAvg || 0)} (${wa.wkndRoas != null ? wa.wkndRoas.toFixed(2) : '—'}x Ad)`
          : 'Ads monthly avg'
        return [salesTxt, gmvTxt, adsTxt].filter(Boolean).join(' | ')
      },
      render: r => {
        const ws = r.wkSales || {}
        const wa = r.wkAds || {}
        const liftColor = ws.liftPct == null ? '#94a3b8' : ws.liftPct >= 10 ? '#4ade80' : ws.liftPct <= -10 ? '#f87171' : '#facc15'
        return (
          <div style={{ fontSize: 11, whiteSpace: 'nowrap', lineHeight: 1.45 }}>
            {ws.hasDaily ? (
              <div>
                <span style={{ color: '#94a3b8' }}>GMV/d:</span>{' '}
                <strong style={{ color: '#e2e8f0' }}>{formatINR(ws.wkdyGmvAvg)}</strong>
                <span style={{ color: '#64748b' }}> ({ws.wkdyDays}d)</span> vs{' '}
                <strong style={{ color: '#38bdf8' }}>{formatINR(ws.wkndGmvAvg)}</strong>
                <span style={{ color: '#64748b' }}> ({ws.wkndDays}d)</span>{' '}
                {ws.liftPct != null && (
                  <strong style={{ color: liftColor }}>
                    ({ws.liftPct >= 0 ? '+' : ''}{ws.liftPct.toFixed(1)}%)
                  </strong>
                )}
              </div>
            ) : (
              <div style={{ color: '#64748b' }}>Daily Sales GMV N/A in selected scope</div>
            )}
            {wa.wkdyGmvRoas != null && wa.wkndGmvRoas != null && (
              <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 2 }}>
                <span style={{ color: '#94a3b8' }}>GMV ROAS / TACoS{wa.spendIsProrated ? ' (est)' : ''}:</span>{' '}
                Wkdy <strong>{wa.wkdyGmvRoas.toFixed(1)}x</strong> ({wa.wkdyTacosPct?.toFixed(1)}%)
                {' vs '}
                Wknd <strong style={{ color: '#4ade80' }}>{wa.wkndGmvRoas.toFixed(1)}x</strong> ({wa.wkndTacosPct?.toFixed(1)}%)
              </div>
            )}
            {wa.hasDaily && (
              <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 1 }}>
                Ads/d: {formatINR(wa.wkdySpendAvg)} ({wa.wkdyRoas != null ? `${wa.wkdyRoas.toFixed(2)}x` : '—'} Ad)
                {' vs '}
                {formatINR(wa.wkndSpendAvg)} ({wa.wkndRoas != null ? `${wa.wkndRoas.toFixed(2)}x` : '—'} Ad)
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: 'verdict',
      label: 'Weekday / Weekend Insight & Action',
      accessor: r => r.verdict,
      exportAccessor: r => `${r.verdict} — ${r.actionTip}`,
      render: r => (
        <div style={{ maxWidth: 260, fontSize: 11, lineHeight: 1.45 }}>
          <div style={{ fontWeight: 700, color: '#facc15' }}>{r.verdict}</div>
          <div style={{ color: '#4ade80', marginTop: 2 }}>→ {r.actionTip}</div>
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

      {/* NEW TABLE: NOV VS CURRENT MTD SPEND, ORGANIC VS INORGANIC GMV, ACOS/ROAS & WEEKDAY VS WEEKEND */}
      {novVsMtdSummary && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
                {novVsMtdSummary.novLabel || 'Nov'} vs {novVsMtdSummary.curLabel || 'Current'} MTD Spend · Organic (GMV) vs Inorganic (Ads) · ACOS / ROAS &amp; Weekday vs Weekend
              </h3>
              <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                Compares <strong>{novVsMtdSummary.novLabel} ({novVsMtdSummary.novTotalDays}d)</strong> vs <strong>{novVsMtdSummary.curLabel} MTD ({novVsMtdSummary.curMtdDays}d{novVsMtdSummary.latestCurDate ? ` thru ${novVsMtdSummary.latestCurDate}` : ''})</strong> across <strong>Swiggy Instamart, Amazon Vendor, Blinkit Vendor &amp; Blinkit Seller</strong>. Pure Organic GMV = Total Sales GMV − Ad Revenue (Inorganic Sales).
              </div>
            </div>
            {typeof onChangeNovMtdScope === 'function' && (
              <div style={{ display: 'flex', gap: 4, background: '#0f172a', padding: 3, borderRadius: 10, border: '1px solid #334155' }}>
                {[
                  { id: 'mtd', label: `${novVsMtdSummary.curLabel || 'Current'} MTD` },
                  { id: 'nov', label: novVsMtdSummary.novLabel || 'Nov Month' },
                  { id: 'all', label: 'All Dates (Combined)' },
                ].map(opt => {
                  const active = novMtdScope === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeNovMtdScope(opt.id)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 7,
                        border: 'none',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        background: active ? '#3b82f6' : 'transparent',
                        color: active ? '#fff' : '#94a3b8',
                      }}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 10, marginBottom: 14 }}>
            <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Spend: {novVsMtdSummary.curLabel} MTD vs {novVsMtdSummary.novLabel}</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>{formatINR(novMtdTotals.curMtdSpend)}</div>
              <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                {novVsMtdSummary.novLabel}: <strong>{formatINR(novMtdTotals.novSpend)}</strong> ({formatINR(novMtdTotals.novDailyAvgSpend)}/d → {formatINR(novMtdTotals.curMtdDailyAvgSpend)}/d
                {novMtdTotals.spendRunRateDeltaPct != null ? `, ${novMtdTotals.spendRunRateDeltaPct >= 0 ? '+' : ''}${novMtdTotals.spendRunRateDeltaPct.toFixed(1)}%` : ''})
              </div>
            </div>
            <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Total GMV · Organic vs Inorganic</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#f1f5f9', marginTop: 2 }}>{formatINR(novMtdTotals.totalGmvSales)}</div>
              <div style={{ fontSize: 11, marginTop: 2 }}>
                <span style={{ color: '#4ade80' }}>Organic: {formatINR(novMtdTotals.totalOrganicSales)} ({novMtdTotals.organicSharePct != null ? `${novMtdTotals.organicSharePct.toFixed(1)}%` : '—'})</span>
                {' · '}
                <span style={{ color: '#c084fc' }}>Ads: {formatINR(novMtdTotals.inorganicSales)} ({novMtdTotals.inorganicSharePct != null ? `${novMtdTotals.inorganicSharePct.toFixed(1)}%` : '—'})</span>
              </div>
            </div>
            <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>GMV ROAS · TACoS · Ad ACOS ({novMtdScope === 'nov' ? novVsMtdSummary.novLabel : novMtdScope === 'all' ? 'All' : `${novVsMtdSummary.curLabel} MTD`})</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: roasTone(novMtdTotals.roas, cfg).color, marginTop: 2 }}>
                {novMtdTotals.roas != null ? `${novMtdTotals.roas.toFixed(2)}x GMV ROAS` : 'N/A'}
              </div>
              <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                TACoS (GMV): <strong>{novMtdTotals.tacosPct != null ? `${novMtdTotals.tacosPct.toFixed(1)}%` : '—'}</strong> · Ad ACOS: <strong>{novMtdTotals.adAcosPct != null ? `${novMtdTotals.adAcosPct.toFixed(1)}%` : '—'}</strong> ({novMtdTotals.adRoas != null ? `${novMtdTotals.adRoas.toFixed(2)}x` : '—'})
              </div>
            </div>
            <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Weekday vs Weekend GMV Split</div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#facc15', marginTop: 2 }}>
                Wkdy {formatINR(novMtdTotals.wkdyGmvTotal)} · Wknd {formatINR(novMtdTotals.wkndGmvTotal)}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                Per-day normalized lift &amp; Blinkit daily Ads ROAS shown per channel below
              </div>
            </div>
          </div>

          <DataTable
            columns={novMtdColumns}
            rows={novMtdRows}
            pageSize={10}
            filename="ads_nov_vs_mtd_organic_weekday_weekend.csv"
            emptyMessage="No Ads / Sales channel rows available for Nov vs MTD & Weekday/Weekend analysis."
          />
        </div>
      )}

      {/* TABLE 2: LAST 2 DAYS / WEEK-ON-WEEK ADS COMPARISON VIEW + RCA & FIX SUGGESTIONS */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
              {isWeeklyCmp
                ? 'Week-on-Week (WoW) Ads Performance, RCA & Improvement Suggestion'
                : 'Last 2 Days Ads Performance, RCA & Improvement Suggestion'}
              {activePair ? ` (${curPeriodTag} vs ${prevPeriodTag})` : ''}
            </h3>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              {isWeeklyCmp
                ? 'Week-over-week (Mon–Sun) comparison across active channels with daily `Date` rows, daily run-rate pace, drop root cause, and ROAS action.'
                : 'Day-over-day comparison across active channels with daily `Date` rows, drop root cause, and exact action to fix ROAS.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 4, background: '#0f172a', padding: 3, borderRadius: 10, border: '1px solid #334155' }}>
            {[
              { id: 'daily', label: 'Last 2 Days (DoD)' },
              { id: 'weekly', label: 'Week-on-Week (WoW)' },
            ].map(opt => {
              const active = cmpMode === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCmpMode(opt.id)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 7,
                    border: 'none',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: active ? '#3b82f6' : 'transparent',
                    color: active ? '#fff' : '#94a3b8',
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {missingDailyChannels.length > 0 && (
          <div style={{ marginBottom: 12, padding: '8px 12px', borderRadius: 8, background: 'rgba(250,204,21,0.08)', border: '1px solid rgba(250,204,21,0.28)', color: '#fde68a', fontSize: 11, lineHeight: 1.45 }}>
            <strong>Daily Sheet Data Needed for {missingDailyChannels.join(' & ')}:</strong> Currently these sheets only contain monthly rows (<code>Month</code> / <code>Month-Year</code>). Add a <code>Date</code> column with daily rows in those sheets and click <strong>↻ Refresh Ads Sheets</strong> to show them right inside this {isWeeklyCmp ? 'Week-on-Week' : 'Last 2 Days'} table.
          </div>
        )}

        {!activePair ? (
          <div style={{ background: '#0f172a', padding: 14, borderRadius: 8, fontSize: 12, color: '#94a3b8', border: '1px solid #334155' }}>
            {isWeeklyCmp
              ? 'Not enough weekly `Date` rows under the current platform filter (at least 2 distinct calendar weeks are required for Week-on-Week comparison).'
              : 'No daily `Date` rows found under the current platform filter (at least 2 distinct daily dates are required for Last 2 Days comparison).'}
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{isWeeklyCmp ? 'Prev Week' : 'Prev Day'} ({prevPeriodTag})</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#f1f5f9', marginTop: 2 }}>{formatINR(activePair.prevSum.adRevenue)}</div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                  Spend {formatINR(activePair.prevSum.spend)} · ROAS {activePair.prevSum.roas != null ? `${activePair.prevSum.roas.toFixed(2)}x` : 'N/A'}
                  {isWeeklyCmp && activePair.prevDailyAvgRev != null ? ` · ${formatINR(activePair.prevDailyAvgRev)}/d` : ''}
                </div>
              </div>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{isWeeklyCmp ? 'Latest Week Achieved' : 'Latest Day Achieved'} ({curPeriodTag})</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>{formatINR(activePair.curSum.adRevenue)}</div>
                <div style={{ fontSize: 11, color: activePair.sumAchievedRevPct >= 100 ? '#4ade80' : '#facc15', fontWeight: 600, marginTop: 2 }}>
                  {activePair.sumAchievedRevPct.toFixed(1)}% of prev · Spend {formatINR(activePair.curSum.spend)} · {activePair.curSum.roas != null ? `${activePair.curSum.roas.toFixed(2)}x` : 'N/A'}
                  {isWeeklyCmp && activePair.curDailyAvgRev != null ? ` · ${formatINR(activePair.curDailyAvgRev)}/d` : ''}
                </div>
              </div>
              <div style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Ad Rev &amp; ROAS {isWeeklyCmp ? 'WoW Shift' : 'Shift'}</div>
                <div style={{ fontSize: 18, fontWeight: 800, color: activePair.sumRevDelta < 0 ? '#f87171' : '#4ade80', marginTop: 2 }}>
                  {activePair.sumRevChangePct != null ? `${activePair.sumRevChangePct >= 0 ? '▲ +' : '▼ '}${activePair.sumRevChangePct.toFixed(1)}%` : '—'}
                </div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                  Rev {activePair.sumRevDelta >= 0 ? '+' : ''}{formatINR(activePair.sumRevDelta)}
                  {activePair.roasDelta != null ? ` · ROAS ${activePair.roasDelta >= 0 ? '+' : ''}${activePair.roasDelta.toFixed(2)}x` : ''}
                  {isWeeklyCmp && activePair.paceRevChangePct != null ? ` · ${activePair.paceRevChangePct >= 0 ? '+' : ''}${activePair.paceRevChangePct.toFixed(1)}% pace/d` : ''}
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
              columns={twoDayColumns}
              rows={activeSegments}
              pageSize={10}
              filename={isWeeklyCmp ? 'ads_week_on_week_rca.csv' : 'ads_last_2_days_rca.csv'}
              emptyMessage={isWeeklyCmp ? 'No Week-on-Week Ads comparison rows available.' : 'No 2-day Ads comparison rows available.'}
            />

            {activeCampaigns.length > 0 && (
              <details style={{ marginTop: 14, background: '#0f172a', border: '1px solid #334155', borderRadius: 10, padding: '10px 14px' }}>
                <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#fca5a5' }}>
                  🔍 Top {activeCampaigns.length} Dropping Campaigns ({prevPeriodTag} → {curPeriodTag}) — RCA &amp; Fix Suggestions
                </summary>
                <div style={{ marginTop: 12 }}>
                  <DataTable
                    columns={campColumns}
                    rows={activeCampaigns}
                    pageSize={10}
                    filename={isWeeklyCmp ? 'ads_week_on_week_campaigns_rca.csv' : 'ads_last_2_days_campaigns_rca.csv'}
                    emptyMessage={isWeeklyCmp ? 'No dropping campaigns in these 2 weeks.' : 'No dropping campaigns in these 2 days.'}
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
