# Choose a game piece for a tolerance study

Use **typical** for repeated pickups, launches and matches. Use **limits** for
clearance and load tests. A random draw rarely lands on an endpoint. To check
the tightest gap, set both ends of `size` to its upper factor. Repeat at the
lower factor for loss of grip. Keep the same seed and body IDs between runs.

[Season definitions](../../shared/game/season.ts) carry `tolerance` and `limits`
alongside the nominal `spec`. A seeded `makeSimulation` uses `tolerance` unless
the field supplies its own variation. Omit the seed for a nominal reference.
The [bench reader](../../src/bench/specimens.ts) returns an editable copy and
also covers the 2023 and 2024 bench pieces, tennis balls and custom designs.
An unknown catalog entry with no profile returns `undefined`.

```ts
import { samplePiece } from './shared/physics/rigid/variation'
import { seasonPieces } from './src/bench/pieces'
import { specimenProfile } from './src/bench/specimens'

const fuel = seasonPieces.find((p) => p.id === 'fuel')!
const profile = specimenProfile(fuel, 'limits')!
const large = profile.size![1]
profile.size = [large, large]
const variation = { seed: 1414, profiles: { fuel: profile } }
const specimen = samplePiece(fuel.spec, fuel.id, 37, variation)
// 155 mm across, with other properties drawn for body 37.
```

For a full simulation pass the nominal pieces and `variation` to the world
together. Applying the profile to an already sampled piece would scale it
twice. The [sampler](variation.md) uses triangular draws peaking at nominal or
the nearest endpoint. These distributions are modeling assumptions. The
observations constrain ranges and do not establish how often each value occurs.

## Where the numbers come from

The [measurement notes](observations/pieces.md) link the drawings, manuals,
weigh-ins and test rigs. All spreads below are **estimates** unless identified
as measurements or published limits. Percentages are relative to the solver's
nominal definition. An omitted property stays at its nominal factor.

