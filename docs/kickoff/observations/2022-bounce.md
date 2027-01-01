# 2022 Cargo on field carpet

[FIRST §5.7, page 38][manual] specifies **3.5 ± 0.5 psi** for both colours.
Event staff check pressure each morning, at lunch and when they suspect an
outlier. [FIRST Q6][qa] recommends a low-range gauge. For a **36 in**
(914.4 mm) drop onto field carpet, FIRST calls a **25–30 in** (635–762 mm)
rebound typical. Both heights refer to the underside of the ball. FIRST
allows for variation in wall thickness and fuzz and gives no rebound curve
or acceptance threshold at individual pressures.

## Pressure and rebound

The nominal [Cargo][cargo] already lands inside that band. With diameter,
mass and friction fixed at nominal, the [rigid world][world] gave these first
rebound heights in millimetres. The 3.5 psi column is unchanged.

| Rate | 3 psi before | 3 psi now | 3.5 psi | 4 psi before | 4 psi now |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 60 Hz | 588 | 645 | 683 | 776 | 720 |
| 120 Hz | 590 | 647 | 684 | 778 | 722 |
| 240 Hz | 590 | 647 | 685 | 779 | 723 |

Let `p` be gauge pressure divided by 3.5 psi. The [sampler][sampler] scales
stiffness by `p` and firming depth by `1 / √p`. Its default assumes that all
returned normal impact energy scales with fill. For Cargo we **estimate** a
pressure-sensitive share of 0.4. The multiplier on restitution, a speed
ratio, is therefore `√(0.6 + 0.4 × p)`. This preserves nominal restitution
(0.91) and the full pressure range. The solver still accounts for air drag.

To choose the share, I crossed 3 and 4 psi with the [limits][profiles] for
diameter, mass and friction at all three rates. A share of 0.5 gave a low
of 633.6 mm at 60 Hz. Using 0.4 gave 643.0–729.4 mm across the same cases,
leaving room for timestep error. The data constrain the spread but cannot
identify a unique share. No match outcomes entered this estimate.

## Later bounces in match video

The [Far chute comparison](2022.md#later-bounces) suggested trying the low
end of the legal pressure range. We held back 16 other visible tracks from
that comparison. For each, the first airborne interval and the projected
horizontal travel set the starting velocity. The [replay test](../../../tests/rapidRepeatedRebound.test.ts)
checks only the 50 later intervals, from one carpet contact to the next.

| Footage | Tracks | Later intervals | Mean absolute error at 3.5 psi | At 3 psi |
| --- | ---: | ---: | ---: | ---: |
| [Einstein Final 1](https://www.youtube.com/watch?v=EgPMnpp-PnQ&t=28s), Red chute | 8 | 25 | 52 ms | 16 ms |
| Same match, Blue chute | 4 | 11 | 62 ms | 27 ms |
| Week 0 [Q4](https://www.youtube.com/watch?v=ZdKckNSvvg8&t=110s), [Q9](https://www.youtube.com/watch?v=NygBdHhy59o&t=102s), [Q13](https://www.youtube.com/watch?v=BkBTt34EpVQ&t=147s) | 4 | 14 | 35 ms | 21 ms |
| Combined at 120 Hz | 16 | 50 | 49 ms | 20 ms |

The nominal ball stayed aloft too long in 46 of 50 intervals. With the
3 psi profile, error fell on 15 of 16 tracks and 48 intervals landed within
50 ms of the video. One Week 0 Q4 track got worse. The clips were selected
for visibility, adjacent intervals share contact marks, and a ball can return
more than once. The video gives no pressure reading. Carpet, spin and wear
can all change the result. Keep the full pressure range for design testing.

For these conditions alone, a nominal ball with a 0.88362 carpet restitution
gave the same intervals. Use only one adjustment. Applying both gave a
611 mm first rebound, below FIRST's typical range. These timings concern
the carpet after landing. [Chute residence](2022-chute.md) is a separate check.

## Seeded drops

I isolated the [2022 carpet][field], released each ball from rest with its
centre at 914.4 mm plus its own sampled radius, and recorded the greatest
bottom clearance after the first carpet contact through the first downward
tick. Balls started 0.5 m apart. Each seed from 16 through 271 gave 16 balls
(odd IDs blue, even IDs red). I reused the same draws for each rate, profile
and energy share. Each row covers 4,096 drops on nominal carpet.

| Profile | Rate | Minimum (mm) | Median (mm) | Maximum (mm) | Outside band before | Outside band now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Typical | 60 Hz | 645.4 | 683.2 | 721.7 | 523 | 0 |
| Typical | 120 Hz | 647.0 | 684.7 | 723.2 | 504 | 0 |
| Typical | 240 Hz | 647.7 | 685.5 | 724.0 | 501 | 0 |
| Limits | 60 Hz | 645.6 | 684.2 | 724.6 | 514 | 0 |
| Limits | 120 Hz | 647.1 | 685.7 | 726.1 | 500 | 0 |
| Limits | 240 Hz | 647.9 | 686.4 | 726.9 | 488 | 0 |

For any one specimen, changing the rate moved the measured apex by at most
2.61 mm. In a separate sensitivity check, enabling [estimated field
tolerances][fieldVariation] allowed ±3% variation in carpet restitution.
Then 169 of 24,576 drops fell below 635 mm. The heights are free to move
outside FIRST's typical band. The frequency of outliers at real events
remains unknown.

As a check on the isolated setup, I repeated two clear drops on the full
2022 field with [seeded simulation settings][simulation] at each rate for
seeds 0, 1, 12, 1414, 2022 and 4294967295. All 36 first peaks matched the
isolated carpet with the same field and piece variation.

Run `bun test tests/rapidRebound.test.ts tests/pieceProfiles.test.ts` for
the [regression sample][test] (seeds 0–15), pressure endpoints and bench
checks. To reproduce the earlier response, set `inflationEnergyShare` to 1
on both profiles while keeping the seed and body IDs fixed.

[manual]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38
[qa]: https://firstfrc.blob.core.windows.net/frc2022/FRC2022RapidReact-QandAExport.pdf#page=1
[cargo]: ../../../src/2022/cargo.ts
[world]: ../../../shared/physics/rigid/world.ts
[sampler]: ../../../shared/physics/rigid/variation.ts
[profiles]: ../specimens.md
[field]: ../../../src/2022/field.ts
[fieldVariation]: ../../../shared/physics/rigid/tolerances.ts
[simulation]: ../../../shared/game/season.ts
[test]: ../../../tests/rapidRebound.test.ts
