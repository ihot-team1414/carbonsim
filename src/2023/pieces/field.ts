// The CHARGED UP field as colliders, feeders and scoring regions. Dimensions
// are read from the 2023 field STEP file in metres from its centre, where X
// runs toward the blue grid and Z toward the substations. Unseen backs are
// made solid, so nothing can be squeezed through a 6 mm sheet.
import {
  turn,
  type Feeder,
  type Fixture,
  type Linkage,
  type Material,
  type Pose,
  type Region,
  type Vec3,
} from '../../../shared/physics/rigid'
import { FIELD_CENTER_X, FIELD_CENTER_Z, LOW_X, stations } from '../fieldLayout'
import { cable, deckHeight, maxTilt, stationProfile } from '../terrain'
import { cone, cube } from './pieces'

export type Alliance = 'blue' | 'red'
export const alliances: readonly Alliance[] = ['blue', 'red']

// Multiplied by a piece's own values, which are quoted against the carpet.
// All estimates. The post and chute let a cone slide where the carpet grips it.
export const surfaces = {
  carpet: { friction: 1, restitution: 0.9 },
  clear: { friction: 0.5, restitution: 1 },
  metal: { friction: 0.55, restitution: 1 },
  plastic: { friction: 0.6, restitution: 1 },
  chute: { friction: 0.28, restitution: 0.8 },
  post: { friction: 0.25, restitution: 0.6 },
  deck: { friction: 0.8, restitution: 0.9 },
} satisfies Record<string, Material>
type Surface = keyof typeof surfaces
type Part = Fixture['parts'][number]
type Outline = readonly (readonly [number, number])[]

