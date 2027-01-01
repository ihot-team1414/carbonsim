# The bench

[/bench/](../../bench/index.html) puts any robot, any game piece and any field together and lets you drive the result. Use it to try a new game piece on an old intake, or a new CAD model on the pieces it was built for. It opens from the season directory, or at `/bench/?robot=encore&piece=note&field=2024`.

## Use it

1. Pick the three names at the top left. A field also lists places to start, such as the Speaker or a substation.
2. Drive with WASD or an Xbox controller, press F for the intake, and choose a pose. A key drives square to the robot, so a push toward the piece on the screen goes straight at it. The controller button at the top right lists the rest.
3. Read the panel on the right. It says what happened and shows the numbers behind it.
4. Pause, step, slow down, or drag the slider back. **Repeat** runs your commands again from the same start. Driving part way through a repeat starts a new ending from there.
5. **Add** places, drops or throws more pieces. The pin makes the present moment the start.
6. **Make a new piece** copies the current one. Change its shape, size, mass, stiffness, friction or bounce, and the same run plays again with it. A ring and a noodle also have a foam to choose, which sets how easily they bend.

**Trials** loads a repeatable sequence for the [Atoll CAD robot](../2025/atoll.md). Choose a Coral pickup, any of six branch placements, either Reef Algae pickup, a Net shot or a Processor feed. The two open-carpet releases isolate the launch. Rewind just before contact to compare the cylinder and the branch in **Collision shapes**. Driving replaces the rest of the sequence. Pick the trial again for an untouched run.

Compound, off-centre and other custom solids keep their original dimensions. Copies carry the source ID, with the original local skins, bends, mass distribution and collision surfaces. Changing the mass rescales the moments of inertia. Choose a standard shape to replace the geometry entirely.

The [materials](materials.md) picker sets the contact parameters and surface finish together. Mass and geometry stay independent. The ball controls include rolling resistance, drag and spin.

### Compare ball rebounds

Open **Trials → Compare rebounds**. Pick a ball and landing surface for each column, then select the common release height. Both start from rest. Each point gives the clearance from the bottom of the ball to the plate. Drag across the chart or focus it and use the arrow keys to inspect a tick. **Save CSV** exports time in seconds and both clearances in metres at 240 Hz. Closing the dialog returns to the same frame and playback state.

- Compare 2022 Cargo with 2026 FUEL on carpet, then put the same Cargo on two surfaces. Both the material and the ball's mass and drag affect rebound. All landing surfaces act as flat plates, including those with a fabric or net finish.
- Try the catalog Cargo on carpet at 914.4 mm or ITF tennis ball on granite at 2540 mm to see the published comparison range. Custom balls retain your edits and never claim a reference range. Use **Make a new piece** to add a ball to these lists.

The page never uploads anything. A link holds the setup after its `#`, which browsers do not send to servers.

## Test a new field or design

