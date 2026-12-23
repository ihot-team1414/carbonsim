// Arms are solid. A link that runs into the field or another robot gives way at
// its own joints if they were moving it, and holds the chassis back if that was.
// Pieces are not in here. They give way to a robot, and Rapier moves them.
import type { RobotSpec } from '../../robot'
import type { Chassis, Mechanism, MechanismState } from './mechanism'
import {
  add,
  clamp,
  compose,
  identity,
  length,
  relative,
  rotate,
  turnBetween,
  type Pose,
  type Quat,
  type Vec3,
} from './math'
import { gap, placed, type Placed } from './rapier'
import type { Solid } from './shapes'
import type { Fixture, Party } from './types'

/** Lower and upper corner, two points on a diagonal of an upright box. */
type Bounds = [number, number, number, number, number, number]
type Part = Placed & {
  link: number
  /** Middle and half size of a box around it, in its own frame. */
  middle: Vec3
  half: Vec3
}
export type Wall = Part & { party: Party; now: Pose; stance: Stance; bounds: Bounds }
/** Where a link has just run into something. */
export type Clash = {
  link: string
  other: Party
  at: Vec3
  /** Out of the other surface, toward the link. */
  normal: Vec3
  /** Closing speed, m/s. Near zero while it only leans there. */
  speed: number
}
type Meeting = {
  a: number
  part: Part
  b?: number
  other: Part
  at: Vec3
  normal: Vec3
  depth: number
}
/** One robot while its step is being worked out. */
type Mover = {
  mechanism: Mechanism
  motion: MechanismState
  parts: readonly Part[]
  chassis: Chassis
  q: number[]
  links: Pose[]
  stances: Stance[]
  bounds: Bounds[]
  /** What this step, or this part of it, asks for. */
  dx: number
  dz: number
  dyaw: number
  dq: number[]
  /** The furthest any of its parts goes in the step, metres. */
  way: number
  walls: readonly Wall[]
}

const slop = 0.0005 // m that surfaces may overlap at rest, so contact is steady
const stride = 0.02 // m a part may travel before looking again. A post is 42 mm.
const recover = 0.5 // m/s, at which a robot set down inside something comes out
const spinRadius = 0.135 // m², yaw inertia over mass of a square chassis
const quiet = 1e-9
/** Room around a part for how far it goes in a step, metres. */
const roomFor = (way: number) => slop + Math.min(way, 0.2)
const floor = 0.01 // m. Whatever is no higher than this cannot catch an arm.

const boxOf = (points: readonly Vec3[]): Pick<Part, 'middle' | 'half'> => {
  const low = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])))
  const high = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])))
  return {
    middle: low.map((v, k) => (v + high[k]) / 2) as unknown as Vec3,
    half: low.map((v, k) => (high[k] - v) / 2) as unknown as Vec3,
  }
}
function boxAround({ shape }: Solid): Pick<Part, 'middle' | 'half'> {
  switch (shape.type) {
    case 'box':
      return { middle: [0, 0, 0], half: shape.half }
    case 'ball':
      return { middle: [0, 0, 0], half: [shape.radius, shape.radius, shape.radius] }
    case 'cylinder':
      return { middle: [0, 0, 0], half: [shape.radius, shape.halfHeight, shape.radius] }
    case 'capsule':
      return {
        middle: [0, 0, 0],
        half: [shape.radius, shape.halfHeight + shape.radius, shape.radius],
      }
    case 'taper': {
      const r = Math.max(shape.bottom, shape.top)
      return { middle: [0, 0, 0], half: [r, shape.halfHeight, r] }
    }
    case 'torus': {
      // It comes back as short capsules, each turned its own way.
      const r = shape.radius + shape.tube
      return { middle: [0, 0, 0], half: [r, r, r] }
    }
    case 'hull':
      return boxOf(shape.points)
  }
}
const known = new WeakMap<Solid, Omit<Part, 'link'>[]>()
function partOf(solid: Solid, link: number): Part[] {
  let found = known.get(solid)
  if (!found) {
    found = placed(solid).map((p) => ({ ...p, ...boxAround(solid) }))
    known.set(solid, found)
  }
  return found.map((p) => ({ ...p, link }))
}

