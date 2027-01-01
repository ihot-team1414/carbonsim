// A field file contains only portable data. Drive geometry, fallback carpet
// and runtime callbacks are derived afresh, never written into a recording.
import { surfaces, type MaterialId } from '../materials'
import type { Base, BumperShape, Field as Walls } from '../physics'
import { stop } from '../physics/drive'
import { FieldContacts } from '../physics/field'
import { readFieldJoints, type FieldJoint } from '../physics/rigid/articulation'
import { checkField } from '../physics/rigid/definitions'
import {
  atan2,
  compose,
  conjugate,
  hypot,
  identity,
  rotate,
  type Pose,
  type Vec3,
} from '../physics/rigid/math'
import { field as distanceTo, type Shape, type Solid } from '../physics/rigid/shapes'
import { support } from '../physics/rigid/support'
import { readTerrain, terrainFixtures, type TerrainPanel } from '../physics/rigid/terrain'
import type { FieldRoller, Fixture, Region } from '../physics/rigid/types'
import { Reader } from '../robot/reader'
import { readRollerDrives } from '../robot/transmission'
import { readScoringSensors, type ScoringSensor } from './sensors'

export type FieldMesh = {
  positions: number[]
  indices: number[]
  groups: { start: number; count: number; surface: MaterialId; fixture?: string }[]
}

export type FieldPackage = {
  version: 1
  name: string
  bounds: Walls['bounds']
  fixtures: Fixture[]
  mesh?: FieldMesh
  spots?: Record<string, Base>
  /** When supplied, replaces the inferred bumper obstacles. */
  walls?: Omit<Walls, 'bounds'>
  regions?: Region[]
  sensors?: ScoringSensor[]
  terrain?: TerrainPanel[]
  joints?: FieldJoint[]
}

type Data = Record<string, unknown>

// Use the robot file reader's plain-object and finite tuple checks. Stop on
// the first bad entry, including in a large list of CAD coordinates.
class FieldReader extends Reader {
  override say(problem: string): never {
    throw new Error('Invalid field package. ' + problem)
  }
  override text(value: unknown, path: string) {
    const text = super.text(value, path)
    if (text.length > 256) this.say(`${path} exceeds 256 characters`)
    return text
  }
  fields(value: unknown, path: string, keys: string[]) {
    const data = this.object(value, path)
    for (const key of Object.keys(data))
      if (!keys.includes(key)) this.say(`${path}.${key} is not a supported field`)
    return data
  }
  flag(value: unknown, path: string) {
    if (typeof value !== 'boolean') this.say(`${path} must be true or false`)
    return value
  }
  material(value: unknown, path: string) {
    if (typeof value !== 'string' || !Object.hasOwn(surfaces, value))
      this.say(`${path} must name a material in the catalog`)
    return value as MaterialId
  }
}
const read = new FieldReader(true)

function shape(value: unknown, path: string): Shape {
  const s = read.object(value, path)
  const dimension = (key: string) => read.number(s[key], `${path}.${key}`, 0, 100)
  // A whole field may be wider than the robot reader's 10 m box limit.
  // checkField below checks each solid's dimensions and hull volume.
  const type = s.type
  let result: Shape
  switch (type) {
    case 'box':
      result = { type, half: read.vector(s.half, path + '.half', 0, 100) }
      if (s.round !== undefined) result.round = dimension('round')
      break
    case 'ball':
      result = { type, radius: dimension('radius') }
      break
    case 'cylinder':
    case 'capsule':
      result = { type, radius: dimension('radius'), halfHeight: dimension('halfHeight') }
      break
    case 'taper':
      result = {
        type,
        bottom: dimension('bottom'),
        top: dimension('top'),
        halfHeight: dimension('halfHeight'),
      }
      break
    case 'torus':
      result = { type, radius: dimension('radius'), tube: dimension('tube') }
      break
    case 'hull':
      result = {
        type,
        points: read.list(s.points, path + '.points', 64, (v, p) => read.vector(v, p, -100, 100)),
      }
      break
    default:
      return read.say(`${path}.type must be box, ball, cylinder, capsule, taper, torus or hull`)
  }
  read.fields(s, path, Object.keys(result))
  return result
}

