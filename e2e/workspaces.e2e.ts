import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Dialog, Page } from '@playwright/test'

const image = readFileSync(resolve(process.cwd(), 'public/pwa-512.png'))
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': '*',
}

async function blockExternalTraffic(page: Page) {
  await page.route('**/*', route => {
    const hostname = new URL(route.request().url()).hostname
    return hostname === 'localhost' || hostname === '127.0.0.1' ? route.continue() : route.abort()
  })
}

async function openFixture(page: Page) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open image', exact: true }).first().click()
  await (await chooser).setFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: image })
  await expect(page.getByLabel('Image editing canvas').filter({ visible: true })).toBeVisible()
  await expect(page.getByText('512 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()
}

async function centerPixel(page: Page) {
  return page.getByLabel('Image editing canvas').filter({ visible: true }).evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data),
  )
}

test('switching preserves prompts and painted edits; closing a dirty workspace can be canceled or confirmed', async ({ page }) => {
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
  const paintedTab = tabs.filter({ hasText: 'fixture.png' })
  const prompt = page.getByLabel('Prompt', { exact: true }).filter({ visible: true })
  await prompt.fill('Painted workspace prompt')
  const original = await centerPixel(page)
  await page.getByRole('button', { name: 'Mask brush' }).click()
  await page.getByLabel('Image editing canvas').filter({ visible: true }).click()
  await expect.poll(() => centerPixel(page)).not.toEqual(original)
  const painted = await centerPixel(page)

  let unexpectedDialogs = 0
  const dismissUnexpected = (dialog: Dialog) => { unexpectedDialogs++; void dialog.dismiss() }
  page.on('dialog', dismissUnexpected)
  await page.getByRole('button', { name: 'New workspace' }).click()
  await prompt.fill('Second workspace prompt')
  await paintedTab.click()
  await expect(prompt).toHaveValue('Painted workspace prompt')
  await expect.poll(() => centerPixel(page)).toEqual(painted)
  await tabs.last().click()
  await expect(prompt).toHaveValue('Second workspace prompt')
  await paintedTab.click()
  expect(unexpectedDialogs).toBe(0)
  page.off('dialog', dismissUnexpected)

  const close = page.getByRole('button', { name: 'Close workspace fixture.png' })
  const canceled = page.waitForEvent('dialog')
  const cancelClick = close.click()
  const cancelDialog = await canceled
  expect(cancelDialog.type()).toBe('confirm')
  expect(cancelDialog.message()).toMatch(/discard|unsaved/i)
  await cancelDialog.dismiss()
  await cancelClick
  await expect(paintedTab).toBeVisible()
  await expect.poll(() => centerPixel(page)).toEqual(painted)
  await expect(prompt).toHaveValue('Painted workspace prompt')

  const accepted = page.waitForEvent('dialog')
  const closeClick = close.click()
  const confirmDialog = await accepted
  expect(confirmDialog.type()).toBe('confirm')
  await confirmDialog.accept()
  await closeClick
  await expect(paintedTab).toHaveCount(0)
  await expect(prompt).toHaveValue('Second workspace prompt')
})

test('provider settings stay per workspace while API keys are shared', async ({ page }) => {
  await blockExternalTraffic(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'API keys' }).click()
  await page.getByLabel('OpenAI API key').fill('test-openai-key')
  await page.getByLabel('Gemini API key').fill('test-gemini-key')
  await page.getByRole('button', { name: 'Save keys' }).click()

  const prompt = page.getByLabel('Prompt', { exact: true }).filter({ visible: true })
  const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
  await page.getByLabel('Provider', { exact: true }).selectOption('gemini')
  await page.getByLabel('Resolution', { exact: true }).selectOption('2K')
  await prompt.fill('Gemini workspace')
  await page.getByRole('button', { name: 'New workspace' }).click()
  await page.getByLabel('Provider', { exact: true }).selectOption('openai')
  await page.getByLabel('Quality', { exact: true }).selectOption('low')
  await prompt.fill('OpenAI workspace')

  await page.getByRole('button', { name: 'API keys' }).click()
  await expect(page.getByLabel('OpenAI API key')).toHaveValue('test-openai-key')
  await expect(page.getByLabel('Gemini API key')).toHaveValue('test-gemini-key')
  await page.getByRole('button', { name: 'Close API keys' }).click()
  await tabs.first().click()
  await expect(page.getByLabel('Provider', { exact: true })).toHaveValue('gemini')
  await expect(page.getByLabel('Resolution', { exact: true })).toHaveValue('2K')
  await expect(prompt).toHaveValue('Gemini workspace')
  await tabs.nth(1).click()
  await expect(page.getByLabel('Provider', { exact: true })).toHaveValue('openai')
  await expect(page.getByLabel('Quality', { exact: true })).toHaveValue('low')
  await expect(prompt).toHaveValue('OpenAI workspace')
})

