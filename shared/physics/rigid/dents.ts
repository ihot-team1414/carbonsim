// Where a piece is squeezed, and how deeply, worked out from poses alone. The
// solver and the renderer share this, so a drawn dent is the one that pushes
// back, a replay shows it again, and nothing extra crosses the network. This
// file never touches the WebAssembly, so a viewer can import it on its own.
import type { RobotSpec, Vec3 } from '../../robot'
import { chainOf, framesOf, type BentPose, type Chain } from './flexible'
import {
  add,
  compose,
  conjugate,
  dot,
  identity,
  multiply,
  relative,
  rotate,
  type Pose,
  type Quat,
} from './math'
import { Mechanism } from './mechanism'
import { field, halfThickness, reachOf, surfaceOf, type Solid, type Surface } from './shapes'
import type { PieceSpec } from './types'
import { resolvedSkin, wheelDents, type Pressed, type Skin } from './wheels'

export type Compiled = Omit<PieceSpec, 'center'> & {
  center: Vec3
  reach: number
  surface: ReturnType<typeof surfaceOf>
  parts: {
    surface: ReturnType<typeof surfaceOf>
    skin: Required<Skin>
    /** Depth that counts as one firm squeeze, however thin the part is. */
    firm: number
  }[]
  /** Part of the piece behind each of its outside colliders. */
  partOf: number[]
  /** Set for a piece that bends, with each solid in a frame of its own. */
  chain?: Chain
  solids: {
    surface: ReturnType<typeof surfaceOf>
    /** Its shape alone, and how that is turned in the solid's frame. */
    shape: ReturnType<typeof surfaceOf>
    turned: Quat
    reach: number
    center: Vec3
  }[]
}
const ringSides = 16 // as in rapier.ts
const compiled = new WeakMap<PieceSpec, Compiled>()
export function compile(spec: PieceSpec): Compiled {
  let piece = compiled.get(spec)
  if (piece) return piece
  piece = {
    ...spec,
    center: spec.center ?? [0, 0, 0],
    reach: reachOf(spec.body),
    surface: surfaceOf(spec.body),
    parts: spec.body.map((part) => {
      const skin = resolvedSkin(part.skin ?? spec.skin)
      return {
        surface: surfaceOf([part], spec.rollerBore),
        skin,
        firm: Math.min(skin.firm, halfThickness(part.shape)),
      }
    }),
    partOf: spec.body.flatMap((part, i) =>
      Array(part.shape.type === 'torus' ? ringSides : 1).fill(i),
    ),
    chain: chainOf(spec),
    solids: spec.bends
      ? spec.body.map(({ shape, rotation }) => ({
          surface: surfaceOf([{ shape, rotation }]),
          shape: field(shape),
          turned: rotation ?? identity,
          reach: reachOf([{ shape }]),
          center: [0, 0, 0],
        }))
      : [],
  }
  compiled.set(spec, piece)
  return piece
}

// Inverse inertia about body axes, turned into the world.
export function spread(q: Quat, [a, b, c]: Vec3) {
  const x = rotate(q, [1, 0, 0]),
    y = rotate(q, [0, 1, 0]),
    z = rotate(q, [0, 0, 1])
  const term = (i: number, j: number) => (x[i] * x[j]) / a + (y[i] * y[j]) / b + (z[i] * z[j]) / c
  return [term(0, 0), term(0, 1), term(0, 2), term(1, 1), term(1, 2), term(2, 2)]
}
const still = { velocity: [0, 0, 0] as Vec3, spin: [0, 0, 0] as Vec3 }
/** A piece at a pose, as the wheel solver sees it. */
export function pressedBody(piece: Compiled, at: BentPose, motion = still): Pressed {
  const { position, rotation } = at
  if (piece.chain) {
    const frames = framesOf(piece.chain, at.bend).map((frame) => compose(at, frame))
    return {
      center: add(position, rotate(rotation, piece.center)),
      velocity: motion.velocity,
      spin: motion.spin,
      inverseMass: 1 / piece.mass,
      inverseInertia: spread(rotation, piece.inertia),
      parts: frames.map((frame, i) => pressedSolid(piece, i, frame)),
      joined: frames.map((frame, i) => ({ at: frame.position, reach: piece.solids[i].reach })),
    }
  }
  return {
    center: add(position, rotate(rotation, piece.center)),
    velocity: motion.velocity,
    spin: motion.spin,
    inverseMass: 1 / piece.mass,
    inverseInertia: spread(rotation, piece.inertia),
    parts: piece.parts.map(({ surface, skin }) =>
      contactSurface(surface, skin, position, rotation),
    ),
  }
}

/** The surface of one solid of a piece that bends, where it is now. */
export function pressedSolid(piece: Compiled, i: number, { position, rotation }: Pose) {
  const { shape, turned } = piece.solids[i]
  return contactSurface(shape, piece.parts[i].skin, position, multiply(rotation, turned))
}

// Transform each tread sample and its normal without temporary vectors.
function contactSurface(
  shape: ReturnType<typeof field>,
  skin: Required<Skin>,
  [ax, ay, az]: Vec3,
  [x, y, z, w]: Quat,
) {
  return {
    skin,
    surface(px: number, py: number, pz: number, out: Surface) {
      const u = px - ax,
        v = py - ay,
        s = pz - az
      let tx = 2 * (z * v - y * s),
        ty = 2 * (x * s - z * u),
        tz = 2 * (y * u - x * v)
      shape(
        u + w * tx - y * tz + z * ty,
        v + w * ty - z * tx + x * tz,
        s + w * tz - x * ty + y * tx,
        out,
      )
      const { x: a, y: b, z: c } = out
      tx = 2 * (y * c - z * b)
      ty = 2 * (z * a - x * c)
      tz = 2 * (x * b - y * a)
      out.x = a + w * tx + y * tz - z * ty
      out.y = b + w * ty + z * tx - x * tz
      out.z = c + w * tz + x * ty - y * tx
    },
  }
}

