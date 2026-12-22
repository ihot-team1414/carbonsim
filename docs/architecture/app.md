# Simulator application

[Back to the project](../../README.md) · [Contributor checks](../../AGENTS.md) · [Shared modules](../../shared/README.md)

## From URL to match

Vite builds three entry documents. Each keeps its own metadata, favicon and React root. [Carbon](../../src/2023/ui/entry.tsx) serves `/`. [Encore](../../src/2024/ui/entry.tsx) serves `/2024/`. [Atoll](../../src/2025/ui/entry.tsx) serves `/2025/`. A plain entry shows [Launch](../../shared/ui/Launch.tsx). Selecting a mode submits a GET form to the same document. Advanced controls use the same parameters as saved simulations. An empty seed requests a random run. An explicit zero is reproducible.

| URL | Screen |
| --- | --- |
| `/?mode=team` | Local Carbon lobby, with an optional online invite |
| `/?mode=team&archive=1` | Browse completed Carbon multiplayer matches |
| `/?mode=team&replay=<uuid>` | Load a recording without joining a live room |
| `/?mode=team#room=…` | Join the host as a spectator and claim open seats |
| `/?mode=live` | Carbon manual drive |
| `/?mode=lab` | Carbon kinematics, with planning and dynamics available in the toolbar |
| `/2024/?mode=manual&side=red` | Red Encore with live driving after Auto |
| `/2024/?mode=lab&seed=51` | Encore strategy controls and repeatable matchup |
| `/2025/?mode=manual&traffic=0` | Drive Atoll alone from the first second |
| `/2025/?mode=lab&seed=1` | Atoll with cycle times and points open |
| Any season with `?mode=auto` or a seeded link | Direct simulation, bypassing the launcher |

Season links work on a subdirectory and between adjacent portable HTML files. A full navigation ends the active session. In particular, leaving the host page closes the room. [FieldBackdrop](../../shared/ui/FieldBackdrop.tsx) loads a local [Carbon](../../src/2023/ui/demo.ts), [Encore](../../src/2024/ui/demo.ts) or [Atoll](../../src/2025/ui/demo.ts) simulation behind the menu. The demo uses a single scene at up to 15 frames per second, respects reduced motion and leaves controllers, sound, networking and recording off. Mode selection works even if the scene fails to load.

## Code boundaries

The top level of each year contains its field, rules, game state, perception and control policy. Carbon's 3v3 simulation also has a [team module](../../src/2023/team/game.ts). For shared motion and timing primitives, use [physics](../../shared/physics/index.ts), [planning](../../shared/planning/index.ts) and [sim](../../shared/sim/index.ts). The [dependency test](../../tests/shared.test.ts) scans TS and TSX imports, including dynamic imports and workers.

[Shared rendering](../../shared/view) owns cameras, the mesh decoder, lighting and common materials. [Carbon](../../src/2023/renderer), [Encore](../../src/2024/renderer) and [Atoll](../../src/2025/renderer) rendering own their rigs, arena models and overlays. Objects in a frame are in world coordinates. The renderer may interpolate or draw a forecast without changing a score, a hit or a sensor reading.

Carbon draws the original meshes immediately. A [worker](../../shared/view/detailWorker.ts) builds lighter index buffers in the background. [Detail selection](../../shared/view/detail.ts) keeps the fine geometry near the camera, switching to a smaller buffer when the estimated error falls below 0.35 pixels. If workers are unavailable, the full meshes stay in use. Only register rigid field fixtures with [staticShadows](../../shared/view/shadows.ts). Shifting or hiding one rebuilds the cached depth map. Robots, charge stations and game pieces cast shadows each frame.

After building, run `node tools/render-benchmark.mjs` to measure the portable six-robot match in Chrome. Compare the same camera, resolution and device. The counts include shadow and postprocessing passes. A display capped at 60 Hz can report a 16.7 ms frame interval even when the GPU finishes earlier.

[Runtime](../../shared/ui/Runtime.tsx) loads the solo controller after the React surface mounts. The [Carbon adapter](../../src/2023/ui/runtime.ts) coordinates the live driver, Auto plans, teaching modes, controls and rendering. The [Encore adapter](../../src/2024/ui/runtime.ts) coordinates the match, replay cursor, strategy selection and rendering. The [Atoll adapter](../../src/2025/ui/runtime.ts) coordinates the match, replay and driver assist, and lets [the clip tool](../../tools/2025/clip.mjs) step the match itself with `?capture=1`. These are page-lifetime adapters. A scene is created once and changing a selection keeps it alive. Reload a page when editing its initialization or device bindings.

React components own the menus, forms, charts and readouts. The adapters publish display values using [small external stores](../../shared/ui/store.ts). React reads those values with `useSyncExternalStore`. The [scoreboard](../../shared/ui/Scoreboard.tsx) compares the visible clock second, values and side before publishing. Carbon counts settled pieces and shows cycle pace. Encore shows alliance points and Amp charge. The multiplayer scoreboard uses the host frame and a 135-second clock.