test('switching between visible tabs keeps the overflow strip in place', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 720 })
  await blockExternalTraffic(page)
  await page.goto('/')
  const list = page.getByRole('tablist')
  for (let index = 0; index < 8; index++) await page.getByRole('button', { name: 'New workspace' }).click()
  const left = () => list.evaluate(element => element.scrollLeft)
  const before = await left()
  expect(before).toBeGreaterThan(0)
  const previous = list.getByRole('tab').nth(7)
  await previous.click()
  await expect(previous).toBeFocused()
  expect(await left()).toBe(before)
  await previous.press('ArrowRight')
  await expect(list.getByRole('tab').last()).toBeFocused()
  expect(await left()).toBe(before)
})

test('zoom remains independent between workspaces', async ({ page }) => {
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByText('144%', { exact: true }).filter({ visible: true })).toBeVisible()

  await page.getByRole('button', { name: 'New workspace' }).click()
  await openFixture(page)
  await expect(page.getByText('100%', { exact: true }).filter({ visible: true })).toBeVisible()
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await expect(page.getByText('83%', { exact: true }).filter({ visible: true })).toBeVisible()
  await tabs.first().click()
  await expect(page.getByText('144%', { exact: true }).filter({ visible: true })).toBeVisible()
  await tabs.nth(1).click()
  await expect(page.getByText('83%', { exact: true }).filter({ visible: true })).toBeVisible()
})

test('mask and markup with their undo history stay in their own workspaces', async ({ page }) => {
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
  const original = await centerPixel(page)
  await page.getByRole('button', { name: 'Mask brush' }).click()
  await page.getByLabel('Image editing canvas').filter({ visible: true }).click()
  await expect.poll(() => centerPixel(page)).not.toEqual(original)
  const masked = await centerPixel(page)

  await page.getByRole('button', { name: 'New workspace' }).click()
  await openFixture(page)
  await page.getByRole('button', { name: 'Markup brush' }).click()
  await page.getByLabel('Image editing canvas').filter({ visible: true }).click()
  await expect.poll(() => centerPixel(page)).not.toEqual(original)
  const marked = await centerPixel(page)
  expect(marked).not.toEqual(masked)

  await tabs.first().click()
  await expect.poll(() => centerPixel(page)).toEqual(masked)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => centerPixel(page)).toEqual(original)
  await tabs.nth(1).click()
  await expect.poll(() => centerPixel(page)).toEqual(marked)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => centerPixel(page)).toEqual(original)
})

