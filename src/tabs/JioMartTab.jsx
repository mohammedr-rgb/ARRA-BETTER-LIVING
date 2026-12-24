import { useCallback, useEffect, useMemo, useState } from 'react'
import { ProfileSection } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { parseCSVRaw, recordsToObjects } from '../lib/utils'
import { JIOMART_DATASETS, getSpreadsheetId, loadJioMartConfig } from '../lib/jiomartConfig'
import { calculateJioMartMetrics, formatINR, normalizeRows, parseSheetDate } from '../lib/jiomartAnalytics'
import { resolveYesterdayIso } from '../lib/rulebook'

async function fetchDataset(id, source, spreadsheetId) {
  if (!source?.tab?.trim()) throw new Error(`Set the tab name for ${id} in Settings > Data Sources.`)
  const encodedId = encodeURIComponent(spreadsheetId)
  const urls = [
    ...(source.gid ? [`https://docs.google.com/spreadsheets/d/${encodedId}/export?format=csv&gid=${encodeURIComponent(source.gid)}`] : []),
    `https://docs.google.com/spreadsheets/d/${encodedId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(source.tab.trim())}&t=${Date.now()}`,
  ]
  let lastError = null
  for (const url of urls) {
    try {
      const response = await fetch(url, { cache: 'no-store' })
      if (!response.ok) throw new Error(`Could not read configured tab for ${id} (HTTP ${response.status}). Check sheet sharing and the saved tab name.`)
      const csv = await response.text()
      if (/^\s*<!doctype html/i.test(csv) || /Sign in to continue/i.test(csv)) throw new Error('Google Sheets returned a sign-in page. Share the sheet as viewer or use a published CSV source.')
      const parsedRecords = parseCSVRaw(csv)
      const headerRowIdx = Math.max(0, (Number(source.headerRow) || 1) - 1)
      const firstDataRowIdx = Math.max(headerRowIdx + 1, (Number(source.firstDataRow) || headerRowIdx + 2) - 1)
      const rows = parsedRecords.length > headerRowIdx
        ? recordsToObjects(parsedRecords[headerRowIdx], parsedRecords.slice(firstDataRowIdx))
        : []
      const mapping = source.mapping || {}
      return normalizeRows(rows, mapping).filter(row => Object.values(row).some(value => String(value ?? '').trim() !== ''))
    } catch (err) {
      lastError = err
    }
  }
  throw lastError || new Error(`Could not load ${id}`)
}

const jioControlStyle = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  color: 'var(--text-primary)',
  padding: '7px 10px',
  fontSize: 12,
}

function Metric({ label, value, detail }) {
  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 12, padding: 18, minWidth: 150, boxShadow: 'var(--shadow-sm)' }}>
      <div style={{ color: 'var(--text-secondary)', fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '.04em' }}>{label}</div>
      <div style={{ color: 'var(--text-primary)', fontSize: 25, fontWeight: 700, marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {detail && <div style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 7 }}>{detail}</div>}
    </div>
  )
}

