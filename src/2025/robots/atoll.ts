// Atoll. The assembly is packed at the load pose. In the drawing +Y is
// left and +Z is up. Link coordinates below are forward, up and right.
import type {
  Joint,
  LinkCollider,
  Roller,
  RollerDrive,
  RobotSpec,
  Vec3,
} from '../../../shared/robot'
import { balanceFromAssembly } from '../../../shared/robot/balance'
import {
  atan2,
  hypot,
  add,
  cos,
  multiply,
  rotate,
  sin,
  turn,
} from '../../../shared/physics/rigid/math'
import design from '../design.json'

const inch = 0.0254,
  deg = Math.PI / 180
const inches = (x: number, y: number, z: number): Vec3 => [x * inch, y * inch, z * inch]
const { arm, chassis, joints } = design
const { elevator, intake, climber } = joints
const { jaw } = arm
const [wheelbase, trackwidth] = chassis.wheel_centres[0]
const motor = { rpm: 5784.65, stall: 9.3615, amps: 476.1, idle: 3.496 }
const hardware = {
  wheelbase: wheelbase * inch,
  trackwidth: trackwidth * inch,
  driveRatio: chassis.drive.ratio,
  wheelRadius: (chassis.wheel_diameter * inch) / 2,
  driveMotor: motor,
  currentLimit: 120,
  voltageLimit: 12,
  efficiency: 0.88,
  power: { grip: 1.1, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 },
}
const maxForce =
  (((4 * motor.stall * (hardware.currentLimit - motor.idle)) / (motor.amps - motor.idle)) *
    hardware.driveRatio *
    hardware.efficiency) /
  hardware.wheelRadius
const stowed = (intake.start - intake.home) * deg
const open = (intake.floor - intake.home) * deg
const deployed = (climber.start - climber.out) * deg
// The CAD's sprung jaws open around the playground ball. Use a repeatable
// nominal loaded angle on this kinematic rig. Both axles pivot about the rears.
const algaeOpening = 43 * deg
const named = (p: { Pz: number; arm: number }, fold = stowed, hook = 0, opening = 0, swing = 0) => [
  (p.Pz - elevator.home) * inch,
  (p.arm - joints.arm.home) * deg,
  fold,
  hook,
  opening,
  swing,
]
const poses = {
  stow: named(design.poses.hover),
  floor: named(design.poses.hover, open),
  pickup: named(design.poses.hover, open, 0, 0, 12 * deg),
  ...Object.fromEntries(
    Object.entries(design.poses).map(([id, p]) => [
      id,
      named(p, stowed, 0, /algae|net|processor/.test(id) ? algaeOpening : 0),
    ]),
  ),
  transfer: named(design.poses.load, stowed, 0, 0, 14 * deg),
  climb: named(design.poses.start, stowed, deployed),
  pull: named(design.poses.start, stowed, climber.start * deg),
}
const lift: Joint = {
  id: 'carriage',
  type: 'prismatic',
  origin: [0, 0, 0],
  axis: [0, 1, 0],
  min: (elevator.stop - elevator.home) * inch,
  max: (elevator.max - elevator.home) * inch,
  rate: elevator.v * inch,
  acceleration: elevator.a * inch,
}
const slot = inches(
  0,
  arm.length * sin(joints.arm.home * deg),
  -arm.length * cos(joints.arm.home * deg),
)
const onHand = (x: number, y: number, z: number) => add(slot, inches(x, y, z))
// At load the mouth points along +Z and outward from the arm is -Y.
// CAD 0505/0506: two 1.55 in Delrin sleeves on a 5.64 in cross rod.
// Only the exposed span of the rod touches a piece between the sleeves.
const [restAlong, restOut] = jaw.rest
const sleeve = 1.55,
  bare = 2.82 - sleeve
const restBar = (
  x: number,
  halfLength: number,
  diameter: number,
  surface: 'acetal' | 'aluminum',
): LinkCollider => ({
  surface,
  link: 'arm',
  at: onHand(x, -restOut, restAlong),
  rotation: turn([0, 0, 1], Math.PI / 2),
  shape: { type: 'cylinder', halfHeight: halfLength * inch, radius: (diameter * inch) / 2 },
})
// Estimate the loaded seat 1/4 in deeper than the drawn ball centre. At
// the drawing datum the rear wheels miss the ball by about 0.08 in.
const algaeSeat = onHand(0, -arm.algae_centre_outward, arm.algae_centre_from_slot - 0.25)
const [px, py] = intake.pivot
const folded = turn([0, 0, 1], -open)
const onIntake = (x: number, y: number, z = 0) => rotate(folded, inches(x - px, y - py, z))

