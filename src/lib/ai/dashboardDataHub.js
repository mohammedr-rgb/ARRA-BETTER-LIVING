import adsConfig from '../../../config/adsConfig.json' with { type: 'json' }
import { loadAllAdsTabs } from '../ads/adsNormalize.js'
import {
  resolveAdsConfig,
  computeComparisonKPIs,
  buildPlatformBreakdown,
  buildCampaignBreakdown,
  buildKeywordBreakdown,
} from '../ads/adsMetrics.js'
import {
  classifyCampaign,
  classifyKeyword,
  deriveKeywordRecommendations,
  computeWastedSpendAndOpportunities,
  evaluateAdsAlerts,
  buildLastTwoPeriodsAdsComparison,
} from '../ads/adsInsights.js'
import { buildLogisticsAnalytics, summarizeLogisticsSlice } from '../logisticsService.js'
import { fetchPricingDetailsSheetData, buildPricingAnalytics } from '../pricingAnalytics.js'
import { buildOilDispatchSummary } from '../oilSummary.js'
import { calculateQCommerceDashboard } from '../v2/salesAnalytics.js'
import { loadJioMartConfig, getSpreadsheetId, JIOMART_DATASETS } from '../jiomartConfig.js'
import { normalizeRows as normalizeJioMartRows, calculateJioMartMetrics } from '../jiomartAnalytics.js'
import { num, uniqueByPO, sumPOField, calcFillRate, isClosedPOStatus, parseMMDDDate, parseCSVRaw, recordsToObjects } from '../utils.js'

