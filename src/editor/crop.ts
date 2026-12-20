import type { CropRect } from '../types'

export type CropHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'

type Point = { x: number; y: number }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function fitCrop(width: number, height: number, ratio: number | null): CropRect {
  if (ratio === null) return { x: 0, y: 0, width, height }
  const cropWidth = Math.min(width, height * ratio)
  const cropHeight = cropWidth / ratio
  return { x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight }
}

export function moveCrop(rect: CropRect, dx: number, dy: number, width: number, height: number): CropRect {
  return {
    ...rect,
    x: clamp(rect.x + dx, 0, width - rect.width),
    y: clamp(rect.y + dy, 0, height - rect.height),
  }
}

export function makeCrop(start: Point, end: Point, width: number, height: number, ratio: number | null): CropRect {
  const x = clamp(start.x, 0, width)
  const y = clamp(start.y, 0, height)
  const dx = clamp(end.x, 0, width) - x
  const dy = clamp(end.y, 0, height) - y
  let cropWidth = Math.abs(dx)
  let cropHeight = Math.abs(dy)
  if (ratio !== null) {
    cropWidth = Math.min(cropWidth, cropHeight * ratio)
    cropHeight = cropWidth / ratio
  }
  return { x: dx < 0 ? x - cropWidth : x, y: dy < 0 ? y - cropHeight : y, width: cropWidth, height: cropHeight }
}

export function resizeCrop(
  rect: CropRect,
  handle: CropHandle,
  point: Point,
  width: number,
  height: number,
  ratio: number | null,
): CropRect {
  const left = rect.x
  const right = rect.x + rect.width
  const top = rect.y
  const bottom = rect.y + rect.height
  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')

  if (ratio === null) {
    const x1 = west ? clamp(point.x, 0, right) : left
    const x2 = east ? clamp(point.x, left, width) : right
    const y1 = north ? clamp(point.y, 0, bottom) : top
    const y2 = south ? clamp(point.y, top, height) : bottom
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
  }

  if ((west || east) && (north || south)) {
    const anchorX = west ? right : left
    const anchorY = north ? bottom : top
    const availableWidth = west ? anchorX : width - anchorX
    const availableHeight = north ? anchorY : height - anchorY
    const desiredWidth = west ? anchorX - point.x : point.x - anchorX
    const desiredHeight = north ? anchorY - point.y : point.y - anchorY
    const cropWidth = Math.max(0, Math.min(desiredWidth, desiredHeight * ratio, availableWidth, availableHeight * ratio))
    const cropHeight = cropWidth / ratio
    return { x: west ? anchorX - cropWidth : anchorX, y: north ? anchorY - cropHeight : anchorY, width: cropWidth, height: cropHeight }
  }

  if (west || east) {
    const anchorX = west ? right : left
    const centerY = (top + bottom) / 2
    const desiredWidth = west ? anchorX - point.x : point.x - anchorX
    const cropWidth = Math.max(0, Math.min(desiredWidth, west ? anchorX : width - anchorX, 2 * Math.min(centerY, height - centerY) * ratio))
    const cropHeight = cropWidth / ratio
    return { x: west ? anchorX - cropWidth : anchorX, y: centerY - cropHeight / 2, width: cropWidth, height: cropHeight }
  }

  const anchorY = north ? bottom : top
  const centerX = (left + right) / 2
  const desiredHeight = north ? anchorY - point.y : point.y - anchorY
  const cropHeight = Math.max(0, Math.min(desiredHeight, north ? anchorY : height - anchorY, 2 * Math.min(centerX, width - centerX) / ratio))
  const cropWidth = cropHeight * ratio
  return { x: centerX - cropWidth / 2, y: north ? anchorY - cropHeight : anchorY, width: cropWidth, height: cropHeight }
}

export function normalizeCrop(rect: CropRect, width: number, height: number): CropRect {
  const x = clamp(Math.round(rect.x), 0, width - 1)
  const y = clamp(Math.round(rect.y), 0, height - 1)
  const right = clamp(Math.round(rect.x + rect.width), x + 1, width)
  const bottom = clamp(Math.round(rect.y + rect.height), y + 1, height)
  return { x, y, width: right - x, height: bottom - y }
}

export function zoomPanAt(pan: Point, oldZoom: number, newZoom: number, pointer: Point, viewport: { width: number; height: number }): Point {
  const scale = newZoom / oldZoom
  const x = pointer.x - viewport.width / 2
  const y = pointer.y - viewport.height / 2
  return { x: x - (x - pan.x) * scale, y: y - (y - pan.y) * scale }
}
