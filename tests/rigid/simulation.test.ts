import { afterEach, expect, test } from 'bun:test'
import { stop, type Twist } from '../../shared/physics'
import {
  emptyField,
  gravity,
  loadPhysics,
  Simulation,
  type SavedSimulation,
  type SimulationSpec,
} from '../../shared/physics/rigid'
import type { LinkCollider, RobotSpec } from '../../shared/robot'
import { hookExtension, robot as peregrine, shoe } from '../../src/2026/robot'
import { dockingX } from '../../src/2026/tower'
import { field as rebuilt } from '../../src/2026/field'
import { across, along, barRadius, homeYaw, rungs, tower } from '../../src/2026/measurements'
import { rotate } from '../../shared/physics/rigid/math'
import { forklift, spool } from './otherGames'

await loadPhysics()
const chassis: RobotSpec = {
  id: 'cart',
  name: 'Cart',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.35,
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
}
/** Nothing on these wheels grips, so only contacts change its momentum. */
const sled: RobotSpec = {
  ...chassis,
  id: 'sled',
  drivetrain: {
    hardware: { power: { grip: 0.0001, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 } },
  },
}
const arena = { ...emptyField, walls: { bounds: [-6, 6, -4, 4] as const }, pieces: {} }
const origin = { x: 0, z: 0, yaw: 0 }
const forward = { ...stop, vx: 1.5 }
const simulations: Simulation[] = []
afterEach(() => simulations.splice(0).forEach((sim) => sim.free()))
function open(spec: SimulationSpec = arena, saved?: SavedSimulation) {
  const sim = new Simulation(spec, saved)
  simulations.push(sim)
  return sim
}
const run = (sim: Simulation, seconds: number, requests: readonly Twist[]) => {
  for (let i = 0; i < Math.round(seconds / sim.world.dt); i++) sim.step(requests)
}
/** Everything that the robots hold: momentum in the field and energy. */
function totals(sim: Simulation) {
  const all = sim.world.robots.map((r) => {
    const { machine, state } = sim.rig(r.id)
    return machine.measure(state, gravity)
  })
  return {
    x: all.reduce((sum, m) => sum + m.momentum[0], 0),
    z: all.reduce((sum, m) => sum + m.momentum[2], 0),
    energy: all.reduce((sum, m) => sum + m.energy, 0),
  }
}

test('two robots share a clock, keep their own drive limits and resume with their velocity', () => {
  const sim = open()
  const slow = sim.addRobot(
    { ...chassis, drivetrain: { limits: { maxSpeed: 0.7 } } },
    { x: -2, z: 0, yaw: 0 },
  )
  const fast = sim.addRobot(chassis, { x: 2, z: 0, yaw: Math.PI })
  const drive = [
    { ...stop, vx: 3 },
    { ...stop, vx: -3 },
  ]
  run(sim, 0.5, drive)
  expect(sim.world.time).toBeCloseTo(0.5, 12)
  expect(sim.bodies[0].vx).toBeCloseTo(0.7, 1)
  expect(sim.bodies[1].vx).toBeLessThan(-1.8)
  expect(slow.chassis.x).toBe(sim.bodies[0].x)
  expect(fast.chassis.x).toBe(sim.bodies[1].x)
  const replay = open(arena, structuredClone(sim.save()))
  let peak = 0
  for (let i = 0; i < 150; i++) {
    sim.step(drive, (_a, _b, hit) => (peak = Math.max(peak, hit.impulse)))
    replay.step(drive)
  }
  expect(peak).toBeGreaterThan(3)
  // Foam gives a centimetre or two in a crash. The frames never pass through.
  expect(sim.bodies[1].x - sim.bodies[0].x).toBeGreaterThan(0.67)
  expect(replay.save().rigs).toEqual(sim.save().rigs)
  expect(replay.world.hash()).toBe(sim.world.hash())
})

