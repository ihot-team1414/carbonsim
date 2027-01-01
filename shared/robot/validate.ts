// Check a design once at the boundary, never while advancing its joints.
import { materials, type MaterialId } from '../materials'
import { checkDrive, type DriveSpec } from '../physics/drive'
import { motors } from '../physics/powertrain'
import type { JointMotor } from '../physics/rigid/machine'
import type { Joint, LinkCollider, LinkFlex, Pocket, RobotSpec, Roller, Vec3 } from './index'
import { Reader } from './reader'
import { checkRollerDrives, readRollerDrives } from './transmission'
import { readShape } from './shape'

const unit = (v: Vec3) => Math.abs(Math.hypot(...v) - 1) < 1e-6
const maxJoints = 24
const travelTolerance = 1e-6

function joint(r: Reader, value: unknown, path: string): Joint {
  const j = r.object(value, path)
  if (j.type !== 'revolute' && j.type !== 'prismatic')
    r.say(`${path}.type should be revolute or prismatic`)
  const result: Joint = {
    id: r.name(j.id, `${path}.id`),
    type: j.type === 'revolute' ? 'revolute' : 'prismatic',
    origin: r.vector(j.origin, `${path}.origin`),
    axis: r.vector(j.axis, `${path}.axis`),
    min: r.number(j.min, `${path}.min`),
    max: r.number(j.max, `${path}.max`),
    rate: r.number(j.rate, `${path}.rate`, 1e-6),
    acceleration: r.number(j.acceleration, `${path}.acceleration`, 1e-6),
  }
  if (j.parent !== undefined) result.parent = r.name(j.parent, `${path}.parent`)
  if (j.follows !== undefined) {
    const f = r.object(j.follows, `${path}.follows`)
    result.follows = {
      joint: r.name(f.joint, `${path}.follows.joint`),
      ratio: r.number(f.ratio, `${path}.follows.ratio`),
    }
    if (f.ratio === 0) r.say(`${path}.follows.ratio cannot be zero`)
    if (f.offset !== undefined) result.follows.offset = r.number(f.offset, `${path}.follows.offset`)
  }
  return result
}

function mount(r: Reader, part: Record<string, unknown>, path: string) {
  return {
    link: r.name(part.link, `${path}.link`),
    at: r.vector(part.at, `${path}.at`),
    ...(part.rotation !== undefined && { rotation: r.rotation(part.rotation, `${path}.rotation`) }),
  }
}

function roller(r: Reader, value: unknown, path: string): Roller {
  const s = r.object(value, path)
  const result: Roller = {
    id: r.name(s.id, `${path}.id`),
    ...mount(r, s, path),
    axis: r.vector(s.axis, `${path}.axis`),
    radius: r.number(s.radius, `${path}.radius`, 0.002, 0.5),
    stiffness: r.number(s.stiffness, `${path}.stiffness`, 1, 1e6),
    friction: r.number(s.friction, `${path}.friction`, 0, 5),
    // Tread speed is also the divisor when recovering a motor's output.
    speed: r.number(s.speed, `${path}.speed`, 1e-6, 60),
    inward: s.inward === 1 ? 1 : -1,
    wheels: r.list(s.wheels, `${path}.wheels`, 60, (w, key) => r.number(w, key, -2, 2)),
  }
  if (s.inward !== 1 && s.inward !== -1) r.say(`${path}.inward should be 1 or -1`)
  if (Array.isArray(s.wheels) && !s.wheels.length) r.say(`${path}.wheels needs at least one wheel`)
  if (new Set(result.wheels).size !== result.wheels.length)
    r.say(`${path}.wheels has two wheels at the same position`)
  if (s.width !== undefined) result.width = r.number(s.width, `${path}.width`, 0.0001, 5)
  if (s.swept !== undefined) {
    if (typeof s.swept === 'boolean') result.swept = s.swept
    else r.say(`${path}.swept should be true or false`)
  }
  if (s.treads !== undefined) {
    result.treads = r.list(s.treads, path + '.treads', 60, (value, key) => {
      const wheel = r.object(value, key)
      return {
        width: r.number(wheel.width, key + '.width', 0.0001, result.width ?? 0.05),
        radius: r.number(wheel.radius, key + '.radius', 0.002, result.radius),
        ...(wheel.stiffness !== undefined && {
          stiffness: r.number(wheel.stiffness, key + '.stiffness', 1, 1e6),
        }),
        ...(wheel.tractionAngle !== undefined && {
          tractionAngle: r.number(
            wheel.tractionAngle,
            key + '.tractionAngle',
            -Math.PI / 2,
            Math.PI / 2,
          ),
        }),
        ...(wheel.friction !== undefined && {
          friction: r.number(wheel.friction, key + '.friction', 0, 5),
        }),
      }
    })
    if (result.treads.length !== result.wheels.length)
      r.say(path + '.treads needs one entry per wheel')
  }
  if (s.pull !== undefined) result.pull = r.number(s.pull, `${path}.pull`, 1e-6, 1e6)
  if (s.strokes !== undefined)
    result.strokes = r.record(s.strokes, `${path}.strokes`, (n, key) => r.number(n, key, -1, 1))
  return result
}

