import { afterEach, expect, test } from 'bun:test'
import { pieceMaterial } from '../../shared/materials'
import { gravity, loadPhysics, RigidWorld, type PieceSpec } from '../../shared/physics/rigid'
import { add, length } from '../../shared/physics/rigid/math'
import { treadMass } from '../../shared/physics/rigid/wheels'
import { readRobotSpec, type RobotSpec } from '../../shared/robot'

await loadPhysics()

// A freely moving sphere in a vertical nip. No contact with the chassis,
// no aerodynamic forces by default, and no compression at entry.
const mass = 0.215
const moment = 0.4 * mass * 0.075 ** 2
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.075 } }],
  mass,
  inertia: [moment, moment, moment],
  ...pieceMaterial('fuel'),
}
const worlds: RigidWorld[] = []
afterEach(() => {
  for (const world of worlds.splice(0)) world.free()
})

const speed = 8.68
function rig(
  rate: number,
  { pull = 190, friction = 1.2, split = 0, air = false, cold = false, stop = 2 } = {},
  colliders: RobotSpec['colliders'] = [],
) {
  const world = new RigidWorld({
    pieces: { ball: air ? { ...ball, drag: 0.00668, magnus: 0.5, spinDecay: 0.16 } : ball },
    rate,
    sweptTreads: true,
    sweptBalls: true,
    reactions: true,
    fixtures: [
      {
        id: 'stop',
        moving: true,
        at: [0, stop, 0],
        parts: [{ shape: { type: 'box', half: [0.3, 0.01, 0.3] } }],
      },
    ],
  })
  worlds.push(world)
  const spec: RobotSpec = {
    id: 'rig',
    name: 'Rig',
    team: 0,
    credit: { url: '', terms: '' },
    half: 0.2,
    mass: 50,
    transport: 'free',
    colliders,
    joints: [],
    pockets: [],
    handles: {},
    poses: { open: [] },
    rollers: ([-1, 1] as const).map((sign) => ({
      id: sign === 1 ? 'right' : 'left',
      link: 'base',
      at: [sign * 0.1005, 0.7, 0],
      axis: [0, 0, 1],
      inward: sign === 1 ? -1 : 1,
      speed: 12,
      radius: 0.038,
      stiffness: 7600,
      pull,
      friction,
      wheels: Array.from({ length: 11 }, (_, i) => (i - 5) * 0.052),
      width: 0.051,
    })),
  }
  const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'open')
  robot.spin({ left: (speed - split) / 12, right: (speed + split) / 12 })
  if (!cold) world.advance(pull < 60 ? 0.1 : 0.05)
  const feed = (y = 0.631, v = 8, z = 0, vx = 0) =>
    world.get(world.add('ball', { position: [0, y, z], velocity: [vx, v, 0] }))!
  return { world, robot, feed }
}

test('a marked bank resolves both shafts, independent of distant robots and checkpoint timing', () => {
  const { robot: template } = rig(60)
  const spec = {
    ...template.spec,
    rollers: template.spec.rollers.map((r, i) => (i === 0 ? { ...r, swept: true } : r)),
  }
  function shoot(sweptTreads: boolean | undefined, other: boolean) {
    const w = new RigidWorld({ pieces: { ball }, rate: 60, sweptTreads, reactions: true })
    worlds.push(w)
    const row = w.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'open')
    row.spin({ left: (speed - 1) / 12, right: (speed + 1) / 12 })
    if (other) {
      const far = w.addRobot(spec, { x: 5, z: 0, yaw: 0 }, 'open')
      far.spin({ left: 0.5, right: 0.35 })
    }
    w.advance(0.05)
    const id = w.add('ball', { position: [0, 0.631, 0], velocity: [0, 8, 0] })
    if (other) w.add('ball', { position: [5, 0.654, 0], velocity: [0, 4, 0] })
    const fork = w.fork()
    worlds.push(fork)
    w.step()
    fork.step()
    expect(w.hash()).toBe(fork.hash())
    const b = w.get(id)!
    return { position: b.position, spin: b.spin, velocity: b.velocity, speeds: row.treads }
  }
  const precise = shoot(true, false)
  expect(precise.spin[2]).toBeGreaterThan(10)
  expect(shoot(false, false)).not.toEqual(precise)
  expect(shoot(undefined, false)).toEqual(precise)
  expect(shoot(undefined, true)).toEqual(precise)
  const parsed = readRobotSpec(JSON.parse(JSON.stringify(spec)))
  expect(parsed.spec!.rollers[0].swept).toBe(true)
  expect(
    readRobotSpec({ ...spec, rollers: [{ ...spec.rollers[0], swept: 'yes' }] }).problems.length,
  ).toBeGreaterThan(0)
})

