import {
  type Config,
  type Pose,
  RAD,
  clamp,
  fk,
  inside,
  smooth,
  cubeExtent,
  limits,
  H,
} from './kinematics'
import { blocked, type Plan } from './motion'
import { linkLoads, wheelbase } from './physics'
import { roadInput } from './roadInput'
import { terrainPose } from './terrain'

// Estimated output stiffness (N m/rad), unloaded inertia (kg m²), damping
// ratio, and half the clearance in the reduction (degrees). Spring motion
// is relative to the commanded linkage. There is no idle animation.
const joints = [
  { k: 2450, inertia: 4.4, damping: 0.205, play: 0.065 },
  { k: 1460, inertia: 1.56, damping: 0.205, play: 0.09 },
  { k: 415, inertia: 0.215, damping: 0.23, play: 0.12 },
]
// Lower-frequency side bending and torsion of the mounting plates.
const modes = [
  ...joints,
  { k: 1610, inertia: 3.2, damping: 0.19 },
  { k: 830, inertia: 0.88, damping: 0.24 },
]
const maxFlex = 2 // degrees
const hz = 180 // same cadence as the collision solver
// Estimated tire and frame compliance. A static deck profile can change
// tilt almost instantaneously as the load crosses the hinge. Limit the
// transmitted shock to about one g at an axle and 1.5 g vertically.
const g = 9.80665
const tiltLimit = g / wheelbase
const cushion = (v: number, limit: number) => limit * Math.tanh(v / limit)

function sample(q: Pose, yaw: number, seed: number) {
  const ground = terrainPose(q[3], q[4], yaw)
  const road = roadInput(q[3], q[4], yaw, seed)
  const pitch = ground.pitch + road.pitch
  const tilted: Pose = [...q]
  tilted[0] += pitch / RAD
  return {
    q,
    tilted,
    pitch,
    yaw,
    height: ground.height + road.height + H * (Math.cos(pitch) - 1),
    pivot: -H * Math.sin(pitch),
    roll: ground.roll + road.roll,
  }
}
type Sample = ReturnType<typeof sample>
type Frame = Pick<ReturnType<Plan['sample']>, 'q' | 'yaw' | 'held'>

function springs() {
  return modes.map(() => ({ angle: 0, rate: 0, slack: 0, displayed: 0 }))
}

// Shift adjacent samples to equal intervals for the centred torque estimate.
// This keeps a steady velocity from becoming acceleration on uneven frames.
function stretch(q: Pose, end: Pose, scale: number, tilt: number): Pose {
  if (scale === 1 && !tilt) return end
  const out = q.map((v, i) => v + (end[i] - v) * scale) as Pose
  out[0] += tilt
  return out
}
const arc = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))

function contactGap(plan: Plan, t: number, since = Infinity) {
  let gap = since + t
  for (const phase of plan.phases) {
    if (!['Intake', 'Grip', 'Place', 'Release'].includes(phase.name)) continue
    gap = Math.min(gap, Math.max(phase.start - t, t - phase.end))
  }
  return Math.max(0, gap)
}
export const contactGain = (plan: Plan, t: number, since = Infinity) =>
  smooth(clamp(contactGap(plan, t, since) / 0.14, 0, 1))

export class Compliance {
  private state = springs()
  private prior?: Sample
  private last?: Sample
  private interval = 0
  private sinceContact = Infinity
  private playing?: Plan
  private history: { angles: number[]; slack: number[] }[] = []
  private cursor?: { frame: Frame; angles: number[]; index: number }
  private loaded = false
  private active = false
  // Radians about the local X and negative Y axes at the shoulder pivot.
  sway = 0
  twist = 0
  gain = 1
  constructor(readonly seed = 0) {}

  get settling() {
    return this.active
  }

  reset() {
    this.state = springs()
    this.prior = this.last = this.playing = undefined
    this.cursor = undefined
    this.history = []
    this.interval = this.sway = this.twist = 0
    this.sinceContact = Infinity
    this.gain = 1
    this.active = false
  }

