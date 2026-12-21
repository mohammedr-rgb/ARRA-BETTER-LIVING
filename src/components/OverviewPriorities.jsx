import { useMemo, useState } from 'react'
import { summarizeMasterPos } from '../lib/ai/dashboardDataHub'
import { matchGlobalPlatform } from '../lib/rulebook'

export function OverviewPriorities({ rows, platform, issues, causes, openDrill, onOpenPO, onHealth, onSelectTab, orderSource }) {
  const [expanded,setExpanded] = useState(false)
  const orders = useMemo(() => summarizeMasterPos(rows.filter(r => matchGlobalPlatform(r.Platform,platform))), [rows,platform])
  const decisions = [...causes].sort((a,b) => a.priority.localeCompare(b.priority))
  return <section className="priority-panel">
    <div className="priority-heading">
      <h2>Action centre</h2>
      <span>{platform === 'All' ? 'All platforms' : platform}</span>
      {issues.length > 0 && <button onClick={onHealth}>Check {issues.length} data sources →</button>}
    </div>
    <div className="priority-list">
      <button className="priority-order" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <small>Open orders · all dates {orderSource === 'cached' ? '· cached' : ''}</small>
        <strong>{orders.totalRows ? orders.nearExpiryCount : '—'} due soon or overdue</strong>
        <span>Expiry or appointment through the next 3 days {expanded ? '↑' : '↓'}</span>
      </button>
      {decisions.slice(0,expanded ? decisions.length : 2).map(rc =>
        <button key={rc.id} onClick={() => openDrill(rc.tab,rc.platform)}>
          <small>{rc.category} · {rc.priority === 'P0' ? 'High priority' : rc.priority === 'P1' ? 'Review' : 'Opportunity'}</small>
          <strong>{rc.title}</strong>
          <span>{rc.explanation} →</span>
        </button>)}
      {!decisions.length && <div>
        <small>Sales and advertising</small>
        <strong>No additional alerts</strong>
        <span>Based on available records. Check source dates before acting.</span>
      </div>}
    </div>
    {expanded && <div className="priority-detail">
      <div className="priority-heading">
        <strong>Earliest deadlines · {orders.nearExpirySample.length} of {orders.nearExpiryCount}</strong>
        <button onClick={() => onSelectTab('dispatch')}>Open Dispatch →</button>
      </div>
      {orders.nearExpirySample.map((po,i) => <button key={po.poNumber+i} disabled={!po.poNumber} onClick={() => onOpenPO?.({'PO Number':po.poNumber})}>
        <strong>{po.poNumber || 'Missing PO'}</strong><span>{po.platform} · {po.city}</span>
        <span>{po.status}</span><b>{po.daysLeft < 0 ? Math.abs(po.daysLeft)+'d overdue' : po.daysLeft === 0 ? 'Due today' : 'In '+po.daysLeft+'d'}</b>
      </button>)}
    </div>}
    {decisions.length > 2 && <button className="priority-more" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : 'Show all '+decisions.length+' alerts'}</button>}
  </section>
}