test('a ball crosses both treads inside one tick with stable beam time, spin, work and recoil', () => {
  const readings = [60, 120, 240, 480].map((rate) => {
    const { world, robot, feed } = rig(rate, { split: 1 })
    const b = feed()
    let load = 0
    for (let i = 0; i < rate / 60; i++) {
      const start = b.velocity
      world.step()
      expect(world.contacts(b.id)).toEqual([])
      load += Math.min(...(robot.gripping[0]?.rollers ?? [0])) * world.dt
      let error = add([0, gravity * mass * world.dt, 0], add(b.velocity, start, -1), mass)
      for (const reaction of robot.pieceLoads) error = add(error, reaction.impulse)
      expect(length(...error)).toBeLessThan(2e-6)
    }
    expect(load).toBeGreaterThan(0.5)
    expect(b.spin[2]).toBeGreaterThan(10)
    // The geometric exit is 51.7 mm past the axle. Resolve the 62 mm
    // beam in the free arc after it, never across a loaded interval.
    const dy = b.position[1] - 0.762
    expect(dy).toBeGreaterThan(0)
    const vy = Math.sqrt(b.velocity[1] ** 2 + 2 * gravity * dy)
    const time = 1 / 60 - (2 * dy) / (vy + b.velocity[1])
    return [time, vy, b.spin[2], world.energy(), load]
  })
  const tolerance = [0.0001, 0.01, 0.05, 0.02, 0.005]
  for (const row of readings)
    row.forEach((v, i) => expect(Math.abs(v - readings[3][i])).toBeLessThan(tolerance[i]))
})

test('two balls on one axle share its motor impulse and flywheel inertia', () => {
  const pull = 28
  const { world, robot, feed } = rig(1920, { pull })
  // In one slice starting at the nip, normals are perpendicular to
  // travel. The only external impulse along the tread is motor torque.
  const pair = [feed(0.7, 0, -0.104), feed(0.7, 0, 0.104)]
  const before = world.energy()
  const start = robot.treads
  world.step()
  expect(robot.gripping).toHaveLength(2)
  expect(pair[0].velocity[1]).toBeCloseTo(pair[1].velocity[1], 4)
  const impulse = pair.reduce((sum, b) => sum + mass * (b.velocity[1] + gravity * world.dt), 0)
  const motor = robot.treads.reduce((j, v, i) => j + treadMass * (v - start[i]), impulse)
  expect(motor).toBeCloseTo(2 * pull * (speed / 12) * world.dt, 5)
  const shaftWork = robot.treads.reduce(
    (w, v, i) => w + 0.5 * treadMass * (v * v - start[i] ** 2),
    0,
  )
  expect(world.energy() - before + shaftWork).toBeLessThan(motor * speed)
})

test('grip, differential speed and braking all affect transit', () => {
  function shot(friction: number, split: number, off = false, cold = false) {
    const { world, robot, feed } = rig(60, { friction, split, cold })
    if (off) robot.stop()
    const b = feed()
    const total = () =>
      world.energy() + robot.treads.reduce((w, v) => w + 0.5 * treadMass * v * v, 0)
    const initial = total()
    world.step()
    if (off) {
      expect(robot.requestedTreads).toEqual([0, 0])
      expect(total()).toBeLessThanOrEqual(initial)
    }
    return { v: b.velocity[1], spin: b.spin[2] }
  }
  const hot = shot(1.2, 1)
  const dry = shot(0, 1)
  const brake = shot(1.2, 0, true)
  const stopped = shot(1.2, 0, true, true)
  expect(dry.v).toBeLessThan(hot.v - 1)
  expect(Math.abs(dry.spin)).toBeLessThan(0.001)
  expect(shot(1.2, -1).spin).toBeCloseTo(-hot.spin, 2)
  expect(brake.v).toBeLessThan(hot.v - 1)
  expect(stopped.v).toBeLessThan(brake.v - 1)
})

