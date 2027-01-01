import { afterEach, expect, test } from 'bun:test'
import {
  emptyField,
  loadPhysics,
  RigidWorld,
  softRing,
  softRod,
  Track,
  type Party,
  type SavedWorld,
  type WorldSpec,
} from '../../shared/physics/rigid'
import { forklift, spool, yard } from './otherGames'

await loadPhysics()
const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((world) => world.free()))
function open(spec: WorldSpec = yard, saved?: SavedWorld) {
  const world = new RigidWorld(spec, saved)
  worlds.push(world)
  return world
}
const origin = { x: 0, z: 0, yaw: 0 }
const station: WorldSpec = {
  ...emptyField,
  pieces: { spool },
  feeders: [
    { id: 'first', piece: 'spool', at: [0, 1, 0], gate: true, supply: 1 },
    { id: 'second', piece: 'spool', at: [0, 2, 0], gate: true },
  ],
}

test('a fractional tick and pending commands survive a worker round trip', () => {
  const spec = { ...yard, rate: 90 }
  const world = open(spec)
  const lift = world.addRobot(forklift, origin, 'low')
  const piece = world.add('spool', { position: [1, 0.8, 0] })
  lift.drive({ ...origin, x: 0.1 })
  lift.follow([0.02])
  world.advance(0.9999995 * world.dt)
  expect(world.time).toBe(0)
  expect(lift.chassis.x).toBe(0)
  const saved = structuredClone(world.save())
  const copy = open(structuredClone(spec), saved)
  for (const w of [world, copy]) {
    w.advance(0.0000005 * w.dt)
    expect(w.time).toBe(w.dt)
    expect(w.robots[0].chassis.x).toBe(0.1)
    expect(w.robots[0].joints).toEqual([0.02])
    for (let i = 0; i < 144; i++) w.advance(1 / 144)
    expect(w.time).toBeCloseTo(1 + w.dt, 12)
  }
  expect(copy.hash()).toBe(world.hash())
  expect(copy.get(piece)).toEqual(world.get(piece))
  copy.remove(piece)
  expect(world.get(piece)).toBeDefined()
  expect(() => open({ ...spec, rate: 120 }, saved)).toThrow(/rate|timestep/)
  expect(() => open({ ...spec, pieces: {} }, saved)).toThrow(/spool/)
  const oldSpool = { ...spool, body: spool.body.slice(0, 1) }
  expect(() => open({ ...spec, pieces: { spool: oldSpool } }, saved)).toThrow(/layout/)
  expect(() => open({ ...spec, fixtures: [] }, saved)).toThrow(/fixtures/)
})

test('bad durations leave the clock and its remainder usable', () => {
  const world = open()
  world.advance(0.5 * world.dt)
  for (const seconds of [NaN, -0.1, Infinity, Number.MAX_VALUE])
    expect(() => world.advance(seconds)).toThrow()
  world.advance(0.5 * world.dt)
  expect(world.time).toBe(world.dt)
})

test('restoring a flexible piece checks its spring layout as well as its solid count', () => {
  const ring = { ...spool, ...softRing(0.15, 0.02, { young: 0.5e6 }) }
  const world = open({ pieces: { ring } })
  world.add('ring')
  const split = { ...ring, bends: ring.bends!.slice(1) }
  expect(() => open({ pieces: { ring: split } }, world.save())).toThrow(/layout/)
})

test('a pending moving floor carries a sleeping piece identically after restore', () => {
  const world = open({
    pieces: { spool },
    fixtures: [
      {
        id: 'deck',
        moving: true,
        parts: [{ shape: { type: 'box', half: [1, 0.1, 1] }, at: [0, -0.1, 0] }],
      },
    ],
  })
  const id = world.add('spool')
  world.advance(1)
  expect(world.get(id)?.asleep).toBeTrue()
  const position: [number, number, number] = [0, 0.1, 0]
  world.move('deck', { position, rotation: [0, 0, 0, 1] })
  position[1] = 2
  const copy = open(structuredClone(world.spec), structuredClone(world.save()))
  for (const w of [world, copy]) {
    w.advance(0.5)
    expect(w.get(id)!.position[1]).toBeCloseTo(0.1, 2)
    expect(w.get(id)!.velocity[1]).toBeCloseTo(0.2, 2)
  }
  expect(copy.get(id)).toEqual(world.get(id))
})

