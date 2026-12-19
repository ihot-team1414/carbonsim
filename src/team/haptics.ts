import type { Frame } from './game'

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
  const duration = Math.round(80 + 140 * strength)
  const motor = pad.vibrationActuator
  if (motor?.playEffect) {
    const grip = {
      duration,
      startDelay: 0,
      weakMagnitude: Math.sqrt(strength),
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

// One cursor per local role. Only the host can generate a hit. A guest
// receiving the same snapshot twice must never replay the vibration.
export function impactRumble(output: (pad: FeedbackPad, strength: number) => void = vibrate) {
  let priorSeat = -1,
    priorPad = -1,
    priorTime = 0
  return (
    frame: Frame | undefined,
    seat: number,
    pad: FeedbackPad | undefined,
    enabled: boolean,
  ) => {
    const time = frame?.time ?? 0
    const hit = frame?.robots[seat >> 1]?.hit
    if (
      enabled &&
      pad &&
      seat >= 0 &&
      priorSeat === seat &&
      priorPad === pad.index &&
      hit &&
      hit.time > priorTime &&
      hit.time <= time &&
      time - hit.time < 0.2 &&
      Number.isFinite(hit.strength) &&
      hit.strength > 0
    ) {
      output(pad, Math.min(1, hit.strength))
    }
    priorTime = time
    priorSeat = seat
    priorPad = pad?.index ?? -1
  }
}
