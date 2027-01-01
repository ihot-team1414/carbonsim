import { portableMath, type MotionMath } from './rigid/math'
import type { Base, Twist } from './drive'
import {
  bumperContacts,
  ContactPatches,
  inverseYawInertia,
  type BumperShape,
  type ContactMaterial,
  type Rebound,
} from './bumpers'

// All dimensions are physical inside faces in metres, without robot padding.
// Segments are two-sided, including the finite tips. Place bodies on the
// playable side before advancing a perimeter with cut corners.
type Box = readonly [minX: number, maxX: number, minZ: number, maxZ: number]
type Segment = readonly [x1: number, z1: number, x2: number, z2: number]
export type Field = {
  bounds: Box
  obstacles?: readonly Box[]
  segments?: readonly Segment[]
  oriented?: readonly (Base & BumperShape)[]
}

/** Only the contact solver needs the arithmetic choice. Field files contain geometry. */
export type FieldOptions = Field & { portableMath?: boolean }

const { abs, min, max } = Math
type Bumper = Base & Twist & BumperShape
// A rail has just one inward-facing plane. A finite box also has two
// pairs of separating planes parallel to the moving bumper faces.
type Wall = {
  x: number
  z: number
  w: number
  d: number
  rail?: number
  frame?: Base & { c: number; s: number }
}
function box([a, b, c, d]: Box): Wall {
  return { x: (a + b) / 2, z: (c + d) / 2, w: (b - a) / 2, d: (d - c) / 2 }
}
function segment([a, b, c, d]: Segment, { atan2, cos, hypot, sin }: MotionMath): Wall {
  const yaw = atan2(d - b, c - a)
  return {
    x: 0,
    z: 0,
    w: hypot(c - a, d - b) / 2,
    d: 0,
    frame: { x: (a + c) / 2, z: (b + d) / 2, yaw, c: cos(yaw), s: sin(yaw) },
  }
}
function walls(
  { bounds: [x0, x1, z0, z1], obstacles = [], segments = [], oriented = [] }: Field,
  math: MotionMath,
): Wall[] {
  const { cos, sin } = math
  return [
    { x: x0, z: 0, w: 0, d: 0, rail: 0 },
    { x: x1, z: 0, w: 0, d: 0, rail: 1 },
    { z: z0, x: 0, w: 0, d: 0, rail: 2 },
    { z: z1, x: 0, w: 0, d: 0, rail: 3 },
    ...obstacles.map(box),
    ...segments.map((s) => segment(s, math)),
    ...oriented.map(({ x, z, yaw, half, halfLength = half }) => ({
      x: 0,
      z: 0,
      w: halfLength,
      d: half,
      frame: { x, z, yaw, c: cos(yaw), s: sin(yaw) },
    })),
  ]
}

// Most drive steps are on open carpet. Bound the fixed faces once in the
// field frame so distant robots can skip every local rotation and sweep.
function openCarpet([x0, x1, z0, z1]: Box, barriers: Wall[]) {
  const boxes = barriers
    .filter((wall) => wall.rail === undefined)
    .map(({ x, z, w, d, frame }) => {
      if (!frame) return { x, z, w, d }
      const c = abs(frame.c),
        s = abs(frame.s)
      return { x: frame.x, z: frame.z, w: w * c + d * s, d: w * s + d * c }
    })
  return (x: number, z: number, r: number) => {
    if (x <= x0 + r || x >= x1 - r || z <= z0 + r || z >= z1 - r) return false
    for (const box of boxes)
      if (abs(x - box.x) <= box.w + r && abs(z - box.z) <= box.d + r) return false
    return true
  }
}

