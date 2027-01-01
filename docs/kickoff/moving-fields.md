# Move field fixtures under load

Give a seesaw, flapper, barrier or target a `moving: true` [fixture](../../shared/physics/rigid/types.ts)
and one [field joint](../../shared/physics/rigid/articulation.ts) with the same ID. The fixture supplies
the collision geometry and the pose at coordinate zero. The joint starts at rest there. One
`FieldMotion` drives all participating fixtures on the world's fixed clock.

## Drop a ball on a seesaw

Run this from the repository root with Bun. A half-kilogram ball lands 40 cm to the right of the
pivot. Its normal force tips the deck clockwise about +Z. The ball rolls off the lowered end and
the spring begins to return the deck.

```sh
bun - <<'TS'
import { loadPhysics, RigidWorld } from './shared/physics/rigid'
import { FieldMotion, readFieldJoints } from './shared/physics/rigid/articulation'

const fixtures = [{
  id: 'deck', moving: true, at: [0, 0.8, 0],
  parts: [{ shape: { type: 'box', half: [1, 0.03, 0.5] } }],
}]
const joints = readFieldJoints([{
  id: 'deck', type: 'hinge', axis: [0, 0, 1], min: -0.18, max: 0.18,
  mass: 6, inertia: 2, stiffness: 6, damping: 4, friction: 0.05,
}], fixtures)
const ball = {
  body: [{ shape: { type: 'ball', radius: 0.1 } }],
  mass: 0.5, inertia: [0.002, 0.002, 0.002],
  material: { friction: 0.6, restitution: 0 },
  skin: { stiffness: 1200, firm: 0.04 },
}
await loadPhysics()
const world = new RigidWorld({ fixtures, pieces: { ball }, rate: 120 })
try {
  const motion = new FieldMotion(world, joints)
  const id = world.add('ball', { position: [0.4, 1.3, 0] })
  let hitStop = false
  for (let i = 1; i <= 240; i++) {
    const [tick] = motion.step()
    if (tick.limits.min > 0) hitStop = true
    if (i % 60 === 0)
      console.log(world.time, 's', tick.position.toFixed(3), 'rad',
        world.get(id).position[0].toFixed(3), 'm along X')
  }
  if (!hitStop || world.get(id).position[0] <= 1) throw Error('Expected the ball to roll off')
} finally {
  world.free()
}
TS
```

At one second the deck is against the −0.18 rad stop. At two seconds the ball is near
X = 1.54 m and the deck has started rising. This example has no carpet below the deck.

## Specify the motion

Include the array as `joints` alongside `fixtures` in a [field package](../../shared/game/fieldPackage.ts).
If the package includes a mesh, tag every group that moves with the fixture using its `fixture`
ID. For a horizontal sprung barrier with 20 cm travel, attach this joint to a moving fixture
called `gate`.

```json
{
  "joints": [
    {
      "id": "gate",
      "type": "slide",
      "axis": [1, 0, 0],
      "min": 0,
      "max": 0.2,
      "mass": 4,
      "stiffness": 400,
      "damping": 45,
      "friction": 1,
      "restitution": 0.1
    }
  ]
}
```

| Quantity                                    | Slide        | Hinge                              |
| ------------------------------------------- | ------------ | ---------------------------------- |
| Position, `min`, `max`, `rest`              | m along axis | rad about axis, right-hand rule    |
| Velocity                                    | m/s          | rad/s                              |
| Resistance to acceleration                  | `mass` in kg | `inertia` in kg m² about the pivot |
| `stiffness`                                 | N/m          | N m/rad                            |
| `damping`                                   | N s/m        | N m s/rad                          |
| `friction`, `effort`, `contact`, `external` | N            | N m                                |
| `limits.min`, `limits.max`                  | N s          | N m s                              |

Use field coordinates in metres with Y up. Supply a unit `axis` in field coordinates. A hinge's
`pivot` is a field point, defaulting to the fixture origin. Its `center` is the centre of mass in
the fixture's **local** frame, defaulting to [0, 0, 0]. The authored rotation applies to this
offset. Use `inertia = I_center + mass × r²`, where `r` is the perpendicular distance from the
axis to the centre of mass. Both joint types need `mass` for gravity.

The spring acts toward `rest`, which may lie beyond a stop to provide preload. Dry friction
also sets the breakaway threshold. Optional force terms, `rest` and stop `restitution` default
to zero. Restitution is the rebound speed fraction from 0 to 1. For an upward slide, set
`rest = mass × 9.80665 / stiffness` to balance the empty platform at zero. With no friction
and enough travel, a 0.5 kg payload adds 12.26 mm of sag on a 400 N/m spring.