/** Where a part's own box is: its middle, its three axes and half its size. This
 *  runs for every link of every robot in every step, so it makes no other arrays. */
type Stance = readonly number[]
function stanceOf(
  { middle, half, pose }: Pick<Part, 'middle' | 'half' | 'pose'>,
  { position: [px, py, pz], rotation: [ax, ay, az, aw] }: Pose,
): Stance {
  const [bx, by, bz, bw] = pose.rotation
  // Middle in the part's frame, then in the link's, then in the world.
  const [u, v, t] = middle
  let i = 2 * (by * t - bz * v),
    j = 2 * (bz * u - bx * t),
    k = 2 * (bx * v - by * u)
  const [ox, oy, oz] = pose.position
  const mx = u + bw * i + by * k - bz * j + ox,
    my = v + bw * j + bz * i - bx * k + oy,
    mz = t + bw * k + bx * j - by * i + oz
  i = 2 * (ay * mz - az * my)
  j = 2 * (az * mx - ax * mz)
  k = 2 * (ax * my - ay * mx)
  const x = aw * bx + ax * bw + ay * bz - az * by,
    y = aw * by - ax * bz + ay * bw + az * bx,
    z = aw * bz + ax * by - ay * bx + az * bw,
    w = aw * bw - ax * bx - ay * by - az * bz
  return [
    mx + aw * i + ay * k - az * j + px,
    my + aw * j + az * i - ax * k + py,
    mz + aw * k + ax * j - ay * i + pz,
    1 - 2 * (y * y + z * z),
    2 * (x * y + w * z),
    2 * (x * z - w * y),
    2 * (x * y - w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z + w * x),
    2 * (x * z + w * y),
    2 * (y * z - w * x),
    1 - 2 * (x * x + y * y),
    half[0],
    half[1],
    half[2],
  ]
}
/** An upright box around that, with some room to spare. */
function boundsOf(s: Stance, room = 0): Bounds {
  const { abs } = Math
  const [x, y, z] = s
  const a = s[12],
    b = s[13],
    c = s[14]
  const u = abs(s[3]) * a + abs(s[6]) * b + abs(s[9]) * c + room,
    v = abs(s[4]) * a + abs(s[7]) * b + abs(s[10]) * c + room,
    w = abs(s[5]) * a + abs(s[8]) * b + abs(s[11]) * c + room
  return [x - u, y - v, z - w, x + u, y + v, z + w]
}
const apart = (a: Bounds, b: Bounds) =>
  a[0] > b[3] || a[3] < b[0] || a[1] > b[4] || a[4] < b[1] || a[2] > b[5] || a[5] < b[2]
/** Whether some direction shows more than `room` between two boxes. The upright box
 *  around a slanted tube is mostly air, and asking Rapier costs far more than this. */
function misses(a: Stance, b: Stance, room: number) {
  const { abs } = Math
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2]
  // The other box in the frame of this one.
  for (let i = 0; i < 3; i++) {
    const n = 3 + 3 * i
    const t = (between[i] = x * a[n] + y * a[n + 1] + z * a[n + 2])
    let reach = a[12 + i] + room
    for (let j = 0; j < 3; j++) {
      const m = 3 + 3 * j
      const c = a[n] * b[m] + a[n + 1] * b[m + 1] + a[n + 2] * b[m + 2]
      cosines[3 * i + j] = c
      reach += b[12 + j] * abs(c)
    }
    if (abs(t) > reach) return true
  }
  const [p, q, r] = between
  for (let j = 0; j < 3; j++) {
    const c = cosines[j],
      d = cosines[3 + j],
      e = cosines[6 + j]
    const reach = b[12 + j] + room + a[12] * abs(c) + a[13] * abs(d) + a[14] * abs(e)
    if (abs(p * c + q * d + r * e) > reach) return true
  }
  // Two edges that pass each other. These directions are no longer than one, so
  // `room` counts for at least enough.
  for (let i = 0; i < 3; i++) {
    const i1 = (i + 1) % 3,
      i2 = (i + 2) % 3
    for (let j = 0; j < 3; j++) {
      const c1 = cosines[3 * i1 + j],
        c2 = cosines[3 * i2 + j]
      const reach =
        a[12 + i1] * abs(c2) +
        a[12 + i2] * abs(c1) +
        b[12 + ((j + 1) % 3)] * abs(cosines[3 * i + ((j + 2) % 3)]) +
        b[12 + ((j + 2) % 3)] * abs(cosines[3 * i + ((j + 1) % 3)])
      if (abs(between[i2] * c1 - between[i1] * c2) > reach + room + 1e-9) return true
    }
  }
  return false
}
const between = [0, 0, 0]
const cosines = [0, 0, 0, 0, 0, 0, 0, 0, 0]
/** Between two boxes, along the axis on which they are furthest apart. */
function distance(a: Bounds, b: Bounds) {
  return Math.max(a[0] - b[3], b[0] - a[3], a[1] - b[4], b[1] - a[4], a[2] - b[5], b[2] - a[5])
}
function join(list: readonly Bounds[]): Bounds {
  const all: Bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const b of list)
    for (let k = 0; k < 3; k++) {
      if (b[k] < all[k]) all[k] = b[k]
      if (b[k + 3] > all[k + 3]) all[k + 3] = b[k + 3]
    }
  return all
}

