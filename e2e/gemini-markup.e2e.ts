import { expect, test } from '@playwright/test'

test('a large Gemini markup edit is not rejected by the OpenAI limit', async ({ page }) => {
  let requests = 0
  await page.route('https://generativelanguage.googleapis.com/**', async route => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'x-goog-api-key, content-type',
    }
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }
    requests++
    await route.fulfill({ status: 400, headers, json: { error: { message: 'Simulated Gemini response' } } })
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'API keys' }).click()
  await page.getByLabel('Gemini API key').fill('test-only-key')
  await page.getByRole('button', { name: 'Save keys' }).click()
  await page.getByLabel('Provider').selectOption('gemini')
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 4097
    canvas.height = 4096
    const context = canvas.getContext('2d')!
    context.fillStyle = '#ddd'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1]
  })
  await page.locator('input[accept="image/png,image/jpeg,image/webp"]:not([multiple])').setInputFiles({
    name: 'large.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(image, 'base64'),
  })
  await expect(page.getByText('4097 × 4096 px', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Markup brush' }).click()
  const canvas = page.getByLabel('Image editing canvas')
  const box = await canvas.boundingBox()
  if (!box) throw new Error('Image editing canvas is not visible')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x - 20, y)
  await page.mouse.down()
  await page.mouse.move(x + 20, y, { steps: 8 })
  await page.mouse.up()
  await page.getByLabel('Prompt').fill('Edit the marked area')
  await page.getByRole('button', { name: 'Apply edit' }).click()
  await expect(page.getByRole('alert')).toContainText('Simulated Gemini response', { timeout: 20_000 })
  expect(requests).toBe(1)
})
