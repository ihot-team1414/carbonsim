import { sceneReady } from '../scene-ready.mjs'
// Exercise the actual portable build through a horn with the default match loop.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 }, offline: true })
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'getGamepads', { value: () => [] }),
  )
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  const url = pathToFileURL(resolve('output/Arm Lab 2024.html'))
  url.search = '?seed=51&speed=4&view=field&defense=flex'
  await page.goto(url.href)
  await sceneReady(page)
  const read = (id) => page.locator('#' + id).textContent()
  const seed = async () =>
    new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams.get('seed')
  const capture = async (name) => {
    if (process.env.ENCORE_SCREENSHOT)
      await page.screenshot({
        path: process.env.ENCORE_SCREENSHOT.replace(/\.png$/, '-' + name + '.png'),
      })
  }
  const elapsed = () => page.locator('#seek').evaluate((input) => input.valueAsNumber)
  const playing = () => page.locator('#play').getAttribute('aria-label')
  assert.equal(await playing(), 'Pause match')
  assert.equal(await read('gridLabel'), '1414 · Cleanup')
  assert.equal(await seed(), '51')
  assert.equal(await page.locator('#defense').inputValue(), 'flex')
  assert.equal(await page.locator('#comms').inputValue(), 'noisy')
  assert.equal(await page.locator('#difficulty').inputValue(), 'standard')
  assert.equal(await page.locator('#homeDefense').inputValue(), 'flex')
  assert.match(await read('teamPlan'), /P1 rotates from defense/)
  assert.match(await read('metrics'), /Score margin/)
  assert.match(await read('metrics'), /Foul points conceded/)
  assert.match(await read('metrics'), /Contact during aim/)
  assert.match(await read('rivalStats'), /Feeds contested/)
  assert.equal(await page.locator('#zoneStrip').isVisible(), true)
  assert.match(await read('zoneName'), /^(Home wing|Midfield|Opponent wing)$/)
  assert.match(await read('metrics'), /Foul points received/)
  assert.match(await read('rivalStats'), /Foul points received/)
  assert.equal(await read('callLog'), 'No penalties')
  await page.keyboard.press('g')
  assert.equal(await page.locator('#zoneStrip').isVisible(), false)
  await page.keyboard.press('g')
  assert.equal(await page.locator('#zoneStrip').isVisible(), true)
  await page.waitForFunction(() => Number(document.querySelector('#speaker').textContent) > 0)
  await page.waitForFunction(() => Number(document.querySelector('#awayPoints').textContent) > 6)
  assert.equal(await read('ourSide'), 'Blue')
  assert.equal(await read('theirSide'), 'Red')
  assert.equal(await page.locator('#awayStat').isVisible(), true)
  console.log(
    'Cleanup in progress',
    await read('action'),
    await read('gameTime'),
    await read('gamePieces'),
    await read('awayPoints'),
  )
  await page.waitForFunction(
    () => Number(document.querySelector('#rivalStats .row:nth-child(5) b').textContent) > 0,
  )
  await page.waitForFunction(
    () => document.querySelector('#teamPlan').textContent.includes('joins the relay'),
    null,
    { timeout: 60000 },
  )
  await page.keyboard.press('Space')
  const liveTime = await elapsed()
  const liveScore = await read('gamePieces')
  await page.locator('#stats').click()
  await page.locator('#breakdown').waitFor()
  assert.equal(
    await page.locator('#breakdown > div:nth-child(2) b').first().textContent(),
    liveScore,
  )
  assert.match(await page.locator('#homeLine').getAttribute('d'), /V/)
  await page.waitForTimeout(400)
  await capture('stats')
  await page.locator('[data-page="totals"]').click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('#allWheels b').length === 6 &&
      [...document.querySelectorAll('#allWheels b')].every((v) => v.textContent.includes('N·m')),
  )
  await page.locator('[data-page="robotData"]').click()
  assert.match(
    await read('readings'),
    /Mean wheel torque.*Mean motor current.*Pushing without progress/,
  )
  await page.locator('[data-page="plays"]').click()
  await page.locator('#events button').first().click()
  assert.ok((await elapsed()) <= liveTime - 2.99)
  assert.ok(await page.locator('#replayTag').isVisible())
  assert.ok(await page.locator('#homeDefense').isDisabled())
  await page.keyboard.press('End')
  assert.ok(Math.abs((await elapsed()) - liveTime) < 0.01)
  assert.equal(await read('gamePieces'), liveScore)
  await page.locator('#simulator').click()
  await page.locator('#back5').click()
  assert.ok(Math.abs((await elapsed()) - liveTime + 5) < 0.01)
  await page.locator('#ahead5').click()
  assert.equal(await page.locator('#goLive').isDisabled(), true)
  const timeline = await page.locator('[data-control=seek] [data-slot=slider-track]').boundingBox()
  await page.mouse.click(
    timeline.x + (timeline.width * 10) / liveTime,
    timeline.y + timeline.height / 2,
  )
  assert.ok(Math.abs((await elapsed()) - 10) < liveTime / timeline.width + 0.01)
  const scrubbed = await elapsed()
  await page.keyboard.press('ArrowRight')
  assert.ok(Math.abs((await elapsed()) - scrubbed - 0.001) < 0.0001)
  await page.waitForFunction(() => !!document.querySelector('#decisions > .chosen:not([hidden])'))
  await page.waitForTimeout(400)
  await capture('review')
  await page.keyboard.press('j')
  await page.waitForFunction(() => !document.querySelector('#decisions > div:not([hidden])'))
  await page.keyboard.press('j')
  await page.locator('#goLive').click()
  assert.equal(await read('gamePieces'), liveScore)
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('#role').value === 'passer', null, {
    timeout: 180000,
  })
  assert.equal(await playing(), 'Pause match')
  assert.equal(await read('gridLabel'), '1414 · Passer')
  const current = await seed()
  assert.notEqual(current, '51')
  await page.waitForFunction(() => Number(document.querySelector('#speaker').textContent) > 0)
  await page.keyboard.press('Space')
  assert.equal(await playing(), 'Play match')
  const clock = await read('gameTime')
  await page.waitForTimeout(400)
  assert.equal(await read('gameTime'), clock)
  const summary = await read('metrics')
  assert.match(summary, /2 · Passer/)
  assert.match(summary, /Cleanup · \d+–\d+/)
  console.log('After horn', current, summary)
  await page.locator('#stats').click()
  await page.locator('#previousMatch').click()
  await page.waitForTimeout(400)
  await capture('previous')
  assert.equal(await read('phase'), 'Final')
  assert.equal(await elapsed(), 150)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await elapsed(), 145)
  await page.locator('#goLive').click()
  assert.equal(await read('gameTime'), clock)
  await page.locator('#simulator').click()
  await page.locator('#view').click()
  await page.locator('#follow').selectOption({ label: 'Follow R1' })
  assert.match(await read('action'), /^R1 · /)
  await page.locator('#follow').selectOption({ label: 'Follow R3' })
  assert.match(await read('action'), /^R3 · /)
  await page.keyboard.press('Escape')
  await page.keyboard.press('h')
  assert.doesNotMatch(await read('action'), /^R3 · /)
  await page.keyboard.press('r')
  assert.equal(await seed(), current)
  assert.equal(await read('gameTime'), '0:15')
  assert.equal(await read('gridLabel'), '1414 · Passer')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('#strategy').click()
  await page.locator('#role').selectOption('defender')
  assert.equal(await read('gridLabel'), '1414 · Defender')
  assert.equal(await read('defenseLabel'), 'Opponent')
  assert.match(await read('teamPlan'), /1414 rotates from defense/)
  await page.locator('#homeDefense').selectOption('contain')
  assert.match(await read('teamPlan'), /1414 cuts off passes/)
  await page.locator('#homeDefense').selectOption('press')
  assert.match(await read('teamPlan'), /1414 defends against R1/)
  await page.locator('#defense').selectOption('contain')
  assert.match(await read('teamPlan'), /R2 challenges our passer/)
  const matchup = new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams
  assert.equal(matchup.get('homeDefense'), 'press')
  assert.equal(matchup.get('defense'), 'contain')
  assert.equal(
    new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams.get('role'),
    'defender',
  )
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.locator('#role').selectOption('cleanup')
  assert.equal(await read('gridLabel'), '1414 · Cleanup')
  await page.locator('#defense').selectOption('raid')
  assert.equal(
    new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams.get('defense'),
    'raid',
  )
  for (const [ours, rival, job, title] of [
    ['double', 'steal', 'stage', 'Stage passer'],
    ['steal', 'single', 'cycler', 'Note stealer'],
    ['single', 'double', 'defender', 'Defender'],
  ]) {
    await page.locator('#homeDefense').selectOption(ours)
    await page.locator('#defense').selectOption(rival)
    const jobs = await page
      .locator('#role option')
      .evaluateAll((options) => options.map((o) => o.value))
    assert.deepEqual(
      jobs,
      ours === 'steal' ? ['cleanup', 'cycler', 'defender'] : ['cleanup', 'passer', job],
    )
    await page.locator('#role').selectOption(job)
    assert.equal(await read('gridLabel'), '1414 · ' + title)
    assert.match(await read('teamPlan'), /1414 (passes|hunts|guards)/)
    const link = new URL(await page.locator('#repeatRun').getAttribute('href'))
    assert.equal(link.searchParams.get('role'), job)
    assert.equal(link.searchParams.get('defense'), rival)
    assert.equal(link.searchParams.get('homeDefense'), ours)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  }
  assert.equal(await page.locator('#homeDefense option[value="adaptive"]').count(), 1)
  assert.equal(await page.locator('#defense option[value="adaptive"]').count(), 0)
  await page.locator('#defense').selectOption('random')
  assert.match(await read('teamPlan'), /(Double passing|Note stealing|Single \+ defense)/)
  assert.equal(
    new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams.get('defense'),
    'random',
  )
  await page.locator('#difficulty').selectOption('overpowered')
  await page.locator('#comms').selectOption('instant')
  assert.match(await read('radioDetail'), /arrive instantly.*whole field/)
  for (const id of ['repeatRun', 'shuffleRun']) {
    const q = new URL(await page.locator('#' + id).getAttribute('href')).searchParams
    assert.equal(q.get('comms'), 'instant')
    assert.equal(q.get('difficulty'), 'overpowered')
  }
  await page.locator('#alliance').selectOption('red')
  assert.equal(await read('ourSide'), 'Red')
  assert.equal(await read('theirSide'), 'Blue')
  await page.locator('#liveMode').click()
  assert.equal(await read('intent'), 'Live at Teleop')
  assert.equal(await page.locator('#hands').isVisible(), false)
  await page.locator('#strategy').click()
  await page.locator('#trafficToggle').click()
  assert.equal(await read('intent'), 'Live · T')
  assert.equal(await read('callLog'), 'No penalties')
  assert.equal(await page.locator('#awayStat').isVisible(), false)
  assert.equal(await page.locator('#defenseRow').isVisible(), false)
  assert.equal(await page.locator('#homeDefenseRow').isVisible(), false)
  assert.equal(await page.locator('#roleRow').isVisible(), false)
  assert.equal(await page.locator('#information').isVisible(), false)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  url.search = '?seed=51&paused=1'
  await page.goto(url.href)
  await sceneReady(page)
  assert.equal(await page.locator('#homeDefense').inputValue(), 'adaptive')
  assert.equal(await page.locator('#defense').inputValue(), 'random')
  assert.equal(await read('opponentRead'), 'Starts in Teleop')
  assert.equal(await read('livePlan'), 'Double passing')
  assert.match(await read('teamPlan'), /P1 passes through the Stage/)
  // As in encoreScout.test, leave the Amp charged so the opening relay trial
  // expires even if the alliance could keep renewing successful windows.
  url.search =
    '?homeDefense=adaptive&defense=double&role=stage&timing=manual&seed=1414&speed=4&view=field'
  await page.goto(url.href)
  await sceneReady(page)
  await page.locator('#strategy').click()
  await page.waitForFunction(
    () => document.querySelector('#livePlan').textContent === 'Single + defense',
    null,
    { timeout: 90000 },
  )
  await page.keyboard.press('Space')
  assert.equal(await read('opponentRead'), 'Double passing')
  assert.equal(await read('nextPlan'), 'Single + defense')
  assert.match(await read('readDetail'), /Mark their rail passer/)
  assert.match(await read('readDetail'), /Switched at/)
  assert.match(await read('radioDetail'), /average .*ms .*lost/)
  assert.equal(await read('gridLabel'), '1414 · Defender')
  assert.match(await read('teamPlan'), /1414 guards the rail/)
  assert.equal(await page.locator('#scouting').isVisible(), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  const repeat = new URL(await page.locator('#repeatRun').getAttribute('href'))
  assert.equal(repeat.searchParams.get('homeDefense'), 'adaptive')
  assert.equal(repeat.searchParams.get('role'), 'stage')
  console.log(
    'Adaptive handoff',
    await read('opponentRead'),
    await read('livePlan'),
    await read('readDetail'),
  )
  await page.keyboard.press('r')
  assert.equal(await read('opponentRead'), 'Starts in Teleop')
  assert.equal(await read('gridLabel'), '1414 · Stage passer')
  await page.locator('#homeDefense').selectOption('double')
  assert.equal(await page.locator('#scouting').isVisible(), false)
  url.search = '?seed=930&role=cycler&homeDefense=steal&defense=double&view=field&speed=4'
  await page.goto(url.href)
  await sceneReady(page)
  assert.match(
    await read('teamPlan'),
    /P1 cycles from cleanup.*1414 hunts loose Notes.*P2 guards the rail/,
  )
  await page.waitForFunction(
    () => document.querySelector('#metrics').textContent.includes('DefenderP2'),
    null,
    { timeout: 90000 },
  )
  await page.waitForFunction(
    () =>
      /Steal Note|Relay from midfield|Carry to Speaker/.test(
        document.querySelector('#action').textContent,
      ),
    null,
    { timeout: 90000 },
  )
  assert.equal(await page.locator('#role').inputValue(), 'cycler')
  await page.locator('#strategy').click()
  await page.locator('#role').selectOption('defender')
  assert.match(await read('teamPlan'), /1414 guards the rail/)
  await page.waitForFunction(
    () =>
      document.querySelector('#metrics').textContent.includes('Defender1414') &&
      /Cut off pass|Guard Source exit/.test(document.querySelector('#action').textContent),
    null,
    { timeout: 90000 },
  )
  await page.locator('#role').selectOption('cleanup')
  assert.equal(await read('gridLabel'), '1414 · Cleanup cycler')
  assert.match(await read('teamPlan'), /1414 cycles from cleanup/)
  url.search =
    '?seed=1414&homeDefense=adaptive&defense=adaptive&difficulty=overpowered&comms=noisy&view=field&speed=4'
  await page.goto(url.href)
  await sceneReady(page)
  await page.locator('#strategy').click()
  await page.waitForFunction(
    () => document.querySelector('#radioDetail').textContent.includes('average'),
    null,
    { timeout: 90000 },
  )
  await page.keyboard.press('Space')
  assert.equal(await page.locator('#defense').inputValue(), 'random')
  assert.equal(await page.locator('#difficulty').inputValue(), 'overpowered')
  assert.match(await read('radioDetail'), /whole field/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.locator('#difficulty').scrollIntoViewIfNeeded()
  console.log('Noisy vs overpowered', await read('radioDetail'))
  if (process.env.ENCORE_SCREENSHOT) await page.screenshot({ path: process.env.ENCORE_SCREENSHOT })
  assert.deepEqual(errors, [])
  console.log('Loop, replay, pause, mobile role selection and solo controls passed')
} finally {
  await browser.close()
}
