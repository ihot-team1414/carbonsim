import { mounted, solveLinks, type RobotSpec } from '../robot'
import { makePrototype } from '../robot/prototype'
import { sequence, type Start } from './index'

/** A loose piece on level carpet. The approach, lift and ejection use ordinary
 * driver commands, with no contact override or assumption of success. */
export function prototypeTrial(robot: RobotSpec = makePrototype(), lateral = 0) {
  const { floor } = robot.poses
  const seat = robot.pockets[0]
  if (!seat || !floor) throw new RangeError('Pickup needs a floor pose and a pocket')
  if (!Number.isFinite(lateral)) throw new RangeError('Lateral offset must be finite')
  const { x, y } = mounted(solveLinks(robot, floor), seat).position
  const start: Start = {
    robot: { x: 0, z: 0, yaw: 0 },
    joints: [...floor],
    pieces: [{ kind: seat.piece, position: [x + 0.45, y, lateral], rotation: [0, 0, 0, 1] }],
  }
  const { run, hold } = sequence(robot)
  const intake = { wheels: 'in', program: seat.piece } as const
  hold(90, 'floor', { ...intake, vx: 0.6 })
  hold(45, 'floor', intake)
  hold(90, 'carry')
  hold(170, 'shoot')
  hold(48, 'shoot', { wheels: 'out', program: seat.piece })
  hold(96, 'shoot')
  return { start, run }
}
