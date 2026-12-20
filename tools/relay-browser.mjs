// Force the connection path for players who can reach the game but can't
// exchange WebRTC packets. The page and game assets always come from dist.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { WebSocket } from 'ws'

const site = 'https://carbon.ihot1414.com'
const online = process.argv.includes('--online')
let server
let local
if (!online) {
  execFileSync('bun', [
    'build',
    'api/relay.ts',
    '--target',
    'node',
    '--external',
    'ws',
    '--outfile',
    'output/relay.mjs',
  ])
  server = (await import('../output/relay.mjs')).default
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  local = '127.0.0.1:' + server.address().port
}
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const errors = []
async function tab(url, blockPeer = false) {
  const page = await browser.newPage()
  page.setDefaultTimeout(16000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route(site + '/**', (r) => {
    const path = new URL(r.request().url()).pathname
    assert.equal(r.request().method(), 'GET')
    return r.fulfill({ path: resolve('dist' + (path === '/' ? '/index.html' : path)) })
  })
  if (!online) {
    await page.routeWebSocket('**/api/relay', (route) => {
      const ws = new WebSocket('ws://' + local + '/api/relay', { origin: 'http://' + local })
      route.onMessage((m) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(m)
        else ws.once('open', () => ws.send(m))
      })
      route.onClose(() => ws.close())
      ws.on('message', (m) => route.send(m.toString()))
      ws.on('close', (code) => route.close({ code: code >= 4000 ? code : 1000 }))
    })
  }
  // The broker is reachable, but no ICE candidate can reach the other side.
  await page.routeWebSocket('**/peerjs?**', (ws) => ws.send(JSON.stringify({ type: 'OPEN' })))
  await page.addInitScript((block) => {
    if (block) Object.defineProperty(window, 'RTCPeerConnection', { value: undefined })
    else
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor() {
          super({ iceServers: [] })
        }
      }
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        if (new URL(this.url).pathname === '/api/relay') window.relay = this
      }
    }
    window.progress = []
    setInterval(() => {
      const status = document.querySelector('#network')?.textContent
      if (status && status !== window.progress.at(-1)) window.progress.push(status)
    }, 40)
  }, blockPeer)
  await page.goto(url)
  await page.locator('#crewPanel').waitFor()
  return page
}
const seat = '[data-seat="3"]'
const seated = async (host) => host.waitForSelector(seat + ':disabled:has-text("Alex")')
try {
  const host = await tab(site + '/?mode=team')
  await host.click('[data-seat="2"]')
  await host.click('#inviteArea summary')
  await host.click('#invite')
  await host.waitForSelector('#invitation')
  const url = await host.inputValue('#invitation')
  assert.ok(url.startsWith(site + '/?mode=team#room=carbon23-'))
  const guest = await tab(url)
  await guest.waitForSelector(seat + ':enabled')
  assert.ok(
    (await guest.evaluate(() => window.progress)).some((message) => message.includes('relay')),
  )
  await guest.fill('[aria-label=Username]', 'Alex')
  await guest.click(seat)
  await seated(host)
  console.log('Guest joined and claimed Operator with direct connections unavailable')
  await host.click('#crewStart')
  await guest.waitForFunction(() => document.querySelector('#phase').textContent === 'TELEOP')
  await guest.keyboard.down('y')
  await host.waitForFunction(() =>
    document.querySelector('#crewReadout').textContent.includes('High node'),
  )
  await guest.keyboard.up('y')
  await guest.keyboard.down('f')
  for (const page of [host, guest])
    await page.waitForFunction(() =>
      document.querySelector('#crewReadout').textContent.includes('Scored'),
    )
  await guest.keyboard.up('f')
  await host.click('#matchToggle')
  await guest.waitForFunction(() => document.querySelector('#phase').textContent === 'PAUSED')
  for (const id of ['blueScore', 'redScore', 'crewClock'])
    assert.equal(await host.textContent('#' + id), await guest.textContent('#' + id))
  await host.click('#matchReset')
  await guest.waitForSelector('#crewPanel:visible')
  for (const page of [guest, host]) {
    const before = await guest.textContent('#network')
    await page.evaluate(() => window.relay.close())
    await guest.waitForFunction((previous) => {
      const status = document.querySelector('#network').textContent
      return status.startsWith('Connected') && status !== previous
    }, before)
    await seated(host)
  }
  console.log('Synchronized clock, scores, pause, reset and seat recovery after both disconnects')
  await guest.close()
  await host.waitForSelector(seat + ':enabled')
  const blocked = await tab(url, true)
  await blocked.click(seat + ':enabled')
  await host.waitForSelector(seat + ':disabled')
  await host.close()
  await blocked.waitForSelector('#retry:visible')
  assert.match(await blocked.textContent('#network'), /Room unavailable/)
  assert.deepEqual(errors, [])
  console.log('No WebRTC, host departure and bounded retry passed')
} catch (e) {
  for (const context of browser.contexts())
    for (const page of context.pages())
      console.error(
        await page
          .evaluate(() => [window.progress, document.querySelector('#crewReadout')?.textContent])
          .catch(() => []),
      )
  console.error(errors)
  throw e
} finally {
  await browser.close()
  server?.close()
}
