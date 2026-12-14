// Headless run of the browser's fixed-step game. A row records when the
// Note crosses the aperture, independent of any scoreboard processing delay.
import { Game2024 } from '../../src/2024/game'
import { MATCH_SECONDS } from '../../src/2024/rules'

const args = process.argv.slice(2)
const seeds = args.filter((arg) => !arg.startsWith('--')).map(Number)
for (const seed of seeds.length ? seeds : [1414]) {
  const game = new Game2024({
    seed,
    traffic: !args.includes('--solo'),
    side: args.includes('--red') ? 'red' : 'blue',
  })
  const launches: number[] = []
  let peak = 0
  for (let i = 0; i < MATCH_SECONDS * 30; i++) {
    const prior = game.supplyPasses + game.passes
    game.step(1 / 30)
    for (let j = prior; j < game.supplyPasses + game.passes; j++) launches.push(game.time)
    peak = Math.max(peak, Math.hypot(game.robot.vx, game.robot.vz))
  }
  const { counts, score, windows, endgame, left } = game.match
  const round = (s: number) => Number(s.toFixed(3))
  console.log(
    JSON.stringify({
      side: game.side,
      seed,
      traffic: game.traffic,
      score,
      counts,
      endgame,
      left,
      passes: game.passes,
      teammatePasses: game.supplyPasses,
      passSeconds30Hz: launches.map(round),
      credits: game.credits.map(round),
      peakSpeed30Hz: round(peak),
      windows: windows.map((w) => ({ start: round(w.start), shotOffsets: w.shots.map(round) })),
    }),
  )
}
