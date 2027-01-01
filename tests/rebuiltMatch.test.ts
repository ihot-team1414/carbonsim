import { expect, test } from 'bun:test'
import { makeSimulation, MatchSession, neutral } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity } from '../shared/physics/rigid'
import { Match, season } from '../src/2026/game'
import { across, along, center, ends, homeYaw, inch, length, line } from '../src/2026/measurements'
import { lane, Pilot } from '../src/2026/pilot'
import { countsAt, enabled } from '../src/2026/rules'
import { half } from '../src/2026/robot'
import { varyRobot } from '../shared/physics/rigid/tolerances'

test('the six aligned starts, outposts, depots and divided midfield account for the 504 Fuel', () => {
  const match = new Match({ seed: 12, auto: false })
  try {
    const { world, bodies } = match.simulation
    expect(match.sides).toEqual(['blue', 'blue', 'blue', 'red', 'red', 'red'])
    expect(world.pieces).toHaveLength(504)
    for (const [i, b] of bodies.entries()) {
      // Loose payloads bear on the hardware through contact. Attaching
      // their mass to the drive body as well would count it twice.
      const specimen = varyRobot(season.robot, i, world.spec.tolerances)
      expect(world.robots[i].spec).toEqual(specimen)
      expect(b.mass).toBeCloseTo(specimen.mass, 10)
      const leading = along(match.sides[i], b.x) + half
      expect(leading).toBeGreaterThanOrEqual(line - 2 * inch)
      expect(leading).toBeLessThan(line)
      expect(match.magazines[i].inside).toHaveLength(8)
    }
    expect(new Set(match.magazines.flatMap((m) => m.inside)).size).toBe(48)
    expect(world.pieces.every((p) => p.gate === undefined && p.holder === undefined)).toBe(true)
    for (const side of ends) {
      const offsets = world.pieces.map((p) => along(side, p.position[0]))
      expect(offsets.filter((x) => x < 0)).toHaveLength(24)
      expect(offsets.filter((x) => x >= 0 && x < 27 * inch)).toHaveLength(24)
    }
    const loose = world.pieces.filter(
      (p) => !p.gate && Math.abs(p.position[0] - length / 2) < 36 * inch,
    )
    expect(loose).toHaveLength(360)
    for (const {
      position: [x, , z],
    } of loose) {
      if (Math.abs(x - length / 2) < inch + 0.075 || Math.abs(z - center) > 103 * inch - 0.075)
        throw Error('Fuel outside its starting corral')
    }
  } finally {
    match.dispose()
  }
})

test('504 loose Fuel settle on the field, sloped chutes and six decks without gaining energy', () => {
  const match = new Match({ seed: 23, auto: true })
  try {
    const s = match.simulation,
      w = s.world,
      balls = w.pieces
    const specs = balls.map((p) => w.pieceSpec(p.id))
    expect(balls.length * season.pieces.fuel.spec.mass).toBeCloseTo(108.36, 4)
    expect(specs.reduce((total, spec) => total + spec.mass, 0)).toBeWithin(107, 110)
    const initial = w.energy()
    let peak = 0,
      kinetic = 0,
      speed = 0
    // The scattered load can keep rolling after the initial fall. Account
    // for all the energy until it settles, including spin and size variation.
    const idle = s.bodies.map(() => stop)
    for (let tick = 0; tick < 2 * w.rate; tick++) {
      s.step(idle)
      kinetic = 0
      for (const [i, p] of balls.entries()) {
        const { mass, inertia } = specs[i]
        const v = Math.hypot(...p.velocity)
        speed = Math.max(speed, v)
        kinetic += 0.5 * mass * v ** 2 + 0.5 * inertia[0] * Math.hypot(...p.spin) ** 2
      }
      peak = Math.max(peak, kinetic)
      expect(w.energy()).toBeLessThanOrEqual(initial + 0.001)
    }
    // Allow a 6 cm drop onto the sloping treads and one tick of gravity.
    expect(speed).toBeWithin(0.6, Math.sqrt(2 * gravity * 0.06) + gravity * w.dt)
    expect(peak).toBeLessThan(initial - w.energy())
    expect(kinetic).toBeLessThan(0.01)
  } finally {
    match.dispose()
  }
})

