import { expect, test } from 'bun:test'
import { FIELD_CENTER_X } from '../src/2023/fieldLayout'
import { BUMPER, extent } from '../src/2023/kinematics'
import { fieldClear } from '../src/2023/navigation'
import { zebraMatches, zebraPeriod, zebraPose, zebraSource, zebraTeams } from '../src/2023/zebra'
import { zebraData, zebraHz } from '../src/2023/zebraData'

test('the original replay omits only blue 2075 from Einstein playoff 6', () => {
  expect(zebraSource).toEqual({
    match: '2023cmptx_sf6m1',
    url: 'https://www.thebluealliance.com/match/2023cmptx_sf6m1',
    start: 52.8,
    end: 94,
  })
  expect(zebraTeams).toEqual([
    { team: 973, alliance: 'blue' },
    { team: 4607, alliance: 'blue' },
    { team: 5419, alliance: 'red' },
    { team: 3655, alliance: 'red' },
    { team: 6672, alliance: 'red' },
  ])
  const original = zebraMatches[0]
  expect(original.teams).toEqual([{ team: 2075, alliance: 'blue' }, ...zebraTeams])
  expect(zebraPeriod).toBe(original.period)
  for (const [i] of zebraTeams.entries()) {
    for (const t of [0, 13.7, 52.5]) expect(zebraPose(i, t)).toEqual(original.pose(i + 1, t))
  }
  // At 54.6 s blue 4607 is in the cable lane by the blue grid. Red 5419
  // has just left the opposite grid. Catch either field axis being mirrored.
  const blue = zebraPose(1, 0),
    red = zebraPose(2, 0)
  expect(blue.x).toBeGreaterThan(-2)
  expect(blue.z).toBeLessThan(-1.9)
  expect(red.x).toBeLessThan(-11)
  expect(red.z).toBeLessThan(-1.4)
  // 973 still crosses the blue grid lane formerly reserved for the player.
  const crossing = zebraPose(0, 17.6)
  expect(crossing.x).toBeGreaterThan(0.5)
  expect(crossing.z).toBeGreaterThan(0.5)
})

test('each complete Einstein playoff has six synchronized teleop tracks', () => {
  expect(zebraMatches.map((m) => m.match)).toEqual(
    [6, 4, 5, 8, 9, 10, 12, 13].map((n) => `2023cmptx_sf${n}m1`),
  )
  for (const [index, m] of zebraMatches.entries()) {
    expect(m.url).toBe(`https://www.thebluealliance.com/match/${m.match}`)
    expect(m.teams.map((bot) => bot.alliance)).toEqual([
      'blue',
      'blue',
      'blue',
      'red',
      'red',
      'red',
    ])
    expect(new Set(m.teams.map((bot) => bot.team)).size).toBe(6)
    expect(m.start).toBeGreaterThan(15)
    expect(m.end).toBeLessThan(135)
    expect(m.end - m.start).toBeGreaterThanOrEqual(40)
    expect(m.period).toBeCloseTo(2 * (m.end - m.start))
    const rows = zebraData[index].controls
    expect(rows).toHaveLength(6)
    for (const row of rows) expect(row).toHaveLength(Math.round((m.period * zebraHz) / 2 + 1) * 3)
  }
})

for (const { match, teams, pose, period } of zebraMatches) {
  test(`${match} loops smoothly, including reverse travel and negative seeks`, () => {
    const dt = 0.0001
    for (let i = 0; i < teams.length; i++) {
      for (const t of [-1.8, 0, period / 2 - 1.8, period, 123.456]) {
        const a = pose(i, t),
          b = pose(i, t + period)
        for (const key of ['x', 'z', 'yaw', 'vx', 'vz'] as const)
          expect(a[key]).toBeCloseTo(b[key], 9)
      }
      for (const t of [-1.8, period / 2 - 1.8]) {
        const p = pose(i, t)
        expect(Math.hypot(p.vx, p.vz)).toBeLessThan(1e-9)
      }
      // Sample both knot times and fractional ticks on both sides of the loop.
      for (let j = 0; j < period * 10; j++) {
        const t = j / 10
        const a = pose(i, t - dt),
          p = pose(i, t),
          b = pose(i, t + dt)
        expect((b.x - a.x) / (2 * dt)).toBeCloseTo(p.vx, 5)
        expect((b.z - a.z) / (2 * dt)).toBeCloseTo(p.vz, 5)
        expect(Math.hypot(b.vx - a.vx, b.vz - a.vz) / (2 * dt)).toBeLessThan(5.7)
        expect(Math.abs(b.yaw - a.yaw) / (2 * dt)).toBeLessThan(3)
      }
    }
  })

  test(`${match} keeps all six bumpers clear of fixtures and each other`, () => {
    const dt = 0.002
    const crossings = teams.map(() => 0)
    const peak = teams.map(() => 0)
    let previous = teams.map((_, i) => pose(i, -1.8))
    for (let step = 0; step <= period / 2 / dt; step++) {
      const t = step * dt - 1.8
      const frame = teams.map((_, i) => pose(i, t))
      for (const [i, p] of frame.entries()) {
        const r = extent(p.yaw)
        if (!fieldClear(p.x, p.z, r + 0.01))
          throw Error(`Field contact by ${teams[i].team} at ${t}`)
        for (let j = 0; j < i; j++) {
          if (Math.hypot(p.x - frame[j].x, p.z - frame[j].z) < 2 * Math.SQRT2 * BUMPER)
            throw Error(`Overlapping bumper circles at ${t}`)
        }
        const wasOnRed = previous[i].x < FIELD_CENTER_X
        const onRed = p.x < FIELD_CENTER_X
        if (wasOnRed !== onRed) crossings[i]++
        peak[i] = Math.max(peak[i], Math.hypot(p.vx, p.vz))
      }
      previous = frame
    }
    // Some teams defend midfield. The original five all run full cycles.
    const original = match === zebraSource.match
    expect(Math.min(...crossings)).toBeGreaterThanOrEqual(original ? 4 : 2)
    expect(Math.min(...peak)).toBeGreaterThan(original ? 3.8 : 2.5)
    expect(Math.max(...peak)).toBeLessThan(5)
  })
}
