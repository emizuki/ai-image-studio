import { useCallback, useEffect, useState } from 'react'
import type { HistoryItem, NewHistoryItem } from '../types'
import { clearHistory, deleteHistory, importHistory, listHistory, saveHistory } from './history'

export interface ImageHistory {
  history: HistoryItem[]
  unsaved: HistoryItem[]
  storageError: string
  setStorageError: (message: string) => void
  refresh: () => Promise<void>
  saveResults: (entries: NewHistoryItem[]) => Promise<{ resultIds: string[]; unsavedCount: number }>
  remove: (id: string) => Promise<void>
  clear: () => Promise<void>
  restore: (file: File) => Promise<number>
  contains: (id: string | null) => boolean
}

export function useImageHistory(): ImageHistory {
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [unsaved, setUnsaved] = useState<HistoryItem[]>([])
  const [storageError, setStorageError] = useState('')

  useEffect(() => {
    let active = true
    listHistory().then(items => { if (active) setHistory(items) }).catch(() => {
      if (active) setStorageError('Local history is unavailable. Your browser may be blocking site storage.')
    })
    return () => { active = false }
  }, [])

  const refresh = useCallback(async () => {
    setHistory(await listHistory())
    setStorageError('')
  }, [])

  async function saveResults(entries: NewHistoryItem[]) {
    const outcomes = await Promise.allSettled(entries.map(saveHistory))
    const saved: HistoryItem[] = []
    const temporary: HistoryItem[] = []
    // Preserve provider order even if only some writes succeed.
    const resultIds = outcomes.map((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        saved.push(outcome.value)
        return outcome.value.id
      }
      const item = { ...entries[index], id: crypto.randomUUID(), createdAt: Date.now() }
      temporary.push(item)
      return item.id
    })
    if (saved.length) setHistory(previous => [...saved, ...previous])
    if (temporary.length) setUnsaved(previous => [...temporary, ...previous])
    return { resultIds, unsavedCount: temporary.length }
  }

  async function remove(id: string) {
    if (unsaved.some(item => item.id === id)) {
      setUnsaved(previous => previous.filter(item => item.id !== id))
    } else {
      await deleteHistory(id)
      await refresh()
    }
  }

  async function clear() {
    await clearHistory()
    setUnsaved([])
    await refresh()
  }

  async function restore(file: File) {
    const count = await importHistory(file)
    await refresh()
    return count
  }

  function contains(id: string | null) {
    return id !== null && (history.some(item => item.id === id) || unsaved.some(item => item.id === id))
  }

  return { history, unsaved, storageError, setStorageError, refresh, saveResults, remove, clear, restore, contains }
}
