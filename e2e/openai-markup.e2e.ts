import { expect, test } from '@playwright/test'

test('large OpenAI markup is blocked, but erased markup and mask-only edits can be submitted', async ({ page }) => {
  test.setTimeout(120_000)
  let openaiPosts = 0

  // Block every non-local request, including unexpected provider endpoints.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' || url.hostname === 'localhost') {
      await route.continue()
      return
    }
    if (url.hostname === 'api.openai.com') {
      const headers = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': '*',
      }
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers })
      } else {
        if (route.request().method() === 'POST') openaiPosts++
        await route.fulfill({
          status: 400,
          headers,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Intercepted test request' } }),
        })
      }
      return
    }
    await route.abort()
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'API keys' }).click()
  await page.getByLabel('OpenAI API key').fill('sk-test-only-not-a-real-key')
  await page.getByRole('button', { name: 'Save keys' }).click()

  // Generate the fixture in the browser; the compressed solid PNG stays small.
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 4097
    canvas.height = 4096
    const context = canvas.getContext('2d')!
    context.fillStyle = '#366b92'
    context.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open image', exact: true }).click()
  await (await chooserPromise).setFiles({ name: 'large.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await expect(page.getByText('4097 × 4096 px', { exact: true })).toBeVisible()
  await page.getByLabel('Prompt').fill('Change the marked area')

  const canvas = page.getByLabel('Image editing canvas')
  await page.getByRole('button', { name: 'Markup brush' }).click()
  await canvas.click()
  await page.getByRole('button', { name: 'Apply edit' }).click()
  await expect(page.getByRole('alert')).toContainText(/OpenAI markup supports images up to 16,777,216 pixels/i)
  expect(openaiPosts).toBe(0)

  // The eraser must cover the whole original dot, including antialiased edges.
  await page.getByRole('button', { name: 'Eraser' }).click()
  await page.getByLabel('Brush size').fill('256')
  await canvas.click()
  await page.getByRole('button', { name: 'Apply edit' }).click()
  await expect(page.getByRole('alert')).toContainText('Intercepted test request', { timeout: 60_000 })
  expect(openaiPosts).toBe(1)

  // A mask is a different tool and must not trigger the markup-only limit.
  await page.getByRole('button', { name: 'Mask brush' }).click()
  await canvas.click()
  await page.getByRole('button', { name: 'Apply edit' }).click()
  await expect.poll(() => openaiPosts, { timeout: 60_000 }).toBe(2)
  await expect(page.getByRole('alert')).toContainText('Intercepted test request', { timeout: 60_000 })
})
