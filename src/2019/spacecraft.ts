// All craft surfaces are built in local coordinates. The same planes locate
// the reflective targets, contact strips, cargo pockets and driver waypoints.
import type { Alliance } from '../../shared/game'
import { cos, sin, turn, type FieldJointSpec, type Vec3 } from '../../shared/physics/rigid'
import { multiply, rotate } from '../../shared/physics/rigid/math'
import { alignment, reflectors } from './arena'
import {
  black,
  box,
  charcoal,
  face,
  hull,
  paint,
  profile,
  rail,
  silver,
  stripe,
  tube,
  white,
  type Assembly,
  type Build,
} from './fabrication'
import {
  bays,
  bore,
  direction,
  fromWall,
  hatchHeight,
  heading,
  inch,
  length,
  middle,
  panelRadius,
  panelY,
  pitch,
  point,
  portHeight,
  rocket,
  rocketId,
  ship,
  sides,
  thickness,
  wings,
  type Bay,
  type Wing,
} from './layout'
import { annulus } from './pieces'

export const hookId = (bay: Bay) => bay.id + '-hooks'
export const floorId = (bay: Bay) => bay.id + '-floor'
const axisX = turn([0, 0, 1], Math.PI / 2)
const tapeFace = 0.006
export const panelSeat = tapeFace + thickness / 2

function hatch(build: Build, bay: Bay) {
  const isShip = bay.craft === 'ship'
  const h = panelY(bay)
  const frame = face(build, bay.id, bay)
  const color = isShip ? paint[bay.side] : white
  const low = isShip ? 8 * inch : h - 0.3175
  const high = isShip ? ship.lip : h + 0.3175
  const half = isShip ? ship.span / 2 : rocket.depth / sin(rocket.slope) / 2
  const opening = 8.25 * inch
  const hook = face(build, hookId(bay), bay, h)
  for (const s of wings) {
    frame.add(
      box(
        [-0.006, (low + high) / 2, (s * (half + opening)) / 2],
        [0.012, high - low, half - opening],
        'hdpe',
        color,
      ),
    )
    for (const edge of wings) {
      const y = edge > 0 ? high : low
      frame.add(
        profile(
          -0.006,
          0.012,
          [
            [y, s * opening],
            [y, s * 0.102],
            [h + edge * 0.187, s * 0.102],
            [h + edge * 0.11, s * 0.182],
            [h + edge * 0.05, s * opening],
          ],
          'hdpe',
          color,
        ),
      )
      frame.trim(
        tube(
          [0.003, y - edge * 0.025, s * (half - 0.024)],
          0.0065,
          0.008,
          'steel',
          charcoal,
          axisX,
        ),
        tube([0.003, y - edge * 0.025, s * 0.126], 0.005, 0.008, 'steel', silver, axisX),
      )
    }
    hook.add(
      box(
        [tapeFace / 2, 0, s * (opening + inch)],
        [tapeFace, 10 * inch, 2 * inch],
        'nylon',
        0x27272c,
      ),
    )
    if (isShip)
      for (let index = 0; index < 3; index++)
        frame.trim(
          tube(
            [0.0095, (13 + 5.5 * index) * inch, s * 0.267],
            0.0079,
            0.019,
            'steel',
            silver,
            axisX,
          ),
        )
  }
  // Recessed backstops behind the rectangular extensions to the round hole.
  frame.add(box([-0.077, high - 0.044, 0], [0.014, 0.088, 0.2], 'hdpe', silver))
  if (isShip) frame.add(box([-0.077, low + 0.032, 0], [0.014, 0.063, 0.2], 'hdpe', silver))
  if (!bay.level) {
    alignment(frame, isShip ? (bay.end < 0 ? 0.187 : 0.132) : 0)
    reflectors(frame, 31.5 * inch)
  }
  if (bay.blank) {
    // Null panels carry white tape, and are permanently bolted to the ship.
    const blank = build(
      bay.id + '-null',
      point(bay, panelSeat, h),
      multiply(heading(bay.yaw), axisX),
    )
    for (const sector of annulus(bore, panelRadius, thickness, 12))
      blank.add({ ...sector, surface: 'hatch', color: 0xe7b62b })
    for (const s of wings)
      blank.trim(
        box([s * 0.157, -thickness / 2 - 0.001, 0], [0.164, 0.003, 0.052], 'gaffer', 0xfffefa),
      )
    blank.trim({
      shape: { type: 'torus', radius: panelRadius - 0.01, tube: 0.012 },
      surface: 'nylon',
      color: white,
    })
  }
}

