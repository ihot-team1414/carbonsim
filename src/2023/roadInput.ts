import { FIELD_CENTER_X, FIELD_CENTER_Z, stations } from './fieldLayout'
import { clamp, smooth } from './kinematics'
import { modules, wheelbase, wheelRadius } from './physics'
import { cable, halfWidth as deckHalfWidth } from './terrain'
import { draw } from './variation'

// Uniform cubic B-spline. Even the acceleration stays continuous as a wheel
// passes from one cell to the next. All four wheels sample the same carpet.
function cubic(t: number, a: number, b: number, c: number, d: number) {
  const linear = 3 * (c - a)
  const quadratic = 3 * (a - 2 * b + c)
  const cubicTerm = d - a + 3 * (b - c)
  return (a + 4 * b + c + t * (linear + t * (quadratic + t * cubicTerm))) / 6
}

const spacing = 0.14 // metres between independent pile heights
const stride = 4096 // separate hash channels for adjacent rows
function row(seed: number, i: number, t: number) {
  return cubic(t, draw(seed, i - 1), draw(seed, i), draw(seed, i + 1), draw(seed, i + 2))
}

function pile(x: number, z: number, seed: number) {
  const u = x / spacing,
    v = z / spacing
  const i = Math.floor(u),
    j = Math.floor(v)
  const cell = i + j * stride,
    t = u - i
  const h = cubic(
    v - j,
    row(seed, cell - stride, t),
    row(seed, cell, t),
    row(seed, cell + stride, t),
    row(seed, cell + 2 * stride, t),
  )
  return 0.0016 * (h - 0.5)
}

// Estimated compressed ridges, rounded to about one wheel diameter at
// half height. At 4.5 m/s the wheel moves 25 mm per 180 Hz physics step.
function ridge(distance: number) {
  const t = distance / (2.25 * wheelRadius)
  return Math.max(0, 1 - t * t) ** 3
}

function coverage(distanceInside: number) {
  return smooth(clamp(0.5 + distanceInside / (3 * wheelRadius), 0, 1))
}

function contact(x: number, z: number, seed: number) {
  const u = Math.abs(x - FIELD_CENTER_X),
    v = z - FIELD_CENTER_Z
  // Fade out the carpet under the rigid surfaces handled by terrainPose.
  const station = x > FIELD_CENTER_X ? stations[0] : stations[1]
  const dx = Math.abs(x - station.x)
  let carpet = 1
  if (dx < station.halfLength + 2 * wheelRadius) {
    carpet -= coverage(station.halfLength - dx) * coverage(deckHalfWidth - Math.abs(z - station.z))
    carpet *=
      1 - coverage(cable.halfWidth - dx) * coverage(z - cable.minZ) * coverage(cable.maxZ - z)
    if (!carpet) return 0
  }
  // White centreline, community and loading zone tape from field.ts.
  // Assume a thicker centre strip and shallow joins along a 12-foot roll.
  const centre = 0.0007 * ridge(u)
  const tape =
    0.0004 * (ridge(u - 3.3906) * coverage(0.0146 - v) + ridge(u - 1.584) * coverage(v - 2.7254))
  const seam = 0.0005 * ridge(Math.abs(v) - 1.8288)
  return carpet * (pile(x, z, seed) + centre + tape + seam)
}

// Additive metres and radians. Compliant tires share a small height error
// across the four contacts. In terrainPose's local axes a contact at
// (a, b) rises by height + a * pitch - b * roll to first order.
export function roadInput(x: number, z: number, yaw: number, seed: number) {
  if (!seed) return { height: 0, pitch: 0, roll: 0 }
  const carpetSeed = seed ^ 0x726f6164 // separate from delivery draws near the field origin
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  let sum = 0,
    pitchMoment = 0,
    rollMoment = 0
  for (const [a, b] of modules) {
    const h = contact(x + c * a - s * b, z + s * a + c * b, carpetSeed)
    sum += h
    pitchMoment += a * h
    rollMoment -= b * h
  }
  const scale = 1 / (4 * wheelbase ** 2)
  return { height: sum / 4, pitch: pitchMoment * scale, roll: rollMoment * scale }
}
