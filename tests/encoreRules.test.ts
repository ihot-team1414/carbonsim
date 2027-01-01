import { expect, test } from 'bun:test'
import { Match2024, ENDGAME_START } from '../src/2024/rules'
import { PinCount } from '../src/2024/referee'
import { solveShot, SHOOTER } from '../src/2024/notes'
import { LENGTH, NOTE_RADIUS, STAGES, sides, sign, X, type Alliance } from '../src/2024/field'
import {
  acrossCenter,
  ampDepth,
  canFeedHome,
  centerEdge,
  fieldZone,
  markingsFor,
  onPodium,
  overlaps,
  pocket,
  protectedContact,
  transferRule,
  wingEdge,
} from '../src/2024/zones'
import { Game2024, floorNote, lay, place, skipTo, tick } from './encoreSetup'

const dt = tick

function fixture(side: Alliance = 'blue', time = 30) {
  const game = new Game2024({ side })
  game.match.elapsed = game.away!.match.elapsed = time
  // Isolate a pair. Keep the other robots and their preloads off the test site.
  for (const [i, p] of [game.home, game.away!].flatMap((t) => t.players).entries()) {
    Object.assign(p.body, { x: 6 + i, z: 7.4, yaw: 0 })
    p.held = undefined
  }
  return { game, a: game.robot, b: game.away!.lead.body, ref: game.referee }
}

test('wing tape, rotated corners, center line and feed drift on both sides', () => {
  for (const side of sides) {
    const { a } = fixture(side)
    for (const yaw of [0, Math.PI / 4, -Math.PI / 4, Math.PI]) {
      const r = a.half * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
      Object.assign(a, { yaw, x: X(side, wingEdge + r) })
      expect(fieldZone(side, a)).toBe('Home wing')
      expect(transferRule(side, a, true)).toBeUndefined()
      a.x += sign(side) * 0.0001
      expect(transferRule(side, a, true)).toBe('G404')
      expect(transferRule(side, a, false)).toBeUndefined()
      a.x = X(side, centerEdge + r)
      expect(acrossCenter(side, a)).toBeFalse()
      a.x += sign(side) * 0.0001
      expect(acrossCenter(side, a)).toBeTrue()
      a.x = X(side, LENGTH - wingEdge - r)
      expect(transferRule(side, a, false)).toBe('G414')
      a.x -= sign(side) * 0.001
      expect(fieldZone(side, a)).toBe('Midfield')
      a.vx = sign(side) * 2
      expect(canFeedHome(side, a, false, SHOOTER.feedSeconds)).toBeFalse()
    }
    Object.assign(a, { x: X(side, LENGTH - wingEdge - a.half - 0.05), vx: 0, yaw: 0, omega: 3 })
    expect(canFeedHome(side, a, false, 0)).toBeTrue()
    expect(canFeedHome(side, a, false, SHOOTER.feedSeconds)).toBeFalse()
  }
})

test('G404 follows the free Note, honors continuous pushes and captures the release phase', () => {
  // A hair inside the tape. The engine's ring is a chain of straight segments.
  const rim = NOTE_RADIUS - 0.004
  const { game, a, ref } = fixture('blue', 14.9)
  a.x = 7
  const n = floorNote(50, { x: 6.7, z: 2 })
  n.vx = -2
  ref.release(n, a)
  ref.checkNotes()
  expect(ref.calls).toHaveLength(0)
  n.x = wingEdge + rim
  ref.touch(n, a)
  ref.checkNotes()
  expect(ref.calls).toHaveLength(0)
  n.x = 6.6
  ref.touch(n, a)
  game.match.elapsed = 15.2
  a.x = 4
  n.x = wingEdge + rim
  ref.checkNotes()
  ref.checkNotes()
  expect(ref.calls).toMatchObject([{ player: '1414', rule: 'G404', awarded: 'red', points: 5 }])
  expect(game.away!.match.score).toBe(5)
})

test('G414 scores entry once, including floor rolls, and escalates by offending robot', () => {
  for (const side of sides) {
    const { a, game, ref } = fixture(side)
    const n = floorNote(80, { x: X(side, 12), z: 1 })
    a.x = n.x
    ref.release(n, a)
    n.x = LENGTH / 2
    ref.checkNotes() // stopped in midfield
    n.x = X(side, 5)
    ref.checkNotes()
    expect(ref.calls).toHaveLength(0)
    for (const p of [game.home.lead, game.home.lead, game.home.players[1]]) {
      n.x = p.body.x = X(side, 12)
      n.vx = -sign(side) * 4
      ref.touch(n, p.body)
      p.body.x = LENGTH / 2
      n.x = X(side, wingEdge + NOTE_RADIUS + 0.01)
      ref.checkNotes()
      n.x = X(side, wingEdge + NOTE_RADIUS - 0.004)
      ref.checkNotes()
      ref.checkNotes()
    }
    expect(ref.calls.map((c) => [c.rule, c.player, c.points])).toEqual([
      ['G414', '1414', 2],
      ['G414', '1414', 7],
      ['G414', 'P1', 2],
    ])
    expect(game.away!.match.score).toBe(11)
    expect(game.match.score).toBe(0)
    expect(game.nextMatch().referee.calls).toHaveLength(0)
  }
})

