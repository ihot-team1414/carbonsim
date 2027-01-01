import { expect, test } from 'bun:test'
import {
  emptyField,
  gravity,
  loadPhysics,
  type RigidRobot,
  RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { add, cross, identity, length, rotate } from '../../shared/physics/rigid/math'
import { pieces, radius } from '../../src/2026/fuel'
import { forklift, spool } from './otherGames'

await loadPhysics()

const base = { x: 0, z: 0, yaw: 0, firm: true }
const rail = (side: number) =>
  ({
    link: 'lift',
    at: [0.825, 0, side * 0.16],
    shape: { type: 'box', half: [0.015, 0.06, 0.025] },
  }) as const
const lift = (mass: number, inertia: number, side = 1) => ({
  ...forklift,
  colliders: [...forklift.colliders, rail(side)],
  flex: [
    {
      link: 'lift',
      mass,
      inertia,
      center: [0.1, 0, 0] as const,
      stiffness: 18000,
      angularStiffness: 1100,
      damping: 170,
      angularDamping: 11,
      travel: 0.03,
      angularTravel: 0.08,
    },
  ],
})

function front(robot: RigidRobot, side = 1) {
  const { position, rotation } = robot.link('lift')
  const { at, shape } = rail(side)
  const [x, h, w] = shape.half
  const corners = [-h, h].flatMap((y) =>
    [-w, w].map((z) => side * rotate(rotation, add(at, [x, y, z]))[0]),
  )
  return side * position[0] + Math.max(...corners)
}

function raise(world: RigidWorld) {
  for (const r of world.robots) r.intake()
  world.advance(0.5)
  for (const r of world.robots) r.aim('high')
  world.advance(2)
  for (const r of world.robots) {
    expect(r.held).toHaveLength(1)
    r.runRollers({})
  }
}

// A second actuator on a fixed base has no way to move the grip. Its
// contact must leave even the unrounded state of the loaded branch alone.
test('an independent slide can hit its stop without reloading the held lift', () => {
  const rate = 120
  const world = new RigidWorld({
    ...emptyField,
    rate,
    reactions: true,
    pieces: { spool },
    fixtures: [
      ...emptyField.fixtures!,
      {
        id: 'stop',
        parts: [{ at: [-0.4, 0.45, -0.3], shape: { type: 'box', half: [0.05, 0.2, 0.1] } }],
      },
    ],
  })
  let clear: RigidWorld | undefined
  try {
    const robot = world.addRobot(
      {
        ...lift(2, 0.42),
        joints: [
          ...forklift.joints,
          {
            id: 'slide',
            type: 'prismatic',
            origin: [-0.15, 0.45, -0.3],
            axis: [-1, 0, 0],
            min: 0,
            max: 0.3,
            rate: 1,
            acceleration: 5,
          },
        ],
        poses: { low: [0, 0], high: [0.75, 0], press: [0.75, 0.3] },
        colliders: [
          forklift.colliders[0],
          { ...forklift.colliders[1], shape: { type: 'box', half: [0.01, 0.085, 0.2] } },
          { link: 'slide', at: [0, 0, 0], shape: { type: 'box', half: [0.01, 0.06, 0.05] } },
        ],
      },
      base,
      'low',
    )
    world.add('spool', { position: [0.625, 0, 0] })
    raise(world)
    clear = world.fork()
    const [other] = clear.robots
    let strikes = 0
    for (let i = 0; i < rate; i++) {
      robot.aim(i < 0.6 * rate ? 'press' : 'high')
      other.aim('high')
      world.step()
      clear.step()
      if (robot.clashes.some((c) => c.link === 'slide')) strikes++
      expect(robot.deflections).toEqual(other.deflections)
      expect(robot.gripLoads).toEqual(other.gripLoads)
      expect(robot.held).toEqual(other.held)
    }
    expect(strikes).toBeGreaterThan(0)
    expect(robot.held).toHaveLength(1)
  } finally {
    clear?.free()
    world.free()
  }
})

const gate = {
  id: 'gate',
  moving: true,
  at: [0.885, 0, 0],
  parts: [{ at: [0.05, 0.844, 0], shape: { type: 'box', half: [0.05, 0.25, 0.5] } }],
} as const

// A gate strikes the offset rail, well beyond the braked spool. Fix the
// base so the two measured impulses are the only loads on the lift.
for (const rate of [60, 120, 240]) {
  test(`the same grip impulse reaches the spool and the struck lift at ${rate} Hz`, () => {
    for (const [mass, inertia] of [
      [2, 0.42],
      [0.12, 0.015],
    ]) {
      const world = new RigidWorld({
        rate,
        reactions: true,
        pieces: { spool },
        fixtures: [...emptyField.fixtures!, gate],
      })
      let saved: RigidWorld | undefined
      try {
        const robot = world.addRobot(lift(mass, inertia), base, 'low')
        world.add('spool', { position: [0.625, 0, 0] })
        raise(world)
        const move = (w: RigidWorld, x: number) => {
          w.robots[0].drive(base)
          w.move('gate', { position: [x, 0, 0], rotation: identity })
          w.step()
        }
        const start = front(robot) + 0.00012
        move(world, start)
        expect(robot.clashes).toHaveLength(0)
        let peak = 0,
          worst = 0,
          worstTorque = 0,
          overlap = 0
        for (let i = 1; i <= rate; i++) {
          const x = start - Math.min(0.01, (0.4 / rate) * Math.min(i, rate - i))
          const before = robot.deflections[0]
          const piece = robot.held[0].velocity
          move(world, x)
          if (saved) move(saved, x)
          const [mount] = robot.deflections
          expect(robot.gripLoads).toHaveLength(1)
          const [grip] = robot.gripLoads
          const [cap] = robot.grips
          expect(length(...grip.impulse) * rate).toBeLessThanOrEqual(cap.limit + 1e-8)
          expect(length(...grip.angularImpulse) * rate).toBeLessThanOrEqual(cap.torsion + 1e-8)
          // When the gate stops, its force belongs to the rail. A settled
          // grip should carry just the spool's weight without oscillating.
          if (i >= 0.75 * rate && i <= 0.9 * rate) {
            const weight = spool.mass * gravity
            expect(Math.abs(length(...grip.impulse) * rate - weight)).toBeLessThan(0.01)
          }
          const point = robot.link('lift').position
          // m Δv + h (k x + c v) = J_grip + Σ J_impact. Check the
          // actual spring state and piece momentum, independently of
          // any separate accounting of predicted loads in the solver.
          let load = grip.impulse
          let moment = add(grip.angularImpulse, cross(add(grip.at, point, -1), load))
          for (const hit of robot.clashes)
            for (const { at, impulse } of hit.loads ?? []) {
              load = add(load, impulse)
              moment = add(moment, cross(add(at, point, -1), impulse))
              peak = Math.max(peak, length(...impulse))
            }
          const balance = add(mount.force, add(mount.velocity, before.velocity, -1), mass * rate)
          const torque = add(mount.moment, add(mount.spin, before.spin, -1), inertia * rate)
          worst = Math.max(worst, length(...add(balance, load, -rate)))
          worstTorque = Math.max(worstTorque, length(...add(torque, moment, -rate)))
          overlap = Math.max(overlap, front(robot) - x)
          const dv = add(robot.held[0].velocity, piece, -1)
          const free = add([0, spool.mass * gravity, 0], dv, spool.mass * rate)
          expect(length(...add(free, grip.impulse, rate))).toBeLessThan(0.001)
          if (i === 1) {
            expect(robot.clashes[0].other.id).toBe(gate.id)
            saved = world.fork()
          }
        }
        expect(peak).toBeGreaterThan(0.1)
        expect(worst).toBeLessThan(0.1)
        // Finite rotations and using the end mount as a common moment
        // reference shift the lever slightly between contact samples.
        expect(worstTorque).toBeLessThan(0.25)
        expect(overlap).toBeLessThan(0.000501)
        expect(saved!.hash()).toBe(world.hash())
        expect(saved!.robots[0].deflections).toEqual(robot.deflections)
        expect(saved!.robots[0].gripLoads).toEqual(robot.gripLoads)
      } finally {
        saved?.free()
        world.free()
      }
    }
  })
}

// Both bases are prescribed. The two rails twist in opposite directions,
// changing the corner in contact as each spool loads its own lift.
test('two loaded lifts share the rail impact without creeping through each other', () => {
  const rate = 120
  const width = 1.6808
  const far = { ...base, x: width, yaw: Math.PI }
  const world = new RigidWorld({ ...emptyField, rate, reactions: true, pieces: { spool } })
  try {
    const a = world.addRobot(lift(0.12, 0.015), base, 'low')
    const b = world.addRobot(lift(2, 0.42, -1), far, 'low')
    for (const x of [0.625, width - 0.625]) world.add('spool', { position: [x, 0, 0] })
    raise(world)
    const net = (r: RigidRobot) =>
      r.clashes
        .flatMap((c) => c.loads ?? [])
        .reduce<Vec3>((sum, load) => add(sum, load.impulse), [0, 0, 0])
    let peak = 0
    for (let n = 1; n <= rate / 4; n++) {
      const stroke = Math.min(0.012, (0.4 / rate) * Math.min(n, rate / 4 - n))
      a.drive(base)
      b.drive({ ...far, x: width - stroke })
      world.step()
      const left = net(a)
      peak = Math.max(peak, length(...left))
      expect(length(...add(left, net(b)))).toBeLessThan(1e-10)
      expect(front(a) + front(b, -1)).toBeLessThan(0.0006)
    }
    expect(peak).toBeGreaterThan(0.5)
    for (const r of world.robots) expect(r.held).toHaveLength(1)
  } finally {
    world.free()
  }
})

// The slide carries the loaded lift. A loose ball stops the slide before
// any part of the lift strikes a wall or another robot.
test('a pinched slide loads its sprung child using the actual stroke', () => {
  const rate = 240,
    mass = 2
  const shape = { type: 'box', half: [0.01, 0.075, 0.125] } as const
  const world = new RigidWorld({
    ...emptyField,
    rate,
    reactions: true,
    pieces: { spool, ball: pieces.fuel.spec },
  })
  try {
    const robot = world.addRobot(
      {
        ...lift(mass, 0.42),
        joints: [
          {
            id: 'jaw',
            type: 'prismatic',
            origin: [0.025, 0.08, 0],
            axis: [1, 0, 0],
            min: 0,
            max: 0.1,
            rate: 0.55,
            acceleration: 4,
          },
          { ...forklift.joints[0], parent: 'jaw', origin: [0, 0.014, 0] },
        ],
        colliders: [
          { link: 'base', at: [-0.085, 0.08, 0], shape },
          { link: 'jaw', at: [0, 0, 0], shape },
          forklift.colliders[1],
        ],
        poses: { low: [0.1, 0], high: [0.1, 0.75], shut: [0, 0.75] },
      },
      base,
      'low',
    )
    world.add('spool', { position: [0.75, 0, 0] })
    const ball = world.add('ball', { position: [0, radius, 0] })
    raise(world)
    let x = robot.joints[0],
      speed = 0,
      paired = 0,
      worst = 0
    for (let i = 0; i < rate; i++) {
      const [before] = robot.deflections
      robot.aim(i < 0.6 * rate ? 'shut' : 'high')
      world.step()
      const [mount] = robot.deflections
      const next = robot.joints[0]
      const v = (next - x) * rate
      const acceleration = (v - speed) * rate
      // The motion relative to the slide and that of the slide itself
      // give the absolute acceleration used in the lift's force balance.
      const force = add(mount.force, add(mount.velocity, before.velocity, -1), mass * rate)
      const balance = add(force, [mass * acceleration, 0, 0])
      const [load] = robot.gripLoads
      worst = Math.max(worst, length(...add(balance, load.impulse, -rate)))
      if (world.contacts(ball).filter((c) => c.other.type === 'robot').length === 2) paired++
      expect(robot.clashes).toHaveLength(0)
      x = next
      speed = v
    }
    expect(paired).toBeGreaterThan(rate / 4)
    expect(robot.held).toHaveLength(1)
    expect(robot.joints[0]).toBeCloseTo(0.1, 6)
    expect(worst).toBeLessThan(0.01)
  } finally {
    world.free()
  }
})