test('a saved impact is observable on restore and a sub-step advance never repeats it', () => {
  const world = open()
  world.add('spool', { position: [0, 0.3, 0] })
  while (!world.knocks.length && world.time < 1) world.step()
  expect(world.knocks.length).toBeGreaterThan(0)
  const copy = world.fork()
  worlds.push(copy)
  expect(copy.knocks).toEqual(world.knocks)
  const time = world.time
  expect(copy.advance(copy.dt / 2)).toEqual([])
  expect(copy.knocks).toEqual([])
  expect(copy.time).toBe(time)
  expect(world.knocks.length).toBeGreaterThan(0)
})

test('removing a piece retires both sides of contact even after collider reuse and restore', () => {
  const world = open()
  const lower = world.add('spool')
  const upper = world.add('spool', { position: [0, 0.18, 0] })
  world.step()
  const other: Party = { type: 'piece', id: upper }
  expect(world.touching(lower)).toContainEqual(other)
  world.remove(upper)
  expect(world.touching(lower)).not.toContainEqual(other)
  const copy = open(yard, structuredClone(world.save()))
  for (const w of [world, copy]) {
    const next = w.add('spool', { position: [0, 0.18, 0] })
    expect(next).toBeGreaterThan(upper)
    w.step()
    expect(w.touching(lower)).toContainEqual({ type: 'piece', id: next })
    expect(w.touching(lower)).not.toContainEqual(other)
  }
  expect(copy.hash()).toBe(world.hash())
})

test('a player can only take a loose piece and the wheels let go as soon as it is taken', () => {
  const world = open(station)
  const gated = world.feed('first')!
  expect(world.take('second', gated)).toBeFalse()
  expect(world.waiting('second')).toBeUndefined()
  expect(world.get(gated)?.gate).toBe('first')
  world.remove(gated)
  expect(world.waiting('first')).toBeUndefined()
  expect(world.feed('first')).toBeUndefined()
  const lift = world.addRobot(forklift, origin, 'low')
  const piece = world.add('spool', { position: [0.62, 0, 0] })
  world.step()
  expect(lift.gripping[0].piece).toBe(piece)
  expect(world.take('second', piece)).toBeTrue()
  expect(lift.gripping).toEqual([])
  world.advance(0.2)
  expect(lift.held).toEqual([])
  expect(world.open('second')).toBe(piece)
})

test('a removed ball stops pushing immediately and repeated feeds reuse collision records', () => {
  const world = open({
    pieces: {
      ball: {
        ...spool,
        body: [{ shape: { type: 'ball', radius: 0.1 } }],
        center: [0, 0, 0],
        skin: { stiffness: 1500, firm: 0.02 },
      },
    },
  })
  const first = world.add('ball', { position: [0, 1, 0], velocity: [2, 0, 0] })
  const last = world.add('ball', { position: [0.18, 1, 0] })
  world.step()
  expect(world.knocks[0].piece).toBe(first)
  const afterImpact = world.get(first)!.velocity[0]
  world.remove(last)
  world.step()
  expect(world.get(first)!.velocity[0]).toBe(afterImpact)
  for (let i = 0; i < 100; i++) {
    const id = world.add('ball')
    expect(id).toBe(last + i + 1)
    world.remove(id)
  }
  expect(world.save().parties).toHaveLength(2)
})

test('a gate holds its launch speed in reserve until opened, including across saves', () => {
  const world = open(station)
  const id = world.feed('first', { velocity: [1, 2, 0], spin: [0, 3, 0] })!
  expect(world.get(id)?.velocity).toEqual([0, 0, 0])
  expect(world.get(id)?.spin).toEqual([0, 0, 0])
  const copy = open(station, structuredClone(world.save()))
  expect(copy.open('first', { spin: [0, 4, 0] })).toBe(id)
  expect(copy.get(id)?.velocity).toEqual([1, 2, 0])
  expect(copy.get(id)?.spin).toEqual([0, 4, 0])
  copy.step()
  expect(copy.get(id)!.position[0]).toBeGreaterThan(0)
  expect(world.waiting('first')).toBe(id)
  world.open('first')
  expect(world.get(id)?.spin).toEqual([0, 3, 0])
})

