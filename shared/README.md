# Team 1414 simulation library

All games import TypeScript directly from this folder. The package is private and has no dependency on any season. Run the physics and planning modules in Bun without loading WebGL. The browser modules use React and Three.js. Icons are drawn on one 20-unit grid in [icons.tsx](ui/icons.tsx). The interface uses KMR Waldenburg when available, with Inter bundled through Vite as the fallback. This is a source package. It has no publish or compile step of its own.

For a new year, use the [kickoff guide](../docs/kickoff/README.md). The [practice gate](../docs/kickoff/example.md) exercises CAD, sensing, moving targets and a real roller launch. The [package exports](package.json) support a headless program that imports only `@ihot/sim` subpaths. Run `bun test tests/shared.test.ts` to check library imports and season boundaries.

## Choose a starting point

| Module | Shared responsibility | Supply from the game |
| --- | --- | --- |
| [game](game/index.ts) | Match validation, stepping, score snapshots and replay. See [Add a season](../docs/architecture/new-season.md) | `Season` and its `GameMatch` factory |
| [trial](trial/index.ts) | Headless robot experiments at 120 Hz, revision checks, saved controls and checkpoints. [Ball drops](trial/drop.ts) at 240 Hz | Robot, pieces, field, initial pose and commands, or a ball, plate material and height. See [Atoll](../docs/2025/atoll.md) |
| [materials](materials/index.ts) | Surface friction, bounce, skin stiffness, roller compliance and finishes | Construction, measured dimensions and overrides. See [calibration](../docs/architecture/materials.md) |
| [sim](sim/index.ts) | Fixed stepping, simulation and period clocks, seeded draws, delayed centre samples, occlusion and short-horizon forecasts | Sensor positions, visible game pieces, identity slots and field bounds |
| [physics](physics/index.ts) | Swerve and motor data, and a fast planar drive model for planners and predicted poses | Mass, bumper size, geometry and control requests. Override hardware with `swerveDrive` if needed |
| [physics/rigid](physics/rigid/index.ts) | Whole robots moved by [motors, tyres and contacts](../docs/kickoff/tipping.md), and game pieces as rigid bodies with soft contact, compliant intake wheels, grips that come from friction, feeders, scoring regions, recording and dents for drawing. See the [physics guide](../docs/architecture/physics.md) | Piece shapes and masses, field colliders, and one `RobotSpec` per robot |
| [robot/prototype](robot/prototype.ts) and [robot/balance](robot/balance.ts) | Generate a lift and arm, convert CAD centroids and check [swept clearances](robot/clearance.ts) | Wheel opening, reach, calibration pose, masses and centroids |
| [physics/stability](physics/stability.ts) | How close a pose and an acceleration come to tipping, without running a simulation | Mass model and drivetrain |
| [physics/structure](physics/structure/frame.ts) and [physics/powertrain](physics/powertrain.ts) | Frame deflection, motor limits and battery sag | Sections, supports, wiring and motor loads |
| [planning](planning/index.ts) | Rate ranking, feasible alternatives, weighted A*, box inflation, visibility routing and time parameterization | Objectives, legal poses, margins, mechanism state space and the policy for changing plans |
| [view](view/index.ts) | Mesh decoder, materials, renderer, lights, cloth, cameras, planned paths, reflections, fading bumper forecasts and traffic bodies | Assembly groups, pivots, field fixtures, lighting inputs and camera targets |
| [multiplayer](multiplayer/room.ts) | Seat ownership, neutral inputs on stale connections, name handling, invite IDs and [regional selection](multiplayer/regions.ts) | Match duration, control packets, lineups and authoritative scoring |
| [ui](ui/index.ts) | Score display, camera menu, controls panel, playback and season links | Score interpretation, mechanism readouts, keyboard bindings and touch commands |
| [cad](cad/assembly.py) | Python STEP traversal, component extraction, mesh batching, occlusion and gzip format | The assembly selection, part IDs, simplification and calibration for each robot |

