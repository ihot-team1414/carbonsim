# 2019 Hatch Panels and HAB lifts

## Withdraw the fingers after a press

An open mandrel can still catch a falling panel by its bore. The
[pilot](../../src/2019/pilot.ts) waits for the elevator to clear the sill
before the final approach. Eject opens the fingers and reverses the rollers
for 210 ms, then retracts the slide before applying a queued pose. Holding
eject or taking over from assist lets the stroke finish. The
[referee](../../src/2019/referee.ts) checks pressure on both hook strips.

In the [press trials](../../tests/deepSpacePhysics.test.ts), eject starts
at 1.25 s and the robot backs away at 1.48 s. At a 0.405 m/s speed limit,
the centered panels stayed on the bow and low rocket. All four ±64 mm
misses loaded just one strip, hit carpet at 1.88–1.91 s and came within
10° of flat by 2.57 s. None regained a grip. Holding the chassis still
left the loose panels leaning against the bow with weight on the carpet.

With a 1.4 m/s limit, the two rocket misses reached the same angle
0.49–0.54 s after reverse began at both 120 and 240 Hz. The
[broadcast](observations/2019.md#protruding-hatch-panels) shows an upright
ring and then a flat one 0.57 s later. The release, speed and offset are
unknown, so these trials show how withdrawal can affect the fall.

The [two-stage slide](../../src/2019/robot.ts) retracts through open guides.
Moving the backing plate 8 mm back allows for the press stroke. With the
chassis stopped at the rocket, a [sweep](clearance.md) of the recorded
joint positions leaves 3.2 mm between plate and panel and over 4 mm at
the open fingers. The [station turn](../../tests/deepSpaceDriver.test.ts)
checks the rim 300 mm beyond the bumper. At Z = 0.761 m the rim alone
brushes the north guardrail. At 0.820 m it clears.

## Time the vertical rise separately

[Three lifts by 254](observations/2019.md#hab-lift-rocking-and-inversion)
took 0.73–0.87 s from 10% to 90% of bumper rise. Meridian uses the median
as a design target. For its 495.6 mm stroke including 13 mm of deck clearance,
that gives 0.48 m/s with an estimated 0.20 s acceleration ramp. Each axle
follows its own jack rate when hardware varies.

Starting aligned on Level 1, the nominal 10–90% rise changed from 1.37 s
to 0.833 s at 120 Hz and 0.825 s at 240 Hz. Level 3 first registers about
6.22 s after lift begins, following wheel transfer and jack retraction.
An unaided 4.4 m/s approach pitched about 6° and stopped on Level 1.
The oblique mast view cannot establish chassis pitch. These trials cover
upright climbs on independent supports, leaving out inversion and stacking.

Run `bun test tests/deepSpacePhysics.test.ts tests/deepSpaceDriver.test.ts`.
