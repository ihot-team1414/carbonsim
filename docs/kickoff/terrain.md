# Ramps, decks and moving platforms

Use [terrain panels](../../shared/physics/rigid/terrain.ts) for surfaces that a robot can drive over.
Each panel creates one box fixture for tyres, bumpers, arms, pieces and rendering. Change the
dimensions once to move the contacts and the visible solid together. Any other fixture works the
same way: tyres roll on whatever solid is under them, and a high edge stops a bumper.

## Author a crossing

In a [field package](field.md), put the following array in `terrain`. The approach rises 0.20 m
in 1.00 m of horizontal travel and meets the deck at X = −1 m. The exit returns to carpet at
X = 2 m. All three panels span Z = −1 m to +1 m.

```json
[
  {
    "id": "approach",
    "at": [-1.5, 0.1, 0],
    "length": 1.019803902718557,
    "width": 2,
    "thickness": 0.025,
    "pitch": 0.19739555984988078
  },
  {
    "id": "deck",
    "at": [0, 0.2, 0],
    "length": 2,
    "width": 2,
    "thickness": 0.025
  },
  {
    "id": "exit",
    "at": [1.5, 0.1, 0],
    "length": 1.019803902718557,
    "width": 2,
    "thickness": 0.025,
    "pitch": -0.19739555984988078
  }
]
```

| Panel property | Definition |
| --- | --- |
| `id` | Unique fixture name, up to 128 characters |
| `at` | World X/Y/Z of the **top centre** in metres, each within ±100 m |
| `length` | Distance measured up the slope, `hypot(run, rise)` |
| `width` | Distance across local Z |
| `thickness` | Depth below the top, measured along the face normal |
| `yaw` | Optional radians, +X toward +Z, within ±2π |
| `pitch` | Optional radians, positive lifts local +X, `atan2(rise, run)`, within ±π/4 |
| `surface` | Optional contact material name from the field's surface table |

Both angles default to zero. Supply at most 256 panels with dimensions from 0.0002 to 100 m.
An imported package checks surface names against the material catalog and fixture IDs across the
whole field. Remove matching stock from the CAD colliders and mesh before adding a panel. A
duplicate collision body can cause extra contact impulses or an inferred wall across the ramp.

## Use the same geometry in a game

For an imported package, pass the compiled field directly to a trial. For a game, add the panels to
the field's other fixtures:

```ts
import { emptyField, loadPhysics, Simulation } from './shared/physics/rigid'
import { terrainFixtures } from './shared/physics/rigid/terrain'
import { atoll } from './src/2025/robots/atoll'

await loadPhysics()
const sim = new Simulation({
  fixtures: [
    ...emptyField.fixtures!,
    ...terrainFixtures([
      { id: 'approach', at: [-1.5, 0.1, 0], length: 1.0198, width: 2, thickness: 0.025, pitch: 0.1974 },
      { id: 'deck', at: [0, 0.2, 0], length: 2, width: 2, thickness: 0.025 },
    ]),
  ],
  walls: { bounds: [-4, 4, -3, 3] },
  pieces: {},
})
const robot = sim.addRobot(atoll, { x: -3, z: 0, yaw: 0 })
for (let tick = 0; tick < 260; tick++) sim.step([{ vx: 1.2, vz: 0, omega: 0 }])
console.log(robot.chassis.y, robot.chassis.pitch, sim.support(0).phase)
sim.free()
```

A platform that swings or slides under load is a [field joint](moving-fields.md). One that a field
motor drives on a fixed path can use `world.move(id, pose)` every tick, and whatever stands on it
is carried by friction.

## What the model predicts

- Each tyre is a round tread of the drivetrain's `wheelRadius` at its module. It bears on every
  solid it touches, so it climbs a low lip, drops off an edge and leaves the ground over a crest.
- Grip times load limits what each tyre can push, and the motors have to lift the robot up a slope.
  A robot that is too heavy or geared too fast stops or slides back.
- The bumpers and everything else in the robot's `colliders` meet the same solids. Too steep an
  approach catches the bumper, and a sharp crest can carry the frame with the wheels in the air.
- Height, pitch and roll come from those contacts and the robot's mass. Crossing at speed can lift
  wheels or [tip it over](tipping.md).

Tyre stiffness, grip and mass centres are estimates until you measure them. Compare a slow crossing
with the real robot before tuning a fast one.

Run `bun test tests/kickoffTerrain.test.ts` at the repository root for incline, lip, crest,
platform and checkpoint tests.
