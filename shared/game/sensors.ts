// The referee samples the solved world. A sensor has no collider and never
// changes a trajectory. See docs/kickoff/sensors.md for the scoring conventions.
import { Reader } from '../robot/reader'
import { poseOf } from '../physics/rigid/inputs'
import {
  add,
  blend,
  cos,
  cross,
  dot,
  identity,
  length,
  mix,
  normalize,
  rotate,
  type Pose,
  type Quat,
  type Vec3,
} from '../physics/rigid/math'
import type { Contact, Party, PieceSpec, PieceState } from '../physics/rigid/types'

/** The normal points in the scoring direction. For a rectangle, across
 * follows the first half-extent and is perpendicular to the normal. */
export type Aperture = { at: Vec3; normal: Vec3 } & (
  { radius: number } | { across: Vec3; half: readonly [number, number] }
)

type Volume = {
  at?: Vec3
  rotation?: Quat
  shape:
    | { type: 'ball'; radius: number }
    | { type: 'box'; half: Vec3 }
    | { type: 'cylinder'; radius: number; halfHeight: number }
}
type Alignment = {
  /** Piece-local unit vector and required direction in the sensor's frame. */
  axis: Vec3
  target: Vec3
  maxAngle: number
  /** Either end first, for a tube or ring. */
  bidirectional?: boolean
}
type OccupancyContact = {
  /** Require a positive solved load on any of these fixtures. */
  fixtures: readonly string[]
  /** Allow one loose piece of the same kind between the piece and a fixture. */
  viaPiece?: boolean
  /** Exclude pieces touching a robot, including its rollers. */
  clear?: boolean
}
type SensorOptions = {
  id: string
  /** Omit for world coordinates. A named fixture follows its solved pose. */
  fixture?: string
  accepts?: readonly string[]
  /** Clearance in metres around the piece origin, or this ball's own
   * radius from world.pieceSpec(id). Omit for a centre rule. */
  pieceRadius?: number | 'body'
  alignment?: Alignment
}
export type ScoringSensor = SensorOptions &
  (
    | {
        type: 'passage'
        gates: readonly Aperture[]
        /** Upstream distance from the first plane before another shot. */
        rearm?: number
      }
    | { type: 'occupancy'; volume: Volume; dwell?: number; contact?: OccupancyContact }
  )
export type SensorEvent = {
  sensor: string
  type: ScoringSensor['type']
  piece: number
  kind: string
  /** Simulation seconds and world position when the condition became true. */
  time: number
  position: Vec3
}

function capacity(shape: Volume['shape']) {
  if (shape.type === 'box') return Math.min(...shape.half)
  return shape.type === 'ball' ? shape.radius : Math.min(shape.radius, shape.halfHeight)
}

