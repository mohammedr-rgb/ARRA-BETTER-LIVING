const DB_NAME = 'arra-sales-data-v2'
const DB_VERSION = 1
const STORE = 'sheets'

function openCache() {
  if (!globalThis.indexedDB) return Promise.resolve(null)
  return new Promise(resolve => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => resolve(null)
  })
}

async function cacheGet(id) {
  const db = await openCache()
  if (!db) return null
  return new Promise(resolve => {
    const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id)
    request.onsuccess = () => resolve(request.result || null)
    request.onerror = () => resolve(null)
  })
}

async function cachePut(value) {
  const db = await openCache()
  if (!db) return
  await new Promise(resolve => {
    const request = db.transaction(STORE, 'readwrite').objectStore(STORE).put(value)
    request.onsuccess = request.onerror = () => resolve()
  })
}

function parseInWorker(csv, headerRow) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./salesCsv.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = event => {
      worker.terminate()
      if (event.data?.error) reject(new Error(event.data.error))
      else resolve(event.data.rows || [])
    }
    worker.onerror = event => { worker.terminate(); reject(new Error(event.message || 'CSV worker failed')) }
    worker.postMessage({ csv, headerRow })
  })
}

function getSpreadsheetId(url) {
  return String(url || '').match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] || ''
}

async function fetchSource(source, spreadsheetUrl) {
  const spreadsheetId = getSpreadsheetId(spreadsheetUrl)
  if (!spreadsheetId) return { id: source.id, rows: [], syncedAt: null, mode: 'missing', error: 'Configure a valid Sales workbook URL.' }
  const cacheKey = `${spreadsheetId}:${source.gid || source.tab}:${source.headerRow || 1}`
  const encodedId = encodeURIComponent(spreadsheetId)
  const urls = [
    ...(source.gid ? [`https://docs.google.com/spreadsheets/d/${encodedId}/export?format=csv&gid=${encodeURIComponent(source.gid)}`] : []),
    `https://docs.google.com/spreadsheets/d/${encodedId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(source.tab)}&t=${Date.now()}`,
  ]
  let lastError
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of urls) {
      try {
        const response = await fetch(url, { cache: 'no-store' })
        if (!response.ok) throw new Error(`HTTP ${response.status}; check workbook access and tab name.`)
        const csv = await response.text()
        if (/^\s*<!doctype html/i.test(csv) || /Sign in to continue/i.test(csv)) throw new Error('Google Sheets returned a sign-in page; confirm the workbook is shared for viewing.')
        const rows = await parseInWorker(csv, source.headerRow)
        if (!rows.length) throw new Error('This source tab returned no data rows.')
        const syncedAt = new Date().toISOString()
        await cachePut({ id: cacheKey, rows, syncedAt })
        return { id: source.id, rows, syncedAt, mode: 'live', error: null }
      } catch (error) {
        lastError = error
      }
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400 * (2 ** attempt)))
  }
  const cached = await cacheGet(cacheKey)
  if (cached) return { id: source.id, rows: cached.rows, syncedAt: cached.syncedAt, mode: 'cached', error: lastError?.message || 'Live refresh failed.' }
  return { id: source.id, rows: [], syncedAt: null, mode: 'missing', error: lastError?.message || 'Source unavailable.' }
}

export async function loadSalesSources(sources, spreadsheetUrl) {
  return Promise.all(sources.map(source => fetchSource(source, source.spreadsheetUrl || spreadsheetUrl)))
}
