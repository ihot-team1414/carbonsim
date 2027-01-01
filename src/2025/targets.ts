// Independent REEFSCAPE practice stations. The ball travels toward -Z.
// X runs along the target face and Y points up. Dimensions in GE-25100
// and GE-25200 are in inches. Convert only at the simulator boundary.
import { atan2, hypot } from '../../shared/physics/rigid/math'
import type { Detail, GameField, GameFixture, ScoringSensor } from '../../shared/game'
import { surfaces, type MaterialId } from '../../shared/materials'
import { cos, gravity, sin, turn, type Vec3 } from '../../shared/physics/rigid'
import type { FieldJoint } from '../../shared/physics/rigid/articulation'

const inch = 0.0254
const v = (x: number, y: number, z: number): Vec3 => [x * inch, y * inch, z * inch]
const sides = [-1, 1]
const black = 0x23242a
const blue = 0x2355cf
const red = 0xd7283c
const box = (
  surface: MaterialId,
  at: Vec3,
  w: number,
  h: number,
  d: number,
  color?: number,
): Detail => ({
  surface,
  at,
  color,
  shape: { type: 'box', half: v(w / 2, h / 2, d / 2) },
})
const bounds = [-3.75, 3.75, -2, 4] as const
const carpet: GameFixture = {
  id: 'carpet',
  parts: [{ at: [0, -0.05, 1], surface: 'carpet', shape: { type: 'box', half: [3.75, 0.05, 3] } }],
}

// X=0 bisects the second Net bay. Z=0 is the near EMT centreline.
const center = (40.19 + 83.125) / 2
const ribs = [6.25, 40.19, 83.125, 126.07, 150.43].map((x) => x - center)
const first = ribs[0],
  last = ribs[ribs.length - 1]
const span = last - first
const mid = (last + first) / 2
const rail = 87.43
const towers = [-center, 167 - center]

// GE-25213 has open, U-shaped ribs. The inner 13.5 in and outer 16.5 in
// radii turn up under the cloth. A ball can roll across the middle of a
// rib. A full-height divider here would make four separate baskets.
function rib(x: number): Detail[] {
  const parts: Detail[] = []
  for (const side of sides) {
    const edge = (t: number) => [
      [84.43 - 13.5 * cos(t), -20 + side * (5 + 13.5 * sin(t))],
      [81.93 - 16.5 * cos(t), -20 + side * (5 + 16.5 * sin(t))],
    ]
    for (let j = 0; j < 6; j++) {
      const strip = [...edge((j * Math.PI) / 12), ...edge(((j + 1) * Math.PI) / 12)]
      const points = sides.flatMap((s) => strip.map(([y, z]) => v(x + s * 0.25, y, z)))
      parts.push({ surface: 'hdpe', color: blue, shape: { type: 'hull', points } })
    }
    parts.push(box('hdpe', v(x, 85.43, -20 + side * 20), 0.5, 7, 3, blue))
  }
  return parts
}

const frame: GameFixture = {
  id: 'Barge',
  parts: [
    ...[0, -40].map((z): Detail => ({
      surface: 'steel',
      at: v(mid, rail, z),
      rotation: turn([0, 0, 1], Math.PI / 2),
      shape: { type: 'cylinder', radius: 0.58 * inch, halfHeight: (span * inch) / 2 },
    })),
    ...ribs.slice(1, -1).flatMap(rib),
    box('polycarbonate', v(first - 0.125, 87.62, -20), 0.25, 26.88, 44),
    box('polycarbonate', v(last + 0.125, 81.62, -20), 0.25, 14.88, 44),
    // The top of the diffuser sits 1.82 in below the unloaded low point.
    box('hdpe', v(mid, 74.1175, -20), span, 0.125, 11.75),
    box('aluminum', v(mid, 68, -20), span, 12, 12.25, 0x608aca),
    ...towers.flatMap((x) => [
      ...sides.flatMap((a) =>
        sides.map((b) => box('aluminum', v(x + a * 5, 32, -20 + b * 5), 1.5, 62, 1.5)),
      ),
      box('aluminum', v(x, 68, -20), 12, 12, 12),
      box('steel', v(x, 0.5, -20), 12, 1, 72, black),
    ]),
  ],
}

