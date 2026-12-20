import { describe, expect, it } from 'vitest'
import { fitCrop, makeCrop, moveCrop, normalizeCrop, resizeCrop, zoomPanAt } from './crop'
import type { CropHandle } from './crop'

describe('crop geometry', () => {
  it('fits the largest centered crop for portrait, landscape and free ratios', () => {
    expect(fitCrop(400, 200, null)).toEqual({ x: 0, y: 0, width: 400, height: 200 })
    expect(fitCrop(400, 200, 1)).toEqual({ x: 100, y: 0, width: 200, height: 200 })
    expect(fitCrop(200, 400, 2)).toEqual({ x: 0, y: 150, width: 200, height: 100 })
  })

  it('draws free selections in any direction and clamps to the image', () => {
    expect(makeCrop({ x: 80, y: 70 }, { x: -10, y: 20 }, 100, 100, null))
      .toEqual({ x: 0, y: 20, width: 80, height: 50 })
    expect(makeCrop({ x: 20, y: 30 }, { x: 120, y: 150 }, 100, 100, null))
      .toEqual({ x: 20, y: 30, width: 80, height: 70 })
  })

  it('draws fixed-ratio selections anchored at the drag start', () => {
    expect(makeCrop({ x: 80, y: 80 }, { x: 20, y: 40 }, 100, 100, 2))
      .toEqual({ x: 20, y: 50, width: 60, height: 30 })
    expect(makeCrop({ x: 20, y: 20 }, { x: 120, y: 100 }, 100, 100, 2))
      .toEqual({ x: 20, y: 20, width: 80, height: 40 })
  })

  it('moves without changing size and stops at all image edges', () => {
    const rect = { x: 20, y: 30, width: 40, height: 50 }
    expect(moveCrop(rect, -100, -100, 100, 100)).toEqual({ x: 0, y: 0, width: 40, height: 50 })
    expect(moveCrop(rect, 100, 100, 100, 100)).toEqual({ x: 60, y: 50, width: 40, height: 50 })
  })

  it.each<[CropHandle, { x: number; y: number }, { x: number; y: number; width: number; height: number }]>([
    ['n', { x: 0, y: 10 }, { x: 20, y: 10, width: 40, height: 50 }],
    ['ne', { x: 90, y: 10 }, { x: 20, y: 10, width: 70, height: 50 }],
    ['e', { x: 90, y: 0 }, { x: 20, y: 20, width: 70, height: 40 }],
    ['se', { x: 90, y: 80 }, { x: 20, y: 20, width: 70, height: 60 }],
    ['s', { x: 0, y: 80 }, { x: 20, y: 20, width: 40, height: 60 }],
    ['sw', { x: 10, y: 80 }, { x: 10, y: 20, width: 50, height: 60 }],
    ['w', { x: 10, y: 0 }, { x: 10, y: 20, width: 50, height: 40 }],
    ['nw', { x: 10, y: 10 }, { x: 10, y: 10, width: 50, height: 50 }],
  ])('resizes the %s handle with the opposite edges fixed', (handle, point, expected) => {
    expect(resizeCrop({ x: 20, y: 20, width: 40, height: 40 }, handle, point, 100, 100, null)).toEqual(expected)
  })

  it('keeps fixed-ratio corner and side resizes inside bounds', () => {
    expect(resizeCrop({ x: 20, y: 20, width: 40, height: 40 }, 'se', { x: 150, y: 150 }, 100, 100, 1))
      .toEqual({ x: 20, y: 20, width: 80, height: 80 })
    expect(resizeCrop({ x: 20, y: 20, width: 40, height: 40 }, 'e', { x: 100, y: 40 }, 100, 100, 1))
      .toEqual({ x: 20, y: 0, width: 80, height: 80 })
  })

  it('rounds and clamps to a nonempty integer pixel crop, including at the far edge', () => {
    expect(normalizeCrop({ x: 9.8, y: 9.9, width: 0.1, height: 0.1 }, 10, 10))
      .toEqual({ x: 9, y: 9, width: 1, height: 1 })
    expect(normalizeCrop({ x: -2, y: 1.4, width: 20, height: 3.2 }, 10, 10))
      .toEqual({ x: 0, y: 1, width: 10, height: 4 })
  })

  it('keeps the image point under an off-center cursor anchored while zooming', () => {
    expect(zoomPanAt({ x: 30, y: -20 }, 1, 2, { x: 300, y: 100 }, { width: 400, height: 300 }))
      .toEqual({ x: -40, y: 10 })
    expect(zoomPanAt({ x: -40, y: 10 }, 2, 1, { x: 300, y: 100 }, { width: 400, height: 300 }))
      .toEqual({ x: 30, y: -20 })
  })
})
