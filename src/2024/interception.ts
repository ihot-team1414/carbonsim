import { createField } from '../../shared/planning'
import { BOUNDS, OBSTACLES, LENGTH, SOURCES, X, sign, type XZ } from './field'
import { SHOOTER, stagingSpots } from './notes'
import { turn, type Player } from './robot'
import { ENDGAME_START, type Match2024 } from './rules'
import { Transit, type Mark } from './transit'
import type { Command2024, DecisionPoint } from './types'
import { Motion, Sight } from './vision'
import { canFeedHome, onPodium, opponent, pocket } from './zones'

const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math
const field = createField(BOUNDS, OBSTACLES)
const dist = (a: XZ, b: XZ) => hypot(b.x - a.x, b.z - a.z)
type Target = XZ & { id: number; at?: number; area?: boolean }
type Track = XZ & { vx: number; vz: number }
type Job = 'scorer' | 'passer' | 'guard'
type Race = { note: Target; value: number; seconds: number }

// Time to get the front roller to the ring. A robot going the wrong
// way first spends part of its acceleration budget reversing.
function arrival(b: Track, n: XZ, pace = 1) {
  const d = dist(n, b)
  const closing = ((n.x - b.x) * b.vx + (n.z - b.z) * b.vz) / max(0.01, d)
  return max(0, d - 0.49) / (4.5 * pace) + min(0.45, d * 0.32) - closing * 0.085
}

// Local option available to every position in the lineup. Never consult
// last touch, opponent commands, or the simulator's future landing point.
export class Interception {
  private readonly sight: Sight
  // Two partners and three rivals compete for the pickup. The last
  // three sight slots also include loaded rivals for clearance checks.
  private readonly motion = Array.from({ length: 5 }, () => new Motion())
  private claim?: { landing?: Target; id: number; until: number; best: number; advanced: number }
  private outlet?: { id: number; point: XZ; until: number }
  private retry = 0
  private rivalCharged = false
  private rivalBoosted = false
  private readonly transit = new Transit()
  path: Mark[] = []
  action = ''
  options: DecisionPoint[] = []
  constructor(private readonly player: Player) {
    this.sight = new Sight(player.perfect)
  }
  observe(time: number, allies: Player[], rivals: Player[], score: Match2024) {
    const own = this.player.body
    const empty = (p: Player) => (this.sight.visible(own, p.body) && !p.held ? p.body : undefined)
    this.sight.record(time, [
      ...allies.filter((p) => p !== this.player).map(empty),
      ...rivals.map(empty),
      ...rivals.map((p) => (this.sight.visible(own, p.body) ? p.body : undefined)),
    ])
    this.rivalCharged = score.charge === 2
    this.rivalBoosted = score.amplified
  }
  reset(): undefined {
    if (!this.action && !this.claim && !this.outlet && !this.path.length) return
    this.action = ''
    this.claim = this.outlet = undefined
    this.path = []
    this.options = []
    this.transit.reset()
  }

