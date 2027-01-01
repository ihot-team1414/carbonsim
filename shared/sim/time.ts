// Simulation seconds. A shorter final step lands exactly on a requested event.
export const STEP_SECONDS = 1 / 180

export function fixedSteps(
  seconds: number,
  step: (dt: number, offset: number) => void,
  stepSeconds = STEP_SECONDS,
) {
  if (!Number.isFinite(seconds)) throw new RangeError('Expected a finite duration')
  if (!Number.isFinite(stepSeconds) || stepSeconds <= 0)
    throw new RangeError('Expected a positive step')
  if (seconds <= 0) return
  const whole = Math.floor(seconds / stepSeconds)
  if (!Number.isSafeInteger(whole)) throw new RangeError('Too many simulation steps')
  for (let i = 0; i < whole; i++) step(stepSeconds, i * stepSeconds)
  const offset = whole * stepSeconds
  // n / rate and n * (1 / rate) can differ by one rounding unit.
  const tail = seconds - offset
  if (tail > Number.EPSILON * seconds) step(Math.min(stepSeconds, tail), offset)
}

// Each command has a local cursor. Advance the origin by the time actually
// played when handing off to the next command. Seeking alone changes nothing.
export class SimClock {
  private start = 0

  reset(cursor = 0) {
    if (!Number.isFinite(cursor)) throw new RangeError('Expected a finite cursor')
    this.start = -cursor
  }

  advance(seconds: number) {
    this.start = this.timeAt(seconds)
  }

  timeAt(cursor = 0) {
    const time = this.start + cursor
    if (!Number.isFinite(time)) throw new RangeError('Expected a finite time')
    return time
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
  if (!Number.isFinite(elapsed)) throw new RangeError('Expected a finite time')
  const now = Math.max(0, elapsed)
  // Compare to the actual horn. Dividing (3 * 0.1) by 0.1 rounds above 3.
  const whole = Math.floor(now / duration)
  const period = Math.max(1, now > whole * duration ? whole + 1 : whole)
  if (!Number.isSafeInteger(period)) throw new RangeError('Too many periods')
  const start = (period - 1) * duration
  const local = now === period * duration ? duration : Math.min(duration, now - start)
  return { period, start, elapsed: local, remaining: duration - local }
}

// Keep the cursor on the absolute clock for comparisons, then report event
// times relative to the displayed period. Rewinding re-evaluates both counts.
export function periodEvents(events: readonly number[], elapsed: number, duration: number) {
  const now = Math.max(0, elapsed)
  const cursor = periodAt(elapsed, duration)
  const { period, start } = cursor
  const times = events
    .filter((t) => (period === 1 ? t >= 0 : t > start) && t <= now)
    .map((t) => (t === now ? cursor.elapsed : t - start))
  const previous =
    period === 1
      ? undefined
      : events.filter((t) => t <= start && (period === 2 ? t >= 0 : t > (period - 2) * duration))
          .length
  return { ...cursor, times, previous }
}
