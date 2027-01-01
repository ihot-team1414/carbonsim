// Every robot in the lineup doing its job over and over with small errors, on
// the real field. Each trial takes a seed and says whether it worked. The robot
// is driven by the same technique table the match uses, and nothing else.
import {
  loadPhysics,
  Simulation,
  type RigidRobot,
  type RigidWorld,
  type SavedSimulation,
  type SimulationSpec,
  type Vec3,
} from '../../shared/physics/rigid'
import type { Base } from '../../shared/physics'
import type { RobotSpec } from '../../shared/robot'
import {
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MAX_Z,
  GRID,
  HIGH_X,
  LOW_X,
} from '../../src/2023/fieldLayout'
import { chargedUp, nodeRegion, tray } from '../../src/2023/pieces'
import { field as walls } from '../../src/2023/team/alignment'
import { kit } from '../../src/2023/team/drivetrain'
import { seats } from '../../src/2023/pieces/drills'
import found from './holds.json'
import { regions } from '../../src/2023/pieces/field'
import { cube } from '../../src/2023/pieces/pieces'
import { strokeOut, type Kind } from '../../src/2023/pieces/play'
import { traySpot } from '../../src/2023/practice'
import { Arm, type Leaving } from '../../src/2023/pieces/arm'
import { Hand } from '../../src/2023/team/hand'
import {
  knownPoses,
  runSpeed,
  runUp,
  technique,
  type Row,
  type Source,
  usualHold,
  type Technique,
} from '../../src/2023/pieces/technique'
import {
  compose,
  conjugate,
  relative,
  rotate,
  turn,
  type Pose,
} from '../../shared/physics/rigid/math'

await loadPhysics()

/** Where each robot's own pickups leave a piece, on the link of its pocket, by
 *  robot, kind and job. Practice writes it. Scoring starts from these. */
export const leaves = found as unknown as Record<string, Record<string, Record<string, Pose[]>>>

/** Where a piece sits against a seat: along the cone's axis or away from a
 *  cube's seat, sideways along the axle, and tilted. */
export function sitting(spec: RobotSpec, kind: Kind, seat: Pose, piece: Pose) {
  const { position, rotation } = relative(seat, piece)
  const [first] = spec.rollers
  const axle = rotate(first.rotation ?? [0, 0, 0, 1], first.axis)
  // The axle in the seat's frame. The pocket's rotation is on the same link.
  const pocket = spec.pockets.find((p) => p.piece === kind)!
  const side = rotate(conjugate(pocket.rotation ?? [0, 0, 0, 1]), axle)
  // Axles that run along the cone say nothing about its place between them.
  const slack = kind === 'cube' || Math.abs(side[1]) < 0.5
  const across = slack ? position.reduce((s, v, k) => s + v * side[k], 0) : 0
  const rest = position.map((v, k) => v - across * side[k])
  const up = rotate(rotation, [0, 1, 0])
  if (kind === 'cube') return { along: Math.hypot(...rest), across, off: 0, lean: 0 }
  return {
    along: position[1],
    across,
    off: Math.hypot(rest[0], rest[2]),
    lean: Math.acos(Math.max(-1, Math.min(1, up[1]))),
  }
}

