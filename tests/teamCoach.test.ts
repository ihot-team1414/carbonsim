import { expect, test } from 'bun:test'
import { nodeInfo } from '../src/match'
import { defaults, matches } from '../src/motion'
import { column, nodeZ } from '../src/team/coach'
import { Session } from '../src/team/session'
import { Commentary, options } from '../src/team/commentary'
import { describePickup } from '../src/team/nextPiece'
import { cue } from '../src/team/coachView'
import { bit, idle } from '../src/team/controls'
import { TeamGame, duration, names, reflect, type Crew } from '../src/team/game'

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
  expect(cue(game.robots[1], 1, call(), false)).toContain('Pick up')
  expect(cue(game.robots[1], 1, call(), true)).toContain(
    call().piece === game.robots[1].mode ? 'Pick up' : 'Switch to',
  )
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

test('floor directions mirror with the station and all six forecasts target different pieces', () => {
  const { game } = practice()
  const calls = game.frame().coach.flatMap((c) => c.calls)
  const targets = calls.map((c) => c!.pickup!)
  expect(targets.every((t) => t.source === 'floor')).toBe(true)
  expect(new Set(targets.map((t) => [t.x, t.z].join())).size).toBe(6)
  const p = { ...targets[0], z: 1.5 }
  expect(describePickup(p, 0).label).toBe('Midfield left')
  expect(describePickup({ ...p, x: reflect(p.x, 3) }, 3).label).toBe('Midfield right')
  expect(describePickup({ ...p, x: reflect(p.x, 3), z: -p.z }, 3)).toEqual(describePickup(p, 0))
})

test('a driver hears the next pickup before release, and keeps it while the preload lands', () => {
  for (let i = 0; i < 6; i++) {
    const g = new TeamGame()
    const seats = names.map((_, j) => (i === j ? { driver: idle().drive } : {}))
    const step = (n: number) => {
      for (let k = 0; k < n; k++) g.step(1 / 60, seats)
      return g.frame()
    }
    const start = step(30)
    const team = Math.floor(i / 3)
    const call = start.coach[team].calls[i % 3]!
    expect(g.robots[i].held).toBeTruthy()
    expect(new Commentary().choose(start, i, call, false, 'xbox')).toBe(
      describePickup(call.pickup!, i).voice,
    )
    const flight = step(20).coach[team].calls[i % 3]!
    expect(flight.pending).toBe(true)
    expect(flight.pickup).toEqual(call.pickup)
    expect(g.robots[i].placed).toEqual([])
    const landed = step(54).coach[team].calls[i % 3]!
    expect(landed.pickup).toEqual(call.pickup)
    expect(g.robots[i].placed).toEqual([call.id])
  }
})

test('the coach finishes speech, discards taken targets and calls the latest column at the next gap', () => {
  const { game } = practice()
  const b = game.robots[0]
  b.held = null
  game.time = 10
  const director = new Commentary()
  const say = (busy = false) => {
    const f = game.frame()
    return director.choose(f, 0, f.coach[0].calls[0], false, 'keys', busy)
  }
  const first = game.frame().coach[0].calls[0]!.pickup!
  expect(say()).toBe(describePickup(first, 0).voice)
  game.floor = [
    { x: 200, z: 200, piece: 'cube' },
    { ...first, source: 1 },
  ]
  game.time += 0.04
  expect(say(true)).toBeUndefined()
  game.time += 0.07
  expect(say()).toBeUndefined()
  game.time += 1.4
  const redirected = game.frame().coach[0].calls[0]!.pickup!
  expect(redirected.source).not.toBe('floor')
  expect(say()).toBe(describePickup(redirected, 0).voice)
  b.held = redirected.piece
  game.time += 0.04
  b.collectedAt = game.time
  const id = game.frame().coach[0].calls[0]!.id
  expect(say(true)).toBeUndefined()
  game.time += 1.6
  expect(say()).toBe('node' + (9 * Math.floor(id / 9) + column(0, id)))
  game.time = duration - 16
  expect(game.frame().coach[0].calls[0]?.pickup).toBeUndefined()
  b.held = null
  const late = game.frame()
  expect(late.coach[0].calls[0]).toBeNull()
  expect(options(late, 0, late.coach[0].calls[0], false, 'xbox')).toContain('dock')
})