test('omitted controller values preserve the feeder pose and launch speed', () => {
  const world = open({
    ...station,
    feeders: [{ ...station.feeders![0], velocity: [1, 2, 3] }],
  })
  const id = world.feed('first', { position: undefined, velocity: undefined })!
  expect(world.get(id)?.position).toEqual([0, 1, 0])
  world.open('first')
  expect(world.get(id)?.velocity).toEqual([1, 2, 3])
})

test('a stationary hand stops every solid after moving the piece', () => {
  const rod = { ...spool, ...softRod(0.3, 0.02, { young: 0.5e6 }) }
  for (const piece of [spool, rod]) {
    const world = open({ ...station, pieces: { spool: piece } })
    const id = world.feed('first', { velocity: [1, 0, 0] })!
    const initial = world.energy()
    world.present('first', { position: [0.1, 1, 0], rotation: [0, 0, 0, 1] })
    world.step()
    const pose = world.get(id)!.position
    expect(world.get(id)!.velocity[0]).toBeCloseTo(12, 4)
    world.step()
    expect(world.get(id)!.position).toBe(pose)
    expect(world.get(id)!.velocity).toEqual([0, 0, 0])
    expect(world.energy()).toBeCloseTo(initial, 6)
    world.open('first')
    expect(world.get(id)!.velocity).toEqual([1, 0, 0])
    expect(world.energy()).toBeCloseTo(initial + piece.mass / 2, 6)
  }
})

test('a rejected swap leaves the original robot, grip and bodies intact', () => {
  const world = open()
  const first = world.addRobot(forklift, origin, 'low')
  const second = world.addRobot(forklift, { ...origin, z: 2 }, 'low')
  const piece = world.add('spool', { position: [0.62, 0, 0] })
  first.intake()
  world.advance(0.4)
  expect(world.get(piece)?.holder).toBe(first.id)
  expect(() => world.swapRobot(first.id, forklift, 'missing')).toThrow('no pose missing')
  expect(world.robots[first.id]).toBe(first)
  expect(world.get(piece)?.holder).toBe(first.id)
  first.aim('high')
  world.advance(1)
  expect(world.get(piece)!.position[1]).toBeGreaterThan(0.6)
  expect(second.joints).toEqual([0])
  const next = world.swapRobot(first.id, forklift, 'low', { ...origin, z: -2 })
  expect(next.id).toBe(first.id)
  expect(world.get(piece)?.holder).toBeUndefined()
  expect(world.robots[second.id]).toBe(second)
  expect(() => first.drive(origin)).toThrow(/replaced/)
})

test('late robots do not appear in the past or survive a cut before they joined', () => {
  const world = open()
  const track = new Track()
  world.addRobot(forklift, origin, 'low')
  track.record(world)
  const saved = world.save()
  world.step()
  world.addRobot(forklift, { ...origin, z: 2 }, 'high')
  track.record(world)
  for (const t of [track, Track.from(structuredClone(track.pack()))]) {
    expect(t.sample(0).robots.map((r) => r.id)).toEqual([0])
    expect(t.sample(world.time).robots.map((r) => r.id)).toEqual([0, 1])
    t.cut(0)
    expect(t.sample(1).robots.map((r) => r.id)).toEqual([0])
    const branch = open(yard, saved)
    branch.step()
    branch.addRobot({ ...forklift, id: 'another', rollers: [] }, { ...origin, z: -2 }, 'low')
    t.record(branch)
    expect(t.robot(1, branch.time).treads).toEqual([])
  }
})

test('a replay records release between steps even if the piece has not moved', () => {
  const world = open()
  const robot = world.addRobot(forklift, origin, 'low')
  const id = world.add('spool', { position: [0.62, 0, 0] })
  robot.intake()
  world.advance(0.4)
  const tape = new Track()
  tape.record(world)
  expect(tape.piece(id, world.time)?.holder).toBe(robot.id)
  robot.eject()
  tape.record(world)
  expect(tape.piece(id, world.time)?.holder).toBeUndefined()
  expect(tape.pack().robots[0].lane.times).toHaveLength(1)
})

