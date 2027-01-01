# Estimate flex in a rail or field support

Use [structural stock and sections](../../shared/materials/structure.ts) with [FlexFrame](frame.md). Pick the material for the load path and the geometry for the installed orientation. For a quick check, a 500 mm cantilever made from 2 × 1 × 1/16 in tube deflects **0.788 mm vertically** under a 100 N tip load. Turn the tube on its side and it deflects **2.364 mm**. Both calculations assume 6061-T6, a rigid clamp and no holes, self-weight or hardware.

Run this from the repository root.

```sh
bun - <<'TS'
import { frcTubes, rectangle, structuralMaterials } from './shared/materials/structure'

const material = structuralMaterials.aluminum6061
const upright = frcTubes['2x1x1/16']
const sideways = rectangle(0.0254, 0.0508, 0.0015875)
const length = 0.5 // m from clamp face to load
const force = 100 // N along local Y
for (const section of [upright, sideways]) {
  const tip = force * length ** 3 / (3 * material.young * section.iz)
  const root = force * length * section.y / section.iz
  const mass = material.density * section.area * length
  console.log((1000 * tip).toFixed(3), 'mm', (root / 1e6).toFixed(2), 'MPa', mass.toFixed(3), 'kg')
}
TS
```

The root bending stresses are **16.40 and 24.61 MPa**. Both pieces weigh 0.313 kg. For a separate 10 N·m end torque, either orientation twists about 0.00325 rad. These are elastic predictions. A real assembly can move much more if the bolts slip or the supporting plate bends.

## Measure the section

Local **+X runs along the beam**. All arguments are metres. Use the measured outside dimensions. Omit `wall` for solid stock. A wall must be positive and leave an opening. For a tube measured by diameters, use `wall = (OD - ID) / 2`.

| Stock | Section |
| --- | --- |
| Solid 55 mm tall, 6 mm thick intake cheek | `rectangle(0.055, 0.006)` |
| 50 mm tall, 26 mm wide closed box with 2 mm walls | `rectangle(0.050, 0.026, 0.002)` |
| 12.7 mm solid round shaft | `roundSection(0.0127)` |
| 1 in OD roller tube with 7/8 in bore | `frcTubes['round1x1/16']` or `roundSection(0.0254, 0.0015875)` |

- `area` is net material area in m². Multiply by density for kg/m. `y` and `z` are the positive outside fibre distances in m. `iy = ∫z² dA` and `iz = ∫y² dA` are centroidal second moments in m⁴. **A Y load bends about Z**, so use `iz` and `y`. A Z load uses `iy` and `z`.
- `torsion` is the Saint-Venant constant J in m⁴. Use `T L / (G J)` for end twist in radians and `abs(T) / torsionModulus` for nominal torsional shear stress in Pa. Both helpers supply `shape` and `torsionModulus` (m³). Round sections use `J = iy + iz` and `J / outerRadius`. That polar-moment formula overstates the twist stiffness of a rectangle.
- A solid rectangle uses 32 odd terms of the Saint-Venant series. The largest shear occurs halfway along a long face. See [USAF Stress Analysis Manual §1.5.2.1.2, table 1-14][usaf]. For a **thin, closed** rectangular tube, take mid-wall area A, mid-wall perimeter p and thickness t. The [EN 10210-2 §A.3 approximation][hollow] with square corners gives `J ≈ 4 A² t / p + p t³ / 3` and `torsionModulus ≈ J / (t + 2 A / p)`. The code caps J at the solid value. Subtracting two solid J values misses the shear flow around the cell. Thick walls, open slots, corner radii and local wall distortion need better section data.
- **Transverse shear is different.** A solid rectangular bar under transverse force V has peak beam shear `1.5 V / area`. Box walls carry substantial shear in their webs. Use the actual wall geometry and shear flow, or a measured effective shear area. The frame models bending and torsion and omits transverse shear deflection. Treat short, deep parts and broad, edge-supported sheets as separate checks.

### Select FRC stock

The `frcTubes` keys follow [WestCoast Products’ framing guide][wcp]. Inch sizes appear only in the names. Box keys give Y × Z × wall. Round keys give OD × wall. Multiply inches by exactly 0.0254 to enter other sizes. Supply the material separately.

| Family | Nominal outside sizes (in) | Wall (in) |
| --- | --- | --- |
| Square | 1 × 1, 1.5 × 1.5, 2 × 2 | 1/16, 1/8 |
| Rectangular | 2 × 1 | 1/16, 3/32, 1/8 |
| Round | 0.75, 1, 1.25 | 1/16 |

