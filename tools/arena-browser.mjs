// Use the built site in two isolated Chrome profiles. The default exercises
// the bundled room server on loopback. --online uses the real Vercel
// directory and socket. Neither path can upload a public match.
import assert from 'node:assert/strict'
import { loopbackServer } from './arena-loopback.mjs'
import { wireReader } from './wire-reader.mjs'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { WebSocket } from 'ws'

const site = 'https://carbon.ihot1414.com'
const online = process.argv.includes('--online')
const full = process.argv.includes('--full')
const server = online ? undefined : await loopbackServer()
const local = server?.local
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-background-networking', '--enable-unsafe-swiftshader'],
})
const reader = await wireReader()
const errors = []
const additional = []
let recorded
let routeInfo
async function tab(url) {
  const page = await browser.newPage({ viewport: { width: 1152, height: 780 } })
  page.setDefaultTimeout(33000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', async (response) => {
    if (response.url().startsWith(site + '/api/rooms')) {
      const info = await response.json().catch(() => ({}))
      if (!response.ok()) console.error('Room error', response.status(), info.message)
      else routeInfo = info
    }
  })
  await page.route(site + '/**', (r) => {
    const u = new URL(r.request().url())
    if (u.pathname === '/api/rooms') {
      assert.equal(r.request().method(), 'POST')
      if (online) return r.continue()
      return r.fulfill({ json: server.directory })
    }
    if (u.pathname === '/api/matches' && r.request().method() === 'POST') {
      recorded = JSON.parse(gunzipSync(r.request().postDataBuffer()))
      return r.fulfill({ json: { id: recorded.id } })
    }
    assert.equal(r.request().method(), 'GET')
    return r.fulfill({ path: resolve('dist' + (u.pathname === '/' ? '/index.html' : u.pathname)) })
  })
  if (server) await server.route(page)
  await page.addInitScript(reader)
  await page.addInitScript(() => {
    // This suite exercises keyboard input even when a physical pad is active.
    Object.defineProperty(navigator, 'getGamepads', { value: () => [] })
    Object.defineProperty(window, 'RTCPeerConnection', { value: undefined })
    window.connections = 0
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        window.connection = this
        window.connections++
        const read = window.carbonWire.reader()
        this.addEventListener('message', ({ data }) => {
          if (typeof data !== 'string') return
          const packet = JSON.parse(data)
          window.update = read(packet) ?? window.update
          if (packet.welcome !== undefined) window.player = packet.welcome
        })
      }
    }
  })
  await page.goto(url)
  await page.waitForSelector('#crewPanel')
  await page.waitForSelector('#loading', { state: 'hidden' })
  return page
}
async function observer(room) {
  const ws = new WebSocket(local || routeInfo.url, { origin: site, handshakeTimeout: 8000 })
  additional.push(ws)
  await once(ws, 'open')
  ws.send(JSON.stringify({ join: room }))
  const [data] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) })
  return JSON.parse(data).welcome
}
let captain, driver
try {
  captain = await tab(site + '/?mode=team')
  await captain.click('[data-seat="0"]')
  await captain.click('#inviteArea summary')
  await captain.click('#region')
  await captain.getByRole('option', { name: process.env.ARENA_REGION || 'US West' }).click()
  const started = Date.now()
  await captain.click('#invite')
  await captain.waitForSelector('#invitation')
  const url = await captain.inputValue('#invitation')
  const hash = new URLSearchParams(new URL(url).hash.slice(1))
  assert.equal(hash.get('arena'), routeInfo.node)
  assert.equal(await captain.getAttribute('[data-seat="0"]', 'aria-pressed'), 'true')
  console.log('Room ready in', Date.now() - started, 'ms', routeInfo.region)
  await captain.screenshot({ path: 'output/arena-lobby.png' })
  driver = await tab(url)
  await driver.waitForSelector('[data-seat="2"]:enabled')
  await driver.fill('[aria-label=Username]', 'Alex')
  await driver.click('[data-seat="2"]')
  await captain.waitForSelector('[data-seat="2"]:disabled:has-text("Alex")')
  const guests = await Promise.all(Array.from({ length: 4 }, () => observer(hash.get('room'))))
  assert.equal(new Set(guests).size, 4)
  assert.ok(guests.every((id) => id >= 2))
  console.log('Four additional simultaneous joins on first attempt', guests)
  await driver.evaluate(() => window.connection.send(JSON.stringify({ command: 'start' })))
  await wait(350)
  assert.equal(await captain.evaluate(() => window.update.snapshot.running), false)
  await captain.click('#crewStart')
  await driver.waitForFunction(() => window.update?.snapshot.frame.time > 0.5)
  await driver.keyboard.down('e')
  await driver.waitForFunction(() => window.update.snapshot.frame.robots[1].omega > 0.05)
  await driver.keyboard.up('e')
  await driver.click('.matchHud .connection')
  await driver.waitForSelector('.connectionInfo')
  console.log((await driver.innerText('.connectionInfo')).replaceAll('\n', ' '))
  await driver.screenshot({ path: 'output/arena-match.png' })
  await driver.click('.matchHud .connection')
  const cdp = await captain.context().newCDPSession(captain)
  await cdp.send('Debugger.enable')
  const paused = new Promise((resolve) => cdp.once('Debugger.paused', resolve))
  await cdp.send('Debugger.pause')
  await paused
  const clock = () => driver.evaluate(() => window.update.snapshot.frame.time)
  const before = await clock()
  await wait(2500)
  const delta = (await clock()) - before
  await cdp.send('Debugger.resume')
  console.log('Match seconds during 2.5 s frozen captain', delta.toFixed(3))
  assert.ok(delta > 2.0)
  const [identity, connections] = await driver.evaluate(() => [window.player, window.connections])
  await driver.evaluate(() => window.connection.close())
  await driver.waitForFunction(
    (n) =>
      window.connections > n &&
      window.connection.readyState === 1 &&
      window.update.snapshot.owners[2] === window.player,
    connections,
  )
  await driver.waitForFunction(
    () =>
      window.update.snapshot.frame.time > 0 &&
      document.querySelector('#network')?.textContent === 'Connected',
  )
  await driver.reload()
  await driver.waitForFunction(
    () => window.update?.snapshot.owners[2] === window.player && window.update?.snapshot.running,
  )
  assert.equal(await driver.evaluate(() => window.player), identity)
  console.log('Driver retained identity and seat through socket loss and refresh')
  await captain.close()
  await driver.waitForSelector('#matchToggle')
  await driver.click('#matchToggle')
  await driver.waitForFunction(() => !window.update.snapshot.running)
  console.log('Captain transferred and paused the same match')
  if (full) {
    await driver.click('#matchToggle')
    await driver.waitForSelector('.results', { timeout: 155000 })
    await driver.getByText('Published', { exact: true }).waitFor()
    assert.equal(recorded.id, await driver.evaluate(() => window.update.snapshot.matchId))
    console.log('Final tape received and captured locally', recorded.frames.length, 'frames')
    await driver.getByText('Rematch', { exact: true }).click()
    await driver.waitForFunction(
      (id) => window.update.snapshot.running && window.update.snapshot.matchId !== id,
      recorded.id,
    )
  }
  assert.deepEqual(errors, [])
} catch (error) {
  for (const p of [captain, driver])
    if (p && !p.isClosed())
      console.log(
        await p
          .locator('#network')
          .textContent({ timeout: 1000 })
          .catch(() => ''),
        errors,
      )
  throw error
} finally {
  for (const ws of additional) ws.terminate()
  await browser.close()
  server?.kill()
}
