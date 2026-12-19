import { describe, expect, it } from 'vitest'
import { DEFAULT_OPTIONS, normalizeOptions } from './options'

describe('provider option transitions', () => {
  it('keeps supported GPT quality and complexity while removing incompatible edit options', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, quality: 'max', outputFormat: 'svg', stream: true, count: 2, complexity: 'low' }, 'openai', 'gpt-image-2.6-flare', 'edit')
    expect(value.quality).toBe('max')
    expect(value.outputFormat).toBe('png')
    expect(value.complexity).toBe('low')
    expect(value.stream).toBe(false)
  })

  it('normalizes format-specific compression and transparency', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, outputFormat: 'jpeg', background: 'transparent', compression: 45 }, 'openai', 'gpt-image-2.6-flare', 'generate')
    expect(value.background).toBe('auto')
    expect(value.compression).toBe(45)
    expect(normalizeOptions({ ...value, outputFormat: 'png' }, 'openai', 'gpt-image-2.6-flare', 'generate').compression).toBe(100)
  })

  it('keeps SVG generation to a single image', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, outputFormat: 'svg', count: 4 }, 'openai', 'gpt-image-2.6-flare', 'generate')
    expect(value.count).toBe(1)
  })

  it('does not send an unsupported SVG reasoning effort after changing writers', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, outputFormat: 'svg', svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'none' }, 'openai', 'gpt-image-2.6-flare', 'generate')
    expect(value.svgReasoningEffort).toBe('high')
  })

  it('lets Gemini preserve the input aspect ratio by default', () => {
    expect(DEFAULT_OPTIONS.aspectRatio).toBe('auto')
  })

  it('limits Gemini to a single image while preserving Nano Banana 3 resolution', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, count: 4, stream: true, imageSize: '8K' }, 'gemini', 'gemini-nano-banana-3', 'generate')
    expect(value.count).toBe(1)
    expect(value.stream).toBe(false)
    expect(value.imageSize).toBe('8K')
  })
})
