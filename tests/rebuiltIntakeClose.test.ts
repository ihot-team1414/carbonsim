import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { relative } from '../shared/physics/rigid/math'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { Indexer } from '../src/2026/indexer'
import { center, ends, length } from '../src/2026/measurements'
import { reach, robot } from '../src/2026/robot'

await loadPhysics()

// Both intakes collide while collecting. The returning slide can pinch a
// loose ball against the outside of the fixed return. Reopen it, then try
// to stow again. No shot is requested in either direction.
for (const rate of [60, 120, 240])
  test(
    'the intake cannot drive loose Fuel through the return while stowing at ' + rate + ' Hz',
    () => {
      const sim = makeSimulation({ ...field, rate }, pieces, 37)
      try {
        const pair = ends.map((side, i) => {
          const bot = sim.addRobot(robot, {
            x: length / 2 + (i ? 2.16 : -2.16),
            z: center,
            yaw: i * Math.PI,
          })
          const mag = new Indexer(side, bot, sim.world)
          mag.preload(16, 37 + 101 * i)
          const panel = bot.spec.colliders.find(
            (p) => p.link === 'base' && p.surface === 'polycarbonate' && p.at[0] > 0.3,
          )!
          if (panel.shape.type !== 'box') throw Error('Missing return')
          return { bot, mag, panel: panel.at, half: panel.shape.half }
        })
        const balls = sim.world.pieces
        const stock = balls.map(({ id }) => {
          const s = sim.world.pieceSpec(id)
          const { shape } = s.body[0]
          if (shape.type !== 'ball' || !s.skin.firm) throw Error('Expected foam ball')
          return { radius: shape.radius, firm: s.skin.firm }
        })
        let hit: number | undefined
        let peak = 0,
          reopened = 0
        for (let tick = 0; tick < 4.5 * rate; tick++) {
          const t = tick / rate - 0.5
          const drive = pair.map(({ bot, mag }, i) => {
            const intake =
              (t >= -0.36 && (hit === undefined || t < hit + 0.18)) || (t >= 2 && t < 2.75)
            mag.step(sim.bodies[i], intake, false)
            const grade = Math.hypot(bot.chassis.pitch ?? 0, bot.chassis.roll ?? 0)
            const scale = grade < 0.025 ? 1 : Math.max(0.52, 1 - 1.6 * grade)
            const request = t < 0 ? 0 : hit === undefined ? 4.9 : t < hit + 1.1 ? -1.8 : 0
            return { ...stop, vx: (i ? -1 : 1) * request * scale }
          })
          sim.step(drive)
          for (const [seat, { bot, mag, panel, half }] of pair.entries()) {
            mag.sample(balls)
            for (const c of bot.clashes)
              if (c.other.type === 'robot' && c.other.id !== seat && (c.impulse ?? 0) > 1e-5)
                hit ??= t
            if (t === 2.5 && Math.abs(bot.joints[0] - reach) < 0.01) reopened++
            if (bot.held.length || mag.fired) throw Error('Unexpected hold or shot')
            const base = bot.link('base')
            for (const [i, ball] of balls.entries()) {
              if (
                ball.gate !== undefined ||
                ball.holder !== undefined ||
                sim.world.get(ball.id) !== ball
              )
                throw Error('Lost free Fuel')
              const p = relative(base, ball).position
              const d = Math.hypot(
                Math.max(0, Math.abs(p[0] - panel[0]) - half[0]),
                Math.max(0, Math.abs(p[1] - panel[1]) - half[1]),
                Math.max(0, Math.abs(p[2] - panel[2]) - half[2]),
              )
              peak = Math.max(peak, (stock[i].radius - d) / stock[i].firm)
            }
          }
        }
        expect(hit).toBeDefined()
        expect(peak).toBeLessThan(1)
        expect(reopened).toBe(2)
        for (const { bot } of pair) expect(bot.joints[0]).toBeLessThan(0.01)
        expect(sim.world.pieces).toHaveLength(32)
      } finally {
        sim.free()
      }
    },
    120_000,
  )
