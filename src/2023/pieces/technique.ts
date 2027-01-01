// How each robot collects and places a piece: where the chassis stops, what the
// arm does on the way, how fast the wheels turn. It only ever becomes commands,
// and the physics decides whether it works. tools/robots/practice.ts finds the
// numbers the way a drive team does, by trying, and tests/rigid/robotTrials.ts
// measures them.
import { Matrix3, Vector3 } from 'three'
import {
  drivenJoints,
  mounted,
  solveLinks,
  type Pocket,
  type Quat,
  type RobotSpec,
  type Vec3,
} from '../../../shared/robot'
import { shells } from '../robots/shells'
import { drills, seats } from './drills'
import { ejectOutput, handles, poseName, strokeFor, type Kind, type Task } from './play'

export type Row = 'high' | 'mid' | 'hybrid'
/** `fallen` is a cone on its side, and `over` a piece on the carpet that the hand
 *  meets from the side and takes from straight above. */
export type Source = 'ground' | 'fallen' | 'over' | 'shelf' | 'single'
export type Job = Row | Source
/** Where a hand stops a piece, on the link of the robot's own pocket. `play` is
 *  how far real pickups leave it from there: along a cone's axis, sideways along
 *  the axle, metres, and tilted, radians. `carry` holds joints for driving around
 *  with it, for a robot that would fold it into its own chassis. `usual` is the
 *  middle of where all of its pickups leave a piece, which the drills for placing
 *  are used to. */
export type Seat = {
  at: Vec3
  usual?: Vec3
  rotation?: Quat
  play?: readonly [number, number, number]
  carry?: readonly number[]
}
export type Drill = {
  /** Joints with the piece in reach, or over its node. */
  pose: readonly number[]
  /** Joints on the way in, if the arm has to come down onto the piece. At a tray the
   *  hand waits there until the bumper is nearly at the wall, and folds back that way. */
  ready?: readonly number[]
  /** Joints to pass on the way out and back, where the straight way would take
   *  the arm or its piece through the robot's own chassis. In a snug drill, through
   *  the wall it stands at. */
  via?: readonly number[]
  /** Joints right after, to pull the piece or the empty hand clear. */
  lift?: readonly number[]
  /** The bumper goes right up against the wall or the grid, and stops there. The
   *  hand is in place before that, so a driver only has to push. */
  snug?: boolean
  /** Works at any speed, off the carpet. Nobody has to line up and creep in, and the
   *  hand comes down by how fast the piece gets closer. */
  rolling?: boolean
  /** Chassis centre to the piece, the chute's lip or the grid's front edge. */
  reach: number
  /** Metres to push on beyond that, into the piece. */
  past?: number
  /** Metres before `reach` at which the arm starts down. */
  lead?: number
  /** Closing speed at contact, m/s. */
  close: number
  /** Shares of full wheel speed, in and out. */
  intake: number
  eject: number
  /** Share of the arm's speed to use with a piece in the hand. */
  haul?: number
  /** Seconds to stay put afterwards. */
  wait?: number
  /** Share of practice runs that worked. */
  rate?: number
}
export type Technique = Drill & {
  /** Joints for driving around with the piece. */
  carry: readonly number[]
  /** Works over the back bumper. */
  rear: boolean
  stroke?: string
}

const dock = 0.49085 // m from the chassis centre to the grid, as Carbon docks
const nominal: Record<Job, number> = {
  high: dock,
  mid: dock,
  hybrid: dock,
  ground: 0.85,
  fallen: 0.85,
  over: 0.85,
  shelf: 0.97,
  single: 0.94,
}
// Carbon's poses say how far out they reach in carbon.ts.
const ownReach: Record<string, number> = {
  'floor cone': 0.62,
  'floor cube': 0.84,
  'shelf cone': 1.095,
  'shelf cube': 1.075,
  chute: 0.94,
}
const poseFor = (job: Job): Task => (job === 'fallen' || job === 'over' ? 'ground' : job)
export const isRow = (job: Job): job is Row => job === 'high' || job === 'mid' || job === 'hybrid'

const rigs = new WeakMap<RobotSpec, RobotSpec>()
/** The robot as it plays: the published design with seats that hold. The CAD
 *  shows where a piece fits, not how far the wheels have to squeeze it. */
