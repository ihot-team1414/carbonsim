// CRESCENDO manual §5.2 and G404–405, G414, G422–424. All distances
// include the outer tape edge. Coordinates are mirrored in X, never Z.
import type { Body } from '../../shared/physics'
import {
  LENGTH,
  POST_HALF,
  SOURCES,
  STAGES,
  tape,
  WING_X,
  X,
  sign,
  type Alliance,
  type XZ,
} from './field'

export const wingEdge = WING_X + tape / 2
export const centerEdge = (LENGTH + tape) / 2
export const ampLength = 130 * 0.0254,
  ampDepth = 17.75 * 0.0254
export const sourceDepth = 18.75 * 0.0254
export const podiumWidth = 10 * 0.0254
export const opponent = (side: Alliance) => (side === 'blue' ? 'red' : 'blue')
export type Footprint = Pick<Body, 'x' | 'z' | 'yaw' | 'half'>
const { sin, cos, abs, max, min, hypot } = Math
const eps = 1e-9
export const reach = (b: Footprint) => b.half * (abs(cos(b.yaw)) + abs(sin(b.yaw)))
export function fieldZone(side: Alliance, b: Footprint) {
  const x = X(side, b.x),
    r = reach(b)
  if (x - r <= wingEdge + eps) return 'Home wing'
  if (x + r >= LENGTH - wingEdge - eps) return 'Opponent wing'
  return 'Midfield'
}
export function acrossCenter(side: Alliance, b: Footprint) {
  return X(side, b.x) - reach(b) > centerEdge + eps
}
export function transferRule(side: Alliance, b: Footprint, auto: boolean) {
  const zone = fieldZone(side, b)
  if (auto && zone !== 'Home wing') return 'G404'
  if (zone === 'Opponent wing') return 'G414'
}
// For an assisted transfer to the home wing, check both ends of the
// feed stroke. The referee judges the actual release and free Note.
export function canFeedHome(side: Alliance, b: Body, auto: boolean, stroke: number) {
  return (
    !transferRule(side, b, auto) &&
    !transferRule(side, { ...b, x: b.x + stroke * b.vx, yaw: b.yaw + stroke * b.omega }, auto)
  )
}

function markings(side: Alliance) {
  const { a, b } = SOURCES[side]
  // The Source is a parallelogram. Its short sides are parallel to the
  // alliance wall and depth is measured normal to the diagonal wall.
  const dz = (sourceDepth * hypot(b.x - a.x, b.z - a.z)) / abs(b.x - a.x)
  const source = [a, b, { x: b.x, z: b.z - dz }, { x: a.x, z: a.z - dz }]
  const amp = [
    { x: X(side, 0), z: 0 },
    { x: X(side, ampLength), z: 0 },
    { x: X(side, ampLength), z: ampDepth },
    { x: X(side, 0), z: ampDepth },
  ]
  const leg = STAGES[side].posts[0]
  const podium = { x: leg.x - sign(side) * POST_HALF, z: leg.z }
  return { source, amp, podium, stage: STAGES[side].zone }
}
export const markingsFor = { blue: markings('blue'), red: markings('red') }

// Separating axes of the oriented bumper and the convex tape outline.
// Project both shapes, so grazing a corner or straddling a strip counts.
export function overlaps(b: Footprint, polygon: readonly XZ[]) {
  const c = cos(b.yaw),
    s = sin(b.yaw)
  function separated(u: number, v: number) {
    const r = b.half * (abs(c * u + s * v) + abs(c * v - s * u))
    let lo = Infinity,
      hi = -Infinity
    for (const p of polygon) {
      const d = (p.x - b.x) * u + (p.z - b.z) * v
      lo = min(lo, d)
      hi = max(hi, d)
    }
    return lo > r + eps || hi < -r - eps
  }
  if (separated(c, s) || separated(-s, c)) return false
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i],
      p = polygon[(i + 1) % polygon.length]
    if (separated(p.z - a.z, a.x - p.x)) return false
  }
  return true
}
export function pocket(owner: Alliance, b: Footprint) {
  const zone = markingsFor[owner]
  if (b.z < ampDepth + reach(b) + eps && overlaps(b, zone.amp)) return 'Amp'
  if (b.z + reach(b) >= zone.source[3].z - eps && overlaps(b, zone.source)) return 'Source'
}
export function onPodium(owner: Alliance, b: Footprint) {
  const { x, z } = markingsFor[owner].podium
  if (abs(b.x - x) > reach(b) + 0.001 || abs(b.z - z) > reach(b) + podiumWidth / 2) return false
  return overlaps({ ...b, half: b.half + 0.001 }, [
    { x, z: z - podiumWidth / 2 },
    { x, z: z + podiumWidth / 2 },
  ])
}
export function protectedContact(
  owner: Alliance,
  robot: Footprint,
  rival: Footprint,
  endgame: boolean,
  raised = false,
) {
  const sector = pocket(owner, robot) ?? pocket(owner, rival)
  if (sector) return { rule: 'G423', area: sector } as const
  if (!endgame && onPodium(owner, robot)) return { rule: 'G422', area: 'Podium' } as const
  const stage = markingsFor[owner].stage
  if (((endgame || raised) && overlaps(robot, stage)) || (endgame && overlaps(rival, stage)))
    return { rule: 'G424', area: 'Stage' } as const
}
