// Run after bun run build. --loopback starts an isolated copy of the game server.
import { loopbackServer } from './arena-loopback.mjs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const site = 'http://localhost:5187/'
const errors = []
const loopback = process.argv.includes('--loopback')
const online = process.argv.includes('--online')
const remote = 'https://carbon.ihot1414.com/'
let arena
async function tab(url, offline = false, usb = false) {
  const page = await browser.newPage({ offline, viewport: { width: 1280, height: 780 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(25000)
  // All simulator assets come from dist, even when exercising the helper's
  // production-origin check. No browser settings persist outside this test.
  await page.route((url.startsWith(remote) ? remote : site) + '**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/rooms')
      return arena ? route.fulfill({ json: arena.directory }) : route.continue()
    if (path.startsWith('/api/')) return route.abort()
    return route.fulfill({ path: resolve('dist' + (path === '/' ? '/index.html' : path)) })
  })
  if (usb) {
    const cdp = await page.context().newCDPSession(page)
    const { targetInfo } = await cdp.send('Target.getTargetInfo')
    for (const name of ['local-network-access', 'loopback-network']) {
      await cdp.send('Browser.setPermission', {
        permission: { name },
        setting: 'granted',
        browserContextId: targetInfo.browserContextId,
      })
    }
  }
  await page.addInitScript(() => {
    window.impacts = []
    window.sounds = []
    // Observe real decoded Web Audio sources, including the portable file.
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const buffer = this.buffer
      const offset = Math.floor((args[1] || 0) * buffer.sampleRate)
      const audible = buffer
        .getChannelData(0)
        .subarray(offset, offset + buffer.sampleRate)
        .some((sample) => Math.abs(sample) > 0.01)
      const sound = {
        channel: this.loop
          ? buffer.duration === 2
            ? 'robots'
            : 'crowd'
          : args.length === 3
            ? 'coach'
            : 'field',
        start: this.context.currentTime,
        audible,
        ended: false,
      }
      window.sounds.push(sound)
      this.addEventListener('ended', () => (sound.ended = this.context.currentTime))
      return start.apply(this, args)
    }
    window.testPads = [0, 1].map((index) => ({
      index,
      id: index ? 'PS5' : 'Xbox',
      mapping: 'standard',
      connected: true,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
      axes: [0, 0, 0, 0],
      vibrationActuator: {
        async playEffect(type, effect) {
          window.impacts.push({ index, type, ...effect })
          return 'complete'
        },
      },
    }))
    Object.defineProperty(navigator, 'getGamepads', { value: () => window.testPads })
  })
  if (arena) await arena.route(page)
  await page.goto(url)
  return page
}
const ready = async (page) => {
  await page.locator('#crewPanel').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('canvas.world').count(), 1)
}
const press = async (page, index, down, pad = 1) =>
  page.evaluate(
    ([index, down, pad]) => {
      window.testPads[pad].buttons[index].pressed = down
    },
    [index, down, pad],
  )
const seat = (n) => '[data-seat="' + n + '"]'
const steer = (page, axes) =>
  page.evaluate((axes) => {
    window.testPads[0].axes = axes
  }, axes)
