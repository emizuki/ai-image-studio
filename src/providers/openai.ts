import type { GeneratedImage, ImageRequest, ImageResponse, OutputFormat } from '../types'
import { getOpenAIFormats, OPENAI_MODELS, supportsComplexity, supportsExtendedQuality, validateOpenAISize } from './openai-options'

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined
}

function providerMessage(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  const entry = object(value)
  if (!entry) return undefined
  if (typeof entry.message === 'string') return entry.message
  return providerMessage(entry.error)
}

function imageBlob(encoded: unknown, format: OutputFormat): Blob {
  if (typeof encoded !== 'string' || !encoded) throw new Error('OpenAI returned an image without base64 data.')
  let decoded: string
  try {
    decoded = atob(encoded)
  } catch {
    throw new Error('OpenAI returned invalid base64 image data.')
  }
  const bytes = new Uint8Array(decoded.length)
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i)
  return new Blob([bytes], { type: format === 'svg' ? 'image/svg+xml' : `image/${format}` })
}

function validate(request: ImageRequest): void {
  const { model, mode, options: o, images, mask, markup } = request
  if (!OPENAI_MODELS.includes(model)) throw new Error(`Unsupported OpenAI model: ${model}`)
  if (mode !== 'generate' && mode !== 'edit') throw new Error('Unsupported image mode.')
  if (!request.prompt.trim()) throw new Error('A prompt is required.')
  if (!getOpenAIFormats(model, mode).includes(o.outputFormat)) throw new Error(`${o.outputFormat.toUpperCase()} output is not supported by this model and mode.`)
  if ((o.quality === 'xhigh' || o.quality === 'max') && !supportsExtendedQuality(model)) throw new Error('This model does not support the requested quality.')
  if (!supportsComplexity(model) && o.complexity !== 'high') throw new Error('This model does not support complexity settings.')
  if (!Number.isInteger(o.count) || o.count < 1 || o.count > 10) throw new Error('Image count must be between 1 and 10.')
  const sizeError = validateOpenAISize(o.size, o.outputFormat, o.frameCount, o.count)
  if (sizeError) throw new Error(sizeError)
  if (!Number.isInteger(o.compression) || o.compression < 0 || o.compression > 100) throw new Error('Compression must be between 0 and 100.')
  if (o.outputFormat !== 'jpeg' && o.outputFormat !== 'webp' && o.compression !== 100) throw new Error('Compression is only supported for JPEG and WebP.')
  if (o.background === 'transparent' && o.outputFormat !== 'png' && o.outputFormat !== 'webp') throw new Error('Transparent backgrounds require PNG or WebP.')
  if (o.stream && (o.count !== 1 || o.outputFormat === 'gif' || o.outputFormat === 'svg')) throw new Error('Streaming requires one non-GIF, non-SVG image.')
  if (o.stream && (!Number.isInteger(o.partialImages) || o.partialImages < 0 || o.partialImages > 3)) throw new Error('Partial image count must be between 0 and 3.')
  if (o.outputFormat === 'gif' && (!Number.isInteger(o.frameCount) || o.frameCount < 2 || o.frameCount > 16 || !Number.isInteger(o.frameDurationMs) || o.frameDurationMs < 20 || o.frameDurationMs > 2000)) throw new Error('GIF requires 2–16 frames with durations between 20 and 2000 ms.')
  if (mask && markup) throw new Error('Use either a mask or markup, not both.')
  if (markup && model === 'gpt-image-2') throw new Error('Markup is not supported by gpt-image-2.')
  if (mode === 'generate' && (images.length || mask || markup)) throw new Error('Images, masks and markup require edit mode.')
  if (mode === 'edit' && (images.length === 0 || images.length > 16)) throw new Error('Editing requires between 1 and 16 input images.')
  if (mode === 'edit' && images.some(image => !['image/png', 'image/jpeg', 'image/webp'].includes(image.type))) throw new Error('Edit images must be PNG, JPEG or WebP.')
  if ((mask && mask.type !== 'image/png') || (markup && markup.type !== 'image/png')) throw new Error('Mask and markup must be PNG images.')
  if (o.outputFormat === 'gif' && mask) throw new Error('GIF output does not support masks.')
}

function requestFields(request: ImageRequest): JsonObject {
  const { options: o } = request
  return {
    model: request.model, prompt: request.prompt, n: o.count, size: o.size,
    quality: o.quality, output_format: o.outputFormat, background: o.background, moderation: o.moderation,
    ...(supportsComplexity(request.model) ? { complexity: o.complexity } : {}),
    ...(o.outputFormat === 'jpeg' || o.outputFormat === 'webp' ? { output_compression: o.compression } : {}),
    ...(o.outputFormat === 'gif' ? { frame_count: o.frameCount, frame_duration_ms: o.frameDurationMs } : {}),
    ...(o.outputFormat === 'svg' ? { svg: { model: o.svgModel, reasoning: { effort: o.svgReasoningEffort } } } : {}),
    ...(o.stream ? { stream: true, partial_images: o.partialImages } : {}),
  }
}

