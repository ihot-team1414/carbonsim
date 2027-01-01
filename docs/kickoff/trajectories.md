# Follow Fuel through a 2026 match

Run from the repository root. The first command covers two 20 s Auto periods and their
3 s assessments. The second keeps the individual observations for one match.

```sh
bun tools/kickoff/trajectories.ts --seed 12,13 --seconds 23
bun tools/kickoff/trajectories.ts --seed 12 --seconds 166 --json > /tmp/fuel.json
bun test tests/trajectories.test.ts
```

The [tool](../../tools/kickoff/trajectories.ts) runs the six pilots in
[`Match`](../../src/2026/game.ts) with `auto: true`, advancing one physics tick per
`step(neutral)`. It samples all 504 live Fuel bodies after each step at 60 Hz. The default
seeds are 12 and 13. Supply distinct unsigned 32-bit seeds together or repeat `--seed`.
The duration rounds down to whole ticks, from one tick through 166 s. Every clock is in
elapsed match seconds. Coordinates are metres, X/Z along the carpet and Y up.

## Two Auto samples

The first command, run on December 31, 2026 with Peregrine R, produced **163 exits from 162
Fuel**. Of 152 shots that descended through rim height, 132 centres were inside the opening on
their first descent. All 132 matched a counter signal by 23 s. This sample includes each seed's
game-supplied piece and robot variation. Rerun after changing the mechanism, pilot or field.
The hash and the exact counts will change, by a lot for two seeds. Over 32 seeds an Auto
averaged 93 exits and 71 counts, with single seeds from 74 to 113 exits.

| Seed | Final world hash | Exits | Distinct IDs launched | Rim descents | Blue / Red processed | Possible only | Confirmed |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 12 | `be6ed748` | 87 | 87 | 82 | 31 / 43 | 2 | 1 |
| 13 | `9fc142a2` | 76 | 75 | 70 | 27 / 31 | 4 | 2 |

| Measure | Samples | Mean | p10 | Median | p90 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Within-volley exit gap (s) | 143 | 0.260 | 0.033 | 0.200 | 0.517 | 0.725 |
| Volley rate (Fuel/s) | 20 | 4.50 | 2.12 | 4.22 | 6.46 | 7.48 |
| First free speed across all exits (m/s) | 163 | 6.71 | 5.71 | 6.99 | 7.26 | 7.36 |
| Horizontal travel to rim height (m) | 152 | 2.15 | 1.63 | 2.31 | 2.42 | 2.45 |
| Free to rim height (s) | 152 | 1.042 | 0.870 | 1.062 | 1.180 | 1.195 |
| Funnel entry to counter (s) | 132 | 0.907 | 0.419 | 0.792 | 1.471 | 1.626 |
| Consecutive counts per Hub (s) | 128 | 0.460 | 0.017 | 0.167 | 0.692 | 0.927 |
| Outlet to first carpet contact (s) | 107 | 0.336 | 0.313 | 0.337 | 0.357 | 0.362 |
| Outlet to first carpet contact (m) | 107 | 0.674 | 0.554 | 0.672 | 0.812 | 0.864 |
| Sideways drift over that return (m) | 107 | 0.033 | 0.004 | 0.026 | 0.072 | 0.084 |

## Compare like observations

### Feed

The [four filmed volleys](observations/2026-feed.md) show median gaps
of 0.14–0.37 s and rates of 2.22–5.99 Fuel/s. The simulated medians fall inside
both ranges. The tails need scrutiny. In seed 13, robot 0 went 2.02 s between
ticks 864 and 985 while still ready. The longest observed gap in the four clips
was 1.00 s. Eight of the 143 gaps were zero. The footage
uses first visible crossings of image lines at 10–15 fps, with timing uncertainty
of about 0.07–0.10 s per gap. Individual lines can hide simultaneous exits.
The simulated 60 Hz beam can also put several separate crossings on one tick.

### Flight

The [11 fitted tracks](observations/2026-flight.md) use a first visible
rising centre and the same descending height. They took 0.77–1.47 s to reach it.
The simulated middle 80% took 0.87–1.18 s from 1.63–2.42 m away. These are different
robots, so this compares scale and does not identify drag or lift.

### Counter

