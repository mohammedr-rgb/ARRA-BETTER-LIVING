import { useState, useMemo, useEffect } from 'react'
import {
  deriveKeywordRecommendations,
  computeWastedSpendAndOpportunities,
  buildConsultantSummary,
} from '../../lib/ads/adsInsights'
import { DataTable } from '../DataTable'
import { StatCard } from '../ui'
import { cardStyle, controlStyle, formatINR, formatNum, roasTone } from './adsUiUtils'

const TRACKER_STORAGE_KEY = 'arra_ads_action_tracker_v1'

export function AdsKeywordsView({ keywords = [], cfg }) {
  const [kwStatus, setKwStatus] = useState('All')
  const recs = useMemo(() => deriveKeywordRecommendations(keywords, cfg), [keywords, cfg])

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
      label: 'Keyword · Channel',
      accessor: r => r.keyword,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.keyword}</div>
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
      label: 'Spend',
      align: 'right',
      accessor: r => Math.round(r.spend),
      exportAccessor: r => Math.round(r.spend),
      render: r => <span>{formatINR(r.spend)}</span>,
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
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#f1f5f9' }}>
              Keyword Intelligence ({shownKeywords.length} search terms)
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
              Source: <strong>Blinkit Seller &amp; Blinkit Vendor PRODUCT_LISTING</strong> (`Targeting Type = Keyword`). <em>Instamart &amp; Amazon Vendor Ads tabs do not contain keyword columns.</em>
            </div>
          </div>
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

        <DataTable
          columns={columns}
          rows={shownKeywords}
          pageSize={15}
          filename="ads_keyword_intelligence.csv"
          emptyMessage="No keyword rows in current filter (keywords exist on Blinkit PRODUCT_LISTING Seller & Vendor tabs)."
        />
      </div>

      {/* SUGGESTED KEYWORDS & NEGATIVE KEYWORDS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: 16 }}>
        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700, color: '#4ade80' }}>
            ✅ Data-Backed Keywords to Scale ({recs.dataBacked.length})
          </h3>
          {recs.dataBacked.length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>No keywords currently exceed {cfg.targetRoas}x Target ROAS under this filter.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recs.dataBacked.map((d, i) => (
                <div key={i} style={{ background: '#0f172a', padding: 10, borderRadius: 8, border: '1px solid #1e293b' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ color: '#f1f5f9', fontSize: 12 }}>{d.keyword}</strong>
                    <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'rgba(74,222,128,0.15)', color: '#4ade80', fontWeight: 700 }}>{d.source}</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>{d.basis}</div>
                  <div style={{ fontSize: 11, color: '#38bdf8', marginTop: 2 }}>{d.action}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700, color: '#c084fc' }}>
            🧪 Keyword Ideas to Test ({recs.ideasToTest.length})
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {recs.ideasToTest.map((d, i) => (
              <div key={i} style={{ background: '#0f172a', padding: 10, borderRadius: 8, border: '1px solid #1e293b' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ color: '#f1f5f9', fontSize: 12 }}>{d.keyword}</strong>
                  <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'rgba(192,132,252,0.15)', color: '#c084fc', fontWeight: 700 }}>{d.source}</span>
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>{d.basis}</div>
                <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>{d.action}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={cardStyle}>
          <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700, color: '#f87171' }}>
            🚫 Suggested Negative Keywords ({recs.negatives.length})
          </h3>
          {recs.negatives.length === 0 ? (
            <div style={{ fontSize: 12, color: '#94a3b8' }}>No keywords spent ≥ ₹{cfg.zeroOrderSpendThreshold} with 0 units under this filter.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {recs.negatives.map((k, i) => (
                <div key={i} style={{ background: '#0f172a', padding: 10, borderRadius: 8, border: '1px solid rgba(248,113,113,0.28)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ color: '#fca5a5', fontSize: 12 }}>{k.keyword}</strong>
                    <span style={{ fontSize: 11, fontWeight: 700, color: '#f87171' }}>{formatINR(k.spend)} wasted</span>
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{k.channelLabel} · {formatNum(k.impressions)} impr · {formatNum(k.addToCarts)} ATC · 0 units</div>
                </div>
              ))}
            </div>
          )}
        </div>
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
