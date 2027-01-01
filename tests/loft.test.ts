import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { loadPhysics, varyRobot } from '../shared/physics/rigid'
import { add, relative } from '../shared/physics/rigid/math'
import { checkRobot, readRobotSpec, solveLinks, mounted } from '../shared/robot'
import { sweepClearance } from '../shared/robot/clearance'
import { Trial } from '../shared/trial'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { bank, loft, LoftFeeder } from '../src/2026/loft'
import { inch, rim } from '../src/2026/measurements'
import { elevation, folded, hopper, robot } from '../src/2026/robot'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import {
  describe,
  freshRigSample,
  pairedSample,
  querySample,
  restore,
  trialSample,
} from '../src/bench/setup'
import { trialSetup } from '../src/bench/trials'
import { allowance, film, fire, startHeight } from '../tools/kickoff/loft'

await loadPhysics()

test('Loft imports as a separate free-transport robot without changing Peregrine', () => {
  expect(robot.id).toBe('peregrine')
  expect(robot.joints.find((j) => j.id === 'hood')!.max).toBe(elevation('lob'))
  expect((elevation('lob') * 180) / Math.PI).toBeCloseTo(64)
  expect(robot.rollers.filter((r) => r.link === 'hood')).toHaveLength(2)
  expect(robot.poses.loft).toBeUndefined()
  expect(checkRobot(loft)).toEqual([])
  const { spec, problems } = readRobotSpec(JSON.parse(JSON.stringify(loft)))
  expect(problems).toEqual([])
  expect(spec!.appearance).toBe('competition')
  expect(spec!.transport).toBe('free')
  expect(spec!.pockets).toEqual([])
  expect(spec!.shots).toBeUndefined()
  expect(spec!.rollers.length).toBeLessThanOrEqual(40)
  expect(spec!.rollers.filter((r) => r.link === 'hood')).toHaveLength(6)
  for (const name of spec!.manualStrokes!) {
    for (const r of spec!.rollers) {
      const duty = r.strokes?.[name]
      expect(duty !== undefined && duty >= 0 && duty <= 1).toBe(true)
    }
  }
})

test('six supported shafts clear each other, the baffle and the retracted mechanism', async () => {
  const links = new Set([...loft.colliders, ...loft.shell!, ...loft.rollers].map((c) => c.link))
  links.delete('hood')
  const pairs = [...links].map((name) => ['hood', name] as const)
  for (const offset of [-0.0008, 0, 0.0008]) {
    const rig = varyRobot(loft, 0, { seed: 0, railOffset: [offset, offset] })
    const hood = rig.joints.find((j) => j.id === 'hood')!
    const wheels = rig.rollers.filter((r) => r.link === 'hood')
    for (const [i, r] of wheels.entries()) {
      const hardware = rig.colliders.find(
        (c) =>
          c.link === 'hood' && c.shape.type === 'cylinder' && c.at.every((v, k) => v === r.at[k]),
      )
      expect(hardware).toBeDefined()
      for (const other of wheels.slice(0, i))
        expect(Math.hypot(...add(other.at, r.at, -1)) - r.radius - other.radius).toBeGreaterThan(
          0.001,
        )
    }
    const path = [hood.min, hood.max].map((a, i) => ({ seconds: i, joints: [0, a, ...folded] }))
    const result = await sweepClearance(rig, path, { pairs, margin: 0.002, spacing: 0.001 })
    expect(result.status).toBe('clear')
    expect(result.samples).toBeGreaterThan(100)
    const links = solveLinks(rig, rig.poses.stow)
    for (const r of wheels) {
      const p = mounted(links, r).position
      expect(p.x + r.radius).toBeLessThan(hopper.baffle - 0.003)
      expect(p.y + r.radius).toBeLessThan(22.25 * inch)
    }
    const raised = solveLinks(rig, rig.poses.loft)
    expect(wheels.some((r) => mounted(raised, r).position.y + r.radius > 22.25 * inch)).toBe(true)
  }
})

