// Run after the multipage build. Exercise real menu actions and the bench's
// public inspection surface. Scrubbing a trial runs every intervening tick.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkBuild } from './game-check.mjs'

async function download(page, name) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name, exact: true }).click()
  const file = await pending
  return readFile(await file.path(), 'utf8')
}

async function upload(page, name, data) {
  const pending = page.waitForEvent('filechooser')
  await page.getByRole('button', { name, exact: true }).click()
  const chooser = await pending
  await chooser.setFiles({
    name: 'test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
}

const setup = (page) => page.evaluate(async () => JSON.parse(await window.bench.file().text()))

async function wheelLoads(page, shot) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('Trials').click()
  await button('Wheel loads').click()
  const panel = page.getByRole('dialog', { name: 'Wheel loads' })
  const cursor = panel.getByLabel('Inspect wheel loads')
  const value = panel.getByLabel('Wheel reading')
  await panel.getByRole('combobox').selectOption({ label: 'Wheel lift' })
  assert.equal(await panel.locator('tbody tr').count(), 4)
  assert((await panel.locator('tbody tr[data-current]').count()) > 0)
  const peak = Number(await cursor.inputValue())
  const maximum = parseFloat(await panel.getByLabel('Extreme value').innerText())
  assert(maximum > 0)
  await cursor.press('Home')
  assert.match(await value.innerText(), /^0\.000 s/)
  await cursor.press('End')
  const terminal = Number(await cursor.inputValue())
  await button('First lift').click()
  const first = Number(await cursor.inputValue())
  assert(first > 0 && first <= peak)
  await button('Go to max').click()
  assert.equal(Number(await cursor.inputValue()), peak)
  await shot(page, 'wheel-loads')
  const rows = (await download(page, 'Save CSV')).trim().split('\n')
  assert.equal(rows.length, terminal + 2)
  assert.match(
    rows[0],
    /^time_s,phase,drive_fraction,frame_N,pitch_rad,roll_rad,rear_left_N,rear_left_gap_m,/,
  )
  const raised = (row) => Math.max(...[7, 9, 11, 13].map((i) => Number(row.split(',')[i])))
  assert.equal(
    rows.slice(1).findIndex((row) => raised(row) > 0),
    first,
  )
  assert.equal(Number((1000 * raised(rows[peak + 1])).toFixed(1)), maximum)
  // Run exactly the saved setup through Bun. Chrome and Bun can round
  // floating-point values differently, so compare measured quantities.
  const folder = await mkdtemp(resolve(tmpdir(), 'arm-loads-'))
  try {
    const file = resolve(folder, 'wheel.csv')
    const sample = (await setup(page)).sample
    execFileSync('bun', [
      'tools/check-trial.ts',
      'atoll-l4',
      '--sample',
      sample.mode,
      '--seed',
      String(sample.seed),
      '--wheel-csv',
      file,
      '--score',
      'L4 right',
    ])
    const reference = (await readFile(file, 'utf8')).trim().split('\n')
    assert.equal(reference.length, rows.length)
    assert.equal(reference[0], rows[0])
    for (const [i, row] of rows.entries()) {
      if (!i) continue
      const expected = reference[i].split(',')
      const actual = row.split(',')
      assert.equal(actual.length, expected.length)
      assert.equal(actual[0], expected[0])
      assert.equal(actual[1], expected[1])
      for (let k = 2; k < expected.length; k++)
        assert(
          Math.abs(Number(expected[k]) - Number(actual[k])) < 1e-5,
          'Wheel CSV mismatch at row ' + i + ' column ' + k,
        )
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
  await button('View this frame').click()
  await panel.waitFor({ state: 'detached' })
  await page.waitForFunction(
    (t) => Math.abs(window.bench.display.read().time - t) < 1e-6,
    peak / 120,
  )
  assert.equal(await page.evaluate(() => window.bench.config.read().playing), false)
  console.log('Wheel loads, lift and peak seek agree with the headless recording')
}

async function measurements(page, shot) {
  const open = async (name) => {
    await page.getByRole('button', { name: 'Trials', exact: true }).click()
    await page.getByRole('button', { name, exact: true }).click()
    return page.getByRole('dialog', { name })
  }
  const flex = await open('Flex test')
  const peak = async (letter) =>
    parseFloat(await flex.getByLabel('Peak flex ' + letter, { exact: true }).innerText())
  assert((await peak('A')) > (await peak('B')))
  await flex.getByRole('button', { name: 'Contact', exact: true }).click()
  await flex.getByRole('button', { name: 'Peak', exact: true }).click()
  const force = parseFloat(await flex.getByLabel('Trace values').innerText())
  assert(force > 0)
  await flex.getByLabel('Inspect flex time').press('Home')
  assert.equal(parseFloat(await flex.getByLabel('Trace values').innerText()), 0)
  // Matching strips share an impact equally. A panel turn instead loads each strip independently.
  await flex.getByLabel('Material A').selectOption('aluminum6061')
  assert.equal(await peak('A'), await peak('B'))
  await flex.getByRole('button', { name: 'Panel turn' }).click()
  await flex.getByRole('button', { name: 'A36 steel' }).click()
  assert.equal(await flex.getByLabel('Material A').inputValue(), 'steel')
  assert((await peak('A')) < (await peak('B')))
  await flex.getByLabel('Inspect flex time').press('End')
  assert.match(await flex.getByLabel('Yaw rate').innerText(), /3\.00 rad\/s/)
  await shot(page, 'flex-test')
  const turns = (await download(page, 'Save CSV')).trim().split('\n')
  assert.match(turns[0], /^time_s,A_flex_m,B_flex_m,/)
  assert.match(turns.at(-1), /,turn,steel,aluminum6061,/)
  assert.equal(turns.length, 2 + 0.6 * Number(await flex.getByLabel('Solver rate').inputValue()))
  await page.keyboard.press('Escape')
  await flex.waitFor({ state: 'detached' })

  const cage = await open('Cage pull')
  const reading = async (name) =>
    parseFloat(await cage.getByLabel(name, { exact: true }).innerText())
  await cage.getByRole('button', { name: 'Latched' }).click()
  assert.equal(await cage.getByLabel('Support').innerText(), 'Both axles')
  const empty = await reading('Chain tension')
  await cage.getByLabel('Mass (lb)').fill('145')
  assert.equal(await reading('Carpet reaction'), 145)
  await cage.getByRole('button', { name: 'Full pull' }).click()
  assert.equal(await cage.getByLabel('Support').innerText(), 'Free hang')
  assert((await reading('Carpet clearance')) > 0)
  assert.equal(await reading('Chain tension'), empty + 145)
  const sweep = (await download(page, 'Save CSV')).trim().split('\n')
  assert.equal(sweep.length, 1002)
  assert.match(sweep[1], /^0\.0,145,/)
  assert.match(sweep.at(-1), /^100\.0,145,/)
  const ears = sweep[0].split(',').indexOf('ears_lbf')
  assert(ears >= 0)
  const maximum = Math.max(...sweep.slice(1).map((row) => Number(row.split(',')[ears])))
  await cage.getByRole('button', { name: /Ear load/ }).click()
  assert.equal(await reading('Both ears'), Number(maximum.toFixed(2)))
  await shot(page, 'cage-pull')
  await cage.getByRole('button', { name: 'Close Cage pull' }).click()
  await cage.waitFor({ state: 'detached' })
}

async function localField(page, shot) {
  const field = {
    version: 1,
    name: 'Pickup lane',
    bounds: [0, 6, -2, 2],
    spots: { Start: { x: 1, z: 0, yaw: 0 } },
    fixtures: [
      {
        id: 'plate',
        parts: [
          { at: [4, 0.05, 0], shape: { type: 'box', half: [0.5, 0.05, 0.5] }, surface: 'steel' },
        ],
      },
    ],
    mesh: {
      positions: [3.5, 0.1, -0.5, 4.5, 0.1, -0.5, 4.5, 0.1, 0.5, 3.5, 0.1, 0.5],
      indices: [0, 2, 1, 0, 3, 2],
      groups: [{ start: 0, count: 6, surface: 'steel', fixture: 'plate' }],
    },
  }
  await page.click('[data-choice=field]')
  await upload(page, 'Load a field', field)
  const lane = page.getByRole('button', { name: 'Field: Pickup lane' })
  await lane.waitFor()
  await page.getByRole('button', { name: 'One step', exact: true }).click()
  const before = await setup(page)
  assert.deepEqual(before.place, field)
  assert.deepEqual(before.at, [1, 0, 0])
  assert(before.run.length > 0)
  assert((await page.evaluate(() => window.bench.link())).mesh)
  await shot(page, 'local-field')
  await lane.click()
  await upload(page, 'Load a field', { ...field, mesh: { ...field.mesh, indices: [0, 1, 99] } })
  await page
    .getByRole('alert')
    .filter({ hasText: /Invalid field package.*mesh\.indices/ })
    .waitFor()
  assert.deepEqual(await setup(page), before)
  assert.equal(await page.evaluate(() => window.bench.config.read().playing), false)
  await page.getByRole('button', { name: 'Dismiss' }).click()
  await lane.waitFor()
}

async function prototype(page, shot) {
  const build = async () => {
    await page.click('[data-choice=robot]')
    await page.getByRole('button', { name: 'Build a robot' }).click()
  }
  await build()
  const dialog = page.getByRole('dialog', { name: 'Build a robot' })
  const gap = dialog.getByLabel('Roller gap (mm)')
  const pickup = dialog.getByRole('button', { name: 'Run pickup' })
  await dialog.getByLabel('Game piece', { exact: true }).selectOption('fuel')
  await dialog.getByLabel('Robot name').fill('Lane test')
  await gap.fill('0')
  assert(await pickup.isDisabled())
  assert.match(await dialog.getByRole('alert').innerText(), /Roller gap/)
  await gap.fill('128')
  assert.equal(parseFloat(await dialog.getByLabel('Squeeze per side').innerText()), 11)
  const design = JSON.parse(await download(page, 'Save robot JSON'))
  assert.equal(design.name, 'Lane test')
  assert.equal(design.pockets[0].piece, 'fuel')
  await shot(page, 'prototype')
  await dialog.getByRole('button', { name: 'Use on field' }).click()
  await page.getByRole('button', { name: 'Robot: Lane test' }).waitFor()
  assert.equal((await setup(page)).place.name, 'Pickup lane')
  await build()
  assert.equal(await gap.inputValue(), '128')
  await pickup.click()
  await dialog.waitFor({ state: 'detached' })
  const pickupSetup = await setup(page)
  assert.deepEqual(pickupSetup.robot, design)
  assert.equal(pickupSetup.place, 'empty')
  assert.equal(pickupSetup.piece, 'fuel')
  assert(pickupSetup.run.length > 0 && pickupSetup.run.log.length > 1)
  return pickupSetup
}

async function sampling(page, shot, original) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const mode = page.getByLabel('Sample mode')
  const seed = page.getByLabel('Sample seed')
  const lift = async () => {
    // Wait for the new replay to replace the previous paused frame before seeking to the same tick.
    await page.waitForFunction(() => window.bench.display.read().time !== 2)
    await page.evaluate(() => window.bench.seek(2))
    await page.waitForFunction(() => window.bench.display.read().time === 2)
    return page.evaluate(() => window.bench.display.read().specimen)
  }
  assert.deepEqual(original.sample, { mode: 'limits', seed: 0 })
  const first = await lift()
  await button('Trials').click()
  assert.equal(await mode.inputValue(), 'limits')
  assert.equal(await seed.inputValue(), '0')
  await mode.selectOption('typical')
  await seed.fill('4294967295')
  await shot(page, 'sampling')
  await button('Apply').click()
  const typical = await lift()
  assert.notEqual(typical.mass, first.mass)
  await page.locator('.specimen summary').click()
  await page.getByText(/Typical · seed 4294967295/).waitFor()
  await button('Save and share').click()
  const saved = JSON.parse(await download(page, 'Save a file'))
  assert.deepEqual(saved.sample, { mode: 'typical', seed: 0xffffffff })
  assert.deepEqual(saved.run, original.run)

  await button('Trials').click()
  await seed.fill('4294967296')
  assert(await button('Apply').isDisabled())
  await mode.selectOption('nominal')
  assert.equal(await seed.inputValue(), '4294967295')
  assert(await seed.isDisabled())
  assert(await button('New sample').isDisabled())
  assert(await button('Apply').isEnabled())
  await button('Apply').click()
  const nominal = await lift()
  assert.deepEqual((await setup(page)).sample, { mode: 'nominal', seed: 0xffffffff })
  assert.equal(nominal.size, 0.15)
  assert.notEqual(nominal.mass, typical.mass)
  assert.equal(await page.evaluate(() => window.bench.display.read().verdict.title), 'Held')
  await button('Trials').click()
  await mode.selectOption('typical')
  await button('New sample').click()
  const fresh = await setup(page)
  assert.equal(fresh.sample.mode, 'typical')
  assert(
    Number.isInteger(fresh.sample.seed) &&
      fresh.sample.seed >= 0 &&
      fresh.sample.seed <= 0xffffffff,
  )
  assert.notEqual(fresh.sample.seed, saved.sample.seed)
  assert.deepEqual(fresh.run, original.run)
  await button('Trials').click()
  assert.equal(await seed.inputValue(), String(fresh.sample.seed))
  await button('Save and share').click()
  await upload(page, 'Open a file', saved)
  await button('Open a file').waitFor({ state: 'hidden' })
  assert.deepEqual(await lift(), typical)
  assert.deepEqual(await setup(page), saved)
  assert.equal(await page.locator('canvas.world').count(), 1)
  console.log('Local field rollback, prototype pickup, seeded samples and saved recording replay')
}

await checkBuild(async ({ open, site, shot }) => {
  const page = await open()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const ready = () => page.waitForFunction(() => window.bench?.display.read().length > 0)
  const end = async () => {
    await page.evaluate(() => window.bench.seek(window.bench.display.read().length))
    await page.waitForFunction(() => {
      const { length, time } = window.bench.display.read()
      return length > 0 && time === length
    })
  }
  await page.goto(site + 'bench/?trial=atoll-l4&sample=typical&seed=37')
  await ready()
  assert.equal(await page.locator('canvas.world').count(), 1)
  await button('Field: Reef stand').waitFor()
  await button('Piece: Coral').waitFor()
  await page.waitForFunction(() => window.bench.display.read().time >= 1.6)
  await shot(page, 'atoll-pickup')
  await page.waitForFunction(() => window.bench.display.read().time >= 5)
  await shot(page, 'atoll-lift')
  await page.waitForFunction(
    () =>
      !window.bench.display.read().replaying &&
      window.bench.display.read().verdict.title === 'Scored',
  )
  await shot(page, 'atoll-place')
  const trial = async (name) => {
    await button('Trials').click()
    await page
      .getByRole('group', { name: 'Robot trials' })
      .getByRole('button', { name, exact: true })
      .click()
    await page.waitForFunction(
      () => window.bench.display.read().replaying && window.bench.display.read().time < 1.5,
    )
  }
  const reason = () => page.evaluate(() => window.bench.display.read().verdict.reason)
  assert.match(await reason(), /L4 right/)
  const share = await page.evaluate(() => window.bench.link())
  assert(share.whole && share.run)
  assert(share.url.startsWith(site + 'bench/#s='))
  await page.goto(share.url)
  // A different query creates a fresh page, independent of the built-in trial.
  await ready()
  await end()
  assert.match(await reason(), /L4 right/)
  await button('Trials').click()
  await shot(page, 'trial-menu')
  await button('Compare rebounds').click()
  const drop = page.getByRole('dialog', { name: 'Compare rebounds' })
  const reading = (letter) =>
    drop
      .getByLabel('First rebound ' + letter)
      .innerText()
      .then(parseFloat)
  assert.equal(await reading('A'), 685)
  assert.equal(await reading('B'), 439)
  assert((await drop.innerText()).includes('635–762 mm'))
  await shot(page, 'drop-test')
  await drop.getByLabel('Ball B').selectOption('blueCargo')
  await drop.getByLabel('Surface B').selectOption('bumper')
  assert.equal(await reading('B'), 156)
  await drop.getByLabel('Inspect drop time').focus()
  await page.keyboard.press('End')
  assert.match(await drop.locator('.dropLegend output').innerText(), /s.*A.*mm/)
  await page.keyboard.press('r')
  await drop.getByLabel('Ball A').selectOption('tennis')
  await drop.getByLabel('Surface A').selectOption('granite')
  await drop.getByLabel('Release height').selectOption('2540')
  assert.match(await drop.innerText(), /ITF range/)
  assert.equal(await reading('A'), 1410)
  const csv = (await download(page, 'Save CSV')).split('\n')
  assert.equal(csv[0], 'time_s,A_bottom_m,B_bottom_m')
  assert.equal(csv[1], '0,2.54,2.54')
  assert(csv.length > 500)
  await page.keyboard.press('Escape')
  await drop.waitFor({ state: 'detached' })
  await measurements(page, shot)
  assert.match(await reason(), /L4 right/)
  assert.equal(await page.evaluate(() => window.bench.config.read().playing), false)
  assert.equal((await page.evaluate(() => window.bench.link())).url, share.url)
  console.log('Rebounds, flex, cage pull and CSV exports retained the paused trial')
  // Apply the same 982 ticks of input to a slower elevator and then the original.
  // A changed outcome proves that the trial runs the chosen mechanism.
  const design = JSON.parse(
    execFileSync('bun', ['tools/robots/config.ts', 'src/2025/robots/atoll.ts']),
  ).spec
  const revised = structuredClone(design)
  revised.name = 'Atoll B'
  revised.joints.find((j) => j.id === 'carriage').rate = 0.2
  const json = (spec) => ({
    name: 'robot.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(spec)),
  })
  const mesh = {
    name: 'atoll.bin',
    mimeType: 'application/octet-stream',
    buffer: await readFile('public/robots/atoll.bin'),
  }
  const revision = async () => {
    await page.click('[data-choice=robot]')
    await page.getByLabel('Replay this run with the new robot').check()
  }
  const load = (spec) => page.setInputFiles('[data-load=robot]', [json(spec), mesh])
  const recording = async () => (await setup(page)).run
  const original = await recording()
  const stock = await setup(page)
  for (const [label, id] of [
    ['Replay with 3/32″ sleeves', 'atoll-sleeves-3-32'],
    ['Replay with stock wheels', 'atoll'],
  ]) {
    await page.click('[data-choice=robot]')
    await button(label).click()
    await page.waitForFunction((id) => window.bench.config.read().robot.id === id, id)
    await end()
    const changed = await setup(page)
    assert.equal(changed.robot, id)
    assert.deepEqual(changed.sample, stock.sample)
    assert.deepEqual(changed.run, original)
    assert.match(await reason(), /L4 right/)
    if (id !== 'atoll') {
      await shot(page, 'atoll-sleeves')
      await page.evaluate(() => window.bench.seek(2.2))
      await page.waitForFunction(() => window.bench.display.read().time === 2.2)
      await shot(page, 'atoll-sleeves-lift')
    }
  }
  await revision()
  await load({
    ...revised,
    manualStrokes: revised.manualStrokes.filter((name) => name !== 'transfer'),
  })
  await page.getByText(/Missing manual roller program transfer/).waitFor()
  assert.equal((await page.evaluate(() => window.bench.link())).url, share.url)
  await load(revised)
  await button('Robot: Atoll B').waitFor()
  await end()
  assert.deepEqual(await recording(), original)
  assert.equal(await page.evaluate(() => window.bench.config.read().robot.look), 'mesh')
  assert.notEqual(await page.evaluate(() => window.bench.display.read().verdict.title), 'Scored')
  await shot(page, 'slow-lift')
  await revision()
  await load(design)
  await button('Robot: Atoll').waitFor()
  await end()
  assert.deepEqual(await recording(), original)
  assert.match(await reason(), /L4 right/)
  assert.equal(await page.evaluate(() => window.bench.config.read().robot.id), 'local-atoll')
  await shot(page, 'reimported')
  console.log('A missing handoff was rejected, a slower lift missed and reimported CAD scored L4')
  for (const level of ['L4 left', 'L3 right', 'L3 left', 'L2 right', 'L2 left']) {
    await trial(level)
    await end()
    assert((await reason()).includes(level), await reason())
  }
  for (const name of ['Algae net shot', 'Algae processor release', 'Coral pickup and handoff']) {
    await trial(name)
    await page.evaluate(() => window.bench.seek(4.9))
    await page.waitForFunction(() => Math.abs(window.bench.display.read().time - 4.9) < 0.01)
    await shot(page, name.split(' ').join('-'))
    assert.equal(await page.evaluate(() => window.bench.display.read().verdict.title), 'Held')
    await end()
    assert.equal(await page.evaluate(() => window.bench.display.read().pieces), 1)
  }
  console.log('All six real Reef placements, a shared run, a handoff and both Algae releases')
  for (const [name, field, score, time] of [
    ['Shoot into the Net', 'Barge Net', 'Net', 5.36],
    ['Feed the Processor', 'Processor', 'Processor', 6.25],
  ]) {
    await trial(name)
    await button('Field: ' + field).waitFor()
    const selected = (await setup(page)).sample
    assert.equal(selected.mode, 'typical')
    // Repeat the same specimen for the end-state check and the screenshots.
    await button('Trials').click()
    await page.getByLabel('Sample seed').fill('37')
    await button('Apply').click()
    await page.waitForFunction(() => window.bench.config.read().sample.seed === 37)
    await page.evaluate((t) => window.bench.seek(t), time)
    await page.waitForFunction((t) => Math.abs(window.bench.display.read().time - t) < 0.01, time)
    assert.equal(await page.evaluate(() => window.bench.display.read().score), undefined)
    await shot(page, 'atoll-' + score + '-flight')
    await end()
    await page.waitForFunction((s) => window.bench.display.read().score === s, score)
    assert.equal(await page.evaluate(() => window.bench.display.read().pieces), 1)
    await shot(page, 'atoll-' + score + '-scored')
  }
  console.log('Atoll carried, released and scored at both Algae stations')
  // Raising a pipe to the top branch takes a wheel off the carpet for a moment.
  await trial('L4 right')
  await end()
  await wheelLoads(page, shot)
  const specimen = async (seed) => {
    await button('Trials').click()
    await page.getByLabel('Sample seed').fill(String(seed))
    await button('Apply').click()
    await page.waitForFunction((n) => window.bench.config.read().sample.seed === n, seed)
  }
  await specimen(101)
  for (const level of ['Low', 'High']) {
    await trial(level + ' Algae pickup')
    assert.deepEqual((await setup(page)).sample, { mode: 'typical', seed: 101 })
    await page.evaluate(() => window.bench.seek(0.65))
    await page.waitForFunction(() => Math.abs(window.bench.display.read().time - 0.65) < 0.001)
    assert.doesNotMatch(
      await page.evaluate(() => window.bench.display.read().verdict.title),
      /jam/i,
    )
    await shot(page, 'atoll-' + level + '-contact')
    await end()
    const result = await page.evaluate(() => window.bench.display.read())
    assert.equal(result.pieces, 1)
    assert.equal(result.verdict.title, 'Held', result.verdict.reason)
    await shot(page, 'atoll-' + level + '-carry')
  }
  await specimen(10)
  await end()
  assert.equal(await page.evaluate(() => window.bench.display.read().pieces), 1)
  assert.notEqual(await page.evaluate(() => window.bench.display.read().verdict.title), 'Held')
  await shot(page, 'atoll-high-miss')
  console.log('Both Reef pickups stayed held on seed 101. The high pickup missed on seed 10.')
  const choose = async (what, name) => {
    await page.click('[data-choice=' + what + ']')
    await page.locator('.choiceList').getByRole('button', { name }).first().click()
    await page.waitForFunction(() => !window.bench.config.read().busy)
    assert.equal(await page.locator('[role=alert]').count(), 0)
  }
  for (const year of ['2018', '2019', '2022', '2026', '2024', '2023', '2025']) {
    await choose('field', new RegExp(year))
    await page.waitForFunction((year) => window.bench.config.read().place === year, year)
    await shot(page, 'atoll-field-' + year)
  }
  await choose('piece', /Make a new piece/)
  const materials = page.getByLabel('Material', { exact: true })
  assert((await materials.locator('option').count()) >= 40)
  for (const id of ['carpet', 'aluminum', 'fuel', 'coral']) {
    await materials.selectOption(id)
    await page.waitForFunction((id) => window.bench.config.read().piece.draft.material === id, id)
  }
  await shot(page, 'materials')
  assert.equal(await page.locator('canvas.world').count(), 1)
  console.log('Same visit across seven years and editable material profiles')
  await page.goto(site + 'bench/?trial=atoll-l3&sample=limits&seed=0')
  await ready()
  assert.deepEqual((await setup(page)).sample, { mode: 'limits', seed: 0 })
  await localField(page, shot)
  const pickup = await prototype(page, shot)
  await sampling(page, shot, pickup)
  // No server, sibling files, or per-season global assembly is needed here.
  const file = pathToFileURL(resolve('output/Arm Lab Bench.html')).href
  const external = []
  page.on('request', (req) => {
    if (!/^(blob:|data:)/.test(req.url()) && !req.url().startsWith(file))
      external.push(req.url().slice(0, 90))
  })
  await page.goto(file)
  await ready()
  const fresh = (await setup(page)).sample
  assert.equal(fresh.mode, 'typical')
  assert.equal(fresh.seed >>> 0, fresh.seed)
  await button('Trials').click()
  await page.getByLabel('Sample seed').fill('37')
  await button('Apply').click()
  await page.waitForFunction(() => window.bench.config.read().sample.seed === 37)
  await end()
  assert.match(await reason(), /L4 right/)
  for (const robot of ['Carbon', 'Encore', 'Atoll']) {
    await choose('robot', new RegExp('^' + robot))
    await button('Robot: ' + robot).waitFor()
    await shot(page, 'offline-' + robot)
  }
  await trial('Algae net shot')
  await page.evaluate(() => window.bench.seek(4.9))
  await page.waitForFunction(() => window.bench.display.read().verdict.title === 'Held')
  await shot(page, 'offline-Algae')
  await end()
  const { sample } = await setup(page)
  assert.equal(sample.mode, 'typical')
  const check = JSON.parse(
    execFileSync(
      'bun',
      [
        'tools/check-trial.ts',
        'atoll-net',
        '--sample',
        sample.mode,
        '--seed',
        String(sample.seed),
        '--json',
      ],
      { encoding: 'utf8' },
    ),
  )
  const speed = check.events.find((e) => e.type === 'released').speed
  assert(speed > 3 && speed < 4)
  assert((await reason()).includes(speed.toFixed(1) + ' m/s'))
  // Opt in to the STEP round trip on a machine with Open Cascade installed.
  // The browser receives only the generated file, disconnected from the CAD tools.
  if (process.env.KICKOFF_STEP === '1') {
    const folder = await mkdtemp(resolve(tmpdir(), 'arm-gate-'))
    try {
      execFileSync('bun', ['tools/kickoff/example.ts', '-o', folder])
      const path = resolve(folder, 'shot.bench.json')
      const practice = JSON.parse(await readFile(path, 'utf8'))
      const result = JSON.parse(
        execFileSync('bun', ['tools/check-trial.ts', path, '--json', '--score', 'gate']),
      )
      const scored = result.events.find((e) => e.type === 'scored' && e.region === 'gate')
      await button('Save and share').click()
      await upload(page, 'Open a file', practice)
      await button('Field: Practice gate').waitFor()
      await button('Open a file').waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.bench.config.read().robot.look), 'competition')
      const opened = await setup(page)
      assert.deepEqual(opened.place, practice.place)
      assert.deepEqual(opened.run, practice.run)
      assert.deepEqual(opened.sample, practice.sample)
      const scoreAt = async (step) => {
        const time = step / 120
        await page.evaluate((t) => window.bench.seek(t), time)
        await page.waitForFunction(
          (t) => Math.abs(window.bench.display.read().time - t) < 1e-6,
          time,
        )
        return page.evaluate(() => window.bench.display.read().score)
      }
      assert.equal(await scoreAt(scored.step - 1), undefined)
      assert.equal(await scoreAt(scored.step), 'gate')
      await shot(page, 'offline-practice-gate')
      await end()
      assert.equal(await page.evaluate(() => window.bench.display.read().score), 'gate')
      console.log('Offline STEP practice field and generated robot scored on the same tick as Bun')
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
  assert.deepEqual(external, [])
  console.log('Standalone bench with all three CAD families, Atoll and roller readings')
  await page.close()
  const phone = await open({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  await phone.goto(site + 'bench/?trial=atoll-l3&sample=typical&seed=37')
  await phone.waitForFunction(() => window.bench?.display.read().length > 0)
  await phone.getByRole('button', { name: 'Trials', exact: true }).tap()
  await shot(phone, 'atoll-phone')
  await phone.getByRole('button', { name: 'Compare rebounds' }).tap()
  const phoneDrop = phone.getByRole('dialog')
  const tick = () => phone.evaluate(() => window.bench.display.read().time)
  const frozen = await tick()
  await phoneDrop.getByLabel('Surface B').selectOption('steel')
  await shot(phone, 'drop-phone')
  assert(await phoneDrop.evaluate((el) => el.scrollWidth <= el.clientWidth))
  assert.equal(await tick(), frozen)
  await phoneDrop.getByRole('button', { name: 'Close Compare rebounds' }).tap()
  await phone.waitForFunction((t) => window.bench.display.read().time > t, frozen)
  await phone.getByRole('button', { name: 'Trials', exact: true }).tap()
  await phone.getByRole('button', { name: 'L2 left', exact: true }).tap()
  await phone.waitForFunction(() => window.bench.display.read().verdict.reason.includes('L2 left'))
  await shot(phone, 'atoll-phone-place')
  for (const name of ['Flex test', 'Cage pull', 'Wheel loads', 'Build a robot']) {
    const menu = name === 'Build a robot' ? 'Robot: Atoll' : 'Trials'
    await phone.getByRole('button', { name: menu, exact: true }).tap()
    await phone.getByRole('button', { name, exact: true }).tap()
    const dialog = phone.getByRole('dialog', { name })
    await dialog.waitFor()
    await shot(phone, name.toLowerCase().replaceAll(' ', '-') + '-phone')
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), name)
    await dialog.getByRole('button', { name: 'Close ' + name }).tap()
    await dialog.waitFor({ state: 'detached' })
  }
  await phone.close()
  console.log('Touch trial selection, L2 placement, measurement dialogs and prototype builder')
})
