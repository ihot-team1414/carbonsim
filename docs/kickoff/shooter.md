# Size an opposed-wheel shooter

Use this trial to choose gaps and wheel speeds to test on a physical rig. Two driven wheels
accelerate a loose ball in [RigidWorld](../../shared/physics/rigid/world.ts). The trial measures
the release and checks whether the whole ball clears a thin opening. Each setting starts
with fresh wheels at speed. The trial makes no changes to any season.

Run from the repository root with Bun.

```sh
bun tools/kickoff/shooter.ts
bun tools/kickoff/shooter.ts --speed 8 --angle 60 --gap 0.100,0.114,0.120,0.127,0.130,0.140,0.150 --verify-rate
bun tools/kickoff/shooter.ts --speed 8 --angle 60 --differential=-4,0,4 --json
```

## A first choice for the test rig

The test stand uses the [2026 FUEL model](../../src/2026/fuel.ts) and its own pair of
flywheels. The ball is 150 mm in diameter
and 215 g, the midpoint of the specified mass range. Two 102 mm wheels with 50 mm treads
sit at a midpoint height of 411 mm. The feeder delivers the ball at 2 m/s. The target is
a circle inscribed in the [Hub opening](../../src/2026/measurements.ts), 529.971 mm in
radius at a height of 1.8288 m, 4 m downrange. It checks descending shots.

**Try a 120 mm gap first** among the seven settings below. At a mean tread speed of 8 m/s
and 60° elevation the upper wheel runs at 7.65 m/s and the lower at 8.35 m/s. The second
command above gave these **simulation estimates**. Peak load is the larger of the two
shaft loads. Positive margin means room to spare at the rim.

| Gap (mm) | Peak (N) | Exit (m/s) | Spin (rad/s) | Descending X (m) | Margin at 2,400 Hz (m) | Margin at 4,800 Hz (m) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 175.1 | 8.252 | 6.73 | 4.273 | +0.161 | +0.095 |
| 114 | 122.9 | 8.129 | 5.45 | 4.120 | +0.313 | +0.288 |
| 120 | 97.8 | 8.084 | 5.35 | 4.066 | +0.367 | +0.358 |
| 127 | 70.3 | 7.739 | 2.08 | 3.666 | +0.094 | −0.021 |
| 130 | 59.3 | 6.981 | 2.02 | 2.791 | −0.801 | −0.892 |
| 140 | 26.5 | 4.253 | 2.24 | — | No crossing | No crossing |
| 150 | 0 | — | — | — | No squeeze | No squeeze |

Only three settings clear at both rates. The wider gaps reduce normal load until traction
limits the shot. The 127 mm result changes sign when the step halves. A 9,600 Hz run also
missed by 67 mm there, while the 120 mm gap retained 351 mm clearance. Check marginal
results with finer steps and actual shots before fixing the axle spacing. Counts describe
the tested grid. They give no probability of scoring.

## Supply a new ball and rig

```sh
mkdir -p output
bun tools/kickoff/shooter.ts --example > output/shooter.json
# Edit the dimensions and estimates, then sweep a Cartesian product.
bun tools/kickoff/shooter.ts output/shooter.json --speed 7,8,9 --angle 55,60 --gap 0.11,0.12 --verify-rate --json
```

The editable JSON has a `setup` and a `sweep`. Use SI units except for angles in degrees.

| Input | How to measure or choose it |
| --- | --- |
| `setup.ball` | One centred spherical [PieceSpec](../../shared/physics/rigid/types.ts). Enter radius in m, mass in kg and three equal moments in kg m². Start at 0.4 mr² for solid foam or 2 mr²/3 for a thin shell. Recalculate all three when dimensions change. |
| `ball.skin` | Local stiffness in N/m, firming depth in m and relaxation time in s. Use a wheel compression test. Carpet friction and rebound do not determine tread traction. |
| `ball.drag`, `magnus`, `spinDecay` | Quadratic drag force divided by speed squared in N s²/m², dimensionless lift slope and decay rate in s⁻¹. Each omitted term is zero. See [ball flight](../architecture/ball-flight.md). |
| `setup.wheel` | One wheel per shaft. Supply `radius` and `width` in m, `freeSpeed` in m/s at full output and `pull` in N at the tread at stall. Convert shaft RPM to m/s with 2π × radius × RPM / 60. |
| `wheel.material` | Use a [wheel preset](../architecture/materials.md) such as `hardWheel`, or specify both `stiffness` in N/m and `friction` directly. Explicit numbers take precedence. The CLI flag `--wheel hardWheel` replaces both contact values. |
| `setup.height`, `feedSpeed` | Axle midpoint height in m and incoming speed in m/s at first tangency. The ball starts centred with zero spin. |
| `setup.target` | [Aperture](../../shared/game/sensors.ts) in world coordinates. Supply a centre `at`, a unit `normal` in the crossing direction, and either `radius` or a perpendicular unit vector `across` and two half extents `half`. |
| `setup.rate` | Integer 240–9,600 Hz, default 2,400. At a 114 mm gap this example has 42 loaded ticks over 17.5 ms at 2,400 Hz. |
| `sweep` | Four nonempty arrays. `speed` is mean tread speed, `differential` is lower minus upper, `angleDeg` is elevation from +X toward +Y in [0, 90), and `gap` is the unloaded face gap in m. Both wheel commands must lie between zero and `freeSpeed`. Axle spacing is `gap + 2 × wheel.radius`. |

