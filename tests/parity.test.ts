// One robot, one piece, one place to start and one set of orders give the same result
// in multiplayer, in solo and in Auto. Multiplayer plays first. Only what its motors
// were asked for is written down, and the other two robots are asked the same. Where
// they drive, how their arms trail and what the piece does is up to the engine.
import { afterAll, expect, test } from 'bun:test'
import { bit, idle } from '../src/2023/team/controls'
import { gridGoal } from '../src/2023/team/alignment'
import { Hand } from '../src/2023/team/hand'
import { preload } from '../src/2023/pieces/play'
import {
  carryPose,
  isRow as row,
  technique,
  usualHold,
  type Job,
} from '../src/2023/pieces/technique'
import { RAD, type Piece, type Pose } from '../src/2023/kinematics'
import { carbon, PieceField, slice, type Order } from '../src/2023/pieceField'
import type { Match } from '../src/2023/match'
import { defaults } from '../src/2023/motion'
import { Solo } from '../src/2023/solo'
import { clearFloor, crewed } from './teamSetup'
import { stop, type Twist } from '../src/2023/physics'
import type { RigidRobot, Simulation, Vec3 } from '../shared/physics/rigid'

const { hypot } = Math
const isRow = (task: string) => row(task as Job)
type Tick = {
  /** Asked of the wheels, and of the joints by the end of the tick. */
  drive: Twist
  arm: number[]
  own: { x: number; z: number; yaw: number }
  joints: number[]
  treads: number[]
  /** What the operator's hand was after, and whether it let go in this tick. */
  task: Hand['task']
  released: boolean
  piece?: { at: Vec3; held: boolean }
}
type Script = {
  piece: Piece
  start: { x: number; z: number; yaw: number }
  /** Already in the hand, or lying here. */
  loaded: boolean
  lying?: Vec3
  ticks: Tick[]
  node?: number
}
const games: { dispose(): void }[] = []
afterAll(() => games.forEach((g) => g.dispose()))

/** Play it in multiplayer. `drive` returns the buttons and the forward stick. */
function multiplayer(
  piece: Piece,
  start: Script['start'],
  { loaded = false, lying }: { loaded?: boolean; lying?: Vec3 },
  seconds: number,
  drive: (t: number, held: boolean) => { buttons?: number; forward?: number; right?: number },
): Script {
  const { game, seats, tick } = crewed()
  games.push(game)
  clearFloor(game)
  // Five others stand far away, on the red side.
  for (let i = 1; i < 6; i++) game.place(i, { x: -3 - 0.9 * i, z: -2.2, yaw: 0 })
  game.place(0, start, loaded ? piece : undefined)
  game.robots[0].mode = piece
  const id = loaded
    ? game.world.robots[0].held[0].id
    : lying && game.world.add(piece, { position: lying })
  const ticks: Tick[] = []
  // Listen in on the orders that go to the engine.
  const { simulation } = game as unknown as { simulation: Simulation }
  const step = simulation.step.bind(simulation)
  let asked = stop
  simulation.step = (requests) => {
    asked = { ...requests[0] }
    step(requests)
  }
  let had = loaded
  for (let k = 0; k < seconds / slice; k++) {
    const { buttons = 0, forward = 0, right = 0 } = drive(k * slice, had)
    seats[0] = { driver: { ...idle().drive, forward, right }, operator: buttons }
    tick(1)
    const rigid = game.world.robots[0]
    const { x, z, yaw } = rigid.chassis
    const state = id === undefined ? undefined : game.world.get(id)
    const held = state?.holder === 0
    ticks.push({
      drive: asked,
      arm: setpoint(rigid),
      own: { x, z, yaw },
      joints: [...rigid.joints],
      treads: [...rigid.treads],
      task: game.robots[0].task,
      released: false,
      piece: state && { at: [...state.position], held },
    })
    had = held
  }
  // The wheels reverse a moment before the piece comes free of them.
  const lets = ticks.findIndex(
    ({ treads, task }) => isRow(task) && treads.some((v) => Math.abs(v) > 0.01),
  )
  if (lets >= 0) ticks[lets].released = true
  const { scores } = (game as unknown as { grid(i: number): Match }).grid(0)
  const node = scores.keys().next().value
  return { piece, start, loaded, lying, ticks, node }
}

/** Where the controllers of an arm want its joints at this moment. */
const setpoint = (robot: RigidRobot) =>
  (robot as unknown as { state: { motion: { axes: { q: number }[] } } }).state.motion.axes.map(
    ({ q }) => q,
  )

