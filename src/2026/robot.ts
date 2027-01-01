// Peregrine collects over the front bumper and fires over the rear hooks.
// All dimensions are metres in the robot frame. +X is forward, +Y is up.
import { atan2, hypot } from '../../shared/physics/rigid/math'
import { wheelMaterial, type MaterialId } from '../../shared/materials'
import { turn, type Vec3, type Quat } from '../../shared/physics/rigid'
import type { Joint, LinkCollider, RobotSpec, Roller } from '../../shared/robot'
import { wheelbase } from './measurements'

export const half = 0.421
export const shotYaw = Math.PI
export const pivot: Vec3 = [-0.149, 0.411, 0]
export const pinch = 0.11
export const freeSpeed = 12
export const increment = 0.4
export const beltSpeed = 3.3
export const hookHome = 0.342,
  hookExtension = 0.153,
  // Spare slide for the next pipe while the robot leans on the tower.
  hookReach = 0.215,
  // Tall enough to keep the hooks above the mass centre on every rung.
  hookTravel = 0.95
export const hookRadius = hookHome + hookExtension
export const shoe = 0.008
export const toe = 0.0215
export const poses = ['range', 'lob', 'flat'] as const
export const elevation = (preset: string) =>
  ((preset === 'lob' ? 64 : preset === 'flat' ? 56 : 61) * Math.PI) / 180
export const folded = [0, 0.374, 0, 0.374] as const

// The hopper is open above the top rails. The returning intake forms the
// front wall. Fuel can roll back out while deployed or spill over a rail.
export const hopper = {
  halfWidth: 0.334,
  rim: 0.546,
  deck: 0.214,
  front: 0.354,
  rear: -0.218,
  baffle: 0.004,
  throat: 0.396,
}
const y: Vec3 = [0, 1, 0],
  z: Vec3 = [0, 0, 1]
const joints: Joint[] = []
const colliders: LinkCollider[] = [],
  shell: LinkCollider[] = []
const rail = (
  link: string,
  at: Vec3,
  [a, b, c]: Vec3,
  surface: MaterialId,
  rotation?: Quat,
): LinkCollider => ({
  link,
  at,
  surface,
  shape: { type: 'box', half: [a / 2, b / 2, c / 2] },
  rotation,
})
const shaft = (link: string, at: Vec3, span: number, radius: number): LinkCollider => ({
  link,
  at,
  surface: 'steel',
  rotation: turn([1, 0, 0], Math.PI / 2),
  shape: { type: 'cylinder', radius, halfHeight: span / 2 },
})
const tires = (n: number, pitch: number) =>
  Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * pitch)
const rollers: Roller[] = []
const { halfWidth, deck, rim, baffle, throat } = hopper
colliders.push(
  rail('base', [0, 0.127, 0], [half * 2, 0.127, half * 2], 'bumper'),
  // A short fixed return at the rim deflects high bounces off the crest.
  rail('base', [0.313, rim - 0.023, 0], [0.004, 0.046, 2 * halfWidth], 'polycarbonate'),
  // Keep the pile off the upper tread. Only one layer fits underneath.
  rail('base', [baffle, (rim + throat) / 2, 0], [0.006, rim - throat, 2 * halfWidth], 'uhmw'),
)
for (const s of [-1, 1]) {
  const side = s * (halfWidth + 0.005)
  colliders.push(
    rail('base', [0.044, 0.365, side], [0.614, 0.35, 0.01], 'polycarbonate'),
    rail('base', [0.039, rim - 0.006, side], [0.624, 0.012, 0.016], 'aluminum'),
    rail('base', [-0.396, 0.364, s * 0.321], [0.042, 0.33, 0.025], 'aluminum'),
    rail('hood', [0, 0, s * 0.329], [0.056, 0.258, 0.006], 'aluminum'),
  )
}

