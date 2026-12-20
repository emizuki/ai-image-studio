import { useCallback, useEffect, useRef, useState } from 'react'
import { Columns2, Download, ImagePlus, KeyRound, Maximize2, Plus, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import WorkspaceShell from './components/WorkspaceShell'
import Inspector from './components/Inspector'
import HistoryPanel from './components/HistoryPanel'
import CompareView from './components/CompareView'
import CropControls from './components/CropControls'
import KeyDialog from './components/KeyDialog'
import ToolRail from './components/ToolRail'
import CanvasEditor from './editor/CanvasEditor'
import { readKeys, writeKeys } from './keys'
import { DEFAULT_OPTIONS, normalizeOptions } from './options'
import { DEFAULT_GEMINI_MODEL, GEMINI_MODELS, generateGemini } from './providers/gemini'
import { estimateOpenAICost } from './providers/openai-cost'
import { DEFAULT_OPENAI_MODEL, OPENAI_MODELS } from './providers/openai-options'
import { generateOpenAI } from './providers/openai'
import { clearHistory, deleteHistory, exportHistory, importHistory, listHistory, saveHistory } from './storage/history'
import type { CropRect, EditorHandle, EditorImageChange, EditorTool, HistoryItem, ImageMode, ImageOptions, ImageRequest, Provider } from './types'
import './App.css'

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const imageExtensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/svg+xml': 'svg',
}

const toolDetails: Record<EditorTool, { name: string; hint: string }> = {
  hand: { name: 'Hand tool', hint: 'Drag to move the image' },
  mask: { name: 'Mask brush', hint: 'Paint the area to edit · Use mask or markup, not both' },
  markup: { name: 'Markup brush', hint: 'Draw guidance for the edit · Use mask or markup, not both' },
  eraser: { name: 'Eraser', hint: 'Erase mask and markup, not image pixels' },
  zoom: { name: 'Zoom tool', hint: 'Click to zoom in · Alt-click to zoom out' },
  crop: { name: 'Crop tool', hint: 'Drag the frame or its handles to crop' },
}

type LastEdit = { before: Blob; beforeId: string | null; resultIds: string[] }
type CropUndoContext = { selectedId: string | null; lastEdit: LastEdit | null; unsavedCrop: Blob | null }

function PartialPreview({ image }: { image: Blob }) {
  const element = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(image)
    if (element.current) element.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [image])
  return <div className="partial-preview"><span>LIVE PREVIEW</span><img ref={element} alt="Image generation preview" /></div>
}

