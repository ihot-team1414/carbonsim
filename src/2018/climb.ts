import type { Alliance } from '../../shared/game'
import type { Base } from '../../shared/physics'
import {
  cos,
  gravity,
  mechanismOf,
  sin,
  type RigidRobot,
  type Vec3,
} from '../../shared/physics/rigid'
import { add, atan2, clamp, conjugate, rotate } from '../../shared/physics/rigid/math'
import {
  bricks,
  cableHalf,
  cableHeight,
  center,
  fenceHalfX,
  forward,
  inch,
  mid,
  outrigger,
  platformDepth,
  platformHalf,
  platformHeight,
  ramp,
  rungD,
  rungTop,
  signs,
  switchX,
} from './dimensions'
import { chassisHardware, half, halfLength, hookReach, hookTravel } from './robot'

const { wheelbase: axle, trackwidth: track } = chassisHardware
const outer = outrigger + platformDepth
/** Every wheel is on the platform or its covers, clear of the carpet. */
function aboard({ x, z, yaw }: Base) {
  const c = cos(yaw),
    s = sin(yaw)
  return signs.every((u) =>
    signs.every((v) => {
      const dx = Math.abs(x - mid + c * u * axle - s * v * track)
      const dz = Math.abs(z - center + s * u * axle + c * v * track)
      return Math.max(dx - outer, dz - platformHalf) < ramp + 2 * inch
    }),
  )
}

export const dock = (side: Alliance, lane = 0) => ({
  x: mid - forward(side) * (rungD + hookReach),
  z: center + lane * 0.933,
  yaw: side === 'blue' ? Math.PI : 0,
})

// Nearest face of Relay's bumper along a world axis expressed in the base.
function bumperEdge([x, y, z]: Vec3) {
  return 0.127 * y - halfLength * Math.abs(x) - 0.0635 * Math.abs(y) - half * Math.abs(z)
}

export type Support = 'climbed' | 'parked' | 'ground'
const lowering = 0.3 // m/s to set an empty hook down on the rung

/** The scale platform and its rungs. The driver only moves the mast and hook.
 * Whether the hook holds, and how the robot hangs, is up to the physics. */
export class Platform {
  private masts = new Map<number, number>()
  /** The hook is over its own rung, with nothing else carrying the robot. */
  latched(r: RigidRobot, side: Alliance) {
    const { hanging } = r
    return !!hanging?.bars.includes(side + 'Rung')
  }
  /** An empty hook comes down slowly enough to settle on the rung. */
  afterStep(r: RigidRobot, side: Alliance) {
    const [, , mast, reach] = r.joints
    const falling = mast < (this.masts.get(r.id) ?? mast)
    this.masts.set(r.id, mast)
    const setting = !this.latched(r, side) && falling && reach > hookTravel - 0.01
    r.limit('winch', setting ? lowering : undefined)
  }
  result(r: RigidRobot, side: Alliance): Support {
    const {
      position: [x, y],
      rotation,
    } = r.link('base')
    const local = conjugate(rotation)
    const home = forward(side)
    if ((mid - x) * home + bumperEdge(rotate(local, [-home, 0, 0])) < 0) return 'ground'
    // A loaded rung supports the robot even before it clears the bricks.
    // A falling robot has neither that support nor wheel contact.
    const { hanging } = r
    if (hanging) {
      if (hanging.floor > 0) return 'parked'
      if (!this.latched(r, side)) return 'ground'
      return y + bumperEdge(rotate(local, [0, 1, 0])) > bricks ? 'climbed' : 'parked'
    }
    return aboard(r.chassis) ? 'parked' : 'ground'
  }
}

export function bonus(climbs: number, parks: number, levitate: boolean) {
  // If every robot was already supported, the virtual climb replaces a park.
  const extra = Number(levitate && climbs < 3)
  return (climbs + extra) * 30 + Math.min(3 - climbs - extra, parks) * 5
}
