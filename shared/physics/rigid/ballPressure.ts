import { dot, type Vec3 } from './math'
import type { PieceSpec } from './types'

// Approximate a foam ball by independently compressible columns. Local
// pressure grows with dent, as does the area of the loaded spherical cap.
// Integrating gives F = pi * radius * foundation stiffness * dent².
// Each plate in the measurement pressed by half the total shortening.
// The column compliances of two balls add, as do their curvatures.
export function columnCompliance({ plateStiffness, plateTravel }: PieceSpec, radius: number) {
  if (plateStiffness && plateTravel) return (radius * plateTravel) / (4 * plateStiffness)
}

export type PressureBody = {
  inverse: number
  acceleration: [number, number, number]
  neighbours?: FoamPair[]
  backing?: [number, number, number]
}

export type Bearing = {
  a: PressureBody
  b?: PressureBody
  normal: Vec3
  force: number
}

export type SupportReaction = Bearing & { previous: number }

export type FoamPair = Bearing & {
  b: PressureBody
  depth: number
  speed: number
  base: number
  coefficient: number
  limit: number
}

function addLoad(body: PressureBody, normal: Vec3, force: number) {
  const change = body.inverse * force
  for (let i = 0; i < 3; i++) body.acceleration[i] += normal[i] * change
}

// Closing acceleration before this row receives its own reaction. With
// inverse reduced mass w and free indentation q, backward Euler gives
// d + dt² w F(d) = q. Use the positive quadratic root without subtracting
// nearly equal terms, reverting to the bare contact for small loads.
function pressure(row: FoamPair, free: number, inverse: number, dt: number) {
  const { depth, speed, base, coefficient, limit } = row
  const q = depth + (speed * dt + dt * dt * free)
  if (q <= 0) return 0
  const mobility = dt * dt * inverse
  const d = (2 * q) / (1 + Math.sqrt(1 + 4 * mobility * coefficient * q))
  const load = d < base / coefficient ? base * (q / (1 + mobility * base)) : coefficient * d * d
  return Math.min(limit, load)
}

// Solve coupled contacts before applying any of the extra forces. A
// support without a second body is fixed. Only predict its reaction,
// since the rigid solver applies that impulse to the real bodies.
export function balance(pairs: FoamPair[], supports: SupportReaction[], dt: number) {
  // A missed fraction of a collision step can leave intersecting spheres
  // in free flight. That geometry alone has no stored pressure. Start at
  // actual closing loads and opposing supports, then follow the chain.
  // A glancing floor reaction can have a tiny axial projection. Only
  // seed a chain if its estimated axial load reaches the crossover of
  // the rigid contact and foam curves. Use previous support reactions
  // for this test alone. Solve the actual impulses afresh below.
  for (const { a, normal, previous } of supports) {
    const backing = (a.backing ??= [...a.acceleration])
    for (let i = 0; i < 3; i++) backing[i] -= normal[i] * previous * a.inverse
  }
  const backed = new Set<PressureBody>()
  for (const pair of pairs) {
    const { a, b, normal, base, coefficient } = pair
    ;(a.neighbours ??= []).push(pair)
    ;(b.neighbours ??= []).push(pair)
    const closing =
      dot(a.backing ?? a.acceleration, normal) - dot(b.backing ?? b.acceleration, normal)
    if (closing > ((a.inverse + b.inverse) * base ** 2) / coefficient) backed.add(a)
  }
  for (const body of backed) for (const { a, b } of body.neighbours!) backed.add(body === a ? b : a)
  if (!backed.size) return
  const rows: (FoamPair | Bearing)[] = [
    ...pairs.filter((p) => backed.has(p.a)),
    ...supports.filter((p) => backed.has(p.a)),
  ]
  for (let pass = 0; pass < 512; pass++) {
    let residual = 0
    for (const row of rows) {
      const { a, b, normal, force } = row
      const inverse = a.inverse + (b?.inverse ?? 0)
      const closing = dot(a.acceleration, normal) - (b ? dot(b.acceleration, normal) : 0)
      const next =
        'coefficient' in row
          ? pressure(row, closing + force * inverse, inverse, dt)
          : Math.max(0, force + closing / inverse)
      const change = next - force
      if (!change) continue
      row.force = next
      addLoad(a, normal, -change)
      if (b) addLoad(b, normal, change)
      residual = Math.max(residual, Math.abs(change) * inverse)
    }
    if (residual < 1e-5) return
  }
}
