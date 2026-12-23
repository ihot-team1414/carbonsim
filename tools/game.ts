// bun tools/game.ts [--allies=0|1] [--pickup=...] [seed[:recording[:slot]] ...]
import { loadPhysics } from '../shared/physics/rigid'
import { GAME_SECONDS, gameStats } from '../src/2023/game'
import type { GridAgreement } from '../src/2023/agreement'
import { Traffic } from '../src/2023/traffic'
import { Match, departure, endBase, idOf, launchTime, type Placement } from '../src/2023/match'
import { defaults, startingBase, type Config, type Plan } from '../src/2023/motion'
import { draw, nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { checkRoute, retryThrow, rejoin, type Recording, type Run } from '../src/2023/rejoin'
import { resumeSource, retryMiss } from '../src/2023/recovery'
import { openingTime } from '../src/2023/opening'
import type { Continuation, Impact } from '../src/2023/contacts'

// Planning runs the physics, so have it ready for whoever imports this.
await loadPhysics()

export const seeds = [1, 4, 8, 11, 13, 1414, 1416, 2023]
const pickups = {
  mixed: { source: 'low', side: -1, toss: true },
  chute: { source: 'low', side: -1, toss: false },
  shelf: { source: 'high', side: -1, toss: true },
  front: { source: 'floor', side: 1, toss: true },
  rear: { source: 'floor', side: -1, toss: true },
} satisfies Record<string, Pick<Config, 'source' | 'side' | 'toss'>>
type Pickup = keyof typeof pickups

type Attempt = {
  grid: number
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

// Score by settlement, even when the next drive starts while a piece is
// bouncing. Credit a link once, to the robot whose placement completes it.
type Delivery = { time: number; placement: Placement; grid?: number }
export function allianceTotals(deliveries: Delivery[], agreement?: GridAgreement, starts = [0]) {
  const practice = starts.map((start, i) => ({
    grid: i + 1,
    start,
    end: starts[i + 1] ?? GAME_SECONDS,
    board: new Match(agreement),
    ownPieces: 0,
    teammatePieces: 0,
    ownPoints: 0,
    teammatePoints: 0,
    fullAt: undefined as number | undefined,
  }))
  let ownPoints = 0,
    teammatePoints = 0,
    links = 0,
    alliancePieces = 0
  const teammateTurns = []
  const ownTurns = []
  for (const { time, placement, grid = 1 } of [...deliveries].sort((a, b) => a.time - b.time)) {
    if (time > GAME_SECONDS) break
    const current = practice[grid - 1]
    if (!current || time < current.start || time > current.end) throw Error('Invalid practice grid')
    const { board } = current
    const node = idOf(placement)
    if (!board.canScore(node, placement.teammate?.team))
      throw Error('Score outside assigned column')
    if (board.scores.has(node)) throw Error('Duplicate score at node ' + node)
    const { total, bonus } = board.gain(placement)
    board.scores.set(node, placement)
    // A final settlement at the horn can complete a grid even though
    // there is no time left for the next practice loop to replenish it.
    if (current.fullAt === undefined && board.full) current.fullAt = time
    links += bonus / 5
    alliancePieces++
    if (placement.teammate) {
      const { team, source } = placement.teammate
      teammatePoints += total
      current.teammatePieces++
      current.teammatePoints += total
      teammateTurns.push({ time, grid, team, source, piece: placement.piece, node, points: total })
    } else {
      ownPoints += total
      current.ownPieces++
      current.ownPoints += total
      ownTurns.push({ time, grid, node, piece: placement.piece, points: total })
    }
  }
  const grids = practice.map(({ board, ...stats }) => ({
    ...stats,
    full: board.full,
    points: board.points,
    links: board.links,
  }))
  return {
    ownPoints,
    teammatePoints,
    alliancePoints: ownPoints + teammatePoints,
    teammatePieces: teammateTurns.length,
    alliancePieces,
    links,
    fullGrids: grids.filter((g) => g.full).length,
    gridResets: grids.length - 1,
    grids,
    ownTurns,
    teammateTurns,
  }
}

export function game(
  seed: number,
  report?: (attempt: Attempt) => void,
  index = seed ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0,
  slot = 0,
  pickup: Pickup = 'mixed',
  startTime?: number,
  moveArmWhileDriving = true,
  teammateScoring = false,
) {
  const recording = zebraMatches[index]
  const team = recording.teams[slot].team
  const traffic = new Traffic(true, recording, team, teammateScoring)
  const config = { ...defaults, seed, ...pickups[pickup], moveArmWhileDriving }
  const start = startingBase(config)
  // What counts, and what the next plan may aim for. They differ while a piece
  // that was just let go is still on its way to rest.
  let board = new Match(traffic.agreement),
    open = board
  const deliveries: Delivery[] = []
  const gridStarts = [0]
  let raw = board.auto(config, start)!
  // For paired simulations, hold the recording clock fixed even if an
  // earlier release changes the length of the first planned cycle.
  const epoch = (traffic.now =
    startTime ?? openingTime(seed, traffic.replay.at, recording.period, start, traffic.now, raw))
  let elapsed = 0,
    retries = 0,
    fallbackPieces = 0,
    fallen = 0
  let initial: Continuation | undefined
  const landings: number[] = []
  const strikes: Impact[] = []
  const turns: number[] = []
  while (elapsed < GAME_SECONDS) {
    const first = traffic.start(raw, 0, open, true, initial?.camera)
    let history!: Recording[]
    const run = checkRoute(
      first,
      traffic.world(open),
      0,
      true,
      (data) => (history = data),
      initial,
      open,
    )
    const p = run.plan
    const failed = p.lostThrow || p.missed || run.impacts?.aligned === false
    let handoff = failed ? p.total : launchTime(p)
    if (handoff < p.total && board.at(p, handoff).remaining <= 1) handoff = p.total
    const duration = Math.min(GAME_SECONDS - elapsed, handoff)
    if (!(duration > 0)) throw Error('No simulation time advanced')
    for (const [j, stage] of run.stages.entries()) {
      const stop = Math.min(duration - stage.start, stage.plan.total)
      for (const hit of history[j].contact?.strikes ?? []) {
        if (hit.time <= stop) strikes.push({ ...hit, time: elapsed + stage.start + hit.time })
      }
    }
    const grid = gridStarts.length
    report?.({ grid, elapsed, duration, traffic, raw, board: open, initial, run, history })
    // Partners can finish a delivery while 1414 waits, misses, or retries.
    for (const { time, placement } of p.teammateScores ?? [])
      if (time <= duration) deliveries.push({ time: elapsed + time, placement, grid })
    board = board.withTeammates(p, duration)
    // The field counts a piece in whichever run it comes to rest, often after
    // the robot has already set off for the next one.
    const { credited, lost } = board.recordLandings(p, duration)
    for (const gone of lost)
      deliveries.splice(
        deliveries.findLastIndex((d) => d.grid === grid && idOf(d.placement) === idOf(gone)),
        1,
      )
    for (const { time, placement } of credited) {
      landings.push(elapsed + time)
      turns.push(idOf(placement))
      deliveries.push({ time: elapsed + time, placement, grid })
      if (p.c.preferredPickup) fallbackPieces++
    }
    if (!failed && handoff >= p.total && !p.flight.scored) fallen++
    elapsed += handoff
    if (elapsed >= GAME_SECONDS) break
    // The practice grid is replenished only after our final piece has
    // settled. Keep the match clock, replay, observations and drive alive.
    const { full } = board
    if (full) {
      gridStarts.push(elapsed)
      board = new Match(traffic.agreement)
    }
    traffic.sample(handoff)
    const { camera, peers, allies, field } = p.historyAt!(handoff)!
    initial = { camera, peers, allies, field, clearGrid: full }
    open = failed ? board : board.projected(p, handoff)
    if (failed) {
      retries++
      raw = p.lostThrow
        ? retryThrow(p)
        : run.impacts?.aligned === false
          ? rejoin(p, board)
          : retryMiss(p)
    } else {
      // Whatever was just let go has its node to itself until it settles.
      const next = nextDelivery(resumeSource(p.c))
      const from = [endBase(p, handoff), departure(p, handoff)] as const
      // With every node taken but the last not counted yet, aim for that one again.
      raw = (open.auto(next, ...from) ?? (open = board).auto(next, ...from))!
    }
  }
  const events = encounters(strikes)
  const totals = allianceTotals(deliveries, traffic.agreement, gridStarts)
  const stats = gameStats(landings)
  const cycles = landings.slice(1).map((t, i) => t - landings[i])
  return {
    seed,
    pickup,
    recording: recording.match,
    team,
    epoch,
    pieces: stats.pieces,
    fallbackPieces,
    teammateScoring,
    agreement: traffic.agreement,
    points: totals.alliancePoints,
    ...totals,
    retries,
    fallen,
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

export function gameCase(spec: string) {
  const [seed, index, slot] = spec.split(':').map(Number)
  if (
    !/^\d+(?::\d+){0,2}$/.test(spec) ||
    seed > 0xffffffff ||
    (index !== undefined && !zebraMatches[index]) ||
    (slot !== undefined && !zebraMatches[index].teams[slot])
  )
    throw Error(
      `Invalid case "${spec}". Use a 32-bit seed with optional zero-based recording and team slot, e.g. 37:0:2.`,
    )
  return { seed, index, slot }
}

export function gameOptions(args: string[]) {
  const flag = args.find((arg) => arg.startsWith('--allies='))
  if (flag && flag !== '--allies=0' && flag !== '--allies=1')
    throw Error('Choose --allies=0 or --allies=1')
  if (flag) args = args.filter((arg) => arg !== flag)
  const name = args[0]?.startsWith('--pickup=') ? args[0].slice('--pickup='.length) : undefined
  if (name !== undefined && !Object.hasOwn(pickups, name))
    throw Error('Choose a pickup with --pickup=' + Object.keys(pickups).join('|'))
  const pickup = (name ?? 'mixed') as Pickup
  if (name !== undefined) args = args.slice(1)
  const cases = (args.length ? args : seeds.map(String)).map(gameCase)
  return { pickup, cases, teammateScoring: flag !== '--allies=0' }
}

if (import.meta.main) {
  const { pickup, cases, teammateScoring } = gameOptions(process.argv.slice(2))
  const results = cases.map(({ seed, index, slot }) => {
    const r = game(seed, undefined, index, slot, pickup, undefined, true, teammateScoring)
    console.log(JSON.stringify(r))
    return r
  })
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined)
  console.log(
    JSON.stringify({
      games: results.length,
      pickup,
      teammateScoring,
      seconds: GAME_SECONDS,
      meanPieces: mean(results.map((v) => v.pieces)),
      meanTeammatePieces: mean(results.map((v) => v.teammatePieces)),
      meanAlliancePieces: mean(results.map((v) => v.alliancePieces)),
      meanFullGrids: mean(results.map((v) => v.fullGrids)),
      meanFallbackPieces: mean(results.map((v) => v.fallbackPieces)),
      meanCycle: mean(results.flatMap((v) => v.cycles)),
      meanContacts: mean(results.map((v) => v.hits)),
      meanHard: mean(results.map((v) => v.hard)),
      meanSevere: mean(results.map((v) => v.severe)),
      meanPoints: mean(results.map((v) => v.points)),
      meanOwnPoints: mean(results.map((v) => v.ownPoints)),
      meanTeammatePoints: mean(results.map((v) => v.teammatePoints)),
      meanAlliancePoints: mean(results.map((v) => v.alliancePoints)),
    }),
  )
}
