import { Motion, type Sight } from './vision'
import { sign, X, type Alliance, type XZ } from './field'
import type { DecisionPoint } from './types'
import { ENDGAME_START } from './rules'

type LaneChoice = { cut: false; lane: number } | { cut: true; lane: number; wide: boolean }

// A loaded runner sees the guard's crossing before reaching the Wing.
// Compare the two rail edges and the truss entrance on delivered frames.
// Each choice lasts through the turn, even if the defender follows it.
export class PassLane {
  private tracks = [new Motion(), new Motion(), new Motion()]
  private edge?: number
  private until = 0
  options: DecisionPoint[] = []
  reset() {
    this.edge = undefined
    this.until = 0
    this.options = []
  }
  choose(
    now: number,
    side: Alliance,
    b: XZ,
    lane: number,
    frame: ReturnType<Sight['snapshot']>,
    solo: boolean,
    stageReserved = false,
  ): LaneChoice | undefined {
    this.options = []
    const x = X(side, b.x)
    if (!frame || now - frame.time > 0.25 || x < 8.25 || b.z < 5.62) return
    // Hold the selected approach through braking. Chasing a guard
    // across the rail during spin-up spoils the release.
    if (x < 10.45) return { cut: false, lane: this.edge ?? lane }
    const [partner, ...others] = frame.centers
    const predicted = others.flatMap((p, i) => {
      const track = this.tracks[i]?.sample(p, frame.time)
      if (!track) return []
      const { vx, vz } = track
      const dx = X(side, track.p.x)
      const t = Math.min(0.5, now - frame.time + Math.max(0, x - dx - 1) / 5)
      return [
        {
          seenX: dx,
          seenZ: track.p.z,
          x: dx + sign(side) * vx * t,
          z: track.p.z + vz * t,
          vx: sign(side) * vx,
        },
      ]
    })
    const guards = predicted.filter((r) => r.x > 9.24 && r.x < x + 0.32 && r.z > 5.34)
    if (!guards.length && this.edge === undefined) return
    const blocked = predicted.some((r) => r.x > 9.2 && r.x < 12.65 && r.z > 3.32 && r.z < 5.08)
    // A loaded inside supplier has priority at the merge. It can clear
    // before we arrive if it is already downfield of the entry post.
    const reserved = !solo && partner && X(side, partner.x) > 11.34 && partner.z > 3.4
    const truss = now < ENDGAME_START - 10 && x > 12.35 && !reserved && !blocked
    if (truss && guards.some((g) => g.seenX > 9.24 && g.seenZ > 5.34)) {
      // In a split formation leave the inside approach free on the return
      // leg too. Keep the outside line until clear of the entrance, then
      // choose a rail edge using the latest delivered guard position.
      if (stageReserved) {
        this.options.push({ x: X(side, 11.53), z: 4.18, label: 'Stage reserved', chosen: false })
        return { cut: false, lane }
      }
      this.options.push({ x: X(side, 10), z: lane, label: 'Guarded rail', chosen: false })
      // A robot coming out to meet us can reach the diagonal while
      // we turn. A passer already leaving toward midfield rarely can.
      const wide =
        !solo || guards.some((g) => g.seenX > 9.24 && g.vx > -0.6 && g.z > 6.8 && g.x < x - 1.65)
      return { cut: true, lane, wide }
    }
    // Avoid contact with a robot straddling protected Stage tape. A
    // small gap against the post can still cost a full Tech Foul.
    if (now >= ENDGAME_START && guards.some((g) => g.z < 7 && g.x < 12.9))
      return { cut: false, lane: 7.5 }
    const inner = now >= ENDGAME_START - 4 ? 6.88 : 6.29,
      outer = 7.48
    if (now >= this.until && guards.length) {
      const room = (z: number) =>
        Math.min(...guards.map((g) => Math.hypot(Math.max(0, 9.92 - g.x), z - g.z)))
      const best = room(inner) > room(outer) ? inner : outer
      if (this.edge === undefined || room(best) > room(this.edge) + 0.54) {
        this.edge = best
        this.until = now + 0.78
      }
    }
    const z = this.edge ?? lane
    this.options.push({
      x: X(side, 9.92),
      z: z === inner ? outer : inner,
      label: 'Other lane',
      chosen: false,
    })
    return { cut: false, lane: z }
  }
}
