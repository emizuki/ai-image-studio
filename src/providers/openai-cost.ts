// Estimated USD per million tokens, retained from the original application.
const imageRates: Record<string, readonly [number, number, number]> = {
  'gpt-image-2.6-flare': [5, 8, 30], 'gpt-image-2.6-sunburst': [5, 8, 30],
  'gpt-image-2.5-flare': [5, 8, 30], 'gpt-image-2.5-sunburst': [5, 8, 30],
  'gpt-image-2': [5, 8, 30], 'gpt-image-1.5': [5, 8, 32],
  'gpt-image-1': [5, 10, 40], 'gpt-image-1-mini': [2, 2.5, 8],
}
const svgRates: Record<string, readonly [number, number]> = {
  'gpt-6.1-sol': [2, 10], 'gpt-6-astra': [10, 50],
  'gpt-6.1-terra': [1, 5], 'gpt-6-luna': [0.1, 0.5],
}
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
const tokenCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Estimates the price in USD from provider-reported usage, or null when unavailable. */
export function estimateOpenAICost(usage: unknown, model: string, svgUsage?: unknown, svgModel?: string): number | null {
  const rates = imageRates[model]
  const raw = record(usage)
  const details = record(raw?.input_tokens_details)
  if (!rates || !raw || !details) return null
  const text = details.text_tokens
  const image = details.image_tokens
  const output = raw.output_tokens
  if (!tokenCount(text) || !tokenCount(image) || !tokenCount(output)) return null
  let total = text * rates[0] + image * rates[1] + output * rates[2]
  if (svgUsage != null || svgModel != null) {
    const svg = record(svgUsage)
    const writerRates = svgModel ? svgRates[svgModel] : undefined
    if (!svg || !writerRates || !tokenCount(svg.input_tokens) || !tokenCount(svg.output_tokens)) return null
    total += svg.input_tokens * writerRates[0] + svg.output_tokens * writerRates[1]
  }
  return Math.round(total / 100) / 10000
}
