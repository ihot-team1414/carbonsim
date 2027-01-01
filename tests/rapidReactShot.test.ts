import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { dents, loadPhysics } from '../shared/physics/rigid'
import { cargo, pieces } from '../src/2022/cargo'
import { field } from '../src/2022/field'
import { HubDrive } from '../src/2022/hub'
import { degree, hub, mouths, radial } from '../src/2022/layout'
import { Referee } from '../src/2022/referee'
import { robot } from '../src/2022/robot'
import { loadedPose, rangeCard, Shooter } from '../src/2022/shooter'

await loadPhysics()

// Match the two-view measurements in docs/kickoff/observations/2022.md.
// Timing from the fire command would include the trip through the rollers.
function stationary(range: number) {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const a = 21 * degree
    const start = { ...radial(a, range), yaw: a + Math.PI }
    const bot = sim.addRobot(robot, start, loadedPose(range, 'upper'))
    const shooter = new Shooter(bot)
    const drive = new HubDrive(-1)
    const ball = world.get(world.add('blueCargo', { position: bot.link('hood').position }))!
    const ref = new Referee()
    const rim = mouths.upper.rim
    let released = 0,
      muzzle = 0,
      apex = 0,
      flight = 0,
      offset = Infinity
    for (let i = 0; i < 6 * field.rate; i++) {
      if (i === 32) {
        expect(ball.holder).toBe(bot.id)
        shooter.fire(world.time, rangeCard(range, 'upper').power)
      }
      shooter.following(world.time)
      drive.step(world)
      const [px, py, pz] = ball.position
      sim.step([stop])
      ref.observe(ball, world.time)
      const [x, y, z] = ball.position
      if (!released && i >= 32 && ball.holder === undefined) {
        const links = Object.fromEntries(
          ['base', ...robot.joints.map((j) => j.id)].map((id) => [id, bot.link(id)]),
        )
        if (dents(cargo, ball, robot, links).some((d) => d.roller !== undefined)) continue
        released = world.time
        muzzle = Math.hypot(x - hub.x, z - hub.z)
      }
      if (released && !flight) {
        apex = Math.max(apex, y)
        if (py >= rim && y < rim) {
          const f = (py - rim) / (py - y)
          flight = world.time - (1 - f) * world.dt - released
          offset = Math.hypot(px + f * (x - px) - hub.x, pz + f * (z - pz) - hub.z)
        }
      }
      if (ref.events.length) break
    }
    return { muzzle, apex, flight, offset, goal: ref.events[0]?.goal }
  } finally {
    sim.free()
  }
}

test('Swift clears the upper rim on a continuous range sweep with the measured flight envelope', () => {
  // Nominal Cargo with a clear line over a fender. Include every knot and
  // the steeper power transition between 3.6 and 3.75 m at 25 mm intervals.
  for (let mm = 1400; mm <= 4650; mm += 25) {
    const { muzzle, flight, apex, offset, goal } = stationary(mm / 1000)
    expect({ mm, goal }).toEqual({ mm, goal: 'upper' })
    expect(offset).toBeLessThan(0.2)
    expect(flight).toBeGreaterThan(0.99)
    expect(flight).toBeLessThan(1.18)
    expect(apex).toBeGreaterThan(3.22)
    expect(apex).toBeLessThan(3.57)
    // 1577, Einstein Final 1. Observed horizontal ranges start at the
    // ball, while the range card takes the chassis centre.
    if (mm === 2750 || mm === 3750) {
      const [r, t, peak] = mm === 2750 ? [2.49, 1.05, 3.35] : [3.53, 1.06, 3.4]
      expect(Math.abs(muzzle - r)).toBeLessThan(0.2)
      expect(Math.abs(flight - t)).toBeLessThan(0.05)
      expect(Math.abs(apex - peak)).toBeLessThan(0.1)
    }
  }
}, 120000)
