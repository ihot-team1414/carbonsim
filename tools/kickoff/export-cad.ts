// Turn a validated RobotSpec into a dimensioned CAD assembly. Keep kinematics
// here so neither CAD backend needs a second joint solver.
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { Quaternion, Vector3 } from 'three'
import { ConvexHull } from 'three/addons/math/ConvexHull.js'
import {
  solveLinks,
  type Quat,
  type RobotSpec,
  type Roller,
  type ShapeSpec,
  type Vec3,
} from '../../shared/robot'
import { treadShape } from '../../shared/robot/treadGeometry'
import { readRobotFile } from '../robots/config'

type Geometry =
  | { type: 'box'; size: Vec3; round: number }
  | { type: 'cylinder'; diameter: number; length: number }
  | { type: 'ball'; diameter: number }
  | { type: 'hull'; faces: Vec3[][] }
  | { type: 'wire'; points: Vec3[] }
  | { type: 'assembly'; parts: Part[] }
type Part = {
  label: string
  role: 'collider' | 'shell' | 'roller' | 'tread' | 'reference'
  at?: Vec3
  rotation?: Quat
  shape: Geometry
}
type Link = { id: string; parent?: string; parts: Part[] }

// A +90 degree change of basis about X. Apply it to local coordinates too,
// including the vector part of each quaternion (C R C^-1).
const mm = (x: number) => x * 1000
const cadVector = ([x, y, z]: Vec3, scale = 1000): Vec3 => [scale * x, -scale * z, scale * y]
const rotation = ([x, y, z, w]: Quat = [0, 0, 0, 1]): Quat =>
  new Quaternion(x, -z, y, w).normalize().toArray()
const display = (x: number) => Number(x.toFixed(3))
const size = (...dims: number[]) => dims.map(display).join(' x ') + ' mm'
const wire = (label: string, ...points: Vec3[]): Part => ({
  label: 'REF ' + label,
  role: 'reference',
  shape: { type: 'wire', points },
})

function solid(shape: ShapeSpec): { shape: Geometry; description: string } {
  switch (shape.type) {
    case 'box': {
      const [x, y, z] = shape.half
      const dims: Vec3 = [mm(2 * x), mm(2 * z), mm(2 * y)]
      const round = mm(shape.round ?? 0)
      return {
        shape: { type: 'box', size: dims, round },
        description: 'box ' + size(...dims) + (round ? ' R' + display(round) : ''),
      }
    }
    case 'cylinder': {
      const diameter = mm(2 * shape.radius),
        length = mm(2 * shape.halfHeight)
      return {
        shape: { type: 'cylinder', diameter, length },
        description: 'D' + size(diameter, length),
      }
    }
    case 'ball': {
      const diameter = mm(2 * shape.radius)
      return { shape: { type: 'ball', diameter }, description: 'ball D' + size(diameter) }
    }
    case 'hull': {
      const points = shape.points.map((p) => new Vector3(...cadVector(p)))
      const hull = new ConvexHull().setFromPoints(points)
      const faces = hull.faces.map(({ edge }) =>
        [edge, edge.next, edge.prev].map((e) => e.head().point.toArray()),
      )
      const span = (axis: 'x' | 'y' | 'z') => {
        const values = points.map((p) => p[axis])
        return Math.max(...values) - Math.min(...values)
      }
      return {
        shape: { type: 'hull', faces },
        description: 'hull ' + size(span('x'), span('y'), span('z')),
      }
    }
  }
}

function roller(r: Roller): Part {
  const axis = new Vector3(...r.axis).applyQuaternion(
    new Quaternion(...(r.rotation ?? [0, 0, 0, 1])).normalize(),
  )
  const along = new Vector3(...cadVector(axis.toArray(), 1)).normalize()
  const offsets = r.wheels.map(mm)
  const margin = mm(r.width ?? 0.05) / 2 + 10
  // In the roller's own group +Z runs along the shaft. Model the treads
  // separately. There is no specified shaft diameter or bearing stack.
  const parts = [
    wire(
      'shaft axis ' + r.id,
      [0, 0, Math.min(0, ...offsets) - margin],
      [0, 0, Math.max(0, ...offsets) + margin],
    ),
  ]
  offsets.forEach((offset, i) => {
    const tread = treadShape(r, i)
    const diameter = mm(2 * tread.radius),
      length = mm(2 * tread.halfHeight)
    parts.push({
      role: 'tread',
      label: `Wheel ${r.id} ${i + 1} D${size(diameter, length)} at ${display(offset)} mm`,
      at: [0, 0, offset],
      shape: { type: 'cylinder', diameter, length },
    })
  })
  return {
    role: 'roller',
    label: 'Roller ' + r.id,
    at: cadVector(r.at),
    rotation: new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), along).toArray(),
    shape: { type: 'assembly', parts },
  }
}

