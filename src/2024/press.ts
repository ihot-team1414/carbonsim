import { guardProfiles, type Variant } from './strategy'
import { cameraRange, DelayedCenters, draw } from '../../shared/sim'
import { defaultLimits, FieldContacts } from '../../shared/physics'
import { FIELD, SPEAKERS, X, sign, type XZ } from './field'
import { AUTO_SECONDS, ENDGAME_START, MATCH_SECONDS } from './rules'
import { opponent, markingsFor, pocket, protectedContact } from './zones'
import type { Player } from './robot'

const { hypot, min, max, abs } = Math
const dist = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const clamp = (v: number, lo: number, hi: number) => min(hi, max(lo, v))
type Drive = (
  label: string,
  point: XZ,
  cap?: number,
  yaw?: number,
) => { vx: number; vz: number; omega: number }

const walls = new FieldContacts(FIELD)

// Every autonomous role hears the count. Pick one open exit from odometry
// and delayed centers. Stay displaced through the pause, even if a new
// scoring opportunity appears. The referee alone decides when it clears.
export class PinRelease {
  private origin?: XZ
  private started = -1
  private exit?: XZ
  private retry = 0
  command(time: number, player: Player, visible: readonly (XZ | undefined)[], drive: Drive) {
    const b = player.body
    if (player.pinCount === undefined) {
      this.origin = this.exit = undefined
      return
    }
    const { started, seconds } = player.pinCount
    // A different opponent can be counted before the first pause expires.
    if (started !== this.started && seconds > 0) {
      this.origin = this.exit = undefined
      this.started = started
    }
    const origin = (this.origin ??= { x: b.x, z: b.z })
    if (!this.exit && seconds < 2.45) return
    if (!this.exit || (time > this.retry && seconds > 0)) {
      let best = -Infinity
      const enemies = visible.filter((p): p is XZ => !!p)
      for (let i = 0; i < 24; i++) {
        const theta = (i * Math.PI) / 12
        const goal = { x: origin.x + 2.42 * Math.cos(theta), z: origin.z + 2.42 * Math.sin(theta) }
        if (!walls.clearExit(b, goal.x, goal.z, b.half)) continue
        if (pocket(opponent(player.side), { ...goal, yaw: 0, half: b.half * Math.SQRT2 })) continue
        const room = min(4, ...enemies.map((p) => dist(p, goal)))
        const score = room - 0.8 * dist(b, goal)
        if (score > best) {
          best = score
          this.exit = goal
        }
      }
      this.retry = time + 0.9
    }
    if (this.exit) return drive('Release pin', this.exit, 4.45, b.yaw)
  }
}

// Leave time to cross the home Stage before the endgame. Parking on
// the midfield side keeps both the Source lane and the center latch open.
export const supplyExit = ENDGAME_START - 4

export class SupplyDefense {
  constructor(
    private style = 0,
    private variant: Variant = 0,
  ) {}
  private recoverUntil = 0
  private contestSince?: number
  private protectUntil = 0
  private coverUntil = 0
  private nextCover = 0

