import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, Legend,
} from 'recharts'
import { recommendReallocation } from '../../lib/ads/adsInsights'
import { DataTable } from '../DataTable'
import { ChartEmpty } from '../ui'
import { cardStyle, formatINR, formatNum, roasTone } from './adsUiUtils'

export default function AdsPlatformBudgetView({ platforms = [], cfg }) {
  const reallocations = recommendReallocation(platforms, cfg)

  const shareChartData = platforms.map(p => ({
    channel: p.key,
    'Spend Share %': p.spendSharePct != null ? Number(p.spendSharePct.toFixed(1)) : 0,
    'Revenue Share %': p.revenueSharePct != null ? Number(p.revenueSharePct.toFixed(1)) : 0,
  }))

  const columns = [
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
      label: 'Total Spend',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => <strong style={{ color: '#38bdf8' }}>{formatINR(r.spend)}</strong>,
    },
    {
      key: 'spendSharePct',
      label: 'Spend %',
      align: 'right',
      accessor: r => r.spendSharePct ?? 0,
      exportAccessor: r => r.spendSharePct != null ? Number(r.spendSharePct.toFixed(1)) : '',
      render: r => <span>{r.spendSharePct != null ? `${r.spendSharePct.toFixed(1)}%` : '—'}</span>,
    },
    {
      key: 'adRevenue',
      label: 'Ad Revenue',
      align: 'right',
      accessor: r => r.adRevenue ?? -1,
      exportAccessor: r => r.adRevenue != null ? Math.round(r.adRevenue) : '',
      render: r => (
        <span style={{ fontWeight: 700, color: r.hasRevenue ? '#4ade80' : '#64748b' }}>
          {r.hasRevenue ? formatINR(r.adRevenue) : 'Not reported'}
        </span>
      ),
    },
    {
      key: 'revenueSharePct',
      label: 'Rev % (vs Spend %)',
      align: 'right',
      accessor: r => r.revenueSharePct ?? -1,
      exportAccessor: r => r.revenueSharePct != null ? Number(r.revenueSharePct.toFixed(1)) : '',
      render: r => {
        if (r.revenueSharePct == null) return <span style={{ color: '#64748b' }}>—</span>
        const gap = r.shareGapPct ?? 0
        return (
          <div>
            <div>{r.revenueSharePct.toFixed(1)}%</div>
            <div style={{ fontSize: 10, color: gap >= 2 ? '#4ade80' : gap <= -2 ? '#f87171' : '#94a3b8' }}>
              {gap >= 2 ? `Under-invested (+${gap.toFixed(1)}%)` : gap <= -2 ? `Over-invested (${gap.toFixed(1)}%)` : 'Aligned'}
            </div>
          </div>
        )
      },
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
          <div style={{ background: tone.bg, padding: '4px 8px', borderRadius: 6, display: 'inline-block' }}>
            <div style={{ fontWeight: 800, color: tone.color }}>{r.roas != null ? `${r.roas.toFixed(2)}x` : 'N/A'}</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {r.acos != null ? `ACOS ${r.acos.toFixed(1)}%` : 'Traffic / Spend only'}
            </div>
          </div>
        )
      },
    },
    {
      key: 'traffic',
      label: 'Impr / Clicks / ATC',
      align: 'right',
      accessor: r => r.impressions ?? r.clicks ?? 0,
      exportAccessor: r => r.impressions ?? r.clicks ?? 0,
      render: r => (
        <div style={{ fontSize: 11 }}>
          <div>{r.impressions != null ? `Impr ${formatNum(r.impressions)}` : `Clicks ${formatNum(r.clicks)}`}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.clicks != null && r.cpc != null ? `CPC ₹${r.cpc.toFixed(1)}` : r.cpm != null ? `CPM ₹${Math.round(r.cpm)}` : ''}
            {r.addToCarts != null ? ` · ATC ${formatNum(r.addToCarts)}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'ordersUnits',
      label: 'Orders / Units',
      align: 'right',
      accessor: r => r.conversionsCount,
      exportAccessor: r => r.conversionsCount,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#e2e8f0' }}>
            {r.hasOrders ? `${formatNum(r.orders)} ord` : r.hasUnits ? `${formatNum(r.units)} units` : '—'}
          </div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.cpa != null ? `CPA ${formatINR(r.cpa)}` : r.costPerUnit != null ? `${formatINR(r.costPerUnit)}/u` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'directSharePct',
      label: 'Direct vs Indirect',
      align: 'right',
      accessor: r => r.directSharePct ?? -1,
      exportAccessor: r => r.directSharePct != null ? Number(r.directSharePct.toFixed(1)) : '',
      render: r => r.directSharePct != null
        ? (
          <div style={{ fontSize: 11 }}>
            <div>Direct {r.directSharePct.toFixed(0)}%</div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>
              {formatINR(r.directSales)} / {formatINR(r.indirectSales)}
            </div>
          </div>
        )
        : <span style={{ color: '#64748b' }}>—</span>,
    },
    {
      key: 'pacingPct',
      label: 'Est. Budget & Pacing',
      align: 'right',
      accessor: r => r.pacingPct ?? -1,
      exportAccessor: r => r.pacingPct != null ? Number(r.pacingPct.toFixed(1)) : '',
      render: r => r.hasBudget
        ? (
          <div style={{ fontSize: 11 }}>
            <div style={{ fontWeight: 700, color: r.pacingPct > 120 ? '#f87171' : r.pacingPct < 60 ? '#facc15' : '#4ade80' }}>
              {r.pacingPct.toFixed(0)}% paced
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }}>Est {formatINR(r.budgetEst)}</div>
          </div>
        )
        : <span style={{ color: '#64748b', fontSize: 11 }}>No ₹ budget col</span>,
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={cardStyle}>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
          Platform-Wise Performance, Spend Share vs Revenue Share &amp; Budget Pacing
        </h2>
        <p style={{ margin: '0 0 14px', fontSize: 12, color: '#94a3b8' }}>
          Includes <strong>Amazon Vendor</strong> (Spend = <em>Campaign budget amount</em>, Ad Revenue = <em>Total cost</em>), <strong>Swiggy Instamart</strong>, <strong>Blinkit Vendor</strong>, and <strong>Blinkit Seller</strong> side by side.
        </p>

        <DataTable
          columns={columns}
          rows={platforms}
          pageSize={10}
          filename="ads_platform_budget_performance.csv"
          emptyMessage="No platform performance rows match filters."
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 16 }}>
        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
            Spend Share % vs Revenue Share % (Over / Under-Invested Channels)
          </h3>
          {shareChartData.length === 0 ? (
            <ChartEmpty icon="📊" message="No share comparison available" />
          ) : (
            <div style={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={shareChartData} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                  <XAxis dataKey="channel" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `${v}%`} />
                  <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} formatter={v => `${v}%`} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Spend Share %" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Revenue Share %" fill="#4ade80" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700, color: '#f1f5f9' }}>
            Recommended Budget Reallocation (Expected ₹ Impact)
          </h3>
          {reallocations.length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8', lineHeight: 1.5 }}>
              Need at least one platform above Target ROAS ({cfg.targetRoas}x) and one below Break-Even ({cfg.breakEvenRoas.toFixed(1)}x) in the current filter scope to compute an exact shift. Switch to <strong>All Accounts</strong> to compare Blinkit Vendor (~5.0x) vs Blinkit Seller (~0.47x) &amp; Instamart.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {reallocations.map((r, i) => (
                <div key={i} style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: 12 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#f1f5f9' }}>
                    Shift <span style={{ color: '#facc15' }}>{formatINR(r.shiftSpend)}</span> (25%) from <span style={{ color: '#f87171' }}>{r.from}</span> ({r.fromRoas.toFixed(2)}x) → <span style={{ color: '#4ade80' }}>{r.to}</span> ({r.toRoas.toFixed(2)}x)
                  </div>
                  <div style={{ fontSize: 12, color: '#cbd5e1', marginTop: 4 }}>
                    Expected incremental ad revenue impact: <strong style={{ color: '#4ade80' }}>+{formatINR(r.expectedRevLift)}</strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
