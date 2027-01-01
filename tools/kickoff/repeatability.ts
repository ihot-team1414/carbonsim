// Replay the same controls with new specimens, optionally pairing a revision on each seed.
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { loadPhysics } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { checkRevision, isPhysicsRate, rate, scoresAt, Trial, type Run } from '../../shared/trial'
import { distribution } from '../../shared/trial/trajectories'
import { experiment } from '../../src/bench/experiment'
import { fieldOf } from '../../src/bench/fields'
import { seasonPieces } from '../../src/bench/pieces'
import { pairedSample, trialSample } from '../../src/bench/setup'
import { readTrial } from '../check-trial'
import { readRobotFile } from '../robots/config'

const help = `bun run kickoff:repeatability <trial, .bench.json or link> [options]
  --sample typical|limits|nominal   Default to the recording's mode, otherwise typical
  --physics-rate 480                Full simulation at 120, 240, 480, 960 or 1920 Hz
  --refine                          Repeat at twice the physics rate and flag changed outcomes
  --seeds 1..16                     Inclusive ranges or a list like 0,37,80..83
  --seed 37                         One seed, repeatable. Defaults to saved seed or 1..16 (nominal 0)
  --robot file                      Pair a compatible local revision with the original
  --swept-treads                    Refine loose ball contact and roller spin-up on both rigs
  --score "L4 right"                Require this score on every seed of the tested robot
  --held                            Require a piece in the grip at the end of each run
  --json                            Include events, hashes and paired differences
See docs/kickoff/repeatability.md for units and limits.`

function seedList(text: string) {
  const seeds = new Set<number>()
  for (const part of text.split(',')) {
    const match = /^(\d+)(?:\.\.(\d+))?$/.exec(part.trim())
    if (!match) throw new Error('Expected seed numbers or ranges such as 0,37,80..83')
    const start = Number(match[1])
    const end = Number(match[2] ?? match[1])
    if (start > end || end > 0xffffffff) throw new Error('Use ascending seeds in 0..4294967295')
    if (end - start + 1 + seeds.size > 4096) throw new Error('Limit each study to 4096 seeds')
    for (let seed = start; seed <= end; seed++) {
      if (seeds.has(seed)) throw new Error('Duplicate seed ' + seed)
      seeds.add(seed)
    }
  }
  return [...seeds]
}

// Observe the piece at every solver tick. Compare trials only after the
// same 120 Hz input has finished on both clocks.
function measurements(trial: Trial) {
  const { robot, events } = trial
  const heights = new Map<number, number>()
  let possibleJam: { piece: number; roller: string; step: number } | null = null
  let peakRollerN = 0
  let tipped = false
  function sample() {
    for (const { id, position, velocity, spin, rotation } of trial.pieces) {
      if (![position, velocity, spin, rotation].every((v) => v.every(Number.isFinite)))
        throw new Error('Invalid piece state at step ' + trial.step)
      heights.set(id, Math.max(position[1], heights.get(id) ?? -Infinity))
    }
  }
  sample()
  function advance() {
    if (!trial.repeat(undefined, sample)) throw new Error('Recording ended early')
    peakRollerN = Math.max(peakRollerN, trial.peakRollerForce)
    const reading = trial.reading(trial.time)
    tipped ||= reading.support?.phase === 'tipped'
    if (!possibleJam) {
      const jam = reading.slow?.find((s) => s.sustained)
      if (jam)
        possibleJam = { piece: jam.piece, roller: robot.spec.rollers[jam.index].id, step: jam.step }
    }
  }
  function result(ejections: number[], target?: string) {
    const grip = events.find((e) => e.type === 'gripped')
    const releases = events.filter((e) => e.type === 'released')
    const release = releases.at(0)
    const score = scoresAt(events).find((e) => target === undefined || e.region === target)
    // Commands start BEFORE a step. Trial emits a release only while wheels are out.
    let index = 0
    // Free-transport pieces have no grip-release event. A feed can launch
    // several, so their outcome comes from actual sensor crossings.
    const missedReleaseSteps =
      robot.spec.transport === 'free'
        ? []
        : ejections.filter((step, i) => {
            while (index < releases.length && releases[index].step <= step) index++
            return !releases[index] || releases[index].step > (ejections[i + 1] ?? trial.length)
          })
    return {
      hash: trial.hash(),
      events,
      tipped,
      possibleJam,
      missedReleaseSteps,
      heldAtEnd: robot.held.map((p) => p.id),
      gripN: grip?.limit ?? null,
      releasePiece: release?.piece ?? null,
      releaseCommandStep: release
        ? (ejections.findLast((step) => step < release.step) ?? null)
        : null,
      releaseMps: release?.speed ?? null,
      releaseS: release ? release.step / rate : null,
      peakHeightM: release ? (heights.get(release.piece) ?? null) : null,
      peakRollerN,
      scoreS: score ? score.step / rate : null,
    }
  }
  return { advance, result }
}

