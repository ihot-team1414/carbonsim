// The CRESCENDO field as colliders, feeders and scoring regions, in the metres
// of field.ts. Sizes are read from the 2024 field STEP file and the manual, as
// in renderer/fieldModels.ts. Unseen backs are made solid.
import {
  cos,
  sin,
  turn,
  type Feeder,
  type Fixture,
  type Material,
  type Quat,
  type Region,
  type Vec3,
} from '../../../shared/physics/rigid'
import {
  AMPS,
  CHAIN,
  CHAINS,
  LENGTH,
  NOTE_HEIGHT,
  POST_HALF,
  SOURCES,
  SPEAKERS,
  STAGES,
  START_NOTES,
  SUBWOOFER,
  TRUSS_FEET,
  WIDTH,
  X,
  sides,
  sign,
  type Alliance,
} from '../field'

// Multiplied by a piece's own values, which are quoted against the carpet. All
// estimates.
export const surfaces = {
  carpet: { friction: 1, restitution: 1 },
  clear: { friction: 0.6, restitution: 1.2 },
  metal: { friction: 0.6, restitution: 1.2 },
  vinyl: { friction: 0.7, restitution: 1 },
  /** Polycarbonate worn smooth by every Note of an event. */
  chute: { friction: 0.35, restitution: 1 },
} satisfies Record<string, Material>
type Surface = keyof typeof surfaces
type Part = Fixture['parts'][number]
type Range = readonly [number, number]

const inch = 0.0254
const depth = 0.3 // how far solid backs run away from play
const middle = (r: Range) => (r[0] + r[1]) / 2
const half = (r: Range) => Math.abs(r[1] - r[0]) / 2
const box = (surface: Surface, x: Range, y: Range, z: Range): Part => ({
  surface,
  shape: { type: 'box', half: [half(x), half(y), half(z)] },
  at: [middle(x), middle(y), middle(z)],
})
const hull = (surface: Surface, points: readonly Vec3[]): Part => ({
  surface,
  shape: { type: 'hull', points },
})

/** Heights and distances from the alliance wall of the Speaker's hood. The
 *  opening is the slanted plane from its lower front edge back to the wall. */
const hood = {
  bottom: SPEAKERS.blue.y - SPEAKERS.blue.height / 2,
  lip: SPEAKERS.blue.y + SPEAKERS.blue.height / 2,
  front: SPEAKERS.blue.depth,
  brow: 2.329,
  top: 2.492,
  back: -1.02,
  shelf: 1.246,
  half: SPEAKERS.blue.width / 2 + 0.02,
}

function speaker(side: Alliance): Fixture[] {
  const { z } = SPEAKERS[side]
  const u = (a: number, b: number): Range => [X(side, a), X(side, b)]
  const w = (a: number, b: number): Range => [z + a, z + b]
  const across = (outline: readonly Range[], from: number, to: number) =>
    [from, to].flatMap((d) => outline.map(([x, y]): Vec3 => [X(side, x), y, z + d]))
  const { bottom, lip, front, brow, top, back, shelf, half: wide } = hood
  const sheet = 0.02
  const { depth: foot, front: nose, back: heel, lip: kick, top: crest } = SUBWOOFER
  const slab = (points: readonly (readonly [number, number, number])[]) =>
    points.map(([x, y, d]): Vec3 => [X(side, x), y, z + d])
  return [
    {
      id: `${side} speaker`,
      parts: [
        // Cheeks, brow and roof, then the box behind the wall that a Note drops into.
        ...[-1, 1].map((k) =>
          hull(
            'clear',
            across(
              [
                [back, bottom],
                [-0.532, top],
                [0, top],
                [front, brow],
                [front, lip],
                [0, bottom],
              ],
              k * wide,
              k * (wide + sheet),
            ),
          ),
        ),
        box('clear', u(front, front + sheet), [lip, brow], w(-wide, wide)),
        hull(
          'clear',
          across(
            [
              [0, top],
              [front, brow],
              [front, brow + sheet],
              [0, top + sheet],
            ],
            -wide,
            wide,
          ),
        ),
        box('clear', u(back, 0), [top, top + sheet], w(-wide, wide)),
        box('clear', u(back - sheet, back), [shelf - 0.2, top], w(-wide, wide)),
        box('vinyl', u(back, 0), [shelf - 0.038, shelf], w(-wide, wide)),
        ...[-1, 1].map((k) =>
          box('clear', u(back, -0.08), [shelf, bottom], w(k * wide, k * (wide + sheet))),
        ),
        box('clear', u(-0.08, -0.038), [0, 1.98], w(-0.787, 0.787)),
      ],
    },
    {
      id: `${side} subwoofer`,
      parts: [
        hull(
          'vinyl',
          slab([
            [0, 0, -heel],
            [foot, 0, -nose],
            [foot, 0, nose],
            [0, 0, heel],
            [0, kick, -heel],
            [foot, kick, -nose],
            [foot, kick, nose],
            [0, kick, heel],
            [0, crest, -0.118],
            [0, crest, 0.118],
          ]),
        ),
      ],
    },
  ]
}

