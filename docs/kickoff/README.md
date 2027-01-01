# Kickoff practice guide

Start with **one contact that could change the design**. For a shooter, measure whether the smallest legal ball reaches both wheels. For a gripper, check whether the largest piece still clears the frame as the arm turns. Pick a pass criterion before running the simulation.

## Run the practice field

Install [Bun](https://bun.sh/) and [uv](https://docs.astral.sh/uv/). From the repository root, use a new directory for the generated files. The first run downloads Python and Open Cascade as needed.

```sh
bun install --frozen-lockfile
bun run kickoff:example -o output/practice
bun run check:trial output/practice/shot.bench.json --score gate --repeat
bun run dev
```

Open **Bench** at `/bench/`. Choose **Save and share → Open a file** and select `shot.bench.json`. The standalone **Arm Lab Bench.html** also opens this recording without a server. Scrub through 3.3–4.3 seconds and press **X**. The ball should leave both wheels, cross the gate, swing the paddle and fall free. [Compare the recording with the CSV and CAD files](example.md). The example is small enough to change one dimension and rerun while the team waits.

## Bring in the new game

1. **Check the drawing.** Keep the source under `cad/`. For a Z-up drawing run `bun run kickoff:field cad/field.step --up z --list`. Compare a known span, floor elevation, wall thickness and both alliance ends against the manual. The simulator uses metres, X and Z along the carpet, and Y up. See [STEP and STL import](cad.md) for the conversion command, units, filters, offsets and curved surfaces.
2. **Make one playable station.** In Bench choose **Load a field** under the field name. Inspect the collision shapes from above and from the side. Roll a real-size piece through each opening. Remove cosmetic fasteners and replace complicated contact surfaces with simple solids. The converter cannot infer motors, legal scoring or which side of a thin face should block a robot.
3. **Define how it works.** Add [materials](../architecture/materials.md), [boundaries](field.md), [ramps](terrain.md), [hinges or slides](moving-fields.md) and [scoring sensors](sensors.md). Check a deliberate miss, a reverse crossing, a bounce and two pieces arriving together. Save a trial for each. Keep match rules and counters in the season code.
4. **Size a robot.** Choose **Build a robot** under the robot name or [generate a prototype](robot.md). Start with measured tread speed, gap, wheel diameter, travel and moving mass. For an existing assembly, map the [CAD links, joints and collision shapes](../architecture/new-robot.md). Use [Atoll](../2025/atoll.md) for an example with a lift, arm, intake, moving jaws and real mass groups.
5. **Compare revisions.** Save a run. Choose **Replay this run with the new robot** and load the revision. Check that the same commands still work at the edges of the driver’s alignment range. Export [STEP envelopes and an editable FreeCAD macro](export-cad.md) for packaging checks. The output omits manufacturing details such as hole patterns, bearings, fasteners and wiring.
6. **Build the season.** Follow [Add a season](../architecture/new-season.md) for the entry point, field, referee, robots, observations, controls and replay. [The shared library](../../shared/README.md) has no season IDs. Keep planning on delayed observations and make recorded truth available only to playback and analysis.

## Vary the hardware and game pieces

In **Trials → Physical variation**, use **Nominal** to check a fixed design. Switch to **Typical**, choose a seed and press **Apply**. **New sample** keeps the driver commands and draws new properties. **Full range** explores the outer limits, including combinations that may be rare in a real event. A seed identifies one experiment with the same source, settings and inputs. An imported robot keeps its own mount properties.

```sh
bun run check:trial atoll-l4 --sample nominal --score "L4 right" --repeat
bun run check:trial atoll-net --sample typical --seed 37 --repeat --json
bun run kickoff:repeatability atoll-net --sample typical --seeds 1..16 --json
bun run kickoff:trajectories --seed 12,37 --seconds 23
```

Compare the [per-seed results](repeatability.md) and [flight and return times](trajectories.md). Save the seed of every failed pickup, rebound, double feed or jam. A repeat check verifies determinism. A rate check helps expose contacts that a coarse time step misses. Neither establishes a real-world success rate.

| Decision | Check |
| --- | --- |
| Can the smallest piece enter and the largest release? | [Specimen ranges](specimens.md), [sampling](variation.md), [tolerances](tolerances.md), [compression](compression.md) and [contact playback](playback-pressure.md) |
| Can the intake move under defense? | [Flexible mounts](link-flex.md), [simple frame models](structure.md), [frame trials](frame-trial.md), [frame analysis](frame.md) and [clearance](clearance.md) |
| Can the motors and battery support the move? | [Joint loads](loads.md), [electrical limits](power.md) and [shooter sweeps](shooter.md) |
| Will a turn or impact lift a wheel? | [Static support margins](stability.md), [dynamic wheel loading](tipping.md) and the [Atoll cage trial](../2025/cage.md) |
| What could a real robot know? | [Sensor models and timestamps](instruments.md) and [scoring conditions](sensors.md) |

## Establish trust on the practice field

Measure loaded and unloaded gaps, mass, dimensions, pull force, rebound height and video timing. Use [the calibration worksheet](calibration.md) and [source register](observations/pieces.md). Include ball pressure only if the manual specifies it or someone measured it. In 2025 the inspection criterion for Algae was diameter. Two different molds gave visibly different shortening under the same load.

Keep some pieces, approach angles and videos out of calibration. Compare them with the prediction, record the error in millimetres or seconds, and repeat the closest decisions at a finer time step. If the design margin is smaller than the observed error, build a physical test rig first.

| Real observation | Where to compare |
| --- | --- |
| Scale and switch motion | [2018 balance](observations/2018.md) |
| Hatch retention, Cargo and HAB | [2019 mechanisms](observations/2019.md) and [hatch model](hatch.md) |
| Felt Cargo, Hub and returns | [2022 match](observations/2022.md), [bounces](observations/2022-bounce.md), [chutes](observations/2022-chute.md) and [329 film tracks](observations/2022-returns.md) |
| Algae fit, inflation and squeeze | [2025 measurements](observations/2025.md) |
| Foam Fuel throughput and collisions | [2026 feeding](observations/2026-feed.md), [flight](observations/2026-flight.md) and [return](observations/2026-return.md) |

The simulator uses rigid components, selected compliant joints and contact models. A visual dent, a predicted wheel lift or a load close to a material limit needs a physical check. The software cannot certify a safe lift, predict fracture location or turn arbitrary CAD into a calibrated machine.
