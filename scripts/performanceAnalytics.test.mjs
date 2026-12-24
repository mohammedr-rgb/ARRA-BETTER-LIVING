import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeSupplyChainPerformance,
  computeWoWCityComparison,
  parsePoDate,
  resolvePoFreshnessBucket,
} from '../src/lib/performanceAnalytics.js'

test('parsePoDate distinguishes D/M/YYYY slashes from MM-DD-YYYY hyphens cleanly', () => {
  const slash = parsePoDate('23/07/2026')
  assert.equal(slash.getFullYear(), 2026)
  assert.equal(slash.getMonth(), 6)
  assert.equal(slash.getDate(), 23)

  const hyphen = parsePoDate('07-09-2026')
  assert.equal(hyphen.getFullYear(), 2026)
  assert.equal(hyphen.getMonth(), 6)
  assert.equal(hyphen.getDate(), 9)
})

test('computeSupplyChainPerformance uses PO Freshness, deduplicates PO freight, restricts Fill Rate to Delivered, and sums RTO Value At Risk', () => {
  const rows = [
    // Multi-line PO with repeated Transport Charge (₹5000 repeated across 2 SKU lines, total tonnage 500 KG => ₹10/KG)
    {
      'PO Number': 'PO-1',
      Platform: 'Swiggy',
      City: 'Bangalore',
      Product: 'Oil 1L',
      Status: 'Delivered',
      'PO Qty': '100',
      'Delivered QTY': '90',
      'Rejected Qty': '10',
      Tonnage: "300 KG'S",
      'PO Value With Tax': '₹100,000',
      Transporter: 'Rivigo Courier',
      'Transport Charge': '₹5,000',
      'PO Released Date(MM-DD-YYYY)': '12-01-2026',
      'Appointment Date(MM-DD-YYYY)': '12-03-2026',
      'Actual Delivery Date(MM-DD-YYYY)': '12-05-2026',
      'PO Freshness': 'More than 30 days',
      'PO Aging': '35',
    },
    {
      'PO Number': 'PO-1',
      Platform: 'Swiggy',
      City: 'Bangalore',
      Product: 'Oil 5L',
      Status: 'Delivered',
      'PO Qty': '100',
      'Delivered QTY': '100',
      'Rejected Qty': '0',
      Tonnage: "200 KG'S",
      'PO Value With Tax': '₹100,000',
      Transporter: 'Rivigo Courier',
      'Transport Charge': '₹5,000',
      'PO Freshness': 'More than 30 days',
      'PO Aging': '35',
    },
    // Pending PO (Delivered QTY=0, Rejected Qty=0) must NOT inflate Fill Rate to 100%, and counts under PO Freshness
    {
      'PO Number': 'PO-2',
      Platform: 'Blinkit',
      City: 'Chennai',
      Product: 'Oil 1L',
      Status: 'Pending for Dispatch',
      'PO Qty': '500',
      'Delivered QTY': '0',
      'Rejected Qty': '0',
      Tonnage: '100 KG',
      'PO Freshness': 'New PO',
      'PO Aging': '1',
    },
    // RTO PO with capitalized 'RTO Value At Risk'
    {
      'PO Number': 'PO-3',
      Platform: 'Blinkit',
      City: 'Chennai',
      Product: 'Oil 1L',
      Status: 'RTO',
      'RTO Reason': 'Damage',
      'RTO Tonnage (MT)': '15 KG',
      'RTO Value At Risk': '12500',
      'PO Freshness': 'Less than 7 days PO',
      'PO Aging': '4',
    },
  ]

  const res = computeSupplyChainPerformance(rows, 'All')
  // 1. PO Freshness buckets populated (not all zeros)
  assert.equal(res.pocMap.Swiggy.aging['More than 30 days'], 1)
  assert.equal(res.pocMap.Blinkit.aging['New PO'], 1)
  assert.equal(resolvePoFreshnessBucket({ 'PO Aging': '65' }), 'More than 60 days')

  // 2. Transport charge counted ONCE per PO (₹5,000 / 500 KG = ₹10.00/KG)
  assert.equal(res.transportData.length, 1)
  assert.equal(res.transportData[0].charge, 5000)
  assert.equal(res.transportData[0].tonnage, 500)
  assert.equal(res.transportData[0].costPerKG, 10)
  assert.equal(res.overallCostPerKG, 10)

  // 3. Lead time accurately calculates booking=2d, delivery=2d
  assert.equal(res.overallBooking, 2)
  assert.equal(res.overallDelivery, 2)

  // 4 & 5. Fill rate computed on Delivered POs only: Oil 1L is 90/100=90%, Bangalore=190/200=95%, Chennai has no Delivered POs
  const oil1 = res.fillData.find(f => f.product === 'Oil 1L')
  assert.equal(oil1.avgFinal, 90)
  assert.equal(res.cityFillData.find(c => c.city === 'Chennai').avgFinal, null)
  assert.equal(res.overallFillRate, 95)

  // 6. RTO Value At Risk summed properly
  assert.equal(res.rtoData.length, 1)
  assert.equal(res.rtoData[0].value, 12500)
  assert.equal(res.rtoData[0].tonnage, 15)
})

test('computeWoWCityComparison parses mixed dates cleanly across current and previous windows', () => {
  const wow = computeWoWCityComparison([
    { 'DATE(MM-DD-YYYY)': '15/12/2026', Platform: 'Blinkit', City: 'Bangalore', 'PO Number': 'P1', 'PO Value With Tax': '10000', Tonnage: '50' },
    { 'DATE(MM-DD-YYYY)': '05/12/2026', Platform: 'Blinkit', City: 'Bangalore', 'PO Number': 'P0', 'PO Value With Tax': '5000', Tonnage: '25' },
  ], { dateFrom: '12-10-2026', dateTo: '12-16-2026', platformFilter: 'All' })
  assert.equal(wow.length, 1)
  assert.equal(wow[0].currOrders, 1)
  assert.equal(wow[0].prevOrders, 1)
  assert.equal(wow[0].currValue, 10000)
  assert.equal(wow[0].prevValue, 5000)
})