function footprint(math: MotionMath, x: number, z: number, yaw: number, h: number, l = h) {
  const { cos, sin } = math
  const c = cos(yaw),
    s = sin(yaw)
  const rx = l === h ? h * (abs(c) + abs(s)) : l * abs(c) + h * abs(s)
  const rz = l === h ? rx : l * abs(s) + h * abs(c)
  return { math, x, z, yaw, h, l, c, s, rx, rz }
}
type Footprint = ReturnType<typeof footprint>
function cornerRadius({ math, h, l }: Footprint) {
  return l === h ? h * Math.SQRT2 : math.hypot(l, h)
}
function support(p: Footprint, axis: number) {
  return axis < 2 ? p.rx : p.rz
}
function between(a: Footprint, b: Footprint, t: number) {
  return footprint(
    a.math,
    a.x + (b.x - a.x) * t,
    a.z + (b.z - a.z) * t,
    a.yaw + (b.yaw - a.yaw) * t,
    a.h,
    a.l,
  )
}

// Run the same continuous box sweep for a segment in its own coordinates.
// The entire sweep, including quarter-turn splits, stays in that frame.
function aligned(p: Footprint, { frame }: Wall) {
  if (!frame) return p
  const x = p.x - frame.x,
    z = p.z - frame.z
  return footprint(
    p.math,
    x * frame.c + z * frame.s,
    z * frame.c - x * frame.s,
    p.yaw - frame.yaw,
    p.h,
    p.l,
  )
}

function gaps(p: Footprint, wall: Wall) {
  return localGaps(aligned(p, wall), wall)
}

// Signed gaps on +x, -x, +z, -z, then the same axes on the robot.
function localGaps(p: Footprint, wall: Wall) {
  const x = p.x - wall.x,
    z = p.z - wall.z
  const { c, s, rx, rz, h, l } = p
  if (wall.rail !== undefined)
    return [
      (wall.rail === 0 ? x : wall.rail === 1 ? -x : wall.rail === 2 ? z : -z) -
        support(p, wall.rail),
    ]
  const u = x * c + z * s,
    v = z * c - x * s
  const w = l + abs(c) * wall.w + abs(s) * wall.d,
    d = h + abs(s) * wall.w + abs(c) * wall.d
  return [
    x - rx - wall.w,
    -x - rx - wall.w,
    z - rz - wall.d,
    -z - rz - wall.d,
    u - w,
    -u - w,
    v - d,
    -v - d,
  ]
}

const tolerance = 1e-8
type Hit = { t: number; wall: Wall; axis: number }
// Clip the time interval against ALL separating axes. At constant yaw this
// is exact, including the case where both endpoints miss a thin guard.
// During a turn each vertex projection lies above its chord minus max|f''|/8.
// Taking the minimum over vertices preserves this lower bound. For bumper
// axes the static vertices rotate in the translating robot frame.
function sweep(
  a: Footprint,
  b: Footprint,
  wall: Wall,
  start: number[],
  end: number[],
): Hit | undefined {
  const { hypot } = a.math
  const angle = abs(b.yaw - a.yaw)
  const fixed = (cornerRadius(a) * angle ** 2) / 8
  const distance = (p: Footprint) => hypot(abs(p.x - wall.x) + wall.w, abs(p.z - wall.z) + wall.d)
  const moving =
    !angle || wall.rail !== undefined
      ? 0
      : (angle ** 2 * max(distance(a), distance(b)) + 2 * angle * hypot(b.x - a.x, b.z - a.z)) / 8
  let lo = 0,
    hi = 1,
    axis = 0
  for (let i = 0; i < start.length; i++) {
    const bend = i < 4 ? fixed : moving
    const p = start[i] + tolerance - bend,
      q = end[i] + tolerance - bend
    if (p >= 0 && q >= 0) return
    if (p >= 0 && p / (p - q) >= lo) {
      lo = p / (p - q)
      axis = i
    } else if (q >= 0) hi = min(hi, p / (p - q))
    if (lo >= hi) return
  }
  // Split at a quarter turn, where the supporting vertex can change.
  // Elsewhere the same curvature bound applies in both directions.
  const quarter = Math.PI / 2
  const corner = (Math.floor(min(a.yaw, b.yaw) / quarter) + 1) * quarter
  const crossing = angle ? (corner - a.yaw) / (b.yaw - a.yaw) : 0
  const split = crossing > 1e-8 && crossing < 1 - 1e-8
  if (!split && max(fixed, moving) <= tolerance / 2) {
    const t = start[axis] > 0 ? start[axis] / (start[axis] - end[axis]) : 0
    return { t, wall, axis: wall.rail ?? axis }
  }
  const u = split ? crossing : 0.5
  const mid = between(a, b, u),
    center = localGaps(mid, wall)
  center.length = start.length
  const left = sweep(a, mid, wall, start, center)
  if (left) return { ...left, t: left.t * u }
  const right = sweep(mid, b, wall, center, end)
  if (right) return { ...right, t: u + right.t * (1 - u) }
}

