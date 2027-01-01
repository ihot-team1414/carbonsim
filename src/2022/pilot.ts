import type { Alliance, Input } from '../../shared/game'
import { stop, type Body, type Twist } from '../../shared/physics'
import { cos, hypot, sin } from '../../shared/physics/rigid/math'
import type { RigidRobot, Vec3 } from '../../shared/physics/rigid'
import { Escape } from '../../shared/planning'
import { draw, type Center } from '../../shared/sim'
import { colorOf, radius } from './cargo'
import { Climber } from './climb'
import {
  along,
  bearing,
  degree,
  distance,
  endRadius,
  endX,
  endZ,
  exits,
  fenders,
  frontLeg,
  hangarAxis,
  hub,
  innerLeg,
  mouths,
  radial,
  rungs,
  station,
  toHub,
  truss,
  turnEnd,
  width,
  wingRadius,
  type Goal,
} from './layout'
import { at } from './parts'
import { autoSeconds, cleared, duration, endgame } from './referee'
import { ground } from './robot'
import { biteAngle, clamp, Route, wrap } from './route'
import { rangeCard, Shooter } from './shooter'
import type { Target, View } from './vision'

type Driver = Readonly<Body>
const speed = (p: Driver) => hypot(p.vx, p.vz)
const prefix = (s: string) => s[0].toUpperCase() + s.slice(1)
const fenderAngle = 0.33 // Clear of the columns for an intake or lower shot.

// Two square bumpers can be parked side by side without room to turn.
// Use only the last delivered centres and leave room for both diagonals.
function turningRoom(body: Driver, peers: readonly Center[]): Center {
  const corner = body.half * Math.SQRT2
  const gap = 2 * corner + 0.04
  let x = body.x,
    z = body.z
  for (const peer of peers) {
    const d = distance(body, peer)
    if (d >= gap || d < 0.01) continue
    x += ((body.x - peer.x) * (gap - d)) / d
    z += ((body.z - peer.z) * (gap - d)) / d
  }
  z = clamp(z, corner + 0.03, width - corner - 0.03)
  return x === body.x && z === body.z ? body : { x, z }
}

export class Pilot {
  readonly climber: Climber
  private shooter: Shooter
  private route = new Route()
  readonly start
  private yaw = 0
  private locked?: number
  private since = 0
  private skip = new Map<number, number>()
  private retryUntil = 0
  private sequence = 0
  private taxi = false
  private hasApproached = false
  private queuedUntil = 0
  private firstShot: number
  private goal: Goal = 'upper'
  marker?: Vec3
  status = 'Preload'
  private escape: Escape
  constructor(
    readonly side: Alliance,
    readonly lane: number,
    private robot: RigidRobot,
    seed: number,
  ) {
    this.escape = new Escape(robot.id % 2 ? 1 : -1)
    this.shooter = new Shooter(robot)
    this.climber = new Climber(side, robot)
    this.start = station(side, lane)
    this.firstShot =
      0.24 + lane * 0.79 + (side === 'red' ? 0.39 : 0) + 0.1 * draw(seed, robot.id + 12)
  }

  private cue(status: string, point?: Center, y = ground) {
    this.status = status
    this.marker = point && at(point, y)
  }

  private reject(time: number) {
    if (this.locked !== undefined) this.skip.set(this.locked, time + 2.8)
    this.locked = undefined
    this.retryUntil = time + 0.52
  }