test('only the releasing crew gets the settled piece, including a mid-flight handoff', () => {
  const s = new Session()
  s.receive(0, { seat: 2 }, 0)
  const score = () => {
    const seats = names.map((_, j) => (j === 1 ? { driver: idle().drive } : {}))
    for (let k = 0; k < 50; k++) s.game.step(1 / 60, seats)
    expect(s.game.frame().coach[0].calls[1]?.pending).toBe(true)
    return () => {
      for (let k = 0; k < 60; k++) s.game.step(1 / 60, seats)
    }
  }
  const land = score()
  s.receive(1, { seat: 3 }, 0)
  land()
  expect(s.game.robots[1].placed).toEqual([4])
  s.seats.leave(1)
  expect(s.game.robots[1].placed).toEqual([4])
  s.reset()
  expect(s.game.robots[1].placed).toEqual([])
  const finish = score()
  s.seats.leave(0)
  s.receive(2, { seat: 2 }, 0)
  finish()
  expect(s.game.robots[1].placed).toEqual([])
  expect(s.game.frame().coach[0].board[4]).toBe('cube')
})

test('coach pushes for the link through a wrong intake, then adapts when the opening closes', () => {
  const { game, fill } = practice()
  const b = game.robots[0]
  Object.assign(b, { held: null, x: -4, z: 1.6 })
  fill(6)
  fill(7)
  game.time = 14
  const director = new Commentary()
  const update = (dt: number, busy = false) => {
    game.time += dt
    const f = game.frame(),
      call = f.coach[0].calls[0]!
    return { call, voice: director.choose(f, 0, call, false, 'xbox', busy) }
  }
  const decision = update(0)
  expect(decision.call).toMatchObject({ id: 8, piece: 'cone', link: true })
  expect(decision.voice).toMatch(/^next.*Cone/)
  b.held = 'cube'
  b.collectedAt = game.time + 0.2
  expect(update(0.2, true).voice).toBeUndefined()
  const objection = update(1.35)
  expect(objection.voice).toBe('wrongCone')
  expect(objection.call.objection).toBe(true)
  expect(cue(b, 0, objection.call, false)).toContain('RT / R2 / V')
  expect(update(2.6).voice).toBe('againCone')
  fill(8)
  expect(update(0.12, true).call.objection).toBeUndefined()
  expect(update(2.8).voice).toBe('acceptCube')
  expect(update(0.5, true).call.piece).toBe('cube')
  expect(b.held).toBe('cube')
})

test('a driver finding a different link earns an immediate change of plan', () => {
  const { game, fill } = practice()
  const b = game.robots[0]
  Object.assign(b, { held: null, x: -4, z: 1.6 })
  fill(6)
  fill(7)
  game.time = 20
  expect(game.frame().coach[0].calls[0]?.piece).toBe('cone')
  fill(0)
  fill(2)
  b.held = 'cube'
  b.collectedAt = game.time
  const f = game.frame(),
    call = f.coach[0].calls[0]!
  expect(call).toMatchObject({ link: true, piece: 'cube', alternative: true })
  expect(new Commentary().choose(f, 0, call, false, 'xbox')).toBe('agreeCube')
})

test('aiming the AI intake at a cube keeps a requested cone visible through the actual grab', () => {
  const { game, fill, seats, tick } = practice()
  const b = game.robots[0]
  Object.assign(b, { held: null, x: -2.25, yaw: Math.PI, z: 0.6 })
  game.time = 12
  seats[0].operator = undefined
  fill(6)
  fill(7)
  const call = () => game.frame().coach[0].calls[0]!
  expect(call()).toMatchObject({ id: 8, piece: 'cone', link: true })
  const cube = game.floor.find((p) => p.x > -5 && p.piece === 'cube')!
  b.z = cube.z
  b.x = cube.x + 1.58
  const driver = seats[0].driver!
  driver.align = true
  for (let j = 0; j < 100 && !b.held; j++) {
    driver.forward = j < 24 ? 0.36 : 0
    game.step(1 / 60, seats)
    const c = call()
    expect(c.piece).toBe('cone')
    if (!b.held) expect(cue(b, 0, c, false)).not.toContain('Drop')
  }
  expect(b.held).toBe('cube')
  expect(call().objection).toBe(true)
  expect(cue(b, 0, call(), false)).toContain('Drop')
  tick(320, 1)
  expect(call()).toMatchObject({ alternative: true, piece: 'cube' })
})
