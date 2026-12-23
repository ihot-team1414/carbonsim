import { periodEvents, SimClock } from '../../shared/sim/time'

// The teleoperated period is measured on the simulation clock. The first
// score is a partial cycle since we start at a loading station.
export const GAME_SECONDS = 135

// Each new command has its own scrub clock, including a retry or redirect.
// Keep 1414's settlement times on a continuous clock. A handoff can
// precede the last rebound and a match can span more than one grid.
export class GameClock extends SimClock {
  private landings: { node: number; time: number }[] = []
  private nodes = new Set<number>()

  override reset(t = 0) {
    super.reset(t)
    this.landings = []
    this.nodes.clear()
  }

  nextGrid() {
    // The same physical node can score again. Keep the current and previous
    // period, including a score exactly on the horn. Earlier playback is
    // restored from its own bookmark.
    this.nodes.clear()
    this.landings = this.landings.filter(({ time }) => time >= this.timeAt() - 2 * GAME_SECONDS)
  }

  record(node: number, settled: number) {
    if (this.nodes.has(node) || !Number.isFinite(settled)) return
    this.nodes.add(node)
    this.landings.push({ node, time: this.timeAt(settled) })
  }
  /** A piece fell off its node, or a robot took it back. */
  forget(node: number) {
    if (!this.nodes.delete(node)) return
    this.landings.splice(
      this.landings.findLastIndex((landing) => landing.node === node),
      1,
    )
  }

  override bookmark() {
    const restore = super.bookmark()
    const landings = this.landings.slice()
    const nodes = new Set(this.nodes)
    return () => {
      restore()
      this.landings = landings.slice()
      this.nodes = new Set(nodes)
    }
  }

  /** `landed` lists nodes and times that the current command adds, on its clock. */
  read(t: number, ...landed: (readonly [node: number, settled: number])[]) {
    const times = this.landings.map(({ time }) => time)
    for (const [node, settled] of landed)
      if (!this.nodes.has(node) && settled <= t) times.push(this.timeAt(settled))
    return periodStats(times, this.timeAt(t))
  }
}

// Auto keeps driving across consecutive 2:15 periods.
// Rebuild the displayed period from the cursor so seeking either way across
// a horn neither double counts the rebound nor erases earlier settlements.
export function periodStats(landings: readonly number[], elapsed: number) {
  const { times, period, previous, elapsed: local } = periodEvents(landings, elapsed, GAME_SECONDS)
  const current = gameStats(times, local)
  // The first delivery can be a partial trip. Project from the first
  // settlement using measured complete cycles. A late return should lower
  // the projection even before the next successful delivery.
  const { pieces, average, remaining } = current
  const pace = !remaining
    ? pieces
    : average && average > 0
      ? 1 + (GAME_SECONDS - times[0]) / Math.max(average, (local - times[0]) / pieces)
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
