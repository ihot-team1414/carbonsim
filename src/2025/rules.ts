import { levels, type Alliance, type Level } from './field'

// Seconds from the start of Auto. Robots are disabled during the three-second
// scoring delay and during the three seconds after the final horn.
export const AUTO_SECONDS = 15,
  DELAY_SECONDS = 3,
  TELEOP_SECONDS = 135,
  TELEOP_START = AUTO_SECONDS + DELAY_SECONDS,
  HORN = TELEOP_START + TELEOP_SECONDS,
  MATCH_SECONDS = HORN + 3,
  ENDGAME_START = HORN - 20
export type Phase = 'auto' | 'delay' | 'teleop' | 'endgame' | 'settle' | 'done'
export function phaseAt(t: number): Phase {
  if (t < AUTO_SECONDS - 1e-8) return 'auto'
  if (t < TELEOP_START - 1e-8) return 'delay'
  if (t < ENDGAME_START - 1e-8) return 'teleop'
  if (t < HORN - 1e-8) return 'endgame'
  return t < MATCH_SECONDS - 1e-8 ? 'settle' : 'done'
}
export const enabled = (t: number) => {
  const p = phaseAt(t)
  return p === 'auto' || p === 'teleop' || p === 'endgame'
}
// What the arena timer shows.
export function displayClock(t: number) {
  if (t < AUTO_SECONDS) return AUTO_SECONDS - t
  if (t < TELEOP_START) return TELEOP_SECONDS
  return Math.max(0, HORN - t)
}

// Table 6-2
export const CORAL_POINTS: Record<'auto' | 'teleop', Record<Level, number>> = {
  auto: { L1: 3, L2: 4, L3: 6, L4: 7 },
  teleop: { L1: 2, L2: 3, L3: 4, L4: 5 },
}
export const LEAVE = 3,
  PROCESSOR = 6,
  NET_POINTS = 4,
  PARK = 2,
  SHALLOW = 6,
  DEEP = 12
// Table 6-3
export const MINOR = 2,
  MAJOR = 6
export const CORAL_RP_COUNT = 7,
  BARGE_RP_POINTS = 16,
  COOP_COUNT = 2
export const CORAL_SUPPLY = 60

export type Barge = 'none' | 'park' | 'shallow' | 'deep'
export const BARGE_POINTS: Record<Barge, number> = {
  none: 0,
  park: PARK,
  shallow: SHALLOW,
  deep: DEEP,
}
const zero = (): Record<Level, number> => ({ L1: 0, L2: 0, L3: 0, L4: 0 })

// Coral that settles before Teleop earns Auto points.
export const inAuto = (t: number) => t <= TELEOP_START + 1e-8

// One alliance's official tally. The same table scores all three robots.
export class Tally {
  coral = { auto: zero(), teleop: zero() }
  processor = 0
  net = 0
  leaves = new Set<number>()
  barge: Barge[] = ['none', 'none', 'none']
  fouls = 0
  coop = false
  constructor(readonly side: Alliance) {}
  addCoral(level: Level, t: number) {
    const period = inAuto(t) ? 'auto' : 'teleop'
    this.coral[period][level]++
    return CORAL_POINTS[period][level]
  }
  count(level: Level) {
    return this.coral.auto[level] + this.coral.teleop[level]
  }
  get coralTotal() {
    return levels.reduce((n, l) => n + this.count(l), 0)
  }
  get coralPoints() {
    return levels.reduce(
      (n, l) =>
        n +
        this.coral.auto[l] * CORAL_POINTS.auto[l] +
        this.coral.teleop[l] * CORAL_POINTS.teleop[l],
      0,
    )
  }
  get algaePoints() {
    return this.processor * PROCESSOR + this.net * NET_POINTS
  }
  get leavePoints() {
    return this.leaves.size * LEAVE
  }
  get bargePoints() {
    return this.barge.reduce((n, b) => n + BARGE_POINTS[b], 0)
  }
  get score() {
    return this.leavePoints + this.coralPoints + this.algaePoints + this.bargePoints + this.fouls
  }
  rankingPoints(robots: number) {
    const full = levels.filter((l) => this.count(l) >= CORAL_RP_COUNT).length
    const auto = levels.some((l) => this.coral.auto[l] > 0)
    return {
      auto: this.leaves.size >= robots && auto,
      coral: full === 4 || (this.coop && full === 3),
      barge: this.bargePoints >= BARGE_RP_POINTS,
    }
  }
}