test('a bad command anywhere in the lineup rejects the entire tick before any wheel turns', () => {
  const sim = open()
  sim.addRobot(chassis, { ...origin, x: -1 })
  sim.addRobot(chassis, { ...origin, x: 1 })
  sim.step([forward, forward])
  const saved = sim.save()
  let efforts = 0
  const step = (commands: Twist[]) => sim.step(commands, undefined, () => efforts++)
  expect(() => step([forward])).toThrow(/one drive command per robot/)
  expect(() => step([forward, forward, stop])).toThrow(/one drive command per robot/)
  for (const bad of [{ vx: NaN }, { vz: Infinity }, { omega: -Infinity }])
    expect(() => step([forward, { ...stop, ...bad }])).toThrow(/robot 1.*finite/i)
  const sparse = [forward, forward]
  delete sparse[1]
  expect(() => step(sparse)).toThrow(/robot 1.*finite/i)
  expect(efforts).toBe(0)
  expect(sim.save().rigs).toEqual(saved.rigs)
  expect(sim.world.time).toBe(sim.world.dt)
  expect(() => open(arena, { ...saved, rigs: saved.rigs.slice(1) })).toThrow(/chassis per robot/)
})

test('another robot in a seat starts at rest with its own hardware', () => {
  const sim = open()
  sim.addRobot(chassis, { ...origin, z: -1 })
  sim.addRobot(chassis, { ...origin, z: 1 })
  run(sim, 0.5, [forward, forward])
  const next = { ...chassis, mass: 60, halfLength: 0.5, drivetrain: { limits: { maxSpeed: 0.1 } } }
  sim.replaceRobot(0, next, { x: -2, z: -1, yaw: 0.3 })
  expect(sim.bodies[0]).toMatchObject({ ...stop, mass: 60, half: 0.35, halfLength: 0.5 })
  expect(sim.bodies[1].vx).toBeGreaterThan(0.5)
  run(sim, 0.5, [forward, forward])
  expect(Math.hypot(sim.bodies[0].vx, sim.bodies[0].vz)).toBeWithin(0.08, 0.13)
  const weight = sim.support(0).wheels.reduce((sum, w) => sum + w.normal, 0)
  expect(weight).toBeWithin(0.98 * 60 * gravity, 1.02 * 60 * gravity)
})

test('coasting robots trade momentum and lose energy in head-on, offset and oblique crashes', () => {
  for (const rate of [60, 120, 240])
    for (const { z, yaw, mass } of [
      { z: 0, yaw: 0, mass: 50 },
      { z: 0.4, yaw: 0, mass: 50 },
      { z: 0.1, yaw: 0.6, mass: 30 },
      { z: -0.2, yaw: 2.2, mass: 65 },
    ]) {
      const seed = open({ ...arena, rate })
      seed.addRobot(sled, { x: -0.8, z: 0, yaw: 0 })
      seed.addRobot({ ...sled, mass }, { x: 0.4, z, yaw })
      run(seed, 0.5, [stop, stop])
      const saved = seed.save()
      saved.rigs[0].velocity = [3, 0, 0]
      const sim = open({ ...arena, rate }, saved)
      const before = totals(sim)
      let hit = false
      for (let i = 0; i < 0.8 * rate; i++) {
        sim.step([stop, stop])
        hit ||= sim.world.robots[0].clashes.some((c) => c.other.type === 'robot')
        const now = totals(sim)
        // Their tyres can still drag with a ten-thousandth of the weight.
        expect(Math.hypot(now.x - before.x, now.z - before.z)).toBeLessThan(0.6)
        expect(now.energy).toBeLessThan(before.energy + 0.5)
      }
      expect(hit).toBeTrue()
      expect(totals(sim).energy).toBeLessThan(0.95 * before.energy)
      expect(sim.bodies[1].vx).toBeGreaterThan(0.5)
    }
})

