# Test the same design on different hardware

Use [tolerances](../../shared/physics/rigid/tolerances.ts) to ask how a design behaves
on a weaker battery, on worn treads or on another field. A seed picks hardware for
each seat and a set of surface properties for the field. The motor target and tread
grip can also drift slowly while the same robot runs. The contact solver still has
to accelerate the piece, and the wheels can slip or stall.

**The starter ranges are engineering estimates.** They describe a sensitivity study.
They have no status as official tolerances, published equipment limits or a fit to
match video. Use [piece variation](../../shared/physics/rigid/variation.ts) separately
for game-specific dimensions, inflation and mass.

## Inspect one robot

Run this at the repository root. No rendering or physics initialization is needed.

```sh
bun -e '
import { makePrototype } from "./shared/robot/prototype"
import { estimatedTolerances, varyRobot, motorFactor, gripFactor } from "./shared/physics/rigid/tolerances"

const settings = estimatedTolerances(1414)
const seat = 0, shaft = 0
const robot = varyRobot(makePrototype(), seat, settings)
const wheel = robot.rollers[shaft]
console.log(robot.mass, robot.drivetrain.hardware.power, wheel.radius)
for (const seconds of [0, 0.2, 0.4, 1]) {
  const target = wheel.speed * motorFactor(settings, seat, shaft, seconds)
  const grip = wheel.friction * gripFactor(settings, seat, shaft, seconds)
  console.log(seconds, target, grip)
}'
```

The first line gives mass in kg, power settings and wheel radius in m. The next lines
give simulation seconds, full-output target speed in m/s and the dimensionless grip
coefficient. Actual speed under load comes from the [wheel solver](../../shared/physics/rigid/wheels.ts).

## Configure a study

Use `readTolerances(value)` on JSON data. Supply an unsigned 32-bit integer `seed`,
including zero. All other keys are optional. Omitting the settings or giving only a
seed leaves the robot, field and motor targets unchanged. Equal endpoints specify a
fixed test value. For example, this test gives a 50 mm wheel a 49 mm working radius
and moves each opposed bearing rail outward by 0.5 mm.

```json
{
  "seed": 1414,
  "rollerRadius": [0.98, 0.98],
  "railOffset": [0.0005, 0.0005]
}
```

With two such wheels the free gap grows by 3 mm. Each wheel loses 1 mm of radius
and the centres move 1 mm farther apart. The shaft keeps its angular speed and
stall torque. Tread speed falls by 2% and the available tangential force rises by
a factor of 1/0.98. To vary angular speed as well, specify `rollerRpm`.

For a static study, apply `varyField(field, settings)` once to the nominal field
and `varyRobot(robot, seat, settings)` once to each nominal design. The functions
return data, sharing unchanged parts with their inputs. Treat designs as read-only.
The same seed and seat select repeatable factors. Static shaft and joint draws
use component IDs, and surface draws use stock names. Adding a setting leaves
other draws unchanged. Dynamic factors use the zero-based shaft index in the
recorded robot. Keep the same roster, shaft order, settings and simulation clock
when continuing a run. A saved robot already contains the sampled dimensions.

Each static setting takes an ordered pair of finite numbers. The values multiply
the nominal quantity except for the signed rail displacement. The accepted range
guards against input mistakes. The sampled design must also satisfy the existing
[robot checks](../../shared/robot/validate.ts).

| Setting | Starter span | Accepted span | Quantity affected |
| --- | --- | --- | --- |
| `mass` | 0.985–1.015 | 0.5–1.5 | Robot mass in kg before adding carried pieces |
| `driveGrip` | 0.94–1.06 | 0.25–2 | Wheel-to-carpet traction coefficient |
| `battery` | 0.975–1.015 | 0.75–1.1 | Open-circuit voltage in V |
| `resistance` | 0.85–1.25 | 0.25–3 | Battery and wiring resistance in Ω |
| `rollerRpm` | 0.98–1.02 | 0.5–1.5 | Shaft angular speed, equivalently tread speed divided by radius in rad/s |
| `rollerGrip` | 0.92–1.08 | 0–2 | Direct tread friction against a piece |
| `rollerStiffness` | 0.90–1.10 | 0.25–3 | Radial spring rate per wheel in N/m |
| `rollerRadius` | 0.98–1 | 0.8–1.2 | Working radius in m, tread speed in m/s and inverse scaling of pull in N |
| `railOffset` | −0.0008–0.0008 m | −0.01–0.01 m | Signed bearing displacement per side, positive opens the gap |
| `jointRate` | 0.97–1.03 | 0.5–1.5 | Speed limit in m/s or rad/s, acceleration in m/s² or rad/s² scaled by the square |
| `fieldFriction` | 0.94–1.06 | 0–2 | Surface multiplier for sliding friction |
| `fieldRebound` | 0.97–1.03 | 0–1.25 | Surface multiplier for normal rebound speed divided by impact speed |

