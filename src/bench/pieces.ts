// A link carries dimensions and tuning, never a collision mesh. A copy also
// remembers which season's shape and mass distribution to start from.
import type { GamePiece, Season } from '../../shared/game'
import {
  materials,
  pieceMaterial,
  type MaterialId,
  type MaterialProfile,
} from '../../shared/materials'
import {
  reach,
  restHeight,
  resolvedSkin,
  softRing,
  softRod,
  turn,
  type PieceSpec,
  type Shape,
  type Solid,
  type Vec3,
} from '../../shared/physics/rigid'
import { identity, multiply, rotate } from '../../shared/physics/rigid/math'
import { pipe } from '../../shared/physics/rigid/pipe'
import { bore as hatchBore, panelRadius, thickness } from '../2019/layout'
import { annulus, pieces as deepSpace } from '../2019/pieces'
import { pieces as chargedUp } from '../2023/pieces'
import { pieces as crescendo } from '../2024/pieces'
import { coralInner, pieces as reefscape } from '../2025/pieces'
import { seasons } from './seasons'

export type Size = { width: number; height: number; depth: number }
export type BaseId =
  'note' | 'cone' | 'cube' | 'ball' | 'box' | 'cylinder' | 'tube' | 'hatch' | 'noodle'
const flight = ['drag', 'rollingResistance', 'magnus', 'spinDecay', 'spinFriction'] as const
/** Dimensions in mm, mass in g, stiffness in N/mm and modulus in MPa.
 *  Flight uses the solver's SI units (drag in kg/m and spin decay in s⁻¹). */
export type Draft = Pick<PieceSpec, (typeof flight)[number]> & {
  name: string
  base: BaseId | 'custom'
  /** Catalog key, so a copy can keep the original mass distribution. */
  source?: string
  material?: MaterialId
  size: Size
  /** Inside diameter of a pipe or panel, mm. */
  bore?: number
  mass: number
  stiffness: number
  /** Squeeze that doubles the stiffness, mm. */
  firm: number
  /** Young's modulus of a piece that bends, MPa. Other shapes only dent. */
  young?: number
  friction: number
  bounce: number
  color: string
}

type Base = {
  name: string
  /** What each dimension is called. A missing one follows the width. */
  labels: Partial<Record<keyof Size, string>>
  draft: Omit<Draft, 'name' | 'base'>
  build: (
    size: Size,
    draft: Draft,
  ) => Pick<PieceSpec, 'body' | 'bends' | 'cavity' | 'rollerBore' | 'center' | 'axis' | 'drag'>
  /** Mean square distances from the middle over the mass, per axis, m². */
  spread: (size: Size, draft: Draft) => Vec3
  /** Height of the origin above the surface it stands on, metres. */
  stand: (size: Size) => number
}

const mm = 0.001
const { max, min, PI } = Math
const hex = (color: number) => '#' + color.toString(16).padStart(6, '0')
// Remove binary conversion noise (a 6 inch opening is 152.4 mm).
const milli = (value: number) => +(value * 1000).toPrecision(12)
const roundSize = (width: number, height = width): Size => ({ width, height, depth: width })
const profileOf = (id?: MaterialId): MaterialProfile | undefined => id && materials[id]

function contact(id: MaterialId) {
  const { material, skin, color } = materials[id]
  return {
    material: id,
    stiffness: skin.stiffness / 1000,
    firm: milli(skin.firm),
    friction: material.friction,
    bounce: material.restitution,
    color: hex(color),
  }
}

/** A finish changes local contact. Only an elastic stock sets the bending
 *  modulus too. Neither choice changes the shape, mass or flight tuning. */
export function applyMaterial(draft: Draft, id: MaterialId): Draft {
  const result = { ...draft, ...contact(id) }
  const elastic = profileOf(id)?.elastic
  if (draft.young !== undefined && elastic) result.young = elastic.young / 1e6
  result.bounce = min(result.bounce, bounceLimit(draft.base).max)
  return result
}

