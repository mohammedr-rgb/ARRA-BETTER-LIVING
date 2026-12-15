import { AI_TOOL_DECLARATIONS, executeDashboardTool } from './dashboardTools.js'

const GEMINI_SYSTEM_PROMPT = `You are AARA AI, an executive analytics and operations analyst embedded inside the AARA Better Living dashboard.
You have real-time tool functions covering EVERY sheet and tab in the dashboard:
- get_executive_overview: Cross-tab pulse across Master POs, Q-Commerce Sales, Ads, Logistics, Pricing & JioMart
- query_sales_and_drop: Sales GMV/Net/P&L vs Invoice/GEM/Prod cost, Last 2 Days drop drivers & recovery
- query_ads_and_keywords: Instamart, Amazon Vendor, Blinkit Seller & Blinkit Vendor ads, campaigns, keywords with Campaign Name & suggested CPM/spend
- query_orders_dispatch_po: Master POs, PO#, city, near-expiry urgency, fill rate, Oil-wise dispatch tonnage
- query_logistics_freight: Freight spend, avg ₹/KG, Carrier KRA (Own Vehicle Coimbatore, CXL/LCC/Rivigo TN/KA/HYD, Rivigo Pan-India, Pon Pure Near Expiry), pending PO carrier recommendations
- query_pricing_margins: Unit economics (Prod + Ads + Logs + ₹5 Office + ₹5 Return), competitor prices, Suggested NLC/Inv/ASP/MRP & Safe Promo %
- query_inventory_stock: Channel stockouts, DOI, OOS nodes (note: Amazon Vendor only for inventory)
- query_jiomart_and_lookup: JioMart orders/payouts + cross-tab search

STRICT RULES:
1. ALWAYS call at least one relevant tool before answering data questions — never guess, extrapolate, or invent numbers.
2. Quote ONLY numbers, SKUs, PO numbers, campaign names, and statuses returned by your tools (format currency in ₹ INR using Indian comma grouping).
3. If a sheet/module shows available=false or 0 rows, explicitly state that gap instead of filling in placeholder numbers.
4. Keep answers executive-ready, crisp, structured with bullet points, bold key takeaways, and clear next actions.`

