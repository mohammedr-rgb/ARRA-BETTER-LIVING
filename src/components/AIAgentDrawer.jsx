import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useSalesFeed } from '../lib/v2/salesFeedState'
import {
  AI_CONFIG_CHANGED_EVENT,
  GEMINI_MODELS,
  loadAiConfig,
  saveAiConfig,
  clearAiConfig,
} from '../lib/ai/aiConfig'
import { fetchAllSupplementalSheets, buildDashboardSnapshot } from '../lib/ai/dashboardDataHub'
import { runLocalSmartQuery } from '../lib/ai/dashboardTools'
import { runGeminiDashboardAgent } from '../lib/ai/geminiAgent'

const STARTER_PROMPTS = [
  'Give me an executive summary across all tabs & sheets',
  'Audit data health & sheet lag',
  'Why did Q-Commerce sales drop in the last 2 days?',
  'Which SKUs are losing money & need MRP / promo fixes?',
  'Show Blinkit keywords & campaigns wasting ad spend',
  'Which pending POs are near expiry & suggested transporter?',
  'Show inventory stockouts & low DOI risks by channel',
]

function renderFormattedInline(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} style={{ color: '#f8fafc' }}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} style={{ background: '#0f172a', padding: '1px 5px', borderRadius: 4, fontSize: 11, color: '#38bdf8' }}>
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={i}>{part}</span>
  })
}

