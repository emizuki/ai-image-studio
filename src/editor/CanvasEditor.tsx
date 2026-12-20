import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { CropRect, EditorHandle, EditorLayers, EditorProps, Provider } from '../types'
import { convertMask, EditHistory, fitTransform, imagePoint, scalePan, validateGeminiMaskSource, validateOpenAIMarkupSize } from './masks'
import type { Stroke } from './masks'
import { fitCrop, makeCrop, moveCrop, normalizeCrop, resizeCrop, zoomPanAt } from './crop'
import type { CropHandle } from './crop'

type DocumentLayers = {
  source: Blob
  image: HTMLImageElement
  mask?: HTMLCanvasElement
  markup?: HTMLCanvasElement
  origin: { x: number; y: number }
}
type CropDrag = { kind: 'draw' | 'move' | CropHandle; start: { x: number; y: number }; rect: CropRect }
type ActivePointer = { id: number; x: number; y: number; stroke?: Stroke; crop?: CropDrag }
const handles: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

function handlePoint(rect: CropRect, handle: CropHandle) {
  return {
    x: rect.x + (handle.includes('w') ? 0 : handle.includes('e') ? rect.width : rect.width / 2),
    y: rect.y + (handle.includes('n') ? 0 : handle.includes('s') ? rect.height : rect.height / 2),
  }
}

function nearestHandle(rect: CropRect, point: { x: number; y: number }, radius: number) {
  let nearest: CropHandle | undefined
  let limit = radius * radius
  for (const handle of handles) {
    const p = handlePoint(rect, handle)
    const distance = (p.x - point.x) ** 2 + (p.y - point.y) ** 2
    if (distance <= limit) {
      nearest = handle
      limit = distance
    }
  }
  return nearest
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const loaded = new Image()
    loaded.onload = () => { URL.revokeObjectURL(url); resolve(loaded) }
    loaded.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not load the cropped image.')) }
    loaded.src = url
  })
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas is unavailable in this browser.')
  return ctx
}

function layer(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  // Browsers can reject dimensions exceeding their maximum canvas size.
  context(canvas).getImageData(0, 0, 1, 1)
  return canvas
}

function encode(canvas: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob && blob.type === type) resolve(blob)
    else reject(new Error(`Could not export the image as ${type}.`))
  }, type, quality))
}

function cropLayer(input: HTMLCanvasElement | undefined, bounds: CropRect) {
  if (!input) return
  const { x, y, width, height } = bounds
  const target = layer(width, height)
  context(target).drawImage(input, x, y, width, height, 0, 0, width, height)
  return target
}

function drawSegment(current: DocumentLayers, stroke: Stroke, from: Stroke['points'][number], to: Stroke['points'][number]) {
  const targets = stroke.tool === 'eraser'
    ? [current.mask, current.markup]
    : [current[stroke.tool] ??= layer(current.image.naturalWidth, current.image.naturalHeight)]
  for (const target of targets) {
    if (!target) continue
    const ctx = context(target)
    ctx.save()
    ctx.translate(-current.origin.x, -current.origin.y)
    ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over'
    ctx.strokeStyle = stroke.tool === 'mask' ? '#38bdf8' : '#ff3030'
    ctx.fillStyle = ctx.strokeStyle
    ctx.lineWidth = stroke.width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    if (from.x === to.x && from.y === to.y) {
      ctx.arc(to.x, to.y, ctx.lineWidth / 2, 0, Math.PI * 2)
      ctx.fill()
    } else {
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      ctx.stroke()
    }
    ctx.restore()
  }
}

function hasPixels(data: Uint8ClampedArray) {
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true
  return false
}

function canvasHasPixels(canvas: HTMLCanvasElement) {
  const ctx = context(canvas)
  const rows = Math.max(1, Math.floor(262_144 / canvas.width))
  for (let y = 0; y < canvas.height; y += rows) {
    const height = Math.min(rows, canvas.height - y)
    if (hasPixels(ctx.getImageData(0, y, canvas.width, height).data)) return true
  }
  return false
}

