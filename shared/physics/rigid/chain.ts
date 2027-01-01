// Moves a piece that bends while something has hold of it: wheels, a grip that
// has set, or a hard squeeze. It also carries one that flies fast past a wall. Its
// solids weigh a few grams and what presses on them is stiff, so everything has to
// be solved together: joints, wheels, surfaces and the piece against itself. The
// rigid solver only says what it touches until this lets go. Two solvers that share
// a body of 20 g disagree by a little every step, and it never comes to rest.
import type { Vec3 } from '../../robot'
import { firmness, type Chain } from './flexible'
import { add, dot, multiply, normalize, rotate, turnBetween, type Quat } from './math'
import type { Surface } from './shapes'
import { dragAxle, LinkedTreads } from './rollerDrive'
import {
  addSupports,
  findJoined,
  owners,
  patches,
  reachable,
  rise,
  size,
  treadMass,
  tractionAxes,
  wheelOf,
  type Pressed,
  type TreadReaction,
  reportReaction,
  type Shaft,
  type Skin,
  type Support,
} from './wheels'

type Placed = { position: Vec3; rotation: Quat }
export type Link = {
  /** Middle of its mass, and how far that is from the origin of its frame. */
  center: Vec3
  offset: Vec3
  rotation: Quat
  velocity: Vec3
  spin: Vec3
  mass: number
  /** In world axes: xx xy xz yy yz zz. */
  inertia: readonly number[]
  reach: number
  skin: Required<Skin>
  /** Depth that counts as one firm squeeze, however thin the solid is. */
  firm: number
  /** Its surface when the frame is somewhere. */
  surface: (at: Placed) => (x: number, y: number, z: number, out: Surface) => void
}
/** A surface near the piece. The skin is a spring where they touch, and further
 *  off it may come no closer than touching. */
export type Wall = Support & {
  solid: number
  /** Negative while there is a gap, metres. */
  depth: number
  /** Points that share this contact. */
  points: number
  /** Another solid of the same piece, when it folds against itself. */
  against?: number
  /** The robot it belongs to. */
  robot?: number
  /** Where a quick solid will meet the wall, from where it is after `time` and at
   *  the speed it has then. Within one step it can pass a thin bar, which until then
   *  is straight ahead of it. */
  look?: (at: Placed, velocity: Vec3, time: number, span: number) => Spot | undefined
}
/** Where two solids are nearest, and how deep. */
export type Spot = { at: Vec3; normal: Vec3; depth: number }
/** Friction that has set: the motion it holds a solid to, and its limits. */
export type Clamp = { solid: number; velocity: Vec3; spin: Vec3; limit: number; torsion: number }

/** The answer of the last step, to start the next one from. Forces, N and N m,
 *  hardly change from one step to the next. */
export type Memory = {
  velocities: Float64Array
  joints: Float64Array
  drags: Map<number, Vec3>
  motors: Map<number, number>
}
export type ChainPress = {
  memory: Memory
  /** Where the frame of every solid is at the end of the step. */
  poses: Placed[]
  /** Normal force of the wheels, N, in all and by shaft, and the speeds they are
   *  left with. */
  force: number
  shafts: number[]
  speeds: number[]
  /** Normal force of each shaft on each solid, N. */
  bearing: { solid: number; shaft: number; load: number }[]
  /** Force on each wall, N. */
  walls: number[]
  /** Robot that each solid had to give way to, squeezed flat against something. */
  gave: (number | undefined)[]
}
export type ChainStep = {
  react?: TreadReaction
  chain: Chain
  solids: readonly Link[]
  shafts: readonly Shaft[]
  /** A number for each shaft that stays with it from step to step, and its robot. */
  ids: readonly number[]
  robots: readonly number[]
  walls: readonly Wall[]
  clamps: readonly Clamp[]
  dt: number
  gravity: number
  /** Share of its speed that the air leaves it in this step. */
  glide: number
  /** Wheels that a solid gives way to. */
  skip: (shaft: number, solid: number) => boolean
  /** Wheels whose friction has set on a solid. They press, and a clamp holds. */
  set: (shaft: number, solid: number) => boolean
  last?: Memory
}

const { sqrt, max, min } = Math
// A foam ring moves 25 mm in a step at intake speed, past rollers of 16 mm. Small
// steps with a few passes each are worth more than one with many.
const substeps = 4
const passes = 5
const closing = 0.2 // share of the gap at a joint to close in a substep
const widest = 1.8 // chord of the sharpest bend, 128 degrees
/** Firm depths, both sides together, before a pinched piece gives way. Resistance
 *  is then five times its linear part. A cube pressed to the carpet by a hand that
 *  picks it up reaches 1.6. */
