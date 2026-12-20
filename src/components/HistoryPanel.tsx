import { useEffect, useRef } from 'react'
import { Download, ImagePlus, Trash2, Upload, X } from 'lucide-react'
import type { HistoryItem } from '../types'
import '../styles/library.css'

interface HistoryPanelProps {
  items: HistoryItem[]
  selectedId: string | null
  disabled: boolean
  unsavedIds: ReadonlySet<string>
  onSelect: (item: HistoryItem) => void
  onDelete: (item: HistoryItem) => void
  onClear: () => void
  onExport: () => void
  onImport: (file: File) => void
}

function Thumbnail({ image }: { image: Blob }) {
  const element = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(image)
    if (element.current) element.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [image])
  return <img ref={element} alt="" loading="lazy" />
}

export default function HistoryPanel({ items, selectedId, disabled, unsavedIds, onSelect, onDelete, onClear, onExport, onImport }: HistoryPanelProps) {
  const importInput = useRef<HTMLInputElement>(null)
  return <section className="library-section">
    <div className="library-header">
      <div className="library-heading">
        <h2>Recent creations</h2>
        <span className="library-count">{items.length}</span>
      </div>
      <div className="library-actions">
        <button type="button" className="library-action" aria-label="Import history backup" title="Import history backup" disabled={disabled} onClick={() => importInput.current?.click()}><Upload size={17} /></button>
        <button type="button" className="library-action" aria-label="Export history backup" title="Export history backup" onClick={onExport} disabled={disabled || !items.length}><Download size={17} /></button>
        <button type="button" className="library-action" aria-label="Clear history" title="Clear history" onClick={onClear} disabled={disabled || !items.length}><Trash2 size={17} /></button>
        <input ref={importInput} className="library-file-input" type="file" accept="application/json,application/x-ndjson,.json,.ndjson" onChange={event => { const file = event.currentTarget.files?.[0]; if (file) onImport(file); event.currentTarget.value = '' }} />
      </div>
    </div>
    <p className="library-note">Stored locally. Export a backup to keep your work safe.</p>
    {items.length === 0 ? <div className="library-empty">
      <ImagePlus size={28} aria-hidden="true" />
      <p>Your creations will live here, on this device.</p>
      <a href="#editor">Go to Editor</a>
    </div> :
      <div className="library-grid">{items.map(item => <div className="library-tile" key={item.id}>
        <button type="button" className="library-card" disabled={disabled} aria-pressed={selectedId === item.id} aria-label={`Open history image: ${item.prompt}`} title={item.prompt} onClick={() => onSelect(item)}>
          <span className="library-image"><Thumbnail image={item.image} />{unsavedIds.has(item.id) && <span className="library-unsaved">NOT SAVED</span>}</span>
          <span className="library-prompt">{item.prompt}</span>
        </button>
        <button type="button" className="library-delete" disabled={disabled} aria-label={`Delete history image: ${item.prompt}`} onClick={() => onDelete(item)}><X size={16} aria-hidden="true" /></button>
      </div>)}</div>}
  </section>
}
