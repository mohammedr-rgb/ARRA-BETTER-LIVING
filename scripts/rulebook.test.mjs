import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeAlignedWindows,
  summarizeWindowSlice,
  buildExecutiveRulebook,
  buildDataHealthAudit,
  buildUnifiedActionAlerts,
} from '../src/lib/rulebook.js'
import { runLocalSmartQuery } from '../src/lib/ai/dashboardTools.js'

test('ROAS trend uses attributed revenue and eligible daily spend', () => {
  const range = { from: '2026-12-01', to: '2026-12-02' }
  const adsRows = [
    { date: range.from, platform: 'Blinkit', spend: 100, adRevenue: 400 },
    { date: range.from, platform: 'Amazon', spend: 20, adRevenue: 0 },
    { date: range.to, platform: 'Blinkit', spend: 100, adRevenue: 0 },
  ]
  const { spark } = summarizeWindowSlice({ ...range, adsRows })
  assert.deepEqual(spark.roas.map(p => p.value), [4, null])
  assert.notDeepEqual(spark.roas, spark.mer)
  const mixed = summarizeWindowSlice({ ...range, adsRows: [...adsRows, {month:'2026-12',spend:200}] })
  assert.deepEqual(mixed.spark.roas, [])
})

test('computeAlignedWindows aligns yesterday, 7d, mtd, and 30d periods with equal day counts', () => {
  const wYest = computeAlignedWindows('2026-12-18', 'yesterday')
  assert.equal(wYest.current.from, wYest.current.to)
  assert.equal(wYest.previous.from, wYest.previous.to)
  assert.ok(wYest.previous.to < wYest.current.from)

  const w7 = computeAlignedWindows('2026-12-18', '7d')
  assert.equal(w7.current.from, '2026-12-12')
  assert.equal(w7.current.to, '2026-12-18')
  assert.equal(w7.previous.from, '2026-12-05')
  assert.equal(w7.previous.to, '2026-12-11')

  const wMtd = computeAlignedWindows('2026-12-18', 'mtd')
  assert.equal(wMtd.current.from, '2026-12-01')
  assert.equal(wMtd.current.to, '2026-12-18')
  assert.equal(wMtd.previous.from, '2026-11-01')
  assert.equal(wMtd.previous.to, '2026-11-18')
})

test('buildExecutiveRulebook computes 8 tiles, MER, deltas, channel chips, and estimated cost flags', () => {
  const salesFeed = {
    sourceData: {
      sales: [
        { platform: 'Swiggy Instamart', date: '2026-12-17', productName: 'Groundnut Oil 1L', units: 100, orders: 80, netSales: 20000, grossValue: 22000, purchaseCost: 11000 },
        { platform: 'Blinkit', date: '2026-12-18', productName: 'Sesame Oil 500ml', units: 50, orders: 40, netSales: 10000, grossValue: 11000, purchaseCost: null },
        { platform: 'Swiggy Instamart', date: '2026-12-10', productName: 'Groundnut Oil 1L', units: 90, orders: 70, netSales: 15000, grossValue: 16500, purchaseCost: 9000 },
      ],
      ads: [],
      health: [
        { source: { id: 'inv-im', kind: 'inventory', platform: 'Swiggy Instamart', tab: 'Insta-Inv' }, accepted: 10, latestDate: '2026-12-15' },
      ],
    },
  }
  const extraData = {
    adsRows: [
      { platform: 'Swiggy Instamart', date: '2026-12-17', spend: 3000, adRevenue: 12000 },
      { platform: 'Blinkit', date: '2026-12-18', spend: 2000, adRevenue: 8000 },
      { platform: 'Swiggy Instamart', date: '2026-12-10', spend: 3000, adRevenue: 9000 },
    ],
    jiomart: {
      orders: [
        { orderId: 'JM-1', orderDate: '18/12/2026', netSalesAmount: '1000', grossAmount: '1100', qty: '2', sku: 'SKU1', status: 'Delivered' },
      ],
      costs: [{ sku: 'SKU1', costPrice: '300' }],
    },
  }
  const masterPoRows = [
    { 'PO Number': 'PO-1', Platform: 'Swiggy', 'DATE(MM-DD-YYYY)': '12-17-2026', Status: 'Delivered', 'Invoice Value': '20000', 'Transport Charge': '1000' },
    { 'PO Number': 'PO-2', Platform: 'Blinkit', 'DATE(MM-DD-YYYY)': '12-18-2026', Status: 'RTO', 'Invoice Value': '10000', 'Transport Charge': '500' },
  ]

  const rb = buildExecutiveRulebook({
    masterPoRows,
    salesFeed,
    extraData,
    globalPlatform: 'All',
    preset: '7d',
  })

  assert.equal(rb.tiles.length, 8)
  const netTile = rb.tiles.find(t => t.id === 'net_sales')
  const merTile = rb.tiles.find(t => t.id === 'mer')
  const rtoTile = rb.tiles.find(t => t.id === 'rto_rate')
  const marginTile = rb.tiles.find(t => t.id === 'contribution_margin')

  assert.equal(netTile.value, 31000)
  assert.ok(netTile.channels.includes('SW'))
  assert.ok(netTile.channels.includes('BL'))
  assert.ok(netTile.channels.includes('JM'))
  assert.equal(Math.round(merTile.value * 100) / 100, 6.2)
  assert.equal(rtoTile.value, 50)
  // Missing cost on Blinkit 50 units (~33% of units) flags Contribution Margin as estimated
  assert.equal(marginTile.isEstimated, true)
  assert.equal(marginTile.value, 31000 - (11000 + 600) - 5000 - 1500)
})