// Three ganged slides fan out around the bumper. The first tread draws
// under itself, the next lifts up the bumper face, the last turns the corner.
const slides = [
  // Keep the sweep below the lift. Its treads can pass a compressed
  // ball up the bumper even as the sprung pickup bows away under load.
  ['pickup', 'sweep', 0.29, 0.577, 0.153, 0.052, 4.7],
  ['rise', 'lift', 0.397, 0.564, 0.272, 0.05, 3.3],
  ['cap', 'crest', 0.504, 0.46, 0.379, 0.05, 3.2],
] as const
const home = 0.368
export const reach = hypot(slides[0][3] - home, slides[0][4] - slides[0][2])
export const pickup: Record<string, number> = {}
for (const [link, id, height, x, h, radius, speed] of slides) {
  const dx = x - home,
    dy = h - height,
    length = hypot(dx, dy)
  const guide: Joint = {
    id: link,
    type: 'prismatic',
    origin: [home, height, 0],
    axis: [dx / length, dy / length, 0],
    min: 0,
    max: length,
    rate: 1.85,
    acceleration: 12,
    ...(link === 'pickup' ? {} : { follows: { joint: 'pickup', ratio: length / reach } }),
  }
  joints.push(guide)
  colliders.push(shaft(link, [0, 0, 0], 0.714, 0.007))
  // Nest the high slide in three sections to clear the trench when folded.
  const stages = link === 'cap' ? 3 : 1
  for (let i = 1; i <= stages; i++) {
    const section = i === stages ? link : link + i
    if (i < stages)
      joints.push({
        ...guide,
        id: section,
        follows: { joint: link, ratio: i / stages },
      })
    for (const s of [-1, 1])
      colliders.push(
        rail(
          section,
          [-dx / (2 * stages), -dy / (2 * stages), s * 0.357],
          [length / stages + 0.014, 0.018 - 0.002 * i, 0.014 - 0.002 * i],
          'aluminum',
          turn(z, atan2(dy, dx)),
        ),
      )
  }
  rollers.push({
    ...wheelMaterial('compliantWheel'),
    id,
    link,
    at: [0, 0, 0],
    axis: z,
    inward: -1,
    radius,
    speed,
    wheels: tires(10, 0.065),
    width: 0.06,
    pull: 95,
    strokes: { fuel: 1, 'fuel out': 0 },
  })
  pickup[id] = 1
}

// Two continuous banks across the width. Each shaft can bog down when
// several balls enter side by side. Both treads drive toward local -X.
joints.push({
  id: 'hood',
  type: 'revolute',
  origin: pivot,
  axis: [0, 0, -1],
  min: elevation('flat'),
  max: elevation('lob'),
  rate: 2.5,
  acceleration: 12,
})
for (const s of [-1, 1] as const) {
  const at: Vec3 = [0, s * pinch, 0]
  colliders.push(shaft('hood', at, 0.658, 0.007))
  rollers.push({
    id: s > 0 ? 'upper' : 'lower',
    link: 'hood',
    at,
    axis: z,
    inward: s > 0 ? -1 : 1,
    radius: 0.045,
    wheels: tires(12, 0.65 / 12),
    width: 0.053625,
    speed: freeSpeed,
    pull: 190,
    stiffness: 7600,
    friction: 1,
    strokes: { fuel: 0, 'fuel out': -(7 + s * increment) / freeSpeed },
  })
}

// Four driven sleeves on each axle. They run in longitudinal groups for
// firing, with a separate intake command on the front half. The treads meet
// edge to edge so a ball can load two drives or drift sideways across them.
export const deckDrives = Array.from({ length: 4 }, () => [] as string[])
function conveyor(
  id: string,
  x: number,
  h: number,
  radius: number,
  speed: number,
  pull: number,
  split = false,
) {
  const at: Vec3 = [x, h, 0]
  const intake = id === 'lip'
  colliders.push(shaft('base', at, 0.67, 0.006))
  const rings = tires(13, 0.051)
  const n = split ? deckDrives.length : 1
  for (let i = 0; i < n; i++) {
    const name = i ? id + '-' + i : id
    const wheels = rings.filter((_, j) => Math.floor(((j + 0.5) * n) / rings.length) === i)
    const center = (wheels[0] + wheels[wheels.length - 1]) / 2
    rollers.push({
      ...wheelMaterial('compliantWheel'),
      id: name,
      link: 'base',
      at: [x, h, center],
      axis: z,
      inward: 1,
      radius,
      speed,
      pull,
      wheels: wheels.map((p) => p - center),
      width: 0.05,
      strokes: intake ? { fuel: 1, 'fuel out': 0 } : { fuel: 0, 'fuel out': -1 },
    })
    if (split) deckDrives[i].push(name)
  }
  if (intake) pickup[id] = 1
}
// The larger last roller turns the rearward feed upwards under the hood.
conveyor('kicker', -0.161, 0.255, 0.042, 4.8, 90)
for (let i = 0; i < 8; i++)
  conveyor('deck' + i, -0.106 + 0.055 * i, deck + 0.003 * i, 0.023, beltSpeed, 45, true)
// Clear the lip as more balls come up behind. Stop short of the kicker so
// the resting pile does not keep feeding into an idle hood.
for (const drive of deckDrives) for (const id of drive.slice(4)) pickup[id] = 0.52
// Carry the ball over the step from bumper cover to deck, even with the
// slides left extended. The lip stops when the driver releases the intake.
conveyor('lip', 0.328, 0.215, 0.02, 4.1, 60)

