import { Sight } from './vision'
import { defaultLimits } from '../../shared/physics'
import { X, sign, LENGTH, type XZ } from './field'
import { SHOOTER, shotMargin } from './notes'
import type { Player } from './robot'
import { ENDGAME_START, MATCH_SECONDS, type Match2024 } from './rules'
import { cycleProfiles, type Variant } from './strategy'
import type { Command2024, Note } from './types'
import { canFeedHome, opponent, pocket } from './zones'

const { hypot, atan2, min, max, cos, PI } = Math
export type Relay = 'midfield' | 'wing'
type Drive = (label: string, point: XZ, yaw?: number, cap?: number) => Command2024
const dist = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)

// Standard vision needs two delivered positions to estimate a crossing.
// Overpowered gets the current horizontal velocity on its first sample.
export class Incoming {
  private camera: Sight
  constructor(perfect = false) {
    this.camera = new Sight(perfect)
  }
  private previous?: ReturnType<Sight['snapshot']>
  private last?: { time: number; z: number; vz: number; vx: number }
  // Flight height is unavailable. Use the lane crossing to estimate
  // a landing band, then drive through the drop with the rollers open.
  approach(time: number) {
    const track = this.last
    if (!track || time >= track.time + 0.35) return
    const x = track.z > 2 ? 14.08 : track.z < 1.4 ? 13.8 : 14.45
    const z = max(1.27, min(2.78, track.z + ((x - 13.64) * track.vz) / track.vx))
    const touchdown = track.time + (x - 13.64) / track.vx
    const progress = max(0, min(1, (time - touchdown + 0.28) / 0.38))
    return { x: x - 1.27 + 1.22 * progress, z: z + 0.13, turn: z < 1.48 ? -0.35 : 0 }
  }
  observe(time: number, player: Player, notes: readonly Note[]) {
    this.camera.record(
      time,
      notes.map((n) =>
        n.state === 'flight' && this.camera.visible(player.body, n) ? n : undefined,
      ),
    )
  }
  predict(time: number, player: Player) {
    const frame = this.camera.snapshot(time)
    const old = this.previous
    if (!frame) return
    if (!old || frame.time > old.time) {
      this.previous = frame
      if (this.camera.perfect || (old && frame.time - old.time < 0.12)) {
        let soonest = 1.5
        frame.centers.forEach((p, i) => {
          if (!p) return
          const q = old?.centers[i]
          const dt = old ? frame.time - old.time : 0
          const dx = p.vx ?? (q && (p.x - q.x) / dt)
          const vz = p.vz ?? (q && (p.z - q.z) / dt)
          if (dx === undefined || vz === undefined) return
          const vx = sign(player.side) * dx
          if (vx < 1.65) return
          const eta = (13.64 - X(player.side, p.x)) / vx
          const z = p.z + vz * eta
          if (eta < 0 || eta >= soonest || z < 0.15 || z > 3.55) return
          soonest = eta
          this.last = { time: frame.time + eta, z, vx, vz }
        })
      }
    }
    if (this.last && time < this.last.time + 0.35) return this.last.z
  }
}

// A second opponent between us and midfield can trap us against the
// protected Amp. Identify the lane from delivered positions alone.
export function guardedLane(player: Player, others: readonly (XZ | undefined)[]) {
  const s = player.side
  return others.some(
    (r) => r && r.z < 2.88 && X(s, r.x) > 9.3 && X(s, r.x) < 14.2 && dist(player.body, r) < 3.5,
  )
}