/** Read fresh definitions, including when a game imports them with field CAD. */
export function readScoringSensors(value: unknown): ScoringSensor[] {
  const r = new Reader(true)
  const ids = new Set<string>()
  function keys(data: Record<string, unknown>, path: string, allowed: string[]) {
    for (const key of Object.keys(data))
      if (!allowed.includes(key)) r.say(`Unexpected key ${path}.${key}`)
  }
  function unit(v: unknown, path: string): Vec3 {
    const axis = r.vector(v, path)
    if (Math.abs(dot(axis, axis) - 1) > 1e-6) r.say(`${path} needs a unit vector`)
    return axis
  }
  const result = r.list(value, 'sensors', 256, (value, path): ScoringSensor => {
    const s = r.object(value, path)
    keys(s, path, [
      'id',
      'type',
      'pieceRadius',
      'accepts',
      'fixture',
      'alignment',
      ...(s.type === 'passage' ? ['gates', 'rearm'] : ['volume', 'dwell', 'contact']),
    ])
    const id = r.name(s.id, `${path}.id`)
    if (ids.has(id)) r.say(`Duplicate sensor ${id} at ${path}.id`)
    ids.add(id)
    const common: SensorOptions = { id }
    if (s.pieceRadius !== undefined)
      common.pieceRadius =
        s.pieceRadius === 'body' ? 'body' : r.number(s.pieceRadius, `${path}.pieceRadius`, 0)
    const fits = (size: number) => {
      if (typeof common.pieceRadius === 'number' && size < common.pieceRadius)
        r.say(`${path}.pieceRadius exceeds the available clearance`)
    }
    if (s.fixture !== undefined) common.fixture = r.name(s.fixture, `${path}.fixture`)
    if (s.accepts !== undefined) {
      common.accepts = r.list(s.accepts, `${path}.accepts`, 200, (v, k) => r.name(v, k))
      if (!common.accepts.length) r.say(`${path}.accepts cannot be empty`)
    }
    if (s.alignment !== undefined) {
      const key = `${path}.alignment`
      const a = r.object(s.alignment, key)
      keys(a, key, ['axis', 'target', 'maxAngle', 'bidirectional'])
      if (a.bidirectional !== undefined && typeof a.bidirectional !== 'boolean')
        r.say(`${key}.bidirectional should be a boolean`)
      common.alignment = {
        axis: unit(a.axis, `${key}.axis`),
        target: unit(a.target, `${key}.target`),
        maxAngle: r.number(
          a.maxAngle,
          `${key}.maxAngle`,
          0,
          a.bidirectional ? Math.PI / 2 : Math.PI,
        ),
      }
      if (typeof a.bidirectional === 'boolean') common.alignment.bidirectional = a.bidirectional
    }
    if (s.type === 'passage') {
      const gates = r.list(s.gates, `${path}.gates`, 32, (value, key): Aperture => {
        const g = r.object(value, key)
        keys(g, key, [
          'at',
          'normal',
          ...(g.radius !== undefined ? ['radius'] : ['across', 'half']),
        ])
        const at = r.vector(g.at, `${key}.at`),
          normal = unit(g.normal, `${key}.normal`)
        if (g.radius !== undefined) {
          const radius = r.number(g.radius, `${key}.radius`, 1e-6)
          fits(radius)
          return { at, normal, radius }
        }
        const across = unit(g.across, `${key}.across`)
        if (Math.abs(dot(normal, across)) > 1e-6)
          r.say(`${key}.across must be perpendicular to normal`)
        const half = r.list(g.half, `${key}.half`, 2, (v, k) => r.number(v, k, 1e-6))
        if (half.length !== 2) r.say(`${key}.half needs two half-extents`)
        fits(Math.min(...half))
        return { at, normal, across, half: [half[0], half[1]] }
      })
      if (!gates.length) r.say(`${path}.gates needs at least one aperture`)
      const sensor: ScoringSensor = { ...common, type: 'passage', gates }
      if (s.rearm !== undefined) sensor.rearm = r.number(s.rearm, `${path}.rearm`, 0)
      return sensor
    }
    if (s.type !== 'occupancy') throw new Error(`${path}.type must be passage or occupancy`)
    const key = `${path}.volume`
    const v = r.object(s.volume, key)
    keys(v, key, ['at', 'rotation', 'shape'])
    // A scoring zone can span the whole field, beyond a robot part's limits.
    const data = r.object(v.shape, `${key}.shape`)
    const { type } = data
    let shape: Volume['shape']
    if (type === 'box') shape = { type, half: r.vector(data.half, `${key}.shape.half`, 1e-6) }
    else if (type === 'ball' || type === 'cylinder') {
      const radius = r.number(data.radius, `${key}.shape.radius`, 1e-6)
      shape =
        type === 'ball'
          ? { type, radius }
          : { type, radius, halfHeight: r.number(data.halfHeight, `${key}.shape.halfHeight`, 1e-6) }
    } else throw new Error(`${key}.shape.type must be ball, cylinder or box`)
    keys(data, `${key}.shape`, Object.keys(shape))
    const volume: Volume = { shape }
    fits(capacity(volume.shape))
    if (v.at !== undefined) volume.at = r.vector(v.at, `${key}.at`)
    if (v.rotation !== undefined) volume.rotation = r.rotation(v.rotation, `${key}.rotation`)
    const sensor: ScoringSensor = { ...common, type: 'occupancy', volume }
    if (s.dwell !== undefined) sensor.dwell = r.number(s.dwell, `${path}.dwell`, 0)
    if (s.contact !== undefined) {
      const key = `${path}.contact`
      const c = r.object(s.contact, key)
      keys(c, key, ['fixtures', 'viaPiece', 'clear'])
      const fixtures = r.list(c.fixtures, `${key}.fixtures`, 8192, (v, k) => r.name(v, k))
      if (!fixtures.length) r.say(`${key}.fixtures cannot be empty`)
      sensor.contact = { fixtures }
      for (const flag of ['viaPiece', 'clear'] as const) {
        if (typeof c[flag] === 'boolean') sensor.contact[flag] = c[flag]
        else if (c[flag] !== undefined) r.say(`${key}.${flag} should be a boolean`)
      }
    }
    return sensor
  })
  if (r.problems.length) throw new Error(r.problems.join('\n'))
  return result
}