const { width: ampWidth, height: ampHeight, depth: ampDepth, y: ampY } = AMPS.blue
const ampPanel = 0.584 // half width
function amp(side: Alliance): Fixture {
  const { x } = AMPS[side]
  const u = (a: number, b: number): Range => [x + a, x + b]
  const w = ampWidth / 2,
    floor = ampY - ampHeight / 2,
    roof = ampY + ampHeight / 2
  const pocket: Range = [-ampDepth, 0]
  return {
    id: `${side} amp`,
    parts: [
      box('metal', u(-ampPanel, ampPanel), [0, floor], [-0.2, 0]),
      box('metal', u(-ampPanel, ampPanel), [roof, 1.222], [-0.4, 0]),
      ...[-1, 1].map((k) => box('metal', u(k * w, k * ampPanel), [floor, roof], [-0.2, 0])),
      box('vinyl', u(-ampPanel, ampPanel), [floor, roof], [-0.4, -ampDepth]),
      // Wire above the rail, between the pocket and the alliance wall.
      box('metal', [X(side, 0), x - sign(side) * ampPanel], [0.504, 1.28], [-0.05, -0.02]),
      box('metal', u(-w, w), [floor - 0.02, floor], pocket),
    ],
  }
}

// The opening runs the length of the diagonal wall, with a chute behind it that
// falls toward the field at 50°.
const chute = { lip: 36.75 * inch, gap: 6 * inch, slope: (50 * Math.PI) / 180, rise: 16 * inch }
function source(side: Alliance): Fixture {
  const { a, b, inward, width } = SOURCES[side]
  const span = Math.hypot(b.x - a.x, b.z - a.z)
  const at = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
  const along = { x: (b.x - a.x) / span, z: (b.z - a.z) / span }
  /** `s` runs along the wall and `out` away from the field. */
  const point = (s: number, y: number, out: number): Vec3 => [
    at.x + s * along.x - out * inward.x,
    y,
    at.z + s * along.z - out * inward.z,
  ]
  const block = (surface: Surface, s: Range, outline: readonly Range[]) =>
    hull(
      surface,
      s.flatMap((v) => outline.map(([out, y]) => point(v, y, out))),
    )
  const slab = (s: Range, y: Range, out: Range) =>
    block('clear', s, [
      [out[0], y[0]],
      [out[1], y[0]],
      [out[1], y[1]],
      [out[0], y[1]],
    ])
  const run = (chute.rise * cos(chute.slope)) / sin(chute.slope)
  const { lip, gap, rise } = chute
  const edge = span / 2,
    mouth = width / 2
  const floor: Range[] = [
    [0, lip],
    [run, lip + rise],
    [run, lip],
  ]
  const lid: Range[] = [
    [0, lip + gap],
    [run, lip + gap + rise],
    [0, lip + gap + rise],
  ]
  return {
    id: `${side} source`,
    parts: [
      slab([-edge, edge], [0, lip], [0, depth]),
      slab([-edge, edge], [lip + gap, 1.7], [0, 0.03]),
      ...[-1, 1].map((k) => slab([k * mouth, k * edge], [lip, lip + gap], [0, depth])),
      block('chute', [-mouth, mouth], floor),
      block('clear', [-mouth, mouth], lid),
      ...[-3, -1, 1, 3].map((i) =>
        block(
          'clear',
          [(i * width) / 6 - 0.004, (i * width) / 6 + 0.004],
          [
            [0, lip],
            [0, lip + gap],
            [run, lip + gap + rise],
            [run, lip + rise],
          ],
        ),
      ),
    ],
  }
}

