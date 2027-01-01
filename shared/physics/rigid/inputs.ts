// Commands can come from a live controller that reuses its buffers. Check them
// before mutating the world, and retain only the numbers the solver needs.
import { clamp, type Pose, type Quat, type Vec3 } from './math'
import type { Chassis, Mechanism } from './mechanism'
import type { Launch } from './types'

const finite = (v: number) => Number.isFinite(v) && Number.isFinite(Math.fround(v))

function numbers(name: string, values: readonly number[], size: number) {
  if (values?.length !== size) throw new RangeError(`Expected ${size} ${name} values`)
  for (let i = 0; i < size; i++)
    if (!finite(values[i])) throw new RangeError(`${name}[${i}] must be finite`)
}

export function chassisOf({ x, z, yaw, y, pitch, roll, firm }: Chassis): Chassis {
  if (
    !finite(x) ||
    !finite(z) ||
    !finite(yaw) ||
    !finite(y ?? 0) ||
    !finite(pitch ?? 0) ||
    !finite(roll ?? 0)
  )
    throw new RangeError('Expected a finite chassis pose')
  return { x, z, yaw, y, pitch, roll, firm }
}

export function jointsOf({ spec, driven }: Mechanism, pose: string | readonly number[]) {
  if (typeof pose === 'string' && !Object.hasOwn(spec.poses, pose))
    throw new Error(`${spec.id} has no pose ${pose}`)
  const q = typeof pose === 'string' ? spec.poses[pose] : pose
  numbers('joint', q, driven.length)
  // Apply the same end stops to placement, planned motion and aiming. Leave
  // the caller's array alone, and don't allocate for in-range targets.
  let bounded: number[] | undefined
  for (let i = 0; i < q.length; i++) {
    const { min, max } = driven[i]
    if (q[i] < min || q[i] > max) (bounded ??= [...q])[i] = clamp(q[i], min, max)
  }
  return bounded ?? q
}

export function checkOutput(output: number) {
  if (!finite(output)) throw new RangeError('Roller output must be finite')
  return output
}

export function vectorOf(name: string, v: Vec3): Vec3 {
  numbers(name, v, 3)
  return [...v]
}

function rotationOf(rotation: Quat): Quat {
  numbers('rotation', rotation, 4)
  // Pocket orientations in recorded drills are rounded to four decimal places.
  if (Math.abs(Math.hypot(...rotation) - 1) > 1e-3)
    throw new RangeError('Expected a unit rotation quaternion')
  return [...rotation]
}

export function poseOf({ position, rotation }: Pose): Pose {
  return { position: vectorOf('position', position), rotation: rotationOf(rotation) }
}

export function launchOf(
  { position, rotation, velocity, spin, bend }: Launch,
  solids: number,
): Launch {
  if (bend !== undefined) {
    numbers('bend', bend, 3 * solids)
    // Each triplet is the vector part of a unit quaternion. Leave room for
    // the half-step error of a 16-bit recording on each component.
    for (let i = 0; i < bend.length; i += 3)
      if (Math.hypot(bend[i], bend[i + 1], bend[i + 2]) > 1 + (0.5 * Math.sqrt(3)) / 32767)
        throw new RangeError(`Invalid bend rotation for solid ${i / 3}`)
  }
  return {
    position: position === undefined ? undefined : vectorOf('position', position),
    rotation: rotation === undefined ? undefined : rotationOf(rotation),
    velocity: velocity === undefined ? undefined : vectorOf('velocity', velocity),
    spin: spin === undefined ? undefined : vectorOf('spin', spin),
    bend: bend && [...bend],
  }
}
