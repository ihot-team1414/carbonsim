import { expect, test } from 'bun:test'
import { neutral } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics, type PieceState, type Vec3 } from '../shared/physics/rigid'
import { radius } from '../src/2022/cargo'
import { create, season } from '../src/2022/game'
import { fenders, hub, mouths, radial, rings, teams, type Goal } from '../src/2022/layout'
import { at } from '../src/2022/parts'
import { autoSeconds, cleared, duration, endgame, Referee } from '../src/2022/referee'
import { Vision } from '../src/2022/vision'

await loadPhysics()
function sample(id: number, position: Vec3): PieceState {
  return {
    id,
    position,
    kind: id % 2 ? 'blueCargo' : 'redCargo',
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    rotation: [0, 0, 0, 1],
    asleep: false,
  }
}

test('a downwards goal entry and a later sensor crossing are both necessary, once per trip', () => {
  const ref = new Referee()
  const observe = (y: number, offset: number, time: number) =>
    ref.observe(sample(2, [hub.x + offset, y, hub.z]), time)
  // Cross the beam from below and then from above, but never through the opening.
  observe(1.8, 0.2, 2)
  observe(2.3, 0.2, 2.1)
  observe(2, 0.2, 2.2)
  // A rim hit bounces back into the field before it reaches the sensor.
  observe(3, 0.55, 4)
  observe(2.58, 0.55, 4.1)
  observe(2.9, 0.8, 4.2)
  observe(1.7, 1.4, 4.5)
  expect(ref.events).toHaveLength(0)
  const score = (goal: Goal, time: number) => {
    const { rim, sensor } = mouths[goal]
    observe(rim + 0.05, 0.25, time - 0.25)
    observe(rim - 0.05, 0.25, time - 0.2)
    observe(sensor - 0.02, 0.25, time)
  }
  score('upper', 20)
  score('upper', 21)
  expect(ref.events.map((e) => e.points)).toEqual([4])
  observe(0.22, 1.58, 22)
  score('lower', 22.4)
  observe(0.22, 1.58, 23)
  score('upper', 23.4)
  expect(ref.events.map((e) => e.points)).toEqual([4, 1, 2])
  expect(ref.total('blue')).toBe(0)
  expect(ref.total('red')).toBe(7)
  expect(ref.red.auto).toBe(1)
})

test('a fresh grip beside a fender re-arms the same ball for a close lower shot', () => {
  const ref = new Referee()
  const ball = (r: number, y: number) => sample(1, at(radial(fenders[2], r), y))
  ref.observe(ball(0.15, 3), 25)
  ref.observe(ball(0.15, 2.5), 25.1)
  ref.observe(ball(0.15, 2.1), 25.2)
  ref.observe(ball(1.05, radius), 27)
  // The entire new shot stays inside the 1.37 m radius of the returns.
  ref.observe({ ...ball(1.17, 0.18), holder: 0 }, 27.2)
  ref.observe({ ...ball(1.27, 0.79), holder: 0 }, 27.8)
  ref.observe(ball(0.77, 1.23), 28.1)
  ref.observe(ball(0.31, 0.97), 28.4)
  ref.observe(ball(0.25, 0.58), 28.6)
  expect(ref.events.map((e) => e.goal)).toEqual(['upper', 'lower'])
  expect(ref.total('blue')).toBe(3)
})

test('a Taxi requires every bumper corner clear, before the Auto horn, only once', () => {
  const ref = new Referee()
  const corners = [
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: 1, z: 1 },
    { x: 0, z: 1 },
  ]
  const edge = { ...stop, x: 1.5, z: 0.5, yaw: 0, half: 0.5, mass: 55 }
  expect(cleared(edge, corners)).toBeFalse()
  expect(cleared({ ...edge, x: 1.6, yaw: Math.PI / 4 }, corners)).toBeFalse()
  ref.taxi(0, 'blue', edge, corners, 7)
  expect(ref.blue.taxis).toBe(0)
  const outside = { ...edge, x: 1.501 }
  ref.taxi(0, 'blue', outside, corners, 10)
  ref.taxi(0, 'blue', outside, corners, 13)
  ref.taxi(1, 'blue', outside, corners, 15.01)
  expect(ref.total('blue')).toBe(2)
})

test('Cargo observations are delayed and do not pass through another robot or the Hub', () => {
  const vision = new Vision(0)
  const own = { x: hub.x - 3, z: hub.z, yaw: 0 }
  const peers = [own, { ...own, z: own.z + 1.4 }]
  const balls = [
    sample(1, [own.x - 1, radius, own.z]),
    sample(2, [hub.x + 1.7, radius, hub.z]),
    sample(3, [own.x, radius, own.z + 2.8]),
    sample(4, [own.x + 0.6, 1.8, own.z]),
  ]
  vision.record(0, peers, balls)
  balls[0].position = [own.x - 0.93, radius, own.z]
  peers[1].x++
  vision.record(0.05, peers, balls)
  expect(vision.read(0.0799)).toEqual({ peers: [], balls: [] })
  const first = vision.read(0.08)
  expect(first.balls.map((b) => b.id)).toEqual([1])
  expect(first.balls[0].x).toBe(own.x - 1)
  expect(first.peers).toEqual([{ x: own.x, z: own.z + 1.4 }])
  const next = vision.read(0.13)
  expect(next.balls.map((b) => b.id)).toEqual([1, 3])
  expect(next.balls[0].vx).toBeCloseTo(1.4, 4)
})

