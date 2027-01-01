// Driving by hand. One button works the arm as in multiplayer, holding the align
// key lines the robot up, and the pieces are Auto's.
import { afterEach, expect, test } from 'bun:test'
import { Driver } from '../src/2023/drive'
import { idOf, nodeInfo } from '../src/2023/match'
import { BUMPER, GRID, defaults, extent, plan, startingBase, type Config } from '../src/2023/motion'
import { viewAt } from '../src/2023/pieceView'
import { lying } from '../src/2023/recovery'
import { checkRoute } from '../src/2023/rejoin'
import { Solo } from '../src/2023/solo'
import { chuteGoal, gridGoal, onCarpet, shelfGoal } from '../src/2023/team/alignment'
import { carbon, slice } from '../src/2023/pieceField'
import { rigged } from '../src/2023/pieces/technique'
import { bodyOf, type Piece } from '../src/2023/kinematics'
import { FIELD_MAX_Z, FIELD_MIN_Z } from '../src/2023/fieldLayout'
import { stop, type Base } from '../src/2023/physics'
import type { Quat, Vec3 } from '../shared/physics/rigid'

const { cos, hypot, PI, sin } = Math
const spec = rigged(carbon)
const input = {
  forward: 0,
  right: 0,
  turn: 0,
  lock: false,
  zero: false,
  balance: false,
  drop: false,
}
const made: Solo[] = []
afterEach(() => made.splice(0).forEach((s) => s.free()))

type Spot = { x: number; z: number; yaw: number }
/** A driver on an empty field, `back` metres before a spot and a little off. */
function at(c: Config, spot: Spot, back = 0.5, off = 0.1) {
  const driver = new Driver()
  const base = {
    x: spot.x - back * cos(spot.yaw) - off * sin(spot.yaw),
    z: spot.z - back * sin(spot.yaw) + off * cos(spot.yaw),
    yaw: spot.yaw + 0.08,
  }
  const solo = new Solo(c, base)
  made.push(solo)
  driver.read(solo.body)
  let now = 0
  /** Hold the align key until something is so, at most this long. */
  function until(done: () => boolean, most: number, { align = true, vx = 0, node = 0 } = {}) {
    const end = now + most
    while (now < end && !done()) {
      const aid = align ? solo.assist(solo.body, { ...input, align }, node) : undefined
      solo.advance(
        slice,
        (own) =>
          driver.ask(c, new Set(), {
            aid: aid ?? { vx, vz: 0, omega: 0 },
            ease: (goal) => solo.easeIn(own, goal),
          }),
        undefined,
        () => driver.read(solo.body, field.modules),
      )
      now += slice
    }
    return done()
  }
  const { field } = solo
  return { solo, driver, until, time: () => now }
}
const config = (piece: Piece, source: Config['source'], node = piece === 'cone' ? 0 : 1) => ({
  ...defaults,
  piece,
  source,
  toss: true,
  seed: 7,
  ...nodeInfo(node),
})

test('the live camera holds the first solved pose when its rolling tape restarts', () => {
  const { solo } = at(config('cone', 'floor'), { x: -4, z: 1, yaw: 0 })
  const { field } = solo
  const still = () => ({ vx: 0, vz: 0, omega: 0 })
  field.restart()
  const start = field.time
  for (const fraction of [0, 0.5, 0.49]) {
    solo.advance(fraction * slice, still)
    expect(field.time).toBe(start)
    expect(solo.displayTime).toBe(start)
    expect(viewAt(field.tape, solo.displayTime)).toEqual(viewAt(field.tape, start))
  }
  solo.advance(0.51 * slice, still)
  expect(field.time).toBeCloseTo(start + slice, 10)
  expect(solo.displayTime).toBeCloseTo(start + slice * 0.5, 10)
})

test('one press and the align key collect a piece from every place', () => {
  const lying = { x: -4, z: 0.4 }
  const front = { x: lying.x - 0.85, z: lying.z, yaw: 0 }
  for (const [piece, source, spot] of [
    ['cone', 'low', chuteGoal(0, spec)!],
    ['cone', 'high', shelfGoal(0, 'cone', spec)!],
    ['cube', 'high', shelfGoal(0, 'cube', spec)!],
    ['cone', 'floor', front],
    ['cube', 'floor', front],
  ] as const) {
    const c = config(piece, source)
    const { solo, until } = at(c, 'at' in spot ? { ...spot.at, yaw: spot.yaw } : spot)
    if (source === 'floor')
      solo.pieces.add.push({
        kind: piece,
        position: [lying.x, piece === 'cone' ? 0 : 0.121, lying.z],
      })
    expect(solo.held).toBeUndefined()
    solo.press(c, 0)
    expect(solo.tucked).toBeFalse()
    expect(until(() => !!solo.held, 9)).toBeTrue()
    expect(solo.held).toBe(piece)
    // It folds up by itself and keeps the piece.
    expect(until(() => solo.tucked, 4)).toBeTrue()
    expect(solo.held).toBe(piece)
  }
})

