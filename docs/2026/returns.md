# Fuel supply and return

**Watch the outlet.** A shot can disappear into the Hub and score well after it leaves
the [shooter](hopper.md). A queue, a rebound or another ball can delay the count.
All 504 balls keep their identities throughout the [match](game.md), even after scoring.

## Where the Fuel starts

| [Staging location](../../src/2026/supply.ts) | Per alliance end | Total |
| --- | ---: | ---: |
| Neutral zone, each side of midfield | 180 | 360 |
| Depot | 24 | 48 |
| Outpost chute | 24 | 48 |
| Three robots with eight each | 24 | 48 |
| **Total** | **252** | **504** |

Each outpost arm swings up at 3–3.5 s and closes at 11.5–12 s. The whole bank can
roll down the 15° chute under gravity. A low pass through the lower opening can stay in the
corral. Beyond the long rails, [practice trays](../../src/2026/field.ts) extend
48 cm to a 2.4 m screen. A low miss can roll back. A high miss can clear the screen
and stay on the venue floor. There is no automatic restocking.

## What earns a point

1. The [counter](../../src/2026/hub.ts) tracks the same ball centre through the clear
   hexagonal opening at 1.8288 m and the aluminium throat at 1.4336 m. It interpolates
   downward crossings between solved positions. A bounce above the rim cancels the entry.
2. The ball falls onto a 21° deck. A powered drum pulls it underneath. A second CIM
   drives eight shafts with sixteen staggered bands across four lanes. A ball can queue,
   rebound, load the shared drive or wedge against another ball. Gravity, contact
   and available torque set the speed. See the [section drawing and drive ratios](counter.md).
3. When the centre crosses the [sensor plane](../../src/2026/returns.ts) downhill,
   the ball must intersect one finite optical segment at its own sampled radius.
   The sensors are 196.85 mm uphill from the shelf edge. The fourth is inverted.
   A valid crossing increments `processed` and records a zero-based `lane` (0–3 in
   [drawing order](counter.md#sensors-and-lane-order)). Another count requires a new
   trip through the rim and throat. Electronic debounce and missed pulses are unknown.
4. The [clock](../../src/2026/rules.ts) uses the tick that detects the crossing. A
   passage during an active window or its three-second grace period adds one to `fuel`.
   `autoFuel` includes counts through 23 s. The final cutoff is 166 s. Dark Hubs
   continue to process and return Fuel even when no point is awarded.

The G408 signal `canCollect(id)` goes false at the sensor. It resets when a ball
outside the chute touches another ball or a field fixture other than that Hub.
The check includes brief impulses even if the bodies separate within a tick.
It cannot tell who controlled another ball or judge intent. It neither blocks
the intake nor calls a foul. `outlet(id)` exposes the lane while the flag is set.

## Compare the same part of the trip

| Interval | Evidence |
| --- | --- |
| First visible rising centre to descending rim height | [Eleven filmed shots](../kickoff/observations/2026-flight.md) took 0.77–1.47 s. Some missed. |
| Funnel entry to sensor count | [FIRST’s Week 0 study](https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-fuel-counter-assessment.pdf) marked 28 balls for repeated timing. Their mean was 1.32 s, all under 3 s. |
| First rim crossing to the visible outlet shelf | [Eleven isolated İstanbul returns](../kickoff/observations/2026-return.md#isolated-shots) took 0.87–2.30 s with a 1.60 s median. The housing hides part of each path, so pairings are inferred. |

The model uses the [March field change](counter.md#changes-after-week-0).
Both outer exit deflectors are absent. The Week 0 timing study therefore gives
a useful scale for the delay under different conditions. The three-second
scoring allowance imposes no physical time limit.

Run the [field tests](../../tests/rebuiltFreeField.test.ts), [counter checks](../../tests/rebuiltCounter.test.ts)
and [volley tests](../../tests/rebuiltRules.test.ts) from the repository root.

```sh
bun test --timeout 100000 tests/rebuilt{FreeField,Counter,Rules}.test.ts
```

In the 60 Hz varied-shot trial, seed 83 sets the positions and velocities of 48 balls
started above the Blue rim about 115 ms apart on an empty field. All 48 counted and
cleared the lip. Rim to sensor averaged **1.12 s** (0.48–2.09 s). Centres passed the
outside face an average of 89 ms after the count, measured at the first tick beyond
the face. Forty-five crossed midfield within 12 s. The [six-robot report](../kickoff/trajectories.md)
interpolates the outside crossing and identifies which balls reach the carpet
without a collision.

The dense trial sends 66 balls through each Hub. It checks all four lanes, bursts of
[22 returns in 1.67 s](../kickoff/observations/2026-return.md#volleys-and-clearing-time)
and [18 in 1.34 s](../kickoff/observations/2026-outlets/README.md), two balls in one
lane within 134 ms and three different lanes within 100 ms. These are observed
bursts. The model does not schedule exits. Separate isolated trials check
[carpet rebound intervals](../kickoff/observations/2026-return.md#rebound-and-scatter-on-carpet)
of about 0.56, 0.40 and 0.29 s.