const TOOL_TO_ACTIONS = {
  get_executive_overview: [{ type: 'tab', label: 'Dashboard', tab: 'dashboard' }, { type: 'tab', label: 'Q-Commerce Sales', tab: 'sales' }],
  query_sales_and_drop: [{ type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' }],
  query_ads_and_keywords: [{ type: 'tab', label: 'Open Ads & Keywords', tab: 'ads' }],
  query_orders_dispatch_po: [{ type: 'tab', label: 'Open Dispatch', tab: 'dispatch' }, { type: 'tab', label: 'Open Orders', tab: 'orders' }],
  query_logistics_freight: [{ type: 'tab', label: 'Open Logistics', tab: 'logistics' }],
  query_pricing_margins: [{ type: 'tab', label: 'Open Pricing & MRP', tab: 'pricing' }],
  query_inventory_stock: [{ type: 'tab', label: 'Open Channel Stock', tab: 'stock' }, { type: 'tab', label: 'Open Q-Commerce Sales', tab: 'sales' }],
  query_jiomart_and_lookup: [{ type: 'tab', label: 'Open Jio Mart', tab: 'jiomart' }],
}

function dedupeActions(actions) {
  const seen = new Set()
  const out = []
  for (const a of actions) {
    const key = a.type === 'po' ? `po:${a.poNumber}` : `tab:${a.tab}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push(a)
    }
  }
  return out.slice(0, 4)
}

const MODEL_UNAVAILABLE_RE = /no longer available|not found|not supported for generateContent|deprecated/i

function extractSuggestedModel(errMsg = '', failedModels = new Set()) {
  const matches = [...String(errMsg).matchAll(/models\/([a-z0-9._-]+)/gi)].map(m => m[1])
  for (const id of matches) {
    if (!failedModels.has(id) && !/2\.5-flash$|2\.0-flash$/i.test(id)) return id
  }
  return null
}

async function discoverActiveGeminiModel(cleanKey, excludedModels = new Set(), fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`)
    if (!res.ok) return null
    const data = await res.json().catch(() => null)
    const candidates = (data?.models || [])
      .filter(m =>
        Array.isArray(m.supportedGenerationMethods)
        && m.supportedGenerationMethods.includes('generateContent')
        && /gemini/i.test(m.name || '')
        && !/tts|embedding|image|vision-only|aqa|robotics/i.test(m.name || ''),
      )
      .map(m => String(m.name).replace(/^models\//i, ''))
      .filter(id => !excludedModels.has(id))

    const priority = [
      id => id === 'gemini-3.5-flash-lite',
      id => /3\.5-flash/i.test(id),
      id => /flash-lite/i.test(id),
      id => /flash/i.test(id),
      id => /pro/i.test(id),
    ]
    for (const pred of priority) {
      const hit = candidates.find(pred)
      if (hit) return hit
    }
    return candidates[0] || null
  } catch {
    return null
  }
}

export async function runGeminiDashboardAgent({
  question,
  history = [],
  snapshot = {},
  apiKey,
  model = 'gemini-3.5-flash-lite',
  fetchImpl = fetch,
} = {}) {
  const cleanKey = String(apiKey || '').trim()
  if (!cleanKey) throw new Error('Gemini API key is missing')

  let activeModel = String(model || 'gemini-3.5-flash-lite').replace(/^models\//i, '').trim()
  const failedModels = new Set()
  const contents = []

  for (const msg of history.slice(-6)) {
    if (!msg?.text) continue
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(msg.text) }],
    })
  }
  contents.push({ role: 'user', parts: [{ text: String(question || '').trim() }] })

  const usedTools = []
  const collectedActions = []

  for (let round = 0; round < 6; round += 1) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: GEMINI_SYSTEM_PROMPT }] },
        contents,
        tools: [{ functionDeclarations: AI_TOOL_DECLARATIONS }],
        generationConfig: { temperature: 0.15 },
      }),
    })

    const data = await res.json().catch(() => null)
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini API returned HTTP ${res.status}`
      if (MODEL_UNAVAILABLE_RE.test(msg)) {
        failedModels.add(activeModel)
        const hinted = extractSuggestedModel(msg, failedModels)
        const discovered = hinted || (await discoverActiveGeminiModel(cleanKey, failedModels, fetchImpl))
        const nextModel = discovered || (!failedModels.has('gemini-3.5-flash-lite') ? 'gemini-3.5-flash-lite' : null)
        if (nextModel && !failedModels.has(nextModel)) {
          activeModel = nextModel
          continue
        }
      }
      throw new Error(msg)
    }

    const candidate = data?.candidates?.[0]
    const parts = candidate?.content?.parts || []
    const fnCalls = parts.filter(p => p.functionCall)

    if (!fnCalls.length) {
      const text = parts.map(p => p.text || '').join('\n').trim()
      return {
        markdown: text || 'No response returned from Gemini.',
        usedTools,
        actions: dedupeActions(collectedActions),
        mode: 'gemini',
        modelUsed: activeModel,
      }
    }

    contents.push({ role: 'model', parts })
    const responseParts = fnCalls.map(p => {
      const { name, args } = p.functionCall
      usedTools.push(name)
      for (const act of TOOL_TO_ACTIONS[name] || []) collectedActions.push(act)
      const result = executeDashboardTool(name, args || {}, snapshot)
      if (result?.matchedPOs?.[0]?.poNumber) {
        collectedActions.unshift({ type: 'po', label: `Open PO ${result.matchedPOs[0].poNumber}`, poNumber: result.matchedPOs[0].poNumber })
      }
      if (result?.matches?.pos?.[0]?.poNumber) {
        collectedActions.unshift({ type: 'po', label: `Open PO ${result.matches.pos[0].poNumber}`, poNumber: result.matches.pos[0].poNumber })
      }
      return {
        functionResponse: {
          name,
          response: { name, content: result },
        },
      }
    })
    contents.push({ role: 'user', parts: responseParts })
  }

  throw new Error('Gemini exceeded maximum tool-calling turns')
}

export async function testGeminiConnection(apiKey, model = 'gemini-3.5-flash-lite', fetchImpl = fetch) {
  const cleanKey = String(apiKey || '').trim()
  if (!cleanKey) throw new Error('Enter a Gemini API key first.')
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply OK in two words.' }] }],
      generationConfig: { maxOutputTokens: 16, temperature: 0 },
    }),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status}`)
  }
  return true
}
