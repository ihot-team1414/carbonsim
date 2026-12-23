import { expect, test } from 'bun:test'
import { Seats } from '../shared/multiplayer/room'
import { swerve } from '../shared/physics'
import {
  actions,
  bit,
  idle,
  Operator,
  parseInput,
  readControls,
  type Pad,
} from '../src/2023/team/controls'
import { driveRequest, duration, names } from '../src/2023/team/game'
import { chuteGoal, floorGoal, shelfGoal } from '../src/2023/team/alignment'
import { lineup, Session } from '../src/2023/team/session'
import { lineup as cast } from '../src/2023/robots/lineup'
import { carbon } from '../src/2023/pieces/carbon'
import { carbonGame, crewed, short } from './teamSetup'
import { stations } from '../src/2023/fieldLayout'

const pad = (pressed: number[] = [], axes: number[] = []): Pad => ({
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({
    pressed: pressed.includes(i),
    value: Number(pressed.includes(i)),
    touched: false,
  })),
})
const keys = new Set<string>()
test('justin/rerefactor standard pads use independent axes, bumpers and face buttons', () => {
  const { drive, buttons } = readControls(
    keys,
    pad([2, 4, 9], [0.55, 0.88, -0.1, -1]),
    pad([1, 8]),
    { translation: 'right', curve: 'linear' },
  )
  expect(drive.forward).toBe(1)
  expect(drive.right).toBeCloseTo(0)
  expect(drive.turn).toBeCloseTo(0.5)
  expect(drive.balance && drive.lock && drive.zero).toBe(true)
  expect(readControls(keys, pad([5])).drive).toMatchObject({ align: true, lock: false })
  expect(readControls(keys, pad([4])).drive).toMatchObject({ align: false, lock: true })
  expect(readControls(keys, pad([7])).drive.drop).toBe(true)
  expect(readControls(new Set(['ShiftLeft', 'KeyV'])).drive).toMatchObject({
    align: true,
    drop: true,
  })
  expect(buttons).toBe(bit('shelf') | bit('toggle'))
  for (const [i, index] of [8, 3, 2, 1, 0, 5, 4, 13].entries()) {
    expect(readControls(keys, undefined, pad([index])).buttons).toBe(bit(actions[i]))
  }
  expect(readControls(keys, pad([3])).buttons).toBe(0)
})
test('inverting the turn stick leaves the drive stick, keyboard and deadband alone', () => {
  for (const translation of ['left', 'right'] as const) {
    for (const curve of ['linear', 'cubic'] as const) {
      const setup = { translation, curve, invertRotation: true }
      const driver = pad([], [0.55, -0.4, -0.55, 0.7])
      const original = readControls(keys, driver, undefined, {
        ...setup,
        invertRotation: false,
      }).drive
      const inverted = readControls(keys, driver, undefined, setup).drive
      expect(inverted).toEqual({ ...original, turn: -original.turn })
      expect(Math.abs(inverted.turn)).toBeCloseTo(0.5)
      expect(readControls(new Set(['KeyE']), driver, undefined, setup).drive.turn).toBe(1)
      expect(
        Math.abs(readControls(keys, pad([], [0.09, 0, -0.09, 0]), undefined, setup).drive.turn),
      ).toBe(0)
    }
  }
})
test('only unfiltered operator edges fire immediately and holding never repeats', () => {
  const op = new Operator()
  const mask = bit('cone') | bit('toggle') | bit('place')
  expect(op.update(mask, 0.02)).toBe(bit('place') | bit('cone'))
  expect(op.update(mask, 0.079)).toBe(0)
  expect(op.update(mask, 0.001)).toBe(bit('toggle'))
  expect(op.update(mask, 1)).toBe(0)
  op.update(0, 0.01)
  expect(op.update(mask, 0.12)).toBe(mask)
})
test('invalid input is refused, late controls go neutral and a spectator has no authority', () => {
  const seats = new Seats(6, idle, () => {})
  const input = readControls(new Set(['KeyW', 'KeyF']))
  expect(parseInput({ drive: { ...input.drive, turn: Infinity }, buttons: 0 })).toBeUndefined()
  expect(parseInput({ drive: { ...input.drive, drop: 1 }, buttons: 0 })).toBeUndefined()
  expect(parseInput({ drive: { ...input.drive, align: 'yes' }, buttons: 0 })).toBeUndefined()
  expect(parseInput({ ...input, buttons: 256 })).toBeUndefined()
  expect(parseInput({ drive: null })).toBeUndefined()
  expect(seats.claim(2, -1)).toBe(false)
  expect(seats.claim(1, 1)).toBe(true)
  expect(seats.claim(2, 1)).toBe(false)
  seats.input(2, input, 0)
  expect(seats.read(1, 0)).toEqual(idle())
  seats.input(1, input, 0)
  expect(seats.read(1, 30)).toEqual(input)
  expect(seats.read(1, 301)).toEqual(idle())
  expect(seats.read(0, 301)).toBeUndefined()
  seats.claim(1, 0)
  seats.claim(1, 10)
  expect(seats.owners[0]).toBeNull()
  expect(seats.owners[1]).toBe(1)
  expect(seats.owners[10]).toBe(1)
  seats.leave(1)
  expect(seats.owners.every((v) => v === null)).toBe(true)
})

