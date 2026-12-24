import { useState, useEffect, useMemo, useCallback } from 'react'
import { parseCSV, csvEscape } from '../lib/utils'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import { ProfileSection, CSVButton } from '../components/ui'
import { DataTable } from '../components/DataTable'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer, Legend
} from 'recharts'

const PARITY_SPREADSHEET_ID = '1w7PsIoiwh5U1jmgkFoD1VWeWYwSZ56Tmbe-0F5OdTe8'
const GID_COMPETITORS = '888123456' // Raw Data Competitors
const GID_INSTA = '12345678'       // Raw Data of Insta

// Helper to extract clean numeric price
function extractPriceNum(val) {
  if (!val) return null
  const s = String(val).replace(/₹/g, '').replace(/,/g, '').trim()
  if (s === '*' || s === '-' || s.toLowerCase() === 'missing' || s.toLowerCase() === 'n/a' || !s) return null
  const m = s.match(/([0-9]+(?:\.[0-9]+)?)/)
  if (m) {
    const n = parseFloat(m[1])
    return isNaN(n) ? null : n
  }
  return null
}

// Capitalize city name
function formatCity(c) {
  if (!c) return 'All Cities'
  return c.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ')
}

// Format date: "2026-09-29" -> "29 Sep"
function formatShortDate(dStr) {
  if (!dStr) return '—'
  try {
    const [y, m, d] = dStr.split('-').map(Number)
    if (!y || !m || !d) return dStr
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    return `${d} ${months[m - 1]}`
  } catch {
    return dStr
  }
}

// Format date: "2026-09-29" -> "29 Sep 2026"
function formatPrettyDate(dStr) {
  if (!dStr) return 'N/A'
  try {
    const [y, m, d] = dStr.split('-').map(Number)
    if (!y || !m || !d) return dStr
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    return `${d} ${months[m - 1]} ${y}`
  } catch {
    return dStr
  }
}

// Parse Raw Data Competitors
function parseCompetitorRawData(csvText) {
  const rows = parseCSV(csvText)
  const items = []
  for (const r of rows) {
    const cols = Object.values(r)
    const date = (r._col_0 || r.Date || cols[0] || '').trim()
    const city = (r._col_1 || r.City || cols[1] || '').trim().toUpperCase()
    const product = (r._col_2 || r.Product || cols[2] || '').trim()
    const brand = (r._col_3 || r.Brand || cols[3] || '').trim()
    const rawPrice = (r._col_4 || r.Price || cols[4] || '').trim()
    const price = extractPriceNum(rawPrice)

    if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !city || city === 'CITY' || !product || !brand) continue

    items.push({
      date,
      city,
      product,
      brand,
      price,
      rawPrice,
    })
  }
  return items
}

// Parse Raw Data of Insta
function parseInstaRawData(csvText) {
  const rows = parseCSV(csvText)
  const items = []
  for (const r of rows) {
    const cols = Object.values(r)
    const date = (r._col_0 || r.Date || cols[0] || '').trim()
    const city = (r._col_1 || r.City || cols[1] || '').trim().toUpperCase()
    const product = (r._col_2 || r.Product || cols[2] || '').trim()
    const availability = (r._col_3 || r.Availability || cols[3] || '').trim()
    const mrp = extractPriceNum(r._col_4 || r.MRP || cols[4])
    const gem = extractPriceNum(r._col_5 || r.Gem || cols[5])

    if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !city || city === 'CITY' || !product || product.toLowerCase() === 'product') continue

    items.push({
      date,
      city,
      product,
      availability: availability || 'Available',
      mrp,
      gem,
    })
  }
  return items
}

// Price Delta Badge
function PriceDeltaBadge({ delta, priceD, prevPrice, showStable = true }) {
  if (prevPrice === null || prevPrice === undefined || prevPrice === 0) {
    if (priceD > 0) return <span style={{ padding: '2px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa' }}>New</span>
    return <span style={{ color: '#64748b' }}>—</span>
  }
  if (delta > 0.4) {
    const pct = prevPrice > 0 ? ((delta / prevPrice) * 100).toFixed(1) : '0'
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        padding: '2px 6px',
        borderRadius: 4,
        fontSize: 11,
        fontWeight: 700,
        background: 'rgba(239, 68, 68, 0.15)',
        color: '#f87171',
        border: '1px solid rgba(239, 68, 68, 0.3)',
        whiteSpace: 'nowrap'
      }}>
        ▲ +₹{delta.toFixed(1)} (+{pct}%)
      </span>
    )
  }
  if (delta < -0.4) {
    const pct = prevPrice > 0 ? ((Math.abs(delta) / prevPrice) * 100).toFixed(1) : '0'
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        padding: '2px 6px',
        borderRadius: 4,
        fontSize: 11,
        fontWeight: 700,
        background: 'rgba(34, 197, 94, 0.15)',
        color: '#4ade80',
        border: '1px solid rgba(34, 197, 94, 0.3)',
        whiteSpace: 'nowrap'
      }}>
        ▼ -₹{Math.abs(delta).toFixed(1)} (-{pct}%)
      </span>
    )
  }
  if (!showStable) return null
  return (
    <span style={{
      display: 'inline-flex',
      alignItems: 'center',
      padding: '2px 6px',
      borderRadius: 4,
      fontSize: 11,
      fontWeight: 600,
      background: 'rgba(148, 163, 184, 0.12)',
      color: '#94a3b8',
      border: '1px solid rgba(148, 163, 184, 0.25)',
      whiteSpace: 'nowrap'
    }}>
      ━ Stable
    </span>
  )
}

// Availability Status Pill
function AvailabilityPill({ status }) {
  const s = (status || '').toLowerCase().trim()
  if (s === 'in stock' || s.includes('in stock') || s.includes('avail') || s === 'available') {
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 6,
        fontSize: 11,
        fontWeight: 700,
        background: 'rgba(34, 197, 94, 0.15)',
        color: '#4ade80',
        border: '1px solid rgba(34, 197, 94, 0.3)',
        whiteSpace: 'nowrap'
      }}>
        ✓ In Stock
      </span>
    )
  }
  if (s.includes('out of stock') || s === 'oos' || s.includes('sold out') || s.includes('out')) {
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 6,
        fontSize: 11,
        fontWeight: 700,
        background: 'rgba(239, 68, 68, 0.15)',
        color: '#f87171',
        border: '1px solid rgba(239, 68, 68, 0.3)',
        whiteSpace: 'nowrap'
      }}>
        ⛔ Out of Stock
      </span>
    )
  }
  if (s.includes('miss') || s.includes('delist')) {
    return (
      <span style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '2px 8px',
        borderRadius: 6,
        fontSize: 11,
        fontWeight: 700,
        background: 'rgba(234, 179, 8, 0.15)',
        color: '#facc15',
        border: '1px solid rgba(234, 179, 8, 0.3)',
        whiteSpace: 'nowrap'
      }}>
        ⚠️ Missing
      </span>
    )
  }
  return <span style={{ color: '#64748b', fontSize: 11 }}>{status || '—'}</span>
}