[FIRST's Week 0 study](observations/2026-return.md#what-the-counter-measures)
timed marked balls from funnel entry to sensor count. Its mean was 1.32 s, with
approximate p10, median, p90 and p95 of 0.77, 1.27, 1.97 and 2.17 s. **The simulated
mean is 0.41 s shorter.** Peregrine R lofts its shots, which
likely spend less time rattling in the funnel. The study also predates the [current field](../2026/counter.md#changes-after-week-0).
The [İstanbul sample](observations/2026-return.md#isolated-shots) ends
later at the visible shelf and favours isolated shots. Its 1.60 s median measures
a different interval.

### Return

The time and distance to the carpet match 32 filmed returns, which had medians of
0.34 s and 0.72 m. **The simulated balls scatter less sideways.** The filmed median
drift was 83 mm against 26 mm here. The cause is still unknown.

### Contacts

Three encounters above 1 m delivered 0.19–0.34 N s. The other six close pairs had zero
reported impulse. The [overlap in Sacramento](observations/2026-flight.md#airborne-contacts)
illustrates why merged pixels alone cannot validate the simulated collision rate.

## Reading a run

Each JSON run has its own ID space. Follow a body by `(seed, id)` and a specific launch by
`(seed, id, tick)`. A recovered ball can fire again. `uniqueLaunched` counts each ID once
per seed. The [game](../../src/2026/fuel.ts) supplies each specimen's mass and radius.
`worldHash` is the final rigid-world digest of piece motion, joints and treads. A change
in the game, field or solver can change the sample. The [tests](../../tests/trajectories.test.ts)
compare the instrumented run with an independent match at the same seed.

- **Feed.** Each `launches` row comes from the [Indexer's](../../src/2026/indexer.ts)
  `exits` on the step when the ball clears the tilted hood beam. The tool checks the
  cumulative total against `fired` for each robot on every tick. Divide `tick` by 60 for
  the sampled exit time. Consecutive exits of the same robot during a continuous
  `ready` interval form the gap sample. Simultaneous exits give zero. A pause with the
  shooter still ready stays in the sample. Exits outside these intervals have
  `volley: null`. Each volley spanning at least one tick contributes a rate of
  (number of exits − 1) divided by the first-to-last span.
- **Flight.** `free` records the first upward, loose sample at or after the beam with no
  robot in `world.touching(id)`. This conservative check includes nearby robot surfaces
  and loaded wheels. Later deflections can still change the flight. `lip` marks the first
  descending centre crossing of Y = 1.8288 m, including misses. Interpolate two solved
  centres to that height. `travelM` is the horizontal displacement from `free` to `lip`.
  Elevation is the velocity angle above horizontal. Apex is the highest sampled centre
  through this first descent. `allFreeSpeedMps` includes weak exits. The other flight
  distributions require both endpoints. A new pickup, a fall below the hopper deck,
  a counter signal or a new launch ends the association with that shot.
- **Funnel.** `entries` starts on the first downward crossing inside the
  [hexagonal opening](../../src/2026/hub.ts). Keep the original time through rebounds
  into that Hub, with `reentries` for later descents. A fall below the outlet lip or a
  new launch clears an unfinished trip. Pair the same ID with the first tick on which
  `canCollect(id)` turns false. Check this count against each Hub's `processed` every
  tick. The game can process a ball at a dark Hub without awarding a point.
  `entryToCounterS` includes completed trips only. `counterGapS` uses successive counts
  at the same Hub, including quiet periods. Unfinished entries lack `counterS`. Any
  counter lacking a matching entry appears in `unpairedCounters`.
- **Airborne contacts.** Both loose centres must be at least 1 m high at both ends of
  the step. Around a Hub, each ball must clear the top or the horizontal footprint by
  its own radius. Exclude robot and fixture proximity or impulses. The
  [pair tracker](../../shared/trial/trajectories.ts) merges consecutive steps for the
  same unordered pair in `world.touching` or `world.knocks`. A proximity report can
  include up to 2 cm of clearance. **Confirmed** requires a Fuel/Fuel force event with
  peak single-step impulse ≥ 0.05 N s, above the 0.035 N s gained by a nominal 215 g
  ball under gravity in one tick. `heightM` is the minimum of both centre heights at
  both ends of the peak step. The remaining encounters are possible only. This misses
  low contacts and ambiguous rim or robot interactions. The count measures simulated
  impacts and says nothing about the frequency of impacts in a video.

The summary pools samples across runs. Quantiles linearly interpolate sorted values
at index `(n − 1) × q`. An empty sample has `n: 0` and null statistics. Truncating a run
can leave loose balls in flight or waiting in a Hub. Missing endpoints can also reflect
a low shot or a rim-out. A late shot has less opportunity to enter the paired sample.
