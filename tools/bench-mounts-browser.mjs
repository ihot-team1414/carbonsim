import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkBuild } from './game-check.mjs'

const id = 'atoll-spring-l4'
async function reference() {
  const dir = await mkdtemp(join(tmpdir(), 'bench-mount-'))
  try {
    const path = join(dir, 'mount.csv')
    const report = JSON.parse(
      execFileSync('bun', [
        'tools/check-trial.ts',
        id,
        '--json',
        '--mount-csv',
        path,
        '--score',
        'L4 right',
      ]),
    )
    const csv = await readFile(path, 'utf8')
    const [header, ...rows] = csv.split('\n')
    const axis = header.split(',').findIndex((name) => name.endsWith('_swing_rotation_x_rad'))
    assert(axis > 0)
    assert.equal(rows.length, report.steps * 8 + 1)
    const peaks = rows.map(
      (row) =>
        (Math.hypot(
          ...row
            .split(',')
            .slice(axis, axis + 3)
            .map(Number),
        ) *
          180) /
        Math.PI,
    )
    const degrees = Math.max(...peaks)
    assert(degrees > 5 && degrees < 40)
    return { report, csv, degrees, tick: peaks.indexOf(degrees) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

await checkBuild(async ({ open, shot, site }) => {
  const { report, csv, degrees, tick } = await reference()
  const file = pathToFileURL(resolve('output/Arm Lab Bench.html')).href
  for (const phone of [false, true]) {
    const page = await open(
      phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {},
    )
    const button = (name) => page.getByRole('button', { name, exact: true })
    const setup = () => page.evaluate(async () => JSON.parse(await window.bench.file().text()))
    const requests = []
    if (phone)
      page.on('request', (req) => {
        if (!/^(blob:|data:)/.test(req.url()) && !req.url().startsWith(file))
          requests.push(req.url().slice(0, 100))
      })
    await page.goto((phone ? file : site + 'bench/') + '?trial=' + id)
    await page.waitForFunction(() => window.bench?.display.read().length > 0)
    await page.evaluate(() => window.bench.seek(window.bench.display.read().length))
    await page.waitForFunction(() => window.bench.display.read().score === 'L4 right')
    const saved = await setup()
    assert.equal(saved.robot, 'atoll-spring')
    assert.deepEqual(saved.sample, report.sample)
    assert.equal(saved.sample.physicsRate, 960)
    assert.equal(saved.run.length, report.steps)
    assert.equal(saved.pieces.length, 1)
    assert.equal(await page.evaluate(() => window.bench.display.read().scoreCount), 1)
    await button('Trials').click()
    const clock = page.getByLabel('Physics rate', { exact: true })
    assert.equal(await clock.inputValue(), '960')
    await button('Mount motion').click()
    const panel = page.getByRole('dialog', { name: 'Mount motion' })
    const cursor = panel.getByLabel('Inspect mount motion')
    const link = panel.getByLabel('Mount', { exact: true })
    const peak = panel.getByLabel('Peak magnitude')
    await panel.waitFor()
    assert.equal(await link.locator('option:checked').innerText(), 'swing')
    assert.equal(Number(await cursor.inputValue()), tick)
    assert.equal(parseFloat(await peak.innerText()), Number(degrees.toFixed(2)))
    assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await shot(page, phone ? 'mount-phone' : 'mount')
    await cursor.press('Home')
    assert.equal(await cursor.inputValue(), '0')
    await button('Force (N)').click()
    assert(parseFloat(await peak.innerText()) > 0)
    await link.selectOption({ label: 'carriage' })
    await button('Travel (mm)').click()
    assert(parseFloat(await peak.innerText()) > 0)
    await link.selectOption({ label: 'swing' })
    await button('Rotation (°)').click()
    await cursor.press('End')
    await button('Go to peak').click()
    assert.equal(Number(await cursor.inputValue()), tick)
    if (!phone) {
      const pending = page.waitForEvent('download')
      await button('Save CSV').click()
      const contents = await readFile(await (await pending).path(), 'utf8')
      assert(
        contents === csv,
        'Browser and Bun should record the same spring reactions on every tick',
      )
    }
    await button('View this frame').click()
    await panel.waitFor({ state: 'detached' })
    await page.waitForFunction(
      (t) => Math.abs(window.bench.display.read().time - t) < 1e-7,
      tick / 960,
    )
    await shot(page, phone ? 'mount-frame-phone' : 'mount-frame')
    await button('Trials').click()
    await clock.selectOption('480')
    await button('Apply').click()
    await page.waitForFunction(() => window.bench.config.read().sample.physicsRate === 480)
    const changed = await setup()
    assert.deepEqual(changed.sample, { ...saved.sample, physicsRate: 480 })
    assert.deepEqual(changed.run, saved.run)
    await button('Trials').click()
    await button('Loose L3').click()
    await page.waitForFunction(() => window.bench.display.read().replaying)
    assert.equal((await setup()).sample.physicsRate, 480)
    assert.deepEqual(requests, [])
    await page.close()
    console.log(
      phone ? 'Offline phone' : 'Desktop',
      'spring intake, mount loads and replay at two solver rates',
    )
  }
})