/** Set up the same robot and piece on a field of its own. */
function setUp(field: PieceField, { piece, start, loaded, lying }: Script) {
  const { world } = field
  for (const p of world.pieces)
    if (p.holder === undefined && p.gate === undefined) world.remove(p.id)
  const carry = loaded ? carryPose(carbon, piece) : carbon.poses.stow
  const [a, b, c] = carry.map((v) => v / RAD)
  const q: Pose = [a, b, c, start.x, start.z]
  field.place(start, q)
  if (!loaded) return lying && world.add(piece, { position: lying })
  const id = preload(world, field.robot, piece, usualHold(carbon, piece))
  // The wheels have to close on it first, as they have in a match.
  for (let i = 0; i < 0.6 / slice; i++) field.step({ drive: stop })
  return id
}
type Result = { own: Tick['own']; joints: number[]; at?: Vec3; held: boolean }[]
const outcome = (field: PieceField, id?: number) => {
  const state = id === undefined ? undefined : field.world.get(id)
  const { x, z, yaw } = field.robot.chassis
  return {
    own: { x, z, yaw },
    joints: [...field.robot.joints],
    at: state && ([...state.position] as Vec3),
    held: state?.holder === 0,
  }
}

/** Solo: multiplayer's own hand, given the same presets at the same ticks. */
function solo(script: Script) {
  const c = { ...defaults, piece: script.piece }
  const s = new Solo(c, script.start)
  games.push({ dispose: () => s.free() })
  const id = setUp(s.field, script)
  Object.assign(s, { hand: new Hand(s.field.robot, script.piece) })
  const seen: Result = []
  let was: Hand['task'] = 'stow'
  for (const { drive, task, released } of script.ticks) {
    // Multiplayer reads its buttons before it moves anything, and so does this.
    if (released) s.hand.release(s.field.time)
    else if (task !== was && !s.hand.exit) s.hand.aim(task, script.piece)
    was = task
    s.advance(slice, () => drive)
    seen.push(outcome(s.field, id))
  }
  return { seen, node: s.field.board.nodes.findIndex(Boolean), field: s.field }
}

/** Auto: the arm and wheels of a plan, tick by tick, through orders. */
function auto(script: Script) {
  const field = new PieceField()
  games.push({ dispose: () => field.free() })
  const id = setUp(field, script)
  const seen: Result = []
  const fastest = Math.max(...carbon.rollers.map((r) => r.speed))
  let wheels: Order['wheels'] = script.loaded ? script.piece : 'stop'
  let was: Hand['task'] = 'stow'
  for (const { drive, arm, own, task, released } of script.ticks) {
    const how = task === 'stow' ? undefined : technique(carbon, task, script.piece)!
    if (released) wheels = { eject: 'high', kind: script.piece, speed: how!.eject * fastest }
    else if (task === 'stow' && was !== 'stow')
      wheels = field.held ? { intake: script.piece, share: 0 } : 'stop'
    else if (task !== was && !isRow(task)) wheels = { intake: script.piece, share: how!.intake }
    was = task
    field.step({ drive, q: [...arm.map((v) => v / RAD), own.x, own.z] as Pose, wheels })
    seen.push(outcome(field, id))
  }
  return { seen, node: field.board.nodes.findIndex(Boolean), field }
}

/** How far apart the piece is, tick by tick, and when it was taken or let go. */
function compare(script: Script, seen: Result) {
  const robots = script.ticks.map(({ own, joints }, i) => {
    const ours = seen[i]
    return {
      base: hypot(own.x - ours.own.x, own.z - ours.own.z),
      arm: Math.max(...joints.map((v, k) => Math.abs(v - ours.joints[k]))) / RAD,
    }
  })
  const gaps = script.ticks.map(({ piece }, i) => {
    const { at } = seen[i]
    return piece && at ? hypot(...at.map((v, k) => v - piece.at[k])) : 0
  })
  const change = (list: { held: boolean }[]) =>
    list.flatMap((v, i) => (i && v.held !== list[i - 1].held ? [i] : []))
  const theirs = change(script.ticks.map(({ piece }) => ({ held: !!piece?.held })))
  return { gaps, robots, theirs, ours: change(seen) }
}

