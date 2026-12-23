// Carbon doing what it did all season, over and over with small errors. Unless
// told otherwise its pockets are removed, so nothing here can lean on a preferred
// seat. Each trial takes a seed and says whether it worked.
import {
  emptyField,
  loadPhysics,
  RigidWorld,
  type RigidRobot,
  type SavedWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { compose } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import { GRID, LOW_X, LOW_Z } from '../../src/2023/fieldLayout'
import { BUMPER, ik, RAD } from '../../src/2023/kinematics'
import { carbon, chargedUp, nodeRegion, pickup, tray } from '../../src/2023/pieces'

await loadPhysics()
export type Piece = 'cone' | 'cube'
export const bare: RobotSpec = { ...carbon, id: 'carbon without pockets', pockets: [] }

/** A repeatable stream of errors for one trial. */
function errors(seed: number) {
  let s = (seed * 2654435761 + 1013904223) >>> 0
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 3266489917) >>> 0
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32
  }
  for (let i = 0; i < 4; i++) next()
  return {
    /** Even spread either side of zero. */
    off: (most: number) => (2 * next() - 1) * most,
    from: (a: number, b: number) => a + (b - a) * next(),
  }
}
export const reach = (piece: Piece, x: number, y: number, pitch: number) => {
  const q = ik(x, y, pitch, -1, piece)
  if (!q) throw new Error(`Out of reach: ${x}, ${y}`)
  return q.slice(0, 3).map((v) => v * RAD)
}
const ease = (t: number) => {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}

// Start every trial from a copy of one built field.
let built: SavedWorld | undefined
function fresh() {
  if (!built) {
    const world = new RigidWorld(chargedUp)
    built = world.save()
    world.free()
  }
  return new RigidWorld(chargedUp, built)
}
export type Result = {
  ok: boolean
  world: RigidWorld
  robot: RigidRobot
  id: number
  /** Pull and twist the grip can take, once there is one. */
  grip?: { limit: number; torsion: number }
}
function run(world: RigidWorld, seconds: number, each?: (t: number) => void) {
  const steps = Math.round(seconds * world.rate)
  for (let i = 0; i < steps; i++) {
    each?.(i / world.rate)
    world.step()
  }
}
const holds = (robot: RigidRobot, id: number) => robot.held.some((p) => p.id === id)
const result = (
  world: RigidWorld,
  robot: RigidRobot,
  id: number,
  ok = holds(robot, id),
): Result => ({
  ok,
  world,
  robot,
  id,
  grip: robot.grips.find((g) => g.piece === id),
})

const spot: Vec3 = [-3.4, 0, 2.2]
/** The hand on its way down to a piece on a surface, by height. */
const over = (piece: Piece, x: number, y: number) =>
  reach(piece, x + pickup[piece].ahead, y + pickup[piece].height, pickup[piece].pitch)
/** Down onto a loose piece on the carpet, then up again. */
export function carpet(piece: Piece, seed: number, spec = bare): Result {
  const e = errors(seed)
  const world = fresh()
  const cube = piece === 'cube'
  const turn = e.from(0, Math.PI / 2)
  const id = world.add(piece, {
    position: [spot[0] + 1 + e.off(0.03), cube ? 0.121 : 0, spot[2] + e.off(0.08)],
    rotation: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)],
  })
  const top = cube ? 0.128 : 0.36
  const at = (y: number) => over(piece, 1, y)
  const robot = world.addRobot(spec, { x: spot[0], z: spot[2], yaw: 0 }, at(top))
  robot.intake()
  const drop = e.from(0.3, 0.5),
    creep = e.off(0.05)
  const drive = (t: number) =>
    robot.drive({ x: spot[0] + creep * Math.min(t, 0.6), z: spot[2], yaw: e0 })
  const e0 = e.off(0.05)
  run(world, 1.1, (t) => {
    drive(t)
    robot.follow(at(top * (1 - ease(t / drop))))
  })
  run(world, 0.9, (t) => robot.follow(at(0.6 * ease(t / 0.7))))
  return result(world, robot, id, holds(robot, id) && world.get(id)!.position[1] > 0.45)
}

