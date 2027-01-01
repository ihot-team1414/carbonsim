# Calibrate a new piece and intake wheel

Weigh the piece, measure its unloaded dimensions and identify the surfaces that touch it.
Use one CSV per construction, inflation, wear condition and wheel type. Keep the piece IDs,
pressure, temperature, tread width, camera scale, load cell calibration and raw video alongside
the sheet. Save the exact command with the results. Separate new and worn pieces so you can
test both ends of the range in a design.

## Try a run

The [example CSV](../../tools/kickoff/examples/calibration.csv) contains **synthetic** readings
for a 215 g ball of radius 75 mm. Its numbers only demonstrate the workflow. Run from the repo root.

```sh
bun tools/kickoff/calibrate.ts tools/kickoff/examples/calibration.csv --mass 0.215 --radius 0.075
mkdir -p output
bun tools/kickoff/calibrate.ts tools/kickoff/examples/calibration.csv --mass 0.215 --radius 0.075 --json > output/calibration.json
```

The example fits roughly 0.48 restitution, 0.70 friction, 5,500 N/m skin stiffness, a 29 mm
firming depth, 1,800 N/m per wheel and 0.0067 kg/m drag. The held-out granite rebound is
about 0.376 m against a synthetic 0.378 m. Your actual discrepancies will depend on the
specimen, rig, measurement errors and limits of the contact model.

## Record independent trials

Use this exact header and order. Use decimal points and SI units. Leave unused cells empty,
including trailing cells. A row contains exactly two positive numerical readings.

```csv
source,id,split,test,surface,height_m,rebound_m,time_s,speed_m_s,distance_m,depth_m,force_N
```

- Use `measured` for real readings or `synthetic` for experiments entirely in software. The CLI
  preserves the declared source and rejects mixed files. Start real data with a fresh header.
- Give each run a unique `id` using letters, digits, dots, underscores or hyphens. Keep every
  replicate as its own row. More repeats give that condition more weight in the fit.
- Choose the `split` before fitting. For each test present, supply at least two `fit` rows
  (three for skin) and one `holdout`. Prefer three or more repeats at each setting and reserve
  an entire setting or another specimen for validation. Keep every reading from one physical
  release in the same split. Omit entire test types you cannot measure.
- Only `drop` and `slide` need a `surface`. Use the exact [catalog key](../architecture/materials.md)
  for the plate, such as `carpet`, `polycarbonate` or `granite`. The default carpet is neutral.
  Season-specific overrides require a separate check in that field.

| Test | Input | Observed | Property fitted |
| --- | --- | --- | --- |
| `flight` | `height_m` fallen from rest | `time_s` elapsed before contact | `drag` in N s²/m², equivalent to kg/m |
| `drop` | `height_m` bottom clearance, at most 3 m | `rebound_m` first peak bottom clearance | `material.restitution` against reference carpet |
| `slide` | `speed_m_s` at the start mark | `distance_m` from that mark until stopped | `material.friction` against reference carpet |
| `skin` | `depth_m` under one rigid indenter | `force_N` on that indenter | `skin.stiffness` in N/m and `skin.firm` in m |
| `wheel` | `depth_m` radial deflection of one wheel | `force_N` on that wheel | `wheel.stiffness` in N/m |

### Time free fall before fitting rebounds

Set the camera perpendicular to a vertical ruler in the plane of motion. Release without
push or spin. Time from release to crossing a measured line above the floor. Use the same
point on the piece in both frames. Supply `--mass` in kg. For `k = drag / mass`, the
[quadratic drag model](../architecture/ball-flight.md) predicts a fall distance
`log(cosh(t √(g k))) / k`. The fit minimizes squared timing errors. Times at or below the
vacuum limit `√(2h/g)` cannot identify positive drag. Compare the excess time with the
uncertainty in both frame selection and height. At 240 fps a frame lasts about 4.17 ms.
Use a longer safely contained fall or faster camera if the delay is too small to resolve.