1. Choose **Load a field** under the field name. Use the [STEP or STL converter](../kickoff/cad.md) or a [field package](../kickoff/field.md). Press **X** to compare contact shapes with the mesh. Add scoring [sensors](../kickoff/sensors.md) and [motion](../kickoff/moving-fields.md) explicitly.
2. Under the robot name choose **Build a robot** to size a [prototype intake](../kickoff/robot.md). Start the pickup trial or drive it yourself. Try a wider opening on the same recording to see where grip is lost.
3. In **Trials → Physical variation**, choose **Nominal** for fixed properties, **Typical** for a representative sample or **Full range** for stress tests. Enter an unsigned 32-bit seed and select **Apply**. **New sample** changes specimens while keeping the commands. Read [the measured ranges and estimates](../kickoff/specimens.md) before interpreting a failure rate.
4. Use **Trials → Roller loads** for tread readings and **Wheel loads** for the four drive modules. **Flex test** and **Cage pull** run separate structural studies with their own loads and constraints. See [the frame comparison](../kickoff/frame-trial.md) and [Atoll's cage](../2025/cage.md).
5. **Save and share → Save a file** includes the seed, input history and imported field mesh. A compact link can omit drawing geometry. Send the file when the drawing matters.

## Inspect a lift or a tip

Open **Trials → Wheel loads** after driving or playing a recording. Select
**Wheel lift** to find the largest clearance, or choose **First lift** to
inspect when a wheel first left the floor. A negative gap is tire compression
in millimetres. A positive gap is clearance. **Frame load** is the support
force on the body. **Drive available** estimates the share of drive effort
still available at the current wheel loads. **View this frame** seeks to the
selected tick and pauses playback.

**Save CSV** exports the retained [120 Hz support trace](../../shared/trial/support.ts).
The file uses seconds, newtons, metres and radians. Pitch and roll are relative
to the local terrain. To run the same check without opening the bench, choose
a new output filename and use the same sample mode and seed.

```sh
bun run check:trial atoll-processor-target --seed 37 --score Processor --wheel-csv output/wheels.csv
```

A fresh browser visit selects a new Typical seed. Choosing another trial
retains that selection. **Repeat** replays the current draw. Pinning a start,
moving a piece or changing modes preserves the piece's specimen number.
When taking control between ticks, edits apply to the last completed tick.
The file reader and writer accept up to 1,024 starting pieces, 4,096 piece
edits, 128 custom designs and ten minutes of commands. Longer recordings
can extend beyond the history retained by the slider and CSV export.

## Bring a robot

[Describe and pack it](new-robot.md) first. Then print its description and load both files under the robot's name:

```sh
bun tools/robots/config.ts src/2023/robots/team2910.ts > robot.json
# choose robot.json and public/robots/2910.bin together
```

Without the `.bin` the Bench draws the collision shapes by default. Generated prototypes set `"appearance": "competition"` to rebuild their frame, swerve modules, bumper fabric and mechanisms from the description. This setting survives a saved run or shared link. The extra visual hardware adds no collision surfaces. Press X to inspect the actual geometry used by the solver. The Bench checks the data, driven axes, links and any supplied mesh before replacing the current setup. A shared link carries the description and leaves the mesh on the original computer.

To compare a revision, run a trial or open a recording. Under the robot name, tick **Replay this run with the new robot** before choosing **Load a robot from files**. The bench uses the same field, starting pose, pieces, timing and driver commands. It calculates the new motion and scoring from scratch. A missing axis, incompatible travel or unavailable roller command leaves the existing run in place. Leave the box clear for a fresh start.

## Repeat a recording from Bun

Save a run with the file button. The [trial checker](../../tools/check-trial.ts) also accepts a quoted bench link (decoded locally) or one of the built-in trial names. A setup with no recorded motion cannot be replayed.

```sh
bun run check:trial --list
bun run check:trial atoll-l4 --repeat --score 'L4 right'
bun run check:trial atoll-net --sample typical --seed 37 --repeat
bun run check:trial atoll-algae-high --held --seed 101
bun run check:trial my-run.bench.json --robot robot.json --repeat --json
```

Use `--robot` to repeat the same inputs with another revision of the mechanism. The driven joint IDs, types and order must match, and recorded targets and roller programs must still be valid. The output includes piece heights, roller loads, clashes and release events. The checker uses Nominal for a bare name. Use `--seed` alone for a Typical sample or supply a saved file for the same specimen and commands. At the final tick `--score` requires the specified score to count and `--held` requires a piece still in the grip. A repeated simulation checks consistency. Use real measurements to tune the [materials](materials.md) and verify hardware predictions.

## Read the numbers

| Shown | Where it comes from |
| --- | --- |
| Dent | [`dents`](../../shared/physics/rigid/dents.ts) uses the displayed poses. Surfaces can separate just after delivering an impulse. |
| Push | Recorded normal load on the selected piece per shaft during the last completed tick. **Est. push** and ≈ mark a geometric spring estimate when the solver no longer supplies that load, including a secured grip. |
| Possible jam | A roller commanded above 10% of rated speed has pressed on the same piece below 35% of the requested speed for at least 0.1 s. The [repeatability tool](../kickoff/repeatability.md) checks every piece at every tick. |
| Grip can stand | `robot.grips`, once friction has set. Before that, `robot.grasp`: what the wheels would hold if they stopped now |
| Touching | `world.contacts`, summed over the points of each surface |
| Nearest wheel | [nearest.ts](../../shared/trial/nearest.ts), measured from the skin of the piece to the tread |
| The sentence | [explain.ts](../../src/bench/explain.ts). It only restates measured numbers |

Turn on **Collision shapes** in the view menu, or press X, when a result looks wrong. White lines are plates and amber ones are wheels. If a wheel is not where the model draws it, the description is wrong.

## How it is built

| File | Owns |
| --- | --- |
| [Trial](../../shared/trial/index.ts) | One run: the start, the commands and the history. The same start and commands always give the same bits |
| [pieces.ts](../../src/bench/pieces.ts) | Season pieces, and the sizes and numbers that make a new one |
| [fields.ts](../../src/bench/fields.ts), [robots.ts](../../src/bench/robots.ts) | Field starting spots and the robot catalog. [seasons.ts](../../src/bench/seasons.ts) supplies the game definitions |
| [setup.ts](../../src/bench/setup.ts), [spec.ts](../../src/bench/spec.ts) | Links and files, and the checks on what comes back from them |
| [renderer](../../src/bench/renderer/scene.ts) | The shared stage with the seasons' own models on it |
| [ui/bench.ts](../../src/bench/ui/bench.ts) | Input, the clock and everything a button does |

The bench may import any season. Nothing may import the bench, and `bun test tests/shared.test.ts` checks that. The clock stops while nothing moves, so the slider covers only what happened. The slider keeps at least the last 75 seconds. Repeat and links keep the whole run.

## Limits

- **Deformation depends on the model.** Articulated rings and rods bend. Spring-mounted robot links can flex under load. Foam and inflatable pieces [flatten and bulge](../kickoff/compression.md). How far a Note bends is [an estimate](physics.md#the-note-and-encore). [Encore](../../src/2024/robots/encore.ts) jams on about one in twenty.
- **Contact has limits.** Solid fixtures, the carpet and declared self-collision pairs can block mechanisms. Sampled trials, including Nominal, let pieces load rollers and push back on the chassis and sprung links. Joint targets use the specified rate and acceleration limits. A loaded roller can stall even if a separate joint continues to move. See the [physics limits](physics.md#limits).
- Friction on a piece acts against other pieces, carpet and plates. The rollers supply their own traction coefficient. Changing the skin stiffness also changes the normal force under a tread.
- Friction, bounce and stiffness are estimates for every season piece, and so are Encore's wheel speeds and motor limits. Compare designs with the bench. Do not read a grip as a measurement.
- The 2024 trap doors stay shut, and the Stage chains are rigid bars in the shape of a hanging chain.

## Check it

`bun test --timeout 100000 tests/bench*.test.ts tests/atoll*.test.ts tests/rigid` covers the core. After a build, `node tools/bench-browser.mjs` uses the page as a student would, on a laptop, a controller and a phone. Run `node tools/bench-trials-browser.mjs` for the reef, materials, links and portable files. Set `SCREENSHOTS` to a folder to keep pictures.
