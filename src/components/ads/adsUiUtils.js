export const controlStyle = {
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 8,
  padding: '7px 10px',
  color: '#f1f5f9',
  fontSize: 12,
}

export const cardStyle = {
  background: '#1e293b',
  borderRadius: 12,
  padding: 18,
  border: '1px solid #334155',
}

export function formatINR(val, { compact = false } = {}) {
  if (val == null || !Number.isFinite(val)) return '—'
  const abs = Math.abs(val)
  const sign = val < 0 ? '-' : ''
  if (compact) {
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`
}

export function formatNum(val, decimals = 0) {
  if (val == null || !Number.isFinite(val)) return '—'
  if (decimals > 0) return Number(val).toFixed(decimals)
  return Math.round(val).toLocaleString('en-IN')
}

export function formatDeltaText(deltaPct, label = 'vs prev', invertGood = false) {
  if (deltaPct == null || !Number.isFinite(deltaPct)) return `${label}: No prior data`
  const sign = deltaPct > 0 ? '+' : ''
  const good = invertGood ? deltaPct <= 0 : deltaPct >= 0
  return `${good ? '▲' : '▼'} ${sign}${deltaPct.toFixed(1)}% ${label}`
}

export function roasTone(roas, cfg) {
  if (roas == null) return { color: '#94a3b8', bg: 'transparent' }
  if (roas >= cfg.targetRoas) return { color: '#4ade80', bg: 'rgba(74,222,128,0.12)' }
  if (roas >= cfg.breakEvenRoas) return { color: '#facc15', bg: 'rgba(250,204,21,0.12)' }
  return { color: '#f87171', bg: 'rgba(248,113,113,0.14)' }
}

export function downloadAdsCsv(filename, columns, rows) {
  const esc = (v) => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const headerLine = columns.map(c => esc(c.label)).join(',')
  const bodyLines = (rows || []).map(r => columns.map(c => esc(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','))
  const csv = '\uFEFF' + [headerLine, ...bodyLines].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
