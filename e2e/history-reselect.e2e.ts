import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('reselecting a history image preserves canceled strokes and restores the original when discarded', async ({ page }) => {
  // This flow must never make a provider request, even if a future UI change initiates one.
  await page.route(/^https:\/\/(api\.openai\.com|generativelanguage\.googleapis\.com)\//, route => route.abort())
  await page.goto('/')

  const image = readFileSync(resolve(process.cwd(), 'public/pwa-512.png'))
  const backup = {
    version: 1,
    items: [{
      id: 'history-reselect-fixture',
      createdAt: 1700000000000,
      provider: 'openai',
      model: 'gpt-image-1',
      mode: 'generate',
      prompt: 'History reselection fixture',
      image: { type: 'image/png', base64: image.toString('base64') },
      options: {
        size: 'auto', quality: 'auto', count: 1, outputFormat: 'png', background: 'auto',
        moderation: 'auto', compression: 100, complexity: 'high', frameCount: 9,
        frameDurationMs: 200, svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'high',
        stream: false, partialImages: 2, aspectRatio: 'auto', imageSize: '1K',
      },
    }],
  }
  await page.locator('input[type="file"][accept*="application/json"]').setInputFiles({
    name: 'history.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })

  const tile = page.getByRole('button', { name: 'Open history image: History reselection fixture' })
  await expect(tile).toBeVisible()
  await tile.click()
  const dimensions = page.getByText('512 × 512 PX', { exact: true })
  await expect(dimensions).toBeVisible()

  const canvas = page.getByLabel('Image editing canvas')
  const centerPixel = () => canvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext('2d')!
    return Array.from(ctx.getImageData(Math.floor(element.width / 2), Math.floor(element.height / 2), 1, 1).data)
  })
  const original = await centerPixel()
  await page.getByRole('button', { name: 'Mask brush' }).click()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('Image editing canvas has no visible bounds')
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x - 20, y)
  await page.mouse.down()
  await page.mouse.move(x + 20, y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(centerPixel).not.toEqual(original)
  const painted = await centerPixel()

  const cancelDialog = page.waitForEvent('dialog')
  const cancelClick = tile.click()
  const canceled = await cancelDialog
  expect(canceled.type()).toBe('confirm')
  expect(canceled.message()).toMatch(/discard.*brush strokes/i)
  await canceled.dismiss()
  await cancelClick
  await expect.poll(centerPixel).toEqual(painted)
  await expect(dimensions).toBeVisible()

  const acceptDialog = page.waitForEvent('dialog')
  const acceptClick = tile.click()
  const accepted = await acceptDialog
  expect(accepted.type()).toBe('confirm')
  await accepted.accept()
  await acceptClick
  await expect(dimensions).toBeVisible()
  await expect.poll(centerPixel).toEqual(original)

  for (let i = 0; i < 2; i++) {
    await tile.click()
    await expect(dimensions).toBeVisible()
    await expect.poll(centerPixel).toEqual(original)
  }
})
