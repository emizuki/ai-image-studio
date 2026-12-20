import { useLayoutEffect, useRef } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { LoaderCircle, Plus, X } from 'lucide-react'
import '../styles/workspace-tabs.css'

export type WorkspaceTab = {
  id: string
  title: string
  dirty: boolean
  busy: boolean
  locked: boolean
}

interface WorkspaceTabsProps {
  tabs: WorkspaceTab[]
  activeId: string
  scrollPosition: RefObject<number>
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
}

export default function WorkspaceTabs({ tabs, activeId, scrollPosition, onSelect, onClose, onNew }: WorkspaceTabsProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const tabRefs = useRef(new Map<string, HTMLButtonElement>())
  const newRef = useRef<HTMLButtonElement>(null)
  const pendingClose = useRef<{ id: string; index: number } | null>(null)

  useLayoutEffect(() => {
    const list = listRef.current!
    list.scrollLeft = scrollPosition.current
    return () => { scrollPosition.current = list.scrollLeft }
  }, [scrollPosition])

  useLayoutEffect(() => {
    const pending = pendingClose.current
    if (!pending || tabs.some(tab => tab.id === pending.id)) return
    pendingClose.current = null
    // Don't interrupt a dialog or another control that has claimed focus.
    if (document.activeElement !== document.body) return
    const next = tabs[Math.min(pending.index, tabs.length - 1)]
    if (next) tabRefs.current.get(next.id)?.focus()
    else newRef.current?.focus()
  }, [tabs])

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number
    switch (event.key) {
      case 'ArrowRight': nextIndex = (index + 1) % tabs.length; break
      case 'ArrowLeft': nextIndex = (index - 1 + tabs.length) % tabs.length; break
      case 'Home': nextIndex = 0; break
      case 'End': nextIndex = tabs.length - 1; break
      default: return
    }
    event.preventDefault()
    const next = tabs[nextIndex]
    tabRefs.current.get(next.id)?.focus()
    onSelect(next.id)
  }

  return (
    <div className="workspace-tabs-bar">
      <div ref={listRef} className="workspace-tabs-list" role="tablist" aria-label="Open workspaces">
        {tabs.map((tab, index) => (
          <div className="workspace-tab-item" role="presentation" key={tab.id}>
            <button
              ref={element => {
                if (element) tabRefs.current.set(tab.id, element)
                else tabRefs.current.delete(tab.id)
              }}
              className="workspace-tab"
              type="button"
              role="tab"
              id={`workspace-tab-${tab.id}`}
              aria-controls={`workspace-panel-${tab.id}`}
              aria-selected={tab.id === activeId}
              aria-label={`${tab.title}${tab.dirty ? ', unsaved edits' : ''}${tab.busy ? ', AI request in progress' : ''}`}
              tabIndex={tab.id === activeId ? 0 : -1}
              title={tab.title}
              onClick={() => onSelect(tab.id)}
              onKeyDown={event => handleKeyDown(event, index)}
            >
              <span className="workspace-tab-title">{tab.title}</span>
              {tab.dirty && <span className="workspace-tab-dirty" aria-hidden="true" />}
              {tab.busy && <LoaderCircle className="workspace-tab-busy" size={14} aria-hidden="true" />}
            </button>
            <button
              className="workspace-tab-close"
              type="button"
              aria-label={`Close workspace ${tab.title}`}
              title={tab.locked ? 'Finish or cancel the crop before closing' : `Close workspace ${tab.title}`}
              disabled={tab.locked}
              onClick={() => {
                pendingClose.current = { id: tab.id, index }
                onClose(tab.id)
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <button ref={newRef} className="workspace-tab-new" type="button" aria-label="New workspace" title="New workspace" onClick={onNew}>
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
  )
}
