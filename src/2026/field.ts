// Build both ends from the same Blue-local measurements. Large surfaces,
// lips and obstructions are physical. Small fittings are drawing-only.
import type { Alliance, Detail, GameField, GameFixture } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import { cos, sin, turn, type Vec3 } from '../../shared/physics/rigid'
import { mix } from '../../shared/physics/rigid/math'
import {
  across,
  along,
  barRadius,
  barX,
  bumpStart,
  center,
  color,
  depotRails,
  ends,
  grade,
  halfHub,
  hub,
  inch,
  length,
  line,
  opening,
  outpost,
  peak,
  rim,
  rungs,
  run,
  throat,
  tower,
  towerBase,
  trench,
  width,
  type Plate,
} from './measurements'
import { armDepth, chuteAngle, chuteDoors, feeders, mouth, sill, wallDepth } from './supply'
import { box, plate, rod, type Assembly } from './stock'
import { poweredReturn, counterNeck, type CounterSettings } from './counter'
import { robot } from './robot'

const black = 0x20252e,
  ink = 0x10141c,
  white = 0xf1f0e9
const dull = 0x737d87,
  silver = 0xc1c6ca
const up: Vec3 = [0, 1, 0]
const sideAxis: Vec3 = [0, 0, 1]
// A graphic texture is unnecessary at this scale. Abstract fiducials give
// the sight lines and plate sizes without embedding any logos or images.
function marker(x: number, y: number, z: number, angle: number, id: number) {
  const bits: Detail[] = []
  const tile = (depth: number, row: number, col: number, size: number, paint: number) => {
    const c = cos(angle),
      s = sin(angle)
    bits.push(
      box(
        [x + c * depth - s * col, y + row, z + s * depth + c * col],
        [0.002, size, size],
        'vinyl',
        paint,
        turn(up, -angle),
      ),
    )
  }
  tile(0, 0, 0, 8.125 * inch, white)
  tile(0.0014, 0, 0, 6.5 * inch, ink)
  for (let row = 0; row < 5; row++)
    for (let col = 0; col < 5; col++)
      if ((id * 31 + row * 13 + col * 11 + row * col * 3) % 7 < 3)
        tile(0.0028, (row - 2) * 0.022, (col - 2) * 0.022, 0.0221, white)
  return bits
}

// The number facing the field is readable even when the Alliance bars
// pulse. Simulated numbers match the six robots assigned by Match.
function stationSign(side: Alliance, slot: number, z: number, details: Detail[]) {
  const segments = [
    'abcdef',
    'bc',
    'abdeg',
    'abcdg',
    'bcfg',
    'acdfg',
    'acdefg',
    'abc',
    'abcdefg',
    'abcdfg',
  ]
  const number = String(robot.team + slot + (side === 'red' ? 3 : 0))
  const strokes = [
    [0, 0.057],
    [0.029, 0.029],
    [0.029, -0.029],
    [0, -0.057],
    [-0.029, -0.029],
    [-0.029, 0.029],
    [0, 0],
  ]
  details.push(box([-0.06, 2.073, z], [0.1, 0.176, 0.455], 'abs', ink))
  for (let i = 0; i < number.length; i++)
    for (const c of segments[Number(number[i])]) {
      const [u, v] = strokes[c.charCodeAt(0) - 97]
      details.push(
        box(
          [-0.008, 2.073 + v, z + (1.5 - i) * 0.096 - u],
          u ? [0.006, 0.05, 0.011] : [0.006, 0.011, 0.049],
          'abs',
          color[side],
        ),
      )
    }
}
function perimeter({ parts, detail }: Assembly) {
  parts.push(box([length / 2, -0.04, center], [length, 0.08, width], 'carpet'))
  detail.push(box([length / 2, 0.001, center], [2 * inch, 0.002, width], 'gaffer', white))
  for (const z of [0, width]) {
    const s = z === 0 ? -1 : 1
    parts.push(box([length / 2, 0.254, z + s * 0.008], [length, 0.508, 0.016], 'polycarbonate'))
    for (const y of [0.025, 0.483])
      parts.push(box([length / 2, y, z + s * 0.02], [length, 0.05, 0.045], 'aluminum'))
    for (let i = 0; i < 19; i++) {
      const x = (i * length) / 18
      detail.push(box([x, 0.25, z + s * 0.038], [0.039, 0.49, 0.04], 'aluminum', dull))
      if (i % 2 === 1) {
        detail.push(box([x, 0.013, z + s * 0.18], [0.32, 0.026, 0.33], 'steel', dull))
        detail.push(rod([x, 0.029, z + s * 0.32], [x, 0.398, z + s * 0.056], 0.017))
        detail.push(box([x, 0.029, z + s * 0.225], [0.26, 0.004, 0.075], 'gaffer', 0xebac35))
      }
    }
    for (const x of [2.78, length - 2.78]) {
      for (const k of [-1, 1]) {
        const end = x + k * 19 * inch
        detail.push(box([end, 0.258, z + s * 0.044], [0.044, 0.516, 0.065], 'steel'))
        detail.push(box([end, 0.442, z + s * 0.074], [0.11, 0.06, 0.034], 'rubber'))
      }
      detail.push(box([x, 0.506, z + s * 0.023], [38 * inch, 0.016, 0.048], 'abs', black))
    }
  }
}