/** A cone from the single substation, let go while the robot is still settling. */
export function chute(seed: number, spec = bare): Result {
  const e = errors(seed)
  const world = fresh()
  const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'chute')
  const at = {
    x: LOW_X + e.off(0.04),
    z: LOW_Z - 0.94 + e.off(0.02),
    yaw: Math.PI / 2 + e.off(0.05),
  }
  robot.intake()
  const from = e.from(0, 0.4)
  const release = e.from(0.05, 0.3)
  const id = world.feed('blue chute')!
  let open = false
  const push = e.from(0, 0.6)
  run(world, 2.4, (t) => {
    robot.drive({ ...at, z: at.z - from * 0.3 * (1 - ease(t / 0.3)) })
    if (open || t < release) return
    open = true
    world.open('blue chute', { velocity: [e.off(0.03), -0.574 * push, -0.819 * push] })
  })
  return result(world, robot, id)
}

/** Off one of the double substation's trays. */
export function shelf(piece: Piece, seed: number, spec = bare): Result {
  const e = errors(seed)
  const world = fresh()
  const cube = piece === 'cube'
  const id = world.feed(`blue shelf ${cube ? 2 : 1} ${piece}`)!
  const [x, y, z] = world.get(id)!.position
  const out = cube ? 1.085 : 1.095
  const top = cube ? 0.13 : 0.23
  const at = (h: number) => over(piece, out, tray.top + h)
  const robot = world.addRobot(
    spec,
    { x: x + out + e.off(0.025), z: z + e.off(0.05), yaw: Math.PI + e.off(0.04) },
    at(top),
  )
  robot.intake()
  const drop = e.from(0.3, 0.5)
  run(world, 1.2, (t) => robot.follow(at(top * (1 - ease(t / drop)))))
  run(world, 0.6, (t) => robot.follow(at(0.12 * ease(t / 0.5))))
  return result(world, robot, id, holds(robot, id) && world.get(id)!.position[1] > y + 0.05)
}

/** Put a piece in the hand about where its pickups leave it. Cones end up in one
 *  of two places: on the wrist plates, or a little further in between them. */
export function loaded(
  piece: Piece,
  seed: number,
  pose: string | readonly number[] = 'stow',
  start = { x: spot[0], z: spot[2], yaw: 0 },
  // Room to drive flat out, unless the trial needs the grid.
  world = new RigidWorld({ ...emptyField, pieces: chargedUp.pieces }),
  spec = bare,
) {
  const e = errors(seed)
  const robot = world.addRobot(spec, start, pose)
  const cone = piece === 'cone'
  const id = world.add(
    piece,
    compose(robot.link('wrist'), {
      position: cone
        ? [e.from(0, 1) < 0.5 ? 0.475 : 0.45, 0, e.off(0.025)]
        : [0.29 + e.off(0.008), -0.05 + e.off(0.02), e.off(0.05)],
      rotation: cone ? [0, 0, Math.SQRT1_2, Math.SQRT1_2] : [0, 0, 0, 1],
    }),
  )
  robot.intake()
  run(world, 0.5)
  return { world, robot, id, e }
}

/** Full acceleration, a hard stop and a fast spin, near the drive's limits. */
export function carry(piece: Piece, seed: number, spec = bare): Result {
  const { world, robot, id, e } = loaded(piece, seed, 'stow', undefined, undefined, spec)
  if (!holds(robot, id)) return result(world, robot, id)
  let { x, z, yaw } = robot.chassis
  let vx = 0,
    vz = 0,
    spin = 0
  const heading = e.off(0.4)
  const toward = (now: number, goal: number, most: number) =>
    now + Math.max(-most, Math.min(most, goal - now))
  const move = (seconds: number, speed: number, turn: number) =>
    run(world, seconds, () => {
      vx = toward(vx, speed * Math.cos(heading), 6.15 / 120)
      vz = toward(vz, speed * Math.sin(heading), 6.15 / 120)
      spin = toward(spin, turn, 8 / 120)
      x += vx / 120
      z += vz / 120
      yaw += spin / 120
      robot.drive({ x, z, yaw })
    })
  move(0.9, 5.12, 0)
  move(1, 0, 0)
  move(0.9, -5.12, 3.6)
  move(1.1, 0, -3.6)
  move(0.6, 0, 0)
  return result(world, robot, id)
}

/** The arm from stowed to the high node as fast as its joints go, and back. */
export function swing(piece: Piece, seed: number, spec = bare): Result {
  const { world, robot, id } = loaded(piece, seed, 'stow', undefined, undefined, spec)
  if (!holds(robot, id)) return result(world, robot, id)
  robot.aim(`high ${piece}`)
  run(world, 1.6)
  robot.aim('stow')
  run(world, 1.6)
  return result(world, robot, id)
}