/** A motor by name, or its 12 V endpoints, with the gearing behind it. */
function drive(r: Reader, value: unknown, path: string): JointMotor {
  const m = r.object(value, path)
  const known = ['motor', 'ratio', 'efficiency', 'count', 'currentLimit', 'supplyLimit']
  known.push('voltageLimit', 'drumRadius', 'reeving', 'rotor')
  for (const key of Object.keys(m))
    if (!known.includes(key)) r.say(`Unknown setting ${path}.${key}`)
  let motor: JointMotor['motor'] = 'neo'
  if (typeof m.motor === 'string') {
    if (Object.hasOwn(motors, m.motor)) motor = m.motor as keyof typeof motors
    else r.say(`${path}.motor must be one of ${Object.keys(motors).join(', ')}`)
  } else {
    const c = r.object(m.motor, `${path}.motor`)
    const end = (key: string, most: number) => r.number(c[key], `${path}.motor.${key}`, 1e-6, most)
    const amps = end('amps', 5000)
    motor = { rpm: end('rpm', 1e5), stall: end('stall', 1000), amps, idle: end('idle', amps / 2) }
  }
  const result: JointMotor = {
    motor,
    ratio: r.number(m.ratio, `${path}.ratio`, 1e-3, 1e4),
    efficiency: r.number(m.efficiency, `${path}.efficiency`, 0.05, 1),
  }
  const limits = [
    ['count', 12, 1],
    ['currentLimit', 1000, 1],
    ['supplyLimit', 1000, 1],
    ['voltageLimit', 48, 0.1],
    ['drumRadius', 1, 1e-4],
    ['reeving', 20, 0.05],
    ['rotor', 1, 0],
  ] as const
  for (const [key, high, low] of limits)
    if (m[key] !== undefined) result[key] = r.number(m[key], `${path}.${key}`, low, high)
  return result
}

function pocket(r: Reader, value: unknown, path: string): Pocket {
  const p = r.object(value, path)
  const result: Pocket = { piece: r.name(p.piece, `${path}.piece`), ...mount(r, p, path) }
  if (p.within !== undefined) result.within = r.number(p.within, `${path}.within`, 1e-6, 5)
  if (p.hold !== undefined) result.hold = r.number(p.hold, `${path}.hold`, 1e-6, 1e6)
  return result
}

