import { cubeContact } from './cubeContact'
import { GRID, HIGH_X } from './fieldLayout'
import { clamp, cubeExtent, grip, RAD, smooth } from './kinematics'
import { draw } from './variation'

const half = grip('cube')
const quarterTurn = Math.PI / 2
const farEdge = -6.8812
const corner = { x: -10.234, z: 3.9856 }

// Keep the grid and its 4 mm tray behind the release. In the solver's
// vertical plane, travel down the bare carpet is along local -x.
const carpet = { row: 2, goalX: GRID + 0.154, goalY: 0.004, rest: 0, x: 0 }
const reference = cubeContact({
  ...carpet,
  y: 2.3,
  vx: -6.09,
  vy: 2,
  roll: 0.45 - 2 * Math.PI,
  omega: 6.5,
})

type Flight = ReturnType<typeof cubeContact>

// The carpet is isotropic. Rotate the entire solved path, including each
// bounce and skid, so lateral velocity loses energy with forward velocity.
function project(flight: Flight, x0: number, z0: number, aimZ: number) {
  const { duration } = flight
  const end = flight.at(duration)
  const side = (aimZ - z0) / -end.x
  const forward = Math.sqrt(1 - side * side)
  const heading = Math.asin(side)
  const landing = { x: x0 - forward * end.x, z: z0 - side * end.x }
  // Any face can be the pickup face. Relabel it for the whole trace so a
  // multi-turn tumble never needs an angle wrap at pickup.
  const face = Math.round(end.roll / quarterTurn) * quarterTurn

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
    // Square the yaw gradually after contact. Fade out only the solver's
    // residual compression and tilt over its final 20 quiet steps.
    const align = smooth(clamp((seconds - impact) / (duration - impact), 0, 1))
    const quiet =
      flight === reference
        ? Number(seconds >= duration)
        : smooth(clamp(1 + (seconds - duration) / 0.02, 0, 1))
    const roll = p.roll - face - quiet * (end.roll - face)
    const height = Math.max((p.y - half) * (1 - quiet), cubeExtent(roll / RAD) - half)
    return {
      cargo: [x0 - forward * p.x, height, z0 - side * p.x],
      roll,
      cargoYaw: Math.PI + heading * (1 - align),
    }
  }
  return Object.freeze({ landing: Object.freeze(landing), duration, impact, at })
}

export const cubeThrow = project(reference, HIGH_X, 4.48, 4.48)
export const cubeLanding = cubeThrow.landing

function insideLane(toss: typeof cubeThrow) {
  // A bouncing cube can rock past its eventual resting point.
  for (let ms = Math.round(toss.impact * 1000); ms <= toss.duration * 1000; ms++) {
    const { cargo, cargoYaw, roll } = toss.at(ms / 1000)
    const reach = cubeExtent(roll / RAD) + half * Math.abs(Math.sin(cargoYaw))
    if (cargo[0] + reach >= farEdge || (cargo[0] > corner.x && cargo[2] < corner.z)) return false
  }
  return true
}

function simulate(seed: number) {
  let channel = 100
  const range = (low: number, high: number) => low + (high - low) * draw(seed, channel++)
  const aimZ = range(4.04, 4.78)
  const x0 = HIGH_X + range(-0.16, 0.14)
  // Sight along the line through the inside corner to the far edge.
  // A release to the right of that line also clears it on a shorter toss.
  const approach = (corner.x - x0) / (farEdge - half - corner.x)
  const z0 = range(corner.z - approach * (aimZ - corner.z), 4.98)
  const shortest = Math.hypot(-9.1 - x0, aimZ - z0)
  const longest = Math.hypot(farEdge - half - x0, aimZ - z0)
  for (let attempt = 0; attempt < 16; attempt++) {
    const y = range(2.16, 2.56)
    const vy = range(0.2, 4.3)
    // Estimate first contact only to choose a useful speed range. The
    // actual carry, rebound and runout all come from the impulse solver.
    const airtime = (vy + Math.sqrt(vy * vy + 2 * 9.80665 * (y - half))) / 9.80665
    const vx = -range(Math.max(2.7, 2.95 / airtime), Math.min(7.2, 5.95 / airtime))
    const flight = cubeContact(
      {
        ...carpet,
        y,
        vx,
        vy,
        roll: range(-quarterTurn / 2, quarterTurn / 2),
        omega: range(-7, 15),
      },
      4,
    )
    const end = flight.at(flight.duration)
    if (end.vx || end.vy || end.omega || Math.abs(end.y - half) > 0.0001) continue
    if (-end.x < shortest || -end.x > longest) continue
    const toss = project(flight, x0, z0, aimZ)
    if (insideLane(toss)) return toss
  }
  // Bound cold planning work even for an unlucky sequence of releases.
  return project(reference, Math.min(x0, HIGH_X), z0, aimZ)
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
