// How far robots, and what they hold, stick into the field. It works from shapes and
// poses alone, so it also catches mistakes in the engine's own idea of contact.
import R from '@dimforge/rapier3d-deterministic-compat'
import { colliders } from '../../shared/physics/rigid/rapier'
import { compose, identity, type Pose } from '../../shared/physics/rigid/math'
import type { RigidWorld, Solid } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { chargedUp } from '../../src/2023/pieces'

type Shaped = { shape: R.Shape; pose: Pose; name: string; pin?: boolean; size: number }
const at3 = ([x, y, z]: readonly number[]) => ({ x, y, z })
const turn4 = ([x, y, z, w]: readonly number[]) => ({ x, y, z, w })
type Loose = {
  halfExtents?: { x: number; y: number; z: number }
  vertices?: Float32Array
  halfHeight?: number
  radius?: number
}
const reach = (shape: R.Shape): number => {
  const s = shape as Loose
  if (s.halfExtents) return Math.hypot(s.halfExtents.x, s.halfExtents.y, s.halfExtents.z) + 0.05
  if (s.vertices) {
    let m = 0
    for (let i = 0; i < s.vertices.length; i += 3)
      m = Math.max(m, Math.hypot(s.vertices[i], s.vertices[i + 1], s.vertices[i + 2]))
    return m
  }
  return Math.hypot(s.halfHeight ?? 0, s.radius ?? 0)
}
const solid = (s: Solid & { pin?: boolean }, name: string, base: Pose): Shaped[] =>
  colliders([s]).map((d) => {
    const pose = compose(base, {
      position: [d.translation.x, d.translation.y, d.translation.z],
      rotation: [d.rotation.x, d.rotation.y, d.rotation.z, d.rotation.w],
    })
    return { shape: d.shape, pose, name, pin: s.pin, size: reach(d.shape) }
  })
const field: Shaped[] = chargedUp.fixtures!.flatMap((f) =>
  f.moving
    ? []
    : f.parts.flatMap((p, i) =>
        solid(p, `${f.id}#${i}${p.pin ? ' post' : ''} ${p.surface ?? ''}`, {
          position: f.at ?? [0, 0, 0],
          rotation: f.rotation ?? identity,
        }),
      ),
)
const local = new Map<RobotSpec, { link: string; parts: Shaped[] }[]>()
function partsOf(spec: RobotSpec) {
  let found = local.get(spec)
  if (found) return found
  const zero: Pose = { position: [0, 0, 0], rotation: identity }
  found = [
    ...[...spec.colliders, ...(spec.shell ?? [])].map((c, i) => ({
      link: c.link,
      parts: solid(c, `${c.link}#${i}`, zero),
    })),
    ...spec.rollers.map((r) => {
      const half = (Math.max(...r.wheels) - Math.min(...r.wheels) + (r.width ?? 0.05)) / 2
      const [x, y, z] = r.axis
      // Cylinders run along Y.
      const w = 1 + y
      const n = Math.hypot(z, 0, -x, w) || 1
      return {
        link: r.link,
        parts: solid(
          {
            shape: { type: 'cylinder', halfHeight: half, radius: r.radius },
            at: r.at,
            rotation: [z / n, 0, -x / n, w / n],
          },
          `roller ${r.id}`,
          zero,
        ),
      }
    }),
  ]
  local.set(spec, found)
  return found
}
export type Clip = { robot: number; part: string; field: string; depth: number }
function meet(a: Shaped, pose: Pose, robot: number, out: Clip[], skipPin = false, onlyPin = false) {
  const at = compose(pose, a.pose)
  for (const f of field) {
    if (f.pin ? skipPin : onlyPin) continue
    const p = f.pose.position
    if (f.size < 5) {
      const d = Math.hypot(p[0] - at.position[0], p[1] - at.position[1], p[2] - at.position[2])
      if (d > f.size + a.size) continue
    }
    const c = a.shape.contactShape(
      at3(at.position),
      turn4(at.rotation),
      f.shape,
      at3(p),
      turn4(f.pose.rotation),
      0,
    )
    if (c && c.distance < -0.0005)
      out.push({ robot, part: a.name, field: f.name, depth: -c.distance })
  }
}
export function clips(world: RigidWorld, who?: number, pieces = true): Clip[] {
  const out: Clip[] = []
  world.robots.forEach((r, i) => {
    if (who !== undefined && who !== i) return
    for (const { link, parts } of partsOf(r.spec)) {
      if (link === 'base') continue
      const pose = r.link(link)
      for (const p of parts) meet(p, pose, i, out)
    }
    if (pieces)
      for (const held of r.held) {
        const spec = chargedUp.pieces[held.kind]
        for (const s of spec.body)
          for (const p of solid(s, held.kind, { position: [0, 0, 0], rotation: identity }))
            meet(p, held, i, out, !!spec.cavity)
        for (const s of spec.cavity ?? [])
          for (const p of solid(s, held.kind + ' cavity', {
            position: [0, 0, 0],
            rotation: identity,
          }))
            meet(p, held, i, out, false, true)
      }
  })
  return out
}
