// Contacts, hooks and wheels may only pass energy on or lose it.
import { afterEach, expect, test } from 'bun:test'
import { stop } from '../../shared/physics'
import {
  emptyField,
  gravity,
  loadPhysics,
  Simulation,
  type SavedSimulation,
  type SimulationSpec,
  type Vec3,
} from '../../shared/physics/rigid'
import { turn } from '../../shared/physics/rigid/math'
import type { LinkCollider, RobotSpec } from '../../shared/robot'
import { hab } from '../../src/2019/layout'
import { footClearance, open as jaws, robot as meridian } from '../../src/2019/robot'
import { season as rebuilt } from '../../src/2026/game'
import { errors } from './robotTrials'

await loadPhysics()
const simulations: Simulation[] = []
afterEach(() => simulations.splice(0).forEach((sim) => sim.free()))
function open(spec: SimulationSpec, saved?: SavedSimulation) {
  const sim = new Simulation(spec, saved)
  simulations.push(sim)
  return sim
}
const energy = (sim: Simulation) =>
  sim.world.robots.reduce((sum, { id }) => {
    const { machine, state } = sim.rig(id)
    return sum + machine.measure(state, gravity).energy
  }, 0)
const arena: SimulationSpec = {
  ...emptyField,
  walls: { bounds: [-8, 8, -8, 8] },
  pieces: {},
}
const box = (at: Vec3, half: Vec3): LinkCollider => ({
  link: 'mast',
  at,
  shape: { type: 'box', half },
})

test('a robot that swings on its hook never swings higher by itself', () => {
  const bar = 2.1
  const hanger: RobotSpec = {
    id: 'hanger',
    name: 'Hanger',
    team: 0,
    credit: { url: '', terms: '' },
    mass: 50,
    half: 0.35,
    balance: { base: [0.02, 0.25, 0], height: 0.5 },
    joints: [
      {
        id: 'mast',
        type: 'prismatic',
        origin: [0, 0, 0],
        axis: [0, 1, 0],
        min: 0,
        max: 0.1,
        rate: 0.5,
        acceleration: 2,
      },
    ],
    // A mast, and a hook that is open toward the back.
    colliders: [
      box([0.05, 0.75, 0], [0.02, 0.65, 0.02]),
      box([0, 1.42, 0], [0.07, 0.02, 0.02]),
      box([-0.05, 1.37, 0], [0.02, 0.03, 0.02]),
    ],
    rollers: [],
    pockets: [],
    handles: {},
    poses: { stow: [0] },
    hooks: ['mast'],
  }
  for (const rate of [60, 120, 240])
    for (const lean of [0.15, 0.4]) {
      const sim = open({
        ...arena,
        rate,
        fixtures: [
          ...emptyField.fixtures!,
          {
            id: 'bar',
            parts: [
              {
                shape: { type: 'cylinder', radius: 0.021, halfHeight: 1 },
                at: [0, bar, 0],
                rotation: turn([1, 0, 0], Math.PI / 2),
              },
            ],
          },
        ],
      })
      // Hold it back about the bar, then let go.
      const down = 1.4 - 0.021
      sim.addRobot(hanger, {
        x: down * Math.sin(lean),
        z: 0,
        yaw: 0,
        y: bar - down * Math.cos(lean) + 0.001,
        pitch: lean,
      })
      // The mast gives a little at first, and its motor pulls it back up.
      for (let i = 0; i < 1.5 * rate; i++) sim.step([stop])
      const first = energy(sim)
      let last = first,
        high = 0,
        peak = 0
      for (let i = 0; i < 12 * rate; i++) {
        sim.step([stop])
        const now = energy(sim)
        expect(now).toBeLessThan(last + 0.5)
        last = Math.min(last, now)
        const tilt = Math.abs(sim.world.robots[0].chassis.pitch!)
        if (i < 3 * rate) high = Math.max(high, tilt)
        if (i > 9 * rate) peak = Math.max(peak, tilt)
      }
      expect(sim.world.robots[0].hanging!.bars).toEqual(['bar'])
      expect(peak).toBeLessThan(high)
      expect(last).toBeLessThan(first)
    }
}, 30_000)

