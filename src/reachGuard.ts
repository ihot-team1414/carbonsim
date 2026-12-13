import { reachGap, toolFront } from './approach'
import { clearance, otherHalf, trafficRisk, type Robot } from './avoidance'
import { BUMPER, clamp, jointTime, WRIST_HALF_WIDTH, type Pose } from './kinematics'
import type { Phase, Plan } from './motion'
import type { Passing } from './passing'
import { framePeriod, type Estimate } from './perception'
import { retime } from './physics'
import { halfWidth, stations, terrainPose } from './terrain'

const { hypot, min, max } = Math

// The drive may lead the arm, and the arm may retrace its checked path.
// Neither operation rewinds the delivery clock or a released game piece.
export type ReachClocks = { drive: number; arm: number }

// A shove or a recovery turn can point the chassis back onto a ramp,
// even when every remaining sample of the original path is on carpet.
// Check the measured direction of travel as well as the commanded path.
export function approachingRamp(own: Robot, lateralReserve = 0.08, frames = 12) {
  if (hypot(own.vx, own.vz) < 0.05) return false
  for (let i = 1; i <= frames; i++) {
    const t = i * framePeriod
    // A wheel can just cut a ramp corner between forecasts. Include a
    // small lateral reserve when the measured motion is diagonal.
    const x = own.x + t * own.vx, z = own.z + t * own.vz
    if (lateralReserve && Math.abs(own.vz) > 0.3 && Math.abs(own.vx) > 0.3) {
      const station = stations.find((s) => Math.abs(s.x - x) < 1.6)
      if (station && terrainPose(x, z - Math.sign(z - station.z) * lateralReserve, own.yaw).surface === 'charge station')
        return true
    }
    if (terrainPose(x, z, own.yaw).surface === 'charge station')
      return true
  }
  return false
}

// Only extrapolate acceleration toward the pickup. Bound the thrust
// and speed, and leave cross traffic to the ordinary forecast below.
const intakeAccel = 4
function closingOnIntake(
  view: Estimate,
  goal: Pose,
  heading: number,
  front: number,
  time: number,
  crosses?: (peer: Robot) => boolean,
) {
  for (const b of view.tracks) {
    if (b.stationary || b.uncertainty > 0.12) continue
    const dx = goal[3] - b.x,
      dz = goal[4] - b.z
    if (dx * Math.cos(heading) + dz * Math.sin(heading) >= 0) continue
    const d = hypot(dx, dz)
    const speed = (dx * b.vx + dz * b.vz) / d
    const accel = min(intakeAccel, (dx * (b.ax ?? 0) + dz * (b.az ?? 0)) / d)
    if (speed < 0.55 || accel < 1.25 || Math.abs(dx * b.vz - dz * b.vx) > 1.4 * d) continue
    const rising = clamp((4.8 - speed) / accel, 0, time)
    const travel = time * speed + accel * rising * (time - rising / 2)
    if (d - travel < front + otherHalf && (!crosses || crosses(b))) return true
  }
  return false
}

