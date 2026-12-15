import type { Body } from '../../shared/physics'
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
    freeRail = false,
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
    // A lone supplier can use the outer edge. An opponent at the
    // inside foot can close the Stage exit long before we cross it.
    const holdsRail = guards.some(
      (g) =>
        g.seenX > 9.24 &&
        g.seenZ > 5.34 &&
        (!freeRail || (g.seenX > 10.1 && Math.min(g.seenZ, g.z) > 6.35)),
    )
    if (truss && holdsRail) {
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

// Work in the runner's local X direction. A block on the way to the
// Source is just as expensive as one on the loaded trip home.
export class SourceDuel {
  private tracks = [new Motion(), new Motion(), new Motion()]
  private loaded?: boolean
  private move?: { edge: number; until: number; fakeUntil: number }
  private bypass = 0
  private retry = 0
  private queue?: number
  private around = false
  private clearRun = false
  options: DecisionPoint[] = []

  begin(now: number, loaded: boolean) {
    this.options = []
    if (this.loaded !== loaded) {
      this.loaded = loaded
      this.move = undefined
      this.queue = undefined
      this.bypass = this.retry = 0
      this.around = false
      if (!loaded) this.clearRun = false
    }
    if (now >= this.bypass) this.bypass = 0
  }

  get cutting() {
    return this.bypass > 0
  }
  get canReturn() {
    return this.clearRun
  }

  // A partner using the truss has priority. Show the rail briefly and
  // stagger the entry. If they stay in the gap, take the rail instead.
  merge(now: number, side: Alliance, waiting: boolean) {
    if (!waiting) return 'cut'
    this.queue ??= now
    const delay = now - this.queue
    if (delay >= 0.84) return 'rail'
    this.options = [{ x: X(side, 11.53), z: 4.18, label: 'Stage reserved', chosen: false }]
    return delay < 0.22
      ? { label: 'Feint on rail', p: { x: X(side, 13.36), z: 7.48 } }
      : { label: 'Stagger at truss', p: { x: X(side, 13.53), z: 5.62 } }
  }

  steer(
    now: number,
    side: Alliance,
    b: Body,
    frame: ReturnType<Sight['snapshot']>,
    reserve: boolean,
  ) {
    const loaded = this.loaded
    const x = X(side, b.x)
    const dir = loaded ? -1 : 1
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    const plan = (label: string, ...path: XZ[]) => ({ label, path })
    const inner = now < ENDGAME_START - 4 || x < 9.85 ? 6.22 : 6.87,
      outer = 7.58
    if (!frame || now - frame.time > 0.25) {
      this.bypass = 0
      this.move = undefined
      return
    }
    const rivals = this.tracks.flatMap((motion, i) => {
      const track = motion.sample(frame.centers[i + 1], frame.time)
      if (!track) return []
      const vx = sign(side) * track.vx,
        vz = track.vz
      const age = now - frame.time
      const dx = (X(side, track.p.x) + vx * age - x) * dir
      const z = track.p.z + vz * age
      const closing = (sign(side) * b.vx - vx) * dir
      const t = Math.min(0.42, Math.max(0.14, (dx - 1) / Math.max(2, closing)))
      return [{ dx, z, closing, vz, cross: z + vz * t, x: x + dir * dx }]
    })
    const guard = rivals
      .filter((r) => r.dx > -0.4 && r.dx < 3.35 && r.z > 5.68 && r.x > 8.4)
      .sort((a, c) => a.dx - c.dx)[0]
    const late = now >= ENDGAME_START
    const open = late
      ? now < ENDGAME_START + 5 &&
        !rivals.some((r) => r.x > 8 && r.x < 14.5 && r.z > 2.65 && r.z < 5.9)
      : now < ENDGAME_START - 10 &&
        !rivals.some((r) => r.x > 9.2 && r.x < 12.75 && r.z > 3.3 && r.z < 5.1)
    if (
      !loaded &&
      !this.bypass &&
      x < 10.05 &&
      x > 7.35 &&
      b.z > 5.95 &&
      guard &&
      open &&
      !reserve
    ) {
      this.bypass = now + 3.3
    }
    if (this.bypass) {
      // Read the guard before crossing protected tape. When it follows
      // the cut, keep going around the far foot on the Amp side.
      if (
        late &&
        !this.around &&
        x < 9.96 &&
        b.z < 4.25 &&
        rivals.some(
          (r) => r.x > 7.8 && r.x < 13.5 && r.z + Math.min(0, r.vz) * 0.36 < 5.68 && r.z > 2.6,
        )
      ) {
        this.bypass = now + 4.5
        this.around = true
      }
      if (this.around && x < 13.65) {
        const path = [point(14.38, 1.63), point(14.48, 5.78)]
        // A shove can carry us just past x=10 while still beside the
        // protected foot. Retain the outside gate until we clear it.
        if (x < 10.85 && b.z > 2.12) path.unshift(point(9.36, 1.48))
        return plan('Round pursuing guard', ...path)
      }
      if (x > 12.87 || (x > 10.2 && x < 11.63 && b.z > 5.1)) {
        this.clearRun = late && !this.around && x > 12.87
        this.bypass = 0
      } else {
        this.options.push({ ...point(11.85, 7.4), label: 'Guarded rail', chosen: false })
        const path = [point(13.14, 6.55)]
        if (x < 11.47) path.unshift(point(12.35, 4.15))
        if (x < 10.12 && b.z > (late ? 4.35 : 4.95)) path.unshift(point(9.58, 4.14))
        return plan('Bypass rail guard', ...path)
      }
    }
    if (b.z < 5.92 || (loaded ? x < 10.25 || x > 14.6 : x < 7.4 || x > 12.34)) return
    if (this.move && now >= this.move.until) this.move = undefined
    if (!this.move && guard && now >= this.retry) {
      const middle = (inner + outer) / 2
      const edge = guard.cross > middle ? inner : outer
      // Show the short side only if the defender is square and there is
      // braking room. A moving guard has already committed to a side.
      const fake =
        guard.dx > 1.85 &&
        guard.closing < 2.5 &&
        Math.abs(guard.vz) < 0.9 &&
        Math.abs(guard.z - middle) < 0.43
      this.move = { edge, until: now + 1.15, fakeUntil: fake ? now + 0.19 : 0 }
      this.retry = now + 2.55
    }
    const move = this.move
    if (!move) return
    if (move.fakeUntil > now && guard && Math.abs(guard.vz) > 1) {
      move.fakeUntil = 0
      move.edge = guard.vz > 0 ? inner : outer
    }
    const fake = move.fakeUntil > now
    const z = fake ? inner + outer - move.edge : move.edge
    const goal = point(loaded ? 9.78 : 13.42, z)
    this.options.push({
      ...point(x + dir * 1.1, inner + outer - z),
      label: 'Other edge',
      chosen: false,
    })
    if (fake)
      return plan('Feint on rail', point(x + dir * 0.82, z), point(x + dir * 1.7, move.edge))
    if (!guard || guard.dx < 0.02) return plan('Accelerate past guard', goal)
    // Roll along the bumper while gaining lateral separation, then
    // accelerate into the space the guard is leaving.
    const offset = (b.z - guard.z) * Math.sign(z - (inner + outer) / 2)
    const advance =
      guard.dx < 1.4 && offset < 0.78
        ? Math.max(0.06, guard.dx - 1.05 + Math.max(0, offset) * 0.86)
        : Math.max(1.18, guard.dx - 0.48)
    if (Math.abs(b.z - z) > 0.14) return plan('Roll past guard', point(x + dir * advance, z), goal)
    return plan('Accelerate past guard', goal)
  }
}
