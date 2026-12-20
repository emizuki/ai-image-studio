import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const fixture = readFileSync(resolve(process.cwd(), 'public/pwa-512.png'))

async function openImage(page: Page) {
  await page.route(/^https:\/\/(api\.openai\.com|generativelanguage\.googleapis\.com)\//, route => route.abort())
  await page.goto('/')
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'crop-fixture.png', mimeType: 'image/png', buffer: fixture,
  })
  await expect(page.getByText('512 × 512 px', { exact: true })).toBeVisible()
}

async function imagePosition(page: Page, x: number, y: number, width = 512, height = 512) {
  const bounds = await page.getByLabel('Image editing canvas').boundingBox()
  if (!bounds) throw new Error('Image editing canvas has no bounds')
  const scale = Math.min(bounds.width / width, bounds.height / height)
  return {
    x: bounds.x + (bounds.width - width * scale) / 2 + x * scale,
    y: bounds.y + (bounds.height - height * scale) / 2 + y * scale,
  }
}

async function pixel(page: Page, x: number, y: number, width = 512, height = 512) {
  const point = await imagePosition(page, x, y, width, height)
  return page.getByLabel('Image editing canvas').evaluate((canvas: HTMLCanvasElement, point) => {
    const bounds = canvas.getBoundingClientRect()
    const px = Math.floor((point.x - bounds.left) * canvas.width / bounds.width)
    const py = Math.floor((point.y - bounds.top) * canvas.height / bounds.height)
    return Array.from(canvas.getContext('2d')!.getImageData(px, py, 1, 1).data)
  }, point)
}

async function stroke(page: Page, tool: 'Mask brush' | 'Markup brush', x: number, y: number, width = 512, height = 512) {
  await page.getByRole('button', { name: tool }).click()
  const start = await imagePosition(page, x - 12, y, width, height)
  const end = await imagePosition(page, x + 12, y, width, height)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
}

async function exportedImage(page: Page) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const download = await pending
  const path = await download.path()
  if (!path) throw new Error('Export download has no local file')
  const base64 = readFileSync(path).toString('base64')
  return page.evaluate(async base64 => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return { width: canvas.width, height: canvas.height, center: Array.from(context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data) }
  }, base64)
}

async function dimensions(page: Page) {
  const text = await page.getByRole('contentinfo').getByText(/^\d+ × \d+ px$/).innerText()
  const match = /^(\d+) × (\d+) px$/.exec(text)
  if (!match) throw new Error(`Missing image dimensions: ${text}`)
  return { width: Number(match[1]), height: Number(match[2]) }
}

test('current tool guidance appears in the status bar while controls remain usable', async ({ page }) => {
  await openImage(page)
  const status = page.getByRole('contentinfo')
  const canvas = page.getByRole('main', { name: 'Canvas' })
  await expect(status).toContainText('Hand tool · Drag to move the image')
  await expect(status).not.toContainText('Export excludes mask & markup')
  await expect(canvas).not.toContainText('Drag to move the image')

  await page.getByRole('button', { name: 'Mask brush' }).click()
  await expect(status).toContainText('Mask brush · Paint the area to edit')
  await page.getByLabel('Brush size').fill('72')
  await expect(page.getByLabel('Brush size')).toHaveValue('72')

  await page.getByRole('button', { name: 'Crop tool' }).click()
  await expect(status).toContainText('Crop tool · Drag the frame or its handles to crop')
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel crop' }).click()

  await page.getByRole('button', { name: 'Zoom tool' }).click()
  await expect(status).toContainText('Zoom tool · Click to zoom in')
})

test('crop controls leave room for the canvas on a narrow desktop', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 })
  await openImage(page)
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: 'Custom' })
  const canvas = await page.getByLabel('Image editing canvas').boundingBox()
  expect(canvas?.height).toBeGreaterThan(480)
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel crop' })).toBeVisible()
})