test('two robots full of corners cannot gain energy from a crash', () => {
  // Arms, hoppers and hooks of the 2026 robot meet in every direction.
  const slippery: RobotSpec = {
    ...rebuilt.robot,
    drivetrain: {
      ...rebuilt.robot.drivetrain,
      hardware: {
        ...rebuilt.robot.drivetrain?.hardware,
        power: { grip: 0.0001, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 },
      },
    },
  }
  let hard = 0
  for (let seed = 1; seed <= 24; seed++) {
    const e = errors(seed)
    const sim = open({ ...arena, rate: 60 })
    const poses = Object.keys(slippery.poses)
    const pose = () => poses[Math.floor(e.from(0, poses.length - 0.01))]
    sim.addRobot(slippery, { x: -0.9, z: e.off(0.5), yaw: e.off(Math.PI) }, pose())
    sim.addRobot(slippery, { x: 0.9, z: e.off(0.5), yaw: e.off(Math.PI) }, pose())
    for (let i = 0; i < 30; i++) sim.step([stop, stop])
    const saved = sim.save()
    saved.rigs[0].velocity = [e.from(2, 4.5), 0, 0]
    saved.rigs[1].velocity = [-e.from(0, 4), 0, 0]
    saved.rigs[1].spin = [0, e.off(4), 0]
    const crash = open({ ...arena, rate: 60 }, saved)
    const before = energy(crash)
    for (let i = 0; i < 90; i++) {
      crash.step([stop, stop])
      for (const { impulse = 0 } of crash.world.robots[0].clashes) hard = Math.max(hard, impulse)
      // Motors that hold an arm can push back a little.
      expect(energy(crash), `crash ${seed} at tick ${i}`).toBeLessThan(before + 15)
    }
  }
  expect(hard).toBeGreaterThan(30)
}, 60_000)

test('a small driven wheel that is dragged past its free speed only brakes', () => {
  const sim = open({ ...arena, rate: 120 })
  const travel = hab.high - hab.low + footClearance
  const bot = sim.addRobot(meridian, { x: 0, z: 0, yaw: 0 })
  bot.aim([0.779, 0, jaws, travel, 0, 0, 0])
  for (let i = 0; i < 180; i++) sim.step([stop])
  const saved = sim.save()
  saved.rigs[0].velocity = [4, 0, 0]
  const dragged = open({ ...arena, rate: 120 }, saved)
  const before = energy(dragged)
  for (let i = 0; i < 120; i++) {
    dragged.step([stop])
    expect(energy(dragged)).toBeLessThan(before + 5)
    for (const [, speed] of dragged.rig(0).state.treads) expect(Math.abs(speed)).toBeLessThan(4.5)
  }
  expect(energy(dragged)).toBeLessThan(0.5 * before)
})

test('two robots that ram each other can drive apart again', () => {
  // Each has a bumper skirt of 12 mm sheet. Foam gives more than half of that, so a
  // blow can push one skirt past the middle of the other.
  for (const k of [6, 8, 14, 34]) {
    const sim = open(arena)
    const yaw = (k * 2.399963) % (2 * Math.PI)
    const aside = (((k * 7) % 11) / 10 - 0.5) * 0.9
    sim.addRobot(meridian, { x: -1.5, z: 0, yaw }, 'stow')
    sim.addRobot(meridian, { x: 1.5, z: aside, yaw: ((k * 5) % 13) * 0.24 }, 'stow')
    const apart = () => {
      const [a, b] = sim.bodies
      return { x: a.x - b.x, z: a.z - b.z, d: Math.hypot(a.x - b.x, a.z - b.z) }
    }
    for (let i = 0; i < 192; i++)
      sim.step([
        { vx: 4.2, vz: 0, omega: i < 60 ? 1.5 : 0 },
        { vx: -4.2, vz: 0, omega: 0 },
      ])
    expect(apart().d, 'ram ' + k).toBeLessThan(1.6)
    for (let i = 0; i < 144; i++) {
      const { x, z, d } = apart()
      const away = { vx: (2 * x) / d, vz: (2 * z) / d, omega: 0 }
      sim.step([away, { vx: -away.vx, vz: -away.vz, omega: 0 }])
    }
    expect(apart().d, 'ram ' + k).toBeGreaterThan(2)
  }
}, 120_000)
