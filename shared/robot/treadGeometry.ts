import { add, clamp, dot, length } from '../physics/rigid/math'
import type { Roller, Vec3 } from './index'

/** Uncompressed cylinder in the wheel's own frame. Offsets stay in shaft order. */
export function treadShape(r: Roller, i: number) {
  const { radius, width = 0.05 } = r.treads?.[i] ?? r
  return { type: 'cylinder' as const, radius, halfHeight: width / 2 }
}

/** Closest point on or in a finite cylinder. The hub and axis share the query frame. */
export function onTread(
  hub: Vec3,
  axis: Vec3,
  { radius, halfHeight }: ReturnType<typeof treadShape>,
  point: Vec3,
) {
  const delta = add(point, hub, -1)
  const along = dot(delta, axis)
  const radial = add(delta, axis, -along)
  const center = add(hub, axis, clamp(along, -halfHeight, halfHeight))
  return add(center, radial, radius / Math.max(radius, length(...radial)))
}

export function treadBounds(r: Roller) {
  let low = Infinity,
    high = -Infinity
  for (const [i, y] of r.wheels.entries()) {
    const { halfHeight } = treadShape(r, i)
    low = Math.min(low, y - halfHeight)
    high = Math.max(high, y + halfHeight)
  }
  return { low, high }
}
