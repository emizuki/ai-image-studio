import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const mark = await readFile('public/favicon.svg', 'utf8')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ colorScheme: 'dark' })
  await page.setContent(`<style>
    body { margin: 0; display: grid; grid-template: 100% / 100%; place-items: center; height: 100vh; background: #1b1d20; }
    svg { width: 87.5%; }
    /* Keep the entire mark inside the maskable icon's central 80% safe circle. */
    .maskable svg { width: 66%; }
  </style><body>${mark}</body>`)
  for (const size of [192, 512]) {
    await page.setViewportSize({ width: size, height: size })
    await page.screenshot({ path: `public/pwa-${size}.png` })
  }
  await page.locator('body').evaluate(body => body.classList.add('maskable'))
  await page.screenshot({ path: 'public/pwa-maskable-512.png' })
} finally {
  await browser.close()
}
