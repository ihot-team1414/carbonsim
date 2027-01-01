# REBUILT 2026 Hub Fuel counter

**Use the January CAD with both outer exit deflectors removed.** Gravity feeds a 21° ramp. A powered transverse drum pulls Fuel under it. A second motor powers eight shafts that pull Fuel through four lanes. Each lane has its own optical sensor. The four lanes can pass Fuel at the same time. FIRST specifies continuous motion and provides separate drum and lane motor tests in the [Field Manual v6, §7.2, pp. 227–228][test].

[Field model](../../src/2026/counter.ts) · [Scoring](returns.md) · [Filmed returns](../kickoff/observations/2026-outlets/README.md)

![Longitudinal section, counter plan, staggered wheel profiles and nominal sight lines](counter.svg)

## What the simulation approximates

The [collision model](../../src/2026/counter.ts) uses one continuous contact surface with the [thin HDPE rebound estimate](../kickoff/observations/2026-bump/README.md) across the three coplanar deck plates and the short lip. This avoids an impulse from hitting the buried front corner through the shelf. The render keeps the separate plates and seams. The divider noses have chamfered ends and the hexagonal opening has sharp corners. The drum uses a reduced hard core under a compliant tread. The solver associates each drum or spindle core with its own tread through `coreOf` so it cannot also charge sliding friction at the same contact. The 16 narrow bands have a crest and two tapered halves. A ball that reaches a hard core between bands stops there, so passive rollers cannot store more energy than the ball supplies.

Two shared motors supply torque. The model assumes full 12 V drive, estimated rotor and wheel inertia, a 35 kN/m drum and 18 kN/m bands, and friction coefficients of 0.85 and 0.65 respectively. These settings allow loaded speed to vary. A [finite sensor segment](../../src/2026/returns.ts) can detect an outward passage once per valid trip through the Hub. No fixed delay or ejection speed is imposed.

## Coordinates and evidence

Dimensions below are nominal inches. Extra digits preserve CAD registration. Use the [official STEP][step] for assembly poses and [game-specific drawings][drawing] for parts. The dimensions come from the instance transforms, analytic circles and planes in GE-26300 assemblies #305675 and #305436, with GE-26400 counters #305720 and #305538. Both agree after a half turn across 161 checks per assembly. The [FIRST field library][library] links the January 7 STEP export. [FE-2026 rev B, sheets 1, 3 and 11][dims] records the AprilTag 9 correction and addition of open gates and reference dimensions.

- Hub coordinates have their origin on the carpet under the hexagon center. **+x** points toward midfield, **+y** up and **+z** left when looking at the Hub from midfield. For Blue, add (182.11, 0, 158.844) inches to get field coordinates. Rotate all positions, axes and velocities by π about field Y through midfield for Red.
- For STEP world coordinates (X,Y,Z) in metres use (143.5 + bX/0.0254, Z/0.0254, −bY/0.0254), with b = +1 for the negative-X assembly and −1 for the other.
- Deck coordinates have **s** downhill, **h** normal to the floor, and **z** as above. The wheel axes lie at s = 0. With c = cos(21°) and a = sin(21°), the Hub point is (12.123300831 + cs + ah, 34.506866026 − as + ch, z). The helper `deckPoint` returns this point in Blue field metres. Its inverse `deckIn` returns deck inches.

## Funnel and deck

[GE-26300, pp. 86–89][hub] gives a 47-inch square body and a 72-inch rim. The 41.932 ± 0.500 width is the **outside** measurement. [Field acceptance, p. 2][accept] checks 41 15/16 ± ½ near the corners and 72 ± ½ high. The [game manual, p. 23][game] rounds the clear opening to 41.7 and labels the exit picture approximate.

| Part and drawing page | Fuel-facing geometry in Hub coordinates |
|---|---|
| GE-26329, p. 133 | Six clear polycarbonate faces at 60° to horizontal, 3 mm in CAD, nominal ⅛ in. The hexagon has vertices along ±x. Its inner apothem decreases from 20.863618 at y = 72 to 11.914689 at y = 56.5. |
| [GE-26315-01, p. 111][base] | 30 × 27 × ⅛ aluminum base. The opening has apothem 11.664689 (296.28 mm) and six R1 corners. Its upper face at y = 56.440945 (1.4336 m) is the narrow throat. |
| GE-26303/13 and GE-26331 (p. 135) | Riser faces near the throat at z = ±13.5. Two ¼ HDPE walls below, one vertical at x = −14.264 and one sloped from (13.319, 45.295) to (15.584, 55.804). Each spans 42 over its lower 4.75 and 26 over the next 6. Outer side skins at z ≈ ±23.264. |

