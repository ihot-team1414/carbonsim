// Compare a linked run, a portable recording and the actual 120 Hz solver.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkBuild } from './game-check.mjs'

const query = '?trial=loft-rising'
async function reference() {
  const dir = await mkdtemp(join(tmpdir(), 'flight-test-'))
  try {
    const csv = join(dir, 'flight.csv')
    const run = JSON.parse(
      execFileSync('bun', ['tools/check-trial.ts', query, '--flight-csv', csv, '--json']),
    )
    return { ...run, csv: await readFile(csv, 'utf8') }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

await checkBuild(async ({ open, site, shot }) => {
  const record = await reference()
  assert.deepEqual(record.airborneImpacts[0].pair, [2, 6])
  const firstFlight = String(record.airborneImpacts.length)
  const file = pathToFileURL(resolve('output/Arm Lab Bench.html')).href
  for (const portable of [false, true]) {
    const page = await open(
      portable ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {},
    )
    const button = (name) => page.getByRole('button', { name, exact: true })
    const tag = portable ? '-phone' : ''
    const external = []
    if (portable)
      page.on('request', (req) => {
        if (!/^(blob:|data:)/.test(req.url()) && !req.url().startsWith(file))
          external.push(req.url().slice(0, 100))
      })
    await page.goto((portable ? file : site + 'bench/') + query)
    await button('Robot: Loft').waitFor()
    await page.waitForFunction(() => window.bench?.display.read().length > 0)
    const seek = async (t) => {
      await page.evaluate((time) => window.bench.seek(time), t)
      await page.waitForFunction(
        (time) => Math.abs(window.bench.display.read().time - time) < 1e-6,
        t,
      )
    }
    const length = await page.evaluate(() => window.bench.display.read().length)
    await seek(0)
    await shot(page, 'loft-start' + tag)
    await seek(1.8)
    await page.getByText(/Fuel #\d+ at rollers/).waitFor()
    assert.equal(await page.getByText(/grip against weight|would fall out/i).count(), 0)
    await shot(page, 'loft-firing' + tag)
    await seek(length)
    assert.equal(await page.evaluate(() => window.bench.display.read().score), 'Blue Hub')
    assert.equal(
      await page.evaluate(() => window.bench.display.read().scoreCount),
      record.events.filter((e) => e.type === 'scored').length,
    )
    const data = await page.evaluate(async () => JSON.parse(await window.bench.file().text()))
    assert.equal(data.robot, 'loft')
    assert.equal(data.pieces.length, 8)
    assert.deepEqual(data.run.changes, [])
    assert.deepEqual(data.sample, record.sample)
    assert.deepEqual(
      await page.evaluate(() => window.bench.flightTrace().impacts),
      record.airborneImpacts,
    )
    await button('Trials').click()
    await button('Flight paths').click()
    const dlg = page.getByRole('dialog', { name: 'Flight paths' })
    await dlg.waitFor()
    assert(await dlg.evaluate((el) => el.scrollWidth <= el.clientWidth))
    const choice = dlg.getByRole('combobox', { name: 'Flight or impact' })
    const cursor = dlg.getByLabel('Inspect flight time')
    for (const [i, hit] of record.airborneImpacts.entries()) {
      await choice.selectOption(String(i))
      assert.equal(
        parseFloat(await dlg.getByLabel('Flight time', { exact: true }).innerText()),
        Number(hit.peakS.toFixed(3)),
      )
      assert.equal(
        parseFloat(await dlg.getByLabel('Peak impulse').innerText()),
        Number(hit.peakNs.toFixed(3)),
      )
      assert.deepEqual(
        await dlg.locator('tbody th').allTextContents(),
        hit.pair.map((id) => '#' + id),
      )
      await shot(page, 'loft-impact-' + i + tag)
      await cursor.press('Home')
      assert(
        parseFloat(await dlg.getByLabel('Flight time', { exact: true }).innerText()) < hit.peakS,
      )
      await button('Go to impact').click()
    }
    await choice.selectOption(firstFlight)
    assert.equal(await dlg.locator('tbody th').count(), 1)
    const firstId = record.csv.split('\n')[1].split(',')[1]
    assert.equal(
      parseFloat(await dlg.getByLabel('Peak height').innerText()),
      Number(record.heights[firstId].high.toFixed(2)),
    )
    await shot(page, 'loft-height' + tag)
    if (!portable) {
      const pending = page.waitForEvent('download')
      await button('Save CSV').click()
      const target = await pending
      assert.equal(await readFile(await target.path(), 'utf8'), record.csv)
    }
    await choice.selectOption('0')
    await button('View this frame').click()
    await dlg.waitFor({ state: 'detached' })
    await page.waitForFunction(
      (t) => window.bench.display.read().time === t,
      record.airborneImpacts[0].peakS,
    )
    const panel = page.getByRole('region', { name: 'Flight inspection' })
    await panel.getByText('Midair impact').waitFor()
    const hit = record.airborneImpacts[0]
    const ids = hit.pair.map((id) => '#' + id)
    const paths = page.locator('.flightPaths')
    assert.deepEqual(await paths.locator('text').allTextContents(), ids)
    assert.deepEqual(await panel.locator('tbody th').allTextContents(), ids)
    const csv = record.csv.split('\n').map((line) => line.split(',').map(Number))
    const speed = (row) => Math.hypot(...row.slice(5, 8)).toFixed(2) + ' m/s'
    for (const [i, id] of hit.pair.entries()) {
      const j = csv.findIndex((row) => row[0] === Number(hit.peakS.toFixed(7)) && row[1] === id)
      assert.equal(csv[j - 1][1], id)
      const values = await panel.locator('tbody tr').nth(i).locator('td').allTextContents()
      assert.deepEqual(values, [csv[j][3].toFixed(2) + ' m', speed(csv[j - 1]), speed(csv[j])])
    }
    assert(
      await paths.locator('circle').evaluateAll(
        (els) =>
          els.length === 2 &&
          els.every((el) => {
            const r = el.getBoundingClientRect()
            return (
              r.width >= 12 && r.x > 0 && r.y > 0 && r.right < innerWidth && r.bottom < innerHeight
            )
          }),
      ),
    )
    assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    assert(
      await panel.evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        return Array.from(el.querySelectorAll('button,td,b')).every((item) => {
          const r = item.getBoundingClientRect()
          return (
            r.left >= bounds.left &&
            r.top >= bounds.top &&
            r.right <= bounds.right &&
            r.bottom <= bounds.bottom
          )
        })
      }),
    )
    await shot(page, 'loft-collision' + tag)
    await page.evaluate(() => window.bench.nudge(-1))
    await panel.getByText('In flight', { exact: true }).waitFor()
    await button('Go to impact').click()
    await panel.getByText('Midair impact').waitFor()
    await button('Close flight inspection').click()
    await paths.waitFor({ state: 'detached' })
    await button('Trials').click()
    await button('Flight paths').click()
    await choice.selectOption(firstFlight)
    await button('View this frame').click()
    await panel.getByText('In flight', { exact: true }).waitFor()
    assert.equal(await paths.locator('text').count(), 1)
    await shot(page, 'loft-single' + tag)
    await seek(0)
    await panel.waitFor({ state: 'detached' })
    await paths.waitFor({ state: 'detached' })
    await button('Trials').click()
    await button('Stationary volley').click()
    await page.waitForFunction(() => window.bench.display.read().replaying)
    await seek(0)
    assert.deepEqual(
      (await page.evaluate(async () => JSON.parse(await window.bench.file().text()))).sample,
      record.sample,
    )
    await shot(page, 'loft-stationary' + tag)
    const current = async () =>
      page.evaluate(async () => JSON.parse(await window.bench.file().text()))
    const original = await current()
    await button('Trials').click()
    const contact = page.getByLabel('Roller contact', { exact: true })
    assert.equal(await contact.inputValue(), 'standard')
    await contact.selectOption('refined')
    await button('Apply').scrollIntoViewIfNeeded()
    await shot(page, 'loft-refined' + tag)
    await button('Apply').click()
    await page.waitForFunction(() => window.bench.config.read().sample.sweptTreads)
    await seek(2)
    const refined = await current()
    assert.deepEqual(refined.sample, { ...original.sample, sweptTreads: true })
    assert.deepEqual(refined.run, original.run)
    await button('Trials').click()
    assert.equal(await contact.inputValue(), 'refined')
    await contact.selectOption('standard')
    await button('Apply').click()
    await page.waitForFunction(() => !window.bench.config.read().sample.sweptTreads)
    assert.deepEqual((await current()).sample, original.sample)
    await button('Trials').click()
    await button('Geared shooter').click()
    await page.waitForFunction(
      () =>
        window.bench.config.read().robot.id === 'loft-r-drive' &&
        window.bench.display.read().replaying,
    )
    await seek(0)
    const drive = await current()
    assert.equal(drive.robot, 'loft-r-drive')
    assert.deepEqual(drive.sample, { ...original.sample, sweptTreads: true })
    assert.equal(drive.pieces.length, 8)
    assert.deepEqual(drive.run.changes, [])
    await seek(1.8)
    await shot(page, 'loft-geared' + tag)
    assert.deepEqual(external, [])
    await page.close()
  }
  console.log('Loft desktop and offline phone match the solver impacts, Hub counter and flight CSV')
})
