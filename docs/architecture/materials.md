# Contact materials

Use [the shared catalog](../../shared/materials/index.ts) from any season, a Bun experiment or the bench.
Choose the construction that actually touches the other body. A nylon cover stretched over a crate
(`powerCube`) resists a wheel much more than fabric over an inflatable bladder (`cube`).
An oversized tennis ball (`cargo`) has a different rebound from a rubber playground ball (`cargo2019`).

| Use | Preset keys |
| --- | --- |
| Field and guides | `carpet`, `gaffer`, `pin`, `chute`, `net`, `granite` |
| Framing and panels | `aluminum`, `steel`, `plywood`, `polycarbonate`, `thinPolycarbonate`, `acrylic`, `hdpe`, `thinHdpe`, `texturedHdpe`, `uhmw`, `acetal`, `pvc`, `abs`, `printed` |
| Padding and covers | `rubber`, `bumper`, `vinyl`, `nylon`, `cloth`, `felt`, `foam`, `polyethylene` |
| Powered rollers | `tread`, `compliantWheel`, `hardWheel`, `sleeve`, `flywheel` |
| Balls | `foamBall`, `tennis`, `cargo2019`, `powerCell`, `cargo`, `algae`, `fuel` |
| Other pieces | `powerCube`, `hatch`, `cone`, `cube`, `note`, `coral` |

## Drop a ball on a new floor

