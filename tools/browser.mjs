import { sceneReady } from './scene-ready.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
mkdirSync('output/playwright', { recursive: true })
const errors = []
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const page = await browser.newPage({
  reducedMotion: 'no-preference',
  viewport: { width: 1440, height: 900 },
})
await page.addInitScript(() => Object.defineProperty(navigator, 'getGamepads', { value: () => [] }))
page.on('pageerror', (e) => {
  console.error(e)
  errors.push(e)
})
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 350))
  if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 350))
})
const snap = async (name) => {
  await page.waitForTimeout(340)
  await page.screenshot({ path: 'output/playwright/' + name + '.png' })
}
try {
  await page.goto(pathToFileURL(resolve('output/Arm Lab.html')).href + '?seed=0')
  await sceneReady(page)
  const shuffle = new URL(await page.locator('#shuffleRun').getAttribute('href'))
  assert.equal(shuffle.searchParams.has('seed'), false)
  assert.equal(shuffle.searchParams.get('mode'), 'auto')
  await snap('first')
  assert.equal(await page.locator('#loop').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Pause cycle')
  assert.equal(await page.locator('#auto').evaluate((b) => b.classList.contains('on')), true)
  if (process.argv.includes('--full')) {
    const click = (selector) => page.locator(selector).click({ timeout: 6000 })
    const scrub = async (value) =>
      page.locator('#time').evaluate((el, v) => {
        el.value = v
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, value)
    const press = (key) => page.keyboard.press(key)
    const rendered = () =>
      page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
    // Where on the slider the status first says something. Moments move with
    // every change to the traffic, a pass or a drive. What happens does not.
    const when = async (pattern, step = 2) => {
      for (let cursor = 0; cursor <= 1000; cursor += step) {
        await scrub(cursor)
        await rendered()
        if (pattern.test(await read('#status'))) return cursor
      }
      throw Error('The status never says ' + pattern)
    }
    assert.equal(await page.locator('[data-node]').count(), 27)
    await page.locator('aside').waitFor({ state: 'hidden', timeout: 2500 })
    assert.equal(await page.locator('.transport').isVisible(), false)
    assert.equal(await page.locator('.joint:visible').count(), 0)
    assert.equal(await page.locator('#xyz').isVisible(), false)
    await page.mouse.click(375, 350)
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Play cycle')
    await press('Space')
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Pause cycle')
    await press('Backslash')
    await page.locator('aside #play').waitFor({ state: 'visible' })
    assert.equal(await page.title(), 'Carbon')
    assert.equal(await page.locator('#matchSelect option').count(), 8)
    assert.equal(await page.locator('#teamSelect option').count(), 6)
    assert.equal(await page.locator('#follow option').count(), 8)
    await scrub(0)
    assert.equal(await page.locator('#trafficOn').isChecked(), true)
    assert.equal(await page.locator('#allies').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('[data-node].partner:disabled').count(), 18)
    await click('#view')
    await click('#views button:text-is("Top")')
    await scrub(450)
    await snap('crossing')
    const gap = await page.locator('#trafficState').textContent()
    assert.match(gap, /3655 · [01]\.\d+ m gap/)
    const forecast = await page.locator('#predictionState').textContent()
    assert.match(forecast, /[1-5] tracked · 1\.6 s/)
    await press('0')
    assert.equal(await page.locator('#predictionsOn').isChecked(), false)
    await page.waitForFunction(() => !document.querySelector('#predictionState').textContent)
    await snap('withoutPredictions')
    await click('#predictions')
    assert.equal(await page.locator('#predictionsOn').isChecked(), true)
    assert.equal(await page.locator('#trafficState').textContent(), gap)
    await scrub(620)
    await snap('passComplete')
    await scrub(450)
    await page.waitForFunction(
      (g) => document.querySelector('#trafficState').textContent === g,
      gap,
    )
    assert.equal(await page.locator('#predictionState').textContent(), forecast)
    await click('#view')
    await page.selectOption('#follow', '3655')
    await snap('follow3655')
    await page.selectOption('#follow', 'free')
    await scrub(565)
    await snap('fixedCam')
    await page.selectOption('#follow', 'roam')
    await snap('roaming')
    await click('#view')
    await page.selectOption('#matchSelect', '2023cmptx_sf8m1')
    await page.selectOption('#teamSelect', '148')
    assert.equal(await page.locator('#mirrored').isVisible(), true)
    assert.match(await page.locator('#matchLink').getAttribute('href'), /2023cmptx_sf8m1/)
    assert.equal(await page.locator('#follow option[value="148"]').count(), 0)
    await snap('substitute')
    await click('#view')
    await click('#trafficOn')
    assert.equal(await page.locator('#trafficNote').isVisible(), false)
    assert.equal(await page.locator('#predictionLayer').isVisible(), false)
    await press('h')
    await scrub(0)
    await press('4')
    assert.equal(await page.locator('#passage').inputValue(), 'bump')
    await scrub(530)
    await snap('bump')
    await scrub(0)
    await page.selectOption('#passage', 'station')
    await page.locator('#passage').blur()
    await scrub(580)
    await snap('onStation')
    await scrub(0)
    await page.selectOption('#passage', 'auto')
    await page.locator('#passage').blur()
    await scrub(809)
    await snap('openAuto')
    await click('#rate')
    await click('#speeds button:text-is("0.5×")')
    assert.equal(await page.locator('#rate span').textContent(), '0.5×')
    await press('b')
    await page.waitForFunction(() => document.querySelectorAll('.joint:not([hidden])').length === 3)
    await press('b')
    await click('#panelToggle')
    await page.locator('aside').waitFor({ state: 'hidden' })
    const pausedStats = await page.locator('#scoreboard b').allTextContents()
    await click('[data-tab=kin]')
    await page.locator('#forward').waitFor({ state: 'visible' })
    await rendered()
    assert.equal(await page.locator('#scoreboard').isVisible(), true)
    assert.deepEqual(await page.locator('#scoreboard b').allTextContents(), pausedStats)
    await click('[data-tab=sim]')
    await rendered()
    assert.equal(await page.locator('#scoreboard').isVisible(), true)
    assert.deepEqual(await page.locator('#scoreboard b').allTextContents(), pausedStats)
    await page.locator('aside').waitFor({ state: 'hidden' })
    await page.goto(
      pathToFileURL(resolve('output/Arm Lab.html')).href + '?mode=live&traffic=0&seed=0',
    )
    await sceneReady(page)
    await click('#view')
    await snap('viewMenu')
    assert.ok(await page.locator('.team-mark').evaluate((el) => el.complete && el.naturalWidth > 0))
    for (const panel of ['header', 'aside', '#viewMenu']) {
      const look = await page.locator(panel).evaluate((el) => {
        const style = getComputedStyle(el)
        return [style.backgroundColor, style.backdropFilter, style.backgroundImage]
      })
      const background = panel === 'header' ? 'rgba(0, 0, 0, 0)' : 'rgb(18, 18, 18)'
      assert.deepEqual(look, [background, 'none', 'none'])
    }
    assert.equal(
      await page.locator('#pickup').evaluate((el) => getComputedStyle(el).backgroundColor),
      'rgb(255, 255, 255)',
    )
    await click('#guide')
    await page.locator('dialog[open]').waitFor({ timeout: 2000 })
    await press('Escape')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'view')
    await click('#view')
    for (const [key, id] of [
      ['n', '#driveOn'],
      ['t', '#traceOn'],
    ]) {
      await press(key)
      assert.equal(await page.locator(id).isChecked(), false)
      await click(id)
      assert.equal(await page.locator(id).isChecked(), true)
    }
    await press('Escape')
    assert.equal(await page.locator('aside').isVisible(), false)
    await press('5')
    const currentGap = await page.locator('#trafficState').textContent()
    await page.waitForFunction(
      (g) => document.querySelector('#trafficState').textContent !== g,
      currentGap,
    )
    await press('5')
    await snap('unobstructed')
    await click('#panelToggle')
    assert.equal(await page.locator('aside').isVisible(), true)
    const read = (selector) => page.locator(selector).textContent()
    const score = async (n) => {
      await scrub(n === 2 ? 945 : 999)
      await press('Space')
      await page.waitForFunction(
        (n) => document.querySelector('#scoreCount').dataset.scored === String(n),
        n,
        { timeout: 7000 },
      )
      assert.equal(await page.locator('[data-node].scored:disabled').count(), n)
    }
    const ready = async () => {
      await page.locator('#pilot').waitFor({ state: 'visible', timeout: 5000 })
      assert.equal(await page.locator('dialog[open]').count(), 0)
    }
    const status = async (pattern) => {
      await page.waitForFunction(
        (regex) => new RegExp(regex).test(document.querySelector('#status').textContent),
        pattern,
        { timeout: 4000 },
      )
    }
    await press('p')
    await press('2')
    await press('ArrowLeft')
    await page.locator('#snap[aria-pressed=false]').waitFor({ timeout: 2500 })
    await press('g')
    await press('Shift+?')
    await page.locator('dialog[open]').waitFor({ timeout: 2000 })
    await snap('shortcuts')
    await press('Escape')
    await press('i')
    await snap('intakeClose')
    await press('y')
    await snap('fullGrid')
    await press('h')
    await page.keyboard.down('d')
    await page.waitForFunction(
      () => parseFloat(document.querySelector('#driveSpeed').textContent) > 0.8,
      null,
      { timeout: 8000 },
    )
    // Space works the arm by hand. The button has the robot drive there.
    await click('#pickup')
    await page.keyboard.up('d')
    await page.locator('#status').waitFor({ state: 'visible', timeout: 5000 })
    assert.match(await read('#destination'), /Mid · Right/)
    await scrub(650)
    await snap('snapScore')
    await scrub(105)
    await status('Drive|Brake')
    const atSpeed = await read('#status')
    await press('BracketLeft')
    await scrub(105)
    await page.waitForTimeout(200)
    assert.equal(await read('#status'), atSpeed)
    await press('BracketRight')
    await score(1)
    await ready()
    // The driver has the wheels while the arm is still folding.
    await page.waitForFunction(() =>
      document.querySelector('#driving').textContent.includes('Stowed'),
    )
    await click('[data-source=low]')
    await scrub(180)
    await snap('liveIntake')
    await scrub(995)
    await press('Space')
    await ready()
    assert.match(await read('#driving'), /Holding/)
    await press('r')
    await press('m')
    assert.equal(await page.locator('#loop').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Pause cycle')
    assert.equal(await read('#destination'), 'High · Right 3')
    await scrub(99)
    await snap('chute')
    await press('i')
    await scrub(200)
    await snap('conein')
    assert.match(await read('#nip'), /220 . 220 mm/)
    await press('h')
    await scrub(386)
    await snap('across')
    await click('#view')
    await click('#views button:text-is("Top")')
    await snap('arena')
    await press('h')
    await scrub(800)
    await snap('deploy')
    await score(1)
    assert.equal(await read('#destination'), 'High · Right 2')
    assert.equal(await read('#scoreCount'), '5 pts · 0 links')
    assert.equal(await read('#gamePieces'), '1')
    assert.equal(await read('#avgCycle'), '—')
    await press('i')
    await scrub(500)
    await snap('cubeGrip')
    assert.match(await read('#nip'), /Side grip 100%/)
    await press('h')
    await score(2)
    assert.match(await read('#simNote'), /5 for a new link/)
    await scrub(935)
    await snap('third')
    await score(3)
    await press('y')
    await scrub(15)
    await snap('link')
    assert.equal(await read('#scoreCount'), '20 pts · 1 link')
    assert.equal(await read('#gamePieces'), '3')
    assert.match(await read('#lastCycle'), /^\d+\.\ds$/)
    assert.match(await read('#avgCycle'), /^\d+\.\ds$/)
    await press('h')
    await scrub(130)
    await click('[data-source=high]')
    await scrub(0)
    await status('Redirect')
    await snap('redirect')
    await scrub(9)
    await click('[data-source=front]')
    await scrub(0)
    await status('Redirect')
    assert.equal(await page.locator('[data-source=front]').getAttribute('aria-pressed'), 'true')
    await click('[data-source=high]')
    await scrub(375)
    await snap('doubleShelf')
    await scrub(690)
    await click('[data-source=low]')
    await scrub(710)
    await snap('queue')
    const beforeLesson = await read('#clock')
    await click('[data-tab=kin]')
    await click('[data-tab=sim]')
    await page.waitForFunction(
      (saved) => document.querySelector('#clock').textContent === saved,
      beforeLesson,
      { timeout: 3500 },
    )
    assert.match(await read('#simNote'), /Next pickup · Cube toss · cube/)
    await score(4)
    await scrub(140)
    await status('To pickup')
    if (process.argv.includes('--grid')) {
      await press('y')
      for (let n = 5; n <= 26; n++) await score(n)
      // The last cube may be in its final rebound until the very end.
      await scrub(1000)
      await snap('complete')
      assert.equal(await read('#scoreCount'), '135 pts · 9 links')
      assert.match(await read('#gameLabel'), /^Match [2-9]\d*$/)
      assert.ok(Number(await read('#priorPieces')) > 0)
      const atCompletion = await page.locator('#scoreboard b').allTextContents()
      assert.equal(await page.locator('[data-node].scored').count(), 27)
      await scrub(700)
      await page.waitForFunction(
        () => document.querySelectorAll('[data-node].scored').length === 26,
      )
      assert.equal(await read('#scoreCount'), '128 pts · 8 links')
      await scrub(1000)
      await page.waitForFunction(
        () => document.querySelectorAll('[data-node].scored').length === 27,
      )
      assert.deepEqual(await page.locator('#scoreboard b').allTextContents(), atCompletion)
      // Stop on the first frame of the next grid. Cycling the practice
      // grid must preserve placement times, prior match and running clock.
      await page.evaluate(() => {
        document.querySelector('#play').click()
        document.querySelector('#play').click()
      })
      await page.locator('#completedGrid').waitFor({ state: 'visible' })
      assert.equal(await read('#completedGrid'), 'Grid 1 complete · 135 pts · 9 links')
      assert.equal(await read('#scoreCount'), '0 pts · 0 links')
      assert.deepEqual(await page.locator('#scoreboard b').allTextContents(), atCompletion)
      await press('h')
      await scrub(225)
    }
    assert.equal(await page.locator('[data-source=low]').getAttribute('aria-pressed'), 'true')
    await press('m')
    await ready()
    await press('r')
    await click('[data-source=front]')
    await scrub(270)
    await snap('floor')
    await click('[data-tab=plan]')
    await snap('compare')
    await click('#offsetDemo')
    await click('[data-phase]:text-is("Place")')
    await snap('offset')
    assert.match(await read('#status'), /2.0″ gap/)
    await page.locator('[data-control=back] [role=slider]').focus()
    await press('ArrowRight')
    await press('ArrowRight')
    assert.equal(await page.locator('#back').inputValue(), '3')
    await press('ArrowLeft')
    await press('ArrowLeft')
    await click('#optimize')
    await page.locator('#optimize').filter({ hasText: 'Best of 73' }).waitFor({ timeout: 6000 })
    await click('[data-tab=power]')
    await page.locator('#speedSeek').focus()
    await press('ArrowRight')
    await page.locator('#speedSeek').evaluate((s) => {
      s.value = '5.2'
      s.dispatchEvent(new Event('input'))
    })
    await snap('power')
    assert.match(await read('#clock'), /5.2s/)
    assert.match(await read('#velocity'), /m\/s/)
    const impact = (v) =>
      page.locator('#impactSeek').evaluate((el, v) => {
        el.value = v
        el.dispatchEvent(new Event('input'))
      }, v)
    await click('[data-release=cube]')
    await impact(0.175)
    await snap('bounce')
    assert.match(await read('#impactPlot'), /Scored/)
    assert.equal(await page.locator('#exitSpeed').inputValue(), '1.47')
    await click('[data-release=cone]')
    await page.locator('#exitSpeed').evaluate((el) => {
      el.value = 1.35
      el.dispatchEvent(new Event('change'))
    })
    await impact(0.23)
    await snap('releaseExperiment')
    assert.match(await read('#nip'), /Vertical speed/)
    await click('#resetPower')
    assert.equal(await page.locator('#exitSpeed').inputValue(), '1.47')
    await click('[data-tab=kin]')
    await snap('kin')
    await click('#inverse')
    await snap('inverse')
    const handle = await page.locator('#handle').boundingBox()
    assert.ok(handle)
    const before = await page.locator('#j0').inputValue()
    await page.mouse.move(handle.x + 14, handle.y + 14)
    await page.mouse.down()
    await page.mouse.move(handle.x - 74, handle.y + 44, { steps: 8 })
    await page.mouse.up()
    assert.notEqual(before, await page.locator('#j0').inputValue())
    await page.locator('#j0').evaluate((el) => {
      el.value = '2.4'
      el.dispatchEvent(new Event('input'))
    })
    assert.match(await read('#labNote'), /No solution/)
    await click('#resetLab')
    await click('[data-tab=plan]')
    await snap('plan')
    await click('[data-tab=sim]')
    await click('#defaults')
    await page.setViewportSize({ width: 1280, height: 720 })
    await snap('small')
    await click('#liveMode')
    await click('#panelToggle')
    await page.locator('aside').waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 844 })
    await snap('mobile')
    await click('#view')
    await snap('mobileMenu')
    await click('#view')
    assert.equal(await page.locator('aside').isVisible(), false)
    await click('#panelToggle')
    await snap('mobilePanel')
    assert.equal(await page.locator('aside #pilot').isVisible(), true)
    await press('m')
    await scrub(160)
    await snap('mobilePlayback')
    assert.equal(await page.locator('aside #play').isVisible(), true)
    await press('m')
    await ready()
    await press('r')
    await click('#panelToggle')
    await press('p')
    await press('i')
    await snap('mobileIntake')
    await press('y')
    await snap('mobileGrid')
    // Deliberate miss, gravity, stationary recovery and a single score.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(
      pathToFileURL(resolve('output/Arm Lab.html')).href + '?seed=0&feed=32&traffic=0',
    )
    await sceneReady(page)
    await press('Backslash')
    await scrub(975)
    await status('Missed feed')
    assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    await press('Space')
    // The cone comes to rest against the wall, with its point where no robot
    // fits. The player sends another one down.
    await status('To pickup|Approach|Redirect')
    await scrub(175)
    await snap('chuteRecovery')
    assert.equal(await read('#feedState'), 'Centered')
    await score(1)
    assert.equal(await read('#scoreCount'), '5 pts · 0 links')
    // An offset pass goes wrong. The cube stays on the carpet, right where the
    // robot can go and get it.
    await page.goto(
      pathToFileURL(resolve('output/Arm Lab.html')).href + '?mode=live&traffic=0&seed=0',
    )
    await sceneReady(page)
    await press('Backslash')
    await press('c')
    await press('7')
    assert.equal(await read('#feedState'), '32 cm')
    await click('#pickup')
    // First the robot has to turn away from the wall. The throw comes some time after.
    for (let at = 0; !/Cube in flight/.test(await read('#status')); at += 15) {
      assert.ok(at < 995, 'The player never threw the cube')
      await scrub(at)
      await rendered()
    }
    assert.doesNotMatch(await read('#simNote'), /Missed/)
    await scrub(995)
    await status('Missed feed')
    await press('Space')
    await status('Recovering cube')
    assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    await scrub(995)
    await press('Space')
    await ready()
    assert.equal(await read('#driving'), 'Holding cube')
    // Raise the arm by hand and let go in the open. The cube falls, scores
    // nothing and stays available through a change of source.
    const driving = (text) =>
      page.waitForFunction(
        (text) => document.querySelector('#driving').textContent === text,
        text,
        { timeout: 5000 },
      )
    assert.equal(await page.locator('#findPiece').isVisible(), false)
    // The robot stands beside the rail. From higher up the cube can go over it,
    // and then it is out of the match.
    await press('1')
    await press('Space')
    await page.waitForTimeout(900)
    await snap('raisedByHand')
    await press('Space')
    await driving('Ready to intake')
    await page.locator('#findPiece').waitFor({ state: 'visible' })
    await snap('droppedByHand')
    assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    await press('c')
    await press('8')
    await status('Recovering cube')
    await scrub(995)
    await press('Space')
    await ready()
    assert.equal(await read('#driving'), 'Holding cube')
    assert.equal(await page.locator('#findPiece').isVisible(), false)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    // Inspect the incoming ballistics, final pickup and bumper drill independently.
    const lesson = pathToFileURL(resolve('output/Arm Lab.html')).href
    await page.goto(lesson + '?start=toss&traffic=0&seed=0')
    await sceneReady(page)
    await scrub(200)
    await status('Cube in flight')
    await snap('cubeFlight')
    await scrub(280)
    await status('Cube bouncing')
    await snap('cubeBounce')
    await scrub(400)
    await snap('cubeCollect')
    await press('Backslash')
    await score(1)
    assert.equal(await read('#scoreCount'), '5 pts · 0 links')
    await page.goto(lesson + '?assist=0&seed=0&t=2.25&speed=0.25')
    await sceneReady(page)
    await press('Backslash')
    assert.equal(await read('#rate span'), '0.25×')
    assert.ok(parseFloat(await read('#clock b')) >= 2.2)
    assert.equal(
      new URL(await page.locator('#repeatRun').getAttribute('href')).searchParams.get('t'),
      '2.25',
    )
    assert.equal(
      new URL(await page.locator('#shuffleRun').getAttribute('href')).searchParams.has('t'),
      false,
    )
    // Find the first impact on the slider. Its time moves with every change to
    // the pass or the drive before it.
    const seconds = Number((await read('#clock span')).match(/[\d.]+/)[0])
    const armAt = async (ms) => {
      await scrub(Math.round(ms / seconds))
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      return page
        .locator('.metric')
        .evaluateAll((nodes) => nodes.map((node) => parseFloat(node.textContent)))
    }
    let hit = 2300
    do await armAt((hit += 20))
    while (hit < 4000 && !/impact/.test(await read('#trafficState')))
    assert.ok(hit < 4000, 'nothing hit the robot')
    const beforeHit = await armAt(hit - 100)
    const swing = []
    for (let ms = hit; ms < hit + 260; ms += 20) swing.push(await armAt(ms))
    // The shoulder and elbow give way, then swing past where they were.
    const peak = swing.reduce((best, now, i) => (now[0] > swing[best][0] ? i : best), 0)
    assert.ok(swing[peak][0] - beforeHit[0] > 1)
    assert.ok(Math.min(...swing.map((joints) => joints[1])) - beforeHit[1] < -0.8)
    assert.ok(swing.slice(peak).some(([a, b]) => a < beforeHit[0] - 0.5 && b > beforeHit[1] + 0.3))
    assert.deepEqual(await armAt(hit + 20 * peak), swing[peak])
    await scrub(Math.round((hit + 30) / seconds))
    await page.waitForFunction(
      () => /3655 · .+ impact/.test(document.querySelector('#trafficState').textContent),
      null,
      { timeout: 3000 },
    )
    await snap('contact')
    // Changing assist at the hit retains the measured speed, arm travel
    // and collision. A change at the end keeps the entire played tape.
    const atImpact = async () => [
      await read('#clock b'),
      await read('#trafficState'),
      (await read('#status')).split('·').at(-1),
      ...(await page.locator('.metric').allTextContents()),
    ]
    const impactState = await atImpact()
    await press('9')
    await page.waitForFunction(
      (old) => !document.querySelector('#clock span').textContent.includes(old),
      seconds.toFixed(1),
    )
    assert.deepEqual(await atImpact(), impactState)
    const hitPosition = await page.locator('#time').inputValue()
    await scrub(1000)
    await status('Stowed')
    const playedDuration = Number((await read('#clock span')).match(/[\d.]+/)[0])
    await press('9')
    await page.waitForFunction(
      (end) => document.querySelector('#clock b').textContent === end,
      playedDuration.toFixed(1) + 's',
    )
    await scrub(hitPosition)
    await page.waitForFunction(
      (hit) => document.querySelector('#trafficState').textContent === hit,
      impactState[1],
    )
    assert.deepEqual(await atImpact(), impactState)
    await scrub(0)
    await press('9')
    assert.equal(await page.locator('#assist').getAttribute('aria-pressed'), 'true')
    await scrub(430)
    await page.waitForFunction(() =>
      /m gap/.test(document.querySelector('#trafficState').textContent),
    )
    // A blocked high pole changes the chosen column only when the
    // driver commits. The grid, HUD and score all follow the scrub clock.
    await page.goto(lesson + '?seed=16&view=top&t=3.1&speed=0.25')
    await sceneReady(page)
    await press('Backslash')
    const deliverySeconds = Number((await read('#clock span')).match(/[\d.]+/)[0])
    await scrub(Math.round(3100 / deliverySeconds))
    await page.waitForFunction(
      () => document.querySelector('#destination').textContent === 'High · Right 3',
    )
    assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    await snap('beforeReroute')
    // Find the moment it changes its mind, which moves with the traffic.
    let reroute = 3100
    do {
      await scrub(Math.round((reroute += 100) / deliverySeconds))
      await rendered()
    } while (reroute < 7000 && !/Traffic reroute/.test(await read('#simNote')))
    await status('New target.*High.*Right 1')
    assert.equal(await read('#destination'), 'High · Right 1')
    assert.match(await read('#simNote'), /Traffic reroute/)
    assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    await snap('afterReroute')
    await scrub(Math.round(3100 / deliverySeconds))
    await page.waitForFunction(
      () => document.querySelector('#destination').textContent === 'High · Right 3',
    )
    assert.doesNotMatch(await read('#simNote'), /Traffic reroute/)
    // Selecting the visible target pins it even if Auto had already
    // prepared a different bay for a later point on the scrub clock.
    // A drive that several commands share has one label.
    const labels = await page.locator('#captions button').allTextContents()
    assert.ok(labels.includes('Drive') && labels.every((name, i) => name !== labels[i - 1]))
    await click('[data-node][data-id="8"]')
    await scrub(880)
    assert.equal(await read('#destination'), 'High · Right 3')
    assert.doesNotMatch(await read('#simNote'), /Traffic reroute/)
    // SF8 team 125 strikes the cube out of camera range. Even once an image shows
    // the empty spot, the player may just be waiting. So the robot keeps coming,
    // and gives up when it is close and still sees nothing.
    await page.goto(lesson + '?start=toss&seed=37&match=2023cmptx_sf8m1')
    await sceneReady(page)
    await press('Backslash')
    const thrownAt = await when(/^Cube in flight/)
    const bouncesAt = await when(/^Cube bouncing/)
    const redirectAt = await when(/^Redirect/)
    const missingPass = async () => {
      const at = async (cursor) => {
        await scrub(cursor)
        await rendered()
        return read('#status')
      }
      const speed = (text) => parseFloat(text.split('·').at(-1))
      const struck = await at(bouncesAt)
      assert.match(struck, /^Cube bouncing/)
      const coming = await at(redirectAt - 2)
      assert.doesNotMatch(coming, /deflected|Missed/)
      const after = await at(redirectAt)
      assert.match(after, /^Redirect.*m to pickup/)
      const braking = await at(redirectAt + 50)
      assert.ok(speed(braking) < speed(after) && speed(after) < speed(coming))
      return [struck, coming, after, braking]
    }
    const missing = await missingPass()
    await scrub(thrownAt)
    await status('Cube in flight')
    assert.deepEqual(await missingPass(), missing)
    // An edit while rewound must not plan for the hit from the old run.
    await scrub(0)
    await status('To pickup.*m to pickup')
    const tossStart = await read('#status')
    for (const lane of ['clear', 'auto'])
      await page.locator('#passage').selectOption(lane, { force: true })
    await rendered()
    assert.equal(await read('#status'), tossStart)
    assert.deepEqual(await missingPass(), missing)
    // That one gets away. The player throws another.
    await scrub(999)
    await press('Space')
    await status('Cube in flight')
    assert.equal(await read('#gamePieces'), '0')
    assert.equal(await page.locator('[data-source=low]').getAttribute('aria-pressed'), 'true')
    // Here the robot sees the cube deflected, and follows where it went.
    await page.goto(lesson + '?start=toss&seed=1414&match=2023cmptx_sf8m1')
    await sceneReady(page)
    await press('Backslash')
    await rendered()
    const passSeconds = Number((await read('#clock span')).match(/[\d.]+/)[0])
    assert.ok(passSeconds > 3.22)
    const noticed = await when(/^Cube deflected/, 1)
    const trackingCursor = Math.round(3220 / passSeconds)
    const visiblePass = async () => {
      await scrub(noticed - 1)
      await rendered()
      const prior = await read('#status')
      assert.doesNotMatch(prior, /Cube deflected|Tracking throw/)
      await scrub(noticed)
      await rendered()
      const seen = await read('#status')
      assert.match(seen, /Cube deflected.*Tracking throw/)
      await scrub(trackingCursor)
      await rendered()
      const tracked = await read('#status')
      assert.match(tracked, /Cube deflected.*Tracking throw/)
      return [prior, seen, tracked]
    }
    const deflected = await visiblePass()
    await snap('deflected')
    assert.deepEqual(await visiblePass(), deflected)
    await page.goto(lesson + '?start=toss&traffic=0&seed=1414')
    await sceneReady(page)
    await press('Backslash')
    await click('#intakeLab summary')
    assert.equal(await read('#repeatRun'), 'Replay seed 1414')
    // With nobody else about, the pass goes as the robot expects. It never has to
    // chase it.
    for (const [cursor, state] of [
      [60, 'Cube in flight'],
      [170, 'Cube bouncing'],
      [25, 'm to pickup'],
    ]) {
      await scrub(cursor)
      await status(state)
      assert.doesNotMatch(await read('#status'), /Tracking throw/)
      await snap('trackLaunch' + cursor)
    }
    await scrub(308)
    await snap('variedToss')
    const original = await read('#status')
    await click('#repeatRun')
    await sceneReady(page)
    await scrub(308)
    await page.waitForFunction(
      (text) => document.querySelector('#status').textContent === text,
      original,
    )
    // Use a fixed recorded lineup and keep playback paused between
    // commands. A fully scrubbed stow runs longer than an early launch.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // A deflected pass stays in bounds. Take over at the paused end or
    // one frame before the abort. Either way the cube remains available.
    for (const cursor of [1000, 999]) {
      await page.goto(lesson + '?quality=low&start=toss&seed=16&match=2023cmptx_sf8m1')
      await sceneReady(page)
      await press('Backslash')
      await scrub(cursor)
      await click('#liveMode')
      await ready()
      await rendered()
      assert.ok(await page.locator('#findPiece').isVisible())
      assert.equal(await read('#driving'), 'Ready to intake')
      assert.equal(await read('#gamePieces'), '0')
    }
    // This SF10 reach ends before the empty arm finishes folding. A field
    // edit must not revive the old pickup or award it a phantom score.
    const emptyFold = async () => {
      await page.goto(lesson + '?quality=low&start=toss&seed=1&match=2023cmptx_sf10m1')
      await sceneReady(page)
      await press('Backslash')
      await scrub(1000)
      await page.evaluate(() => {
        // Pause the short fold before the next animation frame.
        document.querySelector('#liveMode').click()
        document.querySelector('#reset').click()
      })
    }
    await emptyFold()
    await press('5')
    await scrub(350)
    await press('5')
    await press('7')
    assert.equal(await read('#feedState'), 'Next · 32 cm')
    await press('7')
    assert.equal(await read('#feedState'), 'Next · Centered')
    for (const cursor of [700, 1000, 0, 1000]) {
      await scrub(cursor)
      await rendered()
      assert.equal(await read('#gamePieces'), '0')
      assert.equal(await read('#scoreCount'), '0 pts · 0 links')
    }
    await press('Space')
    await ready()
    await rendered()
    assert.equal(await read('#driving'), 'Ready to intake')
    assert.ok(await page.locator('#findPiece').isVisible())
    assert.equal(await read('#gamePieces'), '0')
    // Revalidate a reserved column when the lineup returns. A legal
    // replacement and its offset must survive edits during the Live stop.
    await emptyFold()
    await press('5')
    await click('[data-id="1"]')
    assert.equal(await read('#destination'), 'High · Left 2')
    await press('5')
    assert.equal(await read('#destination'), 'High · Right 2')
    assert.equal(await page.locator('[data-id="1"]').isDisabled(), true)
    await scrub(350)
    await click('[data-id="16"]')
    assert.equal(await read('#destination'), 'Mid · Right 2')
    await scrub(1000)
    const braking = await page.evaluate(() => {
      // Edit in the same task so even a slow frame cannot finish braking first.
      document.querySelector('#play').click()
      const live = !document.querySelector('#pilot').hidden
      document.querySelector('#trafficToggle').click()
      const offset = document.querySelector('#feedOffset')
      offset.value = '-13'
      offset.dispatchEvent(new Event('change', { bubbles: true }))
      return live
    })
    assert.ok(braking)
    await page.waitForFunction(() => document.querySelector('#pilot').hidden)
    await scrub(0)
    await rendered()
    assert.equal(await read('#destination'), 'Mid · Right 2')
    assert.equal(await read('#feedState'), '-13 cm')
    assert.equal(await read('#gamePieces'), '0')
    assert.equal(await page.locator('dialog[open]').count(), 0)
    const sf12 = lesson + '?quality=low&seed=1414&match=2023cmptx_sf12m1&replace=2075'
    await page.goto(sf12)
    await sceneReady(page)
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Play cycle')
    assert.ok(await page.locator('#scoreboard').isVisible())
    assert.equal(await page.locator('#graph svg').count(), 0)
    await press('Backslash')
    await press('y')
    const board = async () => {
      await rendered()
      const state = await page.evaluate(() => {
        const nodes = [...document.querySelectorAll('[data-node]')]
        const text = (id) => document.getElementById(id).textContent
        return {
          owners: nodes.map((node) => Number(node.dataset.owner)),
          scores: nodes.map((node) => Number(node.dataset.scoredBy) || 0),
          disabled: nodes.map((node) => node.disabled),
          active: nodes.findIndex((node) => node.classList.contains('on')),
          stats: [...document.querySelectorAll('#scoreboard b')].map((b) => b.textContent),
          label: text('gridLabel'),
          total: text('gridPoints'),
          sidebar: text('scoreCount'),
        }
      })
      assert.equal(state.total, state.sidebar)
      assert.equal(state.owners[state.active], 1414)
      for (const [id, team] of state.scores.entries()) {
        const owner = [4607, 973, 1414][Math.floor((id % 9) / 3)]
        assert.equal(state.owners[id], owner)
        if (team) assert.equal(team, owner)
        assert.equal(state.disabled[id], !!team || owner !== 1414)
      }
      if (state.label === 'Alliance grid 1' && (await read('#gameLabel')) === 'Match 1')
        assert.equal(Number(state.stats[1]), state.scores.filter((n) => n === 1414).length)
      return state
    }
    const step = async () => {
      await page.evaluate(() => {
        const play = document.querySelector('#play')
        play.click()
        play.click()
      })
      return board()
    }
    assert.deepEqual(await page.locator('#columnOwners b').allTextContents(), [
      '4607',
      '973',
      '1414',
    ])
    let start = await board()
    await page.locator('[data-id="4"]').dispatchEvent('click')
    assert.deepEqual(await board(), start)
    let inferred = false,
      rolled = false
    const fullGrid = process.argv.includes('--grid')
    for (let i = 0; i < 16 && !rolled && (fullGrid || !inferred); i++) {
      await scrub(1000)
      const end = await board()
      if (!inferred && end.scores.some((team) => team && team !== 1414)) {
        inferred = true
        await snap('inferred')
        await scrub(0)
        assert.deepEqual(await board(), start)
        await scrub(1000)
        assert.deepEqual(await board(), end)
      }
      if (i === 0) {
        // A hidden panel must not resample an entire trajectory at the
        // handoff. Opening it must show the new command and seek cursor.
        // React can retain the same SVG across plans. Compare the samples
        // the driver sees so a stale curve still fails this check.
        const curves = () =>
          page
            .locator('#graph polyline')
            .evaluateAll((lines) => lines.map((line) => line.getAttribute('points')))
        const prior = await curves()
        assert.equal(prior.length, 3)
        await press('Backslash')
        start = await step()
        assert.ok(await page.locator('#scoreboard').isVisible())
        assert.deepEqual(await curves(), prior)
        await press('Backslash')
        await rendered()
        assert.notDeepEqual(await curves(), prior)
        assert.equal(await page.locator('#graph polyline').count(), 3)
        assert.equal(await page.locator('#playhead').getAttribute('transform'), 'translate(31,0)')
      } else start = await step()
      if (start.label !== end.label) {
        rolled = true
        assert.equal(end.scores.filter((n) => n === 1414).length, 9)
        assert.equal(start.total, '0 pts · 0 links')
        assert.equal(start.label, 'Alliance grid 2')
        assert.equal(await read('#completedGrid'), 'Grid 1 complete · ' + end.total)
        assert.deepEqual(start.stats, end.stats)
        await press('Shift+r')
        await scrub(1000)
        assert.deepEqual(await board(), end)
        assert.deepEqual(await step(), start)
      }
    }
    assert.ok(inferred)
    if (fullGrid) assert.ok(rolled)
    await click('#defaults')
    assert.equal((await board()).stats[1], '0')
    assert.equal(await read('#gameTime'), '2:15')
    assert.ok(await page.locator('#previousCycle').isDisabled())
    await click('#allies')
    assert.equal(await page.locator('[data-node]:enabled').count(), 27)
    await scrub(500)
    await click('#allies')
    assert.match(await read('#agreementNote'), /after this attempt/)
    assert.equal(await page.locator('[data-node][data-owner]').count(), 0)
    await scrub(1000)
    await step()
    // The roster belongs to the replay underneath the cursor. The active
    // delivery still owns its original section after a recording change.
    const roster = () => page.locator('#teamPlays b').allTextContents()
    const originalRoster = await roster()
    assert.deepEqual(originalRoster, ['973', '4607'])
    await scrub(350)
    await page.locator('#teamSelect').selectOption('973', { force: true })
    await rendered()
    const replacementRoster = await roster()
    assert.deepEqual(replacementRoster, ['2075', '4607'])
    for (const pos of [0, 1000, 0, 1000]) {
      await scrub(pos)
      await rendered()
      assert.deepEqual(await roster(), pos ? replacementRoster : originalRoster)
      assert.deepEqual(await page.locator('#columnOwners b').allTextContents(), [
        '4607',
        '973',
        '1414',
      ])
    }
    await page.goto(sf12 + '&mode=live')
    await sceneReady(page)
    await press('Backslash')
    await press('y')
    await rendered()
    const beforeForeign = await read('#destination')
    await page.locator('[data-id="4"]').dispatchEvent('click')
    assert.equal(await read('#destination'), beforeForeign)
    // At 1440 x 900 the center high shelf is under this point in Grid
    // view. Confirm the ring responds before testing its reservation.
    const canvas = page.locator('canvas.world')
    const hoverShelf = async () => {
      await page.mouse.move(529, 332)
      return canvas.evaluate((el) => el.style.cursor)
    }
    await click('#allies')
    await rendered()
    assert.equal(await hoverShelf(), 'pointer')
    await click('#allies')
    await rendered()
    assert.notEqual(await hoverShelf(), 'pointer')
    await page.mouse.click(529, 332)
    await rendered()
    assert.equal(await read('#destination'), beforeForeign)
    for (let i = 0; i < 5; i++) await press('ArrowLeft')
    assert.match(await read('#destination'), /Right/)
    assert.ok(await page.locator('#pilot').isVisible())
    await snap('reservedLive')
    if (fullGrid) {
      // Start without assignments. Leave just one high pole open on the
      // right, then enable the SF12 agreement at two different handoffs.
      await page.goto(
        lesson + '?quality=low&seed=0&mode=live&match=2023cmptx_sf12m1&replace=2075&traffic=0',
      )
      await sceneReady(page)
      await press('Backslash')
      for (const node of [6, 7, 15, 16, 17, 24, 25, 26]) {
        const piece = node < 18 && node % 3 === 1 ? 'cube' : 'cone'
        await click('[data-piece="' + piece + '"]')
        await click('#preload')
        await click('[data-id="' + node + '"]')
        // It sets off once the wheels have closed on the piece.
        await page.locator('#pilot').waitFor({ state: 'hidden', timeout: 5000 })
        await scrub(999)
        await press('Space')
        await ready()
        assert.equal(
          await page.locator('[data-id="' + node + '"]').getAttribute('data-scored-by'),
          '1414',
        )
      }
      assert.equal(await read('#gridPoints'), '35 pts · 2 links')
      await click('[data-piece="cube"]')
      await click('#preload')
      await click('#trafficToggle')
      await click('#auto')
      for (const k of ['Space', 'c', 'x']) await press(k)
      await ready()
      assert.equal(await read('#destination'), 'No open target')
      assert.equal(await read('#driving'), 'Holding cube')
      assert.ok(await page.locator('#pickup').isDisabled())
      assert.equal(await page.locator('[data-node]:enabled').count(), 0)
      await click('#preload')
      await click('#trafficToggle')
      await click('[data-piece="cone"]')
      await click('#preload')
      await click('[data-row="0"]')
      await rendered()
      assert.equal(await read('#destination'), 'High · Right 3')
      await click('#auto')
      await page.waitForFunction(() => !document.querySelector('#previousCycle').disabled)
      await press('r')
      await rendered()
      // The next drive can start before the piece settles. A reservation
      // alone cannot complete a grid or add to the personal tally.
      await click('#trafficToggle')
      for (const pos of [0, 1000, 0, 1000]) {
        await scrub(pos)
        await rendered()
        assert.ok(await page.locator('#completedGrid').isHidden())
        assert.equal(await read('#gamePieces'), pos ? '9' : '8')
        assert.equal(await read('#gridPoints'), pos ? '45 pts · 3 links' : '35 pts · 2 links')
      }
      const atRest = await page.locator('#scoreboard b').allTextContents()
      const fresh = await step()
      assert.equal(await read('#completedGrid'), 'Grid 1 complete · 45 pts · 3 links')
      assert.equal(fresh.total, '0 pts · 0 links')
      assert.deepEqual(fresh.stats, atRest)
      await press('Shift+r')
      await rendered()
      assert.equal(await read('#gamePieces'), '8')
      assert.equal(await read('#gridPoints'), '35 pts · 2 links')
    }
  }
  // Serve the Vite output from an intercepted subdirectory request to
  // check relative URLs without opening a listening port.
  await page.route('https://classroom.test/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (!pathname.startsWith('/lesson/')) return route.abort()
    const file = pathname.slice(8) || 'index.html'
    await route.fulfill({ path: resolve('dist', file) })
  })
  await page.goto('https://classroom.test/lesson/')
  await page.locator('.modeList button').filter({ hasText: 'Watch auto' }).click()
  await page.locator('.primaryPlay').click()
  await sceneReady(page)
  assert.equal(await page.locator('canvas.world').count(), 1)
  if (process.argv.includes('--full')) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.reload()
    await sceneReady(page)
    assert.equal(await page.locator('#auto').evaluate((b) => b.classList.contains('on')), true)
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Play cycle')
    await page.keyboard.press('Space')
    assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Pause cycle')
  }
  assert.deepEqual(errors, [])
  console.log('Chrome smoke test passed for the portable HTML and the static build.')
} finally {
  await browser.close()
}
