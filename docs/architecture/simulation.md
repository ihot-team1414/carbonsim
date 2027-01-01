# How Carbon simulates a delivery

To debug a missed pickup, pause as the rollers reach the cube. **What did 1414 command? Where did the robot and cube end up? What could the driver see?** Here, “measured” means the state the simulation produced.

Carbon uses the same [`Plan` type](../../src/2023/motion.ts) for a proposed motion and its simulated result. Start with the return value of [`checkRoute`](../../src/2023/rejoin.ts).

```text
Run
├─ stages[i].command   motion requested at the start of this stage
├─ stages[i].plan      motion after steering and contact, in stage seconds
├─ plan                stages joined on the playback timeline
└─ impacts             optional history of chassis and peer motion
```

[`runtime.ts`](../../src/2023/ui/runtime.ts) defaults to looping Auto with traffic, passing assist and teammate scoring. [`Match.auto`](../../src/2023/match.ts) chooses a delivery. [Planning](./planning.md) covers drive and arm timing. For a nonzero seed, [`openingTime`](../../src/2023/opening.ts) checks actual recorded positions at candidate starts for bumper clearance. `run` calls [`Traffic.start`](../../src/2023/traffic.ts) to align the recording. Then `setup` calls `resolveBumpers` to obtain the checked run.

## One world under every delivery

Auto and solo run in one [`Simulation`](./physics.md), set up by the same [play.ts](../../src/2023/pieces/play.ts) as multiplayer. It holds all six robots with their swerve modules and arm motors, the staged pieces, both substations, the pieces already scored and two charge stations that tilt. [`PieceField`](../../src/2023/pieceField.ts) steps it in slices of 1/60 s, which is two ticks of the engine. Each slice takes one `Order`: wheel velocities, arm setpoints and roller commands. Nothing sets the position of a robot, an arm or a piece while it runs.

Auto plans a whole delivery ahead, samples it at any time and solves the next one in a worker. Four rules keep that working:

1. **A plan is a command.** `plan()` says where the chassis, arm and wheels go and when it expects each event. It never says where the piece is. `robot(t)` reads the robot alone. `sample(t)` adds the piece, which always comes from a recorded world.
2. **The world runs beside the drive solver.** `observedDrive` moves the chassis three ticks, then hands the measured pose, the arm and the wheel program to the world. The world only moves forward. When the robot learns something that changes its mind, the stage ends there, and the next command starts from the same world.
3. **Time belongs to the recording.** Each stage keeps a `Track`. The slider, the renderer and the board read it and never step the physics. A stage also keeps a `save()` of its start. Stepping a copy of that save through the recorded robot motion gives the exact world at any moment, for an edit, a handoff or a takeover. The worker receives one save and returns the tracks and the save at its handoff.
4. **Predictions are rollouts.** [`rollouts.ts`](../../src/2023/rollouts.ts) runs the same engine for a second or two in a separate, empty field. It answers three questions: where will this throw stop, where will the cube I just saw stop, and does this release pose score? The answers are cached. They depend only on rounded inputs, so it does not matter which thread asked first.

### What the robot may use

| Source | What it tells the robot | When |
| --- | --- | --- |
| The player's call | The throw as announced: its aim and speed | When the robot calls for it |
| Wrist | Whether the wheels pull on a piece, and whether it still moves in them | At once |
| Camera | Position and velocity of the cube, if in range and not hidden | 20 Hz, 80 ms late |
| Scoreboard | Which nodes count | Once the piece has settled |

A rollout starts from one of these and nothing else. It has no other robots and no loose pieces in it, because the robot does not know what they will do. So a predicted landing can be wrong, and the robot finds out by looking. The simulator never passes the live world, a fork of it or a later frame to a decision.

## Which clock is running?

| Owner | Meaning |
| --- | --- |
| `main.ts` → `frame` | Browser frame intervals vary. Convert milliseconds to seconds, cap at 0.1, multiply by playback speed and add to cursor `t`. A seek sets `t` directly. Extra time at a handoff carries into the next attempt. |
| `checkRoute` | Each new stage starts its command clock at zero. `playback` joins stages at their actual start times so one slider covers the attempt. |
| [`observedDrive`](../../src/2023/contacts.ts) | Runs one round of control for each 1/60 s slice: read the measured bodies, choose wheel, arm and roller requests, step the field. It records what came of them and the corresponding progress through the command. [`ReachGuard`](../../src/2023/reachGuard.ts) can pause or reverse the reach while the wheels keep advancing. A released cube keeps going during a wait. |
| `Traffic` | `timeAt(t)` adds the attempt’s recording origin to its cursor. `world()` captures that origin so solving ahead leaves the displayed recording time alone. `sample(t)` moves the replay cursor. |
| [`GameClock`](../../src/2023/game.ts) | Adds the current cursor to elapsed simulation time across attempts. A handoff advances the origin by the time actually played. Each period lasts 135 seconds. A settlement exactly at the horn counts in the ending period. |

