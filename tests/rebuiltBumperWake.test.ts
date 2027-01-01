import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { relative } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { Indexer } from '../src/2026/indexer'
import { center, hub, length, run } from '../src/2026/measurements'
import { half, robot } from '../src/2026/robot'

await loadPhysics()

test('a stowed bumper moves a sleeping ball before driving over it', () => {
  for (const rate of [60, 120, 240])
    for (const seed of [0, 12, 37, 113])
      for (const start of [length / 2, length - hub]) {
        const sim = makeSimulation({ ...field, rate, reactions: true }, pieces, seed)
        try {
          const { world } = sim
          const z = center + 1.552
          const bot = sim.addRobot(robot, { x: start + 1.33, z, yaw: Math.PI })
          const mag = new Indexer('red', bot, world)
          // Park on level carpet just beyond the ramp, or the same distance ahead on the flat.
          const x = start - run - 0.0635
          const id = world.add('fuel', { position: [x, 0.0758, z - 0.301] })
          const ball = world.get(id)!
          const roster = world.pieces
          const shape = world.pieceSpec(id).body[0].shape
          if (shape.type !== 'ball') throw Error('Expected a sphere')
          let asleep = false,
            first = Infinity,
            moved = Infinity,
            front = Infinity
          for (let tick = 0; tick < 3 * rate; tick++) {
            const b = sim.bodies[0]
            mag.step(b, false, false)
            sim.step([{ ...stop, vx: tick < rate / 2 ? 0 : -4.9 }])
            mag.sample(roster)
            if (world.get(id) !== ball || ball.holder !== undefined || ball.gate !== undefined)
              throw Error('Lost loose ball')
            const u = relative(bot.link('base'), ball).position[0]
            if (u > half + shape.radius) asleep ||= ball.asleep
            else first = Math.min(first, tick)
            if (ball.velocity[0] < -0.5) moved = Math.min(moved, tick)
            front = Math.min(front, u)
            if (b.x < x - 0.6) break
          }
          expect(asleep).toBe(true)
          expect(sim.bodies[0].x).toBeLessThan(x - 0.6)
          expect(moved).toBeLessThan(3 * rate)
          expect(moved).toBeLessThanOrEqual(first + Math.max(1, rate / 100))
          // A robot can come off the bump with its bumper above the ball and land on it.
          if (start === length / 2) expect(front).toBeGreaterThan(half)
          expect(mag.fired).toBe(0)
        } finally {
          sim.free()
        }
      }
}, 120000)