test('a track rejects reused ids with a different piece kind or robot design before writing', () => {
  const first = open()
  const track = new Track()
  first.addRobot(forklift, origin, 'low')
  first.add('spool', { position: [1, 1, 0] })
  first.add('spool', { position: [2, 1, 0] })
  track.record(first)
  const before = track.sample(0)
  const second = open({ ...yard, pieces: { spool, reel: spool } })
  second.addRobot(forklift, origin, 'high')
  second.add('spool', { position: [3, 1, 0] })
  second.add('reel')
  expect(() => track.record(second)).toThrow(/piece 2/i)
  expect(track.sample(0)).toEqual(before)
  const restored = open(yard, structuredClone(first.save()))
  track.record(restored)
  const lift = { ...forklift.joints[0], origin: [0.1, 0.094, 0] as const }
  restored.swapRobot(0, { ...forklift, joints: [lift] }, 'high')
  expect(() => track.record(restored)).toThrow(/robot 0/i)
  expect(track.sample(0)).toEqual(before)
})

test('an alternate last frame can put back a piece removed at that instant', () => {
  const world = open()
  const id = world.add('spool')
  const track = new Track()
  track.record(world)
  world.step()
  const snapshot = world.save()
  world.remove(id)
  track.record(world)
  expect(track.piece(id, world.time)).toBeUndefined()
  track.cut(world.time)
  track.record(open(yard, snapshot))
  expect(track.piece(id, world.time)?.id).toBe(id)
})

test('a continuation leaves the packed replay and other readers unchanged', () => {
  const world = open()
  const lift = world.addRobot(forklift, origin, 'low')
  const tape = new Track()
  world.add('spool', { position: [0, 1, 0] })
  tape.record(world)
  const saved = world.save()
  lift.drive({ ...origin, z: 1 })
  world.advance(0.5)
  tape.record(world)
  const packed = tape.pack()
  const other = Track.from(packed)
  const branch = Track.from(packed)
  const earlier = open(yard, saved)
  expect(() => branch.record(earlier)).toThrow(/cut/i)
  branch.cut(0)
  earlier.robots[0].drive({ ...origin, z: -1 })
  earlier.advance(0.1)
  branch.record(earlier)
  expect(branch.sample(1).robots[0].chassis.z).toBe(-1)
  expect(other.sample(1)).toEqual(tape.sample(1))
  expect(Track.from(packed).sample(1)).toEqual(tape.sample(1))
})

test('cutting halfway between samples preserves the interpolated piece, grip and robot', () => {
  const world = open()
  const lift = world.addRobot(forklift, origin, 'low')
  const id = world.add('spool', { position: [0.62, 0, 0] })
  lift.intake()
  world.advance(0.4)
  const track = new Track()
  track.record(world)
  lift.eject()
  lift.drive({ ...origin, z: 0.1 })
  world.advance(0.1)
  track.record(world)
  const mid = world.time - 0.05
  const previous = track.piece(id, mid)!
  const branch = Track.from(track.pack())
  branch.cut(mid)
  expect(branch.robot(0, mid).chassis.z).toBeCloseTo(0.05, 6)
  const now = branch.piece(id, mid)!
  expect(now.holder).toBe(lift.id)
  now.position.forEach((v, i) => expect(v).toBeCloseTo(previous.position[i], 6))
  now.rotation.forEach((v, i) => expect(v).toBeCloseTo(previous.rotation[i], 6))
  expect(() => branch.cut(NaN)).toThrow()
  expect(branch.end).toBe(mid)
})

test('a rectangular implicit bumper contacts a piece at its front, not past its side', () => {
  const world = open()
  const lift = world.addRobot(
    { ...forklift, halfLength: 0.7, colliders: [], rollers: [] },
    origin,
    'high',
  )
  const front = world.add('spool', { position: [0.805, 0, 0] })
  const side = world.add('spool', { position: [0, 0, 0.6] })
  world.step()
  const base: Party = { type: 'robot', id: lift.id, link: 'base' }
  expect(world.touching(front)).toContainEqual(base)
  expect(world.touching(side)).not.toContainEqual(base)
})

