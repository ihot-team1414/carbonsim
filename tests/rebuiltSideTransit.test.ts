import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { loadPhysics } from '../shared/physics/rigid'
import { add, relative } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { pickup, robot } from '../src/2026/robot'

await loadPhysics()

for (const curve of [
  { name: 'carried by the tread', turn: 5.3, z: 0.256, rise: 0, slip: 0, spin: 0 },
  { name: 'sliding off the tread', turn: 4.05, z: 0.26, rise: 0.08, slip: 0.3, spin: 10 },
])
  test(`a ball ${curve.name} keeps its stride beside a turning hopper`, () => {
    for (const rate of [60, 120, 240])
      for (const side of [-1, 1]) {
        const sim = makeSimulation({ ...field, rate }, pieces, 12)
        try {
          const w = sim.world
          const x = 7.45,
            z = 4.5
          const bot = sim.addRobot(robot, { x, z, yaw: 0 }, 'pickup')
          for (let i = 0; i < rate / 20; i++) {
            bot.spin(pickup)
            w.step()
          }
          // The ball meets the driven crest just beyond the panel's front edge.
          // Start from that point velocity with the specified slip and spin.
          const vx = 2.15,
            vz = -side * 1.08,
            omega = -side * curve.turn
          const dx = 0.383,
            dz = side * curve.z
          const id = w.add('fuel', {
            position: [x + dx, 0.296, z + dz],
            velocity: [vx - omega * dz, curve.rise, vz + omega * dx + side * curve.slip],
            spin: [0, curve.spin, 0],
          })
          const ball = w.get(id)!
          const stock = w.pieceSpec(id)
          const shape = stock.body[0].shape
          if (shape.type !== 'ball' || !stock.skin.firm) throw Error('Expected a foam sphere')
          const panel = bot.spec.colliders.find(
            (c) => c.link === 'base' && c.surface === 'polycarbonate' && c.at[2] * side > 0.3,
          )!
          if (panel.shape.type !== 'box') throw Error('Missing side panel')
          const half = panel.shape.half
          const depth = () => {
            const point = relative(bot.link('base'), ball).position
            return (
              shape.radius -
              Math.hypot(...point.map((a, i) => Math.max(0, Math.abs(a - panel.at[i]) - half[i])))
            )
          }
          expect(depth()).toBeLessThan(-0.005)
          let peak = 0,
            minimum = Infinity,
            loaded = 0
          const ticks = (8 * rate) / 60
          for (let i = 0; i < ticks; i++) {
            const before = ball.position
            const speed = Math.hypot(...ball.velocity)
            const t = (i + 1) / rate
            bot.drive({ x: x + vx * t, z: z + vz * t, yaw: omega * t }, { vx, vz, omega })
            bot.spin(pickup)
            w.step()
            if (w.get(id) !== ball || ball.holder !== undefined || ball.gate !== undefined)
              throw Error('Lost loose body')
            if (bot.gripping.some((g) => g.piece === id && g.force > 0)) loaded++
            peak = Math.max(peak, depth())
            const travel = Math.hypot(...add(ball.position, before, -1))
            minimum = Math.min(
              minimum,
              (travel * rate) / Math.min(speed, Math.hypot(...ball.velocity)),
            )
          }
          expect(peak).toBeLessThan(stock.skin.firm)
          expect(minimum).toBeGreaterThan(0.7)
          expect(loaded).toBeGreaterThan(ticks / 2)
        } finally {
          sim.free()
        }
      }
  })
