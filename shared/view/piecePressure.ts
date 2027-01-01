import * as T from 'three'
import type { PieceSpec, TrackedPiece } from '../physics/rigid'
import { layerShader } from './cloth'

// Same unmeasured lateral ratio and bulk fraction as the compression bench.
// The solver supplies the full shortening. Only the bulk part spreads sideways.
const lateral = 0.35 * 0.5

/** Shared scratch space per batch renderer. Apply one world-space strain to
 * the entire specimen, including its local part offsets and finish layers. */
export function piecePressure() {
  const matrix = new T.Matrix4()
  const center = new T.Vector3()
  const axis = new T.Vector3()
  const offset = new T.Vector3()
  return (pose: T.Matrix4, spec: PieceSpec, strain: NonNullable<TrackedPiece['strain']>) => {
    const { compression, shift } = strain
    const { x, y, z } = axis.fromArray(strain.axis)
    const across = 1 + lateral * compression
    const k = 1 - compression - across
    // A = across I + (axial - across) n nᵀ
    matrix.set(
      across + k * x * x,
      k * x * y,
      k * x * z,
      0,
      k * y * x,
      across + k * y * y,
      k * y * z,
      0,
      k * z * x,
      k * z * y,
      across + k * z * z,
      0,
      0,
      0,
      0,
      1,
    )
    if (spec.center) center.fromArray(spec.center).applyMatrix4(pose)
    else center.setFromMatrixPosition(pose)
    offset.copy(center).applyMatrix4(matrix)
    matrix.setPosition(center.sub(offset).addScaledVector(axis, shift))
    pose.premultiply(matrix)
  }
}

// For a ball, split the measured closure equally between shared strain and
// a flattened cover. The instance matrix already fits the final gap, so undo
// half that axial squeeze inside the two contact planes and clip at the planes.
// The fourth attribute component is the signed centre shift in mesh metres.
const caps = /* glsl */ `
  attribute vec4 pieceCap;
  // The finish uses the unloaded mesh as its material coordinates. Remove
  // the affine stretch from its basis so a rotating ball carries the seam.
  mat3 unloadedBall(mat3 basis) {
    float c = length(pieceCap.xyz);
    if (c == 0.) return basis;
    vec3 axis = pieceCap.xyz / c;
    float across = 1. + ${lateral}*c;
    return basis * (mat3(1.) + outerProduct(axis,axis)*(across/(1.-c)-1.)) / across;
  }
  void flattenBall(inout vec3 p, inout vec3 n) {
    float c = length(pieceCap.xyz);
    if (c == 0.) return;
    vec3 axis = pieceCap.xyz / c;
    float r = length(p), t = dot(p, axis);
    float h = ((1. - .5*c)*t - .5*pieceCap.w) / (1. - c);
    p += axis * (clamp(h, -r, r) - t);
    n -= axis * (dot(n,axis) * (.5*c) / (1. - .5*c));
    n = mix(n, sign(h) * axis, smoothstep(.98*r, 1.02*r, abs(h)));
  }
`

// Three's instanced normal shortcut assumes orthogonal columns. An oblique
// press can shear them. Use the cofactor matrix, equivalent to the inverse
// transpose up to a positive common factor removed during normalization.
const normals = /* glsl */ `
  #include <defaultnormal_vertex>
  mat3 mPress = mat3(instanceMatrix);
  transformedNormal = normalMatrix * (cross(mPress[1],mPress[2])*objectNormal.x
    + cross(mPress[2],mPress[0])*objectNormal.y + cross(mPress[0],mPress[1])*objectNormal.z);
  #ifdef FLIP_SIDED
    transformedNormal = -transformedNormal;
  #endif
`

export function pressureMaterial(material: T.Material, ball: boolean) {
  return layerShader(material.clone(), ball ? 'pressure-ball' : 'pressure', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', normals)
    if (!ball) return
    shader.vertexShader =
      caps +
      shader.vertexShader
        .replace('basis *= mat3(instanceMatrix);', 'basis *= unloadedBall(mat3(instanceMatrix));')
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
        vec3 pressed = position;
        flattenBall(pressed, objectNormal);`,
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = pressed;')
  })
}

/** One extra instanced vector for a batch of centred spheres. Clear old
 * slots on release, roster changes and rewind. Idle frames need no upload. */
export class BallCaps {
  readonly shadow = layerShader(new T.MeshDepthMaterial(), 'pressure-ball', (shader) => {
    shader.vertexShader =
      caps +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      vec3 unusedNormal = vec3(0.);
      flattenBall(transformed, unusedNormal);`,
      )
  })
  private attribute?: T.InstancedBufferAttribute
  private active = false
  private direction = new T.Vector3()

  allocate(geometry: T.BufferGeometry, capacity: number) {
    // Release the previous GPU attribute before replacing it on growth.
    if (this.attribute) geometry.dispose()
    this.attribute = new T.InstancedBufferAttribute(new Float32Array(4 * capacity), 4)
    this.attribute.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('pieceCap', this.attribute)
    this.active = false
  }

  clear() {
    if (!this.active) return
    this.attribute!.array.fill(0)
    this.attribute!.needsUpdate = true
    this.active = false
  }

  set(i: number, item: TrackedPiece, inverse: T.Quaternion) {
    const { axis, compression, shift } = item.strain!
    const v = this.direction.fromArray(axis).applyQuaternion(inverse).multiplyScalar(compression)
    this.attribute!.setXYZW(i, v.x, v.y, v.z, shift / (item.scale ?? 1))
    if (!this.active) this.attribute!.needsUpdate = true
    this.active = true
  }
}
