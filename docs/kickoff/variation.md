# Give each game piece its own tolerances

Start with a nominal [piece definition](../../shared/physics/rigid/types.ts) and divide each measured
limit by its nominal value. For a 150 mm ball with a ±5 mm diameter tolerance, the size factors are
`[145 / 150, 155 / 150]`. Use the same ratio for radius and diameter.

## Try a batch of 2026 Fuel

Run this with Bun from the repository root. Sampling alone needs no physics initialization.

```ts
import {
  readPieceVariation,
  sampleFactors,
  samplePiece,
} from './shared/physics/rigid/variation'
import { pieces } from './src/2026/fuel'

const variation = readPieceVariation({
  seed: 1414,
  profiles: {
    fuel: {
      size: [145 / 150, 155 / 150],
      mass: [203 / 215, 227 / 215],
      stiffness: [15 / 20, 22.5 / 20],
    },
  },
})
const id = 37
const piece = samplePiece(pieces.fuel.spec, 'fuel', id, variation)
const { size } = sampleFactors('fuel', id, variation)
console.log((150 * size).toFixed(2), (1000 * piece.mass).toFixed(2), piece.skin.stiffness.toFixed(1))
```

Piece 37 measures **148.09 mm, 212.94 g and 5,618.1 N/m** in this simulated batch.
The [Fuel drawing and manual](../architecture/material-sources.md#piece-dimensions-and-mass)
give the diameter and mass limits. The stiffness range is an estimate from the relative spread in
[FIRST and AndyMark's Figure 7](https://www.firstinspires.org/hubfs/blog/frc/2026-scoring-element-whitepaper-am.pdf).
The graph has no spring-rate units. The nominal 5,500 N/m comes from the
[material preset](../../shared/materials/index.ts). Replace it with [press measurements](calibration.md)
from your own stock when available. Fuel is foam, so leave `inflation` out.

## Replay the same pieces

Pass the nominal `pieces` and the `variation` object to `RigidWorld`. The world samples each body
when it assigns its ID. Read the resulting definition with `world.pieceSpec(id)`. For a standalone
calculation, call `samplePiece` on the original definition, as above. Applying both paths to the
same definition would scale it twice.

Keep the seed, profiles, nominal definitions, kind strings and original body IDs with a replay.
Use the same solver and sampler revision. A body ID is a nonnegative safe integer, independent of
its current array position. A nominal mesh can use `sampleFactors(kind, id, variation).size` as its
uniform scale. A mesh generated from the sampled geometry already has that scale.

The [sampler](../../shared/physics/rigid/variation.ts) gives each kind, ID and parameter a separate
channel of the seeded draw. Looking up a body again, changing lookup order or adding another
parameter leaves existing draws intact. Changing a body's ID changes its draw. Each range uses a
bounded triangular distribution with its peak at 1, or the nearer endpoint when the interval
excludes 1. This is a sampling assumption. Manufacturing limits alone establish no probability
distribution. Use equal endpoints to repeat an exact test, such as `stiffness: [0.2, 0.2]`.

## Model a softer inflated ball

The [2025 Algae drawing](../architecture/material-sources.md#measurements-worth-reproducing) allows
412.75 ± 6.35 mm. To separate fit from compression, hold diameter fixed and compare two profiles,
`{ inflation: [1, 1] }` and `{ inflation: [0.64, 0.64] }`. For a separate fit study use
`size: [406.4 / 412.75, 419.1 / 412.75]`.

**Inflation is a relative fill proxy.** It has no PSI calibration. A single factor `p` multiplies
spring stiffness by `p`, firming depth by `1 / √p` and restitution by `√p`. This assumes the returned
fraction of normal impact energy scales with fill. A lower fill lets the skin yield further before
the force curve steepens. It leaves free diameter and mass unchanged. Extra ranges multiply these
responses, so avoid counting the same source of variation twice.

In the [Algae test](../../tests/rigid/variation.test.ts), a 40 mm radius roller with a 30 mm tread,
3,000 N/m stiffness and 40 mm interference presses the nominal ball with about 77 N. At fill 0.64
the same setup gives about 53 N. A separate 1 m drop onto carpet gives first rebounds of about
370 mm and 238 mm respectively, measured under the ball. These are simulated sensitivities.
The fill law describes local contact and rebound. It does not solve gas flow or the changing
shape of the entire shell. Validate it with filmed drops and force versus depth at several fills.

## What the factors change

`sampleFactors` returns all eleven factors after the fill adjustment. Omitted draws are 1.
With no variation, a missing kind or an empty profile, `samplePiece` returns the original object.
Otherwise it creates a separate definition and checks it against the solver's limits.

| Input | Accepted factors | Effect on the nominal definition |
| --- | --- | --- |
| `size` | 0.5–2 | Uniform length scale `s` on every solid, offset, cavity, centre of mass, joint anchor and skin firming depth. Axes, rotations and angles keep their units. |
| `mass` | 0.05–5 | Mass scale `m`, independent of size. Each principal moment scales by `m × s²`. |
| `stiffness` | 0.05–5 | Effective N/m at each skin, including local overrides. Bend and twist rates also scale by `s³` from section moment divided by length. |
| `firm` | 0.05–5 | Depth in metres or joint angle in radians at which resistance doubles. Only depth scales with size. |
| `relaxation` | 0–5 | Skin and joint recovery times in seconds, including their defaults. |
| `friction`, `restitution` | 0–5 | Sliding friction and rebound speed ratio. Piece restitution is capped at 1. Check the combined rebound against each surface multiplier. |
| `drag` | 0–5 | Multiplies quadratic drag in addition to the projected area scale `s²`. |
| `rollingResistance`, `magnus` | 0–5 | Dimensionless coefficients. The ball solver uses the scaled radius for rolling torque and lift area. |
| `inflation` | 0.05–5 | Couples stiffness, firming and rebound as described above. |

Missing drag, rolling resistance and Magnus terms stay absent. Spin decay and spin friction
are unchanged. A uniform scale cannot reproduce an oval ball, a single-axis length tolerance
or a shift in balance from uneven wall thickness.

`readPieceVariation` accepts plain data with an unsigned 32-bit integer seed and up to 200 profiles.
Names must be nonblank, trimmed, at most 256 characters and free of control characters and reserved
object keys. Each interval needs two finite numbers in increasing or equal order. Unknown fields
are errors. The reader copies and sorts the settings so equivalent profiles serialize identically.
Run `bun test tests/rigid/variation.test.ts` to verify the samples and contact checks.
