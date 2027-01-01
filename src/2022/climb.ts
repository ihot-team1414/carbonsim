import type { Alliance } from '../../shared/game'
import { stop, type Body, type Twist } from '../../shared/physics'
import { gravity, mechanismOf, type RigidRobot } from '../../shared/physics/rigid'
import { clamp, cos, identity, relative } from '../../shared/physics/rigid/math'
import { rungId } from './hangar'
import {
  endX,
  endZ,
  hangarAxis,
  hangarDepth,
  hangarWidth,
  rungs,
  pipe,
  sign,
  type Rung,
} from './layout'

export const folded = 0.7
export const parked = [-0.012, folded, 0.195, folded]
export const hookNames = ['hookA', 'hookB']
// Chassis height at which each rung's hoist ends.
const lifts: Record<Rung, number> = { low: 0.245, mid: 0.518, high: 0.91, traversal: 1.06 }
const swing = 0.16
const farthest = 0.665 // m that a rail can reach ahead
const damper = 0.15 // m of slide for each rad/s of swing
const clear = 0.072

type Grip = { arm: number; rung: Rung }
type Stage =
  | 'ready'
  | 'align'
  | 'unseat'
  | 'withdraw'
  | 'reset'
  | 'raise'
  | 'reach'
  | 'seat'
  | 'slacken'
  | 'back'
  | 'fold'
  | 'hoist'
  | 'traverse'
  | 'done'

// Two pairs of nested hooks move over the bar from behind. The controller only
// moves the arms. It reads the hook loads and finds each bar in the tilted
// frame of the chassis, as an encoder and a gyro would. Weight, friction and
// its own motors decide how the robot hangs, swings and slips.
export class Climber {
  private stage: Stage = 'ready'
  private held?: Grip
  private prior?: Grip
  private next: Grip = { arm: 0, rung: 'mid' }
  private q = parked.slice()
  /** Seconds that the last bar has been missing, and the old hooks unloaded. */
  private missing = 0
  private idle = 0
  /** From the gyro: how far it leans, and how fast it has lately been swinging. */
  private lean = 0
  private sway = 0
  constructor(
    readonly side: Alliance,
    readonly robot: RigidRobot,
  ) {}

  private over({ rung }: Grip) {
    return !!this.robot.hanging?.bars.includes(rungId(this.side, rung))
  }
  private load({ arm, rung }: Grip) {
    const id = rungId(this.side, rung)
    let force = 0
    for (const l of this.robot.hanging?.loads ?? [])
      if (l.link === hookNames[arm] && l.fixture === id) force += l.force
    return force
  }
  /** The bar's centre from the chassis, and the hook joint that rests on it. */
  private find(rung: Rung) {
    const { x, top } = rungs[rung]
    const { position } = relative(this.robot.link('base'), {
      position: [endX(this.side, x), top - pipe, endZ(this.side, hangarAxis)],
      rotation: identity,
    })
    return { along: position[0], height: position[1] + pipe }
  }
  /** Lowest rung that still has a hook over it, once nothing else carries the
   * robot. A hook can unload for an instant in a swing without leaving. */
  get rung(): Rung | undefined {
    const { hanging } = this.robot
    if (!hanging || hanging.floor > 0) return
    for (const grip of [this.prior, this.held]) if (grip && this.over(grip)) return grip.rung
  }
  get active() {
    return this.stage !== 'ready'
  }
  get complete() {
    return this.stage === 'done'
  }
  get state() {
    return this.stage
  }
  get target() {
    return this.next.rung
  }

  /** Start beneath the low or mid rung, facing the alliance wall. */
  start(rung: 'low' | 'mid') {
    if (this.active) return
    this.next = { arm: 0, rung }
    this.q = parked.slice()
    this.stage = 'align'
  }

  // A hook can bounce for an instant. One that stays off its bar sends the
  // robot back to the old bar, or to the floor to start again.
  private watch(dt: number) {
    if (!this.held) return
    this.missing = this.over(this.held) ? 0 : this.missing + dt
    if (this.missing < 0.2) return
    this.missing = this.idle = 0
    const back = this.prior && this.over(this.prior)
    this.held = back ? this.prior : undefined
    this.prior = undefined
    this.stage = back ? 'hoist' : 'reset'
    // It paid out line on the way across. Pull up again before the next try.
    if (back) this.next = { ...this.held! }
  }

