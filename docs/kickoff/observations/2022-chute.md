# 2022 upper Cargo return

**All 742 nominal upper drops reached the floor within 22 seconds.** The
earlier wheel and guides returned 738. Across the same starts, short
landings rose from 144 to 273. Most of the gain in ramp speed came from
rolling resistance. The guide, horn and bounce plate changes made a
difference to where Cargo landed and whether it could balance on the ridge.

## What the field constrains

The [two-view measurements](2022.md#speed-before-the-deflector) give
median speeds of 0.91 m/s at Blue and 1.01 m/s at Far when projected at
the modeled 11.6% grade. The earlier 9% projection gave 0.89 and 1.04 m/s.
Allow about ±0.1 m/s. These are speeds over the straight interval from
0.80 to 1.30 m along a chute. The ball can still hit a plate, reverse and
leave over a side after crossing both marks.

[Cargo](../../../src/2022/cargo.ts) uses an estimated rolling resistance
coefficient of 0.010 on aluminum. Carpet, the steel wheel baseplate,
polycarbonate guides and lower chute keep the 0.045 default. In the six-ring
drops this changed median acceleration between the marks from 0.35 to
0.54 m/s². The video fits suggest 0.52 at Blue and 0.58 at Far, with
roughly 0.2 m/s² sensitivity to the fitting window.

The [Hub](../../../src/2022/hub.ts) keeps its wheel speed, tunnel taper,
10 in channel, 31 in flare and 1.705 m upper reach. The changes use the
[FIRST upper exit drawings][wing].

- [GE-22400][guide] gives a 4 in radius tangent to the cut at the end of each clear
  guide. The straight channel meets the 19 in end sheet there, 5 in
  before the flare. The two running surfaces are flush.
- [GE-22392][horn] gives a 6½ in folded aluminum horn, rising from 0.40 to 1.27 in.
  The ⅛ in sheet and inside bend give a ¼ in outside radius. The model
  approximates the rounded crest with four facets.
- [GE-22393][plate] and [GE-22394-01][end] put the inside face of the 9¾ in tall bounce
  plate about ½ in inboard of the foam edge. Its two 0.30 in holes are
  4 in apart. Seating the ¼ in bolts against opposite sides gives about
  0.72° of yaw about the midpoint between the bolts. **This seating is an
  estimate.** The drawings bound the clearance and the video cannot
  resolve it. Adjacent plates have mirrored fits and opposite plates
  agree under a half turn.

## Paired runs

Each row uses the same 120 Hz simulator and an isolated ball released
0.22 m above the upper rim. The first 96 six-ring drops were used to compare
candidate geometry. A second sequence varies radius uniformly from 0.03 to
0.425 m at golden-angle increments. After choosing the plate fit, I checked
a fresh sequence sampling equal areas of a 0.475 m radius disc, with a
different azimuth sequence, rotor phases and starting direction.

The original wheel uses 0.045 throughout. Aluminum alone changes the
coefficient on that material. Revised adds the upper geometry. Speed uses
all passes through both marks. The other medians use completed returns.
Departure is the last loaded Hub contact before the first carpet or
cable-cover contact. Both times start at the first downward rim crossing.
Side is the absolute offset from the exit axis at first contact. Short
means a radial distance below 1.85 m from the Hub.

| Starts | Configuration | Landed | Short | Speed (m/s) | Side (m) | Departure (s) | Floor (s) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Six rings | Original wheel | 191/192 | 36 | 0.785 | 0.341 | 6.96 | 7.51 |
| Six rings | Aluminum alone | 192/192 | 49 | 0.931 | 0.414 | 6.79 | 7.32 |
| Six rings | Revised | 192/192 | 60 | 0.930 | 0.416 | 6.72 | 7.25 |
| Uniform radius | Original wheel | 256/257 | 50 | 0.781 | 0.336 | 7.08 | 7.62 |
| Uniform radius | Aluminum alone | 257/257 | 74 | 0.926 | 0.407 | 6.89 | 7.42 |
| Uniform radius | Revised | 257/257 | 107 | 0.927 | 0.450 | 6.69 | 7.21 |
| Uniform area | Original wheel | 291/293 | 58 | 0.777 | 0.335 | 7.15 | 7.67 |
| Uniform area | Aluminum alone | 293/293 | 82 | 0.925 | 0.414 | 6.93 | 7.46 |
| Uniform area | Revised | 293/293 | 106 | 0.926 | 0.438 | 6.73 | 7.26 |

On the revised six-ring run, the 10th and 90th percentiles were 0.887 and
1.022 m/s at the marks and 5.64 and 9.56 s to the floor. The four exits
carried 49, 48, 44 and 51 balls. The first rebound reached a median
1.17 m at the underside, with 0.98 s between impacts. Drop 63, previously
still on the ridge at 120 s, reversed at 1.59 m and landed 6.51 s after entry.

With match tolerances and seeds 2022000 through 2022256, all 257 uniform
radius drops landed in both the original and revised runs. Short landings
rose from 59 to 74, median offset from 0.339 to 0.427 m and speed from
0.784 to 0.932 m/s. Median time to the floor fell from 7.26 to 7.15 s.

I also replayed the [six fitted approaches](2022.md#shots-from-two-views)
from just above the rim with zero spin and 16 phases each. Four approaches
scored at every phase and two bounced away in every configuration. The
64 returns gave 12, 15 and 21 short landings respectively. Median offset
was 0.339, 0.415 and 0.391 m. The revised median speed was 0.929 m/s
and time to the floor was 8.11 s. These are repeated trials of six
uncertain starting states.

## Balance, energy and queues

I started a rolling ball at the 1.30 m mark with zero sideways speed and
no twist. With the earlier geometry and the aluminum setting, 19 of 324
centred rolls stalled. Moving the horn sideways by 0.010 in cleared the
centreline, but aiming directly at that shifted horn stranded eight balls.
I kept the horn centred and used the small angle available at the plate.
Half that angle stranded two of 1,740 rolls within 0.70 mm of centre.
The full angle cleared all of them. Splitting the flare lengthwise created
additional stalls. Substituting the lower chute material on the upright
gave only three short landings in 96 drops. Neither change was retained.

The revised exits cleared 81 centred speeds from 0.60 to 1.40 m/s on each
of four ramps at 60, 120 and 240 Hz. A denser 120 Hz check cleared all
4,860 rolls at 15 speeds from 0.72 to 1.00 m/s and 81 offsets from −2
to +2 mm. The rotor stayed off. At the match rate of 120 Hz, the largest
transient excess in mechanical energy at the foot of the fold was 0.00202 J,
equivalent to lifting Cargo 0.76 mm. The test allows the solver's 1 mm
contact tolerance. Peaks were larger at 60 and 240 Hz, 0.0414 and 0.00393 J
respectively. Energy stayed below the starting value after reversal at
all three rates. Starting the same 324 rolls farther up the chute at
0.80 m also exercised the sheet joint. Between 1.16 and 1.30 m the
largest single-tick increase was 0.000048 J. Every roll stayed at
least 0.019 J below its starting energy throughout that interval.

A physical barrier in the straight channel held two touching balls for
22 s. Both reached the carpet once it lifted. No timeout or impulse
clears a stopped ball. The 192 lower controls all scored and reached
the floor with the same scoring times and median rim-to-floor time of
3.66 s. Adding upper colliders can change contact order elsewhere. Four
balls took a different lower exit. Of the 192 landing times, 172 were
identical and the largest difference was 4.02 s.

For comparison I merged the running surfaces across the joint at the
guide ends. That reproduced all 192 original lower exits, landing times
and coordinates. Both versions returned all 742 nominal upper drops.
The merged surface gave 243 short landings, a median offset of 0.429 m
and 7.41 s to the floor. Keeping the two sheets shown in the drawings
gave 273 short landings, 0.437 m and 7.24 s. The difference includes
changes in contact order upstream of the joint. The merged version also
stranded a 0.80 m/s roll 0.5 mm off centre on the 156° chute.

## Seven more Einstein matches

The [first ten Far returns](2022.md#upper-ramp-sideways-spread-and-rebound)
included seven short landings. Seven other matches gave **33 short landings
in 91 clear returns**. The [film index](2022-returns.md) lists all 329
reviewed gates, including the other ramps, Week 0 and rejected tracks.
FIRST reported 144 Far exits in the seven matches. Of 136 detected, 91 had
two clear timing gates and an attributable first contact with no apparent
interference. Including 23 contacts with possible ramp traffic gives 34/114.
Most balls have no measurable inflation, incoming spin or rotor phase on film.

The clock starts 0.80 m along the chute and stops on first contact with
the floor. Short means a landing less than 1.85 m from the Hub centre.
Times and absolute offsets from the exit axis are medians within each group.

| Sample | Short | Short time (s) | Long time (s) | Long offset (m) |
| --- | ---: | ---: | ---: | ---: |
| Film, playoffs 13, 15, 2 and 12 at Far | 21/53 | 2.159 | 3.300 | 0.394 |
| Film, playoffs 4, 14 and 5 at Far | 12/38 | 2.171 | 3.205 | 0.364 |
| Film, all seven at Far | 33/91 | 2.159 | 3.287 | 0.386 |
| Simulation, all four ramps | 273/742 | 2.144 | 3.106 | 0.363 |
| Simulation, Far only | 75/182 | 2.159 | 3.081 | 0.355 |

Individual games ranged from 1/12 to 8/15 short. Blue gave 24/35 short
in the same four games as the first row, with just 35 of 80 exits clear.
Adding potential ramp traffic changes Blue to 24/48. Matching the simulated
short fractions by incoming speed to the 91 Far tracks predicts 35.4 short.
Changing the film cutoff by ±0.10 m gives 31 to 37 short.

**The long returns run fast near the horn.** In 57 of 58 long Far returns
we could see the first reversal near the upright and a later outward
crossing 0.12 m beyond that reversal. The medians from reversal to crossing
were 1.739 s on film and 1.539 s in the model projected into the same
views. From crossing to impact they were 0.722 and 0.727 s. The marker
uses the projected centre and cannot establish the exact loss of support.
The earlier interval also varies by game. Omitting one game at a time
gives medians of 1.69 to 1.82 s.

Changing carpet bounce left the first 192 landings unchanged. Raising the
effective rebound speed ratio against aluminum from 0.9555 to 0.99 delayed
long returns by 53 ms but raised short counts to 320/742 and exceeded the
energy limit for four centred rolls. Changing only the upright faces delayed
long returns by 57 ms and gave 298/742 short. Both settings worsened the
short fraction against the last three matches, which were unseen when we
selected those settings to test. We kept the original material response.

## Can a ball park on the horn?

Three of 2,048 additional Blue starts outside the regular grid stopped
at 1.4684–1.4686 m at 120 Hz. Each held two contacts, one on the sheet and
one on the rear vertex of GE-22392, through 120 s. The same starts rolled
off at 60 and 240 Hz. A second ball released at 1.10 m after four seconds
hit the stationary ball at 4.15 s and both cleared by 7.525 s in all three
120 Hz runs. One Blue return on film rocked before falling at 6.04 s.
The simulator's resting position agrees with the two tangent surfaces
to within 0.06 mm. Whether a real ball settles there remains unresolved.

## Reproduce the revised runs

Run from the repository root. The [test](../../../tests/rapidReactChute.test.ts)
contains the incoming positions, phase sequences and contact gates. The
first command runs the drop and shot report plus the 324 centred rolls.
The second runs the dense offset sweep. Both check the blocked queue.

```sh
RAPID_REACT_CHUTE_BENCHMARK=1 bun test --timeout 300000 tests/rapidReactChute.test.ts
RAPID_REACT_CHUTE_BENCHMARK=stress bun test --timeout 300000 tests/rapidReactChute.test.ts
```

[wing]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=155
[horn]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=157
[plate]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=158
[guide]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=163
[end]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=169
