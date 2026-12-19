import { expect, test } from 'bun:test'
import { TeamGame, names, side, reflect } from '../src/2023/team/game'
import { idle, bit } from '../src/2023/team/controls'
import { stroke, feedTime } from '../src/2023/team/placement'
import { fk, feedLength, ROLLER_RADIUS } from '../src/2023/kinematics'
import { GRID } from '../src/2023/fieldLayout'

function release(i: number, back = 0, lateral = 0, preset: 'high' | 'mid' | 'hybrid' = 'high') {
  const game = new TeamGame()
  const seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
  const b = game.robots[i]
  const index = Math.floor(i / 3)
  const grid = game.grids[index]
  game.floor = []
  b.x -= back * side(i)
  b.z += lateral * side(i)
  const tick = (n: number) => {
    for (let k = 0; k < n; k++) game.step(1 / 60, seats)
  }
  if (preset !== 'hybrid') {
    seats[i].operator = bit(preset)
    tick(85)
  }
  seats[i].operator = bit('place')
  for (let k = 0; k < 90 && b.held; k++) tick(1)
  expect(b.held).toBeNull()
  seats[i].operator = 0
  const piece = () => game.frame().pieces.find((p) => p.source === undefined)!
  return { game, b, grid, drive: seats[i].driver, tick, piece }
}

test('each preset scores only after settling on the correct row, mirrored across alliances', () => {
  for (const i of [0, 1, 3, 4]) {
    for (const [row, task] of (['high', 'mid', 'hybrid'] as const).entries()) {
      const { grid, b, tick, piece } = release(i, 0, 0, task)
      const id = 9 * row + (i === 0 ? 8 : i === 3 ? 0 : 4)
      const initial = piece()
      expect(grid.scores.size).toBe(0)
      tick(6)
      expect(b.rollerAngle).toBeGreaterThan(0)
      expect(b.rollerAngle! * ROLLER_RADIUS).toBeLessThan(feedLength(initial.piece))
      expect(piece().y).toBeLessThan(initial.y)
      tick(7)
      expect(grid.scores.size).toBe(0)
      expect(b.scoredAt).toBeUndefined()
      expect(b.placed).toEqual([])
      tick(90)
      expect(b.scoredAt).toBeGreaterThan(0)
      expect(b.placed).toEqual([id])
      expect(grid.scores.get(id)?.piece).toBe(initial.piece)
      const landed = structuredClone(piece())
      expect(reflect(landed.x, i)).toBeGreaterThan(GRID)
      tick(5)
      expect(piece()).toEqual(landed)
    }
  }
})

test('a short high cube can catch the lower tray and earn only its three points', () => {
  for (const i of [1, 4]) {
    const { tick, grid, piece, b } = release(i, 0.3)
    tick(100)
    expect(grid.scores.has(4)).toBe(false)
    expect(grid.scores.get(13)?.piece).toBe('cube')
    expect(grid.points).toBe(3)
    expect(b.placed).toEqual([13])
    expect(piece().y).toBeCloseTo(0.523, 2)
    expect(Math.hypot(...piece().orientation!)).toBeCloseTo(1)
  }
})

test('a caught cube keeps its offset on the shelf and a wide shot tumbles past the divider', () => {
  for (const i of [1, 4]) {
    const caught = release(i, 0, -0.09)
    caught.tick(110)
    expect(caught.grid.scores.get(4)?.piece).toBe('cube')
    expect(caught.piece().z * side(i)).toBeLessThan(-0.07)
    const wide = release(i, 0, -0.3)
    wide.tick(175)
    expect(wide.grid.scores.size).toBe(0)
    expect(wide.b.placed).toEqual([])
    expect(wide.b.scoredAt).toBeUndefined()
    expect(wide.piece().y).toBeLessThan(0.1)
  }
})

test('a glancing cone can slide onto the post but the rim can also glance off', () => {
  for (const i of [0, 3]) {
    const caught = release(i, 0, -0.05)
    caught.tick(90)
    expect(caught.grid.scores.size).toBe(1)
    expect(caught.piece().z).toBeCloseTo(caught.b.z + 0.05 * side(i), 2)
    const wide = release(i, 0, -0.13)
    wide.tick(140)
    expect(wide.grid.scores.size).toBe(0)
    expect(wide.b.placed).toEqual([])
    expect(wide.piece().y).toBeLessThan(0.16)
    expect(Math.abs(wide.piece().roll)).toBeGreaterThan(1)
  }
})

test('motion during feed changes the exit pose and the shot, including rotation about the chassis', () => {
  for (const i of [0, 1, 3, 4]) {
    const { tick, b, drive, grid, piece } = release(i)
    const p = piece().piece
    const tip = fk(b.q, p)
    const from = stroke({ ...b, omega: 0 }, tip, p, feedTime)
    const rotating = stroke({ ...b, omega: 1 }, tip, p, feedTime)
    expect(rotating.vz - from.vz).toBeCloseTo(from.pose.x - b.x)
    expect(rotating.vx - from.vx).toBeCloseTo(b.z - from.pose.z)
    drive.right = 1
    const z = piece().z
    tick(12)
    expect(Math.abs(piece().z - z)).toBeGreaterThan(0.09)
    drive.right = 0
    tick(170)
    expect(grid.scores.size).toBe(0)
    expect(Math.abs(piece().z - z)).toBeGreaterThan(0.3)
  }
})
