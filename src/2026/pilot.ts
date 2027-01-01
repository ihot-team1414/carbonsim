// Camera acquisition is the only access a driver has to loose pieces. Policy
// consumes a delivered frame, odometry, local mechanism signals and FMS data.
import { neutral, type Alliance, type Input } from '../../shared/game'
import type { Body } from '../../shared/physics'
import { cos, sin, type PieceState } from '../../shared/physics/rigid'
import { atan2, hypot, clamp } from '../../shared/physics/rigid/math'
import { DelayedCenters, draw, visible, type Center } from '../../shared/sim'
import { field } from './field'
import { assistRange, inZone } from './indexer'
import {
  across,
  along,
  barX,
  carpetAt,
  center,
  depot,
  homeYaw,
  hub,
  length,
  line,
  sign,
  tower,
  width,
} from './measurements'
import { active, autoEnd, endgame, horn, period, teleop } from './rules'
import { capacity } from './supply'
import { shotYaw } from './robot'
import { dockingX } from './tower'

const error = (from: number, to: number) => atan2(sin(to - from), cos(to - from))
function turnTo(yaw: number, want: number) {
  const d = error(yaw, want)
  return Math.sign(d) * Math.min(5.3, 7.5 * Math.abs(d), Math.sqrt(21 * Math.abs(d)))
}

const positionGain = 5.7
function drive(b: Readonly<Body>, x: number, z: number, yaw: number, limit = 3.65): Input {
  const dx = x - b.x,
    dz = z - b.z
  const d = hypot(dx, dz)
  const scale = d < 0.004 ? 0 : Math.min(positionGain, limit / d, Math.sqrt(10.6 / d))
  return { ...neutral, vx: dx * scale, vz: dz * scale, omega: turnTo(b.yaw, yaw) }
}

const facing = (b: Readonly<Body>, x: number, z: number) => atan2(z - b.z, x - b.x)
const distance = (b: Center, x: number, z: number) => hypot(b.x - x, b.z - z)

// Both alliances use the Blue drawing in home coordinates.
const towerPosts = (field.walls.obstacles ?? []).filter(([x0, x1]) => x0 <= barX && barX <= x1)

// Clip a ray from the sensor against the same posts, trench bases and Hub
// footprints as the bumper solver. A nearby ridge can hide the far slope.
function occluded(b: Center, dx: number, dz: number, y: number) {
  for (const [x0, x1, z0, z1] of field.walls.obstacles ?? []) {
    if (!dx && (b.x < x0 || b.x > x1)) continue
    if (!dz && (b.z < z0 || b.z > z1)) continue
    const insideX = dx ? ((dx > 0 ? x0 : x1) - b.x) / dx : 0
    const insideZ = dz ? ((dz > 0 ? z0 : z1) - b.z) / dz : 0
    const enter = Math.max(insideX, insideZ, 0)
    if (enter >= 1) continue
    const leaveX = dx ? ((dx > 0 ? x1 : x0) - b.x) / dx : 1
    const leaveZ = dz ? ((dz > 0 ? z1 : z0) - b.z) / dz : 1
    if (enter < Math.min(leaveX, leaveZ)) return true
  }
  if (dx)
    for (const ridge of [hub, length - hub]) {
      const t = (ridge - b.x) / dx
      if (t > 0 && t < 1 && carpetAt(ridge, b.z + t * dz) > y * t + 0.48 * (1 - t)) return true
    }
  return false
}

export class Camera {
  private history = new DelayedCenters({ framePeriod: 1 / 15 })
  private tick = -1
  constructor(private seed = 0) {}
  record(
    now: number,
    own: Readonly<Body>,
    roster: readonly Readonly<Body>[],
    pieces: readonly Readonly<PieceState>[],
  ) {
    const tick = Math.floor(now * 15 + 1e-8)
    if (tick === this.tick) return
    this.tick = tick
    const view = { own, peers: roster.filter((b) => b !== own) }
    const image: Center[] = []
    for (const {
      position: [x, y, z],
      gate,
      holder,
    } of pieces) {
      if (y > 0.18 || y < 0.04 || gate !== undefined || holder !== undefined) continue
      const dx = x - own.x,
        dz = z - own.z,
        d2 = dx * dx + dz * dz
      if (d2 > 4.3 ** 2 || d2 < 0.39 ** 2) continue
      const d = Math.sqrt(d2)
      if (!visible(view, { x, z }, d) || occluded(own, dx, dz, y)) continue
      const key = 8192 + tick * 2048 + image.length * 2,
        error = 0.008 + 0.012 * d
      image.push({
        x: x + error * (draw(this.seed, key) - 0.5),
        z: z + error * (draw(this.seed, key + 1) - 0.5),
      })
    }
    this.history.record(now, image)
  }
  read(now: number) {
    return this.history.snapshot(now)?.centers ?? []
  }
}

