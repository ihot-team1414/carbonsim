import { CHUTE_OVERHANG } from './capture'
import { HAND, RAD, REAR_ROLLER } from './kinematics'
import { draw } from './variation'

export const CHUTE_PITCH = 35
export const CHUTE_SLIDE = 0.418 // remaining at wrist lock in the gravity-only exercise
export const frontContact = HAND - REAR_ROLLER
const angle = CHUTE_PITCH * RAD
const gravity = 9.80665 * Math.sin(angle)
const run = CHUTE_SLIDE + 0.17
const lipSpeed = 0.25
const seatTime = 0.14

// A player starts the cone from rest with a short push. Resolve its speed
// at the first roller from the work done on the ramp. The push and sliding
// friction are estimates. Seed zero is the original gravity-only exercise.
export function coneFeed(seed = 0) {
  const distance = seed ? run - 0.058 * draw(seed, 43) : run
  const friction = seed ? 0.05 + 0.135 * draw(seed, 44) : 0
  const push = seed ? 0.066 + 0.049 * draw(seed, 45) : 0
  // At the fastest push, allow the 28 mm of roller lead to match the
  // incoming tip speed within 32 A and 11.5 V, even at the end of spin-up.
  const boost = seed ? 0.42 + 0.8 * draw(seed, 46) : 0 // added velocity, m/s
  const accel = gravity - friction * 9.80665 * Math.cos(angle)
  const speed = accel * push + boost
  const coast = distance - frontContact - 0.5 * speed * push
  const glide = speed
    ? (Math.sqrt(speed * speed + 2 * accel * coast) - speed) / accel
    : Math.sqrt((2 * coast) / accel)
  const contactSpeed = speed + accel * glide
  const brakeTime = (2 * (frontContact - CHUTE_OVERHANG)) / (contactSpeed + lipSpeed)
  const duration = push + glide + brakeTime + seatTime

  function left(remaining: number) {
    if (remaining > brakeTime + seatTime) {
      const t = Math.max(0, duration - remaining)
      const nudge = t < push ? (0.5 * boost * t * t) / push : boost * (t - 0.5 * push)
      return distance - 0.5 * accel * t * t - nudge
    }
    // The rollers brake to the lip speed. A miss leaves the lip at this
    // velocity and continues under the independent contact solver.
    if (remaining > seatTime) {
      const t = remaining - seatTime
      return CHUTE_OVERHANG + lipSpeed * t + (0.5 * (contactSpeed - lipSpeed) * t * t) / brakeTime
    }
    // Cubic Hermite draw from the lip speed to rest at the rear rollers.
    const u = Math.max(0, remaining / seatTime)
    return u * u * ((3 - 2 * u) * CHUTE_OVERHANG + (u - 1) * seatTime * lipSpeed)
  }
  return { duration, left }
}

// Aim for the same grip time. Change the feed cue so the wrist is ready
// before the tip reaches the rollers, even on the fastest human pushes.
export const slideTime = coneFeed().duration - Math.sqrt((2 * (run - CHUTE_SLIDE)) / gravity)