For a vertical rectangular opening 0.8 m wide and 0.5 m tall facing the shooter, set
`target` to `{"at":[4,2,0],"normal":[1,0,0],"across":[0,0,1],"half":[0.4,0.25]}`.
The gap midpoint is at `[0,height,0]`. X is downrange, Y is up, Z is lateral.
Positive Z spin gives backspin.

### Import measurements

The [calibration CLI](calibration.md) can supply the entire ball and both wheel contact
values. This example uses **synthetic** data. Use your own labelled measurements for a fit.

```sh
bun tools/kickoff/calibrate.ts tools/kickoff/examples/calibration.csv --mass 0.215 --radius 0.075 --json |
  bun tools/kickoff/shooter.ts --calibration - --speed 8 --angle 60
```

Pass `--calibration report.json --example` to export the combined setup for editing.
The fitter needs both radius and mass to create a ball. The import keeps your wheel
dimensions, motor limits, feeder, target and sweep. It replaces the previous ball,
including its air model. The report records its source and fitted fields. Measure tread
friction separately, and add independently estimated Magnus and spin-decay terms before
using the result to compare spin. The calibration CSV does not measure those terms.
Supply `--wheel` to keep the calibrated ball and try different wheel stock. This
removes wheel values from the list of applied fits.

## Interpret a result

The [library](../../shared/trial/shooter.ts) takes the same inputs. After
`await loadPhysics()`, call `sweepShooter(setup, sweep)` or
`shootBall(setup, { speed: 8, differential: 0.7, gap: 0.114, angleDeg: 60 })`.

- `--json` returns the inputs, `summary` and every row in `results` in angle, speed,
  gap, differential order. Each command runs at most 4,096 settings. Use `-` for stdin.
- `--verify-rate` repeats at twice the rate, up to 9,600 Hz, and adds `verification.results`
  in the same order. The summary counts settings that pass both. `best` maximizes the
  smaller clearance across the checked rates. `--require-hit` exits 1 if none pass.
  Invalid inputs exit 2.
- `peakLoad` and `minTread` report upper then lower, in N and m/s. `contactTime` counts
  seconds with either wheel loaded. `exit` is the state after the last loaded tick.
  `crossing` interpolates the centre crossing between ticks. Both report time since
  feed, position, velocity, spin in rad/s, speed and elevation. Missing samples are null.
- `no-pinch` means the ball passed without loading both wheels together. `rejected`
  means it backed out or fell before release. `stalled` means no release within 0.5 s.
  A released ball can return to the rig or land before a directed crossing
  (`no-crossing`). The total trial window is 8 s (`timeout`).
- The ball must start fully upstream, cross in the specified direction and emerge
  fully downstream. At signed plane distance d, its slice through the opening has
  radius √(r² − d²). The trial takes a conservative lower bound on the smallest
  edge clearance minus this radius over the intervening segments. This gives
  `crossing.margin` in m. A complete passage with nonnegative clearance is a `hit`.
  Clipping the rim or failing to finish the passage gives a `miss`.

## Check against hardware

The [wheel solver](../../shared/physics/rigid/wheels.ts) shares compression between
wheel and skin and limits traction by grip and available motor pull. Starting at first
tangency makes the feeder and wheels do the work of compression. The shared solver uses
an estimated effective tread mass of 0.2 kg per shaft and a 50 ms ramp to full speed.
It does not resolve current limits, frame flex, custom flywheel inertia or recovery
between shots. The field is empty. The trial ends at the opening or first floor contact,
with no rim bounce, goal depth, guides, robot motion, blocked sightline or scoring rules.

Measure wheel speeds and load during contact. Film a marked ball against a scale to get
exit speed, spin, direction and time through the target. Fit low-spin drag first, then
compare opposite spin at matched release speeds. Check another gap and another batch of
balls without refitting. Record the errors before using the estimates to choose hardware.
Run `bun test tests/kickoffShooter.test.ts` for the [solver and CLI checks](../../tests/kickoffShooter.test.ts).
