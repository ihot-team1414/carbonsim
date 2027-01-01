import { expect, test } from 'bun:test'
import { matchResults } from '../src/2023/team/results'
import { duration, names } from '../src/2023/team/game'
import { carbonGame, crewed } from './teamSetup'
import { endgame, returnTime, docked } from '../src/2023/team/balance'
import { stations, levelLimit } from '../src/2023/terrain'
import { idle } from '../src/2023/team/controls'
import { matchSound } from '../src/2023/ui/team/sound'
import { options, Commentary } from '../src/2023/ui/team/commentary'
import { lines } from '../src/2023/ui/team/calls'
import { ZebraPilot } from '../src/2023/team/zebraPilot'
import { zebraMatches } from '../src/2023/zebra'
import clips from '../src/2023/ui/team/audio/coach.json'

test('one physical station supports both noses, tilts under its load, and excludes wheels on carpet', () => {
  const { game, tick } = crewed(),
    s = stations[0],
    b = game.robots[1],
    c = game.robots[2]
  /** Set robots down on the station, let it come to rest, and read the horn. */
  function horn(...spots: [i: number, x: number, z: number][]) {
    game.time = 100
    for (const [i, x, z] of spots) game.place(i, { x: s.x + x, z: s.z + z, yaw: 0 })
    tick(150)
    game.time = duration
    return game.frame()
  }
  const together = horn([0, -0.44, -0.51], [1, 0.44, -0.51], [2, 0, 0.51])
  expect(together.scores).toEqual([30, 0])
  expect(Math.abs(together.tilts![0])).toBeLessThan(levelLimit)
  // One nose drives off, and the other one pulls its end down.
  const two = horn([0, -1.75, -0.51])
  expect(two.tilts![0]).toBeLessThan(-levelLimit)
  expect(two.scores[0]).toBe(12)
  expect(b.pitch).toBeLessThan(-levelLimit)
  const one = horn([2, 0.72, 0.51])
  expect(docked(c, s)).toBe(false)
  expect(one.scores[0]).toBe(6)
})

test('holding balance routes a player from the field and releasing restores manual steering in one tick', () => {
  const g = carbonGame(),
    seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
  g.time = duration - endgame
  const b = g.robots[1],
    s = stations[0]
  g.place(1, { x: s.x - 4, z: 1.9, yaw: 0 })
  seats[1].driver.balance = true
  for (let j = 0; j < 60 * 8; j++) g.step(1 / 60, seats)
  expect(b.docking).toBe('Balanced')
  expect(g.frame().coach[0].calls[1]).toBeNull()
  seats[1].driver = { ...idle().drive, forward: 1 }
  g.step(1 / 60, seats)
  expect(b.docking).toBeUndefined()
  expect(b.vx).toBeLessThan(0)
})

test('six returning drivers coordinate three physical berths on each deck, including an operator-only crew', () => {
  const g = carbonGame()
  g.time = duration - returnTime
  const seats = [{ operator: 0 }, { driver: { ...idle().drive, balance: true } }]
  for (let k = 0; k <= 60 * returnTime; k++) g.step(1 / 60, seats)
  expect(g.frame().scores).toEqual([30, 30])
  for (const b of g.robots) expect(b.docking).toBe('Balanced')
})

test('recorded velocity guides each team, can reacquire after displacement and yields to the final approach', () => {
  const g = carbonGame()
  for (const [i, b] of g.robots.entries()) {
    const pilot = new ZebraPilot(i)
    const p = Array.from({ length: 150 }, (_, k) => zebraMatches[0].pose(i, k / 10)).find(
      (p) => Math.hypot(p.vx, p.vz) > 1.5,
    )!
    Object.assign(b, p)
    const point: [number, number] = [p.x + 3 * p.vx, p.z + 3 * p.vz]
    const request = pilot.follow(b, point, 0, 2)!
    expect(Math.hypot(request.vx, request.vz)).toBeCloseTo(2)
    expect(request.vx * p.vx + request.vz * p.vz).toBeGreaterThan(0)
    b.z += 20
    expect(pilot.follow(b, point, 1, 2)).toBeUndefined()
    b.z = p.z
    expect(pilot.follow(b, point, 2, 2)).toBeDefined()
    expect(pilot.follow(b, [b.x + 0.2, b.z], 3, 2)).toBeUndefined()
  }
})

