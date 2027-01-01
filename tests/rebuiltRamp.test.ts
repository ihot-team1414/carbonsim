import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { gravity, loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { add, dot } from '../shared/physics/rigid/math'
import { landing } from '../shared/trial/trajectories'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { hub, length, peak, width } from '../src/2026/measurements'

await loadPhysics()

// Sacramento Q21, Red Bump. See docs/kickoff/observations/2026-bump.
// Columns follow the calibrated WPILib axes. The final two near-side impacts
// have only one good post-impact camera. Keep them as separate landing checks.
// Frame, slope sign, downhill m, field Y m, incoming XYZ m/s, seconds to carpet.
const tracks = [
  [2456, 1, 0.247329, 3.149189, 0.433002, -0.467634, -4.786827, 0.583949],
  [4096, 1, 0.138367, 3.175672, -0.722296, -0.793923, -5.540666, 0.692538],
  [7156, 1, 0.113511, 2.705311, 0.440919, -1.329579, -5.176092, 0.626658],
  [7170, 1, 0.419087, 3.257722, 0.779341, -0.170124, -4.902491, 0.520491],
  [5140, -1, 0.309099, 3.20504, -0.251572, -0.432643, -4.737609, 0.579032],
  [10092, -1, 0.122355, 2.930119, 0.094629, -0.797834, -4.741595, 0.616884],
]

for (const rate of [60, 120, 240])
  test(`Fuel rebounding off the 15° Bump reaches carpet within two filmed ticks at ${rate} Hz`, () => {
    const sim = makeSimulation({ ...field, rate }, pieces)
    const w = sim.world
    const c = Math.cos(Math.PI / 12),
      s = Math.sin(Math.PI / 12)
    try {
      for (const [frame, sign, along, y, vx, vy, vz, flight] of tracks) {
        const normal: Vec3 = [sign * s, c, 0]
        const center = add(
          [length - hub + sign * along * c, peak - along * s, width - y],
          normal,
          radius,
        )
        const velocity: Vec3 = [vx, vz, -vy]
        // Back up a little over a tick. Vary the entry phase without seeding
        // a post-impact speed, spin or landing. Collisions run on the game field.
        for (const phase of [0.125, 0.375, 0.625, 0.875]) {
          const dt = (1 + phase) / rate,
            start = w.time + dt
          const id = w.add('fuel', {
            position: add(add(center, velocity, -dt), [0, -gravity, 0], 0.5 * dt * dt),
            velocity: add(velocity, [0, gravity, 0], dt),
          })
          const ball = w.get(id)!
          let rebounded = false,
            landedAt = Infinity
          while (w.time < start + 1) {
            const before = ball.position,
              incoming = ball.velocity
            w.step()
            if (!rebounded && dot(ball.velocity, normal) > 0) {
              expect(
                w.contacts(id).some((k) => k.other.id === 'red-crossings' && k.force > 0),
              ).toBe(true)
              rebounded = true
            } else if (
              rebounded &&
              incoming[1] < 0 &&
              ball.velocity[1] > 0 &&
              ball.position[1] < 2 * radius
            ) {
              landedAt = landing(before, incoming, radius, w.time, w.dt).timeS - start
              break
            }
          }
          expect(Math.abs(landedAt - flight), 'frame ' + frame + ' phase ' + phase).toBeLessThan(
            2 / 30,
          )
          w.remove(id)
        }
      }
    } finally {
      sim.free()
    }
  })