function match() {
  const { game, seats, tick } = crewed()
  const play = (ticks: number, buttons = 0, i = 0) => {
    seats[i].operator = buttons
    tick(ticks)
  }
  return { game, seats, play }
}
test('field relative drive, arm overhang, locking and zero keep physical yaw intact', () => {
  const { game, seats, play } = match()
  const b = game.robots[0]
  const drive = { ...idle().drive, forward: 1, turn: 1 }
  const full = driveRequest(b, 0, drive, Math.PI)
  expect(driveRequest(b, 0, { ...drive, turn: 0 }, Math.PI).vx).toBeCloseTo(-4.8)
  expect(driveRequest(b, 0, { ...drive, forward: 0 }, Math.PI).omega).toBeCloseTo(2.2 * Math.PI)
  expect(Math.max(...swerve(full, b.yaw).map((w) => w.speed))).toBeCloseTo(4.8)
  expect(full.omega / full.vx).toBeCloseTo((2.2 * Math.PI) / -4.8)
  play(6, bit('high'))
  expect(b.limited).toBe(false)
  play(45)
  expect(b.limited).toBe(true)
  const slow = driveRequest(b, 0, drive, Math.PI)
  expect(slow.vx).toBeCloseTo(full.vx * 0.7)
  expect(slow.omega).toBeCloseTo(full.omega * 0.7)
  expect(driveRequest(b, 0, { ...drive, lock: true }, 0).vx).toBe(0)
  seats[0].driver = { ...drive, zero: true }
  game.place(0, { x: -4, z: b.z, yaw: 0.42 })
  play(5)
  expect(b.yaw).toBeCloseTo(0.42)
  seats[0].driver = { ...drive, turn: 0 }
  play(8)
  expect(b.vx).toBeGreaterThan(0)
  play(80, bit('stow'))
  expect(b.limited).toBe(false)
})
test('cube high and mid limit both sticks until the wrist is inside the bumpers', () => {
  const { game, play } = match()
  const b = game.robots[1]
  play(100, bit('high'), 1)
  expect(b.limited).toBe(true)
  expect(driveRequest(b, 1, { ...idle().drive, forward: 1 }, 0).vx).toBeCloseTo(3.36)
  expect(driveRequest(b, 1, { ...idle().drive, turn: 1 }, 0).omega).toBeCloseTo(1.54 * Math.PI)
  play(80, bit('mid'), 1)
  expect(b.limited).toBe(true)
  play(8, bit('stow'), 1)
  expect(b.limited).toBe(true)
  play(80, 0, 1)
  expect(b.limited).toBe(false)
})
test('operator presets hold the preload until release, then it scores by itself on both grids', () => {
  const { game, play } = match()
  for (const i of [0, 1, 3, 4]) {
    play(85, bit('high'), i)
    expect(game.robots[i].held).toBeTruthy()
    play(1, bit('place'), i)
    expect(game.robots[i].held).toBeNull()
    play(170, 0, i)
  }
  expect(game.frame().scores).toEqual([10, 10])
  // The same pieces that were in the hands at kickoff.
  expect(game.plays.map((p) => p.item)).toEqual([...new Set(game.plays.map((p) => p.item))])
  play(100, bit('place'))
  expect(game.frame().scores).toEqual([10, 10])
})
test('releasing away from the target drops a recoverable piece', () => {
  const { game, play } = match()
  game.place(0, { x: -3.9, z: 2.3, yaw: 0 }, 'cone')
  const [piece] = game.world.robots[0].held
  play(85, bit('high'))
  play(150, bit('place'))
  expect(game.floor.map((p) => p.id)).toContain(piece.id)
  expect(game.robots[0].scoredAt).toBeUndefined()
  expect(game.frame().scores).toEqual([0, 0])
})
test('A selects the single cone chute, D-pad down grabs a ground cone and B uses the shelf', () => {
  const { game, seats, play } = match()
  const b = game.robots[0]
  const cone = game.floor.find((p) => p.piece === 'cone')!
  for (const [button, goal] of [
    ['ground', chuteGoal(0, carbon)!],
    ['cone', floorGoal(cone, 0, carbon)!],
    ['shelf', shelfGoal(0, 'cone', carbon)!],
  ] as const) {
    game.place(0, short(goal, 0.3))
    b.mode = 'cone'
    const since = game.time
    // The driver only holds the assist. The operator only holds the button.
    seats[0].driver!.align = true
    for (let k = 0; k < 330 && !b.held; k++) play(1, bit(button))
    expect(b.held, button).toBe('cone')
    expect(b.collectedAt).toBeGreaterThan(since)
    const time = b.collectedAt
    play(40, bit(button))
    expect(b.collectedAt).toBe(time)
    seats[0].driver!.align = false
    play(30)
  }
})
test('Back switches to cube ground intake and a misaligned robot cannot take a piece', () => {
  const { game, seats, play } = match()
  const b = game.robots[0]
  game.place(0, { x: -2.6, z: 3.4, yaw: Math.PI })
  b.mode = 'cone'
  play(9, bit('toggle'))
  expect(b.mode).toBe('cube')
  play(100, bit('ground'))
  expect(b.held).toBeNull()
  const p = game.floor.find((p) => p.piece === 'cube')!
  game.place(0, short(floorGoal(p, Math.PI, carbon)!, 0.3))
  b.mode = 'cube'
  seats[0].driver!.align = true
  play(1)
  play(200, bit('ground'))
  expect(b.held).toBe('cube')
})
test('balance works on the alliance ramp and cannot pull a robot across the field', () => {
  const { game, seats, play } = match()
  const b = game.robots[1],
    s = stations[0]
  seats[1].driver = { ...idle().drive, balance: true }
  const x = b.x
  play(10)
  expect(b.x).toBeCloseTo(x)
  game.place(1, { x: s.x - 0.84, z: s.z, yaw: 0 })
  play(210)
  expect(Math.abs(b.x - s.x)).toBeLessThan(0.035)
  game.time = duration - 0.01
  play(5)
  expect(game.frame().scores[0]).toBe(10)
  expect(game.time).toBe(duration)
})
test('one Carbon number per crew survives swaps, rematches and other teams leaving', () => {
  const s = new Session()
  const npc = s.snapshot()
  // Empty seats show the robots this match cast, and nobody has to swap them.
  const own = cast(s.matchId).map((spec) => spec.team)
  expect(npc.teams).toEqual(own)
  expect(npc.frame.robots.map((b) => b.design)).toEqual(own.map(String))
  s.receive(0, { seat: 9 }, 0)
  s.receive(1, { seat: 2 }, 0)
  s.receive(2, { seat: 8 }, 0)
  s.receive(3, { seat: 0, team: 1111 }, 0)
  const occupied = s.snapshot()
  expect(occupied.teams).toEqual([8414, 9414, own[2], own[3], 1414, own[5]])
  expect(occupied.frame.robots.map((b) => b.design === 'carbon')).toEqual([
    true,
    true,
    false,
    false,
    true,
    false,
  ])
  expect(lineup(occupied.owners, occupied.teams, s.matchId)).toEqual(occupied.teams)
  expect(lineup(occupied.owners, [0, 9414, 1, 2, 9414], s.matchId)).toEqual([
    1414,
    9414,
    own[2],
    own[3],
    8414,
    own[5],
  ])
  s.seats.leave(0)
  s.reset()
  // Another match casts other robots in the empty seats. Crews keep their numbers.
  const next = cast(s.matchId).map((spec) => spec.team)
  expect(s.snapshot().teams).toEqual([8414, 9414, next[2], next[3], 1414, next[5]])
  s.seats.leave(2)
  expect(s.snapshot().teams).toEqual([8414, 9414, next[2], next[3], next[4], next[5]])
  s.receive(0, { seat: 5 }, 0)
  expect(s.snapshot().teams).toEqual([8414, 9414, 1414, next[3], next[4], next[5]])
  for (let i = 0; i < 4; i++) s.seats.leave(i)
  expect(s.snapshot().teams).toEqual(next)
  expect(npc.owners.every((owner) => owner === null)).toBeTrue()
})

