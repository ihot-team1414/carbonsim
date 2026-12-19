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

## Which clock is running?

| Owner | Meaning |
| --- | --- |
| `main.ts` → `frame` | Browser frame intervals vary. Convert milliseconds to seconds, cap at 0.1, multiply by playback speed and add to cursor `t`. A seek sets `t` directly. Extra time at a handoff carries into the next attempt. |
| `checkRoute` | Each new stage starts its command clock at zero. `playback` joins stages at their actual start times so one slider covers the attempt. |
| [`observedDrive`](../../src/2023/contacts.ts) | Steps the traffic simulation at 180 Hz. Each physics frame records the bodies and the corresponding progress through the command. [`ReachGuard`](../../src/2023/reachGuard.ts) can pause or reverse the reach while the wheels keep advancing. A released cube keeps flying during a wait. |
| `Traffic` | `timeAt(t)` adds the attempt’s recording origin to its cursor. `world()` captures that origin so solving ahead leaves the displayed recording time alone. `sample(t)` moves the replay cursor. |
| [`GameClock`](../../src/2023/game.ts) | Adds the current cursor to elapsed simulation time across attempts. A handoff advances the origin by the time actually played. Each period lasts 135 seconds. A settlement exactly at the horn counts in the ending period. |

[Robot coordinates](../../src/2023/kinematics.ts) use metres. X points toward the grid, Y up and Z across the lanes. `Pose` stores shoulder, elbow and wrist angles in degrees, then chassis X and Z. Yaw is separate, in radians, positive from +X toward +Z. Chassis velocity (`Twist`) uses m/s and rad/s.

## Follow a low cube

**1. Call for the pass.** In the [browser test](../../tools/browser.mjs), `?start=toss&seed=23&match=2023cmptx_sf8m1` requests a cube via `fromBase`. [`throwFor`](../../src/2023/cubeThrow.ts) supplies the expected flight and landing. [`cubeTumble`](../../src/2023/cubeTumble.ts) models translation, spin, carpet and rail impacts in 3D. [`playerRelease`](../../src/2023/playerRelease.ts) checks physical bumper clearance and the player’s reload time. Either can delay the throw. The robot learns of a missing pass from a delivered image or an empty pickup at the wrist.

**2. Drive toward the expected landing.** [`Passing.update`](../../src/2023/passing.ts) revisits steering every 100 ms using a 1.6-second forecast. In `contacts.ts`, `World.advance` applies `limitMotion` to 1414’s requested motion. [`driveDemand`](../../src/2023/physics.ts) limits changes in chassis velocity using four swerve modules. The linear acceleration limit is the smaller of 6.15 m/s² and 324 N divided by the current mass in kilograms. The motor model checks 11.5 V and 50 A per drive motor.

Arm joints follow timed poses. During planning, `retime` uses `dynamics` to check joint loads, traction and a 28 mm support margin. Slowing the motion cannot fix a static overload.

The contact solver enforces [field boundaries](../../src/2023/fieldContact.ts) and applies [bumper impulses](../../src/2023/bumperContact.ts) to both square chassis. A shove can [spin a wheel above free speed](../../tests/wheelAuthority.test.ts) and leave the voltage above the model limit even under maximum braking. The next motor command starts from measured velocity. `observedDrive` records `World.pressure` after the contact solve for use on subsequent steps. [`BumperRoll`](../../src/2023/glance.ts) can use sustained pressure to steer along and away from a bumper before a camera image arrives.

**3. Separate the hit from the reaction.** [The Zebra packer](../../tools/packZebra.py) filters 10 Hz position data from real matches and estimates headings. [`zebra.ts`](../../src/2023/zebra.ts) interpolates the packed 5 Hz control points forward and backward. Five robots follow those references after 1414 replaces the sixth. Contact can displace them, and they steer back toward the unchanged tracks.

[`reactToThrow`](../../src/2023/throwTraffic.ts) checks the cube against [robot surfaces](../../src/2023/cubeBumpers.ts) at their simulated positions. [`Perception.record`](../../src/2023/perception.ts) samples bodies after contact resolution at 20 Hz with a 7.5 m range and occlusion. `Perception.snapshot` uses readings at least 80 ms old. The driver estimates other robots’ velocities from [noisy position readings](../../tests/observedDrive.test.ts). The cube has a separate observation path. `reactToThrow` traces the physical flight through the reaction time. Its estimate uses evidence through the exposure and projects the cube forward without further robot hits.

In the example, team 125 hits the cube around 0.45 seconds, outside camera range. The exposure at 1.40 seconds shows an empty pickup spot. Braking starts around 1.48 seconds.

To compute this, `checkRoute` first runs `observedDrive` for the current command. It checks player release and cube contact against the resulting motion. If a reaction falls inside that interval, it cuts the run at that time, discards later decisions and starts a new stage from measured pose and velocity. The [handoff test](../../tests/throwCut.test.ts) checks a cut between physics ticks while another robot is pushing 1414. Applying the impulse twice would change the new stage’s starting velocity.

