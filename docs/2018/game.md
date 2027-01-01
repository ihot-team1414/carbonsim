# 2018 · Power Up

Six robots compete for control of three balances. **Look for the blue lights on your switch and the scale.** Put a crate as far out on the plate as you can. A stack near the pivot can lose to the same number of cubes farther out.

## Drive Relay

Run `bun run dev` from the repository root and open `/2018/?mode=drive&seed=37`. All six robots drive themselves for 15 seconds. **Skip auto** runs those ticks faster. With 135 seconds left you take over Blue’s scale robot. Use `mode=auto` to watch all six through the horn.

Blue starts at the low X wall. Facing downfield, positive Z is to your right. Both switches have the same color arrangement in field coordinates. The scale has its own assignment. The seed picks one of the four combinations. The Switch and Scale readouts point to Blue’s plates when unowned.

Drive relative to the camera with **W A S D** or the arrows. **Q / E** turn, **Shift** slows down, **C** changes cameras, **R** recenters and **P / Esc** pauses or resumes.

On a [controller](../../shared/ui/game/controls.ts), use **A** for intake, **RT** to eject, **LT** for Assist and **B** for the special action. The bumpers cycle selections. **Start** pauses or resumes.

| Action | What to try |
| --- | --- |
| F · Intake | Face a loose cube squarely. Hold to extend the fork, lower it and pull the cube in. The carriage returns to the selected height once the rollers have a grip. |
| V · Eject | Hold to reverse the rollers. Keep holding through a jam so the jaws can open. |
| Space · Assist | Hold to approach a visible cube or deliver the one in your intake. Without a specific goal, Assist favors the home switch when it needs help, then the scale. Release to steer again between cycles. |
| F + Space · Portal | Approach either blue chute in the far corners with an empty intake. Hold both within 1.9 m to request alignment. Supply is finite. |
| X · Special | With a power selected, press once to play it. Otherwise, hold during the last 30 seconds to approach the blue rung and winch up. |

| Key | Selection |
| --- | --- |
| 1 | Floor intake |
| 2 | Home switch |
| 3 | Scale |
| 4 | Exchange |
| 5 | Carry. If the rollers straddle a guardrail, the fork lifts clear as it retracts. |
| 6, 7, 8 | Force, Levitate, Boost. Selecting a power requests its column for the next exchange handoff and sets exchange height. |
| 9 | Climb. You can select it early. The hook stays stowed until endgame, when holding Assist aligns the robot and lowers the hook. |

A good first cycle is to take a cube from the row facing midfield, select the scale and hold Assist until release. For a manual shot, approach just inside the white tape with the elevator up and the fork over the rim. Aim for the near side of the plate. Moving too fast can send a cube out the far side. To defend, you can also place on your color at the far switch to interrupt the other alliance's scoring.

For a climb, select **9** to clear any power selection, then hold **Space** or **X** through the approach in endgame. Relay turns on the carpet and backs up the ramp with its hook raised. If the bumper stalls short of the rung and no robot is visible in the way, an empty Relay can turn around once to collect a trapped cube. It needs more than 11 seconds left to start that maneuver. Once the hook starts down the controller continues the catch even if you release the key.

## What earns points

- **Auto-run** gives five points per robot the first time a bumper breaks the plane of its black line in auto. Three crossings plus owning the home switch at the end of auto earns Auto Quest, tracked separately.
- **Ownership** starts after the outside edge stays low for one continuous second. The switch threshold is 6 inches, the scale threshold 56 inches. Acquisition and each further complete second are worth two points in auto and one in teleop. Only the near switch can earn points for its alliance. Either alliance can own the scale.
- **Exchange** uses the lower tunnel. An attendant moves the delivered body into one of three vault columns. It must settle with support there to earn five points. Each column holds three cubes. Extra deliveries after the ninth return through the upper chute.
- **Force and Boost** each last ten seconds. One cube selects the switch, two select the scale and three select both. Force overrides ownership. Boost doubles points actually earned. Only one can run at a time. An opposing activation waits in the queue. Each power can be played once per alliance and keeps the level it had when played.
- **Levitate** needs three cubes. It adds a climb, capped at three. If all three robots already qualify for a park or climb, it upgrades one park when possible.
- **Endgame** starts at 30 seconds remaining. At the horn the entire bumper must be on the home side of midfield. A robot hanging from its own rung earns 30 once its lowest bumper corner clears the bricks. Below that the latch earns five for parking. An unlatched robot earns five if all four wheel samples lie in the platform or ramp region, allowing a two-inch margin at the ramp edge. A robot still falling from a lost latch earns neither award.