// The beginning of the checked stroke is at rest. A warning in this
// interval can stop the clock without braking an already moving joint.
function atStart(phase: Phase, arm: number) {
  return arm <= phase.start + 0.012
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
  const movingApproach = !near && phase.name === 'Approach' && hypot(own.vx, own.vz) > 1
  const steps = collecting ? 15 : near ? 8 : 13
  const hand =
    phase.name === 'Approach' && p.incoming
      ? toolFront(phase.at(min(phase.end, clocks.arm)), p.c, false)
      : 0
  const reaching = hand > BUMPER + 0.12
  // Before committing the rollers, allow the full 1.35 s for grip
  // and lift. On the way in, both robots can reach the open hand in
  // one braking horizon while a coasting forecast still looks clear.
  if (
    reaching &&
    distance < 0.17 &&
    closingOnIntake(view, goal, heading, toolFront(phase.at(phase.end), p.c, true), 1.35)
  )
    return 'withdraw'
  function approachAt(k: number) {
    const dt = k * framePeriod
    const offset = pilot.offset(now + dt)
    const at = min(stop, clocks.drive + dt * rate)
    const base = phase.at(at)
    const recover = error > 0.18 ? max(0, 1 - dt * 1.6) : 0
    const x = k ? base[3] + offset.x + recover * (own.x - nominal[3] - d.x) : own.x
    const z = k ? base[4] + offset.z + recover * (own.z - nominal[4] - d.z) : own.z
    const yaw = k ? phase.yaw(at) : own.yaw
    return { dt, offset, x, z, yaw }
  }
  // Closing on the pickup alone can describe a diagonal pass wide
  // of the hand. Allow a turning bumper and the full acceleration
  // budget across the wrist at each pose of our approach.
  function crossesHand(peer: Robot) {
    const width = WRIST_HALF_WIDTH + otherHalf * Math.SQRT2 + (peer.uncertainty ?? 0)
    for (let k = 0; k <= steps; k++) {
      const { dt, x, z, yaw } = approachAt(k)
      const dx = peer.x + dt * peer.vx - x, dz = peer.z + dt * peer.vz - z
      const side = dz * Math.cos(yaw) - dx * Math.sin(yaw)
      if (Math.abs(side) <= width + 0.5 * intakeAccel * dt * dt) return true
    }
    return false
  }
  const horizon = steps * framePeriod
  if (
    reaching &&
    movingApproach &&
    closing * horizon >= distance &&
    closingOnIntake(view, goal, heading, hand, horizon, crossesHand)
  )
    return 'withdraw'
  const checkClosing = near && (collecting ? reaching : hypot(own.vx, own.vz) > 0.15)
  // When a detour takes the robot beside the deck but its column is
  // behind the deck, cutting back in can clip the ramp well before
  // the final two metres of the drive.
  const sideOfDeck = own.z - stations[0].z
  const acrossCorner =
    Math.abs(sideOfDeck) > halfWidth &&
    (goal[4] - stations[0].z) * Math.sign(sideOfDeck) < halfWidth
  for (let k = 0; k <= steps; k++) {
    const { dt, offset, x, z, yaw } = approachAt(k)
    // A late sidestep can stop the last metre of a scoring drive or
    // send it back towards the station. Start braking the arm while
    // that turn is still a steering command, before the wheels follow.
    if (
      phase.name === 'Deploy' &&
      k <= 10 &&
      (distance < 2 || (acrossCorner && offset.x < -0.9)) &&
      hypot(offset.x, offset.z) > 0.35 &&
      (offset.x < -0.18 || rate < 0.55)
    )
      return 'hold'
    if (k && k <= 12) {
      // A diagonal detour can put a wheel on the corner between two
      // camera frames. Reserve a frame of sideways travel at that edge.
      const station =
        phase.loaded && hypot(offset.x, offset.z) > 0.1
          ? stations.find((s) => Math.abs(x - s.x) < 1.6 && Math.abs(z - s.z) > halfWidth)
          : undefined
      const side = station ? z - Math.sign(z - station.z) * 0.12 : z
      if (terrainPose(x, side, yaw).surface === 'charge station') return 'hold'
    }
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
    if (k <= 2 || (distance > 0.65 && k <= 11)) {
      // A parked bumper behind a stationary chute pickup cannot cross
      // the extended hand. Use its measured pose for these two ticks,
      // keeping the moving forecast above for the whole arm sweep.
      const docked = collecting && p.c.source === 'low' && p.c.piece === 'cone' &&
        distance < 0.01 && hypot(own.vx, own.vz) < 0.05 && hypot(x - own.x, z - own.z) < 0.01
      const traffic = docked ? others.map((b, i) => {
        const track = view.tracks[i]
        const rear = track.stationary
        if (!rear || (rear.x - x) * Math.cos(yaw) + (rear.z - z) * Math.sin(yaw) > -BUMPER)
          return b
        return { ...rear, uncertainty: track.uncertainty }
      }) : others
      if (!movingApproach) {
        if (trafficRisk({ x, z, yaw }, traffic) < -0.07) return 'hold'
        continue
      }
      // A parked or departing peer may only touch the growing camera
      // uncertainty margin. Keep the full withdrawal rate inside 350 ms,
      // but extend the hold only for overlap or oncoming traffic.
      const urgent = k <= 7
      const folded = atStart(phase, clocks.arm)
      let warning = false
      for (const [i, peer] of others.entries()) {
        const gap = clearance({ x, z, yaw }, peer)
        if (gap - (peer.uncertainty ?? 0) >= (urgent ? 0 : -0.07)) continue
        const track = view.tracks[i]
        const dx = x - track.x,
          dz = z - track.z
        // Once the arm moves, even slow oncoming traffic matters.
        const oncoming = dx * track.vx + dz * track.vz > (folded ? 1.9 * hypot(dx, dz) : 0)
        if (gap <= track.uncertainty || (!track.stationary && oncoming))
          return urgent ? 'withdraw' : 'crossing'
        warning = true
      }
      if (warning) return urgent ? 'brake' : 'hold'
    }
  }
}