[Robot coordinates](../../src/2023/kinematics.ts) use metres. X points toward the grid, Y up and Z across the lanes. `Pose` stores shoulder, elbow and wrist angles in degrees, then chassis X and Z. Yaw is separate, in radians, positive from +X toward +Z. Chassis velocity (`Twist`) uses m/s and rad/s.

## Follow a low cube

Open `?start=toss&seed=1414&match=2023cmptx_sf8m1`. It asks for a cube through `fromBase`, and another robot hits that cube on its way.

**1. Call for the pass.** [`throwFor`](../../src/2023/rollouts.ts) rolls the announced throw out in an empty field. That gives the plan a flight and a place to stop. The player in [`Handler`](../../src/2023/handling.ts) hears the call, takes 0.45 s to wind up and lets go. They hold on to the cube while a robot covers the opening or while they are still picking up the next one.

**2. Drive toward the expected landing.** [`Passing.update`](../../src/2023/passing.ts) revisits steering every 100 ms using a 1.6-second forecast. In [`chassis.ts`](../../src/2023/chassis.ts), `Steer` turns the planned line and the measured pose into a velocity request. The engine’s motors and tyres decide what the chassis does with it. Plans allow for the smaller of 6.15 m/s² and 324 N divided by the current mass in kilograms, slow down to 2.1 m/s over a charge station, and to 1.2 m/s there with a cone.

Arm joints follow timed poses. During planning, `retime` uses `dynamics` to check joint loads, traction and a 28 mm support margin. Slowing the motion cannot fix a static overload.

The engine resolves every contact between bumpers, arms, pieces and the field. The other five robots are driven too: [`Opponents`](../../src/2023/opponents.ts) steers each one along its recording, and a shove can push it off. `observedDrive` turns the contacts of our bumper into the pressure a robot could feel, for use on subsequent slices. [`BumperRoll`](../../src/2023/glance.ts) can use sustained pressure to steer along and away from a bumper before a camera image arrives.

**3. Separate the hit from the reaction.** [The Zebra packer](../../tools/packZebra.py) filters 10 Hz position data from real matches and estimates headings. [`zebra.ts`](../../src/2023/zebra.ts) interpolates the packed 5 Hz control points forward and backward. Five robots follow those references after 1414 replaces the sixth. Contact can displace them, and they steer back toward the unchanged tracks.

The cube is a body in the same world as those robots, so a bumper, a hand or another piece can hit it at any time. [`Perception.record`](../../src/2023/perception.ts) samples the robots after contact resolution at 20 Hz with a 7.5 m range and occlusion. `Perception.snapshot` uses readings at least 80 ms old. The driver estimates other robots’ velocities from [noisy position readings](../../tests/observedDrive.test.ts). `Handler.watch` looks at the cube through the same camera. Each image says whether a cube is in view, how it moves, and whether the place where ours should be is in plain sight and empty.

In the example, 1414 sees the cube where it should be at 1.83 s. Team 125 hits it at 2.17 s. The image from 2.25 s shows an empty spot, and that image arrives at 2.33 s. An empty spot alone is no news, because the player may still be waiting for a gap. The robot drives on. The image from 2.65 s shows the cube rolling somewhere else. That ends the stage at 2.73 s.

To compute this, `checkRoute` runs `observedDrive` for the current command. The world advances one slice for every three contact ticks. When the camera, the wheels or a sustained stall gives the robot a reason to change its mind, the stage ends there. The next stage starts from the measured pose, velocity and world. [`chase`](../../src/2023/search.ts) aims it at the place where the cube, as last seen, would stop. Nothing that happens later can reach that decision. [One test](../../tests/handling.test.ts) stops every other robot after a cut and expects the same drive up to it.

**4. Earn the grip and the score.** A pickup lowers the hand with its wheels running, as in multiplayer. `grab` is when the wheels should bite. The rollers of the [engine](./physics.md) then pull the piece in by friction, or fail to. `Handler` reads the wheel loads. Once more than one pair has been loaded for 0.1 s, the arm goes on. Otherwise it presses down up to 3° harder. If the hand still comes up empty, the run ends as `missed`. The robot then looks for the piece and tries again. A piece that slips out on the way ends the stage as `dropped`.

Two things about the carpet are planned for, because the physics would otherwise punish them. The base of a cone swings 23 cm outward as the wrist folds, so beside a rail or a divider the robot first slides away with it (`clearRail` in [`motion.ts`](../../src/2023/motion.ts)). A cone on its side can only be taken by its point, so a robot behind it drives past first (`goAround`). Next to a rail the hand only fits square to it, so [`floorApproach`](../../src/2023/motion.ts) picks that heading, and `overRail` keeps the hand from unfolding through it. A piece that went over the rail is out of the match. [`onCarpet`](../../src/2023/team/alignment.ts) leaves it out for every mode.

