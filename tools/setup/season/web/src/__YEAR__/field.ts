// The __YEAR__ field. Every measurement comes from tools/__YEAR__/field.json, in
// metres: x from the blue wall to the red wall, y up, z toward the scoring table.
import type { Box } from '../../shared/planning'
import type { Center } from '../../shared/sim'
import file from '../../tools/__YEAR__/field.json'

export type XZ = Center
export type Alliance = 'blue' | 'red'
export const sides: Alliance[] = ['blue', 'red']
export const other = (side: Alliance): Alliance => (side === 'blue' ? 'red' : 'blue')

type Fixture = { name: string; box: Box; height: number }
export type Goal = Fixture & { side: Alliance; points: Record<string, number> }
export type PieceKind = {
  name: string
  shape: 'sphere' | 'tube'
  diameter: number
  /** Tubes only. */
  length?: number
  mass: number
  starts: [x: number, z: number][]
}
export type Field = {
  name: string
  length: number
  width: number
  /** Seconds. */
  match: { auto: number; teleop: number }
  obstacles: Fixture[]
  pieces: PieceKind[]
  goals: Goal[]
  /** One robot per entry. Yaw is in radians, and 0 faces the red wall. */
  starts: Record<Alliance, [x: number, z: number, yaw: number][]>
}
export const field = file as unknown as Field

/** Boxes a robot cannot enter. A goal with no height is a zone taped on the carpet. */
export const solids = (f: Field) => [...f.obstacles, ...f.goals.filter((g) => g.height > 0)]
export const isInside = ([x0, x1, z0, z1]: Box, p: XZ, margin = 0) =>
  p.x > x0 - margin && p.x < x1 + margin && p.z > z0 - margin && p.z < z1 + margin
/** The point of a box that is nearest to p. */
export const nearest = ([x0, x1, z0, z1]: Box, p: XZ): XZ => ({
  x: Math.max(x0, Math.min(x1, p.x)),
  z: Math.max(z0, Math.min(z1, p.z)),
})
/** How far a square bumper reaches along x or z when it is turned by yaw. */
export const extent = (half: number, yaw: number) =>
  half * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
