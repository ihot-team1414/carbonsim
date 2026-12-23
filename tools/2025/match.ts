// Play complete REEFSCAPE matches without a browser.
//
//   bun tools/2025/match.ts [seeds] [--traffic=0|1] [--side=blue|red] [--json=path]
//                           [--feed=stock|call]
//
// `--feed=call` has the human player drop one Coral only after 1414 turns
// toward the bay, instead of keeping two on the carpet.
//
// `seeds` is a count (20 plays seeds 1 to 20), a range (5-9) or a list (3,8,21).
// `--seed=14` plays that seed alone.
// With --json, the file holds the first seed at 60 Hz for offline rendering:
//
// {
//   "schema": 1,
//   "seed": 1, "side": "blue", "traffic": true, "rate": 60,
//   "field": { "length": 17.54, "width": 8.05 },      metres
//   "axes": "X blue wall to red wall, Y up, Z toward the scoring table",
//   "robots": [{ "name": "1414", "side": "blue", "half": 0.438 }, ...],
//   "frames": [{
//     "t": 0.0167,                       seconds from the start of Auto
//     "phase": "auto", "score": [0, 0],  1414's alliance first
//     "robots": [[x, y, z, yaw, pitch, mast], ...]
//         metres and radians. yaw turns +X toward +Z. y is the height of the
//         robot origin. Positive pitch is nose down about the robot's y axis.
//         mast is the height of a simplified robot's lift, 0 for 1414.
//     "atoll": {
//       "elevator": Pz in metres, "arm": rad, "intake": rad from the floor
//       pose, "climber": rad from pulled in, "rollers": -1|0|1, "tool": -1|0|1,
//       "climb": 0 to 1 through the pull, "cage": index of the held Cage or -1.
//           A held Cage leans toward robot +x by climb * cage_lean_deg on top
//           of the robot's own pitch. Its chain stays plumb.
//       "modules": [[steer rad, drive roll rad], ...]  FL FR RL RR.
//           steer is measured from robot +x toward the robot's right side.
//     },
//     "coral": [[id, state, x, y, z, dx, dy, dz], ...]  centre and bore axis
//     "algae": [[id, state, x, y, z], ...]              centre
//     "cages": [[x, z], ...]                            blue 0-2, red 0-2
//   }, ...],
//   "actions": [...], "events": [...]
// }
//
// Coral states index into ["chute","flight","floor","held","exit","seating",
// "scored","trough"], Algae states into ["reef","mark","floor","flight",
// "held","net","player"]. Robot frame: +x intake, +y left, +z up.
import { writeFileSync } from 'node:fs'
import { Game2025 } from '../../src/2025/game'
import { LENGTH, WIDTH, levels } from '../../src/2025/field'

const coralStates = ['chute', 'flight', 'floor', 'held', 'exit', 'seating', 'scored', 'trough']
const algaeStates = ['reef', 'mark', 'floor', 'flight', 'held', 'net', 'player']
const args = process.argv.slice(2)
const flag = (name: string) =>
  args.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3)
const spec = flag('seed') ? flag('seed') + ',' : (args.find((a) => !a.startsWith('--')) ?? '10')
const seeds = spec.includes(',')
  ? spec.split(',').filter(Boolean).map(Number)
  : spec.includes('-')
    ? (() => {
        const [a, b] = spec.split('-').map(Number)
        return Array.from({ length: b - a + 1 }, (_, i) => a + i)
      })()
    : Array.from({ length: Number(spec) }, (_, i) => i + 1)
if (!seeds.length || seeds.some((s) => !Number.isInteger(s))) throw new Error('Bad seeds: ' + spec)
const traffic = flag('traffic') !== '0'
const side = flag('side') === 'red' ? 'red' : 'blue'
const feed = flag('feed') === 'call' ? 'call' : 'stock'
const json = flag('json')
const r4 = (x: number) => Math.round(x * 10000) / 10000

