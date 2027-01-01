# Destination Deep Space · 2019

Run `bun run dev` from the repository root and open `/2019/?mode=drive&seed=37`. You drive Blue’s north robot from the first tick. Its two fingers start inside the yellow Hatch Panel’s center hole. **Clear the HAB line in the first 15 seconds** to earn six points from Level 2. Hold **Space** to let Meridian cross, try a rocket placement and visit the wall for another panel. Release Space to steer again.

Each alliance fields three original Meridian robots. Two normally work the rockets. The third tries to save both front Cargo Ship preloads before the floors tip, then covers and fills the side bays. Some seeds send one ship robot across midfield for a short defensive shift. Use `mode=auto` to watch all six pilots.

## Driving and scoring

| Control | Action |
| --- | --- |
| W A S D or arrows | Drive relative to the camera. Q and E turn. Hold Shift to slow down. |
| 1 · 2 · 3 | Select a hatch height. Use 1 to collect a panel or seal the ship. |
| 4 | Select the Cargo Ship shot over the lip. |
| 5 · 6 · 7 | Select the low, middle or high rocket port. Two bays share each port. |
| 8 · 9 | Use the station chute or lower the rollers for a floor pickup. |
| F | Hold for intake. At a station select 1 for a panel or 8 for Cargo. Face the wall and release all drive and turn inputs. Within 38 cm and about 19° of the pickup pose the robot can finish aligning. |
| V | Tap to open the fingers or reverse the Cargo rollers. A panel release opens for 0.21 s, then retracts the slide. Release V to let a queued preset take effect. Holding V extends Cargo ejection. |
| Space | Hold to cycle. Select a numbered pose to prefer a compatible target. |
| X | Hold to return and climb. If you haven’t cleared the HAB line, Meridian drives out first. Release X and Space with the sticks centered to pause. Steering is locked with a jack extended. Hold X again to resume. |
| C · R | Cycle cameras or recenter the current view. |
| P or Esc | Pause or resume. |

On a [controller](../../shared/ui/game/controls.ts), use **A** for intake, **RT** to eject, **LT** to cycle automatically and **B** to return and climb. The bumpers cycle presets. **Start** pauses or resumes.

