 import { useCallback, useEffect, useMemo, useState } from 'react'
import { num, parseCSV, MONTH_NAMES, downloadCSV, downloadXLSX, csvEscape } from '../lib/utils'
import { ProfileSection } from '../components/ui'
import { DataTable } from '../components/DataTable'
import { parseCSVRaw, recordsToObjects } from '../lib/utils'
import { JIOMART_DATASETS, getSpreadsheetId, loadJioMartConfig } from '../lib/jiomartConfig'
import { calculateJioMartMetrics, formatINR, normalizeRows, parseSheetDate } from '../lib/jiomartAnalytics'

function fetchDataset(id, source, spreadsheetId) {
  if (!source?.tab?.trim()) throw new Error(`Set the tab name for ${id} in Settings > Data Sources.`)
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(source.tab.trim())}&t=${Date.now()}`
  return fetch(url, { cache: 'no-store' }).then(async response => {
    if (!response.ok) throw new Error(`Could not read configured tab for ${id} (HTTP ${response.status}). Check sheet sharing and the saved tab name.`)
    const csv = await response.text()
    if (/^\s*<!doctype html/i.test(csv)) throw new Error('Google Sheets returned a sign-in page. Share the sheet as viewer or use a published CSV source.')
    const parsedRecords = parseCSVRaw(csv)
    const headerRowIdx = Math.max(0, (Number(source.headerRow) || 1) - 1)
    const firstDataRowIdx = Math.max(headerRowIdx + 1, (Number(source.firstDataRow) || headerRowIdx + 2) - 1)
    const rows = parsedRecords.length > headerRowIdx
      ? recordsToObjects(parsedRecords[headerRowIdx], parsedRecords.slice(firstDataRowIdx))
      : []
    const mapping = source.mapping || {}
    return normalizeRows(rows, mapping).filter(row => Object.values(row).some(value => String(value ?? '').trim() !== ''))
  })
}

function sheetCsvUrl(sheetName) {
  return 'https://docs.google.com/spreadsheets/d/' + SPREADSHEET_ID + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(sheetName)
}

function parseSheetDate(value) {
  const text = String(value || '').trim()
  if (!text) return null
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
  const dmy = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
  if (dmy) return new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function monthKey(value) {
  const date = parseSheetDate(value)
  return date ? date.getFullYear() * 12 + date.getMonth() : null
}

function formatCurrency(value) {
  const amount = Number(value || 0)
  const formatted = Math.abs(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  return amount < 0 ? '-₹' + formatted : '₹' + formatted
}

function getServiceInvoiceDate(row) {
  return row['Shipment Settled After'] || row['Invoice Created At']
}

const FEE_FIELDS = [
  { label: 'Seller commission', net: 'Net Seller commission', gst: 'Seller commission GST' },
  { label: 'Fixed fee', net: 'Net Fixed fee', gst: 'Fixed fee GST' },
  { label: 'Collection fee', net: 'Net Collection fee', gst: 'Collection fee GST' },
  { label: 'Shipping fee', net: 'Net Shipping fee', gst: 'Shipping fee GST' },
  { label: 'Reverse shipping fee', net: 'Net Reverse shipping fee', gst: 'Reverse shipping fee GST' },
  { label: 'Cancellation charges', net: 'Net Cancellation charges', gst: 'Cancellation charges GST' },
  { label: 'Shipping penalty', net: 'Net Shipping penalty', gst: 'Shipping penalty GST' },
  { label: 'Pick and pack fee', net: 'Net Pick And Pack Fee', gst: 'Pick And Pack Fee GST' },
]

export default function JioMartTab() {
  const [data, setData] = useState({ main: [], service: [], disbursement: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lastUpdated, setLastUpdated] = useState(null)
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [selectedMonths, setSelectedMonths] = useState(new Set())
  const [searchQuery, setSearchQuery] = useState('')

  const loadData = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const entries = await Promise.all(Object.entries(SHEETS).map(async ([key, name]) => {
        const response = await fetch(sheetCsvUrl(name))
        if (!response.ok) throw new Error('Could not load “' + name + '” (HTTP ' + response.status + ').')
        const parsed = parseCSV(await response.text())
        return [key, parsed]
      }))
      const loaded = Object.fromEntries(entries)
      if (!loaded.main.length || !loaded.main.some(row => row['Shipment Number'] && 'Final Amount' in row)) {
        throw new Error('“Main Data” is missing the expected order columns.')
      }
      if (!loaded.service.length || !loaded.service.some(row => 'Service Invoice Number' in row && 'Total with GST' in row)) {
        throw new Error('“Service Invoice Sheet” is missing service fee or settlement columns.')
      }
      if (!loaded.disbursement.length || !loaded.disbursement.some(row => 'Account_Book' in row && 'Amount' in row)) {
        throw new Error('“Disbursement” is missing seller-payable ledger columns.')
      }
      loaded.main = loaded.main.filter(row => String(row['Shipment Number'] || '').trim())
      setData(loaded)
      setLastUpdated(new Date())
    } catch (err) {
      setError(err?.message || 'Could not load JioMart payout data.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadData() }, [loadData])

  const filteredData = useMemo(() => {
    const q = search.trim().toLowerCase()
    const fromMs = dateFrom ? Date.parse(dateFrom) : null
    const toMs = dateTo ? Date.parse(dateTo) + 86399999 : null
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
    return { ...data, orders }
  }, [data, search, dateFrom, dateTo, statusFilter])

  const availableStatuses = useMemo(() => {
    const s = new Set(data.orders.map(r => String(r.status || '').trim()).filter(Boolean))
    return ['All', ...[...s].sort()]
  }, [data.orders])

  const metrics = useMemo(() => calculateJioMartMetrics(filteredData), [filteredData])
  const configured = JIOMART_DATASETS.every(dataset => config.datasets?.[dataset.id]?.tab?.trim())

  const toggleMonth = key => {
    setSelectedMonths(current => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

    <div style={{ padding: '0 0 20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
        <div style={{ color: '#64748b', fontSize: 12 }}>{lastUpdated ? `Last synced ${lastUpdated.toLocaleString()}` : 'Data is read when this page opens.'}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search SKU, product, order…" style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '7px 10px', fontSize: 12 }} />
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '7px 10px', fontSize: 12 }}>
            {availableStatuses.map(st => <option key={st} value={st}>{st === 'All' ? 'All Statuses' : st}</option>)}
          </select>
          <input type="date" aria-label="From date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '6px 10px', fontSize: 12 }} />
          <input type="date" aria-label="To date" value={dateTo} onChange={e => setDateTo(e.target.value)} style={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '6px 10px', fontSize: 12 }} />
          <button onClick={refresh} disabled={loading} style={{ background: '#2563eb', border: 0, color: '#fff', padding: '8px 14px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 12 }}>{loading ? 'Syncing…' : 'Sync now'}</button>
        </div>
      </div>
      {error && <div role="alert" style={{ background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.35)', color: '#fca5a5', padding: 14, borderRadius: 10, marginBottom: 16 }}><strong>JioMart data unavailable</strong><div style={{ marginTop: 5 }}>{error}</div><div style={{ marginTop: 6 }}>Configure the spreadsheet URL, tab names, header rows, and raw column mappings in Settings → Data Sources.</div></div>}
      {!error && !configured && <div style={{ color: '#fbbf24', marginBottom: 14 }}>Finish the three tab assignments in Settings → Data Sources to load analytics.</div>}
      {loading && <div style={{ color: '#94a3b8', padding: 18 }}>Loading configured sheet data…</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <Metric label="Orders / Shipments" value={metrics.orderCount.toLocaleString('en-IN')} detail="Unique shipment / order IDs" />
        <Metric label="Gross merchandise value" value={formatINR(metrics.gmv)} detail="Final Amount across unique shipment/SKU lines" />
        <Metric label="Delivered" value={metrics.delivered.toLocaleString('en-IN')} detail={metrics.deliveryRate == null ? 'No mapped order rows' : `${(metrics.deliveryRate * 100).toFixed(1)}% of orders`} />
        <Metric label="Net payable" value={formatINR(metrics.netPayout)} detail="Net Amount counted once per unique shipment" />
        <Metric label="Estimated COGS" value={formatINR(metrics.cogs)} detail="Cost for unique lines with a Payment Data shipment" />
        <Metric label="Estimated profit" value={formatINR(metrics.estimatedProfit)} detail="Net payable − eligible COGS − packaging" />
      </div>
      {metrics.missingCostUnits > 0 && <div style={{ color: '#fbbf24', fontSize: 13, margin: '14px 0' }}>Cost warning: {metrics.missingCostUnits.toLocaleString('en-IN')} units have no mapped cost price. Estimated profit excludes those costs.</div>}
      {!config.datasets?.costs?.mapping?.packagingCost && <div style={{ color: '#fbbf24', fontSize: 13, margin: '8px 0' }}>Packaging cost is not present in the configured cost mapping; estimated profit is before packaging.</div>}
      {metrics.unmatchedPayments > 0 && <div style={{ color: '#fbbf24', fontSize: 13, margin: '8px 0' }}>{metrics.unmatchedPayments.toLocaleString('en-IN')} payment records do not match a mapped order item ID.</div>}
      {metrics.netSalesConflicts > 0 && <div style={{ color: '#fbbf24', fontSize: 13, margin: '8px 0' }}>{metrics.netSalesConflicts.toLocaleString('en-IN')} shipments have multiple distinct net amounts; each distinct amount is counted once.</div>}
      {metrics.missingNetSales > 0 && <div style={{ color: '#fbbf24', fontSize: 13, margin: '8px 0' }}>{metrics.missingNetSales.toLocaleString('en-IN')} Payment Data shipments have no mapped net amount in Main Data.</div>}

    const ordersByShipment = new Map()
    const uniqueLines = new Map()
    for (const row of mainRows) {
      const shipment = String(row['Shipment Number'] || '').trim()
      if (!shipment) continue
      if (!ordersByShipment.has(shipment)) {
        ordersByShipment.set(shipment, { shipment, statuses: new Set(), paymentMethods: new Set(), amounts: new Set(), quantity: 0 })
      }
      const order = ordersByShipment.get(shipment)
      if (row.Status) order.statuses.add(String(row.Status).trim())
      if (row.Payment_method) order.paymentMethods.add(String(row.Payment_method).trim())
      if (String(row['Final Amount'] || '').trim() !== '') order.amounts.add(num(row['Final Amount']))
      const lineKey = [shipment, row.Sku, row.Shipment_item, row.Quantity, row.MRP]
        .map(value => String(value || '').trim()).join('|')
      if (!uniqueLines.has(lineKey)) {
        const line = {
          shipment,
          sku: String(row.Sku || '').trim(),
          product: String(row.Shipment_item || '').trim() || 'Unspecified product',
          quantity: num(row.Quantity),
        }
        uniqueLines.set(lineKey, line)
        order.quantity += line.quantity
      }
    }

    const orders = [...ordersByShipment.values()].map(order => ({
      ...order,
      status: order.statuses.size === 1 ? [...order.statuses][0] : (order.statuses.size ? 'status_conflict' : 'unknown'),
      paymentMethod: order.paymentMethods.size === 1 ? [...order.paymentMethods][0] : (order.paymentMethods.size ? 'mixed' : 'unknown'),
      orderValue: order.amounts.size === 1 ? [...order.amounts][0] : null,
      amountConflict: order.amounts.size > 1,
    }))
    const orderValue = orders.reduce((sum, order) => sum + (order.orderValue ?? 0), 0)
    const deliveredValue = orders.filter(order => order.status === 'delivered').reduce((sum, order) => sum + (order.orderValue ?? 0), 0)

    const statusMap = new Map()
    for (const order of orders) {
      if (!statusMap.has(order.status)) statusMap.set(order.status, { status: order.status, shipments: 0, units: 0, orderValue: 0 })
      const row = statusMap.get(order.status)
      row.shipments += 1
      row.units += order.quantity
      row.orderValue += order.orderValue ?? 0
    }
    const statusRows = [...statusMap.values()].sort((a, b) => b.shipments - a.shipments)

    const paymentMap = new Map()
    for (const order of orders) {
      if (!paymentMap.has(order.paymentMethod)) paymentMap.set(order.paymentMethod, { paymentMethod: order.paymentMethod, shipments: 0, orderValue: 0 })
      const row = paymentMap.get(order.paymentMethod)
      row.shipments += 1
      row.orderValue += order.orderValue ?? 0
    }
    const paymentRows = [...paymentMap.values()].sort((a, b) => b.shipments - a.shipments)

    const productMap = new Map()
    for (const line of uniqueLines.values()) {
      const key = line.sku + '|' + line.product
      if (!productMap.has(key)) productMap.set(key, { sku: line.sku || '—', product: line.product, units: 0, shipments: new Set() })
      const product = productMap.get(key)
      product.units += line.quantity
      product.shipments.add(line.shipment)
    }
    const query = searchQuery.trim().toLowerCase()
    const productRows = [...productMap.values()]
      .map(product => ({ sku: product.sku, product: product.product, units: product.units, shipments: product.shipments.size }))
      .filter(product => !query || product.sku.toLowerCase().includes(query) || product.product.toLowerCase().includes(query))
      .sort((a, b) => b.units - a.units)

    const recordTypeMap = new Map()
    for (const row of serviceRows) {
      const recordType = String(row['Record Type (Shipment/ Cancellation/ Return)'] || 'Unknown').trim()
      if (!recordTypeMap.has(recordType)) recordTypeMap.set(recordType, { recordType, records: 0, paymentTotal: 0, feesWithGst: 0 })
      const summary = recordTypeMap.get(recordType)
      summary.records += 1
      summary.paymentTotal += num(row['Payment Total'])
      summary.feesWithGst += num(row['Total with GST'])
    }
    const recordTypeRows = [...recordTypeMap.values()].sort((a, b) => a.recordType.localeCompare(b.recordType))

    const feeRows = FEE_FIELDS.map(fee => {
      const net = serviceRows.reduce((sum, row) => sum + num(row[fee.net]), 0)
      const gst = serviceRows.reduce((sum, row) => sum + num(row[fee.gst]), 0)
      return { fee: fee.label, netExGst: net, gst, totalWithGst: net + gst }
    }).filter(row => row.netExGst || row.gst || row.totalWithGst)
    const totalServiceFees = serviceRows.reduce((sum, row) => sum + num(row['Total with GST']), 0)
    const totalInvoicePayment = serviceRows.reduce((sum, row) => sum + num(row['Payment Total']), 0)
    const totalInvoiceDiscount = serviceRows.reduce((sum, row) => sum + num(row['Total Discount']), 0)
    const totalServiceGst = serviceRows.reduce((sum, row) => sum + num(row['GST Total']), 0)

    const serviceInvoiceByNumber = new Map()
    for (const row of serviceRows) {
      const invoice = String(row['Service Invoice Number'] || '').trim()
      if (!invoice) continue
      serviceInvoiceByNumber.set(invoice, (serviceInvoiceByNumber.get(invoice) || 0) + num(row['Total with GST']))
    }
    const postedInvoiceNumbers = new Set(
      data.disbursement
        .filter(row => String(row.Event || '').trim().toLowerCase() === 'service invoice')
        .map(row => String(row.Document_Number || '').trim())
        .filter(Boolean)
    )
    const invoiceNumbers = [...serviceInvoiceByNumber.keys()]
    const postedInvoiceCount = invoiceNumbers.filter(invoice => postedInvoiceNumbers.has(invoice)).length
    const unmatchedInvoiceCount = invoiceNumbers.length - postedInvoiceCount
    const matchedServiceFee = invoiceNumbers
      .filter(invoice => postedInvoiceNumbers.has(invoice))
      .reduce((sum, invoice) => sum + serviceInvoiceByNumber.get(invoice), 0)
    const unmatchedServiceFee = invoiceNumbers
      .filter(invoice => !postedInvoiceNumbers.has(invoice))
      .reduce((sum, invoice) => sum + serviceInvoiceByNumber.get(invoice), 0)

    const eventMap = new Map()
    for (const row of ledgerRows) {
      const event = String(row.Event || 'Unknown').trim()
      if (!eventMap.has(event)) eventMap.set(event, { event, entries: 0, amount: 0 })
      const summary = eventMap.get(event)
      summary.entries += 1
      summary.amount += num(row.Amount)
    }
    const eventRows = [...eventMap.values()].sort((a, b) => b.amount - a.amount)

    const accountableMap = new Map()
    for (const row of ledgerRows) {
      const accountableType = String(row.Accountable_Type || 'Unknown').trim()
      if (!accountableMap.has(accountableType)) accountableMap.set(accountableType, { accountableType, entries: 0, amount: 0 })
      const summary = accountableMap.get(accountableType)
      summary.entries += 1
      summary.amount += num(row.Amount)
    }
    const accountableRows = [...accountableMap.values()].sort((a, b) => b.amount - a.amount)
    const netSellerPayableMovement = ledgerRows.reduce((sum, row) => sum + num(row.Amount), 0)
    const bankPayoutRows = ledgerRows.filter(row => /payout|bank transfer|settlement transfer|withdrawal|disbursement|paid to bank/i.test(String(row.Event || '')))
    const bankPayoutAmount = bankPayoutRows.reduce((sum, row) => sum + num(row.Amount), 0)

    const invoiceByShipment = new Map()
    for (const row of serviceRows) {
      const shipment = String(row['Shipment Number'] || '').trim()
      if (!shipment) continue
      if (!invoiceByShipment.has(shipment)) invoiceByShipment.set(shipment, { paymentTotal: 0, serviceFees: 0 })
      const summary = invoiceByShipment.get(shipment)
      summary.paymentTotal += num(row['Payment Total'])
      summary.serviceFees += num(row['Total with GST'])
    }
    const ledgerByShipment = new Map()
    for (const row of ledgerRows) {
      const shipment = String(row.Shipment_Number || '').trim()
      if (!shipment) continue
      if (!ledgerByShipment.has(shipment)) ledgerByShipment.set(shipment, { amount: 0, entries: 0 })
      const summary = ledgerByShipment.get(shipment)
      summary.amount += num(row.Amount)
      summary.entries += 1
    }
    const payoutByStatus = new Map()
    for (const order of orders) {
      const status = order.status
      if (!payoutByStatus.has(status)) payoutByStatus.set(status, {
        status, shipments: 0, orderValue: 0, serviceInvoicePayment: 0, serviceFees: 0,
        ledgerMovement: 0, ledgerMatchedShipments: 0, noLedgerShipments: 0,
        orderValueWithoutLedger: 0, amountConflicts: 0,
      })
      const summary = payoutByStatus.get(status)
      summary.shipments += 1
      if (order.orderValue !== null) summary.orderValue += order.orderValue
      else if (order.amountConflict) summary.amountConflicts += 1
      const invoice = invoiceByShipment.get(order.shipment)
      if (invoice) {
        summary.serviceInvoicePayment += invoice.paymentTotal
        summary.serviceFees += invoice.serviceFees
      }
      const ledger = ledgerByShipment.get(order.shipment)
      if (ledger) {
        summary.ledgerMovement += ledger.amount
        summary.ledgerMatchedShipments += 1
      } else {
        summary.noLedgerShipments += 1
        if (order.orderValue !== null) summary.orderValueWithoutLedger += order.orderValue
      }
    }
    const payoutStatusRows = [...payoutByStatus.values()].sort((a, b) => b.shipments - a.shipments)

    return {
      orders,
      orderValue,
      deliveredValue,
      units: orders.reduce((sum, order) => sum + order.quantity, 0),
      returnedCount: orders.filter(order => order.status === 'shipment_returned').length,
      canceledCount: orders.filter(order => order.status === 'canceled').length,
      amountConflictCount: orders.filter(order => order.amountConflict).length,
      missingAmountCount: orders.filter(order => order.orderValue === null).length,
      statusConflictCount: orders.filter(order => order.status === 'status_conflict').length,
      statusRows,
      paymentRows,
      productRows,
      serviceRecordCount: serviceRows.length,
      recordTypeRows,
      feeRows,
      totalServiceFees,
      totalInvoicePayment,
      totalInvoiceDiscount,
      totalServiceGst,
      postedInvoiceCount,
      unmatchedInvoiceCount,
      matchedServiceFee,
      unmatchedServiceFee,
      eventRows,
      accountableRows,
      payoutStatusRows,
      netSellerPayableMovement,
      bankPayoutRows,
      bankPayoutAmount,
    }
  }, [data, selectedMonths, searchQuery])

  const orderStatusColumns = [
    { key: 'status', label: 'Order Status', align: 'left', render: row => row.status.replace(/_/g, ' ') },
    { key: 'shipments', label: 'Shipments', align: 'right', accessor: row => row.shipments },
    { key: 'units', label: 'Units', align: 'right', accessor: row => row.units },
    { key: 'orderValue', label: 'Final Order Amount (₹)', align: 'right', accessor: row => row.orderValue, render: row => formatCurrency(row.orderValue) },
  ]
  const paymentColumns = [
    { key: 'paymentMethod', label: 'Payment Method', align: 'left' },
    { key: 'shipments', label: 'Shipments', align: 'right', accessor: row => row.shipments },
    { key: 'orderValue', label: 'Final Order Amount (₹)', align: 'right', accessor: row => row.orderValue, render: row => formatCurrency(row.orderValue) },
  ]
  const productColumns = [
    { key: 'sku', label: 'SKU', align: 'left' },
    { key: 'product', label: 'Product', align: 'left' },
    { key: 'units', label: 'Units', align: 'right', accessor: row => row.units },
    { key: 'shipments', label: 'Shipments', align: 'right', accessor: row => row.shipments },
  ]
  const recordTypeColumns = [
    { key: 'recordType', label: 'Record Type', align: 'left' },
    { key: 'records', label: 'Records', align: 'right', accessor: row => row.records },
    { key: 'paymentTotal', label: 'Payment Total (₹)', align: 'right', accessor: row => row.paymentTotal, render: row => formatCurrency(row.paymentTotal) },
    { key: 'feesWithGst', label: 'Service Fees / Credits incl. GST (₹)', align: 'right', accessor: row => row.feesWithGst, render: row => formatCurrency(row.feesWithGst) },
  ]
  const feeColumns = [
    { key: 'fee', label: 'Fee Category', align: 'left' },
    { key: 'netExGst', label: 'Net ex. GST (₹)', align: 'right', accessor: row => row.netExGst, render: row => formatCurrency(row.netExGst) },
    { key: 'gst', label: 'GST (₹)', align: 'right', accessor: row => row.gst, render: row => formatCurrency(row.gst) },
    { key: 'totalWithGst', label: 'Net incl. GST (₹)', align: 'right', accessor: row => row.totalWithGst, render: row => formatCurrency(row.totalWithGst) },
  ]
  const eventColumns = [
    { key: 'event', label: 'Ledger Event', align: 'left' },
    { key: 'entries', label: 'Entries', align: 'right', accessor: row => row.entries },
    { key: 'amount', label: 'Signed Ledger Amount (₹)', align: 'right', accessor: row => row.amount, render: row => formatCurrency(row.amount) },
  ]
  const accountableColumns = [
    { key: 'accountableType', label: 'Ledger Type', align: 'left' },
    { key: 'entries', label: 'Entries', align: 'right', accessor: row => row.entries },
    { key: 'amount', label: 'Signed Ledger Amount (₹)', align: 'right', accessor: row => row.amount, render: row => formatCurrency(row.amount) },
  ]
  const payoutStatusColumns = [
    { key: 'status', label: 'Shipment Status', align: 'left', render: row => row.status.replace(/_/g, ' ') },
    { key: 'shipments', label: 'Shipments', align: 'right', accessor: row => row.shipments },
    { key: 'orderValue', label: 'Main Data Order Value (₹)', align: 'right', accessor: row => row.orderValue, render: row => formatCurrency(row.orderValue) },
    { key: 'serviceInvoicePayment', label: 'Service Invoice Payment Total (₹)', align: 'right', accessor: row => row.serviceInvoicePayment, render: row => formatCurrency(row.serviceInvoicePayment) },
    { key: 'serviceFees', label: 'Service Fees / Credits incl. GST (₹)', align: 'right', accessor: row => row.serviceFees, render: row => formatCurrency(row.serviceFees) },
    { key: 'ledgerMovement', label: 'Shipment-linked Ledger Movement (₹)', align: 'right', accessor: row => row.ledgerMovement, render: row => formatCurrency(row.ledgerMovement) },
    { key: 'ledgerMatchedShipments', label: 'Ledger-matched Shipments', align: 'right', accessor: row => row.ledgerMatchedShipments },
    { key: 'noLedgerShipments', label: 'No Ledger Match', align: 'right', accessor: row => row.noLedgerShipments },
    { key: 'orderValueWithoutLedger', label: 'Order Value Without Ledger Match (₹)', align: 'right', accessor: row => row.orderValueWithoutLedger, render: row => formatCurrency(row.orderValueWithoutLedger) },
    { key: 'amountConflicts', label: 'Amount Conflicts', align: 'right', accessor: row => row.amountConflicts },
  ]

  const stats = [
    { label: 'Unique Shipments', icon: '📦', color: '#38bdf8', value: metrics.orders.length.toLocaleString('en-IN') },
    { label: 'Final Order Amount', icon: '🛒', color: '#22c55e', value: formatCurrency(metrics.orderValue) },
    { label: 'Settled Invoice Payment Total', icon: '🧾', color: '#a855f7', value: formatCurrency(metrics.totalInvoicePayment) },
    { label: 'Service Fees / Credits incl. GST', icon: '↕️', color: '#f59e0b', value: formatCurrency(metrics.totalServiceFees) },
    { label: 'Seller Payable Ledger Movement', icon: '💸', color: '#14b8a6', value: formatCurrency(metrics.netSellerPayableMovement) },
  ]

  const downloadDetailedOrdersCSV = useCallback((format = 'csv') => {
    const inPeriod = value => !selectedMonths.size || selectedMonths.has(monthKey(value))
    const mainRows = data.main.filter(row => inPeriod(row.Date || row['Main Data']))

    const serviceByShipment = new Map()
    for (const row of data.service) {
      const s = String(row['Shipment Number'] || '').trim()
      if (!s) continue
      if (!serviceByShipment.has(s)) {
        serviceByShipment.set(s, {
          invoiceNumber: row['Service Invoice Number'] || '',
          invoiceDate: row['Invoice Created At'] || '',
          paymentTotal: 0,
          totalWithGst: 0,
          sellerCommissionWithGst: 0,
          shippingFeeWithGst: 0,
          reverseShippingFeeWithGst: 0,
          fixedFeeWithGst: 0,
          collectionFeeWithGst: 0,
          cancellationFeeWithGst: 0,
        })
      }
      const inv = serviceByShipment.get(s)
      inv.paymentTotal += num(row['Payment Total'])
      inv.totalWithGst += num(row['Total with GST'])
      inv.sellerCommissionWithGst += num(row['Net Seller commission']) + num(row['Seller commission GST'])
      inv.shippingFeeWithGst += num(row['Net Shipping fee']) + num(row['Shipping fee GST'])
      inv.reverseShippingFeeWithGst += num(row['Net Reverse shipping fee']) + num(row['Reverse shipping fee GST'])
      inv.fixedFeeWithGst += num(row['Net Fixed fee']) + num(row['Fixed fee GST'])
      inv.collectionFeeWithGst += num(row['Net Collection fee']) + num(row['Collection fee GST'])
      inv.cancellationFeeWithGst += num(row['Net Cancellation charges']) + num(row['Cancellation charges GST'])
    }

    const ledgerByShipment = new Map()
    for (const row of data.disbursement) {
      const s = String(row.Shipment_Number || '').trim()
      if (!s) continue
      if (!ledgerByShipment.has(s)) {
        ledgerByShipment.set(s, {
          totalAmount: 0,
          events: [],
        })
      }
      const d = ledgerByShipment.get(s)
      d.totalAmount += num(row.Amount)
      if (row.Event) d.events.push(`${row.Event}: ${row.Amount}`)
    }

    const headers = [
      'Order Date',
      'Shipment Number',
      'Status',
      'Recipient',
      'SKU',
      'Shipment Item',
      'Quantity',
      'MRP',
      'Final Amount (₹)',
      'Payment Method',
      'Shipping Agent',
      'Tracking Details',
      'Service Invoice Number',
      'Service Payment Total (₹)',
      'Service Fees incl GST (₹)',
      'Commission incl GST (₹)',
      'Shipping Fee incl GST (₹)',
      'Reverse Shipping Fee incl GST (₹)',
      'Disbursement Amount (₹)',
      'Disbursement Events',
    ]

    const rawRows = mainRows.map(row => {
      const shipmentNum = String(row['Shipment Number'] || '').trim()
      const inv = serviceByShipment.get(shipmentNum) || {}
      const d = ledgerByShipment.get(shipmentNum) || {}

      return [
        row.Date || row['Main Data'] || '',
        shipmentNum,
        row.Status || '',
        row.Recipient || '',
        row.Sku || '',
        row.Shipment_item || '',
        row.Quantity || '',
        row.MRP || '',
        row['Final Amount'] || '',
        row.Payment_method || '',
        row.Shipping_Agent || '',
        row['TRACKING DETAILS'] || '',
        inv.invoiceNumber || '',
        inv.paymentTotal !== undefined ? inv.paymentTotal.toFixed(2) : '',
        inv.totalWithGst !== undefined ? inv.totalWithGst.toFixed(2) : '',
        inv.sellerCommissionWithGst !== undefined ? inv.sellerCommissionWithGst.toFixed(2) : '',
        inv.shippingFeeWithGst !== undefined ? inv.shippingFeeWithGst.toFixed(2) : '',
        inv.reverseShippingFeeWithGst !== undefined ? inv.reverseShippingFeeWithGst.toFixed(2) : '',
        d.totalAmount !== undefined ? d.totalAmount.toFixed(2) : '',
        d.events ? d.events.join('; ') : '',
      ]
    })

    if (format === 'xlsx') {
      const aoa = [headers, ...rawRows]
      downloadXLSX(aoa, 'jiomart_orders_detailed_view.xlsx', 'Detailed Orders')
    } else {
      const lines = [headers.map(csvEscape).join(','), ...rawRows.map(r => r.map(csvEscape).join(','))]
      downloadCSV(lines, 'jiomart_orders_detailed_view.csv')
    }
  }, [data, selectedMonths])

  return (
    <>
      <header>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 24 }}>📱</span>
            <h1 style={{ margin: 0 }}>Jio Mart Orders &amp; Payout Analysis</h1>
          </div>
          <div className="date" style={{ marginTop: 4 }}>
            Main Data • Service Invoice Sheet • Disbursement • {selectedMonths.size ? 'Selected periods' : 'All periods'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <button onClick={loadData} disabled={loading} style={{ background: '#1e293b', color: '#38bdf8', border: '1px solid #334155', borderRadius: 8, padding: '8px 12px', cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1 }}>
            ↻ {loading ? 'Loading…' : 'Refresh JioMart Data'}
          </button>
          <ProfileSection />
        </div>
      </header>

      <section className="recent-orders" style={{ padding: 18, marginTop: 18 }}>
        <div className="orders-header"><div className="orders-title">Shipment item performance</div><div className="chart-period">Orders, delivered orders, GMV, net payable, COGS, profit, and suggested cost</div></div>
        <div className="chart-period" style={{ marginTop: 6 }}>Suggested JioMart price/unit targets 5% profit after production and packaging, using delivered net-payable retention; shown price is capped at mapped MRP.</div>
        {metrics.products.some(row => row.priceCappedByMrp) && <div style={{ color: '#fbbf24', fontSize: 12, marginTop: 6 }}>⚠ Some items hit their MRP cap before reaching the 5% target. The displayed price is the highest mapped MRP; cost reduction or better net realization is needed for the full target.</div>}
        <div style={{ marginTop: 14 }}><DataTable columns={[
          { key: 'productName', label: 'Product / Item' }, { key: 'orders', label: 'Orders', align: 'right' }, { key: 'delivered', label: 'Delivered', align: 'right' },
          { key: 'gmv', label: 'GMV', align: 'right', render: row => formatINR(row.gmv) }, { key: 'payout', label: 'Net payable', align: 'right', render: row => formatINR(row.payout) },
          { key: 'cost', label: 'COGS', align: 'right', render: row => formatINR(row.cost) }, { key: 'estimatedProfit', label: 'Estimated profit', align: 'right', render: row => formatINR(row.estimatedProfit) },
          { key: 'suggestedPrice', label: 'Suggested JioMart price / unit', align: 'right', render: row => row.suggestedPrice == null ? '\u2014' : <span style={{ color: row.priceCappedByMrp ? '#fbbf24' : undefined }}>{formatINR(row.suggestedPrice)}{row.priceCappedByMrp ? ' ⚠' : ''}</span> },
        ]} rows={metrics.products} pageSize={15} filename="jiomart_sku_performance.csv" emptyMessage="Configure column mappings to calculate SKU performance." /></div>
      </section>
    </div>
  </>
}
