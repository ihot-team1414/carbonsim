// bun tools/kickoff/stability.ts --payload 0.215 --ax=-6
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import {
  robotStability,
  type StabilityModel,
  type StabilityMotion,
  type StabilityReport,
} from '../../shared/physics/stability'
import { makePrototype } from '../../shared/robot/prototype'
import { Reader } from '../../shared/robot/reader'
import { readRobotFile } from '../robots/config'

const usage = `Usage: bun tools/kickoff/stability.ts [robot.json|robot.ts] [options]
Without a file, compare the kickoff prototype's poses with illustrative masses.
Uses the robot's balance model when present. Override it with --model
masses.json or --base X,Y,Z (fixed COM in m).
  --example         Print an editable prototype mass model and exit
  --pose NAME       Repeat to select poses. Default is all named poses.
  --payload KG      Add a piece at the pocket origin. Choose --pocket INDEX
                    (zero-based) when there is more than one pocket.
  --ax --ay --az    World acceleration components in m/s², e.g. --ax=-6
  --yaw --pitch --roll   Chassis orientation in radians
  --speed M/S       Add steady-turn acceleration at this forward speed
  --omega RAD/S     Turn rate, positive toward the right
  --alpha RAD/S²    Turn acceleration
  --grip MU         Static friction coefficient
  --json            Include edge moments, wheel forces and assumptions
  --strict          Exit 1 at a tipping edge, beyond grip or without support
See docs/kickoff/stability.md for units and the mass model.`

const example: StabilityModel = {
  base: [0, 0.18, 0],
  moving: [
    { link: 'lift', mass: 5, at: [0.18, 0.32, 0] },
    { link: 'arm', mass: 4, at: [0.33, -0.09, 0] },
  ],
}

function readModel(data: unknown): StabilityModel {
  const r = new Reader(true)
  const input = r.object(data, 'model')
  for (const key of Object.keys(input))
    if (!['base', 'moving', 'payloads', 'yawInertia'].includes(key))
      r.say(`Unknown model field ${key}`)
  function parts(key: string) {
    if (!(key in input)) return []
    return r.list(input[key], key, 400, (item, path) => {
      const p = r.object(item, path)
      return {
        link: r.name(p.link, path + '.link'),
        mass: r.number(p.mass, path + '.mass', key === 'moving' ? 0 : 1e-9),
        at: r.vector(p.at, path + '.at'),
      }
    })
  }
  const model: StabilityModel = {
    base: r.vector(input.base, 'base'),
    moving: parts('moving'),
    payloads: parts('payloads'),
  }
  if ('yawInertia' in input) model.yawInertia = r.number(input.yawInertia, 'yawInertia', 1e-9)
  if (r.problems.length) throw new RangeError(r.problems.join('\n'))
  return model
}

function numeric(value: string, name: string) {
  if (!value.trim() || !Number.isFinite(Number(value)))
    throw new RangeError(`Expected a finite number for ${name}`)
  return Number(value)
}

function format(p: StabilityReport & { pose: string }) {
  const fixed = (n: number) => n.toFixed(3)
  const loads = p.wheels.map((w) => w.normal.toFixed(1).padStart(6)).join(' ')
  const flags = [
    p.airborne && 'no contact',
    p.tipping && 'tip',
    p.slipping && 'grip exceeded',
    ...p.wheels.flatMap((w, i) => (w.unloaded ? [`${['RL', 'RR', 'FL', 'FR'][i]} unloaded`] : [])),
  ].filter(Boolean)
  const margin = p.margin === null ? '—' : `${p.edge} ${fixed(p.margin)} m`
  return `${p.pose.padEnd(12)} [${p.center.map(fixed).join(', ')}]  ${margin.padEnd(15)} ${loads}  ${p.requiredGrip?.toFixed(3) ?? '—'}  ${flags.join(', ') || 'balanced'}`
}