export function rigged(spec: RobotSpec): RobotSpec {
  return rigs.get(spec) ?? rigWith(spec, seats[spec.id])
}
/** The same with other seats, for practice. */
export function rigWith(spec: RobotSpec, found?: Record<string, Seat>): RobotSpec {
  let rig: RobotSpec = {
    ...spec,
    shell: shells[spec.id],
    pockets: spec.pockets.map((p): Pocket => {
      const seat = found?.[p.piece]
      return seat ? { ...p, at: seat.at, rotation: seat.rotation ?? p.rotation } : p
    }),
  }
  if (spec.id === '2930') rig = withIdler(rig)
  rigs.set(spec, rig)
  rigs.set(rig, rig)
  return rig
}
// The bar under 2930's wheels is a sprung idler. A fixed box would drag on the
// piece, so let it turn, with a little friction of its own.
function withIdler(spec: RobotSpec): RobotSpec {
  const bar = spec.colliders.find((c) => c.link === 'drop' && c.at[2] === 0)
  if (!bar || spec.rollers.some((r) => r.id === 'idler')) return spec
  return {
    ...spec,
    colliders: spec.colliders.filter((c) => c !== bar),
    rollers: [
      ...spec.rollers,
      {
        id: 'idler',
        link: 'drop',
        at: bar.at,
        axis: [0, 0, 1],
        radius: 0.0159,
        wheels: [-0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12],
        width: 0.04,
        stiffness: 2200,
        friction: 0.9,
        inward: 1,
        speed: 4,
        pull: 6,
        strokes: { cone: 0, cube: 0 },
      },
    ],
  }
}

/** Joints for driving around with a piece, or with an empty hand meant for it. */
export const carryPose = (spec: RobotSpec, kind: Kind) =>
  seats[spec.id]?.[kind]?.carry ?? spec.poses[poseName(spec, 'stow', kind)!]

/** Where a piece usually sits, on the link of the robot's pocket for it. */
export const usualHold = (spec: RobotSpec, kind: Kind) =>
  seats[spec.id]?.[kind]?.usual ?? spec.pockets.find((p) => p.piece === kind)?.at

/** The drill as published poses would have it, for practice to start from. */
export function untried(spec: RobotSpec, job: Job, kind: Kind): Drill | undefined {
  const task = poseFor(job)
  const name = poseName(spec, task, kind)
  if (!name || !handles(spec, task, kind) || (job === 'fallen' && kind === 'cube')) return
  const own = job === 'fallen' ? spec.poses['fallen cone'] : undefined
  return {
    pose: own ?? spec.poses[name],
    reach: own ? 1.05 : (ownReach[name] ?? nominal[job] + (spec.standoff?.[name] ?? 0)),
    close: 0.6,
    intake: 1,
    eject: ejectOutput(spec, task, kind),
  }
}

/** The joints that hold the hand `out` metres further from the robot, at the same
 *  height and angle. Undefined if the arm does not get there. */
export function further(spec: RobotSpec, pose: readonly number[], out: number) {
  const driven = drivenJoints(spec)
  if (driven.length !== 3) return
  const { link } = spec.pockets[0]
  const hand = (q: readonly number[]) => {
    const { position, rotation } = solveLinks(spec, q).get(link)!
    const along = new Vector3(1, 0, 0).applyQuaternion(rotation)
    return [position.x, position.y, Math.atan2(along.y, along.x)]
  }
  const goal = hand(pose)
  goal[0] += out
  const q = [...pose]
  for (let i = 0; i < 12; i++) {
    const now = hand(q)
    const miss = goal.map((v, k) => v - now[k])
    miss[2] = Math.atan2(Math.sin(miss[2]), Math.cos(miss[2]))
    if (Math.hypot(...miss) < 1e-4)
      return driven.every(({ min, max }, k) => q[k] >= min && q[k] <= max) ? q : undefined
    // How much each joint moves the hand, from a small turn of it.
    const h = 1e-4
    const rows = new Matrix3()
    const by = q.map((_, k) => hand(q.map((v, j) => (j === k ? v + h : v))))
    rows.set(
      ...([0, 1, 2].flatMap((r) => by.map((b) => (b[r] - now[r]) / h)) as Parameters<
        Matrix3['set']
      >),
    )
    if (Math.abs(rows.determinant()) < 1e-6) return
    const step = new Vector3(...miss).applyMatrix3(rows.invert())
    const size = Math.max(1, step.length() / 0.3)
    q[0] += step.x / size
    q[1] += step.y / size
    q[2] += step.z / size
  }
}

