import { afterEach, expect, test } from 'bun:test'
import {
  Match,
  departure,
  launchTime,
  nodeInfo,
  idOf,
  linkCount,
  redirect,
  fromBase,
  endBase,
} from '../src/2023/match'
import {
  defaults,
  DRIVE_ACCEL,
  EXTEND_SPEED,
  startingBase,
  laneZ,
  BUMPER,
  GRID,
  blocked,
  extent,
  matches,
  type Config,
} from '../src/2023/motion'
import { stations } from '../src/2023/terrain'
import { fieldClear } from '../src/2023/navigation'
import { live, release } from './soloDrive'

afterEach(release)

test('links can span sections but cannot share a piece or wrap rows', () => {
  for (const [nodes, n] of [
    [[1, 2, 3], 1],
    [[0, 1, 2, 3, 4], 1],
    [[2, 3, 4, 5, 6, 7], 2],
    [[7, 8, 9], 0],
    [[7, 8, 9, 10, 11], 1],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 2],
    [[9, 10, 12, 13], 0],
  ] as const)
    expect(linkCount(new Set<number>(nodes))).toBe(n)
  const m = new Match()
  for (const i of [9, 10])
    m.scores.set(i, { ...defaults, ...nodeInfo(i), piece: i === 10 ? 'cube' : 'cone' })
  expect(m.gain(nodeInfo(10)).total).toBe(0)
  expect(m.gain(nodeInfo(11))).toEqual({ place: 3, bonus: 5, total: 8 })
  const choices = m.choices(defaults, startingBase(defaults))
  // The farther-away middle pole now beats a nearer high pole.
  expect(idOf(choices[0].config)).toBe(11)
  expect(choices[0].seconds).toBeGreaterThan(choices.find((v) => idOf(v.config) === 8)!.seconds)
  expect(m.points).toBe(6)
  expect(m.links).toBe(0)
  expect(idOf(m.nearestOpen('cone', 1, laneZ(-1, 0))!)).toBe(11)
})
for (const [source, side] of [
  ['low', -1],
  ['high', -1],
  ['floor', 1],
  ['floor', -1],
] as const) {
  test(
    'auto fills the grid from ' +
      source +
      ' ' +
      side +
      ' without resetting, recycling a node or jumping',
    () => {
      let c: Config = { ...defaults, source, side }
      let base = startingBase(defaults)
      const m = new Match()
      for (let n = 0; n < 27; n++) {
        const p = m.auto(c, base)!
        expect(p).toBeTruthy()
        const at = p.sample(0)
        expect(at.q[3]).toBeCloseTo(base.x, 6)
        expect(at.q[4]).toBeCloseTo(base.z, 6)
        expect(at.yaw).toBeCloseTo(base.yaw, 6)
        expect(m.scores.has(idOf(p.c))).toBe(false)
        expect(matches(p.c.piece, p.c.row, p.c.col)).toBe(true)
        const expected = m.points + m.gain(p.c).total
        if (source === 'low' && n < 3) expect(idOf(p.c)).toBe(8 - n)
        for (let t = 0; t < p.total; t += 0.045) {
          const s = p.robot(t)
          const issue = blocked(s.q, p.c, s.held)
          if (issue || !fieldClear(s.q[3], s.q[4], extent(s.yaw)))
            throw Error(JSON.stringify({ issue, t, id: idOf(p.c) }))
        }
        m.record(p)
        m.record(p)
        expect(m.scores.size).toBe(n + 1)
        expect(m.points).toBe(expected)
        c = p.c
        base = endBase(p)
      }
      expect(m.auto(c, base)).toBeNull()
      expect(m.links).toBe(9)
      expect(m.points).toBe(135)
      m.reset()
      expect(m.points).toBe(0)
    },
    30000,
  )
}
test('changing pickup again during braking preserves instantaneous velocity, pose and heading', () => {
  const from = { x: GRID - BUMPER, z: laneZ(1, 0), yaw: 0 }
  const original = fromBase(defaults, from)
  const t = original.phases[0].end * 0.47
  const high = redirect(original, t, { ...defaults, source: 'high' }, 'cycle')!
  const halfway = high.phases[0].end * 0.5
  const floor = redirect(high, halfway, { ...defaults, source: 'floor' }, 'cycle')!
  for (const [before, time, after] of [
    [original, t, high],
    [high, halfway, floor],
  ] as const) {
    const a = before.sample(time),
      b = after.sample(0)
    expect(b.phase.name).toBe('Redirect')
    expect(b.q).toEqual(a.q)
    expect(b.yaw).toBeCloseTo(a.yaw, 6)
    expect(b.speed).toBeCloseTo(a.speed, 6)
    const dt = 0.0001
    for (const i of [3, 4])
      expect((after.sample(dt).q[i] - b.q[i]) / dt).toBeCloseTo(
        (a.q[i] - before.sample(time - dt).q[i]) / dt,
        2,
      )
    for (let s = 0; s < b.phase.end; s += 0.01) expect(after.forces(s).usage).toBeLessThanOrEqual(1)
  }
  expect(floor.c.source).toBe('floor')
  expect(floor.sample(floor.grab).speed).toBe(0)
})
test('finish a carried piece before swapping pickups, allow compatible in-flight retargeting', () => {
  const cycle = fromBase(defaults, startingBase(defaults))
  const t = cycle.driveStart + 0.7
  expect(cycle.sample(t).held).toBeTrue()
  expect(redirect(cycle, t, { ...defaults, source: 'high' }, 'cycle')).toBeNull()
  expect(redirect(cycle, t, { ...defaults, piece: 'cube', col: 1 }, 'cycle')).toBeNull()
  const mid = redirect(cycle, t, { ...defaults, row: 1 }, 'cycle')!
  // The new command starts with the piece as the hand usually has it.
  const [a, b] = [mid.sample(0), cycle.sample(t)].map((s) => s.cargo)
  expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeLessThan(0.05)
  expect(mid.req.mode).toBe('score')
  expect(mid.sample(mid.drop).cargo[0]).toBeLessThan(mid.goal.x)
  expect(Math.abs(mid.sample(mid.settled).cargo[0] - mid.goal.x)).toBeLessThan(0.06)
  expect(mid.phases.some((p) => p.name === 'Intake')).toBeFalse()
})
test('both decks permit end-on climbs, block sideways crossing and allow a planned exit', () => {
  for (const s of stations) {
    const { solo, driver, hold } = live({ x: s.x + 1.9, z: s.z, yaw: 0 })
    let rise = 0
    hold(['KeyA'], 0.9, () => {
      rise = Math.max(rise, solo.field.robot.chassis.y!)
    })
    expect(rise).toBeGreaterThan(0.15)
    // Sideways, the edge of the deck stops the bumper.
    hold(['KeyW', 'ShiftLeft'], 1)
    expect(driver.pose.z).toBeGreaterThan(s.z - s.halfWidth + BUMPER - 0.05)
    const exit = fromBase(defaults, { x: s.x, z: s.z, yaw: 0 })
    for (let i = 0; i < exit.grab; i += 0.02) {
      const f = exit.sample(i)
      expect(fieldClear(f.q[3], f.q[4], extent(f.yaw))).toBeTrue()
    }
  }
})

