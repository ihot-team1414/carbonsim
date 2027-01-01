// The two CHARGED UP game pieces. "Measured" is read from the field STEP file
// or the game manual. "Estimate" is a judgement to tune against video.
import { cos, sin, type PieceSpec, type Solid, type Vec3 } from '../../../shared/physics/rigid'

const { PI } = Math

// GE-23700 traffic cone, measured. The origin is the centre of its base.
export const cone = {
  height: 0.3255,
  /** Half width of the square flange and its thickness. */
  flange: 0.10635,
  flangeHeight: 0.0231,
  /** Outside radius where the taper leaves the flange, and at the tip. */
  foot: 0.0762,
  tip: 0.0228,
  wall: 0.0036,
  /** Opening in the flange, and the closed end inside the tip. */
  mouth: 0.0834,
  crown: 0.3214,
}
// The origin is the middle of the cube. Size from the manual, 9.5 in nominal.
export const cube = { half: 0.121, round: 0.039 }

// Wall of a tapered tube as flat panels, thin enough to feel hollow.
function tube(bottom: number, top: number, inner: [number, number], outer: [number, number]) {
  const sides = 12
  const spread = 1 / cos(PI / sides)
  return Array.from({ length: sides }, (_, i): Solid => {
    const points: Vec3[] = []
    for (const j of [i, i + 1]) {
      const c = cos((2 * PI * j) / sides) * spread,
        s = sin((2 * PI * j) / sides) * spread
      for (const [end, y] of [bottom, top].entries())
        for (const r of [inner[end], outer[end]]) points.push([r * c, y, r * s])
    }
    return { shape: { type: 'hull', points } }
  })
}
// The square flange around its round opening, split at the corners.
function flange(): Solid[] {
  return Array.from({ length: 8 }, (_, i) => {
    const points: Vec3[] = []
    for (const j of [i, i + 1]) {
      const c = cos((PI * j) / 4),
        s = sin((PI * j) / 4)
      const edge = cone.flange / Math.max(Math.abs(c), Math.abs(s))
      const hole = cone.mouth / cos(PI / 8)
      for (const y of [0, cone.flangeHeight])
        for (const r of [hole, edge]) points.push([r * c, y, r * s])
    }
    return { shape: { type: 'hull', points } }
  })
}
// Run the taper down through the flange. A wheel sinks in towards the nearest
// face of a part, and an end face hidden at the joint would push it out along
// the cone.
const slope = (cone.foot - cone.tip) / (cone.height - cone.flangeHeight)
const root = cone.foot + slope * cone.flangeHeight
const coneMass = 0.653 // kg, manual

// Keep the shaft proximity model used to tune pickup, throw and mixed-robot
// trials for these two pieces. New designs default to actual tread contact.
export const pieces: Record<'cone' | 'cube', PieceSpec> = {
  cone: {
    supportContact: 'shaft',
    body: [
      {
        shape: {
          type: 'box',
          half: [cone.flange, cone.flangeHeight / 2, cone.flange],
          round: 0.004,
        },
        at: [0, cone.flangeHeight / 2, 0],
        // Solid rubber, an inch thick. It bends more than it squashes.
        skin: { stiffness: 20000, firm: 0.012, relaxation: 0.01 },
      },
      {
        shape: { type: 'taper', halfHeight: cone.height / 2, bottom: root, top: cone.tip },
        at: [0, cone.height / 2, 0],
      },
    ],
    cavity: [
      ...flange(),
      ...tube(
        cone.flangeHeight,
        cone.crown,
        [cone.foot - cone.wall, cone.tip - cone.wall],
        [cone.foot, cone.tip],
      ),
      {
        shape: { type: 'cylinder', halfHeight: (cone.height - cone.crown) / 2, radius: cone.tip },
        at: [0, (cone.height + cone.crown) / 2, 0],
      },
    ],
    mass: coneMass,
    // From the STEP volume at one density.
    center: [0, 0.1034, 0],
    inertia: [0.01126 * coneMass, 0.00573 * coneMass, 0.01126 * coneMass],
    material: { friction: 0.65, restitution: 0.25 }, // estimates, PVC rubber on carpet
    drag: 0.02, // estimate, Cd 0.8 over a side-on silhouette
    // Estimate for a 3.6 mm rubber wall flattening between two wheels.
    skin: { stiffness: 1500, firm: 0.06, relaxation: 0.01 },
    axis: [0, 1, 0],
  },
  cube: {
    supportContact: 'shaft',
    body: [{ shape: { type: 'box', half: [cube.half, cube.half, cube.half], round: cube.round } }],
    mass: 0.071, // manual, 2.5 oz
    // A thin hollow box has the same inertia about every axis.
    inertia: Array(3).fill((10 / 9) * 0.071 * cube.half ** 2) as unknown as Vec3,
    material: { friction: 0.52, restitution: 0.45 }, // estimates, fabric over vinyl on carpet
    drag: 0.028, // estimate, Cd 0.8 over one face
    // Estimate. At 2 kPa a wheel that has dented one face by 3 cm covers about
    // 40 cm², so it feels 8 N. Squeezing out the air raises that further in.
    skin: { stiffness: 200, firm: 0.05, relaxation: 0.008 },
  },
}
