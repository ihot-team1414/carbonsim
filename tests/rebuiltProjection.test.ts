import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { hopper, robot } from '../src/2026/robot'

await loadPhysics()

const origin = { x: 7, z: 4, yaw: 0 }
// Free of the deck and rollers, a quarter millimetre inside the positive Z panel.
const position: Vec3 = [7.14, 0.411, 4 + hopper.halfWidth - radius - 0.00025]

test('pose repair leaves coasting Fuel alone and preserves real translation and yaw impacts', () => {
  for (const rate of [60, 120, 240]) {
    const trial = (vx: number, vz: number, omega: number, dz: number, yaw: number) => {
      const sim = makeSimulation({ ...field, rate, reactions: true }, pieces)
      try {
        const bot = sim.addRobot(robot, origin)
        const id = sim.world.add('fuel', { position, velocity: [vx, 0, 0] })
        bot.drive(
          { x: 7 + vx / rate, z: 4 + vz / rate + dz, yaw: omega / rate + yaw },
          { vx, vz, omega },
        )
        sim.world.step()
        return sim.world.get(id)!.velocity
      } finally {
        sim.free()
      }
    }
    for (const [dz, yaw] of [
      [-0.005, 0],
      [0, -0.04],
    ]) {
      const [x, , z] = trial(0.75, 0, 0, dz, yaw)
      expect(x).toBeCloseTo(0.75, 3)
      expect(Math.abs(z)).toBeLessThan(1e-4)
    }
    // The rail still moves at 0.6 m/s. Adding a 5 mm correction cannot change that speed.
    const base = trial(0, -0.6, 0, 0, 0)
    const shifted = trial(0, -0.6, 0, -0.005, 0)
    expect(base[2]).toBeLessThan(-0.75)
    expect(shifted[2]).toBeCloseTo(base[2], 2)
    expect(trial(0, 0, -4, 0, 0)[2]).toBeLessThan(-0.7)
  }
})
