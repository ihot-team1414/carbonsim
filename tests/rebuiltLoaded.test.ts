import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity, loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { relative } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { season } from '../src/2026/game'
import { Indexer } from '../src/2026/indexer'
import { center, ends, length } from '../src/2026/measurements'
import { hopper, robot as original } from '../src/2026/robot'

await loadPhysics()

// Both intakes stowed. Settle for half a second, drive sideways until
// bumper contact, brake, then back apart so a piece between the robots can fall.
// Which balls spill depends on the packing, so check where each one ends up
// over two packings instead of expecting particular IDs.
for (const robot of [original, season.robot])
  for (const rate of [60, 120, 240]) {
    test(
      robot.id +
        ' retains a slow load and loses loose Fuel over the rails in a faster broadside at ' +
        rate +
        ' Hz',
      () => {
        let spilled = 0
        for (const [speed, seed] of [
          [1.6, 12],
          [1.6, 13],
          [4.9, 12],
          [4.9, 13],
          [4.9, 14],
          [4.9, 15],
        ]) {
          const sim = makeSimulation({ ...field, rate }, pieces, seed)
          try {
            const { world } = sim
            const pair = ends.map((side, i) => {
              const bot = sim.addRobot(robot, {
                x: length / 2 + (i ? 2.16 : -2.16),
                z: center + (i ? 0.09 : -0.09),
                yaw: Math.PI / 2 + i * Math.PI,
              })
              const mag = new Indexer(side, bot, world)
              mag.preload(16, seed + 101 * i)
              return { bot, mag, start: [...mag.inside] }
            })
            const balls = world.pieces
            const radii = balls.map(({ id }) => {
              const { shape } = world.pieceSpec(id).body[0]
              if (shape.type !== 'ball') throw Error('Expected spherical Fuel')
              return shape.radius
            })
            const clear = new Set<number>()
            const landed = new Set<number>()
            const foreign = new Set<number>()
            const previous: Vec3[] = []
            let hit: number | undefined
            let closing = 0
            for (let tick = 0; tick < 3.75 * rate; tick++) {
              const t = tick / rate - 0.5
              const drive = pair.map(({ bot, mag }, i) => {
                mag.step(sim.bodies[i], false, false)
                const { pitch = 0, roll = 0 } = bot.chassis
                const grade = Math.hypot(pitch, roll)
                const scale = grade < 0.025 ? 1 : Math.max(0.52, 1 - 1.6 * grade)
                const request =
                  t < 0 ? 0 : hit === undefined ? speed : t > hit + 0.5 && t < hit + 1 ? -1.2 : 0
                return { ...stop, vx: (i ? -1 : 1) * request * scale }
              })
              const [a, b] = sim.bodies
              if (hit === undefined) closing = Math.max(closing, a.vx - b.vx)
              sim.step(drive, () => (hit ??= t))
              for (const { bot, mag, start } of pair) {
                mag.sample(balls)
                if (bot.held.length) throw Error('Unexpected hold')
                // A hard hit can slosh a ball out of the unpowered hood.
                if (speed < 2) expect(mag.fired).toBe(0)
                for (const load of bot.pieceLoads)
                  if (!start.includes(load.piece)) foreign.add(load.piece)
              }
              const bases = pair.map(({ bot }) => bot.link('base'))
              for (const [i, ball] of balls.entries()) {
                if (
                  ball.holder !== undefined ||
                  ball.gate !== undefined ||
                  world.get(ball.id) !== ball
                )
                  throw Error('Lost loose body ' + ball.id)
                const p = relative(bases[i < 16 ? 0 : 1], ball).position
                // A landed ball can be between bounces on the last tick.
                if (
                  ball.position[1] < 2 * radii[i] &&
                  !landed.has(ball.id) &&
                  world
                    .contacts(ball.id)
                    .some(
                      ({ other, force }) =>
                        other.type === 'fixture' && other.id === 'carpet' && force > 0,
                    )
                )
                  landed.add(ball.id)
                const last = previous[i]
                if (
                  last &&
                  Math.abs(last[2]) < hopper.halfWidth &&
                  Math.abs(p[2]) >= hopper.halfWidth
                ) {
                  const u = (Math.sign(p[2]) * hopper.halfWidth - last[2]) / (p[2] - last[2])
                  const y = last[1] + u * (p[1] - last[1])
                  const x = last[0] + u * (p[0] - last[0])
                  if (x > -0.263 && x < 0.351 && y > 0.19 && y < 0.54)
                    throw Error('Fuel crossed a solid side panel ' + ball.id)
                  // An airborne ball directly over the deck can still fall back in.
                  if (y > hopper.rim + radii[i]) clear.add(ball.id)
                }
                previous[i] = p
              }
            }
            expect(closing).toBeGreaterThan(speed > 2 ? 6 : 3)
            if (speed < 2) {
              expect(clear.size + landed.size + foreign.size).toBe(0)
              for (const { mag, start } of pair)
                expect(mag.inside.toSorted()).toEqual(start.toSorted())
            } else spilled += clear.size
            // Every ball ends in one bin, on the carpet, or at rest on a robot
            // that carries its weight. The last includes balls lodged in a hood.
            const binned = pair.flatMap(({ mag }) => mag.inside)
            expect(new Set(binned).size).toBe(binned.length)
            for (const ball of balls) {
              if (binned.includes(ball.id)) continue
              expect(speed).toBeGreaterThan(2)
              if (landed.has(ball.id)) {
                // It can still be bouncing, but not back up to the rails.
                expect(ball.position[1]).toBeLessThan(0.35)
                continue
              }
              expect(ball.position[1]).toBeGreaterThan(0.19)
              // The heap may still shift a little.
              expect(Math.hypot(...ball.velocity)).toBeLessThan(0.5)
              const lift = pair
                .flatMap(({ bot }) => bot.pieceLoads.filter((load) => load.piece === ball.id))
                .reduce((sum, load) => sum - load.impulse[1] * rate, 0)
              expect(lift).toBeGreaterThan(0.5 * world.pieceSpec(ball.id).mass * gravity)
            }
            expect(world.pieces).toHaveLength(32)
          } finally {
            sim.free()
          }
        }
        expect(spilled).toBeGreaterThan(0)
      },
      120_000,
    )
  }
