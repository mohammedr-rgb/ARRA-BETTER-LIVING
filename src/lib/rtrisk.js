import { uniqueByPO, parseMMDDDate, num } from './utils'

export function buildRTRiskContext(allData) {
  const poData = uniqueByPO(allData || [])
  const cityStats = new Map()
  const platStats = new Map()
  const prodStats = new Map()

  for (const r of poData) {
    const city = r['City'] || ''
    if (city) {
      const c = cityStats.get(city) || { total: 0, rto: 0 }
      c.total++
      if (r['Status'] === 'RTO') c.rto++
      cityStats.set(city, c)
    }
    const plat = r['Platform'] || ''
    if (plat) {
      const p = platStats.get(plat) || { total: 0, rto: 0 }
      p.total++
      if (r['Status'] === 'RTO') p.rto++
      platStats.set(plat, p)
    }
  }

  for (const r of (allData || [])) {
    if (r['Status'] !== 'Delivered') continue
    const prod = r['Product'] || ''
    if (!prod) continue
    const ps = prodStats.get(prod) || { qty: 0, del: 0 }
    ps.qty += num(r['PO Qty'])
    ps.del += num(r['Delivered QTY'])
    prodStats.set(prod, ps)
  }

  return { poData, cityStats, platStats, prodStats }
}

export function calculateRTRisk(row, allData, precomputedContext) {
  const city = row['City'] || ''
  const platform = row['Platform'] || ''
  const product = row['Product'] || ''
  const released = parseMMDDDate(row['PO Released Date(MM-DD-YYYY)'])

  const ctx = Array.isArray(precomputedContext) || !precomputedContext
    ? buildRTRiskContext(allData)
    : precomputedContext
  let riskScore = 0
  const factors = []

  // City RTO rate (0-30 points)
  const cStat = ctx.cityStats.get(city)
  const cityRTORate = cStat?.total ? cStat.rto / cStat.total : 0
  if (cityRTORate > 0.25) {
    riskScore += 30
    factors.push({ label: 'City RTO Rate', value: `${Math.round(cityRTORate * 100)}%`, severity: 'high' })
  } else if (cityRTORate > 0.15) {
    riskScore += 20
    factors.push({ label: 'City RTO Rate', value: `${Math.round(cityRTORate * 100)}%`, severity: 'medium' })
  } else if (cityRTORate > 0.05) {
    riskScore += 10
    factors.push({ label: 'City RTO Rate', value: `${Math.round(cityRTORate * 100)}%`, severity: 'low' })
  }

  // Platform RTO rate (0-25 points)
  const pStat = ctx.platStats.get(platform)
  const platRTORate = pStat?.total ? pStat.rto / pStat.total : 0
  if (platRTORate > 0.2) {
    riskScore += 25
    factors.push({ label: 'Platform RTO Rate', value: `${Math.round(platRTORate * 100)}%`, severity: 'high' })
  } else if (platRTORate > 0.1) {
    riskScore += 15
    factors.push({ label: 'Platform RTO Rate', value: `${Math.round(platRTORate * 100)}%`, severity: 'medium' })
  }

  // Product fill rate (0-20 points)
  const ps = ctx.prodStats.get(product)
  const prodFillRate = ps?.qty ? ps.del / ps.qty : 1
  if (prodFillRate < 0.5) {
    riskScore += 20
    factors.push({ label: 'Product Fill Rate', value: `${Math.round(prodFillRate * 100)}%`, severity: 'high' })
  } else if (prodFillRate < 0.7) {
    riskScore += 10
    factors.push({ label: 'Product Fill Rate', value: `${Math.round(prodFillRate * 100)}%`, severity: 'medium' })
  }

  // Aging factor (0-15 points)
  if (released) {
    const daysSinceRelease = Math.floor((new Date() - released) / 86400000)
    if (daysSinceRelease > 30) {
      riskScore += 15
      factors.push({ label: 'PO Age', value: `${daysSinceRelease} days`, severity: 'high' })
    } else if (daysSinceRelease > 14) {
      riskScore += 8
      factors.push({ label: 'PO Age', value: `${daysSinceRelease} days`, severity: 'medium' })
    }
  }

  // Value at risk (0-10 points)
  const value = num(row['PO Value with Tax'])
  if (value > 100000) {
    riskScore += 10
    factors.push({ label: 'High Value PO', value: '₹' + value.toLocaleString(), severity: 'medium' })
  } else if (value > 50000) {
    riskScore += 5
    factors.push({ label: 'Medium Value PO', value: '₹' + value.toLocaleString(), severity: 'low' })
  }

  return { score: Math.min(riskScore, 100), factors }
}

export function getRiskLevel(score) {
  if (score >= 60) return { level: 'High', color: '#ef4444', bg: 'rgba(239,68,68,0.15)' }
  if (score >= 30) return { level: 'Medium', color: '#eab308', bg: 'rgba(234,179,8,0.15)' }
  return { level: 'Low', color: '#22c55e', bg: 'rgba(34,197,94,0.15)' }
}
