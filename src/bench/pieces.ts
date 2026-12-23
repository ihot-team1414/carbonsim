// Game pieces for the bench: both seasons' own, and ones made up on the page.
// An invented piece is a size and a few numbers. This file turns it into the
// same PieceSpec that a season would write by hand.
import {
  cos,
  sin,
  softRing,
  softRod,
  turn,
  type PieceSpec,
  type Shape,
  type Solid,
  type Vec3,
} from '../../shared/physics/rigid'
import { identity, multiply, rotate } from '../../shared/physics/rigid/math'
import { pieces as crescendo } from '../2024/pieces'
import { pieces as chargedUp } from '../2023/pieces'

export type Size = { width: number; height: number; depth: number }
export type BaseId = 'note' | 'cone' | 'cube' | 'ball' | 'box' | 'cylinder' | 'tube' | 'noodle'
/** Everything a person can set. Millimetres, grams, N/mm, MPa and plain numbers. */
export type Draft = {
  name: string
  base: BaseId
  size: Size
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
    young: number,
  ) => Pick<PieceSpec, 'body' | 'bends' | 'cavity' | 'center' | 'axis' | 'drag'>
  /** Mean square distances from the middle over the mass, per axis, m². */
  spread: (size: Size) => Vec3
  /** Height of the origin above the surface it stands on, metres. */
  stand: (size: Size) => number
}

const mm = 0.001
const { max, min, PI } = Math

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

/** The wall of a pipe as flat panels. Its bore drops over a post. */
function pipe(outer: number, inner: number, half: number): Solid[] {
  const sides = 12
  const reach = 1 / cos(PI / sides)
  return Array.from({ length: sides }, (_, i) => {
    const points = [i, i + 1].flatMap((j) => {
      const c = cos((2 * PI * j) / sides) * reach,
        s = sin((2 * PI * j) / sides) * reach
      return [-half, half].flatMap((y) => [inner, outer].map((r): Vec3 => [r * c, y, r * s]))
    })
    return { shape: { type: 'hull', points } }
  })
}
const wall = 0.006
// A piece tumbling through air. Half the density times the drag coefficient,
// for a middling 0.8.
const drag = (area: number) => 0.48 * area

/** Round foam: the radius of the bar, and that of the ring its middle runs along. */
export const ring = ({ width, height }: Size) => {
  const tube = min(height, width * 0.45) * 0.5 * mm
  return { tube, radius: width * 0.5 * mm - tube }
}
const foam = (young: number) => ({ young: young * 1e6, relaxation: 0.003 })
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
}

