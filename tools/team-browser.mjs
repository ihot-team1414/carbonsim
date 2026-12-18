// Run after bun run build. --online contacts the public PeerJS broker to
// negotiate a real data channel between two isolated browser contexts.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--disable-background-networking'],
})
const site = 'http://localhost:5187/'
const errors = []
async function tab(url, offline = false) {
  const page = await browser.newPage({ offline, viewport: { width: 1280, height: 780 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(25000)
  await page.route(site + '**', (route) => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ path: resolve('dist' + (path === '/' ? '/index.html' : path)) })
  })
  await page.addInitScript(() => {
    window.testPads = [0, 1].map((index) => ({
      index,
      id: index ? 'PS5' : 'Xbox',
      mapping: 'standard',
      connected: true,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
      axes: [0, 0, 0, 0],
    }))
    Object.defineProperty(navigator, 'getGamepads', { value: () => window.testPads })
  })
  await page.goto(url)
  return page
}
const ready = async (page) => {
  await page.locator('#crewPanel').waitFor()
  await page.locator('#loading').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('canvas.world').count(), 1)
}
const press = async (page, index, down) =>
  page.evaluate(
    ([index, down]) => {
      window.testPads[1].buttons[index].pressed = down
    },
    [index, down],
  )
const seat = (n) => '[data-seat="' + n + '"]'
const status = (p, text) =>
  p.waitForFunction((s) => document.querySelector('#crewReadout').textContent.includes(s), text)
try {
  const file = pathToFileURL(resolve('output/Arm Lab.html'))
  file.search = '?mode=team&quality=low'
  const local = await tab(file.href, true)
  await ready(local)
  assert.equal(await local.locator('#invite').isVisible(), false)
  await local.click(seat(2))
  await local.click(seat(3))
  await local.waitForFunction(() => document.querySelector('#operatorPad').value === '1')
  assert.equal(await local.inputValue('#driverPad'), '0')
  await local.click('#crewStart')
  await press(local, 2, true)
  await status(local, 'Mid node')
  await press(local, 2, false)
  await status(local, '70% drive')
  await local.evaluate(() => (window.testPads[0] = null))
  await local.waitForFunction(() => document.querySelector('#driverPad').value === '')
  assert.equal(await local.inputValue('#operatorPad'), '1')
  await local.click('#crewReset')
  await status(local, 'Stowed')
  await local.selectOption('#crewCamera', 'station')
  await local.setViewportSize({ width: 360, height: 720 })
  await local.click('#closeSeats')
  await local.click('#showSeats')
  assert.ok(await local.locator('#crewPanel').isVisible())
  await local.close()
  if (process.argv.includes('--online')) {
    const host = await tab(site + '?quality=low')
    await host.click('#teamLink')
    await ready(host)
    await host.click(seat(2))
    await host.click('#invite')
    await host.waitForSelector('#invitation:visible')
    const url = await host.inputValue('#invitation')
    assert.ok(url.startsWith(site + '?mode=team#room=carbon23-'))
    const guest = await tab(url)
    await ready(guest)
    await guest.waitForSelector(seat(3) + ':enabled')
    assert.equal(await guest.locator(seat(2)).isDisabled(), true)
    assert.equal(await guest.locator('#crewStart').isVisible(), false)
    await guest.click(seat(3))
    await host.waitForSelector(seat(3) + ':disabled')
    await host.click('#crewStart')
    await press(guest, 3, true)
    await status(host, 'High node')
    await press(guest, 3, false)
    await press(guest, 4, true)
    await status(host, 'Scored')
    await press(guest, 4, false)
    await status(guest, 'Scored')
    await host.click('#crewStart')
    await guest.waitForFunction(() => document.querySelector('#phase').textContent === 'PAUSED')
    for (const id of ['blueScore', 'redScore', 'crewClock'])
      assert.equal(await host.textContent('#' + id), await guest.textContent('#' + id))
    await guest.click('#spectate')
    await host.waitForSelector(seat(3) + ':enabled')
    await guest.click(seat(8))
    await host.waitForSelector(seat(8) + ':disabled')
    await guest.close()
    await host.waitForSelector(seat(8) + ':enabled')
  }
  assert.deepEqual(errors, [])
  console.log(
    'Drive team Chrome checks passed' +
      (process.argv.includes('--online') ? ' including the WebRTC invite' : ''),
  )
} finally {
  await browser.close()
}
