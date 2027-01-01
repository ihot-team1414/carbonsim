import { bumperGive } from './calibration'
import { guardProfiles, type Variant } from './strategy'
import { Motion, Sight } from './vision'
import { draw } from '../../shared/sim'
import { defaultLimits, FieldContacts } from '../../shared/physics'
import { FIELD, LENGTH, PARKS, SPEAKERS, STAGES, X, sign, type XZ } from './field'
import { AUTO_SECONDS, ENDGAME_START, MATCH_SECONDS } from './rules'
import { opponent, markingsFor, pocket, protectedContact } from './zones'
import type { DecisionPoint } from './types'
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

// Sweep between the two ways out of a protected or temporarily empty lane.
// Commit to a crossing until we reach it or a live target takes priority.
class Coverage {
  private outside = false
  cross(b: XZ, inside: XZ, outside: XZ) {
    if (dist(b, this.outside ? outside : inside) < 0.42) this.outside = !this.outside
    return this.outside ? outside : inside
  }
}

// Every autonomous role hears the count. First create separation, then
// rotate to cover the next lane while the referee runs the reset clock.
export class PinRelease {
  private origin?: XZ
  private started = -1
  private exit?: XZ
  private retry = 0
  private cover?: XZ
  private paused?: number
  command(
    time: number,
    player: Player,
    visible: readonly (XZ | undefined)[],
    drive: Drive,
    railOnly = false,
  ) {
    const b = player.body
    if (player.pinCount === undefined) {
      this.origin = this.exit = this.cover = this.paused = undefined
      return
    }
    const { started, seconds } = player.pinCount
    // A different opponent can be counted before the first pause expires.
    if (started !== this.started && seconds > 0) {
      this.origin = this.exit = this.cover = this.paused = undefined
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
        if (railOnly && goal.z < 6.16) continue
        if (!walls.clearExit(b, goal.x, goal.z, b.half - bumperGive)) continue
        if (pocket(opponent(player.side), { ...goal, yaw: 0, half: b.half * Math.SQRT2 })) continue
        const room = min(4, ...enemies.map((p) => dist(p, goal)))
        const sourceRisk = railOnly && X(player.side, goal.x) < 4.35
        const score = room - 0.8 * dist(b, goal) - (sourceRisk ? 3 : 0)
        if (score > best) {
          best = score
          this.exit = goal
        }
      }
      this.retry = time + 0.9
      this.cover = this.paused = undefined
    }
    if (!this.exit) return
    // A returning passer can push us back through the exit while the
    // count is paused. Break sideways before reaching the Source tape.
    if (
      railOnly &&
      X(player.side, b.x) + sign(player.side) * b.vx * 0.38 < 3.67 &&
      b.z > 6.45 &&
      visible.some((p) => p && X(player.side, p.x) > X(player.side, b.x) && dist(p, b) < 1.75)
    ) {
      this.cover = undefined
      return drive('Release pin', { x: b.x, z: 6.16 }, 4.45, b.yaw)
    }
    if (seconds) {
      this.cover = this.paused = undefined
      return drive('Release pin', this.exit, 4.45, b.yaw)
    }
    const elapsed = time - (this.paused ??= time)
    if (!this.cover && elapsed < 1.25 && dist(b, this.exit) < 0.36 && dist(b, origin) > 2.26) {
      // A chord of at most 45 degrees at this radius stays outside the
      // six-foot displacement circle. Keep the original heading for the
      // swept bumper check. Turn back at a wall or occupied exit.
      const bearing = Math.atan2(b.z - origin.z, b.x - origin.x)
      const lane = origin.z > 4.1 ? 7.05 : 1.6
      const direction = Math.cos(bearing) * (lane - b.z) > 0 ? 1 : -1
      for (const step of [direction, -direction, direction / 2, -direction / 2, 0]) {
        const t = bearing + (step * Math.PI) / 4
        // In a narrow rail gap, extend down the lane rather than
        // crossing the truss when neither lateral route is open.
        const goal =
          !step && railOnly
            ? { x: b.x + Math.sign(b.x - origin.x) * 1.55, z: clamp(b.z, 6.31, 7.42) }
            : { x: origin.x + 2.58 * Math.cos(t), z: origin.z + 2.58 * Math.sin(t) }
        if (railOnly && (goal.z < 6.16 || X(player.side, goal.x) < 3.55)) continue
        if (
          !walls.clearExit(b, goal.x, goal.z, b.half - bumperGive) ||
          visible.some((p) => p && dist(p, goal) < 1.58) ||
          pocket(opponent(player.side), { ...goal, yaw: 0, half: b.half * Math.SQRT2 })
        )
          continue
        this.cover = goal
        break
      }
    }
    // Square up for re-entry during the second half of the pause.
    // A renewed count immediately restores the full-speed exit above.
    const target = this.cover
    if (!target) return drive('Release pin', this.exit, 4.45, b.yaw)
    const cover = elapsed < 2.35 && !visible.some((p) => p && dist(p, target) < 1.35)
    return drive('Release pin', cover ? target : this.exit, 1.06, b.yaw)
  }
}