const impacts = (page) => page.evaluate(() => window.impacts)
async function audioCheck(page) {
  await page.waitForFunction(() => window.sounds.every((sound) => sound.ended))
  const sounds = await page.evaluate(() => window.sounds)
  for (const channel of ['field', 'coach', 'robots'])
    assert.ok(
      sounds.some((s) => s.channel === channel && s.audible),
      'Missing ' + channel,
    )
  assert.ok(!sounds.some((s) => s.channel === 'crowd'))
  assert.equal(sounds.filter((s) => s.channel === 'field').length, 1)
  const speech = sounds.filter((s) => s.channel === 'coach')
  for (let i = 1; i < speech.length; i++)
    assert.ok(speech[i].start >= speech[i - 1].ended + 0.14, 'Coach interrupted another line')
}
// Each panel hugs its own corner and leaves the others alone.
async function cornered(page) {
  const { width, height } = page.viewportSize()
  const box = (selector) => page.locator(selector).boundingBox()
  const score = await box('#crewScoreboard')
  const tools = await box('.crewTools')
  const call = await box('#coach')
  const grid = await box('#coachStats')
  const near = (gap) => gap >= 0 && gap <= 16
  assert.ok(near(score.x) && near(score.y), 'Score left the top left corner')
  assert.ok(near(width - tools.x - tools.width) && near(tools.y), 'Tools left the top right corner')
  assert.ok(near(call.x) && near(height - call.y - call.height), 'Call left the lower left corner')
  assert.ok(near(width - grid.x - grid.width), 'Grid left the right edge')
  const panels = []
  for (const selector of [
    '#crewScoreboard',
    '.crewView',
    '.crewActions',
    '#crewReadout',
    '#coach',
    '#coachStats',
  ])
    panels.push([selector, await box(selector)])
  for (const [i, [a, p]] of panels.entries())
    for (const [b, q] of panels.slice(i + 1))
      assert.ok(
        p.x + p.width <= q.x + 0.5 ||
          q.x + q.width <= p.x + 0.5 ||
          p.y + p.height <= q.y + 0.5 ||
          q.y + q.height <= p.y + 0.5,
        a + ' overlaps ' + b,
      )
}
// The match ID alone casts the robots in the empty seats. Work the cast out here
// too, so that every page is held to the same six numbers.
const { outputFiles } = await build({
  entryPoints: ['src/2023/robots/lineup.ts'],
  bundle: true,
  write: false,
  format: 'esm',
})
const { lineup: cast } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
/** `players` gives the number of each crewed robot, by its place in the lineup. */
async function lineup(page, players) {
  const expected = (match) => cast(match).map(({ team }, i) => players[i] ?? team)
  let match, tags
  for (const end = Date.now() + 25000; Date.now() < end; await page.waitForTimeout(50)) {
    ;[match, tags] = await page.evaluate(() => [
      document.querySelector('#crewWorld').dataset.match,
      [...document.querySelectorAll('.crewTag')].map((tag) => tag.textContent),
    ])
    if (match && tags.join() === expected(match).join()) break
  }
  assert.ok(match, 'The page has no match')
  const numbers = expected(match)
  assert.deepEqual(tags, numbers.map(String))
  assert.equal(new Set(numbers).size, 6)
  assert.deepEqual(await page.locator('#seats strong small').allTextContents(), numbers.map(String))
  await page.click('#closeSeats')
  await page.click('#crewFollow')
  assert.deepEqual(
    (await page.getByRole('option').allTextContents()).map((s) => s.split(' · ')[1]),
    numbers.map(String),
  )
  await page.keyboard.press('Escape')
  await page.click('#showSeats')
  return match
}
async function scoreFeedback(page, pad) {
  await page.waitForFunction(() => window.impacts.some((h) => h.strongMagnitude === 0.8))
  assert.deepEqual(
    (await impacts(page)).map((h) => [h.index, h.strongMagnitude]),
    [
      [pad, 0.42],
      [pad, 0.8],
    ],
  )
  await page.evaluate(() => (window.impacts = []))
}
const offset = (page) =>
  page.evaluate(() =>
    Math.abs(
      parseFloat(document.querySelector('.crewTag.watch').style.left) -
        document.querySelector('#crewWorld').clientWidth / 2,
    ),
  )
const status = (p, text) =>
  p.waitForFunction((s) => document.querySelector('#crewReadout').textContent.includes(s), text)
async function stationary(page) {
  const view = page.locator('#crewWorld')
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect.getComputedTiming().endTime === Infinity),
  )
  // Locator screenshots include overlays. RTT keeps changing when play is paused.
  const capture = () => view.screenshot({ style: '.connection { visibility:hidden !important }' })
  // A still picture first collects samples for cleaner edges, then stops.
  let first = await capture()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(250)
    const next = await capture()
    if (first.equals(next)) break
    first = next
  }
  // Cross two 500 ms roster broadcasts while the clock is stopped.
  await page.waitForTimeout(1150)
  assert.ok(first.equals(await capture()), 'Field or labels moved while paused')
}
async function drag(page) {
  await page.mouse.move(510, 363)
  await page.mouse.down()
  await page.mouse.move(620, 410, { steps: 5 })
  await page.mouse.up()
}
const coachCall = (page, text) =>
  page.waitForFunction((s) => document.querySelector('#coachCall').textContent === s, text)
