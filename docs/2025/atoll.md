# Test the 2025 Atoll robot

Atoll is a [paper design](https://github.com/ihot-team1414/carbonsim/blob/44327ab3d20a477b2c9b32eddee2caa116b5c380/docs/2025/design.md#L5). [Team 1414 competed with Sentry](https://www.ihotrobotics.com/our-robots). Competition film helps check the ball, carpet and field. It cannot establish a success rate for Atoll.

Test the Atoll CAD on carpet, at a Reef face, at the Barge Net or at the Processor. The stations run independently, without a match clock or alliance scorer. For climb loads, open **Trials → Cage pull** and follow the [separate cage guide](cage.md).

## Run a trial

Start `bun run dev` and open `/bench/?trial=atoll-l4`. **L4 right** plays automatically. The standalone `output/Arm Lab Bench.html` opens the same trial. Choose **Trials** to switch runs.

| Query after `/bench/` | What to watch |
| --- | --- |
| `?trial=atoll` | Atoll drives into a stationary Coral, transfers it, raises it to L4 and ejects in open space |
| `?trial=atoll-spring-l4`, `-l3` or `-l2` | **Loose L4 / L3 / L2**. A spring lifts the intake as the tube enters. Watch for slip during transfer and release |
| `?trial=atoll-l4` or `?trial=atoll-l4-left` | Straight vertical branches on the right or left |
| `?trial=atoll-l3` or `?trial=atoll-l3-left` | Angled branches at the middle height |
| `?trial=atoll-l2` or `?trial=atoll-l2-left` | Low angled branches near the trough |
| `?trial=atoll-algae-low` or `?trial=atoll-algae-high` | Approach a loose ball on two branches, lift it clear, withdraw and carry it |
| `?trial=atoll-net-target` | A high shot clears the rails, lands in the Net and loads the mesh |
| `?trial=atoll-processor-target` | A low feed enters the mouth, turns left and rolls under the sensor array |
| `?trial=atoll-net` | A loose Algae starts between the jaws, rides up and leaves on a high shot |
| `?trial=atoll-processor` | The same ball leaves at the low processor pose |

Press **Space** to pause or resume. Drag the timeline or step one 120 Hz tick with **← / →**. Use **I** for the intake view and **X** for collision shapes. **Shift+R** repeats the recorded commands. **R** resets to the start and clears the run.

To take over, drive with **W A S D** relative to the camera, turn with **Q / E** and hold **Shift** to slow down. Use **↑ / ↓** for poses, **F** to toggle intake and hold **V** to eject. New commands replace the rest of the recording. Choose the named trial again to restore the original.

The [sequences](../../src/2025/trial.ts) provide drive, joint and roller commands without sensor corrections. The [placement trial](../../src/2025/placement.ts) adds a strafe, ejection, retreat and return to `carry_coral` after pickup. Each release trial starts with a loose ball in the jaw pocket. Use the two open-carpet trials to isolate the launch from the target.

## Follow one loose pipe

Start with **Loose L4**. This uses the [spring intake](../../src/2025/robots/atollSpring.ts) at 960 physics steps per second and 120 commands per second. The nose has no opening command. The pipe must lift it and pass between the powered wheels. No grip or transport path attaches the pipe. Compare the original L4 recording to see the effect of the commanded nose and the grip model.

The [drawing](../../src/2025/design.json) gives 9.9 lbf at the roller and a 40° opening limit. The model turns that force into preload at the pivot and estimates 0.8 N·m/rad of incremental stiffness and 0.15 N·m·s/rad of damping. The two shafts have 8 and 7 individual wheel bands. The narrow flex wheels and wide angled wheels have different radii, widths, friction and stiffness. A hard 0.64 in spacer envelope spans the wheel gaps. The handedness follows the free idler axes in the [CAD](https://github.com/ihot-team1414/carbonsim/blob/44327ab3d20a477b2c9b32eddee2caa116b5c380/tools/2025/cad/intake.py). The archived pickup solver used the opposite lateral projection. Check the purchased wheels in their installed direction, especially on crooked pickups.

The [driver sequence](../../src/2025/springTrial.ts) runs the intake at half command, brakes before folding and keeps the carriage at hover height while the pipe swings clear. On L2 and L3 the robot backs up after 125 ms of feeding, raises the jaws 30 mm and continues feeding for 300 ms. Waiting at the wall can pinch the rim against the upright and pull the pipe back off the tip. L4 uses the original vertical release. Both sets of rear jaws still flex about commanded positions.

### Enable the hood sensors

The interactive trials replay fixed inputs. Run the [live controller](../../tools/2025/pickup.ts) to generate a new set of commands. Use unused output names.

```sh
mkdir -p output
bun run check:pickup --yaw-deg=35 --shim-mm 6.35 --bench output/angled.bench.json
bun run check:pickup --yaw-deg=-35 --shim-mm 6.35 --bench output/timeout.bench.json
bun run check:trial output/angled.bench.json --repeat --score 'L4 right'
bun run check:trial output/timeout.bench.json --repeat
bun run check:pickup --sample typical --seed 97 --physics-rate 480 --json
bun run check:pickup --sample typical --seed 97 --physics-rate 960 --json
```

Each [hood eye](../../src/2025/hood.ts) must see a clear mouth and an entering object. For folding, require both readings within 32 mm of the hood and within 22 mm of one another over at least three exposures spanning 25 ms. The model assumes 100 Hz sampling, 10 ms delivery latency, 1 mm bounded noise, 1 mm resolution and a 10 mm blind zone. After a quarter-second wait the drive and rollers stop. The saved file contains the commands chosen from these readings. Replaying with a different pipe will keep those commands. Rerun `check:pickup` to let the sensors decide again.

At 1 m/s with the nominal L4 setup and the 6.35 mm setback, +35° folded at 1.05 s and scored. At −35° the interlock stopped the pickup. On straight approaches, seeds 3, 11, 71, 97, 121, 182, 511, 524, 717, 912, 1094, 1292, 1313, 1414, 1824 and 2207 gave 13/16 scores at 480 Hz and 16/16 at 960 Hz in Typical mode. Removing the setback made no difference on those starts. Seeds 97, 121 and 717 passed the interlock at both rates. Their scores changed with the solver rate. Treat these as numerically sensitive cases. Another 16 starts (16, 29, 82, 150, 209, 479, 674, 909, 1095, 1247, 1423, 1732, 1884, 2265, 2797, 3409) produced 15 scores at 480 Hz and 16 at both 960 and 1,920 Hz with the drawing mounts. The Bench uses 960 Hz for this rig. These counts describe the listed simulation inputs only.

## Pick up and score Algae

In the Reef pickups the ball starts 50 mm above its drawing centre and settles onto the branches under gravity. This prevents a larger specimen from starting inside the pins. The robot drives in at a commanded 0.9 m/s, raises the carriage 80 mm and backs out while pulsing the rollers. The commands approximate the jaw opening during spring travel. A grip must form through contact and can slip. Repeat **High Algae pickup** with Typical seeds 101 and 10 to compare a catch with a miss. Look at the rear wheels as the robot backs away.

The [target geometry](../../src/2025/targets.ts) uses the [FIRST drawing package](https://firstfrc.blob.core.windows.net/frc2025/FieldAssets/2025FieldDrawings.pdf) assemblies GE-25100 and GE-25200. The practice sensors implement these checks.

- **Net.** Two steel rails have centrelines 87.43 in above the carpet. Four curved spans have a nominal low point of 76 in. Open ribs let a ball roll between spans. A loose Algae must stay inside for 0.15 s, touching mesh directly or through another ball and clear of the robot. A bounce out cancels the score. The 0.15 s window is a bench filter. Each span moves vertically with an estimated effective mass of 1.4 kg, stiffness of 1,400 N/m and damping of 65 N·s/m. Measure a loaded sag and rebound before relying on those values.
- **Processor.** The 28 × 20 in mouth has 4 in corner radii and a centre height of 17 in. The ball centre must enter over the ramp and then pass the array 23.227 in to the left. The ramp falls 0.091134 m per metre toward −X. The second plane approximates the beam trigger. Entry alone earns no score.

See the [2025 measurements](../kickoff/observations/2025.md) for evidence about ball variation and the [target tests](../../tests/atollTargets.test.ts) for catches, misses and rebounds.

## Check the placement and loads

**Watch the bore after Atoll backs away.** In the [reef model](../../src/2025/reef.ts), X runs along the face, Y points up and +Z points toward the robot. L4 is vertical. L2 and L3 rise 35° above horizontal. A branch marked `pin` collides with the inside of the pipe. The `threaded` helper checks where the finite branch crosses the bore's middle plane. It applies no force.

The bench reports a **score** when a Coral rests clear of the robot for 0.35 s with its centre in the branch's clearance cylinder, at least one branch radius (0.83 in) past the tip. A score alone does not check threading or continued support. The [placement tests](../../tests/atollPlace.test.ts) also require the same pipe to sleep while threaded for over a second, a loaded inner wall and over 0.45 m of robot retreat. They include lateral misses and a plugged bore.

Open **Trials → Roller loads** after a run. Select a shaft, choose **Go to peak**, then **View this frame** to inspect what squeezed the piece. **Save CSV** exports the retained trace at the selected physics rate. The timeline advances in 120 Hz command steps. Compare the following readings separately.

| Reading | Meaning |
| --- | --- |
| Shaft load and tread speed | Normal force in N across all pressed pieces on that shaft and simulated tread speed in m/s, positive inward. **All shafts** adds the loads at each tick. |
| CLI `Peak roller force` | Largest [summed shaft normal load](../../shared/physics/rigid/wheels.ts) on one pressed piece at any tick. This excludes the reaction at a passive backstop. |
| CLI `gripped` | Holding force limit in N when the grip formed. Friction and available motor pull constrain it. |
| CLI `released` | Peak speed magnitude in m/s during the [continuous ejection contact](../../shared/trial/index.ts), starting at release. A later bounce or free fall is excluded. |

Measure the load at the same shaft, gap, speed and ball condition on the real intake. The summed force cannot establish local pressure or a safe load for one wheel.

Open **Trials → Wheel loads** to inspect the four swerve modules, frame contact and available drive. Jump to **First lift** or **First tip** when available and select **View this frame** to see the robot at that tick. A positive gap means the tire lost contact. A negative gap records tire compression.

## Repeat with different pieces

Under **Trials → Physical variation**, choose **Typical** or **Full range**, enter a seed and select **Apply**. **New sample** changes the seed. For example, open `/bench/?trial=atoll-net&sample=typical&seed=37`. The two modes vary pieces, hardware and field properties. Use the same seed, start and piece IDs when comparing revisions. A random draw rarely lands at a limit. For exact endpoints, [fix both ends of a profile range](../kickoff/specimens.md).

The browser starts with a fresh Typical sample and keeps it when you switch trials. **Nominal** fixes the dimensions and materials. All three modes enable [contact reactions](../../src/bench/experiment.ts), wheel load transfer, pitch and roll, held-piece mass and swept ball checks. Older recordings without a sample retain the original solver settings until you apply a mode.

The [Atoll model](../../src/2025/robots/atoll.ts) maps 15 CAD mass groups totalling 19.53 kg into the joints of the 62.82 kg assembly. The [robot solver](../kickoff/tipping.md) moves the actual carriage, first stage, jaws, arm, intake and climber, plus any held piece. At the drawing's `load` pose, the unloaded centre is 288 mm above the carpet. It rises to 494 mm at `L4` and 497 mm at `net`. The wiring allowance stays with the chassis. The separate cage calculation uses the drawing's home-pose centre.

Try `bun tools/kickoff/stability.ts src/2025/robots/atoll.ts --pose load --pose L4 --pose net --az=-6`. On level carpet, the predicted right edge margins are +111, +4 and −24 mm at a constant −6 m/s² along chassis Z. These are [static load estimates](../kickoff/stability.md). A brief pulse can unload a wheel and still end upright. Check the actual robot on scales before setting acceleration limits.

## Mast and intake flex

Selecting any physical variation mode, including **Nominal**, enables [four compliant mounts](../../src/2025/robots/atollFlex.ts) on the built-in CAD robot. A robot loaded from a file keeps the mount settings in that file. The [link model](../kickoff/link-flex.md) moves the attached colliders, rollers, jaws and CAD together. The encoder still reports the driven joint position.

The [archived design study](https://github.com/ihot-team1414/carbonsim/blob/44327ab3d20a477b2c9b32eddee2caa116b5c380/tools/2025/physics/tip.py) estimates full-lift transverse stiffnesses of 190 and 250 lbf/in and torsion of 7,000 in·lbf/rad (791 N·m/rad). The simulation splits each transverse compliance equally between translation and bending at the arm pivot. Carriage mass and centroid come from the 8.80 kg subtree at L4. An estimated 120 mm radius of gyration accounts for inertia omitted by treating CAD groups as points. The intake and two jaws use paired aluminum plate estimates. These rates, stops and damping need load tests.

At 120 Hz, reversing a simulated ±4 rad/s turn with the carriage raised displaced the hand by about 18 mm from the rigid pose. In a separate 0.65 m/s approach to a 50 mm post the floor roller yielded 8.1 mm and the high front roller yielded 24.9 mm along the contact normal. Across 60 to 240 Hz the corresponding ranges were 5.6–10.4 mm and 23.3–25.6 mm. Allow for that numerical spread when checking clearance. The rates and carried centroids stay at the L4 reference as the arm folds. The model cannot predict a broken plate, a bent axle or cable stretch.

Run `bun test tests/atollFlex.test.ts tests/assemblyBalance.test.ts` for the mass, turn, impact and release checks. The branch recordings continue for four seconds in the carry pose after retreat so that a pipe can finish rocking on an angled branch.

## Reproduce the checks

From the repository root, list the available sequences, check joint travel and replay a placement twice.

```sh
bun run check:trial --list
bun run check:trial atoll-algae-high --seed 101 --held --repeat
bun run check:trial atoll-net-target --score Net
bun run check:trial atoll-processor-target --score Processor --wheel-csv output/processor-wheels.csv
bun run kickoff:repeatability atoll-algae-low --seeds 2001..2064
bun run check:trial atoll-net --sample typical --seed 37 --repeat
bun run check:trial '/bench/?trial=atoll-l4&sample=typical&seed=37' --score 'L4 right' --repeat
bun run check:robot src/2025/robots/atoll.ts
bun run check:trial atoll-l4 --robot src/2025/robots/atoll.ts --repeat --score 'L4 right'
bun test --timeout 100000 tests/atollPlace.test.ts tests/atollAlgae.test.ts tests/atollMesh.test.ts tests/benchTrials.test.ts
```

The [travel checker](../../tools/robots/check.ts) reports **REVIEW** for the stock robot. Moving the carriage straight to its minimum from `stow` stops at an arm–intake collision. Move to `start` first and keep the other joints there while lowering. A separate [shortcut test](../../tests/atoll.test.ts) shows why the move from `load` to `carry_coral` needs `hover` in between.

The [trial checker](../../tools/check-trial.ts) uses Nominal for a bare trial name. `--repeat` compares both results including the final state hash. `--score` requires the named score still to count at the end. `--held` requires a piece in the grip at the end. Use `--json` for the event log, `--csv output/loads.csv` for [shaft readings](../../shared/trial/loads.ts) and `--wheel-csv` for [wheel readings](../../shared/trial/support.ts). Create the output folder first and choose a new filename each time.

**To replay a sampled run**, use **Save and share → Save a file** and pass the saved `.bench.json` path in place of `atoll-l4`. A link containing the full recording also works. A named trial link carries the browser's `sample` and `seed` parameters into the CLI. A recording fragment takes priority over the query. To change only the seed or the mode of a recording, supply `--seed N` or `--sample typical|limits|nominal`. On a plain trial `--seed` selects Typical. The two variable modes draw a fresh seed when none is available. Check the printed sample mode and seed. A link that kept only the start has no commands to replay.

### Try a revision

```sh
mkdir -p output
bun tools/robots/config.ts src/2025/robots/atoll.ts > output/atoll.json
```

Keep the [joint names and roller programs](../architecture/new-robot.md) compatible. In a copy of the JSON, find `carriage` under `spec.joints` and change its `rate` to 0.2 m/s. Run **L4 right**, open **Atoll**, tick **Replay this run with the new robot** and choose **Load a robot from files**. Select the copy alone for collision geometry or include [the matching mesh](../../public/robots/atoll.bin) for the CAD view. The slower lift misses the branch on the same commands. Re-select **L4 right** to restore the original.

For a broader check, run `bun test --timeout 100000 tests/atoll*.test.ts tests/benchTrials.test.ts`. The [transfer sweep](../../tests/atoll.test.ts) covers 225 combinations of approach speed (0.8–1.2 m/s), lateral offset (±20 mm) and pipe heading (±5°). It requires a held height above 1.9 m, one release, no mechanism clash and peak squeeze below 330 N. These are regression criteria for fixed inputs. They establish neither field success rates nor hardware limits. For the built and portable interfaces, run `bun run build` then `node tools/bench-trials-browser.mjs`.

## Geometry and calibration

[design.json](../../src/2025/design.json) records inches, degrees, pounds and seconds. The drawing uses +X forward, +Y left and +Z up. [The robot adapter](../../src/2025/robots/atoll.ts) maps those to forward, up and right in metres and radians. It defines the rectangular bumpers, swerve drive, six driven joints and two linked followers, the loaded jaw angles, roller programs and contact solids. The render mesh follows the same links. The contact solids approximate the parts that touch pieces, the field or each other.

[Nominal Coral](../../src/2025/pieces.ts) has a 4.5 in outside diameter, 4 in bore and 11.875 in length. The 1.45 lb design load gives its annular mass moments. Tread contacts test the annular end, bore and outside wall. Branch pins use the polygonal cavity. Ordinary rigid fixtures and robot rails still see the outside cylinder. Use a pin or a separate detailed collision model to evaluate insertion. **Full range** uses the [11.75–12 in length and 1.1–1.8 lb mass limits](../architecture/material-sources.md#piece-dimensions-and-mass). The size multiplier also scales both diameters. To study cut length alone, hold the bore and outside diameter fixed in a separate piece definition.

The archived arm and intake drawings at the commit below identify the contact parts. The Algae rest uses a 6061 aluminum rod (0506) and two acetal sleeves (0505). Two more acetal rub rails (0512) guide Coral on the wheel plate. The intake back, hood and angled guides use polycarbonate (0230, 0232–0234). Each collider uses its own estimated [contact properties](../architecture/materials.md). The roller tread has separate friction and stiffness.

The original Coral trial commands full intake speed during the approach and the first 42 braking ticks. The nose starts closing after 10 of those ticks. The rollers stop for 24 ticks before folding. Its grip can slip or re-form on the wrong side during handoff. For example, at 480 Hz the original nominal L3 handoff slipped before placement. Use the loose version for intake geometry decisions and repeat at a finer rate.

### Algae diameter, compression and release

FIRST checks [diameter, 16–16.5 in](../kickoff/observations/2025.md#inflation-and-mass). The available videos report no measured pressure. The model uses a 16.25 in thin shell and one 1.012 kg reference mass. **Typical** uses event crosshatch stock with an estimated 16.125–16.375 in diameter range. **Full range** uses the whole diameter range and samples crosshatch and clamshell equally for testing. The two molds have different [mass and stiffness ranges](../kickoff/specimens.md#what-the-profiles-approximate). There is no calibrated pressure input for Algae.

A [45 lb plate test](../kickoff/observations/2025.md#compression-under-a-plate) shortened one 16.5 in crosshatch ball by about 95 mm and one clamshell by 121 mm, with about 6 mm uncertainty. Dividing roughly 200 N by the total shortening gives 2.1 and 1.7 kN/m across both broad contacts. The nominal `plateStiffness` uses 2.1 kN/m. The [local ball spring](../../shared/materials/index.ts) starts at an estimated 2.6 kN/m, with separate front and rear tread stiffnesses of 2.4 and 3.5 kN/m. A plate test or a filmed dent cannot tell you the force at one wheel.

The [Algae tests](../../tests/atollAlgae.test.ts) use a separate simplified reef for pickup. They start the jaws at 27° and begin opening to the loaded pose after about 71 N of squeeze (twice the drawing's 8 lbf). This approximates spring motion. The named net trial starts at the loaded opening. The intake and ejection commands request 160 and 330 in/s of tread travel. The net test checks peak ball velocity **along the tool** over 0.16 s against 11.5 ft/s, within 5%. That reference came from the earlier design simulation and was used to tune jaw closure.

For an independent check, record mold, diameter and mass for each ball. Measure [load versus gap](../kickoff/calibration.md) with the team's wheels, then film lift, slip and release with a length reference in the plane of motion. Reserve other balls and approach angles to check the revised settings.

## Repack the existing CAD

Development and offline play use [the packed mesh](../../public/robots/atoll.bin) directly. The [packer](../../tools/2025/pack-atoll.py) **overwrites that file**. Repack only when changing the CAD. The commands require Bun, uv and commit `44327ab3d20a477b2c9b32eddee2caa116b5c380` in the local repository.

```sh
mkdir -p output/atoll
git show 44327ab3d20a477b2c9b32eddee2caa116b5c380:public/2025/robot.bin > output/atoll/robot.bin
uv run --no-project --python 3.12 --with numpy==2.5.5 --with scipy==1.18.1 --with embreex==4.4.0.post1 python tools/2025/pack-atoll.py
bun test tests/atollMesh.test.ts
```

The packer transforms the home-position vertices into link coordinates, converts the original linear colors to sRGB, removes occluded triangles and keeps the moving tread geometry. Update the design data, joint origins and collision tests together when changing the CAD.
