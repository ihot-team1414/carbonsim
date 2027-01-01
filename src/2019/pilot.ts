import { hypot } from '../../shared/physics/rigid/math'
import type { Alliance, Input } from '../../shared/game'
import { stop, type Base, type Twist } from '../../shared/physics/drive'
import type { RigidRobot, Vec3 } from '../../shared/physics/rigid'
import { Escape } from '../../shared/planning/escape'
import { draw } from '../../shared/sim'
import { assignment, Patrol } from './defense'
import type { DepotView } from './depot'
import { approach, distance, Dock, error, near } from './drive'
import type { Report } from './feedback'
import { atBrushes } from './field'
import {
  bays,
  direction,
  fromRail,
  fromWall,
  hab,
  hatchHeight,
  local,
  middle,
  offset,
  panelY,
  point,
  portY,
  rocket,
  stations,
  type Bay,
  type Face,
  type Station,
  type Wing,
} from './layout'
import { endgame, type Loaders } from './referee'
import { cargoReach, open, panelPress, panelReach, poses, type Preset } from './robot'
import { panelSeat } from './spacecraft'

type Job = { bay: Bay; cargo: boolean }
type Stage =
  | 'defend'
  | 'depot'
  | 'floor'
  | 'pullout'
  | 'start'
  | 'load'
  | 'leave'
  | 'carry'
  | 'release'
  | 'back'
  | 'return'
  | 'park'
const ejectSeconds = 0.21
const sideName = (w: Wing) => (w === -1 ? 'North' : 'South')
const label = ({ bay: b, cargo }: Job) =>
  sideName(b.wing) +
  (b.craft === 'ship' ? ' ship' : ' rocket ' + (b.level + 1)) +
  (cargo ? ' · Cargo' : ' · Hatch')
const place = (b: Bay, cargo: boolean): Preset =>
  cargo ? (b.craft === 'ship' ? 'Cargo ship' : poses[4 + b.level]) : poses[b.level]
const landmark = (b: Bay, cargo: boolean): Face => (cargo ? b.port : b)
const lineUp = (f: Face, out: number, across = 0): Base => ({
  ...offset(f, out, across),
  yaw: f.yaw + Math.PI,
})
const pickup = (s: Station, cargo: boolean) =>
  lineUp(s, cargo ? cargoReach + 0.205 : panelReach + atBrushes)
const faced = (side: Alliance) => (direction(side) > 0 ? 0 : Math.PI)
const straight = (p: Base, x: number, z: number): Base => ({ x, z, yaw: p.yaw })

/** Two pilots service the rockets. The third protects preloads and tops up
 * the ship. Plans are queues of attempts, never a source of match points. */
function jobs(side: Alliance, lane: number, southFirst: boolean): Job[] {
  const craft = bays.filter(
    (b) => b.side === side && (lane ? b.craft === 'rocket' && b.wing === lane : b.craft === 'ship'),
  )
  const work: Job[] = []
  if (!lane) {
    // A ship runner leaves on the side of the last panel. Choose opposite
    // starting wings so a defender can challenge either traffic lane.
    if (southFirst) craft.sort((a, b) => b.wing - a.wing)
    for (const b of craft.filter((b) => !b.blank).sort((a, b) => a.end - b.end))
      work.push({ bay: b, cargo: false })
    for (const b of craft) work.push({ bay: b, cargo: true })
  } else {
    for (let level = 0; level < 3; level++) {
      for (const cargo of [false, true])
        for (const b of craft) if (b.level === level) work.push({ bay: b, cargo })
    }
  }
  return work
}

function goal(job: Job): Base {
  const { bay: b, cargo } = job
  if (!cargo) return lineUp(b, panelReach + panelSeat - panelPress)
  if (b.craft === 'ship') return lineUp(b, cargoReach + 0.123)
  return lineUp(b.port, cargoReach + 0.186, Math.sign(local(b.port, b).across) * 0.021)
}

