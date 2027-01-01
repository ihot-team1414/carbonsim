import { bumperGive } from './calibration'
import { nearestClimb } from './climb'
import { ENDGAME_START } from './rules'
import { Transit } from './transit'
import { rankSequences, sequences, type Sequence } from './sequence'
import { reception, receiveDrive, type Reception } from './receive'
import { recoveryAction } from './load'
import { cleanupProfiles } from './strategy'
import { draw } from '../../shared/sim'
import { defaultLimits, FieldContacts } from '../../shared/physics'
import {
  createField,
  expandBox,
  firstFeasible,
  rankByRate,
  shortestPath,
  timedPath,
  type Point,
} from '../../shared/planning'
import {
  AMPS,
  BOUNDS,
  FIELD,
  LENGTH,
  OBSTACLES,
  SOURCES,
  SPEAKERS,
  WIDTH,
  X,
  type XZ,
} from './field'
import { wingEdge, canFeedHome, opponent, pocket } from './zones'
import { ampDock, ampWall, passMark, SHOOTER, solveShot, sourceStop, stagingArea } from './notes'
import type { DecisionPoint, AutoView, Command2024, Aim, Landing } from './types'

const { hypot, abs, sin, cos, atan2, min, max, sqrt } = Math
const distance = (a: XZ, b: XZ) => hypot(b.x - a.x, b.z - a.z)
const at = ({ x, z }: XZ): Point => [x, z]
const wrap = (a: number) => atan2(sin(a), cos(a))
/** From lining up under the chain to hanging clear of the carpet, with some to spare. */
const climbSeconds = 6
const legal = (x: number, z: number) =>
  x >= 0.59 && z >= 0.59 && x <= LENGTH - 0.59 && z <= WIDTH - 0.59
const walls = new FieldContacts(FIELD)
const field = createField(BOUNDS, OBSTACLES)
type Task = {
  key: string
  point: XZ
  sight?: XZ
  label?: string
  goal?: Aim
  note?: number
  stage?: boolean
  landing?: Landing
  reception?: Reception
  standby?: boolean
  sequence?: Sequence
}
type Route = {
  task: Task
  waypoints: XZ[]
  best: number
  advanced: number
  /** When it first had to back out of the Amp to turn. */
  backing?: number
}

// Estimate interception along the approach as well as at the destination.
// Only use delivered tracks, with a short horizon for a changing heading.
function exposure(v: AutoView, p: XZ) {
  const b = v.robot,
    x = p.x - b.x,
    z = p.z - b.z,
    d2 = max(0.01, x * x + z * z)
  let risk = 0
  for (const other of v.peers) {
    const u = other.x + other.vx * 0.24 - b.x,
      w = other.z + other.vz * 0.24 - b.z
    // Project onto the finite segment. A peer already beside us has
    // little bearing on a route moving away. A blocked endpoint matters most.
    const t = min(1, max(0, (u * x + w * z) / d2))
    const along = hypot(u - x * t, w - z * t)
    const end = hypot(u - x, w - z)
    risk = max(risk, max(0, 1.4 - end) * 2 + max(0, 1.22 - along) * t)
  }
  return risk
}

const inTraffic = (v: AutoView) => v.traffic && v.match.phase !== 'auto'
function shootingLanes(v: AutoView) {
  const { robot: b, side } = v
  const goal = SPEAKERS[side]
  const center = { x: X(side, 2.09), z: goal.z }
  // During Auto and solo practice, lead toward the next visible pickup.
  if (!inTraffic(v)) {
    const next = v.notes
      .filter((n) => distance(n, b) > 0.8 && X(side, n.x) < 5.25)
      .sort((a, c) => distance(a, b) - distance(c, b))[0]
    if (next && distance(b, goal) < 3.2 && distance(next, goal) < 3.4)
      return [{ x: (next.x + b.x) / 2, z: (next.z + b.z) / 2 }, center]
    return [center]
  }
  // Allow the scorer to use either shoulder of the goal. A short shot
  // from the side can beat a trip through a defended central lane.
  const points = [
    { x: X(side, 1.63), z: 1.33 },
    { x: X(side, 1.74), z: goal.z },
    { x: X(side, 1.68), z: goal.z + 1.06 },
  ]
  const cost = (p: XZ) => distance(b, p) + exposure(v, p) * 1.9
  return [...points.sort((a, c) => cost(a) - cost(c)), center]
}