// A linear centre path can become a curve in a turning fixture. Keep the
// positive denominator of quaternion blend() separate. Then plane distances
// are at most cubic and a fast sweep needs no sampling grid or speed limit.
type Poly = number[] // constant first, time u in [0, 1]
type Curve = [Poly, Poly, Poly]
const axes: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const sum = (a: Poly, b: Poly, k = 1) => {
  const c = a.slice()
  for (let i = 0; i < b.length; i++) c[i] = (c[i] ?? 0) + k * b[i]
  return c
}
function product(a: Poly, b: Poly) {
  const c: Poly = Array(a.length + b.length - 1).fill(0)
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) c[i + j] += a[i] * b[j]
  return c
}
const square = (p: Poly) => product(p, p)
const project = (v: Curve, n: Vec3) => sum(sum(sum([], v[0], n[0]), v[1], n[1]), v[2], n[2])
const inner = (a: Curve, b: Curve) =>
  sum(sum(product(a[0], b[0]), product(a[1], b[1])), product(a[2], b[2]))
function at(p: Poly, u: number) {
  let value = p[p.length - 1]
  for (let i = p.length - 2; i >= 0; i--) value = value * u + p[i]
  return value
}

/** Split at roots and extrema. Each resulting interval is monotone with
 * constant sign. Keep even a near-tangent extremum as a split so roundoff
 * at a single midpoint cannot qualify a whole visit. */
function splits(p: Poly): number[] {
  let n = p.length - 1
  while (n > 0 && p[n] === 0) n--
  if (!n) return []
  if (n === 1) {
    const u = -p[0] / p[1]
    return u > 0 && u < 1 ? [u] : []
  }
  const turns = splits(p.slice(1, n + 1).map((c, i) => c * (i + 1)))
  const result: number[] = []
  let a = 0
  for (const b of [...turns, 1]) {
    const left = at(p, a),
      right = at(p, b)
    if (left * right < 0) {
      let lo = a,
        hi = b
      for (let i = 0; i < 50; i++) {
        const mid = (lo + hi) / 2
        if (at(p, mid) * left > 0) lo = mid
        else hi = mid
      }
      result.push((lo + hi) / 2)
    }
    if (b < 1) result.push(b)
    a = b
  }
  return result
}

function spin(a: Quat, b: Quat) {
  // |(1-u)a + ub|², choosing the same hemisphere as blend.
  const k = Math.max(0, 2 - 2 * Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))
  const weight = k === 0 ? [1] : [1, -k, k]
  function axis(n: Vec3): Curve {
    const start = rotate(a, n),
      end = rotate(b, n)
    if (start.every((v, i) => v === end[i]) && k === 0) return [[start[0]], [start[1]], [start[2]]]
    // Rotation is quadratic in the quaternion. Its numerator is fixed
    // exactly by its values at the start, middle and end of the tick.
    const mid = rotate(blend(a, b, 0.5), n)
    function component(i: number): Poly {
      const c = 2 * (start[i] + end[i] - 2 * mid[i] * (1 - k / 4))
      return [start[i], end[i] - start[i] - c, c]
    }
    return [component(0), component(1), component(2)]
  }
  return { weight, axis }
}