/** A repeatable stream of errors for one trial. */
export function errors(seed: number) {
  let s = (seed * 2654435761 + 1013904223) >>> 0
  const next = () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 3266489917) >>> 0
    return ((s ^ (s >>> 13)) >>> 0) / 2 ** 32
  }
  for (let i = 0; i < 4; i++) next()
  return {
    off: (most: number) => (2 * next() - 1) * most,
    from: (a: number, b: number) => a + (b - a) * next(),
  }
}
// Only what a robot could touch from where it stands. The rest of the field
// costs time and changes nothing.
const parts = {
  ground: /^carpet$/,
  fallen: /^carpet$/,
  over: /^carpet$/,
  shelf: /^(carpet|blue shelves|blue substation wall)$/,
  single: /^(carpet|blue chute|blue substation wall)$/,
  grid: /^(carpet|blue grid|blue posts|blue wall)$/,
}
type Part = keyof typeof parts
const built = new Map<Part, { spec: SimulationSpec; saved: SavedSimulation }>()
function fresh(part: Part) {
  let found = built.get(part)
  if (!found) {
    const spec: SimulationSpec = {
      ...chargedUp,
      walls,
      fixtures: chargedUp.fixtures!.filter((f) => parts[part].test(f.id)),
    }
    const sim = new Simulation(spec)
    found = { spec, saved: sim.save() }
    built.set(part, found)
    sim.free()
  }
  return new Simulation(found.spec, found.saved)
}
export type Result = {
  ok: boolean
  sim: Simulation
  robot: RigidRobot
  id: number
  why?: string
  /** Closest it came to working, metres. */
  near?: number
  seconds?: number
  /** How hard the arm pressed on the field, N s. */
  scraped?: number
  /** Seconds the bumper shoved the piece along before the wheels had it. */
  nudged?: number
  /** Seconds from letting go until the arm could fold. */
  folded?: number
  /** How square a scored cone stands, 1 being upright. */
  upright?: number
  /** Where the piece ended up in the hand. */
  sits?: ReturnType<typeof sitting> & { pose: Pose }
}
/** Most an arm may press on the field in a run that counts as clean, N s. */
export const scrape = 20
/** And how much says that there is no point in watching the rest. */
const hopeless = 120
export type Watch = (world: RigidWorld, robot: RigidRobot) => void

/** Move the arm the way a match does. */
function mover(world: RigidWorld, robot: RigidRobot, t: Technique, pace = t.haul) {
  const arm = new Arm(robot)
  return (to: readonly number[], avoid?: readonly number[]) => {
    arm.to(to, world.time, {
      pace,
      via: t.via,
      detour: t.snug ? (to === t.pose ? 'first' : 'last') : undefined,
      known: knownPoses(robot.spec),
      avoid,
    })
    return arm.there
  }
}
/** Adds up how hard an arm runs into the field. Brushing the carpet with a wheel
 *  is part of some pickups, and a bumper may lean on a wall. */
function bumps(robot: RigidRobot) {
  let sum = 0
  return {
    look() {
      for (const { link, other, impulse = 0 } of robot.clashes)
        if (link !== 'base' && !(other.type === 'fixture' && other.id === 'carpet')) sum += impulse
    },
    get sum() {
      return sum
    },
  }
}
const holds = (robot: RigidRobot, id: number) => robot.held.some((p) => p.id === id)
const spot: Vec3 = [-3.4, 0, 2.2]
/** Speed of backing away with the arm out, m/s, at the reduced drive setting. */
const crawl = 0.62

/** How close the walls let a chassis come. */
function closest(source: Source, half: number, target: { x: number; z: number; heading: number }) {
  const r = half * (Math.abs(Math.cos(target.heading)) + Math.abs(Math.sin(target.heading)))
  // The frame under the shelf stands a little further back than its front edge.
  if (source === 'shelf') return HIGH_X - 0.024 + r - target.x
  if (source === 'single') return target.z - FIELD_MAX_Z + r
  return 0
}

type Line = { x: number; z: number; heading: number }
/** Ask the drive to follow a pose, the way the match steers by its odometry. Motors
 *  and tyres decide how well that goes, and walls where it ends. */
function follower(sim: Simulation) {
  let last: Base | undefined
  return (to: Base) => {
    const { rate } = sim.world
    const [b] = sim.bodies
    const from = last ?? to
    last = to
    sim.step([
      {
        vx: (to.x - from.x) * rate + 8 * (to.x - b.x),
        vz: (to.z - from.z) * rate + 8 * (to.z - b.z),
        omega: (to.yaw - from.yaw) * rate + 8 * Math.sin(to.yaw - b.yaw),
      },
    ])
  }
}
/** How far the chassis still is from a point, along the way there. */
const left = ({ chassis }: RigidRobot, { x, z, heading }: Line) =>
  (x - chassis.x) * Math.cos(heading) + (z - chassis.z) * Math.sin(heading)
