import type { Center } from './field'

export const framePeriod = 1 / 20
export const latency = 0.08
export type CameraTiming = { framePeriod?: number; latency?: number }

// Use one simulated clock for scheduled exposures and actual delivery.
// A physics sample taken just after a tick still incurs the full delay.
export class CameraClock {
  readonly period: number
  readonly latency: number

  constructor(
    timing: CameraTiming,
    readonly elapsed = 0,
  ) {
    this.period = timing.framePeriod ?? framePeriod
    this.latency = timing.latency ?? latency
    if (!Number.isFinite(elapsed)) throw new RangeError('Expected a finite camera origin')
    if (!Number.isFinite(this.period) || this.period <= 0)
      throw new RangeError('Expected a positive camera frame period')
    if (!Number.isFinite(this.latency) || this.latency < 0)
      throw new RangeError('Expected a nonnegative camera latency')
  }

  tick(time: number, delay = 0) {
    // A sensor with no previous exposure can compare against -Infinity.
    if (time === -Infinity) return -Infinity
    const tick = Math.floor((time + this.elapsed - delay) / this.period + 1e-9)
    if (!Number.isSafeInteger(tick)) throw new RangeError('Invalid camera tick')
    return tick
  }

  delivered(time: number, now: number, delay = this.latency) {
    // Scale the rounding tolerance to the timestamps so short delays remain causal.
    const scale = Math.max(Math.abs(time), Math.abs(now), Math.abs(this.elapsed), delay)
    return time <= now - delay + 4 * Number.EPSILON * scale
  }
}

export type CenterFrame = { time: number; centers: (Center | undefined)[] }

function copyCenters(centers: readonly (Center | undefined)[]) {
  return centers.map((p) => p && { x: p.x, z: p.z })
}

// Record in simulation order. The caller supplies visible centres in stable
// slots and leaves hidden or absent objects undefined. Keep the latest
// delivered frame and pending exposures, independent of the live bodies.
export class DelayedCenters {
  private readonly clock: CameraClock
  private readonly frames: CenterFrame[] = []
  private lastTick?: number

  constructor(timing: CameraTiming = {}) {
    this.clock = new CameraClock(timing)
  }

  record(time: number, centers: readonly (Center | undefined)[]) {
    const tick = this.clock.tick(time)
    if (tick === this.lastTick) return
    this.lastTick = tick
    while (this.frames.length > 1 && this.clock.delivered(this.frames[1].time, time))
      this.frames.shift()
    this.frames.push({ time, centers: copyCenters(centers) })
  }

  snapshot(now: number): CenterFrame | undefined {
    const frame = this.frames.findLast((f) => this.clock.delivered(f.time, now))
    if (frame) return { time: frame.time, centers: copyCenters(frame.centers) }
  }
}
