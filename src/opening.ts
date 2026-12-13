import { trafficRisk, type Forecast, type Robot } from './avoidance'
import type { Plan } from './motion'
import type { Base } from './physics'
import { draw } from './variation'

// Choose one epoch for all five tracks. Live has no route yet, so leave
// the driver room to stand still. Auto already has a plan before routing.
export function openingTime(
  seed: number,
  at: Forecast,
  period: number,
  base: Base,
  fallback: number,
  plan?: Plan,
): number {
  if (!seed) return fallback
  const dt = 0.1
  const duration = plan?.total ?? 2.5
  // The Zebra clock starts 1.8 s into the recording, then reflects at
  // each end. Try to fit the entire first trip before the first reversal.
  const forward = Math.floor((period / 2 - 1.8 - duration) / dt)
  if (forward < 1) return fallback

  // Include the same time at the scoring dock as pathGap. In open carpet
  // the router can bend around a close pass. Keep the timed toss clearer.
  const end =
    plan && Number.isFinite(plan.settled) ? Math.max(duration, plan.settled + 1.28) : duration
  const path = []
  for (let i = 0; i * dt <= end; i++) {
    const t = i * dt
    const s = plan?.sample(t)
    const pose = s ? { x: s.q[3], z: s.q[4], yaw: s.yaw } : base
    const crossing = plan && s && t > 2 && t > plan.grab && s.speed > 2.65
    const margin = crossing ? (plan.incoming ? 0 : -0.18) : 0.18
    // A late pickup shifts both legs of a toss. Prefer a clear way out
    // when the router will have to work around traffic on at least one leg.
    const weight = plan && t < plan.driveStart ? 2 : 1
    path.push({ pose, margin, weight })
  }

  // A golden-ratio step spreads early probes around the recording. The
  // fractional tick varies with the seed but is shared by every candidate,
  // so overlapping windows only evaluate each five-robot frame once.
  const phase = draw(seed, 7)
  const offset = draw(seed, 8) * dt
  const stride = (Math.sqrt(5) - 1) / 2
  const frames: Robot[][] = []
  let best = -Infinity
  let time = fallback
  for (const [first, count] of [
    [0, forward],
    [forward, Math.floor(period / dt) - forward],
  ]) {
    for (let i = 0; i < 144; i++) {
      const start = first + Math.floor(((phase + i * stride) % 1) * count)
      let score = 1
      for (let j = 0; j < path.length; j++) {
        const peers = (frames[start + j] ??= at(offset + (start + j) * dt))
        const { pose, margin, weight } = path[j]
        const gap = trafficRisk(pose, peers)
        // Leave the launch clear even if the route solver adds a hold.
        if (j * dt <= 1.5 && (gap < 0.15 || trafficRisk(base, peers) < 0.18)) {
          score = -Infinity
          break
        }
        score = Math.min(score, weight * (gap - margin))
        if (score <= best) break
      }
      // Take the first good window for variety. In dense traffic keep the
      // least obstructed launch for the full route and contact checks.
      if (score >= 0) return offset + start * dt
      if (score > best) {
        best = score
        time = offset + start * dt
      }
    }
  }
  return time
}
