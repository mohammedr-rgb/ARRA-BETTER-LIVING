import { useCallback, useEffect, useMemo, useState } from 'react'
import { DataTable } from '../DataTable'
import defaultConfig from '../../../config/sources.json'
import { autoDetectMapping, calculateSalesAnalytics, normalizeInventorySource, normalizePoSource, normalizeSalesSource, normalizeSkuName } from '../../lib/v2/salesAnalytics'
import { loadSalesSources } from '../../lib/v2/salesDataService'

const SETTINGS_KEY = 'arra_sales_raw_settings_v1'

function readSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null')
    if (!saved) return structuredClone(defaultConfig)
    return {
      ...structuredClone(defaultConfig), ...saved,
      platformAliases: { ...defaultConfig.platformAliases, ...(saved.platformAliases || {}) },
      skuMaster: saved.skuMaster || {},
      unitWeightsKg: saved.unitWeightsKg || {},
      sources: defaultConfig.sources.map(source => ({ ...source, ...(saved.sources?.find(row => row.id === source.id) || {}), mapping: { ...source.mapping, ...(saved.sources?.find(row => row.id === source.id)?.mapping || {}) } })),
    }
  } catch { return structuredClone(defaultConfig) }
}

const currency = value => value == null ? 'n/a' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value)
const number = value => value == null ? 'n/a' : Number(value).toLocaleString('en-IN', { maximumFractionDigits: 1 })
const cardStyle = { background: '#1e293b', border: '1px solid #334155', borderRadius: 10, padding: '14px 16px' }
const labelStyle = { color: '#94a3b8', fontSize: 11, fontWeight: 700, textTransform: 'uppercase' }

function MetricCard({ label, value, detail }) {
  return <div style={cardStyle}><div style={labelStyle}>{label}</div><div style={{ color: '#f8fafc', fontSize: 22, fontWeight: 800, marginTop: 6 }}>{value}</div><div style={{ color: '#64748b', fontSize: 11, marginTop: 5 }}>{detail}</div></div>
}

