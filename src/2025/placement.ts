import { add } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import { rate, sequence, type Start, type Run } from '../../shared/trial'
import design from './design.json'
import { reefBranch, type BranchLevel } from './reef'
import { atoll } from './robots/atoll'
import { coralPickup } from './trial'

/** Floor pickup, handoff, strafe to the Reef, place, and drive clear.
 * Offset is the extra travel commanded along the face in metres.
 * All offsets start with the same pickup and handoff. */
export function placementTrial(level: BranchLevel = 'L4', offset = 0) {
  return placeAfterPickup(atoll, coralPickup(), level, offset)
}

/** The feed and retreat are ordinary 120 Hz driver commands. Neither
 * the branch contact nor the position of the pipe triggers the release. */
export function placeAfterPickup(
  robot: RobotSpec,
  { start: pickup, run: prefix }: { start: Start; run: Run },
  level: BranchLevel,
  offset = 0,
) {
  // The first drive in coralPickup covers 0.5 m. In the scoring pose the
  // slot sits at plane_x, with the left side of the chassis on the wall.
  const x = reefBranch(level).tip[0] - design.arm.plane_x * 0.0254 - 0.5
  const z = robot.half + 0.75
  const start: Start = {
    ...pickup,
    robot: { x, z, yaw: 0 },
    pieces: pickup.pieces.map((p) => ({ ...p, position: add(p.position, [x, 0, z]) })),
  }

  const { hold, run } = sequence(robot, prefix)
  // Raise in open space, ease the bumper up to the wall, then let the
  // drivetrain settle before feeding the pipe. Turning the wheels across costs
  // a few centimetres, so creep for longer than the gap alone would take.
  const approach = 90
  hold(approach, level, { vx: (offset * rate) / approach, vz: -0.9 })
  hold(66, level, { vz: -0.3 })
  hold(24, level)
  // Keep rolling into the retreat so the braked treads don't pull
  // the rim back off the branch. The elevator still has to move under load.
  const feed = { wheels: 'out', program: 'coral', output: 2 / 3 } as const
  const retreat = { vz: 0.8 }
  // The lower branches climb 35° toward the driver. Start backing out
  // before the rim reaches the upright and raise the jaws 30 mm. Keep
  // feeding for 300 ms as the bumper clears. L4 has a vertical tip.
  const angled = level !== 'L4'
  const feedTicks = angled ? 15 : 30
  const overlapTicks = angled ? 36 : 18
  const clear = [...robot.poses[level]]
  if (angled) clear[0] += 0.03
  hold(feedTicks, level, feed)
  hold(overlapTicks, clear, { ...feed, ...retreat })
  hold(80 - overlapTicks, clear, retreat)
  // Keep watching the loose pipe after backing clear. On a slanted
  // branch the pipe can rock and settle for several seconds.
  hold(4 * rate, 'carry_coral')
  return { start, run }
}
