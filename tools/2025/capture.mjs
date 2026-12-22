// Serve dist/ and open the 2025 page in capture mode, where the caller steps
// the match. Shared by the clip, poster and browser tools.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
export async function serve(folder = 'dist') {
  const root = resolve(folder)
  if (!existsSync(join(root, '2025/index.html'))) throw new Error('Run bun run build first')
  const server = createServer((req, res) => {
    let path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
    if (path !== root && !path.startsWith(root + sep)) return res.writeHead(403).end()
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, 'index.html')
    if (!existsSync(path)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' })
    createReadStream(path).pipe(res)
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}
export function launch() {
  const angle = process.platform === 'darwin' ? 'metal' : 'default'
  return chromium.launch({ channel: 'chrome', args: ['--use-angle=' + angle, '--enable-gpu'] })
}
export async function openCapture(query, viewport = { width: 1920, height: 1080 }) {
  const site = await serve()
  const browser = await launch()
  const close = async () => {
    await browser.close()
    site.close()
  }
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    const params = new URLSearchParams({ capture: '1', mode: 'auto', ...query })
    await page.goto(`${site.url}/2025/?${params}`)
    await page
      .waitForFunction(() => window.atoll, undefined, { timeout: 90000 })
      .catch((e) => {
        throw new Error('The app did not start. ' + errors.join(' / ') + ' ' + e.message)
      })
    await page.evaluate(() => document.fonts.ready)
    return { page, errors, close }
  } catch (e) {
    await close()
    throw e
  }
}