/** A driver up against a wall keeps pushing a little, metres past it. */
const press = 0.03

/** A straight run in and out along one heading, with the arm doing its part. */
function approach(
  sim: Simulation,
  robot: RigidRobot,
  t: Technique,
  id: number,
  target: Line,
  source: Source,
  watch?: Watch,
  scrapes?: ReturnType<typeof bumps>,
  /** Metres to drive before it is there, and how far short of the wall it stops. */
  run = runUp,
  short = 0,
) {
  const { world } = sim
  const go = follower(sim)
  const c = Math.cos(target.heading),
    s = Math.sin(target.heading)
  const yaw = target.heading + (t.rear ? Math.PI : 0)
  const at = (gap: number) => ({ x: target.x - c * gap, z: target.z - s * gap, yaw })
  // From rest at the start of the run, with the drive's own acceleration.
  const last = Math.max(t.reach - (t.past ?? 0), closest(source, robot.spec.half, target)) + short
  const start = t.snug ? last + run : t.reach + run
  const raise = mover(world, robot, t, 1)
  let pace = 0
  let gap = start
  go(at(gap))
  robot.intake(t.stroke, t.intake)
  // Seconds to keep trying once it is all the way in.
  const patience = source === 'single' ? 1.9 : 1.1
  let stopped = 0,
    seen = 0
  for (let i = 0; i < 480; i++) {
    const way = gap - last
    pace = Math.min(
      pace + 7 / world.rate,
      t.snug
        ? Math.min(2, 0.35 + Math.sqrt(6 * Math.max(0, way)), 0.12 + 12 * Math.max(0, way))
        : runSpeed(t, gap),
    )
    const end = t.snug && !short ? last - press : last
    if (gap > end) gap = Math.max(end, gap - pace / world.rate)
    if (t.snug) raise(t.pose)
    else if (t.ready && gap <= t.reach + (t.lead ?? 0)) robot.aim(t.pose, true)
    go(at(gap))
    watch?.(world, robot)
    if (scrapes && scrapes.sum > hopeless) break
    if (holds(robot, id)) seen++
    if (seen > 12) break
    // It has to go in by itself. Yanking a jammed piece free does not count.
    if (gap <= last + 0.004 && ++stopped > patience * world.rate) break
  }
  return { gap: left(robot, target), at, go }
}

/** Drive straight over a piece on the carpet, asking for the arm on the way, with
 *  the hand that multiplayer uses. Whoever `stops` brakes in front of it, sharply
 *  or creeping up to it, by speed per metre left. */
function rollOver(
  sim: Simulation,
  robot: RigidRobot,
  t: Technique,
  id: number,
  kind: Kind,
  target: Line,
  { from, speed, stops }: { from: number; speed: number; stops: number },
  watch: Watch,
) {
  const { world } = sim
  const go = follower(sim)
  const c = Math.cos(target.heading),
    s = Math.sin(target.heading)
  const at = (gap: number) => ({
    x: target.x - c * gap,
    z: target.z - s * gap,
    yaw: target.heading,
  })
  const hand = new Hand(robot, kind)
  hand.aim('ground', kind)
  hand.how = t
  let gap = from,
    pace = speed,
    seen = 0
  for (let i = 0; i < 420; i++) {
    const [x, , z] = world.get(id)!.position
    const dx = x - robot.chassis.x,
      dz = z - robot.chassis.z
    const sight = { gap: dx * c + dz * s, across: dz * c - dx * s, free: true }
    if (sight.gap < 0.3 || gap < -1.5) break
    if (i % 2 === 0) hand.update(world.time, sight)
    const way = Math.max(0, gap - t.reach + (t.past ?? 0))
    const wish = Math.min(speed, stops ? Math.min(Math.sqrt(6 * way), stops * way) : Infinity)
    const wanted = Math.min(wish, hand.ease(sight))
    pace += Math.max(-13 / world.rate, Math.min(13 / world.rate, wanted - pace))
    gap -= pace / world.rate
    go(at(gap))
    watch(world, robot)
    hand.feel(world.time)
    if (holds(robot, id) && ++seen > 12) break
  }
  return { gap: left(robot, target), at, go }
}