export default function StockTab() {
  const feed = useSalesFeed()
  const channelInventory = useMemo(() => feed?.sourceData?.inventory || [], [feed?.sourceData?.inventory])
  const [activeSubTab, setActiveSubTab] = useState('channel_inv') // 'channel_inv' | 'gems_gold_25' | 'live_agent' | 'competitors' | 'insta_avail' | 'alerts' | 'trends'
  const [channelInvPlatform, setChannelInvPlatform] = useState('All')
  const [channelInvCity, setChannelInvCity] = useState('All')
  const [channelInvStock, setChannelInvStock] = useState('All')
  const [selectedCity, setSelectedCity] = useState('All')
  const [selectedProduct, setSelectedProduct] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')
  const [alertFilter, setAlertFilter] = useState('All') // 'All' | 'hikes' | 'drops' | 'newly_oos' | 'restocked' | 'premium'

  const [isRefreshing, setIsRefreshing] = useState(false)
  const [competitorData, setCompetitorData] = useState([])
  const [instaData, setInstaData] = useState([])
  const [liveAgentSnapshot, setLiveAgentSnapshot] = useState(null)
  const [gemsGoldLive, setGemsGoldLive] = useState(null)
  const [gemsGoldHistory, setGemsGoldHistory] = useState([])
  const [gemsSelectedDate, setGemsSelectedDate] = useState('')
  const [gemsCityFilter, setGemsCityFilter] = useState('All')
  const [gemsSkuFilter, setGemsSkuFilter] = useState('All')
  const [gemsStockFilter, setGemsStockFilter] = useState('All')
  const [gridRegionFilter, setGridRegionFilter] = useState('All')
  const [gridHealthFilter, setGridHealthFilter] = useState('All')
  const [inspectingCity, setInspectingCity] = useState(null)

  const [liveCityFilter, setLiveCityFilter] = useState('All')
  const [liveCategoryFilter, setLiveCategoryFilter] = useState('All')
  const [liveBrandFilter, setLiveBrandFilter] = useState('All')
  const [liveStockFilter, setLiveStockFilter] = useState('All')

  // Real-time stock override state for instant city-level calibration
  const [customOverrides, setCustomOverrides] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('gems_gold_stock_overrides') || '{}')
    } catch {
      return {}
    }
  })

  const toggleSkuStock = (cityId, skuId) => {
    if (gemsGoldLive?.dataStatus === 'UNVERIFIED') return
    const key = `${cityId}_${skuId}`
    const current = activeGemsMatrix[key] || {}
    const newInStock = current.inStock === true ? false : true
    const updated = {
      ...customOverrides,
      [key]: {
        ...current,
        cityId,
        skuId,
        inStock: newInStock,
        stockStatus: newInStock ? 'Manual override — In Stock' : 'Manual override — Out of Stock',
        sellingPrice: current.sellingPrice ?? null,
        observationStatus: 'MANUAL_OVERRIDE',
        source: 'manual_override',
        observedAt: null,
        lastVerifiedAt: null,
      }
    }
    setCustomOverrides(updated)
    try {
      localStorage.setItem('gems_gold_stock_overrides', JSON.stringify(updated))
    } catch {}
  }

  const resetAllOverrides = () => {
    setCustomOverrides({})
    try {
      localStorage.removeItem('gems_gold_stock_overrides')
    } catch {}
  }

  // Fetch all required data sheets, live agent snapshot, and GEM'S GOLD 25-city feeds
  const loadData = useCallback(async () => {
    setIsRefreshing(true)
    try {
      const baseUrl = import.meta.env.BASE_URL || ''
      const ts = Date.now()
      const [resComp, resInsta, resLiveSnap, resGemsLive, resGemsHist] = await Promise.all([
        fetch(`https://docs.google.com/spreadsheets/d/${PARITY_SPREADSHEET_ID}/export?format=csv&gid=${GID_COMPETITORS}&t=${ts}`, { cache: 'no-store' }),
        fetch(`https://docs.google.com/spreadsheets/d/${PARITY_SPREADSHEET_ID}/export?format=csv&gid=${GID_INSTA}&t=${ts}`, { cache: 'no-store' }),
        fetch(`${baseUrl}data/instamart_live_snapshot.json?t=${ts}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${baseUrl}data/instamart_gems_gold_live.json?t=${ts}`, { cache: 'no-store' }).catch(() => null),
        fetch(`${baseUrl}data/instamart_daily_history.json?t=${ts}`, { cache: 'no-store' }).catch(() => null)
      ])

      if (!resComp.ok || !resInsta.ok) {
        throw new Error('Failed to fetch data from Parity spreadsheet.')
      }

      const compText = await resComp.text()
      const instaText = await resInsta.text()

      const parsedComp = parseCompetitorRawData(compText)
      const parsedInsta = parseInstaRawData(instaText)

      setCompetitorData(parsedComp)
      setInstaData(parsedInsta)

      if (resLiveSnap && resLiveSnap.ok) {
        const snapJson = await resLiveSnap.json()
        setLiveAgentSnapshot(snapJson)
      }

      if (resGemsLive && resGemsLive.ok) {
        const gemsJson = await resGemsLive.json()
        setGemsGoldLive(gemsJson)
        if (gemsJson.date) {
          setGemsSelectedDate(gemsJson.date)
        }
      }

      if (resGemsHist && resGemsHist.ok) {
        const histJson = await resGemsHist.json()
        setGemsGoldHistory(histJson.history || [])
      }

      setIsRefreshing(false)
    } catch (err) {
      console.error('Parity fetch error:', err)
      setIsRefreshing(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Extract available dates for Competitors
  const compDates = useMemo(() => {
    const set = new Set(competitorData.map(r => r.date).filter(Boolean))
    return Array.from(set).sort()
  }, [competitorData])

  // Extract available dates for Insta
  const instaDates = useMemo(() => {
    const set = new Set(instaData.map(r => r.date).filter(Boolean))
    return Array.from(set).sort()
  }, [instaData])

  // Selected Day D, D-1, D-2
  const latestCompDate = compDates[compDates.length - 1] || ''
  const prevCompDate = compDates[compDates.length - 2] || ''
  const prev2CompDate = compDates[compDates.length - 3] || ''

  const [selectedDate, setSelectedDate] = useState('')

  useEffect(() => {
    if (latestCompDate && !selectedDate) {
      setSelectedDate(latestCompDate)
    }
  }, [latestCompDate, selectedDate])

  const dayD = selectedDate || latestCompDate
  const dateIndex = compDates.indexOf(dayD)
  const dayDMinus1 = dateIndex > 0 ? compDates[dateIndex - 1] : prevCompDate
  const dayDMinus2 = dateIndex > 1 ? compDates[dateIndex - 2] : prev2CompDate

  // Dates for Instamart 3-day tracking
  const latestInstaDate = instaDates[instaDates.length - 1] || dayD
  const instaDIndex = instaDates.indexOf(latestInstaDate)
  const instaD = latestInstaDate
  const instaD1 = instaDIndex > 0 ? instaDates[instaDIndex - 1] : ''
  const instaD2 = instaDIndex > 1 ? instaDates[instaDIndex - 2] : ''
  const instaD3 = instaDIndex > 2 ? instaDates[instaDIndex - 3] : ''

  // Distinct cities list across both sources
  const allCities = useMemo(() => {
    const set = new Set([
      ...competitorData.map(r => r.city),
      ...instaData.map(r => r.city)
    ].filter(Boolean))
    return ['All', ...Array.from(set).sort()]
  }, [competitorData, instaData])

  // Distinct products list
  const allCompProducts = useMemo(() => {
    const set = new Set(competitorData.map(r => r.product).filter(Boolean))
    return ['All', ...Array.from(set).sort()]
  }, [competitorData])

  const allInstaProducts = useMemo(() => {
    const set = new Set(instaData.map(r => r.product).filter(Boolean))
    return ['All', ...Array.from(set).sort()]
  }, [instaData])

  // =========================================================================
  // 1. COMPETITOR & GEM PRICE TRACKING (DOD & LAST 2 DAYS)
  // =========================================================================
  const competitorTrackingData = useMemo(() => {
    // Filter data for Day D, D-1, D-2
    const rowsD = competitorData.filter(r => r.date === dayD)
    const rowsD1 = competitorData.filter(r => r.date === dayDMinus1)
    const rowsD2 = competitorData.filter(r => r.date === dayDMinus2)

    // Build lookup maps: city||product||brand -> price
    const mapD = {}
    const mapD1 = {}
    const mapD2 = {}

    rowsD.forEach(r => { mapD[`${r.city}||${r.product}||${r.brand}`] = r.price })
    rowsD1.forEach(r => { mapD1[`${r.city}||${r.product}||${r.brand}`] = r.price })
    rowsD2.forEach(r => { mapD2[`${r.city}||${r.product}||${r.brand}`] = r.price })

    // Find all unique City + Product pairs on Day D (or across days)
    const pairMap = {}
    const processRows = (rows) => {
      rows.forEach(r => {
        const key = `${r.city}||${r.product}`
        if (!pairMap[key]) {
          pairMap[key] = { city: r.city, product: r.product, brands: new Set() }
        }
        pairMap[key].brands.add(r.brand)
      })
    }
    processRows(rowsD)
    processRows(rowsD1)

    const list = []
    for (const [key, info] of Object.entries(pairMap)) {
      const city = info.city
      const product = info.product

      if (selectedCity !== 'All' && city !== selectedCity) continue
      if (selectedProduct !== 'All' && product !== selectedProduct) continue

      const gemD = mapD[`${city}||${product}||Gem`] ?? null
      const gemD1 = mapD1[`${city}||${product}||Gem`] ?? null
      const gemD2 = mapD2[`${city}||${product}||Gem`] ?? null

      const gemDoD = (gemD !== null && gemD1 !== null) ? (gemD - gemD1) : 0
      const gem2Day = (gemD !== null && gemD2 !== null) ? (gemD - gemD2) : 0

      // Collect competitor prices on Day D
      const compPricesD = []
      const brandDetails = []

      // Top known competitor brands in order
      const topBrands = ['Jivo', 'Idhayam', 'Mr. Gold', 'VVD', 'Fortune', 'Gold winner', 'TATA', '24 Mantra', 'Dhara', 'Saffola', 'Gulab', 'Gemini', 'Farm SE', 'Pro nature']
      const allBrandsPresent = [...new Set([...topBrands, ...Array.from(info.brands)])].filter(b => b !== 'Gem')

      allBrandsPresent.forEach(b => {
        const pD = mapD[`${city}||${product}||${b}`] ?? null
        const pD1 = mapD1[`${city}||${product}||${b}`] ?? null
        const pD2 = mapD2[`${city}||${product}||${b}`] ?? null

        if (pD !== null || pD1 !== null) {
          const doD = (pD !== null && pD1 !== null) ? (pD - pD1) : 0
          if (pD !== null) compPricesD.push(pD)
          brandDetails.push({
            brand: b,
            priceD: pD,
            priceD1: pD1,
            priceD2: pD2,
            doD,
          })
        }
      })

      const compAvg = compPricesD.length ? Math.round((compPricesD.reduce((s, v) => s + v, 0) / compPricesD.length) * 10) / 10 : null
      const lowestCompPrice = compPricesD.length ? Math.min(...compPricesD) : null
      const lowestBrand = brandDetails.find(b => b.priceD === lowestCompPrice)?.brand || '—'

      const gemVsMarketDiff = (gemD !== null && compAvg !== null) ? Math.round((gemD - compAvg) * 10) / 10 : null
      const gemVsMarketPct = (gemD !== null && compAvg !== null && compAvg > 0) ? Math.round(((gemD - compAvg) / compAvg) * 1000) / 10 : null

      const gemVsLowestDiff = (gemD !== null && lowestCompPrice !== null) ? Math.round((gemD - lowestCompPrice) * 10) / 10 : null

      list.push({
        id: key,
        city,
        product,
        gemD,
        gemD1,
        gemD2,
        gemDoD,
        gem2Day,
        compAvg,
        lowestCompPrice,
        lowestBrand,
        gemVsMarketDiff,
        gemVsMarketPct,
        gemVsLowestDiff,
        brandDetails,
        activeCompetitorsCount: compPricesD.length,
        // All 15 Requested Competitor Brand shortcuts for matrix columns
        jivoD: mapD[`${city}||${product}||Jivo`] ?? null,
        jivoD1: mapD1[`${city}||${product}||Jivo`] ?? null,
        idhayamD: mapD[`${city}||${product}||Idhayam`] ?? null,
        idhayamD1: mapD1[`${city}||${product}||Idhayam`] ?? null,
        mrGoldD: mapD[`${city}||${product}||Mr. Gold`] ?? null,
        mrGoldD1: mapD1[`${city}||${product}||Mr. Gold`] ?? null,
        vvdD: mapD[`${city}||${product}||VVD`] ?? null,
        vvdD1: mapD1[`${city}||${product}||VVD`] ?? null,
        fortuneD: mapD[`${city}||${product}||Fortune`] ?? null,
        fortuneD1: mapD1[`${city}||${product}||Fortune`] ?? null,
        tataD: mapD[`${city}||${product}||TATA`] ?? mapD[`${city}||${product}||Tata Simply Better`] ?? null,
        tataD1: mapD1[`${city}||${product}||TATA`] ?? null,
        mantraD: mapD[`${city}||${product}||24 Mantra`] ?? null,
        mantraD1: mapD1[`${city}||${product}||24 Mantra`] ?? null,
        goldwinnerD: mapD[`${city}||${product}||Gold winner`] ?? mapD[`${city}||${product}||Gold Winner`] ?? null,
        goldwinnerD1: mapD1[`${city}||${product}||Gold winner`] ?? null,
        dharaD: mapD[`${city}||${product}||Dhara`] ?? null,
        dharaD1: mapD1[`${city}||${product}||Dhara`] ?? null,
        saffolaD: mapD[`${city}||${product}||Saffola`] ?? null,
        saffolaD1: mapD1[`${city}||${product}||Saffola`] ?? null,
        gulabD: mapD[`${city}||${product}||Gulab`] ?? null,
        gulabD1: mapD1[`${city}||${product}||Gulab`] ?? null,
        geminiD: mapD[`${city}||${product}||Gemini`] ?? null,
        geminiD1: mapD1[`${city}||${product}||Gemini`] ?? null,
        farmseD: mapD[`${city}||${product}||Farm SE`] ?? null,
        farmseD1: mapD1[`${city}||${product}||Farm SE`] ?? null,
        pronatureD: mapD[`${city}||${product}||Pro nature`] ?? null,
        pronatureD1: mapD1[`${city}||${product}||Pro nature`] ?? null,
      })
    }

    return list.sort((a, b) => a.city.localeCompare(b.city) || a.product.localeCompare(b.product))
  }, [competitorData, dayD, dayDMinus1, dayDMinus2, selectedCity, selectedProduct])

  // =========================================================================
  // 2. INSTAMART SKU AVAILABILITY TRACKER (DOD & LAST 3 DAYS)
  // =========================================================================
  const instaAvailabilityData = useMemo(() => {
    // Map items by city + product + date
    const map = {}
    instaData.forEach(r => {
      const key = `${r.city}||${r.product}`
      if (!map[key]) {
        map[key] = {
          city: r.city,
          product: r.product,
          byDate: {}
        }
      }
      map[key].byDate[r.date] = r
    })

    const list = []
    for (const [key, item] of Object.entries(map)) {
      if (selectedCity !== 'All' && item.city !== selectedCity) continue
      if (selectedProduct !== 'All' && item.product !== selectedProduct) continue

      const d0 = item.byDate[instaD] || null
      const d1 = item.byDate[instaD1] || null
      const d2 = item.byDate[instaD2] || null
      const d3 = item.byDate[instaD3] || null

      const statusD0 = d0 ? d0.availability : 'Missing'
      const statusD1 = d1 ? d1.availability : 'Missing'
      const statusD2 = d2 ? d2.availability : 'Missing'
      const statusD3 = d3 ? d3.availability : 'Missing'

      const isAvailD0 = statusD0.toLowerCase().includes('avail')
      const isAvailD1 = statusD1.toLowerCase().includes('avail')

      const isOosD0 = statusD0.toLowerCase().includes('out') || statusD0.toLowerCase().includes('stock')
      const isOosD1 = statusD1.toLowerCase().includes('out') || statusD1.toLowerCase().includes('stock')

      // Classify Availability Shift
      let shift = 'Stable Available'
      let shiftColor = '#4ade80'
      let shiftIcon = '✅'

      if (isOosD0 && isAvailD1) {
        shift = 'Newly Out of Stock'
        shiftColor = '#f87171'
        shiftIcon = '⛔'
      } else if (isAvailD0 && isOosD1) {
        shift = 'Restocked'
        shiftColor = '#38bdf8'
        shiftIcon = '🔄'
      } else if (isOosD0 && isOosD1) {
        shift = 'Persistently OOS'
        shiftColor = '#f43f5e'
        shiftIcon = '⚠️'
      } else if (statusD0.toLowerCase().includes('miss')) {
        shift = 'Missing / Delisted'
        shiftColor = '#facc15'
        shiftIcon = '❓'
      } else if (!isAvailD0) {
        shift = 'Out of Stock'
        shiftColor = '#f87171'
        shiftIcon = '⛔'
      }

      const mrp = d0?.mrp || d1?.mrp || null
      const gemPriceD0 = d0?.gem || null
      const gemPriceD1 = d1?.gem || null
      const gemPriceD2 = d2?.gem || null

      const priceDoD = (gemPriceD0 !== null && gemPriceD1 !== null) ? (gemPriceD0 - gemPriceD1) : 0
      const discountPct = (mrp && gemPriceD0) ? Math.round(((mrp - gemPriceD0) / mrp) * 100) : null

      list.push({
        id: key,
        city: item.city,
        product: item.product,
        statusD0,
        statusD1,
        statusD2,
        statusD3,
        isAvailD0,
        isOosD0,
        shift,
        shiftColor,
        shiftIcon,
        mrp,
        gemPriceD0,
        gemPriceD1,
        gemPriceD2,
        priceDoD,
        discountPct,
      })
    }

    return list.sort((a, b) => {
      // Show newly OOS and OOS first, then restocked, then alphabetical
      const order = { 'Newly Out of Stock': 1, 'Persistently OOS': 2, 'Out of Stock': 3, 'Restocked': 4, 'Missing / Delisted': 5, 'Stable Available': 6 }
      const diff = (order[a.shift] || 9) - (order[b.shift] || 9)
      if (diff !== 0) return diff
      return a.city.localeCompare(b.city) || a.product.localeCompare(b.product)
    })
  }, [instaData, instaD, instaD1, instaD2, instaD3, selectedCity, selectedProduct])

  // =========================================================================
  // 3. EXECUTIVE KPI CALCULATIONS
  // =========================================================================
  const executiveKPIs = useMemo(() => {
    // 1. Gem Price KPIs (from Competitor Tracking)
    const gemPricesD = competitorTrackingData.map(r => r.gemD).filter(p => p !== null)
    const gemPricesD1 = competitorTrackingData.map(r => r.gemD1).filter(p => p !== null)
    const gemPricesD2 = competitorTrackingData.map(r => r.gemD2).filter(p => p !== null)

    const avgGemPrice = gemPricesD.length ? Math.round((gemPricesD.reduce((s, v) => s + v, 0) / gemPricesD.length) * 10) / 10 : 0
    const avgGemPriceD1 = gemPricesD1.length ? Math.round((gemPricesD1.reduce((s, v) => s + v, 0) / gemPricesD1.length) * 10) / 10 : 0
    const avgGemPriceD2 = gemPricesD2.length ? Math.round((gemPricesD2.reduce((s, v) => s + v, 0) / gemPricesD2.length) * 10) / 10 : 0

    const gemDoDDelta = avgGemPriceD1 > 0 ? Math.round((avgGemPrice - avgGemPriceD1) * 10) / 10 : 0
    const gem2DayDelta = avgGemPriceD2 > 0 ? Math.round((avgGemPrice - avgGemPriceD2) * 10) / 10 : 0

    // 2. Market Competitor Average
    const marketAvgs = competitorTrackingData.map(r => r.compAvg).filter(p => p !== null)
    const marketAvgPrice = marketAvgs.length ? Math.round((marketAvgs.reduce((s, v) => s + v, 0) / marketAvgs.length) * 10) / 10 : 0

    const gemVsMarketDiff = (avgGemPrice && marketAvgPrice) ? Math.round((avgGemPrice - marketAvgPrice) * 10) / 10 : 0
    const gemVsMarketPct = (avgGemPrice && marketAvgPrice) ? Math.round(((avgGemPrice - marketAvgPrice) / marketAvgPrice) * 1000) / 10 : 0

    // 3. Instamart Availability KPIs (3-day DoD)
    const totalInstaSKUs = instaAvailabilityData.length
    const availCountD0 = instaAvailabilityData.filter(r => r.isAvailD0).length
    const availCountD1 = instaAvailabilityData.filter(r => (r.statusD1 || '').toLowerCase().includes('avail')).length
    const availCountD2 = instaAvailabilityData.filter(r => (r.statusD2 || '').toLowerCase().includes('avail')).length

    const oosCountD0 = instaAvailabilityData.filter(r => r.isOosD0).length
    const newlyOosCount = instaAvailabilityData.filter(r => r.shift === 'Newly Out of Stock').length
    const restockedCount = instaAvailabilityData.filter(r => r.shift === 'Restocked').length
    const missingCount = instaAvailabilityData.filter(r => r.statusD0.toLowerCase().includes('miss')).length

    const availRateD0 = totalInstaSKUs > 0 ? Math.round((availCountD0 / totalInstaSKUs) * 1000) / 10 : 0
    const availRateD1 = totalInstaSKUs > 0 ? Math.round((availCountD1 / totalInstaSKUs) * 1000) / 10 : 0
    const availRateD2 = totalInstaSKUs > 0 ? Math.round((availCountD2 / totalInstaSKUs) * 1000) / 10 : 0

    const availDoDDelta = Math.round((availRateD0 - availRateD1) * 10) / 10

    return {
      avgGemPrice,
      avgGemPriceD1,
      gemDoDDelta,
      gem2DayDelta,
      marketAvgPrice,
      gemVsMarketDiff,
      gemVsMarketPct,
      totalInstaSKUs,
      availCountD0,
      availRateD0,
      availRateD1,
      availRateD2,
      availDoDDelta,
      oosCountD0,
      newlyOosCount,
      restockedCount,
      missingCount,
      activeCitiesCount: new Set(competitorTrackingData.map(r => r.city)).size,
    }
  }, [competitorTrackingData, instaAvailabilityData])

  // =========================================================================
  // 4. PRICE ALERTS & STOCK SHIFTS
  // =========================================================================
  const alertsList = useMemo(() => {
    const list = []

    // 1. Competitor Price Shifts
    competitorTrackingData.forEach(row => {
      // Gem price shift
      if (Math.abs(row.gemDoD) > 0.4) {
        list.push({
          type: row.gemDoD > 0 ? 'Gem Price Hike' : 'Gem Price Drop',
          category: row.gemDoD > 0 ? 'hikes' : 'drops',
          severity: row.gemDoD > 0 ? 'warning' : 'success',
          city: row.city,
          product: row.product,
          brand: '💎 Gem',
          currentPrice: row.gemD,
          prevPrice: row.gemD1,
          delta: row.gemDoD,
          message: `Gem price shifted from ₹${row.gemD1} to ₹${row.gemD} (DoD: ${row.gemDoD > 0 ? '+' : ''}₹${row.gemDoD.toFixed(1)})`
        })
      }

      // Competitor brand shifts
      row.brandDetails.forEach(b => {
        if (Math.abs(b.doD) > 0.4) {
          list.push({
            type: b.doD > 0 ? `${b.brand} Price Hike` : `${b.brand} Price Drop`,
            category: b.doD > 0 ? 'hikes' : 'drops',
            severity: b.doD > 0 ? 'info' : 'warning',
            city: row.city,
            product: row.product,
            brand: b.brand,
            currentPrice: b.priceD,
            prevPrice: b.priceD1,
            delta: b.doD,
            message: `${b.brand} price shifted from ₹${b.priceD1} to ₹${b.priceD} (DoD: ${b.doD > 0 ? '+' : ''}₹${b.doD.toFixed(1)})`
          })
        }
      })

      // High Premium Alert (>+8% over market)
      if (row.gemVsMarketPct !== null && row.gemVsMarketPct >= 8) {
        list.push({
          type: 'Gem High Premium Alert',
          category: 'premium',
          severity: 'danger',
          city: row.city,
          product: row.product,
          brand: '💎 Gem vs Market',
          currentPrice: row.gemD,
          prevPrice: row.compAvg,
          delta: row.gemVsMarketDiff,
          message: `Gem is ₹${row.gemVsMarketDiff} (+${row.gemVsMarketPct}%) above market average (₹${row.compAvg}) in ${formatCity(row.city)}`
        })
      }
    })

    // 2. Instamart Stock Availability Shifts
    instaAvailabilityData.forEach(row => {
      if (row.shift === 'Newly Out of Stock') {
        list.push({
          type: 'Newly Out of Stock',
          category: 'newly_oos',
          severity: 'danger',
          city: row.city,
          product: row.product,
          brand: 'Instamart',
          currentPrice: row.gemPriceD0,
          prevPrice: null,
          delta: null,
          message: `${row.product} in ${formatCity(row.city)} went Out of Stock on Instamart today!`
        })
      } else if (row.shift === 'Restocked') {
        list.push({
          type: 'Restocked on Instamart',
          category: 'restocked',
          severity: 'success',
          city: row.city,
          product: row.product,
          brand: 'Instamart',
          currentPrice: row.gemPriceD0,
          prevPrice: null,
          delta: null,
          message: `${row.product} in ${formatCity(row.city)} is now back in stock on Instamart!`
        })
      }
    })

    if (alertFilter === 'All') return list
    return list.filter(a => a.category === alertFilter)
  }, [competitorTrackingData, instaAvailabilityData, alertFilter])

  // =========================================================================
  // 5. CSV EXPORTS
  // =========================================================================
  const exportCompetitorsCSV = () => {
    const rows = ['Competitor Price Tracking (DoD & Last 2 Days)']
    rows.push(`Primary Date (Day D): ${dayD}, Comparison Date (Day D-1): ${dayDMinus1}, 2-Day Prior (Day D-2): ${dayDMinus2}`)
    rows.push('')
    rows.push('City,Product,Gem Price (D),Gem Price (D-1),Gem DoD Delta,Gem 2-Day Delta,Market Competitor Avg,Gem vs Market Diff,Gem vs Market %,Lowest Competitor Brand,Lowest Price,Jivo (D),Idhayam (D),Mr. Gold (D),VVD (D),Fortune (D)')
    competitorTrackingData.forEach(r => {
      rows.push([
        csvEscape(r.city),
        csvEscape(r.product),
        r.gemD || '—',
        r.gemD1 || '—',
        r.gemDoD || 0,
        r.gem2Day || 0,
        r.compAvg || '—',
        r.gemVsMarketDiff || '—',
        r.gemVsMarketPct ? `${r.gemVsMarketPct}%` : '—',
        csvEscape(r.lowestBrand),
        r.lowestCompPrice || '—',
        r.jivoD || '—',
        r.idhayamD || '—',
        r.mrGoldD || '—',
        r.vvdD || '—',
        r.fortuneD || '—',
      ].join(','))
    })
    return rows
  }

  const exportInstaAvailabilityCSV = () => {
    const rows = ['Instamart SKU Availability Tracker (DoD & Last 3 Days)']
    rows.push(`Dates Tracked: ${instaD} (D), ${instaD1} (D-1), ${instaD2} (D-2), ${instaD3} (D-3)`)
    rows.push('')
    rows.push('City,Product,Status (D),Status (D-1),Status (D-2),Status (D-3),Stock Shift Classification,MRP (₹),Gem Price (D),Gem Price (D-1),Price DoD Delta,Discount % off MRP')
    instaAvailabilityData.forEach(r => {
      rows.push([
        csvEscape(r.city),
        csvEscape(r.product),
        r.statusD0,
        r.statusD1,
        r.statusD2,
        r.statusD3,
        csvEscape(r.shift),
        r.mrp || '—',
        r.gemPriceD0 || '—',
        r.gemPriceD1 || '—',
        r.priceDoD || 0,
        r.discountPct ? `${r.discountPct}%` : '—',
      ].join(','))
    })
    return rows
  }

  // =========================================================================
  // 6. TABLE COLUMNS DEFINITIONS
  // =========================================================================

  // Competitor Tracking Columns
  const competitorColumns = [
    {
      key: 'city',
      label: 'City',
      accessor: r => r.city,
      render: r => <span style={{ fontWeight: 700, color: '#f1f5f9' }}>{formatCity(r.city)}</span>
    },
    {
      key: 'product',
      label: 'Product',
      accessor: r => r.product,
      render: r => <span style={{ color: '#38bdf8', fontWeight: 600 }}>{r.product}</span>
    },
    {
      key: 'gemD',
      label: `💎 Gem (${formatShortDate(dayD)})`,
      align: 'right',
      accessor: r => r.gemD,
      render: r => <span style={{ fontWeight: 700, color: '#3b82f6', fontSize: 13 }}>{r.gemD ? `₹${r.gemD}` : '—'}</span>
    },
    {
      key: 'gemD1',
      label: `Gem (${formatShortDate(dayDMinus1)})`,
      align: 'right',
      accessor: r => r.gemD1,
      render: r => <span style={{ color: '#94a3b8', fontSize: 12 }}>{r.gemD1 ? `₹${r.gemD1}` : '—'}</span>
    },
    {
      key: 'gemDoD',
      label: 'Gem DoD Delta',
      align: 'center',
      accessor: r => r.gemDoD,
      render: r => <PriceDeltaBadge delta={r.gemDoD} priceD={r.gemD} prevPrice={r.gemD1} />
    },
    {
      key: 'compAvg',
      label: 'Market Avg',
      align: 'right',
      accessor: r => r.compAvg,
      render: r => <span style={{ fontWeight: 600, color: '#e2e8f0' }}>{r.compAvg ? `₹${r.compAvg}` : '—'}</span>
    },
    {
      key: 'gemVsMarket',
      label: 'Gem vs Market',
      align: 'center',
      accessor: r => r.gemVsMarketDiff,
      render: r => {
        if (r.gemVsMarketDiff === null) return <span style={{ color: '#64748b' }}>—</span>
        const isPrem = r.gemVsMarketDiff > 0.5
        const isDisc = r.gemVsMarketDiff < -0.5
        return (
          <span style={{
            padding: '2px 8px',
            borderRadius: 5,
            fontSize: 11,
            fontWeight: 700,
            background: isPrem ? 'rgba(239, 68, 68, 0.15)' : isDisc ? 'rgba(34, 197, 94, 0.15)' : 'rgba(148, 163, 184, 0.15)',
            color: isPrem ? '#f87171' : isDisc ? '#4ade80' : '#94a3b8',
            border: `1px solid ${isPrem ? 'rgba(239, 68, 68, 0.3)' : isDisc ? 'rgba(34, 197, 94, 0.3)' : 'rgba(148, 163, 184, 0.3)'}`,
            whiteSpace: 'nowrap'
          }}>
            {isPrem ? `+₹${r.gemVsMarketDiff} (+${r.gemVsMarketPct}%)` : isDisc ? `-₹${Math.abs(r.gemVsMarketDiff)} (${r.gemVsMarketPct}%)` : 'Parity'}
          </span>
        )
      }
    },
    {
      key: 'jivo',
      label: 'Jivo',
      align: 'right',
      accessor: r => r.jivoD,
      render: r => <span style={{ color: r.jivoD ? '#cbd5e1' : '#64748b' }}>{r.jivoD ? `₹${r.jivoD}` : '—'}</span>
    },
    {
      key: 'idhayam',
      label: 'Idhayam',
      align: 'right',
      accessor: r => r.idhayamD,
      render: r => <span style={{ color: r.idhayamD ? '#cbd5e1' : '#64748b' }}>{r.idhayamD ? `₹${r.idhayamD}` : '—'}</span>
    },
    {
      key: 'mrGold',
      label: 'Mr. Gold',
      align: 'right',
      accessor: r => r.mrGoldD,
      render: r => <span style={{ color: r.mrGoldD ? '#cbd5e1' : '#64748b' }}>{r.mrGoldD ? `₹${r.mrGoldD}` : '—'}</span>
    },
    {
      key: 'vvd',
      label: 'VVD',
      align: 'right',
      accessor: r => r.vvdD,
      render: r => <span style={{ color: r.vvdD ? '#cbd5e1' : '#64748b' }}>{r.vvdD ? `₹${r.vvdD}` : '—'}</span>
    },
    {
      key: 'fortune',
      label: 'Fortune',
      align: 'right',
      accessor: r => r.fortuneD,
      render: r => <span style={{ color: r.fortuneD ? '#cbd5e1' : '#64748b' }}>{r.fortuneD ? `₹${r.fortuneD}` : '—'}</span>
    },
    {
      key: 'tata',
      label: 'TATA',
      align: 'right',
      accessor: r => r.tataD,
      render: r => <span style={{ color: r.tataD ? '#cbd5e1' : '#64748b' }}>{r.tataD ? `₹${r.tataD}` : '—'}</span>
    },
    {
      key: 'mantra',
      label: '24 Mantra',
      align: 'right',
      accessor: r => r.mantraD,
      render: r => <span style={{ color: r.mantraD ? '#cbd5e1' : '#64748b' }}>{r.mantraD ? `₹${r.mantraD}` : '—'}</span>
    },
    {
      key: 'goldwinner',
      label: 'Gold Winner',
      align: 'right',
      accessor: r => r.goldwinnerD,
      render: r => <span style={{ color: r.goldwinnerD ? '#cbd5e1' : '#64748b' }}>{r.goldwinnerD ? `₹${r.goldwinnerD}` : '—'}</span>
    },
    {
      key: 'dhara',
      label: 'Dhara',
      align: 'right',
      accessor: r => r.dharaD,
      render: r => <span style={{ color: r.dharaD ? '#cbd5e1' : '#64748b' }}>{r.dharaD ? `₹${r.dharaD}` : '—'}</span>
    },
    {
      key: 'saffola',
      label: 'Saffola',
      align: 'right',
      accessor: r => r.saffolaD,
      render: r => <span style={{ color: r.saffolaD ? '#cbd5e1' : '#64748b' }}>{r.saffolaD ? `₹${r.saffolaD}` : '—'}</span>
    },
    {
      key: 'gulab',
      label: 'Gulab',
      align: 'right',
      accessor: r => r.gulabD,
      render: r => <span style={{ color: r.gulabD ? '#cbd5e1' : '#64748b' }}>{r.gulabD ? `₹${r.gulabD}` : '—'}</span>
    },
    {
      key: 'gemini',
      label: 'Gemini',
      align: 'right',
      accessor: r => r.geminiD,
      render: r => <span style={{ color: r.geminiD ? '#cbd5e1' : '#64748b' }}>{r.geminiD ? `₹${r.geminiD}` : '—'}</span>
    },
    {
      key: 'farmse',
      label: 'Farm SE',
      align: 'right',
      accessor: r => r.farmseD,
      render: r => <span style={{ color: r.farmseD ? '#cbd5e1' : '#64748b' }}>{r.farmseD ? `₹${r.farmseD}` : '—'}</span>
    },
    {
      key: 'pronature',
      label: 'Pro Nature',
      align: 'right',
      accessor: r => r.pronatureD,
      render: r => <span style={{ color: r.pronatureD ? '#cbd5e1' : '#64748b' }}>{r.pronatureD ? `₹${r.pronatureD}` : '—'}</span>
    },
    {
      key: 'lowest',
      label: 'Lowest Competitor',
      align: 'right',
      accessor: r => r.lowestCompPrice,
      render: r => r.lowestCompPrice ? (
        <span style={{ fontSize: 11, color: '#facc15' }}>
          <strong>{r.lowestBrand}:</strong> ₹{r.lowestCompPrice}
        </span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    }
  ]

  // Instamart Availability Columns
  const instaColumns = [
    {
      key: 'city',
      label: 'City',
      accessor: r => r.city,
      render: r => <span style={{ fontWeight: 700, color: '#f1f5f9' }}>{formatCity(r.city)}</span>
    },
    {
      key: 'product',
      label: 'SKU / Product',
      accessor: r => r.product,
      render: r => <span style={{ color: '#38bdf8', fontWeight: 600 }}>{r.product}</span>
    },
    {
      key: 'statusD0',
      label: `Status (${formatShortDate(instaD)})`,
      align: 'center',
      accessor: r => r.statusD0,
      render: r => <AvailabilityPill status={r.statusD0} />
    },
    {
      key: 'statusD1',
      label: `Status (${formatShortDate(instaD1)})`,
      align: 'center',
      accessor: r => r.statusD1,
      render: r => <AvailabilityPill status={r.statusD1} />
    },
    {
      key: 'statusD2',
      label: `Status (${formatShortDate(instaD2)})`,
      align: 'center',
      accessor: r => r.statusD2,
      render: r => <AvailabilityPill status={r.statusD2} />
    },
    {
      key: 'shift',
      label: 'Stock Shift Classification',
      align: 'center',
      accessor: r => r.shift,
      render: r => (
        <span style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '3px 8px',
          borderRadius: 6,
          fontSize: 11,
          fontWeight: 700,
          background: `${r.shiftColor}20`,
          color: r.shiftColor,
          border: `1px solid ${r.shiftColor}40`,
          whiteSpace: 'nowrap'
        }}>
          {r.shiftIcon} {r.shift}
        </span>
      )
    },
    {
      key: 'mrp',
      label: 'MRP (₹)',
      align: 'right',
      accessor: r => r.mrp,
      render: r => <span style={{ color: '#94a3b8' }}>{r.mrp ? `₹${r.mrp}` : '—'}</span>
    },
    {
      key: 'gemPriceD0',
      label: `Gem Price (${formatShortDate(instaD)})`,
      align: 'right',
      accessor: r => r.gemPriceD0,
      render: r => <span style={{ fontWeight: 700, color: '#22c55e' }}>{r.gemPriceD0 ? `₹${r.gemPriceD0}` : '—'}</span>
    },
    {
      key: 'priceDoD',
      label: 'Price DoD Delta',
      align: 'center',
      accessor: r => r.priceDoD,
      render: r => <PriceDeltaBadge delta={r.priceDoD} priceD={r.gemPriceD0} prevPrice={r.gemPriceD1} />
    },
    {
      key: 'discountPct',
      label: 'Discount %',
      align: 'right',
      accessor: r => r.discountPct,
      render: r => r.discountPct !== null ? (
        <span style={{ fontWeight: 600, color: '#c084fc' }}>{r.discountPct}% off</span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    }
  ]

  // Filtered rows for Search
  const filteredCompetitorRows = useMemo(() => {
    if (!searchQuery.trim()) return competitorTrackingData
    const q = searchQuery.toLowerCase()
    return competitorTrackingData.filter(r => r.city.toLowerCase().includes(q) || r.product.toLowerCase().includes(q))
  }, [competitorTrackingData, searchQuery])

  const filteredInstaRows = useMemo(() => {
    if (!searchQuery.trim()) return instaAvailabilityData
    const q = searchQuery.toLowerCase()
    return instaAvailabilityData.filter(r => r.city.toLowerCase().includes(q) || r.product.toLowerCase().includes(q) || r.shift.toLowerCase().includes(q))
  }, [instaAvailabilityData, searchQuery])

  // Live Agent Processed Records & Distinct Filters
  const liveAgentAllRecords = useMemo(() => {
    const now = Date.now()
    return (liveAgentSnapshot?.records || []).filter(record => {
      if (record?.observationStatus !== 'VERIFIED' || !record?.source || !record?.observedAt) return false
      const observedAt = Date.parse(record.observedAt)
      return Number.isFinite(observedAt) && observedAt <= now && now - observedAt <= 24 * 60 * 60 * 1000
    })
  }, [liveAgentSnapshot])

  const liveDistinctBrands = useMemo(() => {
    const s = new Set(liveAgentAllRecords.map(r => r.brand).filter(Boolean))
    return ['All', ...Array.from(s).sort()]
  }, [liveAgentAllRecords])

  const liveDistinctCategories = useMemo(() => {
    const s = new Set(liveAgentAllRecords.map(r => r.oilType).filter(Boolean))
    return ['All', ...Array.from(s).sort()]
  }, [liveAgentAllRecords])

  const liveDistinctCities = useMemo(() => {
    const s = new Set(liveAgentAllRecords.map(r => r.city).filter(Boolean))
    return ['All', ...Array.from(s).sort()]
  }, [liveAgentAllRecords])

  const filteredLiveAgentRows = useMemo(() => {
    return liveAgentAllRecords.filter(r => {
      if (liveCityFilter !== 'All' && r.city !== liveCityFilter) return false
      if (liveCategoryFilter !== 'All' && r.oilType !== liveCategoryFilter) return false
      if (liveBrandFilter !== 'All' && r.brand !== liveBrandFilter) return false
      if (liveStockFilter === 'instock' && r.inStock !== true) return false
      if (liveStockFilter === 'oos' && r.inStock !== false) return false
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        return r.productName.toLowerCase().includes(q) || r.brand.toLowerCase().includes(q) || r.city.toLowerCase().includes(q) || r.area.toLowerCase().includes(q)
      }
      return true
    })
  }, [liveAgentAllRecords, liveCityFilter, liveCategoryFilter, liveBrandFilter, liveStockFilter, searchQuery])

  // Live Agent KPI Metrics
  const liveAgentKPIs = useMemo(() => {
    const total = filteredLiveAgentRows.length
    const priced = filteredLiveAgentRows.filter(r => r.sellingPrice > 0 && r.pricePerLiter > 0)
    const avgPricePerL = priced.length ? Math.round(priced.reduce((s, r) => s + r.pricePerLiter, 0) / priced.length) : 0
    const oosCount = filteredLiveAgentRows.filter(r => r.inStock === false || (r.stockStatus || '').toLowerCase().includes('out')).length
    const unknownCount = filteredLiveAgentRows.filter(r => r.inStock !== true && r.inStock !== false).length
    const oosRate = (total - unknownCount) > 0 ? Math.round((oosCount / (total - unknownCount)) * 1000) / 10 : null
    const inStockCount = filteredLiveAgentRows.filter(r => r.inStock === true).length
    const brandsCount = new Set(filteredLiveAgentRows.map(r => r.brand)).size
    return {
      total,
      avgPricePerL,
      oosCount,
      oosRate,
      inStockCount,
      unknownCount,
      brandsCount,
      lastUpdated: liveAgentSnapshot?.lastUpdated || null
    }
  }, [filteredLiveAgentRows, liveAgentSnapshot])

  // Live Agent Columns
  const liveAgentColumns = [
    {
      key: 'city',
      label: 'City & Hub Area',
      accessor: r => r.city,
      render: r => (
        <div>
          <div style={{ fontWeight: 700, color: '#f1f5f9' }}>{formatCity(r.city)}</div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>{r.area}</div>
        </div>
      )
    },
    {
      key: 'oilType',
      label: 'Category',
      accessor: r => r.oilType,
      render: r => (
        <span style={{
          padding: '2px 8px',
          borderRadius: 6,
          fontSize: 11,
          fontWeight: 600,
          background: 'rgba(56, 189, 248, 0.12)',
          color: '#38bdf8',
          border: '1px solid rgba(56, 189, 248, 0.25)'
        }}>
          {r.oilType}
        </span>
      )
    },
    {
      key: 'brand',
      label: 'Brand',
      accessor: r => r.brand,
      render: r => <span style={{ fontWeight: 700, color: '#e2e8f0' }}>{r.brand}</span>
    },
    {
      key: 'productName',
      label: 'Product Title',
      accessor: r => r.productName,
      render: r => (
        <div style={{ maxWidth: 320, lineHeight: 1.3 }}>
          <span style={{ color: '#f8fafc', fontSize: 12, fontWeight: 500 }}>{r.productName}</span>
          {r.rating && (
            <div style={{ fontSize: 10, color: '#facc15', marginTop: 3 }}>
              ★ {r.rating} {r.ratingCount ? `(${r.ratingCount})` : ''}
            </div>
          )}
        </div>
      )
    },
    {
      key: 'packSize',
      label: 'Pack Size',
      align: 'center',
      accessor: r => r.packSize,
      render: r => <span style={{ color: '#cbd5e1', fontWeight: 600, fontSize: 11 }}>{r.packSize}</span>
    },
    {
      key: 'mrp',
      label: 'MRP (₹)',
      align: 'right',
      accessor: r => r.mrp,
      render: r => <span style={{ color: '#94a3b8', textDecoration: r.sellingPrice && r.sellingPrice < r.mrp ? 'line-through' : 'none' }}>{r.mrp ? `₹${r.mrp}` : '—'}</span>
    },
    {
      key: 'sellingPrice',
      label: 'Selling Price (₹)',
      align: 'right',
      accessor: r => r.sellingPrice,
      render: r => <span style={{ fontWeight: 700, color: '#22c55e', fontSize: 13 }}>{r.sellingPrice ? `₹${r.sellingPrice}` : '—'}</span>
    },
    {
      key: 'pricePerLiter',
      label: 'Price / L (₹)',
      align: 'right',
      accessor: r => r.pricePerLiter,
      render: r => r.pricePerLiter ? (
        <span style={{ fontWeight: 700, color: '#38bdf8', background: 'rgba(56, 189, 248, 0.1)', padding: '2px 6px', borderRadius: 4 }}>
          ₹{r.pricePerLiter}
        </span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    },
    {
      key: 'discount',
      label: 'Discount',
      align: 'center',
      accessor: r => r.discount,
      render: r => (r.discount && r.discount !== '0%') ? (
        <span style={{ fontWeight: 700, color: '#c084fc', background: 'rgba(192, 132, 252, 0.15)', padding: '2px 6px', borderRadius: 4, fontSize: 11 }}>
          {r.discount}
        </span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    },
    {
      key: 'stockStatus',
      label: 'Availability',
      align: 'center',
      accessor: r => r.stockStatus,
      render: r => <AvailabilityPill status={r.stockStatus} />
    }
  ]

  const exportLiveAgentCSV = () => {
    const rows = ['Instamart Live Agent Market Intelligence Scan']
    rows.push(`Last Updated: ${liveAgentSnapshot?.lastUpdated || new Date().toISOString()}`)
    rows.push('')
    rows.push('City,Area,OilCategory,Brand,Product,PackSize,MRP,SellingPrice,PricePerLiter,Discount,StockStatus,Rating,RatingCount')
    filteredLiveAgentRows.forEach(r => {
      rows.push([
        csvEscape(r.city),
        csvEscape(r.area),
        csvEscape(r.oilType),
        csvEscape(r.brand),
        csvEscape(r.productName),
        csvEscape(r.packSize),
        r.mrp || '',
        r.sellingPrice || '',
        r.pricePerLiter || '',
        csvEscape(r.discount),
        csvEscape(r.stockStatus),
        r.rating || '',
        r.ratingCount || ''
      ].join(','))
    })
    return rows
  }

  // =========================================================================
  // GEM'S GOLD 25-CITY MATRIX & ALERTS PROCESSING
  // =========================================================================
  const gemsAvailableDates = useMemo(() => {
    const dates = new Set()
    if (gemsGoldLive?.date) dates.add(gemsGoldLive.date)
    gemsGoldHistory.forEach(h => { if (h.date) dates.add(h.date) })
    return Array.from(dates).sort().reverse()
  }, [gemsGoldLive, gemsGoldHistory])

  const activeGemsMatrix = useMemo(() => {
    let base = gemsGoldLive?.citySkuMatrix || {}
    if (gemsSelectedDate && gemsSelectedDate !== gemsGoldLive?.date) {
      const histItem = gemsGoldHistory.find(h => h.date === gemsSelectedDate)
      if (histItem?.citySkuMatrix) base = histItem.citySkuMatrix
    }
    if (gemsGoldLive?.dataStatus === 'UNVERIFIED') return base
    return { ...base, ...customOverrides }
  }, [gemsSelectedDate, gemsGoldLive, gemsGoldHistory, customOverrides])

  const gemsTargetCities = useMemo(() => gemsGoldLive?.targetCities || [], [gemsGoldLive])
  const gemsTargetSkus = useMemo(() => gemsGoldLive?.targetSkus || [], [gemsGoldLive])
  const gemsAlerts = useMemo(() => gemsGoldLive?.alerts || [], [gemsGoldLive])

  // Flattened array of 25-city SKU rows
  const gemsAllRecords = useMemo(() => {
    return Object.values(activeGemsMatrix)
  }, [activeGemsMatrix])

  const filteredGemsRows = useMemo(() => {
    return gemsAllRecords.filter(r => {
      if (gemsCityFilter !== 'All' && r.cityId !== gemsCityFilter) return false
      if (gemsSkuFilter !== 'All' && r.skuId !== gemsSkuFilter) return false
      if (gemsStockFilter === 'instock' && r.inStock !== true) return false
      if (gemsStockFilter === 'oos' && r.inStock !== false) return false
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        return r.cityName.toLowerCase().includes(q) || r.skuName.toLowerCase().includes(q) || r.area.toLowerCase().includes(q)
      }
      return true
    })
  }, [gemsAllRecords, gemsCityFilter, gemsSkuFilter, gemsStockFilter, searchQuery])

  // City Summaries across the 5 SKUs with Store and Regional metadata
  const gemsCitySummaries = useMemo(() => {
    if (!gemsTargetCities.length) return []
    return gemsTargetCities.map(city => {
      const skus = (gemsTargetSkus.length ? gemsTargetSkus : [
        { id: 'pouch_1l', standardName: "GEM'S GOLD Cold Pressed Groundnut oil Pouch 1.0 ltr", shortName: 'Pouch 1L', packType: 'Pouch', volumeMl: 1000 },
        { id: 'bottle_1l', standardName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 1.0 ltr", shortName: 'Bottle 1L', packType: 'Bottle', volumeMl: 1000 },
        { id: 'bottle_2l', standardName: "GEM'S GOLD Cold Pressed Groundnut oil Bottle 2.0 ltr", shortName: 'Bottle 2L', packType: 'Bottle', volumeMl: 2000 },
        { id: 'bottle_500ml', standardName: "GEM'S GOLD Cold Pressed Groundnut oil 500.0 ml", shortName: 'Bottle 500ml', packType: 'Bottle', volumeMl: 500 },
        { id: 'spray_200ml', standardName: "Gem's Gold Groundnut Oil Reusable Spray 200.0 ml", shortName: 'Spray 200ml', packType: 'Spray', volumeMl: 200 }
      ]).map(s => {
        const item = activeGemsMatrix[`${city.id}_${s.id}`]
        return {
          skuId: s.id,
          skuName: s.standardName,
          shortName: s.shortName,
          packType: s.packType,
          volumeMl: s.volumeMl,
          inStock: typeof item?.inStock === 'boolean' ? item.inStock : null,
          sellingPrice: Number.isFinite(item?.sellingPrice) ? item.sellingPrice : null,
          mrp: Number.isFinite(item?.mrp) ? item.mrp : null,
          discount: item?.discount || '—',
          stockStatus: item?.stockStatus || (item?.inStock === false ? 'Out of Stock' : item?.inStock === true ? 'In Stock' : 'Unknown'),
          rating: item?.rating ?? null
        }
      })

      const inStockCount = skus.filter(s => s.inStock === true).length
      const kaCities = ['BANGALORE', 'MYSORE']
      const tgApCities = ['HYDERABAD', 'VIZAG', 'VIJAYAWADA', 'NELLORE', 'WARANGAL']
      const westCities = ['MUMBAI', 'PUNE', 'CENTRAL GOA', 'CENTRAL_GOA']
      const klCities = ['KOCHI']

      let region = 'Tamil Nadu & Puducherry'
      if (kaCities.includes(city.id)) region = 'Karnataka'
      else if (tgApCities.includes(city.id)) region = 'Andhra & Telangana'
      else if (westCities.includes(city.id)) region = 'Maharashtra & Goa'
      else if (klCities.includes(city.id)) region = 'Kerala'

      return {
        cityId: city.id,
        cityName: city.name,
        area: city.area || 'Central Hub',
        lat: city.lat || 13.0827,
        lng: city.lng || 80.2707,
        radiusKm: city.radiusKm ?? null,
        premium: city.premium || 1.0,
        darkStoreLocked: Boolean(city.darkStoreLocked),
        deliveryMin: city.deliveryMin || null,
        state: city.state || region,
        region,
        inStockCount,
        totalSkus: skus.length,
        skus
      }
    })
  }, [gemsTargetCities, gemsTargetSkus, activeGemsMatrix])

  const channelInvCities = useMemo(
    () => ['All', ...[...new Set(channelInventory.map(r => r.city).filter(Boolean))].sort()],
    [channelInventory],
  )

  const filteredChannelInventory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return channelInventory.filter(row => {
      if (channelInvPlatform !== 'All' && row.platform !== channelInvPlatform) return false
      if (channelInvCity !== 'All' && row.city !== channelInvCity) return false
      const qty = row.stockQty ?? 0
      if (channelInvStock === 'oos' && !(row.stockQty != null && qty <= 0)) return false
      if (channelInvStock === 'instock' && !(qty > 0)) return false
      if (channelInvStock === 'low_doh' && !(row.daysOnHand != null && row.daysOnHand > 0 && row.daysOnHand < 7)) return false
      if (q && !`${row.productName} ${row.itemCode} ${row.sku} ${row.city} ${row.cluster} ${row.platform}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [channelInventory, channelInvPlatform, channelInvCity, channelInvStock, searchQuery])

  const channelSales = useMemo(() => feed?.sourceData?.sales || [], [feed?.sourceData?.sales])

  const channelInvPlatformStats = useMemo(() => {
    const byPlat = new Map()
    for (const row of channelInventory) {
      const plat = row.platform || 'Other'
      const cur = byPlat.get(plat) || { platform: plat, nodes: 0, oos: 0, units: 0, openPoQty: 0, latestDate: '', sales91dUnits: 0 }
      cur.nodes++
      if (row.stockQty != null && row.stockQty <= 0) cur.oos++
      cur.units += row.stockQty || 0
      cur.openPoQty += row.openPoQty || 0
      if (!cur.latestDate || row.date > cur.latestDate) cur.latestDate = row.date
      byPlat.set(plat, cur)
    }
    const maxSalesDate = channelSales.reduce((m, r) => (!m || (r.date && r.date > m) ? r.date : m), '')
    if (maxSalesDate) {
      const d = new Date(Date.parse(`${maxSalesDate}T00:00:00Z`))
      d.setUTCDate(d.getUTCDate() - 90)
      const start91d = d.toISOString().slice(0, 10)
      for (const s of channelSales) {
        if (!s.date || s.date < start91d || s.date > maxSalesDate) continue
        const cur = byPlat.get(s.platform)
        if (cur) cur.sales91dUnits += s.units || 0
      }
    }
    return [...byPlat.values()]
      .map(p => {
        const rr91d = p.sales91dUnits / 91
        const doh91d = rr91d > 0 ? p.units / rr91d : null
        return { ...p, rr91d, doh91d }
      })
      .sort((a, b) => b.units - a.units)
  }, [channelInventory, channelSales])

  const channelInvColumns = [
    {
      key: 'platform',
      label: 'Platform',
      accessor: r => r.platform,
      render: r => {
        const c = r.platform === 'Blinkit' ? '#eab308' : r.platform === 'Amazon Vendor' ? '#38bdf8' : '#f97316'
        return <span style={{ color: c, fontWeight: 700, whiteSpace: 'nowrap' }}>{r.platform}</span>
      },
    },
    { key: 'date', label: 'Snapshot', accessor: r => r.date },
    { key: 'city', label: 'City', accessor: r => r.city || '—' },
    { key: 'cluster', label: 'Dark Store / Warehouse', accessor: r => r.cluster || '—' },
    {
      key: 'productName',
      label: 'Product / SKU',
      accessor: r => r.productName,
      render: r => (
        <div style={{ maxWidth: 260 }}>
          <div style={{ fontWeight: 600, color: '#f1f5f9', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.productName}>{r.productName}</div>
          <div style={{ fontSize: 10, color: '#64748b' }}>{r.itemCode || r.sku}</div>
        </div>
      ),
    },
    {
      key: 'stockQty',
      label: 'Stock Qty',
      align: 'right',
      accessor: r => r.stockQty ?? -1,
      render: r => r.stockQty == null
        ? <span style={{ color: '#64748b' }}>—</span>
        : <span style={{ fontWeight: 700, color: r.stockQty <= 0 ? '#f87171' : '#4ade80' }}>{Math.round(r.stockQty).toLocaleString()}</span>,
    },
    {
      key: 'daysOnHand',
      label: 'DOH',
      align: 'right',
      accessor: r => r.daysOnHand ?? -1,
      render: r => r.daysOnHand == null
        ? <span style={{ color: '#64748b' }}>—</span>
        : <span style={{ fontWeight: 600, color: r.daysOnHand < 7 ? '#fb923c' : '#cbd5e1' }}>{r.daysOnHand.toFixed(1)}d</span>,
    },
    {
      key: 'openPoQty',
      label: 'Open PO Qty',
      align: 'right',
      accessor: r => r.openPoQty ?? 0,
      render: r => r.openPoQty ? Math.round(r.openPoQty).toLocaleString() : '—',
    },
    {
      key: 'oosPct',
      label: 'OOS %',
      align: 'right',
      accessor: r => r.oosPct ?? -1,
      render: r => r.oosPct != null ? `${r.oosPct.toFixed(1)}%` : '—',
    },
    {
      key: 'status',
      label: 'Stock Health',
      accessor: r => (r.stockQty != null && r.stockQty <= 0) ? 'Out of Stock' : (r.daysOnHand != null && r.daysOnHand < 7) ? 'Low DOI' : 'In Stock',
      render: r => {
        if (r.stockQty != null && r.stockQty <= 0) return <AvailabilityPill status="Out of Stock" />
        if (r.daysOnHand != null && r.daysOnHand < 7) return <span style={{ padding: '3px 8px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: 'rgba(249,115,22,0.16)', color: '#fb923c' }}>Critical (&lt;7d)</span>
        return <AvailabilityPill status="Available" />
      },
    },
  ]

  // GEM'S GOLD KPIs
  const gemsKPIs = useMemo(() => {
    const total = gemsAllRecords.length
    const inStock = gemsAllRecords.filter(r => r.inStock === true).length
    const oos = gemsAllRecords.filter(r => r.inStock === false).length
    const unknown = total - inStock - oos
    const oosPct = (inStock + oos) > 0 ? Math.round((oos / (inStock + oos)) * 1000) / 10 : null
    const bottle1LItems = gemsAllRecords.filter(r => r.skuId === 'bottle_1l' && r.sellingPrice)
    const avgBottle1L = bottle1LItems.length ? Math.round(bottle1LItems.reduce((s, r) => s + r.sellingPrice, 0) / bottle1LItems.length) : 0
    const pouch1LItems = gemsAllRecords.filter(r => r.skuId === 'pouch_1l' && r.sellingPrice)
    const avgPouch1L = pouch1LItems.length ? Math.round(pouch1LItems.reduce((s, r) => s + r.sellingPrice, 0) / pouch1LItems.length) : 0

    return {
      total,
      inStock,
      oos,
      unknown,
      oosPct,
      avgBottle1L,
      avgPouch1L,
      totalCities: gemsTargetCities.length || 25,
      alertsCount: gemsAlerts.length,
      lastUpdated: gemsGoldLive?.lastUpdated || null
    }
  }, [gemsAllRecords, gemsTargetCities, gemsAlerts, gemsGoldLive])

  // Robust Multi-Tier Competitor Benchmarking across all 25 Cities and all 5 SKUs
  const getCompetitorBenchmark = useCallback((cityId, volumeMl, gemsPrice) => {
    let comps = (liveAgentSnapshot?.records || []).filter(c => c.city === cityId && c.volumeMl === volumeMl && c.brand !== "GEM'S GOLD" && c.brand !== "Gem" && c.sellingPrice)
    
    if (!comps.length && competitorData.length) {
      comps = competitorData
        .filter(c => {
          const observedAt = Date.parse(c.observedAt || c.timestamp || '')
          return c.observationStatus === 'VERIFIED' && c.source && Number.isFinite(observedAt) &&
            observedAt <= Date.now() && Date.now() - observedAt <= 24 * 60 * 60 * 1000 &&
            (c.city === cityId || c.city === 'ALL') && c.brand !== 'Gem' &&
            c.brand !== "GEM'S GOLD" && Number.isFinite(c.price)
        })
        .map(c => ({ brand: c.brand, sellingPrice: c.price }))
    }


    if (!comps.length) return null

    const lowest = comps.reduce((min, c) => c.sellingPrice < min.sellingPrice ? c : min, comps[0])
    const diff = (gemsPrice && lowest.sellingPrice) ? gemsPrice - lowest.sellingPrice : null
    const parityStatus = diff !== null ? (diff < 0 ? `Gem ₹${Math.abs(diff)} Cheaper` : diff === 0 ? 'Price Parity' : `Gem +₹${diff} Premium`) : 'N/A'

    return {
      brand: lowest.brand,
      price: lowest.sellingPrice,
      diff,
      parityStatus
    }
  }, [liveAgentSnapshot, competitorData])

  const gemsColumns = [
    {
      key: 'city',
      label: 'City & Hub Area',
      accessor: r => r.cityName,
      render: r => (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 700, color: '#f1f5f9' }}>{r.cityName}</span>
            {r.deliveryMin && (
              <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 4, background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8' }}>
                ⚡ {r.deliveryMin}
              </span>
            )}
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>{r.area}</div>
        </div>
      )
    },
    {
      key: 'skuName',
      label: 'Target SKU',
      accessor: r => r.skuName,
      render: r => (
        <div>
          <span style={{ fontWeight: 600, color: '#38bdf8' }}>{r.skuShortName}</span>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>{r.skuName}</div>
        </div>
      )
    },
    {
      key: 'volumeMl',
      label: 'Volume',
      align: 'center',
      accessor: r => r.volumeMl,
      render: r => <span style={{ color: '#cbd5e1', fontWeight: 600, fontSize: 11 }}>{r.volumeMl >= 1000 ? `${r.volumeMl / 1000} L` : `${r.volumeMl} ml`}</span>
    },
    {
      key: 'mrp',
      label: 'MRP (₹)',
      align: 'right',
      accessor: r => r.mrp,
      render: r => <span style={{ color: '#94a3b8', textDecoration: r.sellingPrice && r.sellingPrice < r.mrp ? 'line-through' : 'none' }}>{r.mrp ? `₹${r.mrp}` : '—'}</span>
    },
    {
      key: 'sellingPrice',
      label: 'Instamart Price',
      align: 'right',
      accessor: r => r.sellingPrice,
      render: r => <span style={{ fontWeight: 700, color: '#22c55e', fontSize: 13 }}>{r.sellingPrice ? `₹${r.sellingPrice}` : '—'}</span>
    },
    {
      key: 'pricePerLiter',
      label: 'Price / L',
      align: 'right',
      accessor: r => r.pricePerLiter,
      render: r => r.pricePerLiter ? (
        <span style={{ fontWeight: 700, color: '#38bdf8', background: 'rgba(56, 189, 248, 0.1)', padding: '2px 6px', borderRadius: 4 }}>
          ₹{r.pricePerLiter}
        </span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    },
    {
      key: 'discount',
      label: 'Discount',
      align: 'center',
      accessor: r => r.discount,
      render: r => (r.discount && r.discount !== '0%') ? (
        <span style={{ fontWeight: 700, color: '#c084fc', background: 'rgba(192, 132, 252, 0.15)', padding: '2px 6px', borderRadius: 4, fontSize: 11 }}>
          {r.discount}
        </span>
      ) : <span style={{ color: '#64748b' }}>—</span>
    },
    {
      key: 'stockStatus',
      label: 'Stock Status',
      align: 'center',
      accessor: r => r.stockStatus,
      render: r => <AvailabilityPill status={r.stockStatus} />
    },
    {
      key: 'marketComp',
      label: 'Market Competitors',
      align: 'left',
      accessor: r => {
        const comp = getCompetitorBenchmark(r.cityId, r.volumeMl, r.sellingPrice)
        if (!comp) return '—'
        return `${comp.brand}: ₹${comp.price} (${comp.parityStatus})`
      },
      render: r => {
        const comp = getCompetitorBenchmark(r.cityId, r.volumeMl, r.sellingPrice)
        if (!comp) return <span style={{ color: '#64748b' }}>—</span>
        return (
          <div style={{ fontSize: 11, lineHeight: 1.3 }}>
            <div>
              <span style={{ color: '#facc15', fontWeight: 700 }}>{comp.brand}:</span> <span style={{ color: '#f1f5f9', fontWeight: 600 }}>₹{comp.price}</span>
            </div>
            {comp.diff !== null && (
              <div style={{ fontSize: 10, color: comp.diff <= 0 ? '#4ade80' : '#f87171', fontWeight: 700, marginTop: 2 }}>
                {comp.parityStatus}
              </div>
            )}
          </div>
        )
      }
    }
  ]

  const exportGemsGoldCSV = () => {
    const rows = ["GEM'S GOLD 25-City Instamart Price & Availability Matrix with Competitor Benchmarks"]
    rows.push(`Date: ${gemsSelectedDate || gemsGoldLive?.date || new Date().toISOString().split('T')[0]}`)
    rows.push('')
    rows.push('Date,City,Area,Delivery_Time,SKU_ID,SKU_Name,Pack_Type,Volume_ML,MRP,Selling_Price,Price_Per_Liter,Discount,Stock_Status,Lowest_Competitor_Brand,Lowest_Competitor_Price,Price_Difference,Competitor_Parity_Status')
    filteredGemsRows.forEach(r => {
      const comp = getCompetitorBenchmark(r.cityId, r.volumeMl, r.sellingPrice)
      const lowestBrand = comp?.brand || '—'
      const lowestPrice = comp?.price || ''
      const diffStr = comp?.diff !== null && comp?.diff !== undefined ? (comp.diff > 0 ? `+${comp.diff}` : `${comp.diff}`) : ''
      const parityStatus = comp?.parityStatus || 'N/A'

      rows.push([
        r.date,
        csvEscape(r.cityName),
        csvEscape(r.area),
        csvEscape(r.deliveryMin || '—'),
        r.skuId,
        csvEscape(r.skuName),
        r.skuShortName,
        r.volumeMl,
        r.mrp || '',
        r.sellingPrice || '',
        r.pricePerLiter || '',
        csvEscape(r.discount),
        csvEscape(r.stockStatus),
        csvEscape(lowestBrand),
        lowestPrice,
        diffStr,
        csvEscape(parityStatus)
      ].join(','))
    })
    return rows
  }

  return (
    <>
      {/* HEADER SECTION */}
      <header>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 24 }}>🔍</span>
            <h1 style={{ margin: 0 }}>Stock &amp; Price Parity Intelligence</h1>
          </div>
          <div className="date" style={{ marginTop: 4 }}>
            Day-on-Day (DoD) Competitor Price Tracking &amp; Instamart 3-Day Availability Monitor • Source: Google Sheets
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {/* Date Selector Pill */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#1e293b', padding: '4px 8px', borderRadius: 8, border: '1px solid #334155' }}>
            <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>PRIMARY DATE:</span>
            <select
              value={dayD}
              onChange={e => setSelectedDate(e.target.value)}
              style={{
                background: '#0f172a',
                color: '#38bdf8',
                border: '1px solid #38bdf8',
                borderRadius: 6,
                padding: '4px 8px',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                outline: 'none'
              }}
            >
              {compDates.map(d => (
                <option key={d} value={d}>{formatPrettyDate(d)} (Day D)</option>
              ))}
            </select>
          </div>

          <button
            onClick={() => { loadData(); feed?.refresh?.() }}
            disabled={isRefreshing || feed?.loading}
            style={{
              padding: '6px 14px',
              borderRadius: 8,
              background: 'rgba(59, 130, 246, 0.15)',
              border: '1px solid rgba(59, 130, 246, 0.3)',
              color: '#38bdf8',
              fontSize: 12,
              fontWeight: 600,
              cursor: (isRefreshing || feed?.loading) ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            {(isRefreshing || feed?.loading) ? '🔄 Refreshing...' : '🔄 Refresh Data'}
          </button>

          <a
            href={`https://docs.google.com/spreadsheets/d/${PARITY_SPREADSHEET_ID}/edit?usp=sharing`}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              background: 'rgba(34, 197, 94, 0.15)',
              border: '1px solid rgba(34, 197, 94, 0.3)',
              color: '#4ade80',
              fontSize: 12,
              fontWeight: 600,
              textDecoration: 'none'
            }}
          >
            📊 Source Sheet
          </a>

          <ProfileSection />
        </div>
      </header>

      {/* TOP EXECUTIVE KPI CARDS */}
      <div className="stats-grid" style={{ marginTop: 16, marginBottom: 20 }}>
        {/* Card 1: Gem Average Price */}
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">💎 Gem Avg Price (Day D)</div>
            <div className="stat-icon" style={{ background: '#3b82f626', color: '#3b82f6' }}>💰</div>
          </div>
          <div className="stat-value">₹{executiveKPIs.avgGemPrice}</div>
          <div style={{ fontSize: 11, marginTop: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <PriceDeltaBadge delta={executiveKPIs.gemDoDDelta} priceD={executiveKPIs.avgGemPrice} prevPrice={executiveKPIs.avgGemPriceD1} />
            <span style={{ color: '#94a3b8' }}>vs {formatShortDate(dayDMinus1)}</span>
            {executiveKPIs.gem2DayDelta !== 0 && (
              <span style={{ color: '#64748b', fontSize: 10 }}>• 2-Day: {executiveKPIs.gem2DayDelta > 0 ? '+' : ''}₹{executiveKPIs.gem2DayDelta} vs {formatShortDate(dayDMinus2)}</span>
            )}
          </div>
        </div>

        {/* Card 2: Competitor Market Average Price */}
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">🏷️ Competitor Market Avg</div>
            <div className="stat-icon" style={{ background: '#eab30826', color: '#eab308' }}>⚖️</div>
          </div>
          <div className="stat-value">₹{executiveKPIs.marketAvgPrice}</div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
            Average across {executiveKPIs.activeCitiesCount} active markets
          </div>
        </div>

        {/* Card 3: Gem vs Market Gap */}
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">📊 Gem vs Market Parity</div>
            <div className="stat-icon" style={{ background: executiveKPIs.gemVsMarketDiff > 0 ? '#ef444426' : '#22c55e26', color: executiveKPIs.gemVsMarketDiff > 0 ? '#f87171' : '#22c55e' }}>🎯</div>
          </div>
          <div className="stat-value" style={{ color: executiveKPIs.gemVsMarketDiff > 0 ? '#f87171' : '#4ade80' }}>
            {executiveKPIs.gemVsMarketDiff > 0 ? `+₹${executiveKPIs.gemVsMarketDiff}` : `-₹${Math.abs(executiveKPIs.gemVsMarketDiff)}`}
          </div>
          <div style={{ fontSize: 11, marginTop: 6 }}>
            <span style={{ color: executiveKPIs.gemVsMarketDiff > 0 ? '#f87171' : '#4ade80', fontWeight: 700 }}>
              {executiveKPIs.gemVsMarketDiff > 0 ? `▲ +${executiveKPIs.gemVsMarketPct}% Premium` : `▼ ${executiveKPIs.gemVsMarketPct}% Discount`}
            </span>
            <span style={{ color: '#94a3b8' }}> vs competitor brands</span>
          </div>
        </div>

        {/* Card 4: Instamart Availability Rate */}
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">📦 Instamart Availability</div>
            <div className="stat-icon" style={{ background: '#22c55e26', color: '#22c55e' }}>🛒</div>
          </div>
          <div className="stat-value" style={{ color: executiveKPIs.availRateD0 >= 80 ? '#22c55e' : executiveKPIs.availRateD0 >= 60 ? '#eab308' : '#ef4444' }}>
            {executiveKPIs.availRateD0}%
          </div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6 }}>
            {executiveKPIs.availCountD0} / {executiveKPIs.totalInstaSKUs} SKUs Available • 3-Day: {executiveKPIs.availRateD2}% → {executiveKPIs.availRateD1}% → <strong style={{ color: '#f1f5f9' }}>{executiveKPIs.availRateD0}%</strong>
          </div>
        </div>

        {/* Card 5: Instamart Out of Stock */}
        <div className="stat-card">
          <div className="stat-header">
            <div className="stat-label">⛔ Instamart OOS SKUs</div>
            <div className="stat-icon" style={{ background: '#ef444426', color: '#ef4444' }}>🚨</div>
          </div>
          <div className="stat-value" style={{ color: '#f87171' }}>{executiveKPIs.oosCountD0}</div>
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
            {executiveKPIs.newlyOosCount > 0 ? (
              <span style={{ color: '#f87171', fontWeight: 700 }}>▲ {executiveKPIs.newlyOosCount} newly OOS</span>
            ) : (
              <span style={{ color: '#4ade80' }}>✓ No newly OOS</span>
            )}
            <span>• {executiveKPIs.restockedCount} Restocked</span>
          </div>
        </div>
      </div>

      {/* FILTER CONTROLS & SUB-TABS BAR */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        background: '#1e293b',
        padding: '12px 16px',
        borderRadius: '12px 12px 0 0',
        border: '1px solid #334155',
        borderBottom: 'none'
      }}>
        {/* Navigation Tabs */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {[
            { id: 'channel_inv', label: `🏬 Live Channel Stock (${channelInventory.length})` },
            { id: 'insta_avail', label: `📦 Instamart 3-Day Availability (${filteredInstaRows.length})` },
            { id: 'competitors', label: `📊 Competitor Price Tracking (${filteredCompetitorRows.length})` },
            { id: 'alerts', label: `⚡ Price & Stock Alerts (${alertsList.length + gemsAlerts.length})` },
            { id: 'trends', label: '📈 Visual Trends & Charts' },
            { id: 'gems_gold_25', label: `💎 GEM'S GOLD 25-City Matrix (${gemsGoldLive?.dataStatus === 'VERIFIED' ? gemsAllRecords.length : 'Unverified'})` },
            { id: 'live_agent', label: `🤖 Instamart Monitor Feed (${liveAgentAllRecords.length})` },
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setActiveSubTab(t.id)}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                border: '1px solid ' + (activeSubTab === t.id ? '#3b82f6' : '#334155'),
                background: activeSubTab === t.id ? '#3b82f6' : '#0f172a',
                color: activeSubTab === t.id ? '#ffffff' : '#94a3b8',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Global / Sub-tab Contextual Filters */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {activeSubTab === 'channel_inv' ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>PLATFORM:</span>
                <select value={channelInvPlatform} onChange={e => setChannelInvPlatform(e.target.value)} style={{ background: '#0f172a', color: '#f1f5f9', border: '1px solid #334155', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                  <option value="All">All Channels</option>
                  <option value="Swiggy Instamart">Swiggy Instamart</option>
                  <option value="Blinkit">Blinkit</option>
                  <option value="Amazon Vendor">Amazon Vendor</option>
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>CITY:</span>
                <select value={channelInvCity} onChange={e => setChannelInvCity(e.target.value)} style={{ background: '#0f172a', color: '#f1f5f9', border: '1px solid #334155', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                  {channelInvCities.map(c => <option key={c} value={c}>{c === 'All' ? 'All Cities' : c}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>STOCK:</span>
                <select value={channelInvStock} onChange={e => setChannelInvStock(e.target.value)} style={{ background: '#0f172a', color: '#f1f5f9', border: '1px solid #334155', borderRadius: 6, padding: '4px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>
                  <option value="All">All Status</option>
                  <option value="instock">✓ In Stock Only</option>
                  <option value="oos">⛔ Out of Stock</option>
                  <option value="low_doh">⚠️ Critical (&lt;7d DOH)</option>
                </select>
              </div>
            </>
          ) : activeSubTab === 'gems_gold_25' ? (
            <>
              {/* Day Selector */}
              {gemsAvailableDates.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>SCAN DATE:</span>
                  <select
                    value={gemsSelectedDate || gemsGoldLive?.date || ''}
                    onChange={e => setGemsSelectedDate(e.target.value)}
                    style={{
                      background: '#0f172a',
                      color: '#38bdf8',
                      border: '1px solid #38bdf8',
                      borderRadius: 6,
                      padding: '4px 8px',
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    {gemsAvailableDates.map(d => (
                      <option key={d} value={d}>{formatPrettyDate(d)}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* 25-City Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>CITY (25):</span>
                <select
                  value={gemsCityFilter}
                  onChange={e => setGemsCityFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <option value="All">All 25 Cities</option>
                  {gemsTargetCities.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              {/* 5-SKU Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>SKU:</span>
                <select
                  value={gemsSkuFilter}
                  onChange={e => setGemsSkuFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <option value="All">All 5 SKUs</option>
                  {gemsTargetSkus.map(s => (
                    <option key={s.id} value={s.id}>{s.shortName}</option>
                  ))}
                </select>
              </div>

              {/* Stock Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>STOCK:</span>
                <select
                  value={gemsStockFilter}
                  onChange={e => setGemsStockFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <option value="All">All Status</option>
                  <option value="instock">✓ In Stock Only</option>
                  <option value="oos">⛔ Out of Stock Only</option>
                </select>
              </div>
            </>
          ) : activeSubTab === 'live_agent' ? (
            <>
              {/* Live Agent City Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>CITY:</span>
                <select
                  value={liveCityFilter}
                  onChange={e => setLiveCityFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {liveDistinctCities.map(c => (
                    <option key={c} value={c}>{c === 'All' ? 'All Metros' : formatCity(c)}</option>
                  ))}
                </select>
              </div>

              {/* Live Agent Category Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>OIL TYPE:</span>
                <select
                  value={liveCategoryFilter}
                  onChange={e => setLiveCategoryFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {liveDistinctCategories.map(cat => (
                    <option key={cat} value={cat}>{cat === 'All' ? 'All Oil Types' : cat}</option>
                  ))}
                </select>
              </div>

              {/* Live Agent Brand Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>BRAND:</span>
                <select
                  value={liveBrandFilter}
                  onChange={e => setLiveBrandFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {liveDistinctBrands.map(b => (
                    <option key={b} value={b}>{b === 'All' ? 'All Brands' : b}</option>
                  ))}
                </select>
              </div>

              {/* Live Agent Stock Status Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>STOCK:</span>
                <select
                  value={liveStockFilter}
                  onChange={e => setLiveStockFilter(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <option value="All">All Status</option>
                  <option value="instock">✓ In Stock Only</option>
                  <option value="oos">⛔ Out of Stock Only</option>
                </select>
              </div>
            </>
          ) : (
            <>
              {/* City Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>CITY:</span>
                <select
                  value={selectedCity}
                  onChange={e => setSelectedCity(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {allCities.map(c => (
                    <option key={c} value={c}>{formatCity(c)}</option>
                  ))}
                </select>
              </div>

              {/* Product Filter */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>PRODUCT:</span>
                <select
                  value={selectedProduct}
                  onChange={e => setSelectedProduct(e.target.value)}
                  style={{
                    background: '#0f172a',
                    color: '#f1f5f9',
                    border: '1px solid #334155',
                    borderRadius: 6,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  <option value="All">All Products</option>
                  {activeSubTab === 'competitors'
                    ? allCompProducts.filter(p => p !== 'All').map(p => <option key={p} value={p}>{p}</option>)
                    : allInstaProducts.filter(p => p !== 'All').map(p => <option key={p} value={p}>{p}</option>)
                  }
                </select>
              </div>
            </>
          )}

          {/* Search Box */}
          <input
            type="text"
            placeholder="Search SKU / City..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{
              background: '#0f172a',
              border: '1px solid #334155',
              borderRadius: 6,
              color: '#f1f5f9',
              padding: '4px 10px',
              fontSize: 12,
              width: 150
            }}
          />

          {/* Export CSV Button */}
          {activeSubTab === 'gems_gold_25' && (
            <CSVButton makeRows={exportGemsGoldCSV} filename={`gems_gold_25cities_${gemsSelectedDate || new Date().toISOString().split('T')[0]}.csv`} />
          )}
          {activeSubTab === 'live_agent' && (
            <CSVButton makeRows={exportLiveAgentCSV} filename={`instamart_live_agent_scan_${new Date().toISOString().split('T')[0]}.csv`} />
          )}
          {activeSubTab === 'competitors' && (
            <CSVButton makeRows={exportCompetitorsCSV} filename={`competitor_price_tracking_${dayD}.csv`} />
          )}
          {activeSubTab === 'insta_avail' && (
            <CSVButton makeRows={exportInstaAvailabilityCSV} filename={`instamart_availability_tracking_${instaD}.csv`} />
          )}
        </div>
      </div>

      {/* CONTENT AREA BASED ON SUB-TAB */}
      <div style={{
        background: '#1e293b',
        borderRadius: '0 0 12px 12px',
        border: '1px solid #334155',
        overflow: 'hidden',
        marginBottom: 24,
        padding: activeSubTab === 'trends' ? 20 : 0
      }}>
        {/* SUB-TAB 0: LIVE CHANNEL INVENTORY FROM GOOGLE SHEETS (INSTA-INV / BLINKIT-INV / AMAZON VENDOR-INV) */}
        {activeSubTab === 'channel_inv' && (
          <div style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, color: '#f8fafc', fontWeight: 800 }}>
                  Live Q-Commerce &amp; E-Commerce Stock Snapshot
                </h2>
                <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                  Powered by live <strong>Insta-Inv</strong>, <strong>Blinkit-Inv</strong>, and <strong>Amazon Vendor-Inv</strong> sheets ({feed?.lastSynced ? `synced ${new Date(feed.lastSynced).toLocaleTimeString()}` : feed?.loading ? 'syncing live feeds…' : 'ready'})
                </div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 16 }}>
              {channelInvPlatformStats.map(p => (
                <div
                  key={p.platform}
                  onClick={() => setChannelInvPlatform(curr => curr === p.platform ? 'All' : p.platform)}
                  style={{
                    background: channelInvPlatform === p.platform ? 'rgba(59,130,246,0.14)' : '#0f172a',
                    border: `1px solid ${channelInvPlatform === p.platform ? '#3b82f6' : '#334155'}`,
                    borderRadius: 10,
                    padding: '12px 14px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: '#f8fafc', fontSize: 13 }}>{p.platform}</strong>
                    <span style={{ fontSize: 11, color: '#64748b' }}>{p.latestDate}</span>
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: '#38bdf8', marginTop: 6 }}>
                    {Math.round(p.units).toLocaleString()} units
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                    {p.nodes.toLocaleString()} SKU/store nodes · <span style={{ color: p.oos > 0 ? '#dc2626' : '#15803d', fontWeight: 700 }}>{p.oos} OOS</span>
                    {p.openPoQty > 0 ? ` · ${Math.round(p.openPoQty).toLocaleString()} open PO` : ''}
                  </div>
                  <div style={{ fontSize: 11, color: '#475569', marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span>91d RR: <strong style={{ color: '#0369a1' }}>{p.rr91d.toFixed(1)}/d</strong> ({Math.round(p.sales91dUnits).toLocaleString()}u)</span>
                    <span>DOH: <strong style={{ color: p.doh91d != null && p.doh91d < 14 ? '#b45309' : '#15803d' }}>{p.doh91d != null ? `${p.doh91d.toFixed(1)}d` : '—'}</strong></span>
                  </div>
                </div>
              ))}
            </div>

            <DataTable
              columns={channelInvColumns}
              rows={filteredChannelInventory}
              pageSize={15}
              filename="channel_live_stock_snapshot.csv"
              emptyMessage={feed?.loading ? 'Loading live channel inventory snapshots…' : 'No channel stock records match the selected filters.'}
            />
          </div>
        )}

        {/* SUB-TAB 1: GEM'S GOLD 25-CITY LIVE MATRIX & CHANGE ALERTS */}
        {activeSubTab === 'gems_gold_25' && (
          <div>
            {/* Top Banner with Alert Notification Feed */}
            <div style={{
              padding: '16px 20px',
              background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 41, 59, 0.85) 100%)',
              borderBottom: '1px solid #334155',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 16
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontSize: 22 }}>💎</span>
                  <div>
                    <h2 style={{ margin: 0, fontSize: 16, color: '#f8fafc', fontWeight: 800 }}>
                      GEM'S GOLD • 25-City Instamart Price &amp; Stock Intelligence
                    </h2>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>
                      Tracking <strong>5 Core Groundnut Oil SKUs</strong> across <strong>25 target cities</strong> • Day: <strong>{formatPrettyDate(gemsSelectedDate || gemsGoldLive?.date)}</strong>
                      {gemsGoldLive?.dataStatus === 'UNVERIFIED' && <div role="status" style={{ marginTop: 8, color: '#fbbf24', fontWeight: 700 }}>⚠ Monitoring feed is unverified: prices and stock are unknown until a live source is connected.</div>}
                    </div>
                  </div>
                </div>
              </div>

              {/* KPI Stat Chips & Live Refresh Button */}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <button
                  onClick={loadData}
                  disabled={isRefreshing}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 16px',
                    borderRadius: 8,
                    background: isRefreshing ? '#0f172a' : 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                    border: '1px solid #3b82f6',
                    color: '#ffffff',
                    fontSize: 13,
                    fontWeight: 800,
                    cursor: isRefreshing ? 'wait' : 'pointer',
                    boxShadow: '0 0 15px rgba(59, 130, 246, 0.35)',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <span style={{ fontSize: 16 }}>{isRefreshing ? '⏳' : '⚡'}</span>
                  {isRefreshing ? 'Refreshing Feeds...' : 'LIVE REFRESH SCAN'}
                </button>

                <div style={{ background: '#0f172a', padding: '8px 14px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Active Cities</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#38bdf8' }}>{gemsKPIs.totalCities} Cities</div>
                </div>
                <div style={{ background: '#0f172a', padding: '8px 14px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>In Stock Pairs</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#4ade80' }}>{gemsGoldLive?.dataStatus === 'UNVERIFIED' ? 'Unknown' : `${gemsKPIs.inStock} / ${gemsKPIs.total}`}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '8px 14px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Out of Stock</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#f87171' }}>{gemsGoldLive?.dataStatus === 'UNVERIFIED' ? 'Unknown' : `${gemsKPIs.oos} (${gemsKPIs.oosPct ?? '—'}%)`}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '8px 14px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Avg Bottle 1L</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#facc15' }}>{gemsGoldLive?.dataStatus === 'UNVERIFIED' ? '—' : `₹${gemsKPIs.avgBottle1L}`}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '8px 14px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Avg Pouch 1L</div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#c084fc' }}>{gemsGoldLive?.dataStatus === 'UNVERIFIED' ? '—' : `₹${gemsKPIs.avgPouch1L}`}</div>
                </div>
              </div>
            </div>

            {/* LIVE ALERTS NOTIFICATION BANNER */}
            {gemsAlerts.length > 0 && (
              <div style={{
                margin: 16,
                padding: '12px 16px',
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                borderRadius: 8
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 16 }}>🚨</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: '#f87171' }}>
                    Verified Instamart Change Alerts
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10 }}>
                  {gemsAlerts.map((alert, idx) => (
                    <div
                      key={idx}
                      style={{
                        background: '#0f172a',
                        padding: '8px 12px',
                        borderRadius: 6,
                        border: '1px solid #334155',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#38bdf8' }}>{alert.city}</span>
                        <span style={{ fontSize: 10, color: '#94a3b8' }}>{alert.type}</span>
                      </div>
                      <div style={{ fontSize: 12, color: '#f1f5f9', fontWeight: 600 }}>{alert.message}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 25-CITY AVAILABILITY MATRIX OVERVIEW & ARCHITECTURE STRATEGY */}
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #334155', background: '#0b1329' }}>
              
              {/* Architecture Strategy Banner */}
              <div style={{
                background: 'linear-gradient(90deg, rgba(30, 41, 59, 0.95) 0%, rgba(15, 23, 42, 0.98) 100%)',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: '12px 16px',
                marginBottom: 16,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 12
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ background: 'rgba(59, 130, 246, 0.2)', color: '#38bdf8', padding: '6px 10px', borderRadius: 8, fontSize: 16 }}>
                    🛰️
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>Hyper-Local Dark Store Feed Monitor</span>
                      <span style={{
                        fontSize: 10,
                        background: gemsGoldLive?.dataStatus === 'VERIFIED' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                        color: gemsGoldLive?.dataStatus === 'VERIFIED' ? '#4ade80' : '#fbbf24',
                        padding: '2px 6px',
                        borderRadius: 4,
                        border: `1px solid ${gemsGoldLive?.dataStatus === 'VERIFIED' ? 'rgba(34, 197, 94, 0.3)' : 'rgba(245, 158, 11, 0.35)'}`,
                        fontWeight: 700,
                      }}>
                        {gemsGoldLive?.dataStatus === 'VERIFIED' ? '● Verified Live Dark Store Feed' : '⚠ Feed Unverified / Awaiting Sync'}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                      Status: {gemsGoldLive?.sourceStatus || 'Static snapshot'} · Live sheet Competitor &amp; Instamart tracking tabs remain active below
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
                  <div style={{ background: '#0f172a', padding: '4px 8px', borderRadius: 6, border: '1px solid #334155' }}>
                    <span style={{ color: '#94a3b8' }}>Configured Cities: </span>
                    <strong style={{ color: '#38bdf8' }}>{gemsTargetCities.length} Hubs</strong>
                  </div>
                  <div style={{ background: '#0f172a', padding: '4px 8px', borderRadius: 6, border: '1px solid #334155' }}>
                    <span style={{ color: '#94a3b8' }}>Known Stock Observations: </span>
                    <strong style={{ color: gemsKPIs.inStock + gemsKPIs.oos > 0 ? '#4ade80' : '#fbbf24' }}>{gemsKPIs.inStock + gemsKPIs.oos} / {gemsKPIs.total}</strong>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, color: '#f1f5f9', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 18 }}>📍</span> 25-City Quick Stock Health Grid
                    <span style={{
                      fontSize: 11,
                      background: gemsGoldLive?.dataStatus === 'VERIFIED' ? 'rgba(34, 197, 94, 0.15)' : 'rgba(100, 116, 139, 0.2)',
                      color: gemsGoldLive?.dataStatus === 'VERIFIED' ? '#4ade80' : '#94a3b8',
                      border: `1px solid ${gemsGoldLive?.dataStatus === 'VERIFIED' ? 'rgba(34, 197, 94, 0.3)' : 'rgba(100, 116, 139, 0.35)'}`,
                      padding: '2px 8px',
                      borderRadius: 12,
                      fontWeight: 700,
                    }}>
                      {gemsGoldLive?.dataStatus === 'VERIFIED' ? '● Verified Live' : '○ No Verified Stock Feed'}
                    </span>
                  </h3>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                    Configured 25 Swiggy Instamart cities ({gemsKPIs.unknown} awaiting authorized observation)
                  </div>
                </div>

                {/* Region Filter Chips */}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {[
                    { id: 'All', label: 'All Regions (25)' },
                    { id: 'Tamil Nadu & Puducherry', label: 'Tamil Nadu & PY (15)' },
                    { id: 'Karnataka', label: 'Karnataka (2)' },
                    { id: 'Andhra & Telangana', label: 'AP & Telangana (5)' },
                    { id: 'Maharashtra & Goa', label: 'MH & Goa (3)' },
                    { id: 'Kerala', label: 'Kerala (1)' }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setGridRegionFilter(tab.id)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: 'pointer',
                        background: gridRegionFilter === tab.id ? '#3b82f6' : '#1e293b',
                        color: gridRegionFilter === tab.id ? '#ffffff' : '#94a3b8',
                        border: '1px solid ' + (gridRegionFilter === tab.id ? '#60a5fa' : '#334155'),
                        transition: 'all 0.15s ease'
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Sub-Filters: Stock Health Status */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>Filter Health:</span>
                  {[
                    { id: 'All', label: 'All Status' },
                    { id: 'full', label: '🟢 5/5 In Stock' },
                    { id: 'oos', label: '🟡 Has Out of Stock' }
                  ].map(h => (
                    <button
                      key={h.id}
                      onClick={() => setGridHealthFilter(h.id)}
                      style={{
                        padding: '3px 8px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        cursor: 'pointer',
                        background: gridHealthFilter === h.id ? '#334155' : 'transparent',
                        color: gridHealthFilter === h.id ? '#38bdf8' : '#94a3b8',
                        border: '1px solid ' + (gridHealthFilter === h.id ? '#0284c7' : '#334155')
                      }}
                    >
                      {h.label}
                    </button>
                  ))}
                </div>

                <div style={{ fontSize: 11, color: '#94a3b8' }}>
                  Click any city card to filter table or inspect store details
                </div>
              </div>

              {/* 25 Cities Grid Cards */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                gap: 12,
                maxHeight: 390,
                overflowY: 'auto',
                paddingRight: 4
              }}>
                {gemsCitySummaries
                  .filter(c => {
                    if (gridRegionFilter !== 'All' && c.region !== gridRegionFilter) return false
                    if (gridHealthFilter === 'full' && c.inStockCount !== c.totalSkus) return false
                    if (gridHealthFilter === 'oos' && c.inStockCount === c.totalSkus) return false
                    if (searchQuery.trim()) {
                      const q = searchQuery.toLowerCase()
                      return c.cityName.toLowerCase().includes(q) || c.area.toLowerCase().includes(q) || c.state.toLowerCase().includes(q)
                    }
                    return true
                  })
                  .map(c => {
                    const allInStock = c.inStockCount === c.totalSkus
                    const allUnknown = c.skus.every(s => s.inStock == null)
                    const isSelected = gemsCityFilter === c.cityId
                    return (
                      <div
                        key={c.cityId}
                        style={{
                          background: isSelected ? 'rgba(59, 130, 246, 0.18)' : '#0f172a',
                          border: '1px solid ' + (isSelected ? '#3b82f6' : allUnknown || allInStock ? '#334155' : 'rgba(234, 179, 8, 0.4)'),
                          borderRadius: 8,
                          padding: '12px 14px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                          transition: 'all 0.15s ease',
                          boxShadow: isSelected ? '0 0 0 1px #3b82f6' : 'none'
                        }}
                      >
                        {/* Header: City Name & Delivery Time */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontWeight: 800, fontSize: 14, color: '#f8fafc' }}>{c.cityName}</span>
                              {c.deliveryMin && (
                                <span style={{ fontSize: 10, background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', padding: '1px 5px', borderRadius: 4, fontWeight: 700 }}>
                                  ⚡ {c.deliveryMin}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span>📍</span> {c.area} • <span style={{ color: '#64748b' }}>{c.state}</span>
                            </div>
                          </div>

                          {/* Stock fraction badge */}
                          <span style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: allUnknown ? 'rgba(100, 116, 139, 0.2)' : allInStock ? 'rgba(34, 197, 94, 0.15)' : 'rgba(234, 179, 8, 0.15)',
                            color: allUnknown ? '#94a3b8' : allInStock ? '#4ade80' : '#facc15',
                            border: '1px solid ' + (allUnknown ? 'rgba(100, 116, 139, 0.3)' : allInStock ? 'rgba(34, 197, 94, 0.3)' : 'rgba(234, 179, 8, 0.3)'),
                            whiteSpace: 'nowrap'
                          }}>
                            {allUnknown ? 'Awaiting Feed' : `${c.inStockCount}/${c.totalSkus} In Stock`}
                          </span>
                        </div>

                        {/* GPS Anchors & Dark Store Coverage Badge */}
                        <div style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 10,
                          background: 'rgba(15, 23, 42, 0.6)',
                          padding: '3px 6px',
                          borderRadius: 4,
                          border: '1px solid #1e293b'
                        }}>
                          <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>
                            🛰️ {c.lat?.toFixed(4)}, {c.lng?.toFixed(4)}
                          </span>
                          <span style={{ color: '#94a3b8' }}>
                            ⭕ {c.radiusKm || '—'}km radius • <span style={{ color: '#c084fc' }}>{c.premium || 1.0}x</span>
                          </span>
                        </div>

                        {/* SKU Price & Stock Pills */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4, marginTop: 2 }}>
                          {c.skus.map(s => {
                            const label = s.shortName.replace('Bottle ', 'B-').replace('Pouch ', 'P-').replace('Spray ', 'S-')
                            const isUnknown = s.inStock == null
                            return (
                              <div
                                key={s.skuId}
                                title={`${s.shortName}: ${s.stockStatus} • Selling: ₹${s.sellingPrice || '—'} (MRP ₹${s.mrp || '—'})`}
                                style={{
                                  fontSize: 10,
                                  padding: '3px 4px',
                                  borderRadius: 4,
                                  background: isUnknown ? 'rgba(100, 116, 139, 0.14)' : s.inStock ? 'rgba(34, 197, 94, 0.08)' : 'rgba(239, 68, 68, 0.12)',
                                  color: isUnknown ? '#94a3b8' : s.inStock ? '#4ade80' : '#f87171',
                                  border: '1px solid ' + (isUnknown ? 'rgba(100, 116, 139, 0.25)' : s.inStock ? 'rgba(34, 197, 94, 0.2)' : 'rgba(239, 68, 68, 0.3)'),
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  textAlign: 'center'
                                }}
                              >
                                <span style={{ fontSize: 9, color: '#94a3b8', fontWeight: 600 }}>{label}</span>
                                <span style={{ fontWeight: 700 }}>{isUnknown ? 'Pending' : s.inStock ? `₹${s.sellingPrice || '—'}` : 'OOS'}</span>
                              </div>
                            )
                          })}
                        </div>

                        {/* Bottom Actions: Filter / Inspect */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, paddingTop: 6, borderTop: '1px solid #1e293b' }}>
                          <button
                            onClick={() => setGemsCityFilter(isSelected ? 'All' : c.cityId)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              color: isSelected ? '#60a5fa' : '#94a3b8',
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: 'pointer',
                              padding: 0,
                              textDecoration: 'underline'
                            }}
                          >
                            {isSelected ? '✓ Showing in Table' : 'Filter Table'}
                          </button>

                          <button
                            onClick={() => setInspectingCity(c)}
                            style={{
                              background: 'rgba(59, 130, 246, 0.15)',
                              border: '1px solid rgba(59, 130, 246, 0.3)',
                              color: '#38bdf8',
                              fontSize: 10,
                              fontWeight: 700,
                              cursor: 'pointer',
                              borderRadius: 4,
                              padding: '3px 8px'
                            }}
                          >
                            🔍 Inspect Store
                          </button>
                        </div>
                      </div>
                    )
                  })}
              </div>
            </div>

            {/* DARK STORE INSPECTOR MODAL */}
            {inspectingCity && (
              <div style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background: 'rgba(0, 0, 0, 0.75)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
                padding: 16
              }}>
                <div style={{
                  background: '#0f172a',
                  border: '1px solid #3b82f6',
                  borderRadius: 12,
                  width: '100%',
                  maxWidth: 680,
                  boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                  overflow: 'hidden'
                }}>
                  {/* Modal Header */}
                  <div style={{
                    padding: '16px 20px',
                    background: 'linear-gradient(90deg, #1e293b 0%, #0f172a 100%)',
                    borderBottom: '1px solid #334155',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16, color: '#f8fafc', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>📍</span> Swiggy Instamart POD: {inspectingCity.cityName}
                        <span style={{ fontSize: 11, background: 'rgba(245, 158, 11, 0.15)', color: '#fbbf24', padding: '2px 6px', borderRadius: 4, fontWeight: 700 }}>
                          ⚡ {inspectingCity.deliveryMin} ETA
                        </span>
                      </h3>
                      <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>
                        Store Location: {inspectingCity.area} • {inspectingCity.state}
                      </div>
                    </div>
                    <button
                      onClick={() => setInspectingCity(null)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#94a3b8',
                        fontSize: 20,
                        cursor: 'pointer',
                        padding: '4px 8px'
                      }}
                    >
                      ✕
                    </button>
                  </div>

                  {/* Geolocation Dark Store Parameters */}
                  <div style={{
                    padding: '10px 20px',
                    background: '#111e38',
                    borderBottom: '1px solid #1e293b',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 11,
                    flexWrap: 'wrap',
                    gap: 10
                  }}>
                    <span style={{ color: '#38bdf8' }}>
                      🛰️ <b>Spoofed GPS:</b> {inspectingCity.lat?.toFixed(4)}, {inspectingCity.lng?.toFixed(4)}
                    </span>
                    <span style={{ color: '#cbd5e1' }}>
                      ⭕ <b>Coverage Radius:</b> {inspectingCity.radiusKm || 30} KM
                    </span>
                    <span style={{ color: '#c084fc' }}>
                      💎 <b>Regional Index:</b> {inspectingCity.premium || 1.0}x
                    </span>
                    <span style={{ color: '#4ade80', fontWeight: 700 }}>
                      🔒 <b>Dark Store:</b> Locked
                    </span>
                  </div>

                  {/* Modal Content: 5 SKUs Breakdown */}
                  <div style={{ padding: '16px 20px', maxHeight: '60vh', overflowY: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0' }}>5 GEM'S GOLD Tracked SKUs</span>
                      <span style={{ fontSize: 11, color: '#4ade80', fontWeight: 600 }}>
                        {inspectingCity.inStockCount}/{inspectingCity.totalSkus} Available in Store
                      </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {inspectingCity.skus.map(s => (
                        <div
                          key={s.skuId}
                          style={{
                            background: '#1e293b',
                            borderRadius: 8,
                            border: '1px solid ' + (s.inStock ? '#334155' : 'rgba(239, 68, 68, 0.4)'),
                            padding: '12px 14px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 10
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{s.skuName}</div>
                            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2, display: 'flex', gap: 10 }}>
                              <span>Pack: <b>{s.packType}</b> ({s.volumeMl}ml)</span>
                              <span>Discount: <b style={{ color: '#4ade80' }}>{s.discount}</b></span>
                              {s.rating != null && <span>Rating: <b style={{ color: '#fbbf24' }}>★ {s.rating}</b></span>}
                            </div>
                          </div>

                          <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                              <span style={{ fontSize: 16, fontWeight: 800, color: s.inStock ? '#38bdf8' : '#94a3b8' }}>
                                ₹{s.sellingPrice || '—'}
                              </span>
                              {s.mrp && (
                                <span style={{ fontSize: 11, color: '#64748b', textDecoration: 'line-through' }}>
                                  ₹{s.mrp}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: 4,
                                background: s.inStock == null ? 'rgba(100, 116, 139, 0.2)' : s.inStock ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                color: s.inStock == null ? '#94a3b8' : s.inStock ? '#4ade80' : '#f87171'
                              }}>
                                {s.stockStatus}
                              </span>
                              <button
                                onClick={() => toggleSkuStock(inspectingCity.cityId, s.skuId)}
                                style={{
                                  background: s.inStock ? 'rgba(239, 68, 68, 0.12)' : 'rgba(34, 197, 94, 0.12)',
                                  border: '1px solid ' + (s.inStock ? 'rgba(239, 68, 68, 0.35)' : 'rgba(34, 197, 94, 0.35)'),
                                  color: s.inStock ? '#f87171' : '#4ade80',
                                  padding: '2px 8px',
                                  borderRadius: 4,
                                  fontSize: 10,
                                  fontWeight: 700,
                                  cursor: 'pointer'
                                }}
                                title="Click to toggle live stock status for this dark store"
                              >
                                {s.inStock ? 'Mark OOS' : 'Mark In Stock'}
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Modal Footer */}
                  <div style={{
                    padding: '12px 20px',
                    background: '#0b1329',
                    borderTop: '1px solid #334155',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>
                        Status: {gemsGoldLive?.dataStatus === 'VERIFIED' ? 'Verified Dark Store Snapshot' : 'Awaiting Verified Observation Feed'}
                      </span>
                      {Object.keys(customOverrides).length > 0 && (
                        <button
                          onClick={resetAllOverrides}
                          style={{
                            background: 'rgba(239, 68, 68, 0.15)',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            color: '#f87171',
                            padding: '2px 8px',
                            borderRadius: 4,
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                          title="Reset manual overrides to server snapshot"
                        >
                          ↺ Reset Overrides ({Object.keys(customOverrides).length})
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        setGemsCityFilter(inspectingCity.cityId)
                        setInspectingCity(null)
                      }}
                      style={{
                        background: '#3b82f6',
                        border: 'none',
                        color: '#ffffff',
                        padding: '6px 14px',
                        borderRadius: 6,
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      Filter Table to {inspectingCity.cityName}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* DETAILED 25-CITY TABLE (SHOWS ALL 25 CITIES & 125 SKUs) */}
            <div style={{ padding: '8px 20px', background: '#0f172a', borderBottom: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>
                  {gemsCityFilter === 'All' ? 'Showing All 25 Cities (125 SKUs Matrix)' : `Filtered: ${gemsCityFilter} (${filteredGemsRows.length} SKUs)`}
                </span>
                {gemsCityFilter !== 'All' && (
                  <button
                    onClick={() => setGemsCityFilter('All')}
                    style={{
                      background: 'rgba(239, 68, 68, 0.15)',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      color: '#f87171',
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 4,
                      cursor: 'pointer'
                    }}
                  >
                    ✕ Clear Filter (Show All 25 Cities)
                  </button>
                )}
              </div>
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                Displaying <strong>{filteredGemsRows.length}</strong> SKU rows across dark stores
              </div>
            </div>

            <DataTable
              columns={gemsColumns}
              rows={filteredGemsRows}
              pageSize={125}
              initialPageSize={125}
              filename={`gems_gold_25cities_${gemsSelectedDate || new Date().toISOString().split('T')[0]}.csv`}
              emptyMessage="No GEM'S GOLD records matching the selected filters."
            />
          </div>
        )}

        {/* SUB-TAB 1: INSTAMART MARKET FEED */}
        {activeSubTab === 'live_agent' && (
          <div>
            {/* Live Agent Top Meta & Mini KPI Banner */}
            <div style={{
              padding: '14px 18px',
              background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.9) 0%, rgba(30, 41, 59, 0.7) 100%)',
              borderBottom: '1px solid #334155',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 14
            }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 16 }}>🤖</span>
                  <span style={{ fontSize: 14, fontWeight: 700, color: '#f8fafc' }}>
                    Automated Swiggy Instamart Monitor Agent Feed
                  </span>
                  <span style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: liveAgentAllRecords.length > 0 ? 'rgba(34, 197, 94, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                    color: liveAgentAllRecords.length > 0 ? '#4ade80' : '#fbbf24',
                    border: `1px solid ${liveAgentAllRecords.length > 0 ? 'rgba(34, 197, 94, 0.3)' : 'rgba(245, 158, 11, 0.3)'}`
                  }}>
                    {liveAgentAllRecords.length > 0 ? `● ${liveAgentAllRecords.length} LIVE RECORDS` : '⚠ AWAITING AUTHORIZED FEED'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
                  Last Auto-Scan: <strong>{liveAgentKPIs.lastUpdated ? new Date(liveAgentKPIs.lastUpdated).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Today'}</strong> • Hubs: <strong>Bangalore, Chennai, Hyderabad, Mumbai, Delhi</strong> • <code>npm run monitor:instamart</code>
                </div>
              </div>

              {/* Quick Stat Badges */}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ background: '#0f172a', padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Total SKUs</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>{liveAgentKPIs.total}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Avg Price / L</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#22c55e' }}>₹{liveAgentKPIs.avgPricePerL}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>In Stock</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#4ade80' }}>{liveAgentKPIs.inStockCount}</div>
                </div>
                <div style={{ background: '#0f172a', padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Out of Stock</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#f87171' }}>{liveAgentKPIs.oosCount} ({liveAgentKPIs.oosRate}%)</div>
                </div>
                <div style={{ background: '#0f172a', padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', fontWeight: 600 }}>Brands</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#c084fc' }}>{liveAgentKPIs.brandsCount}</div>
                </div>
              </div>
            </div>

            {/* Table */}
            <DataTable
              columns={liveAgentColumns}
              rows={filteredLiveAgentRows}
              pageSize={20}
              filename={`instamart_live_agent_${new Date().toISOString().split('T')[0]}.csv`}
              emptyMessage="No Instamart SKUs match the selected filters."
            />
          </div>
        )}

        {/* SUB-TAB 1: COMPETITOR PRICE TRACKING */}
        {activeSubTab === 'competitors' && (
          <div>
            <div style={{ padding: '12px 16px', background: 'rgba(15, 23, 42, 0.6)', borderBottom: '1px solid #334155', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Comparing <strong>💎 Gem</strong> vs <strong>Jivo, Idhayam, Mr. Gold, VVD, Fortune, Gold winner, etc.</strong> across <strong>{filteredCompetitorRows.length}</strong> city-product pairs • <strong>Day D ({formatPrettyDate(dayD)})</strong> vs <strong>Day D-1 ({formatPrettyDate(dayDMinus1)})</strong> vs <strong>Day D-2 ({formatPrettyDate(dayDMinus2)})</strong>
              </div>
            </div>
            <DataTable
              columns={competitorColumns}
              rows={filteredCompetitorRows}
              pageSize={15}
              filename={`competitor_prices_${dayD}.csv`}
              emptyMessage="No competitor records matching the selected filters"
            />
          </div>
        )}

        {/* SUB-TAB 2: INSTAMART 3-DAY AVAILABILITY TRACKER */}
        {activeSubTab === 'insta_avail' && (
          <div>
            <div style={{ padding: '12px 16px', background: 'rgba(15, 23, 42, 0.6)', borderBottom: '1px solid #334155', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ fontSize: 12, color: '#94a3b8' }}>
                Tracking <strong>{filteredInstaRows.length}</strong> SKUs across <strong>25 cities</strong> on Instamart • Multi-Day Window: <strong>{formatPrettyDate(instaD3)} (D-3) → {formatPrettyDate(instaD2)} (D-2) → {formatPrettyDate(instaD1)} (D-1) → {formatPrettyDate(instaD)} (Day D)</strong>
              </div>
              <div style={{ display: 'flex', gap: 8, fontSize: 11 }}>
                <span style={{ color: '#4ade80' }}>● {executiveKPIs.availCountD0} Available</span>
                <span style={{ color: '#f87171' }}>● {executiveKPIs.oosCountD0} OOS</span>
                <span style={{ color: '#facc15' }}>● {executiveKPIs.missingCount} Missing</span>
              </div>
            </div>
            <DataTable
              columns={instaColumns}
              rows={filteredInstaRows}
              pageSize={15}
              filename={`instamart_availability_${instaD}.csv`}
              emptyMessage="No Instamart records matching the selected filters"
            />
          </div>
        )}

        {/* SUB-TAB 3: ALERTS & STOCK SHIFTS */}
        {activeSubTab === 'alerts' && (
          <div style={{ padding: 20 }}>
            {/* Filter Pills */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
              {[
                { id: 'All', label: `All Alerts (${alertsList.length})` },
                { id: 'hikes', label: '🚀 Price Hikes' },
                { id: 'drops', label: '📉 Price Drops' },
                { id: 'newly_oos', label: '⛔ Newly Out of Stock' },
                { id: 'restocked', label: '🔄 Restocked SKUs' },
                { id: 'premium', label: '⚠️ High Premium vs Market' },
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => setAlertFilter(f.id)}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 6,
                    border: '1px solid ' + (alertFilter === f.id ? '#3b82f6' : '#334155'),
                    background: alertFilter === f.id ? '#3b82f6' : '#0f172a',
                    color: alertFilter === f.id ? '#ffffff' : '#94a3b8',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {alertsList.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#f1f5f9' }}>No Alerts in this Category</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>All tracked prices and stock statuses are stable.</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 12 }}>
                {alertsList.map((alert, idx) => {
                  const borderCol = alert.severity === 'danger' ? '#ef4444' : alert.severity === 'warning' ? '#eab308' : alert.severity === 'success' ? '#22c55e' : '#3b82f6'
                  return (
                    <div
                      key={idx}
                      style={{
                        background: '#0f172a',
                        border: `1px solid ${borderCol}50`,
                        borderLeft: `4px solid ${borderCol}`,
                        borderRadius: 8,
                        padding: '12px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: borderCol }}>{alert.type}</span>
                        <span style={{ fontSize: 11, color: '#94a3b8' }}>{formatCity(alert.city)}</span>
                      </div>
                      <div style={{ fontSize: 13, color: '#f1f5f9', fontWeight: 600 }}>{alert.product}</div>
                      <div style={{ fontSize: 12, color: '#94a3b8' }}>{alert.message}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB 4: VISUAL TRENDS & CHARTS */}
        {activeSubTab === 'trends' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* Chart 1: Price Comparison by City */}
            <div style={{ background: '#0f172a', padding: 16, borderRadius: 8, border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, color: '#f1f5f9' }}>Pet 1 L Price Comparison by City (Gem vs Competitors)</h3>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>Day D ({formatPrettyDate(dayD)}) benchmark across major markets</div>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart
                  data={competitorTrackingData.filter(r => r.product === 'Pet 1 L' && r.gemD !== null).slice(0, 10)}
                  margin={{ top: 10, right: 10, left: -10, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="city" stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={formatCity} angle={-25} textAnchor="end" />
                  <YAxis stroke="#64748b" tick={{ fontSize: 11 }} domain={['auto', 'auto']} tickFormatter={v => `₹${v}`} />
                  <ReTooltip
                    contentStyle={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9' }}
                    formatter={(val, name) => [`₹${val}`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 12, color: '#94a3b8' }} />
                  <Bar dataKey="gemD" name="💎 Gem" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="jivoD" name="Jivo" fill="#a855f7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="compAvg" name="Market Avg" fill="#eab308" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Chart 2: Instamart City Availability Heatmap / Bar */}
            <div style={{ background: '#0f172a', padding: 16, borderRadius: 8, border: '1px solid #334155' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, color: '#f1f5f9' }}>Instamart SKUs Available vs Out of Stock by City</h3>
                  <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>Stock health across top active cities on Instamart ({formatPrettyDate(instaD)})</div>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={300}>
                <BarChart
                  data={(() => {
                    const cityMap = {}
                    instaAvailabilityData.forEach(r => {
                      if (!cityMap[r.city]) cityMap[r.city] = { city: r.city, available: 0, oos: 0, missing: 0 }
                      if (r.isAvailD0) cityMap[r.city].available += 1
                      else if (r.isOosD0) cityMap[r.city].oos += 1
                      else cityMap[r.city].missing += 1
                    })
                    return Object.values(cityMap).sort((a, b) => b.available - a.available).slice(0, 12)
                  })()}
                  margin={{ top: 10, right: 10, left: -10, bottom: 20 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="city" stroke="#64748b" tick={{ fontSize: 11 }} tickFormatter={formatCity} angle={-25} textAnchor="end" />
                  <YAxis stroke="#64748b" tick={{ fontSize: 11 }} />
                  <ReTooltip contentStyle={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9' }} />
                  <Legend wrapperStyle={{ fontSize: 12, color: '#94a3b8' }} />
                  <Bar dataKey="available" name="✓ Available" fill="#22c55e" stackId="a" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="oos" name="⛔ Out of Stock" fill="#ef4444" stackId="a" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="missing" name="⚠️ Missing" fill="#eab308" stackId="a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>
    </>
  )
}