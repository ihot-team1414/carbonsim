import { expect, test } from 'bun:test'
import {
  gravity,
  loadPhysics,
  RigidWorld,
  samplePiece,
  type Fixture,
} from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()

// Neither rigid chassis comes near the ball. Initially the rollers are
// directly above and below it, so only tread traction drives the first impact.
test('two powered treads indent both fixed walls and reverse out of the corner', () => {
  const r = 0.4191 / 2,
    y = 0.5,
    rate = 60,
    angle = (35 * Math.PI) / 180
  const size = 16.5 / 16.25,
    mass = 1.032 / 1.012
  const a = samplePiece(pieces.algae.spec, 'a', 1, {
    seed: 1,
    profiles: { a: { size: [size, size], mass: [mass, mass] } },
  })
  const ball = { ...a, drag: 0, magnus: 0, spinDecay: 0, rollingResistance: 0 }
  type Face = 'box' | 'cap' | 'capsule' | 'cylinder' | 'ball'
  function wall(sign: number, face: Face): Fixture {
    const theta = sign * angle,
      d = r + 0.012 + 0.005
    const shape = (): Fixture['parts'][number]['shape'] => {
      if (face === 'box') return { type: 'box', half: [0.012, 0.1, 0.13] }
      if (face === 'cap') return { type: 'cylinder', halfHeight: 0.012, radius: 0.13 }
      if (face === 'ball') return { type: 'ball', radius: 0.012 }
      return { type: face, halfHeight: 0.1, radius: 0.012 }
    }
    return {
      id: String(sign),
      at: [d * Math.cos(theta), y, d * Math.sin(theta)],
      rotation: [0, -Math.sin(theta / 2), 0, Math.cos(theta / 2)],
      parts: [
        {
          surface: 'smooth',
          shape: shape(),
          at: [0, 0, 0],
          rotation: face === 'cap' ? [0, 0, -Math.SQRT1_2, Math.SQRT1_2] : undefined,
        },
      ],
    }
  }
  function target(sign: number, t: number) {
    const u = Math.min(1, Math.max(0, (t - 0.25) / 0.4))
    const half = (1 - u) * (r - 0.005) + (u * 11.875 * 0.0254) / 2
    return { x: sign * 1.4, y: sign * (half + 0.055), z: 0, yaw: 0 }
  }
  function measure(order: number[], face: Face = 'box') {
    const curved = face !== 'cap' && face !== 'box'
    const w = new RigidWorld({
      pieces: { ball },
      fixtures: order.map((sign) => wall(sign, face)),
      surfaces: { smooth: { friction: 0, restitution: 0 } },
      rate,
      reactions: true,
    })
    try {
      const id = w.add('ball', { position: [0, y, 0] })
      const piece = w.get(id)!
      const signs = [-1, 1]
      for (const sign of signs) {
        const cart: RobotSpec = {
          id: 'cart',
          name: 'Cart',
          team: 0,
          credit: { url: '', terms: '' },
          mass: 50,
          half: 0.3,
          joints: [],
          pockets: [],
          handles: {},
          poses: { stow: [] },
          colliders: [],
          rollers: [
            {
              id: 'tread',
              link: 'base',
              axis: [0, 0, 1],
              at: [-sign * 1.4, y, 0],
              radius: 0.055,
              width: 0.035,
              wheels: [0],
              stiffness: 3200,
              friction: 0.8,
              inward: sign === 1 ? 1 : -1,
              speed: 1.8,
              pull: 55,
            },
          ],
        }
        w.addRobot(cart, target(sign, 0), 'stow')
      }
      let maxError = 0,
        peak = 0,
        plated = false
      const loads: number[] = []
      for (let n = 1; n <= rate * 1.5; n++) {
        const t = n / rate,
          before = piece.velocity
        w.robots.forEach((bot, i) => {
          bot.drive(target(signs[i], t))
          bot.spin({ tread: t < 0.7 ? 0 : t < 1.2 ? 1 : -1 })
        })
        w.step()
        const contacts = w.contacts(id)
        if (curved) {
          for (const c of contacts) {
            peak = Math.max(peak, c.force)
            if (c.plate) plated = true
          }
          continue
        }
        const err = piece.velocity.map((v, k) => {
          let j = ball.mass * (v - before[k] + (k === 1 ? gravity / rate : 0))
          for (const b of w.robots) for (const p of b.pieceLoads) j += p.impulse[k]
          for (const c of contacts)
            if (c.other.type === 'fixture') j += (c.force * c.normal[k]) / rate
          return j
        })
        maxError = Math.max(maxError, Math.hypot(...err))
        if (n === rate) {
          const x = piece.position[0]
          const expected =
            2 * (ball.plateStiffness ?? ball.skin.stiffness / 2) * (x * Math.cos(angle) - 0.005)
          expect(expected).toBeGreaterThan(50)
          const patches = contacts.filter((c) => c.plate && c.other.type === 'fixture')
          expect(patches).toHaveLength(2)
          for (const c of patches) expect(Math.abs(c.force - expected)).toBeLessThan(2)
          for (const sign of signs)
            loads.push(patches.find((c) => c.other.id === String(sign))!.force)
          expect(Math.abs(loads[0] - loads[1])).toBeLessThan(0.01)
        }
      }
      if (curved) {
        expect(peak).toBeGreaterThan(10)
        expect(plated).toBeFalse()
        return loads
      }
      expect(maxError).toBeLessThan(1e-5)
      expect(piece.position[0]).toBeLessThan(-0.2)
      expect(w.contacts(id).filter((c) => c.plate)).toHaveLength(0)
      return loads
    } finally {
      w.free()
    }
  }
  // Identical initial tangent planes can hide a curved post or a flat end.
  for (const face of ['capsule', 'cylinder', 'ball', 'cap'] as const) measure([-1, 1], face)
  const [a0, a1] = measure([-1, 1])
  const [b0, b1] = measure([1, -1])
  expect(Math.max(Math.abs(a0 - b0), Math.abs(a1 - b1))).toBeLessThan(0.01)
})
