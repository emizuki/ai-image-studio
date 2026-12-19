import { useEffect, useRef } from 'react'
import { Download, ImagePlus, Trash2, Upload, X } from 'lucide-react'
import type { HistoryItem } from '../types'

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
  return <section className="inspector-section history-section">
    <div className="section-title-row"><div><span className="eyebrow">YOUR LIBRARY</span><h2 className="section-heading">Recent creations <span className="count-badge">{items.length}</span></h2></div>
      <button type="button" className="studio-icon-button" aria-label="Import history backup" title="Import history backup" disabled={disabled} onClick={() => importInput.current?.click()}><Upload size={15} /></button>
      <button type="button" className="studio-icon-button" aria-label="Export history backup" title="Export history backup" onClick={onExport} disabled={disabled || !items.length}><Download size={15} /></button>
      <button type="button" className="studio-icon-button" aria-label="Clear history" title="Clear history" onClick={onClear} disabled={disabled || !items.length}><Trash2 size={15} /></button>
      <input ref={importInput} className="visually-hidden" type="file" accept="application/json,application/x-ndjson,.json,.ndjson" onChange={event => { const file = event.currentTarget.files?.[0]; if (file) onImport(file); event.currentTarget.value = '' }} />
    </div>
    {items.length === 0 ? <div className="history-empty"><ImagePlus size={18} /><span>Your creations will live here, on this device.</span></div> :
      <div className="history-grid">{items.map(item => <div className="history-tile" key={item.id}>
        <button type="button" className="history-card" disabled={disabled} aria-pressed={selectedId === item.id} aria-label={`Open history image: ${item.prompt}`} title={item.prompt} onClick={() => onSelect(item)}>
          <Thumbnail image={item.image} />{unsavedIds.has(item.id) && <span className="unsaved-badge">NOT SAVED</span>}<span className="history-prompt">{item.prompt}</span>
        </button>
        <button type="button" className="history-delete" disabled={disabled} aria-label={`Delete history image: ${item.prompt}`} onClick={() => onDelete(item)}><X size={14} aria-hidden="true" /></button>
      </div>)}</div>}
    <p className="helper-text history-note">Stored locally. Export a backup to keep your work safe.</p>
  </section>
}
