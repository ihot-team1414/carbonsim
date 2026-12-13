import { expect, test } from 'bun:test'
import { trafficRisk } from '../src/avoidance'
import { fromBase, Match } from '../src/match'
import { BUMPER, defaults, GRID, laneZ, minReach, startingBase } from '../src/motion'
import { openingTime } from '../src/opening'
import { checkRoute } from '../src/rejoin'
import { Traffic } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

const chute = startingBase(defaults)
const grid = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }

test('calibration preserves the exact epoch without sampling the replay', () => {
  const at = () => {
    throw Error('Unexpected forecast')
  }
  expect(openingTime(0, at, 80, grid, 127.375)).toBe(127.375)
})

test('Live starts vary within each recording and leave either chassis clear, including red substitutions', () => {
  for (const m of zebraMatches) {
    for (const team of m.teams) {
      const traffic = new Traffic(true, m, team.team)
      const { at } = traffic.replay
      for (const base of [chute, grid]) {
        const seconds = new Set<number>()
        let closest = 1
        for (let seed = 1; seed <= 8; seed++) {
          const time = openingTime(seed, at, m.period, base, traffic.now)
          expect(time).toBe(openingTime(seed, at, m.period, base, traffic.now))
          expect(time).toBeGreaterThanOrEqual(0)
          expect(time + 2.5).toBeLessThanOrEqual(m.period / 2 - 1.8)
          seconds.add(Math.floor(time))
          for (let i = 0; i <= 100; i++) {
            closest = Math.min(closest, trafficRisk(base, at(time + i * 0.025)))
          }
        }
        expect(closest).toBeGreaterThan(0.1)
        expect(seconds.size).toBeGreaterThanOrEqual(4)
      }
    }
  }
})

for (const toss of [false, true]) {
  test(`${toss ? 'Grid toss' : 'Chute cone'} uses the planned departure and one unmodified replay clock`, () => {
    const seed = toss ? 7821 : 1414
    const board = new Match()
    const c = { ...defaults, seed, toss: true }
    const base = toss ? grid : chute
    const raw = toss
      ? fromBase({ ...c, piece: 'cube', section: 1, col: 1, distance: minReach('cube') }, base)
      : board.auto(c, base)!
    let forward = 0
    for (const m of zebraMatches) {
      const traffic = new Traffic(true, m)
      const { at } = traffic.replay
      const sampled = new Set<number>()
      const time = openingTime(
        seed,
        (t) => {
          if (sampled.has(t)) throw Error('Repeated forecast at ' + t)
          sampled.add(t)
          return at(t)
        },
        m.period,
        base,
        traffic.now,
        raw,
      )
      expect(time).toBe(openingTime(seed, at, m.period, base, traffic.now, raw))
      expect(sampled.size).toBeLessThan((m.period + raw.total + 2) * 10)
      if (time + raw.total <= m.period / 2 - 1.8) forward++
      let nearest = 1
      for (let i = 0; i <= 75; i++) {
        const t = i * 0.02
        const { q, yaw } = raw.sample(t)
        const peers = at(time + t)
        nearest = Math.min(
          nearest,
          trafficRisk(base, peers),
          trafficRisk({ x: q[3], z: q[4], yaw }, peers),
        )
      }
      expect(nearest).toBeGreaterThan(0.1)

      traffic.now = time
      const route = traffic.start(raw, 0, toss ? undefined : board)
      const checked = checkRoute(route, traffic.predict, 0, board)
      expect(checked.impacts?.aligned).not.toBe(false)
      expect(Number.isFinite(checked.plan.settled)).toBeTrue()
      expect(checked.plan.flight.scored).toBeTrue()
      const { q } = checked.plan.sample(toss ? 0.8 : 1.8)
      expect(Math.hypot(q[3] - base.x, q[4] - base.z)).toBeGreaterThan(0.25)
      for (const t of [0, 0.47, checked.plan.total, 0.2]) {
        expect(traffic.sample(t)).toEqual(at(time + t))
      }
    }
    expect(forward).toBeGreaterThan(zebraMatches.length / 2)
  }, 15000)
}
