# Team 1414 simulation library

Both games import TypeScript directly from this folder. The package is private and has no dependency on either season. Run the physics and planning modules in Bun without loading WebGL. The browser modules use React and Three.js. Icons are drawn on one 20-unit grid in [icons.tsx](ui/icons.tsx). The interface uses KMR Waldenburg when available, with Inter bundled through Vite as the fallback. This is a source package. It has no publish or compile step of its own.

## Choose a starting point

| Module | Shared responsibility | Supply from the game |
| --- | --- | --- |
| [sim](sim/index.ts) | Fixed stepping, simulation and period clocks, seeded draws, delayed centre samples, occlusion and short-horizon forecasts | Sensor positions, visible game pieces, identity slots and field bounds |
| [physics](physics/index.ts) | Four-module swerve kinematics, motor and acceleration limits, swept walls, square bumper impulses and friction | Mass, bumper size, geometry and control requests. Override hardware with `swerveDrive` if needed |
| [planning](planning/index.ts) | Rate ranking, feasible alternatives, weighted A*, box inflation, visibility routing and time parameterization | Objectives, legal poses, margins, mechanism state space and the policy for changing plans |
| [view](view/index.ts) | Mesh decoder, materials, renderer, lights, cloth, cameras, planned paths, reflections, fading bumper forecasts and traffic bodies | Assembly groups, pivots, field fixtures, lighting inputs and camera targets |
| [multiplayer](multiplayer/room.ts) | Seat ownership, neutral inputs on stale connections, name handling, invite IDs and [regional selection](multiplayer/regions.ts) | Match duration, control packets, lineups and authoritative scoring |
| [ui](ui/index.ts) | Score display, camera menu, controls panel, playback and season links | Score interpretation, mechanism readouts, keyboard bindings and touch commands |
| [cad](cad/assembly.py) | Python STEP traversal, component extraction, mesh batching, occlusion and gzip format | The assembly selection, part IDs, simplification and calibration for each robot |

Take the [2024 game](../src/2024/game.ts) as the smallest complete example. Carbon keeps its own stage and replay system in [contacts.ts](../src/2023/contacts.ts). It uses the same motor, integration, wall and contact functions as Encore, with extra checks for the arm load and the charge stations.

## Interface components

Both seasons use the themed [shadcn/ui primitives](ui/components/index.ts). Import controls from `shared/ui/components`. [Theme tokens](ui/theme.css) and the Tailwind Vite plugin are shared with the portable builds. Utilities are generated for the component sources only, with preflight disabled to preserve canvas and instrument sizing. Keep season layouts in the season UI stylesheets. The native select and table variants keep their original DOM structure so the adapters can bind by ID. Surfaces are black over the field by default. Add the `paper` class to a menu, guide or poster and every token inside it resolves to the light set. `--signal` marks the main action and the current selection. Color is reserved for alliances and game pieces. After adding a primitive, check the [registry aliases](../components.json), component exports and both Vite builds.

## Drive a new body

Run this from a file at the repository root with Bun. Field axes are X/Z in metres, Y points up and positive yaw turns +X toward +Z. A body owns its measured pose and velocities. Commands use field m/s and rad/s.

```ts
import { DriveWorld, stop } from './shared/physics'
import { STEP_SECONDS } from './shared/sim'

const field = new DriveWorld({
  bounds: [0, 16, 0, 8],
  obstacles: [[7, 9, 3, 5]],
  segments: [[14, 8, 16, 7]],
})
const robot = { x: 1, z: 1, yaw: 0, mass: 52, half: 0.45, ...stop }
for (let i = 0; i < 180; i++) {
  field.step([robot], [{ vx: 3, vz: 0, omega: 0 }], STEP_SECONDS)
}
console.log(robot.x, robot.vx)
```