// Practice catch trays sit outside the welded guardrails. A low miss can
// roll back over the rail. A shot that clears the screen stays out.
function catches({ parts, detail }: Assembly) {
  // The viewer already draws the venue slab (shared/view/ground.ts).
  // Give high misses the same physical floor without drawing it twice.
  parts.push({ ...box([length / 2, -0.075, center], [60, 0.08, 50], 'granite'), hidden: true })
  const depth = 0.48,
    low = 0.52,
    high = 0.79,
    screen = 2.4
  for (const z of [0, width]) {
    const k = z === 0 ? -1 : 1
    const far = z + k * depth
    parts.push(
      plate(
        [
          [0, low, z],
          [0, high, far],
          [0, high - 0.016, far],
          [0, low - 0.016, z],
        ],
        [length, 0, 0],
        'polycarbonate',
      ),
    )
    parts.push(
      box([length / 2, (high + screen) / 2, far], [length, screen - high, 0.016], 'acrylic'),
    )
    for (const x of [0, length]) {
      parts.push(
        box([x, (low + screen) / 2, z + (k * depth) / 2], [0.016, screen - low, depth], 'acrylic'),
      )
    }
    detail.push(rod([0, high, far], [length, high, far], 0.009, 'aluminum', dull))
    for (let i = 0; i <= 6; i++) {
      const x = (length * i) / 6
      detail.push(
        rod([x, 0.025, far + k * 0.012], [x, screen, far + k * 0.012], 0.009, 'aluminum', dull),
      )
    }
  }
  for (const x of [0, length])
    parts.push(box([x, (1.98 + screen) / 2, center], [0.016, screen - 1.98, width], 'acrylic'))
}

