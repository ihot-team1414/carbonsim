import type { Plan } from '../src/2023/motion'

/** A plan whose robot goes its own way. What it holds goes with it. */
export function moved<P extends Pick<Plan, 'sample'>>(p: P, sample: (t: number) => unknown): P {
  return { ...p, sample, robot: sample }
}
