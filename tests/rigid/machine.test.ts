import { expect, test } from 'bun:test'
import { availableTorque } from '../../shared/physics/powertrain'
import { gravity, loadPhysics } from '../../shared/physics/rigid'
import { actuator, deliver, Machine, type MachineState } from '../../shared/physics/rigid/machine'
import {
  add,
  conjugate,
  cross,
  length,
  rotate,
  turn,
  type Vec3,
} from '../../shared/physics/rigid/math'
import { jointLoads } from '../../shared/robot/jointLoads'
import { draw } from '../../shared/sim'
import { robot as relay } from '../../src/2018/robot'
import { atoll } from '../../src/2025/robots/atoll'

await loadPhysics()

// Atoll has a measured mass for every link, a lift, turning arms and followers.
const machine = new Machine(atoll)
const middle = machine.driven.map((j) => (j.min + j.max) / 2)

function sample(seed: number) {
  let n = 0
  const at = (low: number, high: number) => low + (high - low) * draw(seed, n++)
  const vector = (size: number): Vec3 => [at(-size, size), at(-size, size), at(-size, size)]
  return {
    q: machine.driven.map((j) => at(j.min, j.max)),
    speed: machine.driven.map((j) => at(-j.rate, j.rate) / 2),
    effort: machine.driven.map(() => at(-60, 60)),
    spin: vector(3),
    gravity: rotate(turn([0.6, 0, 0.8], at(-1, 1)), [0, -gravity, 0]),
    force: {
      link: 1 + Math.floor(at(0, machine.links.length - 1)),
      at: vector(0.5),
      force: vector(200),
      torque: vector(20),
    },
  }
}

test('its accelerations need exactly the applied efforts by an independent inverse dynamics', () => {
  for (let seed = 0; seed < 40; seed++) {
    const { q, speed, effort, spin, gravity: down, force } = sample(seed)
    const a = machine.accelerate(machine.frame(q), { gravity: down, spin, speed }, effort, [force])
    const { joints } = jointLoads(
      atoll,
      { moving: atoll.balance!.moving!, gravity: down },
      {
        q,
        speed,
        acceleration: [...a.slice(6)],
        baseAcceleration: [a[0], a[1], a[2]],
        baseOmega: spin,
        baseAlpha: [a[3], a[4], a[5]],
        contacts: [{ ...force, link: machine.links[force.link] }],
      },
    )
    joints.forEach((load, i) => expect(load.effort).toBeCloseTo(effort[i], 6))
  }
})

test('a robot in free flight keeps its momentum and energy while its arms swing', () => {
  const start: MachineState = {
    position: [0, 2, 0],
    rotation: turn([0, 0, 1], 0.4),
    velocity: [1, 2, -0.5],
    spin: [0.8, -1.2, 0.5],
    q: middle,
    speed: machine.driven.map((j) => j.rate * 0.1),
  }
  const run = (steps: number) => {
    let s = start
    const still = machine.driven.map(() => 0)
    for (let i = 0; i < steps; i++) s = machine.step(s, 0.1 / steps, still, [0, -gravity, 0])
    return machine.measure(s, gravity)
  }
  const before = machine.measure(start, gravity)
  const drift = [400, 800].map((steps) => {
    const { energy, momentum } = run(steps)
    expect(momentum[0]).toBeCloseTo(before.momentum[0], 1)
    expect(momentum[2]).toBeCloseTo(before.momentum[2], 1)
    expect(momentum[1] - before.momentum[1]).toBeCloseTo(-atoll.mass * gravity * 0.1, 1)
    return Math.abs(energy - before.energy)
  })
  // The error belongs to the step size and halves with it.
  expect(drift[0]).toBeLessThan(0.01 * before.energy)
  expect(drift[1] / drift[0]).toBeWithin(0.4, 0.6)
})

test('an arm that pushes off throws the chassis the other way', () => {
  const still = { gravity: [0, 0, 0] as Vec3, spin: [0, 0, 0] as Vec3 }
  const lift = machine.driven.findIndex((j) => j.type === 'prismatic')
  const effort = machine.driven.map((_, i) => (i === lift ? 300 : 0))
  const a = machine.accelerate(
    machine.frame(middle),
    { ...still, speed: middle.map(() => 0) },
    effort,
  )
  expect(a[6 + lift]).toBeGreaterThan(0)
  expect(a[1] * Math.sign(machine.driven[lift].axis[1])).toBeLessThan(0)
  // Nothing outside the robot pushed, so its mass centre stays where it was.
  let s: MachineState = {
    position: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    q: middle,
    speed: middle.map(() => 0),
  }
  for (let i = 0; i < 100; i++) s = machine.step(s, 0.0002, effort, [0, 0, 0])
  expect(length(...machine.measure(s, 0).momentum)).toBeLessThan(0.05)
  expect(length(...s.velocity)).toBeGreaterThan(0.05)
})

