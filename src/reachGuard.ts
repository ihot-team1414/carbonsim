import { reachGap, toolFront } from './approach'
import { clearance, trafficRisk, type Robot } from './avoidance'
import { BUMPER, clamp } from './kinematics'
import type { Phase, Plan } from './motion'
import type { Passing } from './passing'
import { framePeriod, type Estimate } from './perception'
import { terrainPose } from './terrain'

const { hypot, min, max } = Math

// The drive may lead the arm, and the arm may retrace its checked path.
// Neither operation rewinds the delivery clock or a released game piece.
export type ReachClocks = { drive: number; arm: number }

// A shove or a recovery turn can point the chassis back onto a ramp,
// even when every remaining sample of the original path is on carpet.
// Check the measured direction of travel as well as the commanded path.
export function approachingRamp(own: Robot) {
  if (hypot(own.vx, own.vz) < 0.05) return false
  for (let i = 1; i <= 6; i++) {
    const t = i * 0.1
    if (terrainPose(own.x + t * own.vx, own.z + t * own.vz, own.yaw).surface === 'charge station')
      return true
  }
  return false
}

function conflict(
  p: Plan,
  phase: Phase,
  now: number,
  clocks: ReachClocks,
  rate: number,
  own: Robot,
  pilot: Passing,
  view: Estimate,
) {
  const stop = phase.approach?.stop ?? phase.start
  const goal = phase.at(stop)
  const distance = hypot(goal[3] - own.x, goal[4] - own.z)
  const heading = phase.yaw(stop)
  const direction = Math.abs(Math.atan2(Math.sin(heading - own.yaw), Math.cos(heading - own.yaw)))
  const d = pilot.offset(now)
  const nominal = phase.at(min(stop, clocks.drive))
  const error = hypot(own.x - nominal[3] - d.x, own.z - nominal[4] - d.z)
  const closing = ((goal[3] - own.x) * own.vx + (goal[4] - own.z) * own.vz) / max(distance, 0.01)
  // Don't carry an open tool through a lane change, turn back toward
  // another robot with the wrist out, or reach from a displaced chassis.
  if (
    (distance > 0.1 && closing < -0.08) ||
    (distance > 0.18 && clocks.drive >= stop - 0.06 && hypot(d.x, d.z) > 0.18) ||
    (phase.name === 'Deploy' && distance < 0.62 && (direction > 0.022 || error > 0.09)) ||
    (error > 0.18 && (distance > 0.9 || direction > 0.12 || closing < 0.4)) ||
    (view.tracks.length && distance > 1.04 && closing < 0.72) ||
    (direction > 0.45 &&
      toolFront(phase.at(min(phase.end, clocks.arm)), p.c, phase.loaded) > BUMPER)
  )
    return 'hold'

  // A lane change can put a formerly flat approach on a rocking deck.
  // Use our own wheel positions and the current steering command here.
  // The original spline's terrain check no longer describes that path.
  if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station' || approachingRamp(own))
    return 'hold'
  // Check the moving front edge through the next brake and handoff. Use
  // the proposed swerve rather than the old route under the swerve.
  const near = distance < 0.55
  const collecting = near && phase.name === 'Approach'
  // A fast side impact can turn the extended hand into traffic or push
  // the wheels back onto the ramp. A slow rolling catch has enough
  // reserve in its joint profile to pull the empty hand back early.
  const slowCatch =
    collecting &&
    p.incoming &&
    (phase.approach?.retryRate ?? 1) > 1.45 &&
    toolFront(phase.at(min(phase.end, clocks.arm)), p.c, false) > BUMPER + 0.12
  const checkClosing = near && (collecting ? slowCatch : hypot(own.vx, own.vz) > 0.15)
  const steps = collecting ? 15 : near ? 8 : 13
  for (let k = 0; k <= steps; k++) {
    const dt = k * framePeriod
    const offset = pilot.offset(now + dt)
    const at = min(stop, clocks.drive + dt * rate)
    const base = phase.at(at)
    const recover = error > 0.18 ? max(0, 1 - dt * 1.6) : 0
    const x = k ? base[3] + offset.x + recover * (own.x - nominal[3] - d.x) : own.x
    const z = k ? base[4] + offset.z + recover * (own.z - nominal[4] - d.z) : own.z
    const yaw = k ? phase.yaw(at) : own.yaw
    if (k && k <= 12 && terrainPose(x, z, yaw).surface === 'charge station') return 'hold'
    if (!view.tracks.length) continue
    const others = view.predict(now + dt)
    if (checkClosing && k > 2) {
      for (const [i, peer] of others.entries()) {
        const track = view.tracks[i]
        const dx = x - track.x,
          dz = z - track.z
        // Ignore traffic passing behind a stationary pickup. Require
        // closing speed toward the projected chassis, not just speed.
        if (collecting && dx * Math.cos(yaw) + dz * Math.sin(yaw) >= 0) continue
        if (dx * track.vx + dz * track.vz <= 1.9 * hypot(dx, dz)) continue
        if (clearance({ x, z, yaw }, peer) - (peer.uncertainty ?? 0) < -0.1)
          return collecting ? 'withdraw' : 'hold'
      }
    }
    if (near && !collecting && dt > 0.35 + 1e-9) continue
    const t = min(phase.end, clocks.arm + dt * (near ? 1 : max(0.6, rate)))
    const next =
      collecting && clocks.arm + dt > phase.end
        ? p.sample(min(p.grab + 0.2, clocks.arm + dt))
        : undefined
    const front = next
      ? toolFront(next.q, p.c, next.held)
      : toolFront(phase.at(t), p.c, phase.loaded)
    if (reachGap(x, z, yaw, front, others) < (near ? -0.5 * max(0, dt - 0.35) : 0.05)) return 'hold'
    if ((k <= 2 || (distance > 0.65 && k <= 11)) && trafficRisk({ x, z, yaw }, others) < -0.07)
      return 'hold'
  }
}

