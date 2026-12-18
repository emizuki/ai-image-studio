import type { Provider } from './types'

export type ApiKeys = Record<Provider, string>
const storageKey = 'ai-image-studio:api-keys'

export function readKeys(): ApiKeys {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) || '{}')
    if (!value || typeof value !== 'object') return { openai: '', gemini: '' }
    const keys = value as Record<string, unknown>
    return { openai: typeof keys.openai === 'string' ? keys.openai : '', gemini: typeof keys.gemini === 'string' ? keys.gemini : '' }
  } catch {
    return { openai: '', gemini: '' }
  }
}

export function writeKeys(keys: ApiKeys): void {
  if (!keys.openai && !keys.gemini) localStorage.removeItem(storageKey)
  else localStorage.setItem(storageKey, JSON.stringify({ openai: keys.openai, gemini: keys.gemini }))
}
