// A simple autopilot: take the nearest useful piece, then carry it to a goal.
// It plans from its own pose and from camera sightings that arrive a little late.
import type { Body } from '../../shared/physics'
import {
  createField,
  distanceXZ,
  expandBox,
  intersects,
  shortestPath,
  type Box,
  type Point,
} from '../../shared/planning'
import { limits, robot as size } from './drivetrain'
import { extent, nearest, solids, wrap, type Alliance, type Field, type XZ } from './field'
import type { Command } from './robot'

const { PI, abs, atan2, cos, hypot, max, min, sign, sin, sqrt } = Math
export type View = {
  time: number
  me: Body
  /** Name of the piece aboard. */
  held?: string
  /** Other robots. */
  robots: XZ[]
  /** Loose pieces on the carpet. */
  pieces: (XZ & { name: string; radius: number })[]
}
/** Where to put the robot so its front bumper meets a piece or a goal. */
type Spot = { at: Point; yaw: number; label: string; cost: number }

const quarters = [0, PI / 2, PI, -PI / 2]
const turning = size.half * Math.SQRT2 + 0.03 // m of clearance that allows any heading
const runUp = turning - size.half + 0.05 // m to back off from a spot before the last approach
const brake = 0.6 * limits.acceleration

export class Pilot {
  label = 'Waiting'
  path: XZ[] = []
  private readonly boxes: Box[]
  private readonly bounds: Box
  /** Tests a robot at a fixed heading, then one that is free to turn beside a box. */
  private readonly fixed
  private readonly free
  private roam?: Point
  private roamUntil = 0
  private stalled = 0

  constructor(
    private readonly field: Field,
    private readonly side: Alliance,
    private readonly random: () => number,
  ) {
    this.boxes = solids(field).map((s) => s.box)
    this.bounds = [0, field.length, 0, field.width]
    this.fixed = createField(this.bounds, this.boxes)
    this.free = createField(expandBox(this.bounds, turning - size.half), this.boxes)
  }

  /** Call this at a steady rate, `dt` seconds apart. */
  decide(v: View, dt: number): Command {
    const { me } = v
    // Pushing against something for a second means the plan is wrong. Go elsewhere.
    this.stalled = this.path.length && hypot(me.vx, me.vz) < 0.15 ? this.stalled + dt : 0
    if (this.stalled > 1) {
      this.stalled = 0
      this.roam = undefined
      this.roamUntil = v.time + 1.5
    }
    // Other robots block the route, unless one is already touching this robot.
    const here: Point = [me.x, me.z]
    const crowd = v.robots
      .map((r) => expandBox([r.x, r.x, r.z, r.z], 2 * size.half + 0.1))
      .filter((b) => !intersects(here, here, b))
    const spots = v.time < this.roamUntil ? [] : v.held ? this.goals(me, v.held) : this.pieces(v)
    for (const spot of spots.sort((a, b) => a.cost - b.cost)) {
      const command = this.approach(me, spot, crowd)
      if (!command) continue
      this.label = spot.label
      return command
    }
    return this.wander(me, crowd)
  }

