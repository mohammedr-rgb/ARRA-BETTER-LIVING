export const AI_CONFIG_STORAGE_KEY = 'arra_ai_agent_config_v1'
export const AI_CONFIG_CHANGED_EVENT = 'arra-ai-config-changed'

export const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast & Recommended)' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Deep Reasoning)' },
]

const DEPRECATED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'])

export const DEFAULT_AI_CONFIG = {
  geminiApiKey: '',
  model: 'gemini-3.5-flash-lite',
}

function normalizeModelId(modelId) {
  const clean = String(modelId || '').replace(/^models\//i, '').trim()
  if (!clean || DEPRECATED_MODELS.has(clean)) return DEFAULT_AI_CONFIG.model
  return clean
}

export function loadAiConfig() {
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_AI_CONFIG }
    const parsed = JSON.parse(raw)
    return {
      geminiApiKey: String(parsed?.geminiApiKey || '').trim(),
      model: normalizeModelId(parsed?.model),
    }
  } catch {
    return { ...DEFAULT_AI_CONFIG }
  }
}

export function saveAiConfig(next) {
  const clean = {
    geminiApiKey: String(next?.geminiApiKey || '').trim(),
    model: normalizeModelId(next?.model),
  }
  try {
    localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(clean))
    window.dispatchEvent(new CustomEvent(AI_CONFIG_CHANGED_EVENT, { detail: clean }))
  } catch {
    // ignore storage errors
  }
  return clean
}

export function clearAiConfig() {
  return saveAiConfig(DEFAULT_AI_CONFIG)
}
