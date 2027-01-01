# Add a season

Start with a field, a robot and one piece on the carpet. Prove that the robot can collect and release the piece before adding a referee or other drivers. The [bench](bench.md) and the match use the same physical definitions. A new year lives in its own directory under `src/`. The shared code must work without importing any year.

The [kickoff guide](../kickoff/README.md) covers the shorter path from a field drawing to a first physical test. Add a season when you need clocks, a referee, drivers and replays.

## Run one second without a browser

Save this as a TypeScript file in the repository root and run it with Bun. The 2019 driver has manual control from the start.

```ts
import { MatchSession, neutral } from './shared/game'
import { loadPhysics } from './shared/physics/rigid'
import { season } from './src/2019/game'

await loadPhysics()
const session = new MatchSession(season, { seed: 37, auto: false })
try {
  const ticks = Math.round(1 / session.dt)
  session.advance(ticks, { ...neutral, vx: 1 })
  const halfway = session.frame(0.5)
  console.log(halfway.time, halfway.robots[0].chassis.x, session.time)
} finally {
  session.dispose()
}
```

The first and last numbers are 0.5 and 1. Seeking samples the tape while the live clock stays at one second. To exercise a complete autonomous lineup, use `auto: true` and advance with `neutral` until `session.done`.

## Define the equipment

| Definition | Implementation and examples |
| --- | --- |
| Dimensions | Keep measured dimensions with their source, units and uncertainty. Convert to metres once. X and Z are on the carpet, Y is up, positive chassis yaw turns +X toward +Z. Set `blueAtLeft: false` when blue plays from the high-X end. See [2019 layout](../../src/2019/layout.ts). |
| Field | [GameField](../../shared/game/season.ts) combines rigid fixtures, outlines for planning, regions and feeders. Give fixtures stable unique IDs. Robots drive on, climb and hit those same fixtures, so a ramp or a deck needs nothing else. Use the same dimensions for the planning outlines. Put trim in `details`, in world coordinates or local to a named fixture. A hidden fixture part still makes contact. See the [2022 Hub](../../src/2022/field.ts). |
| Pieces | Map unique kind IDs to [GamePiece](../../shared/game/season.ts). Include the physical body, mass in kg, principal inertia in kg·m², contact skin and material. The outer material ID also selects the finish. Start with [measured dimensions and material estimates](materials.md). Compare [the 2019 panel](../../src/2019/pieces.ts) and [2026 FUEL](../../src/2026/fuel.ts). Verify [flight](ball-flight.md) separately from rebound and rolling. |
| Robot | Use a [RobotSpec](new-robot.md) with a unique ID, a stowed pose, drive limits, colliders, driven and follower joints, and roller programs. Both a procedural model and a packed CAD assembly follow the simulated links. Check an unfamiliar mechanism in the [Atoll trials](../2025/atoll.md). |

Use `makeSimulation(field, pieces, seed)` inside a fresh match factory. Passing the match seed enables sampled pieces, hardware and fixture [tolerances](../kickoff/tolerances.md) and prediction for fast ball crossings. Explicit field settings take priority. Omit the seed for nominal experiments with only the options specified on the field. Call `simulation.addRobot` in seat order, then `simulation.world.add` for the physical pieces. [2019 setup](../../src/2019/setup.ts) shows how to keep preloads local to one match. Never store changing scores, pose arrays, motors, clocks or random generators in a shared season definition.

For a climb, name the robot's hook links in `RobotSpec.hooks` and give the field a fixture for every bar. Write a controller that moves the arms and reads [`robot.hanging`](../kickoff/tipping.md#climb), and score from the bars it lists. Nothing may raise a robot except its own motors pushing on something. Model jacks the same way, as links with feet, like [2019](../../src/2019/robot.ts).

