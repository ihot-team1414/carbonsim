import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gravity, loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { rate, Trial } from '../shared/trial'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, restore } from '../src/bench/setup'
import { inspectTrial, readTrial } from '../tools/check-trial'
import { exampleSetup } from '../tools/kickoff/example'

// The four measured parts suffice to exercise the recording without Python.
// Change the order, numbers and opening width relative to the full drawing.
function stock(id: string, at: Vec3, half: Vec3, surface = 'aluminum') {
  return { id, at, parts: [{ shape: { type: 'box', half }, surface }] }
}
const field = {
  version: 1,
  name: 'Practice',
  bounds: [-1, 4, -2, 2],
  fixtures: [
    { ...stock('cad-0001-paddle', [1.86, 1.2, 0], [0.003, 0.3, 0.28], 'plywood'), moving: true },
    stock('cad-0002-axle', [1.86, 1.51, 0], [0.008, 0.008, 0.3], 'steel'),
    stock('cad-0003-header', [1.63, 1.525, 0], [0.025, 0.025, 0.32]),
    stock('cad-0004-sill', [1.63, 0.875, 0], [0.025, 0.025, 0.32]),
  ],
}

test('a loose ball is picked up, thrown through both planes and strikes the moving paddle', async () => {
  const saved = describe(exampleSetup(field))
  const setup = restore(JSON.parse(JSON.stringify(saved)))
  if (typeof setup === 'string') throw new Error(setup)
  const { place, robot, invented, sample, start, run } = setup
  expect(sample).toEqual({ mode: 'nominal', seed: 37 })
  expect(robot.loaded).toBe(true)
  expect(invented[0].id).toBe(setup.piece)
  expect(start.pieces).toEqual([
    { kind: setup.piece, position: [1.2, 0.09, 0], rotation: [0, 0, 0, 1] },
  ])
  expect(run?.changes).toEqual([])
  const config = experiment(place, robot.spec, [...seasonPieces, ...invented], sample)
  expect(config.reactions).toBe(true)
  expect(config.place.sensors).toMatchObject([
    {
      id: 'gate',
      type: 'passage',
      pieceRadius: 'body',
      gates: [{ half: [0.32, 0.3] }, { half: [0.32, 0.3] }],
    },
  ])
  const paddle = 'cad-0001-paddle'
  await loadPhysics()
  const trial = new Trial(config, start, run)
  try {
    while (trial.repeat());
    expect(trial.events).toMatchObject([
      { type: 'gripped', piece: 1 },
      { type: 'released', piece: 1 },
      { type: 'scored', piece: 1, region: 'gate' },
    ])
    const release = trial.events[1]
    if (release.type !== 'released') throw new Error('Expected roller ejection')
    expect(release.speed).toBeGreaterThan(1)
    const score = trial.events[2].step
    expect(score).toBeGreaterThan(release.step)
    expect(trial.sample((score - 1) / rate).pieces[0].position[0]).toBeLessThan(1.655)
    expect(trial.sample(score / rate).pieces[0].position[0]).toBeGreaterThanOrEqual(1.655)
    const ticks = Array.from({ length: trial.step + 1 }, (_, step) => step / rate)
    const hit = ticks.findIndex((time) =>
      trial
        .reading(time)
        .contacts.some(
          ({ other, force }) => other.type === 'fixture' && other.id === paddle && force > 0,
        ),
    )
    expect(hit).toBeGreaterThan(score)
    const displacement = () =>
      ticks.map((time) => trial.sample(time).fixtures![paddle].position[0] - 1.86)
    const travel = displacement()
    expect(Math.max(...travel.slice(0, hit + 1))).toBeCloseTo(0, 8)
    expect(travel[hit + 1]).toBeGreaterThan(0)
    // Check the measured impulse against the small-angle solution for
    // this hanging panel. The finite hinge inertia reduces ball rebound.
    const { joint } = config.place.physics.fixtures!.find((f) => f.id === paddle)!
    if (joint?.type !== 'hinge') throw new Error('Expected a hanging paddle')
    const radius = joint.pivot![1] - 1.2
    const impulse = ticks
      .slice(hit, hit + 5)
      .flatMap((time) => trial.reading(time).contacts)
      .filter((c) => c.other.type === 'fixture' && c.other.id === paddle)
      .reduce((sum, c) => sum + (c.force / rate) * (joint.pivot![1] - c.at[1]), 0)
    const decay = joint.damping! / (2 * joint.inertia)
    const k = joint.stiffness! + joint.mass * gravity * radius
    const frequency = Math.sqrt(k / joint.inertia - decay ** 2)
    // The ball can come back off the sill, so look before that second hit.
    const ticksAfter = 10
    const t = ticksAfter / rate
    const angle =
      (impulse * Math.exp(-decay * t) * Math.sin(frequency * t)) / (joint.inertia * frequency)
    expect(impulse).toBeGreaterThan(0.14)
    expect(travel[hit + ticksAfter] / (radius * Math.sin(angle))).toBeWithin(0.9, 1.1)
    expect(travel.at(-1)).toBeCloseTo(0, 2)
    const hash = trial.hash()
    trial.rewind(3)
    while (trial.repeat());
    expect(trial.hash()).toBe(hash)
    expect(displacement()).toEqual(travel)
  } finally {
    trial.free()
  }
}, 120000)