function pose(data: Data, path: string) {
  return {
    ...(data.at !== undefined && { at: read.vector(data.at, path + '.at', -100, 100) }),
    ...(data.rotation !== undefined && {
      rotation: read.rotation(data.rotation, path + '.rotation'),
    }),
  }
}

function solid(data: Data, path: string): Solid {
  return { ...pose(data, path), shape: shape(data.shape, path + '.shape') }
}

function fixtures(value: unknown) {
  let remaining = 8192
  let shafts = 256
  let wheels = 1024
  function roller(v: unknown, path: string): FieldRoller {
    if (--shafts < 0) read.say('fixtures exceed the limit of 256 shafts')
    const s = read.fields(v, path, [
      'id',
      'at',
      'axis',
      'radius',
      'width',
      'wheels',
      'speed',
      'pull',
      'friction',
      'stiffness',
      'duty',
      'surface',
      'crown',
      'treads',
    ])
    return {
      id: read.name(s.id, path + '.id'),
      at: read.vector(s.at, path + '.at'),
      axis: read.vector(s.axis, path + '.axis'),
      radius: read.number(s.radius, path + '.radius', 0.002, 0.5),
      width: read.number(s.width, path + '.width', 0.0001, 5),
      ...(s.crown !== undefined && { crown: read.number(s.crown, path + '.crown', 0, 0.5) }),
      ...(s.treads !== undefined && {
        treads: read.list(s.treads, path + '.treads', 64, (value, key) => {
          const t = read.fields(value, key, [
            'radius',
            'width',
            'crown',
            'surface',
            'stiffness',
            'friction',
            'tractionAngle',
          ])
          return {
            radius: read.number(t.radius, key + '.radius', 0.002, 0.5),
            width: read.number(t.width, key + '.width', 0.0001, 5),
            ...(t.crown !== undefined && { crown: read.number(t.crown, key + '.crown', 0, 0.5) }),
            ...(t.surface !== undefined && { surface: read.material(t.surface, key + '.surface') }),
            ...(t.stiffness !== undefined && {
              stiffness: read.number(t.stiffness, key + '.stiffness', 1, 1e6),
            }),
            ...(t.friction !== undefined && {
              friction: read.number(t.friction, key + '.friction', 0, 5),
            }),
            ...(t.tractionAngle !== undefined && {
              tractionAngle: read.number(
                t.tractionAngle,
                key + '.tractionAngle',
                -Math.PI / 2,
                Math.PI / 2,
              ),
            }),
          }
        }),
      }),
      wheels: read.list(s.wheels, path + '.wheels', 64, (w, p) => {
        if (--wheels < 0) read.say('fixtures exceed the limit of 1024 wheels')
        return read.number(w, p, -5, 5)
      }),
      speed: read.number(s.speed, path + '.speed', 1e-6, 60),
      ...(s.pull !== undefined && { pull: read.number(s.pull, path + '.pull', 1e-6, 1e6) }),
      friction: read.number(s.friction, path + '.friction', 0, 5),
      stiffness: read.number(s.stiffness, path + '.stiffness', 1, 1e6),
      ...(s.duty !== undefined && { duty: read.number(s.duty, path + '.duty', -1, 1) }),
      ...(s.surface !== undefined && { surface: read.material(s.surface, path + '.surface') }),
    }
  }
  return read.list(value, 'fixtures', 4096, (v, path): Fixture => {
    const f = read.fields(v, path, [
      'id',
      'at',
      'rotation',
      'moving',
      'parts',
      'rollers',
      'rollerDrives',
    ])
    if (f.rollerDrives !== undefined && !Array.isArray(f.rollers))
      read.say(path + '.rollerDrives requires rollers')
    return {
      id: read.name(f.id, path + '.id'),
      ...pose(f, path),
      ...(f.moving !== undefined && { moving: read.flag(f.moving, path + '.moving') }),
      ...(f.rollers !== undefined && {
        rollers: read.list(f.rollers, path + '.rollers', 64, roller),
      }),
      ...(f.rollerDrives !== undefined && {
        rollerDrives: readRollerDrives(read, f.rollerDrives, path + '.rollerDrives'),
      }),
      parts: read.list(f.parts, path + '.parts', 8192, (part, key) => {
        if (--remaining < 0) read.say('fixtures exceed the limit of 8192 total solids')
        const p = read.fields(part, key, ['at', 'rotation', 'shape', 'pin', 'surface', 'coreOf'])
        return {
          ...solid(p, key),
          ...(p.pin !== undefined && { pin: read.flag(p.pin, key + '.pin') }),
          ...(p.coreOf !== undefined && { coreOf: read.name(p.coreOf, key + '.coreOf') }),
          ...(p.surface !== undefined && { surface: read.material(p.surface, key + '.surface') }),
        }
      }),
    }
  })
}

