import { expect, test } from 'bun:test'
import { clearance, trafficRisk } from '../src/avoidance'
import { departure, endBase, idOf, Match } from '../src/match'
import { defaults, startingBase } from '../src/motion'
import { Traffic, pathGap } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

test('changing the recording retains the drive up to the cursor', () => {
  const match = new Match()
  const traffic = new Traffic(true)
  const raw = match.auto(defaults, startingBase(defaults))!
  const first = traffic.start(raw, 0, match)
  const cursor = first.driveStart + 1.15
  const next = new Traffic(true, zebraMatches[1]).start(first, cursor, match)
  expect(next.c).toEqual(first.c)
  for (let t = 0; t <= cursor; t += 0.01) {
    const a = first.sample(t)
    const b = next.sample(t)
    expect([b.q, b.yaw, b.speed]).toEqual([a.q, a.yaw, a.speed])
  }
  expect(next.sample(cursor).q).toEqual(first.sample(cursor).q)
})

test('Auto clears fixed traffic at pace and finishes every open node', () => {
  const match = new Match()
  const traffic = new Traffic(true)
  const epoch = traffic.now
  let raw = match.auto(defaults, startingBase(defaults))!
  let redirected = false
  let worst = 1
  let peak = 0
  for (let lap = 0; lap < 27; lap++) {
    const p = traffic.start(raw, 0, match)
    expect(p.c.source).toBe(defaults.source)
    expect(match.scores.has(idOf(p.c))).toBeFalse()
    expect(pathGap(p, traffic.replay.at, traffic.now).min).toBeGreaterThanOrEqual(0.015)
    if (idOf(p.c) !== idOf(raw.c) || p.c.piece !== raw.c.piece) redirected = true
    if (!lap) {
      const index = traffic.replay.teams.findIndex((team) => team.team === 3655)
      let closest = 1
      for (let t = 0; t < raw.settled; t += 0.01) {
        const { q, yaw } = raw.sample(t)
        closest = Math.min(closest, clearance({ x: q[3], z: q[4], yaw }, traffic.predict(t)[index]))
      }
      expect(closest).toBeLessThan(0)
      expect(Math.abs(p.phases.find((s) => s.name === 'Drive')!.avoidance!.bend)).toBeGreaterThan(
        0.4,
      )
    }
    for (let t = 0; t < p.settled; t += 0.005) {
      const { q, yaw } = p.sample(t)
      worst = Math.min(worst, trafficRisk({ x: q[3], z: q[4], yaw }, traffic.predict(t)))
      peak = Math.max(peak, p.forces(t).usage)
    }
    traffic.sample(p.settled)
    match.record(p)
    if (lap === 2) expect(match.points).toBe(20)
    if (lap < 26) raw = match.auto(p.c, endBase(p), departure(p, p.settled))!
  }
  expect(redirected).toBeTrue()
  expect(worst).toBeGreaterThan(0)
  expect(peak).toBeLessThanOrEqual(1)
  expect(match.points).toBe(135)
  expect(traffic.now - epoch).toBeLessThan(365)
}, 90000)
