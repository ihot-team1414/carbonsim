# Game piece variation

Use measured pieces for typical trials and published limits for clearance tests.
Keep a piece’s properties fixed across contacts. A range alone gives no probability
distribution. For [2025 Algae](2025.md), keep the two molds separate.

## Published dimensions and mass

Single numbers are nominal. Dimensions are in mm and masses in g. Divide by
1,000 for metres and kilograms. Page numbers count from the start of each PDF.

| Piece | Construction and dimensions | Mass |
| --- | --- | --- |
| [2018 Power Cube §3.8][18] | HDPE crate, 600-denier nylon cover, 330.2 × 330.2 × 279.4 | ≈1,474 assembled |
| [2019 Cargo §4.9.1][19] | Rubber playground ball, Ø330.2 ± 12.7 (**317.5–342.9**) | [414.0 on one scale][19scale], [418 catalog weight][19am] |
| [2019 Hatch Panel §4.9.2][19h] | Polycarbonate Ø482.6, bore 152.4, sheet 4.76. [GE-19150/151/153][19d] show the SJ3571 loop-wrapped rim at ≈488.95 OD × 11.18 thick | Bare ring ≈941 from volume × [1,200 kg/m³][pc]. Assembled mass unverified ([Q84][19q84]) |
| [2022 Cargo §5.7][22] | [Polyester felt over rubber bladder][22am], Ø241.3. [GE-22497/498][22d] show 9.44 in as a reference dimension | 269.3 |
| [2023 Cone §5.8.1][23] | Rubber, 325.44 high with 6.35 mm tall feet. **209.55–215.90** applies to the square base only | ≈652 |
| [2023 Cube §5.8.2][23c] | PVC fabric, **234.95–247.65** face to face. Sides may differ, corners round, tape patches allowed | 70.9 |
| [2024 Note §5.7][24] | [Coated foam][24am], OD 355.6, ID 254, section Ø50.8. [GE-24500][24d] gives a general drawing tolerance of ±12.7 mm for OD and section. ID is a reference | **229.63–240.97** (8.3 ± 0.2 oz) |
| [2026 Fuel §5.10.1][26] | [AndyMark am-5801][26am], dense polyurethane foam with smooth skin. [GE-26900][26d] specifies Ø5.906 ± 0.197 in (≈**145–155** mm) | **203.21–226.80** (0.448–0.500 lb) |

## Weighing and inflation

- **2018.** [AndyMark][18am] weighed six crates and ten covers from each of two
  stock sources. Crates ran 1,329–1,352 g, covers 127–141 g. Combined extremes
  give **1,456–1,492 g** (3.21–3.29 lb). FIRST gives only an approximate mass.
- **2019.** [Q1][19q] specifies diameter with no PSI target. [Q180][19q180]
  warns that balls can drift between checks. [One team][19psi] measured ≈13.8 kPa
  gauge at 330 mm. Uneven wall thickness also affects roll and bounce.
- **2022.** FIRST checks **3.5 ± 0.5 psi** (20.68–27.58 kPa gauge) each morning,
  at lunch and for suspected outliers. [Q6][22q] recommends a gauge with a
  15–20 psi full scale or lower. [One ball][22size] measured 233.68–238.76 mm
  under a height gauge. [Another][22size2] measured ≈241.3 mm at 3.5 psi.
  [Team 4481][22test] saw little shot difference at 3, 3.5 and 4 psi with
  40 mm compression ([3.5 psi run][22video]).
  Pressure alone cannot predict diameter or launch speed.
- **2023.** [GE-23702 sheet 2, p. 355][23d] targets a **567 g** jig (20 oz,
  ≈5.56 N). The Cube must [lift the jig off the floor without touching both
  sides at once][23am]. See [FIRST’s demonstration][23video]. Treat the lower
  limit as a loaded check. FIRST gives no PSI target.

## 2024 Note measurements

[Team 4481][24team] recorded [33 Notes][24data] at **230–242 g**, mean 236.15 g.
The 242 g reading exceeds the manual’s range even allowing for rounding to the nearest gram.
Two OD readings per Note span 340–365 mm. Their **per-piece means span
351–357.5 mm**, mean 354.03 mm. Note 17 alone reads 340 and 363 mm. Use paired
means for circular models and preserve both readings when testing ovality.
Only Notes 1–15 have section readings, 49–52 mm horizontal and 48.5–51 mm vertical.