// The two motor groups can be run together, or independently for the handoff.
// The sprung front rollers and jaw pivots are approximated by tread compliance.
const swingPivot = onIntake(intake.hinge[0], intake.hinge[1])
const finger: Joint = {
  id: 'jawFront',
  parent: 'arm',
  type: 'revolute',
  origin: onHand(jaw.hinge[0], 0, jaw.hinge[1]),
  axis: [0, 1, 0],
  min: 0,
  max: 1.25,
  // Effective closure of the loaded spring and belt. Fit to the CAD net
  // release, then checked independently on both reef heights.
  rate: 8,
  acceleration: 275,
}
const shafts: Roller[] = (['A', 'K'] as const).map((id, index) => {
  const [x, y] = intake[id]
  const pattern = intake.wheels[id]
  return {
    link: id === 'A' ? 'swing' : 'intake',
    id,
    at: id === 'A' ? add(onIntake(x, y), swingPivot, -1) : onIntake(x, y),
    axis: [0, 0, 1],
    wheels: [...pattern].flatMap((kind, i) =>
      kind === '.' ? [] : [((pattern.length - 1) / 2 - i) * intake.pitch * inch],
    ),
    width: inch * 0.5,
    radius: inch,
    stiffness: id === 'A' ? 550 : 1800,
    friction: 1.16,
    inward: id === 'K' ? 1 : -1,
    speed: intake.surface_in_s[index] * inch,
    strokes: {
      coral: 1,
      algae: 0,
      fold: 0.57,
      transfer: -0.47,
      grip: 0,
      'coral out': 0,
      'algae out': 0,
    },
  }
})
// Output commands in tools/2025/physics/algae.py are 160 in/s for intake
// and 330 in/s for a net shot. The latter stays below the geared X44 free
// speed. Contact forces and motor droop determine ball speed.
const netSpeed = 330 * inch
const coralSpeed = (joints.wheels.surface_fps_coral_out * 12 * inch) / netSpeed
const [w0, w1] = jaw.wheel_w
for (const side of [-1, 1] as const) {
  for (const front of [false, true]) {
    const [x, z] = front ? jaw.front : jaw.hinge
    shafts.push({
      link: front ? (side < 0 ? 'jawRear' : 'jawFront') : 'arm',
      id: (front ? 'front' : 'rear') + (side < 0 ? 'Back' : 'Forward'),
      at: front ? inches(side * (x - jaw.hinge[0]), 0, z - jaw.hinge[1]) : onHand(side * x, 0, z),
      axis: [0, -1, 0],
      wheels: [((w0 + w1) * inch) / 2],
      width: (w1 - w0) * inch,
      radius: ((front ? jaw.front_wheel : jaw.rear_wheel) * inch) / 2,
      stiffness: front ? 2400 : 3500,
      friction: 1.18,
      inward: side,
      speed: netSpeed,
      strokes: {
        coral: 0,
        algae: (160 * inch) / netSpeed,
        fold: 0,
        transfer: 0,
        grip: coralSpeed,
        'coral out': coralSpeed,
        'algae out': 1,
      },
    })
  }
}
// Atoll's floor and hand each use a single X44. Archive motor model,
// 90% transmission efficiency, full current hold. Approximate the rotor
// from the pivot model and use the intake's 40 A collection setting.
function x44(amps: number, outputs: RollerDrive['shafts']): RollerDrive {
  const stall = 4.05 * 0.9
  const limit = (stall * amps) / 275
  return {
    freeSpeed: (7530 * Math.PI) / 30,
    stall,
    limit,
    brake: limit,
    inertia: 7.5e-6,
    shafts: outputs,
  }
}

// The CAD estimate of the four hand shafts is referred to the rear
// sprocket. Subtract the reflected front inertias before splitting it.
const frontInertia = 4.60104056e-5
const frontRatio = 32 / 18
const rearInertia = 0.00107708301 / 2 - frontInertia * frontRatio ** 2
const rollerDrives = [
  x44(
    40,
    shafts.slice(0, 2).map(({ id, inward }) => ({
      roller: id,
      ratio: inward * (12 / 36) * (18 / 20),
      inertia: 5.5e-5,
    })),
  ),
  x44(
    70,
    shafts.slice(2).map(({ id, inward }) => {
      const front = id.startsWith('front')
      return {
        roller: id,
        ratio: (inward * (front ? frontRatio : 1)) / 4,
        inertia: front ? frontInertia : rearInertia,
      }
    }),
  ),
]
const box = (
  link: string,
  at: Vec3,
  half: Vec3,
  rotation?: LinkCollider['rotation'],
  surface: LinkCollider['surface'] = 'aluminum',
): LinkCollider => ({
  surface,
  link,
  at,
  shape: { type: 'box', half },
  ...(rotation && { rotation }),
})
const [bottom, top] = chassis.bumper_z
const width = chassis.width_y / 2 + chassis.bumper,
  length = chassis.length_x / 2 + chassis.bumper
