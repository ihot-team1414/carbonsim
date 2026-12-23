// Vector helpers for the rigid world. Math.sin and Math.cos may differ in the
// last bit between JavaScript engines, and a contact simulation amplifies that
// into a different match. These use only operations IEEE 754 rounds exactly.
import type { Quat, Vec3 } from '../../robot'

export type { Quat, Vec3 }
export type Pose = { position: Vec3; rotation: Quat }

const HALF_PI_HIGH = 1.57079632673412561417
const HALF_PI_LOW = 6.07710050650619224932e-11

// Kernels from FreeBSD's msun, accurate to one ulp on ±π/4.
function kernel(quadrant: number, x: number) {
  const z = x * x
  if (quadrant % 2 === 0) {
    const r =
      -1.66666666666666324348e-1 +
      z *
        (8.33333333332248946124e-3 +
          z *
            (-1.98412698298579493134e-4 +
              z *
                (2.75573137070700676789e-6 +
                  z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10))))
    const s = x + x * z * r
    return quadrant === 0 ? s : -s
  }
  const r =
    4.16666666666666019037e-2 +
    z *
      (-1.38888888888741095749e-3 +
        z *
          (2.48015872894767294178e-5 +
            z *
              (-2.75573143513906633035e-7 +
                z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11))))
  const c = 1 - z / 2 + z * z * r
  return quadrant === 1 ? c : -c
}
function wave(x: number, shift: number) {
  const n = Math.round((x * 2) / Math.PI)
  return kernel((((n + shift) % 4) + 4) % 4, x - n * HALF_PI_HIGH - n * HALF_PI_LOW)
}
export const sin = (x: number) => wave(x, 0)
export const cos = (x: number) => wave(x, 1)

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const length = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z)
export const identity: Quat = [0, 0, 0, 1]

export function add(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return [a[0] + b[0] * scale, a[1] + b[1] * scale, a[2] + b[2] * scale]
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  const tx = 2 * (y * v[2] - z * v[1]),
    ty = 2 * (z * v[0] - x * v[2]),
    tz = 2 * (x * v[1] - y * v[0])
  return [
    v[0] + w * tx + y * tz - z * ty,
    v[1] + w * ty + z * tx - x * tz,
    v[2] + w * tz + x * ty - y * tx,
  ]
}
export const conjugate = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
export function multiply(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
}
export function normalize(q: Quat): Quat {
  const n = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
  return [q[0] * n, q[1] * n, q[2] * n, q[3] * n]
}
/** Rotation about a unit axis. */
export function turn(axis: Vec3, angle: number): Quat {
  const s = sin(angle / 2)
  return [axis[0] * s, axis[1] * s, axis[2] * s, cos(angle / 2)]
}
/** Apply `b` in the frame of `a`. */
export function compose(a: Pose, b: Pose): Pose {
  return {
    position: add(a.position, rotate(a.rotation, b.position)),
    rotation: multiply(a.rotation, b.rotation),
  }
}
/** `b` seen from the frame of `a`. */
export function relative(a: Pose, b: Pose): Pose {
  const inverse = conjugate(a.rotation)
  return {
    position: rotate(inverse, add(b.position, a.position, -1)),
    rotation: multiply(inverse, b.rotation),
  }
}
/** Rotation vector that carries `from` onto `to`. Exact for small angles. */
export function turnBetween(from: Quat, to: Quat): Vec3 {
  const [x, y, z, w] = multiply(to, conjugate(from))
  const s = w < 0 ? -2 : 2
  return [x * s, y * s, z * s]
}
/** Interpolate the short way round. Close to slerp over one recorded frame. */
export function blend(a: Quat, b: Quat, t: number): Quat {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -t : t
  const u = 1 - t
  return normalize([
    u * a[0] + s * b[0],
    u * a[1] + s * b[1],
    u * a[2] + s * b[2],
    u * a[3] + s * b[3],
  ])
}
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
