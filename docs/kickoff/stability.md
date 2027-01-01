# Wheel loads, grip and tipping

Use [the stability evaluator](../../shared/physics/stability.ts) to compare braking, cornering and parking on a ramp with the mechanism in different poses. It evaluates a requested instant. It never changes the drive solver, simulates a fall or certifies a design for the field.

## Try a hard stop

Run from the repository root with Bun.

```sh
bun tools/kickoff/stability.ts --payload 0.215 --ax=-8
bun tools/kickoff/stability.ts --pose high --pitch 0.19 --speed 3 --omega 1.5
bun tools/kickoff/stability.ts --pose shoot --ax=-6 --payload 0.215 --json
```

The first command compares five poses on the [kickoff prototype](../../shared/robot/prototype.ts) carrying the mass of one [Fuel ball](../../src/2026/fuel.ts). The assumed lift and arm masses are illustrative. At 8 m/s² of braking the front margin is about **+78 mm in stow** and **−46 mm in high**. Grip demand is about 0.82 in both poses. Raising the lift can make braking tip-limited even with enough tire grip. In the third command the shoot pose has only about 0.44 m/s² of further braking before the front edge.

## Check a design

The [CLI](../../tools/kickoff/stability.ts) reads the same robot JSON and exported configurations as the [robot checker](../../tools/robots/check.ts). Local TypeScript designs are executable, so use only trusted modules. These commands create a new robot and an editable mass model.

```sh
bun tools/kickoff/robot.ts -o robot.json
bun tools/kickoff/stability.ts --example > masses.json
bun tools/kickoff/stability.ts robot.json --model masses.json --pose carry --pose high --payload 0.215 --ax=-6
```