WCP identifies its punched boxes and 47 in round tubes as 6061-T6 and lists both 5052-H32 and 6061-T6 sheet. Verify temper separately for plain tube. **These sections represent unperforated stock.** [REV MAXTube 2×1][rev] lists 690 g for its 1/16 in Grid Pattern tube at 1,194 mm. The uniform plain section predicts 747 g at that length. Other MAXTube versions have different gauges on adjacent faces and nut grooves. Use the drawing and measured mass. Removing 8% of the mass need not remove 8% of each bending stiffness.

### How accurate is the box torsion estimate?

An independent [Saint-Venant warping calculation][warping] gives a check on J. Solve one quadrant of an ideal sharp-cornered box with bilinear square elements, zero warping on the symmetry axes and free inner and outer faces. Subtract four times the quadrant’s warping energy term `ωᵀKω` from the full polar moment. Halving the mesh spacing from 1/256 to 1/512 in changed each reference by about 0.01%. These are numerical checks on elastic stiffness. Neither the mesh nor the section formula predicts peak stresses around fasteners.

| Tube (in) | J at 1/256 in mesh (mm⁴) | J at 1/512 in mesh (mm⁴) | Helper J (mm⁴) | Difference from finer mesh |
| --- | ---: | ---: | ---: | ---: |
| 2 × 1 × 1/16 | 60,973 | 60,966 | 59,903 | −1.74% |
| 1 × 1 × 1/8 | 37,548 | 37,545 | 35,804 | −4.64% |

## Choose a material

The API takes `young` (E), `shear` (G), `yieldStress` and `ultimateStress` in **Pa**, plus `density` in **kg/m³**. The table uses GPa and MPa for readability. `surface` points to a [contact preset](../architecture/materials.md) for friction and local indentation. Contact stiffness in N/m and bulk elasticity in Pa describe different effects.

These are published typical values, nominal properties, specification limits and explicit estimates. **No assembled robot or field fixture was measured for these presets.** A tilde marks a derived or assumed value. Strength columns give the thresholds passed to the frame.

| ID | E (GPa) | G (GPa) | kg/m³ | Yield (MPa) | Failure (MPa) | Basis |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `polycarbonate` | 2.30 | ~0.839 | 1200 | 62.5 | 65 | [Palram PALSUN solid 3 mm, PDF p. 7][palram], D638 tensile yield and break |
| `aluminum6061` | 68.3 | ~25.68 | 2700 | 276 | 310 | [Kaiser soft alloy tube, pp. 12–13][k6061], T6 |
| `aluminum6063` | 69 | ~25.94 | 2700 | 215 | 240 | [Kaiser 6063 tube][k6063], T6 |
| `aluminum5052` | 70 | 25.9 | 2680 | 195 | 230 | [Kaiser 5052 tube][k5052], H32. [Density][teal] and [G][thomas] |
| `aluminum7075` | 71 | ~26.69 | 2800 | 503 | 572 | [Kaiser 7075 tube][k7075], T6 |
| `steel` | 210 | 81 | 7850 | 248 | 400 | [SSAB A36 plate][ssab] minima and [nominal steel properties][elastic] |
| `acrylic` | 3.38 | ~1.25 | 1190 | ~76 | 76 | [Plaskolite OPTIX extruded acrylic][optix], D638 |
| `hdpe` | 1.76 | ~0.607 | 955 | ~28.3 | ~31 | [King StarBoard][king], D638 |
| `uhmw` | 0.75 | ~0.257 | 930 | 19 | ~40 | [Mitsubishi Chemical TIVAR 1000 Virgin][tivar], ISO 527 and D638 |
| `acetal` | 3.00 | ~1.11 | 1410 | 66 | ~73 | [Mitsubishi Chemical Acetron GP POM-C][acetal], ISO 527 |
| `douglasFir` | 13.4 | ~0.858 | ~538 | ~49.9 | ~85 | [USDA Wood Handbook, tables 5–1 and 5–3a][wood], clear coast Douglas-fir |
| `plywood` | 7.45 | ~0.50 | ~530 | ~39.3 | ~41.37 | [USDA Wood Handbook, table 12–2][ply], Douglas-fir sheathing |

**Elasticity.** Estimated isotropic G uses `E / (2 (1 + ν))`. Assumed Poisson ratios are 0.33 for aluminum, 0.37 for polycarbonate, 0.35 for acrylic and acetal, 0.45 for HDPE and 0.46 for UHMW. A datasheet's ultimate shearing strength is a stress limit and cannot supply G. For PALSUN and 6061 use the published metric E where the printed customary conversion differs. PALSUN reports a separate flexural modulus of 2.35 GPa and flexural yield of 93 MPa. The preset uses tensile properties throughout.

**Metals.** The Kaiser rows are typical tube data. Applying those numbers to plate, other tempers or welds is an approximation. For 5052 the [Aluminum Association density table, PDF p. 28][teal] resolves an ambiguous unit in the Kaiser sheet. A36 uses the low end of SSAB’s 58–80 ksi tensile range and the 36 ksi yield minimum, converted and rounded. Check actual pipe, shaft and fastener grades separately.

