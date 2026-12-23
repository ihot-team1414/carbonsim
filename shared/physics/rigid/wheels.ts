// Compliant wheel contact. A rigid roller touches a rigid piece at a line and
// shoves it away. Real intake wheels and pieces both give, so each wheel gets
// a patch: the squeeze presses, and the moving tread drags within the limit
// that the pressure allows. The same patches decide whether a robot can hold a
// piece, so nothing here needs to know what the piece is.
import type { Vec3 } from '../../robot'
import {
  add,
  dot,
  identity,
  length,
  multiply,
  normalize,
  relative,
  rotate,
  type Pose,
} from './math'
import type { Surface } from './shapes'

/** One shaft of wheels at the start of a step, with its motion over the step. */
export type Shaft = {
  radius: number
  /** Wheel centres along the shaft and the width of each tread, metres. */
  wheels: readonly number[]
  width: number
  /** Radial stiffness of one wheel, N/m. */
  stiffness: number
  friction: number
  center: Vec3
  axis: Vec3
  velocity: Vec3
  axisVelocity: Vec3
  /** Tread speed now, and the speed its motor wants, m/s. Positive turns
   *  right-handed about the axis. */
  speed: number
  target: number
  /** Most the motor can drag with, or hold back, N. */
  pull: number
}

/** The body being pressed. `inertia` is the inverse world tensor, xx xy xz yy yz zz. */
export type Pressed = {
  center: Vec3
  velocity: Vec3
  spin: Vec3
  inverseMass: number
  inverseInertia: readonly number[]
  /** The convex parts of the piece. A wheel can press on two at once, as when it
   *  sinks into a taper and meets the flange behind it. */
  parts: readonly {
    /** Distance to the surface from a world point, normal outward. */
    surface: (x: number, y: number, z: number, out: Surface) => void
    skin: Required<Skin>
  }[]
  /** Middle and reach of each part of a piece that bends. Its parts overlap at
   *  their joints, where a wheel presses the nearest one and not both. */
  joined?: readonly Joined[]
}
type Joined = { at: Vec3; reach: number }

export type Skin = {
  /** Force per metre that one wheel dents the piece, N/m. */
  stiffness: number
  /** Dent at which the resistance has doubled, metres. An inflated or hollow
   *  piece pushes back harder the further it is squeezed. */
  firm?: number
  /** Relaxation time, s. */
  relaxation?: number
}
/** Spring force of a dent, over its linear part. */
export const rise = (depth: number, firm: number) => 1 + (depth / firm) ** 2

/** A surface the piece rests against, and how that surface is moving. */
export type Support = {
  at: Vec3
  normal: Vec3
  friction: number
  velocity: Vec3
  /** Part of a piece that bends. */
  solid?: number
}
/** A deep contact, and the spring force to add to it. */
export type Brace = Support & { force: number; stiffness: number }

export type Press = {
  impulse: Vec3
  twist: Vec3
  /** Summed normal force and the traction it could support, N. */
  force: number
  traction: number
  /** Moment that friction could resist about the middle of the grip, N m. */
  torsion: number
  /** Normal force by shaft, N. */
  shafts: number[]
  /** Tread speed each shaft was left with, m/s. */
  speeds: number[]
  /** For a piece that bends, what each part of it adds to the grip. */
  shares?: Share[]
}
/** `shaft` is the one that bears on the part the most. */
export type Share = { solid: number; traction: number; torsion: number; shaft: number }
/** Where a wheel dents a piece, in world coordinates, and the spring force, N. */
export type Patch = {
  shaft: number
  at: Vec3
  normal: Vec3
  depth: number
  force: number
  /** Part of a piece that bends. */
  solid: number
}

