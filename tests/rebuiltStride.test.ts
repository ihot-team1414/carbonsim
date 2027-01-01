import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { Indexer } from '../src/2026/indexer'
import { center, hub } from '../src/2026/measurements'
import { robot } from '../src/2026/robot'

await loadPhysics()

test('a fast moving upper layer travels with its measured velocity over the bump', () => {
  // At 60 Hz a speed of 4.5 m/s is one nominal radius per tick. The
  // moving hopper and pile can still have very little relative motion.
  const rate = 60
  for (const seed of [37, 0]) {
    const sim = makeSimulation({ ...field, rate }, pieces, seed)
    try {
      const world = sim.world
      const bot = sim.addRobot(robot, { x: hub + 3, z: center + 1.552, yaw: 0 })
      const mag = new Indexer('blue', bot, world)
      mag.preload(16, seed)
      const balls = world.pieces
      const stock = balls.map(({ id }) => {
        const spec = world.pieceSpec(id)
        const { shape } = spec.body[0]
        if (shape.type !== 'ball' || !spec.skin.firm) throw Error('Expected foam spheres')
        return { radius: shape.radius, firm: spec.skin.firm }
      })
      let fast = 0
      let shortest = 1
      let squeeze = 0
      let braking = false
      for (let tick = 0; tick < 2.5 * rate; tick++) {
        const b = sim.bodies[0]
        mag.step(b, false, false)
        const grade = Math.hypot(bot.chassis.pitch ?? 0, bot.chassis.roll ?? 0)
        const scale = grade < 0.025 ? 1 : Math.max(0.52, 1 - 1.6 * grade)
        braking ||= b.x <= hub - 1.05
        const prior = balls.map((ball) => ({ x: ball.position[0], vx: ball.velocity[0] }))
        sim.step([{ ...stop, vx: tick < rate / 2 || braking ? 0 : -4.9 * scale }])
        mag.sample(balls)
        for (const [i, ball] of balls.entries()) {
          const v = Math.min(-prior[i].vx, -ball.velocity[0])
          if (v > 3) {
            fast++
            shortest = Math.min(shortest, ((prior[i].x - ball.position[0]) * rate) / v)
          }
          const [x, y, z] = ball.position
          for (let j = 0; j < i; j++) {
            const q = balls[j].position
            const dist = Math.hypot(x - q[0], y - q[1], z - q[2])
            const depth = stock[i].radius + stock[j].radius - dist
            squeeze = Math.max(squeeze, depth / Math.min(stock[i].firm, stock[j].firm))
          }
        }
      }
      // Avoid a vacuous pass if the trajectory never reaches the fast pile.
      expect(fast).toBeGreaterThan(40)
      expect(shortest).toBeGreaterThan(0.7)
      expect(squeeze).toBeLessThan(1)
    } finally {
      sim.free()
    }
  }
}, 120_000)
