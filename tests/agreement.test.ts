import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { gridAgreement, priorGridVisits } from '../src/2023/agreement'
import { FIELD_MAX_X, FIELD_MAX_Z, FIELD_MIN_X, FIELD_MIN_Z, GRID } from '../src/2023/fieldLayout'
import { STEP } from '../src/2023/kinematics'
import { zebraMatches } from '../src/2023/zebra'
import { zebraData } from '../src/2023/zebraData'

const matchKey = (sf: number) => `2023cmptx_sf${sf}m1`

test('all 48 plans work with every tape and every other roster hidden', () => {
  const packed = zebraData.slice()
  const replays = zebraMatches.slice()
  const hidden = <T extends { match: string }>(row: T, selected: string) =>
    new Proxy(row, {
      get(target, key) {
        if (key === 'match' || (key === 'teams' && target.match === selected))
          return Reflect.get(target, key)
        throw Error(`Pre-match read of ${target.match}.${String(key)}`)
      },
    })
  for (const { match, teams } of packed) {
    const plans = []
    try {
      // Even a single read of a pose, control point or clock fails. Do this
      // before the normal calls so a cache cannot supply the expected answer.
      for (let i = 0; i < packed.length; i++) {
        zebraData[i] = hidden(packed[i], match)
        zebraMatches[i] = hidden(replays[i], match)
      }
      for (const { team } of teams) plans.push(gridAgreement(match, team))
    } finally {
      zebraData.splice(0, packed.length, ...packed)
      zebraMatches.splice(0, replays.length, ...replays)
    }
    expect(plans).toEqual(teams.map(({ team }) => gridAgreement(match, team)))
  }
})

test('each team owns one whole section on either end, unchanged across all three rows', () => {
  let cases = 0
  for (const { match, teams } of zebraData) {
    for (const slot of teams) {
      const plan = gridAgreement(match, slot.team)
      expect(Object.isFrozen(plan)).toBeTrue()
      expect(Reflect.set(plan, 0, 0)).toBeFalse()
      expect(plan).toHaveLength(9)
      const owners = teams
        .filter((t) => t.alliance === slot.alliance)
        .map(({ team }) => (team === slot.team ? 1414 : team))
      expect(new Set(plan)).toEqual(new Set(owners))
      for (const owner of owners) {
        const columns = plan.flatMap((team, i) => (team === owner ? [i] : []))
        expect(columns).toHaveLength(3)
        expect(columns[2] - columns[0]).toBe(2)
        expect(columns.map((col) => col % 3)).toEqual([0, 1, 2])
      }
      cases++
    }
  }
  expect(cases).toBe(48)
  expect(() => gridAgreement(matchKey(7), 2075)).toThrow('Unknown recording')
  expect(() => gridAgreement(matchKey(4), 4607)).toThrow('Team is not in the selected match')
})

test('swapping both alliance colors and field ends preserves physical columns for all 48 slots', () => {
  for (const row of zebraData) {
    const original = row.teams
    const plans = original.map(({ team }) => gridAgreement(row.match, team))
    try {
      row.teams = [...original.slice(3), ...original.slice(0, 3)].map(({ team, alliance }) => ({
        team,
        alliance: alliance === 'blue' ? 'red' : 'blue',
      }))
      for (const [i, { team }] of original.entries()) {
        expect(gridAgreement(row.match, team)).toEqual(plans[i])
      }
    } finally {
      row.teams = original
    }
  }
})

test('SF4 starts cold despite SF6 being first on disk, partial histories break ties in SF6', () => {
  expect(priorGridVisits(matchKey(4), 973)).toEqual([0, 0, 0])
  expect(gridAgreement(matchKey(4), 2075)).toEqual([
    1414, 1414, 1414, 973, 973, 973, 9312, 9312, 9312,
  ])
  expect(priorGridVisits(matchKey(6), 973)).toEqual([2, 6, 0])
  expect(priorGridVisits(matchKey(6), 4607)).toEqual([0, 0, 0])
  expect(priorGridVisits(matchKey(6), 2075)).toEqual([0, 3, 7])
  expect(gridAgreement(matchKey(6), 2075)).toEqual([
    4607, 4607, 4607, 973, 973, 973, 1414, 1414, 1414,
  ])
})