function chassis(spec: RobotSpec): Part[] {
  const x = mm(spec.halfLength ?? spec.half),
    y = mm(spec.half)
  const parts = [
    wire(
      'bumper footprint ' + size(2 * x, 2 * y),
      [-x, -y, 0],
      [x, -y, 0],
      [x, y, 0],
      [-x, y, 0],
      [-x, -y, 0],
    ),
    wire('+X forward 100 mm', [0, 0, 0], [100, 0, 0]),
    wire('+Y left 100 mm', [0, 0, 0], [0, 100, 0]),
    wire('+Z up 100 mm', [0, 0, 0], [0, 0, 100]),
  ]
  // Match the implicit bumper in shared/physics/rigid/clash.ts.
  if (!spec.colliders.some((c) => c.link === 'base'))
    parts.push({
      label: 'Implicit bumper envelope ' + size(2 * x, 2 * y, 127),
      role: 'collider',
      at: [0, 0, 127],
      shape: { type: 'box', size: [2 * x, 2 * y, 127], round: 0 },
    })
  const hardware = spec.drivetrain?.hardware
  if (hardware?.wheelbase) {
    for (const front of [1, -1])
      for (const side of [1, -1]) {
        const x = front * mm(hardware.wheelbase),
          y = side * mm(hardware.trackwidth ?? hardware.wheelbase)
        parts.push(wire(`module axis X${display(x)} Y${display(y)} mm`, [x, y, 0], [x, y, 100]))
      }
  }
  return parts
}

/** Geometry stays in each link's frame. Pose placements are absolute, in
 * the common CAD frame, so designs can also be compared without a kernel. */
export function cadPlan(spec: RobotSpec, names: string[] = ['stow']) {
  const links = new Map<string, Link>([['base', { id: 'base', parts: chassis(spec) }]])
  for (const joint of spec.joints) {
    const slide = joint.type === 'prismatic'
    const scale = slide ? mm : (r: number) => (r * 180) / Math.PI
    const stops = [joint.min, joint.max].map(scale).map(display).join(' to ')
    const [x, y, z] = cadVector(joint.axis, 50)
    const source = joint.follows ? ' follows ' + joint.follows.joint : ''
    const label = `${joint.id} ${joint.type} axis ${stops} ${slide ? 'mm' : 'deg'}${source}`
    links.set(joint.id, {
      id: joint.id,
      parent: joint.parent ?? 'base',
      parts: [wire(label, [-x, -y, -z], [x, y, z])],
    })
  }
  for (const role of ['collider', 'shell'] as const) {
    const solids = role === 'collider' ? spec.colliders : (spec.shell ?? [])
    solids.forEach((c, i) => {
      const { shape, description } = solid(c.shape)
      links.get(c.link)!.parts.push({
        label: [role, i + 1, c.surface, description].filter(Boolean).join(' '),
        role,
        at: cadVector(c.at),
        rotation: rotation(c.rotation),
        shape,
      })
    })
  }
  for (const r of spec.rollers) links.get(r.link)!.parts.push(roller(r))
  const poses = names.map((name) => {
    if (!Object.hasOwn(spec.poses, name))
      throw new Error(`Unknown pose "${name}". Choose from ${Object.keys(spec.poses).join(', ')}.`)
    const frames = solveLinks(spec, spec.poses[name])
    const placements = Object.fromEntries(
      [...frames].map(([id, pose]) => [
        id,
        { at: cadVector(pose.position.toArray()), rotation: rotation(pose.rotation.toArray()) },
      ]),
    )
    return { name, placements }
  })
  return {
    id: spec.id,
    name: spec.name,
    team: spec.team,
    scope: 'REFERENCE ONLY - DO NOT MANUFACTURE',
    units: 'mm',
    frame: '+X forward, +Y left, +Z up. Origin on carpet at chassis centre.',
    links: [...links.values()],
    poses,
  }
}

const usage = `Usage: bun tools/kickoff/export-cad.ts ROBOT.json [--pose NAME] -o FILE.step
       bun tools/kickoff/export-cad.ts ROBOT.json [--pose NAME] -o FILE.FCMacro
       bun tools/kickoff/export-cad.ts ROBOT.json --all -o DIRECTORY
       bun tools/kickoff/export-cad.ts ROBOT.json [--pose NAME | --all] --plan
Default pose is stow. --all writes one STEP per pose.
--plan prints the assembly in mm without uv or OpenCascade.
Simulation envelopes for reference only. +X forward, +Y left, +Z up.`

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      pose: { type: 'string' },
      all: { type: 'boolean' },
      output: { type: 'string', short: 'o' },
      plan: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(usage)
  if (positionals.length !== 1 || !/\.json$/i.test(positionals[0]))
    throw new Error('Expected one local RobotSpec JSON file.\n' + usage)
  if (values.all && values.pose !== undefined) throw new Error('Choose --pose or --all.')
  if (values.plan ? values.output !== undefined : !values.output) throw new Error(usage)
  const { spec } = await readRobotFile(positionals[0])
  const plan = cadPlan(spec, values.all ? Object.keys(spec.poses) : [values.pose ?? 'stow'])
  if (values.plan) return console.log(JSON.stringify(plan, null, 2))
  const out = resolve(values.output!)
  const file = /\.(ste?p|FCMacro)$/i.test(out)
  if (values.all && file) throw new Error('--all needs a directory for the STEP files.')
  if (!values.all && !file) throw new Error('Use a .step, .stp or .FCMacro output file.')
  if (!Bun.which('uv'))
    throw new Error(
      'CAD export requires uv. Install it from https://docs.astral.sh/uv/ or use --plan.',
    )
  const writer = resolve(import.meta.dir, 'export-cad.py')
  const child = Bun.spawn(
    ['uv', 'run', '--no-project', '--script', writer, out, ...(values.all ? ['--all'] : [])],
    {
      stdin: new Blob([JSON.stringify(plan)]),
      stdout: 'inherit',
      stderr: 'inherit',
    },
  )
  process.exitCode = await child.exited
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
