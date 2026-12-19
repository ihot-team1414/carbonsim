import type { Frame } from '../../team/game'

export type FeedbackPad = Pick<Gamepad, 'index' | 'id'> & {
  vibrationActuator?: {
    effects?: readonly string[]
    playEffect?: (
      type: 'dual-rumble' | 'trigger-rumble',
      params: GamepadEffectParameters,
    ) => Promise<unknown>
  } | null
  hapticActuators?: readonly { pulse?: (intensity: number, duration: number) => Promise<unknown> }[]
}

export function supportsRumble(pad: FeedbackPad) {
  return !!(pad.vibrationActuator?.playEffect || pad.hapticActuators?.[0]?.pulse)
}

export async function vibrate(pad: FeedbackPad, strength: number) {
  const hard = Math.max(0, (strength - 0.8) / 0.2)
  const duration = Math.round(40 + 180 * strength + 76 * hard)
  const motor = pad.vibrationActuator
  if (motor?.playEffect) {
    const grip = {
      duration,
      startDelay: 0,
      weakMagnitude: (0.75 + 0.25 * hard) * strength,
      strongMagnitude: strength,
    }
    if (motor.effects?.includes('trigger-rumble')) {
      try {
        const params = { ...grip, leftTrigger: strength * 0.55, rightTrigger: strength * 0.55 }
        const result = await motor.playEffect('trigger-rumble', params)
        if (result === 'complete' || result === 'preempted') return true
      } catch {
        /* Try the grip motors below. */
      }
    }
    try {
      const result = await motor.playEffect('dual-rumble', grip)
      if (result === 'complete' || result === 'preempted') return true
    } catch {
      /* Some browsers only implement pulse. */
    }
  }
  const legacy = pad.hapticActuators?.[0]
  if (legacy?.pulse) {
    try {
      return (await legacy.pulse(strength, duration)) !== false
    } catch {
      return false
    }
  }
  return false
}

// Match timestamps identify host events. Space the beats on the local clock
// so repeated snapshots and uneven delivery don't change the pattern.
export function impactRumble(
  output: (pad: FeedbackPad, strength: number) => void = vibrate,
  now = () => performance.now(),
) {
  let priorSeat = -1,
    priorPad = -1,
    priorId = '',
    scrapeAt = 0,
    secondBeat = 0,
    recoil = 0,
    priorTime = 0
  return (
    frame: Frame | undefined,
    seat: number,
    pad: FeedbackPad | undefined,
    enabled: boolean,
  ) => {
    const time = frame?.time ?? 0
    const robot = frame?.robots[seat >> 1]
    const fresh = (at?: number) =>
      typeof at === 'number' && at > priorTime && at <= time && time - at < 0.2
    if (
      !enabled ||
      !pad ||
      !robot ||
      priorSeat !== seat ||
      priorPad !== pad.index ||
      priorId !== pad.id ||
      time < priorTime
    ) {
      secondBeat = recoil = 0
      scrapeAt = 0
    } else {
      const clock = now()
      const hit = robot.hit
      // Keep the score cadence clear of contact chatter. A 42% pulse lasts
      // about 140 ms on the wired Xbox helper, leaving a short quiet gap.
      if (fresh(robot.scoredAt)) {
        output(pad, 0.42)
        recoil = 0
        secondBeat = clock + 195
        scrapeAt = clock + 400
      } else if (secondBeat) {
        if (clock >= secondBeat) {
          if (clock - secondBeat < 200) output(pad, 0.8)
          secondBeat = 0
        }
      } else if (fresh(robot.collectedAt)) {
        recoil = 0
        output(pad, 0.38)
        scrapeAt = clock + 155
      } else if (hit && fresh(hit.time) && Number.isFinite(hit.strength) && hit.strength > 0) {
        output(pad, Math.min(1, hit.strength))
        recoil = hit.strength >= 0.85 ? clock + 315 : 0
        scrapeAt = clock + (recoil ? 480 : 80 + 160 * hit.strength)
      } else if (recoil && clock >= recoil) {
        // A softer second jolt also reaches the strength-only USB helper.
        if (clock - recoil < 110) output(pad, 0.46)
        recoil = 0
      } else if (clock >= scrapeAt) {
        const { scrape, cubeHit } = robot
        if (robot.stationHit && fresh(robot.stationHit.time)) {
          output(pad, 0.16 + 0.39 * robot.stationHit.strength)
          scrapeAt = clock + 145
        } else if (cubeHit && fresh(cubeHit.time)) {
          output(pad, 0.12 + 0.2 * Math.min(1, cubeHit.strength))
          scrapeAt = clock + 112
        } else if (scrape && fresh(scrape.time) && scrape.strength > 0) {
          // Separate short pulses still feel textured on the byte-only USB bridge.
          const load = Math.min(1, scrape.strength)
          output(pad, 0.13 + load * 0.34)
          scrapeAt = clock + 168 - load * 78
        }
      }
    }
    priorTime = time
    priorSeat = seat
    priorPad = pad?.index ?? -1
    priorId = pad?.id ?? ''
  }
}
