import { fixedSteps } from '../sim/time'
import {
  defaultDrive,
  defaultLimits,
  integrate,
  driveDemand,
  type Twist,
  type DriveLimits,
  type SwerveDrive,
} from './drive'
import { FieldContacts, type Field } from './field'
import { resolveContacts, type Body, type Hit } from './bumpers'

// A field owns geometry, never the robot state. Integrate all commands
// before resolving pairs, so an impact cannot become a motor command.
export class DriveWorld {
  private profiles = new WeakMap<Body, { limits: DriveLimits; drive: SwerveDrive }>()
  setDrive(body: Body, profile: { limits: DriveLimits; drive: SwerveDrive }) {
    this.profiles.set(body, profile)
  }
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
    effort?: (index: number, wheels: ReturnType<typeof driveDemand>['motors']) => void,
  ) {
    if (bodies.length !== requests.length) throw new Error('Expected one drive command per robot')
    fixedSteps(seconds, (dt) => {
      const prior = bodies.map((b) => ({ ...b }))
      bodies.forEach((b, i) => {
        const profile = this.profiles.get(b)
        const limits = profile?.limits ?? this.limits
        const { maxSpeed, maxOmega } = limits
        const { vx, vz, omega } = requests[i]
        const scale = maxSpeed / Math.max(maxSpeed, Math.hypot(vx, vz))
        const cmd = {
          vx: vx * scale,
          vz: vz * scale,
          omega: Math.max(-maxOmega, Math.min(omega, maxOmega)),
        }
        const { twist, motors } = driveDemand(
          b,
          cmd,
          b.yaw,
          dt,
          b.mass,
          Math.min(limits.acceleration, limits.maxForce / b.mass),
          limits.angularAcceleration,
          profile?.drive ?? this.drive,
        )
        effort?.(i, motors)
        integrate(b, b, twist, dt)
      })
      resolveContacts(bodies, (b, i) => this.walls.constrain(b, prior[i]), impact)
    })
  }
}
