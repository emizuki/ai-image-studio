import type { GeneratedImage } from '../types'

/** Blends generated pixels into the source only where the brush has coverage. */
export function compositeMaskedPixels(source: Uint8ClampedArray, generated: Uint8ClampedArray, selection: Uint8ClampedArray): void {
  for (let i = 0; i < source.length; i += 4) {
    const coverage = selection[i + 3]
    if (coverage === 0) continue
    if (coverage === 255) {
      source[i] = generated[i]
      source[i + 1] = generated[i + 1]
      source[i + 2] = generated[i + 2]
      source[i + 3] = generated[i + 3]
      continue
    }
    const originalWeight = source[i + 3] * (255 - coverage)
    const generatedWeight = generated[i + 3] * coverage
    const alpha = originalWeight + generatedWeight
    if (alpha === 0) {
      source[i] = source[i + 1] = source[i + 2] = source[i + 3] = 0
      continue
    }
    for (let channel = 0; channel < 3; channel++) {
      source[i + channel] = (source[i + channel] * originalWeight + generated[i + channel] * generatedWeight) / alpha
    }
    source[i + 3] = alpha / 255
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob && blob.type === type) resolve(blob)
    else reject(new Error(`Could not export the masked image as ${type}.`))
  }, type, quality))
}

/** Provider masks guide generation; this enforces the brush selection on the final image. */
export async function compositeMaskedImages(
  source: Blob,
  selection: ImageData,
  images: GeneratedImage[],
  compression: number,
  signal: AbortSignal,
): Promise<{ images: GeneratedImage[]; aspectChanged: boolean }> {
  const original = await createImageBitmap(source)
  const canvas = document.createElement('canvas')
  try {
    if (original.width !== selection.width || original.height !== selection.height) {
      throw new Error('The source image dimensions do not match the mask.')
    }
    canvas.width = original.width
    canvas.height = original.height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas is unavailable in this browser.')
    const output: GeneratedImage[] = []
    let aspectChanged = false
    for (const image of images) {
      signal.throwIfAborted()
      const edited = await createImageBitmap(image.blob)
      try {
        if (Math.abs(original.width * edited.height - original.height * edited.width) >
            Math.max(original.width, original.height, edited.width, edited.height)) aspectChanged = true
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(original, 0, 0)
        const originalPixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(edited, 0, 0, canvas.width, canvas.height)
        const editedPixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
        compositeMaskedPixels(originalPixels.data, editedPixels.data, selection.data)
        ctx.putImageData(originalPixels, 0, 0)
        const blob = await encode(canvas, image.blob.type, compression / 100)
        signal.throwIfAborted()
        output.push({ ...image, blob })
      } finally {
        edited.close()
      }
    }
    return { images: output, aspectChanged }
  } finally {
    original.close()
    canvas.width = 0
    canvas.height = 0
  }
}