const { sqrt } = Math
const samples = [-1 / 3, 0, 1 / 3]
// Per patch: lever arm, normal, axle velocity and its part along the normal,
// spring impulse, compliance, friction, inverse mass along the normal, loads,
// depth, tread direction and the part pressed. chain.ts works on the same rows.
export const size = 23
export let patches = new Float64Array(size * 64)
export const owners: number[] = []
/** Wheel of its shaft that made each patch on a joined part. */
export const wheelOf: number[] = []
// Inertia of a shaft and its gearbox as felt at the tread. An estimate that
// only sets how briefly a wheel bogs down before its motor limit takes over.
export const treadMass = 0.2 // kg
let treads = new Float64Array(16)
let motors = new Float64Array(16)
const near: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }

function room(count: number) {
  if (count * size <= patches.length) return
  const larger = new Float64Array(patches.length * 2)
  larger.set(patches)
  patches = larger
}

// Rotational part of the inverse mass felt along an arm.
function turning({ inverseInertia: m }: Pressed, x: number, y: number, z: number) {
  return (
    x * (m[0] * x + m[1] * y + m[2] * z) +
    y * (m[1] * x + m[3] * y + m[4] * z) +
    z * (m[2] * x + m[4] * y + m[5] * z)
  )
}
function weigh(body: Pressed, i: number) {
  const rx = patches[i],
    ry = patches[i + 1],
    rz = patches[i + 2]
  const nx = patches[i + 3],
    ny = patches[i + 4],
    nz = patches[i + 5]
  return body.inverseMass + turning(body, ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx)
}

function findPatches(shafts: readonly Shaft[], body: Pressed, dt: number) {
  owners.length = 0
  if (body.joined) return findJoined(shafts, body.parts, body.joined, () => body, dt)
  let count = 0
  for (let s = 0; s < shafts.length; s++) {
    const shaft = shafts[s]
    const [ax, ay, az] = shaft.axis
    const { radius } = shaft
    for (const { surface, skin } of body.parts) {
      // Two springs in series: the wheel's rim and the piece's skin.
      const stiffness = (shaft.stiffness * skin.stiffness) / (shaft.stiffness + skin.stiffness)
      const rim = stiffness / shaft.stiffness
      for (const wheel of shaft.wheels) {
        let hits = 0,
          depth = 0,
          px = 0,
          py = 0,
          pz = 0,
          nx = 0,
          ny = 0,
          nz = 0,
          along = 0
        for (const f of samples) {
          const u = wheel + f * shaft.width
          const cx = shaft.center[0] + ax * u,
            cy = shaft.center[1] + ay * u,
            cz = shaft.center[2] + az * u
          surface(cx, cy, cz, near)
          // Tread only presses radially. Judge the squeeze in the wheel's own
          // plane, and ignore a piece brushing the flat side of the wheel.
          const axial = near.x * ax + near.y * ay + near.z * az
          const facing = sqrt(Math.max(0, 1 - axial * axial))
          if (facing < 0.35) continue
          const squeeze = radius - near.d / facing
          if (squeeze <= 0) continue
          const reach = radius - squeeze * rim
          hits++
          depth += squeeze
          along += u * squeeze
          px += (cx - near.x * reach) * squeeze
          py += (cy - near.y * reach) * squeeze
          pz += (cz - near.z * reach) * squeeze
          nx += near.x * squeeze
          ny += near.y * squeeze
          nz += near.z * squeeze
        }
        if (!hits) continue
        if (enter(count, s, shaft, body, skin, dt, hits, depth, along, px, py, pz, nx, ny, nz))
          count++
      }
    }
  }
  return count
}

