// Read the normal loads from the solver once per tick. Each piece has its
// own recovering cover. This is an observation and applies no extra impulse.
import {
  Compression,
  type CompressionShape,
  type SavedCompression,
} from '../physics/rigid/compression'
import { add, conjugate, dot, rotate } from '../physics/rigid/math'
import { plateStroke } from '../physics/rigid/squeeze'
import {
  resolvedSkin,
  support,
  type Contact,
  type PieceSpec,
  type PieceState,
  type RigidWorld,
} from '../physics/rigid'

function cover(spec: PieceSpec) {
  if (spec.body.length !== 1 || spec.bends || spec.cavity) return
  const { shape, at, rotation } = spec.body[0]
  if (at?.some((v) => v !== 0) || rotation) return
  const radius =
    shape.type === 'ball' ? shape.radius : shape.type === 'box' ? shape.half : undefined
  if (!radius) return
  // Without a plate test, assume two identical radial contacts in series.
  const skin = resolvedSkin(spec.body[0].skin ?? spec.skin)
  const stiffness = spec.plateStiffness ?? 0.5 * skin.stiffness
  if (!(stiffness > 0)) return
  return { model: new Compression({ mass: spec.mass, radius, stiffness }), shape, firm: skin.firm }
}

type Cover = NonNullable<ReturnType<typeof cover>>
function observe(
  { model, shape, firm }: Cover,
  dt: number,
  piece: PieceState,
  contacts: Contact[],
) {
  if (!contacts.length) return model.observe(dt, piece, [])
  const inverse = conjugate(piece.rotation)
  const plates: { normal: Contact['normal']; offset: number }[] = []
  const loads = contacts.map(({ normal, at, plate, force, depth }) => {
    const local = rotate(inverse, normal)
    const radius = support(shape, local)
    if (plate) {
      // The contact impulse also has damping and a densification term.
      // Drive the recovering bulk with the equivalent *elastic* travel.
      // The actual plate locates the flat face during this step.
      plates.push({ normal: local, offset: Math.max(0, radius - depth) })
      return { normal, at: add(piece.position, normal, radius), force: 2 * model.stiffness * depth }
    }
    // A hard collision may deliver its whole impulse in one tick. Invert
    // the same stiffening curve as the opposed contacts before presenting
    // the result to the linear model. Share it across coplanar samples.
    const total = contacts.reduce(
      (sum, c) => (!c.plate && dot(c.normal, normal) > 0.9 ? sum + c.force : sum),
      0,
    )
    const travel = total / model.stiffness
    const limit = plateStroke(2 * radius, firm)
    if (travel > limit / 2) force *= (limit / travel) * (1 - limit / (4 * travel))
    return { normal, at, force }
  })
  const result = model.observe(dt, piece, loads)
  if (!plates.length) return result
  return {
    ...result,
    faces: [
      ...result.faces.filter((f) => !plates.some((p) => dot(f.normal, p.normal) > 0.9)),
      ...plates,
    ],
  }
}

export type SavedCovers = [number, SavedCompression][]
export class Covers {
  private readonly live = new Map<number, Cover | undefined>()
  save(): SavedCovers {
    const copy: SavedCovers = []
    for (const [id, entry] of this.live) if (entry) copy.push([id, entry.model.save()])
    return copy
  }
  reset(world: RigidWorld, saved?: SavedCovers) {
    this.live.clear()
    for (const [id, state] of saved ?? []) {
      const entry = cover(world.pieceSpec(id))
      if (!entry || this.live.has(id)) throw new RangeError('Invalid cover checkpoint')
      entry.model.restore(state)
      this.live.set(id, entry)
    }
  }
  observe(world: RigidWorld) {
    for (const id of this.live.keys()) if (!world.get(id)) this.live.delete(id)
    let shapes: Map<number, CompressionShape> | undefined
    for (const piece of world.pieces) {
      const { id } = piece
      if (this.live.has(id) && !this.live.get(id)) continue
      const loads = world.contacts(id).filter((c) => c.force > 0 && Math.hypot(...c.normal) > 1e-8)
      if (!this.live.has(id)) {
        if (!loads.length) continue
        this.live.set(id, cover(world.pieceSpec(id)))
      }
      const entry = this.live.get(id)
      if (!entry) continue
      const shape = observe(entry, world.dt, piece, loads)
      if (shape.faces.length || shape.strain.some((v) => Math.abs(v) > 1e-6))
        (shapes ??= new Map()).set(id, shape)
      else if (!loads.length) this.live.delete(id)
    }
    return shapes
  }
}