function stations({ parts, detail }: Assembly, side: Alliance) {
  const paint = color[side]
  const gaps = [
    0,
    (tower - 24.625 * inch) / 2,
    tower - 24.625 * inch,
    tower + 24.625 * inch,
    width - 49.84 * inch,
    width,
  ]
  for (const [slot, i] of [0, 1, 3].entries()) {
    const z = (gaps[i] + gaps[i + 1]) / 2,
      w = gaps[i + 1] - gaps[i]
    parts.push(box([-0.02, 0.467, z], [0.04, 0.934, w], 'aluminum', silver))
    parts.push(box([-0.011, 1.468, z], [0.022, 1.068, w], 'polycarbonate'))
    detail.push(box([0.001, 1.013, z], [0.004, 0.152, w - 0.03], 'vinyl', white))
    detail.push(box([0.003, 0.945, z], [0.005, 0.018, w - 0.03], 'vinyl', paint))
    detail.push(box([-0.036, 1.997, z], [0.074, 0.042, w], 'aluminum'))
    detail.push(box([-0.19, 0.993, z], [12.25 * inch, 0.024, 69 * inch], 'aluminum'))
    detail.push(box([-0.19, 1.006, z], [0.051, 0.003, 54 * inch], 'nylon', black))
    for (const sign of [-1, 1]) {
      detail.push(rod([-0.32, 0.98, z + sign * 0.66], [-0.04, 0.68, z + sign * 0.66], 0.012))
      for (const y of [0.11, 0.8])
        detail.push(rod([0, y, z + sign * 0.8], [0.008, y, z + sign * 0.8], 0.014, 'steel', dull))
      detail.push(box([-0.226, 1.025, z + sign * 0.763], [0.121, 0.049, 0.089], 'abs', black))
      detail.push(
        rod(
          [-0.226, 1.05, z + sign * 0.763],
          [-0.226, 1.083, z + sign * 0.763],
          0.027,
          'abs',
          sign < 0 ? 0xd72424 : 0xd5a62a,
        ),
      )
      detail.push(box([-0.307, 1.012, z + sign * 0.549], [0.052, 0.021, 0.027], 'aluminum', dull))
    }
    stationSign(side, slot, z, detail)
    detail.push(rod([-0.065, 2.15, z], [-0.065, 2.23, z], 0.013, 'steel'))
    for (const [k, tint] of [0xb9781a, paint, paint].entries())
      detail.push({
        ...rod([-0.065, 2.23 + k * 0.071, z], [-0.065, 2.293 + k * 0.071, z], 0.035, 'abs', tint),
        light: k ? side + '-enabled' : undefined,
      })
  }
  for (const z of gaps) detail.push(box([-0.046, 1, z], [0.087, 2, 0.055], 'aluminum'))
  // Both openings in the outpost are real, including the central divider.
  const top = sill + 7 * inch
  const lower = 1.88 * inch
  for (const [a, b] of [
    [0, lower],
    [lower + 7 * inch, sill],
    [top, 1.14],
  ])
    parts.push(
      box([-wallDepth / 2, (a + b) / 2, outpost], [wallDepth, b - a, mouth], 'hdpe', black),
    )
  for (const [a, b] of [
    [gaps[4], outpost - mouth / 2],
    [outpost + mouth / 2, width],
  ])
    parts.push(box([-0.02, 0.57, (a + b) / 2], [0.04, 1.14, b - a], 'hdpe', black))
  parts.push(rod([-0.018, lower, outpost], [-0.018, lower + 7 * inch, outpost], 0.021, 'steel'))
  parts.push(
    box([-0.018, 1.56, (gaps[4] + width) / 2], [0.036, 0.84, width - gaps[4]], 'polycarbonate'),
  )
  detail.push(
    ...marker(0.003, 0.5525, outpost, 0, 29),
    ...marker(0.003, 0.5525, outpost - 17 * inch, 0, 30),
  )
  const slope = turn(sideAxis, -chuteAngle)
  const far = wallDepth + 0.9 * cos(chuteAngle)
  const high = sill + 0.9 * sin(chuteAngle)
  const edge = outpost - mouth / 2
  parts.push(
    plate(
      [
        [-wallDepth, sill, edge],
        [-far, high, edge],
        [-far, high - 0.015, edge],
        [-wallDepth, sill - 0.015, edge],
      ],
      [0, 0, mouth],
      'chute',
      silver,
    ),
  )
  for (const k of [-1, 1]) {
    parts.push(
      box(
        [-0.43, sill + 0.212, outpost + k * 0.412],
        [0.907, 0.213, 0.016],
        'polycarbonate',
        undefined,
        slope,
      ),
    )
    parts.push(box([-0.478, 0.103, outpost + k * 0.458], [0.956, 0.206, 0.013], 'polycarbonate'))
    detail.push(box([-0.47, 0.208, outpost + k * 0.458], [0.95, 0.016, 0.02], 'aluminum'))
  }
  parts.push(box([-0.955, 0.103, outpost], [0.015, 0.206, 0.929], 'polycarbonate'))
  detail.push(box([-0.335, 0.801, outpost], [0.051, 0.008, 0.787], 'gaffer', paint, slope))
  detail.push(box([-0.33, 0.003, outpost], [0.051, 0.006, 0.915], 'gaffer', paint))
  detail.push(box([-0.037, 0.7, outpost], [0.063, 0.027, 0.884], 'hdpe', paint))
  detail.push(box([-0.035, 0.909, outpost], [0.066, 0.034, 0.884], 'hdpe', paint))
  detail.push(box([-0.64, 0.002, gaps[4] / 2], [0.051, 0.004, gaps[4]], 'gaffer', white))
  detail.push(box([-1.24, 0.002, gaps[4]], [2.38, 0.004, 0.051], 'gaffer', paint))
  parts.push(box([-1.22, -0.028, center], [2.44, 0.05, width + 0.16], 'carpet', 0x414448))
}