test('Z zooms in at the pointer and Alt-click zooms back out', async ({ page }) => {
  await openImage(page)
  await page.keyboard.press('z')
  await expect(page.getByRole('button', { name: 'Zoom tool' })).toHaveAttribute('aria-pressed', 'true')
  const canvas = page.getByLabel('Image editing canvas')
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('Image editing canvas has no bounds')
  const position = { x: bounds.width / 2 + Math.min(50, bounds.width / 8), y: bounds.height / 2 }
  const pointerPixel = () => canvas.evaluate((element: HTMLCanvasElement, point) => {
    const px = Math.floor(point.x * element.width / element.clientWidth)
    const py = Math.floor(point.y * element.height / element.clientHeight)
    return Array.from(element.getContext('2d')!.getImageData(px, py, 1, 1).data)
  }, position)
  const before = await pointerPixel()
  await canvas.click({ position })
  await expect(page.getByText('120%', { exact: true })).toBeVisible()
  const after = await pointerPixel()
  for (let channel = 0; channel < 3; channel++) {
    expect(Math.abs(after[channel] - before[channel])).toBeLessThan(30)
  }
  await canvas.click({ position, modifiers: ['Alt'] })
  await expect(page.getByText('100%', { exact: true })).toBeVisible()
})

test('crop shortcuts respect focused inputs, invalid ratios and buttons', async ({ page }) => {
  await openImage(page)
  await page.getByRole('button', { name: 'Crop tool' }).click()
  const ratio = page.getByLabel('Crop ratio', { exact: true })
  await ratio.selectOption({ label: 'Custom' })
  await page.getByLabel('Crop ratio width').fill('3')
  await page.getByLabel('Crop ratio height').fill('2')
  await page.getByLabel('Crop ratio width').press('Escape')
  await expect(page.getByRole('button', { name: 'Cancel crop' })).toBeHidden()
  expect(await dimensions(page)).toEqual({ width: 512, height: 512 })

  await page.getByRole('button', { name: 'Crop tool' }).click()
  await ratio.selectOption({ label: 'Custom' })
  await page.getByLabel('Crop ratio width').fill('0')
  await page.getByLabel('Crop ratio width').press('Enter')
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeDisabled()
  expect(await dimensions(page)).toEqual({ width: 512, height: 512 })
  await page.getByLabel('Crop ratio width').fill('3')
  await page.getByLabel('Crop ratio height').fill('2')
  await page.getByLabel('Crop ratio height').press('Enter')
  await expect(page.getByRole('button', { name: 'Apply crop' })).toBeHidden()
  await expect.poll(async () => {
    const size = await dimensions(page)
    return size.width / size.height
  }).toBeCloseTo(3 / 2, 2)

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await ratio.selectOption({ label: '4:5' })
  await page.getByRole('button', { name: 'Swap orientation' }).focus()
  await page.keyboard.press('Enter')
  await expect(ratio.locator('option:checked')).toHaveText('5:4')
  await page.getByRole('button', { name: 'Cancel crop' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Cancel crop' })).toBeHidden()
  expect(await dimensions(page)).toEqual({ width: 512, height: 512 })
})

test('Original follows Undo while cropping and returns focus on apply and cancel', async ({ page }) => {
  await openImage(page)
  const canvas = page.getByLabel('Image editing canvas')
  const ratio = page.getByLabel('Crop ratio', { exact: true })
  const controls = page.getByRole('group', { name: 'Crop controls' })
  await page.keyboard.press('c')
  await ratio.selectOption('4:5')
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect(canvas).toBeFocused()
  await page.keyboard.press('c')
  await ratio.selectOption('original')
  await expect(controls).toContainText('410 × 512 px')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(controls).toContainText('512 × 512 px')
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect(canvas).toBeFocused()
  expect(await dimensions(page)).toEqual({ width: 512, height: 512 })
  await page.keyboard.press('c')
  await ratio.selectOption('custom')
  await page.getByLabel('Crop ratio width').fill('3')
  await page.getByLabel('Crop ratio height').fill('2')
  await expect(controls).toContainText('512 × 342 px')
  await page.getByLabel('Crop ratio height').press('Escape')
  await expect(canvas).toBeFocused()
  await page.keyboard.press('c')
  await page.getByRole('button', { name: 'Cancel crop' }).click()
  await expect(canvas).toBeFocused()
})

test('an empty selection cannot apply and a narrow crop resizes from the nearest corner', async ({ page }) => {
  await openImage(page)
  await page.keyboard.press('c')
  const apply = page.getByRole('button', { name: 'Apply crop' })
  const center = await imagePosition(page, 256, 256)
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy)
    await page.mouse.up()
  }
  await drag(center.x, center.y, 40, 0)
  await expect(apply).toBeDisabled()
  await page.keyboard.press('Enter')
  await expect(apply).toBeVisible()
  await drag(center.x, center.y + 40, 16, 80)
  await expect(apply).toBeEnabled()
  await drag(center.x + 16, center.y + 40, 80, -40)
  await apply.click()
  await expect(apply).toBeHidden()
  const size = await dimensions(page)
  expect(size.width / size.height).toBeCloseTo(0.8, 1)
})

