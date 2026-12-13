// The teleoperated period is measured on the simulation clock. The first
// score is a partial cycle since we start at a loading station.
export const GAME_SECONDS = 135

// Each new command has its own scrub clock, including a retry or redirect.
// Keep 1414's settlement times on a continuous clock. A handoff can
// precede the last rebound and a match can span more than one grid.
export class GameClock {
  private start = 0
  private landings: number[] = []
  private nodes = new Set<number>()

  reset(t = 0) {
    this.start = -t
    this.landings = []
    this.nodes.clear()
  }

  nextGrid() {
    // The same physical node can score again. Keep the current and previous
    // period, including a score exactly on the horn. Earlier playback is
    // restored from its own bookmark.
    this.nodes.clear()
    this.landings = this.landings.filter(time => time >= this.start - 2 * GAME_SECONDS)
  }

  advance(seconds: number) {
    this.start += seconds
  }

  timeAt(t: number) {
    return this.start + t
  }

  record(node: number, settled: number) {
    if (this.nodes.has(node) || !Number.isFinite(settled)) return
    this.nodes.add(node)
    this.landings.push(this.timeAt(settled))
  }

  bookmark() {
    const start = this.start
    const landings = this.landings.slice()
    const nodes = new Set(this.nodes)
    return () => {
      this.start = start
      this.landings = landings.slice()
      this.nodes = new Set(nodes)
    }
  }

  read(t: number, node = -1, settled = Infinity) {
    const times = node >= 0 && !this.nodes.has(node) && settled <= t
      ? [...this.landings, this.timeAt(settled)]
      : this.landings
    return periodStats(times, this.timeAt(t))
  }
}

// Auto keeps driving across consecutive 2:15 periods.
// Rebuild the displayed period from the cursor so seeking either way across
// a horn neither double counts the rebound nor erases earlier settlements.
export function periodStats(landings: readonly number[], elapsed: number) {
  const now = Math.max(0, elapsed)
  const period = Math.max(1, Math.ceil(now / GAME_SECONDS))
  const start = (period - 1) * GAME_SECONDS
  const times = landings
    .filter(t => (period === 1 ? t >= 0 : t > start) && t <= now)
    .map(t => t - start)
  const current = gameStats(times, now - start)
  const previous = period === 1 ? undefined : landings.filter(
    t => t <= start && (period === 2 ? t >= 0 : t > start - GAME_SECONDS),
  ).length
  // The first delivery can be a partial trip. Project from the first
  // settlement using measured complete cycles. A late return should lower
  // the projection even before the next successful delivery.
  const { pieces, average, remaining } = current
  const pace = !remaining ? pieces : average && average > 0
    ? 1 + (GAME_SECONDS - times[0]) /
        Math.max(average, (now - start - times[0]) / pieces)
    : undefined
  return { ...current, period, previous, pace }
}

export function gameStats(landings: readonly number[], elapsed = GAME_SECONDS) {
  const limit = Math.min(elapsed, GAME_SECONDS)
  let pieces = 0
  while (pieces < landings.length && landings[pieces] <= limit) pieces++
  const cycles = Math.max(0, pieces - 1)
  const time = cycles ? landings[pieces - 1] - landings[0] : 0
  return {
    pieces,
    cycles,
    time,
    average: cycles ? time / cycles : undefined,
    last: cycles ? landings[pieces - 1] - landings[pieces - 2] : undefined,
    remaining: Math.max(0, GAME_SECONDS - elapsed),
  }
}
