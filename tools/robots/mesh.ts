// The meshes on screen, for comparing them with what the physics knows.
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { Quaternion, Vector3 } from 'three'
import { add, identity, rotate } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import { onTread, treadShape } from '../../shared/robot/treadGeometry'
import { decodeAssembly } from '../../shared/view/assembly'

const { abs, max, min, hypot } = Math
// Carbon's mesh names its links after the drawing.
const drawn: Record<string, string> = { upper: 'shoulder', lower: 'elbow', hand: 'wrist' }

/** Points all over the mesh of each link, close enough together to miss nothing. */
export function surfaces(spec: RobotSpec) {
  const own = spec.id === 'carbon'
  const raw = readFileSync(own ? 'public/assembly.bin' : `public/robots/${spec.id}.bin`)
  const bytes = raw[0] === 0x1f ? gunzipSync(raw) : raw
  const { buffer, byteOffset, byteLength } = bytes
  const found = new Map<string, Vector3[]>()
  const data = buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer
  for (const { body, geometry } of decodeAssembly(data)) {
    const link = own ? drawn[body] : body
    if (!link || !spec.joints.some((j) => j.id === link)) continue
    const all = found.get(link) ?? []
    found.set(link, all)
    const position = geometry.attributes.position
    const index = geometry.index!
    const corner = (i: number) =>
      new Vector3(...[0, 1, 2].map((k) => position.getComponent(index.getX(i), k)))
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)]
      const side = max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a))
      const n = max(1, Math.ceil(side / 0.02))
      for (let u = 0; u <= n; u++)
        for (let v = 0; u + v <= n; v++)
          all.push(
            a
              .clone()
              .multiplyScalar(1 - (u + v) / n)
              .addScaledVector(b, u / n)
              .addScaledVector(c, v / n),
          )
    }
  }
  return found
}
/** How far a point on a link is from what the physics already knows about. */
export function outside(spec: RobotSpec, link: string) {
  const treads = spec.rollers.flatMap((r) => {
    if (!r.treads || r.link !== link) return []
    const axis = rotate(r.rotation ?? identity, r.axis)
    return r.wheels.map((offset, i) => ({
      hub: add(r.at, axis, offset),
      axis,
      shape: treadShape(r, i),
    }))
  })
  const parts = [
    ...[...spec.colliders, ...(spec.shell ?? [])].map((c) => {
      const { shape } = c
      if (shape.type === 'hull') throw Error('No hulls here')
      const half =
        shape.type === 'box'
          ? shape.half
          : shape.type === 'cylinder'
            ? [shape.radius, shape.halfHeight, shape.radius]
            : [shape.radius, shape.radius, shape.radius]
      return { ...c, half }
    }),
    ...spec.rollers
      .filter((r) => !r.treads)
      .map((r) => {
        const span = max(...r.wheels.map(abs)) + (r.width ?? 0.05) / 2
        return { ...r, half: r.axis.map((a) => (abs(a) > 0.5 ? span : r.radius)) }
      }),
  ]
    .filter((p) => p.link === link)
    .map(({ at, rotation, half }) => ({
      at: new Vector3(...at),
      turn: new Quaternion(...(rotation ?? [0, 0, 0, 1])).invert(),
      half,
    }))
  return (p: Vector3) => {
    let least = Infinity
    for (const { at, turn, half } of parts) {
      const q = p.clone().sub(at).applyQuaternion(turn)
      const [x, y, z] = [q.x, q.y, q.z].map((v, k) => max(0, abs(v) - half[k]))
      least = min(least, hypot(x, y, z))
    }
    for (const { hub, axis, shape } of treads) {
      const [x, y, z] = onTread(hub, axis, shape, p.toArray())
      least = min(least, hypot(x - p.x, y - p.y, z - p.z))
    }
    return least
  }
}
/** The furthest any moving part on screen sticks out of the shapes that stop it. */
export function bare(spec: RobotSpec) {
  let most = 0
  for (const [link, points] of surfaces(spec)) {
    const away = outside(spec, link)
    const seen = new Set<string>()
    for (const p of points) {
      const cell = [p.x, p.y, p.z].map((v) => Math.round(v / 0.008)).join(' ')
      if (seen.has(cell)) continue
      seen.add(cell)
      most = max(most, away(p))
    }
  }
  return most
}