// Mean squares recovered from a season's own inertia, so that a stretched copy
// of its piece stays consistent with the original.
function spreadOf({ inertia: [a, b, c], mass }: PieceSpec): Vec3 {
  return [(b + c - a) / (2 * mass), (a + c - b) / (2 * mass), (a + b - c) / (2 * mass)]
}
const stretch = ([x, y, z]: Vec3, [a, b, c]: Vec3): Vec3 => [x * a, y * b, z * c]
const square = ([x, y, z]: Vec3): Vec3 => [x * x, y * y, z * z]

function scaleShape(shape: Shape, k: Vec3): Shape {
  switch (shape.type) {
    case 'box':
      return { ...shape, half: stretch(shape.half, k), round: (shape.round ?? 0) * min(...k) }
    case 'hull':
      return { ...shape, points: shape.points.map((p) => stretch(p, k)) }
    case 'taper':
      return {
        ...shape,
        halfHeight: shape.halfHeight * k[1],
        bottom: shape.bottom * k[0],
        top: shape.top * k[0],
      }
    case 'cylinder':
      return { ...shape, halfHeight: shape.halfHeight * k[1], radius: shape.radius * k[0] }
    default:
      return shape
  }
}
const scaleSolid = <T extends Solid>(solid: T, k: Vec3): T => ({
  ...solid,
  shape: scaleShape(solid.shape, k),
  at: stretch(solid.at ?? [0, 0, 0], k),
})

const coneSize: Size = { width: 212.7, height: 325.5, depth: 212.7 }
const coneScale = ({ width, height }: Size): Vec3 => {
  const across = width / coneSize.width
  return [across, height / coneSize.height, across]
}

// A piece tumbling through air. Half the density times the drag coefficient,
// for a middling 0.8.
const drag = (area: number) => 0.48 * area

/** Round foam: the radius of the bar, and that of the ring its middle runs along. */
export const ring = ({ width, height }: Size) => {
  const tube = min(height, width * 0.45) * 0.5 * mm
  return { tube, radius: width * 0.5 * mm - tube }
}
const foam = ({ young = 1, material }: Draft) => ({
  young: young * 1e6,
  relaxation: profileOf(material)?.elastic?.relaxation ?? 0.003,
})
/** A straight one with round ends, by the length between their centres. */
export const rod = ({ width, height }: Size) => {
  const tube = min(width, 0.9 * height) * 0.5 * mm
  return { tube, long: height * mm - 2 * tube }
}
const lying = turn([1, 0, 0], PI / 2)

const solid = {
  box: ({ width, height, depth }: Size): Vec3 => [
    (width * mm) ** 2 / 12,
    (height * mm) ** 2 / 12,
    (depth * mm) ** 2 / 12,
  ],
  round: ({ width, height }: Size): Vec3 => {
    const across = (width * mm) ** 2 / 16
    return [across, (height * mm) ** 2 / 12, across]
  },
  annulus: ({ width, height }: Size, draft: Draft): Vec3 => {
    // A uniform annular cylinder, for both a flat hatch and a long pipe.
    const across = ((width * mm) ** 2 + (insideDiameter(draft) * mm) ** 2) / 16
    return [across, (height * mm) ** 2 / 12, across]
  },
}