test('SF12 respects earlier visits and red substitutions leave physical Z unchanged', () => {
  expect(priorGridVisits(matchKey(12), 973)).toEqual([10, 14, 1])
  expect(priorGridVisits(matchKey(12), 4607)).toEqual([11, 1, 0])
  expect(gridAgreement(matchKey(12), 2075)).toEqual([
    4607, 4607, 4607, 973, 973, 973, 1414, 1414, 1414,
  ])
  // 870 was red in SF4 and SF10, blue in SF8. All three favor the same end.
  expect(priorGridVisits(matchKey(12), 870)).toEqual([16, 6, 0])
  expect(gridAgreement(matchKey(12), 125)).toEqual([
    870, 870, 870, 1414, 1414, 1414, 5460, 5460, 5460,
  ])
})

test('partner visit coverage is optimal among disjoint sections, with fair ties', () => {
  let covered = 0,
    naive = 0,
    total = 0,
    better = 0
  for (const { match, teams } of zebraData) {
    for (const slot of teams) {
      const plan = gridAgreement(match, slot.team)
      const roster = teams.filter((t) => t.alliance === slot.alliance)
      const [a, b] = roster.filter((t) => t !== slot)
      const left = priorGridVisits(match, a.team)
      const right = priorGridVisits(match, b.team)
      const x = left[plan.indexOf(a.team) / 3],
        y = right[plan.indexOf(b.team) / 3]
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          if (i === j) continue
          const possible = left[i] + right[j]
          expect(x + y).toBeGreaterThanOrEqual(possible)
          if (x + y === possible)
            expect(Math.min(x, y)).toBeGreaterThanOrEqual(Math.min(left[i], right[j]))
        }
      }
      const baseline = left[roster.indexOf(a)] + right[roster.indexOf(b)]
      if (x + y > baseline) better++
      covered += x + y
      naive += baseline
      total += [...left, ...right].reduce((sum, count) => sum + count, 0)
    }
  }
  // Each substitution is evaluated separately, so a prior visit can recur.
  expect({ covered, naive, total, better }).toEqual({
    covered: 617,
    naive: 380,
    total: 966,
    better: 20,
  })
})

// Offline reproduction from the public 10 Hz Zebra tags cached by
// python3 tools/analyzeMatches.py. No test downloads data.
type Tag = { team_key: string; xs: (number | null)[]; ys: (number | null)[] }
type Point = { t: number; d: number; z: number }
function gridStops(times: number[], tag: Tag, red: boolean) {
  const counts = [0, 0, 0]
  const window: Point[] = []
  let previous: Point | undefined
  let away = false
  for (const [i, t] of times.entries()) {
    const x = tag.xs[i],
      y = tag.ys[i]
    if (t < 18 || t > 150 || x == null || y == null) continue
    // Zebra X starts at the red wall. Y increases toward the cable lane.
    const d = red ? x * 0.3048 : FIELD_MAX_X - FIELD_MIN_X - x * 0.3048
    const z = FIELD_MAX_Z - y * 0.3048
    if (d < 0 || d > FIELD_MAX_X - FIELD_MIN_X || z < FIELD_MIN_Z || z > FIELD_MAX_Z) continue
    if (
      previous &&
      (Math.abs(t - previous.t - 0.1) > 0.001 || Math.hypot(d - previous.d, z - previous.z) > 0.68)
    ) {
      away = false
      window.length = 0
    }
    previous = { t, d, z }
    // Require another trip away from the grid before counting a second stop.
    if (d >= 4) away = true
    if (!away || d > FIELD_MAX_X - GRID + 0.96 || Math.abs(z) > 4.5 * STEP) {
      window.length = 0
      continue
    }
    window.push(previous)
    if (window.length > 6) window.shift()
    if (window.length < 6) continue
    // Six consecutive samples span 0.5 s. Reject a strafe or driven pass.
    if (window.some((a) => window.some((b) => Math.hypot(a.d - b.d, a.z - b.z) > 0.15))) continue
    const lateral = window.map((p) => p.z).sort((a, b) => a - b)
    const medianZ = (lateral[2] + lateral[3]) / 2
    counts[medianZ < -1.5 * STEP ? 0 : medianZ < 1.5 * STEP ? 1 : 2]++
    away = false
  }
  return counts
}