export class Pilot {
  private stage: Stage = 'start'
  private since = 0
  private reached = 0
  private attempts: Job[]
  private job: Job
  private path: Base[] = []
  private dock?: Dock
  private selected: Preset = 'Hatch 1'
  private override = false
  private landed = false
  private active = false
  private emptySince = 0
  private waiting?: number
  private release?: { until: number; panel: boolean; power: number; reaim: boolean }
  private speed: number
  private lane: number
  private station: Station
  private turn = 0
  private launch: number
  private finish: number
  private readonly id: number
  private readonly bot: RigidRobot
  readonly patrol?: Patrol
  status = ''
  target?: Vec3
  private escape: Escape

  constructor(
    bot: RigidRobot,
    readonly side: Alliance,
    seed: number,
    /** Who has a loading station, or the floor in front of its own HAB. */
    private queue: Map<Station | Alliance, number>,
    private depot: DepotView,
  ) {
    this.bot = bot
    this.id = bot.id
    this.escape = new Escape(this.id % 2 ? 1 : -1)
    this.lane = [-1, 1, 0][this.id % 3]
    if (!this.lane && assignment(seed, side)) this.patrol = new Patrol(seed, side, this.id)
    this.attempts = jobs(side, this.lane, !!this.patrol && side === 'red')
    this.job = this.attempts[0]
    this.station = this.loader()
    this.speed = 2.87 + draw(seed, 10 + this.id) * 0.66
    this.launch = 0.11 + draw(seed, 20 + this.id) * 0.28
    this.finish = endgame + [0, 1.3, 4][this.id % 3] + draw(seed, 31 + this.id)
    this.cue()
  }

