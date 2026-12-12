import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, writeFileSync } from 'node:fs'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage({
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  })
  const fps = 24
  // Keep the application's own frame callback and advance its clock by exactly one video frame.
  await page.addInitScript(() => {
    const native = requestAnimationFrame.bind(window)
    let now = 1000
    window.stepClock = () => {
      now += 1000 / 24
      return new Promise((r) => native(() => native(r)))
    }
    window.requestAnimationFrame = (fn) => native(() => fn(now))
  })
  const app = pathToFileURL(resolve('output/Arm Lab.html')).href
  await page.goto(app + '?seed=1414')
  await page.locator('#loading').waitFor({ state: 'hidden' })
  mkdirSync('output/frames', { recursive: true })
  let n = 0
  const press = (k) => page.keyboard.press(k)
  const click = async (s) => {
    await page.locator(s).click()
    await page.mouse.move(8, 80)
    await page.evaluate(() => document.activeElement?.blur())
  }
  async function capture(seconds = 1 / fps, hold = false) {
    let frame
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      if (!hold || i === 0) {
        await page.evaluate(() => window.stepClock())
        frame = await page.screenshot({ type: 'jpeg', quality: 93 })
      }
      writeFileSync('output/frames/' + String(n++).padStart(4, '0') + '.jpg', frame)
      if (n % 72 === 0) console.log('Rendered', n)
    }
  }
  const read = (selector) => page.locator(selector).textContent()
  async function nextLap(expected) {
    for (let i = 0; i < fps * 28; i++) {
      if ((await page.locator('#scoreCount').getAttribute('data-scored')) === String(expected)) {
        console.log('Grid', expected, await read('#scoreCount'), 'at', n)
        return
      }
      await capture()
    }
    throw new Error('Next score did not arrive. ' + (await read('#status')))
  }
  // Start with a full, uncut lap at the simulator's normal speed.
  await capture(0.36, true)
  await nextLap(1)
  // Show the full incoming arc in Perspective, then the side grip.
  await capture(4.15)
  console.log('Picking up', await read('#status'))
  await press('i')
  await capture(1.2)
  await press('h')
  await nextLap(2)
  await press('v')
  await press('v')
  await press('v')
  await press('Backslash')
  await capture(0.55)
  await capture(1, true)
  await capture(1.9)
  await press('Backslash')
  await capture(1.4)
  await press('h')
  await capture(4.62)
  await press('y')
  await nextLap(3)
  await capture(0.4, true)
  // Replay the unassisted collision at normal speed, then slow down.
  await page.goto(app + '?assist=0&seed=0')
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await press('Backslash')
  await capture(2.44)
  await press('BracketLeft')
  await capture(1.05)
  console.log('Contact', await read('#trafficState'))
  await capture(0.66, true)
  await press('BracketRight')
  await nextLap(1)
  await capture(0.3, true)
  await click('[data-tab=kin]')
  await press('b')
  await click('#inverse')
  await capture(0.65, true)
  for (let i = 0; i < 55; i++) {
    await page.evaluate(
      (s) => {
        const el = document.querySelector('#j0')
        el.value = 1.13 + 0.65 * s
        el.dispatchEvent(new Event('input', { bubbles: true }))
      },
      (1 - Math.cos((i * Math.PI) / 54)) / 2,
    )
    await capture()
  }
  await capture(0.35, true)
  await press('b')
  await click('[data-tab=plan]')
  await click('#offsetDemo')
  await click('[data-phase]:text-is("Deploy")')
  await press('BracketLeft')
  await press('BracketLeft')
  await press('Space')
  await capture(2.38)
  await press('BracketRight')
  await press('BracketRight')
  await click('[data-tab=power]')
  await press('BracketLeft')
  await press('BracketLeft')
  await press('BracketLeft')
  for (const piece of ['cone', 'cube']) {
    await click('[data-release=' + piece + ']')
    await click('#watchExit')
    await capture(piece === 'cone' ? 3.7 : 4.3)
    console.log('Roller lab', piece, await read('#nip'))
  }
  await capture(0.55, true)
  // Show an unsuccessful feed at normal speed, then collect the same cone.
  await page.goto(pathToFileURL(resolve('output/Arm Lab.html')).href + '?seed=0&traffic=0&feed=32')
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await capture(1.2)
  console.log('Miss', await read('#status'))
  await capture(1.28)
  console.log('Recovery', await read('#status'))
  await capture(1.1)
  await press('h')
  await nextLap(1)
  await capture(0.3, true)
  console.log('Total frames', n)
} finally {
  await browser.close()
}
