import { expect, test } from 'bun:test'
import { trafficRisk } from '../src/2023/avoidance'
import { fromBase, idOf, Match } from '../src/2023/match'
import { BUMPER, defaults, GRID, laneZ, minReach, startingBase } from '../src/2023/motion'
import { openingTime } from '../src/2023/opening'
import { checkRoute, retryThrow } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'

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
          closest = Math.min(closest, trafficRisk(base, at(time)))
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
      // Only the spawn needs separation. A subsequent crossing is a
      // driving problem and must not cause a different replay to be drawn.
      expect(trafficRisk(base, at(time))).toBeGreaterThan(0.1)
      expect([...sampled].at(-1)).toBe(time)
      traffic.now = time
      const route = traffic.start(raw, 0, toss ? undefined : board)
      let checked = checkRoute(route, traffic.world())
      let epoch = time
      // An early pass can meet a crossing robot well before 1414 gets
      // there. A second pass must use this same field and running clock.
      for (let tries = 0; checked.plan.lostThrow && tries < 4; tries++) {
        const miss = checked.plan
        expect(miss.free).toBe(Infinity)
        expect(miss.sample(miss.total).held).toBeFalse()
        expect(miss.flight.scored).toBeFalse()
        expect(checked.impacts?.aligned).not.toBe(false)
        expect(traffic.sample(miss.total)).toEqual(at(epoch + miss.total))
        epoch += miss.total
        const history = miss.historyAt?.(miss.total)
        const next = traffic.start(retryThrow(miss), 0, undefined, true, history?.camera)
        expect(next.c.source).toBe('low')
        expect(next.incoming).toBeDefined()
        expect(idOf(next.c)).toBe(idOf(raw.c))
        expect(next.c.seed).toBe(seed)
        expect(traffic.timeAt(0)).toBe(epoch)
        checked = checkRoute(next, traffic.world(), 0, true, undefined, history)
      }
      expect(checked.impacts?.aligned).not.toBe(false)
      expect(Number.isFinite(checked.plan.settled)).toBeTrue()
      expect(checked.plan.flight.scored).toBeTrue()
      const { q } = checked.plan.sample(
        checked.plan.driveStart + (checked.plan.deploy - checked.plan.driveStart) / 2,
      )
      expect(Math.hypot(q[3] - base.x, q[4] - base.z)).toBeGreaterThan(0.25)
      for (const t of [0, 0.47, checked.plan.total, 0.2]) {
        expect(traffic.sample(t)).toEqual(at(epoch + t))
      }
    }
    expect(forward).toBeGreaterThan(zebraMatches.length / 2)
  }, 30000)
}
