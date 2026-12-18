import { getOpenAIFormats, supportsComplexity, supportsExtendedQuality } from './providers/openai-options'
import type { ImageMode, ImageOptions, Provider } from './types'

export const DEFAULT_OPTIONS: ImageOptions = {
  size: 'auto', quality: 'auto', count: 1, outputFormat: 'png', background: 'auto',
  moderation: 'auto', compression: 100, complexity: 'high', frameCount: 9,
  frameDurationMs: 200, svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'high',
  stream: false, partialImages: 2, aspectRatio: 'auto', imageSize: '1K',
}

export function geminiSizes(model: string): ImageOptions['imageSize'][] {
  if (model === 'gemini-2.5-flash-image' || model === 'gemini-3.1-flash-lite-image') return ['1K']
  return model === 'gemini-nano-banana-3' ? ['1K', '2K', '4K', '8K'] : ['1K', '2K', '4K']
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
    if (!geminiSizes(model).includes(next.imageSize)) next.imageSize = '1K'
    if (!['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image'].includes(model) &&
      ['1:4', '4:1', '1:8', '8:1'].includes(next.aspectRatio)) next.aspectRatio = '1:1'
    return next
  }
  if (!getOpenAIFormats(model, mode).includes(next.outputFormat)) next.outputFormat = 'png'
  if (!supportsExtendedQuality(model) && (next.quality === 'xhigh' || next.quality === 'max')) next.quality = 'auto'
  if (!supportsComplexity(model)) next.complexity = 'high'
  if (next.outputFormat !== 'jpeg' && next.outputFormat !== 'webp') next.compression = 100
  if (next.outputFormat !== 'png' && next.outputFormat !== 'webp' && next.background === 'transparent') next.background = 'auto'
  if (next.outputFormat === 'svg') next.count = 1
  if (next.svgReasoningEffort === 'none' && !['gpt-6.1-terra', 'gpt-6-luna'].includes(next.svgModel)) next.svgReasoningEffort = 'high'
  if (next.count !== 1 || next.outputFormat === 'gif' || next.outputFormat === 'svg') next.stream = false
  return next
}