test('one trip can yield one stop on its own end, even across a long pause', () => {
  const distances = [4.2, 3.7, 3.2, 2.7, ...Array<number>(20).fill(2.2)]
  const times = distances.map((_, i) => 18 + i / 10)
  for (const red of [true, false]) {
    const tag: Tag = {
      team_key: 'frc1234',
      xs: distances.map((d) => (red ? d : FIELD_MAX_X - FIELD_MIN_X - d) / 0.3048),
      ys: distances.map(() => (FIELD_MAX_Z + 3 * STEP) / 0.3048),
    }
    expect(gridStops(times, tag, red)).toEqual([1, 0, 0])
    expect(gridStops(times, tag, !red)).toEqual([0, 0, 0])
    expect(gridStops(times.slice(0, 9), tag, red)).toEqual([0, 0, 0])
    tag.xs[8] = null
    expect(gridStops(times, tag, red)).toEqual([0, 0, 0])
  }
})

const pages = Array.from(
  { length: 13 },
  (_, i) => new URL(`../output/matches/sf${i + 1}m1.html`, import.meta.url),
)
test.skipIf(!pages.every((page) => existsSync(page)))(
  'scouting matches each earlier prefix, then predicts held-out grid sections by partner history',
  () => {
    const history = new Map<number, number[]>()
    const coverage = Array.from({ length: 3 }, () => ({ slots: 0, covered: 0, naive: 0, total: 0 }))
    let distinct = 0
    for (const [i, page] of pages.entries()) {
      const match = matchKey(i + 1)
      const replay = zebraData.find((m) => m.match === match)
      // Compare each prefix before adding the current page to the history.
      for (const { team } of replay?.teams ?? []) {
        if (!history.has(team)) history.set(team, [0, 0, 0])
      }
      for (const [team, counts] of history) expect(priorGridVisits(match, team)).toEqual(counts)
      // Freeze the plan and count partners with a previous grid visit before
      // opening the selected page. A cold start has no such partners.
      const plans = replay?.teams.map((slot) => {
        const roster = replay.teams.filter((t) => t.alliance === slot.alliance)
        const seen = roster.filter((t) => t !== slot && history.get(t.team)?.some(Boolean)).length
        coverage[seen].slots++
        return { owners: gridAgreement(match, slot.team), roster, seen }
      })
      const raw = readFileSync(page, 'utf8').match(/data-zebramotionworks="([^"]+)"/)?.[1]
      if (!raw) {
        expect([1, 3]).toContain(i + 1)
        continue
      }
      const data: { key: string; times: number[]; alliances: Record<string, Tag[]> } = JSON.parse(
        raw.replace(/&#34;|&quot;/g, '"'),
      )
      expect(data.key).toBe(match)
      for (const color of ['blue', 'red']) {
        for (const tag of data.alliances[color]) {
          const team = Number(tag.team_key.slice(3))
          const visits = gridStops(data.times, tag, color === 'red')
          const prior = history.get(team) ?? [0, 0, 0]
          history.set(
            team,
            prior.map((n, j) => n + visits[j]),
          )
          // Only selected matches contribute held-out visits.
          if (!plans) continue
          distinct += visits[0] + visits[1] + visits[2]
          for (const { owners, roster, seen } of plans) {
            if (!owners.includes(team)) continue
            coverage[seen].covered += visits[owners.indexOf(team) / 3]
            coverage[seen].naive += visits[roster.findIndex((t) => t.team === team)]
            coverage[seen].total += visits[0] + visits[1] + visits[2]
          }
        }
      }
    }
    // Each physical visit is eligible in the two substitutions that leave
    // its team on the field as 1414's partner.
    expect(distinct).toBe(366)
    expect(coverage.reduce((n, row) => n + row.total, 0)).toBe(2 * distinct)
    expect(coverage).toEqual([
      { slots: 15, covered: 128, naive: 128, total: 224 }, // neither partner scouted
      { slots: 8, covered: 63, naive: 31, total: 113 }, // one
      { slots: 25, covered: 265, naive: 157, total: 395 }, // both
    ])
  },
)
