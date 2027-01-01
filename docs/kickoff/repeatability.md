# Replay one bench experiment across seeds

Hold the start, controls and field layout fixed. Change the specimen and hardware
draws, then check whether the robot still grips, releases and scores. Run from
the repository root.

```sh
bun run kickoff:repeatability atoll-net --sample typical --seeds 1..16 --json
bun run kickoff:repeatability atoll-algae-high --seeds 101,10 --held
bun run kickoff:repeatability atoll-net-target --seeds 1..16 --score Net
bun run kickoff:repeatability atoll-l4 --seeds 0,37,80..83 --score 'L4 right'
bun run kickoff:repeatability '/bench/?trial=atoll-l3-left&sample=limits&seed=37'
bun run kickoff:repeatability output/kickoff-example/shot.bench.json --sample typical --seeds 1..16 --score gate
```

List names with `bun run check:trial --list`. The [practice gate](example.md)
creates `shot.bench.json`. For your own experiment, save a run on the
[bench](../architecture/bench.md) or quote a link containing the recording.
The [trial reader](../../tools/check-trial.ts) decodes links locally. A saved
fragment takes precedence over query parameters. A start alone has no commands
to replay.

## Choose the scenarios

- The recording supplies its mode and seed unless overridden. In a repeatability
  study a bare trial name or unsampled file defaults to **Typical** and seeds **1..16**. A named
  link that specifies a sample mode alone draws a seed in the bench reader.
  Supply explicit seeds to repeat that study.
- Use `--seed 37`, repeated `--seed` flags, or `--seeds` with an inclusive range
  or comma-separated list. Supply up to 4096 distinct integers in 0..4294967295.
  The output follows the given order.
- **Typical** and **limits** use the [bench profiles](specimens.md) and
  [hardware and field tolerances](tolerances.md). Limits draws from broader
  ranges. It rarely samples the endpoints. The draws and their relative
  frequencies are scenario choices. Counts and percentiles describe only
  these simulated runs.
- **Nominal** uses fixed properties and accepts one seed. It defaults to zero
  on an unsampled input. All three modes use the [bench experiment](../../src/bench/experiment.ts)
  with reactions, tipping, swept ball checks and the stock Atoll mount flex
  where applicable. For one run, `check:trial` uses Nominal for a bare trial
  name and Typical if you give just a seed. A fresh browser visit chooses a
  new Typical seed. Replaying an older file without a sample in the browser
  or single-run checker retains its original physics.

## Compare a revision

After creating the practice gate, use the [robot generator](robot.md) to
widen the gap from 156 to 170 mm. Choose a new output filename.

```sh
bun run kickoff:robot --piece mine-pip --diameter 0.18 --gap 0.17 --id wider -o output/wider.json
bun run kickoff:repeatability output/kickoff-example/shot.bench.json \
  --sample typical --seeds 1..16 --robot output/wider.json --score gate --json
```

This example deliberately tests a miss. In a simulated run, both versions
released on all 16 seeds. The original scored 16 times and the wider version
scored zero. The median paired change in release speed was −0.948 m/s. The
command returned 1 and kept the measurements for all 16 pairs.

Supply a compatible local robot JSON file or a trusted TypeScript robot module.
The [revision check](../../shared/trial/revision.ts) protects joint order, travel
and roller commands. A loaded robot supplies its own flex. Preserve component
IDs. The comparison keeps the original sampling slots by shaft ID even when
a revision inserts an extra shaft. Retain the recording,
robot file, code revision, mode and seeds to reproduce the study.

`original` and `revision` each contain a summary and one case per seed.
`delta` subtracts the original from the revision **within each seed** before
computing percentiles. Release speed, time and height differences require the
same first released piece ID and `out` command on both sides. A missing
release leaves those differences empty. For end holds, releases and scores, +1
means gained, −1 lost and 0 unchanged. Check gains and losses alongside the
paired sample count.

## Read the results

The table counts runs. A single run can grip several times, release one piece
and miss a later ejection. Use `--json` for every event with its piece ID and
step, the final state hash and full-precision measurements. Divide event steps
by the reported rate for simulation seconds. Each distribution gives its own
`n`. Percentiles interpolate adjacent sorted values. Missing measurements are
excluded and shown as `—` or JSON `null`. A measured zero is included.

| Reading | Meaning |
| --- | --- |
| `gripN` | Holding force limit when the first grip formed, in newtons. A handoff may form another grip. |
| `releaseS`, `releaseMps` | First release time and peak speed during its continuous roller contact, in seconds and m/s. Free fall and later bounces are excluded from speed. |
| `peakHeightM` | Maximum Y of that first released piece's centre over the entire recording, including the lift, in metres. |
| `peakRollerN` | Highest summed normal force on any one pressed piece at a tick, in newtons. |
| `missedReleaseSteps` | Start steps of uninterrupted `out` commands with no `released` event. A manual transfer or slip alone cannot count as a release. |
| `possibleJam` | First loaded shaft pressing the same piece for at least 0.1 s with command above 10% of rated speed and actual speed below 35% of requested magnitude. The step marks the beginning of that stall. Inspect the replay for recovery or intentional seating. |
| `heldAtEnd` | Piece IDs still held when the recording stops. A release event alone does not prove the piece cleared the robot. |
| `scoreS` | Time of the first matching score still valid at the end, or the first remaining score anywhere if no target was specified. |

**`atoll-net` uses empty carpet.** It measures a throw without a net target.
Use `atoll-net-target` to include the Barge or `atoll-processor-target`
to test passage through the Processor. A ball that bounces out of the Net
loses its score and can qualify again.
For the [reef](../2025/atoll.md), a score records the bench settling rule.
Inspect threading and later motion separately. An imported field can also use
[scoring sensors](sensors.md).

`--score` requires the exact target on every seed of the revision, or every
original seed when testing one robot. `--held` requires a piece still in the
grip on the last tick. The high pickup example above deliberately includes a
miss on seed 10. The summary counts `heldAtEnd` runs and the paired report
lists `gainedHold` and `lostHold`. A miss returns exit code 1 **after**
printing all cases. JSON lists the missed seeds in `failedSeeds`. Without a
gate, completed studies return 0. Invalid inputs or simulation errors return 2.
Investigate one seed with the same recording, sample mode and optional robot file.

```sh
bun run check:trial atoll-l4 --sample typical --seed 37 --repeat --json
bun test tests/kickoffRepeatability.test.ts
```