export const lane = (seat: number) => center + (seat - 1) * 1.552
// Keep lateral manoeuvres clear of the trench posts and Hub corners.
const crossingEntry = 5.84
type Leg = 'shoot' | 'depot' | 'out' | 'sweep' | 'home' | 'tower'
export class Pilot {
  readonly camera: Camera
  aimingAt?: Center
  private leg: Leg = 'shoot'
  private start = 0
  private chosen?: Center
  private chooseAt = 0
  private depotTrip = false
  private trip = 0
  private moved = 0
  private last?: Center
  private passing?: Center & { since: number }
  constructor(
    readonly side: Alliance,
    readonly seat: number,
    private seed: number,
    private manual: boolean,
  ) {
    this.camera = new Camera(seed)
  }
  get action() {
    return this.leg
  }
  private begin(leg: Leg, now: number) {
    this.leg = leg
    this.start = now
    this.chosen = undefined
    this.chooseAt = 0
    this.last = undefined
    this.passing = undefined
    this.moved = now
  }

  command(now: number, b: Readonly<Body>, count: number, off: Alliance): Input {
    const { side, seat } = this
    const x = along(side, b.x),
      z = across(side, b.z),
      yaw = homeYaw(side)
    const isAuto = now < autoEnd
    const reserveTower = this.manual && side === 'blue'
    // Leave the driver a short opening volley. Start the second sweep
    // before the first refill runs dry, then line up for the handoff.
    const driverAuto = isAuto && reserveTower && seat === 0
    const saveFuel = driverAuto && this.trip >= 1 && count <= 4
    const handoff =
      driverAuto && (now > 16.65 || (now > 15.3 && (count >= 8 || this.leg !== 'sweep')))
    const homeLane = seat === 1 && !isAuto ? width - 0.66 : lane(seat)
    const go = (tx: number, tz: number, a = 0, limit?: number) =>
      drive(b, along(side, tx), across(side, tz), yaw + a, limit)
    const remaining = period(now, off).until - now
    const live = active(side, now, off)
    // Account for wheel spin-up, flight and belt delay. The FMS announces
    // the shift order at Teleop. These early launches can still score zero.
    const canShoot = live || (remaining < 1.95 && active(side, now + 2, off))
    // Being pushed away from our end can look like steady travel. During
    // the return, credit only progress home or toward the crossing lane.
    if (
      !this.last ||
      (this.leg === 'home'
        ? x < this.last.x - 0.19 || Math.abs(z - homeLane) < Math.abs(this.last.z - homeLane) - 0.19
        : distance(this.last, x, z) > 0.19)
    ) {
      this.last = { x, z }
      this.moved = now
    }
    const stalled = now - this.moved > 1.2

    if (this.leg === 'tower' && !isAuto && now < endgame) this.begin('out', now)
    if (
      this.leg === 'shoot' &&
      !handoff &&
      (count === 0 || saveFuel || (!live && count < 12 && remaining > 9))
    ) {
      if (isAuto && seat === 1 && !this.depotTrip) this.begin('depot', now)
      else if (isAuto && seat === 1) this.begin('tower', now)
      else this.begin('out', now)
    }
    if (
      (seat === 1 && isAuto && now >= 14) ||
      (seat === 1 && !reserveTower && now >= endgame + 9 && x < 3.24)
    ) {
      if (this.leg !== 'tower') this.begin('tower', now)
    }
    const returnNow =
      handoff ||
      (seat === 1 && !reserveTower && now > endgame + 8) ||
      (count > 0 && now > horn - 4.2)
    if (returnNow && (this.leg === 'out' || this.leg === 'sweep')) this.begin('home', now)

    if (this.leg === 'tower') {
      // Come in along the alliance wall, behind a teammate who is shooting.
      const off = Math.abs(z - tower)
      const aisle = dockingX + 0.3
      const cmd =
        off < 0.5 ? go(dockingX, tower, 0, 1.9) : go(aisle, off > 1 && x > aisle + 0.15 ? z : tower)
      cmd.special = true
      return cmd
    }
    if (this.leg === 'depot') {
      const near = now - this.start
      if (count >= 10 || near > 4.35 || (count > 0 && x < 0.76)) {
        this.depotTrip = true
        this.begin('shoot', now)
      } else {
        const cmd = go(Math.abs(z - depot) > 0.27 ? 1.47 : 0.674, depot, Math.PI, 2.25)
        cmd.intake = Math.abs(z - depot) < 0.59
        return cmd
      }
    }
    if (this.leg === 'out') {
      if (x > 5.95) this.begin('sweep', now)
      else {
        if (x < 3.38 && Math.abs(z - homeLane) > 0.145) return go(2.75, homeLane)
        return go(6.52, homeLane)
      }
    }
    if (this.leg === 'sweep') {
      const elapsed = now - this.start
      if (
        count >= capacity - 1 ||
        (count >= 6 && (stalled || elapsed > 3.4)) ||
        (count > 0 && elapsed > 6.5) ||
        elapsed > 9.5
      ) {
        this.trip++
        this.begin('home', now)
      } else {
        // Reacquire beyond each mouthful. Prefer the group's own lane but
        // move to fresh rows when the first one has been cleared.
        const flank = seat === 0 ? -1 : 1
        const mid = length / 2
        const far = mid + (isAuto ? -0.31 : 0.68)
        if (stalled) {
          // Slide clear of a bumper using odometry before reacquiring.
          const strafe = flank * (z < 0.9 || z > width - 0.9 ? -1 : 1)
          if (now - this.moved > 1.8) this.moved = now
          return go(Math.max(6.4, x - 0.64), clamp(z + strafe, 0.7, width - 0.7), 0, 1.9)
        }
        if (now >= this.chooseAt) {
          this.chooseAt = now + 0.21
          const prefer = homeLane + 0.72 * (draw(this.seed, 300 + this.trip * 7 + seat) - 0.5)
          let best = Infinity
          this.chosen = undefined
          for (const p of this.camera.read(now)) {
            if (!p) continue
            const u = along(side, p.x),
              v = across(side, p.z)
            if (u < 6.34 || u > far + 0.6 || v < 0.18 || v > width - 0.18) continue
            if (seat !== 1 && (v - center) * flank < -0.3) continue
            const d = distance({ x, z }, u, v)
            const cost = d + 0.45 * Math.abs(v - prefer) + 0.26 * Math.abs(atan2(v - z, u - x))
            if (cost < best && d > 0.41) {
              this.chosen = { x: u, z: v }
              best = cost
            }
          }
        }
        const target = this.chosen ?? {
          x: far,
          z: clamp(homeLane + flank * 1.15 * sin(2.3 * elapsed + seat), 0.8, width - 0.8),
        }
        const heading = atan2(target.z - z, target.x - x)
        const tx = clamp(target.x + 0.17 * cos(heading), 6.16, far)
        const tz = clamp(target.z + 0.17 * sin(heading), 0.66, width - 0.66)
        const cmd = go(tx, tz, heading, 2.55)
        cmd.intake = true
        return cmd
      }
    }
    if (this.leg === 'home') {
      // Opposing bumpers and folded hooks can bind. Relieve the contact
      // before strafing to the same side in each driver's frame. A robot
      // already at the ridge needs to yield long enough for the other to pass.
      if (!this.passing && now - this.moved > 0.7 && x > crossingEntry && now > teleop + 1.2)
        this.passing = { x, z, since: now }
      if (this.passing) {
        const pass = this.passing
        const elapsed = now - pass.since
        const atPosts = pass.x > length - crossingEntry
        const back = atPosts ? pass.x : Math.min(length - crossingEntry, pass.x + 0.28)
        const sidestep = atPosts ? pass.z : Math.min(width - 0.55, pass.z + 1.1)
        const clear = Math.max(6.18, pass.x - 1.68)
        if (elapsed < (atPosts ? 0.95 : 0.33)) return go(back, pass.z, 0, 1.6)
        // Strafe without trying to recover any ground lost to a shove.
        if (elapsed < 1.9 || (elapsed < 2.4 && x > clear + 0.1))
          return go(Math.abs(z - sidestep) > 0.22 ? x : clear, sidestep, 0, 2.6)
        this.passing = undefined
        this.moved = now
        this.last = { x, z }
      }
      if (x > crossingEntry && Math.abs(z - homeLane) > 0.155) return go(6.33, homeLane)
      // Brake ahead of the ridge. A fast pitch change can throw a loose
      // load over the intake even while all the motors are stopped.
      if (x > 3.17) return go(2.68, homeLane, 0, count && x < 6.45 ? 2.2 : undefined)
      this.begin('shoot', now)
    }

    const target =
      seat === 1 && isAuto && this.depotTrip ? { x: 1.02, z: depot } : { x: 2.46, z: homeLane }
    const angle = atan2(center - z, hub - x) - shotYaw
    const cmd = go(target.x, target.z, angle, 2.35)
    // Closed-loop aim. The physical projectile can still be bumped or miss.
    const aligned = Math.abs(error(b.yaw, yaw + angle)) < 0.033 && Math.abs(b.omega) < 0.25
    cmd.eject = !handoff && canShoot && aligned && hypot(b.vx, b.vz) < 0.16
    return cmd
  }

