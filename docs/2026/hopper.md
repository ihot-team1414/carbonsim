# Peregrine’s loose Fuel hopper

Hold **F** to sweep Fuel over the front bumper. Give the last ball time to crest the
bumper before releasing the intake. Slow down over the bump, stop inside the home zone
and hold **Space + V** to aim and shoot over the rear. See the [driving guide](game.md)
for gamepad controls and scoring windows.

## How the feed works

Each [game Peregrine](../../src/2026/pair.ts) starts a match with **eight loose balls**.
The seed varies the drop positions. Gravity settles them onto the rollers. The intake
folds up to form the front wall, with clear sides and an open top. Fuel can roll back
out, spill over a side or drop in from above. The **16** on the display is a collection
target. A seventeenth ball can fit.

Three linked slides reach around the front bumper. The lowest axle can deflect up to
24 mm under load. Successive rollers draw the ball under the first axle, lift it up
the bumper and turn it over the edge. A lip roller moves it onto eight sloping axles.
Four groups of driven sleeves run front to back with no partitions. A ball can load
two groups or wedge against a neighbour. A baffle lets one layer reach the rear kicker.

The [indexer](../../src/2026/indexer.ts) controls the motors. Contacts determine the
order, timing and speed of the balls. Two can leave together.

- **Collecting.** Four motors drive the full length of the deck in parallel
  lanes. Each runs at 33% of its 3.3 m/s demand. The last front roller
  spans the width and turns with the first lane. The kicker waits.
- **Spinning up.** The exit motors ramp to their target over 150 ms. Feed
  waits at least 160 ms for both exit encoders to exceed 92% of target and
  the hood to come within 0.005 rad of the requested angle.
- **Feeding.** The entry treads aim for 3.2 m/s. Each deck group runs at 74%
  for a third of a second, starting 200 ms after its neighbour. The pattern
  repeats every 800 ms. The 84 mm kicker runs at 70% of 4.8 m/s.
- **Under load.** Over 8 N at either exit shaft or the lower entry shaft
  pauses the deck and kicker for 55 ms. Fuel resting against just the upper
  entry shaft may still need a push. If a loaded hopper feeds for two thirds
  of a second without an exit, the deck and kicker pause for 150 ms. Either
  pair of flywheels can slow down and a blockage can persist.

## Range and spin

The [dial](../../src/2026/pair.ts) interpolates hood angle and mean exit
tread speed by horizontal distance from chassis centre to Hub centre.
Releasing movement with assist engaged lets the robot back out to the
minimum distance below. Manual aim can shoot closer.

| Preset | Hood elevation | Assist minimum | Mean exit tread demand at 3.2 m |
| --- | ---: | ---: | ---: |
| 1 · Range | 71°, uses Lob below 2.35 m and rolls forward to 69° at long range | 2.16 m | 9.10 m/s |
| 2 · Lob | 77°, rolling forward toward 70° beyond 3.2 m | 2.16 m | 11.00 m/s |
| 3 · Flat | 67° | 2.85 m | 8.45 m/s |

The entry pair uses 76.2 mm wheels and a 120 mm unloaded gap. The 90 mm
exit wheels have a 119 mm gap. Each shaft carries twelve treads and a
separate [geared motor](../../src/2026/loftRDrive.ts). The upper exit tread
asks for 0.4 m/s above the mean and the lower for 0.4 m/s below it. Compression,
grip, simultaneous contacts and motor load determine the actual spin and
exit speed. The hood parks at 73° between shots. It swings upright before
the hooks move and stays there until they fold.

## Reading a volley

The indexer samples after each physics step, even when disabled. `inside` lists the IDs
whose centres are in the moving hopper or hood. Its length is the **Fuel** count.
`collected` counts entries after staging and rearms only after a ball clears the hopper
bounds by a radius. `exits` lists previously contained balls detected 50 mm beyond the
final flywheel axis line after pressure on one of those two shafts.
`fired` totals these **Hood exits**, even when a weak shot bounces back in and
leaves again. A spill can lower Fuel without a crossing. Only the
[Hub counter](returns.md) awards points.

## Check the game shooter

From the repository root, run the [aimed, off-axis and midfield check](../../tests/rebuiltContact.test.ts).

```sh
bun test tests/rebuiltContact.test.ts -t 'the same eight preloads physically score'
```

The test uses the season's game robot and field. The Bench keeps its
original two-shaft Peregrine so recorded setups still identify the same
machine. The two Loft prototypes are separate Bench choices.

[Four filmed volleys](../kickoff/observations/2026-feed.md) had median gaps of
0.14–0.37 s. Their image-line crossings have roughly 0.07–0.10 s of timing
uncertainty per gap. Compare pauses as well as medians. Keep feed intervals,
[flight times](../kickoff/observations/2026-flight.md) and time in the Hub
separate. A visible shot does not establish an outlet count.