export function pickup(
  spec: RobotSpec,
  source: Source,
  kind: Kind,
  seed: number,
  t = technique(spec, source, kind)!,
  watch?: Watch,
  /** Any repeatable place in the hand will do, while its seat is not known. */
  free = false,
): Result {
  spec = kit(spec)
  const e = errors(seed)
  // Every other run is lined up as well as the match does it, and some of those
  // perfectly. That is not always easier: a hand can push a piece straight ahead.
  const care = seed % 8 === 1 ? 0 : seed % 2 ? 0.2 : 1
  const sim = fresh(source)
  const { world } = sim
  let id: number
  let target: Line
  if (source === 'shelf') {
    const { at, rotation } = traySpot(kind === 'cube' ? 2 : 1, kind)
    id = world.add(kind, { position: at, rotation })
    const [x, , z] = at
    target = {
      x: x + e.off(0.02),
      z: z + e.off((t.snug ? 0.05 : 0.035) * care),
      heading: Math.PI + e.off(0.04 * care),
    }
  } else if (source === 'single') {
    id = world.feed('blue chute')!
    target = {
      x: LOW_X + e.off(0.035 * care),
      z: chuteZ + e.off(0.015),
      heading: Math.PI / 2 + e.off(0.04 * care),
    }
  } else {
    // Staged pieces lie square to the field.
    const turn = seed % 4 === 1 ? 0 : e.from(0, Math.PI / 2)
    const lay = source === 'fallen'
    const lean = (Math.PI / 2 + 0.25) / 2
    id = world.add(kind, {
      position: [spot[0] + 1.2, kind === 'cube' ? cube.half : lay ? 0.112 : 0, spot[2]],
      // On its side, point toward the robot.
      rotation: lay
        ? [0, 0, Math.sin(lean), Math.cos(lean)]
        : [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)],
    })
    target = {
      x: spot[0] + 1.2 + e.off(0.02),
      z: spot[2] + e.off((t.rolling ? 0.06 : 0.05) * care),
      heading: e.off(0.05 * care),
    }
  }
  const yaw = target.heading + (t.rear ? Math.PI : 0)
  // A driver pushes up to a wall from anywhere, or stands at it already and only
  // then asks for the arm. They seldom end up quite square against it.
  const run = t.snug ? (seed % 3 === 2 ? 0 : e.from(0.4, 1)) : runUp
  const short = t.snug ? e.from(0, 0.02) : 0
  const stops = seed % 8 === 3 ? 8 : seed % 8 === 6 ? 3.5 : 0
  const roll = { from: t.reach + e.from(0.3, 0.9), speed: e.from(0.4, 1.8), stops }
  const first = t.snug
    ? closest(source, spec.half, target) + short
    : t.rolling
      ? roll.from - run
      : t.reach
  const robot = sim.addRobot(
    spec,
    {
      x: target.x - (first + run) * Math.cos(target.heading),
      z: target.z - (first + run) * Math.sin(target.heading),
      yaw,
    },
    t.snug || t.rolling ? spec.poses.stow : (t.ready ?? t.pose),
  )
  const pocket = spec.pockets.find((p) => p.piece === kind)!
  let near = Infinity
  let opened = false,
    since = 0,
    nudged = 0
  const scrapes = bumps(robot)
  const delay = e.from(0.08, 0.35)
  const gate: Watch = (w, r) => {
    scrapes.look()
    // Shoving a piece along with the bumper is no way to pick it up.
    if (w.contacts(id).some((c) => c.other.type === 'robot' && c.other.link === 'base'))
      nudged += 1 / w.rate
    const seat = compose(r.link(pocket.link), { position: pocket.at, rotation: [0, 0, 0, 1] })
    const [x1, y1, z1] = w.get(id)!.position
    const [x2, y2, z2] = seat.position
    near = Math.min(near, Math.hypot(x1 - x2, y1 - y2, z1 - z2))
    const { x, z } = r.chassis
    // The player lets go once the hand is in place, and not at once.
    const there = Math.hypot(x - target.x, z - target.z) < t.reach + 0.03
    if (there && r.arrived) since += 1 / w.rate
    if (source === 'single' && since > delay && !opened) {
      opened = true
      const push = e.from(0, 0.6)
      w.open('blue chute', { velocity: [e.off(0.03), -0.574 * push, -0.819 * push] })
    }
    watch?.(w, r)
  }
  const { gap, at, go } = t.rolling
    ? rollOver(sim, robot, t, id, kind, target, roll, gate)
    : approach(sim, robot, t, id, target, source, gate, scrapes, run, short)
  const caught = holds(robot, id)
  if (!caught && !robot.gripping.some((g) => g.piece === id))
    return { ok: false, near, seconds: world.time, sim, robot, id, why: 'never held' }
  // Off the carpet it folds up at once and swings round to leave. At a tray it
  // makes room first, unless the hand folds inside the bumper.
  const open = source === 'ground' || source === 'fallen' || source === 'over'
  // The next goal is usually behind it, and an AI crew does not linger.
  const swing = (e.off(1) > 0 ? 1 : -1) * e.from(1, 2.4)
  const fold = mover(world, robot, t)
  let out = gap,
    pace = 0,
    spin = 0,
    turned = 0,
    loose = 0,
    slip = 0
  for (let i = 0; i < 300 && scrapes.sum < hopeless; i++) {
    if (i > (open ? 14 : 30)) pace = Math.min(crawl, pace + 6 / world.rate)
    out += pace / world.rate
    if (out > gap + (open ? 0.01 : 0.4)) {
      spin += Math.max(-14 / world.rate, Math.min(14 / world.rate, swing - spin))
      turned += spin / world.rate
    }
    if (open || t.snug ? i > 12 : out > gap + 0.19) fold(t.carry)
    const pose = at(out)
    go({ ...pose, yaw: pose.yaw + turned })
    scrapes.look()
    watch?.(world, robot)
    loose = holds(robot, id) ? 0 : loose + 1
    slip = Math.max(slip, loose / world.rate)
  }
  // It may slip a little on the way, but not swing about between the wheels.
  const kept = holds(robot, id) && slip < 0.2
  // It should sit where the robot expects it, or placing it is a gamble.
  const seat = compose(robot.link(pocket.link), {
    position: pocket.at,
    rotation: pocket.rotation ?? [0, 0, 0, 1],
  })
  const sits = sitting(spec, kind, seat, world.get(id)!)
  const square =
    sits.lean < (free ? 0.9 : 0.35) &&
    sits.off < (free ? 0.12 : 0.05) &&
    Math.abs(sits.across) < 0.075
  const seated = caught && kept && square && Math.abs(sits.along) < (free ? 0.25 : 0.06)
  const ok = seated && scrapes.sum < scrape
  if (kept && !seated) near = 0.05 + (free ? 0 : Math.abs(sits.along)) + sits.off + 0.12 * sits.lean
  return {
    ok,
    near,
    seconds: world.time,
    scraped: scrapes.sum,
    nudged,
    sits: kept ? { ...sits, pose: relative(robot.link(pocket.link), world.get(id)!) } : undefined,
    sim,
    robot,
    id,
    why: ok
      ? undefined
      : seated
        ? 'scraped'
        : kept
          ? caught
            ? 'crooked'
            : 'jammed'
          : caught
            ? 'lost on the way'
            : 'never held',
  }
}
// Where the reference point of a chute pickup is, on the lip of the slide.
export const chuteZ = FIELD_CENTER_Z + 4.09

