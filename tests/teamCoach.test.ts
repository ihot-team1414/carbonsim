import { expect, test } from 'bun:test'
import { nodeInfo } from '../src/match'
import { defaults, matches } from '../src/motion'
import { column, nodeZ } from '../src/team/coach'
import { cue } from '../src/team/coachView'
import { bit, idle } from '../src/team/controls'
import { TeamGame, duration, names, type Crew } from '../src/team/game'

function practice() {
  const game = new TeamGame()
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  const tick = (ticks: number, robot: number, buttons = 0) => {
    seats[robot].operator = buttons
    for (let j = 0; j < ticks; j++) game.step(1 / 60, seats)
  }
  const fill = (id: number, alliance = 0) => {
    const n = nodeInfo(id)
    game.grids[alliance].scores.set(id, {
      ...defaults,
      ...n,
      piece: n.col === 1 ? 'cube' : 'cone',
    })
  }
  return { game, tick, seats, fill }
}

test('station numbering starts at the driver’s left for every row and both alliances', () => {
  const { game } = practice()
  for (const i of [0, 3]) {
    for (let id = 0; id < 27; id++) {
      expect(column(i, id)).toBe(i ? (id % 9) + 1 : 9 - (id % 9))
    }
    const { calls } = game.frame().coach[i / 3]
    expect(calls.map((c) => column(i, c!.id))).toEqual([1, 5, 9])
    expect(calls.map((c) => c!.piece)).toEqual(['cone', 'cube', 'cone'])
    const call = calls[1]!
    const b = game.robots[i + 1]
    expect(cue(b, i + 1, call, true)).toContain('Y / △')
    expect(cue(b, i + 1, call, false)).toContain('AI operator')
    b.z = nodeZ(call.id) + (i ? -0.3 : 0.3)
    expect(cue(b, i + 1, call, true)).toContain('RB / R1 / Shift')
    b.z *= 2
    expect(cue(b, i + 1, call, true)).toBe('Slide right 0.60 m')
    b.z *= -1
    expect(cue(b, i + 1, call, true)).toBe('Slide left 0.60 m')
  }
})

test('presets update the row, and a released cube is reserved until it actually scores', () => {
  const { game, tick } = practice()
  tick(10, 1, bit('mid'))
  const call = () => game.frame().coach[0].calls[1]!
  expect(call().id).toBe(13)
  expect(call().points).toBe(3)
  expect(call().arm).toBe('moving')
  tick(100, 1)
  expect(call().arm).toBe('ready')
  expect(cue(game.robots[1], 1, call(), true)).toContain('Place')
  tick(1, 1, bit('place'))
  expect(call().pending).toBe(true)
  expect(game.frame().coach[0].board[13]).toBeNull()
  expect(game.frame().coach[1].calls[1]!.id).toBe(4)
  tick(90, 1)
  const blue = game.frame().coach[0]
  expect(blue.board[13]).toBe('cube')
  expect(blue.calls.every((c) => c?.id !== 13)).toBe(true)
  expect(game.frame().coach[1].board[13]).toBeNull()
  expect(cue(game.robots[1], 1, call(), true)).toContain('Pick up')
})

test('changing mode after raising the wrong preset requires selecting the right arm pose', () => {
  const { game, tick } = practice()
  const tip = () => cue(game.robots[1], 1, game.frame().coach[0].calls[1]!, true)
  tick(10, 1, bit('toggle'))
  tick(90, 1, bit('high'))
  expect(tip()).toContain('Switch to cube')
  tick(10, 1, bit('toggle'))
  expect(tip()).toContain('Y / △')
  tick(90, 1, bit('high'))
  expect(tip()).toContain('Place')
})

test('a link beats a nearby open node, then the coach reassigns an occupied target', () => {
  const { game, fill } = practice()
  fill(0)
  fill(2)
  const calls = () => game.frame().coach[0].calls
  expect(calls()[1]).toMatchObject({ id: 1, link: true, points: 10, piece: 'cube' })
  fill(1)
  expect(calls()[1]).toMatchObject({ id: 4, link: false, points: 5 })
  expect(game.grids[0].scores.size).toBe(3)
  game.robots[0].z = game.robots[2].z
  expect(new Set(calls().map((c) => c!.id)).size).toBe(3)
})

test('an AI partner already extending for a nearby node takes precedence over a distant link', () => {
  const { game, tick, seats, fill } = practice()
  fill(0)
  fill(2)
  seats[1].operator = undefined
  tick(2, 0)
  expect(game.robots[1].task).toBe('high')
  expect(game.frame().coach[0].calls[1]).toMatchObject({ id: 4, points: 5 })
})

test('the last hybrid can take either piece, a full board and the horn retire calls', () => {
  for (const piece of ['cube', 'cone'] as const) {
    const { game, fill } = practice()
    for (let id = 0; id < 26; id++) fill(id)
    game.robots[0].held = piece
    const calls = game.frame().coach[0].calls
    expect(calls[0]).toMatchObject({ id: 26, piece, points: 7 })
    expect(calls.slice(1)).toEqual([null, null])
    fill(26)
    expect(game.frame().coach[0].calls).toEqual([null, null, null])
    game.time = duration
    expect(game.frame().coach[1].calls).toEqual([null, null, null])
  }
})

test('AI routes and piece choices stay legal and unique on each grid', () => {
  const g = new TeamGame()
  for (let s = 0; s < 40; s++) {
    for (let tick = 0; tick < 60; tick++) g.step(1 / 60, [])
    for (const [side, { board, calls }] of g.frame().coach.entries()) {
      const ids = new Set<number>()
      calls.forEach((c, i) => {
        if (!c) return
        const b = g.robots[side * 3 + i]
        const { row, col } = nodeInfo(c.id)
        expect(matches(c.piece, row, col)).toBe(true)
        if (b.held) expect(c.piece).toBe(b.held)
        expect(ids.has(c.id)).toBe(false)
        ids.add(c.id)
        expect(board[c.id]).toBeNull()
      })
    }
  }
}, 15000)
