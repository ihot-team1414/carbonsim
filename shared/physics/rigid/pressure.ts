// The solver has already divided the travel between the piece and its
// neighbours. Use that travel directly, without solving a second spring from
// a peak impulse or feeding a drawing approximation back into the world.
import { add, dot, length, rotate, type Vec3 } from './math'
import { plateStroke } from './squeeze'
import { reach } from './support'
import type { Contact, PieceSpec, PieceState } from './types'
import { resolvedSkin } from './wheels'
import type { RigidWorld } from './world'

export type PieceStrain = {
  /** Unit vector in world axes. A spinning ball can stay under fixed plates. */
  axis: Vec3
  /** Total shortening divided by the unloaded span along the axis. */
  compression: number
  /** Shift of the drawn centre along the axis in metres, for unequal dents. */
  shift: number
}

type Patch = Pick<Contact, 'at' | 'normal' | 'depth'>
const zero: Vec3 = [0, 0, 0]

// Both signs describe the same physical axis. Give live and replay consumers
// the same representative even if the deeper contact changed sides.
function oriented(
  x: number,
  y: number,
  z: number,
  compression: number,
  shift: number,
): PieceStrain {
  const leading = Math.abs(x) > 1e-6 ? x : Math.abs(y) > 1e-6 ? y : z
  return leading < 0
    ? { axis: [-x, -y, -z], compression, shift: -shift }
    : { axis: [x, y, z], compression, shift }
}

function strainFrom(
  spec: PieceSpec,
  state: PieceState,
  patches: readonly Patch[],
): PieceStrain | undefined {
  // A bent chain already carries its individual segment poses.
  if (spec.bends) return
  const center = spec.center ? rotate(state.rotation, spec.center) : zero
  const origin = spec.center ? add(state.position, center) : state.position
  let deepest: Patch | undefined
  for (const patch of patches) {
    if (patch.depth <= (deepest?.depth ?? 0)) continue
    // A finger pressing out on the inside of a bore does not squeeze the rim.
    if (dot(patch.normal, patch.at) <= dot(patch.normal, origin)) continue
    deepest = patch
  }
  if (!deepest) return
  // Use the same primary skin as the plate solver, including an override
  // on the first solid of a compound. Ignore light bedding into the carpet.
  const { firm } = resolvedSkin(spec.body[0].skin ?? spec.skin)
  if (deepest.depth < Math.min(0.001, 0.05 * firm)) return
  const { normal, depth } = deepest
  // The contact normal may have passed through a float32 solver. Restore
  // unit length before measuring support or storing a scaled direction.
  const axis = add(zero, normal, 1 / length(...normal))
  let other = 0
  // Many samples across a tread or a collider seam describe the same face.
  // Keep its deepest impression. Only the opposing face adds to the closure.
  for (const patch of patches) {
    const facing = Math.min(1, -dot(axis, patch.normal))
    if (facing > 0.9 && dot(patch.normal, patch.at) > dot(patch.normal, origin))
      other = Math.max(other, facing * patch.depth)
  }
  const single = spec.body.length === 1 ? spec.body[0] : undefined
  const radius = single?.shape.type === 'ball' && !single.at ? single.shape.radius : undefined
  const front = radius ?? reach(spec, state, axis)
  const back = radius ?? reach(spec, state, add(zero, axis, -1))
  const span = front + back
  if (!(span > 0)) return
  // Same finite stroke as the plate solver. Keep the share on each side,
  // so a single indent leaves the far support exactly where it was.
  const closure = Math.min(depth + other, plateStroke(span, firm))
  const compression = closure / span
  const shift = compression * (front - dot(center, axis)) - closure * (depth / (depth + other))
  return oriented(...axis, compression, shift)
}

export function pressureFrame(world: RigidWorld) {
  const strains = new Map<number, PieceStrain>()
  for (const [id, patches] of world.pressurePatches()) {
    const state = world.get(id)
    if (!state) continue
    const strain = strainFrom(world.pieceSpec(id), state, patches)
    if (strain) strains.set(id, strain)
  }
  return { time: world.time, strains }
}
export type PressureFrame = ReturnType<typeof pressureFrame>

// Interpolate direction and compression separately. A turning contact can
// keep the same depth even halfway between two perpendicular normals.
export function strainAt([x, y, z, compression, shift]: number[]): PieceStrain | undefined {
  if (!compression) return
  const n = length(x, y, z)
  if (n) return oriented(x / n, y / n, z / n, compression, shift)
}