function region(value: unknown, path: string): Region {
  const r = read.fields(value, path, ['id', 'volume', 'clear', 'dwell', 'upright', 'accepts'])
  const volume = read.fields(r.volume, path + '.volume', ['at', 'rotation', 'shape'])
  const result: Region = {
    id: read.name(r.id, path + '.id'),
    volume: solid(volume, path + '.volume'),
  }
  if (r.clear !== undefined) result.clear = read.flag(r.clear, path + '.clear')
  if (r.dwell !== undefined) result.dwell = read.number(r.dwell, path + '.dwell', 0)
  if (r.upright !== undefined) result.upright = read.number(r.upright, path + '.upright', -1, 1)
  if (r.accepts !== undefined)
    result.accepts = read.list(r.accepts, path + '.accepts', 200, (v, key) => read.name(v, key))
  return result
}

function mesh(value: unknown, fixtures: Fixture[]): FieldMesh {
  const m = read.fields(value, 'mesh', ['positions', 'indices', 'groups'])
  // Avoid building an error path string per element in the common case.
  function triples(data: unknown, path: string, valid: (n: number) => boolean): number[] {
    if (!Array.isArray(data) || !data.length || data.length > 3_000_000 || data.length % 3)
      return read.say(`${path} needs 1 to 1000000 triples`)
    const values = new Array<number>(data.length)
    for (let i = 0; i < data.length; i++) {
      const n = data[i]
      if (typeof n !== 'number' || !valid(n)) read.say(`${path}[${i}] is out of range`)
      values[i] = n
    }
    return values
  }
  const positions = triples(m.positions, 'mesh.positions', (n) => Math.abs(n) <= 100)
  const indices = triples(
    m.indices,
    'mesh.indices',
    (n) => Number.isInteger(n) && n >= 0 && n < positions.length / 3,
  )
  // Tessellation may leave a collapsed face at a pole. A whole group of
  // them would let a moving fixture pass validation with no visible mesh.
  function hasFace(start: number, end: number) {
    const at = (i: number) => Math.fround(positions[i])
    for (let i = start; i < end; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3
      const ux = at(b) - at(a),
        uy = at(b + 1) - at(a + 1),
        uz = at(b + 2) - at(a + 2)
      const vx = at(c) - at(a),
        vy = at(c + 1) - at(a + 1),
        vz = at(c + 2) - at(a + 2)
      if (uy * vz !== uz * vy || uz * vx !== ux * vz || ux * vy !== uy * vx) return true
    }
    return false
  }
  const ids = new Set(fixtures.map((f) => f.id))
  let end = 0
  const groups = read.list(m.groups, 'mesh.groups', 4096, (v, path) => {
    const g = read.fields(v, path, ['start', 'count', 'surface', 'fixture'])
    if (g.start !== end) read.say(`${path}.start must be ${end} to cover each triangle once`)
    const start = end
    const count = read.number(g.count, path + '.count', 3, indices.length - start)
    if (count % 3) read.say(`${path}.count must be a multiple of 3`)
    end += count
    if (!hasFace(start, end)) read.say(`${path} needs a triangle with nonzero area`)
    const group: FieldMesh['groups'][number] = {
      start,
      count,
      surface: read.material(g.surface, path + '.surface'),
    }
    if (g.fixture !== undefined) {
      group.fixture = read.name(g.fixture, path + '.fixture')
      if (!ids.has(group.fixture))
        read.say(`${path}.fixture names unknown fixture ${group.fixture}`)
    }
    return group
  })
  if (end !== indices.length) read.say('mesh.groups must cover all mesh.indices')
  return { positions, indices, groups }
}

