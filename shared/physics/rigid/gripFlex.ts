import { dot, length, rotate, type Quat, type Vec3 } from './math'

/** Impulse the grip would need if the support did not bend. All vectors
 * are world-space except the principal moments in the piece frame. */
export type GripDemand = {
  link: number
  at: Vec3
  push: Vec3
  twist: Vec3
  mass: number
  inertia: Vec3
  rotation: Quat
  limit: number
  torsion: number
}

export type GripResponse = {
  mount: number
  force: Vec3
  moment: Vec3
  velocity: Vec3
  spin: Vec3
}

const axes: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const zero: Vec3 = [0, 0, 0]

// Symmetric positive definite. The piece contributes a strictly positive
// diagonal even when two contacts have the very same spring response.
function solve(rows: Float64Array[], diagonal: number[], rhs: number[]) {
  const n = rows.length
  const a = rows.map((row, i) => {
    const copy = row.slice()
    copy[i] += diagonal[i]
    return copy
  })
  const x = rhs.slice()
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const factor = a[j][i] / a[i][i]
      if (!factor) continue
      for (let k = i + 1; k < n; k++) a[j][k] -= factor * a[i][k]
      x[j] -= factor * x[i]
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let k = i + 1; k < n; k++) x[i] -= a[i][k] * x[k]
    x[i] /= a[i][i]
  }
  return x
}

/** Solve the grip and all its supporting springs in the same step. A
 * delayed reaction from a heavy piece can destabilize a light mounting
 * plate. A second grip sharing the mast must also see the first one's
 * motion. The usual one-piece solve has only six rows. */
export function flexGrips(
  grips: GripDemand[],
  response: (grip: GripDemand, force: Vec3, moment: Vec3) => GripResponse[],
  apply: (row: GripResponse, impulse: number) => void,
) {
  const rows: GripResponse[][] = []
  const inverse: number[] = [],
    demand: number[] = [],
    limits: number[] = []
  for (const g of grips) {
    for (const spin of [false, true]) {
      const cap = spin ? g.torsion : g.limit
      if (!cap) continue
      limits.push(cap)
      for (const [i, axis] of axes.entries()) {
        const unit = rotate(g.rotation, axis)
        const mass = spin ? g.inertia[i] : g.mass
        rows.push(response(g, spin ? zero : unit, spin ? unit : zero))
        inverse.push(1 / mass)
        demand.push(dot(spin ? g.twist : g.push, unit) / mass)
      }
    }
  }
  // The support moves opposite to the applied impulse. Its mobility
  // therefore adds to the piece's inverse mass in the relative motion.
  const matrix = rows.map(() => new Float64Array(rows.length))
  for (const [i, row] of rows.entries()) {
    for (let j = 0; j <= i; j++) {
      let v = 0
      for (const a of row)
        for (const b of rows[j])
          if (a.mount === b.mount) v += dot(a.force, b.velocity) + dot(a.moment, b.spin)
      matrix[i][j] = matrix[j][i] = v
    }
  }
  // A slipping grip scales the whole force or couple, never its axes
  // independently. Increase its inverse mass by the saturation ratio.
  const diagonal = inverse.slice()
  let impulse: number[] = []
  // Near slip, clipping one grip can change the impulse a second
  // grip needs on the same light mount. Let that load redistribute.
  // Unsaturated grips still need only one solve.
  for (let pass = 0; pass < 64; pass++) {
    impulse = solve(matrix, diagonal, demand)
    let changed = false
    for (const [k, cap] of limits.entries()) {
      const i = k * 3
      const norm = length(impulse[i], impulse[i + 1], impulse[i + 2])
      const old = diagonal[i] / inverse[i]
      const scale = Math.max(1, (old * norm) / cap)
      if (Math.abs(scale - old) > 1e-8 * scale) changed = true
      for (let j = i; j < i + 3; j++) {
        diagonal[j] = inverse[j] * scale
        if (norm > cap) impulse[j] *= cap / norm
      }
    }
    if (!changed) break
  }
  for (const [i, row] of rows.entries()) for (const r of row) apply(r, -impulse[i])
}