  command(time: number, player: Player, passers: readonly (XZ | undefined)[], drive: Drive) {
    if (player.held) return
    const { body: b, side } = player
    const x = X(side, b.x)
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    if (time <= AUTO_SECONDS) {
      // After the last midfield pickup, line up short of the crossing.
      if (time > AUTO_SECONDS - 2.4 && b.z > 5.45 && x > 6.55)
        return drive('Stage for defense', point(7.32, 5.95), 4)
      return
    }
    if (time >= supplyExit) {
      if (b.z > 4.47 && b.z < 6.05 && x > 6.2) return drive('Park at Stage', point(6.68, 4.1), 3.8)
      if (b.z > 5.01 && x > 5.08) return drive('Park at Stage', point(4.58, 6.49), 3.8)
      if (b.z > 4.47) return drive('Park at Stage', point(4.64, 4.09), 3.5)
      // A scorer coming around the outside post needs this entire gap.
      // Let it enter first, then come back to overlap the Stage tape.
      if (time < MATCH_SECONDS - 1.55) return drive('Clear climb lane', point(7.63, 4.1), 3)
      return drive('Park at Stage', point(6.17, 4.1), 3)
    }
    // A rival coming down the Amp lane can take our deliveries. Protect
    // the landing area from the midfield side, leaving it open for cleanup.
    if (this.variant && time > 19 && time < supplyExit - 3) {
      const runner = passers.find((p) => p && p.z < 2.46 && X(side, p.x) < 6.55)
      if (runner) this.protectUntil = time + (this.variant === 1 ? 4 : 9)
      if (time < this.protectUntil) {
        if (b.z > 4.94 && x < 6.55) return drive('Cross for cover', point(6.88, 6.58), 4.8)
        if (b.z > 2.16 && x > 5) return drive('Cover Amp lane', point(6.84, 1.42), 4.8)
        const lane = runner ? clamp(runner.z, 1.09, 1.97) : 1.42
        return drive(
          'Protect deliveries',
          point(runner ? clamp(X(side, runner.x) + 0.45, 3.36, 5.15) : 4.42, lane),
          3.9,
        )
      }
    }
    // When the supplier cuts inside, meet it at the open truss exit.
    // Commit to one brief challenge, then release the lane. Always
    // pass the midfield foot on the outside before crossing its line.
    const under = passers.find(
      (p) => p && X(side, p.x) > 3.1 && X(side, p.x) < 7.55 && p.z > 3.42 && p.z < 4.92,
    )
    if (
      under &&
      time > AUTO_SECONDS + 7 &&
      time > this.nextCover &&
      time > this.recoverUntil &&
      time < supplyExit - 3
    ) {
      this.coverUntil = time + guardProfiles[this.variant].duration
      this.nextCover = time + guardProfiles[this.variant].reset
    }
    if (time < this.coverUntil) {
      if (b.z > 5.85 && x < 6.5) return drive('Round Stage foot', point(6.96, 6.42), 4.6)
      return drive('Challenge inside pass', point(6.65, 4.16), 4.45)
    }
    // The second slot starts in the Amp lane. Let opening traffic cross
    // before entering the passing lane beside the near Stage foot.
    if (this.variant && b.z < 2.34 && x < 6.6)
      return drive('Return to coverage', point(6.96, 1.54), 4.8)
    if (b.z < 5.35 && x > 5.3) return drive('Cross to Source lane', point(7.65, 6.95), 4.8)
    if (time < AUTO_SECONDS + 1.66) return drive('Watch Source lane', point(6.83, 5.56), 4.45)
    if (time < AUTO_SECONDS + 3.42) return drive('Watch Source lane', point(5.01, 6.63), 4.45)
    const rival = passers
      .filter((p): p is XZ => !!p && X(side, p.x) < 8 && p.z > 5.35)
      .sort((p, q) => dist(b, p) - dist(b, q))[0]
    const close = rival && dist(b, rival) < 1.48
    if (close) this.contestSince ??= time
    else this.contestSince = undefined

    // Bound even open-floor shoves that never start a referee pin count.
    // Brake early if pushed back toward the diagonal Source wall.
    const approaching = x < 4.22 || x + sign(side) * b.vx * 0.32 < 3.95
    if (
      approaching ||
      (this.contestSince !== undefined && time - this.contestSince > 2.45 + this.style * 0.48)
    ) {
      this.recoverUntil = time + 1.22
      this.contestSince = undefined
    }
    if (time < this.recoverUntil) {
      // When pushed past the passer, leave sideways first. A straight
      // return to our Wing here would keep pushing into the same robot.
      if (x > 6.45 && b.z > 6.2 && close && X(side, rival.x) < x)
        return drive('Reset passing lane', point(x, 5.42), 4.5)
      if (x > 5.25) return drive('Reset passing lane', point(4.4, 6.58), 4.5)
      if (b.z > 5.73 && x < 4.28) return drive('Clear Source traffic', point(4.46, 5.57), 4.35)
      return drive('Reset passing lane', point(4.73, 5.63), 4.35)
    }
    if (!rival) return drive('Watch Source lane', point(5.1, 6.91), 4.45)
    const nx = X(side, rival.x)
    const z = clamp(rival.z, 6.32, 7.5)
    const envelope = { ...rival, yaw: 0, half: b.half * Math.SQRT2 + 0.12 }
    if (nx < 3.25 || pocket(opponent(side), envelope) === 'Source')
      return drive('Guard Source exit', point(4.92, z), 4.2)
    return drive(
      'Cut off pass',
      point(clamp(nx, 4.62, guardProfiles[this.variant].reach + this.style * 0.45), z),
      4.55,
    )
  }
}

