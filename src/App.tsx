import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import Workspace from './Workspace'
import type { WorkspaceHandle, WorkspaceMeta, WorkspaceSeed } from './Workspace'
import type { ToolPalettePosition } from './components/FloatingToolOptions'
import type { WorkspaceTab } from './components/WorkspaceTabs'
import { readKeys } from './keys'
import { listHistory } from './storage/history'
import type { HistoryItem } from './types'
import './App.css'

type Session = { id: string; seed: WorkspaceSeed | null; meta: WorkspaceMeta }

function createSession(seed: WorkspaceSeed | null = null): Session {
  return {
    id: crypto.randomUUID(),
    seed,
    meta: {
      title: seed ? seed.item.prompt || 'Generated image' : 'New canvas',
      dirty: !!seed?.unsavedCrop,
      busy: false,
      locked: false,
    },
  }
}

export default function App() {
  const [sessions, setSessions] = useState<Session[]>(() => [createSession()])
  const [activeId, setActiveId] = useState(() => sessions[0].id)
  const [view, setView] = useState<'editor' | 'library'>(() => window.location.hash === '#library' ? 'library' : 'editor')
  const [keys, setKeys] = useState(readKeys)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [unsaved, setUnsaved] = useState<HistoryItem[]>([])
  const [online, setOnline] = useState(navigator.onLine)
  const [storageError, setStorageError] = useState('')
  const [palettePosition, setPalettePosition] = useState<ToolPalettePosition | null>(null)
  const [paletteCollapsed, setPaletteCollapsed] = useState(false)
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null)
  const requestOwner = useRef<string | null>(null)
  const workspaceRefs = useRef(new Map<string, WorkspaceHandle>())
  const focusActiveTab = useRef(false)
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW()

  const refreshHistory = useCallback(async () => {
    setHistory(await listHistory())
    setStorageError('')
  }, [])

  const beginRequest = useCallback((id: string) => {
    if (requestOwner.current) return false
    requestOwner.current = id
    setActiveRequestId(id)
    return true
  }, [])

  const endRequest = useCallback((id: string) => {
    if (requestOwner.current !== id) return
    requestOwner.current = null
    setActiveRequestId(null)
  }, [])

  const updateMeta = useCallback((id: string, meta: WorkspaceMeta) => {
    setSessions(previous => {
      const index = previous.findIndex(session => session.id === id)
      if (index < 0) return previous
      const current = previous[index].meta
      if (current.title === meta.title && current.dirty === meta.dirty && current.busy === meta.busy && current.locked === meta.locked) return previous
      const next = previous.slice()
      next[index] = { ...previous[index], meta }
      return next
    })
  }, [])

  const tabs = useMemo<WorkspaceTab[]>(() => sessions.map(session => ({ id: session.id, ...session.meta })), [sessions])

  const showEditor = useCallback(() => {
    setView('editor')
    if (window.location.hash !== '#editor') window.location.hash = '#editor'
  }, [])

  const openWorkspace = useCallback((seed: WorkspaceSeed | null = null) => {
    const session = createSession(seed)
    setSessions(previous => [...previous, session])
    focusActiveTab.current = true
    setActiveId(session.id)
    showEditor()
  }, [showEditor])

  const selectTab = useCallback((id: string) => {
    if (id === activeId) return
    focusActiveTab.current = true
    setActiveId(id)
  }, [activeId])

  const closeTab = useCallback((id: string) => {
    const workspace = workspaceRefs.current.get(id)
    if (workspace?.isApplyingCrop()) return
    const busy = !!workspace?.isBusy() || requestOwner.current === id
    const dirty = !!workspace?.hasUnsavedWork()
    if (busy || dirty) {
      const message = busy && dirty
        ? 'Cancel the active request and discard this workspace’s brush strokes or unexported crop? Your provider may still charge for work already started.'
        : busy
          ? 'Cancel the active request and close this workspace? Your provider may still charge for work already started.'
          : 'Close this workspace and discard its brush strokes or unexported crop?'
      if (!window.confirm(message)) return
    }
    if (busy) workspace?.cancelRequest()
    const index = sessions.findIndex(session => session.id === id)
    if (index < 0) return
    const remaining = sessions.filter(session => session.id !== id)
    if (!remaining.length) {
      const empty = createSession()
      setSessions([empty])
      focusActiveTab.current = true
      setActiveId(empty.id)
    } else {
      setSessions(remaining)
      if (id === activeId) {
        focusActiveTab.current = true
        setActiveId(remaining[Math.min(index, remaining.length - 1)].id)
      }
    }
  }, [activeId, sessions])

  const hasUnsavedWork = useCallback(() => {
    if (requestOwner.current || unsaved.length) return true
    for (const workspace of workspaceRefs.current.values()) {
      if (workspace.isApplyingCrop() || workspace.hasUnsavedWork()) return true
    }
    return false
  }, [unsaved.length])

  useLayoutEffect(() => {
    if (!focusActiveTab.current || view !== 'editor') return
    document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
    focusActiveTab.current = false
  }, [activeId, view])

  useEffect(() => {
    let active = true
    listHistory().then(items => { if (active) setHistory(items) }).catch(() => {
      if (active) setStorageError('Local history is unavailable. Your browser may be blocking site storage.')
    })
    const updateView = () => setView(window.location.hash === '#library' ? 'library' : 'editor')
    const updateOnline = () => setOnline(navigator.onLine)
    const preventFileNavigation = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault()
    }
    window.addEventListener('hashchange', updateView)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => {
      active = false
      window.removeEventListener('hashchange', updateView)
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
      window.removeEventListener('dragover', preventFileNavigation)
      window.removeEventListener('drop', preventFileNavigation)
    }
  }, [])

  useEffect(() => {
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (hasUnsavedWork()) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [hasUnsavedWork])

  return <>
    {sessions.map(session => <Workspace
      key={session.id}
      ref={workspace => { if (workspace) workspaceRefs.current.set(session.id, workspace); else workspaceRefs.current.delete(session.id) }}
      id={session.id} active={session.id === activeId} view={view} seed={session.seed}
      keys={keys} setKeys={setKeys} history={history} setHistory={setHistory} unsaved={unsaved} setUnsaved={setUnsaved}
      refreshHistory={refreshHistory} online={online} storageError={storageError}
      tabs={tabs} activeId={activeId} onSelectTab={selectTab} onCloseTab={closeTab} onNewTab={() => openWorkspace()}
      onOpenHistory={openWorkspace} onMetaChange={updateMeta} activeRequestId={activeRequestId} beginRequest={beginRequest} endRequest={endRequest}
      palettePosition={palettePosition} setPalettePosition={setPalettePosition} paletteCollapsed={paletteCollapsed} setPaletteCollapsed={setPaletteCollapsed}
    />)}
    {needRefresh && <div className="update-banner" role="status"><span>A new version is ready.</span><button type="button" className="studio-button" onClick={() => {
      if (hasUnsavedWork() && !window.confirm('Updating reloads the app. Export unsaved images and finish or cancel any request first. Continue?')) return
      updateServiceWorker(true).catch(cause => {
        let message = cause instanceof Error ? cause.message : 'Something went wrong.'
        for (const key of Object.values(keys)) if (key) message = message.split(key).join('[redacted]')
        setStorageError(message)
      })
    }}>Update</button><button type="button" className="studio-icon-button" aria-label="Dismiss update" onClick={() => setNeedRefresh(false)}>×</button></div>}
  </>
}
