import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDashboardSnapshot } from '../src/lib/ai/dashboardDataHub.js'
import { executeDashboardTool, runLocalSmartQuery } from '../src/lib/ai/dashboardTools.js'
import { runGeminiDashboardAgent } from '../src/lib/ai/geminiAgent.js'

const sampleMasterPos = [
  {
    'PO Number': 'PO-771234',
    Platform: 'Swiggy Instamart',
    City: 'Coimbatore',
    State: 'Tamil Nadu',
    Status: 'Pending for Dispatch',
    'PO Date(MM-DD-YYYY)': '12-10-2026',
    'Appointment Date(MM-DD-YYYY)': '12-16-2026',
    'PO Qty': '40',
    'Delivered QTY': '0',
    Tonnage: '650',
    'Invoice Value': '82000',
    SKU: 'Gems Gold Groundnut Oil 1L',
  },
  {
    'PO Number': 'PO-771001',
    Platform: 'Blinkit',
    City: 'Chennai',
    State: 'Tamil Nadu',
    Status: 'Delivered',
    'PO Date(MM-DD-YYYY)': '12-05-2026',
    'Delivered QTY': '100',
    'PO Qty': '100',
    Tonnage: '910',
    'Invoice Value': '140000',
    'Transport Charge': '4550',
    Transporter: 'CXL Logistics',
    SKU: 'AARA Cold Pressed Sunflower Oil 1L',
  },
]

const sampleSalesFeed = {
  config: { platformAliases: {} },
  sourceData: {
    sales: [
      {
        platform: 'Blinkit',
        salesChannel: 'Blinkit Vendor',
        date: '2026-12-13',
        month: '2026-12',
        sku: 'SKU-1',
        canonicalName: 'Gem Gold Groundnut Oil 1L',
        productName: 'Gem Gold Groundnut Oil 1L',
        city: 'Chennai',
        units: 20,
        grossValue: 5600,
        netSales: 4000,
        invoiceCostTotal: 3200,
      },
      {
        platform: 'Blinkit',
        salesChannel: 'Blinkit Vendor',
        date: '2026-12-14',
        month: '2026-12',
        sku: 'SKU-1',
        canonicalName: 'Gem Gold Groundnut Oil 1L',
        productName: 'Gem Gold Groundnut Oil 1L',
        city: 'Chennai',
        units: 10,
        grossValue: 2800,
        netSales: 1900,
        invoiceCostTotal: 1600,
      },
    ],
    inventory: [
      {
        platform: 'Blinkit',
        sku: 'SKU-1',
        canonicalName: 'Gem Gold Groundnut Oil 1L',
        productName: 'Gem Gold Groundnut Oil 1L',
        city: 'Chennai',
        stockQty: 0,
        nodes: 4,
        oosNodes: 2,
      },
    ],
    competitors: [],
    parity: [],
    ads: [],
  },
}

const sampleExtra = {
  adsRows: [
    {
      date: '2026-12-14',
      month: '2026-12',
      granularity: 'day',
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      ad_type: 'PRODUCT_LISTING',
      campaign_name: 'Oil_product booster_c2',
      keyword_search_term: 'groundnut oil',
      match_type: 'EXACT',
      impressions: 2400,
      add_to_carts: 8,
      spend: 750,
      ad_revenue: 1500,
      units: 3,
    },
    {
      date: '2026-12-14',
      month: '2026-12',
      granularity: 'day',
      platform: 'Blinkit',
      account_type: 'Vendor',
      channel_label: 'Blinkit Vendor',
      ad_type: 'PRODUCT_LISTING',
      campaign_name: 'GN_Winner_Exact',
      keyword_search_term: 'cold pressed groundnut oil',
      match_type: 'EXACT',
      impressions: 1200,
      add_to_carts: 20,
      spend: 400,
      ad_revenue: 2800,
      units: 7,
    },
  ],
  pricingRows: [
    {
      salesPlatform: 'Blinkit',
      displayPlatform: 'Blinkit',
      skuCode: 'SKU-1',
      productName: 'Gem Gold Groundnut Oil 1L',
      mrp: 320,
      invoiceCost: 190,
      productionCost: 170,
      sellingPrice: 220,
      compMinPrice: 235,
      compMinBrand: 'BrandX',
      compMedianPrice: 245,
      compMaxPrice: 260,
    },
  ],
  jiomart: {
    orders: [{ orderId: 'JM-1' }],
    metrics: { totalOrders: 1, gmv: 250000, netSales: 210000, delivered: 1 },
  },
  syncedAt: '2026-12-15T09:00:00.000Z',
}