export const bases: Record<BaseId, Base> = {
  note: {
    name: 'Ring',
    labels: { width: 'Diameter', height: 'Thickness' },
    draft: {
      size: { width: 355.6, height: 50.8, depth: 355.6 },
      mass: 235,
      ...contact('note'),
      young: materials.note.elastic.young / 1e6,
    },
    build(size, draft) {
      const { radius, tube } = ring(size)
      return {
        ...softRing(radius, tube, foam(draft)),
        drag: drag((size.width * size.height * 1.6 * mm * mm) / 1.2),
      }
    },
    spread(size) {
      const { radius, tube } = ring(size)
      const across = radius ** 2 / 2 + (3 / 8) * tube ** 2
      return [across, tube ** 2 / 4, across]
    },
    stand: (size) => ring(size).tube,
  },
  cone: {
    name: 'Cone',
    labels: { width: 'Base', height: 'Height' },
    draft: {
      size: coneSize,
      mass: 653,
      ...contact('cone'),
    },
    build(size) {
      const k = coneScale(size)
      const { body, cavity, center, axis, drag } = chargedUp.cone
      return {
        body: body.map((part) => scaleSolid(part, k)),
        cavity: cavity!.map((part) => scaleSolid(part, k)),
        center: stretch(center!, k),
        axis,
        drag: drag! * k[0] * k[1],
      }
    },
    spread: (size) => stretch(spreadOf(chargedUp.cone), square(coneScale(size))),
    stand: () => 0,
  },
  cube: {
    name: 'Inflated box',
    labels: { width: 'Width', height: 'Height', depth: 'Depth' },
    draft: {
      size: { width: 242, height: 242, depth: 242 },
      mass: 71,
      ...contact('cube'),
    },
    build({ width, height, depth }) {
      const half: Vec3 = [width * 0.5 * mm, height * 0.5 * mm, depth * 0.5 * mm]
      return {
        body: [{ shape: { type: 'box', half, round: 0.322 * min(...half) } }],
        drag: drag(width * height * mm * mm),
      }
    },
    // A thin skin around air. The same as a season's cube at its own size.
    spread: ({ width, height, depth }) => {
      const k = 5 / 36
      return [k * (width * mm) ** 2, k * (height * mm) ** 2, k * (depth * mm) ** 2]
    },
    stand: ({ height }) => height * 0.5 * mm,
  },
  ball: {
    name: 'Ball',
    labels: { width: 'Diameter' },
    draft: {
      size: { width: 180, height: 180, depth: 180 },
      mass: 200,
      ...contact('foamBall'),
    },
    build: ({ width }) => ({
      body: [{ shape: { type: 'ball', radius: width * 0.5 * mm } }],
      drag: drag((PI / 4) * (width * mm) ** 2 * 0.6),
    }),
    spread({ width }) {
      const s = (width * 0.5 * mm) ** 2 / 5
      return [s, s, s]
    },
    stand: ({ width }) => width * 0.5 * mm,
  },
  box: {
    name: 'Solid box',
    labels: { width: 'Width', height: 'Height', depth: 'Depth' },
    draft: {
      size: { width: 200, height: 150, depth: 280 },
      mass: 600,
      stiffness: 12,
      firm: 15,
      friction: 0.5,
      bounce: 0.2,
      color: '#8f9aa8',
    },
    build({ width, height, depth }) {
      const half: Vec3 = [width * 0.5 * mm, height * 0.5 * mm, depth * 0.5 * mm]
      return {
        body: [{ shape: { type: 'box', half, round: min(0.006, 0.2 * min(...half)) } }],
        drag: drag(width * height * mm * mm),
      }
    },
    spread: solid.box,
    stand: ({ height }) => height * 0.5 * mm,
  },
  cylinder: {
    name: 'Cylinder',
    labels: { width: 'Diameter', height: 'Height' },
    draft: {
      size: { width: 160, height: 80, depth: 160 },
      mass: 350,
      stiffness: 6,
      firm: 15,
      friction: 0.55,
      bounce: 0.25,
      color: '#4fc1b0',
    },
    build: ({ width, height }) => ({
      body: [
        { shape: { type: 'cylinder', halfHeight: height * 0.5 * mm, radius: width * 0.5 * mm } },
      ],
      axis: [0, 1, 0],
      drag: drag(width * height * mm * mm),
    }),
    spread: solid.round,
    stand: ({ height }) => height * 0.5 * mm,
  },
  tube: {
    name: 'Pipe',
    labels: { width: 'Outer diameter', height: 'Length' },
    draft: {
      size: { width: 110, height: 300, depth: 110 },
      bore: 98,
      mass: 600,
      ...contact('coral'),
    },
    build({ width, height }, draft) {
      // A v1 draft without a bore used a fixed 6 mm wall and a thin-wall
      // inertia estimate. Keep its old arithmetic for deterministic replays.
      const legacy = draft.bore === undefined
      const radius = legacy ? width * 0.5 * mm : width / 2000
      const half = legacy ? height * 0.5 * mm : height / 2000
      const inside = legacy ? max(0.3 * radius, radius - 0.006) : insideDiameter(draft) / 2000
      return {
        body: [{ shape: { type: 'cylinder', halfHeight: half, radius } }],
        cavity: pipe(radius, inside, half),
        ...(!legacy && { rollerBore: inside }),
        axis: [0, 1, 0],
        drag: drag(width * height * mm * mm),
      }
    },
    spread(size, draft) {
      if (draft.bore !== undefined) return solid.annulus(size, draft)
      const across = ((size.width * 0.5 * mm) ** 2 * 0.9) / 2
      return [across, (size.height * mm) ** 2 / 12, across]
    },
    stand: ({ height }) => height * 0.5 * mm,
  },
  hatch: {
    name: 'Hatch panel',
    labels: { width: 'Outer diameter', height: 'Thickness' },
    draft: {
      size: roundSize(milli(2 * panelRadius), milli(thickness)),
      bore: milli(2 * hatchBore),
      mass: milli(deepSpace.hatch.spec.mass),
      ...contact('hatch'),
    },
    build({ width, height }, draft) {
      // The fingers go through this opening. Unlike a pipe's pin-only cavity,
      // the annulus must be open to contact with every robot part.
      return { body: annulus(insideDiameter(draft) / 2000, width / 2000, height / 1000) }
    },
    spread: solid.annulus,
    stand: ({ height }) => height * 0.5 * mm,
  },
  noodle: {
    name: 'Noodle',
    labels: { width: 'Diameter', height: 'Length' },
    draft: {
      size: { width: 64, height: 600, depth: 64 },
      mass: 60,
      ...contact('polyethylene'),
      young: materials.polyethylene.elastic.young / 1e6,
    },
    // Along Z, so that it starts lying across the robot's way.
    build(size, draft) {
      const { tube, long } = rod(size)
      const count = max(2, min(9, Math.round(long / (2 * tube))))
      const { body, bends } = softRod(long, tube, foam(draft), count)
      return {
        body: body.map(({ at = [0, 0, 0], rotation = identity, ...part }) => ({
          ...part,
          at: rotate(lying, at),
          rotation: multiply(lying, rotation),
        })),
        bends: bends!.map((bend) => ({
          ...bend,
          at: rotate(lying, bend.at),
          along: rotate(lying, bend.along),
        })),
        drag: drag(size.width * size.height * mm * mm),
      }
    },
    spread({ width, height }) {
      const across = (width * mm) ** 2 / 16
      return [across, across, (height * mm) ** 2 / 12]
    },
    stand: (size) => rod(size).tube,
  },
}

