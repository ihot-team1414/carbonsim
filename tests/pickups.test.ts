// Collecting. The player lets go, the piece falls, slides or lies there, and the
// wheels take it if the robot has put them in the right place.
import { expect, test } from 'bun:test'
import { FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X, LOW_X, LOW_Z } from '../src/2023/fieldLayout'
import { pressed, type PieceRecord } from '../src/2023/handling'
import { idOf } from '../src/2023/match'
import {
  blocked,
  BUMPER,
  defaults,
  extent,
  grip,
  minReach,
  plan,
  startingBase,
  type Config,
  type Pose,
} from '../src/2023/motion'
import { PieceField, slice } from '../src/2023/pieceField'
import { startOf, supply, tipsIn } from '../src/2023/practice'
import { recoverPiece } from '../src/2023/recovery'
import { checkRoute } from '../src/2023/rejoin'
import { scoreRequest } from '../src/2023/scoring'
import { keeper } from './soloDrive'

const { abs, cos, hypot, max, min, sin } = Math
const alone = () => []
const solve = (c: Config, mode: 'pickup' | 'cycle' = 'pickup') =>
  checkRoute(plan(c, { mode, ...startingBase(c) }), alone, 0, true).plan
const eventsOf = (p: ReturnType<typeof solve>) => {
  const { tape, piece } = p.pieces!
  return (type: string) => {
    const e = tape.events.find((e) => e.type === type && e.piece === piece.id)
    return e && e.time - piece.origin
  }
}

test('a cone slides down the chute point first into the wheels', () => {
  const c = { ...defaults, seed: 0 }
  expect(tipsIn(c)).toBe(true)
  const p = solve(c)
  const at = eventsOf(p)
  const gone = at('released')!,
    held = at('held')!
  // The player waits until the robot is there, then the slide takes its time.
  expect(held - gone).toBeWithin(0.35, 0.9)
  const { tape, piece } = p.pieces!
  const path = (t: number) => tape.track.piece(piece.id!, piece.origin + t)!
  let previous = path(gone).position
  for (let t = gone + 2 * slice; t < held; t += 2 * slice) {
    const { position, rotation: q } = path(t)
    // Down and out of the wall, all the way, with the point ahead of the base.
    expect(position[1]).toBeLessThan(previous[1] + 0.004)
    expect(position[2]).toBeLessThan(previous[2] + 0.004)
    expect(abs(position[0] - LOW_X)).toBeLessThan(0.12)
    const point = 2 * (q[1] * q[2] + q[0] * q[3])
    expect(point).toBeLessThan(-0.3)
    previous = position
  }
  // The hand reaches a little way into the opening for it.
  expect(previous[2]).toBeLessThan(LOW_Z + 0.06)
  let travel = 0,
    before = p.sample(0)
  for (let t = 0; t < p.total; t += 0.01) {
    const s = p.sample(t)
    for (let i = 0; i < 3; i++) travel += abs(s.q[i] - before.q[i])
    expect(blocked(s.q, c, s.held)).toBe('')
    // The wheels are still spinning up in the very first tick.
    if (t > 0.015) expect(p.forces(t).usage).toBeLessThanOrEqual(1.001)
    before = s
  }
  // A short reach. The chute brings the cone most of the way.
  expect(travel).toBeLessThan(140)
  expect(p.sample(p.total)).toMatchObject({ held: true })
  expect(p.total).toBeLessThan(2.6)
})

test('the player never lets go in quite the same way, and the wheels take it each time', () => {
  const runs = [625, 773, 1065, 1163, 1330, 1414].map((seed) => solve({ ...defaults, seed }))
  const spread = (values: number[]) => max(...values) - min(...values)
  for (const p of runs) expect(p.sample(p.total).held).toBe(true)
  const slides = runs.map((p) => eventsOf(p)('held')! - eventsOf(p)('released')!)
  expect(spread(slides)).toBeGreaterThan(0.01)
  const seats = runs.map((p) => p.sample(p.total).grasp!.position[2])
  expect(spread(seats)).toBeGreaterThan(0.01)
  // Each robot remembers where its own cone sits, and docks to suit.
  for (const p of runs) expect(abs(p.sample(p.total).grasp!.position[2])).toBeLessThan(0.12)
})