test('a joint motor delivers what its curve, current limit and gearbox allow', () => {
  const motor = {
    motor: 'neo',
    count: 2,
    ratio: 9,
    efficiency: 0.85,
    currentLimit: 40,
    drumRadius: 0.022,
  } as const
  const a = actuator(motor, true)
  const { drumRadius, ...gearbox } = motor
  for (const speed of [0.1, 0.6, 1.1]) {
    const most = deliver(a, speed, 1e6)
    // The same motor through the sizing tool, which searches its own model.
    const torque = availableTorque(gearbox, speed / drumRadius, { openVolts: 12, resistance: 0 })!
    expect(most.effort / (torque / drumRadius)).toBeWithin(0.97, 1.03)
    expect(Math.abs(most.amps)).toBeLessThanOrEqual(40 + 1e-9)
    expect(Math.abs(most.volts)).toBeLessThanOrEqual(12 + 1e-9)
  }
  // Past its free speed it can only brake, and a modest request is met exactly.
  expect(deliver(a, 1.6, 1e6).effort).toBeLessThan(0)
  expect(deliver(a, 0.3, 120).effort).toBeCloseTo(120, 6)
})

// Relay's elevator on two NEOs, with its carriage made heavier. The robot stands
// on four tyre springs, so the floor feels everything the motors do.
function hoist(scale: number) {
  const motor = {
    motor: 'neo',
    count: 2,
    ratio: 6,
    efficiency: 0.85,
    currentLimit: 40,
    drumRadius: 0.0191,
  } as const
  const drive = actuator(motor, true)
  const moving = relay.balance!.moving!.map((m) => ({ ...m, mass: m.mass * scale }))
  // The climber and jaws list no mass yet. Give each a kilogram.
  const bare = relay.joints.filter((j) => !moving.some((m) => m.link === j.id))
  const spec = {
    ...relay,
    flex: undefined,
    mass: 45 + moving.reduce((sum, m) => sum + m.mass, 0) + bare.length,
    balance: {
      ...relay.balance!,
      moving: [...moving, ...bare.map((j) => ({ link: j.id, mass: 1, at: [0, 0, 0] as Vec3 }))],
    },
  }
  const m = new Machine(spec)
  const { wheelbase, trackwidth } = relay.drivetrain!.hardware! as Record<string, number>
  const wheels = [-1, 1].flatMap((i) =>
    [-1, 1].map((j): Vec3 => [i * wheelbase, 0, j * trackwidth]),
  )
  const weight = spec.mass * gravity
  const stiffness = weight / 4 / 0.001
  const damping = 0.4 * Math.sqrt(stiffness * spec.mass)
  let s: MachineState = {
    position: [0, -0.001, 0],
    rotation: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    q: [...relay.poses.floor],
    speed: relay.poses.floor.map(() => 0),
  }
  const hold = [...s.q]
  const start = s.q[0]
  let pressed = 0
  let count = 0
  const h = 1 / 2400
  for (let i = 0; i < 0.9 / h; i++) {
    let floor = 0
    const forces = wheels.map((at) => {
      const arm = rotate(s.rotation, at)
      const v = add(s.velocity, cross(s.spin, arm))
      const push = Math.max(0, -stiffness * (s.position[1] + arm[1]) - damping * v[1])
      floor += push
      return { link: 0, at, force: rotate(conjugate(s.rotation), [0, push, 0]) }
    })
    // Full current until near the top. Stiff brakes hold every other joint.
    const effort = s.q.map((q, k) => 40000 * (hold[k] - q) - 400 * s.speed[k])
    effort[0] = deliver(drive, s.speed[0], 1e6).effort
    s.q.forEach((q, k) => (effort[k] += m.stop(k, q, s.speed[k])))
    s = m.step(s, h, effort, [0, -gravity, 0], forces)
    if (i * h < 0.1) continue
    pressed += floor
    count++
  }
  return { rise: s.q[0] - start, floor: pressed / count / weight, y: s.position[1] }
}

test('the same elevator motors lift a light carriage quickly and stall under a heavy one', () => {
  const [light, loaded, heavy] = [1, 4, 12].map(hoist)
  expect(light.rise).toBeGreaterThan(1)
  expect(loaded.rise).toBeWithin(0.1, 0.9 * light.rise)
  // It sinks a hair into the bottom stop and stays there.
  expect(heavy.rise).toBeWithin(-0.004, 0.001)
  for (const { floor, y } of [light, loaded, heavy]) {
    expect(floor).toBeWithin(0.9, 1.2)
    expect(Math.abs(y)).toBeLessThan(0.01)
  }
})
