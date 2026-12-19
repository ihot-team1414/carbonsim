import type { Frame } from './game'

type FeedbackPad = Pick<Gamepad, 'index' | 'id'> & {
  vibrationActuator?: {
    playEffect?: (type: 'dual-rumble', params: GamepadEffectParameters) => Promise<unknown>
  } | null
  hapticActuators?: readonly { pulse?: (intensity: number, duration: number) => Promise<unknown> }[]
}

export function supportsRumble(pad: FeedbackPad) {
  return !!(pad.vibrationActuator?.playEffect || pad.hapticActuators?.[0]?.pulse)
}

async function vibrate(pad: FeedbackPad, strength: number) {
  const duration = Math.round(45 + 100 * strength)
  try {
    const motor = pad.vibrationActuator
    if (motor?.playEffect) {
      await motor.playEffect('dual-rumble', {
        duration,
        startDelay: 0,
        weakMagnitude: Math.sqrt(strength),
        strongMagnitude: strength,
      })
    } else await pad.hapticActuators?.[0]?.pulse?.(strength, duration)
  } catch {
    // Controllers can disconnect or reject vibration in a background tab.
  }
}

// One cursor per local role. Only the host can generate a hit. A guest
// receiving the same snapshot twice must never replay the vibration.
export function impactRumble() {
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
      void vibrate(pad, Math.min(1, hit.strength))
    }
    priorTime = time
    priorSeat = seat
    priorPad = pad?.index ?? -1
  }
}
