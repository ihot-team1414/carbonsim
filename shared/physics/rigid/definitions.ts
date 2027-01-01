// Check typed season data before loading physics. No parser or solver state.
import { checkShape } from '../../robot/shape'
import { Reader } from '../../robot/reader'
import { checkRollerDrives, readRollerDrives } from '../../robot/transmission'
import type { Quat, Vec3 } from './math'
import type { Solid } from './shapes'
import type { Bend, Material, PieceSpec, WorldSpec } from './types'
import type { Skin } from './wheels'

// Rapier stores these values in single precision.
const finite = (v: number) => Number.isFinite(v) && Number.isFinite(Math.fround(v))

class Checks {
  readonly problems: string[] = []

  // Array(n).map(...) silently leaves n holes, even in a typed definition.
  each<T>(path: string, list: readonly T[] | undefined, check: (item: T, key: string) => void) {
    if (!list) return
    for (const [i, item] of list.entries()) {
      const key = `${path}[${i}]`
      if (item === undefined) this.problems.push(`${key} is missing`)
      else check(item, key)
    }
  }
  positive(path: string, value: number) {
    if (!finite(value) || Math.fround(value) <= 0)
      this.problems.push(`${path} must be finite and positive`)
  }
  nonnegative(path: string, value: number) {
    if (!finite(value) || value < 0) this.problems.push(`${path} must be finite and nonnegative`)
  }
  vector(path: string, v: Vec3 | Quat, unit = false, size = 3) {
    if (v.length !== size || ![...v].every(finite))
      this.problems.push(`${path} needs ${size} finite numbers`)
    else if (unit && Math.abs(Math.hypot(...v) - 1) > 1e-6)
      this.problems.push(`${path} must have unit length`)
  }
  pose(path: string, { at, rotation }: Pick<Solid, 'at' | 'rotation'>) {
    if (at !== undefined) this.vector(`${path}.at`, at)
    if (rotation !== undefined) this.vector(`${path}.rotation`, rotation, true, 4)
  }
  solid(path: string, part: Solid) {
    this.pose(path, part)
    const s = part.shape
    const key = `${path}.shape`
    switch (s.type) {
      case 'box':
      case 'ball':
      case 'cylinder':
      case 'hull':
        this.problems.push(...checkShape(s, key))
        break
      case 'capsule':
        this.positive(`${key}.radius`, s.radius)
        this.nonnegative(`${key}.halfHeight`, s.halfHeight)
        break
      case 'taper':
        this.positive(`${key}.halfHeight`, s.halfHeight)
        this.nonnegative(`${key}.bottom`, s.bottom)
        this.nonnegative(`${key}.top`, s.top)
        if (Math.fround(s.bottom) === 0 && Math.fround(s.top) === 0)
          this.problems.push(`${key} needs at least one positive radius`)
        break
      case 'torus':
        this.positive(`${key}.radius`, s.radius)
        this.positive(`${key}.tube`, s.tube)
        if (s.tube >= s.radius) this.problems.push(`${key}.tube must be smaller than the radius`)
        break
      default:
        this.problems.push(`${key}.type must be box, ball, cylinder, hull, capsule, taper or torus`)
    }
  }
  material(path: string, m: Material) {
    this.nonnegative(`${path}.friction`, m.friction)
    this.nonnegative(`${path}.restitution`, m.restitution)
  }
  spring(path: string, spring: Skin | Bend) {
    if ('stiffness' in spring) this.positive(`${path}.stiffness`, spring.stiffness)
    if (spring.firm !== undefined) this.positive(`${path}.firm`, spring.firm)
    if (spring.relaxation !== undefined) this.nonnegative(`${path}.relaxation`, spring.relaxation)
  }
  bends(bends: readonly Bend[], count: number) {
    if (!bends.length) {
      this.problems.push('bends must contain a joint or be omitted')
      return
    }
    const links = Array.from({ length: count }, () => new Set<number>())
    this.each('bends', bends, (joint, path) => {
      this.vector(`${path}.at`, joint.at)
      this.vector(`${path}.along`, joint.along, true)
      this.positive(`${path}.bend`, joint.bend)
      this.positive(`${path}.twist`, joint.twist)
      this.spring(path, joint)
      const [a, b] = joint.between
      if (!Number.isInteger(a) || !Number.isInteger(b) || !links[a] || !links[b] || a === b)
        this.problems.push(`${path}.between cannot join solids ${a} and ${b}`)
      else if (links[a].has(b))
        this.problems.push(`${path}.between repeats the joint between ${a} and ${b}`)
      else {
        links[a].add(b)
        links[b].add(a)
      }
    })
    // Rings and branches are fine. A disconnected part makes the fit singular.
    if (!count) return
    const reached = new Set([0])
    for (const i of reached) for (const next of links[i]) reached.add(next)
    const loose = links.findIndex((_, i) => !reached.has(i))
    if (loose >= 0) this.problems.push(`body[${loose}] has to be joined to the rest by bends`)
  }
}