test('two presses score in every row, and the board hears of it from the field', () => {
  for (const [piece, node] of [
    ['cone', 0],
    ['cone', 9],
    ['cone', 18],
    ['cube', 1],
    ['cube', 10],
    ['cube', 19],
  ] as const) {
    const c = config(piece, 'low', node)
    const { at: spot, yaw } = gridGoal(0, node, piece, spec)!
    const { solo, until } = at(c, { ...spot, yaw }, 0.45)
    solo.load(piece)
    expect(until(() => solo.held === piece, 1, { align: false })).toBeTrue()
    solo.press(c, c.row)
    expect(until(() => solo.lined, 7, { node })).toBeTrue()
    solo.news()
    solo.press(c, c.row)
    const news: ReturnType<Solo['news']> = []
    const counted = () => (news.push(...solo.news()), news.some((e) => e.type === 'scored'))
    // It counts once no robot touches it, so let go, fold and drive away.
    expect(until(() => !solo.held && solo.tucked, 4, { align: false })).toBeTrue()
    expect(until(counted, 4, { align: false, vx: -0.5 })).toBeTrue()
    expect(news.find((e) => e.type === 'scored')).toMatchObject({ node, kind: piece })
    expect(solo.held).toBeUndefined()
  }
})

test('a planned run waits until the wheels have closed on a preloaded piece', () => {
  for (const piece of ['cone', 'cube'] as const) {
    const c = config(piece, 'low')
    const { solo, until } = at(c, { x: -5, z: 0, yaw: 0 }, 0, 0)
    until(() => false, 0.1, { align: false })
    expect(solo.tucked).toBeTrue()
    solo.load(piece)
    expect(solo.held).toBeUndefined()
    expect(solo.tucked).toBeFalse()
    // A new lineup hands the field on before the next frame.
    const next = new Solo(c, { x: -5, z: 0, yaw: 0.08 }, solo.memory())
    made.push(next)
    expect(next.tucked).toBeFalse()
    expect(until(() => solo.tucked, 1.5, { align: false })).toBeTrue()
    expect(solo.held).toBe(piece)
  }
})

test('a second press before the piece is in folds the arm again', () => {
  const c = config('cube', 'high')
  const { solo, until } = at(c, { x: -8, z: 0, yaw: 0 })
  solo.press(c, 0)
  until(() => solo.hand.ready, 2, { align: false })
  expect(solo.tucked).toBeFalse()
  solo.press(c, 0)
  expect(until(() => solo.tucked, 3, { align: false })).toBeTrue()
  expect(solo.held).toBeUndefined()
})

test('driving through a row of cones shoves them, and they come to rest', () => {
  const c = config('cube', 'high')
  const { solo, driver, until } = at(c, { x: -9, z: 0, yaw: -0.08 }, 0, 0)
  const row = [-0.25, 0, 0.25].map((z, i) => ({ x: -7.4 + 0.2 * i, z }))
  for (const { x, z } of row) solo.pieces.add.push({ kind: 'cone', position: [x, 0, z] })
  until(() => false, 0.1, { align: false })
  const cones = () =>
    solo.field.world.pieces.filter((p) => p.kind === 'cone' && p.position[0] > -7.6)
  const ids = cones()
    .filter((p) => p.position[0] < -6.8 && Math.abs(p.position[2]) < 0.4)
    .map((p) => p.id)
  expect(ids).toHaveLength(3)
  until(() => driver.pose.x > -6.6, 4, { align: false, vx: 2.4 })
  const front = driver.pose.x + BUMPER
  for (const id of ids) {
    const { position } = solo.field.world.get(id)!
    // Ahead of the bumper or off to a side of it, never inside the robot.
    const ahead = position[0] > front - 0.02
    expect(ahead || Math.abs(position[2] - driver.pose.z) > BUMPER - 0.02).toBeTrue()
    expect(position[0]).toBeGreaterThan(-7.4)
  }
  until(() => false, 3, { align: false })
  for (const id of ids) {
    const { velocity, position } = solo.field.world.get(id)!
    expect(hypot(...velocity)).toBeLessThan(0.02)
    expect(position[1]).toBeGreaterThan(-0.002)
  }
  // The driver can pick up any of them from here.
  expect(onCarpet(solo.field.world.pieces).filter((l) => ids.includes(l.id))).toHaveLength(3)
})

/** Have the robot fetch the only piece on the carpet, as the Intake button does. */
function fetched(piece: Piece, position: Vec3, rotation: Quat, base: Base) {
  const c = config(piece, 'low')
  const solo = new Solo(c, base)
  made.push(solo)
  const { world } = solo.field
  for (const p of world.pieces)
    if (p.holder === undefined && p.gate === undefined) world.remove(p.id)
  const id = world.add(piece, { position, rotation })
  for (let t = 0; t < 2; t += slice) solo.advance(slice, () => stop)
  const goal = lying(c, bodyOf(piece, world.get(id)!), id)
  const camera = { seed: 0, frames: [], elapsed: 0 }
  const memory = { camera, peers: [], field: solo.memory() }
  const command = plan(goal, { mode: 'pickup', ...base })
  const run = checkRoute(command, () => [], 0, true, undefined, memory as never).plan
  return run.sample(run.total).held
}
const upright: Quat = [0, 0, 0, 1]

