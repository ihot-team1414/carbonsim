// Run after bun run build. --online contacts the public PeerJS broker to
// negotiate a real data channel between two isolated browser contexts.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const site = 'http://localhost:5187/'
const errors = []
async function tab(url, offline = false, usb = false) {
  const page = await browser.newPage({ offline, viewport: { width: 1280, height: 780 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(25000)
  // All simulator assets come from dist, even when exercising the helper's
  // production-origin check. No browser settings persist outside this test.
  await page.route((usb ? 'https://carbon.ihot1414.com/' : site) + '**', (route) => {
    const path = new URL(route.request().url()).pathname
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
  for (const channel of ['field', 'crowd', 'coach', 'robots'])
    assert.ok(
      sounds.some((s) => s.channel === channel && s.audible),
      'Missing ' + channel,
    )
  assert.equal(sounds.filter((s) => s.channel === 'field').length, 1)
  const speech = sounds.filter((s) => s.channel === 'coach')
  for (let i = 1; i < speech.length; i++)
    assert.ok(speech[i].start >= speech[i - 1].ended + 0.14, 'Coach interrupted another line')
}
async function centered(page) {
  const score = await page.locator('#crewScoreboard').boundingBox()
  const field = await page.locator('#crewWorld').boundingBox()
  assert.ok(Math.abs(score.x + score.width / 2 - field.x - field.width / 2) < 1)
  assert.ok(await page.locator('#phase').isVisible())
}
async function lineup(page, numbers) {
  await page.waitForFunction(
    (teams) =>
      [...document.querySelectorAll('.crewTag')].map((tag) => tag.textContent).join() ===
      teams.join(),
    numbers,
  )
  assert.deepEqual(await page.locator('#seats strong small').allTextContents(), numbers.map(String))
  assert.deepEqual(
    (await page.locator('#crewFollow option').allTextContents()).map((s) => s.split(' · ')[1]),
    numbers.map(String),
  )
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
  const first = await view.screenshot()
  // Cross two 500 ms roster broadcasts while the clock is stopped.
  await page.waitForTimeout(1150)
  assert.ok(first.equals(await view.screenshot()), 'Field or labels moved while paused')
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
    await p.selectOption('#rumbleOutput', '0')
    await p.waitForFunction(() =>
      document.querySelector('#rumbleState').textContent.includes('connected'),
    )
    assert.deepEqual(replies, ['ready'])
    await p.click('#testRumble')
    await p.waitForTimeout(450)
    assert.deepEqual(replies, ['ready', 'pulse'])
    await steer(p, [0, 0, 1, 0])
    await p.click('#crewStart')
    await p.waitForFunction(() => window.impacts.length > 0)
    await p.click('#crewStart')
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
  await centered(local)
  await lineup(local, [2075, 973, 4607, 5419, 3655, 6672])
  assert.equal(await local.locator('#invite').isVisible(), false)
  await local.evaluate(() => {
    window.paired = window.testPads
    window.testPads = []
  })
  await local.waitForSelector('#padHelp:visible')
  assert.match(await local.innerText('#padHelp'), /USB or Bluetooth.*Press any button/)
  await drag(local)
  await stationary(local)
  for (let i = 0; i < 6; i++) {
    await local.click(seat(i * 2))
    const col = String(1 + 4 * (i % 3))
    await coachCall(local, 'Column ' + col + ' · High · ' + (col === '5' ? 'Cube' : 'Cone'))
    assert.equal(await local.inputValue('#crewCamera'), 'station')
    assert.equal(await local.inputValue('#crewFollow'), (i < 3 ? 'Blue ' : 'Red ') + ((i % 3) + 1))
    assert.equal(await local.textContent('#coachPin'), col)
    assert.ok(await local.locator('#coachPin').isVisible())
    assert.equal(await local.locator('#coachGrid .selected').count(), 1)
    assert.equal(await local.locator('#coachGrid span[class]').count(), 27)
    assert.equal(await local.textContent('#placedTotal'), '0 placed')
    assert.equal(await local.textContent('#pickupLabel'), 'Next')
    assert.match(await local.textContent('#pickupName'), /^(Cone|Cube) · Midfield/)
    assert.match(await local.textContent('#pickupRange'), /^\d+\.\d m$/)
  }
  await local.click(seat(2))
  await local.selectOption('#crewCamera', 'top')
  await local.click(seat(3))
  await coachCall(local, 'Column 5 · High · Cube')
  await lineup(local, [2075, 1414, 4607, 5419, 3655, 6672])
  assert.equal(await local.inputValue('#crewCamera'), 'station')
  const beforeDrag = await local.locator('#crewWorld').screenshot()
  await drag(local)
  assert.ok(beforeDrag.equals(await local.locator('#crewWorld').screenshot()))
  await stationary(local)
  await local.evaluate(() => (window.testPads = window.paired))
  await local.waitForFunction(() => document.querySelector('#operatorPad').value === '1')
  assert.equal(await local.inputValue('#driverPad'), '0')
  assert.equal(await local.inputValue('#response'), 'cubic')
  await local.selectOption('#stickLayout', 'left')
  await local.selectOption('#response', 'linear')
  assert.equal(await local.textContent('#translateStick'), 'Left stick')
  assert.equal(await local.textContent('#rotateStick'), 'Right stick')
  assert.equal(await local.isChecked('#invertRotation'), false)
  await local.check('#invertRotation')
  assert.equal(await local.textContent('#rotateStick'), 'Right stick (inverted)')
  await steer(local, [1, 0, 0, 0])
  await local.click('#crewStart')
  await local.waitForFunction(() => window.impacts.length >= 2)
  await local.waitForFunction(() => window.sounds.some((s) => s.channel === 'coach'))
  await local.click('#crewStart')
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
  await local.selectOption('#crewCamera', 'fixed')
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
  await local.locator('#crowdVolume').fill('0')
  await local.uncheck('#rumble')
  await local.click('#crewReset')
  await local.reload()
  await ready(local)
  assert.equal(await local.inputValue('#stickLayout'), 'left')
  assert.equal(await local.inputValue('#response'), 'linear')
  assert.equal(await local.isChecked('#rumble'), false)
  assert.equal(await local.inputValue('#crowdVolume'), '0')
  assert.equal(await local.isChecked('#invertRotation'), true)
  await local.click(seat(2))
  await local.click(seat(3))
  await local.selectOption('#stickLayout', 'right')
  assert.equal(await local.textContent('#rotateStick'), 'Left stick (inverted)')
  await local.uncheck('#invertRotation')
  await local.selectOption('#response', 'cubic')
  await local.click('#crewStart')
  await press(local, 2, true)
  await status(local, 'Mid node')
  await coachCall(local, 'Column 5 · Mid · Cube')
  await press(local, 2, false)
  await steer(local, [0, 0, 1, 0])
  await status(local, '70% drive')
  assert.deepEqual(await impacts(local), [])
  await steer(local, [0, 0, 0, 0])
  await press(local, 7, true, 0)
  await status(local, 'Dropped')
  await status(local, 'Empty')
  await press(local, 7, false, 0)
  await local.click('#crewReset')
  await local.click(seat(3))
  await local.check('#rumble')
  // A drop by itself is silent. Align again once the cube lands to
  // recover it using the AI operator, then wait for a settled score.
  await press(local, 7, true, 0)
  await local.click('#crewStart')
  await status(local, 'Dropped')
  await press(local, 7, false, 0)
  await local.waitForFunction(() => document.querySelector('#crewClock').textContent === '2:14')
  assert.deepEqual(await impacts(local), [])
  await press(local, 5, true, 0)
  await local.waitForFunction(() => window.impacts.length > 0)
  assert.deepEqual(
    (await impacts(local)).map((h) => [h.index, h.strongMagnitude]),
    [[0, 0.38]],
  )
  await local.evaluate(() => (window.impacts = []))
  await status(local, 'Scored')
  await scoreFeedback(local, 0)
  await press(local, 5, false, 0)
  await local.click('#crewReset')
  await press(local, 5, true, 0)
  await local.click('#crewStart')
  await local.waitForFunction(() =>
    document.querySelector('#coachCue').textContent.includes('Aligning'),
  )
  await status(local, '70% drive')
  await status(local, 'Scored')
  await scoreFeedback(local, 0)
  await press(local, 5, false, 0)
  await local.click('#crewReset')
  await local.click(seat(3))
  await local.evaluate(() => (window.testPads[0] = null))
  await local.waitForFunction(() => document.querySelector('#driverPad').value === '')
  assert.equal(await local.inputValue('#operatorPad'), '1')
  await local.click('#crewReset')
  await status(local, 'Stowed')
  await local.selectOption('#crewCamera', 'station')
  await local.setViewportSize({ width: 360, height: 720 })
  await local.click(seat(6))
  await lineup(local, [2075, 1414, 4607, 9414, 3655, 6672])
  await local.click('#closeSeats')
  await centered(local)
  assert.ok(await local.locator('#coach').isVisible())
  await coachCall(local, 'Column 1 · High · Cone')
  assert.ok(await local.locator('#coachPin').isVisible())
  assert.equal(await local.evaluate(() => document.documentElement.scrollWidth), 360)
  await local.click('#showSeats')
  assert.ok(await local.locator('#crewPanel').isVisible())
  await local.close()
  if (process.argv.includes('--online')) {
    const host = await tab(site + '?quality=low')
    await host.click('#teamLink')
    await ready(host)
    await host.click(seat(2))
    await host.click('#invite')
    await host.waitForSelector('#invitation:visible')
    const url = await host.inputValue('#invitation')
    assert.ok(url.startsWith(site + '?mode=team#room=carbon23-'))
    const guest = await tab(url)
    await ready(guest)
    await guest.waitForSelector(seat(3) + ':enabled')
    assert.equal(await guest.locator(seat(2)).isDisabled(), true)
    assert.equal(await guest.locator('#crewStart').isVisible(), false)
    await guest.click(seat(3))
    await host.waitForSelector(seat(3) + ':disabled')
    await coachCall(guest, 'Column 5 · High · Cube')
    assert.equal(await guest.inputValue('#crewCamera'), 'station')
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
    await host.click('#crewStart')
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
    await host.selectOption('#crewCamera', 'field')
    await stationary(guest)
    await host.click('#crewReset')
    for (const page of [host, guest]) {
      await page.waitForFunction(
        () => document.querySelector('#placedTotal').textContent === '0 placed',
      )
      assert.equal(await page.locator('#coachGrid .ours').count(), 0)
    }
    await steer(host, [0, 0, 1, 0])
    await host.click('#crewStart')
    await guest.waitForFunction(() => window.impacts.length > 0)
    await host.click('#crewStart')
    assert.ok((await impacts(host)).length > 0)
    assert.ok((await impacts(host)).every((h) => h.index === 0))
    assert.ok((await impacts(guest)).every((h) => h.index === 1))
    await guest.click('#spectate')
    await host.waitForSelector(seat(3) + ':enabled')
    assert.equal(await host.inputValue('#crewCamera'), 'field')
    await guest.click(seat(8))
    await host.waitForSelector(seat(8) + ':disabled')
    for (const p of [host, guest]) await lineup(p, [2075, 1414, 4607, 5419, 9414, 6672])
    await guest.close()
    await host.waitForSelector(seat(8) + ':enabled')
    await lineup(host, [2075, 1414, 4607, 5419, 3655, 6672])
  }
  assert.deepEqual(errors, [])
  console.log(
    'Drive team Chrome checks passed' +
      (process.argv.includes('--online') ? ' including the WebRTC invite' : ''),
  )
} finally {
  await browser.close()
}
