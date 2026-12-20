// After bun run build, check the public card without JavaScript and the guide offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
try {
  const card = await browser.newPage({ offline: true, javaScriptEnabled: false })
  await card.goto(pathToFileURL(resolve('dist/2024/index.html')).href)
  const meta = (key) =>
    card.locator(`meta[property="${key}"],meta[name="${key}"]`).getAttribute('content')
  const url = new URL(await meta('og:image'))
  assert.equal(url.href, 'https://carbon.ihot1414.com/2024/og-encore.png')
  assert.equal(await meta('twitter:image'), url.href)
  assert.equal(await meta('twitter:card'), 'summary_large_image')
  assert.ok(await meta('og:image:alt'))
  const image = readFileSync('dist' + url.pathname)
  assert.equal(image.toString('ascii', 1, 4), 'PNG')
  const size = [image.readUInt32BE(16), image.readUInt32BE(20)]
  assert.deepEqual(size, [1200, 630])
  assert.deepEqual(size, [
    Number(await meta('og:image:width')),
    Number(await meta('og:image:height')),
  ])
  await card.close()

  const page = await browser.newPage({ offline: true, viewport: { width: 1024, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const file = pathToFileURL(resolve('output/Arm Lab 2024.html'))
  file.search = '?seed=72579&side=red&defense=single&speed=4'
  await page.goto(file.href)
  await page.locator('#seek').waitFor({ state: 'attached' })
  const open = () => page.getByRole('button', { name: 'Simulation details', exact: true }).click()
  const elapsed = () => page.locator('#seek').inputValue()
  await page.waitForFunction(() => document.querySelector('#seek').valueAsNumber > 6)
  await open()
  const paused = await elapsed()
  assert.equal(await page.locator('#guideField text').count(), 6)
  assert.match(await page.locator('#guideConfig').textContent(), /Seed 72579/)
  await page.keyboard.press('r')
  await page.setViewportSize({ width: 320, height: 600 })
  for (const section of ['Match', 'Policies', 'Vision', 'Physics', 'Rules', 'Results']) {
    await page.locator(`[aria-controls="guide${section}"]`).click()
    assert.ok(await page.locator('#guide' + section).isVisible())
    assert.ok(await page.locator('.guideBody').evaluate((e) => e.scrollWidth <= e.clientWidth))
  }
  for (const [key, wins] of Object.entries({
    all: ['37/48', '36/48'],
    double: ['8/16', '8/16'],
    steal: ['16/16', '12/16'],
    single: ['13/16', '16/16'],
  })) {
    await page.locator('#trialFilter').selectOption(key)
    assert.deepEqual(
      await page.locator('#guideTrials tr:nth-last-child(-n+2) td:nth-child(2)').allTextContents(),
      wins,
    )
  }
  const download = page.waitForEvent('download')
  await page.locator('#guideDownload').click()
  assert.deepEqual(
    readFileSync(await (await download).path()),
    readFileSync('src/2024/ui/interceptions2024.csv'),
  )
  assert.equal(await elapsed(), paused)
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    (t) => document.querySelector('#seek').valueAsNumber > t,
    Number(paused),
  )
  await page.locator('#play').click()
  await page.locator('#back5').click()
  const replay = await elapsed()
  await open()
  assert.match(await page.locator('#guideTime').textContent(), /^Replay/)
  await page.locator('#guideClose').click()
  assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Play match')
  assert.equal(await elapsed(), replay)
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.locator('#goLive').click()
  await page.locator('#strategy').click()
  const forecasts = page.getByRole('combobox', { name: 'Pass forecasts' })
  assert.equal(await forecasts.inputValue(), 'area')
  for (const mode of ['previous', 'area']) {
    await forecasts.selectOption(mode)
    const repeat = new URL(await page.locator('#repeatRun').getAttribute('href'))
    assert.equal(repeat.searchParams.get('seed'), '72579')
    assert.equal(repeat.searchParams.get('passVision'), mode)
    assert.equal(Number(await elapsed()), 0)
    await open()
    await page.locator('[aria-controls=guideVision]').click()
    assert.match(
      await page.locator('#guideForecast').textContent(),
      mode === 'area' ? /8 × 4/ : /previous model/,
    )
    await page.locator('#guideClose').click()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Verified the Encore social card, six guide topics, filtered results, CSV and replay.',
  )
} finally {
  await browser.close()
}
