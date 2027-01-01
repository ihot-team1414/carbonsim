// Pieces that bend. The solids of the body are joined by springs, and the shape
// at any moment is one small turn for each solid. Where the solids are follows
// from the joints, so three numbers a solid describe the whole piece. Nothing
// here touches the WebAssembly, so a viewer can use it.
import type { Vec3 } from '../../robot'
import {
  add,
  compose,
  conjugate,
  cos,
  identity,
  length,
  multiply,
  normalize,
  rotate,
  sin,
  turn,
  type Pose,
  type Quat,
} from './math'
import type { Solid } from './shapes'
import type { Bend, PieceSpec } from './types'

/** Where a piece is and how it is bent, as `PieceState` and `Track` report it. */
export type BentPose = Pose & { bend?: readonly number[] }

export type Chain = {
  /** Middle of each solid at rest, and the mean of them all. */
  at: Vec3[]
  mean: Vec3
  joints: (Required<Bend> & {
    a: number
    b: number
    /** From the middle of each solid to the joint, at rest. */
    armA: Vec3
    armB: Vec3
  })[]
  /** Turns the gaps between joined solids into places for all of them. */
  inverse: Float64Array
}

const chains = new WeakMap<PieceSpec, Chain>()
export function chainOf(spec: PieceSpec): Chain | undefined {
  if (!spec.bends) return
  let chain = chains.get(spec)
  if (chain) return chain
  const at = spec.body.map((s): Vec3 => s.at ?? [0, 0, 0])
  const n = at.length
  if (spec.cavity) throw new Error('A piece that bends cannot have a cavity')
  const joints = spec.bends.map((bend) => {
    const [a, b] = bend.between
    if (a === b || !at[a] || !at[b]) throw new Error(`No solids ${a} and ${b} to join`)
    const armA = add(bend.at, at[a], -1),
      armB = add(bend.at, at[b], -1)
    const { relaxation = 0.003, firm = 1.1 } = bend
    return { ...bend, relaxation, firm, a, b, armA, armB }
  })
  // Joints as springs of equal strength give the least squares places of the
  // solids. Pin the mean, then invert once.
  const m = new Float64Array(n * n).fill(1 / n)
  for (const { a, b } of joints) {
    m[a * n + a]++
    m[b * n + b]++
    m[a * n + b]--
    m[b * n + a]--
  }
  chain = {
    at,
    joints,
    mean: at.reduce((s, p) => add(s, p, 1 / n), [0, 0, 0] as Vec3),
    inverse: invert(m, n),
  }
  chains.set(spec, chain)
  return chain
}
function invert(m: Float64Array, n: number) {
  const out = new Float64Array(n * n)
  for (let i = 0; i < n; i++) out[i * n + i] = 1
  // The matrix is symmetric and positive if every solid is joined to the rest.
  for (let i = 0; i < n; i++) {
    const pivot = m[i * n + i]
    if (!(pivot > 1e-9)) throw new Error('Every solid of a piece that bends has to be joined')
    for (let k = 0; k < n; k++) {
      m[i * n + k] /= pivot
      out[i * n + k] /= pivot
    }
    for (let j = 0; j < n; j++) {
      const f = m[j * n + i]
      if (j === i || !f) continue
      for (let k = 0; k < n; k++) {
        m[j * n + k] -= f * m[i * n + k]
        out[j * n + k] -= f * out[i * n + k]
      }
    }
  }
  return out
}

const whole = ([x, y, z]: Vec3): Quat => [
  x,
  y,
  z,
  Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z)),
]
/** Pose of each solid's middle in the piece's own frame. Its axes are those the
 *  piece had at rest. */
export function framesOf(chain: Chain, bend?: readonly number[]): Pose[] {
  const { at, mean, joints, inverse } = chain
  if (!bend) return at.map((position) => ({ position, rotation: identity }))
  const n = at.length
  const turns = at.map((_, i) => whole([bend[3 * i], bend[3 * i + 1], bend[3 * i + 2]]))
  const pull = new Float64Array(3 * n)
  for (const { a, b, armA, armB } of joints) {
    // From the middle of one to the middle of the other, by way of the joint.
    const step = add(rotate(turns[a], armA), rotate(turns[b], armB), -1)
    for (let k = 0; k < 3; k++) {
      pull[3 * a + k] -= step[k]
      pull[3 * b + k] += step[k]
    }
  }
  return turns.map((rotation, i) => {
    const position = [...mean]
    for (let j = 0; j < n; j++)
      for (let k = 0; k < 3; k++) position[k] += inverse[i * n + j] * pull[3 * j + k]
    return { position: position as unknown as Vec3, rotation }
  })
}

