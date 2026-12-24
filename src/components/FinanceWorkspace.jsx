import { useEffect, useMemo, useState } from 'react'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ReTooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts'
import {
  FINANCE_GID,
  computeFinanceAnalytics,
  loadFinance,
  workbook,
} from '../lib/finance'
import { DataTable } from './DataTable'
import './finance.css'

const currency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

const currencyPrecise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
})

const money = n => (Number.isFinite(n) ? currency.format(n / 100) : '—')
const moneyExact = n => (Number.isFinite(n) ? currencyPrecise.format(n / 100) : '—')
const fmtPct = n => (Number.isFinite(n) ? `${n.toFixed(1)}%` : '—')

const KRA_STATUS_LABELS = {
  on_track: 'On Track',
  watch: 'Watch',
  critical: 'Action Needed',
}

function useFinanceData(refreshKey) {
  const [state, setState] = useState({ loading: true, result: null })
  useEffect(() => {
    const controller = new AbortController()
    setState(prev => ({ ...prev, loading: true }))
    loadFinance(controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setState({ loading: false, result })
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setState({
            loading: false,
            result: { rows: [], analytics: null, checked: new Date(), error: err?.message || 'Failed to load Finance sheet' },
          })
        }
      })
    return () => controller.abort()
  }, [refreshKey])
  return state
}

export function FinancePreview({ platform = 'All', open, refreshKey = 0 }) {
  const { loading, result } = useFinanceData(refreshKey)
  const analytics = useMemo(() => {
    if (!result?.rows?.length) return null
    return computeFinanceAnalytics(result.rows, { globalPlatform: platform })
  }, [result, platform])

  return (
    <section className="fin-panel">
      <div className="fin-tools">
        <div>
          <b>Finance &amp; KRA · All dates · {platform}</b>
          {analytics && (
            <small style={{ marginLeft: 10 }}>
              {analytics.totals.invoiceCount.toLocaleString('en-IN')} invoices · Collection {fmtPct(analytics.totals.collectionPct)} · Deductions {fmtPct(analytics.totals.deductionPct)}
            </small>
          )}
        </div>
        <button type="button" onClick={open}>Open Finance →</button>
      </div>
      {loading && !analytics ? (
        <p>Loading Finance sheet summary…</p>
      ) : result?.error ? (
        <p role="alert">Finance summary unavailable · {result.error}</p>
      ) : analytics ? (
        <div className="fin-totals">
          <div>
            <small>Total Billed</small>
            <strong>{money(analytics.totals.billed)}</strong>
            <small>Net payable {money(analytics.totals.netPayable)}</small>
          </div>
          <div>
            <small>Cash Received</small>
            <strong>{money(analytics.totals.received)}</strong>
            <small>Collection {fmtPct(analytics.totals.collectionPct)}</small>
          </div>
          <div>
            <small>Total Deductions</small>
            <strong>{money(analytics.totals.totalDeductions)}</strong>
            <small>Leakage {fmtPct(analytics.totals.deductionPct)}</small>
          </div>
          <div>
            <small>Outstanding / Overdue</small>
            <strong>{money(analytics.totals.outstanding)}</strong>
            <small>Overdue {money(analytics.totals.overdue)} · Flagged {analytics.totals.flaggedCount}</small>
          </div>
        </div>
      ) : null}
    </section>
  )
}

const LEDGER_VIEWS = [
  { id: 'overview', label: 'AR & Cashflow' },
  { id: 'deductions', label: 'GRN & Deductions' },
  { id: 'audit', label: 'KRA & Action Audit' },
]