The three running surfaces are coplanar at h = 0. Two ¼-inch seams interrupt them. The edge tape is on the cover.

| Part | s range | Full width | Material |
|---|---:|---:|---|
| GE-26333, p. 137 | −33.541 to −6.875 | 44 | ¼ HDPE |
| GE-26403-01, pp. 144–145 | −6.625 to 6.875 | 41.5 | ⅛ aluminum |
| GE-26332, p. 136 | 7.125 to 11.875 | 42.52756 | ¼ HDPE |

The shelf ends at Hub (x, y) = (23.20957, 30.25125), or (0.58952, 0.76838) m. The fascia at x = 23.5 opens from y = 30.125 to 39 between uprights at z = ±21.514.

- GE-26401/02, pp. 141–143, place the sides at z = ±20.75 and the flat ceiling at h = 6.5 from s = −2.625 to 6.875. Its upstream flange reaches h = 10.5. Plate revisions A cover bearing tolerances, motor mounting and cable ties.
- [GE-26407, p. 151][inlet], the **two retained inlet guides**, run at h = 1.75–4.25 along (s, |z|) = (−10.463, 23.037) → (−6.677, 19.25) → (−2, 19.25).
- [GE-26404, p. 146][dividers] has six ⅛-inch divider webs in pairs about z = −10.5315, 0 and 10.5315. Each lane-facing surface is 1.625 from its pair center. Rounded R½ noses start at s = 1.375. The webs reach full height by s = 3.125 and end at 6.875.

The [Hub frame](../../src/2026/field.ts) includes both GE-26317-04 aluminium tubes. Each has a 1.75-inch square section, underside at y = 48 and inner face at |z| = 21.51378. A ball rebounding from the deck can reach a tube from below, even if it never touches a divider. The tubes remain in the post-Week 0 field. They are separate from the removed exit plates.

## Powered hardware

[GE-26400, p. 140][drawing] lists two am-0255 CIMs (item 13), sixteen am-3155 wheels (14) and both transmissions (35–45). The [Field Manual, pp. 83–87][build] gives assembly and wiring. The heavier supply powers the drum. Both motors have reversed lead polarity. The moving surfaces facing Fuel all travel toward +s.

| Part | Axis and center | Signed RPM per positive motor speed | Ideal unloaded RPM and surface speed |
|---|---|---:|---:|
| Drum | +z at (s,h) = (−4.425, 6.750) | +12/40 | 1,593 · 5.30 m/s |
| Lower-z shaft of each pair | +h at s = 0, tread centers h = 2.63, 3.63 | +16/80 | 1,062 · 2.82 m/s |
| Higher-z shaft of each pair | +h at s = 0, tread centers h = 0.88, 5.38 | −16/48 | 1,770 · 4.71 m/s |

These are **calculated references** from [AndyMark’s 5,310 RPM at 12 V][cim]. FIRST gives no loaded speed, voltage setting, current limit or ball exit speed in the reviewed sources.

- [GE-26408/09, pp. 152–153][tube] specify a 36-inch polycarbonate tube, OD 2.5, ID 2.25, with 6061 aluminum plugs on a MAXSpline shaft. Its center is at z = −0.03346. Item 36 names a 47-inch REV-21-2520 shaft. The installed STEP shaft spans 44 inches. The 96T belt runs between 12T and 40T pulleys. Item 35 says 5 mm HTD while 38 and 45 say RT25. The STEP tooth counts support the ratio. Verify belt pitch independently for fabrication.
- The lane motor at (s,z) = (1.78885, 10.5315) drives a 16T pinion into an 80T gear which meshes with 48T. Three 80T/48T meshes and four 125T belts on equal 18T pulleys distribute power. There is no separate drive or indexing gate per lane.
- GE-26406/15/16, pp. 149, 159–160, are ½-inch rounded 7075 hex shafts of lengths 9.063, 8.188 and 7.313. [AndyMark am-3155][wheel] is the unsuffixed 80A TPU tread on a polycarbonate hub. Each band is 1 wide with radius 1 at its crest and 0.98254 at its edges. The exposed spacers have radius 0.4375. On each fast shaft they fill h = 1.38–4.88 and turn with the wheels, so the model gives them their own acetal running surface. Acetal is an estimate.
- **Clearance check** for a 150 mm sphere ([manual, p. 32][fuel]). The drum clears the floor by 5.5, giving 10.3 mm diametral interference. At s = 0 the staggered bands give 2.37 mm lateral interference with the ball resting on the floor. With its center at h = 3.13 and shifted 6.95 mm toward +z from the shaft midpoint, it clears by about 0.10 mm. Full-height Ø2 cylinders would imply 14.58 mm interference. Compute the horizontal obstruction of each band at a given ball center height by adding the local wheel radius to the horizontal half-chord of the ball at that section. Take the maximum on each shaft, including its sleeve, and subtract both from 7.3315. This calculation excludes deformation and friction.