  private reserve(body: Driver, view: View, time: number) {
    let best: Target | undefined,
      cost = Infinity
    for (const ball of view.balls) {
      if (ball.side !== this.side || time < (this.skip.get(ball.id) ?? 0)) continue
      const range = distance(body, ball)
      if (hypot(ball.vx, ball.vz) > 3) continue
      // A ball can bounce over a chute and land in front of a fender.
      // The same radius between fenders is still inside a return tunnel.
      if (distance(ball, hub) < 1.3) {
        const a = bearing(hub, ball)
        if (!fenders.some((yaw) => Math.abs(wrap(a - yaw)) <= fenderAngle)) continue
      }
      const sector = turnEnd(this.side, [144.75, 212.25, 99.75][this.lane] * degree)
      const region = Math.abs(wrap(bearing(hub, ball) - sector))
      const competitor = view.peers.some((p) => distance(p, ball) < Math.min(1.6, range - 0.09))
      const rank = range + (competitor ? 2.4 : 0) + region * (time < 6 ? 1.8 : 0.55)
      if (rank < cost) {
        cost = rank
        best = ball
      }
    }
    if (best) {
      this.locked = best.id
      this.yaw = biteAngle(body, best)
      this.since = time
    }
    return best
  }

  private collect(body: Driver, view: View, time: number): Twist {
    if (time < this.retryUntil) {
      this.cue('Backing clear')
      this.shooter.idle()
      return { vx: -1.18 * cos(body.yaw), vz: -1.18 * sin(body.yaw), omega: 0 }
    }
    let ball = view.balls.find((b) => b.id === this.locked)
    if (!ball) ball = this.reserve(body, view, time)
    if (!ball) {
      // Search along the known Cargo ring until another ball enters view.
      const yaw =
        turnEnd(this.side, (136 + this.lane * 45) * degree) + sin(0.42 * time + this.lane) * 1.06
      const look = radial(yaw, 3.04)
      this.shooter.idle()
      this.cue('Scanning for Cargo', look)
      const way = this.route.steer(body, look, toHub(body), 2.45, time, view.peers)
      return this.escape.drive(time, way, body)
    }
    const d = distance(body, ball)
    if (
      time - this.since > Math.max(3.5, 1.45 + d / 1.5) ||
      (this.robot.clashes.length && time - this.since > 2.4)
    ) {
      this.reject(time)
      return { ...stop }
    }
    if (d > 1.75) this.yaw = biteAngle(body, ball)
    const yaw = this.yaw
    const lead = clamp(0.12 + (d - 0.64) * 0.19, 0.1, 0.56)
    const aim = { x: ball.x + lead * ball.vx, z: ball.z + lead * ball.vz }
    const dx = aim.x - body.x,
      dz = aim.z - body.z
    const forward = dx * cos(yaw) + dz * sin(yaw)
    const side = dz * cos(yaw) - dx * sin(yaw)
    const turn = Math.abs(wrap(yaw - body.yaw))
    const clear = Math.abs(side) < 0.14 && turn < 0.135 && forward > 0.28
    // A high-current jam or a second robot closing over the same ball
    // calls for unloading the pinch before changing the lift height.
    const pressure = this.robot.gripping
    const contested = view.peers.some((p) => distance(p, body) < 1.52 && distance(p, aim) < 0.91)
    if (pressure.some((p) => p.force > 650) || (contested && d < 1.2)) {
      this.reject(time)
      this.robot.stop()
      return { ...stop }
    }
    if (d < 2.25 && turn < 0.61 && Math.abs(side) < 0.44 && forward > 0.34) this.shooter.intake()
    else this.shooter.idle()
    const dropped = this.robot.joints[0] < ground + 0.032
    const closing = clear && dropped
    const target = along(aim, yaw, closing ? -0.51 : -1.06)
    const direct = closing && d < 1.66
    if (!direct && Math.abs(side) > 0.21 && forward < 0.85 && d < 1.45) {
      // Back out before centring the intake on a glancing approach.
      const back = along(body, yaw, -0.41)
      target.x = (target.x + back.x) / 2
      target.z = (target.z + back.z) / 2
    }
    this.cue(
      dropped ? 'Collecting ' + this.side + ' Cargo' : 'Tracking ' + this.side + ' Cargo',
      ball,
    )
    const cmd = this.route.steer(body, target, yaw, direct ? 1.18 : 3.35, time, view.peers, direct)
    if (direct && pressure.length) {
      cmd.vx *= 0.36
      cmd.vz *= 0.36
    }
    return cmd
  }