function towerAndDepot({ parts, detail }: Assembly, side: Alliance) {
  const paint = color[side],
    w = 49.25 * inch
  parts.push(box([-0.022, 0.994, tower], [0.044, 1.988, w], 'hdpe', black))
  const steel = ({ at: [x, y, z], length, width }: Plate, color: number) =>
    box([x, y / 2, z], [length, y, width], 'steel', color)
  parts.push(steel(towerBase, black))
  detail.push(box([0.002, 1.406, tower], [0.006, 0.63, w - 0.13], 'vinyl', 0x354353))
  detail.push(box([0.007, 1.403, tower], [0.005, 0.055, w - 0.13], 'vinyl', paint))
  detail.push(
    ...marker(0.004, 0.5525, tower, 0, 31),
    ...marker(0.004, 0.5525, tower - 17 * inch, 0, 32),
  )
  for (const n of [-1, 1]) {
    const z = tower + n * 16.875 * inch
    parts.push(box([barX, 0.916, z], [3.51 * inch, 1.832, 1.5 * inch], 'steel', paint))
    parts.push(box([0.516, 0.89, z], [1.015, 1.75 * inch, 0.04], 'aluminum'))
    parts.push(rod([0.024, 0.89, tower + n * 0.032], [0.535, 0.89, z], 0.02))
    detail.push(box([barX, 0.014, z], [0.16, 0.018, 0.114], 'steel', dull))
    detail.push(box([0.013, 0.888, z], [0.022, 0.301, 0.132], 'steel', dull))
    detail.push(
      plate(
        [
          [0.016, 0.726, z],
          [0.016, 0.877, z],
          [0.235, 0.877, z],
        ],
        [0, 0, n * 0.008],
        'aluminum',
      ),
    )
    for (const y of [0.072, 0.48, 0.91, 1.38, 1.805])
      detail.push(rod([barX + 0.044, y, z], [barX + 0.05, y, z], 0.007, 'steel'))
    for (const y of rungs)
      detail.push(rod([barX, y, z + n * 0.02], [barX, y, z + n * 0.034], 0.027, 'steel', dull))
  }
  for (const rail of depotRails) parts.push(steel(rail, paint))
  detail.push(box([line - inch, 0.001, center], [2 * inch, 0.002, width], 'gaffer', paint))
}

