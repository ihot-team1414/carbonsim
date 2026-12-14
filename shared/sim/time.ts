// Simulation seconds. A shorter final step lands exactly on a requested event.
export const STEP_SECONDS = 1 / 180

export function fixedSteps(seconds: number, step: (dt: number, offset: number) => void) {
  if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite duration')
  if (seconds <= 0) return
  const whole = Math.floor(seconds / STEP_SECONDS)
  for (let i = 0; i < whole; i++) step(STEP_SECONDS, i * STEP_SECONDS)
  const offset = whole * STEP_SECONDS
  if (seconds > offset) step(Math.min(STEP_SECONDS, seconds - offset), offset)
}

// Each command has a local cursor. Advance the origin by the time actually
// played when handing off to the next command. Seeking alone changes nothing.
export class SimClock {
  private start = 0

  reset(cursor = 0) {
    this.start = -cursor
  }

  advance(seconds: number) {
    this.start += seconds
  }

  timeAt(cursor = 0) {
    return this.start + cursor
  }

  bookmark() {
    const start = this.start
    return () => {
      this.start = start
    }
  }
}

// Consecutive equal periods include their ending horn. Only period one
// includes its opening instant, so no event can belong to two periods.
export function periodAt(elapsed: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new RangeError('Expected a positive period')
  const now = Math.max(0, elapsed)
  const period = Math.max(1, Math.ceil(now / duration))
  const start = (period - 1) * duration
  return { period, start, elapsed: now - start, remaining: Math.max(0, duration - (now - start)) }
}

// Keep the cursor on the absolute clock for comparisons, then report event
// times relative to the displayed period. Rewinding re-evaluates both counts.
export function periodEvents(events: readonly number[], elapsed: number, duration: number) {
  const now = Math.max(0, elapsed)
  const cursor = periodAt(now, duration)
  const { period, start } = cursor
  const times = events
    .filter((t) => (period === 1 ? t >= 0 : t > start) && t <= now)
    .map((t) => t - start)
  const previous =
    period === 1
      ? undefined
      : events.filter((t) => t <= start && (period === 2 ? t >= 0 : t > start - duration)).length
  return { ...cursor, times, previous }
}