  private loader() {
    return stations.find((s) => s.side === this.side && s.wing === this.job.bay.wing)!
  }
  private free() {
    for (const place of [this.station, this.side])
      if (this.queue.get(place) === this.id) this.queue.delete(place)
  }
  // Three robots that line up on the HAB together only push each other about. One
  // goes first. A partner that takes too long loses its turn.
  private yieldsHab(now: number) {
    const first = this.queue.get(this.side)
    if (first === undefined || first === this.id) {
      this.queue.set(this.side, this.id)
      this.waiting = undefined
      return false
    }
    const last = this.path[this.path.length - 1]
    if (distance(this.bot.chassis, last) > 2.6) return false
    this.waiting ??= now
    return now - this.waiting < 4
  }
  // The final approaches to a depot and its loading station overlap. Take
  // the same reservation for both, including backing out with a floor ball.
  private waitForLane() {
    const owner = this.queue.get(this.station)
    if (owner === undefined || owner === this.id) {
      this.queue.set(this.station, this.id)
      return
    }
    const wait = this.at(
      this.lane ? 4.37 : 3.42,
      fromRail(this.station.wing, this.lane ? 0.881 : 2.853),
      this.station.yaw + Math.PI,
    )
    return approach(this.bot.chassis, wait, 1.9)
  }
  private cue() {
    const { bay, cargo } = this.job
    const loading = this.stage === 'load'
    this.status = loading
      ? (cargo ? 'Catch Cargo' : 'Collect panel') + ' · ' + sideName(this.station.wing)
      : this.stage === 'return' || this.stage === 'park'
        ? (this.dock?.status ?? 'Return to HAB')
        : label(this.job)
    this.target = loading
      ? point(this.station, 0, cargo ? 1.118 : hatchHeight)
      : this.dock
        ? point(this.dock.target(), 0, hab.mid)
        : point(landmark(bay, cargo), 0, cargo ? portY(bay) : panelY(bay))
  }
  private change(stage: Stage, now: number, path: Base[] = []) {
    this.stage = stage
    this.since = now
    this.reached = 0
    this.path = path
    this.cue()
  }
  private at(x: number, z: number, yaw: number): Base {
    return { x: fromWall(this.side, x), z, yaw }
  }
  private choose(board: Report, carrying?: string) {
    const eligible = ({ bay, cargo }: Job) => {
      if (carrying && cargo !== (carrying === 'cargo2019')) return false
      const sealed = bay.blank || board.panels.has(bay)
      return cargo ? sealed && !board.cargo.has(bay) : !sealed
    }
    const wanted = this.override
      ? bays
          .filter((b) => b.side === this.side)
          .map((b) => ({
            bay: b,
            cargo: carrying ? carrying === 'cargo2019' : poses.indexOf(this.selected) >= 3,
          }))
          .filter(
            (j) =>
              eligible(j) &&
              (['Chute', 'Floor'].includes(this.selected) ||
                place(j.bay, j.cargo) === this.selected),
          )
          .sort((a, b) => distance(this.bot.chassis, goal(a)) - distance(this.bot.chassis, goal(b)))
      : []
    const next = wanted[0] ?? this.attempts.find(eligible)
    if (!next) return false
    this.job = next
    this.station = this.loader()
    return true
  }
  private completeAttempt(retry = true) {
    this.turn = 0
    this.attempts = this.attempts.filter(
      (j) => j.bay !== this.job.bay || j.cargo !== this.job.cargo,
    )
    if (retry) this.attempts.push(this.job)
  }
  private cycle(now: number, board: Report) {
    this.free()
    const holding = this.bot.held[0]?.kind
    if (!this.choose(board, holding)) {
      this.home(now)
      return
    }
    if (holding) this.delivery(now)
    else if (this.job.cargo && this.patrol?.start(now, this.bot.chassis)) this.change('defend', now)
    else if (this.job.cargo && (!this.lane || (this.override && this.selected === 'Floor'))) {
      const p = this.bot.chassis
      const wing = this.job.bay.wing
      const to = this.at(3.19, middle + wing * 2.125, faced(this.side) + Math.PI)
      const way = fromWall(this.side, p.x) > 5.29 ? [this.at(4.48, p.z, to.yaw), to] : [to]
      this.change('depot', now, way)
      this.status = 'Collect Cargo · ' + sideName(wing) + ' depot'
      this.target = point(to, 2.19, 0.166)
    } else this.collect(now)
  }
  private collect(now: number) {
    const s = this.station,
      pose = pickup(s, this.job.cargo)
    const p = this.bot.chassis
    const way: Base[] = []
    // Leave the side of the ship before crossing in front of it.
    if (fromWall(this.side, p.x) > 4.7 && (p.z - middle) * s.wing < 0)
      way.push(this.at(4.45, p.z, pose.yaw))
    if (fromWall(this.side, p.x) > rocket.x + 0.22 && Math.abs(p.z - middle) > middle - 1.35)
      way.push(this.at(rocket.x + 1.425, fromRail(s.wing, 1.743), pose.yaw))
    if (fromWall(this.side, p.x) > rocket.x - 0.21)
      way.push(this.at(rocket.x - 1.27, fromRail(s.wing, this.lane ? 1.678 : 2.405), pose.yaw))
    if (Math.abs(p.z - s.z) > middle - 0.2)
      way.push(this.at(3.94, fromRail(s.wing, 2.39), pose.yaw))
    way.push(this.at(2.88, fromRail(s.wing, 1.572), pose.yaw), this.at(1.609, s.z, pose.yaw), pose)
    this.change('load', now, way)
  }
  private delivery(now: number) {
    const { bay: b, cargo } = this.job,
      to = goal(this.job)
    const p = this.bot.chassis
    const way: Base[] = []
    if (b.craft === 'ship') {
      if (b.end === 1) {
        way.push(this.at(4.1, to.z, to.yaw), straight(to, to.x, to.z + b.wing * 0.262))
      } else if (Math.abs(p.z - to.z) > 0.8) way.push(this.at(3.87, to.z, to.yaw))
    } else if (cargo || b.end > 0) {
      const lane = fromRail(b.wing, 1.595)
      way.push(this.at(rocket.x - 1.27, lane, to.yaw))
      if (!cargo) way.push(this.at(rocket.x + 1.413, lane, to.yaw))
    }
    const gap = offset(landmark(b, cargo), 0.967, cargo ? local(landmark(b, cargo), to).across : 0)
    way.push({ ...gap, yaw: to.yaw }, to)
    this.change('carry', now, way)
  }
  private back(now: number) {
    const { bay, cargo } = this.job
    this.change('back', now, [lineUp(landmark(bay, cargo), 1.086)])
  }
  // The grip indication clears before the hardware clears the bore. Finish
  // the same stroke across driver/assist changes and queued presets.
  private eject(now: number, panel: boolean, ship: boolean) {
    this.release ??= {
      until: now + ejectSeconds,
      panel,
      power: panel ? 0.45 : ship ? 0.51 : 0.92,
      reaim: false,
    }
    return this.release
  }
  private releasing(now: number, pressed = false) {
    if (!this.release) return false
    const { panel, power, until } = this.release
    const r = this.bot
    if (now < until) {
      if (panel) {
        // Open in place. A second tap must not send the empty slide out again.
        const target = [...r.joints]
        target[2] = open
        r.aim(target)
      }
      r.eject(power, panel ? 'hatch' : 'cargo2019')
    } else if (panel && (r.joints[1] > 0 || pressed)) {
      // Even open, the fingers can hook the falling rim. Pull them clear
      // before extending for another panel, including with V held down.
      r.stop()
      r.aim('stow')
    } else return false
    return true
  }
  private home(now: number) {
    this.free()
    const lane = [0, 1, -1][this.id % 3]
    this.dock = new Dock(this.side, lane)
    const q = this.dock.target(),
      p = this.bot.chassis
    const way: Base[] = []
    const x = fromWall(this.side, p.x)
    const wing = p.z < middle ? -1 : 1
    if (x > rocket.x + 0.35 && Math.abs(p.z - middle) > 2.47)
      way.push(this.at(rocket.x + 1.42, fromRail(wing, 1.78), q.yaw))
    if (x > 4.86) way.push(this.at(4.29, fromRail(wing, 2.28), q.yaw))
    if (x < 2.7 && Math.abs(p.z - middle) > 1.69)
      way.push(this.at(3.41, fromRail(wing, 1.256), q.yaw))
    // The ship pilot can return from the south to the north deck just as
    // the north rocket pilot heads for centre. Cross on separate lanes.
    const approachX = lane === -1 ? 4.42 : 3.23
    if (x > 2.27 || Math.abs(p.z - q.z) > 0.43) way.push(this.at(approachX, q.z, q.yaw))
    this.change('return', now, way)
  }
  private follow(tolerance: number, max: number, waitAtGap = false): Twist {
    const p = this.bot.chassis
    while (
      this.path.length > (waitAtGap ? 2 : 1) &&
      distance(p, this.path[0]) < (this.path.length === 2 ? 0.063 : 0.216)
    )
      this.path.shift()
    const q = this.path[0]
    if (!q || near(p, q, tolerance)) return stop
    return approach(p, q, max)
  }
  private maneuver(now: number, board: Report, loaders: Loaders, forced: boolean) {
    const r = this.bot,
      p = r.chassis
    if (!this.dock && (forced || now >= this.finish)) this.home(now)
    const elapsed = now - this.since
    const held = r.held[0]
    switch (this.stage) {
      case 'start':
        r.stop()
        if (now < this.launch) return stop
        if (fromWall(this.side, p.x) < 2.98)
          return approach(p, this.at(3.22, middle + this.lane * hab.lane, faced(this.side)), 2.52)
        this.cycle(now, board)
        return stop
      case 'defend': {
        r.stop()
        r.aim('defense')
        const cmd = this.patrol!.drive(now, p)
        if (cmd) return cmd
        this.cycle(now, board)
        return stop
      }
      case 'depot': {
        r.aim('Floor')
        r.stop()
        if (this.path.length === 1) {
          const wait = this.waitForLane()
          if (wait) return wait
        }
        const cmd = this.follow(0.024, this.speed)
        if (cmd !== stop) return cmd
        const target = this.depot.leading(now, this.side, this.job.bay.wing)
        if (!target) {
          this.collect(now)
          return stop
        }
        const z = target.z + this.job.bay.wing * 0.04
        const q = this.at(
          fromWall(this.side, target.x) + cargoReach - 0.14,
          z,
          faced(this.side) + Math.PI,
        )
        this.change('floor', now, [q])
        this.target = [target.x, 0.165, target.z]
        this.status = 'Rollers down · Cargo'
        return stop
      }
      case 'floor': {
        r.intake('cargo2019', 0.51)
        if (
          held ||
          elapsed > 2.95 ||
          r.clashes.some((c) => c.other.type === 'fixture' && elapsed > 1.6)
        ) {
          this.change('pullout', now, [this.at(3.19, p.z, faced(this.side) + Math.PI)])
          return stop
        }
        return this.follow(0.008, 1.22)
      }
      case 'pullout': {
        r.stop()
        if (elapsed > 0.34) r.aim('Cargo ship')
        const cmd = this.follow(0.09, 2.3)
        if (cmd === stop) {
          if (held) this.delivery(now)
          else this.collect(now)
        }
        return cmd
      }
      case 'load': {
        const cargo = this.job.cargo
        r.aim(cargo ? 'Chute' : 'Hatch 1')
        if (held) {
          r.stop()
          this.change('leave', now, [this.at(2.663, this.station.z, this.station.yaw + Math.PI)])
          return stop
        }
        if (this.path.length <= 3) {
          const wait = this.waitForLane()
          if (wait) return wait
        }
        const cmd = this.follow(0.0007, this.path.length === 1 ? 0.93 : this.speed)
        if (this.path.length === 1 && near(p, this.path[0], 0.017) && r.arrived) {
          r.intake(cargo ? 'cargo2019' : 'hatch', cargo ? 0.5 : 1)
          loaders.request(r, this.side)
          if (!this.reached) this.reached = now
          if (now - this.reached > 1.6) {
            this.free()
            this.turn++
            if (this.turn > 1) this.completeAttempt(false)
            this.cycle(now, board)
          }
        } else r.stop()
        return cmd
      }
      case 'leave':
        r.stop()
        if (fromWall(this.side, p.x) > 2.476) {
          this.delivery(now)
        }
        return this.follow(0.015, 2.54)
      case 'carry': {
        // Keep the throat reserved until the outbound robot is clear of its
        // teammate's inbound lane, including the sweep of the elevator.
        if (fromWall(this.side, p.x) > 4.19 || Math.abs(p.z - this.station.z) > 1.91) this.free()
        const { bay, cargo } = this.job
        if (!held) {
          if (!this.emptySince) this.emptySince = now
          if (now - this.emptySince > 0.17) {
            this.emptySince = 0
            // A dropped panel can obstruct the approach. Try another open
            // bay before circling back to the one we could not reach.
            this.completeAttempt()
            this.cycle(now, board)
          }
          return stop
        }
        this.emptySince = 0
        r.stop()
        // Travel with the elevator down. Braking with it up tips the robot over.
        const close = this.path.length < 2 || distance(p, this.path.at(-1)!) < 1.25
        r.aim(close ? place(bay, cargo) : cargo ? 'Cargo ship' : 'Hatch 1')
        // Keep the ring outside the sill until the elevator is at height.
        // Pressing while the lift is still rising can strip it off the fingers.
        const cmd = this.follow(
          0.0005,
          this.path.length === 1 ? 0.405 : close ? Math.min(1.3, this.speed) : this.speed,
          !r.arrived,
        )
        // A panel that already bears on its bay stops the robot a little short.
        const { vx, vz } = r.velocity
        const seated = !cargo && near(p, this.path[0], 0.014) && hypot(vx, vz) < 0.01
        if (this.path.length === 1 && (near(p, this.path[0], 0.004) || seated) && r.arrived) {
          if (!this.reached) this.reached = now
          if (now - this.reached > (cargo ? 0.086 : 0.191)) {
            this.change('release', now)
          }
        } else this.reached = 0
        // Something holds it just short of the bay. Back off and try another one.
        if (this.path.length === 1 && elapsed > 14) {
          this.completeAttempt()
          this.back(now)
        }
        return cmd
      }
      case 'release': {
        const { bay, cargo } = this.job
        this.eject(now, !cargo, bay.craft === 'ship')
        if (elapsed > ejectSeconds) {
          this.completeAttempt()
          this.back(now)
        }
        return stop
      }
      case 'back': {
        r.stop()
        const cmd = this.follow(0.043, 1.4)
        if (cmd === stop || elapsed > 1.35) this.cycle(now, board)
        return cmd
      }
      case 'return':
        r.stop()
        if (!held) r.aim('stow')
        if (!this.path.length || (this.path.length === 1 && near(p, this.path[0], 0.115))) {
          this.free()
          this.change('park', now)
          return stop
        }
        if (this.yieldsHab(now)) return stop
        return this.follow(0.012, 2.95)
      case 'park':
        this.cue()
        return this.dock!.drive(r)
    }
  }

