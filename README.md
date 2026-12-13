# Carbon

A browser simulator for Team 1414’s three-joint arm on a four-module swerve drive. Watch a full-field CHARGED UP cycle, interrupt it with a new target, then use the classroom workspaces to investigate the decisions behind the motion. The browser computes trajectories from the robot’s current state.

## Start in class

Open [Carbon](https://carbon.ihot1414.com/) or the offline **Arm Lab.html** in a recent WebGL 2 browser. The offline file contains the robot, field, fonts and application. The links to FIRST and match data require a connection.

1. **Watch Auto cycle.** A cone slides down the side chute into the intake. On clear carpet, watch the shoulder start to unfold while the chassis is still moving. The wrist lines up as the robot turns and brakes. A human player throws cubes downfield. Watch the robot turn toward each predicted landing as the cube tumbles and bounces. A high cone, cube and cone in adjacent columns make a 20-point sequence. Press **Space** to pause, then use the timeline or arrow keys to study a handoff.
2. **Change the plan.** Select **Double shelf** while the empty robot drives toward the chute. The new route starts at the current pose and velocity. Select **Low chute** on the loaded return. The robot finishes the score and queues that pickup. You can also select a different compatible node while driving to the grid.
3. **Take the controls.** Press **M** for Live drive. During contact the controller finishes a safe fold before handing over. Drive with **WASD** and turn with **Q/E**. Click a grid node to request a score, including the pickup when empty. For a shorter exercise, use **P** to preload while idle, select the middle row with **2** and press **Space**.
4. **Explore the field.** Approach either charge station from an end. Use **Shift** for fine adjustments on the deck. Drive along the cable lane to see the bump lift each axle. Press **V** to cycle through cameras or choose **Top** from the camera menu. In Auto the Perspective camera slowly orbits. A manual camera adjustment suspends the orbit and **H** restores it.
5. **Investigate.** In **Kinematics**, drag the inverse target. In **Planning**, try the two-inch offset and compare the two deployment curves. In **Dynamics**, scrub the speed plot to inspect wheel and arm loads. Returning to Simulator restores the suspended run.

Auto compares the extra points per estimated second for each compatible open node and piece at the chosen source. It includes the route, pickup, placement and any new link. Each high, middle or hybrid node earns 5, 3 or 2 TELEOP points. Every non-overlapping run of three adjacent pieces in a row adds 5 points. The robot keeps all placements until the grid is full, then starts a new board if looping is enabled. The 27-node exercise totals 135 points with nine links. It is an untimed cycling drill with an unlimited supply of pieces. The ranking is a one-step estimate. The controller solves the winning motion in detail and can try another candidate if it fails.

The top bar measures the first **2:15** of each grid on the simulation clock. A piece counts when it settles. Last and average cycle times measure the intervals between scores, including pickups and retries. The first score starts the first full interval. At 0:00 the result stays visible while the grid drill continues. Reset the setup to start over.

Run `bun tools/game.ts` to compare one 135-second Auto game per championship recording, or supply individual seeds with `bun tools/game.ts 1 4 8`. The report groups strikes over 4 N·s by robot, merging consecutive strikes within 0.65 seconds. Hard and severe contacts peak at 50 and 100 N·s respectively. Aggregate cycle time weights each completed interval equally.

Reduced motion starts Auto paused with the orbit disabled. Append `?mode=live` to the page URL to open directly in Live drive.

## Repeat an experiment

Each load selects a run seed. The seed selects a Zebra recording and a common starting time for all five replay robots. It also varies the driving line, carpet texture under the wheels, feed aim, launch speed and spin, roller slip, grid setback and close scoring choices. The recorded tracks stay fixed. Each completed delivery advances the sequence. Pausing, rewinding, comparing candidate routes and retargeting during a throw leave that delivery intact.

Press **Backslash**, then open **Feed alignment**. **Replay seed** starts the same scenario again and gives you a shareable link. **Shuffle run** draws a new seed. The link reproduces initial conditions and automatic choices. Manual inputs must be repeated separately.

| Experiment | What to watch |
| --- | --- |
| [Fresh throw](https://carbon.ihot1414.com/?start=toss&traffic=0) | Wide shot of the incoming cube, carpet impacts and side grip |
| [Follow a deflection](https://carbon.ihot1414.com/?start=toss&seed=23) | At 1.30 s, team 125 clips a bouncing cube. The new pickup line follows the camera update at 1.43 s. |
| [Replay 1414](https://carbon.ihot1414.com/?seed=1414) | Same opening and throw sequence, with five replay robots |
| [See the driver's predictions at ¼×](https://carbon.ihot1414.com/?seed=0&view=top&t=2.2&speed=0.25) | Watch 3655 cross the planned route. Pause and use **0** to toggle the camera forecasts. |
| [Watch Auto change targets at ¼×](https://carbon.ihot1414.com/?seed=11&view=top&t=3.1&speed=0.25) | Open the driver station and watch the selected node change at 3.5 s. Rewind to see the original choice. |
| [Bumper contact at ¼×](https://carbon.ihot1414.com/?assist=0&seed=0&t=2.25&speed=0.25) | Watch the elbow rebound when 3655 hits the loaded robot at 2.70 s. |
| [Missed chute feed](https://carbon.ihot1414.com/?feed=32&traffic=0&seed=0) | A 32 cm miss, a second approach to the fallen cone and one score |
| [Calibration](https://carbon.ihot1414.com/?seed=0) | Fixed overhead throw, centered feeds, zero grid setback, smooth carpet and calibrated roller speed |
| [Chute comparison](https://carbon.ihot1414.com/?seed=0&toss=0) | Both pieces use the single substation |

To share a moment from the opening lap, add `&t=2.25&speed=0.25` to a seeded link. Time is in simulated seconds. Use any speed in the playback menu. **Replay seed** keeps the timestamp and **Shuffle run** starts at the beginning.

**Traffic predictions** shows what 1414 can see. A translucent cone widens toward each moving robot’s estimated position 1.6 seconds ahead. Its rounded end fades as the robot stops or leaves view. The display smooths recent estimates while steering uses the latest measurement. Scrubbing reconstructs the same view using only observations already available at that time. Use `&predictions=0` to hide the overlay without changing the drive.

## How the robot sees traffic

The simulator plays recorded motion for five other robots. The driver sees delayed pose measurements from a simulated 20 Hz camera. It uses up to 12 recent readings to estimate position, velocity and turning rate. A closer robot can block the view. The camera model assumes a 7.5 m range, 80 ms latency, a small calibration bias and errors that increase with distance. These are simulation estimates.

Every tenth of a second, Auto checks the next 1.6 seconds of its own route against the estimated motion of nearby robots. It allows more space as uncertainty grows. It can steer around a crossing, slow down, yield or back out and rejoin. With the route on Auto, a blocked passage can send 1414 around the other side of the charge station or across its deck. Its speed ribbon shows the driven path and the latest intended line. In Live, the same observations inform steering assistance. Press **9** to switch assist on or off during a run. Compare [assisted](https://carbon.ihot1414.com/?seed=1414) and [direct](https://carbon.ihot1414.com/?seed=1414&assist=0) using the same recording, start time and delivery.

The arm stays folded on the charge station, including its ramps. On clear carpet it can open while the chassis brakes. The controller checks the projected path of the rollers and the carried piece as well as bumper clearance. If a robot cuts in, the shoulder can reverse along the checked joint path while the wheels keep steering. Gripping and releasing wait for alignment. Once the rollers have secured a cube, the chassis can sidestep while the arm lifts. It responds sooner to fast approaches and waits for a closer threat at lower speeds.

With traffic assist enabled, Auto looks for a nearby open node when the chosen bay stays blocked or the robot stops making progress. It uses the measured position and velocity to favor a short, clear approach that suits the piece. Placement points, links and the next trip out also count. If the new approach closes at the grid, Auto can make one last adjustment to a closer node within one column's width of the robot. Click a node to keep that choice fixed, even if it is already highlighted. Scrub across a decision to see the goal marker and grid selection move together.

Loose cubes can be pushed by 1414 or by the five replay robots. A hit can make a resting cube slide, spin, bounce or get knocked out of play. In Live, choose a floor cube, nudge it with the bumper, let it settle and press **Space** to collect it. In Auto the driver keeps tracking the same cube after a hit. If it ends up trapped against a wall or outside the field, the attempt can end without a grip.

The worker runs the physics and decisions in time order so the result can be scrubbed. Only the physics engine has access to exact peer motion. A sudden turn, a blind spot or a blocked dock can still lead to contact. After a shove the robot works back from its measured pose. If a cube is knocked away, the pickup target changes only after a delayed image. An unreachable throw can require a new feed for the same assignment. A blocked pickup or release earns no points. The score appears when the piece settles.

## Watch the arm flex

In [Live drive on an empty field](https://carbon.ihot1414.com/?mode=live&traffic=0&seed=1414), press **P** to preload. Accelerate, reverse, and release the keys. Watch the tall elbow keep moving after the base brakes. Rotate with **Q/E**, cross the cable cover, then repeat empty. A steady speed on level carpet gives a much smaller response than a change of momentum.

The arm uses five damped springs. Shoulder, elbow and wrist flex by up to 2° each, with gear play at reversals. The mount can lean sideways by 1.45° and twist by 1.05°. The solver uses link inertia, payload, chassis acceleration and rotation, and the ground under each wheel. The response fades at precise roller contact while the springs keep moving. Auto samples at 180 Hz, preserves the swing through handoffs and reuses the same motion on rewind. Live drive follows measured steps and settles at rest. The stiffness, damping and road profile are estimates.

## Controls

| Keys | Action |
| --- | --- |
| W / S, A / D | Move across the lanes, away from or toward the grid |
| Q / E, Shift | Rotate, hold Shift for precision |
| P, C, X | Preload or unload in Live, change piece, request next pickup source |
| 1 / 2 / 3 | Hybrid, middle, high |
| 4 / 5 / 6 | Cycle preferred routes, toggle traffic, cycle camera subjects |
| 7 / 8 / 9 | Offset or center a feed, recover a dropped piece in Live, toggle passing assist |
| 0 | Toggle traffic predictions |
| G, arrow keys | Toggle nearest-node selection, aim manually |
| Space, Enter | Intake or score, run the selected node including pickup if needed |
| M, R | Switch Live and Auto, reset idle Live or rewind playback |
| Space, ← / →, ↑ / ↓ | Play or pause a trajectory, step by 0.1 s or 1 s |
| [ / ], L | Adjust playback speed, loop Auto cycle |
| I, Y, V, H | Intake close-up, all grids, cycle cameras, reset view |
| J / K / U / O, Shift | Orbit, hold Shift to pan |
| + / −, B, F | Zoom, toggle joint labels, fullscreen |
| N, T | Toggle the floor trace and the 3D piece trace independently |
| Backslash | Show or hide the control panel |
| Z, Tab, Shift+Tab, Enter | Cycle workspaces, move focus, activate the focused control |
| Arrows on a slider | Adjust a joint, target, error, mass or time |
| ?, Esc | Keyboard reference, close a dialog or menu |

You can also click the 3D rings and the 27 sidebar targets. Drag to orbit, right-drag to pan, scroll to zoom and click the joint plot to seek. Switch to **Kinematics → Inverse** to drag a grip target or set it with sliders. On a phone, use the panel icon at the right end of the navigation bar to open the controls. The **Top** camera stays fixed over the full field so you can compare curved drives. The **Grid** camera frames all three sections. The **Side** camera isolates one section for clearance checks.

See [the teaching guide](TEACHING.md) for a 30-minute lesson, a worked example and programming challenges.

## Run and package

Use Bun, Node 22.12 or newer and a local installation of Google Chrome for the browser tests.

```sh
bun install --frozen-lockfile
bun run dev
bun test tests
bun tools/benchmark.ts 1414
bun run build
node tools/browser.mjs --full --grid
python3 tools/package.py
```

The build writes **output/Arm Lab.html** and **dist**. To deploy on a static HTTPS host, upload the contents of **dist**. Relative paths work under subdirectories. Serve **assembly.bin** as an opaque binary file. The application decodes its internal gzip stream. The supplied CARBON wordmark identifies the simulator. The social image in `public/og-carbon.png` uses the robot assembly. The interface uses the Tailwind Mist palette and the team’s #0779e1 accent. No backend, tokens, hosted assets or user accounts are required. Distributing either build shares the simplified robot geometry with recipients.

The optional demo generator uses Chrome to capture the actual app at 24 frames per second. Run it with an empty **output/frames** directory. The opening cycle plays at normal speed. The remaining footage shows a thrown cube, the first link, bumper contact, the teaching workspaces and recovery after a miss.

```sh
node tools/clip.mjs
ffmpeg -framerate 24 -i output/frames/%04d.jpg -c:v libx264 -preset fast -crf 16 -pix_fmt yuv420p -movflags +faststart 'output/Arm Lab Demo.mp4'
```

## Code map

- [Kinematics](src/kinematics.ts) defines the shoulder, elbow, wrist, grip offsets, angle limits, bumper envelope and forward and inverse equations. [Intake](src/intake.ts) calculates the deformation between the rollers.
- [Navigation](src/navigation.ts) builds a visibility graph around expanded obstacles. It smooths the route with a cubic B-spline, budgets acceleration along the curve and reduces squared acceleration on the timed spline. [Handoff](src/handoff.ts) checks overlapping drive and arm moves.
- [Motion](src/motion.ts) searches reachable grip poses, scores pitch candidates in 2° steps, checks intermediate clearances, uses weighted A* when needed and coordinates the phases. [Approach](src/approach.ts) works back from each stop to start the reach while driving, checking terrain, motor loads, stability and clearance from the field and other robots. [Match](src/match.ts) tracks scores, links, transitions and interrupted requests. [Drive](src/drive.ts) handles field-relative steering. [Physics](src/physics.ts) models the modules, mass distribution, motor loads and stability.
- [Robot](src/model.ts), [field](src/field.ts), [layout](src/fieldLayout.ts), [terrain response](src/terrain.ts), [station meshes](src/terrainModel.ts) and [lighting](src/lighting.ts) feed the [scene](src/scene.ts). [Trails](src/trails.ts) draws a rounded 32 cm wide ribbon and a 1.55 s fading piece trace. Colors show simulated speed. The width is a display choice. A Gaussian filter smooths the hand-driven trace without changing the physical path.
- [Controls](src/main.ts), [speed chart](src/profile.ts) and [icons](src/icons.ts) implement the classroom interface. [Tests](tests) exercise the planner and model. [Chrome checks](tools/browser.mjs) cover both builds, all 27 scores, replanning, reduced motion, mobile layout and interactive lessons.
- [Joint compliance](src/compliance.ts) uses the same link loads as the motor model. [Road input](src/roadInput.ts) samples carpet and tape at four wheel contacts. [Variation](src/variation.ts) separates per-delivery draws from run-wide conditions.
- [Throws](src/cubeThrow.ts), [tumbling](src/cubeTumble.ts), [robot surfaces](src/cubeBumpers.ts) and [intercepts](src/throwTraffic.ts) model cubes on the way in. [Floor cubes](src/cubeFloor.ts) keeps loose pieces moving in Live and replay. [Capture](src/capture.ts), [scoring releases](src/pieceMotion.ts) and [recovery](src/recovery.ts) model the handoff and resting piece.
- [Traffic](src/traffic.ts) maintains the world clock. [Perception](src/perception.ts) turns camera samples into short-term forecasts. [Passing](src/passing.ts) compares steering commands, [passage selection](src/passage.ts) checks alternate crossings, [the reach guard](src/reachGuard.ts) coordinates the arm and drive and [avoidance](src/avoidance.ts) assists Live driving. [Contacts](src/contacts.ts) applies [bumper impulses](src/bumperContact.ts) to both chassis. [Scoring](src/scoring.ts) compares open nodes while loaded. [Recovery](src/rejoin.ts) joins successive attempts. [Lookahead](src/lookahead.ts) prepares playback in a worker and [course projection](src/course.ts) draws the driver's current intent.

## Driving reference

The selectable traffic uses eight complete six-team recordings. The simulator removes one team and substitutes 1414. Replacing a red robot mirrors the field and swaps the alliance colors. Tracks are filtered and adjusted for the modeled bumper and field boundaries, then played forward and backward. Heading is estimated. The other robot mechanisms represent common 2023 designs. Regenerate the offline tracks with [packZebra.py](tools/packZebra.py).

Run `bun tools/benchmark.ts 1414` to sample 27 consecutive placements every 5 ms. It reports TELEOP points, elapsed time, release-to-motion delay, arm deflection, steering revisions, cube contacts, bumper clearance, motor utilization and time below 2.65 m/s during drive phases between field X = −9.5 and −2.5 m. Set the seed to 0 for calibration. A new seed can draw a different recording and change the pickup distance, so compare like runs. For a fixed recording, use the cycle count and zero-based recording index, for example `bun tools/benchmark.ts 4463 27 5`.

The Dynamics chart compares the planned drive with public [Zebra MotionWorks tracking from the 2023 Einstein playoffs](https://www.thebluealliance.com/event/2023cmptx). The analysis uses 68 robot-match tracks from 25 teams in 13 matches with data. It converts 10 Hz positions from feet to metres, splits missing or discontinuous segments, omits the first 18 seconds and estimates velocity with a nine-sample cubic Savitzky–Golay filter.

A crossing runs from the last sample inside one end’s 3 m line to the first sample inside the opposite line. Of 675 crossings, 459 stayed at or above 1 m/s with peaks no higher than 6 m/s. In that subset the median crossing took 3.5 s, the median peak was 4.33 m/s and the 90th percentile peak was 4.78 m/s. The timing excludes pickup, scoring and the two end zones. These are elite match references. The tags do not identify arm position, payload or robot heading. Reproduce the analysis with Python, NumPy and SciPy using `python3 tools/analyzeMatches.py`. The first run downloads [public match pages](https://www.thebluealliance.com/match/2023cmptx_f1m1).

## Geometry and scope

The supplied Onshape STEP provides the arm tubes, belts, sprockets, intake plates and drivetrain. Visualization edits include carbon-fiber twill, a gearbox opening, paired rollers, a continuous padded bumper and original condensed 1414 numerals inspired by Waldenburg. The belly pan has a lumped mass. A cone compresses through the front pair until its tip reaches the rear rollers. A cube pinches between the front and rear rollers on one side. The wrist stays in front and the chassis turns to reach behind it. Grip geometry and elastic recovery are estimates.

The [FIRST 2023 field STEP](https://firstfrc.blob.core.windows.net/frc2023/FieldAssets/CHARGEDUP2023Field-STEP.zip) and [manual](https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf) supply field dimensions and scoring rules. The 16.541 × 8.016 m field includes both ends, 22-inch node spacing, double shelves, a side chute, tilting charge stations and cable covers. The blue robot scores in the three blue grid sections. The chute feeds the cone tip-first down a modeled 35° slope. After release, planar contact models resolve the cone opening against a post or the inflated cube against the grid. Deck tilt follows wheel contact with an estimated restoring torque and a 15° limit.

For a [cone feed](src/coneFeed.ts), the starting position, push duration, push strength and sliding friction vary by delivery. The cone accelerates from rest. The rollers match the incoming tip speed and brake as the rim crosses the lip. The push and friction ranges are estimates. Seed zero starts under gravity alone.

In seeded runs the cube leaves the single side chute with its center 0.88–0.96 m above the carpet. Compare the [side feed in Einstein Final 1](https://www.youtube.com/watch?v=yovTwDUIJI4&t=33s), [successive rebounds from the other camera](https://www.youtube.com/watch?v=bsm9PXHaclw&t=30s) and a [deflection in Final 2](https://www.youtube.com/watch?v=PFW2Sc3shaA&t=37s). Initial aims favor the loading lane. The inflatable can tumble, skid, rebound from the guardrail or get knocked away after it stops. Its printed panels rotate with the body. Seed zero retains the original 2.30 m overhead launch for the projectile exercise.

The visible CAD retains its original REV modules. The speed model assumes an [SDS MK5 R2](https://www.swervedrivespecialties.com/products/mk5i-swerve-module) upgrade with a NEO, 6.03∶1 gearing and a 4″ wheel. The manufacturer’s 16.9 ft/s (5.15 m/s) is free speed. The commanded acceleration limit is 6.15 m/s². Actual acceleration depends on mass, voltage, current, steering, traction and stability. A collision can briefly spin a module above its commanded speed. See the [lesson](TEACHING.md) for arm reductions and masses. The simulator assumes accurate localization of the controlled chassis, ideal rolling and simplified contact. The gripper checks traction and geometry and can miss. Bumper collisions use oriented squares, estimated restitution and friction at up to 1/180 s per step. A hit transfers momentum and yaw to both machines, which then steer back toward their paths. The 71 g incoming cube can strike simplified bumper pads and folded mechanisms. It has negligible effect on the replay robots, whose paths are prescribed for this interaction. Auto starts with the requested throw and estimates changes from sampled positions. Cube observations use delayed physical states. Only the other robots carry added measurement noise. Misses and scoring releases use a planar contact model. Neighboring pieces do not collide. Full rules, electrical transients and motion after wheel lift are outside the model. Timing and stability estimates require validation on hardware. See [notices](public/NOTICES.txt).

## Rebuild meshes

The prebuilt mesh in **public** is sufficient to edit, run and deploy the application. The source archive includes tests and the scripts for building the standalone HTML, site files and demo. For geometry regeneration, supply the same revisions as **cad/robot.step** and **cad/field.step**. The original STEP files are excluded from the archives.

```sh
mkdir -p cad
uv venv --python 3.12
uv pip install cadquery-ocp==8.0.1.1.0 numpy==2.5.5 scipy==1.18.1 embreex==4.4.0.post1
.venv/bin/python tools/extract.py > cad/robot.txt
.venv/bin/python tools/extract.py field > cad/field.txt
.venv/bin/python tools/pack.py
.venv/bin/python tools/packField.py
bun run build
```

The packer selects occurrences by ID. Recheck occurrence tables, pivots and material assignments before changing STEP revisions. The packer quantizes positions to 0.1 mm, bakes occlusion by rigid assembly and batches by material.