### What stays together

- Each static draw averages two uniforms. This gives a triangular distribution with
  its peak at the midpoint of the chosen span. One shared draw relates battery
  voltage to lower series resistance and another relates smaller tread radius to
  lower grip. The correlations are model assumptions of about −0.5 and +0.5.
- A [powered drive](../../shared/physics/drive.ts) uses its own bus and traction
  limits. On a fixed-bus design the closest available quantities are the voltage
  ceiling in V and the maximum force in N. Resistance has no effect there. Current
  limits, gearing and requested speeds stay as designed.
- A follower gets the pace of the joint that drives it. Scaling acceleration with
  the square of speed preserves stopping distance. Stops, goals, poses, feeder
  velocities and shot tables retain their original values.
- Opposing shafts must be parallel, counter-rotating and on the same rigid link.
  Placement follows the shortest radial line to the nearest opposing shaft.
  Shafts on the same link with the same inward sign share the offset. A solid
  cylindrical axle centred and aligned with the shaft moves with it. Unpaired
  shafts, passive guides and the original CAD meshes keep their nominal geometry.
- A field-wide draw and one draw per named stock set each surface multiplier.
  Untagged fixture parts share a separate stock with nominal values of one.
  Robot links explicitly using a stock from the field library share its change.
  The independent world robot default stays unchanged. Check the product of the
  piece coefficient and surface multiplier when calibrating. A surface multiplier
  can exceed one, but a passive contact should return no more speed than it received.

### What changes during a run

`motorDrift` and `gripDrift` take a single peak fractional deviation each. Zero
disables the effect. A smooth cubic joins seeded values with zero slope at both
ends. A common signal affects all shafts on the robot. Each shaft also has a
local signal. These periods describe the spacing of new samples in simulation
seconds, independent of the solver step and drawing frame rate.

| Setting | Starter peak | Accepted peak | Common signal | Local signal |
| --- | ---: | ---: | --- | --- |
| `motorDrift` | 0.012 | 0–0.1 | 60% every 0.8 s | 40% every 0.2 s |
| `gripDrift` | 0.025 | 0–0.25 | 30% every 2 s | 70% every 0.5 s |

The motor factor changes the requested tread speed. The previous wheel speed
is still the starting point for the next contact. Apply the grip factor to the
fresh coefficient for that step. Multiplying the previous step's values would
accumulate a change indefinitely. These signals approximate residual variation
between repeated runs of a mechanism. They do not model motor temperature,
closed-loop control error or battery charge consumption.

## Measure and verify

The [test rig](../../tests/rigid/tolerances.test.ts) feeds identical 0.2 kg balls
at 2 m/s into a horizontal 120 mm gap. Both wheels have nominal 50 mm radius
and 8 m/s tread speed. With static starter settings for seeds 0 through 23,
the simulated exit speed averaged 8.00 m/s with a standard deviation of
0.04 m/s at both 2,400 and 4,800 Hz. Mean peak squeeze fell from 143 N to
139 N at the higher rate. Speed agreed more closely than load in this test.
These are simulated sensitivities for that geometry.

Weigh the loaded robot without game pieces. Log open-circuit voltage and voltage
under a known current to estimate series resistance in Ω from the voltage drop
divided by current. Record unloaded shaft speed, working radius at several angles,
gap under load and wheel force at several compression depths. Use the
[calibration guide](calibration.md) for drop, slide and compression tests.

Repeat identical commands on the same robot before swapping wheels or batteries.
Use differences between assemblies to set static spans. Use the residual drift
within an assembly for the two running amplitudes. Compare two designs across
the same seats and seeds and keep a second batch of hardware or match footage
for validation. Check marginal releases at a higher solver rate as in the
[shooter study](shooter.md).

Run `bun test tests/rigid/tolerances.test.ts` for the
[replay, distribution and physical contact checks](../../tests/rigid/tolerances.test.ts).
