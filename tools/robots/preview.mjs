// Photograph a packed robot stowed, collecting and scoring on the real field.
//
//   node tools/robots/preview.mjs 2910 [pose ...]
//
// Images go to output/npc. Give no team to do all of them. Needs Chrome.
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const [team, ...only] = process.argv.slice(2)
const folder = process.env.OUT ?? 'output/npc'
mkdirSync(folder, { recursive: true })
const server = await createServer({
  server: { port: 0, host: '127.0.0.1', hmr: false, watch: null },
  logLevel: 'error',
})
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 740 } })
  page.on('console', (m) => {
    if (m.type() === 'warning' || (m.type() === 'error' && !m.text().includes('404')))
      console.log(m.text().slice(0, 500))
  })
  page.on('pageerror', (e) => console.log(e.stack?.slice(0, 700)))
  await page.goto(server.resolvedUrls.local[0] + 'tools/robots/preview.html')
  await page.waitForFunction(() => window.shoot, null, { timeout: 120000 })
  const teams = team && team !== 'all' ? [team] : await page.evaluate(() => window.teams)
  for (const id of teams)
    for (const pose of await page.evaluate((id) => window.poses(id), id)) {
      if (only.length && !only.includes(pose)) continue
      const info = await page.evaluate(([id, pose]) => window.stage(id, pose), [id, pose])
      const file = `${folder}/${id}-${pose.replace(':', '-')}.png`
      await page.screenshot({ path: file })
      console.log(file, info.triangles, 'triangles', info.calls, 'draws')
    }
} finally {
  await browser.close()
  await server.close()
}
