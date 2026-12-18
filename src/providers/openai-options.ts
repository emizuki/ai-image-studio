import type { ImageMode, OutputFormat } from '../types'

export const OPENAI_MODELS: readonly string[] = [
  'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst',
  'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2',
]
export const DEFAULT_OPENAI_MODEL = 'gpt-image-2.6-flare'

export function supportsExtendedQuality(model: string): boolean {
  return OPENAI_MODELS.includes(model) && model !== 'gpt-image-2'
}
export function supportsComplexity(model: string): boolean {
  return model === 'gpt-image-2.6-flare' || model === 'gpt-image-2.6-sunburst'
}
function validateDimensions(width: number, height: number): string | null {
  if (width <= 0 || height <= 0) return 'Width and height must be positive numbers.'
  if (width % 16 !== 0 || height % 16 !== 0) return 'Both edges must be multiples of 16.'
  if (width > 3840 || height > 3840) return 'Maximum edge is 3840px.'
  if (Math.max(width, height) / Math.min(width, height) > 3) return 'Aspect ratio (long:short) must be ≤ 3:1.'
  const pixels = width * height
  if (pixels < 655_360) return 'Total pixels must be at least 655,360.'
  if (pixels > 8_294_400) return 'Total pixels must be no more than 8,294,400.'
  return null
}

/** Returns a useful validation error, or null when the selected size is valid. */
export function validateOpenAISize(size: string, format: OutputFormat, frameCount: number, count: number): string | null {
  if (format === 'gif' && (!Number.isInteger(frameCount) || frameCount < 2 || frameCount > 16)) {
    return 'GIF frame count must be between 2 and 16.'
  }
  if (['auto', '1024x1024', '1536x1024', '1024x1536', '2048x2048', '3072x2048', '2048x3072'].includes(size)) return null
  const match = /^(\d+)x(\d+)$/.exec(size)
  if (!match) return 'Size must be auto or WIDTHxHEIGHT in pixels.'
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return 'Width and height must be whole numbers.'
  if (format !== 'gif') return validateDimensions(width, height)
  const grids = frameCount <= 8 ? [[4, 2], [2, 4]] : frameCount === 9 ? [[3, 3]] : [[4, 4]]
  let firstFailure: string | null = null
  for (const [columns, rows] of grids) {
    const sheetWidth = width * columns
    const sheetHeight = height * rows
    const failure = validateDimensions(sheetWidth, sheetHeight)
    if (!failure) {
      return count * sheetWidth * sheetHeight > 16_777_216
        ? `${count} GIFs exceed the request pixel budget. Reduce the frame size, frame count, or number of images.`
        : null
    }
    firstFailure ??= `${frameCount} frames are tiled into a ${sheetWidth}×${sheetHeight} sheet: ${failure}`
  }
  return firstFailure
}

export function getOpenAIFormats(model: string, mode: ImageMode): OutputFormat[] {
  if (!OPENAI_MODELS.includes(model)) return []
  const formats: OutputFormat[] = ['png', 'jpeg', 'webp']
  if (supportsComplexity(model)) {
    formats.push('gif')
    if (mode === 'generate') formats.push('svg')
  }
  return formats
}
