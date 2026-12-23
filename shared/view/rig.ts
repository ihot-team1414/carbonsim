// The show rig. The baked light in tools/look, the reflections, the soft robot
// shadows and the fittings you can see overhead all use this one layout.
// Offsets are in metres from the centre of the field.
export type Lamp = { x: number; y: number; z: number; aim: number }

const row = (count: number, pitch: number) =>
  Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * pitch)

/** Eight heads on each side truss cross the field. Eight more fill from above.
 * `aim` is where each one points, as an offset across the carpet. */
export const fieldLamps: Lamp[] = [
  ...[-1, 1].flatMap((side) =>
    row(8, 2.45).map((x) => ({ x, y: 6.9, z: side * 5.9, aim: -side * 1.5 })),
  ),
  ...[-1, 1].flatMap((side) =>
    row(4, 4.4).map((x) => ({ x, y: 8.2, z: side * 1.3, aim: side * 1.5 })),
  ),
]

/** Working lights left on, far up in the roof. */
export const roofLamps = row(9, 4.6).flatMap((x) => row(6, 5.2).map((z) => ({ x, y: 11.4, z })))

/** Distance between the floor fixtures that wash each drape. */
export const washPitch = { side: 4.9, end: 5 }
export const hall = { halfWidth: 15.2, halfDepth: 11.2, drape: 4.9 }
