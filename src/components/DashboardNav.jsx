const groups = [
  ['Business', [
    ['dashboard','Overview','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
    ['performance','Performance','M3 18l6-7 4 4 8-10 M15 5h6v6'],
  ]],
  ['Revenue & growth', [
    ['sales','Q-Commerce Sales','M4 20V9h4v11z M10 20V3h4v17z M16 20V7h4v13z'],
    ['ads','Ads','M3 9v6h6l11 5V4L9 9z M9 9v6 M5 15l2 6h3l-2-6'],
    ['pricing','Pricing & MRP','M3 3h9l9 9-9 9-9-9z M8 8h.1'],
    ['jiomart','JioMart','M3 10l2-6h14l2 6-2 2-3-2-4 2-4-2-3 2z M5 12v8h14v-8 M10 20v-5h4v5'],
  ]],
  ['Supply chain', [
    ['stock','Channel Stock','M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M8 5l9 5'],
    ['inventory','Inventory & Plan','M3 21V8l9-5 9 5v13z M7 21V11h10v10 M7 15h10 M7 18h10'],
  ]],
  ['Operations', [
    ['operations','Operations','M3 12h4l3-8 4 16 3-8h4'],
    ['orders','Orders','M8 5H4v16h16V5h-4 M8 3h8v4H8z M8 12h8 M8 16h5'],
    ['dispatch','Dispatch','M3 10l18-7-7 18-3-8z M11 13L21 3'],
    ['logistics','Logistics','M3 17V6h11v11H9 M14 9h4l3 4v4h-1 M5 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M16 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  ]],
  ['Finance & administration', [
    ['finance','Finance','M5 4h14 M5 9h14 M8 4c8 0 8 10 0 10H6l8 7'],
    ['reports','Reports','M5 3h10l4 4v14H5z M9 17v-3 M12 17V9 M15 17v-5'],
    ['settings','Settings','M3 7h5m4 0h9 M3 17h10m4 0h4 M8 4h4v6H8z M13 14h4v6h-4z'],
  ]],
]

export function DashboardNav({ tab, platform, navigate }) {
  return <nav aria-label="Dashboard pages">
    {groups.map(([group,items]) => <div className="nav-group" key={group}>
      <div className="sidebar-nav-group-label">{group}</div>
      {items.map(([key,label,path]) => {
        const active = key === tab || (tab === 'overview' && key === 'dashboard')
        const params = new URLSearchParams({tab:key})
        if (platform && platform !== 'All') params.set('platform',platform)
        return <a key={key} href={'?'+params} className={active ? 'active' : ''}
          title={label} aria-label={label} aria-current={active ? 'page' : undefined}
          onClick={e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
            e.preventDefault()
            navigate(key)
          }}>
          <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
          <span>{label}</span>
        </a>
      })}
    </div>)}
  </nav>
}