test('a high cone opens before hard braking and the next trip starts before stow ends', () => {
  const m = new Match()
  const p = m.auto(defaults, startingBase(defaults))!
  const deploy = p.phases.find((s) => s.name === 'Deploy')!
  expect(deploy.approach!.duration).toBeLessThan(1.1)
  expect(deploy.approach!.distance).toBeGreaterThan(3)
  expect(deploy.end).toBe(deploy.approach!.stop)
  expect(p.sample(deploy.start).speed).toBeGreaterThan(2)
  expect(p.sample(deploy.start).speed).toBeLessThanOrEqual(EXTEND_SPEED)
  expect(p.sample(deploy.start + 0.5).speed).toBeGreaterThan(0)
  expect(p.sample(deploy.end).speed).toBe(0)
  expect(p.sample(p.driveStart).speed).toBeGreaterThan(0.7)
  expect(p.settled).toBeLessThan(7)
  m.record(p)
  const launch = launchTime(p)
  expect(launch).toBeLessThan(p.settled)
  // Use a full-field departure for the speed check. A low cube now
  // lands near midfield, with a shorter run-up to its approach.
  const departing = m.auto({ ...p.c, source: 'high' }, endBase(p, launch), departure(p, launch))!
  const join = departing.phases[0]
  expect(join.name).toBe('Retract')
  const end = p.sample(launch),
    dt = 0.00001
  const one = departing.sample(0),
    two = departing.sample(dt)
  for (let i = 0; i < 5; i++) {
    expect(one.q[i]).toBeCloseTo(end.q[i], 7)
    expect((two.q[i] - one.q[i]) / dt).toBeCloseTo((p.sample(launch + dt).q[i] - end.q[i]) / dt, 3)
  }
  // Measure the launch at the same handoff as Auto, while the cone
  // is settling onto the post and the wrist is still outside.
  expect(join.end + launch - p.settled).toBeLessThan(0.35)
  expect(join.speed(join.end)).toBeGreaterThan(0.7)
  expect(departing.sample(0.36).speed).toBeGreaterThan(1)
  expect(departing.sample(1).speed).toBeGreaterThan(3)
  for (let t = 0; t < join.end; t += 0.005) expect(departing.forces(t).usage).toBeLessThanOrEqual(1)
  const toss = m.auto(p.c, endBase(p, launch), departure(p, launch))!
  expect(toss.incoming).toBeDefined()
  expect(toss.sample(0).q).toEqual(end.q)
  expect(toss.sample(join.end).speed).toBeGreaterThan(0.7)
  expect(toss.sample(0.6).speed).toBeGreaterThan(1)
})
test('full field splines keep carrying speed around the dividers with bounded acceleration', () => {
  for (let id = 0; id < 9; id++) {
    // A thrown cube turns around before the second divider. Take the
    // full cable-side crossing to the double shelf for the cube runs.
    const c: Config = {
      ...defaults,
      ...nodeInfo(id),
      ...(id % 3 === 1 && { piece: 'cube', source: 'high', passage: 'bump' }),
    }
    const p = fromBase(c, { x: GRID - BUMPER, z: laneZ(c.section, c.col), yaw: 0 })
    let min = Infinity,
      peak = 0,
      accel = 0
    for (const ph of p.phases.filter((v) => ['Drive', 'To pickup'].includes(v.name))) {
      const dt = 0.005
      for (let t = ph.start + 0.015; t < ph.end; t += dt) {
        const s = p.sample(t)
        const q = s.q,
          a = p.sample(t - dt).q,
          b = p.sample(t + dt).q
        if (q[3] > -9.85 && q[3] < -1) min = Math.min(min, s.speed)
        peak = Math.max(peak, s.speed)
        accel = Math.max(
          accel,
          Math.hypot(b[3] - 2 * q[3] + a[3], b[4] - 2 * q[4] + a[4]) / dt ** 2,
        )
        if (t > ph.start + 0.35 && t < ph.end - 0.15 && s.speed < 0.1)
          throw Error('Interior stop in lane ' + id)
      }
    }
    expect(min).toBeGreaterThan(2.5)
    expect(peak).toBeGreaterThan(4)
    expect(accel).toBeLessThanOrEqual(DRIVE_ACCEL)
  }
})
test('a compatible moving redirect passes through the handoff at speed', () => {
  const p = fromBase(defaults, { x: GRID - BUMPER, z: laneZ(1, 0), yaw: 0 })
  const next = redirect(p, 2, { ...defaults, source: 'high' }, 'cycle')!
  const join = next.phases[0].end
  expect(next.sample(join).speed).toBeGreaterThan(1)
  for (let t = 0; t < join + 0.1; t += 0.01) {
    const s = next.sample(t)
    expect(s.speed).toBeGreaterThan(0.5)
    expect(next.forces(t).usage).toBeLessThanOrEqual(1)
  }
})
