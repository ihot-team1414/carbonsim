// Play each match through the shipped UI. Input tests observe the displayed
// driver and game clock. No game state is written by the test.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkBuild } from './game-check.mjs'

const catalog = JSON.parse(readFileSync('shared/ui/seasons.json', 'utf8'))
const games = catalog.filter((s) => ![2023, 2024].includes(s.year))
const offline = (year) => pathToFileURL(resolve('output/Arm Lab ' + year + '.html')).href
const button = (page, name) => page.getByRole('button', { name, exact: true })
const hud = (page) => page.locator('.matchHud')
const state = (page) =>
  hud(page).evaluate((el) => {
    const { time, robotX, robotZ, yaw, mode, pieces, replay, running } = el.dataset
    return {
      time: +time,
      x: +robotX,
      z: +robotZ,
      yaw: +yaw,
      mode,
      pieces: +pieces,
      replay: replay === 'true',
      running: running === 'true',
    }
  })
const clock = (page) => page.locator('.scoreStrip time').innerText()
const until = (page, time) =>
  page.waitForFunction(
    (t) => Number(document.querySelector('.matchHud')?.dataset.time) >= t,
    time,
    { timeout: 60000 },
  )
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
async function runFor(page, seconds, ...keys) {
  const start = await state(page)
  for (const key of keys) await page.keyboard.down(key)
  await until(page, start.time + seconds)
  for (const key of keys) await page.keyboard.up(key)
  return await state(page)
}
async function setPause(page, on) {
  if ((await state(page)).running === on) await page.keyboard.press('KeyP')
  await page.waitForSelector('.matchHud[data-running="' + !on + '"]')
}
async function review(page) {
  const before = await state(page)
  const rect = await page.locator('.transport input').boundingBox()
  await page.mouse.click(rect.x + rect.width * 0.35, rect.y + rect.height / 2)
  await page.waitForSelector('.matchHud[data-replay=true]')
  const part = await state(page)
  assert(part.time < before.time * 0.6 && part.time > before.time * 0.1 && !part.running)
  await button(page, 'To latest').click()
  const after = await state(page)
  assert.deepEqual(after, before)
}
async function checkScore(page) {
  const score = await page.locator('.scoreStrip output').allTextContents()
  assert.equal(score.length, 2)
  assert(score.every((s) => Number.isFinite(+s) && +s >= 0))
  return score
}
async function controller(page) {
  // A synthetic standard pad checks delivery through the browser input layer.
  // Prefer behavioral assertions against the HUD over inspecting the pilot.
  await page.evaluate(() => {
    const pad = {
      id: 'Test drive',
      index: 0,
      connected: true,
      mapping: 'standard',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
    }
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] })
  })
  const press = async (index) =>
    page.evaluate(async (index) => {
      const wait = () => new Promise((resolve) => requestAnimationFrame(resolve))
      const button = navigator.getGamepads()[0].buttons[index]
      await wait()
      button.pressed = true
      await wait()
      await wait()
      button.pressed = false
      await wait()
    }, index)
  await press(9)
  await page.waitForSelector('.matchHud[data-running=false]')
  const start = await state(page)
  await press(5)
  await page.locator('.driverPoses button[aria-pressed=true]').first().waitFor()
  await page.evaluate(() => (navigator.getGamepads()[0].axes = [1, 0, 0, -1]))
  await press(9)
  await until(page, start.time + 0.7)
  const after = await state(page)
  assert(after.yaw - start.yaw > 0.15, 'pad turns the driver')
  assert(distance(start, after) > 0.1, 'pad translates the driver')
  await page.evaluate(() => delete navigator.getGamepads)
  await until(page, after.time + 1)
  const stopped = await state(page)
  await until(page, stopped.time + 0.2)
  const settled = await state(page)
  assert(Math.abs(settled.yaw - stopped.yaw) < 0.05, 'disconnect stops turning')
}
async function controlsFit(page) {
  const obstructed = await page.evaluate(() => {
    const overlaps = []
    for (const el of document.querySelectorAll(
      '.matchHud :is(button,select,input,.touchStick),.matchStart :is(button,a,input)',
    )) {
      const box = el.getBoundingClientRect()
      if (!box.width || !box.height) continue
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      if (
        !el.contains(hit) ||
        box.x < -0.5 ||
        box.right > innerWidth + 0.5 ||
        box.bottom > innerHeight + 0.5
      )
        overlaps.push([
          el.getAttribute('aria-label') || el.textContent,
          Math.round(box.x),
          Math.round(box.y),
          hit?.tagName,
        ])
    }
    return overlaps
  })
  assert.deepEqual(obstructed, [])
}

