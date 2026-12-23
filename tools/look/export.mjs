// Writes field-2023.glb and field-2024.glb to the current folder.
import { chromium } from 'playwright'
import { createServer } from 'vite'

const root = new URL('../..', import.meta.url).pathname
const server = await createServer({
  root,
  server: { port: 4392, strictPort: true, hmr: false, watch: null },
  optimizeDeps: { entries: ['tools/look/export.html'] },
})
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const season of ['2023', '2024']) {
    const page = await browser.newPage()
    page.on('pageerror', (e) => console.error(e.message))
    await page.goto('http://localhost:4392/tools/look/export.html?season=' + season)
    await page.waitForFunction(() => document.title.startsWith('done'), null, { timeout: 120000 })
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(() => {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([window.glb]))
        a.download = 'field.glb'
        a.click()
      }),
    ])
    await file.saveAs('field-' + season + '.glb')
    await page.close()
  }
} finally {
  await browser.close()
  await server.close()
}
