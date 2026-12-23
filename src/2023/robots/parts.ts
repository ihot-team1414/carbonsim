import type { LinkCollider, Quat, Vec3 } from '../../../shared/robot'

/** Turn about the robot's lateral axis, in degrees. */
export const tilt = (degrees: number): Quat => {
  const half = (degrees * Math.PI) / 360
  return [0, 0, Math.sin(half), Math.cos(half)]
}

/** A box around a tube, plate or gearbox, turned in the plane of the arm. */
export const box = (link: string, at: Vec3, half: Vec3, degrees = 0): LinkCollider => ({
  link,
  at,
  rotation: degrees ? tilt(degrees) : undefined,
  shape: { type: 'box', half },
})

/** Evenly spaced wheels, centred on the shaft unless an offset is given. */
export const row = (count: number, pitch: number, offset = 0) =>
  Array.from({ length: count }, (_, i) => +((i - (count - 1) / 2) * pitch + offset).toFixed(4))
