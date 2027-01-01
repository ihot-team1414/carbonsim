import { afterEach, expect, test } from 'bun:test'
import { stop } from '../../shared/physics'
import {
  emptyField,
  gravity,
  loadPhysics,
  Simulation,
  type SimulationSpec,
} from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { contactLoads } from '../../shared/robot/jointLoads'
import { forklift, spool } from './otherGames'

await loadPhysics()
const walls = { bounds: [-6, 6, -6, 6] as const }
const mount = {
  link: 'lift',
  mass: 2,
  center: [0.1, 0, 0] as const,
  inertia: 0.42,
  stiffness: 18000,
  angularStiffness: 1100,
  damping: 170,
  angularDamping: 11,
  travel: 0.03,
  angularTravel: 0.08,
}
// Almost no grip on the carpet, so that only contacts change its momentum.
const slick = {
  hardware: { power: { grip: 0.0001, supplyLimit: 60, openVolts: 12.6, resistance: 0.016 } },
}
const simulations: Simulation[] = []
afterEach(() => {
  for (const sim of simulations.splice(0)) sim.free()
})
const block = (x: number, y: number) =>
  ({
    id: 'wall',
    at: [x, y, 0],
    parts: [{ at: [0.05, 0, 0], shape: { type: 'box', half: [0.05, 0.2, 1.5] } }],
  }) as const

/** A robot that has raised a spool to 0.75 m and stopped its wheels. */
function raised(rate: number, spec: RobotSpec, wall?: number, options?: Partial<SimulationSpec>) {
  const sim = new Simulation({
    rate,
    walls,
    pieces: { spool },
    fixtures: [...emptyField.fixtures!, ...(wall ? [block(wall, 0.844)] : [])],
    ...options,
  })
  simulations.push(sim)
  const robot = sim.addRobot({ ...spec, flex: [mount] }, { x: 0, z: 0, yaw: 0 }, 'low')
  sim.world.add('spool', { position: [0.62, 0, 0] })
  robot.intake()
  for (let i = 0; i < 1.8 * rate; i++) {
    if (i === rate / 2) robot.aim('high')
    sim.step([stop])
  }
  robot.runRollers({})
  expect(robot.held).toHaveLength(1)
  return { sim, robot }
}
/** Momentum along X of everything that moves, and the energy of its motion. */
function totals(sim: Simulation) {
  let momentum = 0,
    energy = 0
  for (const { id } of sim.world.robots) {
    const { machine, state } = sim.rig(id)
    const own = machine.measure(state, gravity)
    momentum += own.momentum[0]
    energy += own.energy
  }
  for (const p of sim.world.pieces) {
    const [x, y, z] = p.velocity
    momentum += spool.mass * x
    energy += spool.mass * ((x * x + y * y + z * z) / 2 + gravity * p.position[1])
  }
  return { momentum, energy }
}
/** Give every part of a robot and its piece the same extra speed. */
function shove(sim: Simulation, speeds: readonly number[]) {
  const saved = structuredClone(sim.save())
  saved.rigs.forEach((rig, i) => (rig.velocity = [speeds[i], 0, 0]))
  const moved = new Simulation(sim.spec, saved)
  simulations.push(moved)
  return moved
}

test('only the wall slows a coasting forklift through its raised spool', () => {
  for (const rate of [60, 120, 240]) {
    const { sim: parked } = raised(rate, { ...forklift, drivetrain: slick }, 0.81)
    const sim = shove(parked, [0.15])
    const robot = sim.world.robots[0]
    for (let i = 0; i < rate / 10; i++) sim.step([stop])
    const before = totals(sim).momentum
    let pushed = 0
    for (let i = 0; i < 1.5 * rate; i++) {
      sim.step([stop])
      // The frame never reaches the wall. Only the spool does.
      expect(robot.clashes.filter((c) => c.other.id === 'wall')).toHaveLength(0)
      for (const c of sim.world.contacts(robot.held[0].id))
        if (c.other.type === 'fixture' && c.other.id === 'wall')
          pushed += (c.normal[0] * -c.force) / rate
    }
    expect(Math.abs(pushed)).toBeGreaterThan(0.5 * before)
    const lost = before - totals(sim).momentum
    expect(lost).toBeGreaterThan(0.8 * before)
    expect(Math.abs(Math.abs(pushed) - lost)).toBeLessThan(0.1 * before + 0.5)
  }
})

for (const face of ['roller', 'plate', 'grip'] as const)
  test(`coasting against another robot's ${face} through a held spool keeps the momentum`, () => {
    for (const rate of [120, 240]) {
      const { sim: parked } = raised(rate, { ...forklift, drivetrain: slick })
      const roller = {
        ...forklift.rollers[0],
        link: 'base',
        at: [0.62, 0.926, 0.03] as const,
        wheels: [0],
        radius: 0.04,
      }
      const plate = {
        link: 'base',
        at: [0.62, 0.844, 0.0],
        shape: { type: 'box', half: [0.04, 0.12, 0.08] },
      } as const
      const spec: RobotSpec =
        face === 'grip'
          ? { ...forklift, flex: [mount], drivetrain: slick }
          : {
              ...forklift,
              drivetrain: slick,
              colliders: face === 'plate' ? [plate] : [],
              rollers: face === 'roller' ? [roller] : [],
            }
      const other = parked.addRobot(spec, { x: 1.6, z: 0, yaw: Math.PI }, 'low')
      if (face === 'grip') {
        parked.world.add('spool', { position: [1.6 - 0.62, 0, 0] })
        other.intake()
        for (let i = 0; i < 1.8 * rate; i++) {
          if (i === rate / 2) other.aim('high')
          parked.step([stop, stop])
        }
        other.runRollers({})
        expect(other.held).toHaveLength(1)
      } else for (let i = 0; i < rate / 2; i++) parked.step([stop, stop])
      const sim = shove(parked, [0, -0.4])
      for (let i = 0; i < 3; i++) sim.step([stop, stop])
      const before = totals(sim)
      let met = false
      for (let i = 0; i < 2 * rate; i++) {
        sim.step([stop, stop])
        met ||= sim.bodies[0].vx < -0.02
        const now = totals(sim)
        // Springs give back what they stored, never more.
        expect(now.energy).toBeLessThan(before.energy + 0.25)
      }
      expect(met).toBeTrue()
      // The tyres can still drag with a ten-thousandth of the weight.
      expect(Math.abs(totals(sim).momentum - before.momentum)).toBeLessThan(0.7)
    }
  })

test('the tyres receive the wall load once and restore with a pending contact', () => {
  const { sim, robot } = raised(120, forklift, 1.02)
  for (let i = 0; i < 120; i++) sim.step([{ ...stop, vx: i < 80 ? 0.48 : 0 }])
  expect(sim.bodies[0].mass).toBe(forklift.mass)
  expect(robot.deflections[0].displacement[0]).toBeLessThan(-0.0005)
  expect(contactLoads(robot, sim.world.dt)).toHaveLength(1)
  const weight = (forklift.mass + spool.mass) * gravity
  expect(Math.abs(sim.support(0).normal - weight)).toBeLessThan(0.05 * weight)
  const restored = new Simulation(sim.spec, structuredClone(sim.save()))
  simulations.push(restored)
  for (let i = 0; i < 20; i++) {
    sim.step([stop])
    restored.step([stop])
  }
  expect(restored.bodies).toEqual(sim.bodies)
  expect(restored.support(0)).toEqual(sim.support(0))
  expect(restored.world.hash()).toEqual(sim.world.hash())
})