test('a legal second touch in midfield cancels responsibility for a short relay', () => {
  const { a, game, ref } = fixture()
  const n = floorNote(80, { x: 12, z: 1 })
  a.x = 12
  n.vx = -6
  ref.release(n, a)
  n.x = 8
  game.peers[0].x = 8.6
  ref.touch(n, game.peers[0])
  n.x = 5
  ref.checkNotes()
  expect(ref.calls).toHaveLength(0)
})

test('assisted drive holds long transfers, offers midfield relays and calls actual unassisted full-court shots', () => {
  for (const side of sides) {
    const g = new Game2024({ side, traffic: false, mode: 'manual' })
    const lead = g.home.lead
    place(g, lead, { x: X(side, 9.4), z: 6.24 })
    g.step(1.5, { target: 'pass', aim: true, shoot: true })
    expect(g.launches).toHaveLength(0)
    skipTo(g, 15.5)
    place(g, lead, { x: X(side, 13.4), z: 6.5 })
    g.step(1.5, { target: 'speaker', aim: true, shoot: true })
    expect(g.launches).toHaveLength(0)
    g.step(4, { target: 'pass', aim: true, shoot: true })
    expect(g.launches).toMatchObject([{ zone: 'Opponent wing', target: 'pass' }])
    expect(Math.abs(g.notes[11].x - LENGTH / 2)).toBeLessThan(0.8)
    expect(g.referee.calls).toHaveLength(0)
    // Nobody helps this driver. The flywheels throw the Note home from the far wing.
    const raw = new Game2024({ side, traffic: false, mode: 'manual' })
    skipTo(raw, 16)
    place(raw, raw.home.lead, { x: X(side, 11.1), z: 1.4, yaw: side === 'blue' ? 0 : Math.PI })
    raw.step(4, { shoot: true })
    expect(raw.launches).toHaveLength(1)
    expect(raw.referee.calls).toMatchObject([{ rule: 'G414', points: 2 }])
  }
}, 30_000)

test('traffic runs the same autonomous period with driver controls held, then hands over', () => {
  const g = new Game2024({ mode: 'manual' }),
    auto = new Game2024()
  g.step(2.5, { vx: 4, shoot: true, intake: true, omega: 3, target: 'amp' })
  auto.step(2.5)
  expect(g.launches.length).toBeGreaterThan(0)
  expect(g.robot).toEqual(auto.robot)
  expect(g.launches).toEqual(auto.launches)
  skipTo(g, 15)
  g.step(dt, { vx: 4 })
  expect(g.action).toBe('Driver control')
  expect(g.home.lead.command.vx).toBe(4)
}, 60_000)

test('G405 requires complete crossing and applies only to opponents and still-staged enemy Notes', () => {
  for (const side of sides) {
    const { game, a, b, ref } = fixture(side, 7)
    a.x = X(side, centerEdge + a.half)
    a.z = b.z = 4
    b.x = a.x + sign(side) * 2 * a.half
    ref.contacts(dt)
    expect(ref.calls).toHaveLength(0)
    a.x += sign(side) * 0.002
    ref.contacts(dt)
    ref.contacts(dt)
    expect(ref.calls).toMatchObject([{ rule: 'G405', detail: 'Center line' }])
    ref.touch(game.notes[6], a)
    const enemy = side === 'blue' ? 3 : 0
    ref.touch(game.notes[enemy], a)
    ref.touch(game.notes[enemy], a)
    ref.touch(game.notes[enemy + 1], b)
    ref.touch(game.notes[enemy + 1], a)
    expect(ref.calls).toHaveLength(2)
    expect(ref.calls[1]).toMatchObject({ rule: 'G405', detail: 'Staged Note' })
  }
})

test('G423 protects either bumper in the Amp or diagonal Source, only on opposing contact', () => {
  for (const side of sides) {
    const { a, b, ref, game } = fixture(side)
    Object.assign(a, { x: X(side, 1.9), z: ampDepth + a.half })
    Object.assign(b, { x: a.x, z: a.z + 2 * a.half + 0.02 })
    expect(pocket(side, a)).toBe('Amp')
    expect(pocket(side, b)).toBeUndefined()
    ref.contacts(dt)
    expect(ref.calls).toHaveLength(0)
    b.z -= 0.02
    for (let i = 0; i < 90; i++) {
      game.match.elapsed = game.away!.match.elapsed = 30 + i * dt
      ref.contacts(dt)
    }
    expect(ref.calls).toMatchObject([
      { rule: 'G423', player: 'R1', detail: 'Amp', awarded: side, points: 5 },
    ])
    expect(game.match.score).toBe(5)
    const [, , c, d] = markingsFor[side].source
    Object.assign(b, { x: (c.x + d.x) / 2, z: (c.z + d.z) / 2 - 0.49 })
    Object.assign(a, { x: b.x, z: b.z - 2 * b.half })
    expect(pocket(side, b)).toBe('Source')
    expect(pocket(side, a)).toBeUndefined()
    game.match.elapsed = game.away!.match.elapsed = 32
    ref.contacts(dt)
    expect(ref.calls[1]).toMatchObject({ detail: 'Source', player: 'R1', points: 5 })
    expect(game.match.score).toBe(10)
    expect(game.away!.match.score).toBe(0)
  }
})

