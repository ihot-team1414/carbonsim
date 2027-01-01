// What happened, by simulation time. A slider or a replay reads poses back at
// any moment without running the simulation again.
import type { LinkDeflection } from './flex'
import { blend, mix, normalize, type Pose, type Quat, type Vec3 } from './math'
import { Mechanism, type Chassis } from './mechanism'
import { pressureFrame, strainAt, type PieceStrain, type PressureFrame } from './pressure'
import { reachOf } from './shapes'
import type { PieceState } from './types'
import type { RigidWorld } from './world'
import type { RobotSpec } from '../../robot'

/** Rows of numbers under rising times, grown in place. */
class Lane {
  times = new Float64Array(16)
  rows: Float32Array
  length = 0
  private borrowed = false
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
    if (times.length) Object.assign(lane, { times, rows, borrowed: true })
    return lane
  }
  push(time: number, row: readonly number[]) {
    if (row.length !== this.width) throw new Error('Recording layout changed. Start a new track')
    // Commands between steps can change a grip at the current instant.
    if (this.length && this.times[this.length - 1] === time) this.length--
    // A read-only replay can use the packed buffers directly. A continuation
    // after a cut must never overwrite another reader's future samples.
    if (this.borrowed || this.length === this.times.length) {
      const size = Math.max(16, this.length * 2)
      const times = new Float64Array(size),
        rows = new Float32Array(size * this.width)
      times.set(this.times.subarray(0, this.length))
      rows.set(this.rows.subarray(0, this.length * this.width))
      this.times = times
      this.rows = rows
      this.borrowed = false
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
    // At an exact sample, even the signs of zeroes must stay independent
    // of later motion. Resting pieces also need only one row here.
    const a = this.row(low)
    return { a, b: u ? this.row(next) : a, u, low }
  }
  interpolate(time: number) {
    const { a, b, u } = this.around(time)
    return u ? a.map((v, i) => v + (b[i] - v) * u) : a
  }
  cut(time: number, piece = false) {
    if (!this.length || time >= this.times[this.length - 1]) return
    if (time < this.times[0]) {
      this.length = 0
      return
    }
    // Preserve what the slider showed at an in-between cut. Otherwise the
    // previous interval changes too, snapping back to its first frame.
    const { a, b, u, low } = this.around(time)
    this.length = low + 1
    if (!u) return
    const row = a.map((v, i) => v + (b[i] - v) * u)
    if (piece) {
      row.splice(3, 4, ...blend(quat(a), quat(b), u))
      row[7] = a[7] // A holder is an id, never an interpolated value.
    }
    this.push(time, row)
  }
}

export type TrackedPiece = Pose & {
  id: number
  kind: string
  /** Linear size relative to the nominal mesh. Omitted at 1. */
  scale?: number
  /** Soft contact, separate from the specimen's permanent size. */
  strain?: PieceStrain
  holder?: number
  /** Shape of a piece that bends, for `solidPoses` and `dents`. */
  bend?: number[]
}
export type TrackedRobot = {
  id: number
  chassis: Chassis
  joints: number[]
  treads: number[]
  /** Local spring readings in design order. Absent on rigid and older recordings. */
  deflections?: LinkDeflection[]
  /** World pose of every link by name, `base` included. */
  links: Record<string, Pose>
}

/** A track as plain data, for a worker or a file. Its buffers can be transferred. */
export type PackedTrack = {
  end: number
  pieces: {
    id: number
    kind: string
    scale?: number
    since: number
    gone: number
    lane: ReturnType<Lane['pack']>
    strain?: ReturnType<Lane['pack']>
  }[]
  robots: {
    spec: RobotSpec
    lane: ReturnType<Lane['pack']>
    deflections?: ReturnType<Lane['pack']>
  }[]
}

const vec = (row: number[], i = 0): Vec3 => [row[i], row[i + 1], row[i + 2]]
const quat = (row: number[]): Quat => [row[3], row[4], row[5], row[6]]