// Alternating pairs of steel hooks. A loaded pair moves down relative to the
// chassis while the other reaches for the next rung.
for (const [i, span] of [0.228, 0.133].entries()) {
  const id = 'lift' + i,
    fork = 'fork' + i,
    stay = 'stay' + i,
    mast = 'mast' + i
  const back = 0.386 + 0.021 * i
  joints.push(
    {
      id: fork,
      type: 'prismatic',
      origin: [-hookHome, 0, 0],
      axis: [-1, 0, 0],
      min: 0,
      max: hookReach,
      rate: 0.81,
      acceleration: 3.5,
    },
    {
      id,
      parent: fork,
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: y,
      min: 0.215,
      max: hookTravel,
      rate: 0.8,
      acceleration: 3.2,
    },
    {
      id: stay,
      type: 'prismatic',
      origin: [-back, 0, 0],
      axis: y,
      min: 0.215,
      max: hookTravel,
      rate: 0.8,
      acceleration: 3.2,
      follows: { joint: id, ratio: 1 },
    },
    {
      id: mast,
      type: 'prismatic',
      origin: [-back, 0.186, 0],
      axis: y,
      min: 0.129,
      max: 0.6 * hookTravel,
      rate: 0.8,
      acceleration: 3.2,
      follows: { joint: id, ratio: 0.6 },
    },
  )
  for (const s of [-1, 1]) {
    // The toe reaches past the middle of the pipe. The robot hangs well in
    // front of the rungs, so this hook is pulled outward as well as down.
    colliders.push(rail(id, [-0.005, 0, s * span], [0.066, shoe * 2, 0.019], 'steel'))
    colliders.push(rail(id, [-0.034, -shoe - toe / 2, s * span], [0.008, toe, 0.019], 'steel'))
    // A two-stage slide ties each pawl to its carriage on the back wall.
    // The retracted shoes sit behind the lower bank of flywheels.
    const railZ = s * 0.299
    colliders.push(rail(mast, [0, 0, railZ], [0.014, 0.248, 0.015], 'aluminum'))
    const tab = s * (span + 0.019)
    shell.push(
      rail(stay, [0, 0.013, tab], [0.012, 0.022, 0.014], 'aluminum'),
      rail(
        stay,
        [(back - hookHome) / 2, 0.002, tab],
        [back - hookHome + 0.012, 0.016, 0.014],
        'aluminum',
      ),
    )
    for (const stage of [1, 2, 3]) {
      const bar = 'slide' + i + '-' + stage
      if (s > 0)
        joints.push({
          id: bar,
          parent: stay,
          type: 'prismatic',
          origin: [back - hookHome, 0, 0],
          axis: [-1, 0, 0],
          min: 0,
          max: hookReach,
          rate: 0.81,
          acceleration: 3.5,
          follows: { joint: fork, ratio: (stage - 0.5) / 3 },
        })
      shell.push(
        rail(
          bar,
          [0, 0.002, s * span],
          [0.069, 0.02 - 0.002 * stage, 0.021 - 0.002 * stage],
          'aluminum',
        ),
      )
    }
  }
  colliders.push(shaft(stay, [0, 0.022, 0], 0.6, 0.009))
}

export const robot: RobotSpec = {
  id: 'peregrine',
  team: 1414,
  name: 'Peregrine',
  credit: { url: '', terms: 'Original simulation design' },
  half,
  mass: 57,
  balance: {
    base: [0.018, 0.22, 0],
    height: 0.61,
    moving: [
      { link: 'pickup', mass: 1.4, at: [0, 0, 0] },
      { link: 'rise', mass: 1.15, at: [0, 0, 0] },
      { link: 'cap', mass: 1.3, at: [0, 0, 0] },
      { link: 'hood', mass: 3.1, at: [0, 0.025, 0] },
    ],
  },
  flex: [
    {
      link: 'pickup',
      mass: 1.4,
      center: [0, 0, 0],
      inertia: 0.06,
      stiffness: 6400,
      damping: 90,
      travel: 0.024,
      angularStiffness: 610,
      angularDamping: 6,
      angularTravel: 0.081,
    },
  ],
  drivetrain: {
    hardware: {
      wheelbase,
      trackwidth: wheelbase,
      power: { openVolts: 12.6, resistance: 0.016, supplyLimit: 175, grip: 1.02 },
    },
    limits: {
      maxSpeed: 4.9,
      maxOmega: 6.4,
      acceleration: 7.8,
      angularAcceleration: 17,
      maxForce: 445,
    },
  },
  joints,
  colliders,
  shell,
  hooks: ['lift0', 'lift1'],
  // Estimates. While it hangs, a lift carries the whole robot and a fork holds
  // the frame against the tower with the mass centre well behind the pipe.
  motors: Object.fromEntries(
    ['fork0', 'lift0', 'fork1', 'lift1'].map((id) => [
      id,
      { motor: 'neo', ratio: 25, efficiency: 0.85, currentLimit: 40, drumRadius: 0.0127 },
    ]),
  ),
  rollers,
  pockets: [],
  preload: { fuel: [0.069, 0.341, 0] },
  transport: 'free',
  rear: poses,
  poses: {
    stow: [0, elevation('range'), ...folded],
    pickup: [reach, elevation('range'), ...folded],
    ...Object.fromEntries(poses.map((p) => [p, [0, elevation(p), ...folded]])),
    hook: [0, elevation('range'), hookExtension, hookTravel, 0, folded[3]],
  },
  handles: { fuel: ['pickup', ...poses] },
}