// Hunt at the landing end of the opponent's passes. Enter the Amp-side
// corridor through midfield. Only the referee knows who last touched a Note.
export class Cycle {
  sourcing = false
  private arrived?: number
  private target?: number
  private until = 0
  private skip?: number
  private retry = 0
  private carry?: boolean
  private previousZ?: number
  private sourceUntil = 0
  private detour = false
  private yieldUntil = 0
  private inbound?: Incoming
  lastIncoming = -Infinity
  private escapeUntil = 0
  private sweepBack = false
  constructor(
    private player: Player,
    private variant: Variant,
    private intercept: Variant = 0,
    private adaptive = false,
  ) {
    if (intercept) this.inbound = new Incoming(player.perfect)
  }
  resumeAfterDefense() {
    this.arrived = undefined
    this.target = undefined
    this.sourcing = this.detour = false
  }
  observe(time: number, notes: readonly Note[]) {
    this.inbound?.observe(time, this.player, notes)
  }
  command(
    time: number,
    match: Readonly<Match2024>,
    others: readonly (XZ | undefined)[],
    drive: Drive,
    marked = false,
    roaming = false,
    relay?: Relay,
    patrol = 0,
  ): Command2024 | undefined {
    const a = this.player,
      b = a.body,
      s = a.side,
      x = X(s, b.x)
    const incoming = this.inbound?.predict(time, a)
    if (incoming !== undefined) this.lastIncoming = time
    const profile = cycleProfiles[this.variant]
    const point = (x: number, z: number) => ({ x: X(s, x), z })
    const yaw = s === 'blue' ? 0 : PI
    // Give robots approaching the protected Stage a clear lane. In the
    // last seconds the empty cycler cannot finish another round trip.
    const crossing = this.adaptive && time >= ENDGAME_START - 2 && x > 8.8 && x < 12.48 && b.z < 2.6
    const lane =
      crossing && others.some((r) => r && r.z > 1.7 && r.z < 3.38 && dist(r, b) < 3.75)
        ? 0.84
        : 1.54
    if (this.adaptive && !a.held && time >= MATCH_SECONDS - 4.15) {
      if (x > 7.2) return drive('Return for Park', point(6.57, lane), yaw)
      return drive('Park at Stage', point(6.17, 3.98), yaw, 3.4)
    }
    if (
      crossing &&
      !a.held &&
      others.some((r) => r && r.z > 1.74 && r.z < 3.34 && dist(r, b) < 2.8)
    )
      return drive('Yield at Stage', point(12.65, lane), yaw)
    // Continue taking deliveries beyond the Stage. On the way back
    // into that pocket, check for short passes from the outside lane.
    if (patrol && time >= ENDGAME_START - 2.8 && x < 11.7 && !a.held && b.z < 3.1) {
      const loose = a
        .floor(time)
        .filter((n) => n.z < 2.04 && X(s, n.x) > 7.75 && X(s, n.x) < 12.2)
        .sort((a, c) => dist(b, a) - dist(b, c))[0]
      if (loose)
        return {
          ...drive('Intercept short pass', loose, atan2(loose.z - b.z, loose.x - b.x), 2.6),
          intake: true,
        }
      if (x < 10.64) this.sweepBack = false
      return {
        ...drive('Watch passing lane', point(this.sweepBack ? 10.45 : 12.32, 1.18), yaw),
        intake: true,
      }
    }
    const clear = canFeedHome(s, b, false, SHOOTER.feedSeconds)
    const scorer = others[0]
    const guarded = others
      .slice(1)
      .some((r) => r && r.z < 2.72 && X(s, r.x) > 10.1 && X(s, r.x) < 13.76 && dist(r, b) < 2.6)
    // With two rivals covering the landing area, take the open return
    // lane. Keep a loaded Note and go around the guard instead of forcing
    // it back through the Amp. An empty robot rotates to help at Source.
    if (this.adaptive && time < ENDGAME_START - 9 && a.held?.state !== 'feed') {
      if (x > 9.48 && b.z < 2.94 && guardedLane(a, others.slice(1))) {
        if (x >= 11.82) this.escapeUntil = time + 1.65
        if (!a.held && !this.sourcing) {
          this.sourcing = true
          this.sourceUntil = time + 8
          this.detour = x < 11.82
          this.arrived = undefined
        }
      }
      if (time < this.escapeUntil && x > 11.45 && b.z < 3.6) {
        if (x > 13.3 && b.z < 2.5)
          return drive('Escape double coverage', point(13.88, 3.1), yaw, 4.5)
        return drive('Round the guard', point(12.16, 4.32), yaw)
      }
    }
    const descending = scorer && this.previousZ !== undefined && scorer.z < this.previousZ
    this.previousZ = scorer?.z
    const covered =
      scorer &&
      X(s, scorer.x) > 11.45 &&
      (pocket(opponent(s), { ...scorer, yaw: 0, half: 0.88 }) === 'Amp' ||
        (descending && scorer.z < 1.93))
    // Include the camera delay and our stopping distance. Back out before
    // contact with a scorer entering its protected Amp, even if loaded.
    const speed = sign(s) * b.vx
    const projected = x + max(0, speed) * (0.18 + max(0, speed) / 10)
    if (
      covered &&
      projected > X(s, scorer.x) - (patrol ? 1.68 : 1.43) &&
      x > 10 &&
      b.z < 2.8 &&
      dist(scorer, b) < (patrol ? 2.4 : 3.4)
    )
      this.yieldUntil = time + 0.32
    if (time < this.yieldUntil && a.held?.state !== 'feed') {
      if (patrol && scorer && b.z > scorer.z + 0.48 && x > 12.4)
        return drive(
          'Give Amp room',
          point(x < X(s, scorer.x) - 0.32 ? 12.35 : 13.87, 2.66),
          yaw,
          4.2,
        )
      if (scorer && x > X(s, scorer.x) + 0.38 && x > 13.26)
        return drive('Give Amp room', point(14.24, 2.74), yaw, 3.75)
      return drive('Give Amp room', patrol ? point(11.93, 1.9) : point(11.78, 1.8), yaw, 4.2)
    }
    if (a.held) {
      this.arrived = undefined
      this.target = undefined
      if (this.sourcing) this.carry = roaming || match.ampRemaining > 3.4
      this.detour = false
      this.sourcing = false
      // The carpet target leaves 1.25 m to the Wing tape. A pass to
      // the home end still needs a legal release at both feed boundaries.
      if (relay === 'midfield') {
        if (a.held.state !== 'feed') a.passTarget = point(7.16, 1.52)
        return {
          ...drive('Outlet to midfield', point(12.93, 1.57), yaw),
          aim: true,
          shoot: hypot(b.vx, b.vz) < 1.8,
        }
      }
      this.carry ??=
        roaming ||
        match.ampRemaining > profile.carry ||
        match.remaining < 5 ||
        (marked && (match.ampRemaining > 3.6 || match.charge === 2))
      // Leave the Wing before feeding home. The same chassis speed, aim
      // and release checks apply to a stolen Note and a normal pickup.
      // The intercept profiles return Source pickups through the Stage gap.
      if (this.intercept && b.z > 3.5 && x > 10.6) {
        if (x > 12.18) return drive('Return through Stage', point(11.93, 4.45), yaw)
        return drive('Return through Stage', point(9.6, 4.17), yaw)
      }
      if (this.intercept && b.z > 3.36 && x > 9.72)
        return drive('Return through Stage', point(9.32, 4.12), yaw)
      if (this.intercept && this.carry && !relay && x > 7.6 && x <= 9.72 && b.z > 2.1)
        return drive('Clear home approach', point(8.76, 1.6), yaw)
      if (relay && b.z > 2.35 && x <= 9.72) {
        if (a.held.state !== 'feed') a.passTarget = point(2.4, 1.44)
        return {
          ...drive('Relay through Stage', point(9.38, 4.17), yaw),
          aim: true,
          shoot: clear && hypot(b.vx, b.vz) < 1.45,
        }
      }
      if (x > 12.75 && b.z > 3.12)
        return drive('Bring Note around Stage', point(14.25, 1.8), yaw, 4.6)
      if (x > 11.4 && b.z > 1.98) return drive('Clear Stage post', point(12, 1.52), yaw)
      if (this.carry && !relay) {
        const p = point(2.34, 2.05)
        const aim = x < 7.6
        const quality =
          a.target === 'speaker' &&
          a.solution.reachable &&
          shotMargin(b, s, a.solution, a.impact) >= 6
        return {
          ...drive('Carry to Speaker', p, yaw, x < 4 ? 2 : defaultLimits.maxSpeed),
          target: 'speaker',
          aim,
          shoot: aim && clear && (quality || x < 2.95 || match.remaining < 1),
        }
      }
      if (a.held.state !== 'feed') a.passTarget = marked ? point(1.86, 0.98) : point(2.4, 1.44)
      return {
        ...drive('Relay from midfield', point(9.47, lane), yaw),
        aim: x < 11.8,
        shoot: clear && hypot(b.vx, b.vz) < 1.45,
      }
    }
    this.carry = undefined
    if (time >= ENDGAME_START - 6 && b.z > 2.2 && x > 9.5 && x < 12.45) {
      return drive('Leave Stage lane', point(12.22, 1.6), yaw)
    }
    if (this.sourcing) {
      if (time < this.sourceUntil && time < ENDGAME_START - 6) {
        if (this.detour) {
          if (b.z < 2.5 && x > 9.62) return drive('Disengage', point(9, 1.52), yaw)
          if (b.z < 4.02) return drive('Bypass cover', point(9.25, 4.46), yaw)
          if (x < 11.83) return drive('Bypass cover', point(12.45, 4.23), yaw)
          this.detour = false
        }
        if (x < 11.88 && b.z < 2.5) return drive('Round Stage foot', point(12.45, 1.49), yaw)
        if (x <= 13.5 && b.z < 5.68) return drive('Cross for supply', point(12.27, 6.12), yaw)
        return
      }
      this.sourcing = false
    }
    this.detour = false
    if (x < 9.65 && b.z > 2.1) return drive('Cross to Amp lane', point(8.6, lane), yaw)
    // A dedicated guard can seal the narrow corridor. Break off from
    // that contest and collect from our Source through the open truss.
    if (guarded && x > 10 && x < 12.15 && time < ENDGAME_START - 13 && a.impact > 6) {
      this.sourcing = true
      this.detour = true
      this.sourceUntil = time + 8
      this.arrived = undefined
      return drive('Disengage', point(9, 1.52), yaw)
    }
    // Do not keep turning back for a Note behind the Stage foot.
    const floor = a
      .floor(time)
      .filter(
        (n) =>
          X(s, n.x) > (patrol && x > 11.8 ? (n.z > 1.94 ? 12.1 : 11.8) : 9.85) &&
          n.z < 3.56 &&
          n.z > (patrol ? 0.85 : 0.74) &&
          X(s, n.x) < LENGTH - 1.18 &&
          !(n.id === this.skip && time < this.retry),
      )
    // Do not drive through a scorer on the protected Amp tape.
    const cost = (n: XZ) => dist(b, n) + (scorer ? max(0, 1.28 - dist(scorer, n)) * 1.7 : 0)
    const options = floor
      .filter((n) => !covered || dist(n, scorer) > 1.36)
      .sort((n, m) => cost(n) - cost(m))
    const current = options.find((p) => p.id === this.target)
    const n = current && (!patrol || cost(current) < cost(options[0]) + 0.35) ? current : options[0]
    if (x > 11.8) this.arrived ??= time
    if (
      n &&
      x > 10.85 &&
      (!patrol ||
        incoming === undefined ||
        dist(b, n) < 1.15 ||
        (n.z > 1.18 && n.z < 2.94 && dist(b, n) < 1.7))
    ) {
      if (this.target !== n.id) {
        this.target = n.id
        this.until = time + (patrol ? 1.12 : 1.4) + dist(n, b) * (patrol ? 0.35 : 0.4)
      }
      if (time < this.until) {
        const theta = atan2(n.z - b.z, n.x - b.x),
          d = dist(n, b)
        if (covered && dist(b, scorer) < (patrol ? 1.28 : 1.48))
          return drive('Give Amp room', point(12.55, 1.85), yaw, 3)
        if (x < 11.8 && n.z > 2.12) return drive('Round Stage foot', point(12.5, 1.63), yaw)
        const speed =
          d < 0.35
            ? -0.85
            : min(4.3, Math.sqrt(max(0, (d - 0.46) * 8.6))) * max(0, cos(theta - b.yaw))
        const approach = drive('Steal Note ' + (n.id + 1), n, theta, speed)
        const floorSpeed = patrol
          ? Math.sqrt(6 * max(0, b.z - (!covered ? 1.35 : 1.59)))
          : Math.sqrt(5 * max(0, b.z - 1.37))
        return { ...approach, vz: max(-floorSpeed, approach.vz ?? 0), intake: true }
      }
      this.skip = n.id
      this.retry = time + (patrol ? 4.8 : 1.8)
    }
    this.target = undefined
    if (incoming !== undefined && x > 10.8 && !guarded) {
      const cut = this.inbound?.approach(time)
      if (cut && patrol && x > 11.8 && (!covered || dist(b, scorer) > 2.5))
        return {
          ...drive('Read incoming pass', point(cut.x, cut.z), yaw + sign(s) * cut.turn, 3.65),
          intake: true,
        }
      const z = max(patrol ? 1.5 : 1.36, min(2.45, incoming))
      const receive = patrol
        ? covered
          ? 12.88
          : 13.47
        : covered
          ? 12.28
          : this.intercept === 1
            ? 13.14
            : 13.39
      return {
        ...drive('Read incoming pass', point(receive, x < 11.72 ? lane : z), yaw),
        intake: true,
      }
    }
    if (
      this.arrived &&
      time - this.arrived > (patrol || profile.wait) &&
      (!patrol || time - this.lastIncoming > 4.8) &&
      time < ENDGAME_START - 13
    ) {
      this.sourcing = true
      this.sourceUntil = time + 7
      this.arrived = undefined
      return
    }
    if (patrol && x > 10.6) {
      // Stay between the passer and the receiver. Sweep the width of
      // the landing lane until the next exposure gives a better cut.
      if (b.z < 1.49) this.sweepBack = true
      if (b.z > 2.11) this.sweepBack = false
      const intercept = point(
        covered ? 12.94 : 13.27,
        x < 11.8 ? 1.54 : this.sweepBack ? 2.19 : 1.38,
      )
      return { ...drive('Cut off delivery', intercept, yaw, 3.65), intake: true }
    }
    const wait = covered ? 12.13 : LENGTH - profile.edge
    // Sweep upfield through the rolling delivery, then work back toward
    // the inbound lane. A visible pickup or flight preempts either leg.
    if (this.adaptive && x > 10.32) {
      if (x >= wait - 0.23) this.sweepBack = true
      const intercept = covered ? 10.67 : 12.02
      if (x < intercept + 0.26) this.sweepBack = false
      if (this.sweepBack)
        return {
          ...drive('Cut off delivery', point(intercept, covered ? lane : 1.82), yaw, 3.4),
          intake: true,
        }
    }
    return { ...drive('Watch passing lane', point(wait, lane), yaw), intake: true }
  }
}