export const crush = 2

type Numbers = Float64Array
const vec = (a: ArrayLike<number>, i: number): Vec3 => [a[i], a[i + 1], a[i + 2]]
const back = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w]
function shorten(p: Vec3, most: number): Vec3 {
  const l = sqrt(dot(p, p))
  return l > most ? [(p[0] * most) / l, (p[1] * most) / l, (p[2] * most) / l] : p
}
// Invert a small matrix in place. All of these are symmetric and positive, or
// close to the identity, so no pivoting is needed.
function invert(m: Numbers, n: number, at = 0) {
  for (let i = 0; i < n; i++) {
    const p = 1 / m[at + i * n + i]
    m[at + i * n + i] = 1
    for (let k = 0; k < n; k++) m[at + i * n + k] *= p
    for (let j = 0; j < n; j++) {
      if (j === i) continue
      const f = m[at + j * n + i]
      m[at + j * n + i] = 0
      for (let k = 0; k < n; k++) m[at + j * n + k] -= f * m[at + i * n + k]
    }
  }
}
const times = (m: Numbers, x: number, y: number, z: number): Vec3 => [
  m[0] * x + m[1] * y + m[2] * z,
  m[3] * x + m[4] * y + m[5] * z,
  m[6] * x + m[7] * y + m[8] * z,
]