function first(start: Footprint, end: Footprint, reserve: boolean, barriers: Wall[], omit?: Wall) {
  let hit: Hit | undefined
  const pad = (cornerRadius(start) * (end.yaw - start.yaw) ** 2) / 8
  for (const wall of barriers) {
    if (wall === omit) continue
    const a = aligned(start, wall),
      b = aligned(end, wall)
    if (
      wall.rail === undefined &&
      (min(a.x - a.rx, b.x - b.rx) > wall.x + wall.w + pad ||
        max(a.x + a.rx, b.x + b.rx) < wall.x - wall.w - pad ||
        min(a.z - a.rz, b.z - b.rz) > wall.z + wall.d + pad ||
        max(a.z + a.rz, b.z + b.rz) < wall.z - wall.d - pad)
    )
      continue
    const before = localGaps(a, wall),
      after = localGaps(b, wall)
    // Retain the full turning envelope while a tool is exposed. A measured
    // pose already inside one corner must still be able to leave smoothly.
    if (
      reserve &&
      wall.rail === undefined &&
      max(before[0], before[1], before[2], before[3]) >= -tolerance
    )
      before.length = after.length = 4
    const candidate = sweep(a, b, wall, before, after)
    if (candidate && (!hit || candidate.t < hit.t)) hit = candidate
  }
  return hit
}

// Tangent coordinates of the contact patch relative to the chassis centre.
// A guard tip bears on a bumper face, a broad rail on a bumper corner.
// At parallel faces only the overlapping part can carry pressure.
function patch(world: Footprint, wall: Wall, axis: number, give = 0) {
  const p = aligned(world, wall)
  const { c, s, h, l } = p
  const sign = axis % 2 ? -1 : 1
  const nx = sign * (axis < 2 ? 1 : axis < 4 ? 0 : axis < 6 ? c : -s)
  const nz = sign * (axis < 2 ? 0 : axis < 4 ? 1 : axis < 6 ? s : c)
  const u = nx * c + nz * s,
    v = nz * c - nx * s
  const fore = abs(u) >= abs(v)
  const extent = fore ? h : l
  let lo = -extent,
    hi = extent
  if (abs(u) > 1e-10 && abs(v) > 1e-10) {
    const alongX = Math.sign(u) * v,
      alongZ = Math.sign(v) * u
    lo = hi = l === h ? h * (alongX - alongZ) : l * alongX - h * alongZ
    // A near-square impact loads a strip of the bumper. A milliradian
    // of yaw must not move the centre of pressure to the outermost bolt.
    if (give) {
      const along = max(abs(u), abs(v))
      const width = along * min(2 * extent, give / min(abs(u), abs(v)))
      // On a rectangle the corner can lie across the centreline from
      // the rest of the loaded edge. Spread along that edge toward its midpoint.
      if (l === h ? lo > 0 : fore ? alongZ < 0 : alongX > 0) lo -= width
      else hi += width
      if (wall.rail === undefined) {
        const mid = (wall.z - p.z) * nx - (wall.x - p.x) * nz
        const span = abs(nx) * wall.d + abs(nz) * wall.w
        lo = max(lo, mid - span)
        hi = min(hi, mid + span)
      }
    }
  } else if (wall.rail === undefined) {
    // A quarter-turn between rectangular faces can select the chassis
    // axis. cos(π/2) is not exactly zero, but the entire face bears the load.
    const rectangular = l !== h || (wall.frame && wall.d > 0 && wall.w !== wall.d)
    const sx = rectangular && abs(nx) < 1e-10 ? 0 : Math.sign(nx)
    const sz = rectangular && abs(nz) < 1e-10 ? 0 : Math.sign(nz)
    const x = wall.x - p.x + sx * wall.w,
      z = wall.z - p.z + sz * wall.d
    const t = z * nx - x * nz
    const span = sx === 0 ? wall.w : sz === 0 ? wall.d : 0
    lo = min(extent, max(-extent, t - span))
    hi = max(-extent, min(extent, t + span))
  }
  // Tangent offsets are invariant under rotation. Express the contact
  // normal in world coordinates before applying the reaction.
  if (wall.frame) {
    const { c, s } = wall.frame
    return { nx: nx * c - nz * s, nz: nx * s + nz * c, lo, hi }
  }
  return { nx, nz, lo, hi }
}

