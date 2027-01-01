import { afterEach, expect, test } from 'bun:test'
import { stop } from '../shared/physics'
import {
  checkField,
  emptyField,
  gravity,
  loadPhysics,
  Simulation,
  type SavedSimulation,
} from '../shared/physics/rigid'
import { add, rotate } from '../shared/physics/rigid/math'
import { readTerrain, terrainFixtures, type TerrainPanel } from '../shared/physics/rigid/terrain'
import type { RobotSpec } from '../shared/robot'

await loadPhysics()
const hardware = { wheelbase: 0.305, trackwidth: 0.195, wheelRadius: 0.05 }
const cart: RobotSpec = {
  id: 'cart',
  team: 0,
  name: 'Cart',
  credit: { url: '', terms: '' },
  half: 0.34,
  halfLength: 0.43,
  mass: 54,
  drivetrain: { hardware },
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
}
const sink = 0.001 // m that a tyre gives under a quarter of the robot
const step: TerrainPanel = { id: 'step', at: [1, 0.03, 0], length: 2, width: 3, thickness: 0.03 }
const start = { x: 0, z: 0, yaw: 0 }
const sims: Simulation[] = []
afterEach(() => sims.splice(0).forEach((sim) => sim.free()))

function open(panels: readonly TerrainPanel[], saved?: SavedSimulation) {
  const sim = new Simulation(
    {
      pieces: {},
      walls: { bounds: [-5, 5, -4, 4] },
      fixtures: [...emptyField.fixtures!, ...terrainFixtures(panels)],
    },
    saved,
  )
  sims.push(sim)
  return sim
}
const settle = (sim: Simulation, ticks = 90) => {
  for (let i = 0; i < ticks; i++) sim.step(sim.world.robots.map(() => stop))
}

test('terrain imports use fresh finite SI data and reject malformed panels', () => {
  const source = structuredClone([step])
  const result = readTerrain(source)
  expect(result).toEqual(source)
  expect(result[0].at).not.toBe(source[0].at)
  for (const bad of [
    null,
    {},
    Array(1),
    [step, step],
    Array(257).fill(step),
    ...[
      { at: [1, 2] },
      { at: [0, Infinity, 0] },
      { id: '__proto__' },
      { id: ' ' },
      { width: -1 },
      { thickness: 0 },
      { length: NaN },
      { pitch: Math.PI / 2 },
      { yaw: 90 },
      { surface: 2 },
      { slope: 0.1 },
      { moving: true },
    ].map((change) => [{ ...step, ...change }]),
  ])
    expect(() => readTerrain(bad)).toThrow(/terrain/i)
})

test('the top of each solid is the panel, and a parked robot leans with it', () => {
  const yaw = 0.61
  for (const pitch of [-0.2, 0.2]) {
    const bank = { ...step, at: [0, 0.5, 0] as const, length: 4, yaw, pitch, surface: 'deck' }
    const fixtures = terrainFixtures([bank])
    expect(
      checkField({ fixtures, surfaces: { deck: { friction: 0.9, restitution: 0.1 } } }),
    ).toEqual([])
    const [fixture] = fixtures
    const [solid] = fixture.parts
    if (solid.shape.type !== 'box') throw new Error('Expected the panel solid')
    const [dx, dy, dz] = solid.shape.half
    expect([dx, dy, dz]).toEqual([bank.length / 2, bank.thickness / 2, bank.width / 2])
    const corner = add(fixture.at!, rotate(fixture.rotation!, add(solid.at!, [dx, dy, dz])))
    expect(corner[0]).toBeCloseTo(dx * Math.cos(yaw) * Math.cos(pitch) - dz * Math.sin(yaw), 12)
    expect(corner[1]).toBeCloseTo(bank.at[1] + dx * Math.sin(pitch), 12)
    expect(corner[2]).toBeCloseTo(dx * Math.sin(yaw) * Math.cos(pitch) + dz * Math.cos(yaw), 12)

    for (const angle of [0, Math.PI, Math.PI / 2, 0.8]) {
      const sim = open([{ ...step, at: bank.at, length: 4, yaw, pitch }])
      // There is room for it underneath, so say that it starts on top.
      const robot = sim.addRobot(cart, { x: 0.2, z: 0.15, yaw: yaw + angle, y: 0.6 })
      settle(sim, 240)
      const { x, y, z, pitch: lean, roll } = robot.chassis
      const nose = Math.atan(Math.tan(pitch) * Math.cos(angle))
      const distance = x * Math.cos(yaw) + z * Math.sin(yaw)
      expect(Math.abs(y! - (bank.at[1] + distance * Math.tan(pitch)))).toBeLessThan(0.003)
      expect(lean!).toBeCloseTo(nose, 1)
      expect(roll!).toBeCloseTo(Math.atan(Math.tan(pitch) * Math.sin(angle) * Math.cos(nose)), 1)
    }
  }
})

