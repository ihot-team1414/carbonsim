import type { RobotSpec } from '../../shared/robot'
import type { Experiment } from '../../shared/trial'
import { estimatedTolerances } from '../../shared/physics/rigid/tolerances'
import { atoll } from '../2025/robots/atoll'
import { flexibleAtoll } from '../2025/robots/atollFlex'
import { fieldOf, type FieldChoice } from './fields'
import type { Piece } from './pieces'
import type { Sample } from './setup'
import { specimenProfile } from './specimens'

/** Browser, saved setup and headless replay all build the same experiment.
 * A recording without a sample keeps its original solver settings. */
export function experiment(
  place: FieldChoice,
  robot: RobotSpec,
  pieces: readonly Piece[],
  sample?: Sample,
): Experiment {
  const trial: Experiment = {
    place: fieldOf(place),
    robot,
    pieces: Object.fromEntries(pieces.map(({ id, spec }) => [id, spec])),
  }
  if (!sample) return trial
  // Apply CAD mount estimates only to the built-in robot. A revision owns its own flex.
  if (robot === atoll) trial.robot = flexibleAtoll
  trial.reactions = trial.sweptBalls = true
  trial.sweptTreads = sample.sweptTreads
  trial.physicsRate = sample.physicsRate
  const { mode, seed } = sample
  if (mode !== 'nominal') {
    const profiles = Object.fromEntries(
      pieces.flatMap((piece) => {
        const profile = specimenProfile(piece, mode)
        return profile ? [[piece.id, profile] as const] : []
      }),
    )
    trial.variation = { seed, profiles }
    trial.tolerances = estimatedTolerances(seed)
    if (sample.shaftOrder) {
      const slots = new Map(sample.shaftOrder.map((id, i) => [id, i]))
      const added = robot.rollers
        .map((r) => r.id)
        .filter((id) => !slots.has(id))
        .sort()
      for (const id of added) slots.set(id, slots.size)
      trial.robot = {
        ...trial.robot,
        rollers: trial.robot.rollers.map((r) => ({ ...r, driftSlot: slots.get(r.id)! })),
      }
    }
  }
  return trial
}