  /** The spot that puts the front bumper `gap` metres from p, if the robot fits there. */
  private spot(me: Body, p: XZ, yaw: number, gap: number, label: string, extra = 0): Spot[] {
    const r = extent(size.half, yaw),
      back = size.half + gap
    const { x, z } = nearest([r, this.field.length - r, r, this.field.width - r], {
      x: p.x - back * cos(yaw),
      z: p.z - back * sin(yaw),
    })
    if (!this.fixed.fieldClear(x, z, r)) return []
    const cost = hypot(x - me.x, z - me.z) + 0.3 * abs(wrap(yaw - me.yaw)) + extra
    return [{ at: [x, z], yaw, label, cost }]
  }
  private goals(me: Body, held: string) {
    return this.field.goals
      .filter((g) => g.side === this.side && held in g.points)
      .flatMap(({ name, height, box }) => {
        const [x0, x1, z0, z1] = box
        const label = 'Scoring in ' + name
        // Drive into the middle of a zone, or face one side of a solid goal.
        const middle = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 }
        if (height <= 0) return quarters.flatMap((yaw) => this.spot(me, middle, yaw, 0, label))
        const { x, z } = nearest(box, me)
        const faces = [
          { x: x0, z },
          { x, z: z0 },
          { x: x1, z },
          { x, z: z1 },
        ]
        return faces.flatMap((p, i) => this.spot(me, p, quarters[i], 0.03, label))
      })
  }
  private pieces({ me, pieces, robots }: View) {
    const away = (p: XZ, from: XZ = me) => hypot(p.x - from.x, p.z - from.z)
    return pieces
      .filter((p) => this.field.goals.some((g) => g.side === this.side && p.name in g.points))
      .sort((a, b) => away(a) - away(b))
      .slice(0, 5)
      .flatMap((p) => {
        // Prefer a piece that no other robot will reach first.
        const extra = robots.some((r) => away(p, r) < away(p)) ? 3 : 0
        return [atan2(p.z - me.z, p.x - me.x), ...quarters].flatMap((yaw) =>
          this.spot(me, p, yaw, p.radius - 0.02, 'Collecting a ' + p.name, extra),
        )
      })
  }

  private approach(me: Body, { at, yaw }: Spot, crowd: Box[]): Command | undefined {
    const dx = at[0] - me.x,
      dz = at[1] - me.z
    const ahead = dx * cos(yaw) + dz * sin(yaw),
      aside = dz * cos(yaw) - dx * sin(yaw)
    const r = extent(size.half, yaw)
    const lined = abs(wrap(yaw - me.yaw)) < 0.12 && abs(aside) < 0.1 && ahead > -0.05
    if (
      lined &&
      this.fixed.clearSegment(me.x, me.z, r, ...at, r) &&
      !crowd.some((b) => intersects([me.x, me.z], at, b))
    )
      return { ...this.follow(me, [at], yaw), release: ahead < 0.05 }
    // Turn at the start of a short straight run that ends at the spot.
    return this.travel(me, [at[0] - runUp * cos(yaw), at[1] - runUp * sin(yaw)], yaw, crowd)
  }

  /** Drives around the solid boxes to an open point, or returns nothing if it cannot. */
  private travel(me: Body, to: Point, yaw: number, crowd: Box[]) {
    if (!this.free.fieldClear(...to, turning)) return
    // Back straight out from beside a box before turning.
    const exit = { x: me.x, z: me.z }
    this.free.fitField(exit, turning)
    const beside = hypot(exit.x - me.x, exit.z - me.z) > 0.04
    const [x0, x1, z0, z1] = expandBox(this.bounds, -size.half)
    const route = shortestPath(
      [exit.x, exit.z],
      to,
      [...this.boxes.map((b) => expandBox(b, turning - 0.01)), ...crowd],
      (x, z) => x > x0 && x < x1 && z > z0 && z < z1,
    )
    if (route) return this.follow(me, route.slice(beside ? 0 : 1), beside ? me.yaw : yaw)
  }

  private follow(me: Body, route: Point[], yaw: number): Command {
    this.path = route.map(([x, z]) => ({ x, z }))
    const legs = route.map((p, i) => distanceXZ(i ? route[i - 1] : [me.x, me.z], p))
    const left = legs.reduce((a, b) => a + b, 0)
    // Brake for the end of the route, and slow down for a corner.
    const corner = route.length > 1 ? 1.5 : 0
    const speed = min(limits.maxSpeed, sqrt(2 * brake * left), corner + sqrt(2 * brake * legs[0]))
    const scale = speed / max(legs[0], 1e-6)
    const error = wrap(yaw - me.yaw)
    const spin = min(limits.maxOmega, 6 * abs(error), sqrt(limits.angularAcceleration * abs(error)))
    const [x, z] = route[0]
    return { vx: (x - me.x) * scale, vz: (z - me.z) * scale, omega: sign(error) * spin }
  }

  /** With nothing to do, drive around to random open points. */
  private wander(me: Body, crowd: Box[]): Command {
    this.label = 'Looking for a piece'
    if (!this.roam || distanceXZ(this.roam, [me.x, me.z]) < 0.3)
      this.roam = [this.field.length * this.random(), this.field.width * this.random()]
    const [x, z] = this.roam
    const command = this.travel(me, [x, z], atan2(z - me.z, x - me.x), crowd)
    if (command) return command
    this.roam = undefined
    this.path = []
    return { vx: 0, vz: 0, omega: 0 }
  }
}