test('field sounds follow clock edges once, including a stopped final snapshot and late join', () => {
  expect(matchSound(-1, 0, true)).toBe('bells')
  expect(matchSound(0, 0, true)).toBeUndefined()
  expect(matchSound(10, 10, false)).toBeUndefined()
  expect(matchSound(10, 10, true)).toBeUndefined()
  expect(matchSound(-1, 70, true)).toBeUndefined()
  expect(matchSound(104.99, 105.06, true)).toBe('whistle')
  expect(matchSound(105.06, 105.08, true)).toBeUndefined()
  expect(matchSound(134.94, 135, false)).toBe('buzzer')
  expect(matchSound(135, 135, false)).toBeUndefined()
  expect(matchSound(-1, 135, false)).toBeUndefined()
})

test('spoken calls use the followed driver’s column, hand off from intake to placement and avoid repeating a static plan', () => {
  expect(Object.keys(clips).sort()).toEqual(Object.keys(lines).sort())
  const g = carbonGame(),
    f = g.frame(),
    call = f.coach[0].calls[0]!
  const b = f.robots[0]
  const director = new Commentary()
  f.time = 22
  expect(options(f, 0, call, false, 'keys')).toContain('node1')
  expect(options(f, 3, { ...call, id: 0 }, false, 'keys')).toContain('node1')
  expect(options(f, 3, { ...call, id: 26 }, false, 'keys')).toContain('node27')
  expect(director.choose(f, 0, call, false, 'xbox')).toBe('nextConeMidCenter')
  b.held = null
  expect(options(f, 0, { ...call, pending: true }, false, 'keys')).toEqual(['nextConeMidCenter'])
  f.time += 0.1
  expect(director.choose(f, 0, { ...call, pending: true }, false, 'xbox', true)).toBeUndefined()
  f.time = 34
  expect(director.choose(f, 0, call, false, 'xbox')).not.toBe('nextConeMidCenter')
  b.task = 'ground'
  expect(options(f, 0, call, false, 'keys')[0]).toBe('pickupCone')
  b.held = 'cone'
  b.collectedAt = f.time
  expect(director.choose(f, 0, call, false, 'keys', true)).toBeUndefined()
  f.time += 1.7
  expect(director.choose(f, 0, call, false, 'keys')).toBe('node1')
  f.time = duration - endgame
  expect(options(f, 0, call, false, 'keys')[0]).toBe('endgame')
  f.time = duration - returnTime
  expect(options(f, 0, call, false, 'xbox')).toContain('dock')
  expect(options(f, 0, call, false, 'ps')).toContain('dockPS')
  expect(options(f, 0, call, false, 'keys')).toContain('dockKeys')
  b.docking = 'Balanced'
  expect(options(f, 0, null, false, 'keys')).toEqual(['stable'])
  f.time = duration
  expect(options(f, 0, null, false, 'keys')).toEqual([])
})

test('results count actual hybrid pieces, prior crews, links and station points', () => {
  const f = carbonGame().frame()
  f.time = duration
  f.coach[0].board.splice(18, 3, 'cube', 'cone', 'cone')
  f.coach[1].board[19] = 'cone'
  f.robots[0].placed = [18, 19]
  f.robots[3].placed = [19]
  f.scores = [21, 2]
  const result = matchResults(f)
  expect(result).toMatchObject({ total: 4, cones: 3, cubes: 1 })
  expect(result.alliances[0]).toMatchObject({
    total: 3,
    cones: 2,
    cubes: 1,
    links: 1,
    points: 6,
    station: 10,
    rows: [0, 0, 3],
  })
  expect(result.alliances[0].robots[0]).toEqual({ total: 2, cones: 1, cubes: 1 })
  expect(result.alliances[1].robots[0]).toEqual({ total: 1, cones: 1, cubes: 0 })
})