async function main() {
  const number = { type: 'string' } as const
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      example: { type: 'boolean' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      pose: { type: 'string', multiple: true },
      model: { type: 'string' },
      base: { type: 'string' },
      payload: number,
      pocket: number,
      ax: number,
      ay: number,
      az: number,
      yaw: number,
      pitch: number,
      roll: number,
      omega: number,
      alpha: number,
      speed: number,
      grip: number,
    },
  })
  if (values.help) return console.log(usage)
  if (values.example) {
    if (positionals.length || Object.keys(values).length > 1) throw new Error(usage)
    return console.log(JSON.stringify(example, null, 2))
  }
  if (positionals.length > 1) throw new Error(usage)
  const [file] = positionals
  const spec = file ? (await readRobotFile(file)).spec : makePrototype()
  let model: StabilityModel
  if (values.model !== undefined && values.base !== undefined)
    throw new Error('Choose either --model or --base')
  if (values.model !== undefined)
    model = readModel(JSON.parse(await readFile(values.model, 'utf8')))
  else if (values.base !== undefined)
    model = readModel({ base: values.base.split(',').map((v) => numeric(v, '--base')) })
  else if (file && spec.balance) model = { base: spec.balance.base, moving: spec.balance.moving }
  else if (file) throw new Error('Supply --model masses.json or --base X,Y,Z for your robot')
  else model = example

  if (values.payload !== undefined) {
    if (!spec.pockets.length) throw new Error('No pocket defined. Supply payloads via --model')
    if (values.pocket === undefined && spec.pockets.length !== 1)
      throw new Error('Specify one --pocket index for the payload')
    const pocket = spec.pockets[numeric(values.pocket ?? '0', '--pocket')]
    if (!pocket) throw new Error('Invalid --pocket index')
    const payload = { link: pocket.link, at: pocket.at, mass: numeric(values.payload, '--payload') }
    model = { ...model, payloads: [...(model.payloads ?? []), payload] }
  } else if (values.pocket !== undefined) throw new Error('--pocket requires --payload')

  const n = (key: keyof typeof values) => numeric(String(values[key] ?? 0), '--' + key)
  const motion: StabilityMotion = {
    yaw: n('yaw'),
    pitch: n('pitch'),
    roll: n('roll'),
    acceleration: [n('ax'), n('ay'), n('az')],
    localVelocity: [n('speed'), 0],
    omega: n('omega'),
    alpha: n('alpha'),
    grip: values.grip === undefined ? undefined : n('grip'),
  }
  const names = values.pose ?? Object.keys(spec.poses)
  if (!names.length) throw new Error('The robot has no named poses')
  const poses = names.map((pose) => ({ pose, ...robotStability(spec, pose, model, motion) }))
  const ok = poses.every((p) => p.feasible)
  const hardware = spec.drivetrain?.hardware
  const footprint = {
    wheelbase: poses[0].wheels[3].x,
    trackwidth: poses[0].wheels[3].z,
    defaultWheelbase: hardware?.wheelbase === undefined,
    squareFallback: hardware?.trackwidth === undefined,
  }
  const source =
    values.model ??
    (values.base !== undefined
      ? 'fixed COM'
      : file
        ? 'robot balance model'
        : 'illustrative prototype masses')
  const gripSource =
    values.grip !== undefined
      ? 'override'
      : spec.drivetrain?.hardware?.power
        ? 'drivetrain'
        : 'assumed'
  if (values.json)
    console.log(
      JSON.stringify({ robot: spec.id, source, model, motion, footprint, gripSource, ok, poses }),
    )
  else {
    console.log(
      `${spec.name} · ${source} · ${poses[0].mass.toFixed(3)} kg · grip ${poses[0].grip} (${gripSource})`,
    )
    console.log(
      `Wheel centers ±${footprint.wheelbase.toFixed(4)} m X${footprint.defaultWheelbase ? ' (default)' : ''}, ±${footprint.trackwidth.toFixed(4)} m Z${footprint.squareFallback ? ' (square fallback)' : ''}`,
    )
    console.log(
      'Pose         COM [X, Y, Z] m        Nearest edge     Wheel loads N (RL RR FL FR)  Required grip',
    )
    for (const p of poses) console.log(format(p))
  }
  if (values.strict && !ok) process.exitCode = 1
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  })
