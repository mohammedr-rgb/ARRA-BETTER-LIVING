import test from 'node:test'
import assert from 'node:assert/strict'
import {
  num,
  parseCSVRaw,
  recordsToObjects,
  parseCSV,
  parseDate,
  parseMMDDDate,
  calcFillRate,
  deliveryRatePercent,
  isClosedPOStatus,
} from '../src/lib/utils.js'

test('num handles INR symbols, commas, parentheses negatives, and empty/dash inputs', () => {
  assert.equal(num('₹1,250.50'), 1250.5)
  assert.equal(num('(500)'), -500)
  assert.equal(num('  (1,200) '), -1200)
  assert.equal(num('-'), 0)
  assert.equal(num(''), 0)
  assert.equal(num(null), 0)
})

test('parseCSVRaw and recordsToObjects preserve short rows, dedupe headers, and strip sheet error tokens', () => {
  const raw = parseCSVRaw('PO,PO,Amount\nPO1,PO1-ALT,#REF!\nPO2\n')
  assert.equal(raw.length, 3)
  const objs = recordsToObjects(raw[0], raw.slice(1))
  assert.equal(objs.length, 2)
  assert.deepEqual(Object.keys(objs[0]), ['PO', 'PO (2)', 'Amount'])
  assert.equal(objs[0].Amount, '')
  assert.equal(objs[1].PO, 'PO2')
  assert.equal(objs[1]['PO (2)'], '')
})

test('parseCSV handles multiline quoted headers cleanly', () => {
  const rows = parseCSV('"PO\nNumber","Total   Amount"\nPO100,250\n')
  assert.equal(rows.length, 1)
  assert.equal(rows[0]['PO Number'], 'PO100')
  assert.equal(rows[0]['Total Amount'], '250')
})

test('parseDate and parseMMDDDate reject invalid calendar dates and 2-digit year bugs safely', () => {
  const d1 = parseDate('03-14-2026')
  assert.ok(d1 instanceof Date)
  assert.equal(d1.getFullYear(), 2026)
  assert.equal(d1.getMonth(), 2)
  assert.equal(d1.getDate(), 14)

  const ddMm = parseDate('25-03-2026')
  assert.ok(ddMm instanceof Date)
  assert.equal(ddMm.getMonth(), 2)
  assert.equal(ddMm.getDate(), 25)

  assert.equal(parseMMDDDate('13-40-2026'), null)
  const twoDigit = parseMMDDDate('12-05-26')
  assert.equal(twoDigit.getFullYear(), 2026)
})

test('calcFillRate uses Delivered QTY or fallback PO Qty minus Rejected across Delivered POs only', () => {
  const rows = [
    { Status: 'Delivered', 'PO Qty': '100', 'Delivered QTY': '80', 'Rejected Qty': '20' },
    { Status: 'Delivered', 'PO Qty': '100', 'Delivered QTY': '0', 'Rejected Qty': '10' },
    { Status: 'Pending for Dispatch', 'PO Qty': '500', 'Delivered QTY': '0', 'Rejected Qty': '0' },
  ]
  // (80 + (100 - 10)) / 200 = 170 / 200 = 85%
  assert.equal(calcFillRate(rows), 85)
  assert.equal(calcFillRate([]), 0)
})

test('isClosedPOStatus identifies terminal PO statuses case-insensitively', () => {
  assert.equal(isClosedPOStatus('Delivered'), true)
  assert.equal(isClosedPOStatus('RTO'), true)
  assert.equal(isClosedPOStatus('Skipped Due to Over Stock'), true)
  assert.equal(isClosedPOStatus('Cancelled'), true)
  assert.equal(isClosedPOStatus('Pending for Dispatch'), false)
  assert.equal(isClosedPOStatus('In-Transit'), false)
})

test('delivery rate distinguishes pending-only from resolved orders', () => {
  assert.equal(deliveryRatePercent(0, 0), null)
  assert.equal(deliveryRatePercent(0, 4), 0)
  assert.equal(deliveryRatePercent(3, 0), 100)
  assert.equal(deliveryRatePercent(2, 1), 67)
})

test('parseCSV aliases live Master PO Data spaced headers to legacy keys and computes fill rate', () => {
  const csv = [
    'Date (MM-DD-YYYY),PO Number,Platform,Status,Facility Name,PO QTY,Delivered QTY,Rejected QTY,PO Value With Tax,PO Released Date (MM-DD-YYYY),Appointment Date (MM-DD-YYYY),Actual Delivery Date (MM-DD-YYYY),Expiry Date (MM-DD-YYYY),RTO Received Date (MM-DD-YYYY),DN Amount,GRN Details',
    '12-20-2026,PO-901,Blinkit,Delivered,BLR B2,100,90,10,45000,12-18-2026,12-20-2026,12-20-2026,12-30-2026,,500,GRN-77',
  ].join('\n')
  const rows = parseCSV(csv)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]['DATE(MM-DD-YYYY)'], '12-20-2026')
  assert.equal(rows[0]['FacilityName'], 'BLR B2')
  assert.equal(rows[0]['PO Qty'], '100')
  assert.equal(rows[0]['PO Value with Tax'], '45000')
  assert.equal(rows[0]['PO Released Date(MM-DD-YYYY)'], '12-18-2026')
  assert.equal(rows[0]['Appointment Date(MM-DD-YYYY)'], '12-20-2026')
  assert.equal(rows[0]['Actual Delivery Date(MM-DD-YYYY)'], '12-20-2026')
  assert.equal(rows[0]['Expiry Date(MM-DD-YYYY)'], '12-30-2026')
  assert.equal(rows[0]['RTO Received Date(MM-DD-YYYY)'], '')
  assert.equal(rows[0]['Rejected Qty'], '10')
  assert.equal(rows[0]['DN amount'], '500')
  assert.equal(rows[0]['GRN details'], 'GRN-77')
  assert.equal(calcFillRate(rows), 90)
})
