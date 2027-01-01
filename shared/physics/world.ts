import { fixedSteps } from '../sim/time'
import {
  defaultDrive,
  defaultLimits,
  integrate,
  stop,
  driveDemand,
  type Twist,
  type Shove,
  type DriveProfile,
} from './drive'
import { FieldContacts, type FieldOptions } from './field'
import {
  bumperContacts,
  ContactPatches,
  lostEnergy,
  type Body,
  type PlanarPair,
  type Hit,
  type Rebound,
  type ContactMaterial,
} from './bumpers'

// A field owns geometry, never the robot state. Integrate all commands
// before resolving pairs, so an impact cannot become a motor command.
export class DriveWorld {
  private profiles = new WeakMap<Body, DriveProfile>()
  /** Profiles follow chassis identity across lineup changes. Omit to restore the world defaults. */
  setDrive(body: Body, profile?: DriveProfile) {
    if (profile) this.profiles.set(body, profile)
    else this.profiles.delete(body)
  }
  /** Reuse the same field faces for contact projected through a mechanism. */
  readonly walls: FieldContacts
  private readonly patches?: ContactPatches<Body>
  constructor(
    field: FieldOptions,
    private limits = defaultLimits,
    private drive = defaultDrive,
    private response?: {
      rebound?: Rebound
      material?: ContactMaterial
      wallHit?: (i: number, speedChange: number) => void
      wallScrape?: (i: number, slip: number, speedChange: number) => void
      grade?: (b: Body) => { ax: number; az: number } | undefined
      /** Supply the seat when grade depends on a robot's individual hardware.
       * Keep grade(b) unary, since a season can bind other optional arguments. */
      gradeAt?: (b: Body, index: number) => { ax: number; az: number } | undefined
      /** Kinetic energy removed by wall and bumper impulses, joules. */
      onLoss?: (index: number, joules: number) => void
      /** Fraction of drive effort available at the current wheel loads. */
      traction?: (index: number) => number
      /** Free velocity change, before wall and bumper impulses, per substep. */
      velocityStep?: (index: number, dvx: number, dvz: number, domega: number) => void
      /** A suspended chassis. Something else moves it and resolves its contacts. */
      hung?: (index: number) => boolean
      /** True only if the entire swept square (x ± radius, z ± radius) is clear of field faces. */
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
    // The first body's incoming velocity lets wheel support recover the
    // tangential impulse as well as the reported normal impulse.
    impact?: (i: number, j: number, hit: Hit, vx: number, vz: number) => void,
    effort?: (index: number, wheels: ReturnType<typeof driveDemand>['motors']) => void,
    repairs?: (Shove | undefined)[],
    planar?: PlanarPair,
  ) {
    if (bodies.length !== requests.length) throw new Error('Expected one drive command per robot')
    const { math } = this.walls
    const bumpers = planar ? bumperContacts(math, planar) : this.walls.bumpers
    fixedSteps(seconds, (dt) => {
      const prior = bodies.map((b) => ({ ...b }))
      const hung = this.response?.hung
      bodies.forEach((b, i) => {
        if (hung?.(i)) return
        const profile = this.profiles.get(b)
        const limits = profile?.limits ?? this.limits
        const { maxSpeed, maxOmega } = limits
        const { vx, vz, omega } = requests[i]
        const speed = math.hypot(vx, vz)
        const scale = speed > maxSpeed ? maxSpeed / speed : 1
        const cmd = {
          vx: vx * scale,
          vz: vz * scale,
          omega: Math.max(-maxOmega, Math.min(omega, maxOmega)),
        }
        // Account for gravity before asking the velocity controller for
        // wheel force. Holding on an incline consumes traction and current.
        const grade = this.response?.gradeAt
          ? this.response.gradeAt(b, i)
          : this.response?.grade?.(b)
        const coast = grade
          ? { vx: b.vx + dt * grade.ax, vz: b.vz + dt * grade.az, omega: b.omega }
          : b
        const traction = this.response?.traction?.(i) ?? 1
        const { twist, motors } = driveDemand(
          coast,
          cmd,
          b.yaw,
          dt,
          b.mass,
          Math.min(limits.acceleration, limits.maxForce / b.mass) * traction,
          limits.angularAcceleration * traction,
          profile?.drive ?? this.drive,
          math,
        )
        effort?.(i, motors)
        this.response?.velocityStep?.(i, twist.vx - b.vx, twist.vz - b.vz, twist.omega - b.omega)
        integrate(b, b, twist, dt)
      })
      const wallHit = this.response?.wallHit
      const onLoss = this.response?.onLoss
      const scrape = this.response?.wallScrape
      // Save the free endpoint after integrating the actual acceleration.
      const free =
        repairs && bodies.map(({ x, z, yaw, vx, vz, omega }) => ({ x, z, yaw, vx, vz, omega }))
      bumpers.resolveContacts(
        bodies,
        (b, i) => {
          if (hung?.(i)) return
          const { vx, vz, omega } = b
          this.walls.constrain(
            b,
            prior[i],
            false,
            true,
            wallHit ? (dv) => wallHit(i, dv) : undefined,
            scrape ? (slip, dv) => scrape(i, slip, dv) : undefined,
          )
          if (onLoss && (b.vx !== vx || b.vz !== vz || b.omega !== omega)) {
            const loss = lostEnergy(b, vx, vz, omega)
            if (loss > 0) onLoss(i, loss)
          }
        },
        impact,
        undefined,
        this.response?.rebound,
        this.patches,
        onLoss,
      )
      if (free && repairs) {
        let atRest: Body[] | undefined
        for (const [i, b] of bodies.entries()) {
          const a = free[i]
          if (a.x === b.x && a.z === b.z && a.yaw === b.yaw) continue
          let x = b.x - a.x,
            z = b.z - a.z,
            yaw = b.yaw - a.yaw
          if (a.vx !== b.vx || a.vz !== b.vz || a.omega !== b.omega) {
            // An impact can occur on top of a pre-existing overlap. Recover
            // that overlap on stationary copies, once per substep. A fresh
            // impact starts clear, so its physical sweep stays intact.
            if (!atRest) {
              atRest = prior.map((body) => ({ ...body, ...stop }))
              bumpers.resolveContacts(atRest, (body) => this.walls.constrain(body))
            }
            const dx = atRest[i].x - prior[i].x,
              dz = atRest[i].z - prior[i].z
            const norm = dx * dx + dz * dz
            if (norm < 1e-24) continue
            // Remove at most the correction actually applied along this axis.
            const share = Math.min(1, (x * dx + z * dz) / norm)
            if (share <= 0) continue
            x = dx * share
            z = dz * share
            yaw = 0
          }
          const offset = (repairs[i] ??= { x: 0, z: 0, yaw: 0 })
          offset.x += x
          offset.z += z
          offset.yaw += yaw
        }
      }
    })
  }
}
