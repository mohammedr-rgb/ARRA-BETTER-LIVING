import { useState, useContext } from 'react'
import { UserContext } from '../lib/userContext'
import { ProfileSection } from '../components/ui'
import { EMPTY_JIOMART_CONFIG, JIOMART_DATASETS, loadJioMartConfig, saveJioMartConfig, getSpreadsheetId } from '../lib/jiomartConfig'
import { parseCSV } from '../lib/utils'

const inputStyle = { width: '100%', boxSizing: 'border-box', background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '10px 12px', fontSize: 13 }

export default function SettingsTab() {
  const { userEmail, setUserEmail } = useContext(UserContext)
  const [editEmail, setEditEmail] = useState(userEmail)
  const [section, setSection] = useState('profile')
  const [config, setConfig] = useState(loadJioMartConfig)
  const [mappingText, setMappingText] = useState(() => Object.fromEntries(JIOMART_DATASETS.map(({ id }) => [id, JSON.stringify(loadJioMartConfig().datasets[id].mapping, null, 2)])))
  const [sourceMessage, setSourceMessage] = useState('')
  const [sourceBusy, setSourceBusy] = useState(false)

  const updateDataset = (id, key, value) => setConfig(current => ({
    ...current,
    datasets: { ...current.datasets, [id]: { ...current.datasets[id], [key]: value } },
  }))

  const saveSources = () => {
    try {
      const next = { ...config, datasets: { ...config.datasets } }
      for (const dataset of JIOMART_DATASETS) next.datasets[dataset.id] = { ...next.datasets[dataset.id], mapping: JSON.parse(mappingText[dataset.id] || '{}') }
      saveJioMartConfig(next)
      setConfig(next)
      setSourceMessage('Data source configuration saved in this browser.')
    } catch (error) {
      setSourceMessage('Mapping JSON is invalid: ' + error.message)
    }
  }

  const testSources = async () => {
    const spreadsheetId = getSpreadsheetId(config.spreadsheetUrl)
    if (!spreadsheetId) { setSourceMessage('Enter a Google Sheets URL or ID first.'); return }
    setSourceBusy(true); setSourceMessage('Checking configured tabs…')
    try {
      const results = await Promise.all(JIOMART_DATASETS.map(async dataset => {
        const tab = config.datasets[dataset.id]?.tab?.trim()
        if (!tab) return dataset.label + ': tab name is missing.'
        const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}&t=${Date.now()}`
        const response = await fetch(url, { cache: 'no-store' })
        if (!response.ok) throw new Error(`${dataset.label}: HTTP ${response.status}. Check that the sheet is viewable to this app.`)
        const rows = parseCSV(await response.text())
        return `${dataset.label}: ${rows.length} data rows${rows[0] ? `; headers: ${Object.keys(rows[0]).join(', ')}` : ''}.`
      }))
      setSourceMessage(results.join('\n'))
    } catch (error) { setSourceMessage(error.message || 'Connection failed. Check sharing permissions and tab names.') }
    finally { setSourceBusy(false) }
  }
  return (
    <>
      <header>
        <div>
          <h1>Settings</h1>
          <div className="date">Configure your dashboard</div>
        </div>
        <ProfileSection />
      </header>

      <div style={{ display: 'flex', gap: 8, margin: '0 0 16px' }}>
        {[['profile', 'User Profile'], ['sources', 'Data Sources']].map(([id, label]) => <button key={id} onClick={() => setSection(id)} style={{ background: section === id ? 'rgba(59,130,246,.18)' : '#0f172a', border: '1px solid #334155', color: '#cbd5e1', borderRadius: 8, padding: '9px 14px', cursor: 'pointer' }}>{label}</button>)}
      </div>

      {section === 'profile' ? <div className="recent-orders" style={{ padding: 24 }}>
        <div className="orders-header" style={{ marginBottom: 20 }}>
          <div className="orders-title">User Profile</div>
          <div className="chart-period">Update your display information</div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', color: '#94a3b8', fontSize: 13, fontWeight: 500, marginBottom: 6 }}>Email Address</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input type="email" value={editEmail} onChange={e => setEditEmail(e.target.value)}
              style={{ flex: 1, background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#f1f5f9', padding: '10px 14px', fontSize: 14 }} />
            <button onClick={() => setUserEmail(editEmail)}
              style={{ background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.3)', borderRadius: 8, color: '#3b82f6', padding: '10px 20px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Update</button>
          </div>
        </div>
        <div style={{ fontSize: 12, color: '#64748b' }}>This email is displayed across all dashboard tabs.</div>
      </div> : <div className="recent-orders" style={{ padding: 24 }}>
        <div className="orders-header" style={{ marginBottom: 18 }}>
          <div className="orders-title">JioMart Data Sources</div>
          <div className="chart-period">Read-only Google Sheets connection. Sheet ID, tabs, header rows, and field mappings are saved here.</div>
        </div>
        <label style={{ display: 'block', color: '#94a3b8', fontSize: 13, marginBottom: 6 }}>Google Sheets URL or ID</label>
        <input value={config.spreadsheetUrl} onChange={event => setConfig(current => ({ ...current, spreadsheetUrl: event.target.value }))} placeholder="Paste the spreadsheet URL" style={inputStyle} />
        <div style={{ color: '#64748b', fontSize: 12, margin: '7px 0 18px' }}>The browser fetches published or link-viewable CSV data. This app does not write to Sheets.</div>
        <div style={{ display: 'grid', gap: 14 }}>
          {JIOMART_DATASETS.map(dataset => {
            const source = config.datasets[dataset.id] || EMPTY_JIOMART_CONFIG.datasets[dataset.id]
            return <section key={dataset.id} style={{ border: '1px solid #334155', background: '#111c2e', borderRadius: 10, padding: 16 }}>
              <strong style={{ color: '#e2e8f0' }}>{dataset.label}</strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) 120px 120px', gap: 10, marginTop: 12 }}>
                <label style={{ color: '#94a3b8', fontSize: 12 }}>Sheet tab name<input value={source.tab} onChange={event => updateDataset(dataset.id, 'tab', event.target.value)} style={{ ...inputStyle, marginTop: 5 }} /></label>
                <label style={{ color: '#94a3b8', fontSize: 12 }}>Header row<input type="number" min="1" value={source.headerRow} onChange={event => updateDataset(dataset.id, 'headerRow', Number(event.target.value))} style={{ ...inputStyle, marginTop: 5 }} /></label>
                <label style={{ color: '#94a3b8', fontSize: 12 }}>First data row<input type="number" min="1" value={source.firstDataRow} onChange={event => updateDataset(dataset.id, 'firstDataRow', Number(event.target.value))} style={{ ...inputStyle, marginTop: 5 }} /></label>
              </div>
              <label style={{ display: 'block', color: '#94a3b8', fontSize: 12, marginTop: 12 }}>Canonical field → exact sheet header (JSON)<textarea rows="5" value={mappingText[dataset.id]} onChange={event => setMappingText(current => ({ ...current, [dataset.id]: event.target.value }))} placeholder={'{\n  "orderId": "Order ID",\n  "orderItemId": "Order Item ID"\n}'} style={{ ...inputStyle, marginTop: 5, fontFamily: 'monospace', resize: 'vertical' }} /><span style={{ display: 'block', color: '#64748b', marginTop: 5 }}>Available fields: {dataset.fields.join(', ')}</span></label>
            </section>
          })}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
          <button onClick={saveSources} style={{ background: '#2563eb', border: 0, borderRadius: 8, color: 'white', padding: '10px 16px', cursor: 'pointer', fontWeight: 600 }}>Save configuration</button>
          <button onClick={testSources} disabled={sourceBusy} style={{ background: '#1e293b', border: '1px solid #475569', borderRadius: 8, color: '#e2e8f0', padding: '10px 16px', cursor: 'pointer' }}>{sourceBusy ? 'Testing…' : 'Test connection'}</button>
        </div>
        {sourceMessage && <pre style={{ whiteSpace: 'pre-wrap', color: '#94a3b8', fontSize: 12, marginTop: 14 }}>{sourceMessage}</pre>}
      </div>}
    </>
  )
}
