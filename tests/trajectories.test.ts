import { expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { neutral } from '../shared/game'
import { emptyField, loadPhysics, RigidWorld, type Knock } from '../shared/physics/rigid'
import {
  AirbornePairs,
  descent,
  distribution,
  landing,
  PieceMotion,
} from '../shared/trial/trajectories'
import { pieces } from '../src/2026/fuel'
import { Match } from '../src/2026/game'
import { along, halfHub, hub as hubX, rim } from '../src/2026/measurements'
import {
  HubPassages,
  ReturnFlight,
  runTrajectories,
  trajectories,
} from '../tools/kickoff/trajectories'

test('quantiles include zero gaps, interpolate adjacent ranks and leave missing samples empty', () => {
  const samples = [2, 0, 1, 3]
  const result = distribution(samples)
  expect(result.n).toBe(4)
  expect(result.min).toBe(0)
  expect(result.p10).toBeCloseTo(0.3)
  expect(result.median).toBe(1.5)
  expect(result.mean).toBe(1.5)
  expect(result.p90).toBeCloseTo(2.7)
  expect(result.p95).toBeCloseTo(2.85)
  expect(result.max).toBe(3)
  expect(samples).toEqual([2, 0, 1, 3])
  expect(distribution([0]).median).toBe(0)
  expect(distribution([]).median).toBeNull()
  expect(() => distribution([NaN])).toThrow()
})

test('motion distinguishes a round trip, a missing step, a gate and robot zero', () => {
  const tracker = new PieceMotion()
  const p = { id: 11, kind: 'sample', position: [0, 0, 0], velocity: [0, 0, 0] } as const
  tracker.sample(0, p)
  tracker.sample(1, { ...p, position: [0, 3, 4], velocity: [0.06, 0, 0], holder: 0 })
  tracker.sample(2, p)
  tracker.sample(4, { ...p, position: [12, 0, 0], gate: 'stand' })
  expect(tracker.bodies.get(11)).toMatchObject({
    samples: 4,
    heldSamples: 1,
    gatedSamples: 1,
    activeSamples: 1,
    maxStepM: 5,
    pathM: 10,
    peakSpeedMps: 0.06,
    maxDisplacementM: 12,
    firstStep: 0,
    lastStep: 4,
  })
  expect(() => tracker.sample(4, p)).toThrow(/Repeated/)
  expect(() => tracker.sample(5, { ...p, velocity: [NaN, 0, 0] })).toThrow(/Invalid/)
})

test('the descending centre crosses once, including an endpoint exactly on the plane', () => {
  const hit = descent([1, 3, 7], [5, -1, 3], 2, 1, 0.2)!
  expect(hit.position).toEqual([2, 2, 6])
  expect(hit.timeS).toBeCloseTo(0.85)
  expect(descent([0, 1, 0], [0, 3, 0], 2, 1, 0.2)).toBeUndefined()
  expect(descent([0, 3, 0], [0, 2, 0], 2, 1, 0.2)).toBeUndefined()
  expect(descent([0, 2, 0], [0, 1, 0], 2, 1.2, 0.2)?.timeS).toBe(1)
})

test('landing is at first contact, accounting for radius, gravity and the last partial step', () => {
  // A ball moving at 2 m/s horizontally and -3 m/s vertically takes
  // 10 ms to travel 30.4903325 mm to a horizontal support.
  const sample = landing([1, 0.1054903325, 2], [2, -3, -1], 0.075, 2, 1 / 60)
  expect(sample.timeS).toBeCloseTo(2 - 1 / 60 + 0.01, 9)
  expect(sample.position[0]).toBeCloseTo(1.02, 9)
  expect(sample.position[1]).toBeCloseTo(0.075, 9)
  expect(sample.position[2]).toBeCloseTo(1.99, 9)
  expect(landing([1, 0.074, 2], [0, -0.2, 0], 0.075, 2, 1 / 60).timeS).toBeCloseTo(2 - 1 / 60, 8)
  expect(landing([1, 0.085, 2], [0, -0.01, 0], 0.075, 2, 1 / 60).timeS).toBe(2)
})

test('returns can overtake, rebound, leave together and reuse an ID after the fresh signal clears', () => {
  const hub = new HubPassages()
  hub.enter(10, 'blue', 1, 4)
  hub.enter(11, 'blue', 1.1, 8)
  hub.enter(10, 'blue', 1.5, 4)
  hub.observe(11, 'blue', 2, false)
  hub.observe(11, 'blue', 2.1, false)
  hub.observe(10, 'blue', 2.2, false)
  expect(hub.entries).toHaveLength(2)
  expect(hub.entries[0].entryS).toBe(1)
  expect(hub.entries[0].reentries).toBe(1)
  expect(hub.entries[0].counterS).toBe(2.2)
  expect(hub.entries[0].counterGapS).toBeCloseTo(0.2)
  expect(hub.entries[1].counterS).toBe(2)
  hub.observe(10, 'blue', 3, true)
  hub.enter(10, 'red', 5, 200)
  hub.clear(10)
  hub.enter(10, 'red', 7, 320)
  hub.enter(12, 'red', 7.1, 330)
  hub.observe(10, 'red', 8, false)
  hub.observe(12, 'red', 8, false)
  expect(hub.entries[2].counterS).toBeUndefined()
  expect(hub.entries[3].counterS).toBe(8)
  expect(hub.entries[3].counterGapS).toBeUndefined()
  expect(hub.entries[4].counterGapS).toBe(0)
  expect(hub.processed).toEqual({ blue: 2, red: 2 })
  hub.observe(13, 'red', 9, false)
  expect(hub.unpaired).toEqual([{ id: 13, side: 'red', counterS: 9, counterGapS: 1 }])
  expect(hub.entries).toHaveLength(5)
})

test('a brief collision after the outlet interrupts both returns even if the balls separate in one step', () => {
  const x = hubX + halfHub
  const knock: Knock = {
    piece: 0,
    other: { type: 'piece', id: 1 },
    impulse: 0.06,
    at: [x + 0.01, 0.7, 4],
    fresh: true,
  }
  const frame = { time: 2, dt: 1 / 60, contacts: () => [], knocks: [knock] }
  for (const id of [0, 1, 2]) {
    const flight = new ReturnFlight('blue', { lane: 1 })
    const ended = flight.sample(
      frame,
      id,
      [x - 0.02, 0.71, 4],
      [x + 0.02, 0.7, 4],
      [2, -1, 0],
      0.075,
    )
    expect(ended).toBe(id !== 2)
    expect(flight.outlet.interrupted).toEqual(
      id === 2 ? undefined : { timeS: 2, other: { type: 'piece', id: 1 - id } },
    )
    expect(flight.outlet.landing).toBeUndefined()
  }
})

test('proximity and weak loads stay possible. Repeated or reversed knocks share a peak', () => {
  const tracker = new AirbornePairs(0.02)
  const pair = new Map([
    [1, 2.2],
    [2, 1.6],
  ])
  const knock = (piece: number, impulse: number): Knock => ({
    piece,
    other: { type: 'piece', id: 3 - piece },
    impulse,
    fresh: true,
    at: [0, 2, 0],
  })
  const frame: Pick<RigidWorld, 'time' | 'knocks' | 'touching'> = {
    time: 1,
    knocks: [],
    touching: (id) => [{ type: 'piece', id: 3 - id }],
  }
  tracker.sample(frame, pair)
  tracker.sample({ ...frame, time: 2, knocks: [knock(2, 0.01)] }, pair)
  expect(tracker.encounters).toHaveLength(1)
  expect(tracker.encounters[0].confirmed).toBe(false)
  tracker.sample({ ...frame, time: 3, knocks: [knock(2, 0.03), knock(1, 0.1)] }, pair)
  tracker.sample({ ...frame, time: 4, knocks: [knock(1, 0.04)] }, pair)
  expect(tracker.encounters).toEqual([
    {
      pair: [1, 2],
      firstS: 1,
      lastS: 4,
      peakS: 3,
      peakNs: 0.1,
      heightM: 1.6,
      confirmed: true,
    },
  ])
  // Either an excluded piece or a concurrent field impact disqualifies the pair.
  tracker.sample({ ...frame, time: 5, knocks: [knock(1, 1)] }, new Map([[1, 1.4]]))
  tracker.sample(
    {
      ...frame,
      time: 6,
      knocks: [knock(1, 1), { ...knock(2, 1), other: { type: 'fixture', id: 'wall' } }],
    },
    pair,
  )
  tracker.sample(
    { ...frame, time: 7, touching: () => [{ type: 'robot', id: 2, link: 'base' }] },
    pair,
  )
  expect(tracker.encounters).toHaveLength(1)
  tracker.sample({ ...frame, time: 8 }, pair)
  expect(tracker.encounters[1].confirmed).toBe(false)
})

test('actual airborne Fuel impacts confirm a pair from the solver impulse', async () => {
  await loadPhysics()
  const world = new RigidWorld({ ...emptyField, rate: 60, pieces: { fuel: pieces.fuel.spec } })
  try {
    const a = world.add('fuel', { position: [0, 2, 0], velocity: [5, 0, 0] })
    const b = world.add('fuel', { position: [0.45, 2, 0], velocity: [-5, 0, 0] })
    const pairs = new AirbornePairs(0.02)
    let peak = 0
    for (let tick = 0; tick < 8; tick++) {
      const before = [a, b].map((id) => world.get(id)!.position[1])
      world.step()
      const heights = new Map(
        [a, b].map((id, i) => [id, Math.min(before[i], world.get(id)!.position[1])]),
      )
      pairs.sample(world, heights)
      for (const hit of world.knocks)
        if (hit.other.type === 'piece') peak = Math.max(peak, hit.impulse)
    }
    expect(peak).toBeGreaterThan(0.02)
    expect(pairs.encounters).toHaveLength(1)
    expect(pairs.encounters[0].confirmed).toBe(true)
    expect(pairs.encounters[0].peakNs).toBe(peak)
    expect(pairs.encounters[0].heightM).toBeGreaterThan(1.8)
  } finally {
    world.free()
  }
})

test('CLI rejects ambiguous runs and emits valid empty distributions before the first shot', async () => {
  for (const seed of ['-1', '2.1', '4294967296', '1,1', '0,', '']) {
    await expect(runTrajectories(['--seed=' + seed])).rejects.toThrow()
  }
  for (const seconds of ['0.001', 'NaN', '167', 'Infinity']) {
    await expect(runTrajectories(['--seconds', seconds])).rejects.toThrow()
  }
  const report = JSON.parse(
    await runTrajectories(['--seed', '0,1', '--seconds', '0.025', '--json']),
  )
  expect(report.runs.map((r: { seed: number }) => r.seed)).toEqual([0, 1])
  expect(report.ticks).toBe(1)
  expect(report.seconds).toBe(1 / 60)
  expect(report.summary.launches).toBe(0)
  expect(report.summary.distributions.flightS.median).toBeNull()
})

test('the motion export contains all loose bodies, restarts IDs for each seed and preserves existing data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fuel-'))
  try {
    const file = join(dir, 'travel.csv')
    const args = ['--seed', '13,12', '--seconds', '0.025', '--motion-csv', file]
    await runTrajectories(args)
    const [header, ...lines] = (await readFile(file, 'utf8')).trim().split('\n')
    expect(lines.length).toBe(1008)
    expect(new Set(lines.map((s) => s.split(',').slice(0, 2).join('/'))).size).toBe(1008)
    const columns = header.split(',')
    expect(lines.every((s) => s.split(',').length === columns.length)).toBeTrue()
    expect(lines.every((s) => s.split(',').slice(10, 13).join(',') === '2,0,0')).toBeTrue()
    await expect(runTrajectories(args)).rejects.toThrow(/exist/i)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})

