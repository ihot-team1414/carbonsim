import { type Config, type Pose, RAD, clamp, fk, inside, smooth, cubeExtent } from './kinematics'
import { blocked } from './motion'
import { dynamics } from './physics'
import { terrainPose } from './terrain'

// Estimated output-side torsional stiffness (N m/rad), effective inertia
// (kg m²), damping ratio and half of the gear clearance (degrees).
const joints = [
  { k: 5600, inertia: 4.8, damping: 0.34, play: 0.065 },
  { k: 3200, inertia: 1.7, damping: 0.31, play: 0.09 },
  { k: 970, inertia: 0.24, damping: 0.37, play: 0.12 },
]
const maxFlex = 1.4 // degrees

function sample(q: Pose, yaw: number) {
  const { height, pitch } = terrainPose(q[3], q[4], yaw)
  const tilted: Pose = [...q]
  tilted[0] += pitch / RAD
  return { tilted, yaw, height, shoulder: q[0] }
}
type Sample = ReturnType<typeof sample>

function springs() {
  return joints.map(() => ({ angle: 0, rate: 0, slack: 0, displayed: 0 }))
}

// Shift adjacent samples to equal intervals for the centred torque estimate.
// This keeps a steady velocity from becoming acceleration on uneven frames.
function stretch(q: Pose, end: Pose, scale: number): Pose {
  if (scale === 1) return end
  return q.map((v, i) => v + (end[i] - v) * scale) as Pose
}

export class Compliance {
  private state = springs()
  private prior?: Sample
  private last?: Sample
  private interval = 0

  reset() {
    this.state = springs()
    this.prior = this.last = undefined
    this.interval = 0
  }

  // dt is elapsed simulation time in seconds. Contact can blend the displayed
  // error away without stopping the oscillator or losing gear engagement.
  step(q: Pose, yaw: number, held: boolean, c: Config, dt: number, gain = 1): Pose {
    if (!this.last) this.last = sample(q, yaw)
    else if (dt > 0) {
      const next = sample(q, yaw)
      // The first pair of poses establishes velocity and the engaged gear
      // flank. No initial acceleration is inferred when joining a moving path.
      for (const [i, { play }] of joints.entries()) {
        const previous = i === 0 ? this.last.shoulder : this.last.tilted[i]
        this.state[i].slack = clamp(this.state[i].slack - (q[i] - previous), -play, play)
      }
      if (this.prior) this.advance(this.prior, this.last, next, c, held, dt)
      this.prior = this.last
      this.last = next
      this.interval = dt
    }

    const actual: Pose = [...q]
    if (gain <= 0 || !this.prior) return actual
    const f = fk(q, c.piece)
    const depth =
      c.piece === 'cube' ? cubeExtent(f.pitch) : 0.105 * Math.abs(Math.cos(f.pitch * RAD))
    const gap = Math.min(f.wy - 0.071, f.my - 0.071, f.y - depth)
    const scale = clamp(gain, 0, 1) * smooth(clamp((gap - 0.012) / 0.12, 0, 1))
    if (!scale) return actual

    const tucked = inside(q, c.piece, held)
    const offset = this.state.map(
      ({ displayed }) => maxFlex * Math.tanh(displayed / (maxFlex * RAD)) * scale,
    )
    const valid = (a: Pose) => (!tucked || inside(a, c.piece, held)) && !blocked(a, c, held)
    // Trim only the elastic offset at a stop or a planned bumper crossing.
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
    const before = stretch(b.tilted, a.tilted, h / this.interval)
    const after = stretch(b.tilted, d.tilted, h / dt)
    const turn = d.yaw - a.yaw
    const omega = Math.atan2(Math.sin(turn), Math.cos(turn)) / (2 * h)
    const { arm } = dynamics(c, held, before, b.tilted, after, h, b.yaw, omega)
    const heave = ((d.height - b.height) / dt - (b.height - a.height) / this.interval) / h
    for (const [i, { k, inertia, damping }] of joints.entries()) {
      const s = this.state[i]
      const { torque, gravity } = arm[i]
      // Assume 90% gravity compensation. Gravity torque / g is the first
      // moment of the downstream mass, also the lever for vertical shocks.
      const load = torque - 0.9 * gravity + (gravity * heave) / 9.80665
      const equilibrium = s.slack * RAD - load / k
      // Exact constant-load solution of I x'' + 2ζ√(kI) x' + k x = 0
      // about equilibrium. No frame-dependent damping or Euler stability limit.
      const w2 = k / (inertia * c.massScale)
      const decay = damping * Math.sqrt(w2)
      const w = Math.sqrt(w2 - decay * decay)
      // Torque samples cover successive frame midpoints. Predict the remaining
      // half frame for display only, so changing frame rate does not add lag.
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
    }
  }
}