export default function JioMartTab() {
  const [config, setConfig] = useState(loadJioMartConfig)
  const [data, setData] = useState({ orders: [], payments: [], costs: [] })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [lastUpdated, setLastUpdated] = useState(null)
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [dateMode, setDateMode] = useState('yesterday')
  const [statusFilter, setStatusFilter] = useState('All')

  useEffect(() => {
    if (dateMode !== 'yesterday' || !data.orders.length) return
    const maxIso = data.orders.reduce((mx, r) => {
      const d = parseSheetDate(r.orderDate, true)
      const iso = d ? d.toISOString().slice(0, 10) : ''
      return iso > mx ? iso : mx
    }, '')
    const yIso = resolveYesterdayIso(maxIso)
    setDateFrom(yIso)
    setDateTo(yIso)
  }, [data.orders, dateMode])

  const refresh = useCallback(async () => {
    const current = loadJioMartConfig()
    setConfig(current)
    const spreadsheetId = getSpreadsheetId(current.spreadsheetUrl)
    if (!spreadsheetId) {
      setError('Connect the spreadsheet and configure its three tabs in Settings > Data Sources.')
      setData({ orders: [], payments: [], costs: [] })
      return
    }
    setLoading(true)
    setError('')
    try {
      const loaded = await Promise.all(JIOMART_DATASETS.map(dataset => fetchDataset(dataset.id, current.datasets[dataset.id], spreadsheetId)))
      setData({ orders: loaded[0], payments: loaded[1], costs: loaded[2] })
      setLastUpdated(new Date())
    } catch (err) {
      setError(err?.message || 'Could not load the configured Google Sheets data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const filteredData = useMemo(() => {
    const q = search.trim().toLowerCase()
    const fromMs = dateFrom ? Date.parse(dateFrom) : null
    const toMs = dateTo ? Date.parse(dateTo) + 86399999 : null
    const isScoped = Boolean(q || statusFilter !== 'All' || fromMs != null || toMs != null)
    const orders = data.orders.filter(row => {
      if (statusFilter !== 'All' && String(row.status || '').trim().toLowerCase() !== statusFilter.toLowerCase()) return false
      if (q && !`${row.productName || ''} ${row.sku || ''} ${row.orderId || ''}`.toLowerCase().includes(q)) return false
      if (fromMs != null || toMs != null) {
        const d = parseSheetDate(row.orderDate, true)
        if (!d) return false
        const t = d.getTime()
        if (fromMs != null && t < fromMs) return false
        if (toMs != null && t > toMs) return false
      }
      return true
    })
    if (!isScoped) return { ...data, orders }
    const scopedIds = new Set()
    for (const row of orders) {
      const oid = String(row.orderId || '').trim()
      const iid = String(row.orderItemId || '').trim()
      if (oid) scopedIds.add(oid)
      if (iid) scopedIds.add(iid)
    }
    const payments = data.payments.filter(p => scopedIds.has(String(p.orderItemId || '').trim()))
    return { ...data, orders, payments }
  }, [data, search, dateFrom, dateTo, statusFilter])

  const availableStatuses = useMemo(() => {
    const s = new Set(data.orders.map(r => String(r.status || '').trim()).filter(Boolean))
    return ['All', ...[...s].sort()]
  }, [data.orders])

  const metrics = useMemo(() => calculateJioMartMetrics(filteredData), [filteredData])
  const configured = JIOMART_DATASETS.every(dataset => config.datasets?.[dataset.id]?.tab?.trim())

  return (
    <>
      <header>
        <div>
          <h1>JioMart Analytics</h1>
          <div className="date">Read-only marketplace overview from your configured raw data</div>
        </div>
        <ProfileSection />
      </header>

      <div style={{ padding: '0 0 20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{lastUpdated ? `Last synced ${lastUpdated.toLocaleString()}` : 'Data is read when this page opens.'}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search SKU, product, order…" style={jioControlStyle} />
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={jioControlStyle}>
              {availableStatuses.map(st => <option key={st} value={st}>{st === 'All' ? 'All Statuses' : st}</option>)}
            </select>
            <button
              type="button"
              onClick={() => {
                const maxIso = data.orders.reduce((mx, r) => {
                  const d = parseSheetDate(r.orderDate, true)
                  const iso = d ? d.toISOString().slice(0, 10) : ''
                  return iso > mx ? iso : mx
                }, '')
                const yIso = resolveYesterdayIso(maxIso)
                setDateMode('yesterday')
                setDateFrom(yIso)
                setDateTo(yIso)
              }}
              style={{
                ...jioControlStyle,
                background: dateMode === 'yesterday' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                borderColor: dateMode === 'yesterday' ? 'var(--accent)' : 'var(--border)',
                color: dateMode === 'yesterday' ? 'var(--accent)' : 'var(--text-primary)',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => { setDateMode('all'); setDateFrom(''); setDateTo('') }}
              style={{
                ...jioControlStyle,
                background: dateMode === 'all' ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                borderColor: dateMode === 'all' ? 'var(--accent)' : 'var(--border)',
                color: dateMode === 'all' ? 'var(--accent)' : 'var(--text-secondary)',
                fontWeight: dateMode === 'all' ? 700 : 600,
                cursor: 'pointer',
              }}
            >
              All Dates
            </button>
            <input type="date" aria-label="From date" value={dateFrom} onChange={e => { setDateMode('custom'); setDateFrom(e.target.value) }} style={jioControlStyle} />
            <input type="date" aria-label="To date" value={dateTo} onChange={e => { setDateMode('custom'); setDateTo(e.target.value) }} style={jioControlStyle} />
            <button type="button" onClick={refresh} disabled={loading} style={{ background: 'var(--accent)', border: 0, color: '#fff', padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 12 }}>{loading ? 'Syncing…' : 'Sync now'}</button>
          </div>
        </div>

        {error && (
          <div role="alert" style={{ background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.35)', color: 'var(--danger)', padding: 14, borderRadius: 10, marginBottom: 16 }}>
            <strong>JioMart data unavailable</strong>
            <div style={{ marginTop: 5 }}>{error}</div>
            <div style={{ marginTop: 6 }}>Configure the spreadsheet URL, tab names, header rows, and raw column mappings in Settings → Data Sources.</div>
          </div>
        )}
        {!error && !configured && <div style={{ color: 'var(--warning)', marginBottom: 14 }}>Finish the three tab assignments in Settings → Data Sources to load analytics.</div>}
        {loading && <div style={{ color: 'var(--text-muted)', padding: 18 }}>Loading configured sheet data…</div>}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <Metric label="Orders / Shipments" value={metrics.orderCount.toLocaleString('en-IN')} detail="Unique shipment / order IDs" />
          <Metric label="Gross merchandise value" value={formatINR(metrics.gmv)} detail="Final Amount across unique shipment/SKU lines" />
          <Metric label="Delivered" value={metrics.delivered.toLocaleString('en-IN')} detail={metrics.deliveryRate == null ? 'No mapped order rows' : `${(metrics.deliveryRate * 100).toFixed(1)}% of orders`} />
          <Metric label="Net payable" value={formatINR(metrics.netPayout)} detail="Net Amount counted once per unique shipment" />
          <Metric label="Estimated COGS" value={formatINR(metrics.cogs)} detail="Cost for unique lines with a Payment Data shipment" />
          <Metric label="Estimated profit" value={formatINR(metrics.estimatedProfit)} detail="Net payable − eligible COGS − packaging" />
        </div>

        {metrics.missingCostUnits > 0 && <div style={{ color: 'var(--warning)', fontSize: 13, margin: '14px 0' }}>Cost warning: {metrics.missingCostUnits.toLocaleString('en-IN')} units have no mapped cost price. Estimated profit excludes those costs.</div>}
        {!config.datasets?.costs?.mapping?.packagingCost && <div style={{ color: 'var(--warning)', fontSize: 13, margin: '8px 0' }}>Packaging cost is not present in the configured cost mapping; estimated profit is before packaging.</div>}
        {metrics.unmatchedPayments > 0 && <div style={{ color: 'var(--warning)', fontSize: 13, margin: '8px 0' }}>{metrics.unmatchedPayments.toLocaleString('en-IN')} payment records do not match a mapped order item ID.</div>}
        {metrics.netSalesConflicts > 0 && <div style={{ color: 'var(--warning)', fontSize: 13, margin: '8px 0' }}>{metrics.netSalesConflicts.toLocaleString('en-IN')} shipments have multiple distinct net amounts; each distinct amount is counted once.</div>}
        {metrics.missingNetSales > 0 && <div style={{ color: 'var(--warning)', fontSize: 13, margin: '8px 0' }}>{metrics.missingNetSales.toLocaleString('en-IN')} Payment Data shipments have no mapped net amount in Main Data.</div>}

        <section className="recent-orders" style={{ padding: 18, marginTop: 18 }}>
          <div className="orders-header">
            <div className="orders-title">Status breakdown</div>
            <div className="chart-period">Counts use unique shipment IDs</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            {Object.entries(metrics.statusCounts).map(([status, count]) => (
              <div key={status} style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px', color: 'var(--text-primary)' }}>
                {status}: <strong>{count.toLocaleString('en-IN')}</strong>
              </div>
            ))}
            {!Object.keys(metrics.statusCounts).length && <div style={{ color: 'var(--text-muted)' }}>Map the raw order status column in Settings to see status totals.</div>}
          </div>
        </section>

        <section className="recent-orders" style={{ padding: 18, marginTop: 18 }}>
          <div className="orders-header">
            <div className="orders-title">Shipment item performance</div>
            <div className="chart-period">Orders, delivered orders, GMV, net payable, COGS, profit, and suggested cost</div>
          </div>
          <div className="chart-period" style={{ marginTop: 6 }}>
            Suggested JioMart price/unit targets 5% profit after production and packaging, using delivered net-payable retention; shown price is capped at mapped MRP.
          </div>
          {metrics.products.some(row => row.priceCappedByMrp) && (
            <div style={{ color: '#fbbf24', fontSize: 12, marginTop: 6 }}>
              ⚠ Some items hit their MRP cap before reaching the 5% target. The displayed price is the highest mapped MRP; cost reduction or better net realization is needed for the full target.
            </div>
          )}
          <div style={{ marginTop: 14 }}>
            <DataTable
              columns={[
                { key: 'productName', label: 'Product / Item' },
                { key: 'orders', label: 'Orders', align: 'right' },
                { key: 'delivered', label: 'Delivered', align: 'right' },
                { key: 'gmv', label: 'GMV', align: 'right', render: row => formatINR(row.gmv) },
                { key: 'payout', label: 'Net payable', align: 'right', render: row => formatINR(row.payout) },
                { key: 'cost', label: 'COGS', align: 'right', render: row => formatINR(row.cost) },
                { key: 'estimatedProfit', label: 'Estimated profit', align: 'right', render: row => formatINR(row.estimatedProfit) },
                {
                  key: 'suggestedPrice',
                  label: 'Suggested JioMart price / unit',
                  align: 'right',
                  render: row => row.suggestedPrice == null
                    ? '—'
                    : <span style={{ color: row.priceCappedByMrp ? '#fbbf24' : undefined }}>{formatINR(row.suggestedPrice)}{row.priceCappedByMrp ? ' ⚠' : ''}</span>,
                },
              ]}
              rows={metrics.products}
              pageSize={15}
              filename="jiomart_sku_performance.csv"
              emptyMessage="Configure column mappings to calculate SKU performance."
            />
          </div>
        </section>
      </div>
    </>
  )
}