function four(value: unknown, path: string): Walls['bounds'] {
  const [a, b, c, d] = read.list(value, path, 4, (n, key) => read.number(n, key, -100, 100))
  if (d === undefined) read.say(`${path} needs four numbers`)
  return [a, b, c, d]
}

function rectangle(value: unknown, path: string) {
  const box = four(value, path)
  if (box[0] >= box[1] || box[2] >= box[3])
    read.say(`${path} needs [minX, maxX, minZ, maxZ] with positive spans`)
  return box
}

function base(v: Data, path: string): Base {
  return {
    x: read.number(v.x, path + '.x', -100, 100),
    z: read.number(v.z, path + '.z', -100, 100),
    yaw: read.number(v.yaw, path + '.yaw', -100, 100),
  }
}

function driveWalls(value: unknown) {
  const w = read.fields(value, 'walls', ['obstacles', 'segments', 'oriented'])
  const result: Omit<Walls, 'bounds'> = {}
  if (w.obstacles !== undefined)
    result.obstacles = read.list(w.obstacles, 'walls.obstacles', 4096, rectangle)
  if (w.segments !== undefined)
    result.segments = read.list(w.segments, 'walls.segments', 4096, (v, path) => {
      const segment = four(v, path)
      if (segment[0] === segment[2] && segment[1] === segment[3])
        read.say(`${path} needs two distinct endpoints`)
      return segment
    })
  if (w.oriented !== undefined)
    result.oriented = read.list(w.oriented, 'walls.oriented', 4096, (v, path) => {
      const o = read.fields(v, path, ['x', 'z', 'yaw', 'half', 'halfLength'])
      return {
        ...base(o, path),
        half: read.number(o.half, path + '.half', 1e-6, 100),
        ...(o.halfLength !== undefined && {
          halfLength: read.number(o.halfLength, path + '.halfLength', 1e-6, 100),
        }),
      }
    })
  return result
}