export type Piece = {
  id: string
  name: string
  /** Where it comes from, for the list. */
  from: string
  color: string
  spec: PieceSpec
  /** Supplied when the common game viewer draws this piece. */
  game?: GamePiece
  draft: Draft
  /** Height of its origin above the surface it stands on, metres. */
  stand: number
  invented: boolean
}

export function startingDraft(base: BaseId, name: string): Draft {
  return { name, base, ...structuredClone(bases[base].draft) }
}

function original(
  id: string,
  from: string,
  draft: Draft,
  spec: PieceSpec,
  game?: GamePiece,
): Piece {
  return {
    id,
    name: draft.name,
    from,
    color: draft.color,
    spec,
    game,
    draft: { ...draft, source: id },
    stand:
      draft.base === 'custom' ? restHeight(spec, identity) : bases[draft.base].stand(draft.size),
    invented: false,
  }
}

// Read dimensions from the season's solids. The hatch is already decomposed
// into wedges, so take its inside and outside dimensions from the layout.
function dimensions({ spec }: GamePiece): Pick<Draft, 'base' | 'size' | 'bore'> {
  const { shape, at, rotation } = spec.body[0]
  if (spec === deepSpace.hatch.spec) {
    const { size, bore } = bases.hatch.draft
    return { base: 'hatch', size: { ...size }, bore }
  }
  // Only offer resizing when the editor can rebuild all collision surfaces.
  // Other pieces retain every solid and joint from their own season.
  const fixed = (): Pick<Draft, 'base' | 'size'> => {
    const span = (x: number, y: number, z: number) =>
      milli(
        reach(spec, { rotation: identity }, [x, y, z]) +
          reach(spec, { rotation: identity }, [-x, -y, -z]),
      )
    return {
      base: 'custom',
      size: { width: span(1, 0, 0), height: span(0, 1, 0), depth: span(0, 0, 1) },
    }
  }
  if (spec === reefscape.coral.spec && shape.type === 'cylinder')
    return {
      base: 'tube',
      size: roundSize(milli(2 * shape.radius), milli(2 * shape.halfHeight)),
      bore: milli(2 * coralInner),
    }
  if (
    spec.body.length !== 1 ||
    spec.cavity ||
    spec.bends ||
    spec.center ||
    spec.axis ||
    at?.some((x) => x !== 0) ||
    rotation?.some((x, k) => x !== identity[k]) ||
    spec.body[0].skin
  )
    return fixed()
  if (shape.type === 'ball') return { base: 'ball', size: roundSize(milli(2 * shape.radius)) }
  if (shape.type === 'box') {
    const [width, height, depth] = shape.half.map((n) => milli(2 * n))
    return { base: 'box', size: { width, height, depth } }
  }
  if (shape.type === 'cylinder') {
    const size = roundSize(milli(2 * shape.radius), milli(2 * shape.halfHeight))
    return { base: 'cylinder', size }
  }
  return fixed()
}

