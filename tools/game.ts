// bun tools/game.ts [seed ...]  (one full 2:15 game per seed)
import { GAME_SECONDS, gameStats } from '../src/game'
import { Traffic } from '../src/traffic'
import { Match, departure, endBase, idOf, launchTime } from '../src/match'
import { defaults, startingBase, type Plan } from '../src/motion'
import { draw, nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'
import { checkRoute, retryThrow, rejoin, type Recording, type Run } from '../src/rejoin'
import { resumeSource } from '../src/recovery'
import { openingTime } from '../src/opening'
import type { Continuation, Impact } from '../src/contacts'

export const seeds = [1, 4, 8, 11, 13, 1414, 1416, 2023]
type Attempt = {
  elapsed: number
  duration: number
  traffic: Traffic
  raw: Plan
  board: Match
  initial?: Continuation
  run: Run
  history: Recording[]
}

// One sustained push can generate several impulses or repeated separation
// and recontact. Group each opponent separately, even across handoffs.
export function encounters(hits: Impact[]) {
  const current = new Map<number, { start: number; end: number; peak: Impact }>()
  const events: { start: number; end: number; peak: Impact }[] = []
  for (const hit of hits) {
    if (hit.time > GAME_SECONDS || hit.impulse <= 4) continue
    const prior = current.get(hit.index)
    if (!prior || hit.time - prior.end > 0.65) {
      const event = { start: hit.time, end: hit.time, peak: hit }
      events.push(event)
      current.set(hit.index, event)
    } else {
      prior.end = hit.time
      if (hit.impulse > prior.peak.impulse) prior.peak = hit
    }
  }
  return events
}

export function game(
  seed: number,
  report?: (attempt: Attempt) => void,
  index = seed ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0,
  slot = 0,
) {
  const recording = zebraMatches[index]
  const team = recording.teams[slot].team
  const traffic = new Traffic(true, recording, team)
  const config = { ...defaults, seed, toss: true }
  const start = startingBase(config)
  let board = new Match()
  let scored = board
  let raw = board.auto(config, start)!
  const epoch = (traffic.now = openingTime(
    seed,
    traffic.replay.at,
    recording.period,
    start,
    traffic.now,
    raw,
  ))
  let elapsed = 0,
    retries = 0
  let initial: Continuation | undefined
  const landings: number[] = []
  const strikes: Impact[] = []
  const turns: number[] = []
  while (elapsed < GAME_SECONDS) {
    const first = traffic.start(raw, 0, board, true, initial?.camera)
    let history!: Recording[]
    const run = checkRoute(
      first,
      traffic.world(),
      0,
      true,
      (data) => (history = data),
      initial,
      board,
    )
    const p = run.plan
    const failed = p.lostThrow || run.impacts?.aligned === false
    const handoff = failed ? p.total : launchTime(p)
    const duration = Math.min(GAME_SECONDS - elapsed, handoff)
    if (!(duration > 0)) throw Error('No simulation time advanced')
    for (const [j, stage] of run.stages.entries()) {
      const stop = Math.min(duration - stage.start, stage.plan.total)
      for (const hit of history[j].contact?.strikes ?? []) {
        if (hit.time <= stop) strikes.push({ ...hit, time: elapsed + stage.start + hit.time })
      }
    }
    report?.({ elapsed, duration, traffic, raw, board, initial, run, history })
    if (!failed) {
      if (
        !p.flight.scored ||
        !Number.isFinite(p.settled) ||
        p.missed ||
        board.scores.has(idOf(p.c))
      )
        throw Error('Invalid delivery')
      // The next drive can already be underway while the last piece bounces.
      // Reserving its node cannot count a score beyond the horn.
      board = board.projected(p)
      if (elapsed + p.settled <= GAME_SECONDS) {
        landings.push(elapsed + p.settled)
        turns.push(idOf(p.c))
        scored = board
      }
    }
    elapsed += handoff
    if (elapsed >= GAME_SECONDS || board.scores.size === 27) break
    traffic.sample(handoff)
    initial = p.historyAt?.(handoff)
    if (failed) {
      retries++
      raw = p.lostThrow ? retryThrow(p) : rejoin(p, board)
    } else {
      raw = board.auto(nextDelivery(resumeSource(p.c)), endBase(p, handoff), departure(p, handoff))!
    }
  }
  const events = encounters(strikes)
  const stats = gameStats(landings)
  const cycles = landings.slice(1).map((t, i) => t - landings[i])
  return {
    seed,
    recording: recording.match,
    team,
    epoch,
    pieces: stats.pieces,
    points: scored.points,
    links: scored.links,
    retries,
    first: landings[0],
    average: stats.average,
    cycles,
    hits: events.length,
    hard: events.filter((e) => e.peak.impulse >= 50).length,
    severe: events.filter((e) => e.peak.impulse >= 100).length,
    impulse: events.reduce((a, b) => a + b.peak.impulse, 0),
    events,
    turns,
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const results = (args.length ? args.map(Number) : seeds).map((seed) => {
    const r = game(seed)
    console.log(JSON.stringify(r))
    return r
  })
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined)
  console.log(
    JSON.stringify({
      games: results.length,
      seconds: GAME_SECONDS,
      meanPieces: mean(results.map((v) => v.pieces)),
      meanCycle: mean(results.flatMap((v) => v.cycles)),
      meanContacts: mean(results.map((v) => v.hits)),
      meanHard: mean(results.map((v) => v.hard)),
      meanPoints: mean(results.map((v) => v.points)),
    }),
  )
}
