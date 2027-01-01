import { Track, type TrackedPiece, type TrackedRobot } from '../physics/rigid'
import { blend, mix } from '../physics/rigid/math'
import { pressureFrame, type PressureFrame } from '../physics/rigid/pressure'
import {
  checkSeason,
  type GameMatch,
  type Input,
  type MatchOptions,
  type Score,
  type Season,
} from './season'

export type GameFrame = {
  time: number
  remaining: number
  score: Score
  robots: TrackedRobot[]
  pieces: TrackedPiece[]
}

/** Record actual outcomes, including a season's scoring decisions. Seeking only
 * samples the recording. It never changes the referee, pilots or current input. */
export class MatchSession {
  readonly match: GameMatch
  readonly dt: number
  /** Regular replay interval in physics ticks. A pause can add a sample. */
  readonly recordEvery: number
  private readonly track = new Track()
  private pressure?: PressureFrame
  private pending?: PressureFrame[]
  private readonly history: { time: number; score: Score }[] = []
  private readonly lastTick: number
  private tick = 0

  constructor(
    readonly season: Season,
    readonly options: MatchOptions,
  ) {
    const issues = checkSeason(season)
    if (issues.length) throw new Error(issues.join('\n'))
    this.match = season.create(options)
    const {
      sides,
      simulation: { world },
    } = this.match
    this.dt = world.dt
    this.recordEvery = Math.max(1, Math.round(1 / (30 * this.dt)))
    this.lastTick = Math.round(season.duration / this.dt)
    try {
      if (
        sides[0] !== 'blue' ||
        sides.length !== world.robots.length ||
        sides.some((side) => side !== 'blue' && side !== 'red')
      )
        throw new Error('Expected a blue driver and one alliance per seat')
      if (
        this.dt !== 1 / (season.field.rate ?? 120) ||
        world.time !== 0 ||
        Math.abs(this.dt * this.lastTick - season.duration) > 1e-8
      )
        throw new Error('Match must span whole physics ticks starting at zero')
      this.record()
    } catch (err) {
      this.dispose()
      throw err
    }
  }
  get time() {
    return this.match.simulation.world.time
  }
  get done() {
    return this.tick === this.lastTick
  }
  private record() {
    this.track.record(this.match.simulation.world, this.pending)
    if (this.pending) this.pending.length = 0
    this.history.push({ time: this.time, score: structuredClone(this.match.score()) })
  }

  /** One pose selection is an edge, even when the viewer requests many ticks. */
  advance(steps: number, input: Input) {
    if (!Number.isSafeInteger(steps) || steps < 0)
      throw new RangeError('Expected a whole number of steps')
    if (![input.vx, input.vz, input.omega].every(Number.isFinite))
      throw new RangeError('Driver velocities must be finite')
    if (input.pose !== undefined && !Object.hasOwn(this.season.robot.poses, input.pose))
      throw new Error('Unknown driver pose ' + input.pose)
    const held = input.pose === undefined ? input : { ...input, pose: undefined }
    for (let i = 0; i < steps && !this.done; i++) {
      this.match.step(i ? held : input)
      this.tick++
      if (this.time !== this.tick * this.dt)
        throw new Error('A season step must advance exactly one physics tick')
      const { world } = this.match.simulation
      if (world.spec.reactions) {
        // A tread can load and release in less than one 30 Hz pose interval.
        // Share this tick's reading with live frames and the next recording.
        this.pressure = pressureFrame(world)
        this.pending ??= []
        this.pending.push(this.pressure)
      }
      if (this.tick % this.recordEvery === 0 || this.done) this.record()
    }
  }

  private scoreAt(time: number) {
    let lo = 0,
      hi = this.history.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (this.history[mid].time <= time) lo = mid
      else hi = mid - 1
    }
    const a = this.history[lo],
      b = this.history[lo + 1]
    const score = structuredClone(a.score)
    // Do not interpolate discrete changes like points or ownership. Moving
    // platforms use the same interpolation as the robot standing on them.
    if (score.fixtures && b?.score.fixtures && a.time < time) {
      const u = (time - a.time) / (b.time - a.time)
      for (const [id, start] of Object.entries(score.fixtures)) {
        const end = b.score.fixtures[id]
        if (!end) continue
        start.position = mix(start.position, end.position, u)
        start.rotation = blend(start.rotation, end.rotation, u)
      }
    }
    return score
  }
  frame(at = this.time): GameFrame {
    if (!Number.isFinite(at)) throw new RangeError('Expected a finite replay time')
    const time = Math.min(this.time, Math.max(0, at))
    const remaining = Math.max(
      0,
      this.season.duration - (this.season.assessmentSeconds ?? 0) - time,
    )
    if (time === this.time && time > 0) {
      return {
        time,
        remaining,
        score: structuredClone(this.match.score()),
        ...this.track.live(this.match.simulation.world, this.pressure),
      }
    }
    // A pause can happen between regular samples. Close that short interval
    // once, so the slider reaches the exact point where play was paused.
    if (time > this.track.end) this.record()
    return { time, remaining, score: this.scoreAt(time), ...this.track.sample(time) }
  }
  dispose() {
    this.match.dispose()
  }
}
