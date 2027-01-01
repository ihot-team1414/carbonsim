import { expect, test } from 'bun:test'
import { gravity, loadPhysics, RigidWorld, samplePiece } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()

// Before every plate is carrying pressure, a roller must not see
// the unloaded ones through an old rigid manifold a second time.
test('an oblique press with driven rollers is independent of ram insertion order', () => {
  const size = 16.5 / 16.25,
    mass = 1.032 / 1.012
  const a = samplePiece(pieces.algae.spec, 'a', 1, {
    seed: 1,
    profiles: { a: { size: [size, size], mass: [mass, mass] } },
  })
  const ball = { ...a, drag: 0, magnus: 0, spinDecay: 0, rollingResistance: 0 }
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
  const layout = [
    [4, 0.029],
    [100, 0.028],
    [205, 0.024],
    [287, 0.042],
  ]
  function measure(reverse: boolean) {
    const r = 0.4191 / 2,
      y = 0.5,
      rate = 120
    const world = new RigidWorld({ pieces: { ball }, rate, reactions: true })
    try {
      const id = world.add('ball', { position: [0, y, 0] })
      const order = reverse ? [3, 2, 1, 0] : [0, 1, 2, 3]
      const ramp = (t: number) => Math.min(1, Math.max(0, t / 0.4))
      function target(i: number, t: number) {
        if (i >= 4) {
          const sign = i === 4 ? -1 : 1
          const half = r - 0.005 + ((11.875 * 0.0254) / 2 - r + 0.005) * ramp(t - 0.25)
          return { x: sign * 1.4, y: sign * (half + 0.055), z: 0, yaw: 0 }
        }
        const [angle, stroke] = layout[order[i]]
        const yaw = (angle * Math.PI) / 180,
          d = r + 0.615 - (0.005 + stroke) * (ramp(t) - ramp(t - 1.1))
        return { x: d * Math.cos(yaw), z: d * Math.sin(yaw), yaw }
      }
      for (let i = 0; i < 6; i++) {
        const sign = i === 4 ? -1 : 1
        const spec: RobotSpec =
          i < 4
            ? {
                ...cart,
                colliders: [
                  {
                    link: 'base',
                    at: [-0.598, y, 0],
                    shape: { type: 'box', half: [0.012, 0.093, 0.08] },
                  },
                ],
              }
            : {
                ...cart,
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
        world.addRobot(spec, target(i, 0), 'stow')
      }
      const piece = world.get(id)!
      let maxError = 0
      function advance(step: number) {
        const before = piece.velocity
        const t = step / rate
        world.robots.forEach((bot, i) => {
          bot.drive(target(i, t))
          if (i >= 4) bot.spin({ tread: t >= 0.7 ? 1 : 0 })
        })
        world.step()
        // After the rams reopen, a tread can still press the ball
        // against two oblique faces. There is no other support.
        const error = piece.velocity.map((v, k) => {
          const change = v - before[k] + (k === 1 ? gravity / rate : 0)
          let sum = ball.mass * change
          for (const b of world.robots) for (const p of b.pieceLoads) sum += p.impulse[k]
          return sum
        })
        maxError = Math.max(maxError, Math.hypot(...error))
      }
      for (let step = 1; step <= rate; step++) advance(step)
      const loads = order.map(() => 0)
      for (const c of world.contacts(id))
        if (c.plate && c.other.type === 'robot') loads[order[c.other.id]] += c.force
      for (const load of loads) expect(load).toBeGreaterThan(50)
      for (const b of world.robots.slice(4)) expect(b.gripping[0].force).toBeGreaterThan(100)
      for (let step = rate + 1; step < 1.7 * rate; step++) advance(step)
      expect(maxError).toBeLessThan(1e-5)
      return loads
    } finally {
      world.free()
    }
  }
  const forward = measure(false)
  measure(true).forEach((f, i) => expect(Math.abs(f - forward[i])).toBeLessThan(0.01))
})
