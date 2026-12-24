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
        // Upgrade cached overrides whenever sheet tab names, date formats, or column schemas migrate in defaultConfig
        if (override.tab && override.tab !== source.tab) {
          return structuredClone(source)
        }
        if (
          source.id === 'ads-instamart' &&
          ((source.granularity === 'day' && override.granularity === 'month' && override.mapping?.month === 'Month') ||
            override.mapping?.spend === 'TOTAL_BUDGET_BURNT')
        ) {
          return structuredClone(source)
        }
        if (
          (source.id === 'insta-sales' && (!override.mapping?.netUnitSales || !override.mapping?.sheetUnitProfitLoss || override.mapping?.invoiceUnitCost === 'Inv' || override.mapping?.invoiceCost === 'Inv Sold')) ||
          (source.id === 'blinkit-sales' && (override.dateFormat !== source.dateFormat || override.mapping?.netSales === 'Net' || !override.mapping?.netAfterCommission || override.mapping?.offerValue === 'OFFER VALUE')) ||
          (source.id === 'amazon-sales' && (override.mapping?.netSales === 'Final net' || !override.mapping?.sheetGemPnl || override.mapping?.units === 'grossUnits')) ||
          (source.id === 'ads-amazon' && (override.mapping?.month === 'Month-Year' || override.mapping?.spend === 'Total cost')) ||
          (source.kind === 'inventory' && source.dateFormat === 'day-first-auto' && override.dateFormat === 'month-first-auto')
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
