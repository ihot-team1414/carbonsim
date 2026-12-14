import { fixedSteps } from '../sim/time'
import { defaultDrive, defaultLimits, integrate, limitedTwist, type Twist } from './drive'
import { FieldContacts, type Field } from './field'
import { resolveContacts, type Body, type Hit } from './bumpers'

// A field owns geometry, never the robot state. Integrate all commands
// before resolving pairs, so an impact cannot become a motor command.
export class DriveWorld {
  private readonly walls: FieldContacts
  constructor(
    field: Field,
    private limits = defaultLimits,
    private drive = defaultDrive,
  ) {
    this.walls = new FieldContacts(field)
  }
  step(
    bodies: Body[],
    requests: readonly Twist[],
    seconds: number,
    impact?: (i: number, j: number, hit: Hit) => void,
  ) {
    if (bodies.length !== requests.length) throw new Error('Expected one drive command per robot')
    fixedSteps(seconds, (dt) => {
      const prior = bodies.map((b) => ({ ...b }))
      const { maxSpeed, maxOmega } = this.limits
      bodies.forEach((b, i) => {
        const { vx, vz, omega } = requests[i]
        const scale = maxSpeed / Math.max(maxSpeed, Math.hypot(vx, vz))
        const cmd = {
          vx: vx * scale,
          vz: vz * scale,
          omega: Math.max(-maxOmega, Math.min(omega, maxOmega)),
        }
        const next = limitedTwist(b, cmd, dt, b.mass, this.limits, this.drive)
        integrate(b, b, next, dt)
      })
      resolveContacts(bodies, (b, i) => this.walls.constrain(b, prior[i]), impact)
    })
  }
}