/** Check geometry outside the contact model, including visible field details. */
export function checkSolid(part: Solid, path = 'solid'): string[] {
  const c = new Checks()
  c.solid(path, part)
  return c.problems
}

/** Problems with one game piece, relative to its own definition. */
export function checkPiece(spec: PieceSpec): string[] {
  const c = new Checks()
  if (
    spec.supportContact !== undefined &&
    spec.supportContact !== 'tread' &&
    spec.supportContact !== 'shaft'
  )
    c.problems.push('supportContact must be tread or shaft')
  c.positive('mass', spec.mass)
  if (spec.center !== undefined) c.vector('center', spec.center)
  if (spec.axis !== undefined) c.vector('axis', spec.axis, true)
  if (spec.drag !== undefined) c.nonnegative('drag', spec.drag)
  if (spec.inertia.length !== 3) c.problems.push('inertia needs three moments')
  c.each('inertia', spec.inertia, (v, key) => c.positive(key, v))
  const [x, y, z] = spec.inertia
  if (2 * Math.max(x, y, z) > (x + y + z) * (1 + Number.EPSILON))
    c.problems.push('inertia has a moment larger than the sum of the other two')
  const effects = ['rollingResistance', 'spinFriction', 'magnus', 'spinDecay'] as const
  for (const key of effects) {
    const value = spec[key]
    if (value !== undefined) c.nonnegative(key, value)
  }
  for (const [name, value] of Object.entries(spec.surfaceRollingResistance ?? {})) {
    if (!name.trim() || !finite(value) || value < 0)
      c.problems.push(`surfaceRollingResistance.${name} needs a nonnegative coefficient`)
  }
  const effect =
    effects.find((key) => (spec[key] ?? 0) > 0) ??
    (Object.keys(spec.surfaceRollingResistance ?? {}).length
      ? 'surfaceRollingResistance'
      : undefined)
  if (effect) {
    const [ball] = spec.body
    if (spec.body.length !== 1 || ball?.shape.type !== 'ball' || spec.bends)
      c.problems.push(`${effect} requires a single ball without bends`)
    else if ([0, 1, 2].some((i) => (ball.at?.[i] ?? 0) !== (spec.center?.[i] ?? 0)))
      c.problems.push(`${effect} requires body[0].at to match center`)
    if (x !== y || y !== z) c.problems.push(`${effect} requires isotropic inertia`)
  }
  c.material('material', spec.material)
  // A field or robot supplies a multiplier, which can exceed one.
  if (spec.material.restitution > 1) c.problems.push('material.restitution must not exceed one')
  for (const [name, value] of Object.entries(spec.surfaceRestitution ?? {})) {
    if (!name.trim() || !finite(value) || value < 0 || value > 1)
      c.problems.push(`surfaceRestitution.${name} needs a ratio in [0, 1]`)
  }
  if (spec.plateStiffness !== undefined) c.positive('plateStiffness', spec.plateStiffness)
  if (spec.plateTravel !== undefined) {
    c.positive('plateTravel', spec.plateTravel)
    if (!spec.plateStiffness) c.problems.push('plateTravel requires plateStiffness')
  }
  c.spring('skin', spec.skin)
  if (!spec.body.length) c.problems.push('body needs at least one solid')
  c.each('body', spec.body, (part, key) => {
    c.solid(key, part)
    if (part.skin) c.spring(`${key}.skin`, part.skin)
  })
  if (spec.rollerBore !== undefined) {
    const shape = spec.body[0]?.shape
    c.positive('rollerBore', spec.rollerBore)
    if (
      !spec.cavity ||
      spec.body.length !== 1 ||
      shape?.type !== 'cylinder' ||
      spec.rollerBore >= shape.radius
    )
      c.problems.push('rollerBore requires a hollow cylinder with a larger outside radius')
  }
  if (spec.cavity) {
    if (!spec.cavity.length) c.problems.push('cavity needs at least one inside wall')
    if (spec.bends) c.problems.push('cavity cannot be combined with bends')
    c.each('cavity', spec.cavity, (part, key) => c.solid(key, part))
  }
  if (spec.bends) c.bends(spec.bends, spec.body.length)
  return c.problems
}

