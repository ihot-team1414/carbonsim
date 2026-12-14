import { CameraClock, type CameraTiming } from './camera'
import type { Center, Odometry, Pose } from './field'
import { draw } from './random'

// Use camera poses, never the derivative of a recording or another robot's
// command. The field projection is supplied by the game when there are walls.
export const cameraRange = 7.5
export const horizon = 1.6

export type ForecastOptions = {
  horizon?: number
  fitField?: (center: Center) => void
}
export type PerceptionOptions = CameraTiming & ForecastOptions & { cameraRange?: number }
export type Robot = Odometry & { uncertainty?: number }
export type Forecast = (seconds: number) => Robot[]

const history = 12
const coast = 0.3
const { abs, atan2, cos, exp, hypot, min, max, sin } = Math
export type View = { own: Pose; peers: readonly Pose[] }
type Reading = Pose & { time: number; sigma: number }
export type CameraMemory = {
  seed: number
  elapsed: number
  frames: [number, (Reading | undefined)[]][]
}
export type Track = Robot & {
  index: number
  stationary?: Pose
  ax?: number
  az?: number
  seen: number
  omega: number
  uncertainty: number
}

// For a tight pass beside a parked bumper, a tiny apparent velocity
// error can move its predicted position across the entire aisle. Offer
// a second, static estimate only while recent camera readings agree.
function stationaryPose(samples: Reading[], age: number, speed: number, omega: number) {
  if (age >= 0.15 || samples.length < 8 || abs(omega) >= 0.68) return
  // Differentiating noisy positions exaggerates apparent speed at range.
  // Allow for that error over 125 ms, but keep the same 10 cm spread
  // limit on the positions themselves at every distance.
  const speedLimit = 0.74 + 8 * max(0, samples[0].sigma - 0.02)
  if (speed >= speedLimit) return
  const heading = samples[0].yaw
  let x = 0,
    z = 0,
    angle = 0
  for (const r of samples) {
    x += r.x
    z += r.z
    angle += atan2(sin(r.yaw - heading), cos(r.yaw - heading))
  }
  x /= samples.length
  z /= samples.length
  const yaw = heading + angle / samples.length
  for (const r of samples) {
    if (hypot(r.x - x, r.z - z) >= 0.1 || cos(r.yaw - yaw) < cos(0.17)) return
  }
  return { x, z, yaw }
}
export type Estimate = { time: number; tracks: Track[]; predict: Forecast }

export function visible(view: View, target: Center, range: number, limit = cameraRange) {
  if (range > limit) return false
  // A closer bumper can mask a detection in a low, wide-angle camera.
  const x = target.x - view.own.x,
    z = target.z - view.own.z
  for (const b of view.peers) {
    const dx = b.x - view.own.x,
      dz = b.z - view.own.z
    const along = dx * x + dz * z
    if (along <= 0 || along > range * (range - 0.55)) continue
    if (abs(dx * z - dz * x) < 0.32 * range) return false
  }
  return true
}

function exposure(view: View, tick: number, seed: number, time: number, limit: number) {
  return view.peers.map((b, index): Reading | undefined => {
    const range = hypot(b.x - view.own.x, b.z - view.own.z)
    if (!visible(view, b, range, limit)) return
    // A small persistent calibration error plus independent range-dependent
    // measurement error. Index represents a tracked identity across frames.
    const id = (seed ^ Math.imul(index + 1, 0x45d9f3b)) >>> 0
    const noise = (axis: number) => draw(id, tick * 8 + axis) + draw(id, tick * 8 + axis + 3) - 1
    const sigma = 0.012 + 0.005 * range
    return {
      time,
      x: b.x + 0.04 * (draw(id, -13) - 0.5) + 2.4 * sigma * noise(0),
      z: b.z + 0.04 * (draw(id, -12) - 0.5) + 2.4 * sigma * noise(1),
      yaw: b.yaw + (0.055 + 0.014 * range) * noise(2),
      sigma,
    }
  })
}

