// One robot, one piece, one pose and one set of commands give the same result in
// multiplayer, in solo and in Auto. Multiplayer plays first. Only what its robot
// was told is written down, and the other two are told the same.
import { afterAll, expect, test } from 'bun:test'
import { bit, idle } from '../src/2023/team/controls'
import { shelfGoal, gridGoal } from '../src/2023/team/alignment'
import type { Hand } from '../src/2023/team/hand'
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
import { defaults } from '../src/2023/motion'
import { Solo } from '../src/2023/solo'
import { clearFloor, crewed, short } from './teamSetup'
import type { Vec3 } from '../shared/physics/rigid'

const { hypot } = Math
const isRow = (task: string) => row(task as Job)
type Tick = {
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
  const node = game.grid(0).scores.keys().next().value as number | undefined
  return { piece, start, loaded, lying, ticks, node }
}

/** Set up the same robot and piece on a field of its own. */
function setUp(field: PieceField, { piece, start, loaded, lying }: Script) {
  const { world } = field
  for (const p of world.pieces)
    if (p.holder === undefined && p.gate === undefined) world.remove(p.id)
  world.swapRobot(0, carbon, loaded ? carryPose(carbon, piece) : 'stow', start)
  if (!loaded) return lying && world.add(piece, { position: lying })
  const id = preload(world, field.robot, piece, usualHold(carbon, piece))
  world.advance(0.6)
  return id
}
type Result = { at?: Vec3; held: boolean }[]
const outcome = (field: PieceField, id?: number) => {
  const state = id === undefined ? undefined : field.world.get(id)
  return { at: state && ([...state.position] as Vec3), held: state?.holder === 0 }
}

/** Solo: multiplayer's own hand, given the same presets at the same ticks. */
function solo(script: Script) {
  const c = { ...defaults, piece: script.piece }
  const s = new Solo(c, script.start)
  games.push({ dispose: () => s.free() })
  const id = setUp(s.field, script)
  s.hand.rigid = s.field.robot
  s.hand.feel(s.field.time)
  const seen: Result = []
  let was: Hand['task'] = 'stow'
  for (const { own, task, released } of script.ticks) {
    // Multiplayer reads its buttons before it moves anything, and so does this.
    if (released) s.hand.release(s.field.time)
    else if (task !== was && !s.hand.exit) s.hand.aim(task, script.piece)
    was = task
    s.advance(slice, { ...own, vx: 0, vz: 0, omega: 0, mass: 52, half: 0.41 }, [])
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
  for (const { own, joints, task, released } of script.ticks) {
    const how = task === 'stow' ? undefined : technique(carbon, task, script.piece)!
    if (released) wheels = { eject: 'high', kind: script.piece, speed: how!.eject * fastest }
    else if (task === 'stow' && was !== 'stow')
      wheels = field.held ? { intake: script.piece, share: 0 } : 'stop'
    else if (task !== was && !isRow(task)) wheels = { intake: script.piece, share: how!.intake }
    was = task
    field.step({ own, q: [...joints.map((v) => v / RAD), own.x, own.z] as Pose, wheels, peers: [] })
    seen.push(outcome(field, id))
  }
  return { seen, node: field.board.nodes.findIndex(Boolean), field }
}

/** How far apart the piece is, tick by tick, and when it was taken or let go. */
function compare(script: Script, seen: Result) {
  const gaps = script.ticks.map(({ piece }, i) => {
    const { at } = seen[i]
    return piece && at ? hypot(...at.map((v, k) => v - piece.at[k])) : 0
  })
  const change = (list: { held: boolean }[]) =>
    list.flatMap((v, i) => (i && v.held !== list[i - 1].held ? [i] : []))
  const theirs = change(script.ticks.map(({ piece }) => ({ held: !!piece?.held })))
  return { gaps, theirs, ours: change(seen) }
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
    const { gaps, theirs, ours } = compare(script, seen)
    expect(ours.length).toBe(theirs.length)
    ours.forEach((tick, i) => expect(Math.abs(tick - theirs[i])).toBeLessThanOrEqual(5))
    // The same to a millimetre until the piece first touches something new. A
    // bounce can then go its own way for a moment, because the rest of the field
    // is not the same, and an arm that folds a few ticks later is half a metre
    // behind. It ends in the same place, give or take how a cone hangs.
    const { at: rest } = script.ticks[0].piece!
    const touched = script.loaded
      ? theirs[0]
      : script.ticks.findIndex(
          ({ piece }) => hypot(...piece!.at.map((v, k) => v - rest[k])) > 0.002,
        )
    expect(touched).toBeGreaterThan(60)
    expect(Math.max(...gaps.slice(0, touched))).toBeLessThan(1e-3)
    expect(Math.max(...gaps)).toBeLessThan(script.loaded ? 0.25 : 0.5)
    // A cube on a shelf rolls on to either side of it.
    expect(gaps.at(-1)).toBeLessThan(script.piece === 'cube' && script.loaded ? 0.25 : 0.07)
    expect(node).toBe(script.node ?? -1)
  }
})

test('solo and Auto step the world the way multiplayer does', () => {
  // Nothing but the engine, the field and play.ts decides what a piece does, so
  // a world that is only stepped has to agree to the last bit.
  const start = short(shelfGoal(0, 'cone', carbon)!, 0.2)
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
    field.step({ own: start, q: [106, -157, 142.5, start.x, start.z], wheels: 'stop', peers: [] })
    const [a, b] = [game.world.get(ids[0])!, field.world.get(ids[1])!]
    expect([...b.position, ...b.rotation]).toEqual([...a.position, ...a.rotation])
  }
})
