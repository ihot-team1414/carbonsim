import { afterEach, expect, test } from 'bun:test'
import {
  cos,
  emptyField,
  gravity,
  loadPhysics,
  RigidWorld,
  sin,
  Track,
  turn,
  type Field,
  type PieceSpec,
  type Vec3,
} from '../../shared/physics/rigid'
import { add, length, multiply } from '../../shared/physics/rigid/math'
import { cargo, radius as cargoRadius } from '../../src/2022/cargo'
import { pieces, radius as fuelRadius } from '../../src/2026/fuel'

await loadPhysics()
const fuel = pieces.fuel.spec
const noAir = { drag: 0, magnus: 0, spinDecay: 0 }
const rolling = { ...fuel, ...noAir, spinFriction: 0 }
const worlds: RigidWorld[] = []
function scene(ball: PieceSpec, field: Field = {}, rate = 120) {
  const world = new RigidWorld({ ...field, pieces: { ball }, rate })
  worlds.push(world)
  return world
}
afterEach(() => {
  for (const world of worlds.splice(0)) world.free()
})

// Measure at the downward crossing of the launch height. Interpolate between
// ticks so doubling the rate does not move the landing by a whole tick.
function shot(ball: PieceSpec, spin: Vec3, rate = 120) {
  const world = scene(ball, {}, rate)
  const id = world.add('ball', { position: [0, 1, 0], velocity: [8, 6, 0], spin })
  const state = world.get(id)!
  let apex = 1
  while (world.time < 3) {
    const before = state.position
    world.step()
    const [x, y, z] = state.position
    apex = Math.max(apex, y)
    if (y < 1) {
      const u = (1 - y) / (before[1] - y)
      return { apex, range: x + (before[0] - x) * u, side: z + (before[2] - z) * u }
    }
  }
  throw new Error('Shot never returned to launch height')
}

test('backspin lifts, topspin dives and sidespin curves to either side', () => {
  for (const ball of [cargo, fuel]) {
    const back = shot(ball, [0, 0, 40])
    const plain = shot(ball, [0, 0, 0])
    const top = shot(ball, [0, 0, -40])
    expect(back.apex).toBeGreaterThan(plain.apex + 0.05)
    expect(top.apex).toBeLessThan(plain.apex - 0.05)
    expect(back.range).toBeGreaterThan(plain.range + 0.2)
    expect(top.range).toBeLessThan(plain.range - 0.2)
    expect(plain.side).toBe(0)
    const left = shot(ball, [0, 40, 0])
    const right = shot(ball, [0, -40, 0])
    expect(left.side).toBeLessThan(-0.2)
    expect(right.side).toBeCloseTo(-left.side, 4)
    expect(right.range).toBeCloseTo(left.range, 4)
  }
})

test('shot ranges stay below vacuum range and converge with the timestep', () => {
  const vacuum = shot(rolling, [0, 0, 0])
  expect(Math.abs(vacuum.range - (2 * 8 * 6) / gravity)).toBeLessThan(0.015)
  for (const ball of [cargo, fuel]) {
    const spin: Vec3 = [0, 0, 40]
    const fine = shot(ball, spin, 240)
    expect(fine.range).toBeGreaterThan(7)
    expect(fine.range).toBeLessThan(vacuum.range)
    for (const rate of [60, 120]) {
      const result = shot(ball, spin, rate)
      expect(Math.abs(result.range - fine.range)).toBeLessThan(0.04)
      expect(Math.abs(result.apex - fine.apex)).toBeLessThan(0.02)
    }
  }
})

test('a 5 m FUEL drop matches the quadratic-drag solution for Team 5987’s Cd estimate', () => {
  const drag = 0.5 * 1.2 * Math.PI * fuelRadius ** 2 * 0.63
  expect(fuel.drag!).toBeCloseTo(drag, 6)
  const k = drag / fuel.mass
  const time = Math.acosh(Math.exp(5 * k)) / Math.sqrt(gravity * k)
  for (const rate of [60, 120, 240]) {
    const world = scene(fuel, {}, rate)
    const state = world.get(world.add('ball', { position: [0, 5, 0] }))!
    let prior = 0
    while (state.position[1] > 0 && world.time < 2) {
      prior = state.position[1]
      world.step()
    }
    const y = state.position[1]
    const crossing = world.time + (world.dt * y) / (prior - y)
    expect(Math.abs(crossing - time)).toBeLessThan(world.dt / 7)
  }
})

