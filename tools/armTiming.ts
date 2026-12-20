// bun tools/armTiming.ts --clean [--pairs]
// bun tools/armTiming.ts [--pickup=...] [--allies=0|1] [seed[:recording[:slot]] ...]
// The controlled comparison keeps the drive endpoints and feed fixed.
// The recorded games keep the same traffic clock, allowing different
// encounters, choices and retries once the two schedules diverge.
import { departure, endBase, launchTime, nodeInfo } from '../src/2023/match'
import { BUMPER, GRID, defaults, laneZ, minReach, plan, type Plan } from '../src/2023/motion'
import { game, gameOptions, seeds } from './game'

const average = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
const stages = ['Retract', 'Approach', 'Lift', 'Tuck', 'Deploy'] as const
const hz = 180
const rollerSpeed = 0.05
const driveSpeed = 0.15

// Use the actual roller axle relative to the chassis. Phase labels alone
// include stretches where the wrist is completely still, e.g. a yield.
export function armMotion(p: Plan, until: number, from = 0) {
  const totals = Object.fromEntries(
    stages.map((name) => [name, { active: 0, moving: 0, travel: 0, rollingTravel: 0 }]),
  )
  let last = p.sample(from)
  for (let i = 1; from + (i - 1) / hz < until; i++) {
    const t = Math.min(from + i / hz, until)
    const dt = t - (from + (i - 1) / hz)
    const s = p.sample(t)
    // The same empty retraction can finish in the old plan (Stow)
    // or continue in the next drive (Retract).
    const stage = totals[last.phase.name === 'Stow' ? 'Retract' : last.phase.name]
    if (stage) {
      const travel = Math.hypot(
        s.f.mx - s.q[3] - (last.f.mx - last.q[3]),
        s.f.my - last.f.my,
      )
      if (travel > rollerSpeed * dt) {
        stage.active += dt
        stage.travel += travel
        if ((s.speed + last.speed) / 2 > driveSpeed) {
          stage.moving += dt
          stage.rollingTravel += travel
        }
      }
    }
    last = s
  }
  return totals
}

export function cleanDrive(seed: number, row: number, cube: boolean, moveArmWhileDriving: boolean) {
  const col = cube ? 1 : 2
  const piece = cube ? 'cube' : 'cone'
  const config = { ...defaults, seed, moveArmWhileDriving, toss: true }
  const prior = plan(
    { ...config, ...nodeInfo(0) },
    { mode: 'score', x: GRID - BUMPER, z: laneZ(-1, 0), yaw: 0 },
  )
  const handoff = launchTime(prior)
  const next = plan(
    { ...config, piece, row, col, distance: minReach(piece) },
    { mode: 'cycle', ...endBase(prior, handoff), brake: departure(prior, handoff) },
  )
  if (!prior.flight.scored || !next.flight.scored || !Number.isFinite(prior.settled + next.settled))
    throw Error('Unsettled clean cycle')
  return { prior, handoff, next }
}

export function cleanCycle(seed: number, row: number, cube: boolean, moveArmWhileDriving: boolean) {
  const { prior, handoff, next } = cleanDrive(seed, row, cube, moveArmWhileDriving)
  // Elapsed time runs settlement to settlement, including the portion
  // of the next trip already driven while the previous piece bounces.
  // Measure one complete retraction, from the previous release until
  // handoff plus its continuation. Stop before the next empty stow.
  const arm = armMotion(next, next.free)
  const stow = armMotion(prior, handoff, prior.free).Retract
  arm.Retract.active += stow.active
  arm.Retract.moving += stow.moving
  arm.Retract.travel += stow.travel
  arm.Retract.rollingTravel += stow.rollingTravel
  return {
    seconds: handoff - prior.settled + next.settled,
    pickup: next.grab + handoff - prior.settled,
    score: next.settled - next.grab,
    arm,
  }
}

const rows = [0, 1, 2]
export function cleanPairs() {
  return (['cone', 'cube'] as const).flatMap((piece) =>
    seeds.flatMap((seed) =>
      rows.map((row) => ({
        piece, seed, row,
        stopped: cleanCycle(seed, row, piece === 'cube', false),
        concurrent: cleanCycle(seed, row, piece === 'cube', true),
      })),
    ),
  )
}