function estimate(
  index: number,
  samples: Reading[],
  now: number,
  latency: number,
): Track | undefined {
  const latest = samples[0]
  if (!latest || now - latest.time > coast + latency) return
  // Fit each field axis independently. Swerve robots can strafe without
  // turning. Fit the unwrapped heading separately from the direction of travel.
  let w = 0,
    dt = 0,
    dt2 = 0,
    x = 0,
    z = 0,
    a = 0,
    xt = 0,
    zt = 0,
    at = 0
  let heading = latest.yaw
  let dt3 = 0,
    dt4 = 0,
    xt2 = 0,
    zt2 = 0
  for (const r of samples) {
    const t = r.time - latest.time
    const weight = exp(6 * t)
    heading += atan2(sin(r.yaw - heading), cos(r.yaw - heading))
    w += weight
    dt += weight * t
    dt2 += weight * t * t
    dt3 += weight * t ** 3
    dt4 += weight * t ** 4
    xt2 += weight * t * t * r.x
    zt2 += weight * t * t * r.z
    x += weight * r.x
    z += weight * r.z
    a += weight * heading
    xt += weight * t * r.x
    zt += weight * t * r.z
    at += weight * t * heading
  }
  const denominator = dt2 - (dt * dt) / w
  const slope = (sum: number, product: number) =>
    denominator > 0.002 ? (product - (dt * sum) / w) / denominator : 0
  // Fit curvature only to the extent supported by the observations.
  // A prior on acceleration suppresses spurious turns in a few noisy frames.
  const m = dt / w,
    q = dt2 / w
  const d = denominator > 0.002 ? (dt3 - m * dt2) / denominator : 0
  const variance = dt4 - q * dt2 - d * (dt3 - m * dt2) + (latest.sigma / 1.15) ** 2
  const quadratic = (sum: number, product: number, squared: number) =>
    (squared - q * sum - d * (product - m * sum)) / variance
  const x2 = quadratic(x, xt, xt2),
    z2 = quadratic(z, zt, zt2)
  const age = now - latest.time
  const advance = min(0.16, age)
  const tx = slope(x, xt) - d * x2,
    tz = slope(z, zt) - d * z2
  let vx = tx + 2 * advance * x2,
    vz = tz + 2 * advance * z2
  const omega = max(-5, min(5, slope(a, at)))
  const speed = hypot(vx, vz)
  // A newly seen robot has a position before it has a usable velocity.
  const confidence = min(1, denominator / 0.025)
  const scale = speed < 0.13 ? 0 : confidence * min(1, 5.4 / speed)
  vx *= scale
  vz *= scale
  const ahead = age - dt / w
  return {
    index,
    stationary: stationaryPose(samples, age, speed, omega),
    // Retain fitted acceleration for short-range decisions.
    // Long-range forecasts still coast instead of integrating noisy
    // second derivatives for the entire steering horizon.
    ax: 2 * x2 * scale,
    az: 2 * z2 * scale,
    seen: latest.time,
    x: x / w + scale * (tx * ahead + x2 * (age ** 2 - q)),
    z: z / w + scale * (tz * ahead + z2 * (age ** 2 - q)),
    yaw: a / w + omega * ahead,
    vx,
    vz,
    omega,
    uncertainty: min(
      0.32,
      latest.sigma * 1.5 + 0.14 * (1 - confidence) + max(0, age - latency) * 0.65,
    ),
  }
}

// A frozen estimate is safe to hand to an optimizer. Its closure has no
// access to camera frames, the replay clock or the simulator's velocity.
export function forecast(
  tracks: readonly Track[],
  time = 0,
  { horizon: duration = horizon, fitField }: ForecastOptions = {},
): Forecast {
  return (at) => {
    const dt = max(0, at - time)
    if (dt > duration + 1e-9) return []
    const coast = min(dt, 0.65)
    const gain = exp(-1.6 * (dt - coast))
    const travel = coast + (1 - gain) / 1.6
    return tracks.map((b) => {
      const q = {
        x: b.x + b.vx * travel,
        z: b.z + b.vz * travel,
        yaw: b.yaw + (b.omega * (1 - exp(-2 * dt))) / 2,
        vx: b.vx * gain,
        vz: b.vz * gain,
        uncertainty: min(0.53, b.uncertainty + 0.38 * dt + 0.18 * dt * dt),
      }
      fitField?.(q)
      return q
    })
  }
}