test('loaded opponents returning head-on can pass each other and get back over either bump', () => {
  for (const seat of [0, 2]) {
    const s = makeSimulation(season.field, season.pieces)
    try {
      const pilots = ends.map((side, i) => {
        const station = i === 0 ? seat : 2 - seat
        s.addRobot(season.robot, {
          x: along(side, length / 2 + 0.65),
          z: across(side, lane(station)),
          yaw: homeYaw(side),
        })
        return new Pilot(side, station, 82 + i, false)
      })
      let closest = Infinity
      for (let tick = 0; tick < 8 * s.world.rate; tick++) {
        // Both finish an opposing-side sweep on the same tick. Pilots only
        // know their own odometry and magazine count, with no peer data.
        s.step(
          pilots.map((d, i) => d.command(40 + s.world.time, s.bodies[i], tick ? 15 : 0, 'blue')),
        )
        const [a, b] = s.bodies
        closest = Math.min(closest, Math.hypot(a.x - b.x, a.z - b.z))
      }
      expect(closest).toBeCloseTo(2 * half, 2)
      for (const [i, side] of ends.entries()) {
        expect(along(side, s.bodies[i].x)).toBeLessThan(line)
        expect(pilots[i].action).toBe('shoot')
      }
    } finally {
      s.free()
    }
  }
})

// A live normal force can support a stack indefinitely. Once the force
// disappears the foam must recover, or acquire a new reaction by the
// next step. The first response is mandatory even for a fast rebound.
type CompressionTrack = {
  start: number
  lastLoad?: number
  depth?: number
  /** First tick of the present spell beyond the firm depth. */
  deep?: number
}
// The foam answers the overlap at the start of a step. In a robot collision a
// ball can bounce off its neighbour into the one behind at 3.5 m/s, which closes
// 6 cm in one 60 Hz step. It then has these few ticks to push back out.
const impactTicks = 4
const impactDepth = 0.03 // m beyond the firm depth

function compressionState(
  track: CompressionTrack,
  tick: number,
  depth: number,
  firm: number,
  loaded: boolean,
) {
  track.deep = depth > firm ? (track.deep ?? tick) : undefined
  if (track.deep !== undefined && (depth > firm + impactDepth || tick >= track.deep + impactTicks))
    return 'excessive'
  const separating = track.depth !== undefined && depth < track.depth
  track.depth = depth
  if (loaded) track.lastLoad = tick
  if (track.lastLoad === undefined && (tick > track.start || depth < 0.005)) return 'unresolved'
  if (depth < 0.005) return 'relieved'
  if (loaded) return 'loaded'
  if (tick > (track.lastLoad ?? track.start) + 1 && !separating) return 'unresolved'
  return separating ? 'recovering' : 'pending'
}

test('sustained Fuel contact needs a reaction or recovery and stays inside the firm depth', () => {
  const firm = 0.029
  const record: CompressionTrack = { start: 0 }
  for (let i = 0; i < 120; i++)
    expect(compressionState(record, i, 0.011, firm, true)).toBe('loaded')
  expect(compressionState(record, 120, 0.009, firm, false)).toBe('recovering')
  expect(compressionState(record, 121, 0.007, firm, false)).toBe('recovering')
  expect(compressionState(record, 122, 0.004, firm, false)).toBe('relieved')
  const stalled: CompressionTrack = { start: 0 }
  expect(compressionState(stalled, 0, 0.011, firm, true)).toBe('loaded')
  expect(compressionState(stalled, 1, 0.011, firm, false)).toBe('pending')
  expect(compressionState(stalled, 2, 0.011, firm, false)).toBe('unresolved')
  const missed: CompressionTrack = { start: 0 }
  expect(compressionState(missed, 0, 0.013, firm, false)).toBe('pending')
  expect(compressionState(missed, 1, 0.008, firm, false)).toBe('unresolved')
  expect(compressionState(missed, 1, 0.004, firm, false)).toBe('unresolved')
  // A collision can overshoot for a moment. A crush that stays is a fault.
  const struck: CompressionTrack = { start: 0 }
  expect(compressionState(struck, 0, 0.041, firm, false)).toBe('pending')
  expect(compressionState(struck, 1, 0.039, firm, true)).toBe('loaded')
  expect(compressionState(struck, 2, 0.03, firm, false)).toBe('recovering')
  expect(compressionState(struck, 3, 0.02, firm, false)).toBe('recovering')
  const crushed: CompressionTrack = { start: 0 }
  for (let i = 0; i < impactTicks; i++)
    expect(compressionState(crushed, i, firm * 1.1, firm, true)).toBe('loaded')
  expect(compressionState(crushed, impactTicks, firm * 1.1, firm, true)).toBe('excessive')
  expect(compressionState({ start: 0 }, 0, firm + 0.031, firm, true)).toBe('excessive')
})

