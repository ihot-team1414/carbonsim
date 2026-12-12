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
  await page.goto(pathToFileURL(resolve('output/Arm Lab.html')).href)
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
  await press('v')
  await press('v')
  await press('v')
  await press('Backslash')
  await capture(.46)
  await capture(1,true)
  await capture(1.36)
  await press('Backslash')
  await capture(2.4)
  await press('i')
  await capture(1.4)
  await press('h')
  await capture(4.43)
  await press('5')
  await press('i')
  await nextLap(2)
  await press('h')
  await press('v')
  await press('v')
  await press('v')
  await capture(3.75)
  await press('i')
  await capture(1.78)
  await press('h')
  await capture(3.6)
  await press('y')
  await nextLap(3)
  await press('Backslash')
  await capture(.44)
  await capture(1, true)
  await press('h')
  await capture(1.22)
  await click('[data-source=high]')
  await capture(3.55)
  await press('i')
  await capture(1.77)
  await press('h')
  await capture(1.35)
  await click('[data-source=low]')
  console.log('Replanned', await read('#simNote'))
  for (let j = 0; j < 180; j++) {
    if ((await read('#status')).startsWith('Stow')) break
    await capture()
  }
  await press('m')
  await nextLap(4)
  await capture(0.3, true)
  await page.keyboard.down('a')
  await capture(0.625)
  await page.keyboard.up('a')
  await capture(0.75)
  console.log('On deck', await read('#driving'))
  await page.keyboard.down('Shift')
  await page.keyboard.down('d')
  await capture(0.42)
  await page.keyboard.up('d')
  await page.keyboard.up('Shift')
  await capture(0.25)
  console.log('Balance', await read('#driving'))
  await capture(0.8, true)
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
  for (const piece of ['cone','cube']) {
    await click('[data-release='+piece+']')
    await click('#watchExit')
    await capture(piece==='cone'?3.7:4.3)
    console.log('Roller lab',piece,await read('#nip'))
  }
  await capture(0.55, true)
  // Show an unsuccessful feed at normal speed, then collect the same cone.
  await page.goto(pathToFileURL(resolve('output/Arm Lab.html')).href + '?traffic=0&feed=32')
  await page.locator('#loading').waitFor({ state: 'hidden' })
  await capture(1.2)
  console.log('Miss',await read('#status'))
  await capture(1.28)
  console.log('Recovery',await read('#status'))
  await capture(1.1)
  await press('h')
  await nextLap(1)
  await capture(.3,true)
  console.log('Total frames', n)
} finally {
  await browser.close()
}
