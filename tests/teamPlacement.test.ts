import { expect, test } from 'bun:test'
import { reflect } from '../src/2023/team/game'
import { bit } from '../src/2023/team/controls'
import { gridGoal } from '../src/2023/team/alignment'
import { GRID } from '../src/2023/fieldLayout'
import { inNode } from '../src/2023/gridPoints'
import { carbon } from '../src/2023/pieces/carbon'
import { crewed, short } from './teamSetup'

type Row = 'high' | 'mid' | 'hybrid'
/** Raise the preload at its own node, off by a little, and let go, perhaps while
 *  sliding along the grid. */
function release(i: number, preset: Row = 'high', back = 0, aside = 0, right = 0) {
  const { game, seats, tick } = crewed()
  const b = game.robots[i]
  const row = ['high', 'mid', 'hybrid'].indexOf(preset)
  const id = 9 * row + [8, 4, 0, 0, 4, 8][i]
  const piece = b.held!
  game.place(i, short(gridGoal(i, id, piece, carbon)!, back, aside), piece)
  const item = game.world.robots[i].held[0].id
  if (preset !== 'hybrid') {
    seats[i].operator = bit(preset)
    tick(110)
  }
  seats[i].driver!.right = right
  // The wheels turn sideways before it moves.
  if (right) tick(22)
  seats[i].operator = bit('place')
  for (let k = 0; k < 120 && b.held; k++) tick(1)
  expect(b.held).toBeNull()
  seats[i].operator = 0
  const grid = game.grids[Math.floor(i / 3)]
  const where = () => game.frame().pieces.find((p) => p.id === item)!
  return { game, b, grid, id, item, piece, drive: seats[i].driver!, tick, where }
}

test('each preset scores the piece itself once it has settled, mirrored across alliances', () => {
  for (const i of [0, 1, 3, 4]) {
    for (const row of ['high', 'mid', 'hybrid'] as const) {
      const { game, grid, b, id, item, piece, tick, drive, where } = release(i, row)
      const from = where()
      expect(grid.scores.size).toBe(0)
      tick(8)
      // The wheels are turning and the piece is on its way, but nothing counts.
      expect(where().at).not.toEqual(from.at)
      expect(b.rollerAngle).toBeDefined()
      expect(b.scoredAt).toBeUndefined()
      expect(b.placed).toEqual([])
      // It counts once the robot is off it.
      tick(50)
      drive.forward = 0.3
      tick(40)
      drive.forward = 0
      tick(150)
      expect(grid.scores.get(id), `${row} ${piece} by ${i}`).toBe(piece)
      expect(b.placed).toEqual([id])
      expect(b.scoredAt).toBeGreaterThan(0)
      // The same body as at kickoff lies in the node, at rest.
      expect(game.plays.at(-1)).toMatchObject({ item, node: id, robot: i, piece })
      const landed = where()
      expect(reflect(landed.at[0], i)).toBeGreaterThan(GRID)
      tick(5)
      expect(where().at).toEqual(landed.at)
    }
  }
}, 180000)

test('a wide shot misses its row, and earns only what the piece falls into', () => {
  for (const i of [0, 1, 3, 4]) {
    // The outer nodes have a wall on their other side.
    const { game, b, grid, id, item, tick, where } = release(i, 'high', 0, i % 3 ? 0.26 : -0.2)
    // One may come to rest on the robot, and the hand may wait for room to fold.
    tick(480)
    expect(grid.scores.has(id)).toBe(false)
    expect(game.world.get(item)).toBeDefined()
    expect(where().by).toBeUndefined()
    // It can still drop into the bottom row, and that counts.
    if (grid.scores.size) {
      expect(b.placed.every((node) => node > 8)).toBe(true)
      expect(grid.points).toBeLessThan(5)
    } else {
      expect(b.status).toBe('Missed')
      expect(b.scoredAt).toBeUndefined()
    }
  }
}, 90000)

test('a cube comes to rest where it rolls, not on the middle of its shelf', () => {
  for (const i of [1, 4]) {
    const rests = [0.06, -0.05].map((aside) => {
      const { grid, b, tick, where } = release(i, 'high', 0, aside)
      expect(Math.abs(b.z - where().at[2])).toBeLessThan(0.06)
      tick(260)
      expect(grid.scores.get(4)).toBe('cube')
      return where().at[2]
    })
    for (const z of rests) expect(Math.abs(z)).toBeLessThan(0.15)
    expect(Math.abs(rests[0] - rests[1])).toBeGreaterThan(0.01)
  }
})

test('letting go while sliding along the grid changes where the piece goes', () => {
  for (const i of [0, 1, 3, 4]) {
    const [still, moving] = [0, 1].map((right) => {
      const { tick, drive, where } = release(i, 'high', 0, 0, right)
      tick(14)
      drive.right = 0
      tick(200)
      return where().at
    })
    // A cone misses. The sides of a shelf turn a sliding cube back toward the middle.
    const shift = Math.hypot(...still.map((v, k) => v - moving[k]))
    expect(shift).toBeGreaterThan(i % 3 ? 0.02 : 0.15)
  }
}, 90000)

test('a scored piece can be knocked off, and the score, links and board follow', () => {
  const { game, b, grid, id, item, tick, where } = release(1, 'high')
  tick(240)
  expect(grid.points).toBe(5)
  const at = where().at
  // A cone comes back at it from the wall, hard enough to lift it over the lip.
  for (let k = 0; k < 6 && grid.scores.has(id); k++) {
    game.world.add('cone', {
      position: [at[0] + 0.25, at[1], at[2] + 0.02 * k],
      velocity: [-12, 3, 0],
    })
    // It never counts for a node it has left, not even for a tick. The archive
    // refuses a recording that shows one.
    for (let t = 0; t < 120; t++) {
      tick(1)
      const { at, turn } = where()
      if (grid.scores.has(id)) expect(inNode(0, id, 'cube', at, turn)).toBe(true)
    }
  }
  expect(grid.scores.has(id)).toBe(false)
  expect(game.losses.at(-1)).toMatchObject({ side: 0, node: id, item })
  // It may still drop into a lower node, but this one is empty again.
  expect(b.placed).not.toContain(id)
  const frame = game.frame()
  expect(frame.coach[0].board[id]).toBeNull()
  expect(frame.scores[0]).toBe(grid.points)
  expect(game.world.get(item)).toBeDefined()
}, 90000)