await checkBuild(async ({ open, site, shot }) => {
  for (const { year, name } of process.env.TOUCH_ONLY ? [] : games) {
    if (process.env.YEAR && year !== Number(process.env.YEAR)) continue
    const page = await open()
    await page.goto(site + year + '/')
    await page.waitForSelector('.matchStart')
    assert.equal(await page.locator('.matchTitle h1').innerText(), name)
    await controlsFit(page)
    await shot(page, year + '-start')
    await button(page, 'Seasons').click()
    const menu = page.getByRole('dialog', { name: 'All seasons' })
    const hrefs = await menu.locator('a').evaluateAll((links) => links.map((l) => l.href))
    for (const item of catalog)
      assert(hrefs.includes(site + (item.year === 2023 ? '' : item.year + '/')), item.name)
    assert(hrefs.includes(site + 'bench/?trial=atoll-l4'))
    await button(page, 'Close seasons').click()
    await button(page, 'Controls').click()
    await page.waitForSelector('.matchGuide[open]')
    assert.match(await page.locator('.matchGuide').innerText(), /W A S D/)
    await button(page, 'Close controls').click()
    const seed = page.getByLabel('Match seed')
    await seed.fill('2147483647')
    await seed.blur()
    assert(await seed.evaluate((el) => el.scrollWidth <= el.clientWidth), 'all ten seed digits fit')
    await seed.fill('1414')
    await page.locator('.startDrive').click()
    await page.waitForSelector('.matchHud[data-mode=drive]')
    assert.equal(new URL(page.url()).searchParams.get('seed'), '1414')
    const auto = Number(await hud(page).getAttribute('data-auto-seconds'))
    if (auto > 0) await page.getByRole('button', { name: /Skip auto/ }).click()
    // Let momentum from autonomous settle before measuring manual steering.
    await until(page, auto + 1)
    const start = await state(page)
    if (year === 2026) assert.equal(start.pieces, 504)
    const poses = page.locator('.driverPoses button')
    const number = Math.min(2, await poses.count())
    if (number) {
      await page.keyboard.press('Digit' + number)
      await poses
        .nth(number - 1)
        .and(page.locator('[aria-pressed=true]'))
        .waitFor()
    }
    // Auto can end with a bumper against a goal or with a partner leaning on
    // this robot, where it barely turns. Do as a driver would and pull away.
    let turned,
      delta = 0
    for (const way of ['KeyD', 'KeyA', 'KeyD', '']) {
      const before = await state(page)
      turned = await runFor(page, 0.57, 'KeyE')
      delta = turned.yaw - before.yaw
      if (delta > 0.07 || !way) break
      await runFor(page, 0.6, way)
    }
    assert(delta > 0.07, year + ' turn ' + delta)
    const driven = await runFor(page, 0.65, 'KeyD', 'KeyF')
    const backed = await runFor(page, 0.7, 'KeyA')
    assert(
      Math.max(distance(turned, driven), distance(driven, backed)) > 0.12,
      year + ' translation',
    )
    await runFor(page, 0.25, 'KeyV')
    await runFor(page, 0.4, 'Space')
    await setPause(page, true)
    const paused = await state(page)
    await page.waitForTimeout(160)
    assert.deepEqual(await state(page), paused)
    await controlsFit(page)
    await shot(page, year + '-drive')
    for (const camera of ['Overhead', 'Close', 'Field', 'Follow']) {
      await button(page, 'Change camera').click()
      assert.equal(await button(page, 'Change camera').innerText(), camera)
      await button(page, 'Recenter').click()
      await shot(page, year + '-' + camera)
    }
    await review(page)
    await setPause(page, false)
    await until(page, paused.time + 0.15)
    await button(page, 'Controls').click()
    const stopped = await state(page)
    assert.equal(stopped.running, false)
    await page.keyboard.press('Escape')
    await until(page, stopped.time + 0.15)
    await button(page, 'Restart match').click()
    assert((await state(page)).time < 1)
    if (year === 2019) await controller(page)
    await button(page, 'Main menu').click()
    await page.locator('.startWatch').click()
    await until(page, 0.25)
    assert.equal((await state(page)).mode, 'auto')
    await page.getByLabel('Playback speed').selectOption('4')
    await page.locator('.finishMatch').click()
    await page.waitForSelector('.matchResult', { timeout: 600000 })
    const final = await state(page)
    const score = await checkScore(page)
    assert(score.every((s) => +s > 0))
    assert.equal(final.running, false)
    assert.equal(await clock(page), '0:00')
    assert.deepEqual(await page.locator('.finalNumbers b').allTextContents(), score)
    await shot(page, year + '-final')
    await page.locator('.matchResult .startWatch').click()
    await until(page, 0.3)
    assert((await state(page)).replay)
    await setPause(page, true)
    await button(page, 'To latest').click()
    assert.deepEqual(await checkScore(page), score)
    await page.locator('.matchResult .startDrive').click()
    assert((await state(page)).time < 1)
    assert.equal(await page.locator('canvas.world').count(), 1)
    console.log(year, 'drive, seek, rematch and full match', final.time, score.join('–'))
    const files = []
    page.on('request', (r) => {
      if (!r.url().startsWith(offline(year)) && !/^(blob:|data:)/.test(r.url()))
        files.push(r.url().slice(0, 90))
    })
    await page.goto(offline(year) + '?mode=drive&paused=1&seed=0&camera=close')
    await page.waitForSelector('.matchHud[data-running=false]')
    assert.equal((await state(page)).time, 0)
    await setPause(page, false)
    await until(page, 0.25)
    await button(page, 'Main menu').click()
    await button(page, 'Seasons').click()
    const portableLinks = await page
      .locator('.seasonDirectory a')
      .evaluateAll((links) => links.map((l) => l.href))
    assert(portableLinks.includes(offline(year)))
    assert(portableLinks.some((url) => url.endsWith('Arm%20Lab%20Bench.html?trial=atoll-l4')))
    assert.deepEqual(files, [])
    await page.close()
  }
  if (process.env.YEAR) return
  const page = await open({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  })
  await page.goto(site + '2019/')
  await page.waitForSelector('.matchStart')
  await controlsFit(page)
  await shot(page, 'phone-start')
  await page.locator('.startDrive').tap()
  await until(page, 0.2)
  const cdp = await page.context().newCDPSession(page)
  for (const [width, height] of [
    [390, 844],
    [844, 390],
    [568, 320],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(150)
    await shot(page, 'phone-' + width)
    await controlsFit(page)
    if (await page.locator('.compactPose').isVisible()) {
      const selector = page.getByRole('combobox', { name: 'Robot pose' })
      await selector.selectOption({ index: 2 })
      assert.equal(
        await selector.inputValue(),
        await page
          .locator('.driverPoses button[aria-pressed=true]')
          .evaluate((b) => b.lastChild.textContent),
      )
    } else {
      await page.locator('.driverPoses button').first().tap()
      await page.locator('.driverPoses button[aria-pressed=true]').first().waitFor()
    }
    const stick = await page.locator('.touchStick').boundingBox()
    const spin = await button(page, 'Turn right').boundingBox()
    const before = await state(page)
    const touchPoints = [
      { x: stick.x + 0.8 * stick.width, y: stick.y + 0.5 * stick.height, id: 1 },
      { x: spin.x + spin.width / 2, y: spin.y + spin.height / 2, id: 2 },
    ]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints })
    await until(page, before.time + 0.6)
    const after = await state(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    assert(
      Math.abs(after.yaw - before.yaw) > 0.08 || distance(before, after) > 0.1,
      'touch drive at ' + width,
    )
  }
  await page.close()
  console.log('Phone and landscape driving')
})
