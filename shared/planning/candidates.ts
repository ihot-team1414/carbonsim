// Compute estimates once per candidate, preserving the original order on
// a complete tie. A drive with infinite duration has zero estimated rate.
export function rankByRate<T>(
  candidates: readonly T[],
  gain: (candidate: T) => number,
  seconds: (candidate: T) => number,
): T[] {
  return candidates
    .map((candidate) => {
      const value = gain(candidate)
      const time = seconds(candidate)
      if (!Number.isFinite(value) || !(time >= 0)) throw new RangeError('Invalid rate estimate.')
      // A zero-cost no-op has zero rate. A positive instant gain still wins.
      return { candidate, value, time, rate: value === 0 ? 0 : value / time }
    })
    .sort((a, b) => b.rate - a.rate || b.value - a.value || a.time - b.time)
    .map(({ candidate }) => candidate)
}

// Run expensive solves lazily. Nullish results reject a candidate. A
// season can also explicitly classify which thrown errors are retryable.
export function firstFeasible<T, R>(
  candidates: Iterable<T>,
  tryPlan: (candidate: T) => R | null | undefined,
  retry?: (error: unknown, candidate: T) => boolean,
): R | undefined {
  for (const candidate of candidates) {
    try {
      const plan = tryPlan(candidate)
      if (plan != null) return plan
    } catch (error) {
      if (!retry?.(error, candidate)) throw error
    }
  }
}