test('crop preview can be canceled and fixed and custom ratios produce exported dimensions', async ({ page }) => {
  await openImage(page)
  await page.keyboard.press('c')
  await expect(page.getByRole('button', { name: 'Crop tool' })).toHaveAttribute('aria-pressed', 'true')
  const ratio = page.getByLabel('Crop ratio', { exact: true })
  await ratio.selectOption({ label: '4:5' })
  await page.getByRole('button', { name: 'Swap orientation' }).click()
  await expect(ratio.locator('option:checked')).toHaveText('5:4')
  await page.getByRole('button', { name: 'Swap orientation' }).click()
  await expect(ratio.locator('option:checked')).toHaveText('4:5')
  await page.getByLabel('Prompt', { exact: true }).fill('Edit after crop')
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Apply edit' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel crop' }).click()
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'Apply edit' })).toBeEnabled()
  await expect(page.getByText('512 × 512 px', { exact: true })).toBeVisible()
  expect(await exportedImage(page)).toMatchObject({ width: 512, height: 512 })

  for (const [label, expected] of [['Original', 1], ['1:1', 1], ['4:5', 4 / 5], ['5:7', 5 / 7], ['2:3', 2 / 3], ['16:9', 16 / 9]] as const) {
    await page.getByRole('button', { name: 'Crop tool' }).click()
    await ratio.selectOption({ label })
    await page.getByRole('button', { name: 'Apply crop' }).click()
    await expect(page.getByRole('button', { name: 'Apply crop' })).toBeHidden()
    await expect.poll(async () => {
      const size = await dimensions(page)
      return size.width / size.height
    }).toBeCloseTo(expected, 2)
    const size = await dimensions(page)
    expect(await exportedImage(page)).toMatchObject(size)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByText('512 × 512 px', { exact: true })).toBeVisible()
  }

  await page.getByRole('button', { name: 'Crop tool' }).click()
  await ratio.selectOption({ label: 'Custom' })
  await page.getByLabel('Crop ratio width').fill('3')
  await page.getByLabel('Crop ratio height').fill('2')
  await page.getByRole('button', { name: 'Swap orientation' }).click()
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect.poll(async () => {
    const size = await dimensions(page)
    return size.width / size.height
  }).toBeCloseTo(2 / 3, 2)
  expect(await exportedImage(page)).toMatchObject(await dimensions(page))
})

test('cropping keeps mask and markup aligned and Undo restores both with the original image', async ({ page }) => {
  await openImage(page)
  const originalExport = await exportedImage(page)
  const maskBefore = await pixel(page, 192, 256)
  const markupBefore = await pixel(page, 320, 256)
  await stroke(page, 'Mask brush', 192, 256)
  await stroke(page, 'Markup brush', 320, 256)
  const maskPainted = await pixel(page, 192, 256)
  const markupPainted = await pixel(page, 320, 256)
  expect(maskPainted).not.toEqual(maskBefore)
  expect(markupPainted).not.toEqual(markupBefore)

  await page.keyboard.press('c')
  await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: '4:5' })
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect.poll(async () => (await dimensions(page)).width).toBeLessThan(512)
  const size = await dimensions(page)
  expect(size.height).toBe(512)
  expect(size.width / size.height).toBeCloseTo(4 / 5, 2)
  const offset = (512 - size.width) / 2
  const croppedMask = await pixel(page, 192 - offset, 256, size.width, size.height)
  const croppedMarkup = await pixel(page, 320 - offset, 256, size.width, size.height)
  for (let channel = 0; channel < 3; channel++) {
    expect(Math.abs(croppedMask[channel] - maskPainted[channel])).toBeLessThan(30)
    expect(Math.abs(croppedMarkup[channel] - markupPainted[channel])).toBeLessThan(30)
  }
  const croppedExport = await exportedImage(page)
  expect(croppedExport).toMatchObject(size)
  expect(croppedExport.center).toEqual(originalExport.center)

  const beforeNewStroke = await pixel(page, 80, 80, size.width, size.height)
  await stroke(page, 'Mask brush', 80, 80, size.width, size.height)
  expect(await pixel(page, 80, 80, size.width, size.height)).not.toEqual(beforeNewStroke)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  expect(await dimensions(page)).toEqual(size)
  await expect.poll(() => pixel(page, 80, 80, size.width, size.height)).toEqual(beforeNewStroke)

  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('512 × 512 px', { exact: true })).toBeVisible()
  await expect.poll(() => pixel(page, 192, 256)).toEqual(maskPainted)
  await expect.poll(() => pixel(page, 320, 256)).toEqual(markupPainted)
  expect(await exportedImage(page)).toEqual(originalExport)
})

