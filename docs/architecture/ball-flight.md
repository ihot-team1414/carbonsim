# Rolling and flying balls

The [rigid world](../../shared/physics/rigid/world.ts) applies these effects to a loose ball
once per simulation tick, before the contact solve. The renderer and the replay reader have no
flight model. A saved world already contains the velocities, spin and contacts needed to resume.

## Set up a ball

Use one rigid sphere in [PieceSpec](../../shared/physics/rigid/types.ts). Put the centre of mass
at the sphere centre and give all three axes the same moment of inertia in kg m². A thin spherical
shell has `I = 2mr²/3` and a uniform solid ball has `I = 2mr²/5`. Actual wall and foam densities vary.
Use metres, kilograms, seconds and radians. X and Z lie on the carpet and Y points up.

| Optional field | Units | Meaning |
| --- | --- | --- |
| `drag` | N s²/m² | Force divided by speed squared, `½ρ Cd πr²`. Available to all shapes. |
| `magnus` | dimensionless | Initial slope of lift coefficient against transverse spin ratio. |
| `spinDecay` | s⁻¹ | Rate of angular speed loss to air. After one second a fraction `exp(−spinDecay)` remains. |
| `rollingResistance` | dimensionless | Resisting moment divided by normal load times radius. |
| `spinFriction` | dimensionless | Moment resisting twist about the support normal, divided by normal load times radius. |

Each field defaults to zero and works independently. The last four require a centred ball.
[Validation](../../shared/physics/rigid/definitions.ts) rejects negative or nonfinite values.
Sliding friction, compression and rebound belong to the [contact materials](materials.md).

## Where the numbers come from

[FIRST 2022 §5.7](https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38)
specifies a 241.3 mm, 269.3 g fuzzy CARGO at 3.5 ± 0.5 psi. Its typical first rebound on carpet
is 635–762 mm from a 914.4 mm drop, measured to the underside. That test constrains the combined
vertical losses. It says little about spin or coast distance.
[FIRST 2026 §5.10.1](https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32)
specifies high-density foam FUEL, 150 mm across and 203–227 g. The model uses 215 g.

These are **estimates** for the game pieces. The game definitions own the numerical inputs.

| Ball | Inertia model | Drag, N s²/m² | Magnus slope | Spin decay, s⁻¹ | Rolling resistance | Spin friction |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [2019 CARGO](../../src/2019/pieces.ts) | Thin shell | 0.02465 | 0.4 | 0.12 | 0.04 | 0.055 |
| [2022 CARGO](../../src/2022/cargo.ts) | Thin shell | 0.0151 | 0.6 | 0.12 | 0.045 | 0.036 |
| [2025 ALGAE](../../src/2025/pieces.ts) | Thin shell | 0.03773 | 0.5 | 0.12 | 0.05 | 0 |
| [2026 FUEL](../../src/2026/fuel.ts) | Uniform solid | 0.00668 | 0.5 | 0.16 | 0.065 | 0.04 |

- **2019 and 2025.** These [rubber playground balls](material-sources.md) use a generic sphere
  estimate of `Cd = 0.47`. Their drag inputs use air densities of 1.225 and 1.2 kg/m³ respectively.
  The shared lift model assumes 1.2 kg/m³ for every ball.
