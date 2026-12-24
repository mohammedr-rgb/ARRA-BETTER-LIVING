import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  normalizeAdsSource,
  normalizeCompetitorSource,
  normalizeInventorySource,
  normalizeParitySource,
  normalizeSalesSource,
} from './salesAnalytics.js'
import { loadSalesSources } from './salesDataService.js'
import { readSalesFeedConfig, SALES_SETTINGS_KEY, SalesFeedContext } from './salesFeedState.js'

const CONSULTANT_SOURCE = {
  id: 'consultant-working',
  tab: 'Consultant Working',
  gid: '659559226',
  kind: 'po_working',
  headerRow: 1,
}

export function SalesFeedProvider({ children }) {
  const [config, setConfig] = useState(readSalesFeedConfig)
  const [rawSources, setRawSources] = useState([])
  const [loading, setLoading] = useState(false)
  const [lastSynced, setLastSynced] = useState('')

  const allSources = useMemo(() => {
    const hasConsultant = config.sources.some(s => s.id === CONSULTANT_SOURCE.id || s.kind === 'po_working')
    return hasConsultant ? config.sources : [...config.sources, CONSULTANT_SOURCE]
  }, [config.sources])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const results = await loadSalesSources(allSources, config.spreadsheetUrl)
      setRawSources(results)
      const newest = results.map(row => row.syncedAt).filter(Boolean).sort().at(-1)
      if (newest) setLastSynced(newest)
    } finally {
      setLoading(false)
    }
  }, [allSources, config.spreadsheetUrl])

  useEffect(() => {
    refresh()
  }, [refresh])

  const saveConfig = useCallback((nextConfig) => {
    localStorage.setItem(SALES_SETTINGS_KEY, JSON.stringify(nextConfig))
    setConfig(nextConfig)
  }, [])

  const sourceData = useMemo(() => {
    const data = { sales: [], inventory: [], competitors: [], parity: [], ads: [], consultantRows: [], health: [] }
    const options = { aliases: config.platformAliases, skuMaster: config.skuMaster }

    for (const source of allSources) {
      const result = rawSources.find(row => row.id === source.id)
      if (!result) continue
      const mapping = source.mapping || {}
      if (source.kind === 'po_working') {
        data.consultantRows = result.rows || []
        data.health.push({ source, ...result, rawCount: data.consultantRows.length, accepted: data.consultantRows.length, latestDate: null })
      } else if (source.kind === 'ads') {
        const normalized = normalizeAdsSource(source, result.rows, mapping)
        data.ads.push(...normalized.rows)
        data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.rows.length, latestDate: normalized.latestPeriod })
      } else if (source.kind === 'competitor') {
        const normalized = normalizeCompetitorSource(source, result.rows, mapping)
        data.competitors.push(...normalized.rows)
        data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.rows.length, latestDate: normalized.latestDate })
      } else if (source.kind === 'parity') {
        const normalized = normalizeParitySource(source, result.rows, mapping)
        data.parity.push(...normalized.rows)
        data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.rows.length, latestDate: normalized.latestDate })
      } else if (source.kind === 'inventory') {
        const normalized = normalizeInventorySource(source, result.rows, mapping, options)
        data.inventory.push(...normalized.latestRows)
        data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.latestRows.length, latestDate: normalized.latestDate })
      } else {
        const normalized = normalizeSalesSource(source, result.rows, mapping, options)
        data.sales.push(...normalized.rows)
        data.health.push({ source, ...result, rawCount: result.rows.length, accepted: normalized.rows.length, latestDate: null })
      }
    }
    return data
  }, [allSources, rawSources, config.platformAliases, config.skuMaster])

  const value = useMemo(() => ({
    config,
    saveConfig,
    rawSources,
    sourceData,
    loading,
    lastSynced,
    refresh,
  }), [config, saveConfig, rawSources, sourceData, loading, lastSynced, refresh])

  return (
    <SalesFeedContext.Provider value={value}>
      {children}
    </SalesFeedContext.Provider>
  )
}
