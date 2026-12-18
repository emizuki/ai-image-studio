import type { HistoryItem, ImageOptions, NewHistoryItem } from '../types'

const databaseName = 'ai-image-studio-history'
const storeName = 'images'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    let blocked = false
    request.onupgradeneeded = () => { request.result.createObjectStore(storeName, { keyPath: 'id' }) }
    request.onerror = () => reject(request.error ?? new Error('Unable to open image history'))
    request.onblocked = () => { blocked = true; reject(new Error('Image history database is blocked')) }
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
  })
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, setResult: (value: T) => void) => void): Promise<T> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    let result: T
    let tx: IDBTransaction
    try {
      tx = db.transaction(storeName, mode)
      tx.oncomplete = () => { db.close(); resolve(result) }
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error('Image history transaction aborted')) }
      tx.onerror = () => { /* The abort event carries the transaction error. */ }
      action(tx.objectStore(storeName), value => { result = value })
    } catch (error) {
      db.close()
      reject(error)
    }
  })
}

// Select fields explicitly so credentials or other transient UI state cannot enter history.
function copyOptions(options: ImageOptions): ImageOptions {
  return {
    size: options.size, quality: options.quality, count: options.count,
    outputFormat: options.outputFormat, background: options.background,
    moderation: options.moderation, compression: options.compression,
    complexity: options.complexity, frameCount: options.frameCount,
    frameDurationMs: options.frameDurationMs, svgModel: options.svgModel,
    svgReasoningEffort: options.svgReasoningEffort, stream: options.stream,
    partialImages: options.partialImages, aspectRatio: options.aspectRatio,
    imageSize: options.imageSize,
  }
}

export async function saveHistory(item: NewHistoryItem): Promise<HistoryItem> {
  const saved: HistoryItem = {
    id: crypto.randomUUID(), createdAt: Date.now(), provider: item.provider,
    model: item.model, mode: item.mode, prompt: item.prompt, image: item.image,
    options: copyOptions(item.options),
    ...(item.usage !== undefined ? { usage: item.usage } : {}),
    ...(item.estimatedCostUsd !== undefined ? { estimatedCostUsd: item.estimatedCostUsd } : {}),
  }
  await transaction<void>('readwrite', store => { store.add(saved) })
  return saved
}

export async function listHistory(): Promise<HistoryItem[]> {
  const items = await transaction<HistoryItem[]>('readonly', (store, setResult) => {
    const request = store.getAll()
    request.onsuccess = () => setResult(request.result as HistoryItem[])
  })
  return items.sort((a, b) => b.createdAt - a.createdAt)
}

export async function deleteHistory(id: string): Promise<void> {
  await transaction<void>('readwrite', store => { store.delete(id) })
}

export async function clearHistory(): Promise<void> {
  await transaction<void>('readwrite', store => { store.clear() })
}

type BackupItem = Omit<HistoryItem, 'image'> & { image: { type: string; base64: string } }

function encode(bytes: Uint8Array): string {
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 0x8000)))
  }
  return btoa(chunks.join(''))
}

