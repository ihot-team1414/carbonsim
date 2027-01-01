import { test, expect } from 'bun:test'
import { checkSeason, MatchSession, neutral, type Season } from '../shared/game'
import { seasons } from '../src/bench/seasons'
import { robots } from '../src/bench/robots'
import directory from '../shared/ui/seasons.json'

test('every match has one directory entry and the bench uses the exact driver design', () => {
  const expected = directory.filter((s) => ![2023, 2024].includes(s.year))
  expect(new Set(directory.map((s) => s.year)).size).toBe(directory.length)
  expect(seasons.map(({ year, name }) => ({ year, name }))).toEqual(
    expected.map(({ year, name }) => ({ year, name })),
  )
  for (const { robot, year } of seasons) {
    const bench = robots.get(robot.id)
    expect(bench?.spec, robot.id).toBe(robot)
    if (robot.mesh) {
      const entry = expected.find((s) => s.year === year) as { models?: string[] }
      expect(entry.models, robot.name).toContain(robot.mesh)
      expect(bench?.look).toBe('mesh')
    }
  }
})

for (const season of seasons) {
  test(
    season.year +
      ' registers a complete field, roster and pose set, with replay independent of the match',
    () => {
      expect(checkSeason(season)).toEqual([])
      const session = new MatchSession(season, { auto: false, seed: 0 })
      try {
        const initial = session.frame()
        expect(initial.robots.length).toBe(6)
        expect(initial.pieces.length).toBeGreaterThan(0)
        expect(initial.time).toBe(0)
        session.advance(Math.round(0.5 / session.dt), neutral)
        const frame = session.frame()
        const digest = session.match.simulation.world.hash()
        expect(frame.time).toBeCloseTo(0.5, 8)
        expect(session.frame(0)).toEqual(initial)
        const replay = session.frame(0.25)
        expect(replay.robots.length).toBe(6)
        for (const piece of replay.pieces) expect(piece.position.every(Number.isFinite)).toBe(true)
        expect(session.match.simulation.world.hash()).toBe(digest)
        expect(session.frame()).toEqual(frame)
      } finally {
        session.dispose()
      }
    },
    15000,
  )
}

test('a live score cannot rewrite the past, and the clock stops after sensor assessment', () => {
  const real = seasons[0]
  const season: Season = {
    ...real,
    autoSeconds: 0,
    duration: 0.25,
    assessmentSeconds: 0.05,
    create(options) {
      const match = real.create(options)
      const score = match.score()
      return {
        simulation: match.simulation,
        sides: match.sides,
        step(input) {
          match.step(input)
          score.blue++
        },
        score: () => score,
        dispose: () => match.dispose(),
      }
    },
  }
  const s = new MatchSession(season, { auto: true, seed: 1 })
  try {
    const before = s.frame()
    s.advance(400, neutral)
    expect(s.done).toBe(true)
    expect(s.frame().time).toBeCloseTo(0.25, 8)
    expect(s.frame().score.blue).toBe(before.score.blue + Math.round(0.25 / s.dt))
    expect(s.frame(0)).toEqual(before)
    expect(s.frame(0.2).remaining).toBe(0)
    expect(s.frame(0.1).remaining).toBeCloseTo(0.1, 6)
    expect(s.frame(-100)).toEqual(before)
    expect(s.frame(400)).toEqual(s.frame())
    expect(() => s.frame(NaN)).toThrow()
  } finally {
    s.dispose()
  }
})

test('a renderer may reuse or annotate its live frame without touching the simulation', () => {
  const s = new MatchSession(seasons[0], { auto: false, seed: 19 })
  try {
    s.advance(3, neutral)
    const live = s.frame()
    const before = structuredClone(live)
    // Simulate a consumer doing in-place coordinate conversions.
    Object.assign(live.pieces[0].position, { 0: 240 })
    Object.assign(live.pieces[0].rotation, { 2: 0.99 })
    Object.assign(live.robots[0].links.base.position, { 1: 417 })
    Object.assign(live.robots[0].links.base.rotation, { 0: 0.79 })
    live.robots[0].joints[0] = 520
    live.robots[0].treads[0] = 90
    live.score.blue = 4444
    expect(s.frame()).toEqual(before)
  } finally {
    s.dispose()
  }
})

test('multi-tick advances issue a pose once and reject a mismatched season clock', () => {
  const real = seasons[0]
  const commands: (string | undefined)[] = []
  let ticks = 1
  const season: Season = {
    ...real,
    create(options) {
      const match = real.create(options)
      return {
        simulation: match.simulation,
        sides: match.sides,
        score: () => match.score(),
        dispose: () => match.dispose(),
        step(input) {
          commands.push(input.pose)
          for (let i = 0; i < ticks; i++) match.step(input)
        },
      }
    },
  }
  const s = new MatchSession(season, { auto: false, seed: 77 })
  try {
    const input = { ...neutral, pose: real.poses[0] }
    s.advance(3, input)
    expect(commands).toEqual([input.pose, undefined, undefined])
    expect(() => s.advance(1, { ...input, omega: NaN })).toThrow(/finite/i)
    expect(() => s.advance(1, { ...input, pose: 'missing' })).toThrow(/pose/i)
    expect(commands.length).toBe(3)
    ticks = 2
    expect(() => s.advance(1, neutral)).toThrow(/tick/i)
  } finally {
    s.dispose()
  }
})

test('a season rejects nonexistent visual materials, broken fixtures and sub-tick handoffs', () => {
  const real = seasons[0]
  const piece = Object.values(real.pieces)[0]
  const invalid: Season = {
    ...real,
    autoSeconds: 1 / 370,
    accent: -1,
    pieces: { ...real.pieces, extra: { ...piece, material: 'unknown' as typeof piece.material } },
    field: {
      ...real.field,
      details: [{ fixture: 'missing', shape: { type: 'ball', radius: -1 } }],
    },
  }
  const issues = checkSeason(invalid).join(' ')
  expect(issues).toMatch(/unknown.*material/i)
  expect(issues).toMatch(/unknown fixture/i)
  expect(issues).toMatch(/radius/i)
  expect(issues).toMatch(/tick/i)
  expect(issues).toMatch(/accent/i)
})
