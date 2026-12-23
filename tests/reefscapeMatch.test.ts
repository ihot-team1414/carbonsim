import { expect, test } from 'bun:test'
import { design, inch } from '../src/2025/design'
import { bumperClearance } from '../shared/physics'
import { BRANCHES, CAGE, CAGES, START_LINE } from '../src/2025/field'
import { squareGap } from '../src/2025/pieces'
import { Driver } from '../src/2025/driver'
import { Game2025 } from '../src/2025/game'
import { capture, Recording } from '../src/2025/replay'
import { HORN } from '../src/2025/rules'
import { swept } from '../src/2025/mechanism'

function play(options: ConstructorParameters<typeof Game2025>[0], each?: (g: Game2025) => void) {
  const g = new Game2025(options)
  while (g.phase !== 'done') {
    g.step(1 / 60)
    each?.(g)
  }
  return g
}

test('1414 never breaks G409, G415 or a joint limit', () => {
  for (const seed of [1, 2, 3, 4]) {
    let elevator = 0,
      arm = 0,
      intake = 0
    const g = play({ seed, traffic: seed > 2 }, ({ robot, pieces }) => {
      const mine = pieces.coral.filter((c) => c.state === 'held' && c.holder === 0),
        balls = pieces.algae.filter((a) => a.state === 'held' && a.holder === 0)
      expect(mine.length).toBeLessThanOrEqual(1)
      expect(balls.length).toBeLessThanOrEqual(1)
      expect(robot.reach).toBeLessThanOrEqual(18 * inch)
      const { lift } = robot
      expect(swept(lift.pose)).toBe(false)
      // Three solver steps pass between samples.
      const slack = 1 / 60 + 1e-6
      expect(Math.abs(lift.elevator.v - elevator)).toBeLessThanOrEqual(design.elevator.a * slack)
      expect(Math.abs(lift.arm.v - arm)).toBeLessThanOrEqual(design.arm.a * slack)
      expect(Math.abs(robot.intake.v - intake)).toBeLessThanOrEqual(design.intake.a * slack)
      elevator = lift.elevator.v
      arm = lift.arm.v
      intake = robot.intake.v
    })
    const rules = g.referee.calls.filter((c) => c.name === '1414').map((c) => c.rule)
    expect(rules).not.toContain('G409')
    expect(rules).not.toContain('G415')
  }
}, 60000)

test('robots start apart, on their own line and off the Cages', () => {
  for (const side of ['blue', 'red'] as const) {
    const g = new Game2025({ seed: 1, side })
    const bodies = g.entries
    bodies.forEach((a, i) => {
      expect(Math.abs(a.body.x - START_LINE[a.side])).toBeLessThan(a.body.half)
      for (const cage of CAGES[a.side]) expect(squareGap(a.body, cage)).toBeGreaterThan(CAGE.half)
      for (const b of bodies.slice(i + 1))
        expect(bumperClearance(a.body, b.body, a.body.half, b.body.half)).toBeGreaterThan(0)
    })
  }
})

test('alone, every placement lands and the cycle stays quick', () => {
  const seeds = [1, 2, 3, 4]
  let scored = 0
  for (const seed of seeds) {
    const g = play({ seed, traffic: false })
    const coral = g.actions.filter((a) => a.kind === 'coral')
    expect(coral.filter((a) => !a.made)).toHaveLength(0)
    scored += coral.length
  }
  expect(scored / seeds.length).toBeGreaterThanOrEqual(27)
}, 60000)

test('a seed replays exactly and another seed differs', () => {
  const summary = (g: Game2025) => ({
    actions: g.actions,
    score: [g.tallies.blue.score, g.tallies.red.score],
    x: g.robot.body.x,
    z: g.robot.body.z,
  })
  const a = summary(play({ seed: 9 }))
  expect(summary(play({ seed: 9 }))).toEqual(a)
  expect(summary(play({ seed: 10 }))).not.toEqual(a)
}, 60000)

test('the official score equals the pieces on the field', () => {
  const g = play({ seed: 6 })
  for (const side of ['blue', 'red'] as const) {
    const t = g.tallies[side]
    const seated = g.pieces.coral.filter((c) => c.state === 'scored' && c.side === side)
    const branches = t.count('L2') + t.count('L3') + t.count('L4')
    expect(seated).toHaveLength(branches)
    expect(new Set(seated.map((c) => c.branch)).size).toBe(branches)
    for (const c of seated) {
      const { seat } = BRANCHES[side][c.branch!]
      expect(Math.hypot(c.x - seat.x, c.y - seat.y, c.z - seat.z)).toBeLessThan(1e-6)
    }
    expect(g.pieces.trough[side]).toHaveLength(t.count('L1'))
    expect(g.pieces.algae.filter((a) => a.state === 'net' && a.side === side)).toHaveLength(t.net)
    expect(g.pieces.supply[side]).toBeGreaterThanOrEqual(0)
  }
  // Coral is neither created nor lost: 60 behind each wall and 6 on the marks.
  const { blue, red } = g.pieces.supply
  expect(g.pieces.coral.length + blue + red).toBe(126)
}, 60000)

test('the deep climb finishes before the horn and hangs clear of the carpet', () => {
  for (const side of ['blue', 'red'] as const) {
    let latched = 0
    const g = play({ seed: 12, side, traffic: false }, (g) => {
      if (g.robot.climbing === 'hung' && !latched) latched = g.time
    })
    expect(latched, side).toBeGreaterThan(HORN - 30)
    expect(latched, side).toBeLessThan(HORN)
    expect(g.robot.hang!.clearance).toBeGreaterThan(0)
    expect(g.robot.rise).toBeGreaterThan(0)
    expect(g.tally.barge[0]).toBe('deep')
  }
}, 60000)

test('solo drive scores with the assist and stays idle without input', () => {
  const still = new Game2025({ seed: 2, traffic: false, mode: 'manual' })
  const start = { ...still.robot.body }
  still.step(3)
  expect(Math.hypot(still.robot.body.x - start.x, still.robot.body.z - start.z)).toBeLessThan(0.02)

  const g = new Game2025({ seed: 2, traffic: false, mode: 'manual' })
  const driver = new Driver(g)
  const idle = { vx: 0, vz: 0, omega: 0 }
  while (g.time < 18)
    g.step(
      1 / 60,
      driver.command({
        ...idle,
        goal: 'L4',
        score: g.robot.coralAboard,
        fetch: !g.robot.coralAboard,
      }),
    )
  expect(g.own.L4).toBeGreaterThanOrEqual(2)
}, 30000)

test('a recording seeks to any time without touching the live match', () => {
  const g = new Game2025({ seed: 4 })
  const tape = new Recording(capture(g))
  for (let i = 0; i < 600; i++) {
    g.step(1 / 60)
    tape.record(capture(g))
  }
  const live = g.robot.body.x
  const a = tape.at(3),
    b = tape.at(3.01)
  expect(a.time).toBeCloseTo(3, 6)
  expect(Math.hypot(a.robots[0].x - b.robots[0].x, a.robots[0].z - b.robots[0].z)).toBeLessThan(0.1)
  expect(tape.at(99)).toBe(tape.head)
  expect(g.robot.body.x).toBe(live)
}, 30000)
