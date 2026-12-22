# Atoll · REEFSCAPE simulator

[App map](../architecture/app.md) · [Shared modules](../../shared/README.md) · [Robot contract](../../tools/2025/design.json) · [Design references](references.md)

Atoll is a design study. No robot was built, and no 2025 robot was used as a reference. The simulator plays it on the official field with its joint limits, drivetrain and pose error. Points and cycle times come out of that motion. None is entered by hand.

## Run it

```sh
bun install --frozen-lockfile
bun run dev                                   # then open /2025/
bun tools/2025/match.ts 20                    # 20 seeds, six robots
bun tools/2025/match.ts 20 --traffic=0        # Atoll alone
bun tools/2025/match.ts 20 --feed=call        # one drop per visit, see below
bun tools/2025/match.ts --seed=14 --json=match.json # one match at 60 Hz
bun test --timeout 100000 tests/reefscape.test.ts tests/reefscapeMatch.test.ts
bun run build && node tools/2025/browser.mjs output/2025/ui
node tools/2025/clip.mjs --seed=1 --from=0 --to=15 --camera=follow --out=output/2025/auto.mp4
```

The JSON schema is at the top of [match.ts](../../tools/2025/match.ts). [clip.mjs](../../tools/2025/clip.mjs) needs a build, Chrome and ffmpeg. It advances the match one video frame at a time, so a slow render cannot drop frames.

| URL | Shows |
| --- | --- |
| `/2025/?mode=auto&seed=1` | Six robots, repeatable |
| `/2025/?mode=auto&seed=1&traffic=0&view=tool` | Atoll alone, camera on the tool |
| `/2025/?mode=manual&traffic=0` | Solo drive |
| `/2025/?mode=lab&seed=1` | Cycle times and points panel open |

The **Coral trail** (**L**) draws the path of each Coral from the carpet, over the bumper and through the dock and tool, to the Reef. It fades over 5.5 seconds. It is on in the close views and off in `field`, `overhead` and `barge` until you choose a setting.

Views are `follow`, `field`, `overhead`, `chase`, `orbit`, `tool`, `intake`, `reef` and `barge`. A seed fixes every random draw. Different JavaScript engines can still diverge in the last digits.

## Update the robot

The simulation reads [design.json](../../tools/2025/design.json) directly. Edit it and the next run uses the new numbers. The drawn robot is packed separately:

```sh
.venv/bin/python tools/2025/robot.py   # output/2025/robot-bodies.glb -> public/2025/robot.bin
.venv/bin/python tools/2025/field.py   # output/2025/cots/field.glb -> public/2025/field.bin
node tools/2025/poster.mjs             # launch image, after a build
```

Each body is posed relative to `home` in `design.json`. Export the CAD again after changing a home value, or the arm will separate from the carriage. `robot.py` warns when the contract is newer than the mesh. Both packers need `fast-simplification` in `.venv`.

## What is modelled

| Part | Model | Code |
| --- | --- | --- |
| Drive | Four Kraken X60 FOC modules on one battery. Voltage, current, grip and bumper contact limit every step at 180 Hz. | [drivetrain.ts](../../src/2025/drivetrain.ts), `shared/physics` |
| Joints | Each follows a trapezoid at its contract speed and acceleration. Elevator and arm overlap, except where the hanging tool would hit the dock. | [mechanism.ts](../../src/2025/mechanism.ts) |
| Coral | Slides, rolls, falls and gets pushed. It scores on a Branch only if the pipe tip crosses the rim inside the bore's 1.17 in clearance. Otherwise it drops, sometimes into the trough for L1. | [pieces.ts](../../src/2025/pieces.ts) |
| Algae | A staged ball blocks every Branch whose Coral would touch it. Net shots fly with drag and must fall inside the rim. | [pieces.ts](../../src/2025/pieces.ts), [aim.ts](../../src/2025/aim.ts) |
| Stations | Human players roll Coral down the 35° chute. Each tube falls 37 in, bounces, turns and rolls. Half come to rest 31 to 40 in from the panel, and the median tube lies 35° off crosswise. | [game.ts](../../src/2025/game.ts), [pieces.ts](../../src/2025/pieces.ts) |
| Intake | Roller A has to touch a tube on the carpet within 4.5 in of the middle. The chance of taking it falls with its angle and the closing speed. A miss kicks it ahead for a second try. The tube then follows the contract path at 80 in/s and waits if the tool is in the way. | [robot.ts](../../src/2025/robot.ts) |
| Climb | The hooks need the Cage within 0.9 in along and 1.6 in across. A statics solve finds the tilt and clearance of the hanging robot. | [climb.ts](../../src/2025/climb.ts) |
| Rules | Table 6-2 points, one Coral per Branch, 60 Coral per alliance, the three ranking points, G403, G405/G418, G409, G415, G421, G427 and G428. | [rules.ts](../../src/2025/rules.ts), [referee.ts](../../src/2025/referee.ts) |

