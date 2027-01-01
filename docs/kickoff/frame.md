# Flex an intake or field fixture

Use [FlexFrame](../../shared/physics/structure/frame.ts) for a small frame of slender beams with rigid joints. Bolt a few nodes to the robot or field, add hardware masses and put nodes where loads enter. Each joint has three translations and three small rotations. Run it headless from the repository root.

## Turn a robot carrying a strip

This example spins up to 3 rad/s over 0.2 s while driving at 1.2 m/s. A 120 g end mass rides on a 360 mm strip. The strip is 55 mm high and 6 mm thick, so it bends most easily across the robot. The turn starts toward +Z. The tip lags toward −Z.

```sh
bun - <<'TS'
import { FlexFrame } from './shared/physics/structure/frame'
import { rectangle, structuralMaterials } from './shared/materials/structure'

const dt = 1 / 480
for (const id of ['polycarbonate', 'aluminum6061', 'steel'] as const) {
  const section = rectangle(0.055, 0.006)
  const material = structuralMaterials[id]
  const frame = new FlexFrame({
    nodes: Array.from({ length: 6 }, (_, i) => ({
      at: [0.36 * i / 5, 0, 0] as const,
      fixed: i === 0,
      mass: i === 5 ? 0.12 : 0,
    })),
    beams: Array.from({ length: 5 }, (_, i) => ({ a: i, b: i + 1, material, section })),
  })
  let low = 0, high = 0
  for (let i = 0; i < 0.5 / dt; i++) {
    const t = (i + 0.5) * dt
    const angle = Math.min(Math.PI, t * Math.PI / 0.2)
    const yawRate = 1.5 * (1 - Math.cos(angle))
    const yawAcceleration = t > 0.2 ? 0 : 1.5 * Math.PI / 0.2 * Math.sin(angle)
    const state = frame.step(dt, {
      baseOmega: [0, -yawRate, 0],
      baseAlpha: [0, -yawAcceleration, 0],
      baseAcceleration: [0, 0, 1.2 * yawRate],
    })
    const z = state.nodes[5].displacement[2]
    low = Math.min(low, z)
    high = Math.max(high, z)
  }
  console.log(id, (1000 * low).toFixed(3), (1000 * high).toFixed(3), 'mm')
}
TS
```

The simulated lateral extremes are −18.325 to +5.636 mm for polycarbonate, −0.551 to 0 mm for 6061-T6 aluminum and −0.323 to 0 mm for steel. Halving the timestep changes the largest polycarbonate displacement by less than 0.001 mm. Reversing the signs of the turn and lateral acceleration mirrors the motion. These results depend on the clamp, load and [assumed material properties](../../shared/materials/structure.ts).

## Define the load path

- Each `nodes[i].at` is a rest position in metres in the moving support frame, with +Y up. `fixed: true` locks all six degrees of freedom to that support. All fixed nodes share the same rigid motion. Use a stationary support for a post or rail.
- Each beam runs from node `a` to node `b` along local +X. Project its optional `up` direction onto the section to define local +Y. The default is frame +Y, switching to +Z within about 0.8° of vertical. Local +Z is X × Y. Specify `up` explicitly on angled parts when the roll matters. `rectangle(heightY, widthZ, wall?)` and `roundSection(diameter, wall?)` take metres. Omit the wall for solid stock.
- Half the beam's mass and cross-section rotary inertia go to each end. Optional node `mass` in kg and `inertia` in kg m² add a point payload and diagonal moments about the node, aligned with the support axes. Count each payload once.
- Supply `step(dt, input)` in seconds. Each `loads` entry adds a `force` in N, a `moment` in N m, or both to a `node`. An `offset` in metres adds the couple `offset × force`. Split a member at a contact or attachment point on its span. An offset models a rigid extension from that node.
- Every vector uses support axes. Gravity defaults to zero. Supply `gravity: [0, -9.80665, 0]` for a level robot. `baseAcceleration` is the acceleration of the support origin, excluding gravity. Angular vectors are right-handed, so positive game yaw points along −Y. Use the same origin for node positions and base accelerations.
- At rest coordinate **r** the inertial force is **m(g − a − α × r − ω × (ω × r))**. The rotary load is **−Iα − ω × (Iω)**. These are prescribed base loads evaluated on the undeformed frame. The calculation neglects Coriolis terms from elastic motion and changes in lever arms during flex.
- `step` returns the same snapshot as `state()`. The nodes report positions and displacements in metres, rotation vectors in radians, velocities in m/s and spin in rad/s, all relative to the support. Add rigid motion separately for world contact. `save()` makes a JSON-compatible checkpoint including velocity, permanent set and stress history. `restore(saved)` requires the same mechanical definition.

## Couple a hit back into contact

Probe each point before advancing either frame. Pass the **same** step size and non-contact loads to `contact` and `step`. A probe leaves time and mechanical state unchanged. Give each point a normal in the direction that a compressive contact pushes that body. The optional offset has the same meaning as in a load.

```ts
// The mounts move toward each other along Z. gap is their signed clearance
// at the END of this tick if both strips had stayed straight at rest.
const a = first.contact(dt, { node: 5, normal: [0, 0, -1] }, firstInput)
const b = second.contact(dt, { node: 5, normal: [0, 0, 1] }, secondInput)
// Both tips have rest z = 0. Positive clearance means separation.
const free = gap + b.position[2] - a.position[2] + dt * (a.freeSpeed + b.freeSpeed)
const skin = 5000 // N/m, assumed local compression stiffness
const force = Math.max(0, -free / (a.compliance + b.compliance + 1 / skin))
first.step(dt, {
  ...firstInput,
  loads: [...(firstInput.loads ?? []), { node: 5, force: [0, 0, -force] }],
})
second.step(dt, {
  ...secondInput,
  loads: [...(secondInput.loads ?? []), { node: 5, force: [0, 0, force] }],
})
```

