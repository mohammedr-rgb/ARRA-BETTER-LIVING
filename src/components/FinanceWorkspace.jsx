import { useEffect, useState } from 'react'
import { ledgerMonth, loadFinance, sources, workbook, sumField } from '../lib/finance'
import { matchGlobalPlatform } from '../lib/rulebook'
import { DataTable } from './DataTable'
import './finance.css'

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const money = n => Number.isFinite(n) ? currency.format(n / 100) : '—'
const difference = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? a-b : null
const columns = { invoice:'Invoice', po:'PO', date:'Invoice date', customer:'Customer', billed:'Billed', received:'Received', match:'Invoice check', payment:'Payment ID', status:'Status', grn:'GRN', grnValue:'GRN amount', outstanding:'Outstanding', credit:'Credit note', debit:'Debit', tds:'TDS', utr:'UTR' }

function useFinance(refreshKey, summaryOnly) {
  const [result,setResult] = useState(null)
  useEffect(() => {
    const request = new AbortController()
    setResult(null)
    loadFinance(request.signal, summaryOnly).then(data => {
      if (!request.signal.aborted) setResult(data)
    })
    return () => request.abort()
  }, [refreshKey,summaryOnly])
  return result
}

function inScope(a,platform) {
  if (!platform || platform === 'All') return true
  if (a.company || /amazon.*seller/i.test(platform)) return false
  if (/blink/i.test(platform)) return a.label.includes('Blinkit') &&
    (!/vendor|seller/i.test(platform) || platform.toLowerCase().includes(a.id))
  return matchGlobalPlatform(a.label,platform)
}

function Totals({ accounts }) {
  const platforms = accounts.filter(a => !a.company)
  if (!platforms.length) return <p>No marketplace account for this filter. Select All to see company registers.</p>
  return <div className="fin-totals">
    {Object.entries({billed:'Marketplace billing', received:'Receipts', overdue:'Overdue', notDue:'Not due'}).map(([field,title]) => {
      const available = platforms.filter(a => Number.isFinite(a[field])).length
      return <div key={field}><small>{title}</small>
        <strong>{money(available === platforms.length ? sumField(platforms,field) : null)}</strong>
        {available !== platforms.length && <small>{available} of {platforms.length} ledgers reporting</small>}
      </div>
    })}
  </div>
}

export function FinancePreview({ platform, open, refreshKey }) {
  const result = useFinance(refreshKey,true)
  return <section className="fin-panel">
    <div className="fin-tools"><b>Finance · All dates · {platform}</b><button onClick={open}>Open Finance →</button></div>
    {!result ? 'Loading finance summary…' : result.errors.summary ? 'Summary unavailable' :
      <Totals accounts={result.accounts.filter(a => inScope(a,platform))} />}
  </section>
}

function Detail({ account, payments, onOpenPO }) {
  const [query,setQuery] = useState('')
  const [review,setReview] = useState(false)
  const [month,setMonth] = useState('')
  const [missingGrn,setMissingGrn] = useState(false)
  const isPayment = account.id === 'payments'
  const seller = account.id === 'seller'
  const rows = isPayment ? payments : account.rows
  if (!rows) return <p>Ledger unavailable. Check source status and retry.</p>
  const fields = isPayment ? ['invoice','match','payment','date','received','debit','tds','status','utr'] :
    ['invoice','po','date','customer','billed','status','grn','credit','debit','tds']
  const hasGrn = ['pvt','insta','vendor','seller'].includes(account.id)
  if (hasGrn) fields.push('grnValue','outstanding')
  if (['insta','vendor'].includes(account.id)) fields.push('payment','received')
  const months = [...new Set(rows.map(r => ledgerMonth(r.date)))].sort().reverse()
  const cols = fields.map(key => {
    const label = isPayment && key === 'date' ? 'Receipt date' : columns[key]
    if (['billed','received','debit','tds'].includes(key)) return {
      key,label: label+' (₹)',align:'right',render:r => money(r[key]),exportAccessor:r => r[key] == null ? '' : r[key]/100,
    }
    const col = { key, label, exportAccessor:r => /^[=+@-]/.test(r[key]) ? "'"+r[key] : r[key] }
    if (key === 'po' && onOpenPO) col.render = r => r.po ? <button onClick={() => onOpenPO({'PO Number':r.po})}>{r.po}</button> : '—'
    return col
  })
  const visible = rows.filter(r => (!month || ledgerMonth(r.date) === month) &&
    (!missingGrn || (r.invoice && !r.grn)) && (!review || (isPayment ? r.match === 'Unlinked' : r.repeated)) &&
    fields.some(k => String(r[k] ?? '').toLowerCase().includes(query.toLowerCase().trim())))
  return <section className="fin-panel">
    <div className="fin-tools"><b>{account.label} · {visible.length} rows</b>
      <input type="search" aria-label="Search ledger" placeholder="Search ledger…" value={query} onChange={e=>setQuery(e.target.value)} />
      <label>{isPayment ? 'Receipt' : 'Invoice'} month <select value={month} onChange={e=>setMonth(e.target.value)}>
        <option value="">All dates</option>
        {months.map(m=><option key={m}>{m}</option>)}
      </select></label>
      {hasGrn && <label><input type="checkbox" checked={missingGrn} onChange={e=>setMissingGrn(e.target.checked)} /> Missing GRN</label>}
      <label><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)} /> {isPayment ? 'Unlinked references' : 'Repeated invoice IDs'}</label>
    </div>
    <p>{isPayment ? 'Reference checks use the full invoice register. A matching ID alone does not confirm settlement.' :
      'Repeated IDs can indicate split invoice lines. Review them before making adjustments.'}
      {seller && ' Seller deposits in column Z are independent of invoice rows.'}</p>
    <p>Filtered CSV {isPayment ? 'receipts' : 'billing'} · {money(sumField(visible,isPayment?'received':'billed'))}</p>
    <DataTable rows={visible} columns={cols} filename={'finance_'+account.id+'_'+(month || 'all')+'.csv'} />
  </section>
}