// This assignment is on our own side. Opposing Stage protection does
// not require leaving the home passing lanes at the start of endgame.
export const supplyExit = MATCH_SECONDS - 4

export class SupplyDefense {
  unmarked = false
  candidates: DecisionPoint[] = []
  constructor(
    private style = 0,
    private variant: Variant = 0,
    private railOnly = false,
    private switchMarks = false,
    private allowSupply = true,
  ) {}
  private recoverUntil = 0
  private contestSince?: number
  private runnerSince?: number
  private lanes = new Coverage()
  private tracks = [new Motion(), new Motion(), new Motion()]
  private mark?: number
  private lastSeen = 0
  private coverUntil = 0
  private nextCover = 0
  supplying = false
  private quietSince?: number
  private lastCheck = -Infinity
  private supplyUntil = 0

  // Give the assigned runner time to round the post between exposures.
  // A sustained empty rail frees this robot for one trip, without asking
  // the scout to rotate the lineup or appointing another defender.
  private helpSupply(time: number, frameTime: number, player: Player, clear: boolean) {
    const { body, side, pinCount } = player
    const x = X(side, body.x)
    if (time - this.lastCheck > 0.25) {
      this.quietSince = undefined
      this.supplyUntil = 0
    }
    this.lastCheck = time
    if (pinCount || time >= ENDGAME_START - 1) {
      this.quietSince = undefined
      this.supplyUntil = 0
      return false
    }
    // Reclaim a live mark before crossing midfield. Beyond the crossing,
    // finish the trip instead of reversing with each new camera frame.
    if (time < this.supplyUntil && (clear || x > LENGTH / 2)) return true
    this.supplyUntil = 0
    if (
      !clear ||
      time - frameTime > 0.25 ||
      x > LENGTH / 2 ||
      body.z < 6.1 ||
      time > ENDGAME_START - 8
    ) {
      this.quietSince = undefined
      return false
    }
    this.quietSince ??= time
    if (time - this.quietSince < 1.65) return false
    this.quietSince = undefined
    this.supplyUntil = time + 6.5
    return true
  }