/** Check a field alone or a whole world. When pieces are supplied, feeders and
 *  regions must name registered kinds. Allow missing kinds to borrow a field
 *  without using all its feeders and goals. */
export function checkField(
  spec: Partial<WorldSpec>,
  { allowMissingPieces = false }: { allowMissingPieces?: boolean } = {},
): string[] {
  const c = new Checks()
  const { pieces, surfaces } = spec
  if (spec.rate !== undefined) {
    const dt = Math.fround(1 / spec.rate)
    if (!(dt > 0 && Number.isFinite(dt)))
      c.problems.push('rate must give a finite positive timestep')
  }
  if (spec.robot) c.material('robot', spec.robot)
  for (const [name, piece] of Object.entries(pieces ?? {})) {
    if (!name.trim()) c.problems.push('pieces cannot have a blank key')
    for (const problem of checkPiece(piece)) c.problems.push(`pieces.${name}.${problem}`)
  }
  for (const [name, surface] of Object.entries(surfaces ?? {})) {
    if (!name.trim()) c.problems.push('surfaces cannot have a blank key')
    c.material(`surfaces.${name}`, surface)
  }
  const kind = (path: string, name: string) => {
    if (!name.trim()) c.problems.push(`${path} needs a piece name`)
    else if (pieces && !allowMissingPieces && !Object.hasOwn(pieces, name))
      c.problems.push(`Unknown piece ${name} at ${path}`)
  }
  function named<T extends { id: string }>(
    group: string,
    list: readonly T[] | undefined,
    check: (item: T, path: string) => void,
  ) {
    const seen = new Set<string>()
    c.each(group, list, (item, path) => {
      const { id } = item
      if (!id.trim()) c.problems.push(`${path}.id must not be blank`)
      else if (seen.has(id)) c.problems.push(`Duplicate ${group.slice(0, -1)} ${id} at ${path}.id`)
      seen.add(id)
      check(item, path)
    })
  }
  named('fixtures', spec.fixtures, (fixture, path) => {
    c.pose(path, fixture)
    if (!fixture.parts.length) c.problems.push(`${path}.parts needs at least one solid`)
    if (fixture.rollers?.length && fixture.moving)
      c.problems.push(`${path}.rollers requires a fixed fixture`)
    if ((fixture.rollers?.length ?? 0) > 64)
      c.problems.push(`${path}.rollers allows up to 64 shafts per fixture`)
    named(`${path}.rollers`, fixture.rollers, (shaft, key) => {
      c.vector(key + '.at', shaft.at)
      c.vector(key + '.axis', shaft.axis, true)
      for (const param of ['radius', 'width', 'stiffness', 'speed'] as const)
        c.positive(key + '.' + param, shaft[param])
      if (shaft.pull !== undefined) c.positive(key + '.pull', shaft.pull)
      if (shaft.crown !== undefined) {
        c.nonnegative(key + '.crown', shaft.crown)
        if (shaft.crown >= shaft.radius)
          c.problems.push(key + '.crown must be smaller than the radius')
      }
      if (shaft.treads) {
        if (shaft.treads.length !== shaft.wheels.length)
          c.problems.push(key + '.treads needs one entry per wheel')
        c.each(key + '.treads', shaft.treads, (t, p) => {
          c.positive(p + '.width', t.width)
          c.positive(p + '.radius', t.radius)
          if (t.radius > shaft.radius || t.width > shaft.width)
            c.problems.push(p + ' must fit the shaft radius and width')
          if (t.stiffness !== undefined) c.positive(p + '.stiffness', t.stiffness)
          if (t.friction !== undefined) c.nonnegative(p + '.friction', t.friction)
          if (t.crown !== undefined) c.nonnegative(p + '.crown', t.crown)
          if ((t.crown ?? shaft.crown ?? 0) >= t.radius)
            c.problems.push(p + '.crown must be smaller than the band radius')
          if (
            t.tractionAngle !== undefined &&
            (!finite(t.tractionAngle) || Math.abs(t.tractionAngle) > Math.PI / 2)
          )
            c.problems.push(p + '.tractionAngle must be within a quarter turn')
        })
      }
      c.nonnegative(key + '.friction', shaft.friction)
      if (shaft.duty !== undefined && (!finite(shaft.duty) || Math.abs(shaft.duty) > 1))
        c.problems.push(key + '.duty must be between -1 and 1')
      if (!shaft.wheels.length || shaft.wheels.length > 64)
        c.problems.push(key + '.wheels needs 1 to 64 wheel centres')
      if (new Set(shaft.wheels).size !== shaft.wheels.length)
        c.problems.push(key + '.wheels has two wheels at the same position')
      c.each(key + '.wheels', shaft.wheels, (offset, p) => {
        if (!finite(offset)) c.problems.push(p + ' must be finite')
      })
    })
    if (fixture.rollerDrives !== undefined) {
      const read = new Reader(true)
      const motors = readRollerDrives(read, fixture.rollerDrives, path + '.rollerDrives')
      if (!read.problems.length && !c.problems.length)
        checkRollerDrives(read, fixture.rollers ?? [], motors)
      c.problems.push(...read.problems)
    }
    c.each(`${path}.parts`, fixture.parts, (part, key) => {
      c.solid(key, part)
      if (part.coreOf !== undefined && !fixture.rollers?.some((shaft) => shaft.id === part.coreOf))
        c.problems.push(key + '.coreOf must name a roller on this fixture')
      if (part.surface !== undefined && !Object.hasOwn(surfaces ?? {}, part.surface))
        c.problems.push(`Unknown surface ${part.surface} at ${key}.surface`)
    })
  })
  named('regions', spec.regions, ({ volume, accepts, dwell, upright }, path) => {
    c.solid(`${path}.volume`, volume)
    if (dwell !== undefined) c.nonnegative(`${path}.dwell`, dwell)
    if (upright !== undefined && !(upright >= -1 && upright <= 1))
      c.problems.push(`${path}.upright must be between -1 and 1`)
    if (accepts?.length === 0) c.problems.push(`${path}.accepts cannot be empty`)
    c.each(`${path}.accepts`, accepts, (name, key) => kind(key, name))
  })
  named('feeders', spec.feeders, (feeder, path) => {
    const { piece, velocity, spin, supply } = feeder
    c.pose(path, feeder)
    kind(`${path}.piece`, piece)
    if (velocity) c.vector(`${path}.velocity`, velocity)
    if (spin) c.vector(`${path}.spin`, spin)
    if (supply !== undefined && !(Number.isSafeInteger(supply) && supply >= 0))
      c.problems.push(`${path}.supply must be a nonnegative integer`)
  })
  return c.problems
}