test('guests cannot operate another seat, change the clock or reset the match', () => {
  const session = new Session()
  session.receive(4, { seat: 0 }, 0)
  session.receive(3, { seat: 1 }, 0)
  session.receive(2, { running: true, game: { time: 90 } }, 0)
  expect(session.running).toBe(false)
  session.running = true
  session.receive(4, readControls(new Set(['KeyY'])), 0)
  session.receive(3, readControls(new Set(['KeyW'])), 0)
  const x = session.game.robots[0].x
  session.advance(160, 0.16)
  expect(session.game.robots[0].task).toBe('stow')
  expect(session.game.robots[0].x).toBeCloseTo(x)
  session.receive(3, readControls(new Set(['KeyY'])), 166)
  session.advance(326, 0.16)
  expect(session.game.robots[0].task).toBe('high')
  session.reset()
  expect(session.game.time).toBe(0)
  expect(session.seats.owners.slice(0, 2)).toEqual([4, 3])
})
test('six unstaffed Carbons play a whole match by contact alone', () => {
  const game = carbonGame()
  const seen = new Map<number, string>()
  for (let i = 0; i < duration * 60 + 1; i++) {
    game.step(1 / 60, [])
    // One body and one ID each, from the moment it appears.
    for (const p of game.world.pieces) {
      expect(seen.get(p.id) ?? p.kind).toBe(p.kind)
      seen.set(p.id, p.kind)
    }
  }
  const frame = game.frame()
  for (const [index, grid] of game.grids.entries()) {
    expect(grid.scores.size).toBeGreaterThanOrEqual(6)
    // The board is what lies in the nodes, and the plays account for it.
    const stood = game.plays.filter((p) => p.side === index).length
    const fell = game.losses.filter((l) => l.side === index).length
    expect(stood - fell).toBe(grid.scores.size)
    for (const [node, kind] of grid.scores) expect(game.boards[index].nodes[node]?.kind).toBe(kind)
    for (const b of game.robots.slice(index * 3, index * 3 + 3)) expect(b.docking).toBeDefined()
  }
  expect(game.time).toBe(duration)
  const end = JSON.stringify(frame)
  game.step(1, [])
  expect(JSON.stringify(game.frame())).toBe(end)
}, 120000)