async function readStream(response: Response, request: ImageRequest): Promise<ImageResponse> {
  if (!response.body) throw new Error('OpenAI returned an empty image stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let lineParts: string[] = []
  let afterCR = false
  let data: string[] = []
  let eventType = ''
  let usage: unknown
  const images: GeneratedImage[] = []
  const dispatch = () => {
    if (!data.length) { eventType = ''; return }
    const payload = data.join('\n')
    data = []
    if (payload === '[DONE]') { eventType = ''; return }
    let parsed: JsonObject | undefined
    try { parsed = object(JSON.parse(payload)) } catch { throw new Error('OpenAI returned malformed streaming data.') }
    if (!parsed) throw new Error('OpenAI returned malformed streaming data.')
    const type = typeof parsed.type === 'string' ? parsed.type : eventType
    eventType = ''
    if (type === 'error' || parsed.error) throw new Error(providerMessage(parsed.error ?? parsed) ?? 'OpenAI image stream failed.')
    if (type === 'image_generation.partial_image' || type === 'image_edit.partial_image') {
      const blob = imageBlob(parsed.b64_json, request.options.outputFormat)
      request.onPartial?.(blob)
    } else if (type === 'image_generation.completed' || type === 'image_edit.completed') {
      images.push({ blob: imageBlob(parsed.b64_json, request.options.outputFormat), ...(typeof parsed.revised_prompt === 'string' ? { revisedPrompt: parsed.revised_prompt } : {}) })
      if (parsed.usage !== undefined) usage = parsed.usage
    }
  }
  const line = (value: string) => {
    if (!value) { dispatch(); return }
    if (value.startsWith(':')) return
    const colon = value.indexOf(':')
    const field = colon < 0 ? value : value.slice(0, colon)
    let content = colon < 0 ? '' : value.slice(colon + 1)
    if (content.startsWith(' ')) content = content.slice(1)
    if (field === 'data') data.push(content)
    else if (field === 'event') eventType = content
  }
  try {
    while (true) {
      const chunk = await reader.read()
      const text = decoder.decode(chunk.value, { stream: !chunk.done })
      let start = 0
      for (let i = 0; i < text.length; i++) {
        if (afterCR) {
          afterCR = false
          if (text[i] === '\n') { start = i + 1; continue }
        }
        if (text[i] !== '\n' && text[i] !== '\r') continue
        lineParts.push(text.slice(start, i))
        line(lineParts.join(''))
        lineParts = []
        afterCR = text[i] === '\r'
        start = i + 1
      }
      if (start < text.length) lineParts.push(text.slice(start))
      if (chunk.done) break
    }
    if (lineParts.length) line(lineParts.join(''))
    dispatch()
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
  if (!images.length) throw new Error('OpenAI image stream ended without a completed image.')
  return { images, ...(usage !== undefined ? { usage } : {}) }
}

/** Calls OpenAI directly; credentials are sent only in the Authorization header. */
export async function generateOpenAI(request: ImageRequest): Promise<ImageResponse> {
  validate(request)
  const fields = requestFields(request)
  const headers: Record<string, string> = { Authorization: `Bearer ${request.apiKey}` }
  let body: BodyInit
  if (request.mode === 'generate') {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(fields)
  } else {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    for (const [index, image] of request.images.entries()) {
      const extension = image.type === 'image/jpeg' ? 'jpg' : image.type === 'image/webp' ? 'webp' : 'png'
      form.append('image[]', image, `image-${index}.${extension}`)
    }
    if (request.mask) form.append('mask', request.mask, 'mask.png')
    if (request.markup) form.append('markup', request.markup, 'markup.png')
    body = form
  }
  const response = await fetch(`https://api.openai.com/v1/images/${request.mode === 'generate' ? 'generations' : 'edits'}`, {
    method: 'POST', headers, body, signal: request.signal,
  })
  if (!response.ok) {
    const text = await response.text()
    let message: string | undefined
    try { message = providerMessage(JSON.parse(text)) } catch { message = text || undefined }
    throw new Error(message || `OpenAI request failed (HTTP ${response.status}).`)
  }
  if (request.options.stream) return readStream(response, request)
  let result: JsonObject | undefined
  try { result = object(await response.json()) } catch { throw new Error('OpenAI returned an invalid image response.') }
  if (!result || !Array.isArray(result.data) || !result.data.length) throw new Error('OpenAI returned no images.')
  const images = result.data.map((value: unknown) => {
    const image = object(value)
    return { blob: imageBlob(image?.b64_json, request.options.outputFormat), ...(typeof image?.revised_prompt === 'string' ? { revisedPrompt: image.revised_prompt } : {}) }
  })
  const usage = result.svg_usage !== undefined
    ? { ...object(result.usage), svg_usage: result.svg_usage }
    : result.usage
  return { images, ...(usage !== undefined ? { usage } : {}) }
}
