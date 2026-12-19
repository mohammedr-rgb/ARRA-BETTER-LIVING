import { ProfileSection } from '../components/ui'
import SalesRawAnalytics from '../components/sales/SalesRawAnalytics'

export default function SalesTab({ globalPlatform = 'All', masterPoRows = [], onOpenPO, drillContext = null }) {
  return (
    <>
      <header>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 24 }}>📊</span>
            <h1 style={{ margin: 0 }}>Q-Commerce &amp; Online Sales Dashboard</h1>
          </div>
          <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)', fontSize: 13 }}>
            Blinkit · Amazon Vendor · Swiggy Instamart — GMV, Net Revenue, Units, Stockout Rate, Competitor Pricing &amp; SKU DOI
          </p>
        </div>
        <ProfileSection />
      </header>
      <SalesRawAnalytics globalPlatform={globalPlatform} masterPoRows={masterPoRows} onOpenPO={onOpenPO} drillContext={drillContext} />
    </>
  )
}