test('tyres roll over a low lip, and a riser above the hub stops the robot', () => {
  const low = open([step])
  const climber = low.addRobot(cart, { ...start, x: -1 })
  for (let i = 0; i < 240; i++) low.step([{ ...stop, vx: 1 }])
  expect(climber.chassis.x).toBeGreaterThan(0.5)
  expect(climber.chassis.y!).toBeCloseTo(step.at[1] - sink, 3)

  const high = open([{ ...step, at: [1, 0.24, 0], thickness: 0.24 }])
  const blocked = high.addRobot(cart, { ...start, x: -1 })
  let peak = 0
  for (let i = 0; i < 200; i++) {
    high.step([{ ...stop, vx: 1.5 }])
    peak = Math.max(peak, blocked.chassis.y!)
  }
  // The foam gives a little, and the nose cannot walk up the face.
  expect(blocked.chassis.x).toBeWithin(-cart.halfLength! - 0.01, -cart.halfLength! + 0.03)
  expect(peak).toBeLessThan(0.02)
})

test('a robot bridges a step on its own wheelbase, and a raised corner lifts one wheel', () => {
  const sim = open([step])
  const across = sim.addRobot(cart, { x: -0.05, z: 0, yaw: 0 })
  settle(sim)
  const angle = Math.asin(step.at[1] / (2 * hardware.wheelbase))
  expect(across.chassis.pitch!).toBeCloseTo(angle, 2)
  expect(sim.support(0).wheels.every((w) => w.contact)).toBeTrue()

  const corner: TerrainPanel = { ...step, at: [0.4, 0.025, 0.3], length: 0.5, width: 0.4 }
  const one = open([corner])
  const robot = one.addRobot(cart, start)
  // It rocks on two of its legs for a second or two.
  settle(one, 360)
  expect(robot.chassis.pitch!).toBeGreaterThan(0.002)
  expect(robot.chassis.roll!).toBeLessThan(-0.002)
  const { wheels } = one.support(0)
  // Three legs of a stiff frame carry it. The fourth hangs.
  expect(wheels.filter((w) => w.contact).length).toBeLessThan(4)
  const weight = wheels.reduce((sum, w) => sum + w.normal, 0)
  expect(weight).toBeWithin(0.98 * cart.mass * gravity, 1.02 * cart.mass * gravity)
})

test('a robot drives over a bridge and resumes the crossing from a checkpoint', () => {
  const height = 0.2
  const panels = [
    { ...step, id: 'bridge', at: [0, height, 0] as const },
    ...[-1, 1].map((side) => ({
      ...step,
      id: 'ramp' + side,
      at: [side * 1.5, height / 2, 0] as const,
      length: Math.hypot(1, height),
      pitch: -side * Math.atan(height),
    })),
  ]
  const sim = open(panels)
  const robot = sim.addRobot(cart, { ...start, x: -2.8 })
  const seen = new Set<string>()
  let replay: Simulation | undefined
  for (let i = 0; i < 660; i++) {
    const command = [{ ...stop, vx: 1.2 }]
    sim.step(command)
    replay?.step(command)
    const { x, y, pitch } = robot.chassis
    if (Math.abs(Math.abs(x) - 1.5) < 0.05) {
      seen.add(x < 0 ? 'up' : 'down')
      expect(Math.abs(y! - height * (2 - Math.abs(x)))).toBeLessThan(0.005)
      expect(pitch!).toBeCloseTo(-Math.sign(x) * Math.atan(height), 1)
      if (!replay) replay = open(panels, structuredClone(sim.save()))
    } else if (Math.abs(x) < 0.5) {
      seen.add('deck')
      expect(Math.abs(y! - height)).toBeLessThan(0.005)
    }
  }
  expect([...seen]).toEqual(['up', 'deck', 'down'])
  expect(robot.chassis.x).toBeGreaterThan(2.5)
  expect(replay!.bodies).toEqual(sim.bodies)
  expect(replay!.world.hash()).toBe(sim.world.hash())
})

test('motors hold a robot on a slope, and one without grip slides down it', () => {
  const pitch = 0.28
  const sim = open([{ ...step, at: [0, 0.5, 0], length: 4, pitch }])
  const parked = sim.addRobot(cart, { ...start, z: -0.7, y: 0.5, pitch })
  const power = { grip: 0.02, openVolts: 12.6, resistance: 0.015, supplyLimit: 60 }
  const icy = { ...cart, drivetrain: { hardware: { ...hardware, power } } }
  const loose = sim.addRobot(icy, { ...start, z: 0.7, y: 0.5, pitch })
  let amps = 0
  for (let i = 0; i < 60; i++)
    sim.step([stop, stop], undefined, (seat, wheels) => {
      if (!seat) amps = Math.max(...wheels.map((w) => Math.abs(w.amps)))
    })
  expect(amps).toBeGreaterThan(3)
  expect(Math.abs(parked.chassis.x)).toBeLessThan(0.04)
  // Along the slope, less the little friction that is left.
  const pull = gravity * (Math.sin(pitch) - 0.02 * Math.cos(pitch)) * Math.cos(pitch)
  expect(loose.chassis.x).toBeWithin(-0.55 * pull * 0.25, -0.4 * pull * 0.25)
})
