import { createContext, useContext } from 'react'
import defaultConfig from '../../../config/sources.json'

export const SALES_SETTINGS_KEY = 'arra_sales_raw_settings_v6'
const LEGACY_SETTINGS_KEY = 'arra_sales_raw_settings_v5'

export function readSalesFeedConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(SALES_SETTINGS_KEY) || 'null')
    const legacy = !saved ? JSON.parse(localStorage.getItem(LEGACY_SETTINGS_KEY) || 'null') : null
    if (!saved) {
      return {
        ...structuredClone(defaultConfig),
        platformAliases: { ...defaultConfig.platformAliases, ...legacy?.platformAliases },
        skuMaster: legacy?.skuMaster || {},
      }
    }
    return {
      ...structuredClone(defaultConfig),
      ...saved,
      platformAliases: { ...defaultConfig.platformAliases, ...saved.platformAliases },
      skuMaster: saved.skuMaster || {},
      sources: defaultConfig.sources.map(source => {
        const override = saved.sources?.find(row => row.id === source.id) || {}
        // Upgrade legacy monthly ads-instamart cache when defaultConfig switched to daily Date schema
        if (source.id === 'ads-instamart' && source.granularity === 'day' && override.granularity === 'month' && override.mapping?.month === 'Month') {
          return structuredClone(source)
        }
        // Upgrade legacy sales sheet column mappings when sheets migrated to NLC COST / Offer Cost / Final NET / NET / Profit/ Loss / PRD-SOLD / Net( After Commisions)
        if (
          (source.id === 'insta-sales' && (!override.mapping?.netUnitSales || !override.mapping?.sheetUnitProfitLoss || override.mapping?.invoiceUnitCost === 'Inv')) ||
          (source.id === 'blinkit-sales' && (override.mapping?.netSales === 'Net' || !override.mapping?.netAfterCommission)) ||
          (source.id === 'amazon-sales' && (override.mapping?.netSales === 'Final net' || !override.mapping?.sheetGemPnl || override.mapping?.units === 'grossUnits'))
        ) {
          return structuredClone(source)
        }
        return {
          ...source,
          ...override,
          mapping: { ...source.mapping, ...override.mapping },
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
