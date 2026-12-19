// Verify the actual single-file entry points and play a host match through
// the horn. Only the interval clock is accelerated, without touching scores.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const errors = []
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 800 } })
  page.on('pageerror', (e) => errors.push(e.message))
  const capture = async (name) => {
    if (process.env.ARCADE_SCREENSHOTS) await page.screenshot({ path: 'output/' + name + '.png' })
  }
  await page.addInitScript(() => {
    if (!location.search.includes('mode=team')) return
    // Let each real timer tick use up to the host's 250 ms catch-up cap.
    const now = performance.now.bind(performance)
    const start = now()
    performance.now = () => start + 20 * (now() - start)
  })
  const carbon = pathToFileURL(resolve('output/Arm Lab.html')).href
  await page.goto(carbon)
  const user = page.getByLabel('Username')
  await user.fill('Pilot 14')
  await capture('menu')
  await page.locator('.primaryPlay').click()
  await page.locator('#crewPanel').waitFor()
  assert.equal(await user.inputValue(), 'Pilot 14')
  await page.click('[data-seat="2"]')
  await page.click('[data-seat="3"]')
  assert.equal(await page.locator('#seats [aria-pressed=true]').count(), 2)
  await page.click('#spectate')
  assert.equal(await page.locator('#seats [aria-pressed=true]').count(), 0)
  await page.click('[data-seat="2"]')
  assert.match(await page.innerText('[data-seat="2"]'), /Pilot 14/)
  await page.mouse.move(0, 0)
  await capture('lobby')
  await page.click('#crewStart')
  await page.locator('#phase').getByText('TELEOP').waitFor()
  if (process.env.ARCADE_SCREENSHOTS) {
    await page.waitForFunction(() =>
      document.querySelector('#crewClock').textContent.startsWith('1:'),
    )
    await page.mouse.move(0, 0)
    await capture('game')
  }
  await page.locator('.results').waitFor({ timeout: 90000 })
  assert.equal(await page.locator('.results tbody tr').count(), 6)
  assert.match(await page.innerText('.results tbody'), /Pilot 14/)
  const scores = await page.locator('.results h3 strong').allTextContents()
  assert.deepEqual(scores, await page.locator('#blueScore,#redScore').allTextContents())
  const [blue, red] = scores.map(Number)
  assert.equal(
    await page.locator('.results h1').textContent(),
    blue === red ? 'Tie game' : blue > red ? 'Blue wins' : 'Red wins',
  )
  await capture('results')
  await page.getByRole('button', { name: 'Rematch' }).click()
  await page.locator('#phase').getByText('TELEOP').waitFor()
  assert.equal(await page.locator('#crewPanel').isVisible(), false)
  await page.click('#matchReset')
  assert.equal(await page.locator('#crewClock').textContent(), '2:15')
  assert.equal(await page.getAttribute('[data-seat="2"]', 'aria-pressed'), 'true')
  await page.click('#leaveCrew')
  await page.getByText('Arm lab', { exact: false }).first().click()
  await page.locator('.primaryPlay').click()
  await page.locator('#kin #forward').waitFor()
  await page.goto(carbon)
  await page.locator('.seasonPicker a').last().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.launch.season2024').waitFor()
  await capture('encore-launch')
  await page.click('.preflight summary')
  await page.selectOption('[name=side]', 'red')
  await page.fill('[name=seed]', '4321')
  await page.locator('.primaryPlay').click()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.getElementById('ourSide')?.textContent === 'Red')
  assert.equal(new URL(page.url()).searchParams.get('seed'), '4321')
  assert.equal(await page.locator('#liveMode').getAttribute('aria-pressed'), 'true')
  await capture('encore-live')
  assert.deepEqual(errors, [])
  console.log(
    'Setup, local identity, final scores, rematch, lobby, lessons and Encore launch passed.',
  )
} finally {
  await browser.close()
}
