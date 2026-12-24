// Start a new season: a robot that drives in the browser, a rolling chassis in CAD, and the checks around them.
//
//   bun tools/setup/new-season.ts 2027 "GAME NAME"
//
// Blank files come from tools/setup/season. The parts kit and the CAD checks are copied from the latest finished
// season, so improvements made there carry forward. Nothing that exists is overwritten.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const LATEST = '2025'
const CARRIED = [
  'base',
  'cots',
  'export',
  'gears',
  'kit',
  'loose',
  'solids',
  'step2glb',
  'supports',
  'verify_step',
]

const [year, game] = process.argv.slice(2)
const root = join(import.meta.dir, '../..')
if (!/^20\d\d$/.test(year ?? '') || !game) {
  console.error('Usage: bun tools/setup/new-season.ts 2027 "GAME NAME"')
  process.exit(1)
}
if (/["\\<>&]/.test(game)) {
  console.error('Keep quotes, slashes, & and angle brackets out of the game name.')
  process.exit(1)
}
const taken = [`tools/${year}`, `src/${year}`, year, `docs/${year}`].filter((p) =>
  existsSync(join(root, p)),
)
if (taken.length) {
  console.error(`${year} already exists: ${taken.join(', ')}. Nothing was changed.`)
  process.exit(1)
}

const fill = (s: string) => s.replaceAll('__YEAR__', year).replaceAll('__GAME__', game)
const made: string[] = []
function put(to: string, text: string) {
  const path = join(root, to)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  made.push(to)
}
function copy(from: string, skip: RegExp) {
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const to = relative(from, path)
      if (skip.test(to)) continue
      if (statSync(path).isDirectory()) walk(path)
      else put(fill(to), fill(readFileSync(path, 'utf8')))
    }
  }
  walk(from)
}

const none = /(^|\/)(\.DS_Store|__pycache__)/
copy(join(import.meta.dir, 'season/files'), none)
copy(join(import.meta.dir, 'season/web'), none)
for (const name of CARRIED) {
  const text = readFileSync(join(root, `tools/${LATEST}/cad/${name}.py`), 'utf8')
  put(
    `tools/${year}/cad/${name}.py`,
    // Bought parts stay where setup.sh puts them, so both seasons read one copy.
    text
      .replaceAll(`tools/${LATEST}`, `tools/${year}`)
      .replaceAll(`output/${LATEST}/cots`, 'KEEP_COTS')
      .replaceAll(`output/${LATEST}`, `output/${year}`)
      .replaceAll('KEEP_COTS', `output/${LATEST}/cots`)
      .replace('from clash import pose_transforms', 'from pose import pose_transforms'),
  )
}
console.log(`${game} ${year}: ${made.length} files.

  bun run dev                                   then open /${year}/ and drive
  cd tools/${year}/cad && ../../../.venv/bin/python robot.py     build the CAD
  docs/${year}/start.md                         what to do next, in order`)