// Write down a patch from sums over its samples, weighted by how deep each is.
function enter(
  count: number,
  s: number,
  shaft: Shaft,
  body: Pressed,
  skin: Required<Skin>,
  dt: number,
  hits: number,
  depth: number,
  along: number,
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
) {
  const l = sqrt(nx * nx + ny * ny + nz * nz)
  if (l < 1e-9 * depth) return false
  nx /= l
  ny /= l
  nz /= l
  along /= depth
  room(count + 1)
  const [ax, ay, az] = shaft.axis
  const i = count * size
  patches[i] = px / depth - body.center[0]
  patches[i + 1] = py / depth - body.center[1]
  patches[i + 2] = pz / depth - body.center[2]
  patches[i + 3] = nx
  patches[i + 4] = ny
  patches[i + 5] = nz
  // Tread runs square to the axle and to the direction of the patch.
  const axial = nx * ax + ny * ay + nz * az
  const facing = sqrt(1 - axial * axial)
  const ox = -(nx - axial * ax) / facing,
    oy = -(ny - axial * ay) / facing,
    oz = -(nz - axial * az) / facing
  const vx = shaft.velocity[0] + shaft.axisVelocity[0] * along,
    vy = shaft.velocity[1] + shaft.axisVelocity[1] * along,
    vz = shaft.velocity[2] + shaft.axisVelocity[2] * along
  patches[i + 6] = vx
  patches[i + 7] = vy
  patches[i + 8] = vz
  patches[i + 19] = ay * oz - az * oy
  patches[i + 20] = az * ox - ax * oz
  patches[i + 21] = ax * oy - ay * ox
  patches[i + 9] = vx * nx + vy * ny + vz * nz
  const stiffness = (shaft.stiffness * skin.stiffness) / (shaft.stiffness + skin.stiffness)
  const mean = depth / hits
  const share = (stiffness * hits) / samples.length
  patches[i + 10] = dt * share * mean * rise(mean, skin.firm)
  patches[i + 11] = dt * share * (skin.relaxation + dt * (1 + 3 * (mean / skin.firm) ** 2))
  patches[i + 12] = shaft.friction
  patches[i + 13] = weigh(body, i)
  patches[i + 18] = mean
  owners.push(s)
  return true
}

/** Joined parts that each wheel could come to press on within a step, given how
 *  far it and they may move. */
export function reachable(
  shafts: readonly Shaft[],
  joined: readonly Joined[],
  margin: number,
): number[][][] {
  return shafts.map(({ center, axis, wheels, radius, width }) =>
    wheels.map((wheel) => {
      const hub = add(center, axis, wheel)
      return joined.flatMap(({ at, reach }, p) => {
        const off = add(at, hub, -1)
        return dot(off, off) < (reach + radius + width / 2 + margin) ** 2 ? [p] : []
      })
    }),
  )
}
const reached: number[] = []
let sums = new Float64Array(9 * 32)
/** Patches on parts joined end to end. Each sample of a tread presses only the
 *  part nearest to it. `body` says what a part moves with. */