test('crop previews and crop undo remain independent between workspaces', async ({ page }) => {
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
  await page.getByRole('button', { name: 'Crop tool' }).click()
  const ratio = page.getByLabel('Crop ratio', { exact: true }).filter({ visible: true })
  await ratio.selectOption('custom')
  await page.getByLabel('Crop ratio width').filter({ visible: true }).fill('3')
  await page.getByLabel('Crop ratio height').filter({ visible: true }).fill('2')

  await page.getByRole('button', { name: 'New workspace' }).click()
  await openFixture(page)
  await tabs.first().click()
  await expect(ratio).toHaveValue('custom')
  await expect(page.getByLabel('Crop ratio width').filter({ visible: true })).toHaveValue('3')
  await expect(page.getByLabel('Crop ratio height').filter({ visible: true })).toHaveValue('2')
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect(page.getByText('512 × 342 px', { exact: true }).filter({ visible: true })).toBeVisible()

  await tabs.nth(1).click()
  await expect(page.getByText('512 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await ratio.selectOption('4:5')
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect(page.getByText('410 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()

  await tabs.first().click()
  await expect(page.getByText('512 × 342 px', { exact: true }).filter({ visible: true })).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('512 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()
  await tabs.nth(1).click()
  await expect(page.getByText('410 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()

  await tabs.first().click()
  const beforeUnloadBlocked = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(await beforeUnloadBlocked()).toBe(true)
  const closeSecond = page.getByRole('button', { name: 'Close workspace fixture.png' }).nth(1)
  const dismissed = page.waitForEvent('dialog')
  const dismissClick = closeSecond.click()
  const dismissDialog = await dismissed
  expect(dismissDialog.message()).toMatch(/unexported crop/i)
  await dismissDialog.dismiss()
  await dismissClick
  await expect(tabs).toHaveCount(2)

  const accepted = page.waitForEvent('dialog')
  const acceptClick = closeSecond.click()
  await (await accepted).accept()
  await acceptClick
  await expect(tabs).toHaveCount(1)
  expect(await beforeUnloadBlocked()).toBe(false)
})

test('a pending generation completes in the workspace that started it', async ({ page }) => {
  await blockExternalTraffic(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('https://api.openai.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }
    await pending
    await route.fulfill({ status: 200, headers, json: { created: 1700000000, data: [{ b64_json: image.toString('base64') }] } }).catch(() => {})
  })
  try {
    await page.goto('/')
    await page.getByRole('button', { name: 'API keys' }).click()
    await page.getByLabel('OpenAI API key').fill('test-only-key')
    await page.getByRole('button', { name: 'Save keys' }).click()
    const prompt = page.getByLabel('Prompt', { exact: true }).filter({ visible: true })
    await prompt.fill('First workspace generation')
    const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
    const initiatingIndex = (await tabs.count()) - 1
    const request = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/v1/images/generations'))
    await page.getByRole('button', { name: 'Generate image' }).click()
    await request
    await expect(tabs.nth(initiatingIndex)).toHaveAccessibleName(/AI request in progress/i)
    await page.getByRole('button', { name: 'New workspace' }).click()
    await prompt.fill('Other workspace remains empty')
    await expect(page.getByText('Another workspace is creating an image.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate image' })).toBeDisabled()
    release()
    // The response is processed while the other workspace is active.
    await expect(tabs.nth(initiatingIndex)).not.toHaveAccessibleName(/AI request in progress/i)
    await expect(prompt).toHaveValue('Other workspace remains empty')
    await expect(page.getByLabel('Image editing canvas').filter({ visible: true })).toHaveCount(0)
    await tabs.nth(initiatingIndex).click()
    await expect(prompt).toHaveValue('First workspace generation')
    await expect(page.getByLabel('Image editing canvas').filter({ visible: true })).toBeVisible()
    await expect(page.getByText('512 × 512 px', { exact: true }).filter({ visible: true })).toBeVisible()
  } finally {
    release()
  }
})

test('closing a workspace with an active request requires confirmation and cancels it', async ({ page }) => {
  await blockExternalTraffic(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('https://api.openai.com/**', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }
    await pending
    await route.fulfill({ status: 200, headers, json: { data: [{ b64_json: image.toString('base64') }] } }).catch(() => {})
  })
  try {
    await page.goto('/')
    await page.getByRole('button', { name: 'API keys' }).click()
    await page.getByLabel('OpenAI API key').fill('test-only-key')
    await page.getByRole('button', { name: 'Save keys' }).click()
    await page.getByLabel('Prompt', { exact: true }).fill('Request to cancel')
    const request = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/v1/images/generations'))
    await page.getByRole('button', { name: 'Generate image' }).click()
    await request
    await page.getByRole('button', { name: 'New workspace' }).click()
    await page.getByLabel('Prompt', { exact: true }).fill('Continue here')
    const tabs = page.getByRole('tablist', { name: 'Open workspaces' }).getByRole('tab')
    const closeFirst = page.getByRole('button', { name: 'Close workspace New canvas' }).first()

    const dismissed = page.waitForEvent('dialog')
    const dismissClick = closeFirst.click()
    const dismissDialog = await dismissed
    expect(dismissDialog.message()).toMatch(/cancel.*request/i)
    await dismissDialog.dismiss()
    await dismissClick
    await expect(tabs).toHaveCount(2)

    const accepted = page.waitForEvent('dialog')
    const acceptClick = closeFirst.click()
    await (await accepted).accept()
    await acceptClick
    release()
    await expect(tabs).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Generate image' })).toBeEnabled()
    await expect(page.getByLabel('Prompt', { exact: true })).toHaveValue('Continue here')
    await expect(page.getByLabel('Image editing canvas').filter({ visible: true })).toHaveCount(0)
  } finally {
    release()
  }
})

test('tool options stay below the workspace tabs after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await page.getByLabel('Crop ratio', { exact: true }).selectOption('custom')
  const palette = page.getByRole('region', { name: 'Crop options' })
  await expect(palette).toBeVisible()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect.poll(async () => {
    const [panel, tabs] = await Promise.all([palette.boundingBox(), page.getByRole('tablist', { name: 'Open workspaces' }).boundingBox()])
    return panel && tabs ? panel.y - tabs.y - tabs.height : -1
  }).toBeGreaterThanOrEqual(0)
  await expect(palette).toBeInViewport({ ratio: 1 })
})

test('tool options can be dragged with touch on a compact screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await blockExternalTraffic(page)
  await page.goto('/')
  await openFixture(page)
  await page.getByRole('button', { name: 'Mask brush' }).click()
  const palette = page.getByRole('region', { name: 'Mask brush options' })
  const handle = palette.getByRole('button', { name: 'Move tool options' })
  const before = await palette.boundingBox()
  const grip = await handle.boundingBox()
  if (!before || !grip) throw new Error('Tool options or handle is not visible')
  const client = await page.context().newCDPSession(page)
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const x = grip.x + grip.width / 2
  const y = grip.y + grip.height / 2
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 45, y: y + 45 }] })
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(async () => {
    const box = await palette.boundingBox()
    return box ? Math.abs(box.x - before.x) + Math.abs(box.y - before.y) : 0
  }).toBeGreaterThan(5)
  await expect(palette).toBeInViewport({ ratio: 1 })
  await client.detach()
})

