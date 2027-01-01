import { expect, test } from 'bun:test'
import { loadPhysics, Simulation } from '../shared/physics/rigid'
import { rate, sequence, Trial, type Start } from '../shared/trial'
import { makePrototype } from '../shared/robot/prototype'
import { prototypeTrial } from '../shared/trial/prototype'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, querySample, restore, type Setup } from '../src/bench/setup'
import { places } from '../src/bench/fields'
import { cargo, radius } from '../src/2022/cargo'
import { underBumper } from './rigid/otherGames'

await loadPhysics()

const robot = {
  ...underBumper,
  rollers: [
    { ...underBumper.rollers[0], at: [0.6, radius, 0] as const, wheels: [0] },
    underBumper.rollers[1],
  ],
}
const rig = { robot, place: places.empty, pieces: { cargo } }
const start: Start = {
  robot: { x: 0, z: 0, yaw: 0 },
  joints: [],
  pieces: [
    { kind: 'cargo', position: [0.73, radius, 0], rotation: [0, 0, 0, 1] },
    { kind: 'cargo', position: [1.5, 2, 0], rotation: [0, 0, 0, 1] },
  ],
}

test('one recorded control interval holds the command across all physics samples', () => {
  const physicsRate = 480
  const { run, hold } = sequence(robot)
  hold(10, [], { vx: 0.2, wheels: 'in' })
  const trial = new Trial({ ...rig, physicsRate }, start, run)
  const direct = new Simulation({
    ...rig.place.physics,
    walls: rig.place.walls,
    pieces: rig.pieces,
    rate: physicsRate,
  })
  try {
    const bot = direct.addRobot(robot, start.robot, [])
    for (const p of start.pieces) direct.world.add(p.kind, p)
    bot.intake()
    const loads = [0]
    const ticks: number[] = []
    while (trial.repeat(undefined, (k) => ticks.push(k))) {
      for (let n = 0; n < physicsRate / rate; n++) {
        direct.step([run.log[0].command])
        loads.push(bot.gripping[0]?.rollers[0] ?? 0)
      }
    }
    expect(ticks).toEqual(Array.from({ length: 40 }, (_, i) => i + 1))
    expect(trial.step).toBe(10)
    expect(trial.time).toBe(10 / rate)
    expect(trial.rollerTrace().rate).toBe(physicsRate)
    expect(trial.supportTrace()?.samples.length).toBe(41)
    expect(trial.flightTrace().flights[0].samples.length).toBe(41)
    expect(trial.flightTrace().rate).toBe(physicsRate)
    expect(Math.max(...loads)).toBeGreaterThan(0)
    expect(trial.rollerTrace().loads.map((row) => row[0])).toEqual(loads)
    expect(trial.pieces.map((p) => p.position)).toEqual(direct.world.pieces.map((p) => p.position))
    const hash = trial.hash(),
      trace = trial.rollerTrace()
    trial.rewind(2 / rate)
    expect(trial.rollerTrace().loads).toHaveLength(9)
    expect(trial.supportTrace()?.samples.length).toBe(9)
    expect(trial.flightTrace().flights[0].samples.length).toBe(9)
    while (trial.repeat()) {}
    expect(trial.hash()).toBe(hash)
    expect(trial.rollerTrace()).toEqual(trace)
  } finally {
    direct.free()
    trial.free()
  }
})

test('physics frequency survives a saved Bench setup and rejects unbounded work', () => {
  const spec = makePrototype()
  const sample = querySample(new URLSearchParams('sample=nominal&physicsRate=960'))
  const setup: Setup = {
    robot: { id: 'local-' + spec.id, spec, from: 'Test', look: 'shapes', loaded: true },
    ...prototypeTrial(spec),
    place: 'empty',
    pose: 'floor',
    piece: 'fuel',
    invented: [],
    sample,
  }
  const packed = describe(setup)
  const copy = restore(packed)
  if (typeof copy === 'string') throw new Error(copy)
  expect(copy.sample?.physicsRate).toBe(960)
  expect(experiment(copy.place, copy.robot.spec, seasonPieces, copy.sample).physicsRate).toBe(960)
  for (const invalid of [0, 60, 121, 123.5, 3840, Number.NaN]) {
    expect(() => querySample(new URLSearchParams('physicsRate=' + invalid))).toThrow()
    expect(typeof restore({ ...packed, sample: { ...sample, physicsRate: invalid } })).toBe(
      'string',
    )
    expect(() => new Trial({ ...rig, physicsRate: invalid }, start)).toThrow()
  }
})