function outSteps({ log }: Run) {
  return log.flatMap(({ command, step }, i) =>
    command.wheels === 'out' && log[i - 1]?.command.wheels !== 'out' ? [step] : [],
  )
}

type Result = ReturnType<ReturnType<typeof measurements>['result']>
type Reading = Result & { seed: number }

// Compare end holds, releases in each command and the multiset of active
// scores. Two balls may legitimately arrive at the same counter in either
// order. A lone bounce that is revoked by the end does not count.
export function outcome(
  result: Pick<Result, 'events' | 'heldAtEnd' | 'tipped'>,
  ejections: number[],
) {
  return {
    scores: scoresAt(result.events)
      .map((e) => JSON.stringify([e.piece, e.region]))
      .sort(),
    holds: [...result.heldAtEnd].sort((a, b) => a - b),
    releases: result.events
      .flatMap((e) =>
        e.type === 'released'
          ? [JSON.stringify([e.piece, ejections.findLast((step) => step < e.step)])]
          : [],
      )
      .sort(),
    tipped: result.tipped,
  }
}

function measurePair(trial: Trial, fine: Trial | undefined, ejections: number[], target?: string) {
  const base = measurements(trial)
  const second = fine && measurements(fine)
  let maxSeparationM = 0,
    step = 0,
    piece: number | null = null
  let maxDriveSeparationM = 0
  while (trial.step < trial.length) {
    base.advance()
    if (!fine || !second) continue
    second.advance()
    const a = trial.robot.chassis,
      b = fine.robot.chassis
    maxDriveSeparationM = Math.max(
      maxDriveSeparationM,
      Math.hypot(a.x - b.x, (a.y ?? 0) - (b.y ?? 0), a.z - b.z),
    )
    // Both runs apply the exact same insertion/removal log. Check the
    // roster before using the recorded order for the paired distances.
    const before = trial.pieces,
      after = fine.pieces
    if (before.length !== after.length) throw new Error('Piece count changed between rates')
    for (let i = 0; i < before.length; i++) {
      if (before[i].id !== after[i].id) throw new Error('Piece order changed between rates')
      const [x, y, z] = before[i].position,
        p = after[i].position
      const separation = Math.hypot(x - p[0], y - p[1], z - p[2])
      if (separation > maxSeparationM) {
        maxSeparationM = separation
        step = trial.step
        piece = before[i].id
      }
    }
  }
  const reading = base.result(ejections, target)
  if (!second) return { ...reading, refinement: undefined }
  const result = second.result(ejections, target)
  const a = outcome(reading, ejections),
    b = outcome(result, ejections)
  const changed = (Object.keys(a) as (keyof typeof a)[]).filter(
    (k) => !isDeepStrictEqual(a[k], b[k]),
  )
  return {
    ...reading,
    refinement: { result, changed, maxSeparationM, step, piece, maxDriveSeparationM },
  }
}
const stats = (values: (number | null)[]) => distribution(values.filter((v) => v !== null))

function releaseStats(cases: Pick<Reading, 'releaseMps' | 'releaseS' | 'peakHeightM'>[]) {
  return {
    releaseMps: stats(cases.map((c) => c.releaseMps)),
    releaseS: stats(cases.map((c) => c.releaseS)),
    peakHeightM: stats(cases.map((c) => c.peakHeightM)),
  }
}