function frame(g: Game2025) {
  const { robot, pieces } = g
  const h = robot.hang
  return {
    t: r4(g.time),
    phase: g.phase,
    score: [g.tally.score, g.away?.score ?? 0],
    robots: [
      [robot.body.x, robot.rise, robot.body.z, robot.body.yaw, h?.pitch ?? 0, 0].map(r4),
      ...g.peers.map((p) => [p.body.x, p.climb * 0.3, p.body.z, p.body.yaw, 0, p.mast].map(r4)),
    ],
    atoll: {
      elevator: r4(robot.lift.elevator.q),
      arm: r4(robot.lift.arm.q),
      intake: r4(robot.intake.q),
      front: r4(robot.front),
      jaw: r4(robot.jaw),
      climber: r4(robot.hooks.q),
      climb: r4(robot.climb),
      cage: robot.climbing === 'no' ? -1 : g.cages.at[g.side].indexOf(g.nearestCage(robot.body)),
      rollers: robot.rollers,
      tool: robot.wheels,
      modules: g.modules.map((m) => [r4(m.angle), r4(m.roll)]),
    },
    coral: pieces.coral.map((c) => [
      c.id,
      coralStates.indexOf(c.state),
      ...[c.x, c.y, c.z, c.dir.x, c.dir.y, c.dir.z].map(r4),
    ]),
    algae: pieces.algae.map((a) => [a.id, algaeStates.indexOf(a.state), r4(a.x), r4(a.y), r4(a.z)]),
    cages: [...g.cages.at.blue, ...g.cages.at.red].map((c) => [r4(c.x), r4(c.z)]),
  }
}

const quantile = (list: number[], q: number) => {
  if (!list.length) return NaN
  const s = [...list].sort((a, b) => a - b)
  const i = (s.length - 1) * q
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1)
}
const mean = (list: number[]) => list.reduce((n, x) => n + x, 0) / Math.max(1, list.length)
const fixed = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '-')

const table = []
const cycles: number[] = [],
  balls: number[] = []
for (const [n, seed] of seeds.entries()) {
  const game = new Game2025({ seed, traffic, side, feed })
  const frames = json && !n ? [frame(game)] : undefined
  while (game.phase !== 'done') {
    game.step(1 / 60)
    frames?.push(frame(game))
  }
  // Teleop only. The first piece after the delay includes disabled time.
  const teleop = game.actions.filter((a, i) => a.time > 18 && (game.actions[i - 1]?.time ?? 0) > 18)
  const coral = teleop.filter((a) => a.kind === 'coral').map((a) => a.seconds),
    algae = teleop.filter((a) => a.kind === 'net' || a.kind === 'processor').map((a) => a.seconds)
  cycles.push(...coral)
  balls.push(...algae)
  const t = game.tally
  const placed = game.actions.filter((a) => a.kind === 'coral')
  const rp = t.rankingPoints(traffic ? 3 : 1)
  table.push({
    seed,
    points: game.ownPoints + (t.leaves.has(0) ? 3 : 0),
    alliance: t.score,
    rival: game.away?.score ?? '-',
    auto: placed.filter((a) => a.time <= 15 && a.made).length,
    ...Object.fromEntries(levels.map((l) => [l, game.own[l]])),
    missed: placed.filter((a) => !a.made).length,
    drops: game.robot.misses,
    net: game.actions.filter((a) => a.kind === 'net' && a.made).length,
    proc: game.actions.filter((a) => a.kind === 'processor' && a.made).length,
    mean: fixed(mean(coral)),
    median: fixed(quantile(coral, 0.5)),
    p90: fixed(quantile(coral, 0.9)),
    climb: t.barge[0],
    rp: (['auto', 'coral', 'barge'] as const).filter((k) => rp[k]).join('+') || '-',
    hits: game.collisions,
    fouls: game.referee.calls.filter((c) => c.name === '1414').length,
  })
  if (frames) {
    const out = {
      schema: 1,
      seed,
      side,
      traffic,
      rate: 60,
      field: { length: LENGTH, width: WIDTH },
      axes: 'X blue wall to red wall, Y up, Z toward the scoring table',
      robots: game.entries.map((e) => ({ name: e.name, side: e.side, half: e.body.half })),
      frames,
      actions: game.actions,
      events: game.events,
    }
    writeFileSync(json!, JSON.stringify(out))
    console.log('Wrote', frames.length, 'frames to', json)
  }
}
console.table(table)
const points = table.map((r) => r.points)
console.log(
  `1414 points: mean ${mean(points).toFixed(1)}, median ${quantile(points, 0.5)}, range ${Math.min(...points)}-${Math.max(...points)}`,
)
console.log(
  `Coral cycle: mean ${fixed(mean(cycles))} s, median ${fixed(quantile(cycles, 0.5))} s, p90 ${fixed(quantile(cycles, 0.9))} s (${cycles.length})`,
)
console.log(
  `Algae cycle: mean ${fixed(mean(balls))} s, median ${fixed(quantile(balls, 0.5))} s, p90 ${fixed(quantile(balls, 0.9))} s (${balls.length})`,
)
console.log(
  `Deep climbs: ${table.filter((r) => r.climb === 'deep').length} of ${table.length}` +
    (traffic ? `, wins ${table.filter((r) => r.alliance > Number(r.rival)).length}` : ''),
)