export function catalog(from: string, pieces: Season['pieces']) {
  return Object.entries(pieces).map(([id, game]) => {
    const { spec, material, name, color } = game
    const draft: Draft = {
      name,
      ...dimensions(game),
      material,
      mass: milli(spec.mass),
      stiffness: spec.skin.stiffness / 1000,
      firm: milli(resolvedSkin(spec.skin).firm),
      friction: spec.material.friction,
      bounce: spec.material.restitution,
      color: hex(color ?? materials[material].color),
    }
    if (draft.base === 'ball') {
      for (const key of flight) if (spec[key] !== undefined) draft[key] = spec[key]
    }
    return original(id, from, draft, spec, game)
  })
}

// ITF Type 2 mid-range size and mass. The thin shell and quadratic drag
// match the granite drop in tests/materials.test.ts. Spin and roll are estimates.
const radius = 0.0335,
  mass = 0.0577
const moment = (2 / 3) * mass * radius ** 2
const tennis: GamePiece = {
  name: 'Tennis ball',
  material: 'tennis',
  spec: {
    body: [{ shape: { type: 'ball', radius } }],
    mass,
    inertia: [moment, moment, moment],
    ...pieceMaterial('tennis'),
    drag: 0.0012,
    rollingResistance: 0.04,
    magnus: 0.6,
    spinDecay: 0.12,
  },
}

export const seasonPieces: readonly Piece[] = [
  original('note', '2024', startingDraft('note', 'Note'), crescendo.note),
  original('cone', '2023', startingDraft('cone', 'Cone'), chargedUp.cone),
  original('cube', '2023', startingDraft('cube', 'Cube'), chargedUp.cube),
  ...seasons.flatMap(({ year, pieces }) => catalog(String(year), pieces)),
  ...catalog('2025', reefscape),
  ...catalog('ITF', { tennis }),
]

function sourceOf({ source, base }: Partial<Draft>, sources = seasonPieces) {
  return sources.find((p) => p.id === source && p.draft.base === base)
}

function geometry(draft: Draft, source: Piece | undefined, mass: number) {
  const { base, size } = draft
  const { width, height, depth } = size
  const start = source?.draft.size
  if (
    source &&
    start &&
    width === start.width &&
    height === start.height &&
    depth === start.depth &&
    draft.bore === source.draft.bore
  ) {
    // A name, colour, weight or contact edit must not change a single vertex.
    // This also keeps compound bodies, local skins and the centre of mass.
    const copy = structuredClone(source.spec)
    if (mass !== copy.mass) {
      const ratio = mass / copy.mass
      copy.inertia = stretch(copy.inertia, [ratio, ratio, ratio])
    }
    if (
      base !== 'custom' &&
      copy.bends &&
      (draft.young !== source.draft.young ||
        foam(draft).relaxation !== foam(source.draft).relaxation)
    )
      copy.bends = bases[base].build(size, draft).bends
    return copy
  }

  if (base === 'custom') throw new Error('Unknown or resized custom piece')
  const { build, spread } = bases[base]
  const shape = build(size, draft)
  const [x, y, z] = spread(size, draft)
  let inertia: Vec3 = [mass * (y + z), mass * (x + z), mass * (x + y)]
  if (source && start) {
    // Uniformly resize a ball without turning a hollow shell into solid foam.
    if (base === 'ball') {
      const ratio = (width / start.width) ** 2 * (mass / source.spec.mass)
      const i = source.spec.inertia[0] * ratio
      inertia = [i, i, i]
    }
    if (base === 'box' || base === 'cube') {
      const scale: Vec3 = [width / start.width, height / start.height, depth / start.depth]
      shape.body = source.spec.body.map((s) => scaleSolid(s, scale))
    }
    if (source.spec.drag !== undefined)
      shape.drag = source.spec.drag * (width / start.width) * (height / start.height)
  }
  return { ...shape, inertia }
}