async function fetchJioMartSnapshot() {
  try {
    const config = loadJioMartConfig()
    const spreadsheetId = getSpreadsheetId(config?.spreadsheetUrl)
    if (!spreadsheetId) return { orders: [], payments: [], costs: [], metrics: null, error: 'JioMart spreadsheet URL not configured' }

    const entries = await Promise.all(
      JIOMART_DATASETS.map(async ({ id }) => {
        const src = config.datasets?.[id]
        if (!src?.tab?.trim()) return [id, []]
        const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(src.tab.trim())}&t=${Date.now()}`
        const res = await fetch(url, { cache: 'no-store' })
        if (!res.ok) throw new Error(`${id} HTTP ${res.status}`)
        const text = await res.text()
        if (/^\s*<!doctype html/i.test(text) || /Sign in to continue/i.test(text)) {
          throw new Error(`${id} returned sign-in page`)
        }
        const grid = parseCSVRaw(text)
        const hIdx = Math.max(0, (Number(src.headerRow) || 1) - 1)
        const dIdx = Math.max(hIdx + 1, (Number(src.firstDataRow) || hIdx + 2) - 1)
        const raw = grid.length > hIdx ? recordsToObjects(grid[hIdx], grid.slice(dIdx)) : []
        const rows = normalizeJioMartRows(raw, src.mapping || {}).filter(row => Object.values(row).some(v => String(v ?? '').trim() !== ''))
        return [id, rows]
      }),
    )
    const map = Object.fromEntries(entries)
    const metrics = calculateJioMartMetrics({
      orders: map.orders || [],
      payments: map.payments || [],
      costs: map.costs || [],
    })
    return { ...map, metrics, error: '' }
  } catch (err) {
    return { orders: [], payments: [], costs: [], metrics: null, error: err?.message || 'JioMart load failed' }
  }
}

export async function fetchAllSupplementalSheets() {
  const [adsRes, pricingRes, jiomartRes] = await Promise.all([
    loadAllAdsTabs(adsConfig).catch(err => ({ rows: [], health: [], timestamp: '', error: err?.message || 'Ads load failed' })),
    fetchPricingDetailsSheetData().catch(err => ({ rows: [], error: err?.message || 'Pricing load failed' })),
    fetchJioMartSnapshot(),
  ])
  return {
    adsRows: adsRes?.rows || [],
    adsHealth: adsRes?.health || [],
    adsError: adsRes?.error || '',
    pricingRows: pricingRes?.rows || [],
    pricingError: pricingRes?.error || '',
    jiomart: jiomartRes,
    syncedAt: new Date().toISOString(),
  }
}

function summarizeMasterPos(masterPoRows = []) {
  const uniquePos = uniqueByPO(masterPoRows)
  const openPos = uniquePos.filter(r => !isClosedPOStatus(r['Status']))
  const deliveredPos = uniquePos.filter(r => String(r['Status'] || '').trim().toLowerCase() === 'delivered')
  const rtoPos = uniquePos.filter(r => String(r['Status'] || '').trim().toLowerCase() === 'rto')

  const today = new Date()
  const baseDate = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const nearExpiryPos = openPos
    .map(r => {
      const exp = parseMMDDDate(r['PO Expiry Date'] || r['PO Expiry(MM-DD-YYYY)'] || r['Expiry Date'] || r['Appointment Date(MM-DD-YYYY)'])
      const daysLeft = exp ? Math.round((exp - baseDate) / 86400000) : null
      return {
        poNumber: r['PO Number'] || '',
        platform: r['Platform'] || 'Unknown',
        city: r['City'] ?? r['City '] ?? r['CITY'] ?? '',
        status: r['Status'] || '',
        poValue: num(r['Invoice Value']) || num(r['PO Value']) || num(r['Landing Cost']),
        weightKg: num(r['Tonnage']) || num(r['Weight KG']),
        daysLeft,
      }
    })
    .filter(p => p.daysLeft != null && p.daysLeft <= 3)
    .sort((a, b) => a.daysLeft - b.daysLeft)

  const byPlatformMap = new Map()
  for (const r of uniquePos) {
    const plat = r['Platform'] || 'Unknown'
    const cur = byPlatformMap.get(plat) || { platform: plat, totalPos: 0, openPos: 0, deliveredPos: 0, totalValue: 0, totalWeightKg: 0 }
    cur.totalPos += 1
    if (!isClosedPOStatus(r['Status'])) cur.openPos += 1
    if (String(r['Status'] || '').trim().toLowerCase() === 'delivered') cur.deliveredPos += 1
    cur.totalValue += num(r['Invoice Value']) || num(r['PO Value']) || num(r['Landing Cost'])
    cur.totalWeightKg += num(r['Tonnage']) || num(r['Weight KG'])
    byPlatformMap.set(plat, cur)
  }

  return {
    totalRows: masterPoRows.length,
    uniquePoCount: uniquePos.length,
    openPoCount: openPos.length,
    deliveredCount: deliveredPos.length,
    rtoCount: rtoPos.length,
    fillRatePct: calcFillRate(masterPoRows),
    totalInvoiceValue: sumPOField(uniquePos, 'Invoice Value'),
    totalTonnageKg: sumPOField(uniquePos, 'Tonnage'),
    nearExpiryCount: nearExpiryPos.length,
    nearExpirySample: nearExpiryPos.slice(0, 15),
    byPlatform: [...byPlatformMap.values()].sort((a, b) => b.totalValue - a.totalValue),
  }
}

export function buildDashboardSnapshot({ masterPoRows = [], salesFeed = null, extraData = null, globalPlatform = 'All' } = {}) {
  const sourceData = salesFeed?.sourceData || {}
  const aliases = salesFeed?.config?.platformAliases || {}
  const salesRows = sourceData.sales || []
  const inventoryRows = sourceData.inventory || []
  const competitorRows = sourceData.competitors || []
  const parityRows = sourceData.parity || []
  const salesAdsRows = sourceData.ads || []

  const poSummary = summarizeMasterPos(masterPoRows)
  const oilSummary = buildOilDispatchSummary(masterPoRows)

  const qcommerce = salesRows.length || inventoryRows.length
    ? calculateQCommerceDashboard({
      sales: salesRows,
      inventory: inventoryRows,
      competitors: competitorRows,
      parity: parityRows,
      ads: salesAdsRows,
      masterPoRows,
      aliases,
      platform: 'All',
    })
    : null

  const detailedAdsRows = extraData?.adsRows || []
  const adsCfg = resolveAdsConfig(adsConfig)
  let adsSnapshot = null
  if (detailedAdsRows.length > 0) {
    const kpiData = computeComparisonKPIs(detailedAdsRows, { accountType: 'All' })
    const platforms = buildPlatformBreakdown(detailedAdsRows)
    const campaigns = buildCampaignBreakdown(detailedAdsRows).map(c => ({ ...c, ...classifyCampaign(c, adsCfg) }))
    const keywords = buildKeywordBreakdown(detailedAdsRows).map(k => ({ ...k, ...classifyKeyword(k, adsCfg) }))
    const keywordRecs = deriveKeywordRecommendations(keywords, adsCfg)
    const waste = computeWastedSpendAndOpportunities(campaigns, keywords, platforms, adsCfg)
    const alerts = evaluateAdsAlerts(kpiData.cmpCurrent, kpiData.cmpPrev, campaigns, keywords, adsCfg.alerts, adsCfg)
    const twoPeriods = buildLastTwoPeriodsAdsComparison(detailedAdsRows, { accountType: 'All' }, adsCfg)
    adsSnapshot = {
      cfg: adsCfg,
      rowCount: detailedAdsRows.length,
      kpis: kpiData.active,
      previous: kpiData.cmpPrev,
      deltas: kpiData.deltas,
      platforms,
      campaigns,
      keywords,
      keywordRecs,
      waste,
      alerts,
      twoPeriods,
    }
  }

  const logistics = masterPoRows.length
    ? buildLogisticsAnalytics({ rawPoRows: masterPoRows, salesRows, adsRows: salesAdsRows, aliases })
    : null
  const logisticsSummary = logistics
    ? summarizeLogisticsSlice({
      shipments: logistics.shipments,
      salesByPlat: logistics.salesByPlat,
      adsByPlat: logistics.adsByPlat,
      salesByMonthPlat: logistics.salesByMonthPlat,
      adsByMonthPlat: logistics.adsByMonthPlat,
      selectedMonth: 'All',
      benchmarks: logistics.benchmarks,
    })
    : null

  const pricingRows = extraData?.pricingRows || []
  const pricing = pricingRows.length
    ? buildPricingAnalytics({
      pricingRows,
      salesRows,
      adsRows: salesAdsRows,
      inventoryRows,
      masterPoRows,
      aliases,
      logisticsData: logistics,
    })
    : null

  const dataHealth = {
    masterPoRows: masterPoRows.length,
    salesRows: salesRows.length,
    inventoryRows: inventoryRows.length,
    competitorRows: competitorRows.length,
    adsDetailedRows: detailedAdsRows.length,
    adsSalesFeedRows: salesAdsRows.length,
    pricingSkus: pricingRows.length,
    jiomartOrders: extraData?.jiomart?.orders?.length || 0,
    adsError: extraData?.adsError || '',
    pricingError: extraData?.pricingError || '',
    jiomartError: extraData?.jiomart?.error || '',
    syncedAt: extraData?.syncedAt || null,
  }

  return {
    globalPlatform,
    masterPoRows,
    poSummary,
    oilSummary,
    salesRows,
    inventoryRows,
    qcommerce,
    ads: adsSnapshot,
    logistics,
    logisticsSummary,
    pricing,
    jiomart: extraData?.jiomart || null,
    dataHealth,
  }
}
