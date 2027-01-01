# From a STEP drawing to a scored shot

Run a complete practice cycle before kickoff. A two-roller arm collects **Pip**, a loose orange foam ball, lifts it, then throws it through a square window. A plywood paddle swings behind the opening. The [example](../../tools/kickoff/example.ts) creates all the geometry locally. No season drawing or robot files are required.

## Make and replay the example

From the repository root with [Bun](https://bun.sh/) and [uv](https://docs.astral.sh/uv/) installed, choose a new or empty output directory. The first run downloads Python 3.12 and the Open Cascade packages for STEP import and export as needed.

```sh
bun install --frozen-lockfile
bun tools/kickoff/example.ts -o output/kickoff-example
bun tools/check-trial.ts --repeat --score gate output/kickoff-example/shot.bench.json
```

Open the [Bench](../architecture/bench.md) and choose **Save and share → Open a file → shot.bench.json**. This one file includes the field mesh, robot description, ball, starting positions and commands. The portable Bench opens the same file offline. Scrub from **3.3 to 4.3 seconds** to see the ball leave the wheels, hit the paddle and drop clear. Press **X** to inspect the collision shapes.

The run lasts 539 ticks at 120 Hz. The robot starts at the origin facing +X, with the ball resting 450 mm ahead of its intake. The recording uses the [prototype pickup sequence](../../shared/trial/prototype.ts), nominal mode and seed 37. Contact reactions and tipping are enabled. The ball gets its velocity from the rollers.

| Time | What to check in the reference run |
| --- | --- |
| 0.867 s | The 156 mm roller gap grips the 180 mm, 200 g ball. |
| 3.300 s | Reverse power releases it. Speed peaks near 1.80 m/s during release. |
| 3.567 s | The ball clears the second plane and scores `gate` once. |
| 3.633 s | The first paddle impact registers about 42 N. The hinge starts moving on the next tick. |
| 3.867 s | The paddle reaches about 6.7°. It returns to its stop before the run ends. |

These are simulated measurements. `--repeat` checks that another run gives the same result. `--score gate` makes a missed shot fail the command.

After `bun run build`, run `KICKOFF_STEP=1 node tools/bench-trials-browser.mjs` to generate the example in a temporary folder and open it in the standalone Bench. The test checks the field, commands and sample, then looks one tick before and at the exact score time reported by Bun. It also checks that the page made no external requests.

## Use the files

| File | Use |
| --- | --- |
| `shot.bench.json` | Replay the complete experiment or drive a new ending. |
| `gate.step` | Inspect the ten named solids in CAD. Units are millimetres with Z up. |
| `gate.field.json` | Load the [field](field.md) on its own or edit the hinge and sensor. Units are metres with Y up. |
| `robot.json` | Load the [generated design](robot.md) on the Bench or supply it to the trial checker with `--robot`. |
| `robot.step`, `robot.FCMacro` | Measure the Floor pose or run the [FreeCAD macro](export-cad.md) to edit its envelopes. These are references for layout. Do not manufacture from them. |
| `rollers.csv` | Plot normal force and tread speed for each shaft against time. |
| `flight.csv` | Plot ball position, summed paddle contact force and hinge angle. Both CSVs include tick zero and one row per 120 Hz tick. |

## Change one thing

Keep the same starting positions and timing. A **190 mm** gap leaves 5 mm of air on each side of the ball and misses the pickup. A **0°** throw with the original gap still grips and releases the ball but misses the window. The generator saves these misses so you can examine them.

```sh
UV_OFFLINE=1 bun tools/kickoff/example.ts --gap 0.19 -o output/wide
UV_OFFLINE=1 bun tools/kickoff/example.ts --angle 0 -o output/level
bun tools/check-trial.ts output/kickoff-example/shot.bench.json --robot output/wide/robot.json --repeat
```

For a faster robot-only iteration, use the [robot generator](robot.md) with `--piece mine-pip --diameter 0.18`. Keep the piece ID so the recorded roller program still selects the same ball. Try another gap with `--robot` and compare the loads. Changing the angle of a throw requires changing the commanded pose too, which the example's `--angle` option does.

## Replace the practice target

1. Inspect `drawing()` in the [example](../../tools/kickoff/example.ts). The STEP writer verifies the assembly, then [the converter](cad.md) reads it back. Keep the two posts, sill and header separate so the opening stays clear. The 16 mm axle supplies the hinge centre.
2. In `exampleSetup()`, the [passage sensor](sensors.md) uses the sill's front and rear faces at X = 1.605 and 1.655 m. The 600 × 600 mm opening starts 900 mm above the carpet. The centre must cross both faces toward +X with clearance for the ball's full radius. The sensor records the passage independently of what the ball hits next.
3. The converter marks only `Paddle` as moving. The [hinge](moving-fields.md) pivots at the axle centre, 310 mm above the panel centre. The 560 × 600 × 6 mm plywood panel uses an assumed density of 600 kg/m³, giving 1.21 kg and 0.153 kg m² about the axle. Replace the density, spring, damping and [contact properties](calibration.md) with measurements from your rig.
4. For another drawing, run the [STEP listing](cad.md) first. Match its part names, axes, materials and hinge geometry, then adapt the sensor to the actual rule. Regenerate in a new directory. Editing a standalone field or robot file leaves the recording's embedded copy unchanged.

Run `bun test tests/kickoffExample.test.ts` for the shot, misses and rewind. After caching both CAD tools with the first run, use `KICKOFF_STEP=1 bun test tests/kickoffExample.test.ts` to exercise the entire offline conversion and replay.