export function findJoined(
  shafts: readonly Shaft[],
  parts: Pressed['parts'],
  joined: readonly Joined[],
  body: (part: number) => Pressed,
  dt: number,
  skip?: (shaft: number, part: number) => boolean,
  /** Parts worth looking at, by shaft and wheel, from `reachable`. */
  only?: readonly (readonly (readonly number[])[])[],
) {
  let count = 0
  wheelOf.length = 0
  if (sums.length < 9 * parts.length) sums = new Float64Array(9 * parts.length)
  for (let s = 0; s < shafts.length; s++) {
    const shaft = shafts[s]
    const [ax, ay, az] = shaft.axis
    const { radius, width } = shaft
    for (let index = 0; index < shaft.wheels.length; index++) {
      const likely = only?.[s][index]
      if (likely && !likely.length) continue
      const wheel = shaft.wheels[index]
      const wx = shaft.center[0] + ax * wheel,
        wy = shaft.center[1] + ay * wheel,
        wz = shaft.center[2] + az * wheel
      reached.length = 0
      const most = likely ? likely.length : joined.length
      for (let q = 0; q < most; q++) {
        const p = likely ? likely[q] : q
        const { at, reach } = joined[p]
        const far = reach + radius + width / 2
        const dx = at[0] - wx,
          dy = at[1] - wy,
          dz = at[2] - wz
        if (dx * dx + dy * dy + dz * dz < far * far && !skip?.(s, p)) reached.push(p)
      }
      if (!reached.length) continue
      for (const p of reached) sums.fill(0, 9 * p, 9 * p + 9)
      for (const f of samples) {
        const cx = wx + ax * f * width,
          cy = wy + ay * f * width,
          cz = wz + az * f * width
        let best = -1,
          squeeze = 0,
          x = 0,
          y = 0,
          z = 0
        for (const p of reached) {
          parts[p].surface(cx, cy, cz, near)
          const axial = near.x * ax + near.y * ay + near.z * az
          const facing = sqrt(Math.max(0, 1 - axial * axial))
          if (facing < 0.35) continue
          const deep = radius - near.d / facing
          if (deep <= squeeze) continue
          best = p
          squeeze = deep
          x = near.x
          y = near.y
          z = near.z
        }
        if (best < 0) continue
        const k = parts[best].skin.stiffness
        const reach = radius - (squeeze * k) / (shaft.stiffness + k)
        const i = 9 * best
        sums[i]++
        sums[i + 1] += squeeze
        sums[i + 2] += (wheel + f * width) * squeeze
        sums[i + 3] += (cx - x * reach) * squeeze
        sums[i + 4] += (cy - y * reach) * squeeze
        sums[i + 5] += (cz - z * reach) * squeeze
        sums[i + 6] += x * squeeze
        sums[i + 7] += y * squeeze
        sums[i + 8] += z * squeeze
      }
      for (const p of reached) {
        const [hits, depth, along, px, py, pz, nx, ny, nz] = sums.subarray(9 * p, 9 * p + 9)
        const { skin } = parts[p]
        if (!hits) continue
        if (enter(count, s, shaft, body(p), skin, dt, hits, depth, along, px, py, pz, nx, ny, nz)) {
          patches[count++ * size + 22] = p
          wheelOf.push(index)
        }
      }
    }
  }
  return count
}

// Surfaces that stop the piece dead instead of springing back.
export function addSupports(supports: readonly Support[], body: Pressed, count: number) {
  for (const { at, normal, friction, velocity, solid = 0 } of supports) {
    room(count + 1)
    const i = count++ * size
    patches.fill(0, i, i + size)
    for (let k = 0; k < 3; k++) {
      patches[i + k] = at[k] - body.center[k]
      patches[i + 3 + k] = normal[k]
      patches[i + 6 + k] = velocity[k]
    }
    patches[i + 9] = velocity[0] * normal[0] + velocity[1] * normal[1] + velocity[2] * normal[2]
    patches[i + 11] = Infinity
    patches[i + 22] = solid
    patches[i + 12] = friction
    patches[i + 13] = weigh(body, i)
    owners.push(-1)
  }
  return count
}

// The part of a deep contact that rises faster than the solver's own spring.
function addBraces(braces: readonly Brace[], body: Pressed, count: number, dt: number) {
  const first = count
  count = addSupports(braces, body, count)
  braces.forEach(({ force, stiffness }, n) => {
    const i = (first + n) * size
    patches[i + 10] = dt * force
    patches[i + 11] = dt * stiffness * (0.01 + dt)
  })
  return count
}