  command(
    time: number,
    player: Player,
    centers: readonly (XZ | undefined)[],
    drive: Drive,
    frameTime: number,
    loaded: readonly boolean[] = [],
    singleRunner = false,
  ) {
    this.supplying = false
    this.unmarked = false
    const patrol: Drive = (...args) => {
      this.unmarked = true
      return drive(...args)
    }
    this.candidates = []
    if (player.held) {
      this.supplyUntil = 0
      this.quietSince = undefined
      return
    }
    const { body: b, side } = player
    const x = X(side, b.x)
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    if (time <= AUTO_SECONDS) {
      // After the last midfield pickup, line up short of the crossing.
      if (time > AUTO_SECONDS - 2.4 && b.z > 5.45 && x > 6.55)
        return drive('Stage for defense', point(7.32, 5.95), 4)
      return
    }
    // A shove or pin release can leave us on the wall side of the
    // Podium leg. Clear its face before turning back toward midfield.
    const post = STAGES[side].posts[0]
    const foot = X(side, post.x)
    if (x < foot + 0.72 && abs(b.z - post.z) < 1.39) {
      const z = post.z + (b.z < post.z ? -1.16 : 1.16)
      const clear = abs(b.z - post.z) > 0.92
      return drive(
        'Clear Stage foot',
        point(clear ? foot + 1.25 : x < foot ? min(x, foot - 0.89) : max(x, foot + 0.89), z),
        3.9,
        b.yaw,
      )
    }
    if (time >= supplyExit) {
      const spot = PARKS[side][b.z > 4.1 ? 1 : 0]
      // Around the outside of the foot first.
      if (x < 6.15 || abs(b.z - spot.z) > 1.3)
        return drive('Park at Stage', point(7, spot.z + (b.z > 4.1 ? 0.35 : -0.35)), 3.8)
      // A scorer coming around the outside post needs this entire gap.
      // Let it enter first, then come back to overlap the Stage tape.
      if (time < MATCH_SECONDS - 1.55) return drive('Clear climb lane', point(7.63, spot.z), 3)
      return drive('Park at Stage', spot, 3)
    }
    const passers = this.tracks.flatMap((motion, i) => {
      const seen = motion.sample(centers[i], frameTime)
      if (!seen) return []
      const { p, vx, vz } = seen
      const lead = clamp(time - frameTime + (dist(b, p) - 1) / 7, 0.12, 0.4)
      return [{ ...p, slot: i, tx: X(side, p.x + vx * lead), tz: p.z + vz * lead }]
    })
    const lane = passers.filter((p) => X(side, p.x) < 9.3 && p.z > (this.railOnly ? 6.12 : 5.35))
    if (this.railOnly && this.allowSupply) {
      // An opponent repeatedly throwing from the Source never crosses
      // the guarded gap. React to a projected exit, not just its presence.
      const crossing = lane.some((p) => max(X(side, p.x), p.tx) > 3.65)
      const inside =
        this.switchMarks &&
        passers.some(
          (p) =>
            loaded[p.slot] &&
            p.z > 3.35 &&
            p.z < 6.12 &&
            X(side, p.x) < 8.46 &&
            (singleRunner || time < this.coverUntil || p.tx > X(side, p.x) + 0.12),
        )
      if (this.helpSupply(time, frameTime, player, !crossing && !inside)) {
        this.supplying = this.unmarked = true
        return
      }
    }
    if (this.switchMarks && lane.length) this.lastSeen = time
    // A lone-supplier call warrants following the same runner inside.
    // Keep the guard at the fork on the empty return. The two-way rail
    // defense below still owns a second runner or a lost camera track.
    if (
      singleRunner &&
      time < supplyExit - 1 &&
      time - frameTime < 0.25 &&
      (x > 6.32 || b.z > 5.98 || (b.z > 3.28 && x > 4.12))
    ) {
      const runner = passers
        .filter((p) => X(side, p.x) < 8.46 && p.z > 3.35)
        .sort((p, q) => Number(loaded[q.slot]) - Number(loaded[p.slot]) || q.z - p.z)[0]
      if (runner) {
        const inside = runner.z < 6.13 || runner.tz < 5.83
        const carrying = loaded[runner.slot]
        this.candidates = [{ x: runner.x, z: runner.z, label: 'Runner', chosen: false }]
        // PinRelease has first refusal. Also break off a long shove on
        // open carpet even if there is no count from the referee.
        if (carrying && dist(b, runner) < 1.12 && player.impact > 5) this.runnerSince ??= time
        else this.runnerSince = undefined
        if (
          this.runnerSince !== undefined &&
          (time - this.runnerSince > 2.45 + this.style * 0.48 ||
            (player.load.seconds > 1.2 && time >= this.recoverUntil))
        ) {
          this.recoverUntil = time + 0.92
          this.runnerSince = undefined
        }
        if (time < this.recoverUntil)
          return drive('Reset passing lane', point(7.42, b.z < 5.62 ? 4.17 : 6.45), 4.8)
        if (x <= 6.43 && b.z > 5.95) return drive('Round Stage foot', point(6.89, 6.42), 5)
        if (x <= 6.43 && b.z < 5.95 && (!inside || !carrying))
          return drive('Round Stage foot', point(6.93, 4.17), 5)
        if (!carrying) return drive('Guard Source exit', point(6.79, 5.85), 4.9)
        const z = inside ? 4.19 : clamp(runner.tz, 6.37, 7.48)
        const minX = inside && b.z < 4.72 ? 4.4 : 6.62
        return drive('Cut off pass', point(clamp(runner.tx - 0.62, minX, 7.08), z), 5)
      }
    }
    this.runnerSince = undefined
    // In Note stealing, cover a loaded inside crossing only after the
    // rail goes quiet. A fresh rail target takes priority immediately.
    // The dedicated Single guard never leaves its lane. The coverage
    // drills can challenge any runner under the truss.
    const flexible =
      this.switchMarks && !singleRunner && time - frameTime < 0.25 && time - this.lastSeen > 1.35
    const cut = passers.find((p) => {
      const px = X(side, p.x)
      if (px <= 3.1 || px >= 7.8 || p.z <= 3.42 || p.z >= 4.92) return false
      if (!this.railOnly) return true
      if (!flexible || !loaded[p.slot]) return false
      if (time < this.coverUntil) return p.slot === this.mark
      return p.z > 3.5 && p.z < 4.9 && px > 3.65 && px < 6.1 && p.tx > px + 0.12
    })
    if (
      cut &&
      time > AUTO_SECONDS + 4 &&
      time > this.nextCover &&
      time > this.recoverUntil &&
      time < supplyExit - 2
    ) {
      if (this.railOnly) this.mark = cut.slot
      this.coverUntil = time + guardProfiles[this.variant].duration
      this.nextCover = time + guardProfiles[this.variant].reset
    }
    if (cut && time < this.coverUntil) {
      this.candidates = [{ x: cut.x, z: cut.z, label: 'Runner', chosen: false }]
      if (b.z > 5 && x < 6.5) return drive('Round Stage foot', point(6.96, 6.42), 4.8)
      if (b.z < 3.32 && x < 6.5) return drive('Round Stage foot', point(6.96, 1.54), 4.8)
      if (abs(b.z - 4.1) > 0.63) return drive('Challenge inside pass', point(6.79, 4.12), 4.8)
      return drive(
        'Challenge inside pass',
        point(clamp(cut.tx + 0.17, 4.48, 7.76), clamp(cut.tz, 3.81, 4.48)),
        4.85,
      )
    }
    // Rejoin the outside route after a shove, an inside cut or a late preload.
    if (b.z < 2.34 && x < 6.6) return patrol('Return to coverage', point(6.96, 1.54), 4.8)
    if (b.z >= 2.34 && b.z < 5.08 && x < 6.5)
      return patrol('Return to coverage', point(6.97, 4.1), 4.8)
    if (this.railOnly && b.z < 6.09 && x <= 5.3)
      return patrol('Cross to Source lane', point(4.53, 6.8), 4.85)
    if (b.z < (this.railOnly ? 6.12 : 5.35) && x > 5.3)
      return patrol('Cross to Source lane', point(7.65, 6.95), 4.8)
    // Keep one camera slot through pickup, outbound run and the empty
    // return. The inside supplier can cross closer without stealing the
    // assignment. If the mark disappears, reacquire on the rail only.
    let rival = lane.sort((p, q) => dist(b, p) - dist(b, q)).at(0)
    if (this.switchMarks) {
      // A loaded outbound crossing takes priority over an empty return.
      // Retain a small lead for the current mark to avoid alternating
      // targets in traffic. A rival disappearing into the truss gives
      // up the lane as soon as the next exposure arrives.
      const cost = (p: (typeof lane)[number]) =>
        hypot(x - p.tx, b.z - p.tz) +
        0.45 * abs(p.tz - 7.18) -
        (loaded[p.slot] ? 2.25 : 0) -
        (p.slot === this.mark ? 0.82 : 0) -
        clamp(p.tx - X(side, p.x), -0.55, 0.55)
      rival = lane.sort((a, b) => cost(a) - cost(b))[0]
      if (this.mark !== rival?.slot) {
        this.mark = rival?.slot
        this.contestSince = undefined
        if (rival && loaded[rival.slot]) this.recoverUntil = 0
      }
    } else if (this.railOnly) {
      rival = lane.find((p) => p.slot === this.mark)
      if (!rival && (this.mark === undefined || time - this.lastSeen > 1.35))
        rival = lane
          .filter((p) => p.z > 6.81 || (p.slot === 2 && p.z > 6.18))
          .sort((p, q) => q.z - p.z)[0]
      if (rival) {
        this.mark = rival.slot
        this.lastSeen = time
      }
    }
    const close = rival && dist(b, rival) < 1.48
    if (close) this.contestSince ??= time
    else this.contestSince = undefined

    this.candidates = lane.map((p) => ({
      x: p.x,
      z: p.z,
      label: p === rival ? 'Mark' : 'Runner',
      chosen: false,
    }))
    // Bound even open-floor shoves that never start a referee pin count.
    // Brake early if pushed back toward the diagonal Source wall.
    const approaching =
      x < 4.22 || x + sign(side) * b.vx * 0.32 < (this.railOnly && rival ? 4.47 : 3.95)
    if (
      approaching ||
      (close && player.load.seconds > 1.2 && time >= this.recoverUntil) ||
      (this.contestSince !== undefined && time - this.contestSince > 2.45 + this.style * 0.48)
    ) {
      this.recoverUntil = time + 0.92
      this.contestSince = undefined
    }
    if (time < this.recoverUntil) {
      // When pushed past the passer, leave sideways first. A straight
      // return to our Wing here would keep pushing into the same robot.
      if (x > 6.45 && b.z > 6.2 && rival && close && X(side, rival.x) < x)
        return drive('Reset passing lane', point(x, this.railOnly ? 6.24 : 5.42), 4.5)
      if (this.railOnly) {
        // A returning passer can carry us all the way into its Source.
        // First slip across its heading, then attack the exit from the
        // open side. Don't brake to a stop at the recovery point.
        if (rival && close && X(side, rival.x) > x && b.z > 6.42)
          return drive('Reset passing lane', point(x, 6.16), 4.8)
        const clear = point(4.72, 6.24)
        if (dist(b, clear) < 0.36 && !close) this.recoverUntil = time
        else return drive('Reset passing lane', clear, 4.8)
      } else {
        if (x > 5.25) return drive('Reset passing lane', point(4.4, 6.58), 4.5)
        if (b.z > 5.73 && x < 4.28) return drive('Clear Source traffic', point(4.46, 5.57), 4.35)
        return drive('Reset passing lane', point(4.73, 5.63), 4.35)
      }
    }
    // On a coordinated steal, hold the gap for the loaded crossing.
    // Move across the lane to reset when an empty robot comes back.
    // Apply the same open-floor contest limit before either rail policy.
    if (this.switchMarks && x >= 4.15) {
      if (!rival)
        return patrol(
          'Watch Source lane',
          this.lanes.cross(b, point(6.02, 6.98), point(6.21, 7.49)),
          4.85,
        )
      if (!loaded[rival.slot]) {
        if (X(side, rival.x) > x && dist(b, rival) < 1.95)
          return drive('Reset passing lane', point(x, b.z < rival.z ? 6.22 : 7.55), 4.6)
        return drive('Guard Source exit', point(6.02, clamp(rival.tz, 6.31, 7.48)), 4.85)
      }
      return drive(
        'Cut off pass',
        point(
          x < 5.45 && X(side, rival.x) > x
            ? clamp(rival.tx + 0.18, 4.67, 7.36)
            : clamp(rival.tx - 0.8, 4.67, 6.25),
          clamp(rival.tz, 6.24, 7.53),
        ),
        defaultLimits.maxSpeed,
      )
    }
    if (!rival)
      return patrol(
        'Watch Source lane',
        this.lanes.cross(b, point(4.52, 6.3), point(6.74, 7.18)),
        4.8,
      )
    const nx = X(side, rival.x)
    const z = clamp(rival.tz, 6.24, 7.53)
    const envelope = { ...rival, yaw: 0, half: b.half * Math.SQRT2 + 0.12 }
    if (nx < 3.25 || pocket(opponent(side), envelope) === 'Source')
      return drive(
        'Guard Source exit',
        this.lanes.cross(b, point(4.42, this.railOnly ? 6.22 : 5.72), point(4.54, 7.33)),
        4.45,
      )
    return drive(
      'Cut off pass',
      point(
        clamp(rival.tx + 0.18, 4.48, guardProfiles[this.variant].reach + 1.42 + this.style * 0.45),
        z,
      ),
      4.95,
    )
  }
}

