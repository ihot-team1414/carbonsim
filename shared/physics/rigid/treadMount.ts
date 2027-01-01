// Small-signal motion of a roller support during one contact solve.
// A solve can be retried without loading a physical spring twice. The
// world commits only the final patch wrenches through LinkSprings.impulse.
import { add, dot, type Vec3 } from './math'
import { type Spring, weight } from './spring'

export type Bearing = {
  spring: Spring
  position: Vec3
  velocity: Vec3
  bias: Vec3
  /** Map a force at a field point into these spring coordinates. */
  project: (at: Vec3, force: Vec3) => Vec3
}

const axes: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

// The mount has swept to its current pose before the tread solver runs.
// Forecast its velocity change from the net load at this end of the step.
// Include the restoring force or a steady squeeze would move the mount
// again every tick. The home and travel stops bound the forecast as well.
function coordinate({ spring, position, velocity, bias }: Bearing, dt: number) {
  const mobility = spring.mobility(dt)
  const free = spring.momentum(position, velocity, bias, dt)
  const change = (p: Vec3) => {
    const speed = weight(p, mobility)
    const predicted = add(position, speed, dt)
    const end = spring.stop(predicted, speed)
    // At a stop the final velocity may be zero. The shaft still sweeps
    // the distance to the stop, which is what the contact can feel.
    const sweep =
      end.position === predicted ? speed : weight(add(end.position, position, -1), 1 / dt)
    return add(sweep, velocity, -1)
  }
  return { mobility, speed: change(free), momentum: free, change }
}
export type BearingStates = Map<Bearing, ReturnType<typeof coordinate>>

/** Contact points sharing a mount also share its accumulated momentum.
 * The same Jacobian and its transpose map forces in and speeds out. */
export function bearingContact(
  bearings: readonly Bearing[],
  states: BearingStates,
  at: Vec3,
  dt: number,
) {
  const rows = bearings.map((b) => {
    let state = states.get(b)
    if (!state) states.set(b, (state = coordinate(b, dt)))
    const [x, y, z] = axes.map((axis) => b.project(at, axis))
    const project = (a: number, b: number, c: number): Vec3 => [
      a * x[0] + b * y[0] + c * z[0],
      a * x[1] + b * y[1] + c * z[1],
      a * x[2] + b * y[2] + c * z[2],
    ]
    return { state, x, y, z, project }
  })
  return {
    velocity(): Vec3 {
      let vx = 0,
        vy = 0,
        vz = 0
      for (const { state, x, y, z } of rows) {
        vx += dot(state.speed, x)
        vy += dot(state.speed, y)
        vz += dot(state.speed, z)
      }
      return [vx, vy, vz]
    },
    inverse(x: number, y: number, z: number) {
      let result = 0
      for (const { state, project } of rows) {
        const u = project(x, y, z)
        result += dot(u, weight(u, state.mobility))
      }
      return result
    },
    push(x: number, y: number, z: number) {
      for (const { state, project } of rows) {
        state.momentum = add(state.momentum, project(x, y, z))
        state.speed = state.change(state.momentum)
      }
    },
  }
}
