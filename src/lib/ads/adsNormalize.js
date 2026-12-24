import adsConfig from '../../../config/adsConfig.json' with { type: 'json' }
import { parseCSVRaw, recordsToObjects } from '../utils.js'
import { MONTH_NAME_MAP, normalizeInstamartBrand, parseMonthNameNumber } from '../v2/salesPrimitives.js'

const KNOWN_HEADERS_BY_SCHEMA = new Set([
  'Month', 'CAMPAIGN_ID', 'CAMPAIGN_NAME', 'GOAL', 'CAMPAIGN_START_DATE', 'CAMPAIGN_END_DATE',
  'CAMPAIGN_STATUS', 'BIDDING_TYPE', 'BUDGET_TYPE', 'AD_PROPERTY_COUNT', 'CITY_COUNT',
  'KEYWORD_COUNT', 'PRODUCT_COUNT', 'BRAND_NAME', 'eCPM', 'eCPC', 'TOTAL_IMPRESSIONS',
  'TOTAL_BUDGET', 'TOTAL_BUDGET_BURNT', 'TOTAL_CLICKS', 'TOTAL_CTR', 'TOTAL_A2C', 'A2C_RATE',
  'TOTAL_GMV', 'TOTAL_CONVERSIONS', 'TOTAL_ATTRIBUTED_USER_COUNT', 'TOTAL_ROI',
  'TOTAL_DIRECT_GMV_7_DAYS', 'TOTAL_DIRECT_ROI_7_DAYS', 'TOTAL_DIRECT_GMV_14_DAYS', 'TOTAL_DIRECT_ROI_14_DAYS',
  'Date', 'DATE', 'date', 'Campaign ID', 'Campaign Name', 'Targeting Type', 'Targeting Value', 'Match Type',
  'Most Viewed Position', 'Pacing Type', 'CPM', 'Impressions', 'Direct ATC', 'Indirect ATC',
  'Direct Quantities Sold', 'Indirect Quantities Sold', 'Direct Sales', 'Indirect Sales',
  'New Users Acquired', 'Estimated Budget Consumed', 'Direct RoAS', 'Total RoAS',
  'Reach', 'CTR', 'Unique Clicks',
  'Month-Year', 'State', 'Campaign name', 'Country', 'Status', 'Type', 'Targeting',
  'Campaign start date', 'Campaign end date', 'Top-of-search bid adjustment',
  'Campaign budget amount (converted)', 'Campaign budget amount', 'Clicks',
  'CPC (converted)', 'CPC', 'Total cost (converted)', 'Total cost', 'Top-of-search impression share',
  'Start Date', 'Budget Amount', 'Ad Revenue', 'Ad Spend', 'Total Orders',
  'ACOS', 'ROAS', 'CVR %', 'CTR %', 'Top-of-search Impression',
  'Purchase (NTB)', '% Purchases (NTB)', 'Sales (NTB)', '% Sales (NTB)',
  'Viewable Impresson', 'Viewable Impression',
  'Goal', 'Campaign Start Date', 'Campaign End Date', 'Campaign Status',
  'Bidding Type', 'Budget Type', 'Ad Property Count', 'City Count',
  'Keyword Count', 'Product Count', 'Brand Name', 'Total Impressions',
  'Total Budget', 'Total Budget Burnt', 'Total Clicks', 'Total CTR',
  'Total A2C', 'A2C Rate', 'Total GMV', 'Total Conversions',
  'Total Attributed User Count', 'Total ROI',
  'Total Direct GMV (7 Days)', 'Total Direct ROI (7 Days)',
  'Total Direct GMV (14 Days)', 'Total Direct ROI (14 Days)',
])

/**
 * Parses numeric values formatted with ₹ symbols, Indian/Western commas, % signs, or parentheses.
 * Returns null for missing / NA / inequality tokens (e.g. "<5%") so gaps are never faked as 0.
 */
export function cleanAdNumber(raw) {
  const s = String(raw ?? '').trim()
  if (!s || s === '-' || s === '--' || s === '—' || /^n\/?a$/i.test(s) || /^[<>]/.test(s)) {
    return null
  }
  const neg = /^\(.*\)$/.test(s)
  let cleaned = s.replace(/[₹\s%]/g, '').replace(/[()]/g, '')
  if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.')
  } else {
    cleaned = cleaned.replace(/,/g, '')
  }
  if (!cleaned || cleaned === '-' || cleaned === '.') return null
  const val = Number(cleaned)
  if (!Number.isFinite(val)) return null
  return neg && val > 0 ? -val : val
}

