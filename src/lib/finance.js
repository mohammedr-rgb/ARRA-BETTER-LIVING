import { parseCSVRaw, recordsToObjects } from './utils.js'
import { matchGlobalPlatform } from './rulebook.js'

export const FINANCE_SPREADSHEET_ID = '14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI'
export const FINANCE_GID = '1151685841'
export const FINANCE_TAB = 'Finance'
export const workbook = `https://docs.google.com/spreadsheets/d/${FINANCE_SPREADSHEET_ID}`

export const FINANCE_CSV_URLS = [
  `${workbook}/export?format=csv&gid=${FINANCE_GID}`,
  `${workbook}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(FINANCE_TAB)}`,
]

const REQUIRED_HEADERS = ['Invoice No.', 'Invoice Amount']

const round1 = value => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null)
const pct = (part, whole) => (Number.isFinite(part) && Number.isFinite(whole) && whole > 0 ? round1((part / whole) * 100) : null)

/**
 * Parses a rupee string into integer paise. Returns null for empty, dash, or N/A tokens,
 * and throws on malformed/sheet-error tokens so bad formulas never silently turn into zero.
 */
export function paise(value) {
  const s = String(value ?? '').replace(/[₹,\s]/g, '')
  if (!s || /^(?:-|—|na|n\/?a)$/i.test(s)) return null
  const raw = s.replace(/^\((.*)\)$/, '-$1')
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(raw)) {
    throw new Error(`Unrecognized monetary value: ${String(value)}`)
  }
  return Math.round(Number(raw) * 100)
}

function optionalInt(value) {
  const s = String(value ?? '').replace(/[,\s]/g, '')
  if (!s || /^(?:-|—|na|n\/?a)$/i.test(s)) return null
  if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null
  return Math.round(Number(s))
}

/**
 * Parses YYYY-MM-DD, DD-MM-YYYY, or DD/MM/YYYY into ISO YYYY-MM-DD.
 */
export function parseFinanceDate(value) {
  const s = String(value ?? '').trim()
  if (!s || /^(?:-|—|na|n\/?a)$/i.test(s)) return null

  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s)
  if (iso) {
    const [, y, m, d] = iso.map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
      ? dt.toISOString().slice(0, 10)
      : null
  }

  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (dmy) {
    const [, d, m, y] = dmy.map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
      ? dt.toISOString().slice(0, 10)
      : null
  }

  return null
}

/**
 * Extracts YYYY-MM from an invoice/payment date string, returning "Undated" if invalid or blank.
 */
export function ledgerMonth(value) {
  const iso = parseFinanceDate(value)
  return iso ? iso.slice(0, 7) : 'Undated'
}

/**
 * Matches a Finance tab Platform value against the dashboard's globalPlatform selector.
 */
export function matchesFinancePlatform(rowPlatform, globalPlatform) {
  const target = String(globalPlatform ?? 'All').trim()
  if (!target || target === 'All') return true
  const raw = String(rowPlatform ?? '').trim()
  if (!raw) return false
  const lowTarget = target.toLowerCase()
  const lowRaw = raw.toLowerCase()

  if (lowTarget === lowRaw) return true
  if (/amazon.*seller/i.test(lowTarget)) return false
  if (/amazon/i.test(lowTarget)) return lowRaw.includes('amazon')
  if (/swiggy|insta/i.test(lowTarget)) return lowRaw.includes('insta')
  if (/blink/i.test(lowTarget)) {
    if (!lowRaw.includes('blink')) return false
    if (/vendor/i.test(lowTarget)) return lowRaw.includes('vendor')
    if (/seller/i.test(lowTarget)) return lowRaw.includes('seller')
    return true
  }
  return matchGlobalPlatform(raw, target)
}

/**
 * Parses the 44-column AARA DASHBOARD -> Finance CSV into normalized invoice/AR records.
 */
