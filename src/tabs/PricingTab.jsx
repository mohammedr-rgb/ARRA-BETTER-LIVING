import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer, Legend,
} from 'recharts'
import {
  PRICING_SPREADSHEET_ID,
  PRICING_DETAILS_GID,
  PRICING_DETAILS_TAB,
  fetchPricingDetailsSheetData,
  buildPricingAnalytics,
  buildPricingExportData,
} from '../lib/pricingAnalytics'
import { downloadCSV, downloadMultiSheetXLSX } from '../lib/utils'
import { classifyOilCategory } from '../lib/oilSummary'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { StatCard, ChartEmpty, ProfileSection } from '../components/ui'
import { DataTable } from '../components/DataTable'

const PRIORITY_COLORS = {
  'Action: Margin Loss': '#f87171',
  'Revise Price / MRP': '#facc15',
  'Push Offers (Overstock)': '#c084fc',
  'Focus: Sales Drop': '#fb923c',
  Healthy: '#4ade80',
}

const currency = v => (v == null || !Number.isFinite(v))
  ? '—'
  : `₹${Math.round(v).toLocaleString('en-IN')}`

const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  padding: '8px 12px',
  color: '#f1f5f9',
  fontSize: 13,
}

export default function PricingTab({ data = [], allData = [], globalPlatform = 'All', onRefresh, isRefreshing = false }) {
  const feed = useSalesFeed()
  const salesRows = feed?.sourceData?.sales || []
  const adsRows = feed?.sourceData?.ads || []
  const inventoryRows = feed?.sourceData?.inventory || []
  const aliases = feed?.config?.platformAliases || {}
  const masterPoRows = allData?.length ? allData : data

  const [pricingRows, setPricingRows] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [isLiveSync, setIsLiveSync] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [lastSynced, setLastSynced] = useState('')

  // Filters & Simulator Target Margin
  const [selectedPlatform, setSelectedPlatform] = useState('All')
  const [selectedAction, setSelectedAction] = useState('All')
  const [selectedOil, setSelectedOil] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')
  const [targetMarginPct, setTargetMarginPct] = useState(10)
  const [compCapMode, setCompCapMode] = useState('lowest')

  useEffect(() => {
    if (!globalPlatform || globalPlatform === 'All') {
      setSelectedPlatform('All')
    } else if (globalPlatform.toLowerCase().includes('swiggy')) {
      setSelectedPlatform('All Swiggy')
    } else if (globalPlatform.toLowerCase().includes('amazon')) {
      setSelectedPlatform('All Amazon')
    } else {
      setSelectedPlatform(globalPlatform)
    }
  }, [globalPlatform])

  const loadLivePricing = useCallback(async () => {
    setIsLoading(true)
    setSyncError('')
    const res = await fetchPricingDetailsSheetData()
    if (res.success) {
      setPricingRows(res.rows)
      setIsLiveSync(true)
      setLastSynced(res.timestamp)
    } else {
      setIsLiveSync(false)
      setSyncError(res.error || 'Could not load Pricing Details sheet')
    }
    setIsLoading(false)
  }, [])

  useEffect(() => {
    loadLivePricing()
  }, [loadLivePricing])

  const analytics = useMemo(() => buildPricingAnalytics({
    pricingRows,
    salesRows,
    adsRows,
    inventoryRows,
    masterPoRows,
    aliases,
    targetMarginPct,
    compCapMode,
  }), [pricingRows, salesRows, adsRows, inventoryRows, masterPoRows, aliases, targetMarginPct, compCapMode])

  const platformOptions = useMemo(() => {
    const raw = [...new Set(analytics.rows.map(r => r.displayPlatform).filter(Boolean))]
    return ['All', 'All Swiggy', 'All Amazon', ...raw]
  }, [analytics.rows])

  const oilOptions = useMemo(
    () => ['All', ...[...new Set(analytics.rows.map(r => classifyOilCategory(r.productName)))].sort()],
    [analytics.rows],
  )

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return analytics.rows.filter(r => {
      if (selectedPlatform === 'All Swiggy') {
        if (!r.displayPlatform.toLowerCase().includes('swiggy')) return false
      } else if (selectedPlatform === 'All Amazon') {
        if (!r.displayPlatform.toLowerCase().includes('amazon')) return false
      } else if (selectedPlatform !== 'All' && r.displayPlatform !== selectedPlatform) {
        return false
      }
      if (selectedAction !== 'All' && r.priorityFlag !== selectedAction) return false
      if (selectedOil !== 'All' && classifyOilCategory(r.productName) !== selectedOil) return false
      if (q) {
        const compNames = r.competitors.map(c => c.brand).join(' ')
        const hay = `${r.skuCode} ${r.productName} ${r.displayPlatform} ${compNames} ${r.offerAction} ${r.priceAction} ${r.mrpAction}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [analytics.rows, selectedPlatform, selectedAction, selectedOil, searchQuery])

  // Action flag distribution counts (from platform/oil-scoped rows before action filter)
  const actionCounts = useMemo(() => {
    const map = new Map()
    for (const r of analytics.rows) {
      map.set(r.priorityFlag, (map.get(r.priorityFlag) || 0) + 1)
    }
    return [...map.entries()].map(([flag, count]) => ({ flag, count, color: PRIORITY_COLORS[flag] || '#94a3b8' }))
  }, [analytics.rows])

  // Chart: Unit Cost Stack vs Invoice & Selling Price averaged by Platform
  const platformEconomicsChart = useMemo(() => {
    const byPlat = new Map()
    for (const r of filteredRows) {
      if (r.productionCost == null || r.sellingPrice == null) continue
      const k = r.displayPlatform
      const cur = byPlat.get(k) || { platform: k, count: 0, prod: 0, overheads: 0, totalCost: 0, real: 0, sell: 0 }
      cur.count++
      cur.prod += r.productionCost
      cur.overheads += r.logisticsCostPerUnit + r.adsCostPerUnit + r.officeExpensePerUnit + r.returnLogisticsPerUnit
      cur.totalCost += r.totalCostPerUnit
      cur.real += r.currentRealizationPerUnit
      cur.sell += r.sellingPrice
      byPlat.set(k, cur)
    }
    return [...byPlat.values()].map(x => ({
      platform: x.platform.replace('OutSide TN', 'Outside TN'),
      'Prod Cost': Math.round(x.prod / x.count),
      'Log + ₹20 Fixed': Math.round(x.overheads / x.count),
      'Net Realization': Math.round(x.real / x.count),
      'Suggested Sell/ASP': Math.round(
        filteredRows.filter(r => r.displayPlatform === x.platform).reduce((a, r) => a + (r.suggestedSellingPrice ?? r.sellingPrice ?? 0), 0) / x.count,
      ),
    }))
  }, [filteredRows])

  const filteredSummary = useMemo(() => {
    const rows = filteredRows
    const lossSkus = rows.filter(r => r.netUnitProfit < 0).length
    const nlcOrInvRevs = rows.filter(r => r.channelMode !== 'amazon' && r.suggestedInvoiceCost != null && r.invoiceCost != null && Math.abs(r.suggestedInvoiceCost - r.invoiceCost) > 1).length
    const aspRevs = rows.filter(r => r.channelMode === 'amazon' && r.suggestedAsp != null && r.sellingPrice != null && Math.abs(r.suggestedAsp - r.sellingPrice) > 2).length
    const mrpRevs = rows.filter(r => r.suggestedMrp != null && r.mrp != null && r.suggestedMrp !== r.mrp).length
    const total3mNet = rows.reduce((a, r) => a + r.net90d, 0)
    const total3mUnits = rows.reduce((a, r) => a + r.units90d, 0)
    const totalHoldQty = rows.reduce((a, r) => a + (r.stockHoldQty || 0), 0)
    const totalHoldVal = rows.reduce((a, r) => a + (r.stockHoldValue || 0), 0)
    const overstocked = rows.filter(r => r.doiDays != null && r.doiDays > 45).length
    const avgLogPerUnit = rows.length ? rows.reduce((a, r) => a + r.logisticsCostPerUnit, 0) / rows.length : 0
    const avgAdsPerUnit = rows.length ? rows.reduce((a, r) => a + r.adsCostPerUnit, 0) / rows.length : 0
    const avgTotalCost = rows.length ? rows.reduce((a, r) => a + r.totalCostPerUnit, 0) / rows.length : 0
    const marginPcts = rows.map(r => r.netMarginPct).filter(v => v != null)
    const avgMargin = marginPcts.length ? marginPcts.reduce((a, b) => a + b, 0) / marginPcts.length : null
    const projPcts = rows.map(r => r.projectedMarginPct).filter(v => v != null)
    const avgProjMargin = projPcts.length ? projPcts.reduce((a, b) => a + b, 0) / projPcts.length : null
    return {
      lossSkus, nlcOrInvRevs, aspRevs, mrpRevs, total3mNet, total3mUnits, totalHoldQty, totalHoldVal, overstocked, avgLogPerUnit, avgAdsPerUnit, avgTotalCost, avgMargin, avgProjMargin,
    }
  }, [filteredRows])

  const columns = [
    {
      key: 'productName',
      label: 'SKU & Platform',
      maxWidth: 230,
      accessor: r => r.productName,
      render: r => (
        <div style={{ whiteSpace: 'normal', minWidth: 195, maxWidth: 230 }}>
          <div style={{ fontWeight: 700, color: '#f1f5f9', fontSize: 12, lineHeight: 1.3 }}>{r.productName}</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 3, alignItems: 'center' }}>
            <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 6, background: 'rgba(56,189,248,0.16)', color: '#38bdf8', fontWeight: 700 }}>
              {r.displayPlatform}
            </span>
            <span style={{ fontSize: 10, color: '#64748b', fontFamily: 'monospace' }}>{r.skuCode || '—'}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'mrp',
      label: 'Current MRP',
      align: 'right',
      accessor: r => r.mrp ?? 0,
      exportAccessor: r => r.mrp ?? '',
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#e2e8f0' }}>{currency(r.mrp)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.currentMrpDiscountPct != null ? `${r.currentMrpDiscountPct.toFixed(0)}% off` : '—'}
          </div>
        </div>
      ),
    },
    {
      key: 'invoiceCost',
      label: 'Invoice / NLC',
      align: 'right',
      accessor: r => r.invoiceCost ?? 0,
      exportAccessor: r => r.invoiceCost ?? '',
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#cbd5e1' }}>{currency(r.invoiceCost)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.channelMode === 'amazon' ? `Payout ${currency(r.currentRealizationPerUnit)}` : (r.channelMode === 'instamart' ? 'Current NLC' : 'B2B Invoice')}
          </div>
        </div>
      ),
    },
    {
      key: 'sellingPrice',
      label: 'Current Sell (ASP)',
      align: 'right',
      accessor: r => r.sellingPrice ?? 0,
      exportAccessor: r => r.sellingPrice ?? '',
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#38bdf8' }}>{currency(r.sellingPrice)}</div>
          <div style={{ fontSize: 10, color: '#94a3b8' }}>
            {r.channelMode === 'amazon'
              ? '28% + ₹5 ded'
              : (r.invoiceCost ? `+12% = ${currency(r.currentExpectedSelling)}` : 'Portal Sell')}
          </div>
        </div>
      ),
    },
    {
      key: 'productionCost',
      label: 'Prod Cost',
      align: 'right',
      accessor: r => r.productionCost ?? 0,
      exportAccessor: r => r.productionCost ?? '',
      render: r => <span style={{ fontWeight: 700, color: '#f1f5f9' }}>{currency(r.productionCost)}</span>,
    },
    {
      key: 'adsCostPerUnit',
      label: 'Ads / u',
      align: 'right',
      accessor: r => r.adsCostPerUnit,
      exportAccessor: r => r.adsCostPerUnit,
      render: r => (
        <div>
          <div style={{ color: '#fbbf24', fontWeight: 600 }}>₹{r.adsCostPerUnit}</div>
          <div style={{ fontSize: 9, color: '#64748b' }}>Flat</div>
        </div>
      ),
    },
    {
      key: 'logisticsCostPerUnit',
      label: 'Logs / u',
      align: 'right',
      accessor: r => r.logisticsCostPerUnit,
      exportAccessor: r => Number(r.logisticsCostPerUnit.toFixed(2)),
      render: r => (
        <div>
          <div style={{ color: '#fb923c', fontWeight: 600 }}>₹{r.logisticsCostPerUnit.toFixed(1)}</div>
          <div style={{ fontSize: 9, color: '#64748b' }}>{r.kgPerUnit.toFixed(2)}kg</div>
        </div>
      ),
    },
    {
      key: 'officeExpensePerUnit',
      label: 'Office / u',
      align: 'right',
      accessor: r => r.officeExpensePerUnit,
      exportAccessor: r => r.officeExpensePerUnit,
      render: r => <span style={{ color: '#94a3b8' }}>₹{r.officeExpensePerUnit}</span>,
    },
    {
      key: 'returnLogisticsPerUnit',
      label: 'Return Log / u',
      align: 'right',
      accessor: r => r.returnLogisticsPerUnit,
      exportAccessor: r => r.returnLogisticsPerUnit,
      render: r => <span style={{ color: '#94a3b8' }}>₹{r.returnLogisticsPerUnit}</span>,
    },
    {
      key: 'totalCostPerUnit',
      label: 'Total Cost / u',
      align: 'right',
      accessor: r => Math.round(r.totalCostPerUnit),
      exportAccessor: r => Math.round(r.totalCostPerUnit),
      render: r => (
        <div>
          <div style={{ fontWeight: 800, color: '#f8fafc' }}>{currency(r.totalCostPerUnit)}</div>
          <div style={{ fontSize: 9, color: '#64748b' }}>Break-even</div>
        </div>
      ),
    },
    {
      key: 'netUnitProfit',
      label: 'Current P&L / u',
      align: 'right',
      accessor: r => Math.round(r.netUnitProfit),
      exportAccessor: r => Math.round(r.netUnitProfit),
      render: r => {
        const pos = r.netUnitProfit >= 0
        const color = pos ? '#4ade80' : '#f87171'
        return (
          <div>
            <div style={{ fontWeight: 800, color }}>{pos ? '+' : ''}{currency(r.netUnitProfit)}/u</div>
            <div style={{ fontSize: 10, color: pos ? '#94a3b8' : '#fca5a5' }}>
              {r.netMarginPct != null ? `${r.netMarginPct.toFixed(1)}% net` : '—'}
            </div>
          </div>
        )
      },
    },
    {
      key: 'compLowestPrice',
      label: 'Comp Current Sell',
      maxWidth: 205,
      accessor: r => r.compLowestPrice ?? 99999,
      exportAccessor: r => r.compLowestPrice ?? '',
      render: r => {
        if (!r.compCount) return <span style={{ color: '#64748b', fontSize: 11 }}>No comp mapped</span>
        const undercut = r.sellingPrice != null && r.compLowestPrice < r.sellingPrice
        return (
          <div style={{ whiteSpace: 'normal', maxWidth: 195, fontSize: 11 }}>
            <div style={{ fontWeight: 700, color: undercut ? '#fb923c' : '#4ade80' }}>
              Min: {r.compLowestBrand} {currency(r.compLowestPrice)}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8' }} title={r.competitors.map(c => `${c.brand}: ₹${c.price}`).join(', ')}>
              Med {currency(r.compMedianPrice)} · Max {currency(r.compHighestPrice)} ({r.compCount})
            </div>
          </div>
        )
      },
    },
    {
      key: 'suggestedBillingCost',
      label: 'Sugg NLC / Inv',
      align: 'right',
      accessor: r => (r.channelMode === 'instamart' ? r.suggestedNlc : r.suggestedInvoiceCost) ?? 0,
      exportAccessor: r => (r.channelMode === 'instamart' ? r.suggestedNlc : r.channelMode === 'amazon' ? r.suggestedNlc : r.suggestedInvoiceCost) ?? '',
      render: r => {
        const val = r.channelMode === 'amazon' ? r.suggestedNlc : (r.channelMode === 'instamart' ? r.suggestedNlc : r.suggestedInvoiceCost)
        const base = r.channelMode === 'amazon' ? r.currentRealizationPerUnit : r.invoiceCost
        const diff = val != null && base != null ? val - base : 0
        const tag = r.channelMode === 'instamart' ? 'NLC' : r.channelMode === 'blinkit' ? 'Inv' : 'Payout'
        const changed = Math.abs(diff) > 1
        return (
          <div>
            <div style={{ fontWeight: 800, color: changed ? '#facc15' : '#4ade80' }}>
              {tag} {currency(val)}
            </div>
            <div style={{ fontSize: 10, color: diff > 1 ? '#fbbf24' : diff < -1 ? '#38bdf8' : '#64748b' }}>
              {changed ? `${diff > 0 ? '+' : ''}₹${Math.round(diff)}/u` : 'Hold'}
            </div>
          </div>
        )
      },
    },
    {
      key: 'suggestedSellingPrice',
      label: 'Sugg ASP / Sell',
      align: 'right',
      accessor: r => r.suggestedSellingPrice ?? 0,
      exportAccessor: r => r.suggestedSellingPrice ?? '',
      render: r => {
        const val = r.channelMode === 'amazon' ? r.suggestedAsp : r.suggestedSellingPrice
        const diff = val != null && r.sellingPrice != null ? val - r.sellingPrice : 0
        const ruleTag = r.channelMode === 'amazon' ? 'ASP' : '+12% Sell'
        let subText = Math.abs(diff) > 2 ? `${diff > 0 ? '+' : ''}₹${Math.round(diff)}` : 'Aligned'
        let subColor = '#94a3b8'
        if (r.compAnchorPrice != null && val != null) {
          if (r.compMatchGapRs > 0) {
            subText = r.suggestedPromoRs > 0
              ? `Eff ₹${Math.round(r.effectivePromoSell)} w/ ${r.suggestedOfferPct}% Promo`
              : `Match ₹${Math.round(r.compAnchorPrice)} via ${r.compMatchPromoPct}% Promo`
            subColor = '#fbbf24'
          } else {
            subText = `${val < r.compAnchorPrice ? '<' : '≤'} Comp ₹${Math.round(r.compAnchorPrice)}`
            subColor = '#4ade80'
          }
        }
        return (
          <div>
            <div style={{ fontWeight: 800, color: '#38bdf8' }}>
              {ruleTag} {currency(val)}
            </div>
            <div style={{ fontSize: 10, color: subColor }}>
              {subText}
            </div>
          </div>
        )
      },
    },
    {
      key: 'suggestedMrp',
      label: 'Suggested MRP',
      align: 'right',
      accessor: r => r.suggestedMrp ?? 0,
      exportAccessor: r => r.suggestedMrp ?? '',
      render: r => {
        const changed = r.suggestedMrp != null && r.mrp != null && r.suggestedMrp !== r.mrp
        const newDisc = r.suggestedMrp > 0 && r.suggestedSellingPrice > 0
          ? Math.round(((r.suggestedMrp - r.suggestedSellingPrice) / r.suggestedMrp) * 100)
          : null
        return (
          <div>
            <div style={{ fontWeight: 800, color: changed ? '#c084fc' : '#cbd5e1' }}>
              {currency(r.suggestedMrp)}
            </div>
            <div style={{ fontSize: 10, color: changed ? '#e9d5ff' : '#64748b' }}>
              {changed ? (r.suggestedMrp > (r.mrp || 0) ? 'Revise ↑' : 'Lower ↓') : 'Hold'}{newDisc != null ? ` (${newDisc}% off)` : ''}
            </div>
          </div>
        )
      },
    },
    {
      key: 'units90d',
      label: '3M Sales & DOI',
      align: 'right',
      accessor: r => r.units90d,
      exportAccessor: r => Math.round(r.avgMonthlyUnits),
      render: r => {
        const t = r.trendPct
        const tColor = t == null ? '#64748b' : t >= 15 ? '#4ade80' : t <= -15 ? '#f87171' : '#facc15'
        const doiText = r.doiDays != null ? `${r.doiDays.toFixed(0)}d DOI` : (r.stockHoldQty != null ? `${Math.round(r.stockHoldQty)}u` : 'No Inv')
        return (
          <div style={{ fontSize: 11 }}>
            <div style={{ fontWeight: 700, color: '#e2e8f0' }}>{Math.round(r.avgMonthlyUnits).toLocaleString()} u/mo</div>
            <div style={{ fontSize: 10, color: tColor }}>
              {t != null ? `${t > 0 ? '+' : ''}${t.toFixed(0)}%` : r.trendStatus} · {doiText}
            </div>
          </div>
        )
      },
    },
    {
      key: 'offerAction',
      label: 'Suggested Promo & P&L',
      maxWidth: 270,
      accessor: r => r.suggestedOfferPct,
      exportAccessor: r => `Zero-Loss Base +${Math.round(r.projectedUnitProfit)}/u (${r.projectedMarginPct?.toFixed(1) ?? 0}%) | Safe Promo ${r.suggestedOfferPct}% (₹${r.suggestedPromoRs ?? 0} off -> Eff ${Math.round(r.effectivePromoSell ?? 0)}) | Match Rival Promo ${r.compMatchPromoPct ?? 0}% | ${r.offerAction}`,
      render: r => {
        const c = PRIORITY_COLORS[r.priorityFlag] || '#38bdf8'
        const projPos = r.projectedUnitProfit >= 0
        return (
          <div style={{ whiteSpace: 'normal', minWidth: 225, maxWidth: 270, fontSize: 11, lineHeight: 1.35 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 2 }}>
              <span style={{ display: 'inline-block', padding: '1px 7px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: `${c}1f`, color: c, border: `1px solid ${c}44` }}>
                {r.suggestedOfferPct > 0 ? `${r.suggestedOfferPct}% Promo Offer` : r.priorityFlag}
              </span>
              <span style={{ fontSize: 10, fontWeight: 700, color: projPos ? '#4ade80' : '#f87171' }}>
                Base: {projPos ? '+' : ''}{currency(r.projectedUnitProfit)}/u ({r.projectedMarginPct?.toFixed(0) ?? 0}%)
              </span>
            </div>
            <div style={{ fontSize: 10, color: '#cbd5e1' }}>{r.offerAction}</div>
          </div>
        )
      },
    },
  ]

  // Active competitor columns present in filteredRows for full Brand vs Brand matrix
  const activeCompBrands = useMemo(() => {
    const counts = new Map()
    for (const r of filteredRows) {
      for (const c of r.competitors) {
        counts.set(c.brand, (counts.get(c.brand) || 0) + 1)
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b)
  }, [filteredRows])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <ProfileSection />
      {/* HEADER + SYNC + FILTERS */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Pricing, MRP Revision, Unit Economics &amp; Offer Strategy
              </h1>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 16, fontSize: 11, fontWeight: 600,
                background: isLiveSync ? '#10b98120' : '#f59e0b20',
                color: isLiveSync ? '#10b981' : '#fbbf24',
                border: `1px solid ${isLiveSync ? '#10b98150' : '#f59e0b50'}`,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: isLiveSync ? '#10b981' : '#fbbf24' }} />
                {isLiveSync ? `Live Synced (${PRICING_DETAILS_TAB.trim()} · ${pricingRows.length} SKUs)` : (isLoading ? 'Syncing Sheet…' : 'Sync Issue')}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
              Integrates <strong>{PRICING_DETAILS_TAB.trim()}</strong> (gid={PRICING_DETAILS_GID}) + Last 3M Sales (<strong>{analytics.windows.w1Start} → {analytics.windows.w3End}</strong>) + Ads + Inventory Hold + Master PO Logistics
              {lastSynced ? ` · Synced ${new Date(lastSynced).toLocaleTimeString()}` : ''}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={() => { loadLivePricing(); onRefresh?.(); feed?.refresh?.() }}
              disabled={isLoading || isRefreshing || feed?.loading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#1e293b', border: '1px solid #334155', color: '#f1f5f9', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: isLoading ? 'wait' : 'pointer' }}
            >
              ↻ {isLoading || feed?.loading ? 'Syncing…' : 'Refresh Live Sheets'}
            </button>
            <a
              href={`https://docs.google.com/spreadsheets/d/${PRICING_SPREADSHEET_ID}/edit#gid=${PRICING_DETAILS_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#0ea5e9', color: '#fff', padding: '8px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600, textDecoration: 'none' }}
            >
              📊 Open Pricing Details Sheet
            </a>
          </div>
        </div>

        {syncError && (
          <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', fontSize: 12 }}>
            {syncError}
          </div>
        )}

        {/* ACTION FLAG PILLS + DIMENSION FILTERS */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16, paddingTop: 14, borderTop: '1px solid #334155' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>🎯 ACTION FOCUS:</span>
            <button
              onClick={() => setSelectedAction('All')}
              style={{
                padding: '4px 11px', borderRadius: 14, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                border: `1px solid ${selectedAction === 'All' ? '#38bdf8' : '#334155'}`,
                background: selectedAction === 'All' ? 'rgba(56,189,248,0.2)' : '#0f172a',
                color: selectedAction === 'All' ? '#38bdf8' : '#94a3b8',
              }}
            >
              All ({analytics.rows.length})
            </button>
            {actionCounts.map(a => {
              const active = selectedAction === a.flag
              return (
                <button
                  key={a.flag}
                  onClick={() => setSelectedAction(active ? 'All' : a.flag)}
                  style={{
                    padding: '4px 11px', borderRadius: 14, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                    border: `1px solid ${active ? a.color : '#334155'}`,
                    background: active ? `${a.color}22` : '#0f172a',
                    color: active ? a.color : '#cbd5e1',
                  }}
                >
                  {a.flag} ({a.count})
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="search"
              placeholder="Search ASIN/Code, SKU, Competitor, Action…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              style={{ ...controlStyle, flex: 1, minWidth: 220 }}
            />
            <select aria-label="Pricing platform filter" value={selectedPlatform} onChange={e => setSelectedPlatform(e.target.value)} style={controlStyle}>
              {platformOptions.map(p => <option key={p} value={p}>{p === 'All' ? 'All Channels' : p}</option>)}
            </select>
            <select aria-label="Oil category filter" value={selectedOil} onChange={e => setSelectedOil(e.target.value)} style={controlStyle}>
              {oilOptions.map(o => <option key={o} value={o}>{o === 'All' ? 'All Oil Families' : o}</option>)}
            </select>
            <select
              aria-label="Target Net Margin"
              value={targetMarginPct}
              onChange={e => setTargetMarginPct(Number(e.target.value))}
              style={controlStyle}
            >
              <option value={5}>Target Margin: 5% (Competitive)</option>
              <option value={10}>Target Margin: 10% (Balanced)</option>
              <option value={12}>Target Margin: 12% (Healthy)</option>
              <option value={15}>Target Margin: 15% (Premium)</option>
            </select>
            <select
              aria-label="Competitor Price Ceiling"
              value={compCapMode}
              onChange={e => setCompCapMode(e.target.value)}
              style={controlStyle}
            >
              <option value="lowest">Promo Benchmark: Lowest Rival</option>
              <option value="median">Promo Benchmark: Market Median</option>
            </select>
          </div>
        </div>

        {/* PLATFORM PRICING FORMULAS & COST RULES STRIP */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10, marginTop: 14, paddingTop: 12, borderTop: '1px solid #334155', fontSize: 11 }}>
          <div style={{ background: '#0f172a', padding: '8px 12px', borderRadius: 8, border: '1px solid #1e293b' }}>
            <strong style={{ color: '#f8fafc' }}>Cost Stack / Unit</strong>
            <div style={{ color: '#94a3b8', marginTop: 2 }}>Prod + <strong style={{ color: '#fbbf24' }}>₹10 Flat Ads</strong> + Master PO Logs/u + <strong style={{ color: '#cbd5e1' }}>₹5 Office</strong> + <strong style={{ color: '#cbd5e1' }}>₹5 Return Log</strong></div>
          </div>
          <div style={{ background: '#0f172a', padding: '8px 12px', borderRadius: 8, border: '1px solid #1e293b' }}>
            <strong style={{ color: '#fb923c' }}>Swiggy Instamart (NLC Rule)</strong>
            <div style={{ color: '#94a3b8', marginTop: 2 }}>Selling Price = <strong style={{ color: '#cbd5e1' }}>NLC + 12%</strong> · Suggests NLC to overcome loss &amp; match rivals</div>
          </div>
          <div style={{ background: '#0f172a', padding: '8px 12px', borderRadius: 8, border: '1px solid #1e293b' }}>
            <strong style={{ color: '#38bdf8' }}>Amazon Vendor / Seller (ASP Rule)</strong>
            <div style={{ color: '#94a3b8', marginTop: 2 }}>Payout = <strong style={{ color: '#cbd5e1' }}>ASP − 28% − ₹5</strong> · Suggests ASP = (Target + ₹5) ÷ 0.72</div>
          </div>
          <div style={{ background: '#0f172a', padding: '8px 12px', borderRadius: 8, border: '1px solid #1e293b' }}>
            <strong style={{ color: '#c084fc' }}>Zero-Loss + Promo Rule</strong>
            <div style={{ color: '#94a3b8', marginTop: 2 }}>Base NLC/ASP stays <strong style={{ color: '#4ade80' }}>≥ Break-Even (No Loss)</strong>; lower rival prices convert to <strong style={{ color: '#cbd5e1' }}>Suggested Promo Offers</strong></div>
          </div>
        </div>
      </div>

      {/* KPI STRIP */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <StatCard
          label="Current → Post-Fix Margin"
          icon="🏷️"
          color="#3b82f6"
          value={filteredSummary.avgMargin != null ? `${filteredSummary.avgMargin.toFixed(1)}% → ${filteredSummary.avgProjMargin?.toFixed(1) ?? '—'}%` : '—'}
          valueColor={filteredSummary.avgMargin != null && filteredSummary.avgMargin < 0 ? '#f87171' : '#4ade80'}
          change={`${filteredSummary.lossSkus} loss SKUs (< ₹0 after Prod+Log+₹10 Ads+₹5 Off+₹5 Ret) across ${filteredRows.length} rows`}
        />
        <StatCard
          label="NLC, ASP & MRP Revisions"
          icon="✏️"
          color="#eab308"
          value={`${filteredSummary.nlcOrInvRevs} NLC/Inv · ${filteredSummary.aspRevs} ASP · ${filteredSummary.mrpRevs} MRP`}
          change="Revisions calculated to eliminate loss & benchmarked against Competitor Selling Price"
        />
        <StatCard
          label="Avg Total Cost / Unit"
          icon="🧾"
          color="#f97316"
          value={currency(filteredSummary.avgTotalCost)}
          change={`Logs ₹${filteredSummary.avgLogPerUnit.toFixed(1)}/u + ₹10 Ads + ₹5 Office + ₹5 Return Log`}
        />
        <StatCard
          label="3-Month Q-Commerce Sales"
          icon="📈"
          color="#10b981"
          value={currency(filteredSummary.total3mNet)}
          change={`${Math.round(filteredSummary.total3mUnits).toLocaleString()} units sold (3M Ads: ${currency(analytics.summary.total3mAdsSpend)})`}
        />
        <StatCard
          label="Inventory Hold Capital"
          icon="📦"
          color="#a855f7"
          value={currency(filteredSummary.totalHoldVal)}
          change={`${Math.round(filteredSummary.totalHoldQty).toLocaleString()} units held · ${filteredSummary.overstocked} SKUs >45d DOI`}
        />
      </div>

      {/* CHART + COST WORKING COMPARISON */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 16 }}>
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 12px', color: '#f1f5f9' }}>
            Avg Cost Stack (Prod + Log + ₹20 Fixed) vs Realization &amp; Suggested Sell/ASP
          </h3>
          {platformEconomicsChart.length === 0 ? (
            <ChartEmpty icon="📊" message={isLoading ? 'Loading Pricing Details…' : 'No channel economics match filters'} />
          ) : (
            <div style={{ height: 260 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={platformEconomicsChart} margin={{ top: 10, right: 16, left: 0, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                  <XAxis dataKey="platform" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={v => `₹${v}`} />
                  <ReTooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 8, fontSize: 12 }} formatter={v => currency(v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Prod Cost" stackId="cost" fill="#64748b" />
                  <Bar dataKey="Log + ₹20 Fixed" stackId="cost" fill="#f97316" />
                  <Bar dataKey="Net Realization" fill="#38bdf8" />
                  <Bar dataKey="Suggested Sell/ASP" fill="#22c55e" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
            Quick Executive Findings Across Channels
          </h3>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            Key mismatches detected automatically from Cost, Sales Trend, Inventory DOI &amp; Competitors:
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 230, overflowY: 'auto' }}>
            {filteredRows
              .filter(r => r.priorityFlag !== 'Healthy')
              .slice(0, 10)
              .map(r => (
                <div key={r.rowId} style={{ background: '#0f172a', padding: '9px 12px', borderRadius: 8, border: `1px solid ${(PRIORITY_COLORS[r.priorityFlag] || '#334155')}44`, display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.productName} <span style={{ color: '#38bdf8', fontWeight: 600 }}>· {r.displayPlatform}</span>
                    </div>
                    <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 2 }}>
                      {!/^Hold /i.test(r.invoiceAction) ? r.invoiceAction : (r.priceAction !== 'Hold Selling Price' ? r.priceAction : r.offerAction)}
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 800, color: r.netUnitProfit < 0 ? '#f87171' : '#facc15', whiteSpace: 'nowrap' }}>
                    {r.netUnitProfit >= 0 ? '+' : ''}{currency(r.netUnitProfit)}/u
                  </span>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* MAIN SKU x PLATFORM PRICING & REVISION MATRIX */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
              SKU-Wise Pricing, Unit P&amp;L, MRP Revision &amp; Q-Commerce Offer Matrix ({filteredRows.length} rows)
            </h2>
            <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
              Total Cost / u = Production Cost + ₹10 Flat Ads/u + Master PO Logs/u + ₹5 Office Exp + ₹5 Return Logs · Rules: Instamart (NLC + 12%), Blinkit (Inv + 12%), Amazon (ASP − 28% − ₹5)
            </div>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={filteredRows}
          pageSize={15}
          filename={`pricing_mrp_offer_analysis_${selectedPlatform}.csv`}
          onExportCSV={() => {
            const { csvLines } = buildPricingExportData(filteredRows)
            downloadCSV(csvLines, `pricing_mrp_offer_analysis_${selectedPlatform}.csv`)
          }}
          onExportXLSX={() => {
            const { sheets } = buildPricingExportData(filteredRows)
            downloadMultiSheetXLSX(sheets, `pricing_mrp_offer_analysis_${selectedPlatform}.xlsx`)
          }}
          emptyMessage={isLoading ? 'Syncing Pricing Details sheet…' : 'No SKUs match the selected filters.'}
        />
      </div>

      {/* COMPETITOR BRAND MATRIX */}
      {activeCompBrands.length > 0 && (
        <details style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 15, color: '#38bdf8' }}>
            🥊 Competitor Price Benchmark Matrix ({filteredRows.filter(r => r.compCount > 0).length} SKUs benchmarked across {activeCompBrands.length} competitor brands)
          </summary>
          <div style={{ overflowX: 'auto', marginTop: 12 }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #334155', position: 'sticky', left: 0, background: '#1e293b' }}>SKU · Channel</th>
                  <th style={{ textAlign: 'right', padding: '8px', borderBottom: '1px solid #334155', color: '#38bdf8' }}>Our Sell</th>
                  <th style={{ textAlign: 'right', padding: '8px', borderBottom: '1px solid #334155', color: '#facc15' }}>Sugg Sell/ASP</th>
                  {activeCompBrands.map(b => (
                    <th key={b} style={{ textAlign: 'right', padding: '8px', borderBottom: '1px solid #334155', color: '#94a3b8', whiteSpace: 'nowrap' }}>{b}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredRows.filter(r => r.compCount > 0).map(r => {
                  const byBrand = new Map(r.competitors.map(c => [c.brand, c.price]))
                  return (
                    <tr key={r.rowId}>
                      <td style={{ padding: '8px 10px', borderBottom: '1px solid #1e293b', minWidth: 210, position: 'sticky', left: 0, background: '#1e293b' }}>
                        <div style={{ fontWeight: 600, color: '#f1f5f9' }}>{r.productName}</div>
                        <div style={{ fontSize: 10, color: '#64748b' }}>{r.displayPlatform}</div>
                      </td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #1e293b', textAlign: 'right', fontWeight: 700, color: '#38bdf8' }}>{currency(r.sellingPrice)}</td>
                      <td style={{ padding: '8px', borderBottom: '1px solid #1e293b', textAlign: 'right', fontWeight: 700, color: '#facc15' }}>{currency(r.suggestedSellingPrice)}</td>
                      {activeCompBrands.map(b => {
                        const p = byBrand.get(b)
                        const lower = p != null && r.sellingPrice != null && p < r.sellingPrice
                        return (
                          <td key={b} style={{ padding: '8px', borderBottom: '1px solid #1e293b', textAlign: 'right', color: lower ? '#f87171' : p != null ? '#4ade80' : '#475569', fontWeight: lower ? 700 : 400 }}>
                            {p != null ? currency(p) : '—'}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}