export function buildPiece(draft: Draft, sources = seasonPieces): PieceSpec {
  const source = sourceOf(draft, sources)
  const mass = draft.mass === source?.draft.mass ? source.spec.mass : draft.mass * mm
  const skin =
    source && draft.material === source.draft.material
      ? source.spec.skin
      : profileOf(draft.material)?.skin
  const spec: PieceSpec = {
    ...geometry(draft, source, mass),
    mass,
    material: { friction: draft.friction, restitution: draft.bounce },
    // Keep optional fields absent when the source uses solver defaults.
    skin: {
      ...(skin ?? { relaxation: 0.01 }),
      stiffness:
        skin && draft.stiffness === skin.stiffness / 1000 ? skin.stiffness : draft.stiffness / mm,
      ...(!skin || draft.firm !== milli(resolvedSkin(skin).firm) ? { firm: draft.firm * mm } : {}),
    },
  }
  if (draft.base === 'ball') {
    for (const key of flight) if (draft[key] !== undefined) spec[key] = draft[key]
  }
  return spec
}

export function invent(id: string, input: Draft, sources = seasonPieces): Piece {
  const draft = { ...input, size: { ...input.size } }
  const spec = buildPiece(draft, sources)
  const game =
    sourceOf(draft, sources)?.game ??
    (draft.base === 'hatch' ? { style: 'hatch' as const, material: 'hatch' as const } : undefined)
  return {
    id,
    name: draft.name,
    from: 'Yours',
    color: draft.color,
    spec,
    draft,
    game: game && {
      ...game,
      spec,
      name: draft.name,
      material: draft.material ?? game.material,
      color: Number.parseInt(draft.color.slice(1), 16),
    },
    stand:
      draft.base === 'custom' ? restHeight(spec, identity) : bases[draft.base].stand(draft.size),
    invented: true,
  }
}

export type Limit = { min: number; max: number; step: number; unit: string }
export const limits = {
  size: { min: 20, max: 700, step: 1, unit: 'mm' },
  thickness: { min: 3, max: 700, step: 0.1, unit: 'mm' },
  mass: { min: 10, max: 5000, step: 5, unit: 'g' },
  stiffness: { min: 0.05, max: 60, step: 0.05, unit: 'N/mm' },
  firm: { min: 3, max: 120, step: 1, unit: 'mm' },
  young: { min: 0.05, max: 20, step: 0.05, unit: 'MPa' },
  friction: { min: 0.05, max: 1.5, step: 0.01, unit: '' },
  // Flat faces can rebound up to a quarter faster. Cargo is a single ball.
  bounce: { min: 0, max: 0.8, step: 0.01, unit: '' },
  ballBounce: { min: 0, max: 0.92, step: 0.01, unit: '' },
  drag: { min: 0, max: 0.2, step: 0.0001, unit: 'kg/m' },
  rollingResistance: { min: 0, max: 0.3, step: 0.001, unit: '' },
  magnus: { min: 0, max: 2, step: 0.01, unit: '' },
  spinFriction: { min: 0, max: 0.3, step: 0.001, unit: '' },
  spinDecay: { min: 0, max: 3, step: 0.01, unit: 's⁻¹' },
} satisfies Record<string, Limit>

export const bounceLimit = (base: Draft['base']) =>
  base === 'ball' ? limits.ballBounce : limits.bounce
export const sizeLimit = (base: Draft['base'], key: keyof Size) =>
  base === 'hatch' && key === 'height' ? limits.thickness : limits.size