export default function SalesRawAnalytics() {
  const [config, setConfig] = useState(readSettings)
  const [rawSources, setRawSources] = useState([])
  const [loading, setLoading] = useState(false)
  const [lastSynced, setLastSynced] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [platformFilter, setPlatformFilter] = useState('All')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [cityFilter, setCityFilter] = useState('')
  const [skuSearch, setSkuSearch] = useState('')
  const [selectedSource, setSelectedSource] = useState(defaultConfig.sources[0].id)
  const [mappingDrafts, setMappingDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, JSON.stringify(source.mapping, null, 2)])))
  const [tabsDrafts, setTabsDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, source.tab])))
  const [headerRowsDrafts, setHeaderRowsDrafts] = useState(() => Object.fromEntries(readSettings().sources.map(source => [source.id, source.headerRow || 1])))
  const [spreadsheetUrlDraft, setSpreadsheetUrlDraft] = useState(() => readSettings().spreadsheetUrl)
  const [aliasesDraft, setAliasesDraft] = useState(() => JSON.stringify(readSettings().platformAliases, null, 2))
  const [skuDraft, setSkuDraft] = useState(() => JSON.stringify(readSettings().skuMaster || {}, null, 2))
  const [weightDraft, setWeightDraft] = useState(() => JSON.stringify(readSettings().unitWeightsKg || {}, null, 2))
  const [configError, setConfigError] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true)
    const results = await loadSalesSources(config.sources, config.spreadsheetUrl)
    setRawSources(results)
    const newest = results.map(row => row.syncedAt).filter(Boolean).sort().at(-1)
    if (newest) setLastSynced(newest)
    setLoading(false)
  }, [config.sources, config.spreadsheetUrl])

  useEffect(() => { refresh() }, [refresh])

  const sourceData = useMemo(() => {
    const data = { sales: [], inventory: [], purchaseOrders: [], health: [] }
    for (const source of config.sources) {
      const result = rawSources.find(row => row.id === source.id)
      if (!result) continue
      const options = { aliases: config.platformAliases, skuMaster: config.skuMaster, unitWeightsKg: config.unitWeightsKg }
      const mapping = source.mapping || {}
      const normalized = source.kind === 'sales'
        ? normalizeSalesSource(source, result.rows, mapping, options)
        : source.kind === 'inventory'
          ? normalizeInventorySource(source, result.rows, mapping, options)
          : normalizePoSource(source, result.rows, mapping, options)
      if (source.kind === 'sales') data.sales.push(...normalized.rows)
      else if (source.kind === 'inventory') data.inventory.push(...normalized.rows)
      else data.purchaseOrders.push(...normalized.rows)
      data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.rows.length, rejected: normalized.rejected })
    }
    return data
  }, [config, rawSources])

  const dates = useMemo(() => sourceData.sales.map(row => row.date).sort(), [sourceData.sales])
  const platforms = useMemo(() => [...new Set(sourceData.sales.map(row => row.platform))].sort(), [sourceData.sales])
  const categories = useMemo(() => [...new Set(sourceData.sales.map(row => row.category).filter(Boolean))].sort(), [sourceData.sales])
  const filteredSourceData = useMemo(() => ({
    ...sourceData,
    sales: sourceData.sales.filter(row => (categoryFilter === 'All' || row.category === categoryFilter)
      && (!cityFilter || row.city.toLowerCase().includes(cityFilter.toLowerCase()))
      && (!skuSearch || `${row.productName} ${row.itemCode}`.toLowerCase().includes(skuSearch.toLowerCase()))),
  }), [sourceData, categoryFilter, cityFilter, skuSearch])
  const analytics = useMemo(() => calculateSalesAnalytics({ ...filteredSourceData, from, to, platform: platformFilter }), [filteredSourceData, from, to, platformFilter])
  const activeSource = config.sources.find(source => source.id === selectedSource)
  const activeSourceData = rawSources.find(source => source.id === selectedSource)
  const previewRows = activeSourceData?.rows?.slice(0, 5) || []
  const previewHeaders = previewRows.length ? Object.keys(previewRows[0]).slice(0, 10) : []
  const missingNet = analytics.filteredSales.filter(row => row.netSales == null).length
  const itemMappings = Object.keys(config.skuMaster || {}).length
  const unmappedItems = useMemo(() => {
    const unique = new Map()
    for (const row of sourceData.sales) {
      const fallback = row.itemCode ? `${row.platform}:${row.itemCode}` : `name:${normalizeSkuName(row.productName)}`
      if (row.sku === fallback) unique.set(`${row.platform}|${row.itemCode || row.productName}`, { platform: row.platform, itemCode: row.itemCode, productName: row.productName })
    }
    return [...unique.values()]
  }, [sourceData.sales])
  const applySettings = () => {
    try {
      const sources = config.sources.map(source => ({ ...source, tab: tabsDrafts[source.id] || source.tab, headerRow: Number(headerRowsDrafts[source.id]) || 1, mapping: JSON.parse(mappingDrafts[source.id] || '{}') }))
      const platformAliases = JSON.parse(aliasesDraft || '{}')
      const skuMaster = JSON.parse(skuDraft || '{}')
      const unitWeightsKg = JSON.parse(weightDraft || '{}')
      const next = { ...config, spreadsheetUrl: spreadsheetUrlDraft, sources, platformAliases, skuMaster, unitWeightsKg }
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      setConfig(next)
      setConfigError('')
    } catch (error) { setConfigError(`Settings JSON is invalid: ${error.message}`) }
  }

  const detectMapping = () => {
    const headers = Object.keys(activeSourceData?.rows?.[0] || {})
    const detected = { ...activeSource.mapping, ...autoDetectMapping(headers, activeSource.kind) }
    if (activeSource.id === 'amazon-sales') {
      const day = headers.find(header => /^orderday$/i.test(header))
      const month = headers.find(header => /^ordermonth$/i.test(header))
      const year = headers.find(header => /^orderyear$/i.test(header))
      if (day && month && year) Object.assign(detected, { dateDay: day, dateMonth: month, dateYear: year })
    }
    setMappingDrafts(current => ({ ...current, [activeSource.id]: JSON.stringify(detected, null, 2) }))
  }

  const salesColumns = [
    { key: 'platform', label: 'Platform' }, { key: 'netSales', label: 'Net sales', align: 'right', render: row => currency(row.netSales) },
    { key: 'units', label: 'Units', align: 'right', render: row => number(row.units) }, { key: 'asp', label: 'ASP', align: 'right', render: row => currency(row.asp) },
    { key: 'grossValue', label: 'Gross value', align: 'right', render: row => currency(row.grossValue) },
    { key: 'latestMonth', label: 'Latest month' }, { key: 'momGrowth', label: 'MoM net sales', align: 'right', render: row => row.momGrowth == null ? 'n/a' : `${(row.momGrowth * 100).toFixed(1)}%` },
  ]
  const inventoryMonthlyColumns = [
    { key: 'platform', label: 'Platform' }, { key: 'month', label: 'Month' }, { key: 'snapshotDate', label: 'Snapshot used' },
    { key: 'onHand', label: 'On hand units', align: 'right', render: row => number(row.onHand) },
    { key: 'tonnage', label: 'Tonnage (t)', align: 'right', render: row => row.tonnage == null ? 'n/a (add kg/unit)' : number(row.tonnage) },
    { key: 'inventoryValue', label: 'Inventory value (source)', align: 'right', render: row => currency(row.inventoryValue) },
    { key: 'gemCostValue', label: 'GEM cost value', align: 'right', render: row => row.gemCostValue == null ? 'n/a (cost incomplete)' : currency(row.gemCostValue) },
    { key: 'invoiceValue', label: 'Invoice / gross value', align: 'right', render: row => currency(row.invoiceValue) },
  ]
  const skuColumns = [
    { key: 'productName', label: 'Product' }, { key: 'platform', label: 'Platform' }, { key: 'itemCode', label: 'Platform item code' },
    { key: 'units', label: 'Units', align: 'right', render: row => number(row.units) },
    { key: 'netSales', label: 'Net sales', align: 'right', render: row => row.missingNetRows ? `${currency(row.netSales)}*` : currency(row.netSales) },
    { key: 'asp', label: 'ASP', align: 'right', render: row => currency(row.asp) },
    { key: 'inventory', label: 'On hand', align: 'right', render: row => row.inventory ? number(row.inventory.onHand) : 'n/a (no SKU match)' },
    { key: 'po', label: 'Open PO units', align: 'right', render: row => row.po ? number(row.po.openUnits) : 'n/a' },
  ]
  const unmappedColumns = [
    { key: 'platform', label: 'Platform' }, { key: 'itemCode', label: 'Unmapped item code' }, { key: 'productName', label: 'Product name' },
  ]

  return <div>
    <section style={{ ...cardStyle, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div><div style={{ color: '#f8fafc', fontWeight: 700 }}>Raw platform sales analytics</div><div style={{ color: '#94a3b8', fontSize: 12, marginTop: 4 }}>Swiggy Instamart, Amazon Vendor, and Blinkit with inventory and PO context. Google Sheets access is read-only.</div></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span style={{ color: '#64748b', fontSize: 11 }}>{lastSynced ? `Last synced ${new Date(lastSynced).toLocaleString()}` : 'Not synced yet'}</span><button onClick={refresh} disabled={loading} style={{ background: '#2563eb', border: 0, borderRadius: 7, padding: '8px 12px', color: 'white', fontWeight: 700, cursor: 'pointer' }}>{loading ? 'Syncing…' : 'Sync now'}</button></div>
      </div>
      {sourceData.health.filter(source => source.mode === 'cached').map(source => <div key={source.id} style={{ color: '#fbbf24', fontSize: 12, marginTop: 8 }}>Offline/cached data for {source.source.tab}: {source.error}</div>)}
      {sourceData.health.filter(source => source.mode === 'missing').map(source => <div key={source.id} style={{ color: '#fca5a5', fontSize: 12, marginTop: 8 }}>{source.source.tab} unavailable: {source.error}</div>)}
      {loading && <div style={{ color: '#93c5fd', fontSize: 12, marginTop: 8 }}>Loading the configured raw tabs…</div>}
      {missingNet > 0 && <div style={{ color: '#fbbf24', fontSize: 12, marginTop: 8 }}>{missingNet.toLocaleString('en-IN')} sales rows have no mapped net sales value; these rows are excluded from net-sales totals.</div>}
    </section>

    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBottom: 14 }}>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>From<input type="date" value={from} min={dates[0]} max={dates.at(-1)} onChange={event => setFrom(event.target.value)} style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 7 }} /></label>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>To<input type="date" value={to} min={dates[0]} max={dates.at(-1)} onChange={event => setTo(event.target.value)} style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 7 }} /></label>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>Platform<select value={platformFilter} onChange={event => setPlatformFilter(event.target.value)} style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 8 }}><option>All</option>{platforms.map(value => <option key={value}>{value}</option>)}</select></label>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>Category<select value={categoryFilter} onChange={event => setCategoryFilter(event.target.value)} style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 8 }}><option>All</option>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>City<input value={cityFilter} onChange={event => setCityFilter(event.target.value)} placeholder="All cities" style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 8 }} /></label>
      <label style={{ color: '#94a3b8', fontSize: 11 }}>SKU / product<input value={skuSearch} onChange={event => setSkuSearch(event.target.value)} placeholder="Search products" style={{ display: 'block', ...cardStyle, color: '#f8fafc', padding: 8 }} /></label>
      {(from || to || platformFilter !== 'All' || categoryFilter !== 'All' || cityFilter || skuSearch) && <button onClick={() => { setFrom(''); setTo(''); setPlatformFilter('All'); setCategoryFilter('All'); setCityFilter(''); setSkuSearch('') }} style={{ background: '#334155', border: 0, color: '#cbd5e1', padding: '8px 10px', borderRadius: 7, cursor: 'pointer' }}>Clear filters</button>}
    </div>

    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 16 }}>
      <MetricCard label="Net sales" value={currency(analytics.total.netSales)} detail="Sum of mapped raw net sales" />
      <MetricCard label="Units" value={number(analytics.total.units)} detail="Mapped sold units" />
      <MetricCard label="ASP" value={analytics.total.units ? currency(analytics.total.netSales / analytics.total.units) : 'n/a'} detail="Net sales ÷ units" />
      <MetricCard label="Mapped SKU rules" value={itemMappings.toLocaleString('en-IN')} detail="Cross-platform code/name overrides" />
    </div>

    <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">Platform-wise inventory by month</div><div className="chart-period">One latest stock snapshot per platform and month</div></div>
      <div style={{ color: '#94a3b8', fontSize: 11, lineHeight: 1.6, margin: '0 0 10px' }}>
        Tonnage = on-hand units × kg per unit ÷ 1,000. GEM cost value = on-hand units × latest mapped Unit Cost from Master PO_Data on or before the snapshot date. Invoice / gross value uses the mapped monthly raw sales field. Volume packs need a kg-per-unit mapping; no density assumption is applied.
      </div>
      <DataTable columns={inventoryMonthlyColumns} rows={analytics.monthlyInventory} pageSize={12} filename="platform_monthly_inventory.csv" emptyMessage="No monthly inventory snapshots are available." />
    </section>

    <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">Platform-wise sales</div><div className="chart-period">MoM compares the two latest months available in the selected date range</div></div>
      <DataTable columns={salesColumns} rows={analytics.platforms} pageSize={10} filename="raw_platform_sales.csv" emptyMessage="No sales rows match the selected filters." />
    </section>

    <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">Monthly sales trend</div><div className="chart-period">Net sales and units by month/platform</div></div>
      <DataTable columns={[
        { key: 'month', label: 'Month' }, { key: 'platform', label: 'Platform' }, { key: 'units', label: 'Units', align: 'right', render: row => number(row.units) },
        { key: 'grossValue', label: 'Gross value', align: 'right', render: row => currency(row.grossValue) }, { key: 'netSales', label: 'Net sales', align: 'right', render: row => currency(row.netSales) },
      ]} rows={analytics.byMonth} pageSize={12} filename="raw_monthly_sales.csv" emptyMessage="No monthly data is available." />
    </section>

    <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">SKU performance</div><div className="chart-period">Internal SKU match is required to join inventory and PO context</div></div>
      <DataTable columns={skuColumns} rows={analytics.skuPerformance} pageSize={15} filename="raw_sku_performance.csv" emptyMessage="No SKU performance rows are available." />
    </section>

    <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">Data health</div><div className="chart-period">Rows are filtered in memory; source sheets are never modified</div></div>
      <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}><thead><tr style={{ color: '#94a3b8', textAlign: 'left' }}>{['Sheet', 'Platform', 'Status', 'Rows read', 'Rows accepted', 'Rows rejected', 'Last sync'].map(label => <th key={label} style={{ padding: 8 }}>{label}</th>)}</tr></thead><tbody>{sourceData.health.map(row => <tr key={row.id} style={{ borderTop: '1px solid #334155', color: '#cbd5e1' }}><td style={{ padding: 8 }}>{row.source.tab}</td><td style={{ padding: 8 }}>{row.source.platform || 'Shared PO data'}</td><td style={{ padding: 8, color: row.mode === 'live' ? '#4ade80' : row.mode === 'cached' ? '#fbbf24' : '#f87171' }}>{row.mode}</td><td style={{ padding: 8 }}>{number(row.rawCount)}</td><td style={{ padding: 8 }}>{number(row.accepted)}</td><td style={{ padding: 8 }}>{number(typeof row.rejected === 'number' ? row.rejected : Object.values(row.rejected || {}).reduce((sum, count) => sum + count, 0))}</td><td style={{ padding: 8 }}>{row.syncedAt ? new Date(row.syncedAt).toLocaleString() : 'n/a'}</td></tr>)}</tbody></table></div>
    </section>

    {unmappedItems.length > 0 && <section className="recent-orders" style={{ padding: 16, marginBottom: 16 }}>
      <div className="orders-header"><div className="orders-title">Unmapped sales items</div><div className="chart-period">{unmappedItems.length.toLocaleString('en-IN')} item codes need an internal SKU crosswalk</div></div>
      <DataTable columns={unmappedColumns} rows={unmappedItems} pageSize={10} filename="unmapped_sales_items.csv" emptyMessage="All sales item codes are mapped." />
      <div style={{ color: '#94a3b8', fontSize: 11 }}>Add crosswalk entries in Data sources and mappings using keys like `Amazon Vendor:B0...` or a normalized product name, and map each to one internal SKU.</div>
    </section>}

    <details className="recent-orders" style={{ padding: 16 }}>
      <summary style={{ color: '#f8fafc', fontWeight: 700, cursor: 'pointer' }}>Data sources and mappings</summary>
      <div style={{ color: '#94a3b8', fontSize: 12, margin: '8px 0 12px' }}>Workbook URL, source tabs, per-sheet column mapping, platform aliases, and SKU crosswalk save in this browser only.</div>
      <label style={{ display: 'block', color: '#94a3b8', fontSize: 11 }}>Spreadsheet URL<input value={spreadsheetUrlDraft} onChange={event => setSpreadsheetUrlDraft(event.target.value)} style={{ display: 'block', width: '100%', background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: 8, marginTop: 4 }} /></label>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '12px 0' }}>{config.sources.map(source => <button key={source.id} onClick={() => setSelectedSource(source.id)} style={{ background: selectedSource === source.id ? '#2563eb' : '#334155', color: 'white', border: 0, borderRadius: 6, padding: '7px 9px', cursor: 'pointer' }}>{source.tab}</button>)}</div>
      <div style={{ color: '#cbd5e1', fontSize: 12, marginBottom: 6 }}>Preview: {activeSource?.tab} · first five rows (first ten columns)</div>
      <div style={{ overflowX: 'auto', marginBottom: 10 }}><table style={{ borderCollapse: 'collapse', fontSize: 10, whiteSpace: 'nowrap' }}><thead><tr>{previewHeaders.map(header => <th key={header} style={{ textAlign: 'left', padding: 5, color: '#94a3b8', borderBottom: '1px solid #334155' }}>{header}</th>)}</tr></thead><tbody>{previewRows.map((row, index) => <tr key={index}>{previewHeaders.map(header => <td key={header} style={{ padding: 5, color: '#cbd5e1', borderBottom: '1px solid #1e293b' }}>{String(row[header] ?? '').slice(0, 60)}</td>)}</tr>)}</tbody></table></div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}><span style={{ color: '#94a3b8', fontSize: 11 }}>Canonical field → sheet header JSON</span><button onClick={detectMapping} style={{ background: '#334155', color: '#f8fafc', border: 0, borderRadius: 5, padding: '5px 8px', cursor: 'pointer' }}>Auto-detect headers</button></div>
      <label style={{ color: '#94a3b8', fontSize: 11, display: 'inline-block', margin: '4px 0 8px' }}>Sheet tab<input value={tabsDrafts[selectedSource] || activeSource?.tab || ''} onChange={event => setTabsDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} style={{ display: 'block', background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 5, padding: 6, marginTop: 3 }} /></label>
      <label style={{ color: '#94a3b8', fontSize: 11, display: 'inline-block', margin: '4px 0 8px 8px' }}>Header row<input type="number" min="1" value={headerRowsDrafts[selectedSource] || activeSource?.headerRow || 1} onChange={event => setHeaderRowsDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} style={{ display: 'block', width: 90, background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 5, padding: 6, marginTop: 3 }} /></label>
      <textarea value={mappingDrafts[selectedSource] || '{}'} onChange={event => setMappingDrafts(current => ({ ...current, [selectedSource]: event.target.value }))} rows={8} style={{ width: '100%', boxSizing: 'border-box', background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px,1fr))', gap: 10, marginTop: 10 }}>
        <label style={{ color: '#94a3b8', fontSize: 11 }}>Platform aliases JSON<textarea value={aliasesDraft} onChange={event => setAliasesDraft(event.target.value)} rows={7} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} /></label>
        <label style={{ color: '#94a3b8', fontSize: 11 }}>SKU crosswalk JSON<textarea value={skuDraft} onChange={event => setSkuDraft(event.target.value)} rows={7} placeholder={'{ "Amazon Vendor:B0...": "INTERNAL-SKU", "748784": "INTERNAL-SKU" }'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} /></label>
        <label style={{ color: '#94a3b8', fontSize: 11 }}>Unit weight in kg per inventory unit<textarea value={weightDraft} onChange={event => setWeightDraft(event.target.value)} rows={7} placeholder={'{ "Amazon Vendor:B0...": 5, "normalized product name": 0.5 }'} style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 5, background: '#0f172a', color: '#cbd5e1', border: '1px solid #334155', borderRadius: 6, padding: 8, fontFamily: 'monospace', fontSize: 11 }} /></label>
      </div>
      {configError && <div style={{ color: '#f87171', fontSize: 12, marginTop: 8 }}>{configError}</div>}
      <button onClick={applySettings} style={{ background: '#059669', color: 'white', border: 0, borderRadius: 6, padding: '8px 12px', marginTop: 10, cursor: 'pointer', fontWeight: 700 }}>Save mappings</button>
    </details>
  </div>
}