/** World pose of every solid of a piece, bent or not, to draw its shape at. */
export function solidPoses(spec: PieceSpec, at: BentPose): Pose[] {
  const chain = chainOf(spec)
  const frames = chain && framesOf(chain, at.bend)
  return spec.body.map(({ at: middle = [0, 0, 0], rotation = identity }, i) =>
    compose(compose(at, frames ? frames[i] : { position: middle, rotation: identity }), {
      position: [0, 0, 0],
      rotation,
    }),
  )
}

/** The frame and bend that describe solids at some world poses. `last` is the
 *  frame's rotation a step ago, which keeps it from flipping over. */
export function bendOf(chain: Chain, solids: readonly Pose[], last: Quat): Required<BentPose> {
  const { mean } = chain
  const sum = [0, 0, 0, 0]
  let middle: Vec3 = [0, 0, 0]
  for (const { position, rotation: q } of solids) {
    const near = q[0] * last[0] + q[1] * last[1] + q[2] * last[2] + q[3] * last[3]
    for (let k = 0; k < 4; k++) sum[k] += near < 0 ? -q[k] : q[k]
    middle = add(middle, position, 1 / solids.length)
  }
  const size = sum[0] ** 2 + sum[1] ** 2 + sum[2] ** 2 + sum[3] ** 2
  const rotation = size > 1e-9 ? normalize(sum as unknown as Quat) : last
  const back = conjugate(rotation)
  return {
    position: add(middle, rotate(rotation, mean), -1),
    rotation,
    bend: solids.flatMap((s) => {
      const [x, y, z, w] = multiply(back, s.rotation)
      return w < 0 ? [-x, -y, -z] : [x, y, z]
    }),
  }
}

/** How much harder a joint pushes back once it is bent, for the square of the
 *  chord `turnBetween` gives. It doubles near `firm`, and grows without end toward
 *  half a turn. A joint past that would tie a ring into a figure of eight for good.
 *  `push` multiplies the torque, `slope` how fast that rises, and `stored` is the
 *  energy, each over the plain stiffness. */
export function firmness(chord: number, firm: number) {
  const x = Math.min(chord, 3.9)
  const near = 4 - x,
    f = 1 / (firm * firm)
  // Spelled out, because engines do not agree on the last bit of a power.
  const cube = x * x * x,
    fourth = cube * x
  const once = (20 * fourth - 4 * x * fourth) / (16 * near * near)
  const twice =
    ((80 * cube - 20 * fourth) * near + 2 * (20 * fourth - 4 * x * fourth)) /
    (16 * near * near * near)
  const more = f * (x + once / 2)
  return {
    push: 1 + more,
    slope: 1 + more + 2 * x * f * (1 + twice / 2),
    stored: x / 2 + (f / 4) * (x * x + (x * fourth) / (16 * near)),
  }
}

/** A bend as two bytes a number, about 0.003° each. Sixteen solids take 96 bytes.
 *  Leave it out of a message while the piece is as good as straight. */
export const packBend = (bend: readonly number[]) =>
  Int16Array.from(bend, (v) => Math.round(v * 32767))
export const unpackBend = (packed: ArrayLike<number>) => Array.from(packed, (v) => v / 32767)

/** Solid round material: Young's modulus and shear modulus, Pa, and how long it
 *  takes to recover from a bend, s. */
export type Elastic = { young: number; shear?: number; relaxation?: number }
type Soft = Pick<PieceSpec, 'body' | 'bends'>

const { PI } = Math
// Springs that make a chain of segments bend and twist like a round bar.
function joint(between: [number, number], at: Vec3, along: Vec3, step: number, tube: number) {
  return ({ young, shear = 0.36 * young, relaxation }: Elastic): Bend => {
    const area = (PI * tube * tube * tube * tube) / 4
    return {
      between,
      at,
      along,
      bend: (young * area) / step,
      twist: (shear * 2 * area) / step,
      ...(relaxation === undefined ? {} : { relaxation }),
    }
  }
}

/** A ring of round bar lying flat, with its axis along Y. `radius` runs to the
 *  middle of the bar. With 12 segments its corners snag where a smooth ring slides
 *  through, and past 20 the solver no longer keeps up. */
export function softRing(radius: number, tube: number, material: Elastic, segments = 16): Soft {
  const half = PI / segments
  // A polygon with the same mean radius as the circle.
  const inner = radius / (1 + half ** 2 / 6)
  const point = (r: number, a: number): Vec3 => [r * cos(a), 0, r * sin(a)]
  const body = Array.from({ length: segments }, (_, i): Solid => {
    const a = 2 * half * i
    // Lay local Y along the tangent, which is Z turned about Y by -a.
    const rotation = multiply(turn([0, 1, 0], -a), [Math.SQRT1_2, 0, 0, Math.SQRT1_2])
    return {
      shape: { type: 'capsule', halfHeight: (inner * sin(half)) / cos(half), radius: tube },
      at: point(inner, a),
      rotation,
    }
  })
  const bends = body.map((_, i) => {
    const a = 2 * half * (i + 0.5)
    const along: Vec3 = [-sin(a), 0, cos(a)]
    const step = (2 * PI * radius) / segments
    return joint([i, (i + 1) % segments], point(inner / cos(half), a), along, step, tube)(material)
  })
  return { body, bends }
}

