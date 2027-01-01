// Use a non-root deployment to catch season, mesh and bench links that work
// at localhost/ but break inside a team's site. All matches stay on loopback.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'

export async function checkBuild(run) {
  const outDir = process.argv[2] ?? 'dist'
  const pictures = process.env.SCREENSHOTS
  if (pictures) mkdirSync(pictures, { recursive: true })
  const base = '/robotics/'
  const server = await preview({
    base,
    configFile: false,
    build: { outDir },
    preview: { port: 0, host: '127.0.0.1' },
    logLevel: 'error',
  })
  const site = 'http://127.0.0.1:' + server.httpServer.address().port + base
  const errors = []
  const pages = new Set()
  let browser
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
    })
    const open = async (options = {}) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options })
      page.setDefaultTimeout(30000)
      pages.add(page)
      page.on('close', () => pages.delete(page))
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (message) => {
        if (
          message.type() === 'error' ||
          /shader error|gl_invalid|context lost/i.test(message.text())
        )
          errors.push(message.text().slice(0, 700))
      })
      page.on('request', (req) => {
        if (
          req.method() !== 'GET' ||
          (!req.url().startsWith(site) && !/^(blob:|data:|file:)/.test(req.url()))
        )
          errors.push(req.method() + ' ' + req.url().slice(0, 120))
      })
      page.on('response', (res) => {
        if (res.status() >= 400) errors.push(res.status() + ' ' + res.url().slice(0, 120))
      })
      return page
    }
    const shot = async (page, name) => {
      if (pictures) await page.screenshot({ path: join(pictures, name + '.png') })
    }
    await run({ open, site, shot })
    assert.deepEqual(errors, [])
  } catch (error) {
    for (const page of pages) {
      console.error(
        page.url().slice(0, 150),
        (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 700),
      )
      if (pictures)
        await page
          .screenshot({ path: join(pictures, 'failure.png'), timeout: 4000 })
          .catch(() => {})
    }
    if (errors.length) console.error(errors.slice(0, 5))
    throw error
  } finally {
    await browser?.close()
    await server.close()
  }
}
