import { detour, Transit } from './transit'
import { recoveryAction } from './load'
import { PassLane, SourceDuel } from './lanes'
import { passProfiles, type Variant } from './strategy'
import { Cycle, guardedLane, type Relay } from './cycle'
import type { Match2024 } from './rules'
import { Challenge, Press, PinRelease, SupplyDefense, supplyExit } from './press'
import { defaultLimits, type Body } from '../../shared/physics'
import { Sight } from './vision'
import { draw } from '../../shared/sim'
import {
  LENGTH,
  PARKS,
  WIDTH,
  SOURCES,
  inFeedLane,
  X,
  sign,
  type SourceBay,
  type Alliance,
  type XZ,
} from './field'
import { canFeedHome, wingEdge, markingsFor, opponent, overlaps, pocket } from './zones'
import { passMark, SHOOTER, stagingSpots, solveShot } from './notes'
import { turn, type Player } from './robot'
import { AUTO_SECONDS, ENDGAME_START, MATCH_SECONDS } from './rules'
import type { Command2024, Defense, Note } from './types'

const { sin, cos, atan2, min, max, hypot, abs, sqrt, PI } = Math
const distance = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const wrap = (a: number) => atan2(sin(a), cos(a))
function follow(b: Body, p: XZ, yaw: number, cap = defaultLimits.maxSpeed) {
  const d = distance(b, p)
  const k = min(4.5, cap / max(d, 0.001), sqrt(9 / max(0.001, d)))
  return {
    vx: (p.x - b.x) * k,
    vz: (p.z - b.z) * k,
    omega: turn(wrap(yaw - b.yaw)),
  }
}

const relayRadius = 1.9
/** The pass that a robot will make once it has stopped at a point. */
function settled(b: Body, at: XZ, side: Alliance, goal: XZ) {
  const there = { ...b, ...at, vx: 0, vz: 0, omega: 0 }
  return solveShot(there, side, 'pass', passMark(there, side, goal))
}

export class Passer {
  private readonly drop: XZ
  // Both the partner call and the pickup list use the same camera footprint.
  relayNotes(time: number) {
    return this.player.floor(time).filter((n) => distance(n, this.drop) < relayRadius)
  }

  watchRelay = false
  receiving = false
  alternate?: XZ
  private committed?: { id: number; drop: XZ }
  handoff(time: number, adapt: boolean) {
    const stock = this.relayNotes(time).length
    if (!adapt) return { carry: stock >= 4 }
    const marks =
      this.vision
        .snapshot(time)
        ?.centers.slice(1)
        .filter((p): p is XZ => !!p && distance(p, this.drop) < 3.2) ?? []
    if (!marks.length) return { carry: stock >= 4 }
    // Report the clearer shoulder of the receiving lane. A crowded
    // handoff or an absent receiver warrants a direct carry instead.
    const choices = [0.93, 1.94].map((z) => ({ x: X(this.player.side, 6.96), z }))
    const gap = (p: XZ) => min(...marks.map((r) => distance(r, p)))
    const alternate = choices.sort((a, b) => gap(b) - gap(a))[0]
    const carry =
      stock >= 3 || gap(alternate) < 0.94 || distance(this.player.body, alternate) > 2.75
    return { carry, alternate }
  }
  readonly bay: SourceBay
  get pad() {
    return SOURCES[this.player.side].pads[this.bay]
  }
  private spots
  private outlets
  private vision: Sight
  private screenUntil = 0
  private stalledSince?: number
  private escape?: XZ
  private separateUntil = 0
  private cycle?: Cycle
  private route = new PassLane()
  private duel?: SourceDuel
  private teammate?: Sight
  private wideCut = false
  get candidates() {
    if (this.action === recoveryAction) return []
    if (this.duel?.options.length) return this.duel.options
    return this.cycle?.candidates ?? this.route.options
  }
  get inbound() {
    return this.cycle?.lastIncoming ?? -Infinity
  }
  resumeAfterDefense() {
    this.cycle?.resumeAfterDefense()
  }
  get wantsSource() {
    return !this.parking && (!this.cycle || this.cycle.sourcing)
  }
  private lateCut = false
  private deepRelease = false
  private aroundStage = false
  private parking = false
  private lastPickup?: { id: number; since: number }
  private retry?: { id: number; after: number }
  private tried?: { id: number; since: number }
  private given = new Map<number, number>()
  private waiting?: number
  private throughStage = false
  private returnByRail = false
  private get relay() {
    return this.job === 'relay'
  }
  private get relief() {
    return this.job === 'support' || this.job === 'cycle' || this.job === 'guard'
  }
  screens = 0
  screening = false
  bypass = false
  observe(time: number, partner: Player, opponents: Player[], notes: readonly Note[] = []) {
    this.cycle?.observe(time, notes)
    const own = this.player.body
    const visible = (b: Body) => (this.vision.visible(own, b) ? b : undefined)
    this.teammate?.record(time, [visible(partner.body)])
    this.vision.record(time, [
      partner.held ? visible(partner.body) : undefined,
      ...opponents.map((o) => visible(o.body)),
    ])
  }
  readonly transit = new Transit()
  path: XZ[] = []
  action = 'Preload'
  constructor(
    readonly player: Player,
    private lane: number,
    private seed: number,
    private job: 'pair' | 'relay' | 'support' | 'cycle' | 'guard' = 'pair',
    private variation = 0,
    private variant: Variant = 0,
    intercept: Variant = 0,
    adaptive = false,
    evade = false,
  ) {
    if (evade && this.relay) {
      this.duel = new SourceDuel()
      this.teammate = new Sight(player.perfect)
    }
    this.vision = new Sight(player.perfect)
    const { side } = player
    this.drop = { x: X(side, 7.5), z: 1.45 }
    // A single supplier can use the shorter outside circuit in either roster slot.
    // Leave the inner bay to a cycler crossing back through the Stage.
    const outer = this.job === 'guard' || (!this.relief && (lane || this.relay))
    this.bay = outer ? 1 : 0
    this.spots = stagingSpots(side)
    // Spread consecutive passes. A sole relay keeps the third landing
    // near the Amp so the scorer can reload without crossing the defender.
    this.outlets = [[2.73, 0.97], [1.78, 1.15], this.relay ? [2.34, 1.43] : [2.57, 2.36]].map(
      ([x, z]) => ({ x: X(side, x), z }),
    )
    if (this.job === 'cycle') this.cycle = new Cycle(player, variant, intercept, adaptive)
    player.passTarget = this.spots[lane]
  }

