import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { EditorHandle, EditorLayers, EditorProps, Provider } from '../types'
import { convertMask, EditHistory, fitTransform, imagePoint, scalePan, validateGeminiMaskSource, validateOpenAIMarkupSize } from './masks'
import type { Stroke } from './masks'

type DocumentLayers = { source: Blob; image: HTMLImageElement; mask: HTMLCanvasElement; markup: HTMLCanvasElement }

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

function drawSegment(current: DocumentLayers, stroke: Stroke, from: Stroke['points'][number], to: Stroke['points'][number]) {
  const targets = stroke.tool === 'eraser' ? [current.mask, current.markup] : [stroke.tool === 'mask' ? current.mask : current.markup]
  for (const target of targets) {
    const ctx = context(target)
    ctx.save()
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
  { image, tool, brushSize, zoom, onZoomChange, onImageInfo, onDropImage }, ref,
) {
  const container = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const checkerboard = useRef<CanvasPattern | null>(null)
  const doc = useRef<DocumentLayers | null>(null)
  const history = useRef(new EditHistory())
  const pan = useRef({ x: 0, y: 0 })
  const zoomRef = useRef(zoom)
  const active = useRef<{ id: number; x: number; y: number; stroke?: Stroke } | null>(null)
  const touches = useRef(new Set<number>())
  const multiTouch = useRef(false)
  const errorRef = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const infoCallback = useRef(onImageInfo)

  useLayoutEffect(() => {
    infoCallback.current = onImageInfo
    pan.current = scalePan(pan.current, zoomRef.current, zoom)
    zoomRef.current = zoom
  }, [onImageInfo, zoom])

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
    ctx.globalAlpha = 0.5
    ctx.drawImage(current.mask, 0, 0)
    ctx.globalAlpha = 1
    ctx.drawImage(current.markup, 0, 0)
    ctx.restore()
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
    doc.current = null
    history.current.reset()
    active.current = null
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
        doc.current = { source: image, image: loaded, mask: layer(loaded.naturalWidth, loaded.naturalHeight), markup: layer(loaded.naturalWidth, loaded.naturalHeight) }
        infoCallback.current?.({ width: loaded.naturalWidth, height: loaded.naturalHeight })
        redraw()
      } catch (cause) { doc.current = null; reportError(cause) }
    }
    loaded.onerror = () => { if (!disposed) reportError(new Error('Could not load the selected image.')) }
    loaded.src = url
    return () => { disposed = true; loaded.onload = null; loaded.onerror = null; URL.revokeObjectURL(url) }
  }, [image, redraw, reportError])

  const replay = useCallback(() => {
    const current = doc.current
    if (!current) return
    context(current.mask).clearRect(0, 0, current.mask.width, current.mask.height)
    context(current.markup).clearRect(0, 0, current.markup.width, current.markup.height)
    for (const stroke of history.current.visible()) {
      const first = stroke.points[0]
      if (!first) continue
      drawSegment(current, stroke, first, first)
      for (let i = 1; i < stroke.points.length; i++) drawSegment(current, stroke, stroke.points[i - 1], stroke.points[i])
    }
    redraw()
  }, [redraw])

  useImperativeHandle(ref, () => ({
    async exportLayers(provider: Provider) {
      if (errorRef.current) throw new Error(errorRef.current)
      const current = doc.current
      if (!current) return null
      const { width, height } = current.mask
      if (provider === 'openai') {
        validateOpenAIMarkupSize(width, height, () => {
          const mayContainMarkup = active.current?.stroke?.tool === 'markup' ||
            history.current.visible().some(stroke => stroke.tool === 'markup')
          return mayContainMarkup && canvasHasPixels(current.markup)
        })
      }
      const maskData = context(current.mask).getImageData(0, 0, width, height)
      const markupData = context(current.markup).getImageData(0, 0, width, height)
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
      const paintedMask = hasPixels(maskData.data)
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
      if (hasPixels(markupData.data)) {
        if (provider === 'openai') result.markup = await encode(current.markup)
        else {
          const composite = sourceCanvas()
          context(composite).drawImage(current.markup, 0, 0)
          result.markedImage = sourceType === 'image/jpeg'
            ? await encode(composite, 'image/jpeg', 0.95)
            : await encode(composite)
        }
      }
      return result
    },
    hasEdits() { return history.current.hasEdits() || (!!active.current?.stroke && active.current.stroke.tool !== 'eraser') },
    undo() {
      try {
        const wasDrawing = !!active.current?.stroke
        active.current = null
        if (!wasDrawing) history.current.undo()
        replay()
      } catch (cause) { reportError(cause) }
    },
    clear() {
      try {
        active.current = null
        history.current.clear()
        replay()
      } catch (cause) { reportError(cause) }
    },
    fit() { pan.current = { x: 0, y: 0 }; onZoomChange(1); redraw() },
  }), [onZoomChange, redraw, replay, reportError])

  const cancelActive = () => {
    if (!active.current) return
    const wasDrawing = !!active.current.stroke
    active.current = null
    if (wasDrawing) replay()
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
      event.currentTarget.setPointerCapture(event.pointerId)
      if (tool === 'hand') active.current = { id: event.pointerId, x, y }
      else {
        const point = imagePoint(x, y, t)
        const stroke: Stroke = { tool, width: Math.max(1, brushSize), points: [point] }
        active.current = { id: event.pointerId, ...point, stroke }
        drawSegment(doc.current, stroke, point, point)
        redraw()
      }
    } catch (cause) { active.current = null; reportError(cause) }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = active.current
    if (!stroke || stroke.id !== event.pointerId) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    try {
      if (!stroke.stroke) {
        pan.current.x += x - stroke.x
        pan.current.y += y - stroke.y
        stroke.x = x; stroke.y = y
        redraw()
      } else {
        const t = transform()
        if (!t || !t.scale) return
        const point = imagePoint(x, y, t)
        const current = doc.current
        if (!current) return
        drawSegment(current, stroke.stroke, { x: stroke.x, y: stroke.y }, point)
        stroke.stroke.points.push(point)
        stroke.x = point.x; stroke.y = point.y
        redraw()
      }
    } catch (cause) { active.current = null; reportError(cause) }
  }

  return <div ref={container} aria-label="Image editor" role="region"
    onDragOver={event => event.preventDefault()}
    onDrop={event => { event.preventDefault(); const file = Array.from(event.dataTransfer.files).find(item => item.type.startsWith('image/')); if (file) onDropImage?.(file) }}
    style={{ position: 'relative', width: '100%', height: '100%', minHeight: 300, overflow: 'hidden', backgroundColor: '#202124' }}>
    <canvas ref={canvas} aria-label="Image editing canvas" onPointerDown={pointerDown} onPointerMove={pointerMove}
      onPointerUp={event => {
        if (event.pointerType === 'touch') {
          touches.current.delete(event.pointerId)
          if (!touches.current.size) multiTouch.current = false
        }
        if (active.current?.id === event.pointerId) {
          if (active.current.stroke) history.current.push(active.current.stroke)
          active.current = null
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
      style={{ display: 'block', width: '100%', height: '100%', touchAction: 'none', cursor: tool === 'hand' ? 'grab' : 'crosshair' }} />
    {error && <div role="alert" style={{ position: 'absolute', top: 8, left: 8, background: '#531d1d', color: 'white', padding: 8 }}>{error}</div>}
  </div>
})

export default CanvasEditor