test('a stop entering the stroke cancels the free solve and all provisional loads', () => {
  const { world, robot, feed } = rig(60, { stop: 0.845 })
  const b = feed()
  world.move('stop', { position: [0, 0.805, 0], rotation: [0, 0, 0, 1] })
  world.step()
  expect(robot.gripping).toHaveLength(0)
  expect(robot.pieceLoads).toHaveLength(0)
  expect(b.position[1]).toBeLessThan(0.725)
})

test('the local clock follows the moving shaft and leaves controller steps and saves intact', () => {
  const readings = [60, 120, 240, 480].map((rate) => {
    const { world, robot } = rig(rate, { split: 1, air: true })
    const id = world.add('ball', { position: [0, 0.631, 0], velocity: [2, 8, 0] })
    const t = world.time
    robot.drive({ x: 2 / 60, z: 0, yaw: 0 })
    world.advance(1 / 60)
    expect(world.time - t).toBeCloseTo(1 / 60, 10)
    expect(robot.chassis.x).toBeCloseTo(2 / 60, 8)
    expect(robot.requestedTreads[0]).toBeCloseTo(speed - 1, 8)
    const { velocity, spin } = world.get(id)!
    expect(velocity[0]).toBeCloseTo(2, 1)
    expect(velocity[1]).toBeGreaterThan(8.5)
    expect(velocity[1]).toBeLessThan(8.64)
    return [velocity[1], spin[2]]
  })
  for (const [v, spin] of readings) {
    expect(v).toBeCloseTo(readings[0][0], 2)
    expect(spin).toBeCloseTo(readings[0][1], 2)
  }
  const { world, feed } = rig(120, { pull: 28 })
  feed(0.67, 2, -0.104)
  feed(0.67, 2, 0.104)
  world.step()
  expect(world.robots[0].gripping).toHaveLength(2)
  const copy = world.fork()
  worlds.push(copy)
  for (let i = 0; i < 6; i++) {
    world.step()
    copy.step()
    expect(copy.hash()).toEqual(world.hash())
  }
})

test('a ball already in the outlet prevents a second impulse after collision', () => {
  const { world, robot, feed } = rig(60)
  const a = feed()
  const b = feed(0.89, 0)
  world.step()
  expect(robot.gripping).toHaveLength(0)
  expect(robot.pieceLoads).toHaveLength(0)
  expect(b.position[1] - a.position[1]).toBeGreaterThan(0.145)
})

function cores(radius: number, z = 0, halfHeight = 0.31): RobotSpec['colliders'] {
  return [-1, 1].map((sign) => ({
    link: 'base',
    at: [sign * 0.1005, 0.7, z],
    rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    shape: { type: 'cylinder', radius, halfHeight },
  }))
}

test('clear shaft cores leave tread work, recoil and flight unchanged', () => {
  // The uncompressed ball starts 52 mm below the axes, within the
  // prediction distance. The hard cores leave 6.5 mm to spare per side.
  function run(rate: number, brake: boolean, solid: boolean) {
    const { world, robot, feed } = rig(rate, { split: 0.4 }, solid ? cores(0.019) : [])
    if (brake) robot.stop()
    const vx = brake ? 2 : 0
    const balls = (brake ? [-0.104, 0.104] : [0]).map((z) => feed(0.648, 8, z, vx))
    const energy = () =>
      world.energy() + robot.treads.reduce((w, v) => w + 0.5 * treadMass * v * v, 0)
    const before = energy()
    let load = 0
    for (let i = 0; i < rate / 60; i++) {
      const start = balls.map((b) => b.velocity)
      robot.drive({ x: vx * (i + 1) * world.dt, z: 0, yaw: 0 })
      world.step()
      expect(world.knocks).toEqual([])
      for (const g of robot.gripping) load += g.force * world.dt
      for (const [j, b] of balls.entries()) {
        let error = add([0, gravity * mass * world.dt, 0], add(b.velocity, start[j], -1), mass)
        for (const r of robot.pieceLoads) if (r.piece === b.id) error = add(error, r.impulse)
        expect(length(...error)).toBeLessThan(2e-6)
      }
    }
    expect(load).toBeGreaterThan(1)
    if (brake) expect(energy()).toBeLessThan(before)
    return { hash: world.hash(), load, work: energy() - before }
  }
  for (const rate of [60, 120, 240, 480])
    for (const brake of [false, true])
      expect(run(rate, brake, true)).toEqual(run(rate, brake, false))
})