for (const [tool, field, x] of [['Mask brush', 'mask', 192], ['Markup brush', 'markup', 320]] as const) {
  test(`cropped ${field} remains aligned in the edit request`, async ({ page }) => {
    await openImage(page)
    let captured: { image: string; layer: string } | undefined
    await page.route(/^https:\/\/api\.openai\.com\/v1\/images\/edits$/, async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': '*' }
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers })
        return
      }
      const request = route.request()
      const body = request.postDataBuffer()
      if (body) {
        const form = await new Request('http://localhost/', { method: 'POST', headers: { 'content-type': request.headers()['content-type'] }, body: new Uint8Array(body) }).formData()
        const image = form.get('image[]')
        const layer = form.get(field)
        if (image && typeof image !== 'string' && layer && typeof layer !== 'string') {
          captured = { image: Buffer.from(await image.arrayBuffer()).toString('base64'), layer: Buffer.from(await layer.arrayBuffer()).toString('base64') }
        }
      }
      await route.fulfill({ status: 400, headers, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Intercepted crop request' } }) })
    })
    await page.getByRole('button', { name: 'API keys' }).click()
    await page.getByLabel('OpenAI API key').fill('sk-test-only-not-a-real-key')
    await page.getByRole('button', { name: 'Save keys' }).click()
    await stroke(page, tool, x, 256)
    await page.getByRole('button', { name: 'Crop tool' }).click()
    await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: '4:5' })
    await page.getByRole('button', { name: 'Apply crop' }).click()
    await expect.poll(async () => (await dimensions(page)).width).toBeLessThan(512)
    const size = await dimensions(page)
    await page.getByLabel('Prompt', { exact: true }).fill('Edit the selected area')
    await page.getByRole('button', { name: 'Apply edit' }).click()
    await expect(page.getByRole('alert')).toContainText('Intercepted crop request')
    expect(captured).toBeDefined()
    const result = await page.evaluate(async ({ image, layer, x }) => {
      async function inspect(base64: string, px: number) {
        const img = new Image()
        img.src = `data:image/png;base64,${base64}`
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const context = canvas.getContext('2d')!
        context.drawImage(img, 0, 0)
        return { width: img.naturalWidth, height: img.naturalHeight, painted: context.getImageData(px, 256, 1, 1).data[3], outside: context.getImageData(2, 2, 1, 1).data[3] }
      }
      const source = await inspect(image, x)
      const selection = await inspect(layer, x - (512 - source.width) / 2)
      return { source, selection }
    }, { ...captured!, x })
    expect(result.source).toMatchObject(size)
    expect(result.selection).toMatchObject({ ...size, painted: field === 'mask' ? 0 : 255, outside: field === 'mask' ? 255 : 0 })
  })
}