| Piece | Typical | Limits |
| --- | --- | --- |
| [2018 Power Cube](../../src/2018/cubes.ts) | AndyMark crate and cover measurements combine to 1,456–1,492 g. Size ±0.3%, friction ±5%. | Same mass range. Size ±0.8%, friction ±10%. |
| [2019 Hatch Panel](../../src/2019/pieces.ts) | Size ±0.2%, mass ±2%, friction ±5%. No assembled mass survey. | Size ±0.5%, mass ±5%, friction ±10%. |
| [2019 Cargo](../../src/2019/pieces.ts) | Diameter ±1.5%, mass ±2%, stiffness ±5%, rolling resistance ±10%. The mass range includes a 414 g weighing and the 418 g catalog figure. | Manual diameter 317.5–342.9 mm. Mass ±4%, stiffness ±10%, rolling resistance ±20%. FIRST checks diameter only. |
| [2022 Cargo, both colors](../../src/2022/cargo.ts) | Two reports inform the 238.76–241.3 mm estimate. Mass ±1%, friction ±3%. | Include the smallest height reading for 233.68–241.3 mm. Mass ±3%, friction ±8%. Both modes use the published 3–4 psi range. |
| [2023 Cone](../../src/2023/pieces/pieces.ts) | Size ±0.5%, mass ±2%, stiffness ±5%. | Manual square base 209.55–215.90 mm. Mass ±4%, stiffness ±10%. |
| [2023 Cube](../../src/2023/pieces/pieces.ts) | Size ±1%, mass ±3%, fill ±5%. | Manual faces 234.95–247.65 mm relative to the model's 242 mm. Mass ±5%, fill ±10%. The lower inspection uses a 567 g jig. |
| [2024 Note](../../src/2024/pieces/index.ts) | Team 4481 measured 33 rings. Paired mean diameters 351–357.5 mm, mass 230–242 g. Stiffness ±8%. | Drawing OD 342.9–368.3 mm, manual mass 229.63–240.97 g. The 242 g observation lies above the published limit. Stiffness ±15%. |
| [2025 Coral](../../src/2025/pieces.ts) | Size ±0.5%, mass ±5%, friction ±5%. | [GE-25500 and §5.7.1](../architecture/material-sources.md#piece-dimensions-and-mass) specify 298.45–304.8 mm length and 1.1–1.8 lb. Friction ±10%. |
| [2025 Algae](../../src/2025/pieces.ts) | Event crosshatch stock. Half the allowed diameter variation around 412.75 mm. | Both measured molds. Updated manual diameter 406.4–419.1 mm. |
| [2026 Fuel](../../src/2026/fuel.ts) | Team 4481 measured 93 balls at 206–223 g and 149.76–150.88 mm equivalent diameter. | Drawing and manual limits of about 145–155 mm and 203.21–226.80 g. |
| [ITF Type 2](../../src/bench/pieces.ts) | Middle half of the published size and mass ranges. Stiffness ±8%. | ITF diameter 65.4–68.6 mm and mass 56–59.4 g. Spring factors 0.86–1.18 approximate 7.4–5.6 mm total shortening under 80 N with two equal dents. |
| Custom piece or edited copy | Size ±0.5%, mass ±2%, stiffness and friction ±5%. | Size ±2%, mass ±5%, stiffness and friction ±10%. These estimates apply to the edited design even if it keeps a season mesh. |

## What the profiles approximate

**Geometry.** One scale changes every length. A Cone at the largest base also
gets taller, and Coral at the longest cut also gets a wider bore. The circular
Note uses each measured ring's mean diameter and keeps its section proportional.
Use separate bench drafts to vary length, bore or section independently. The
Cube scale approximates a gauge check with unloaded geometry.

**Fill.** The 2022 Cargo factor is gauge pressure divided by 3.5 psi.
Diameter is drawn independently. Stiffness scales with fill and firming
depth with its inverse square root. We estimate that 40% of the nominal
rebound energy scales with fill (`inflationEnergyShare: 0.4`). In the
[240 Hz carpet drop](observations/2022-bounce.md), varying only pressure
gave first rebounds of about 647, 685 and 723 mm at 3, 3.5 and 4 psi.
Both heights use the underside of the ball, starting 914.4 mm above carpet.
FIRST describes 635–762 mm as **typical** and gives no pressure curve.
Omitting the share keeps the sampler's original full energy scaling.
The 2023 Cube uses an estimated relative fill only.

**Algae molds.** [Twenty weighings per mold](observations/2025.md) gave
998–1,066 g for crosshatch and 885–1,021 g for clamshell. Stress trials give
each mold equal probability to exercise both. This choice describes a test
mix. FIRST specified crosshatch at events. At 16.5 in, a 45 lb plate shortened
one ball of each mold by 3.75 and 4.75 in respectively, with roughly 0.25 in
uncertainty. Dividing 3.75 in by each shortening range estimates spring
factors of 0.94–1.07 and 0.75–0.83. The specimen keeps its mold for both
mass and stiffness. Within a mold the draws are independent because the
[plate tests](compression.md) used different balls from the mass survey.

**Fuel compression.** Team 1540 measured 39.1–69.8 N at 12.7 mm shortening
on about 50 balls. Both profiles use 0.72–1.28 times the nominal spring,
based on those forces relative to 54.5 N. This estimates local sensitivity
from whole-ball data. FIRST gives no compression limit. [Calibrate](calibration.md)
a wheel contact separately. In a check with seed 1414 and body IDs 0–4095,
the typical draws averaged 150.21 mm and 214.71 g, with standard deviations
of 0.24 mm and 3.50 g. The 93 measured balls averaged 150.22 mm and 214.56 g,
with sample deviations of 0.24 mm and 3.53 g. Most came from two batches.

Run `bun test tests/pieceProfiles.test.ts` to check the catalog, seeded
simulation, profile bounds and replay.
