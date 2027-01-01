# Squeezing a loose game piece

[Compression](../../shared/physics/rigid/compression.ts) models one deformable piece
between moving surfaces. Each patch can flatten the cover, flex an opposing pad
and change the shape of the whole piece. A squeeze between two robots can push
the sides into a guide that was initially clear. Include those nearby surfaces
when you assemble the contact list.

Run the [force, energy and replay tests](../../tests/rigid/compression.test.ts) from
the repository root with `bun test tests/rigid/compression.test.ts`.

## What runs in a match

There are three ways to inspect the same hardware.

- The [live contact solver](../../shared/physics/rigid/world.ts) handles loose pieces, grips, roller slip and contact between neighbours. With `reactions: true`, the [squeeze solver](../../shared/physics/rigid/squeeze.ts) finds the most compressed opposing patches, uses `plateStiffness` for the broad contact and transfers normal and friction impulses into the robots. Absent a plate measurement, two equal local skin springs in series give half the single-spring rate. The seeded seasons and the Bench’s physical variation modes enable this path.
- [Pressure playback](playback-pressure.md) reconstructs surface dents from contact data and lets them recover after release. A rendered bulge does not become a new collision surface. The 504-ball match uses a simpler deformation display than the close-up Bench.
- The independent press experiment below accepts several moving planes and estimates lateral expansion and recovery. Use it for a slow squeeze with known geometry. The match solver does not run this full strain calculation for every piece.

## Choose a stiffness

Measure the unloaded diameter and the gap remaining under a known plate load.
Divide **one plate's force** by the **total decrease in diameter**. Use this
settled secant in N/m for `stiffness`. A local tire test measures a different
combination of geometry and compliance.