export function cleanSummary(pairs: ReturnType<typeof cleanPairs>) {
  const summarize = (mode: 'stopped' | 'concurrent') => {
    const runs = pairs.map((r) => r[mode])
    const sumArm = (key: 'active' | 'moving' | 'travel' | 'rollingTravel') =>
      average(runs.map((r) => stages.reduce((sum, name) => sum + r.arm[name][key], 0)))
    return {
      seconds: average(runs.map((r) => r.seconds)),
      pickup: average(runs.map((r) => r.pickup)),
      score: average(runs.map((r) => r.score)),
      active: sumArm('active'),
      moving: sumArm('moving'),
      travel: sumArm('travel'),
      rollingTravel: sumArm('rollingTravel'),
    }
  }
  const stopped = summarize('stopped')
  const concurrent = summarize('concurrent')
  const saved = pairs.map((r) => r.stopped.seconds - r.concurrent.seconds)
  return {
    count: pairs.length,
    faster: saved.filter((n) => n > 0).length,
    stopped,
    concurrent,
    saved: average(saved),
    percentSaved: (100 * average(saved)) / stopped.seconds,
    minSaved: Math.min(...saved),
    maxSaved: Math.max(...saved),
  }
}

export function compareGame(
  spec: ReturnType<typeof gameOptions>['cases'][number],
  pickup: ReturnType<typeof gameOptions>['pickup'],
  start?: number,
  teammateScoring = false,
) {
  const simulate = (move: boolean, epoch?: number) => {
    let moving = 0, active = 0
    const g = game(spec.seed, ({ run, duration }) => {
      for (const stage of Object.values(armMotion(run.plan, duration))) {
        moving += stage.moving
        active += stage.active
      }
    }, spec.index, spec.slot, pickup, epoch, move, teammateScoring)
    const { seed, team, recording, pieces, cycles, hits, hard, severe, retries, points, ownPoints } = g
    return {
      seed, team, recording, epoch: g.epoch, teammateScoring, pieces, cycles, points, ownPoints,
      retries, hits, hard, severe, moving, active,
    }
  }
  const concurrent = simulate(true, start)
  const stopped = simulate(false, concurrent.epoch)
  return { stopped, concurrent }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.includes('--clean')) {
    if (args.some((arg) => arg !== '--clean' && arg !== '--pairs'))
      throw Error('Use --clean [--pairs] for the fixed traffic-free comparison')
    const pairs = cleanPairs()
    console.log(JSON.stringify({
      seeds, rows, hz, rollerSpeed, driveSpeed,
      total: cleanSummary(pairs),
      cone: cleanSummary(pairs.filter((pair) => pair.piece === 'cone')),
      cube: cleanSummary(pairs.filter((pair) => pair.piece === 'cube')),
      pairs: args.includes('--pairs') ? pairs : undefined,
    }))
  } else {
    const { cases, pickup, teammateScoring } = gameOptions(args)
    const clean = cleanPairs()
    for (const piece of ['cone', 'cube']) {
      const summary = cleanSummary(clean.filter((pair) => pair.piece === piece))
      console.log(JSON.stringify({
        piece, clean: summary.count, stopped: summary.stopped.seconds, concurrent: summary.concurrent.seconds,
      }))
    }
    const pairs = cases.map((spec) => {
      const pair = compareGame(spec, pickup, undefined, teammateScoring)
      console.log(JSON.stringify(pair))
      return pair
    })
    for (const mode of ['stopped', 'concurrent'] as const) {
      const runs = pairs.map((r) => r[mode])
      console.log(JSON.stringify({
        mode, pickup, teammateScoring, games: runs.length,
        cycle: average(runs.flatMap((g) => g.cycles)), pieces: average(runs.map((g) => g.pieces)),
        points: average(runs.map((g) => g.points)), ownPoints: average(runs.map((g) => g.ownPoints)),
        hits: average(runs.map((g) => g.hits)), severe: average(runs.map((g) => g.severe)),
        movingFraction: average(runs.map((g) => g.moving)) / average(runs.map((g) => g.active)),
      }))
    }
  }
}