const relaxed = [0, 0, 0, 0, 0]
function loaded(lane: Lane, index = lane.length - 1) {
  return index >= 0 && lane.rows[index * lane.width + 3] > 0
}
function writeStrain(lane: Lane, previous: number, time: number, strain?: PieceStrain) {
  const last = lane.length - 1
  let row = relaxed
  if (strain) {
    // Keep the same hemisphere across the sign seam of the unoriented axis.
    const i = (lane.times[last] === time ? last - 1 : last) * lane.width
    const {
      axis: [x, y, z],
      compression,
      shift,
    } = strain
    const flip = i >= 0 && x * lane.rows[i] + y * lane.rows[i + 1] + z * lane.rows[i + 2] < 0
    row = flip ? [-x, -y, -z, compression, -shift] : [x, y, z, compression, shift]
  }
  // A steady grip needs just the start and end of its plateau. Compare at
  // recording precision so a restored lane can use the same shortcut.
  if (last >= 0 && row.every((v, i) => lane.rows[last * lane.width + i] === Math.fround(v))) return
  if (last >= 0 && lane.times[last] < previous) lane.push(previous, lane.row(last))
  lane.push(time, row)
}
function readStrain(lane: Lane, time: number) {
  if (time < lane.times[0] || (time >= lane.times[lane.length - 1] && !loaded(lane))) return
  return strainAt(lane.interpolate(time))
}

// All dimensions, including local offsets, vary by the same factor. Measure
// the actual specimen once, so replay needs neither its seed nor its geometry.
function pieceScale(world: RigidWorld, { id, kind }: Readonly<PieceState>) {
  const nominal = world.spec.pieces[kind]
  const sampled = world.pieceSpec(id)
  if (nominal === sampled) return
  const scale = reachOf(sampled.body) / reachOf(nominal.body)
  return scale === 1 ? undefined : scale
}

// Six vectors and two energies per mount. Keep this optional lane separate so
// an old track can resume with measurements starting at the first new sample.
const readingWidth = 20
function readingRow(readings: readonly LinkDeflection[]) {
  const row: number[] = []
  for (const d of readings)
    row.push(
      ...d.displacement,
      ...d.rotation,
      ...d.velocity,
      ...d.spin,
      ...d.force,
      ...d.moment,
      d.kinetic,
      d.elastic,
    )
  return row
}
function readingsAt(mechanism: Mechanism, lane: Lane, time: number): LinkDeflection[] {
  const row = lane.interpolate(time)
  return mechanism.springs!.specs.map(({ link }, index) => {
    const i = index * readingWidth
    return {
      link,
      displacement: vec(row, i),
      rotation: vec(row, i + 3),
      velocity: vec(row, i + 6),
      spin: vec(row, i + 9),
      force: vec(row, i + 12),
      moment: vec(row, i + 15),
      kinetic: row[i + 18],
      elastic: row[i + 19],
    }
  })
}

function copyPose({ position, rotation }: Pose): Pose {
  return { position: [...position], rotation: [...rotation] }
}

export class Track {
  /** Time of the last sample. */
  end = 0
  private pieces = new Map<
    number,
    {
      kind: string
      lane: Lane
      strain?: Lane
      scale?: number
      /** A world keeps this object for the life of the specimen. */
      source?: Readonly<PieceState>
      last?: Vec3
      rotation?: Quat
      bend?: readonly number[]
      holder?: number
      since: number
      gone: number
    }
  >()
  private robots: { mechanism: Mechanism; lane: Lane; deflections?: Lane }[] = []
  private pressed?: Set<number>

  pack(): PackedTrack {
    return {
      end: this.end,
      pieces: Array.from(this.pieces, ([id, { kind, scale, lane, strain, since, gone }]) => ({
        id,
        kind,
        ...(scale !== undefined && { scale }),
        since,
        gone,
        lane: lane.pack(),
        ...(strain && { strain: strain.pack() }),
      })),
      robots: this.robots.map(({ mechanism, lane, deflections }) => ({
        spec: mechanism.spec,
        lane: lane.pack(),
        ...(deflections && { deflections: deflections.pack() }),
      })),
    }
  }
  static from({ end, pieces, robots }: PackedTrack) {
    const track = new Track()
    track.end = end
    for (const { id, lane, strain, ...entry } of pieces) {
      const pressure = strain && Lane.from(strain)
      track.pieces.set(id, { ...entry, lane: Lane.from(lane), strain: pressure })
      if (pressure && loaded(pressure)) (track.pressed ??= new Set()).add(id)
    }
    track.robots = robots.map(({ spec, lane, deflections }) => ({
      mechanism: new Mechanism(spec),
      lane: Lane.from(lane),
      ...(deflections && { deflections: Lane.from(deflections) }),
    }))
    return track
  }

  /** Only visit pieces under load now or at the preceding pressure sample. */
  private pressure(previous: number, time: number, strains?: PressureFrame['strains']) {
    if (this.pressed)
      for (const id of this.pressed) {
        if (strains?.has(id)) continue
        const entry = this.pieces.get(id)!
        const lane = entry.strain!
        writeStrain(lane, previous, time)
        // A command can undo the first press at the exact same instant.
        if (lane.length <= 2 && !loaded(lane, 0)) entry.strain = undefined
        this.pressed.delete(id)
      }
    if (!strains?.size) return
    const pressed = (this.pressed ??= new Set())
    for (const [id, strain] of strains) {
      const entry = this.pieces.get(id)
      if (!entry || time < entry.since || time >= entry.gone) continue
      const lane = (entry.strain ??= new Lane(relaxed.length))
      if (!lane.length && previous >= entry.since && previous < time) lane.push(previous, relaxed)
      pressed.add(id)
      writeStrain(lane, previous, time, strain)
    }
  }