function fields(r: Reader, value: unknown): RobotSpec | undefined {
  const s = r.object(value, 'The description')
  if (r.problems.length) return
  const collider = (value: unknown, path: string): LinkCollider => {
    const c = r.object(value, path)
    const result: LinkCollider = {
      ...mount(r, c, path),
      shape: readShape(r, c.shape, `${path}.shape`),
    }
    if (c.surface !== undefined) {
      if (typeof c.surface === 'string' && Object.hasOwn(materials, c.surface))
        result.surface = c.surface as MaterialId
      else r.say(`${path}.surface must name a known material`)
    }
    if (c.wheel !== undefined)
      result.wheel = c.wheel === 'caster' ? 'caster' : drive(r, c.wheel, `${path}.wheel`)
    return result
  }
  const names = (v: unknown, path: string) => r.list(v, path, 200, (n, key) => r.name(n, key))
  const half = (v: unknown, path: string) =>
    r.importing ? r.number(v, path, 0.1, 1) : r.number(v, path, 1e-6)
  const spec: RobotSpec = {
    id: r.name(s.id, 'id'),
    name: r.text(s.name, 'name'),
    team: r.number(s.team, 'team', 0, 99999),
    credit: { url: '', terms: '' },
    half: half(s.half, 'half'),
    mass: r.importing ? r.number(s.mass, 'mass', 5, 200) : r.number(s.mass, 'mass', 1e-6, 1e6),
    joints: r.list(s.joints, 'joints', maxJoints, (v, path) => joint(r, v, path)),
    colliders: r.list(s.colliders, 'colliders', 400, collider),
    rollers: r.list(s.rollers, 'rollers', 40, (v, path) => roller(r, v, path)),
    pockets: r.list(s.pockets, 'pockets', 100, (v, path) => pocket(r, v, path)),
    // The reader may supply stow. Leave room for it when sharing this file again.
    poses: r.record(
      s.poses,
      'poses',
      (q, path) => r.list(q, path, maxJoints, (n, key) => r.number(n, key)),
      'stow',
    ),
    handles: r.record(s.handles, 'handles', names),
  }
  if (s.rollerDrives !== undefined) spec.rollerDrives = readRollerDrives(r, s.rollerDrives)
  if (!Number.isInteger(spec.team)) r.say('team should be a whole number')
  if (s.halfLength !== undefined) spec.halfLength = half(s.halfLength, 'halfLength')
  if (s.credit !== undefined || !r.importing) {
    const credit = r.object(s.credit, 'credit')
    spec.credit.url = r.text(credit.url, 'credit.url', true)
    spec.credit.terms = r.text(credit.terms, 'credit.terms', true)
  }
  if (s.transport !== undefined) {
    if (s.transport === 'free') spec.transport = 'free'
    else r.say('Expected transport to be free or omitted')
  }
  if (s.preload !== undefined)
    spec.preload = r.record(s.preload, 'preload', (v, path) => r.vector(v, path, -10, 10))
  if (s.appearance !== undefined) {
    if (s.appearance === 'competition') spec.appearance = 'competition'
    else r.say('Expected appearance to be competition or omitted')
  }
  if (s.mesh !== undefined) r.text(s.mesh, 'mesh')
  if (s.drivetrain !== undefined) {
    const issues = checkDrive(s.drivetrain)
    for (const issue of issues) r.say(issue)
    if (!issues.length && r.importing) spec.drivetrain = structuredClone(s.drivetrain) as DriveSpec
  }
  if (s.shell !== undefined) spec.shell = r.list(s.shell, 'shell', 400, collider)
  if (s.balance !== undefined) {
    const b = r.object(s.balance, 'balance')
    const base = r.vector(b.base, 'balance.base', -5, 5)
    if (base[1] < 0) r.say('balance.base must be above the contact plane')
    const height = r.number(b.height, 'balance.height', 0.08, 6)
    const clearance =
      b.clearance === undefined ? undefined : r.number(b.clearance, 'balance.clearance', 0, height)
    if (clearance !== undefined && clearance >= height)
      r.say('balance.clearance must be lower than the top')
    const moving =
      b.moving === undefined
        ? undefined
        : r.list(b.moving, 'balance.moving', 100, (value, path) => {
            const part = r.object(value, path)
            return {
              link: r.name(part.link, path + '.link'),
              at: r.vector(part.at, path + '.at', -6, 6),
              mass: r.number(part.mass, path + '.mass', 1e-6, spec.mass),
            }
          })
    if (moving && moving.reduce((s, p) => s + p.mass, 0) >= spec.mass)
      r.say('Moving hardware must leave positive fixed mass')
    spec.balance = {
      base,
      height,
      ...(clearance !== undefined && { clearance }),
      ...(moving && { moving }),
    }
  }
  if (s.flex !== undefined)
    spec.flex = r.list(s.flex, 'flex', maxJoints, (value, path) => {
      const item = r.object(value, path)
      const positive = (key: string, max: number, min = 1e-8) =>
        r.number(item[key], path + '.' + key, min, max)
      const axes = (key: string, max: number, min = 1e-8) =>
        Array.isArray(item[key])
          ? r.vector(item[key], path + '.' + key, min, max)
          : positive(key, max, min)
      const mount: LinkFlex = {
        link: r.name(item.link, path + '.link'),
        mass: positive('mass', 1e3),
        center: r.vector(item.center, path + '.center', -10, 10),
        inertia: axes('inertia', 1e5),
        stiffness: axes('stiffness', 1e10),
        damping: axes('damping', 1e8, 0),
        travel: positive('travel', 2),
        angularStiffness: axes('angularStiffness', 1e10),
        angularDamping: axes('angularDamping', 1e8, 0),
        angularTravel: positive('angularTravel', Math.PI),
      }
      if (item.rollerFeedback !== undefined) {
        if (typeof item.rollerFeedback !== 'boolean')
          r.say(path + '.rollerFeedback must be boolean')
        else mount.rollerFeedback = item.rollerFeedback
      }
      if (item.hinge !== undefined) {
        const name = path + '.hinge'
        const { axis, opens, preload, ...extra } = r.object(item.hinge, name)
        if (axis !== 0 && axis !== 1 && axis !== 2) r.say(name + '.axis should be 0, 1 or 2')
        if (opens !== -1 && opens !== 1) r.say(name + '.opens should be -1 or 1')
        for (const key of Object.keys(extra)) r.say('Unknown hinge parameter ' + name + '.' + key)
        mount.hinge = {
          axis: axis === 1 || axis === 2 ? axis : 0,
          opens: opens === -1 ? -1 : 1,
          preload: r.number(preload, name + '.preload', 0, 1e6),
        }
      }
      for (const key of Object.keys(item))
        if (!Object.hasOwn(mount, key)) r.say('Unknown mount parameter ' + path + '.' + key)
      return mount
    })
  if (s.hooks !== undefined) spec.hooks = names(s.hooks, 'hooks')
  if (s.motors !== undefined)
    spec.motors = r.record(s.motors, 'motors', (v, key) => drive(r, v, key))
  if (s.selfCollisions !== undefined)
    spec.selfCollisions = r.list(s.selfCollisions, 'selfCollisions', 300, (pair, path) => {
      if (!Array.isArray(pair) || pair.length !== 2) {
        r.say(`${path} should be a pair of links`)
        return ['', '']
      }
      return [r.name(pair[0], `${path}[0]`), r.name(pair[1], `${path}[1]`)]
    })
  if (s.manualStrokes !== undefined) spec.manualStrokes = names(s.manualStrokes, 'manualStrokes')
  if (s.rear !== undefined) spec.rear = names(s.rear, 'rear')
  if (s.standoff !== undefined)
    spec.standoff = r.record(s.standoff, 'standoff', (n, key) => r.number(n, key))
  if (s.shots !== undefined)
    spec.shots = r.record(s.shots, 'shots', (v, path) => {
      const shot = r.object(v, path)
      const direction = r.vector(shot.direction, `${path}.direction`)
      if (!unit(direction)) r.say(`${path}.direction should be a unit vector`)
      return { speed: r.number(shot.speed, `${path}.speed`, 1e-6, 60), direction }
    })
  return spec
}