At the grid, `drop` starts the wheels in reverse and `free` is when the hand is clear. During planning, [`release`](../../src/2023/rollouts.ts) lets go of a piece in that pose in an empty field and sees whether the node counts it. That answer picks the pose. It does not decide the run. In the run, the piece falls, bounces or tips over in the shared world, and the play itself counts it once it lies still in a node and no robot of its own touches it. `flight.scored` and `landed` on a solved run report that. A piece can also be knocked out of its node later. The board then takes the points back.

## What becomes history?

Auto can solve the whole attempt before the first frame. `restoreContact` builds a plan from the recorded steps. Seeking samples that run without asking the controller to decide again. Inspect the joined run at slider time `t`.

- `plan.sample(t)` gives resolved pose and cargo. `impacts?.sample(t)` gives the chassis and peers.
- `plan.observedAt?.(t, true)` gives the issued command and progress, plus measured `twist` and `wheelRequest` when recorded.
- `plan.estimateAt?.(t)` gives the driver’s traffic estimate at the last decision.

[`scene.ts`](../../src/2023/renderer/scene.ts) draws every chassis, arm and charge station as the engine measured them. [`pieceView.ts`](../../src/2023/pieceView.ts) reads every piece from the tape, so a rewind shows the same frames again.

**Only events through the cursor carry into a branch.** [`switchField`](../../src/2023/switching.ts) preserves the played motion and solves the remainder. `historyAt` carries camera timing, queued exposures, peer state and the field. The field is a save of the world at the last finished slice, plus what the robot knows of a pass in progress. A new lineup clears old peer readings while retaining camera timing. The current attempt keeps its assigned columns. [Switching tests](../../tests/switching.test.ts) cover edits before and after exposure.

[`Alliance`](../../src/2023/alliance.ts) infers teammate deliveries from resolved positions, including a qualifying grid stop of at least half a second. Zebra supplies no placement records. The field can report a completed node outside camera range. [`Scoring`](../../src/2023/scoring.ts) gets board updates and a camera forecast.

`showGrid` previews events through `t`. At handoff, `commitDelivery` records played teammate events and every piece that has landed. If `launchTime` permits departure during a rebound, `nextBoard` keeps that node taken for the next plan. The piece counts in whichever run it comes to rest. [Grid links](../../tests/allianceReplay.test.ts) and [1414’s period count](../../tests/game.test.ts) depend on settlement. A practice grid reset leaves the clock running.

## Where the work runs

- **Worker.** [`Lookahead`](../../src/2023/lookahead.ts) can prefetch an Auto continuation or replacement throw. [`solve` in `trafficWorker.ts`](../../src/2023/trafficWorker.ts) runs the same `checkRoute` and returns prepared motion and packed recordings. `restoreRun` reconstructs the decisions. Only the main thread adopts a result. At handoff, `take` checks plan and field identity, time, agreement and board. Late or stale results trigger a [synchronous fallback](../../tests/lookahead.test.ts).
- **Manual Live drive.** [`Driver.ask`](../../src/2023/drive.ts) turns sticks and keys into a velocity request for each slice, and `Driver.read` takes odometry back from the field. `LiveContact.see` gives the crew its camera and the last hit. [`Solo`](../../src/2023/solo.ts) works the arm with multiplayer’s [`Hand`](../../src/2023/team/hand.ts) and [alignment](../../src/2023/team/alignment.ts) in a `PieceField` of its own. Space, A and RB reach, raise and let go. The Intake and Score buttons and Enter hand the robot and its field to the planner, and take them back afterwards.
- **Traffic switches.** `?traffic=0` leaves out the other robots. The pieces still need a run, so it goes through `checkRoute` too. `?assist=0` keeps collisions and disables assisted passing.
- **Headless.** [`tools/game.ts`](../../tools/game.ts) advances by handoffs and retries through one period. The CLI enables teammate scoring by default. The exported `game` function defaults it off. [`tools/benchmark.ts`](../../tools/benchmark.ts) samples checked motion every 5 ms with teammate scoring off.

## What to carry forward

Preserve separate commands, observations and physical history. [`draw(seed, channel)`](../../src/2023/variation.ts) keeps a throw repeatable across replans. `nextDelivery` advances the sequence after a completed delivery. Seed zero selects the calibration run. To reproduce manual play, also keep the controls and their timing. `rememberCycle` stores up to six Auto attempts with their tapes, scores and clock for rewind.

For [another game](./README.md#try-a-fictional-game-with-two-bins), revisit 1414’s geometry, gearing and mass estimates separately from CHARGED UP feeds, field contacts and grid rules. Those concerns still meet inside `Config`, `Plan` and `checkRoute`. Pieces cannot push a chassis in Auto or solo, because the drive solver moves it first and the world follows. An arm that runs into something solid can: the world reports how far it held the chassis back, and the drive solver takes that over like a bumper hit. The stability check stops short of modeling a tip-over. Validate loads and timing on hardware.