const here = { position: [0, 0, 0], rotation: identity } as const
/** One box around several parts, in the frame they share. */
function around(parts: readonly Part[]): Hull {
  const [a, b, c, d, e, f] = join(parts.map((p) => boundsOf(stanceOf(p, here))))
  const box = boxOf([
    [a, b, c],
    [d, e, f],
  ])
  return { ...box, pose: here, span: length(...box.half) + length(...box.middle) }
}

// A wheel is a cylinder here. Its tread gives, but the tube under it does not.
const tread = 0.004
/** `span` is how far from the link's origin it can reach. */
type Hull = Pick<Part, 'middle' | 'half' | 'pose'> & { span: number }
type Design = {
  all: Part[]
  arm: Part[]
  /** One box around everything on each link, for a first look. */
  hulls: (Hull | undefined)[]
}
const designs = new WeakMap<RobotSpec, Design>()
/** What a robot is made of. Only the moving links can be stopped by something. The
 *  drive solver looks after the chassis, but another robot's arm can hit it. */
function partsOf({ spec, links }: Mechanism) {
  let found = designs.get(spec)
  if (!found) {
    const all = [...spec.colliders, ...(spec.shell ?? [])].flatMap((c) =>
      partOf(c, links.indexOf(c.link)),
    )
    if (!spec.colliders.some((c) => c.link === 'base'))
      all.push(
        ...partOf(
          { shape: { type: 'box', half: [spec.half, 0.0635, spec.half] }, at: [0, 0.127, 0] },
          0,
        ),
      )
    for (const r of spec.rollers) {
      const [x, y, z] = rotate(r.rotation ?? identity, r.axis)
      const low = Math.min(...r.wheels),
        high = Math.max(...r.wheels)
      const middle = (low + high) / 2
      // Cylinders run along Y. Turn that onto the shaft.
      const n = Math.sqrt(z * z + x * x + (1 + y) * (1 + y))
      const rotation: Quat = n < 1e-6 ? [1, 0, 0, 0] : [z / n, 0, -x / n, (1 + y) / n]
      const shape = {
        type: 'cylinder',
        halfHeight: (high - low + (r.width ?? 0.05)) / 2,
        radius: Math.max(0.005, r.radius - tread),
      } as const
      all.push(
        ...partOf({ shape, at: add(r.at, [x, y, z], middle), rotation }, links.indexOf(r.link)),
      )
    }
    const hulls = links.map((_, i) => {
      const own = all.filter((p) => p.link === i)
      return own.length ? around(own) : undefined
    })
    designs.set(spec, (found = { all, arm: all.filter((p) => p.link > 0), hulls }))
  }
  return found
}

function wallOf(part: Part, party: Party, now: Pose): Wall {
  const stance = stanceOf(part, now)
  return { ...part, party, now, stance, bounds: boundsOf(stance, slop) }
}
/** A piece as something to steer an arm around. */
export const obstacle = (solids: readonly Solid[], id: number, now: Pose): Wall[] =>
  solids.flatMap((solid) => partOf(solid, 0).map((p) => wallOf(p, { type: 'piece', id }, now)))