/** Validate untrusted JSON before constructing physics or uploading a mesh. */
export function readFieldPackage(value: unknown): FieldPackage {
  const f = read.fields(value, 'field', [
    'version',
    'name',
    'bounds',
    'fixtures',
    'mesh',
    'spots',
    'walls',
    'regions',
    'terrain',
    'sensors',
    'joints',
  ])
  if (f.version !== 1) read.say('version must be 1')
  const bounds = rectangle(f.bounds, 'bounds')
  const [x0, x1, z0, z1] = bounds
  if (bounds.some((n) => Math.abs(n) > 40) || x1 - x0 < 1 || z1 - z0 < 1)
    read.say('bounds must fit within ±40 m and span at least 1 m on both axes')
  const pkg: FieldPackage = {
    version: 1,
    name: read.text(f.name, 'name'),
    bounds,
    fixtures: fixtures(f.fixtures),
  }
  if (f.walls !== undefined) pkg.walls = driveWalls(f.walls)
  if (f.spots !== undefined)
    pkg.spots = read.record(f.spots, 'spots', (v, path) => {
      const spot = base(read.fields(v, path, ['x', 'z', 'yaw']), path)
      if (spot.x < x0 || spot.x > x1 || spot.z < z0 || spot.z > z1)
        read.say(`${path} is outside bounds`)
      return spot
    })
  if (f.regions !== undefined) pkg.regions = read.list(f.regions, 'regions', 128, region)
  const [problem] = checkField({ fixtures: pkg.fixtures, regions: pkg.regions, surfaces })
  if (problem) read.say(problem)
  const ids = new Set(pkg.fixtures.map((fixture) => fixture.id))
  if (f.terrain !== undefined) {
    pkg.terrain = readTerrain(f.terrain)
    for (const [i, panel] of pkg.terrain.entries()) {
      if (ids.has(panel.id)) read.say(`terrain[${i}].id duplicates fixture ${panel.id}`)
      ids.add(panel.id)
      if (panel.surface !== undefined) read.material(panel.surface, `terrain[${i}].surface`)
    }
  }
  if (f.sensors !== undefined) {
    pkg.sensors = readScoringSensors(f.sensors)
    const carpet = missingCarpet(pkg)
    if (carpet) ids.add(carpet.id)
    for (const [i, sensor] of pkg.sensors.entries()) {
      if (pkg.regions?.some((region) => region.id === sensor.id))
        read.say(`sensors[${i}].id duplicates region ${sensor.id}`)
      if (sensor.fixture !== undefined && !ids.has(sensor.fixture))
        read.say(`sensors[${i}].fixture names unknown fixture ${sensor.fixture}`)
      if (sensor.type === 'occupancy' && sensor.contact)
        for (const [j, id] of sensor.contact.fixtures.entries())
          if (!ids.has(id))
            read.say(`sensors[${i}].contact.fixtures[${j}] names unknown fixture ${id}`)
    }
  }
  if (f.joints !== undefined) pkg.joints = readFieldJoints(f.joints, pkg.fixtures)
  if (f.mesh !== undefined) {
    pkg.mesh = mesh(f.mesh, pkg.fixtures)
    const represented = new Set(pkg.mesh.groups.map((group) => group.fixture))
    for (const joint of pkg.joints ?? [])
      if (!represented.has(joint.id))
        read.say(`mesh.groups must name fixture ${joint.id} for its moving geometry`)
  }
  return pkg
}

function frame({ at = [0, 0, 0], rotation = identity }: Pick<Solid, 'at' | 'rotation'>): Pose {
  return { position: at, rotation }
}

/** A floor has to support all four corners at Y = 0. An id or a carpet
 * finish on a small platform alone says nothing about the rest of the field. */
function missingCarpet({
  bounds: [x0, x1, z0, z1],
  fixtures,
  terrain,
}: FieldPackage): Fixture | undefined {
  for (const fixture of fixtures) {
    if (fixture.moving) continue
    for (const part of fixture.parts) {
      const { shape } = part
      // The four-corner test only guarantees coverage for a convex solid.
      if (shape.type === 'torus') continue
      const {
        position: [x, y, z],
        rotation,
      } = compose(frame(fixture), frame(part))
      const inverse = conjugate(rotation)
      if (Math.abs(y + support(shape, rotate(inverse, [0, 1, 0]))) > 0.001) continue
      // Avoid building a hull distance function for every small plate in CAD.
      const along = (d: Vec3) => support(shape, rotate(inverse, d))
      if (
        x + along([1, 0, 0]) < x1 - 0.001 ||
        x - along([-1, 0, 0]) > x0 + 0.001 ||
        z + along([0, 0, 1]) < z1 - 0.001 ||
        z - along([0, 0, -1]) > z0 + 0.001
      )
        continue
      const distance = distanceTo(shape)
      const sample = { d: 0, x: 0, y: 0, z: 0, part: 0 }
      const holds = (u: number, v: number) => {
        distance(...rotate(inverse, [u - x, -y, v - z]), sample)
        return sample.d <= 0.001
      }
      if (holds(x0, z0) && holds(x1, z0) && holds(x0, z1) && holds(x1, z1)) return
    }
  }
  const ids = new Set([...fixtures, ...(terrain ?? [])].map((f) => f.id))
  let id = 'carpet'
  for (let i = 2; ids.has(id); i++) id = 'carpet ' + i
  return {
    id,
    parts: [
      {
        at: [(x0 + x1) / 2, -0.05, (z0 + z1) / 2],
        shape: { type: 'box', half: [(x1 - x0) / 2, 0.05, (z1 - z0) / 2] },
        surface: 'carpet',
      },
    ],
  }
}