  command(
    time: number,
    canScreen = true,
    soloPasser = false,
    assignment: 'solo' | 'shared' | 'split' | 'relay' = 'solo',
    match?: Readonly<Match2024>,
    marked = false,
    roaming = false,
    outlet?: Relay,
    patrol = 0,
    singleRunner = false,
  ): Command2024 {
    const routes = assignment === 'relay' ? 'split' : assignment
    this.screening = this.bypass = this.receiving = false
    if (!this.player.held) this.committed = undefined
    const { player: a, lane: i, pad } = this
    this.duel?.begin(time, !!a.held)
    if (!a.held) this.deepRelease = this.aroundStage = false
    // Keep the rejected rail visible while following the committed cut.
    if (!this.throughStage || !a.held || a.held.state === 'feed') this.route.options = []
    if (!a.held && this.lateCut) {
      this.lateCut = this.throughStage = false
    }
    const profile = passProfiles[this.variant]
    const { side, body: b } = a
    const x = X(side, b.x),
      yaw = side === 'blue' ? 0 : PI
    // Offset opposing crossings. After midfield, fork to separate handoffs.
    // The protected Stage extends beyond the truss feet in endgame.
    // Shift both lanes toward the rail to preserve turning clearance.
    if (routes !== 'split') this.parking = false
    const paired = routes !== 'solo'
    const relay = this.relay && (soloPasser || paired) && time > AUTO_SECONDS
    const inside = time >= ENDGAME_START ? 6.88 : 6.28
    const outside = time >= ENDGAME_START ? 7.5 : 7.42
    // Draw per possession, never per frame. A driver stays committed to a
    // landing point and its release checks even when another route opens.
    const channel = 62000 + i * 1000 + 4 * a.passes
    const jitter = (k: number) => this.variation * (draw(this.seed, channel + k) * 2 - 1)
    let lane =
      (i || relay ? outside : inside) + 0.1 * (draw(this.seed, 20000 + 2 * a.passes + i) - 0.5)
    if (time > AUTO_SECONDS)
      lane = min(WIDTH - b.half * Math.SQRT2 - 0.01, lane + jitter(0) * 0.045)
    const crossLane = side === 'blue' ? inside : time >= ENDGAME_START ? outside : 7.43
    const ampLane = side === 'blue' ? 1.83 : 0.85
    const auto = time <= AUTO_SECONDS
    const drive = (
      label: string,
      p: XZ,
      heading = yaw,
      cap = defaultLimits.maxSpeed,
      gates = [p],
    ) => {
      this.action = label
      const leg =
        !auto && a.evasion && cap > 0 ? this.transit.follow(time, b, gates, cap) : undefined
      const around = leg || auto || cap <= 0 || label === recoveryAction ? undefined : detour(b, p)
      this.path = leg?.path ?? [{ x: b.x, z: b.z }, ...(around ? [around] : []), ...gates]
      const cmd = leg
        ? { vx: leg.vx, vz: leg.vz, omega: turn(wrap(heading - b.yaw)) }
        : follow(b, around ?? p, heading, cap)
      return { ...cmd, target: 'pass' as const }
    }
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    const collect = (p: XZ, label = auto ? 'Collect midfield' : 'Load at Source') => {
      const heading = atan2(p.z - b.z, p.x - b.x)
      const d = distance(p, b)
      // A shove or a moving feed can leave the ring behind the rollers.
      // Reverse to expose it to the intake again instead of pinning it.
      const speed =
        d < 0.36 ? -0.78 : abs(wrap(heading - b.yaw)) > 0.42 ? 0 : min(2.35, max(0, d - 0.4) * 5)
      return {
        ...drive(label, p, heading, speed),
        intake: true,
      }
    }
    // Aim each preload back into its own receiving lane during the run
    // out. The Stage passer would turn too far tracking the bearing
    // from rest. Lead with its expected release pose, then use live aim.
    if (auto && routes === 'split' && !a.passes && a.held) {
      const p = point(5.82, i ? 0.84 : 7.36)
      a.passTarget = point(i ? 2.55 : 2.38, i ? 1.05 : 3.38)
      const preset = !i && time < 0.73
      const heading = preset ? settled(b, p, side, a.passTarget).yaw : yaw
      return {
        ...drive('Opening relay', p, heading, 4.7),
        aim: !preset,
        shoot: !preset && x > 3 && canFeedHome(side, b, true, SHOOTER.clearSeconds),
      }
    }
    const exit = a.load.pullback(time, side, b)
    if (exit) {
      this.stalledSince = this.escape = undefined
      this.separateUntil = time
      if (this.throughStage && x > 13.1) this.wideCut = true
      return drive(recoveryAction, exit, b.yaw, 2.3)
    }
    if (!auto && this.cycle && match) {
      const command = this.cycle.command(
        time,
        match,
        this.vision.snapshot(time)?.centers.slice(1) ?? [],
        drive,
        marked,
        roaming,
        outlet,
        patrol,
        singleRunner,
      )
      if (command) return command
    }
    // A direct Source trip needs both driving legs. The two-leg relay
    // can work later. Stop the first leg in time to receive, redirect
    // and finish a last pickup before sending the middle robot to Park.
    const cutoff = MATCH_SECONDS - (assignment === 'relay' ? (i ? 8.5 : 5.8) : 11.5)
    // Finish any feed before leaving. Once committed to parking, a new
    // stock report must not send the rail robot back across the field.
    if (routes === 'split' && a.held?.state !== 'feed' && (this.parking || time >= cutoff)) {
      this.parking ||= assignment === 'relay' || !a.held || time >= MATCH_SECONDS - 8.5
      if (this.parking) {
        const approach = i ? 6.95 : 7.4
        if (x > 9 && b.z < 6.88) return drive('Clear Stage for Park', point(x, 7.5), yaw)
        if (x > approach + 0.27)
          return drive('Return for Park', point(approach, x > 9 ? 7.5 : 6.95), yaw)
        if (time < MATCH_SECONDS - 1.55)
          return drive('Clear climb lane', point(approach, i ? 5.6 : 2.95), yaw)
        return drive('Park at Stage', PARKS[side][i ? 1 : 0], yaw)
      }
    }
    // Keep the first landing well inside midfield. The rail robot never
    // sends a Source pickup straight into our Wing. The second robot can
    // finish an existing long carry before taking over the short leg.
    if (assignment === 'relay' && !auto && time < cutoff) {
      const drop = this.drop
      const outlet = i === 1 && x > 12.5 && b.z > 5.52
      const home = i === 0 && canFeedHome(side, b, false, SHOOTER.clearSeconds)
      if (a.held) {
        this.lastPickup = this.waiting = undefined
        if (outlet || home) {
          if (a.held.state !== 'feed') {
            if (outlet) {
              if (this.committed?.id !== a.held.id)
                this.committed = { id: a.held.id, drop: this.alternate ?? drop }
              a.passTarget = this.committed.drop
            } else a.passTarget = this.outlets[a.passes % this.outlets.length]
          }
          return {
            ...drive(outlet ? 'Outlet to midfield' : 'Relay to wing', point(x, b.z)),
            aim: true,
            shoot: hypot(b.vx, b.vz) < 1.8,
          }
        }
      } else if (i === 0) {
        // Use delivered IDs only. A Note jammed along the wall should
        // lose priority long enough to attempt the next delivery.
        const n = this.relayNotes(time)
          .filter((n) => n.id !== this.retry?.id || time >= this.retry.after)
          .sort((u, v) => distance(u, b) - distance(v, b))[0]
        if (n && distance(n, b) < 2.6) {
          this.receiving = this.watchRelay
          this.waiting = undefined
          if (this.lastPickup?.id !== n.id) this.lastPickup = { id: n.id, since: time }
          if (time - this.lastPickup.since < 4.5) return collect(n, 'Collect relay')
          this.retry = { id: n.id, after: time + 3 }
        }
        this.lastPickup = undefined
        // A missed call or an intercepted pass cannot reserve the
        // handoff forever. Rejoin the direct Source route if supply dries up.
        const setup = point(6.74, drop.z)
        if (distance(b, setup) < 1) this.waiting ??= time
        const inbound = a.landings(time).find((n) => distance(n, drop) < relayRadius)
        const nearby =
          !!inbound ||
          a.flights.areas(time).some((n) => n.toward === side && distance(n, drop) < relayRadius)
        if (nearby) this.waiting = time
        this.receiving = this.watchRelay && (nearby || time - (this.waiting ?? time) < 2)
        if (time - (this.waiting ?? time) < 6) {
          if (x > 12.3 && b.z > 5.3) return drive('Clear Source', point(11.55, 4.22))
          if (x > 9.35 && b.z > 2.45) return drive('Through the Stage', point(8.64, 4.17))
          if (x < 6.35 && b.z > 2.95) return drive('Clear Stage', point(7.42, max(b.z, 4.38)))
          if (this.watchRelay && inbound && distance(inbound, b) < 2.6) {
            const contact = point(X(side, inbound.x) - 0.48, max(0.76, inbound.z))
            if (X(side, contact.x) > 6.47 && contact.z < 2.35)
              return { ...drive('Receive relay', contact), intake: true }
          }
          return { ...drive('Meet midfield relay', setup), intake: true }
        }
      }
    } else this.lastPickup = this.waiting = this.retry = undefined
    const observed = this.vision.snapshot(time)
    const snapshot = observed && time - observed.time <= 0.25 ? observed : undefined
    const mate = snapshot && this.teammate?.snapshot(time)?.centers[0]
    const rivals = this.duel ? snapshot?.centers.slice(1) : undefined
    const guard = rivals?.some((p) => p && p.z > 5.45 && X(side, p.x) > 9 && X(side, p.x) < 13.5)
    // Only reuse an inside crossing late after seeing the guard stay on
    // the rail on the way out. Look again before committing the return.
    const occupied = (left: number, right: number, low: number, high: number) =>
      rivals?.some(
        (p) => p && p.z > low && p.z < high && X(side, p.x) > left && X(side, p.x) < right,
      )
    const free = guard && !occupied(8, 14.5, 2.65, 6.1)
    // Give the Stage runner both legs of the gap and its inside pickup.
    // A teammate being held out on the rail cannot reach the merge in
    // time to use it. Take that window while the guard is occupied.
    const mateX = mate ? X(side, mate.x) : 0
    const insideTrip = mate && mate.z > 3.18 && (mate.z < 6.1 || mateX > 11.5)
    const supplying = insideTrip && mateX > 10.6
    const reserve = routes === 'split' && (!this.duel || (!!insideTrip && mateX > 8))
    if (
      this.duel?.canReturn &&
      !auto &&
      !this.throughStage &&
      time >= ENDGAME_START &&
      time < MATCH_SECONDS - 12 &&
      a.held &&
      a.held.state !== 'feed' &&
      free &&
      x > 13.05 &&
      b.z > 6.1 &&
      !reserve
    ) {
      this.throughStage = this.wideCut = this.lateCut = true
    }
    if (this.lateCut && x > 12.7 && b.z > 5.12 && (!snapshot || occupied(9, 14.4, 3.2, 5.95))) {
      this.lateCut = this.throughStage = this.wideCut = false
      return drive('Yield at Stage', point(13.84, 7.42), b.yaw, 4)
    }
    const bypass = this.lateCut || this.duel?.cutting
    // Even a guard closer to the rail can push our own bumper onto the
    // protected tape. Anticipate lateral drift before protection begins.
    if (
      !bypass &&
      routes === 'split' &&
      time >= ENDGAME_START - 1 &&
      a.held?.state !== 'feed' &&
      b.z > 5.25 &&
      b.z + min(0, b.vz) * 0.32 < 6.57 &&
      x > 8.55 &&
      x < 13.45
    ) {
      const guard = snapshot?.centers.find(
        (p, k) => k > 0 && p && distance(p, b) < 2.48 && p.z > 5.3,
      )
      if (guard) {
        const away = X(side, guard.x) > x ? -1 : 1
        return drive('Yield at Stage', point(x + away * 1.22, 7.45), b.yaw, 4)
      }
    }
    // Also give space to an opponent already beside the protected Stage.
    if (!bypass && time >= ENDGAME_START && b.z > 5.25 && a.held?.state !== 'feed') {
      const stage = markingsFor[opponent(side)].stage
      const blocked = this.vision
        .snapshot(time)
        ?.centers.some(
          (p, slot) =>
            slot > 0 &&
            p &&
            p.z < b.z &&
            distance(b, p) < 2.15 &&
            overlaps({ ...p, yaw: 0, half: Math.SQRT2 * b.half + 0.6 }, stage),
        )
      if (blocked) {
        // Once outside the protected footprint, keep going along the rail.
        // Holding the current x indefinitely traps both robots side by side.
        const along = b.z > 7.32 ? (a.held ? -1 : 1) : 0
        return drive('Yield at Stage', point(x + along, 7.5), b.yaw, 3)
      }
    }
    // A loaded runner can use the opposite side of the entire Stage
    // when the rail guard makes contact and the underpass is occupied.
    // Commit for one possession. Leave the inside lane to the partner.
    if (
      a.held &&
      this.duel &&
      !auto &&
      time < ENDGAME_START - 6 &&
      a.held.state !== 'feed' &&
      x > 11.15 &&
      b.z > 5.9 &&
      !this.throughStage &&
      a.impact > 4 &&
      guard &&
      (reserve || occupied(9.35, 12.9, 3.2, 5.2)) &&
      !occupied(9.2, 14.9, 0.6, 2.7) &&
      rivals?.some((o) => o && distance(o, b) < 1.65 && X(side, o.x) < x && o.z > 5.6)
    ) {
      this.aroundStage = true
      this.deepRelease = false
    }
    // If a hit leaves us on the inside shoulder of the Podium post,
    // take the open truss instead of driving back through the foot.
    if (
      this.aroundStage &&
      a.held &&
      x < 13.75 &&
      b.z > 3.4 &&
      b.z < 5 &&
      !auto &&
      time < ENDGAME_START - 6
    ) {
      this.aroundStage = false
      this.throughStage = true
      this.wideCut = true
    }
    if (this.aroundStage && a.held) {
      this.bypass = true
      const gates = [point(9.78, 1.52)]
      if (x > 12.6 && b.z > 2.22) gates.unshift(point(14.24, 1.65))
      if (b.z > 4.9) gates.unshift(point(14.32, 4.58))
      if (gates.length > 1)
        return drive('Round rail guard', gates[0], yaw, defaultLimits.maxSpeed, gates)
    }
    if (
      this.duel &&
      !supplying &&
      routes === 'split' &&
      a.held &&
      a.held.state !== 'feed' &&
      !auto &&
      !this.throughStage &&
      time < ENDGAME_START - 10 &&
      x > 12.3 &&
      b.z > 5 &&
      guard &&
      !occupied(9, 12.8, 3.1, 5.2)
    ) {
      const entry = this.duel.merge(time, side, reserve)
      if (typeof entry !== 'string') return drive(entry.label, entry.p)
      if (entry === 'cut') {
        this.route.options = [{ ...point(10, lane), label: 'Guarded rail', chosen: false }]
        this.throughStage = this.wideCut = true
      }
    }
    if (
      this.duel &&
      !auto &&
      !this.throughStage &&
      routes !== 'shared' &&
      (!a.held || ((reserve || time >= ENDGAME_START - 10) && a.held.state !== 'feed'))
    ) {
      const move = this.duel.steer(time, side, b, snapshot, reserve)
      if (move) {
        this.bypass = true
        // Feints and bumper rolls are local steering overrides. A long
        // bypass is one curve through all the gates in the chosen lane.
        // At endgame the first gate is a decision point. Budget a stop
        // there until we know whether a guard will follow onto the tape.
        const checkStage = time >= ENDGAME_START && this.duel.cutting && x < 10.12 && b.z > 4.25
        if (!checkStage && move.path.length > 1 && distance(b, move.path[0]) > 1.2)
          return drive(move.label, move.path[0], yaw, defaultLimits.maxSpeed, move.path)
        const cmd = drive(move.label, move.path[0])
        this.path.push(...move.path.slice(1))
        return cmd
      }
    }
    if (a.held) {
      this.returnByRail = false
      if (!auto && !this.throughStage && a.held.state !== 'feed') {
        // Shoved in between the feet of the Stage, the way out is the other side of it.
        const under = x > 10.6 && x < 13.2 && b.z > 3.1 && b.z < 5.05
        if (under && time < ENDGAME_START - 6) this.throughStage = true
        else if (this.aroundStage) lane = 1.52
        else if (paired && this.relief && time < ENDGAME_START - 10 && x > 12.35 && b.z > 5.6)
          this.throughStage = true
        else if (this.relay) {
          const route = this.route.choose(
            time,
            side,
            b,
            lane,
            this.vision.snapshot(time),
            soloPasser,
            reserve,
            !!a.evasion && soloPasser,
          )
          if (route?.cut) {
            this.throughStage = true
            this.wideCut = route.wide
          }
          if (route) lane = route.lane
        }
      }
      // Abort a stalled crossing before Stage protection starts. Trace
      // the open gap back out before attempting the outside release.
      if (
        !this.lateCut &&
        this.throughStage &&
        time >= ENDGAME_START - 6 &&
        a.held.state !== 'feed' &&
        // If we already cleared the Wing, give the pending pass a
        // chance to finish. Leave four seconds to vacate the Stage.
        (time >= ENDGAME_START - 4 || !canFeedHome(side, b, false, SHOOTER.clearSeconds))
      ) {
        if (x < 11.19 && b.z < 5) return drive('Exit truss', point(12.47, 4.53))
        if (b.z < 6.05) return drive('Exit truss', point(13.38, 6.87))
        this.throughStage = false
      }
      if (this.throughStage) {
        // Start the cut on the Source side of the guard. Clear its front
        // corner before moving across, holding above the Podium post.
        if (this.wideCut && b.z > 6.12 && x > 12.35)
          return drive('Cut under Stage', point(13.48, 5.04), yaw, 4.4)
        if (this.wideCut && x > 13.64 && b.z < 4.95)
          return drive('Round Stage foot', point(14.08, 5.38), yaw, 3.5)
        if (this.wideCut && x > 12.52)
          return drive('Clear rail guard', point(11.84, 5.08), yaw, 4.15)
        this.wideCut = false
        if (x > 13.38 && b.z < 5.42) return drive('Clear Stage foot', point(13.98, 5.82), yaw)
        if (x > 11.65 && b.z > 5.025) return drive('Cut under Stage', point(11.53, 4.18), yaw, 4.9)
        lane = 4.22 + jitter(0) * 0.055
      }
      const targets =
        !auto && (soloPasser || i === 1 || this.job !== 'pair') ? this.outlets : this.spots
      if (a.held.state !== 'feed') {
        const spot = targets[(a.passes * 2 + i) % targets.length]
        // Stage Notes on both sides of the Speaker. Two suppliers
        // feeding the same Amp-side lane give a single thief both passes.
        const far = routes === 'split' && i === 1 && (match?.charge === 2 || match?.amplified)
        a.passTarget = auto
          ? spot
          : {
              x: spot.x + sign(side) * jitter(1) * 0.14,
              z: spot.z + jitter(2) * 0.105 + profile.spread + (far ? 1.5 : 0),
            }
      }
      // Stagger the two launch positions far enough apart for both
      // square bumpers to rotate, even with lateral lane variation.
      const edge = LENGTH - wingEdge - Math.SQRT2 * b.half
      // A lone passer can turn back sooner, still clear of the Wing.
      const offset = relay || this.relief ? profile.depth : !i ? 0.04 : soloPasser ? 0.55 : 0.95
      // A guard can lean on our bumper at the ordinary launch point
      // and prevent yaw alignment. Carry through the pressure first.
      // Keep the extra run-out through this feed, even if sight is lost.
      if (!auto && routes === 'split' && !this.throughStage && guard && x < 12.45 && b.z > 5.7)
        this.deepRelease = true
      // With nobody sharing this release, leave a turn's clearance
      // inside midfield and use the full lane instead of crossing a
      // defender to recover the last few centimetres of lateral error.
      const solo = a.evasion && soloPasser && !auto
      const p = auto
        ? point(wingEdge - 0.14, i ? 1.1 : 6.52)
        : point(this.deepRelease ? 8.05 : edge - (solo ? 0.1 : offset), lane)
      // A passer still in the Amp lane at the horn must clear the
      // truss before merging into the two-way Source lane.
      if (!auto && !this.throughStage && b.z < 4.1 && x < 7.2)
        return drive('Cross midfield', point(8.9, ampLane))
      if (!auto && !this.throughStage && !this.aroundStage && b.z < 5.7 && x < 10.8)
        return drive('Change lane', point(8.9, lane))
      // Latch a relative exit once. A fixed lane coordinate may already be
      // under the chassis. Let the robot turn and feed before timing another jam.
      if (auto || a.held.state !== 'held') this.escape = undefined
      const stalled = !auto && a.held.state === 'held' && a.impact >= 8 && hypot(b.vx, b.vz) <= 0.25
      if (stalled && time >= this.separateUntil + 0.65) this.stalledSince ??= time
      else this.stalledSince = undefined
      if (this.stalledSince !== undefined && time - this.stalledSince > 0.55) {
        const blocker = this.vision
          .snapshot(time)
          ?.centers.filter((r): r is XZ => !!r && distance(r, b) < 1.55)
          .sort((u, v) => distance(u, b) - distance(v, b))[0]
        const away = blocker ? Math.sign(x - X(side, blocker.x)) : i ? -1 : 1
        const z = this.throughStage ? lane : b.z > 6.9 ? 6.32 : 7.48
        this.escape = point(x + 0.76 * away, z)
        this.separateUntil = time + 0.68
        this.stalledSince = undefined
      }
      if (this.escape && time < this.separateUntil) {
        const stepBack = time < this.separateUntil - 0.44
        return drive(
          'Make room to turn',
          stepBack ? { x: this.escape.x, z: b.z } : this.escape,
          b.yaw,
          2.8,
        )
      }
      if (auto && !i && x < 2.3 && b.z < 6.15) return drive('Clear wing', point(2, 6.55))
      // Do not wait for a pinned chassis to reach a fixed firing point.
      const clear = canFeedHome(side, b, auto, SHOOTER.clearSeconds)
      const fire = clear && (distance(b, p) < 1.05 || (!auto && x > 7.8)) && hypot(b.vx, b.vz) < 1.4
      // Turn toward the settled pass bearing while braking. Once slow,
      // switch back to live velocity compensation and normal feed checks.
      const preset =
        (relay || this.relief) && !fire && distance(b, p) < 4 && hypot(b.vx, b.vz) > 1.25
      const setup = preset ? settled(b, p, side, a.passTarget) : undefined
      return {
        ...drive(
          fire
            ? 'Pass to wing'
            : clear
              ? 'Set up pass'
              : auto
                ? 'Return to wing'
                : 'Clear opponent wing',
          solo && fire && abs(b.z - p.z) < 0.75 ? { x: p.x, z: b.z } : p,
          setup?.yaw ?? yaw,
        ),
        preparePass: solo ? setup : undefined,
        aim: !preset && (fire || distance(b, p) < 3.5),
        shoot: fire,
      }
    }
    this.stalledSince = this.escape = undefined
    this.wideCut = false
    this.route.reset()
    if (
      this.throughStage &&
      (routes === 'shared' || (routes === 'split' && this.duel && reserve)) &&
      x < 10.46 &&
      b.z < 6.22
    ) {
      const [loaded, ...rivals] = this.vision.snapshot(time)?.centers ?? []
      // A clear rail leaves our teammate on the outside route. Keep
      // the shorter return unless a merge is likely or already underway.
      this.returnByRail ||=
        this.relay || !!loaded || rivals.some((p) => p && p.z > 5.4 && X(side, p.x) > 9.24)
    }
    if (this.throughStage && this.returnByRail && x < 10.46 && b.z < 6.22) {
      // Empty robots loop around the midfield foot of the truss. Keep
      // the gap one-way so the next loaded teammate can use it at speed.
      return drive('Clear for partner', point(9.45, 6.93), yaw)
    }
    if (this.throughStage && x < 13.5) {
      if (x < 11.19 && b.z < 5) {
        const gate = point(12.47, 4.53)
        return drive(
          'Exit truss',
          gate,
          yaw + sign(side) * 0.6,
          defaultLimits.maxSpeed,
          a.evasion ? [gate, point(13.38, 6.87)] : [gate],
        )
      }
      if (b.z < 6.05) return drive('Exit truss', point(13.38, 6.87), yaw + sign(side) * 0.72, 4.5)
    }
    this.throughStage = false
    const floor = a.floor(time).filter((n) => !(time < (this.given.get(n.id) ?? 0)))
    if (auto) {
      // Each passer owns its outer centre-line pickup, leaving the middle
      // open for the scorer. Never request a Source Note in Auto.
      const outerId = i ? 6 : 10
      const innerId = i ? 7 : 9
      const second = a.passes === 2 && (!i || routes === 'split')
      const id = a.passes === 1 ? outerId : second ? innerId : undefined
      const n = floor.find((n) => n.id === id)
      if (n && X(side, n.x) <= LENGTH / 2 + 0.1 && time < 10) {
        // Meet a still-staged Note straight on. Brake at the front roller
        // offset. Revert to a normal pickup if it has been knocked loose.
        if (
          routes === 'split' &&
          id === outerId &&
          time < 6 &&
          Math.abs(X(side, n.x) - LENGTH / 2) < 0.1
        )
          return {
            ...drive('Collect midfield', point(LENGTH / 2 - 0.43, n.z), yaw),
            intake: true,
          }
        return collect(n)
      }
      if (time > 10) return drive('Stage for Source', point(7.5, i ? ampLane : crossLane))
      return drive('Stage for Source', point(7.28, i ? 1.25 : 6.54))
    }
    // Briefly screen an opponent closing the exit on our loaded partner.
    // Both bodies still use normal motor limits and bumper response.
    const [partner, ...opponents] = this.vision.snapshot(time)?.centers ?? []
    if (time < ENDGAME_START - 1 && canScreen && partner && x > 10 && X(side, partner.x) > 12) {
      const block = opponents.find(
        (p) =>
          p &&
          X(side, p.x) > 11.2 &&
          p.z > 5.75 &&
          distance(p, partner) < 1.85 &&
          distance(p, b) < 2.7,
      )
      if (block) {
        if (time > this.screenUntil + 3) {
          this.screenUntil = time + 1.1
          this.screens++
        }
        if (time < this.screenUntil) {
          this.screening = true
          return drive('Screen defender', { x: block.x - sign(side) * 0.55, z: block.z }, yaw, 2.5)
        }
      }
    }
    // Cross the opponent's Stage between the feet, away from the
    // protected Amp and our own defender. Clear the far lip before
    // turning. Late returns stay in the open Source lane.
    if (this.relief && x < 9.4 && b.z >= 5.9) return drive('Join relay', point(10.2, 6.68))
    if (b.z < 6.03 && x < LENGTH - 3.58 && time < ENDGAME_START - 3) {
      const through = LENGTH - 4.42
      if (x < through - 0.67 && b.z < 4.3) {
        const gate = point(through, x > 9 ? 1.65 : ampLane)
        return drive(
          'Cross midfield',
          gate,
          yaw,
          defaultLimits.maxSpeed,
          a.evasion ? [gate, point(through, 4.38), point(13.24, lane)] : [gate],
        )
      }
      if (x > through - 0.68) return drive('Through the Stage', point(through, lane), yaw, 4.25)
    }
    if (x < 12.35) return drive('Return to Source', point(13.65, x < 10 ? crossLane : lane))
    if (b.z < 4.84) {
      const clear = x > LENGTH - 2.62
      return drive(
        'Round the Stage',
        point(LENGTH - 2.24, clear ? 5.55 : Math.min(b.z, 3.13)),
        yaw,
        3.8,
      )
    }
    if (b.z < 5.45) return drive('Approach Source', point(13.45, lane))
    // Follow the whole feed lane, including a loose Note at the wall
    // that would already prevent the human player from sending another.
    const bay = this.cycle && patrol ? undefined : this.bay
    const pickup = bay === undefined ? SOURCES[side].feed : pad
    const n = floor
      .filter((n) => inFeedLane(side, bay, n))
      .sort((u, v) => distance(u, pickup) - distance(v, pickup))[0]
    // One that stands in the corner can be out of reach. Leave it for a while.
    if (n && distance(n, b) < 0.85 && hypot(b.vx, b.vz) < 0.15) {
      if (this.tried?.id !== n.id) this.tried = { id: n.id, since: time }
      if (time - this.tried.since > 1.5) this.given.set(n.id, time + 8)
    } else this.tried = undefined
    if (n && (soloPasser || this.job !== 'pair') && distance(n, b) < 2.3 && distance(n, b) > 0.39) {
      const theta = atan2(n.z - b.z, n.x - b.x)
      return {
        ...drive(
          'Load at Source',
          n,
          theta,
          min(profile.approach, sqrt(max(0, 10.5 * (distance(n, b) - 0.535)))),
        ),
        intake: true,
      }
    }
    if (n && distance(n, b) < 2.85) return collect(n)
    return {
      ...drive('Return to Source', { x: pad.x - sign(side) * 0.62, z: pad.z }),
      intake: true,
    }
  }
}