  private races(m: Match2024, job: Job, planned?: number) {
    const time = m.elapsed
    const a = this.player,
      { side, body: b } = a
    const frame = this.sight.snapshot(time)
    if (!frame || time - frame.time > 0.22) return []
    const tracks = this.motion.map((t, i) => {
      const v = t.sample(frame.centers[i], frame.time)
      return v && { ...v.p, vx: v.vx, vz: v.vz }
    })
    const floor = a.floor(time)
    // The bearing points back along the measured arc. A rival delivery
    // travels toward the far end, away from our alliance wall.
    const incoming = a.flights
      .snapshot(time)
      .filter(
        (n) =>
          n.at > time &&
          n.bearing !== undefined &&
          sign(side) * cos(n.bearing) < -0.25 &&
          !floor.some((p) => p.id === n.id),
      )
    // Bridge the last bounce until the floor exposure arrives. Once
    // the floor position is measured it supersedes the prediction.
    const last = this.claim?.landing
    const candidates: Target[] = [...floor, ...incoming]
    for (const patch of a.flights.areas(time))
      if (patch.toward === opponent(side) && !floor.some((p) => p.id === patch.id))
        candidates.push({ ...patch, area: true })
    if (
      last?.at &&
      time - last.at <= 0.14 &&
      last.at - time < 0.22 &&
      !candidates.some((n) => n.id === last.id)
    )
      candidates.push(last)
    const targets = candidates.filter((n) => {
      const x = X(side, n.x)
      // Leave our own receiving lane, Source queue and protected pockets
      // alone. In the far Wing budget room to rotate clear of the tape.
      if (x < LENGTH / 2 || x > LENGTH - 1.45 || (x > 11.6 && n.z > 4.7)) return false
      // The roller reaches forward of the chassis. Test the footprint
      // at intake contact rather than centering the robot on the ring.
      const scale = 0.44 / max(0.44, dist(b, n))
      const envelope = {
        x: n.x + (b.x - n.x) * scale,
        z: n.z + (b.z - n.z) * scale,
        half: b.half * Math.SQRT2 + 0.12,
        yaw: 0,
      }
      return !pocket(opponent(side), envelope) && !onPodium(opponent(side), envelope)
    })
    if (!targets.length) return []
    const scorer = job === 'scorer',
      guard = job === 'guard'
    const pickup = floor.find((n) => n.id === planned)
    const source = dist(b, SOURCES[side].feed) / 4.4 + 1.65
    const choices: Race[] = []
    for (const n of targets) {
      const d = dist(b, n)
      const continuing = this.claim?.id === n.id
      const stock = targets.some((o) => o.id !== n.id && dist(o, n) < 2.25)
      const x = X(side, n.x)
      // Avoid driving into an occupied protected pocket, even when the
      // robot on the tape is carrying and therefore out of the pickup race.
      if (
        x > 11.6 &&
        (d > (stock ? 4.95 : 3.85) ||
          n.z < 0.92 ||
          frame.centers.slice(5).some((p) => p && dist(p, n) < (p.z < 1.28 ? 1.92 : 1.3)))
      )
        continue
      if (d > 7.5 || (guard && (x > 10.2 || d > (stock ? 6.5 : 2.65)))) continue
      const theta = atan2(n.z - b.z, n.x - b.x) - b.yaw
      const drive = max(arrival(b, n, a.performance.pace), abs(atan2(sin(theta), cos(theta))) / 3.6)
      const seconds = max(drive, (n.at ?? time) - time)
      let rival = Infinity,
        mate = Infinity
      tracks.forEach((t, i) => {
        if (!t) return
        const eta = arrival(t, n)
        if (i < 2) mate = min(mate, eta)
        else rival = min(rival, eta)
      })
      // A second ring lets us lose the race to the front of a pile.
      // Give the closer empty teammate first choice on a lone delivery.
      if (!continuing && (mate < seconds || rival + (stock ? 0.72 : 0.1) < seconds)) continue
      if (continuing && !stock && rival + 0.65 < seconds) continue
      if (!continuing && scorer && pickup && pickup.id !== n.id && dist(b, pickup) < d - 0.75)
        continue
      const delivery = scorer ? max(0, x - 4) / 4.2 + 0.65 : max(0, x - 9.6) / 4 + 1.55
      // Compare role-specific detour budgets in seconds. The weights
      // are policy estimates, separate from the referee's scoring model.
      const denial = this.rivalBoosted ? 1.15 : this.rivalCharged ? 0.85 : 0.36
      const credit = m.ampRemaining > seconds + delivery ? 1.25 : 0
      const budget = guard ? 0.55 : scorer ? 1.05 : min(2, source - 0.95)
      // The trip to their scoring pocket also denies a short reload.
      // Raise its value only if we can leave immediately with the ring.
      const wing = x > 11.6 ? 0.45 : 0
      const value =
        budget +
        wing +
        denial +
        credit +
        (stock ? 0.7 : 0) +
        (continuing ? 0.8 : 0) -
        seconds -
        delivery * 0.42 -
        max(0, seconds - rival) * 0.6
      if (value > 0) choices.push({ note: n, value, seconds })
    }
    return choices.sort((a, b) => b.value - a.value)
  }