export function parseFinanceSheet(csvText) {
  if (/^\s*<(?:!doctype|html)/i.test(csvText || '') || /Sign in to continue/i.test(csvText || '')) {
    throw new Error('Google Sheets returned a sign-in page; confirm Finance tab access.')
  }
  const grid = parseCSVRaw(csvText)
  if (!grid.length) throw new Error('Finance sheet returned empty data')

  const headerIdx = grid.findIndex(r => REQUIRED_HEADERS.every(h => r.some(cell => cell.trim() === h)))
  if (headerIdx < 0) throw new Error('Verify Finance sheet headings (missing Invoice No. / Invoice Amount)')

  const header = grid[headerIdx]
  const rawObjs = recordsToObjects(header, grid.slice(headerIdx + 1))
  const rows = []

  for (const r of rawObjs) {
    const company = String(r['Company'] ?? '').trim()
    const platform = String(r['Platform'] ?? '').trim()
    const invoiceNo = String(r['Invoice No.'] ?? '').trim()
    const poNumber = String(r['PO Number'] ?? '').trim()
    const customer = String(r['Customer Name'] ?? '').trim()

    if (!invoiceNo && !company && !platform) continue
    if (/^(grand\s+)?total$/i.test(company) || /^(grand\s+)?total$/i.test(invoiceNo)) continue
    if (invoiceNo === 'Invoice No.' && company === 'Company') continue

    const invoiceDate = parseFinanceDate(r['Invoice Date'])
    const invoiceMonth = invoiceDate ? invoiceDate.slice(0, 7) : 'Undated'
    const grnDate = parseFinanceDate(r['GRN Date'])
    const dueDate = parseFinanceDate(r['Due Date'])
    const paymentDate = parseFinanceDate(r['Payment Date'])
    const debitNoteDate = parseFinanceDate(r['Debit Note Date'])
    const creditNoteDate = parseFinanceDate(r['Credit Note Date'])
    const tdsDate = parseFinanceDate(r['TDS Date'])

    const invoiceAmount = paise(r['Invoice Amount'])
    const grnAmount = paise(r['GRN Amount'])
    const grnVariance = paise(r['GRN Variance'])
    const debitNoteValue = paise(r['Debit Note Value'])
    const creditNoteValue = paise(r['Credit Note Value'])
    const otherDebit = paise(r['Other Debit'])
    const approvedExtraDebit = paise(r['Approved Extra Debit'])
    const adjustment = paise(r['Adjustment'])
    const tds = paise(r['TDS'])
    const totalDeductions = paise(r['Total Deductions'])
    const finalPayment = paise(r['Final Payment'])
    const paymentReceived = paise(r['Payment Received'])
    const excessPayment = paise(r['Excess Payment'])
    const outstanding = paise(r['Outstanding'])
    const overdue = paise(r['Overdue'])
    const notDue = paise(r['Not Due'])
    const daysLate = optionalInt(r['Days Late'])

    const dueBucket = String(r['Due Bucket'] ?? '').trim() || 'Unknown'
    const ageing = String(r['Ageing'] ?? '').trim() || 'Unknown'
    const paymentStatus = String(r['Payment Status'] ?? '').trim() || 'Unknown'
    const reviewFlag = String(r['Review Flag'] ?? '').trim()
    const nextAction = String(r['Next Action'] ?? '').trim()
    const owner = String(r['Owner'] ?? '').trim()
    const followUp = String(r['Follow-up'] ?? '').trim()

    const statusLower = `${paymentStatus} ${dueBucket} ${ageing}`.toLowerCase()
    const isSettled = /^fully settled$/i.test(paymentStatus) || /^closed$/i.test(dueBucket)
    const isPendingGrn = /awaiting grn/.test(statusLower)
    const isMissingInvDate = /check invoice date/.test(statusLower)
    const isOverdue = (overdue ?? 0) > 0 || /^overdue$/i.test(paymentStatus) || /^overdue/i.test(dueBucket)

    rows.push({
      company: company || 'Unassigned',
      platform: platform || 'Unmapped',
      customer,
      invoiceNo,
      invoiceDate,
      invoiceMonth,
      poNumber,
      invoiceAmount,
      grnNumber: String(r['GRN Number'] ?? '').trim(),
      grnAmount,
      grnVariance,
      debitNoteNumber: String(r['Debit Note Number'] ?? '').trim(),
      debitNoteDate,
      debitNoteValue,
      creditNoteNumber: String(r['Credit Note Number'] ?? '').trim(),
      creditNoteDate,
      creditNoteValue,
      otherDebit,
      approvedExtraDebit,
      adjustment,
      tds,
      tdsDate,
      tdsReference: String(r['TDS Reference'] ?? '').trim(),
      tdsPaymentNumber: String(r['TDS Payment Number'] ?? '').trim(),
      totalDeductions,
      finalPayment,
      paymentNumber: String(r['Payment Number'] ?? '').trim(),
      paymentDate,
      paymentReceived,
      utrDetails: String(r['UTR Details'] ?? '').trim(),
      referenceDetails: String(r['Reference Details'] ?? '').trim(),
      excessPayment,
      grnDate,
      dueDate,
      outstanding,
      overdue,
      notDue,
      daysLate,
      dueBucket,
      ageing,
      paymentStatus,
      reviewFlag,
      nextAction,
      owner,
      followUp,
      isSettled,
      isPendingGrn,
      isMissingInvDate,
      isOverdue,
      isFlagged: Boolean(reviewFlag),
    })
  }

  return rows
}

