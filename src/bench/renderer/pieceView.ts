// Draw a piece in its own frame. Contact distances are metres on the actual
// specimen. The shared mesh and the bending weights use its nominal size.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bindMesh, type Dent, type PieceSpec } from '../../../shared/physics/rigid'
import { deformPoint, type CompressionShape } from '../../../shared/physics/rigid/compression'
import type { RobotSpec } from '../../../shared/robot'
import { foam } from '../../../shared/view/cloth'
import { physical } from '../../../shared/view/model'
import { gamePiece } from '../../2023/renderer/gamePiece'
import { createNote } from '../../2024/renderer/arena'
import { gamePieceModel } from '../../../shared/view/gamePiece'
import { createFrcMaterials } from '../../../shared/view/frcMaterials'
import { bases, insideDiameter, ring, rod, type Piece } from '../pieces'

function part(geometry: T.BufferGeometry, material: T.Material) {
  const mesh = new T.Mesh(geometry, material)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.layers.enable(1)
  return mesh
}
/** A model with its origin where the physics has it. */
function build(
  { spec, draft, invented, color, game }: Piece,
  paint: ReturnType<typeof createFrcMaterials>,
): T.Object3D {
  if (game) {
    const model = gamePieceModel(game, paint)
    model.traverse((o) => o.layers.enable(1))
    return model
  }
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
        o.material = draft.material
          ? paint.get(draft.material, hue)
          : physical(hue, 0, 0.54, { vertexColors })
      })
    const root = new T.Group()
    root.add(model)
    return root
  }
  const skin = draft.material ? paint.get(draft.material, hue) : foam(physical(hue, 0, 0.8))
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
      const bore = base === 'tube' ? insideDiameter(draft) / 2000 : 0
      const lip = Math.min(0.003, 0.2 * h, (r - bore) * 0.32)
      const points: T.Vector2[] = []
      if (bore) for (let i = 0; i <= 12; i++) points.push(new T.Vector2(bore, h - (h * i) / 6))
      else for (let i = 0; i <= 8; i++) points.push(new T.Vector2((r * i) / 9, -h))
      points.push(new T.Vector2(r - lip, -h))
      for (let i = 0; i <= 20; i++)
        points.push(new T.Vector2(r, -h + lip + (2 * (h - lip) * i) / 20))
      points.push(new T.Vector2(r - lip, h))
      if (bore) points.push(new T.Vector2(bore, h))
      else for (let i = 8; i >= 0; i--) points.push(new T.Vector2((r * i) / 9, h))
      // The inner and outer walls wind in opposite directions.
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
  bent?: { points: Float32Array; normals: Float32Array; follow: ReturnType<typeof bindMesh> }
  pressed: Uint8Array
  fromPiece: T.Matrix4
  toNormal: T.Matrix3
}
type Groove = {
  roller: number
  hub: T.Vector3
  out: T.Vector3
  along: T.Vector3
  radius: number
  depth: number
  from: number
  to: number
}
// Keep the original continuous groove for uniform shafts. Distinct bands
// can leave gaps, different shoulder widths and different groove radii.
function grooves(dents: readonly Dent[], robot: RobotSpec): Groove[] {
  const found = new Map<number | string, Groove>()
  for (const { roller, at, normal, axis, radius, depth, band } of dents) {
    if (roller === undefined || !axis || !radius) continue
    const along = new T.Vector3(...axis)
    const out = new T.Vector3(...normal)
    out.addScaledVector(along, -out.dot(along)).normalize()
    const hub = new T.Vector3(...at).addScaledVector(out, radius)
    const wide = (band?.width ?? robot.rollers[roller].width ?? 0.05) / 2
    const here = band?.center ?? hub.dot(along)
    const id = band ? roller + '/' + band.index : roller
    const groove = found.get(id)
    if (!groove) {
      found.set(id, { roller, hub, out, along, radius, depth, from: here - wide, to: here + wide })
      continue
    }
    groove.from = Math.min(groove.from, here - wide)
    groove.to = Math.max(groove.to, here + wide)
    if (depth > groove.depth) Object.assign(groove, { hub, out, depth })
  }
  return [...found.values()]
}

function unshare({ shared, toPiece }: Skin, spec: PieceSpec): Own {
  const geometry = shared.clone().applyMatrix4(toPiece)
  // Uvs and colours stay as they are.
  for (const name of Object.keys(shared.attributes))
    if (name !== 'position' && name !== 'normal')
      geometry.setAttribute(name, shared.attributes[name])
  const { position, normal } = geometry.attributes
  const points = Float32Array.from(position.array),
    normals = Float32Array.from(normal.array)
  const fromPiece = toPiece.clone().invert()
  return {
    geometry,
    rest: { points, normals },
    bent: spec.bends && {
      points: points.slice(),
      normals: normals.slice(),
      follow: bindMesh(spec, points, normals),
    },
    pressed: new Uint8Array(position.count),
    fromPiece,
    toNormal: new T.Matrix3().getNormalMatrix(fromPiece),
  }
}

