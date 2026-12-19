import { describe, expect, it } from 'vitest'
import { estimateOpenAICost } from './openai-cost'

describe('OpenAI estimated cost in USD', () => {
  it('prices actual image input and output tokens', () => {
    expect(estimateOpenAICost({ input_tokens_details: { text_tokens: 1000, image_tokens: 2000 }, output_tokens: 3000 }, 'gpt-image-2.6-flare')).toBe(0.111)
    expect(estimateOpenAICost({ input_tokens_details: { text_tokens: 1000, image_tokens: 2000 }, output_tokens: 3000 }, 'gpt-image-2.6-sunburst')).toBe(0.111)
  })
  it('includes SVG writer usage when provided', () => {
    expect(estimateOpenAICost({ input_tokens_details: { text_tokens: 1000, image_tokens: 2000 }, output_tokens: 3000 }, 'gpt-image-2.6-flare', { input_tokens: 1000, output_tokens: 2000 }, 'gpt-6.1-sol')).toBe(0.133)
  })
  it('does not invent a price for missing usage or unknown models', () => {
    expect(estimateOpenAICost(undefined, 'gpt-image-2.6-flare')).toBeNull()
    expect(estimateOpenAICost({ input_tokens_details: {}, output_tokens: 1 }, 'gpt-image-2.6-flare')).toBeNull()
    const usage = { input_tokens_details: { text_tokens: 1, image_tokens: 0 }, output_tokens: 1 }
    for (const model of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2', 'gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini', 'unknown', 'toString']) {
      expect(estimateOpenAICost(usage, model)).toBeNull()
    }
    expect(estimateOpenAICost(usage, 'gpt-image-2.6-flare', { input_tokens: 1, output_tokens: 1 }, 'unknown')).toBeNull()
    expect(estimateOpenAICost(usage, 'gpt-image-2.6-flare', { input_tokens: 1, output_tokens: 1 }, 'toString')).toBeNull()
  })
})
