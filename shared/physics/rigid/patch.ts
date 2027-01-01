// Where two solids that are about to meet will bear on each other.
import type { Part, Wall } from './clash'
import { add, clamp, compose, conjugate, dot, rotate, type Pose, type Vec3 } from './math'
import type { gap } from './rapier'

type Hit = NonNullable<ReturnType<typeof gap>>
/** Points of a solid that can bear on another, each with the place on the other
 * surface that it would meet. Two flat faces share a whole patch. One point alone
 * would let the chassis rock. */
export function patch(
  part: Part,
  now: Pose,
  wall: Wall,
  { at, normal, distance }: Hit,
): { at: Vec3; from: Vec3 }[] {
  const single = [{ at: add(at, normal, distance), from: at }]
  if (part.box && wall.cylinder) {
    // A flat face along a round bar bears over its whole width.
    const mine = compose(now, part.pose)
    const axis = rotate(compose(wall.now, wall.pose).rotation, [0, 1, 0])
    const flat = rotate(conjugate(mine.rotation), normal)
    if (Math.max(...flat.map(Math.abs)) < 0.97) return single
    const local = rotate(conjugate(mine.rotation), axis)
    const span = part.half.reduce((sum, h, k) => sum + h * Math.abs(local[k]), 0)
    const middle = add(mine.position, rotate(mine.rotation, part.middle))
    const offset = dot(add(middle, at, -1), axis)
    return [-1, 1].map((side) => {
      const from = add(at, axis, offset + side * span * 0.95)
      return { at: add(from, normal, distance), from }
    })
  }
  if (!part.box || !wall.box) return single
  const mine = compose(now, part.pose)
  const theirs = compose(wall.now, wall.pose)
  const own = rotate(conjugate(mine.rotation), normal)
  const other = rotate(conjugate(theirs.rotation), normal)
  const face = (n: Vec3) => [0, 1, 2].find((k) => Math.abs(n[k]) > 0.97)
  const a = face(own),
    b = face(other)
  if (a === undefined || b === undefined) return single
  const middle = add(mine.position, rotate(mine.rotation, part.middle))
  const base = add(theirs.position, rotate(theirs.rotation, wall.middle))
  const [u, v] = [0, 1, 2].filter((k) => k !== a)
  const out: { at: Vec3; from: Vec3 }[] = []
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const corner: [number, number, number] = [0, 0, 0]
      corner[a] = own[a] < 0 ? part.half[a] : -part.half[a]
      corner[u] = i * part.half[u]
      corner[v] = j * part.half[v]
      const world = add(middle, rotate(mine.rotation, corner))
      // Slide the corner along the other face until it is over that face.
      const q = rotate(conjugate(theirs.rotation), add(world, base, -1))
      const over = q.map((c, k) => (k === b ? c : clamp(c, -wall.half[k], wall.half[k])))
      const moved = add(base, rotate(theirs.rotation, over as unknown as Vec3))
      // Return to this solid's own face, which can lean slightly.
      const outward = rotate(mine.rotation, [+(a === 0), +(a === 1), +(a === 2)])
      const lift = dot(add(world, moved, -1), outward) / dot(normal, outward)
      // A face that leans hangs clear of the other one at some of its corners.
      const under = over.map((c, k) => (k === b ? Math.sign(other[b]) * wall.half[b] : c))
      out.push({
        at: add(moved, normal, lift),
        from: add(base, rotate(theirs.rotation, under as unknown as Vec3)),
      })
    }
  return out
}