The automatic attendant normally fills Levitate first, then Boost and Force. Both alliances play Levitate when full. They prefer to Boost when they own both goals and Force when denied. Late in the match they can spend a partial bank. A driver can request a different column or play a power early. A pulsing plate indicates ownership, contrasting corners indicate Force and chasing lights indicate Boost. The five lamps above each vault slot show its fill, queue or played state.

## Simulation and checks

[The season entry point](../../src/2018/game.ts) runs at 120 Hz in the shared [Simulation](../../shared/physics/rigid/simulation.ts). One step advances one fixed tick. The two 10-cube pyramids, the six cubes along each fence and the six preloads start as separate physical bodies. The four portals have five or six cubes left each, for 60 cubes including the initial 38. A loose cube that leaves the field gets no replacement.

- [Field](../../src/2018/field.ts), [goals](../../src/2018/goals.ts) and [stations](../../src/2018/stations.ts) share contact geometry with the viewer. Coordinates are in metres, Y up. Tape, trusses, indicator strips, shaft caps and fasteners use the same fixture frames as the solids.
- [Balance](../../src/2018/balance.ts) takes the previous tick’s cube reactions about the shaft. The weight and changes in momentum of each free stack contribute once. A held cube can press the plate without joining the stack. During the current step, robot links and the moving plate exchange equal and opposite impulses at each point of contact. A power can change the score without changing the angle.
- [Relay](../../src/2018/robot.ts) has four powered shafts on opposed slides, a two-stage elevator and a separate rear hook. Acceleration and contact can bend and twist the fork. Both jaws and the cube seat move with it. With the fork fully extended and unloaded, the backplate sits 2 mm ahead of the bumper.
- [Climb](../../src/2018/climb.ts) reads which robots hang and which are parked. Ramps, platforms and cable covers are ordinary solids under the tyres. Once the rung carries the hook, Relay [hangs from it](../architecture/physics.md#hanging-robots) and its winch motors pull it up against its weight. The mass centre sits off the hook, so it leans and can rest against the tower. A hook tip that lands past the rung slides off. The lowest corner of the tilted bumper must clear the bricks for a climb.
- [Vault](../../src/2018/vault.ts) requires a free, supported cube in the tunnel. The attendant takes that same body, carries it behind the wall and lets go above the stack. The [scorekeeper](../../src/2018/scoring.ts) uses vault credits, bumper crossings, ownership intervals and support at the horn.
- [Drivers](../../src/2018/driver.ts) use the plate assignment, fixed landmarks, scoreboard, local odometry, joint and roller feedback and [camera detections](../../src/2018/vision.ts). The 20 Hz camera has an 80 ms delay, a 5.8 m range, seeded cube measurement error and occlusion by structures and robots. [Navigation](../../src/2018/navigation.ts) routes around the switches and low scale, then aligns for the final approach. If traffic blocks one passage on the way home, the driver can cross behind the scale to try the other side.

From the repository root, repeat the opening second, isolate the balance or run the season tests.

```sh
bun run check:season 2018 --seed 37 --seconds 1 --repeat
bun test tests/powerUpBalance.test.ts
bun test --timeout 100000 tests/powerUp*.test.ts
```

[Interaction tests](../../tests/powerUpPhysics.test.ts) compare cube rebounds from the bumper and backplate and track grip, fork deflection, loading, ejection and jams. [Climb tests](../../tests/powerUpClimb.test.ts) cover tilted hooks, bumper clearance, crowded approaches and a blocked ramp. [Match tests](../../tests/powerUpMatch.test.ts) check all four layouts, delayed sensing, power timing and two complete seeded games, including a manual takeover. They check finite robot and cube state on every one of the 18,000 ticks.

[Plate contact tests](../../tests/powerUpRobotLoads.test.ts) exercise both sides at 60, 120 and 240 Hz. Use `stepBalances` to advance a world with robots. A cube-only trial can call `Balance.drive` before stepping the world.

[Rule G25](https://firstfrc.blob.core.windows.net/frc2018/Manual/2018FRCGameSeasonManual.pdf#page=58) generally prohibits robots from moving or blocking plates, including through a held cube. It allows momentary action with minimal displacement and contact forced by opponents. Physical contact still transmits load. The simulator leaves foul decisions to referees.

### Balance calibration

The modeled shaft sits about 7½ inches above the tray floor. At the stops the low outside edge drops from 60 to 48 inches on the scale and from 9 to 3 inches on the switch. The deck center rises slightly as the arm rotates, putting the opposite edge at about 72.14 or 15.05 inches. Gravity pulls the arm toward level with torque `−K sin(θ)`. The rotary dampers resist motion with torque `−cω`.

| Arm | Bare inertia (kg·m²) | K (N·m) | c (N·m·s/rad) | Stop restitution |
| --- | ---: | ---: | ---: | ---: |
| Scale | 170 | 90 | 30 | 0.79 |
| Switch | 85 | 85 | 35 | 0.36 |

The [drawing estimates and video measurements](../kickoff/observations/2018.md) separate travel to the stop from the return toward level. Stop restitution scales the arm’s angular speed on impact. The measured height return also depends on damping and cube motion. The two Silicon Valley clips informed the settings. The [three San Diego placements](../kickoff/observations/2018.md#four-seconds-after-the-first-scale-low) returned 32–45% toward level and reached the next low 1.63–2.03 s later. The centered 15 cm drop **from rest** returned 47% and took 2.18 s to reach the next low. The largest timing gap was 0.55 s in Q3, where the cube rolled outward.

The [regression test](../../tests/powerUpBalance.test.ts) instead gives the cube 0.6 m/s inward speed to exercise the Q12 timing at 60, 120 and 240 Hz. The release speed and height are trial inputs. When tuning, record the landing radius and first contact before comparing returns. Changing the radius changes the moment even at equal cube counts. The momentum calculation already includes the acceleration of a riding cube, so adding its inertia to the bare beam again would double count it.

### Modeling limits

Relay uses the [shared material presets](../architecture/materials.md) for contact with loose cubes. The bumper is fabric over foam. The elevator, winch tubes, jaws and fork backplate are aluminum. Both parts of the hook are steel. The four powered shafts each carry three wheels with nominal radial stiffness 1,050 N/m and tread friction coefficient 1.03.

With 434 mm between opposing shafts and a 58 mm wheel radius, a square 13-inch crate has about 6 mm of geometric interference per side. Tread, cover and fork compliance share that displacement. During ejection the [driver](../../src/2018/driver.ts) uses a sustained squeeze above 155 N for at least 84 ms to trigger jaw opening. This is a summed normal load on a piece, distinct from motor pull and from pressure per unit area. To tune the release, measure shaft load and jaw travel together during both a clean ejection and a jam.

[Seeded matches](../../shared/game/season.ts) vary hardware and field properties as well as the [individual crates](../../src/2018/cubes.ts). The 1.456–1.492 kg bounds combine the [reported crate and cover extremes](../kickoff/observations/pieces.md#weighing-and-inflation). The size and friction spreads, rounded edges and uniform mass distribution are estimates. [Motors, tyres and contacts](../kickoff/tipping.md) move every robot, so a raised lift or a held cube makes it easier to tip. Link masses and gear ratios are estimates. The model does not solve rope tension or test structural strength.

The AI can miss, jam, collide or run out of reachable cubes. Each alliance has a single direct hook and two parking lanes. Parking drivers can take the open lane when the camera shows a partner in their assigned spot. They aim to keep a bumper diagonal between centers while turning and close into their lanes within about 14° of alignment. That angle is a controller estimate. The simulation omits partner lifts, tower-supported buddy climbs, tournament rankings, referee penalties and inspection decisions.

## Primary references

- [FIRST 2018 Game and Season Manual](https://firstfrc.blob.core.windows.net/frc2018/Manual/2018FRCGameSeasonManual.pdf) §§3.1–3.8 for dimensions, plate lighting, stations and the covered 3¼ lb crate, §§4.1–4.3 for staging, scoring and power-ups, §4.6 for out-of-play cubes, and §7 for restrictions on placement and launching.
- [FIRST layout and marking diagram FE-00041](https://firstfrc.blob.core.windows.net/frc2018/Drawings/LayoutandMarkingDiagram.pdf) sheets 3–4 for field markings, wall and portal locations.
- [FIRST 2018 field drawings](https://firstfrc.blob.core.windows.net/frc2018/Drawings/FieldDrawings-FIRSTPOWERUPspecific.pdf), particularly GE-18010, GE-18021, GE-18100, GE-18112 and GE-18120 for the exchange, plate floor, switch and scale assemblies.
- [AndyMark Farm Plast am-3741](https://andymark.com/products/farm-plast-white-13-in-x-13-in-x-11-in-milk-crate) for the 13 × 13 × 11 inch crate dimensions. The covered mass comes from the game manual.
