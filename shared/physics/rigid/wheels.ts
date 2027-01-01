// Compliant wheel contact. A rigid roller touches a rigid piece at a line and
// shoves it away. Real intake wheels and pieces both give, so each wheel gets
// a patch: the squeeze presses, and the moving tread drags within the limit
// that the pressure allows. The same patches decide whether a robot can hold a
// piece, so nothing here needs to know what the piece is.
import type { Vec3, WheelTread } from '../../robot'
import {
  add,
  cos,
  dot,
  identity,
  length,
  multiply,
  normalize,
  relative,
  rotate,
  sin,
  type Pose,
} from './math'
import type { Surface } from './shapes'
import type { FieldRoller } from './types'
import { bearingContact, type Bearing, type BearingStates } from './treadMount'
import { dragAxle, LinkedTreads, tractionShares, type Coupling } from './rollerDrive'

/** A loaded intake cuts its power after this many seconds at low speed.
 * Command and speed can both be in m/s or fractions of rated speed. */
export const stallTime = 0.1
export function treadStalled(load: number, command: number, speed: number, rated = 1) {
  return load > 0 && Math.abs(command) > 0.1 * rated && Math.abs(speed) < 0.35 * Math.abs(command)
}

/** One shaft of wheels at the start of a step, with its motion over the step. */
export type Shaft = {
  radius: number
  /** Wheel centres along the shaft and the width of each tread, metres. */
  wheels: readonly number[]
  width: number
  treads?: readonly WheelTread[]
  /** Drift applies to both common and individual friction coefficients. */
  treadGrip?: number
  /** Physical bands before quadrature. A sphere can meet the edge of
   * a wide tread even if the nearest sample along the axis misses it. */
  profile?: Pick<FieldRoller, 'wheels' | 'width' | 'crown' | 'treads'> & {
    firstStrip?: readonly number[]
  }
  /** Radial stiffness of one wheel, N/m. */
  stiffness: number
  friction: number
  center: Vec3
  axis: Vec3
  velocity: Vec3
  axisVelocity: Vec3
  bearings?: readonly Bearing[]
  /** Tread speed now, and the speed its motor wants, m/s. Positive turns
   *  right-handed about the axis. */
  speed: number
  target: number
  /** Held motor sample for a local solve. Slew is tread acceleration in m/s². */
  motor?: { command: number; slew: number }
  /** Signed rigid transmission to a shared motor, if fitted. */
  coupling?: Coupling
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
  /** Radius when sampling a free sphere at its predicted half-step. */
  midpointRadius?: number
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
export function resolvedSkin({ stiffness, firm = 0.05, relaxation = 0.008 }: Skin): Required<Skin> {
  return { stiffness, firm, relaxation }
}

/** Spring force of a dent, over its linear part. */
export const rise = (depth: number, firm: number) => 1 + (depth / firm) ** 2

/** A surface the piece rests against, and how that surface is moving. */
export type Support = {
  at: Vec3
  normal: Vec3
  friction: number
  velocity: Vec3
  /** Signed distance from the piece to a backing face in a stopped grip test, m. */
  gap?: number
  /** Mass in kg of a loose ball backing another ball at a point. */
  rollingMass?: number
  /** Another moving load can separate or recoil during this step. */
  mobile?: boolean
  /** Part of a piece that bends. */
  solid?: number
}
/** A deep contact, and the spring force to add to it. */
export type Brace = Support & {
  force: number
  stiffness: number
  relaxation?: number
  preload?: boolean
}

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
/** Actual impulse on this shaft, with tread traction included. Only report
 * the final solve, never a rejected pass with a moving stack as backing. */
export type TreadReaction = (
  shaft: number,
  at: Vec3,
  impulse: Vec3,
  normal: Vec3,
  depth: number,
  wheel?: number,
) => void
export function reportReaction(
  index: number,
  center: Vec3,
  normalImpulse: number,
  receive: TreadReaction,
  owner = owners[index],
) {
  const i = index * size
  if (normalImpulse <= 0) return
  receive(
    owner,
    [center[0] + patches[i], center[1] + patches[i + 1], center[2] + patches[i + 2]],
    [
      patches[i + 3] * normalImpulse - patches[i + 15],
      patches[i + 4] * normalImpulse - patches[i + 16],
      patches[i + 5] * normalImpulse - patches[i + 17],
    ],
    [patches[i + 3], patches[i + 4], patches[i + 5]],
    patches[i + 18],
    wheelOf[index],
  )
}
/** `shaft` is the one that bears on the part the most. */
export type Share = { solid: number; traction: number; torsion: number; shaft: number }
/** Where a wheel dents a piece, in world coordinates, and the spring force, N. */
export type Patch = {
  shaft: number
  /** Index of a separately specified tread, in shaft order. */
  wheel?: number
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
/** Index in the sampled shaft. A continuous band uses its first strip. */
export const wheelOf: number[] = []
/** A free roller transmits traction on one tangent only. Its parent
 * shaft still turns and receives torque about the original axle. */
export const tractionAxes: (Vec3 | undefined)[] = []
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

function findPatches(shafts: readonly Shaft[], body: Pressed, dt: number, count = 0) {
  const radiusOfBall = body.midpointRadius
  owners.length = count
  wheelOf.length = count
  if (body.joined)
    return findJoined(shafts, body.parts, body.joined, () => body, dt, undefined, undefined, count)
  for (let s = 0; s < shafts.length; s++) {
    const shaft = shafts[s]
    const [ax, ay, az] = shaft.axis
    const { radius } = shaft
    let offset = 0
    if (radiusOfBall) {
      const x = body.center[0] - shaft.center[0]
      const y = body.center[1] - shaft.center[1]
      const z = body.center[2] - shaft.center[2]
      offset = x * ax + y * ay + z * az
      if (x * x + y * y + z * z - offset * offset >= (radius + radiusOfBall) ** 2) continue
      if (shaft.profile) {
        count = spherePatches(count, s, shaft, shaft.profile, body, dt, radiusOfBall, offset)
        continue
      }
    }
    for (const { surface, skin } of body.parts) {
      // Two springs in series: the wheel's rim and the piece's skin.
      const stiffness = (shaft.stiffness * skin.stiffness) / (shaft.stiffness + skin.stiffness)
      const defaultShare = stiffness / shaft.stiffness
      for (let index = 0; index < shaft.wheels.length; index++) {
        const wheel = shaft.wheels[index]
        const tread = shaft.treads?.[index]
        const width = tread?.width ?? shaft.width,
          r = tread?.radius ?? radius
        const rim =
          tread?.stiffness === undefined
            ? defaultShare
            : skin.stiffness / (tread.stiffness + skin.stiffness)
        if (radiusOfBall && Math.abs(wheel - offset) > radiusOfBall + r + width / 2) continue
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
          const u = wheel + f * width
          const cx = shaft.center[0] + ax * u,
            cy = shaft.center[1] + ay * u,
            cz = shaft.center[2] + az * u
          surface(cx, cy, cz, near)
          // Tread only presses radially. Judge the squeeze in the wheel's own
          // plane, and ignore a piece brushing the flat side of the wheel.
          const axial = near.x * ax + near.y * ay + near.z * az
          const facing = sqrt(Math.max(0, 1 - axial * axial))
          if (facing < 0.35) continue
          const squeeze = r - near.d / facing
          if (squeeze <= 0) continue
          const reach = r - squeeze * rim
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
        if (
          enter(
            count,
            s,
            shaft,
            body,
            skin,
            dt,
            hits,
            depth,
            along,
            px,
            py,
            pz,
            nx,
            ny,
            nz,
            r / radius,
            tread,
          )
        ) {
          if (tread) wheelOf[count] = index
          count++
        }
      }
    }
  }
  return count
}

// Project the sphere centre onto the axial section of the tread, including
// its two edges. Each physical band contributes one normal spring. Keep
// adjoining quadrature cells of a continuous drum out of the contact count.
function spherePatches(
  count: number,
  s: number,
  shaft: Shaft,
  { wheels, width, crown = 0, treads, firstStrip }: NonNullable<Shaft['profile']>,
  body: Pressed,
  dt: number,
  radius: number,
  offset: number,
) {
  const [ax, ay, az] = shaft.axis
  const x = body.center[0] - shaft.center[0] - ax * offset
  const y = body.center[1] - shaft.center[1] - ay * offset
  const z = body.center[2] - shaft.center[2] - az * offset
  const d = sqrt(x * x + y * y + z * z)
  if (d < 1e-9) return count
  const { skin } = body.parts[0]
  for (let band = 0; band < wheels.length; band++) {
    const wheel = wheels[band]
    const tread = treads?.[band]
    const half = (tread?.width ?? width) / 2
    const slope = (tread?.crown ?? crown) / half
    const crest = tread?.radius ?? shaft.radius
    const radialGap = d - crest
    const off = offset - wheel
    if (Math.abs(off) >= half + radius) continue
    const u = Math.min(half, Math.max(0, (Math.abs(off) - slope * radialGap) / (1 + slope * slope)))
    const along = wheel + u * Math.sign(off)
    const axial = off - u * Math.sign(off)
    const radial = radialGap + slope * u
    // The flat side of a wheel is not a powered tread. A rigid hub or
    // spacer can still meet the ball there through the fixture solids.
    if (radial < 0 && Math.abs(off) > half) continue
    const gap = axial === 0 ? radial : sqrt(axial * axial + radial * radial)
    if (gap >= radius) continue
    const away = axial === 0 ? 1 : radial / gap
    if (away < 0.35) continue
    const side = axial === 0 ? 0 : axial / gap
    const nx = (-away * x) / d - side * ax,
      ny = (-away * y) / d - side * ay,
      nz = (-away * z) / d - side * az
    const depth = radius - gap
    const stiffness = tread?.stiffness ?? shaft.stiffness
    const reach = radius - (depth * stiffness) / (stiffness + skin.stiffness)
    const weight = depth * samples.length
    if (
      enter(
        count,
        s,
        shaft,
        body,
        skin,
        dt,
        samples.length,
        weight,
        along * weight,
        (body.center[0] + nx * reach) * weight,
        (body.center[1] + ny * reach) * weight,
        (body.center[2] + nz * reach) * weight,
        nx * weight,
        ny * weight,
        nz * weight,
        crest / shaft.radius - (slope * u) / shaft.radius,
        tread,
      )
    ) {
      // Pressure reporting looks up each band's skin in the sampled
      // shaft. A sphere loads the whole band once, even on a long tube.
      wheelOf[count++] = firstStrip?.[band] ?? band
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
  radiusRatio = 1,
  tread?: WheelTread,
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
  // Samples on opposite faces of a corner can cancel radially, even though
  // each passed the sidewall check. There is then no direction for the tread.
  const radial = 1 - axial * axial
  if (radial < 1e-12) return false
  const facing = sqrt(radial)
  const ox = -(nx - axial * ax) / facing,
    oy = -(ny - axial * ay) / facing,
    oz = -(nz - axial * az) / facing
  const vx = shaft.velocity[0] + shaft.axisVelocity[0] * along,
    vy = shaft.velocity[1] + shaft.axisVelocity[1] * along,
    vz = shaft.velocity[2] + shaft.axisVelocity[2] * along
  patches[i + 6] = vx
  patches[i + 7] = vy
  patches[i + 8] = vz
  // The shaft speed is specified at the crest. Use the same radius ratio
  // for local surface speed and for the torque returned by friction.
  patches[i + 19] = (ay * oz - az * oy) * radiusRatio
  patches[i + 20] = (az * ox - ax * oz) * radiusRatio
  patches[i + 21] = (ax * oy - ay * ox) * radiusRatio
  const angle = tread?.tractionAngle
  if (angle !== undefined) {
    // Project the axle into the contact plane before rotating it.
    // The tread velocity is at the local radius, but this is a unit vector.
    const u = cos(angle) / facing,
      v = sin(angle) / radiusRatio
    tractionAxes[count] = [
      (ax - axial * nx) * u + patches[i + 19] * v,
      (ay - axial * ny) * u + patches[i + 20] * v,
      (az - axial * nz) * u + patches[i + 21] * v,
    ]
  } else if (count < tractionAxes.length) tractionAxes[count] = undefined
  patches[i + 9] = vx * nx + vy * ny + vz * nz
  const tire = tread?.stiffness ?? shaft.stiffness
  const stiffness = (tire * skin.stiffness) / (tire + skin.stiffness)
  const mean = depth / hits
  const share = (stiffness * hits) / samples.length
  patches[i + 10] = dt * share * mean * rise(mean, skin.firm)
  patches[i + 11] = dt * share * (skin.relaxation + dt * (1 + 3 * (mean / skin.firm) ** 2))
  if (body.midpointRadius) {
    // Geometry is at the free half-step. Linearize the spring about
    // d_free + dt/4 (closing_end - closing_start), damping at mid-speed.
    const [vx, vy, vz] = body.velocity
    const [sx, sy, sz] = body.spin
    const rx = patches[i],
      ry = patches[i + 1],
      rz = patches[i + 2]
    const closing =
      (vx + sy * rz - sz * ry) * nx +
      (vy + sz * rx - sx * rz) * ny +
      (vz + sx * ry - sy * rx) * nz -
      patches[i + 9]
    const slope = dt * 0.25 * (1 + 3 * (mean / skin.firm) ** 2)
    patches[i + 10] += dt * share * (0.5 * skin.relaxation - slope) * closing
    patches[i + 11] = dt * share * (0.5 * skin.relaxation + slope)
  }
  patches[i + 12] =
    tread?.friction === undefined ? shaft.friction : tread.friction * (shaft.treadGrip ?? 1)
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
  count = 0,
) {
  wheelOf.length = count
  if (sums.length < 9 * parts.length) sums = new Float64Array(9 * parts.length)
  for (let s = 0; s < shafts.length; s++) {
    const shaft = shafts[s]
    const [ax, ay, az] = shaft.axis
    for (let index = 0; index < shaft.wheels.length; index++) {
      const tread = shaft.treads?.[index]
      const { radius, width } = tread ?? shaft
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
        const reach = radius - (squeeze * k) / ((tread?.stiffness ?? shaft.stiffness) + k)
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
        if (
          enter(
            count,
            s,
            shaft,
            body(p),
            skin,
            dt,
            hits,
            depth,
            along,
            px,
            py,
            pz,
            nx,
            ny,
            nz,
            radius / shaft.radius,
            tread,
          )
        ) {
          patches[count++ * size + 22] = p
          wheelOf.push(index)
        }
      }
    }
  }
  return count
}

// Normal reactions from surfaces touching the piece.
export function addSupports(supports: readonly Support[], body: Pressed, count: number) {
  for (const { at, normal, friction, velocity, rollingMass, solid = 0 } of supports) {
    room(count + 1)
    if (count < tractionAxes.length) tractionAxes[count] = undefined
    const i = count++ * size
    patches.fill(0, i, i + size)
    for (let k = 0; k < 3; k++) {
      patches[i + k] = at[k] - body.center[k]
      patches[i + 3 + k] = normal[k]
      patches[i + 6 + k] = velocity[k]
    }
    patches[i + 9] = velocity[0] * normal[0] + velocity[1] * normal[1] + velocity[2] * normal[2]
    // A loose ball recoils. With zero preload, give = m yields the
    // two-body normal impulse closing / (inverse + 1/m).
    patches[i + 11] = rollingMass ?? Infinity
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
  braces.forEach(({ force, stiffness, relaxation = 0.01 }, n) => {
    const i = (first + n) * size
    patches[i + 10] = dt * force
    patches[i + 11] = dt * stiffness * (relaxation + dt)
  })
  return count
}

type Motion = { velocity: Vec3; spin: Vec3 }
// Sequential impulses over every patch. The springs are solved together with
// the body's own motion, so stiff wheels on a 70 g piece stay stable.
function rows(
  first: number,
  count: number,
  body: Pressed,
  start: Vec3,
  braces?: readonly Brace[],
  wheels = 0,
) {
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
  for (let n = first; n < count; n++) patches.fill(0, n * size + 14, n * size + 18)
  // An enclosed ball can start with large balancing pressures.
  // Start from their common result, without a first-face impulse bias.
  if (braces)
    for (let b = 0; b < braces.length; b++) {
      if (!braces[b].preload) continue
      const i = (b + wheels) * size
      const j = patches[i + 10]
      patches[i + 14] = j
      kick(
        patches[i],
        patches[i + 1],
        patches[i + 2],
        -j * patches[i + 3],
        -j * patches[i + 4],
        -j * patches[i + 5],
      )
    }
  let mounts: (ReturnType<typeof bearingContact> | undefined)[] | undefined
  function prepare(shafts: readonly Shaft[], states: BearingStates, dt: number) {
    // Free sphere microsteps have their own pressure integration. The
    // structural step spans the entire transit, so its preload is due once.
    if (body.midpointRadius) return
    for (let n = first; n < count; n++) {
      const bearings = shafts[owners[n]]?.bearings
      if (!bearings?.length) continue
      const i = n * size
      const point = add(body.center, [patches[i], patches[i + 1], patches[i + 2]])
      mounts ??= []
      mounts[n - first] = bearingContact(bearings, states, point, dt)
    }
  }
  function advance(linked?: LinkedTreads) {
    for (let n = first; n < count; n++) {
      const i = n * size
      const rx = patches[i],
        ry = patches[i + 1],
        rz = patches[i + 2]
      const nx = patches[i + 3],
        ny = patches[i + 4],
        nz = patches[i + 5]
      const mount = mounts?.[n - first]
      const recoil = mount?.velocity()
      // Solve the linearized spring and damper, pushing into the piece only.
      const closing =
        (vx + sy * rz - sz * ry) * nx +
        (vy + sz * rx - sx * rz) * ny +
        (vz + sx * ry - sy * rx) * nz -
        patches[i + 9] -
        (recoil ? recoil[0] * nx + recoil[1] * ny + recoil[2] * nz : 0)
      const give = patches[i + 11],
        inverse = patches[i + 13] + (mount?.inverse(nx, ny, nz) ?? 0),
        old = patches[i + 14]
      const free = closing + old * inverse
      const load = Math.max(
        0,
        give === Infinity ? free / inverse : (patches[i + 10] + give * free) / (1 + give * inverse),
      )
      patches[i + 14] = load
      const d = old - load
      kick(rx, ry, rz, d * nx, d * ny, d * nz)
      if (mount && d) mount.push(-d * nx, -d * ny, -d * nz)
      // Drag the surface toward the tread until the rubber slips.
      const shaft = owners[n]
      const axle = linked?.axles[shaft]
      const run = shaft < 0 ? 0 : axle ? axle.lever * axle.motor.speed : treads[shaft]
      const ex = patches[i + 19],
        ey = patches[i + 20],
        ez = patches[i + 21]
      let ux = patches[i + 6] + run * ex - (vx + sy * rz - sz * ry),
        uy = patches[i + 7] + run * ey - (vy + sz * rx - sx * rz),
        uz = patches[i + 8] + run * ez - (vz + sx * ry - sy * rx)
      if (mount) {
        const [mx, my, mz] = mount.velocity()
        ux += mx
        uy += my
        uz += mz
      }
      const off = ux * nx + uy * ny + uz * nz
      ux -= off * nx
      uy -= off * ny
      uz -= off * nz
      const axis = tractionAxes[n]
      if (axis) {
        const speed = ux * axis[0] + uy * axis[1] + uz * axis[2]
        ux = speed * axis[0]
        uy = speed * axis[1]
        uz = speed * axis[2]
      }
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
          (along * along) / (axle?.mass ?? treadMass) +
          (mount?.inverse(ux / slip, uy / slip, uz / slip) ?? 0) +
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
      if (shaft >= 0) {
        const drag = (fx - px) * ex + (fy - py) * ey + (fz - pz) * ez
        if (axle) dragAxle(axle, drag)
        else treads[shaft] -= drag / treadMass
      }
      kick(rx, ry, rz, fx - px, fy - py, fz - pz)
      if (mount) mount.push(px - fx, py - fy, pz - fz)
    }
  }
  return { advance, prepare, read: (): Motion => ({ velocity: [vx, vy, vz], spin: [sx, sy, sz] }) }
}

// A motor has one torque budget, even if different tires on the same shaft
// are pressing several pieces. Visit all their patches between motor passes.
function drive(
  shafts: readonly Shaft[],
  dt: number,
  passes: number,
  blocks: ReturnType<typeof rows>[],
  sweep?: LinkedTreads,
) {
  if (shafts.length > treads.length) {
    treads = new Float64Array(2 * shafts.length)
    motors = new Float64Array(2 * shafts.length)
  }
  shafts.forEach((shaft, k) => {
    treads[k] = shaft.speed
    motors[k] = 0
  })
  if (shafts.some((s) => s.bearings?.length)) {
    const states: BearingStates = new Map()
    for (const block of blocks) block.prepare(shafts, states, dt)
  }
  sweep?.reloadSpeeds()
  const linked = sweep ?? (shafts.some((s) => s.coupling) ? new LinkedTreads(shafts) : undefined)
  for (let pass = 0; pass < passes; pass++) {
    // Each motor pulls its tread back to speed until it stalls.
    linked?.drive(dt, pass === 0)
    for (let k = 0; k < shafts.length; k++) {
      if (shafts[k].coupling) continue
      const most = shafts[k].pull * dt
      const push = motors[k] + treadMass * (shafts[k].target - treads[k])
      const now = Math.max(-most, Math.min(most, push))
      treads[k] += (now - motors[k]) / treadMass
      motors[k] = now
    }
    for (let i = 0; i < blocks.length; i++) blocks[i].advance(linked)
  }
  linked?.write(treads)
}

function solve(
  count: number,
  shafts: readonly Shaft[],
  body: Pressed,
  start: Vec3,
  dt: number,
  passes: number,
  braces?: readonly Brace[],
  wheels = 0,
): Motion {
  const block = rows(0, count, body, start, braces, wheels)
  drive(shafts, dt, passes, [block])
  return block.read()
}

function measure(
  count: number,
  shafts: readonly Shaft[],
  dt: number,
  first = 0,
  batch?: number[],
): Press {
  const impulse = [0, 0, 0],
    twist = [0, 0, 0]
  let force = 0,
    traction = 0,
    torsion = 0
  const loads = new Array<number>(shafts.length)
  const speeds = new Array<number>(shafts.length)
  for (let k = 0; k < shafts.length; k++) {
    loads[k] = 0
    speeds[k] = treads[k]
  }
  for (let n = first; n < count; n++) {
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
  }
  // A shaft holds no more than its motor does, however hard it is squeezed.
  const shares = batch ?? availablePull(shafts, count, dt, first)
  const drag = (n: number) => {
    const s = owners[n]
    const friction = (patches[n * size + 14] / dt) * patches[n * size + 12]
    return s < 0 ? friction : friction * shares[s]
  }
  const middle = [0, 0, 0]
  for (let n = first; n < count; n++) {
    const share = drag(n)
    traction += share
    for (let k = 0; k < 3; k++) middle[k] += share * patches[n * size + k]
  }
  for (let n = first; n < count && traction; n++) {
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
    speeds,
  }
}

/** One short step on spheres without backing. All share the motor solve.
 * Speeds carry into the next slice even when a ball leaves partway through.
 * A shared transmission belongs to one sweep of these exact shafts and commands. */
export function pressBalls(
  shafts: Shaft[],
  balls: readonly { body: Pressed; react?: TreadReaction }[],
  dt: number,
  gravity: number,
  sweep?: LinkedTreads,
) {
  let count = 0
  const blocks = balls.map(({ body }) => {
    const first = count
    count = findPatches(shafts, body, dt, first)
    const [x, y, z] = body.velocity
    return { first, count, ...rows(first, count, body, [x, y - gravity * dt, z]) }
  })
  drive(shafts, dt, count ? 16 : 1, blocks, sweep)
  shafts.forEach((s, k) => (s.speed = treads[k]))
  const batch = count ? availablePull(shafts, count, dt) : undefined
  return blocks.map(({ first, count, read }, i) => {
    const { body, react } = balls[i]
    if (react)
      for (let n = first; n < count; n++)
        reportReaction(n, body.center, patches[n * size + 14], react)
    return {
      ...read(),
      press: count > first ? measure(count, shafts, dt, first, batch) : undefined,
    }
  })
}

// Divide the available motor torque once over every loaded tread, even
// across bodies. Braces and passive backing draw no torque from a shaft.
function availablePull(shafts: readonly Shaft[], count: number, dt: number, first = 0) {
  const grips = shafts.map(() => 0)
  for (let n = first; n < count; n++)
    if (owners[n] >= 0) grips[owners[n]] += (patches[n * size + 14] / dt) * patches[n * size + 12]
  return tractionShares(shafts, grips)
}

// What the wheels alone can hold each part of a piece that bends with. The rigid
// solver has the friction of the surfaces already.
function sharesOf(count: number, shafts: readonly Shaft[], dt: number, parts: number) {
  const shares = availablePull(shafts, count, dt)
  const found: Share[] = []
  for (let solid = 0; solid < parts; solid++) {
    const mine: { drag: number; at: Vec3 }[] = []
    const loads = shafts.map(() => 0)
    for (let n = 0; n < count; n++) {
      const i = n * size,
        s = owners[n]
      if (s < 0 || patches[i + 22] !== solid) continue
      const load = patches[i + 14] / dt
      const slip = shares[s]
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

export type PressLoad = {
  body: Pressed
  braces: readonly Brace[]
  supports: readonly Support[]
  supportContact?: 'tread' | 'shaft'
  react?: TreadReaction
}

/** One tick of motor effort, shared by all the pieces on a feeder.
 * Contact rows use disjoint ranges in the same scratch buffer. Only
 * the wheel and brace loads go back to Rapier. The other rows estimate
 * support while the tread is pressing, without charging it twice.
 * A local integration can advance its private bodies and shafts through
 * this slice. No predicted backing impulse goes into the returned Press. */
export function pressTogether(
  shafts: readonly Shaft[],
  loads: readonly PressLoad[],
  dt: number,
  gravity: number,
  advance = false,
): (Press | undefined)[] {
  let count = 0
  let passes = 16
  const groups = loads.map(({ body, braces, supports, supportContact }) => {
    const first = count
    const wheels = findPatches(shafts, body, dt, first)
    const ours = addBraces(braces, body, wheels, dt)
    // A shaft can span a gap between treads. Without a wheel patch,
    // leave the hard reactions to the rigid solver.
    const backed = advance || (ours > first && (wheels > first || supportContact === 'shaft'))
    count = backed ? addSupports(supports, body, ours) : ours
    if (braces.some((b) => b.preload)) passes = 48
    const mobile = count > ours && supports.some((s) => s.rollingMass !== undefined || s.mobile)
    const [x, y, z] = body.velocity
    const start: Vec3 = [x, y - gravity * dt, z]
    return { first, wheels, ours, end: count, start, mobile }
  })
  if (!count && !advance) return loads.map(() => undefined)
  function solveGroup() {
    const blocks = groups.map(({ first, end, start, wheels }, i) =>
      rows(first, end, loads[i].body, start, loads[i].braces, wheels),
    )
    drive(shafts, dt, count ? passes : 1, blocks)
    return blocks
  }
  let blocks = solveGroup()
  function measureGroups() {
    const batch = availablePull(shafts, count, dt)
    return groups.map(({ first, ours }) =>
      ours === first ? undefined : measure(ours, shafts, dt, first, batch),
    )
  }
  let found = measureGroups()
  // If the extra backing reaction would span a firm dent this tick, a
  // moving link or loose pile isn't a dependable support. Re-solve without
  // that support, including the other balls that feel the changed motor.
  let retry = false
  groups.forEach((group, i) => {
    const press = found[i]
    if (!group.mobile || !press) return
    const { body } = loads[i]
    const free = add(group.start, press.impulse, body.inverseMass)
    const reaction = add(blocks[i].read().velocity, free, -1)
    if (dt * length(...reaction) > body.parts[0].skin.firm) {
      group.end = group.ours
      retry = true
    }
  })
  if (retry) {
    blocks = solveGroup()
    found = measureGroups()
  }
  if (advance) {
    shafts.forEach((shaft, i) => (shaft.speed = treads[i]))
    blocks.forEach((block, i) => Object.assign(loads[i].body, block.read()))
  }
  return found.map((press, i) => {
    if (!press || press.force < 1e-9) return
    const { body, react } = loads[i]
    const { first, wheels, ours } = groups[i]
    if (react)
      for (let n = first; n < ours; n++)
        // A brace is an extra material spring. Encode brace i as -1-i.
        reportReaction(
          n,
          body.center,
          patches[n * size + 14],
          react,
          n < wheels ? owners[n] : wheels - n - 1,
        )
    return press
  })
}

export function press(
  shafts: readonly Shaft[],
  braces: readonly Brace[],
  supports: readonly Support[],
  body: Pressed,
  dt: number,
  gravity: number,
  supportContact: 'tread' | 'shaft' = 'tread',
  react?: TreadReaction,
): Press | undefined {
  return pressTogether(shafts, [{ body, braces, supports, supportContact, react }], dt, gravity)[0]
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
      // A nearby face can only react once the settling piece reaches it.
      const touching = s.gap === undefined ? inward > -0.001 : inward >= s.gap
      return touching ? [{ ...s, at: point, velocity: [0, 0, 0] }] : []
    })
    const count = addSupports(near, body, wheels)
    const { velocity: v } = motion
    // A ring held by its edge hangs far out from the wheels, which takes many more
    // passes to balance.
    const passes = body.joined ? 120 : 16
    motion = solve(count, still, body, [v[0], v[1] - gravity * dt, v[2]], dt, passes)
    // Do not erase a backdriven train's momentum while testing a static grip.
    for (let i = 0; i < still.length; i++) if (still[i].coupling) still[i].speed = treads[i]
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
      ...(shafts[owners[n]].treads && { wheel: wheelOf[n] }),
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
