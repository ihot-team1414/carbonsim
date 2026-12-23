// Draws a piece and presses the dents of the wheels into it. The dents are the
// ones the solver pushes back from, so the picture shows the real squeeze.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bindMesh, type Dent, type PieceSpec } from '../../../shared/physics/rigid'
import type { RobotSpec } from '../../../shared/robot'
import { foam } from '../../../shared/view/cloth'
import { physical } from '../../../shared/view/model'
import { gamePiece } from '../../2023/renderer/gamePiece'
import { createNote } from '../../2024/renderer/arena'
import { bases, ring, rod, type Piece } from '../pieces'

function part(geometry: T.BufferGeometry, material: T.Material) {
  const mesh = new T.Mesh(geometry, material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.layers.enable(1)
  return mesh
}
/** A model with its origin where the physics has it. */
function build({ spec, draft, invented, color }: Piece): T.Object3D {
  const { base, size } = draft
  const hue = new T.Color(color).getHex()
  const shape = spec.body[0].shape
  if (!invented && base === 'note') return createNote(new T.Scene()).g
  if (base === 'cone' || base === 'cube') {
    const spare = new T.Group()
    const model = gamePiece(spare, base)
    const original = bases[base].draft.size
    const scale = (key: 'width' | 'height' | 'depth') => size[key] / original[key]
    if (base === 'cube') model.children[0].position.y = 0
    model.scale.set(scale('width'), scale('height'), scale(base === 'cone' ? 'width' : 'depth'))
    if (invented)
      model.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const { vertexColors } = o.material as T.MeshStandardMaterial
        o.material = physical(hue, 0, 0.54, { vertexColors })
      })
    const root = new T.Group()
    root.add(model)
    return root
  }
  const skin = foam(physical(hue, 0, 0.8))
  if (base === 'note') {
    const { radius, tube } = ring(size)
    return part(new T.TorusGeometry(radius, tube, 20, 96).rotateX(-Math.PI / 2), skin)
  }
  if (base === 'noodle') {
    const { long, tube } = rod(size)
    return part(new T.CapsuleGeometry(tube, long, 8, 28, 60).rotateX(Math.PI / 2), skin)
  }
  switch (shape.type) {
    case 'ball':
      return part(new T.SphereGeometry(shape.radius, 72, 48), skin)
    case 'box': {
      const [x, y, z] = shape.half
      return part(new RoundedBoxGeometry(2 * x, 2 * y, 2 * z, 12, shape.round ?? 0.002), skin)
    }
    case 'cylinder': {
      const { radius: r, halfHeight: h } = shape
      const bore = base === 'tube' ? Math.max(0.3 * r, r - 0.006) : 0
      const lip = Math.min(0.003, 0.2 * h)
      const points: T.Vector2[] = []
      if (bore) for (let i = 0; i <= 12; i++) points.push(new T.Vector2(bore, h - (h * i) / 6))
      else for (let i = 0; i <= 8; i++) points.push(new T.Vector2((r * i) / 9, -h))
      points.push(new T.Vector2(r - lip, -h))
      for (let i = 0; i <= 20; i++)
        points.push(new T.Vector2(r, -h + lip + (2 * (h - lip) * i) / 20))
      points.push(new T.Vector2(r - lip, h))
      if (bore) points.push(new T.Vector2(bore, h))
      else for (let i = 8; i >= 0; i--) points.push(new T.Vector2((r * i) / 9, h))
      skin.side = bore ? T.DoubleSide : T.FrontSide
      return part(new T.LatheGeometry(points, 64), skin)
    }
    default:
      return new T.Group()
  }
}

type Skin = {
  mesh: T.Mesh
  shared: T.BufferGeometry
  toPiece: T.Matrix4
  own?: Own
}
/** What a piece of its own shape needs, all in the frame of the piece. */
type Own = {
  geometry: T.BufferGeometry
  rest: { points: Float32Array; normals: Float32Array }
  bent: { points: Float32Array; normals: Float32Array }
  follow?: ReturnType<typeof bindMesh>
  fromPiece: T.Matrix4
}
type Groove = {
  hub: T.Vector3
  out: T.Vector3
  along: T.Vector3
  radius: number
  from: number
  to: number
}
// One groove for each shaft, as wide as the wheels that bear on the piece.
function grooves(dents: readonly Dent[], robot: RobotSpec): Groove[] {
  const found = new Map<number, Groove & { depth: number }>()
  for (const { roller, at, normal, axis, radius, depth } of dents) {
    if (roller === undefined || !axis || !radius) continue
    const along = new T.Vector3(...axis)
    const out = new T.Vector3(...normal)
    out.addScaledVector(along, -out.dot(along)).normalize()
    const hub = new T.Vector3(...at).addScaledVector(out, radius)
    const wide = (robot.rollers[roller].width ?? 0.05) / 2
    const here = hub.dot(along)
    const groove = found.get(roller)
    if (!groove) {
      found.set(roller, { hub, out, along, radius, depth, from: here - wide, to: here + wide })
      continue
    }
    groove.from = Math.min(groove.from, here - wide)
    groove.to = Math.max(groove.to, here + wide)
    if (depth > groove.depth) Object.assign(groove, { hub, out, depth })
  }
  return [...found.values()]
}