export function FinanceWorkspace({ globalPlatform = 'All', onOpenPO, refreshKey = 0, extras, navigate }) {
  const [revision,setRevision] = useState(0)
  const [selection,setSelection] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get('subtab')
    return tab === 'blinkit' ? 'vendor' : tab
  })
  const result = useFinance(refreshKey+revision,false)
  const accounts = result?.accounts.filter(a => inScope(a,globalPlatform)) || []
  const amazon = accounts.some(a => a.id === 'amazon')
  const choices = amazon ? [...accounts,{id:'payments',...sources.payments}] : accounts
  const selected = choices.find(a => a.id === selection)
  return <div className="fin">
    <div className="fin-tools"><div><h1>Finance overview</h1>
      <small>All dates · {globalPlatform} · {result ? 'Checked '+result.checked.toLocaleTimeString('en-IN') : 'Checking sources…'}</small></div>
      <a href={workbook+'/edit#gid='+sources.summary.gid} target="_blank" rel="noreferrer">Open workbook ↗</a>
      <button disabled={!result} onClick={()=>setRevision(v=>v+1)}>Refresh finance</button>
    </div>
    {result && <>
      {Object.entries(result.errors).map(([id,msg]) => <p role="alert" key={id}>{sources[id].label} unavailable · {msg}</p>)}
      <Totals accounts={accounts} />
      <section className="fin-panel">
        <div className="fin-tools"><h2>Reconciliation</h2>
          {amazon && <button onClick={()=>setSelection('payments')}>Amazon payments · {result.unlinked ?? '—'} unlinked IDs</button>}</div>
        <p>Company registers overlap with marketplace billing. Only marketplaces contribute to the cards above. Gaps compare Finance Overview with CUMULATIVE.</p>
        <div style={{overflowX:'auto'}}><table><thead><tr>
          {['Ledger','Billed','Billing gap','Received','Receipt gap','Overdue','Not due','GRN pending','Repeat rows'].map(c=><th key={c}>{c}</th>)}
        </tr></thead><tbody>
          {accounts.map(a=><tr key={a.id}><td><button aria-pressed={selection===a.id} onClick={()=>setSelection(a.id)}>{a.label}</button></td>
            <td>{money(a.billed)}</td><td className={a.gap?'fin-flag':''}>{money(a.gap)}</td>
            <td>{money(a.received)}</td><td className={a.receiptGap?'fin-flag':''}>{money(a.receiptGap)}</td>
            <td>{money(a.overdue)}</td><td>{money(a.notDue)}</td><td>{money(a.control?.pending)}</td><td>{a.repeats ?? '—'}</td>
          </tr>)}
        </tbody></table></div>
        {accounts.some(a=>a.company) && <p>Better Living’s control includes Amazon Vendor and Blinkit Seller only. The register covers a wider scope.</p>}
        <p>Amounts come from workbook formulas. A dash indicates missing or inapplicable data. Select a ledger for source rows.</p>
        {accounts.map(a=>{
          const bill = difference(a.csvBilled,a.billed)
          const cash = difference(a.csvReceived,a.received)
          return (bill || cash) ? <div className="fin-flag" key={a.id}>{a.label} · CSV less workbook {bill ? ' · billing '+money(bill):''}{cash ? ' · receipts '+money(cash):''}</div> : null
        })}
      </section>
      {selected && <Detail key={selected.id} account={selected} payments={result.payments} onOpenPO={onOpenPO} />}
    </>}
    <div className="fin-tools"><b>Supporting statements</b>{extras.map(t=><button key={t.id} onClick={()=>navigate(t.id)}>{t.label}</button>)}</div>
  </div>
}