**Hatch Panels.** Use the white alignment line and paired reflectors. Let the elevator reach height before closing the last gap. Press both sides of the rim against the black strips, tap **V** and back away straight. Watch the Hatches count. An open finger can still catch the bore of a missed panel until the slide withdraws. At the station, back out before turning. The extended ring’s center sits 300 mm beyond the bumper and the [rim can clip a guardrail](../kickoff/hatch.md#withdraw-the-fingers-after-a-press) even when the arm clears.

**Cargo.** Catch a ball from the upper chute or drive the floor rollers into a depot ball. Aim at the round port on the front of a rocket or above the ship’s front edge. A ball that enters an open bay can roll back out. The white-taped Null Hatch Panels on four side bays of each ship retain Cargo without awarding panel points.

**HAB.** Start the return with about 20 seconds left. The assisted sequence lines up on Level 1, raises the chassis on two powered jacks, drives the front wheels onto the upper deck, retracts the front jack, rolls forward and retracts the rear jack. Your station aims for Level 3. The other two robots use the side decks.

## Clock and referee

- During Sandstorm the shutters cover the station windows. All viewer cameras remain available. At 15 seconds the [ship floors](../../src/2019/spacecraft.ts) begin tipping over 0.44 s and the [shutters](../../src/2019/arena.ts) roll up over two seconds.
- Endgame begins with 20 seconds remaining. Drive and mechanism commands stop at 150 seconds. A further five seconds let bodies settle before the final reading. The viewer includes that assessment in its 155-second timeline.
- Moving the full bumper footprint past the HAB line during Sandstorm earns 3 points from Level 1 or 6 from Level 2. The [crossing check](../../src/2019/hab.ts) adds one inch beyond the line. A later crossing still qualifies the robot for climb credit but earns no Sandstorm points.
- Each attached panel earns 2 points. Each sealed bay can score one settled Cargo for 3. A final HAB Level 1, 2 or 3 earns 3, 6 or 12 points per robot.
- A complete rocket lights up. In qualification scoring, one or more complete rockets earn 1 ranking point and at least 15 HAB points earn another. A win earns 2 and a tie earns 1. Ranking points are separate from match points.

## Implementation and limits

[The match](../../src/2019/game.ts) uses the shared fixed-step simulation at 120 Hz. X runs from Blue to Red along the 54-foot field, Y is up and Z crosses its 27-foot width. All positions are in metres. The [field](../../src/2019/field.ts) also exposes stateless four-wheel terrain for the bench. During matches, [suspension](../../src/2019/hab.ts) adds spring settling, gravity-limited drops and separate caster contacts under the two jacks. On the jacks the robot balances on those casters, 14 cm ahead of its centre and 36 cm behind, with its mass centre about 83 cm up. Braking above roughly 1.7 m/s² lifts the rear pair, so the climb drives at 0.42 m/s.

The selected setup uses three robot panel preloads, two station panels, twelve depot balls and four staged ship balls per alliance. The loading stations split the remaining nineteen panels and twelve balls between them. Human feeds start at the wall. [Field staff](../../src/2019/crew.ts) can lift an escaped piece back over an open stretch of guardrail.

**Panel attachment.** [The referee](../../src/2019/referee.ts) checks position and orientation, then looks for a contact of at least 0.01 N on **each** hook strip. The 42 ms dwell takes six consecutive ticks at 120 Hz and can start while the robot still holds the panel. Once released with the dwell satisfied, the same panel locks at the contact pose. Confirmation takes at least another 120 ms. The [hook mount](../../src/2019/field.ts) keeps the bore open and the rim solid to robot mechanisms, loose panels and Cargo. The arm solver reports loads on the mounted piece until it leaves the gate.

The two-strip check and timing are simulation estimates. FIRST [Q29](https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=8) allows a single strip. [Q445](https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=107) requires hook-and-loop attachment, full support by the craft and one panel per hatch. [Q5](https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=1) calls for replacing worn tape that cannot retain a reasonable Cargo load. Neither that guidance nor [broadcast footage](../kickoff/observations/2019.md#protruding-hatch-panels) establishes a force threshold. The model omits one-strip attachment, wear, peeling and impact detachment.

**Missed press.** The extended-slide example in the observations regained its grip on a missed panel. The [current release sequence](../kickoff/hatch.md#withdraw-the-fingers-after-a-press) retracts automatically. To compare revisions, repeat the bow and low rocket presses centered and 64 mm to either side. Record when the fingers let go, whether both strips take load and when the panel touches carpet. Keep the retreat speed the same.

**Cargo retention.** The ball’s center must settle in a box behind a sealed opening, clear of robot contact, for a nominal 0.22 s. The referee removes credit when the ball leaves. This approximates the real partial-entry and own-alliance contact rules. Follow the same ball through the floor tilt before judging a shot by the score.

**HAB support.** [Motors, tyres and contacts](../kickoff/tipping.md) carry each robot over the ramps and decks. To climb, it pushes itself up on two pairs of jacks, sets its front wheels on the deck and drives on over the small powered wheels under the rear pair. It can tip if it stands or brakes badly, so the pilots keep the elevator down until the last metre before a bay. Each robot earns credit independently from its yaw-projected bumper footprint and height. Both jacks must retract to 10 mm or less and pitch and roll must each stay within 0.16 rad (about 9°) at assessment. Upper levels require height within 12 mm of the deck. The referee omits stacked support, inverted climbs, fouls and cards.

**Pilots.** [The pilots](../../src/2019/pilot.ts) use landmarks, local feedback and shared reservations for each station and adjacent depot. [Bay and crossing reports](../../src/2019/feedback.ts) arrive at 10 Hz with 140 ms latency. [Depot spotters](../../src/2019/depot.ts) deliver loose Cargo centers at 20 Hz with 80 ms latency. [Defense](../../src/2019/defense.ts) uses delayed, noisy tracks of visible robots. A missed delivery can put another bay next in the queue.

## Measurements and estimates

- [FIRST 2019 Game & Season Manual](https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf) §§4–5 gives field geometry, loading stations, piece sizes, timing, setup and scoring. See figures 4-12 through 4-32 and table 5-1.
- [FIRST field layout FE-00042](https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/LayoutandMarkingDiagram.pdf) sheets 3–5 locates station, ship, rocket and tape centerlines. [FIRST season-specific drawings](https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/FieldDrawings-DESTINATIONDEEPSPACEspecific.pdf#page=172) GE-19150, 151 and 153 give the assembled panel envelope. The collision ring has a 6-inch bore, 19.25-inch outside diameter and 0.44-inch thickness throughout. Its modeled 1.04 kg includes an allowance for tape and film.
- [AndyMark am-4000_cargo](https://andymark.com/products/13-in-playground-kickball) supplies the 418 g catalog weight used as a mass estimate. FIRST [specifies diameter without a pressure target](../kickoff/observations/pieces.md#weighing-and-inflation). The [Cargo profile](../../src/2019/pieces.ts) uses a 13-inch hollow sphere. Seeded matches vary size by up to 1.5%, mass by 2%, stiffness by 5% and rolling resistance by 10%. These are estimated spreads. Use the wider 12.5–13.5 inch diameter limits to test clearance. The model has no separate fill pressure or uneven wall geometry.
- **Carpet bounce** uses a nominal 0.94 restitution override for this ball on carpet only. [Successive flights at three events](../kickoff/observations/2019.md#cargo-on-carpet) favored stronger rebound than the general 0.67 preset. The comparison matched the first flight and timed subsequent bounces. Frame uncertainty limits the precision of the fit. Keep the override specific to this pair when changing the [flight estimates](../architecture/ball-flight.md) or testing panel behavior.
- **Jack speed** is 0.48 m/s nominal with an estimated 0.20 s acceleration ramp. [Three lifts by 254](../kickoff/observations/2019.md#hab-lift-rocking-and-inversion) took 0.73–0.87 s for the middle 80% of the vertical rise. Those clips informed the [current design](../kickoff/hatch.md#time-the-vertical-rise-separately). The 0.29 m/s example in the observations used an earlier model. Compare the vertical stroke separately from approach, wheel transfer and jack retraction. A mast's apparent lean in an oblique view can show the timing of rocking but cannot establish chassis pitch.
- [Meridian](../../src/2019/robot.ts) uses estimated [contact materials](../architecture/materials.md) for each exposed part. Fabric over foam covers the bumper and its lower skirt. The elevator rails, intake plates and hatch slide are aluminum. The finger supports and HAB jack legs are steel, with rubber on the caster wheels. For Cargo, the estimated coefficient of restitution is 0.31 on the bumper and 0.70 on an aluminum rail.
- Powered rollers use separate estimates for radial stiffness and tread friction. Each hatch mandrel wheel uses 2,800 N/m and μ = 1.20. Each Cargo wheel uses 4,400 N/m and μ = 1.19.

## Reproduce a check

```sh
bun run check:season 2019 --seed 37 --seconds 1 --repeat
bun test tests/deepSpacePhysics.test.ts tests/deepSpaceDriver.test.ts tests/deepSpaceMount.test.ts
bun test --timeout 100000 tests/deepSpaceMatch.test.ts
```

The first command repeats the opening second with all six pilots. The [physical trials](../../tests/deepSpacePhysics.test.ts) compare centered placements with ±64 mm misses and check axle transfers. The [driving trials](../../tests/deepSpaceDriver.test.ts) cover manual loading and release, interrupted climbs and shared approaches. The [mount trials](../../tests/deepSpaceMount.test.ts) drive open fingers back into a scored ring on centre and 60 mm off axis. The [match tests](../../tests/deepSpaceMatch.test.ts) exercise both control modes through assessment and trace scores to actual pieces.