function stretch([xx, xy, xz, yy, yz, zz]: CompressionShape['strain']) {
  return new T.Matrix3().set(1 - xx, -xy, -xz, -xy, 1 - yy, -yz, -xz, -yz, 1 - zz)
}

/** A wheel leaves a cylindrical groove. Only its share of the bulk strain
 *  spreads to the rest of a ball. Use the actual tread position, which already
 *  accounts for flex in the wheel, and count each shaft once. */
function squeeze(
  spec: PieceSpec,
  scale: number,
  cuts: readonly Groove[],
  compression?: CompressionShape,
): CompressionShape | undefined {
  const [part] = spec.body
  if (
    !cuts.length ||
    spec.body.length !== 1 ||
    part.shape.type !== 'ball' ||
    part.at?.some(Boolean)
  )
    return compression
  const radius = part.shape.radius * scale
  const deepest = new Map<number, Groove>()
  for (const cut of cuts)
    if (cut.depth > (deepest.get(cut.roller)?.depth ?? -Infinity)) deepest.set(cut.roller, cut)
  const shafts = [...deepest.values()]
  const depths = shafts.map(({ hub, out, radius: tread, depth }) => {
    const at = hub.clone().addScaledVector(out, -tread)
    // A backing plate may already have pressed this patch out of the way.
    const distance = at.length()
    if (!compression || !distance) return Math.max(0, Math.min(depth, radius - distance))
    const direction = at.divideScalar(distance)
    const surface = deformPoint(compression, direction.clone().multiplyScalar(radius).toArray())
    return Math.max(0, Math.min(depth, direction.dot(new T.Vector3(...surface)) - distance))
  })
  const total = depths.reduce((a, b) => a + b, 0)
  if (!total) return compression
  // The shared model's default bulk compliance is 1/(8K) per load. Estimate
  // F/K from tread travel and limit the combined linear strain to 10%.
  const divisor = Math.max(8 * radius, 10 * total)
  const strain: [...CompressionShape['strain']] = compression
    ? [...compression.strain]
    : [0, 0, 0, 0, 0, 0]
  const nu = 0.35
  shafts.forEach(({ out }, i) => {
    const n = out.toArray()
    const amount = depths[i] / divisor
    let k = 0
    for (let a = 0; a < 3; a++)
      for (let b = a; b < 3; b++)
        strain[k++] += amount * ((1 + nu) * n[a] * n[b] - (a === b ? nu : 0))
  })
  return {
    strain,
    bulkVolumeRatio: Math.max(0, stretch(strain).determinant()),
    faces: compression?.faces ?? [],
  }
}

const metres = (v: number) => Math.round(v * 5000)
const fraction = (v: number) => Math.round(v * 10000)

function compressionKey(shape?: CompressionShape) {
  if (!shape) return ''
  const strain = shape.strain.map(fraction)
  if (!shape.faces.length && !strain.some(Boolean)) return ''
  let key = '#' + strain
  for (const { normal, offset, pad } of shape.faces) {
    key += '/' + normal.map(fraction) + ',' + metres(offset)
    if (pad)
      key += ':' + pad.center.map(metres) + ',' + metres(pad.radius) + ',' + metres(pad.depth)
  }
  return key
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

  /** Supply non-roller compression and wheel contacts in body-local metres.
   *  Scale the nominal mesh once, even when no contact changes its shape. */
  shape(
    dents: readonly Dent[],
    robot: RobotSpec,
    bend: readonly number[] = [],
    compression?: CompressionShape,
    scale = 1,
  ) {
    this.root.scale.setScalar(scale)
    // A held piece keeps its shape. Quantize only the cache key, never the mesh.
    let key = compressionKey(compression)
    const bent = this.spec.bends && bend.some((v) => Math.round(v * 1000))
    if (bent) key += '|' + bend.map((v) => Math.round(v * 1000))
    for (const { roller, at, normal, axis, radius, depth, band } of dents) {
      if (roller === undefined || !axis || !radius) continue
      key +=
        '/' +
        [
          roller,
          ...at.map(metres),
          ...normal.map(fraction),
          ...axis.map(fraction),
          metres(radius),
          metres(depth),
          metres(band?.width ?? robot.rollers[roller].width ?? 0.05),
          ...(band ? [band.index, metres(band.center)] : []),
        ].join()
    }
    if (key) key += '@' + scale
    if (key === this.drawn) return
    this.drawn = key
    const cuts = dents.length ? grooves(dents, robot) : []
    const shape = squeeze(this.spec, scale, cuts, compression)
    for (const skin of this.skins)
      if (key) reshape(skin, cuts, this.spec, bent ? bend : undefined, scale, shape)
      else skin.mesh.geometry = skin.shared
  }
  dispose() {
    this.root.removeFromParent()
    for (const { own } of this.skins) own?.geometry.dispose()
  }
}
const point = new T.Vector3(),
  offset = new T.Vector3()
