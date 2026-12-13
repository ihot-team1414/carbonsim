import { Euler, Quaternion, Vector3 } from 'three'
import { cubeContact } from './cubeContact'
import { cubeTumble, reach, support } from './cubeTumble'
import { FIELD_MAX_Z, GRID, HIGH_X, LOW_X } from './fieldLayout'
import { clamp, cubeExtent, grip, RAD, smooth, type PrintFrame } from './kinematics'
import { draw } from './variation'

const half = grip('cube')
const quarter = Math.PI / 2
const farEdge = -6.8812
const corner = { x: -10.234, z: 3.9856 }

function tuple(q: Quaternion): [number, number, number, number] {
  return [q.x, q.y, q.z, q.w]
}

// The local roller axes label the nearest flat side as the grip face.
// Undo both relabelings for the print so a redirection or a top-up
// landing cannot teleport the logo onto a different side of the cube.
function printFrame(face = new Quaternion()) {
  const inverse = face.clone().invert()
  return (offset: number): PrintFrame => {
    const turn = new Quaternion(0, Math.sin(offset / 2), 0, Math.cos(offset / 2))
    return Object.freeze(tuple(turn.multiply(inverse)))
  }
}

// Preserve the original planar seed-zero experiment and its exact timing.
function calibration() {
  const flight = cubeContact({
    row: 2,
    goalX: GRID + 0.154,
    goalY: 0.004,
    rest: 0,
    x: 0,
    y: 2.3,
    vx: -6.09,
    vy: 2,
    roll: 0.45 - 2 * Math.PI,
    omega: 6.5,
  })
  const { duration } = flight
  const end = flight.at(duration)
  const landing: Readonly<{ x: number; z: number }> = Object.freeze({ x: HIGH_X - end.x, z: 4.48 })
  const face = Math.round(end.roll / quarter) * quarter
  let impact = Infinity
  for (let ms = 1; ms <= duration * 1000; ms++) {
    const { y, roll } = flight.at(ms / 1000)
    if (y <= cubeExtent(roll / RAD)) {
      impact = ms / 1000
      break
    }
  }

  function at(seconds: number) {
    const p = flight.at(seconds)
    const roll = seconds >= duration ? 0 : p.roll - face
    const height = seconds >= duration ? 0 : Math.max(p.y, cubeExtent(roll / RAD)) - half
    return {
      cargo: [HIGH_X - p.x, height, landing.z],
      roll,
      bank: 0,
      cargoYaw: Math.PI,
      quaternion: tuple(new Quaternion().setFromEuler(new Euler(0, -Math.PI, roll, 'YZX'))),
    }
  }
  return Object.freeze({ landing, duration, impact, at, printFrame: printFrame() })
}
export const cubeThrow = calibration()
export const cubeLanding = cubeThrow.landing