[Two fresh Notes][24load] of equal mass (8.3 oz) stood 42.06 and 43.38 mm high
under a weighted board. The load per ring is uncertain. [Team 4795][24test]
compared [25.4][24slow] and [28.58 mm][24slow2] shooter gaps in slow motion.
The wider gap gave similar performance with less motor strain. [FIRST][24wear]
kept minor abrasions in play.

## 2026 Fuel measurements and video

- **Size and mass.** [Team 4481’s table][26team] has 93 complete rows (9 kit,
  84 preorder, row 3 missing). Mass was **206–223 g**, mean 214.56 g, sample
  SD 3.53 g. Averaging the two circumferences per ball and dividing by π gives
  **149.76–150.88 mm**, mean 150.22 mm, sample SD 0.24 mm. These are equivalent
  diameters. Most balls came from just two batches.
- **Compression.** [Team 1540][26press] used an arbor press and digital scale
  on about 50 balls. At **12.7 mm total shortening**, force ranged from
  **39.1 to 69.8 N** (8.8–15.7 lbf) while mass stayed within 213–218 g.
  Dividing force by displacement gives 3.08–5.50 kN/m across the whole ball.
  For a sensitivity test, vary force at this shortening by **0.72–1.28×** the
  54.5 N midpoint. The team reported similar shots at both extremes. Calibrate
  [wheel contact](../calibration.md) separately. [FIRST Q118][26q] gives no
  published compression limit.
- **Age and wear.** [FIRST and AndyMark, pp. 3–9][26qc] targeted 215 g and
  measured 216.4 g on average across 210 warehouse balls. All 20 balls retested
  after storage stiffened by at least 10%, with 2.7 g mean mass loss.
  Figures 7 and 10 lack spring-rate units. In a separate five-ball endurance
  test, heavier abrasion appeared by cycle 375 on the stiffer balls and 500 on
  the softer ones. [Team 3132][26split] found voids in 8 of 30 balls in one
  box and [compared kit and preorder stock][26compare] on the same mechanisms.
- **Video checks.** [Team 1701’s shooter][26rig] shows Fuel between rollers
  at frame 7 (0.47 s), emerging at 8 (0.53 s) and clear at 9 (0.60 s) in the
  [silent GIF][26gif], counting from zero. Occlusion prevents a reliable dent
  measurement. [Team 9280][26intake] tested 12.7, 19.05 and 25.4 mm interference
  and preferred 19.05 mm in its intake ([test 1][26vid1], [test 2][26vid2]).
  Ball, wheels and frame share that displacement. For repeated shots, see the
  [feed timing observations](2026-feed.md).

## Rebound checks

| Ball and surface | Drop | First rebound | Effective restitution |
| --- | --- | --- | --- |
| [2022 Cargo, field carpet][22], typical, heights to underside | 0.9144 m | 0.635–0.762 m | 0.833–0.913 |
| [ITF Type 2 tennis ball][itf], [rigid surface][method] | 2.54 m | 1.35–1.47 m | 0.729–0.761 |

These estimates use `√(rebound/drop)` and neglect drag. Neither test sets a
Fuel rebound target. [Team 5987’s filmed 5 m Fuel drop][26drag] estimated
air drag coefficient 0.63 from time to first impact.

**Court ball reference.** [ITF Appendix I, table 1][itf] specifies a fabric
cover with stitchless seams, Ø65.4–68.6 mm and 56.0–59.4 g for Type 2. Only
the pressureless variant has a 7 kPa ceiling. A typical ball has [felt over
a hollow rubber core][method]. It passes the larger sizing ring under its own
weight and stays on the smaller one.

[Compression testing][test] measures **5.6–7.4 mm** on loading to about 80 N.
Compress to 25.4 mm, then unload to the same force for the **8.0–10.8 mm**
return reading. Average three perpendicular axes, with at most 0.8 mm spread
per reading type. [ITF durability limits][itf] allow changes of 0.4 g in mass,
40 mm in rebound and 0.8/1.0 mm in forward/return deformation.