function unshare({ shared, toPiece }: Skin, spec: PieceSpec): Own {
  const geometry = shared.clone()
  // Uvs and colours stay as they are.
  for (const name of Object.keys(shared.attributes))
    if (name !== 'position' && name !== 'normal')
      geometry.setAttribute(name, shared.attributes[name])
  const here = shared.clone().applyMatrix4(toPiece).attributes
  const points = Float32Array.from(here.position.array),
    normals = Float32Array.from(here.normal.array)
  return {
    geometry,
    rest: { points, normals },
    bent: { points: points.slice(), normals: normals.slice() },
    follow: spec.bends && bindMesh(spec, points, normals),
    fromPiece: toPiece.clone().invert(),
  }
}

export class PieceView {
  readonly root = new T.Group()
  private skins: Skin[] = []
  private drawn = ''
  constructor(
    model: T.Object3D,
    private spec: PieceSpec,
  ) {
    this.root.add(model)
    model.updateMatrixWorld(true)
    model.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh)) return
      this.skins.push({ mesh, shared: mesh.geometry, toPiece: mesh.matrixWorld.clone() })
    })
  }

  /** Bend it, then press the wheels in. */
  shape(dents: readonly Dent[], robot: RobotSpec, bend: readonly number[] = []) {
    // A held piece keeps its shape. Work only when something has moved 0.2 mm.
    const folds = bend.map((v) => Math.round(v * 1000))
    const bent = folds.some((v) => v)
    const pressed = dents
      .filter((d) => d.roller !== undefined)
      .map((d) => [d.roller, ...d.at.map((v) => Math.round(v * 5000))].join())
    const key = pressed.join('/') + (bent ? '|' + folds : '')
    if (key === this.drawn) return
    this.drawn = key
    const cuts = grooves(dents, robot)
    for (const skin of this.skins)
      if (key) reshape(skin, cuts, this.spec, bent ? bend : undefined)
      else skin.mesh.geometry = skin.shared
  }
  dispose() {
    this.root.removeFromParent()
    for (const { own } of this.skins) own?.geometry.dispose()
  }
}
const point = new T.Vector3(),
  offset = new T.Vector3()
function reshape(
  skin: Skin,
  cuts: readonly Groove[],
  spec: PieceSpec,
  bend: readonly number[] | undefined,
) {
  const own = (skin.own ??= unshare(skin, spec))
  const { geometry, fromPiece } = own
  if (bend) own.follow?.(bend, own.bent.points, own.bent.normals)
  const { points, normals } = bend ? own.bent : own.rest
  const now = geometry.attributes.position as T.BufferAttribute
  const pressed = new Uint8Array(now.count)
  const soft = 0.004
  for (let i = 0; i < now.count; i++) {
    point.fromArray(points, 3 * i)
    for (const { hub, out, along, radius, from, to } of cuts) {
      const across = point.dot(along)
      // Ease out over a centimetre past the last wheel.
      const edge = Math.max(from - across, across - to)
      if (edge > 0.012) continue
      offset.copy(point).sub(hub)
      const height = offset.dot(out)
      offset.addScaledVector(along, -offset.dot(along)).addScaledVector(out, -height)
      const chord = radius * radius - offset.lengthSq()
      if (chord <= 0) continue
      const rim = Math.sqrt(chord)
      const sink = height + rim
      if (sink < -soft || height > rim + 0.01) continue
      // A rounded shoulder where the skin leaves the tread.
      const shift = sink > soft ? sink : ((sink + soft) * (sink + soft)) / (4 * soft)
      pressed[i] = 1
      point.addScaledVector(out, -shift * (edge > 0 ? 1 - edge / 0.012 : 1))
    }
    point.applyMatrix4(fromPiece)
    now.setXYZ(i, point.x, point.y, point.z)
  }
  now.needsUpdate = true
  // Only a groove needs new normals. The rest keep the smooth ones they had.
  if (cuts.length) geometry.computeVertexNormals()
  const facing = geometry.attributes.normal as T.BufferAttribute
  const turn = new T.Matrix3().getNormalMatrix(fromPiece)
  for (let i = 0; i < now.count; i++) {
    if (pressed[i]) continue
    point.fromArray(normals, 3 * i).applyNormalMatrix(turn)
    facing.setXYZ(i, point.x, point.y, point.z)
  }
  facing.needsUpdate = true
  geometry.computeBoundingSphere()
  skin.mesh.geometry = geometry
}

/** Copies share geometry until a wheel bears on one of them. */
export class PieceKit {
  private originals = new Map<string, T.Object3D>()
  create(piece: Piece) {
    let model = this.originals.get(piece.id)
    if (!model) this.originals.set(piece.id, (model = build(piece)))
    return new PieceView(model.clone(), piece.spec)
  }
  /** Forget a model after its piece was edited. */
  drop(id: string) {
    this.originals.delete(id)
  }
}