/** Stop dead from a speed, as a bumper hit does, with the piece carried stowed. */
export function hit(piece: Piece, seed: number, speed: number, spec = bare): Result {
  const { world, robot, id, e } = loaded(piece, seed, 'stow', undefined, undefined, spec)
  if (!holds(robot, id)) return result(world, robot, id)
  let { x, z } = robot.chassis
  const way = e.from(0, 2 * Math.PI)
  let v = 0
  run(world, 1, () => {
    v = Math.min(speed, v + 6.15 / 120)
    x += (v * Math.cos(way)) / 120
    z += (v * Math.sin(way)) / 120
    robot.drive({ x, z, yaw: 0 })
  })
  // Bumper foam gives about 5 cm. The rebound carries 15% of the speed away.
  const stop = speed / (0.05 * 2)
  const twist = e.off(1.5)
  let turned = 0
  run(world, 0.6, (t) => {
    v = Math.max(t < 0.1 ? -0.15 * speed : 0, v - (speed * stop) / 120)
    if (t > 0.1) v = 0
    if (t < 0.15) turned += twist / 120
    x += (v * Math.cos(way)) / 120
    z += (v * Math.sin(way)) / 120
    robot.drive({ x, z, yaw: turned })
  })
  return result(world, robot, id)
}

/** Drive up with a piece, raise it, let it go and back away. */
export function score(
  piece: Piece,
  row: 'high' | 'mid' | 'low',
  seed: number,
  spec = bare,
): Result {
  const node = { high: 0, mid: 9, low: 18 }[row] + (piece === 'cone' ? 5 : 4)
  const lane = (node % 9) * 0.5588 - 4 * 0.5588
  const e = errors(seed + 5000)
  const chassis = {
    x: GRID - BUMPER - 0.04 - (spec.standoff?.[`${row} ${piece}`] ?? 0) + e.off(0.015),
    z: lane + e.off(piece === 'cone' ? 0.015 : 0.04),
    yaw: e.off(0.02),
  }
  const back = { ...chassis, x: chassis.x - 0.7 }
  const { world, robot, id } = loaded(piece, seed, 'stow', back, fresh(), spec)
  if (!holds(robot, id)) return result(world, robot, id)
  robot.aim(`${row} ${piece}`)
  run(world, 1.6, (t) => robot.drive({ ...chassis, x: back.x + 0.7 * ease(t / 1.2) }))
  robot.eject(e.from(0.6, 0.8))
  run(world, 1)
  // Back away before it counts.
  run(world, 0.8, (t) => robot.drive({ ...chassis, x: chassis.x - 0.8 * t }))
  run(world, 1.5)
  return result(world, robot, id, world.settled(nodeRegion('blue', node)).includes(id))
}

type Trial = (seed: number, spec?: RobotSpec) => Result
export const routine: Record<string, Trial> = {
  'cone from the carpet': (s, r) => carpet('cone', s, r),
  'cube from the carpet': (s, r) => carpet('cube', s, r),
  'cone from the chute': chute,
  'cone from the shelf': (s, r) => shelf('cone', s, r),
  'cube from the shelf': (s, r) => shelf('cube', s, r),
  'carry a cone': (s, r) => carry('cone', s, r),
  'carry a cube': (s, r) => carry('cube', s, r),
  'swing a cone': (s, r) => swing('cone', s, r),
  'swing a cube': (s, r) => swing('cube', s, r),
  'cone through a normal hit': (s, r) => hit('cone', s, 1.5, r),
  'cube through a normal hit': (s, r) => hit('cube', s, 1.5, r),
  'cone onto a high node': (s, r) => score('cone', 'high', s, r),
  'cone onto a mid node': (s, r) => score('cone', 'mid', s, r),
  'cone onto a low node': (s, r) => score('cone', 'low', s, r),
  'cube onto a high node': (s, r) => score('cube', 'high', s, r),
  'cube onto a mid node': (s, r) => score('cube', 'mid', s, r),
  'cube onto a low node': (s, r) => score('cube', 'low', s, r),
}
/** Success rate and the grips seen over some seeds. */
export function rate(trial: Trial, count: number, spec = bare, first = 1) {
  let good = 0
  const grips: { limit: number; torsion: number }[] = []
  const missed: number[] = []
  for (let seed = first; seed < first + count; seed++) {
    const { ok, world, grip } = trial(seed, spec)
    if (ok) good++
    else missed.push(seed)
    if (grip) grips.push(grip)
    world.free()
  }
  return { rate: good / count, missed, grips }
}
