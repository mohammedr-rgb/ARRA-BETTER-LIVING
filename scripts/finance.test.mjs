import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLedger, paise, ledgerMonth, reconcile, sources, loadFinance } from '../src/lib/finance.js'

test('money distinguishes failed, missing, zero and negative paise', () => {
  assert.equal(paise('₹1,23,456.78'),12345678)
  assert.equal(paise('(₹100.05)'),-10005)
  assert.equal(paise('Failed'),null)
  assert.equal(paise(''),null)
  assert.equal(paise('0'),0)
  assert.throws(()=>paise('#REF!'))
})

test('invoice dates are day first and invalid dates remain undated',()=>{
  assert.equal(ledgerMonth('03/04/2026'),'2026-04')
  assert.equal(ledgerMonth('29-02-2025'),'Undated')
  assert.equal(ledgerMonth('12/10/20266'),'Undated')
})

test('billing register finds the second-row header and retains repeated IDs',()=>{
  const living = parseLedger('living','Title\nDate,Inv No,PO No,Company Name,Due Date,Inv Amount\n1/1/2026,001,A,X,,150\n2/1/2026,001,B,X,,50')
  const a = reconcile({ living }).accounts.find(a => a.id === 'living')
  assert.equal(a.repeats,1)
  assert.equal(a.csvBilled,20000)
  assert.equal(a.rows[0].invoice,'001')
  assert.equal(a.gap,null)
  assert.equal(a.billed,undefined)
})

test('Amazon joins are for review only, even when payments repeat across invoices',()=>{
  assert.equal(sources.amazon.gid,153736843)
  assert.equal(sources.payments.gid,1426541413)
  const amazon = parseLedger('amazon','Date,Inv No,PO No,Company Name,Inv Amount\n1/1/2026,A,X,Y,100\n1/1/2026,B,X,Y,50')
  const payments = parseLedger('payments','Payment Number,Invoice Number,Payment Received,Invoice Amount\n1,A,120,100\n1,B,,50\n2,B,30,50\n3,Z,Failed,10\n4,z,,10')
  const f = reconcile({amazon,payments})
  assert.equal(f.unlinked,1)
  assert.equal(f.payments[3].status,'Failed')
  assert.equal(f.payments[1].match,'ID found')
  const a = f.accounts.find(a => a.id === 'amazon')
  assert.equal(a.csvBilled,15000)
  assert.equal(a.csvReceived,15000)
  assert.equal(reconcile({payments}).unlinked,null)
})

test('seller uses the deposit register in Z',()=>{
  const row = Array(26).fill('')
  const head = [...row]
  head[0]='Date'; head[1]='Invoice No'; head[2]='PO No'; head[4]='Inv Amount'; head[16]='Payment Received Amount'
  row[1]='A'; row[4]='90'; row[16]='99'; row[25]='60'
  assert.equal(parseLedger('seller',head.join(',')+'\n'+row.join(','))[0].received,6000)
})

test('missing or changed sources cannot masquerade as zero',()=>{
  assert.throws(()=>parseLedger('amazon','<html>Sign in</html>'))
  assert.throws(()=>parseLedger('insta','Date,PO No\n1,2'))
  const a = reconcile({summary:{amazon:{billed:10000,received:8000}},control:[{name:'amazon vendor',billed:9500,received:8000}]}).accounts.find(a=>a.id==='amazon')
  assert.equal(a.gap,500)
  assert.equal(a.receiptGap,0)
  assert.equal(a.csvBilled,null)
})

test('overview loads only the summary and exposes a failed request',async t=>{
  const fetch = t.mock.method(globalThis,'fetch',async()=>({ok:false,status:403}))
  const data = await loadFinance(new AbortController().signal,true)
  assert.equal(fetch.mock.callCount(),1)
  assert.equal(data.errors.summary,'HTTP 403')
})