test('Magnus changes direction without adding speed, even past lift saturation', () => {
  // Spin about Y leaves gravity orthogonal to the plane of the turn.
  for (const drag of [0, cargo.drag!]) {
    const world = scene({ ...cargo, drag, magnus: 100, spinDecay: 0 })
    const id = world.add('ball', { velocity: [8, 0, 0], spin: [0, 80, 0] })
    world.step()
    const [vx, vy, vz] = world.get(id)!.velocity
    const afterDrag = 8 / (1 + (drag * 8 * world.dt) / cargo.mass)
    expect(Math.hypot(vx, vz)).toBeCloseTo(afterDrag, 5)
    expect(vy).toBeCloseTo(-gravity * world.dt, 6)
    const pressureArea = 0.5 * 1.2 * Math.PI * cargoRadius ** 2 * afterDrag ** 2
    expect((-vz * cargo.mass) / (world.dt * pressureArea)).toBeCloseTo(0.35, 3)
  }
})

test('axial spin decays even from rest, without a lateral kick', () => {
  for (const rate of [60, 120, 240]) {
    const world = scene(fuel, {}, rate)
    const id = world.add('ball', { spin: [0, 30, 0] })
    world.advance(1)
    const { position, spin } = world.get(id)!
    expect(position[0]).toBe(0)
    expect(position[2]).toBe(0)
    expect(Math.abs(spin[1] - 30 * Math.exp(-fuel.spinDecay!))).toBeLessThan(0.015)
  }
})

test('absent and zero coefficients keep the same drag and collision trajectory', () => {
  const { magnus, spinDecay, rollingResistance, spinFriction, ...original } = fuel
  const a = scene(original, emptyField)
  const b = scene(
    { ...original, magnus: 0, spinDecay: 0, rollingResistance: 0, spinFriction: 0 },
    emptyField,
  )
  for (const world of [a, b])
    world.add('ball', { position: [0, 1, 0], velocity: [4, -2, 1], spin: [3, 7, 10] })
  for (let i = 0; i < 240; i++) {
    a.step()
    b.step()
    expect(a.hash()).toBe(b.hash())
  }
})

test('rolling resistance needs a loaded support, including during rebound', () => {
  const a = scene({ ...rolling, rollingResistance: 0 }, emptyField)
  const b = scene({ ...rolling, rollingResistance: 1 }, emptyField)
  for (const world of [a, b])
    world.add('ball', {
      position: [0, fuelRadius + 0.015, 0],
      velocity: [1, 0, 0],
      spin: [0, 0, -1 / fuelRadius],
    })
  let near = false,
    rising = false
  for (let i = 0; i < 10; i++) {
    a.step()
    b.step()
    const state = b.pieces[0]
    near ||= b.touching(state.id).length > 0 && b.contacts(state.id).length === 0
    rising ||= state.velocity[1] > 0 && b.contacts(state.id).some((c) => c.force > 0)
    expect(b.hash()).toBe(a.hash())
  }
  expect(near && rising).toBeTrue()
})

test('a loaded wall below field height supplies no rolling resistance', () => {
  const wall: Field = {
    fixtures: [
      {
        id: 'wall',
        parts: [{ shape: { type: 'box', half: [5, 5, 0.1] }, at: [0, -3, -0.1] }],
      },
    ],
  }
  const a = scene({ ...rolling, rollingResistance: 0 }, wall)
  const b = scene({ ...rolling, rollingResistance: 1 }, wall)
  for (const world of [a, b])
    world.add('ball', { position: [0, -3, 0.105], velocity: [1, 1, -1], spin: [2, 3, 4] })
  let hit = false
  for (let i = 0; i < 60; i++) {
    a.step()
    b.step()
    hit ||= b.contacts(b.pieces[0].id).some((c) => c.force > 0)
    expect(a.hash()).toBe(b.hash())
  }
  expect(hit).toBeTrue()
})