export function FinanceWorkspace({ globalPlatform = 'All', onOpenPO, refreshKey = 0 }) {
  const [revision, setRevision] = useState(0)
  const [company, setCompany] = useState('All')
  const [month, setMonth] = useState('All')
  const [paymentStatus, setPaymentStatus] = useState('All')
  const [reviewFlag, setReviewFlag] = useState('All')
  const [quickView, setQuickView] = useState('all')
  const [query, setQuery] = useState('')
  const [breakdownMode, setBreakdownMode] = useState('platform')
  const [ledgerView, setLedgerView] = useState('overview')

  const { loading, result } = useFinanceData(refreshKey + revision)

  const analytics = useMemo(() => {
    if (!result?.rows) return null
    return computeFinanceAnalytics(result.rows, {
      globalPlatform,
      company,
      month,
      paymentStatus,
      reviewFlag,
      quickView,
      query,
    })
  }, [result, globalPlatform, company, month, paymentStatus, reviewFlag, quickView, query])

  const resetFilters = () => {
    setCompany('All')
    setMonth('All')
    setPaymentStatus('All')
    setReviewFlag('All')
    setQuickView('all')
    setQuery('')
  }

  const hasLocalFilter = company !== 'All' || month !== 'All' || paymentStatus !== 'All' || reviewFlag !== 'All' || quickView !== 'all' || query.trim() !== ''

  const columns = useMemo(() => {
    const base = [
      { key: 'invoiceNo', label: 'Invoice No.', align: 'left' },
      { key: 'invoiceDate', label: 'Invoice Date', align: 'left', render: r => r.invoiceDate || 'Missing' },
      { key: 'company', label: 'Company', align: 'left' },
      { key: 'platform', label: 'Platform', align: 'left' },
      {
        key: 'poNumber',
        label: 'PO Number',
        align: 'left',
        render: r => (r.poNumber && onOpenPO
          ? <button type="button" onClick={() => onOpenPO({ 'PO Number': r.poNumber })}>{r.poNumber}</button>
          : (r.poNumber || '—')),
      },
      { key: 'customer', label: 'Customer', align: 'left' },
    ]

    if (ledgerView === 'deductions') {
      return [
        ...base,
        { key: 'invoiceAmount', label: 'Billed (₹)', align: 'right', render: r => moneyExact(r.invoiceAmount), exportAccessor: r => (r.invoiceAmount == null ? '' : r.invoiceAmount / 100) },
        { key: 'grnAmount', label: 'GRN (₹)', align: 'right', render: r => moneyExact(r.grnAmount), exportAccessor: r => (r.grnAmount == null ? '' : r.grnAmount / 100) },
        { key: 'grnVariance', label: 'GRN Var (₹)', align: 'right', render: r => moneyExact(r.grnVariance), exportAccessor: r => (r.grnVariance == null ? '' : r.grnVariance / 100) },
        { key: 'creditNoteValue', label: 'Credit Note (₹)', align: 'right', render: r => moneyExact(r.creditNoteValue), exportAccessor: r => (r.creditNoteValue == null ? '' : r.creditNoteValue / 100) },
        { key: 'debitNoteValue', label: 'Debit Note (₹)', align: 'right', render: r => moneyExact(r.debitNoteValue), exportAccessor: r => (r.debitNoteValue == null ? '' : r.debitNoteValue / 100) },
        { key: 'tds', label: 'TDS (₹)', align: 'right', render: r => moneyExact(r.tds), exportAccessor: r => (r.tds == null ? '' : r.tds / 100) },
        { key: 'totalDeductions', label: 'Deductions (₹)', align: 'right', render: r => moneyExact(r.totalDeductions), exportAccessor: r => (r.totalDeductions == null ? '' : r.totalDeductions / 100) },
        { key: 'finalPayment', label: 'Final Payable (₹)', align: 'right', render: r => moneyExact(r.finalPayment), exportAccessor: r => (r.finalPayment == null ? '' : r.finalPayment / 100) },
      ]
    }

    if (ledgerView === 'audit') {
      return [
        ...base,
        { key: 'paymentStatus', label: 'Status', align: 'left' },
        { key: 'dueBucket', label: 'Due Bucket', align: 'left' },
        { key: 'daysLate', label: 'Days Late', align: 'right', render: r => (Number.isFinite(r.daysLate) ? r.daysLate : '—') },
        {
          key: 'reviewFlag',
          label: 'Review Flag',
          align: 'left',
          render: r => (r.reviewFlag ? <span className="fin-flag">{r.reviewFlag}</span> : 'Clean'),
        },
        { key: 'overdue', label: 'Overdue (₹)', align: 'right', render: r => moneyExact(r.overdue), exportAccessor: r => (r.overdue == null ? '' : r.overdue / 100) },
        { key: 'owner', label: 'Owner', align: 'left', render: r => r.owner || 'Unassigned' },
        { key: 'nextAction', label: 'Next Action', align: 'left', render: r => r.nextAction || '—' },
        { key: 'followUp', label: 'Follow-up', align: 'left', render: r => r.followUp || '—' },
      ]
    }

    return [
      ...base,
      { key: 'invoiceAmount', label: 'Billed (₹)', align: 'right', render: r => moneyExact(r.invoiceAmount), exportAccessor: r => (r.invoiceAmount == null ? '' : r.invoiceAmount / 100) },
      { key: 'totalDeductions', label: 'Deductions (₹)', align: 'right', render: r => moneyExact(r.totalDeductions), exportAccessor: r => (r.totalDeductions == null ? '' : r.totalDeductions / 100) },
      { key: 'finalPayment', label: 'Net Payable (₹)', align: 'right', render: r => moneyExact(r.finalPayment), exportAccessor: r => (r.finalPayment == null ? '' : r.finalPayment / 100) },
      { key: 'paymentReceived', label: 'Received (₹)', align: 'right', render: r => moneyExact(r.paymentReceived), exportAccessor: r => (r.paymentReceived == null ? '' : r.paymentReceived / 100) },
      { key: 'outstanding', label: 'Outstanding (₹)', align: 'right', render: r => moneyExact(r.outstanding), exportAccessor: r => (r.outstanding == null ? '' : r.outstanding / 100) },
      { key: 'overdue', label: 'Overdue (₹)', align: 'right', render: r => moneyExact(r.overdue), exportAccessor: r => (r.overdue == null ? '' : r.overdue / 100) },
      { key: 'paymentStatus', label: 'Status', align: 'left' },
      { key: 'reviewFlag', label: 'Review Flag', align: 'left', render: r => (r.reviewFlag ? <span className="fin-flag">{r.reviewFlag}</span> : '—') },
    ]
  }, [ledgerView, onOpenPO])

  const totals = analytics?.totals
  const breakdownRows = breakdownMode === 'company' ? (analytics?.byCompany || []) : (analytics?.byPlatform || [])

  return (
    <div className="fin">
      <div className="fin-panel">
        <div className="fin-tools">
          <div>
            <h1>Finance &amp; KRA Control Tower</h1>
            <small>
              Source: AARA DASHBOARD · Finance (gid={FINANCE_GID}) · Scope: {globalPlatform}
              {result?.checked ? ` · Synced ${result.checked.toLocaleTimeString('en-IN')}` : ''}
            </small>
          </div>
          <a href={`${workbook}/edit#gid=${FINANCE_GID}`} target="_blank" rel="noreferrer">
            Open Finance Sheet ↗
          </a>
          <button type="button" disabled={loading} onClick={() => setRevision(v => v + 1)}>
            {loading ? 'Refreshing…' : 'Refresh Finance'}
          </button>
        </div>

        {result?.error && <p role="alert">Unable to load Finance sheet · {result.error}</p>}

        {analytics && (
          <>
            <div className="fin-filters">
              <select aria-label="Filter by Company" value={company} onChange={e => setCompany(e.target.value)}>
                <option value="All">All Companies</option>
                {analytics.filterOptions.companies.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <select aria-label="Filter by Invoice Month" value={month} onChange={e => setMonth(e.target.value)}>
                <option value="All">All Months</option>
                {analytics.filterOptions.months.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <select aria-label="Filter by Payment Status" value={paymentStatus} onChange={e => setPaymentStatus(e.target.value)}>
                <option value="All">All Statuses</option>
                {analytics.filterOptions.statuses.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <select aria-label="Filter by Review Flag" value={reviewFlag} onChange={e => setReviewFlag(e.target.value)}>
                <option value="All">All Flags</option>
                {analytics.filterOptions.reviewFlags.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
              <input
                type="search"
                aria-label="Search finance invoices"
                placeholder="Search Invoice, PO, Customer, UTR, Action…"
                value={query}
                onChange={e => setQuery(e.target.value)}
                style={{ minWidth: 240, flex: '1 1 240px' }}
              />
              {hasLocalFilter && (
                <button type="button" className="fin-chip" onClick={resetFilters}>Reset Filters</button>
              )}
            </div>

            <div className="fin-filters">
              {[
                { id: 'all', label: `All Invoices (${analytics.filtered.length})` },
                { id: 'overdue', label: `Overdue (${totals.overdueCount})` },
                { id: 'flagged', label: `Flagged (${totals.flaggedCount})` },
                { id: 'awaiting_grn', label: `Awaiting GRN (${totals.pendingGrnCount})` },
                { id: 'missing_date', label: `Check Invoice Date (${totals.missingDateCount})` },
                { id: 'unassigned', label: `Owner Unassigned (${totals.actionCount - totals.ownerAssignedCount})` },
              ].map(chip => (
                <button
                  key={chip.id}
                  type="button"
                  className="fin-chip"
                  aria-pressed={quickView === chip.id}
                  onClick={() => setQuickView(chip.id)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {totals && (
        <>
          <div className="fin-totals">
            <div>
              <small>Total Billed (Invoice Amount)</small>
              <strong>{money(totals.billed)}</strong>
              <small>{totals.invoiceCount.toLocaleString('en-IN')} invoices · {totals.settledCount} settled</small>
            </div>
            <div>
              <small>Net Payable (After Deductions)</small>
              <strong>{money(totals.netPayable)}</strong>
              <small>Billed less ₹{Math.round(totals.totalDeductions / 100).toLocaleString('en-IN')} deductions</small>
            </div>
            <div>
              <small>Cash Received</small>
              <strong>{money(totals.received)}</strong>
              <small>Collection {fmtPct(totals.collectionPct)} · Excess {money(totals.excessPayment)}</small>
            </div>
            <div>
              <small>Total Deductions &amp; TDS</small>
              <strong>{money(totals.totalDeductions)}</strong>
              <small>CN {money(totals.creditNoteValue)} · DN {money(totals.debitNoteValue)} · TDS {money(totals.tds)}</small>
            </div>
            <div>
              <small>Outstanding Receivables</small>
              <strong>{money(totals.outstanding)}</strong>
              <small>Not Due {money(totals.notDue)} · Overdue {money(totals.overdue)}</small>
            </div>
            <div>
              <small>GRN Match &amp; Variance</small>
              <strong>{money(totals.grnAmount)}</strong>
              <small>Variance {money(totals.grnVariance)} ({fmtPct(totals.grnVariancePct)} of billed)</small>
            </div>
          </div>

          <section className="fin-panel">
            <div className="fin-tools">
              <div>
                <h2>Finance &amp; Collections KRA Scorecard</h2>
                <small>Live SLA metrics computed from Finance rows for the active scope.</small>
              </div>
              <small>Target thresholds shown per KRA</small>
            </div>
            <div className="fin-kras">
              {analytics.kras.map(kra => (
                <div className="fin-kra-card" key={kra.id}>
                  <div className="fin-kra-head">
                    <small>{kra.label}</small>
                    <span className={`fin-badge fin-badge-${kra.status}`}>{KRA_STATUS_LABELS[kra.status]}</span>
                  </div>
                  <div className="fin-kra-val">{fmtPct(kra.value)}</div>
                  <small>Target {kra.target} · {kra.summary}</small>
                </div>
              ))}
            </div>
          </section>

          <div className="fin-split">
            <section className="fin-panel">
              <div className="fin-tools">
                <h2>{breakdownMode === 'company' ? 'Company Ledger Split' : 'Platform Reconciliation'}</h2>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    aria-pressed={breakdownMode === 'platform'}
                    onClick={() => setBreakdownMode('platform')}
                  >
                    By Platform
                  </button>
                  <button
                    type="button"
                    aria-pressed={breakdownMode === 'company'}
                    onClick={() => setBreakdownMode('company')}
                  >
                    By Company
                  </button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>{breakdownMode === 'company' ? 'Company' : 'Platform'}</th>
                      <th>Inv</th>
                      <th>Billed</th>
                      <th>Deductions</th>
                      <th>Received</th>
                      <th>Outstanding</th>
                      <th>Overdue</th>
                      <th>Flagged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {breakdownRows.map(row => (
                      <tr key={row.key}>
                        <td>
                          {breakdownMode === 'company' ? (
                            <button
                              type="button"
                              aria-pressed={company === row.key}
                              onClick={() => setCompany(prev => (prev === row.key ? 'All' : row.key))}
                            >
                              {row.key}
                            </button>
                          ) : (
                            row.key
                          )}
                        </td>
                        <td>{row.invoices}</td>
                        <td>{money(row.billed)}</td>
                        <td>{money(row.totalDeductions)}</td>
                        <td>{money(row.received)}</td>
                        <td>{money(row.outstanding)}</td>
                        <td className={row.overdue > 0 ? 'fin-flag' : ''}>{money(row.overdue)}</td>
                        <td>{row.flaggedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="fin-panel">
              <div className="fin-tools">
                <h2>Due Bucket &amp; Exception Summary</h2>
                <small>{analytics.byReviewFlag.length} review categories</small>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Due Bucket</th>
                      <th>Inv</th>
                      <th>Billed</th>
                      <th>Outstanding</th>
                      <th>Overdue</th>
                      <th>Not Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.byDueBucket.map(b => (
                      <tr key={b.key}>
                        <td>{b.key}</td>
                        <td>{b.invoices}</td>
                        <td>{money(b.billed)}</td>
                        <td>{money(b.outstanding)}</td>
                        <td className={b.overdue > 0 ? 'fin-flag' : ''}>{money(b.overdue)}</td>
                        <td>{money(b.notDue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {analytics.byMonth.length > 0 && (
            <section className="fin-panel">
              <div className="fin-tools">
                <h2>Monthly Billing vs Cash Collections &amp; Deductions (₹)</h2>
                <small>{analytics.byMonth.length} invoice months</small>
              </div>
              <div style={{ width: '100%', height: 280 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.byMonth}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" />
                    <XAxis dataKey="month" stroke="var(--text-secondary)" fontSize={12} />
                    <YAxis stroke="var(--text-secondary)" fontSize={12} tickFormatter={v => `₹${Math.round(v / 100000)}L`} />
                    <ReTooltip
                      formatter={(val, name) => [`₹${Number(val || 0).toLocaleString('en-IN')}`, name]}
                      contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8 }}
                    />
                    <Legend />
                    <Bar dataKey="billedInr" name="Billed (₹)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="receivedInr" name="Received (₹)" fill="#22c55e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="deductionsInr" name="Deductions (₹)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="overdueInr" name="Overdue (₹)" fill="#ef4444" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <section className="fin-panel">
            <div className="fin-tools">
              <div>
                <h2>Invoice Ledger &amp; KRA Follow-up Register</h2>
                <small>{analytics.filtered.length.toLocaleString('en-IN')} rows matching active filters</small>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {LEDGER_VIEWS.map(v => (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={ledgerView === v.id}
                    onClick={() => setLedgerView(v.id)}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
            <DataTable
              rows={analytics.filtered}
              columns={columns}
              pageSize={15}
              filename={`finance_kra_${globalPlatform}_${company}_${month}.csv`.toLowerCase().replace(/\s+/g, '_')}
              emptyMessage="No Finance rows match the selected filters."
            />
          </section>
        </>
      )}
    </div>
  )
}