test('a wide gap misses the pickup and a level throw misses the opening', async () => {
  const setup = exampleSetup(field)
  const wide = exampleSetup(field, { gap: 0.19 })
  expect(wide.run).toEqual(setup.run)
  const result = await inspectTrial(setup, wide.robot.spec)
  expect(result.events).toHaveLength(0)
  expect(result.peakRollerForce).toBe(0)
  const low = await inspectTrial(exampleSetup(field, { angle: 0 }))
  expect(low.events.map((e) => e.type)).toEqual(['gripped', 'released'])
}, 120000)

test.skipIf(process.env.KICKOFF_STEP !== '1')(
  'STEP to Bench to robot CAD and CSV works offline',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'kickoff-example-'))
    const dir = join(root, 'Practice gate')
    const file = (name: string) => join(dir, name)
    const text = (name: string) => readFileSync(file(name), 'utf8')
    const generate = () =>
      Bun.spawnSync([process.execPath, 'tools/kickoff/example.ts', '-o', dir], {
        env: { ...process.env, UV_OFFLINE: '1' },
      })
    try {
      const result = generate()
      expect(result.exitCode, result.stderr.toString()).toBe(0)
      expect(text('gate.step')).toContain('ISO-10303-21')
      expect(text('robot.step')).toContain('Roller left')
      expect(text('robot.FCMacro')).toContain('Part::Cylinder')
      const recording = text('shot.bench.json')
      expect(recording).not.toContain(root)
      const saved = JSON.parse(recording)
      expect(saved.place).toEqual(JSON.parse(text('gate.field.json')))
      expect(saved.robot).toEqual(JSON.parse(text('robot.json')))
      const setup = await readTrial(file('shot.bench.json'))
      if (typeof setup.place === 'string') throw new Error('Missing field drawing')
      const { fixtures, joints, mesh } = setup.place.package
      expect(fixtures).toHaveLength(10)
      const paddle = fixtures.find((f) => f.moving)!
      expect(paddle.parts[0].surface).toBe('plywood')
      expect(mesh!.groups.find((g) => g.fixture === paddle.id)?.count).toBe(36)
      expect(joints![0]).toMatchObject({ id: paddle.id, type: 'hinge', pivot: [1.86, 1.51, 0] })
      expect(joints![0].mass).toBeCloseTo(1.2096, 6)
      const trial = await inspectTrial(setup)
      expect(trial.events.map((e) => e.type)).toEqual(['gripped', 'released', 'scored'])
      expect(trial.clashTicks).toBe(0)
      const rows = (name: string) =>
        text(name)
          .trim()
          .split('\n')
          .slice(1)
          .map((row) => row.split(',').map(Number))
      const trace = rows('flight.csv')
      expect(trace.length).toBe(trial.steps + 1)
      expect(rows('rollers.csv').length).toBe(trace.length)
      expect(trace.find((row) => row[5] > 0)![0]).toBeGreaterThan(trial.events[2].step)
      expect(Math.max(...trace.map((row) => row[6]))).toBeGreaterThan(5)
      expect(trace.at(-1)![6]).toBeCloseTo(0, 6)
      expect(generate().exitCode).not.toBe(0)
      expect(text('shot.bench.json')).toBe(recording)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  120000,
)