function replay(seed: number, record = false) {
  const options = { seed, auto: true }
  const session = record ? new MatchSession(season, options) : undefined
  const match = session?.match ?? new Match(options)
  if (!(match instanceof Match)) throw Error('Expected the 2026 referee')
  try {
    const s = match.simulation,
      w = s.world
    const all = w.pieces,
      previous = all.map((b) => b.position)
    const checkpoints: string[] = []
    const exitIds = new Set<number>()
    const exits = w.robots.map(() => 0)
    const aboard = new Set<number>()
    let maxJump = 0
    const stock = new Map(
      all.map((p) => {
        const spec = w.pieceSpec(p.id)
        const shape = spec.body[0].shape
        if (shape.type !== 'ball' || !spec.skin.firm) throw Error('Expected foam spheres')
        return [p.id, { radius: shape.radius, firm: spec.skin.firm }]
      }),
    )
    expect(stock.size).toBe(504)
    // Follow compressed pairs even after one ball has left the hopper.
    const compressed = new Map<string, CompressionTrack & { a: number; b: number; sum: number }>()
    const last = { ...match.counters.fuel }
    let fired = 0
    for (let tick = 0; tick < w.rate * season.duration; tick++) {
      const live = enabled(w.time)
      if (session) session.advance(1, neutral)
      else match.step(neutral)
      // The same free body must survive every inlet, tread and chute.
      aboard.clear()
      for (let i = 0; i < all.length; i++) {
        const p = all[i],
          a = previous[i],
          q = p.rotation,
          v = p.velocity,
          u = p.spin
        if (w.get(p.id) !== p || p.gate !== undefined || p.holder !== undefined)
          throw Error('Lost or attached Fuel ' + p.id)
        const [x, y, z] = p.position
        if (
          !Number.isFinite(
            x + y + z + q[0] + q[1] + q[2] + q[3] + v[0] + v[1] + v[2] + u[0] + u[1] + u[2],
          )
        )
          throw Error('Bad Fuel state at tick ' + tick + ' on ' + p.id)
        maxJump = Math.max(maxJump, (x - a[0]) ** 2 + (y - a[1]) ** 2 + (z - a[2]) ** 2)
        previous[i] = p.position
      }
      for (const [i, b] of s.bodies.entries()) {
        if (
          !Number.isFinite(b.x + b.z + b.yaw + b.omega + b.vx + b.vz + (w.robots[i].chassis.y ?? 0))
        )
          throw Error('Bad robot state at tick ' + tick)
        if (w.time <= 20 && along(match.sides[i], b.x) > length / 2 + half)
          throw Error('Crossed midfield in Auto')
        // Look at real bodies, including newly admitted and outgoing balls.
        const mag = match.magazines[i]
        if (!live && mag.robot.requestedTreads.some((speed) => speed !== 0))
          throw Error('Powered while disabled')
        for (const id of mag.exits) {
          if (!w.get(id)) throw Error('Unknown exit ID')
          exits[i]++
          exitIds.add(id)
        }
        const inside = mag.inside.map((id) => {
          if (aboard.has(id)) throw Error('Fuel in two hoppers ' + id)
          aboard.add(id)
          return w.get(id)!
        })
        for (let j = 0; j < inside.length; j++)
          for (let k = 0; k < j; k++) {
            const a = inside[j],
              b = inside[k]
            const p = a.position,
              q = b.position
            const first = stock.get(a.id)!,
              second = stock.get(b.id)!
            const sum = first.radius + second.radius
            const distanceSquared = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
            if (distanceSquared >= (sum - 0.01) ** 2) continue
            const key = Math.min(a.id, b.id) + '/' + Math.max(a.id, b.id)
            if (!compressed.has(key)) compressed.set(key, { a: a.id, b: b.id, start: tick, sum })
          }
      }
      // The plate test measured a 12.7 mm shortening. Start watching
      // above 10 mm, even if one ball leaves the hopper. Keep measuring
      // the contact until the pair relieves half the entry threshold.
      for (const [key, pair] of compressed) {
        const { a, b, sum } = pair
        const p = w.get(a)!.position
        const q = w.get(b)!.position
        const depth = sum - Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
        const firm = Math.min(stock.get(a)!.firm, stock.get(b)!.firm)
        const loaded = w
          .contacts(a)
          .some((c) => c.other.type === 'piece' && c.other.id === b && c.force > 0)
        const state = compressionState(pair, tick, depth, firm, loaded)
        if (state === 'excessive' || state === 'unresolved')
          throw Error(
            `${state} Fuel compression ${key} at ${tick} of ${depth} m since ${pair.start}`,
          )
        if (state === 'relieved') compressed.delete(key)
      }
      for (const side of ends) {
        const current = match.counters.fuel[side]
        if (current !== last[side] && !countsAt(side, w.time, match.counters.firstOff))
          throw Error('Counted after deactivation at ' + w.time)
        last[side] = current
      }
      fired = match.magazines.reduce((n, m) => n + m.fired, 0)
      if ([20, 23, 58, 108, 163, 166].includes(w.time)) checkpoints.push(w.hash())
    }
    const score = match.score()
    expect(w.time).toBe(season.duration)
    expect(checkpoints).toHaveLength(6)
    expect(w.pieces).toHaveLength(all.length)
    expect(all.every((p) => w.get(p.id) === p)).toBe(true)
    expect(Math.sqrt(maxJump)).toBeLessThan(0.3)
    expect(compressed.size).toBe(0)
    expect(score.phase).toBe('Final')
    for (const side of ends) {
      expect(match.counters.autoFuel[side]).toBeGreaterThan(12)
      expect(match.counters.fuel[side]).toBeGreaterThan(90)
      expect(match.towerPoints[side]).toBeGreaterThanOrEqual(15)
      expect(score[side]).toBe(match.counters.fuel[side] + match.towerPoints[side])
    }
    expect(exitIds.size).toBeGreaterThan(150)
    for (const [i, mag] of match.magazines.entries()) {
      expect(mag.fired).toBeGreaterThan(8)
      expect(mag.fired).toBe(exits[i])
      expect(mag.collected).toBeGreaterThan(0)
    }
    expect(match.counters.processed.blue + match.counters.processed.red).toBeLessThanOrEqual(fired)
    if (session) {
      expect(session.done).toBe(true)
      expect(session.frame(164).remaining).toBe(0)
      expect(session.frame(164).score.phase).toBe('Final assessment')
      expect(session.frame(23).score.phase).toBe('Transition')
      expect(session.frame(21).score.phase).toBe('Auto assessment')
      expect(session.frame(4).score.fixtures?.['blue-door'].rotation).not.toEqual(
        session.frame(2).score.fixtures?.['blue-door'].rotation,
      )
      const mid = session.frame(55.71)
      expect(mid.robots).toHaveLength(6)
      expect(mid.pieces.map((p) => p.id)).toEqual(all.map((p) => p.id))
      expect(session.frame().score).toEqual(score)
    }
    match.step({ ...neutral, vx: 4, intake: true })
    expect(w.hash()).toBe(checkpoints.at(-1)!)
    expect(match.score()).toEqual(score)
    return {
      checkpoints,
      blue: score.blue,
      red: score.red,
      fired,
      tower: match.towerPoints,
      auto: match.counters.autoFuel,
    }
  } finally {
    match.dispose()
  }
}

