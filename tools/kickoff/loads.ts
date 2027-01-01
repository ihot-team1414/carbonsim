import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { loadPhysics, mechanismOf } from '../../shared/physics/rigid'
import { readRobotSpec, type RobotSpec } from '../../shared/robot'
import {
  contactLoads,
  jointLoadTrace,
  recordedJointLoadTrace,
  type JointLoadFrame,
  type JointLoadModel,
} from '../../shared/robot/jointLoads'
import { makePrototype } from '../../shared/robot/prototype'
import { Trial } from '../../shared/trial'
import { pieces } from '../../src/2026/fuel'
import type { Setup } from '../../src/bench/setup'

const usage = `bun tools/kickoff/loads.ts [case.json|-] [--trial NAME|FILE|LINK [--physics-rate HZ] [--swerve] [--contacts]] [--json] [--trace] [--fail]
  With no arguments, try the kickoff prototype. Use - for JSON on stdin.
  --trial    Replay a bench recording with chassis motion and mount deflections.
             Defaults to its balance masses. A case supplies only model and assumptions.
  --physics-rate  Replay at 120, 240, 480, 960 or 1920 Hz. Controls always run at 120 Hz.
  --swerve   Include the replay's drive motors on the same battery as the joints.
             Exclude those motors from battery.otherWatts.
  --contacts Include tick-averaged forces from impacts, free pieces and rigid grips.
             Omit carried pieces from model.payloads to avoid counting them twice.
  --example  Print editable input JSON and exit.
  --json     Print assumptions, input model and peak demands as JSON.
  --trace    Also include each sample, signed efforts and motor demands in JSON.
  --fail     Exit 1 if electrical feasibility fails or is incomplete.
  Invalid data exits 2. See docs/kickoff/loads.md for units and limitations.`

type Hardware = {
  model: JointLoadModel
  assumptions?: string
}

type LoadCase = Hardware & {
  robot: string | RobotSpec
  dt: number
  poses?: string[]
  positions?: number[][]
}

type ContactReport = {
  clashPatches: number
  piecePatches: number
  gripTicks: number
  unmeasuredClashTicks: number
  flexibleGripTicks: number
}

type Report = Hardware &
  ReturnType<typeof jointLoadTrace> & {
    robot: RobotSpec
    dt: number
    poses?: string[]
    trial?: { hash: string; sample?: Setup['sample']; contacts?: ContactReport }
  }

function example(): LoadCase {
  const robot = makePrototype()
  const { link, at } = robot.pockets[0]
  const { mass, inertia } = pieces.fuel.spec
  const motor = { motor: 'neo', currentLimit: 60, supplyLimit: 40 } as const
  return {
    robot: 'prototype',
    assumptions:
      'Illustrative moving masses, inertia, drives and battery. One 2026 Fuel ball held at the pocket throughout.',
    poses: ['floor', 'shoot'],
    dt: 1 / 120,
    model: {
      moving: [
        { link: 'lift', mass: 5, at: [0.18, 0.32, 0] },
        { link: 'arm', mass: 4, at: [0.33, -0.09, 0], inertia: [0.05, 0.11, 0.13] },
      ],
      payloads: [{ link, mass, at, inertia }],
      drives: {
        lift: { ...motor, ratio: 7, efficiency: 0.85, drumRadius: 0.0254, reeving: 1 },
        arm: { ...motor, ratio: 60, efficiency: 0.8 },
      },
      battery: { openVolts: 12.6, resistance: 0.016, otherWatts: 180 },
    },
  }
}

function readCase(file: string): LoadCase
function readCase(file: string, trial: true): Hardware
function readCase(file: string, trial = false) {
  const request = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8'))
  if (!request || typeof request !== 'object' || Array.isArray(request))
    throw new Error('Expected a load case object')
  const keys = trial
    ? ['model', 'assumptions']
    : ['robot', 'model', 'dt', 'poses', 'positions', 'assumptions']
  for (const key of Object.keys(request))
    if (!keys.includes(key))
      throw new Error(
        trial
          ? `--trial accepts only model and assumptions, got ${key}`
          : `Unknown case field ${key}`,
      )
  if (request.assumptions !== undefined && typeof request.assumptions !== 'string')
    throw new Error('Expected assumptions to be text')
  if (request.model === undefined) throw new Error('Expected a load model')
  if (typeof request.robot === 'string' && request.robot !== 'prototype')
    request.robot = JSON.parse(readFileSync(resolve(dirname(file), request.robot), 'utf8'))
  return request
}

function robotOf(input: LoadCase['robot']) {
  if (input === 'prototype') return makePrototype()
  const { spec, problems } = readRobotSpec(input)
  if (!spec) throw new Error(problems.join('\n'))
  return spec
}

