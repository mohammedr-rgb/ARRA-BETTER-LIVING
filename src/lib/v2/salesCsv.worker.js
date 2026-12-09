function parseCsv(text, headerRow = 1) {
  const records = []
  let record = [], value = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { value += '"'; i++ }
      else if (char === '"') quoted = false
      else value += char
    } else if (char === '"') quoted = true
    else if (char === ',') { record.push(value.trim()); value = '' }
    else if (char === '\n') { record.push(value.trim()); records.push(record); record = []; value = '' }
    else if (char !== '\r') value += char
  }
  if (value || record.length) { record.push(value.trim()); records.push(record) }
  const headerIndex = Math.max(0, Math.floor(Number(headerRow) || 1) - 1)
  const headers = (records[headerIndex] || []).map((header, index) => header || `__extra_${index}`)
  return records.slice(headerIndex + 1).map((row, index) => ({
    ...Object.fromEntries(headers.map((header, column) => [header, row[column] || ''])),
    __sourceRow: headerIndex + index + 2,
  }))
}

self.onmessage = event => {
  try { self.postMessage({ rows: parseCsv(event.data.csv, event.data.headerRow) }) }
  catch (error) { self.postMessage({ error: error?.message || 'CSV parsing failed' }) }
}
