import { Brush, Crop, Eraser, Hand, ImagePlus, Pencil, Search, Trash2, Undo2 } from 'lucide-react'
import type { EditorTool } from '../types'

interface ToolRailProps {
  tool: EditorTool
  hasImage: boolean
  disabled: boolean
  onTool: (tool: EditorTool) => void
  onOpen: () => void
  onUndo: () => void
  onClear: () => void
}

export default function ToolRail({ tool, hasImage, disabled, onTool, onOpen, onUndo, onClear }: ToolRailProps) {
  return <>
    <button className="studio-icon-button" type="button" aria-label="Open image" title="Open image" disabled={disabled} onClick={onOpen}><ImagePlus size={19} /></button>
    <span className="tool-divider" />
    <button className="studio-icon-button" type="button" aria-label="Hand tool" title="Hand tool (H)" aria-pressed={tool === 'hand'} disabled={!hasImage} onClick={() => onTool('hand')}><Hand size={19} /></button>
    <button className="studio-icon-button" type="button" aria-label="Zoom tool" title="Zoom tool (Z; Alt/Option-click to zoom out)" aria-pressed={tool === 'zoom'} disabled={!hasImage} onClick={() => onTool('zoom')}><Search size={19} /></button>
    <button className="studio-icon-button" type="button" aria-label="Crop tool" title="Crop tool (C)" aria-pressed={tool === 'crop'} disabled={!hasImage} onClick={() => onTool('crop')}><Crop size={19} /></button>
    <button className="studio-icon-button" type="button" aria-label="Mask brush" title="Mask brush (B)" aria-pressed={tool === 'mask'} disabled={!hasImage} onClick={() => onTool('mask')}><Brush size={19} /></button>
    <button className="studio-icon-button" type="button" aria-label="Markup brush" title="Markup brush (M)" aria-pressed={tool === 'markup'} disabled={!hasImage} onClick={() => onTool('markup')}><Pencil size={19} /></button>
    <button className="studio-icon-button" type="button" aria-label="Eraser" title="Erase mask and markup strokes, not image pixels (E)" aria-pressed={tool === 'eraser'} disabled={!hasImage} onClick={() => onTool('eraser')}><Eraser size={19} /></button>
    <span className="tool-divider" />
    <button className="studio-icon-button" type="button" aria-label="Undo" title="Undo stroke or crop (⌘/Ctrl+Z)" disabled={!hasImage} onClick={onUndo}><Undo2 size={18} /></button>
    <button className="studio-icon-button" type="button" aria-label="Clear drawing" title="Clear mask and markup" disabled={!hasImage} onClick={onClear}><Trash2 size={18} /></button>
  </>
}