/** Turn about Y that points local X along a heading, as robots measure yaw. */
const heading = (yaw: number): Quat => turn([0, 1, 0], -yaw)
const stage = { low: 28.25 * inch, top: 81.46 * inch, face: 0.454, edge: 23.5 * inch }
/** Estimate. A loaded chain pulls into a V and gives a little. This one is a
 *  steel bar bent to the curve that the empty chain hangs in. */
const link = 0.011 // m, half of its width
function chains(side: Alliance): Fixture[] {
  const { half: span, low, ends } = CHAIN
  const count = 8
  return CHAINS[side].map(({ x, z, yaw }, i) => {
    const point = (k: number): Vec3 => {
      const s = span * ((2 * k) / count - 1)
      const drop = (s / span) ** 2 * (ends - low - link)
      return [x - s * sin(yaw), low + link + drop, z + s * cos(yaw)]
    }
    return {
      id: chainId(side, i),
      parts: Array.from({ length: count }, (_, k): Part => {
        const a = point(k),
          b = point(k + 1)
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
        const length = Math.hypot(...d),
          level = Math.hypot(d[0], d[2])
        return {
          surface: 'metal',
          shape: { type: 'capsule', halfHeight: length / 2, radius: link },
          at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
          rotation: turn([d[2] / level, 0, -d[0] / level], Math.acos(d[1] / length)),
        }
      }),
    }
  })
}
export const chainId = (side: Alliance, i: number) => `${side} chain ${i + 1}`
// A Note does not fit between the bars of a truss, so each one is a solid box.
function stageOf(side: Alliance, index: number): Fixture {
  const { center, posts } = STAGES[side]
  const legs = TRUSS_FEET.slice(3 * index, 3 * index + 3).flatMap((foot, i): Part[] => {
    const yaw = Math.atan2(center.z - foot.z, center.x - foot.x)
    const reach = Math.hypot(center.x - foot.x, center.z - foot.z)
    const c = cos(yaw),
      s = sin(yaw)
    const from = 0.1524,
      to = Math.min(reach, 48 * inch + from)
    const mid = (from + to) / 2
    return [
      {
        surface: 'metal',
        shape: { type: 'box', half: [POST_HALF, 0.963, POST_HALF] },
        at: [foot.x, 0.963, foot.z],
        rotation: heading(TRUSS_FEET[3 * index + i].yaw),
      },
      {
        surface: 'metal',
        shape: { type: 'box', half: [(to - from) / 2, 0.152, 0.152] },
        at: [foot.x + mid * c, 1.772, foot.z + mid * s],
        rotation: heading(yaw),
      },
    ]
  })
  // The core stands on the spokes with one face opposite each leg.
  const core = posts.flatMap((post): Vec3[] => {
    const away = Math.atan2(center.z - post.z, center.x - post.x)
    const c = cos(away),
      s = sin(away)
    return [-stage.edge, stage.edge].flatMap((v) =>
      [stage.low, stage.top].map((y): Vec3 => [
        center.x + stage.face * c - v * s,
        y,
        center.z + stage.face * s + v * c,
      ]),
    )
  })
  return { id: `${side} stage`, parts: [...legs, hull('clear', core)] }
}

