// Photograph scenes of a real match, a few ticks apart.
//
//   node tools/team-frames.mjs [scene,scene] [robot,robot] [ticks between]
//
// Images go to output/multiplayer-physics/<robot>-<scene>, with a contact sheet
// beside them. Needs Chrome. The scenes are in team-frames.ts.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const [wanted = 'all', robots = 'carbon', every = '9'] = process.argv.slice(2)
const folder = process.env.OUT ?? 'output/multiplayer-physics'
const server = await createServer({
  server: { port: 0, host: '127.0.0.1', hmr: false, watch: null },
  cacheDir: 'output/multiplayer-physics/.vite',
  logLevel: 'error',
})
await server.listen()
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--ignore-gpu-blocklist', '--enable-gpu'],
})
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 560 } })
  page.on('console', (m) => {
    if (m.type() === 'warning' || (m.type() === 'error' && !m.text().includes('404')))
      console.log(m.text().slice(0, 400))
  })
  page.on('pageerror', (e) => console.log(e.stack?.slice(0, 700)))
  await page.goto(server.resolvedUrls.local[0] + 'tools/team-frames.html')
  await page.waitForFunction(() => window.scene, null, { timeout: 180000 })
  const names = wanted === 'all' ? await page.evaluate(() => window.scenes) : wanted.split(',')
  for (const robot of robots.split(','))
    for (const name of names) {
      const dir = `${folder}/${robot}-${name}`
      let info
      try {
        info = await page.evaluate(([n, r]) => window.scene(n, r), [name, robot])
      } catch (error) {
        console.log(robot, name, String(error).split('\n')[0])
        continue
      }
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      // The first look at a robot fetches its model.
      await page.waitForTimeout(1200)
      const shots = []
      const steps = Math.floor((info.seconds * 60) / Number(every))
      for (let i = 0; i <= steps; i++) {
        const label = await page.evaluate((n) => window.step(n), i ? Number(every) : 1)
        const image = await page.screenshot({ type: 'jpeg', quality: 88 })
        writeFileSync(`${dir}/${String(i).padStart(2, '0')}.jpg`, image)
        shots.push({ label, src: 'data:image/jpeg;base64,' + image.toString('base64') })
      }
      const sheet = await browser.newPage({ viewport: { width: 1600, height: 900 } })
      await sheet.setContent(
        `<body style="margin:0;background:#111;color:#ddd;font:13px system-ui;display:grid;grid-template-columns:repeat(5,1fr);gap:4px">` +
          shots
            .map(
              (s) =>
                `<figure style="margin:0"><img src="${s.src}" style="width:100%;display:block"><figcaption style="padding:2px 6px">${s.label}</figcaption></figure>`,
            )
            .join('') +
          '</body>',
      )
      await sheet.waitForTimeout(150)
      await sheet.screenshot({ path: `${dir}.jpg`, type: 'jpeg', quality: 84, fullPage: true })
      await sheet.close()
      console.log(`${dir}.jpg`, shots.at(-1).label)
    }
} finally {
  await browser.close()
  await server.close()
}