test('buildDashboardSnapshot and executeDashboardTool query all cross-tab slices accurately', () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })

  const ov = executeDashboardTool('get_executive_overview', {}, snap)
  assert.equal(ov.masterPOs.uniquePOs, 2)
  assert.equal(ov.masterPOs.openPOs, 1)
  assert.equal(ov.qcommerceSales.netRevenue, 5900)
  assert.equal(ov.adsModule.totalSpend, 1150)
  assert.equal(ov.pricing.skuCount, 1)

  const poLookup = executeDashboardTool('query_orders_dispatch_po', { poNumber: 'PO-771234', oilSummary: true }, snap)
  assert.equal(poLookup.matchedPOs.length, 1)
  assert.equal(poLookup.matchedPOs[0].city, 'Coimbatore')
  assert.ok(poLookup.oilDispatchSummary.rows.some(r => r.oilCategory === 'Groundnut Oil'))

  const adsRes = executeDashboardTool('query_ads_and_keywords', { platform: 'Blinkit' }, snap)
  assert.equal(adsRes.keywordSummary.totalKeywords, 2)
  assert.equal(adsRes.keywordSummary.roasFixes[0].campaignName, 'Oil_product booster_c2')

  const pricingRes = executeDashboardTool('query_pricing_margins', {}, snap)
  assert.equal(pricingRes.skus[0].productName, 'Gem Gold Groundnut Oil 1L')
})

test('runLocalSmartQuery answers PO, 2-day drop, ads/keywords, pricing, and logistics queries without API key', () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })

  const poAnswer = runLocalSmartQuery('Check status of PO-771234', snap)
  assert.ok(poAnswer.markdown.includes('PO-771234'))
  assert.ok(poAnswer.markdown.includes('Coimbatore'))
  assert.ok(poAnswer.actions.some(a => a.type === 'po' && a.poNumber === 'PO-771234'))

  const dropAnswer = runLocalSmartQuery('Why did Q-Commerce sales drop in last 2 days?', snap)
  assert.ok(dropAnswer.markdown.includes('Last 2 Days Performance'))
  assert.ok(dropAnswer.usedTools.includes('query_sales_and_drop'))

  const adsAnswer = runLocalSmartQuery('Show Blinkit keywords wasting ad spend', snap)
  assert.ok(adsAnswer.markdown.includes('Oil_product booster_c2'))
  assert.ok(adsAnswer.actions.some(a => a.tab === 'ads'))

  const pricingAnswer = runLocalSmartQuery('Which SKUs need MRP revision and loss fix?', snap)
  assert.ok(pricingAnswer.markdown.includes('Gem Gold Groundnut Oil 1L'))
})