Use the shared [Select](../../shared/ui/components/select.tsx) for React choices and [RangeControl](../../shared/ui/RangeControl.tsx) for shadcn sliders connected to a runtime. The latter keeps a hidden numeric input for synchronous reads. Write through `setRange` when the simulation moves the thumb. User interactions emit the usual input and change events.

Use [Options](../../shared/ui/Options.tsx) for select menus whose contents depend on a replay, lineup or device list. The browser controller can restore a selection immediately after replacing the options. Keep those synchronous updates off the frame loop. For examples of display data, see [Carbon’s inferred partners](../../src/2023/ui/Alliance.tsx) and [Encore’s field diagram](../../src/2024/ui/FieldDiagram.tsx).

There are still imperative connections. Render loops move SVG playheads and project labels. The adapters bind existing form IDs to simulation commands, write transient telemetry and manage native camera and input devices. Carbon replaces a lesson's controls together when a plan changes and restores keyboard focus. Keep the distinction explicit. For a new panel, expose a typed display snapshot and callbacks, then render its layout and choices in React. Never pass live mutable solver state into a React state updater.

## Multiplayer authority and results

![Carbon start screen, seat selection, in-match coach and final standings](carbon-multiplayer.webp)

The screenshots show one local run with Pilot 14 in the Blue 2 driver seat. Use `ARCADE_SCREENSHOTS=1 node tools/arcade-browser.mjs` after building to capture this flow and both mobile Encore screens.

1. [Team](../../src/2023/ui/team/Team.tsx) creates a [Room](../../src/2023/ui/team/room.ts). Local practice stays in the browser. Creating an invite transfers the initial seats and name to a [regional server](../../server/arena.ts). The browser keeps its local session until the first server snapshot arrives.
2. [The Vercel function](../../api/rooms.ts) selects a region from the creator’s coordinates or selection. An explicit create request starts or reuses one named Vercel Sandbox per region, half hour and server bundle version. The project’s OIDC credentials stay in the function. [The build](../../tools/build-arena.mjs) bundles the Node entry point, WebSocket handling and simulation code into the file included by [vercel.json](../../vercel.json). The VM receives only the code and non-secret launch settings, with outbound network access disabled.
3. An invite fragment carries a random room digest and server name. Guests can only resolve existing servers using the directory. The [client](../../src/2023/ui/team/arena.ts) retries socket startup and temporary interruptions. After joining, it stores the server-assigned identity token in tab session storage. The captain can start, pause and reset. The server maps connections to players, [cleans names](../../shared/multiplayer/name.ts) and sends snapshots. Names are display labels.
4. [Seats](../../shared/multiplayer/room.ts) uses even indices for drivers and odd indices for operators. Inputs expire at 300 ms. A disconnected player immediately goes neutral. After eight seconds, the server frees seats, AI takes over and another connected player can inherit captain controls. Empty rooms pause after eight seconds and close after 90. Each VM runs for up to 45 minutes and accepts up to ten rooms with 16 connections per room. New rooms have at least 15 minutes left. The server checks remaining time before play. A VM crash or expiry ends its rooms. New deployments leave existing invitations pointed at their original server.
5. [The input loop](../../src/2023/ui/team/runtime.ts) samples keyboard and gamepads. The [Session](../../src/2023/team/session.ts) advances in 1/60 s increments. During play the server sends roughly 30 updates per second, including input acknowledgments and heading references. [Prediction](../../src/2023/team/prediction.ts) replays at most 180 ms of steering on the local display, backing off around other robots, impacts, assist and stale packets. Replay, scoring, rumble and coaching use the authoritative frames.
6. At the horn the simulation freezes the final lineup and [results](../../src/2023/team/results.ts). The server sends the compressed tape to the captain and keeps it available for a replacement captain until publication or reset. Rematch starts a new game with the current seats. Solo practice and Encore retain their own clocks.

### Input, motion and connection checks

[Stick response](../../shared/sim/gamepad.ts) converts raw axes into field commands. [Browser preferences](../../shared/ui/gamepad.ts) apply across Solo drive and multiplayer. [Controller assignments](../../src/2023/ui/team/controllerSettings.ts) keep browser device identities separate from the server’s seats. Only send controls for occupied roles. A replacement socket clears the previous input even if the old socket has yet to close.

[Single substations](../../src/2023/team/chutes.ts) advance once per tick. The cone travels in the existing display piece list after the floor entries until it reaches the wrist. Replays keep the same transfer and miss timing. [Arm compliance](../../src/2023/renderer/team/armFlex.ts) uses measured frames so camera movement and prediction corrections cannot excite the springs. The renderer resets on a seek. Animation never changes the scoring pose.

[Replay compression](../../server/replay.ts) serializes small batches of frames through gzip at the horn. This keeps one room’s recording from blocking the others. After building, use these local checks without creating a Vercel room or posting a public match.

