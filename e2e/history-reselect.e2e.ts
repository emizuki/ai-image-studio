import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test(`keeps the footer in view while editor and library panes scroll at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')

    const footer = page.getByRole('contentinfo')
    const expectFooterInViewport = async () => {
      await expect(footer).toBeVisible()
      const bounds = await footer.boundingBox()
      expect(bounds).not.toBeNull()
      expect(bounds!.y).toBeGreaterThanOrEqual(0)
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height)
    }
    const scrollPane = async (pane: Locator) => {
      await expect.poll(() => pane.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
      await pane.hover()
      await page.mouse.wheel(0, 600)
      await expect.poll(() => pane.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await expectFooterInViewport()
    }
    const tryDocumentScroll = async () => {
      await footer.hover()
      await page.mouse.wheel(0, 1000)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)).toBeLessThanOrEqual(1)
      await expectFooterInViewport()
    }

    await expectFooterInViewport()
    await tryDocumentScroll()
    await page.getByText('Advanced settings', { exact: true }).click()
    await scrollPane(page.getByRole('complementary', { name: 'Inspector' }))

    await page.getByRole('link', { name: 'Library' }).click()
    const library = page.getByRole('main', { name: 'Recent creations' })
    await expect(library).toBeVisible()
    const image = readFileSync(resolve(process.cwd(), 'public/pwa-512.png')).toString('base64')
    const backup = {
      version: 1,
      items: Array.from({ length: 30 }, (_, index) => ({
        id: `footer-fixture-${index}`,
        createdAt: 1700000000000 + index,
        provider: 'openai',
        model: 'gpt-image-1',
        mode: 'generate',
        prompt: `Footer fixture ${index}`,
        image: { type: 'image/png', base64: image },
        options: {
          size: 'auto', quality: 'auto', count: 1, outputFormat: 'png', background: 'auto',
          moderation: 'auto', compression: 100, complexity: 'high', frameCount: 9,
          frameDurationMs: 200, svgModel: 'gpt-6.1-sol', svgReasoningEffort: 'high',
          stream: false, partialImages: 2, aspectRatio: 'auto', imageSize: '1K',
        },
      })),
    }
    await page.locator('input[type="file"][accept*="application/json"]').setInputFiles({
      name: 'footer-history.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
    })
    await expect(page.getByRole('button', { name: 'Open history image: Footer fixture 0' })).toBeAttached()
    await tryDocumentScroll()
    await scrollPane(library)
  })
}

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
  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
  await page.locator('input[type="file"][accept*="application/json"]').setInputFiles({
    name: 'history.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  })

  const tile = page.getByRole('button', { name: 'Open history image: History reselection fixture' })
  await expect(tile).toBeVisible()
  await tile.click()
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeHidden()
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

  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
  await page.getByRole('link', { name: 'Editor' }).click()
  await expect(dimensions).toBeVisible()
  await expect.poll(centerPixel).toEqual(painted)

  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
  const cancelDialog = page.waitForEvent('dialog')
  const cancelClick = tile.click()
  const canceled = await cancelDialog
  expect(canceled.type()).toBe('confirm')
  expect(canceled.message()).toMatch(/discard.*brush strokes/i)
  await canceled.dismiss()
  await cancelClick
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
  await page.getByRole('link', { name: 'Editor' }).click()
  await expect(dimensions).toBeVisible()
  await expect.poll(centerPixel).toEqual(painted)

  await page.getByRole('link', { name: 'Library' }).click()
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
  const acceptDialog = page.waitForEvent('dialog')
  const acceptClick = tile.click()
  const accepted = await acceptDialog
  expect(accepted.type()).toBe('confirm')
  await accepted.accept()
  await acceptClick
  await expect(page.getByRole('main', { name: 'Recent creations' })).toBeHidden()
  await expect(dimensions).toBeVisible()
  await expect.poll(centerPixel).toEqual(original)

  for (let i = 0; i < 2; i++) {
    await page.getByRole('link', { name: 'Library' }).click()
    await expect(page.getByRole('main', { name: 'Recent creations' })).toBeVisible()
    await tile.click()
    await expect(page.getByRole('main', { name: 'Recent creations' })).toBeHidden()
    await expect(dimensions).toBeVisible()
    await expect.poll(centerPixel).toEqual(original)
  }
})