For 2025 ALGAE, [FIRST specifies diameter](observations/2025.md), 412.75 ± 6.35 mm.
The [team plate test](https://www.chiefdelphi.com/t/479257/56) used a 45 lb plate
(about 200 N), one ball per condition and about ±6.35 mm height uncertainty.
The two 419.1 mm specimens give the following **fits**. The test here drives
two mirrored 4 kg carriages inward with 200 N each and integrates their reactions
at 1,200 Hz until they settle. Guide damping is 160 N s/m.

| Mold | Measured gap | Whole-piece rate | Simulated gap | Predicted radial bulge |
| --- | ---: | ---: | ---: | ---: |
| Crosshatch | 323.85 mm | 2,100 N/m | 323.86 mm | 8.33 mm |
| Clamshell | 298.45 mm | 1,660 N/m | 298.62 mm | 10.54 mm |

Only the gap is fitted. The plate test does not determine lateral strain, loss,
recovery time, a pressure law or an inflation-to-stiffness curve. The
[40-ball mass survey](https://www.chiefdelphi.com/t/479257/39) reports ranges of
0.998–1.066 kg for crosshatch and 0.885–1.021 kg for clamshell. The balls in the
survey and plate test were different. Use observed batches to choose a mass,
diameter and compliance per piece. Keep that sample throughout a run and replay.

Leave `pressure` out for these fits. FIRST gives no 2025 competition PSI
requirement. For a spherical membrane with **known gauge pressure** p in Pa
and a separately measured unpressurized rate, the optional small-dent estimate
adds πRp N/m to the whole-piece rate. A shallow spherical cap of depth d has
projected area approximately 2πRd, and two plates shorten the diameter by 2d.
This linearization neglects changes in gas pressure and membrane tension.
Adding it to a rate already measured at pressure counts inflation twice.

**A pressure example.** [FIRST 2022 §5.7](../architecture/material-sources.md#measurements-worth-reproducing)
gives 3.5 ± 0.5 psi and a typical 635–762 mm rebound from 914.4 mm. The Cargo
test uses radius 0.12065 m, mass 0.2693 kg, drag 0.0151 N s²/m², `stiffness: 0`
to isolate the pressure term and `pressure: 3.5 * 6894.757` Pa. The resulting
whole-piece rate is 9,147 N/m. A fitted `damping: 0.03` s/m gives a 692.2 mm
rebound at 4,800 Hz and 692.8 mm at 9,600 Hz. At fixed diameter and loss,
increasing pressure from 3 to 4 psi reduces predicted peak indentation from
13.6 to 11.7 mm. The rebound constrains the ball and carpet together. It cannot
identify the cover stiffness or drag independently.

## Apply forces

Use one instance per physical piece. Coordinates use metres with Y up.
Each normal points **out of the piece** toward a contacting surface. Supply any
point on the unloaded plane and its world velocity at the patch. Advance all
contacts for the piece in one call per simulation substep. Pass an empty list
during free flight so the residual strain recovers.

```ts
import { Compression, deformPoint } from './shared/physics/rigid/compression'

const radius = 0.4191 / 2
const ball = new Compression({ radius, mass: 1.032, stiffness: 2100 })
const dt = 1 / 2400
let y = 1 + radius
let vy = 0
let peak = 0
for (let i = 0; i < 2400; i++) {
  const state = ball.step(
    dt,
    { position: [0, y, 0], velocity: [0, vy, 0] },
    [{ id: 'floor', at: [0, 0, 0], normal: [0, -1, 0] }],
  )
  peak = Math.max(peak, radius + deformPoint(state.shape, [0, -radius, 0])[1])
  vy += dt * (state.force[1] / ball.mass - 9.81)
  y += dt * vy
}
console.log(peak) // About 0.04925 m
```

- Apply the net `force` and `torque` about `body.position` to the piece, or
  apply each `patch.onBody` at `patch.at`. Apply `patch.reaction` at the same
  point to the other body. These are forces in N. Multiply once by dt for
  impulse. The host integrates mass, inertia and gravity and handles friction.
  Do not add a rigid bounce or a second normal spring to the same contact.
- Supply a unique `id` per physical patch. Multiple manifold samples covering
  one patch should share one resultant. A missing patch cannot carry a load.
  Planes are infinite. The host checks whether the piece is within the width
  of the rail, wheel or wall. For a curved tool use the local tangent plane.
- Set plane `stiffness` in N/m for the opposing wheel or compliant pad.
  `skinStiffness` replaces the local cover rate at that patch. Fit the local
  term with the bulk and wheel compliance accounted for. The output splits
  `planeDepth` from `surfaceDepth` (cover only). `depth` is shortening relative
  to the unloaded piece, floored at zero. A newly bulged side can have positive
  force and local flattening even with zero net shortening.
- A scalar radius describes a sphere. Three body-local half axes describe an
  ellipsoid, with their arithmetic mean as the reference radius. For a different
  shape, supply each plane's `support`, a world point on the undeformed piece
  at its current pose. This also gives the moment arm of an off-centre pad.
  Include `rotation` (xyzw) and `spin` (world rad/s) for a turning piece.
- `area` in m² is the flat section of the strained ellipsoid at that plane,
  before clipping other patches. `patch.radius` is the equivalent disk radius.
  Specify `plane.area` when the actual footprint is known, such as a small
  rectangular pad. This confines the flat spot to an equal-area disk in the
  view, with a smooth return to the free surface over one indentation depth.
  Set the corresponding local spring rate separately.
- `recommendedStep` is 0.15 √(mass × cover compliance) in seconds for one
  nominal contact. Substep faster for multiple constraints, stiffer local
  rates, high spin or very light opponents. Check convergence by halving dt.

### When a solver already supplies forces

For a load cell or a sustained known load, set `plane.load` in N and use the
measured contact point for `at`. The prescribed load contributes to shared
strain and leaves other planes free to respond. The output includes this force
and moment. Apply each physical reaction only once.

A rigid simulator can report a collision as a whole impulse divided by one
tick. Using that peak as a sustained press would make the dent depend strongly
on tick rate. For a **view of an existing rigid solution**, call
`observe` in place of `step` on that tick.

```ts
const state = world.get(id)!
const shape = ball.observe(world.dt, state, world.contacts(id))
const vertex = deformPoint(shape, restVertex)
```

This returns just the shape and leaves dynamics unchanged. It spreads each
reading over the first half-period of the instantaneous single-patch spring,
with a unit-area half-sine kernel. A constant load settles to its ordinary
deflection. A one-tick impulse retains its integral at a fixed step. A 6.35 N s
impulse with immediate recovery gives 41.1–41.8 mm peak indentation from 120
through 960 Hz. The peak can lag the rigid rebound by half the contact duration.
Each reported reading counts, including any repeated solver impulse.

Contact normals passed to `observe` are world vectors. The optional `at` is a
world point on the undeformed piece. Omit it to use ellipsoid support. A known
`area` limits the flat spot as above. Supply stable `id` values
to distinguish adjacent patches if available. [RigidWorld](../../shared/physics/rigid/world.ts)
reports surface contacts separately from wheel [dents](../../shared/physics/rigid/dents.ts).
For a roller with a known force, rotate its piece-local normal into world space
before including it. Advance on simulation time, even if the renderer skips
frames. Restore `ball.save()` with `ball.restore(saved)` on the same specification
to resume a compressed or recovering piece. For display alone, record `shape`.
Always deform the original vertices, then transform them by the body pose.

## Check dynamics and losses

These **simulation estimates** use a 1.032 kg, 419.1 mm sphere on a fixed plane
without air drag. The settings isolate one change at a time. The 1,660 N/m row
keeps the mass fixed to compare rates. Rebound is the first apex above the
unloaded floor clearance, and the speed ratio is √(rebound/drop).

| Drop | Rate | Damping | Steps/s | Peak force | Peak dent | Rebound | Speed ratio |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.25 m | 2,100 N/m | 0.25 s/m | 2,400 | 178 N | 26.7 mm | 128 mm | 0.716 |
| 1 m | 2,100 N/m | 0.25 s/m | 2,400 | 362 N | 49.2 mm | 405.2 mm | 0.637 |
| 1 m | 2,100 N/m | 0.25 s/m | 4,800 | 361 N | 49.3 mm | 404.8 mm | 0.636 |
| 1 m | 1,660 N/m | 0.25 s/m | 2,400 | 322 N | 55.6 mm | 399 mm | 0.632 |
| 1 m | 2,100 N/m | 0.75 s/m | 2,400 | 400 N | 45.2 mm | 226 mm | 0.475 |

The same tests integrate both reactions on 45 and 52 kg robots approaching
at 0.45 and 0.38 m/s. Their gap reaches about 336 mm before they separate.
The ball moves independently. Linear momentum balances within 10⁻¹⁰ kg m/s.
Energy loss is about 1.95 J out of 8.32 J initially.

In a separate trial a 45 kg robot pushes the ball against a wall on a level
floor. Drive force is 200 N at rest and falls by 350 N per m/s of approach.
The robot sees a 224 N peak. The gap settles to 324.3 mm. Side expansion raises
the centre 6.5 mm above the unloaded radius while the floor supports the ball's
weight. These trials omit sliding friction to isolate normal compliance.

To validate a real piece,
film several drop heights, a slow press, a held load and an unload against a
scale. Reserve another speed, gap and specimen for a check after fitting.

## Model and limits

For a sphere with whole-piece rate K and `bulk` fraction b (default 0.5),
the cover compliance is (1 − b)/(2K) per patch. Shared compliance is b/(4K)
per load. Both plates drive the shared strain, hence the factor of four.
For a normal n and rest support arm r in piece coordinates, the load mode is
the symmetric part of n ⊗ r divided by the reference radius. Summing these
modes weighted by spring force gives a symmetric load tensor M. The response
is S(M) = (1 + ν)M − ν trace(M) I. The lateral ratio `bulge` ν defaults to 0.35.
At 0.5 the shared strain preserves volume to first order. `bulkVolumeRatio`
tracks the determinant of the affine map before local flats.

A delayed branch carries 35% of the shared compliance. Its memory H follows
τ dH/dt = M − H with a backward Euler step. `recovery` τ defaults to 30 ms.
Use zero to remove the branch. The unilateral solve adds a patch when its
gap closes and releases it before its spring would pull. The response has
nonnegative eigenvalues for 0 ≤ ν ≤ 0.5. Positive cover compliance keeps the
active system positive definite. The energy reported in `elastic` includes
the instantaneous and delayed springs, the cover and the opposing pad.

For closing speed v, spring load P and `damping` α (default 0.25 s/m), the
normal load is P × (1 + αv/(1 + |αv|)). This bounded rate term resists motion
and cannot pull. Its energy loss over dt is the extra force times v dt.
The delayed branch dissipates in proportion to ΔH : S(ΔH), also nonnegative.
`dissipated` reports both losses for that step. The host integrator still
has discretization error. The moving-plate test checks that accumulated input
work covers loss and storage throughout a press, hold and release.

Use this reduced model for moderate deformations. It has one affine strain
and local planar flats. It cannot resolve wrinkling, creasing around individual
treads, gas flow, puncture, permanent set or crushing through the centre.
For long pieces bending at several locations, see [pieces that bend](../architecture/physics.md#pieces-that-bend).