// Two complete 504-body runs, including the pressure and identity audits
// on all 19,920 steps. This is a determinism test, not a frame budget.
test('a seeded six-robot match repeats from opening contact through the final 3 s sensor assessment', () => {
  const first = replay(37)
  expect(replay(37, true)).toEqual(first)
}, 1_500_000)

test('only after the opening assessment can a human steer, choose a shot, fire and climb', () => {
  const match = new Match({ seed: 5, auto: false })
  try {
    const s = match.simulation,
      w = s.world,
      mag = match.magazines[0]
    while (w.time < 23) match.step({ ...neutral, pose: 'flat', vx: 3, omega: 3 })
    expect(mag.mode).toBe('range')
    expect(mag.count).toBeGreaterThan(0)
    expect(s.bodies[0].x).toBeLessThan(line)
    const before = mag.fired,
      x = s.bodies[0].x
    for (let i = 0; i < 24; i++)
      match.step({ ...neutral, vx: -2, pose: i === 0 ? 'lob' : undefined })
    expect(s.bodies[0].x).toBeLessThan(x - 0.04)
    expect(mag.mode).toBe('lob')
    while (w.time < 26) match.step({ ...neutral, assist: true, eject: true })
    expect(mag.fired).toBeGreaterThan(before)
    while (w.time < 46) match.step({ ...neutral, special: true })
    expect(match.climbers[0].level(mag.robot)).toBe(3)
  } finally {
    match.dispose()
  }
}, 240_000)