## Sensors and lane order

GE-26400 items 11–12 are 42EF-P2KBB-F4 sensors and 92-90 reflectors. At **s = 4.125**, each nominal barrel axis crosses one lane parallel to z, 7.75 inches (196.85 mm) uphill of the shelf edge. Its target center lies 0.5 above the axis in lanes 1–3 and 0.5 below in lane 4. These are mechanical axes. The beam profile and exact alignment are unspecified.

| Lane from midfield left to right | Shaft z, lower then higher | Metal-to-metal width | Beam h | Barrel front z → reflector face z |
|---|---|---:|---:|---|
| 1 | 12.1315, 19.463 | 8.5935 | 1.33 | 12.5827 → 20.6438 |
| 2 | 1.6000, 8.9315 | 7.2815 | 1.33 | 2.0512 → 8.8003 |
| 3 | −8.9315, −1.6000 | 7.2815 | 1.33 | −8.4803 → −1.7312 |
| 4 | −19.463, −12.1315 | 8.5935 | 5.17 | −12.5827 → −20.6438 |

A sphere intersects a nominal beam when its center is within one radius of that **finite segment**. Count edge, beam diameter, debounce and rearm timing remain unknown. [Game manual §6.5.1, p. 46][score] requires passage through the top and the sensor array. The three-second assessment allowance is separate from physical travel.

## Changes after Week 0

[Team Update 15, March 3][tu] and the [March 2 assessment, pp. 2–4][assess] supersede the January STEP, [GE-26405, pp. 147–148][old] and [early Hub photos][photos]. FIRST attributed five double counts among 6,741 Fuel to congestion and rebounds in the outer lanes. **Remove both GE-26405 plates for Istanbul onward.** The [Field Manual revision history, p. 235][rev] records that v4 removed deflector installation instructions. The packing list on p. 188 still lists six deflectors. Use the sensor orientation in v6 step 25. The early red-hub-back-close.jpg photo appears to show different center-lane heights.

For Week 0 only, each ⅛-inch outer plate spans h = 0.375–6.125. Its outer face follows (s, |z|) = (5.875, 12.0315) → (11.125, 12.0315) → (13.59987, 14.50637). FIRST also prevented pre-start counts and extended motor clearing a few seconds past the post-match assessment. The scoring window stayed unchanged. The 1.32 s mean for marked Fuel ends at the count, before shelf departure.

[library]: https://www.firstinspires.org/resources/library/frc/playing-field
[step]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/FE-2026-rev-rebuilt-playing-field.step
[drawing]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=140
[hub]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=89
[base]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=111
[inlet]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=151
[dividers]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=146
[old]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=148
[tube]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=152
[dims]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dimension-dwgs.pdf#page=3
[accept]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-acceptance-welded.pdf#page=2
[game]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=23
[fuel]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32
[score]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=46
[build]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/field-manual.pdf#page=83
[test]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/field-manual.pdf#page=227
[rev]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/field-manual.pdf#page=235
[tu]: https://firstfrc.blob.core.windows.net/frc2026/Manual/TeamUpdates/REBUILT_TeamUpdate15.pdf#page=1
[assess]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-fuel-counter-assessment.pdf#page=3
[photos]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-images.zip
[cim]: https://www.andymark.com/products/2-5-in-cim-motor
[wheel]: https://andymark.com/am-3155
