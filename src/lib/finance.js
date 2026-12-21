import { parseCSVRaw } from './utils.js'

export const workbook = 'https://docs.google.com/spreadsheets/d/1d9nQ0YZU6KSmqNSin5zmSUNNAMnugAl0fb32au5JTO8'
export const sources = {
  summary: { gid: 1253053572, label: 'Finance Overview' },
  control: { gid: 1768955723, label: 'CUMULATIVE' },
  pvt: { gid: 1137873775, label: 'AARA PVT', control: 'AARA PVT', company: true },
  living: { gid: 128642672, label: 'AARA Better Living', control: 'AARABETTERLIVING', company: true },
  insta: { gid: 60404423, label: 'Instamart', control: 'INSTAMART' },
  vendor: { gid: 1450299026, label: 'Blinkit Vendor', control: 'Blink commerce PVT/VENDOR' },
  seller: { gid: 1382971317, label: 'Blinkit Seller', control: 'BLINK COMM/SELLER' },
  amazon: { gid: 153736843, label: 'Amazon Vendor', control: 'AMAZON VENDOR' },
  payments: { gid: 1426541413, label: 'Amazon payments' },
}

const norm = value => String(value ?? '').trim().toLowerCase()
const header = value => norm(value).replace(/\s+/g, '')
export function ledgerMonth(value) {
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value)
  if (!parts) return 'Undated'
  const [,day,month,year] = parts.map(Number)
  const date = new Date(Date.UTC(year, month-1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month-1 && date.getUTCDate() === day
    ? date.toISOString().slice(0,7) : 'Undated'
}

export function paise(value) {
  const s = String(value ?? '').replace(/[₹,\s]/g, '')
  if (!s || /^(?:-|—|failed|deposit\(cr\))$/i.test(s)) return null
  const raw = s.replace(/^\((.*)\)$/, '-$1')
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(raw)) throw Error('Unrecognized monetary value')
  return Math.round(Number(raw) * 100)
}

export function parseLedger(id, text) {
  if (/^\s*</.test(text)) throw Error('Sheet access unavailable')
  const rows = parseCSVRaw(text)
  if (id === 'summary') {
    const start = rows.findIndex(r => header(r[2]) === 'invoicerows' && r[4]?.includes('Billed'))
    const end = rows.findIndex(r => r[0]?.includes('COLLECTION CHECKS'))
    if (start < 0 || end <= start) throw Error('Verify overview headings')
    const labels = ['AARA PVT','AARA Better Living','Instamart','Blink • Vendor','Blink • Seller','Amazon • Vendor']
    const keys = ['pvt','living','insta','vendor','seller','amazon']
    return Object.fromEntries(labels.map((label,i) => {
      const row = rows.slice(start,end).find(r => r[0] === label)
      if (!row) throw Error('Missing overview row for ' + label)
      return [keys[i], { billed: paise(row[4]), received: paise(row[7]), overdue: paise(row[8]), notDue: paise(row[9]) }]
    }))
  }
  const first = id === 'control' ? 'sourcesheet' : id === 'payments' ? 'paymentnumber' : 'date'
  const start = rows.findIndex(r => header(r[0]) === first)
  if (start < 0) throw Error('Missing header row')
  const keys = rows[start].map(header)
  const col = (...aliases) => {
    const index = keys.findIndex(k => aliases.includes(k))
    if (index < 0) throw Error('Missing column ' + aliases[0])
    return index
  }
  const body = rows.slice(start + 1).filter(r => header(r[0]) !== first)
  if (!body.length) throw Error('Empty ledger')
  if (id === 'control') {
    const fields = ['totalinvoicevalue','totalpaymentreceived','totaloverdue','totalnotdue','grnnotreceived'].map(k => col(k))
    return body.map(r => {
      const [billed, received, overdue, notDue, pending] = fields.map(i => paise(r[i]))
      return { name: norm(r[0]), billed, received, overdue, notDue, pending }
    })
  }
  const payment = id === 'payments'
  const invoice = col('invno','invoiceno','invoicenumber')
  const billed = payment ? -1 : col('invamount')
  const po = payment ? -1 : col('pono')
  // Seller receipts are a separate deposit register in Z, not allocations to the adjacent invoices.
  const receipt = payment ? col('paymentreceived') : id === 'seller' ? 25 :
    ['insta','vendor'].includes(id) ? col('paymentreceivedamount') : -1
  if (id === 'seller' && (keys.length < 26 || keys[16] !== 'paymentreceivedamount')) throw Error('Verify Seller deposit column Z')
  const data = body.map(r => ({
    invoice: r[invoice] || '', po: r[po] || '', date: payment ? r[keys.indexOf('paymentreceiveddate')] : r[0],
    customer: payment ? '' : r[3], billed: paise(r[billed]), received: paise(r[receipt]),
    payment: payment ? r[0] : r[keys.indexOf('paymentid')],
    status: norm(r[receipt]) === 'failed' ? 'Failed' : r[keys.indexOf('status')],
    grn: r[keys.indexOf('grnno')], credit: r[keys.indexOf('creditnote')],
    debit: paise(r[keys.indexOf(payment ? 'debitamount' : id === 'amazon' ? 'debitnote' : 'discrepancynote')]),
    grnValue: r[keys.indexOf('grnamount')],
    outstanding: r[keys.indexOf(id === 'vendor' ? 'outstanding' : 'outstandingpayment')],
    tds: paise(r[keys.indexOf(payment ? 'tdsamount' : 'tds')]),
    utr: r[keys.indexOf('paymentreceivedutr')],
  })).filter(r => r.invoice || r.billed != null || r.received != null || r.payment || r.status === 'Failed')
  if (!data.length) throw Error('No usable records')
  return data
}