function FormattedMarkdown({ text }) {
  const lines = String(text || '').split('\n')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, lineHeight: 1.55, color: '#cbd5e1' }}>
      {lines.map((raw, idx) => {
        const line = raw.trim()
        if (!line) return <div key={idx} style={{ height: 4 }} />
        if (line.startsWith('### ') || line.startsWith('## ')) {
          return (
            <div key={idx} style={{ fontSize: 13.5, fontWeight: 700, color: '#f8fafc', marginTop: idx === 0 ? 0 : 6 }}>
              {renderFormattedInline(line.replace(/^#{2,3}\s+/, ''))}
            </div>
          )
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          const indent = raw.startsWith('  ') ? 14 : 0
          return (
            <div key={idx} style={{ display: 'flex', gap: 6, paddingLeft: indent }}>
              <span style={{ color: '#38bdf8', flexShrink: 0 }}>•</span>
              <div>{renderFormattedInline(line.slice(2))}</div>
            </div>
          )
        }
        return <div key={idx}>{renderFormattedInline(line)}</div>
      })}
    </div>
  )
}

export default function AIAgentDrawer({
  open = false,
  onOpenChange,
  masterPoRows = [],
  globalPlatform = 'All',
  onSelectTab,
  onOpenPO,
  sharedExtraData = null,
  onSyncSupplemental,
  syncingShared = false,
}) {
  const salesFeed = useSalesFeed()
  const [aiCfg, setAiCfg] = useState(loadAiConfig)
  const [preferInstant, setPreferInstant] = useState(false)
  const [showKeyBox, setShowKeyBox] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [modelDraft, setModelDraft] = useState(() => loadAiConfig().model)

  const [localExtraData, setLocalExtraData] = useState(null)
  const [localSyncingSheets, setLocalSyncingSheets] = useState(false)
  const extraData = sharedExtraData || localExtraData
  const syncingSheets = syncingShared || localSyncingSheets
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState(() => [
    {
      id: 'welcome',
      role: 'assistant',
      mode: 'local',
      text: '### Ask AARA AI (All Sheets & Dashboard Tabs)\nAsk any question about **Sales & 2-Day Drops**, **Ads & Keywords**, **Pricing & MRP**, **Pending POs & Expiry**, **Logistics & Transporters**, **Inventory Stockouts**, or **JioMart**. Works instantly offline, and you can connect a **Gemini API Key** anytime for free-form AI analysis.',
      actions: [],
      usedTools: [],
    },
  ])

  const scrollRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    const onCfgChange = () => {
      const latest = loadAiConfig()
      setAiCfg(latest)
      setModelDraft(latest.model)
    }
    window.addEventListener(AI_CONFIG_CHANGED_EVENT, onCfgChange)
    return () => window.removeEventListener(AI_CONFIG_CHANGED_EVENT, onCfgChange)
  }, [])

  const syncSupplemental = useCallback(async (force = false) => {
    if (typeof onSyncSupplemental === 'function') {
      return onSyncSupplemental(force)
    }
    if (localSyncingSheets || (extraData && !force)) return extraData
    setLocalSyncingSheets(true)
    try {
      const res = await fetchAllSupplementalSheets()
      setLocalExtraData(res)
      return res
    } finally {
      setLocalSyncingSheets(false)
    }
  }, [onSyncSupplemental, localSyncingSheets, extraData])

  useEffect(() => {
    if (open) {
      if (!extraData) syncSupplemental(false)
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open, extraData, syncSupplemental])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, busy, open])

  const snapshot = useMemo(
    () => (open ? buildDashboardSnapshot({ masterPoRows, salesFeed, extraData, globalPlatform }) : {}),
    [open, masterPoRows, salesFeed, extraData, globalPlatform],
  )

  const askQuestion = async (questionText) => {
    const q = String(questionText || input).trim()
    if (!q || busy) return
    setInput('')
    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: q }
    const nextHistory = [...messages, userMsg]
    setMessages(nextHistory)
    setBusy(true)

    try {
      let liveSnap = snapshot
      if (!extraData) {
        const fetched = await syncSupplemental(false)
        liveSnap = buildDashboardSnapshot({ masterPoRows, salesFeed, extraData: fetched, globalPlatform })
      }

      if (aiCfg.geminiApiKey && !preferInstant) {
        try {
          const res = await runGeminiDashboardAgent({
            question: q,
            history: nextHistory,
            snapshot: liveSnap,
            apiKey: aiCfg.geminiApiKey,
            model: aiCfg.model,
          })
          if (res.modelUsed && res.modelUsed !== aiCfg.model) {
            saveAiConfig({ geminiApiKey: aiCfg.geminiApiKey, model: res.modelUsed })
          }
          setMessages(prev => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              mode: 'gemini',
              text: res.markdown,
              actions: res.actions || [],
              usedTools: res.usedTools || [],
            },
          ])
          return
        } catch (err) {
          const fallback = runLocalSmartQuery(q, liveSnap)
          setMessages(prev => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              mode: 'local-fallback',
              errorNote: `Gemini unavailable (${err?.message || 'request failed'}) — answered using Local Smart Analyst:`,
            text: fallback.markdown,
            actions: fallback.actions || [],
            usedTools: fallback.usedTools || [],
            provenance: fallback.provenance || '',
          },
          ])
          return
        }
      }

      const local = runLocalSmartQuery(q, liveSnap)
      setMessages(prev => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          mode: 'local',
          text: local.markdown,
          actions: local.actions || [],
          usedTools: local.usedTools || [],
          provenance: local.provenance || '',
        },
      ])
    } finally {
      setBusy(false)
    }
  }

  const handleSaveKey = () => {
    const saved = saveAiConfig({
      geminiApiKey: keyDraft.trim() || aiCfg.geminiApiKey,
      model: modelDraft,
    })
    setAiCfg(saved)
    setKeyDraft('')
    setShowKeyBox(false)
  }

  const handleActionClick = (act) => {
    if (act.type === 'po' && act.poNumber && typeof onOpenPO === 'function') {
      onOpenPO(act.poNumber)
      onOpenChange?.(false)
    } else if (act.type === 'tab' && act.tab && typeof onSelectTab === 'function') {
      onSelectTab(act.tab)
      onOpenChange?.(false)
    }
  }

  const h = snapshot.dataHealth || {}

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange?.(true)}
        title="Ask AARA AI across all sheets & tabs (⌘J)"
        style={{
          position: 'fixed',
          right: 22,
          bottom: 22,
          zIndex: 900,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
          color: '#fff',
          border: '1px solid rgba(147, 197, 253, 0.45)',
          borderRadius: 999,
          padding: '11px 18px',
          fontSize: 13,
          fontWeight: 700,
          cursor: 'pointer',
          boxShadow: '0 10px 28px rgba(37, 99, 235, 0.4)',
        }}
      >
        <span>✨</span>
        <span>Ask AARA AI</span>
        <span style={{ fontSize: 10, opacity: 0.85, background: 'rgba(15,23,42,0.45)', padding: '2px 6px', borderRadius: 6 }}>
          {aiCfg.geminiApiKey ? 'Gemini Live' : 'Instant'}
        </span>
      </button>
    )
  }

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 950, display: 'flex', justifyContent: 'flex-end', background: 'rgba(2, 6, 23, 0.55)' }} onClick={() => onOpenChange?.(false)}>
      <aside
        onClick={e => e.stopPropagation()}
        style={{
          width: 'min(520px, 100vw)',
          height: '100vh',
          background: '#0f172a',
          borderLeft: '1px solid #334155',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '-12px 0 40px rgba(0,0,0,0.5)',
        }}
      >
        {/* Header */}
        <div style={{ padding: '14px 16px', borderBottom: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 18 }}>✨</span>
              <strong style={{ color: '#f8fafc', fontSize: 15 }}>Ask AARA AI Agent</strong>
              {aiCfg.geminiApiKey ? (
                <button
                  type="button"
                  onClick={() => setPreferInstant(v => !v)}
                  title="Switch between Live Gemini AI and Instant Local (<20ms) responses"
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 999,
                    cursor: 'pointer',
                    background: !preferInstant ? 'rgba(74, 222, 128, 0.16)' : 'rgba(56, 189, 248, 0.18)',
                    color: !preferInstant ? '#4ade80' : '#38bdf8',
                    border: `1px solid ${!preferInstant ? 'rgba(74, 222, 128, 0.35)' : 'rgba(56, 189, 248, 0.35)'}`,
                  }}
                >
                  {!preferInstant ? `Gemini · ${aiCfg.model} (Switch to Instant ⚡)` : '⚡ Instant Mode (<20ms · Switch to Gemini)'}
                </button>
              ) : (
                <span style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(56, 189, 248, 0.16)',
                  color: '#38bdf8',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                }}>
                  ⚡ Instant Local Engine
                </span>
              )}
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 3 }}>
              Connected across all sheets &amp; dashboard tabs
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              onClick={() => setShowKeyBox(v => !v)}
              style={{ background: '#1e293b', border: '1px solid #334155', color: '#cbd5e1', borderRadius: 7, padding: '6px 9px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
            >
              🔑 {aiCfg.geminiApiKey ? 'Gemini Key' : 'Add Gemini Key'}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange?.(false)}
              style={{ background: '#1e293b', border: '1px solid #334155', color: '#94a3b8', borderRadius: 7, padding: '6px 10px', fontSize: 13, cursor: 'pointer' }}
            >
              ✕
            </button>
          </div>
        </div>

        {/* Live Data Coverage Bar */}
        <div style={{ padding: '8px 14px', background: '#0b1220', borderBottom: '1px solid #1e293b', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 10.5, color: '#94a3b8' }}>
          <div>
            POs <strong style={{ color: '#e2e8f0' }}>{h.masterPoRows || 0}</strong> ·{' '}
            Sales <strong style={{ color: '#e2e8f0' }}>{h.salesRows || 0}</strong> ·{' '}
            Inv <strong style={{ color: '#e2e8f0' }}>{h.inventoryRows || 0}</strong> ·{' '}
            Ads <strong style={{ color: '#e2e8f0' }}>{h.adsDetailedRows || 0}</strong> ·{' '}
            Pricing <strong style={{ color: '#e2e8f0' }}>{h.pricingSkus || 0}</strong> ·{' '}
            JioMart <strong style={{ color: '#e2e8f0' }}>{h.jiomartOrders || 0}</strong>
          </div>
          <button
            type="button"
            onClick={() => { salesFeed?.refresh?.(); syncSupplemental(true) }}
            disabled={syncingSheets || salesFeed?.loading}
            style={{ background: 'rgba(59,130,246,0.16)', border: '1px solid rgba(59,130,246,0.35)', color: '#60a5fa', borderRadius: 6, padding: '3px 8px', fontSize: 10.5, fontWeight: 700, cursor: 'pointer' }}
          >
            {syncingSheets ? 'Syncing sheets…' : '↻ Sync All Live Sheets'}
          </button>
        </div>

        {/* Optional Quick Key Popover */}
        {showKeyBox && (
          <div style={{ padding: 12, background: '#1e293b', borderBottom: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 11.5, color: '#cbd5e1', lineHeight: 1.45 }}>
              Paste a <strong>Google Gemini API Key</strong> to enable free-form conversational AI with tool calling across all sheets. Stored only in your browser&apos;s <code style={{ color: '#38bdf8' }}>localStorage</code>.
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="password"
                value={keyDraft}
                onChange={e => setKeyDraft(e.target.value)}
                placeholder={aiCfg.geminiApiKey ? 'Key saved (paste new to replace)' : 'AIza... (from Google AI Studio)'}
                style={{ flex: 1, minWidth: 180, background: '#0f172a', border: '1px solid #475569', borderRadius: 6, color: '#f8fafc', padding: '7px 10px', fontSize: 12 }}
              />
              <select
                value={modelDraft}
                onChange={e => setModelDraft(e.target.value)}
                style={{ background: '#0f172a', border: '1px solid #475569', borderRadius: 6, color: '#f8fafc', padding: '7px 8px', fontSize: 11.5 }}
              >
                {GEMINI_MODELS.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6, justifyContent: 'space-between', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => { onSelectTab?.('settings'); onOpenChange?.(false) }}
                style={{ background: 'transparent', border: 'none', color: '#38bdf8', fontSize: 11, cursor: 'pointer', padding: 0 }}
              >
                Open full AI Settings →
              </button>
              <div style={{ display: 'flex', gap: 6 }}>
                {aiCfg.geminiApiKey && (
                  <button
                    type="button"
                    onClick={() => { clearAiConfig(); setShowKeyBox(false) }}
                    style={{ background: 'rgba(239,68,68,0.16)', border: '1px solid rgba(239,68,68,0.35)', color: '#fca5a5', borderRadius: 6, padding: '5px 10px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                  >
                    Clear Key
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSaveKey}
                  disabled={!keyDraft.trim() && modelDraft === aiCfg.model}
                  style={{ background: '#2563eb', border: 'none', color: '#fff', borderRadius: 6, padding: '5px 12px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                >
                  Save Key
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Messages */}
        <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {messages.map(m => (
            <div
              key={m.id}
              style={{
                alignSelf: m.role === 'user' ? 'flex-end' : 'stretch',
                maxWidth: m.role === 'user' ? '85%' : '100%',
                background: m.role === 'user' ? '#1d4ed8' : '#1e293b',
                border: m.role === 'user' ? '1px solid #3b82f6' : '1px solid #334155',
                borderRadius: 12,
                padding: '10px 12px',
              }}
            >
              {m.role === 'user' ? (
                <div style={{ fontSize: 13, color: '#fff', fontWeight: 500 }}>{m.text}</div>
              ) : (
                <>
                  {m.errorNote && (
                    <div style={{ fontSize: 11, color: '#fbbf24', marginBottom: 6, background: 'rgba(245,158,11,0.12)', padding: '5px 8px', borderRadius: 6 }}>
                      ⚠ {m.errorNote}
                    </div>
                  )}
                  <FormattedMarkdown text={m.text} />
                  {((m.actions?.length || 0) > 0 || (m.usedTools?.length || 0) > 0 || m.provenance) && (
                    <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #334155', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {(m.actions || []).map((act, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => handleActionClick(act)}
                              style={{ background: 'rgba(56,189,248,0.14)', border: '1px solid rgba(56,189,248,0.35)', color: '#38bdf8', borderRadius: 6, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                            >
                              {act.label} →
                            </button>
                          ))}
                        </div>
                        {(m.usedTools?.length || 0) > 0 && (
                          <span style={{ fontSize: 10, color: '#64748b' }}>
                            Data: {[...new Set(m.usedTools)].join(', ')}
                          </span>
                        )}
                      </div>
                      {m.provenance && (
                        <div style={{ fontSize: 10.5, color: '#94a3b8', background: '#0b1220', padding: '5px 8px', borderRadius: 6, border: '1px solid #1e293b' }}>
                          <strong style={{ color: '#38bdf8' }}>Definition:</strong> {m.provenance}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {busy && (
            <div style={{ background: '#1e293b', border: '1px solid #334155', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#94a3b8' }}>
              ⏳ Querying sheets &amp; computing dashboard metrics…
            </div>
          )}
        </div>

        {/* Starter Prompt Chips */}
        <div style={{ padding: '8px 14px', borderTop: '1px solid #1e293b', display: 'flex', gap: 6, overflowX: 'auto' }}>
          {STARTER_PROMPTS.map(prompt => (
            <button
              key={prompt}
              type="button"
              disabled={busy}
              onClick={() => askQuestion(prompt)}
              style={{
                whiteSpace: 'nowrap',
                background: '#1e293b',
                border: '1px solid #334155',
                color: '#cbd5e1',
                borderRadius: 999,
                padding: '5px 10px',
                fontSize: 11,
                cursor: 'pointer',
              }}
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={e => { e.preventDefault(); askQuestion(input) }}
          style={{ padding: 12, borderTop: '1px solid #1e293b', display: 'flex', gap: 8, background: '#0b1220' }}
        >
          <input
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder="Ask about POs, 2-day drops, ROAS, MRP, transporters, stock…"
            style={{
              flex: 1,
              background: '#1e293b',
              border: '1px solid #334155',
              borderRadius: 9,
              color: '#f8fafc',
              padding: '10px 12px',
              fontSize: 13,
              outline: 'none',
            }}
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            style={{
              background: 'linear-gradient(135deg, #2563eb, #7c3aed)',
              color: '#fff',
              border: 'none',
              borderRadius: 9,
              padding: '0 16px',
              fontSize: 13,
              fontWeight: 700,
              cursor: busy || !input.trim() ? 'not-allowed' : 'pointer',
              opacity: busy || !input.trim() ? 0.55 : 1,
            }}
          >
            Ask
          </button>
        </form>
      </aside>
    </div>
  )
}