Start with the [2019 match](../src/2019/game.ts) for the shared viewer and the [2024 game](../src/2024/game.ts) for Encore’s strategy tools. Carbon keeps its own stage and replay system in [contacts.ts](../src/2023/contacts.ts). It uses the same motor, integration, wall and contact functions as Encore, with extra checks for the arm load and the charge stations.

## Interface components

Carbon and Encore use the themed [shadcn/ui primitives](ui/components/index.ts). Import controls from `shared/ui/components`. [Theme tokens](ui/theme.css) and the Tailwind Vite plugin are shared with the portable builds. Utilities are generated for the component sources only, with preflight disabled to preserve canvas and instrument sizing. Keep season layouts in the season UI stylesheets. The native select and table variants keep their original DOM structure so the adapters can bind by ID. All screens use one dark palette, including popovers and dialogs. `--signal` marks the main action and the current selection. Color is reserved for alliances and game pieces. After adding a primitive, check the [registry aliases](../components.json), component exports and both Vite builds.

## Drive a new body

Run this from a file at the repository root with Bun. Field axes are X/Z in metres, Y points up and positive yaw turns +X toward +Z. A body owns its measured pose and velocities. Commands use field m/s and rad/s.

```ts
import { emptyField, loadPhysics, Simulation } from './shared/physics/rigid'
import { atoll } from './src/2025/robots/atoll'

await loadPhysics()
const sim = new Simulation({
  ...emptyField, // carpet. Add a fixture for every wall and frame that can be touched
  pieces: {},
  walls: { bounds: [0, 16, 0, 8], obstacles: [[7, 9, 3, 5]], segments: [[14, 8, 16, 7]] },
})
sim.addRobot(atoll, { x: 1, z: 1, yaw: 0 })
for (let i = 0; i < 180; i++) sim.step([{ vx: 3, vz: 0, omega: 0 }])
console.log(sim.bodies[0].x, sim.bodies[0].vx)
sim.free()
```

1. Define field faces once, and build both the `fixtures` that robots hit and the `walls` that planners use from them. `walls` accepts unexpanded boxes, straight segments and rotated square obstacles. Each entry in `oriented` gives the center, yaw and half-width in metres. For planning, inflate obstacles for the heading envelope before calling `shortestPath`. Check the rounded path against the field. A timed path takes normalized progress from 0 to 1. Reject nonfinite durations and handle stops before dividing by time.
2. Keep all moving robots in one world step, in the same order as their requests. Give the planner odometry, the scoreboard and delivered observations. Keep future routes and exact unseen poses inside the simulation. The default camera rate is 20 Hz with 80 ms latency. Immediate bumper feedback can use resolved contacts.
3. Use the resulting pose for pickup, discharge and scoring. A selected objective is an intention. Award points when the object satisfies the season's scoring test. A replay should read recorded state without advancing the controller.
4. Register the new page in [Vite](../vite.config.ts), its embedded assets in [portable.mjs](../tools/portable.mjs) and the source folder in [package.py](../tools/package.py). Check the package boundary and both existing games with `bun test --timeout 100000 tests`. Run `bun run build` to produce static and offline artifacts.

The package exports are listed in [package.json](package.json). For a separate project, use a local directory dependency on this folder with a TypeScript-capable bundler. Install the optional peers for the modules you use. Local seat allocation and name handling can run by themselves. Some of the shared shaders and styles already know about specific piece shapes or scoreboard widgets. Extend those at the rendering boundary when a new game needs a different shape.

## Add a game piece and a robot

Both are data. This is a whole program: an invented ball, an invented robot, and a pickup that uses nothing but contact.