const [height, slope] = intake.hood
const back = intake.plate_x,
  cheek = intake.cheek_y
const [gx, gz] = intake.guide
const sides = [-1, 1]
const pinAngle = (climber.home_from_vertical + climber.start) * deg
const pinX = -climber.arm * sin(pinAngle),
  pinY = -climber.arm * cos(pinAngle)
const [seatX, seatY] = intake.coral_path.at(-1)!
const horizontal = turn([1, 0, 0], Math.PI / 2)

const machine: RobotSpec = {
  id: 'atoll',
  name: design.name,
  team: design.team,
  mesh: 'robots/atoll.bin',
  credit: {
    url: 'https://github.com/ihot-team1414/carbonsim/tree/reefscape-2025',
    terms: 'Team 1414 · Atoll CAD',
  },
  half: width * inch,
  halfLength: length * inch,
  mass: design.mass_lb * 0.45359237,
  drivetrain: {
    hardware,
    limits: { maxSpeed: 5, maxOmega: 9, acceleration: 8, angularAcceleration: 24, maxForce },
  },
  joints: [
    lift,
    {
      ...lift,
      id: 'stage1',
      min: lift.min / 2,
      max: lift.max / 2,
      rate: lift.rate / 2,
      acceleration: lift.acceleration / 2,
      follows: { joint: 'carriage', ratio: 0.5 },
    },
    {
      id: 'arm',
      parent: 'carriage',
      type: 'revolute',
      origin: inches(arm.plane_x, elevator.home, -arm.pivot_y),
      axis: [1, 0, 0],
      min: (joints.arm.min - joints.arm.home) * deg,
      max: (joints.arm.max - joints.arm.home) * deg,
      rate: joints.arm.v * deg,
      acceleration: joints.arm.a * deg,
    },
    {
      id: 'intake',
      type: 'revolute',
      origin: inches(px, py, 0),
      axis: [0, 0, 1],
      min: open,
      max: stowed,
      rate: intake.v * deg,
      acceleration: intake.a * deg,
    },
    {
      id: 'climber',
      type: 'revolute',
      origin: inches(climber.pivot[0], climber.pivot[1], 0),
      axis: [0, 0, 1],
      min: 0,
      max: climber.start * deg,
      rate: (climber.out * deg) / climber.pull_seconds,
      acceleration: 10,
    },
    finger,
    {
      ...finger,
      id: 'jawRear',
      origin: onHand(-jaw.hinge[0], 0, jaw.hinge[1]),
      axis: [0, -1, 0],
      follows: { joint: finger.id, ratio: 1 },
    },
    {
      id: 'swing',
      parent: 'intake',
      origin: swingPivot,
      axis: [0, 0, 1],
      type: 'revolute',
      min: 0,
      max: intake.swing_deg * deg,
      rate: 8,
      acceleration: 140,
    },
  ],
  colliders: [
    box(
      'base',
      inches(0, (bottom + top) / 2, 0),
      inches(length, (top - bottom) / 2, width),
      undefined,
      'bumper',
    ),
    box('base', inches(-0.5, 22, 0), inches(1, 20, 8)),
    ...sides.map((s) => box('stage1', inches(1.3, 28, 7.4 * s), inches(0.8, 17.96, 0.65))),
    box('carriage', inches(4.3, elevator.home, -arm.pivot_y), inches(2.6, 1, 1)),
    box('arm', onHand(0, 2.925, -3), inches(5, 0.125, 1.8)),
    // The two 0512 Delrin strips stand 0.71 in proud of wheel plate 0511.
    ...sides.map((s) =>
      box('arm', onHand(s * 0.9, 2.445, -3.2), inches(0.15, 0.355, 1.45), undefined, 'acetal'),
    ),
    restBar(0, bare, 0.374, 'aluminum'),
    ...sides.map((s) => restBar(s * (bare + sleeve / 2), sleeve / 2, 0.75, 'acetal')),
    box(
      'intake',
      onIntake(back - 0.12, 6.625),
      inches(0.12, 3.375, cheek),
      folded,
      'polycarbonate',
    ),
    box(
      'intake',
      onIntake(back + 1.425, height + 0.12 + 1.475 * slope),
      inches(1.475 * hypot(1, slope), 0.12, cheek),
      multiply(folded, turn([0, 0, 1], atan2(slope, 1))),
      'polycarbonate',
    ),
    ...sides.map((s) =>
      box(
        'intake',
        onIntake((gx + back + 0.1) / 2, 5.46, (s * (cheek + gz)) / 2),
        inches(hypot(gx - back - 0.1, cheek - gz) / 2, 2.26, 0.06),
        multiply(folded, turn([0, 1, 0], -s * atan2(cheek - gz, gx - back - 0.1))),
        'polycarbonate',
      ),
    ),
    ...sides.map((s) =>
      box('intake', onIntake(19.2, 6.45, s * (cheek + 0.125)), inches(0.8, 4.6, 0.125), folded),
    ),
    box('climber', inches(pinX, pinY, 0), inches(0.8, 0.8, climber.y + 0.5), undefined, 'steel'),
    ...sides.map((s) =>
      box(
        'climber',
        inches(pinX / 2, pinY / 2, s * climber.y),
        inches(0.5, climber.arm / 2, 0.2),
        turn([0, 0, 1], -pinAngle),
      ),
    ),
  ],
  shell: [
    box(
      'arm',
      [0, slot[1] / 2, slot[2] / 2],
      inches(0.85, arm.length / 2, 0.85),
      turn([1, 0, 0], (joints.arm.home + 90) * deg),
    ),
  ],
  selfCollisions: [
    ['arm', 'intake'],
    ['arm', 'swing'],
    ['jawFront', 'intake'],
    ['jawRear', 'intake'],
    ['jawFront', 'swing'],
    ['jawRear', 'swing'],
  ],
  manualStrokes: ['fold', 'transfer', 'grip'],
  rollers: shafts,
  rollerDrives,
  pockets: [
    {
      piece: 'coral',
      link: 'intake',
      at: onIntake(seatX, seatY),
      rotation: horizontal,
      within: 0.025,
    },
    { piece: 'algae', link: 'arm', at: algaeSeat },
    { piece: 'coral', link: 'arm', at: slot, rotation: horizontal, within: 0.02 },
  ],
  handles: {
    coral: [
      'pickup',
      'floor',
      'hover',
      'transfer',
      'load',
      'carry_coral',
      'L1',
      'L2',
      'L3',
      'L4',
      'start',
    ],
    algae: ['algae_low', 'algae_high', 'carry_algae', 'processor', 'net'],
  },
  poses,
}