function summarize(cases: Reading[]) {
  return {
    runs: cases.length,
    gripped: cases.filter((c) => c.gripN !== null).length,
    released: cases.filter((c) => c.releasePiece !== null).length,
    missedRelease: cases.filter((c) => c.missedReleaseSteps.length).length,
    possibleJams: cases.filter((c) => c.possibleJam).length,
    heldAtEnd: cases.filter((c) => c.heldAtEnd.length).length,
    scored: cases.filter((c) => c.scoreS !== null).length,
    gripN: stats(cases.map((c) => c.gripN)),
    ...releaseStats(cases),
    peakRollerN: stats(cases.map((c) => c.peakRollerN)),
    scoreS: stats(cases.map((c) => c.scoreS)),
  }
}

function compare(original: Reading[], revision: Reading[]) {
  const cases = revision.map((after, i) => {
    const before = original[i]
    const paired =
      before.releasePiece !== null &&
      before.releasePiece === after.releasePiece &&
      before.releaseCommandStep === after.releaseCommandStep
    const change = (a: number | null, b: number | null) =>
      paired && a !== null && b !== null ? b - a : null
    return {
      seed: after.seed,
      held: Number(after.heldAtEnd.length > 0) - Number(before.heldAtEnd.length > 0),
      released: Number(after.releasePiece !== null) - Number(before.releasePiece !== null),
      scored: Number(after.scoreS !== null) - Number(before.scoreS !== null),
      releaseMps: change(before.releaseMps, after.releaseMps),
      releaseS: change(before.releaseS, after.releaseS),
      peakHeightM: change(before.peakHeightM, after.peakHeightM),
    }
  })
  return {
    cases,
    summary: {
      gainedHold: cases.filter((c) => c.held > 0).length,
      lostHold: cases.filter((c) => c.held < 0).length,
      gainedRelease: cases.filter((c) => c.released > 0).length,
      lostRelease: cases.filter((c) => c.released < 0).length,
      gainedScore: cases.filter((c) => c.scored > 0).length,
      lostScore: cases.filter((c) => c.scored < 0).length,
      ...releaseStats(cases),
    },
  }
}

type Options = {
  sample?: string
  seeds?: string
  robot?: string
  score?: string
  held?: boolean
  sweptTreads?: boolean
  physicsRate?: number
  refine?: boolean
}

export async function repeatability(input: string, options: Options = {}) {
  const { robot, start, place, invented, run, sample } = await readTrial(input, null)
  if (!run?.length) throw new Error('The setup has no recording. Save a run on the bench.')
  if (options.score !== undefined && !options.score.trim()) throw new Error('Expected a score name')
  const settings = trialSample(options.sample, '0', sample)
  if (options.sweptTreads !== undefined) settings.sweptTreads = options.sweptTreads
  if (options.physicsRate !== undefined) settings.physicsRate = options.physicsRate
  const physicsRate = settings.physicsRate ?? rate
  if (!isPhysicsRate(physicsRate)) throw new Error('Invalid physics rate.')
  const refinedRate = options.refine ? 2 * physicsRate : undefined
  if (refinedRate !== undefined && !isPhysicsRate(refinedRate))
    throw new Error('Refinement would exceed the maximum physics rate of 1920 Hz.')
  const { mode } = settings
  const seeds = seedList(
    options.seeds ?? String(sample?.seed ?? (mode === 'nominal' ? 0 : '1..16')),
  )
  if (mode === 'nominal' && seeds.length > 1)
    throw new Error('Nominal has no variation. Use one seed or choose --sample typical or limits.')
  const next = options.robot === undefined ? undefined : (await readRobotFile(options.robot)).spec
  if (next) checkRevision(robot.spec, next, start, run)
  await loadPhysics()
  const pieces = [...seasonPieces, ...invented]
  const ejections = outSteps(run)
  const field = fieldOf(place)
  const targets = [...(field.physics.regions ?? []), ...(field.sensors ?? [])].map((t) => t.id)
  function replay(spec: RobotSpec) {
    const cases = seeds.map((seed) => {
      let trial: Trial | undefined, fine: Trial | undefined
      try {
        const selected = pairedSample({ ...settings, seed }, robot.spec, spec)
        trial = new Trial(experiment(place, spec, pieces, selected), start, run)
        if (refinedRate !== undefined) {
          const sample = { ...selected!, physicsRate: refinedRate }
          fine = new Trial(experiment(place, spec, pieces, sample), start, run)
        }
        return { seed, ...measurePair(trial, fine, ejections, options.score) }
      } catch (error) {
        throw new Error(
          `${spec.id} seed ${seed}: ${error instanceof Error ? error.message : error}`,
        )
      } finally {
        fine?.free()
        trial?.free()
      }
    })
    const paired = cases.flatMap((c) => (c.refinement ? [c.refinement] : []))
    const refinement = paired.length
      ? {
          changed: paired.filter((c) => c.changed.length).length,
          scored: paired.filter((c) => c.result.scoreS !== null).length,
          maxSeparationM: stats(paired.map((c) => c.maxSeparationM)),
          maxDriveSeparationM: stats(paired.map((c) => c.maxDriveSeparationM)),
        }
      : undefined
    return {
      robot: spec.id,
      free: spec.transport === 'free',
      summary: summarize(cases),
      refinement,
      cases,
    }
  }
  const original = replay(robot.spec)
  const revision = next && { file: options.robot, ...replay(next) }
  const fails = (c: Result) =>
    (options.score && c.scoreS === null) || (options.held && !c.heldAtEnd.length)
  return {
    version: 1,
    input,
    mode,
    sweptTreads: !!settings.sweptTreads,
    rollerContact:
      settings.sweptTreads === undefined ? 'robot' : settings.sweptTreads ? 'all' : 'off',
    physicsRate,
    refinedRate,
    rate,
    steps: run.length,
    field: field.name,
    targets,
    score: options.score ?? null,
    requireHeld: !!options.held,
    failedSeeds:
      options.score || options.held || options.refine
        ? (revision ?? original).cases
            .filter(
              (c) =>
                fails(c) ||
                (c.refinement && (fails(c.refinement.result) || c.refinement.changed.length > 0)),
            )
            .map((c) => c.seed)
        : undefined,
    original,
    revision,
    delta: revision && compare(original.cases, revision.cases),
  }
}