**Plastics.** OPTIX supplies tensile strength only, so the model assumes brittle failure at that stress with no plastic interval. StarBoard reports yield above 4,100 psi. The model uses that lower edge. For HDPE and acetal, failure at roughly 1.1 times yield is a **simulation assumption** because these sheets give no separate break stress. TIVAR lists ISO tensile strength with yield strain and 5,800 psi ASTM tensile strength with break strain. Using the second as a failure estimate mixes methods. None of these thresholds captures strain rate, creep, temperature, scratches, repeated impacts or large plastic strains.

**Wood.** Use the grain along X for clear fir at 12% moisture. Density follows `0.48 × 1000 × 1.12`. Use the longitudinal–radial shear ratio 0.064, parallel crushing strength for onset and bending rupture for failure. For plywood, estimate density from specific gravity 0.53 and assume G = 0.5 GPa. The table’s proportional-limit heading says GPa, but its paired 5,700 psi gives **39.3 MPa**. Use that bending limit and modulus of rupture as proxies. Both woods need separate checks for grain direction, knots, wet stock, fastener pullout and delamination. The fir contact surface uses the catalog’s bare plywood approximation.

## Check the mounting

Load the real part incrementally within a known elastic range. Record force and displacement at the tip **and at the mount**, then unload. A moving clamp, backlash or a residual bend changes how to interpret the trace. With the same fixture at several spans, bending compliance scales as L³, rotation of a flexible clamp as L² and base translation adds a constant. For a rigid clamp, estimate `EI = F L³ / (3 δ)` from the linear slope. Compare the measured assembly against the [dynamic frame](frame.md) under the same load history.

First yield in simple Y bending would occur at `F = yieldStress × iz / (L y)`. This ignores bolt bearing, tear-out, stress concentrations, local buckling and load sharing. A collision also depends on relative speed, compliance on both sides, damping and the actual contact duration. The simulation thresholds indicate possible damage. They do not establish a safe load or predict the exact instant of fracture.

Run `bun test tests/structure.test.ts` for hand-derived sections, cantilevers, torsion, scaling and input checks.

[wcp]: https://docs.wcproducts.com/welcome/frc-build-system/systems-structure/framing-and-material
[rev]: https://www.revrobotics.com/MAXTube-2x1/
[palram]: https://palram.canto.global/direct/document/cmhgc7d7j95417m2gkoh9tu27r/YTEENSBCqsDxo5ryGSCVZ0oJ06w/original?content-type=application%2Fpdf&name=PALSUN+Technical+Guide+%28En%29.pdf#page=7
[k6061]: https://online.kaiseraluminum.com/depot/PublicProductInformation/Document/1011/Kaiser_Aluminum_Soft_Alloy_Tube.pdf#page=12
[k6063]: https://online.kaiseraluminum.com/depot/PublicProductInformation/Document/1066/Kaiser_Aluminum_6063_Tube_and_Pipe.pdf
[k5052]: https://online.kaiseraluminum.com/depot/PublicProductInformation/Document/1040/Kaiser_Aluminum_5052_Tube_and_Pipe.pdf
[k7075]: https://online.kaiseraluminum.com/depot/PublicProductInformation/Document/1042/Kaiser_Aluminum_7075_Tube_and_Pipe.pdf
[teal]: https://www.aluminum.org/sites/default/files/2026-01/Teal%20Sheets%20December%202025.pdf#page=28
[thomas]: https://www.thomasnet.com/articles/metals-metal-products/5052-aluminum/
[ssab]: https://www.ssab.com/en-us/brands-and-products/commercial-steel/structural-steel/astm-a36
[elastic]: https://eurocodeapplied.com/design/en1993/steel-design-properties
[optix]: https://plaskolite.com/docs/default-source/pds/PDS204_OPX_Clear.pdf
[king]: https://www.kingplastic.com/wp-content/uploads/2014/05/King-StarBoard-Physical-Properties.pdf
[tivar]: https://www.mcam.com/mam/54452/PE-TIVAR%E2%84%A2%201000%20Virgin%20UHMW-PE_en_US.pdf
[acetal]: https://www.mcam.com/mam/63654/GEP-Ertacetal%E2%84%A2%20C%20POM-C_en_US.pdf
[wood]: https://research.fs.usda.gov/download/treesearch/62244.pdf#page=7
[ply]: https://research.fs.usda.gov/download/treesearch/62260.pdf#page=4
[usaf]: https://engineeringlibrary.org/reference/beam-torsion-air-force-stress-manual
[hollow]: https://eurocodeapplied.com/design/en1993/rhs-design-properties
[warping]: https://sectionproperties.readthedocs.io/en/stable/user_guide/theory.html#torsion-constant
