// Matches recorded before version 2 moved Carbon's arm on every robot. Take the
// progress of that motion and play it through the robot that is drawn, turned
// around where it scores over its back. Live matches run each robot's own joints
// and never come here.
import { MathUtils } from 'three'
import type { RobotSpec } from '../../../../shared/robot'
import { folded, type Piece, type Pose } from '../../kinematics'
import type { Task } from '../../team/alignment'

type Bot = { q: Pose; task: Task; mode: Piece; held: Piece | null }

const rest = folded()
/** Where those matches drove Carbon's arm for each task, in degrees. */
const ends: Record<string, Pose> = {
  'high:cone': [82.656, -54.215, -56.441, 0, 0],
  'mid:cone': [107.709, -95.03, -46.678, 0, 0],
  'hybrid:cone': [109.5, -139.425, -34.075, 0, 0],
  'shelf:cone': [78.231, -54.9, -113.332, 0, 0],
  'ground:cone': [73.754, -121.74, -42.014, 0, 0],
  'single:cone': [83.506, -155.346, 106.839, 0, 0],
  'high:cube': [78.665, -82.798, 30.133, 0, 0],
  'mid:cube': [95.447, -121.221, 51.774, 0, 0],
  'hybrid:cube': [91.753, -151.006, 57.253, 0, 0],
  'shelf:cube': [96.141, -97.281, 1.14, 0, 0],
  'ground:cube': [58.932, -147.9, 88.968, 0, 0],
}
const carbonPose = (task: Task, piece: Piece) =>
  ends[`${task}:${piece}`] ?? ends[`${task}:cone`] ?? rest
const apart = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** The named pose for a task, or the closest thing this robot can do. */
export function poseName(spec: RobotSpec, task: Task, piece: Piece, held: boolean) {
  const has = (name: string) => (spec.poses[name] ? name : undefined)
  if (task === 'stow') return (held && has(`stow:${piece}`)) || 'stow'
  return (
    has(`${task}:${piece}`) ??
    // A robot that cannot use the chute waits for the piece at shelf height.
    (task === 'single' ? has(`shelf:${piece}`) : undefined) ??
    has(`${task}:${piece === 'cone' ? 'cube' : 'cone'}`) ??
    'stow'
  )
}

export class ArmPose {
  private name = ''
  private from: readonly number[] = []
  private start: Pose = rest
  private end: Pose = rest
  private last?: Pose
  private time = -Infinity
  /** Progress into the current pose, for anything that should move with it. */
  progress = 1
  private turned = 0
  private back = 0
  private fromTurned = 0
  private fromBack = 0
  shown: readonly number[] = []

  update(spec: RobotSpec, b: Bot, time: number) {
    const piece = b.held ?? b.mode
    const name = poseName(spec, b.task, piece, !!b.held)
    const jumped =
      time < this.time || time > this.time + 0.6 || this.from.length !== spec.poses.stow.length
    if (jumped || name !== this.name) {
      // After a seek there is no history, so assume it came from stowed.
      this.from = jumped ? spec.poses.stow : this.shown
      this.start = jumped ? rest : (this.last ?? rest)
      this.end = carbonPose(b.task, piece)
      this.name = name
      this.fromTurned = jumped ? 0 : this.turned
      this.fromBack = jumped ? 0 : this.back
    }
    this.time = time
    this.last = b.q
    const span = apart(this.start, this.end)
    // Carbon may already be there, as when only the piece changed.
    this.progress = span < 2 ? 1 : MathUtils.clamp(1 - apart(b.q, this.end) / span, 0, 1)
    const to = spec.poses[name]
    this.shown = to.map((v, i) => MathUtils.lerp(this.from[i], v, this.progress))
    // Robots that work over the back bumper turn around on the way, and ones
    // without a wrist stop short. The match itself knows neither yet.
    const lead = MathUtils.smoothstep(this.progress, 0, 0.75)
    this.turned = MathUtils.lerp(this.fromTurned, spec.rear?.includes(name) ? Math.PI : 0, lead)
    const stop = b.task === 'ground' ? 0 : (spec.standoff?.[name] ?? 0)
    this.back = MathUtils.lerp(this.fromBack, stop, lead)
    return { name, q: this.shown, turned: this.turned, back: this.back }
  }
}