test('the robot backs away from the rail with a cone, whose base swings out as it folds', () => {
  for (const [edge, side] of [
    [FIELD_MAX_Z, -1],
    [FIELD_MIN_Z, 1],
  ])
    for (const gap of [0.13, 0.16, 0.2, 0.25])
      for (const x of [-6.2, -4.4]) {
        const base = { x: -5.3, z: edge + side * 1.8, yaw: 0.4 }
        expect(fetched('cone', [x, 0.01, edge + side * gap], upright, base)).toBeTrue()
        expect(fetched('cube', [x, 0.13, edge + side * gap], upright, base)).toBeTrue()
      }
})

test('a cone on its side is taken by its point, from wherever the robot starts', () => {
  const h = Math.SQRT1_2
  for (let k = 0; k < 8; k++) {
    const a = (k * PI) / 4
    const base = { x: -5.5 + 1.8 * cos(a), z: 1.3 + 1.8 * sin(a), yaw: a + PI }
    expect(fetched('cone', [-5.5, 0.12, 1.3], [h, 0, 0, h], base)).toBeTrue()
  }
})

test('a piece that went over the rail is out of the match', () => {
  const inside = { x: -5, z: FIELD_MAX_Z - 0.15 },
    outside = { x: -5, z: FIELD_MAX_Z + 0.3 }
  const solo = new Solo(config('cube', 'low'), { x: -8, z: 2, yaw: 0 })
  made.push(solo)
  const { world } = solo.field
  const [near, over] = [inside, outside].map(({ x, z }) =>
    world.add('cube', { position: [x, 0.13, z] }),
  )
  world.advance(1)
  const ids = onCarpet(world.pieces).map((p) => p.id)
  expect(ids).toContain(near)
  expect(ids).not.toContain(over)
  const goal = lying(config('cube', 'low'), bodyOf('cube', world.get(over)!), over)
  expect(() => plan(goal, { mode: 'pickup', x: -5, z: 3.6, yaw: PI / 2 })).toThrow('off the field')
})

test('Auto carries on with the field a driver leaves, and hands it back', () => {
  const c = config('cone', 'low', 0)
  const { solo, driver, until } = at(c, { ...chuteGoal(0, spec)!.at, yaw: PI / 2 })
  solo.press(c, 0)
  expect(until(() => !!solo.held && solo.tucked, 12)).toBeTrue()
  const id = solo.hand.held!.id
  const { x, z, yaw } = driver.pose
  const memory = { camera: undefined, peers: [], field: solo.memory() }
  const next = plan(c, { mode: 'score', x, z, yaw, across: solo.across })
  const run = checkRoute(next, () => [], 0, true, undefined, memory as never).plan
  expect(run.pieces!.piece.id).toBe(id)
  const before = viewAt(solo.field.tape, solo.field.time).pieces.find((p) => p.id === id)!
  const after = run.recorded(0).tape.track.piece(id, run.recorded(0).time)!
  after.position.forEach((v, i) => expect(v).toBeCloseTo(before.at[i], 2))
  expect(run.landed).toBe(idOf(run.c))
  // And back again. The cone stays on its post, and the robot is where it was.
  const base = startingBase(c)
  const taken = new Solo(c, base, run.historyAt!(run.total)!.field)
  made.push(taken)
  expect(taken.held).toBeUndefined()
  expect(taken.field.world.get(id)!.position[0]).toBeGreaterThan(1.5)
  taken.advance(slice, () => stop)
  expect(taken.news().some((e) => e.type === 'lost')).toBeFalse()
})

test('a robot whose bumper is pressed against the grid can still plan its way out', () => {
  // Another robot pushed it there, a little askew, and the foam has given way.
  for (const [x, yaw] of [
    [1.1262, -0.0508],
    [1.126, 0],
    [1.1, 0.05],
  ])
    for (const source of ['low', 'high'] as const)
      for (const moveArmWhileDriving of [true, false]) {
        const c: Config = { ...defaults, source, seed: 2162952, moveArmWhileDriving }
        expect(x + extent(yaw)).toBeGreaterThan(GRID)
        const p = plan(c, { mode: 'cycle', x, z: 1.1027, yaw })
        // Straight out first, and only then any turn.
        const [first] = p.phases
        expect(first.name).toBe('Turn space')
        const clear = p.robot(first.end)
        expect(clear.q[3] + extent(clear.yaw)).toBeLessThan(GRID)
        expect(clear.yaw).toBeCloseTo(yaw, 6)
        expect(p.flight.scored).toBeTrue()
      }
})