type Sweep = { point: Curve; weight: Poly; alignment: Poly[] }
function sweep(a: Pose, b: Pose, from?: Pose, to?: Pose, alignment?: Alignment): Sweep {
  const start = from ? add(a.position, from.position, -1) : a.position
  const end = to ? add(b.position, to.position, -1) : b.position
  const line = (i: number) => [start[i], end[i] - start[i]]
  const path: Curve = [line(0), line(1), line(2)]
  const frame = spin(from?.rotation ?? identity, to?.rotation ?? identity)
  const local = (i: number) => inner(path, frame.axis(axes[i]))
  const point: Curve = from ? [local(0), local(1), local(2)] : path
  const limits: Poly[] = []
  if (alignment) {
    const piece = spin(a.rotation, b.rotation)
    const cosine = inner(piece.axis(alignment.axis), frame.axis(alignment.target))
    const scale = product(frame.weight, piece.weight)
    const threshold = cos(alignment.maxAngle)
    limits.push(sum(cosine, scale, -threshold))
    if (alignment.bidirectional) limits.push(sum(sum([], cosine, -1), scale, -threshold))
  }
  return { point, weight: frame.weight, alignment: limits }
}
const aligned = (s: Sweep, u: number) =>
  !s.alignment.length || s.alignment.some((p) => at(p, u) >= -1e-12)
const distance = (s: Sweep, origin: Vec3, axis: Vec3) =>
  sum(project(s.point, axis), s.weight, -dot(origin, axis))

// The plane belongs to the downstream half-space. Arriving exactly on it
// counts once, starting on it and moving away does not.
function crossings(p: Poly, hit: (u: number, forward: boolean) => void) {
  let before = p[0] < -1e-12
  const end = at(p, 1) < -1e-12
  if (p.length <= 2) {
    if (before !== end) hit(Math.min(1, Math.max(0, -p[0] / p[1])), before)
    return
  }
  let left = 0
  for (const right of [...splits(p), 1]) {
    const side = at(p, (left + right) / 2) < -1e-12
    if (side !== before) hit(left, before)
    before = side
    left = right
  }
  if (before !== end) hit(1, before)
}

/** Signed distance from a projected centre to the nearest edge, positive
 * inside. The offset is the centre minus gate.at, in the gate's frame. */
export function apertureClearance(gate: Aperture, offset: Vec3): number {
  if ('radius' in gate) return gate.radius - length(...cross(gate.normal, offset))
  return Math.min(
    gate.half[0] - Math.abs(dot(offset, gate.across)),
    gate.half[1] - Math.abs(dot(offset, cross(gate.normal, gate.across))),
  )
}

function clears(gate: Aperture, radius: number, s: Sweep, u: number) {
  const w = at(s.weight, u)
  const [x, y, z] = s.point
  const d = add([at(x, u) / w, at(y, u) / w, at(z, u) / w], gate.at, -1)
  return apertureClearance(gate, d) + 1e-12 >= radius
}