function print(report: Awaited<ReturnType<typeof repeatability>>) {
  const { original, revision, delta, score, targets } = report
  const cell = (value: number | null) => (value === null ? '—' : value.toFixed(3)).padStart(9)
  const labels: Record<string, string> = {
    gripN: 'First grip (N)',
    releaseMps: 'Release (m/s)',
    releaseS: 'Release (s)',
    peakHeightM: 'Peak Y (m)',
    peakRollerN: 'Peak load (N)',
    scoreS: 'Score (s)',
  }
  function table(summary: Record<string, number | ReturnType<typeof distribution>>, free = false) {
    console.log('Measurement         n      p10   median      p90')
    for (const [name, d] of Object.entries(summary)) {
      if (typeof d === 'number' || (free && name !== 'peakRollerN' && name !== 'scoreS')) continue
      console.log(
        labels[name].padEnd(15) +
          String(d.n).padStart(6) +
          [d.p10, d.median, d.p90].map(cell).join(''),
      )
    }
  }
  console.log(report.field, '·', report.mode, '·', report.steps, 'steps at', rate, 'Hz')
  if (report.refinedRate)
    console.log(
      'Physics',
      report.physicsRate,
      'and',
      report.refinedRate,
      'Hz with the same commands',
    )
  else if (report.physicsRate !== rate) console.log('Physics', report.physicsRate, 'Hz')
  if (report.rollerContact === 'all') console.log('Refined roller contact enabled')
  if (report.rollerContact === 'off') console.log('Refined roller contact disabled')
  if (score && !targets.includes(score))
    console.log('No scoring target named', score, '· available', targets.join(', ') || 'none')
  for (const batch of [original, revision]) {
    if (!batch) continue
    const s = batch.summary
    console.log(
      batch === original ? 'Original' : 'Revision',
      batch.robot,
      '·',
      s.runs,
      s.runs === 1 ? 'seed' : 'seeds',
    )
    console.log(
      batch.free
        ? '      Seed   load N  score s  Findings'
        : '      Seed  grip N      m/s   peak m    out s  score s  Findings',
    )
    for (const c of batch.cases) {
      const notes = new Set<string>()
      if (!batch.free && c.gripN === null) notes.add('no grip')
      if (c.tipped) notes.add('tipped')
      if (c.missedReleaseSteps.length) notes.add('missed release')
      if (c.possibleJam) notes.add('possible jam on ' + c.possibleJam.roller)
      if (c.heldAtEnd.length) notes.add('held at end')
      for (const e of scoresAt(c.events)) notes.add(e.region)
      for (const e of c.events) {
        if (e.type === 'slipped' || e.type === 'struck') notes.add(e.type)
      }
      if (report.requireHeld && !c.heldAtEnd.length) notes.add('empty at end')
      if (c.scoreS === null && (score || (targets.length && !report.requireHeld)))
        notes.add(score ? 'missed ' + score : 'no score')
      console.log(
        String(c.seed).padStart(10) +
          (batch.free
            ? [c.peakRollerN, c.scoreS]
            : [c.gripN, c.releaseMps, c.peakHeightM, c.releaseS, c.scoreS]
          )
            .map(cell)
            .join(''),
        [...notes].join(', '),
      )
      if (c.refinement) {
        const { changed, piece, step, maxSeparationM, maxDriveSeparationM, result } = c.refinement
        const mm = (metres: number) => (metres * 1000).toFixed(1) + ' mm'
        const where =
          piece === null
            ? 'piece paths agree'
            : 'piece ' +
              piece +
              ' differs by ' +
              mm(maxSeparationM) +
              ' at ' +
              (step / rate).toFixed(3) +
              ' s'
        console.log(
          '  ' +
            report.refinedRate +
            ' Hz · ' +
            (changed.length ? 'changed ' + changed.join(', ') : 'same outcomes') +
            ' · ' +
            where +
            ' · chassis ' +
            mm(maxDriveSeparationM) +
            ' · peak roller load ' +
            c.peakRollerN.toFixed(1) +
            ' → ' +
            result.peakRollerN.toFixed(1) +
            ' N',
        )
      }
    }
    const scoring =
      score || targets.length
        ? `${s.scored}/${s.runs} scored (${score ?? 'any target'})`
        : 'no scoring targets'
    console.log(
      (batch.free
        ? 'Free transport · '
        : `${s.gripped} gripped · ${s.heldAtEnd} held at end · ${s.released} released · ${s.missedRelease} missed a release · `) +
        `${s.possibleJams} possible jam${s.possibleJams === 1 ? '' : 's'}` +
        (report.requireHeld && !score ? '' : ' · ' + scoring),
    )
    table(s, batch.free)
    if (batch.refinement) {
      const { changed, scored, maxSeparationM, maxDriveSeparationM } = batch.refinement
      const mm = (x: number | null) => (x === null ? '—' : (x * 1000).toFixed(1))
      console.log(
        report.refinedRate +
          ' Hz · ' +
          changed +
          '/' +
          s.runs +
          ' changed outcomes · ' +
          scored +
          '/' +
          s.runs +
          ' scored',
      )
      console.log(
        'Peak separation (median / max) · pieces ' +
          mm(maxSeparationM.median) +
          ' / ' +
          mm(maxSeparationM.max) +
          ' mm · chassis ' +
          mm(maxDriveSeparationM.median) +
          ' / ' +
          mm(maxDriveSeparationM.max) +
          ' mm',
      )
    }
  }
  if (delta) {
    const s = delta.summary
    console.log(
      `Revision − original · holds +${s.gainedHold}/−${s.lostHold} · releases +${s.gainedRelease}/−${s.lostRelease} · scores +${s.gainedScore}/−${s.lostScore}`,
    )
    if (!revision?.free && !original.free) table(s)
  }
  if (report.failedSeeds?.length) console.log('Failed seeds', report.failedSeeds.join(', '))
  console.log('Simulated scenarios only. Use --json for events and replay hashes.')
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      sample: { type: 'string' },
      seeds: { type: 'string', multiple: true },
      'swept-treads': { type: 'boolean' },
      'physics-rate': { type: 'string' },
      refine: { type: 'boolean' },
      seed: { type: 'string', multiple: true },
      robot: { type: 'string' },
      score: { type: 'string' },
      held: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(help)
  if (positionals.length !== 1 || (values.seed && values.seeds !== undefined)) throw new Error(help)
  const report = await repeatability(positionals[0], {
    ...values,
    sweptTreads: values['swept-treads'],
    physicsRate: values['physics-rate'] === undefined ? undefined : Number(values['physics-rate']),
    seeds: (values.seeds ?? values.seed)?.join(','),
  })
  if (values.json) console.log(JSON.stringify(report, null, 2))
  else print(report)
  if (report.failedSeeds?.length) process.exitCode = 1
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 2
  })