function crossings({ parts, detail }: Assembly, paint: number) {
  for (const k of [-1, 1]) {
    const z = center + k * (halfHub + 36.5 * inch),
      span = 73 * inch
    for (const dir of [-1, 1]) {
      const x = hub + dir * run,
        low = peak - run * grade
      const near = z - span / 2
      parts.push(
        plate(
          [
            [x, low, near],
            [hub, peak, near],
            [hub, 0, near],
            [x, 0, near],
          ],
          [0, 0, span],
          'texturedHdpe',
          paint,
        ),
      )
      for (const u of [0.08, 0.5, 0.92])
        for (const v of [0.022, 0.35, 0.65, 0.978]) {
          const px = hub + dir * run * u,
            py = peak - u * (peak - low),
            pz = near + v * span
          detail.push(rod([px, py - 0.002, pz], [px, py + 0.002, pz], 0.007, 'steel', dull))
        }
      detail.push(rod([x, low, near], [x, low, near + span], 0.003, 'aluminum', dull))
    }
    // GE-26200 support occupies the space between the opening and the ramp.
    const edge = k < 0 ? trench : width - trench
    const dz = bumpStart - trench
    const base = edge - k * dz
    const shade = k < 0 ? 0x262b32 : paint
    parts.push(
      plate(
        [
          [hub - halfHub, 0, edge],
          [hub - halfHub, 0.185, edge],
          [hub - 0.14, 0.52, edge],
          [hub + 0.14, 0.52, edge],
          [hub + halfHub, 0.185, edge],
          [hub + halfHub, 0, edge],
        ],
        [0, 0, -k * dz],
        'hdpe',
        paint,
      ),
    )
    const clear = 22.25 * inch
    const armCenter = edge + (k * trench) / 2
    parts.push(box([hub, clear + 0.048, armCenter], [0.098, 0.096, trench], 'steel', paint))
    parts.push(box([hub, 0.552, edge - (k * dz) / 2], [0.24, 0.22, dz], 'steel', shade))
    detail.push(box([hub, 0.696, edge - (k * dz) / 2], [0.16, 0.08, 0.194], 'steel', dull))
    detail.push(
      rod(
        [hub - 0.14, 0.75, edge - (k * dz) / 2],
        [hub + 0.14, 0.75, edge - (k * dz) / 2],
        0.019,
        'rubber',
      ),
    )
    for (const dir of [-1, 1]) {
      const x = hub + 0.038 * dir
      detail.push(box([x, 0.869, armCenter], [0.012, 0.3, 0.25], 'aluminum'))
      detail.push(
        ...marker(
          x + dir * 0.009,
          0.889,
          armCenter,
          dir > 0 ? 0 : Math.PI,
          k * dir === 1 ? 17 : 28,
        ),
      )
      for (const y of [0.055, 0.145])
        for (const v of [0.06, 0.19, 0.31])
          detail.push(
            rod(
              [hub + dir * v, y, edge],
              [hub + dir * v, y, edge + k * 0.006],
              0.008,
              'steel',
              dull,
            ),
          )
      detail.push(
        rod(
          [hub + dir * 0.485, 0.221, base],
          [hub + dir * 0.08, 0.522, base],
          0.014,
          'steel',
          dull,
        ),
      )
    }
    // Bolted feet carry the marker above the crossbeam. Keep the clear
    // height under the trench unchanged.
    for (const offset of [-0.085, 0.085]) {
      const z = armCenter + offset
      detail.push(
        box([hub, 0.695, z], [0.048, 0.082, 0.032], 'aluminum', dull),
        box([hub, 0.664, z], [0.094, 0.009, 0.048], 'steel'),
        rod([hub - 0.028, 0.707, z], [hub + 0.028, 0.707, z], 0.006, 'pin'),
      )
    }
    parts.push(box([hub, 0.875, armCenter], [0.08, 0.294, 0.251], 'aluminum'))
  }
}

// GE-26304. A 5° HDPE roof surrounds the clear funnel. Use the intersections
// of the straight edges in FE-2026, omitting the small corner radii. The
// offset opening is larger than the horizontal aluminium throat beneath it.
function hubRoof(paint: number) {
  const angle = (5 * Math.PI) / 180,
    slope = sin(angle) / cos(angle)
  const point = (x: number, z: number): Vec3 => [
    hub + x * inch,
    (60.125 - slope * (x + 23.5)) * inch,
    center + z * inch,
  ]
  const depth: Vec3 = [-0.25 * inch * sin(angle), -0.25 * inch * cos(angle), 0]
  const roof: Detail[] = []
  for (const side of [-1, 1]) {
    const front = point(-18.0041, side * 18.0041)
    const rear = point(19.9197, side * 19.9197)
    const u = point(-7.90759, side * 13.73184)
    const v = point(7.49607, side * 12.95378)
    roof.push(
      plate([point(-16.32673, 0), u, front, point(-18.0041, 0)], depth, 'hdpe', paint),
      plate([u, v, rear, front], depth, 'hdpe', paint),
      plate([v, point(14.56277, 0), point(19.9197, 0), rear], depth, 'hdpe', paint),
    )
  }
  return roof
}