test('all twelve seats can be controlled independently and vacated mid-match', () => {
  const s = new Session()
  for (let i = 0; i < 12; i++) {
    expect(s.receive(i, { seat: i }, 0)).toBe(true)
    const keys = new Set([i % 2 ? 'KeyY' : 'KeyW'])
    s.receive(i, readControls(keys), 0)
  }
  expect(s.seats.owners).toEqual(Array.from({ length: 12 }, (_, i) => i))
  expect(s.snapshot().teams).toEqual([1414, 9414, 8414, 7414, 6414, 5414])
  s.running = true
  const starts = s.game.robots.map((b) => b.x)
  s.advance(170, 0.17)
  s.game.robots.forEach((b, i) => {
    expect(b.task).toBe('high')
    expect(i < 3 ? b.x < starts[i] : b.x > starts[i]).toBe(true)
  })
  s.seats.leave(11)
  expect(s.seats.read(11, 170)).toBeUndefined()
  expect(s.seats.read(10, 170)?.drive.forward).toBe(1)
})

test('players can rename only themselves and retain names through a reset', () => {
  const s = new Session()
  s.receive(0, { name: 'Maya' }, 0)
  s.receive(4, { player: 0, name: '  Lex\u202e   42\n' }, 0)
  expect(s.snapshot().players).toEqual({ 0: 'Maya', 4: 'Lex 42' })
  s.receive(4, { seat: 3 }, 0)
  s.reset()
  expect(s.snapshot().players?.[4]).toBe('Lex 42')
  s.disconnect(4)
  expect(s.snapshot().players).toEqual({ 0: 'Maya' })
  expect(s.snapshot().owners[3]).toBeNull()
})

test('the horn freezes the result, rematches use the remaining players', () => {
  const s = new Session()
  s.receive(3, { name: 'A'.repeat(100) }, 0)
  s.receive(3, { seat: 2 }, 0)
  s.game.time = duration - 1 / 60
  s.running = true
  s.advance(10, 0.1)
  expect(s.running).toBeFalse()
  s.disconnect(3)
  expect(s.snapshot().players?.[3]).toBe('A'.repeat(16))
  expect(s.snapshot().owners[2]).toBe(3)
  s.reset()
  expect(s.snapshot().frame.time).toBe(0)
  expect(s.snapshot().owners[2]).toBeNull()
  expect(s.snapshot().players?.[3]).toBeUndefined()
})