const alike = (a: Pose, b: Pose) =>
  a.position.every((v, i) => v === b.position[i]) && a.rotation.every((v, i) => v === b.rotation[i])
const fields = new WeakMap<readonly Fixture[], Wall[]>()
/** Everything a robot could run into, in one list. */
function wallsOf(fixtures: readonly Fixture[]) {
  let found = fields.get(fixtures)
  if (!found) {
    found = fixtures.flatMap(({ id, parts, at = [0, 0, 0], rotation = identity }) => {
      const now = { position: at, rotation }
      return parts.flatMap((part) =>
        partOf(part, 0).map((p) => wallOf(p, { type: 'fixture', id }, now)),
      )
    })
    fields.set(fixtures, found)
  }
  return found
}

/** Whether a point is low down inside a robot's own bumpers. The drive solver
 *  decides what gets in there, such as a ramp it is driving up. */
function under({ mechanism: { spec }, links }: Mover, at: Vec3) {
  const [x, y, z] = relative(links[0], { position: at, rotation: identity }).position
  return y < 0.25 && Math.abs(x) < spec.half && Math.abs(z) < spec.half
}

type Robot = { mechanism: Mechanism; motion: MechanismState }
export class Clashes {
  private readonly fixed: readonly Wall[]
  /** Bounds of all of those in a row. */
  private readonly corners: Float64Array
  private moving: readonly Wall[]
  constructor(fixtures: readonly Fixture[] = []) {
    const walls = wallsOf(fixtures)
    const swings = new Set(fixtures.filter((f) => f.moving).map((f) => f.id))
    const loose = (w: Wall) => swings.has((w.party as { id: string }).id)
    this.fixed = walls.filter((w) => !loose(w))
    this.moving = walls.filter(loose)
    this.corners = Float64Array.from(this.fixed.flatMap((w) => w.bounds))
  }
  /** Fixtures that swing, where they are now. */
  private swinging(poses: (id: string) => Pose | undefined): readonly Wall[] {
    const now = this.moving.map((w) => poses((w.party as { id: string }).id) ?? w.now)
    if (now.some((pose, i) => !alike(pose, this.moving[i].now)))
      this.moving = this.moving.map((w, i) => wallOf(w, w.party, now[i]))
    return this.moving
  }