// GE-26309/10/11. The ⅛ inch diffusers run from the top of the walls
// to the underside of the roof. Omit the narrow slots for fasteners.
function diffusers({ parts }: Assembly) {
  const point = (x: number, y: number, z: number): Vec3 => [
    hub + x * inch,
    y * inch,
    center + z * inch,
  ]
  const base = (end: number, side: number) => point(end * 23.26378, 50.125, side * 23.27378)
  for (const s of [-1, 1]) {
    const top = (z: number) =>
      s < 0 ? point(-18.02589, 59.39512, z * 18.01008) : point(19.89791, 56.07722, z * 19.91309)
    parts.push(
      plate(
        [base(s, -1), base(s, 1), top(1), top(-1)],
        [s * 0.10882 * inch, 0.06151 * inch, 0],
        'hdpe',
      ),
      plate(
        [
          base(-1, s),
          base(1, s),
          point(19.89146, 56.07008, s * 19.90577),
          point(-18.03173, 59.40334, s * 18.01741),
        ],
        [0, 0.06161 * inch, s * 0.10876 * inch],
        'hdpe',
      ),
    )
  }
}

// The light cases behind the diffusers block the gap between the
// roof riser and the frame (Field Manual v6, steps 35–41).
function roofSupports({ parts }: Assembly) {
  for (const s of [-1, 1]) {
    parts.push(
      // STEP Light Assembly, case envelope without the cable plugs.
      // Use the rigid case as an aluminium approximation.
      box(
        [hub + 0.18597 * inch, 52.50428 * inch, center + s * 15.61175 * inch],
        [39.4375 * inch, 2.43 * inch, 2.275 * inch],
        'aluminum',
        black,
        turn([1, 0, 0], (-s * 20 * Math.PI) / 180),
      ),
      box(
        [hub + s * 19.52003 * inch, 48.63583 * inch, center + s * 0.05025 * inch],
        [2.43 * inch, 2.275 * inch, 39.4375 * inch],
        'aluminum',
        black,
        turn([0, 0, 1], (-s * 30 * Math.PI) / 180),
      ),
    )
  }
}

