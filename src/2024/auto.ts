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
import { solveShot, stagingArea } from './notes'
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
  private plan(v: AutoView) {
    const { side, robot: b, notes, match: m, time } = v
    const tasks: Task[] = []
    if (m.remaining < 4.8 && m.phase === 'endgame') {
      tasks.push({ key: 'stage', stage: true, point: STAGES[side].center })
    } else if (v.held) {
      const amp = { x: AMPS[side].x, z: 0.605 }
      const sp = SPEAKERS[side]
      const shootHere =
        distance(b, sp) < 3.7 && abs(b.z - sp.z) < 1.4 && solveShot(b, side).reachable
      const here = { x: b.x, z: b.z }
      const aim = shootHere ? here : { x: X(side, 2.09), z: sp.z }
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
        tasks.push({ key: 'pass', goal: 'pass', point: here })
      tasks.push({ key: 'speaker', goal: 'speaker', point: aim })
    } else {
      const collect = notes.filter((n) => {
        const x = X(side, n.x)
        if (m.phase === 'auto') return x < LENGTH / 2 + 0.04
        if (v.traffic) return x < 5.25
        if (m.charge === 2 && v.passes < 3 && m.remaining > 21 && stagingArea(n, side)) return false
        return x < LENGTH / 2 + 0.5 || distance(n, SOURCES[side].feed) < 2
      })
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
      else tasks.push({ key: 'home', point: { x: X(side, 2.6), z: 2.24 } })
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
    const end = m.phase === 'endgame' && m.remaining < 4.8
    let r = this.active
    const n = notes.find((n) => n.id === r?.task.note)
    if (
      r &&
      (!!r.task.stage !== end ||
        (!end && !!v.held !== !!r.task.goal) ||
        (r.task.note !== undefined && (!n || distance(n, r.task.point) > 0.82)) ||
        (r.task.key === 'home' && notes.some((n) => X(v.side, n.x) < 5.25)) ||
        (r.task.key === 'source' && notes.some((n) => distance(n, SOURCES[v.side].feed) < 2)) ||
        (r.task.goal === 'amp' && (m.amplified || m.charge === 2)))
    )
      r = undefined
    if (r && time - r.advanced > 1.7 && !r.task.stage && r.task.key !== 'home') {
      this.skip.set(r.task.key, time + 1.2)
      r = undefined
    }
    this.active = r = r ?? this.plan(v)
    if (!r) {
      this.action = 'Replanning'
      this.path = []
      // A solved bumper can be inside the planner's turn allowance.
      // Back out without turning, checking the full translation.
      if (field.fieldClear(b.x, b.z, 0.54)) return { intake: !v.held }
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
    const aim = !!goal && distance(b, task.point) < (goal === 'amp' ? 0.19 : 2.4)
    const fire = aim && distance(b, task.point) < 0.085 && hypot(b.vx, b.vz) < 0.14
    const bank = goal === 'speaker' && m.charge === 2 && !m.amplified
    const aligned = fire && v.ready && v.target === goal && v.held === 'held'
    if (!bank || !fire) this.waitSince = time
    // Have a first shot ready before spending the bank. A short wait for
    // visible nearby supply is useful, but don't wait past the last cycle.
    const stocked = notes.filter((n) => stagingArea(n, v.side)).length >= 2
    const amplify =
      bank && aligned && v.autoAmplify && (stocked || time - this.waitSince > 6 || m.remaining < 14)
    if (bank && fire) r.advanced = time
    this.action =
      bank && fire && !amplify
        ? v.autoAmplify
          ? 'Wait for supply'
          : 'Ready · Amplify with B'
        : task.stage
          ? 'Latch on stage'
          : goal
            ? (fire ? 'Shoot ' : 'Line up · ') + goal
            : task.key === 'source'
              ? 'Collect at Source'
              : note
                ? 'Collect Note ' + (note.id + 1)
                : 'Receive passes'
    this.path = [{ x: b.x, z: b.z }, ...waypoints]
    const omega =
      Math.sign(angle) * min(defaultLimits.maxOmega, abs(angle) * 6, sqrt(12 * abs(angle)))
    return {
      vx,
      vz,
      omega:
        task.stage || (task.key === 'home' && d < 0.1)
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
