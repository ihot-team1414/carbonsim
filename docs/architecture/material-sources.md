# FRC game pieces and contact surfaces

**Only 2022 Cargo is an oversized tennis ball.** It has polyester felt over a rubber bladder. A [Type 2 court ball][tennis] measures just 65.4–68.6 mm and 56.0–59.4 g (ITF Appendix I, table 1, p. 32). The 2019 and 2025 balls have exposed rubber. The 2026 ball is smooth-skinned foam.

## Piece dimensions and mass

Values come from [FIRST manuals and drawings][archive] unless labelled. Page numbers count from the start of each PDF. Divide **mm** and **g** by 1,000 for the [physics engine](physics.md). Single values are nominal. Conversions use the original inches, pounds and ounces where given.

| Piece and manual | Dimensions (mm) | Mass (g) | Construction and variation |
| --- | --- | --- | --- |
| [2018 Power Cube §3.8 p. 33][m18] | 330.2 × 330.2 × **279.4** | ≈1,474 assembled | Yellow 600-denier nylon over an [HDPE crate][crate]. The logo face spans the open side. |
| [2019 Hatch Panel §4.9.2 p. 34][hatch] | OD 482.6, bore 152.4, thickness 4.76. [Wrapped rim ≈489 OD × 11.2 thick][d19] (GE-19150/151/153 pp. 172–174) | **Estimate** ≈1,000 assembled. Bare ring ≈941 by volume × [1.20 g/cm³][pc] | Clear printed polycarbonate. White 3M SJ3571 loop wraps the edge and outer ≈25 mm of each face. |
| [2019 Cargo §4.9.1 p. 33][m19] | Ø330.2 ± 12.7 [GE-19187 p. 208][d19ball] | **Estimate** ≈410 [team weigh-in][weigh19] | Orange [textured rubber][cargo19] playground ball. [Inflate by diameter, no specified pressure][qa19]. Uneven walls can cause irregular roll and rebound. |
| [2022 Cargo §5.7 p. 38][m22] | Ø241.3 at **3.5 ± 0.5 psi** | 269.3 (9½ oz) | Red or blue [felt and rubber][cargo22]. Pilling, shedding and wall thickness vary. [GE-22497/498 pp. 228–229][d22] show Ø9.44″. Use the manual's nominal Ø9.5″. |
| [2023 Cone §5.8.1 p. 36][m23] | Height 325.4, square base 212.7 ± 3.2, feet ≈6.4 | ≈652 (1 lb 7 oz) | Yellow rubber. Preserve the ribs, tapered cavity and open tip for post clearance. [GE-23700 p. 352, season drawing PDF in ZIP][d23]. |
| [2023 Cube §5.8.2 p. 37][cube] | 241.3 ± 6.35 face to face | ≈71 | Inflatable purple PVC fabric, sized with a [weighted jig][charged]. Rounded corners, uneven sides and tape repairs are normal. |
| [2024 Note §5.7 p. 34][m24] | OD 355.6, ID 254, section Ø50.8 | 235.3 ± 5.7 (8.3 ± 0.2 oz) | Orange [coated foam][note] torus. High Note adds three evenly spaced white tape wraps. [Minor abrasions remain playable][wear24]. |
| [2025 Coral §5.7.1 p. 33][m25] | OD 114.3, ID 101.6, length 301.625 ± 3.175 [GE-25500 rev A][d25] | 499–816 (1.1–1.8 lb) | Schedule 40 cellular-core PVC tube. Open ends, potentially rough cut rims, variable colour and markings. |
| [2025 Algae §5.7.2 pp. 34–35][algae25] | Ø412.75 ± 6.35. [GE-25501 rev A][d25ball] supersedes the [vendor size][algae]. | **Sample** 1,012 [one ball][weigh25] | Baden rubber playground ball. [Event stock had straight crosshatching][molds]. Wall thickness, roundness and balance vary. |
| [2026 Fuel §5.10.1 pp. 32–33][m26] | Ø**150 ± 5** [GE-26900 p. 189][d26] | 203–227 (0.448–0.500 lb) | Yellow [dense polyurethane foam][fuel] with smooth skin. Shipping dents are cosmetic. |

### Earlier balls