  step(now: number, board: Report, loaders: Loaders, input?: Input): Twist {
    const r = this.bot
    // Reaching out before the drop from the HAB would knock the panel off.
    if (!this.landed && fromWall(this.side, r.chassis.x) > hab.line + r.spec.half) {
      this.landed = true
      if (!this.override) r.aim('Hatch 1')
    }
    if (input?.pose && poses.includes(input.pose as Preset)) {
      this.free()
      this.selected = input.pose as Preset
      this.override = true
      this.active = false
    }
    if (input?.special && !board.left.has(r.id)) {
      this.status = 'Cross the HAB line before climbing'
      return approach(
        r.chassis,
        this.at(3.36, middle + hab.lane * this.lane, faced(this.side)),
        2.3,
      )
    }
    const onJacks = this.dock && (r.joints[3] > 0 || r.joints[4] > 0)
    if (!input || input.assist || input.special) {
      if (input && !this.active && now > this.launch && !input.special && !onJacks) {
        this.dock = undefined
        if (board.left.has(r.id)) this.cycle(now, board)
        else this.change('start', now)
      }
      this.active = true
      const command = this.maneuver(now, board, loaders, !!input?.special)
      if (!this.releasing(now)) this.release = undefined
      // On the HAB there is nowhere to back off to.
      if (this.stage === 'park') return command
      return this.escape.drive(now, command, r.velocity, !r.held.length)
    }
    if (this.active) {
      this.free()
      this.active = false
      if (!this.override) {
        if (this.stage === 'load') this.selected = this.job.cargo ? 'Chute' : 'Hatch 1'
        else if (this.stage === 'floor') this.selected = 'Floor'
        else this.selected = place(this.job.bay, this.job.cargo)
      }
    }
    // Once the drive wheels lift, only the docking sequence may drive the
    // casters. Free steering here could ram an extended jack into a riser.
    if (
      onJacks ||
      (this.dock &&
        !input.vx &&
        !input.vz &&
        !input.omega &&
        !input.pose &&
        !input.eject &&
        !input.intake)
    ) {
      r.hold()
      r.stop()
      this.status = 'Climb paused · Hold X to resume'
      return stop
    }
    this.dock = undefined
    const held = r.held[0]
    const panel = held ? held.kind === 'hatch' : poses.indexOf(this.selected) < 3
    if (input.eject) {
      const stroke = this.eject(now, panel, this.selected === 'Cargo ship')
      if (!stroke.panel) stroke.until = now + ejectSeconds
    }
    if (input.pose && this.release) this.release.reaim = true
    if (!this.releasing(now, input.eject)) {
      if (input.pose || input.intake || this.release?.reaim) r.aim(this.selected)
      this.release = undefined
      if (input.intake) {
        r.intake(panel ? 'hatch' : 'cargo2019', panel ? 1 : 0.5)
        loaders.request(r, this.side)
      } else r.stop()
    }
    this.status =
      (held ? (panel ? 'Hatch held' : 'Cargo held') : input.intake ? 'Intake on' : 'Drive') +
      ' · ' +
      this.selected
    if (this.choose(board, held?.kind)) {
      const { bay, cargo } = this.job
      const loose =
        !held && this.selected === 'Floor'
          ? this.depot.leading(now, this.side, bay.wing)
          : undefined
      this.target = held
        ? point(landmark(bay, cargo), 0, cargo ? portY(bay) : panelY(bay))
        : loose
          ? [loose.x, 0.165, loose.z]
          : point(this.station, 0, cargo ? 1.118 : hatchHeight)
    } else this.target = undefined
    // With the sticks centred and intake held, the retroreflectors can guide
    // the last few centimetres. Driver motion always cancels this correction.
    if (
      !held &&
      input.intake &&
      !input.eject &&
      (this.selected === 'Hatch 1' || this.selected === 'Chute') &&
      !input.vx &&
      !input.vz &&
      !input.omega
    ) {
      for (const s of stations) {
        if (s.side !== this.side) continue
        const q = pickup(s, !panel)
        if (distance(r.chassis, q) > 0.38 || Math.abs(error(r.chassis.yaw, q.yaw)) > 0.33) continue
        this.status = 'Aligning · ' + sideName(s.wing) + ' station'
        this.target = point(s, 0, panel ? hatchHeight : 1.118)
        return approach(r.chassis, q, 0.46)
      }
    }
    return { vx: input.vx, vz: input.vz, omega: input.omega }
  }
}
