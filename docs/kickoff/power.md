# Size a motor and gearbox

Use [powertrain.ts](../../shared/physics/powertrain.ts) to check one instant of a proposed motion.
Give it every motor group running at that instant. It reports the requested motor currents,
terminal voltages, common battery voltage and exceeded limits. A passing point still needs a
hardware test. A failing point tells you which constraint to revisit before cutting parts.

## Run the example

From the repository root, run the [Bun tool](../../tools/kickoff/power.ts), then edit the
generated example to describe your robot.

```sh
bun tools/kickoff/power.ts
bun tools/kickoff/power.ts --example > power.json
bun tools/kickoff/power.ts --json power.json
```

The example requests 78 N·m at 3 rad/s from a two-motor arm, 0.35 N·m at 200 rad/s from a
roller and another 560 W for the rest of the robot. It estimates **11.2 V and 96 A** at the
battery terminals. Each arm motor needs about 42 A stator and 17 A supply. Lower the arm's
`currentLimit` from 60 to 35 and rerun. The arm can now deliver about 64 N·m at that speed.
The requested 78 N·m stays visible alongside the failed stator check.

Use `-` in place of the filename for stdin. The CLI accepts up to 128 groups, exits 0 on a
pass, 1 on a failed limit and 2 for invalid input. JSON keeps full numerical precision so a
second tool can use the results. Round for design decisions.

## Describe the load

The input is `{ loads: MotorLoad[], battery?: Battery }`. Each load describes one output shaft.

| Field | Units and convention |
| --- | --- |
| `motor` | Preset name below or a 12 V curve with `rpm`, `stall`, `amps`, `idle` in table order |
| `count` | Identical motors sharing torque equally, default 1 |
| `ratio` | Motor revolutions per output revolution. A 60 to 1 reduction uses 60 |
| `efficiency` | Gearbox efficiency above zero and at most 1. Combine stages by multiplication |
| `speed`, `torque` | Signed output rad/s and total N·m. Opposing signs mean braking or lowering |
| `currentLimit`, `supplyLimit` | Positive A **per controller**. Omitted limits go unchecked |
| `voltageLimit` | Positive terminal voltage ceiling up to 12 V, default 12 V |

For a drum with radius `r` in metres, use `speed = cableSpeed / r` and
`torque = cableTension * r`. Include reeving, gravity, acceleration, friction, payload and
reflected inertia in the mechanical calculation. The [joint load evaluator](loads.md)
can supply loads for robot motion. A hold uses zero speed and the torque required to support
the load. A stationary, unloaded motor draws zero.

