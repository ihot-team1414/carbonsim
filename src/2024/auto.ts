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
  STAGES,
  WIDTH,
  X,
  type XZ,
} from './field'
import { wingEdge, canFeedHome, opponent, pocket } from './zones'
import { ampDock, SHOOTER, solveShot, stagingArea } from './notes'
import type { DecisionPoint, AutoView, Command2024, Aim } from './types'

const { hypot, abs, sin, cos, atan2, min, max, sqrt } = Math
const distance = (a: XZ, b: XZ) => hypot(b.x - a.x, b.z - a.z)
const at = ({ x, z }: XZ): Point => [x, z]
const wrap = (a: number) => atan2(sin(a), cos(a))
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
}
type Route = { task: Task; waypoints: XZ[]; best: number; advanced: number }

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

// In a two-cycler lineup there is no permanent supplier. Once the home
// floor is clear, look for midfield scraps on the way to our own Source.
// Leave the opposing Amp-side deliveries to the other cycler.
const roaming = (v: AutoView) => v.traffic && v.roam && v.match.phase === 'teleop' && v.time < 121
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
  path: XZ[] = []
  action = 'Preload'
  private active?: Route
  private ranked: Task[] = []
  get options(): DecisionPoint[] {
    const selected = this.active?.task
    if (!this.path.length) return []
    if (!selected)
      return this.action === recoveryAction
        ? [{ ...this.path.at(-1)!, label: this.action, chosen: true }]
        : []
    const alternatives = this.ranked.filter((t) => t !== selected && !t.key.startsWith('search'))
    return [selected, ...alternatives.slice(0, 3)].map((t) => {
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
  }
  get pickup() {
    return this.active?.task.note
  }
  private skip = new Map<string, number>()
  private wedged = new Map<number, XZ>()
  private waitSince = 0
  private sweep = 0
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
        const guard = { ...n, half: 1.28, yaw: 0 }
        return (
          (x < LENGTH / 2 + 1.2 || (roaming(v) && n.z > 3.52)) &&
          !(x < 3.85 && n.z > 5.54) &&
          pocket(opponent(v.side), guard) !== 'Source'
        )
      }
      if (v.match.charge === 2 && v.passes < 3 && v.match.remaining > 21 && stagingArea(n, v.side))
        return false
      return x < LENGTH / 2 + 0.5 || distance(n, SOURCES[v.side].feed) < 2
    })
  }
  private plan(v: AutoView) {
    const { side, robot: b, match: m, time } = v
    const tasks: Task[] = []
    if (v.canClimb && m.remaining < 5.6 && m.phase === 'endgame') {
      tasks.push({ key: 'stage', stage: true, point: STAGES[side].center })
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
        distance(b, v.passTarget) > 3.6 &&
        solveShot(b, side, 'pass', v.passTarget).reachable
      )
        tasks.push({
          key: 'pass',
          goal: 'pass',
          point: canFeedHome(side, b, false, SHOOTER.feedSeconds)
            ? { x: b.x, z: b.z }
            : { x: X(side, LENGTH - wingEdge - 0.85), z: 6.7 },
        })
      for (const point of shootingLanes(v)) {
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
      for (const n of ranked) {
        const d = distance(n, b),
          offset = min(0.46, d)
        tasks.push({
          key: 'note' + n.id,
          note: n.id,
          sight: n,
          point: {
            x: n.x + ((b.x - n.x) * offset) / max(0.001, d),
            z: n.z + ((b.z - n.z) * offset) / max(0.001, d),
          },
        })
      }
      if (v.receive) tasks.push({ key: 'receive', point: v.receive })
      else if ((m.phase !== 'auto' && !v.traffic) || roaming(v))
        tasks.push({ key: 'source', point: SOURCES[side].feed })
      else {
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
        if (route.length > 2) {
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
        return { task, waypoints, advanced: time, best: Infinity }
      }
    })
  }
  command(v: AutoView): Command2024 {
    const { robot: b, notes, time, match: m } = v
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
      this.action = recoveryAction
      this.active = undefined
      this.path = [{ x: b.x, z: b.z }, v.pullback]
      const k = min(4.5, 2.3 / max(0.001, distance(b, v.pullback)))
      return { vx: (v.pullback.x - b.x) * k, vz: (v.pullback.z - b.z) * k }
    }
    const end = v.canClimb && m.phase === 'endgame' && m.remaining < 5.6
    if (!v.held) this.loadedSince = time
    let r = this.active
    if (
      r?.task.key === 'receive' &&
      (!v.receive ||
        distance(r.task.point, v.receive) > 0.4 ||
        this.candidates(v).some((n) => (this.skip.get('note' + n.id) ?? 0) <= time))
    )
      r = undefined
    if (r?.task.key.startsWith('search')) {
      if (v.receive || (v.ampOwner !== undefined && roaming(v))) r = undefined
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
        (r.task.note !== undefined && (!n || distance(n, r.task.point) > 0.82)) ||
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
            ? !roaming(v) ||
              this.candidates(v).some(
                (n) =>
                  (this.skip.get('note' + n.id) ?? 0) <= time &&
                  (distance(n, b) < 5 ||
                    X(v.side, b.x) < 7 ||
                    distance(n, SOURCES[v.side].feed) < 2),
              )
            : notes.some((n) => distance(n, SOURCES[v.side].feed) < 2))) ||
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
    if (r && time - r.advanced > 1.7 && !r.task.stage) {
      this.skip.set(r.task.key, time + 1.2)
      r = undefined
    }
    this.active = r = r ?? this.plan(v)
    // A valid straight approach may leave too little room to turn a square
    // bumper beside a Stage post. Make room before retrying the pickup.
    const turning =
      r?.task.note !== undefined &&
      !field.fieldClear(b.x, b.z, b.half * Math.SQRT2) &&
      hypot(b.vx, b.vz) < 0.25
    if (!r || turning) {
      this.action = 'Replanning'
      this.path = []
      // A solved bumper can be inside the planner's turn allowance.
      // Back out without turning, checking the full translation.
      if (!turning && field.fieldClear(b.x, b.z, 0.54)) return { intake: !v.held }
      for (const step of [0.25, 0.48, 0.78])
        for (let i = 0; i < 16; i++) {
          const u = cos((i * Math.PI) / 8),
            w = sin((i * Math.PI) / 8)
          const x = b.x + step * u,
            z = b.z + step * w
          if (
            field.fieldClear(x, z, 0.665) &&
            walls.clearExit(b, x, z, b.half) &&
            v.peers.every((p) => hypot(p.x - x, p.z - z) > 1.2)
          )
            return { vx: u, vz: w, intake: !v.held }
        }
      return { intake: !v.held }
    }
    const { task, waypoints } = r
    while (waypoints.length > 1 && distance(b, waypoints[0]) < 0.4) {
      waypoints.shift()
      r.best = Infinity
    }
    const note = notes.find((n) => n.id === task.note)
    if (note) task.sight = note
    this.ranked = this.ranked.filter((t) => {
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
    const speed = close
      ? min(1.65, d * 1.7)
      : min(defaultLimits.maxSpeed, sqrt(9.6 * max(0, d + (final ? 0 : 0.34))), final ? d * 4.3 : 4)
    const theta = atan2(p.z - b.z, p.x - b.x)
    const angle = wrap((task.key === 'receive' ? (v.side === 'blue' ? 0 : Math.PI) : theta) - b.yaw)
    const approach = note && distance(b, note) < 2.35
    let gain = approach ? max(0, cos(angle)) : 1
    // Close the distance while turning, leaving room for the front rollers.
    if (approach && abs(angle) > 0.46) gain = contested ? min(0.82, max(0, (d - 0.77) * 0.85)) : 0
    if (close && d < 0.33) gain = -1
    let vx = cos(theta) * gain * speed,
      vz = sin(theta) * gain * speed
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
    const speaker = goal === 'speaker'
    const aim = speaker || (!!goal && distance(b, task.point) < (goal === 'amp' ? 0.19 : 2.4))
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
      canFeedHome(v.side, b, m.phase === 'auto', SHOOTER.feedSeconds) &&
      (speaker
        ? v.solution.reachable && v.target === goal && goodLook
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
    if (!bank || !aligned) this.waitSince = time
    // Have a first shot ready before spending the bank. A short wait for
    // visible nearby supply is useful, but don't wait past the last cycle.
    const stocked = notes.filter((n) => stagingArea(n, v.side)).length >= 2
    const amplify =
      bank &&
      !v.waitForCharge &&
      aligned &&
      v.autoAmplify &&
      (stocked || time - this.waitSince > (contested ? profile.wait : 2.5) || m.remaining < 14)
    if ((bank || v.waitForCharge) && aligned) r.advanced = time
    this.action =
      v.waitForCharge && aligned
        ? 'Stage for amplification'
        : bank && aligned && !amplify
          ? v.autoAmplify
            ? 'Wait for supply'
            : 'Ready · Amplify with B'
          : task.stage
            ? 'Latch on stage'
            : goal
              ? speaker && !goodLook
                ? 'Find a cleaner shot'
                : (fire && v.ready ? 'Shoot ' : 'Line up · ') + goal
              : task.key === 'receive'
                ? 'Meet relay'
                : task.key === 'source'
                  ? 'Collect at Source'
                  : note
                    ? 'Collect Note ' + (note.id + 1)
                    : 'Search for Notes'
    this.path = [{ x: b.x, z: b.z }, ...waypoints]
    const omega =
      Math.sign(angle) * min(defaultLimits.maxOmega, abs(angle) * 6, sqrt(12 * abs(angle)))
    return {
      vx,
      vz,
      omega: task.stage
        ? 0
        : task.goal === 'amp'
          ? max(
              -defaultLimits.maxOmega,
              min(defaultLimits.maxOmega, wrap(-Math.PI / 2 - b.yaw) * 4),
            )
          : omega,
      aim,
      shoot: fire && !v.waitForCharge && (!bank || amplify),
      target: goal,
      amplify,
      intake: !v.held,
      climb: task.stage,
    }
  }
}
