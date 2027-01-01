# Score a shot or placement

Use [ScoringSensors](../../shared/game/sensors.ts) in the referee after physics resolves a tick. The sensor observes the solved poses and leaves contact to the actual field and robot solids. A game owns point values, alliance credit, the scoring window and any return mechanism. Keep these referee observations out of robot controls.

| Rule                                                                  | Measurement                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------- |
| A ball must go down through a rim, then trip a lower beam             | A `passage` with two gates in that order                            |
| A piece must stay in a moving tray for 100 ms                         | An `occupancy` with `dwell: 0.1` and the tray fixture ID            |
| A ball must touch a net or another ball touching that net             | An `occupancy` with `contact.fixtures` and `contact.viaPiece`       |
| The final score counts only pieces still in the tray                  | Read `sensors.occupants('tray')` at the buzzer                      |
| A piece must come to rest in a fixed region, possibly clear of robots | Use [RigidWorld.settled](../architecture/physics.md) and a `Region` |

## Run a shot in Bun

Run this from a TypeScript file at the repository root. An 80 mm ball travels 300 mm during one 120 Hz step. It passes both planes between consecutive samples. The second gate gives one goal at approximately 0.0125 s and X = 0.2 m.

```ts
import { ScoringSensors } from './shared/game/sensors'
import { loadPhysics, RigidWorld, type PieceSpec } from './shared/physics/rigid'

const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.04 } }],
  mass: 0.12,
  inertia: [0.0000768, 0.0000768, 0.0000768],
  material: { friction: 0.5, restitution: 0.4 },
  skin: { stiffness: 1500 },
}
const sensors = new ScoringSensors([
  {
    id: 'goal',
    type: 'passage',
    accepts: ['ball'],
    pieceRadius: 'body',
    gates: [
      { at: [0.12, 1, 0], normal: [1, 0, 0], radius: 0.15 },
      { at: [0.2, 1, 0], normal: [1, 0, 0], radius: 0.1 },
    ],
  },
])

await loadPhysics()
const world = new RigidWorld({ pieces: { ball }, rate: 120 })
try {
  world.add('ball', { position: [-0.25, 1, 0], velocity: [36, 0, 0] })
  const events = sensors.sample(world)
  for (let tick = 0; tick < 3; tick++) {
    world.step()
    events.push(...sensors.sample(world))
  }
  console.log(events)
} finally {
  world.free()
}
```

In a [GameMatch](../architecture/new-season.md), construct the sensors once per match from the game's definitions or `fieldPackage.sensors ?? []`. Sample `simulation.world` after adding the starting pieces, then immediately after each `simulation.step(commands)`. Apply each event once in `step`. Keep `score()` safe to call repeatedly. Save the awarded score in the replay.

