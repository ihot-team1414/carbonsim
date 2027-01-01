// A draw belongs to one property of one piece. Adding another property, or
// looking up pieces in a different order during replay, takes no draws from it.
import { draw } from '../../sim/random'
import { checkPiece } from './definitions'
import { clamp, type Vec3 } from './math'
import type { Shape, Solid } from './shapes'
import type { PieceSpec } from './types'
import { resolvedSkin, type Skin } from './wheels'

type Range = readonly [minFactor: number, maxFactor: number]

// Input limits for a tolerance study. Actual manufacturing limits belong to
// the season. A mass, dimension or spring must stay strictly positive.
const limits = {
  size: [0.5, 2],
  mass: [0.05, 5],
  stiffness: [0.05, 5],
  firm: [0.05, 5],
  relaxation: [0, 5],
  friction: [0, 5],
  restitution: [0, 5],
  drag: [0, 5],
  rollingResistance: [0, 5],
  magnus: [0, 5],
  inflation: [0.05, 5],
} as const

type Parameter = keyof typeof limits
type Batch = { mass: Range; stiffness: Range }
/** Dimensionless ranges relative to this kind's nominal piece. Equal ends fix a value. */
export type PieceTolerance = Partial<Record<Parameter, Range>> & {
  /** Fraction of nominal rebound energy that scales with inflation. Defaults to 1. */
  inflationEnergyShare?: number
  /** Equally likely production lots. Choose once, then sample both properties
   * inside that lot. The remaining settings apply across all lots. */
  batches?: readonly Batch[]
}
export type PieceVariation = {
  seed: number
  profiles: Readonly<Record<string, PieceTolerance>>
}

function seedOf(seed: unknown) {
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new RangeError('variation.seed must be an unsigned 32-bit integer')
  return seed >>> 0
}

// Read only plain, own data properties, including on the two-element arrays.
// Reject accessors before invoking them and keys that JSON would silently lose.
function data(value: unknown, path: string, pair = false): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new TypeError(`${path} needs plain data`)
  const proto = Object.getPrototypeOf(value)
  if (pair) {
    if (!Array.isArray(value) || proto !== Array.prototype || value.length !== 2)
      throw new TypeError(`${path} needs [minFactor, maxFactor]`)
  } else if (Array.isArray(value) || (proto !== Object.prototype && proto !== null)) {
    throw new TypeError(`${path} needs a plain object`)
  }
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(value)) {
    if (pair && key === 'length') continue
    const property = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !property.enumerable || !('value' in property))
      throw new TypeError(`${path} needs plain data properties`)
    if (pair && key !== '0' && key !== '1') throw new TypeError(`Unknown setting ${path}.${key}`)
    fields[key] = property.value
  }
  return fields
}

function checkRange(
  name: Parameter,
  pair: readonly unknown[],
  path: string,
): asserts pair is Range {
  if (!Object.hasOwn(limits, name)) throw new RangeError(`Unknown setting ${path}`)
  if (!Array.isArray(pair) || pair.length !== 2)
    throw new TypeError(`${path} needs [minFactor, maxFactor]`)
  const [low, high] = pair
  const [min, max] = limits[name]
  if (
    typeof low !== 'number' ||
    typeof high !== 'number' ||
    !(min <= low && low <= high && high <= max)
  )
    throw new RangeError(`${path} needs ordered factors between ${min} and ${max}`)
}

function range(name: Parameter, value: unknown, path: string): Range {
  const endpoints = data(value, path, true)
  const pair = [endpoints[0], endpoints[1]]
  checkRange(name, pair, path)
  return [pair[0] || 0, pair[1] || 0]
}

function energyShare(value: unknown, path: string) {
  if (typeof value !== 'number' || !(0 <= value && value <= 1))
    throw new RangeError(`${path} needs a fraction between 0 and 1`)
  return value || 0
}

function lots(value: unknown, path: string): Batch[] {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    !value.length ||
    value.length > 64 ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    throw new RangeError(`${path} needs 1 to 64 production lots`)
  return Array.from({ length: value.length }, (_, i) => {
    const desc = Object.getOwnPropertyDescriptor(value, i)
    if (!desc?.enumerable || !('value' in desc)) throw new TypeError(`${path} needs plain data`)
    const batch = data(desc.value, `${path}[${i}]`)
    if (Object.keys(batch).length !== 2)
      throw new TypeError(`${path}[${i}] needs mass and stiffness`)
    return {
      mass: range('mass', batch.mass, `${path}[${i}].mass`),
      stiffness: range('stiffness', batch.stiffness, `${path}[${i}].stiffness`),
    }
  })
}