// Decisions run at 30 Hz. Search only when a task changes, a selected
// object moves, or measured progress ceases. The route never owns pose.
export class Auto2024 {
  // Keep the fixed opponent on the original pickup policy so a change
  // in our planner can be evaluated against the same competition.
  constructor(private readonly lookahead = true) {}
  path: (XZ & { plannedSpeed?: number })[] = []
  action = 'Preload'
  readonly transit = new Transit()
  private active?: Route
  private ranked: Task[] = []
  private continuation?: Sequence
  get options(): DecisionPoint[] {
    const selected = this.active?.task
    if (!this.path.length) return []
    if (!selected)
      return this.action === recoveryAction
        ? [{ ...this.path.at(-1)!, label: this.action, chosen: true }]
        : []
    const alternatives = this.ranked.filter(
      (t) => t !== selected && t.key !== 'watch' && t.key !== 'scan' && !t.key.startsWith('search'),
    )
    const next = selected.sequence?.next
    const marks = [
      selected,
      ...alternatives.filter((t) => !next || t.note !== next.id).slice(0, next ? 1 : 3),
    ].map((t) => {
      const label =
        t.note !== undefined
          ? 'Note ' + (t.note + 1)
          : (t.label ??
            (t.goal === 'amp'
              ? 'Amp'
              : t.goal === 'pass'
                ? 'Pass'
                : t.stage
                  ? 'Stage'
                  : t.key === 'source'
                    ? 'Source'
                    : t.key === 'receive'
                      ? 'Relay'
                      : 'Search'))
      const { x, z } = t.sight ?? t.point
      return { x, z, label, chosen: t === selected }
    })
    const plan = selected.sequence
    if (plan && selected.note !== undefined)
      marks.splice(1, 0, {
        ...plan.release,
        label: plan.goal === 'amp' ? 'Then Amp' : 'Then shoot',
        chosen: false,
      })
    if (next)
      marks.push({ x: next.x, z: next.z, label: 'Next · Note ' + (next.id + 1), chosen: false })
    return marks
  }
  get supplying() {
    return this.active?.task.key === 'source'
  }
  get pickup() {
    return this.active?.task.note
  }
  private skip = new Map<string, number>()
  private wedged = new Map<number, XZ>()
  private alignedSince = 0
  private firstLook?: number
  private cycling = false
  private sweep = 0
  private drySince?: number
  private roaming(v: AutoView) {
    if (!v.traffic || v.match.phase !== 'teleop' || v.time >= ENDGAME_START - 9) return false
    // If neither supplier can get a pass away, turn the midfield search
    // into a real supply trip. A delivered pass still takes priority.
    return v.roam || (v.resupply && (this.cycling || v.time - (this.drySince ?? v.time) > 5.2))
  }
  private expandSearch(v: AutoView) {
    return (
      v.time - (this.drySince ?? v.time) > (v.resupply || v.roam ? 2.3 : 4.2) &&
      v.match.remaining > 7 &&
      v.match.phase !== 'auto'
    )
  }
  private incoming(v: AutoView) {
    if (v.held || !v.landings?.length) return
    const cost = (p: XZ & { at: number }) =>
      Math.max(p.at - v.time, distance(v.robot, p) / 3.6) + exposure(v, p) * 0.32
    return v.landings
      .filter(
        (p) =>
          X(v.side, p.x) < 7.8 &&
          p.z < 5.48 &&
          X(v.side, p.x) > 1.14 &&
          p.at >= v.time - 0.14 &&
          p.at < v.time + 2.25,
      )
      .sort((p, q) => cost(p) - cost(q))[0]
  }
  // Commit to a real pickup within a short drive. Otherwise a safe
  // inbound pass can beat a long trip to a loose midfield Note.
  private preferLanding(v: AutoView, landing: XZ & { at: number }, floor: XZ) {
    const d = distance(floor, v.robot)
    return (
      d > 3 &&
      max(landing.at - v.time, distance(v.robot, landing) / 3.6) +
        exposure(v, landing) * 0.32 +
        0.3 <
        d / 3.6
    )
  }
  private loadedSince = 0
  private candidates(v: AutoView) {
    return v.notes.filter((n) => {
      const x = X(v.side, n.x)
      const corner = this.wedged.get(n.id)
      if (corner && distance(corner, n) < 0.18) return false
      if (corner) this.wedged.delete(n.id)
      if (v.match.phase === 'auto') return x < LENGTH / 2 + 0.04
      if (v.traffic) {
        // Leave room for a full opposing chassis sitting in the Source.
        // Loose staging Notes on the way out are still fair game.
        if (
          v.resupply &&
          distance(v.robot, SOURCES[v.side].feed) < 3 &&
          distance(n, SOURCES[v.side].feed) < 1.6
        )
          return true
        const guard = { ...n, half: 1.28, yaw: 0 }
        return (
          (x < LENGTH / 2 + 1.2 || (this.roaming(v) && n.z > 3.52)) &&
          !(x < 3.85 && n.z > 5.54) &&
          pocket(opponent(v.side), guard) !== 'Source'
        )
      }
      if (v.match.charge === 2 && v.passes < 3 && v.match.remaining > 21 && stagingArea(n, v.side))
        return false
      return x < LENGTH / 2 + 0.5 || distance(n, SOURCES[v.side].feed) < 2
    })
  }
  private leaveForStage(v: AutoView) {
    const m = v.match
    if (!v.canClimb || m.phase !== 'endgame') return false
    // Line up, hook on and hoist, after the drive there. Measured in the engine.
    const trip = climbSeconds + distance(v.robot, nearestClimb(v.side, v.robot)) / 2.8
    if (m.remaining >= trip) return false
    // A nearby amplified pickup can still beat the climb. Budget a
    // turn and a feed, and never start another empty search.
    if (
      this.lookahead &&
      v.suppliers &&
      !v.held &&
      m.amplified &&
      min(m.remaining, m.ampRemaining) > 1.65 &&
      v.notes.some(
        (n) =>
          stagingArea(n, v.side) &&
          distance(n, v.robot) < 2.35 &&
          (this.skip.get('note' + n.id) ?? 0) <= v.time,
      )
    )
      return false
    return !(
      this.lookahead &&
      v.suppliers &&
      v.held &&
      m.amplified &&
      min(m.remaining, m.ampRemaining) > SHOOTER.feedSeconds + v.solution.time
    )
  }
  private enoughSupply(v: AutoView, wait: number) {
    const { time, match: m } = v
    if (m.remaining < 14) return true

    const staged = v.notes.filter((n) => stagingArea(n, v.side))
    if (!this.lookahead || !v.suppliers)
      return staged.length >= 2 || time - this.alignedSince > wait

    // One loaded shot plus three pickups fills a window. An airborne
    // Note counts once, only if its observed landing is in the pocket.
    const ids = new Set(staged.map((n) => n.id))
    for (const n of v.landings ?? [])
      if (n.at > time && n.at <= time + 2 && stagingArea(n, v.side)) ids.add(n.id)

    // Budget from the first clean look. Brief dodges and yaw corrections
    // cannot restart the clock. Two suppliers can replenish the pocket
    // during the window, so give them less time to stage the third Note.
    this.firstLook ??= time
    const delay = time - this.firstLook
    if (ids.size >= 3 || delay > (v.suppliers === 2 ? 8 : 12)) return true
    // No floor stock and no observed flight after a pass could have
    // landed. Score once at normal value and use the remaining wait to
    // fetch another Note. The original deadline survives that pickup.
    if (!ids.size && delay > 1.7 && m.remaining > 19) this.cycling = true
    return false
  }
  private plan(v: AutoView) {
    const { side, robot: b, match: m, time } = v
    const tasks: Task[] = []
    if (this.leaveForStage(v)) {
      tasks.push({ key: 'stage', stage: true, point: nearestClimb(side, b) })
    } else if (v.held) {
      if (
        v.ampOwner !== false &&
        m.phase !== 'auto' &&
        !m.amplified &&
        m.charge < 2 &&
        m.remaining > 9
      )
        tasks.push({ key: 'amp', goal: 'amp', point: ampDock(side) })
      if (
        !v.traffic &&
        m.charge === 2 &&
        v.passes < 3 &&
        m.remaining > 21 &&
        distance(b, v.passTarget) > 3.6
      ) {
        // From the Source it first has to drive into range.
        const point = canFeedHome(side, b, false, SHOOTER.clearSeconds)
          ? { x: b.x, z: b.z }
          : { x: X(side, LENGTH - wingEdge - 0.85), z: 6.7 }
        const from = { ...b, ...point, vx: 0, vz: 0 }
        if (solveShot(from, side, 'pass', passMark(from, side, v.passTarget)).reachable)
          tasks.push({ key: 'pass', goal: 'pass', point })
      }
      const lanes = shootingLanes(v)
      const planned = this.continuation
      if (planned?.goal === 'speaker' && exposure(v, planned.release) < 0.32) {
        const i = lanes.findIndex((p) => distance(p, planned.release) < 0.12)
        if (i > 0) lanes.unshift(...lanes.splice(i, 1))
      }
      for (const point of lanes) {
        const dz = point.z - SPEAKERS[side].z
        const label = !inTraffic(v)
          ? dz === 0
            ? 'Center shot'
            : 'Moving shot'
          : dz < 0
            ? 'Amp side'
            : dz > 0
              ? 'Stage side'
              : X(side, point.x) > 2
                ? 'Deep center'
                : 'Close center'
        tasks.push({ key: 'speaker', goal: 'speaker', point, label })
      }
      if (
        planned?.next &&
        planned.goal === tasks[0].goal &&
        distance(planned.release, tasks[0].point) < 0.12
      )
        tasks[0].sequence = planned
    } else {
      const collect = this.candidates(v)
      const ranked = rankByRate(
        collect,
        (n) => (m.amplified && stagingArea(n, side) ? 5 : 2),
        (n) => {
          const base = 0.65 + distance(n, b) / 3 + distance(n, SPEAKERS[side]) / 4
          if (!inTraffic(v)) return base
          // Budget the turn to the intake, blocked approaches, and the return
          // to the Amp when the next two deposits can buy amplification.
          const heading = wrap(atan2(n.z - b.z, n.x - b.x) - b.yaw)
          return (
            base +
            abs(heading) * 0.22 +
            (v.variation ?? 0) * 0.23 * draw(v.seed, 65000 + n.id) +
            exposure(v, n) * cleanupProfiles[v.cleanupVariant ?? 0].exposure +
            (m.charge < 2 && !m.amplified ? distance(n, AMPS[side]) * 0.15 : 0)
          )
        },
      )
      const usable = ranked.filter((n) => (this.skip.get('note' + n.id) ?? 0) <= time)
      const soloPass = !v.traffic && m.charge === 2 && v.passes < 3 && m.remaining > 21
      const routes =
        this.lookahead && m.phase !== 'auto' && !soloPass
          ? sequences(v, usable, shootingLanes(v), (p) => exposure(v, p))
          : undefined
      if (routes?.size && usable.length > 1)
        rankSequences(v, ranked, routes, this.continuation?.next, (p) => exposure(v, p))
      this.continuation = undefined
      for (const n of ranked) {
        const d = max(0.001, distance(n, b))
        const short = (offset: number) => ({
          x: n.x + ((b.x - n.x) * min(offset, d)) / d,
          z: n.z + ((b.z - n.z) * min(offset, d)) / d,
        })
        // Stop farther out from a Note against a wall. The planner's square does not
        // fit any closer, but the rollers still reach it with the bumper on the wall.
        const close = short(0.46)
        tasks.push({
          key: 'note' + n.id,
          note: n.id,
          sequence: routes?.get(n.id),
          sight: n,
          point: field.fieldClear(close.x, close.z, 0.46) ? close : short(0.75),
        })
      }
      const landing = this.incoming(v)
      if (landing) {
        const plan = reception(v, landing)
        if (plan) {
          const intercept = {
            key: 'intercept',
            landing,
            label: 'Landing',
            sight: landing,
            point: plan.setup,
            reception: plan,
          }
          if (usable.every((n) => this.preferLanding(v, landing, n))) tasks.unshift(intercept)
          else tasks.push(intercept)
        }
      }
      if (v.receive) {
        const plan = this.lookahead && !v.receive.standby ? reception(v, v.receive) : undefined
        if (plan || !this.lookahead || v.receive.standby)
          tasks.push({
            key: 'receive',
            point: plan?.setup ?? v.receive,
            sight: v.receive,
            reception: plan,
            standby: v.receive.standby,
          })
      } else if ((m.phase !== 'auto' && !v.traffic) || this.roaming(v))
        tasks.push({ key: 'source', point: sourceStop(side), sight: SOURCES[side].feed })
      else {
        // From the receiving lane one camera covers both home scoring
        // pockets. Extend to midfield only after a dry delivery cycle.
        if ((v.resupply || this.lookahead) && m.phase !== 'auto') this.drySince ??= time
        if (this.lookahead) {
          const extend = this.expandSearch(v)
          tasks.push({
            key: extend ? 'scan' : 'watch',
            point: extend ? { x: X(side, 6.86), z: 3.7 } : { x: X(side, 3.5), z: 1.74 },
          })
        } else {
          // Sweep both open lanes within camera range of the landing spots,
          // looking through midfield. Reacquire immediately on a new exposure.
          const sweep = [
            [4.6, 1.55],
            [7.25, 2.05],
            [7.12, 6.4],
            [3.9, 6.38],
            [2.2, 3.1],
          ]
          for (let i = 0; i < sweep.length; i++) {
            const k = (this.sweep + i) % sweep.length
            tasks.push({ key: 'search' + k, point: { x: X(side, sweep[k][0]), z: sweep[k][1] } })
          }
        }
      }
    }
    // Keep the actual shortlist from this planning instant. Display code
    // must not re-run ranking using newer sensors or the live inventory.
    this.ranked = tasks.filter((t) => (this.skip.get(t.key) ?? 0) <= time)
    return firstFeasible(this.ranked, (task) => {
      const p = task.point
      for (const margin of [0.68, 0.54, 0.46]) {
        const blocks = OBSTACLES.map((o) => expandBox(o, margin))
        const route = shortestPath(at(b), at(p), blocks, legal)
        if (!route) continue
        let waypoints = route.slice(1).map(([x, z]) => ({ x, z }))
        if (!this.lookahead && route.length > 2) {
          const line = timedPath(route, blocks, {
            maxSpeed: defaultLimits.maxSpeed,
            acceleration: 5.7,
            passes: 20,
            bounds: [0.55, LENGTH - 0.55, 0.55, WIDTH - 0.55],
          })
          if (Number.isFinite(line.minTime)) {
            const count = Math.ceil(line.minTime * 7)
            waypoints = Array.from({ length: count }, (_, i) => {
              const u = (i + 1) / count
              const [x, z] = line.at(u)
              return { x, z, plannedSpeed: line.speed(u) / line.minTime }
            })
          }
        }
        const via = task.sequence?.via
        if (
          task.goal === 'amp' &&
          via &&
          task.sequence?.next &&
          b.z > via.z + 0.36 &&
          field.clearSegment(b.x, b.z, 0.56, via.x, via.z, 0.56) &&
          exposure(v, via) < 0.35
        )
          waypoints = [via, p]
        return { task, waypoints, advanced: time, best: Infinity }
      }
    })
  }
  command(v: AutoView): Command2024 {
    const { robot: b, notes, time, match: m } = v
    if (!v.autoAmplify || m.charge !== 2 || m.amplified) {
      this.firstLook = undefined
      this.cycling = false
    }
    if (v.pullback) {
      // A Note wedged against both walls was still winning every replan.
      // Retry it after visible displacement. A nearby robot can move
      // away during the retreat, so recheck those approaches sooner.
      const failed = this.active?.task
      if (failed?.note !== undefined) {
        const note = notes.find((n) => n.id === failed.note)
        if (note && min(note.x, LENGTH - note.x) < b.half && min(note.z, WIDTH - note.z) < b.half)
          this.wedged.set(note.id, { x: note.x, z: note.z })
        else {
          const traffic = v.peers.some((p) => distance(b, p) < 1.55)
          this.skip.set(failed.key, time + (traffic ? 1.2 : 5))
        }
      }
      this.continuation = undefined
      this.action = recoveryAction
      this.active = undefined
      this.path = [{ x: b.x, z: b.z }, v.pullback]
      const k = min(4.5, 2.3 / max(0.001, distance(b, v.pullback)))
      return { vx: (v.pullback.x - b.x) * k, vz: (v.pullback.z - b.z) * k }
    }
    const end = this.leaveForStage(v)
    if (!v.held) this.loadedSince = time
    let r = this.active
    if (v.held && r?.task.note !== undefined) this.continuation = r.task.sequence
    const planned = this.continuation ?? r?.task.sequence
    if (planned?.next) {
      const next = notes.find((p) => p.id === planned.next?.id)
      if (!next || distance(next, planned.next) > 0.22 || exposure(v, next) > 0.75)
        planned.next = undefined
    }
    // The camera drops below its speed threshold on the last bounce.
    // Bridge only that short gap, until floor vision can take over.
    const last = r?.task.landing
    const incoming =
      this.incoming(v) ??
      (last && !v.held && last.at - time <= 0.21 && time - last.at <= 0.16 ? last : undefined)
    if (
      v.held ||
      incoming ||
      v.receive ||
      (r?.task.note !== undefined && X(v.side, b.x) < 8) ||
      m.phase === 'auto'
    )
      this.drySince = undefined
    if (r && !end && !v.held) {
      const { key, point, landing } = r.task
      if (landing !== undefined) {
        if (
          !incoming ||
          incoming.id !== landing.id ||
          distance(incoming, r.task.sight!) > 0.045 ||
          abs(wrap((incoming.bearing ?? 0) - (landing.bearing ?? 0))) > 0.12 ||
          this.candidates(v).some(
            (p) =>
              (this.skip.get('note' + p.id) ?? 0) <= time && !this.preferLanding(v, incoming, p),
          )
        )
          r = undefined
        else r.task.landing = incoming
      } else if (key === 'watch' || key === 'scan') {
        if (
          incoming ||
          v.receive ||
          this.roaming(v) ||
          this.candidates(v).some((p) => (this.skip.get('note' + p.id) ?? 0) <= time) ||
          (key === 'watch' && this.expandSearch(v))
        )
          r = undefined
        else if (distance(b, point) < 0.3) r.advanced = time
      } else if (incoming && (key === 'receive' || (key === 'source' && X(v.side, b.x) < 7.8)))
        r = undefined
    }
    if (
      r?.task.key === 'receive' &&
      (!v.receive ||
        r.task.standby !== v.receive.standby ||
        distance(r.task.sight!, v.receive) > 0.4 ||
        this.candidates(v).some((n) => (this.skip.get('note' + n.id) ?? 0) <= time))
    )
      r = undefined
    if (r?.task.key.startsWith('search')) {
      if (v.receive || this.roaming(v)) r = undefined
      else if (distance(b, r.task.point) < 0.6 || time - r.advanced > 1.1) {
        this.sweep = Number(r.task.key.slice(6)) + 1
        r = undefined
      } else if (this.candidates(v).some((n) => (this.skip.get('note' + n.id) ?? 0) <= time))
        r = undefined
    }
    const n =
      r?.task.note === undefined ? undefined : this.candidates(v).find((n) => n.id === r?.task.note)
    if (
      r &&
      (!!r.task.stage !== end ||
        (!end && !!v.held !== !!r.task.goal) ||
        (r.task.note !== undefined &&
          (!n ||
            distance(n, r.task.point) > 0.82 ||
            (!!incoming && this.preferLanding(v, incoming, n)))) ||
        (r.task.note !== undefined &&
          n &&
          distance(n, b) > 3 &&
          notes.some(
            (p) =>
              stagingArea(p, v.side) &&
              distance(p, b) + 1 < distance(n, b) &&
              (this.skip.get('note' + p.id) ?? 0) <= time,
          )) ||
        (r.task.key === 'source' &&
          (v.traffic
            ? !this.roaming(v) ||
              this.candidates(v).some(
                (n) =>
                  (this.skip.get('note' + n.id) ?? 0) <= time &&
                  (distance(n, b) < 5 ||
                    X(v.side, b.x) < 7 ||
                    distance(n, SOURCES[v.side].feed) < 2),
              )
            : notes.some((n) => distance(n, SOURCES[v.side].feed) < 2 || distance(b, n) < 1.7))) ||
        (v.held !== 'feed' &&
          ((r.task.goal === 'amp' && (m.amplified || m.charge === 2 || v.ampOwner === false)) ||
            (r.task.goal === 'speaker' && v.ampOwner && (this.skip.get('amp') ?? 0) <= time))))
    )
      r = undefined
    const contested = inTraffic(v)
    // A stalled shooting lane can be replaced without suppressing the
    // entire Speaker task. Briefly defer a covered pickup to try another.
    if (contested && r && !end && v.held !== 'feed') {
      if (r.task.goal === 'speaker' && time - r.advanced > 0.55) r = undefined
      else if (n && time - r.advanced > 0.75 && exposure(v, n) > 0.28) {
        this.skip.set(r.task.key, time + 0.75)
        r = undefined
      }
    }
    if (
      r &&
      time - r.advanced > 1.7 &&
      !r.task.stage &&
      !(this.lookahead && r.task.key === 'receive' && distance(r.task.point, b) < 0.45)
    ) {
      this.skip.set(r.task.key, time + 1.2)
      r = undefined
    }
    this.active = r = r ?? this.plan(v)
    // A valid straight approach may leave too little room to turn a square
    // bumper beside a Stage post. Make room before retrying the pickup.
    const atAmp = this.lookahead && b.z < 0.68 && abs(b.x - AMPS[v.side].x) < 0.65
    const turning =
      r?.task.note !== undefined &&
      !field.fieldClear(b.x, b.z, b.half * Math.SQRT2) &&
      (hypot(b.vx, b.vz) < 0.25 || atAmp)
    if (!r || turning) {
      this.action = 'Replanning'
      this.path = []
      // A solved bumper can be inside the planner's turn allowance.
      // Back out without turning, checking the full translation.
      // Back straight out of the Amp pocket before slewing to the
      // next intake. Otherwise the corner can clip the wall on every
      // other tick and the driver falsely times out a visible Note.
      if (r && turning && atAmp && v.peers.every((p) => distance(b, p) > 1.3)) {
        this.action = 'Clear Amp'
        this.path = [{ x: b.x, z: b.z }, { x: b.x, z: 0.74 }, ...r.waypoints]
        // A Note right at the wall can call for this over and over. Let it time out.
        if (time - (r.backing ??= time) < 1) r.advanced = time
        return { vz: 1.5, intake: true }
      }
      if (!turning && field.fieldClear(b.x, b.z, 0.54)) return { intake: !v.held }
      for (const step of [0.25, 0.48, 0.78])
        for (let i = 0; i < 16; i++) {
          const u = cos((i * Math.PI) / 8),
            w = sin((i * Math.PI) / 8)
          const x = b.x + step * u,
            z = b.z + step * w
          if (
            field.fieldClear(x, z, 0.665) &&
            walls.clearExit(b, x, z, b.half - bumperGive) &&
            v.peers.every((p) => hypot(p.x - x, p.z - z) > 1.2)
          )
            return { vx: u, vz: w, intake: !v.held }
        }
      // Wedged. Head for wherever there is most room and let the bumpers slide.
      let open = 0,
        way = { vx: 0, vz: 0 }
      for (let i = 0; i < 16; i++) {
        const u = cos((i * Math.PI) / 8),
          w = sin((i * Math.PI) / 8)
        const room = [0.665, 0.6, 0.54, 0.48].find((r) =>
          field.fieldClear(b.x + 0.5 * u, b.z + 0.5 * w, r),
        )
        if (room && room > open) {
          open = room
          way = { vx: u, vz: w }
        }
      }
      return { ...way, intake: !v.held }
    }
    const { task, waypoints } = r
    // The receiving ramp, dock, intake and aim own the final approach.
    // Retain the raw visibility gates for a tight-clearance fallback.
    const leg =
      this.lookahead &&
      !(task.reception && distance(b, task.point) < 3.5) &&
      !(task.goal === 'amp' && task.sequence?.next && distance(b, task.point) < 3.5)
        ? this.transit.follow(
            time,
            b,
            task.sequence?.via && task.goal === 'amp' ? waypoints : [task.point],
            defaultLimits.maxSpeed,
            task.note !== undefined ? (task.sequence?.speed ?? 0.9) : 0,
          )
        : undefined
    while (
      waypoints.length > 1 &&
      (distance(b, waypoints[0]) < 0.4 ||
        (this.lookahead &&
          !task.sequence?.via &&
          field.clearSegment(b.x, b.z, 0.62, waypoints[1].x, waypoints[1].z, 0.62)))
    ) {
      waypoints.shift()
      r.best = Infinity
    }
    const note = notes.find((n) => n.id === task.note)
    if (note) task.sight = note
    this.ranked = this.ranked.filter((t) => {
      if (t.landing !== undefined) return incoming?.id === t.landing.id
      if (t.note === undefined) return true
      const observed = notes.find((n) => n.id === t.note)
      if (observed) t.sight = observed
      return !!observed
    })
    const close = note && distance(note, b) < 1.28
    const p = close ? note : (waypoints[0] ?? task.point)
    const d = distance(b, p)
    if (d < r.best - 0.035) {
      r.best = d
      r.advanced = time
    }
    const final = waypoints.length <= 1
    // The center stops short of the Note by the roller offset. Maintain
    // entry speed only when lined up with a clear exit toward the goal.
    const roll = final && note ? (task.sequence?.speed ?? 0) : 0
    const speed = close
      ? roll > 0 && d > 0.4
        ? min(3.35, sqrt(roll * roll + 9.6 * max(0, d - 0.52)))
        : min(1.65, d * 1.7)
      : min(defaultLimits.maxSpeed, sqrt(9.6 * max(0, d + (final ? 0 : 0.34))), final ? d * 4.3 : 4)
    const theta = atan2(p.z - b.z, p.x - b.x)
    const faceLane =
      task.key === 'receive' ||
      task.landing !== undefined ||
      task.key === 'watch' ||
      task.key === 'scan' ||
      (task.key === 'source' && d < 1)
    const heading = task.stage
      ? nearestClimb(v.side, task.point).yaw
      : (task.reception?.yaw ?? (faceLane ? (v.side === 'blue' ? 0 : Math.PI) : theta))
    const angle = wrap(heading - b.yaw)
    const approach = note && distance(b, note) < 2.35
    let gain = approach ? max(0, cos(angle)) : 1
    // Close the distance while turning, leaving room for the front rollers.
    if (approach && abs(angle) > 0.46) gain = contested ? min(0.82, max(0, (d - 0.77) * 0.85)) : 0
    // After leaving the Amp, translate through the first part of
    // the intake turn while reserving braking room in front of the Note.
    if (
      this.lookahead &&
      approach &&
      b.z < 1.65 &&
      note.z > b.z + 0.8 &&
      abs(angle) > 0.46 &&
      abs(b.x - AMPS[v.side].x) < 0.85
    )
      gain = min(0.86, max(0, (d - 0.92) * 0.95))
    if (close && d < 0.33) gain = -1
    let vx = cos(theta) * gain * speed,
      vz = sin(theta) * gain * speed
    if (leg) {
      vx = leg.vx * gain
      vz = leg.vz * gain
    } else if (final && task.reception && task.landing) {
      const drive = receiveDrive(v, task.reception, task.landing.at, angle)
      vx = drive.vx
      vz = drive.vz
    }
    for (const peer of v.peers) {
      const x = peer.x + peer.vx * 0.25 - b.x,
        z = peer.z + peer.vz * 0.25 - b.z
      if (hypot(x, z) < 1.52 && vx * x + vz * z > 0) {
        const s = Math.sign(vx * z - vz * x) || 1
        vx = 0.32 * vx + z * s
        vz = 0.32 * vz - x * s
      }
    }
    const goal = task.goal
    // Match the two axes' time to dock. Dissipate transverse momentum
    // early so the last turn doesn't take the bumper into the wall.
    if (goal === 'amp' && task.sequence?.via && !final) {
      const scale = min(1, 1.9 / max(0.01, speed))
      vx *= scale
      vz *= scale
    }
    if (goal === 'amp' && !leg && this.lookahead && final && d < 2.95 && !exposure(v, p)) {
      const rate = min(5, sqrt(8.2 / max(0.01, d)))
      vx = (p.x - b.x) * rate
      vz = (p.z - b.z) * rate
    }
    // Lean on the wall for the deposit, as drivers do. It squares the robot up.
    const docking =
      goal === 'amp' &&
      final &&
      abs(b.x - p.x) < 0.2 &&
      b.z < 0.85 &&
      abs(wrap(-Math.PI / 2 - b.yaw)) < 0.25
    if (docking) {
      vx = (p.x - b.x) * 5
      vz = -max(0.15, min(1.3, 2.6 * (b.z - ampWall)))
    }
    const speaker = goal === 'speaker'
    const aim = speaker || docking || (goal === 'pass' && distance(b, task.point) < 2.4)
    // Prefer a shot that tolerates bidirectional release error. Trade
    // margin for time near either horn or the end of amplification.
    const deadline = m.amplified ? m.ampRemaining : m.remaining
    // An expiring boost only warrants an earlier release if a Tight
    // shot can still cross before it ends. A late miss costs the next cycle.
    const slack = deadline - v.solution.time
    const urgent =
      slack < 0.75 && (!contested || !m.amplified || (slack > SHOOTER.feedSeconds && v.margin >= 5))
    // The traffic profile trades off settling time against another pickup.
    const profile = cleanupProfiles[v.cleanupVariant ?? 0]
    const settle = contested ? profile.settle : 1.35
    const goodLook = v.margin >= 7 || (v.margin >= 5 && time - this.loadedSince > settle) || urgent
    const fire =
      canFeedHome(v.side, b, m.phase === 'auto', SHOOTER.clearSeconds) &&
      (speaker
        ? v.solution.reachable && v.target === goal && goodLook
        : goal === 'amp'
          ? docking && v.solution.reachable && hypot(b.vx, b.vz) < 0.2
          : aim && distance(b, task.point) < 0.085 && hypot(b.vx, b.vz) < 0.14)
    // Leave yaw to the tracker. Keep a smooth translation while it slews,
    // then the feeder holds the measured field velocity through release.
    // Reposition briskly until the look is good enough for a moving shot.
    if (speaker && final) {
      const cap = contested && !goodLook ? 3.65 : 1.45
      const scale = min(1, cap / max(0.01, speed))
      vx *= scale
      vz *= scale
    }
    const bank = goal === 'speaker' && m.charge === 2 && !m.amplified
    const aligned = fire && v.ready && v.target === goal && v.held === 'held'
    if (!bank || !aligned) this.alignedSince = time
    const amplify =
      bank &&
      aligned &&
      v.autoAmplify &&
      !v.waitForCharge &&
      this.enoughSupply(v, contested ? profile.wait : 2.5)
    // Only the possession that earned the first look gets a regular
    // shot. The replacement is reserved for the burst.
    const cycle =
      this.cycling &&
      bank &&
      !amplify &&
      this.firstLook !== undefined &&
      this.loadedSince <= this.firstLook
    if ((bank || v.waitForCharge) && aligned) r.advanced = time
    // Bias translation toward the next intake inside the scoring lane.
    // The shooter owns heading and checks both ends of a moving feed.
    const next = task.sequence?.next
    if (
      next &&
      speaker &&
      final &&
      v.held !== 'feed' &&
      goodLook &&
      !v.waitForCharge &&
      (!bank || amplify) &&
      distance(b, task.point) < 0.55 &&
      distance(b, next) > 0.9 &&
      !exposure(v, next) &&
      field.clearSegment(b.x, b.z, 0.56, next.x, next.z, 0.56)
    ) {
      const k = min(2, 1.45 / max(0.1, distance(b, next)))
      vx = (next.x - b.x) * k
      vz = (next.z - b.z) * k
    }
    this.action =
      v.waitForCharge && aligned
        ? 'Stage for amplification'
        : bank && aligned && !amplify && !cycle
          ? v.autoAmplify
            ? 'Wait for supply'
            : 'Ready · Amplify with B'
          : task.stage
            ? 'Latch on stage'
            : goal
              ? speaker && !goodLook
                ? 'Find a cleaner shot'
                : (fire && v.ready ? 'Shoot ' : 'Line up · ') + goal
              : task.landing !== undefined
                ? 'Meet incoming pass'
                : task.key === 'receive'
                  ? 'Meet relay'
                  : task.key === 'source'
                    ? 'Collect at Source'
                    : note
                      ? 'Collect Note ' + (note.id + 1)
                      : 'Search for Notes'
    this.path = leg?.path ?? [{ x: b.x, z: b.z }, ...waypoints]
    if (task.reception && task.landing) {
      const { contact, speed } = task.reception
      if (final && distance(b, contact) < distance(task.point, contact)) this.path.pop()
      this.path.push({ ...contact, plannedSpeed: speed })
    }
    if (task.sequence) {
      const { release, next } = task.sequence
      if (note && this.path.length > 1) {
        this.path[this.path.length - 1] = { ...task.point, plannedSpeed: roll }
        if (next && task.sequence.via) this.path.push(task.sequence.via)
        this.path.push(release)
      }
      if (next && distance(next, release) > 0.46) {
        const k = min(1, 0.46 / max(0.01, distance(next, release)))
        this.path.push({
          x: next.x + (release.x - next.x) * k,
          z: next.z + (release.z - next.z) * k,
        })
      }
    }
    const omega =
      Math.sign(angle) * min(defaultLimits.maxOmega, abs(angle) * 6, sqrt(12 * abs(angle)))
    return {
      vx,
      vz,
      omega:
        task.goal === 'amp'
          ? max(
              -defaultLimits.maxOmega,
              min(defaultLimits.maxOmega, wrap(-Math.PI / 2 - b.yaw) * 4),
            )
          : omega,
      aim,
      shoot: fire && !v.waitForCharge && (!bank || amplify || cycle),
      target: goal,
      amplify,
      intake: !v.held,
      climb: task.stage,
    }
  }
}