  /** Sample a world, optionally carrying shorter contacts between pose ticks. */
  record(world: RigidWorld, readings?: readonly PressureFrame[]) {
    const { time, pieces, robots } = world
    if (time < this.end) throw new Error('Cut the track before recording an earlier time')
    if (
      readings?.some(
        (frame, i) => !(frame.time >= (readings[i - 1]?.time ?? this.end) && frame.time <= time),
      )
    )
      throw new Error('Pressure samples must be ordered between pose samples')
    if (robots.length < this.robots.length)
      throw new Error('Cut the track before recording a smaller roster')
    for (const { id, spec } of robots) {
      const recorded = this.robots[id]
      if (!recorded || recorded.mechanism.spec === spec) continue
      // A worker round trip copies the design. Check it once on resuming,
      // then use reference equality again on every ordinary frame.
      if (JSON.stringify(recorded.mechanism.spec) !== JSON.stringify(spec))
        throw new Error(`Robot ${id} changed design. Start a new track`)
      recorded.mechanism = new Mechanism(spec)
    }
    const present = new Set<number>()
    for (const state of pieces) {
      const { id, kind, bend } = state
      const entry = this.pieces.get(id)
      if (
        entry &&
        (entry.kind !== kind ||
          entry.lane.width !== 8 + (bend?.length ?? 0) ||
          entry.gone < time ||
          (entry.source !== state && entry.scale !== pieceScale(world, state)))
      )
        throw new Error(`Piece ${id} changed identity. Start a new track`)
      present.add(id)
    }
    for (const state of pieces) {
      let entry = this.pieces.get(state.id)
      if (!entry) {
        const lane = new Lane(8 + (state.bend?.length ?? 0))
        entry = {
          kind: state.kind,
          scale: pieceScale(world, state),
          lane,
          since: time,
          gone: Infinity,
        }
        this.pieces.set(state.id, entry)
      }
      entry.source = state
      // Replacing the last frame can also undo a removal at that instant.
      entry.gone = Infinity
      // A resting piece keeps its vectors. Repeat its last row when it sets off,
      // or it would appear to drift for the whole time it lay still.
      const { lane } = entry
      if (
        state.position === entry.last &&
        state.rotation === entry.rotation &&
        state.bend === entry.bend &&
        state.holder === entry.holder
      )
        continue
      if (lane.length && lane.times[lane.length - 1] < this.end)
        lane.push(this.end, lane.row(lane.length - 1))
      const { position, rotation, holder = -1, bend = [] } = state
      lane.push(time, [...position, ...rotation, holder, ...bend])
      entry.last = state.position
      entry.rotation = state.rotation
      entry.bend = state.bend
      entry.holder = state.holder
    }
    for (const [id, entry] of this.pieces)
      if (entry.gone === Infinity && !present.has(id)) {
        entry.gone = time
        entry.source = undefined
      }
    let previous = this.end
    if (readings)
      for (const frame of readings) {
        this.pressure(previous, frame.time, frame.strains)
        previous = frame.time
      }
    if (readings?.at(-1)?.time !== time && (world.spec.reactions || this.pressed?.size))
      this.pressure(previous, time, world.spec.reactions ? pressureFrame(world).strains : undefined)
    for (const robot of robots) {
      const entry = (this.robots[robot.id] ??= {
        mechanism: new Mechanism(robot.spec),
        lane: new Lane(6 + robot.joints.length + robot.treads.length),
      })
      const { x, z, yaw, y = 0, pitch = 0, roll = 0 } = robot.chassis
      entry.lane.push(time, [x, z, yaw, y, pitch, roll, ...robot.joints, ...robot.treads])
      if (entry.mechanism.springs) {
        entry.deflections ??= new Lane(readingWidth * entry.mechanism.springs.specs.length)
        entry.deflections.push(time, readingRow(robot.deflections))
      }
    }
    this.end = time
  }