`position` and `velocity` are the current point values. `freeSpeed` is the predicted average normal speed over this step before the new contact load. `inverseMass` is the change in **end** normal speed per N s. Constant force F adds **F × compliance** to the point's normal travel, where **compliance = dt² × inverseMass / 2** in m/N. A fixed wall contributes zero compliance. Include chassis motion and compliance separately if it also responds to the force. Apply the equal and opposite impulse to the interacting body once. Avoid counting a contact already resolved by another solver.

This scalar example assumes one normal contact and a linear skin spring sampled at the end of the step. Multiple simultaneous hits on the same frame influence one another. To include that coupling, probe with the other loads applied and iterate before committing a step. A probe supplies the frame response only. Collision detection, friction, restitution and the rigid bodies remain with the caller.

In the [two-intake check](../../tests/flexFrame.test.ts) the same strips, without tip payloads, close a 12 mm gap at 0.8 m/s relative speed and reverse at 32 ms. At 480 Hz, the polycarbonate bends 20.13 mm and the aluminum 1.39 mm. The tips separate and ring freely. Doubling the rate to 960 Hz changes the impulse from 0.05264 to 0.05322 N s but the peak normal force from 4.83 to 5.59 N. Refine the tick around short impacts before interpreting peak loads.

## Integration and damage

The [beam equations](../../shared/physics/structure/beam.ts) use axial stiffness EA/L, twist GJ/L and Euler–Bernoulli bending about both local axes. For each bending plane the energy is **EI/(2L) × (difference² + 12 × mean²)**. Difference is the end rotation difference. Mean is the average end rotation relative to the chord. Use several elements along a span to resolve distributed weight, curvature and vibration. A useful starting point is 4–8 elements per flexible span and a 480 Hz clock for contacts.

The implicit midpoint step solves **(M + hC/2 + h²K/4) vₘ = Mv + h(F − fₑ)/2**. Then **q′ = q + h vₘ** and **v′ = 2vₘ − v**. The [banded Cholesky factor](../../shared/physics/structure/solve.ts) is reused while the step size and intact members stay unchanged. Number adjacent joints together for a narrow band. The target is small frames of roughly 3–30 members. Rayleigh damping uses **C = massDamping × M + stiffnessDamping × K** with default estimates 3 s⁻¹ and 0.0004 s. Fit these from measured ring-down. An implicit step can stay stable while under-resolving rapid vibrations.

Each beam reports an estimated section stress in Pa. It combines axial stress and maximum bending stress at either end with the torsional shear estimate as **√(σ² + 3τ²)**. Rectangles use the extreme corners, round sections use the resultant moment. Peak torsional and normal stresses can occur at different locations. For a custom section without `torsionModulus`, the fallback is J divided by the larger outer distance.

At the end of a tick, stress beyond the current limit moves part of the deformation into permanent set. The new limit is the old limit plus `hardening` times the trial excess. The default 0.05 is an assumed tangent stiffness ratio. The initial limit is `yieldStress`. The six elastic deformation components scale together to the new limit. Unloading follows the original stiffness. When the corrected peak reaches `ultimateStress`, the member loses its stiffness, damping and stored elastic energy. Its `stress` becomes zero and `peakStress` retains the event. The two endpoint masses remain. A node stays `attached` if any intact path to a fixed joint exists. Detached groups have no support-proportional mass damping. Hand off loose parts to a rigid-body simulation for large rotations, free flight or subsequent collisions.

## Accuracy checks and limits

Run `bun test tests/flexFrame.test.ts`. The analytic cantilever uses a 450 × 20 × 10 mm polycarbonate bar. A 1 N vertical tip force gives **FL³/(3EI) = 1.981 mm**. Self-weight sag is **wL⁴/(8EI) = 0.786784 mm**. The first lateral bending frequency of the continuous beam is **11.044 Hz**. The tests measure vibration from crossings of static equilibrium after a lateral load step at 480 Hz.

| Equal spans | Self-weight sag error | First lateral mode |
| ---: | ---: | ---: |
| 2 | +8.33% | 9.899 Hz |
| 4 | +2.08% | 10.717 Hz |
| 8 | +0.52% | 10.943 Hz |
| 16 | +0.13% | 11.003 Hz |

The field rail check clamps both ends of a 1.2 m 6061-T6 tube with a 20 mm outside diameter and 1.5 mm wall. A 100 N load at the centre gives 3.510 mm of sag, matching **FL³/(192EI)**. Rotating a separate frame and all its loads in 3D preserves stress and energy.

The undamped oblique frame test checks applied work against kinetic plus elastic energy. Over two seconds of free motion relative drift was below 10⁻⁸. With default damping, less than 0.02% of input work remained. The damage test uses a deliberately weak synthetic member so yielding occurs at small rotations. Raising force to 110% of first yield at a 10% tangent stiffness leaves 90% of the initial yield deflection after unloading. The test then breaks the member and verifies free acceleration. A separate redundant support keeps carrying load after one member breaks.

Use this model for relative flex, timing and load-path experiments. It assumes slender members, small rotations, centred sections and rigid joints. It omits geometric stiffening, buckling, transverse shear deformation, plate action, bolt slip, local crushing, fatigue, creep and rate-dependent fracture. Large impact deflections, yielded shapes and fracture timing can be sensitive to mesh spacing and timestep. Check the actual stock, fasteners and mounting against instrumented tests before drawing strength or safety conclusions.