test('buildDataHealthAudit flags lagging feeds and Ad-vs-Sales over-attribution', () => {
  const audit = buildDataHealthAudit({
    masterPoRows: [{ 'PO Number': 'PO-1', 'DATE(MM-DD-YYYY)': '12-18-2026' }],
    salesFeed: {
      sourceData: {
        sales: [
          { platform: 'Swiggy Instamart', date: '2026-12-18' },
          { platform: 'Amazon Vendor', date: '2026-12-14' },
        ],
        health: [],
      },
    },
    extraData: { adsRows: [{ platform: 'Swiggy Instamart', date: '2026-12-18', spend: 1000, adRevenue: 20000 }] },
    rulebook: {
      windows: { current: { label: '2026-12-12 .. 2026-12-18' } },
      current: { netSales: 10000, adRevenue: 20000, costCoveragePct: 80 },
    },
  })

  assert.ok(audit.laggingFeeds.some(f => f.label.includes('Amazon Vendor') && f.status === 'stale'))
  assert.ok(audit.discrepancies.some(d => d.id === 'ad_over_attribution'))
  assert.ok(audit.discrepancies.some(d => d.id === 'missing_cogs'))
  assert.equal(audit.overallStatus, 'warn')
})

test('buildUnifiedActionAlerts and runLocalSmartQuery expose audit_data_health and formula provenance', () => {
  const alerts = buildUnifiedActionAlerts({
    snapshot: {
      poSummary: { nearExpiryCount: 2 },
      qcommerce: { kpis: { stockoutRate: 15 }, skuPerformance: [] },
      ads: { waste: { zeroOrderSpend: 1200 } },
      pricing: { summary: { lossSkus: 4 } },
    },
    healthAudit: { laggingFeeds: [{ label: 'Ads', latestDate: '2026-12-14' }] },
  })
  assert.equal(alerts.length, 5)
  assert.equal(alerts[0].tab, 'dispatch')

  const res = runLocalSmartQuery('Audit data health & sheet lag', {
    masterPoRows: [],
    salesRows: [],
    dataHealth: { feedHealth: [], detailedAdsRows: [] },
  })
  assert.ok(res.usedTools.includes('audit_data_health'))
  assert.ok(res.provenance.length > 10)
  assert.match(res.markdown, /Data Health & Reconciliation Audit/)
})

test('buildExecutiveRulebook filters cleanly by platform, normalizes AMZ chip, and supports JioMart settlement dates', () => {
  const salesFeed = {
    sourceData: {
      sales: [
        { platform: 'Swiggy Instamart', date: '2026-12-18', units: 20, orders: 10, netSales: 5000, purchaseCost: 2500 },
        { platform: 'Amazon Vendor', date: '2026-12-18', units: 30, orders: 15, netSales: 9000, purchaseCost: 4500 },
      ],
      ads: [],
      health: [],
    },
  }
  const extraData = {
    adsRows: [
      { platform: 'Amazon', date: '2026-12-18', spend: 1000, adRevenue: 4000 },
      { platform: 'Swiggy Instamart', date: '2026-12-18', spend: 500, adRevenue: 2000 },
    ],
    jiomart: {
      orders: [{ orderId: 'JM-99', netSalesAmount: '2500', grossAmount: '2600', qty: '4', sku: 'S1', status: 'Delivered' }],
      payments: [{ orderItemId: 'JM-99', settlementDate: '18/12/2026' }],
      costs: [{ sku: 'S1', costPrice: '300' }],
    },
  }

  const amz = buildExecutiveRulebook({ salesFeed, extraData, globalPlatform: 'Amazon Vendor', preset: '7d' })
  assert.equal(amz.tiles.find(t => t.id === 'net_sales').value, 9000)
  assert.equal(amz.tiles.find(t => t.id === 'ad_spend').value, 1000)
  assert.deepEqual(amz.tiles.find(t => t.id === 'contribution_margin').channels, ['AMZ'])

  const jm = buildExecutiveRulebook({ salesFeed, extraData, globalPlatform: 'JioMart', preset: '7d' })
  assert.equal(jm.tiles.find(t => t.id === 'net_sales').value, 2500)
  assert.deepEqual(jm.tiles.find(t => t.id === 'net_sales').channels, ['JM'])
})
