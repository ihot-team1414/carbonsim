# Measure intake deflection during a collision

Add a `flex` entry to a [robot design](../../shared/robot/index.ts) for each joint mount that can bend under load. A sprung mount carries its solids, shell, rollers, pockets, sensors and child links. The driven joint still reports its encoder position. The moving hardware can lag behind the encoder, twist under an off-centre hit and recover as the load comes off. Omit `flex` to keep the existing rigid mechanism.

## Run two extended intakes together

Run the example from the repository root with Bun. The [Swift design](../../src/2022/robot.ts) supplies the actual intake rails, six roller shafts and joint travel. These **illustrative mount properties** are for testing the solver. Replace them with measurements of your own assembly.

```ts
import { loadPhysics, Simulation } from './shared/physics/rigid'
import type { RobotSpec } from './shared/robot'
import { robot as swift } from './src/2022/robot'

await loadPhysics()
const design: RobotSpec = {
  ...swift,
  flex: [{
    link: 'hood',
    mass: 3,
    center: [0.08, 0, 0],
    inertia: 0.12,
    stiffness: 22500,
    damping: 215,
    travel: 0.058,
    angularStiffness: 750,
    angularDamping: 9,
    angularTravel: 0.18,
  }],
}
const sim = new Simulation({ pieces: {}, walls: { bounds: [-6, 6, -6, 6] } })
const a = sim.addRobot(design, { x: 0, z: 0, yaw: 0 }, 'intake')
const b = sim.addRobot(design, { x: 2.6, z: 0, yaw: Math.PI }, 'intake')
const drive = (vx: number) => ({ vx, vz: 0, omega: 0 })
try {
  for (let tick = 0; tick < 220; tick++) {
    const speed = tick < 100 ? 2 : tick < 145 ? -1 : 0
    sim.step([drive(speed), drive(-speed)])
    const compression = (robot: typeof a) => -1000 * robot.deflections[0].displacement[0]
    console.log(sim.world.time, sim.bodies[0].vx, compression(a), compression(b),
      a.clashes[0]?.impulse ?? 0)
  }
} finally {
  sim.free()
}
```

The columns are simulation seconds, the first chassis speed in field X (m/s), each intake's local compression (mm) and the first reported contact impulse (N s). Both robots face forward in their own +X, so both mounts compress along **local −X** even though their field reactions point in opposite directions. The example reaches the 58 mm travel limit. After reversing and stopping, compression returns to zero.

To test a wall, include a solid in `fixtures` at the height of the intake. The drive rectangle in `walls` constrains the bumpers. The [arm contact solver](../../shared/physics/rigid/clash.ts) needs the actual three-dimensional surface. An offset gate level with a roller can twist the intake before any rail hits it.

## Measure the mount

Use a unique non-base joint ID. Measure distances in the link's own axes immediately after its commanded joint motion. If a spring carries an entire assembly, include its children when estimating the moving mass and inertia. These are already part of the robot's total mass.

| Property | Units | Measurement |
| --- | --- | --- |
| `mass`, `center` | kg, m | Effective moving mass and its centre relative to the mount |
| `inertia` | kg m² | Effective rotational inertia about the mount, including the parallel-axis contribution |
| `stiffness`, `angularStiffness` | N/m, N m/rad | Applied force divided by displacement, and applied couple divided by angle |
| `damping`, `angularDamping` | N s/m, N m s/rad | Fit the decay after releasing a small displacement or twist |
| `travel`, `angularTravel` | m, rad | Maximum displacement and rotation **magnitudes** before hard stops |

Apply a known force through the mount or use a force pair for a pure moment. At the example's stiffness, 90 N produces 4 mm displacement and a 0.9 N m couple produces 0.0012 rad rotation. For a damping ratio ζ, start with `c = 2 ζ √(m k)`. Substitute inertia and angular stiffness for the rotational mode. Contact off the pivot supplies a moment as well as a force, so measuring tip travel alone mixes the two.

## Read the response

