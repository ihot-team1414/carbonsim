// A drawing, a field import, and a real pickup and throw using the Bench's file format.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { readFieldPackage } from '../../shared/game/fieldPackage'
import { loadPhysics, type Vec3 } from '../../shared/physics/rigid'
import { makePrototype, type PrototypeOptions } from '../../shared/robot/prototype'
import { Trial } from '../../shared/trial'
import { prototypeTrial } from '../../shared/trial/prototype'
import { experiment } from '../../src/bench/experiment'
import { localField } from '../../src/bench/fields'
import { invent, seasonPieces, startingDraft } from '../../src/bench/pieces'
import { describe, type Setup } from '../../src/bench/setup'
import { readTrial } from '../check-trial'
import type { cadPlan } from './export-cad'

// Author stock in the STEP writer's frame, mm with Z up. Separate rails leave
// a real opening. The rear axle carries a single swinging plywood panel.
function drawing() {
  const parts: ReturnType<typeof cadPlan>['links'][number]['parts'] = []
  function box(label: string, at: Vec3, size: Vec3) {
    parts.push({ label, role: 'collider', at, shape: { type: 'box', size, round: 0 } })
  }
  for (const side of [-1, 1]) {
    const end = side < 0 ? 'right' : 'left'
    const y = side * 325
    box('Foot ' + end, [1750, y, 12.5], [600, 80, 25])
    box('Post ' + end, [1630, y, 762.5], [50, 50, 1475])
    box('Arm ' + end, [1745, y, 1525], [280, 50, 50])
  }
  box('Sill', [1630, 0, 875], [50, 600, 50])
  box('Header', [1630, 0, 1525], [50, 600, 50])
  parts.push({
    label: 'Axle',
    role: 'collider',
    at: [1860, 0, 1510],
    rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    shape: { type: 'cylinder', diameter: 16, length: 600 },
  })
  box('Paddle', [1860, 0, 1200], [6, 560, 600])
  return {
    name: 'Practice gate',
    scope: 'REFERENCE ONLY',
    units: 'mm',
    frame: 'Z up',
    links: [{ id: 'gate', parts }],
    poses: [{ name: 'Rest', placements: { gate: {} } }],
  }
}

const ball = invent('mine-pip', { ...startingDraft('ball', 'Pip'), color: '#ff6038' })
type Design = Partial<Pick<PrototypeOptions, 'gap' | 'angle'>>

export function exampleSetup(value: unknown, design: Design = {}): Setup {
  const field = readFieldPackage(value)
  // Use the converted stock in metres. Changing the STEP traversal order
  // changes the fixture IDs, so resolve them from the part names each time.
  function stock(name: string) {
    const part = field.fixtures.find((f) => f.id.endsWith('-' + name))
    const shape = part?.parts[0].shape
    if (!part?.at || shape?.type !== 'box') throw new Error('Expected boxed stock for ' + name)
    return { id: part.id, at: part.at, half: shape.half }
  }
  const sill = stock('sill'),
    header = stock('header')
  const [x, y, z] = sill.at
  const [depth, , width] = sill.half
  const low = y + sill.half[1],
    high = header.at[1] - header.half[1]
  const paddle = stock('paddle')
  const pivot = field.fixtures.find((f) => f.id.endsWith('-axle'))?.at
  if (!pivot) throw new Error('Expected an axle centre in the drawing')
  const [t, h, w] = paddle.half
  const mass = 600 * 8 * t * h * w // 600 kg/m³ plywood
  const radius = Math.hypot(pivot[0] - paddle.at[0], pivot[1] - paddle.at[1])
  const inertia = mass * ((t * t + h * h) / 3 + radius ** 2)

  const spec = makePrototype({
    id: 'pip-1',
    name: 'Pip launcher',
    piece: ball.id,
    diameter: ball.draft.size.width / 1000,
    ...design,
  })
  const { start, run } = prototypeTrial(spec)
  const place = localField({
    ...field,
    spots: { Approach: start.robot },
    joints: [
      {
        id: paddle.id,
        type: 'hinge',
        axis: [0, 0, 1],
        pivot,
        mass,
        inertia,
        min: 0,
        max: 0.7,
        stiffness: 1.4,
        damping: 0.55,
      },
    ],
    sensors: [
      {
        id: 'gate',
        type: 'passage',
        accepts: [ball.id],
        pieceRadius: 'body',
        gates: [x - depth, x + depth].map((plane) => ({
          at: [plane, (low + high) / 2, z],
          normal: [1, 0, 0],
          across: [0, 0, 1],
          half: [width, (high - low) / 2],
        })),
      },
    ],
  })
  return {
    robot: {
      id: 'local-' + spec.id,
      spec,
      from: 'Practice',
      look: spec.appearance ?? 'shapes',
      loaded: true,
    },
    piece: ball.id,
    invented: [ball],
    place,
    sample: { mode: 'nominal', seed: 37 },
    start,
    run,
    pose: 'floor',
  }
}

