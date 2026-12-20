import type { Provider } from '../types'

export interface Transform { scale: number; x: number; y: number }

export interface Stroke {
  tool: 'mask' | 'markup' | 'eraser'
  width: number
  points: { x: number; y: number }[]
}

type Action = Stroke | { tool: 'clear' } | { tool: 'crop' }

export class EditHistory {
  private entries: Action[] = []

  push(stroke: Stroke) { this.entries.push(stroke) }
  clear() { if (this.hasEdits()) this.entries.push({ tool: 'clear' }) }
  crop() {
    this.entries = this.entries.filter(entry => entry.tool !== 'crop')
    this.entries.push({ tool: 'crop' })
  }
  undo() { return this.entries.pop() }
  reset() { this.entries = [] }
  visible(): Stroke[] {
    let start = this.entries.length
    while (start > 0 && this.entries[start - 1].tool !== 'clear') start--
    return this.entries.slice(start).filter((entry): entry is Stroke => entry.tool !== 'crop' && entry.tool !== 'clear')
  }
  hasEdits() { return this.visible().some(action => action.tool !== 'eraser') }
}

export function scalePan(pan: { x: number; y: number }, oldZoom: number, newZoom: number) {
  const ratio = oldZoom > 0 ? newZoom / oldZoom : 1
  return { x: pan.x * ratio, y: pan.y * ratio }
}

export function validateOpenAIMarkupSize(width: number, height: number, hasMarkup: () => boolean) {
  if (width * height > 16_777_216 && hasMarkup()) {
    throw new Error('OpenAI markup supports images up to 16,777,216 pixels. Resize the image or remove the markup.')
  }
}

export function validateGeminiMaskSource(width: number, height: number, rgba?: Uint8ClampedArray) {
  if (Math.max(width / height, height / width) > 8) throw new Error('Gemini masks require an image aspect ratio no greater than 8:1.')
  if (width * height < 512 * 512) throw new Error('Gemini masks require at least 512×512 pixels.')
  if (width * height > 2048 * 2048) throw new Error('Gemini masks support at most 2048×2048 pixels.')
  if (rgba) {
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] !== 255) throw new Error('Gemini masks require a fully opaque source image.')
    }
  }
}

export function fitTransform(imageWidth: number, imageHeight: number, viewWidth: number, viewHeight: number): Transform {
  const scale = Math.min(viewWidth / imageWidth, viewHeight / imageHeight)
  return { scale, x: (viewWidth - imageWidth * scale) / 2, y: (viewHeight - imageHeight * scale) / 2 }
}

export function imagePoint(x: number, y: number, transform: Transform) {
  return { x: (x - transform.x) / transform.scale, y: (y - transform.y) / transform.scale }
}

/** Any remaining brush coverage is selected; erased (zero-alpha) pixels are not. */
export function convertMask(rgba: Uint8ClampedArray, provider: Provider): Uint8ClampedArray {
  const result = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    const selected = rgba[i + 3] !== 0
    const value = provider === 'gemini' && selected ? 255 : 0
    result[i] = value
    result[i + 1] = value
    result[i + 2] = value
    result[i + 3] = provider === 'openai' && selected ? 0 : 255
  }
  return result
}