- `node tools/gamepad-browser.mjs` exercises reconnects, changed indices, saved preferences and both solo games in Chrome with synthetic devices and a mock rumble helper.
- `node --experimental-strip-types tools/arena-stress.mjs --rooms=10 --players=16 --seconds=15` checks room joins, server input acknowledgements and snapshot gaps. Use `--rtt=120` to inject round-trip delay or `--full` to run through replay delivery. These measurements exclude real internet conditions and browser rendering.

### Drive coach audio

The simulation supplies the plan. [Commentary](../../src/2023/ui/team/commentary.ts) tracks the followed robot’s motion, assignments and recent speech. During playback, keep calling `choose` with `busy` set so changes are observed. [Audio](../../src/2023/ui/team/sound.ts) checks whether the active cue still applies, then evaluates an optional follow-up against the latest frame after the first clip ends. [Phrases](../../src/2023/ui/team/calls.ts), clip offsets and the audio track must stay in sync. No gameplay data goes to a voice service. Run `bun test tests/teamCoach.test.ts tests/teamEndgame.test.ts` for the coach and scoring checks.

## Extending a season

To add a score category, first calculate it from the year’s game state. Cover the scoring event with a headless test. Store it in the recorded or network frame if it must survive replay or a disconnect. Read the displayed frame in the UI, format the value once, and check a seek or rematch. If it is shared across seasons, pass display values into a shared component and keep rules in the game.

To add a season, start with a headless game, field and rules. Create a renderer consuming a display frame, then add its React entry, setup choices and control adapter. Register the document in [Vite](../../vite.config.ts), add a portable entry and assembly in [portable.mjs](../../tools/portable.mjs), extend the [archive manifest](../../tools/package.py), and add the season to the launch links and import test. Verify paths with the browser checks from [AGENTS.md](../../AGENTS.md).

Atoll reads its joints, poses and speeds from [design.json](../../tools/2025/design.json), the same file its CAD uses. It is the only file outside `src/2025` and `shared` that the season may import. [The Atoll notes](../2025/simulator.md) cover the model, its estimates and the asset pipeline.

## Public match archive

![Driving review with a route map, speed trace, scoring markers and scrubber](carbon-driving.webp)

- **Capture.** The regional server or local room creates one [Recorder](../../src/2023/team/recording.ts) at kickoff. The [session](../../src/2023/team/session.ts) samples every fourth 60 Hz physics tick. The first and last frame plus the intervening samples give 2,026 frames. Pauses add no samples. The recorder clones a display frame without updating the driver's plan. Rematches receive new UUIDs.
- **Attribution.** A roster entry records simulation time, team numbers and occupied seats with match-local IDs and display names. The game logs a play at settlement with its release timestamp. A change at the same tick as release takes effect after the play. Summaries track each uninterrupted seat assignment, splitting on name changes. Distance is integrated along the sampled positions. Peak speed is the highest sampled chassis speed. Neither metric measures controller inputs.
- **Publication.** [matchStore](../../src/2023/ui/team/matchStore.ts) compresses JSON, stages it in IndexedDB and uploads completed games from the captain’s browser. The production Vercel build and the official domain enable public saves over HTTPS. Other builds keep the same file locally. Failed uploads stay queued if storage permits. Never include invite IDs, connection details, spectators or input packets in the recording.
- **Storage.** Deploy [the function](../../api/matches.ts) alongside Vite with a private Vercel Blob store connected as `BLOB_READ_WRITE_TOKEN` in the production environment. Keep this variable server-only. The API makes the recordings and summaries public, with no player accounts. Same-origin uploads send gzip bytes as `application/octet-stream`. [Validation](../../server/validate.ts) limits compressed and expanded sizes, strips unknown fields, checks timeline and score consistency against [the grid rules](../../src/2023/gridPoints.ts), and computes the player summaries. Host telemetry and identities remain self-reported.
- **Reads.** `GET /api/matches` returns up to 12 newest summaries and a cursor for the next page. `GET /api/matches?id=<uuid>` reads the compressed replay. Objects live at `carbon/v1/replay/<uuid>.gz` and `carbon/v1/scores/<reverse-time>-<uuid>.json`. Each write is create-only. If a summary write fails, a retry checks the existing replay bytes before repairing the index. To remove an entry administratively, remove its summary and its recording. Cached replay bytes may persist for a day.
- **Review.** [Archive](../../src/2023/ui/team/Archive.tsx) scrubs by simulation time. A binary search selects the latest recorded frame at or before the cursor. The [same renderer](../../src/2023/renderer/team/view.ts) and HUD receive that frame with the corresponding roster. Playback sends no historical inputs to the room. A live host starting a new match returns guests to the game.
- **Changes.** Update the version, reader and schema together when introducing incompatible frames. Keep existing replays readable. Run [recording tests](../../tests/teamRecording.test.ts) and the offline Chrome checks before deploying. They exercise a real match, controller handoffs, score validation, pointer and keyboard seeking, and loading a saved match after a reload.
