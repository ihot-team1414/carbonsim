// Replay a bench recording with Bun. A link is decoded locally, including
// links to file: pages. A robot override is for a revision of the same rig.
import { readFile, stat, writeFile } from 'node:fs/promises'
import { parseArgs, isDeepStrictEqual } from 'node:util'
import { loadPhysics, type Clash } from '../shared/physics/rigid'
import type { RobotSpec } from '../shared/robot'
import {
  checkRevision,
  Trial,
  rate,
  rollerCsv,
  mountCsv,
  scoresAt,
  supportCsv,
  flightCsv,
} from '../shared/trial'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import {
  fromFragment,
  maxSetupBytes,
  pairedSample,
  querySample,
  restore,
  trialSample,
  type Sample,
  type Setup,
} from '../src/bench/setup'
import { trials, trialSetup } from '../src/bench/trials'
import { readRobotFile } from './robots/config'
import { PieceMotion } from '../shared/trial/trajectories'

/** A study supplies its own sample for a bare name. Files and links always
 * retain their recorded parameters, including legacy recordings without one. */
export async function readTrial(input: string, namedSample?: Sample | null): Promise<Setup> {
  const builtin = trialSetup(input, namedSample)
  if (builtin) return builtin
  let data: unknown
  if (/^(?:https?:|file:|#|\?|\/bench\/)/.test(input)) {
    const url = new URL(input, 'https://localhost/')
    if (!url.hash) {
      const query = url.searchParams
      const override =
        query.has('sample') ||
        query.has('seed') ||
        query.has('sweptTreads') ||
        query.has('physicsRate')
      const selected = trialSetup(query.get('trial'), override ? null : namedSample)
      if (selected) {
        if (override) selected.sample = querySample(query, selected.sample)
        return selected
      }
      throw new Error('Expected a bench recording or a named trial link')
    }
    data = await fromFragment(url.hash)
  } else {
    if (!input.endsWith('.json'))
      throw new Error(
        'Expected a .bench.json file, a link or one of ' + trials.map((t) => t.id).join(', '),
      )
    const file = await stat(input)
    if (!file.isFile() || file.size > maxSetupBytes)
      throw new Error('Expected a bench recording of at most 72 MiB including the field')
    data = JSON.parse(await readFile(input, 'utf8'))
  }
  const setup = restore(data)
  if (typeof setup === 'string') throw new Error(setup)
  return setup
}

export async function inspectTrial(
  setup: Setup,
  replacement?: RobotSpec,
  csv?: string,
  wheelCsv?: string,
  airCsv?: string,
  mountFile?: string,
) {
  if (!setup.run?.length)
    throw new Error('The setup has no recording. Save a run with the bench file button.')
  if (wheelCsv !== undefined && !setup.sample)
    throw new Error(
      'Wheel loads need a physical sample. Use --sample nominal to run fixed hardware.',
    )
  if (replacement) checkRevision(setup.robot.spec, replacement, setup.start, setup.run)
  await loadPhysics()
  const robot = replacement ?? setup.robot.spec
  const pieces = [...seasonPieces, ...setup.invented]
  const trial = new Trial(
    experiment(setup.place, robot, pieces, pairedSample(setup.sample, setup.robot.spec, robot)),
    setup.start,
    setup.run,
  )
  try {
    if (mountFile !== undefined && !trial.mountTrace())
      throw new Error('Mount loads need a robot with sprung links. Try atoll-spring-l4.')
    let clashTicks = 0
    let firstClash: (Clash & { step: number }) | undefined
    let peakRollerForce = 0
    const heights = new Map<number, { kind: string; high: number; heldHigh?: number }>()
    const motion = new PieceMotion()
    // A round trip can end at the same pose despite a different collision
    // en route. Compare every recorded tick, including the starting frame.
    const physicsRate = trial.physicsRate
    const frames = new Uint32Array(setup.run.length * (physicsRate / rate) + 1)
    const observe = (tick: number) => {
      frames[tick] = parseInt(trial.hash(), 16)
      for (const piece of trial.pieces) {
        motion.sample(tick, piece)
        const {
          id,
          kind,
          position: [, y],
          spin,
          rotation,
        } = piece
        if (!spin.every(Number.isFinite) || !rotation.every(Number.isFinite))
          throw new Error('Invalid state for ' + kind + ' at physics tick ' + tick)
        const peak = heights.get(id) ?? { kind, high: y }
        peak.high = Math.max(y, peak.high)
        if (piece.holder === trial.robot.id) peak.heldHigh = Math.max(y, peak.heldHigh ?? -Infinity)
        heights.set(id, peak)
      }
      // Bumpers are there to be leaned on. Report what the mechanism runs into.
      const clash = trial.robot.clashes.find((c) => c.link !== 'base')
      if (clash) {
        clashTicks++
        firstClash ??= {
          step: Math.ceil((tick * rate) / physicsRate),
          ...structuredClone(clash),
        }
      }
    }
    observe(0)
    while (trial.repeat(undefined, observe))
      peakRollerForce = Math.max(peakRollerForce, trial.peakRollerForce)
    const air = trial.flightTrace()
    if (airCsv !== undefined) await writeFile(airCsv, flightCsv(air), { flag: 'wx' })
    if (csv !== undefined) await writeFile(csv, rollerCsv(trial.rollerTrace()), { flag: 'wx' })
    if (wheelCsv !== undefined)
      await writeFile(wheelCsv, supportCsv(trial.supportTrace()!), { flag: 'wx' })
    if (mountFile !== undefined)
      await writeFile(mountFile, mountCsv(trial.mountTrace()!), { flag: 'wx' })
    if ([csv, wheelCsv, airCsv, mountFile].some((name) => name !== undefined) && trial.since > 0) {
      const first = Math.round(trial.since * rate)
      console.warn(
        `CSV contains only the recent history from step ${first} (${trial.since} s) through step ${trial.step}.`,
      )
    }
    return {
      robot: robot.id,
      field: typeof setup.place === 'string' ? setup.place : setup.place.name,
      ...(setup.sample && { sample: setup.sample }),
      physicsRate,
      steps: trial.step,
      seconds: trial.time,
      hash: trial.hash(),
      pathHash: Bun.hash(new Uint8Array(frames.buffer)).toString(16).padStart(16, '0'),
      chassis: {
        ...trial.robot.chassis,
        vx: trial.chassis.vx,
        vz: trial.chassis.vz,
        omega: trial.chassis.omega,
      },
      clashTicks,
      firstClash,
      peakRollerForce,
      heldAtEnd: trial.robot.held.map((p) => p.id),
      heights: Object.fromEntries(heights),
      motion: [...motion.bodies.values()],
      airborneImpacts: air.impacts,
      events: structuredClone(trial.events),
    }
  } finally {
    trial.free()
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      robot: { type: 'string' },
      repeat: { type: 'boolean' },
      json: { type: 'boolean' },
      csv: { type: 'string' },
      'wheel-csv': { type: 'string' },
      'mount-csv': { type: 'string' },
      'flight-csv': { type: 'string' },
      'swept-treads': { type: 'boolean' },
      'physics-rate': { type: 'string' },
      score: { type: 'string' },
      held: { type: 'boolean' },
      list: { type: 'boolean' },
      sample: { type: 'string' },
      seed: { type: 'string' },
    },
  })
  if (values.list) {
    if (values['physics-rate'] !== undefined) throw new Error('--physics-rate needs a single trial')
    if (values['swept-treads']) throw new Error('--swept-treads needs a single trial')
    if (values.held || values.score !== undefined)
      throw new Error('--held and --score need a single trial')
    if (values.csv !== undefined) throw new Error('--csv needs a single trial')
    if (values['wheel-csv'] !== undefined) throw new Error('--wheel-csv needs a single trial')
    if (values['mount-csv'] !== undefined) throw new Error('--mount-csv needs a single trial')
    if (values['flight-csv'] !== undefined) throw new Error('--flight-csv needs a single trial')
    if (values.sample !== undefined || values.seed !== undefined)
      throw new Error('--sample and --seed need a single trial')
    for (const { id, name } of trials) console.log(id, name)
    return
  }
  if (positionals.length !== 1)
    throw new Error(
      'Usage: bun run check:trial <name, .bench.json or link> [--robot file] [--sample typical|limits|nominal] [--seed N] [--swept-treads] [--physics-rate 120|240|480|960|1920] [--repeat] [--held] [--score "L4 right"] [--json] [--csv path] [--wheel-csv path] [--flight-csv path] [--mount-csv path] or --list',
    )
  const overridden = values.sample !== undefined || values.seed !== undefined
  const setup = await readTrial(positionals[0], overridden ? null : undefined)
  if (overridden) setup.sample = trialSample(values.sample, values.seed, setup.sample)
  if (values['physics-rate'] !== undefined)
    setup.sample = querySample(
      new URLSearchParams({ physicsRate: values['physics-rate'] }),
      setup.sample ?? trialSample('nominal'),
    )
  if (values['swept-treads'])
    setup.sample = { ...(setup.sample ?? trialSample('nominal')), sweptTreads: true }
  const robot = values.robot ? (await readRobotFile(values.robot)).spec : undefined
  const result = await inspectTrial(
    setup,
    robot,
    values.csv,
    values['wheel-csv'],
    values['flight-csv'],
    values['mount-csv'],
  )
  if (values.repeat && !isDeepStrictEqual(result, await inspectTrial(setup, robot)))
    throw new Error('Trial outcomes differ between runs')
  if (values.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(
      result.robot,
      '·',
      result.field,
      '·',
      result.steps,
      'steps at',
      rate,
      'Hz ·',
      result.hash,
    )
    if (result.sample) console.log('Sample', result.sample.mode, '· seed', result.sample.seed)
    if (result.sample?.physicsRate) console.log('Physics', result.sample.physicsRate, 'Hz')
    if (result.sample?.sweptTreads) console.log('Refined roller contact enabled')
    for (const e of result.events)
      console.log(
        (e.step / rate).toFixed(3) + 's',
        '· piece',
        e.piece,
        e.type,
        e.type === 'scored' || e.type === 'lost'
          ? e.region
          : e.type === 'released'
            ? e.speed.toFixed(3) + ' m/s'
            : e.type === 'gripped'
              ? e.limit.toFixed(1) + ' N'
              : '',
      )
    console.log(
      'Peak roller force',
      result.peakRollerForce.toFixed(1) + ' N ·',
      result.clashTicks,
      'steps with a mechanism contact',
    )
    if (result.firstClash) console.log('First contact', result.firstClash)
    for (const { pair, peakS, peakNs } of result.airborneImpacts)
      console.log(
        peakS.toFixed(3) +
          's · midair contact between pieces ' +
          pair.join(' and ') +
          ' · ' +
          peakNs.toFixed(3) +
          ' N·s',
      )
    if (result.heldAtEnd.length) console.log('Held at end', result.heldAtEnd.join(', '))
    if (values.repeat) console.log('Both runs agree.')
  }
  if (values.held && !result.heldAtEnd.length)
    throw new Error('No piece held at the end of the recording')
  if (values.score !== undefined && !scoresAt(result.events).some((e) => e.region === values.score))
    throw new Error('No piece scored in ' + values.score)
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
