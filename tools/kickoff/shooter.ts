import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { materials, type WheelMaterialId } from '../../shared/materials'
import { checkPiece, loadPhysics } from '../../shared/physics/rigid'
import type { CalibrationReport } from '../../shared/trial/calibrate'
import {
  shooterRate,
  sweepShooter,
  type ShooterSetup,
  type ShotSweep,
} from '../../shared/trial/shooter'
import { pieces } from '../../src/2026/fuel'
import { opening, rim } from '../../src/2026/measurements'

const help = `bun tools/kickoff/shooter.ts [case.json|-] [options]
  With no file, try 2026 FUEL and a circle inscribed in the Hub at 4 m.
  --example             Print editable input JSON with any overrides applied
  --calibration FILE    Use the ball and wheel from calibrate.ts --json
  --wheel NAME          Replace wheel contact values with a catalog preset
  --speed 7,8,9         Mean wheel surface speeds in m/s
  --differential=-2,0,2 Lower minus upper tread speeds in m/s
  --angle 56,60,64      Elevations in degrees from horizontal
  --gap 0.11,0.12       Unloaded face gaps in m
  --rate 2400           Solver ticks per second
  --verify-rate         Repeat at twice the rate and require clearance at both
  --json                Emit inputs and all results as JSON
  --require-hit         Exit 1 if no setting clears the opening
  Use - for stdin. See docs/kickoff/shooter.md for assumptions and units.`

type Case = {
  setup: ShooterSetup
  sweep: ShotSweep
  calibration?: Pick<CalibrationReport, 'source' | 'fitted' | 'setup'>
}

/** The stand uses two independent four-inch tires. Changing the match robot
 * must leave this reproducible experiment unchanged. */
export function fuelExample(): Case {
  return {
    setup: {
      ball: structuredClone(pieces.fuel.spec),
      wheel: {
        radius: 0.051,
        width: 0.05,
        freeSpeed: 12,
        pull: 115,
        friction: 1.15,
        stiffness: 10_000,
      },
      height: 0.411,
      feedSpeed: 2,
      target: { at: [4, rim, 0], normal: [0, -1, 0], radius: opening },
      rate: shooterRate,
    },
    sweep: {
      speed: [7, 8, 9],
      angleDeg: [56, 60, 64],
      gap: [0.114],
      differential: [0.7],
    },
  }
}

function read(path: string) {
  return JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'))
}

function calibration(input: Case, report: CalibrationReport) {
  const { version, source, setup, ball, fitted, wheel } = report
  if (
    version !== 1 ||
    !['measured', 'synthetic'].includes(source) ||
    !Array.isArray(fitted) ||
    !fitted.every((f) => typeof f === 'string') ||
    !Object.hasOwn(materials, setup?.wheel) ||
    !materials[setup.wheel].wheel ||
    !Number.isFinite(wheel?.friction) ||
    !Number.isFinite(wheel?.stiffness)
  )
    throw new Error('Expected a version 1 calibration report with wheel contact values')
  if (!ball) throw new Error('Calibrate the ball with both --radius and --mass')
  // Keep the rig, but never silently reuse the previous ball's flight model.
  input.setup.ball = ball
  input.setup.wheel = {
    ...input.setup.wheel,
    material: setup.wheel,
    friction: wheel.friction,
    stiffness: wheel.stiffness,
  }
  input.calibration = { source, setup, fitted }
}

function numbers(text: string) {
  return text.split(',').map((word) => {
    if (!word.trim() || !Number.isFinite(Number(word))) throw new Error('Invalid number in ' + text)
    return Number(word)
  })
}

function fields(data: object, path: string, keys: string[]) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new Error('Expected an object for ' + path)
  for (const key of Object.keys(data))
    if (!keys.includes(key)) throw new Error('Unknown ' + path + ' field ' + key)
}