test('contact through a controlled Note is protected, an unrelated loose Note is not', () => {
  const { a, b, game, ref } = fixture()
  Object.assign(a, { x: 2, z: 0.7 })
  Object.assign(b, { x: 2, z: 0.7 + 2 * b.half + 0.08 })
  const n = floorNote(88, { x: 2, z: 0.7 + a.half })
  game.notes.push(n)
  ref.contacts(dt)
  expect(ref.calls).toHaveLength(0)
  n.state = 'intake'
  game.home.lead.held = n
  ref.contacts(dt)
  expect(ref.calls).toMatchObject([{ rule: 'G423', detail: 'Amp' }])
})

test('Podium protection hands off to the entire Stage at 20 seconds remaining', () => {
  for (const side of sides) {
    const { a, b, game, ref } = fixture(side, ENDGAME_START - dt)
    const pad = markingsFor[side].podium
    Object.assign(a, { x: pad.x - sign(side) * a.half, z: pad.z })
    Object.assign(b, { x: a.x - sign(side) * 2 * a.half, z: a.z })
    expect(onPodium(side, a)).toBeTrue()
    ref.contacts(dt)
    expect(ref.calls).toMatchObject([{ rule: 'G422', player: 'R1' }])
    Object.assign(a, STAGES[side].center)
    Object.assign(b, { x: a.x, z: a.z + 2 * a.half })
    expect(protectedContact(side, a, b, false)).toBeUndefined()
    expect(protectedContact(side, a, b, false, true)?.rule).toBe('G424')
    ref.contacts(dt)
    expect(ref.calls).toHaveLength(1)
    game.match.elapsed = game.away!.match.elapsed = ENDGAME_START
    ref.contacts(dt)
    expect(ref.calls[1]).toMatchObject({ rule: 'G424', player: 'R1', awarded: side, points: 10 })
    expect(game.match.score).toBe(15)
    expect(game.match.ensembleAwarded).toBeTrue()
    expect(game.away!.match.ensembleAwarded).toBeFalse()
    const outside = { ...a, x: X(side, 7.2) }
    expect(overlaps(outside, STAGES[side].zone)).toBeFalse()
    expect(protectedContact(side, outside, b, true)?.rule).toBe('G424')
  }
})

test('G420 pin count pauses, resumes, escalates, and resets on displacement or a reversal', () => {
  const { a, b } = fixture()
  Object.assign(a, { x: 4, z: 1 })
  Object.assign(b, { x: 4 + 2 * a.half, z: 1 })
  const p = new PinCount()
  const tick = (t: number, reverse = false) => p.update(t, a, b, true, reverse)
  tick(0)
  expect(tick(5)).toBeUndefined()
  expect(tick(5.1)).toBe(2)
  b.x += 2
  tick(6)
  b.x -= 2
  tick(10)
  expect(tick(14)).toBeUndefined()
  expect(tick(14.1)).toBe(5)
  a.z = b.z = 3
  tick(15)
  tick(20.1)
  expect(tick(21)).toBeUndefined()
  expect(tick(25, true)).toBeUndefined()
  expect(tick(27)).toBeUndefined()
  expect(tick(32.1)).toBe(2)
})

test('park uses each final bumper and excludes an already elevated climber', () => {
  const { a, b } = fixture()
  Object.assign(a, STAGES.blue.center)
  Object.assign(b, { x: wingEdge + b.half - 0.01, z: a.z })
  for (const climb of [true, false]) {
    const m = new Match2024()
    if (climb) m.endgame = 'climb'
    m.tick(150, a, [b])
    expect(m.parks).toBe(climb ? 1 : 2)
    expect(m.score).toBe(climb ? 4 : 2)
  }
})

test('Q149 transfers responsibility for a real collision that sends a second Note home', () => {
  for (const side of sides) {
    const g = new Game2024({ side, traffic: false, mode: 'manual' })
    skipTo(g, 30)
    place(g, g.home.lead, { x: X(side, 12), z: 6 })
    const ref = g.referee
    const first = lay(g, { x: X(side, wingEdge + 0.9), z: 2 }, [-sign(side) * 5, 0, 0])
    const second = lay(g, { x: X(side, wingEdge + NOTE_RADIUS + 0.03), z: 2 })
    ref.release(first, g.robot)
    g.step(tick)
    expect(ref.calls).toHaveLength(0)
    g.step(0.6)
    expect(X(side, second.x)).toBeLessThan(wingEdge + NOTE_RADIUS)
    expect(ref.calls).toMatchObject([{ rule: 'G414', points: 2, player: '1414' }])
    g.step(1)
    expect(ref.calls).toHaveLength(1)
  }
})