function closing(b: Twist, { nx, nz, lo, hi }: ReturnType<typeof patch>) {
  return b.omega * (b.omega > 0 ? hi : lo) - (b.vx * nx + b.vz * nz)
}

// A contact on a flat surface can keep turning and slide along that
// surface. The centre follows the rotating corner. Playback enforces
// the same constraint at fractional ticks. Never extend a finite face
// past its edge or roll into a second obstacle.
function onFace(
  start: Footprint,
  end: Footprint,
  { wall, axis }: Hit,
  exposed: boolean,
  barriers: Wall[],
) {
  const angle = end.yaw - start.yaw
  if (axis >= 4 || abs(angle) >= Math.PI / 4) return
  const i = wall.rail === undefined ? axis : 0
  const gap = gaps(end, wall)[i]
  const initial = gaps(start, wall)[i]
  if (initial < -tolerance || min(initial, gap) > tolerance) return
  const { nx, nz } = patch(end, wall, axis)
  const { math, h, l } = end
  const p = footprint(math, end.x - min(0, gap) * nx, end.z - min(0, gap) * nz, end.yaw, h, l)
  if (wall.rail === undefined && max(...gaps(p, wall)) > max(0, gap) + tolerance) return
  // The support radius can bow out by this much between two contacts.
  // Inflating both endpoints covers every point of the projected path.
  const bow = (cornerRadius(end) * angle ** 2) / 8
  const a = footprint(math, start.x, start.z, start.yaw, h + bow + tolerance, l + bow + tolerance)
  const b = footprint(math, p.x, p.z, p.yaw, h + bow + tolerance, l + bow + tolerance)
  if (!first(a, b, exposed, barriers, wall)) return p
}

function slide(b: Twist, { nx, nz }: ReturnType<typeof patch>) {
  const normal = b.vx * nx + b.vz * nz
  if (normal >= -1e-12) return false
  b.vx -= normal * nx
  b.vz -= normal * nz
  return true
}

// Retain the wall brake: remove only the inward component, never add
// tangential speed or spin. Limit a turn only when the touching corner
// would still drive through the wall after braking the centre.
function brake(b: Twist, contact: ReturnType<typeof patch>) {
  if (closing(b, contact) <= 1e-12) return false
  const { nx, nz, lo, hi } = contact
  const normal = b.vx * nx + b.vz * nz
  const arm = b.omega > 0 ? hi : lo
  slide(b, contact)
  if (b.omega * arm > max(0, normal)) b.omega = 0
  return true
}