test('unpowered hopper drops the same loose balls at rest and stays idle outside the zone', () => {
  const sim = makeSimulation(field, pieces, 47)
  try {
    const { world } = sim
    const bot = sim.addRobot(loft, { x: 8, z: 4, yaw: 0 }, 'loft')
    const feeder = new LoftFeeder('blue', bot, world)
    feeder.preload(8, 47)
    const balls = world.pieces
    const inside = balls.map((b) => {
      const shape = world.pieceSpec(b.id).body[0].shape
      if (shape.type !== 'ball') throw Error('Expected Fuel')
      expect(Math.hypot(...b.velocity, ...b.spin)).toBe(0)
      const p = relative(bot.link('hood'), b).position
      for (const r of bot.spec.rollers.filter((r) => r.link === 'hood'))
        expect(Math.hypot(p[0] - r.at[0], p[1] - r.at[1])).toBeGreaterThan(r.radius + shape.radius)
      return { p, r: shape.radius }
    })
    for (const [i, b] of inside.entries())
      for (const other of inside.slice(0, i))
        expect(Math.hypot(...add(other.p, b.p, -1))).toBeGreaterThan(b.r + other.r)
    for (let i = 0; i < 60; i++) {
      feeder.step(sim.bodies[0], true)
      expect(bot.requestedTreads.every((v) => v === 0)).toBe(true)
      sim.step([{ vx: 0, vz: 0, omega: 0 }])
      feeder.sample(balls)
      expect(feeder.exits).toEqual([])
      expect(
        balls.every((b) => world.get(b.id) === b && b.holder === undefined && b.gate === undefined),
      ).toBe(true)
    }
  } finally {
    sim.free()
  }
})

test('native and finer fields score through the outlet and compare only free tracks to 751', () => {
  for (const rate of [60, 120, 240]) {
    const result = fire({ rate, seed: 2 })
    expect(result.firstFeed).toBeGreaterThanOrEqual(0.64)
    expect(result.clashes).toBe(0)
    expect(result.distinct).toBeGreaterThanOrEqual(6)
    expect(result.pinched).toBeGreaterThanOrEqual(5)
    expect(result.maxDuty).toBeLessThanOrEqual(1)
    expect(result.processed).toBe(result.scored)
    expect(result.outlets).toHaveLength(result.scored)
    expect(result.scored).toBeGreaterThan(0)
    expect(result.clean).toBeGreaterThan(0)
    for (const s of result.shots) {
      expect(s.release.t).toBeGreaterThan(result.firstFeed)
      if (s.contact) expect(s.comparison).toBeUndefined()
      if (!s.comparison) continue
      expect(s.start!.p[1]).toBeCloseTo(startHeight, 10)
      expect(s.start!.t).toBeGreaterThanOrEqual(s.release.t)
      expect(s.apex!.v[1]).toBeCloseTo(0, 10)
      expect(s.end!.p[1]).toBeCloseTo(rim, 10)
      expect(s.end!.v[1]).toBeLessThan(0)
      expect(s.comparison.match).toBe(
        (Object.keys(film) as (keyof typeof film)[]).every(
          (k) => Math.abs(s.comparison!.measured[k] - film[k]) <= allowance[k],
        ),
      )
    }
    if (rate === 240) expect(result.fits).toBeGreaterThan(0)
  }
}, 100000)

test('bench serialization contains only the initial load and the actual drive and roller commands', () => {
  const q = {
    seed: 1752,
    rate: 120,
    control: 60,
    side: 'blue',
    range: 2.74,
    azimuth: -0.08,
    yaw: -0.005,
    radial: 0.15,
    seconds: 8.5,
  } as const
  const live = fire(q, true)
  expect(live.catalog).toBe('bench')
  // The preset can refer to the shared robot by ID. Exports include its full spec.
  const saved = JSON.parse(JSON.stringify(describe(live.setup!)))
  expect({ ...saved, robot: 'loft' }).toEqual(describe(trialSetup('loft-rising')!))
  const event = live.encounters.find((e) => e.confirmed)
  expect(event?.states).toHaveLength(2)
  expect(event!.heightM).toBeGreaterThan(1)
  expect(event!.heightM).toBeLessThan(rim)
  for (const { before } of event!.states!) expect(before.v[1]).toBeGreaterThan(5)
  expect(event!.peakNs).toBeGreaterThanOrEqual(0.05)
  for (const id of event!.pair) {
    const shot = live.shots.find((s) => s.id === id)!
    expect(shot.contact?.other).toBe('piece')
    expect(shot.comparison).toBeUndefined()
  }
  const restored = restore(saved)
  if (typeof restored === 'string') throw Error(restored)
  expect(restored.robot.look).toBe('competition')
  expect(restored.run!.changes).toEqual([])
  expect(restored.start.pieces).toHaveLength(8)
  expect(restored.start.pieces.every((b) => !b.velocity && !b.spin)).toBe(true)
  expect(restored.run!.log.some((row) => Math.hypot(row.command.vx, row.command.vz) > 0.04)).toBe(
    true,
  )
  const trial = new Trial(
    experiment(restored.place, restored.robot.spec, seasonPieces, restored.sample),
    restored.start,
    restored.run,
  )
  try {
    const byTick = new Map<number, typeof live.shots>()
    for (const shot of live.shots) {
      const tick = Math.round(shot.release.t * q.rate)
      byTick.set(tick, [...(byTick.get(tick) ?? []), shot])
    }
    const peaks = new Map<number, number>()
    let checked = 0
    let crossed = 0
    while (trial.repeat()) {
      for (const sample of event!.states!)
        for (const tick of [sample.before, sample.after]) {
          if (Math.round(tick.t * q.rate) !== trial.step) continue
          const b = trial.pieces.find((b) => b.id === sample.id)!
          expect(b.position).toEqual(tick.p)
          expect(b.velocity).toEqual(tick.v)
          crossed++
        }
      for (const shot of byTick.get(trial.step) ?? []) {
        const b = trial.pieces.find((p) => p.id === shot.id)!
        expect(b.position).toEqual(shot.release.p)
        expect(b.velocity).toEqual(shot.release.v)
        checked++
      }
      for (const b of trial.pieces) {
        if (b.holder !== undefined || b.gate !== undefined)
          throw Error('Fuel attached during replay')
        peaks.set(b.id, Math.max(peaks.get(b.id) ?? 0, b.position[1]))
      }
    }
    expect(crossed).toBe(4)
    expect(checked).toBe(live.shots.length)
    expect(checked).toBeGreaterThanOrEqual(5)
    for (const shot of live.shots.filter((s) => s.comparison))
      expect(peaks.get(shot.id)).toBe(shot.peak)
  } finally {
    trial.free()
  }
  expect(() => fire({ seed: 0, rate: 60 }, true)).toThrow()
  expect(() => fire({ seed: 0, rate: 120, stock: true }, true)).toThrow()
}, 100000)