test('a hard collar blocks only its own lane on shared shafts', () => {
  // Thick collars narrow one lane to 131 mm. The other remains clear.
  const hardware = [...cores(0.019), ...cores(0.035, 0.104, 0.025)]
  for (const rate of [60, 120, 240, 480]) {
    const { world, robot, feed } = rig(rate, { split: 0.4 }, hardware)
    const free = feed(0.648, 8, -0.104)
    const blocked = feed(0.648, 8, 0.104)
    const impacts = world.advance(1 / 60)
    // Both collars strike once. A cached normal impulse after the
    // rebound would report the same contact again on a later tick.
    expect(impacts).toHaveLength(2)
    expect(impacts.every((k) => k.piece === blocked.id && k.other.type === 'robot')).toBeTrue()
    expect(blocked.position[1]).toBeLessThan(0.7)
    expect(blocked.velocity[1]).toBeLessThan(0)
    expect(free.velocity[1]).toBeGreaterThan(8)
    if (rate === 60) expect(robot.gripping.map((g) => g.piece)).toEqual([free.id])
  }
})

test('an axle cleared on one tick can strike the same ball on the next', () => {
  const { world, robot, feed } = rig(120, { split: 0.4 }, cores(0.019))
  // At 3.25 m/s even the initial tangent still shows a small gap at
  // the endpoint. Rapier can apply its last velocity solve there.
  const b = feed(0.648, 3.25)
  world.step()
  expect(world.knocks).toEqual([])
  // The ball lags the translating cores. Its endpoint chord clears,
  // but the curved path reaches the left core before the tread can turn it.
  robot.drive({ x: 0.05, z: 0, yaw: 0 })
  world.step()
  expect(world.knocks.some((k) => k.piece === b.id && k.other.type === 'robot')).toBeTrue()
  expect(b.velocity[0]).toBeGreaterThan(1)
})

test('a nearby piece can redirect the ball into a core even if its own free path is clear', () => {
  for (const chain of [false, true]) {
    const { world, feed } = rig(120, { split: 0.4 }, cores(0.025, 0, 0.265))
    const ball = feed(0.648, 6, 0.26)
    if (chain) {
      // A stationary neighbour starts 10 mm clear. A third ball drives it inward.
      world.add('ball', { position: [0.094, 0.648, 0.39] })
      world.add('ball', { position: [0.188, 0.648, 0.52], velocity: [-6, 0, -8] })
    } else {
      // This ball misses the local path by 0.9 mm but can apply a speculative impulse.
      world.add('ball', { position: [0.094, 0.693, 0.378] })
    }
    world.step()
    const [x, y, z] = ball.position
    expect(Math.abs(z)).toBeLessThan(0.265)
    expect(Math.hypot(0.1005 - Math.abs(x), y - 0.7)).toBeGreaterThanOrEqual(0.075 + 0.025)
  }
})

test('a high differential carries the full free transit spin through the split impulse', () => {
  const run = (rate: number) => {
    const { world, robot, feed } = rig(rate)
    robot.spin({ left: 2 / 12, right: 1 })
    world.advance(0.1)
    const ball = feed(0.631, 4)
    let load = 0
    for (let i = 0; i < rate / 20; i++) {
      world.step()
      load += (robot.gripping[0]?.force ?? 0) * world.dt
      expect(world.knocks).toHaveLength(0)
    }
    expect(load).toBeGreaterThan(0)
    return { speed: ball.velocity[1], spin: ball.spin[2], load }
  }
  const fine = run(480)
  expect(fine.spin).toBeGreaterThan(70)
  for (const rate of [60, 120, 240]) {
    const shot = run(rate)
    expect(shot.spin).toBeCloseTo(fine.spin, 2)
    expect(shot.speed).toBeCloseTo(fine.speed, 3)
    expect(shot.load).toBeCloseTo(fine.load, 3)
  }
})