export function sumField(rows, field) {
  const values = rows?.map(r => r[field]).filter(Number.isFinite)
  return values?.length ? values.reduce((a,b) => a + b, 0) : null
}

export function reconcile(ledgers) {
  const accounts = []
  const counts = {}
  for (const [id, source] of Object.entries(sources)) {
    if (!source.control) continue
    const rows = ledgers[id]
    const tally = new Map()
    for (const r of rows || []) {
      const key = norm(r.invoice)
      if (key) tally.set(key, (tally.get(key) || 0) + 1)
    }
    counts[id] = tally
    const control = ledgers.control?.find(r => r.name === norm(source.control))
    const summary = ledgers.summary?.[id]
    const billed = summary?.billed
    const received = summary?.received
    accounts.push({ id, ...source, control, ...summary,
      csvBilled: sumField(rows,'billed'),
      csvReceived: sumField(id === 'amazon' ? ledgers.payments : rows,'received'),
      repeats: rows ? [...tally.values()].reduce((n,c) => n+c-1,0) : null,
      gap: billed != null && control?.billed != null ? billed-control.billed : null,
      receiptGap: received != null && control?.received != null ? received-control.received : null,
      rows: rows?.map(r => ({ ...r, repeated: tally.get(norm(r.invoice)) > 1 })),
    })
  }
  const payments = ledgers.payments?.map(r => {
    const count = counts.amazon.get(norm(r.invoice))
    const match = !ledgers.amazon ? 'Unavailable' : !r.invoice ? 'No reference' :
      !count ? 'Unlinked' : count > 1 ? 'Repeated ID' : 'ID found'
    return { ...r, match }
  })
  const unlinked = payments && ledgers.amazon ?
    new Set(payments.filter(r => r.match === 'Unlinked').map(r => norm(r.invoice))).size : null
  return { accounts, payments, unlinked }
}

export async function loadFinance(signal, summaryOnly = false) {
  const ledgers = {}, errors = {}
  await Promise.all(Object.entries(sources).map(async ([id, source]) => {
    if (summaryOnly && id !== 'summary') return
    try {
      const range = id === 'summary' ? '&range=A1:J17' : ''
      const res = await fetch(workbook + '/export?format=csv&gid=' + source.gid + range,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]), cache: 'no-store' })
      if (!res.ok) throw Error('HTTP ' + res.status)
      ledgers[id] = parseLedger(id, await res.text())
    } catch (e) {
      errors[id] = e.message
    }
  }))
  return { ...reconcile(ledgers), errors, checked: new Date() }
}
