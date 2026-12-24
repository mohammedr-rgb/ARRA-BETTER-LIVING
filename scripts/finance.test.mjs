import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_GID,
  FINANCE_SPREADSHEET_ID,
  computeFinanceAnalytics,
  ledgerMonth,
  loadFinance,
  matchesFinancePlatform,
  paise,
  parseFinanceDate,
  parseFinanceSheet,
  sumField,
} from '../src/lib/finance.js'

const HEADER = [
  'Company', 'Platform', 'Customer Name', 'Invoice No.', 'Invoice Date', 'PO Number',
  'Invoice Amount', 'GRN Number', 'GRN Amount', 'GRN Variance', 'Debit Note Number',
  'Debit Note Date', 'Debit Note Value', 'Credit Note Number', 'Credit Note Date',
  'Credit Note Value', 'Other Debit', 'Approved Extra Debit', 'Adjustment', 'TDS',
  'TDS Date', 'TDS Reference', 'TDS Payment Number', 'Total Deductions', 'Final Payment',
  'Payment Number', 'Payment Date', 'Payment Received', 'UTR Details', 'Reference Details',
  'Excess Payment', 'GRN Date', 'Due Date', 'Outstanding', 'Overdue', 'Not Due',
  'Days Late', 'Due Bucket', 'Ageing', 'Payment Status', 'Review Flag', 'Next Action',
  'Owner', 'Follow-up',
]

function makeRow(overrides = {}) {
  const row = Object.fromEntries(HEADER.map(h => [h, '']))
  Object.assign(row, overrides)
  return HEADER.map(h => row[h])
}

