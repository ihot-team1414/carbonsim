// The two driven pairs share Loft R Drive's shafts and nine motor budgets.
// All control settings use the nominal driveline, before seeded hardware variation.
import { motors } from '../../shared/physics/powertrain'
import { clamp } from '../../shared/physics/rigid/math'
import type { RobotSpec, Vec3 } from '../../shared/robot'
import { folded, half, hookReach, poses, reach, robot as chassis } from './robot'

const rad = Math.PI / 180
const pivot: Vec3 = [-0.153, 0.379, 0]
const setting = { flat: 67, range: 71, lob: 77 }
const rotor = (motors.krakenX60.rpm * Math.PI) / 30
const id = chassis.id + '-r'

// Shared by the game and the Loft R Drive test stand. Radii in mm.
export const transmission = {
  entry: { radius: 38.1, gears: 2 },
  exit: { radius: 45, gears: 4 / 3 },
}
const free = ({ radius, gears }: typeof transmission.entry) => (rotor * (radius * 0.001)) / gears

// Use nominal ratios and radii to convert tread demands to motor duty.
// Actual speed still depends on specimen variation, inertia and load.
export const pair = {
  park: 73 * rad,
  feedFree: free(transmission.entry),
  shootFree: free(transmission.exit),
  entrySpeed: 3.2,
  deckOutput: 0.74,
  kickerOutput: 0.7,
  intakeOutput: 0.33,
  pause: 0.055,
  preloadBack: 0.012, // keep loose preloads clear of the lower entry wheel
}

export function isPaired(spec: RobotSpec) {
  return spec.id === id
}

// Install Loft R Drive on the game chassis. Keep both Bench prototypes
// unchanged so their saved commands still refer to the original geometry.
export function pairedRobot(geared: RobotSpec): RobotSpec {
  const spec = structuredClone(geared)
  spec.id = id
  spec.name = chassis.name + ' R'
  // Refine sphere travel across both pairs. Let slower rollers use
  // ordinary coupled contact unless the same ball can reach the hood.
  for (const r of spec.rollers) if (r.link === 'hood') r.swept = true
  const hinge = spec.joints.find((j) => j.id === 'hood')!
  hinge.origin = pivot
  hinge.min = setting.flat * rad
  // Drop the sloping return with the entry bank. It still backs the kicker.
  const wall = spec.colliders.find(
    (c) => c.link === 'base' && c.surface === 'uhmw' && c.rotation !== undefined,
  )!
  wall.at = [wall.at[0], pivot[1] - 0.107, 0]
  // The bumper covers each tower upright by barely a centimetre. A foot on
  // either side slides out with each pair of hooks and holds the frame off
  // while it climbs. Folded, the feet stay inside the bumper.
  const feet = [0, 1].flatMap((i) =>
    [-1, 1].map((s) => ({ i, s, id: `foot${i}-${s < 0 ? 0 : 1}` })),
  )
  spec.joints = [
    ...spec.joints,
    ...feet.map(({ i, s, id }) => ({
      id,
      type: 'prismatic' as const,
      origin: [0.013 - half, 0.207 + 0.034 * i, s * 0.374] as Vec3,
      axis: [-0.12, 0, s * Math.sqrt(1 - 0.12 ** 2)] as Vec3,
      min: 0,
      max: 0.4 * hookReach,
      rate: 0.33,
      acceleration: 1.4,
      follows: { joint: 'fork' + i, ratio: 0.4 },
    })),
  ]
  spec.colliders = [
    ...spec.colliders,
    ...feet.map(({ id }) => ({
      link: id,
      at: [0, 0, 0] as Vec3,
      shape: { type: 'box' as const, half: [0.012, 0.015, 0.042] as Vec3 },
      surface: 'uhmw' as const,
    })),
  ]
  spec.rear = poses
  spec.handles = { fuel: ['pickup', ...poses] }
  spec.poses = {
    stow: [0, pair.park, ...folded],
    pickup: [reach, pair.park, ...folded],
    hook: spec.poses.hook,
    ...Object.fromEntries(poses.map((p) => [p, [0, setting[p] * rad, ...folded]])),
  }
  return spec
}

// Robot to Hub centre (m), mean exit tread demand (m/s), hood angle (degrees).
// Interpolate the dial, never the flight. An off-axis or weak shot can miss.
// Both high shots roll forward at long range to keep motor headroom.
const tables = {
  flat: [
    [2.16, 7.05, 67],
    [2.54, 7.5, 67],
    [3.2, 8.45, 67],
    [4.1, 9.7, 67],
    [5, 10.9, 67],
    [5.45, 11.5, 67],
  ],
  range: [
    [2.16, 7.4, 71],
    [2.7, 8.29, 71],
    [2.96, 8.71, 71],
    [3.2, 9.1, 71],
    [4.1, 10.55, 71],
    [5, 11.7, 70],
    [5.45, 12, 69],
  ],
  lob: [
    [1.31, 6.58, 77],
    [1.55, 7.16, 77],
    [2.16, 8.65, 77],
    [2.7, 9.92, 77],
    [3.2, 11, 77],
    [4.1, 11.94, 75],
    [4.6, 12.05, 73],
    [5.1, 12.2, 71.5],
    [5.45, 12.3, 70],
  ],
}
export function pairDial(distance: number, preset: string) {
  const mode = preset === 'flat' ? 'flat' : preset === 'lob' || distance < 2.35 ? 'lob' : 'range'
  const table = tables[mode]
  let i = 1
  while (i < table.length - 1 && distance > table[i][0]) i++
  const [x, a, low] = table[i - 1],
    [y, b, high] = table[i]
  const t = clamp((distance - x) / (y - x), 0, 1)
  return { angle: (low + (high - low) * t) * rad, speed: a + (b - a) * t }
}
