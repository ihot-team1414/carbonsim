import { afterEach, expect, test } from 'bun:test'
import * as T from 'three'
import { makeSimulation, MatchSession, neutral, type Season } from '../../shared/game'
import {
  mechanismOf,
  RigidWorld,
  softRod,
  solidPoses,
  Track,
  turn,
  type PieceSpec,
  type Pose,
  type WorldSpec,
} from '../../shared/physics/rigid'
import type { LinkFlex, RobotSpec } from '../../shared/robot'
import { createFrcMaterials } from '../../shared/view/frcMaterials'
import { gameBatches } from '../../shared/view/gameBatches'
import { matchRobot } from '../../shared/view/gameRobot'
import { forklift, spool } from './otherGames'

const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((w) => w.free()))
function open(spec: WorldSpec = { pieces: {} }) {
  const world = new RigidWorld(spec)
  worlds.push(world)
  return world
}
const origin = { x: 0, z: 0, yaw: 0 }
const mount: LinkFlex = {
  link: 'lift',
  mass: 1.8,
  center: [0.18, 0.03, 0.1],
  inertia: 0.13,
  stiffness: 17400,
  damping: 130,
  travel: 0.06,
  angularStiffness: 650,
  angularDamping: 8,
  angularTravel: 0.18,
}
// Spring order deliberately differs from joint order. The hand rides the lift.
const flexible: RobotSpec = {
  ...forklift,
  joints: [
    ...forklift.joints,
    {
      ...forklift.joints[0],
      id: 'hand',
      parent: 'lift',
      origin: [0.42, 0.13, 0],
      follows: { joint: 'lift', ratio: 0.5 },
    },
  ],
  flex: [{ ...mount, link: 'hand', mass: 0.7 }, mount],
}
function near(actual: Pose, expected: Pose) {
  actual.position.forEach((v, i) => expect(v).toBeCloseTo(expected.position[i], 6))
  actual.rotation.forEach((v, i) => expect(v).toBeCloseTo(expected.rotation[i], 6))
}

test('recorded local flex moves the drawn hand through a seek, cut and independent continuation', () => {
  const world = open()
  const robot = world.addRobot(flexible, origin, 'low')
  const track = new Track()
  track.record(world)
  robot.aim('high')
  robot.intake()
  robot.drive({ x: 0.026, z: 0.013, yaw: 0.04, pitch: 0.01 })
  world.step()
  track.record(world)
  track.record(world)
  const time = world.time
  const packed = structuredClone(track.pack())
  expect(packed.robots[0].deflections!.times).toHaveLength(2)
  const replay = Track.from(packed)
  const end = replay.robot(0, time)
  expect(end.treads).toEqual(robot.treads)
  expect(end.joints).toEqual(robot.joints.map(Math.fround))
  expect(Math.abs(robot.deflections[0].rotation[1])).toBeGreaterThan(0.01)
  expect(Math.abs(robot.deflections[1].displacement[0])).toBeGreaterThan(0.005)
  for (const link of ['base', 'lift', 'hand']) near(end.links[link], robot.link(link))
  const mid = replay.robot(0, time / 2)
  for (const [i, reading] of robot.deflections.entries()) {
    const half = mid.deflections![i]
    expect(half.link).toBe(reading.link)
    for (const key of ['displacement', 'rotation', 'velocity', 'spin', 'force', 'moment'] as const)
      expect([...half[key]]).toEqual(reading[key].map((n) => Math.fround(n) / 2))
    expect(half.elastic).toBe(Math.fround(reading.elastic) / 2)
    expect(half.kinetic).toBe(Math.fround(reading.kinetic) / 2)
  }
  const m = mechanismOf(flexible)
  const hand = m.indexOf('hand')
  near(mid.links.hand, m.solve(mid.chassis, mid.joints, mid.deflections)[hand])
  expect(mid.links.hand).not.toEqual(m.solve(mid.chassis, mid.joints)[hand])
  const paint = createFrcMaterials()
  const view = matchRobot(flexible, paint, 'blue', 1, () => {})
  try {
    for (const frame of [end, mid, replay.robot(0, 0), end]) {
      view.pose(frame)
      const link = view.root.getObjectByName('hand')!
      const expected = frame.links.hand
      expect(
        link.getWorldPosition(new T.Vector3()).distanceTo(new T.Vector3(...expected.position)),
      ).toBeLessThan(1e-7)
      expect(
        link.getWorldQuaternion(new T.Quaternion()).angleTo(new T.Quaternion(...expected.rotation)),
      ).toBeLessThan(1e-7)
    }
  } finally {
    view.dispose()
    paint.dispose()
  }
  const branch = Track.from(packed)
  branch.cut(time / 2)
  expect(branch.robot(0, time)).toEqual(mid)
  world.step()
  branch.record(world)
  expect(branch.robot(0, time / 2)).toEqual(mid)
  expect(replay.robot(0, time)).toEqual(end)
  expect(replay.sample(0)).toEqual(track.sample(0))
})

