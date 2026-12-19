import { describe, expect, it } from 'vitest'
import { compositeMaskedPixels } from './composite'

describe('masked image compositing', () => {
  it('preserves unpainted pixels and replaces only painted pixels when the provider changes the whole image', () => {
    const source = new Uint8ClampedArray([
      10, 20, 30, 255,
      40, 50, 60, 255,
      0, 0, 0, 255,
      200, 100, 0, 128,
      10, 20, 30, 255,
    ])
    const generated = new Uint8ClampedArray([
      200, 201, 202, 255,
      7, 8, 9, 255,
      200, 100, 50, 255,
      0, 100, 200, 64,
      0, 0, 0, 0,
    ])
    const selection = new Uint8ClampedArray([
      0, 0, 0, 0,
      0, 0, 0, 255,
      0, 0, 0, 128,
      0, 0, 0, 128,
      0, 0, 0, 255,
    ])

    compositeMaskedPixels(source, generated, selection)

    expect([...source]).toEqual([
      10, 20, 30, 255,
      7, 8, 9, 255,
      100, 50, 25, 255,
      133, 100, 67, 96,
      0, 0, 0, 0,
    ])
  })
})
