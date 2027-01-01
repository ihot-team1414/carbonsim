# Working on the simulators

Use Bun at the repository root. Start with [the app map](docs/architecture/app.md) for entry points, UI state and multiplayer, or [the simulator library](shared/README.md) for motion, perception and rendering. The [Carbon walkthrough](docs/architecture/README.md) traces the 2023 Auto cycle.

## Locate the owner

| Change | Start here |
| --- | --- |
| Physics, clocks, estimation, reusable path search | `shared/physics`, `shared/sim`, `shared/planning` |
| Field measurements, rules, robot behavior | `src/<year>` top-level TypeScript. See [Add a season](docs/architecture/new-season.md) and `shared/game` |
| Carbon multiplayer simulation and seat authority | `server/arena.ts`, `api/rooms.ts`, `src/2023/team/game.ts`, `hand.ts`, `session.ts`, `controls.ts` |
| Match setup, human players and scoring for every 2023 mode | `src/2023/pieces/play.ts` |
| How each robot collects and places | `src/2023/pieces/technique.ts`, `tools/robots/practice.ts` |
| Test bench for any robot, piece and field | [Bench guide](docs/architecture/bench.md), `shared/trial`, `src/bench`, `bench/index.html` |
| Contact data, finishes and calibration | [Material guide](docs/architecture/materials.md), `shared/materials`, `shared/view/finish` |
| Shared Three.js code, season models and cameras | `shared/view`, then `src/<year>/renderer` |
| Opponent robots, their joints, CAD and lineup | [New robot guide](docs/architecture/new-robot.md), `src/<year>/robots`, `shared/robot`, `tools/robots` |
| Launch, menus, score, playback | `shared/ui`, then `src/<year>/ui/entry.tsx` and `Simulator.tsx` |
| Lobby, HUD, results, gamepad and audio | `src/2023/ui/team` |
| shadcn/ui components and theme | `shared/ui/components`, `shared/ui/theme.css`, `components.json` |
| Carbon multiplayer archive | `src/2023/team/recording.ts`, `src/2023/ui/team/matchStore.ts`, `api/matches.ts`, `server/validate.ts` |
| Encore replays and strategy display | `src/2024/replay.ts`, `src/2024/ui/Dashboard.tsx` |

Shared modules stay season independent. A game can import its own code and the library. Only the bench may import multiple seasons in the app, and nothing imports the bench. Domain code stays usable from Bun without React or WebGL. A renderer consumes simulation data. The UI connects inputs and subscribes to display values. Check these edges with `bun test tests/shared.test.ts`.

## Run and verify

1. Run `bun install --frozen-lockfile`, then `bun run dev`. Choose a season or use a direct URL such as `/?mode=team`, `/?seed=0&traffic=0` or `/2024/?seed=51&paused=1`.
2. Run `bun run typecheck` and focused Bun tests while editing. Run `bun test --timeout 100000 tests` for the full suite. Some cases simulate whole matches and can take several minutes together.
3. Run `bun run build` before browser checks. It builds the multipage site and all seven portable files. Chrome checks read the build on disk. Rebuild after edits. Node 22.12+ and Google Chrome are needed.
4. Run `bun run test:ui` for the full UI pass or choose one of the focused commands below. The full UI run passes `--loopback` for a local game server between isolated browsers. Run `ARCADE_SCREENSHOTS=1 node tools/arcade-browser.mjs` to save the menus, lobby, match and results under `output/`. `--online` uses Carbon’s live Vercel servers. `--usb` can pulse a physical controller.
5. Check `git diff --check`. Format edited TS, TSX and CSS with `bunx prettier --single-quote --no-semi --print-width 100 --write <files>`. Keep changes to generated assets and large datasets separate from routine refactors.

| Focus | Command |
| --- | --- |
| New matches, replay, gamepads, touch and offline navigation | `node tools/seasons-browser.mjs` |
| Atoll, Reef pickups and placements, Net, Processor, wheel loads, materials and portable Bench | `node tools/bench-trials-browser.mjs` (use `KICKOFF_STEP=1` for a fresh CAD example) |
| Carbon and Encore start pages, identity, results and rematch | `node tools/arcade-browser.mjs` |
| Seats, audio, controller mapping, two browser contexts and seat changes | `node tools/team-browser.mjs --loopback` |
| Regional server, concurrent joins, reconnection and captain handoff | `node tools/arena-browser.mjs` |
| Carbon solo, lab views, grid, offline and subdirectory hosting | `node tools/browser.mjs --full --grid` |
| Encore match loop, scouting, controls and replay | `node tools/2024/browser.mjs` |
| Encore guide and exported data | `node tools/2024/details.mjs` |
| Bench: driving, replay, new pieces, robots from files, links, phone | `node tools/bench-browser.mjs` |

## Preserve these contracts

- Keep game clocks, units and frame conventions explicit. Use X/Z metres on the carpet and Y up. Check the year's alliance orientation. Gameplay advances on simulation time. Rendering can skip frames.
- Use delivered observations or the defined local feedback for planning. Renderer and replay snapshots can see information the policy cannot. Do not feed those snapshots into decisions.
- Hosted [multiplayer recordings](docs/architecture/app.md#public-match-archive) are public. Test with local or portable builds. Keep storage credentials server-side. Update the schema and replay reader together.
- Peer packets are untrusted. The regional server assigns identity and advances scoring for hosted games. Send seat requests and controls through the room adapter. Keep invite IDs in the URL fragment. Never use player names as HTML or authority.
- React owns screen structure. Some season runtime adapters still bind input and update frame-level values by ID. Search the runtime and browser tests before changing a control ID. Keep one WebGL scene per page, and keep offline asset references local.
- `output/`, `dist/`, `cad/` and local environment files are outside the review. `public/` ships to visitors. The simplified meshes are tracked there. A UI change needs no STEP re-export.
