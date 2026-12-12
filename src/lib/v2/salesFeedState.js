import { createContext, useContext } from 'react'
import defaultConfig from '../../../config/sources.json'

export const SALES_SETTINGS_KEY = 'arra_sales_raw_settings_v5'
const LEGACY_SETTINGS_KEY = 'arra_sales_raw_settings_v4'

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

export const SalesFeedContext = createContext(null)

export function useSalesFeed() {
  return useContext(SalesFeedContext)
}
