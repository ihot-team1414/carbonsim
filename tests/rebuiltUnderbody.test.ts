import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity, loadPhysics } from '../shared/physics/rigid'
import { identity, relative, rotate } from '../shared/physics/rigid/math'
import { plateStroke } from '../shared/physics/rigid/squeeze'
import { season } from '../src/2026/game'
import { Indexer } from '../src/2026/indexer'
import { carpetAt, homeYaw, tower } from '../src/2026/measurements'
import { Climber, dockingX } from '../src/2026/tower'

await loadPhysics()
const { robot, field, pieces } = season

// A loose ball can get under a robot hanging from the low rung. Once that
// rung is released, pressure on the ball and tyres must support the weight.
for (const rate of [60, 120, 240]) {
  test(`Peregrine comes down onto loose Fuel at ${rate} Hz`, () => {
    const climb = new Climber('blue')
    const sim = makeSimulation({ ...field, rate }, pieces, 12)
    try {
      const { world, bodies } = sim
      const bot = sim.addRobot(robot, { x: dockingX, z: tower, yaw: homeYaw('blue') })
      const magazine = new Indexer('blue', bot, world)
      const deck = bot.spec.colliders[0]
      if (deck.shape.type !== 'box' || deck.surface !== 'bumper') throw Error('Missing bumper')
      const bottom = deck.at[1] - deck.shape.half[1]
      const floor = carpetAt(dockingX, tower)
      let ball: ReturnType<typeof world.get>
      let minimum = Infinity,
        center = Infinity,
        bearing = 0,
        normal = 0,
        count = 0
      for (let tick = 0; tick < 7 * rate; tick++) {
        if (tick === Math.round(3.5 * rate)) {
          expect(climb.level(bot)).toBe(1)
          expect((bot.chassis.y ?? 0) + bottom).toBeGreaterThan(floor + 0.16)
          ball = world.get(world.add('fuel', { position: [dockingX, floor + 0.0758, tower] }))
        }
        const hold = tick < 4.3 * rate
        const joints = climb.step(bot, bodies[0], world.dt, hold, hold, false)
        magazine.step(bodies[0], false, false, undefined, joints)
        sim.step([stop])
        magazine.sample(world.pieces)
        if (!ball) continue
        if (tick === Math.ceil(4.3 * rate) - 1) expect(ball.asleep).toBe(true)
        // The catch tray beneath the carpet cannot support the ball too.
        if (
          world
            .contacts(ball.id)
            .some((c) => c.other.type === 'fixture' && c.other.id === 'catch-trays' && c.force > 0)
        )
          throw Error('A hidden fixture applied a second ground force')
        const base = bot.link('base')
        const [x, y, z] = relative(base, ball).position
        if (Math.abs(x) >= deck.shape.half[0] || Math.abs(z) >= deck.shape.half[2])
          throw Error('Ball no longer under the deck')
        center = Math.min(center, bottom - y)
        const [u, , v] = ball.position
        const ground = relative(base, { position: [u, carpetAt(u, v), v], rotation: identity })
        const up = rotate(base.rotation, [0, 1, 0])[1]
        minimum = Math.min(minimum, (bottom - ground.position[1]) / up)
        if (tick >= 6.5 * rate) {
          for (const hit of bot.pieceLoads)
            if (hit.piece === ball.id) bearing += hit.impulse[1] * rate
          normal += sim.support(0)?.normal ?? bot.hanging!.floor
          count++
        }
      }
      if (
        !ball ||
        world.get(ball.id) !== ball ||
        ball.gate !== undefined ||
        ball.holder !== undefined
      )
        throw Error('Lost loose ball')
      expect(climb.level(bot)).toBe(0)
      const spec = world.pieceSpec(ball.id)
      const shape = spec.body[0].shape
      if (shape.type !== 'ball' || !spec.skin.firm) throw Error('Expected spherical foam')
      const diameter = 2 * shape.radius
      expect(center).toBeGreaterThan(0)
      expect(minimum).toBeGreaterThan(diameter - plateStroke(diameter, spec.skin.firm))
      expect(minimum).toBeLessThan(diameter)
      const weight = gravity * bot.spec.mass
      expect(bearing / count).toBeGreaterThan(0.5 * weight)
      expect((normal + bearing) / count).toBeWithin(0.95 * weight, 1.05 * weight)
    } finally {
      sim.free()
    }
  }, 120_000)
}