Open **Trials → Compare rebounds** in [the bench](bench.md#compare-ball-rebounds) to plot two drops and export the samples. In Bun, call `await loadPhysics()`, then `const trace = dropBall(spec, 'carpet', 0.9144)` using [dropBall](../../shared/trial/drop.ts). Read the first rebound in metres from `trace.heights[trace.peak]` and the first contact time in seconds from `trace.impact / trace.rate`.

Run this example with Bun from the repository root. Change `surface` to `'carpet'` or `'bumper'` to
compare the first rebound. A season owns its geometry, mass in kg, inertia in kg m² and air resistance.

```ts
import { pieceMaterial, surfaces, type MaterialId } from './shared/materials'
import { loadPhysics, RigidWorld, type PieceSpec } from './shared/physics/rigid'

const radius = 0.075
const mass = 0.215
const moment = (2 / 5) * mass * radius ** 2
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius } }],
  mass,
  inertia: [moment, moment, moment],
  drag: 0.005,
  ...pieceMaterial('fuel'),
}
const surface: MaterialId = 'polycarbonate'
await loadPhysics()
const world = new RigidWorld({
  pieces: { ball },
  surfaces,
  fixtures: [
    {
      id: 'test floor',
      parts: [{ shape: { type: 'box', half: [2, 0.1, 2] }, at: [0, -0.1, 0], surface }],
    },
  ],
})
const id = world.add('ball', { position: [0, radius + 1, 0] })
let peak = 0
while (world.time < 1) {
  world.step()
  const p = world.get(id)!
  if (p.velocity[1] > 0) peak = Math.max(peak, p.position[1] - radius)
  else if (peak > 0) break
}
console.log(peak, 'm above the floor')
world.free()
```

## Pick the input for each contact

| Input | Meaning |
| --- | --- |
| `pieceMaterial(id)` | Fresh `material` and `skin` objects to spread into a `PieceSpec`. A solid can override the skin, as on the [cone flange](../../src/2023/pieces/pieces.ts). |
| `surfaces` | Pass as `WorldSpec.surfaces`, then set `surface` on each fixture part. The reference carpet and an unnamed floor both multiply by one. |
| `collider.surface` | Name the exposed stock on a rigid robot part. For example, a steel rod and an acetal guide can share one link. The world checks `WorldSpec.surfaces[key]` first, then the shared `surfaces[key]`. |
| `WorldSpec.robot` | Default piece contact multiplier for robot colliders without a named stock. Defaults to friction 0.45 and restitution 0.75. Drive traction and robot-to-robot collisions have their own models. |
| `contactMaterial(piece, surface)` | Inspect the combined coefficients. The solver already multiplies them, so supplying this result as a piece would apply the surface twice. |
| `wheelMaterial('tread')` | Spread into a [Roller](../../shared/robot/index.ts) for radial stiffness in N/m per wheel and direct tread friction. The robot supplies radius, spacing, width, output speed and pull. |
| `materials.note.elastic` | Pass to `softRing` or `softRod` for whole-body bending. Young’s modulus is in Pa. The `foam` and `polyethylene` presets also supply elastic data. |
| `materialIds`, `materials[id]` | Stable keys, readable names, source notes and base finishes for [the renderer](../../shared/view/frcMaterials.ts). Colour is sRGB 0xRRGGBB. Metalness and roughness each run from 0 to 1. |

**Sliding and impact.** Friction μ is the ratio of tangential force limit to normal force.
Restitution e is the ratio of outgoing to incoming normal speed. For a piece on a fixture, multiply
the piece's values by the fixture's multipliers. For two loose pieces multiply their piece values.
For example, `contactMaterial('cone', 'chute')` gives μ = 0.65 × 0.28 = 0.182 and e = 0.25 × 0.8 = 0.20.
The `pin` surface sets sliding and impact only. The fixture part still needs `pin: true` to enter a cavity.
A rigid `net` absorbs energy without simulating individual cords. A hatch still needs a mechanism or
game rule for hook-and-loop attachment.

For a custom field make a local override such as
`surfaces: { ...surfaces, chute: { ...surfaces.chute, friction: 0.35 } }`.
Keep existing season overrides when you import a field. For example, Carbon's carpet has a 0.9
restitution multiplier. Its cube bounces differently there than on reference carpet.

**Wheel squeeze.** At full tread contact, a useful static approximation for one wheel is
`F = k × d × (1 + (d / firm)²)`, with `1/k = 1/wheel.stiffness + 1/skin.stiffness`.
Here `d` is total interference in metres. At `firm` the force doubles relative to the linear spring.
The [wheel solver](../../shared/physics/rigid/wheels.ts) also samples across the tread, accounts for
motion using `skin.relaxation` in seconds, and limits traction by tread friction and motor pull.
The wheel and skin stiffnesses are effective rates for an assembly. A 60,000 N/m metal preset
represents a stiff support under a small roller. It cannot predict beam deflection or yielding.
The rigid impact solver sets its own contact frequency.

## Evidence and limits

See [the source notes](material-sources.md) for field stock and game pieces. A published size or
construction does not specify friction. Treat contact values, appearance, drag and compliance as
estimates unless a test below constrains them. The following results come from
[the independent headless tests](../../tests/materials.test.ts). Run `bun test tests/materials.test.ts`.

| Specimen and test | Published result | Simulated first rebound at 60, 120 and 240 Hz |
| --- | --- | --- |
| [2022 Cargo, §5.7](https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38), 0.9144 m drop onto field carpet | 0.635–0.762 m, typical | 0.683, 0.684, 0.685 m |
| [ITF Type 2 tennis ball, Appendix I](https://www.usta.com/content/dam/usta/2026-pdfs/2026-friend-at-court.pdf#page=32), [2.54 m drop onto granite](https://twu.tennis-warehouse.com/learning_center/balltesting.php) | 1.35–1.47 m | 1.435, 1.409, 1.410 m |

Both heights use the bottom of the ball. Cargo uses 0.2693 kg, radius 0.12065 m, drag 0.0151 N s²/m²
and carpet e = 0.91. The tennis ball uses 0.0577 kg, radius 0.0335 m, drag 0.0012 N s²/m² and granite
e = 0.72 × 1.08. These are fits to the specified drops. Material multipliers on other surfaces
remain estimates. With a new surface, check the largest product of restitution values stays at or
below one. Flat faces can rebound up to a quarter faster in the solver, so aim below 0.8 for those.
In particular, keep the high Cargo coefficient for balls.

- **Compression checks.** At 3.5 ± 0.5 psi, the 2022 ball's pressure alone gives roughly 40–54 N
  on a 19.6 cm² patch. This area approximates a 10 mm dent by a 50 mm wide, 25.4 mm radius roller.
  Its outline is the local sphere/cylinder intersection clipped to the tread width. The Cargo skin
  alone gives 50 N. For a regulation ball the ITF forward deformation is 5.6–7.4 mm under about 80 N.
  Two equal 3.25 mm dents give about 80 N each with the tennis skin. Both are order-of-magnitude
  checks. Plate geometry, tread compliance and dynamic losses change actual loads.
- **Prior models.** The cone, inflatable cube and [Note](../../src/2024/pieces/index.ts) retain their
  shipped contact values. The Note uses 0.5 MPa for bending, with a separate local spring for a
  50 mm wheel. The [Carbon](../../src/2023/pieces/carbon.ts) tread, [Encore](../../src/2024/robots/encore.ts)
  sleeve and shooter wheel use the robots' estimates. The other wheel rates are starting points.
- **2026 Fuel.** [FIRST §5.10.1](https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32)
  specifies a 150 mm high-density foam ball weighing 203–227 g. The example uses the midpoint.
  Its simulated one-metre drop returns about 0.22 m on carpet and 0.24 m on polycarbonate at 120 Hz.
  FIRST gives no rebound requirement there. The [inspection report, pp. 8–9](https://www.firstinspires.org/hubfs/blog/frc/2026-scoring-element-whitepaper-am.pdf#page=8)
  found that all 20 retested samples stiffened by at least 10%. The plots give no usable spring-rate
  units. To test a stiffer ball, save `const aged = pieceMaterial('fuel')` and set
  `aged.skin.stiffness *= 1.1` before spreading `aged` into your piece.

**Squeeze sensitivity.** In the test rig two 70 mm diameter, 25 mm wide rollers start at rest with
6 mm interference on each side. Both accelerate toward 3 m/s. Increasing the Fuel skin rate by
10% from the estimated 5,500 N/m raises the simulated peak load from 50.0 to 53.8 N with hard wheels and from 6.51 to 6.57 N
with soft shooter wheels. The softer rim takes more of the compression. These loads describe this
rig and gap. Compare the actual test article at the same speed and wheel width.

## Calibrate another season

1. Measure several pieces, including worn examples. Keep shape, inertia and pressure fixed while
   fitting one pair. Drop from a measured clearance. With little drag, start at `e = √(rebound/drop)`.
   Repeat in the solver with the actual piece drag before selecting a value.
2. Slide a flat sample at speed `v` for stopping distance `s`. Start at `μ = v²/(2gs)` on a level floor.
   Divide the measured pair by the piece's carpet values for new fixture multipliers. Check another
   piece too. A single multiplier cannot match every pair independently.
3. Measure wheel and piece deflection separately against a load cell. Fit the initial spring rates,
   then the depth where force reaches twice the linear prediction. Verify the assembled mechanism at
   multiple gaps and speeds. A narrow tread can run out of contact before a motor reaches full speed.
4. Check a sphere's transition from sliding to rolling with the right inertia. Use the piece's
   `rollingResistance` for coast-down and `drag` for flight. Neither comes from `pieceMaterial`.
   Keep a measured setup in the season's tests so changing the shared defaults cannot silently retune it.
