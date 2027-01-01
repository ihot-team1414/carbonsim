import type { Alliance } from '../../shared/game'
import { draw } from '../../shared/sim'
import { other } from './measurements'

// Match elapsed time includes the FMS assessment at both horns (§6.4–6.5).
export const autoEnd = 20,
  teleop = 23,
  shift1 = 33,
  endgame = 133,
  horn = 163,
  duration = 166
export type Counts = Record<Alliance, number>
export const zero = (): Counts => ({ blue: 0, red: 0 })

export function firstInactive(autoFuel: Counts, seed: number): Alliance {
  if (autoFuel.blue === autoFuel.red) return draw(seed, 1) < 0.5 ? 'blue' : 'red'
  return autoFuel.blue > autoFuel.red ? 'blue' : 'red'
}

export function period(now: number, firstOff: Alliance) {
  if (now < autoEnd) return { phase: 'Auto', until: autoEnd }
  if (now < teleop) return { phase: 'Auto assessment', until: teleop }
  if (now < shift1) return { phase: 'Transition', until: shift1 }
  if (now < endgame) {
    const shift = Math.floor((now - shift1) / 25)
    return {
      phase: 'Shift ' + (shift + 1),
      off: shift % 2 ? other(firstOff) : firstOff,
      until: shift1 + (shift + 1) * 25,
    }
  }
  if (now < horn) return { phase: 'End game', until: horn }
  if (now < duration) return { phase: 'Final assessment', until: duration }
  return { phase: 'Final', until: duration }
}

export const enabled = (now: number) => now < autoEnd || (now >= teleop && now < horn)
export const active = (side: Alliance, now: number, firstOff: Alliance) =>
  now < horn && period(now, firstOff).off !== side

/** Before the transition the shift order is still private to FMS. After it
 * is announced, adjacent periods can give a Hub one long scoring window. */
export function hubUntil(side: Alliance, now: number, firstOff: Alliance) {
  let until = period(now, firstOff).until
  const live = active(side, now, firstOff)
  if (now >= teleop) {
    while (until < horn && active(side, until, firstOff) === live)
      until = period(until, firstOff).until
  }
  return until
}

// A counter stays enabled for 3 s after the bar goes dark. A just-activated
// Hub can also count a ball that was already inside the hopper.
export function countsAt(side: Alliance, now: number, firstOff: Alliance) {
  if (now >= horn) return now <= duration
  return active(side, now, firstOff) || active(side, now - 3, firstOff)
}

export function lights(now: number, firstOff: Alliance) {
  const bars: Record<string, number> = {}
  const { until, off } = period(now, firstOff)
  for (const side of ['red', 'blue'] as const) {
    const live = side === 'red' ? 0xff2020 : 0x1265ff
    if (enabled(now)) bars[side + '-enabled'] = live
    if (side === off || now >= duration) continue
    const dim = side === 'red' ? 0x6c1215 : 0x082a70
    const warning = until - now <= 3 && !active(side, until, firstOff)
    for (let i = 0; i < 6; i++) {
      const chase =
        now >= teleop && now < shift1 && side === firstOff && Math.floor(now * 10) % 6 === i
      bars[side + '-hub-' + i] =
        now >= horn || chase ? 0xffffff : warning && Math.floor(now * 5) % 2 ? dim : live
    }
  }
  return bars
}
