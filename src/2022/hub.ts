import type { Detail, GameFixture } from '../../shared/game'
import type { Field } from '../../shared/physics'
import {
  cos,
  sin,
  turn,
  type PieceState,
  type Pose,
  type RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { atan2, hypot, multiply } from '../../shared/physics/rigid/math'
import {
  endRadius,
  exits,
  fenderRadius,
  fenderWidth,
  fenders,
  hub,
  inch,
  mouths,
  radial,
  wingRadius,
  type Goal,
} from './layout'
import { at, beam, box, cylinder, heading, paint, polar, torus, tube } from './parts'

const { bright, plate, dark, white, clear, black, yellow } = paint
const bowls = {
  // Estimated from GE-22300 sheet 6, the 31 in rib (GE-22414) and the
  // foam below the lip. Heights here are the running surfaces.
  upper: { neck: 0.365, bottom: 2.09, floor: 73 * inch, end: 66.18 * inch, rail: 6 * inch },
  // A 9.8% grade gives a returning ball room to push one more onto the
  // carpet. The outlet stays just above the 22 mm cable cover.
  lower: { neck: 0.465, bottom: 0.505, floor: 0.157, end: 0.024, rail: 0.405 },
}
const directions = [-1, 1]
const sheet = inch / 8
const throat = 5.38 * inch // Half the U-shaped cut in GE-22419
const base = 8.19 * inch // Half the GE-22412 baseplate

// Every panel is a thin trapezoid, leaving an actual hole at the bottom.
// A filled cone would let a ball bounce on an invisible lid.
function funnel(goal: Goal, parts: Detail[], details: Detail[]) {
  const { radius, rim } = mouths[goal]
  const { bottom, neck } = bowls[goal]
  const top = goal === 'upper'
  const edge = top ? 0.017 : 0.014
  parts.push(torus(at(hub, rim - edge), radius + edge, edge, 'aluminum', bright))
  details.push(torus(at(hub, bottom), neck + 0.012, 0.012, 'steel', plate))
  const step = Math.PI / 8
  const thickness = top ? sheet : 0.012
  for (let i = 0; i < 16; i++) {
    const a = exits[0] + i * step
    const points: Vec3[] = []
    for (const [r, y] of [
      [radius, rim - edge],
      [neck, bottom],
    ]) {
      for (const angle of [a, a + step]) {
        for (const t of [0, thickness]) points.push(polar(angle, (r + t) / cos(step / 2), y))
      }
    }
    // Two faces between each pair of upper exits continue all the way
    // to the baseplate. Keep each face coplanar across the bend in the
    // outline. A separate shoulder here can catch a descending shot.
    if (top && (i % 4 === 1 || i % 4 === 2)) {
      const yaw = exits[Math.floor(i / 4)]
      const floor = bowls.upper.floor
      const foot = neck - ((bottom - floor) * (radius - neck)) / (rim - edge - bottom)
      const normal = 1.5 * step
      for (const t of [0, thickness]) {
        const diagonal = (foot + t) / (Math.SQRT2 * cos(step / 2))
        const side = (foot + t - throat * sin(normal)) / cos(normal)
        points.push(
          polar(yaw, diagonal, floor, diagonal),
          i % 4 === 1 ? polar(yaw, side, floor, throat) : polar(yaw, throat, floor, side),
        )
      }
    }
    parts.push({ shape: { type: 'hull', points }, surface: 'polycarbonate', color: clear })
    if (i % 2 === 0)
      details.push(
        beam(
          polar(a, neck + 0.021, bottom),
          polar(a, radius + 0.028, rim - 0.02),
          0.013,
          0.022,
          'aluminum',
          bright,
        ),
      )
    if (top) {
      // 16 white 5 by 2 inch retroreflective targets, gaps over the exits.
      const target = a + step / 2
      const outside = 26.6875 * inch
      parts.push(
        box(
          polar(target, (radius + outside) / 2, rim - 0.035),
          [outside - radius, 0.07, 0.268],
          'hdpe',
          black,
          heading(target),
        ),
      )
      details.push(
        box(
          polar(target, outside + 0.002, rim - 0.035),
          [0.004, 2 * inch, 5 * inch],
          'vinyl',
          white,
          heading(target),
        ),
      )
    }
  }
}

// Coordinates on the installed ramp. Measure inwards from the foam edge,
// across the sheet and perpendicular to its rolling surface, all in metres.
type Ramp = (inset: number, side: number, height?: number) => Vec3

// GE-22392 and GE-22393. A folded ridge spreads the approaching Cargo.
// The upright can reverse the roll and turn remaining spin into side motion.
function horn(p: Ramp, parts: Detail[], sign: number) {
  const front = 1.5 * inch
  const rear = front + 6.5 * inch
  // The 1/8 in sheet bends around a 1/8 in inside radius. Both given
  // heights are to the outside of the bend, below the virtual sharp.
  const bend = 2 * sheet
  const points: Vec3[] = []
  for (const [r, height] of [
    [rear, 0.4 * inch],
    [front, 1.27 * inch],
  ]) {
    points.push(p(r, 0, height))
    for (const s of directions) {
      for (const a of [Math.PI / 8, Math.PI / 4])
        points.push(p(r, s * bend * sin(a), height - bend * (1 - cos(a))))
      const edge = s * (height + bend * (Math.SQRT2 - 1) - sheet)
      points.push(p(r, edge, sheet), p(r, edge))
    }
  }
  parts.push(
    { shape: { type: 'hull', points }, surface: 'aluminum', color: bright },
    beam(p(rear, 0, sheet / 2), p(front, 0, sheet / 2), sheet, 4 * inch, 'aluminum', plate),
    bouncePlate(p, sign),
  )
}

function bouncePlate(p: Ramp, sign: number) {
  // GE-22394-01. The bolt line is 13/16 in from the end of the
  // 19 in sheet, plus the 1/4 in foam overhang. GE-22393 puts the
  // inside face 9/16 in farther out.
  const pivot = (13 / 16 + 1 / 4) * inch
  const inset = pivot - (9 / 16) * inch
  const height = 9.75 * inch
  const wall = beam(
    p(inset, 0, height / 2),
    p(inset - sheet, 0, height / 2),
    height,
    4 * inch,
    'aluminum',
    plate,
  )
  // Seat the two 1/4 in bolts against opposite sides of the .30 in
  // holes, 4 in apart. This estimate breaks a perfectly square rebound
  // onto the ridge. Rotate about the mounting line in the ramp plane.
  const clearance = ((0.3 - 0.25) * inch) / 2
  const ratio = clearance / (4 * inch)
  const angle = sign * 2 * atan2(ratio, Math.sqrt(1 - ratio * ratio))
  const arm = pivot - inset + sheet / 2
  wall.at = p(pivot - arm * cos(angle), -arm * sin(angle), height / 2)
  wall.rotation = multiply(wall.rotation!, turn([0, 1, 0], angle))
  return wall
}

// GE-22400. The 4 in radius runs tangent to the 2.5 × 4.5 in cut.
// Cargo can leave the guide before the end of its mounting flange.
function guide(p: Ramp, end: number, side: number): Detail {
  const start = end + 28.25 * inch
  const height = bowls.upper.rail
  const bend = 4 * inch
  const angle = atan2(4.5, 2.5)
  const center = end + 2.5 * inch + (bend * sin(angle)) / (1 + cos(angle))
  const points: Vec3[] = []
  for (const t of [0, inch / 4]) {
    const z = side * (5 * inch + t)
    points.push(p(start, z), p(start, z, height), p(end, z), p(end, z, 1.5 * inch))
    for (let i = 0; i <= 4; i++) {
      const a = (angle * i) / 4
      points.push(p(center - bend * sin(a), z, height - bend * (1 - cos(a))))
    }
  }
  return { shape: { type: 'hull', points }, surface: 'polycarbonate', color: clear }
}

// GE-22398 and GE-22399. A 10 in high sensor tunnel narrows from the
// opening in the funnel to a single 10 in wide lane.
function tunnel(p: Ramp, parts: Detail[]) {
  const start = 58.78 * inch
  const roof = start - 4 * inch
  const end = start - 11 * inch
  const h = 10 * inch
  parts.push(
    beam(p(roof, 0, h + sheet / 2), p(end, 0, h + sheet / 2), sheet, 10 * inch, 'aluminum', bright),
  )
  for (const s of directions) {
    const points: Vec3[] = []
    for (const t of [0, inch / 4]) {
      const back = s * (throat + t)
      const front = s * (5 * inch + t)
      points.push(
        p(start, back),
        p(start, back, 3.13 * inch),
        p(end, front),
        p(end, front, h),
        p(roof, back + ((front - back) * 4) / 11, h),
      )
    }
    parts.push({ shape: { type: 'hull', points }, surface: 'hdpe', color: white })
  }
}

// GE-22391, GE-22394-01 and GE-22400. The clear guides end 5 in before
// the flare. The 31 in outer edge includes a quarter-inch foam overhang.
function upperExits(parts: Detail[], details: Detail[]) {
  const { floor, end } = bowls.upper
  const length = hypot(wingRadius - base, floor - end)
  const rise = (floor - end) / length
  const run = (wingRadius - base) / length
  const side = 5 * inch
  const railStart = 47.5 * inch
  const railEnd = 19.25 * inch
  const flare = 14.25 * inch
  parts.push(
    box(at(hub, floor - 0.002), [2 * base, 0.004, 2 * base], 'steel', plate, heading(exits[0])),
  )
  for (const [i, yaw] of exits.entries()) {
    const p: Ramp = (d, z, h = 0) =>
      polar(yaw, wingRadius - d * run + h * rise, end + d * rise + h * run, z)
    tunnel(p, parts)
    const points: Vec3[] = []
    for (const [d, w] of [
      [flare, side],
      [0, 15.5 * inch],
    ]) {
      for (const z of [-w, w]) points.push(p(d, z), p(d, z, -sheet))
    }
    parts.push(
      // The straight channel and the end sheet meet at the guide ends.
      beam(
        p(length, 0, -sheet / 2),
        p(railEnd, 0, -sheet / 2),
        sheet,
        2 * side,
        'aluminum',
        bright,
      ),
      beam(p(railEnd, 0, -sheet / 2), p(flare, 0, -sheet / 2), sheet, 2 * side, 'aluminum', plate),
      { shape: { type: 'hull', points }, surface: 'aluminum', color: plate },
    )
    for (const s of directions) {
      const z = s * (side + inch / 8)
      parts.push(guide(p, railEnd, s))
      details.push(beam(p(railStart, z), p(railEnd, z), 0.035, 0.01, 'aluminum', plate))
    }
    details.push(box(p(0, 0, -0.022), [0.014, 0.044, 31 * inch], 'foam', black, heading(yaw)))
    // Opposite ramps have the same fit. Adjacent ones are mirrored.
    horn(p, parts, i % 2 ? -1 : 1)
  }
}

// Four gravity-fed exits. The four facets meet in the middle beneath the
// agitator, then narrow to the straight chute between adjacent fenders.
function lowerExits(parts: Detail[], details: Detail[]) {
  const { floor, end, rail } = bowls.lower
  const y = (r: number) => floor + ((end - floor) * r) / endRadius
  const side = 0.18
  for (const a of exits) {
    const p = (r: number, z: number, h = 0) => polar(a, r, y(r) + h, z)
    const points: Vec3[] = []
    for (const [r, half] of [
      [0, 0],
      [0.352, 0.352],
      [0.54, side + 0.005],
    ]) {
      for (const z of [-half, half]) {
        for (const h of [0, -0.023]) points.push(p(r, z, h))
      }
    }
    parts.push({ shape: { type: 'hull', points }, surface: 'chute', color: plate })
    parts.push(
      beam(p(0.535, 0, -0.012), p(endRadius, 0, -0.012), 0.024, 2 * side + 0.022, 'chute', bright),
    )
    // Stagger the two shoulders so two arriving balls cannot form a
    // symmetric arch at a chute mouth beyond the end of the paddle.
    for (const s of directions) {
      const shoulder = s > 0 ? 0.536 : 0.48
      parts.push(
        beam(p(0.344, s * 0.344, 0.145), p(shoulder, s * side, 0.145), 0.29, 0.014, 'hdpe', dark),
      )
      parts.push(
        beam(
          p(shoulder, s * side, rail / 2),
          p(endRadius, s * side, rail / 2),
          rail,
          0.014,
          'polycarbonate',
          clear,
        ),
      )
      details.push(
        beam(
          p(0.536, s * side, rail),
          p(endRadius, s * side, rail),
          0.021,
          0.022,
          'aluminum',
          bright,
        ),
      )
      details.push(
        beam(p(0.536, s * side, 0), p(endRadius, s * side, 0), 0.035, 0.022, 'aluminum', plate),
      )
      parts.push(
        box(
          polar(a, endRadius - 0.015, 0.209, s * side),
          [0.03, 0.418, 0.03],
          'aluminum',
          plate,
          heading(a),
        ),
      )
    }
    details.push(
      box(
        polar(a, endRadius, end - 0.015),
        [0.018, 0.031, 2 * side + 0.03],
        'rubber',
        black,
        heading(a),
      ),
    )
  }
  // A stationary crown sheds a ball that drops along the centreline.
  parts.push({
    at: at(hub, floor + 0.048),
    shape: { type: 'taper', bottom: 0.21, top: 0.038, halfHeight: 0.082 },
    surface: 'hdpe',
    color: dark,
  })
}

// GE-22432 and GE-22447. A 7.96 in pneumatic wheel runs horizontally.
// Approximate the rounded tread with a single convex hull. Sharp cylinder
// shoulders otherwise pinch a ball against the wall of the tunnel.
function highAgitator(details: Detail[]): GameFixture {
  const id = 'upperRotor'
  const center = 4.08 * inch
  const points: Vec3[] = []
  for (let i = 0; i < 24; i++) {
    const a = (2 * Math.PI * i) / 24
    for (const h of [-1, -0.6, 0, 0.6, 1]) {
      const radius = (3.26 + 0.72 * Math.sqrt(1 - h * h)) * inch
      points.push([radius * cos(a), center + h * inch, radius * sin(a)])
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = (2 * Math.PI * i) / 6
    details.push({
      ...cylinder([0.024 * cos(a), center + inch, 0.024 * sin(a)], 0.005, 0.006, 'steel', bright),
      fixture: id,
    })
  }
  return {
    id,
    moving: true,
    at: at(hub, bowls.upper.floor),
    parts: [
      cylinder([0, 0.06, 0], 0.032, 0.12, 'hdpe', black),
      { shape: { type: 'hull', points }, surface: 'tread', color: dark },
      // A small offset on the shaft cap breaks the symmetry of an axial drop.
      {
        at: [0.003, center + 0.026, 0],
        shape: { type: 'ball', radius: 0.012 },
        surface: 'steel',
        color: plate,
      },
    ],
  }
}

// Estimated loaded speed with the CIM, 12:1 gearbox and equal belt pulleys.
// A 5,300 rpm free speed would give about 46 rad/s at the tire.
const upperRate = 36
const lowerRate = -0.65
function rotorPoses(upper: number, lower: number): Record<string, Pose> {
  return {
    upperRotor: {
      position: at(hub, bowls.upper.floor),
      rotation: turn([0, 1, 0], upper),
    },
    lowerRotor: {
      position: at(hub, bowls.lower.floor),
      rotation: turn([0, 1, 0], lower),
    },
  }
}

// Unloaded motion for setup and calibration.
export function agitators(time: number, direction: number) {
  return rotorPoses(time * upperRate * direction, time * lowerRate * direction)
}

// A position-driven paddle would crush a queue against its guide. Model
// an overload relay at 8 N m (about 24 N at the blade tip). Ignore brief
// impacts, then ramp through zero to running speed in the other direction.
function motor(target: number) {
  let angle = 0,
    speed = target,
    overload = 0
  return (torque: number, dt: number) => {
    overload = torque * Math.sign(target) < -8 ? overload + dt : 0
    if (overload >= 0.06) {
      target = -target
      overload = 0
    }
    const change = (Math.abs(target) * dt) / 0.05
    speed += Math.max(-change, Math.min(change, target - speed))
    angle += speed * dt
    return angle
  }
}

export class HubDrive {
  private upper
  private lower
  poses = agitators(0, 1)
  constructor(direction: number) {
    this.upper = motor(upperRate * direction)
    this.lower = motor(lowerRate * direction)
  }
  step(world: RigidWorld, balls: readonly Readonly<PieceState>[] = world.pieces) {
    let upper = 0,
      lower = 0
    for (const {
      id,
      position: [x, , z],
    } of balls) {
      if ((x - hub.x) ** 2 + (z - hub.z) ** 2 > 0.6 ** 2) continue
      for (const { other, at, normal, force } of world.contacts(id)) {
        if (other.type !== 'fixture') continue
        // Contact normals point from the ball toward the rotor. Take the
        // Y component of the torque about the shaft, independently per bowl.
        const torque = force * ((at[2] - hub.z) * normal[0] - (at[0] - hub.x) * normal[2])
        if (other.id === 'upperRotor') upper += torque
        if (other.id === 'lowerRotor') lower += torque
      }
    }
    this.poses = rotorPoses(this.upper(upper, world.dt), this.lower(lower, world.dt))
    for (const [id, pose] of Object.entries(this.poses)) world.move(id, pose)
  }
}

export function buildHub(fixtures: GameFixture[], details: Detail[], walls: Field) {
  const oriented: NonNullable<Field['oriented']>[number][] = []
  for (const goal of ['upper', 'lower'] as const) {
    const parts: Detail[] = []
    funnel(goal, parts, details)
    if (goal === 'upper') upperExits(parts, details)
    else lowerExits(parts, details)
    fixtures.push({ id: goal + 'Hub', parts })
    if (goal === 'upper') {
      fixtures.push(highAgitator(details))
      continue
    }
    const rotor = 'lowerRotor'
    // Cant the lower paddle so Cargo rolls off its top.
    const tilt = 0.16
    const paddle = turn([1, 0, 0], tilt)
    const span = 0.694
    fixtures.push({
      id: rotor,
      moving: true,
      at: at(hub, bowls[goal].floor),
      parts: [
        cylinder([0, 0.18, 0], 0.032, 0.206, 'hdpe', black),
        {
          // An eccentric cap deflects even a drop exactly on the shaft axis.
          at: [0.007, 0.283, 0],
          shape: { type: 'ball', radius: 0.042 },
          surface: 'foam',
          color: black,
        },
        box([0, 0.132, 0], [span, 0.088, 0.044], 'rubber', dark, paddle),
      ],
    })
    const y = 0.132 + 0.047 * cos(tilt),
      z = 0.047 * sin(tilt)
    for (const s of directions)
      details.push({
        ...box([s * 0.303, y, z], [0.06, 0.008, 0.044], 'vinyl', yellow, paddle),
        fixture: rotor,
      })
  }

  const parts: Detail[] = []
  for (const yaw of fenders) {
    const plateThickness = 0.041
    const mid = fenderRadius - plateThickness / 2
    const h = 22.5 * inch
    parts.push(
      box(polar(yaw, mid, h / 2), [plateThickness, h, fenderWidth], 'hdpe', white, heading(yaw)),
    )
    oriented.push({
      ...radial(yaw, mid),
      yaw,
      half: fenderWidth / 2,
      halfLength: plateThickness / 2,
    })
    const face = (y: number, z = 0) => polar(yaw, fenderRadius + 0.003, y, z)
    for (const y of [0.018, h - 0.018])
      details.push(box(face(y), [0.013, 0.036, fenderWidth], 'aluminum', dark, heading(yaw)))
    // Original flight chevrons, legible from either alliance end.
    for (const s of directions) {
      for (let j = 0; j < 2; j++) {
        const shift = 0.39 - j * 0.184
        for (const y of [-1, 1])
          details.push(
            beam(
              face(h / 2 + 0.174 * y, s * (shift + 0.062)),
              face(h / 2, s * (shift - 0.047)),
              0.057,
              0.008,
              'vinyl',
              j ? dark : 0x53a994,
            ),
          )
      }
    }
    details.push({
      ...box(face(h / 2), [0.012, 0.04, 0.23], 'printed', dark, heading(yaw)),
      light: 'hub',
    })
  }

  for (const a of exits) {
    // A robot cannot drive through the returns, but Cargo can leave them.
    oriented.push({ ...radial(a, 0.935), yaw: a, half: 0.19, halfLength: endRadius - 0.935 })
    const leg = 0.851
    parts.push(box(polar(a, leg, 1.07), [0.09, 1.184, 0.092], 'aluminum', plate, heading(a)))
    parts.push(
      box(polar(a, 0.968, 0.488), [0.775, 0.101, 0.39], 'polycarbonate', clear, heading(a)),
    )
    details.push(box(polar(a, leg, 1.349), [0.097, 0.055, 0.1], 'vinyl', black, heading(a)))
    for (const s of directions) {
      details.push(
        beam(
          polar(a, leg, 1.434, s * 0.032),
          polar(a, 0.546, 1.747, s * 0.032),
          0.046,
          0.028,
          'aluminum',
          plate,
        ),
      )
      details.push(
        beam(
          polar(a, leg, 0.687, s * 0.032),
          polar(a, leg, 0.51, s * 0.17),
          0.028,
          0.042,
          'aluminum',
          bright,
        ),
      )
    }
    // Web below the lower goal, represented by flexible-looking black runs.
    for (let i = 0; i < 2; i++) {
      const angle = a + (i * Math.PI) / 4
      details.push(
        tube(polar(angle, 0.028, 0.784), polar(angle, 0.683, 0.85), 0.006, 'nylon', black),
      )
    }
  }
  parts.push(cylinder(at(hub, 1.05), 0.0175, 1.405, 'steel', plate))
  walls.oriented = oriented
  fixtures.push({ id: 'hubFrame', parts })
}
