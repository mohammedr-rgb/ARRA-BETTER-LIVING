import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react'
import { parseCSV, parseMMDDDate, uniqueByPO, sumPOField, sumField, calcFillRate, loadCSVFromFile } from './lib/utils'
import { UserContext } from './lib/userContext'
import { SalesFeedProvider } from './lib/v2/salesFeedContext'
import { useSalesFeed } from './lib/v2/salesFeedState'
import { ErrorBoundary } from './components/ErrorBoundary'
import { DashboardSkeleton } from './components/ui'
import { getAuthToken } from './lib/auth'
import { toast } from './lib/toast'
import { matchGlobalPlatform } from './lib/rulebook'
import { PODetailsPage } from './components/PODetailsPage'
import { AuthGate, UserBadge } from './components/AuthGate'
import { CommandPalette } from './components/CommandPalette'
import { fetchAllSupplementalSheets } from './lib/ai/dashboardDataHub'
import aaraLogo from './assets/aara_logo_clean.png'

// Auto-reload once when a stale cached index.html tries to fetch a deleted chunk after a fresh deploy
function lazyWithRetry(importer) {
  return lazy(() =>
    importer().catch((err) => {
      const msg = String(err?.message || err || '')
      if (/dynamically imported module|Importing a module script failed|Loading chunk/i.test(msg)) {
        try {
          const key = 'arra_chunk_reload_at'
          const last = Number(sessionStorage.getItem(key) || 0)
          if (Date.now() - last > 15000) {
            sessionStorage.setItem(key, String(Date.now()))
            window.location.reload()
            return new Promise(() => {})
          }
        } catch {
          // ignore storage errors
        }
      }
      throw err
    }),
  )
}

const OverviewTab = lazyWithRetry(() => import('./tabs/OverviewTab'))
const DashboardTab = lazyWithRetry(() => import('./tabs/DashboardTab'))
const OrdersTab = lazyWithRetry(() => import('./tabs/OrdersTab'))
const InventoryTab = lazyWithRetry(() => import('./tabs/InventoryTab'))
const StockTab = lazyWithRetry(() => import('./tabs/StockTab'))
const LogisticsTab = lazyWithRetry(() => import('./tabs/LogisticsTab'))
const DispatchTab = lazyWithRetry(() => import('./tabs/DispatchTab'))
const ReportsTab = lazyWithRetry(() => import('./tabs/ReportsTab'))
const FinanceTab = lazyWithRetry(() => import('./tabs/FinanceTab'))
const JioMartTab = lazyWithRetry(() => import('./tabs/JioMartTab'))
const PerformanceTab = lazyWithRetry(() => import('./tabs/PerformanceTab'))
const SettingsTab = lazyWithRetry(() => import('./tabs/SettingsTab'))
const SalesTab = lazyWithRetry(() => import('./tabs/SalesTab'))
const PricingTab = lazyWithRetry(() => import('./tabs/PricingTab'))
const AdsTab = lazyWithRetry(() => import('./tabs/AdsTab'))
const AIAgentDrawer = lazyWithRetry(() => import('./components/AIAgentDrawer'))

const API_URL = 'https://script.google.com/macros/s/AKfycbyTPATdTTq6ZOUHDyG37foHyVZgTfIfCBxjTSxs3vbbECkeAHUTTUrrOttSpKKCOVqMjA/exec'
const FALLBACK_SHEET_URL = 'https://docs.google.com/spreadsheets/d/14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI/export?format=csv&gid=1664329820'

const STORAGE_KEY_CSV = 'arra_cached_raw_csv_v2'
const STORAGE_KEY_TIME = 'arra_cached_time_v2'

