import type { Base, Twist } from './physics'
import { FIELD_MIN_Z, FIELD_MAX_Z, GRID, HIGH_X, FIELD_CENTER_X } from './fieldLayout'
import { fieldBarriers, fieldClear, fitField, oppositeBay } from './navigation'

const { abs, cos, sin, min, max, hypot } = Math
type Bumper = Base & Twist & { half: number }
// A rail has just one inward-facing plane. A finite box also has two
// pairs of separating planes parallel to the moving bumper faces.
type Wall = { x: number; z: number; w: number; d: number; rail?: number }
function box([a, b, c, d]: typeof oppositeBay): Wall {
  return { x: (a + b) / 2, z: (c + d) / 2, w: (b - a) / 2, d: (d - c) / 2 }
}
const walls: Wall[] = [
  { x: HIGH_X, z: 0, w: 0, d: 0, rail: 0 },
  { x: GRID, z: 0, w: 0, d: 0, rail: 1 },
  { z: FIELD_MIN_Z, x: 0, w: 0, d: 0, rail: 2 },
  { z: FIELD_MAX_Z, x: 0, w: 0, d: 0, rail: 3 },
  ...fieldBarriers.map(box),
]
const replayWalls = walls.map((wall) =>
  wall.rail === 1 ? { ...wall, x: oppositeBay[1] } : wall,
)
replayWalls.push(box(oppositeBay))

function footprint(x: number, z: number, yaw: number, h: number) {
  const c = cos(yaw),
    s = sin(yaw)
  return { x, z, yaw, h, c, s, r: h * (abs(c) + abs(s)) }
}
type Footprint = ReturnType<typeof footprint>
function between(a: Footprint, b: Footprint, t: number) {
  return footprint(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.yaw + (b.yaw - a.yaw) * t, a.h)
}