test('roll on a raised floor slows as Crr g / (1 + I / mr²) and stops without reversal', () => {
  const shelf: Field = { fixtures: [{ ...emptyField.fixtures![0], at: [0, 5, 0] }] }
  for (const [piece, radius] of [
    [cargo, cargoRadius],
    [fuel, fuelRadius],
  ] as const) {
    const ratio = piece.inertia[0] / (piece.mass * radius ** 2)
    const deceleration = (piece.rollingResistance! * gravity) / (1 + ratio)
    for (const rate of [60, 120, 240]) {
      const world = scene({ ...piece, ...noAir }, shelf, rate)
      const id = world.add('ball', {
        position: [0, 5 + radius, 0],
        velocity: [1, 0, 0],
        spin: [0, 0, -1 / radius],
      })
      const state = world.get(id)!
      world.advance(1)
      expect(Math.abs(state.velocity[0] - (1 - deceleration))).toBeLessThan(0.025)
      while (!state.asleep && world.time < 6) {
        world.step()
        expect(state.velocity[0]).toBeGreaterThan(-0.0001)
        expect(state.spin[2]).toBeLessThan(0.0001)
      }
      expect(state.asleep).toBeTrue()
      expect(Math.abs(state.position[0] - 1 / (2 * deceleration))).toBeLessThan(0.05)
    }
  }
})

test('a slope supplies the projected weight and gravity still accelerates the ball downhill', () => {
  const angle = 0.15
  const world = scene(rolling, {
    fixtures: [{ ...emptyField.fixtures![0], rotation: turn([0, 0, 1], -angle) }],
  })
  const id = world.add('ball', {
    position: [fuelRadius * sin(angle), fuelRadius * cos(angle), 0],
    velocity: [cos(angle), -sin(angle), 0],
    spin: [0, 0, -1 / fuelRadius],
  })
  world.advance(1)
  const [x, y] = world.get(id)!.velocity
  const acceleration = (gravity * (sin(angle) - rolling.rollingResistance! * cos(angle))) / 1.4
  expect(Math.abs(x * cos(angle) - y * sin(angle) - (1 + acceleration))).toBeLessThan(0.025)
})

test('a platform withdrawn this step stops resisting roll immediately', () => {
  const world = scene(rolling, { fixtures: [{ ...emptyField.fixtures![0], moving: true }] })
  const id = world.add('ball', {
    position: [0, fuelRadius, 0],
    velocity: [1, 0, 0],
    spin: [0, 0, -1 / fuelRadius],
  })
  world.advance(0.2)
  const state = world.get(id)!
  const spin = state.spin[2]
  expect(world.contacts(id).length).toBeGreaterThan(0)
  world.move('carpet', { position: [0, -1, 0], rotation: [0, 0, 0, 1] })
  world.advance(0.1)
  expect(world.contacts(id)).toHaveLength(0)
  expect(state.spin[2]).toBeCloseTo(spin, 3)
})

test('last tick’s contact load cannot brake a ball that has cleared a ledge', () => {
  const world = scene(
    { ...rolling, rollingResistance: 0.2 },
    {
      fixtures: [
        {
          id: 'ledge',
          parts: [{ shape: { type: 'box', half: [3, 0.3, 3] }, at: [-3, -0.3, 0] }],
        },
      ],
    },
  )
  const id = world.add('ball', {
    position: [-0.25, fuelRadius, 0],
    velocity: [3, 0, 0],
    spin: [0, 0, -3 / fuelRadius],
  })
  const state = world.get(id)!
  while (state.position[0] < 0 && world.time < 0.2) world.step()
  const [x, y] = state.position
  expect(Math.hypot(x, y)).toBeGreaterThan(fuelRadius)
  expect(world.contacts(id).some((c) => c.force > 0)).toBeTrue()
  const spin = state.spin[2]
  world.step()
  expect(state.spin[2]).toBeCloseTo(spin, 3)
})

test('rolling resistance leaves stationary balls and twist about the support normal alone', () => {
  const world = scene(rolling, emptyField)
  const still = world.add('ball', { position: [0, fuelRadius, 0] })
  const twist = world.add('ball', { position: [1, fuelRadius, 0], spin: [0, 10, 0] })
  world.advance(1)
  expect(world.get(still)!.asleep).toBeTrue()
  expect(world.get(twist)!.spin[1]).toBeCloseTo(10, 2)
  expect(world.get(twist)!.position[0]).toBe(1)
})