// Read the actual recording. The paddle can be back on its stop at the end,
// so inspect the contact and excursion during the shot.
async function flight(recording: string, csv: string) {
  const { place, robot, invented, sample, start, run } = await readTrial(recording)
  const config = experiment(place, robot.spec, [...seasonPieces, ...invented], sample)
  const { id } = config.place.physics.fixtures!.find((f) => f.joint)!
  await loadPhysics()
  const trial = new Trial(config, start, run)
  try {
    const rows = ['step,time_s,ball_x_m,ball_y_m,ball_z_m,paddle_contact_N,paddle_deg']
    let peak = 0,
      angle = 0
    do {
      const { rotation } = trial.sample(trial.time).fixtures![id]
      // The only rotation is about +Z. The quaternion encodes half the angle.
      angle = (360 / Math.PI) * Math.atan2(rotation[2], rotation[3])
      peak = Math.max(peak, angle)
      const force = trial
        .reading(trial.time)
        .contacts.reduce(
          (sum, { other, force }) =>
            other.type === 'fixture' && other.id === id ? sum + force : sum,
          0,
        )
      rows.push([trial.step, trial.time, ...trial.pieces[0].position, force, angle].join(','))
    } while (trial.repeat())
    writeFileSync(csv, rows.join('\n') + '\n')
    return { peak, angle, scored: trial.events.some((e) => e.type === 'scored') }
  } finally {
    trial.free()
  }
}

function run(args: string[], input?: unknown) {
  const result = Bun.spawnSync(args, {
    stdin: input ? Buffer.from(JSON.stringify(input)) : undefined,
  })
  if (!result.success)
    throw new Error(result.stderr.toString().trim() || 'Failed to run ' + args[0])
  return result.stdout.toString()
}

const usage =
  'Usage: bun tools/kickoff/example.ts -o NEW_DIRECTORY [--gap METRES] [--angle DEGREES]'
async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      output: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
      gap: { type: 'string' },
      angle: { type: 'string' },
    },
  })
  if (values.help) return console.log(usage)
  if (!values.output?.trim()) throw new Error(usage)
  const out = resolve(values.output)
  if (existsSync(out) && readdirSync(out).length)
    throw new Error('Choose a new or empty output directory.')
  if (!Bun.which('uv'))
    throw new Error('Install uv to run the STEP tools. See docs/kickoff/example.md.')
  const design: Design = {}
  for (const key of ['gap', 'angle'] as const) {
    const input = values[key]
    if (input === undefined) continue
    if (!input.trim() || !Number.isFinite(Number(input)))
      throw new Error('--' + key + ' needs a number')
    design[key] = Number(input)
  }
  const reference = !Object.keys(design).length
  mkdirSync(dirname(out), { recursive: true })
  const dir = mkdtempSync(join(dirname(out), '.kickoff-'))
  const file = (name: string) => join(dir, name)
  const tool = (name: string) => join(import.meta.dir, name)
  const json = (name: string, value: unknown) =>
    writeFileSync(file(name), JSON.stringify(value, null, 2) + '\n')
  try {
    run(
      ['uv', 'run', '--no-project', '--script', tool('export-cad.py'), file('gate.step')],
      drawing(),
    )
    run([
      'uv',
      'run',
      '--no-project',
      '--python',
      '3.12',
      '--with',
      'cadquery-ocp==7.9.3.1.1',
      'python',
      tool('cad.py'),
      file('gate.step'),
      '-o',
      file('gate.field.json'),
      '--name',
      'Practice gate',
      '--bounds',
      '-1',
      '4',
      '-2',
      '2',
      '--up',
      'z',
      '--material',
      'Foot*=steel',
      '--material',
      'Axle=steel',
      '--material',
      'Paddle=plywood',
      '--moving',
      'Paddle',
    ])
    const setup = exampleSetup(await Bun.file(file('gate.field.json')).json(), design)
    const recording = describe(setup)
    json('gate.field.json', recording.place)
    json('robot.json', recording.robot)
    json('shot.bench.json', recording)
    const shot = file('shot.bench.json')
    const report = run([
      process.execPath,
      tool('../check-trial.ts'),
      shot,
      '--repeat',
      '--csv',
      file('rollers.csv'),
      ...(reference ? ['--score', 'gate'] : []),
    ])
    const { peak, angle, scored } = await flight(shot, file('flight.csv'))
    if (reference && !(peak > 0 && angle < 0.01))
      throw new Error('Expected the paddle to swing and return to its stop.')
    for (const output of ['robot.step', 'robot.FCMacro'])
      run([
        process.execPath,
        tool('export-cad.ts'),
        file('robot.json'),
        '--pose',
        'floor',
        '-o',
        file(output),
      ])
    renameSync(dir, out)
    console.log(report.trim())
    if (!scored) console.log('No score through the gate with this design.')
    console.log('Peak paddle angle', peak.toFixed(2) + '°')
    console.log(
      'Open',
      join(values.output, 'shot.bench.json'),
      'in Bench → Save and share → Open a file.',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.main)
  main().catch((error: Error) => {
    console.error(error.message)
    process.exitCode = 1
  })
