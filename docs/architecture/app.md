# Simulator application

[Back to the project](../../README.md) · [Contributor checks](../../AGENTS.md) · [Shared modules](../../shared/README.md)

## From URL to match

Vite builds two entry documents. Each keeps its own metadata, favicon and React root. [Carbon](../../src/2023/ui/entry.tsx) serves `/`. [Encore](../../src/2024/ui/entry.tsx) serves `/2024/`. A plain entry shows [Launch](../../shared/ui/Launch.tsx). Selecting a mode submits a GET form to the same document. Advanced controls use the same parameters as saved simulations. An empty seed requests a random run. An explicit zero is reproducible.

| URL | Screen |
| --- | --- |
| `/?mode=team` | Local Carbon lobby, with an optional online invite |
| `/?mode=team#room=…` | Join the host as a spectator and claim open seats |
| `/?mode=live` | Carbon manual drive |
| `/?mode=lab` | Carbon kinematics, with planning and dynamics available in the toolbar |
| `/2024/?mode=manual&side=red` | Red Encore with live driving after Auto |
| `/2024/?mode=lab&seed=51` | Encore strategy controls and repeatable matchup |
| Either season with `?mode=auto` or a seeded link | Direct simulation, bypassing the launcher |

Season links work on a subdirectory and between adjacent portable HTML files. A full navigation ends the active session. In particular, leaving the host page closes the room. The title artwork uses local renders of each assembly so choosing a mode does not require a running WebGL match.

## Code boundaries

The top level of each year contains its field, rules, game state, perception and control policy. Carbon's 3v3 simulation also has a [team module](../../src/2023/team/game.ts). For shared motion and timing primitives, use [physics](../../shared/physics/index.ts), [planning](../../shared/planning/index.ts) and [sim](../../shared/sim/index.ts). The [dependency test](../../tests/shared.test.ts) scans TS and TSX imports, including dynamic imports and workers.

[Shared rendering](../../shared/view) owns cameras, the mesh decoder, lighting and common materials. [Carbon rendering](../../src/2023/renderer) and [Encore rendering](../../src/2024/renderer) own their rigs, arena models and overlays. Objects in a frame are in world coordinates. The renderer may interpolate or draw a forecast without changing a score, a hit or a sensor reading.

[Runtime](../../shared/ui/Runtime.tsx) loads the solo controller after the React surface mounts. The [Carbon adapter](../../src/2023/ui/runtime.ts) coordinates the live driver, Auto plans, teaching modes, controls and rendering. The [Encore adapter](../../src/2024/ui/runtime.ts) coordinates the match, replay cursor, strategy selection and rendering. These are page-lifetime adapters. A scene is created once and changing a selection keeps it alive. Reload a page when editing its initialization or device bindings.

React components own the menus, forms, charts and readouts. The adapters publish display values using [small external stores](../../shared/ui/store.ts). React reads those values with `useSyncExternalStore`. The [scoreboard](../../shared/ui/Scoreboard.tsx) compares the visible clock second, values and side before publishing. Carbon counts settled pieces and shows cycle pace. Encore shows alliance points and Amp charge. The multiplayer scoreboard uses the host frame and a 135-second clock.

Use [Options](../../shared/ui/Options.tsx) for select menus whose contents depend on a replay, lineup or device list. The browser controller can restore a selection immediately after replacing the options. Keep those synchronous updates off the frame loop. For examples of display data, see [Carbon’s inferred partners](../../src/2023/ui/Alliance.tsx) and [Encore’s field diagram](../../src/2024/ui/FieldDiagram.tsx).

There are still imperative connections. Render loops move SVG playheads and project labels. The adapters bind existing form IDs to simulation commands, write transient telemetry and manage native camera and input devices. Carbon replaces a lesson's controls together when a plan changes and restores keyboard focus. Keep the distinction explicit. For a new panel, expose a typed display snapshot and callbacks, then render its layout and choices in React. Never pass live mutable solver state into a React state updater.

## Multiplayer authority and results

![Carbon start screen, seat selection, in-match coach and final standings](carbon-multiplayer.webp)

The screenshots show one local run with Pilot 14 in the Blue 2 driver seat. Use `ARCADE_SCREENSHOTS=1 node tools/arcade-browser.mjs` after building to capture this flow and both mobile Encore screens.

1. [Team](../../src/2023/ui/team/Team.tsx) creates one [Room](../../src/2023/ui/team/room.ts). Local practice works offline. Creating or following an invite opens [PeerJS signaling and WebRTC](../../shared/multiplayer/peer.ts). A remote player receives an ID from the host.
2. The lobby reads the optional username from browser storage. The host [normalizes names](../../shared/multiplayer/name.ts) and maps each name to the sending channel. The snapshot's optional `players` field lets older hosts fall back to Host or P plus the player number. These names are display labels, with no account or authentication.
3. [Seats](../../shared/multiplayer/room.ts) assigns index `2 * robot` to the driver and the next index to the operator. A browser can hold one of each. An unclaimed role uses AI. Input older than 300 ms becomes neutral. A disconnect releases both seats.
4. [The input loop](../../src/2023/ui/team/runtime.ts) samples keyboard and gamepads. The host [Session](../../src/2023/team/session.ts) applies inputs and advances the game in 1/60 s increments. During play it sends snapshots about every 40–50 ms. A guest may coast a displayed chassis for at most 50 ms. The authoritative positions, clock and scores stay with the host.
5. At the horn the host freezes a copy of the final frame, roster and names. Late departures leave the final table intact. Reset returns to the lobby. Rematch starts a new game with the currently connected seats. Guests see the host's choice. Solo practice retains its looping and previous-cycle behavior. Encore retains its [time-indexed recording](../../src/2024/replay.ts) and [clickable play history](../../src/2024/ui/Dashboard.tsx).

## Extending a season

To add a score category, first calculate it from the year’s game state. Cover the scoring event with a headless test. Store it in the recorded or network frame if it must survive replay or a disconnect. Read the displayed frame in the UI, format the value once, and check a seek or rematch. If it is shared across seasons, pass display values into a shared component and keep rules in the game.

To add a season, start with a headless game, field and rules. Create a renderer consuming a display frame, then add its React entry, setup choices and control adapter. Register the document in [Vite](../../vite.config.ts), add a portable entry and assembly in [portable.mjs](../../tools/portable.mjs), extend the [archive manifest](../../tools/package.py), and add the season to the launch links and import test. Verify paths with the browser checks from [AGENTS.md](../../AGENTS.md).
