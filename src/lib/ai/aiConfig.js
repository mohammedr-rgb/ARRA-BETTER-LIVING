export const AI_CONFIG_STORAGE_KEY = 'arra_ai_agent_config_v1'
export const AI_CONFIG_CHANGED_EVENT = 'arra-ai-config-changed'

export const GEMINI_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast & Recommended)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Deep Reasoning)' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
]

export const DEFAULT_AI_CONFIG = {
  geminiApiKey: '',
  model: 'gemini-2.5-flash',
}

export function loadAiConfig() {
  try {
    const raw = localStorage.getItem(AI_CONFIG_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_AI_CONFIG }
    const parsed = JSON.parse(raw)
    return {
      geminiApiKey: String(parsed?.geminiApiKey || '').trim(),
      model: GEMINI_MODELS.some(m => m.id === parsed?.model) ? parsed.model : DEFAULT_AI_CONFIG.model,
    }
  } catch {
    return { ...DEFAULT_AI_CONFIG }
  }
}

export function saveAiConfig(next) {
  const clean = {
    geminiApiKey: String(next?.geminiApiKey || '').trim(),
    model: GEMINI_MODELS.some(m => m.id === next?.model) ? next.model : DEFAULT_AI_CONFIG.model,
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