  private score(body: Driver, view: View, time: number, automatic: boolean, input: Input) {
    const range = distance(body, hub)
    const goal =
      automatic && this.lane === 2 && this.sequence % 2 === 0
        ? 'lower'
        : automatic
          ? 'upper'
          : this.goal
    const aim = toHub(body)
    const a = bearing(hub, body)
    // Back out before turning at an exit. Otherwise a bumper corner can
    // jam against the return and the upper wing can block the launch.
    const turnClearance = endRadius + radius + body.half * Math.SQRT2
    // The rising ball still has to clear the overhanging bounce plate.
    // Straight down the chute a nominal shot still clips it at 2.4 m.
    const exitClearance =
      goal === 'upper' ? Math.max(turnClearance, wingRadius + 0.8) : turnClearance
    const atExit =
      range < exitClearance && exits.some((yaw) => Math.abs(wrap(a - yaw)) < Math.PI / 8)
    const close = atExit || range < (goal === 'upper' ? 1.8 : 1.55)
    // Allow a driver to take the longer shots on the card. With Assist,
    // close the distance before the long-range change in tread demand.
    const rangeOk = !close && range <= (goal === 'upper' ? 3.6 : 2.46)
    let spot: Center = body
    if (!rangeOk) spot = radial(a, goal === 'upper' ? 3.43 : 2.17)
    if (goal === 'lower' && !atExit) {
      const lane = fenders.reduce((best, yaw) =>
        Math.abs(wrap(a - yaw)) < Math.abs(wrap(a - best)) ? yaw : best,
      )
      if (Math.abs(wrap(a - lane)) > fenderAngle) spot = radial(lane, 2.17)
    }
    if (automatic && !this.taxi && this.sequence > 0 && time < autoSeconds) {
      const theta = this.start.pad.yaw,
        side = this.lane === 0 ? -0.62 : this.lane === 1 ? 0.62 : 0
      spot = radial(theta, 3.83, side)
      this.cue('Clearing Tarmac', spot)
      this.shooter.aim(range, goal)
      return this.route.steer(body, spot, aim, 2.9, time, view.peers)
    }
    const aligned = Math.abs(wrap(aim - body.yaw)) < 0.033 && Math.abs(body.omega) < 0.14
    const ready = this.shooter.aim(range, goal)
    const drive = automatic || input.assist
    const onTarget = ready && rangeOk && aligned && speed(body) < 0.095 && spot === body
    const fire = automatic
      ? time >= this.firstShot && onTarget
      : input.assist
        ? input.eject && onTarget
        : time <= this.queuedUntil && ready
    const title = prefix(goal) + ' Hub'
    if (fire) {
      this.cue('Firing at ' + title, hub, mouths[goal].rim)
      this.shooter.fire(time, rangeCard(range, goal).power)
      this.sequence++
      this.queuedUntil = 0
    } else {
      const cue = onTarget
        ? title + ' ready'
        : close
          ? 'Back up · ' + title
          : !rangeOk
            ? 'Move closer · ' + title
            : 'Aiming at ' + title
      this.cue(cue, hub, mouths[goal].rim)
    }
    if (!drive) return { vx: input.vx, vz: input.vz, omega: input.omega }
    if (spot === body && !aligned) {
      const room = turningRoom(body, view.peers)
      return this.route.steer(body, room, aim, 1.1, time, view.peers, true)
    }
    const way = this.route.steer(body, spot, aim, 3.5, time, view.peers, spot === body)
    // It can run up against a post of the Hangar on its way to the Hub.
    return this.escape.drive(time, way, body)
  }