`readFieldJoints(value, fixtures, rate = 120)` checks data before physics starts. Use the world's
actual rate. It accepts up to 256 distinct moving fixture IDs. Stops must be distinct and enclose
zero. Linear coordinates, pivots and centres fit within ±100 m per component, and hinge coordinates
within ±2π rad. The reader rejects unknown keys, hinge-only settings on slides, impossible moments,
nonfinite values and springs too stiff for the given tick rate. It returns fresh data.

## Step, record and resume

For a [Simulation](../../shared/physics/rigid/simulation.ts), create the controller on `sim.world`.
Call `motion.step` once per tick. This example adds a downward 100 N wheel load at a known contact
and a positive 2 N m motor torque. Supply only forces that actually act during that tick.

```ts
const motion = new FieldMotion(sim.world, joints)
const receipts = motion.step(
  [
    { id: 'deck', at: [0.4, 0.83, 0], force: [0, -100, 0] },
    { id: 'deck', effort: 2 },
  ],
  () => sim.step(requests),
)
const saved = { sim: sim.save(), motion: motion.save() }
const copy = new Simulation(sim.spec, saved.sim)
const resumed = new FieldMotion(copy.world, joints, saved.motion)
// Free both simulations when finished.
```

- Each receipt has the joint ID, final coordinate and velocity, projected `external` and `contact`
  loads, and signed stop impulses. A positive `limits.min` or negative `limits.max` includes
  support while pressed against a stop. Divide by `world.dt` for the tick's mean reaction.
- With a bare world, omit the callback and pair `motion.save()` with `world.save()`. Restore
  the host first with the same definitions, joint order and rate. Keep both snapshots from the
  same tick. The controller checks the solved poses on restore. A world snapshot alone omits
  joint velocities. Use structured cloning for the host.
- Render `motion.state(id).pose` after the step. For playback, record each scalar `position`,
  interpolate it between samples and call `motion.poseAt(id, position)`. This follows the pivot
  arc and leaves the live world untouched.

## What the solver models

Before each step the adapter sums the previous step's `world.contacts(piece.id)` normal forces
at their field points. It projects a force onto a slide or projects `(at − pivot) × force` onto a
hinge. It integrates gravity, the spring and losses in two half velocity updates around a position
update, subdividing for stiff springs. At a stop it splits the interval at impact and integrates
the remaining travel after rebound. A series of diminishing bounces on one stop settles after
eight impacts per subdivision. It schedules changed poses with `world.move` and advances the host
exactly once. Avoid a second `world.step`, a batched `world.advance` or a terrain controller
writing the same fixture.

A robot and a jointed fixture share normal impulses during the **same tick**. The impulse
moves the base, loads the link springs when present and translates or turns the fixture at
the contact point. Under load the solver uses an implicit spring and damper step. A stop
absorbs the remaining momentum while pressed. Two robots can push on the same fixture.
Inspect `robot.clashes` for impulses in N s and `tick.contact` for the total signed mean
force in N or torque in N m. A clash across the hinge axis can have zero torque. Avoid adding
the same contact a second time as an external load.

The base can strike a jointed barrier from the side. Wheels
that stand on a hinged or sliding part load it, as on the 2023 charge station. A fixture
moved directly with `world.move` still follows its prescribed path. Its swept surface can
push a stationary mechanism and impart momentum to a free chassis.

Rapier sees the solved surface motion when it advances the pieces. For a free rigid piece
striking one jointed face, the solver measures normal impulse from the change in momentum
after subtracting gravity and applied forces. Above four times the piece’s weight, the piece
and fixture share the impulse according to their effective masses. A flat landing can load
several corners. The solver weights the force and moment at each point by its share of
the load. A soft ball can also apply pressure as the plate rotates. The earlier spring
force and the new hard contact keep their separate directions. Pieces hitting the
same joint together share its inertia. The fixture receives the measured normal load on
the **next tick**, including across a save and restore.

Gripped or bending pieces, pieces held against a moving face by robot contact, and
simultaneous hard contacts with different face normals still use the prescribed-surface
approximation. Tangential reactions do not drive the joint.
Check fast impacts on light fixtures against measurements at the intended tick rate.

Run `bun test tests/field{Motion,Impact,Ball,Face}.test.ts` for load and replay checks.
