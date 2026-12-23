import { test, expect } from 'bun:test'
import { Match, departure, endBase, idOf, launchTime } from '../src/2023/match'
import { BUMPER, defaults, GRID, laneZ, plan, startingBase, type Config } from '../src/2023/motion'
import { solve } from '../src/2023/trafficWorker'
import { Traffic } from '../src/2023/traffic'
import { nextDelivery } from '../src/2023/variation'
import { checkRoute, rejoin } from '../src/2023/rejoin'

const start = { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 } as const

for (const piece of ['cube', 'cone'] as const) {
  test('empty drive starts during the ' + piece + ' landing without scoring early', () => {
    const c: Config = {
      ...defaults,
      piece,
      col: piece === 'cube' ? 1 : 2,
      section: 1,
      toss: true,
      seed: 1414,
    }
    const p = plan(c, start)
    const t = launchTime(p)
    const brake = departure(p, t)!
    expect(t).toBeGreaterThan(p.free)
    expect(t).toBeLessThan(p.settled)
    expect(brake.phase.name).toBe('Retract')
    const before = p.sample(t)
    const board = new Match()
    const future = board.projected(p)
    expect(future.scores.has(idOf(c))).toBeTrue()
    expect(board.points).toBe(0)
    const next = future.auto(nextDelivery(c), endBase(p), brake)!
    expect(next.sample(0).q).toEqual(before.q)
    expect(next.sample(0).yaw).toBeCloseTo(before.yaw, 8)
    for (let k = 0; k < 3; k++)
      expect((next.sample(1e-4).q[k] - before.q[k]) / 1e-4).toBeCloseTo(
        (p.sample(t + 1e-4).q[k] - before.q[k]) / 1e-4,
        5,
      )
    expect(next.sample(p.settled - t).speed).toBeGreaterThan(0.15)
    expect(idOf(c)).not.toEqual(idOf(next.c))
    board.record(p)
    expect(board.points).toBe(future.points)
  })
}

test('an early worker handoff reconstructs the remaining stow exactly', () => {
  const tr = new Traffic(true),
    m = new Match()
  const c = { ...defaults, toss: true, seed: 1414 }
  const p = tr.start(m.auto(c, startingBase(c))!, 0, m)
  const time = launchTime(p),
    brake = departure(p, time)!
  const base = endBase(p)
  tr.sample(time)
  m.record(p)
  const result = solve({
    id: 1,
    config: p.c,
    base,
    traffic: true,
    recording: tr.replay.match.match,
    replace: tr.replay.replace,
    epoch: tr.now,
    scores: m.scores,
    retract: brake.phase.end,
  })!
  const same = tr.start(m.auto(nextDelivery(p.c), base, brake)!, 0, m)
  expect(result.config).toEqual(same.c)
  expect(result.total).toBeCloseTo(same.total, 8)
  expect(result.settled).toBeCloseTo(same.settled, 8)
}, 20000)

test('an indefinitely occupied pole sends a held piece to another open target', () => {
  const c = { ...defaults, section: 1, toss: true }
  const p = plan(c, { mode: 'score', x: -6, z: 1.5, yaw: 0 })
  const at = () => [{ x: p.dock[3], z: p.dock[4], yaw: 0, vx: 0, vz: 0 }]
  const m = new Match()
  const blocked = checkRoute(p, at)
  expect(blocked.impacts?.aligned).toBeFalse()
  m.record(blocked.plan)
  expect(m.points).toBe(0)
  const resume = rejoin(blocked.plan, m)
  expect(resume.req.mode).toBe('score')
  expect(idOf(resume.c)).not.toBe(idOf(p.c))
  const last = blocked.plan.sample(blocked.plan.total)
  expect(last.held).toBeTrue()
  for (let j = 0; j < 5; j++) expect(resume.sample(0).q[j]).toBeCloseTo(last.q[j], 6)
  expect(resume.flight.scored).toBeTrue()
}, 15000)
