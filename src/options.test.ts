import { describe, expect, it } from 'vitest'
import { DEFAULT_OPTIONS, normalizeOptions } from './options'

describe('provider option transitions', () => {
  it('removes incompatible GPT options when selecting a model or edit mode', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, quality: 'max', outputFormat: 'svg', stream: true, count: 2, complexity: 'low' }, 'openai', 'gpt-image-2', 'edit')
    expect(value.quality).toBe('auto')
    expect(value.outputFormat).toBe('png')
    expect(value.complexity).toBe('high')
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

  it('limits Gemini to a single image and only sizes supported by the selected model', () => {
    const value = normalizeOptions({ ...DEFAULT_OPTIONS, count: 4, stream: true, imageSize: '8K' }, 'gemini', 'gemini-2.5-flash-image', 'generate')
    expect(value.count).toBe(1)
    expect(value.stream).toBe(false)
    expect(value.imageSize).toBe('1K')
  })
})