test('legacy rigid poses remain readable before the first flex sample in a continuation', () => {
  const world = open()
  const robot = world.addRobot(flexible, origin, 'low')
  const track = new Track()
  robot.drive({ ...origin, x: 0.02 })
  world.step()
  track.record(world)
  const legacy = track.pack()
  delete legacy.robots[0].deflections
  const replay = Track.from(legacy)
  const before = replay.robot(0, world.time)
  expect(before).not.toHaveProperty('deflections')
  expect(before.links.hand).not.toEqual(robot.link('hand'))
  world.step()
  replay.record(world)
  expect(replay.robot(0, legacy.end)).toEqual(before)
  near(replay.robot(0, world.time).links.hand, robot.link('hand'))
  replay.cut(legacy.end)
  expect(replay.pack()).toEqual(legacy)
})

const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.075 } }],
  mass: 0.2,
  inertia: [0.00045, 0.00045, 0.00045],
  material: { friction: 0.5, restitution: 0.6 },
  skin: { stiffness: 5000 },
}
const variation = { seed: 34, profiles: { ball: { size: [0.8, 1.2], mass: [0.6, 1.5] } } } as const

test('a field of varied balls keeps one scale per id and one draw through removals and rewind', () => {
  const world = open({ pieces: { ball }, variation })
  const ids = Array.from({ length: 504 }, (_, i) =>
    world.add('ball', { position: [(i % 36) * 0.25, 1, Math.floor(i / 36) * 0.25] }),
  )
  const track = new Track()
  track.record(world)
  world.step()
  world.remove(ids[0])
  track.record(world)
  const packed = track.pack()
  expect(packed.pieces.every(({ lane }) => lane.width === 8)).toBeTrue()
  const replay = Track.from(structuredClone(packed))
  const all = replay.sample(0).pieces
  expect(new Set(all.map((p) => p.scale)).size).toBe(ids.length)
  const paint = createFrcMaterials()
  const batches = gameBatches(
    { ball: { name: 'Ball', spec: ball, material: 'foam', style: 'fuel' } },
    paint,
  )
  try {
    for (const states of [all, replay.sample(world.time).pieces, all]) {
      batches.show(states)
      expect(batches.root.children).toHaveLength(1)
      const mesh = batches.root.children[0] as T.InstancedMesh
      expect(mesh.count).toBe(states.length)
      const index = states.findIndex((p) => p.id === ids[243])
      const state = states[index]
      const shape = world.pieceSpec(state.id).body[0].shape
      if (shape.type !== 'ball') throw new Error('Expected ball')
      const matrix = new T.Matrix4()
      mesh.getMatrixAt(index, matrix)
      expect(new T.Vector3().setFromMatrixScale(matrix).x * 0.075).toBeCloseTo(shape.radius, 7)
      expect(matrix.elements[12]).toBeCloseTo(state.position[0], 6)
    }
  } finally {
    batches.dispose()
    paint.dispose()
  }
})