const sample: [number, number, number] = [0, 0, 0]
function reshape(
  skin: Skin,
  cuts: readonly Groove[],
  spec: PieceSpec,
  bend: readonly number[] | undefined,
  scale: number,
  shape?: CompressionShape,
) {
  const own = (skin.own ??= unshare(skin, spec))
  const { geometry, fromPiece, pressed, bent } = own
  if (bend && bent) bent.follow(bend, bent.points, bent.normals)
  const { points, normals } = bend && bent ? bent : own.rest
  const now = geometry.attributes.position as T.BufferAttribute
  const bulk = shape && stretch(shape.strain)
  // A piece rolling on the floor needs only one new normal for the entire
  // flat spot, including the duplicate vertices along a sphere's seam.
  const plane =
    shape?.faces.length === 1 && !shape.faces[0].pad
      ? new T.Vector3(...shape.faces[0].normal).applyNormalMatrix(own.toNormal)
      : undefined
  const triangleNormal = 1,
    planeNormal = 2
  pressed.fill(0)
  let needTriangles = false
  // A triangle can cut through the tread even when both ends clear it. On
  // coarse spheres cover a cell diagonal across the groove and half of one
  // along the shaft. Limit both allowances to the tread radius.
  const sphere =
    cuts.length &&
    spec.body.length === 1 &&
    spec.body[0].shape.type === 'ball' &&
    skin.shared instanceof T.SphereGeometry
      ? skin.shared.parameters
      : undefined
  const halfStep = sphere
    ? scale *
      sphere.radius *
      Math.hypot(
        Math.sin(Math.PI / sphere.widthSegments),
        Math.sin(Math.PI / (2 * sphere.heightSegments)),
      )
    : 0
  for (let i = 0; i < now.count; i++) {
    point.fromArray(points, 3 * i).multiplyScalar(scale)
    if (shape) {
      point.toArray(sample)
      const deformed = deformPoint(shape, sample)
      if (shape.faces.length && bulk) {
        point.applyMatrix3(bulk)
        if (point.distanceToSquared(offset.fromArray(deformed)) > 1e-16)
          pressed[i] = plane ? planeNormal : triangleNormal
      }
      point.fromArray(deformed)
    }
    for (const { hub, out, along, radius, depth, from, to } of cuts) {
      const across = point.dot(along)
      const margin = Math.min(halfStep, radius)
      // Ease out along the shaft past the last wheel.
      const edge = Math.max(from - across, across - to) - margin
      if (edge > 0.012) continue
      offset.copy(point).sub(hub)
      const height = offset.dot(out)
      offset.addScaledVector(along, -offset.dot(along)).addScaledVector(out, -height)
      const sideSquared = halfStep
        ? Math.max(0, offset.length() - Math.min(2 * halfStep, radius)) ** 2
        : offset.lengthSq()
      const chord = radius * radius - sideSquared
      if (chord <= 0) continue
      const rim = Math.sqrt(chord)
      const sink = height + rim
      // Round the free shoulder without deepening an existing flat spot.
      const soft = pressed[i] ? 0 : Math.min(0.004, depth)
      if (sink <= -soft + 1e-8 || (!sphere && height > rim + 0.01)) continue
      const shift = sink > soft ? sink : ((sink + soft) * (sink + soft)) / (4 * soft)
      pressed[i] = triangleNormal
      point.addScaledVector(out, -shift * (edge > 0 ? 1 - edge / 0.012 : 1))
    }
    if (pressed[i] === triangleNormal) needTriangles = true
    point.divideScalar(scale).applyMatrix4(fromPiece)
    now.setXYZ(i, point.x, point.y, point.z)
  }
  now.needsUpdate = true
  // Only the actual contact patches need triangle normals. Preserve smooth
  // normals across seams everywhere else, including on a sheared piece.
  if (needTriangles) geometry.computeVertexNormals()
  const facing = geometry.attributes.normal as T.BufferAttribute
  const turn =
    bulk && Math.abs(bulk.determinant()) > 1e-10
      ? own.toNormal.clone().multiply(bulk.invert().transpose())
      : own.toNormal
  for (let i = 0; i < now.count; i++) {
    if (pressed[i] === planeNormal && plane) {
      facing.setXYZ(i, plane.x, plane.y, plane.z)
      continue
    }
    if (pressed[i] && point.fromBufferAttribute(facing, i).lengthSq()) continue
    point.fromArray(normals, 3 * i).applyNormalMatrix(turn)
    facing.setXYZ(i, point.x, point.y, point.z)
  }
  facing.needsUpdate = true
  geometry.computeBoundingSphere()
  if (geometry.boundingBox) geometry.computeBoundingBox()
  skin.mesh.geometry = geometry
}

/** Copies share geometry until they bend or come under load. */
export class PieceKit {
  constructor(private paint = createFrcMaterials()) {}
  private originals = new Map<string, T.Object3D>()
  create(piece: Piece) {
    let model = this.originals.get(piece.id)
    if (!model) this.originals.set(piece.id, (model = build(piece, this.paint)))
    return new PieceView(model.clone(), piece.spec)
  }
  /** Forget a model after its piece was edited. */
  drop(id: string) {
    this.originals.delete(id)
  }
}