for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 568 }]) {
  test(`tool options move and collapse at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await blockExternalTraffic(page)
    await page.goto('/')
    await openFixture(page)
    await page.getByRole('button', { name: 'Mask brush' }).click()
    const palette = page.getByRole('region', { name: 'Mask brush options' })
    const handle = palette.getByRole('button', { name: 'Move tool options' })
    await expect(palette).toBeVisible()
    const before = await palette.boundingBox()
    const grip = await handle.boundingBox()
    if (!before || !grip) throw new Error('Tool options or handle is not visible')
    const dx = before.x + before.width / 2 < viewport.width / 2 ? 45 : -45
    const dy = before.y + before.height / 2 < viewport.height / 2 ? 45 : -45
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(grip.x + grip.width / 2 + dx, grip.y + grip.height / 2 + dy, { steps: 5 })
    await page.mouse.up()
    await expect.poll(async () => {
      const box = await palette.boundingBox()
      return box ? Math.abs(box.x - before.x) + Math.abs(box.y - before.y) : 0
    }).toBeGreaterThan(5)
    await expect(palette).toBeInViewport({ ratio: 1 })
    await expect(palette.getByLabel('Brush size')).toBeVisible()
    await palette.getByRole('button', { name: 'Collapse tool options' }).click()
    await expect(palette.getByLabel('Brush size')).toBeHidden()
    await palette.getByRole('button', { name: 'Expand tool options' }).click()
    await expect(palette.getByLabel('Brush size')).toBeVisible()
  })
}
