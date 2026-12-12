# IHOT Arm Lab

A browser simulator for Team 1414’s three-joint arm on a four-module swerve drive. Watch a full-field CHARGED UP cycle, interrupt it with a new target, then use the classroom workspaces to investigate the decisions behind the motion. The browser computes trajectories from the robot’s current state.

## Start in class

Open **Arm Lab.html** in a recent WebGL 2 browser. The offline file contains the robot, field, fonts and application. The links to FIRST and match data require a connection.

1. **Watch Auto cycle.** A cone slides down the side chute into the intake. The chassis turns on the move and the arm starts deploying as the robot brakes. The opening cone, cube and cone make a 20-point link sequence. Press **Space** to pause, then use the timeline or arrow keys to study a handoff.
2. **Change the plan.** Select **Double shelf** while the empty robot drives toward the chute. The new route starts at the current pose and velocity. Select **Low chute** on the loaded return. The robot finishes the score and queues that pickup. You can also select a different compatible node while driving to the grid.
3. **Take the controls.** Press **M** for Live drive. During contact the controller finishes a safe fold before handing over. Drive with **WASD** and turn with **Q/E**. Click a grid node to request a score, including the pickup when empty. For a shorter exercise, use **P** to preload while idle, select the middle row with **2** and press **Space**.
4. **Explore the field.** Approach either charge station from an end. Use **Shift** for fine adjustments on the deck. Drive along the cable lane to see the bump lift each axle. Press **V** to cycle through cameras or choose **Top** from the sliders menu. In Auto the Perspective camera slowly orbits. A manual camera adjustment suspends the orbit and **H** restores it.
5. **Investigate.** In **Kinematics**, drag the inverse target. In **Planning**, try the two-inch offset and compare the two deployment curves. In **Dynamics**, scrub the speed plot to inspect wheel and arm loads. Returning to Simulator restores the suspended run.

Auto compares the extra points per estimated second for each compatible open node and piece at the chosen source. It includes the route, pickup, placement and any new link. Each high, middle or hybrid node earns 5, 3 or 2 TELEOP points. Every non-overlapping run of three adjacent pieces in a row adds 5 points. The robot keeps all placements until the grid is full, then starts a new board if looping is enabled. The 27-node exercise totals 135 points with nine links. It is an untimed cycling drill with an unlimited supply of pieces. The ranking is a one-step estimate. The controller solves the winning motion in detail and can try another candidate if it fails.

Reduced motion starts Auto paused with the orbit disabled. Append `?mode=live` to the page URL to open directly in Live drive.

## Controls