// An extended wrist can be at rest before a final vertical descent.
// Skip only the stationary part. Once lowering, brake on the checked path.
function strokeEnd(phase: Phase, arm: number) {
  if (phase.approach?.pause) {
    const { stop, pause } = phase.approach
    return arm <= stop - pause.descent ? stop - pause.lead : stop
  }
  return phase.approach ? phase.start + phase.approach.span : phase.end
}

// The slow descent is timed to the moving chassis. Once stopped, time
// the upward return on those same poses with the base at the dock.
function liftRate(p: Plan, phase: Phase, descent: number) {
  const [, , , x, z] = phase.at(phase.end)
  const at = (u: number): Pose => {
    const [a, b, w] = phase.at(phase.end - descent * u)
    return [a, b, w, x, z]
  }
  const steps = Math.ceil(descent / 0.005)
  let seconds = descent / 2.45
  let before = at(0)
  for (let i = 1; i <= steps; i++) {
    const q = at(i / steps)
    seconds = max(seconds, jointTime(before, q) * steps * 1.001)
    before = q
  }
  const lift = retime(p.c, false, at, seconds, () => phase.yaw(phase.end))
  return lift.peak <= 0.986 ? (0.88 * descent) / lift.duration : 1
}

export class ReachGuard {
  private next = -Infinity
  private waitUntil = -Infinity
  private withdrawUntil = -Infinity
  private armRate = 1
  private ascentRate?: number
  private rampRetreat = false
  private start = -Infinity
  clocks?: ReachClocks
  constructor(lead = 0, private initialRate?: number) {
    if (lead > 0) this.clocks = { drive: lead, arm: 0 }
    if (initialRate !== undefined) this.armRate = initialRate
  }

  // On a real bite the roller clock cannot wait for the last few
  // centimetres of a slowed approach. Finish the same checked joint
  // curve without jumping the wrist to its nominal intake pose.
  seat(arm: number, stop: number, drive: number, dt: number) {
    if (arm >= stop) {
      this.clocks = undefined
      return
    }
    const speed = min(1, this.armRate + 4.5 * dt)
    const next = arm + 0.5 * (this.armRate + speed) * dt
    this.armRate = speed
    this.clocks = next < stop ? { drive, arm: next } : undefined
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
    // A bumper can take the robot away after the rollers have started
    // but before grip. Retrace the empty reach instead of carrying it
    // across the field. The feed keeps its original release clock.
    const intake =
      phase.name === 'Intake' &&
      t < (p.capture?.contact ?? Infinity) &&
      (this.clocks || (displaced && hypot(own.x - p.pick[3], own.z - p.pick[4]) > 0.14)) &&
      p.phases[p.phases.indexOf(phase) - 1]?.name === 'Approach'
    if (placing || intake) phase = p.phases[p.phases.indexOf(phase) - 1] ?? phase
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
      this.ascentRate = undefined
      this.rampRetreat = false
      this.next = now
      this.waitUntil = this.withdrawUntil = -Infinity
      this.armRate = this.initialRate ?? 1
      this.initialRate = undefined
    }
    if (pilot && now + 1e-9 >= this.next) {
      this.next = now + framePeriod
      const risk = conflict(p, phase, now, current, rate, own, pilot, observe())
      // A moving wrist takes about 180 ms to brake from normal speed.
      // Allow another camera frame before reopening after a crossing.
      // A shorter warning during that interval cannot cancel the brake.
      if (risk) {
        const crossing = risk === 'crossing' || risk === 'withdraw'
        this.waitUntil = max(this.waitUntil, now + (crossing ? 0.25 : 0.085))
        if (risk === 'withdraw' || risk === 'brake') this.withdrawUntil = now + 0.65
      }
    }
    // A bumper impulse is felt through odometry before the camera
    // catches up. Wait for two new exposures before resuming.
    const struck = lastImpact !== undefined && now - lastImpact < 0.18
    const braking = current.arm > current.drive + 1e-10
    const blocked =
      braking ||
      struck ||
      now < this.waitUntil ||
      (displaced && (intake || !pilot || current.drive < stop))
    if (!this.clocks) {
      this.armRate = rate
      if (!blocked) return advance
    }