// Choose one of the 24 proper rotations of a cube for the entire replay.
// Maximize |dot(q, [0,-1,0,0])| to label the upper face and the pickup face
// closest to yaw π. This never changes the actual world-space heading.
const symmetries: Quaternion[] = []
for (const [x, z] of [
  [0, 0],
  [2, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
])
  for (let i = 0; i < 4; i++)
    symmetries.push(
      new Quaternion().setFromEuler(new Euler(x * quarter, i * quarter, z * quarter, 'XZY')),
    )

function pickupFrame(q: Quaternion) {
  const adjusted = new Quaternion()
  let best = 0,
    face = symmetries[0]
  for (const candidate of symmetries) {
    adjusted.multiplyQuaternions(q, candidate)
    if (Math.abs(adjusted.y) > best) {
      best = Math.abs(adjusted.y)
      face = candidate
    }
  }
  if (adjusted.multiplyQuaternions(q, face).y > 0)
    face = new Quaternion(-face.x, -face.y, -face.z, -face.w)
  return face
}

type Tumble = NonNullable<ReturnType<typeof cubeTumble>>
function replay(flight: Tumble): typeof cubeThrow {
  const { duration, impact, quietStart } = flight
  const { p, q } = flight.frames.at(-1)!
  const landing = Object.freeze({ x: p.x, z: p.z })
  const face = pickupFrame(q)
  const rest = q.clone().multiply(face)
  rest.set(0, rest.y, 0, rest.w).normalize()
  const restYaw = 2 * Math.atan2(-rest.y, rest.w)

  function at(seconds: number) {
    if (seconds >= duration)
      return {
        cargo: [landing.x, 0, landing.z],
        roll: 0,
        bank: 0,
        cargoYaw: restYaw,
        quaternion: tuple(rest),
      }
    const { center, orientation } = flight.at(seconds)
    orientation.multiply(face)
    // Remove only sub-millimetre compression and residual rocking during
    // the final quiet steps. The face can settle at any compass heading.
    if (seconds > quietStart) {
      const u = smooth((seconds - quietStart) / (duration - quietStart))
      orientation.slerp(rest, u)
      center.y += (half - center.y) * u
    }
    const height = Math.max(center.y, support(orientation)) - half
    const side = Math.min(center.z, FIELD_MAX_Z - support(orientation, true))
    // THREE.Euler(bank, -cargoYaw, roll, 'YZX'). Use the continuous unit
    // quaternion for interpolation through the Euler singularities.
    const { x, y, z, w } = orientation
    return {
      cargo: [center.x, height, side],
      bank: Math.atan2(2 * (x * w - y * z), 1 - 2 * (x * x + z * z)),
      cargoYaw: Math.PI + Math.atan2(2 * (w * y - x * z), 2 * (y * y + z * z) - 1),
      roll: Math.asin(clamp(2 * (x * y + w * z), -1, 1)),
      quaternion: tuple(orientation),
    }
  }
  return Object.freeze({ landing, duration, impact, at, printFrame: printFrame(face) })
}

// Between impulses the horizontal path is a straight line. Check its end
// and the crossing of the inside corner, even on a ricochet. Reject early
// so planning never simulates all the remaining bounces of an errant toss.
function insideLane(prev: Vector3, p: Vector3) {
  if (p.x + reach >= farEdge || (p.x >= corner.x && p.z < corner.z)) return false
  if ((p.x - corner.x) * (prev.x - corner.x) >= 0) return true
  const u = (corner.x - prev.x) / (p.x - prev.x)
  return prev.z + u * (p.z - prev.z) >= corner.z
}

function simulate(seed: number) {
  let channel = 100
  const range = (low: number, high: number) => low + (high - low) * draw(seed, channel++)
  for (let attempt = 0; attempt < 20; attempt++) {
    // Free motion starts just clear of the single chute. Leave room for
    // every corner inside the 0.58 × 0.46 m opening above the 0.69 m lip.
    const p = new Vector3(LOW_X + range(-0.09, 0.09), range(0.88, 0.96), range(5.02, 5.08))
    const q = new Quaternion().setFromEuler(
      new Euler(range(-0.75, 0.75), range(-Math.PI, Math.PI), range(-0.75, 0.75), 'YZX'),
    )
    const spin = new Vector3(range(-8, 8), range(-11, 11), range(-15, 9))
    const vy = range(-0.6, 1.6)
    // Aim the first bounce only. Friction, corner strikes and the rail
    // determine the remaining travel, lateral drift and final orientation.
    const airtime = (vy + Math.sqrt(vy ** 2 + 2 * 9.80665 * (p.y - 0.155))) / 9.80665
    const aim = range(0, 1) < 0.36 ? range(4.82, 5.06) : range(4.1, 5.04)
    // Even a throw almost parallel to the rail must exit into the field.
    const v = new Vector3(range(1.1, 3.2) / airtime, vy, -Math.abs(aim - p.z) / airtime)
    const flight = cubeTumble({ p, q, v, spin, restitution: range(0.29, 0.46) }, insideLane)
    if (!flight) continue
    const end = flight.frames.at(-1)!.p
    if (end.x >= -9.65 && end.z >= 4.04 && end.z <= 5.08) return replay(flight)
  }
  // Bound cold planning even on an unlucky sequence of releases. This
  // conservative in-lane delivery still spins and bounces in three axes.
  return replay(
    cubeTumble({
      p: new Vector3(LOW_X + range(-0.09, 0.09), 0.92, range(5.02, 5.08)),
      q: new Quaternion().setFromEuler(new Euler(0.1, 0.4, 0.2, 'YZX')),
      v: new Vector3(3.7, 0.65, -0.9),
      spin: new Vector3(5, -4, -2),
      restitution: 0.39,
    })!,
  )
}

const cache = new Map<number, typeof cubeThrow>()
export function throwFor(seed = 0) {
  if (!seed) return cubeThrow
  const cached = cache.get(seed)
  if (cached) return cached
  const toss = simulate(seed)
  if (cache.size >= 8) cache.delete(cache.keys().next().value!)
  cache.set(seed, toss)
  return toss
}