/** Seconds an arm takes between two sets of joints, from rest to rest. */
export function swingTime(spec: RobotSpec, from: readonly number[], to: readonly number[]) {
  return drivenJoints(spec).reduce((most, { rate, acceleration }, i) => {
    const way = Math.abs(from[i] - to[i])
    const ramp = rate / acceleration
    return Math.max(most, way > rate * ramp ? way / rate + ramp : 2 * Math.sqrt(way / acceleration))
  }, 0)
}
/** How much further out than usual a hand has to start down to meet a piece that
 *  comes closer at some speed, metres. It is over by the time it gets there, and a
 *  cone would only fall over. */
export const headStart = (spec: RobotSpec, kind: Kind, { ready, pose }: Drill, speed: number) =>
  (kind === 'cone' ? 0.25 : 0.5) * Math.max(0, speed) * swingTime(spec, ready ?? pose, pose)

const spans = new WeakMap<RobotSpec, Map<readonly number[], number>>()
/** How far out from the middle of the chassis the arm reaches in a pose, below the
 *  top of the field's rail. Whatever is lower than that cannot go over it. */
export function lowReach(spec: RobotSpec, pose: readonly number[]) {
  const known = spans.get(spec) ?? new Map<readonly number[], number>()
  spans.set(spec, known)
  let far = known.get(pose)
  if (far !== undefined) return far
  far = spec.half
  const links = solveLinks(spec, pose)
  const sizes = [
    ...[...spec.colliders, ...(spec.shell ?? [])].map((c) => {
      const { shape } = c
      const half: Vec3 =
        shape.type === 'box'
          ? shape.half
          : shape.type === 'cylinder'
            ? [shape.radius, shape.halfHeight, shape.radius]
            : shape.type === 'ball'
              ? [shape.radius, shape.radius, shape.radius]
              : [0, 0, 0]
      return { part: c, half }
    }),
    ...spec.rollers.map((r) => ({ part: r, half: [r.radius, r.radius, r.radius] as Vec3 })),
  ]
  for (const { part, half } of sizes) {
    if (part.link === 'base') continue
    const at = mounted(links, part)
    for (let i = 0; i < 8; i++) {
      const [a, b, c] = half.map((v, k) => (i & (1 << k) ? v : -v))
      const p = new Vector3(a, b, c).applyQuaternion(at.rotation).add(at.position)
      if (p.y < railTop) far = Math.max(far, Math.abs(p.x))
    }
  }
  known.set(pose, far)
  return far
}
const railTop = 0.508

const learnt = new WeakMap<RobotSpec, readonly (readonly number[])[]>()
/** Poses this robot uses anyway, for an arm that has to go round something. */
export function knownPoses(spec: RobotSpec) {
  let found = learnt.get(spec)
  if (!found) {
    const own = Object.entries(drills[spec.id] ?? {})
      .filter(([name]) => isRow(name.split(':')[0] as Job))
      .flatMap(([, { pose, lift, via }]) => [via, lift, pose])
    found = [spec.poses.stow, ...own].filter((q): q is readonly number[] => !!q)
    learnt.set(spec, found)
  }
  return found
}

/** Chassis speed along a run, m/s, for a distance still to the piece: up to the
 *  closing speed, then braking to stand still where the run ends. */
export function runSpeed(how: Technique, gap: number, most = Infinity) {
  const left = gap - (how.reach - (how.past ?? 0))
  const pace = gap < how.reach + 0.12 ? how.close : Math.max(how.close, 0.9)
  const way = Math.abs(left)
  return Math.sign(left) * Math.min(most, pace, 5 * way, Math.sqrt(7 * way))
}
/** Straight driving before the hand meets a piece, metres. */
export const runUp = 0.42

const least = 0.5 // of practice runs, before a robot tries something in a match
const known = new WeakMap<RobotSpec, Map<string, Technique | undefined>>()
/** What a robot does for a job, or undefined if it cannot do it. Pass a drill to
 *  try one that is not in the table. */
export function technique(spec: RobotSpec, job: Job, kind: Kind, drill?: Drill) {
  if (drill) return build(spec, job, kind, drill)
  let all = known.get(spec)
  if (!all) known.set(spec, (all = new Map()))
  const name = `${job}:${kind}`
  if (!all.has(name)) all.set(name, build(spec, job, kind, drills[spec.id]?.[name]))
  return all.get(name)
}
function build(spec: RobotSpec, job: Job, kind: Kind, drill?: Drill): Technique | undefined {
  if (!drill || (drill.rate ?? 1) < least) return
  const name = poseName(spec, poseFor(job), kind)
  return {
    ...drill,
    carry: carryPose(spec, kind),
    rear: !!name && !!spec.rear?.includes(name),
    stroke: strokeFor(spec, kind),
  }
}