```ts
import {
  emptyField,
  loadPhysics,
  RigidWorld,
  type PieceSpec,
} from './shared/physics/rigid'
import type { RobotSpec, Roller } from './shared/robot'

// A game piece: a foam ball, 18 cm across.
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.09 } }],
  mass: 0.2,
  inertia: [0.00065, 0.00065, 0.00065], // ⅖mr²
  material: { friction: 0.7, restitution: 0.5 }, // against carpet
  skin: { stiffness: 1500, firm: 0.03 }, // N/m under one wheel, doubled by a 3 cm dent
}
// A robot: two upright shafts on a lift, with a plate behind them.
const shaft = (id: string, side: 1 | -1): Roller => ({
  id,
  link: 'lift',
  at: [0.6, 0.09, side * 0.105],
  axis: [0, 1, 0],
  inward: side,
  radius: 0.03,
  wheels: [-0.03, 0.03],
  stiffness: 3000,
  friction: 0.9,
  speed: 2,
})
const grabber: RobotSpec = {
  id: 'grabber',
  team: 0,
  name: 'Grabber',
  credit: { url: '', terms: '' },
  half: 0.42,
  mass: 50,
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 0,
      max: 1,
      rate: 1.5,
      acceleration: 6,
    },
  ],
  colliders: [
    {
      link: 'lift',
      at: [0.49, 0.09, 0],
      shape: { type: 'box', half: [0.01, 0.06, 0.15] },
    },
  ],
  rollers: [shaft('left', -1), shaft('right', 1)],
  pockets: [],
  poses: { floor: [0], high: [0.8] },
  handles: { ball: ['floor', 'high'] },
}

await loadPhysics()
const world = new RigidWorld({ ...emptyField, pieces: { ball } })
const id = world.add('ball', { position: [1.4, 0.09, 0.02] })
const robot = world.addRobot(grabber, { x: 0, z: 0, yaw: 0 }, 'floor')
robot.intake()
for (let i = 0; i < 240; i++) {
  robot.drive({ x: Math.min(0.85, i / 120), z: 0, yaw: 0 })
  if (i === 140) robot.aim('high')
  world.step()
}
console.log(robot.held.length, robot.grips[0]?.limit, world.get(id)!.position)
robot.eject()
world.advance(0.5)
console.log(world.get(id)!.position)
world.free()
```