test('a receding sphere does not turn two clear shafts into a brake', () => {
  // The trailing ball starts 18 mm clear. In the second case a faster
  // ball is already leaving the same powered shafts in the next lane.
  function run(rate: number, solid: boolean, powered: boolean) {
    const { world, robot, feed } = rig(
      rate,
      { split: 0.4, air: powered },
      solid ? cores(0.019) : [],
    )
    if (powered) feed(0.7, 12, 0.16)
    const shot = feed(0.648, powered ? 6 : 8)
    if (!powered) feed(0.48, 0)
    const replay = world.fork()
    worlds.push(replay)
    world.step()
    replay.step()
    expect(world.hash()).toBe(replay.hash())
    expect(world.knocks).toEqual([])
    expect(shot.velocity[1]).toBeGreaterThan(8)
    expect(robot.gripping).toHaveLength(powered ? 2 : 1)
    return { hash: world.hash(), loads: robot.pieceLoads, energy: world.energy() }
  }
  for (const rate of [60, 120])
    for (const powered of [false, true])
      expect(run(rate, true, powered)).toEqual(run(rate, false, powered))
})

test('two swept spheres can slow their separation while clearing the same shafts', () => {
  function run(solid: boolean) {
    const { world, robot } = rig(60, { split: 0.4 }, solid ? cores(0.019) : [])
    // Opposite spins make the gap open from 18 to 22 mm, then shrink
    // to 20 mm. Neither sphere gets closer than it was at entry.
    for (const side of [-1, 1])
      world.add('ball', {
        position: [0, 0.648, side * 0.084],
        velocity: [0, 8, side * 0.25],
        spin: [-15 * side, 0, 0],
      })
    world.step()
    expect(world.knocks).toEqual([])
    expect(robot.gripping).toHaveLength(2)
    return world.hash()
  }
  expect(run(true)).toBe(run(false))
})

test('a receding sphere can still be caught by the accelerating tread', () => {
  const { world, feed } = rig(60, { split: 0.4 }, cores(0.019))
  const shot = feed(0.7, 1)
  const leading = feed(0.868, 1.1)
  world.step()
  expect(world.knocks.some((k) => k.other.type === 'piece')).toBeTrue()
  expect(leading.velocity[1]).toBeGreaterThan(2)
  expect(leading.position[1] - shot.position[1]).toBeGreaterThan(0.145)
})

test('two spheres closing the same 18 mm gap collide before crossing the shafts', () => {
  const { world, robot, feed } = rig(60, { split: 0.4 }, cores(0.019))
  const rising = feed(0.648, 8)
  const falling = feed(0.816, -8)
  world.step()
  expect(world.knocks.some((k) => k.other.type === 'piece')).toBeTrue()
  expect(robot.gripping).toHaveLength(0)
  expect(rising.velocity[1]).toBeLessThan(0)
  expect(falling.velocity[1]).toBeGreaterThan(0)
})

test('a third sphere can drive a receding neighbour back into the shot', () => {
  const { world, feed } = rig(120, { split: 0.4 }, cores(0.025, 0, 0.265))
  const shot = feed(0.648, 6, 0.26)
  // This neighbour is behind the rising ball with a 19.8 mm gap.
  // A third ball is just 1 mm from the neighbour and closing at 9 m/s.
  const offset = [0.094, -0.016, 0.1405] as const
  const axis = add([0, 0, 0], offset, 1 / length(...offset))
  const peer = add(shot.position, offset)
  world.add('ball', { position: peer })
  world.add('ball', { position: add(peer, axis, 0.151), velocity: add([0, 0, 0], axis, -9) })
  world.step()
  const hits = world.knocks.filter((k) => k.piece === shot.id)
  expect(hits.some((k) => k.other.type === 'piece')).toBeTrue()
  expect(hits.some((k) => k.other.type === 'robot')).toBeTrue()
  const [x, y, z] = shot.position
  expect(z).toBeLessThan(0.26)
  expect(Math.hypot(0.1005 - Math.abs(x), y - 0.7)).toBeGreaterThanOrEqual(0.075 + 0.025)
})
