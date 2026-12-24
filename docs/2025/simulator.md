# Atoll · REEFSCAPE simulator

[App map](../architecture/app.md) · [Shared modules](../../shared/README.md) · [Robot contract](../../tools/2025/design.json) · [Design references](references.md)

Atoll is a design study. No robot was built, and no 2025 robot was opened as a reference ([what an audit found](design.md#where-the-ideas-came-from)). The simulator plays it on the official field with its joint limits, drivetrain and pose error. Points and cycle times come out of that motion. None is entered by hand.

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

The **Coral trail** (**L**) draws the path of each Coral from the carpet, through the intake and the tool, to the Reef. It fades over 5.5 seconds. It is on in the close views and off in `field`, `overhead` and `barge` until you choose a setting.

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
| Drive | Four Kraken X60 FOC modules on one battery. Voltage, current, grip and bumper contact limit every step at 180 Hz. The drive code allows 0.72 g with the elevator down and 0.43 g at L4, built up over 0.12 s, and 260°/s while a tube changes hands. | [drivetrain.ts](../../src/2025/drivetrain.ts), `shared/physics` |
| Joints | Each follows a trapezoid at its contract speed and acceleration. The arm slows down as the elevator rises, so its swing does not [tip the robot](design.md#will-it-tip). Elevator and arm overlap, except where the hanging tool would hit the folded intake. | [mechanism.ts](../../src/2025/mechanism.ts) |
| Coral | Slides, rolls, falls and gets pushed. It scores on a Branch only if the pipe tip crosses the rim inside the bore's 1.17 in clearance. Otherwise it drops, sometimes into the trough for L1. | [pieces.ts](../../src/2025/pieces.ts) |
| Algae | A staged ball blocks every Branch whose Coral would touch it. Net shots fly with drag and must fall inside the rim. | [pieces.ts](../../src/2025/pieces.ts), [aim.ts](../../src/2025/aim.ts) |
| Stations | Human players roll Coral down the 35° chute. Each tube falls 37 in, bounces, turns and rolls. Half come to rest 31 to 40 in from the panel, and the median tube lies 35° off crosswise. | [game.ts](../../src/2025/game.ts), [pieces.ts](../../src/2025/pieces.ts) |
| Intake | The chance of taking a tube comes from 4,800 [rigid-body runs](design.md#does-it-work), tabled by offset, angle and closing speed. A miss kicks it ahead for a second try. A tube that is taken follows the mean simulated path into the pocket, rides up with the folding intake, and is handed over in the median time from the study. | [robot.ts](../../src/2025/robot.ts) |
| Climb | The head needs the Cage within 0.9 in along, 1 in across and 4°, the range in which at least 5 in 6 [simulated tries](design.md#how-the-climber-grabs) latched. A statics solve finds the tilt and clearance of the hanging robot. | [climb.ts](../../src/2025/climb.ts) |
| Rules | Table 6-2 points, one Coral per Branch, 60 Coral per alliance, the three ranking points, G403, G405/G418, G409, G415, G421, G427 and G428. | [rules.ts](../../src/2025/rules.ts), [referee.ts](../../src/2025/referee.ts) |

The [pilot](../../src/2025/policy.ts) ranks complete actions by points per second. It counts travel, handling, Branches that a ball would free, the ranking point thresholds and the time a climb needs. It steers from an estimated pose, delayed cameras and partners' calls. At the Reef it drives in until the base stops it, then lines up with the two [branch sensors](design.md#placing). It never reads the true pose, another robot's plan or the next random draw.

Partners and rivals use the same drive and collisions with [simpler mechanisms](../../src/2025/peers.ts). Partners call their Branch, bay, Cage and spot at the Reef. A timer with seeded spread stands in for their loading and scoring. In about half of the seeds one rival defends.

## What is estimated

These numbers have no measurement behind them. Change them before trusting a small difference between two designs.

| Estimate | Value |
| --- | --- |
| Pose error, one standard deviation | 7 mm fixed per match, 6 mm per Reef face, 9 mm drifting near a tag and more with range |
| Human players | Two loose Coral kept at each bay, 1.4 s between drops, 2 in sideways and 8° at release |
| Bounce | 28% of the vertical speed, with random spin up to a few rad/s |
| Tread grip | 1.1 |
| Branch sensors | Each sees the post over 1.55 in, the two overlap by 0.7 in, 0.12 in of noise |
| Straightening | 600°/s, both rollers pulling a crooked tube flat |
| Tool | 0.08 s to grip, 70 m/s² wheel spin-up, 72% of wheel speed reaches a ball |
| Net shot spread | 2.5% speed, 1.2° pitch, 1.5° yaw |
| Rival human player | Makes 45% of throws into the net |

## Results

Seeds 1 to 24 on Bun 1.3.14 with the contract of 23 December 2026. Cycles run from one Coral release to the next in Teleop. Algae trips are counted separately.

| | Alone, blue | Six robots, blue | Six robots, red |
| --- | ---: | ---: | ---: |
| 1414 points, mean (range) | 179.5 (172–182) | 146.6 (124–162) | 144.6 (128–163) |
| Auto Coral | 3.9 | 3.5 | 3.6 |
| L4 / L3 / L2 / L1 | 12.0 / 12.0 / 4.3 / 0 | 11.9 / 3.1 / 4.8 / 1.3 | 11.8 / 3.0 / 4.8 / 1.0 |
| Coral cycle, mean | 4.1 s | 5.6 s | 5.8 s |
| Coral cycle, median | 4.1 s | 4.8 s | 5.0 s |
| Coral cycle, 90th percentile | 4.9 s | 9.0 s | 8.7 s |
| Algae scored | 6.0 | 5.9 | 6.0 |
| Tubes taken per contact | 98% | 94% | 96% |
| Missed placements per match | 0 | 0.1 | 0 |
| Deep climbs | 24 of 24 | 24 of 24 | 24 of 24 |

Alone, 1414 stops scoring L3 and L4 because all 24 Branches are full. The median robot speed at pickup is 3.3 m/s alone and about 2.9 m/s in traffic.

The version of 22 December scored 173.9 alone, 138.8 on blue and 139.0 on red, with a mean cycle alone of 4.4 s. It had no limit on how fast it swung the arm at the top or braked with the elevator up, and would have been at risk of tipping. Part of the gain in traffic is not the robot: partners now call where they will stand at the Reef, and keep clear of the spot 1414 has called.

### The human player decides the cycle

The table above assumes human players who keep two Coral on the carpet at each bay. With `--feed=call` they drop one only after 1414 turns toward the bay, so the robot waits for the fall and the roll.

| Same 24 seeds, blue | Two kept on the carpet | Dropped on call |
| --- | ---: | ---: |
| Points alone | 179.5 | 143.5 (124–151) |
| Points with six robots | 146.6 | 132.1 (111–152) |
| Coral cycle alone, mean | 4.1 s | 5.6 s |
| Coral cycle with six robots, mean | 5.6 s | 6.6 s |
| Deep climbs with six robots | 24 of 24 | 24 of 24 |

An early design took Coral straight from the chute and scored 166.5 alone. Dropping on call is therefore worse than that design. The policy and the partners have changed since, and seeds in traffic vary by about 13 points.

## Known gaps

- A pilot program makes every choice with no hesitation. Human drivers will be slower.
- The robot collides as a square the width of its scoring side. The nose overlaps by 1 in if it is pushed into a wall.
- Coral does not collide with Reef pipes away from the Branch tips, and mechanisms do not collide with each other. The CAD clash check covers those.
- As a Coral goes on, the swing from the tool's 60° to a vertical L4 pipe is animated, not solved.
- Atoll ignores Algae on the carpet because the contract has no pose for it.
- It scores L1 only while that helps the Coral RP, or once no Branch is open. One tube in 20 is assumed to skip off the rim.
- Every Cage hangs at the deep height. Cages swing, but they do not tangle.
- A raised robot obeys its drive limits, but the simulator would not show it tipping if it broke them. [tip.py](../../tools/2025/physics/tip.py) covers that.
- Climbs fail only when alignment or time runs out. Slipping hooks and a rival's bump are not modelled.
- Pins (G425) and cards are not called. Rivals back away on a timer instead.
