// Encore hangs from a Stage chain. It raises the hook on its shooter, drives the
// hook over the chain and pulls the shooter back down with the motors that aim
// it. Nothing lifts the robot but that pull. The controller reads the joint
// encoders, the robot's own position and the load on the hook.
import { stop, type Body, type Twist } from '../../shared/physics'
import type { RigidRobot } from '../../shared/physics/rigid'
import { robot2024 as cad } from './calibration'
import { CHAIN, CHAINS, type Alliance, type XZ } from './field'
import { chainId } from './pieces'
import { claw, plumb, travel } from './robots/encore'

const { abs, atan2, cos, hypot, max, min, sin, sign } = Math
const wrap = (a: number) => atan2(sin(a), cos(a))

/** Shooter straight up, where the hook is highest, and the pose it hangs in. */
const raised = travel(1.72)
const drawn = travel(0.35)
const [pivotX, pivotY] = cad.shooterPivot
const armX = cad.hookPivot[0] - pivotX,
  armY = cad.hookPivot[1] - pivotY
/** How far the hook's shaft is ahead of the robot, and how fast it moves back. */
const ahead = (q: number) => pivotX + armX * cos(q) + armY * sin(q)
const retreat = (q: number) => -armX * sin(q) + armY * cos(q)
// From the middle of the claw's opening to the chain as it comes down.
const over = claw.opening / 2 - 0.003
const standoff = 0.3 // m short of the chain, to line up and raise the arm
const unloaded = 0.9 // rad/s, slow enough for the wheels to follow
const hoist = 1.7 // rad/s, with the robot on the hook
/** Where a robot lines up, as a distance from the middle of the Stage. */
const lineup = CHAIN.out + ahead(raised) + standoff

/** The three places to start a climb from, outside each chain and facing it. */
export const climbSpots = (side: Alliance) =>
  CHAINS[side].map(({ x, z, yaw }, i) => {
    const out = lineup - CHAIN.out + 0.1
    return { x: x + out * cos(yaw), z: z + out * sin(yaw), yaw: wrap(yaw + Math.PI), chain: i }
  })
export function nearestClimb(side: Alliance, p: XZ) {
  const far = (s: XZ) => hypot(s.x - p.x, s.z - p.z)
  return climbSpots(side).sort((a, b) => far(a) - far(b))[0]
}

type Stage = 'ready' | 'line up' | 'hook' | 'pull' | 'hang' | 'let down' | 'back out'
export class Climber {
  stage: Stage = 'ready'
  private chain = 0
  /** Ticks since the hook last felt the chain. */
  private slack = 0
  constructor(
    readonly side: Alliance,
    private readonly robot: RigidRobot,
  ) {}
  get active() {
    return this.stage !== 'ready'
  }
  private get load() {
    const id = chainId(this.side, this.chain)
    let force = 0
    for (const l of this.robot.hanging?.loads ?? []) if (l.fixture === id) force += l.force
    return force
  }
  /** Off the carpet, with the chain carrying the robot. */
  get onstage() {
    const { hanging } = this.robot
    return !!hanging && hanging.floor <= 0 && this.load > 0
  }
  /** From the carpet at 0 to fully drawn up at 1, for display. */
  get height() {
    if (!this.load) return 0
    return min(1, max(0, this.robot.link('base').position[1] / 0.21))
  }
  /** Close enough for the controller to take over from the driver. */
  near(b: Readonly<Body>) {
    const spot = nearestClimb(this.side, b)
    return hypot(b.x - spot.x, b.z - spot.z) < 0.75
  }

  /** Drive and joint commands, or nothing to leave the robot to its driver. */
  run(b: Readonly<Body>, request: boolean): { drive: Twist; joints: number[] } | undefined {
    const { robot } = this
    if (this.stage === 'ready') {
      if (!request || !this.near(b)) return
      this.chain = nearestClimb(this.side, b).chain
      this.stage = 'line up'
    }
    const { x, z, yaw } = CHAINS[this.side][this.chain]
    const c = cos(yaw),
      s = sin(yaw)
    // Out from the chain, and along it.
    const out = (b.x - x) * c + (b.z - z) * s,
      across = (b.z - z) * c - (b.x - x) * s
    const turn = wrap(yaw + Math.PI - b.yaw)
    const [q] = robot.joints
    const load = this.load
    // A swing can unload the hook for a moment without letting it off.
    this.slack = load > 0 ? 0 : this.slack + 1
    const lost = this.slack > 36
    const go = (away: number, cap: number, feed = 0): Twist => {
      const u = max(-cap, min(cap, 4 * away)) + feed,
        v = max(-1, min(1, -4 * across))
      return { vx: u * c - v * s, vz: u * s + v * c, omega: sign(turn) * min(3, 6 * abs(turn)) }
    }
    const pose = (shooter: number) => [shooter, plumb - q]
    const hooked = ahead(raised) + over
    if (!request && load > 0 && this.stage !== 'back out') this.stage = 'let down'
    else if (!request && this.stage !== 'let down' && this.stage !== 'back out') {
      this.stage = robot.joints[0] > 0.3 ? 'back out' : 'ready'
      if (this.stage === 'ready') return
    }
    robot.limit('shooter')
    switch (this.stage) {
      case 'line up': {
        // Keep the arm down until it is clear of the chain.
        const clear = out > hooked + 0.1 && abs(turn) < 0.5
        if (
          clear &&
          q > raised - 0.02 &&
          abs(across) < 0.07 &&
          abs(turn) < 0.03 &&
          hypot(b.vx, b.vz) < 1.2
        )
          this.stage = 'hook'
        return {
          drive: go(hooked + standoff * 0.7 - out, 2.5),
          joints: clear ? pose(raised) : [0, 0],
        }
      }
      case 'hook':
        if (out < hooked + 0.01) this.stage = 'pull'
        if (abs(across) > 0.14 || abs(turn) > 0.08) this.stage = 'line up'
        return { drive: go(hooked - out, 1.1, -0.12), joints: pose(raised) }
      case 'pull': {
        const caught = load > 80
        robot.limit('shooter', caught ? hoist : unloaded)
        if (q < drawn + 0.04) this.stage = lost ? 'back out' : 'hang'
        // Follow the hook with the wheels until the chain has the weight.
        const still = this.onstage
        return {
          drive: still ? stop : go(ahead(q) + over - out, 1, caught ? 0 : -unloaded * retreat(q)),
          joints: pose(drawn),
        }
      }
      case 'hang':
        if (lost) this.stage = 'back out'
        return { drive: stop, joints: pose(drawn) }
      case 'let down':
        robot.limit('shooter', 0.8)
        if (!load && q > raised - 0.03) this.stage = 'back out'
        return { drive: this.onstage ? stop : go(hooked - out, 0.5), joints: pose(raised) }
      case 'back out':
        if (out > hooked + standoff * 0.6) this.stage = request ? 'line up' : 'ready'
        return { drive: go(hooked + standoff - out, 1.2), joints: pose(q > 0.9 ? raised : q) }
    }
  }
}
