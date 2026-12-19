import type { Body } from '../../../shared/physics'
import { trackTranslation, type Point } from '../../../shared/planning'
import { clamp } from '../kinematics'
import { zebraMatches } from '../zebra'

// A live robot has a different cycle clock from the recorded team. Match
// its progress on the real spline instead of advancing through a traffic jam.
const match = zebraMatches[0]
const tracks = match.teams.map((_, i) =>
  Array.from({ length: Math.round(match.period * 10) }, (_, k) => match.pose(i, k / 10)),
)
const { hypot, abs } = Math
export class ZebraPilot {
  private phase?: number
  private next = 0
  private ref?: ReturnType<typeof match.pose>
  constructor(private slot: number) {}
  reset() {
    this.ref = this.phase = undefined
    this.next = 0
  }
  follow(b: Body, waypoint: Point, time: number, speed: number) {
    const dx = waypoint[0] - b.x,
      dz = waypoint[1] - b.z
    const distance = hypot(dx, dz)
    if (distance < 1.25 || speed < 0.5) {
      this.reset()
      return
    }
    const x = dx / distance,
      z = dz / distance
    if (time >= this.next) {
      this.next = time + 0.08
      let best = Infinity,
        phase: number | undefined
      const track = tracks[this.slot]
      for (let k = 0; k < track.length; k++) {
        const p = track[k]
        const u = p.x - b.x,
          v = p.z - b.z
        if (abs(u) > 1.45 || abs(v) > 1.45) continue
        const tangent = hypot(p.vx, p.vz)
        if (tangent < 0.75) continue
        const forward = (p.vx * x + p.vz * z) / tangent
        if (forward < 0.65) continue
        const along = u * x + v * z,
          across = v * x - u * z
        if (abs(across) > 0.98 || abs(along) > 0.62) continue
        const jump = this.phase === undefined ? 0 : abs(k - this.phase)
        const cost =
          across * across +
          2 * along * along +
          (1 - forward) * 0.8 +
          (Math.min(jump, track.length - jump) > 5 ? 0.23 : 0)
        if (cost < best) {
          best = cost
          phase = k
        }
      }
      this.phase = phase
      this.ref = phase === undefined ? undefined : track[phase]
    }
    const p = this.ref
    if (!p) return
    // Use the solo simulator's velocity feedforward and bounded correction.
    // Keep the live route authoritative near rails, diversions and docks.
    const gain = speed / hypot(p.vx, p.vz)
    const v = trackTranslation(b, { x: p.x, z: p.z, vx: p.vx * gain, vz: p.vz * gain })
    const forward = v.vx * x + v.vz * z
    if (forward < 0.45 * speed) return
    const weight = clamp((distance - 1.25) / 1.8, 0, 1)
    const lateral = clamp((v.vz * x - v.vx * z) * weight, -0.32 * speed, 0.32 * speed)
    const cruise = Math.sqrt(speed * speed - lateral * lateral)
    return { vx: cruise * x - lateral * z, vz: cruise * z + lateral * x }
  }
}