test('compound and bent solids scale about the recorded origin, including their offsets', () => {
  const rod = { ...spool, ...softRod(0.36, 0.018, { young: 4e5 }, 4) }
  for (const [spec, size] of [
    [spool, 0.75],
    [rod, 1.25],
  ] as const) {
    const world = open({
      pieces: { item: spec },
      variation: { seed: 1, profiles: { item: { size: [size, size] } } },
    })
    const id = world.add('item', {
      position: [3, 2.5, -1],
      rotation: turn([0, 0, 1], 0.5),
      ...(spec.bends && { bend: [0, 0, -0.44, 0, 0, -0.25, 0, 0, 0.25, 0, 0, 0.44] }),
    })
    const track = new Track()
    track.record(world)
    const varied = Track.from(track.pack()).piece(id, 0)!
    const nominal = { ...varied }
    delete nominal.scale
    const paint = createFrcMaterials()
    const batches = gameBatches({ item: { name: 'Item', spec, material: 'foam' } }, paint)
    try {
      for (const state of [varied, nominal, varied]) {
        batches.show([state])
        const physical = state === varied ? world.pieceSpec(id) : spec
        const solids = solidPoses(physical, state)
        for (const [i, expected] of solids.entries()) {
          const mesh = batches.root.children[i] as T.InstancedMesh
          const actual = new T.Matrix4()
          mesh.getMatrixAt(0, actual)
          const expectedMatrix = new T.Matrix4().compose(
            new T.Vector3(...expected.position),
            new T.Quaternion(...expected.rotation),
            new T.Vector3().setScalar(state === varied ? size : 1),
          )
          actual.elements.forEach((v, j) => expect(v).toBeCloseTo(expectedMatrix.elements[j], 6))
        }
      }
    } finally {
      batches.dispose()
      paint.dispose()
    }
  }
})

test('rigid and nominal tracks have no extra payload and reject a different specimen on resume', () => {
  const track = new Track()
  const world = open({ pieces: { ball } })
  world.addRobot(forklift, origin, 'low')
  world.add('ball')
  track.record(world)
  const packed = track.pack()
  expect(packed.pieces[0]).not.toHaveProperty('scale')
  expect(packed.robots[0]).not.toHaveProperty('deflections')
  for (const state of [track.live(world), Track.from(packed).sample(0)]) {
    expect(state.pieces[0]).not.toHaveProperty('scale')
    expect(state.robots[0]).not.toHaveProperty('deflections')
  }
  const heavier = open({
    pieces: { ball },
    variation: { seed: 3, profiles: { ball: { mass: [1.2, 1.2] } } },
  })
  heavier.addRobot(forklift, origin, 'low')
  const id = heavier.add('ball')
  expect(heavier.pieceSpec(id).mass).toBeGreaterThan(ball.mass)
  track.record(heavier)
  expect(track.pack()).toEqual(packed)
  const other = open({ pieces: { ball }, variation })
  other.addRobot(forklift, origin, 'low')
  other.add('ball')
  expect(() => track.record(other)).toThrow(/Piece 1 changed identity/)
  expect(track.pack()).toEqual(packed)
})

test('live match frames detach spring state and include a new specimen before the next replay tick', () => {
  const season: Season = {
    name: 'Test',
    year: 2030,
    objective: 'Lift',
    controls: { assist: 'Assist', eject: 'Out', intake: 'In' },
    poses: ['low', 'high'],
    field: { walls: { bounds: [-6, 6, -6, 6] }, fixtures: [], variation },
    pieces: { ball: { name: 'Ball', spec: ball, material: 'foam' } },
    duration: 1,
    robot: flexible,
    create() {
      const simulation = makeSimulation(this.field, this.pieces)
      simulation.addRobot(this.robot, origin, 'low')
      return {
        simulation,
        sides: ['blue'],
        step: (input) => simulation.step([input]),
        score: () => ({ red: 0, blue: 0, status: '', phase: 'play' }),
        dispose: () => simulation.free(),
      }
    },
  }
  const session = new MatchSession(season, { auto: false, seed: 0 })
  try {
    const world = session.match.simulation.world
    world.add('ball', { position: [2, 2, 1] })
    session.advance(2, { ...neutral, vx: 2, omega: 0.6 })
    const frame = session.frame()
    const clean = structuredClone(frame)
    expect(frame.pieces[0].scale).toBeDefined()
    expect(frame.robots[0].deflections).toEqual(world.robots[0].deflections)
    Object.assign(frame.robots[0].deflections![0].rotation, { 0: 100 })
    Object.assign(frame.robots[0].deflections![1].velocity, { 1: 100 })
    expect(session.frame()).toEqual(clean)
    session.frame(frame.time / 2) // Pausing between ticks closes the recording interval.
    session.advance(3, neutral)
    const before = world.hash()
    const replay = session.frame(frame.time)
    expect(replay.pieces[0].scale).toBe(clean.pieces[0].scale)
    near(replay.robots[0].links.hand, clean.robots[0].links.hand)
    expect(world.hash()).toBe(before)
  } finally {
    session.dispose()
  }
})