test('malformed launches and commands fail before consuming supplies or changing motion', () => {
  const rod = { ...spool, ...softRod(0.3, 0.02, { young: 0.5e6 }) }
  const world = open({ ...station, pieces: { spool, rod } })
  expect(() => world.add('constructor')).toThrow('Unknown piece')
  expect(() => world.add('spool', JSON.parse('{"position":null}'))).toThrow(/position/)
  expect(() => world.add('rod', { bend: [0, 0, 0] })).toThrow(/bend/)
  expect(() => world.add('rod', { bend: Array(3 * rod.body.length).fill(0.8) })).toThrow(/bend/)
  expect(() => world.add('spool', { spin: [0, NaN, 0] })).toThrow(/spin/)
  expect(() => world.feed('first', { position: [Infinity, 0, 0] })).toThrow(/position/)
  const id = world.feed('first')!
  expect(id).toBe(1)
  expect(() => world.open('first', { velocity: [NaN, 0, 0] })).toThrow(/velocity/)
  expect(world.waiting('first')).toBe(id)
  expect(() => world.present('first', { position: [0, 0, 0], rotation: [0, 0, 0, 0] })).toThrow(
    /rotation/,
  )
  expect(() => world.move('carpet', { position: [0, 0, 0], rotation: [0, 0, 0, 1] })).toThrow(
    /fixed/,
  )
  const robot = world.addRobot(forklift, origin, 'low')
  expect(() => robot.aim('toString')).toThrow('no pose')
  expect(() => robot.link('missing')).toThrow('no link missing')
  expect(() => robot.aim([NaN])).toThrow(/joint/)
  expect(() => robot.follow([])).toThrow(/joint/)
  expect(() => robot.drive({ ...origin, pitch: NaN })).toThrow(/chassis/i)
  expect(() => robot.spin({ left: NaN })).toThrow(/output/i)
  expect(() => robot.eject(Infinity)).toThrow(/output/i)
  world.step()
  expect(robot.joints).toEqual([0])
  expect(robot.treads).toEqual([0, 0])
  expect(world.get(id)?.position).toEqual([0, 1, 0])
})

test('mutable input buffers can be reused without moving a robot or gated piece', () => {
  const world = open(station)
  const position: [number, number, number] = [0, 2, 0]
  const id = world.feed('first', { position })
  const chassis = { ...origin }
  const lift = world.addRobot(forklift, chassis, 'low')
  chassis.z = 0.1
  lift.drive(chassis)
  expect(lift.chassis.z).toBe(0)
  position[1] = chassis.z = 5
  world.step()
  expect(lift.chassis.z).toBeCloseTo(0.1, 12)
  expect(world.get(id!)?.position).toEqual([0, 2, 0])
})

test('placement, aiming and planned motion respect the same joint stops', () => {
  // The lift extends a millimetre below the floor at its lower stop.
  const world = open({ pieces: {} })
  const lift = world.addRobot(forklift, origin, [-0.2])
  expect(lift.joints).toEqual([0])
  const target = [2]
  lift.aim(target)
  world.advance(2)
  expect(lift.joints).toEqual([forklift.joints[0].max])
  expect(lift.arrived).toBeTrue()
  expect(target).toEqual([2])
  lift.follow([-0.1])
  world.step()
  expect(lift.joints).toEqual([0])
})

test('a world releases resources exactly once and refuses to step or save after disposal', () => {
  const world = new RigidWorld(yard)
  const robot = world.addRobot(forklift, origin, 'low')
  world.free()
  expect(() => world.free()).not.toThrow()
  expect(() => world.step()).toThrow(/freed/)
  expect(() => world.save()).toThrow(/freed/)
  expect(() => robot.aim('high')).toThrow(/freed/)
})

test('changing orientation at a fixed centre is preserved in replay', () => {
  const world = open(station)
  const id = world.add('spool', { position: [0, 1, 0] })
  const tape = new Track()
  tape.record(world)
  const piece = world.get(id)!
  // A controller can pivot a handoff around a fixed centre between steps.
  Object.assign(piece, { rotation: [0, 1, 0, 0] })
  tape.record(world)
  expect(tape.piece(id, 0)!.rotation).toEqual(piece.rotation)
})
