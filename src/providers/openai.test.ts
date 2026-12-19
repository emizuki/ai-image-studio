import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageRequest } from '../types'
import { generateOpenAI } from './openai'
import { getOpenAIFormats, validateOpenAISize } from './openai-options'

function request(overrides: Partial<ImageRequest> = {}): ImageRequest {
  return {
    apiKey: 'test-key', model: 'gpt-image-2.6-flare', prompt: 'A blue bird', mode: 'generate', images: [],
    options: { size: '1024x1024', quality: 'high', count: 1, outputFormat: 'png', background: 'auto', moderation: 'auto', compression: 100, complexity: 'high', frameCount: 9, frameDurationMs: 200, svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'high', stream: false, partialImages: 2, aspectRatio: '1:1', imageSize: '1K' },
    ...overrides,
  }
}
function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
afterEach(() => vi.unstubAllGlobals())

describe('OpenAI image provider', () => {
  it('sends generation parameters and decodes all returned images', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ created: 1, data: [{ b64_json: 'SGk=', revised_prompt: 'blue' }, { b64_json: 'AAEC' }], usage: { total_tokens: 4 } }))
    vi.stubGlobal('fetch', fetcher)
    const signal = new AbortController().signal
    const result = await generateOpenAI(request({ signal, options: { ...request().options, count: 2, outputFormat: 'webp', compression: 70 } }))
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/images/generations')
    expect(init.headers.Authorization).toBe('Bearer test-key')
    expect(init.signal).toBe(signal)
    expect(JSON.parse(init.body)).toMatchObject({ model: 'gpt-image-2.6-flare', prompt: 'A blue bird', n: 2, output_format: 'webp', output_compression: 70, complexity: 'high' })
    expect(result.images.map(image => image.blob.type)).toEqual(['image/webp', 'image/webp'])
    expect(await result.images[0].blob.text()).toBe('Hi')
    expect(new Uint8Array(await result.images[1].blob.arrayBuffer())).toEqual(new Uint8Array([0, 1, 2]))
    expect(result.images[0].revisedPrompt).toBe('blue')
    expect(result.usage).toEqual({ total_tokens: 4 })
  })

  it('uploads source, references and a PNG mask through multipart edits', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ data: [{ b64_json: 'YQ==' }] }))
    vi.stubGlobal('fetch', fetcher)
    const source = new Blob(['source'], { type: 'image/png' })
    const reference = new Blob(['reference'], { type: 'image/jpeg' })
    const mask = new Blob(['mask'], { type: 'image/png' })
    await generateOpenAI(request({ mode: 'edit', images: [source, reference], mask }))
    const [url, init] = fetcher.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/images/edits')
    expect(init.headers['Content-Type']).toBeUndefined()
    const form = init.body as FormData
    const images = form.getAll('image[]') as File[]
    expect(await Promise.all(images.map(image => image.text()))).toEqual(['source', 'reference'])
    expect(await (form.get('mask') as File).text()).toBe('mask')
    expect(form.get('markup')).toBeNull()
  })

  it('sends markup separately and rejects simultaneous mask and markup', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ data: [{ b64_json: 'YQ==' }] }))
    vi.stubGlobal('fetch', fetcher)
    const image = new Blob(['image'], { type: 'image/png' })
    const markup = new Blob(['ink'], { type: 'image/png' })
    await generateOpenAI(request({ mode: 'edit', images: [image], markup }))
    expect(await (fetcher.mock.calls[0][1].body.get('markup') as File).text()).toBe('ink')
    await expect(generateOpenAI(request({ mode: 'edit', images: [image], mask: image, markup }))).rejects.toThrow(/mask.*markup|markup.*mask/i)
  })

  it('rejects retired and unknown image models before sending requests', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    for (const model of ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2', 'gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini', 'unknown']) {
      expect(getOpenAIFormats(model, 'generate')).toEqual([])
      await expect(generateOpenAI(request({ model }))).rejects.toThrow(/unsupported openai model/i)
    }
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('supports all qualities and complexity levels on both models', async () => {
    const fetcher = vi.fn().mockImplementation(async () => response({ data: [{ b64_json: 'YQ==' }] }))
    vi.stubGlobal('fetch', fetcher)
    for (const model of ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst']) {
      expect(getOpenAIFormats(model, 'generate')).toEqual(['png', 'jpeg', 'webp', 'gif', 'svg'])
      expect(getOpenAIFormats(model, 'edit')).toEqual(['png', 'jpeg', 'webp', 'gif'])
      for (const quality of ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
        for (const complexity of ['low', 'medium', 'high'] as const) {
          await generateOpenAI(request({ model, options: { ...request().options, quality, complexity } }))
          expect(JSON.parse(fetcher.mock.lastCall![1].body)).toMatchObject({ model, quality, complexity })
        }
      }
    }
  })

  it('rejects incompatible streaming choices', async () => {
    const base = request()
    await expect(generateOpenAI(request({ options: { ...base.options, outputFormat: 'gif', stream: true } }))).rejects.toThrow(/stream/i)
  })

  it('rejects invalid custom dimensions before sending requests', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const base = request()
    for (const size of ['4000x1024', '1025x1024', '3072x512', '512x512']) {
      await expect(generateOpenAI(request({ options: { ...base.options, size } }))).rejects.toThrow()
    }
    expect(fetcher).not.toHaveBeenCalled()
    expect(validateOpenAISize('auto', 'png', 9, 1)).toBeNull()
    expect(validateOpenAISize('2048x2048', 'gif', 9, 1)).toBeNull()
    expect(validateOpenAISize('4000x1024', 'png', 9, 1)).toMatch(/3840/)
    expect(validateOpenAISize('1025x1024', 'png', 9, 1)).toMatch(/multiples/)
    expect(validateOpenAISize('3072x512', 'png', 9, 1)).toMatch(/ratio/i)
    expect(validateOpenAISize('512x512', 'png', 9, 1)).toMatch(/655,360/)
  })

  it('validates GIF sheet dimensions and total request pixels', () => {
    expect(validateOpenAISize('512x512', 'gif', 9, 1)).toBeNull()
    expect(validateOpenAISize('512x512', 'gif', 16, 1)).toBeNull()
    expect(validateOpenAISize('1008x1008', 'gif', 16, 1)).toMatch(/frames.*sheet/i)
    expect(validateOpenAISize('512x512', 'gif', 16, 5)).toMatch(/pixel budget/i)
    expect(validateOpenAISize('512x512', 'gif', 1, 1)).toMatch(/frame/i)
  })

  it('serializes GIF and SVG options without inventing output MIME', async () => {
    const fetcher = vi.fn().mockImplementation(async () => response({ data: [{ b64_json: 'PHN2Zy8+' }], usage: { output_tokens: 4 }, svg_usage: { input_tokens: 2, output_tokens: 3 } }))
    vi.stubGlobal('fetch', fetcher)
    const base = request()
    const svg = await generateOpenAI(request({ options: { ...base.options, outputFormat: 'svg' } }))
    expect(JSON.parse(fetcher.mock.calls[0][1].body).svg).toEqual({ model: 'gpt-6.1-sol', reasoning: { effort: 'high' } })
    expect(svg.images[0].blob.type).toBe('image/svg+xml')
    expect(svg.usage).toEqual({ output_tokens: 4, svg_usage: { input_tokens: 2, output_tokens: 3 } })
    await generateOpenAI(request({ options: { ...base.options, outputFormat: 'gif', frameCount: 4, frameDurationMs: 300 } }))
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ frame_count: 4, frame_duration_ms: 300 })
  })

  it('propagates provider and malformed response errors', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ error: { message: 'Invalid API key' } }, 401)).mockResolvedValueOnce(response({ data: [] }))
    vi.stubGlobal('fetch', fetcher)
    await expect(generateOpenAI(request())).rejects.toThrow(/Invalid API key/)
    await expect(generateOpenAI(request())).rejects.toThrow(/image/i)
  })

  it('parses fragmented SSE, CRLF, partials and the final image', async () => {
    const encoded = new TextEncoder().encode(': keepalive\r\n\r\nevent: image_generation.partial_image\r\ndata: {"type":"image_generation.partial_image","b64_json":"cA=="}\r\n\r\ndata: {"type":"image_generation.completed","b64_json":"ZmluYWw=","usage":{"total_tokens":3}}\r\n\r\ndata: [DONE]\r\n\r\n')
    const stream = new ReadableStream<Uint8Array>({ start(controller) { for (let i = 0; i < encoded.length; i += 7) controller.enqueue(encoded.slice(i, i + 7)); controller.close() } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })))
    const onPartial = vi.fn()
    const result = await generateOpenAI(request({ onPartial, options: { ...request().options, stream: true } }))
    expect(await onPartial.mock.calls[0][0].text()).toBe('p')
    expect(await result.images[0].blob.text()).toBe('final')
    expect(result.usage).toEqual({ total_tokens: 3 })
  })

  it('decodes a large SSE image line split across tiny chunks', async () => {
    const raw = 'x'.repeat(120_000)
    const payload = `data: ${JSON.stringify({ type: 'image_generation.completed', b64_json: btoa(raw) })}\r\n\r\n`
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < payload.length; i += 13) controller.enqueue(encoder.encode(payload.slice(i, i + 13)))
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)))
    const result = await generateOpenAI(request({ options: { ...request().options, stream: true } }))
    expect(await result.images[0].blob.text()).toBe(raw)
  })

  it('rejects streamed provider errors and streams without completed images', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('data: {"type":"error","error":{"message":"policy blocked"}}\n\n')).mockResolvedValueOnce(new Response('data: [DONE]\n\n'))
    vi.stubGlobal('fetch', fetcher)
    const req = request({ options: { ...request().options, stream: true } })
    await expect(generateOpenAI(req)).rejects.toThrow(/policy blocked/)
    await expect(generateOpenAI(req)).rejects.toThrow(/image/i)
  })
})