type Motion = { velocity: Vec3; spin: Vec3 }
// Sequential impulses over every patch. The springs are solved together with
// the body's own motion, so stiff wheels on a 70 g piece stay stable.
function solve(
  count: number,
  shafts: readonly Shaft[],
  body: Pressed,
  start: Vec3,
  dt: number,
  passes: number,
): Motion {
  const { inverseMass: w, inverseInertia: m } = body
  let [vx, vy, vz] = start
  let [sx, sy, sz] = body.spin
  function kick(rx: number, ry: number, rz: number, x: number, y: number, z: number) {
    const a = ry * z - rz * y,
      b = rz * x - rx * z,
      c = rx * y - ry * x
    vx += x * w
    vy += y * w
    vz += z * w
    sx += m[0] * a + m[1] * b + m[2] * c
    sy += m[1] * a + m[3] * b + m[4] * c
    sz += m[2] * a + m[4] * b + m[5] * c
  }
  for (let n = 0; n < count; n++) patches.fill(0, n * size + 14, n * size + 18)
  if (shafts.length > treads.length) {
    treads = new Float64Array(2 * shafts.length)
    motors = new Float64Array(2 * shafts.length)
  }
  shafts.forEach((shaft, k) => {
    treads[k] = shaft.speed
    motors[k] = 0
  })
  for (let pass = 0; pass < passes; pass++) {
    // Each motor pulls its tread back to speed until it stalls.
    for (let k = 0; k < shafts.length; k++) {
      const most = shafts[k].pull * dt
      const push = motors[k] + treadMass * (shafts[k].target - treads[k])
      const now = Math.max(-most, Math.min(most, push))
      treads[k] += (now - motors[k]) / treadMass
      motors[k] = now
    }
    for (let n = 0; n < count; n++) {
      const i = n * size
      const rx = patches[i],
        ry = patches[i + 1],
        rz = patches[i + 2]
      const nx = patches[i + 3],
        ny = patches[i + 4],
        nz = patches[i + 5]
      // Spring and damper at the end of the step, pushing into the piece only.
      const closing =
        (vx + sy * rz - sz * ry) * nx +
        (vy + sz * rx - sx * rz) * ny +
        (vz + sx * ry - sy * rx) * nz -
        patches[i + 9]
      const give = patches[i + 11],
        inverse = patches[i + 13],
        old = patches[i + 14]
      const free = closing + old * inverse
      const load = Math.max(
        0,
        give === Infinity ? free / inverse : (patches[i + 10] + give * free) / (1 + give * inverse),
      )
      patches[i + 14] = load
      const d = old - load
      kick(rx, ry, rz, d * nx, d * ny, d * nz)
      // Drag the surface toward the tread until the rubber slips.
      const shaft = owners[n]
      const run = shaft < 0 ? 0 : treads[shaft]
      const ex = patches[i + 19],
        ey = patches[i + 20],
        ez = patches[i + 21]
      let ux = patches[i + 6] + run * ex - (vx + sy * rz - sz * ry),
        uy = patches[i + 7] + run * ey - (vy + sz * rx - sx * rz),
        uz = patches[i + 8] + run * ez - (vz + sx * ry - sy * rx)
      const off = ux * nx + uy * ny + uz * nz
      ux -= off * nx
      uy -= off * ny
      uz -= off * nz
      const slip = sqrt(ux * ux + uy * uy + uz * uz)
      const px = patches[i + 15],
        py = patches[i + 16],
        pz = patches[i + 17]
      let fx = px,
        fy = py,
        fz = pz
      if (slip > 1e-9) {
        const along = (ux * ex + uy * ey + uz * ez) / slip
        const heavy =
          w +
          (along * along) / treadMass +
          turning(
            body,
            (ry * uz - rz * uy) / slip,
            (rz * ux - rx * uz) / slip,
            (rx * uy - ry * ux) / slip,
          )
        fx += ux / heavy
        fy += uy / heavy
        fz += uz / heavy
      }
      const limit = patches[i + 12] * load
      const drag = sqrt(fx * fx + fy * fy + fz * fz)
      if (drag > limit) {
        const s = limit / drag
        fx *= s
        fy *= s
        fz *= s
      }
      patches[i + 15] = fx
      patches[i + 16] = fy
      patches[i + 17] = fz
      if (shaft >= 0)
        treads[shaft] -= ((fx - px) * ex + (fy - py) * ey + (fz - pz) * ez) / treadMass
      kick(rx, ry, rz, fx - px, fy - py, fz - pz)
    }
  }
  return { velocity: [vx, vy, vz], spin: [sx, sy, sz] }
}