export function boreLimit({ base, size: { width } }: Draft): Limit {
  // Leave at least 1 mm of wall. On the hatch the inner polygon is
  // circumscribed and the outer one inscribed, so their vertices need room.
  const outside = base === 'hatch' ? width * 0.97 : width
  return { min: 2, max: min(width - 2, outside), step: 0.1, unit: 'mm' }
}

export function insideDiameter(draft: Draft) {
  const limit = boreLimit(draft)
  // Old pipe links used a fixed 6 mm wall.
  const bore =
    draft.bore ?? (draft.base === 'hatch' ? bases.hatch.draft.bore! : draft.size.width - 12)
  return max(limit.min, min(limit.max, bore))
}

export function resizeDraft(draft: Draft, key: keyof Size, value: number): Draft {
  if (draft.base === 'custom') return draft
  const { labels } = bases[draft.base]
  const size = { ...draft.size, [key]: value }
  if (!labels.depth) size.depth = size.width
  if (!labels.height) size.height = size.width
  const next = { ...draft, size }
  if (draft.base === 'tube' || draft.base === 'hatch') next.bore = insideDiameter(next)
  if (draft.base === 'ball' && draft.drag !== undefined) {
    // Scale from the original diameter until someone tunes drag. This makes
    // dragging a slider back to the nominal size exactly reversible.
    const original = sourceOf(draft)?.draft
    const scaled = (from: Draft, width: number) => from.drag! * (width / from.size.width) ** 2
    const stock = original?.drag !== undefined && draft.drag === scaled(original, draft.size.width)
    next.drag = min(limits.drag.max, scaled(stock ? original : draft, size.width))
  }
  return next
}

/** Bring values from a link or a file back into range. */
export function parseDraft(value: unknown, sources = seasonPieces): Draft | undefined {
  if (!value || typeof value !== 'object') return
  const d = value as Partial<Draft>
  if (typeof d.base !== 'string' || (d.base !== 'custom' && !Object.hasOwn(bases, d.base))) return
  const source = sourceOf(d, sources)
  const material =
    typeof d.material === 'string' && Object.hasOwn(materials, d.material)
      ? d.material
      : source?.draft.material
  const initial =
    source?.draft ?? (d.base !== 'custom' ? startingDraft(d.base, 'Piece') : undefined)
  if (!initial) return
  const draft =
    material && material !== initial.material ? applyMaterial(initial, material) : initial
  const number = (v: unknown, limit: Limit, other: number) =>
    typeof v === 'number' && Number.isFinite(v) ? max(limit.min, min(limit.max, v)) : other
  const size = (d.size ?? {}) as Partial<Size>
  const width = number(size.width, limits.size, draft.size.width)
  const labels = d.base === 'custom' ? undefined : bases[d.base].labels
  const result: Draft = {
    name: typeof d.name === 'string' ? d.name.trim().slice(0, 24) || 'Piece' : 'Piece',
    base: d.base,
    ...(source && { source: source.id }),
    ...(material && { material }),
    size: !labels
      ? { ...draft.size }
      : {
          width,
          height: labels.height
            ? number(size.height, sizeLimit(d.base, 'height'), draft.size.height)
            : width,
          depth: labels.depth ? number(size.depth, limits.size, draft.size.depth) : width,
        },
    mass: number(d.mass, limits.mass, draft.mass),
    stiffness: number(d.stiffness, limits.stiffness, draft.stiffness),
    firm: number(d.firm, limits.firm, draft.firm),
    ...(draft.young && { young: number(d.young, limits.young, draft.young) }),
    friction: number(d.friction, limits.friction, draft.friction),
    bounce: number(d.bounce, bounceLimit(d.base), draft.bounce),
    color: typeof d.color === 'string' && /^#[0-9a-f]{6}$/i.test(d.color) ? d.color : draft.color,
  }
  if (d.base === 'hatch' || (d.base === 'tube' && (d.bore !== undefined || source))) {
    result.bore = number(
      d.bore,
      boreLimit(result),
      insideDiameter({ ...result, bore: source?.draft.bore }),
    )
  }
  if (d.base === 'ball') {
    for (const key of flight) {
      if (d[key] !== undefined || draft[key] !== undefined)
        result[key] = number(d[key], limits[key], draft[key] ?? 0)
    }
  }
  return result
}
