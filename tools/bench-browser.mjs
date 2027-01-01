// Use the bench as a student would, in the built site. Run after a build.
//
//   node tools/bench-browser.mjs [folder of the built site]
//
// Set SCREENSHOTS to a folder to keep pictures of each stage.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { execFileSync } from 'node:child_process'

const outDir = process.argv[2] ?? 'dist'
const pictures = process.env.SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })
const server = await preview({
  configFile: false,
  build: { outDir },
  preview: { port: 0, host: '127.0.0.1' },
  logLevel: 'error',
})
const { port } = server.httpServer.address()
const site = `http://127.0.0.1:${port}/`
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const errors = []
const sent = []
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  const watch = (page) => {
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.method() !== 'GET' || (!/^(blob:|data:)/.test(r.url()) && !r.url().startsWith(site)))
        sent.push(r.method() + ' ' + r.url().slice(0, 120))
    })
  }
  watch(page)
  const shot = (name) => pictures && page.screenshot({ path: join(pictures, name + '.png') })
  const read = () => page.evaluate(() => window.bench.display.read())
  const title = async () => (await read()).verdict.title
  const verdict = (text) =>
    page
      .waitForFunction((t) => window.bench.display.read().verdict.title === t, text, {
        timeout: 20000,
      })
      .catch(async (e) => {
        throw new Error('Expected ' + text + ', got ' + JSON.stringify((await read()).verdict), {
          cause: e,
        })
      })
  const ready = (page) => page.waitForFunction(() => window.bench, null, { timeout: 60000 })
  const hold = async (key, ms) => {
    await page.keyboard.down(key)
    await page.waitForTimeout(ms)
    await page.keyboard.up(key)
  }
  const choose = async (what, name) => {
    await page.click(`[data-choice=${what}]`)
    await page.locator('.choiceList').getByRole('button', { name, exact: false }).first().click()
  }
  const pose = async (name) => {
    await page.click('[aria-label=Pose]')
    await page.locator('.popPanel').getByRole('button', { name, exact: true }).click()
  }
  /** Drive until something is true, as a person watching the screen would. */
  const driveUntil = async (test, key = 'KeyD') => {
    await page.keyboard.down(key)
    await page.waitForFunction(test, null, { timeout: 20000, polling: 'raf' })
    await page.keyboard.up(key)
  }

  // From either start page, to a Note in front of Carbon.
  for (const start of ['2024/', '']) {
    await page.goto(site + start)
    await page.getByRole('link', { name: 'Bench' }).click()
    await ready(page)
    assert.match(page.url(), /\/bench\/$/)
  }
  await page.evaluate(() => (window.sameVisit = true))
  await page.getByRole('button', { name: 'Robot: Carbon' }).waitFor()
  await page.getByRole('button', { name: 'Piece: Note' }).waitFor()
  assert.equal(await title(), 'Not touching')
  await shot('1-start')

  // Carbon drives over it, and the page says why.
  await pose('Floor cube')
  await page.keyboard.press('KeyF')
  await driveUntil(() => window.bench.display.read().verdict.title === 'Under the robot')
  const { verdict: over } = await read()
  assert.match(over.reason, /clears the Note by 1[01] mm/)
  assert.match(over.reason, /nearest wheel, .+, passed \d+ mm above it/)
  await page.keyboard.press('Space')
  await shot('2-carbon-over-note')

  // Encore folds the same Note into its shooter. The robot changes without a reload.
  await choose('robot', 'Encore')
  await page.getByRole('button', { name: 'Robot: Encore' }).waitFor()
  await page.waitForFunction(() => !window.bench.config.read().busy)
  await page.keyboard.press('KeyF')
  await driveUntil(() => window.bench.display.read().facts?.wheels.length > 1)
  await verdict('Held')
  const held = await read()
  assert(held.facts.hold > 10 * held.facts.weight)
  assert(held.facts.wheels.length >= 2)
  assert((await page.locator('.forces polygon').count()) >= 2)
  assert.match(await page.innerText('.numbers'), /Shooter lower\s+\d+(\.\d)? mm\s+\d+(\.\d)? N/)
  await shot('3-encore-holds-note')

  // Pause, step, slow motion, look back and repeat.
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.waitForTimeout(200)
  const { time } = await read()
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(150)
  const last = await read()
  assert(Math.abs(last.time - time - 1 / 120) < 1e-6)
  const slider = page.getByRole('slider', { name: 'Time' })
  await slider.focus()
  await page.evaluate(() => window.bench.seek(0.1))
  await page.waitForTimeout(200)
  assert.equal(await title(), 'Not touching')
  await page.getByRole('button', { name: /^Speed 1×/ }).click()
  await page.getByRole('button', { name: 'Repeat' }).click()
  await page.waitForTimeout(600)
  const slow = await read()
  assert(slow.time < 0.5 && slow.replaying, `repeat runs at half speed, was at ${slow.time}`)
  await page.evaluate(() => window.bench.setSpeed(1))
  await verdict('Held')
  await page.waitForFunction(() => !window.bench.config.read().playing)
  const again = await read()
  assert.equal(again.facts.hold, last.facts.hold)

  // Push it out again.
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await hold('KeyV', 700)
  await page.waitForFunction(() => /Let go|Thrown/.test(window.bench.display.read().verdict.title))

  // Reset, then more pieces: one placed, one dropped and one thrown.
  await page.getByRole('button', { name: 'Reset' }).click()
  await page.waitForFunction(() => window.bench.display.read().time === 0)
  await page.click('.add')
  await page.mouse.click(760, 330)
  await page.getByRole('button', { name: 'Drop', exact: true }).click()
  await page.mouse.click(840, 330)
  await page.waitForFunction(() => window.bench.display.read().time > 0.3)
  await page.getByRole('button', { name: 'Throw', exact: true }).click()
  await page.mouse.move(880, 420)
  await page.mouse.down()
  await page.mouse.move(800, 400, { steps: 4 })
  await shot('4-throwing')
  await page.mouse.up()
  await page.waitForFunction(() => window.bench.display.read().pieces === 4)
  await page.getByRole('button', { name: 'Done' }).click()

  // Fields change in place too.
  for (const [field, name] of [
    ['2024', 'Crescendo'],
    ['2023', 'Charged Up'],
  ]) {
    const before = Date.now()
    await choose('field', name)
    await page.waitForFunction(
      (id) => window.bench.config.read().place === id && !window.bench.config.read().busy,
      field,
      { timeout: 60000 },
    )
    console.log(name, 'ready in', Date.now() - before, 'ms')
    await page.waitForTimeout(700)
    await shot('5-field-' + field)
  }

  // A cube pressed into Carbon's hand on the carpet, then lifted.
  await choose('field', 'Empty carpet')
  await choose('piece', 'Cube')
  await choose('robot', 'Carbon')
  await page.waitForFunction(() => window.bench.config.read().robot.id === 'carbon')
  await page.waitForFunction(() => !window.bench.config.read().busy)
  await driveUntil(() => {
    const { sim } = window.bench
    return sim.pieces[0].position[0] - sim.chassis.x < 1.4
  })
  await page.waitForTimeout(500)
  await page.keyboard.down('ShiftLeft')
  await driveUntil(() => {
    const { sim } = window.bench
    return sim.pieces[0].position[0] - sim.chassis.x < 0.88
  })
  await page.keyboard.up('ShiftLeft')
  await page.keyboard.press('KeyF')
  await pose('Floor cube')
  await page.waitForTimeout(1200)
  await pose('High cube')
  await verdict('Held')
  await page.keyboard.press('KeyI')
  await page.waitForTimeout(900)
  await shot('6-carbon-holds-cube')

  // Make a piece. Its numbers change the run at once.
  await page.click('[data-choice=piece]')
  await page.getByRole('button', { name: 'Make a new piece' }).click()
  const editor = page.getByRole('region', { name: /^Edit My piece/ })
  await editor.getByRole('button', { name: 'Ball' }).click()
  await editor.getByRole('spinbutton', { name: /^Diameter/ }).fill('240')
  await editor.getByRole('spinbutton', { name: /^Diameter/ }).press('Enter')
  await editor.getByRole('spinbutton', { name: /^Mass/ }).fill('1000')
  await editor.getByRole('spinbutton', { name: /^Mass/ }).press('Enter')
  // The editor specifies a design. Typical stock has up to 2% mass variation.
  await page.waitForFunction(() => {
    const { config, display } = window.bench
    const { specimen } = display.read()
    return config.read().piece.draft.mass === 1000 && Math.abs(specimen?.mass - 1) <= 0.02
  })
  const sample = await read()
  assert(Math.abs(sample.facts.weight - 9.80665 * sample.specimen.mass) < 0.001)
  assert(Math.abs(sample.specimen.size - 0.24) <= 0.00121)
  assert.match(
    await page.innerText('.specimen summary'),
    new RegExp(Math.round(sample.specimen.mass * 1000) + ' g'),
  )
  await page.keyboard.press('KeyH')
  await page.waitForTimeout(700)
  await shot('7-new-piece')
  await editor.getByRole('button', { name: 'Close the editor' }).click()
  await page.getByRole('button', { name: 'Trials', exact: true }).click()
  const mode = page.getByLabel('Sample mode')
  assert.equal(await mode.inputValue(), 'typical')
  await mode.selectOption('nominal')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await page.waitForFunction(() => {
    const { specimen } = window.bench.display.read()
    return specimen?.mass === 1 && specimen.size === 0.24
  })
  assert(Math.abs((await read()).facts.weight - 9.80665) < 0.001)
  assert.match(await page.innerText('.numbers'), /piece weighs\s+9\.8 N/)

  // A robot from this computer. First a mistake, then the real files.
  const folder = join(tmpdir(), 'bench-check')
  mkdirSync(folder, { recursive: true })
  const config = execFileSync('bun', ['tools/robots/config.ts', 'src/2023/robots/team2910.ts'])
  const bad = JSON.parse(config).spec
  bad.joints[0].axis = [0, 0, 2]
  writeFileSync(join(folder, 'bad.json'), JSON.stringify(bad))
  writeFileSync(join(folder, 'robot.json'), config)
  writeFileSync(join(folder, 'robot.bin'), readFileSync('public/robots/2910.bin'))
  await page.click('[data-choice=robot]')
  await page.setInputFiles('[data-load=robot]', join(folder, 'bad.json'))
  await page.getByText('arm needs a unit axis').waitFor()
  await shot('8-robot-problem')
  await page.setInputFiles('[data-load=robot]', [
    join(folder, 'robot.json'),
    join(folder, 'robot.bin'),
  ])
  await page.waitForFunction(() => window.bench.config.read().robot.id === 'local-2910')
  await page.waitForTimeout(700)
  await shot('9-robot-from-files')

  // Share it. The mesh stays behind, and the rest opens for someone else.
  await page.click('[aria-label="Save and share"]')
  await page.getByRole('button', { name: 'Copy a link' }).click()
  await page.getByText(/It opens this start/).waitFor()
  const link = await page.evaluate(() => navigator.clipboard.readText())
  assert(link.length < 7200, 'link is ' + link.length)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save a file' }).click(),
  ])
  const saved = join(folder, 'setup.json')
  await download.saveAs(saved)
  assert(await page.evaluate(() => window.sameVisit), 'the page never reloaded')

  const guest = await (
    await browser.newContext({ viewport: { width: 1280, height: 800 } })
  ).newPage()
  watch(guest)
  await guest.goto(link)
  await ready(guest)
  const shared = () =>
    guest.evaluate(() => {
      const { robot, piece } = window.bench.config.read()
      return [robot.id, robot.look, piece.name, piece.draft.mass]
    })
  assert.deepEqual(await shared(), ['local-2910', 'shapes', 'My piece 1', 1000])
  if (pictures) await guest.screenshot({ path: join(pictures, '10-shared-link.png') })
  await guest.goto(site + 'bench/')
  await ready(guest)
  await guest.click('[aria-label="Save and share"]')
  await guest.setInputFiles('[data-load=setup]', saved)
  await guest.locator('[data-load=setup]').waitFor({ state: 'detached' })
  assert.deepEqual(await shared(), ['local-2910', 'shapes', 'My piece 1', 1000])
  await guest.goto(site + 'bench/#s=broken')
  await guest.reload()
  await ready(guest)
  await guest.getByText(/That link is damaged/).waitFor()

  // A controller, with the stick and curve saved by the other modes.
  const pad = await (await browser.newContext()).newPage()
  watch(pad)
  await pad.addInitScript(() => {
    localStorage.setItem(
      'carbon.team.drive',
      JSON.stringify({ translation: 'left', curve: 'linear' }),
    )
    window.pad = { axes: [0, 0, 0, 0], down: new Set() }
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => [
        {
          connected: true,
          index: 0,
          id: 'Test pad',
          mapping: 'standard',
          axes: window.pad.axes,
          buttons: Array.from({ length: 17 }, (_, i) => {
            const pressed = window.pad.down.has(i)
            return { pressed, touched: pressed, value: Number(pressed) }
          }),
        },
      ],
    })
  })
  await pad.goto(site + 'bench/?robot=encore')
  await ready(pad)
  await pad.evaluate(() => {
    window.pad.down.add(0)
    window.pad.axes = [0.45, 0, 0, 0]
  })
  await pad.waitForFunction(() => window.bench.display.read().facts?.wheels.length > 1, null, {
    timeout: 20000,
  })
  await pad.evaluate(() => (window.pad.axes = [0, 0, 0, 0]))
  await pad.waitForFunction(() => window.bench.display.read().verdict.title === 'Held')
  // The spare axis of the turning stick moves the shooter.
  const before = await pad.evaluate(() => window.bench.config.read().joints[0])
  await pad.evaluate(() => (window.pad.axes = [0, 0, 0, -1]))
  await pad.waitForTimeout(500)
  assert((await pad.evaluate(() => window.bench.config.read().joints[0])) > before + 0.05)

  // A phone. Nothing hangs off the side, and thumbs can drive.
  const phone = await (
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
  ).newPage()
  watch(phone)
  await phone.goto(site + 'bench/?robot=encore')
  await ready(phone)
  await phone.waitForTimeout(500)
  const wide = await phone.evaluate(
    () =>
      [...document.querySelectorAll('.bench button, .bench p, .sticks > div')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width && (r.left < -1 || r.right > innerWidth + 1)).length,
  )
  assert.equal(wide, 0)
  const thumb = await phone.locator('.sticks > div').first().boundingBox()
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type, x) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints:
        x === undefined
          ? []
          : [{ x: thumb.x + thumb.width / 2 + x, y: thumb.y + thumb.height / 2 }],
    })
  await phone.getByRole('button', { name: 'In', exact: true }).click()
  await touch('touchStart', 0)
  await touch('touchMove', 32)
  await phone.waitForFunction(() => window.bench.display.read().facts?.wheels.length > 1)
  await touch('touchEnd')
  await phone.waitForFunction(() => window.bench.display.read().verdict.title === 'Held')
  if (pictures) await phone.screenshot({ path: join(pictures, '11-phone.png') })

  assert.deepEqual(sent, [], 'nothing leaves the page')
  assert.deepEqual(errors, [])
  console.log('The bench works.')
} catch (error) {
  if (errors.length) console.log('Page errors', errors)
  throw error
} finally {
  await browser.close()
  await server.close()
}