  /**
   * Work out where robots really get to in a step. Their motions already hold
   * where they were told to go, and are corrected in place.
   */
  settle(
    robots: readonly Robot[],
    before: readonly { chassis: Chassis; q: readonly number[] }[],
    dt: number,
    poses: (id: string) => Pose | undefined,
  ): Clash[][] {
    const found: Clash[][] = robots.map(() => [])
    // First a rough look, at one box around each link over the whole step. Most of
    // the time nothing is near an arm, and that is all there is to do.
    const swinging = this.swinging(poses)
    const views = robots.map(({ mechanism, motion }, i) => {
      const { hulls } = partsOf(mechanism)
      const { chassis, q } = before[i]
      const now = motion.chassis
      const dx = now.x - chassis.x,
        dz = now.z - chassis.z,
        dyaw = now.yaw - chassis.yaw
      const dq = motion.axes.map((a, k) => a.q - q[k])
      const still =
        Math.abs(dx) + Math.abs(dz) + Math.abs(dyaw) < quiet && dq.every((v) => Math.abs(v) < quiet)
      // How far anything on each link goes in this step. Its box has to be wide
      // enough for where it came from.
      const ways = hulls.map((h, k) => {
        if (!h || still) return 0
        const a = motion.from[k],
          b = motion.to[k]
        const [x, y, z] = b.position,
          [u, v, w] = a.position
        return length(x - u, y - v, z - w) + length(...turnBetween(a.rotation, b.rotation)) * h.span
      })
      const stances = hulls.map((h, k) => h && stanceOf(h, motion.to[k]))
      const boxes = stances.map((s, k) => s && boundsOf(s, roomFor(ways[k])))
      const arm = boxes.filter((b, k): b is Bounds => k > 0 && !!b)
      // Links that may meet something, and the walls among that.
      const busy = hulls.map(() => false)
      const near: Wall[] = []
      const look = (w: Wall) => {
        let hit = false
        for (let k = 1; k < boxes.length; k++) {
          const box = boxes[k]
          if (
            box &&
            !apart(box, w.bounds) &&
            !misses(stances[k]!, w.stance, roomFor(ways[k]) + slop)
          )
            hit = busy[k] = true
        }
        if (hit) near.push(w)
      }
      if (!still || motion.leaning) {
        const reach = join(arm)
        const [a, b, c, d, e, f] = reach
        const { fixed, corners: k } = this
        // The whole field for every robot in every step, so keep this one plain.
        for (let n = 0, i = 0; n < fixed.length; n++, i += 6) {
          if (a > k[i + 3] || d < k[i] || b > k[i + 4] || e < k[i + 1]) continue
          if (c > k[i + 5] || f < k[i + 2]) continue
          look(fixed[n])
        }
        for (const w of swinging) if (!apart(reach, w.bounds)) look(w)
      }
      const whole = join(boxes.filter((b) => !!b))
      return { dx, dz, dyaw, dq, ways, still, stances, boxes, busy, near, whole }
    })
    const pairs: [number, number][] = []
    views.forEach((a, i) => {
      for (let j = i + 1; j < views.length; j++) {
        const b = views[j]
        if ((a.still && b.still) || apart(a.whole, b.whole)) continue
        let hit = false
        a.boxes.forEach((p, k) =>
          b.boxes.forEach((q, l) => {
            // Two chassis are the drive solver's affair.
            if (!(k || l) || !p || !q || apart(p, q)) return
            const room = roomFor(a.ways[k]) + roomFor(b.ways[l])
            if (!misses(a.stances[k]!, b.stances[l]!, room)) hit = a.busy[k] = b.busy[l] = true
          }),
        )
        if (hit) pairs.push([i, j])
      }
    })
    // Then a closer look, part by part, at whatever that left. A slanted tube has a
    // box around it that is mostly air.
    const close = robots.map(({ mechanism, motion }, i) => {
      const { near, ways, busy } = views[i]
      if (!busy.includes(true)) return
      const all = partsOf(mechanism).all.filter((p) => busy[p.link])
      const rooms = all.map((p) => roomFor(ways[p.link]))
      const stances = all.map((p) => stanceOf(p, motion.to[p.link]))
      const boxes = stances.map((s, k) => boundsOf(s, rooms[k]))
      const wanted = all.map(() => false)
      const walls = near.filter((w) => {
        let hit = false
        for (let k = 0; k < all.length; k++)
          if (
            all[k].link &&
            !apart(boxes[k], w.bounds) &&
            !misses(stances[k], w.stance, rooms[k] + slop)
          )
            hit = wanted[k] = true
        return hit
      })
      return { all, rooms, stances, boxes, wanted, walls }
    })
    const touching = pairs.filter(([i, j]) => {
      const a = close[i]!,
        b = close[j]!
      let hit = false
      for (let k = 0; k < a.all.length; k++) {
        if (apart(a.boxes[k], views[j].whole)) continue
        for (let l = 0; l < b.all.length; l++) {
          // Two chassis are the drive solver's affair.
          if (!a.all[k].link && !b.all[l].link) continue
          if (apart(a.boxes[k], b.boxes[l])) continue
          if (!misses(a.stances[k], b.stances[l], a.rooms[k] + b.rooms[l]))
            hit = a.wanted[k] = b.wanted[l] = true
        }
      }
      return hit
    })
    const movers = robots.map(({ mechanism, motion }, i): Mover | undefined => {
      const seen = close[i]
      const parts = seen?.all.filter((_, k) => seen.wanted[k])
      if (!seen || !parts?.length) return
      const { chassis, q } = before[i]
      const { dx, dz, dyaw, dq, ways } = views[i]
      const way = Math.max(...parts.map((p) => ways[p.link]))
      const m = { mechanism, motion, parts, chassis, q: [...q], links: motion.from }
      return { ...m, stances: [], bounds: [], dx, dz, dyaw, dq, way, walls: seen.walls }
    })
    const done = robots.map(() => false)
    movers.forEach((m, i) => {
      if (done[i]) return
      done[i] = true
      if (!m) return void (robots[i].motion.leaning = undefined)
      // Robots that may touch each other are worked out together.
      const group = [i]
      for (const k of group)
        for (const [a, b] of touching)
          for (const [mine, theirs] of [
            [a, b],
            [b, a],
          ])
            if (mine === k && movers[theirs] && !done[theirs]) {
              done[theirs] = true
              group.push(theirs)
            }
      const own = touching.filter(([a, b]) => group.includes(a) && group.includes(b))
      this.solve(movers, group, own, before, dt, found)
    })
    return found
  }
  /** Walk some robots through a step together, and stop whatever meets. */
  private solve(
    all: readonly (Mover | undefined)[],
    group: readonly number[],
    pairs: readonly [number, number][],
    before: readonly { chassis: Chassis; q: readonly number[] }[],
    dt: number,
    found: Clash[][],
  ) {
    const movers = all as readonly Mover[]
    let steps = 1
    for (const i of group) steps = Math.max(steps, movers[i].way / stride)
    const count = Math.min(6, Math.ceil(steps))
    const share = 1 / count
    const turned = new Set<number>()
    for (const i of group) {
      const m = movers[i]
      m.dx *= share
      m.dz *= share
      m.dyaw *= share
      m.dq = m.dq.map((v) => v * share)
    }
    for (let step = 1; step <= count; step++) {
      for (const i of group) {
        const m = movers[i]
        const { chassis } = m
        const start = before[i].chassis,
          end = m.motion.chassis
        const u = step / count
        const toward = (a = 0, b = 0) => a + (b - a) * u
        m.chassis = {
          x: chassis.x + m.dx,
          z: chassis.z + m.dz,
          yaw: chassis.yaw + m.dyaw,
          y: toward(start.y, end.y),
          pitch: toward(start.pitch, end.pitch),
          roll: toward(start.roll, end.roll),
        }
        m.q = m.q.map((v, k) => v + m.dq[k])
        this.place(m)
      }
      for (let round = 0; round < 5; round++) {
        const meetings = this.meetings(movers, group, pairs)
        if (!meetings.length) break
        for (const meeting of meetings) {
          const speed = this.part(movers, meeting, dt * share)
          turned.add(meeting.a)
          if (meeting.b !== undefined) turned.add(meeting.b)
          if (!round) this.note(found, movers, meeting, speed)
        }
        for (const i of turned) this.place(movers[i])
      }
    }
    for (const i of group) {
      const { motion, chassis, links, q } = movers[i]
      motion.leaning = turned.has(i) || undefined
      if (!turned.has(i)) continue
      motion.chassis = chassis
      motion.to = links
      motion.axes.forEach((axis, k) => {
        const most = Math.abs(axis.speed)
        axis.speed = clamp((q[k] - before[i].q[k]) / dt, -most, most)
        axis.q = q[k]
      })
    }
  }
  private place(m: Mover) {
    m.links = m.mechanism.solve(m.chassis, m.q)
    m.stances = m.parts.map((p) => stanceOf(p, m.links[p.link]))
    m.bounds = m.stances.map((s) => boundsOf(s))
  }
  private meetings(
    movers: readonly Mover[],
    group: readonly number[],
    pairs: readonly [number, number][],
  ) {
    const found: Meeting[] = []
    type Other = { at: Pose; stance: Stance; bounds: Bounds; b?: number }
    const look = (a: number, k: number, other: Part, { at, stance, bounds, b }: Other) => {
      const m = movers[a],
        part = m.parts[k]
      if (apart(m.bounds[k], bounds) || misses(m.stances[k], stance, 0)) return
      const hit = gap(part, m.links[part.link], other, at)
      if (hit && hit.distance < -slop && !under(m, hit.at))
        found.push({ a, part, b, other, at: hit.at, normal: hit.normal, depth: -hit.distance })
    }
    for (const i of group) {
      const { parts, walls } = movers[i]
      parts.forEach((part, k) => {
        if (part.link)
          for (const w of walls) look(i, k, w, { at: w.now, stance: w.stance, bounds: w.bounds })
      })
    }
    for (const [i, j] of pairs) {
      const other = movers[j]
      movers[i].parts.forEach((part, k) => {
        other.parts.forEach((theirs, l) => {
          // Two chassis are the drive solver's affair.
          if (part.link || theirs.link)
            look(i, k, theirs, {
              at: other.links[theirs.link],
              stance: other.stances[l],
              bounds: other.bounds[l],
              b: j,
            })
        })
      })
    }
    return found
  }
  // Undo what drove two surfaces into each other. Each mechanism and each chassis
  // gives back its share of the closing motion, and slides along otherwise.
  // Returns the closing speed.
  private part(
    movers: readonly Mover[],
    { a, part, b, other, at, normal, depth }: Meeting,
    dt: number,
  ) {
    type Block = { closing: number; ease: number; give: (way: number) => void }
    const blocks: Block[] = []
    const add2 = (i: number, link: number, sign: number) => {
      const m = movers[i]
      const [nx, , nz] = normal
      const rx = at[0] - m.chassis.x,
        rz = at[2] - m.chassis.z
      const t = nz * rx - nx * rz
      blocks.push({
        closing: -sign * (nx * m.dx + nz * m.dz + t * m.dyaw),
        // Nothing pushes a chassis sideways by pressing on it from above.
        ease:
          !m.motion.target.firm && nx * nx + nz * nz > 0.1
            ? nx * nx + nz * nz + (t * t) / spinRadius
            : 0,
        give(way) {
          m.chassis = {
            ...m.chassis,
            x: m.chassis.x + sign * nx * way,
            z: m.chassis.z + sign * nz * way,
            yaw: m.chassis.yaw + (sign * t * way) / spinRadius,
          }
        },
      })
      if (!link) return
      const { driven } = m.mechanism
      const arms = m.mechanism.leverage(m.links, link, at, normal)
      const into = arms.map((v, k) => Math.max(0, -sign * v * m.dq[k]))
      const closing = arms.reduce((s, v, k) => s - sign * v * m.dq[k], 0)
      const total = into.reduce((s, v) => s + v, 0)
      // Fast joints are geared low and give more easily. The ones that were on
      // their way in give the most.
      const weight = arms.map((v, k) => {
        const way = sign * v
        const { min, max, rate } = driven[k]
        if (way > 0 ? m.q[k] >= max : m.q[k] <= min) return 0
        return (rate / 2) ** 2 * (0.05 + (total > quiet ? into[k] / total : 1))
      })
      blocks.push({
        closing,
        ease: arms.reduce((s, v, k) => s + weight[k] * v * v, 0),
        give(way) {
          m.q = m.q.map((v, k) => {
            const { min, max } = driven[k]
            return clamp(v + clamp(sign * weight[k] * arms[k] * way, -0.15, 0.15), min, max)
          })
        },
      })
    }
    add2(a, part.link, 1)
    if (b !== undefined) add2(b, other.link, -1)
    const able = blocks.filter((k) => k.ease > 1e-3)
    if (!able.length) return 0
    const closing = able.reduce((s, k) => s + Math.max(0, k.closing), 0)
    const way = Math.min(depth - 0.6 * slop, closing + recover * dt)
    for (const block of able) {
      const share = closing > quiet ? Math.max(0, block.closing) / closing : 1 / able.length
      if (share) block.give((way * share) / block.ease)
    }
    return closing / dt
  }
  private note(found: Clash[][], movers: readonly Mover[], m: Meeting, speed: number) {
    const name = (i: number, link: number) => movers[i].mechanism.links[link]
    const add1 = (i: number, link: number, other: Party, normal: Vec3) => {
      const old = found[i].find((c) => c.link === name(i, link) && c.other.id === other.id)
      if (old && old.speed >= speed) return
      if (old) Object.assign(old, { at: m.at, normal, speed })
      else found[i].push({ link: name(i, link), other, at: m.at, normal, speed })
    }
    if (m.b === undefined) return add1(m.a, m.part.link, (m.other as Wall).party, m.normal)
    const { a, b, part, other, normal } = m
    add1(a, part.link, { type: 'robot', id: b, link: name(b, other.link) }, normal)
    const [x, y, z] = normal
    add1(b, other.link, { type: 'robot', id: a, link: name(a, part.link) }, [-x, -y, -z])
  }