/** State is the number of gates passed. All gates passed means latched. */
function passage(
  sensor: ScoringSensor & { type: 'passage' },
  pieceRadius: number,
  s: Sweep,
  next: number,
  report: (u: number) => void,
) {
  const { gates, rearm = pieceRadius } = sensor
  const hits: { u: number; gate: number; forward: boolean }[] = []
  gates.forEach(({ at, normal }, gate) => {
    const plane = distance(s, at, normal)
    crossings(plane, (u, forward) => hits.push({ u, gate, forward }))
    // A rebound close to the beam belongs to the same shot. Sweep the
    // upstream boundary too, in case a turning fixture comes back this tick.
    if (!gate && rearm > 0)
      crossings(sum(sum([], plane, -1), s.weight, -rearm), (u, forward) => {
        if (forward) hits.push({ u, gate: -1, forward })
      })
  })
  hits.sort((a, b) => a.u - b.u || a.gate - b.gate)
  let last = -1
  for (const { u, gate, forward } of hits) {
    if (next === gates.length) {
      if (gate === -1 || (!rearm && gate === 0 && !forward)) next = 0
      continue
    }
    if (gate === -1) continue
    if (!forward) {
      if (gate < next) next = 0
      continue
    }
    if (gate !== next || u <= last || !aligned(s, u) || !clears(gates[gate], pieceRadius, s, u)) {
      next = 0
      continue
    }
    last = u
    if (++next === gates.length) report(u)
  }
  return next
}

/** Nonnegative inside each face, after eroding by the piece radius. */
function boundaries(
  s: Sweep,
  { at = [0, 0, 0], rotation = identity, shape }: Volume,
  radius: number,
) {
  const limits: Poly[] = []
  const axis = (i: number) => distance(s, at, rotate(rotation, axes[i]))
  function slab(d: Poly, half: number) {
    const extent = sum([], s.weight, half - radius)
    limits.push(sum(extent, d), sum(extent, d, -1))
  }
  if (shape.type === 'box') {
    shape.half.forEach((half, i) => slab(axis(i), half))
  } else {
    const radial = sum(square(axis(0)), square(axis(2)))
    const squared = shape.type === 'ball' ? sum(radial, square(axis(1))) : radial
    limits.push(sum(square(sum([], s.weight, shape.radius - radius)), squared, -1))
    if (shape.type === 'cylinder') slab(axis(1), shape.halfHeight)
  }
  return limits
}

function inside(s: Sweep, limits: Poly[], u: number) {
  return aligned(s, u) && limits.every((p) => at(p, u) >= -1e-12)
}

/** Keep the start time of the current uninterrupted visit. A piece can
 * enter, qualify and leave all in one tick, or lose alignment mid-visit. */
function occupancy(
  { volume, dwell = 0 }: ScoringSensor & { type: 'occupancy' },
  pieceRadius: number,
  s: Sweep,
  since: number | undefined,
  start: number,
  end: number,
  report: (time: number) => void,
) {
  const limits = boundaries(s, volume, pieceRadius)
  const cuts = [...limits, ...s.alignment].flatMap(splits).sort((a, b) => a - b)
  let qualified = since !== undefined && since + dwell <= start + 1e-12
  function visit(valid: boolean, from: number, to: number) {
    if (!valid) {
      since = undefined
      qualified = false
      return
    }
    since ??= from
    if (!qualified && since + dwell <= to + 1e-12) {
      report(Math.min(to, since + dwell))
      qualified = true
    }
  }
  let left = 0
  for (const right of [...cuts, 1]) {
    if (right > left)
      visit(
        inside(s, limits, (left + right) / 2),
        start + (end - start) * left,
        start + (end - start) * right,
      )
    left = right
  }
  visit(inside(s, limits, 1), end, end)
  return since
}

type Body = Pick<PieceState, 'id' | 'kind' | 'position' | 'rotation' | 'holder' | 'gate'>
export type SensorSample = {
  time: number
  pieces: readonly Body[]
  pieceSpec?(id: number): PieceSpec
  fixturePose?(id: string): Pose | undefined
  contacts?(id: number): readonly Pick<Contact, 'other' | 'force'>[]
  robots?: readonly {
    readonly gripping: readonly { piece: number; rollers: readonly number[] }[]
  }[]
  touching?(id: number): readonly Party[]
}
export type SavedScoringSensors = {
  definitions: string
  time?: number
  pieces: Map<number, Pose & { kind: string; radius?: number }>
  fixtures: Map<string, Pose>
  /** By sensor, then by piece. Gate count or start of uninterrupted occupancy. */
  progress: Map<number, number>[]
}

