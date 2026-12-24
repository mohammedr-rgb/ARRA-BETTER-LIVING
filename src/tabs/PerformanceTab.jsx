import { useEffect, useMemo, useState } from 'react'
import { csvEscape, formatDate, MONTH_NAMES } from '../lib/utils'
import {
  PERFORMANCE_AGING_BUCKETS,
  computeSupplyChainPerformance,
  computeWoWCityComparison,
  getPerformanceMonthOptions,
  parsePoDate,
  resolvePoPeriodDate,
} from '../lib/performanceAnalytics'
import { CSVButton, DateRangePicker, EmptyState, ProfileSection } from '../components/ui'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend,
} from 'recharts'

const CHART_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#eab308', '#f97316', '#06b6d4', '#ef4444', '#8b5cf6']

const perfTooltipStyle = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-primary)',
  fontSize: 12,
}

const perfSelectStyle = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-primary)',
  padding: '8px 12px',
  fontSize: 13,
  cursor: 'pointer',
}

export default function PerformanceTab({ data = [], platformFilter = 'All' }) {
  const latestPoDate = useMemo(() => {
    let max = null
    for (const r of data) {
      const d = parsePoDate(r['DATE(MM-DD-YYYY)'] || r['Date (MM-DD-YYYY)']) || resolvePoPeriodDate(r)
      if (d && (!max || d > max)) max = d
    }
    return max || new Date()
  }, [data])

  const [wowDateFrom, setWowDateFrom] = useState(() => {
    const start = new Date(latestPoDate.getFullYear(), latestPoDate.getMonth(), latestPoDate.getDate() - 13)
    return formatDate(start)
  })
  const [wowDateTo, setWowDateTo] = useState(() => formatDate(latestPoDate))
  const [wowTouched, setWowTouched] = useState(false)
  const [wowPlatformFilter, setWowPlatformFilter] = useState('All')

  useEffect(() => {
    if (wowTouched || !data.length) return
    const start = new Date(latestPoDate.getFullYear(), latestPoDate.getMonth(), latestPoDate.getDate() - 13)
    setWowDateFrom(formatDate(start))
    setWowDateTo(formatDate(latestPoDate))
  }, [data.length, latestPoDate, wowTouched])

  const [selectedMonths, setSelectedMonths] = useState(() => new Set())

  const monthOptions = useMemo(() => getPerformanceMonthOptions(data), [data])

  const periodData = useMemo(() => {
    if (!selectedMonths.size) return data
    return data.filter(r => {
      const d = resolvePoPeriodDate(r)
      return d && selectedMonths.has(d.getFullYear() * 12 + d.getMonth())
    })
  }, [data, selectedMonths])

  const wowPlatforms = useMemo(() => {
    const set = new Set()
    data.forEach(r => { if (r['Platform']) set.add(r['Platform']) })
    return ['All', ...Array.from(set).sort()]
  }, [data])

  const scopeLabel = useMemo(() => {
    if (!selectedMonths.size) return 'All months'
    return [...selectedMonths]
      .sort((a, b) => b - a)
      .map(mk => MONTH_NAMES[mk % 12] + ' ' + String(Math.floor(mk / 12)).slice(2))
      .join(', ')
  }, [selectedMonths])

  const analysis = useMemo(
    () => computeSupplyChainPerformance(periodData, platformFilter),
    [periodData, platformFilter],
  )

  const activeAgingBuckets = useMemo(() => {
    const pocRows = Object.values(analysis.pocMap)
    const active = PERFORMANCE_AGING_BUCKETS.filter(b => pocRows.some(r => (r.aging[b.key] || 0) > 0))
    return active.length ? active : PERFORMANCE_AGING_BUCKETS
  }, [analysis.pocMap])

  const transportChartData = useMemo(() => (analysis.transportData || []).slice(0, 8).map(t => {
    const name = String(t?.transporter || 'Unknown')
    return {
      name: name.length > 14 ? name.slice(0, 12) + '...' : name,
      'Cost/KG': parseFloat(t?.costPerKG ? t.costPerKG.toFixed(2) : 0),
      POs: t?.count || 0,
    }
  }), [analysis])

  const leadChartData = useMemo(() => (analysis.leadData || []).slice(0, 8).map(l => {
    const name = String(l?.platform || 'Unknown')
    return {
      name: name.length > 14 ? name.slice(0, 12) + '...' : name,
      Booking: l?.avgBooking === '—' ? 0 : (l?.avgBooking || 0),
      Delivery: l?.avgDelivery === '—' ? 0 : (l?.avgDelivery || 0),
      Total: l?.avgTotal === '—' ? 0 : (l?.avgTotal || 0),
    }
  }), [analysis])

  const fillChartData = useMemo(() => (analysis.fillData || []).filter(x => (x?.samples || 0) > 1).slice(0, 10).map(f => {
    const name = String(f?.product || 'Unknown')
    return {
      name: name.length > 16 ? name.slice(0, 14) + '...' : name,
      'Fill Rate': f?.avgFinal || 0,
      Gap: f?.gap || 0,
    }
  }), [analysis])

  const rtoPieData = useMemo(() => (analysis.rtoData || []).slice(0, 6).map(r => ({
    name: String(r?.reason || 'Other'),
    value: r?.count || 0,
  })), [analysis])

  const perfCSVRows = () => {
    const header = 'Section,Metric,Value'
    const rows = []
    const add = (s, m, v) => rows.push([s, m, v].map(csvEscape).join(','))
    add('Overview', 'Avg Booking Lead Time', analysis.overallBooking !== null ? analysis.overallBooking + ' days' : '—')
    add('Overview', 'Avg Delivery Lead Time', analysis.overallDelivery !== null ? analysis.overallDelivery + ' days' : '—')
    add('Overview', 'Avg Final Fill Rate', analysis.overallFillRate !== null ? analysis.overallFillRate + '%' : '—')
    add('Overview', 'Avg Transport Cost/KG', analysis.overallCostPerKG !== null ? '₹' + analysis.overallCostPerKG.toFixed(2) : '—')
    Object.values(analysis.pocMap).sort((a, b) => b.count - a.count).forEach(p => add('PO Booking', p.platform, p.count + ' POs'))
    analysis.transportData.forEach(t => add('Transport', t.transporter, `₹${t.costPerKG.toFixed(2)}/KG, ${t.count} POs, ${t.costPct.toFixed(1)}% of value`))
    analysis.leadData.forEach(l => add('Lead Time', l.platform, `${l.avgTotal} days total (booking ${l.avgBooking}d, delivery ${l.avgDelivery}d)`))
    analysis.fillData.filter(x => x.samples > 1).slice(0, 20).forEach(f => add('Fill Rate', f.product, `Final ${f.avgFinal}%, gap ${f.gap}%`))
    analysis.cityFillData.forEach(c => add('City Fill', c.city, `Fill ${c.avgFinal}%, Samples ${c.samples}`))
    analysis.rtoData.forEach(r => add('RTO', r.reason, `${r.count} occurrences, ₹${Math.round(r.value).toLocaleString()} at risk`))
    return [header, ...rows]
  }

  const avgCostPerKG = analysis.overallCostPerKG != null ? analysis.overallCostPerKG.toFixed(2) : '—'

  return (
    <>
      <header>
        <div>
          <h1>Supply Chain Performance</h1>
          <div className="date">Data-driven analysis &amp; recommendations • {scopeLabel} • Platform: {platformFilter}</div>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, letterSpacing: 0.5 }}>PERIOD</span>
          <button
            type="button"
            onClick={() => setSelectedMonths(new Set())}
            style={{
              padding: '4px 10px',
              borderRadius: 16,
              border: '1px solid ' + (selectedMonths.size === 0 ? 'var(--accent)' : 'var(--border)'),
              background: selectedMonths.size === 0 ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              color: selectedMonths.size === 0 ? 'var(--accent)' : 'var(--text-secondary)',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            All
          </button>
          {monthOptions.map(m => {
            const on = selectedMonths.has(m.mk)
            return (
              <button
                type="button"
                key={m.mk}
                onClick={() => setSelectedMonths(prev => {
                  const next = new Set(prev)
                  if (next.has(m.mk)) next.delete(m.mk)
                  else next.add(m.mk)
                  return next
                })}
                style={{
                  padding: '4px 10px',
                  borderRadius: 16,
                  border: '1px solid ' + (on ? '#22c55e' : 'var(--border)'),
                  background: on ? 'rgba(34,197,94,0.15)' : 'var(--bg-elevated)',
                  color: on ? '#22c55e' : 'var(--text-secondary)',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            )
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8 }}>
          <CSVButton makeRows={perfCSVRows} filename="performance_report.csv" />
          <ProfileSection />
        </div>
      </header>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Avg Booking Lead Time</div>
            <div className="stat-icon" style={{ background: 'rgba(59,130,246,0.15)', color: '#3b82f6' }}>📅</div>
          </div>
          <div className="stat-value">{analysis.overallBooking !== null ? analysis.overallBooking + ' days' : '—'}</div>
          <div className="stat-change" style={{ color: 'var(--text-secondary)' }}>PO Released → Appointment</div>
        </div>
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Avg Delivery Lead Time</div>
            <div className="stat-icon" style={{ background: 'rgba(34,197,94,0.15)', color: '#22c55e' }}>🚚</div>
          </div>
          <div className="stat-value">{analysis.overallDelivery !== null ? analysis.overallDelivery + ' days' : '—'}</div>
          <div className="stat-change" style={{ color: 'var(--text-secondary)' }}>Appointment → Delivered</div>
        </div>
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Avg Final Fill Rate</div>
            <div className="stat-icon" style={{ background: 'rgba(168,85,247,0.15)', color: '#a855f7' }}>🎯</div>
          </div>
          <div className="stat-value">{analysis.overallFillRate !== null ? analysis.overallFillRate + '%' : '—'}</div>
          <div className="stat-change" style={{ color: 'var(--warning)' }}>Delivered PO fill rate</div>
        </div>
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">Avg Transport Cost/KG</div>
            <div className="stat-icon" style={{ background: 'rgba(234,179,8,0.15)', color: '#eab308' }}>💰</div>
          </div>
          <div className="stat-value">{analysis.overallCostPerKG !== null ? '₹' + analysis.overallCostPerKG.toFixed(2) : '—'}</div>
          <div className="stat-change" style={{ color: 'var(--text-secondary)' }}>Across {analysis.transportData.length} carriers</div>
        </div>
      </div>

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">1. PO Booking Analysis — Aging &amp; Freshness</div>
          <div className="chart-period">Root cause: delayed bookings reduce delivery reliability</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Total POs</th>
              {activeAgingBuckets.map(b => <th key={b.key}>{b.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {Object.values(analysis.pocMap).sort((a, b) => b.count - a.count).map(row => (
              <tr key={row.platform}>
                <td style={{ fontWeight: 600 }}>{row.platform}</td>
                <td>{row.count}</td>
                {activeAgingBuckets.map(b => <td key={b.key}>{row.aging[b.key] || 0}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 16, padding: 16, background: 'rgba(59,130,246,0.08)', borderRadius: 10, border: '1px solid rgba(59,130,246,0.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--accent)', marginBottom: 8 }}>💡 Suggestions for PO Booking</div>
          <ul style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: 20 }}>
            <li><strong style={{ color: 'var(--text-primary)' }}>Reduce aging:</strong> Target 80%+ POs in Less than 7 days bucket. Currently high aging POs increase RTO risk.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Consolidate PO releases:</strong> Batch POs on fixed weekdays to streamline transporter scheduling and reduce booking lead time.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Align with platform cycles:</strong> Sync PO release with platform-specific demand cycles to avoid last-minute rushes.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Automate reorder triggers:</strong> Set min-stock alerts per product to automate PO generation before stockout.</li>
          </ul>
        </div>
      </div>

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">2. Transporter Cost Analysis — Charge Efficiency</div>
          <div className="chart-period">Root cause: uneven carrier costs impact margins</div>
        </div>
        {transportChartData.length > 0 && (
          <div className="charts-row" style={{ marginBottom: 16 }}>
            <div className="chart-card" style={{ flex: 1, minWidth: 0 }}>
              <div className="chart-header">
                <div className="chart-title">Cost per KG by Transporter</div>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={transportChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" />
                  <XAxis dataKey="name" stroke="var(--text-muted)" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
                  <YAxis stroke="var(--text-muted)" tick={{ fontSize: 11 }} />
                  <ReTooltip contentStyle={perfTooltipStyle} formatter={value => [`₹${value}`, 'Cost/KG']} />
                  <Bar dataKey="Cost/KG" radius={[4, 4, 0, 0]}>
                    {transportChartData.map(entry => (
                      <Cell key={entry.name} fill={entry['Cost/KG'] > analysis.overallCostPerKG ? '#ef4444' : '#22c55e'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>Transporter</th>
              <th>POs Handled</th>
              <th>Total Charge</th>
              <th>Tonnage (KG)</th>
              <th>Cost/KG</th>
              <th>Cost as % of Value</th>
              <th>Efficiency</th>
            </tr>
          </thead>
          <tbody>
            {analysis.transportData.length === 0 ? (
              <tr><td colSpan={7}><EmptyState /></td></tr>
            ) : analysis.transportData.map(row => (
              <tr key={row.transporter}>
                <td style={{ fontWeight: 600 }}>{row.transporter}</td>
                <td>{row.count}</td>
                <td>₹{Math.round(row.charge).toLocaleString()}</td>
                <td>{Math.round(row.tonnage)}</td>
                <td style={{ fontWeight: 700, color: analysis.overallCostPerKG != null && row.costPerKG > analysis.overallCostPerKG ? '#ef4444' : '#22c55e' }}>₹{row.costPerKG.toFixed(2)}</td>
                <td>{row.costPct.toFixed(1)}%</td>
                <td>
                  <span style={{ color: row.costPct <= 5 ? '#22c55e' : row.costPct <= 10 ? '#eab308' : '#ef4444', fontWeight: 600 }}>
                    {row.costPct <= 5 ? 'Good' : row.costPct <= 10 ? 'Average' : 'High'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 16, padding: 16, background: 'rgba(34,197,94,0.08)', borderRadius: 10, border: '1px solid rgba(34,197,94,0.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#22c55e', marginBottom: 8 }}>💡 Suggestion for Transport Cost</div>
          <ul style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: 20 }}>
            <li><strong style={{ color: 'var(--text-primary)' }}>Negotiate with high-cost carriers:</strong> Carriers above avg ₹{avgCostPerKG}/KG need rate renegotiation or volume-based discounts.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Consolidate tonnage:</strong> Combine smaller loads into full truckloads to reduce per-KG cost for Own Vehicle / long-haul routes.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Compare cost vs value:</strong> Transport cost &gt; 10% of PO value is a red flag — review pricing for high-value low-weight products.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Optimize route allocation:</strong> Assign high-volume city routes to lowest-cost reliable carriers.</li>
          </ul>
        </div>
      </div>

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">3. Lead Time Analysis — Booking-to-Delivery</div>
          <div className="chart-period">Root cause: long cycle times reduce fill rates</div>
        </div>
        {leadChartData.length > 0 && (
          <div className="charts-row" style={{ marginBottom: 16 }}>
            <div className="chart-card" style={{ flex: 1, minWidth: 0 }}>
              <div className="chart-header">
                <div className="chart-title">Lead Time by Platform</div>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={leadChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" />
                  <XAxis dataKey="name" stroke="var(--text-muted)" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
                  <YAxis stroke="var(--text-muted)" tick={{ fontSize: 11 }} />
                  <ReTooltip contentStyle={perfTooltipStyle} formatter={value => [value + ' days', '']} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Booking" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Delivery" fill="#22c55e" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Avg Booking (days)</th>
              <th>Avg Delivery (days)</th>
              <th>Avg Total (days)</th>
              <th>Samples</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {analysis.leadData.length === 0 ? (
              <tr><td colSpan={6}><EmptyState /></td></tr>
            ) : analysis.leadData.map(row => (
              <tr key={row.platform}>
                <td style={{ fontWeight: 600 }}>{row.platform}</td>
                <td>{row.avgBooking === '—' ? '—' : <span style={{ color: row.avgBooking > 10 ? '#ef4444' : row.avgBooking > 5 ? '#eab308' : '#22c55e', fontWeight: 600 }}>{row.avgBooking}d</span>}</td>
                <td>{row.avgDelivery === '—' ? '—' : <span style={{ color: row.avgDelivery > 5 ? '#ef4444' : row.avgDelivery > 3 ? '#eab308' : '#22c55e', fontWeight: 600 }}>{row.avgDelivery}d</span>}</td>
                <td style={{ fontWeight: 700 }}>{row.avgTotal === '—' ? '—' : `${row.avgTotal}d`}</td>
                <td>{row.samples}</td>
                <td><span style={{ color: row.avgTotal === '—' ? 'var(--text-muted)' : row.avgTotal <= 10 ? '#22c55e' : row.avgTotal <= 20 ? '#eab308' : '#ef4444', fontWeight: 600 }}>{row.avgTotal === '—' ? 'N/A' : row.avgTotal <= 10 ? 'Fast' : row.avgTotal <= 20 ? 'Moderate' : 'Slow'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 16, padding: 16, background: 'rgba(99,102,241,0.08)', borderRadius: 10, border: '1px solid rgba(99,102,241,0.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#6366f1', marginBottom: 8 }}>💡 Suggestions for Lead Time Reduction</div>
          <ul style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: 20 }}>
            <li><strong style={{ color: 'var(--text-primary)' }}>Reduce booking lead time:</strong> Target &lt;3 days from PO release to appointment by pre-booking transporter slots.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Improve appointment compliance:</strong> Enforce appointment scheduling within 48h of PO release — late appointments cascade into delayed deliveries.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Platform-specific SLAs:</strong> Platforms with &gt;15 day total lead time need dedicated escalation — consider split delivery models.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Real-time tracking:</strong> Implement GPS tracking for high-value shipments to proactively manage delays.</li>
          </ul>
        </div>
      </div>

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">4. Availability &amp; Fill Rate Analysis (Delivered POs)</div>
          <div className="chart-period">Root cause: fill rate drops from dispatch to delivery</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Final Fill %</th>
              <th>Drop-off Gap</th>
              <th>Tonnage (KG)</th>
              <th>Units Ordered</th>
            </tr>
          </thead>
          <tbody>
            {analysis.fillData.filter(x => x.samples > 1).slice(0, 20).map(row => (
              <tr key={row.product}>
                <td style={{ fontWeight: 600, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.product}>{row.product}</td>
                <td style={{ fontWeight: 700, color: row.avgFinal >= 90 ? '#22c55e' : row.avgFinal >= 70 ? '#eab308' : '#ef4444' }}>{row.avgFinal}%</td>
                <td><span style={{ color: row.gap > 10 ? '#ef4444' : row.gap > 5 ? '#eab308' : '#22c55e', fontWeight: 600 }}>{row.gap}%</span></td>
                <td style={{ fontWeight: 600 }}>{Math.round(row.tonnage).toLocaleString()}</td>
                <td>{row.samples.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ marginTop: 16, padding: 16, background: 'rgba(168,85,247,0.08)', borderRadius: 10, border: '1px solid rgba(168,85,247,0.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: '#a855f7', marginBottom: 8 }}>💡 Suggestions for Availability Improvement</div>
          <ul style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: 20 }}>
            <li><strong style={{ color: 'var(--text-primary)' }}>Close the dispatch-to-delivery gap:</strong> Products with &gt;10% drop-off need quality checks at dispatch — damage during transit is a key driver.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Safety stock for fill-rate losers:</strong> Keep 15-20% buffer stock for products with final fill rate &lt;80% to absorb variability.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>City-specific inventory planning:</strong> High RTO rate cities need separate stock allocation — one-size-fits-all fails.</li>
            <li><strong style={{ color: 'var(--text-primary)' }}>Improve packaging:</strong> Damage-related RTO (most common reason) can be reduced with better packaging and handling SOPs.</li>
          </ul>
        </div>
      </div>

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">5. Fill Rate Analysis — Product &amp; City Gaps</div>
          <div className="chart-period">Root cause: low fill rate = lost revenue &amp; customer dissatisfaction</div>
        </div>
        {fillChartData.length > 0 && (
          <div className="charts-row" style={{ marginBottom: 16 }}>
            <div className="chart-card" style={{ flex: 1, minWidth: 0 }}>
              <div className="chart-header">
                <div className="chart-title">Fill Rate vs Gap by Product</div>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={fillChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--grid-stroke)" />
                  <XAxis dataKey="name" stroke="var(--text-muted)" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
                  <YAxis stroke="var(--text-muted)" tick={{ fontSize: 11 }} />
                  <ReTooltip contentStyle={perfTooltipStyle} formatter={value => [value + '%', '']} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Fill Rate" fill="#22c55e" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Gap" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>City</th>
              <th>Final Fill Rate</th>
              <th>Delivered POs</th>
              <th>Priority</th>
            </tr>
          </thead>
          <tbody>
            {analysis.cityFillData.length === 0 ? (
              <tr><td colSpan={4}><EmptyState /></td></tr>
            ) : analysis.cityFillData.map(row => (
              <tr key={row.city}>
                <td style={{ fontWeight: 600 }}>{row.city}</td>
                <td style={{ fontWeight: 700, color: row.avgFinal === null ? 'var(--text-muted)' : row.avgFinal >= 90 ? '#22c55e' : row.avgFinal >= 70 ? '#eab308' : '#ef4444' }}>{row.avgFinal !== null ? row.avgFinal + '%' : '—'}</td>
                <td>{row.samples}</td>
                <td><span style={{ padding: '2px 10px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: row.avgFinal === null ? 'rgba(100,116,139,0.2)' : row.avgFinal < 70 ? 'rgba(239,68,68,0.2)' : row.avgFinal < 90 ? 'rgba(234,179,8,0.2)' : 'rgba(34,197,94,0.2)', color: row.avgFinal === null ? 'var(--text-muted)' : row.avgFinal < 70 ? '#ef4444' : row.avgFinal < 90 ? '#eab308' : '#22c55e' }}>{row.avgFinal === null ? '⚪ No Data' : row.avgFinal < 70 ? '🔴 Critical' : row.avgFinal < 90 ? '🟡 Monitor' : '🟢 Good'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {analysis.rtoData.length > 0 && (
        <div className="recent-orders" style={{ marginBottom: 20 }}>
          <div className="orders-header">
            <div className="orders-title">6. RTO Root Cause — Return Analysis</div>
            <div className="chart-period">Root cause: understanding return reasons enables targeted fixes</div>
          </div>
          {rtoPieData.length > 0 && (
            <div className="charts-row" style={{ marginBottom: 16 }}>
              <div className="chart-card" style={{ flex: 1, minWidth: 0 }}>
                <div className="chart-header">
                  <div className="chart-title">RTO by Reason</div>
                </div>
                <ResponsiveContainer width="100%" height={260}>
                  <PieChart>
                    <Pie
                      data={rtoPieData}
                      cx="50%"
                      cy="50%"
                      outerRadius={100}
                      innerRadius={50}
                      dataKey="value"
                      nameKey="name"
                      label={({ name, percent }) => `${String(name).slice(0, 16)} ${(percent * 100).toFixed(0)}%`}
                      labelLine
                    >
                      {rtoPieData.map((entry, idx) => (
                        <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <ReTooltip contentStyle={perfTooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>RTO Reason</th>
                <th>Occurrences</th>
                <th>Tonnage Lost (KG)</th>
                <th>Value at Risk</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const total = analysis.rtoData.reduce((s, r) => s + r.count, 0)
                return analysis.rtoData.map(row => (
                  <tr key={row.reason}>
                    <td style={{ fontWeight: 600 }}>{row.reason}</td>
                    <td>{row.count}</td>
                    <td>{Math.round(row.tonnage)}</td>
                    <td style={{ color: '#ef4444', fontWeight: 600 }}>₹{Math.round(row.value).toLocaleString()}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div style={{ width: 80, height: 6, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{ width: `${total ? (row.count / total) * 100 : 0}%`, height: '100%', background: '#ef4444', borderRadius: 3 }} />
                        </div>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{total ? ((row.count / total) * 100).toFixed(1) : 0}%</span>
                      </div>
                    </td>
                  </tr>
                ))
              })()}
            </tbody>
          </table>
          <div style={{ marginTop: 16, padding: 16, background: 'rgba(239,68,68,0.08)', borderRadius: 10, border: '1px solid rgba(239,68,68,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#ef4444', marginBottom: 8 }}>💡 Suggestions for Fill Rate Improvement</div>
            <ul style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.8, paddingLeft: 20 }}>
              <li><strong style={{ color: 'var(--text-primary)' }}>Target #1 RTO reason:</strong> {analysis.rtoData.length ? `${analysis.rtoData[0].reason} (${analysis.rtoData[0].count} occurrences)` : 'N/A'} — implement corrective action plan immediately.</li>
              <li><strong style={{ color: 'var(--text-primary)' }}>Quality gates at dispatch:</strong> Add inspection checkpoint for products with history of damage-related returns.</li>
              <li><strong style={{ color: 'var(--text-primary)' }}>Transporter scorecard:</strong> Track fill rate performance per carrier and phase out low performers (&lt;80% final fill rate).</li>
              <li><strong style={{ color: 'var(--text-primary)' }}>Customer communication:</strong> Pre-delivery SMS/email with delivery window reduces rejection and RTO.</li>
              <li><strong style={{ color: 'var(--text-primary)' }}>Monthly business review:</strong> Review top-5 fill rate losers monthly with cross-functional team (warehouse, logistics, sales).</li>
            </ul>
          </div>
        </div>
      )}

      <div className="recent-orders" style={{ marginBottom: 20 }}>
        <div className="orders-header">
          <div className="orders-title">7. Week-on-Week City Performance</div>
          <div className="chart-period">Current vs Previous window</div>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
          <DateRangePicker
            from={wowDateFrom}
            to={wowDateTo}
            onFrom={v => { setWowTouched(true); setWowDateFrom(v) }}
            onTo={v => { setWowTouched(true); setWowDateTo(v) }}
          />
          <select value={wowPlatformFilter} onChange={e => setWowPlatformFilter(e.target.value)} style={perfSelectStyle}>
            {wowPlatforms.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <WoWCityTable data={data} dateFrom={wowDateFrom} dateTo={wowDateTo} platformFilter={wowPlatformFilter} />
      </div>
    </>
  )
}

function WoWCityTable({ data, dateFrom, dateTo, platformFilter }) {
  const wowData = useMemo(
    () => computeWoWCityComparison(data, { dateFrom, dateTo, platformFilter }),
    [data, dateFrom, dateTo, platformFilter],
  )

  if (!wowData.length) return <EmptyState message="No data for week-over-week comparison." />

  const maxOrders = Math.max(...wowData.map(r => Math.max(r.currOrders, r.prevOrders)), 1)

  return (
    <div style={{ overflowX: 'auto' }}>
      <table>
        <thead>
          <tr>
            <th>City</th>
            <th colSpan={2}>Orders</th>
            <th>Orders Change</th>
            <th colSpan={2}>Value</th>
            <th>Value Change</th>
            <th colSpan={2}>Tonnage</th>
            <th>Tonnage Change</th>
          </tr>
        </thead>
        <tbody>
          {wowData.map(row => {
            const ordChange = row.prevOrders ? (((row.currOrders - row.prevOrders) / row.prevOrders) * 100).toFixed(1) : null
            const valChange = row.prevValue ? (((row.currValue - row.prevValue) / row.prevValue) * 100).toFixed(1) : null
            const tonChange = row.prevTonnage ? (((row.currTonnage - row.prevTonnage) / row.prevTonnage) * 100).toFixed(1) : null

            const renderChangeBadge = change => {
              if (change === null) return <span style={{ color: 'var(--text-muted)' }}>—</span>
              const isUp = Number(change) >= 0
              return (
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  background: isUp ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                  color: isUp ? '#22c55e' : '#ef4444',
                  padding: '3px 10px',
                  borderRadius: 20,
                  fontSize: 12,
                  fontWeight: 700,
                }}>
                  <span>{isUp ? '▲' : '▼'}</span>
                  <span>{Math.abs(Number(change))}%</span>
                </span>
              )
            }

            const renderMiniBar = (curr, prev) => {
              const cw = maxOrders ? (curr / maxOrders) * 100 : 0
              const pw = maxOrders ? (prev / maxOrders) * 100 : 0
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 80 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{curr}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{prev}</span>
                  </div>
                  <div style={{ height: 6, background: 'var(--bg-subtle)', borderRadius: 3, position: 'relative', overflow: 'hidden' }}>
                    <div style={{ width: `${pw}%`, height: '100%', background: 'var(--text-muted)', borderRadius: 3, position: 'absolute', left: 0, opacity: 0.45 }} />
                    <div style={{ width: `${cw}%`, height: '100%', background: 'var(--accent)', borderRadius: 3, position: 'absolute', left: 0, opacity: 0.85 }} />
                  </div>
                </div>
              )
            }

            return (
              <tr key={row.city}>
                <td style={{ fontWeight: 600 }}>{row.city}</td>
                <td>{renderMiniBar(row.currOrders, row.prevOrders)}</td>
                <td style={{ fontSize: 11, color: 'var(--text-muted)' }}>Curr / Prev</td>
                <td>{renderChangeBadge(ordChange)}</td>
                <td style={{ fontWeight: 600, fontSize: 13 }}>₹{Math.round(row.currValue / 1e3).toLocaleString()}K</td>
                <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>₹{Math.round(row.prevValue / 1e3).toLocaleString()}K</td>
                <td>{renderChangeBadge(valChange)}</td>
                <td style={{ fontWeight: 600, fontSize: 13 }}>{Math.round(row.currTonnage)} KG</td>
                <td style={{ color: 'var(--text-muted)', fontSize: 12 }}>{Math.round(row.prevTonnage)} KG</td>
                <td>{renderChangeBadge(tonChange)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