/**
 * Corrects Google-Sheets-locale-scaled Instamart spend (e.g. EU decimal "5000,4442" misread as 50,004,442)
 * using eCPC * clicks or eCPM * impressions when rawSpend is >50x higher than expected.
 */
export function sanitizeInstamartSpend({ rawSpend, clicks, ecpc, impressions, ecpm }) {
  if (rawSpend == null) return { spend: null, corrected: false }
  const expected = (ecpc > 0 && clicks > 0)
    ? ecpc * clicks
    : (ecpm > 0 && impressions > 0 ? ecpm * impressions : null)
  if (expected != null && expected > 0 && rawSpend > expected * 50) {
    for (const div of [100, 1000, 10000]) {
      const cand = rawSpend / div
      if (cand >= expected * 0.7 && cand <= expected * 1.3) {
        return { spend: Math.round(cand * 100) / 100, corrected: true }
      }
    }
    return { spend: Math.round(expected * 100) / 100, corrected: true }
  }
  return { spend: rawSpend, corrected: false }
}

function cleanAdStr(raw) {
  const s = String(raw ?? '').trim()
  if (!s || /^n\/?a$/i.test(s)) return ''
  return s
}

/**
 * Parses a month-first date string (M/D/YYYY or YYYY-MM-DD) into an ISO YYYY-MM-DD string.
 */
export function parseMonthFirstIsoDate(raw) {
  const s = String(raw ?? '').trim()
  if (!s || /^n\/?a$/i.test(s)) return null
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (iso) {
    const y = Number(iso[1])
    const m = Number(iso[2])
    const d = Number(iso[3])
    const dt = new Date(Date.UTC(y, m - 1, d))
    if (m >= 1 && m <= 12 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
    return null
  }
  const mdy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/)
  if (!mdy) return null
  let mon = Number(mdy[1])
  let day = Number(mdy[2])
  const yrRaw = Number(mdy[3])
  const yr = yrRaw < 100 ? 2000 + yrRaw : yrRaw
  if (mon > 12 && day <= 12) {
    day = Number(mdy[1])
    mon = Number(mdy[2])
  }
  const dt = new Date(Date.UTC(yr, mon - 1, day))
  if (mon >= 1 && mon <= 12 && dt.getUTCFullYear() === yr && dt.getUTCMonth() === mon - 1 && dt.getUTCDate() === day) {
    return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return null
}

/**
 * Resolves a YYYY-MM month from campaign start & end ISO dates (midpoint when both are present).
 */
export function resolveCampaignPeriodMonth(startIso, endIso) {
  if (startIso && endIso) {
    const startMs = Date.parse(`${startIso}T00:00:00Z`)
    const endMs = Date.parse(`${endIso}T00:00:00Z`)
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      return new Date(Math.round((startMs + endMs) / 2)).toISOString().slice(0, 7)
    }
  }
  const chosen = startIso || endIso
  return chosen ? chosen.slice(0, 7) : null
}

/**
 * Standardizes dates across DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, and Month-YYYY into ISO strings.
 */