function references(r: Reader, spec: RobotSpec) {
  const links = new Set(['base'])
  const travel = new Map<string, [number, number]>()
  const poses = Object.entries(spec.poses)
  const driven: Joint[] = []
  for (const j of spec.joints) {
    if (links.has(j.id)) r.say(`Duplicate link ${j.id}`)
    if (!links.has(j.parent ?? 'base')) r.say(`${j.id} comes before its parent ${j.parent}`)
    if (!unit(j.axis)) r.say(`${j.id} needs a unit axis`)
    if (j.min > j.max) r.say(`${j.id} has unusable limits`)
    const f = j.follows
    if (f) {
      // Use the source's actual travel, which may be narrower than its stops.
      // The driver can visit either endpoint even if no named pose does.
      const source = travel.get(f.joint)
      if (!source) r.say(`${j.id} comes before the joint it follows (${f.joint})`)
      else {
        const a = source[0] * f.ratio + (f.offset ?? 0)
        const b = source[1] * f.ratio + (f.offset ?? 0)
        const low = Math.min(a, b),
          high = Math.max(a, b)
        if (low < j.min - travelTolerance || high > j.max + travelTolerance)
          r.say(`Following ${f.joint} puts ${j.id} outside its travel`)
        travel.set(j.id, [low, high])
      }
    } else {
      // A rounded pose can sit just outside a stop. Carry its exact value
      // forward, since gearing can amplify even that small difference.
      let { min, max } = j
      for (const [name, q] of poses) {
        const value = q[driven.length]
        if (value === undefined) continue
        if (value < j.min - travelTolerance || value > j.max + travelTolerance)
          r.say(`${name} puts ${j.id} outside its travel`)
        min = Math.min(min, value)
        max = Math.max(max, value)
      }
      driven.push(j)
      travel.set(j.id, [min, max])
    }
    links.add(j.id)
  }

  for (const list of ['colliders', 'shell', 'rollers', 'pockets'] as const)
    spec[list]?.forEach(({ link }, i) => {
      if (!links.has(link)) r.say(`Unknown link ${link} in ${list}[${i}]`)
    })
  const mounts = new Set<string>()
  for (const part of spec.balance?.moving ?? [])
    if (!links.has(part.link)) r.say('Unknown link for moving mass ' + part.link)
  for (const { link } of spec.flex ?? []) {
    if (link === 'base' || !links.has(link)) r.say('Expected a joint for flexible mount ' + link)
    if (mounts.has(link)) r.say('Repeated flexible mount ' + link)
    mounts.add(link)
  }
  for (const link of spec.hooks ?? [])
    if (link === 'base' || !links.has(link)) r.say('Expected a moving link for hook ' + link)
  for (const [id, motor] of Object.entries(spec.motors ?? {})) {
    const joint = driven.find((j) => j.id === id)
    if (!joint) r.say('Expected a driven joint for motor ' + id)
    else if (joint.type === 'prismatic' && !motor.drumRadius)
      r.say(`motors.${id} needs a drumRadius to move a slide`)
  }
  const pairs = new Set<string>()
  spec.selfCollisions?.forEach(([a, b], i) => {
    const path = `selfCollisions[${i}]`
    if (!links.has(a) || !links.has(b)) r.say(`Unknown link ${links.has(a) ? b : a} in ${path}`)
    if (a === b) r.say(`${path} needs two distinct links`)
    const key = JSON.stringify([a, b].sort())
    if (pairs.has(key)) r.say(`${path} repeats the pair ${a} and ${b}`)
    pairs.add(key)
  })
  const shafts = new Set<string>()
  for (const roller of spec.rollers) {
    if (shafts.has(roller.id)) r.say(`Duplicate roller ${roller.id}`)
    if (!unit(roller.axis)) r.say(`${roller.id} needs a unit axis`)
    shafts.add(roller.id)
  }
  if (spec.rollerDrives) checkRollerDrives(r, spec.rollers, spec.rollerDrives)
  for (const [name, q] of poses)
    if (q.length !== driven.length) r.say(`${name} needs ${driven.length} joint values`)
  function pose(name: string, owner: string) {
    if (!Object.hasOwn(spec.poses, name)) r.say(`Missing pose ${name} for ${owner}`)
  }
  for (const [piece, names] of Object.entries(spec.handles))
    for (const name of names) pose(name, piece)
  for (const name of spec.manualStrokes ?? []) {
    if (!spec.rollers.some((r) => r.strokes && Object.hasOwn(r.strokes, name)))
      r.say('No roller defines the manual stroke ' + name)
  }
  for (const name of spec.rear ?? []) pose(name, 'rear')
  for (const name of Object.keys(spec.shots ?? {})) pose(name, 'shots')
  for (const name of Object.keys(spec.standoff ?? {})) pose(name, 'standoff')
  return driven
}