test('manual commands are ignored through Auto, then take control of the blue driver', () => {
  const manual = create({ auto: false, seed: 0 }),
    reference = create({ auto: true, seed: 0 })
  try {
    const wheel = {
      ...neutral,
      vx: 1,
      vz: -1.5,
      omega: 2,
      eject: true,
      special: true,
      pose: 'lower',
    }
    const { world } = manual.simulation
    const ai = reference.simulation.world
    for (let i = 0; i < Math.round(autoSeconds / world.dt); i++) {
      manual.step(wheel)
      reference.step(neutral)
    }
    expect(world.hash()).toBe(ai.hash())
    expect(manual.score().phase).toBe('Teleop')
    const driver = manual.simulation.bodies[0]
    const startYaw = driver.yaw
    // A pilot can be turning the other way at the Auto horn. Allow the
    // drivetrain to brake, turn back through the handoff angle and settle.
    let peakTurn = 0
    let turned = 0
    for (let i = 0; i < Math.round(1.5 / world.dt); i++) {
      manual.step({ ...neutral, vx: 1, omega: 1.6, pose: i === 0 ? 'lower' : undefined })
      reference.step(neutral)
      peakTurn = Math.max(peakTurn, driver.omega)
      turned = Math.max(turned, driver.yaw - startYaw)
    }
    expect(world.hash()).not.toBe(ai.hash())
    // A later bumper impact can reverse a successful turn.
    expect(peakTurn).toBeGreaterThan(1.4)
    expect(turned).toBeGreaterThan(0.3)
    expect(manual.score().status.toLowerCase()).toContain('lower')
  } finally {
    manual.dispose()
    reference.dispose()
  }
}, 600000)

test('3v3 plays from staging through assessment with repeated upper and lower scores', () => {
  const match = create({ auto: true, seed: 0 })
  try {
    const { simulation, referee } = match
    const { world } = simulation
    expect([season.autoSeconds, season.duration, season.assessmentSeconds]).toEqual([15, 160, 10])
    expect(world.dt).toBe(1 / 120)
    expect(match.sides).toEqual(['blue', 'blue', 'blue', 'red', 'red', 'red'])
    expect(world.robots).toHaveLength(6)
    expect(rings).toHaveLength(12)
    const balls = world.pieces
    expect(balls).toHaveLength(22)
    for (const side of teams)
      expect(balls.filter((b) => b.kind === side + 'Cargo')).toHaveLength(11)
    const start = match.score()
    expect(start.phase).toBe('Auto')
    for (const p of season.field.details!)
      if (p.light) expect(Number.isInteger(start.lights![p.light])).toBeTrue()
    const grips = world.robots.map(() => new Set<number>())
    const prior = balls.map((b) => b.position)
    let maxTravel = 0,
      peak = 0
    for (let i = 0; i < Math.round(season.duration / world.dt); i++) {
      match.step(neutral)
      if (world.time === autoSeconds) {
        expect(match.score().phase).toBe('Teleop')
        for (const side of teams) {
          expect(referee[side].taxis).toBeGreaterThanOrEqual(2)
          expect(referee[side].auto).toBeGreaterThanOrEqual(3)
        }
      }
      if (world.time === endgame) expect(match.score().phase).toBe('Endgame')
      if (world.time === duration) expect(match.score().phase).toBe('Review')
      for (const bot of world.robots) {
        const { x, y, z, yaw } = bot.chassis
        const { vx, vz, omega } = simulation.bodies[bot.id]
        if (
          !Number.isFinite(x + (y ?? 0) + z + yaw + vx + vz + omega) ||
          !bot.joints.every(Number.isFinite)
        )
          throw Error('Invalid robot ' + bot.id + ' at ' + world.time)
        const held = bot.held[0]
        if (held) grips[bot.id].add(held.id)
      }
      balls.forEach((ball, index) => {
        const [x, y, z] = ball.position,
          [px, py, pz] = prior[index]
        prior[index] = ball.position
        peak = Math.max(peak, y)
        maxTravel = Math.max(maxTravel, Math.hypot(x - px, y - py, z - pz))
        if (
          !Number.isFinite(x + y + z) ||
          !ball.velocity.every(Number.isFinite) ||
          !ball.spin.every(Number.isFinite) ||
          !ball.rotation.every(Number.isFinite)
        )
          throw Error('Invalid Cargo ' + ball.id + ' at ' + world.time)
      })
    }
    const final = match.score()
    expect(final.phase).toBe('Final')
    expect(world.time).toBe(160)
    expect(world.pieces.map((b) => b.id)).toEqual(balls.map((b) => b.id))
    expect(peak).toBeGreaterThan(3)
    expect(peak).toBeLessThan(8)
    expect(maxTravel).toBeLessThan(0.16)
    for (const seen of grips) expect(seen.size).toBeGreaterThan(1)
    for (const side of teams) {
      const events = referee.events.filter((e) => e.side === side)
      const result = referee[side]
      expect(result.upper).toBeGreaterThan(12)
      expect(result.lower).toBeGreaterThan(1)
      expect(result.hangar).toBeGreaterThan(0)
      expect(new Set(events.map((e) => e.id)).size).toBeLessThan(events.length)
      expect(final[side]).toBe(
        events.reduce((sum, e) => sum + e.points, 0) + 2 * result.taxis + result.hangar,
      )
    }
    const hash = world.hash()
    match.step({ ...neutral, eject: true, intake: true, vx: 1 })
    expect(world.hash()).toBe(hash)
  } finally {
    match.dispose()
  }
}, 600000)
