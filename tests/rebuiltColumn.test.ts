import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { add } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { Indexer } from '../src/2026/indexer'
import { hopper, robot } from '../src/2026/robot'

await loadPhysics()

test('a column sliding along the hopper rail gives the robot both components of its recoil', () => {
  // The loose balls touch one another and the rail, clear of carpet, deck and rollers.
  // Whatever they lose, the robot has to gain, once.
  const fuel = { ...pieces.fuel, spec: { ...pieces.fuel.spec, drag: 0, magnus: 0, spinDecay: 0 } }
  for (const rate of [60, 120, 240])
    for (const n of [1, 2, 3])
      for (const reverse of [false, true]) {
        const sim = makeSimulation({ ...field, rate, reactions: true }, { fuel })
        try {
          const { world } = sim
          const bot = sim.addRobot(robot, { x: 7, z: 4, yaw: 0 })
          const mag = new Indexer('blue', bot, world)
          const order = Array.from({ length: n }, (_, i) => i)
          if (reverse) order.reverse()
          let signed: Vec3 = [0, 0, 0]
          for (const i of order) {
            const velocity: Vec3 = [2, 0, 3 + i]
            const id = world.add('fuel', {
              position: [7.14, 0.411, 4 + hopper.halfWidth - (2 * i + 1) * radius],
              velocity,
            })
            signed = add(signed, velocity, -world.pieceSpec(id).mass)
          }
          mag.sample()
          expect(mag.count).toBe(n)
          sim.step([stop])
          mag.sample()
          expect(mag.count).toBe(n)
          expect(bot.gripping).toHaveLength(0)
          for (const b of world.pieces) signed = add(signed, b.velocity, world.pieceSpec(b.id).mass)
          const recoil = bot.pieceLoads.reduce<Vec3>((sum, l) => add(sum, l.impulse), [0, 0, 0])
          expect(recoil[2]).toBeGreaterThan(0.8)
          expect(recoil[0]).toBeGreaterThan(0.1)
          expect(Math.hypot(signed[0] + recoil[0], signed[2] + recoil[2])).toBeLessThan(1e-5)
          expect(bot.pieceLoads.map((l) => l.piece)).toEqual([reverse ? n : 1])
        } finally {
          sim.free()
        }
      }
}, 120_000)