/** A detached copy in canonical key order, suitable for a saved world. */
export function readPieceVariation(value: unknown): PieceVariation {
  const input = data(value, 'variation')
  for (const key of Object.keys(input))
    if (key !== 'seed' && key !== 'profiles')
      throw new RangeError(`Unknown setting variation.${key}`)
  const seed = seedOf(input.seed)
  const source = data(input.profiles, 'variation.profiles')
  const kinds = Object.keys(source)
  if (kinds.length > 200) throw new RangeError('variation.profiles exceeds 200 entries')
  const profiles: Record<string, PieceTolerance> = Object.create(null)
  for (const kind of kinds.sort()) {
    if (
      !kind ||
      kind.trim() !== kind ||
      kind.length > 256 ||
      /\p{Cc}/u.test(kind) ||
      Object.hasOwn(Object.prototype, kind) ||
      kind === 'prototype'
    )
      throw new RangeError(`Invalid piece kind in variation.profiles: ${kind}`)
    const path = `variation.profiles.${kind}`
    const settings = data(source[kind], path)
    const profile: PieceTolerance = {}
    for (const name of Object.keys(settings).sort() as (keyof PieceTolerance)[]) {
      const key = `${path}.${name}`
      if (name === 'batches') profile.batches = lots(settings[name], key)
      else if (name === 'inflationEnergyShare') profile[name] = energyShare(settings[name], key)
      else profile[name] = range(name, settings[name], key)
    }
    profiles[kind] = profile
  }
  return { seed, profiles }
}

function channel(text: string, hash = 2166136261) {
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return hash
}

// Invert the triangular CDF. The most likely value is nominal, or the
// nearest endpoint for a one-sided study (e.g. worn pieces only).
function triangular(low: number, high: number, u: number) {
  const mode = clamp(1, low, high)
  const width = high - low
  const x =
    u * width < mode - low
      ? low + Math.sqrt(u * width * (mode - low))
      : high - Math.sqrt((1 - u) * width * (high - mode))
  return clamp(x, low, high)
}

type Factors = Record<Parameter, number>
const nominal: Readonly<Factors> = Object.freeze({
  size: 1,
  mass: 1,
  stiffness: 1,
  firm: 1,
  relaxation: 1,
  friction: 1,
  restitution: 1,
  drag: 1,
  rollingResistance: 1,
  magnus: 1,
  inflation: 1,
})

/** Final material multipliers including relative fill, plus the linear scale
 *  for a view of the nominal mesh. Geometry is applied once in samplePiece. */
export function sampleFactors(
  kind: string,
  id: number,
  variation?: PieceVariation,
): Readonly<Factors> {
  if (!variation || !Object.hasOwn(variation.profiles, kind)) return nominal
  if (!Number.isSafeInteger(id) || id < 0)
    throw new RangeError('Piece id must be a nonnegative safe integer')
  const seed = seedOf(variation.seed)
  const { batches, inflationEnergyShare = 1, ...common } = variation.profiles[kind]
  const share = energyShare(inflationEnergyShare, `variation.profiles.${kind}.inflationEnergyShare`)
  const body = channel(`${kind}:${id}:`)
  let properties = common
  if (batches) {
    if (!batches.length) throw new RangeError('Empty production lots')
    const index = Math.floor(draw(seed, channel('batch', body)) * batches.length)
    properties = { ...common, ...batches[index] }
  }
  const names = Object.keys(properties) as Parameter[]
  if (!names.length) return nominal
  const factors = { ...nominal }
  for (const name of names) {
    const pair = properties[name]!
    checkRange(name, pair, `variation.profiles.${kind}.${name}`)
    const [low, high] = pair
    factors[name] = low === high ? low || 0 : triangular(low, high, draw(seed, channel(name, body)))
  }
  // A softer ball firms up later. Only the pressure-dependent part of
  // returned energy scales with fill. Restitution is a speed ratio.
  const { inflation } = factors
  factors.stiffness *= inflation
  factors.firm /= Math.sqrt(inflation)
  factors.restitution *= Math.sqrt(1 - share + share * inflation)
  return factors
}

function scale([x, y, z]: Vec3, factor: number): Vec3 {
  return [x * factor, y * factor, z * factor]
}