    // Brake before reversing. At either end of the checked path the
    // joints are already at rest, even if the wrist clock changes rate.
    // Hold the pickup at its interrupted roller position. A steering
    // trial must never see the loaded departure until the grip is real.
    const drive = intake
      ? t
      : min(end, displaced && current.drive >= stop ? current.drive + dt : advance)
    const maxRate = max(1, min(2.45, (phase.approach?.retryRate ?? 1) * 0.88))
    // Slow down before rejoining a slower reference. Place has
    // its own actuator limits even when the preceding reach was stretched.
    const room = max(0, current.drive - current.arm)
    const join = current.drive >= stop ? maxRate : rate + min(8 * room, Math.sqrt(3.4 * room))
    const retry = min(maxRate, join, 1 + 6 * max(0, phase.end - current.arm))
    const out = toolFront(phase.at(min(phase.end, current.arm)), p.c, phase.loaded) - BUMPER
    // A retreat can briefly slow enough to lose the ramp forecast while
    // the drive is still backing up. Keep the checked withdrawal speed
    // through that slowdown. Never speed up the initial loaded brake.
    const retreat = phase.loaded && own.vx < -0.15 && this.armRate <= 0
    this.rampRetreat = blocked && retreat && (this.rampRetreat || approachingRamp(own))
    const pushedBack = retreat && displaced
    const urgent = now < this.withdrawUntil && out > 0.09
    const reserve = this.rampRetreat
      ? maxRate
      : pushedBack
        ? min(1.5, maxRate)
        : urgent
          ? maxRate
          : 1
    // A cone can be 12 cm inside before the wrist is fully folded.
    // Keep the long warning for braking and shoves. Once tucked and
    // following the drive, a distant tangent can cut a corner the wheels
    // steer clear of. Check the next 400 ms for the last part of stow.
    const frames = displaced || this.rampRetreat || this.armRate > 0 ? 12 : 8
    const retract =
      braking ||
      out > -0.12 ||
      (blocked && phase.loaded && approachingRamp(own, 0, frames))
    // After lowering begins the wrist must also climb back up. Use the
    // full retry budget on the horizontal return for an urgent warning.
    const pause = phase.approach?.pause
    const late = blocked && urgent && pause && !intake && current.drive >= stop && t > stop - pause.descent
    const climbing = late && current.arm > stop - pause.descent
    const reverse = climbing
      ? (this.ascentRate ??= liftRate(p, phase, pause.descent))
      : late ? maxRate : 0.84 * reserve
    const desired = blocked ? (retract ? -reverse : 0) : retry
    if (blocked && atStart(phase, current.arm) && this.armRate > 0) this.armRate = 0
    // Reverse from the actual end of travel, skipping any dwell with
    // the rollers already out. Both joint velocity and acceleration
    // are zero here. Never skip a moving intake or rewind the feed.
    const ready = strokeEnd(phase, current.arm)
    const atRest = blocked && current.arm >= ready && current.arm <= phase.end
    if (atRest) this.armRate = desired
    // Leave the wrist motor enough voltage to turn at the requested
    // speed. The available acceleration falls as the back EMF rises.
    const ramp = phase.loaded ? clamp((this.armRate - 0.65) / 0.28, 0, 1) : 0
    const brake = phase.loaded ? 5.5 : min(11, 5.5 * reserve)
    const speed =
      this.armRate + clamp(desired - this.armRate, -brake * dt, (4.5 - 3.25 * ramp) * dt)
    const delta = (this.armRate + speed) / 2
    this.armRate = speed
    // End a timed ascent at rest even when the pause is shorter than a tick.
    const floor = climbing ? max(phase.start, stop - pause.descent) : phase.start
    const arm = max(floor, (atRest ? ready : current.arm) + delta * dt)
    if (arm >= drive - 1e-10 && !blocked && !displaced) {
      this.clocks = undefined
      return min(advance, arm)
    }
    // A bumper can stop drive progress in one tick. A moving wrist
    // still needs its braking distance. No grip or drop may move ahead
    // of the chassis while the shoulder brakes and starts to withdraw.
    const limit = braking || (blocked && displaced) ? end : drive
    // Let the joints reach the stationary endpoint without starting
    // the rollers. The delivery clock must stay in Approach.
    const commit = blocked || displaced ? max(t, end - dt) : end
    this.clocks = { drive, arm: min(limit, arm, late ? end : commit) }
    return max(t, min(drive, this.clocks.arm, commit))
  }
}
