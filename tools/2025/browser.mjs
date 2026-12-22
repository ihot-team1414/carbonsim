// Check the built 2025 page in Chrome: launch, playback, review, statistics,
// solo drive, the phone layout and the portable file.
//   node tools/2025/browser.mjs [screenshot folder]
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch, serve } from './capture.mjs'

const folder = process.argv[2]
if (folder) mkdirSync(folder, { recursive: true })
const site = await serve()
const browser = await launch()
try {
  const errors = []
  async function open(url, viewport = { width: 1440, height: 900 }) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.goto(url)
    return page
  }
  const ready = async (page) => {
    await page.locator('canvas.world').waitFor({ timeout: 60000 })
    await page.locator('#loading').waitFor({ state: 'hidden', timeout: 60000 })
  }
  const save = async (page, name) =>
    folder && page.screenshot({ path: join(folder, name + '.png') })
  const text = (page, selector) => page.locator(selector).textContent()
  const base = site.url + '/2025/'

  // Launch page and season links
  let page = await open(base)
  assert.equal(await page.title(), 'Atoll · Team 1414 · Reefscape 2025')
  await page.locator('.fieldBackdrop canvas').waitFor({ timeout: 60000 })
  await page.waitForTimeout(1500)
  await save(page, 'launch')
  const links = await page.locator('.seasonPicker a').evaluateAll((a) => a.map((x) => x.href))
  assert.deepEqual(links, [site.url + '/', site.url + '/2024/', base])
  await page.getByRole('button', { name: /Watch auto/ }).click()
  await page.getByRole('button', { name: /Watch match/ }).click()
  await page.waitForURL(/mode=auto/)
  await ready(page)
  await page.close()

  // Playback, scoring and review
  page = await open(base + '?seed=1&speed=4&mode=auto&loop=0')
  await ready(page)
  await page.waitForFunction(
    () => Number(document.querySelector('#countL4').textContent) >= 2,
    null,
    {
      timeout: 60000,
    },
  )
  await page.keyboard.press('Space')
  const score = Number(await text(page, '#gamePieces'))
  assert(score >= 14, 'two Auto L4 score at least 14, saw ' + score)
  await save(page, 'match')
  await page.keyboard.press('ArrowLeft')
  assert(await page.locator('body.reviewing').count(), 'left arrow opens review')
  assert(Number(await text(page, '#gamePieces')) <= score)
  await page.keyboard.press('End')
  assert.equal(await page.locator('body.reviewing').count(), 0)
  assert.equal(Number(await text(page, '#gamePieces')), score)
  await page.locator('#stats').click()
  await page.locator('#actionLog > div').first().waitFor()
  assert.match(await text(page, '#ownPoints'), /1414 points/)
  await save(page, 'statistics')
  await page.locator('[data-page=compare]').click()
  await page.locator('#breakdown').waitFor()
  await save(page, 'alliances')
  await page.locator('#simulator').click()
  for (const view of ['Field', 'Overhead', 'Chase', 'Tool', 'Intake', 'Reef', 'Barge']) {
    await page.locator('#view').click()
    await page.locator('#views').getByRole('button', { name: view, exact: true }).click()
    await page.waitForTimeout(250)
    await save(page, 'view-' + view.toLowerCase())
  }
  await page.locator('#view').click()
  await page.locator('#station').selectOption('blue-2')
  await page.waitForTimeout(300)
  await save(page, 'station')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Digit5')
  assert(await page.locator('#awayStat').isHidden(), 'traffic off removes the rival score')
  await page.close()

  // Solo drive: steer, then hand scoring to the assist
  page = await open(base + '?seed=2&traffic=0&mode=manual&view=chase')
  await ready(page)
  await page.keyboard.down('KeyS')
  await page.waitForTimeout(700)
  await page.keyboard.up('KeyS')
  assert.match(await text(page, '#action'), /Driver control/)
  await page.keyboard.down('KeyX')
  await page.waitForFunction(() => document.querySelector('#countL4').textContent === '1', null, {
    timeout: 30000,
  })
  await page.keyboard.up('KeyX')
  await save(page, 'solo')
  await page.close()

  // Phone
  page = await open(base + '?seed=3&mode=auto', { width: 390, height: 844 })
  await ready(page)
  await page.waitForTimeout(1500)
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    'no sideways scroll on a phone',
  )
  await save(page, 'phone')
  await page.close()

  // One file, no server
  const portable = resolve('output/Arm Lab 2025.html')
  if (existsSync(portable)) {
    page = await open(pathToFileURL(portable).href + '?seed=1&traffic=0&mode=auto')
    await ready(page)
    await page.waitForFunction(() => document.querySelector('#countL4').textContent === '1', null, {
      timeout: 60000,
    })
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('2025 browser checks passed')
} finally {
  await browser.close()
  site.close()
}
