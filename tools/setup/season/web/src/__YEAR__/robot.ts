import { stop, type Body, type Twist } from '../../shared/physics'
import { robot as size } from './drivetrain'
import { isInside, type Alliance, type Goal } from './field'
import { relative, type Piece, type Pieces } from './pieces'

/** Field velocities in m/s and rad/s, plus the buttons. Add your mechanisms here. */
export type Command = Twist & { release?: boolean }

export class Robot {
  readonly body: Body
  readonly intake = new Intake()
  command: Command = stop
  constructor(
    readonly name: string,
    readonly side: Alliance,
    [x, z, yaw]: [number, number, number],
    /** Share of the design's speed and acceleration. */
    readonly pace: number,
  ) {
    this.body = { ...stop, x, z, yaw, mass: size.mass, half: size.half }
  }
}

// PLACEHOLDER mechanism, so there is something to drive on day one. It takes any
// piece that touches the front bumper, carries one, and lets go on command. Replace
// it with your intake and scoring mechanism: joints, motion limits and real contact.
const mouth = 0.9, // share of the front bumper that can take a piece
  touch = 0.03, // m between the bumper and a piece that still counts as contact
  reach = 0.15, // m from the front bumper to a goal that counts as against it
  rest = 0.8 // s after a release before it takes another piece

class Intake {
  held?: Piece
  private wait = 0

  step(dt: number, { name, side, body, command }: Robot, pieces: Pieces, goals: Goal[]) {
    const ahead = (distance: number) => ({
      x: body.x + distance * Math.cos(body.yaw),
      z: body.z + distance * Math.sin(body.yaw),
    })
    this.wait -= dt
    if (!this.held && this.wait <= 0) {
      this.held = pieces.list.find((p) => {
        const at = relative(body, p)
        const touching = at.ahead > 0 && at.ahead < body.half + p.radius + touch
        return p.state === 'floor' && touching && Math.abs(at.side) < mouth * body.half
      })
      if (this.held) this.held.state = 'held'
    }
    const { held } = this
    if (!held) return
    Object.assign(held, ahead(body.half - held.radius))
    held.y = size.bumper[1] + held.radius
    held.yaw = body.yaw + Math.PI / 2
    if (!command.release) return
    const goal = goals.find(
      (g) =>
        g.side === side && held.kind.name in g.points && isInside(g.box, ahead(body.half), reach),
    )
    pieces.toss(held, name, ahead(body.half + 0.5), goal)
    this.held = undefined
    this.wait = rest
  }
}
