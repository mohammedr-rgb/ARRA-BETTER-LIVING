import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import defaultConfig from '../../../config/sources.json'
import {
  normalizeCompetitorSource,
  normalizeInventorySource,
  normalizeParitySource,
  normalizeSalesSource,
} from './salesAnalytics.js'
import { loadSalesSources } from './salesDataService.js'

export const SALES_SETTINGS_KEY = 'arra_sales_raw_settings_v5'
const LEGACY_SETTINGS_KEY = 'arra_sales_raw_settings_v4'

const CONSULTANT_SOURCE = {
  id: 'consultant-working',
  tab: 'Consultant working',
  kind: 'po_working',
  headerRow: 1,
}

export function readSalesFeedConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(SALES_SETTINGS_KEY) || 'null')
    const legacy = !saved ? JSON.parse(localStorage.getItem(LEGACY_SETTINGS_KEY) || 'null') : null
    if (!saved) {
      return {
        ...structuredClone(defaultConfig),
        platformAliases: { ...defaultConfig.platformAliases, ...(legacy?.platformAliases || {}) },
        skuMaster: legacy?.skuMaster || {},
      }
    }
    return {
      ...structuredClone(defaultConfig),
      ...saved,
      platformAliases: { ...defaultConfig.platformAliases, ...(saved.platformAliases || {}) },
      skuMaster: saved.skuMaster || {},
      sources: defaultConfig.sources.map(source => {
        const override = saved.sources?.find(row => row.id === source.id) || {}
        return {
          ...source,
          ...override,
          mapping: { ...source.mapping, ...(override.mapping || {}) },
        }
      }),
    }
  } catch {
    return structuredClone(defaultConfig)
  }
}

const SalesFeedContext = createContext(null)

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
    const data = { sales: [], inventory: [], competitors: [], parity: [], consultantRows: [], health: [] }
    const options = { aliases: config.platformAliases, skuMaster: config.skuMaster }

    for (const source of allSources) {
      const result = rawSources.find(row => row.id === source.id)
      if (!result) continue
      const mapping = source.mapping || {}
      if (source.kind === 'po_working') {
        data.consultantRows = result.rows || []
        data.health.push({ source, ...result, rawCount: data.consultantRows.length, accepted: data.consultantRows.length, latestDate: null })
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

export function useSalesFeed() {
  return useContext(SalesFeedContext)
}