export default function App() {
  const [view, setView] = useState<'editor' | 'library'>(() => window.location.hash === '#library' ? 'library' : 'editor')
  const [provider, setProvider] = useState<Provider>('openai')
  const [model, setModel] = useState(DEFAULT_OPENAI_MODEL)
  const [mode, setMode] = useState<ImageMode>('generate')
  const [options, setOptions] = useState<ImageOptions>(DEFAULT_OPTIONS)
  const [prompt, setPrompt] = useState('')
  const [keys, setKeys] = useState(readKeys)
  const [keyDialog, setKeyDialog] = useState(false)
  const [image, setImage] = useState<Blob | null>(null)
  const [editorRevision, setEditorRevision] = useState(0)
  const [lastEdit, setLastEdit] = useState<LastEdit | null>(null)
  const [unsavedCrop, setUnsavedCrop] = useState<Blob | null>(null)
  const [comparing, setComparing] = useState(false)
  const [partial, setPartial] = useState<Blob | null>(null)
  const [references, setReferences] = useState<File[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [unsaved, setUnsaved] = useState<HistoryItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [tool, setTool] = useState<EditorTool>('hand')
  const [brushSize, setBrushSize] = useState(36)
  const [zoom, setZoom] = useState(1)
  const [cropRatio, setCropRatio] = useState<number | null>(null)
  const [cropValid, setCropValid] = useState(true)
  const [cropRect, setCropRect] = useState<CropRect | null>(null)
  const [imageInfo, setImageInfo] = useState<{ width: number; height: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [cropApplying, setCropApplying] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const editor = useRef<EditorHandle>(null)
  const cropUndo = useRef<CropUndoContext | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const requestController = useRef<AbortController | null>(null)
  const { needRefresh: [needRefresh, setNeedRefresh], updateServiceWorker } = useRegisterSW()

  const cleanError = useCallback((cause: unknown) => {
    let message = cause instanceof Error ? cause.message : 'Something went wrong.'
    for (const key of Object.values(keys)) if (key) message = message.split(key).join('[redacted]')
    return message
  }, [keys])

  const refreshHistory = useCallback(async () => {
    setHistory(await listHistory())
  }, [])

  const confirmDiscard = useCallback((action: string, preserveCrop = false) => {
    const strokes = !!editor.current?.hasEdits()
    const crop = !!unsavedCrop && !preserveCrop
    if (!strokes && !crop) return true
    const work = strokes && crop ? 'the current brush strokes and unexported crop' : strokes ? 'the current brush strokes' : 'the unexported crop'
    return window.confirm(`${action} and discard ${work}?`)
  }, [unsavedCrop])

  useEffect(() => {
    const updateView = () => setView(window.location.hash === '#library' ? 'library' : 'editor')
    window.addEventListener('hashchange', updateView)
    return () => window.removeEventListener('hashchange', updateView)
  }, [])

  useEffect(() => {
    let active = true
    listHistory().then(items => { if (active) setHistory(items) }).catch(() => {
      if (active) setError('Local history is unavailable. Your browser may be blocking site storage.')
    })
    const updateOnline = () => setOnline(navigator.onLine)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      active = false
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
      requestController.current?.abort()
    }
  }, [])

  const openImage = useCallback((file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Choose a PNG, JPEG, or WebP image for editing.')
      return
    }
    if (!confirmDiscard('Open another image')) return
    setImage(file)
    setLastEdit(null)
    setUnsavedCrop(null)
    cropUndo.current = null
    if (tool === 'crop') setTool('hand')
    setComparing(false)
    setImageInfo(null)
    setMode('edit')
    setOptions(previous => normalizeOptions(previous, provider, model, 'edit'))
    setSelectedId(null)
    setReferences([])
    setZoom(1)
    setError('')
    setNotice('')
  }, [provider, model, confirmDiscard, tool])

  const chooseTool = useCallback((next: EditorTool) => {
    setComparing(false)
    if (next === 'crop' && tool !== 'crop') {
      setCropRatio(null)
      setCropValid(true)
      setCropRect(null)
    }
    setTool(next)
    if (next !== 'hand' && next !== 'zoom' && mode === 'generate') {
      setMode('edit')
      setOptions(previous => normalizeOptions(previous, provider, model, 'edit'))
    }
  }, [mode, provider, model, tool])

  const handleEditorImageChange = useCallback((next: Blob, change: EditorImageChange) => {
    if (change === 'crop') {
      cropUndo.current = { selectedId, lastEdit, unsavedCrop }
      setSelectedId(null)
      setLastEdit(null)
      setUnsavedCrop(next)
      setNotice(image?.type === 'image/gif' || image?.type === 'image/svg+xml'
        ? 'Crop applied as PNG. Export to keep your changes.'
        : 'Crop applied. Export to keep your changes.')
    } else {
      const previous = cropUndo.current!
      const selectedExists = previous.selectedId !== null &&
        (history.some(item => item.id === previous.selectedId) || unsaved.some(item => item.id === previous.selectedId))
      setSelectedId(selectedExists ? previous.selectedId : null)
      setLastEdit(previous.lastEdit)
      setUnsavedCrop(previous.unsavedCrop)
      cropUndo.current = null
      setNotice('Crop undone.')
    }
    setImage(next)
    setComparing(false)
    setError('')
  }, [image, selectedId, lastEdit, unsavedCrop, history, unsaved])

  const applyCrop = useCallback(async () => {
    if (!image || !cropRect || !cropValid || busy || cropApplying) return
    if (unsavedCrop && image !== unsavedCrop && !window.confirm('Applying this crop will discard an unexported cropped source. Continue?')) return
    setCropApplying(true)
    try {
      if (await editor.current?.applyCrop()) {
        setTool('hand')
        setCropRect(null)
      }
    } catch (cause) {
      setError(cleanError(cause))
    } finally {
      setCropApplying(false)
    }
  }, [image, cropRect, cropValid, busy, cropApplying, unsavedCrop, cleanError])

  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', preventFileNavigation)
    window.addEventListener('drop', preventFileNavigation)
    return () => { window.removeEventListener('dragover', preventFileNavigation); window.removeEventListener('drop', preventFileNavigation) }
  }, [])

  useEffect(() => {
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (busy || cropApplying || unsaved.length || unsavedCrop || editor.current?.hasEdits()) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [busy, cropApplying, unsaved.length, unsavedCrop])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (view !== 'editor' || cropApplying) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      const file = Array.from(event.clipboardData?.files || []).find(item => item.type.startsWith('image/'))
      if (file && !busy) { event.preventDefault(); openImage(file) }
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target
      if (view !== 'editor' || busy || cropApplying || keyDialog) return
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        const cropShortcut = tool === 'crop' && target.closest('.crop-controls') && (event.key === 'Enter' || event.key === 'Escape')
        if (!cropShortcut) return
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && image) { event.preventDefault(); setComparing(false); editor.current?.undo(); return }
      if (tool === 'crop' && event.key === 'Escape') { event.preventDefault(); chooseTool('hand'); return }
      if (tool === 'crop' && event.key === 'Enter') {
        if (target instanceof HTMLElement && target.closest('button, a, [role="button"]')) return
        event.preventDefault(); void applyCrop(); return
      }
      if (!image || event.metaKey || event.ctrlKey || event.altKey) return
      const next = ({ h: 'hand', b: 'mask', m: 'markup', e: 'eraser', z: 'zoom', c: 'crop' } as const)[event.key.toLowerCase() as 'h' | 'b' | 'm' | 'e' | 'z' | 'c']
      if (next) chooseTool(next)
    }
    window.addEventListener('paste', onPaste)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('paste', onPaste); window.removeEventListener('keydown', onKey) }
  }, [view, busy, cropApplying, image, keyDialog, openImage, chooseTool, tool, applyCrop])

  function changeProvider(next: Provider) {
    const nextModel = next === 'openai' ? DEFAULT_OPENAI_MODEL : DEFAULT_GEMINI_MODEL
    setProvider(next)
    setModel(nextModel)
    setOptions(previous => normalizeOptions(previous, next, nextModel, mode))
    setError(mode === 'edit' && next === 'gemini' && references.length > 13 ? 'Remove reference images: Gemini accepts at most 13 additional images.' : '')
  }

  function changeModel(next: string) {
    setModel(next)
    setOptions(previous => normalizeOptions(previous, provider, next, mode))
    setError('')
  }

  function changeMode(next: ImageMode) {
    setMode(next)
    setOptions(previous => normalizeOptions(previous, provider, model, next))
    setError('')
  }

  function selectHistory(item: HistoryItem) {
    const preserveCrop = !!unsavedCrop && lastEdit?.before === unsavedCrop && lastEdit.resultIds.includes(item.id)
    if (!confirmDiscard('Open another image', preserveCrop)) return
    if (!preserveCrop) setUnsavedCrop(null)
    cropUndo.current = null
    if (tool === 'crop') setTool('hand')
    const availableModels = item.provider === 'openai' ? OPENAI_MODELS : GEMINI_MODELS
    const nextModel = availableModels.includes(item.model) ? item.model : item.provider === 'openai' ? DEFAULT_OPENAI_MODEL : DEFAULT_GEMINI_MODEL
    if (item.image === image) setEditorRevision(previous => previous + 1)
    setImage(item.image)
    setLastEdit(previous => previous?.resultIds.includes(item.id) ? previous : null)
    setComparing(false)
    setImageInfo(null)
    setSelectedId(item.id)
    setProvider(item.provider)
    setModel(nextModel)
    setMode('edit')
    setOptions(normalizeOptions(item.options, item.provider, nextModel, 'edit'))
    setPrompt(item.prompt)
    setReferences([])
    setZoom(1)
    setError('')
    const messages = [
      nextModel !== item.model ? 'Original model is unavailable; the provider default is selected.' : '',
      unsaved.some(entry => entry.id === item.id) ? 'This image is not saved. Export it before closing this tab.' : '',
      item.image.type === 'image/gif' ? 'Editing a GIF uses its first frame as a PNG.' : '',
      item.image.type === 'image/svg+xml' ? 'Editing an SVG uses a rasterized PNG.' : '',
      item.estimatedCostUsd === undefined ? '' : `Original request estimated cost: $${item.estimatedCostUsd.toFixed(4)} USD.`,
    ]
    setNotice(messages.filter(Boolean).join(' '))
    window.location.hash = '#editor'
  }

  async function createImage() {
    if (busy || cropApplying || tool === 'crop') return
    setError('')
    setNotice('')
    if (!prompt.trim()) { setError('Enter a prompt to continue.'); return }
    if (!keys[provider].trim()) { setError(`Add your ${provider === 'openai' ? 'OpenAI' : 'Gemini'} API key to continue.`); setKeyDialog(true); return }
    if (mode === 'generate' && !confirmDiscard('Generate a new image')) return
    if (mode === 'edit' && !image) { setError('Open an image to edit.'); return }
    if (mode === 'edit' && references.length > (provider === 'openai' ? 15 : 13)) { setError('Remove extra reference images before continuing.'); return }
    const replacesRetainedCrop = mode === 'edit' && !!unsavedCrop && image !== unsavedCrop
    if (replacesRetainedCrop && !window.confirm('This edit will discard an unexported cropped source. Continue?')) return
    setComparing(false)
    const controller = new AbortController()
    requestController.current = controller
    setBusy(true)
    try {
      const layers = mode === 'edit' ? await editor.current?.exportLayers(provider) : null
      if (mode === 'edit' && !layers) throw new Error('The source image is still loading. Try again when it is ready.')
      const request: ImageRequest = {
        apiKey: keys[provider], model, prompt: prompt.trim(), mode, options: { ...options },
        images: layers ? [layers.source, ...references] : [],
        ...(layers?.mask ? { mask: layers.mask } : {}),
        ...(layers?.markup ? { markup: layers.markup } : {}),
        ...(layers?.markedImage ? { markedImage: layers.markedImage } : {}),
        signal: controller.signal,
        onPartial: setPartial,
      }
      const result = await (provider === 'openai' ? generateOpenAI(request) : generateGemini(request))
      controller.signal.throwIfAborted()
      if (!result.images.length) throw new Error('The provider returned no image.')
      setImage(result.images[0].blob)
      if (mode === 'generate' || replacesRetainedCrop) setUnsavedCrop(null)
      cropUndo.current = null
      setImageInfo(null)
      setSelectedId(null)
      setZoom(1)
      const usage = result.usage
      const svgUsage = usage && typeof usage === 'object' && 'svg_usage' in usage ? usage.svg_usage : undefined
      const cost = provider === 'openai' ? estimateOpenAICost(usage, model, svgUsage, options.outputFormat === 'svg' ? options.svgModel : undefined) : null
      const entries = result.images.map((output, index) => ({
        provider, model, mode, prompt: request.prompt, image: output.blob, options: request.options,
        ...(usage !== undefined && index === 0 ? { usage } : {}),
        ...(cost !== null && index === 0 ? { estimatedCostUsd: cost } : {}),
      }))
      const saved = await Promise.allSettled(entries.map(entry => saveHistory(entry)))
      const savedItems: HistoryItem[] = []
      const temporaryItems: HistoryItem[] = []
      const resultIds: string[] = []
      saved.forEach((outcome, index) => {
        if (outcome.status === 'fulfilled') {
          savedItems.push(outcome.value)
          resultIds.push(outcome.value.id)
        } else {
          const temporary = { ...entries[index], id: crypto.randomUUID(), createdAt: Date.now() }
          temporaryItems.push(temporary)
          resultIds.push(temporary.id)
        }
      })
      if (savedItems.length) setHistory(previous => [...savedItems, ...previous])
      if (temporaryItems.length) setUnsaved(previous => [...temporaryItems, ...previous])
      setSelectedId(resultIds[0])
      setLastEdit(mode === 'edit' && image ? { before: image, beforeId: selectedId, resultIds } : null)
      try { await refreshHistory() } catch { /* Saved entries remain selectable in this session. */ }
      if (temporaryItems.length) setError(`${temporaryItems.length} image${temporaryItems.length === 1 ? ' was' : 's were'} not saved. Select each NOT SAVED image and export it before closing this tab.`)
      else setNotice(cost === null ? 'Image ready and saved locally.' : `Image ready · estimated request cost $${cost.toFixed(4)} USD.`)
    } catch (cause) {
      if (controller.signal.aborted) setNotice('Request canceled. Your provider may still charge for work already started.')
      else setError(cleanError(cause))
    } finally {
      if (requestController.current === controller) requestController.current = null
      setBusy(false)
      setPartial(null)
    }
  }

  async function removeHistory(item: HistoryItem) {
    if (!window.confirm('Delete this image from local history?')) return
    try {
      if (unsaved.some(entry => entry.id === item.id)) setUnsaved(previous => previous.filter(entry => entry.id !== item.id))
      else { await deleteHistory(item.id); await refreshHistory() }
      if (selectedId === item.id) setSelectedId(null)
    }
    catch (cause) { setError(cleanError(cause)) }
  }

  async function resetHistory() {
    if (!window.confirm('Delete all images from history, including unsaved images? Export anything you want to keep first.')) return
    try { await clearHistory(); setUnsaved([]); setSelectedId(null); await refreshHistory(); setNotice('Local history cleared.') }
    catch (cause) { setError(cleanError(cause)) }
  }

  async function backupHistory() {
    if (unsaved.length && !window.confirm('The backup contains saved images only. Export each NOT SAVED image separately. Continue?')) return
    try { downloadBlob(await exportHistory(), 'ai-image-studio-backup.ndjson'); setNotice('History backup downloaded. API keys are not included.') }
    catch (cause) { setError(cleanError(cause)) }
  }

  async function restoreHistory(file: File) {
    try { const count = await importHistory(file); await refreshHistory(); setNotice(`Imported ${count} image${count === 1 ? '' : 's'} from backup.`); setError('') }
    catch (cause) { setError(cleanError(cause)) }
  }

  function revertLastEdit() {
    if (!lastEdit || busy || cropApplying) return
    const preserveCrop = !!unsavedCrop && lastEdit.before === unsavedCrop
    if (!confirmDiscard('Revert the edit', preserveCrop)) return
    if (!preserveCrop) setUnsavedCrop(null)
    cropUndo.current = null
    const sourceAvailable = lastEdit.beforeId !== null &&
      (history.some(item => item.id === lastEdit.beforeId) || unsaved.some(item => item.id === lastEdit.beforeId))
    const resultAvailable = lastEdit.resultIds.some(id =>
      history.some(item => item.id === id) || unsaved.some(item => item.id === id))
    setImage(lastEdit.before)
    setImageInfo(null)
    setSelectedId(sourceAvailable ? lastEdit.beforeId : null)
    setLastEdit(null)
    setComparing(false)
    setZoom(1)
    setError('')
    setNotice(resultAvailable ? 'Reverted to the source image. The edited result remains in history.' : 'Reverted to the source image.')
  }

  function newProject() {
    if (!confirmDiscard('Start a new canvas')) return
    setImage(null); setLastEdit(null); setUnsavedCrop(null); setComparing(false); setSelectedId(null); setPrompt(''); setReferences([]); setMode('generate')
    cropUndo.current = null
    setOptions(previous => normalizeOptions(previous, provider, model, 'generate'))
    setTool('hand'); setZoom(1); setImageInfo(null); setError(''); setNotice('')
    if (view === 'library') window.location.hash = '#editor'
  }

  const openPicker = () => fileInput.current?.click()
  const zoomTo = (next: number) => setZoom(Math.max(0.1, Math.min(5, next)))
  const documentName = image instanceof File ? image.name : image ? 'Generated image' : 'New canvas'
  const activeTool = toolDetails[tool]
  const zoomControls = <>
    <button className="studio-icon-button" type="button" aria-label="Zoom out" disabled={comparing || cropApplying} onClick={() => zoomTo(zoom / 1.2)}><ZoomOut size={16} /></button>
    <span className="zoom-readout" title="Relative to fit">{Math.round(zoom * 100)}%</span>
    <button className="studio-icon-button" type="button" aria-label="Zoom in" disabled={comparing || cropApplying} onClick={() => zoomTo(zoom * 1.2)}><ZoomIn size={16} /></button>
    <button className="studio-icon-button" type="button" aria-label="Fit image" disabled={comparing || cropApplying} onClick={() => editor.current?.fit()}><Maximize2 size={15} /></button>
  </>
  return <>
    <input ref={fileInput} className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.currentTarget.files?.[0]; if (file) openImage(file); event.currentTarget.value = '' }} />
    <WorkspaceShell
      view={view}
      actions={<>
        <nav className="workspace-view-nav" aria-label="Workspace views">
          <a href="#editor" aria-current={view === 'editor' ? 'page' : undefined}>Editor</a>
          <a href="#library" aria-label="Library" aria-current={view === 'library' ? 'page' : undefined}>Library <span aria-hidden="true">{unsaved.length + history.length}</span></a>
        </nav>
        <div className="workspace-header-actions">
          {view === 'library' && (busy || cropApplying) && <span className="header-progress" role="status">{busy ? 'Creating image…' : 'Applying crop…'}</span>}
          <button type="button" className="studio-button header-button" disabled={busy || cropApplying} onClick={newProject}><Plus size={15} /> New</button>
          <button type="button" className="studio-button header-button" onClick={() => setKeyDialog(true)}><KeyRound size={15} /> API keys</button>
          <button type="button" className="studio-button header-button" title={tool === 'crop' ? 'Apply or cancel crop before exporting' : 'Export the current image without mask or markup'} disabled={!image || cropApplying || tool === 'crop'} onClick={() => { if (image) { downloadBlob(image, `image-studio.${imageExtensions[image.type] || 'png'}`); if (image === unsavedCrop) setUnsavedCrop(null) } }}><Download size={15} /> Export</button>
        </div>
      </>}
      tools={<ToolRail tool={tool} hasImage={!!image && !busy && !cropApplying} disabled={busy || cropApplying} onTool={chooseTool} onOpen={openPicker} onUndo={() => { setComparing(false); editor.current?.undo() }} onClear={() => { setComparing(false); editor.current?.clear() }} />}
      canvas={<div className="canvas-stage" onDragOver={event => event.preventDefault()} onDrop={event => { if (event.defaultPrevented) return; event.preventDefault(); if (!busy && !cropApplying) { const file = Array.from(event.dataTransfer.files).find(item => item.type.startsWith('image/')); if (file) openImage(file) } }}>
        <div className="tool-options" role="group" aria-label="Tool options">
          <span className="tool-options-name">{comparing ? 'Compare' : activeTool.name}</span>
          {image && (tool === 'mask' || tool === 'markup' || tool === 'eraser') && !comparing && <label className="brush-control">Size <input aria-label="Brush size" type="range" min="2" max="256" value={brushSize} onChange={event => setBrushSize(Number(event.target.value))} /><span>{brushSize}px</span></label>}
          {image && tool === 'crop' && !comparing
            ? <CropControls originalRatio={imageInfo ? imageInfo.width / imageInfo.height : 1} rect={cropRect} disabled={busy || cropApplying} onRatioChange={(ratio, valid) => { setCropValid(valid); if (valid) setCropRatio(ratio) }} onApply={() => { void applyCrop() }} onCancel={() => chooseTool('hand')} />
            : <span className="tool-options-hint">{!image ? 'Open an image to use editing tools' : comparing ? 'Drag the divider to compare before and after' : activeTool.hint}</span>}
        </div>
        <div className={`canvas-document-bar${tool === 'crop' ? ' canvas-document-bar--cropping' : ''}`}>
          <div className="document-tab"><ImagePlus size={14} aria-hidden="true" /><span title={documentName}>{documentName}</span></div>
          {image && tool === 'crop' && <div className="crop-zoom-toolbar">{zoomControls}</div>}
          <span className="document-meta">{imageInfo ? `${imageInfo.width} × ${imageInfo.height} PX` : image ? 'Image open' : 'No image selected'}</span>
        </div>
        <div className="canvas-viewport">
          {image ? <div className="editor-frame" style={busy || cropApplying ? { pointerEvents: 'none' } : undefined}><CanvasEditor key={editorRevision} ref={editor} image={image} tool={tool} brushSize={brushSize} zoom={zoom} cropRatio={cropRatio} onZoomChange={setZoom} onImageChange={handleEditorImageChange} onCropRectChange={setCropRect} onImageInfo={setImageInfo} onDropImage={busy || cropApplying ? undefined : openImage} /></div> : <div className="canvas-empty empty-state"><div className="empty-mark"><ImagePlus size={25} strokeWidth={1.5} /></div><h2>Start with an image</h2><p>Open an image to edit, or describe what you want to create in the prompt.</p><button type="button" className="studio-button empty-open" disabled={busy || cropApplying} onClick={openPicker}>Open an image</button><span className="empty-hint">Drop an image here or paste from clipboard</span></div>}
          {comparing && lastEdit && image && <CompareView before={lastEdit.before} after={image} />}
          {partial && <PartialPreview image={partial} />}
          {image && tool !== 'crop' && <div className="canvas-toolbar floating-toolbar">
            {zoomControls}
            {lastEdit && <><button className="studio-button compare-action" type="button" aria-label="Compare before and after" aria-pressed={comparing} disabled={busy} onClick={() => setComparing(value => !value)}><Columns2 size={15} /> Compare</button>
            <button className="studio-button compare-action" type="button" aria-label="Revert edit" disabled={busy} onClick={revertLastEdit}><RotateCcw size={15} /> Revert</button></>}
          </div>}
        </div>
      </div>}
      inspector={<Inspector provider={provider} model={model} mode={mode} options={options} prompt={prompt} references={references} hasImage={!!image} busy={busy} cropApplying={cropApplying} cropActive={tool === 'crop'} error={error} notice={notice} onProvider={changeProvider} onModel={changeModel} onMode={changeMode} onOptions={next => setOptions(normalizeOptions(next, provider, model, mode))} onPrompt={setPrompt} onReferences={files => { const limit = provider === 'openai' ? 15 : 13; if (files.length > limit) setError(`This provider allows at most ${limit} additional reference images.`); else { setReferences(files); setError('') } }} onSubmit={createImage} onCancel={() => requestController.current?.abort()} />}
      library={<>
        {(error || notice) && <div className="library-messages">
          {error && <p role="alert" className="error-message">{error}</p>}
          {notice && <p role="status" className="notice-message">{notice}</p>}
        </div>}
        <HistoryPanel items={[...unsaved, ...history]} unsavedIds={new Set(unsaved.map(item => item.id))} selectedId={selectedId} disabled={busy || cropApplying} onSelect={selectHistory} onDelete={removeHistory} onClear={resetHistory} onExport={backupHistory} onImport={restoreHistory} />
      </>}
      status={<>{!online && <><span>Offline</span><span className="status-separator" /></>}<span>{imageInfo ? `${imageInfo.width} × ${imageInfo.height} px` : 'No image selected'}</span>{image && <><span className="status-separator" /><span className="status-export">Export excludes mask &amp; markup</span></>}{unsavedCrop && <><span className="status-separator" /><span>{image === unsavedCrop ? 'Crop not exported' : 'Cropped source not exported'}</span></>}</>}
    />
    {keyDialog && <KeyDialog initialKeys={keys} onClose={() => setKeyDialog(false)} onSave={next => { writeKeys(next); setKeys(next); setError('') }} />}
    {needRefresh && <div className="update-banner" role="status"><span>A new version is ready.</span><button type="button" className="studio-button" onClick={() => {
      if ((busy || cropApplying || unsaved.length > 0 || unsavedCrop || editor.current?.hasEdits()) && !window.confirm('Updating reloads the app. Export unsaved images and finish or cancel any request first. Continue?')) return
      updateServiceWorker(true).catch(cause => setError(cleanError(cause)))
    }}>Update</button><button type="button" className="studio-icon-button" aria-label="Dismiss update" onClick={() => setNeedRefresh(false)}>×</button></div>}
  </>
}
