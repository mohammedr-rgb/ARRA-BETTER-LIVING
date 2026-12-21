import { useState, useEffect, useMemo, useCallback } from 'react'
import { num, parseCSV, parseCSVRaw, recordsToObjects, csvEscape, MONTH_NAMES } from '../lib/utils'
import { ProfileSection, CSVButton } from '../components/ui'
import { DataTable } from '../components/DataTable'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer, Legend
} from 'recharts'

import { FinanceWorkspace } from '../components/FinanceWorkspace'
import { workbook } from '../lib/finance'

const statementColumns = [
  'Total Invoice Value', 'Total Credit Note', 'Total Debit Note', 'Total GRN Value',
  'Total Over Due', 'Total Not Due', 'GRN Not Received', 'Total Payment Received', 'Outstanding',
]
const FINANCE_SUBTABS = [
  { id: 'summary', label: 'Finance overview' },
  { id: 'cumulative', label: 'Cumulative statement' },
  { id: 'instamart', label: 'Instamart ageing extracts' },
  { id: 'seller', label: 'Amazon Seller' },
  { id: 'channels', label: 'Shopify' },
]

// Robust multi-format date parser
function parseAnyDate(val) {
  if (!val) return null
  const s = String(val).trim().replace(/##/g, ' ').split(' ')[0]
  if (!s || s === '—' || s === '-') return null

  // Try YYYY-MM-DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3])

  // Try DD-MM-YYYY or DD/MM/YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/)
  if (m) return new Date(+m[3], +m[2] - 1, +m[1])

  // Try DD-MM-YY or DD/MM/YY (e.g. 02/08/26 -> 2026)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2})$/)
  if (m) {
    const yr = +m[3] < 50 ? 2000 + +m[3] : 1900 + +m[3]
    return new Date(yr, +m[2] - 1, +m[1])
  }

  // Fallback
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d
}

export default function FinanceTab({ onOpenPO, globalPlatform, refreshKey }) {
  const [activeSubTab, setActiveSubTab] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    const sub = params.get('subtab')
    return FINANCE_SUBTABS.some(t => t.id === sub) ? sub : 'summary'
  })

  // Cache fetched data by subtab id
  const [cache, setCache] = useState({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  // Month-wise filter state
  const [selectedMonths, setSelectedMonths] = useState(new Set())

  // Sub-filters inside tabs
  const [instaFilter, setInstaFilter] = useState('All') // 'All' | 'Overdue' | 'Not Due' | 'grn_pending'

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 200)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Sync subtab to URL
  const switchSubTab = useCallback((subtabId) => {
    setActiveSubTab(subtabId)
    setSearchQuery('')
    setDebouncedSearch('')
    const params = new URLSearchParams(window.location.search)
    params.set('tab', 'finance')
    params.set('subtab', subtabId)
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`)
  }, [])

  // Month toggle helpers
  const toggleMonth = (mk) => {
    setSelectedMonths(prev => {
      const next = new Set(prev)
      if (next.has(mk)) next.delete(mk)
      else next.add(mk)
      return next
    })
  }
  const resetMonths = () => setSelectedMonths(new Set())

  const fetchSheetCsv = async (gid) => {
    const res = await fetch(workbook + '/export?format=csv&gid=' + gid, {cache: 'no-store'})
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
    const text = await res.text()
    if (/^\s*<!doctype html/i.test(text) || /Sign in to continue/i.test(text)) {
      throw new Error('Google Sheets returned a sign-in page. Verify sharing permissions.')
    }
    return text
  }

  // Fetch subtab data
  const fetchDataForTab = useCallback(async (tabId, force = false) => {
    if (!force && cache[tabId]) return

    setLoading(true)
    setError(null)

    try {
      if (tabId === 'cumulative') {
        const text = await fetchSheetCsv('1768955723')
        const rawRecords = parseCSVRaw(text)

        const summaryRecs = []
        const monthlyRecs = []
        let monthlyTitle = 'Monthly Accounts Statement'
        let inMonthly = false

        for (const rec of rawRecords) {
          const joined = rec.join(' ').trim()
          if (!joined) continue
          if (/ACCOUNTS STATEMENT/i.test(joined)) {
            inMonthly = true
            monthlyTitle = joined.replace(/\s+/g, ' ').trim()
            continue
          }
          if (/PURCHASE VALUE/i.test(joined)) {
            inMonthly = false
            continue
          }
          if (inMonthly) monthlyRecs.push(rec)
          else summaryRecs.push(rec)
        }

        const summaryHeaderIdx = summaryRecs.findIndex(r => r.some(c => /^Source Sheet$/i.test(c)))
        const monthlyHeaderIdx = monthlyRecs.findIndex(r => r.some(c => /^(Platform \/ Source|Platform)$/i.test(c)))
        const summaryRows = (summaryHeaderIdx >= 0
          ? recordsToObjects(summaryRecs[summaryHeaderIdx], summaryRecs.slice(summaryHeaderIdx + 1))
          : parseCSV(text)
        ).filter(r => r['Source Sheet'] && r['Source Sheet'].trim() !== '')
        const monthlyRows = (monthlyHeaderIdx >= 0
          ? recordsToObjects(monthlyRecs[monthlyHeaderIdx], monthlyRecs.slice(monthlyHeaderIdx + 1))
          : []
        ).filter(r => (r['Platform / Source'] || r['Platform']) && (r['Platform / Source'] || r['Platform']).trim() !== '')

        setCache(prev => ({ ...prev, cumulative: { summaryRows, monthlyRows, monthlyTitle } }))
      } else if (tabId === 'instamart') {
        const [overdueCsv, notDueCsv] = await Promise.all([
          fetchSheetCsv('242778963'),
          fetchSheetCsv('81638289')
        ])
        const overdueRows = parseCSV(overdueCsv)
          .filter(r => r['INVOICE NO'] && r['INVOICE NO'].trim() !== '')
          .map(r => ({ ...r, type: 'Overdue' }))

        const notDueRows = parseCSV(notDueCsv)
          .filter(r => r['INVOICE NO'] && r['INVOICE NO'].trim() !== '')
          .map(r => ({ ...r, type: 'Not Due' }))

        setCache(prev => ({
          ...prev,
          instamart: {
            overdueRows,
            notDueRows,
            allRows: [...overdueRows, ...notDueRows]
          }
        }))
      } else if (tabId === 'seller') {
        const sellerCsv = await fetchSheetCsv('632311773')
        const sellerRows = parseCSV(sellerCsv)
          .filter(r => (r['PURCHASE INV NO'] || r['DESCRIPTION']) && (r['PURCHASE INV NO'] || r['DESCRIPTION']).trim() !== '')

        setCache(prev => ({
          ...prev,
          seller: {
            sellerRows
          }
        }))
      } else if (tabId === 'channels') {
        const shopifyCsv = await fetchSheetCsv('835341930')
        const shopifyRows = parseCSV(shopifyCsv).filter(r => r['Invoice No'] && r['Invoice No'].trim() !== '')

        setCache(prev => ({
          ...prev,
          channels: {
            shopifyRows,
          }
        }))
      }
    } catch (err) {
      console.error(`Error loading finance ${tabId}:`, err)
      setError(err.message || 'Failed to fetch financial data from Google Sheet')
    } finally {
      setLoading(false)
    }
  }, [cache])

  // Load active subtab data
  useEffect(() => {
    if (activeSubTab !== 'summary') fetchDataForTab(activeSubTab)
  }, [activeSubTab, fetchDataForTab])

  // Compute available Month options from all active sheets
  const monthOptions = useMemo(() => {
    const map = {}
    const scanRows = (rows, dateKeys) => {
      (rows || []).forEach(r => {
        for (const k of dateKeys) {
          const d = parseAnyDate(r[k])
          if (d) {
            const mk = d.getFullYear() * 12 + d.getMonth()
            if (!map[mk]) map[mk] = `${MONTH_NAMES[mk % 12]} ${String(Math.floor(mk / 12)).slice(2)}`
            break
          }
        }
      })
    }

    if (cache.instamart) scanRows(cache.instamart.allRows, ['DATE', 'GRN Date', 'DUE DATE', 'PAYMENT DATE'])
    if (cache.seller) scanRows(cache.seller.sellerRows, ['DATE'])
    if (cache.channels) {
      scanRows(cache.channels.shopifyRows, ['Invoice Date', 'Order Date', 'Date of Supply'])
    }

    return Object.entries(map).sort((a, b) => Number(b[0]) - Number(a[0])).map(([mk, label]) => ({ mk: Number(mk), label }))
  }, [cache])

  const scopeLabel = useMemo(() => {
    if (!selectedMonths.size) return 'All Months'
    return [...selectedMonths]
      .sort((a, b) => a - b)
      .map(mk => MONTH_NAMES[mk % 12] + ' ' + String(Math.floor(mk / 12)).slice(2))
      .join(', ')
  }, [selectedMonths])

  // Row month filter checker
  const rowMatchesMonth = useCallback((row, dateKeys) => {
    if (!selectedMonths.size) return true
    for (const k of dateKeys) {
      const d = parseAnyDate(row[k])
      if (d) {
        const mk = d.getFullYear() * 12 + d.getMonth()
        if (selectedMonths.has(mk)) return true
      }
    }
    return false
  }, [selectedMonths])

  // ==========================================
  // 1. CUMULATIVE TAB DATA & METRICS
  // ==========================================
  const cumulativeData = useMemo(() => {
    if (activeSubTab !== 'cumulative' || !cache.cumulative) return null
    const { summaryRows, monthlyRows, monthlyTitle } = cache.cumulative

    // Grand total row or compute
    const grandRow = summaryRows.find(r => r['Source Sheet'].toLowerCase().includes('grand total') || r['Source Sheet'].toLowerCase().includes('total'))
    const dataRows = summaryRows.filter(r => !r['Source Sheet'].toLowerCase().includes('grand total') && !r['Source Sheet'].toLowerCase().includes('total'))


    // Chart Data comparing Invoiced vs Received vs Outstanding vs GRN Not Received
    const chartData = dataRows.map(r => ({
      name: r['Source Sheet'],
      Invoiced: Math.round(num(r['Total Invoice Value'])),
      Received: Math.round(num(r['Total Payment Received'])),
      Outstanding: Math.round(num(r['Outstanding'])),
      'GRN Not Received': Math.round(num(r['GRN Not Received'])),
    }))

    return { summaryRows: dataRows, grandRow, monthlyRows, monthlyTitle, chartData }
  }, [activeSubTab, cache.cumulative])

  // ==========================================
  // 2. INSTAMART TAB DATA & METRICS
  // ==========================================
  const instamartData = useMemo(() => {
    if (activeSubTab !== 'instamart' || !cache.instamart) return null
    const { overdueRows, notDueRows, allRows } = cache.instamart

    // Apply month filter
    const monthFilteredAll = allRows.filter(r => rowMatchesMonth(r, ['DATE', 'GRN Date', 'DUE DATE', 'PAYMENT DATE']))
    const monthFilteredOverdue = overdueRows.filter(r => rowMatchesMonth(r, ['DATE', 'GRN Date', 'DUE DATE', 'PAYMENT DATE']))
    const monthFilteredNotDue = notDueRows.filter(r => rowMatchesMonth(r, ['DATE', 'GRN Date', 'DUE DATE', 'PAYMENT DATE']))

    // Tag and compute GRN Not Received per row
    const enrichedRows = monthFilteredAll.map(r => {
      const hasGrn = Boolean(r['GRN No.'] && String(r['GRN No.']).trim() !== '' && String(r['GRN No.']).trim() !== '-' && num(r['Gross GRN Amount']) > 0)
      const outAmt = num(r['OUTSTANDING PAYMENT'])
      const grnNotReceivedAmt = !hasGrn ? (outAmt > 0 ? outAmt : num(r['Gross GRN Amount'])) : 0
      return {
        ...r,
        hasGrn,
        grnNotReceivedAmt,
      }
    })

    const totalOverdue = monthFilteredOverdue.reduce((s, r) => s + num(r['OUTSTANDING PAYMENT']), 0)
    const totalNotDue = monthFilteredNotDue.reduce((s, r) => s + num(r['OUTSTANDING PAYMENT']), 0)
    const totalGross = enrichedRows.reduce((s, r) => s + num(r['Gross GRN Amount']), 0)
    const totalInstaGrnNotReceived = enrichedRows.filter(r => !r.hasGrn).reduce((s, r) => s + r.grnNotReceivedAmt, 0)

    const stats = [
      { label: 'Total Overdue', icon: '🔴', color: '#ef4444', value: '₹' + Math.round(totalOverdue).toLocaleString() },
      { label: 'Total Not Due / Current', icon: '🟢', color: '#22c55e', value: '₹' + Math.round(totalNotDue).toLocaleString() },
      { label: 'Total Outstanding (Insta)', icon: '⏳', color: '#eab308', value: '₹' + Math.round(totalOverdue + totalNotDue).toLocaleString() },
      { label: 'GRN Not Received (Pending)', icon: '⚠️', color: '#f59e0b', value: '₹' + Math.round(totalInstaGrnNotReceived).toLocaleString() },
      { label: 'Total Verified GRN', icon: '📦', color: '#3b82f6', value: '₹' + Math.round(totalGross).toLocaleString() },
    ]

    let displayedRows = enrichedRows
    if (instaFilter === 'Overdue') displayedRows = enrichedRows.filter(r => r.type === 'Overdue')
    else if (instaFilter === 'Not Due') displayedRows = enrichedRows.filter(r => r.type === 'Not Due')
    else if (instaFilter === 'grn_pending') displayedRows = enrichedRows.filter(r => !r.hasGrn)

    const q = debouncedSearch.toLowerCase().trim()
    const filtered = q
      ? displayedRows.filter(r =>
          (r['INVOICE NO'] && r['INVOICE NO'].toLowerCase().includes(q)) ||
          (r['PO NO'] && r['PO NO'].toLowerCase().includes(q)) ||
          (r['CUSTOMER NAME'] && r['CUSTOMER NAME'].toLowerCase().includes(q)) ||
          (r['GRN No.'] && r['GRN No.'].toLowerCase().includes(q))
        )
      : displayedRows

    const columns = [
      {
        key: 'type',
        label: 'Type',
        align: 'left',
        render: r => (
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: '2px 8px',
            borderRadius: 12,
            fontSize: 11,
            fontWeight: 600,
            background: r.type === 'Overdue' ? 'rgba(239,68,68,0.15)' : 'rgba(34,197,94,0.15)',
            color: r.type === 'Overdue' ? '#f87171' : '#4ade80',
            border: `1px solid ${r.type === 'Overdue' ? 'rgba(239,68,68,0.3)' : 'rgba(34,197,94,0.3)'}`
          }}>
            <span>{r.type === 'Overdue' ? '🔴' : '🟢'}</span>
            <span>{r.type}</span>
          </span>
        )
      },
      { key: 'INVOICE NO', label: 'Invoice No', align: 'left', render: r => <span style={{ fontFamily: 'monospace', color: '#38bdf8' }}>{r['INVOICE NO']}</span> },
      { key: 'PO NO', label: 'PO No', align: 'left', render: r => r['PO NO'] && onOpenPO ? <button type="button" onClick={() => onOpenPO({ 'PO Number': r['PO NO'] })} style={{ background: 'none', border: 0, padding: 0, color: '#60a5fa', cursor: 'pointer', fontFamily: 'monospace' }}>{r['PO NO']}</button> : (r['PO NO'] || '—') },
      { key: 'DATE', label: 'Invoice Date', align: 'left', accessor: r => r['DATE'] || '—' },
      { key: 'CUSTOMER NAME', label: 'Customer / Entity', align: 'left', render: r => <span style={{ maxWidth: 200, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r['CUSTOMER NAME']}>{r['CUSTOMER NAME']}</span> },
      { key: 'GRN No.', label: 'GRN No', align: 'left', render: r => r['GRN No.'] ? <span style={{ fontFamily: 'monospace', color: '#cbd5e1' }}>{r['GRN No.']}</span> : <span style={{ color: '#f59e0b', fontWeight: 600 }}>Pending</span> },
      {
        key: 'grnStatus',
        label: 'GRN Status',
        align: 'center',
        render: r => r.hasGrn ? (
          <span style={{ padding: '2px 6px', borderRadius: 4, background: 'rgba(34,197,94,0.15)', color: '#4ade80', fontSize: 11, fontWeight: 600 }}>✓ Verified</span>
        ) : (
          <span style={{ padding: '2px 6px', borderRadius: 4, background: 'rgba(245,158,11,0.15)', color: '#f59e0b', fontSize: 11, fontWeight: 700 }}>⚠️ Not Received</span>
        )
      },
      { key: 'Gross GRN Amount', label: 'Gross GRN (₹)', align: 'right', accessor: r => num(r['Gross GRN Amount']), render: r => '₹' + num(r['Gross GRN Amount']).toLocaleString() },
      { key: 'dateKey', label: 'Due / Pay Date', align: 'left', accessor: r => r['DUE DATE'] || r['PAYMENT DATE'] || '—' },
      { key: 'status', label: 'Status', align: 'left', render: r => <span style={{ padding: '2px 6px', borderRadius: 4, background: '#334155', fontSize: 11 }}>{r['status'] || '—'}</span> },
      { key: 'OUTSTANDING PAYMENT', label: 'Outstanding (₹)', align: 'right', accessor: r => num(r['OUTSTANDING PAYMENT']), render: r => <span style={{ color: '#fbbf24', fontWeight: 700 }}>₹{num(r['OUTSTANDING PAYMENT']).toLocaleString()}</span> },
    ]

    return {
      stats,
      filtered,
      columns,
      totalOverdue,
      totalNotDue,
      overdueCount: monthFilteredOverdue.length,
      notDueCount: monthFilteredNotDue.length,
      grnPendingCount: enrichedRows.filter(r => !r.hasGrn).length
    }
  }, [activeSubTab, cache.instamart, instaFilter, debouncedSearch, rowMatchesMonth, onOpenPO])

  const amazonData = useMemo(() => {
    if (activeSubTab !== 'seller' || !cache.seller) return null
    const { sellerRows } = cache.seller
    const monthFilteredSeller = sellerRows.filter(r => rowMatchesMonth(r, ['DATE']))

    const totalSellerGross = monthFilteredSeller.reduce((s, r) => s + (num(r['G.TOTAL']) || (num(r['TOTAL']) + num(r['GST']))), 0)

    const stats = [
      { label: 'Amazon Seller Gross Value', icon: '📦', color: '#10b981', value: '₹' + Math.round(totalSellerGross).toLocaleString() },
    ]

    const q = debouncedSearch.toLowerCase().trim()

    const sellerFiltered = q
      ? monthFilteredSeller.filter(r =>
          (r['PURCHASE INV NO'] && r['PURCHASE INV NO'].toLowerCase().includes(q)) ||
          (r['DESCRIPTION'] && r['DESCRIPTION'].toLowerCase().includes(q))
        )
      : monthFilteredSeller

    const sellerColumns = [
      { key: 'DATE', label: 'Date', align: 'left' },
      { key: 'PURCHASE INV NO', label: 'Purchase Inv No', align: 'left' },
      { key: 'DESCRIPTION', label: 'Item Description', align: 'left', render: r => <span style={{ fontWeight: 600 }}>{r['DESCRIPTION']}</span> },
      { key: 'QTY', label: 'Qty', align: 'right', accessor: r => num(r['QTY']) },
      { key: 'BASIC RATE', label: 'Basic Rate', align: 'right', accessor: r => num(r['BASIC RATE']), render: r => '₹' + num(r['BASIC RATE']).toLocaleString() },
      { key: 'TOTAL', label: 'Base Total', align: 'right', accessor: r => num(r['TOTAL']), render: r => '₹' + num(r['TOTAL']).toLocaleString() },
      { key: 'GST', label: 'GST', align: 'right', accessor: r => num(r['GST']), render: r => num(r['GST']) ? '₹' + num(r['GST']).toLocaleString() : '—' },
      { key: 'G.TOTAL', label: 'Gross Total', align: 'right', accessor: r => num(r['G.TOTAL']), render: r => num(r['G.TOTAL']) ? <span style={{ color: '#22c55e', fontWeight: 700 }}>₹{num(r['G.TOTAL']).toLocaleString()}</span> : '—' },
    ]

    return { stats, sellerFiltered, sellerColumns }
  }, [activeSubTab, cache.seller, debouncedSearch, rowMatchesMonth])

  // ==========================================
  // 5. CHANNELS TAB DATA & METRICS
  // ==========================================
  const channelsData = useMemo(() => {
    if (activeSubTab !== 'channels' || !cache.channels) return null
    const { shopifyRows } = cache.channels
    const monthShopify = shopifyRows.filter(r => rowMatchesMonth(r, ['Invoice Date', 'Order Date', 'Date of Supply']))
    const totalShopify = monthShopify.reduce((sum, row) => sum + num(row['TOTAL']), 0)
    const stats = [
      { label: 'Shopify Direct Sales', icon: '🛍️', color: '#22c55e', value: '₹' + Math.round(totalShopify).toLocaleString('en-IN') },
    ]
    const q = debouncedSearch.toLowerCase().trim()
    const shopifyFiltered = q
      ? monthShopify.filter(row =>
          (row['Invoice No'] && row['Invoice No'].toLowerCase().includes(q)) ||
          (row['BILL TO PARTY'] && row['BILL TO PARTY'].toLowerCase().includes(q)) ||
          (row['Place of Supply'] && row['Place of Supply'].toLowerCase().includes(q))
        )
      : monthShopify

    const shopifyColumns = [
      { key: 'Invoice No', label: 'Invoice No', align: 'left', render: row => <span style={{ fontFamily: 'monospace', color: '#38bdf8' }}>{row['Invoice No']}</span> },
      { key: 'Order No', label: 'Order No', align: 'left' },
      { key: 'Invoice Date', label: 'Date', align: 'left' },
      { key: 'BILL TO PARTY', label: 'Customer Name', align: 'left' },
      { key: 'Place of Supply', label: 'City / Destination', align: 'left' },
      { key: 'ITEM - SKU', label: 'Product Item', align: 'left', render: row => <span style={{ maxWidth: 220, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row['ITEM - SKU']}>{row['ITEM - SKU']}</span> },
      { key: 'QTY', label: 'Qty', align: 'right', accessor: row => num(row['QTY']) },
      { key: 'RATE PER ITEM', label: 'Rate', align: 'right', accessor: row => num(row['RATE PER ITEM']), render: row => '₹' + num(row['RATE PER ITEM']).toLocaleString('en-IN') },
      { key: 'TOTAL', label: 'Total (₹)', align: 'right', accessor: row => num(row['TOTAL']), render: row => <span style={{ color: '#22c55e', fontWeight: 700 }}>₹{num(row['TOTAL']).toLocaleString('en-IN')}</span> },
    ]
    return { stats, shopifyFiltered, shopifyColumns }
  }, [activeSubTab, cache.channels, debouncedSearch, rowMatchesMonth])

  if (activeSubTab === 'summary') {
    return <FinanceWorkspace {...{ globalPlatform, onOpenPO, refreshKey }} extras={FINANCE_SUBTABS.slice(1)} navigate={switchSubTab} />
  }

  return (
    <>
      <header>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 24 }}>💰</span>
            <h1 style={{ margin: 0 }}>Finance &amp; Accounts Dashboard</h1>
          </div>
          <div className="date" style={{ marginTop: 4 }}>
            Supporting statement / Independent of platform filter / {activeSubTab === 'cumulative' ? 'All dates' : scopeLabel}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {/* Month-wise Period Filter Selector */}
          {activeSubTab !== 'cumulative' && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', background: '#0f172a', padding: '4px 8px', borderRadius: 8, border: '1px solid #334155' }}>
            <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, letterSpacing: 0.5 }}>PERIOD:</span>
            <button
              onClick={resetMonths}
              style={{
                padding: '3px 10px',
                borderRadius: 14,
                border: '1px solid ' + (selectedMonths.size === 0 ? '#3b82f6' : '#334155'),
                background: selectedMonths.size === 0 ? 'rgba(59,130,246,0.18)' : '#1e293b',
                color: selectedMonths.size === 0 ? '#38bdf8' : '#94a3b8',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              All
            </button>
            {monthOptions.map(m => {
              const on = selectedMonths.has(m.mk)
              return (
                <button
                  key={m.mk}
                  onClick={() => toggleMonth(m.mk)}
                  style={{
                    padding: '3px 10px',
                    borderRadius: 14,
                    border: '1px solid ' + (on ? '#22c55e' : '#334155'),
                    background: on ? 'rgba(34,197,94,0.18)' : '#1e293b',
                    color: on ? '#22c55e' : '#94a3b8',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {m.label}
                </button>
              )
            })}
          </div>}

          <button
            onClick={() => fetchDataForTab(activeSubTab, true)}
            disabled={loading}
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#38bdf8',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            ↻ {loading ? 'Fetching...' : 'Refresh Sheet'}
          </button>
          <ProfileSection />
        </div>
      </header>

      {/* Sub-tab Navigation */}
      <div style={{
        display: 'flex',
        gap: 8,
        flexWrap: 'wrap',
        marginBottom: 20,
        borderBottom: '1px solid #334155',
        paddingBottom: 12
      }}>
        {FINANCE_SUBTABS.map(tab => {
          const isActive = activeSubTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => switchSubTab(tab.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 16px',
                borderRadius: 8,
                border: '1px solid ' + (isActive ? '#3b82f6' : '#334155'),
                background: isActive ? 'rgba(59,130,246,0.18)' : '#1e293b',
                color: isActive ? '#38bdf8' : '#94a3b8',
                fontSize: 13,
                fontWeight: isActive ? 700 : 500,
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* Error state */}
      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.15)',
          border: '1px solid rgba(239,68,68,0.3)',
          color: '#f87171',
          padding: '12px 16px',
          borderRadius: 8,
          marginBottom: 16,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>⚠️ {error}</div>
          <button
            onClick={() => fetchDataForTab(activeSubTab, true)}
            style={{ background: '#ef4444', border: 'none', color: '#fff', borderRadius: 4, padding: '4px 10px', fontSize: 11, cursor: 'pointer' }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading indicator */}
      {loading && !cache[activeSubTab] && (
        <div style={{ padding: 48, textAlign: 'center', color: '#94a3b8' }}>
          <div style={{ fontSize: 24, marginBottom: 12 }}>⏳</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Loading financial data from Google Sheets...</div>
        </div>
      )}

      {/* ==========================================
          SUBTAB 1: CUMULATIVE OVERVIEW
          ========================================== */}
      {activeSubTab === 'cumulative' && cumulativeData && (
        <>

          {/* Accounts Comparison Bar Chart */}
          <div className="chart-card" style={{ marginTop: 20 }}>
            <div className="chart-title">Platform Accounts Overview: Invoiced vs Received vs Outstanding vs GRN Not Received</div>
            <div style={{ height: 320, marginTop: 16 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={cumulativeData.chartData} margin={{ top: 10, right: 30, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.6} />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} interval={0} angle={-15} textAnchor="end" height={60} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `₹${(v / 100000).toFixed(0)}L`} />
                  <ReTooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }}
                    formatter={(val, name) => ['₹' + Number(val).toLocaleString(), name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 12, paddingTop: 10 }} />
                  <Bar dataKey="Invoiced" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Received" fill="#22c55e" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Outstanding" fill="#eab308" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="GRN Not Received" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Master Summary Table */}
          <div className="recent-orders" style={{ marginTop: 20 }}>
            <div className="orders-header">
              <div className="orders-title">📊 Entity &amp; Platform Cumulative Accounts Statement</div>
              <CSVButton
                makeRows={() => {
                  const head = 'Platform / Entity,Purchase,Total Invoiced,Credit Notes,Debit Notes,GRN Value,Overdue,Not Due,GRN Not Received,Payment Received,Outstanding'
                  const rows = cumulativeData.summaryRows.map(r => [
                    csvEscape(r['Source Sheet']),
                    ...['Purchase', ...statementColumns].map(key => r[key] ? num(r[key]) : '')
                  ].join(','))
                  return [head, ...rows]
                }}
                filename="cumulative_accounts_summary.csv"
              />
            </div>
            <table>
              <thead>
                <tr>
                  <th>Platform / Entity</th>
                  <th style={{ textAlign: 'right' }}>Total Invoiced (₹)</th>
                  <th style={{ textAlign: 'right' }}>Credit Note (₹)</th>
                  <th style={{ textAlign: 'right' }}>Debit Note (₹)</th>
                  <th style={{ textAlign: 'right' }}>GRN Value (₹)</th>
                  <th style={{ textAlign: 'right' }}>Overdue (₹)</th>
                  <th style={{ textAlign: 'right' }}>Not Due (₹)</th>
                  <th style={{ textAlign: 'right' }}>GRN Not Received (₹)</th>
                  <th style={{ textAlign: 'right' }}>Received (₹)</th>
                  <th style={{ textAlign: 'right' }}>Outstanding (₹)</th>
                </tr>
              </thead>
              <tbody>
                {[...cumulativeData.summaryRows, cumulativeData.grandRow].filter(Boolean).map((row, i) => (
                  <tr key={i} style={{ fontWeight: row === cumulativeData.grandRow ? 700 : 400 }}>
                    <td>{row['Source Sheet']}</td>
                    {statementColumns.map(key => (
                      <td key={key} style={{ textAlign: 'right' }}>
                        {row[key] ? num(row[key]).toLocaleString('en-IN', { style:'currency', currency:'INR' }) : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Monthly Accounts Statement */}
          {cumulativeData.monthlyRows.length > 0 && (
            <div className="recent-orders" style={{ marginTop: 20 }}>
              <div className="orders-header">
                <div className="orders-title">📅 {cumulativeData.monthlyTitle}</div>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Platform / Source</th>
                    <th style={{ textAlign: 'right' }}>Total Purchase</th>
                    <th style={{ textAlign: 'right' }}>Total Invoice</th>
                    <th style={{ textAlign: 'right' }}>Total GRN</th>
                    <th style={{ textAlign: 'right' }}>Credit Note</th>
                    <th style={{ textAlign: 'right' }}>Debit Note</th>
                  </tr>
                </thead>
                <tbody>
                  {cumulativeData.monthlyRows.map((r, i) => {
                    const isTotal = (r['Platform / Source'] || r['Platform']).toLowerCase().includes('total')
                    return (
                      <tr key={i} style={isTotal ? { background: 'rgba(59,130,246,0.12)', fontWeight: 700 } : {}}>
                        <td style={isTotal ? { color: '#38bdf8', borderTop: '2px solid #334155' } : { fontWeight: 600 }}>{r['Platform / Source'] || r['Platform']}</td>
                        <td style={{ textAlign: 'right', borderTop: isTotal ? '2px solid #334155' : 'none' }}>{num(r['Total Purchase']) ? '₹' + num(r['Total Purchase']).toLocaleString() : '—'}</td>
                        <td style={{ textAlign: 'right', borderTop: isTotal ? '2px solid #334155' : 'none', color: '#38bdf8' }}>{num(r['Total Invoice']) ? '₹' + num(r['Total Invoice']).toLocaleString() : '—'}</td>
                        <td style={{ textAlign: 'right', borderTop: isTotal ? '2px solid #334155' : 'none', color: '#06b6d4' }}>{num(r['Total GRN']) ? '₹' + num(r['Total GRN']).toLocaleString() : '—'}</td>
                        <td style={{ textAlign: 'right', borderTop: isTotal ? '2px solid #334155' : 'none', color: '#f97316' }}>{num(r['Credit Note']) ? '₹' + num(r['Credit Note']).toLocaleString() : '—'}</td>
                        <td style={{ textAlign: 'right', borderTop: isTotal ? '2px solid #334155' : 'none', color: '#ef4444' }}>{num(r['Debit Note']) ? '₹' + num(r['Debit Note']).toLocaleString() : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ==========================================
          SUBTAB 2: INSTAMART INVOICES
          ========================================== */}
      {activeSubTab === 'instamart' && instamartData && (
        <>
          <div className="stats-grid" style={{ marginTop: 0 }}>
            {instamartData.stats.map(s => (
              <div className="stat-card" key={s.label}>
                <div className="stat-header">
                  <div className="stat-label">{s.label}</div>
                  <div className="stat-icon" style={{ background: `${s.color}26`, color: s.color }}>{s.icon}</div>
                </div>
                <div className="stat-value">{s.value}</div>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, letterSpacing: 0.6 }}>VIEW:</span>
                {[
                  { key: 'All', label: `All Invoices (${instamartData.overdueCount + instamartData.notDueCount})` },
                  { key: 'Overdue', label: `🔴 Overdue (${instamartData.overdueCount})` },
                  { key: 'Not Due', label: `🟢 Current / Not Due (${instamartData.notDueCount})` },
                  { key: 'grn_pending', label: `⚠️ GRN Not Received (${instamartData.grnPendingCount})` }
                ].map(opt => (
                  <button
                    key={opt.key}
                    onClick={() => setInstaFilter(opt.key)}
                    style={{
                      padding: '4px 12px',
                      borderRadius: 14,
                      border: '1px solid ' + (instaFilter === opt.key ? (opt.key === 'grn_pending' ? '#f59e0b' : '#3b82f6') : '#334155'),
                      background: instaFilter === opt.key ? (opt.key === 'grn_pending' ? 'rgba(245,158,11,0.18)' : 'rgba(59,130,246,0.18)') : '#1e293b',
                      color: instaFilter === opt.key ? (opt.key === 'grn_pending' ? '#f59e0b' : '#38bdf8') : '#94a3b8',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                placeholder="🔍 Search by Invoice, PO, Customer, GRN..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{
                  background: '#1e293b',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  color: '#f1f5f9',
                  padding: '7px 12px',
                  fontSize: 12,
                  minWidth: 280,
                  outline: 'none'
                }}
              />
            </div>

            <DataTable
              columns={instamartData.columns}
              rows={instamartData.filtered}
              pageSize={15}
              filename={`instamart_invoices_${instaFilter.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`}
              emptyMessage="No Instamart invoices found matching your filter"
            />
          </div>
        </>
      )}
      {activeSubTab === 'seller' && amazonData && (
        <>
          <div className="stats-grid" style={{ marginTop: 0 }}>
            {amazonData.stats.map(s => (
              <div className="stat-card" key={s.label}>
                <div className="stat-header">
                  <div className="stat-label">{s.label}</div>
                  <div className="stat-icon" style={{ background: `${s.color}26`, color: s.color }}>{s.icon}</div>
                </div>
                <div className="stat-value">{s.value}</div>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 12 }}>
              <input
                type="text"
                placeholder="🔍 Search Invoice or item..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{
                  background: '#1e293b',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  color: '#f1f5f9',
                  padding: '7px 12px',
                  fontSize: 12,
                  minWidth: 260,
                  outline: 'none'
                }}
              />
            </div>

              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#f1f5f9', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span>📦</span>
                  <span>Amazon Seller Dispatch &amp; Tax Billed ({amazonData.sellerFiltered.length})</span>
                </div>
                <DataTable
                  columns={amazonData.sellerColumns}
                  rows={amazonData.sellerFiltered}
                  pageSize={10}
                  filename="amazon_seller_invoices.csv"
                  emptyMessage="No Amazon seller records found"
                />
              </div>
          </div>
        </>
      )}

      {/* ==========================================
          SUBTAB 5: D2C & OTHER CHANNELS
          ========================================== */}
      {activeSubTab === 'channels' && channelsData && (
        <>
          <div className="stats-grid" style={{ marginTop: 0 }}>
            {channelsData.stats.map(s => (
              <div className="stat-card" key={s.label}>
                <div className="stat-header">
                  <div className="stat-label">{s.label}</div>
                  <div className="stat-icon" style={{ background: `${s.color}26`, color: s.color }}>{s.icon}</div>
                </div>
                <div className="stat-value">{s.value}</div>
              </div>
            ))}
          </div>

          <div style={{ marginTop: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 12 }}>
              <input
                type="text"
                placeholder="🔍 Search Invoice or customer..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{
                  background: '#1e293b',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  color: '#f1f5f9',
                  padding: '7px 12px',
                  fontSize: 12,
                  minWidth: 260,
                  outline: 'none'
                }}
              />
            </div>

              <DataTable
                columns={channelsData.shopifyColumns}
                rows={channelsData.shopifyFiltered}
                pageSize={10}
                filename="shopify_direct_orders.csv"
                emptyMessage="No Shopify direct orders found"
              />
          </div>
        </>
      )}
    </>
  )
}