// Both pressure roles use the same delayed observation of a scorer.
// The second slot marks a visible Note in the mechanism.
class ScorerTrack {
  private camera = new DelayedCenters()
  private last?: XZ & { time: number }
  private vx = 0
  private vz = 0
  observe(now: number, own: XZ, scorer: Player) {
    const b = dist(own, scorer.body) < cameraRange ? scorer.body : undefined
    this.camera.record(now, [b, scorer.held ? b : undefined])
  }
  sample(time: number) {
    const frame = this.camera.snapshot(time)
    const [p, loaded] = frame?.centers ?? []
    if (!p || !frame) {
      this.last = undefined
      return
    }
    if (this.last && frame.time > this.last.time) {
      const dt = frame.time - this.last.time
      this.vx = 0.35 * this.vx + (0.65 * (p.x - this.last.x)) / dt
      this.vz = 0.35 * this.vz + (0.65 * (p.z - this.last.z)) / dt
    } else if (!this.last) this.vx = this.vz = 0
    this.last = { ...p, time: frame.time }
    return { p, loaded: !!loaded, vx: this.vx, vz: this.vz, age: time - frame.time }
  }
}

// An empty cycler can interrupt its normal route for a short challenge.
// Re-evaluate possession, public amplification, pickup races and protected
// space every command. Break off early when a better pickup opens up.
export class Challenge {
  private track = new ScorerTrack()
  private amplified = false
  private until = 0
  private next = 0

  constructor(private variant: Variant) {}
  observe(now: number, own: XZ, scorer: Player, boosted: boolean) {
    this.track.observe(now, own, scorer)
    this.amplified = boosted
  }
  command(time: number, player: Player, drive: Drive) {
    const seen = this.track.sample(time)
    if (
      !seen ||
      seen.age > 0.21 ||
      time <= AUTO_SECONDS ||
      time >= ENDGAME_START - 3 ||
      player.held
    )
      return
    const { p, loaded, vx, vz, age } = seen
    const b = player.body,
      side = player.side,
      enemy = opponent(side)
    const x = X(enemy, b.x),
      gap = dist(b, p)
    const aggressive = this.variant === 2
    if (x > 4.98 || b.z > 3.5 || X(enemy, p.x) > 4.35 || p.z > 3.29 || gap > 3.35) return
    const point = (x: number, z: number) => ({ x: X(enemy, x), z })
    const horizon = age + clamp((gap - 1) / 4, 0.12, 0.32)
    const future = { x: p.x + vx * horizon, z: p.z + vz * horizon }
    const footprint = (v: XZ) => ({ ...v, half: b.half * Math.SQRT2 + 0.07, yaw: 0 })
    const brake = age + clamp(-b.vz / defaultLimits.acceleration, 0.12, 0.55)
    const stopped = { x: b.x + b.vx * brake, z: b.z + b.vz * brake }
    const notes = player.floor(time).filter((n) => X(enemy, n.x) < 4.55 && n.z > 0.85 && n.z < 3.45)
    const ready = notes.some((n) => {
      const d = dist(n, b)
      const facing = ((n.x - b.x) * Math.cos(b.yaw) + (n.z - b.z) * Math.sin(b.yaw)) / max(0.01, d)
      return (
        (d < 0.95 && facing > 0.6) || (d < 1.65 && d + 0.34 * (1 - facing) < dist(n, future) - 0.15)
      )
    })
    if (ready && !(loaded && this.amplified && gap < 1.55)) return
    const now = protectedContact(enemy, footprint(p), footprint(b), false)
    const ahead = protectedContact(enemy, footprint(future), footprint(stopped), false)
    if (
      now ||
      ahead ||
      min(p.z, future.z) < 1.26 ||
      (vz < -0.6 && p.z < 1.96 && gap < 1.85) ||
      min(b.z, stopped.z) < 1.21
    ) {
      // Cover the exit without chasing into the protected area. Keep
      // lateral space while the scorer is travelling toward the Amp.
      if (
        now?.area === 'Podium' ||
        ahead?.area === 'Podium' ||
        x > 4.16 ||
        X(enemy, p.x) > 3.35 ||
        b.z > 3.14
      )
        return
      const clear = (vz < -0.42 && p.z > 1.07) || gap < 1.36
      const exit = point(clear ? clamp(x + 0.65, 2.25, 3.65) : 2.65, clear ? 2.62 : 1.85)
      return { ...drive('Cover Amp exit', exit, 3.6, sign(side) > 0 ? 0 : Math.PI), intake: true }
    }
    const pickup = notes.sort((a, b) => dist(a, future) - dist(b, future))[0]
    const race = pickup && dist(pickup, future) < 1.93
    const closing = (b.x - p.x) * (vx - b.vx) + (b.z - p.z) * (vz - b.vz) > 0
    const active = time < this.until
    if (!active) {
      if (time < this.next) return
      const range = (aggressive ? 2.35 : 1.8) + (this.amplified ? 0.65 : 0) + (closing ? 0.27 : 0)
      if (gap > range || !(loaded || race || (closing && (aggressive || this.amplified)))) return
      this.until = time + (aggressive ? 2.25 : 1.24) + (this.amplified ? 0.42 : 0)
      this.next = this.until + (aggressive ? 0.33 : 0.64)
    }
    // Close across the shooter's travel, or put the intake between the
    // approaching scorer and its next pickup. Keep away from the Amp tape.
    const cut = !loaded && pickup ? min(0.85, 0.9 / max(0.1, dist(pickup, future))) : 0
    const tx = X(enemy, future.x) + (pickup ? cut * (X(enemy, pickup.x) - X(enemy, future.x)) : 0)
    const tz = future.z + (pickup ? cut * (pickup.z - future.z) : 0)
    const goal = point(clamp(tx - (loaded ? 0.23 : 0.04), 1.58, 3.95), clamp(tz - 0.09, 1.28, 2.93))
    const target = !loaded && pickup ? pickup : p
    const yaw = Math.atan2(target.z - b.z, target.x - b.x)
    return {
      ...drive(
        loaded ? 'Disrupt shot' : race ? 'Block pickup' : 'Screen scorer',
        goal,
        gap < 1.44 ? 3.1 : 4.65,
        yaw,
      ),
      intake: true,
    }
  }
}

