# Team 1414 simulators

Run `bun install --frozen-lockfile`, then `bun run dev`. Pick **Seasons** or use one of these paths on the local server.

| Path | What to try |
| --- | --- |
| [2018 · Power Up](docs/2018/game.md) at `/2018/` | Place cubes on a switch or scale, fill the vault and climb |
| [2019 · Destination Deep Space](docs/2019/game.md) at `/2019/` | Drive in the Sandstorm, seal a bay with a hatch panel, load cargo and climb the HAB |
| [2022 · Rapid React](docs/2022/game.md) at `/2022/` | Shoot felt Cargo through the upper or lower Hub, watch it return and climb the Hangar |
| [2023 · Carbon](#carbon--charged-up) at `/` | Solo, Auto, teaching labs and multiplayer |
| [2024 · Encore](docs/2024.md) at `/2024/` | Plan a match, drive and review a replay |
| [2025 · Atoll](docs/2025/atoll.md) at `/bench/?trial=atoll-l4` | Pick up Algae, place Coral, shoot into the Net or feed the Processor. Rewind to inspect wheel lift and roller loads. |
| [2026 · REBUILT](docs/2026/game.md) at `/2026/` | Intake foam FUEL, shoot during active shifts and climb the tower |
| [Robot bench](docs/architecture/bench.md) at `/bench/` | Mix seasons, replay a run on new CAD or choose **Trials → Compare rebounds** |

For 2018, 2019, 2022 and 2026, choose **Drive** or **Watch match**. Use WASD to drive relative to the camera, Q/E to turn, F/V to intake or release, Space for assist, number keys to change pose and X for the season action. Open **Controls** for the gamepad bindings. Touch controls appear on touch screens. Try `/2022/?mode=drive&seed=37&paused=1` to start with a repeatable setup. The games simulate selected competition rules for practice. Each season guide describes its scoring model and estimates.

**Preparing for kickoff?** Follow the [kickoff guide](docs/kickoff/README.md) to import a STEP field, make a robot, and replay a measured shot through a moving target. Use `bun run kickoff:example -o output/practice` with [uv](https://docs.astral.sh/uv/) installed. Open the resulting `shot.bench.json` in the Bench.

[Add a season](docs/architecture/new-season.md) · [Check a robot](docs/architecture/new-robot.md) · [Materials and calibration](docs/architecture/materials.md) · [Ball flight](docs/architecture/ball-flight.md)

## Carbon and Encore

Choose [Carbon · 2023](https://carbon.ihot1414.com/) or [Encore · 2024](https://carbon.ihot1414.com/2024/). Select **Solo drive**, **Watch auto** or a lab. Expand **Match settings** to pick a setup and seed. Carbon also offers **Multiplayer**. The season switch is on the start screen. During play, select the robot wordmark to return to the menu. Existing seeded links go straight to the simulator.

The [Bench](https://carbon.ihot1414.com/bench/) puts any robot, game piece and field together, so you can test a new piece or a new CAD model and see why it works or fails. [How to use it](docs/architecture/bench.md).

[How the React app works](docs/architecture/app.md) · [Contributor and agent guide](AGENTS.md) · [Shared simulator library](shared/README.md)

**View → Pin to a field station** puts you at any of the six driver stations or a human-player position. Try the [2023 single substation](https://carbon.ihot1414.com/?station=blue-single) or [2024 Source](https://carbon.ihot1414.com/2024/?station=blue-source). Use **+ / −** for optical zoom. Choose a preset, follow a team or press **H** to unpin.

If the field stutters, try [Carbon with reduced effects](https://carbon.ihot1414.com/?mode=auto&quality=low) or [Encore with reduced effects](https://carbon.ihot1414.com/2024/?mode=auto&quality=low). Adding `quality=low` to a match URL disables ambient occlusion, bloom and local light tracing. The game still runs the same physics.

## Encore · CRESCENDO

Open **Strategy** to choose both alliances and 1414’s role. Double passing has two suppliers, Single + defense has one and Note stealing sends two cyclers with a dedicated rail defender. Try 1414 as the [Stage passer in double passing](https://carbon.ihot1414.com/2024/?homeDefense=double&defense=steal&role=stage&seed=5208&view=field), [Note stealer against one passer](https://carbon.ihot1414.com/2024/?homeDefense=steal&defense=single&role=cycler&seed=2917&side=red&view=field) or [defender marking the rail passer](https://carbon.ihot1414.com/2024/?homeDefense=single&defense=double&role=defender&seed=9776&view=field). The [cleanup cycler](https://carbon.ihot1414.com/2024/?homeDefense=steal&role=cleanup&defense=single&view=field) leaves home for loose Notes or the Source when deliveries dry up. At each horn 1414 rotates to the next role. Both alliances use the same [strategy settings and test tools](docs/2024.md#role-training-and-matchups). The browser defaults to Adaptive against a seeded opponent that keeps its strategy for the match. Watch **1414’s read** in Strategy for the [preferred counters and fallback rules](docs/2024.md#how-1414-reads-the-opponent).

[Play against Overpowered double passing](https://carbon.ihot1414.com/2024/?homeDefense=adaptive&defense=double&difficulty=overpowered&comms=noisy&seed=16811&view=field). In **Strategy**, set **Team calls** to Noisy, Instant or Classic. 1414 and P1 have full performance. P2 runs at 80% drive and precision. Rivals have 12% more drive capability and 25% less release spread. **Rival vision** gives only the opposing alliance the option of perfect field awareness and instant calls. [See how the settings work and compare matched games](docs/2024.md#team-calls-and-rival-vision).

**G** toggles rule zones on the [CAD-based field](docs/field2024.md). Press **J** to see 1414’s target, alternatives and detected Notes. **N** shows the planned route ahead and **0** shows the other robots’ estimated motion. Scrub the timeline or select a play under **Statistics → Plays** to review scores and recoveries. **Teams** shows wheel torque and motor current for all six robots. **End** returns to the current match. Follow any robot from the camera menu and press **H** to return to 1414. In Live drive, hold **X** to lead moving shots. **M** selects manual amplification and **B** spends the charge. **Space** pauses or resumes.

[Controls, field model and match footage](docs/2024.md) · [How both teams steal passes](docs/2024.md#contested-passes) · [Run the scorer without graphics](tools/2024/game.ts) · [Add another season](shared/README.md)

## Carbon · CHARGED UP

A browser simulator for Team 1414’s three-joint arm on a four-module swerve drive. Watch a full-field CHARGED UP cycle, interrupt it with a new target, then use the classroom workspaces to investigate the decisions behind the motion. The browser computes trajectories from the robot’s current state.

## Solo drive with a gamepad

Connect a controller and press a button. Open **Setup** in Live drive to see the pad number and adjust the drive stick, curve and turn direction. Both seasons use the same saved preferences as multiplayer. The right stick translates by default and the left stick turns.

- **Carbon** maps the drive stick to the same field directions as WASD. LB brakes and LT gives precision control. Back switches the piece. Use the D-pad to aim or Y, X and B to choose high, mid and hybrid. Tap A or RB to have the arm planner handle the current pickup or score.
- **Encore** drives relative to the camera. Hold A for intake, LT to aim, RT to shoot and LB to brake. Y cycles targets, X requests amplification and B climbs. With match traffic on, the driver takes over at Teleop.

## Carbon multiplayer · 2023

Select **Multiplayer → Enter lobby** or open the [lobby](https://carbon.ihot1414.com/?mode=team) directly. Enter a username of up to 16 characters. This device remembers the name when browser storage is available. Use a nickname. The hosted site publishes usernames, scores and driving replays for everyone who takes a seat in a completed multiplayer match. The host starts, pauses and resets a 135-second teleop practice match. Each alliance has three robots with separate **Driver** and **Operator** seats. Select a seat again to give it back to AI, or choose **Spectate** to release both. You can change cameras and watch any robot independently.

Press **Esc** or **Seats** to reopen the lobby during a match. Opening the lobby leaves play running and sends neutral input while you check your controller. The host can pause from the HUD. At the horn, see the final scores, total pieces placed and the cone and cube counts for each alliance and crew. The alliance columns show placement, link and charge station points and pieces by row. Crew rows show the final lineup. Alliance totals include earlier crews. The host can start a **Rematch** with the current seats or choose **Back to lobby**.

**[Match archive](https://carbon.ihot1414.com/?mode=team&archive=1)** is public. Open a score to inspect driver and operator history, filter loaded games by username, or select a player to follow their robot from the moment they joined. Each row covers one continuous seat assignment. Partners share credit for placements and links released during their time in that seat, even when the piece settles after a swap. Count those points once per robot. Charge station points belong to the alliance. Players choose their names and the host supplies the recording, so names and results are unverified.

Select **Watch replay** at the horn or **Replay** in the archive. Drag the timeline, skip five seconds, or play at ¼× to 4× speed. Change the camera or robot at any time. **Stats → Driving** shows the route, recent six seconds and speed over the whole match. **Scoring plays** jumps to the approach before a placement. **Copy link** shares only the replay. **Esc** returns to results or the archive.

The current captain’s browser saves a match when it reaches 2:15 of play, including AI-only practices and rematches. Keep that tab open until the result says **Published**. Interrupted uploads retry when the captain next opens the lobby in that browser, if device storage is available. Resetting early discards the unfinished game. The portable build and local development save to the host browser instead. Solo runs and Encore stay out of the public archive.

Unclaimed robots are real 2023 designs, drawn afresh from a cast of ten for each match. Taking either seat brings out Carbon. The first crew gets **1414**, followed by **9414**, **8414**, **7414**, **6414** and **5414**. Both seats share a number across rematches. When the last human leaves a robot, its AI model returns and the number becomes available again. Each design works with its own arm, wheels and bumpers. It only takes on what it can really do: 1561 collects cubes from the floor and throws them, while 3494 leaves the high posts alone.

1. For local practice, select **Connect a controller**. Connect one or two controllers by USB or Bluetooth and press a button on each. The button changes to **Controller settings**. Check the driver and operator assignments under **Controllers**, or open **Bindings** for the keyboard and gamepad reference. The keyboard works alongside a pad. Two people on one computer can share the same robot.
2. Before kickoff, open **Invite friends**, choose **Automatic** or a server region, then choose **Create invite link → Copy link**. Anyone with the link can watch and claim open seats. Share it only with teammates. Carbon runs the match on a regional Vercel server. The creator is the room captain and can start, pause and reset play.
3. Try **Blue 2** with two people. The driver holds still facing the grid. The operator holds **Y / △** for at least 0.1 seconds to raise the preloaded cube, waits for extension, then holds **LB / L1** to place it and retract. Drive away from the wall to gather another piece.

Claiming either seat selects **Station · track**. The wide camera stays behind the driver wall and turns to keep your robot in view. Select **Station · fixed** to look straight ahead. Follow, Field and Overhead are also available. In any view the drive coach counts columns **1–9 from your left as you face the field**. Both seats see the same call, including the piece, high, mid or hybrid row, and potential points with any link bonus. A numbered marker points to the target when it's in view. The bottom left shows your intake and next action. Gray means an empty intake set for that piece. The lower right grid shows a highlighted target and colored icons for settled pieces. Shaded cells belong to your crew. A piece only counts once it settles, on the row where it lands. Changing partners keeps the tally as long as one crew member stays aboard.

**Next pickup** shows a piece, location and straight-line distance while you’re finishing a placement. Look for the matching marker on the field. The coach weighs open nodes, links, round-trip distance and other robots’ pickups. The coach sticks with a useful pickup through small detours. If another robot takes it, the next call uses the updated field. Listen for the column and row at intake. Grab the wrong piece and the coach may push back, especially with a five-point link on the line. You choose whether to drop it or keep driving. If a teammate fills the gap, the clock gets short or your choice makes another link, the coach adapts.

The calls draw on [FIRST’s drive coach guidance](https://www.firstinspires.org/hubfs/web/program/frc/resources/drive-coach-practices.pdf) and [FRC coaches’ discussion of field awareness](https://www.chiefdelphi.com/t/drive-coaching/153233).

**Match audio** follows the selected robot. Click or tap to enable browser audio. Open **Seats**, select **Connect a controller** or **Controller settings**, then **Audio**. Each device saves its own mix for Coach, Robots and Field sounds.

The drive coach uses 119 short calls voiced with OpenAI Realtime (Cedar). The browser chooses calls locally as the match unfolds. Listen for a column and row after intake. The coach checks the board and score again before adding a reason such as “That links” or “For the lead.” A teammate taking the target can interrupt the call. Small changes as you slide along the grid stay quiet. Traffic, your approach to the ramp and the remaining time also affect what the coach says. Voice playback works offline and requires no microphone or API key.

Robot sounds follow module speed, acceleration, proximity and contact with robots, walls or cubes. This mode begins at teleop, with the three bells at 2:15, train whistle at 0:30 and final buzzer at 0:00.

**Endgame** begins with 30 seconds remaining. Hold **X / □ / Z** as the driver to return to the alliance station, climb and balance. Release to steer. Before endgame, the same control helps balance near your own ramp. AI drivers return with 15 seconds left. One robot centers, two park abreast, and three stagger across the pivot. The controller uses real drive requests, so defenders, traffic and a late start can still cost a dock.

**Driving with an AI operator** — Leave Operator open. Point the intake at a loose piece or a substation. Ease off the sticks and hold **RB / R1 / Shift** to finish lining up. The AI selects a piece that fits the open grid, prepares the intake on approach and retracts after pickup. At the grid it favors nearby compatible nodes and links, then waits for a steady chassis and the correct gripper position before starting the rollers. If a person claims Operator, they choose the preset and hold **LB / L1 / F** to place.

**Alignment** helps with the last 1.6 m of a pickup or 60 cm at the grid. It squares up on the way in and drives until the bumper is against the wall. If a pickup fails, it backs out and tries again. It only drives. It never moves a piece. Release the button, brake or steer firmly to take over. The coach shows the active target.

**Without the button** you can do the same with the stick. Push the bumper up against a substation or the grid and hold it there. The robot stops at the wall, which is where the hand reaches the piece. In front of the single substation it slides onto the line of the opening from up to 16 cm away. On the carpet, drive at a cone or cube at any speed, or stop within about a metre of it and ask for it. Once the bumper is on the grid, the AI operator lets go within 65 mm sideways of a post and 80 mm of a shelf or hybrid node, within 3° of square.

**Placing** — A human operator can release while moving. If the driver is holding Align, the operator can hold Place through the final correction. Keep steady while the wheels push the piece out. A shove or turn during that time changes where it goes. Then back away. The arm holds still while the hand is on the piece, and folds once you have made room.

**Every piece is a real body** from kickoff to the horn, in the [engine](docs/architecture/physics.md) that Auto and the bench use. The wheels squeeze it, pull it in, hold it by friction and push it out. Drive through a group of cones and they get shoved aside or fall over. Hit something hard enough and the piece in your hand can come loose. A piece counts once it lies still in a node with no robot on it. Knock it out again and its points, link and place on the board go too.

**Driver outtake** — Press **RT / R2 / V** anywhere to drop a piece, even with a human operator. This takes precedence over placement. The arm first swings the piece out over the bumper, then the wheels let it go with whatever speed the robot has. It earns points only if it happens to come to rest in a node. The AI avoids taking it straight back. Press Align again or leave and return to collect it.

**Practice opponents and partners** collect whatever their real counterparts could. Fully AI crews drive between places at 45% speed, aim for five settled placements including the preload, then drive to balance. A blocked or missed cycle can leave them short. Taking either seat restores the regular policy for the other role.

**AI routes** — On open stretches each bot looks for a nearby, forward-moving section of its own 2023 Einstein Zebra recording. It uses the solo simulator’s velocity and position feedback to follow that line. After a collision it finds the next suitable section from its actual pose. The live driver controls the last approach, detours and docking. Blue 1 favors the clear lane, Blue 2 crosses the charge station and Blue 3 takes the cable bump. The cable is on the same field edge at both ends, so Red 1 takes the cable, Red 2 the station and Red 3 the clear lane. AI drivers prefer nearby scoring bays and can detour around a blocked crossing. The preferences apply in both directions through the home community. They leave human steering and endgame balancing free.

At either single substation, line up the cone intake and wait for the slide. The human player releases a cone when the wrist is ready. The rollers draw it in after contact. If you move away too soon, it falls onto the carpet. The station pauses cube throws during a cone feed, and never throws over a robot loading in front of it. The double substation puts one cone and one cube on its trays and restocks them.

Each single substation throws every 5.5–7 seconds while its landing area has fewer than two loose cubes. A pickup or a deflection out of the lane makes room for a fresh throw. Each side counts its own area, including cubes in flight. Throws tumble, bounce off the rail and can deflect off robots and other pieces. Settled cubes become floor pickups. The cadence and unlimited supply are practice settings.

The original [2023 bindings](https://github.com/ihot-team1414/FRC1414-2023-Code/blob/justin/rerefactor/FRC1414-2023-Code/src/main/java/frc/robot/RobotContainer.java) use the team's `justin/rerefactor` branch. [Operator routines](https://github.com/ihot-team1414/FRC1414-2023-Code/blob/justin/rerefactor/FRC1414-2023-Code/src/main/java/frc/robot/commands/Routines.java) select an action based on cone or cube mode. The simulator assigns the driver's right bumper to alignment, adds a driver outtake and bases slowdown on measured arm extension. Expand the controls in the lobby for the full keyboard map.

| Role | Xbox | DualSense | Action |
| --- | --- | --- | --- |
| Driver | Right stick | Right stick | Field-relative motion, initially forward away from your alliance wall |
| Driver | Left stick X | Left stick X | Turn |
| Driver | LB | L1 | Brake and lock (Space) |
| Driver | RB | R1 | Hold for pickup or grid alignment (Shift) |
| Driver | RT | R2 | Drop the held piece (V) |
| Driver | Start | Options | Set forward to the current heading |
| Driver | X | □ | Hold to auto-dock in endgame or balance on the ramp (Z) |
| Operator | Back / View | Create | Toggle cone or cube mode |
| Operator | Y / X | △ / □ | High / middle preset |
| Operator | A | ✕ | Cube from carpet or cone from single substation |
| Operator | B | ○ | Double substation, inner cone or outer cube |
| Operator | D-pad down | D-pad down | Ground cone |
| Operator | RB / LB | R1 / L1 | Stow / place and retract |

**One controller, both seats.** With automatic assignment, take Driver and Operator on the same robot. Use LT / L2 to place, D-pad up to stow and D-pad right to balance. The rest of the table still applies. Take only Driver for an AI operator.

**Checking a connection.** Open **Seats → Controller settings**. Move both sticks and press a button to see raw inputs before the deadband. A connected pad needs a seat to control a robot. Manual assignments survive unplugging and page reloads on this browser. Carbon tries the original pad number and device name first, then a unique matching name. If two identical controllers change numbers, check both assignments. Choose **Use automatic assignment** to forget manual roles.

Under **Seats → Controller settings → Controllers**, choose your translation stick and curve. With Cubic selected, half travel beyond the radial 10% deadband requests one eighth of full speed. Linear uses per-axis response. The other stick always turns linearly after its 10% deadband. **Invert rotation stick** reverses the gamepad turn direction with either stick layout. Keyboard Q/E stays the same. Full translation requests 4.8 m/s and full turn requests 2.2π rad/s (396°/s). Combined requests scale together to keep each module within its speed limit. Both limits fall to 70% while the arm extends beyond the bumper, including cube-high. Full speed returns once the arm is 25 mm inside it.

**Rumble** follows your seats even when you watch another robot. Both assigned pads tap once when the intake secures a piece. Two pulses, the second stronger, confirm that a piece settled and earned points. Preloads, drops and misses give no pickup or score feedback. A larger normal impulse per unit mass gives a stronger, longer impact pulse. Hard crashes add a softer aftershock. Sliding under load adds short pulses that vary with pressure and slip speed. Pushing straight into a wall stays quiet after the initial hit. A loose cube gives a lighter tap. Use **Test** to check the connection. Stick, response and rumble preferences stay in this browser.

**Loose cubes** can be nudged along the carpet or launched by a fast bumper. A glancing blow can spin one away. Air drag, carpet friction and the field boundaries slow it down. A flying cube becomes an intake target again when it settles. Cones are heavier. A bumper shoves one along while it rocks on the edge of its base, and a hard hit tips it over. A piece also pushes the next one it reaches. The rebound and drag values are estimates for practice.

**Station crossings** limit requested speed to about 1.9–2.1 m/s while the wheels are on the ramps or deck. The motors still have to brake incoming momentum. The ramp foot, pivot and landing produce distinct clanks and controller pulses. The adjacent clear and cable lanes keep their usual speed.

**Contact model** — [Motors, tyres, contacts and gravity](docs/kickoff/tipping.md) are all that moves a robot. Bumpers give like foam for about 2 cm and then like a frame, and friction acts along every surface. An off-center strike can turn a robot, and a hard one can tip it over. The ramps and the tilting deck of the charge station are solid parts that the tyres stand on. Foam stiffness, grip and masses are estimates.

**Wired Xbox Series on Mac** — Some wired controllers report successful Gamepad API vibration without any motor movement. For a Microsoft Series X|S USB pad (045e:0b12), run `sh tools/build-xbox.sh` from this checkout with Apple's command line tools installed. Open `output/Carbon Xbox Rumble.app`. In [hosted multiplayer](https://carbon.ihot1414.com/?mode=team), press A, choose **Xbox USB** for that pad under **Seats → Controller settings → Controllers**, allow local network access and press **Test**. If the helper closes, Carbon makes a few automatic reconnect attempts. Reopen it and press **Test** again if needed. Quit with the gamepad icon in the menu bar. The app has no login item. Only one wired Xbox Series pad can be connected to this helper at once. Other pads still use browser feedback.

The helper listens on 127.0.0.1 port 31414 and checks the browser origin and subprotocol. It accepts one byte for status or pulse strength and constructs a short, fixed-format vibration report like [SDL's wired Xbox driver](https://github.com/libsdl-org/SDL/blob/main/src/joystick/hidapi/SDL_hidapi_xboxone.c). All steering and button inputs stay in the existing Gamepad API path.

**Multiplayer drivetrain** — All six robots use [SDS MK5i](https://www.swervedrivespecialties.com/products/mk5i-swerve-module) R2 gearing with a 14-tooth pinion, 6.027∶1 overall and 4″ tires. The [Kraken X60 FOC dyno table](https://motors.ctr-electronics.com/assets/motor_data/data_Kraken%20X60%20FOC.csv) gives the torque and current lines at 12 V, from 9.362 Nm stall to 5,785 rpm free. Each physics step computes wheel torque, stator current and back EMF, then scales the requested acceleration to fit the available voltage, current and grip. The four modules share one simulated battery. The [CTRE example](https://v6.docs.ctr-electronics.com/en/stable/docs/hardware-reference/talonfx/improving-performance-with-current-limits.html) supplies 120 A stator and 70 A supply limits per drive motor. The 12.6 V battery with 15 mΩ resistance, 88% gear efficiency, evenly loaded tires and 1.15 grip coefficient are estimates. The solo planner and 2024 game retain their existing drives.

The opponents' wheel grip, arm speed and torque are estimates from their CAD. Misses can be picked up again if they reach the carpet in front of the grid. The AI and station balance controller are practice approximations. The deck turns on its hinge under the weight of the robots on it. At the buzzer, a robot with all four wheel centers over its own station earns 6 points, or 10 when the shared tilt is within 2.5°. Autonomous, parking and referee penalties are outside this mode.

Open the **signal badge** to see the server region, WebSocket round trip, jitter, age of the last game update and time left in the room. Automatic selection uses the creator’s approximate location. For a team spread across regions, pick a meeting point. The match continues if the captain leaves. Disconnected players have eight seconds to reclaim seats automatically in the same tab. After that, AI fills vacant seats and the first remaining player becomes captain if needed. Empty rooms pause after eight seconds and close after 90. Rooms last 15–45 minutes. Create a fresh lobby and share a new link when the old one expires. Portable files and static builds support local practice.

Run `bun test tests/team*.test.ts` and, after building, `node tools/team-browser.mjs --loopback` and `node tools/arena-browser.mjs`. The second test checks joining, captain stalls and handoff, pause permissions, and seat recovery. Add `--full` to run to the horn and check replay delivery. Add `--online` to use Carbon’s Vercel project and real sockets. This consumes project resources. Both tests keep game assets local and intercept archive uploads.

## Start in class

Open the [local app](#run-and-package) or the corresponding offline **Arm Lab.html** in a WebGL 2 browser. The offline file includes the robot, field, fonts and replay data. External references require a connection. Append the example queries below to your local URL.

1. **Choose Watch auto.** Cones slide tip-first down the low chute. The player throws cubes downfield. Watch the robot turn toward the predicted landing and open its arm while braking. Pause with **Space** and step with the arrow keys. **Previous cycle** (**Shift+R**) steps back through up to six recent Auto plans, including retries. **R** rewinds the current one.
2. **Change the plan.** Open **Preferred pickup** and select **Double shelf** while the empty robot drives toward the chute. The new route starts at the current pose and velocity. Choose **Low chute** or **Cube toss** on the loaded return to queue the low source for next time. If traffic blocks a pickup, the preference stays highlighted and **Using** shows the temporary choice. On the return, try a different compatible node in one of 1414’s assigned columns.
3. **Take the controls.** Press **M** for Live drive. During contact the controller finishes a safe fold before handing over. Drive with **WASD** and turn with **Q/E**. Click a grid node to request a score, including the pickup when empty. For a shorter exercise, use **P** to preload while idle, select the middle row with **2** and press **Enter**. To do it yourself, press **Space** to reach, drive onto a piece with **Shift** held to line up, and press **Space** at the grid to raise the arm and again to let go.
4. **Explore the field.** Approach either charge station from an end. Use **Shift** to creep on the deck. Drive along the cable lane to see the bump lift each axle. Press **V** to cycle through cameras or choose **Top** from the camera menu. In Auto the Perspective camera slowly orbits. A manual camera adjustment suspends the orbit and **H** restores it.
5. **Investigate.** In **Kinematics**, drag the inverse target. In **Planning**, try the two-inch offset and compare the two deployment curves. In **Dynamics**, scrub the speed plot to inspect wheel and arm loads. Returning to Simulator restores the suspended run.

Reduced motion starts Auto paused with the orbit disabled. Use `?mode=live` to open in Live drive.

## Read the scoreboard

The **1414 scored** counter tracks Team 1414 alone in consecutive **135-second (2:15)** periods of simulated time.

- **1414 scored** counts pieces when they settle. A piece settling exactly at the horn counts in the ending period. One still bouncing counts in the next period if it scores.
- **Avg** and **Last** measure time between 1414's scores within the period, including detours, misses and retries. The first score counts as a piece and starts the timing of the first complete cycle.
- **Pace** projects the period total after two scores. It falls if the next trip runs long. **Prev** shows 1414's count from the preceding period.

**Alliance grid** shows points and links on the current grid. A high, middle or hybrid placement earns 5, 3 or 2 TELEOP points. Each non-overlapping horizontal run of three adds a 5-point link. Three adjacent high placements earn 20 points even if different robots made them. All 27 nodes together earn 135 points with nine links.

**Continuous practice.** After 1414 fills all nine of its nodes and the last piece settles, the next Auto loop starts a fresh grid, even if teammates have openings left. The agreement, replay clock and period stats carry over. That lets 1414 score more than nine pieces per period. Without assignments, the reset waits for all 27 nodes. Live drive or Auto with looping off can pause on completion. The horn starts a new period and leaves the grid in place.

Auto ranks compatible open nodes by expected extra points per second, including travel, pickup, placement and links. It solves the best candidate in detail and can try another if that motion fails. This is a continuous simulation with unlimited feeds and TELEOP grid scoring only.

## Compare runs from the terminal

```text
bun tools/game.ts [--allies=0|1] [--pickup=...] [seed[:recording[:slot]] ...]
```

Run `bun tools/game.ts` for the default set of 135-second games or `bun tools/game.ts 1 4 8` for three seeds. Recording and replaced team slot start at zero. Compare `bun tools/game.ts 37:0:2` with `bun tools/game.ts --allies=0 37:0:2` to keep traffic while disabling both column assignments and inferred teammate scoring.

Try `bun tools/game.ts --allies=1 --pickup=shelf 37:0:2` for the double substation. The low choices `mixed` (default) and `chute` both use sliding cones and thrown cubes. `front` and `rear` start at floor pieces.

In the report, `pieces`, `cycles` and `ownPoints` belong to 1414. `points` and `alliancePoints` include teammate points across the period. The robot completing a link gets its bonus once. In coordinated games, `agreement` lists the owner of each column and `grids` breaks down the period by practice grid. A grid counts toward `fullGrids` when 1414 fills its own nodes.

The summary weights each complete cycle equally. Strikes above 4 N·s within 0.65 s of one another count as one encounter per robot. Hard and severe contacts peak at or above 50 and 100 N·s respectively.

## Repeat an experiment

Each load selects a run seed. The seed selects a Zebra recording and a common starting time for all five replay robots. It also varies the driving line, carpet texture under the wheels, feed aim, launch speed and spin, roller slip, grid setback and close scoring choices. The recorded tracks stay fixed. Each completed delivery advances the sequence. Pausing, rewinding, comparing candidate routes and retargeting during a throw leave that delivery intact.

Press **Backslash**, then open **Feed alignment**. **Replay seed** starts the same scenario again and gives you a shareable link. **Shuffle run** draws a new seed. The link reproduces initial conditions and automatic choices. Manual inputs must be repeated separately.

| Local query | What to watch |
| --- | --- |
| `?start=toss&seed=1414&traffic=0` | A tumbling cube, carpet impacts and a side grip |
| `?start=toss&seed=23&view=top&speed=0.25&allies=0` | Team 125 clips the cube about 0.45 s after release. At about 1.48 s, 1414 starts braking after a camera frame from 1.40 s shows the expected spot is empty. |
| `?seed=1414` and `?seed=1414&allies=0` | Same five replay robots, with and without column assignments and inferred teammate scores |
| `?seed=0&view=top&t=2.2&speed=0.25&allies=0` | Press **0** to compare the forecast and the actual crossing |
| `?seed=0&feed=32&traffic=0` | Miss a cone by 32 cm and watch Auto plan a recovery |
| `?seed=0` | Calibration with a fixed overhead cube throw, centered feeds, zero grid setback and smooth carpet |

To share a moment from the opening lap, add `&t=2.25&speed=0.25` to a seeded link. Time is in simulated seconds. Use any speed in the playback menu. **Replay seed** keeps the timestamp and **Shuffle run** starts at the beginning.

Press **N** to toggle **Drivetrain path**. In Auto with traffic, the ribbon behind the wheels records where 1414 drove. The same rounded strip continues ahead along the current steering plan, shaded from cyan at rest to red at top speed. The fading tip shows up to 0.4 s of the current steering command. Choosing a different passage around the station or switching scoring nodes can redraw a longer stretch ahead. If the line jumps, use **Top** and step forward to check the wheels against a field marking.

**Game piece path** (**T**) follows the piece from feed to settlement and the empty intake between feeds. When **Perspective** follows 1414 during a low throw, it widens the view and shifts its focus partway toward the cube, then back. The extra shift is limited to 8 m/s relative to the chassis and carries over into a retry.

**Traffic predictions** shows what 1414 can see. A robot-width path in alliance colors fades over a 1.6-second horizon. The curve follows the estimated turn of the velocity vector. The band widens and narrows with the projected width of the rotating chassis. The display smooths recent estimates while steering uses the latest measurement. Scrubbing reconstructs the same view using only observations already available at that time. Use `&predictions=0` to hide the overlay without changing the drive.

## What the replay knows

**Recorded.** Five robots follow [2023 Zebra position tracks](#driving-reference). The simulator substitutes 1414 for the sixth. Headings are estimates and the other robots use representative meshes. The tracks provide no record of mechanisms, payloads or placements.

**Pre-game agreement.** Match traffic and **Teammate scoring** start on. In **Alliance grid**, the **Plan** row shows each team’s section of three adjacent columns. Teams keep all three rows in their section. This gives each robot two cone columns and a cube column, with only two boundaries between teams.

Scouting counts grid visits in earlier semifinals only. A deterministic fallback handles missing evidence. No positions, timing or trajectories from the selected replay or later matches enter the decision. If you change **Replay**, **Replace**, **Match traffic** or **Teammate scoring** mid-attempt, the field changes at the playback cursor. The current attempt keeps its columns. The next attempt uses the new assignment, even on a retry. Auto, manual targeting, recovery after a shove and the background planning worker all follow the same agreement.

**Inferred by the field.** The field uses recorded positions adjusted for simulated contact. A shelf or chute stop, or a slowdown and turn back from a field pickup, suggests a teammate has a piece. Each pickup gets one scoring attempt. The teammate must stay nearly still at the grid for at least 0.5 s. Its position fixes the column. A stop in someone else’s column or a column with no legal opening earns nothing. Otherwise the field chooses the highest-value legal opening there. Only settled pieces count toward a link.

**Shared scoreboard.** The field reports a qualified placement independently of 1414’s camera. The scoring planner can use the occupied node and updated links even out of view. The scoreboard gives steering no hidden motion, pickup estimates or advance claims on nodes.

**Observed by 1414.** Steering uses a simulated 20 Hz camera with a 7.5 m range, 80 ms delay, calibration bias, occlusion and distance-dependent error. The driver uses up to 12 recent readings to estimate position, velocity and turn rate. Every 0.1 s Auto checks the next 1.6 s of its route against those forecasts. A sudden turn or blind spot can still lead to contact.

Use `?allies=0` to keep traffic and turn off both assignments and teammate inference. Use `?traffic=0` to remove the other robots.

## Watch a blocked cycle

- **Choose a pickup.** Auto tries the preference first. Passing assist checks the approach, grip and turn out with the piece. A blocked cone pickup can move to a different station. Select **Double shelf** explicitly for a shelf cube. Auto can try either bay. A temporary change leaves the original preference in place for the next delivery.
- **Follow the pass.** Low cube pickups always call for a throw, even for legacy requests with `toss=false`. With a nonzero seed the player can throw as soon as the pickup is assigned. A reload can delay release. If traffic blocks the chute, the player can try the same pass again. The cube can settle before 1414 arrives. A longer **Rail pass** can change the aim. Once released, the same cube tumbles and rebounds through replans. A hit can change the cube’s path before the driver sees it. If a delayed camera frame shows the expected spot is empty, 1414 can brake and look for the cube. If 1414 can’t recover the pass, the player can reload and aim the next cube differently.
- **Track loose pieces.** A deflected cube that stays in bounds can remain on the carpet after a replacement throw. A bumper on 1414 or any replay robot can set it moving again, even while 1414 carries another piece. Each loose cube responds independently to robot contact. In Live, nudge a floor cube, then drive onto it with the intake down. A pin or an out-of-bounds hit can end an attempt without a grip.
- **Recover from contact.** Auto can slow, yield, back out or reroute around the charge station. With the arm tucked, sustained glancing contact can make the wheels steer along and away from the other bumper. The gyro controller corrects heading while the chassis moves. Drive commands still respect speed, acceleration and field limits. A hit can spin a wheel above its free speed. The controller limits motor current as it brakes the wheel. In Live **Q/E** overrides heading hold. Releasing the controls or using **Shift** cancels assisted recovery. **9** toggles passing assist.
- **Find a node.** If a bay stays blocked, assisted Auto can choose a nearby compatible open node using the measured pose, velocity, clearance, points, links and next trip out. Click a compatible node to pin it. A blocked release earns no points.

## Measure arm and drive overlap

The arm can open as the chassis turns and brakes. It waits for all wheels to clear the station ramps and checks field clearance, motor loads, wheel support and the path of the rollers and payload. A new threat can pause or reverse the reach while the drive keeps steering. Pickup and release require alignment. Once a cube is secure, the chassis can sidestep during the lift or leave as the arm folds after scoring.

Compare `?seed=1414&traffic=0` with `?seed=1414&traffic=0&arm=stopped` or use **Feed alignment → Arm timing**. The control disables planned overlap and keeps the reach guard and collision response active.

One traffic-free example from [the timing tool](tools/armTiming.ts) uses `cleanCycle(1414, 0, cube, moveArmWhileDriving)` for a high placement. Time runs from the previous settlement to the next. The two schedules use the same feed and drive endpoints.

| Piece | Overlap enabled | Stop first | Arm moving during drive, enabled / stopped |
| --- | ---: | ---: | ---: |
| Cone | 9.60 s | 11.26 s | 2.33 s / 0 s |
| Cube | 8.87 s | 11.40 s | 2.73 s / 0 s |

The tool samples at 180 Hz. It counts overlap when the front roller axle moves faster than 0.05 m/s relative to the chassis during a measured arm phase and the chassis exceeds 0.15 m/s. Run `bun tools/armTiming.ts 37:0:2` for clean-cycle averages and a paired traffic game. The traffic clock starts at the same instant, but different schedules can change encounters, retries and scoring choices. These examples measure simulated motion only.

## Watch the arm flex

Open `?mode=live&traffic=0&seed=1414` and press **P** to preload. Accelerate, reverse, and release the keys. Watch the tall elbow keep moving after the base brakes. Rotate with **Q/E**, cross the cable cover, then repeat empty. A steady speed on level carpet gives a much smaller response than a change of momentum.

In solo and Auto every joint is a motor, a gearbox and a control loop on the same engine as the chassis, so the arm trails its setpoint, sags and swings with the robot. Rewind plays back what was measured. Multiplayer draws some extra flex on top with five damped springs of up to 2° each. Motor sizes, masses and damping are estimates.

## Controls

| Keys | Action |
| --- | --- |
| W / S, A / D | Move across the lanes, away from or toward the grid |
| Q / E, Shift | Rotate, hold Shift to slow down and line up |
| P, C, X | Preload or unload in Live, change piece, request next pickup source |
| 1 / 2 / 3 | Hybrid, middle, high |
| 4 / 5 / 6 | Cycle preferred routes, toggle traffic, cycle camera subjects |
| 7 / 8 / 9 | Offset or center a feed, recover a dropped piece in Live, toggle passing assist |
| 0 | Toggle traffic predictions |
| G, arrow keys | Toggle nearest-node selection, aim manually |
| Space, Enter | Reach, raise and let go by hand, or run the selected node including pickup if needed |
| M, R | Switch Live and Auto, reset idle Live or rewind playback |
| Shift+R | Previous cycle in Auto, up to six recent plans |
| Space, ← / →, ↑ / ↓ | Play or pause a trajectory, step by 0.1 s or 1 s |
| [ / ], L | Adjust playback speed, loop Auto cycle |
| I, Y, V, H | Intake close-up, all grids, cycle cameras, reset view |
| J / K / U / O, Shift | Orbit, hold Shift to pan |
| + / −, B, F | Zoom, toggle joint labels, fullscreen |
| N, T | Toggle the floor trace and the 3D piece trace independently |
| Backslash | Show or hide the control panel |
| Z, Tab, Shift+Tab, Enter | Cycle workspaces, move focus, activate the focused control |
| Arrows on a slider | Adjust a joint, target, error, mass or time |
| ?, Esc | Keyboard reference, close a dialog or menu |

Click an available 3D ring or sidebar target to select a node. Drag to orbit, right-drag to pan, scroll to zoom and click the joint plot to seek. Switch to **Kinematics → Inverse** to drag a grip target or set it with sliders. On a phone, use the panel icon at the right end of the navigation bar to open the controls. The **Top** camera stays fixed over the full field so you can compare curved drives. The **Grid** camera frames all three sections. The **Side** camera isolates one section for clearance checks.

See [the teaching guide](TEACHING.md) for a 30-minute lesson, a worked example and programming challenges.

## Run and package

Use Bun for local development. Run the first two commands and open the URL the dev server prints. The remaining commands cover tests and packaging. Browser tests require Node 22.12 or newer and Google Chrome.

Vite ignores changes under `output/`, `cad/` and `.venv/` during development. Source edits can still trigger a full page reload, which clears the run and **Previous cycle** history.

```sh
bun install --frozen-lockfile
bun run dev
bun run check:season 2022 --seed 37 --seconds 10 --repeat
bun run check:robot src/2025/robots/atoll.ts
bun run typecheck
bun test --timeout 100000 tests
bun tools/benchmark.ts 1414
bun run build
bun run test:ui
python3 tools/package.py
```

The build writes the site in **dist** and seven standalone files in **output**. Carbon opens from **Arm Lab.html**, each other full match from **Arm Lab YEAR.html**, and the robot trials from **Arm Lab Bench.html**. Keep them in one folder for offline navigation. `python3 tools/package.py` bundles these in **output/Arm Lab - Offline.zip** alongside separate static and source archives.

To deploy on a static HTTPS host, upload the contents of **dist**. Relative paths work under subdirectories. Serve **assembly.bin** and **2024/robot.bin** as opaque binary files. The application decodes its internal gzip stream. The supplied CARBON wordmark identifies the simulator. The social images in `public/og-carbon.png` and `public/2024/og-encore.png` use each season’s robot assembly. The React interface uses KMR Waldenburg, its own [icon set](shared/ui/icons.tsx) and a neutral dark theme, so color on screen always belongs to an alliance or a game piece. Solo play needs no backend, tokens, hosted assets or user accounts. Remote multiplayer needs the [Vercel directory and regional servers](docs/architecture/app.md#multiplayer-authority-and-results). The public archive needs the [server function and storage](docs/architecture/app.md#public-match-archive). Distributing either build shares the simplified robot geometry with recipients.

**Typography.** Carbon and Encore load installed KMR Waldenburg faces and include an offline Inter fallback. The licensed website at `carbon.ihot1414.com` also self-hosts the original WOFF2 files. During a production deployment, [the font build](tools/website-fonts.mjs) reads these from `fonts/waldenburg/` in the project’s private Vercel Blob store and writes them to `dist/fonts/`. Keep the font files out of Git, ZIPs and portable HTML. Local development, tests and packaging need no storage token.

The optional demo generator uses Chrome to capture the actual app at 24 frames per second. Run it with an empty **output/frames** directory. The opening cycle plays at normal speed. The remaining footage shows a thrown cube, the first link, bumper contact, the teaching workspaces and recovery after a miss.

```sh
node tools/clip.mjs
ffmpeg -framerate 24 -i output/frames/%04d.jpg -c:v libx264 -preset fast -crf 16 -pix_fmt yuv420p -movflags +faststart 'output/Arm Lab Demo.mp4'
```

## Code map

The [app guide](docs/architecture/app.md) covers React, rendering, multiplayer and the year folders. The [architecture guide](docs/architecture/README.md) traces one Auto cycle and shows what to reuse next season.

- [Kinematics](src/2023/kinematics.ts) defines the joints, grip offsets, bumper envelope and forward and inverse equations. [Intake](src/2023/intake.ts) checks contact geometry.
- [Navigation](src/2023/navigation.ts) builds a visibility graph around expanded obstacles. It smooths the route with a cubic B-spline, budgets acceleration along the curve and reduces squared acceleration on the timed spline. [Handoff](src/2023/handoff.ts) checks overlapping drive and arm moves.
- [Field contact](src/2023/fieldContact.ts) checks the moving bumper at its measured angle against walls, dividers and station guards. With the arm tucked, a bumper can clear a guard tip even inside the planner’s turning margin. With the arm extended, the solver reserves extra turning room. Contact can stop motion into the guard while allowing the robot to slide along it.
- [Motion](src/2023/motion.ts) searches reachable grip poses, checks intermediate clearances and coordinates phases. [Approach](src/2023/approach.ts) works back from each stop to start the reach while driving. [Drive](src/2023/drive.ts) handles field-relative steering. [Physics](src/2023/physics.ts) models the modules, mass distribution, motor loads and stability.
- [Agreement](src/2023/agreement.ts) assigns columns before play. [Match](src/2023/match.ts) tracks grid occupancy, links and interrupted requests. [Alliance](src/2023/alliance.ts) infers teammate deliveries. [Game clock](src/2023/game.ts) measures 1414's periods and [loading](src/2023/loading.ts) checks alternate pickups.
- [Robot](src/2023/renderer/model.ts), [field](src/2023/renderer/field.ts), [layout](src/2023/fieldLayout.ts), [terrain response](src/2023/terrain.ts), [station meshes](src/2023/renderer/terrainModel.ts) and [lighting](shared/view/stage.ts) feed the [scene](src/2023/renderer/scene.ts). [Trails](src/2023/renderer/trails.ts) draws a rounded 32 cm wide ribbon and a 1.55 s fading piece trace. Colors show simulated speed. The width is a display choice. A Gaussian filter smooths the hand-driven trace without changing the physical path.
- [Controls](src/2023/ui/runtime.ts), [speed chart](src/2023/ui/profile.tsx) and [camera and playback tools](shared/ui/Tools.tsx) implement the classroom interface. [Tests](tests) exercise the planner and model. [Chrome checks](tools/browser.mjs) cover both builds, all 27 scores, replanning, reduced motion, mobile layout and interactive lessons.
- [Joint compliance](src/2023/compliance.ts) and [road input](src/2023/roadInput.ts) shake the arms that multiplayer draws. [Variation](src/2023/variation.ts) separates per-delivery draws from run-wide conditions.
- [Piece field](src/2023/pieceField.ts) steps all six robots, both charge stations and every cone and cube of a run in one [engine](docs/architecture/physics.md), with the setup, feeds and scoring that multiplayer uses. [Chassis](src/2023/chassis.ts) and [arm drive](src/2023/armDrive.ts) turn a plan into wheel and joint requests, and [opponents](src/2023/opponents.ts) drive the other five robots along their recordings. [Handling](src/2023/handling.ts) moves it along with the robot and collects what the wheels, the camera and the player know. [Rollouts](src/2023/rollouts.ts) predict throws and releases in an empty field. [Solo](src/2023/solo.ts) works the arm by hand. [Search](src/2023/search.ts) and [recovery](src/2023/recovery.ts) go after a cube that was knocked away or a piece that was missed.
- [Traffic](src/2023/traffic.ts) maintains the world clock. [Perception](src/2023/perception.ts) turns camera samples into short-term forecasts. [Passing](src/2023/passing.ts) compares steering commands, [passage selection](src/2023/passage.ts) checks alternate crossings, [the reach guard](src/2023/reachGuard.ts) coordinates the arm and drive and [avoidance](src/2023/avoidance.ts) assists Live driving. [Contacts](src/2023/contacts.ts) closes the loop: it reads the field, steers and records what happened. [Scoring](src/2023/scoring.ts) compares open nodes while loaded. [Recovery](src/2023/rejoin.ts) joins successive attempts. [Lookahead](src/2023/lookahead.ts) prepares playback in a worker and [course projection](src/2023/course.ts) draws the driver's current intent.

## Driving reference

The selectable traffic uses eight complete six-team recordings. Replacing a red robot mirrors the field and swaps the alliance colors. Tracks are filtered and adjusted for the modeled bumper and field boundaries, then played forward and backward. Regenerate the offline tracks with [packZebra.py](tools/packZebra.py).

Run `bun tools/benchmark.ts 1414` to sample 27 consecutive placements every 5 ms. It reports TELEOP points, elapsed time, release-to-motion delay, arm deflection, steering revisions, cube contacts, bumper clearance, motor utilization and time below 2.65 m/s during drive phases between field X = −9.5 and −2.5 m. Set the seed to 0 for calibration. A new seed can draw a different recording and change the pickup distance, so compare like runs. For a fixed recording, use the cycle count and zero-based recording index, for example `bun tools/benchmark.ts 4463 27 5`.

The Dynamics chart compares the planned drive with public [Zebra MotionWorks tracking from the 2023 Einstein playoffs](https://www.thebluealliance.com/event/2023cmptx). The analysis uses 68 robot-match tracks from 25 teams in 13 matches with data. It converts 10 Hz positions from feet to metres, splits missing or discontinuous segments, omits the first 18 seconds and estimates velocity with a nine-sample cubic Savitzky–Golay filter.

A crossing runs from the last sample inside one end’s 3 m line to the first sample inside the opposite line. Of 675 crossings, 459 stayed at or above 1 m/s with peaks no higher than 6 m/s. In that subset the median crossing took 3.5 s, the median peak was 4.33 m/s and the 90th percentile peak was 4.78 m/s. The timing excludes pickup, scoring and the two end zones. These are elite match references. The tags do not identify arm position, payload or robot heading. Reproduce the analysis with Python, NumPy and SciPy using `python3 tools/analyzeMatches.py`. The first run downloads [public match pages](https://www.thebluealliance.com/match/2023cmptx_f1m1).

## Geometry and scope

The supplied Onshape STEP provides the arm tubes, belts, sprockets, intake plates and drivetrain. Visualization edits include carbon-fiber twill, a gearbox opening, paired rollers, a continuous padded bumper and original condensed 1414 numerals inspired by Waldenburg. The belly pan has a lumped mass. The wrist stays in front and the chassis turns to reach behind it.

The powered rollers can catch one side of a cone tip or one shoulder of a cube. How far a piece is squeezed sets the grip of each tread, and the treads pull it in, turn it or push it away. Nothing guides it into the hand, so a bad angle can miss. At the grid the rollers drive the piece out as the wrist withdraws. A release alone earns no points. The piece must come to rest in the node.

The [FIRST 2023 field STEP](https://firstfrc.blob.core.windows.net/frc2023/FieldAssets/CHARGEDUP2023Field-STEP.zip) and [manual](https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf) supply field dimensions and scoring rules. The 16.541 × 8.016 m field includes both ends, 22-inch node spacing, double shelves, a side chute, tilting charge stations and cable covers. The blue robot scores in the three blue grid sections. The chute feeds the cone tip-first down a modeled 35° slope. A released cone drops over its post and leans against it. A cube bounces to rest on its shelf. Deck tilt follows wheel contact with an estimated restoring torque and a 15° limit.

The player lets a cone go in the chute once the robot waits below it. The spot, the angle and the push vary a little by delivery, and the cone slides down under gravity and friction. These ranges are estimates.

The cube leaves the single side chute with its center 0.90–0.96 m above the carpet. Compare the [side feed in Einstein Final 1](https://www.youtube.com/watch?v=yovTwDUIJI4&t=33s), [successive rebounds from the other camera](https://www.youtube.com/watch?v=bsm9PXHaclw&t=30s) and a [deflection in Final 2](https://www.youtube.com/watch?v=PFW2Sc3shaA&t=37s). Initial aims favor the loading lane. The inflatable can tumble, skid, rebound from the guardrail or get knocked away after it stops. Air drag slows it as much as gravity pulls it down.

The visible CAD retains its original REV modules. The solo speed model assumes an [SDS MK5i R2](https://www.swervedrivespecialties.com/products/mk5i-swerve-module) upgrade with a NEO, 6.03∶1 gearing and a 4″ wheel. Free speed is 16.9 ft/s (5.15 m/s). Every mode drives at up to 4.8 m/s, and plans allow for 6.15 m/s². Actual acceleration depends on mass, voltage, current, steering, traction and stability. See the [lesson](TEACHING.md) for arm reductions and masses.

**Simulation limits.** Chassis localization is idealized. Robots, arms, pieces and charge stations collide as rigid bodies with estimated friction, restitution and mass centres. The other robots’ arms stay folded in Auto and solo, because recordings only hold their paths. Cube observations use delayed physical states, with added measurement noise only on the other robots. Tread grip, friction and launch variability are estimates. Full match rules and electrical transients are outside the model. Timing and stability predictions need hardware validation. See [notices](public/NOTICES.txt).

## Rebuild meshes

The opponents come from [public CHARGED UP robot CAD](docs/architecture/2023-robot-cad.md). To add one from a STEP file, follow [the new robot guide](docs/architecture/new-robot.md).

The prebuilt mesh in **public** is sufficient to edit, run and deploy the application. The source archive includes tests and the scripts for building the standalone HTML, site files and demo. For geometry regeneration, supply the same revisions as **cad/robot.step** and **cad/field.step**. The original STEP files are excluded from the archives.

```sh
mkdir -p cad
uv venv --python 3.12
uv pip install cadquery-ocp==8.0.1.2.0 numpy==2.5.5 scipy==1.18.1 embreex==4.4.0.post1
.venv/bin/python tools/extract.py > cad/robot.txt
.venv/bin/python tools/extract.py field > cad/field.txt
.venv/bin/python tools/pack.py
.venv/bin/python tools/packField.py
bun run build
```

The packer selects occurrences by ID. Recheck occurrence tables, pivots and material assignments before changing STEP revisions. The packer quantizes positions to 0.1 mm, bakes occlusion by rigid assembly and batches by material.
