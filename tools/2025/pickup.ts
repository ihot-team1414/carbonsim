// Run a live hood interlock and save only the resulting driver inputs.
// A Bench replay needs neither the sensor bank nor this controller.
import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { loadPhysics } from '../../shared/physics/rigid'
import { rate, scoresAt, Trial } from '../../shared/trial'
import { guardedPickup, hoodSensors } from '../../src/2025/hood'
import type { BranchLevel } from '../../src/2025/reef'
import { springTrial } from '../../src/2025/springTrial'
import { experiment } from '../../src/bench/experiment'
import { seasonPieces } from '../../src/bench/pieces'
import { describe, trialSample, type Sample } from '../../src/bench/setup'
import { springSetup } from '../../src/bench/trials'

const usage = `bun run check:pickup [--level L4|L3|L2] [--speed 1] [--offset-mm 0] [--yaw-deg 0]
    [--shim-mm 0] [--sample nominal|typical|limits] [--seed 0] [--physics-rate 960]
    [--bench pickup.bench.json] [--json] [--require-score]

Run the Atoll spring intake with two delayed hood sensors. Speed is in m/s.
Positive offset starts the pipe to the right. A shim moves both lenses back.
The saved commands reproduce the attempt, including a timeout or a miss.`

type Options = {
  level: BranchLevel
  speed: number
  offsetMm: number
  yawDeg: number
  shimMm: number
  sample: Sample
}

export async function pickup(options: Options) {
  const { level, speed, offsetMm, yawDeg, shimMm, sample } = options
  if (
    ![speed, offsetMm, yawDeg, shimMm].every(Number.isFinite) ||
    speed < 0.1 ||
    speed > 5 ||
    Math.abs(offsetMm) > 1000 ||
    Math.abs(yawDeg) > 180 ||
    shimMm < 0 ||
    shimMm > 50
  )
    throw new Error(
      'Use speeds of 0.1–5 m/s, offsets within 1 m, yaw within 180° and shims of 0–50 mm.',
    )
  const plan = springTrial(level, speed, offsetMm / 1000, (yawDeg * Math.PI) / 180)
  const { start, run, foldStep } = plan
  const setup = springSetup(plan, sample)
  const next = guardedPickup(run, { guardNose: false, shim: shimMm / 1000 })
  const eyes = hoodSensors({ seed: sample.seed })
  await loadPhysics()
  const trial = new Trial(
    experiment(setup.place, setup.robot.spec, seasonPieces, setup.sample),
    start,
  )
  try {
    let fold: number | undefined
    let peakN = 0,
      highestM = 0,
      maxSwingDeg = 0
    const pickupAngle = start.joints[2]
    while (true) {
      const command = next(trial.readInstruments(eyes))
      if (!command) break
      if (command.joints[2] !== pickupAngle) fold ??= trial.step
      trial.advance(command, () => {
        highestM = Math.max(highestM, trial.pieces[0].position[1])
        if (fold === undefined) {
          const arm = trial.robot.deflections.find((d) => d.link === 'swing')!
          maxSwingDeg = Math.max(maxSwingDeg, (arm.rotation[2] * 180) / Math.PI)
        }
      })
      peakN = Math.max(peakN, trial.peakRollerForce)
    }
    const { length, log, changes } = trial
    const scores = scoresAt(trial.events, trial.step)
    const report = {
      ...options,
      sample: setup.sample,
      commandsHz: rate,
      physicsHz: trial.physicsRate,
      foldAtS: fold === undefined ? null : fold / rate,
      scheduledFoldS: foldStep / rate,
      peakN,
      maxSwingDeg,
      highestM,
      scored: scores.some((e) => e.region === level + ' right'),
      scores,
      hash: trial.hash(),
    }
    return { report, setup: { ...setup, run: { length, log, changes } } }
  } finally {
    trial.free()
  }
}

async function main() {
  const { values: v } = parseArgs({
    options: {
      level: { type: 'string', default: 'L4' },
      speed: { type: 'string', default: '1' },
      'offset-mm': { type: 'string', default: '0' },
      'yaw-deg': { type: 'string', default: '0' },
      'shim-mm': { type: 'string', default: '0' },
      sample: { type: 'string', default: 'nominal' },
      seed: { type: 'string', default: '0' },
      'physics-rate': { type: 'string' },
      bench: { type: 'string' },
      'require-score': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (v.help) return console.log(usage)
  const level = v.level
  if (level !== 'L4' && level !== 'L3' && level !== 'L2') throw new Error('Choose L2, L3 or L4.')
  const sample = trialSample(v.sample, v.seed)
  if (v['physics-rate'] !== undefined) sample.physicsRate = Number(v['physics-rate'])
  const { report, setup } = await pickup({
    level,
    sample,
    speed: Number(v.speed),
    offsetMm: Number(v['offset-mm']),
    yawDeg: Number(v['yaw-deg']),
    shimMm: Number(v['shim-mm']),
  })
  if (v.bench !== undefined)
    await writeFile(v.bench, JSON.stringify(describe(setup), null, 2) + '\n', { flag: 'wx' })
  if (v.json) console.log(JSON.stringify(report, null, 2))
  else {
    console.log(
      'Atoll ·',
      level,
      report.scored ? 'scored' : report.foldAtS === null ? 'interlock stopped pickup' : 'missed',
    )
    if (report.foldAtS !== null) console.log('Fold at', report.foldAtS.toFixed(3), 's')
    console.log(
      'Nose lift',
      report.maxSwingDeg.toFixed(2),
      '° · peak roller load',
      report.peakN.toFixed(1),
      'N',
    )
    console.log('Physics', report.physicsHz, 'Hz · replay hash', report.hash)
    if (v.bench) console.log('Saved', v.bench)
  }
  if (v['require-score'] && !report.scored) process.exitCode = 1
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  })