test('a rail 3 mm thick stops a bumper and a raised arm at full speed', () => {
  const arm: LinkCollider = {
    link: 'mast',
    at: [0.6, 0, 0],
    shape: { type: 'box', half: [0.25, 0.015, 0.02] },
  }
  const reacher: RobotSpec = {
    ...chassis,
    joints: [
      {
        id: 'mast',
        type: 'prismatic',
        origin: [0, 0, 0],
        axis: [0, 1, 0],
        min: 0.3,
        max: 1.2,
        rate: 1,
        acceleration: 4,
      },
    ],
    colliders: [arm],
    poses: { stow: [0.9] },
  }
  for (const rate of [60, 120, 240])
    for (const [y, front, link] of [
      [0.1, 0.35, 'base'],
      [0.9, 0.85, 'mast'],
    ] as const) {
      const shape = { type: 'box', half: [0.0015, 0.08, 1] } as const
      const rail = { id: 'rail', parts: [{ shape, at: [2, y, 0] as const }] }
      const sim = open({ ...arena, rate, fixtures: [...emptyField.fixtures!, rail] })
      const r = sim.addRobot(reacher, { x: -1, z: 0, yaw: 0 })
      // Clotheslined at this speed it may rear up until the arm clears the rail, so
      // follow the tip itself for as long as it is level with that.
      const tip = () => {
        const { position, rotation } = r.link(link)
        const [dx, dy] = rotate(rotation, [front, 0, 0])
        return { x: position[0] + dx, level: Math.abs(position[1] + dy - y) < 0.12 }
      }
      let touched = false
      for (let i = 0; i < 2 * rate && tip().level; i++) {
        sim.step([{ ...stop, vx: 4.5 }])
        touched ||= r.clashes.some((c) => c.link === link && c.other.id === 'rail')
        // Half a kilojoule crushes foam and frame by a few centimetres.
        if (tip().level) expect(tip().x, `${link} at ${rate} Hz`).toBeLessThan(2.07)
      }
      expect(touched).toBeTrue()
      if (tip().level) expect(tip().x).toBeLessThan(2.02)
    }
})

test('a low blow shoves a robot along and the same blow up high rolls it over', () => {
  const strike = (height: number, speed: number) => {
    const sim = open()
    const target = { ...chassis, balance: { base: [0, 0.35, 0] as const, height: 1 } }
    const ram: LinkCollider = {
      link: 'base',
      at: [0, height, 0],
      shape: { type: 'box', half: [0.45, 0.06, 0.3] },
    }
    sim.addRobot({ ...chassis, mass: 65, colliders: [ram] }, { x: -2, z: 0, yaw: 0 })
    const tall: LinkCollider = {
      link: 'base',
      at: [0, 0.5, 0],
      shape: { type: 'box', half: [0.33, 0.45, 0.33] },
    }
    const r = sim.addRobot({ ...target, colliders: [tall] }, origin)
    let lean = 0
    for (let i = 0; i < 3 * 120; i++) {
      sim.step([{ ...stop, vx: i < 200 ? speed : 0 }, stop])
      lean = Math.max(lean, Math.abs(r.chassis.pitch ?? 0))
    }
    return { lean, phase: sim.support(1).phase, x: sim.bodies[1].x }
  }
  const low = strike(0.12, 3)
  const high = strike(0.85, 3.6)
  expect(low.phase).toBe('grounded')
  expect(low.lean).toBeLessThan(0.3)
  expect(low.x).toBeGreaterThan(0.2)
  expect(['tipped', 'falling']).toContain(high.phase)
  expect(high.lean).toBeGreaterThan(1)
})

test('hard braking tips a top-heavy robot over its front wheels and leaves a low one standing', () => {
  const brake = (height: number) => {
    const sim = open()
    sim.addRobot(
      { ...chassis, balance: { base: [0, height, 0], height: 2 * height } },
      { ...origin, x: -5 },
    )
    run(sim, 1.2, [{ ...stop, vx: 4 }])
    const wall = { ...stop, vx: -4 }
    let lifted = 0
    for (let i = 0; i < 200; i++) {
      sim.step([wall])
      const { wheels } = sim.support(0)
      if (!wheels[0].contact && !wheels[1].contact) lifted++
    }
    return { lifted, phase: sim.support(0).phase }
  }
  expect(brake(0.12).lifted).toBe(0)
  expect(brake(0.75).phase).toBe('tipped')
})