// A rigid wall has zero inverse mass. Use the bumper patch's actual
// moment arm so a corner transfers momentum into yaw. For two parallel
// faces, distribute pressure over the patch to arrest relative spin.
function wallBounce(
  { cos, sin }: MotionMath,
  b: Bumper,
  contact: ReturnType<typeof patch>,
  rebound: Rebound,
  patches: ContactPatches<Wall> | undefined,
  wall: Wall,
  hit?: (dv: number) => void,
  scrape?: (slip: number, dv: number) => void,
) {
  const { nx, nz, lo, hi } = contact
  const approach = -(b.vx * nx + b.vz * nz)
  const inverseInertia = inverseYawInertia(b, 1) // mass / I
  const center = approach > 0 ? b.omega / (inverseInertia * approach) : b.omega > 0 ? hi : lo
  const t = min(hi, max(lo, center))
  const speed = approach + b.omega * t
  if (speed <= 1e-10) return false
  const fresh = !patches || patches.begin(b, wall)
  const e = fresh ? min(1, max(0, rebound(speed))) : 0
  if (!patches && !e) return false
  const change = ((1 + e) * speed) / (1 + inverseInertia * t * t)
  b.vx += nx * change
  b.vz += nz * change
  b.omega -= inverseInertia * t * change
  if (patches) {
    // Coulomb drag at the contacting corner. A broad face can shift
    // pressure within the loaded strip to resist the torque from sliding.
    const u = abs(nx * cos(b.yaw) + nz * sin(b.yaw)),
      v = abs(nz * cos(b.yaw) - nx * sin(b.yaw))
    const radius =
      b.halfLength === undefined || b.halfLength === b.half
        ? b.half * (u + v)
        : b.halfLength * u + b.half * v
    const slip = b.vz * nx - b.vx * nz - b.omega * radius
    if (abs(slip) > 0.18) scrape?.(abs(slip), change)
    const limit = patches.material.wallFriction * change
    const drag = max(-limit, min(limit, slip / (1 + inverseInertia * radius * radius)))
    b.vx += nz * drag
    b.vz -= nx * drag
    b.omega += inverseInertia * radius * drag
    // Shift the pressure centre only as far as needed to absorb the
    // remaining spin. Cancelling all drag torque can add kinetic energy.
    const shift = max(lo - t, min(hi - t, b.omega / (inverseInertia * change)))
    b.omega -= inverseInertia * shift * change
  }
  if (fresh) hit?.(change)
  return true
}

// Compile physical geometry once. Games with a planner may supply its
// conservative fast clearance test and recovery for invalid starting poses.
export class FieldContacts {
  readonly math: MotionMath
  readonly bumpers: ReturnType<typeof bumperContacts>
  private readonly barriers: Wall[]
  private readonly patches?: ContactPatches<Wall>
  private readonly open: ReturnType<typeof openCarpet>
  constructor(
    field: FieldOptions,
    private readonly clear?: (x: number, z: number, radius: number) => boolean,
    private readonly recover?: (b: Bumper, radius: number) => void,
    private readonly rebound?: Rebound,
    material?: ContactMaterial,
  ) {
    this.math = field.portableMath ? portableMath : Math
    this.bumpers = bumperContacts(this.math)
    this.barriers = walls(field, this.math)
    this.open = clear ?? openCarpet(field.bounds, this.barriers)
    if (material) this.patches = new ContactPatches(material)
  }

  // Test support in a specific direction using the same face normals as
  // the solver. A tangent wall or the empty side of a corner cannot back a push.
  backed(b: Bumper, dx: number, dz: number, margin: number, minCosine: number) {
    const pose = footprint(this.math, b.x, b.z, b.yaw, b.half, b.halfLength)
    const threshold = this.math.hypot(dx, dz) * minCosine
    for (const wall of this.barriers) {
      const axes = gaps(pose, wall)
      const gap = max(...axes)
      if (gap > margin) continue
      const { nx, nz } = patch(pose, wall, wall.rail ?? axes.indexOf(gap))
      if (dx * nx + dz * nz < -threshold) return true
    }
    return false
  }