test('contact patch friction stops twist in either direction and leaves free spin alone', () => {
  const ball = { ...fuel, ...noAir, rollingResistance: 0 }
  const deceleration = (ball.spinFriction! * ball.mass * gravity * fuelRadius) / ball.inertia[0]
  expect(deceleration).toBeCloseTo(13.08, 1)
  for (const rate of [60, 120, 240]) {
    for (const sign of [-1, 1]) {
      const world = scene(ball, emptyField, rate)
      const spin: Vec3 = [0, sign * 10, 0]
      const floor = world.get(world.add('ball', { position: [0, fuelRadius, 0], spin }))!
      const air = world.get(world.add('ball', { position: [1, 4, 0], spin }))!
      world.advance(0.5)
      // One initial step to establish a measured load.
      const expected = 10 - deceleration * (0.5 - world.dt)
      expect(sign * floor.spin[1]).toBeCloseTo(expected, 2)
      expect(sign * air.spin[1]).toBeCloseTo(10, 2)
      while (!floor.asleep && world.time < 2) {
        world.step()
        expect(sign * floor.spin[1]).toBeGreaterThan(-1e-5)
      }
      expect(floor.asleep).toBeTrue()
      expect(floor.position[0]).toBe(0)
    }
  }
})

test('FUEL loses twist while still rolling, then coasts to the same stop across rates', () => {
  const distances = [60, 120, 240].map((rate) => {
    const world = scene(fuel, emptyField, rate)
    const id = world.add('ball', {
      position: [0, fuelRadius, 0],
      velocity: [1.5, 0, 0],
      spin: [0, 4, -1.5 / fuelRadius],
    })
    const state = world.get(id)!
    world.advance(0.5)
    expect(state.spin[1]).toBeCloseTo(0, 4)
    expect(state.velocity[0]).toBeGreaterThan(1)
    expect(-state.spin[2] * fuelRadius).toBeCloseTo(state.velocity[0], 2)
    world.advance(4)
    expect(state.asleep).toBeTrue()
    return state.position[0]
  })
  expect(Math.max(...distances) - Math.min(...distances)).toBeLessThan(0.03)
})

test('residual axial spin can settle without keeping the solver awake', () => {
  const world = scene({ ...fuel, spinFriction: 0 }, emptyField)
  const id = world.add('ball', { position: [0, fuelRadius, 0], spin: [0, 0.05, 0] })
  world.advance(1)
  expect(world.get(id)!.asleep).toBeTrue()
})

test('flight and rolling resume exactly from a save and replay as recorded', () => {
  const world = scene(fuel, emptyField)
  const air = world.add('ball', { position: [0, 1, 0], velocity: [5, 3, -1], spin: [7, 5, 23] })
  const floor = world.add('ball', {
    position: [0, fuelRadius, 2],
    velocity: [1, 0, 0],
    spin: [0, 4, -1 / fuelRadius],
  })
  world.advance(0.25)
  expect(world.get(floor)!.spin[1]).toBeGreaterThan(0)
  const copy = world.fork()
  worlds.push(copy)
  const track = new Track()
  for (let i = 0; i < 240; i++) {
    world.step()
    copy.step()
    expect(copy.hash()).toBe(world.hash())
    track.record(world)
  }
  const replay = Track.from(track.pack())
  for (const id of [air, floor]) {
    expect(replay.piece(id, 0.5)).toEqual(track.piece(id, 0.5))
    expect(replay.piece(id, world.time)!.position).toEqual(world.get(id)!.position)
  }
})

test('a fast free ball keeps its world spin, orientation and decay through a fork', () => {
  const axis: Vec3 = [2 / 3, -1 / 3, 2 / 3]
  const rotation = turn([1, 0, 0], 0.71)
  for (const rate of [60, 120]) {
    const speed = rate === 60 ? 72 : 110
    const decay = 0.16
    const world = scene({ ...rolling, spinDecay: decay }, {}, rate)
    const id = world.add('ball', { rotation, spin: add([0, 0, 0], axis, speed) })
    world.step()
    const fork = world.fork()
    worlds.push(fork)
    for (let i = 1; i < rate / 4; i++) {
      world.step()
      fork.step()
      expect(fork.hash()).toBe(world.hash())
    }
    const state = world.get(id)!
    const keep = Math.exp(-decay * world.time)
    const expected = multiply(turn(axis, (speed * (1 - keep)) / decay), rotation)
    expect(length(...add(state.spin, axis, -speed * keep))).toBeLessThan(0.0001)
    for (let i = 0; i < 4; i++)
      expect(Math.abs(expected[i] - state.rotation[i])).toBeLessThan(0.00003)
  }
})