- Put the piece in `src/<year>/pieces` and the robot in `src/<year>/robots`. A [STEP file can supply the robot](../docs/architecture/new-robot.md).
- Any robot can meet any piece. To try the ball on the 2023 field, use `{ ...field, pieces: { ...pieces, ball } }` with `field` and `pieces` from [src/2023/pieces](../src/2023/pieces/index.ts). Files in `src/2023` and `src/2024` may not import each other. Mix seasons on the [bench](../docs/architecture/bench.md), or from a tool or a test.
- A hollow piece takes a `cavity`, and drops over any fixture part marked `pin`. A cascade or a geared joint uses `follows`. A shaft that has to turn the other way for some pieces uses `strokes`.
- A piece that bends takes `bends`. Spread `softRing(radius, tube, { young })` or `softRod(length, tube, { young })` into the spec for a foam ring or a pool noodle, or list your own solids and hinges. Draw it with `bindMesh` and `state.bend`. See [Pieces that bend](../docs/architecture/physics.md#pieces-that-bend).
- If the robot cannot hold the piece, first check the gap between its wheels against the size of the piece. The bench shows both, with the force on every wheel.

## Follow a live route

[rollingPath](planning/trajectory.ts) uses the same spatial fit and vector acceleration budget as `timedPath`. Supply `velocity: [vx, vz]` and optionally `exitSpeed` in m/s for a moving handoff. Sample `at(seconds)` up to `duration` to get `{ x, z, vx, vz }` in field coordinates. A stationary route or a rejected span returns `undefined`. Pass a `spanClear` predicate to check the complete cubic hull against obstacles and field bounds.

[trackTranslation](planning/tracking.ts) combines velocity feedforward and bounded position correction. When targeting a sample one control step ahead, pass the step duration as the third argument. The game owns progress, replan timing and local overrides. A `DriveWorld` impact includes `nx, nz`, the unit normal from the first body toward the second. Use the opposite sign to unload the first body. The center of pressure can be off to one side.

## Render another season

- Call [createStage](view/renderer.ts) with the field center and orbit limits. It owns the renderer, venue, lamps, camera, controls, station lock and final render pass. Pass `hall` with the season's baked [photos](../src/2023/renderer/photos.ts) and the side of the blue curtain wash. Await `ready` with your models, then `prepare()` once the scene is complete so its shaders compile side by side. Call `refine()` on frames where nothing changed. The game supplies the arena meshes, materials from [model](view/model.ts) and [fieldMaterials](view/fieldMaterials.ts), optional reflections and local lights. See [Carbon](../src/2023/renderer/scene.ts) and [Encore](../src/2024/renderer/scene.ts).
- [Rig](view/rig.ts) lists the lamps over the field. The [baked carpet light](../tools/look/README.md), the reflections, the visible fittings and the [robot shadows](view/shade.ts) all read it, so change them together. Light on the carpet is 1 in the open middle of the field and the hall is close to black, so use brightness for whatever a driver needs to see. Every `MeshStandardMaterial` picks up the shadows through [underLamps](view/ground.ts). A material that replaces `onBeforeCompile` has to call it. Use `layerShader` instead where you can.
- Pick surfaces from `finish` in [fieldMaterials](view/fieldMaterials.ts): `steel`, `plate`, `machined`, `iron`, `anodised`, `printed`, `rubber` and the field's own. A vertex colour on these is read as how open a corner is to the room, not as paint.
- The [finish pass](view/finish.ts) works like a camera. It adds ambient occlusion, contact shading, depth of field focused on the orbit target, lens glare and a film response with a little grain. A still view keeps collecting samples for clean edges and stops after 40. Values above about 1.3 in linear light glow, so keep field surfaces below that and use brighter colours for lamps. Extend a material with [layerShader](view/cloth.ts), which keeps earlier shader changes and gives the result its own program key. `drape` and `foam` use it for bumper covers and Notes.
- [Quality](view/quality.ts) picks one of four settings without asking the player. It guesses from the GPU name, times the first real frame, then watches the interval between refreshes during play. It steps down after about two slow seconds and tries the better setting again after 12 smooth ones. A setting that fails twice is ruled out for a day. `?quality=high`, `medium`, `low` or `lowest` pins one, and `canvas.world` shows the current one in `data-quality`. Pin a setting when you compare frame times or screenshots.
- [ChassisSway](view/sway.ts) leans a robot from its recorded velocity in simulation time. It is presentation only. Never copy the lean into a body or a recording.
- Describe driver bays with [driverStations](view/stations.ts), and add human-player eye points, targets and near planes in the game. [2023](../src/2023/renderer/stations.ts) and [2024](../src/2024/renderer/stations.ts) have opposite alliance directions. Register the list with [cameraMenu](ui/chrome.ts), apply the optional `station` query after scene setup and skip tracking and orbit updates while locked.
- Give [FieldInk](view/predictions.ts) the bumper half-extents, bounds and optional terrain height. Supply the delivered estimate, the roster in track order and any decision markers. Each moving robot gets a single fading band whose width follows the bumper orientation.
- Use [DriveRibbon](view/trails.ts) for the rounded speed strip. [Carbon](../src/2023/renderer/trails.ts) splices the issued preview onto measured motion. [Encore](../src/2024/renderer/thoughts.ts) calls `plan` with the current pose and speed, remaining waypoints, acceleration and requested speed. Include `plannedSpeed` in m/s on timed waypoints. The strip estimates a speed profile for untimed commands.
- Connect keyboard and touch buttons through [driveController](ui/controller.ts). Translate the held inputs into season-specific commands and clear them on blur or takeover. Publish a display snapshot with [score](ui/Scoreboard.tsx) to update the React scoreboard. [Tools](ui/Tools.tsx) provides the shared station menu and speed picker. The season determines when a score is earned and which events count as cycles.