  run(body: Readonly<Body>, dt = 1 / 120): Twist {
    this.watch(dt)
    const { arm, rung } = this.next
    const rail = arm * 2,
      hook = rail + 1
    const { along, height } = this.find(rung)
    const measured = this.robot.joints.slice(3)
    const joints = mechanismOf(this.robot.spec).driven.slice(3)
    const near = (i: number) => Math.abs(this.q[i] - measured[i]) < 0.002
    const limits: (number | undefined)[] = []
    const slowly = (i: number, goal: number, speed: number) => {
      this.q[i] = goal
      limits[i] = speed
    }
    const prev = 2 - rail
    const beforeLoad = !this.held && ['align', 'raise', 'reach', 'seat'].includes(this.stage)
    const outOfLine = Math.abs(along) > 0.062 || cos(body.yaw) * sign(this.side) > -0.998
    // A passing bumper can turn an unloaded robot out from under the bar.
    // Unhook first if either toe is at pipe height, then retract for a new approach.
    if (beforeLoad && outOfLine) this.stage = measured[hook] < height - 0.08 ? 'reset' : 'unseat'
    // Let a swing die down before reaching across to the next bar.
    const pitch = this.robot.chassis.pitch ?? 0
    const rate = (pitch - this.lean) / dt
    this.lean = pitch
    this.sway = Math.max(Math.abs(rate), this.sway * (1 - dt / 1.2))
    const steady = !this.held || this.sway < 0.3
    switch (this.stage) {
      case 'unseat':
        this.q[hook] = height + clear
        if (near(hook)) this.stage = 'withdraw'
        break
      case 'withdraw':
        this.q[rail] = clamp(along - swing, -0.25, farthest)
        if (near(rail)) this.stage = 'reset'
        break
      case 'reset':
        this.q[1] = this.q[3] = folded
        if (near(1) && near(3)) {
          this.q = parked.slice()
          this.stage = 'ready'
        }
        break
      case 'align':
        this.q[rail] = clamp(along - swing, -0.25, farthest)
        this.q[hook] = folded
        if (near(rail) && near(hook) && steady) this.stage = 'raise'
        break
      case 'raise':
        this.q[rail] = clamp(along - swing, -0.25, farthest)
        this.q[hook] = height + clear
        if (near(hook) && steady) this.stage = 'reach'
        break
      case 'reach':
        this.q[hook] = height + clear
        this.q[rail] = clamp(along, -0.25, farthest)
        // A swing can carry the bar out of reach again.
        if (Math.abs(measured[rail] - along) < 0.012 && steady && along < farthest - 0.02)
          this.stage = 'seat'
        break
      case 'seat':
        this.q[rail] = clamp(along, -0.25, farthest)
        slowly(hook, height - 0.03, 0.3)
        if (this.load(this.next) > 0) {
          this.prior = this.held
          this.held = this.next
          this.idle = 0
          // Share the load here. Pulling further would snatch it all at once.
          if (this.prior) this.q[hook] = measured[hook]
          this.stage = this.prior ? 'slacken' : 'hoist'
        } else if (this.held && along > farthest) this.stage = 'reach'
        else if (measured[hook] < height - 0.028 && !this.held) this.stage = 'unseat'
        break
      case 'slacken': {
        // Pay out the old arm. The robot leans over until it hangs from the
        // new bar alone, then the old hooks lift clear.
        const old = this.find(this.prior!.rung)
        this.idle = this.load(this.prior!) > 0 ? 0 : this.idle + dt
        const loose = this.idle > 0.25
        this.q[prev] = clamp(old.along, -0.25, farthest)
        if (loose) this.q[prev + 1] = old.height + clear
        else slowly(prev + 1, joints[prev + 1].max, 0.34)
        if (loose && measured[prev + 1] > old.height + clear - 0.012) this.stage = 'back'
        break
      }
      case 'back': {
        const old = this.find(this.prior!.rung)
        this.q[prev + 1] = Math.min(joints[prev + 1].max, old.height + clear)
        this.q[prev] = clamp(old.along - swing, -0.25, farthest)
        if (near(prev)) this.stage = 'fold'
        break
      }
      case 'fold':
        this.q[prev + 1] = folded
        if (near(prev + 1)) {
          this.prior = undefined
          this.stage = 'traverse'
        }
        break
      case 'traverse':
        // Draw the carriage in along the loaded slide. The chassis rides up
        // under the bar and levels out as its weight comes beneath the hook.
        slowly(rail, 0, 0.32)
        if (near(rail)) this.stage = 'hoist'
        break
      case 'hoist': {
        const goal = rungs[rung].top - lifts[rung]
        slowly(hook, goal, 0.48)
        if (Math.abs(measured[hook] - goal) < 0.004) {
          if (rung === 'low' || rung === 'traversal') this.stage = 'done'
          else {
            this.next = { arm: 1 - arm, rung: rung === 'mid' ? 'high' : 'traversal' }
            this.stage = 'align'
          }
        }
        break
      }
    }
    // Moving the carrying slide against a swing takes the energy out of it.
    const goals = this.q.slice()
    const carrier = this.held && !this.prior ? this.held.arm * 2 : undefined
    if (carrier !== undefined && this.stage !== 'traverse')
      goals[carrier] = clamp(goals[carrier] + clamp(-damper * rate, -0.06, 0.06), -0.25, farthest)
    this.robot.stop()
    joints.forEach(({ id }, i) => this.robot.limit(id, limits[i]))
    this.robot.aim([0.41, 0.18, 0, ...goals])
    return { ...stop }
  }
}
