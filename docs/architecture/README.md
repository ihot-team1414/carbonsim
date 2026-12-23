# How Carbon drives a cycle

This guide follows the 2023 game. For the code shared by both seasons, start with [the library](../../shared/README.md) and [the Encore case study](../2024.md).

A replay robot clips a thrown cube. You see it bounce away. Why does 1414 keep driving toward the old landing spot? The simulator has already resolved the hit. The robot is still waiting for a camera frame. That gap is worth preserving in every game.

For an interactive tour, open the [Auto control map](./map.html). From a local checkout, double-click `map.html` in this folder. It works offline. Select a step, then use the left and right arrow keys to trace the loop.

Read [Simulation](./simulation.md) to follow the physical event and [Planning](./planning.md) to follow the robot’s decision. For a first experiment, try the [seeded replay examples](../../README.md#repeat-an-experiment) with seed 23.

## What to take into next season

Carbon models Team 1414 playing CHARGED UP. Reuse individual functions carefully. Several share assumptions about the 2023 field and robot.

| Decision | Start here | What to carry forward |
| --- | --- | --- |
| Keep the experiment repeatable | [variation.ts](../../src/2023/variation.ts) | `draw(seed, channel)` gives the same result on every call with those inputs. Keep one seed through a replan. Rewrite the feed choices and error ranges for the new piece. |
| Keep square bumper contact | [bumperContact.ts](../../src/2023/bumperContact.ts) | `collide(a, b)` updates both bodies. Supply each body’s mass in kilograms and bumper half-width in metres. [Contact resolution](../../shared/physics/bumpers.ts) accepts equal widths. Carbon passes roles explicitly to `follow` and `walls` in [contacts.ts](../../src/2023/contacts.ts). |
| Adapt the drivetrain | [physics.ts](../../src/2023/physics.ts) | Reuse `swerve` and `driveDemand` for a similar four-module base. Measure module spacing, gearing, wheel radius and current limits. Recalculate mass distribution under load. |
| Adapt sensing and routing | [perception.ts](../../src/2023/perception.ts), [navigation.ts](../../src/2023/navigation.ts) | Keep delayed readings and short forecasts. Recalibrate range, delay and error. Even `forecast` depends on field geometry. It calls `fitField`, which clamps predictions to the 2023 shelf and grid limits (`HIGH_X` and `GRID`). Update those bounds along with the barriers and lanes. |
| Replace game knowledge | [match.ts](../../src/2023/match.ts), [agreement.ts](../../src/2023/agreement.ts), [alliance.ts](../../src/2023/alliance.ts) | Replace node legality, link bonuses, assigned columns and inferred deliveries. Keep the [2023 tracks](../../src/2023/zebraData.ts) for regression tests on the original field. Collect new traffic for a new layout. |
| Replace robot geometry | [kinematics.ts](../../src/2023/kinematics.ts), [model.ts](../../src/2023/renderer/model.ts) | `Pose` packs three relative joint angles in degrees followed by base X and Z in metres. A new mechanism needs its own state and clearance checks. The meshes in [assembly.bin](../../public/assembly.bin) supply the visible geometry. |

## Follow the default Auto cycle

Start near the bottom of [runtime.ts](../../src/2023/ui/runtime.ts), where Auto turns looping on. To follow the same planning and simulation calls without the browser, read `game()` in [tools/game.ts](../../tools/game.ts).

```text
Opening    Match.auto → plan → openField
Attempt    run → Traffic.start → setup → resolveBumpers
Solve      checkRoute → observedDrive for each stage → playback
Display    frame → update → scene.update → scene.draw
Handoff    frame → finish → commitDelivery → next attempt or retry
```

1. **Pick a goal.** `Match.choices` ranks legal openings by extra points per estimated second. `Match.auto` tries candidates in order. [`plan`](../../src/2023/motion.ts) builds a timed `Plan` for pickup, drive, placement and withdrawal. `openField` chooses a common starting instant for the five replay robots. [Traffic.start](../../src/2023/traffic.ts) can revise the pickup and departure lane using a camera estimate.
2. **Drive the attempt.** [checkRoute](../../src/2023/rejoin.ts) calls [observedDrive](../../src/2023/contacts.ts) for each stage and joins the results with `playback`. Passing corrections can stay within a stage. A new pickup or scoring target starts a new stage. Inspect `Run.stages` when a route surprises you. Each stage keeps the requested `command` and the resulting `plan`. Both use the `Plan` type. A [background worker](../../src/2023/trafficWorker.ts) can prepare another attempt. [Lookahead](../../src/2023/lookahead.ts) checks the handoff time, recording clock and board before reuse.
3. **Show the result.** At playback time `t`, [scene.ts](../../src/2023/renderer/scene.ts) uses `plan.sample(t)` for physical motion and `plan.observedAt?.(t)` for the command in effect. The prediction overlay can smooth estimates independently of steering. Live drive takes a separate path through [Driver.step](../../src/2023/drive.ts) and `LiveContact`.
4. **Carry the result forward.** The next drive can begin during a rebound. `nextBoard()` reserves the outgoing node for planning. `commit()` counts each piece as playback crosses the moment it comes to rest. [GameClock](../../src/2023/game.ts) counts 1414’s successful settlements in consecutive 135-second periods, even as each new command starts at zero.

## Who can know what

`Traffic.world()` gives the simulator the five reference poses and velocities at any requested time. The contact solver can push robots off those paths. The field infers teammate deliveries from the resulting positions. `Match.scoreboard()` exposes occupancy, scoring rights and point gain to [Scoring](../../src/2023/scoring.ts) while keeping teammate movements private. Auto can switch to another legal opening in its assigned columns. During an attempt, Auto keeps a legal driver-selected node pinned.

Steering combines measured motion with two sources of evidence.

- **Delayed vision.** [Perception.snapshot](../../src/2023/perception.ts) builds tracks from a 20 Hz camera with 80 ms latency. [Passing.update](../../src/2023/passing.ts) revisits steering every 0.1 s using forecasts up to 1.6 s ahead. For the cube, [Handler](../../src/2023/handling.ts) keeps the physical deflection apart from what the driver has seen.
- **Local contact.** `World.advance` derives local pressure from the strongest qualifying bumper impulse in a step. [ContactEscape](../../src/2023/contactTracking.ts) and [BumperRoll](../../src/2023/glance.ts) can use sustained pressure before a new image arrives. The signal describes contact on 1414’s bumper and lost velocity, without revealing the other robot’s identity or pose. Try the [shove exercise](../../TEACHING.md#can-the-driver-recover-from-a-shove).

### A proposed boundary for a second game

Today `observedDrive` runs the controller and the world together. As a first extraction, give the controller a read-only input and return requests. This pseudocode shows proposed interfaces for one step and a separate playback call.

```text
input   = observe(now, odometry, mechanism, pressure, deliveredVision, publicBoard)
request = policy.choose(input, rules.legalGoals(input))
state   = simulator.step(request, dt)       // apply motor limits and contacts
events  = rules.update(state, now + dt)     // confirm scores on the field clock
history.append(now, request, now + dt, state, events)

view.paint(history.at(cursor))              // playback can seek independently
```

Use simulated seconds, field X/Z in metres, yaw in radians and a 1/180 s Auto contact step. Issue velocity and mechanism requests at `now`. Record the resulting state at `now + dt` and include confirmed scores in the next observation. Preserve timestamped camera readings across command resets. On hardware, estimate motion from wheel encoders and the gyro. Supply a tested contact estimate or disable pressure assistance. Expose only scoring data the robot can receive. Keep replay poses and future outcomes out of `input`.

## Try a fictional game with two bins

Keep the swerve base. A belt collects a puck from a floor rack. Each bin pays four points once, after a puck stays inside for 0.25 s.

1. Replace [fieldLayout.ts](../../src/2023/fieldLayout.ts) landmarks and the barriers in `navigation.ts`. Remove the charge stations from [terrain.ts](../../src/2023/terrain.ts). Check [fieldContact.ts](../../src/2023/fieldContact.ts) against the new walls and bin mouths.
2. Replace the arm phases in `plan` with belt timing. Describe the puck, the belt and the bins as [data for the engine](physics.md), and set them up in place of [play.ts](../../src/2023/pieces/play.ts).
3. Replace the 27-node board, links and column assignments in `Match` with two bins. Update `Match.gain` and `Match.points` for the four-point rule. Disable teammate inference. Start a timer when a puck enters. Clear it on an early exit. After 0.25 s of continuous occupancy, record one score event and close the bin for the round.
4. At departure, adapt `Match.choices` to compare time to the rack, intake, travel to each open bin and ejection. Once loaded, adapt [scoreOptions](../../src/2023/scoring.ts) to compare the remaining trip from the measured pose. Filter out blocked approaches. End the round when both bins close.
5. Replace the grid targets in `main.ts` and `scene.ts`. Draw the puck during the entire wait and display points when the field confirms the score.

**Proposed acceptance test.** Start with both bins open and reachable. Feed timestamped events to the rules. A puck entering A at 5.00 s and leaving at 5.24 s earns zero. If it returns at 6.00 s and stays, expect zero at 6.24 s and four at 6.25 s. The next Auto choice must be B. Seek back to 6.24 s and replay. The display must go from zero to four again with just one score event for A.

## Migrate in small steps

1. **Record a baseline.** From the repository root after [setup](../../README.md#run-and-package), run `bun tools/game.ts --allies=1 37:0:2`. Here `37:0:2` selects seed 37, recording index 0 and team slot 2. Both indices start at zero. Save the seed, recording, replaced team, opening time (`epoch`), scores, retries and contacts.
2. **Extract one decision on the old field.** Start with `bun test tests/perception.test.ts tests/game.test.ts tests/bumperContact.test.ts` for [camera history](../../tests/perception.test.ts), [late scores](../../tests/game.test.ts) and [impulses](../../tests/bumperContact.test.ts). Then check [steering latency](../../tests/observedDrive.test.ts), [early pressure response](../../tests/glance.test.ts) and [worker handoffs](../../tests/lookahead.test.ts). Repeat the baseline and compare `epoch`. If it shifts, pass the original time as `startTime` to `game()` for a matched comparison.
3. **Add the new game beside the old one.** Start with one pickup on an empty field. Add the two-bin test, a blocked approach and a retry. Run `bun test tests`, then use `bun run dev` to step through the same events on screen. Compare strategies within each game using matched starting conditions.

The permanently blocked dock case in `tests/lookahead.test.ts` sets its own 15 s timeout. It can still time out with a longer command-line limit. Report a timeout separately from an assertion failure.