// Both pressure roles use the same observation of a scorer.
// The second slot marks a visible Note in the mechanism.
class ScorerTrack {
  private camera: Sight
  constructor(perfect: boolean) {
    this.camera = new Sight(perfect)
  }
  private motion = new Motion()
  observe(now: number, own: XZ, scorer: Player) {
    const b = this.camera.visible(own, scorer.body) ? scorer.body : undefined
    this.camera.record(now, [b, scorer.held ? b : undefined])
  }
  sample(time: number) {
    const frame = this.camera.snapshot(time)
    const [p, loaded] = frame?.centers ?? []
    const track = this.motion.sample(p, frame?.time ?? time)
    if (track && frame) return { ...track, loaded: !!loaded, age: time - frame.time }
  }
}

// An empty cycler can interrupt its normal route for a short challenge.
// Re-evaluate possession, public amplification, pickup races and protected
// space every command. Break off early when a better pickup opens up.
export class Challenge {
  private tracks: ScorerTrack[] = []
  private cover = new Coverage()
  private amplified = false
  private until = 0
  private next = 0

  constructor(
    private variant: Variant,
    private perfect = false,
  ) {}
  observe(now: number, own: XZ, rivals: Player[], boosted: boolean) {
    for (const [slot, p] of rivals.entries())
      (this.tracks[slot] ??= new ScorerTrack(this.perfect)).observe(now, own, p)
    this.amplified = boosted
  }
  command(time: number, player: Player, drive: Drive, brief = false) {
    // Select the live receiver from delayed observations. On a role swap
    // each slot keeps its own velocity history.
    const seen = this.tracks
      .flatMap((track) => {
        const r = track.sample(time)
        if (!r || r.age > 0.21 || X(player.side, r.p.x) < 9.8 || r.p.z > 3.29) return []
        return [{ ...r, cost: dist(player.body, r.p) - (r.loaded ? 1 : 0) }]
      })
      .sort((a, b) => a.cost - b.cost)[0]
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
    if (
      brief &&
      ((time >= this.until && time < this.next) ||
        ready ||
        notes.some((n) => dist(b, n) < 2.1 && dist(n, b) < dist(n, future) + 0.46))
    )
      return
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
      if (brief) return
      if (
        now?.area === 'Podium' ||
        ahead?.area === 'Podium' ||
        x > 4.16 ||
        X(enemy, p.x) > 3.35 ||
        b.z > 3.14
      )
        return
      const clear = (vz < -0.42 && p.z > 1.07) || gap < 1.36
      const exit = clear
        ? point(clamp(x + 0.8, 2.4, 3.88), 2.64)
        : this.cover.cross(b, point(2.42, 2.22), point(3.97, 1.83))
      return { ...drive('Cover Amp exit', exit, 3.6, sign(side) > 0 ? 0 : Math.PI), intake: true }
    }
    const pickup = notes.sort((a, b) => dist(a, future) - dist(b, future))[0]
    const race = pickup && dist(pickup, future) < 1.93
    const closing = (b.x - p.x) * (vx - b.vx) + (b.z - p.z) * (vz - b.vz) > 0
    const active = time < this.until
    if (!active) {
      if (time < this.next) return
      const range = (aggressive ? 2.62 : 1.8) + (this.amplified ? 0.65 : 0) + (closing ? 0.27 : 0)
      if (gap > range || !(loaded || race || (closing && (aggressive || this.amplified)))) return
      this.until = time + (brief ? 0.85 : aggressive ? 2.25 : 1.24) + (this.amplified ? 0.42 : 0)
      this.next = this.until + (brief ? 1.85 : aggressive ? 0.33 : 0.64)
    }
    // Close across the shooter's travel, or put the intake between the
    // approaching scorer and its next pickup. Keep away from the Amp tape.
    const cut = !loaded && pickup ? min(0.85, 0.9 / max(0.1, dist(pickup, future))) : 0
    const tx = X(enemy, future.x) + (pickup ? cut * (X(enemy, pickup.x) - X(enemy, future.x)) : 0)
    const tz = future.z + (pickup ? cut * (pickup.z - future.z) : 0)
    const goal = point(
      clamp(tx - (loaded ? 0.23 : 0.04), 1.58, 3.95),
      clamp(tz - 0.09, brief ? 1.72 : 1.28, 2.93),
    )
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
// Only Overpowered has the scorer’s exact current velocity.
export class Press {
  private track: ScorerTrack
  private cover = new Coverage()
  private nextFlank = 0
  private closingSince?: number
  private switchUntil = 0
  private flankGoal?: XZ
  private entered = false
  private flank = 1
  private episode = 0

  constructor(
    private seed: number,
    perfect = false,
  ) {
    this.track = new ScorerTrack(perfect)
  }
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
    if (!track)
      return drive('Guard Speaker', this.cover.cross(b, away(2.32, opening), away(4.52, 1.76)))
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
    if (pocket(enemy, envelope(p)) || min(p.z, predict.z) < 1.46 || b.z + b.vz * 0.22 < 1.24) {
      // Keep a lane of stopping room. Cut across the next delivery
      // from the Speaker side without chasing through the protected tape.
      const inside = away(clamp(targetX, 1.62, 2.73), 2.61)
      const outside = away(clamp(targetX + 1.62, 3.88, 4.85), 2.29)
      return drive('Block Amp exit', this.cover.cross(b, inside, outside), 4.3)
    }
    if (min(dist(p, pad), dist(predict, pad)) < 1.04)
      return drive(
        'Guard Podium exit',
        this.cover.cross(
          b,
          away(2.24, p.z < pad.z ? 2.35 : 5.65),
          away(1.52, p.z < pad.z ? 3.08 : 5.03),
        ),
        3.6,
      )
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