const node = (id: number, piece: Piece) => gridGoal(0, id, piece, carbon)!
const cases: [string, () => Script][] = [
  [
    'a cone placed on a high post',
    () =>
      multiplayer('cone', node(0, 'cone'), { loaded: true }, 4, (t) => ({
        buttons: t > 0.2 && t < 0.5 ? bit('high') : t > 1.6 && t < 1.8 ? bit('place') : 0,
        forward: t > 2.6 ? 0.2 : 0,
      })),
  ],
  [
    'a cube placed on a middle shelf',
    () =>
      multiplayer('cube', node(10, 'cube'), { loaded: true }, 4, (t) => ({
        buttons: t > 0.2 && t < 0.5 ? bit('mid') : t > 1.6 && t < 1.8 ? bit('place') : 0,
        forward: t > 2.6 ? 0.2 : 0,
      })),
  ],
  [
    'a cube driven onto on the carpet',
    () =>
      multiplayer(
        'cube',
        { x: -6, z: 0.4, yaw: 0 },
        { lying: [-4.3, 0.121, 0.4] },
        6,
        (t, held) => ({
          buttons: t > 0.1 && t < 0.4 ? bit('ground') : 0,
          // Carbon's driver faces the red wall, so a forward stick drives at +x.
          forward: t > 0.8 && !held && t < 3 ? -0.3 : 0,
        }),
      ),
  ],
]
test.each(cases)('%s goes the same way in every mode', (_, play) => {
  const script = play()
  const states = script.ticks.map((t) => !!t.piece?.held)
  // The script itself has to do something worth comparing.
  expect(new Set(states).size).toBe(2)
  if (script.loaded) expect(script.node).toBeDefined()
  for (const mode of [solo, auto]) {
    const { seen, node } = mode(script)
    const { gaps, robots, theirs, ours } = compare(script, seen)
    expect(ours.length).toBe(theirs.length)
    ours.forEach((tick, i) => expect(Math.abs(tick - theirs[i])).toBeLessThanOrEqual(8))
    // The same robot, to two millimetres and half a degree, for as long as its orders
    // are the same. Solo's own hand decides by itself when to come down on a piece, and
    // folds a tick sooner after letting go.
    const same = robots.slice(0, mode === auto ? undefined : script.loaded ? theirs[0] : 90)
    expect(Math.max(...same.map((r) => r.base))).toBeLessThan(2e-3)
    expect(Math.max(...same.map((r) => r.arm))).toBeLessThan(0.5)
    expect(Math.max(...robots.map((r) => r.base))).toBeLessThan(0.03)
    // And the same piece, to a few millimetres until it first touches something new. A
    // bounce can then go its own way for a moment, because the rest of the field is not
    // the same. It ends in the same place, give or take how a cone hangs.
    const { at: rest } = script.ticks[0].piece!
    const touched = script.loaded
      ? theirs[0]
      : script.ticks.findIndex(
          ({ piece }) => hypot(...piece!.at.map((v, k) => v - rest[k])) > 0.002,
        )
    expect(touched).toBeGreaterThan(60)
    expect(Math.max(...gaps.slice(0, touched))).toBeLessThan(0.008)
    expect(Math.max(...gaps)).toBeLessThan(script.loaded ? 0.25 : 0.5)
    // A cube on a shelf rolls on to either side of it.
    expect(gaps.at(-1)).toBeLessThan(script.piece === 'cube' && script.loaded ? 0.25 : 0.07)
    expect(node).toBe(script.node ?? -1)
  }
})

test('solo and Auto step the world the way multiplayer does', () => {
  // Nothing but the engine, the field and play.ts decides what a piece does, so
  // a world that is only stepped has to agree to the last bit.
  const field = new PieceField()
  const { game, tick } = crewed()
  games.push(game, { dispose: () => field.free() })
  clearFloor(game)
  for (const p of field.world.pieces)
    if (p.holder === undefined && p.gate === undefined) field.world.remove(p.id)
  const drop = { position: [-4.1, 1.2, 0.7] as Vec3, rotation: [0.2, 0.1, 0.3, 0.927] as const }
  const ids = [game.world, field.world].map((w) =>
    w.add('cone', { position: drop.position, rotation: [...drop.rotation] }),
  )
  for (let k = 0; k < 90; k++) {
    tick(1)
    field.step({ drive: stop, wheels: 'stop' })
    const [a, b] = [game.world.get(ids[0])!, field.world.get(ids[1])!]
    expect([...b.position, ...b.rotation]).toEqual([...a.position, ...a.rotation])
  }
})