// Each floor hinges on its front lip. Magnets hold the back down against a
// spring for the Sandstorm. Loose Cargo has to roll or bounce out once they let
// go. The spring and the floor's weight are estimates.
const low = 0.078 // rad that the back sits below the lip
const floorMass = 4.1 // kg
const run = ship.depth / 2
function floorJoint(bay: Bay): FieldJointSpec {
  const [x, , z] = rotate(heading(bay.yaw), [0, 0, 1])
  return {
    type: 'hinge',
    axis: [x, 0, z],
    pivot: point(bay, 0, 0.292),
    mass: floorMass,
    inertia: (floorMass * ship.depth ** 2) / 3,
    stiffness: 6,
    rest: -2.25,
    damping: 1.6,
    friction: 0.2,
    min: -0.27,
    max: 0,
    restitution: 0.1,
    latched: true,
  }
}

function shipBay(build: Build, bay: Bay) {
  const f = face(build, bay.id + '-bin', bay)
  const { span, depth, lip, roof } = ship
  const at = point(bay, -run * cos(low), 0.292 - run * sin(low))
  const rotation = multiply(heading(bay.yaw), turn([0, 0, 1], low))
  const floor = build(floorId(bay), at, rotation, floorJoint(bay))
  floor.add(box([0, 0, 0], [depth, 0.017, span - 0.024], 'hdpe', 0xb0adb0))
  floor.trim(box([0.125, 0.011, 0], [0.175, 0.006, 0.018], 'aluminum', silver))
  f.add(
    { ...box([-depth, 0.714, 0], [0.014, 0.958, span], 'net', charcoal), hidden: true },
    box([-0.043, lip - 0.012, 0], [0.086, 0.024, span], 'aluminum', charcoal),
  )
  // The net is one soft wall to the ball. Its weave is visual.
  for (let i = -4; i <= 4; i++)
    f.trim(box([-depth + 0.009, 0.721, i * 0.061], [0.008, 0.975, 0.008], 'nylon', black))
  for (let i = 0; i <= 12; i++)
    f.trim(box([-depth + 0.009, 0.304 + i * 0.072, 0], [0.007, 0.007, span], 'nylon', black))
  for (const s of wings) {
    const z = s * (span / 2 - 0.006)
    f.add(box([-depth / 2, 0.536, z], [depth, 0.527, 0.012], 'polycarbonate'), profileDivider(z))
    f.trim(
      rail([-depth, roof, z], [0, lip, z], 0.029),
      rail([-depth, roof, z], [-depth, 0.251, z], 0.027, 'steel', charcoal),
      rail([-depth, 0.267, z], [-0.13, 0.199, z], 0.025),
    )
  }
}
function profileDivider(z: number) {
  return hull(
    [-0.005, 0.005].flatMap((d): Vec3[] => [
      [-ship.depth, ship.roof, z + d],
      [-ship.depth, ship.lip, z + d],
      [0, ship.lip, z + d],
    ]),
    'polycarbonate',
  )
}

function cargoShip(build: Build, side: Alliance) {
  const d = direction(side)
  const f = build(
    side + '-cargo-ship',
    [fromWall(side, ship.bow), 0, middle],
    heading(d > 0 ? 0 : Math.PI),
  )
  const size = ship.stern - ship.bow
  const color = paint[side]
  const spine = ship.half - ship.depth
  f.add(
    box(
      [(size + 0.187) / 2, 0.101, 0],
      [size - 0.187, 0.202, 2 * (ship.half - 0.132)],
      'polycarbonate',
    ),
    box(
      [(size + ship.depth) / 2, ship.roof, 0],
      [size - ship.depth, 0.024, 2 * spine + 0.025],
      'printed',
      color,
    ),
    box([size - 0.012, 0.688, 0], [0.024, 1.043, 2 * ship.half], 'polycarbonate'),
  )
  f.trim(
    box(
      [size / 2 + 0.094, 0.196, 0],
      [size - 0.18, 0.035, ship.half * 2 - 0.243],
      'aluminum',
      silver,
    ),
    box([1.445, ship.roof + 0.014, 0], [1.882, 0.003, 0.012], 'vinyl', stripe[side]),
    box([size - 0.16, 1.074, 0], [0.13, 0.049, 0.121], 'acrylic', 0xffb825),
  )
  // Thin dorsal fin with inset accent panels, and tapering forward fairings.
  const fin = (z: number, dx: number, height: number): Vec3[] =>
    [z - 0.008, z + 0.008].flatMap((off): Vec3[] => [
      [size - 0.02 - dx, ship.roof + 0.014, off],
      [size - 0.02 - dx, ship.roof + height, off],
      [size - 0.962 + dx, ship.roof + 0.014, off],
    ])
  f.add(hull(fin(0, 0, 0.372), 'abs', charcoal))
  for (const s of wings) {
    f.trim(
      hull(fin(s * 0.01, 0.045, 0.301), 'printed', color),
      rail(
        [size - 0.088, ship.roof + 0.256, s * 0.018],
        [size - 0.622, ship.roof + 0.045, s * 0.018],
        0.021,
        'vinyl',
        white,
      ),
      box(
        [(size + 0.187) / 2, 0.031, s * (ship.half - 0.129)],
        [size - 0.187, 0.062, 0.025],
        'aluminum',
        silver,
      ),
      box(
        [(size + 0.475) / 2, ship.roof, s * spine],
        [size - 0.475, 0.029, 0.038],
        'aluminum',
        charcoal,
      ),
    )
    const z = ship.half * s
    const nose = [0, 0.014].flatMap((off): Vec3[] => [
      [0, 0.203, s * (ship.span + off)],
      [0.741, 0.203, z + s * off],
      [0.741, ship.lip, z + s * off],
      [0, ship.lip, s * (ship.span + off)],
    ])
    f.add(hull(nose, 'printed', color))
    f.add(
      hull(
        [
          [0, ship.lip, s * ship.span],
          [0.741, ship.lip, z],
          [0.745, ship.roof, s * spine],
          [0.481, ship.roof, s * spine],
          [0.481, ship.roof - 0.05, s * spine],
        ],
        'printed',
        charcoal,
      ),
    )
    f.trim(
      rail(
        [0.006, 0.609, s * (ship.span + 0.02)],
        [0.74, 0.61, z + 0.02 * s],
        0.048,
        'vinyl',
        white,
      ),
      rail([0, ship.lip, s * ship.span], [0.48, ship.roof, s * spine], 0.029),
      rail([0, ship.lip, s * ship.span], [0.74, ship.lip, z], 0.031),
      rail(
        [0.44, 0.224, s * (ship.span + 0.116)],
        [0.09, 0.574, s * (ship.span + 0.043)],
        0.069,
        'vinyl',
        stripe[side],
      ),
    )
  }
}

