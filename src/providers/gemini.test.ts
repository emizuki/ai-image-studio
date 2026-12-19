import { deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ImageRequest } from '../types'
import { DEFAULT_GEMINI_MODEL, generateGemini } from './gemini'

const image = (value: string, type = 'image/png') => new Blob([value], { type })

// Produce a valid 1-bit grayscale PNG, including checksums and image data.
function png(width = 512, height = 512) {
  const chunk = (name: string, data: Uint8Array) => {
    const bytes = new Uint8Array(data.length + 12)
    const view = new DataView(bytes.buffer)
    view.setUint32(0, data.length)
    bytes.set([...name].map((c) => c.charCodeAt(0)), 4)
    bytes.set(data, 8)
    let crc = 0xffffffff
    for (const byte of bytes.subarray(4, data.length + 8)) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
    view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0)
    return bytes
  }
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 1
  const pixels = new Uint8Array((Math.ceil(width / 8) + 1) * height)
  // White pixel ensures this is a valid nonempty editable mask.
  pixels[1] = 128
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(pixels))), chunk('IEND', new Uint8Array()),
  ], { type: 'image/png' })
}
const request = (overrides: Partial<ImageRequest> = {}): ImageRequest => ({
  apiKey: 'test-key', model: DEFAULT_GEMINI_MODEL, prompt: 'Paint a tree', mode: 'generate', images: [],
  options: { size: 'auto', quality: 'auto', count: 1, outputFormat: 'png', background: 'auto', moderation: 'auto', compression: 100, complexity: 'medium', frameCount: 1, frameDurationMs: 100, svgModel: '', svgReasoningEffort: '', stream: false, partialImages: 0, aspectRatio: '16:9', imageSize: '2K' },
  ...overrides,
})
const success = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'b3V0' } }] } }], usageMetadata: { totalTokenCount: 4 } }), { status: 200 })
const bodyOf = (fetchMock: Mock) => JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
afterEach(() => vi.unstubAllGlobals())

