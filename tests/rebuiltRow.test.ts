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

test('two loose balls sliding along the same rail return their full recoil once', () => {
  // The rear ball closes on its neighbor as both hit the same side panel.
  // The rail and their shared contact are the only horizontal interactions.
  const fuel = { ...pieces.fuel, spec: { ...pieces.fuel.spec, drag: 0, magnus: 0, spinDecay: 0 } }
  for (const rate of [60, 120, 240])
    for (const side of [-1, 1])
      for (const reverse of [false, true]) {
        const sim = makeSimulation({ ...field, rate, reactions: true }, { fuel })
        try {
          const { world } = sim
          const bot = sim.addRobot(robot, { x: 7, z: 4, yaw: 0 })
          const mag = new Indexer('blue', bot, world)
          let change: Vec3 = [0, 0, 0]
          for (const i of reverse ? [1, 0] : [0, 1]) {
            const velocity: Vec3 = [3 - 2 * i, 0, 3 * side]
            const id = world.add('fuel', {
              position: [7.09 + 2 * i * radius, 0.411, 4 + side * (hopper.halfWidth - radius)],
              velocity,
            })
            change = add(change, velocity, -world.pieceSpec(id).mass)
          }
          sim.step([stop])
          mag.sample()
          expect(mag.count).toBe(2)
          expect(bot.gripping).toHaveLength(0)
          expect(bot.pieceLoads.map((l) => l.piece).sort()).toEqual([1, 2])
          for (const b of world.pieces) {
            const contacts = world.contacts(b.id)
            expect(contacts.some((c) => c.other.type === 'piece' && c.force > 0)).toBe(true)
            expect(contacts.some((c) => c.other.type === 'robot' && c.force > 0)).toBe(true)
            change = add(change, b.velocity, world.pieceSpec(b.id).mass)
          }
          const recoil = bot.pieceLoads.reduce<Vec3>((sum, l) => add(sum, l.impulse), [0, 0, 0])
          expect(side * recoil[2]).toBeGreaterThan(1)
          expect(recoil[0]).toBeGreaterThan(0.1)
          expect(Math.hypot(change[0] + recoil[0], change[2] + recoil[2])).toBeLessThan(1e-5)
        } finally {
          sim.free()
        }
      }
}, 120_000)