// Assembly mass report, Atoll CAD. The CAD groups are weighed in lb and
// their centroids are in inches, +X forward, +Y left, +Z up. Match the
// groups to the same joints as the packed mesh. The leads, fixed hardware
// and allowance for wiring stay in the base remainder.
function group(link: string, pounds: number, x: number, y: number, z: number) {
  return { link, mass: pounds * 0.45359237, center: inches(x, z, -y) }
}
const [cgX, cgY, cgZ] = design.cg
export const atoll: RobotSpec = {
  ...machine,
  balance: balanceFromAssembly(machine, 'load', {
    center: inches(cgX, cgZ, -cgY),
    height: 42 * inch,
    moving: [
      group('stage1', 4.92, -1.13, 0, 24.86),
      group('carriage', 9.78, 2.03, 0.37, 26.52),
      group('arm', 6.57, 8.03, 2.93, 23.19),
      group('arm', 0.65, 11.68, 2.65, 18.75),
      group('arm', 0.65, 3.74, 2.65, 18.75),
      group('jawFront', 0.88, 10.88, -1.77, 18.73),
      group('jawRear', 0.88, 4.54, -1.79, 18.73),
      group('intake', 8.25, 8.62, -1.4, 9.63),
      group('intake', 0.9, 10.42, -0.75, 15.85),
      group('swing', 1.52, 4.92, 0.46, 11.14),
      group('swing', 1.19, 5.34, -0.25, 15.45),
      group('climber', 3.79, -8.47, 0.46, 24.71),
      group('climber', 2.79, -11.37, 0.02, 32),
      group('climber', 0.14, -12.15, 2.23, 33.06),
      group('climber', 0.14, -12.15, -2.23, 33.06),
    ],
  }),
}
