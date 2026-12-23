// What happened, by simulation time. A slider or a replay reads poses back at
// any moment without running the simulation again.
import { blend, mix, type Pose, type Quat, type Vec3 } from './math'
import { Mechanism, type Chassis } from './mechanism'
import type { RigidWorld } from './world'
import type { RobotSpec } from '../../robot'

/** Rows of numbers under rising times, grown in place. */
class Lane {
  times = new Float64Array(16)
  rows: Float32Array
  length = 0
  constructor(readonly width: number) {
    this.rows = new Float32Array(16 * width)
  }
  pack() {
    const { width, length } = this
    return { width, times: this.times.slice(0, length), rows: this.rows.slice(0, length * width) }
  }
  static from({ width, times, rows }: ReturnType<Lane['pack']>) {
    const lane = new Lane(width)
    lane.length = times.length
    if (times.length) Object.assign(lane, { times, rows })
    return lane
  }
  push(time: number, row: readonly number[]) {
    if (this.length === this.times.length) {
      const times = new Float64Array(this.length * 2),
        rows = new Float32Array(this.length * 2 * this.width)
      times.set(this.times)
      rows.set(this.rows)
      this.times = times
      this.rows = rows
    }
    this.times[this.length] = time
    this.rows.set(row, this.length++ * this.width)
  }
  row(i: number) {
    return Array.from(this.rows.subarray(i * this.width, (i + 1) * this.width))
  }
  /** Rows on either side of a time and how far between them it falls. */
  around(time: number) {
    let low = 0,
      high = this.length - 1
    while (low < high) {
      const mid = (low + high + 1) >>> 1
      if (this.times[mid] <= time) low = mid
      else high = mid - 1
    }
    const next = Math.min(low + 1, this.length - 1)
    const span = this.times[next] - this.times[low]
    const u = span > 0 ? Math.min(1, Math.max(0, (time - this.times[low]) / span)) : 0
    return { a: this.row(low), b: this.row(next), u, low }
  }
  cut(time: number) {
    while (this.length && this.times[this.length - 1] > time) this.length--
  }
}

export type TrackedPiece = Pose & {
  id: number
  kind: string
  holder?: number
  /** Shape of a piece that bends, for `solidPoses` and `dents`. */
  bend?: number[]
}
export type TrackedRobot = {
  id: number
  chassis: Chassis
  joints: number[]
  treads: number[]
  /** World pose of every link by name, `base` included. */
  links: Record<string, Pose>
}

/** A track as plain data, for a worker or a file. Its buffers can be transferred. */
export type PackedTrack = {
  end: number
  pieces: {
    id: number
    kind: string
    since: number
    gone: number
    lane: ReturnType<Lane['pack']>
  }[]
  robots: { spec: RobotSpec; lane: ReturnType<Lane['pack']> }[]
}

const vec = (row: number[]) => row.slice(0, 3) as unknown as Vec3
const quat = (row: number[]) => row.slice(3, 7) as unknown as Quat

export class Track {
  /** Time of the last sample. */
  end = 0
  private pieces = new Map<
    number,
    { kind: string; lane: Lane; last?: Vec3; since: number; gone: number }
  >()
  private robots: { mechanism: Mechanism; lane: Lane }[] = []

  pack(): PackedTrack {
    return {
      end: this.end,
      pieces: Array.from(this.pieces, ([id, { kind, lane, since, gone }]) => ({
        id,
        kind,
        since,
        gone,
        lane: lane.pack(),
      })),
      robots: this.robots.map(({ mechanism, lane }) => ({
        spec: mechanism.spec,
        lane: lane.pack(),
      })),
    }
  }
  static from({ end, pieces, robots }: PackedTrack) {
    const track = new Track()
    track.end = end
    for (const { id, lane, ...entry } of pieces)
      track.pieces.set(id, { ...entry, lane: Lane.from(lane) })
    track.robots = robots.map(({ spec, lane }) => ({
      mechanism: new Mechanism(spec),
      lane: Lane.from(lane),
    }))
    return track
  }

  /** Sample a world, normally after each step or advance. */
  record(world: RigidWorld) {
    const { time } = world
    const present = new Set<number>()
    for (const state of world.pieces) {
      present.add(state.id)
      let entry = this.pieces.get(state.id)
      if (!entry) {
        const lane = new Lane(8 + (state.bend?.length ?? 0))
        entry = { kind: state.kind, lane, since: time, gone: Infinity }
        this.pieces.set(state.id, entry)
      }
      // A resting piece keeps its vectors. Repeat its last row when it sets off,
      // or it would appear to drift for the whole time it lay still.
      const { lane } = entry
      if (state.position === entry.last) continue
      if (lane.length && lane.times[lane.length - 1] < this.end)
        lane.push(this.end, lane.row(lane.length - 1))
      const { position, rotation, holder = -1, bend = [] } = state
      lane.push(time, [...position, ...rotation, holder, ...bend])
      entry.last = state.position
    }
    for (const [id, entry] of this.pieces)
      if (entry.gone === Infinity && !present.has(id)) entry.gone = time
    for (const robot of world.robots) {
      const entry = (this.robots[robot.id] ??= {
        mechanism: new Mechanism(robot.spec),
        lane: new Lane(6 + robot.joints.length + robot.treads.length),
      })
      const { x, z, yaw, y = 0, pitch = 0, roll = 0 } = robot.chassis
      entry.lane.push(time, [x, z, yaw, y, pitch, roll, ...robot.joints, ...robot.treads])
    }
    this.end = time
  }

  /** Forget everything after a time, to record a different continuation. */
  cut(time: number) {
    for (const [id, entry] of this.pieces) {
      if (entry.since > time) this.pieces.delete(id)
      if (entry.gone > time) entry.gone = Infinity
      entry.lane.cut(time)
      entry.last = undefined
    }
    for (const { lane } of this.robots) lane.cut(time)
    this.end = Math.min(this.end, time)
  }

  /** One piece at a time, or undefined while it is off the field. */
  piece(id: number, time: number): TrackedPiece | undefined {
    const entry = this.pieces.get(id)
    if (!entry || time < entry.since || time >= entry.gone || !entry.lane.length) return
    const { a, b, u } = entry.lane.around(time)
    return {
      id,
      kind: entry.kind,
      position: mix(vec(a), vec(b), u),
      rotation: blend(quat(a), quat(b), u),
      holder: a[7] < 0 ? undefined : a[7],
      ...(a.length > 8 ? { bend: a.slice(8).map((v, i) => v + (b[8 + i] - v) * u) } : {}),
    }
  }
  robot(id: number, time: number): TrackedRobot {
    const { mechanism, lane } = this.robots[id]
    const { a, b, u } = lane.around(time)
    const row = a.map((v, i) => v + (b[i] - v) * u)
    const [x, z, yaw, y, pitch, roll] = row
    const count = mechanism.driven.length
    const chassis = { x, z, yaw, y, pitch, roll }
    const joints = row.slice(6, 6 + count)
    const poses = mechanism.solve(chassis, joints)
    const links = Object.fromEntries(mechanism.links.map((link, i) => [link, poses[i]]))
    return { id, chassis, joints, treads: row.slice(6 + count), links }
  }
  sample(time: number): { pieces: TrackedPiece[]; robots: TrackedRobot[] } {
    return {
      pieces: Array.from(this.pieces.keys(), (id) => this.piece(id, time)).filter((p) => !!p),
      robots: this.robots.map((_, id) => this.robot(id, time)),
    }
  }
}