[18]: https://firstfrc.blob.core.windows.net/frc2018/Manual/2018FRCGameSeasonManual.pdf#page=33
[18am]: https://www.chiefdelphi.com/t/inconsistent-cube-weight/161779/8
[19]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=33
[19h]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=34
[19d]: https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/FieldDrawings-DESTINATIONDEEPSPACEspecific.pdf#page=172
[19scale]: https://www.chiefdelphi.com/t/what-is-the-actual-size-of-the-cargo/336506/17
[19am]: https://andymark.com/products/13-in-playground-kickball.js
[19q]: https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=1
[19q84]: https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=20
[19q180]: https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=43
[19psi]: https://www.chiefdelphi.com/t/popped-cargo-inflation-psi-and-failures/339976/6
[pc]: https://palram.canto.global/direct/document/cmhgc7d7j95417m2gkoh9tu27r/YTEENSBCqsDxo5ryGSCVZ0oJ06w/original?content-type=application%2Fpdf&name=PALSUN+Technical+Guide+%28En%29.pdf#page=7
[22]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38
[22am]: https://andymark.com/products/cargo-for-rapid-react
[22d]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=228
[22q]: https://firstfrc.blob.core.windows.net/frc2022/FRC2022RapidReact-QandAExport.pdf#page=1
[22size]: https://www.chiefdelphi.com/t/cargo-actual-diameter-at-pressure/402473/16
[22size2]: https://www.chiefdelphi.com/t/cargo-actual-diameter-at-pressure/402473/15
[22test]: https://www.chiefdelphi.com/t/frc-4481-team-rembrandts-2022-build-thread/398855/75
[22video]: https://www.youtube.com/watch?v=Rp1LLYoVMYE
[23]: https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=36
[23c]: https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=37
[23d]: https://firstfrc.blob.core.windows.net/frc2023/FieldAssets/2023FieldDrawings.zip
[23am]: https://andymark.com/products/charged-up-game-pieces
[23video]: https://www.youtube.com/watch?v=55_o88WUCS8
[24]: https://firstfrc.blob.core.windows.net/frc2024/Manual/2024GameManual.pdf#page=34
[24am]: https://andymark.com/products/crescendo-note
[24d]: https://documents.andymark.com/1e2eecf482771b80c0a9de80fa0470a2594a6834489324418af36ce4dba8a1bc/am-4999%20CRESCENDO%E2%84%A0%20Note%20am-4999.pdf
[24wear]: https://firstfrc.blob.core.windows.net/frc2024/Manual/NOTEUsabilityGuide.pdf
[24team]: https://www.chiefdelphi.com/t/frc-4481-team-rembrandts-2024-build-thread-open-alliance/441907/90
[24data]: https://docs.google.com/spreadsheets/d/1z6wLGGSQamPMkEDLkiO5ho20sJn0fc1uPpyV0BK8DU8/edit?usp=sharing
[24load]: https://www.chiefdelphi.com/t/new-batch-of-notes-different-than-the-first-batch/453780/39
[24test]: https://www.chiefdelphi.com/t/4795-eastbots-2024-build-thread/446947/12
[24slow]: https://www.youtube.com/watch?v=Ga4cKn1PNOA
[24slow2]: https://www.youtube.com/watch?v=uq7fluZodMw
[26]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32
[26am]: https://andymark.com/products/official-rebuilt-fuel
[26d]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=189
[26q]: https://firstfrc.blob.core.windows.net/frc2026/FRC2026REBUILT-QandAExport.pdf#page=30
[26qc]: https://www.firstinspires.org/hubfs/blog/frc/2026-scoring-element-whitepaper-am.pdf#page=3
[26team]: https://www.chiefdelphi.com/t/frc-4481-team-rembrandts-2026-build-thread-open-alliance/507296/70
[26press]: https://www.chiefdelphi.com/t/team-1540-flaming-chickens-2026-build-thread/508155/44
[26split]: https://www.chiefdelphi.com/t/fuel-variance-testing/512552
[26compare]: https://www.youtube.com/watch?v=XyMzn788s4U
[26rig]: https://www.chiefdelphi.com/t/frc-1701-robocubs-2026-build-thread-open-alliance/511402/3
[26gif]: https://www.chiefdelphi.com/uploads/default/original/4X/6/4/f/64f3dc39160f68ffb9edee6afc30c521e13d4c88.gif
[26intake]: https://www.chiefdelphi.com/t/high-altitude-9280-build-thread-2026-open-alliance/509708/6
[26vid1]: https://www.youtube.com/watch?v=Q6cr1ycMk4s
[26vid2]: https://www.youtube.com/watch?v=1TqmLKdMrKY
[26drag]: https://www.chiefdelphi.com/t/a-model-based-approach-to-shooting-on-the-move-team-5987-galaxia/518256
[itf]: https://www.usta.com/content/dam/usta/2026-pdfs/2026-friend-at-court.pdf#page=32
[method]: https://etheses.whiterose.ac.uk/id/eprint/12877/1/560470.pdf#page=15
[test]: https://twu.tennis-warehouse.com/learning_center/balltesting.php