export async function runShooter(args: string[]) {
  const string = { type: 'string' } as const
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      example: { type: 'boolean' },
      json: { type: 'boolean' },
      'require-hit': { type: 'boolean' },
      'verify-rate': { type: 'boolean' },
      speed: string,
      angle: string,
      gap: string,
      differential: string,
      rate: string,
      wheel: string,
      calibration: string,
    },
  })
  if (values.help) return console.log(help)
  if (
    positionals.length > 1 ||
    (values.example && (values.json || values['require-hit'] || values['verify-rate']))
  )
    throw new Error(help)
  const input: Case = positionals.length ? read(positionals[0]) : fuelExample()
  fields(input, 'case', ['setup', 'sweep', 'calibration'])
  const { setup, sweep } = input
  fields(setup, 'setup', ['ball', 'wheel', 'height', 'feedSpeed', 'target', 'rate'])
  fields(setup.wheel, 'wheel', [
    'radius',
    'width',
    'freeSpeed',
    'pull',
    'material',
    'friction',
    'stiffness',
  ])
  fields(sweep, 'sweep', ['speed', 'angleDeg', 'gap', 'differential'])
  if (values.calibration !== undefined) calibration(input, read(values.calibration))
  if (values.wheel !== undefined) {
    const material = values.wheel as WheelMaterialId
    if (!Object.hasOwn(materials, material) || !materials[material].wheel)
      throw new Error('Unknown wheel material ' + material)
    const { radius, width, freeSpeed, pull } = setup.wheel
    setup.wheel = { radius, width, freeSpeed, pull, material }
    if (input.calibration)
      input.calibration.fitted = input.calibration.fitted.filter(
        (field) => !field.startsWith('wheel.'),
      )
  }
  if (values.rate !== undefined) setup.rate = Number(values.rate)
  if (values.speed !== undefined) sweep.speed = numbers(values.speed)
  if (values.angle !== undefined) sweep.angleDeg = numbers(values.angle)
  if (values.gap !== undefined) sweep.gap = numbers(values.gap)
  if (values.differential !== undefined) sweep.differential = numbers(values.differential)
  let count = 1
  for (const key of ['speed', 'angleDeg', 'gap', 'differential'] as const) {
    const axis = sweep[key]
    if (!Array.isArray(axis) || !axis.length || !axis.every(Number.isFinite))
      throw new Error('Expected a nonempty list of numbers for sweep.' + key)
    count *= axis.length
  }
  if (count > 4096) throw new Error('Limit each run to 4096 settings')
  fields(setup.ball, 'ball', [
    'body',
    'center',
    'mass',
    'inertia',
    'skin',
    'material',
    'drag',
    'magnus',
    'spinDecay',
    'rollingResistance',
    'surfaceRollingResistance',
    'surfaceRestitution',
    'plateStiffness',
    'plateTravel',
    'spinFriction',
    'supportContact',
    'axis',
  ])
  fields(setup.ball.skin, 'skin', ['stiffness', 'firm', 'relaxation'])
  const problems = checkPiece(setup.ball)
  if (problems.length) throw new Error(problems.join(', '))
  if (values.example) return console.log(JSON.stringify(input, null, 2))

  const rate = setup.rate ?? shooterRate
  if (values['verify-rate'] && rate > 4800)
    throw new Error('--verify-rate needs a base rate ≤ 4800 Hz')
  await loadPhysics()
  const results = sweepShooter(setup, sweep)
  const verification = values['verify-rate']
    ? { rate: 2 * rate, results: sweepShooter({ ...setup, rate: 2 * rate }, sweep) }
    : undefined
  let hits = 0,
    bestMargin = -Infinity
  let best: (typeof results)[number] | undefined
  for (const [i, row] of results.entries()) {
    const check = verification?.results[i] ?? row
    if (row.outcome !== 'hit' || check.outcome !== 'hit') continue
    hits++
    const margin = Math.min(row.crossing!.margin, check.crossing!.margin)
    if (margin > bestMargin) {
      bestMargin = margin
      best = row
    }
  }
  const summary = { trials: count, hits, best: best?.setting ?? null }
  if (!best && values['require-hit']) process.exitCode = 1
  if (values.json)
    return console.log(
      JSON.stringify({ version: 1, ...input, summary, results, verification }, null, 2),
    )

  console.log('Simulated shots at', rate, 'Hz. Verify against measured launches.')
  if (input.calibration)
    console.log(
      'Calibration',
      input.calibration.source,
      '· fitted',
      input.calibration.fitted.join(', '),
    )
  const { drag = 0, magnus = 0, spinDecay = 0 } = setup.ball
  console.log('Drag', drag, 'N s²/m² · Magnus slope', magnus, '· spin decay', spinDecay, '/s')
  const cell = (value?: number) => (value === undefined ? '—' : value.toFixed(3)).padStart(8)
  const labels = [
    'm/s',
    'Δ m/s',
    'angle°',
    'gap m',
    'peak N',
    'exit m/s',
    'Z rad/s',
    'cross X',
    'cross Y',
    'margin m',
  ]
  console.log(
    labels.map((key) => key.padStart(8)).join(' '),
    'outcome',
    verification ? '· margin and outcome at ' + verification.rate + ' Hz' : '',
  )
  for (const [i, row] of results.entries()) {
    const { speed, differential, angleDeg, gap } = row.setting
    const x = row.crossing?.position
    const data = [
      speed,
      differential,
      angleDeg,
      gap,
      Math.max(...row.peakLoad),
      row.exit?.speed,
      row.exit?.spin[2],
      x?.[0],
      x?.[1],
      row.crossing?.margin,
    ]
    const check = verification?.results[i]
    const extra = check ? ' · ' + cell(check.crossing?.margin) + ' ' + check.outcome : ''
    console.log(
      data.map(cell).join(' '),
      row.outcome + extra + (row === best ? ' ← most clearance' : ''),
    )
  }
  console.log(
    hits,
    'of',
    count,
    'settings cleared the opening' + (verification ? ' at both rates.' : '.'),
  )
}

if (import.meta.main)
  runShooter(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 2
  })