1. Define field faces once. Physics accepts unexpanded boxes, straight segments and rotated square obstacles. Each entry in `oriented` gives the center, yaw and half-width in metres. `FieldContacts.backed` checks whether a nearby physical face opposes a given push direction using the solver’s own contact normals. For planning, inflate obstacles for the heading envelope before calling `shortestPath`. Check the rounded path against the field. A timed path takes normalized progress from 0 to 1. Reject nonfinite durations and handle stops before dividing by time.
2. Keep all moving robots in one world step, in the same order as their requests. Give the planner odometry, the scoreboard and delivered observations. Keep future routes and exact unseen poses inside the simulation. The default camera rate is 20 Hz with 80 ms latency. Immediate bumper feedback can use resolved contacts.
3. Use the resulting pose for pickup, discharge and scoring. A selected objective is an intention. Award points when the object satisfies the season's scoring test. A replay should read recorded state without advancing the controller.
4. Register the new page in [Vite](../vite.config.ts), its embedded assets in [portable.mjs](../tools/portable.mjs) and the source folder in [package.py](../tools/package.py). Check the package boundary and both existing games with `bun test --timeout 100000 tests`. Run `bun run build` to produce static and offline artifacts.

The package exports are listed in [package.json](package.json). For a separate project, use a local directory dependency on this folder with a TypeScript-capable bundler. Install the optional peers for the modules you use. Local seat allocation and name handling can run by themselves. Some of the shared shaders and styles already know about specific piece shapes or scoreboard widgets. Extend those at the rendering boundary when a new game needs a different shape.

## Follow a live route

[rollingPath](planning/trajectory.ts) uses the same spatial fit and vector acceleration budget as `timedPath`. Supply `velocity: [vx, vz]` and optionally `exitSpeed` in m/s for a moving handoff. Sample `at(seconds)` up to `duration` to get `{ x, z, vx, vz }` in field coordinates. A stationary route or a rejected span returns `undefined`. Pass a `spanClear` predicate to check the complete cubic hull against obstacles and field bounds.

[trackTranslation](planning/tracking.ts) combines velocity feedforward and bounded position correction. When targeting a sample one control step ahead, pass the step duration as the third argument. The game owns progress, replan timing and local overrides. A `DriveWorld` impact includes `nx, nz`, the unit normal from the first body toward the second. Use the opposite sign to unload the first body. The center of pressure can be off to one side.

## Render another season

- Call [createStage](view/renderer.ts) with the field center, surface lighting shader and orbit limits. It owns the renderer, venue lights, camera, controls, station lock and final render pass. Pass `hall` to set the side of the blue curtain wash and to ground a scoring table. The game supplies the arena meshes, materials from [model](view/model.ts) and [fieldMaterials](view/fieldMaterials.ts), optional reflections and local lights. See [Carbon](../src/2023/renderer/scene.ts) and [Encore](../src/2024/renderer/scene.ts).
- The [finish pass](view/finish.ts) adds room-scale ambient occlusion, contact shading and lens bloom, then tone-maps once. Values above about 1.3 in linear light glow, so keep field surfaces below that and use brighter colours for lamps. `?quality=low` skips the occlusion, bloom and traced local light. Extend a material with [layerShader](view/cloth.ts), which keeps earlier shader changes and gives the result its own program key. `drape` and `foam` use it for bumper covers and Notes.
- [ChassisSway](view/sway.ts) leans a robot from its recorded velocity in simulation time. It is presentation only. Never copy the lean into a body or a recording.
- Describe driver bays with [driverStations](view/stations.ts), and add human-player eye points, targets and near planes in the game. [2023](../src/2023/renderer/stations.ts) and [2024](../src/2024/renderer/stations.ts) have opposite alliance directions. Register the list with [cameraMenu](ui/chrome.ts), apply the optional `station` query after scene setup and skip tracking and orbit updates while locked.
- Give [FieldInk](view/predictions.ts) the bumper half-extents, bounds and optional terrain height. Supply the delivered estimate, the roster in track order and any decision markers. Each moving robot gets a single fading band whose width follows the bumper orientation.
- Use [DriveRibbon](view/trails.ts) for the rounded speed strip. [Carbon](../src/2023/renderer/trails.ts) splices the issued preview onto measured motion. [Encore](../src/2024/renderer/thoughts.ts) calls `plan` with the current pose and speed, remaining waypoints, acceleration and requested speed. Include `plannedSpeed` in m/s on timed waypoints. The strip estimates a speed profile for untimed commands.
- Connect keyboard and touch buttons through [driveController](ui/controller.ts). Translate the held inputs into season-specific commands and clear them on blur or takeover. Publish a display snapshot with [score](ui/Scoreboard.tsx) to update the React scoreboard. [Tools](ui/Tools.tsx) provides the shared station menu and speed picker. The season determines when a score is earned and which events count as cycles.
