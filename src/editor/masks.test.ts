import { describe, expect, it } from 'vitest'
import { convertMask, fitTransform, imagePoint, EditHistory, validateGeminiMaskSource, validateOpenAIMarkupSize, scalePan } from './masks'

describe('mask export', () => {
  it('makes painted pixels transparent for OpenAI and white for Gemini', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 0, 255, 0, 0, 128, 255, 0, 0, 255])
    expect([...convertMask(rgba, 'openai')]).toEqual([
      0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0,
    ])
    expect([...convertMask(rgba, 'gemini')]).toEqual([
      0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255,
    ])
  })

  it('treats erased pixels as unpainted', () => {
    expect([...convertMask(new Uint8ClampedArray([255, 0, 0, 0]), 'gemini')])
      .toEqual([0, 0, 0, 255])
  })
})

describe('edit history', () => {
  it('undoes clearing and strokes without storing pixel buffers', () => {
    const history = new EditHistory()
    const stroke = { tool: 'mask' as const, width: 12, points: [{ x: 2, y: 3 }] }
    history.push(stroke)
    expect(history.hasEdits()).toBe(true)
    history.clear()
    expect(history.hasEdits()).toBe(false)
    history.undo()
    expect(history.visible()).toEqual([stroke])
    history.undo()
    expect(history.hasEdits()).toBe(false)
    expect(history.visible()).toEqual([])
  })

  it('retains compact strokes and restores an erased stroke through undo', () => {
    const history = new EditHistory()
    for (let i = 0; i < 30; i++) {
      history.push({ tool: 'mask', width: 2, points: [{ x: i, y: 0 }] })
    }
    history.push({ tool: 'eraser', width: 5, points: [{ x: 1, y: 0 }] })
    history.undo()
    expect(history.visible()).toHaveLength(30)
    expect(history.visible()[0].points).toEqual([{ x: 0, y: 0 }])
  })

  it('undoes strokes after a crop before returning the crop marker', () => {
    const history = new EditHistory()
    const before = { tool: 'mask' as const, width: 4, points: [{ x: 10, y: 10 }] }
    const after = { tool: 'markup' as const, width: 3, points: [{ x: 15, y: 15 }] }
    history.push(before)
    history.crop()
    history.push(after)
    expect(history.visible()).toEqual([before, after])
    expect(history.undo()?.tool).toBe('markup')
    expect(history.undo()?.tool).toBe('crop')
    expect(history.visible()).toEqual([before])
  })

  it('retains only the latest crop marker and keeps clear undoable', () => {
    const history = new EditHistory()
    const stroke = { tool: 'mask' as const, width: 2, points: [{ x: 2, y: 2 }] }
    history.push(stroke)
    history.crop()
    history.clear()
    history.crop()
    expect(history.undo()?.tool).toBe('crop')
    expect(history.hasEdits()).toBe(false)
    expect(history.undo()?.tool).toBe('clear')
    expect(history.visible()).toEqual([stroke])
    expect(history.undo()?.tool).toBe('mask')
  })

  it('drops all drawing actions when switching images', () => {
    const history = new EditHistory()
    history.push({ tool: 'markup', width: 4, points: [{ x: 1, y: 2 }] })
    history.reset()
    expect(history.hasEdits()).toBe(false)
    expect(history.visible()).toEqual([])
  })
})

describe('OpenAI markup dimensions', () => {
  it.each([[4097, 4096], [6000, 4000], [8192, 8192]])(
    'rejects painted markup on an image of %i × %i pixels',
    (width, height) => {
      expect(() => validateOpenAIMarkupSize(width, height, () => true)).toThrow(/16,777,216/)
    },
  )

  it('accepts painted markup exactly at the pixel limit', () => {
    expect(() => validateOpenAIMarkupSize(4096, 4096, () => true)).not.toThrow()
  })

  it('allows large images when all markup has been erased', () => {
    expect(() => validateOpenAIMarkupSize(8192, 8192, () => false)).not.toThrow()
  })
})

describe('Gemini mask source', () => {
  it('rejects images outside pixel budget or aspect ratio', () => {
    expect(() => validateGeminiMaskSource(511, 512)).toThrow(/512/)
    expect(() => validateGeminiMaskSource(2049, 2048)).toThrow(/2048/)
    expect(() => validateGeminiMaskSource(4096, 256)).toThrow(/8:1/)
    expect(() => validateGeminiMaskSource(512, 512)).not.toThrow()
    expect(() => validateGeminiMaskSource(2048, 2048)).not.toThrow()
  })

  it('rejects any nonopaque source pixel', () => {
    expect(() => validateGeminiMaskSource(512, 512, new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 254]))).toThrow(/opaque/i)
    expect(() => validateGeminiMaskSource(512, 512, new Uint8ClampedArray([0, 0, 0, 255]))).not.toThrow()
  })
})

describe('canvas geometry', () => {
  it('fits and centers the image without cropping', () => {
    expect(fitTransform(1000, 500, 400, 400)).toEqual({ scale: 0.4, x: 0, y: 100 })
  })

  it('maps viewport coordinates through zoom and pan to image pixels', () => {
    expect(imagePoint(250, 175, { scale: 2, x: 50, y: 25 })).toEqual({ x: 100, y: 75 })
  })

  it('preserves the image point at the viewport center while zooming', () => {
    expect(scalePan({ x: 80, y: -20 }, 1, 2)).toEqual({ x: 160, y: -40 })
  })
})