The [pilot](../../src/2025/policy.ts) ranks complete actions by points per second. It counts travel, handling, Branches that a ball would free, the ranking point thresholds and the time a climb needs. It steers from an estimated pose, delayed cameras and partners' calls. It never reads the true pose, another robot's plan or the next random draw.

Partners and rivals use the same drive and collisions with [simpler mechanisms](../../src/2025/peers.ts). A timer with seeded spread stands in for their loading and scoring. In about half of the seeds one rival defends.

## What is estimated

These numbers have no measurement behind them. Change them before trusting a small difference between two designs.

| Estimate | Value |
| --- | --- |
| Pose error, one standard deviation | 7 mm fixed per match, 6 mm per Reef face, 9 mm drifting near a tag and more with range |
| Human players | Two loose Coral kept at each bay, 1.4 s between drops, 2 in sideways and 8° at release |
| Bounce | 28% of the vertical speed, with random spin up to a few rad/s |
| Tread grip and acceleration cap | 1.1, 8 m/s² |
| Elevator raised | Drive held to 4.8 m/s² for stability |
| Intake odds per contact | 97% within 25° of crosswise, 75% at 50°, 30% end-on, half at the edge of the mouth |
| Straightening | 300°/s on the vectored wheels |
| Tool | 0.08 s to grip, 70 m/s² wheel spin-up, 72% of wheel speed reaches a ball |
| Net shot spread | 2.5% speed, 1.2° pitch, 1.5° yaw |
| Rival human player | Makes 45% of throws into the net |

## Results

Seeds 1 to 24 on Bun 1.3.14 with the contract of 22 December 2026, 07:31. Cycles run from one Coral release to the next in Teleop. Algae trips are counted separately.

| | Alone, blue | Six robots, blue | Six robots, red |
| --- | ---: | ---: | ---: |
| 1414 points, mean (range) | 172.8 (161–181) | 137.0 (108–158) | 138.0 (116–161) |
| Auto Coral | 3.7 | 3.7 | 3.4 |
| L4 / L3 / L2 / L1 | 12.0 / 11.4 / 2.4 / 0.7 | 11.4 / 2.5 / 4.6 / 0.7 | 11.6 / 2.3 / 4.5 / 1.0 |
| Coral cycle, mean | 4.4 s | 6.3 s | 6.2 s |
| Coral cycle, median | 4.2 s | 5.5 s | 5.2 s |
| Coral cycle, 90th percentile | 5.7 s | 9.9 s | 9.9 s |
| Algae scored | 6.0 | 6.0 | 6.0 |
| Tubes taken per contact | 82% | 81% | 79% |
| Missed placements | 3.7% | 4.0% | 3.6% |
| Deep climbs | 24 of 24 | 24 of 24 | 24 of 24 |

On blue, 1414 averages 126.3 points in the 12 seeds with a defender and 147.7 in the other 12. Alone, it stops scoring L4 because all 12 Branches are full. Of its 4.4 s cycle, 2.1 s goes from the last release to the next pickup and 2.3 s from there to the next release. The median robot speed at pickup is 2.7 m/s.

### The human player decides the cycle

The table above assumes human players who keep two Coral on the carpet at each bay. With `--feed=call` they drop one only after 1414 turns toward the bay, so the robot waits for the fall and the roll.

| Same 24 seeds, blue | Two kept on the carpet | Dropped on call |
| --- | ---: | ---: |
| Points alone | 172.8 | 140.8 (123–154) |
| Points with six robots | 137.0 | 124.0 (92–143) |
| Coral cycle alone, mean | 4.4 s | 5.8 s |
| Coral cycle with six robots, mean | 6.3 s | 7.1 s |
| Deep climbs with six robots | 24 of 24 | 23 of 24 |

The previous design took Coral straight from the chute and scored 166.5 alone, 133.0 on blue and 136.6 on red. Dropping on call is therefore worse than that design. The policy and the partners also changed between the two versions, and seeds in traffic vary by about 13 points, so the small gains in traffic are within the noise.

## Known gaps

- A pilot program makes every choice with no hesitation. Human drivers will be slower.
- The robot collides as a square the width of its scoring side. The nose overlaps by 1 in if it is pushed into a wall.
- Coral does not collide with Reef pipes away from the Branch tips, and mechanisms do not collide with each other. The CAD clash check covers those.
- As a Coral goes on, the swing from the tool's 60° to a vertical L4 pipe is animated, not solved.
- Atoll ignores Algae on the carpet because the contract has no pose for it.
- It scores L1 only while that helps the Coral RP, or once no Branch is open. One tube in 20 is assumed to skip off the rim.
- Every Cage hangs at the deep height. Cages swing, but they do not tangle.
- Climbs fail only when alignment or time runs out. Slipping hooks and a rival's bump are not modelled.
- Pins (G425) and cards are not called. Rivals back away on a timer instead.
