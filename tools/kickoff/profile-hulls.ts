// Thin prisms can lose corners in Rapier's single-precision convex hull.
// Try the same point cloud in different orders and never export a partial hull.
import { readFileSync } from 'node:fs'
import { colliders, loadPhysics, R } from '../../shared/physics/rigid/rapier'
import type { Vec3 } from '../../shared/physics/rigid/math'
import { checkShape } from '../../shared/robot/shape'

const clouds: [string, Vec3[]][] = JSON.parse(readFileSync(0, 'utf8'))
await loadPhysics()
const world = new R.World({ x: 0, y: 0, z: 0 })

function verified(id: string, points: Vec3[]) {
  const n = points.length
  const [problem] = checkShape({ type: 'hull', points }, id)
  if (problem) throw new Error(problem)
  // A prism has two identical rings. Cycle their starting point, then try
  // even indices followed by odd indices to change the seed simplex.
  const indices = points.map((_, i) => i)
  const alternate = [...indices.filter((i) => i % 2 === 0), ...indices.filter((i) => i % 2 === 1)]
  for (const sequence of [indices, alternate]) {
    for (let i = 0; i < n; i++) {
      const order = sequence.map((j) => (i + j) % n)
      const shape = { type: 'hull' as const, points: order.map((k) => points[k]) }
      const [desc] = colliders([{ shape }])
      const collider = world.createCollider(desc)
      const retained = collider.vertices().length === 3 * n && collider.volume() > 0
      world.removeCollider(collider, false)
      if (retained) return order
    }
  }
  throw new Error(id + ' profile loses a corner in the contact solver. Split it in CAD.')
}

try {
  console.log(JSON.stringify(clouds.map(([id, points]) => verified(id, points))))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  world.free()
}