A held piece adds its weight to the hand, and loose ones load the robot through contact. For example, [Peregrine](../../src/2026/robot.ts) uses `transport: 'free'` with no pockets, and its [indexer](../../src/2026/indexer.ts) counts crossings of moving planes. Wall stations are separate. Check the loaded and empty chassis, including a restore in the middle of a transfer. [Simulation](../../shared/physics/rigid/simulation.ts) owns the drive and rigid clocks together.

## Connect rules and drivers

Export a named `season` satisfying [Season](../../shared/game/season.ts) from the year's `game.ts`. Its `create({ seed, auto })` returns a new [GameMatch](../../src/2019/game.ts). The first robot is the blue driver's robot. List one alliance per seat. Describe the objective, controls and up to nine named pose shortcuts. Set the clock rate in the field, and put the full duration, including any post-buzzer scoring window, in the season. Durations must span whole ticks.

1. In `step(input)`, use the current simulation time to deliver observations, move field elements, choose commands and advance `simulation.step(commands)` exactly once. Apply the rules to the resulting physical state. The simulation must start at time zero. Keep the displayed autonomous length and the handoff in the game logic in agreement.
2. Driver velocities are field-relative m/s and rad/s. Intake, eject, assist and special are held. A pose selection fires once. With `auto: true`, pilots drive every seat. Keep a pilot's decisions restricted to its sensors and permitted feedback. Use the referee and recording for scoring and viewing. They can see more than the driver can.
3. Return current points, phase, status and optional readouts from `score()`. Keep it safe to call any number of times. Write the current pose of every moving fixture into `score().fixtures` using the same IDs passed to `world.move`. The [session](../../shared/game/session.ts) interpolates motion and holds discrete scores and lights until the next recorded change.
4. At the buzzer handle any coast or assessment time explicitly, then release the world in `dispose()`. Check that a restart with the same seed behaves identically.

Run the match before making a page. The checker accepts a year or a trusted local TypeScript module. It checks finite state every tick, records peak speeds, samples replay in reverse and verifies that seeking leaves the live world unchanged. `--repeat` compares two runs including their five-second checkpoints. Inspect any large single-step motion for a transfer, a reset or an unstable contact.

```sh
bun run check:season src/2019/game.ts --seconds 1 --seed 0 --repeat
bun run check:season 2026 --seed 37 --repeat --json
```

## Make it playable

- Use [the 2019 entry](../../src/2019/ui/entry.tsx) and [HTML](../../2019/index.html) as templates for the new year. Call `mountSeason(season)`. The shared screen provides the match controls, cameras, scoreboard, pause, replay and rematch.
- Add a year and name to [the season directory](../../shared/ui/seasons.json). The directory feeds the chooser, Vite, browser tests and offline packaging. For a packed robot include every possible lineup asset in the entry's `models` list, for example `["robots/atoll.bin"]`. Store each binary under `public/robots/`. The picker and page URLs work under a subdirectory and from adjacent standalone files.
- Add the season to [the bench registry](../../src/bench/seasons.ts) and a `venue` in [fields](../../src/bench/fields.ts) with an unobstructed `Open carpet` spot and useful approaches. The bench collects the robot and pieces from that registry. Practice-only fields can join `practiceFields` without an entire game. Keep all cross-season imports here in the bench.
- Test a hit and a miss, an obstructed intake, collision clearance, a transfer under load, autonomous handoff, the last legal score and any scoring window. Check both alliances and multiple seeds. Compare the geometry with a drawing and any force or speed estimate with hardware data when available. Repetition alone only establishes consistency.

```sh
bun run typecheck
bun test --timeout 100000 tests/shared.test.ts tests/gameSession.test.ts tests/rigid
bun run build
YEAR=2019 node tools/seasons-browser.mjs
node tools/bench-trials-browser.mjs
python3 tools/package.py
```

Substitute the new year for 2019. Run the full checks in [AGENTS.md](../../AGENTS.md) before sharing a release. Carbon and Encore retain their own match loops and dedicated test drivers.