function goal(a: Assembly, end: Alliance, counter: CounterSettings) {
  const { parts, detail } = a
  const paint = color[end],
    h = halfHub,
    back = hub + h
  poweredReturn(a, counter)
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2,
      c = cos(angle),
      s = sin(angle)
    const face = (along: number, y: number, offset: number): Vec3 => [
      hub + c * along - s * offset,
      y,
      center + s * along + c * offset,
    ]
    const surround = (at: Vec3, w: number, height: number, tint: number) =>
      box(at, [0.006, height, w], 'vinyl', tint, turn(up, -angle))
    detail.push(surround(face(h + 0.002, 0.461, 0), 1.045, 0.508, 0x394b59))
    detail.push(surround(face(h + 0.006, 0.462, 0), 0.992, 0.418, 0x2a3946))
    detail.push(surround(face(h + 0.01, 0.464, 0), 0.78, 0.055, paint))
    for (const j of [0, 1])
      detail.push(
        ...marker(...face(h + 0.009, 44.25 * inch, -14 * inch * j), angle, 18 + 2 * i + j),
      )
    for (const k of [-1, 1]) {
      detail.push(
        box(
          face(h + 0.004, 0.61, k * (h - 0.024)),
          [0.01, 1.195, 0.021],
          'abs',
          ink,
          turn(up, -angle),
        ),
      )
      for (const y of [0.056, 0.414, 0.784, 1.188])
        detail.push(
          rod(
            face(h + 0.009, y, k * (h - 0.025)),
            face(h + 0.016, y, k * (h - 0.025)),
            0.008,
            'steel',
          ),
        )
      detail.push(
        rod(face(h + 0.013, 0.133, 0), face(h + 0.013, 0.036, k * 0.545), 0.009, 'aluminum', dull),
      )
    }
    detail.push(surround(face(h + 0.012, 1.231, 0), 1.16, 0.039, ink))
  }

  // Six trapezoidal sheets meet at the corners of the aperture. A capsule
  // or a solid prism here would reject good shots through the centre.
  const point = (i: number, a: number, y: number): Vec3 => {
    const angle = (i * Math.PI) / 3,
      r = (a * 2) / Math.sqrt(3)
    return [hub + cos(angle) * r, y, center + sin(angle) * r]
  }
  // Extend each hexagon edge into a sector of a rectangular plate.
  // Four of the six sectors include a corner of the rectangle.
  const sector = (i: number, u: Vec3, v: Vec3, width: number, depth: number, y: number) => {
    const outer = (point: Vec3): Vec3 => {
      const dx = point[0] - hub,
        dz = point[2] - center
      const f = 1 / Math.max(Math.abs(dx) / width, Math.abs(dz) / depth)
      return [hub + dx * f, y, center + dz * f]
    }
    const vertices = [u, v, outer(v), outer(u)]
    if (i % 3 !== 1) {
      const angle = ((i + 0.5) * Math.PI) / 3
      vertices.push([
        hub + Math.sign(cos(angle)) * width,
        y,
        center + Math.sign(sin(angle)) * depth,
      ])
    }
    return vertices
  }
  const roof = hubRoof(paint)
  const bottom = 11.914689 * inch
  for (let i = 0; i < 6; i++) {
    const a = point(i, opening, rim),
      b = point(i + 1, opening, rim)
    const c = point(i + 1, bottom, 56.5 * inch),
      d = point(i, bottom, 56.5 * inch)
    const angle = ((i + 0.5) * Math.PI) / 3
    parts.push(
      plate(
        [a, b, c, d],
        [
          ((0.003 * Math.sqrt(3)) / 2) * cos(angle),
          -0.0015,
          ((0.003 * Math.sqrt(3)) / 2) * sin(angle),
        ],
        'thinPolycarbonate',
      ),
    )
    // The ⅛ inch base projects ¼ inch inside the lower sheet edge.
    const u = point(i, counterNeck, throat),
      v = point(i + 1, counterNeck, throat)
    parts.push(
      plate(sector(i, u, v, 15 * inch, 13.5 * inch, throat), [0, -0.125 * inch, 0], 'aluminum'),
    )
    detail.push(rod(a, d, 0.007, 'steel', dull))
    detail.push({
      ...rod(
        point(i, opening + 0.003, rim - 0.014),
        point(i + 1, opening + 0.003, rim - 0.014),
        0.007,
        'abs',
        ink,
      ),
      light: end + '-hub-' + i,
    })
    parts.push(roof[i])
    for (let k = 1; k < 5; k++)
      detail.push({
        shape: { type: 'ball', radius: 0.006 },
        at: mix(a, b, k / 5),
        surface: 'steel',
        color: dull,
      })
  }
  // The backstop kills most normal speed but can still redirect a long shot.
  const nx = back + 10.26 * inch,
    nw = (58.41 * inch) / 2,
    top = 120.36 * inch,
    low = 1.655
  parts.push(box([nx, (top + low) / 2, center], [0.012, top - low, 2 * nw], 'net', 0x343d47))
  for (const k of [-1, 1]) {
    const z = center + k * nw
    parts.push(rod([nx, 1.265, z], [nx, top, z], 0.013))
    parts.push(rod([hub, 1.26, z], [nx, top, z], 0.013))
    parts.push(rod([hub + 0.455, 1.26, z], [nx - 0.155, top - 0.337, z], 0.012))
    parts.push(
      plate(
        [
          [hub + 0.183, low, z],
          [nx, top, z],
          [nx, low, z],
        ],
        [0, 0, -k * 0.009],
        'net',
        0x343d47,
      ),
    )
    detail.push(rod([hub, 1.255, center + k * h], [hub, 1.255, z], 0.017, 'steel'))
    detail.push(rod([hub, 1.258, z], [nx, 1.258, z], 0.017, 'steel'))
    detail.push(rod([hub + 0.183, low, z], [nx, low, z], 0.012, 'nylon', ink))
  }
  for (const y of [low, top]) parts.push(rod([nx, y, center - nw], [nx, y, center + nw], 0.013))

  // GE-26317-04. A ball bouncing off the deck can strike the underside
  // of either square frame tube. Append the frame to keep the existing
  // counter and funnel colliders in their original registration order.
  const inner = 21.51378 * inch,
    tube = 1.75 * inch
  for (const side of [-1, 1])
    parts.push(
      box(
        [hub, 48 * inch + tube / 2, center + side * (inner + tube / 2)],
        [2 * inner, tube, tube],
        'aluminum',
      ),
    )
  diffusers(a)
  roofSupports(a)
}