**4. Earn the grip and the score.** The example leads to a retry. For each pickup, `plan` calls [`createCapture`](../../src/2023/capture.ts) to find the first [roller contact](../../src/2023/intake.ts) along the proposed motion. [`rollerDraw`](../../src/2023/rollerDraw.ts) integrates lift and centering from compression and tread overlap in steps up to 2 ms. The rollers can catch a [bouncing cube](../../tests/capture.test.ts) that would otherwise pass right through. After contact the cube moves toward the measured wrist. A seated cube becomes held at `grab`.

At the grid, `drop` starts ejection and `free` marks roller clearance. `score` tests the selected pose at nominal exit speed. For a seeded run, `plan` calls [`releaseMotion`](../../src/2023/pieceMotion.ts) with the delivery seed to model slip and exit spin. An explicit `exitSpeed` disables this variation. [`cubeContact`](../../src/2023/cubeContact.ts) advances a rounded square through a vertical grid section in 1 ms steps. It checks for 20 quiet steps and a final position on the intended row. `flight.scored` can be known during planning. The board credits an open, legal node only once the release succeeds and the piece settles.

## What becomes history?

Auto can solve the whole attempt before the first frame. `restoreContact` builds a plan from the recorded steps. Seeking samples that run without asking the controller to decide again. Inspect the joined run at slider time `t`.

- `plan.sample(t)` gives resolved pose and cargo. `impacts?.sample(t)` gives the chassis and peers.
- `plan.observedAt?.(t, true)` gives the issued command and progress, plus measured `twist` and `wheelRequest` when recorded.
- `plan.estimateAt?.(t)` gives the driver’s traffic estimate at the last decision.

[`scene.ts`](../../src/2023/renderer/scene.ts) draws this motion and adds [damped arm flex](../../src/2023/compliance.ts) from link loads and terrain. Visual deflection leaves the grip decision intact. [`FloorCubes.seek`](../../src/2023/cubeFloor.ts) separately advances loose cubes against the recorded motion, restoring their starting states on rewind.

**Only events through the cursor carry into a branch.** [`switchField`](../../src/2023/switching.ts) preserves the played motion and solves the remainder. `historyAt` carries camera timing, queued exposures and peer state. `pendingThrow` preserves a pass in progress. A new lineup clears old peer readings while retaining camera timing. The current attempt keeps its assigned columns. [Switching tests](../../tests/switching.test.ts) cover edits before and after exposure.

[`Alliance`](../../src/2023/alliance.ts) infers teammate deliveries from resolved positions, including a qualifying grid stop of at least half a second. Zebra supplies no placement records. The field can report a completed node outside camera range. [`Scoring`](../../src/2023/scoring.ts) gets board updates and a camera forecast.

`showGrid` previews events through `t`. At handoff, `commitDelivery` records played teammate events. If `launchTime` permits departure during a rebound, `nextBoard` reserves the node and `updateLanding` adds or removes the placement as the cursor crosses settlement. [Grid links](../../tests/allianceReplay.test.ts) and [1414’s period count](../../tests/game.test.ts) depend on settlement. A practice grid reset leaves the clock running.

## Where the work runs

- **Worker.** [`Lookahead`](../../src/2023/lookahead.ts) can prefetch an Auto continuation or replacement throw. [`solve` in `trafficWorker.ts`](../../src/2023/trafficWorker.ts) runs the same `checkRoute` and returns prepared motion and packed recordings. `restoreRun` reconstructs the decisions. Only the main thread adopts a result. At handoff, `take` checks plan and field identity, time, agreement and board. Late or stale results trigger a [synchronous fallback](../../tests/lookahead.test.ts).
- **Manual Live drive.** [`Driver.step`](../../src/2023/drive.ts) splits up to 60 ms per browser frame into steps of at most 1/180 second with the contact callback. `LiveContact.advance` feeds impacts back into the driver. Requested pickup and scoring motions return to plan playback.
- **Traffic switches.** A fresh `?traffic=0` run skips `checkRoute`. A seeded approach can still use [`RollingPlan`](../../src/2023/rolling.ts) to track the cube. A continuation can require checking even with traffic off. `?assist=0` keeps collisions and disables assisted passing.
- **Headless.** [`tools/game.ts`](../../tools/game.ts) advances by handoffs and retries through one period. The CLI enables teammate scoring by default. The exported `game` function defaults it off. [`tools/benchmark.ts`](../../tools/benchmark.ts) samples checked motion every 5 ms with teammate scoring off.

## What to carry forward

Preserve separate commands, observations and physical history. [`draw(seed, channel)`](../../src/2023/variation.ts) keeps a throw repeatable across replans. `nextDelivery` advances the sequence after a completed delivery. Seed zero selects the calibration run. To reproduce manual play, also keep the controls and their timing. `rememberCycle` stores up to six Auto attempts with contacts, scores, clock and loose cubes for rewind.

For [another game](./README.md#try-a-fictional-game-with-two-bins), revisit 1414’s geometry, gearing and mass estimates separately from CHARGED UP feeds, field contacts and grid rules. Those concerns still meet inside `Config`, `Plan` and `checkRoute`. Cube impacts leave chassis motion unchanged, pieces move independently, and the stability check stops short of modeling a tip-over. Validate loads and timing on hardware.
