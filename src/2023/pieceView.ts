// What a screen needs to draw the field, at any time, from a solved run, a bare plan
// or a field somebody is driving on. Everything is where the engine had it.
import type { Pose, TrackedRobot } from '../../shared/physics/rigid'
import type { Plan } from './motion'
import { grip, type Piece } from './kinematics'
import { tiltsAt, type Tape } from './pieceField'

/** One piece as the engine had it. `by` is set while the wheels have it. */
export type PiecePose = {
  id: number
  piece: Piece
  at: Pose['position']
  turn: Pose['rotation']
  by?: number
}
export type FieldView = {
  pieces: PiecePose[]
  /** Carbon first: chassis, joints in radians, and the pose of every link. */
  robots: Pick<TrackedRobot, 'chassis' | 'joints' | 'links'>[]
  /** How far the charge stations lean, blue first, radians. */
  tilts: number[]
}

export function viewAt(tape: Tape, time: number): FieldView {
  const { pieces, robots } = tape.track.sample(time)
  return {
    robots: robots.slice(0, tape.seats),
    tilts: tiltsAt(tape, time),
    pieces: pieces.map(({ id, kind, position, rotation, holder }) => ({
      id,
      piece: kind as Piece,
      at: position,
      turn: rotation,
      by: holder === 0 ? 0 : undefined,
    })),
  }
}

/** The field during a command. */
export function fieldView(plan: Plan, t: number): FieldView {
  const { tape, time } = plan.recorded(t)
  const view = viewAt(tape, time)
  const { incoming, feedStart } = plan
  // A bare plan has its cube fly outside its practice field, until it lies still.
  if (
    !plan.pieces &&
    incoming &&
    t >= feedStart &&
    t < Math.min(feedStart + incoming.duration, plan.grab)
  ) {
    const { cargo, rotation } = incoming.at(t - feedStart)
    const at: Pose['position'] = [cargo[0], cargo[1] + grip('cube'), cargo[2]]
    view.pieces.push({ id: -1, piece: 'cube', at, turn: rotation })
  }
  return view
}