test('a returning ball cannot trip the hood exit on its way down', () => {
  const r = fire({ seed: 75105, rate: 480, range: 2.72, azimuth: -0.56, yaw: 0.006, seconds: 5.25 })
  expect(r.distinct).toBe(8)
  expect(r.shots).toHaveLength(8)
  expect(r.shots.every((s) => s.release.v[1] > 0)).toBe(true)
}, 100000)

test('opt-in roller integration survives a new sample, a different rig, file load and exact replay', () => {
  const sample = querySample(new URLSearchParams('sample=typical&seed=75107&sweptTreads=1'))
  expect(sample).toEqual({ mode: 'typical', seed: 75107, sweptTreads: true })
  expect(() => querySample(new URLSearchParams('sweptTreads=auto'))).toThrow()
  expect(querySample(new URLSearchParams('trial=loft'), sample)).toEqual(sample)
  expect(querySample(new URLSearchParams('sweptTreads=0'), sample)).toEqual({
    mode: 'typical',
    seed: 75107,
  })
  expect(querySample(new URLSearchParams('seed=37'), sample)).toEqual({ ...sample, seed: 37 })
  const swapped = pairedSample(sample, loft, robot)!
  expect(swapped.shaftOrder).toEqual(loft.rollers.map((r) => r.id))
  expect(freshRigSample(swapped)).toEqual(sample)
  expect(trialSample('limits', '2', swapped)).toEqual({ ...swapped, mode: 'limits', seed: 2 })
  const live = fire(
    { seed: sample.seed, rate: 120, count: 3, seconds: 2.7, sweptTreads: true },
    true,
  )
  expect(live.shots.length).toBeGreaterThan(0)
  const saved = JSON.parse(JSON.stringify(describe(live.setup!)))
  expect(saved.sample).toEqual(sample)
  expect(typeof restore({ ...saved, sample: { ...sample, sweptTreads: 'false' } })).toBe('string')
  const replay = restore(saved)
  if (typeof replay === 'string') throw Error(replay)
  const run = (sweptTreads: boolean) => {
    const trial = new Trial(
      experiment(replay.place, replay.robot.spec, seasonPieces, { ...replay.sample!, sweptTreads }),
      replay.start,
      replay.run,
    )
    try {
      let checked = 0
      while (trial.repeat()) {
        if (!sweptTreads) continue
        for (const shot of live.shots)
          if (Math.round(shot.release.t * 120) === trial.step) {
            const ball = trial.pieces.find((p) => p.id === shot.id)!
            expect(ball.position).toEqual(shot.release.p)
            expect(ball.velocity).toEqual(shot.release.v)
            checked++
          }
      }
      if (sweptTreads) expect(checked).toBe(live.shots.length)
      return trial.hash()
    } finally {
      trial.free()
    }
  }
  expect(run(true)).not.toBe(run(false))
}, 100000)