test('a prepared contact permits free spin only until the floor carries a load', () => {
  const world = scene(rolling, emptyField, 60)
  const spin: Vec3 = [0, 0, -72]
  const free = world.add('ball', { position: [0, fuelRadius + 0.012, 0], spin })
  const floor = world.add('ball', { position: [1, fuelRadius, 0], velocity: [0, -0.2, 0], spin })
  world.step()
  expect(world.knocks).toHaveLength(0)
  expect(world.touching(free)).toHaveLength(1)
  expect(world.contacts(free)).toHaveLength(0)
  expect(world.get(free)!.spin[2]).toBeCloseTo(-72, 4)
  expect(world.contacts(floor)[0].force).toBeGreaterThan(0)
  expect(world.get(floor)!.velocity[0]).toBeGreaterThan(0)
  expect(world.get(floor)!.spin[2]).toBeGreaterThan(-71.9)
})

test('a fast glancing impact retains both shares of its angular impulse', () => {
  // Solid spheres have I = 2mr²/5. Sticking at the impact point requires
  // Jt = m r ω / 7. Each spin changes by -5ω/14 regardless of impact phase.
  for (const phase of [0.15, 0.63, 0.9]) {
    const world = new RigidWorld({ pieces: { ball: rolling }, sweptBalls: true, rate: 60 })
    worlds.push(world)
    const a = world.add('ball', { velocity: [8, 0, 0], spin: [0, 0, 84] })
    const b = world.add('ball', { position: [2 * fuelRadius + 8 * phase * world.dt, 0, 0] })
    world.step()
    expect(world.knocks).toHaveLength(1)
    expect(world.get(a)!.spin[2]).toBeCloseTo(54, 3)
    expect(world.get(b)!.spin[2]).toBeCloseTo(-30, 3)
    expect(world.get(b)!.velocity[1] + gravity * world.dt).toBeCloseTo(0.9, 4)
    expect(world.get(a)!.velocity[1] + gravity * world.dt).toBeCloseTo(-0.9, 4)
  }
})

test('an early tangent impulse can spin two unspun balls past the free rotation limit', () => {
  const world = new RigidWorld({ pieces: { ball: rolling }, sweptBalls: true, rate: 60 })
  worlds.push(world)
  // They meet at 0.1 dt with 12 m/s of slip and a +X normal.
  const a = world.add('ball', { velocity: [6, 6, 0] })
  const b = world.add('ball', {
    position: [2 * fuelRadius + 0.02, 0.02, 0],
    velocity: [-6, -6, 0],
  })
  world.step()
  expect(world.knocks).toHaveLength(1)
  for (const id of [a, b]) expect(world.get(id)!.spin[2]).toBeCloseTo(-60 / (14 * fuelRadius), 3)
})

test('a spinning launch hits the higher crossing ball and clears the lower one', () => {
  // First shot from the 112.5 mm nip at 4 and 12 m/s. The other comes back
  // at the same speed without spin. At closest approach the upper path
  // overlaps by about 8 mm and the lower path clears by about 8 mm.
  for (const rate of [60, 120, 240]) {
    for (const [height, hits] of [
      [1.69, 1],
      [1.39, 0],
    ]) {
      const world = new RigidWorld({ pieces: { ball: fuel }, sweptBalls: true, rate })
      worlds.push(world)
      world.add('ball', {
        position: [0, 1.45, 0],
        velocity: [5.568, 5.436, 0],
        spin: [0, 0, 67.42],
      })
      world.add('ball', { position: [6.16, height, 0], velocity: [-5.568, 5.436, 0] })
      let count = 0
      for (let i = 0; i < 0.7 * rate; i++) {
        world.step()
        count += world.knocks.length
      }
      expect(count).toBe(hits)
    }
  }
})