test('the match joins six real shooters to first descents and the game counter at 60 Hz', async () => {
  const {
    rate,
    ticks,
    minHeightM,
    minImpulseNs,
    summary,
    runs: [run],
  } = await trajectories([12], 5)
  expect(rate).toBe(60)
  expect(ticks).toBe(300)
  expect(run.fuel).toBe(504)
  expect(run.bodies).toHaveLength(run.fuel)
  expect(
    run.bodies.every((b) => b.samples === ticks + 1 && !b.heldSamples && !b.gatedSamples),
  ).toBeTrue()
  expect(run.bodies.every((b) => b.pathM + 1e-8 >= b.maxDisplacementM)).toBeTrue()
  expect(run.bodies.reduce((n, b) => n + b.exits, 0)).toBe(summary.launches)
  expect(run.bodies.reduce((n, b) => n + b.uncommanded, 0)).toBe(summary.uncommanded)
  expect(run.movedDiameter).toBeGreaterThan(0)
  expect(run.aboard).toBeGreaterThanOrEqual(run.uniqueLaunched)
  expect(new Set(run.launches.map((s) => s.robot)).size).toBe(6)
  expect(run.uniqueLaunched).toBe(new Set(run.launches.map((s) => s.id)).size)
  expect(new Set(run.launches.map((s) => [s.id, s.tick].join('/'))).size).toBe(summary.launches)
  expect(summary.descents).toBeGreaterThan(0)
  expect(summary.processed).toBeGreaterThan(0)
  expect(summary.paired).toBe(summary.processed)
  expect(run.scored).toEqual(run.processed)
  expect(summary.distributions.entryToCounterS.n).toBe(summary.paired)
  expect(summary.distributions.flightS.n).toBe(summary.descents)
  expect(summary.distributions.allFreeSpeedMps.n).toBe(summary.free)
  const feeding = run.launches.filter((s) => s.volley !== null)
  const groups = new Set(feeding.map((s) => s.robot + '/' + s.volley))
  const instants = new Set(feeding.map((s) => s.robot + '/' + s.tick))
  expect(summary.distributions.exitGapS.n).toBe(feeding.length - groups.size)
  expect(summary.sameTickGaps).toBe(feeding.length - instants.size)
  for (const shot of run.launches) {
    if (!shot.lip) continue
    expect(shot.free!.timeS).toBeGreaterThanOrEqual(shot.tick / rate - 1e-8)
    expect(shot.free!.velocity[1]).toBeGreaterThan(0)
    expect(shot.lip.position[1]).toBeCloseTo(rim, 10)
    expect(shot.lip.flightS).toBeCloseTo(shot.lip.timeS - shot.free!.timeS, 10)
    expect(shot.lip.flightS).toBeGreaterThan(0)
    expect(shot.free!.apexM).toBeGreaterThanOrEqual(rim)
  }
  for (const entry of run.entries) {
    if (entry.counterS === undefined) continue
    expect(entry.counterS).toBeGreaterThan(entry.entryS)
    expect(entry.counterS * rate).toBeCloseTo(Math.round(entry.counterS * rate), 8)
    if (entry.shotTick !== undefined)
      expect(run.launches.some((s) => s.tick === entry.shotTick && s.id === entry.id)).toBe(true)
  }
  const returns = run.entries.flatMap((e) => e.outlet ?? [])
  expect(returns).toHaveLength(summary.processed)
  expect(returns.every((e) => Number.isInteger(e.lane) && e.lane >= 0 && e.lane < 4)).toBeTrue()
  const departures = returns.flatMap((e) => e.exit ?? [])
  expect(departures.length).toBeGreaterThan(0)
  expect(departures.length).toBe(summary.distributions.entryToOutletS.n)
  const clear = returns.flatMap((e) => e.landing ?? [])
  expect(clear.length).toBeGreaterThan(0)
  expect(clear.length).toBe(summary.distributions.outletToCarpetS.n)
  for (const { exit, landing, interrupted } of returns) {
    if (interrupted) expect(landing).toBeUndefined()
    if (!landing) continue
    expect(exit).toBeDefined()
    expect(landing.timeS).toBeGreaterThan(exit!.timeS)
    expect(landing.speedMps).toBeCloseTo(landing.travelM / (landing.timeS - exit!.timeS), 10)
  }
  for (const encounter of run.encounters) {
    expect(encounter.heightM).toBeGreaterThanOrEqual(minHeightM)
    expect(encounter.confirmed).toBe(encounter.peakNs >= minImpulseNs)
  }

  // Check the raw exits and every claimed impact against a fresh, uninstrumented match.
  const reference = new Match({ seed: run.seed, auto: true })
  try {
    const { world } = reference.simulation
    const exits = []
    const aboard = new Map<number, Set<number>>()
    let hopperTicks = 0
    let verified = 0
    for (let tick = 1; tick <= ticks; tick++) {
      reference.step(neutral)
      for (const { id, side, counterS, outlet } of run.entries) {
        if (!outlet) continue
        if (counterS === world.time) expect(outlet.lane).toBe(reference.counters.outlet(id)!)
        if (
          outlet.exit &&
          outlet.exit.timeS > world.time - world.dt &&
          outlet.exit.timeS <= world.time
        ) {
          const x = world.get(id)!.position[0]
          expect(along(side, x)).toBeGreaterThanOrEqual(hubX + halfHub)
        }
        if (outlet.landing && Math.ceil(outlet.landing.timeS * rate) === tick)
          expect(world.get(id)!.position[1]).toBeLessThan(0.17)
      }
      for (const [robot, mag] of reference.magazines.entries()) {
        for (const id of mag.inside) {
          const seats = aboard.get(id) ?? new Set<number>()
          seats.add(robot)
          aboard.set(id, seats)
          hopperTicks++
        }
        const commands = mag.robot.requestedTreads
        const hoodCommanded = mag.robot.spec.rollers.some(
          (r, i) => r.link === 'hood' && commands[i] !== 0,
        )
        for (const id of mag.exits) exits.push({ id, robot, tick, hoodCommanded })
      }
      for (const event of run.encounters) {
        if (!event.confirmed || event.peakS !== world.time) continue
        const [a, b] = event.pair
        const observed = world.knocks.some(
          ({ piece, other, impulse }) =>
            other.type === 'piece' &&
            impulse === event.peakNs &&
            ((piece === a && other.id === b) || (piece === b && other.id === a)),
        )
        if (observed) verified++
      }
    }
    expect(
      run.launches.map(({ id, robot, tick, hoodCommanded }) => ({
        id,
        robot,
        tick,
        hoodCommanded,
      })),
    ).toEqual(exits)
    expect(aboard.size).toBe(run.aboard)
    expect([...aboard.values()].filter((s) => s.size > 1).length).toBe(run.multipleHoppers)
    expect(run.bodies.reduce((n, b) => n + b.hopperTicks, 0)).toBe(hopperTicks)
    for (const b of run.bodies) expect(b.hoppers).toEqual([...(aboard.get(b.id) ?? [])])
    expect(verified).toBe(summary.confirmed)
    expect(run.processed).toEqual(reference.counters.processed)
    expect(run.worldHash).toBe(world.hash())
  } finally {
    reference.dispose()
  }
}, 30000)