/** Check a typed design before packing it or creating its mechanism. */
export function checkRobot(spec: RobotSpec): string[] {
  const r = new Reader()
  const robot = fields(r, spec)
  if (robot && !r.problems.length) references(r, robot)
  return r.problems
}

/** Check the fields of a single JSON description before resolving references. */
export function checkRobotLayout(value: unknown): string[] {
  const r = new Reader(true)
  fields(r, value)
  return r.problems
}

/** Read JSON data, either the description itself or tools/robots/config.ts
 *  output. A mesh must come from a separate, trusted source. */
export function readRobotSpec(value: unknown): { spec?: RobotSpec; problems: string[] } {
  const r = new Reader(true)
  const outer = r.object(value, 'The description')
  const inner = Object.hasOwn(outer, 'spec') ? r.object(outer.spec, 'spec') : outer
  if (Object.hasOwn(inner, 'zero') && !Object.hasOwn(inner, 'joints'))
    r.say('This is the packer’s own data. Print it again with the current tools/robots/config.ts')
  const spec = fields(r, inner)
  if (!spec || r.problems.length) return { problems: r.problems }
  const driven = references(r, spec)
  if (r.problems.length) return { problems: r.problems }
  if (!spec.poses.stow) {
    const stow =
      Object.values(spec.poses)[0] ?? driven.map((j) => Math.min(j.max, Math.max(j.min, 0)))
    spec.poses = Object.assign(Object.create(null), spec.poses, { stow })
  }
  return { spec, problems: [] }
}