  // A jaw pulling into a wall can still pivot around a bumper corner.
  // Project the signed unit impulse (and its moment in metres) onto
  // the inelastic wall constraint, using the same patch as wallBounce.
  wallResponse(
    b: Base & BumperShape,
    x: number,
    z: number,
    turn: number,
    massOverInertia: number,
    margin: number,
  ) {
    const pose = footprint(this.math, b.x, b.z, b.yaw, b.half, b.halfLength)
    for (const wall of this.barriers) {
      const axes = gaps(pose, wall)
      const gap = max(...axes)
      if (gap > margin) continue
      const { nx, nz, lo, hi } = patch(pose, wall, wall.rail ?? axes.indexOf(gap))
      const into = -(nx * x + nz * z)
      const arm = into > 0 ? min(hi, max(lo, turn / into)) : turn > 0 ? hi : lo
      const closing = into + turn * arm * massOverInertia
      if (closing <= 0) continue
      const j = closing / (1 + arm * arm * massOverInertia)
      x += j * nx
      z += j * nz
      turn -= j * arm
    }
    return { x, z, turn }
  }

  // A caller storing only a straight chord needs a clear chord. The
  // simulator and its replay instead follow a rotating corner on a wall.
  constrain(
    b: Bumper,
    from?: Base,
    exposed = false,
    followFace = true,
    impact?: (dv: number) => void,
    scrape?: (slip: number, dv: number) => void,
  ) {
    const barriers = this.barriers
    const { half, halfLength } = b
    let end = footprint(this.math, b.x, b.z, b.yaw, half, halfLength)
    const start = from ? footprint(this.math, from.x, from.z, from.yaw, half, halfLength) : end
    const give = this.patches?.material.give
    this.patches?.release(b, (wall) => max(...gaps(start, wall)))
    // An exposed tool also reserves the bumper's local bounding box in the
    // frame of each wall. Only use the caller's planner check in that case.
    const clear = exposed ? this.clear : this.open
    if (clear) {
      const da = end.yaw - start.yaw
      const span =
        max(abs(end.x - start.x), abs(end.z - start.z)) / 2 +
        max(start.rx, start.rz, end.rx, end.rz) +
        (cornerRadius(start) * da ** 2) / 8
      if (clear((start.x + end.x) / 2, (start.z + end.z) / 2, span + tolerance)) return
    }
    if (from) {
      // Resolve the remaining fraction of the step separately from velocity.
      // Recheck the chord actually stored for playback after each reaction.
      for (let pass = 0; ; pass++) {
        const hit = first(start, end, exposed, barriers)
        if (!hit) break
        const at = between(start, end, hit.t)
        const contact = patch(at, hit.wall, hit.axis, give)
        const face = followFace && !pass && onFace(start, end, hit, exposed, barriers)
        const bounced =
          this.rebound &&
          wallBounce(this.math, b, contact, this.rebound, this.patches, hit.wall, impact, scrape)
        if (face) {
          if (!bounced) slide(b, contact)
          end = face
          break
        }
        if (!bounced) brake(b, contact)
        // Keep the existing flat-wall stop when the final support recedes.
        // Recheck even that projection: a rotating corner bows past its chord.
        if (!pass && hit.axis < 4) {
          const gap = gaps(end, hit.wall)[hit.wall.rail === undefined ? hit.axis : 0]
          if (
            gap < 0 &&
            support(aligned(end, hit.wall), hit.axis) <= support(aligned(at, hit.wall), hit.axis)
          ) {
            end = footprint(
              this.math,
              end.x - gap * contact.nx,
              end.z - gap * contact.nz,
              end.yaw,
              half,
              halfLength,
            )
            continue
          }
        }
        const delta = { vx: end.x - at.x, vz: end.z - at.z, omega: end.yaw - at.yaw }
        if (pass === 8 || !brake(delta, contact)) {
          end = at
          break
        }
        end = footprint(
          this.math,
          at.x + delta.vx,
          at.z + delta.vz,
          at.yaw + delta.omega,
          half,
          halfLength,
        )
      }
      b.x = end.x
      b.z = end.z
      b.yaw = end.yaw
    }
    // A shove may arrive at rest against a wall, or a recording may start
    // with an overlap. Resolve each active plane, including joined walls.
    for (let pass = 0; pass < 12; pass++) {
      let changed = false
      for (const wall of barriers) {
        const axes = gaps(end, wall)
        const gap = max(...axes)
        if (gap > 1e-10) continue
        // A corner touching at two faces can still slide along either.
        // Brake only if the contact is closing on every separating axis.
        let contact = patch(end, wall, wall.rail ?? axes.indexOf(gap), give)
        for (let i = 0; i < axes.length; i++) {
          if (axes[i] < gap - 1e-10 || wall.rail !== undefined) continue
          const other = patch(end, wall, i, give)
          if (closing(b, other) < closing(b, contact)) contact = other
        }
        const flat =
          followFace &&
          (wall.rail !== undefined ||
            (wall.frame ? axes.indexOf(gap) < 4 : abs(contact.nx * contact.nz) < 1e-12))
        if (
          (this.rebound &&
            wallBounce(this.math, b, contact, this.rebound, this.patches, wall, impact, scrape)) ||
          (flat ? slide(b, contact) : brake(b, contact))
        )
          changed = true
        if (gap >= -1e-12) continue
        b.x -= gap * contact.nx
        b.z -= gap * contact.nz
        end = footprint(this.math, b.x, b.z, b.yaw, half, halfLength)
        changed = true
      }
      if (!changed) return
    }
    // Only a deeply invalid starting pose can lack a feasible local face.
    if (this.recover && barriers.some((wall) => max(...gaps(end, wall)) < -tolerance))
      this.recover(b, max(end.rx, end.rz))
  }