// Signed gaps on +x, -x, +z, -z, then the same axes on the robot.
function gaps(p: Footprint, wall: Wall) {
  const x = p.x - wall.x,
    z = p.z - wall.z
  const { c, s, r, h } = p
  if (wall.rail !== undefined)
    return [(wall.rail === 0 ? x : wall.rail === 1 ? -x : wall.rail === 2 ? z : -z) - r]
  const u = x * c + z * s,
    v = z * c - x * s
  const w = h + abs(c) * wall.w + abs(s) * wall.d,
    d = h + abs(s) * wall.w + abs(c) * wall.d
  return [
    x - r - wall.w,
    -x - r - wall.w,
    z - r - wall.d,
    -z - r - wall.d,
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
  const angle = abs(b.yaw - a.yaw)
  const fixed = (a.h * Math.SQRT2 * angle ** 2) / 8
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
    center = gaps(mid, wall)
  center.length = start.length
  const left = sweep(a, mid, wall, start, center)
  if (left) return { ...left, t: left.t * u }
  const right = sweep(mid, b, wall, center, end)
  if (right) return { ...right, t: u + right.t * (1 - u) }
}

function first(a: Footprint, b: Footprint, reserve = false, barriers = walls, omit?: Wall) {
  let hit: Hit | undefined
  const pad = (a.h * Math.SQRT2 * (b.yaw - a.yaw) ** 2) / 8
  for (const wall of barriers) {
    if (wall === omit) continue
    if (
      wall.rail === undefined &&
      (min(a.x - a.r, b.x - b.r) > wall.x + wall.w + pad ||
        max(a.x + a.r, b.x + b.r) < wall.x - wall.w - pad ||
        min(a.z - a.r, b.z - b.r) > wall.z + wall.d + pad ||
        max(a.z + a.r, b.z + b.r) < wall.z - wall.d - pad)
    )
      continue
    const before = gaps(a, wall),
      after = gaps(b, wall)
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
function patch(p: Footprint, wall: Wall, axis: number) {
  const { c, s, h } = p
  const sign = axis % 2 ? -1 : 1
  const nx = sign * (axis < 2 ? 1 : axis < 4 ? 0 : axis < 6 ? c : -s)
  const nz = sign * (axis < 2 ? 0 : axis < 4 ? 1 : axis < 6 ? s : c)
  const u = nx * c + nz * s,
    v = nz * c - nx * s
  let lo = -h,
    hi = h
  if (abs(u) > 1e-10 && abs(v) > 1e-10) lo = hi = h * (Math.sign(u) * v - Math.sign(v) * u)
  else if (wall.rail === undefined) {
    const x = wall.x - p.x + Math.sign(nx) * wall.w,
      z = wall.z - p.z + Math.sign(nz) * wall.d
    const t = z * nx - x * nz
    const span = nx === 0 ? wall.w : nz === 0 ? wall.d : 0
    lo = min(h, max(-h, t - span))
    hi = max(-h, min(h, t + span))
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
  const { h } = end
  const p = footprint(end.x - min(0, gap) * nx, end.z - min(0, gap) * nz, end.yaw, h)
  if (wall.rail === undefined && max(...gaps(p, wall)) > max(0, gap) + tolerance) return
  // The support radius can bow out by this much between two contacts.
  // Inflating both endpoints covers every point of the projected path.
  const r = h + (h * Math.SQRT2 * angle ** 2) / 8 + tolerance
  const a = footprint(start.x, start.z, start.yaw, r)
  const b = footprint(p.x, p.z, p.yaw, r)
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

// A caller storing only a straight chord needs a clear chord. The
// simulator and its replay instead follow a rotating corner on a wall.
export function constrainField(
  b: Bumper,
  from?: Base,
  exposed = false,
  motion?: 'own' | 'peer',
) {
  const replay = motion === 'peer'
  const barriers = replay ? replayWalls : walls
  const { half } = b
  let end = footprint(b.x, b.z, b.yaw, half)
  const start = from ? footprint(from.x, from.z, from.yaw, half) : end
  const da = end.yaw - start.yaw
  const span =
    max(abs(end.x - start.x), abs(end.z - start.z)) / 2 +
    max(start.r, end.r) +
    (half * Math.SQRT2 * da ** 2) / 8
  // fieldClear allows a micrometre of tolerance for planner arithmetic.
  if (fieldClear((start.x + end.x) / 2, (start.z + end.z) / 2, span + 1.01e-6)) return
  if (from) {
    // Resolve the remaining fraction of the step separately from velocity.
    // Recheck the chord actually stored for playback after each reaction.
    for (let pass = 0; ; pass++) {
      const hit = first(start, end, exposed, barriers)
      if (!hit) break
      const at = between(start, end, hit.t)
      const contact = patch(at, hit.wall, hit.axis)
      const face = motion && !pass && onFace(start, end, hit, exposed, barriers)
      if (face) {
        slide(b, contact)
        end = face
        break
      }
      brake(b, contact)
      // Keep the existing flat-wall stop when the final support recedes.
      // Recheck even that projection: a rotating corner bows past its chord.
      if (!pass && hit.axis < 4) {
        const gap = gaps(end, hit.wall)[hit.wall.rail === undefined ? hit.axis : 0]
        if (gap < 0 && end.r <= at.r) {
          end = footprint(end.x - gap * contact.nx, end.z - gap * contact.nz, end.yaw, half)
          continue
        }
      }
      const delta = { vx: end.x - at.x, vz: end.z - at.z, omega: end.yaw - at.yaw }
      if (pass === 8 || !brake(delta, contact)) {
        end = at
        break
      }
      end = footprint(at.x + delta.vx, at.z + delta.vz, at.yaw + delta.omega, half)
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
      let contact = patch(end, wall, wall.rail ?? axes.indexOf(gap))
      for (let i = 0; i < axes.length; i++) {
        if (axes[i] < gap - 1e-10 || wall.rail !== undefined) continue
        const other = patch(end, wall, i)
        if (closing(b, other) < closing(b, contact)) contact = other
      }
      const flat = motion && (wall.rail !== undefined || abs(contact.nx * contact.nz) < 1e-12)
      if (flat ? slide(b, contact) : brake(b, contact)) changed = true
      if (gap >= -1e-12) continue
      b.x -= gap * contact.nx
      b.z -= gap * contact.nz
      end = footprint(b.x, b.z, b.yaw, half)
      changed = true
    }
    if (!changed) return
  }
  // Only a deeply invalid starting pose can lack a feasible local face.
  if (barriers.some((wall) => max(...gaps(end, wall)) < -tolerance)) {
    const reflect = replay && b.x > FIELD_CENTER_X
    if (reflect) b.x = 2 * FIELD_CENTER_X - b.x
    fitField(b, end.r)
    if (reflect) b.x = 2 * FIELD_CENTER_X - b.x
  }
}

// A measured pose can be clear at a guard tip while inside the planner's
// reserved turning envelope. Only the recovery segment uses this narrower
// check. Its heading is fixed and the entire segment must be unobstructed.
export function clearExit(a: Base, x: number, z: number, half: number) {
  const start = footprint(a.x, a.z, a.yaw, half)
  const end = footprint(x, z, a.yaw, half)
  return !first(start, end, true)
}

// A constant deceleration scales translation and rotation by the same
// factor. Parameterize by integrated speed fraction so that each leg is
// linear in all three coordinates. Only a physical contact changes it.
export function fieldCoast(initial: Bumper, duration: number, exposed: boolean) {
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
    const a = footprint(p.x, p.z, p.yaw, initial.half)
    const b = footprint(end.x, end.z, end.yaw, initial.half)
    const hit = first(a, b, exposed)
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