describe('generateGemini', () => {
  it('sends text and generation configuration to the official endpoint with header authentication', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    const result = await generateGemini(request())
    expect(fetchMock.mock.calls[0][0]).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`)
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'test-key' })
    expect(bodyOf(fetchMock)).toEqual({ contents: [{ parts: [{ text: 'Paint a tree' }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: '2K' } } })
    expect(await result.images[0].blob.text()).toBe('out')
    expect(result.usage).toEqual({ totalTokenCount: 4 })
  })

  it('encodes source and reference images as separate inline parts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    await generateGemini(request({ mode: 'edit', images: [image('source', 'image/jpeg'), image('ref')] }))
    expect(bodyOf(fetchMock).contents[0].parts).toEqual([
      { text: 'Paint a tree' }, { inlineData: { mimeType: 'image/jpeg', data: 'c291cmNl' } }, { inlineData: { mimeType: 'image/png', data: 'cmVm' } },
    ])
  })

  it('sends the editor’s white-edit/black-preserve binary PNG unchanged with native reference roles', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    const mask = png()
    await generateGemini(request({ mode: 'edit', images: [image('base'), image('ref')], mask }))
    const parts = bodyOf(fetchMock).contents[0].parts
    expect(parts[0]).toEqual({ text: 'Paint a tree' })
    expect(parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: 'YmFzZQ==' }, imageMetadata: { referenceType: 'BASE_IMAGE' } })
    expect(parts[2].imageMetadata).toEqual({ referenceType: 'MASK' })
    expect(parts[2].inlineData.mimeType).toBe('image/png')
    expect(Uint8Array.from(atob(parts[2].inlineData.data), (c) => c.charCodeAt(0))).toEqual(new Uint8Array(await mask.arrayBuffer()))
    expect(parts[3]).toEqual({ inlineData: { mimeType: 'image/png', data: 'cmVm' } })
  })

  it('omits output dimensions for native hard-mask edits', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    await generateGemini(request({ mode: 'edit', images: [image('base')], mask: png() }))
    expect(bodyOf(fetchMock).generationConfig).toEqual({ responseModalities: ['TEXT', 'IMAGE'] })
  })

  it.each(['1K', '4K', '8K'] as const)('ignores the selected %s resolution for a native hard mask', async imageSize => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    const base = request({ mode: 'edit', images: [image('base')], mask: png() })
    await generateGemini({ ...base, options: { ...base.options, imageSize } })
    expect(bodyOf(fetchMock).generationConfig).toEqual({ responseModalities: ['TEXT', 'IMAGE'] })
  })

  it.each([[511, 512], [2049, 2049], [4096, 256]])('rejects mask dimensions %s by %s before sending', async (width, height) => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await expect(generateGemini(request({ mode: 'edit', images: [image('base')], mask: png(width, height) }))).rejects.toThrow(/mask.*(?:dimension|resolution|aspect)/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects a PNG mask with an invalid header', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await expect(generateGemini(request({ mode: 'edit', images: [image('base')], mask: image('not png') }))).rejects.toThrow(/mask.*png/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses the composited marked image instead of the original and overlay', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    await generateGemini(request({ mode: 'edit', images: [image('base'), image('ref')], markup: image('overlay'), markedImage: image('marked') }))
    expect(bodyOf(fetchMock).contents[0].parts).toEqual([
      { text: 'Paint a tree' }, { inlineData: { mimeType: 'image/png', data: 'bWFya2Vk' } }, { inlineData: { mimeType: 'image/png', data: 'cmVm' } },
    ])
  })

  it('uses markedImage even when no separate markup blob exists', async () => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    await generateGemini(request({ mode: 'edit', images: [image('base')], markedImage: image('marked') }))
    expect(bodyOf(fetchMock).contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: 'bWFya2Vk' } })
  })

  it('rejects more than 14 inputs and oversized inline payloads before sending', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await expect(generateGemini(request({ images: Array.from({ length: 15 }, () => image('x')) }))).rejects.toThrow(/14/)
    const large = new Blob([new Uint8Array(15_000_001)], { type: 'image/png' })
    await expect(generateGemini(request({ images: [large] }))).rejects.toThrow(/20 MB/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects incompatible and incomplete edit layers before sending', async () => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    const edit = { mode: 'edit' as const, images: [image('base')] }
    await expect(generateGemini(request({ ...edit, mask: image('mask'), markup: image('overlay'), markedImage: image('marked') }))).rejects.toThrow(/mask.*markup/i)
    await expect(generateGemini(request({ ...edit, markup: image('overlay') }))).rejects.toThrow(/marked image/i)
    await expect(generateGemini(request({ ...edit, mask: image('mask', 'image/jpeg') }))).rejects.toThrow(/png/i)
    await expect(generateGemini(request({ mode: 'edit' }))).rejects.toThrow(/source image/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    'gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image',
    'gemini-3-pro-image', 'gemini-2.5-flash-image',
  ])('rejects removed model %s', async (model) => {
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock)
    await expect(generateGemini(request({ model }))).rejects.toThrow(/unsupported.*model/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unsupported size, ratio and count options', async () => {
    const base = request()
    await expect(generateGemini({ ...base, options: { ...base.options, imageSize: '16K' as ImageRequest['options']['imageSize'] } })).rejects.toThrow(/image size/i)
    await expect(generateGemini({ ...base, options: { ...base.options, aspectRatio: '7:9' } })).rejects.toThrow(/aspect ratio/i)
    await expect(generateGemini({ ...base, options: { ...base.options, count: 2 } })).rejects.toThrow(/count/i)
  })

  it.each(['1:4', '4:1', '1:8', '8:1'])('sends wide aspect ratio %s', async (aspectRatio) => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    const base = request()
    await generateGemini({ ...base, options: { ...base.options, aspectRatio } })
    expect(bodyOf(fetchMock).generationConfig.imageConfig).toEqual({ aspectRatio, imageSize: '2K' })
  })

  it.each(['1K', '2K', '4K', '8K'] as const)('sends image size %s', async (imageSize) => {
    const fetchMock = vi.fn().mockResolvedValue(success()); vi.stubGlobal('fetch', fetchMock)
    const base = request()
    await generateGemini({ ...base, options: { ...base.options, imageSize, aspectRatio: 'auto' } })
    expect(bodyOf(fetchMock).generationConfig.imageConfig).toEqual({ imageSize })
  })

  it('returns all non-thought image parts with their actual MIME types', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [
      { content: { parts: [{ thought: true, inlineData: { mimeType: 'image/png', data: 'aGlkZGVu' } }, { text: 'note' }, { inlineData: { mimeType: 'image/jpeg', data: 'b25l' } }] } },
      { content: { parts: [{ inlineData: { mimeType: 'image/webp', data: 'dHdv' } }] } },
    ] }), { status: 200 })))
    const result = await generateGemini(request())
    expect(result.images.map(({ blob }) => blob.type)).toEqual(['image/jpeg', 'image/webp'])
    expect(await Promise.all(result.images.map(({ blob }) => blob.text()))).toEqual(['one', 'two'])
  })

  it('reports API errors and a response without images', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 })).mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [] }), { status: 200 })))
    await expect(generateGemini(request())).rejects.toThrow('Quota exceeded')
    await expect(generateGemini(request())).rejects.toThrow(/no image/i)
  })

  it('reports the provider block reason, finish reason, and non-thought explanation when no image is returned', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      promptFeedback: { blockReason: 'SAFETY' },
      candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [{ thought: true, text: 'private thought' }, { text: 'Cannot create this image.' }] } }],
    }), { status: 200 })))
    await expect(generateGemini(request())).rejects.toThrow(/SAFETY.*IMAGE_SAFETY.*Cannot create this image/s)
  })

  it('reports the status when an API error is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Service unavailable', { status: 503 })))
    await expect(generateGemini(request())).rejects.toThrow(/503/)
  })

  it('passes cancellation through to fetch', async () => {
    const controller = new AbortController()
    const abort = new DOMException('Aborted', 'AbortError')
    const fetchMock = vi.fn().mockRejectedValue(abort); vi.stubGlobal('fetch', fetchMock)
    await expect(generateGemini(request({ signal: controller.signal }))).rejects.toBe(abort)
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal)
  })
})
