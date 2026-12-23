import { Euler, Quaternion, Vector3 } from 'three'
import type { Compliance } from '../src/2023/compliance'
import { REAR_HALF_SPACING } from '../src/2023/intake'
import {
  H,
  HAND,
  RAD,
  REAR_ROLLER,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  fk,
  grip,
  type Plan,
  type Pose,
} from '../src/2023/motion'
import { cube } from '../src/2023/pieces'
import { roadInput } from '../src/2023/roadInput'
import { terrainPose } from '../src/2023/terrain'

type Waiting = { cargo: readonly number[]; cargoYaw: number }
const core = cube.half - cube.round

// Test the entire front and rear axles against a cube that rests flat,
// independently of the engine's wheels.
function axleGap(q: Pose, { cargo, cargoYaw }: Waiting, mount: Quaternion, root: Vector3) {
  const f = fk(q, 'cube')
  const pitch = f.pitch * RAD
  const center = new Vector3(cargo[0], cargo[1] + grip('cube'), cargo[2])
  const inverse = new Quaternion().setFromEuler(new Euler(0, cargoYaw, 0))
  const axis = new Vector3(0, 0, 1).applyQuaternion(mount).applyQuaternion(inverse)
  function gap(x: number, y: number, z: number, r: number) {
    const hub = new Vector3(
      f.wx - q[3] + x * Math.cos(pitch) - y * Math.sin(pitch),
      f.wy - H + x * Math.sin(pitch) + y * Math.cos(pitch),
      z,
    )
      .applyQuaternion(mount)
      .add(root)
      .sub(center)
      .applyQuaternion(inverse)
    // Distance from the finite segment to the rounded cube's inner box.
    const d = new Vector3(),
      near = new Vector3()
    let low = -0.27,
      high = 0.27
    for (let i = 0; i < 24; i++) {
      const z = (low + high) / 2
      d.copy(hub).addScaledVector(axis, z)
      d.sub(near.copy(d).clampScalar(-core, core))
      if (d.dot(axis) > 0) high = z
      else low = z
    }
    return d.length() - cube.round - r
  }
  // Include the raised ribs, the outside corner of the spin marker, and
  // the 15.95 mm maximum radius of the rear drums in the assembly.
  const tread = Math.hypot(ROLLER_RADIUS + 0.00045, 0.001)
  return Math.min(
    gap(HAND, -ROLLER_HALF_SPACING, 0.001, tread),
    gap(HAND, ROLLER_HALF_SPACING, 0.001, tread),
    gap(REAR_ROLLER, -REAR_HALF_SPACING, 0, 0.016),
    gap(REAR_ROLLER, REAR_HALF_SPACING, 0, 0.016),
  )
}

/** Gap from the rollers of a rigid robot on flat carpet to a waiting cube. */
export function rollerGap(q: Pose, yaw: number, cube: Waiting) {
  const mount = new Quaternion().setFromEuler(new Euler(0, -yaw, 0))
  return axleGap(q, cube, mount, new Vector3(q[3], H, q[4]))
}

/** The same with the displayed base, shoulder flex and wrist before grip. */
export function clearance(p: Plan, t: number, flex: Compliance) {
  const s = p.sample(t)
  const q = flex.at(p, t, s)
  const ground = terrainPose(q[3], q[4], s.yaw)
  const road = roadInput(q[3], q[4], s.yaw, flex.seed)
  const roll = ground.roll + flex.gain * road.roll,
    pitch = ground.pitch + flex.gain * road.pitch
  const base = new Quaternion().setFromEuler(new Euler(roll, -s.yaw, pitch, 'YZX'))
  const root = new Vector3(0, H, 0).applyQuaternion(base)
  root.add(new Vector3(q[3], ground.height + flex.gain * road.height, q[4]))
  base.multiply(new Quaternion().setFromEuler(new Euler(flex.sway, -flex.twist, 0, 'YXZ')))
  return axleGap(q, s, base, root)
}
