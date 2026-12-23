// Plays the runtime check from a single HTML file opened off the disk, the way
// tools/portable.mjs builds the offline games. Run with `bun run test:physics-offline`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'

const folder = mkdtempSync(join(tmpdir(), 'rigid-portable-'))
const bundle = async (define) => {
  const { output } = await build({
    configFile: false,
    publicDir: false,
    base: './',
    logLevel: 'error',
    define,
    build: {
      write: false,
      rollupOptions: { input: 'tests/rigid/match.ts', output: { codeSplitting: false } },
    },
  })
  if (output.length !== 1) throw new Error('The engine asked for a second file')
  return output[0].code
}
const code = await bundle({ PRINT_RESULT: 'true' })
const file = join(folder, 'match.html')
writeFileSync(
  file,
  '<!doctype html><title>running</title><script type="module">' +
    code.replaceAll('</script', '<\\/script') +
    '</script>',
)
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const problems = []
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => {
    if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) problems.push(r.url())
  })
  await page.goto(pathToFileURL(file).href)
  await page.waitForFunction(() => document.title.startsWith('{'), undefined, { timeout: 120000 })
  if (problems.length) throw new Error(problems.join('\n'))
  console.log(await page.title())
  console.log(`Single file, ${(code.length / 1e6).toFixed(2)} MB of script, no requests`)
} finally {
  await browser.close()
  rmSync(folder, { recursive: true })
}
