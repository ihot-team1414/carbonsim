// Fixed commands, no scripted piece motion. Keep this usable from Bun and
// replay it through the bench as an ordinary driver recording.
import { mechanismOf, turn } from '../../shared/physics/rigid'
import { compose, identity, multiply } from '../../shared/physics/rigid/math'
import { rate, sequence, type Start } from '../../shared/trial'
import { atoll } from './robots/atoll'
import design from './design.json'

/** A loose pipe 1 m ahead, with yaw in radians and lateral displacement in metres. */
export function coralStart(joints: readonly number[], lateral: number, yaw: number): Start {
  return {
    robot: { x: 0, z: 0, yaw: 0 },
    joints,
    pieces: [
      {
        kind: 'coral',
        position: [1, 2.25 * 0.0254, lateral],
        rotation: multiply(turn([0, 1, 0], yaw), turn([1, 0, 0], Math.PI / 2)),
      },
    ],
  }
}

export function pickupTicks(speed: number) {
  if (!Number.isFinite(speed) || speed <= 0) throw new RangeError('Expected positive pickup speed')
  return Math.round((0.5 * rate) / speed)
}

export function coralPickup(speed = 1, lateral = 0, yaw = 0) {
  const start = coralStart(atoll.poses.pickup, lateral, yaw)
  const { run, hold } = sequence(atoll)
  const intake = { wheels: 'in', program: 'coral' } as const
  // Approximate the spring moving over the tube by opening to the loaded
  // nose angle, then closing once it has passed the roller centre.
  hold(pickupTicks(speed), 'pickup', { ...intake, vx: speed })
  // Leave the intake powered while the nose closes over the pipe.
  // Brake the linked rollers for the last 0.2 s so it settles before folding.
  hold(10, 'pickup', intake)
  hold(32, 'floor', intake)
  hold(24, 'floor')
  hold(50, 'hover')
  hold(50, 'transfer', { wheels: 'run', program: 'transfer' })
  // Let the pipe settle between the stopped jaws before lifting.
  hold(60, 'transfer')
  hold(70, 'hover')
  hold(120, 'carry_coral')
  return { start, run }
}

export function coralTrial(speed = 1, lateral = 0, yaw = 0) {
  const pickup = coralPickup(speed, lateral, yaw)
  const { run, hold } = sequence(atoll, pickup.run)
  hold(140, 'L4')
  hold(30, 'L4', { wheels: 'out', program: 'coral' })
  hold(92, 'L4')
  return { start: pickup.start, run }
}

/** Start a loose ball between the preloaded jaws. The same rollers, springs
 * and contact forces used for a pickup have to keep it there on the way up. */
export function algaeTrial(target: 'net' | 'processor' = 'net', station = false) {
  const robot = station ? algaeStart(target) : { x: 0, z: 0, yaw: 0 }
  const joints = atoll.poses.algae_low
  const seat = atoll.pockets.find((p) => p.piece === 'algae')!
  const rig = mechanismOf(atoll)
  const link = rig.solve(robot, joints)[rig.indexOf(seat.link)]
  const start: Start = {
    robot,
    joints,
    pieces: [{ kind: 'algae', ...compose(link, { position: seat.at, rotation: identity }) }],
  }
  const { run, hold } = sequence(atoll)
  hold(rate / 2, joints)
  // At full speed the swing down to the Processor throws the ball out of a worn grip.
  for (const pose of ['algae_high', 'carry_algae', target])
    hold(1.5 * rate, pose, target === 'processor' ? { pace: 0.6 } : undefined)
  // Lower the hand clear of the lip before creeping sideways. The bumper
  // stops the approach. The ball is still held as it enters the mouth.
  if (station && target === 'processor') {
    hold(80, target, { vz: -0.5 })
    hold(24, target)
  }
  const release = [...atoll.poses[target]]
  // On the high shot the sprung jaws close behind the ball.
  if (target === 'net') release[4] = 0
  hold(40, release, { wheels: 'out', program: 'algae' })
  // Allow time for rebounds and for a rolling ball to reach the sensor.
  const coast = target === 'net' ? 5 : 4
  hold(station ? coast * rate : rate, release)
  return { start, run }
}

/** The arm faces -Z. Align the hand plane to the station centreline. */
export function algaeStart(target: 'net' | 'processor') {
  return { x: -design.arm.plane_x * 0.0254, z: (target === 'net' ? 31 : 30) * 0.0254, yaw: 0 }
}

/** Drive the spinning jaws onto the Algae, let it spread them, give the treads
 * time to draw it in and back away. The jaw angles are commanded approximations
 * of spring travel, in degrees here. Timed on a 120 Hz clock, without any
 * measurement of the ball. */
export function reefPickup(level: 'low' | 'high') {
  const inch = 0.0254,
    degree = Math.PI / 180
  const high = level === 'high'
  const [radius, height] = design.reef.algae_centre[level]
  const approach = [...atoll.poses['algae_' + level]]
  approach[4] = 27 * degree
  const start: Start = {
    robot: { x: -design.arm.plane_x * inch, z: atoll.half + 5 * inch, yaw: 0 },
    joints: approach,
    // Allow the actual diameter to settle on the branch pair. Starting at
    // the drawing centre can put both pins inside an oversized specimen.
    pieces: [
      {
        kind: 'algae',
        position: [0, height * inch + 0.05, (radius - design.reef.face_from_centre) * inch],
        rotation: identity,
      },
    ],
  }
  const { hold, run } = sequence(atoll)
  // More tread speed than this throws the ball back onto its branches.
  const intake = { wheels: 'in', program: 'algae', output: 0.65 } as const
  const driveIn = { ...intake, vz: -0.6 }
  hold(36, approach)
  // The modules first turn sideways, which takes about a tenth of a second.
  hold(high ? 38 : 40, approach, driveIn)
  // The jaws must yield while the robot still moves. Waiting until the bumpers
  // stop crushes the ball against the pins.
  const open = [...approach]
  const loaded = 42 * degree
  const spread = high ? 24 : 20
  for (let i = 1; i <= spread; i++) {
    open[4] = approach[4] + ((loaded - approach[4]) * i) / spread
    hold(1, open, driveIn)
  }
  hold(4, open, driveIn)
  hold(20, open, intake)
  hold(100, open, { ...intake, vz: 0.2 })
  hold(42, open, { vz: 0.2 })
  const carry = [...atoll.poses.carry_algae]
  carry[4] = loaded
  hold(160, carry)
  return { start, run }
}
