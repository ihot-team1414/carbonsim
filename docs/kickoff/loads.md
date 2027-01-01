# Size an arm or elevator from a move

Run the [load checker](../../tools/kickoff/loads.ts) from the repository root. A pose list or encoder log gives the ideal demand on a fixed chassis. Use [a bench recording](#replay-a-bench-recording) to include chassis motion and [flexible mounts](link-flex.md). The checker estimates the force or torque needed to follow the motion. It leaves the simulation and its control inputs unchanged.

```sh
bun tools/kickoff/loads.ts
bun tools/kickoff/loads.ts --example > lift-case.json
bun tools/kickoff/loads.ts lift-case.json --trace > lift-trace.json
```

The example commands the [kickoff prototype](robot.md) from `floor` to `shoot` at 120 Hz. It **assumes** a 5 kg carriage, a 4 kg arm, one NEO on each joint, estimated centres and inertia, constant gearbox efficiencies, a 25.4 mm drum radius and 180 W of other demand. The [2026 Fuel specification](../../src/2026/fuel.ts) supplies the 0.215 kg ball mass and inertia. The calculation assumes the ball stays rigidly seated throughout the move.

At the floor, holding still takes about 90.4 N of lift force and 14.0 N·m of arm torque. During the move, the example requests about 140 N and 23.3 N·m. Use a single named pose such as `"poses": ["floor"]` to check a static hold separately.

The lift warning occurs at the upper stop. The recorded heights at frames 108–110 are 0.8991658, 0.8997729 and 0.9000000 m. Their second difference gives −5.47 m/s² at frame 109, beyond the nominal 5 m/s² deceleration. This peak depends on the simulator timestep. To inspect it, divide the joint's `accelerationTime` by `dt`, round to the nearest frame index and read that sample and its neighbours. The example's peak lift **force** occurs much earlier, at 0.267 s. Repeating the move at 60, 120, 240 and 480 Hz gave 140.39–140.41 N.

## Try a different reduction

Run the same move with a 12:1 lift reduction. This command intentionally exits 1.

```sh
bun tools/kickoff/loads.ts --example |
  bun -e 'const r = await Bun.stdin.json(); r.model.drives.lift.ratio = 12; console.log(JSON.stringify(r))' |
  bun tools/kickoff/loads.ts - --fail
```

The larger reduction lowers peak motor current from about 26 A to 16 A. It also demands more motor speed. With these assumptions the 7:1 lift stays within the electrical limits and 12:1 first exceeds voltage around 0.217 s. Check simultaneous loads at each instant. The largest mechanical effort, current and voltage can occur at different times.

## Replay a bench recording

```sh
bun tools/kickoff/loads.ts --trial atoll
bun tools/kickoff/loads.ts --trial '?trial=atoll-net&sample=typical&seed=37' --json
bun tools/kickoff/loads.ts --trial pickup.bench.json --example > hardware.json
bun tools/kickoff/loads.ts --trial pickup.bench.json hardware.json --trace > pickup-loads.json
```

`--trial` accepts the same named trials, local `.bench.json` files and bench links as [the trial checker](../../tools/check-trial.ts). Save a run with the bench file button. The replay uses the recorded robot, field, controls and sample settings. It captures the initial state and every physics step, including stops and recovery. A 480 Hz setup contributes four load samples per 120 Hz control interval. Use `--physics-rate 960` to check convergence with the same driver inputs. The report gives the physical interval in seconds as `dt`. The JSON report includes the replay hash and any sample mode and seed under `trial`. Compare `trial.hash` with the `hash` from `bun run check:trial pickup.bench.json --json`.

By default the checker places the replayed robot's `balance.moving` masses at their own centres, including any sampled mass changes. These are point masses. No drives are specified, so electrical feasibility is incomplete and `--fail` exits 1. Edit the output of `--trial … --example` to add inertia and drives. A file or stdin argument in this mode supplies **only** `model` and optional `assumptions`. It replaces the default model. If a design lacks moving balance masses, supply a model covering all its links.

Bench pieces and contacts can change the motion. By default the report uses that motion and the masses in the supplied model. Only add a `model.payloads` entry for an object rigidly attached throughout the interval. To analyse part of a pickup or release, select the appropriate frames in the API below.

### Measure what a piece or an impact adds

Use `--contacts` with a Nominal, Typical or Limits bench recording. Older recordings without a sample mode lack the required reactions. Select a mode, replay the controls and save a new recording before comparing results.

```sh
bun tools/kickoff/loads.ts --trial atoll-algae-high --contacts --swerve --trace > pickup.json
```

In the nominal high Reef pickup, the 1.012 kg ball adds about 9.92 N at the carriage once the robot stops. During pickup the contact contribution alone reaches about 128 N at the carriage and 46 N·m at the arm. The largest contact contribution can occur at a different time from the peak total demand. Inspect `summary.joints[].contactTime` and `peakTime` separately.

- Each contact patch contributes its impulse divided by the tick duration at its own point of application. A rigid grip contributes the reaction to the force and torque actually delivered to the piece. **Do not also add that piece to `model.payloads`.** Leave the dry link masses in place.
- Read the signed contribution in `samples[].joints[].contact` and its absolute peak in `summary.joints[].peakContact`. These are averages over a 1/120 s tick. A shorter impact can have a much higher instantaneous force. Compare several timesteps before drawing conclusions about shock loads.
- `trial.contacts` counts mechanism and free-piece patches and ticks with a rigid grip. The solver can also encounter a flexible multi-body grip or a stop without a resolved impulse. Check `flexibleGripTicks` and `unmeasuredClashTicks`. Either leaves an otherwise passing electrical assessment incomplete. A measured over-limit demand still fails.

### Check a lift while driving

Add `--swerve` to put the four drive motors and the specified joint motors on one battery. It works on saved runs and named trials, including recordings made before this option existed.

```sh
bun tools/kickoff/loads.ts --trial atoll --swerve
bun tools/kickoff/loads.ts --trial '?trial=atoll-l4&sample=typical&seed=37' --swerve --json
bun tools/kickoff/loads.ts --trial pickup.bench.json hardware.json --swerve --trace --fail > combined.json
```

With no hardware file, Atoll's pickup draws about 1,015 W from the drive motors at 0.125 s, taking the bus to 11.25 V. The joint motors remain unassessed. Supply `model.drives` to check the lift and arm during those same ticks. The [prototype regression](../../tests/jointLoads.test.ts) accelerates toward 2 m/s while raising the empty arm from Floor to Shoot. With its balance masses, the example drives and 180 W of other demand, the joint motors alone pass. Together the bus drops to 10.17 V at 0.275 s while the lift needs 10.48 V. The drive motors reach their own peak later, at 0.325 s.

- The checker uses the replayed robot's battery voltage and resistance, including sampled variation. Older fixed-bus robots use the [default battery](power.md#describe-the-load). An explicit `model.battery` overrides either for the electrical check. Reserve `otherWatts` for unlisted loads such as steering, rollers and electronics. **Do not include drive motors twice.**
- Each drive substep uses its own simultaneous wheel voltages and currents. The checker holds the joint demands at the ending frame's values and reports the lowest bus voltage for that tick. The initial frame starts with zero wheel draw. The check leaves the recorded motion unchanged, even when the calculated demand exceeds a limit.
- In JSON, `summary.swerve` gives the battery, peak drive watts, peak time and exceeded wheel controller limits. `summary.peakSupplyTime` locates the combined peak. Divide by `dt` and round to inspect that frame's `power.swerve`, shared `power.busVolts` and individual `joints[].motor` requests in `--trace`.

### Check Atoll's arm ratio

The [Atoll design](../../src/2025/design.json) specifies one Kraken X44 and a 100:1 reduction on the arm. Try the FOC curve with a lossless gearbox to isolate speed and torque demand. This deliberately omits gearbox losses, joint current caps, payload, rollers and the other joint motors.

```sh
bun tools/kickoff/loads.ts --trial atoll-l4 --example |
  bun -e 'const { model } = await Bun.stdin.json()
    model.drives = { arm: { motor: "krakenX44", ratio: 100, efficiency: 1 } }
    console.log(JSON.stringify({ model }))' |
  bun tools/kickoff/loads.ts --trial atoll-l4 --swerve -
```

The recorded 450°/s arm motion reaches 7,500 motor rpm. The FOC curve requests 12.53 V at 3.275 s, above the 12 V terminal limit. The wheels draw zero then, so this particular failure comes from the arm. Repeating with `krakenX44Standard` gives 11.99 V and leaves the overall assessment incomplete. Confirm controller mode and measure actual losses before relying on that margin.

## Supply a design and encoder motion

Edit the case emitted by `--example`. The CLI reads a JSON file or `-` for stdin.

| Field | Meaning |
| --- | --- |
| `robot` | `"prototype"`, an inline RobotSpec, or a robot JSON path relative to the case file. Stdin paths are relative to the working directory. The file reader also accepts a `{ "spec": … }` wrapper. |
| `dt` | Seconds between consecutive samples. Use the simulation or sensor clock. |
| `poses` | Ordered pose names, starting from rest at the first pose. The CLI uses [Mechanism.trace](../../shared/physics/rigid/mechanism.ts) with coordinated motion through the rest. Intermediate waypoints can be rounded. Split moves that hit its 1,200-row cap. |
| `positions` | Alternative to `poses`. One static row or at least three uniformly spaced rows of actual positions, e.g. `[[0.2,0],[0.21,0.01],[0.22,0.02]]`. Each row follows the robot's independent joint order. Omit followers. Use metres and unwrapped radians. |
| `model` | Link properties, assists and electrical hardware described below. |
| `assumptions` | Optional text for the report. Replace the example's assumptions when you change the design. |

## Choose the motion source in TypeScript

The [TypeScript API](../../shared/robot/jointLoads.ts) accepts the same model. For a [Track](../../shared/physics/rigid/track.ts) sampled every 1/120 s, choose an interval within the recording and keep body attachments constant.

```ts
import { jointLoads, jointLoadTrace, recordedJointLoadTrace } from './shared/robot/jointLoads'

const dt = 1 / 120
const frames = Array.from({ length: 121 }, (_, i) => track.robot(0, i * dt))
const recorded = recordedJointLoadTrace(robot, model, frames, dt)
const rigid = jointLoadTrace(robot, model, frames.map((frame) => frame.joints), dt)
const hold = jointLoads(robot, model, { q: frames[0].joints })
console.log(recorded.samples[60].joints, rigid.samples[60].joints, hold.joints)
```

- `recordedJointLoadTrace` takes one static frame or at least three equally spaced `JointLoadFrame` samples. Each needs `joints` in encoder order and `links` with a world `{ position, rotation }` for `base` and every joint, including followers. Both `track.robot(id, time)` and `trial.sample(time).robot` have that shape. Their link poses already include local deflections. Apply offsets only once if reconstructing poses with `mechanismOf(robot).solve(chassis, joints, offsets)`.
- To include the drive, collect the wheel arrays from `trial.repeat((_, wheels) => steps.push(wheels))` in a fresh list each tick. Use that list as the ending frame's `swerve` field and pass `trial.robot.spec` to the evaluator. Each array needs one signed `{ volts, current }` per module. Supply `swerve: []` at the parked start and at least one substep on every later frame, or omit the field throughout. A position track alone cannot distinguish drive effort from contact impulses.
- To include contacts, capture `contactLoads(trial.robot, dt)` from `shared/robot/jointLoads` immediately after each tick. Attach it as `contacts` on that ending frame, with an empty list at rest before the first step. To supply a measured force directly use `{ link, at, force, torque? }` with metres, newtons and an optional free couple in N·m. Use world coordinates on recorded frames and robot coordinates for a single `jointLoads` evaluation. A saved pose track alone cannot recover these forces.
- `jointLoadTrace` reconstructs ideal rigid motion from independent encoders on a stationary base, even on a design with flexible mounts. The recorded and encoder paths share the same encoder speeds, accelerations, spring extensions and drive calculations. A stationary encoder can still require torque while a mount settles.
- `jointLoads` evaluates one operating point. If derivatives are known, pass `{ q, speed, acceleration }` directly. Omitted derivatives are zero.

Use the original sample rate. A three-point quadratic fit estimates encoder derivatives, using the nearest three points at each end. Endpoint speeds can be nonzero even for commands that start and finish at rest. The recorded path takes second differences of each body's world centre of mass (COM) and derives angular velocity and acceleration from successive short quaternion arcs. Keep each link's rotation below half a turn per sample. Rounding, gaps, replay interpolation, position corrections and sudden stops can produce misleading acceleration peaks. Check suspicious samples against the raw trace.

## Define what's moving

- Give **every moving link** at least one `model.moving` entry, including cascades and geared followers. Each entry is `{ link, mass, at }` with kg and a link-local COM in metres. Multiple parts can share a link. Use zero mass for an intentionally massless frame. These masses are included in `RobotSpec.mass`. The balance stays on the chassis.
- Use `model.payloads` for additional bodies such as game pieces. Supply the piece's COM in the carrying link's coordinates. A pocket origin works only if the piece is centred there. Split a run at transfers, pickups and releases.
- Each entry can include `inertia: [Ix,Iy,Iz]` in kg·m² about its own COM and `rotation: [x,y,z,w]` for the principal axes in the link. Without a rotation those axes align with the link. Without inertia the model uses a point mass and still includes its lever arm. Do not add the parallel-axis term to the input.
- `model.gravity` defaults to `[0,-9.80665,0]` m/s². Recorded link traces use **world axes**, so chassis pitch and roll already affect the projection. Encoder traces and single points use **robot axes**. Rotate gravity into those axes for a slope. A single point can also include `baseAcceleration` in m/s² excluding gravity, `baseOmega` in rad/s and `baseAlpha` in rad/s². Supply inertial vectors in robot axes at that instant. Positive simulator yaw is about −Y.
- Optional `model.springs` entries use joint IDs, including followers. Positive assist equals `preload + stiffness × (rest − q)`. Use N, N/m and m on a slide or N·m, N·m/rad and rad on a pivot. For a constant-force spring set stiffness and rest to zero and give its signed preload.

The ideal calculation uses the simulator's rigid link poses and includes tangential, centripetal and Coriolis terms. Both paths transfer `m(a − g)` and the rotational moment `Iα + ω × (Iω)` through the physical parents. Each driven axis and pivot come from its actual parent frame. A mount that translates after its joint changes the moment arm from pivot to COM. Its rotation also changes the axes of its children. The deflection is already present in the motion, so adding the mount's internal spring force again would double count it. Virtual work reflects each local effort through its signed follower ratios to the driving coordinate. A carriage at twice the driven speed contributes twice its weight and four times its mass to the drive's acceleration load.

## Size the drive and interpret the result

`model.drives` maps **independent** joint IDs to [transmissions](power.md). The reduction `ratio` is motor turns per gearbox output turn. For a slide, provide `drumRadius` in metres and optional `reeving` in metres of cable per metre of that driven coordinate. A two-part tackle has `reeving: 2`. Its drum needs half the torque and twice the speed for a given joint force and speed. Account for each stage once. If RobotSpec already represents a cascade with `follows`, measure reeving at the driven stage.

Each sample reports signed `effort = gravity + inertia + contact - spring` in N or N·m. The contact term is the effort needed to oppose the applied external loads. Multiply by signed joint speed to obtain mechanical watts. Negative watts indicate backdriving. The powertrain evaluates all configured motors together on `model.battery`. Include only unlisted electrical demand in `battery.otherWatts`. Controller currents are per motor. Omitted `currentLimit` and `supplyLimit` settings go unchecked. A source overload has no steady bus voltage, so treat the returned bus value as the collapse boundary.

- `--json` includes the model and summary of absolute peaks. `--trace` also includes signed samples, per-motor requests, exceeded electrical limits and battery demand.
- `summary.feasible` concerns **electrical limits only**. It is true when every joint drive is specified and all requested checks pass. A battery or controller failure makes it false, even with incomplete coverage. Otherwise missing joint drives or incomplete requested contact measurements leave it null. `--fail` exits 1 on false or null. Invalid input exits 2. The default reports results without failing on an exceeded limit.
- `speedExceeded` and `accelerationExceeded` compare measured peaks with the independent joint's nominal motion limits separately. The checker never clips the requested trajectory.

Before choosing hardware, weigh each assembly, check the COM and inertia against CAD, measure cable travel per output turn and record current, bus voltage and position during holds and moves with known payloads. Retest with a low battery and the drivetrain working. The model excludes unresolved shock peaks, backlash, joint friction, cable stretch, changing drum radius and reflected motor or gearbox inertia. Electrical feasibility alone does not establish structural strength, thermal endurance, grip or [tip resistance](stability.md).

Run `bun test tests/jointLoads.test.ts` for analytic mechanisms, rigid and flexible prototype recordings, independent CAD-link kinematics on Team 2910, directional flex on Atoll, a bench replay and a shared-battery overload.