function scaledShape(shape: Shape, size: number): Shape {
  switch (shape.type) {
    case 'ball':
      return { ...shape, radius: shape.radius * size }
    case 'box':
      return {
        ...shape,
        half: scale(shape.half, size),
        ...(shape.round !== undefined && { round: shape.round * size }),
      }
    case 'cylinder':
    case 'capsule':
      return { ...shape, halfHeight: shape.halfHeight * size, radius: shape.radius * size }
    case 'taper':
      return {
        ...shape,
        halfHeight: shape.halfHeight * size,
        top: shape.top * size,
        bottom: shape.bottom * size,
      }
    case 'torus':
      return { ...shape, radius: shape.radius * size, tube: shape.tube * size }
    case 'hull':
      return { ...shape, points: shape.points.map((p) => scale(p, size)) }
  }
}

/** Sample the original definition once per body. An unconfigured kind keeps
 *  its shared definition and the solver's compiled geometry cache. */
export function samplePiece(
  spec: PieceSpec,
  kind: string,
  id: number,
  variation?: PieceVariation,
): PieceSpec {
  const f = sampleFactors(kind, id, variation)
  if (f === nominal) return spec
  const { size } = f
  const area = size * size
  function skin(source: Skin): Skin {
    const { stiffness, firm, relaxation } = resolvedSkin(source)
    return {
      stiffness: stiffness * f.stiffness,
      firm: firm * size * f.firm,
      relaxation: relaxation * f.relaxation,
    }
  }
  function solid({ shape, at, rotation }: Solid): Solid {
    const part: Solid = { shape: scaledShape(shape, size) }
    if (at) part.at = scale(at, size)
    if (rotation) part.rotation = [...rotation]
    return part
  }
  const piece: PieceSpec = {
    ...spec,
    body: spec.body.map((part) =>
      part.skin ? { ...solid(part), skin: skin(part.skin) } : solid(part),
    ),
    mass: spec.mass * f.mass,
    inertia: scale(spec.inertia, f.mass * area),
    skin: skin(spec.skin),
    material: {
      friction: spec.material.friction * f.friction,
      restitution: Math.min(1, spec.material.restitution * f.restitution),
    },
  }
  if (spec.plateStiffness !== undefined) piece.plateStiffness = spec.plateStiffness * f.stiffness
  if (spec.center) piece.center = scale(spec.center, size)
  if (spec.axis) piece.axis = [...spec.axis]
  if (spec.cavity) piece.cavity = spec.cavity.map(solid)
  if (spec.rollerBore !== undefined) piece.rollerBore = size * spec.rollerBore
  if (spec.drag !== undefined) piece.drag = spec.drag * area * f.drag
  if (spec.rollingResistance !== undefined)
    piece.rollingResistance = spec.rollingResistance * f.rollingResistance
  if (spec.surfaceRollingResistance && f.rollingResistance !== 1)
    piece.surfaceRollingResistance = Object.fromEntries(
      Object.entries(spec.surfaceRollingResistance).map(([key, value]) => [
        key,
        value * f.rollingResistance,
      ]),
    )
  // Keep a measured surface in step with the nominal rebound, so a sampled
  // piece behaves the same when it becomes the definition for another world.
  if (spec.surfaceRestitution && f.restitution !== 1)
    piece.surfaceRestitution = Object.fromEntries(
      Object.entries(spec.surfaceRestitution).map(([key, value]) => [
        key,
        Math.min(1, value * f.restitution),
      ]),
    )
  if (spec.magnus !== undefined) piece.magnus = spec.magnus * f.magnus
  if (spec.bends) {
    // EI/L and GJ/L scale as length cubed. Joint firmness is an angle.
    const spring = f.stiffness * area * size
    piece.bends = spec.bends.map((joint) => ({
      between: [...joint.between],
      at: scale(joint.at, size),
      along: [...joint.along],
      bend: joint.bend * spring,
      twist: joint.twist * spring,
      firm: (joint.firm ?? 1.1) * f.firm,
      relaxation: (joint.relaxation ?? 0.003) * f.relaxation,
    }))
  }
  // Even a legal multiplier can push an extreme nominal value past a solver limit.
  const problems = checkPiece(piece)
  if (problems.length) throw new RangeError(`Invalid sample ${kind} ${id}. ${problems.join(', ')}`)
  return piece
}