// `side` is 1 for the end with the blue grid. Mirroring only negates X.
function builder(side: 1 | -1) {
  const place = (x: number, y: number, z: number): Vec3 => [
    FIELD_CENTER_X + side * x,
    y,
    FIELD_CENTER_Z + z,
  ]
  return {
    place,
    box(surface: Surface, x: [number, number], y: [number, number], z: [number, number]): Part {
      return {
        surface,
        shape: { type: 'box', half: [(x[1] - x[0]) / 2, (y[1] - y[0]) / 2, (z[1] - z[0]) / 2] },
        at: place((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2),
      }
    },
    /** An outline of [x, y] corners drawn out across the field. */
    across(surface: Surface, outline: Outline, z: [number, number]): Part {
      const points = z.flatMap((w) => outline.map(([x, y]) => place(x, y, w)))
      return { surface, shape: { type: 'hull', points } }
    },
    /** An outline of [z, y] corners drawn out along the field. */
    along(surface: Surface, outline: Outline, x: [number, number]): Part {
      const points = x.flatMap((u) => outline.map(([z, y]) => place(u, y, z)))
      return { surface, shape: { type: 'hull', points } }
    },
  }
}

// Grid. Local X runs from its front edge, 6.8926 m from the centre --------

const front = 6.8926
const end = 1.378 // to the alliance wall
const lanes = [-2.9366, -1.2602, 0.4162] // centres of the three cube lanes
const pitch = 0.5588 // 22 in between nodes
const shelves = [
  { level: 'mid', from: 0.3571, to: 0.7968, top: 0.5223, lip: 0.5992 },
  { level: 'high', from: 0.7968, to: 1.2436, top: 0.8263, lip: 0.9033 },
] as const
const lipDepth = 0.0056
const laneHalf = 0.2318
/** Post axis from the grid front and the height of its cap. */
export const posts = [
  { level: 'high', x: 1.009, top: 1.1703 },
  { level: 'mid', x: 0.5769, top: 0.8655 },
] as const
const postRadius = 0.0211

function grid(side: 1 | -1, name: Alliance): Fixture[] {
  const { box, across, place } = builder(side)
  const at = (a: number, b: number): [number, number] => [front + a, front + b]
  const outline = (points: Outline): Outline => points.map(([x, y]) => [front + x, y])
  const parts: Part[] = [box('plastic', at(0, 0.4083), [0, 0.004], [-4.008, 1.4842])]
  const dividers = [-3.959, 1.4385]
  for (const lane of lanes) {
    dividers.push(lane - pitch / 2, lane + pitch / 2)
    if (lane < 0) dividers.push(lane + 1.5 * pitch)
    const width: [number, number] = [lane - laneHalf, lane + laneHalf]
    for (const s of shelves) {
      parts.push(
        box('clear', at(s.from, s.to), [0, s.top], width),
        box('clear', at(s.from, s.from + lipDepth), [s.top, s.lip], width),
      )
      const far = s.level === 'mid' ? s.to : 1.2744
      for (const z of [lane - laneHalf - lipDepth, lane + laneHalf])
        parts.push(box('clear', at(s.from, far), [0, s.lip], [z, z + lipDepth]))
    }
  }
  for (const z of dividers)
    parts.push(box('metal', at(0.0127, end), [0, 0.1286], [z - 0.0444, z + 0.0444]))
  // The cone lanes on either side of each cube lane, under one sloping guard.
  const edge = laneHalf + lipDepth
  const cones: [number, number][] = [
    [-4.008, lanes[0] - edge],
    [lanes[0] + edge, lanes[1] - edge],
    [lanes[1] + edge, lanes[2] - edge],
    [lanes[2] + edge, 1.4842],
  ]
  const guard = outline([
    [0.4083, 0],
    [0.4083, 0.0312],
    [1.2353, 0.6104],
    [1.2453, 0.6104],
    [1.2453, 0],
  ])
  for (const z of cones) parts.push(across('plastic', guard, z))
  const back = outline([
    [1.2436, 0],
    [1.2436, 0.8196],
    [1.3761, 0.907],
    [end, 0.907],
    [end, 0],
  ])
  parts.push(across('plastic', back, [-4.008, 1.4842]))
  // End panel, then the barrier that carries on between the two lanes.
  parts.push(
    box('clear', [6.896, 8.264], [0, 1.227], [1.486, 1.492]),
    box('clear', [4.911, 6.893], [0, 0.313], [1.479, 1.492]),
    box('metal', [4.988, 6.816], [0, 0.015], [1.403, 1.568]), // a flange on the carpet
    box('metal', [4.988, 6.816], [0.015, 0.084], [1.473, 1.498]),
  )
  const web = outline([
    [0.598, 0.18],
    [0.598, 0.47],
    [0.976, 0.735],
    [0.988, 0.735],
    [0.988, 0.44],
  ])
  const pins: Part[] = []
  for (const lane of lanes)
    for (const z of [lane - pitch, lane + pitch]) {
      parts.push(across('clear', web, [z - 0.0064, z + 0.0064]))
      for (const { x, top } of posts)
        pins.push({
          pin: true,
          surface: 'post',
          shape: { type: 'cylinder', halfHeight: top / 2, radius: postRadius },
          at: place(front + x, top / 2, z),
        })
    }
  return [
    { id: `${name} grid`, parts },
    { id: `${name} posts`, parts: pins },
  ]
}

// Walls and substations. Each alliance loads at the far end from its grid --

const wall = 8.2705,
  rail = 4.0081
const depth = 0.3 // how far solid backs run away from play
const chute = Math.abs(LOW_X - FIELD_CENTER_X) // 5.9555
/** Single substation slide: height at the lip and rise over run, 35°. */
export const slide = { lip: 0.6886, front: 4.0885, back: 4.7617, slope: 0.7 }
/** Double substation tray: top surface and half size. */
export const tray = { top: 0.9477, x: 8.144, half: [0.2143, 0.1778], z: [1.9144, 3.5686] } as const

/** How far behind the front edge of the trays their frame stops a bumper, metres. */
export const trayStop = 0.024

function substations(side: 1 | -1, name: Alliance): Fixture[] {
  const { box, across, along } = builder(side)
  const x = (a: number, b: number): [number, number] => [chute + a, chute + b]
  const up = (z: number) => slide.lip + slide.slope * (z - slide.front)
  const opening: Part[] = [
    along(
      'chute',
      [
        [slide.front, slide.lip],
        [slide.back, up(slide.back)],
        [slide.back, up(slide.back) - 0.15],
        [slide.front, slide.lip - 0.03],
      ],
      x(-0.305, 0.311),
    ),
    // Clear roof and the panel over the opening.
    along(
      'clear',
      [
        [4.0876, 1.1453],
        [4.5349, 1.4532],
        [4.5349, 1.75],
        [4.0876, 1.75],
      ],
      x(-0.305, 0.311),
    ),
    box('clear', x(-0.305, 0.311), [1.75, 2.07], [4.0876, 4.0876 + depth]),
    box('clear', x(-0.355, -0.305), [0.6, 2.07], [4.0885, 4.77]),
    box('clear', x(0.311, 0.361), [0.6, 2.07], [4.0885, 4.77]),
    // Apron below the lip.
    along(
      'clear',
      [
        [3.9709, 0.4672],
        [4.0746, 0.6467],
        [4.0885, 0.6586],
        [4.0885 + depth, 0.6586],
        [4.0885 + depth, 0.4672],
      ],
      [5.625, 7.81],
    ),
  ]
  return [
    { id: `${name} chute`, parts: opening },
    {
      id: `${name} substation wall`,
      parts: [
        box('clear', [5.6, wall + depth], [0, 0.4826], [rail, rail + depth]),
        box('clear', [chute + 0.361, wall + depth], [0.4826, 2.07], [4.0885, 4.0885 + depth]),
      ],
    },
    {
      id: `${name} shelves`,
      parts: [
        ...tray.z.map((z) =>
          box(
            'plastic',
            [tray.x - tray.half[0], tray.x + tray.half[0]],
            [0.933, tray.top],
            [z - tray.half[1], z + tray.half[1]],
          ),
        ),
        box('metal', [7.915, 8.4], [0.565, 0.933], [1.5257, 3.961]),
        // The frame stands on these. A bumper meets them under the shelf.
        ...[1.526, 3.9].map((z) => box('metal', [7.918, 7.96], [0, 0.565], [z, z + 0.058])),
        ...[1.999, 2.48, 2.961, 3.442].map((z) =>
          box('metal', [7.938, 7.974], [0, 0.565], [z, z + 0.042]),
        ),
        across(
          'clear',
          [
            [7.951, 0],
            [8.274, 0.3265],
            [8.4, 0.3265],
            [8.4, 0],
          ],
          [1.5257, 3.961],
        ),
        box('clear', [8.269, 8.4], [0.3265, 0.565], [1.5257, 3.961]),
        box('clear', [8.2685, 8.2685 + depth], [0.951, 1.981], [1.5257, 3.961]),
        box('clear', [7.913, 8.269], [0.854, 1.342], [2.361, 3.123]),
      ],
    },
  ]
}

function walls(side: 1 | -1, name: Alliance): Fixture {
  const { box } = builder(side)
  return {
    id: `${name} wall`,
    parts: [box('clear', [wall, wall + depth], [0, 1.97], [-rail - depth, 1.5257])],
  }
}

/** Turn about Z that points local X along (x, y), for a slope up to vertical. */
function leaning(x: number, y: number): Pose['rotation'] {
  const c = x / Math.sqrt(x * x + y * y)
  return [0, 0, Math.sign(y) * Math.sqrt((1 - c) / 2), Math.sqrt((1 + c) / 2)]
}

// Charge stations ---------------------------------------------------------

const stationZ = FIELD_CENTER_Z - 1.264507
const deckHalf = 0.6096
export type StationPart = 'deck' | 'near ramp' | 'far ramp'
/**
 * Poses of one charge station's parts for the tilt that terrain.ts works out
 * from the robots on it. Send them to `world.move` as `<alliance> <part>`.
 */
export function stationPoses(name: Alliance, tilt: number): { id: string; pose: Pose }[] {
  const station = stations[name === 'blue' ? 0 : 1]
  const p = stationProfile(tilt)
  const ramp = (r: typeof p.left, id: StationPart) => ({
    id: `${name} ${id}`,
    pose: {
      position: [station.x + r.edgeX, r.edgeY, stationZ] as Vec3,
      rotation: leaning(r.run, -r.edgeY * r.side),
    },
  })
  return [
    {
      id: `${name} deck`,
      pose: { position: [station.x + p.x, p.y, stationZ], rotation: turn([0, 0, 1], p.tilt) },
    },
    ramp(p.left, 'near ramp'),
    ramp(p.right, 'far ramp'),
  ]
}
function chargeStation(name: Alliance): Fixture[] {
  const width = 1.2258
  const long = Math.hypot(stationProfile(0).right.run, deckHeight)
  const parts: Record<string, Part> = {
    deck: {
      surface: 'deck',
      shape: { type: 'box', half: [deckHalf, 0.1, width] },
      at: [0, -0.1, 0],
    },
    'near ramp': {
      surface: 'deck',
      shape: { type: 'box', half: [long / 2, 0.03, width] },
      at: [-long / 2, -0.03, 0],
    },
    'far ramp': {
      surface: 'deck',
      shape: { type: 'box', half: [long / 2, 0.03, width] },
      at: [long / 2, -0.03, 0],
    },
  }
  return stationPoses(name, 0).map(({ id, pose }) => ({
    id,
    moving: true,
    at: pose.position,
    rotation: pose.rotation,
    parts: [parts[id.slice(name.length + 1)]],
  }))
}
// Estimates for the station's own weight. Tilting raises the deck on the pin of
// the loaded side, so this weight is what holds it level and brings it back.
const deckMass = 85 // kg
const rampMass = 9
export const stationJoint = (name: Alliance) => `${name} station`
export const linkages: Linkage[] = alliances.map((name) => ({
  id: stationJoint(name),
  parts: Object.fromEntries(
    stationPoses(name, 0).map(({ id }, i) => [
      id,
      (tilt: number) => stationPoses(name, tilt)[i].pose,
    ]),
  ),
  masses: [
    { part: `${name} deck`, mass: deckMass, at: [0, -0.05, 0] },
    { part: `${name} near ramp`, mass: rampMass, at: [-0.2, -0.03, 0] },
    { part: `${name} far ramp`, mass: rampMass, at: [0.2, -0.03, 0] },
  ],
  inertia: 22, // kg m² about the hinge
  damping: 40, // N m s/rad
  friction: 5, // N m
  min: -maxTilt,
  max: maxTilt,
  restitution: 0.15,
}))
function cableBump(side: 1 | -1): Part {
  return builder(side).across(
    'plastic',
    [
      [4.384326 - cable.halfWidth, 0],
      [4.384326 - cable.crown, cable.height],
      [4.384326 + cable.crown, cable.height],
      [4.384326 + cable.halfWidth, 0],
    ],
    [cable.minZ - FIELD_CENTER_Z, cable.maxZ - FIELD_CENTER_Z],
  )
}

const floor = builder(1)
export const fixtures: Fixture[] = [
  // The carpet runs on past the field, so a piece thrown out lands and stays out.
  { id: 'carpet', parts: [floor.box('carpet', [-40, 40], [-0.5, 0], [-40, 40])] },
  {
    id: 'guardrail',
    parts: [
      floor.box('clear', [-wall, wall], [0, 0.508], [-rail - 0.12, -rail]),
      floor.box('clear', [-5.6, 5.6], [0, 0.508], [rail, rail + 0.12]),
    ],
  },
  { id: 'cable protectors', parts: [cableBump(1), cableBump(-1)] },
  ...alliances.flatMap((name, i) => {
    const side = i ? -1 : 1
    return [
      ...grid(side, name),
      walls(side, name),
      ...substations(side === 1 ? -1 : 1, name),
      ...chargeStation(name),
    ]
  }),
]

// Scoring -----------------------------------------------------------------

/** How deep a post reaches into a seated cone, from the cone's inside taper. */
const seat =
  cone.flangeHeight +
  ((cone.foot - cone.wall - postRadius) * (cone.crown - cone.flangeHeight)) / (cone.foot - cone.tip)
/** Height of a seated cone's base on each post. */
export const seated = { high: posts[0].top - seat, mid: posts[1].top - seat }
const centerOfCone = 0.1034

/** Region for a node, numbered as in match.ts: row first, then across. */
export const nodeRegion = (alliance: Alliance, id: number) => `${alliance} node ${id}`
function nodes(side: 1 | -1, name: Alliance): Region[] {
  const { place } = builder(side)
  return Array.from({ length: 27 }, (_, id) => {
    const row = Math.floor(id / 9),
      column = id % 3
    const lane = lanes[Math.floor((id % 9) / 3)] + (column - 1) * pitch
    const base = { id: nodeRegion(name, id), dwell: 0.25, clear: true }
    if (row === 2)
      return {
        ...base,
        volume: {
          shape: { type: 'box', half: [0.205, 0.2, pitch / 2] },
          at: place(front + 0.205, 0.2, lane),
        },
      }
    if (column === 1) {
      const s = shelves[1 - row]
      return {
        ...base,
        accepts: ['cube'],
        volume: {
          shape: { type: 'box', half: [(s.to - s.from) / 2, cube.half, laneHalf] },
          at: place(front + (s.from + s.to) / 2, s.top + cube.half, lane),
        },
      }
    }
    return {
      ...base,
      accepts: ['cone'],
      upright: 0.9,
      volume: {
        shape: { type: 'box', half: [0.06, 0.06, 0.06] },
        at: place(front + posts[row].x, seated[posts[row].level] + centerOfCone, lane),
      },
    }
  })
}
export const regions: Region[] = [...nodes(1, 'blue'), ...nodes(-1, 'red')]

// Human players -----------------------------------------------------------

// Down the slide on its side, point first. The cone lies on the edge of its
// flange and the rim of its tip, so its axis dips below the surface's 35°.
function lying(alliance: Alliance) {
  const c = 1 / Math.sqrt(1 + slide.slope ** 2),
    s = slide.slope * c
  const dip = (cone.flange - cone.tip) / cone.height,
    level = Math.sqrt(1 - dip * dip)
  // How far the tip drops per metre of cone.
  const down = s * level + c * dip
  const far = 0.52 // m along the slide from its lip to the flange
  const lift = cone.flange * level + 0.002
  return {
    at: [
      alliance === 'blue' ? LOW_X : 2 * FIELD_CENTER_X - LOW_X,
      slide.lip + far * s + lift * c,
      FIELD_CENTER_Z + slide.front + far * c - lift * s,
    ] as Vec3,
    // Swing the tip over toward the field, which is -Z, and past level.
    rotation: [-Math.sqrt((1 + down) / 2), 0, 0, Math.sqrt((1 - down) / 2)] as Pose['rotation'],
  }
}
export const feeders: Feeder[] = alliances.flatMap((name, i): Feeder[] => {
  const side = i ? 1 : -1
  const { place } = builder(side)
  const { at, rotation } = lying(name)
  return [
    { id: `${name} chute`, piece: 'cone', at, rotation, gate: true },
    // Cubes are thrown through the same opening. Pass the toss to `open`.
    { id: `${name} toss`, piece: 'cube', at: [at[0], 0.92, 5.05], gate: true },
    ...tray.z.flatMap((z, j) =>
      (['cone', 'cube'] as const).map((piece) => ({
        id: `${name} shelf ${j + 1} ${piece}`,
        piece,
        at: place(tray.x - 0.1, tray.top + 0.002 + (piece === 'cube' ? cube.half : 0), z),
      })),
    ),
  ]
})
/** The four staging marks on each side of the centreline, by alliance. */
export const staging = (alliance: Alliance) =>
  [-3.089, -1.8698, -0.6506, 0.5686].map((z) =>
    builder(alliance === 'blue' ? 1 : -1).place(1.203, 0, z),
  )
