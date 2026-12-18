import type { ImageRequest, ImageResponse } from '../types'

export const GEMINI_MODELS: readonly string[] = [
  'gemini-nano-banana-3',
  'gemini-nano-banana-2.1',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
  'gemini-3-pro-image',
  'gemini-2.5-flash-image',
]
export const DEFAULT_GEMINI_MODEL = 'gemini-nano-banana-3'

const standardRatios: Record<string, true> = { '1:1': true, '2:3': true, '3:2': true, '3:4': true, '4:3': true, '4:5': true, '5:4': true, '9:16': true, '16:9': true, '21:9': true }
const wideRatios: Record<string, true> = { '1:4': true, '4:1': true, '1:8': true, '8:1': true }

type ImagePart = {
  inlineData: { mimeType: string; data: string }
  imageMetadata?: { referenceType: 'BASE_IMAGE' | 'MASK' }
}

type GeminiResponse = {
  candidates?: { finishReason?: string; content?: { parts?: { thought?: boolean; text?: string; inlineData?: { mimeType?: string; data?: string } }[] } }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: unknown
  error?: { message?: string }
}

async function imagePart(blob: Blob): Promise<ImagePart> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  // Avoid spreading a large image into a function call (which can exhaust the stack).
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return { inlineData: { mimeType: blob.type, data: btoa(binary) } }
}

export async function generateGemini(request: ImageRequest): Promise<ImageResponse> {
  const { model, options, images, mask, markup, markedImage, signal } = request
  if (!GEMINI_MODELS.includes(model)) throw new Error('Unsupported Gemini image model')
  if (!request.apiKey.trim()) throw new Error('A Gemini API key is required')
  if (!request.prompt.trim()) throw new Error('A prompt is required')
  if (options.count !== 1) throw new Error('Gemini image generation supports a count of 1 per request')
  if (request.mode === 'edit' && !images.length) throw new Error('Editing requires a source image')
  if ((mask || markup || markedImage) && (request.mode !== 'edit' || !images.length)) {
    throw new Error('Edit layers require a source image in edit mode')
  }
  if (mask && (markup || markedImage)) throw new Error('Mask and markup cannot be used together')
  if (mask && model !== DEFAULT_GEMINI_MODEL) throw new Error('Hard mask editing requires Gemini Nano Banana 3')
  if (mask && mask.type !== 'image/png') throw new Error('The hard mask must be a PNG image')
  if (markup && !markedImage) throw new Error('Markup requires a composited marked image')
  if (images.some((blob) => !blob.type.startsWith('image/')) || (markedImage && !markedImage.type.startsWith('image/'))) {
    throw new Error('Source and reference files must have an image MIME type')
  }
  const supportsWide = ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'gemini-3.1-flash-image'].includes(model)
  const ratio = options.aspectRatio
  if (ratio && ratio !== 'auto' && !Object.prototype.hasOwnProperty.call(standardRatios, ratio) && !(supportsWide && Object.prototype.hasOwnProperty.call(wideRatios, ratio))) {
    throw new Error('Unsupported aspect ratio for this Gemini model')
  }
  if (!['1K', '2K', '4K', '8K'].includes(options.imageSize) ||
      (options.imageSize === '8K' && model !== DEFAULT_GEMINI_MODEL) ||
      (['gemini-2.5-flash-image', 'gemini-3.1-flash-lite-image'].includes(model) && options.imageSize !== '1K')) {
    throw new Error('Unsupported image size for this Gemini model')
  }
  signal?.throwIfAborted()
  if (images.length + (mask ? 1 : 0) > 14) throw new Error('Gemini accepts at most 14 input images')
  if (mask) {
    const header = new Uint8Array(await mask.slice(0, 24).arrayBuffer())
    const signature = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
    if (header.length < 24 || signature.some((byte, index) => header[index] !== byte)) {
      throw new Error('Hard mask must be a valid PNG with an IHDR header')
    }
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
    const width = view.getUint32(16)
    const height = view.getUint32(20)
    const area = width * height
    if (area < 512 * 512 || area > 2048 * 2048 || Math.max(width, height) > 8 * Math.min(width, height)) {
      throw new Error('Hard mask dimensions must have an area between 512×512 and 2048×2048 pixels and an aspect ratio at most 8:1')
    }
  }
  const imageConfig: { aspectRatio?: string; imageSize?: string } = {}
  if (ratio && ratio !== 'auto') imageConfig.aspectRatio = ratio
  if (model !== 'gemini-2.5-flash-image') imageConfig.imageSize = options.imageSize

  const inputs: { blob: Blob; part: ImagePart }[] = []
  for (let index = 0; index < images.length; index++) {
    const blob = index === 0 && markedImage ? markedImage : images[index]
    const part: ImagePart = { inlineData: { mimeType: blob.type, data: '' } }
    if (index === 0 && mask) part.imageMetadata = { referenceType: 'BASE_IMAGE' }
    inputs.push({ blob, part })
    if (index === 0 && mask) {
      inputs.push({ blob: mask, part: { inlineData: { mimeType: mask.type, data: '' }, imageMetadata: { referenceType: 'MASK' } } })
    }
  }
  const body = {
    contents: [{ parts: [{ text: request.prompt }, ...inputs.map(({ part }) => part)] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], ...(!mask && { imageConfig }) },
  }
  // JSON's non-image bytes plus exact base64 lengths determine the UTF-8 payload size.
  const overhead = new TextEncoder().encode(JSON.stringify(body)).byteLength
  const payloadSize = inputs.reduce((total, { blob }) => total + 4 * Math.ceil(blob.size / 3), overhead)
  if (payloadSize > 20_000_000) throw new Error('Gemini inline request exceeds the 20 MB limit')
  for (const { blob, part } of inputs) {
    part.inlineData.data = (await imagePart(blob)).inlineData.data
  }
  signal?.throwIfAborted()
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': request.apiKey },
    body: JSON.stringify(body),
    signal,
  })
  const responseText = await response.text()
  let data: GeminiResponse
  try {
    data = JSON.parse(responseText) as GeminiResponse
  } catch {
    if (!response.ok) throw new Error(`Gemini API request failed (${response.status})`)
    throw new Error('Gemini returned an invalid response')
  }
  if (!response.ok) throw new Error(data.error?.message || `Gemini API request failed (${response.status})`)
  const output: ImageResponse['images'] = []
  for (const candidate of data.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      const inline = part.inlineData
      if (part.thought || !inline?.data || !inline.mimeType?.startsWith('image/')) continue
      const binary = atob(inline.data)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      output.push({ blob: new Blob([bytes], { type: inline.mimeType }) })
    }
  }
  if (!output.length) {
    const details = [
      data.promptFeedback?.blockReason,
      ...(data.candidates ?? []).flatMap((candidate) => [
        candidate.finishReason,
        ...(candidate.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text),
      ]),
    ].filter(Boolean)
    throw new Error(`Gemini returned no image${details.length ? `: ${details.join(' — ')}` : ''}`)
  }
  return { images: output, usage: data.usageMetadata }
}
