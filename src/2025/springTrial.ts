import { sequence } from '../../shared/trial'
import { atollSpring } from './robots/atollSpring'
import { coralStart, pickupTicks } from './trial'
import { placeAfterPickup } from './placement'
import type { BranchLevel } from './reef'

/** Fixed driver inputs. The nose has no position command. Its spring
 * presses the pipe through the mouth and the folded intake can still
 * foul the pipe if the carriage comes down too soon. */
export function springTrial(level: BranchLevel = 'L4', speed = 0.9, lateral = 0, yaw = 0) {
  const { poses } = atollSpring
  const start = coralStart(poses.pickup, lateral, yaw)
  const { run, hold } = sequence(atollSpring)
  const pickup = { wheels: 'in', program: 'coral', output: 0.5 } as const
  hold(pickupTicks(speed), 'pickup', { ...pickup, vx: speed })
  hold(42, 'floor', pickup)
  hold(24, 'floor')
  const foldStep = run.length
  hold(50, 'hover')
  hold(50, 'transfer', { wheels: 'run', program: 'transfer' })
  hold(60, 'transfer')
  hold(70, 'hover')
  // Stay at the 6 in hover height until the projecting end of the pipe
  // has swung clear of the folded intake. Then lower to the travel pose.
  const turn = [...poses.carry_coral]
  turn[0] = poses.hover[0]
  hold(90, turn, { pace: 0.7 })
  hold(50, 'carry_coral')
  return { ...placeAfterPickup(atollSpring, { start, run }, level), foldStep }
}