export const bases: Record<BaseId, Base> = {
  note: {
    name: 'Ring',
    labels: { width: 'Diameter', height: 'Thickness' },
    draft: {
      size: { width: 355.6, height: 50.8, depth: 355.6 },
      mass: 235,
      stiffness: 19.6,
      firm: 18,
      young: 0.5,
      friction: 0.55,
      bounce: 0.2,
      color: '#f54e02',
    },
    build(size, young) {
      const { radius, tube } = ring(size)
      return {
        ...softRing(radius, tube, foam(young)),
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
      stiffness: 1.5,
      firm: 60,
      friction: 0.65,
      bounce: 0.25,
      color: '#ffc20b',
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
      stiffness: 0.2,
      firm: 50,
      friction: 0.52,
      bounce: 0.45,
      color: '#6a3bc9',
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
      stiffness: 1.5,
      firm: 30,
      friction: 0.7,
      bounce: 0.5,
      color: '#d8e34b',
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
    labels: { width: 'Diameter', height: 'Length' },
    draft: {
      size: { width: 110, height: 300, depth: 110 },
      mass: 600,
      stiffness: 14,
      firm: 10,
      friction: 0.45,
      bounce: 0.3,
      color: '#e9ebee',
    },
    build({ width, height }) {
      const radius = width * 0.5 * mm,
        half = height * 0.5 * mm
      return {
        body: [{ shape: { type: 'cylinder', halfHeight: half, radius } }],
        cavity: pipe(radius, max(0.3 * radius, radius - wall), half),
        axis: [0, 1, 0],
        drag: drag(width * height * mm * mm),
      }
    },
    spread({ width, height }) {
      const across = ((width * 0.5 * mm) ** 2 * 0.9) / 2
      return [across, (height * mm) ** 2 / 12, across]
    },
    stand: ({ height }) => height * 0.5 * mm,
  },
  noodle: {
    name: 'Noodle',
    labels: { width: 'Diameter', height: 'Length' },
    draft: {
      size: { width: 64, height: 600, depth: 64 },
      mass: 60,
      stiffness: 12,
      firm: 22,
      young: 0.4,
      friction: 0.6,
      bounce: 0.2,
      color: '#2f7df6',
    },
    // Along Z, so that it starts lying across the robot's way.
    build(size, young) {
      const { tube, long } = rod(size)
      const count = max(2, min(9, Math.round(long / (2 * tube))))
      const { body, bends } = softRod(long, tube, foam(young), count)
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

export function buildPiece(draft: Draft): PieceSpec {
  const base = bases[draft.base]
  const mass = draft.mass * mm
  const [x, y, z] = base.spread(draft.size)
  return {
    ...base.build(draft.size, draft.young ?? 1),
    mass,
    inertia: [mass * (y + z), mass * (x + z), mass * (x + y)],
    material: { friction: draft.friction, restitution: draft.bounce },
    skin: { stiffness: draft.stiffness / mm, firm: draft.firm * mm, relaxation: 0.01 },
  }
}

export type Piece = {
  id: string
  name: string
  /** Where it comes from, for the list. */
  from: string
  color: string
  spec: PieceSpec
  /** How it was made. A season's own piece gives a starting point to edit. */
  draft: Draft
  /** Height of its origin above the surface it stands on, metres. */
  stand: number
  invented: boolean
}
const season = (id: 'note' | 'cone' | 'cube', name: string, from: string, spec: PieceSpec) => {
  const { draft, stand } = bases[id]
  return {
    id,
    name,
    from,
    spec,
    color: draft.color,
    draft: { name, base: id, ...draft },
    stand: stand(draft.size),
    invented: false,
  }
}
export const seasonPieces: readonly Piece[] = [
  season('note', 'Note', '2024', crescendo.note),
  season('cone', 'Cone', '2023', chargedUp.cone),
  season('cube', 'Cube', '2023', chargedUp.cube),
]
export function invent(id: string, draft: Draft): Piece {
  return {
    id,
    name: draft.name,
    from: 'Yours',
    color: draft.color,
    spec: buildPiece(draft),
    draft,
    stand: bases[draft.base].stand(draft.size),
    invented: true,
  }
}
export function startingDraft(base: BaseId, name: string): Draft {
  return { name, base, ...structuredClone(bases[base].draft) }
}

export type Limit = { min: number; max: number; step: number; unit: string }
export const limits = {
  size: { min: 20, max: 700, step: 1, unit: 'mm' },
  mass: { min: 10, max: 5000, step: 5, unit: 'g' },
  stiffness: { min: 0.05, max: 60, step: 0.05, unit: 'N/mm' },
  firm: { min: 3, max: 120, step: 1, unit: 'mm' },
  young: { min: 0.05, max: 20, step: 0.05, unit: 'MPa' },
  friction: { min: 0.05, max: 1.5, step: 0.05, unit: '' },
  // Faces rebound up to a quarter faster than this. See types.ts in the engine.
  bounce: { min: 0, max: 0.8, step: 0.05, unit: '' },
} satisfies Record<string, Limit>

/** Bring values from a link or a file back into range. */
export function parseDraft(value: unknown): Draft | undefined {
  if (!value || typeof value !== 'object') return
  const d = value as Partial<Draft>
  if (typeof d.base !== 'string' || !Object.hasOwn(bases, d.base)) return
  const { draft } = bases[d.base]
  const number = (v: unknown, limit: Limit, other: number) =>
    typeof v === 'number' && Number.isFinite(v) ? max(limit.min, min(limit.max, v)) : other
  const size = (d.size ?? {}) as Partial<Size>
  const width = number(size.width, limits.size, draft.size.width)
  const { labels } = bases[d.base]
  return {
    name:
      String(d.name ?? 'Piece')
        .trim()
        .slice(0, 24) || 'Piece',
    base: d.base,
    size: {
      width,
      height: labels.height ? number(size.height, limits.size, draft.size.height) : width,
      depth: labels.depth ? number(size.depth, limits.size, draft.size.depth) : width,
    },
    mass: number(d.mass, limits.mass, draft.mass),
    stiffness: number(d.stiffness, limits.stiffness, draft.stiffness),
    firm: number(d.firm, limits.firm, draft.firm),
    ...(draft.young && { young: number(d.young, limits.young, draft.young) }),
    friction: number(d.friction, limits.friction, draft.friction),
    bounce: number(d.bounce, limits.bounce, draft.bounce),
    color: /^#[0-9a-f]{6}$/i.test(String(d.color)) ? String(d.color) : draft.color,
  }
}