The optional battery object needs `openVolts` in V and `resistance` in Ω for the battery and
shared wiring. The default 12.6 V and 0.015 Ω are the [team drive](../../src/2023/team/drivetrain.ts)
estimates. Set `resistance` to zero for an ideal supply. Set `otherWatts` to simultaneous
positive electrical demand from unlisted axes and electronics, default zero. Count each
load once. For a [bench replay with swerve](loads.md#check-a-lift-while-driving), use
`--trial … --swerve` and leave the four drive motors out of `otherWatts`.

For one joint sample with several drive substeps, call
`powertrain(loads, battery, { drive, steps })`. Use the resolved `drive` from
`driveProfile(robot.drivetrain)` and one array of wheel readings per substep from
`Simulation.step` or `Trial.repeat`. Each wheel contributes `max(0, volts * current)`
from the drive solver. This preserves its braking and fixed-bus motor calculations.
The checker holds the other loads constant and tests each wheel's voltage, stator
current and configured supply limit against the shared bus for that substep.
`swerve.watts` is the largest simultaneous wheel draw. `swerve.usage` and
`swerve.exceeded` cover all substeps. The main bus and joint rows use the largest
draw, which gives the lowest voltage. Steering and rollers still need their own budget.

`brownoutVolts` defaults to 6.75 V, the
[SystemCore default](https://docs.wpilib.org/en/stable/docs/software/systemcore-info/systemcore-brownouts.html).
Use the threshold configured on the robot, or a higher one for design margin. This is an
instantaneous test. It omits shutdown timing, hysteresis and recovery.

## Motor data at 12 V

| Preset and vendor source | Free rpm | Stall N·m | Stall A | Free A |
| --- | ---: | ---: | ---: | ---: |
| [`neo` · REV NEO 1.1, empirical](https://www.revrobotics.com/rev-21-1650/) | 5,676 | 2.6 | 105 | 1.8 |
| [`neo550` · REV NEO 550](https://www.revrobotics.com/rev-21-1651/) | 11,000 | 0.97 | 100 | 1.4 |
| [`neoVortex` · REV NEO Vortex](https://www.revrobotics.com/rev-21-1652/) | 6,784 | 3.6 | 211 | 3.6 |
| [`krakenX60` · CTRE Kraken X60 FOC dyno CSV](https://motors.ctr-electronics.com/assets/motor_data/data_Kraken%20X60%20FOC.csv) | 5,785 | 9.36 | 476 | 3.50 |
| [`krakenX60Standard` · CTRE Kraken X60 dyno CSV](https://motors.ctr-electronics.com/assets/motor_data/data_Kraken%20X60.csv) | 6,065 | 7.16 | 374 | 2.83 |
| [`krakenX44` · CTRE Kraken X44 FOC dyno CSV](https://motors.ctr-electronics.com/assets/motor_data/data_Kraken%20X44%20FOC.csv) | 7,368 | 5.01 | 329 | 3.23 |
| [`krakenX44Standard` · CTRE Kraken X44 dyno CSV](https://motors.ctr-electronics.com/assets/motor_data/data_Kraken%20X44.csv) | 7,758 | 4.11 | 279 | 3.16 |
| [`falcon500` · CTRE Falcon 500, standard](https://store.ctr-electronics.com/products/falcon-500-powered-by-talon-fx) | 6,380 | 4.69 | 257 | 1.5 |

The NEO and NEO 550 values come from [drive.ts](../../shared/physics/drive.ts). The Kraken
presets use field-oriented control (FOC) unless the name ends in `Standard`. The X60 FOC
fit retains the same CSV endpoints as the team drive to reproduce intermediate samples. Stall is a curve
endpoint. Never use stall current as a continuous rating. Check the controller mode and its
[stator and supply limit settings](https://v6.docs.ctr-electronics.com/en/stable/docs/hardware-reference/talonfx/improving-performance-with-current-limits.html)
on the actual robot.

## Interpret the result

```ts
import { availableTorque, powertrain, type Transmission } from './shared/physics/powertrain'

const shoulder: Transmission = {
  motor: 'krakenX60', count: 2, ratio: 60, efficiency: 0.85,
  currentLimit: 60, supplyLimit: 40,
}
const battery = { openVolts: 12.6, resistance: 0.015, otherWatts: 560 }
const result = powertrain([{ ...shoulder, speed: 3, torque: 78 }], battery)
console.log(result.feasible, result.busVolts, result.loads[0].exceeded)
for (const speed of [0, 2, 4, 6, 8, 10]) {
  console.log(speed, availableTorque(shoulder, speed, battery))
}
```

- `loads` follows input order. Each row's `speed`, `torque`, `outputWatts` and `gearboxWatts`
  refer to the entire group. The shaft, current, voltage, supply and copper values are per
  motor. The top-level `watts` and `supplyAmps` cover the whole robot.
- `usage` is the largest demand to limit ratio, including the common bus constraints.
  Above 1 the request fails. The solver leaves demands unclipped so you can see the shortfall.
  A row checks that axis and the shared bus. Use the top-level `feasible` for the full robot.
- `availableTorque(transmission, speed, battery, simultaneous)` varies only the named output
  while holding the optional array of other loads fixed. The result is a motoring magnitude
  in N·m. Zero means no torque remains. `null` means even the unloaded shaft and other loads
  cannot run together. Evaluate signed braking requests directly with `powertrain`.

### Physics and calibration

1. The gearbox divides speed by the ratio and multiplies shaft torque by the ratio and
   efficiency when driving. When backdriven, only the efficiency fraction of incoming power
   reaches the motors. A static hold uses the lifting convention. The model omits self-locking,
   stiction and backlash.
2. The shared `dynoMotor` fit uses the free-running current as the intercept of the
   current–torque line. The back EMF is proportional to rpm. The terminal voltage adds
   `I * R`, with effective `R = 12 / stallAmps`. The empirical endpoints only approximate a
   winding. In particular, the NEO fit can predict less electrical input than shaft work plus
   estimated resistive loss. We expose `terminalWatts = volts * current` and conservatively budget
   `supplyWatts = max(0, terminalWatts, shaftWatts + copperWatts)`, where `copperWatts = I²R`.
   This budget can exceed ideal PWM input. Braking never credits the battery with returned energy.
3. All groups share the high-voltage solution of `V = openVolts - resistance * watts / V`
   from the drive solver. Supply A is the budgeted W divided by V. Above maximum deliverable
   power `openVolts² / (4 * resistance)`, `overloaded` and `brownout` become true. No steady
   solution exists. JSON retains the collapse boundary `openVolts / 2` and demand there for
   diagnostics. Ignore these as running values. `batteryLossWatts` is then `null`.
4. Fit common resistance from logged voltage drop divided by current change at similar charge
   and temperature. Compare simultaneous drive and mechanism motions on a fresh and a depleted
   battery. Record bus V, supply and stator A, rpm, payload, cycle time and load position.
   Validate against a different motion from the one used to tune the model.

For heating, accumulate `copperWatts * seconds` per motor to compare duty cycles. To estimate
temperature, pass measured loss W and a fitted model to
`motorTemperature(initialC, lossWatts, seconds, { ambientC, joulesPerDegree, degreesPerWatt })`.
This integrates a single thermal mass with constant loss and cooling to ambient. Estimate K/W
from steady temperature rise divided by loss. Divide the measured cooling time constant by K/W
to get J/K. Fit the same sensor, mounting and airflow you plan to use. A case sensor can lag a
winding considerably. No default thermal parameters or safe run times are assumed.

The [analytic tests](../../tests/powertrain.test.ts) cover catalog and dyno points, shared
voltage, motoring and braking, limit boundaries and thermal response. This offline sizing check
does not change gameplay, enforce gear strength or simulate breaker trips, controller switching,
individual cable drops, battery chemistry or transient brownouts.
