import { trafficRisk, type Forecast } from './avoidance'
import type { Plan } from './motion'
import type { Base } from './physics'
import { draw } from './variation'

// Spawn the six robots without intersecting bumpers. Only consider their
// positions at the proposed start, never how a later crossing would go.
export function openingTime(
  seed: number,
  at: Forecast,
  period: number,
  base: Base,
  fallback: number,
  plan?: Plan,
): number {
  if (!seed) return fallback
  const forward = period / 2 - 1.8 - (plan?.total ?? 2.5)
  if (forward <= 0) return fallback
  const phase = draw(seed, 7)
  const stride = (Math.sqrt(5) - 1) / 2
  let best = -Infinity,
    time = fallback
  for (let i = 0; i < 64; i++) {
    const start = ((phase + i * stride) % 1) * forward
    const gap = trafficRisk(base, at(start))
    if (gap > 0.3) return start
    if (gap > best) {
      best = gap
      time = start
    }
  }
  return time
}