// STEP can bake an angled guard's rotation into its hull vertices. The
// tightest enclosing rectangle has an edge on the projected convex hull.
function* edges(points: Vec3[]) {
  points.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  for (let side = 0; side < 2; side++) {
    const chain: Vec3[] = []
    for (const p of points) {
      while (chain.length >= 2) {
        const a = chain.at(-2)!,
          b = chain.at(-1)!
        if ((b[0] - a[0]) * (p[2] - a[2]) > (b[2] - a[2]) * (p[0] - a[0])) break
        chain.pop()
      }
      chain.push(p)
    }
    for (let i = 1; i < chain.length; i++)
      yield [chain[i][0] - chain[i - 1][0], 0, chain[i][2] - chain[i - 1][2]] as const
    points.reverse()
  }
}

function obstacle(shape: Shape, { position: [x, y, z], rotation }: Pose, height: number) {
  const inverse = conjugate(rotation)
  const reach = (dx: number, dy: number, dz: number) =>
    support(shape, rotate(inverse, [dx, dy, dz]))
  const bottom = y - reach(0, -1, 0)
  const top = y + reach(0, 1, 0)
  // Same 5-inch bumper at 5 inches above carpet as the rigid chassis.
  // Clear low thresholds, overhead rails and small fittings.
  if (Math.min(top, height) - Math.max(bottom, 0.0635) < 0.02) return

  function rectangle(c: number, s: number) {
    const left = -reach(-c, 0, -s),
      right = reach(c, 0, s)
    const near = -reach(s, 0, -c),
      far = reach(-s, 0, c)
    return {
      x: x + ((right + left) * c - (far + near) * s) / 2,
      z: z + ((right + left) * s + (far + near) * c) / 2,
      halfLength: (right - left) / 2,
      half: (far - near) / 2,
      yaw: atan2(s, c),
    }
  }
  let best = rectangle(1, 0)
  const axes =
    shape.type === 'hull'
      ? edges(shape.points.map((p) => rotate(rotation, p)))
      : [rotate(rotation, [1, 0, 0]), rotate(rotation, [0, 1, 0]), rotate(rotation, [0, 0, 1])]
  for (const [u, , v] of axes) {
    if (Math.abs(u) < 1e-9 || Math.abs(v) < 1e-9) continue
    const n = hypot(u, v)
    const box = rectangle(u / n, v / n)
    if (box.half * box.halfLength < best.half * best.halfLength * (1 - 1e-9)) best = box
  }
  // Keep tall thin stock such as a post or the individual panels of a
  // through tube. A small footprint alone does not imply a small fitting.
  if (Math.max(best.half, best.halfLength) >= 0.025 || top - bottom >= 0.127) return best
}

function inferredWalls(fixtures: Fixture[], forStart = false) {
  const obstacles: Walls['bounds'][] = []
  const oriented: (Base & BumperShape)[] = []
  for (const fixture of fixtures) {
    if (fixture.moving && !forStart) continue
    for (const part of fixture.parts) {
      const box = obstacle(
        part.shape,
        compose(frame(fixture), frame(part)),
        forStart ? 1.2 : 0.1905,
      )
      if (!box) continue
      const { x, z, half, halfLength, yaw } = box
      if (yaw) oriented.push(box)
      else obstacles.push([x - halfLength, x + halfLength, z - half, z + half])
    }
  }
  return { obstacles, oriented }
}