/** A straight round bar along Y, with its middle at the origin. */
export function softRod(long: number, tube: number, material: Elastic, segments = 8): Soft {
  const step = long / segments
  const y = (i: number) => (i - segments / 2) * step
  return {
    body: Array.from({ length: segments }, (_, i) => ({
      shape: { type: 'capsule', halfHeight: Math.max(0, step / 2), radius: tube },
      at: [0, y(i + 0.5), 0],
    })),
    bends: Array.from({ length: segments - 1 }, (_, i) =>
      joint([i, i + 1], [0, y(i + 1), 0], [0, 1, 0], step, tube)(material),
    ),
  }
}

/** Carries a drawn surface along as a piece bends. `points` are its vertices, and
 *  `normals` their normals, x y z in turn, in the frame of the piece at rest. The
 *  result writes where they go for a bend, in the same frame. */
export function bindMesh(spec: PieceSpec, points: ArrayLike<number>, normals?: ArrayLike<number>) {
  const chain = chainOf(spec)
  if (!chain) throw new Error('Only a piece that bends has a surface to bind')
  const { at, joints } = chain
  // Between the middles of two solids the material follows a smooth curve that
  // the joint pulls into shape, and turns evenly from one to the other.
  const curve = (frames: readonly Pose[]) =>
    joints.map(({ a, b, armA, armB }) => {
      const from = compose(frames[a], { position: armA, rotation: identity }).position
      const to = compose(frames[b], { position: armB, rotation: identity }).position
      return [frames[a].position, add(from, add(to, from, -1), 0.5), frames[b].position]
    })
  const along = ([a, joint, b]: readonly Vec3[], u: number, k: number) =>
    (1 - u) ** 2 * a[k] + 2 * u * (1 - u) * joint[k] + u * u * b[k]
  const rest = curve(framesOf(chain))
  const count = points.length / 3
  const owner = new Uint16Array(count),
    share = new Float32Array(count),
    offsets = new Float32Array(3 * count)
  const ahead = (p: Vec3, middle: Vec3, arm: Vec3) => {
    const off = add(p, middle, -1)
    return (off[0] * arm[0] + off[1] * arm[1] + off[2] * arm[2]) / (length(...arm) || 1)
  }
  for (let i = 0; i < count; i++) {
    const p: Vec3 = [points[3 * i], points[3 * i + 1], points[3 * i + 2]]
    let least = Infinity
    joints.forEach(({ a, b, at: joint, armA, armB }, j) => {
      // The joint it lies next to, between the middles of the two solids.
      const pastA = ahead(p, at[a], armA),
        pastB = ahead(p, at[b], armB)
      const far = length(...add(p, joint, -1)) - 4 * Math.min(0, pastA, pastB)
      if (far >= least) return
      least = far
      owner[i] = j
      const [u, v] = [Math.max(0, pastA), Math.max(0, pastB)]
      share[i] = u + v > 0 ? u / (u + v) : 0.5
    })
    for (let k = 0; k < 3; k++) offsets[3 * i + k] = p[k] - along(rest[owner[i]], share[i], k)
  }
  return (bend: readonly number[], out: Float32Array, turned?: Float32Array) => {
    const frames = framesOf(chain, bend)
    const now = curve(frames)
    for (let i = 0; i < count; i++) {
      const { a, b } = joints[owner[i]]
      const u = share[i]
      const p = frames[a].rotation,
        q = frames[b].rotation
      const near = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -u : u
      const x = (1 - u) * p[0] + near * q[0],
        y = (1 - u) * p[1] + near * q[1],
        z = (1 - u) * p[2] + near * q[2],
        w = (1 - u) * p[3] + near * q[3]
      const scale = 2 / (x * x + y * y + z * z + w * w)
      const spin = (from: ArrayLike<number>, to: Float32Array) => {
        const [vx, vy, vz] = [from[3 * i], from[3 * i + 1], from[3 * i + 2]]
        const tx = scale * (y * vz - z * vy),
          ty = scale * (z * vx - x * vz),
          tz = scale * (x * vy - y * vx)
        to[3 * i] = vx + w * tx + y * tz - z * ty
        to[3 * i + 1] = vy + w * ty + z * tx - x * tz
        to[3 * i + 2] = vz + w * tz + x * ty - y * tx
      }
      spin(offsets, out)
      for (let k = 0; k < 3; k++) out[3 * i + k] += along(now[owner[i]], u, k)
      if (normals && turned) spin(normals, turned)
    }
  }
}