function measure(count: number, shafts: readonly Shaft[], dt: number): Press {
  const impulse = [0, 0, 0],
    twist = [0, 0, 0]
  let force = 0,
    traction = 0,
    torsion = 0
  const loads = shafts.map(() => 0)
  const grips = shafts.map(() => 0)
  for (let n = 0; n < count; n++) {
    const i = n * size
    const load = patches[i + 14] / dt
    const x = patches[i + 15] - patches[i + 3] * patches[i + 14],
      y = patches[i + 16] - patches[i + 4] * patches[i + 14],
      z = patches[i + 17] - patches[i + 5] * patches[i + 14]
    impulse[0] += x
    impulse[1] += y
    impulse[2] += z
    twist[0] += patches[i + 1] * z - patches[i + 2] * y
    twist[1] += patches[i + 2] * x - patches[i] * z
    twist[2] += patches[i] * y - patches[i + 1] * x
    force += load
    if (owners[n] < 0) continue
    loads[owners[n]] += load
    grips[owners[n]] += load * patches[n * size + 12]
  }
  // A shaft holds no more than its motor does, however hard it is squeezed.
  const drag = (n: number) => {
    const s = owners[n]
    const friction = (patches[n * size + 14] / dt) * patches[n * size + 12]
    return s < 0 ? friction : friction * Math.min(1, shafts[s].pull / Math.max(grips[s], 1e-9))
  }
  const middle = [0, 0, 0]
  for (let n = 0; n < count; n++) {
    const share = drag(n)
    traction += share
    for (let k = 0; k < 3; k++) middle[k] += share * patches[n * size + k]
  }
  for (let n = 0; n < count && traction; n++) {
    const i = n * size
    const x = patches[i] - middle[0] / traction,
      y = patches[i + 1] - middle[1] / traction,
      z = patches[i + 2] - middle[2] / traction
    torsion += drag(n) * sqrt(x * x + y * y + z * z)
  }
  return {
    impulse: impulse as unknown as Vec3,
    twist: twist as unknown as Vec3,
    force,
    traction,
    torsion,
    shafts: loads,
    speeds: Array.from(treads.subarray(0, shafts.length)),
  }
}

// What the wheels alone can hold each part of a piece that bends with. The rigid
// solver has the friction of the surfaces already.
function sharesOf(count: number, shafts: readonly Shaft[], dt: number, parts: number) {
  const grips = shafts.map(() => 0)
  for (let n = 0; n < count; n++)
    if (owners[n] >= 0) grips[owners[n]] += (patches[n * size + 14] / dt) * patches[n * size + 12]
  const found: Share[] = []
  for (let solid = 0; solid < parts; solid++) {
    const mine: { drag: number; at: Vec3 }[] = []
    const loads = shafts.map(() => 0)
    for (let n = 0; n < count; n++) {
      const i = n * size,
        s = owners[n]
      if (s < 0 || patches[i + 22] !== solid) continue
      const load = patches[i + 14] / dt
      const slip = Math.min(1, shafts[s].pull / Math.max(grips[s], 1e-9))
      loads[s] += load
      mine.push({
        drag: load * patches[i + 12] * slip,
        at: [patches[i], patches[i + 1], patches[i + 2]],
      })
    }
    const traction = mine.reduce((sum, m) => sum + m.drag, 0)
    const most = Math.max(...loads)
    if (!(most > 0) || !(traction > 0)) continue
    const middle = mine.reduce((sum, m) => add(sum, m.at, m.drag / traction), [0, 0, 0] as Vec3)
    const torsion = mine.reduce((sum, m) => sum + m.drag * length(...add(m.at, middle, -1)), 0)
    found.push({ solid, traction, torsion, shaft: loads.indexOf(most) })
  }
  return found
}

/**
 * Impulse of every wheel and brace on one body over a step. The supports are
 * solved along with them, so a piece squeezed against something feels the whole
 * spring, but what they give back is left for the rigid solver to apply.
 */