function positionsOf(robot: RobotSpec, { dt, positions, poses }: LoadCase) {
  if (!Number.isFinite(dt) || dt <= 0) throw new Error('dt must be positive seconds')
  if ((positions === undefined) === (poses === undefined))
    throw new Error('Supply either poses or positions')
  if (positions !== undefined) return positions
  if (!Array.isArray(poses) || !poses.length) throw new Error('Expected pose names in order')
  const [from, ...legs] = poses.map((name) => {
    if (typeof name !== 'string' || !Object.hasOwn(robot.poses, name))
      throw new Error(`Unknown pose ${name}`)
    return robot.poses[name]
  })
  const trace = mechanismOf(robot).trace(from, legs, dt)
  if (trace.length >= 1200)
    throw new Error(
      'Command reached the simulator trace limit. Split the move or supply recorded positions.',
    )
  return trace
}

function balanceModel(robot: RobotSpec): Hardware {
  const moving = robot.balance?.moving
  if (!moving?.length)
    throw new Error('No moving balance masses for this robot. Supply a case with model.moving.')
  return {
    model: { moving },
    assumptions: 'Dry balance masses as point masses. Joint drives unassessed.',
  }
}

async function replay(
  source: string,
  file: string | undefined,
  {
    example,
    swerve,
    contacts,
    'physics-rate': hz,
  }: { example?: boolean; swerve?: boolean; contacts?: boolean; 'physics-rate'?: string },
): Promise<Report | void> {
  const { readTrial } = await import('../check-trial')
  const setup = await readTrial(source)
  if (hz !== undefined) {
    const { querySample, trialSample } = await import('../../src/bench/setup')
    setup.sample = querySample(
      new URLSearchParams({ physicsRate: hz }),
      setup.sample ?? trialSample('nominal'),
    )
  }
  if (!setup.run?.length) throw new Error('The bench setup has no recording')
  if (contacts && !setup.sample)
    throw new Error(
      'Contact loads require reaction physics. Choose a sample mode and save the replay again.',
    )
  const { experiment } = await import('../../src/bench/experiment')
  const { seasonPieces } = await import('../../src/bench/pieces')
  const rig = experiment(
    setup.place,
    setup.robot.spec,
    [...seasonPieces, ...setup.invented],
    setup.sample,
  )
  await loadPhysics()
  const trial = new Trial(rig, setup.start, setup.run)
  try {
    const robot = trial.robot.spec
    const input = file === undefined ? balanceModel(robot) : readCase(file, true)
    if (example) return console.log(JSON.stringify(input, null, 2))
    const { links } = mechanismOf(robot)
    const frames: JointLoadFrame[] = []
    const dt = 1 / trial.physicsRate
    const counts: ContactReport = {
      clashPatches: 0,
      piecePatches: 0,
      gripTicks: 0,
      unmeasuredClashTicks: 0,
      flexibleGripTicks: 0,
    }
    let steps: { volts: number; current: number }[][] = []
    const observe: Parameters<Trial['repeat']>[0] = swerve
      ? (_, wheels) => steps.push(wheels.map(({ volts, amps }) => ({ volts, current: amps })))
      : undefined
    // Capture every replay tick at solver precision, including step zero.
    // Long recordings can exceed the bench slider's retained history.
    const capture = () => {
      if (contacts) {
        const { clashes, pieceLoads, gripLoads, held } = trial.robot
        counts.clashPatches += clashes.reduce((sum, c) => sum + (c.loads?.length ?? 0), 0)
        counts.piecePatches += pieceLoads.length
        if (gripLoads.length) counts.gripTicks++
        if (clashes.some((c) => !c.loads?.length)) counts.unmeasuredClashTicks++
        if (held.some((p) => rig.pieces[p.kind].bends?.length)) counts.flexibleGripTicks++
      }
      frames.push({
        joints: trial.robot.joints,
        links: Object.fromEntries(links.map((name) => [name, trial.robot.link(name)])),
        ...(swerve && { swerve: steps }),
        ...(contacts && { contacts: contactLoads(trial.robot, dt) }),
      })
      if (swerve) steps = []
    }
    capture()
    while (trial.repeat(observe, capture)) {}
    const trace = recordedJointLoadTrace(robot, input.model, frames, dt)
    // Missing clamp or stop forces cannot turn a known failure into a pass.
    if (
      contacts &&
      (counts.flexibleGripTicks || counts.unmeasuredClashTicks) &&
      trace.summary.feasible
    )
      trace.summary.feasible = null
    return {
      ...input,
      robot,
      dt,
      trial: { hash: trial.hash(), sample: setup.sample, ...(contacts && { contacts: counts }) },
      ...trace,
    }
  } finally {
    trial.free()
  }
}