| Keys | Action |
| --- | --- |
| W / S, A / D | Move across the lanes, away from or toward the grid |
| Q / E, Shift | Rotate, hold Shift for precision |
| P, C, X | Preload or unload in Live, change piece, request next pickup source |
| 1 / 2 / 3 | Hybrid, middle, high |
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
bun test
bun run build
node tools/browser.mjs --full --grid
python3 tools/package.py
```

The build writes **output/Arm Lab.html** and **dist**. To deploy on a static HTTPS host, upload the contents of **dist**. Relative paths work under subdirectories. Serve **assembly.bin** as an opaque binary file. The application decodes its internal gzip stream. The supplied IHOT mark is embedded in the page and favicon. The interface uses the Tailwind Mist palette and the team’s #0779e1 accent. No backend, tokens, hosted assets or user accounts are required. Distributing either build shares the simplified robot geometry with recipients.

The optional demo generator uses Chrome to capture the actual app at 24 frames per second. Run it with an empty **output/frames** directory. The opening cycle plays at normal speed. The remainder shows a link, a route change, manual balance and the teaching workspaces.

```sh
node tools/clip.mjs
ffmpeg -framerate 24 -i output/frames/%04d.jpg -c:v libx264 -preset fast -crf 16 -pix_fmt yuv420p -movflags +faststart 'output/Arm Lab Demo.mp4'
```

## Code map

- [Kinematics](src/kinematics.ts) defines the shoulder, elbow, wrist, grip offsets, angle limits, bumper envelope and forward and inverse equations. [Intake](src/intake.ts) calculates the deformation between the rollers.
- [Navigation](src/navigation.ts) builds a visibility graph around expanded obstacles. It smooths the route with a cubic B-spline, budgets acceleration along the curve and reduces squared acceleration on the timed spline. [Handoff](src/handoff.ts) checks overlapping drive and arm moves.
- [Motion](src/motion.ts) searches reachable grip poses, scores pitch candidates in 2° steps, checks intermediate clearances, uses weighted A* when needed and coordinates the phases. [Match](src/match.ts) tracks scores, links, transitions and interrupted requests. [Drive](src/drive.ts) handles field-relative steering. [Physics](src/physics.ts) models the modules, mass distribution, motor loads and stability.
- [Robot](src/model.ts), [field](src/field.ts), [layout](src/fieldLayout.ts), [terrain response](src/terrain.ts), [station meshes](src/terrainModel.ts) and [lighting](src/lighting.ts) feed the [scene](src/scene.ts). [Trails](src/trails.ts) draws a rounded 32 cm wide ribbon and a 1.55 s fading piece trace. Colors show simulated speed. The width is a display choice. A Gaussian filter smooths the hand-driven trace without changing the physical path.
- [Controls](src/main.ts), [speed chart](src/profile.ts) and [icons](src/icons.ts) implement the classroom interface. [Tests](tests) exercise the planner and model. [Chrome checks](tools/browser.mjs) cover both builds, all 27 scores, replanning, reduced motion, mobile layout and interactive lessons.

## Driving reference

The Dynamics chart compares the planned drive with public [Zebra MotionWorks tracking from the 2023 Einstein playoffs](https://www.thebluealliance.com/event/2023cmptx). The analysis uses 68 robot-match tracks from 25 teams in 13 matches with data. It converts 10 Hz positions from feet to metres, splits missing or discontinuous segments, omits the first 18 seconds and estimates velocity with a nine-sample cubic Savitzky–Golay filter.

A crossing runs from the last sample inside one end’s 3 m line to the first sample inside the opposite line. Of 675 crossings, 459 stayed at or above 1 m/s with peaks no higher than 6 m/s. In that subset the median crossing took 3.5 s, the median peak was 4.33 m/s and the 90th percentile peak was 4.78 m/s. The timing excludes pickup, scoring and the two end zones. These are elite match references. The tags do not identify arm position, payload or robot heading. Reproduce the analysis with Python, NumPy and SciPy using `python3 tools/analyzeMatches.py`. The first run downloads [public match pages](https://www.thebluealliance.com/match/2023cmptx_f1m1).

## Geometry and scope

The supplied Onshape STEP provides the arm tubes, belts, sprockets, intake plates and drivetrain. Visualization edits include carbon-fiber twill, a gearbox opening, paired rollers, a continuous padded bumper and original condensed 1414 numerals inspired by Waldenburg. The belly pan has a lumped mass. A cone compresses through the front pair until its tip reaches the rear rollers. A cube pinches between one green and one black roller on the same side. The wrist stays in front and the chassis turns to reach behind it. Grip geometry and elastic recovery are estimates.

The [FIRST 2023 field STEP](https://firstfrc.blob.core.windows.net/frc2023/FieldAssets/CHARGEDUP2023Field-STEP.zip) and [manual](https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf) supply field dimensions and scoring rules. The 16.541 × 8.016 m field includes both ends, 22-inch node spacing, double shelves, a side chute, tilting charge stations and cable covers. The blue robot scores in the three blue grid sections. The chute feeds the cone tip-first down a modeled 35° slope. A guided release approximates seating on a pole or shelf. Deck tilt follows wheel contact with an estimated restoring torque and a 15° limit.

The visible CAD retains its original REV modules. The speed model assumes an [SDS MK5 R2](https://www.swervedrivespecialties.com/products/mk5i-swerve-module) upgrade with a NEO, 6.03∶1 gearing and a 4″ wheel. The manufacturer’s 16.9 ft/s (5.15 m/s) is free speed. Simulated travel depends on voltage, current, steering and traction. See the [lesson](TEACHING.md) for arm reductions and masses. The simulator assumes accurate localization, rigid links, ideal rolling and simplified contact. It omits other robots, impacts, full rules, electrical transients and motion after wheel lift. Timing and stability estimates require validation on hardware. See [notices](public/NOTICES.txt).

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