  // Save the response, not the command, at each physics tick. Sampling a
  // paused or reversed timeline is exact. An updated driving line keeps the
  // same history because corrections start after the last observation.
  at(plan: Plan, t: number, frame: Frame = plan.sample(t), base = plan) {
    if (this.playing !== base) {
      // A Live command can begin at the exact measured pose. Preserve the
      // springs through the change of clocks, but do not differentiate
      // across it. An unrelated plan starts unloaded and at rest.
      const start = plan.sample(0)
      if (
        !this.playing &&
        this.last &&
        this.loaded === start.held &&
        start.q.every((v, i) => Math.abs(v - this.last!.q[i]) < 1e-7) &&
        Math.abs(arc(start.yaw - this.last.yaw)) < 1e-7
      ) {
        this.last = this.prior = undefined
      } else this.reset()
      this.playing = base
    }
    const tick = clamp(t, 0, plan.total) * hz
    const index = Math.floor(tick)
    while (this.history.length <= index) {
      const { q, yaw, held } = plan.sample(this.history.length / hz)
      this.integrate(q, yaw, held, plan.c, 1 / hz)
      this.history.push({
        angles: this.state.map((s) => s.displayed),
        slack: joints.map((_, i) => this.state[i].slack),
      })
    }
    // One tick of latency avoids using a future observation on a frame
    // that falls just before a steering change or collision.
    const b = this.history[index].angles,
      a = this.history[Math.max(0, index - 1)].angles
    const angles = a.map((value, i) => value + (b[i] - value) * (tick - index))
    this.cursor = { frame, angles, index }
    return this.apply(frame.q, frame.held, plan.c, contactGain(plan, t, this.sinceContact), angles)
  }

  // End the old clock at the exact switch, even if the last rendered
  // frame was early. Preserve spring velocity and the preceding encoder
  // sample so the next turn can load the arm on its very first step.
  handoff(previous: Plan, t: number, next: Plan, base = previous) {
    if (this.playing !== base || t <= 0 || next === base) return
    const frame = previous.sample(t),
      start = next.sample(0)
    if (
      frame.held !== start.held ||
      !frame.q.every((v, i) => Math.abs(v - start.q[i]) < 1e-7) ||
      Math.abs(arc(frame.yaw - start.yaw)) > 1e-7
    )
      return
    this.at(previous, t, frame, base)
    const gap = contactGap(previous, t, this.sinceContact)
    this.takeOver(start.q, start.held)
    this.playing = next
    this.sinceContact = gap
    this.interval = Math.min(t, 1 / hz)
    const before = previous.sample(t - this.interval)
    this.prior = sample(before.q, before.yaw, this.seed)
  }

  // Live driving supplies one measured sample after each contact solve.
  private integrate(q: Pose, yaw: number, held: boolean, c: Config, dt: number) {
    if (!this.last || held !== this.loaded) this.active = true
    this.loaded = held
    if (!this.last) this.last = sample(q, yaw, this.seed)
    else if (dt > 0) {
      const next = sample(q, yaw, this.seed)
      // Establish speed before inferring acceleration. Remember the loaded
      // side of the gears through a hold, including at a handoff.
      for (const [i, { play }] of joints.entries()) {
        const previous = this.last.q[i]
        this.state[i].slack = clamp(this.state[i].slack - (q[i] - previous), -play, play)
      }
      if (this.prior) this.advance(this.prior, this.last, next, c, held, dt)
      this.prior = this.last
      this.last = next
      this.interval = dt
    }
  }

  private takeOver(q: Pose, held: boolean) {
    if (this.cursor) {
      // Take over at the displayed instant, even after a backward scrub.
      // Keep the angular velocity of each spring and its loaded gear face.
      const { frame, angles, index } = this.cursor
      const before = this.history[Math.max(0, index - 1)]
      const now = this.history[index]
      this.reset()
      if (frame.held === held && frame.q.slice(0, 3).every((v, i) => Math.abs(v - q[i]) < 1e-6)) {
        for (const [i, s] of this.state.entries()) {
          s.displayed = s.angle = angles[i]
          s.rate = (now.angles[i] - before.angles[i]) * hz
          s.slack = now.slack[i] ?? 0
        }
        this.active = true
      }
    }
  }

  // Contact can blend away the displayed error without freezing the springs.
  step(q: Pose, yaw: number, held: boolean, c: Config, dt: number, gain = 1): Pose {
    this.takeOver(q, held)
    this.integrate(q, yaw, held, c, dt)
    return this.apply(
      q,
      held,
      c,
      gain,
      this.state.map((s) => s.displayed),
    )
  }

