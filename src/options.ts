import { getOpenAIFormats } from './providers/openai-options'
import type { ImageMode, ImageOptions, Provider } from './types'

export const DEFAULT_OPTIONS: ImageOptions = {
  size: 'auto', quality: 'auto', count: 1, outputFormat: 'png', background: 'auto',
  moderation: 'auto', compression: 100, complexity: 'high', frameCount: 9,
  frameDurationMs: 200, svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'high',
  stream: false, partialImages: 2, aspectRatio: 'auto', imageSize: '1K',
}

export function normalizeOptions(options: ImageOptions, provider: Provider, model: string, mode: ImageMode): ImageOptions {
  const next = { ...options }
  if (provider === 'gemini') {
    next.count = 1
    next.stream = false
    next.outputFormat = 'png'
    next.compression = 100
    next.background = 'auto'
    next.quality = 'auto'
    next.complexity = 'high'
    return next
  }
  if (!getOpenAIFormats(model, mode).includes(next.outputFormat)) next.outputFormat = 'png'
  if (next.outputFormat !== 'jpeg' && next.outputFormat !== 'webp') next.compression = 100
  if (next.outputFormat !== 'png' && next.outputFormat !== 'webp' && next.background === 'transparent') next.background = 'auto'
  if (next.outputFormat === 'svg') next.count = 1
  if (next.svgReasoningEffort === 'none' && !['gpt-6.1-terra', 'gpt-6-luna'].includes(next.svgModel)) next.svgReasoningEffort = 'high'
  if (next.count !== 1 || next.outputFormat === 'gif' || next.outputFormat === 'svg') next.stream = false
  return next
}
