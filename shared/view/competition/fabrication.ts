import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Vec3 } from '../../robot'

export const sides = [-1, 1] as const
export const X: Vec3 = [1, 0, 0]
export const Y: Vec3 = [0, 1, 0]
export const Z: Vec3 = [0, 0, 1]
export const origin: Vec3 = [0, 0, 0]
export const vector = (p: Vec3) => new T.Vector3(...p)
export const turn = (axis: Vec3, radians: number) =>
  new T.Quaternion().setFromAxisAngle(vector(axis), radians)
export const along = (axis: Vec3) =>
  new T.Quaternion().setFromUnitVectors(vector(Y), vector(axis).normalize())

export type Finish = { rgb: number; metalness: number; roughness: number; glow?: number }
type Cut = { part: T.BufferGeometry; finish: Finish; bone: number; matrix: T.Matrix4 }
const unit = new T.Vector3(1, 1, 1)
const identity = new T.Quaternion()
const block = new T.BoxGeometry()
const cylinders = new Map<number, T.BufferGeometry>()

/** A drawing in the local frame of a link. Stock primitives are unit-sized
 * templates. Transfer their vertices directly into the final indexed batch. */
export class Parts {
  constructor(
    private cuts: Cut[],
    readonly bone: number,
    private frame = new T.Matrix4(),
  ) {}

  at(p: Vec3, rotation = identity) {
    return new Parts(
      this.cuts,
      this.bone,
      new T.Matrix4().compose(vector(p), rotation, unit).premultiply(this.frame),
    )
  }
  scaled(size: Vec3) {
    return new Parts(this.cuts, this.bone, this.frame.clone().scale(vector(size)))
  }

  add(finish: Finish, part: T.BufferGeometry, at: Vec3 = origin, rotation = identity, size?: Vec3) {
    const matrix = new T.Matrix4()
      .compose(vector(at), rotation, size ? vector(size) : unit)
      .premultiply(this.frame)
    this.cuts.push({ part, finish, bone: this.bone, matrix })
  }

  box(finish: Finish, at: Vec3, size: Vec3, round = 0) {
    if (round) this.add(finish, new RoundedBoxGeometry(...size, 1, round), at)
    else this.add(finish, block, at, identity, size)
  }

  cylinder(finish: Finish, at: Vec3, r: number, length: number, axis: Vec3 = Y, facets = 12) {
    let part = cylinders.get(facets)
    if (!part) {
      part = new T.CylinderGeometry(1, 1, 1, facets)
      cylinders.set(facets, part)
    }
    this.add(finish, part, at, along(axis), [r, length, r])
  }

  /** Keep flat bars in the arm's XY plane when both endpoints share a Z. */
  beam(finish: Finish, a: Vec3, b: Vec3, width: number, depth = width) {
    const d = vector(b).sub(vector(a))
    if (d.lengthSq() < 1e-12) return
    const angle =
      d.z === 0
        ? turn(Z, Math.atan2(d.y, d.x))
        : new T.Quaternion().setFromUnitVectors(vector(X), d.clone().normalize())
    this.add(finish, block, vector(a).lerp(vector(b), 0.5).toArray(), angle, [
      d.length(),
      width,
      depth,
    ])
  }

  cable(finish: Finish, a: Vec3, b: Vec3, c: Vec3, d: Vec3, radius = 0.004) {
    const path = new T.CubicBezierCurve3(vector(a), vector(b), vector(c), vector(d))
    this.add(finish, new T.TubeGeometry(path, 8, radius, 5))
  }

  plate(finish: Finish, outline: T.Shape, depth: number) {
    const g = new T.ExtrudeGeometry(outline, { bevelEnabled: false, depth, curveSegments: 3 })
    this.add(finish, g, [0, 0, -depth / 2])
  }
}

/** Use the packed CAD shader's paint and finish attributes. Each vertex lives
 * in exactly one bone's coordinates, with an identity inverse bind matrix. */
export class Fabrication {
  private cuts: Cut[] = []
  private count = 0
  frame() {
    return new Parts(this.cuts, this.count++)
  }

  bake() {
    let vertices = 0,
      indices = 0
    for (const { part } of this.cuts) {
      vertices += part.attributes.position.count
      indices += part.index?.count ?? part.attributes.position.count
    }
    const position = new Float32Array(vertices * 3)
    const normal = new Float32Array(vertices * 3)
    const paint = new Uint8Array(vertices * 4)
    const finish = new Uint8Array(vertices * 4)
    const bone = this.count > 256 ? new Uint16Array(vertices * 4) : new Uint8Array(vertices * 4)
    const weight = new Uint8Array(vertices * 4)
    const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices)
    const reach = new Float64Array(this.count)
    const point = new T.Vector3(),
      n = new T.Vector3(),
      normalMatrix = new T.Matrix3()
    let base = 0,
      next = 0
    for (const { part, finish: stock, bone: joint, matrix } of this.cuts) {
      const { position: points, normal: normals } = part.attributes
      normalMatrix.getNormalMatrix(matrix)
      for (let i = 0; i < points.count; i++) {
        const j = base + i
        point
          .fromBufferAttribute(points, i)
          .applyMatrix4(matrix)
          .toArray(position, 3 * j)
        n.fromBufferAttribute(normals, i)
          .applyNormalMatrix(normalMatrix)
          .toArray(normal, 3 * j)
        reach[joint] = Math.max(reach[joint], point.lengthSq())
        paint[4 * j] = stock.rgb >> 16
        paint[4 * j + 1] = stock.rgb >> 8
        paint[4 * j + 2] = stock.rgb
        paint[4 * j + 3] = 255
        finish[4 * j] = Math.round(stock.metalness * 255)
        finish[4 * j + 1] = Math.round(stock.roughness * 255)
        finish[4 * j + 2] = Math.round((stock.glow ?? 0) * 255)
        bone[4 * j] = joint
        weight[4 * j] = 255
      }
      const order = part.index
      if (order) for (let i = 0; i < order.count; i++) index[next++] = base + order.getX(i)
      else for (let i = 0; i < points.count; i++) index[next++] = base + i
      base += points.count
    }
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.BufferAttribute(position, 3))
    geometry.setAttribute('normal', new T.BufferAttribute(normal, 3))
    geometry.setAttribute('paint', new T.BufferAttribute(paint, 4, true))
    geometry.setAttribute('finish', new T.BufferAttribute(finish, 4, true))
    geometry.setAttribute('skinIndex', new T.BufferAttribute(bone, 4))
    geometry.setAttribute('skinWeight', new T.BufferAttribute(weight, 4, true))
    geometry.setIndex(new T.BufferAttribute(index, 1))
    return { geometry, reach: reach.map(Math.sqrt) }
  }
}