for (const format of ['gif', 'svg'] as const) {
  test(`cropping generated ${format.toUpperCase()} exports a PNG and undo restores the original`, async ({ page }) => {
    const gif = 'R0lGODlhCAAIAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAACAAIAAAIDwABCBxIsKDBgwgTKkwYEAAh+QQBCgABACwAAAAACAAIAIEAAP8AAAAAAAAAAAAIDwABCBxIsKDBgwgTKkwYEAA7'
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#00ff00"/></svg>').toString('base64')
    await page.route(/^https:\/\/api\.openai\.com\//, async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': '*' }
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers })
        return
      }
      await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: format === 'gif' ? gif : svg }] }) })
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'API keys' }).click()
    await page.getByLabel('OpenAI API key').fill('sk-test-only-not-a-real-key')
    await page.getByRole('button', { name: 'Save keys' }).click()
    await page.getByLabel('Format', { exact: true }).selectOption(format)
    await page.getByLabel('Prompt', { exact: true }).fill('Create a small image')
    await page.getByRole('button', { name: 'Generate image' }).click()
    await expect(page.getByText('8 × 8 px', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Crop tool' }).click()
    await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: '4:5' })
    await page.getByRole('button', { name: 'Apply crop' }).click()
    await expect(page.getByRole('complementary', { name: 'Inspector' }).getByText('Crop applied as PNG. Export to keep your changes.', { exact: true })).toBeVisible()
    const size = await dimensions(page)
    expect(size.width).toBeLessThan(8)
    expect(size.height).toBe(8)

    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    const download = await pending
    expect(download.suggestedFilename()).toMatch(/\.png$/)
    const path = await download.path()
    if (!path) throw new Error('Export download has no local file')
    const base64 = readFileSync(path).toString('base64')
    const pixel = await page.evaluate(async base64 => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')!
      context.drawImage(image, 0, 0)
      return Array.from(context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data)
    }, base64)
    expect(pixel).toEqual(format === 'gif' ? [255, 0, 0, 255] : [0, 255, 0, 255])

    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByText('8 × 8 px', { exact: true })).toBeVisible()
    const originalPending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export', exact: true }).click()
    expect((await originalPending).suggestedFilename()).toMatch(new RegExp(`\\.${format}$`))
  })
}

test('unexported crop asks before replacing the image, and cancel preserves it', async ({ page }) => {
  await openImage(page)
  await page.keyboard.press('c')
  await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: '4:5' })
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect.poll(async () => (await dimensions(page)).width).toBeLessThan(512)
  const cropped = await dimensions(page)
  const dialogPromise = page.waitForEvent('dialog')
  const replacement = page.locator('input[type="file"][accept*="image/png"]:not([multiple])').setInputFiles({
    name: 'replacement.png', mimeType: 'image/png', buffer: fixture,
  })
  const dialog = await dialogPromise
  expect(dialog.type()).toBe('confirm')
  expect(dialog.message()).toMatch(/discard/i)
  await dialog.dismiss()
  await replacement
  expect(await dimensions(page)).toEqual(cropped)
  const acceptPromise = page.waitForEvent('dialog')
  const acceptedReplacement = page.locator('input[type="file"][accept*="image/png"]:not([multiple])').setInputFiles({
    name: 'replacement.png', mimeType: 'image/png', buffer: fixture,
  })
  await (await acceptPromise).accept()
  await acceptedReplacement
  await expect(page.getByText('512 × 512 px', { exact: true })).toBeVisible()
})

test('compact mobile keeps the crop canvas usable and restores the inspector', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await openImage(page)
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: 'Custom' })
  await page.getByLabel('Crop ratio width').fill('3')
  await page.getByLabel('Crop ratio height').fill('2')
  const canvas = await page.getByLabel('Image editing canvas').boundingBox()
  expect(canvas?.height).toBeGreaterThan(150)
  const palette = await page.getByRole('region', { name: 'Crop options' }).boundingBox()
  expect(palette!.height).toBeLessThan(canvas!.height / 2)
  const footer = await page.getByRole('contentinfo').boundingBox()
  expect(footer!.y + footer!.height).toBeLessThanOrEqual(568)
  for (const control of ['Swap orientation', 'Apply crop', 'Cancel crop']) {
    const box = await page.getByRole('button', { name: control }).boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.width).toBeGreaterThanOrEqual(44)
  }
  await page.getByRole('button', { name: 'Cancel crop' }).click()
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible()
})

test('mobile users can create and apply a free crop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openImage(page)
  await page.getByRole('button', { name: 'Crop tool' }).click()
  await page.getByLabel('Crop ratio', { exact: true }).selectOption({ label: 'Free' })
  const topLeft = await imagePosition(page, 1, 1)
  const insetTopLeft = await imagePosition(page, 100, 100)
  const bottomRight = await imagePosition(page, 511, 511)
  const insetBottomRight = await imagePosition(page, 400, 350)
  for (const [start, end] of [[topLeft, insetTopLeft], [bottomRight, insetBottomRight]]) {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
  }
  await page.getByRole('button', { name: 'Apply crop' }).click()
  await expect.poll(async () => (await dimensions(page)).width).toBeLessThan(512)
  const size = await dimensions(page)
  expect(size.width).toBeGreaterThan(280)
  expect(size.width).toBeLessThan(320)
  expect(size.height).toBeGreaterThan(230)
  expect(size.height).toBeLessThan(270)
  expect(await exportedImage(page)).toMatchObject(size)
})