test('the hand fits the chute from 3 cm off, and a cone at 32 cm drops to the carpet', () => {
  for (const sign of [-1, 1]) {
    const near = solve({ ...defaults, seed: 0, feedError: sign * 0.03 })
    expect(near.sample(near.total).held).toBe(true)
    const wide = solve({ ...defaults, seed: 0, feedError: sign * 0.32 })
    expect(wide.missed).toBe(true)
    const end = wide.sample(wide.total)
    expect(end.held).toBe(false)
    // It fell in front of the wall and lies there, clear of our own bumpers.
    expect(end.cargo[1]).toBeLessThan(0.35)
    expect(end.cargo[2]).toBeWithin(4, LOW_Z)
    const { loose, source } = recoverPiece(wide)
    expect(source).toBe('floor')
    expect([loose!.x, loose!.z]).toEqual([end.cargo[0], end.cargo[2]])
  }
})

test('every source feeds every row', () => {
  const missed: string[] = []
  for (const source of ['low', 'high', 'floor'] as const)
    for (const piece of ['cone', 'cube'] as const)
      for (const row of [0, 1, 2]) {
        const col = piece === 'cube' ? 1 : 0
        const c = { ...defaults, seed: 5, source, piece, row, col, toss: true }
        const p = solve({ ...c, distance: minReach(piece) }, 'cycle')
        const at = eventsOf(p)
        expect(at('held')!).toBeLessThan(at('dropped')!)
        if (p.landed !== idOf(c)) {
          missed.push(`${source} ${piece} ${row}`)
          expect(p.flight.scored).toBeFalse()
          continue
        }
        expect(at('dropped')!).toBeLessThan(at('scored')!)
        expect(p.settled).toBeCloseTo(at('scored')!, 8)
      }
  // A cone that sits 2 cm further out than usual can tip off its post. Over three
  // seeds that was one delivery in 54.
  expect(missed.length).toBeLessThanOrEqual(1)
}, 90_000)

test('a cube on the carpet goes in at any angle, a little off to either side', () => {
  const c = { ...defaults, seed: 0, piece: 'cube' as const, col: 1, source: 'floor' as const }
  const p = plan({ ...c, distance: minReach('cube') }, { mode: 'pickup' })
  const { cargo } = p.expected(0)
  let caught = 0,
    tries = 0
  for (const degrees of [0, 15, 30, 45, 60, 75])
    for (const off of [-0.04, 0, 0.04]) {
      const from = max(0, p.reachStart - 0.2)
      const start = startOf(p, from)
      const first = p.robot(from).yaw
      const at = { x: start.at.x - off * sin(first), z: start.at.z + off * cos(first), yaw: first }
      const field = new PieceField({ staged: false, own: { ...start, at } })
      const keep = keeper(field)
      const heading = p.robot(p.grab).yaw
      const yaw = heading + (degrees * Math.PI) / 180
      field.world.add('cube', {
        position: [cargo[0], grip('cube'), cargo[2]],
        rotation: [0, -sin(yaw / 2), 0, cos(yaw / 2)],
      })
      const record = { origin: 0, notes: [], press: { from: p.grab + 0.1, to: Infinity } }
      let held = false
      // As long as Auto waits for it.
      for (let t = from; t < p.grab + 1.2 && !held; t += slice) {
        const { q, yaw } = p.robot(min(t, p.grab))
        const [x, z] = [q[3] - off * sin(yaw), q[4] + off * cos(yaw)]
        const arm = pressed([q[0], q[1], q[2], x, z], record, t)
        keep({ x, z, yaw }, { q: arm, wheels: t < p.reachStart ? 'stop' : 'cube' })
        held = !!field.held
      }
      field.free()
      tries++
      if (held) caught++
    }
  expect(caught).toBeGreaterThanOrEqual(tries - 1)
})

