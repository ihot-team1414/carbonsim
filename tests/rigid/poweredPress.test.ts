import { expect, test } from 'bun:test'
import { gravity, loadPhysics, RigidWorld, samplePiece } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()

// The reported roller gap is geometric interference. No wheel force was measured.
test('powered top and bottom rollers load an Algae between two closing pairs of plates', () => {
  for (const rate of [60, 120, 240, 480])
    for (const clamshell of [false, true]) {
      const factor = clamshell ? 3.75 / 4.75 : 1
      const mass = (clamshell ? 0.953 : 1.032) / 1.012
      const size = 16.5 / 16.25
      const sample = samplePiece(pieces.algae.spec, 'a', 1, {
        seed: 1,
        profiles: { a: { size: [size, size], mass: [mass, mass], stiffness: [factor, factor] } },
      })
      const a = { ...sample, drag: 0, magnus: 0, spinDecay: 0, rollingResistance: 0 }
      const r = 0.4191 / 2,
        y = 0.5
      const w = new RigidWorld({ pieces: { a }, rate, reactions: true })
      try {
        const id = w.add('a', { position: [0, y, 0] })
        const ball = w.get(id)!
        const cart: RobotSpec = {
          id: 'ram',
          name: 'Ram',
          team: 0,
          credit: { url: '', terms: '' },
          mass: 50,
          half: 0.3,
          joints: [],
          rollers: [],
          pockets: [],
          handles: {},
          poses: { stow: [] },
          colliders: [],
        }
        const sign = (i: number) => (i % 2 ? 1 : -1)
        function pose(i: number, t: number) {
          const s = sign(i)
          const ramp = (start: number) => Math.min(1, Math.max(0, (t - start) / 0.4))
          if (i >= 4) {
            const half = r - 0.005 + ((11.875 * 0.0254) / 2 - r + 0.005) * ramp(0.25)
            return { x: s * 1.4, y: s * (half + 0.055), z: 0, yaw: 0 }
          }
          const d = (r + 0.615 - 0.0375 * (ramp(0) - ramp(1.1))) * s
          return { x: i < 2 ? d : 0, z: i < 2 ? 0 : d, yaw: 0 }
        }
        const bots = Array.from({ length: 6 }, (_, i) => {
          const s = sign(i)
          const spec: RobotSpec =
            i >= 4
              ? {
                  ...cart,
                  rollers: [
                    {
                      id: 'tread',
                      link: 'base',
                      axis: [0, 0, 1],
                      at: [-s * 1.4, y, 0],
                      radius: 0.055,
                      width: 0.035,
                      wheels: [0],
                      stiffness: 3200,
                      friction: 0.8,
                      inward: s === 1 ? 1 : -1,
                      speed: 1.8,
                      pull: 55,
                    },
                  ],
                }
              : {
                  ...cart,
                  colliders: [
                    {
                      link: 'base',
                      at: i < 2 ? [-s * 0.598, y, 0] : [0, y, -s * 0.598],
                      shape: {
                        type: 'box',
                        half: i < 2 ? [0.012, 0.093, 0.08] : [0.08, 0.093, 0.012],
                      },
                    },
                  ],
                }
          return w.addRobot(spec, pose(i, 0), 'stow')
        })
        let maxSpeed = 0,
          drift = 0,
          momentumError = 0,
          engaged = 0,
          expected = 0
        for (let i = 1; i < 1.7 * rate; i++) {
          const t = i / rate
          const before = [...ball.velocity]
          bots.forEach((bot, j) => {
            bot.drive(pose(j, t))
            if (j >= 4) bot.spin({ tread: t >= 0.7 ? 1 : 0 })
          })
          w.step()
          // No floor, air drag or hidden hand. Every impulse has a measured partner.
          const error = ball.velocity.map(
            (v, k) =>
              a.mass * (v - before[k] + (k === 1 ? gravity / rate : 0)) +
              bots.reduce((sum, b) => sum + b.pieceLoads.reduce((x, p) => x + p.impulse[k], 0), 0),
          )
          momentumError = Math.max(momentumError, Math.hypot(...error))
          if (t < 0.85 || t >= 1.1) continue
          expected++
          if (
            w.contacts(id).filter((c) => c.plate && c.force > 1).length === 4 &&
            bots.slice(4).every((b) => (b.gripping[0]?.rollers[0] ?? 0) > 10)
          )
            engaged++
          maxSpeed = Math.max(maxSpeed, Math.hypot(...ball.velocity))
          drift = Math.max(drift, Math.abs(ball.position[0]))
        }
        expect(engaged).toBe(expected)
        expect(maxSpeed).toBeLessThan(0.03)
        expect(drift).toBeLessThan(0.01)
        expect(momentumError).toBeLessThan(0.0001)
      } finally {
        w.free()
      }
    }
})