`sample` returns new events in simulation time order. Ties use piece ID, then sensor definition order. Each event includes `sensor`, `type`, `piece` (the body's ID), `kind`, `time` in seconds and world `position` in metres. Use `event.time` for a cutoff within a tick. A piece can qualify for two different sensors.

## Describe a detector

All distances are metres in X/Y/Z order, with Y up. Each sensor needs a unique `id`. `accepts` restricts piece kinds. The default tests the piece's authored pose origin. Set `pieceRadius` to require a spherical clearance around that origin. An edge fit counts.

For balls that vary in size, use `pieceRadius: 'body'`. This reads the individual specimen's radius from `world.pieceSpec(id)` and uses it for both clearance and default rearm distance. The radius is the ball's unloaded dimension. A ball larger than the opening cannot qualify. Restrict `accepts` to pieces with one spherical solid centred at the pose origin. The detector rejects other shapes in this mode. For a tube, block or deformable assembly, choose a numeric scoring gauge that matches the rule and keep the real colliders in the field.

**Passage.** `normal` is a unit vector pointing through the aperture in the legal direction. Use `[0, -1, 0]` to count downward shots. `at` is the gate centre. Use a circle's `radius` or supply a perpendicular unit vector `across` and `half: [halfWidth, halfHeight]`. A rectangular gate's second axis is `normal × across`.

The piece origin must cross from behind the plane onto or through it. A piece first observed on the plane earns nothing. The detector checks edge clearance and alignment at each crossing. It reports once at the last gate, even if the whole sequence takes one tick. Missing a required gate or backing out across a passed plane cancels progress. After a score, the piece must return upstream of the first plane by `rearm` metres, defaulting to `pieceRadius`. With zero clearance it must still return to the upstream side. Set a larger distance to suppress rebounds.

**Occupancy.** A volume takes an optional centre `at`, optional local quaternion `rotation` and one of `{ type: 'ball', radius }`, `{ type: 'box', half: [hx, hy, hz] }` or `{ type: 'cylinder', radius, halfHeight }`. The cylinder's axis is local Y. The gauge must fit on all sides for `dwell` continuous seconds. At zero dwell, arrival qualifies immediately, including on the first sample. Exiting, losing angular alignment or being held interrupts the visit. An event can occur during a tick even when both endpoints are outside. `occupants(id)` lists only qualified pieces still present, oldest visit first. There is no speed threshold.

**Physical capture.** Add `contact` to an occupancy sensor when a piece must press on a particular surface. This example counts a ball after 100 ms in a basket. The mesh and the rim need separate fixture IDs so that hitting the rim alone earns nothing.

```ts
const basket = new ScoringSensors([
  {
    id: 'caught',
    type: 'occupancy',
    accepts: ['ball'],
    volume: { at: [2, 1, 0], shape: { type: 'box', half: [0.4, 0.3, 1] } },
    contact: { fixtures: ['left mesh', 'right mesh'], viaPiece: true, clear: true },
    dwell: 0.1,
  },
])
```

- `contact.fixtures` names one or more surfaces. Any one can supply the positive force measured by `world.contacts(id)`. A nearby fixture in the solver's 2 cm prediction range supplies no credit by itself. A field package checks every ID against its fixtures, terrain and generated floor. The separate `fixture` option still controls the coordinate frame.
- `viaPiece: true` also allows a single loose piece of the same kind between the candidate and a named fixture. Both contacts must carry load on this tick. The supporting piece can be outside the scoring volume. A third ball stacked on the second gets no credit through that chain.
- `clear: true` excludes a candidate under direct robot contact or roller load, even without a grip. `RigidWorld` supplies solved contacts and each robot's roller loads. A custom sample without `robots` can supply `touching(id)` for conservative robot exclusion. Both flags default to false. A gripped or gated piece can never score or act as the supporting piece.

With `contact`, dwell begins at the first sample that satisfies the volume, alignment and contact rules together. The event uses the time and position of the first qualifying sample at or after the deadline. At zero dwell this is the first valid sample. Losing any condition immediately removes the occupant and resets dwell, even at a fixed pose. The sensor never infers contact or a visit between ticks.

A ball that bounces free and meets the dwell rule again earns a new event. If the score depends on which balls remain in the basket, read `basket.occupants('caught')` at the scoring instant. Each piece appears there at most once.

**Alignment and motion.** In this tray, either end of a tube can point within 10° of the tray's local Y. The tube must stay aligned for the entire visit.

```ts
const tray = new ScoringSensors([
  {
    id: 'tray',
    type: 'occupancy',
    fixture: 'lift',
    accepts: ['tube'],
    volume: { at: [0, 0.12, 0], shape: { type: 'box', half: [0.3, 0.12, 0.2] } },
    pieceRadius: 0.04,
    dwell: 0.1,
    alignment: {
      axis: [0, 1, 0],
      target: [0, 1, 0],
      maxAngle: Math.PI / 18,
      bidirectional: true,
    },
  },
])
```

`axis` is a unit vector fixed to the piece. `target` is a unit vector in the sensor frame. `maxAngle` is in radians. Omit `bidirectional` to require the specified end. With `fixture`, all sensor geometry is local to its pose. `tray.sample(world)` reads the solved transform from `world.fixturePose('lift')`. A queued move takes effect after the physics step. A custom target can supply a current pose explicitly with `tray.sample(world, { lift: currentPose })`. That override takes precedence. A missing pose raises an error. Without `fixture` the geometry is in field coordinates.

## Preserve the history

- A robot grip (including seat zero), a closed feeder gate or removal erases that piece's progress. No crossing bridges a held interval. After `world.open` or spawning a fast piece between steps, sample again at that same time to establish its free starting pose. The next tick can then score.
- Call `sensors.reset(id)` before teleporting a piece, then sample its new pose. Use `sensors.reset()` to restart the clock and clear every piece. Decreasing time without reset or restore is an error.
- Pair `sensors.save()` with `world.save()` and the game's score at the same tick. Restore the world with the same spec and call `sensors.restore(savedSensors)` with identical definitions. The checkpoint contains maps, so use `structuredClone` for copies. It includes previous target and piece poses, gate progress, rearm latches and dwell start times.

## Resolution and checks

For passage and occupancy without `contact`, the detector interpolates translations linearly and rotations along the short normalized quaternion blend used by the simulation. It solves for plane, volume and angular boundaries between the two poses. A rim crossing checks the projected clearance at the instant the origin crosses. Only physical colliders can deflect or compress a ball. A bend, rebound or turn exceeding half a revolution entirely between samples cannot be reconstructed. Sample every physics tick and increase the rate for faster contacts. A skipped render frame has no effect.

Run `bun test tests/scoringSensors.test.ts tests/fieldPackage.test.ts`. The [sensor tests](../../tests/scoringSensors.test.ts) include analytic trajectories, a real blocking wall, a gated release, a three-ball stack, robot and roller loads, and checkpoints during dwell.