  /**
   * Whether an arm could swing straight from one set of joints to another where
   * its chassis stands, without coming within `room` of the field. What is closer
   * than that already may only get further away. `held` rides on a link.
   */
  clear(
    { mechanism, motion }: Robot,
    to: readonly number[],
    { room = 0.012, chassis = motion.chassis, held = [], from, beside = [] }: Swing = {},
    poses: (id: string) => Pose | undefined = () => undefined,
  ) {
    const start = from ?? motion.axes.map((a) => a.q)
    const { arm, hulls } = partsOf(mechanism)
    // Everything that moves, link by link, with one box around each lot.
    const groups: Group[] = []
    hulls.forEach((hull, link) => {
      if (link && hull) groups.push({ link, hull, parts: arm.filter((p) => p.link === link) })
    })
    for (const { link, rest, solids, pin } of held) {
      const parts = solids
        .flatMap((solid) => partOf(solid, link))
        .map((p) => ({ ...p, pose: compose(rest, p.pose) }))
      groups.push({ link, hull: around(parts), parts, pin })
    }
    // No point of the arm moves further than this on the way.
    const far = mechanism.swing(start, to)
    const at = (u: number) => start.map((v, k) => v + (to[k] - v) * u)
    const stops = [0, 0.25, 0.5, 0.75, 1]
    const all = join(
      stops.flatMap((u) => {
        const links = mechanism.solve(chassis, at(u))
        return groups.map((g) => boundsOf(stanceOf(g.hull, links[g.link]), room + far / 8))
      }),
    )
    // The floor is under everything, and lifting off it is no reason to wait.
    const near = [...this.fixed, ...this.swinging(poses), ...beside].filter(
      (w) => w.bounds[4] > floor && !apart(all, w.bounds),
    )
    if (!near.length) return true
    const pins = near.filter((w) => w.pin),
      solid = near.filter((w) => !w.pin)
    const least = 1 / Math.max(1, Math.ceil(far / 0.045))
    // How close each part is to each wall to begin with, where that matters.
    const first = new Map<Part, Map<Wall, number>>()
    for (let u = 0; ;) {
      const links = mechanism.solve(chassis, at(u))
      let free = Infinity
      for (const { link, hull, parts, pin } of groups) {
        const box = boundsOf(stanceOf(hull, links[link]), room)
        let stances: Stance[] | undefined
        const some = pin === undefined ? near : pin ? pins : solid
        for (let n = 0; n < some.length; n++) {
          const wall = some[n]
          const off = distance(box, wall.bounds)
          if (off > 0) {
            if (off < free) free = off
            continue
          }
          free = 0
          stances ??= parts.map((p) => stanceOf(p, links[link]))
          for (let k = 0; k < parts.length; k++) {
            const part = parts[k]
            if (misses(stances[k], wall.stance, room)) continue
            const hit = gap(part, links[link], wall, wall.now, room)
            if (!hit || hit.distance >= room) continue
            const known = first.get(part) ?? new Map<Wall, number>()
            first.set(part, known)
            if (!u) known.set(wall, hit.distance)
            else if (!(hit.distance > (known.get(wall) ?? room) - 0.002)) return false
          }
        }
      }
      if (u >= 1 || !far) return true
      // With nothing close, skip as far ahead as the arm can safely go.
      u = Math.min(1, u + Math.max(least, free / far))
    }
  }
}
type Group = {
  link: number
  hull: Hull
  parts: readonly Part[]
  /** Meets only posts, or everything but posts. All of it when left out. */
  pin?: boolean
}
export type Swing = {
  /** Metres to stay away from everything. */
  room?: number
  /** Where the robot will stand, if not here. */
  chassis?: Chassis
  /** Joints to start from, if not the present ones. */
  from?: readonly number[]
  /** Pieces that come along. `pin` limits some solids to posts, or to the rest. */
  held?: readonly { link: number; rest: Pose; solids: readonly Solid[]; pin?: boolean }[]
  /** Pieces that ought to stay where they are, from `obstacle`. */
  beside?: readonly Wall[]
}
