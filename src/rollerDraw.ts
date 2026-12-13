import { clamp, smooth, type Piece } from './kinematics'
import { CUBE_ENTRY, CUBE_STOP, cubeCompression } from './intake'

const { abs, min, max, sqrt } = Math
const gravity = 9.80665
type Draw = { lift: number; centered: number; force: number }
type Patch = { gap: number; dent: number; overlap: number }

// Integrate the motor's smooth speed ramps. Wheel travel includes slip,
// even when a roller spins free, and starts before the first contact.
export function rollerTravel(piece: Piece, seconds: number, time: number) {
  if (seconds <= 0 || time <= 0) return 0
  const speed = piece === 'cone' ? 2.1 : 2.05
  const ramp = min(0.045, seconds / 4)
  function run(t: number) {
    const u = t / ramp
    return ramp * u ** 3 * (1 - u / 2)
  }
  if (time < ramp) return speed * run(time)
  if (time > seconds - ramp) return speed * (seconds - ramp - run(max(0, seconds - time)))
  return speed * (time - ramp / 2)
}

// Integrate in field coordinates. The support takes the weight until
// rubber traction is sufficient to lift the piece. The pocket is a
// unilateral backstop that can keep moving independently of the load.
export function rollerDraw(
  piece: Piece,
  seconds: number,
  mass: number,
  error: number,
  patch: (time: number, state: Draw) => Patch,
  { vertical = true, traction = 1, initialSpeed = 0, support = 0, lead = 0 } = {},
) {
  const n = max(1, Math.ceil(seconds * 500)),
    dt = seconds / n
  const samples: Draw[] = [{ lift: 0, centered: 0, force: 0 }]
  let lift = 0,
    speed = initialSpeed,
    slip = 0,
    remaining = error,
    load = 0
  let previous = patch(0, samples[0]).gap
  let travel = rollerTravel(piece, seconds + lead, lead)
  for (let i = 1; i <= n; i++) {
    const { gap, dent, overlap } = patch(i * dt, samples[i - 1])
    const wristSpeed = (gap - previous) / dt
    const next = rollerTravel(piece, seconds + lead, lead + i * dt)
    const surface = (next - travel) / dt
    travel = next
    // Effective stiffnesses include tire and shell compliance. Reserve
    // the gravity load before using the tread or the guides to center.
    load = traction * max(0, dent) * (piece === 'cone' ? 2300 : 450) * overlap
    const acceleration = max(0, load / mass - gravity)
    const target = min(surface, sqrt(2 * acceleration * remaining))
    slip += clamp(target - slip, -acceleration * dt, acceleration * dt)
    remaining = max(0, remaining - slip * dt)
    let force = 0
    if (vertical) {
      // Gravity assists braking on the way up. A bouncing cube can
      // meet the rollers above the seat, in which case keep its height
      // and velocity until the pocket takes up the slack.
      const delta = previous - lift
      const brake = delta >= 0 ? load / mass + gravity : acceleration
      const goal = wristSpeed + Math.sign(delta) * min(surface, sqrt(2 * brake * abs(delta)))
      force = clamp(mass * (gravity + (goal - speed) / dt), -load, load)
      speed += (force / mass - gravity) * dt
      lift += speed * dt
      if (lift < support) {
        lift = support
        speed = max(0, speed)
      }
      if ((delta >= 0 && lift > gap) || (delta < 0 && lift < gap)) {
        lift = gap
        speed = wristSpeed
      }
    }
    previous = gap
    samples.push({ lift, centered: error ? 1 - remaining / error : 1, force })
  }
  function at(time: number) {
    const f = clamp(time / dt, 0, n),
      i = min(n - 1, Math.floor(f)),
      u = f - i
    const a = samples[i],
      b = samples[i + 1]
    return {
      lift: a.lift + (b.lift - a.lift) * u,
      centered: a.centered + (b.centered - a.centered) * u,
      force: a.force + (b.force - a.force) * u,
    }
  }
  return {
    at,
    seated: load > mass * gravity && remaining < 1e-6 && (!vertical || abs(previous - lift) < 1e-6),
  }
}

// Standalone exercise with a centered, stationary cube. The planner feeds
// the same integrator the measured wrist and game piece at each time step.
export function cubePickup(seconds: number, mass: number, traction = 1) {
  const draw = rollerDraw(
    'cube',
    seconds,
    mass,
    0,
    (t, { lift }) => {
      const gap = CUBE_ENTRY + (CUBE_STOP - CUBE_ENTRY) * smooth(t / seconds)
      return { gap, dent: cubeCompression(gap - lift), overlap: 1 }
    },
    { traction },
  )
  return (t: number) => ({ ...draw.at(t), travel: rollerTravel('cube', seconds, t) })
}