// Resolve each candidate or neighbour at most once for this sensor and tick.
// Only the candidate needs to fit the volume. Never follow a second piece link.
function contactTest(
  world: SensorSample,
  pieces: SavedScoringSensors['pieces'],
  rule: OccupancyContact,
) {
  if (typeof world.contacts !== 'function') throw new Error('contact needs world.contacts(id)')
  // RigidWorld reports roller loads separately from surface contacts. A
  // simpler adapter can conservatively exclude nearby robots via touching.
  let pressed: Set<number> | undefined
  if (rule.clear && world.robots) {
    pressed = new Set()
    for (const robot of world.robots)
      for (const { piece, rollers } of robot.gripping)
        if (rollers.some((load) => load > 0)) pressed.add(piece)
  } else if (rule.clear && typeof world.touching !== 'function')
    throw new Error('contact.clear needs world.robots or world.touching(id)')
  const fixtures = new Set(rule.fixtures)
  const cache = new Map<number, { direct: boolean; robot: boolean; neighbours: number[] }>()
  function loads(piece: number) {
    let found = cache.get(piece)
    if (found) return found
    found = { direct: false, robot: false, neighbours: [] }
    for (const { other, force } of world.contacts!(piece)) {
      if (!(force > 0)) continue
      if (other.type === 'fixture' && fixtures.has(other.id)) found.direct = true
      if (other.type === 'robot') found.robot = true
      if (rule.viaPiece && other.type === 'piece') found.neighbours.push(other.id)
    }
    cache.set(piece, found)
    return found
  }
  return (piece: number, kind: string) => {
    const { direct, robot, neighbours } = loads(piece)
    if (!direct && !neighbours.some((id) => pieces.get(id)?.kind === kind && loads(id).direct))
      return false
    if (!rule.clear) return true
    if (robot) return false
    return pressed ? !pressed.has(piece) : !world.touching!(piece).some((p) => p.type === 'robot')
  }
}

function ballRadius(spec: PieceSpec, id: number) {
  const [part] = spec.body
  if (
    spec.body.length !== 1 ||
    part.shape.type !== 'ball' ||
    part.at?.some(Boolean) ||
    !Number.isFinite(part.shape.radius) ||
    part.shape.radius <= 0
  )
    throw new Error(
      `pieceRadius 'body' needs a single ball centred at the piece origin (piece ${id})`,
    )
  return part.shape.radius
}
function snapshot(pose: Pose): Pose {
  const { position, rotation } = poseOf(pose)
  return { position, rotation: normalize(rotation) }
}
function direction(v: Vec3): Vec3 {
  const scale = 1 / length(...v)
  return [v[0] * scale, v[1] * scale, v[2] * scale]
}
function unchanged(a: Pose | undefined, b: Pose | undefined) {
  return (
    a === b ||
    !!(
      a &&
      b &&
      a.position.every((v, i) => v === b.position[i]) &&
      a.rotation.every((v, i) => v === b.rotation[i])
    )
  )
}

// Most loose pieces are far from a particular target. Reject only if the
// entire relative segment misses one slab of its enclosing box. The centre
// of an offset target can arc away from its chord. Its end-to-end rotation
// displacement bounds that deviation on the short arc (at most half a turn).
function reach(sensor: ScoringSensor, from?: Pose, to?: Pose) {
  const first = sensor.type === 'passage' ? sensor.gates[0] : sensor.volume
  const at = first.at ?? [0, 0, 0]
  const shape = 'shape' in first ? first.shape : first
  let radius =
    'half' in shape
      ? Math.sqrt(shape.half.reduce((n, v) => n + v * v, 0))
      : 'halfHeight' in shape
        ? Math.sqrt(shape.radius ** 2 + shape.halfHeight ** 2)
        : shape.radius
  let start = at,
    end = at
  if (to) {
    from ??= to
    const a = rotate(from.rotation, at),
      b = rotate(to.rotation, at)
    radius += length(...add(a, b, -1))
    start = add(from.position, a)
    end = add(to.position, b)
  }
  radius += 1e-10
  return (a: Vec3, b: Vec3) => {
    for (let i = 0; i < 3; i++) {
      const left = a[i] - start[i],
        right = b[i] - end[i]
      if ((left > radius && right > radius) || (left < -radius && right < -radius)) return false
    }
    return true
  }
}