  private dock(body: Driver, view: View, time: number) {
    const { side, lane } = this
    const low = lane === 2 || duration - time < 5
    const bar = low ? 'low' : 'mid'
    const z = endZ(side, hangarAxis + (lane === 0 ? -0.477 : lane === 1 ? 0.477 : 0))
    const x = endX(side, rungs[bar].x)
    const yaw = turnEnd(side, Math.PI)
    // Stagger the turning points. Two square bumpers fit beside each other
    // in the truss but not while one is rotating across its diagonal.
    const entry = lane === 1 ? 4.86 : 4.15
    const along = endX(side, body.x)
    // Coming from the side of the Hangar, round the front post outside.
    // Cutting through the truss can push a hanging partner off its rung.
    const clearance = truss / 2 + body.half * Math.SQRT2 + 0.08
    const outside = endZ(side, body.z) > innerLeg && along < frontLeg + clearance
    const gate = {
      x: endX(side, entry),
      z: outside ? endZ(side, innerLeg + clearance) : z,
    }
    const angle = Math.abs(wrap(body.yaw - yaw))
    const offset = Math.abs(body.z - z)
    if (along < entry + 0.21 && offset < 0.084 && angle < 0.08) this.hasApproached = true
    else if (along > entry + 0.65 || offset > 0.53 || angle > 0.25) this.hasApproached = false
    this.shooter.idle()
    this.cue('Line up with ' + bar + ' rung', { x, z }, rungs[bar].top)
    if (!this.hasApproached) {
      const entering = along < entry + 0.36 && offset < 0.5
      return this.route.steer(body, gate, yaw, entering ? 1.35 : 3.9, time, view.peers, entering)
    }
    if (
      Math.abs(body.x - x) < 0.019 &&
      Math.abs(body.z - z) < 0.035 &&
      speed(body) < 0.08 &&
      Math.abs(wrap(body.yaw - yaw)) < 0.016 &&
      Math.abs(body.omega) < 0.08
    ) {
      this.climber.start(bar)
      return { ...stop }
    }
    return this.route.steer(body, { x, z }, yaw, 2.2, time, view.peers, true)
  }

  drive(body: Driver, view: View, time: number, input: Input, automatic: boolean): Twist {
    const bot = this.robot
    if (!this.taxi && time <= autoSeconds) this.taxi = cleared(body, this.start.pad.corners)
    if (!automatic) {
      if (input.pose === 'upper' || input.pose === 'lower') this.goal = input.pose
      // A buffered manual tap may wait for the hood. Releasing Assist
      // must never turn a pending assisted shot into a blind manual one.
      if (input.assist || !bot.held.length) this.queuedUntil = 0
      else if (input.eject) this.queuedUntil = time + 0.68
    }
    if (this.climber.active) {
      const rung = this.climber.rung
      const recovering = ['unseat', 'withdraw', 'reset'].includes(this.climber.state)
      this.cue(
        rung
          ? prefix(rung) + ' rung · ' + rungs[rung].points + ' pts'
          : recovering
            ? 'Clearing hooks'
            : 'Hooking ' + this.climber.target + ' rung',
      )
      return this.climber.run(body)
    }
    const command = { vx: input.vx, vz: input.vz, omega: input.omega }
    const assist = automatic || input.assist
    if (this.shooter.following(time)) return assist ? { ...stop } : command
    if (
      time >= endgame &&
      (automatic ? time >= endgame + [0, 2.6, 14][this.lane] : input.special)
    ) {
      return this.dock(body, view, time)
    }
    const held = bot.held[0]
    if (!held && time < 0.27) return { ...stop }
    if (held) {
      this.locked = undefined
      if (colorOf(held.kind) !== this.side) {
        this.cue('Opponent Cargo · releasing')
        this.shooter.fire(time, 0.23)
        this.reject(time)
        return { ...stop }
      }
      return this.score(body, view, time, automatic, input)
    }
    if (assist) return this.collect(body, view, time)
    if (input.intake) {
      this.shooter.intake()
      this.cue('Intake down · ' + prefix(this.goal) + ' selected')
    } else if (input.eject) {
      this.shooter.fire(time, 0.28)
      this.cue('Clearing intake')
    } else {
      this.shooter.idle()
      this.cue(
        time >= endgame
          ? 'Hangar open · hold climb'
          : 'Find blue Cargo · ' + prefix(this.goal) + ' selected',
      )
    }
    return command
  }
}
