import { expect, test } from 'bun:test'
import { gravity, loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { pieces, radius } from '../src/2026/fuel'
import { hopper, robot } from '../src/2026/robot'
await loadPhysics()

// Clear of the deck and rollers. Only gravity and one side panel can
// change the momentum of the two loose balls taken together.
const fuel = {
  ...pieces.fuel.spec,
  drag: 0,
  magnus: 0,
  spinFriction: 0,
  rollingResistance: 0,
  spinDecay: 0,
}
for (const rate of [60, 120, 240])
  test(`the Peregrine panel takes the measured recoil as a FUEL pair separates at ${rate} Hz`, () => {
    for (const side of [-1, 1])
      for (const reverse of [false, true]) {
        const w = new RigidWorld({ rate, pieces: { fuel }, sweptBalls: true, reactions: true })
        try {
          const bot = w.addRobot(robot, { x: 0, z: 0, yaw: 0 }, 'stow')
          const z = hopper.halfWidth - radius - 1 / rate
          const start = [
            [z - 2 * radius - 0.001, 1.8],
            [z, 0.6],
          ]
          if (reverse) start.reverse()
          const both = start.map(([d, v]) =>
            w.get(
              w.add('fuel', { position: [0.14, 0.411, side * d], velocity: [1, 0, side * v] }),
            )!,
          )
          for (let i = 0; i < 3; i++) {
            const prior = both.map((p) => p.velocity)
            w.step()
            expect(bot.gripping).toHaveLength(0)
            if (!i) {
              expect(
                both.every((p) =>
                  w.contacts(p.id).some((c) => c.other.type === 'piece' && c.force > 0),
                ),
              ).toBe(true)
              expect(
                bot.pieceLoads.some((p) => p.link === 'base' && side * p.impulse[2] > 0.2),
              ).toBe(true)
            }
            const residual = [0, 1, 2].map(
              (k) =>
                both.reduce(
                  (sum, p, j) =>
                    sum +
                    fuel.mass * (p.velocity[k] - prior[j][k] + (k === 1 ? gravity / rate : 0)),
                  0,
                ) + bot.pieceLoads.reduce((sum, p) => sum + p.impulse[k], 0),
            )
            expect(Math.hypot(...residual)).toBeLessThan(1e-5)
            for (const p of both) {
              expect(w.get(p.id)).toBe(p)
              expect(p.gate).toBeUndefined()
              expect(p.holder).toBeUndefined()
            }
          }
        } finally {
          w.free()
        }
      }
  })
