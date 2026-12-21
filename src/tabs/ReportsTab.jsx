import { useState, useMemo } from 'react'
import { num, parseDate, formatDate, sumPOField, calcFillRate, deliveryRatePercent, csvEscape } from '../lib/utils'
import { matchGlobalPlatform } from '../lib/rulebook'
import { CSVButton, DateRangePicker, EmptyState, ProfileSection } from '../components/ui'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend
} from 'recharts'

const CHART_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#eab308', '#f97316', '#06b6d4', '#ef4444', '#8b5cf6']

export default function ReportsTab({ data, platformFilter }) {
  const today = new Date()
  const thirtyDaysAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30)
  const [dateFrom, setDateFrom] = useState(formatDate(thirtyDaysAgo))
  const [dateTo, setDateTo] = useState(formatDate(today))

  const reportData = useMemo(() => {
    const fromD = parseDate(dateFrom)
    const toDRaw = parseDate(dateTo)
    const toD = toDRaw ? new Date(toDRaw.getFullYear(), toDRaw.getMonth(), toDRaw.getDate(), 23, 59, 59, 999) : null
    const map = {}
    for (const r of data) {
      const d = parseDate(r['DATE(MM-DD-YYYY)'])
      if (!d) continue
      if (fromD && d < fromD) continue
      if (toD && d > toD) continue
      if (platformFilter !== 'All' && !matchGlobalPlatform(r['Platform'], platformFilter)) continue
      const p = r['Platform'] || 'Unknown'
      if (!map[p]) map[p] = { platform: p, rows: [], orders: new Set(), delivered: new Set(), rto: new Set(), inTransit: new Set(), tonnage: 0, value: 0 }
      map[p].rows.push(r)
      map[p].orders.add(r['PO Number'])
      map[p].tonnage += num(r['Tonnage'])
      if (r['Status'] === 'Delivered') map[p].delivered.add(r['PO Number'])
      else if (r['Status'] === 'RTO') map[p].rto.add(r['PO Number'])
      else if (['In-Transit', 'Dispatched', 'Pending for Dispatch', 'Pending for Schedule', 'Ready for Dispatch', 'Pending', 'Processing'].includes(r['Status'] || '')) map[p].inTransit.add(r['PO Number'])
    }
    return Object.values(map).map(r => ({
      platform: r.platform,
      orders: r.orders.size,
      delivered: r.delivered.size,
      rto: r.rto.size,
      inTransit: r.inTransit.size,
      tonnage: r.tonnage,
      value: sumPOField(r.rows, 'PO Value with Tax'),
      deliveryRate: deliveryRatePercent(r.delivered.size, r.rto.size),
      fillRate: calcFillRate(r.rows),
    })).sort((a, b) => b.orders - a.orders)
  }, [data, dateFrom, dateTo, platformFilter])

  const chartData = useMemo(() => (reportData || []).slice(0, 8).map(r => {
    const name = String(r?.platform || 'Unknown')
    return {
      name: name.length > 12 ? name.slice(0, 10) + '...' : name,
      Orders: r?.orders || 0,
      Delivered: r?.delivered || 0,
      RTO: r?.rto || 0,
      'Delivery Rate': r.deliveryRate,
    }
  }), [reportData])

  const valuePieData = useMemo(() => (reportData || []).slice(0, 6).map(r => ({
    name: String(r?.platform || 'Unknown'),
    value: Math.round(r?.value || 0)
  })), [reportData])

  const reportCSVRows = () => {
    const header = 'Platform,Orders,Delivered,RTO,Open / In-Transit,Delivery Rate%,Fill Rate%,Tonnage (KG),Value'
    const rows = reportData.map(r => [
      r.platform, r.orders, r.delivered, r.rto, r.inTransit, r.deliveryRate, r.fillRate, Math.round(r.tonnage), Math.round(r.value),
    ].map(csvEscape).join(','))
    return [header, ...rows]
  }

  return (
    <>
      <header>
        <div>
          <h1>Reports</h1>
          <div className="date">{platformFilter !== 'All' ? `Platform: ${platformFilter} • ` : ''}Platform-wise summary</div>
        </div>
        <ProfileSection />
      </header>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 20, flexWrap: 'wrap' }}>
        <DateRangePicker from={dateFrom} to={dateTo} onFrom={setDateFrom} onTo={setDateTo} />
        <div style={{ marginLeft: 'auto' }}>
          <CSVButton makeRows={reportCSVRows} filename={`platform_report_${dateFrom}_to_${dateTo}.csv`} />
        </div>
      </div>

      <div className="charts-row" style={{ marginBottom: 20 }}>
        <div className="chart-card">
          <div className="chart-header">
            <div className="chart-title">Platform Comparison</div>
            <div className="chart-period">Orders, Deliveries & RTO</div>
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="name" stroke="#64748b" tick={{ fontSize: 10 }} angle={-30} textAnchor="end" height={60} />
              <YAxis stroke="#64748b" tick={{ fontSize: 11 }} />
              <ReTooltip
                contentStyle={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9' }}
              />
              <Legend wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} />
              <Bar dataKey="Orders" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Delivered" fill="#22c55e" radius={[4, 4, 0, 0]} />
              <Bar dataKey="RTO" fill="#ef4444" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="chart-card">
          <div className="chart-header">
            <div className="chart-title">Value Distribution</div>
            <div className="chart-period">PO value by platform</div>
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={valuePieData}
                cx="50%"
                cy="50%"
                outerRadius={100}
                innerRadius={50}
                dataKey="value"
                label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`}
                labelLine
              >
                {valuePieData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                ))}
              </Pie>
              <ReTooltip
                contentStyle={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9' }}
                formatter={(value) => ['₹' + value.toLocaleString(), 'Value']}
              />
              <Legend wrapperStyle={{ fontSize: 11, color: '#94a3b8' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="recent-orders" style={{ marginTop: 0 }}>
        <div className="orders-header">
          <div className="orders-title">Platform-wise Report</div>
          <div className="chart-period">{dateFrom} to {dateTo}{platformFilter !== 'All' ? ` • ${platformFilter}` : ''}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Platform</th>
              <th>Orders</th>
              <th>Delivered</th>
              <th>RTO</th>
              <th>Open / In-Transit</th>
              <th>Delivery Rate</th>
              <th>Fill Rate</th>
              <th>Tonnage (KG)</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {reportData.length === 0 ? (
              <tr><td colSpan={9}><EmptyState /></td></tr>
            ) : reportData.map((r, i) => (
              <tr key={i}>
                <td style={{ fontWeight: 600 }}>{r.platform}</td>
                <td>{r.orders}</td>
                <td style={{ color: '#22c55e', fontWeight: 600 }}>{r.delivered}</td>
                <td style={{ color: '#ef4444', fontWeight: 600 }}>{r.rto}</td>
                <td style={{ color: '#3b82f6', fontWeight: 600 }}>{r.inTransit}</td>
                <td style={{ color: r.deliveryRate == null ? 'var(--text-muted)' : r.deliveryRate >= 80 ? '#22c55e' : r.deliveryRate >= 50 ? '#eab308' : '#ef4444', fontWeight: 700 }}>{r.deliveryRate == null ? '—' : r.deliveryRate + '%'}</td>
                <td style={{ color: r.fillRate >= 80 ? '#22c55e' : r.fillRate >= 50 ? '#eab308' : '#ef4444', fontWeight: 700 }}>{r.fillRate}%</td>
                <td>{Math.round(r.tonnage)}</td>
                <td>₹{Math.round(r.value).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