- `robot.deflections` returns one reading per entry in design order. `displacement` and `velocity` use m and m/s. `rotation` is a right-handed rotation vector in radians and `spin` is its rate. `force` and `moment` are the spring and damper loads transmitted **to the mount**, in local N and N m. They exclude the extra hard-stop impulse. `kinetic` and `elastic` are the relative motion and stored spring energies in joules.
- `robot.link(id)` gives the actual world pose. [Track](../../shared/physics/rigid/track.ts) records the readings alongside encoder positions. A replay can draw `track.robot(id, time).links.hood` directly. A custom recorder only needs `{ link, displacement, rotation }` for each mount as the third argument to `mechanismOf(design).solve(chassis, joints, offsets)`. Apply each local offset once, after the joint and before its children. Positive chassis yaw turns +X toward +Z, about −Y.
- After a single `world.step()`, `robot.clashes` reports the contact point, outward normal, incoming speed and summed normal impulse for each loaded link pair. The point and direction correspond to the fastest contact. For net chassis motion, use `Simulation.step`. Its drive solver and the mechanism use the same fixed clock. A custom drive integrating `RigidWorld` can apply the entire position correction in `robot.shove` and the impulse component in `robot.reaction` divided by the step duration to velocity. The reaction is already included in the pose correction.
- Free pieces load a sprung link through its solids, tread patches and deep compression contacts. The world solves these contacts after moving the hardware, so their impulses reach the spring on the next step. Set `reactions: true` in the simulation spec to record `robot.pieceLoads` and apply the corresponding chassis recoil. Each entry gives the piece ID, link, world contact point and impulse on the robot. Once a grip takes over, use `robot.held` and `robot.grips` to inspect it. Contact impulses alone cannot account for the motion of a held piece.
- For an external contact model, `mechanism.impulse(motion, link, at, impulse, twist?)` queues the reaction on the link for the next step. Use a world point in m, world impulse in N s and an optional free couple in N m s. The solver supplies the lever arm. A contact on a child loads each compliant ancestor once. Avoid applying the same reaction twice.

## Directional stiffness

Supply a scalar to reuse one rate in all directions. For a thin sheet or a tall mast, measure each direction separately. `stiffness`, `damping`, `inertia`, `angularStiffness` and `angularDamping` also accept three numbers in local X, Y, Z order. For example, the middle value of `angularStiffness: [52000, 791, 39000]` lets an upright mast twist about Y much more easily than it bends. The axes follow the joint. Travel limits apply to the magnitude of the displacement or rotation.

If you have [CAD mass groups](stability.md), call `massAtMount(robot, 'L4', 'carriage')` from [the balance helper](../../shared/robot/balance.ts). It reports the combined mass, local centre and three parallel-axis contributions from that subtree. Add each group’s own moments of inertia before sizing the springs. [Atoll](../2025/atoll.md#mast-and-intake-flex) shows one such estimate. A fixed pose is an approximation when children move far from that reference. Cross-axis inertia terms and elastic coupling within a panel require a more detailed model.

## Numerical checks and limits

[LinkSprings](../../shared/physics/rigid/flex.ts) uses independent local translation and rotation springs about the authored equilibrium. A scalar coordinate with position `x`, speed `v`, step `h` and applied impulse `J` advances by backward Euler.

```text
v₁ = (m v₀ + J − h k x₀) / (m + h c + h² k)
x₁ = x₀ + h v₁
E  = (m v₁² + k x₁²) / 2
```

The normal contact solve uses that same inverse mass, together with the chassis translation, yaw inertia and angular leverage of every participating mount. Both robots receive equal and opposite impulses. For example, in the [mixed-mass test](../../tests/rigid/linkFlex.test.ts) a 40 kg robot reaches a parked 80 kg robot at 1.4 m/s. The first 4.58 N s impulse slows the lighter chassis by 0.115 m/s and starts the heavier one at 0.057 m/s. Their mounts compress by 6.0 and 2.8 mm respectively because their stiffness, damping and mass differ.

Each contact is unilateral. A second patch can unload an earlier one. Interior contacts act only on the branches that move relative to each other. Travel stops discard outward velocity and still allow the mount to unload. If a clamped robot drives a slide into a wall, the slide can finish its stroke while the mount has room to give. Once the stops prevent further motion, the slide stalls. The contact solver allows 0.5 mm of overlap for resting contact. Position-only overlap repair stays out of the next acceleration sample.

Mount acceleration comes from successive unloaded joint frames, including chassis pitch, roll, turns and commanded joint motion. The neutral pose includes static sag. Keep the sampling rate high relative to the mount's natural frequency. Backward Euler adds numerical damping, especially on stiff mounts at low rates. This reduced model estimates motion and forces. It does not resolve local beam stress, predict failure, or integrate free chassis pitch and roll. See [joint loads](loads.md) and [stability](stability.md) for related engineering checks.

Run `bun test --timeout 100000 tests/rigid/linkFlex.test.ts tests/rigid/directionalFlex.test.ts`. The tests compare two range sensors with a slide encoder, check rail corners at full extension, resume during contact, and verify that a recorded roller moves with its mount. Unpowered wall and robot crashes run at 60, 120 and 240 Hz. A powered drive, moving fixture or prescribed turn can supply work. The energy checks isolate those inputs.