  manualCommand(
    input: Input,
    b: Readonly<Body>,
    now: number,
    count: number,
    mode = 'range',
  ): Input {
    this.aimingAt = undefined
    if (input.special) {
      // Align from the home zone. The climb still requires real hook contact.
      if (along(this.side, b.x) < line + 0.05) {
        const clear =
          along(this.side, b.x) < dockingX + 0.08 && Math.abs(across(this.side, b.z) - tower) > 0.48
        const cmd = drive(
          b,
          along(this.side, clear ? dockingX + 0.36 : dockingX),
          clear ? b.z : across(this.side, tower),
          homeYaw(this.side),
          2.65,
        )
        cmd.special = true
        return cmd
      }
      return { ...input, eject: false, intake: false }
    }
    if (!input.assist) return input
    const cmd = { ...input }
    const idle = hypot(input.vx, input.vz) < 0.1
    const gx = along(this.side, hub)
    if (input.intake && !input.eject) {
      if (count >= capacity) return cmd
      let best = Infinity,
        target: Center | undefined
      for (const p of this.camera.read(now)) {
        // A low pass can be visible through the outpost after crossing
        // the wall. Only pursue delivered positions on the carpet.
        if (!p || p.x < 0 || p.x > length || p.z < 0 || p.z > width) continue
        const d = distance(b, p.x, p.z)
        const cost = d + 0.5 * Math.abs(error(b.yaw, facing(b, p.x, p.z)))
        if (cost < best) {
          best = cost
          target = p
        }
      }
      if (target) {
        this.aimingAt = target
        const yaw = facing(b, target.x, target.z)
        const guided = drive(b, target.x, target.z, yaw, 1.65)
        if (idle && Math.abs(error(b.yaw, yaw)) < 0.56)
          Object.assign(cmd, { vx: guided.vx, vz: guided.vz })
        cmd.omega = guided.omega
      }
    } else {
      const yaw = facing(b, gx, center) - shotYaw
      const aligned = Math.abs(error(b.yaw, yaw)) < 0.065 && Math.abs(b.omega) < 0.38
      const direction = sign(this.side)
      const speed = 1.2
      cmd.omega = turnTo(b.yaw, yaw)
      // With translation released, finish backing out to the selected
      // hood's range before starting the feed. A driver can still strafe.
      if (
        idle &&
        distance(b, gx, center) < assistRange(input.pose ?? mode) &&
        inZone(this.side, b)
      ) {
        cmd.vx = -direction * speed
        cmd.eject = false
      }
      if (idle && !aligned) {
        // Brake before a turning bumper corner reaches a tower post. If the
        // driver stopped closer than that, ease back out until the turn fits.
        const x = along(this.side, b.x),
          z = across(this.side, b.z)
        const radius = hypot(b.half, b.halfLength ?? b.half)
        const post = towerPosts.find(
          ([, edge, lo, hi]) => x >= edge && z > lo - radius && z < hi + radius,
        )
        if (post) {
          const clear = post[1] + radius + 0.02
          const minimum = Math.min(speed, positionGain * (clear - x))
          if (direction * cmd.vx < minimum) cmd.vx = direction * minimum
        }
      }
      cmd.eject = cmd.eject && aligned
    }
    return cmd
  }
}