/** Drive up with a piece, raise it, let it go and back away. */
export function score(
  spec: RobotSpec,
  row: Row,
  kind: Kind,
  seed: number,
  t = technique(spec, row, kind)!,
  watch?: Watch,
  play = seats[spec.id]?.[kind]?.play,
  /** How far back from the node it raises the arm. */
  room = 0.6,
  /** Wait for the arm before driving in, or go while it still moves. */
  raised = seed % 4 < 2,
): Result {
  spec = kit(spec)
  const e = errors(seed + 5000)
  const node = { high: 0, mid: 9, hybrid: 18 }[row] + (kind === 'cone' ? 5 : 4)
  const lane = ((node % 9) - 4) * 0.5588
  const sim = fresh('grid')
  const { world } = sim
  const go = follower(sim)
  // As in `pickup`, some runs are lined up well and some perfectly.
  const care = seed % 8 === 1 ? 0 : seed % 2 ? 0.4 : 1
  const heading = e.off(0.02 * care)
  const target = {
    // Pushed up against the grid it can only be short, and less well lined up.
    x: GRID + (t.snug ? 0.012 * (e.off(1) + 1) : e.off(0.012 * care)),
    z: lane + e.off((kind === 'cone' ? (t.snug ? 0.028 : 0.015) : t.snug ? 0.05 : 0.035) * care),
  }
  const c = Math.cos(heading),
    s = Math.sin(heading)
  const yaw = heading + (t.rear ? Math.PI : 0)
  const at = (gap: number) => ({ x: target.x - c * gap, z: target.z - s * gap, yaw })
  let gap = t.reach + room
  const robot = sim.addRobot(spec, at(gap), t.carry)
  // About where its pickups leave it.
  const pocket = spec.pockets.find((p) => p.piece === kind)!
  const middle = usualHold(spec, kind) ?? pocket.at
  const seat = { position: middle, rotation: pocket.rotation ?? ([0, 0, 0, 1] as const) }
  const [along, across, lean] = play ?? [0.012, 0.03, 0.05]
  const axle = rotate(spec.rollers[0].rotation ?? [0, 0, 0, 1], spec.rollers[0].axis)
  // A cone right in the middle can sit between two wheels, and lets go
  // differently there.
  const slide = e.off(seed % 2 ? 0.02 * care : across)
  const deep = kind === 'cone' ? e.off(along) : 0
  const way: Vec3 = e.off(1) > 0 ? [1, 0, 0] : [0, 0, 1]
  const tilt = e.off(lean)
  const scrapes = bumps(robot)
  const run = (seconds: number, each?: () => void) => {
    for (let i = 0; i < seconds * 120 && scrapes.sum < hopeless; i++) {
      each?.()
      go(at(gap))
      scrapes.look()
      watch?.(world, robot)
    }
  }
  // The wheels cannot hold every mix of these errors. A pickup never leaves such
  // a mix, so try a smaller one.
  const usual = Object.values(leaves[spec.id]?.[kind] ?? {}).flat()
  const known = usual.length ? usual[(seed * 7) % usual.length] : undefined
  let id = -1
  const holdsFrom = [
    // A preload goes in where the pickups usually leave a piece.
    ...(seed % 8 === 1 ? [{ from: seat, share: 0, spin: true }] : []),
    ...(known && seed % 4 ? [] : [1, 0.6, 0.3, 0]).map((share) => ({
      from: seat,
      share,
      spin: true,
    })),
    ...(known ? [0.15, 0] : []).map((share) => ({ from: known!, share, spin: false })),
    ...(known ? [{ from: known, share: 0, spin: true }] : []),
  ]
  for (const { from, share, spin } of holdsFrom) {
    if (id >= 0) world.remove(id)
    const inHand = compose(from, {
      position: [0, share * deep, 0],
      rotation: kind === 'cone' ? turn(way, share * tilt) : [0, 0, 0, 1],
    })
    id = world.add(
      kind,
      compose(robot.link(pocket.link), {
        position: inHand.position.map((v, k) => v + share * slide * axle[k]) as unknown as Vec3,
        rotation: inHand.rotation,
      }),
    )
    // A piece that has settled usually rides on wheels that stand still.
    if (spin) robot.intake(t.stroke)
    else robot.stop()
    run(0.7)
    if (holds(robot, id)) break
  }
  if (!holds(robot, id)) return { ok: false, sim, robot, id, why: 'no preload' }
  const raise = mover(world, robot, t)
  let up = false
  const lift = () => (up = raise(t.pose))
  lift()
  for (let i = 0; raised && !up && i < 480; i++) run(1 / 120, lift)
  run(raised ? 0.05 : 0.4, lift)
  // Nobody brakes hard with the arm up.
  const stop = t.reach - (t.snug ? press : 0)
  let speed = 0
  run(2, () => {
    lift()
    speed = Math.min(1.1, speed + 3 / 120, 0.1 + 3 * (gap - stop))
    gap = Math.max(stop, gap - speed / 120)
  })
  for (let i = 0; !up && i < 360; i++) run(1 / 120, lift)
  run(0.1)
  if (!holds(robot, id)) return { ok: false, sim, robot, id, why: 'dropped on the way' }
  robot.eject(t.eject, strokeOut(robot.spec, kind))
  // Then as Hand does it: pull clear, back off, and fold once that leaves the piece
  // where it is. A driver may take their time about leaving.
  const wait = t.wait ?? 0.35
  const stay = spec.id === 'carbon' && seed % 3 === 0 ? 2.2 : 0
  const arm = new Arm(robot)
  const via = t.snug ? undefined : t.via
  const leaving: Leaving = { item: id, began: world.time, wait, lift: t.lift, via }
  let folded: number | undefined,
    since = 0,
    pace = 0
  run(wait + stay + 1.8, () => {
    since += 1 / world.rate
    if (since > wait + 0.3 + stay) pace = Math.min(crawl, pace + 2.5 / world.rate)
    gap += pace / world.rate
    if (folded === undefined && arm.leave(leaving, world.time)) {
      folded = since
      robot.stop()
    }
    if (folded !== undefined)
      arm.to(spec.poses.stow, world.time, {
        via: t.via,
        detour: t.snug ? 'last' : undefined,
        known: knownPoses(spec),
        avoid: [id],
      })
  })
  run(1.2)
  const scored = world.settled(nodeRegion('blue', node)).includes(id)
  const ok = scored && scrapes.sum < scrape
  const [px, py, pz] = world.get(id)!.position
  const goal = regions.find((r) => r.id === nodeRegion('blue', node))!.volume.at!
  const near = Math.hypot(px - goal[0], py - goal[1], pz - goal[2])
  const upright = rotate(world.get(id)!.rotation, [0, 1, 0])[1]
  const why = ok ? undefined : scored ? 'scraped' : 'missed'
  return { ok, near, sim, robot, id, why, scraped: scrapes.sum, upright, folded }
}

export function rate(run: (seed: number) => Result, count: number, first = 1) {
  let good = 0,
    tries = 0
  const why: Record<string, number> = {}
  for (let seed = first; seed < first + count; seed++) {
    const r = run(seed)
    r.sim.free()
    // The robot never had the piece, so this says nothing about placing it.
    if (r.why === 'no preload') continue
    tries++
    if (r.ok) good++
    else why[r.why!] = (why[r.why!] ?? 0) + 1
  }
  return { rate: good / Math.max(1, tries), tries, why }
}
export { FIELD_CENTER_X, tray }