  // A measured pose can be clear at a guard tip while inside the planner's
  // reserved turning envelope. Only the recovery segment uses this narrower
  // check. Its heading is fixed and the entire segment must be unobstructed.
  clearExit(a: Base & Pick<BumperShape, 'halfLength'>, x: number, z: number, half: number) {
    const start = footprint(this.math, a.x, a.z, a.yaw, half, a.halfLength)
    const end = footprint(this.math, x, z, a.yaw, half, a.halfLength)
    return !first(start, end, true, this.barriers)
  }

  // A constant deceleration scales translation and rotation by the same
  // factor. Parameterize by integrated speed fraction so that each leg is
  // linear in all three coordinates. Only a physical contact changes it.
  coast(initial: Bumper, duration: number, exposed: boolean) {
    const { hypot } = this.math
    const legs = [{ ...initial, time: 0 }]
    function at(time: number) {
      const p = legs.findLast((p) => p.time <= time)!
      const d = time - p.time
      return {
        x: p.x + p.vx * d,
        z: p.z + p.vz * d,
        yaw: p.yaw + p.omega * d,
        speed: hypot(p.vx, p.vz),
      }
    }
    while (true) {
      const p = legs.at(-1)!
      const end = at(duration)
      const a = footprint(this.math, p.x, p.z, p.yaw, initial.half, initial.halfLength)
      const b = footprint(this.math, end.x, end.z, end.yaw, initial.half, initial.halfLength)
      const hit = first(a, b, exposed, this.barriers)
      if (!hit) break
      const time = p.time + hit.t * (duration - p.time)
      const q = between(a, b, hit.t)
      const next = { ...p, time, x: q.x, z: q.z, yaw: q.yaw }
      legs.push(next)
      if (legs.length > 8 || !brake(next, patch(q, hit.wall, hit.axis))) {
        next.vx = next.vz = next.omega = 0
        break
      }
    }
    return at
  }
}
