// Headless run of the browser's fixed-step game. A row records when the
// Note crosses the aperture, independent of any scoreboard processing delay.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, type Defense } from '../../src/2024/game'
import { strategies, defaultHome, defaultRival, roleNames } from '../../src/2024/strategy'
import { X } from '../../src/2024/field'
import { MATCH_SECONDS, AUTO_SECONDS } from '../../src/2024/rules'

await loadPhysics()

const args = process.argv.slice(2)
const seeds = args.filter((arg) => !arg.startsWith('--')).map(Number)
const modes: Defense[] = [
  ...strategies,
  'flex',
  'contain',
  'press',
  'source',
  'raid',
  'off',
  'mixed',
]
const selection = (prefix: string) =>
  modes.find((mode) => args.includes(prefix + (mode === 'off' ? 'open' : mode)))
// Keep legacy single-mode commands symmetric. --rival-* overrides one side.
const homeDefense = selection('--')
const role =
  (Object.keys(roleNames) as (keyof typeof roleNames)[]).find((r) => args.includes('--' + r)) ??
  'cleanup'
const defense =
  args.includes('--rival-random') || args.includes('--rival-adaptive')
    ? 'random'
    : (selection('--rival-') ?? homeDefense ?? defaultRival)
for (const seed of seeds.length ? seeds : [1414]) {
  const game = new Game2024({
    seed,
    equalRobots: args.includes('--equal'),
    passVision: args.includes('--previous-passes') ? 'previous' : 'area',
    comms: args.includes('--noisy') ? 'noisy' : args.includes('--instant') ? 'instant' : 'classic',
    difficulty: args.includes('--overpowered') ? 'overpowered' : 'standard',
    defense,
    homeDefense: args.includes('--adaptive') ? 'adaptive' : (homeDefense ?? defaultHome(role)),
    role,
    traffic: !args.includes('--solo'),
    side: args.includes('--red') ? 'red' : 'blue',
  })
  const launches: number[] = []
  let peak = 0,
    dry = 0
  for (let i = 0; i < MATCH_SECONDS * 30; i++) {
    const prior = game.supplyPasses + game.passes
    game.step(1 / 30)
    for (let j = prior; j < game.supplyPasses + game.passes; j++) launches.push(game.time)
    if (
      game.role === 'cleanup' &&
      game.time > AUTO_SECONDS &&
      game.time < MATCH_SECONDS - 4.8 &&
      !game.held &&
      !game.notes.some((n) => n.state === 'floor' && X(game.side, n.x) < 5.25)
    )
      dry += 1 / 30
    peak = Math.max(peak, Math.hypot(game.robot.vx, game.robot.vz))
  }
  const { counts, score, windows, endgame, left, leaves } = game.match
  const rival = game.away
  const round = (s: number) => Number(s.toFixed(3))
  const teleop = game.credits.filter((t) => t > AUTO_SECONDS)
  const shots = (target: 'speaker' | 'amp') => {
    const attempts = game.launches.filter((l) => l.target === target)
    return { attempts: attempts.length, misses: attempts.filter((l) => !l.scored).length }
  }
  console.log(
    JSON.stringify({
      side: game.side,
      role: game.role,
      passVision: game.passVision,
      comms: game.comms,
      equalRobots: game.equalRobots,
      difficulty: game.difficulty,
      radio: game.home.radio && {
        sent: game.home.radio.sent,
        lost: game.home.radio.lost,
        meanMs: game.home.radio.received
          ? round((1000 * game.home.radio.delay) / game.home.radio.received)
          : undefined,
      },
      defense: game.defense,
      homeDefense: game.homeDefense,
      policy: game.home.policy,
      scouting: game.scout && {
        lastRead: game.scout.estimate,
        finalPlay: game.home.tactic,
        finalRole: game.home.role,
        switches: game.scout.switches.map((c) => ({ ...c, at: round(c.at) })),
      },
      leadSteals: game.home.takeaways[0],
      shift: game.home.shift,
      margin: rival && score - rival.match.score,
      earned: score - game.match.foulPoints,
      conceded: rival?.match.foulPoints,
      aimContact: round(game.home.aimContact),
      feedsContested: game.home.feedsContested,
      foulPoints: game.match.foulPoints,
      parks: game.match.parks,
      ensembleAwarded: game.match.ensembleAwarded,
      calls: game.referee.calls.map((c) => ({ ...c, time: round(c.time) })),
      steals: game.home.steals,
      opponent: rival && {
        side: rival.side,
        comms: rival.comms,
        tactic: rival.tactic,
        policy: rival.policy,
        shift: rival.shift,
        score: rival.match.score,
        earned: rival.match.score - rival.match.foulPoints,
        aimContact: round(rival.aimContact),
        feedsContested: rival.feedsContested,
        foulPoints: rival.match.foulPoints,
        parks: rival.match.parks,
        ensembleAwarded: rival.match.ensembleAwarded,
        counts: rival.match.counts,
        passes: rival.passes,
        credits: rival.credits.map(round),
        windows: rival.match.windows.map((w) => ({
          start: round(w.start),
          shotOffsets: w.shots.map(round),
        })),
        leaves: rival.match.leaves,
        endgame: rival.match.endgame,
        steals: rival.steals,
        interceptions: rival.launches.filter((l) => l.intercepted).length,
        handoffs: rival.launches.filter(
          (l) => l.target === 'pass' && !l.intercepted && l.receivedBy === 'R1',
        ).length,
      },
      screens: game.screens,
      interceptions: game.launches.filter((l) => l.intercepted).length,
      emptyWingSeconds30Hz: game.role === 'cleanup' ? round(dry) : undefined,
      handoffs: game.received,
      movingSpeaker: game.movingGoals,
      misses: game.misses,
      shots: { speaker: shots('speaker'), amp: shots('amp') },
      notePoints: game.match.notePoints,
      teleopGaps: teleop.slice(1).map((t, i) => round(t - teleop[i])),
      seed,
      traffic: game.traffic,
      score,
      counts,
      endgame,
      left,
      leaves,
      passes: game.passes,
      teammatePasses: game.supplyPasses,
      passSeconds30Hz: launches.map(round),
      credits: game.credits.map(round),
      peakSpeed30Hz: round(peak),
      windows: windows.map((w) => ({ start: round(w.start), shotOffsets: w.shots.map(round) })),
    }),
  )
}