/** One instance per match. Sample once at setup and after every physics tick.
 * A RigidWorld supplies the entire first argument. */
export class ScoringSensors {
  private readonly sensors: ScoringSensor[]
  private state: SavedScoringSensors

  constructor(sensors: readonly ScoringSensor[]) {
    this.sensors = readScoringSensors(sensors)
    for (const sensor of this.sensors) {
      // Remove rounding error from measured unit vectors without changing
      // the definitions that will be saved back to the field package.
      if (sensor.alignment) {
        sensor.alignment.axis = direction(sensor.alignment.axis)
        sensor.alignment.target = direction(sensor.alignment.target)
      }
      if (sensor.type === 'occupancy') {
        if (sensor.volume.rotation) sensor.volume.rotation = normalize(sensor.volume.rotation)
      } else {
        for (const gate of sensor.gates) {
          gate.normal = direction(gate.normal)
          if ('across' in gate)
            gate.across = direction(add(gate.across, gate.normal, -dot(gate.normal, gate.across)))
        }
      }
    }
    this.state = this.empty()
  }
  private empty(): SavedScoringSensors {
    return {
      definitions: JSON.stringify(this.sensors),
      pieces: new Map(),
      fixtures: new Map(),
      progress: this.sensors.map(() => new Map()),
    }
  }

