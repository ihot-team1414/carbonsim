import { draw } from '../../shared/sim'
import type { Defense, Role } from './types'

export const strategies = ['double', 'steal', 'single'] as const
export type Strategy = (typeof strategies)[number]
export const isStrategy = (mode: Defense): mode is Strategy =>
  mode === 'double' || mode === 'steal' || mode === 'single'
export const specialist = { double: 'stage', steal: 'defender', single: 'defender' } as const
export function rolesFor(mode: Defense): readonly Role[] {
  if (isStrategy(mode)) return ['cleanup', mode === 'steal' ? 'cycler' : 'passer', specialist[mode]]
  return mode === 'flex' || mode === 'contain' || mode === 'press'
    ? ['cleanup', 'passer', 'defender']
    : ['cleanup', 'passer']
}

// A change of strategy keeps the driver in the equivalent roster slot.
export function roleFor(mode: Defense, requested: string): Role {
  const jobs = rolesFor(mode)
  if (requested === 'cleanup') return requested
  if (requested === 'passer' || requested === 'cycler') return jobs[1]
  if (requested === 'defender' || requested === 'stage') return jobs[2] ?? 'passer'
  return 'cleanup'
}
export const strategyNames = {
  double: 'Double passing',
  steal: 'Note stealing',
  single: 'Single + defense',
}
export const roleNames = {
  cleanup: 'Cleanup',
  passer: 'Passer',
  stage: 'Stage passer',
  cycler: 'Note stealer',
  defender: 'Defender',
}
export const roleName = (mode: Defense, role: Role) =>
  mode === 'steal' && role === 'cleanup'
    ? 'Cleanup cycler'
    : role === 'passer' && isStrategy(mode)
      ? 'Rail passer'
      : roleNames[role]

export const openingStrategy = (mode: Defense | 'adaptive'): Defense =>
  mode === 'adaptive' ? 'double' : mode

export const defaultHome = (role: Role): Strategy =>
  role === 'cycler' ? 'steal' : role === 'defender' ? 'single' : 'double'
export const defaultRival = 'random'
export const rivalOpening = (seed: number) =>
  (['double', 'single', 'steal'] as const)[Math.floor(3 * draw(seed, 71200))]
export function nextRole(mode: Defense, role: Role): Role {
  if (!isStrategy(mode))
    return role === 'defender' ? role : role === 'cleanup' ? 'passer' : 'cleanup'
  const roles = rolesFor(mode)
  return roles[(roles.indexOf(role) + 1) % roles.length]
}

// Each index selects a small set of coupled controller parameters for one job.
// All three pilots use the same policy table on either color and roster.
export type Variant = 0 | 1 | 2
export type Policy = Readonly<{
  cleanup: Variant
  passer: Variant
  specialist: Variant
  intercept?: Variant
  // 0 or absent keeps the original cycler. See tools/2024/challenge.ts.
  challenge?: Variant
  coordination?: Variant
}>
export const baseline: Record<Strategy, Policy> = {
  double: { cleanup: 0, passer: 0, specialist: 0 },
  steal: { cleanup: 0, passer: 0, specialist: 0 },
  single: { cleanup: 0, passer: 0, specialist: 1 },
}
// The keys follow roster order. In Note stealing, passer tunes the second
// cycler and specialist tunes the rail guard. See docs/2024.md for the
// earlier self-play rounds and the two-cycler lineup trials.
export const trained: Record<Strategy, Policy> = {
  double: { cleanup: 2, passer: 0, specialist: 2 },
  steal: { cleanup: 1, passer: 1, specialist: 2, intercept: 1, challenge: 2, coordination: 1 },
  single: { cleanup: 1, passer: 1, specialist: 2 },
}
export const cleanupProfiles = [
  { wait: 0.5, exposure: 0.55, settle: 1.48 },
  { wait: 0.12, exposure: 0.32, settle: 0.72 },
  { wait: 1.35, exposure: 0.95, settle: 1.8 },
] as const
export const passProfiles = [
  { depth: 0.21, spread: 0, approach: 2.7 },
  { depth: 0.11, spread: -0.19, approach: 3.1 },
  { depth: 0.44, spread: 0.34, approach: 2.85 },
] as const
export const guardProfiles = [
  { duration: 2.45, reset: 5.5, reach: 5.93 },
  { duration: 1.55, reset: 4.2, reach: 6.3 },
  { duration: 3.05, reset: 6.3, reach: 5.45 },
] as const
export const cycleProfiles = [
  { wait: 2.8, edge: 3.35, carry: 5 },
  { wait: 1.1, edge: 3.7, carry: 3.5 },
  { wait: 4.2, edge: 3.07, carry: 7.5 },
] as const