// A temporary defensive assignment interrupts an ordinary offensive route.
// The same player, sensors and rollers keep possession across the switch.
export class DefensePlay {
  private vision: Sight
  private until = 0
  private next: number
  private attempts = 0
  private yieldUntil = 0
  private returning = false
  private shadow = false
  private press?: Press
  private challenge?: Challenge
  private cargo: Sight
  opportunity = false
  private supplyDefense?: SupplyDefense
  supplying = false
  get candidates() {
    return this.action === 'Cut off pass' ||
      this.action === 'Guard Source exit' ||
      this.action === 'Challenge inside pass'
      ? (this.supplyDefense?.candidates ?? [])
      : []
  }
  private release = new PinRelease()
  action = ''
  readonly transit = new Transit()
  path: XZ[] = []
  private repositioning = false
  clearingSource = false
  canIntercept = false
  get active() {
    return !!this.action && !this.repositioning && !this.opportunity
  }
  constructor(
    private player: Player,
    private seed: number,
    private slot: number,
    private mode: Defense,
    variation = 0,
    variant: Variant = 0,
    private fluid = false,
    allowSupply = true,
  ) {
    this.vision = new Sight(player.perfect)
    this.cargo = new Sight(player.perfect)
    if (mode === 'steal' && variant) this.challenge = new Challenge(variant, player.perfect)
    if (mode === 'press' && slot > 0) this.press = new Press(seed, player.perfect)
    if ((mode === 'contain' || mode === 'single') && slot > 0)
      this.supplyDefense = new SupplyDefense(
        variation * (draw(seed, 64000 + slot) - 0.5),
        variant,
        mode === 'single',
        fluid,
        allowSupply,
      )
    this.next = AUTO_SECONDS + (slot === 0 ? 2 : 7 + slot * 3) + draw(seed, 51000 + slot) * 3
  }
  observe(time: number, rivals: Player[], boosted = false) {
    this.challenge?.observe(
      time,
      this.player.body,
      this.fluid ? rivals : rivals.slice(0, 1),
      boosted,
    )
    if (this.fluid && this.supplyDefense)
      this.cargo.record(
        time,
        rivals.map((p) =>
          p.held && this.vision.visible(this.player.body, p.body) ? p.body : undefined,
        ),
      )
    this.press?.observe(time, this.player.body, rivals[0])
    this.vision.record(
      time,
      rivals.map((p) => (this.vision.visible(this.player.body, p.body) ? p.body : undefined)),
    )
  }
  // A single radio call from cleanup. Only report defenders that have
  // reached our usual landing area in the delivered camera frame.
  deliveriesCovered(time: number) {
    return (
      this.vision
        .snapshot(time)
        ?.centers.some((p) => p && p.z < 3.25 && X(this.player.side, p.x) < 4.12) ?? false
    )
  }
  clear() {
    this.supplying = false
    this.canIntercept = false
    this.clearingSource = false
    this.opportunity = false
    this.action = ''
    this.path = []
  }
  command(
    time: number,
    available: boolean,
    contest = false,
    singleRunner = false,
  ): Command2024 | undefined {
    this.clear()
    const a = this.player,
      b = a.body,
      side = a.side,
      x = X(side, b.x)
    const source = this.slot === 0
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    const drive = (label: string, p: XZ, cap = 3.85, yaw = side === 'blue' ? 0 : PI) => {
      this.action = label
      const leg =
        a.evasion && distance(b, p) > 5 ? this.transit.follow(time, b, [p], cap) : undefined
      const around = leg ? undefined : detour(b, p)
      this.path = leg?.path ?? [{ x: b.x, z: b.z }, ...(around ? [around] : []), p]
      return leg
        ? { vx: leg.vx, vz: leg.vz, omega: turn(wrap(yaw - b.yaw)) }
        : follow(b, around ?? p, yaw, cap)
    }
    this.repositioning = true
    const frame = this.vision.snapshot(time)
    const visible = frame?.centers ?? []
    const release = this.release.command(
      time,
      a,
      visible,
      drive,
      this.mode === 'single' && time < supplyExit,
    )
    if (release) return release
    const [scorer, ...others] = visible
    // Plan from delayed centers with room for the largest rotated bumper.
    // The referee uses the actual solved poses, including late shoves.
    const enemy = opponent(side)
    const envelope = (p: XZ) => ({
      ...p,
      yaw: 0,
      half: b.half * Math.SQRT2 + 0.12,
    })
    // A screen or a shove can push a robot into the protected Source,
    // even after its defensive assignment has ended.
    if ((source || this.supplyDefense) && time > AUTO_SECONDS && x < 4.3 && b.z > 5) {
      const predicted = envelope({ x: b.x + b.vx * 0.3, z: b.z + b.vz * 0.3 })
      if (
        others.some(
          (r) =>
            r &&
            distance(b, r) < 2.05 &&
            (pocket(enemy, envelope(r)) === 'Source' || pocket(enemy, predicted) === 'Source'),
        )
      ) {
        this.yieldUntil = time + 0.42
      }
      // If returning passers have got goal-side of us, leave across the
      // lane first. Trying to push back into both passers traps us.
      this.clearingSource = time < this.yieldUntil
      if (this.clearingSource && this.mode === 'single') {
        // If a returning passer has carried us behind the tape, exit
        // across its heading before turning back toward midfield.
        if (x < 2.95) return drive('Clear protected Source', point(min(x + 0.45, 2.25), 5.1), 4.5)
        return drive('Clear protected Source', point(b.z > 6.42 ? x : 4.6, 6.16), 4.5)
      }
      if (this.clearingSource)
        return drive('Clear protected Source', x < 2.95 ? point(2.25, 4.89) : point(4.21, 5.72), 3)
    }
    if (!available && !(contest && this.challenge)) return
    if (this.supplyDefense) {
      this.repositioning = time <= AUTO_SECONDS || time >= supplyExit
      const cargo = this.fluid ? this.cargo.snapshot(time)?.centers.map(Boolean) : undefined
      const coverage = this.supplyDefense.command(
        time,
        a,
        this.mode === 'single' ? [...others, scorer] : others,
        drive,
        frame?.time ?? -Infinity,
        cargo && [...cargo.slice(1), cargo[0]],
        singleRunner,
      )
      this.canIntercept = this.supplyDefense.unmarked
      this.supplying = this.supplyDefense.supplying
      return coverage
    }
    this.repositioning = false
    if (this.mode === 'steal') {
      const play = guardedLane(a, others)
        ? undefined
        : this.challenge?.command(time, a, drive, contest)
      // A brief intake contest leaves the full-time rail job with the
      // guard. Only one empty cycler can take this detour per decision.
      this.opportunity = !!play && contest
      return play
    }
    if (this.mode === 'press') return this.press?.command(time, a, drive)
    if (
      this.mode === 'off' ||
      (this.mode === 'source' && !source) ||
      (this.mode === 'raid' && source)
    )
      return
    // A loaded raider leaves by the outside lane and resumes the normal pass.
    if (this.returning) {
      if (b.z < 6.08 && x > 12.3)
        return drive(a.held ? 'Extract' : 'Exit wing', point(LENGTH - 2.25, 6.55))
      this.returning = false
    }
    if (source && time > 125) return
    if (!source && time >= ENDGAME_START - 2.5) {
      this.until = 0
      if (x > 12.3 && b.z < 5.9) return drive('Clear the Stage', point(LENGTH - 2.25, 6.55))
      return
    }
    if (!a.held && time >= this.next && (source ? x < 5 : x > 11.5)) {
      const k = 52000 + 1000 * this.slot + this.attempts++ * 4
      this.until = time + (source ? 4 : 4.8) + draw(this.seed, k) * 2
      this.next = this.until + (this.mode === 'mixed' ? 15 : 8) + draw(this.seed, k + 1) * 8
      this.shadow = this.slot === 2 && draw(this.seed, k + 2) < 0.7
    }
    if (a.held || time >= this.until) {
      if (!source && x > 12.3 && b.z < 5.6 && this.until > 0) {
        this.returning = true
        this.until = 0
        return drive(a.held ? 'Extract' : 'Exit wing', point(LENGTH - 2.25, 6.55))
      }
      return
    }
    if (source) {
      const near = others
        .filter((p): p is XZ => !!p)
        .sort((u, v) => distance(b, u) - distance(b, v))[0]
      const lane = near ? max(6.1, min(7.32, near.z)) : 6.64
      if (near && pocket(enemy, envelope(near)) === 'Source')
        return drive('Guard Source exit', point(4.08, lane), 2.6)
      if (b.z < 5.2 && x < 3.3) return drive('Block Source', point(2.52, 5.4), 2.8)
      if (x < 3.5 && b.z < 5.9) return drive('Block Source', point(3.86, 5.52), 2.8)
      return drive('Block Source', point(LENGTH - 12.66, lane))
    }
    if (b.z > 5.2 && x < LENGTH - 2.9) return drive('Enter wing', point(LENGTH - 2.27, 5.9))
    const podium = markingsFor[enemy].podium
    if (
      scorer &&
      (scorer.z < 1.94 || pocket(enemy, envelope(scorer)) || distance(scorer, podium) < 1.16)
    )
      return drive('Give scorer space', point(LENGTH - 2.08, scorer.z < 2 ? 3.18 : 5.74), 2.8)
    const n = a
      .floor(time)
      .filter(
        (n) =>
          X(side, n.x) > LENGTH - 3.5 && n.z > 1.54 && n.z < 4.75 && !pocket(enemy, envelope(n)),
      )
      .sort((u, v) => distance(b, u) - distance(b, v))[0]
    if (n && (!this.shadow || !scorer)) {
      const yaw = atan2(n.z - b.z, n.x - b.x)
      const cap = distance(b, n) < 1.8 && abs(wrap(yaw - b.yaw)) > 0.5 ? 0 : 3
      return { ...drive('Steal', n, cap, yaw), intake: true }
    }
    if (scorer)
      return drive(
        'Shadow',
        { x: scorer.x - sign(side) * 0.85, z: max(2.48, scorer.z + 0.22) },
        2.65,
      )
    return drive('Contest wing', point(LENGTH - 2.4, 3.75))
  }
}