try {
  // Requires a wired Series pad and the running helper. Exercises the
  // physical output twice. Only stick inputs are synthetic here.
  if (process.argv.includes('--usb')) {
    const p = await tab('https://carbon.ihot1414.com/?mode=team&quality=low', false, true)
    await ready(p)
    await p.click(seat(2))
    await p.click(seat(3))
    const replies = []
    p.on('websocket', (ws) =>
      ws.on('framereceived', ({ payload }) => replies.push(String(payload))),
    )
    await p.click('#controllerSetup')
    await p.selectOption('#rumbleOutput', '0')
    await p.waitForFunction(() =>
      document.querySelector('#rumbleState').textContent.includes('connected'),
    )
    assert.deepEqual(replies, ['ready'])
    await p.click('#testRumble')
    await p.waitForTimeout(450)
    assert.deepEqual(replies, ['ready', 'pulse'])
    await steer(p, [0, 0, 1, 0])
    await p.click('#backToSeats')
    await p.click('#crewStart')
    await p.waitForFunction(() => window.impacts.length > 0)
    await p.click('#matchToggle')
    await p.waitForTimeout(250)
    assert.equal(replies[2], 'pulse')
    assert.ok((await impacts(p)).every((h) => h.index === 1))
    console.log('USB helper', replies)
    await p.close()
  }
  const file = pathToFileURL(resolve('output/Arm Lab.html'))
  file.search = '?mode=team&quality=low'
  const local = await tab(file.href, true)
  await ready(local)
  await local.fill('[aria-label="Username"]', 'Driver 14')
  await local.locator('[aria-label="Username"]').blur()
  await cornered(local)
  await lineup(local, {})
  assert.equal(await local.locator('#invite').isVisible(), false)
  await local.evaluate(() => {
    window.paired = window.testPads
    window.testPads = []
  })
  await local.click('#controllerSetup')
  await local.waitForSelector('#padHelp:visible')
  assert.match(await local.innerText('#padHelp'), /USB or Bluetooth.*Press any button/)
  await local.click('#backToSeats')
  await local.click('#closeSeats')
  await drag(local)
  await stationary(local)
  await local.click('#showSeats')
  for (let i = 0; i < 6; i++) {
    await local.click(seat(i * 2))
    const col = String(1 + 4 * (i % 3))
    await coachCall(local, 'Column ' + col + ' · High · ' + (col === '5' ? 'Cube' : 'Cone'))
    assert.equal(await local.innerText('#crewCamera'), 'Station · track')
    assert.equal(
      (await local.innerText('#crewFollow')).split(' · ')[0],
      (i < 3 ? 'Blue ' : 'Red ') + ((i % 3) + 1),
    )
    await local.waitForFunction((c) => document.querySelector('#coachPin').textContent === c, col)
    assert.ok(await local.locator('#coachPin').isVisible())
    assert.equal(await local.locator('#coachPin svg:visible').count(), 1)
    assert.equal(await local.locator('#coachGrid span[class] svg').count(), 27)
    assert.equal(await local.locator('#coachGrid .selected').count(), 1)
    assert.equal(await local.locator('#coachGrid span[class]').count(), 27)
    assert.equal(await local.textContent('#placedTotal'), '0 placed')
    assert.equal(await local.textContent('#pickupLabel'), 'Next')
    assert.match(await local.textContent('#pickupName'), /^(Cone|Cube) · Midfield/)
    assert.match(await local.textContent('#pickupRange'), /^\d+\.\d m$/)
  }
  await local.click(seat(2))
  await local.click('#closeSeats')
  await local.click('#crewCamera')
  await local.getByRole('option', { name: 'Overhead', exact: true }).click()
  await local.click('#showSeats')
  await local.click(seat(3))
  await coachCall(local, 'Column 5 · High · Cube')
  await lineup(local, { 1: 1414 })
  assert.equal(await local.innerText('#crewCamera'), 'Station · track')
  await local.click('#closeSeats')
  // Closing the roster leaves the pointer on the camera picker. Finish
  // its hover transition before comparing the two stationary field frames.
  await local.mouse.move(510, 363)
  const beforeDrag = await local.locator('#crewWorld').screenshot({ animations: 'disabled' })
  await drag(local)
  assert.ok(beforeDrag.equals(await local.locator('#crewWorld').screenshot()))
  await stationary(local)
  await local.click('#showSeats')
  await local.evaluate(() => (window.testPads = window.paired))
  await local.waitForFunction(() =>
    document.querySelector('#operatorPad').textContent.includes('Pad 2'),
  )
  assert.equal(await local.innerText('#driverPad'), 'Pad 1 · Xbox')
  assert.equal(await local.innerText('#response'), 'Cubic')
  await local.click('#controllerSetup')
  await local.click('#response')
  await local.getByRole('listbox').waitFor()
  await local.keyboard.press('Escape')
  await local.getByRole('listbox').waitFor({ state: 'hidden' })
  await local.click('#operatorPad')
  await local.getByRole('option', { name: /Pad 1/ }).click()
  assert.equal(await local.innerText('#driverPad'), 'Keyboard')
  await local.click('#operatorPad')
  await local.getByRole('option', { name: /Pad 2/ }).click()
  await local.click('#driverPad')
  await local.getByRole('option', { name: /Pad 1/ }).click()
  if (process.env.ARCADE_SCREENSHOTS) await local.screenshot({ path: 'output/pads.png' })
  await local.click('#stickLayout')
  await local.getByRole('option', { name: 'Left stick', exact: true }).click()
  await local.click('#response')
  await local.getByRole('option', { name: 'Linear', exact: true }).click()
  assert.equal(await local.textContent('#translateStick'), 'Left stick')
  assert.equal(await local.textContent('#rotateStick'), 'Right stick')
  assert.equal(await local.isChecked('#invertRotation'), false)
  await local.check('#invertRotation')
  assert.equal(await local.textContent('#rotateStick'), 'Right stick (inverted)')
  await steer(local, [1, 0, 0, 0])
  await local.click('#backToSeats')
  await local.click('#crewStart')
  await local.waitForFunction(() => window.impacts.length >= 2)
  await local.waitForFunction(() => window.sounds.some((s) => s.channel === 'coach'))
  await local.click('#matchToggle')
  await steer(local, [0, 0, 0, 0])
  await local.waitForFunction(() => document.querySelector('#phase').textContent === 'PAUSED')
  await audioCheck(local)
  const hits = await impacts(local)
  assert.deepEqual(
    hits.slice(0, 2).map((h) => h.index),
    [0, 1],
  )
  assert.ok(
    hits.every(
      (h) =>
        h.type === 'dual-rumble' &&
        h.duration > 0 &&
        h.strongMagnitude > 0 &&
        h.strongMagnitude <= 1,
    ),
  )
  assert.ok((await offset(local)) < 1, 'Tracking must hold a strafing robot in the center')
  await local.click('#crewCamera')
  await local.getByRole('option', { name: 'Station · fixed', exact: true }).click()
  await local.waitForFunction(
    () =>
      Math.abs(
        parseFloat(document.querySelector('.crewTag.watch').style.left) -
          document.querySelector('#crewWorld').clientWidth / 2,
      ) > 60,
  )
  await stationary(local)
  assert.ok((await offset(local)) > 60, 'Fixed station must let the robot move off center')
  assert.deepEqual(await impacts(local), hits)
  await local.click('#showSeats')
  await local.click('#controllerSetup')
  await local.getByRole('tab', { name: 'Audio' }).click()
  assert.equal(await local.locator('#crowdVolume').count(), 0)
  await local.getByRole('slider', { name: 'Field sounds' }).press('Home')
  await local.getByRole('tab', { name: 'Controllers' }).click()
  await local.uncheck('#rumble')
  await local.click('#backToSeats')
  await local.click('#crewReset:visible, .matchHud:not([inert]) #matchReset')
  await local.reload()
  await ready(local)
  assert.equal(await local.inputValue('[aria-label="Username"]'), 'Driver 14')
  assert.equal(await local.innerText('#stickLayout'), 'Left stick')
  assert.equal(await local.innerText('#response'), 'Linear')
  assert.equal(await local.isChecked('#rumble'), false)
  assert.equal(await local.inputValue('#fieldVolume'), '0')
  assert.equal(await local.isChecked('#invertRotation'), true)
  await local.click(seat(2))
  await local.click(seat(3))
  await local.click('#controllerSetup')
  await local.click('#stickLayout')
  await local.getByRole('option', { name: 'Right stick', exact: true }).click()
  assert.equal(await local.textContent('#rotateStick'), 'Left stick (inverted)')
  await local.uncheck('#invertRotation')
  await local.click('#response')
  await local.getByRole('option', { name: 'Cubic', exact: true }).click()
  await local.click('#backToSeats')
  await local.click('#crewStart')
  await press(local, 2, true)
  await status(local, 'Mid node')
  await coachCall(local, 'Column 5 · Mid · Cube')
  await press(local, 2, false)
  // Straight back. Sideways, a post can knock the cube out of the raised hand.
  await steer(local, [0, 0, 0, -1])
  await status(local, '70% drive')
  assert.deepEqual(await impacts(local), [])
  await steer(local, [0, 0, 0, 0])
  await press(local, 7, true, 0)
  await status(local, 'Dropped')
  await status(local, 'Empty')
  await press(local, 7, false, 0)
  await local.click('#crewReset:visible, .matchHud:not([inert]) #matchReset')
  await local.click(seat(3))
  await local.click('#controllerSetup')
  await local.check('#rumble')
  await local.click('#backToSeats')
  // Dropped right at the grid, the cube falls into the bottom row, and counts once
  // the robot is off it. The drop is silent, and the score is felt like any other.
  await press(local, 7, true, 0)
  await local.click('#crewStart')
  await status(local, 'Dropped')
  assert.deepEqual(await impacts(local), [])
  await press(local, 7, false, 0)
  await steer(local, [0, 0, 0, -0.6])
  await local.waitForTimeout(500)
  await steer(local, [0, 0, 0, 0])
  await status(local, 'Scored')
  await scoreFeedback(local, 0)
  await local.click('#crewReset:visible, .matchHud:not([inert]) #matchReset')
  await press(local, 5, true, 0)
  await local.click('#crewStart')
  await local.waitForFunction(() =>
    document.querySelector('#coachCue').textContent.includes('Aligning'),
  )
  await status(local, '70% drive')
  await status(local, 'Scored')
  await scoreFeedback(local, 0)
  await press(local, 5, false, 0)
  await local.click('#crewReset:visible, .matchHud:not([inert]) #matchReset')
  await local.click(seat(3))
  await local.evaluate(() => (window.testPads[0] = null))
  await local.waitForFunction(() =>
    document.querySelector('#driverPad').textContent.includes('Keyboard'),
  )
  assert.equal(await local.innerText('#operatorPad'), 'Pad 2 · PS5')
  await local.click('#crewReset:visible, .matchHud:not([inert]) #matchReset')
  await status(local, 'Stowed')
  await local.click('#closeSeats')
  await local.click('#crewCamera')
  await local.getByRole('option', { name: 'Station · track', exact: true }).click()
  await local.click('#showSeats')
  await local.setViewportSize({ width: 360, height: 720 })
  await local.click(seat(6))
  await lineup(local, { 1: 1414, 3: 9414 })
  await local.click('#closeSeats')
  await cornered(local)
  assert.ok(await local.locator('#coach').isVisible())
  await coachCall(local, 'Column 1 · High · Cone')
  assert.ok(await local.locator('#coachPin').isVisible())
  assert.equal(await local.evaluate(() => document.documentElement.scrollWidth), 360)
  await local.click('#showSeats')
  assert.ok(await local.locator('#crewPanel').isVisible())
  await local.close()
  if (loopback || online) {
    if (loopback) arena = await loopbackServer()
    const host = await tab(remote + '?quality=low')
    await host.click('#teamLink')
    await ready(host)
    await host.click(seat(2))
    await host.click('#inviteArea summary')
    await host.click('#invite')
    await host.waitForSelector('#invitation:visible')
    const url = await host.inputValue('#invitation')
    assert.ok(url.startsWith(remote + '?mode=team#room=carbon23-'))
    const guest = await tab(url)
    await ready(guest)
    await guest.waitForSelector(seat(3) + ':enabled')
    assert.equal(await guest.locator(seat(2)).isDisabled(), true)
    assert.equal(await guest.locator('#crewStart').isVisible(), false)
    await guest.fill('[aria-label=Username]', 'Alex')
    await guest.click(seat(3))
    await host.waitForSelector(seat(3) + ':has-text("Alex")')
    await host.waitForSelector(seat(3) + ':disabled')
    await coachCall(guest, 'Column 5 · High · Cube')
    assert.equal(await guest.innerText('#crewCamera'), 'Station · track')
    assert.match(await guest.innerText('#coachCue'), /Y \/ △/)
    await host.click('#crewStart')
    await press(guest, 3, true)
    await status(host, 'High node')
    await press(guest, 3, false)
    await press(guest, 4, true)
    await status(host, 'Scored')
    await press(guest, 4, false)
    await status(guest, 'Scored')
    await Promise.all([scoreFeedback(host, 0), scoreFeedback(guest, 1)])
    await host.click('#matchToggle')
    await guest.waitForFunction(() => document.querySelector('#phase').textContent === 'PAUSED')
    await Promise.all([audioCheck(host), audioCheck(guest)])
    for (const id of ['blueScore', 'redScore', 'crewClock'])
      assert.equal(await host.textContent('#' + id), await guest.textContent('#' + id))
    for (const page of [host, guest]) {
      assert.ok(await page.locator('#coachGrid .cube.filled[title^="High 5"]').isVisible())
      assert.notEqual(await page.textContent('#coachCall'), 'Column 5 · High · Cube')
      assert.equal(await page.textContent('#pickupLabel'), 'Get')
      assert.equal(await page.textContent('#placedTotal'), '1 placed')
      assert.deepEqual(await page.locator('#crewPlaced span').allTextContents(), ['1', '0', '0'])
      assert.equal(await page.locator('#coachGrid .cube.filled.ours').count(), 1)
    }
    assert.equal(await host.textContent('#coachCall'), await guest.textContent('#coachCall'))
    await host.click('#crewCamera')
    await host.getByRole('option', { name: 'Field', exact: true }).click()
    await stationary(guest)
    await host.click('#matchReset')
    for (const page of [host, guest]) {
      await page.waitForFunction(
        () => document.querySelector('#placedTotal').textContent === '0 placed',
      )
      assert.equal(await page.locator('#coachGrid .ours').count(), 0)
    }
    await steer(host, [0, 0, 1, 0])
    await host.click('#crewStart')
    await guest.waitForFunction(() => window.impacts.length > 0)
    await host.click('#matchToggle')
    assert.ok((await impacts(host)).length > 0)
    assert.ok((await impacts(host)).every((h) => h.index === 0))
    assert.ok((await impacts(guest)).every((h) => h.index === 1))
    await guest.click('#showSeats')
    await host.click('#showSeats')
    await guest.click('#spectate')
    await host.waitForSelector(seat(3) + ':enabled')
    assert.equal(await host.innerText('#crewCamera'), 'Field')
    await guest.click(seat(8))
    await host.waitForSelector(seat(8) + ':disabled')
    const matches = []
    for (const p of [host, guest]) matches.push(await lineup(p, { 1: 1414, 4: 9414 }))
    assert.equal(matches[0], matches[1])
    await guest.close()
    await host.waitForSelector(seat(8) + ':enabled')
    assert.equal(await lineup(host, { 1: 1414 }), matches[0])
  }
  assert.deepEqual(errors, [])
  console.log(
    'Drive team Chrome checks passed' +
      (loopback || online ? ' including the regional invite' : ''),
  )
} finally {
  await browser.close()
  arena?.kill()
}
