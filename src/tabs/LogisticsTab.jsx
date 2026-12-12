import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as ReTooltip, ResponsiveContainer,
  PieChart, Pie, Cell
} from 'recharts'
import {
  LOGISTICS_SPREADSHEET_ID,
  SEP_2026_GID,
  getLocalSepShipments,
  fetchSep2026SheetData,
  calculateSepKPIs,
} from '../lib/logisticsService'
import { StatCard, ProfileSection, TooltipRow } from '../components/ui'
import { DataTable } from '../components/DataTable'

const CARRIER_COLORS = {
  CXL: '#3b82f6',
  RIVIGO: '#f97316',
  LCC: '#a855f7',
  Other: '#64748b',
}

const PERIOD_OPTIONS = [
  { id: 'all', label: 'September 2026 (All)', dates: null },
  { id: 'w1', label: 'Week 1 (01–07 Sep)', start: 1, end: 7 },
  { id: 'w2', label: 'Week 2 (08–14 Sep)', start: 8, end: 14 },
  { id: 'w3', label: 'Week 3 (15–21 Sep)', start: 15, end: 21 },
  { id: 'w4', label: 'Week 4 (22–30 Sep)', start: 22, end: 31 },
]

export default function LogisticsTab({ onOpenPO }) {
  const [shipments, setShipments] = useState(() => getLocalSepShipments())
  const [isLoading, setIsLoading] = useState(false)
  const [isLiveSync, setIsLiveSync] = useState(false)

  // Filters
  const [selectedPeriod, setSelectedPeriod] = useState('all')
  const [selectedCarrier, setSelectedCarrier] = useState('All')
  const [selectedDest, setSelectedDest] = useState('All')
  const [selectedConsignee, setSelectedConsignee] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')

  // Live Sheet Fetch on Mount
  const loadLiveData = useCallback(async () => {
    setIsLoading(true)
    try {
      const result = await fetchSep2026SheetData()
      if (result.success && result.shipments && result.shipments.length > 0) {
        setShipments(result.shipments)
        setIsLiveSync(true)
      }
    } catch (err) {
      console.error('Failed to sync SEP -2026 live sheet:', err)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadLiveData()
  }, [loadLiveData])

  // Filtered shipments
  const filteredShipments = useMemo(() => {
    return (shipments || []).filter(s => {
      // Period filter (date e.g. "01-09-2026")
      if (selectedPeriod !== 'all') {
        const p = PERIOD_OPTIONS.find(x => x.id === selectedPeriod)
        if (p && s.date) {
          const day = parseInt(s.date.split('-')[0], 10)
          if (isNaN(day) || day < p.start || day > p.end) return false
        }
      }

      if (selectedCarrier !== 'All' && s.carrier !== selectedCarrier) return false
      if (selectedDest !== 'All' && s.to !== selectedDest) return false
      if (selectedConsignee !== 'All' && s.consignee !== selectedConsignee) return false

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const match =
          (s.lrNo && String(s.lrNo).toLowerCase().includes(q)) ||
          (s.invoice && String(s.invoice).toLowerCase().includes(q)) ||
          (s.po && String(s.po).toLowerCase().includes(q)) ||
          (s.consignee && String(s.consignee).toLowerCase().includes(q)) ||
          (s.to && String(s.to).toLowerCase().includes(q)) ||
          (s.carrier && String(s.carrier).toLowerCase().includes(q))
        if (!match) return false
      }

      return true
    })
  }, [shipments, selectedPeriod, selectedCarrier, selectedDest, selectedConsignee, searchQuery])

  // Computed KPIs based strictly on filtered records
  const kpiData = useMemo(() => calculateSepKPIs(filteredShipments), [filteredShipments])

  // Unique dropdown options
  const allDestinations = useMemo(() => {
    const set = new Set((shipments || []).map(s => s.to).filter(Boolean))
    return ['All', ...Array.from(set).sort()]
  }, [shipments])

  const allConsignees = useMemo(() => {
    const set = new Set((shipments || []).map(s => s.consignee).filter(Boolean))
    return ['All', ...Array.from(set).sort()]
  }, [shipments])

  // Surcharge Breakdown Pie Chart Data
  const surchargePieData = useMemo(() => {
    const b = kpiData.breakdown
    return [
      { name: 'Base Freight (₹)', value: b.kgCost || 0, color: '#3b82f6' },
      { name: 'Docket / Drop Charges (₹)', value: b.docket || 0, color: '#a855f7' },
      { name: 'Stationary & Fuel (₹)', value: b.stationaryAndFuel || 0, color: '#f97316' },
      { name: 'GST (₹)', value: b.gst || 0, color: '#22c55e' },
    ].filter(x => x.value > 0)
  }, [kpiData])

  // Destination Economics Chart Data
  const destChartData = useMemo(() => {
    return (kpiData.destinations || []).slice(0, 8).map(d => {
      const destName = String(d?.destination || 'Unknown')
      return {
        destination: destName.length > 12 ? destName.slice(0, 10) + '...' : destName,
        fullName: destName,
        tonnage: Math.round(d?.tonnage || 0),
        spend: Math.round(d?.cost || 0),
        rate: d?.avgRate || 0,
      }
    })
  }, [kpiData])

  // DataTable column definitions with proper accessors & PO drilldown
  const tableColumns = [
    {
      key: 'sno',
      label: 'S.No',
      accessor: r => r.sno,
      align: 'center',
      render: r => <span style={{ color: '#64748b', fontSize: 11 }}>{r.sno}</span>,
    },
    {
      key: 'po',
      label: 'PO Number',
      accessor: r => r.po || '',
      render: r => r.po && onOpenPO ? (
        <button
          type="button"
          onClick={e => { e.stopPropagation(); onOpenPO({ 'PO Number': r.po }) }}
          style={{ background: 'none', border: 0, padding: 0, fontFamily: 'monospace', fontWeight: 600, color: '#38bdf8', cursor: 'pointer', textDecoration: 'underline' }}
        >
          {r.po}
        </button>
      ) : (
        <span style={{ fontFamily: 'monospace', fontWeight: 600, color: r.po ? '#38bdf8' : '#64748b' }}>
          {r.po || '—'}
        </span>
      ),
    },
    {
      key: 'date',
      label: 'Date',
      accessor: r => r.date,
    },
    {
      key: 'carrier',
      label: 'Transport',
      accessor: r => r.carrier || '',
      render: r => {
        const color = CARRIER_COLORS[r.carrier] || '#94a3b8'
        return (
          <span style={{
            display: 'inline-block',
            padding: '2px 8px',
            borderRadius: 12,
            fontSize: 11,
            fontWeight: 700,
            background: `${color}20`,
            color,
            border: `1px solid ${color}40`,
          }}>
            {r.carrier}
          </span>
        )
      },
    },
    {
      key: 'route',
      label: 'Route',
      accessor: r => `${r.from || 'Coimbatore-TR'} -> ${r.to || ''}`,
      render: r => (
        <span style={{ fontSize: 12 }}>
          <span style={{ color: '#94a3b8' }}>{r.from || 'Coimbatore-TR'}</span>
          <span style={{ color: '#64748b', margin: '0 4px' }}>➔</span>
          <span style={{ color: '#f1f5f9', fontWeight: 600 }}>{r.to}</span>
        </span>
      ),
    },
    {
      key: 'consignee',
      label: 'Consignee',
      accessor: r => r.consignee,
      render: r => (
        <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
          {r.consignee || '—'}
        </span>
      ),
    },
    {
      key: 'lrNo',
      label: 'LR Number',
      accessor: r => r.lrNo || '',
      render: r => (
        <span style={{ fontSize: 11, color: '#cbd5e1', fontFamily: 'monospace' }}>
          {r.lrNo || '—'}
        </span>
      ),
    },
    {
      key: 'invoice',
      label: 'Invoice',
      accessor: r => r.invoice,
      render: r => <span style={{ fontSize: 11, color: '#94a3b8' }}>{r.invoice || '—'}</span>,
    },
    {
      key: 'qty',
      label: 'Qty',
      accessor: r => r.qty,
      align: 'right',
      render: r => r.qty ? r.qty.toLocaleString() : '—',
    },
    {
      key: 'weight',
      label: 'Weight (KG)',
      accessor: r => r.weight,
      align: 'right',
      render: r => (
        <span style={{ fontWeight: 600, color: r.weight < 100 ? '#f59e0b' : '#f1f5f9' }}>
          {r.weight ? Math.round(r.weight).toLocaleString() + ' kg' : '—'}
        </span>
      ),
    },
    {
      key: 'kgCost',
      label: 'Base Freight',
      accessor: r => r.kgCost,
      align: 'right',
      render: r => r.kgCost ? '₹' + Math.round(r.kgCost).toLocaleString() : '—',
    },
    {
      key: 'docket',
      label: 'Docket (₹)',
      accessor: r => r.docket,
      align: 'right',
      render: r => r.docket ? '₹' + Math.round(r.docket).toLocaleString() : '—',
    },
    {
      key: 'stationaryAndFuel',
      label: 'Fuel & Stat',
      accessor: r => r.stationaryAndFuel,
      align: 'right',
      render: r => r.stationaryAndFuel ? '₹' + Math.round(r.stationaryAndFuel).toLocaleString() : '—',
    },
    {
      key: 'valWithoutGST',
      label: 'Value w/o GST',
      accessor: r => r.valWithoutGST,
      align: 'right',
      render: r => r.valWithoutGST ? '₹' + Math.round(r.valWithoutGST).toLocaleString() : '—',
    },
    {
      key: 'gst',
      label: 'GST (₹)',
      accessor: r => r.gst,
      align: 'right',
      render: r => r.gst ? '₹' + Math.round(r.gst).toLocaleString() : '—',
    },
    {
      key: 'overall',
      label: 'Overall (₹)',
      accessor: r => r.overall,
      align: 'right',
      render: r => (
        <span style={{ fontWeight: 700, color: '#22c55e' }}>
          ₹{Math.round(r.overall).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'ratePerKg',
      label: 'Rate (₹/KG)',
      accessor: r => r.ratePerKg,
      align: 'right',
      render: r => {
        const rate = r.ratePerKg || (r.weight ? r.overall / r.weight : 0)
        const isHigh = rate > 25
        const isMed = rate > 15
        const color = isHigh ? '#ef4444' : isMed ? '#f59e0b' : '#22c55e'
        return (
          <span style={{
            fontWeight: 700,
            color,
            background: `${color}15`,
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: 12,
          }}>
            ₹{rate.toFixed(2)}
          </span>
        )
      },
    },
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* MAIN TAB HEADER */}
      <ProfileSection>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Logistics & Freight Cost Report
              </h1>
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '3px 10px',
                borderRadius: 16,
                fontSize: 11,
                fontWeight: 600,
                background: isLiveSync ? '#10b98120' : '#3b82f620',
                color: isLiveSync ? '#10b981' : '#38bdf8',
                border: `1px solid ${isLiveSync ? '#10b98150' : '#38bdf850'}`,
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: isLiveSync ? '#10b981' : '#38bdf8' }} />
                {isLiveSync ? 'Live Synced (Sheet: SEP -2026)' : 'Active Cache'}
              </span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: '#94a3b8' }}>
              Source Sheet: <strong>SEP -2026</strong> (GID {SEP_2026_GID}) • Billing Period: 01-09-2026 to 30-09-2026 • Customer: CXL, RIVIGO & LCC
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              onClick={loadLiveData}
              disabled={isLoading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: '#1e293b',
                border: '1px solid #334155',
                color: '#f1f5f9',
                padding: '8px 14px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                cursor: isLoading ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ animation: isLoading ? 'spin 1s linear infinite' : 'none' }}>🔄</span>
              {isLoading ? 'Syncing...' : 'Refresh Sheet'}
            </button>

            <a
              href={`https://docs.google.com/spreadsheets/d/${LOGISTICS_SPREADSHEET_ID}/edit#gid=${SEP_2026_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: '#0ea5e9',
                color: '#fff',
                padding: '8px 14px',
                borderRadius: 8,
                fontSize: 12,
                fontWeight: 600,
                textDecoration: 'none',
              }}
            >
              <span>📊</span> Open Google Sheet (SEP -2026)
            </a>
          </div>
        </div>

        {/* MONTH-WISE & PERIOD FILTER BAR IN MAIN TAB */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
          marginTop: 18,
          paddingTop: 16,
          borderTop: '1px solid #334155',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#f1f5f9', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span>📅</span> Month Filter:
            </span>
            <button
              onClick={() => setSelectedPeriod('all')}
              style={{
                padding: '6px 14px',
                borderRadius: 16,
                border: '1px solid #38bdf8',
                background: 'rgba(56, 189, 248, 0.2)',
                color: '#38bdf8',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                boxShadow: '0 0 10px rgba(56, 189, 248, 0.25)',
              }}
            >
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#38bdf8' }} />
              September 2026 (Sheet: SEP -2026)
            </button>
          </div>

          {/* PERIOD / WEEKLY SUB-FILTERS */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>Period:</span>
            {PERIOD_OPTIONS.map(p => {
              const isSelected = selectedPeriod === p.id
              return (
                <button
                  key={p.id}
                  onClick={() => setSelectedPeriod(p.id)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 14,
                    border: isSelected ? '1px solid #22c55e' : '1px solid #334155',
                    background: isSelected ? 'rgba(34, 197, 94, 0.2)' : '#0f172a',
                    color: isSelected ? '#22c55e' : '#94a3b8',
                    fontSize: 11,
                    fontWeight: isSelected ? 700 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {p.label}
                </button>
              )
            })}
          </div>
        </div>
      </ProfileSection>

      {/* NEW SET OF KPIS COMPUTED FROM SEP -2026 SHEET */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
        <StatCard
          label="Total Logistics Spend"
          icon="💳"
          color="#3b82f6"
          value={'₹' + Math.round(kpiData.totalCost).toLocaleString()}
          change={`₹${Math.round(kpiData.breakdown.valWithoutGST).toLocaleString()} w/o GST + ₹${Math.round(kpiData.breakdown.gst).toLocaleString()} GST`}
          tooltip={(() => {
            const tot = kpiData.totalCost || 1
            const pct = (v) => ((v / tot) * 100).toFixed(1)
            return (
              <div>
                <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>
                  Filtered Spend Breakdown
                </div>
                <TooltipRow label="Base Freight (KG Cost)" value={`₹${Math.round(kpiData.breakdown.kgCost).toLocaleString()} (${pct(kpiData.breakdown.kgCost)}%)`} valueColor="#38bdf8" />
                <TooltipRow label="Docket / Fixed Charges" value={`₹${Math.round(kpiData.breakdown.docket).toLocaleString()} (${pct(kpiData.breakdown.docket)}%)`} valueColor="#a855f7" />
                <TooltipRow label="Fuel Surcharge & Stat" value={`₹${Math.round(kpiData.breakdown.stationaryAndFuel).toLocaleString()} (${pct(kpiData.breakdown.stationaryAndFuel)}%)`} valueColor="#f97316" />
                <TooltipRow label="GST" value={`₹${Math.round(kpiData.breakdown.gst).toLocaleString()} (${pct(kpiData.breakdown.gst)}%)`} valueColor="#22c55e" />
                <div style={{ borderTop: '1px solid #334155', marginTop: 4, paddingTop: 4 }}>
                  <TooltipRow label="Total Filtered Spend" value={`₹${Math.round(kpiData.totalCost).toLocaleString()}`} valueColor="#22c55e" />
                </div>
              </div>
            )
          })()}
        />

        <StatCard
          label="Total Weight Shipped"
          icon="⚖️"
          color="#10b981"
          value={Math.round(kpiData.totalTonnage).toLocaleString() + ' KG'}
          change={`▲ ${(kpiData.totalTonnage / 1000).toFixed(2)} MT across ${kpiData.totalShipments} Shipments`}
          tooltip={
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>
                Carrier Volume Distribution
              </div>
              {(kpiData.carriers || []).map(c => (
                <TooltipRow
                  key={c.carrier}
                  label={`${c.carrier} (${c.shipments} dispatches)`}
                  value={`${Math.round(c.tonnage).toLocaleString()} KG (${c.volumeShare}%)`}
                  valueColor={CARRIER_COLORS[c.carrier]}
                />
              ))}
              <div style={{ borderTop: '1px solid #334155', marginTop: 4, paddingTop: 4 }}>
                <TooltipRow label="Total Weight" value={`${kpiData.totalTonnage.toLocaleString()} KG`} valueColor="#10b981" />
              </div>
            </div>
          }
        />

        <StatCard
          label="Avg Cost per KG"
          icon="🎯"
          color="#a855f7"
          value={'₹' + kpiData.avgRate.toFixed(2) + ' / KG'}
          change={`● CXL: ₹${(kpiData.carriers.find(c => c.carrier === 'CXL')?.avgRate || 0).toFixed(2)} | RIV: ₹${(kpiData.carriers.find(c => c.carrier === 'RIVIGO')?.avgRate || 0).toFixed(2)} | LCC: ₹${(kpiData.carriers.find(c => c.carrier === 'LCC')?.avgRate || 0).toFixed(2)}`}
          tooltip={
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>
                Carrier Weighted Rates (₹/KG)
              </div>
              {(kpiData.carriers || []).map(c => (
                <TooltipRow
                  key={c.carrier}
                  label={c.carrier}
                  value={`₹${c.avgRate.toFixed(2)} / KG`}
                  valueColor={CARRIER_COLORS[c.carrier]}
                />
              ))}
              <div style={{ borderTop: '1px solid #334155', marginTop: 4, paddingTop: 4 }}>
                <TooltipRow label="Blended Average Rate" value={`₹${kpiData.avgRate.toFixed(2)} / KG`} valueColor="#a855f7" />
              </div>
            </div>
          }
        />

        <StatCard
          label="Total Quantity Dispatched"
          icon="📦"
          color="#06b6d4"
          value={kpiData.totalQty.toLocaleString() + ' Units'}
          change={`₹${kpiData.costPerUnit.toFixed(2)} / Unit freight cost`}
          tooltip={
            <div>
              <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>
                Unit Logistics Metrics
              </div>
              <TooltipRow label="Total Units" value={`${kpiData.totalQty.toLocaleString()} pcs`} valueColor="#06b6d4" />
              <TooltipRow label="Avg Weight per Unit" value={`${(kpiData.totalTonnage / (kpiData.totalQty || 1)).toFixed(2)} KG`} valueColor="#f1f5f9" />
              <TooltipRow label="Freight Cost per Unit" value={`₹${kpiData.costPerUnit.toFixed(2)}`} valueColor="#22c55e" />
            </div>
          }
        />

        {['CXL', 'RIVIGO', 'LCC'].map(carrierId => {
          const stat = (kpiData.carriers || []).find(c => c.carrier === carrierId) || {
            carrier: carrierId, cost: 0, avgRate: 0, tonnage: 0, volumeShare: '0', shipments: 0, kgCost: 0, docket: 0, stationaryAndFuel: 0, gst: 0,
          }
          const color = CARRIER_COLORS[carrierId] || '#3b82f6'
          const label = carrierId === 'CXL' ? 'CXL Transport' : carrierId === 'RIVIGO' ? 'RIVIGO Express' : 'LCC Logistics'
          const icon = carrierId === 'CXL' ? '🚚' : carrierId === 'RIVIGO' ? '🚀' : '📦'
          return (
            <StatCard
              key={carrierId}
              label={label}
              icon={icon}
              color={color}
              value={'₹' + Math.round(stat.cost).toLocaleString()}
              change={`Avg: ₹${stat.avgRate.toFixed(2)}/kg • ${Math.round(stat.tonnage).toLocaleString()} KG (${stat.volumeShare}% vol)`}
              tooltip={
                <div>
                  <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 12 }}>
                    {carrierId} Filtered Profile
                  </div>
                  <TooltipRow label="Total Shipments" value={`${stat.shipments} dispatches`} valueColor={color} />
                  <TooltipRow label="Total Weight" value={`${Math.round(stat.tonnage).toLocaleString()} KG (${stat.volumeShare}% of filtered)`} valueColor={color} />
                  <TooltipRow label="Base Freight (KG Cost)" value={`₹${Math.round(stat.kgCost).toLocaleString()}`} valueColor="#38bdf8" />
                  <TooltipRow label="Docket / Drop Charges" value={`₹${Math.round(stat.docket).toLocaleString()}`} valueColor="#a855f7" />
                  <TooltipRow label="Fuel & Stationery" value={`₹${Math.round(stat.stationaryAndFuel).toLocaleString()}`} valueColor="#f97316" />
                  <TooltipRow label="GST" value={`₹${Math.round(stat.gst).toLocaleString()}`} valueColor="#22c55e" />
                  <div style={{ borderTop: '1px solid #334155', marginTop: 4, paddingTop: 4 }}>
                    <TooltipRow label="Total Filtered Spend" value={`₹${Math.round(stat.cost).toLocaleString()} (₹${stat.avgRate.toFixed(2)}/kg)`} valueColor="#22c55e" />
                  </div>
                </div>
              }
            />
          )
        })}
      </div>

      {/* VISUALIZATION CARDS */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: 16 }}>
        {/* Cost Component Surcharge Composition */}
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Cost Component Composition
              </h3>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '3px 0 0' }}>
                Base Freight (₹{Math.round(kpiData.breakdown.kgCost).toLocaleString()}) · Docket (₹{Math.round(kpiData.breakdown.docket).toLocaleString()}) · Fuel (₹{Math.round(kpiData.breakdown.stationaryAndFuel).toLocaleString()}) · GST (₹{Math.round(kpiData.breakdown.gst).toLocaleString()})
              </p>
            </div>
          </div>
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={surchargePieData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={85}
                  paddingAngle={4}
                  label={({ name, percent }) => `${name.split(' ')[0]} ${(percent * 100).toFixed(0)}%`}
                >
                  {surchargePieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <ReTooltip
                  contentStyle={{ background: '#0f172a', borderColor: '#334155', borderRadius: 8, color: '#f1f5f9' }}
                  formatter={(val) => ['₹' + Math.round(Number(val)).toLocaleString(), 'Amount']}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Destination Rates & Volume */}
        <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
                Destination Freight Cost / KG (SEP -2026)
              </h3>
              <p style={{ fontSize: 12, color: '#94a3b8', margin: '3px 0 0' }}>
                Rate comparison across delivery cities in September
              </p>
            </div>
          </div>
          <div style={{ height: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={destChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                <XAxis dataKey="destination" stroke="#94a3b8" />
                <YAxis stroke="#94a3b8" unit=" ₹" />
                <ReTooltip
                  contentStyle={{ background: '#0f172a', borderColor: '#334155', borderRadius: 8, color: '#f1f5f9' }}
                  formatter={(val, name) => [name === 'Rate (₹/kg)' ? '₹' + Number(val).toFixed(2) : Number(val).toLocaleString() + ' kg', name]}
                />
                <Bar dataKey="rate" name="Rate (₹/kg)" fill="#f97316" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* CARRIER PERFORMANCE & SUMMARY MATRIX */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 14px', color: '#f1f5f9', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>🚚</span> Carrier Operational Performance (SEP -2026 Sheet)
        </h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#f1f5f9' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #334155', color: '#94a3b8', textAlign: 'left' }}>
                <th style={{ padding: '10px 12px' }}>Carrier</th>
                <th style={{ padding: '10px 12px', textAlign: 'center' }}>Shipments</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>Total Weight (KG)</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>Base Freight</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>Docket & Fuel</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>GST</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>Total Spend (₹)</th>
                <th style={{ padding: '10px 12px', textAlign: 'right' }}>Avg Rate (₹/kg)</th>
              </tr>
            </thead>
            <tbody>
              {(kpiData.carriers || []).map((c) => (
                <tr key={c.carrier} style={{ borderBottom: '1px solid #33415580' }}>
                  <td style={{ padding: '12px', fontWeight: 700, color: CARRIER_COLORS[c.carrier] || '#f1f5f9' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: CARRIER_COLORS[c.carrier] || '#64748b' }} />
                      {c.carrier}
                    </span>
                  </td>
                  <td style={{ padding: '12px', textAlign: 'center', fontWeight: 600 }}>
                    {c.shipments}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right', fontWeight: 600 }}>
                    {Math.round(c.tonnage).toLocaleString()} KG
                    <div style={{ fontSize: 11, color: '#64748b' }}>{c.volumeShare}% vol</div>
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    ₹{Math.round(c.kgCost).toLocaleString()}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    ₹{Math.round(c.docket + c.stationaryAndFuel).toLocaleString()}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    ₹{Math.round(c.gst).toLocaleString()}
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right', fontWeight: 700, color: '#22c55e' }}>
                    ₹{Math.round(c.cost).toLocaleString()}
                    <div style={{ fontSize: 11, color: '#64748b' }}>{c.costShare}% spend</div>
                  </td>
                  <td style={{ padding: '12px', textAlign: 'right' }}>
                    <span style={{
                      fontWeight: 700,
                      fontSize: 13,
                      color: c.avgRate > 20 ? '#f97316' : c.avgRate > 11 ? '#38bdf8' : '#10b981',
                      background: 'rgba(255,255,255,0.05)',
                      padding: '3px 8px',
                      borderRadius: 6,
                    }}>
                      ₹{c.avgRate.toFixed(2)} / kg
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* FILTER TOOLBAR FOR TABLE */}
      <div style={{
        display: 'flex',
        gap: 12,
        alignItems: 'center',
        flexWrap: 'wrap',
        background: '#1e293b',
        padding: 14,
        borderRadius: 10,
        border: '1px solid #334155',
      }}>
        <input
          type="text"
          placeholder="Search PO, LR No, Invoice, Consignee, City..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          style={{
            flex: 1,
            minWidth: 220,
            background: '#0f172a',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '8px 12px',
            color: '#f1f5f9',
            fontSize: 13,
          }}
        />

        <select
          value={selectedCarrier}
          onChange={e => setSelectedCarrier(e.target.value)}
          style={{
            background: '#0f172a',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '8px 12px',
            color: '#f1f5f9',
            fontSize: 13,
          }}
        >
          <option value="All">All Carriers</option>
          <option value="CXL">CXL Logistics</option>
          <option value="RIVIGO">RIVIGO</option>
          <option value="LCC">LCC</option>
        </select>

        <select
          value={selectedDest}
          onChange={e => setSelectedDest(e.target.value)}
          style={{
            background: '#0f172a',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '8px 12px',
            color: '#f1f5f9',
            fontSize: 13,
          }}
        >
          {allDestinations.map(d => (
            <option key={d} value={d}>{d === 'All' ? 'All Destinations' : d}</option>
          ))}
        </select>

        <select
          value={selectedConsignee}
          onChange={e => setSelectedConsignee(e.target.value)}
          style={{
            background: '#0f172a',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '8px 12px',
            color: '#f1f5f9',
            fontSize: 13,
          }}
        >
          {allConsignees.map(c => (
            <option key={c} value={c}>{c === 'All' ? 'All Consignees' : c}</option>
          ))}
        </select>
      </div>

      {/* DETAILED SHIPMENTS DATA TABLE */}
      <div style={{ background: '#1e293b', borderRadius: 12, padding: 18, border: '1px solid #334155' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#f1f5f9' }}>
              Detailed Shipment Records ({filteredShipments.length} of {shipments.length} Dispatches)
            </h3>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>
              Directly mapped from Google Sheet <strong>SEP -2026</strong> (GID {SEP_2026_GID})
            </span>
          </div>
          <div style={{ fontSize: 12, color: '#cbd5e1' }}>
            Filtered Total Spend: <strong style={{ color: '#22c55e' }}>₹{Math.round(kpiData.totalCost).toLocaleString()}</strong> | Weight: <strong style={{ color: '#38bdf8' }}>{Math.round(kpiData.totalTonnage).toLocaleString()} KG</strong>
          </div>
        </div>

        <DataTable
          columns={tableColumns}
          data={filteredShipments}
          pageSize={15}
          filename={`logistics_cost_report_${selectedCarrier}.csv`}
        />
      </div>
    </div>
  )
}