For a robot that carries its own `balance`, omit both `--model` and `--base` to use it. Explicit flags replace the embedded model. For example, run `bun tools/kickoff/stability.ts src/2025/robots/atoll.ts --pose load --pose net --az=-6` to check [Atoll's moving carriage](../2025/atoll.md#repeat-with-different-pieces).

Edit the model for your design. Positions are `[X, Y, Z]` in metres. Masses are kg.

```json
{
  "base": [0, 0.18, 0],
  "moving": [
    { "link": "lift", "mass": 5, "at": [0.18, 0.32, 0] },
    { "link": "arm", "mass": 4, "at": [0.33, -0.09, 0] }
  ]
}
```

- `base` is the center of mass (COM) of all fixed hardware, including battery and bumpers. Fixed mass is `spec.mass − sum(moving.mass)` and must stay positive. Unlisted hardware stays at `base`.
- Each `moving` entry places its COM at `at` in the named link's frame. The [robot solver](../../shared/robot/index.ts) resolves parent links and geared followers at the requested pose. Multiple entries can share a link. Use the same masses and offsets as the joint load analysis. Stability treats attachments as point masses.
- Optional `payloads` use the same shape and **add** to match mass. `--payload KG` adds one more mass at the pocket origin. With several pockets choose a zero-based `--pocket INDEX`. For a piece whose COM misses that origin, put its actual link-local COM in `payloads` and omit the flag. Each listed payload stays rigidly attached through every selected pose.
- Optional `yawInertia` in kg·m² replaces the estimate for the **entire loaded robot** about its COM and the contact plane normal. Supply a separate value per pose if needed. The estimate uses a uniform fixed rectangle spanning the wheel centers, plus each mass's parallel-axis contribution.
- With a single measured whole-robot COM, use e.g. `--base=0.02,0.28,0` in place of `--model`. Only added payloads will move. Use this for the pose where the COM was measured.

Repeat `--pose` to select names or omit it for every named pose. `--json` includes the model, motion, geometry, wheel forces and edge reserves. `--strict` returns exit code 1 when any requested pose is infeasible. Invalid input exits 2. A single unloaded wheel can still leave a feasible three-wheel balance.

## Convert a CAD mass report

Start with the complete match-ready robot at a known pose, including battery, bumpers and wiring. Set `spec.mass` to that total. For every body that moves, export its mass and centre **at the same pose, in assembly coordinates**. Include each body once. Subtracting an inclusive subassembly mass as well as its children counts those children twice.

```ts
import { balanceFromAssembly } from '@ihot/sim/robot/balance'

const balance = balanceFromAssembly(spec, 'floor', {
  center: [0.012, 0.29, -0.018],
  height: 1.05,
  moving: [
    { link: 'lift', mass: 4.1, center: [0.08, 0.42, 0] },
    { link: 'arm', mass: 3.7, center: [0.32, 0.57, -0.03] },
  ],
})
const measured = { ...spec, balance }
```

Use kg and metres, +X forward, +Y up from the carpet and +Z to the right. `height` is the chassis envelope for ground contact. The [converter](../../shared/robot/balance.ts) inverts the pose transforms and subtracts the moving first moments to place the remaining mass. This preserves the measured assembly centre at the calibration pose and lets the bench move each mass with its link. An impossible remainder or a link name missing from the robot fails the conversion. Check a second pose on scales to catch omitted hardware.

## Use in a simulation or an offline sweep

```ts
import { robotStability, stability } from './shared/physics/stability'
import { makePrototype } from './shared/robot/prototype'

const spec = makePrototype()
const fixed = stability(
  { mass: spec.mass, center: [0.02, 0.28, 0], drivetrain: spec.drivetrain },
  { yaw: Math.PI / 2, acceleration: [0, 0, -4] },
)
const loaded = robotStability(
  spec,
  spec.poses.high, // or 'high', or measured independent joint positions in pose order
  {
    base: [0, 0.18, 0],
    moving: [
      { link: 'lift', mass: 5, at: [0.18, 0.32, 0] },
      { link: 'arm', mass: 4, at: [0.33, -0.09, 0] },
    ],
    payloads: [{ ...spec.pockets[0], mass: 0.215 }],
  },
  { localVelocity: [3, 0], omega: 1.5, pitch: 0.19 },
)
console.log(fixed.margin, loaded.edges, loaded.wheels)
```

Chassis coordinates point forward (+X), up from the contact plane (+Y) and right (+Z). Angles are radians. The rotation to world axes is `Ry(−yaw) Rz(pitch) Rx(roll)`, as in [Chassis](../../shared/physics/rigid/mechanism.ts). Positive yaw turns +X toward +Z, positive pitch raises the nose and positive roll lowers the right side.

Supply `acceleration` (`--ax`, `--ay`, `--az`) in world m/s² at the chassis origin, excluding gravity. Supply `omega` in rad/s and `alpha` in rad/s² about the local normal, positive toward the right. For a planned steady curve, `localVelocity: [forward, right]` adds `[−omega × right, omega × forward]` in the plane. `--speed` sets the forward component in m/s. **Omit velocity if the supplied acceleration already includes cornering**, as when differencing measured world velocities. Use measured chassis tilt and actual joint positions for logged samples.

## Read the numbers

| Output | Meaning |
| --- | --- |
| `pressure` | Required center of pressure in chassis X/Z metres. It can lie beyond the wheels. |
| `edge`, `margin` | Smallest signed distance in metres to any edge line. Zero is incipient tipping. Negative means the requested balance is impossible. See `edges` for ties. |
| `edges[].moment`, `accelerationMargin` | Restoring N·m and extra m/s² along the plane **away from** that edge to reach it, with all other inputs held fixed. Front reserve is additional braking for a forward drive. The acceleration reserve is null for zero COM height. |
| `wheels` | Rear left, rear right, front left, front right. Each reports contact X/Z, normal load, tangential `fx` and `fz`, friction limit and remaining friction in N. An unloaded tire has zero force capacity. |
| `frictionLimit`, `frictionMargin` | Combined linear force limit and reserve in N. Spin can overload an individual tire while linear reserve is still positive. |
| `requiredGrip`, `slipping` | Largest demanded force-to-load ratio among loaded tires and whether the allocation exceeds grip. Grip comes from `--grip`, then drivetrain power settings, then an assumed 1. |
| `airborne`, `tipping`, `feasible` | No compressive contact, on or past an edge, and whether the requested instant avoids both conditions and grip overload. No contact gives zero wheel loads, null pressure and margins, and no edge. |

## Model and checks

The four point contacts are the [drivetrain](../../shared/physics/drive.ts) module centers at `(±a, ±b)`. Both wheelbase `a` and trackwidth `b` are **half** spacings. The library defaults to 0.32385 m for `a` and to `a` for an omitted `b`. Measure the modules independently of bumper dimensions.

For each mass at `(x,h,z)`, rotate world acceleration minus gravity into the chassis and add the optional steady-turn term to get `A`. Required ground force is `F = m (A + [−ω²x − αz, 0, −ω²z + αx])`. Gravity is 9.80665 m/s². Balance of pitch and roll moments gives

```text
N  = Σ Fy
px = Σ (x Fy − h Fx) / N
pz = Σ (z Fy − h Fz) / N
```

An edge at distance `d` has restoring moment `N d`. An additional tangential acceleration changes it by `Σ(m h)` times acceleration. On a flat field with centered mass this recovers the familiar forward tipping threshold `g a / h`. Parking nose-up shifts pressure rearward by `h tan(pitch)`.

Four reactions have three balance equations. Equal linear vertical compliance gives the nonnegative loads of least squared norm. For each corner with signs `s,t`, use load fraction `(1 + s u + t v + s t k) / 4`, where `u = px/a` and `v = pz/b`. Choose `k` closest to zero in `[|u+v|−1, 1−|u−v|]` to unload a corner that would otherwise require tension. Past an edge only the displayed reactions use pressure clamped to the footprint. The signed margins preserve the imbalance.

Tangential forces share the requested translation in proportion to load. A couple about the pressure center supplies the remaining yaw moment, minimizing `Σ |F_tire|² / N_tire` over loaded tires. With only one contact an unsupported moment appears as `yawResidual` in N·m and required grip is null. The grip check applies to this allocation. Other control strategies may distribute forces differently.

**Calibration and limits.** Check level corner scales against the predicted total and first moments. With a securely restrained, static robot at a known pitch and no other load path, compare the change in pressure to the grade formula above. Measure grip on the actual carpet and test sensitivity to payload and COM uncertainty. This model assumes four equally compliant modules on one plane, fixed joint positions at the instant of evaluation and negligible chassis pitch/roll dynamics. Impacts, cresting a ramp, suspension travel, rapid arm motion, wheel steering, power limits, sliding trajectories, chassis flex and recovery after lift-off require separate tests. A requested acceleration can exceed available grip before the predicted tip.

Run `bun test tests/stability.test.ts` for analytical checks, corner unloading, a real Atoll follower and payload, and an exported JSON design.
