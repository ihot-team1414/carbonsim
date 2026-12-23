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
    // This suite exercises keyboard input even when a physical pad is active.
    Object.defineProperty(navigator, 'getGamepads', { value: () => [] })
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
  await page.waitForSelector('.fieldBackdrop canvas.world')
  await page.waitForTimeout(900)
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
  await page.waitForSelector('#loading', { state: 'hidden' })
  await capture('lobby')
  await page.click('#controllerSetup')
  await page.getByText('Pairing instructions').waitFor()
  assert.equal(await page.isVisible('#driverPad'), false)
  await capture('controllers')
  await page.getByRole('tab', { name: 'Audio' }).click()
  await page.getByRole('slider', { name: 'Coach' }).press('Home')
  assert.equal(await page.inputValue('#coachVolume'), '0')
  await capture('audio')
  await page.keyboard.press('Escape')
  await page.locator('#crewStart').waitFor()
  await page.click('#controllerSetup')
  await page.getByText('Pairing instructions').waitFor()
  await page.click('#backToSeats')
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(
    await page.locator('.locker').evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  )
  // On a phone the Start button sticks to the screen while the seat list scrolls.
  // Keep the recording notice visible before a player chooses a seat.
  assert.ok(
    await page
      .locator('.archiveNotice')
      .evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <=
          document.querySelector('#seats').getBoundingClientRect().top,
      ),
  )
  await capture('lobby-mobile')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.click('#crewStart')
  await page.locator('#phase').getByText('TELEOP').waitFor()
  await page.setViewportSize({ width: 320, height: 600 })
  const score = await page.locator('#crewScoreboard').boundingBox()
  const actions = await page.locator('.crewActions').boundingBox()
  assert.ok(score.x + score.width <= actions.x, 'Score runs into the match buttons')
  for (const picker of ['#crewFollow', '#crewCamera']) {
    assert.ok(
      await page
        .locator(picker + ' > span')
        .first()
        .evaluate(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        ),
      picker + ' label is clipped',
    )
  }
  await page.setViewportSize({ width: 1280, height: 800 })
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
  await page.getByText('Saved on this device').waitFor()
  const pieces = await page
    .locator('.results tfoot tr')
    .evaluateAll((rows) =>
      rows.map((row) => [...row.querySelectorAll('td')].map((c) => +c.textContent)),
    )
  for (const [n, cones, cubes] of pieces) assert.equal(n, cones + cubes)
  const total = pieces[0][0] + pieces[1][0]
  // The cast changes from match to match, and so does what it can place.
  assert.ok(total >= 18, total + ' placements')
  assert.equal(await page.locator('.pieceSummary b').textContent(), total + ' pieces placed')
  await capture('results')
  await page.click('#watchMatch')
  const slider = page.getByRole('slider', { name: 'Match time' })
  await slider.press('End')
  await page.waitForFunction(() => document.querySelector('#crewClock').textContent === '0:00')
  assert.deepEqual(await page.locator('#blueScore,#redScore').allTextContents(), scores)
  const track = await page.locator('#replayBar [data-slot=slider-track]').boundingBox()
  assert.ok(track.width > 750)
  await page.mouse.move(track.x + track.width * 0.4, track.y + 2)
  await page.mouse.down()
  await page.mouse.move(track.x + track.width * 0.6, track.y + 2, { steps: 4 })
  await page.mouse.up()
  assert.ok(Math.abs(Number(await slider.getAttribute('aria-valuenow')) - 81) < 0.4)
  await slider.press('Home')
  await page.waitForFunction(() => document.querySelector('#crewClock').textContent === '2:15')
  assert.deepEqual(await page.locator('#blueScore,#redScore').allTextContents(), ['0', '0'])
  await page.getByLabel('Forward five seconds').click()
  assert.equal(await slider.getAttribute('aria-valuenow'), '5')
  await page.getByLabel('Play replay').click()
  await page.waitForFunction(
    () => +document.querySelector('#replayBar [role=slider]').ariaValueNow > 6,
  )
  await page.getByLabel('Pause replay').click()
  await page.getByRole('button', { name: 'Stats' }).click()
  await page.locator('.statScroll').getByText('Pilot 14').waitFor()
  await capture('replay-stats')
  await page.getByRole('tab', { name: 'Driving' }).click()
  await page.click('#crewFollow')
  await page.getByRole('option', { name: /Blue 1/ }).click()
  await page.getByRole('img', { name: 'Robot speed across the match' }).waitFor()
  await capture('replay-driving')
  await page.getByRole('tab', { name: 'Scoring plays' }).click()
  await page.locator('.plays button').last().click()
  await page.getByRole('button', { name: 'Stats' }).click()
  await page.click('#crewCamera')
  await page.getByRole('option', { name: 'Overhead' }).click()
  await capture('replay')
  await page.setViewportSize({ width: 390, height: 844 })
  await capture('replay-mobile')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Exit replay').click()
  assert.deepEqual(await page.locator('#blueScore,#redScore').allTextContents(), scores)
  await page.getByRole('button', { name: 'Rematch' }).click()
  await page.locator('#phase').getByText('TELEOP').waitFor()
  assert.equal(await page.locator('#crewPanel').isVisible(), false)
  await page.click('#matchReset')
  assert.equal(await page.locator('#crewClock').textContent(), '2:15')
  assert.equal(await page.getAttribute('[data-seat="2"]', 'aria-pressed'), 'true')
  await page.reload()
  await page.click('#archiveLink')
  await page.locator('.archiveRow summary').first().click()
  await page.getByLabel('Filter by username').fill('pilot')
  await page.locator('.statScroll').getByText('Pilot 14').waitFor()
  await capture('archive')
  await page.locator('.statScroll button').first().click()
  await page.locator('#replayBar').waitFor()
  assert.match(await page.innerText('#crewFollow'), /Blue 2/)
  await slider.press('End')
  assert.deepEqual(await page.locator('#blueScore,#redScore').allTextContents(), scores)
  await page.keyboard.press('Escape')
  await page.locator('#archive').getByRole('button', { name: 'Back' }).click()
  await page.click('#leaveCrew')
  await page.getByText('Arm lab', { exact: false }).first().click()
  await page.locator('.primaryPlay').click()
  await page.locator('#kin #forward').waitFor()
  await page.goto(carbon)
  await page.locator('.seasonPicker a').last().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.launch.season2024').waitFor()
  await page.waitForSelector('.fieldBackdrop canvas.world')
  await page.waitForTimeout(900)
  await capture('encore-launch')
  await page.click('.preflight summary')
  await page.getByRole('combobox', { name: 'Alliance' }).click()
  await page.getByRole('option', { name: 'Red' }).click()
  await page.fill('[name=seed]', '4321')
  await page.locator('.primaryPlay').click()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.getElementById('ourSide')?.textContent === 'Red')
  assert.equal(new URL(page.url()).searchParams.get('seed'), '4321')
  assert.equal(await page.locator('#liveMode').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(
    await page
      .locator('.scoreStat, #awayStat')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor)),
    ['rgb(212, 33, 47)', 'rgb(31, 91, 240)'],
    'Each score must keep its alliance colour when the driver switches to red',
  )
  await capture('encore-live')
  await page.setViewportSize({ width: 320, height: 600 })
  assert.ok(
    await page
      .locator('#status')
      .evaluate(
        (el) =>
          el.getBoundingClientRect().bottom <=
          document.querySelector('#play').getBoundingClientRect().top,
      ),
    'The current action needs a full row on narrow screens',
  )
  assert.deepEqual(errors, [])
  console.log(
    'Setup, local identity, final scores, replay, archive reload, rematch, lobby, lessons and Encore launch passed.',
  )
} finally {
  await browser.close()
}
