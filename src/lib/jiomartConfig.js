export const JIOMART_CONFIG_KEY = 'arra_jiomart_data_sources_v1'

export const JIOMART_DATASETS = [
  { id: 'orders', label: 'Orders dataset', fields: ['orderId', 'orderItemId', 'sku', 'productName', 'category', 'orderDate', 'status', 'qty', 'sellingPrice', 'mrp', 'discount', 'city', 'state', 'paymentMode', 'cancelReason', 'cancelledBy'] },
  { id: 'payments', label: 'Settlement dataset', fields: ['settlementDate', 'orderItemId', 'grossAmount', 'commission', 'fixedFee', 'collectionFee', 'shippingFee', 'reverseShippingFee', 'gstOnFees', 'tcs', 'tds', 'adjustments', 'netPayout', 'utr', 'status'] },
  { id: 'costs', label: 'Cost master dataset', fields: ['sku', 'costPrice', 'gstPct', 'packagingCost'] },
]

export const EMPTY_JIOMART_CONFIG = {
  spreadsheetUrl: '',
  datasets: Object.fromEntries(JIOMART_DATASETS.map(({ id }) => [id, { tab: '', headerRow: 1, firstDataRow: 2, mapping: {} }])),
  dateFormat: 'day-first',
  settlementCycleDays: 7,
}

export function loadJioMartConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(JIOMART_CONFIG_KEY) || 'null')
    if (!saved || typeof saved !== 'object') return EMPTY_JIOMART_CONFIG
    return {
      ...EMPTY_JIOMART_CONFIG,
      ...saved,
      datasets: Object.fromEntries(JIOMART_DATASETS.map(({ id }) => [id, {
        ...EMPTY_JIOMART_CONFIG.datasets[id], ...(saved.datasets?.[id] || {}),
        mapping: saved.datasets?.[id]?.mapping || {},
      }])),
    }
  } catch {
    return EMPTY_JIOMART_CONFIG
  }
}

export function saveJioMartConfig(config) {
  localStorage.setItem(JIOMART_CONFIG_KEY, JSON.stringify(config))
}

export function getSpreadsheetId(url) {
  return String(url || '').match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] || String(url || '').trim()
}