export function arena(counter: CounterSettings = {}): GameField {
  const fixtures: GameFixture[] = [],
    details: Detail[] = []
  const obstacles: [number, number, number, number][] = []
  function assembly(id: string, end: Alliance, fill: (a: Assembly) => void) {
    const a: Assembly = { parts: [], detail: [] }
    fill(a)
    const mirrored = end === 'red'
    fixtures.push({
      id,
      parts: a.parts,
      ...(a.rollers && { rollers: a.rollers }),
      ...(a.rollerDrives && { rollerDrives: a.rollerDrives }),
      at: mirrored ? [length, 0, width] : [0, 0, 0],
      rotation: turn(up, mirrored ? Math.PI : 0),
    })
    for (const item of a.detail) details.push({ ...item, fixture: id })
  }
  assembly('carpet', 'blue', perimeter)
  assembly('catch-trays', 'blue', catches)
  for (const end of ends) {
    assembly(end + '-wall', end, (a) => stations(a, end))
    assembly(end + '-tower', end, (a) => towerAndDepot(a, end))
    assembly(end + '-hub', end, (a) => goal(a, end, counter))
    assembly(end + '-crossings', end, (a) => crossings(a, color[end]))
    const id = end + '-door',
      { position, rotation } = chuteDoors(0)[id]
    fixtures.push({
      id,
      moving: true,
      at: position,
      rotation,
      parts: [
        box([0, 0, mouth / 2], [armDepth, 0.048, mouth], 'hdpe', color[end]),
        rod([-0.017, 0, 0], [0.021, 0, 0], 0.035, 'aluminum'),
      ],
    })
    details.push({ ...rod([0.021, 0, 0], [0.027, 0, 0], 0.014, 'steel', dull), fixture: id })
    rungs.forEach((y, i) =>
      assembly(end + '-rung-' + i, end, ({ parts }) => {
        parts.push(
          rod(
            [barX, y, tower - halfHub],
            [barX, y, tower + halfHub],
            barRadius,
            'steel',
            color[end],
          ),
        )
      }),
    )
    const obstacle = (x: number, z: number, a: number, b: number) => {
      const u = along(end, x),
        v = across(end, z)
      obstacles.push([u - a, u + a, v - b, v + b])
    }
    obstacle(hub, center, halfHub, halfHub)
    for (const k of [-1, 1]) {
      obstacle(
        hub,
        center + k * (center - (bumpStart + trench) / 2),
        halfHub,
        (bumpStart - trench) / 2,
      )
      obstacle(barX, tower + k * 16.875 * inch, (3.51 * inch) / 2, 0.75 * inch)
    }
  }
  return {
    fixtures,
    details,
    feeders,
    walls: { bounds: [0, length, 0, width], obstacles },
    rate: 60,
    sweptBalls: true,
    surfaces,
    robot: surfaces.bumper,
  }
}
export const field = arena()
