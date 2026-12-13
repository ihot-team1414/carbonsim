// The teleoperated period is measured on the simulation clock. The first
// score is a partial cycle since we start at a loading station.
export const GAME_SECONDS = 135

// Each new command has its own scrub clock, including a retry or redirect.
// Keep settled times on the grid's continuous clock, independent of which
// traffic recording is playing. A handoff can precede the last rebound.
export class GameClock {
  private start = 0
  private landings = new Map<number, number>()

  reset(t = 0) {
    this.start = -t
    this.landings.clear()
  }

  advance(seconds: number) {
    this.start += seconds
  }

  record(node: number, settled: number) {
    if (!this.landings.has(node)) this.landings.set(node, this.start + settled)
  }

  read(t: number, node = -1, settled = Infinity) {
    const times = [...this.landings.values()]
    if (node >= 0 && !this.landings.has(node)) times.push(this.start + settled)
    return gameStats(times, this.start + t)
  }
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
