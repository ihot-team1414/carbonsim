// Run after bun run build. Compare on the same device, screen refresh rate and Chrome version.
// Read actual submissions including shadow and postprocessing passes. A triangle count here
// describes submitted geometry, including instances, before clipping and depth tests.
import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const label = process.argv[2] || 'render'
if (!/^[a-z0-9_-]+$/i.test(label)) throw new Error('Use a simple name for the screenshot prefix')
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, offline: true })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', { value: () => [] })
    window.samples = []
    let calls = 0,
      tris = 0,
      last = 0
    for (const name of [
      'drawElements',
      'drawArrays',
      'drawElementsInstanced',
      'drawArraysInstanced',
    ]) {
      const orig = WebGL2RenderingContext.prototype[name]
      WebGL2RenderingContext.prototype[name] = function (...args) {
        if (this.canvas.classList?.contains('world')) {
          calls++
          if (args[0] === this.TRIANGLES)
            tris +=
              (args[name.includes('Elements') ? 1 : 2] / 3) *
              (name.includes('Instanced') ? args.at(-1) : 1)
        }
        return orig.apply(this, args)
      }
    }
    function frame(t) {
      if (calls) {
        if (last) window.samples.push({ dt: t - last, calls, tris })
        last = t
        calls = tris = 0
      }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  const url = pathToFileURL(resolve('output/Arm Lab.html')).href
  await page.goto(url + '?mode=team')
  await page.waitForSelector('#loading', { state: 'hidden' })
  await page.click('[data-seat="2"]')
  await page.click('#crewStart')
  await page.waitForSelector('#crewClock')
  console.log(
    await page.evaluate(() => {
      const gl = document.querySelector('canvas.world').getContext('webgl2')
      const info = gl.getExtension('WEBGL_debug_renderer_info')
      return {
        renderer: gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
        width: gl.drawingBufferWidth,
        height: gl.drawingBufferHeight,
      }
    }),
  )
  for (const view of ['Station', 'Field']) {
    if (view === 'Field') {
      await page.click('#crewCamera')
      await page.getByRole('option', { name: 'Field', exact: true }).click()
    }
    await page.mouse.move(600, 440)
    await page.waitForTimeout(1700)
    await page.evaluate(() => (window.samples = []))
    await page.waitForFunction(() => window.samples.length >= 110, null, { timeout: 60000 })
    console.log(
      label,
      view,
      await page.evaluate(() => {
        const info = (key) => {
          const a = window.samples.map((s) => s[key]).sort((a, b) => a - b)
          const quantile = (p) => +a[Math.floor(p * a.length)].toFixed(2)
          return { median: quantile(0.5), p95: quantile(0.95) }
        }
        return { frameIntervalMs: info('dt'), triangles: info('tris'), draws: info('calls') }
      }),
    )
    await page.screenshot({ path: 'output/' + label + '-' + view + '.png' })
  }
} finally {
  await browser.close()
}