export async function exportHistory(): Promise<Blob> {
  const items = await listHistory()
  const parts: BlobPart[] = [new Blob(['{"version":2}\n'])]
  for (const item of items) {
    const entry: BackupItem = {
      id: item.id, createdAt: item.createdAt, provider: item.provider, model: item.model,
      mode: item.mode, prompt: item.prompt, options: copyOptions(item.options),
      ...(item.usage !== undefined ? { usage: item.usage } : {}),
      ...(item.estimatedCostUsd !== undefined ? { estimatedCostUsd: item.estimatedCostUsd } : {}),
      image: { type: item.image.type, base64: encode(new Uint8Array(await item.image.arrayBuffer())) },
    }
    parts.push(new Blob([JSON.stringify(entry), '\n']))
  }
  return new Blob(parts, { type: 'application/x-ndjson' })
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validOptions(value: unknown): value is ImageOptions {
  if (!record(value)) return false
  const stringFields = ['size', 'svgModel', 'svgReasoningEffort', 'aspectRatio']
  const numberFields = ['count', 'compression', 'frameCount', 'frameDurationMs', 'partialImages']
  return stringFields.every(key => typeof value[key] === 'string') &&
    numberFields.every(key => typeof value[key] === 'number' && Number.isFinite(value[key])) &&
    typeof value.stream === 'boolean' &&
    ['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value.quality as string) &&
    ['png', 'jpeg', 'webp', 'gif', 'svg'].includes(value.outputFormat as string) &&
    ['auto', 'opaque', 'transparent'].includes(value.background as string) &&
    ['auto', 'low'].includes(value.moderation as string) &&
    ['low', 'medium', 'high'].includes(value.complexity as string) &&
    ['1K', '2K', '4K', '8K'].includes(value.imageSize as string)
}

function parseItem(value: unknown): HistoryItem {
  if (!record(value) || typeof value.id !== 'string' || !value.id ||
    typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt) ||
    (value.provider !== 'openai' && value.provider !== 'gemini') ||
    (value.mode !== 'generate' && value.mode !== 'edit') ||
    typeof value.model !== 'string' || typeof value.prompt !== 'string' ||
    (value.estimatedCostUsd !== undefined && (typeof value.estimatedCostUsd !== 'number' || !Number.isFinite(value.estimatedCostUsd))) ||
    !validOptions(value.options) || !record(value.image) ||
    typeof value.image.type !== 'string' || typeof value.image.base64 !== 'string' ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value.image.base64)) {
    throw new Error('Malformed image history backup entry')
  }
  let binary: string
  try { binary = atob(value.image.base64) } catch { throw new Error('Malformed image history backup image') }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return {
    id: value.id, createdAt: value.createdAt, provider: value.provider, model: value.model,
    mode: value.mode, prompt: value.prompt, options: copyOptions(value.options),
    ...(value.usage !== undefined ? { usage: value.usage } : {}),
    ...(typeof value.estimatedCostUsd === 'number' ? { estimatedCostUsd: value.estimatedCostUsd } : {}),
    image: new Blob([bytes], { type: value.image.type }),
  }
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text) } catch { throw new Error('Malformed image history backup') }
}

async function readBackup(file: Blob): Promise<HistoryItem[]> {
  const reader = file.stream().getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const items: HistoryItem[] = []
  const legacyParts: string[] = []
  let pending = ''
  const state: { format: 'unknown' | 'ndjson' | 'legacy' } = { format: 'unknown' }

  function consume(text: string) {
    if (state.format === 'legacy') {
      legacyParts.push(text)
      return
    }
    pending += text
    let newline = pending.indexOf('\n')
    while (newline !== -1) {
      const line = pending.slice(0, newline)
      pending = pending.slice(newline + 1)
      if (state.format === 'unknown') {
        let header: unknown
        try { header = JSON.parse(line) } catch { /* A version 1 document may span lines. */ }
        if (record(header) && header.version === 2 && !('items' in header)) {
          state.format = 'ndjson'
        } else {
          state.format = 'legacy'
          legacyParts.push(line, '\n', pending)
          pending = ''
          return
        }
      } else {
        items.push(parseItem(parseJson(line)))
      }
      newline = pending.indexOf('\n')
    }
  }

  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      consume(decoder.decode(chunk.value, { stream: true }))
    }
    consume(decoder.decode())
    if (state.format === 'ndjson') {
      if (pending) items.push(parseItem(parseJson(pending)))
      return items
    }
    const data = parseJson(legacyParts.join('') + pending)
    if (!record(data) || !Array.isArray(data.items)) throw new Error('Malformed image history backup')
    if (data.version !== 1) throw new Error('Unsupported image history backup version')
    return data.items.map(parseItem)
  } catch (error) {
    if (error instanceof TypeError) throw new Error('Malformed image history backup')
    throw error
  } finally {
    reader.releaseLock()
  }
}

export async function importHistory(file: Blob): Promise<number> {
  const items = await readBackup(file)
  await transaction<void>('readwrite', store => {
    const request = store.getAllKeys()
    request.onsuccess = () => {
      const ids = new Set(request.result)
      for (const item of items) {
        while (ids.has(item.id)) item.id = crypto.randomUUID()
        ids.add(item.id)
        store.add(item)
      }
    }
  })
  return items.length
}