/** One step of a piece that bends. */
export function pressChain(step: ChainStep): ChainPress {
  const { chain, solids, shafts, ids, robots, walls, clamps, gravity, skip, set, last } = step
  const n = solids.length
  const dt = step.dt / substeps

  // Where the solids are, with their velocity and spin, six numbers each.
  const center = solids.map((s) => s.center)
  const turned = solids.map((s) => s.rotation)
  const offsets = solids.map((s) => rotate(back(s.rotation), s.offset))
  const v = new Float64Array(6 * n)
  if (last) v.set(last.velocities)
  else
    solids.forEach(({ velocity, spin }, i) => {
      v.set(velocity, 6 * i)
      v.set(spin, 6 * i + 3)
    })
  for (let i = 0; i < 6 * n; i++) if (i % 6 < 3) v[i] *= step.glide
  // What each solid does with an impulse and a twist, 6 by 6. The springs that
  // press on it count as part of its mass. They are far too stiff for its weight
  // to be worked out by passes.
  const answer = new Float64Array(36 * n)
  const bodies = solids.map(({ skin }, i): Pressed => ({
    center: center[i],
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    inverseMass: 0,
    inverseInertia: [0, 0, 0, 0, 0, 0],
    parts: [{ skin, surface: () => {} }],
  }))
  const joints = chain.joints.map((j, k) => ({
    ...j,
    armA: add(j.armA, offsets[j.a], -1),
    armB: add(j.armB, offsets[j.b], -1),
    ra: j.armA,
    rb: j.armB,
    bias: j.armA,
    // What the joint and its spring feel of the two solids, inverted.
    pull: new Float64Array(9),
    system: new Float64Array(9),
    inverse: new Float64Array(9),
    soft: new Float64Array(9),
    // Torque of the spring as it is now, times a substep.
    rest: j.armA,
    // The way it is bent, how fast it may bend further, and what has stopped it.
    way: j.armA,
    room: 0,
    stop: 0,
    // Impulses of this substep so far.
    sum: vec(last?.joints ?? zeros, last ? 6 * k : 0).map((x) => x * dt),
    moment: vec(last?.joints ?? zeros, last ? 6 * k + 3 : 0).map((x) => x * dt),
  }))
  const held = clamps.map((c) => ({
    ...c,
    push: [0, 0, 0] as Vec3,
    turn: [0, 0, 0] as Vec3,
    pull: new Float64Array(9),
    system: new Float64Array(9),
  }))
  const treads = shafts.map((s) => s.speed)
  const linked = shafts.some((s) => s.coupling) ? new LinkedTreads(shafts) : undefined
  // Linked motors start each substep from the actual common speed. Never
  // warm-start a second motor impulse from one of their individual shafts.
  const motors = shafts.map((s, k) => (s.coupling ? 0 : (last?.motors.get(ids[k]) ?? 0) * dt))
  let drags = last?.drags ?? new Map<number, Vec3>()
  const depths = walls.map((w) => w.depth)
  const normals = walls.map((w) => w.normal)
  const arms = walls.map((w) => add(w.at, solids[w.solid].center, -1))
  const wallLoads = walls.map(() => 0)
  const loads = shafts.map(() => 0)
  const bearing = new Map<number, ChainPress['bearing'][0]>()
  const gave: ChainPress['gave'] = solids.map(() => undefined)
  // For every contact, what an impulse there does to its solid, 6 by 3, and to
  // the point itself, 3 by 3.
  let moves = new Float64Array(0),
    gives = new Float64Array(0)
  let ours = 0,
    count = 0
  // Nothing in a hand moves further than this in a step.
  const likely = reachable(
    shafts,
    solids.map((s) => ({ at: s.center, reach: s.reach })),
    solids.reduce((most, s) => max(most, sqrt(dot(s.velocity, s.velocity))), 3) * step.dt + 0.02,
  )
  // A solid with nothing pressing on it answers with its own mass alone.
  const plain = new Float64Array(36 * n)
  solids.forEach(({ mass, inertia }, b) => {
    lay(plain, 36 * b, mass, inertia)
    invert(plain, 6, 36 * b)
  })

  for (let sub = 0; sub < substeps; sub++) {
    find(sub * dt)
    weigh()
    // Drags are kept as forces between steps, and as impulses within one.
    begin(sub ? 1 : dt)
    for (let pass = 0; pass < passes; pass++) {
      linked?.drive(dt, pass === 0)
      drive()
      for (let k = 0; k < count; k++) contact(k)
      for (const c of held) clamp(c)
      // Run along the chain one way, then back, so a pull reaches both ends.
      for (let i = 0; i < joints.length; i++) join(joints[pass % 2 ? joints.length - 1 - i : i])
    }
    end()
  }

  linked?.write(treads)
  const rate = 1 / dt
  return {
    memory: {
      velocities: v,
      joints: Float64Array.from(
        joints.flatMap((j) => [...j.sum, ...j.moment]).map((x) => x * rate),
      ),
      drags: new Map(
        Array.from(drags, ([key, [x, y, z]]) => [key, [x * rate, y * rate, z * rate] as Vec3]),
      ),
      motors: new Map(motors.map((m, k) => [ids[k], m * rate])),
    },
    poses: center.map((at, i) => ({
      position: add(at, rotate(turned[i], offsets[i]), -1),
      rotation: turned[i],
    })),
    force: loads.reduce((sum, load) => sum + load, 0),
    shafts: loads,
    speeds: treads,
    bearing: [...bearing.values()],
    walls: wallLoads,
    gave,
  }

  // Every contact for where things are now, as rows of `patches`.
  function find(time: number) {
    for (let i = 0; i < n; i++) {
      const position = add(center[i], rotate(turned[i], offsets[i]), -1)
      const { surface, skin } = solids[i]
      bodies[i].center = center[i]
      bodies[i].parts = [{ skin, surface: surface({ position, rotation: turned[i] }) }]
    }
    const now = shafts.map((s) => ({
      ...s,
      center: add(s.center, s.velocity, time),
      axis: add(s.axis, s.axisVelocity, time),
    }))
    const parts = bodies.map((b) => b.parts[0])
    const joined = solids.map((s, i) => ({ at: center[i], reach: s.reach }))
    owners.length = 0
    const past = (s: number, p: number) => gave[p] === robots[s] || skip(s, p)
    ours = count = findJoined(now, parts, joined, (p) => bodies[p], dt, past, likely)
    for (let k = 0; k < ours; k++)
      if (set(owners[k], patches[k * size + 22])) patches[k * size + 12] = 0
    walls.forEach((wall, w) => {
      const { solid, points, velocity, look } = wall
      if (look && (time || depths[w] < 0)) {
        const position = add(center[solid], rotate(turned[solid], offsets[solid]), -1)
        const spot = look({ position, rotation: turned[solid] }, vec(v, 6 * solid), time, dt)
        depths[w] = spot?.depth ?? -Infinity
        if (spot) {
          normals[w] = spot.normal
          arms[w] = add(spot.at, center[solid], -1)
        }
      }
      const normal = normals[w]
      const depth = Math.max(-1, depths[w])
      const at = add(center[solid], arms[w])
      count = addSupports([{ ...wall, normal, at }], bodies[solid], count)
      const i = (count - 1) * size
      patches[i + 9] = dot(velocity, normal)
      if (depth <= 0) {
        patches[i + 9] -= depth / dt
        return
      }
      const { stiffness, firm, relaxation } = solids[solid].skin
      const k = (dt * stiffness) / points
      patches[i + 10] = k * depth * rise(depth, firm)
      patches[i + 11] = k * (relaxation + dt * (1 + 3 * (depth / firm) ** 2))
    })
    for (let k = 0; k < count; k++) patches.fill(0, k * size + 14, k * size + 18)
    giveWay()
  }
  // A robot moves whatever stands behind the piece. Let its hand through a solid
  // it has squeezed flat, before the solid is forced through a wall or itself.
  function giveWay() {
    const strains = new Map<number, Map<number, number>>()
    for (let k = 0; k < count; k++) {
      const wall = k < ours ? undefined : walls[k - ours]
      const b = patches[k * size + 22]
      const depth = wall ? depths[k - ours] : patches[k * size + 18]
      if (!(depth > 0)) continue
      let sides = strains.get(b)
      if (!sides) strains.set(b, (sides = new Map()))
      const side = (wall ? wall.robot : robots[owners[k]]) ?? -1
      const share = wall?.against === undefined ? 1 : 0.5
      sides.set(side, max(sides.get(side) ?? 0, (share * depth) / solids[b].firm))
    }
    for (const [b, sides] of strains) {
      const order = Array.from(sides).sort((p, q) => q[1] - p[1])
      if (order.length < 2 || order[0][1] + order[1][1] < crush) continue
      gave[b] = order.find(([side]) => side >= 0)?.[0]
    }
    for (let k = 0; k < count; k++) {
      const robot = k < ours ? robots[owners[k]] : walls[k - ours].robot
      if (robot === undefined || gave[patches[k * size + 22]] !== robot) continue
      patches.fill(0, k * size + 10, k * size + 13)
    }
  }
  // A spring on one solid alone. Those between two solids are left to the passes.
  function firm(k: number) {
    return (
      patches[k * size + 11] !== Infinity && (k < ours || walls[k - ours].against === undefined)
    )
  }

  function weigh() {
    // Springs by the solid they press on, as linked lists.
    const active = Array.from({ length: count }, (_, k) => firm(k))
    const first = solids.map(() => -1),
      next: number[] = []
    for (let k = count - 1; k >= 0; k--) {
      const b = patches[k * size + 22]
      next[k] = first[b]
      first[b] = k
    }
    for (let i = 0; i < n; i++) v[6 * i + 1] -= gravity * dt
    const start = v.slice()
    const push = new Float64Array(6),
      j = new Float64Array(6)
    // A spring only pushes. Leave out those that would pull, and look again.
    let stale = solids.map(() => true)
    for (let round = 0; round < 3; round++) {
      for (let b = 0; b < n; b++) {
        if (!stale[b]) continue
        const at = 36 * b,
          o = 6 * b
        let pressed = false
        for (let k = first[b]; k >= 0; k = next[k]) {
          const row = k * size
          if (!active[k]) continue
          if (!pressed) {
            pressed = true
            lay(answer, at, solids[b].mass, solids[b].inertia)
            for (let p = 0; p < 6; p++) {
              push[p] = 0
              for (let q = 0; q < 6; q++) push[p] += answer[at + 6 * p + q] * start[o + q]
            }
          }
          const g = patches[row + 11]
          const f = patches[row + 10] - g * patches[row + 9]
          const rx = patches[row],
            ry = patches[row + 1],
            rz = patches[row + 2]
          j[0] = patches[row + 3]
          j[1] = patches[row + 4]
          j[2] = patches[row + 5]
          j[3] = ry * j[2] - rz * j[1]
          j[4] = rz * j[0] - rx * j[2]
          j[5] = rx * j[1] - ry * j[0]
          for (let p = 0; p < 6; p++) {
            push[p] -= j[p] * f
            const h = g * j[p]
            for (let q = 0; q < 6; q++) answer[at + 6 * p + q] += h * j[q]
          }
        }
        if (!pressed) {
          for (let p = 0; p < 36; p++) answer[at + p] = plain[at + p]
          for (let p = 0; p < 6; p++) v[o + p] = start[o + p]
          continue
        }
        invert(answer, 6, at)
        for (let p = 0; p < 6; p++) {
          let sum = 0
          for (let q = 0; q < 6; q++) sum += answer[at + 6 * p + q] * push[q]
          v[o + p] = sum
        }
      }
      stale = solids.map(() => false)
      let again = false
      for (let k = 0; k < count; k++) {
        if (!active[k] || loadOf(k) >= 0) continue
        active[k] = false
        again = stale[patches[k * size + 22]] = true
      }
      if (!again) break
    }
    for (let k = 0; k < count; k++)
      if (!active[k] && firm(k)) patches[k * size + 10] = patches[k * size + 11] = 0

    if (moves.length < 18 * count) {
      moves = new Float64Array(36 * count)
      gives = new Float64Array(18 * count)
    }
    for (let k = 0; k < count; k++) {
      const row = k * size
      reach(patches[row + 22], vec(patches, row), moves, 18 * k, gives, 9 * k)
    }
    for (const j of joints) {
      const { a, b } = j
      j.ra = rotate(turned[a], j.armA)
      j.rb = rotate(turned[b], j.armB)
      const one = new Float64Array(9)
      reach(a, j.ra, undefined, 0, j.pull, 0)
      reach(b, j.rb, undefined, 0, one, 0)
      for (let i = 0; i < 9; i++) j.pull[i] += one[i]
      invert(j.pull, 3)
      const gap = add(add(center[b], j.rb), add(center[a], j.ra), -1)
      const c = closing / dt
      j.bias = [gap[0] * c, gap[1] * c, gap[2] * c]
      // Torque of the spring at the end of the substep, for the spin it ends with.
      const A = turned[a],
        B = turned[b]
      const near = A[0] * B[0] + A[1] * B[1] + A[2] * B[2] + A[3] * B[3] < 0 ? -1 : 1
      const between = A.map((x, i) => x + near * B[i]) as unknown as Quat
      const t = rotate(normalize(between), j.along)
      const angle = turnBetween(A, B)
      const about = dot(angle, t)
      const chord = sqrt(dot(angle, angle))
      j.way = chord > 1e-6 ? [angle[0] / chord, angle[1] / chord, angle[2] / chord] : [0, 0, 0]
      j.room = (widest - chord) / dt
      j.stop = 0
      const { push: harder, slope } = firmness(dot(angle, angle), j.firm)
      j.rest = [0, 1, 2].map(
        (i) => -dt * harder * (j.bend * angle[i] + (j.twist - j.bend) * about * t[i]),
      ) as unknown as Vec3
      const h = dt * (dt * slope + j.relaxation)
      for (let p = 0; p < 3; p++)
        for (let q = 0; q < 3; q++) {
          j.soft[3 * p + q] = h * ((p === q ? j.bend : 0) + (j.twist - j.bend) * t[p] * t[q])
          j.inverse[3 * p + q] =
            answer[36 * a + 6 * (3 + p) + 3 + q] + answer[36 * b + 6 * (3 + p) + 3 + q]
        }
      for (let p = 0; p < 3; p++)
        for (let q = 0; q < 3; q++) {
          let x = p === q ? 1 : 0
          for (let i = 0; i < 3; i++) x += j.soft[3 * p + i] * j.inverse[3 * i + q]
          j.system[3 * p + q] = x
        }
      invert(j.system, 3)
    }
    for (const { solid, pull, system } of held) {
      for (let p = 0; p < 3; p++)
        for (let q = 0; q < 3; q++) {
          pull[3 * p + q] = answer[36 * solid + 6 * p + q]
          system[3 * p + q] = answer[36 * solid + 6 * (3 + p) + 3 + q]
        }
      invert(pull, 3)
      invert(system, 3)
    }
  }
  // What an impulse at the end of an arm does to a solid and to that point.
  function reach(
    b: number,
    [x, y, z]: Vec3,
    out: Numbers | undefined,
    at: number,
    give: Numbers,
    to: number,
  ) {
    const m = 36 * b
    for (let c = 0; c < 3; c++) {
      // The arm crossed with one axis.
      const p = c === 0 ? 0 : c === 1 ? -z : y,
        q = c === 0 ? z : c === 1 ? 0 : -x,
        r = c === 0 ? -y : c === 1 ? x : 0
      for (let i = 0; i < 6; i++) {
        const o = m + 6 * i
        col[i] = answer[o + c] + answer[o + 3] * p + answer[o + 4] * q + answer[o + 5] * r
        if (out) out[at + 3 * i + c] = col[i]
      }
      give[to + c] = col[0] + col[4] * z - col[5] * y
      give[to + 3 + c] = col[1] + col[5] * x - col[3] * z
      give[to + 6 + c] = col[2] + col[3] * y - col[4] * x
    }
  }
  // Normal impulse of a spring, for the velocity its solid has now.
  function loadOf(k: number) {
    const i = k * size,
      g = patches[i + 11]
    const o = 6 * patches[i + 22]
    const rx = patches[i],
      ry = patches[i + 1],
      rz = patches[i + 2]
    const near =
      (v[o] + v[o + 4] * rz - v[o + 5] * ry) * patches[i + 3] +
      (v[o + 1] + v[o + 5] * rx - v[o + 3] * rz) * patches[i + 4] +
      (v[o + 2] + v[o + 3] * ry - v[o + 4] * rx) * patches[i + 5] -
      patches[i + 9]
    return patches[i + 10] + g * near
  }

  // Start from the last answer. It hardly changes.
  function begin(scale: number) {
    const past = drags
    drags = new Map()
    for (const { a, b, ra, rb, sum, moment } of joints) {
      kick(a, ra, sum[0], sum[1], sum[2])
      kick(b, rb, -sum[0], -sum[1], -sum[2])
      spin(a, moment[0], moment[1], moment[2], -1)
      spin(b, moment[0], moment[1], moment[2], 1)
    }
    for (const { solid, push, turn } of held) {
      kick(solid, [0, 0, 0], push[0], push[1], push[2])
      spin(solid, turn[0], turn[1], turn[2], 1)
    }
    for (let k = 0; k < shafts.length; k++) treads[k] += motors[k] / treadMass
    for (let k = 0; k < ours; k++) {
      const i = k * size
      // The drag of friction that has since set is up to the clamp.
      const drag = patches[i + 12] ? past.get(keyOf(k)) : undefined
      if (!drag) continue
      const axis = tractionAxes[k]
      const previous = axis ? dot(axis, drag) * scale : 0
      const [x, y, z] = shorten(
        axis
          ? [axis[0] * previous, axis[1] * previous, axis[2] * previous]
          : [drag[0] * scale, drag[1] * scale, drag[2] * scale],
        patches[i + 12] * max(0, loadOf(k)),
      )
      const impulse = x * patches[i + 19] + y * patches[i + 20] + z * patches[i + 21]
      const axle = linked?.axles[owners[k]]
      if (axle) dragAxle(axle, impulse)
      else treads[owners[k]] -= impulse / treadMass
      patches[i + 15] = x
      patches[i + 16] = y
      patches[i + 17] = z
      shove(k, x, y, z)
    }
  }
  function keyOf(k: number) {
    return (ids[owners[k]] * 64 + wheelOf[k]) * 64 + patches[k * size + 22]
  }

  // Move on by a substep, and add up what pressed.
  function end() {
    for (let k = 0; k < count; k++) {
      const i = k * size
      const load = (firm(k) ? max(0, loadOf(k)) : patches[i + 14]) / step.dt
      if (k >= ours) {
        wallLoads[k - ours] += load
        continue
      }
      drags.set(keyOf(k), vec(patches, i + 15))
      if (!(load > 0)) continue
      const shaft = owners[k],
        solid = patches[i + 22]
      if (step.react) reportReaction(k, center[solid], load * step.dt, step.react)
      loads[shaft] += load
      const key = shaft * n + solid
      const entry = bearing.get(key) ?? { solid, shaft, load: 0 }
      entry.load += load
      bearing.set(key, entry)
    }
    walls.forEach(({ solid, velocity, against }, w) => {
      // The point nearest the wall stays the nearest as a round solid rolls.
      const other = against === undefined ? velocity : pointOf(against, across(w))
      depths[w] += dot(add(pointOf(solid, arms[w]), other, -1), normals[w]) * dt
    })
    for (let i = 0; i < n; i++) {
      const k = 6 * i,
        h = dt / 2
      center[i] = add(center[i], vec(v, k), dt)
      turned[i] = normalize(multiply([v[k + 3] * h, v[k + 4] * h, v[k + 5] * h, 1], turned[i]))
    }
  }
  // Arm of a fold on the solid at its other side.
  function across(w: number) {
    const { solid, against } = walls[w]
    return add(add(center[solid], arms[w]), center[against!], -1)
  }
  function pointOf(b: number, [x, y, z]: Vec3): Vec3 {
    const i = 6 * b
    return [
      v[i] + v[i + 4] * z - v[i + 5] * y,
      v[i + 1] + v[i + 5] * x - v[i + 3] * z,
      v[i + 2] + v[i + 3] * y - v[i + 4] * x,
    ]
  }

  function kick(b: number, [rx, ry, rz]: Vec3, x: number, y: number, z: number) {
    const m = 36 * b,
      p = ry * z - rz * y,
      q = rz * x - rx * z,
      r = rx * y - ry * x
    for (let i = 0; i < 6; i++) {
      const o = m + 6 * i
      v[6 * b + i] +=
        answer[o] * x +
        answer[o + 1] * y +
        answer[o + 2] * z +
        answer[o + 3] * p +
        answer[o + 4] * q +
        answer[o + 5] * r
    }
  }
  function spin(b: number, x: number, y: number, z: number, sign: number) {
    const m = 36 * b + 3
    for (let i = 0; i < 6; i++) {
      const o = m + 6 * i
      v[6 * b + i] += sign * (answer[o] * x + answer[o + 1] * y + answer[o + 2] * z)
    }
  }
  // An impulse at a contact.
  function shove(k: number, x: number, y: number, z: number) {
    const o = 6 * patches[k * size + 22],
      m = 18 * k
    for (let i = 0; i < 6; i++)
      v[o + i] += moves[m + 3 * i] * x + moves[m + 3 * i + 1] * y + moves[m + 3 * i + 2] * z
  }

  // Each motor pulls its tread back to speed until it stalls.
  function drive() {
    for (let k = 0; k < shafts.length; k++) {
      if (shafts[k].coupling) continue
      const most = shafts[k].pull * dt
      const push = motors[k] + treadMass * (shafts[k].target - treads[k])
      const now = max(-most, min(most, push))
      treads[k] += (now - motors[k]) / treadMass
      motors[k] = now
    }
  }

  function contact(k: number) {
    const i = k * size,
      shaft = owners[k],
      b = patches[i + 22]
    const r = vec(patches, i)
    const nx = patches[i + 3],
      ny = patches[i + 4],
      nz = patches[i + 5]
    const g = 9 * k
    let load: number
    if (firm(k)) load = max(0, loadOf(k))
    else {
      // A gap that may close but no further, or two folds that press together.
      const against = k < ours ? undefined : walls[k - ours].against
      const [x, y, z] = pointOf(b, r)
      let near = x * nx + y * ny + z * nz - patches[i + 9]
      let inverse =
        nx * (gives[g] * nx + gives[g + 1] * ny + gives[g + 2] * nz) +
        ny * (gives[g + 3] * nx + gives[g + 4] * ny + gives[g + 5] * nz) +
        nz * (gives[g + 6] * nx + gives[g + 7] * ny + gives[g + 8] * nz)
      const other = against === undefined ? undefined : across(k - ours)
      if (other) {
        near -= dot(pointOf(against!, other), [nx, ny, nz])
        const w = new Float64Array(9)
        reach(against!, other, undefined, 0, w, 0)
        inverse += dot(times(w, nx, ny, nz), [nx, ny, nz])
      }
      const give = patches[i + 11],
        old = patches[i + 14]
      const free = near + old * inverse
      load = max(
        0,
        give === Infinity ? free / inverse : (patches[i + 10] + give * free) / (1 + give * inverse),
      )
      patches[i + 14] = load
      const d = old - load
      shove(k, d * nx, d * ny, d * nz)
      // Folds slide on each other freely.
      if (other) return kick(against!, other, -d * nx, -d * ny, -d * nz)
    }
    const px = patches[i + 15],
      py = patches[i + 16],
      pz = patches[i + 17]
    const limit = patches[i + 12] * load
    if (!limit && !px && !py && !pz) return
    // Drag the surface toward the tread until the rubber slips.
    const axle = linked?.axles[shaft]
    const run = shaft < 0 ? 0 : axle ? axle.lever * axle.motor.speed : treads[shaft]
    const ex = patches[i + 19],
      ey = patches[i + 20],
      ez = patches[i + 21]
    const [sx, sy, sz] = pointOf(b, r)
    let ux = patches[i + 6] + run * ex - sx,
      uy = patches[i + 7] + run * ey - sy,
      uz = patches[i + 8] + run * ez - sz
    const off = ux * nx + uy * ny + uz * nz
    ux -= off * nx
    uy -= off * ny
    uz -= off * nz
    const axis = tractionAxes[k]
    if (axis) {
      const speed = ux * axis[0] + uy * axis[1] + uz * axis[2]
      ux = speed * axis[0]
      uy = speed * axis[1]
      uz = speed * axis[2]
    }
    const slip = sqrt(ux * ux + uy * uy + uz * uz)
    let fx = px,
      fy = py,
      fz = pz
    if (slip > 1e-9) {
      const x = ux / slip,
        y = uy / slip,
        z = uz / slip
      const along = x * ex + y * ey + z * ez
      const heavy =
        x * (gives[g] * x + gives[g + 1] * y + gives[g + 2] * z) +
        y * (gives[g + 3] * x + gives[g + 4] * y + gives[g + 5] * z) +
        z * (gives[g + 6] * x + gives[g + 7] * y + gives[g + 8] * z) +
        (along * along) / (axle?.mass ?? treadMass)
      fx += ux / heavy
      fy += uy / heavy
      fz += uz / heavy
    }
    const drag = sqrt(fx * fx + fy * fy + fz * fz)
    if (drag > limit) {
      const s = limit / drag
      fx *= s
      fy *= s
      fz *= s
    }
    if (shaft >= 0) {
      const impulse = (fx - px) * ex + (fy - py) * ey + (fz - pz) * ez
      if (axle) dragAxle(axle, impulse)
      else treads[shaft] -= impulse / treadMass
    }
    patches[i + 15] = fx
    patches[i + 16] = fy
    patches[i + 17] = fz
    shove(k, fx - px, fy - py, fz - pz)
  }

  function join(j: (typeof joints)[0]) {
    const { a, b, ra, rb, pull, bias, soft, inverse, system, rest, sum, moment } = j
    // The two sides of a joint stay together.
    const [ax, ay, az] = pointOf(a, ra),
      [bx, by, bz] = pointOf(b, rb)
    const [x, y, z] = times(pull, bx - ax + bias[0], by - ay + bias[1], bz - az + bias[2])
    sum[0] += x
    sum[1] += y
    sum[2] += z
    kick(a, ra, x, y, z)
    kick(b, rb, -x, -y, -z)
    // The spring, as if this were its first pass.
    const [ox, oy, oz] = moment
    const i = 6 * a + 3,
      o = 6 * b + 3
    const was = times(inverse, ox, oy, oz)
    const eased = times(
      soft,
      v[o] - v[i] - was[0],
      v[o + 1] - v[i + 1] - was[1],
      v[o + 2] - v[i + 2] - was[2],
    )
    const [tx, ty, tz] = times(system, rest[0] - eased[0], rest[1] - eased[1], rest[2] - eased[2])
    moment[0] = tx
    moment[1] = ty
    moment[2] = tz
    spin(a, tx - ox, ty - oy, tz - oz, -1)
    spin(b, tx - ox, ty - oy, tz - oz, 1)
    // Short of folding flat, however hard it is pressed.
    const [wx, wy, wz] = j.way
    const turning =
      (v[o] - v[i]) * wx + (v[o + 1] - v[i + 1]) * wy + (v[o + 2] - v[i + 2]) * wz - j.room
    if (turning <= 0 && !j.stop) return
    const stop = max(0, j.stop + turning / dot(times(inverse, wx, wy, wz), j.way))
    const more = j.stop - stop
    j.stop = stop
    spin(b, more * wx, more * wy, more * wz, 1)
    spin(a, more * wx, more * wy, more * wz, -1)
  }

  function clamp(c: (typeof held)[0]) {
    const i = 6 * c.solid
    const needed = times(
      c.pull,
      c.velocity[0] - v[i],
      c.velocity[1] - v[i + 1],
      c.velocity[2] - v[i + 2],
    )
    const push = shorten(add(c.push, needed), c.limit * dt)
    kick(c.solid, [0, 0, 0], push[0] - c.push[0], push[1] - c.push[1], push[2] - c.push[2])
    c.push = push
    const round = times(c.system, c.spin[0] - v[i + 3], c.spin[1] - v[i + 4], c.spin[2] - v[i + 5])
    const turn = shorten(add(c.turn, round), c.torsion * dt)
    spin(c.solid, turn[0] - c.turn[0], turn[1] - c.turn[1], turn[2] - c.turn[2], 1)
    c.turn = turn
  }
}
const zeros = [0, 0, 0]
const col = new Float64Array(6)
// Mass and inertia of a solid as a 6 by 6.
function lay(out: Numbers, at: number, mass: number, m: readonly number[]) {
  out.fill(0, at, at + 36)
  out[at] = out[at + 7] = out[at + 14] = mass
  out[at + 21] = m[0]
  out[at + 22] = out[at + 27] = m[1]
  out[at + 23] = out[at + 33] = m[2]
  out[at + 28] = m[3]
  out[at + 29] = out[at + 34] = m[4]
  out[at + 35] = m[5]
}
