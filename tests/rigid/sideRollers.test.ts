import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld, samplePiece } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'
await loadPhysics()

// Each wheel is a separate drive. The only horizontal plate is a fixed
// wall. Both the floor and the wall are smooth, so impulse can be checked.
function squeeze(degrees: number, order: number[], rig: 'side' | 'rise' | 'edge' = 'side') {
  const rising = rig === 'rise',
    edge = rig === 'edge'
  const size = 16.5 / 16.25,
    mass = 1.032 / 1.012,
    r = 0.4191 / 2,
    rate = 120
  const spec = samplePiece(pieces.algae.spec, 'a', 1, {
    seed: 1,
    profiles: { a: { size: [size, size], mass: [mass, mass] } },
  })
  const ball = { ...spec, drag: 0, magnus: 0, rollingResistance: 0, spinDecay: 0, spinFriction: 0 }
  const w = new RigidWorld({
    rate,
    reactions: true,
    pieces: { ball },
    surfaces: { smooth: { friction: 0, restitution: 0 } },
    fixtures: [
      {
        id: 'floor',
        parts: [
          { surface: 'smooth', shape: { type: 'box', half: [4, 0.02, 4] }, at: [0, -0.02, 0] },
        ],
      },
      {
        id: 'wall',
        parts: [
          {
            surface: 'smooth',
            shape: { type: 'box', half: [0.012, 0.12, 0.23] },
            at: [r + 0.017, r, 0],
          },
        ],
      },
    ],
  })
  const a = (degrees * Math.PI) / 180
  const ramp = (t: number) => Math.min(1, Math.max(0, 2 * t))
  function target(sign: number, t: number) {
    const d = r + 0.06 - (rising ? 0.082 : 0.055) * (ramp(t) - ramp(t - 1.15))
    if (edge) return { x: -0.04, z: sign * (1.2 + d), yaw: 0 }
    return { x: -d * Math.cos(a), z: sign * (1.2 + d * Math.sin(a)), yaw: 0 }
  }
  try {
    const id = w.add('ball', { position: [0, r, 0] })
    const piece = w.get(id)!
    for (const sign of order) {
      const cart: RobotSpec = {
        id: 'roller',
        name: 'Roller',
        team: 0,
        credit: { url: '', terms: '' },
        mass: 50,
        half: 0.3,
        joints: [],
        colliders: [],
        poses: { stow: [] },
        pockets: [],
        handles: {},
        rollers: [
          {
            id: 'tread',
            link: 'base',
            at: [0, rising ? r - 0.06 : r, -sign * 1.2],
            axis: edge ? [1, 0, 0] : rising ? [sign * Math.sin(a), 0, Math.cos(a)] : [0, 1, 0],
            radius: 0.055,
            width: 0.04,
            wheels: edge ? [-0.025, 0.025] : [0],
            stiffness: 3200,
            friction: rig === 'side' ? 0.8 : 0,
            inward: sign > 0 ? -1 : 1,
            speed: 1.8,
            pull: 35,
          },
        ],
      }
      w.addRobot(cart, target(sign, 0), 'stow')
    }
    let rise = 0,
      pressed = false,
      plated = false
    let maxError = 0,
      lateral = 0,
      pressure = 0
    for (let step = 1; step <= rate * 1.8; step++) {
      const t = step / rate,
        before = piece.velocity
      w.robots.forEach((bot, i) => {
        bot.drive(target(order[i], t))
        bot.spin({ tread: rig !== 'side' || t < 0.55 ? 0 : t < 1.15 ? 1 : -1 })
      })
      w.step()
      const wall = w.contacts(id).filter((c) => c.other.id === 'wall')
      const f = wall.reduce((q, c) => q + c.force, 0)
      if (rising) {
        rise = Math.max(rise, piece.position[1] - r)
        if (f > 10 && w.robots.every((b) => b.gripping.length > 0)) pressed = true
        if (wall.some((c) => c.plate)) plated = true
        continue
      }
      for (const k of [0, 2]) {
        let error = ball.mass * (piece.velocity[k] - before[k])
        if (k === 0) error += f / rate
        for (const b of w.robots) for (const p of b.pieceLoads) error += p.impulse[k]
        maxError = Math.max(maxError, Math.abs(error))
      }
      if (t >= 0.9 && t < 1.15) {
        pressure += f / (rate * 0.25)
        lateral += piece.position[2] / (rate * 0.25)
        if (degrees === 50 || edge) {
          expect(wall).toHaveLength(1)
          expect(wall[0].plate).toBe(true)
          const k = ball.plateStiffness ?? ball.skin.stiffness / 2
          expect(Math.abs(f - 2 * k * (piece.position[0] - 0.005))).toBeLessThan(0.1)
        }
      }
    }
    if (rising) {
      expect(pressed).toBeTrue()
      expect(plated).toBeFalse()
      expect(rise).toBeGreaterThan(0.08)
      return { pressure, lateral }
    }
    expect(maxError).toBeLessThan(0.00001)
    expect(w.contacts(id).some((c) => c.plate && c.force > 0)).toBeFalse()
    return { pressure, lateral }
  } finally {
    w.free()
  }
}
test('two side rollers can indent a single wall', () => {
  const hit = squeeze(50, [-1, 1])
  expect(hit.pressure).toBeGreaterThan(80)
})
test('wall pressure unloads smoothly if a roller lifts away, in either seat order', () => {
  const a = squeeze(35, [-1, 1])
  const b = squeeze(35, [1, -1])
  expect(a.pressure).toBeGreaterThan(50)
  expect(Math.abs(a.pressure - b.pressure)).toBeLessThan(0.01)
  expect(Math.abs(a.lateral - b.lateral)).toBeLessThan(0.0001)
})

test('rollers underneath a ball leave room to rise along the wall', () => {
  squeeze(50, [-1, 1], 'rise')
})

test('a ball off both roller ends can still load the wall', () => {
  // Both shafts run along X and close in Z. Both loaded rings are
  // behind the centre so each shaft has a reaction towards the wall.
  const a = squeeze(90, [-1, 1], 'edge')
  const b = squeeze(90, [1, -1], 'edge')
  expect(a.pressure).toBeGreaterThan(50)
  expect(Math.abs(a.pressure - b.pressure)).toBeLessThan(0.01)
})
