import {
  createField,
  expandBox,
  rollingPath,
  shortestPath,
  trackTranslation,
  type Point,
  type Box,
} from '../../shared/planning'
import { defaultLimits, FieldContacts, type Body } from '../../shared/physics'
import { bumperGive } from './calibration'
import { BOUNDS, FIELD, OBSTACLES, LENGTH, TRUSS_FEET, WIDTH, sides, type XZ } from './field'

const { hypot, min, max } = Math
const field = createField(BOUNDS, OBSTACLES)
const point = (p: XZ): Point => [p.x, p.z]
const distance = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const margin = 0.755
const blocks = OBSTACLES.map((o) => expandBox(o, margin))
const corner = (x: number, z: number) => field.fieldClear(x, z, 0.66)
const walls = new FieldContacts(FIELD)
// The feet of both Stages and the Subwoofers, without the Source walls.
const posts = OBSTACLES.slice(0, TRUSS_FEET.length + sides.length)
const between = createField(BOUNDS, posts)
const grown = posts.map((o) => expandBox(o, 0.6))
const roomy = (x: number, z: number) => between.fieldClear(x, z, 0.58)
/** Where to head first if a post stands between a robot and its goal, for instance
 *  after a shove. */
export function detour(b: Body, goal: XZ): XZ | undefined {
  if (between.clearSegment(b.x, b.z, 0.47, goal.x, goal.z, 0.47)) return
  if (!roomy(goal.x, goal.z)) return
  if (roomy(b.x, b.z)) {
    const leg = shortestPath(point(b), point(goal), grown, roomy)
    return leg?.[1] && { x: leg[1][0], z: leg[1][1] }
  }
  // It leans on the post. Step away before going around.
  let best: XZ | undefined,
    least = Infinity
  for (const step of [0.25, 0.45, 0.7])
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8
      const p = { x: b.x + step * Math.cos(a), z: b.z + step * Math.sin(a) }
      const cost = 1.5 * step + distance(p, goal)
      if (cost >= least || !roomy(p.x, p.z)) continue
      if (!walls.clearExit(b, p.x, p.z, b.half - bumperGive)) continue
      best = p
      least = cost
    }
  return best
}
export const previewStep = 0.085
export type Mark = XZ & { plannedSpeed?: number; ahead?: number }
type Curve = NonNullable<ReturnType<typeof rollingPath>>

// Tactical gates constrain the side of the Stage or the opponent to use.
// Fit one continuous curve across them. Keep a little of the measured
// approach tangent on a change of goal, provided that lead stays clear.
function fit(b: Body, gates: readonly XZ[], cap: number, exit: number, guard?: XZ) {
  const buffer: Box | undefined = guard && expandBox([guard.x, guard.x, guard.z, guard.z], 1.075)
  const obstacles = buffer ? [...blocks, buffer] : blocks
  const route: Point[] = [point(b)]
  for (const gate of gates) {
    const a = route.at(-1)!,
      p = point(gate)
    if (!buffer && field.clearSegment(a[0], a[1], 0.66, p[0], p[1], 0.66)) route.push(p)
    else {
      if (!corner(...a) || !corner(...p)) return
      const leg = shortestPath(a, p, obstacles, corner)
      if (!leg) return
      route.push(...leg.slice(1))
    }
  }
  const [x, z] = route[1]
  const speed = hypot(b.vx, b.vz)
  const lead = min(0.23, (hypot(x - b.x, z - b.z) * 0.38) / max(0.01, speed))
  const u = b.x + b.vx * lead,
    w = b.z + b.vz * lead
  if (
    !guard &&
    speed > 0.6 &&
    lead > 0.09 &&
    (x - b.x) * b.vx + (z - b.z) * b.vz > 0 &&
    field.fieldClear(u, w, 0.66) &&
    field.clearSegment(b.x, b.z, 0.66, u, w, 0.66) &&
    field.clearSegment(u, w, 0.66, x, z, 0.66)
  )
    route.splice(1, 0, [u, w])
  // Aligned rails and docks can be closer to the wall than the swept
  // corner radius. Use a full turn allowance around interior obstacles.
  const clearance = min(0.656, b.z, WIDTH - b.z, ...gates.map((p) => min(p.z, WIDTH - p.z)))
  const r = max(b.half, clearance - 0.002)
  return rollingPath(route, obstacles, {
    velocity: [b.vx, b.vz],
    exitSpeed: exit,
    maxSpeed: min(cap, route.length === 2 ? 4.98 : 4.68),
    acceleration: 5.7,
    forwardAcceleration: (speed) => (5.1 - speed) * 4,
    bounds: [r, LENGTH - r, r, WIDTH - r],
    passes: guard ? 5 : 32,
    spacing: 0.36,
    tension: 0.025,
    spanClear: (x0, x1, z0, z1) =>
      field.boxClear(x0 - r, x1 + r, z0 - r, z1 + r) &&
      (!guard || x1 <= guard.x - 1 || x0 >= guard.x + 1 || z1 <= guard.z - 1 || z0 >= guard.z + 1),
  })
}

