import defaultConfig from '../data/jiomartDataSource.default.json' with { type: 'json' }

export const JIOMART_CONFIG_KEY = 'arra_jiomart_data_sources_v1'

export const JIOMART_DATASETS = [
  { id: 'orders', label: 'Orders dataset', fields: ['orderId', 'orderItemId', 'sku', 'productName', 'category', 'orderDate', 'status', 'qty', 'sellingPrice', 'grossAmount', 'netSalesAmount', 'mrp', 'discount', 'city', 'state', 'paymentMode', 'cancelReason', 'cancelledBy'] },
  { id: 'payments', label: 'Settlement dataset', fields: ['settlementDate', 'orderItemId', 'grossAmount', 'commission', 'fixedFee', 'collectionFee', 'shippingFee', 'reverseShippingFee', 'gstOnFees', 'tcs', 'tds', 'adjustments', 'netPayout', 'utr', 'status'] },
  { id: 'costs', label: 'Cost master dataset', fields: ['sku', 'costPrice', 'gstPct', 'packagingCost'] },
]

export const EMPTY_JIOMART_CONFIG = defaultConfig

export function loadJioMartConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(JIOMART_CONFIG_KEY) || 'null')
    if (!saved || typeof saved !== 'object') return structuredClone(EMPTY_JIOMART_CONFIG)
    const hasConfiguredSource = Boolean(String(saved.spreadsheetUrl || '').trim())
      || Object.values(saved.datasets || {}).some(dataset => String(dataset?.tab || '').trim())
    if (!hasConfiguredSource) return structuredClone(EMPTY_JIOMART_CONFIG)
    return {
      ...structuredClone(EMPTY_JIOMART_CONFIG),
      ...saved,
      datasets: Object.fromEntries(JIOMART_DATASETS.map(({ id }) => {
        const defDs = EMPTY_JIOMART_CONFIG.datasets[id]
        const savedDs = saved.datasets?.[id] || {}
        const mergedMapping = { ...defDs.mapping, ...savedDs.mapping }
        if (id === 'orders' && !String(mergedMapping.orderDate || '').trim() && defDs.mapping?.orderDate) {
          mergedMapping.orderDate = defDs.mapping.orderDate
        }
        return [id, {
          ...defDs,
          ...savedDs,
          gid: savedDs.gid || defDs.gid,
          mapping: mergedMapping,
        }]
      })),
    }
  } catch {
    return structuredClone(EMPTY_JIOMART_CONFIG)
  }
}

export function saveJioMartConfig(config) {
  localStorage.setItem(JIOMART_CONFIG_KEY, JSON.stringify(config))
}

export function getSpreadsheetId(url) {
  return String(url || '').match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] || String(url || '').trim()
}
