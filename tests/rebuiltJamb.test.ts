import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { half, hopper, robot } from '../src/2026/robot'

await loadPhysics()

// Loose witnesses near the hopper panels, clear of all moving treads.
const witness = (z: number, side: number) =>
  [7.14, 0.411, z + side * (hopper.halfWidth - radius - 0.00025)] as const

test('bumpers that start pressed together ease apart without launching loose Fuel', () => {
  // A post above bumper height may also overlap the stowed pickup, or stand just clear of it.
  for (const face of [0.36, 0.368, 9])
    for (const overlap of [0.01, 0.024, 0.04])
      for (const rate of [60, 120, 240]) {
        const post = {
          id: 'post',
          parts: [
            {
              at: [7.245, 0.38, 4 + face + 0.04],
              shape: { type: 'box', half: [0.06, 0.13, 0.04] },
            },
          ],
        } as const
        const sim = makeSimulation({ ...field, fixtures: [post], rate, reactions: true }, pieces)
        try {
          const a = sim.addRobot(robot, { x: 7, z: 4, yaw: 0 })
          sim.addRobot(robot, { x: 7, z: 4 - 2 * half + overlap, yaw: 0 })
          const balls = [-1, 1].map((side) =>
            sim.world.add('fuel', { position: [...witness(4, side)] }),
          )
          const met = new Set<string>()
          for (let tick = 0; tick < rate / 2; tick++) {
            sim.step([stop, stop])
            for (const { link, other } of a.clashes)
              met.add(other.type === 'fixture' ? `${link} ${other.id}` : link)
            // The padding holds a few joules. An overlap divided by the length of a tick
            // would be 0.6 to 10 m/s.
            for (const b of sim.bodies) expect(Math.hypot(b.vx, b.vz)).toBeLessThan(0.5)
            for (const id of balls) {
              const [x, , z] = sim.world.get(id)!.velocity
              expect(Math.hypot(x, z)).toBeLessThan(0.9)
            }
          }
          expect([...met]).toContain('base')
          if (face === 0.36) expect([...met]).toContain('pickup post')
        } finally {
          sim.free()
        }
      }
}, 120_000)

test('a robot that creeps into a wall cannot launch a ball from its rail', () => {
  for (const rate of [60, 120, 240]) {
    const sim = makeSimulation({ ...field, rate, reactions: true }, pieces)
    try {
      const z = half + 0.001
      const bot = sim.addRobot(robot, { x: 7, z, yaw: 0 })
      const id = sim.world.add('fuel', { position: [...witness(z, -1)] })
      for (let tick = 0; tick < rate / 2; tick++) {
        sim.step([{ ...stop, vz: -0.2 }])
        expect(Math.abs(sim.world.get(id)!.velocity[2])).toBeLessThan(0.3)
      }
      expect(bot.chassis.z).toBeWithin(half - 0.005, half + 0.001)
    } finally {
      sim.free()
    }
  }
})
