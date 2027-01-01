import { frameAt, rate } from '../../shared/trial'
import type { Flight } from '../../shared/trial/flights'
import type { Encounter } from '../../shared/trial/trajectories'

export type FlightSelection = { flights: Flight[]; impact?: Encounter }

/** A paused inspection uses the measured tick, including both sides of a
 * collision. Never extrapolate outside the interval shared by the pieces. */
export function inspectFrame(selection: FlightSelection, time: number) {
  const step = frameAt(time)
  const { flights, impact } = selection
  if (
    !flights.length ||
    flights.some((f) => step < f.firstStep || step >= f.firstStep + f.samples.length)
  )
    return
  const atImpact = !!impact && frameAt(impact.peakS) === step
  const span = Math.round(0.4 * rate)
  const pieces = flights.map(({ piece, firstStep, samples }) => {
    const i = step - firstStep
    const { position, velocity, spin } = samples[i]
    return {
      id: piece,
      position,
      speed: Math.hypot(...velocity),
      before: atImpact && i > 0 ? Math.hypot(...samples[i - 1].velocity) : undefined,
      spin: Math.hypot(...spin),
      past: samples.slice(Math.max(0, i - span), i + 1).map((s) => s.position),
      future: samples.slice(i, i + span + 1).map((s) => s.position),
    }
  })
  return { time: step / rate, pieces, impact, atImpact }
}
export type FlightInspection = NonNullable<ReturnType<typeof inspectFrame>>