export function standardizeAdDate(raw, granularity = 'day', { defaultYear = null } = {}) {
  const s = String(raw ?? '').trim()
  if (!s || /^n\/?a$/i.test(s)) {
    return { date: null, month: null, period: null, warning: 'Missing date/month' }
  }

  // YYYY-MM explicit month
  const ym = s.match(/^(\d{4})[-/](\d{1,2})$/)
  if (ym && granularity === 'month') {
    const yr = Number(ym[1])
    const m = Number(ym[2])
    if (m >= 1 && m <= 12 && yr >= 2000 && yr <= 2100) {
      const month = `${yr}-${String(m).padStart(2, '0')}`
      return { date: null, month, period: month, warning: null }
    }
  }

  // Month-YYYY / Mon-YYYY (Instamart & Amazon Vendor)
  const monYr = s.match(/^([A-Za-z]+)[-\s]+(\d{2,4})$/)
  if (monYr) {
    const m = MONTH_NAME_MAP[monYr[1].toLowerCase()]
    const yrRaw = Number(monYr[2])
    const yr = yrRaw < 100 ? 2000 + yrRaw : yrRaw
    if (m && yr >= 2000 && yr <= 2100) {
      const month = `${yr}-${String(m).padStart(2, '0')}`
      return { date: null, month, period: month, warning: null }
    }
  }

  // Month-only label (e.g. "October" in updated Ads - Amazon Vendor sheet)
  if (granularity === 'month' && defaultYear && !/^\d+$/.test(s)) {
    const m = parseMonthNameNumber(s)
    if (m) {
      const month = `${defaultYear}-${String(m).padStart(2, '0')}`
      return { date: null, month, period: month, warning: null }
    }
  }

  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (iso) {
    const [, y, m, d] = iso
    const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
    if (dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(m) - 1 && dt.getUTCDate() === Number(d)) {
      const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      return { date, month: date.slice(0, 7), period: date, warning: null }
    }
  }

  // DD-MM-YYYY or DD/MM/YYYY (Blinkit sheets & Amazon start dates)
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/)
  if (dmy) {
    const p1 = Number(dmy[1])
    const p2 = Number(dmy[2])
    const yrRaw = Number(dmy[3])
    const yr = yrRaw < 100 ? 2000 + yrRaw : yrRaw
    // Treat DD-MM-YYYY as primary (all Blinkit & Amazon start dates in sheet follow DMY except M/D/Y fallback if p2 > 12)
    let day = p1
    let mon = p2
    if (mon > 12 && day <= 12) {
      mon = p1
      day = p2
    }
    const dt = new Date(Date.UTC(yr, mon - 1, day))
    if (mon >= 1 && mon <= 12 && dt.getUTCFullYear() === yr && dt.getUTCMonth() === mon - 1 && dt.getUTCDate() === day) {
      const date = `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      return granularity === 'month'
        ? { date: null, month: date.slice(0, 7), period: date.slice(0, 7), warning: null }
        : { date, month: date.slice(0, 7), period: date, warning: null }
    }
  }

  return { date: null, month: null, period: null, warning: `Unparsed date: "${s}"` }
}

function resolveChannelLabel(tabCfg) {
  if (tabCfg.platform === 'Swiggy Instamart') return 'Swiggy Instamart'
  return `${tabCfg.platform} ${tabCfg.account_type}`
}

function normalizeAdTypeLabel(tabCfg, obj) {
  if (tabCfg.tab === 'Ads - Instamart') {
    const bid = cleanAdStr(obj['Bidding Type'] ?? obj['BIDDING_TYPE'])
    if (/cpc/i.test(bid)) return 'INSTAMART_CPC'
    if (/cpm/i.test(bid)) return 'INSTAMART_CPM'
    return 'INSTAMART'
  }
  if (tabCfg.tab === 'Ads - Amazon Vendor') {
    const t = cleanAdStr(obj['Type'])
    return t ? `AMAZON_${t.toUpperCase()}` : 'AMAZON_SP'
  }
  return tabCfg.ad_type
}

function isTotalOrRepeatedHeader(obj, headers) {
  const vals = Object.values(obj).map(v => String(v ?? '').trim())
  if (!vals.some(Boolean)) return true
  if (/^(grand\s+)?total$/i.test(vals[0] || '') || /^(grand\s+)?total$/i.test(vals[1] || '')) return true
  for (const key of ['Month', 'Month-Year', 'Campaign Name', 'Campaign name', 'CAMPAIGN_NAME']) {
    if (/^(grand\s+)?total$/i.test(String(obj[key] ?? '').trim())) return true
  }
  const matchesHeader = headers.filter(h => h && String(obj[h] ?? '').trim() === h).length
  return matchesHeader >= Math.min(3, headers.filter(Boolean).length)
}

function inferAmazonTabYear(objs) {
  let maxYear = 0
  for (const obj of objs) {
    const explicit = standardizeAdDate(obj['Month'] ?? obj['Month-Year'], 'month')
    if (explicit.month) {
      const y = Number(explicit.month.slice(0, 4))
      if (y > maxYear) maxYear = y
    }
    const startDt = standardizeAdDate(obj['Start Date'] ?? obj['Campaign start date'], 'day')
    if (startDt.date) {
      const y = Number(startDt.date.slice(0, 4))
      if (y > maxYear) maxYear = y
    }
  }
  return maxYear || new Date().getFullYear()
}

/**
 * Normalizes a parsed 2D grid from any of the 7 Ads sheets into the unified schema,
 * dropping exact duplicate rows and flagging missing values/unknown columns.
 */
export function normalizeAdsTabRows(tabCfg, rawGrid = []) {
  const health = {
    id: tabCfg.id,
    source_sheet: tabCfg.tab,
    platform: tabCfg.platform,
    account_type: tabCfg.account_type,
    ad_type: tabCfg.ad_type,
    granularity: tabCfg.granularity,
    rawRows: 0,
    duplicatesDropped: 0,
    acceptedRows: 0,
    earliestPeriod: null,
    latestPeriod: null,
    warnings: [],
    unknownColumns: [],
  }

  if (!Array.isArray(rawGrid) || rawGrid.length < 2) {
    health.warnings.push('No data rows found in sheet')
    return { rows: [], health }
  }

  const headerRow = rawGrid[0].map(h => String(h ?? '').replace(/\s+/g, ' ').trim())
  const unknownCols = headerRow.filter(h => h && !KNOWN_HEADERS_BY_SCHEMA.has(h) && !/^Column_\d+$/.test(h))
  if (unknownCols.length) {
    health.unknownColumns = unknownCols
    health.warnings.push(`New/unmapped columns preserved in extra_fields: ${unknownCols.join(', ')}`)
  }

  const objs = recordsToObjects(headerRow, rawGrid.slice(1))
  health.rawRows = objs.length
  const hasDailyDateColumn = headerRow.some(h => /^date$/i.test(h))
  const isAmazonTab = tabCfg.tab === 'Ads - Amazon Vendor'
  const amazonDefaultYear = isAmazonTab ? inferAmazonTabYear(objs) : null

  const seenExact = new Set()
  const rows = []
  let missingDateCount = 0
  let missingSpendCount = 0
  let scaledSpendCount = 0
  let rollupDateCount = 0

  for (const obj of objs) {
    if (isTotalOrRepeatedHeader(obj, headerRow)) continue

    // Exact duplicate check across all non-empty header columns
    const dedupeKey = headerRow.map((h, i) => (h ? `${i}:${String(obj[h] ?? '').trim()}` : '')).filter(Boolean).join('\x01')
    if (seenExact.has(dedupeKey)) {
      health.duplicatesDropped += 1
      continue
    }
    seenExact.add(dedupeKey)

    const isInstamart = tabCfg.tab === 'Ads - Instamart'
    const isAmazon = isAmazonTab
    const isBlinkitListing = tabCfg.ad_type === 'PRODUCT_LISTING'
    const isBlinkitReco = tabCfg.ad_type === 'PRODUCT_RECOMMENDATION'
    const isBlinkitBooster = tabCfg.ad_type === 'BRAND_BOOSTER'

    const rawDateCell = obj['Date'] ?? obj['DATE'] ?? obj['date']
    const dailyParsed = rawDateCell ? standardizeAdDate(rawDateCell, 'day') : null
    // Guard daily Instamart tab against blank-Date trailing duplicate rows
    if (isInstamart && hasDailyDateColumn && !(dailyParsed && dailyParsed.date)) {
      missingDateCount += 1
      continue
    }
    const rawPeriod = isInstamart
      ? obj['Month']
      : (isAmazon ? (obj['Month'] ?? obj['Month-Year'] ?? rawDateCell) : rawDateCell)
    const rawInstStart = obj['Campaign Start Date'] ?? obj['CAMPAIGN_START_DATE']
    const rawInstEnd = obj['Campaign End Date'] ?? obj['CAMPAIGN_END_DATE']
    const startIso = isInstamart
      ? (dailyParsed?.date ? (standardizeAdDate(rawInstStart, 'day').date || parseMonthFirstIsoDate(rawInstStart)) : parseMonthFirstIsoDate(rawInstStart))
      : (isAmazon ? standardizeAdDate(obj['Start Date'] ?? obj['Campaign start date'], 'day').date : null)
    const endIso = isInstamart
      ? (dailyParsed?.date ? (standardizeAdDate(rawInstEnd, 'day').date || parseMonthFirstIsoDate(rawInstEnd)) : parseMonthFirstIsoDate(rawInstEnd))
      : (isAmazon ? standardizeAdDate(obj['Campaign end date'], 'day').date : null)
    let parsedDt = (dailyParsed && dailyParsed.date)
      ? dailyParsed
      : standardizeAdDate(rawPeriod, tabCfg.granularity, isAmazon ? { defaultYear: amazonDefaultYear } : undefined)
    if (!parsedDt.period && (isInstamart || isAmazon)) {
      const resolvedMonth = resolveCampaignPeriodMonth(startIso, endIso)
      if (resolvedMonth) {
        parsedDt = { date: null, month: resolvedMonth, period: resolvedMonth, warning: null }
      }
    }
    if (!parsedDt.period) {
      missingDateCount += 1
      continue
    }

    if (!health.earliestPeriod || parsedDt.period < health.earliestPeriod) health.earliestPeriod = parsedDt.period
    if (!health.latestPeriod || parsedDt.period > health.latestPeriod) health.latestPeriod = parsedDt.period

    let campaignId = ''
    let campaignName = ''
    let campaignStatus = ''
    let adGroup = null
    let keywordSearchTerm = null
    let targetingValue = null
    let matchType = null
    let mostViewedPos = null
    let impressions = null
    let clicks = null
    let directAtc = null
    let indirectAtc = null
    let addToCarts = null
    let spend = null
    let orders = null
    let units = null
    let directUnits = null
    let indirectUnits = null
    let adRevenue = null
    let directSales = null
    let indirectSales = null
    let newToBrand = null
    let budgetDaily = null
    let pacingType = ''
    let sheetCtr = null
    let tosImpShare = null
    let brandName = ''
    let cityCount = null
    let keywordCount = null
    let productCount = null
    let a2cRate = null
    let ecpm = null
    let ecpc = null

    if (isInstamart) {
      campaignId = cleanAdStr(obj['Campaign ID'] ?? obj['CAMPAIGN_ID'])
      campaignName = cleanAdStr(obj['Campaign Name'] ?? obj['CAMPAIGN_NAME'])
      campaignStatus = cleanAdStr(obj['Campaign Status'] ?? obj['CAMPAIGN_STATUS'])
      adGroup = cleanAdStr(obj['Goal'] ?? obj['GOAL']) || null
      brandName = normalizeInstamartBrand(cleanAdStr(obj['Brand Name'] ?? obj['BRAND_NAME']))
      cityCount = cleanAdNumber(obj['City Count'] ?? obj['CITY_COUNT'])
      keywordCount = cleanAdNumber(obj['Keyword Count'] ?? obj['KEYWORD_COUNT'])
      productCount = cleanAdNumber(obj['Product Count'] ?? obj['PRODUCT_COUNT'])
      ecpm = cleanAdNumber(obj['eCPM'])
      ecpc = cleanAdNumber(obj['eCPC'])
      impressions = cleanAdNumber(obj['Total Impressions'] ?? obj['TOTAL_IMPRESSIONS'])
      clicks = cleanAdNumber(obj['Total Clicks'] ?? obj['TOTAL_CLICKS'])
      addToCarts = cleanAdNumber(obj['Total A2C'] ?? obj['TOTAL_A2C'])
      sheetCtr = cleanAdNumber(obj['Total CTR'] ?? obj['TOTAL_CTR'])
      a2cRate = cleanAdNumber(obj['A2C Rate'] ?? obj['A2C_RATE'])
      const spendCheck = sanitizeInstamartSpend({
        rawSpend: cleanAdNumber(obj['Total Budget Burnt'] ?? obj['TOTAL_BUDGET_BURNT']),
        clicks,
        ecpc,
        impressions,
        ecpm,
      })
      spend = spendCheck.spend
      if (spendCheck.corrected) scaledSpendCount += 1
      if (parsedDt.date && endIso && endIso.slice(0, 7) < parsedDt.date.slice(0, 7)) {
        rollupDateCount += 1
      }
      orders = cleanAdNumber(obj['Total Conversions'] ?? obj['TOTAL_CONVERSIONS'])
      adRevenue = cleanAdNumber(obj['Total GMV'] ?? obj['TOTAL_GMV'])
      directSales = cleanAdNumber(obj['Total Direct GMV (7 Days)'] ?? obj['TOTAL_DIRECT_GMV_7_DAYS'])
      const direct14 = cleanAdNumber(obj['Total Direct GMV (14 Days)'] ?? obj['TOTAL_DIRECT_GMV_14_DAYS'])
      const bestDirect = direct14 ?? directSales
      indirectSales = (adRevenue != null && bestDirect != null) ? Math.max(0, adRevenue - bestDirect) : null
      newToBrand = cleanAdNumber(obj['Total Attributed User Count'] ?? obj['TOTAL_ATTRIBUTED_USER_COUNT'])
      budgetDaily = cleanAdNumber(obj['Total Budget'] ?? obj['TOTAL_BUDGET'])
      pacingType = cleanAdStr(obj['Budget Type'] ?? obj['BUDGET_TYPE'])
    } else if (isAmazon) {
      const isNewAmazonSchema =
        Object.prototype.hasOwnProperty.call(obj, 'Ad Spend') ||
        Object.prototype.hasOwnProperty.call(obj, 'Ad Revenue') ||
        Object.prototype.hasOwnProperty.call(obj, 'Budget Amount')
      campaignId = cleanAdStr(obj['Campaign ID'])
      campaignName = cleanAdStr(obj['Campaign Name'] || obj['Campaign name'])
      campaignStatus = cleanAdStr(obj['Status']) || cleanAdStr(obj['State'])
      adGroup = cleanAdStr(obj['Targeting']) || null
      impressions = cleanAdNumber(obj['Impressions'])
      clicks = cleanAdNumber(obj['Clicks'])
      if (isNewAmazonSchema) {
        spend = cleanAdNumber(obj['Ad Spend']) ?? cleanAdNumber(obj['Total cost']) ?? cleanAdNumber(obj['Total cost (converted)'])
        adRevenue = cleanAdNumber(obj['Ad Revenue'])
        orders = cleanAdNumber(obj['Total Orders'])
        budgetDaily = cleanAdNumber(obj['Budget Amount'])
        sheetCtr = cleanAdNumber(obj['CTR %']) ?? cleanAdNumber(obj['CTR'])
        newToBrand = cleanAdNumber(obj['Purchase (NTB)'])
        tosImpShare = cleanAdStr(obj['Top-of-search Impression']) || cleanAdStr(obj['Top-of-search impression share']) || null
      } else {
        // Legacy workbook schema: Campaign budget amount = Total Spend, Total cost = Ad Revenue
        spend = cleanAdNumber(obj['Campaign budget amount']) ?? cleanAdNumber(obj['Campaign budget amount (converted)'])
        adRevenue = cleanAdNumber(obj['Total cost']) ?? cleanAdNumber(obj['Total cost (converted)'])
        budgetDaily = null
        sheetCtr = cleanAdNumber(obj['CTR'])
        tosImpShare = cleanAdStr(obj['Top-of-search impression share']) || null
      }
    } else {
      campaignId = cleanAdStr(obj['Campaign ID'])
      campaignName = cleanAdStr(obj['Campaign Name'])
      adGroup = cleanAdStr(obj['Targeting Type']) || null
      targetingValue = cleanAdStr(obj['Targeting Value']) || null
      if ((isBlinkitListing || isBlinkitBooster) && /keyword/i.test(adGroup || '')) {
        keywordSearchTerm = targetingValue
      }
      matchType = cleanAdStr(obj['Match Type']) || null
      mostViewedPos = cleanAdNumber(obj['Most Viewed Position'])
      pacingType = cleanAdStr(obj['Pacing Type'])
      impressions = cleanAdNumber(obj['Impressions'])
      spend = cleanAdNumber(obj['Estimated Budget Consumed'])

      if (isBlinkitBooster) {
        clicks = cleanAdNumber(obj['Unique Clicks'])
        sheetCtr = cleanAdNumber(obj['CTR'])
      } else if (isBlinkitListing || isBlinkitReco) {
        directAtc = cleanAdNumber(obj['Direct ATC'])
        indirectAtc = cleanAdNumber(obj['Indirect ATC'])
        addToCarts = (directAtc != null || indirectAtc != null) ? ((directAtc ?? 0) + (indirectAtc ?? 0)) : null
        directUnits = cleanAdNumber(obj['Direct Quantities Sold'])
        indirectUnits = cleanAdNumber(obj['Indirect Quantities Sold'])
        units = (directUnits != null || indirectUnits != null) ? ((directUnits ?? 0) + (indirectUnits ?? 0)) : null
        directSales = cleanAdNumber(obj['Direct Sales'])
        indirectSales = cleanAdNumber(obj['Indirect Sales'])
        adRevenue = (directSales != null || indirectSales != null) ? ((directSales ?? 0) + (indirectSales ?? 0)) : null
        newToBrand = cleanAdNumber(obj['New Users Acquired'])
      }
    }

    if (spend == null) missingSpendCount += 1

    // Skip rows with zero activity across all measurable metrics unless spend is present
    if ((spend ?? 0) === 0 && (impressions ?? 0) === 0 && (clicks ?? 0) === 0 && (adRevenue ?? 0) === 0) {
      // Keep zero-activity campaign definitions on Amazon/Instamart only if budget exists? Wait: keeping rows with spend==0 inflates count of active rows,
      // but Amazon budget pacing needs budget rows? Actually keeping them with spend=0 is fine and faithful to raw sheet!
    }

    const extra_fields = {}
    for (const col of unknownCols) {
      if (obj[col] !== '') extra_fields[col] = obj[col]
    }

    rows.push({
      source_sheet: tabCfg.tab,
      granularity: parsedDt.date ? 'day' : 'month',
      date: parsedDt.date,
      month: parsedDt.month,
      period: parsedDt.period,
      platform: tabCfg.platform,
      account_type: tabCfg.account_type,
      channel_label: resolveChannelLabel(tabCfg),
      ad_type: tabCfg.ad_type,
      ad_type_detail: normalizeAdTypeLabel(tabCfg, obj),
      campaign_id: campaignId,
      campaign_name: campaignName,
      campaign_status: campaignStatus,
      campaign_start_date: startIso,
      campaign_end_date: endIso,
      ad_group: adGroup,
      sku_product: null, // Explicitly null: none of the 7 Ads sheets include a SKU/ASIN column
      keyword_search_term: keywordSearchTerm,
      targeting_value: targetingValue,
      match_type: matchType,
      most_viewed_position: mostViewedPos,
      pacing_type: pacingType,
      impressions,
      clicks,
      add_to_carts: addToCarts,
      direct_atc: directAtc,
      indirect_atc: indirectAtc,
      spend,
      orders,
      units,
      direct_units: directUnits,
      indirect_units: indirectUnits,
      ad_revenue: adRevenue,
      direct_sales: directSales,
      indirect_sales: indirectSales,
      new_to_brand: newToBrand,
      budget_daily: budgetDaily,
      sheet_ctr: sheetCtr,
      tos_impression_share: tosImpShare,
      brand_name: brandName || null,
      city_count: cityCount,
      keyword_count: keywordCount,
      product_count: productCount,
      a2c_rate: a2cRate,
      ecpm,
      ecpc,
      extra_fields: Object.keys(extra_fields).length ? extra_fields : null,
    })
  }

  if (missingDateCount > 0) health.warnings.push(`${missingDateCount} row(s) skipped due to missing/unparseable date`)
  if (missingSpendCount > 0) health.warnings.push(`${missingSpendCount} row(s) had missing/blank spend values`)
  if (scaledSpendCount > 0) health.warnings.push(`${scaledSpendCount} row(s) had locale-scaled TOTAL_BUDGET_BURNT normalized via eCPC/eCPM`)
  if (rollupDateCount > 0) health.warnings.push(`${rollupDateCount} row(s) have Date in a month after CAMPAIGN_END_DATE (possible prior-month rollup)`)

  const finalRows = tabCfg.tab === 'Ads - Instamart' ? reconcileInstamartRollupRows(rows, health) : rows

  if (health.duplicatesDropped > 0) health.warnings.push(`${health.duplicatesDropped} exact duplicate rows dropped`)
  health.acceptedRows = finalRows.length
  if (finalRows.length > 0) {
    health.earliestPeriod = finalRows.reduce((min, r) => (!min || r.period < min ? r.period : min), null)
    health.latestPeriod = finalRows.reduce((max, r) => (!max || r.period > max ? r.period : max), null)
  }

  return { rows: finalRows, health }
}

function shiftYmIso(ym, deltaMonths) {
  const [y, m] = ym.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}

function medianNum(values) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * Detects YYYY-MM-01 prior-month rollup dumps in daily Instamart rows:
 * - Drops rows whose campaign already has daily rows in the prior month (avoiding double-counting)
 * - Re-attributes missing prior-month campaigns from YYYY-MM-01 back to monthly YYYY-(MM-1)
 */
export function reconcileInstamartRollupRows(rows = [], health = null, {
  getDate = r => r.date,
  getSpend = r => r.spend || 0,
  getCampaignKey = r => r.campaign_id || r.campaign_name || '',
  getEndDate = r => r.campaign_end_date || null,
  asMonthly = (r, prevYm) => ({ ...r, granularity: 'month', date: null, month: prevYm, period: prevYm }),
} = {}) {
  const byDate = new Map()
  for (const r of rows) {
    const dt = getDate(r)
    if (!dt) continue
    if (!byDate.has(dt)) byDate.set(dt, [])
    byDate.get(dt).push(r)
  }

  const rollupDates = new Map()
  for (const [dt, dayRows] of byDate.entries()) {
    if (!dt.endsWith('-01')) continue
    const ym = dt.slice(0, 7)
    const prevYm = shiftYmIso(ym, -1)

    const otherDaySpends = []
    const prevCampSpends = new Map()
    const curCampSpends = new Map()
    for (const [otherDt, oRows] of byDate.entries()) {
      if (otherDt.slice(0, 7) === ym && otherDt !== dt) {
        otherDaySpends.push(oRows.reduce((s, x) => s + getSpend(x), 0))
        for (const x of oRows) {
          const ck = getCampaignKey(x)
          if (!ck) continue
          if (!curCampSpends.has(ck)) curCampSpends.set(ck, [])
          curCampSpends.get(ck).push(getSpend(x))
        }
      }
      if (otherDt.slice(0, 7) === prevYm) {
        for (const x of oRows) {
          const ck = getCampaignKey(x)
          if (ck) prevCampSpends.set(ck, (prevCampSpends.get(ck) || 0) + getSpend(x))
        }
      }
    }

    const daySpend = dayRows.reduce((s, x) => s + getSpend(x), 0)
    const med = medianNum(otherDaySpends)
    if (!(daySpend > Math.max(50000, med * 5))) continue

    const hasPastEnd = dayRows.some(r => {
      const end = getEndDate(r)
      return end && end.slice(0, 7) < ym
    })
    const matchesPriorCamp = dayRows.some(r => {
      const ck = getCampaignKey(r)
      const prevSum = ck ? (prevCampSpends.get(ck) || 0) : 0
      const sp = getSpend(r)
      return prevSum > 500 && sp > 0 && Math.abs(sp - prevSum) / Math.max(sp, prevSum) <= 0.15
    })
    if (hasPastEnd || matchesPriorCamp) {
      const curCampMedians = new Map()
      for (const [ck, vals] of curCampSpends.entries()) {
        curCampMedians.set(ck, medianNum(vals))
      }
      rollupDates.set(dt, {
        ym,
        prevYm,
        prevCampSpends,
        curCampMedians,
        droppedDups: 0,
        movedCount: 0,
        keptDailyCount: 0,
      })
    }
  }

  if (!rollupDates.size) return rows

  const out = []
  let droppedDups = 0
  let movedCount = 0
  for (const r of rows) {
    const dt = getDate(r)
    const info = dt ? rollupDates.get(dt) : null
    if (!info) {
      out.push(r)
      continue
    }
    const ck = getCampaignKey(r)
    const prevSum = ck ? (info.prevCampSpends.get(ck) || 0) : 0
    const curMed = ck ? (info.curCampMedians.get(ck) || 0) : 0
    const end = getEndDate(r)
    const endsBeforeMonth = Boolean(end && end.slice(0, 7) < info.ym)
    const sp = getSpend(r)

    const matchesPriorTotal = prevSum > 0 && (
      (sp > 0 && Math.abs(sp - prevSum) / Math.max(sp, prevSum) <= 0.15) ||
      (endsBeforeMonth && prevSum >= sp * 0.5)
    )
    if (matchesPriorTotal) {
      droppedDups += 1
      info.droppedDups += 1
      continue
    }

    // Preserve genuine daily rows added later on YYYY-MM-01 alongside prior-month rollup dumps
    const looksLikeCurrentDaily = !endsBeforeMonth && curMed > 0 && sp <= Math.max(curMed * 2.5, 5000)
    if (looksLikeCurrentDaily) {
      info.keptDailyCount += 1
      out.push(r)
      continue
    }

    movedCount += 1
    info.movedCount += 1
    out.push(asMonthly(r, info.prevYm))
  }

  if (health) {
    health.reconciledRollups = [...rollupDates.entries()].map(([date, info]) => ({
      date,
      prevYm: info.prevYm,
      droppedDups: info.droppedDups,
      movedCount: info.movedCount,
      keptDailyCount: info.keptDailyCount,
    }))
    if (health.warnings) {
      const datesTxt = [...rollupDates.keys()].join(', ')
      health.warnings.push(`Reconciled prior-month rollup on ${datesTxt}: dropped ${droppedDups} duplicate(s), moved ${movedCount} campaign(s) to prior month`)
    }
  }
  return out
}

export async function fetchAdsTabCSV(tabCfg, spreadsheetId = adsConfig.spreadsheetId) {
  // Prefer export=csv&gid=... because gviz/tq blanks DD-MM-YYYY strings for days 13-31
  const urls = []
  if (tabCfg.gid) {
    urls.push(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${encodeURIComponent(tabCfg.gid)}&t=${Date.now()}`)
  }
  urls.push(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabCfg.tab)}&t=${Date.now()}`)

  let lastError = null
  for (const url of urls) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 25000)
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal })
      clearTimeout(timer)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      if (/^\s*<(?:!doctype|html)/i.test(text) || /Sign in to continue/i.test(text)) {
        throw new Error('Google Sheets returned sign-in/HTML instead of CSV')
      }
      const grid = parseCSVRaw(text)
      if (!grid.length) throw new Error('Empty CSV returned')
      return normalizeAdsTabRows(tabCfg, grid)
    } catch (err) {
      lastError = err
    }
  }

  return {
    rows: [],
    health: {
      id: tabCfg.id,
      source_sheet: tabCfg.tab,
      platform: tabCfg.platform,
      account_type: tabCfg.account_type,
      ad_type: tabCfg.ad_type,
      granularity: tabCfg.granularity,
      rawRows: 0,
      duplicatesDropped: 0,
      acceptedRows: 0,
      earliestPeriod: null,
      latestPeriod: null,
      warnings: [lastError?.message || 'Failed to load sheet'],
      error: lastError?.message || 'Failed to load sheet',
      unknownColumns: [],
    },
  }
}

export async function loadAllAdsTabs(config = adsConfig) {
  const results = await Promise.all((config.tabs || []).map(t => fetchAdsTabCSV(t, config.spreadsheetId)))
  const rows = []
  const health = []
  for (const res of results) {
    rows.push(...res.rows)
    health.push(res.health)
  }
  return {
    rows,
    health,
    timestamp: new Date().toISOString(),
  }
}