const braces: Detail[] = towers.flatMap((x) =>
  sides.flatMap((s) => [
    ...[4, 19, 32, 45, 61].flatMap((y) => [
      box('aluminum', v(x, y, -20 + s * 5), 10, 1.25, 1.25),
      box('aluminum', v(x + s * 5, y, -20), 1.25, 1.25, 10),
    ]),
    {
      ...box('aluminum', v(x, 16, -20 + s * 20), 1.25, hypot(30, 30), 1.25),
      rotation: turn([1, 0, 0], (-s * Math.PI) / 4),
    },
  ]),
)

// A loaded span has a single vertical mode. Each section between the ribs
// sags independently. A light pretension balances its own weight at zero.
const beds: GameFixture[] = []
const joints: FieldJoint[] = []
const mass = 1.4,
  stiffness = 1400
// Circular section fitted to the field mesh. Align the low point with
// the 76 in dimension on the drawing and terminate at the steel rails.
const height = (z: number) =>
  Math.abs(z) === 20 ? rail - 76 : 22.525 - Math.sqrt(22.525 ** 2 - z * z)
for (let i = 1; i < ribs.length; i++) {
  const x = (ribs[i] + ribs[i - 1]) / 2
  const width = ribs[i] - ribs[i - 1]
  const id = 'Net ' + i
  const parts: Detail[] = []
  for (let j = -4; j < 4; j++) {
    const z = j * 5,
      next = z + 5
    const a = height(z),
      b = height(next)
    parts.push({
      ...box(
        'net',
        v(0, (a + b) / 2, (z + next) / 2),
        width,
        0.25,
        hypot(5, b - a) + 0.04,
        0x24459a,
      ),
      rotation: turn([1, 0, 0], -atan2(b - a, 5)),
    })
  }
  beds.push({ id, moving: true, at: v(x, 76, -20), parts })
  joints.push({
    id,
    type: 'slide',
    axis: [0, 1, 0],
    mass,
    min: -(76 - 0.125 - 74.18) * inch,
    max: 0.012,
    stiffness,
    damping: 65,
    rest: (mass * gravity) / stiffness,
  })
}
export const barge: GameField = {
  walls: {
    bounds,
    obstacles: towers.map((x) => [(x - 6) * inch, (x + 6) * inch, -26 * inch, -14 * inch]),
  },
  fixtures: [carpet, frame, ...beds],
  surfaces,
  details: braces,
}
export const bargeJoints = joints
export const netSensors: ScoringSensor[] = [
  {
    id: 'Net',
    type: 'occupancy',
    accepts: ['algae'],
    volume: { at: v(mid, 92, -20), shape: { type: 'box', half: v(span / 2, 20, 20) } },
    contact: { fixtures: beds.map((b) => b.id), viaPiece: true, clear: true },
    dwell: 0.15,
  },
]

// The red Processor mouth is centred at (0,17,0). GE-25110 rolls the ball
// downhill toward -X after it passes through the 28 x 20 in aperture.
const slope = 0.091134,
  angle = atan2(slope, 1)
const rampX = -20.1
const arrayX = -23.227
const dark = (at: Vec3, w: number, h: number, d: number) => box('hdpe', at, w, h, d, black)
function corners(): Detail[] {
  // Four short chords on each 4 in radius, extruded through the faceplate.
  const parts: Detail[] = []
  for (const sx of sides)
    for (const sy of sides)
      for (let i = 0; i < 4; i++) {
        const points: Vec3[] = []
        for (const z of [0, -0.5]) {
          points.push(v(14 * sx, 17 + sy * 10, z))
          for (const k of [i, i + 1]) {
            const t = (k * Math.PI) / 8
            points.push(v(sx * (10 + 4 * cos(t)), 17 + sy * (6 + 4 * sin(t)), z))
          }
        }
        parts.push({ shape: { type: 'hull', points }, surface: 'hdpe', color: black })
      }
  return parts
}