function toCsv(rows) {
  return [HEADER, ...rows]
    .map(cols => cols.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n')
}

test('paise parses INR strings, parentheses negatives, blanks/dashes and rejects sheet errors', () => {
  assert.equal(paise('₹1,23,456.78'), 12345678)
  assert.equal(paise('(₹100.05)'), -10005)
  assert.equal(paise('-'), null)
  assert.equal(paise('N/A'), null)
  assert.equal(paise(''), null)
  assert.equal(paise('0'), 0)
  assert.throws(() => paise('#REF!'))
})

test('parseFinanceDate and ledgerMonth validate YYYY-MM-DD and DD/MM/YYYY dates safely', () => {
  assert.equal(parseFinanceDate('2026-05-23'), '2026-05-23')
  assert.equal(parseFinanceDate('03/04/2026'), '2026-04-03')
  assert.equal(parseFinanceDate('29-02-2025'), null)
  assert.equal(ledgerMonth('2026-05-23'), '2026-05')
  assert.equal(ledgerMonth(''), 'Undated')
})

test('matchesFinancePlatform aligns global platform selector with Finance sheet labels', () => {
  assert.equal(matchesFinancePlatform('Instamart', 'Swiggy'), true)
  assert.equal(matchesFinancePlatform('Amazon Vendor', 'Amazon'), true)
  assert.equal(matchesFinancePlatform('Amazon Vendor', 'Amazon Seller'), false)
  assert.equal(matchesFinancePlatform('Blink Vendor', 'Blinkit'), true)
  assert.equal(matchesFinancePlatform('Blink Seller', 'Blinkit'), true)
  assert.equal(matchesFinancePlatform('Blink Seller', 'Blinkit Vendor'), false)
  assert.equal(matchesFinancePlatform('Unmapped', 'All'), true)
})

test('parseFinanceSheet & computeFinanceAnalytics calculate exact totals, KRAs, and breakdowns', () => {
  assert.equal(FINANCE_SPREADSHEET_ID, '14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI')
  assert.equal(FINANCE_GID, '1151685841')

  const csv = toCsv([
    makeRow({
      Company: 'AARA PVT',
      Platform: 'Instamart',
      'Customer Name': 'CLOUDKART',
      'Invoice No.': 'Inv0001',
      'Invoice Date': '2026-10-01',
      'PO Number': 'PO-1',
      'Invoice Amount': '₹1,000.00',
      'GRN Number': 'GRN1',
      'GRN Amount': '₹950.00',
      'GRN Variance': '₹50.00',
      'Credit Note Value': '₹50.00',
      'Total Deductions': '₹50.00',
      'Final Payment': '₹950.00',
      'Payment Received': '₹950.00',
      Outstanding: '₹0.00',
      Overdue: '₹0.00',
      'Not Due': '₹0.00',
      'Due Bucket': 'Closed',
      'Payment Status': 'Fully settled',
    }),
    makeRow({
      Company: 'AARA Better Living',
      Platform: 'Amazon Vendor',
      'Customer Name': 'RK World',
      'Invoice No.': 'Inv0002',
      'Invoice Date': '2026-11-15',
      'PO Number': 'PO-2',
      'Invoice Amount': '₹2,000.00',
      'GRN Amount': '₹1,800.00',
      'GRN Variance': '₹200.00',
      'Debit Note Value': '₹100.00',
      TDS: '₹20.00',
      'Total Deductions': '₹120.00',
      'Final Payment': '₹1,880.00',
      'Payment Received': '₹500.00',
      Outstanding: '₹1,380.00',
      Overdue: '₹1,000.00',
      'Not Due': '₹380.00',
      'Days Late': '24',
      'Due Bucket': 'Overdue by 15–30 days',
      'Payment Status': 'Overdue',
      'Review Flag': 'Check balance',
      Owner: 'Riya',
    }),
    // Total summary row must be ignored cleanly
    makeRow({
      Company: 'Total',
      'Invoice Amount': '₹9,99,999.00',
    }),
  ])

  const rows = parseFinanceSheet(csv)
  assert.equal(rows.length, 2)
  assert.equal(sumField(rows, 'invoiceAmount'), 300000)

  const analytics = computeFinanceAnalytics(rows)
  assert.equal(analytics.totals.invoiceCount, 2)
  assert.equal(analytics.totals.billed, 300000)
  assert.equal(analytics.totals.totalDeductions, 17000)
  assert.equal(analytics.totals.netPayable, 283000)
  assert.equal(analytics.totals.received, 145000)
  assert.equal(analytics.totals.outstanding, 138000)
  assert.equal(analytics.totals.overdue, 100000)
  assert.equal(analytics.totals.notDue, 38000)
  assert.equal(analytics.totals.flaggedCount, 1)
  assert.equal(analytics.totals.avgDaysLate, 24)

  const collKra = analytics.kras.find(k => k.id === 'collection_efficiency')
  const overdueKra = analytics.kras.find(k => k.id === 'overdue_exposure')
  const ownerKra = analytics.kras.find(k => k.id === 'owner_sla')
  assert.equal(collKra.value, 51.2) // 1450 / 2830
  assert.equal(overdueKra.value, 72.5) // 1000 / 1380
  assert.equal(ownerKra.value, 100) // Inv0002 is the only actionQueue item and has Owner = 'Riya'
  assert.equal(analytics.byMonth.length, 2)

  const flaggedOnly = computeFinanceAnalytics(rows, { quickView: 'flagged' })
  assert.equal(flaggedOnly.filtered.length, 1)
  assert.equal(flaggedOnly.filtered[0].invoiceNo, 'Inv0002')
})

test('parseFinanceSheet rejects sign-in HTML & missing headings; loadFinance falls back cleanly on HTTP error', async t => {
  assert.throws(() => parseFinanceSheet('<html>Sign in to continue</html>'))
  assert.throws(() => parseFinanceSheet('Wrong,Columns\n1,2'))

  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 403 }))
  const data = await loadFinance(new AbortController().signal)
  assert.equal(fetchMock.mock.callCount(), 2) // Primary gid export + gviz fallback
  assert.equal(data.error, 'HTTP 403')
  assert.equal(data.rows.length, 0)
})