- **2022 CARGO.** At an assumed indoor air density of 1.2 kg/m³ the drag corresponds to `Cd ≈ 0.55`.
  [Cross and Lindsey](https://twu.tennis-warehouse.com/learning_center/aerodynamics2.php)
  measured 128 flights of regulation tennis balls. They report mean `Cd = 0.507`, standard
  deviation 0.024, and roughly linear lift with spin ratio. Table 1b gives `CL ≈ 0.1–0.3` for
  ratios 0.14–0.53. Those measurements give a scale for a fuzzy sphere. The much larger CARGO
  has different seams, fuzz and wear.
- **FUEL.** [Team 5987](https://www.chiefdelphi.com/t/a-model-based-approach-to-shooting-on-the-move-team-5987-galaxia/518256)
  estimated `Cd = 0.63` from a filmed 5 m FUEL drop. Applying that estimate at 1.2 kg/m³
  gives the game's 0.00668. The predicted drop takes 1.036 s, only 6.7 ms longer than a
  generic sphere estimate of `Cd = 0.47`. Check this fit with low-spin shots at measured speeds.
- **All four.** Spin decay, high-spin saturation and rolling resistance still need measured shots and
  coast distances. The estimates assume more rolling loss for compressible foam. The same rolling
  setting applies to each fixture on which that piece rolls.

## What one step does

**Air.** The existing quadratic drag keeps a fraction `1 / (1 + drag · speed · dt / mass)` of the
linear velocity. [The ball model](../../shared/physics/rigid/ballFlight.ts) then turns the velocity
toward `ω × v`. A shot along +X with +Z spin rises relative to an unspun shot. Reversing the spin
turns it down. +Y spin bends the same shot toward −Z.

The transverse spin ratio is `S = r |ω × v| / |v|²`. Lift magnitude is
`½ρ πr² |v|² min(magnus · S, 0.35)` in newtons. The estimated cap keeps lift finite for fast
spin at low speed. Only transverse spin contributes. The centred rotation preserves speed in
the lift step, with half a gravity step on each side. Adding a perpendicular velocity increment
directly would increase kinetic energy. Drag and lift both skip speeds below 0.05 m/s.
Spin decays separately, even for a spinning drop. For `x = spinDecay · dt` the factor
`1 / (1 + x + x²/2)` approximates `exp(−x)` to second order, stays positive for long steps and
uses only deterministic arithmetic.

**Floor and edge together.** A falling ball can approach the carpet and a nearby lip in the same
step. Solving both rebounds at once can launch it with more energy than it arrived with.
[`resolveEdges`](../../shared/physics/rigid/ballEdge.ts) advances to the first touch, updates the
flight and sweeps again. It covers a single loose ball meeting two fixed faces. Moving fixtures,
other balls and settled contacts stay with the rigid solver.

**Contact.** Only a spinning, awake, loose ball with a contact loss enabled and nearby colliders
needs its contacts inspected. Count loaded, solved fixture contacts beneath the ball, excluding
gaps, separating rebounds and platforms moving away. Side walls, other balls and grippers supply
their ordinary contact impulses. Sum the eligible normal loads and cap the resultant at the
component of weight into that support. This prevents a landing impulse from acting like a
sustained load. The torque `Crr · N · r` opposes only the component of spin parallel to the
support plane. The angular impulse cannot exceed the angular momentum left in that component.
Contact friction transmits the effect to the centre of mass. On level ground without air losses,
a ball rolling without slip decelerates at `Crr · g / (1 + I / (mr²))`.

**Twisting in place.** A point contact has no lever arm about the surface normal. A compressed
ball rubs over a finite patch. The separate torque `spinFriction · N · r` opposes spin about
that normal and also stops at zero. To estimate its scale for FUEL, take the 2.11 N static
weight and [5,500 N/m skin](../../shared/materials/index.ts). The linear deflection is about
0.38 mm. A spherical cap of that depth has a contact radius `a = √(2rδ − δ²) ≈ 7.6 mm`.
For uniform pressure the area-weighted mean lever arm is `2a/3`. With carpet friction 0.7
this gives `μ · 2a / (3r) ≈ 0.047`. Applying the same approximation to 2019 CARGO gives
0.070 with a 21 mm patch radius. The games use 0.04 and 0.055 respectively, allowing for
pressure concentrated near the centre. A marked-ball spin-down on carpet would test these values.

Both contact torques assume the support has negligible angular velocity. The check for a
withdrawing platform uses its commanded motion, but a powered turntable would need a model of
spin relative to the rotating surface.

## Check a change

Run `bun test tests/rigid/ballFlight.test.ts` for the [trajectory and support checks](../../tests/rigid/ballFlight.test.ts).
They compare 60, 120 and 240 Hz, including a raised floor, a ramp, a withdrawing platform and a
save taken with one ball flying and one rolling.

Rapier 0.20 caps angular speed at π/4 radians per world tick, or 450 rpm at 60 Hz and 900 rpm
at 120 Hz. Even a sphere in empty space can reach that cap. For a loose, centred ball with equal
inertia on all axes, the world integrates faster spin and orientation from the applied torque.
It does this between the two parts of a swept tread or flight impulse. A nearby contact with
zero impulse allows free rotation. Any solved contact impulse, grip or ordinary roller pressure
leaves rotation to Rapier. For those contacts and other shapes, use a higher world rate and
check the angular velocity on the loaded tick and after release.

One repeatable check starts FUEL rolling at 1.5 m/s with 4 rad/s of twist. Across those three
rates, the current model loses the twist within 0.5 s and rolls 2.16–2.17 m before stopping.
These are simulated results. A measured coast distance would help refine the estimates.

For a physical fit, mark a ball and film its centre and orientation against a measured scale.
Use low-spin flight to fit drag, then matched shots with opposite spin to fit lift. Estimate
spin decay from `ln(ω₀/ω₁) / elapsed` during flight. Measure rolling after the initial skid.
At low speed, `Crr ≈ (1 + I / (mr²)) · v₀² / (2g · stoppingDistance)` gives a starting value.
Repeat with the air terms enabled and check other speeds and worn balls separately.