const rail = 0.504
const ampGap = AMPS.blue.x - ampPanel
export const fixtures: Fixture[] = [
  // The carpet runs on past the field, so a Note shot over a wall still lands.
  {
    id: 'carpet',
    parts: [box('carpet', [LENGTH / 2 - 40, LENGTH / 2 + 40], [-0.5, 0], [-36, 44])],
  },
  {
    id: 'guardrail',
    parts: [
      box('clear', [0, ampGap], [0, rail], [-0.12, 0]),
      box('clear', [ampGap + 2 * ampPanel, LENGTH - ampGap - 2 * ampPanel], [0, rail], [-0.12, 0]),
      box('clear', [LENGTH - ampGap, LENGTH], [0, rail], [-0.12, 0]),
      box('clear', [SOURCES.red.b.x, SOURCES.blue.b.x], [0, rail], [WIDTH, WIDTH + 0.12]),
    ],
  },
  ...sides.flatMap((side, i) => {
    const { z } = SPEAKERS[side]
    const u: Range = [X(side, -depth), X(side, 0)]
    return [
      {
        id: `${side} wall`,
        parts: [
          box('clear', u, [0, 1.994], [-0.12, z - 0.787]),
          box('clear', u, [0, 1.994], [z + 0.787, WIDTH - 1.03]),
        ],
      },
      ...speaker(side),
      amp(side),
      source(side),
      stageOf(side, i),
      ...chains(side),
    ]
  }),
]

export const goalRegion = (side: Alliance, goal: 'speaker' | 'amp') => `${side} ${goal}`
export const regions: Region[] = sides.flatMap((side): Region[] => {
  const speaker = SPEAKERS[side],
    amp = AMPS[side]
  return [
    {
      id: goalRegion(side, 'speaker'),
      accepts: ['note'],
      volume: box(
        'clear',
        [X(side, hood.back), X(side, 0)],
        [hood.shelf, hood.top],
        [speaker.z - hood.half, speaker.z + hood.half],
      ),
    },
    {
      id: goalRegion(side, 'amp'),
      accepts: ['note'],
      volume: box(
        'clear',
        [amp.x - amp.width / 2, amp.x + amp.width / 2],
        [amp.y - amp.height / 2, amp.y + amp.height / 2],
        [-amp.depth, 0.1],
      ),
    },
  ]
})

/** A Note lies at the top of each bay of a Source until its player lets go. */
export const feeders: Feeder[] = sides.flatMap((side) => {
  const { a, b, inward, width } = SOURCES[side]
  const span = Math.hypot(b.x - a.x, b.z - a.z)
  const c = cos(chute.slope),
    s = sin(chute.slope)
  // Up the slope to the middle of the Note, and off its surface by half of one.
  const up = 0.34,
    lift = NOTE_HEIGHT / 2 + 0.002
  const out = up * c - lift * s
  // Tip the Note's axis toward the field about a level line along the wall.
  const tilt = chute.slope / 2
  const rotation: Quat = [inward.z * sin(tilt), 0, -inward.x * sin(tilt), cos(tilt)]
  return [-1, 0, 1].map((bay): Feeder => {
    const t = 0.5 + (bay * width) / (3 * span)
    return {
      id: `${side} source ${bay + 2}`,
      piece: 'note',
      gate: true,
      at: [
        a.x + t * (b.x - a.x) - out * inward.x,
        chute.lip + up * s + lift * c,
        a.z + t * (b.z - a.z) - out * inward.z,
      ],
      rotation,
    }
  })
})
/** Where Notes start a match, flat on the carpet. */
export const staging = START_NOTES.map(({ x, z }): Vec3 => [x, NOTE_HEIGHT / 2, z])