test('a lift pushed into a bar stalls against its motor instead of passing through', () => {
  const bar = {
    id: 'bar',
    parts: [{ shape: { type: 'box', half: [0.05, 0.1, 1] }, at: [1.2, 0.12, 0] }],
  } as const
  const sim = open({ ...arena, fixtures: [...emptyField.fixtures!, bar] })
  const lift = sim.addRobot({ ...forklift, rollers: [] }, origin, 'low')
  run(sim, 1.5, [forward])
  const stuck = sim.bodies[0].x
  expect(lift.clashes.map((c) => c.other.id)).toContain('bar')
  run(sim, 0.5, [forward])
  expect(sim.bodies[0].x - stuck).toBeLessThan(0.01)
  // Raising the forks clears it, until the bumper gets there.
  lift.aim('high')
  run(sim, 2, [forward])
  expect(sim.bodies[0].x - stuck).toBeGreaterThan(0.08)
  expect(lift.clashes.map((c) => c.link)).toEqual(['base'])
  expect(lift.arrived).toBeTrue()
})

test('the tyres carry a gripped piece from the moment it leaves the floor', () => {
  const sim = open({ ...arena, pieces: { spool: { ...spool, mass: 1.5 } } })
  const robot = sim.addRobot(forklift, origin, 'low')
  const load = () => sim.support(0).normal
  run(sim, 2, [stop])
  // The forks rest on the carpet here, so they and the tyres share the weight.
  const empty = load()
  expect(sim.support(0).bodyNormal).toBeGreaterThan(50)
  expect(empty).toBeCloseTo(forklift.mass * gravity, 0)
  sim.world.add('spool', { position: [0.62, 0, 0] })
  robot.intake()
  run(sim, 0.5, [stop])
  expect(robot.held).toHaveLength(1)
  robot.aim('high')
  run(sim, 2.5, [stop])
  expect(robot.held).toHaveLength(1)
  expect(load() - empty).toBeWithin(0.9 * 1.5 * gravity, 1.1 * 1.5 * gravity)
})

test('hooks carry a robot off its wheels and set it down again', () => {
  const sim = open({ ...rebuilt, pieces: {}, portableMath: true })
  const r = sim.addRobot(
    peregrine,
    {
      x: along('blue', dockingX),
      z: across('blue', tower),
      yaw: homeYaw('blue'),
    },
    'stow',
  )
  const q = [...r.joints]
  const lift = q.length - 3
  const over = rungs[0] + barRadius + shoe + 0.04
  const move = (fork: number, height: number, seconds: number) => {
    q[lift - 1] = fork
    q[lift] = height
    r.aim(q)
    run(sim, seconds, [stop])
  }
  // Pass the hook over the first pipe, then pull the robot up on it.
  move(0.06, over, 1)
  move(hookExtension, over, 1)
  expect(r.hanging).toBeUndefined()
  move(hookExtension, 0.45, 2)
  const weight = peregrine.mass * gravity
  const { hanging } = r
  expect(hanging?.bars).toEqual(['blue-rung-0'])
  expect(hanging!.floor).toBe(0)
  // The pads on the uprights take or add some load through friction.
  expect(hanging!.loads.reduce((sum, l) => sum + l.force, 0)).toBeWithin(0.7 * weight, 1.5 * weight)
  expect(r.chassis.y!).toBeGreaterThan(0.18)
  move(hookExtension, over, 1.5)
  move(0, over, 1)
  expect(r.hanging).toBeUndefined()
  expect(r.chassis.y!).toBeLessThan(0.005)
  expect(sim.support(0).phase).toBe('grounded')
})
