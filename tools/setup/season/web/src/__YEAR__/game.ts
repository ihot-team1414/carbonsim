// One match. It runs in Bun or in the page, in fixed steps, and the same seed
// always gives the same match.
import { DriveWorld } from '../../shared/physics'
import { DelayedCenters, draw, nextSeed, STEP_SECONDS as dt } from '../../shared/sim'
import { limits, paced } from './drivetrain'
import { field as official, other, solids, type Alliance, type Field } from './field'
import { Pieces } from './pieces'
import { Pilot } from './pilot'
import { Robot, type Command } from './robot'

const planEvery = 9 // steps between autopilot decisions

export type GameOptions = {
  seed?: number
  /** Alliance of robot 1414. */
  side?: Alliance
  /** False leaves 1414 alone on the field. */
  traffic?: boolean
  /** `manual` drives 1414 from the command given to `step`. */
  mode?: 'auto' | 'manual'
  /** Another field, for tests. */
  field?: Field
}
export type Score = { time: number; side: Alliance; points: number; piece: string; by: string }

export class Game__YEAR__ {
  readonly seed: number
  readonly side: Alliance
  readonly traffic: boolean
  readonly field: Field
  mode: 'auto' | 'manual'
  time = 0
  /** Robot 0 is 1414. Partners come next, then the other alliance. */
  readonly robots: Robot[]
  readonly pieces: Pieces
  readonly pilots: Pilot[]
  readonly scores: Score[] = []
  private readonly world: DriveWorld
  private readonly camera = new DelayedCenters()
  private ticks = 0
  private accrued = 0
  private draws = 0

  constructor(private readonly options: GameOptions = {}) {
    this.seed = options.seed ?? 1414
    this.side = options.side ?? 'blue'
    this.traffic = options.traffic ?? true
    this.mode = options.mode ?? 'auto'
    const field = (this.field = options.field ?? official)
    const random = () => draw(this.seed, this.draws++)
    this.pieces = new Pieces(field, random)
    const crew = [this.side, other(this.side)].flatMap((side) =>
      field.starts[side].map((start, i) => {
        const name = side !== this.side ? 'R' + (i + 1) : i ? 'P' + i : '1414'
        return new Robot(name, side, start, name === '1414' ? 1 : 0.6 + 0.2 * random())
      }),
    )
    if (crew[0]?.name !== '1414') throw new Error(`field.json needs a ${this.side} start`)
    this.robots = this.traffic ? crew : crew.slice(0, 1)
    this.pilots = this.robots.map((r) => new Pilot(field, r.side, random))
    this.world = new DriveWorld(
      { bounds: [0, field.length, 0, field.width], obstacles: solids(field).map((s) => s.box) },
      limits,
    )
    for (const r of this.robots) this.world.setDrive(r.body, paced(r.pace))
  }
  nextMatch() {
    return new Game__YEAR__({ ...this.options, mode: this.mode, seed: nextSeed(this.seed || 1) })
  }

  get phase() {
    const { auto, teleop } = this.field.match
    return this.time < auto ? 'auto' : this.time < auto + teleop ? 'teleop' : 'done'
  }
  /** Seconds left in the current period. */
  get remaining() {
    const { auto, teleop } = this.field.match
    return Math.max(0, this.phase === 'auto' ? auto - this.time : auto + teleop - this.time)
  }
  score(side: Alliance) {
    return this.scores.reduce((n, s) => n + (s.side === side ? s.points : 0), 0)
  }

  step(seconds: number, driver?: Command) {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    this.accrued += seconds
    while (this.accrued + 1e-10 >= dt && this.phase !== 'done') {
      this.accrued -= dt
      this.tick(driver)
    }
  }
  private tick(driver?: Command) {
    const { robots, pieces, field } = this
    this.look()
    if (this.ticks % planEvery === 0) this.plan()
    if (this.mode === 'manual') robots[0].command = driver ?? { vx: 0, vz: 0, omega: 0 }
    const bodies = robots.map((r) => r.body)
    this.world.step(
      bodies,
      robots.map((r) => r.command),
      dt,
    )
    for (const r of robots) r.intake.step(dt, r, pieces, field.goals)
    this.time = ++this.ticks * dt
    for (const { kind, toss } of pieces.step(dt, bodies)) {
      const { side, points } = toss!.goal!
      const { name } = kind
      this.scores.push({
        time: this.time,
        side,
        points: points[name],
        piece: name,
        by: toss!.by,
      })
    }
  }
  // An overhead camera sees robots and loose pieces. Its pictures arrive late.
  private look() {
    const loose = this.pieces.list.map((p) => (p.state === 'floor' ? p : undefined))
    this.camera.record(this.time, [...this.robots.map((r) => r.body), ...loose])
  }
  private plan() {
    const seen = this.camera.snapshot(this.time)?.centers
    if (!seen) return
    const bodies = seen.slice(0, this.robots.length)
    const pieces = this.pieces.list.flatMap(({ id, kind, radius }) => {
      const at = seen[bodies.length + id]
      return at ? [{ ...at, name: kind.name, radius }] : []
    })
    this.robots.forEach((r, i) => {
      if (i === 0 && this.mode === 'manual') return
      const robots = bodies.flatMap((p, j) => (p && j !== i ? [p] : []))
      const held = r.intake.held?.kind.name
      const view = { time: this.time, me: r.body, held, robots, pieces }
      r.command = this.pilots[i].decide(view, planEvery * dt)
    })
  }
}