export class ReachGuard {
  private next = -Infinity
  private waitUntil = -Infinity
  private withdrawUntil = -Infinity
  private armRate = 1
  private start = -Infinity
  clocks?: ReachClocks
  constructor(lead = 0) {
    if (lead > 0) this.clocks = { drive: lead, arm: 0 }
  }

  advance(
    p: Plan,
    phase: Phase,
    now: number,
    dt: number,
    t: number,
    advance: number,
    rate: number,
    own: Robot,
    pilot: Passing | undefined,
    observe: () => Estimate,
    displaced: boolean,
    lastImpact?: number,
  ) {
    // At a scoring dock, a hit may still take us away from the goal
    // with the piece on the rollers. Keep the release paused and trace
    // the commanded joint path back to the start of the extension.
    const end = phase.end
    const placing = phase.name === 'Place'
    if (placing) phase = p.phases[p.phases.indexOf(phase) - 1] ?? phase
    const stop =
      phase.approach?.stop ?? (['Approach', 'Deploy'].includes(phase.name) ? phase.end : undefined)
    if (stop === undefined || (!pilot && !this.clocks)) {
      this.clocks = undefined
      // An integration tick can straddle the very first arm sample.
      // Hold at the exact folded endpoint on a newly selected ramp.
      if (pilot && advance > end && t < end) {
        const next = p.phases[p.phases.indexOf(phase) + 1]
        if (next?.approach && terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
          this.clocks = { drive: advance, arm: end }
          return end
        }
      }
      return advance
    }
    const current = this.clocks ?? { drive: t, arm: t }
    if (this.start !== phase.start) {
      this.start = phase.start
      this.next = now
      this.waitUntil = this.withdrawUntil = -Infinity
      this.armRate = 1
    }
    if (pilot && now + 1e-9 >= this.next) {
      this.next = now + framePeriod
      const risk = conflict(p, phase, now, current, rate, own, pilot, observe())
      if (risk) this.waitUntil = now + 0.085
      if (risk === 'withdraw') this.withdrawUntil = now + 0.65
    }
    // A bumper impulse is felt through odometry before the camera
    // catches up. Wait for two new exposures before resuming.
    const struck = lastImpact !== undefined && now - lastImpact < 0.18
    const braking = current.arm > current.drive + 1e-10
    const blocked =
      braking || struck || now < this.waitUntil || (displaced && (!pilot || current.drive < stop))
    if (!this.clocks) {
      this.armRate = rate
      if (!blocked) return advance
    }

    // Brake before reversing. At either end of the checked path the
    // joints are already at rest, even if the wrist clock changes rate.
    const drive = min(end, displaced && current.drive >= stop ? current.drive + dt : advance)
    const maxRate = max(1, min(2.45, (phase.approach?.retryRate ?? 1) * 0.88))
    // Slow down before rejoining a slower reference. Place has
    // its own actuator limits even when the preceding reach was stretched.
    const room = max(0, current.drive - current.arm)
    const join = current.drive >= stop ? maxRate : rate + min(8 * room, Math.sqrt(3.4 * room))
    const retry = min(maxRate, join, 1 + 6 * max(0, phase.end - current.arm - 0.15))
    const out = toolFront(phase.at(min(phase.end, current.arm)), p.c, phase.loaded) - BUMPER
    // A shove away from the grid can put the rear wheels on the ramp
    // before the original, time-stretched reach has finished rewinding.
    // Keep normal braking under load. Use spare speed only after reversal.
    const pushedBack = phase.loaded && displaced && own.vx < -0.15 && this.armRate <= 0
    const reserve = pushedBack
      ? min(1.5, maxRate)
      : now < this.withdrawUntil && out > 0.09
        ? maxRate
        : 1
    const desired = blocked ? (braking || out > -0.12 ? -0.84 * reserve : 0) : retry
    if (blocked && current.arm <= phase.start + 0.012 && this.armRate > 0) this.armRate = 0
    // Leave the wrist motor enough voltage to turn at the requested
    // speed. The available acceleration falls as the back EMF rises.
    const ramp = phase.loaded ? clamp((this.armRate - 0.65) / 0.28, 0, 1) : 0
    const brake = phase.loaded ? 5.5 : min(11, 5.5 * reserve)
    const speed =
      this.armRate + clamp(desired - this.armRate, -brake * dt, (4.5 - 3.25 * ramp) * dt)
    const delta = (this.armRate + speed) / 2
    this.armRate = speed
    const arm = max(phase.start, current.arm + delta * dt)
    if (arm >= drive - 1e-10 && !blocked && !displaced) {
      this.clocks = undefined
      return min(advance, arm)
    }
    // A bumper can stop drive progress in one tick. A moving wrist
    // still needs its braking distance. No grip or drop may move ahead
    // of the chassis while the shoulder brakes and starts to withdraw.
    const limit = braking || (blocked && displaced) ? end : drive
    this.clocks = { drive, arm: min(limit, arm, blocked || displaced ? max(t, end - dt) : end) }
    return max(t, min(drive, this.clocks.arm))
  }
}
