export const SWIGGY_TAG_ALL = 'All'
export const SWIGGY_TAG_SUPREME = 'Supreme Harvest'
export const SWIGGY_TAG_BAU = 'BAU'
export const SWIGGY_TAG_MIXED = 'Supreme Harvest + BAU'

export const SWIGGY_PRODUCT_FILTER_OPTIONS = [
  SWIGGY_TAG_ALL,
  SWIGGY_TAG_SUPREME,
  SWIGGY_TAG_BAU,
]

/**
 * Returns true when a row or platform string belongs to Swiggy / Instamart.
 */
export function isSwiggyPlatform(platform) {
  return /swiggy|instamart/i.test(String(platform || ''))
}

/**
 * Returns true when a product name belongs to Swiggy's Supreme Harvest brand.
 */
export function isSupremeHarvestProduct(productName) {
  return /\bsupreme(?:\s+harvest)?\b/i.test(String(productName || ''))
}

/**
 * Returns 'Supreme Harvest' or 'BAU' for a Swiggy line item, or '' for other platforms.
 */
export function getLineProductTag(row) {
  if (!row || !isSwiggyPlatform(row['Platform'])) return ''
  return isSupremeHarvestProduct(row['Product']) ? SWIGGY_TAG_SUPREME : SWIGGY_TAG_BAU
}

/**
 * Summarizes the Swiggy product tag across all line items of a PO.
 */
export function getPOProductTag(lineItems, platform) {
  if (!isSwiggyPlatform(platform)) return ''
  const items = Array.isArray(lineItems) ? lineItems : []
  let hasSupreme = false
  let hasBau = false
  for (const item of items) {
    if (isSupremeHarvestProduct(item?.['Product'])) hasSupreme = true
    else hasBau = true
  }
  if (hasSupreme && hasBau) return SWIGGY_TAG_MIXED
  if (hasSupreme) return SWIGGY_TAG_SUPREME
  return SWIGGY_TAG_BAU
}

/**
 * Filters a line item against the selected Swiggy product tag filter.
 */
export function matchesSwiggyProductTag(row, tagFilter) {
  if (!tagFilter || tagFilter === SWIGGY_TAG_ALL) return true
  if (!isSwiggyPlatform(row?.['Platform'])) return false
  const tag = getLineProductTag(row)
  return tag === tagFilter
}