async function main() {
  const flag = { type: 'boolean' } as const
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      example: flag,
      help: flag,
      json: flag,
      trace: flag,
      fail: flag,
      trial: { type: 'string' },
      'physics-rate': { type: 'string' },
      swerve: flag,
      contacts: flag,
    },
  })
  if (values.help) return console.log(usage)
  if (values['physics-rate'] !== undefined && values.trial === undefined)
    throw new Error('--physics-rate requires --trial')
  if (values.swerve && values.trial === undefined) throw new Error('--swerve requires --trial')
  if (values.contacts && values.trial === undefined) throw new Error('--contacts requires --trial')
  if (positionals.length > 1 || (values.example && positionals.length)) throw new Error(usage)
  const [file] = positionals
  let report: Report
  if (values.trial !== undefined) {
    const result = await replay(values.trial, file, values)
    if (!result) return
    report = result
  } else {
    const input = file === undefined ? example() : readCase(file)
    if (values.example) return console.log(JSON.stringify(input, null, 2))
    const robot = robotOf(input.robot)
    report = {
      ...input,
      robot,
      ...jointLoadTrace(robot, input.model, positionsOf(robot, input), input.dt),
    }
  }
  const { robot, dt, poses, trial, model, assumptions, summary, samples } = report
  if (values.fail && summary.feasible !== true) process.exitCode = 1
  if (values.json || values.trace)
    return console.log(
      JSON.stringify({
        robot: robot.id,
        assumptions,
        dt,
        poses,
        trial,
        model,
        summary,
        ...(values.trace && { samples }),
      }),
    )

  const motion = trial
    ? 'bench recording ' + trial.hash
    : (poses?.join(' → ') ?? 'recorded positions')
  console.log(
    `${robot.name} · ${motion} · ${summary.frames} samples over ${summary.duration.toFixed(3)} s`,
  )
  if (trial?.sample) console.log(`Sample ${trial.sample.mode}, seed ${trial.sample.seed}`)
  if (assumptions) console.log(assumptions)
  if (trial?.contacts) {
    const c = trial.contacts
    console.log(
      `Contact loads averaged per tick · ${c.clashPatches} mechanism impulses · ${c.piecePatches} piece impulses · ${c.gripTicks} rigid grip ticks`,
    )
    if (c.unmeasuredClashTicks || c.flexibleGripTicks)
      console.log(
        `Incomplete forces · ${c.unmeasuredClashTicks} ticks with an unmeasured stop · ${c.flexibleGripTicks} ticks with a flexible grip`,
      )
    if (model.payloads?.length)
      console.log('Check that model.payloads excludes the game piece carried by the replay.')
  } else
    console.log(
      trial
        ? 'Recorded chassis and links. Only explicit payloads. Contact forces excluded. Electrical limits only.'
        : 'Fixed chassis, rigid payload, ideal joints. Electrical limits only.',
    )
  for (const j of summary.joints) {
    const motor =
      j.peakMotorAmps === undefined
        ? 'drive unassessed'
        : `${j.peakMotorAmps.toFixed(1)} A peak per motor, ${(100 * j.peakUsage!).toFixed(1)}% peak usage at ${j.worstTime!.toFixed(3)} s`
    console.log(
      `${j.id}   ${j.peakEffort.toFixed(2)} ${j.unit} peak at ${j.peakTime.toFixed(3)} s   ${motor}`,
    )
    if (j.peakContact !== undefined && j.peakContact > 0)
      console.log(
        `  Contact contribution peaks at ${j.peakContact.toFixed(2)} ${j.unit} at ${j.contactTime!.toFixed(3)} s`,
      )
    if (j.exceeded?.length) console.log('  Exceeded ' + j.exceeded.join(', '))
    const unit = j.unit === 'N' ? 'm' : 'rad'
    if (j.speedExceeded)
      console.log(
        `  Trace speed ${j.peakSpeed.toFixed(2)} > ${j.speedLimit} ${unit}/s nominal at ${j.speedTime.toFixed(3)} s`,
      )
    if (j.accelerationExceeded)
      console.log(
        `  Trace acceleration ${j.peakAcceleration.toFixed(2)} > ${j.accelerationLimit} ${unit}/s² nominal at ${j.accelerationTime.toFixed(3)} s`,
      )
  }
  if (summary.swerve) {
    const { peakWatts, peakTime, exceeded } = summary.swerve
    console.log(`Swerve drive peak ${peakWatts.toFixed(1)} W at ${peakTime.toFixed(3)} s`)
    if (exceeded.length) console.log('  Exceeded ' + exceeded.join(', '))
  }
  if (summary.overloaded) console.log('Battery demand exceeds available source power')
  else if (summary.minBusVolts !== undefined) {
    console.log(
      `Bus minimum ${summary.minBusVolts.toFixed(2)} V, peak supply ${summary.peakSupplyAmps!.toFixed(1)} A at ${summary.peakSupplyTime!.toFixed(3)} s`,
    )
    if (summary.brownout) console.log('Battery voltage drops below the brownout threshold')
  }
  if (summary.firstFailure !== undefined)
    console.log(`Electrical limit exceeded at ${summary.firstFailure.toFixed(3)} s`)
  else
    console.log(
      summary.feasible ? 'Within modeled electrical limits' : 'Electrical assessment incomplete',
    )
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  })