  sample(world: SensorSample, fixtures: Readonly<Record<string, Pose>> = {}): SensorEvent[] {
    const { time, pieces } = world
    const before = this.state
    if (!Number.isFinite(time) || time < (before.time ?? 0))
      throw new RangeError('Sensor samples need finite, nondecreasing simulation time')
    const now: SavedScoringSensors = {
      definitions: before.definitions,
      time,
      pieces: new Map(),
      fixtures: new Map(),
      progress: this.sensors.map(() => new Map()),
    }
    for (const { fixture, pieceRadius } of this.sensors) {
      if (pieceRadius === 'body' && typeof world.pieceSpec !== 'function')
        throw new Error("pieceRadius 'body' needs world.pieceSpec(id)")
      if (fixture === undefined || now.fixtures.has(fixture)) continue
      const pose = Object.hasOwn(fixtures, fixture)
        ? fixtures[fixture]
        : world.fixturePose?.(fixture)
      if (!pose) throw new Error(`Missing sensor fixture pose ${fixture}`)
      now.fixtures.set(fixture, snapshot(pose))
    }
    const seen = new Set<number>()
    for (const piece of pieces) {
      const { id, kind, holder, gate } = piece
      if (!Number.isSafeInteger(id) || id < 0 || seen.has(id))
        throw new Error(`Invalid or duplicate piece id ${id}`)
      seen.add(id)
      // No segment can bridge a grip, feeder, despawn or kind change.
      if (holder === undefined && gate === undefined)
        now.pieces.set(id, { ...snapshot(piece), kind })
    }
    const events: SensorEvent[] = []
    this.sensors.forEach((sensor, index) => {
      const { id, type, fixture, accepts, alignment } = sensor
      const from = fixture ? before.fixtures.get(fixture) : undefined
      const to = fixture ? now.fixtures.get(fixture) : undefined
      const fixed = unchanged(from, to)
      const contact =
        sensor.type === 'occupancy' && sensor.contact
          ? contactTest(world, now.pieces, sensor.contact)
          : undefined
      const near = reach(sensor, contact ? to : from, to)
      const room = sensor.type === 'occupancy' ? capacity(sensor.volume.shape) : Infinity
      for (const [piece, b] of now.pieces) {
        if (accepts && !accepts.includes(b.kind)) continue
        const radius =
          sensor.pieceRadius === 'body'
            ? (b.radius ??= ballRadius(world.pieceSpec!(piece), piece))
            : (sensor.pieceRadius ?? 0)
        if (radius > room) continue
        const old = before.pieces.get(piece)
        const same = fixed && unchanged(old, b)
        // Opening a feeder between steps can seed a new sample at this
        // same time. Never sweep a zero-time placement across the field.
        const tracked =
          old?.kind === b.kind &&
          (before.time !== time || same) &&
          (sensor.pieceRadius !== 'body' || old.radius === radius)
        const previous = tracked ? before.progress[index].get(piece) : undefined
        if (type === 'passage' && !tracked) continue
        if (sensor.type === 'occupancy' && contact) {
          // Loads can change at a fixed pose and are known only at sample
          // times. Never interpolate a capture, loss or dwell completion.
          if (!near(b.position, b.position) || !contact(piece, b.kind)) continue
          if (previous === undefined || !same) {
            const pose = sweep(b, b, to, to, alignment)
            if (!inside(pose, boundaries(pose, sensor.volume, radius), 1)) continue
          }
          const since = previous ?? time
          now.progress[index].set(piece, since)
          const due = since + (sensor.dwell ?? 0)
          if (due <= time + 1e-12 && (previous === undefined || due > before.time! + 1e-12))
            events.push({ sensor: id, type, piece, kind: b.kind, time, position: [...b.position] })
          continue
        }
        const a = tracked ? old : b
        const start = tracked ? before.time! : time
        if (previous === undefined && (!near(a.position, b.position) || (same && tracked))) continue
        const report = (when: number) => {
          const u = time === start ? 1 : (when - start) / (time - start)
          events.push({
            sensor: id,
            type,
            piece,
            kind: b.kind,
            time: when,
            position: mix(a.position, b.position, u),
          })
        }
        if (tracked && same && previous !== undefined) {
          now.progress[index].set(piece, previous)
          if (sensor.type === 'occupancy') {
            const due = previous + (sensor.dwell ?? 0)
            if (due > start + 1e-12 && due <= time + 1e-12) report(Math.min(due, time))
          }
          continue
        }
        const path = sweep(a, b, tracked ? from : to, to, alignment)
        if (sensor.type === 'passage') {
          const next = passage(sensor, radius, path, previous ?? 0, (u) =>
            report(start + (time - start) * u),
          )
          if (next) now.progress[index].set(piece, next)
        } else {
          const since = occupancy(sensor, radius, path, previous, start, time, report)
          if (since !== undefined) now.progress[index].set(piece, since)
        }
      }
    })
    this.state = now
    return events.sort((a, b) => a.time - b.time || a.piece - b.piece)
  }

  /** Qualified occupants now, oldest first. Reading never emits events. */
  occupants(id: string): number[] {
    const index = this.sensors.findIndex((s) => s.id === id)
    const sensor = this.sensors[index]
    if (sensor?.type !== 'occupancy') throw new Error(`Unknown occupancy sensor ${id}`)
    const { time = 0, progress } = this.state
    return Array.from(progress[index])
      .filter(([, since]) => since + (sensor.dwell ?? 0) <= time + 1e-12)
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .map(([piece]) => piece)
  }

  /** Discard a teleported piece's history or restart the entire match clock. */
  reset(piece?: number) {
    if (piece === undefined) this.state = this.empty()
    else {
      this.state.pieces.delete(piece)
      for (const progress of this.state.progress) progress.delete(piece)
    }
  }
  save(): SavedScoringSensors {
    return structuredClone(this.state)
  }
  restore(saved: SavedScoringSensors) {
    if (saved.definitions !== this.state.definitions)
      throw new Error('Scoring sensor definitions changed')
    this.state = structuredClone(saved)
  }
}