For a sphere, also supply `--radius` in metres. Film from the side against a level, rigidly
supported plate. Measure both clearances from the plate to the **bottom** of the ball.
The [fitter](../../shared/trial/calibrate.ts) varies restitution in the actual
[240 Hz drop trial](../../shared/trial/drop.ts) with gravity, drag and the catalog plate
applied. It minimizes squared errors in first rebound height. A rebound alone cannot
separate air losses from contact losses. If you already know the drag, omit flight rows
and pass `--drag` in kg/m. Passing `--drag 0` explicitly assumes negligible air resistance.

Zero or unresolved rebounds, rebounds reaching or exceeding release height and fit readings
outside the solver's achievable range need investigation. Check units, pressure, spin, plate
identity and drag. The fitted restitution must keep the product with **every** catalog
plate at or below one. Plate multipliers are estimates. A poor holdout on another plate
can reveal a bad multiplier even when the carpet data agree.

### Slide a flat sample

Fix the cover material to a stable, low sled and let it slide freely on a level plate.
Measure speed at a marked line after release and distance from there to rest. Keep air
resistance small, avoid tipping or rolling, and repeat in both directions to detect a slope.
The fit uses `distance = speed² / (2 g μ surface.friction)` with `g = 9.80665 m/s²`.
A rolling ball's stopping distance also depends on inertia, air drag and rolling resistance.
Keep it out of this test.

### Measure the two springs separately

Tare the load cell and zero depth at first contact. Advance slowly, wait for the reading
to settle and take the loading branch each time. Correct for frame flex. If the instrument
reports kilograms of equivalent weight, multiply by 9.80665 for newtons.

1. Use a rigid indenter matching the intended tread width and profile. Measure one local
   dent against a rigid backing. For two symmetric dents, halve total displacement and use
   the transmitted force once. Include shallow and deeper points around the working gap.
   The fit uses `F = k d (1 + (d / firm)²)`. It rejects indistinguishable depths and
   requires the linear and cubic terms to exceed their respective standard errors under
   equal force noise. If stiffening is unresolved, keep the preset or measure a wider range.
2. Press one actual wheel radially against a rigid flat plate. The fit uses `F = k d`.
   Check the residuals at each depth for a nonlinear rim or a hard stop.
3. Assemble the pair. One total displacement under load gives only the combined rate
   `1/k = 1/kWheel + 1/kSkin`. Check several gaps and speeds with the real assembly.
   The [wheel solver](../../shared/physics/rigid/wheels.ts) also samples contact across the
   tread and applies damping, friction and motor limits. A static test cannot determine those.

## Use the result

The text report marks each input as fitted, fixed or inherited from a preset. Defaults are
`--material foamBall` and `--wheel compliantWheel`. Choose the closest construction before
using the results. The CLI never edits the shared catalog. The JSON report has `version: 1`,
`source`, `setup`, `fitted`, `piece`, `wheel`, optional `ball` and `tests`.

- Spread `piece` into a new `PieceSpec` with measured body, mass and inertia. It supplies
  `material`, `skin` and any fitted or fixed drag. Spread `wheel` into a `Roller`. For an
  existing tuned model, copy just the fields named by `fitted` to preserve other overrides.
  The solver applies the fixture multiplier once. Wheel friction is a separate direct value.
- With both mass and radius the report includes a ready-to-use centred `ball` spec.
  `--inertia-ratio` sets `I/(mr²)` for all axes. The default is 0.4 for uniform foam.
  Use `0.6666666666666666` for a thin spherical shell. Spin, lift and rolling terms remain
  unspecified. The mass distribution and catalog fallbacks are assumptions. Inspect the
  [shooter](../../tools/kickoff/shooter.ts) rig with the fitted ball and wheel using
  `bun tools/kickoff/shooter.ts --calibration output/calibration.json --example`.
- In each test, `columns` names the input and response. Every row includes `observed`,
  `predicted` and signed `residual = predicted − observed` in response units. Compare
  `fit` and `holdout` counts, root mean square error (`rmse`) and largest absolute error
  (`maxAbs`). The CLI reports discrepancies without deciding your design tolerance.

Set tolerances before using the holdout. Compare rebound errors to scoring clearance,
slide errors to available space and grip loads to measured motor limits. If you tune
against a holdout, reserve fresh runs for the next check. Preserve raw trials and an
independent hardware check with any season model. Run
`bun test tests/materialCalibration.test.ts` to check the parser and simulated regressions.