test('a cube that still turns in the wheels is already held on the way, and scores', () => {
  for (const heading of [197, 287]) {
    const angle = (heading * Math.PI) / 180
    const c: Config = { ...defaults, source: 'floor', side: 1, piece: 'cube', col: 1 }
    const near = { ...c, distance: minReach('cube') }
    const [px, , pz] = supply(near)!.position!
    const from = { x: px - 1.55 * cos(angle), z: pz - 1.55 * sin(angle), yaw: angle - 1.37 }
    const p = checkRoute(plan(near, { mode: 'pickup', ...from }), alone, 0, true).plan
    expect(p.missed).toBe(false)
    // The engine waits until it no longer moves. The robot may have gone on by then.
    for (let t = p.driveStart; t <= p.total; t += slice) expect(p.sample(t).held).toBe(true)
    // The next command knows what is in the hand.
    const next = plan(p.c, scoreRequest(p))
    const q = checkRoute(next, alone, 0, true, undefined, p.historyAt!(p.total)).plan
    expect(q.pieces!.piece.id).toBe(p.pieces!.piece.id!)
    expect(q.sample(0).held).toBe(true)
    expect(q.sample(q.free).held).toBe(false)
    expect(q.landed).toBe(idOf(q.c))
  }
})

test('the hand presses down on a stuck piece smoothly and lets up once the wheels bite', () => {
  const q: Pose = [60, -130, 80, 1, 2]
  const record = (from: number, to: number): PieceRecord => ({
    origin: 0,
    notes: [],
    press: { from, to },
  })
  expect(pressed(q, { origin: 0, notes: [] }, 4)).toBe(q)
  const press = (t: number, to = Infinity) => q[0] - pressed(q, record(1, to), t)[0]
  expect(press(1)).toBe(0)
  expect(press(1.1)).toBeCloseTo(1.5, 8)
  expect(press(5)).toBe(3)
  // Let go early or late, it comes back without a jump.
  for (const to of [1.1, 2]) {
    let before = press(1, to)
    for (let t = 1; t < 3; t += slice) {
      const now = press(t, to)
      expect(abs(now - before)).toBeLessThan(0.3)
      before = now
    }
    expect(press(3, to)).toBe(0)
  }
  expect(pressed(q, record(1, Infinity), 5).slice(1)).toEqual(q.slice(1))
})

for (const [axis, wall] of [
  [2, FIELD_MAX_Z],
  [2, FIELD_MIN_Z],
  [0, GRID],
  [0, HIGH_X],
] as const)
  test(`a cube shoved against ${'x z'[axis]} = ${wall} stays inside and comes to rest`, () => {
    const sign = Math.sign(wall)
    // In front of the grid, and under the double station.
    const at: [number, number, number] =
      axis === 2 ? [-3, 0.121, 0] : [0, 0.121, wall > 0 ? 0.2 : 4.6]
    at[axis] = wall - sign * 0.4
    const turned: [number, number, number, number] = [0, sin(0.4), 0, cos(0.4)]
    const reach = extent(0) + 0.02
    const spot = (gone: number) => {
      const own = { x: at[0], z: at[2], yaw: 0 }
      own[axis ? 'z' : 'x'] = wall - sign * (0.24 + reach + gone)
      return own
    }
    const field = new PieceField({ staged: false, own: { at: spot(0.6) } })
    const keep = keeper(field)
    const id = field.world.add('cube', { position: at, rotation: turned })
    for (let i = 0; i < 260; i++) {
      // A bumper pushes it at the wall as far as it will go, then backs off.
      const gone = i < 90 ? 0.6 * (1 - i / 90) : 0.004 * (i - 90)
      const own = spot(gone)
      keep(own, { q: [106, -157, 142.5, own.x, own.z], wheels: 'stop' })
    }
    const cube = field.world.get(id)!
    expect(sign * cube.position[axis]).toBeLessThan(sign * wall - 0.08)
    expect(sign * cube.position[axis]).toBeGreaterThan(sign * wall - 0.6)
    expect(cube.position[1]).toBeWithin(0.1, 0.2)
    expect(hypot(...cube.velocity)).toBeLessThan(0.02)
    expect(BUMPER).toBeGreaterThan(0.4)
    field.free()
  })