// Presentation only. Move old observations to the same instant before
// blending velocities. A robot driving straight stays in sync with its cone.
// Never carry a missing identity through an occlusion or a recording change.
export function blendEstimate(
  before: Estimate,
  after: Estimate,
  now: number,
  weight: number,
  options?: ForecastOptions,
): Estimate {
  const tracks = after.tracks.map((b) => {
    const a = before.tracks.find((r) => r.index === b.index) ?? b
    const mix = (x: number, y: number) => x + (y - x) * weight
    const dt = now - (a === b ? after.time : before.time)
    return {
      ...b,
      x: mix(a.x + a.vx * dt, b.x + b.vx * (now - after.time)),
      z: mix(a.z + a.vz * dt, b.z + b.vz * (now - after.time)),
      vx: mix(a.vx, b.vx),
      vz: mix(a.vz, b.vz),
      uncertainty: mix(a.uncertainty, b.uncertainty),
    }
  })
  return { time: now, tracks, predict: forecast(tracks, now, options) }
}

export class Perception {
  private readonly frames: Map<number, ReturnType<typeof exposure>>
  private readonly clock: CameraClock
  private readonly retention: number
  private readonly seed: number
  private readonly range: number
  private readonly prediction: ForecastOptions

  constructor(seed = 0, prior?: CameraMemory, options: PerceptionOptions = {}) {
    this.seed = prior?.seed ?? seed
    this.frames = new Map(prior?.frames)
    this.clock = new CameraClock(options, prior?.elapsed)
    // The fit needs a complete history plus exposures still in flight.
    this.retention = history + Math.ceil(this.clock.latency / this.clock.period) + 1
    this.range = options.cameraRange ?? cameraRange
    this.prediction = { horizon: options.horizon, fitField: options.fitField }
  }

  // Keep the noisy readings (including undelivered exposures) on the
  // camera clock when a new drive resets its local clock to zero.
  memory(at: number, origin = at): CameraMemory {
    const tick = this.clock.tick(at)
    return {
      seed: this.seed,
      elapsed: this.clock.elapsed + origin,
      frames: [...this.frames]
        .filter(([i]) => i <= tick && i >= tick - this.retention)
        .map(([i, frame]) => [i, frame.map((r) => r && { ...r, time: r.time - origin })]),
    }
  }

  // Live driving sends actual simulated views, including movement due to
  // impacts. Publish at most one exposure per camera tick. Use the first
  // physics sample on or after the exposure and retain its actual timestamp.
  record(time: number, view: View) {
    const tick = this.clock.tick(time)
    if (this.frames.has(tick)) return
    this.frames.set(tick, exposure(view, tick, this.seed, time, this.range))
    for (const i of this.frames.keys()) if (i < tick - this.retention) this.frames.delete(i)
  }

  // The world supplies a short ring of historical frames. Seeking backwards
  // can rebuild a snapshot, but a forecast cannot pull even one future frame.
  snapshot(now: number, view?: (seconds: number) => View): Estimate {
    const last = this.clock.tick(now, this.clock.latency)
    const series: Reading[][] = []
    for (let tick = last; tick > last - history; tick--) {
      let frame = this.frames.get(tick)
      if (!frame && view) {
        const time = tick * this.clock.period - this.clock.elapsed
        frame = exposure(view(time), tick, this.seed, time, this.range)
        this.frames.set(tick, frame)
      }
      if (!frame) continue
      for (let i = 0; i < frame.length; i++) {
        const r = frame[i]
        if (r && this.clock.delivered(r.time, now)) (series[i] ??= []).push(r)
      }
    }
    for (const tick of this.frames.keys())
      if (tick <= last - history || (view && tick > last)) this.frames.delete(tick)
    const tracks: Track[] = []
    series.forEach((samples, i) => {
      const track = estimate(i, samples, now, this.clock.latency)
      if (track) tracks.push(track)
    })
    return { time: now, tracks, predict: forecast(tracks, now, this.prediction) }
  }
}