export function sumField(rows, field) {
  let total = 0
  let count = 0
  for (const r of rows || []) {
    const val = r?.[field]
    if (Number.isFinite(val)) {
      total += val
      count += 1
    }
  }
  return count > 0 ? total : null
}

function zeroSum(rows, field) {
  let total = 0
  for (const r of rows || []) {
    const val = r?.[field]
    if (Number.isFinite(val)) total += val
  }
  return total
}

function aggregateBucket(rows, keyFn, defaultLabel = 'Unknown') {
  const map = new Map()
  for (const r of rows) {
    const key = keyFn(r) || defaultLabel
    if (!map.has(key)) {
      map.set(key, {
        key,
        invoices: 0,
        billed: 0,
        grnAmount: 0,
        grnVariance: 0,
        creditNoteValue: 0,
        debitNoteValue: 0,
        tds: 0,
        totalDeductions: 0,
        netPayable: 0,
        received: 0,
        excessPayment: 0,
        outstanding: 0,
        overdue: 0,
        notDue: 0,
        flaggedCount: 0,
        pendingGrnCount: 0,
        ownerAssignedCount: 0,
        actionRequiredCount: 0,
      })
    }
    const g = map.get(key)
    g.invoices += 1
    g.billed += r.invoiceAmount ?? 0
    g.grnAmount += r.grnAmount ?? 0
    g.grnVariance += r.grnVariance ?? 0
    g.creditNoteValue += r.creditNoteValue ?? 0
    g.debitNoteValue += r.debitNoteValue ?? 0
    g.tds += r.tds ?? 0
    g.totalDeductions += r.totalDeductions ?? 0
    g.netPayable += r.finalPayment ?? 0
    g.received += r.paymentReceived ?? 0
    g.excessPayment += r.excessPayment ?? 0
    g.outstanding += r.outstanding ?? 0
    g.overdue += r.overdue ?? 0
    g.notDue += r.notDue ?? 0
    if (r.isFlagged) g.flaggedCount += 1
    if (r.isPendingGrn) g.pendingGrnCount += 1
    const needsAction = r.isOverdue || r.isFlagged || r.isPendingGrn || r.isMissingInvDate || (r.outstanding ?? 0) > 0
    if (needsAction) {
      g.actionRequiredCount += 1
      if (r.owner) g.ownerAssignedCount += 1
    }
  }
  return [...map.values()].map(g => ({
    ...g,
    collectionPct: pct(g.received, g.netPayable),
    billedCollectionPct: pct(g.received, g.billed),
    deductionPct: pct(g.totalDeductions, g.billed),
    grnVariancePct: pct(g.grnVariance, g.billed),
  }))
}

