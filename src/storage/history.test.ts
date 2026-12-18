// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { ImageOptions, NewHistoryItem } from '../types'
import { clearHistory, deleteHistory, exportHistory, importHistory, listHistory, saveHistory } from './history'

const options: ImageOptions = {
  size: '1024x1024', quality: 'high', count: 1, outputFormat: 'png',
  background: 'transparent', moderation: 'auto', compression: 85,
  complexity: 'medium', frameCount: 4, frameDurationMs: 100,
  svgModel: 'model', svgReasoningEffort: 'high', stream: true,
  partialImages: 2, aspectRatio: '1:1', imageSize: '2K',
}

function item(prompt: string): NewHistoryItem {
  return { provider: 'openai', model: 'gpt-image-1', mode: 'edit', prompt,
    image: new Blob([new Uint8Array([0, 1, 127, 128, 255])], { type: 'image/png' }), options }
}

beforeEach(async () => { await clearHistory() })
afterEach(() => { vi.restoreAllMocks() })

describe('local image history', () => {
  it('stores image bytes and settings and lists newest first', async () => {
    const clock = vi.spyOn(Date, 'now')
    clock.mockReturnValueOnce(100).mockReturnValueOnce(200)
    const first = await saveHistory(item('first'))
    const second = await saveHistory(item('second'))
    const saved = await listHistory()
    expect(saved.map(entry => entry.id)).toEqual([second.id, first.id])
    expect(saved[0].options).toEqual(options)
    expect(saved[0].image.type).toBe('image/png')
    expect([...new Uint8Array(await saved[0].image.arrayBuffer())]).toEqual([0, 1, 127, 128, 255])
  })

  it('deletes only the selected entry and clears the remainder', async () => {
    const first = await saveHistory(item('first'))
    const second = await saveHistory(item('second'))
    await deleteHistory(first.id)
    expect((await listHistory()).map(entry => entry.id)).toEqual([second.id])
    await clearHistory()
    expect(await listHistory()).toEqual([])
  })

  it('round trips a portable backup without including extra key fields', async () => {
    const input = { ...item('saved'), apiKey: 'secret', options: { ...options, apiKey: 'secret' },
      usage: { input_tokens: 12, output_tokens: 34 }, estimatedCostUsd: 0.012 }
    const original = await saveHistory(input)
    const backup = await exportHistory()
    expect(backup.type).toBe('application/x-ndjson')
    expect(await backup.text()).not.toContain('secret')
    await clearHistory()
    expect(await importHistory(backup)).toBe(1)
    const [restored] = await listHistory()
    expect(restored).toMatchObject({ id: original.id, createdAt: original.createdAt, prompt: 'saved', options,
      usage: { input_tokens: 12, output_tokens: 34 }, estimatedCostUsd: 0.012 })
    expect(restored.image.type).toBe('image/png')
    expect([...new Uint8Array(await restored.image.arrayBuffer())]).toEqual([0, 1, 127, 128, 255])
    expect(restored).not.toHaveProperty('apiKey')
    expect(restored.options).not.toHaveProperty('apiKey')
  })

  it('imports version 1 JSON backups', async () => {
    await saveHistory(item('legacy'))
    const lines = (await (await exportHistory()).text()).trim().split('\n')
    const legacy = new Blob([JSON.stringify({ version: 1, items: lines.slice(1).map(line => JSON.parse(line)) })])
    await clearHistory()
    expect(await importHistory(legacy)).toBe(1)
    const [restored] = await listHistory()
    expect(restored.prompt).toBe('legacy')
    expect([...new Uint8Array(await restored.image.arrayBuffer())]).toEqual([0, 1, 127, 128, 255])
  })

  it('reads NDJSON across arbitrary byte and Unicode boundaries', async () => {
    await saveHistory(item('paint 🎨'))
    const bytes = new Uint8Array(await (await exportHistory()).arrayBuffer())
    const file = new Blob([bytes])
    file.stream = () => {
      let offset = 0
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          if (offset === bytes.length) { controller.close(); return }
          controller.enqueue(bytes.slice(offset, offset + 3))
          offset = Math.min(offset + 3, bytes.length)
        },
      })
    }
    await clearHistory()
    expect(await importHistory(file)).toBe(1)
    expect((await listHistory())[0].prompt).toBe('paint 🎨')
  })

  it('rejects a malformed later NDJSON entry atomically', async () => {
    await saveHistory(item('original'))
    const backup = await exportHistory()
    const invalid = new Blob([backup, '{}\n'])
    await expect(importHistory(invalid)).rejects.toThrow(/backup/i)
    expect((await listHistory()).map(entry => entry.prompt)).toEqual(['original'])
  })

  it('imports colliding entries under fresh ids without overwriting originals', async () => {
    const original = await saveHistory(item('original'))
    const backup = await exportHistory()
    expect(await importHistory(backup)).toBe(1)
    const entries = await listHistory()
    expect(entries).toHaveLength(2)
    expect(new Set(entries.map(entry => entry.id)).size).toBe(2)
    expect(entries.find(entry => entry.id === original.id)?.prompt).toBe('original')
  })

  it('rejects malformed and unsupported backups without modifying history', async () => {
    await saveHistory(item('keep'))
    for (const text of ['not json', '{}', '{"version":999,"items":[]}', '{"version":1,"items":[{}]}']) {
      await expect(importHistory(new Blob([text]))).rejects.toThrow(/backup/i)
    }
    expect((await listHistory()).map(entry => entry.prompt)).toEqual(['keep'])
  })
})
