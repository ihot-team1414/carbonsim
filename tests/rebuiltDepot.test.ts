import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity, loadPhysics } from '../shared/physics/rigid'
import { season } from '../src/2026/game'
import {
  across,
  along,
  depot,
  ends,
  homeYaw,
  inch,
  sign,
  wheelbase,
} from '../src/2026/measurements'

await loadPhysics()

test('the paired robot rolls off either depot rail with the pickup extended and the rollers off', () => {
  for (const side of ends) {
    for (const rate of [60, 120, 240, 480]) {
      const sim = makeSimulation({ ...season.field, rate }, season.pieces, 83911527)
      try {
        const { world } = sim
        const edge = 24 * inch + wheelbase
        const robot = sim.addRobot(
          season.robot,
          {
            x: along(side, edge + 0.06),
            z: across(side, depot),
            yaw: homeYaw(side) + Math.PI,
          },
          'pickup',
        )
        const id = world.add('fuel', {
          position: [along(side, edge - 0.594), 0.0758, across(side, depot + 0.376)],
        })
        const ball = world.get(id)!
        const speed = 1
        let peak = 0,
          downward = 0,
          initialY = robot.chassis.y!,
          low = initialY,
          touched = false
        for (let tick = 0; tick < 0.37 * rate; tick++) {
          sim.step([{ ...stop, vx: -sign(side) * speed }])
          low = Math.min(low, robot.chassis.y!)
          peak = Math.max(peak, Math.hypot(...ball.velocity))
          downward = Math.max(downward, -ball.velocity[1])
          touched ||= world.knocks.some((k) => k.piece === id && k.other.type === 'robot')
        }
        expect(initialY).toBeGreaterThan(0)
        expect(low).toBeLessThan(initialY / 2)
        expect(touched).toBeTrue()
        // The ball clears the falling fork. Only the later bumper push
        // remains, bounded by an elastic collision at the approach speed.
        expect(peak).toBeLessThan(2 * speed)
        expect(downward).toBeLessThan(Math.sqrt(2 * gravity * initialY))
        expect(ball.holder).toBeUndefined()
        expect(ball.gate).toBeUndefined()
        expect(world.get(id)).toBe(ball)
      } finally {
        sim.free()
      }
    }
  }
})