function samples(lo: number, hi: number, preferred: number) {
  if (hi === lo) return [lo]
  return Array.from({ length: 25 }, (_, i) => i / 24)
    .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
    .map((t) => lo + t * (hi - lo))
}

const approaches = [
  [1.5, 0, 0],
  [-1.5, 0, Math.PI],
  [0, 1.5, Math.PI / 2],
  [0, -1.5, -Math.PI / 2],
] as const

function starts(
  walls: Walls,
  spots: FieldPackage['spots'],
  fixtures: Fixture[],
): Record<string, Base> {
  const contacts = new FieldContacts({ ...walls, portableMath: true })
  const half = 0.5
  if (spots && Object.keys(spots).length) {
    for (const [name, spot] of Object.entries(spots))
      if (!contacts.clearExit(spot, spot.x, spot.z, half))
        read.say(`spots.${name} leaves no room for a 1 m square bumper`)
    return spots
  }
  // Prefer room for the largest imported chassis and a piece 1.5 m ahead.
  // Check overhead stock and terrain as well as the actual bumper walls.
  const room = new FieldContacts({
    bounds: walls.bounds,
    ...inferredWalls(fixtures, true),
    portableMath: true,
  })
  const [x0, x1, z0, z1] = walls.bounds
  const xs = samples(x0 + half, x1 - half, 0.25)
  let parked: Base | undefined, approach: Base | undefined, fallback: Base | undefined
  function consider(x: number, z: number) {
    const p = { x, z, yaw: 0 }
    if (!contacts.clearExit(p, x, z, half)) return
    fallback ??= p
    if (!room.clearExit(p, x, z, half)) return
    parked ??= p
    for (const [dx, dz, yaw] of approaches) {
      const facing = { x, z, yaw }
      const clear = (h: number) =>
        contacts.clearExit(facing, x + dx, z + dz, h) && room.clearExit(facing, x + dx, z + dz, h)
      if (clear(1)) return facing
      if (!approach && clear(half)) approach = facing
    }
  }
  for (const z of samples(z0 + half, z1 - half, 0.5))
    for (const x of xs) {
      const best = consider(x, z)
      if (best) return { 'Open carpet': best }
    }
  // A valid lane can be narrower than the grid spacing. Project a few
  // seeds onto the nearest wall faces, then recheck every constraint.
  if (!fallback)
    for (const u of [0.5, 0.25, 0.75])
      for (const v of [0.5, 0.25, 0.75]) {
        const body = { x: x0 + u * (x1 - x0), z: z0 + v * (z1 - z0), yaw: 0, half, ...stop }
        contacts.constrain(body)
        const best = consider(body.x, body.z)
        if (best) return { 'Open carpet': best }
      }
  const start = approach ?? parked ?? fallback
  if (!start)
    return read.say('No clear start found for a 1 m square bumper. Check walls or supply spots.')
  return { 'Open carpet': start }
}

/** Pass the result directly to Trial as experiment.place. Retain .package
 * in the recording so the next run has the original CAD and settings. */
export function compileFieldPackage(pkg: FieldPackage) {
  const { bounds, name, regions, sensors } = pkg
  const [x0, x1, z0, z1] = bounds
  const walls: Walls = { bounds, ...(pkg.walls ?? inferredWalls(pkg.fixtures)) }
  const carpet = missingCarpet(pkg)
  const joints = new Map(pkg.joints?.map((j) => [j.id, j]))
  const fixtures = [
    ...pkg.fixtures.map((f) => {
      const joint = joints.get(f.id)
      return joint ? { ...f, joint } : f
    }),
    ...(carpet ? [carpet] : []),
    ...terrainFixtures(pkg.terrain ?? []),
  ]
  return {
    package: pkg,
    name,
    center: { x: (x0 + x1) / 2, z: (z0 + z1) / 2 },
    physics: { fixtures, surfaces, regions },
    walls,
    spots: starts(walls, pkg.spots, fixtures),
    sensors,
  }
}
