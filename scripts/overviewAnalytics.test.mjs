import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOverviewAnalytics } from '../src/lib/overviewAnalytics.js'

test('buildOverviewAnalytics computes 8 KPIs (incl. ROAS & ACOS), 2D/WoW/MoM, D/W/M trends, P&L waterfall, Grow/Degrow & RCA', () => {
  const salesFeed = {
    sourceData: {
      sales: [
        // Current 2D (Dec 16-17)
        { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: "GEM'S GOLD Groundnut Oil 1L", city: 'Chennai', date: '2026-12-17', units: 60, orders: 50, grossValue: 18000, netSales: 15000, invoiceCost: 11000, purchaseCost: 9000 },
        { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: "GEM'S GOLD Groundnut Oil 1L", city: 'Chennai', date: '2026-12-16', units: 50, orders: 40, grossValue: 15000, netSales: 12500, invoiceCost: 9200, purchaseCost: 7500 },
        // Prev 2D (Dec 14-15)
        { platform: 'Swiggy Instamart', sku: 'IM:1', itemCode: '1', productName: "GEM'S GOLD Groundnut Oil 1L", city: 'Chennai', date: '2026-12-15', units: 40, orders: 35, grossValue: 12000, netSales: 10000, invoiceCost: 7300, purchaseCost: 6000 },
        // Blinkit drops WoW and has OOS
        { platform: 'Blinkit', sku: 'BL:1', itemCode: '2', productName: "GEM'S GOLD Pouch 1L", city: 'Bangalore', date: '2026-12-17', units: 10, orders: 10, grossValue: 3000, netSales: 2500, invoiceCost: 2100, purchaseCost: 1500 },
        { platform: 'Blinkit', sku: 'BL:1', itemCode: '2', productName: "GEM'S GOLD Pouch 1L", city: 'Bangalore', date: '2026-12-10', units: 40, orders: 40, grossValue: 12000, netSales: 10000, invoiceCost: 8400, purchaseCost: 6000 },
      ],
      inventory: [
        { platform: 'Blinkit', sku: 'BL:1', city: 'Bangalore', stockQty: 0 },
        { platform: 'Blinkit', sku: 'BL:1', city: 'Delhi', stockQty: 0 },
      ],
      ads: [],
      health: [],
    },
  }

  const extraData = {
    adsRows: [
      { platform: 'Swiggy Instamart', brand_name: "GEM'S GOLD", date: '2026-12-17', spend: 2000, ad_revenue: 16000, impressions: 4000, clicks: 80, orders: 44 },
      { platform: 'Swiggy Instamart', brand_name: 'GEM EDIBLE OILS PVT LIMITED', date: '2026-12-17', spend: 9000, ad_revenue: 18000, impressions: 15000, clicks: 90, orders: 40 },
      { platform: 'Blinkit', channel_label: 'Blinkit Vendor', date: '2026-12-17', spend: 1000, ad_revenue: 2000, impressions: 5000, clicks: 50, orders: 10 },
      { platform: 'Blinkit', channel_label: 'Blinkit Vendor', date: '2026-12-10', spend: 1000, ad_revenue: 5000, impressions: 5000, clicks: 50, orders: 25 },
    ],
    jiomart: { orders: [], costs: [] },
  }

  const ov = buildOverviewAnalytics({
    masterPoRows: [
      { 'PO Number': 'PO-1', Platform: 'Swiggy', 'Invoice Date (MM-DD-YYYY)': '12-17-2026', Status: 'Delivered', 'Invoice Value': '15000', 'Transport Charge': '1000' },
    ],
    salesFeed,
    extraData,
    globalPlatform: 'All',
    instamartBrand: "GEM'S GOLD",
    preset: '7d',
    trendGranularity: 'weekly',
  })

  assert.equal(ov.headlineKpis.length, 8)
  const net = ov.headlineKpis.find(k => k.id === 'net_sales')
  const roas = ov.headlineKpis.find(k => k.id === 'roas')
  const acos = ov.headlineKpis.find(k => k.id === 'acos')
  assert.equal(net.value, 40000) // 15000 + 12500 + 10000 + 2500
  // Merged GEM'S GOLD Instamart (2000 + 9000 spend, 16000 + 18000 rev) + Blinkit Vendor (1000 spend, 2000 rev) = 12000 spend, 36000 rev -> 3.00x ROAS, 33.33% ACOS
  assert.equal(Math.round(roas.value * 100) / 100, 3)
  assert.ok(Math.abs(acos.value - (12000 / 36000) * 100) < 0.01)

  // Time horizons & weekly buckets
  assert.ok(ov.timeComparisons.twoDay.netDeltaPct > 0)
  assert.ok(ov.trendSeries.length >= 2)

  // Waterfall consistency: Gross (48000) - Promos (8000) = Net (40000)
  const wfNet = ov.waterfall.find(w => w.id === 'net')
  const wfMargin = ov.waterfall.find(w => w.id === 'contribution')
  assert.equal(wfNet.value, 40000)
  assert.equal(wfMargin.value, 40000 - 24000 - 1000 - 12000)

  // Root cause catches Blinkit ROAS drop (5.00x -> 2.00x) and 100% stockout
  assert.ok(ov.rootCauses.some(r => r.platform === 'Blinkit' && r.category === 'Ads ROAS'))
  assert.ok(ov.rootCauses.some(r => r.platform === 'Blinkit' && r.category === 'Availability'))

  // Dual P&L (Invoice vs GEM/Production), Current Month Tonnage, and Platform GMV/Ads/ROAS/P&L
  assert.equal(ov.pnlSummary.invoiceCost, 29600) // 11000 + 9200 + 7300 + 2100
  assert.equal(ov.pnlSummary.invPnlPreAds, 40000 - 29600)
  assert.equal(ov.pnlSummary.invPnlPostAds, 40000 - 29600 - 12000)
  assert.equal(ov.pnlSummary.gemCost, 24000)
  assert.equal(ov.pnlSummary.gemPnlPreAds, 40000 - 24000)
  assert.equal(ov.pnlSummary.gemPnlPostAds, 40000 - 24000 - 12000)

  // Current month tonnage (Dec MTD includes Dec 10 + 15 + 16 + 17 = 200 1L units -> 200 * 0.91 = 182 KG)
  assert.equal(ov.currentMonthTonnage.month, '2026-12')
  assert.ok(Math.abs(ov.currentMonthTonnage.salesTonnageKg - 182) < 0.01)

  const swiggyRow = ov.platformGrowDegrow.find(p => p.id === 'Swiggy Instamart')
  assert.equal(swiggyRow.grossSales, 45000)
  assert.equal(swiggyRow.netSales, 37500)
  assert.equal(swiggyRow.adSpend, 11000)
  assert.ok(Math.abs(swiggyRow.roas - 34000 / 11000) < 0.01)
  assert.equal(swiggyRow.invPnlPostAds, 37500 - 27500 - 11000)
  assert.equal(swiggyRow.gemPnlPostAds, 37500 - 22500 - 11000)
  assert.ok(ov.waterfallInv.some(w => w.id === 'cogs' && w.value === -29600))
})