const CanvasEditor = forwardRef<EditorHandle, EditorProps>(function CanvasEditor(
  { image, tool, brushSize, zoom, cropRatio, onZoomChange, onImageChange, onCropRectChange, onDirtyChange, onImageInfo, onDropImage }, ref,
) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const checkerboard = useRef<CanvasPattern | null>(null)
  const doc = useRef<DocumentLayers | null>(null)
  const history = useRef(new EditHistory())
  const pan = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(zoom)
  const active = useRef<ActivePointer | null>(null)
  const cropRect = useRef<CropRect | null>(null)
  const cropSnapshot = useRef<DocumentLayers | null>(null)
  const revision = useRef(0)
  const imageProp = useRef(image)
  imageProp.current = image
  const cropCallback = useRef(onCropRectChange)
  cropCallback.current = onCropRectChange
  const toolRef = useRef(tool)
  toolRef.current = tool
  const touches = useRef(new Set<number>())
  const multiTouch = useRef(false)
  const errorRef = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const infoCallback = useRef(onImageInfo)
  const dirtyCallback = useRef(onDirtyChange)
  const notifiedDirty = useRef(false)
  const hasEdits = useCallback(() => history.current.hasEdits() || (!!active.current?.stroke && active.current.stroke.tool !== 'eraser'), [])
  const notifyDirty = useCallback(() => {
    const dirty = hasEdits()
    if (dirty !== notifiedDirty.current) {
      notifiedDirty.current = dirty
      dirtyCallback.current?.(dirty)
    }
  }, [hasEdits])

  useLayoutEffect(() => {
    infoCallback.current = onImageInfo
    dirtyCallback.current = onDirtyChange
    pan.current = scalePan(pan.current, zoomRef.current, zoom)
    zoomRef.current = zoom
  }, [onDirtyChange, onImageInfo, zoom])

  const reportError = useCallback((cause: unknown) => {
    const message = cause instanceof Error ? cause.message : 'The image editor encountered an error.'
    errorRef.current = message
    setError(message)
  }, [])

  const transform = useCallback(() => {
    const node = container.current
    const current = doc.current
    if (!node || !current) return null
    const fit = fitTransform(current.image.naturalWidth, current.image.naturalHeight, node.clientWidth, node.clientHeight)
    const scale = fit.scale * zoomRef.current
    return {
      scale,
      x: (node.clientWidth - current.image.naturalWidth * scale) / 2 + pan.current.x,
      y: (node.clientHeight - current.image.naturalHeight * scale) / 2 + pan.current.y,
    }
  }, [])

  const redraw = useCallback(() => {
    const node = container.current
    const output = canvas.current
    if (!node || !output) return
    const width = node.clientWidth
    const height = node.clientHeight
    if (!width || !height) return
    const ratio = window.devicePixelRatio || 1
    const pixelWidth = Math.round(width * ratio)
    const pixelHeight = Math.round(height * ratio)
    if (output.width !== pixelWidth) output.width = pixelWidth
    if (output.height !== pixelHeight) output.height = pixelHeight
    const ctx = context(output)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    const current = doc.current
    const t = transform()
    if (!current || !t) return
    ctx.save()
    ctx.translate(t.x, t.y)
    ctx.scale(t.scale, t.scale)
    if (!checkerboard.current) {
      const tile = document.createElement('canvas')
      tile.width = 24
      tile.height = 24
      const tileContext = context(tile)
      tileContext.fillStyle = '#ddd'
      tileContext.fillRect(0, 0, 24, 24)
      tileContext.fillStyle = '#bbb'
      tileContext.fillRect(0, 0, 12, 12)
      tileContext.fillRect(12, 12, 12, 12)
      checkerboard.current = ctx.createPattern(tile, 'repeat')
      if (!checkerboard.current) throw new Error('Could not render the transparency checkerboard.')
    }
    ctx.fillStyle = checkerboard.current
    ctx.fillRect(0, 0, current.image.naturalWidth, current.image.naturalHeight)
    ctx.drawImage(current.image, 0, 0)
    if (current.mask) {
      ctx.globalAlpha = 0.5
      ctx.drawImage(current.mask, 0, 0)
      ctx.globalAlpha = 1
    }
    if (current.markup) ctx.drawImage(current.markup, 0, 0)
    ctx.restore()
    const crop = cropRect.current
    if (toolRef.current === 'crop' && crop) {
      const x = t.x + crop.x * t.scale
      const y = t.y + crop.y * t.scale
      const w = crop.width * t.scale
      const h = crop.height * t.scale
      const imageWidth = current.image.naturalWidth * t.scale
      const imageHeight = current.image.naturalHeight * t.scale
      ctx.save()
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
      ctx.fillRect(t.x, t.y, imageWidth, Math.max(0, y - t.y))
      ctx.fillRect(t.x, y + h, imageWidth, Math.max(0, t.y + imageHeight - y - h))
      ctx.fillRect(t.x, y, Math.max(0, x - t.x), h)
      ctx.fillRect(x + w, y, Math.max(0, t.x + imageWidth - x - w), h)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.strokeRect(x, y, w, h)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)'
      ctx.beginPath()
      for (const fraction of [1 / 3, 2 / 3]) {
        ctx.moveTo(x + w * fraction, y); ctx.lineTo(x + w * fraction, y + h)
        ctx.moveTo(x, y + h * fraction); ctx.lineTo(x + w, y + h * fraction)
      }
      ctx.stroke()
      for (const handle of handles) {
        const point = handlePoint(crop, handle)
        const hx = t.x + point.x * t.scale
        const hy = t.y + point.y * t.scale
        ctx.fillStyle = '#fff'
        ctx.strokeStyle = '#202124'
        ctx.fillRect(hx - 4, hy - 4, 8, 8)
        ctx.strokeRect(hx - 4, hy - 4, 8, 8)
      }
      ctx.restore()
    }
  }, [transform])

  useEffect(() => {
    const node = container.current
    if (!node) return
    const resize = () => { try { redraw() } catch (cause) { reportError(cause) } }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize)
    observer?.observe(node)
    window.addEventListener('resize', resize)
    resize()
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize) }
  }, [redraw, reportError])

  useEffect(() => {
    try { redraw() } catch (cause) { reportError(cause) }
  }, [zoom, redraw, reportError])

  useEffect(() => {
    if (doc.current?.source === image) return
    revision.current++
    cropSnapshot.current = null
    cropRect.current = null
    cropCallback.current(null)
    doc.current = null
    history.current.reset()
    active.current = null
    notifyDirty()
    touches.current.clear()
    multiTouch.current = false
    pan.current = { x: 0, y: 0 }
    errorRef.current = null
    setError(null)
    infoCallback.current?.(null)
    try { redraw() } catch (cause) { reportError(cause) }
    if (!image) return
    const url = URL.createObjectURL(image)
    const loaded = new Image()
    let disposed = false
    loaded.onload = () => {
      if (disposed) return
      try {
        if (!loaded.naturalWidth || !loaded.naturalHeight) throw new Error('The image has no dimensions.')
        doc.current = { source: image, image: loaded, origin: { x: 0, y: 0 } }
        if (toolRef.current === 'crop') {
          cropRect.current = fitCrop(loaded.naturalWidth, loaded.naturalHeight, cropRatioRef.current)
          cropCallback.current(cropRect.current)
        }
        infoCallback.current?.({ width: loaded.naturalWidth, height: loaded.naturalHeight })
        redraw()
      } catch (cause) { doc.current = null; reportError(cause) }
    }
    loaded.onerror = () => { if (!disposed) reportError(new Error('Could not load the selected image.')) }
    loaded.src = url
    return () => { disposed = true; loaded.onload = null; loaded.onerror = null; URL.revokeObjectURL(url) }
  }, [image, redraw, reportError, notifyDirty])

  const cropRatioRef = useRef(cropRatio)
  cropRatioRef.current = cropRatio

  const replay = useCallback(() => {
    const current = doc.current
    if (!current) return
    const strokes = history.current.visible()
    for (const tool of ['mask', 'markup'] as const) {
      const canvas = current[tool]
      if (!canvas) continue
      if (strokes.some(stroke => stroke.tool === tool)) context(canvas).clearRect(0, 0, canvas.width, canvas.height)
      else current[tool] = undefined
    }
    for (const stroke of strokes) {
      const first = stroke.points[0]
      if (!first) continue
      drawSegment(current, stroke, first, first)
      for (let i = 1; i < stroke.points.length; i++) drawSegment(current, stroke, stroke.points[i - 1], stroke.points[i])
    }
    redraw()
  }, [redraw])

  useEffect(() => {
    revision.current++
    const wasDrawing = !!active.current?.stroke
    active.current = null
    if (wasDrawing) notifyDirty()
    const current = doc.current
    cropRect.current = tool === 'crop' && current
      ? fitCrop(current.image.naturalWidth, current.image.naturalHeight, cropRatio)
      : null
    cropCallback.current(cropRect.current)
    try { if (wasDrawing) replay(); else redraw() } catch (cause) { reportError(cause) }
  }, [tool, cropRatio, redraw, replay, reportError, notifyDirty])

  const updateCrop = (rect: CropRect) => {
    cropRect.current = rect
    revision.current++
    cropCallback.current(rect)
    redraw()
  }

  useImperativeHandle(ref, () => ({
    async exportLayers(provider: Provider) {
      if (errorRef.current) throw new Error(errorRef.current)
      const current = doc.current
      if (!current) return null
      const { naturalWidth: width, naturalHeight: height } = current.image
      const markup = current.markup && canvasHasPixels(current.markup) ? current.markup : null
      if (provider === 'openai') validateOpenAIMarkupSize(width, height, () => !!markup)
      const maskData = current.mask && context(current.mask).getImageData(0, 0, width, height)
      const sourceType = current.source.type.toLowerCase().split(';')[0]
      let cachedSource: HTMLCanvasElement | undefined
      if (sourceType === 'image/gif') {
        const firstFrame = await createImageBitmap(current.source)
        try {
          cachedSource = layer(width, height)
          context(cachedSource).drawImage(firstFrame, 0, 0)
        } finally { firstFrame.close() }
      }
      const sourceCanvas = () => {
        if (!cachedSource) {
          cachedSource = layer(width, height)
          context(cachedSource).drawImage(current.image, 0, 0)
        }
        return cachedSource
      }
      const paintedMask = maskData && hasPixels(maskData.data)
      if (provider === 'gemini' && paintedMask) {
        validateGeminiMaskSource(width, height)
        if (sourceType !== 'image/jpeg') {
          const pixels = context(sourceCanvas()).getImageData(0, 0, width, height)
          validateGeminiMaskSource(width, height, pixels.data)
        }
      }
      const rasterize = sourceType === 'image/gif' || sourceType === 'image/svg+xml' ||
        (provider === 'openai' && paintedMask && sourceType !== 'image/png')
      const result: EditorLayers = {
        source: rasterize ? await encode(sourceCanvas()) : current.source,
      }
      if (paintedMask) {
        const output = layer(width, height)
        const ctx = context(output)
        const converted = ctx.createImageData(width, height)
        converted.data.set(convertMask(maskData.data, provider))
        ctx.putImageData(converted, 0, 0)
        result.mask = await encode(output)
      }
      if (markup) {
        if (provider === 'openai') result.markup = await encode(markup)
        else {
          const composite = sourceCanvas()
          context(composite).drawImage(markup, 0, 0)
          result.markedImage = sourceType === 'image/jpeg'
            ? await encode(composite, 'image/jpeg', 0.95)
            : await encode(composite)
        }
      }
      return result
    },
    hasEdits,
    undo() {
      try {
        revision.current++
        const wasDrawing = !!active.current?.stroke
        active.current = null
        const action = wasDrawing ? undefined : history.current.undo()
        notifyDirty()
        if (action?.tool === 'crop' && cropSnapshot.current) {
          doc.current = cropSnapshot.current
          cropSnapshot.current = null
          const restored = doc.current
          pan.current = { x: 0, y: 0 }
          zoomRef.current = 1
          onZoomChange(1)
          infoCallback.current?.({ width: restored.image.naturalWidth, height: restored.image.naturalHeight })
          if (toolRef.current === 'crop') {
            cropRect.current = fitCrop(restored.image.naturalWidth, restored.image.naturalHeight, cropRatioRef.current)
            cropCallback.current(cropRect.current)
          }
          onImageChange(restored.source, 'undo-crop')
        }
        replay()
      } catch (cause) { reportError(cause) }
    },
    clear() {
      try {
        revision.current++
        active.current = null
        history.current.clear()
        notifyDirty()
        replay()
      } catch (cause) { reportError(cause) }
    },
    fit() { pan.current = { x: 0, y: 0 }; onZoomChange(1); redraw() },
    async applyCrop() {
      const current = doc.current
      const selection = cropRect.current
      if (!current || current.source !== imageProp.current || !selection || selection.width <= 0 || selection.height <= 0 || toolRef.current !== 'crop' || active.current) return false
      const bounds = normalizeCrop(selection, current.image.naturalWidth, current.image.naturalHeight)
      if (bounds.x === 0 && bounds.y === 0 && bounds.width === current.image.naturalWidth && bounds.height === current.image.naturalHeight) return true
      const version = revision.current
      const sourceProp = imageProp.current
      try {
        const source = layer(bounds.width, bounds.height)
        const originalType = current.source.type.toLowerCase().split(';')[0]
        if (originalType === 'image/gif') {
          const firstFrame = await createImageBitmap(current.source)
          try {
            if (doc.current !== current || revision.current !== version || imageProp.current !== sourceProp) return false
            context(source).drawImage(firstFrame, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
          } finally { firstFrame.close() }
        } else {
          context(source).drawImage(current.image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height)
        }
        const type = ['image/png', 'image/jpeg', 'image/webp'].includes(originalType) ? originalType : 'image/png'
        let blob: Blob
        try { blob = await encode(source, type, type === 'image/jpeg' || type === 'image/webp' ? 0.95 : undefined) }
        catch (cause) {
          if (type === 'image/png') throw cause
          blob = await encode(source)
        }
        if (current.source instanceof File) {
          const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'
          const name = current.source.name.replace(/\.[^.]+$/, '') || 'image'
          blob = new File([blob], `${name}.${extension}`, { type: blob.type })
        }
        const loaded = await loadImage(blob)
        if (doc.current !== current || revision.current !== version || imageProp.current !== sourceProp) return false
        const next: DocumentLayers = {
          source: blob, image: loaded,
          mask: cropLayer(current.mask, bounds), markup: cropLayer(current.markup, bounds),
          origin: { x: current.origin.x + bounds.x, y: current.origin.y + bounds.y },
        }
        const previousPan = pan.current
        const previousZoom = zoomRef.current
        const nextCrop = fitCrop(bounds.width, bounds.height, cropRatioRef.current)
        doc.current = next
        pan.current = { x: 0, y: 0 }
        zoomRef.current = 1
        cropRect.current = nextCrop
        try { redraw() } catch (cause) {
          doc.current = current
          pan.current = previousPan
          zoomRef.current = previousZoom
          cropRect.current = selection
          throw cause
        }
        cropSnapshot.current = current
        history.current.crop()
        revision.current++
        if (!errorRef.current) setError(null)
        onZoomChange(1)
        cropCallback.current(nextCrop)
        infoCallback.current?.({ width: bounds.width, height: bounds.height })
        onImageChange(blob, 'crop')
        return true
      } catch (cause) {
        if (doc.current === current && revision.current === version && imageProp.current === sourceProp) {
          setError(cause instanceof Error ? cause.message : 'Could not crop the image.')
        }
        return false
      }
    },
  }), [hasEdits, notifyDirty, onImageChange, onZoomChange, redraw, replay, reportError])

  const cancelActive = () => {
    if (!active.current) return
    const wasDrawing = !!active.current.stroke
    const priorCrop = active.current.crop?.rect
    active.current = null
    if (wasDrawing) notifyDirty()
    if (wasDrawing) replay()
    if (priorCrop) updateCrop(priorCrop)
  }

  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerType === 'touch') {
      touches.current.add(event.pointerId)
      if (touches.current.size > 1) {
        multiTouch.current = true
        try {
          cancelActive()
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch (cause) { reportError(cause) }
      }
      if (multiTouch.current) return
    }
    if (!doc.current || active.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    const t = transform()
    if (!t || !t.scale) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    try {
      event.currentTarget.focus()
      if (tool === 'zoom') {
        const newZoom = Math.min(5, Math.max(0.1, zoomRef.current * (event.altKey ? 1 / 1.2 : 1.2)))
        pan.current = zoomPanAt(pan.current, zoomRef.current, newZoom, { x, y }, { width: rect.width, height: rect.height })
        zoomRef.current = newZoom
        onZoomChange(newZoom)
        redraw()
        return
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      if (tool === 'hand') active.current = { id: event.pointerId, x, y }
      else if (tool === 'crop') {
        const selection = cropRect.current
        if (!selection) return
        const point = imagePoint(x, y, t)
        const handle = nearestHandle(selection, point, (event.pointerType === 'touch' ? 18 : 10) / t.scale)
        const current = doc.current
        const full = selection.x === 0 && selection.y === 0 &&
          selection.width === current.image.naturalWidth && selection.height === current.image.naturalHeight
        const inside = point.x >= selection.x && point.x <= selection.x + selection.width &&
          point.y >= selection.y && point.y <= selection.y + selection.height
        const kind = handle ?? (inside && !full ? 'move' : 'draw')
        active.current = { id: event.pointerId, x, y, crop: { kind, start: point, rect: selection } }
      } else {
        const local = imagePoint(x, y, t)
        const point = { x: local.x + doc.current.origin.x, y: local.y + doc.current.origin.y }
        const stroke: Stroke = { tool, width: Math.max(1, brushSize), points: [point] }
        active.current = { id: event.pointerId, ...point, stroke }
        revision.current++
        drawSegment(doc.current, stroke, point, point)
        redraw()
        notifyDirty()
      }
    } catch (cause) { active.current = null; notifyDirty(); reportError(cause) }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = active.current
    if (!stroke || stroke.id !== event.pointerId) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    try {
      if (stroke.crop) {
        const t = transform()
        const current = doc.current
        if (!t || !t.scale || !current) return
        const point = imagePoint(x, y, t)
        const { kind, start, rect: initial } = stroke.crop
        const width = current.image.naturalWidth
        const height = current.image.naturalHeight
        const selection = kind === 'draw' ? makeCrop(start, point, width, height, cropRatioRef.current)
          : kind === 'move' ? moveCrop(initial, point.x - start.x, point.y - start.y, width, height)
          : resizeCrop(initial, kind, point, width, height, cropRatioRef.current)
        updateCrop(selection)
      } else if (!stroke.stroke) {
        pan.current.x += x - stroke.x
        pan.current.y += y - stroke.y
        stroke.x = x; stroke.y = y
        redraw()
      } else {
        const t = transform()
        if (!t || !t.scale) return
        const local = imagePoint(x, y, t)
        const current = doc.current
        if (!current) return
        const point = { x: local.x + current.origin.x, y: local.y + current.origin.y }
        drawSegment(current, stroke.stroke, { x: stroke.x, y: stroke.y }, point)
        stroke.stroke.points.push(point)
        stroke.x = point.x; stroke.y = point.y
        redraw()
      }
    } catch (cause) { active.current = null; notifyDirty(); reportError(cause) }
  }

  return <div ref={container} aria-label="Image editor" role="region"
    onDragOver={event => event.preventDefault()}
    onDrop={event => { event.preventDefault(); const file = Array.from(event.dataTransfer.files).find(item => item.type.startsWith('image/')); if (file) onDropImage?.(file) }}
    style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden', backgroundColor: '#202124' }}>
    <canvas ref={canvas} aria-label="Image editing canvas" tabIndex={0}
      aria-description={tool === 'crop' ? 'Drag to select or move the crop. Use arrow keys to move, Shift and arrow keys to resize.' : undefined}
      onKeyDown={event => {
        if (tool !== 'crop' || !cropRect.current || !doc.current) return
        const directions: Record<string, { x: number; y: number }> = {
          ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
          ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
        }
        const direction = directions[event.key]
        if (!direction) return
        event.preventDefault()
        const current = doc.current
        const selection = cropRect.current
        const ratio = cropRatioRef.current
        const dx = ratio === null ? direction.x : direction.x || direction.y * ratio
        const dy = ratio === null ? direction.y : dx / ratio
        try {
          updateCrop(event.shiftKey
            ? resizeCrop(selection, 'se', { x: selection.x + selection.width + dx, y: selection.y + selection.height + dy }, current.image.naturalWidth, current.image.naturalHeight, ratio)
            : moveCrop(selection, direction.x, direction.y, current.image.naturalWidth, current.image.naturalHeight))
        } catch (cause) { reportError(cause) }
      }}
      onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={event => {
        if (event.pointerType === 'touch') {
          touches.current.delete(event.pointerId)
          if (!touches.current.size) multiTouch.current = false
        }
        if (active.current?.id === event.pointerId) {
          if (active.current.stroke) history.current.push(active.current.stroke)
          active.current = null
          notifyDirty()
        }
      }}
      onPointerCancel={event => {
        if (event.pointerType === 'touch') {
          touches.current.delete(event.pointerId)
          if (!touches.current.size) multiTouch.current = false
        }
        if (active.current?.id === event.pointerId) {
          try { cancelActive() } catch (cause) { reportError(cause) }
        }
      }}
      onLostPointerCapture={event => {
        if (event.pointerType === 'touch') {
          touches.current.delete(event.pointerId)
          if (!touches.current.size) multiTouch.current = false
        }
        if (active.current?.id === event.pointerId) {
          try { cancelActive() } catch (cause) { reportError(cause) }
        }
      }}
      style={{ display: 'block', width: '100%', height: '100%', touchAction: 'none', cursor: tool === 'hand' ? 'grab' : tool === 'zoom' ? 'zoom-in' : 'crosshair' }} />
    {error && <div role="alert" style={{ position: 'absolute', top: 8, left: 8, background: '#531d1d', color: 'white', padding: 8 }}>{error}</div>}
  </div>
})

export default CanvasEditor