test('runGeminiDashboardAgent executes function calling roundtrip cleanly with mock fetch', async () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })

  let callCount = 0
  const mockFetch = async (_url, init) => {
    callCount += 1
    const body = JSON.parse(init.body)
    if (callCount === 1) {
      assert.equal(body.tools[0].functionDeclarations.length, 9)
      assert.ok(body.tools[0].functionDeclarations.some(d => d.name === 'audit_data_health'))
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ functionCall: { name: 'query_ads_and_keywords', args: { platform: 'Blinkit' } } }],
              },
            },
          ],
        }),
      }
    }
    const lastTurn = body.contents[body.contents.length - 1]
    assert.equal(lastTurn.parts[0].functionResponse.name, 'query_ads_and_keywords')
    assert.equal(lastTurn.parts[0].functionResponse.response.content.kpis.spend, 1150)
    return {
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: 'Blinkit total ad spend is ₹1,150 across 2 keywords.' }],
            },
          },
        ],
      }),
    }
  }

  const res = await runGeminiDashboardAgent({
    question: 'What is our Blinkit ad spend?',
    snapshot: snap,
    apiKey: 'fake-key-for-test',
    fetchImpl: mockFetch,
  })

  assert.equal(callCount, 2)
  assert.equal(res.mode, 'gemini')
  assert.deepEqual(res.usedTools, ['query_ads_and_keywords'])
  assert.ok(res.markdown.includes('₹1,150'))
  assert.ok(res.actions.some(a => a.tab === 'ads'))
})

test('runGeminiDashboardAgent auto-switches when a Gemini model is deprecated for new users', async () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })

  const urlsCalled = []
  const mockFetch = async (url) => {
    urlsCalled.push(url)
    if (urlsCalled.length === 1) {
      return {
        ok: false,
        status: 404,
        json: async () => ({
          error: {
            message: 'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.',
          },
        }),
      }
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Recovered on Gemini 3.5 Flash-Lite.' }] } }],
      }),
    }
  }

  const res = await runGeminiDashboardAgent({
    question: 'Summary please',
    snapshot: snap,
    apiKey: 'fake-key',
    model: 'gemini-2.5-flash',
    fetchImpl: mockFetch,
  })

  assert.equal(urlsCalled.length, 2)
  assert.ok(urlsCalled[1].includes('gemini-3.5-flash-lite'))
  assert.equal(res.modelUsed, 'gemini-3.5-flash-lite')
  assert.equal(res.markdown, 'Recovered on Gemini 3.5 Flash-Lite.')
})

test('runLocalSmartQuery and query_orders_dispatch_po answer month tonnage queries instantly', () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })
  assert.ok(snap.poSummary.byMonth.some(m => m.monthKey === '2026-12' && m.totalTonnageKg === 1560))

  const decAnswer = runLocalSmartQuery('need tonnage details for dec', snap)
  assert.ok(decAnswer.usedTools.includes('query_orders_dispatch_po'))
  assert.ok(decAnswer.markdown.includes('DEC'))
  assert.ok(decAnswer.markdown.includes('1,560 KG'))
  assert.ok(decAnswer.markdown.includes('Groundnut Oil'))

  const cityAnswer = runLocalSmartQuery('mention the top selling cities on blink it for december month', snap)
  assert.ok(cityAnswer.usedTools.includes('query_sales_and_drop'))
  assert.ok(cityAnswer.markdown.includes('Blinkit'))
  assert.ok(cityAnswer.markdown.includes('Chennai'))
  assert.ok(cityAnswer.markdown.includes('5,900'))
})

test('runGeminiDashboardAgent omits unsupported thinkingConfig and recovers from HTTP 400 Invalid argument', async () => {
  const snap = buildDashboardSnapshot({
    masterPoRows: sampleMasterPos,
    salesFeed: sampleSalesFeed,
    extraData: sampleExtra,
  })
  const payloads = []
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body)
    payloads.push(body)
    assert.equal(body.generationConfig.thinkingConfig, undefined)
    if (payloads.length === 1) {
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'Request contains an invalid argument.' } }),
      }
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Top city on Blinkit in Dec is Chennai (₹5,900).' }] } }],
      }),
    }
  }

  const res = await runGeminiDashboardAgent({
    question: 'Top selling cities on Blinkit for December?',
    history: [{ role: 'assistant', text: 'Prior answer' }],
    snapshot: snap,
    apiKey: 'fake-key',
    fetchImpl: mockFetch,
  })

  assert.equal(payloads.length, 2)
  assert.equal(payloads[1].contents.length, 1)
  assert.ok(res.markdown.includes('Chennai'))
})