  /** Forget everything after a time, to record a different continuation. */
  cut(time: number) {
    if (!Number.isFinite(time) || time < 0) throw new RangeError('Invalid track cut time')
    this.pressed?.clear()
    for (const [id, entry] of this.pieces) {
      if (entry.since > time) {
        this.pieces.delete(id)
        continue
      }
      if (entry.gone > time) entry.gone = Infinity
      entry.lane.cut(time, true)
      if (entry.strain) {
        entry.strain.cut(time)
        if (loaded(entry.strain)) (this.pressed ??= new Set()).add(id)
        else if (entry.strain.length <= 1) entry.strain = undefined
      }
      entry.last = undefined
    }
    for (const robot of this.robots) {
      robot.lane.cut(time)
      robot.deflections?.cut(time)
      if (robot.deflections?.length === 0) robot.deflections = undefined
    }
    // Robots only join at the end of the roster. Slots after the cut can be
    // reused by an entirely different design in the new continuation.
    while (this.robots.length && !this.robots.at(-1)!.lane.length) this.robots.pop()
    this.end = Math.min(this.end, time)
  }

  /** One piece at a time, or undefined while it is off the field. */
  piece(id: number, time: number): TrackedPiece | undefined {
    const entry = this.pieces.get(id)
    if (!entry || time < entry.since || time >= entry.gone || !entry.lane.length) return
    const { a, b, u } = entry.lane.around(time)
    const strain = entry.strain && readStrain(entry.strain, time)
    return {
      id,
      kind: entry.kind,
      ...(entry.scale !== undefined && { scale: entry.scale }),
      ...(strain && { strain }),
      position: u ? mix(vec(a), vec(b), u) : vec(a),
      rotation: u ? blend(quat(a), quat(b), u) : normalize(quat(a)),
      holder: a[7] < 0 ? undefined : a[7],
      ...(a.length > 8 ? { bend: a.slice(8).map((v, i) => v + (b[8 + i] - v) * u) } : {}),
    }
  }
  /** The pose of a known robot, clamped to the ends of its recording.
   *  Use sample() for the roster present at a particular time. */
  robot(id: number, time: number): TrackedRobot {
    if (!this.robots[id]?.lane.length) throw new Error(`No recorded robot ${id}`)
    const { mechanism, lane, deflections: flex } = this.robots[id]
    time = Math.max(time, lane.times[0])
    const row = lane.interpolate(time)
    const [x, z, yaw, y, pitch, roll] = row
    const count = mechanism.driven.length
    const chassis = { x, z, yaw, y, pitch, roll }
    const joints = row.slice(6, 6 + count)
    const deflections =
      flex && time >= flex.times[0] ? readingsAt(mechanism, flex, time) : undefined
    const poses = mechanism.solve(chassis, joints, deflections)
    const links = Object.fromEntries(mechanism.links.map((link, i) => [link, poses[i]]))
    return {
      id,
      chassis,
      joints,
      treads: row.slice(6 + count),
      links,
      ...(deflections && { deflections }),
    }
  }

  /** A full precision frame between recording ticks. Never hand the renderer
   * a reference to a live collision point or the solver's spring state. */
  live(
    world: RigidWorld,
    reading?: PressureFrame,
  ): { pieces: TrackedPiece[]; robots: TrackedRobot[] } {
    const strains = world.spec.reactions
      ? (reading?.time === world.time ? reading : pressureFrame(world)).strains
      : undefined
    return {
      pieces: world.pieces.map((state) => {
        const { id, kind, holder, bend } = state
        const entry = this.pieces.get(id)
        const scale = entry?.source === state ? entry.scale : pieceScale(world, state)
        const strain = strains?.get(id)
        return {
          id,
          kind,
          ...copyPose(state),
          holder,
          ...(scale !== undefined && { scale }),
          ...(strain && { strain: { ...strain, axis: [...strain.axis] as Vec3 } }),
          ...(bend && { bend: [...bend] }),
        }
      }),
      robots: world.robots.map((r) => {
        const recorded = this.robots[r.id]?.mechanism
        const mechanism = recorded?.spec === r.spec ? recorded : new Mechanism(r.spec)
        return {
          id: r.id,
          chassis: { ...r.chassis },
          joints: r.joints,
          treads: r.treads,
          links: Object.fromEntries(mechanism.links.map((link) => [link, copyPose(r.link(link))])),
          ...(mechanism.springs && { deflections: structuredClone(r.deflections) }),
        }
      }),
    }
  }
  sample(time: number): { pieces: TrackedPiece[]; robots: TrackedRobot[] } {
    const robots: TrackedRobot[] = []
    for (const [id, { lane }] of this.robots.entries()) {
      if (!lane.length || lane.times[0] > time) break
      robots.push(this.robot(id, time))
    }
    return {
      pieces: Array.from(this.pieces.keys(), (id) => this.piece(id, time)).filter((p) => !!p),
      robots,
    }
  }
}
