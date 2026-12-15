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
import { SHOOTER, solveShot, stagingArea } from './notes'
import type { AutoView, Command2024, Aim } from './types'

const { hypot, abs, sin, cos, atan2, min, max, sqrt } = Math
const distance = (a: XZ, b: XZ) => hypot(b.x - a.x, b.z - a.z)
const at = ({ x, z }: XZ): Point => [x, z]
const wrap = (a: number) => atan2(sin(a), cos(a))
const legal = (x: number, z: number) =>
  x >= 0.59 && z >= 0.59 && x <= LENGTH - 0.59 && z <= WIDTH - 0.59
const walls = new FieldContacts(FIELD)
const field = createField(BOUNDS, OBSTACLES)
type Task = { key: string; point: XZ; goal?: Aim; note?: number; stage?: boolean }
type Route = { task: Task; waypoints: XZ[]; best: number; advanced: number }

// Decisions run at 30 Hz. Search only when a task changes, a selected
// object moves, or measured progress ceases. The route never owns pose.
export class Auto2024 {
  path: XZ[] = []
  action = 'Preload'
  private active?: Route
  private skip = new Map<string, number>()
  private waitSince = 0
  private sweep = 0
  private loadedSince = 0
  private candidates(v: AutoView) {
    return v.notes.filter((n) => {
      const x = X(v.side, n.x)
      if (v.match.phase === 'auto') return x < LENGTH / 2 + 0.04
      if (v.traffic) {
        // Leave room for a full opposing chassis sitting in the Source.
        // Loose staging Notes on the way out are still fair game.
        const guard = { ...n, half: 1.28, yaw: 0 }
        return (
          x < LENGTH / 2 + 1.2 &&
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
    const { side, robot: b, notes, match: m, time } = v
    const tasks: Task[] = []
    if (v.canClimb && m.remaining < 5.6 && m.phase === 'endgame') {
      tasks.push({ key: 'stage', stage: true, point: STAGES[side].center })
    } else if (v.held) {
      const amp = { x: AMPS[side].x, z: 0.605 }
      const sp = SPEAKERS[side]
      const here = { x: b.x, z: b.z }
      // Stay in motion toward the next acquisition while lining up. If the
      // direct shot is screened by a post, this route brings the opening
      // back into view without tying the trigger to a particular position.
      const nearby = notes
        .filter((n) => distance(n, b) > 0.8 && X(side, n.x) < 5.25)
        .sort((a, c) => distance(a, b) - distance(c, b))[0]
      const aim =
        nearby && distance(b, sp) < 3.2 && distance(nearby, sp) < 3.4
          ? { x: (nearby.x + b.x) / 2, z: (nearby.z + b.z) / 2 }
          : { x: X(side, 2.09), z: sp.z }
      if (m.phase !== 'auto' && !m.amplified && m.charge < 2 && m.remaining > 9)
        tasks.push({ key: 'amp', goal: 'amp', point: amp })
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
            ? here
            : { x: X(side, LENGTH - wingEdge - 0.85), z: 6.7 },
        })
      tasks.push({ key: 'speaker', goal: 'speaker', point: aim })
      tasks.push({ key: 'speaker', goal: 'speaker', point: { x: X(side, 2.09), z: sp.z } })
    } else {
      const collect = this.candidates(v)
      const ranked = rankByRate(
        collect,
        (n) => (m.amplified && stagingArea(n, side) ? 5 : 2),
        (n) => 0.65 + distance(n, b) / 3 + distance(n, SPEAKERS[side]) / 4,
      )
      for (const n of ranked) {
        const d = distance(n, b),
          offset = min(0.46, d)
        tasks.push({
          key: 'note' + n.id,
          note: n.id,
          point: {
            x: n.x + ((b.x - n.x) * offset) / max(0.001, d),
            z: n.z + ((b.z - n.z) * offset) / max(0.001, d),
          },
        })
      }
      if (m.phase !== 'auto' && !v.traffic) tasks.push({ key: 'source', point: SOURCES[side].feed })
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
    return firstFeasible(tasks, (task) => {
      if ((this.skip.get(task.key) ?? 0) > time) return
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
              const [x, z] = line.at((i + 1) / count)
              return { x, z }
            })
          }
        }
        return { task, waypoints, advanced: time, best: Infinity }
      }
    })
  }
  command(v: AutoView): Command2024 {
    const { robot: b, notes, time, match: m } = v
    const end = v.canClimb && m.phase === 'endgame' && m.remaining < 5.6
    if (!v.held) this.loadedSince = time
    let r = this.active
    if (r?.task.key.startsWith('search')) {
      if (distance(b, r.task.point) < 0.6 || time - r.advanced > 1.1) {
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
        (r.task.key === 'source' && notes.some((n) => distance(n, SOURCES[v.side].feed) < 2)) ||
        (r.task.goal === 'amp' && (m.amplified || m.charge === 2)))
    )
      r = undefined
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
    const angle = wrap(theta - b.yaw)
    const approach = note && distance(b, note) < 2.35
    let gain = approach ? max(0, cos(angle)) : 1
    if (approach && abs(angle) > 0.46) gain = 0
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
    const urgent = deadline < v.solution.time + 0.75
    const goodLook = v.margin >= 7 || (v.margin >= 5 && time - this.loadedSince > 1.35) || urgent
    const fire =
      canFeedHome(v.side, b, m.phase === 'auto', SHOOTER.feedSeconds) &&
      (speaker
        ? v.solution.reachable && v.target === goal && goodLook
        : aim && distance(b, task.point) < 0.085 && hypot(b.vx, b.vz) < 0.14)
    // Leave yaw to the tracker. Keep a smooth translation while it slews,
    // then the feeder holds the measured field velocity through release.
    if (speaker && final && speed > 1.45) {
      vx *= 1.45 / speed
      vz *= 1.45 / speed
    }
    const bank = goal === 'speaker' && m.charge === 2 && !m.amplified
    const aligned = fire && v.ready && v.target === goal && v.held === 'held'
    if (!bank || !aligned) this.waitSince = time
    // Have a first shot ready before spending the bank. A short wait for
    // visible nearby supply is useful, but don't wait past the last cycle.
    const stocked = notes.filter((n) => stagingArea(n, v.side)).length >= 2
    const amplify =
      bank &&
      aligned &&
      v.autoAmplify &&
      (stocked || time - this.waitSince > 2.5 || m.remaining < 14)
    if (bank && aligned) r.advanced = time
    this.action =
      bank && aligned && !amplify
        ? v.autoAmplify
          ? 'Wait for supply'
          : 'Ready · Amplify with B'
        : task.stage
          ? 'Latch on stage'
          : goal
            ? speaker && !goodLook
              ? 'Find a cleaner shot'
              : (fire && v.ready ? 'Shoot ' : 'Line up · ') + goal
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
      shoot: fire && (!bank || amplify),
      target: goal,
      amplify,
      intake: !v.held,
      climb: task.stage,
    }
  }
}