/** A dent in a piece, in the piece's own frame. */
export type Dent = {
  /** Deepest point of whatever is pressing in. */
  at: Vec3
  /** Outward from the piece. The skin gives way along its reverse. */
  normal: Vec3
  depth: number
  /** Index of the roller or link collider in the robot's spec. */
  roller?: number
  collider?: number
  /** Spring force of a roller's dent, N. A collider's depends on the solver. */
  force?: number
  /** Axle and tread radius of a roller, for drawing the groove it leaves. */
  axis?: Vec3
  radius?: number
  /** Mixed shaft. Centre is measured along the axle from the piece origin. */
  band?: { index: number; center: number; width: number }
}

/** Dents a robot makes in a piece. `links` holds world poses by link name, as
 *  `Track.sample` returns them. The pose of a piece that bends carries its bend,
 *  and the dents are where that puts its surface. */
export function dents(
  spec: PieceSpec,
  at: BentPose,
  robot: RobotSpec,
  links: Readonly<Record<string, Pose>>,
): Dent[] {
  const piece = compile(spec)
  const local = (point: Vec3): Vec3 =>
    relative(at, { position: point, rotation: identity }).position
  const turn = (v: Vec3) => rotate(conjugate(at.rotation), v)
  const mechanism = mechanismFor(robot)
  const shafts = mechanism.shafts(mechanism.links.map((id) => links[id]))
  const found: Dent[] = wheelDents(shafts, pressedBody(piece, at)).map((patch) => {
    const shaft = shafts[patch.shaft]
    const wheel = patch.wheel
    const tread = wheel === undefined ? undefined : shaft.treads?.[wheel]
    return {
      at: local(patch.at),
      normal: turn(patch.normal),
      depth: patch.depth,
      roller: patch.shaft,
      force: patch.force,
      axis: turn(shaft.axis),
      radius: tread?.radius ?? shaft.radius,
      ...(tread &&
        wheel !== undefined && {
          band: {
            index: wheel,
            center: dot(add(shaft.center, at.position, -1), shaft.axis) + shaft.wheels[wheel],
            width: tread.width,
          },
        }),
    }
  })
  const bodies = bodiesOf(piece, at)
  robot.colliders.forEach((part, collider) => {
    for (const { body, pose } of bodies) {
      const dent = sink(body, pose, part, links[part.link])
      if (dent) found.push({ ...into(at, pose, dent), collider })
    }
  })
  return found
}

const mechanisms = new WeakMap<RobotSpec, Mechanism>()
function mechanismFor(spec: RobotSpec) {
  let mechanism = mechanisms.get(spec)
  if (!mechanism) mechanisms.set(spec, (mechanism = new Mechanism(spec)))
  return mechanism
}

const fields = new WeakMap<Solid, ReturnType<typeof surfaceOf>>()
const inner: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
const outer: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
type Body = Pick<Compiled, 'surface' | 'reach' | 'center'>
// Everything that moves as one: the piece, or each solid of one that bends.
function bodiesOf(piece: Compiled, at: BentPose): { body: Body; pose: Pose }[] {
  if (!piece.chain) return [{ body: piece, pose: at }]
  return framesOf(piece.chain, at.bend).map((frame, i) => ({
    body: piece.solids[i],
    pose: compose(at, frame),
  }))
}
function into(at: Pose, from: Pose, dent: Dent): Dent {
  if (at === from) return dent
  const back = relative(at, from)
  return {
    ...dent,
    at: compose(back, { position: dent.at, rotation: identity }).position,
    normal: rotate(back.rotation, dent.normal),
  }
}
/** The point of a solid that lies deepest inside a piece, if any does. */
export function deepest(piece: Compiled, at: BentPose, solid: Solid, on: Pose): Dent | undefined {
  let best: Dent | undefined
  for (const { body, pose } of bodiesOf(piece, at)) {
    const dent = sink(body, pose, solid, on)
    if (dent && !(best && best.depth >= dent.depth)) best = into(at, pose, dent)
  }
  return best
}
function sink(piece: Body, at: Pose, solid: Solid, on: Pose): Dent | undefined {
  let field = fields.get(solid)
  if (!field) fields.set(solid, (field = surfaceOf([solid])))
  // Work in the solid's frame. Slide downhill on the piece's distance, which has
  // a single valley, and step back onto the solid after every move.
  const pose = relative(on, at)
  const inverse = conjugate(pose.rotation)
  const onto = (p: Vec3): Vec3 => {
    field(p[0], p[1], p[2], outer)
    return outer.d > 0 ? add(p, [outer.x, outer.y, outer.z], -outer.d) : p
  }
  const measure = (p: Vec3) => {
    const q = rotate(inverse, add(p, pose.position, -1))
    piece.surface(q[0], q[1], q[2], inner)
    return q
  }
  let point = onto(add(pose.position, rotate(pose.rotation, piece.center)))
  let best: { q: Vec3; d: number; n: Vec3 } | undefined
  for (let i = 0, stride = 0.06; i < 40; i++, stride *= 0.86) {
    const q = measure(point)
    if (i === 0 && inner.d > 2 * piece.reach) return
    const n: Vec3 = [inner.x, inner.y, inner.z]
    if (!best || inner.d < best.d) best = { q, d: inner.d, n }
    point = onto(add(point, rotate(pose.rotation, n), -stride))
  }
  if (!best || best.d >= 0) return
  return { at: best.q, normal: best.n, depth: -best.d }
}
