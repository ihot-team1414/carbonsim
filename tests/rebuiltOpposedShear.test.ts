import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { add, cross } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { hopper, robot } from '../src/2026/robot'

await loadPhysics()

test('sliding in opposite directions along one rail cannot drive one contact by friction', () => {
  // One panel, unequal pressure, two opposing slips and no initial spin.
  const fuel = { ...pieces.fuel, spec: { ...pieces.fuel.spec, drag: 0, magnus: 0, spinDecay: 0 } }
  const sim = makeSimulation({ ...field, rate: 60, reactions: true }, { fuel })
  try {
    const { world } = sim
    const bot = sim.addRobot(robot, { x: 7, z: 4, yaw: 0 })
    const initial = new Map<number, Vec3>()
    for (const i of [0, 1]) {
      const velocity: Vec3 = [1 - 2 * i, 0, 1 + 0.8 * (i - 0.5)]
      const id = world.add('fuel', {
        position: [7.09 + (2 * radius + 0.018) * i, 0.411, 4 + hopper.halfWidth - radius],
        velocity,
      })
      initial.set(id, velocity)
    }
    sim.step([stop])
    expect(bot.gripping).toHaveLength(0)
    expect(bot.pieceLoads).toHaveLength(2)
    for (const { at, impulse, piece } of bot.pieceLoads) {
      const ball = world.get(piece)!
      const after = add(ball.velocity, cross(ball.spin, add(at, ball.position, -1)))
      const [x, y] = add(initial.get(piece)!, after)
      // The stationary panel's reaction on each ball is opposite the reported load.
      const work = -(x * impulse[0] + y * impulse[1]) / 2
      expect(impulse[2]).toBeGreaterThan(0.1)
      expect(work).toBeLessThan(1e-6)
    }
  } finally {
    sim.free()
  }
})