export function press(
  shafts: readonly Shaft[],
  braces: readonly Brace[],
  supports: readonly Support[],
  body: Pressed,
  dt: number,
  gravity: number,
): Press | undefined {
  const ours = addBraces(braces, body, findPatches(shafts, body, dt), dt)
  if (!ours) return
  const count = addSupports(supports, body, ours)
  const [x, y, z] = body.velocity
  solve(count, shafts, body, [x, y - gravity * dt, z], dt, 16)
  const found = measure(ours, shafts, dt)
  return found.force < 1e-9 ? undefined : found
}

const patience = 30 // steps to watch a piece settle in the hand
const shift = 0.03 // m it may settle by
/**
 * Whether these wheels, stopped, and these surfaces keep a piece in the hand
 * with nothing else touching it. Take the field away and see: the piece may
 * settle a little, but it has to stay. Returns what the grip can then stand.
 */
export function trapped(
  shafts: readonly Shaft[],
  supports: readonly Support[],
  pose: Pose,
  at: (pose: Pose, motion: { velocity: Vec3; spin: Vec3 }) => Pressed,
  dt: number,
  gravity: number,
): Press | undefined {
  const still = shafts.map((s): Shaft => ({
    ...s,
    speed: 0,
    target: 0,
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
  }))
  // Contact points ride on the piece. The surfaces behind them stay put.
  const points = supports.map(
    (s) => relative(pose, { position: s.at, rotation: identity }).position,
  )
  let motion: Motion = { velocity: [0, 0, 0], spin: [0, 0, 0] }
  let now = pose
  for (let step = 0; step < patience; step++) {
    const body = at(now, motion)
    const wheels = findPatches(still, body, dt)
    if (!wheels) return
    const near = supports.flatMap((s, i): Support[] => {
      const point = add(now.position, rotate(now.rotation, points[i]))
      const inward = dot(add(point, s.at, -1), s.normal)
      return inward > -0.001 ? [{ ...s, at: point, velocity: [0, 0, 0] }] : []
    })
    const count = addSupports(near, body, wheels)
    const { velocity: v } = motion
    // A ring held by its edge hangs far out from the wheels, which takes many more
    // passes to balance.
    const passes = body.joined ? 120 : 16
    motion = solve(count, still, body, [v[0], v[1] - gravity * dt, v[2]], dt, passes)
    const speed = length(...motion.velocity) + 0.1 * length(...motion.spin)
    // At rest, or by the end no more than creeping where friction would set.
    if (speed < (step < patience - 1 ? 0.3 * gravity * dt : 0.1)) {
      const found = measure(count, still, dt)
      if (body.joined) found.shares = sharesOf(count, still, dt, body.joined.length)
      return found.traction * body.inverseMass > gravity ? found : undefined
    }
    // Settle without swinging past.
    motion = {
      velocity: motion.velocity.map((x) => 0.7 * x) as unknown as Vec3,
      spin: motion.spin.map((x) => 0.7 * x) as unknown as Vec3,
    }
    const center = add(body.center, motion.velocity, dt)
    const [x, y, z] = motion.spin
    const rotation = normalize(
      multiply([(x * dt) / 2, (y * dt) / 2, (z * dt) / 2, 1], now.rotation),
    )
    const local = relative(now, { position: body.center, rotation: identity }).position
    now = { position: add(center, rotate(rotation, local), -1), rotation }
    if (length(...add(now.position, pose.position, -1)) > shift) return
  }
}

/** The dents these wheels make, from geometry alone. */
export function wheelDents(shafts: readonly Shaft[], body: Pressed): Patch[] {
  const count = findPatches(shafts, body, 1)
  return Array.from({ length: count }, (_, n): Patch => {
    const i = n * size
    const normal: Vec3 = [patches[i + 3], patches[i + 4], patches[i + 5]]
    return {
      shaft: owners[n],
      at: [
        patches[i] + body.center[0],
        patches[i + 1] + body.center[1],
        patches[i + 2] + body.center[2],
      ],
      normal,
      depth: patches[i + 18],
      // The spring's impulse over the one second passed above.
      force: patches[i + 10],
      solid: body.joined ? patches[i + 22] : 0,
    }
  })
}