// Single assignment for a whole teleoperated shift. The opposing scorer
// is tracked through the camera, including an observed Note in its arm.
// No future commands, shot solutions, or ground-truth scorer velocities.
export class Press {
  private track = new ScorerTrack()
  private nextFlank = 0
  private closingSince?: number
  private switchUntil = 0
  private flankGoal?: XZ
  private entered = false
  private flank = 1
  private episode = 0

  constructor(private seed: number) {}
  observe(now: number, own: XZ, scorer: Player) {
    this.track.observe(now, own, scorer)
  }
  command(time: number, player: Player, drive: Drive) {
    if (time < AUTO_SECONDS) return
    const b = player.body,
      enemy = opponent(player.side)
    const away = (x: number, z: number) => ({ x: X(enemy, x), z })
    const x = X(enemy, b.x)
    const opening = SPEAKERS[enemy].z
    if (time >= ENDGAME_START - 2.5) {
      if (this.entered && x < 4.5 && b.z < 5.85) return drive('Leave the Stage', away(2.26, 6.45))
      this.entered = false
      return
    }
    if (!this.entered) {
      // Clear the nearest truss leg before cutting into the scoring lane.
      if (player.held) return
      if (x > 3.15) return drive('Cross for defense', away(2.32, b.z < 4 ? 1.46 : 6.54), 4.85)
      this.entered = true
    }
    const track = this.track.sample(time)
    if (!track) return drive('Guard Speaker', away(2.32, opening))
    const { p, loaded, vx, vz, age } = track
    const gap = dist(b, p)
    const lead = clamp(age + gap * 0.085, 0.14, 0.42)
    const predict = { x: p.x + vx * lead, z: p.z + vz * lead }
    const targetX = X(enemy, predict.x)
    const pad = markingsFor[enemy].podium
    const envelope = (v: XZ) => ({ ...v, half: Math.SQRT2 * b.half + 0.09, yaw: 0 })
    const slowing = hypot(vx, vz) < 0.88
    if (time > this.nextFlank && gap > 1.65) {
      this.flank = draw(this.seed, 72000 + this.episode++) < 0.5 ? -1 : 1
      this.nextFlank = time + 3
    }
    // The scorer can reach the protected tape while we are braking.
    // Allow for the age of the camera frame and the time to reverse the
    // closing drive. Separate first, then track laterally across the exit.
    if (gap < 1.75 && vz < 0 && p.z < 2.6) {
      const horizon = age + min(0.6, (max(0, -b.vz) + 1.25) / defaultLimits.acceleration)
      const future = { x: p.x + vx * horizon, z: max(0, p.z + vz * horizon) }
      if (pocket(enemy, envelope(future)) === 'Amp')
        return drive('Block Amp exit', away(x, 2.55), 3)
    }
    if (pocket(enemy, envelope(p)) || min(p.z, predict.z) < 1.46 || b.z + b.vz * 0.22 < 1.24)
      return drive('Block Amp exit', away(clamp(targetX, 1.68, 3.65), 2.55), 3)
    if (min(dist(p, pad), dist(predict, pad)) < 1.04)
      return drive('Guard Podium exit', away(2.24, p.z < pad.z ? 2.35 : 5.65), 3)
    // Force the pickup to take a longer path. Once loaded, close across
    // the shooter's heading and maintain bumper pressure through the feed.
    const goalSide = clamp(targetX, 1.45, 5.2)
    const wallSide = X(enemy, p.x) < 2.85 && abs(p.z - opening) < 1.18
    const close = gap < 1.58
    const behind = x - X(enemy, p.x)
    // Approach from midfield and square up before driving the scorer
    // into the kick plate. Otherwise cut across the pickup or shot.
    const pin =
      wallSide && behind > 0.5 && abs(b.z - p.z) < 0.75 && (slowing || loaded || player.impact > 8)
    if (wallSide && !close && behind < 0.55 && !loaded)
      return drive('Seal the outside', away(min(3.72, targetX + 1), clamp(p.z, 1.9, 2.99)), 4.2)
    // If neither drive can win an open-floor shoving match, change
    // approach angle. Use the last delivered position for the whole cut.
    if (!close || player.impact < 5) this.closingSince = undefined
    else this.closingSince ??= time
    if (this.closingSince && time - this.closingSince > 2.85 && (!loaded || slowing)) {
      this.closingSince = undefined
      this.switchUntil = time + 1.22
      this.flankGoal = away(clamp(targetX + 1.08, 2.05, 2.4), p.z < 3.4 ? 4.95 : 2.05)
      this.flank *= -1
    }
    if (this.flankGoal && time < this.switchUntil)
      return drive('Switch blocking side', this.flankGoal, 3.7)
    if (pin)
      return drive('Pin at Speaker', away(1.32, clamp(p.z + 0.3 * (p.z - b.z), 2.17, 3.13)), 2.9)
    const near = player
      .floor(time)
      .filter((n) => X(enemy, n.x) < 4.4 && n.z > 1.45 && n.z < 4.2)
      .sort((a, c) => dist(a, p) - dist(c, p))[0]
    const cut = !loaded && near ? min(0.78, 0.92 / max(0.1, dist(near, p))) : 0
    const aimX = goalSide + (near ? cut * (X(enemy, near.x) - goalSide) : 0)
    const aimZ = predict.z + (near ? cut * (near.z - predict.z) : 0)
    let point = away(
      clamp(aimX - (loaded ? 0.32 : 0.16), 1.42, 5.05),
      clamp(aimZ + (loaded ? this.flank * 0.12 : 0), 1.68, 5.85),
    )
    if (point.z > 3.07 && point.z < 5.35 && (X(enemy, point.x) < 3.62 || x < 3.4))
      point.x = X(enemy, 2.42)
    if (x > 3 && b.z < 3.25 && point.z > 3.2) point = away(2.37, 2.58)
    if (x < 3 && b.z > 3.45 && X(enemy, point.x) > 3.32) point = away(2.37, 2.64)
    const label = loaded ? 'Pressure shot' : near ? 'Cut off pickup' : 'Block scoring lane'
    return drive(label, point, close ? 3.2 : 4.4, sign(player.side) > 0 ? 0 : Math.PI)
  }
}
