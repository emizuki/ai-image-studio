import { expect, test, type Page } from '@playwright/test'

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
}

async function prepareRequest(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'API keys' }).click()
  await page.getByLabel('OpenAI API key').fill('test-only-key')
  await page.getByRole('button', { name: 'Save keys' }).click()
  await page.getByLabel('Prompt').fill('A test image')
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 681 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`${viewport.name} keeps progress and cancellation visible`, async ({ page }) => {
    await page.setViewportSize(viewport)
    let release = () => {}
    const pending = new Promise<void>(resolve => { release = resolve })
    await page.route('https://api.openai.com/**', async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors })
        return
      }
      await pending
      await route.abort('aborted').catch(() => {})
    })

    try {
      await prepareRequest(page)
      const requestStarted = page.waitForRequest(request =>
        request.method() === 'POST' && request.url().includes('/v1/images/generations'),
      )
      const submit = page.getByRole('button', { name: /generate image/i })
      await submit.click()
      await requestStarted
      const progress = page.getByRole('status').filter({ hasText: 'Creating your image' })
      const cancel = page.getByRole('button', { name: 'Cancel' })
      await expect(progress).toBeInViewport({ ratio: 1 })
      await expect(cancel).toBeInViewport({ ratio: 1 })
      await expect(cancel).toBeEnabled()
      await expect(submit).toBeDisabled()
      await cancel.click()
      await expect(page.getByRole('status').filter({ hasText: 'Request canceled.' })).toBeInViewport({ ratio: 1 })
    } finally {
      release()
    }
  })
}

test('shows a provider error in the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 681 })
  await page.route('https://api.openai.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors })
      return
    }
    await route.fulfill({ status: 400, headers: cors, json: { error: { message: 'Simulated provider failure' } } })
  })
  await prepareRequest(page)
  await page.getByRole('button', { name: /generate image/i }).click()
  const error = page.getByRole('alert').filter({ hasText: 'Simulated provider failure' })
  await expect(error).toBeInViewport({ ratio: 1 })
})