// GE-25108. The clear panel sits behind the black face with a slightly
// offset aperture. Approximate the 1 in corner fillets as square here.
const panel = (x1: number, x2: number, y1: number, y2: number) =>
  box('polycarbonate', v((x1 + x2) / 2, (y1 + y2) / 2, -3.375), x2 - x1, y2 - y1, 0.25)
const fence: Detail[] = [
  ...[32.275, 56].map((y) => box('aluminum', v(0, y, -3.94), 62.5, 1.625, 1.625)),
  ...sides.map((s) => box('aluminum', v(s * 30, 44, -3.94), 1.625, 24, 1.625)),
  ...Array.from({ length: 19 }, (_, i) =>
    box('steel', v((i - 9) * 3, 44, -3.32), 0.15, 23, 0.15, black),
  ),
  ...Array.from({ length: 7 }, (_, i) =>
    box('steel', v(0, 35 + i * 3, -3.26), 60, 0.15, 0.15, black),
  ),
  ...sides.map((s) => box('hdpe', v(s * 23.25, 17, 0.025), 0.25, 29, 0.05, red)),
]
export const processor: GameField = {
  walls: { bounds, obstacles: [[-1.6, 1.6, -0.56, 0]] },
  surfaces,
  fixtures: [
    carpet,
    {
      id: 'Mouth',
      parts: [
        dark(v(0, 4.625, -0.25), 46.25, 4.75, 0.5),
        dark(v(0, 29.375, -0.25), 46.25, 4.75, 0.5),
        ...sides.map((s) => dark(v(s * 18.5625, 17, -0.25), 9.125, 20, 0.5)),
        ...corners(),
        ...sides.flatMap((s) => [
          box('aluminum', v(s * 15, 28.625, -1.375), 1.75, 51.75, 1.75),
          box('polycarbonate', v(s * 42.75, 10, -0.25), 39, 20, 0.5),
          box('aluminum', v(s * 61, 10, -1.375), 1.75, 20, 1.75),
        ]),
        box('aluminum', v(0, 1, -1.375), 48, 2, 1.75),
        box('aluminum', v(0, 6.125, -1.375), 28, 1.75, 1.75),
        box('aluminum', v(0, 27.875, -1.375), 28, 1.75, 1.75),
        // The 3 in mesh blocks a 16 in ball. Use a single collision face.
        { ...box('steel', v(0, 44, -3.35), 63.75, 24.75, 0.2), hidden: true },
      ],
    },
    {
      id: 'Ramp',
      parts: [
        {
          ...dark(
            v(rampX, 5.63262 + slope * rampX - 0.1875 / cos(angle), -12.49),
            71.5,
            0.375,
            17.5,
          ),
          rotation: turn([0, 0, 1], angle),
        },
        panel(-32.2375, -14.1125, 0.125, 29.125),
        panel(13.8875, 15.5125, 0.125, 29.125),
        panel(-14.1125, 13.8875, 0.125, 6.915),
        panel(-14.1125, 13.8875, 27.375, 29.125),
        box('polycarbonate', v(-8.3625, 14.625, -21.625), 47.75, 29, 0.25),
        box('polycarbonate', v(15.6375, 14.625, -12.5), 0.25, 29, 18.5),
        box('polycarbonate', v(-8.3625, 29.25, -12.5), 47.75, 0.25, 18.5),
        {
          ...box('polycarbonate', v(arrayX, 20.677, -12.5), 4.5, 0.125, 11.5),
          rotation: turn([0, 0, 1], (5 * Math.PI) / 180),
        },
      ],
    },
  ],
  details: fence,
}
export const processorSensors: ScoringSensor[] = [
  {
    id: 'Processor',
    type: 'passage',
    accepts: ['algae'],
    gates: [
      // The jaws can project through the face. Require the loose centre to
      // enter over the leading edge of the ramp before it trips the array.
      { at: v(0, 17, -3.74), normal: [0, 0, -1], across: [1, 0, 0], half: [14 * inch, 10 * inch] },
      {
        at: v(arrayX, 12, -12.5),
        normal: [-1, 0, 0],
        across: [0, 0, 1],
        half: [9 * inch, 8.68 * inch],
      },
    ],
  },
]