| Manual | Ball and useful limits |
| --- | --- |
| [2010 §6.3.1 p. 80][m10] | DTI HS300 size 5 soccer ball. Ø218–226 from 27–28 in circumference, 397–454 g, ≈9 psi. |
| [2012 §2.2.11 p. 23][m12] | Size 4 Gopher foam basketball. Ø202 from 25 in circumference, ≈318 g. |
| [2014 §2.2.9 p. 16][m14] | Sportogo exercise ball, Ø≈610 with a six-panel 400-denier nylon cover. [Two inflated samples][weigh14] weighed 1,234 and 1,243 g. |
| [2016 §2.3 p. 26][m16] | Boulder, Ø254 grey coated Gopher foam. [Teams measured][weigh16] 281–300 g for grey samples and 326–388 g for six coloured substitutes (posts 3, 10, 11, 13). |
| [2017 §3.12.1 p. 37][m17] | Fuel, Ø127 [hollow perforated polyethylene][fuel17]. Use FIRST's 73.7 g (2.6 oz). The vendor lists 0.156 lb. |
| [2020 §3.6 p. 33][m20] and [2021 §3.6 p. 34][m21] | Power Cell, Ø177.8 yellow Medium Bounce Dino-Skin foam. **Estimate** ≈142 g from [AndyMark's substitute][power]. |

## Measurements worth reproducing

- **Cargo on carpet.** [FIRST 2022 §5.7][m22] reports a typical first rebound of **635–762 mm from a 914.4 mm drop**, measured to the ball's underside. Release the centre at 1.03505 m above carpet, at rest. Check the first apex at 0.75565–0.88265 m. Ignoring drag, `√(rebound/drop)` gives effective normal restitution 0.833–0.913. Validate the complete ball–carpet pair including damping.
- **Algae inflation.** With the valve up, two opposite seam points must touch the top edge of the [16.25 in gauge][jig]. [FIRST tested][molds] both crosshatch and clamshell balls for bounce, compression and Reef seating. The report gives no rebound height.
- **Fuel variation.** [FIRST and AndyMark pp. 3–9][qc] targeted 215 g. A 210-ball warehouse sample averaged 216.4 g. All 20 balls retested for ageing stiffened by at least 10%, with 2.7 g mean mass loss. Figure 7 spans roughly 15–22.5 around 20 without spring-rate units. Use relative variation only. The five-ball endurance test showed earlier abrasion on harder samples. The report provides no carpet rebound target. [Team 5987][drag] estimated drag coefficient 0.63 from a 5 m drop. Check it against filmed shots.
- **Week Zero scoring.** The counter processed [93% of observed Notes][counter24] within 3 s. [Marked Fuel][counter26] averaged 1.32 s from funnel entry to count, all under 3 s. These times include the scoring machinery.

## Field and robot surfaces

[2018 §3.2 p. 17][rug18] specifies grey Shaw Neyland II 20 Ground Pepper. [2019 §4.1 p. 15][rug19], [2022 §5.1 p. 20][rug22] and [2026 §5.2 p. 19][rug26] specify low-pile Neyland II 20 Medallion. Model gaffer tape seams and repairs separately. [Profusion 20 practice carpet][carpet] had different tape adhesion. Guardrails use clear polycarbonate between aluminium extrusions.

| Season | Contact surfaces |
| --- | --- |
| 2018 | [Basket floors][d18] use black ¼ in orange-peel HDPE, textured side up (GE-18021, pp. 44, 178). |
| 2019 | [Textured HDPE HAB decks][deck19]. Check Hatch rim overlap with the two [SJ3572 hook strips][hook] at each opening (GE-19126/165 pp. 143, 188). [Cargo Ship nets][net19] vary. |
| 2022 | [Clear polycarbonate upper hub panels][upper] (GE-22419 p. 190), [plastic chain below the lower rim][lower]. |
| 2023 | [Polycarbonate station ramps and Cube shelves, aluminium Cone posts][field23] (pp. 23, 26). |
| 2024 | [Subwoofer][sub24] has black and alliance-coloured HDPE faces and vinyl-coated polycarbonate centre panels. |
| 2025 | [Reef][reef] uses 1¼ in Schedule 40 steel pipes. |
| 2026 | [Hub][d26funnel] has clear polycarbonate funnel sides and white textured HDPE ramps (pp. 133, 136–137). [15° Bumps][bump] use alliance-coloured orange-peel HDPE. |

**Bumpers.** [2022 R408 pp. 79–81][r408] specified stacked 2½ in noodles on wood. [2026 R402 pp. 86–87][r402] requires cloth over supported padding at least 57.15 mm deep and 114.3 mm tall. Options include closed-cell PE (24–48 kg/m³) and EVA (32–96 kg/m³). [FIRST's guide pp. 11–15][bumper] distinguishes slick twill and sailcloth from higher-friction heavy nylon. [Layered XLPE][xlpe] is one vendor construction.

**Wheels.** [AndyMark rollers][wheel] use TPU over polycarbonate, green 35A, orange 40A, blue 50A and black 60A. In [free-spin tests pp. 2–4][expansion], 4 in wheels reached 4.2 in at 2,900 rpm (green) or 5,000 rpm (black). Measure loaded radius separately. [Nitrile rough-top tread][tread] is a drive surface. Hardness alone cannot determine traction or spring rate.

## Estimating missing interactions

These are modelling assumptions and proposed tests. Keep size, balance and wear consistent per piece throughout a replay. Test endpoints before assuming a distribution.

- Approximate hollow balls with `I = 2mr²/3`, uniform foam with `2mr²/5`, and Coral about its long axis with `m(ro² + ri²)/2`. Resolve slip from the tangential component of relative contact velocity, using `v + ω × r` for each body. Rolling can coexist with spin about the normal.
- Film marked pieces. Compare first bounce, slide-to-roll transition, spin decay, drift and stopping distance. For roughly constant rolling deceleration, `a ≈ v₀²/(2d)`. Pull a non-rolling sample at steady speed to estimate sliding friction. Test face, edge and end impacts separately. Measure Hatch peel and shear forces at different tape overlaps.
- Measure loading and unloading force at the actual contact width and speed. Vary wheel gaps and rpm. Fit drag to low-spin flights, then lift to matched opposite spins. Keep unmeasured coefficients labelled as estimates.

[tennis]: https://www.usta.com/content/dam/usta/2026-pdfs/2026-friend-at-court.pdf#page=32
[archive]: https://www.firstinspires.org/resources/library/frc/archived-games
[m18]: https://firstfrc.blob.core.windows.net/frc2018/Manual/2018FRCGameSeasonManual.pdf#page=33
[crate]: https://andymark.com/products/farm-plast-white-13-in-x-13-in-x-11-in-milk-crate
[hatch]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=34
[d19]: https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/FieldDrawings-DESTINATIONDEEPSPACEspecific.pdf#page=172
[pc]: https://palram.canto.global/direct/document/cmhgc7d7j95417m2gkoh9tu27r/YTEENSBCqsDxo5ryGSCVZ0oJ06w/original?content-type=application%2Fpdf&name=PALSUN+Technical+Guide+%28En%29.pdf#page=7
[m19]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=33
[d19ball]: https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/FieldDrawings-DESTINATIONDEEPSPACEspecific.pdf#page=208
[weigh19]: https://www.chiefdelphi.com/t/game-piece-cargo-weight/342300/2
[cargo19]: https://andymark.com/products/13-in-playground-kickball
[qa19]: https://firstfrc.blob.core.windows.net/frc2019/2019_QA_Full_Archive.pdf#page=1
[m22]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38
[cargo22]: https://andymark.com/products/cargo-for-rapid-react
[d22]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=228
[m23]: https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=36
[d23]: https://firstfrc.blob.core.windows.net/frc2023/FieldAssets/2023FieldDrawings.zip
[cube]: https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=37
[charged]: https://andymark.com/products/charged-up-game-pieces
[m24]: https://firstfrc.blob.core.windows.net/frc2024/Manual/2024GameManual.pdf#page=34
[note]: https://andymark.com/products/crescendo-note
[wear24]: https://firstfrc.blob.core.windows.net/frc2024/Manual/NOTEUsabilityGuide.pdf
[m25]: https://firstfrc.blob.core.windows.net/frc2025/Manual/2025GameManual.pdf#page=33
[d25]: https://firstfrc.blob.core.windows.net/frc2025/FieldAssets/ScoringElements.pdf
[algae25]: https://firstfrc.blob.core.windows.net/frc2025/Manual/2025GameManual.pdf#page=34
[d25ball]: https://firstfrc.blob.core.windows.net/frc2025/FieldAssets/ScoringElements.pdf#page=2
[algae]: https://andymark.com/products/reefscape-game-pieces
[weigh25]: https://www.chiefdelphi.com/t/all-the-reefscape-resources/478289/20
[molds]: https://www.firstinspires.org/community-blog/algae-what-happened
[m26]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32
[d26]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=189
[fuel]: https://andymark.com/products/official-rebuilt-fuel
[m10]: https://firstfrc.blob.core.windows.net/frcarchive/2010-game-manual.pdf#page=80
[m12]: https://firstfrc.blob.core.windows.net/frcarchive/2012/2012-game-manual.pdf#page=23
[m14]: https://firstfrc.blob.core.windows.net/frcarchive/2014/2014-game-manual.pdf#page=16
[weigh14]: https://www.chiefdelphi.com/t/2014-ball-weight/132895/2
[m16]: https://firstfrc.blob.core.windows.net/frc2016manuals/GameManual/FRC-2016-game-manual.pdf#page=26
[weigh16]: https://www.chiefdelphi.com/t/2016-boulder-weight-issue/147506/3
[m17]: https://firstfrc.blob.core.windows.net/frc2017/Manual/2017FRCGameSeasonManual.pdf#page=37
[fuel17]: https://andymark.com/am-3376
[m20]: https://firstfrc.blob.core.windows.net/frc2020/Manual/2020FRCGameSeasonManual.pdf#page=33
[m21]: https://firstfrc.blob.core.windows.net/frc2021/Manual/2021FRCGameManual.pdf#page=34
[power]: https://andymark.com/products/7-in-diameter-foam-ball
[jig]: https://firstfrc.blob.core.windows.net/frc2025/FieldAssets/2025FieldDrawings-AlgaeInflationJig.pdf
[qc]: https://www.firstinspires.org/hubfs/blog/frc/2026-scoring-element-whitepaper-am.pdf#page=3
[drag]: https://www.chiefdelphi.com/t/a-model-based-approach-to-shooting-on-the-move-team-5987-galaxia/518256
[counter24]: https://firstfrc.blob.core.windows.net/frc2024/Manual/NOTECounterAssessment.pdf
[counter26]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-fuel-counter-assessment.pdf
[rug18]: https://firstfrc.blob.core.windows.net/frc2018/Manual/2018FRCGameSeasonManual.pdf#page=17
[rug19]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=15
[rug22]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=20
[rug26]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=19
[carpet]: https://www.firstinspires.org/community-blog/2023-carpet-at-2024-events
[d18]: https://firstfrc.blob.core.windows.net/frc2018/Drawings/FieldDrawings-FIRSTPOWERUPspecific.pdf#page=44
[deck19]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=27
[hook]: https://firstfrc.blob.core.windows.net/frc2019/DrawingPackages/FieldDrawings-DESTINATIONDEEPSPACEspecific.pdf#page=143
[net19]: https://firstfrc.blob.core.windows.net/frc2019/Manual/2019FRCGameSeasonManual.pdf#page=25
[upper]: https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=190
[lower]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=26
[field23]: https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=23
[sub24]: https://firstfrc.blob.core.windows.net/frc2024/Manual/2024GameManual.pdf#page=32
[reef]: https://firstfrc.blob.core.windows.net/frc2025/Manual/2025GameManual.pdf#page=24
[d26funnel]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=133
[bump]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=25
[r408]: https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=79
[r402]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=86
[bumper]: https://www.firstinspires.org/hubfs/web/program/frc/resources/bumper-guide.pdf#page=11
[xlpe]: https://andymark.com/products/solid-foam-bumper-extrusion
[wheel]: https://andymark.com/products/compliant-wheels
[expansion]: https://documents.andymark.com/0aeae4bf636c1a993b0a29e49cb12afd34eb8fdc9a30a6d767131fac22c55d06/am-3563_green%204%20inch%20Compliant%20Wheel%20Expansion.pdf#page=2
[tread]: https://andymark.com/products/blue-nitrile-roughtop-tread-1-5-in-wide-10-ft-long