function DashboardInner({ authUser, onLogout }) {
  const salesFeed = useSalesFeed()
  const [data, setData] = useState(() => {
    try {
      const cached = localStorage.getItem(STORAGE_KEY_CSV)
      if (cached) {
        const parsed = parseCSV(cached)
        if (parsed.length > 0) return parsed
      }
    } catch {
      // ignore
    }
    return []
  })
  const [rawCSV, setRawCSV] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY_CSV) || '' } catch { return '' }
  })
  const [loading, setLoading] = useState(() => {
    try {
      const cached = localStorage.getItem(STORAGE_KEY_CSV)
      return !cached
    } catch { return true }
  })
  const [error, setError] = useState(null)
  const [lastUpdated, setLastUpdated] = useState(() => {
    try {
      const t = localStorage.getItem(STORAGE_KEY_TIME)
      return t ? new Date(t) : null
    } catch { return null }
  })
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [dataSource, setDataSource] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_CSV) ? 'cached' : null
    } catch { return null }
  })
  const [tab, setTab] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('tab') || 'dashboard'
  })
  const [userEmail, setUserEmail] = useState(() => authUser?.email || 'mohammed.r@gemedible.com')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [globalPlatform, setGlobalPlatform] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('platform') || 'All'
  })
  const [viewPO, setViewPO] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    return params.get('po') || null
  })
  const [autoRefresh, setAutoRefresh] = useState(0) // 0 = off, 5/15/30 = minutes
  const [cmdOpen, setCmdOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('arra_theme_v1') || 'light' } catch { return 'light' }
  })
  const [drillContext, setDrillContext] = useState(() => {
    const params = new URLSearchParams(window.location.search)
    const from = params.get('from') || ''
    const to = params.get('to') || ''
    const brand = params.get('brand') || ''
    return (from || to || brand) ? { from, to, brand, nonce: 0 } : null
  })
  const [extraData, setExtraData] = useState(null)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try { localStorage.setItem('arra_theme_v1', theme) } catch { /* ignore */ }
  }, [theme])
  const [syncingSupplemental, setSyncingSupplemental] = useState(false)
  const hasDataRef = useRef(data.length > 0)
  useEffect(() => { hasDataRef.current = data.length > 0 }, [data.length])

  const refreshSupplemental = useCallback(async (force = false) => {
    if (syncingSupplemental || (extraData && !force)) return extraData
    setSyncingSupplemental(true)
    try {
      const res = await fetchAllSupplementalSheets()
      setExtraData(res)
      return res
    } finally {
      setSyncingSupplemental(false)
    }
  }, [syncingSupplemental, extraData])

  useEffect(() => {
    let active = true
    fetchAllSupplementalSheets()
      .then((res) => { if (active) setExtraData(res) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  // URL deep linking
  const updateURL = useCallback((newTab, newPlatform, newPO = undefined) => {
    const params = new URLSearchParams(window.location.search)
    params.set('tab', newTab)
    params.delete('subtab')
    if (newPlatform && newPlatform !== 'All') params.set('platform', newPlatform)
    else params.delete('platform')
    if (newPO === null) params.delete('po')
    else if (typeof newPO === 'string' && newPO) params.set('po', newPO)
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`)
  }, [])

  const handleTabChange = useCallback((newTab, opts = null) => {
    setViewPO(null)
    setTab(newTab)
    const nextPlat = opts?.platform !== undefined ? opts.platform : globalPlatform
    if (opts?.platform !== undefined) setGlobalPlatform(opts.platform)
    if (opts?.from || opts?.to || opts?.brand) {
      setDrillContext({ from: opts.from || '', to: opts.to || '', brand: opts.brand || '', nonce: Date.now() })
    }
    updateURL(newTab, nextPlat, null)
  }, [globalPlatform, updateURL])

  const handlePlatformChange = useCallback((newPlatform) => {
    setGlobalPlatform(newPlatform)
    updateURL(tab, newPlatform)
  }, [tab, updateURL])

  const openPO = useCallback((row) => {
    const po = row && row['PO Number']
    if (po) {
      setViewPO(po)
      updateURL(tab, globalPlatform, po)
    }
  }, [tab, globalPlatform, updateURL])

  const openPOByNumber = useCallback((po) => {
    if (po) {
      setViewPO(po)
      updateURL(tab, globalPlatform, po)
    }
  }, [tab, globalPlatform, updateURL])

  const closePO = useCallback(() => {
    setViewPO(null)
    updateURL(tab, globalPlatform, null)
  }, [tab, globalPlatform, updateURL])

  const persistData = useCallback((csvText, parsed, source) => {
    setRawCSV(csvText)
    setData(parsed)
    const now = new Date()
    setLastUpdated(now)
    setDataSource(source)
    setError(null)
    setLoading(false)
    setIsRefreshing(false)
    try {
      localStorage.setItem(STORAGE_KEY_CSV, csvText)
      localStorage.setItem(STORAGE_KEY_TIME, now.toISOString())
    } catch (e) {
      console.warn('LocalStorage save error', e)
    }
  }, [])

  const loadData = useCallback(async (isManual = false) => {
    setIsRefreshing(true)
    if (!hasDataRef.current) setError(null)

    const token = getAuthToken() || ''
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 60000) // 60s timeout for Apps Script

    let success = false
    let lastErrMsg = ''

    // Tier 1: Try Apps Script API
    if (API_URL) {
      try {
        const res = await fetch(`${API_URL}?token=${encodeURIComponent(token)}`, {
          signal: controller.signal
        })
        clearTimeout(timeoutId)
        if (res.ok) {
          const text = await res.text()
          const trimmed = text.trim()
          if (/^__ERROR_(401|403)__/.test(text)) {
            lastErrMsg = 'Session expired — re-authentication required.'
          } else if (text.startsWith('__ERROR_')) {
            lastErrMsg = text.split('\n').slice(1).join('\n') || 'Backend error'
          } else if (trimmed.toLowerCase().startsWith('<!doctype')) {
            lastErrMsg = 'Google Apps Script sign-in required.'
          } else if (trimmed.startsWith('{')) {
            try {
              const errJson = JSON.parse(trimmed)
              lastErrMsg = errJson.error || errJson.message || 'Backend returned JSON error.'
            } catch {
              lastErrMsg = 'Unexpected JSON response from backend.'
            }
          } else {
            const parsed = parseCSV(text)
            if (parsed.length > 0) {
              persistData(text, parsed, 'backend')
              success = true
              if (isManual) toast(`Data refreshed (${parsed.length} rows)`, 'success')
              return
            }
          }
        } else {
          lastErrMsg = `HTTP ${res.status} ${res.statusText}`
        }
      } catch (err) {
        clearTimeout(timeoutId)
        lastErrMsg = err.name === 'AbortError' ? 'Request timed out' : (err.message || 'Network error')
      }
    }

    // Tier 2: Try Direct Sheet Fallbacks
    const fallbackUrls = [
      'https://docs.google.com/spreadsheets/d/14riCGmsLkuomzSETNSITLulbWyl7hono2U4NMRowpdI/gviz/tq?tqx=out:csv&gid=1664329820',
      FALLBACK_SHEET_URL
    ]

    for (const url of fallbackUrls) {
      if (success) break
      const fbController = new AbortController()
      const fbTimeout = setTimeout(() => fbController.abort(), 30000)
      try {
        const fbRes = await fetch(url, { signal: fbController.signal })
        clearTimeout(fbTimeout)
        if (fbRes.ok) {
          const fbText = await fbRes.text()
          if (!fbText.trim().toLowerCase().startsWith('<!doctype')) {
            const fbParsed = parseCSV(fbText)
            if (fbParsed.length > 0) {
              persistData(fbText, fbParsed, 'fallback')
              success = true
              if (isManual) toast(`Loaded from direct sheet (${fbParsed.length} rows)`, 'warn')
              return
            }
          }
        }
      } catch {
        clearTimeout(fbTimeout)
      }
    }

    // Tier 3: Check Local Storage Cache
    setIsRefreshing(false)
    setLoading(false)

    if (hasDataRef.current) {
      setError(null)
      if (isManual) toast(`Live fetch failed (${lastErrMsg || 'network'}). Showing cached data.`, 'warn')
      return
    }

    try {
      const cached = localStorage.getItem(STORAGE_KEY_CSV)
      if (cached) {
        const parsed = parseCSV(cached)
        if (parsed.length > 0) {
          setRawCSV(cached)
          setData(parsed)
          setDataSource('cached')
          const t = localStorage.getItem(STORAGE_KEY_TIME)
          if (t) setLastUpdated(new Date(t))
          setError(null)
          if (isManual) toast(`Live fetch failed (${lastErrMsg || 'network'}). Showing cached data.`, 'warn')
          return
        }
      }
    } catch {
      // ignore
    }

    // If completely empty and failed
    setError(lastErrMsg || 'Orders dataset is currently unavailable.')
    if (isManual) toast('Failed to load data', 'error')
  }, [persistData])

  useEffect(() => {
    loadData(false)
  }, [loadData])

  // Auto-refresh effect
  useEffect(() => {
    if (autoRefresh === 0) return
    const interval = setInterval(() => {
      loadData(false)
    }, autoRefresh * 60 * 1000)
    return () => clearInterval(interval)
  }, [autoRefresh, loadData])

  // Command palette (Cmd/Ctrl + K) and AI Agent Drawer (Cmd/Ctrl + J)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(v => !v)
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setAiOpen(v => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const platforms = useMemo(() => {
    const set = new Set()
    data.forEach(r => { if (r['Platform']) set.add(r['Platform']) })
    return ['All', ...Array.from(set).sort()]
  }, [data])

  const masterPoPlatform = useMemo(() => {
    const p = String(globalPlatform || 'All').trim()
    if (!p || p === 'All') return 'All'
    const exact = platforms.find(opt => opt !== 'All' && opt.toLowerCase() === p.toLowerCase())
    if (exact) return exact
    const matched = platforms.find(opt => opt !== 'All' && matchGlobalPlatform(opt, p))
    return matched || p
  }, [globalPlatform, platforms])

  const filteredData = useMemo(() => {
    if (!globalPlatform || globalPlatform === 'All') return data
    return data.filter(r => matchGlobalPlatform(r['Platform'], globalPlatform))
  }, [data, globalPlatform])

  const metrics = useMemo(() => {
    const poData = uniqueByPO(filteredData)
    const totalOrders = poData.length
    const totalTonnage = Math.round(sumField(filteredData, 'Tonnage'))
    const totalBoxes = Math.round(sumField(filteredData, 'Box Count'))
    const totalValue = Math.round(sumPOField(filteredData, 'PO Value with Tax'))

    const statusCounts = {}
    poData.forEach(r => {
      const s = r['Status'] || 'Unknown'
      statusCounts[s] = (statusCounts[s] || 0) + 1
    })

    const delivered = filteredData.filter(r => r['Status'] === 'Delivered')
    const deliveredTonnage = Math.round(sumField(delivered, 'Tonnage'))

    const cities = [...new Set(poData.map(r => r['City']).filter(Boolean))]

    const deliveredCount = poData.filter(r => r['Status'] === 'Delivered').length
    const rtoCount = poData.filter(r => r['Status'] === 'RTO').length
    const avgFillRate = calcFillRate(filteredData)

    return {
      totalOrders,
      totalTonnage,
      totalBoxes,
      totalValue,
      deliveredOrders: deliveredCount,
      rtoOrders: rtoCount,
      deliveredTonnage,
      statusCounts,
      cities: cities.length,
      avgFillRate: Math.round(avgFillRate),
    }
  }, [filteredData])

  const recentOrders = useMemo(() => {
    const seen = new Set()
    return filteredData
      .map(r => ({ r, released: parseMMDDDate(r['PO Released Date(MM-DD-YYYY)']) }))
      .filter(x => x.released && x.r['PO Number'])
      .sort((a, b) => b.released - a.released)
      .filter(x => {
        const po = x.r['PO Number']
        if (seen.has(po)) return false
        seen.add(po)
        return true
      })
      .slice(0, 10)
      .map(x => x.r)
  }, [filteredData])

  const renderOrderDataTab = (renderFn) => {
    if (loading && !data.length) {
      return (
        <div style={{ padding: 24 }}>
          <DashboardSkeleton />
        </div>
      )
    }
    if (error && !data.length) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
          <div style={{ color: '#f1f5f9', fontSize: 22, fontWeight: 700, marginBottom: 8 }}>Orders Data Unavailable</div>
          <div style={{ color: '#ef4444', fontSize: 14, marginBottom: 24, maxWidth: 520, background: 'rgba(239, 68, 68, 0.1)', padding: '10px 16px', borderRadius: 8, border: '1px solid rgba(239, 68, 68, 0.25)' }}>
            {error}
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', maxWidth: 480 }}>
            <button onClick={() => loadData(true)} style={{ background: '#3b82f6', border: 'none', borderRadius: 8, color: '#fff', padding: '12px 24px', fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              ↻ Retry Live Fetch
            </button>
            <button onClick={onLogout} style={{ background: '#475569', border: 'none', borderRadius: 8, color: '#fff', padding: '12px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              🔑 Sign In Again
            </button>
            <button onClick={() => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = '.csv';
              input.onchange = async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const parsed = await loadCSVFromFile(file);
                  const text = await file.text();
                  persistData(text, parsed, 'upload');
                  toast(`Loaded ${parsed.length} rows from ${file.name}`, 'success');
                } catch (err) {
                  toast(`Failed to parse CSV: ${err?.message || 'invalid format'}`, 'error');
                }
              };
              input.click();
            }} style={{ background: '#059669', border: 'none', borderRadius: 8, color: '#fff', padding: '12px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              📂 Load CSV File
            </button>
          </div>
        </div>
      )
    }
    if (!data.length) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', padding: 24, textAlign: 'center' }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📭</div>
          <div style={{ color: '#f1f5f9', fontSize: 22, fontWeight: 700, marginBottom: 8 }}>No data available</div>
          <div style={{ color: '#94a3b8', fontSize: 14, marginBottom: 24, maxWidth: 460 }}>The source sheet returned no rows or is currently inaccessible. Try refreshing or upload a CSV file.</div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button onClick={() => loadData(true)} style={{ background: '#3b82f6', border: 'none', borderRadius: 8, color: '#fff', padding: '12px 24px', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
              ↻ Refresh Data
            </button>
            <button onClick={() => {
              const input = document.createElement('input');
              input.type = 'file';
              input.accept = '.csv';
              input.onchange = async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const parsed = await loadCSVFromFile(file);
                  const text = await file.text();
                  persistData(text, parsed, 'upload');
                  toast(`Loaded ${parsed.length} rows from ${file.name}`, 'success');
                } catch (err) {
                  toast(`Failed to parse CSV: ${err?.message || 'invalid format'}`, 'error');
                }
              };
              input.click();
            }} style={{ background: '#059669', border: 'none', borderRadius: 8, color: '#fff', padding: '12px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
              📂 Load CSV File
            </button>
          </div>
        </div>
      )
    }
    return renderFn()
  }

  const closeNav = () => setMobileMenu(false)
  const navItem = (key, icon, label) => (
    <a href="#" className={tab === key ? 'active' : ''} onClick={e => { e.preventDefault(); handleTabChange(key); closeNav() }}>
      <span className="icon">{icon}</span> {label}
    </a>
  )

  return (
    <>
      <div className={`mobile-overlay ${mobileMenu ? 'visible' : ''}`} onClick={closeNav} />
      <button className="menu-toggle" onClick={() => setMobileMenu(v => !v)}>☰</button>
      <aside className={`sidebar ${mobileMenu ? 'mobile-open' : ''}`}>
        <button className="menu-close" onClick={closeNav}>✕</button>
        <div className="logo brand-logo-banner">
          <img src={aaraLogo} alt="AARA Better Living" className="brand-logo-banner-img" />
          <div className="better-living-animated-container">
            <span className="bl-line bl-line-left" />
            <div className="bl-letters-wrap">
              {"BETTER LIVING".split("").map((ch, idx) => (
                <span
                  key={idx}
                  className={ch === " " ? "bl-space" : "bl-char"}
                  style={{ animationDelay: `${idx * 0.1}s` }}
                >
                  {ch === " " ? "\u00A0" : ch}
                </span>
              ))}
            </div>
            <span className="bl-line bl-line-right" />
          </div>
        </div>
        <div style={{ padding: '8px 16px 0', display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <UserBadge user={authUser} logout={onLogout} />
          </div>
        </div>
        <div style={{ padding: '8px 16px 4px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 8, padding: '4px 6px' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', paddingLeft: 4 }}>THEME</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {[
                { id: 'light', label: '☀️ Light' },
                { id: 'dark', label: '🌙 Dark' },
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTheme(opt.id)}
                  style={{
                    padding: '4px 8px',
                    borderRadius: 6,
                    border: '1px solid ' + (theme === opt.id ? 'var(--accent)' : 'transparent'),
                    background: theme === opt.id ? 'var(--accent)' : 'transparent',
                    color: theme === opt.id ? '#fff' : 'var(--text-secondary)',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setCmdOpen(true); closeNav() }}
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-secondary)', padding: '7px 10px', fontSize: 12, cursor: 'pointer' }}
          >
            <span>🔍 Quick Search</span>
            <kbd className="kbd" style={{ padding: '2px 5px', fontSize: 10 }}>⌘K</kbd>
          </button>
          <button
            type="button"
            onClick={() => { setAiOpen(true); closeNav() }}
            style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'var(--accent-soft)', border: '1px solid var(--accent-soft-border)', borderRadius: 8, color: 'var(--accent)', padding: '7px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
          >
            <span>✨ Ask AARA AI</span>
            <kbd className="kbd" style={{ padding: '2px 5px', fontSize: 10 }}>⌘J</kbd>
          </button>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Platform Filter</div>
            <select value={platforms.includes(globalPlatform) ? globalPlatform : masterPoPlatform} onChange={e => handlePlatformChange(e.target.value)} style={{ width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 6, color: 'var(--text-primary)', padding: '8px 10px', fontSize: 13, cursor: 'pointer', outline: 'none' }}>
              {platforms.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>
        <nav>
          <div className="sidebar-nav-group-label">Overview &amp; Operations</div>
          {navItem('dashboard', '📈', 'Overview')}
          {navItem('operations', '⚙️', 'Operations')}
          {navItem('orders', '📦', 'Orders')}
          {navItem('dispatch', '📤', 'Dispatch')}
          {navItem('inventory', '🏭', 'Inventory & Plan')}
          {navItem('logistics', '🚚', 'Logistics')}

          <div className="sidebar-nav-group-label">Growth, Profit &amp; Stock</div>
          {navItem('sales', '📊', 'Q-Commerce Sales')}
          {navItem('ads', '📣', 'Ads')}
          {navItem('pricing', '🏷️', 'Pricing & MRP')}
          {navItem('jiomart', '📱', 'Jio Mart')}
          {navItem('stock', '🗃️', 'Channel Stock')}
          {navItem('performance', '🔬', 'Performance')}

          <div className="sidebar-nav-group-label">Finance &amp; Governance</div>
          {navItem('finance', '💰', 'Finance')}
          {navItem('reports', '📋', 'Reports')}
          {navItem('settings', '⚙️', 'Settings')}
        </nav>
        <div style={{ marginTop: 'auto', paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, fontWeight: 600 }}>AUTO-REFRESH</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {[0, 5, 15, 30].map(min => (
                <button
                  key={min}
                  onClick={() => setAutoRefresh(min)}
                  style={{
                    flex: 1,
                    padding: '6px 4px',
                    background: autoRefresh === min ? 'var(--accent-soft)' : 'transparent',
                    border: '1px solid ' + (autoRefresh === min ? 'var(--accent)' : 'var(--border)'),
                    borderRadius: 4,
                    color: autoRefresh === min ? 'var(--accent)' : 'var(--text-muted)',
                    fontSize: 10,
                    cursor: 'pointer'
                  }}
                >
                  {min === 0 ? 'Off' : `${min}m`}
                </button>
              ))}
            </div>
          </div>
          <button onClick={() => {
            if (!rawCSV) { toast('No dataset loaded to download', 'warn'); return }
            const blob = new Blob([rawCSV], { type: 'text/csv' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a'); a.href = url; a.download = 'full_dataset.csv'; a.click()
            URL.revokeObjectURL(url)
            toast('Downloaded full dataset CSV', 'success')
          }} style={{ width: '100%', background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 8, color: '#22c55e', padding: '10px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
            ⬇ Download Full Data
          </button>
          <button onClick={() => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.csv';
            input.onchange = async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const parsed = await loadCSVFromFile(file);
                const text = await file.text();
                persistData(text, parsed, 'upload');
                toast(`Loaded ${parsed.length} rows from ${file.name}`, 'success');
              } catch (err) {
                setError('Failed to parse CSV file');
                toast(`Failed to parse CSV: ${err?.message || 'invalid format'}`, 'error');
              }
            };
            input.click();
          }} style={{ width: '100%', background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.3)', borderRadius: 8, color: '#3b82f6', padding: '10px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}>
            📂 Load CSV File
          </button>
          <button onClick={() => { loadData(true); salesFeed?.refresh?.(); refreshSupplemental(true) }} disabled={isRefreshing || salesFeed?.loading || syncingSupplemental} style={{ width: '100%', background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.3)', borderRadius: 8, color: '#3b82f6', padding: '10px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (isRefreshing || salesFeed?.loading || syncingSupplemental) ? 0.6 : 1 }}>
            ↻ {isRefreshing || salesFeed?.loading || syncingSupplemental ? 'Refreshing...' : 'Refresh Data'}
          </button>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 10, textAlign: 'center', lineHeight: 1.5 }}>
            {lastUpdated ? <>Last updated<br />{lastUpdated.toLocaleString()}</> : 'Last updated: —'}
            {dataSource === 'cached' && <div style={{ marginTop: 6, color: '#f59e0b' }}>⚡ Offline (cached data)</div>}
            {dataSource === 'fallback' && <div style={{ marginTop: 6, color: '#f59e0b' }}>⚠ direct sheet (backend empty)</div>}
            <div style={{ marginTop: 6, color: '#475569' }}>build v2sheet-4</div>
          </div>
        </div>
      </aside>

      <UserContext.Provider value={{ userEmail, setUserEmail }}>
        <div className="main-content">
          {dataSource === 'cached' && (
            <div style={{ background: 'rgba(245, 158, 11, 0.12)', borderBottom: '1px solid rgba(245, 158, 11, 0.3)', color: '#fbbf24', padding: '8px 16px', fontSize: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>⚡ <strong>Offline / Cached Mode:</strong> Showing local saved orders data from {lastUpdated ? lastUpdated.toLocaleString() : 'previous session'}.</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={() => { loadData(true); salesFeed?.refresh?.() }} style={{ background: '#d97706', border: 'none', borderRadius: 4, color: '#fff', padding: '3px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}>↻ Live Refresh</button>
                <button onClick={onLogout} style={{ background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 4, color: '#f1f5f9', padding: '3px 10px', fontSize: 11, cursor: 'pointer' }}>🔑 Re-Sign In</button>
              </div>
            </div>
          )}
          {viewPO ? (
            <ErrorBoundary onReset={closePO}>
              <PODetailsPage po={viewPO} data={data} onBack={closePO} />
            </ErrorBoundary>
          ) : (
            <div key={tab} className="tab-pane">
              <Suspense fallback={<DashboardSkeleton />}>
                <ErrorBoundary key="overview">
                  {(tab === 'dashboard' || tab === 'overview') && (
                    <OverviewTab
                      masterPoRows={data}
                      extraData={extraData}
                      globalPlatform={globalPlatform}
                      onPlatformChange={handlePlatformChange}
                      onSelectTab={handleTabChange}
                      onRefresh={() => { loadData(true); salesFeed?.refresh?.(); refreshSupplemental(true) }}
                      isRefreshing={isRefreshing || salesFeed?.loading || syncingSupplemental}
                    />
                  )}
                </ErrorBoundary>
                <ErrorBoundary key="operations">
                  {tab === 'operations' && renderOrderDataTab(() => (
                    <DashboardTab
                      data={filteredData}
                      allData={data}
                      metrics={metrics}
                      recentOrders={recentOrders}
                      platformFilter={masterPoPlatform}
                      onOpenPO={openPO}
                      onSearchPO={openPOByNumber}
                      extraData={extraData}
                      onSelectTab={handleTabChange}
                      onRefreshSupplemental={() => { salesFeed?.refresh?.(); refreshSupplemental(true) }}
                      isRefreshingSupplemental={syncingSupplemental}
                    />
                  ))}
                </ErrorBoundary>
                <ErrorBoundary key="orders">
                  {tab === 'orders' && renderOrderDataTab(() => (
                    <OrdersTab data={filteredData} platformFilter={masterPoPlatform} onOpenPO={openPO} />
                  ))}
                </ErrorBoundary>
                <ErrorBoundary key="sales">
                  {tab === 'sales' && <SalesTab globalPlatform={globalPlatform} masterPoRows={data} onOpenPO={openPO} drillContext={drillContext} />}
                </ErrorBoundary>
                <ErrorBoundary key="pricing">
                  {tab === 'pricing' && <PricingTab data={filteredData} allData={data} globalPlatform={globalPlatform} onRefresh={() => { loadData(true); salesFeed?.refresh?.() }} isRefreshing={isRefreshing} />}
                </ErrorBoundary>
                <ErrorBoundary key="ads">
                  {tab === 'ads' && <AdsTab globalPlatform={globalPlatform} drillContext={drillContext} />}
                </ErrorBoundary>
                <ErrorBoundary key="jiomart">
                  {tab === 'jiomart' && <JioMartTab />}
                </ErrorBoundary>
                <ErrorBoundary key="inventory">
                  {tab === 'inventory' && renderOrderDataTab(() => (
                    <InventoryTab data={filteredData} allData={data} globalPlatform={globalPlatform} onOpenPO={openPO} />
                  ))}
                </ErrorBoundary>
                <ErrorBoundary key="stock">
                  {tab === 'stock' && <StockTab data={filteredData} onOpenPO={openPO} />}
                </ErrorBoundary>
                <ErrorBoundary key="logistics">
                  {tab === 'logistics' && <LogisticsTab data={filteredData} allData={data} globalPlatform={globalPlatform} onOpenPO={openPO} onRefresh={() => { loadData(true); salesFeed?.refresh?.() }} isRefreshing={isRefreshing} />}
                </ErrorBoundary>
                <ErrorBoundary key="dispatch">
                  {tab === 'dispatch' && <DispatchTab data={filteredData} allData={data} onOpenPO={openPO} />}
                </ErrorBoundary>
                <ErrorBoundary key="reports">
                  {tab === 'reports' && renderOrderDataTab(() => (
                    <ReportsTab data={filteredData} platformFilter={masterPoPlatform} />
                  ))}
                </ErrorBoundary>
                <ErrorBoundary key="finance">
                  {tab === 'finance' && <FinanceTab data={filteredData} onOpenPO={openPO} />}
                </ErrorBoundary>
                <ErrorBoundary key="performance">
                  {tab === 'performance' && <PerformanceTab data={filteredData} platformFilter={masterPoPlatform} />}
                </ErrorBoundary>
                <ErrorBoundary key="settings">
                  {tab === 'settings' && <SettingsTab />}
                </ErrorBoundary>
              </Suspense>
            </div>
          )}
        </div>
      </UserContext.Provider>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onSelectTab={handleTabChange}
        data={data}
        onOpenPO={openPOByNumber}
      />

      <Suspense fallback={null}>
        <ErrorBoundary key="ai-drawer" onReset={() => setAiOpen(false)}>
          <AIAgentDrawer
            open={aiOpen}
            onOpenChange={setAiOpen}
            masterPoRows={data}
            globalPlatform={globalPlatform}
            onSelectTab={handleTabChange}
            onOpenPO={openPOByNumber}
            sharedExtraData={extraData}
            onSyncSupplemental={refreshSupplemental}
            syncingShared={syncingSupplemental}
          />
        </ErrorBoundary>
      </Suspense>
    </>
  )
}

function Dashboard(props) {
  return (
    <SalesFeedProvider>
      <DashboardInner {...props} />
    </SalesFeedProvider>
  )
}

function App() {
  return (
    <ErrorBoundary key="app-root">
      <AuthGate>
        {({ user, logout }) => <Dashboard authUser={user} onLogout={logout} />}
      </AuthGate>
    </ErrorBoundary>
  )
}

export default App