  command(m: Match2024, job: Job, planned?: number): Command2024 | undefined {
    const a = this.player,
      { body: b, side } = a,
      time = m.elapsed
    this.action = ''
    if (a.held) {
      // A scorer already has a legal scoring plan. A passer or idle
      // guard should unload here instead of driving back to the Source.
      if (this.claim && job !== 'scorer' && a.held.id === this.claim.id)
        this.outlet = {
          id: a.held.id,
          point: stagingSpots(side)[a.passes % 3],
          until: time + 5,
        }
      this.claim = undefined
      const out = this.outlet
      if (!out || out.id !== a.held.id || (time > out.until && a.held.state !== 'feed'))
        return this.reset()
      a.passTarget = out.point
      const ready = canFeedHome(side, b, false, SHOOTER.clearSeconds)
      this.action = ready ? 'Relay stolen Note' : 'Clear wing with Note'
      this.options = [{ ...out.point, label: 'Pass', chosen: true }]
      if (ready || a.held.state === 'feed') {
        this.path = [{ x: b.x, z: b.z }]
        return { target: 'pass', aim: true, shoot: hypot(b.vx, b.vz) < 1.65 }
      }
      const exit = { x: X(side, 9.52), z: b.z < 3 ? 1.55 : 4.15 }
      const leg = this.transit.follow(time, b, [exit])
      if (!leg && !field.clearSegment(b.x, b.z, 0.55, exit.x, exit.z, 0.55)) return this.reset()
      this.path = leg?.path ?? [{ x: b.x, z: b.z }, exit]
      return {
        target: 'pass',
        vx: leg?.vx ?? (exit.x - b.x) * 3,
        vz: leg?.vz ?? (exit.z - b.z) * 3,
      }
    }
    if (this.outlet) this.retry = time + 0.65
    this.outlet = undefined
    if (m.phase !== 'teleop' || time > ENDGAME_START - 5 || time < this.retry) return this.reset()
    const choices = this.races(m, job, planned)
    const race = choices.find((r) => r.note.id === this.claim?.id) ?? choices[0]
    if (!race) {
      // Losing the race should not start another cross-field reversal
      // every time a new camera exposure arrives.
      if (this.claim) this.retry = time + 1.15
      return this.reset()
    }
    const n = race.note
    const d = dist(b, n)
    if (this.claim?.id !== n.id) {
      this.transit.reset()
      this.claim = {
        id: n.id,
        until: time + race.seconds + 1.2,
        best: d,
        advanced: time,
      }
    }
    const claim = this.claim
    claim.landing = n.at ? n : undefined
    if (d < claim.best - 0.07) {
      claim.best = d
      claim.advanced = time
    }
    if (time > claim.until || (time - claim.advanced > 0.96 && !n.at)) {
      this.retry = time + 1.5
      return this.reset()
    }
    const yaw = atan2(n.z - b.z, n.x - b.x)
    // Approach the edge of the area. Commit the rollers to a particular
    // pickup only after a floor observation or a precise 1414 forecast.
    const offset = n.area ? Math.min(d, 0.95) : 0.44
    const target = { x: n.x - offset * cos(yaw), z: n.z - offset * sin(yaw) }
    const leg = this.transit.follow(time, b, [target], 4.95, n.area ? 0 : 1.2)
    if (!leg && !field.clearSegment(b.x, b.z, 0.52, target.x, target.z, 0.52)) return this.reset()
    const angle = atan2(sin(yaw - b.yaw), cos(yaw - b.yaw))
    const drive =
      !n.area && d < 0.31
        ? -0.85
        : abs(angle) > 0.47 && d < 1.25
          ? 0
          : min(4.5, sqrt(9 * max(0, d - offset)))
    this.path = leg?.path ?? [{ x: b.x, z: b.z }, target]
    this.action =
      (n.area ? 'Cover pass area ' : n.at ? 'Intercept pass ' : 'Steal Note ') + (n.id + 1)
    this.options = [{ x: n.x, z: n.z, label: 'Note ' + (n.id + 1), chosen: true }]
    return {
      vx: leg?.vx ?? drive * cos(yaw),
      vz: leg?.vz ?? drive * sin(yaw),
      omega: turn(angle),
      intake: true,
    }
  }
}