function roundPort(a: Assembly, h: number) {
  // Circumscribe a clear 16 inch circle with 16 straight contact faces.
  const half = rocket.half
  const r = (8 * inch) / cos(Math.PI / 16)
  const edge = (i: number) => {
    const angle = (i * Math.PI) / 8
    const c = cos(angle),
      s = sin(angle),
      outer = half / Math.max(Math.abs(c), Math.abs(s))
    return {
      inner: [h + s * r, c * r] as [number, number],
      outer: [h + s * outer, c * outer] as [number, number],
    }
  }
  for (let i = 0; i < 16; i++) {
    const p = edge(i),
      q = edge(i + 1)
    a.add(profile(-0.006, 0.012, [p.inner, p.outer, q.outer, q.inner], 'hdpe', white))
  }
  a.trim({
    at: [0.002, h, 0],
    rotation: axisX,
    shape: { type: 'torus', radius: r, tube: 0.006 },
    surface: 'aluminum',
    color: charcoal,
  })
}

function rocketBody(build: Build, side: Alliance, wing: Wing) {
  const id = rocketId(side, wing)
  const bay = bays.find((b) => b.side === side && b.wing === wing && b.craft === 'rocket')!
  const a = face(build, id, bay.port)
  const { depth, half, height, peak } = rocket
  const back = half + (depth * cos(rocket.slope)) / sin(rocket.slope)
  const color = paint[side]
  const base = portHeight - half
  a.add(
    box([-depth, height / 2, 0], [0.017, height, back * 2], 'polycarbonate'),
    box([-0.006, base / 2, 0], [0.012, base, 2 * half], 'hdpe', white),
    box([-depth / 2, 0.061, 0], [depth, 0.122, half * 2], 'steel', charcoal),
  )
  alignment(a)
  reflectors(a, 39.125 * inch)
  for (let level = 0; level < 3; level++) {
    const y = level * pitch
    roundPort(a, portHeight + y)
    if (level < 2)
      a.add(
        box(
          [-0.006, portHeight + pitch / 2 + y, 0],
          [0.012, pitch - 2 * half, half * 2],
          'hdpe',
          white,
        ),
      )
    for (const s of wings) {
      // A pair of sloping floors feed the left and right hatch openings.
      const ramp: Vec3[] = []
      for (const [x, edge] of [
        [-0.012, half - 0.018],
        [-depth + 0.012, back - 0.029],
      ]) {
        for (const z of [0, edge])
          for (const skin of wings) {
            ramp.push([x, y + 0.39 - 0.26 * z + skin * 0.007, s * z])
          }
      }
      a.add(hull(ramp, 'hdpe', 0xb7bbc1))
      a.trim(
        rail([-0.025, 0.404 + y, 0], [-0.025, 0.332 + y, s * 0.245], 0.018),
        box([0.002, 0.37 + y, s * 0.15], [0.003, 0.009, 0.184], 'vinyl', charcoal),
      )
      for (const off of [0.195, 0.348, 0.655])
        a.trim(tube([0.005, off + y, s * (half - 0.025)], 0.007, 0.008, 'steel', charcoal, axisX))
      const sidePanel = bays.find(
        (b) =>
          b.side === side &&
          b.wing === wing &&
          b.craft === 'rocket' &&
          b.level === level &&
          b.end === s,
      )!
      const joint = face(build, sidePanel.id + '-sill', sidePanel)
      const from = level === 0 ? 0 : hatchHeight + y - pitch + 0.3175
      const to = hatchHeight + y - 0.3175
      joint.add(
        box(
          [-0.006, (to + from) / 2, 0],
          [0.012, to - from, depth / sin(rocket.slope)],
          'hdpe',
          level === 0 ? charcoal : white,
        ),
      )
      if (level === 2)
        joint.add(box([-0.006, 2.304, 0], [0.012, 0.169, depth / sin(rocket.slope)], 'hdpe', white))
    }
  }
  // A compound, ogive-like cap tapers from the trapezoid of the upper bay.
  const section = (y: number, k: number): Vec3[] =>
    wings.flatMap((s): Vec3[] => [
      [(depth * (k - 1)) / 2, y, k * half * s],
      [(-depth * (1 + k)) / 2, y, k * back * s],
    ])
  const nose = [
    [height, 1],
    [2.58, 0.923],
    [2.807, 0.754],
    [3.012, 0.419],
    [peak, 0.015],
  ]
  for (let i = 1; i < nose.length; i++) {
    const [from, w0] = nose[i - 1],
      [to, w1] = nose[i]
    const cone = hull([...section(from, w0), ...section(to, w1)], 'abs', i < 3 ? color : black)
    a.add(cone)
    for (const s of wings)
      a.trim(
        rail(
          section(from, w0)[s > 0 ? 2 : 0],
          section(to, w1)[s > 0 ? 2 : 0],
          0.011,
          'steel',
          charcoal,
        ),
      )
  }
  // Keep the painted shell visible with the LEDs off. Only the diffuser and
  // the windows on the two front seams are wired to the completion signal.
  a.trim(
    {
      ...hull(
        [...section(height + 0.012, 1.006), ...section(height + 0.044, 0.994)],
        'acrylic',
        color,
      ),
      light: id,
    },
    box([0.001, height - 0.007, 0], [0.018, 0.025, half * 2], 'aluminum', charcoal),
    box([-0.004, height + 0.067, 0], [0.018, 0.043, 0.239], 'vinyl', white),
    box([-0.019, height + 0.122, 0], [0.016, 0.043, 0.132], 'vinyl', white),
  )
  // Translucent rear wings, painted fuel stripes and folded edge guards.
  for (const s of wings) {
    for (const row of [0, 1, 2]) {
      const h = 0.092 + row * 0.067
      a.trim({
        ...box(
          [-0.094 * h, height + h, s * (half - 0.034 - 0.1 * h)],
          [0.012, 0.036, 0.016],
          'acrylic',
          color,
        ),
        light: id,
      })
    }
    const root = back - 0.014
    const fin = (x: number, margin: number) =>
      profile(
        x,
        0.022,
        [
          [0.012 + margin, s * root],
          [1.87 - 2 * margin, s * root],
          [0.684, s * (root + 0.412 - margin)],
          [0.092 + margin, s * (root + 0.735 - margin)],
          [0.012 + margin, s * (root + 0.735 - margin)],
        ],
        'printed',
        black,
      )
    a.add(fin(-depth - 0.055, 0))
    a.trim(
      { ...fin(-depth - 0.039, 0.058), color },
      profile(
        -depth - 0.022,
        0.011,
        [
          [0.098, s * root],
          [1.46, s * root],
          [0.1, s * (root + 0.381)],
        ],
        'vinyl',
        white,
      ),
      rail([-depth, 0.027, s * back], [-depth, 2.382, s * back], 0.025, 'steel', charcoal),
      rail(
        [-depth - 0.076, 0.077, s * root],
        [-depth - 0.169, 0.077, s * (root + 0.67)],
        0.038,
        'steel',
        charcoal,
      ),
    )
  }
}

export function spacecraft(build: Build) {
  for (const bay of bays) {
    hatch(build, bay)
    if (bay.craft === 'ship') shipBay(build, bay)
  }
  for (const side of sides) {
    cargoShip(build, side)
    for (const wing of wings) rocketBody(build, side, wing)
  }
  const join = build('stern-bridge', [length / 2, 0, middle])
  join.add(box([0, 0.6, 0], [length - 2 * ship.stern, 1.2, 2 * ship.half], 'polycarbonate'))
  join.trim(box([0, ship.roof, 0], [length - 2 * ship.stern, 0.024, 0.481], 'hdpe', white))
}
