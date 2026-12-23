// Exercise Carbon's actual room bundle with simulated hardware. This never
// opens the real USB helper, allocates a Vercel room or publishes a result.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { loopbackServer } from './arena-loopback.mjs'
import { wireReader } from './wire-reader.mjs'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const site = 'https://carbon.ihot1414.com'
const arena = await loopbackServer()
const errors = []
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(18000)
await page.route(site + '/**', (r) => {
  const path = new URL(r.request().url()).pathname
  if (path === '/api/rooms') return r.fulfill({ json: arena.directory })
  if (path.startsWith('/api/')) return r.abort()
  return r.fulfill({ path: resolve('dist' + (path.endsWith('/') ? path + 'index.html' : path)) })
})
await arena.route(page)
let helper,
  connects = 0
await page.routeWebSocket('ws://127.0.0.1:31414/**', (ws) => {
  helper = ws
  connects++
  ws.onMessage(() => ws.send('ready'))
})
await page.addInitScript(await wireReader())
await page.addInitScript(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
  window.plug = (index) => {
    window.pad = {
      index,
      id: 'Xbox Series',
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
    }
  }
  window.plug(0)
  Object.defineProperty(navigator, 'getGamepads', {
    value: () => (window.pad ? [...Array(window.pad.index).fill(null), window.pad] : []),
  })
  window.WebSocket = class extends WebSocket {
    constructor(...args) {
      super(...args)
      const read = window.carbonWire.reader()
      this.addEventListener('message', ({ data }) => {
        if (typeof data !== 'string' || !data.startsWith('{')) return
        const update = read(JSON.parse(data))
        if (update) window.robot = update.snapshot.frame.robots[1]
      })
    }
  }
})
const ready = () => page.waitForSelector('#loading', { state: 'hidden' })
const driver = (name) =>
  page.waitForFunction(
    (name) => document.querySelector('#driverPad')?.textContent.includes(name),
    name,
  )
const stick = (axis, value) => page.evaluate(([i, x]) => (window.pad.axes[i] = x), [axis, value])
try {
  await page.goto(site + '/?mode=team')
  await ready()
  await page.click('[data-seat="2"]')
  await page.click('#controllerSetup')
  await driver('Pad 1')
  await stick(0, 0.75)
  await page.waitForFunction(
    () => Number(document.querySelector('.padMonitor circle')?.getAttribute('cx')) > 75,
  )
  await stick(0, 0)
  await page.click('#driverPad')
  await page.getByRole('option', { name: 'Keyboard' }).click()
  await page.click('#driverPad')
  await page.getByRole('option', { name: /Pad 1/ }).click()
  await page.click('#stickLayout')
  await page.getByRole('option', { name: 'Left stick' }).click()
  await page.selectOption('#rumbleOutput', '0')
  const connected = () =>
    page.waitForFunction(() =>
      document.querySelector('#rumbleState').textContent.includes('USB connected'),
    )
  await connected()
  await helper.close()
  await page.waitForFunction(() =>
    document.querySelector('#rumbleState').textContent.includes('Reconnecting'),
  )
  await connected()
  assert.equal(connects, 2)
  await page.click('#backToSeats')
  await page.click('#inviteArea summary')
  await page.click('#invite')
  await page.waitForSelector('#invitation')
  await page.click('#crewStart')
  // Observe server velocity, not just the local predicted motion.
  for (const index of [3, 0, 2]) {
    await stick(1, -0.65)
    await page.waitForFunction(() => window.robot?.vx < -0.15)
    await page.evaluate(() => (window.pad = null))
    await driver('Keyboard')
    await page.waitForFunction(() => Math.abs(window.robot.vx) < 0.05)
    await page.evaluate((index) => window.plug(index), index)
    await driver('Pad ' + (index + 1))
    await connected()
    assert.equal(await page.inputValue('#rumbleOutput'), String(index))
    await stick(1, 0.65)
    await page.waitForFunction(() => window.robot.vx > 0.15)
    await stick(1, 0)
  }
  await page.reload()
  await ready()
  await driver('Pad 1')
  assert.equal(await page.textContent('#stickLayout'), 'Left stick')
  await connected()
  assert.equal(await page.inputValue('#rumbleOutput'), '0')
  await page.waitForSelector('[data-seat="2"][aria-pressed=true]', { state: 'attached' })
  await stick(0, 0.75)
  await page.waitForFunction(() => window.robot?.vz < -0.15)
  console.log(
    'Server confirmed drive, neutral disconnect, three reassignments, USB recovery and seat after reload.',
  )
  await page.goto(site + '/?mode=live&traffic=0&seed=0')
  await ready()
  await page.waitForFunction(() =>
    document.querySelector('#soloController').textContent.includes('Left stick'),
  )
  await page.waitForSelector('#drivePrompt:visible')
  assert.match(await page.innerText('#soloInput'), /Left stick/)
  await page.click('#soloInput')
  await page.waitForSelector('#pilot:visible')
  await page.getByRole('combobox', { name: 'Drive stick', exact: true }).waitFor()
  await stick(0, 0.8)
  await page.waitForFunction(
    () => parseFloat(document.querySelector('#driveSpeed').textContent) > 0.3,
  )
  await page.evaluate(() => (window.pad.buttons[4].pressed = true))
  await page.waitForFunction(
    () => parseFloat(document.querySelector('#driveSpeed').textContent) === 0,
  )
  await stick(0, 0)
  await page.evaluate(() => {
    window.pad.buttons[4].pressed = false
    window.pad.buttons[0].pressed = true
  })
  // A works the arm as in a match. The driver keeps the wheels, and the left
  // trigger lines the robot up with the cone.
  const label = (text) =>
    page.waitForFunction(
      (text) => document.querySelector('#driving').textContent.includes(text),
      text,
    )
  await label('Reaching for cone')
  assert.ok(await page.isVisible('#pilot'), 'A must leave the driver in control')
  await page.evaluate(() => (window.pad.buttons[6].pressed = true))
  await label('Holding cone')
  await page.waitForTimeout(600)
  assert.match(await page.innerText('#driving'), /Holding cone/, 'held A must not let go again')
  assert.ok(await page.isVisible('#pilot'), 'held A must not issue another command')
  await page.evaluate(() => (window.pad.buttons[0].pressed = window.pad.buttons[6].pressed = false))
  console.log('Solo Carbon drove, braked and picked up using a simulated pad.')
  await page.goto(site + '/2024/?mode=manual&traffic=0&seed=51')
  await ready()
  await page.waitForFunction(() =>
    document.querySelector('#soloController').textContent.includes('Left stick'),
  )
  await stick(1, -1)
  await page.waitForFunction(() =>
    /[1-9]\.\d \/ [0-9.]+ m\/s/.test(document.querySelector('#readings').textContent),
  )
  await page.evaluate(() => (window.pad.buttons[3].pressed = true))
  await page.waitForFunction(() => document.querySelector('#target').textContent === 'Amp')
  console.log('Solo Encore drove and changed target with the same preferences.')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(
    await page.evaluate(() => ({
      path: location.pathname + location.search,
      driver: document.querySelector('#driverPad')?.textContent,
      feedback: document.querySelector('#rumbleState')?.textContent,
      speed: document.querySelector('#driveSpeed')?.textContent,
      readings: document.querySelector('#readings')?.textContent,
      action: document.querySelector('#driving')?.textContent,
    })),
    errors,
  )
  throw e
} finally {
  await browser.close()
  arena.kill()
}