  private apply(q: Pose, held: boolean, c: Config, gain: number, angles: number[]): Pose {
    this.gain = gain
    this.sway = this.twist = 0
    const actual: Pose = [...q]
    if (gain <= 0 || !angles.some(Boolean)) return actual
    const f = fk(q, c.piece)
    const depth =
      c.piece === 'cube' ? cubeExtent(f.pitch) : 0.105 * Math.abs(Math.cos(f.pitch * RAD))
    const gap = Math.min(f.wy - 0.071, f.my - 0.071, f.y - depth)
    const scale = clamp(gain, 0, 1) * smooth(clamp((gap - 0.012) / 0.12, 0, 1))
    if (!scale) return actual

    this.sway = scale * 1.45 * RAD * Math.tanh(angles[3] / (1.45 * RAD))
    this.twist = scale * 1.05 * RAD * Math.tanh(angles[4] / (1.05 * RAD))
    const tucked = inside(q, c.piece, held)
    // The folded wrist has only half a degree left. A hard stop at that
    // joint must not cancel independent flex in the shoulder or elbow.
    const offset = joints.map((_, i) => {
      const v = angles[i] / RAD
      const room = v > 0 ? limits[i][1] - q[i] : q[i] - limits[i][0]
      const limit = Math.min(maxFlex, room)
      return limit > 0 ? scale * limit * Math.tanh(v / limit) : 0
    })
    const valid = (a: Pose) => (!tucked || inside(a, c.piece, held)) && !blocked(a, c, held)
    let low = 0,
      high = 1
    const apply = (amount: number) => {
      for (let i = 0; i < 3; i++) actual[i] = q[i] + amount * offset[i]
    }
    apply(1)
    if (!valid(actual)) {
      for (let i = 0; i < 9; i++) {
        const mid = (low + high) / 2
        apply(mid)
        if (valid(actual)) low = mid
        else high = mid
      }
      apply(low)
    }
    return actual
  }

  private advance(a: Sample, b: Sample, d: Sample, c: Config, held: boolean, dt: number) {
    const h = (this.interval + dt) / 2
    const oldRate = arc(b.yaw - a.yaw) / this.interval
    const newRate = arc(d.yaw - b.yaw) / dt
    const omega = (oldRate + newRate) / 2
    const alpha = (newRate - oldRate) / h
    const acceleration = (l: number, m: number, r: number) =>
      ((r - m) / dt - (m - l) / this.interval) / h
    // Equal offsets change the second difference of the support pitch
    // without altering joint or chassis velocity, including bumper hits.
    const pitchAccel = acceleration(a.pitch, b.pitch, d.pitch)
    const tilt = ((cushion(pitchAccel, tiltLimit) - pitchAccel) * h * h) / (2 * RAD)
    const before = stretch(b.tilted, a.tilted, h / this.interval, tilt)
    const after = stretch(b.tilted, d.tilted, h / dt, tilt)
    const ground = {
      heave: cushion(acceleration(a.height, b.height, d.height), 1.5 * g),
      pivotAcceleration: cushion(acceleration(a.pivot, b.pivot, d.pivot), tiltLimit * H),
      roll: b.roll,
      rollAcceleration: cushion(acceleration(a.roll, b.roll, d.roll), tiltLimit),
    }
    const { torque, gravity, payloadInertia, sway, twist } = linkLoads(
      c,
      held,
      before,
      b.tilted,
      after,
      h,
      b.yaw,
      omega,
      alpha,
      ground,
    )
    this.active = false
    for (const [i, { k, inertia, damping }] of modes.entries()) {
      const s = this.state[i]
      const load = i === 3 ? sway : i === 4 ? twist : 0.9 * gravity[i] - torque[i]
      const equilibrium = s.slack * RAD + load / k
      // Exact damped response to a constant torque over this interval.
      const w2 = k / (inertia * c.massScale + (payloadInertia[i] ?? 0))
      const decay = damping * Math.sqrt(w2)
      const w = Math.sqrt(w2 - decay * decay)
      const preview = h + dt / 2
      const cos = Math.cos(w * h),
        sin = Math.sin(w * h) / w,
        envelope = Math.exp(-decay * h)
      const x = s.angle - equilibrium
      const velocity = s.rate + decay * x
      s.displayed =
        equilibrium +
        Math.exp(-decay * preview) *
          (x * Math.cos(w * preview) + (velocity * Math.sin(w * preview)) / w)
      s.angle = equilibrium + envelope * (x * cos + velocity * sin)
      s.rate = envelope * (s.rate * cos - (w2 * x + decay * s.rate) * sin)
      if (Math.abs(x) > 0.001 * RAD || Math.abs(s.rate) > 0.03 * RAD) this.active = true
    }
  }
}
