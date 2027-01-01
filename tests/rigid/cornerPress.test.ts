import { expect, test } from 'bun:test'
import { emptyField, loadPhysics, RigidWorld } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()
const algae = pieces.algae.spec
const shape = algae.body[0].shape
if (shape.type !== 'ball') throw Error()
const radius = shape.radius
const cart: RobotSpec = {
  id: 'ram',
  name: 'Test ram',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.3,
  poses: { stow: [] },
  handles: {},
  colliders: [],
  rollers: [],
  joints: [],
  pockets: [],
}

test('a held ball carries both opposed loads even when the deeper axis changes', () => {
  for (const rate of [60, 120, 240])
    for (const ratio of [1, 0.75]) {
      const w = new RigidWorld({ ...emptyField, pieces: { algae }, reactions: true, rate })
      try {
        const id = w.add('algae', { position: [0, radius, 0] })
        const axes = [1, -1, 2, -2]
        const pose = (axis: number, depth: number) => {
          const z = Math.abs(axis) === 2
          const d = Math.sign(axis) * (0.61 + radius - depth * (z ? ratio : 1))
          return { x: z ? 0 : d, z: z ? d : 0, yaw: 0 }
        }
        // The four narrow faces do not touch one another.
        const bots = axes.map((axis) => {
          const z = Math.abs(axis) === 2
          const s = -0.6 * Math.sign(axis)
          return w.addRobot(
            {
              ...cart,
              colliders: [
                {
                  link: 'base',
                  at: z ? [0, radius, s] : [s, radius, 0],
                  shape: { type: 'box', half: z ? [0.08, 0.12, 0.01] : [0.01, 0.12, 0.08] },
                },
              ],
            },
            pose(axis, -0.005),
            'stow',
          )
        })
        let work = 0
        let previous = axes.map(() => 0)
        for (let i = 1; i <= rate * 1.5; i++) {
          const t = i / rate
          const depth = -0.005 + 0.05 * Math.min(1, 2 * t, 3 - 2 * t)
          const before = bots.map((bot, j) => (j < 2 ? bot.chassis.x : bot.chassis.z))
          bots.forEach((bot, j) => bot.drive(pose(axes[j], depth)))
          w.step()
          const loads = bots.map((bot, j) =>
            bot.pieceLoads.reduce((n, p) => n + p.impulse[j < 2 ? 0 : 2] * rate, 0),
          )
          bots.forEach((bot, j) => {
            const at = j < 2 ? bot.chassis.x : bot.chassis.z
            work -= ((at - before[j]) * (loads[j] + previous[j])) / 2
          })
          previous = loads
          if (t < 0.75 || t > 1) continue
          const patches = w.contacts(id).filter((c) => c.plate && c.force > 0)
          expect(patches).toHaveLength(4)
          for (const c of patches) {
            const k = algae.plateStiffness
            expect(
              Math.abs(c.force - 0.09 * k * (Math.abs(c.normal[2]) > 0.9 ? ratio : 1)),
            ).toBeLessThan(7)
          }
          expect(Math.hypot(...w.get(id)!.velocity)).toBeLessThan(0.002)
        }
        expect(work).toBeGreaterThan(0)
        expect(work).toBeLessThan(3)
        expect(w.contacts(id).some((c) => c.plate)).toBeFalse()
      } finally {
        w.free()
      }
    }
})

test('roller pressure on one carriage excludes the other carriage', () => {
  const w = new RigidWorld({ pieces: { algae }, reactions: true, rate: 120 })
  try {
    const id = w.add('algae', { position: [0, 0.5, 0] })
    const bots = [-1, 1].map((sign) =>
      w.addRobot(
        {
          ...cart,
          rollers: [
            {
              link: 'base',
              id: 'tread',
              at: [-sign * 0.6, 0.5 + sign * (radius + 0.04), 0],
              axis: [0, 0, 1],
              wheels: [0],
              radius: 0.055,
              width: 0.035,
              stiffness: 3200,
              friction: 0.8,
              inward: 1,
              speed: 1.8,
            },
          ],
        },
        { x: sign * 0.6, z: 0, yaw: 0 },
        'stow',
      ),
    )
    w.step()
    for (const b of bots) {
      const g = b.gripping.find((hit) => hit.piece === id)!
      expect(g.rollers[0]).toBeGreaterThan(1)
      expect(g.force).toBeCloseTo(g.rollers[0], 6)
    }
  } finally {
    w.free()
  }
})
