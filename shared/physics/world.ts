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
import {
  ContactPatches,
  resolveContacts,
  type Body,
  type Hit,
  type Rebound,
  type ContactMaterial,
} from './bumpers'

// A field owns geometry, never the robot state. Integrate all commands
// before resolving pairs, so an impact cannot become a motor command.
export class DriveWorld {
  private profiles = new WeakMap<Body, { limits: DriveLimits; drive: SwerveDrive }>()
  setDrive(body: Body, profile: { limits: DriveLimits; drive: SwerveDrive }) {
    this.profiles.set(body, profile)
  }
  private readonly walls: FieldContacts
  private readonly patches?: ContactPatches<Body>
  constructor(
    field: Field,
    private limits = defaultLimits,
    private drive = defaultDrive,
    private response?: {
      rebound: Rebound
      material?: ContactMaterial
      wallHit?: (i: number, speedChange: number) => void
      wallScrape?: (i: number, slip: number, speedChange: number) => void
      grade?: (b: Body) => { ax: number; az: number } | undefined
      /** True when nothing fixed lies within `radius` along either axis. */
      clear?: (x: number, z: number, radius: number) => boolean
    },
  ) {
    if (response?.material) this.patches = new ContactPatches(response.material)
    this.walls = new FieldContacts(
      field,
      response?.clear,
      undefined,
      response?.rebound,
      response?.material,
    )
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
        // Account for gravity before asking the velocity controller for
        // wheel force. Holding on an incline consumes traction and current.
        const grade = this.response?.grade?.(b)
        const coast = grade
          ? { vx: b.vx + dt * grade.ax, vz: b.vz + dt * grade.az, omega: b.omega }
          : b
        const { twist, motors } = driveDemand(
          coast,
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
      const wallHit = this.response?.wallHit
      const scrape = this.response?.wallScrape
      resolveContacts(
        bodies,
        (b, i) => {
          this.walls.constrain(
            b,
            prior[i],
            false,
            true,
            wallHit ? (dv) => wallHit(i, dv) : undefined,
            scrape ? (slip, dv) => scrape(i, slip, dv) : undefined,
          )
        },
        impact,
        undefined,
        this.response?.rebound,
        this.patches,
      )
    })
  }
}