const DUE_BUCKET_ORDER = [
  'Overdue by 46+ days',
  'Overdue by 31–45 days',
  'Overdue by 15–30 days',
  'Overdue by 8–14 days',
  'Overdue by 1–7 days',
  'Due today',
  'Due in 1–7 days',
  'Due in 8–14 days',
  'Due in 15–30 days',
  'Due in 31–45 days',
  'Awaiting GRN',
  'Awaiting GRN date',
  'Check invoice date',
  'Unknown',
  'Closed',
]

function orderRank(list, value) {
  const idx = list.indexOf(value)
  return idx >= 0 ? idx : list.length + 1
}

/**
 * Applies filters and computes executive AR totals, 6 KRAs, breakdowns, and priority action queue.
 */
export function computeFinanceAnalytics(rows = [], filters = {}) {
  const {
    globalPlatform = 'All',
    company = 'All',
    month = 'All',
    paymentStatus = 'All',
    reviewFlag = 'All',
    quickView = 'all',
    query = '',
  } = filters

  const baseScoped = (rows || []).filter(r => matchesFinancePlatform(r.platform, globalPlatform))

  const companies = [...new Set(baseScoped.map(r => r.company).filter(Boolean))].sort()
  const months = [...new Set(baseScoped.map(r => r.invoiceMonth).filter(m => m && m !== 'Undated'))].sort()
  const statuses = [...new Set(baseScoped.map(r => r.paymentStatus).filter(Boolean))].sort()
  const reviewFlags = [...new Set(baseScoped.map(r => r.reviewFlag).filter(Boolean))].sort()

  const q = String(query || '').trim().toLowerCase()
  const filtered = baseScoped.filter(r => {
    if (company !== 'All' && r.company !== company) return false
    if (month !== 'All' && r.invoiceMonth !== month) return false
    if (paymentStatus !== 'All' && r.paymentStatus !== paymentStatus) return false
    if (reviewFlag !== 'All' && r.reviewFlag !== reviewFlag) return false
    if (quickView === 'overdue' && !r.isOverdue) return false
    if (quickView === 'flagged' && !r.isFlagged) return false
    if (quickView === 'awaiting_grn' && !r.isPendingGrn) return false
    if (quickView === 'missing_date' && !r.isMissingInvDate) return false
    if (quickView === 'unassigned') {
      const needsAction = r.isOverdue || r.isFlagged || r.isPendingGrn || r.isMissingInvDate || (r.outstanding ?? 0) > 0
      if (!needsAction || r.owner) return false
    }
    if (q) {
      const hay = `${r.invoiceNo} ${r.poNumber} ${r.customer} ${r.platform} ${r.company} ${r.utrDetails} ${r.paymentNumber} ${r.reviewFlag} ${r.nextAction}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const billed = zeroSum(filtered, 'invoiceAmount')
  const grnAmount = zeroSum(filtered, 'grnAmount')
  const grnVariance = zeroSum(filtered, 'grnVariance')
  const debitNoteValue = zeroSum(filtered, 'debitNoteValue')
  const creditNoteValue = zeroSum(filtered, 'creditNoteValue')
  const otherDebit = zeroSum(filtered, 'otherDebit')
  const approvedExtraDebit = zeroSum(filtered, 'approvedExtraDebit')
  const adjustment = zeroSum(filtered, 'adjustment')
  const tds = zeroSum(filtered, 'tds')
  const totalDeductions = zeroSum(filtered, 'totalDeductions')
  const netPayable = zeroSum(filtered, 'finalPayment')
  const received = zeroSum(filtered, 'paymentReceived')
  const excessPayment = zeroSum(filtered, 'excessPayment')
  const outstanding = zeroSum(filtered, 'outstanding')
  const overdue = zeroSum(filtered, 'overdue')
  const notDue = zeroSum(filtered, 'notDue')

  const invoiceCount = filtered.length
  const settledCount = filtered.filter(r => r.isSettled).length
  const flaggedCount = filtered.filter(r => r.isFlagged).length
  const pendingGrnCount = filtered.filter(r => r.isPendingGrn).length
  const missingDateCount = filtered.filter(r => r.isMissingInvDate).length
  const overdueCount = filtered.filter(r => r.isOverdue).length
  const grnRecordedCount = filtered.filter(r => (r.grnAmount ?? 0) > 0 || Boolean(r.grnNumber)).length

  const actionQueue = filtered
    .filter(r => r.isOverdue || r.isFlagged || r.isPendingGrn || r.isMissingInvDate || (r.outstanding ?? 0) > 0)
    .sort((a, b) => (b.overdue ?? 0) - (a.overdue ?? 0) || (b.outstanding ?? 0) - (a.outstanding ?? 0) || (b.finalPayment ?? 0) - (a.finalPayment ?? 0))

  const ownerAssignedCount = actionQueue.filter(r => Boolean(r.owner)).length
  const ownerAssignedPct = actionQueue.length > 0 ? round1((ownerAssignedCount / actionQueue.length) * 100) : 100

  const openLateRows = filtered.filter(r => !r.isSettled && Number.isFinite(r.daysLate) && r.daysLate > 0)
  const avgDaysLate = openLateRows.length > 0
    ? round1(openLateRows.reduce((s, r) => s + r.daysLate, 0) / openLateRows.length)
    : 0
  const maxDaysLate = openLateRows.length > 0
    ? Math.max(...openLateRows.map(r => r.daysLate))
    : 0

  const collectionPct = pct(received, netPayable)
  const billedCollectionPct = pct(received, billed)
  const deductionPct = pct(totalDeductions, billed)
  const cnPct = pct(creditNoteValue, billed)
  const dnPct = pct(debitNoteValue, billed)
  const grnVariancePct = pct(grnVariance, billed)
  const grnCoveragePct = pct(grnAmount, billed)
  const overdueSharePct = pct(overdue, outstanding)
  const cleanRatePct = invoiceCount > 0 ? round1(((invoiceCount - flaggedCount) / invoiceCount) * 100) : 100

  const totals = {
    invoiceCount,
    settledCount,
    overdueCount,
    flaggedCount,
    pendingGrnCount,
    missingDateCount,
    grnRecordedCount,
    ownerAssignedCount,
    actionCount: actionQueue.length,
    billed,
    grnAmount,
    grnVariance,
    debitNoteValue,
    creditNoteValue,
    otherDebit,
    approvedExtraDebit,
    adjustment,
    tds,
    totalDeductions,
    netPayable,
    received,
    excessPayment,
    outstanding,
    overdue,
    notDue,
    awaitingGrnExposure: filtered.filter(r => r.isPendingGrn).reduce((s, r) => s + (r.finalPayment ?? r.invoiceAmount ?? 0), 0),
    unclassifiedOutstanding: Math.max(0, outstanding - overdue - notDue),
    collectionPct,
    billedCollectionPct,
    deductionPct,
    cnPct,
    dnPct,
    grnVariancePct,
    grnCoveragePct,
    overdueSharePct,
    cleanRatePct,
    ownerAssignedPct,
    avgDaysLate,
    maxDaysLate,
  }

  const kras = [
    {
      id: 'collection_efficiency',
      label: 'Collection Efficiency',
      value: collectionPct,
      unit: '%',
      target: '>= 85%',
      status: collectionPct == null ? 'watch' : collectionPct >= 85 ? 'on_track' : collectionPct >= 50 ? 'watch' : 'critical',
      summary: 'Cash received vs net payable',
      numeratorPaise: received,
      denominatorPaise: netPayable,
    },
    {
      id: 'deduction_leakage',
      label: 'Deduction & Claim Leakage',
      value: deductionPct,
      unit: '%',
      target: '<= 8%',
      status: deductionPct == null ? 'on_track' : deductionPct <= 8 ? 'on_track' : deductionPct <= 15 ? 'watch' : 'critical',
      summary: `CN ${cnPct ?? 0}% · DN ${dnPct ?? 0}% of billed`,
      numeratorPaise: totalDeductions,
      denominatorPaise: billed,
    },
    {
      id: 'overdue_exposure',
      label: 'Overdue Share of AR',
      value: overdueSharePct,
      unit: '%',
      target: '<= 25%',
      status: overdueSharePct == null ? 'on_track' : overdueSharePct <= 25 ? 'on_track' : overdueSharePct <= 50 ? 'watch' : 'critical',
      summary: `${overdueCount} overdue · avg ${avgDaysLate}d late (max ${maxDaysLate}d)`,
      numeratorPaise: overdue,
      denominatorPaise: outstanding,
    },
    {
      id: 'grn_variance',
      label: 'GRN Variance Rate',
      value: grnVariancePct,
      unit: '%',
      target: '<= 3%',
      status: grnVariancePct == null ? 'on_track' : grnVariancePct <= 3 ? 'on_track' : grnVariancePct <= 6 ? 'watch' : 'critical',
      summary: `${pendingGrnCount} awaiting GRN · ${grnRecordedCount} matched`,
      numeratorPaise: grnVariance,
      denominatorPaise: billed,
    },
    {
      id: 'audit_hygiene',
      label: 'Clean Ledger Rate',
      value: cleanRatePct,
      unit: '%',
      target: '>= 90%',
      status: cleanRatePct >= 90 ? 'on_track' : cleanRatePct >= 70 ? 'watch' : 'critical',
      summary: `${flaggedCount} flagged for balance, dispute, or date`,
      count: invoiceCount - flaggedCount,
      totalCount: invoiceCount,
    },
    {
      id: 'owner_sla',
      label: 'Exception Ownership SLA',
      value: ownerAssignedPct,
      unit: '%',
      target: '>= 90%',
      status: ownerAssignedPct >= 90 ? 'on_track' : ownerAssignedPct >= 50 ? 'watch' : 'critical',
      summary: `${ownerAssignedCount} of ${actionQueue.length} open items assigned`,
      count: ownerAssignedCount,
      totalCount: actionQueue.length,
    },
  ]

  const byPlatform = aggregateBucket(filtered, r => r.platform, 'Unmapped')
    .sort((a, b) => b.billed - a.billed)

  const byCompany = aggregateBucket(filtered, r => r.company, 'Unassigned')
    .sort((a, b) => b.billed - a.billed)

  const byDueBucket = aggregateBucket(filtered, r => r.dueBucket, 'Unknown')
    .sort((a, b) => orderRank(DUE_BUCKET_ORDER, a.key) - orderRank(DUE_BUCKET_ORDER, b.key))

  const byStatus = aggregateBucket(filtered, r => r.paymentStatus, 'Unknown')
    .sort((a, b) => b.outstanding - a.outstanding || b.billed - a.billed)

  const byReviewFlag = aggregateBucket(filtered.filter(r => r.isFlagged), r => r.reviewFlag, 'Unflagged')
    .sort((a, b) => b.outstanding - a.outstanding || b.billed - a.billed)

  const byMonth = aggregateBucket(filtered.filter(r => r.invoiceMonth !== 'Undated'), r => r.invoiceMonth)
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(m => ({
      month: m.key,
      invoices: m.invoices,
      billedInr: Math.round(m.billed / 100),
      receivedInr: Math.round(m.received / 100),
      deductionsInr: Math.round(m.totalDeductions / 100),
      overdueInr: Math.round(m.overdue / 100),
      outstandingInr: Math.round(m.outstanding / 100),
    }))

  return {
    totals,
    kras,
    byPlatform,
    byCompany,
    byDueBucket,
    byStatus,
    byReviewFlag,
    byMonth,
    actionQueue,
    filtered,
    filterOptions: { companies, months, statuses, reviewFlags },
  }
}

export async function loadFinance(signal) {
  let lastError = null
  for (const url of FINANCE_CSV_URLS) {
    try {
      const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000)
      const res = await fetch(`${url}&t=${Date.now()}`, { signal: combined, cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      const rows = parseFinanceSheet(text)
      const analytics = computeFinanceAnalytics(rows)
      return { rows, analytics, checked: new Date(), error: null }
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) throw err
      lastError = err
    }
  }
  return {
    rows: [],
    analytics: null,
    checked: new Date(),
    error: lastError?.message || 'Finance sheet unavailable',
  }
}