// One clock per pilot, decoupled from the state machine's changing labels.
// Refit from odometry after a shove, pause or target change. Bound phase
// advance by actual progress so a blocked robot cannot skip a corner.
export class Transit {
  private active?: {
    line: Curve
    gates: XZ[]
    elapsed: number
    time: number
    cap: number
    exit: number
  }
  private rejected?: { from: XZ; goal: XZ; until: number }
  reset() {
    this.active = undefined
    this.rejected = undefined
  }
  follow(
    time: number,
    b: Body,
    gates: readonly XZ[],
    cap = defaultLimits.maxSpeed,
    exit = 0,
    guard?: XZ,
  ) {
    const goal = gates.at(-1)
    if (!goal) return this.reset()
    const d = distance(b, goal)
    let a = this.active
    const previous = a?.gates
    if (
      a &&
      previous &&
      (time < a.time ||
        time - a.time > 0.08 ||
        cap !== a.cap ||
        exit !== a.exit ||
        gates.length !== a.gates.length ||
        gates.some((p, i) => distance(p, previous[i]) > 0.09))
    )
      a = undefined
    if (a) {
      const pose = a.line.at(a.elapsed)
      const err = distance(b, pose)
      if (err > (guard ? 1.55 : 0.41)) a = undefined
      else {
        const lag =
          ((pose.x - b.x) * pose.vx + (pose.z - b.z) * pose.vz) /
          max(1, pose.vx ** 2 + pose.vz ** 2)
        a.elapsed += min(time - a.time, max(0, time - a.time - lag * 0.45))
        a.time = time
      }
    }
    const direct = gates.length === 1 && field.clearSegment(b.x, b.z, 0.54, goal.x, goal.z, 0.54)
    if (cap < 2.4 || (!guard && direct && d < (a ? 1.18 : 2.5))) {
      this.reset()
      return
    }
    if (!a) {
      this.active = undefined
      const failed = this.rejected
      if (
        failed &&
        time < failed.until &&
        distance(b, failed.from) < 0.27 &&
        distance(goal, failed.goal) < 0.1
      )
        return
      const line = fit(b, gates, cap, exit, guard)
      if (!line) {
        this.rejected = {
          from: { x: b.x, z: b.z },
          goal: { x: goal.x, z: goal.z },
          until: time + 0.2,
        }
        return
      }
      this.rejected = undefined
      a = { line, gates: gates.map(({ x, z }) => ({ x, z })), time, elapsed: 0, cap, exit }
    }
    this.active = a
    const { line, elapsed } = a
    if (elapsed >= line.duration) {
      this.reset()
      return
    }
    const dt = min(1 / 30, line.duration - elapsed)
    const ref = line.at(elapsed + dt)
    let { vx, vz } = trackTranslation(b, ref, dt)
    if (guard) {
      // A newly blocked straight can require a near right-angle turn.
      // Spend traction on shedding cross-track speed before accelerating
      // down the detour. Otherwise inertia can carry us past the opening.
      const v = hypot(b.vx, b.vz)
      if (v > 2.5 && vx * b.vx + vz * b.vz < 0.74 * v * hypot(vx, vz)) {
        vx -= b.vx
        vz -= b.vz
      }
    }
    // A committed bypass calls for a hard launch. Ask for the upcoming
    // speed on the current tangent, leaving traction limits to the drive.
    const speed = hypot(vx, vz)
    const preview = line.at(elapsed + 0.42)
    const surge = gates.length > 1 && speed < 2.3 && vx * preview.vx + vz * preview.vz > 0
    const scale =
      min(cap, surge ? max(speed, hypot(preview.vx, preview.vz)) : speed) / max(0.001, speed)
    const path: Mark[] = [{ x: b.x, z: b.z }]
    for (let t = elapsed + previewStep; t < line.duration - 0.02; t += previewStep) {
      const p = line.at(t)
      path.push({ x: p.x, z: p.z, ahead: t - elapsed, plannedSpeed: hypot(p.vx, p.vz) })
    }
    path.push(exit ? { x: goal.x, z: goal.z, plannedSpeed: exit } : { x: goal.x, z: goal.z })
    return { vx: vx * scale, vz: vz * scale, path }
  }
}
