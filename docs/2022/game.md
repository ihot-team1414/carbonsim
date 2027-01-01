# 2022 · Rapid React

Drive the first Blue robot in a six-robot match. Collect blue Cargo, shoot into either level of the shared Hub and climb the Blue Hangar. Every scored ball can come back into play. Color determines which alliance receives the points, even on a deflection.

## Driving Swift

Run `bun run dev` from the repository root and open `/2022/?mode=drive&seed=37`. All six robots drive autonomously for 15 seconds. **Skip auto** simulates those ticks faster. At Teleop you take over Blue’s first robot. Use `mode=auto` to watch all six pilots through the final assessment.

Drive **relative to the camera** with **W A S D** or the arrows. **Q / E** turn, **Shift** slows down, **C** changes cameras, **R** recenters and **P / Esc** pauses or resumes. For a first cycle, select **1** and hold **Space** to collect and line up. When the display says **Upper Hub ready**, press **V** with Space still held.

| Control | What to do |
| --- | --- |
| F · Intake | Hold to extend the carriage and lower the rollers. Approach a ball straight on at about 1 m/s. The carriage lifts after the rollers secure it. |
| 1 · Upper | Assist uses 1.8–3.6 m from chassis center to Hub center. Along a return, back out beyond 2.5 m to clear the wing. The manual range card spans 1.40–4.65 m. |
| 2 · Lower | Face a flat white fender. Assist uses 1.55–2.46 m. The manual card spans 1.33–3.03 m. Shooting between fenders risks hitting a column. |
| Space · Assist | Hold to approach visible blue Cargo. With Cargo aboard, keep holding to move into range, make room to turn and settle. Assist waits for a shot command. |
| V · Shoot | With Assist, hold V until aligned. Release V before or together with Space to cancel before firing. Without Assist, a tap with Cargo aboard queues a shot for up to 0.68 s while the hood moves, even if you’re moving or pointed away. With an empty intake, V alone reverses the rollers. |
| X · Climb | In the final 30 seconds, hold to approach the Hangar. Once aligned, the hooks run their own sequence. Allow about 20 seconds for the approach and a full climb. With fewer than five seconds left on approach, Swift aims for Low. |

On a [controller](../../shared/ui/game/controls.ts), use **A** for intake, **LT** for Assist, **RT** to shoot and **B** to climb. Hold LT and press RT when ready for an assisted shot. The bumpers cycle targets. **Start** pauses or resumes.

Swift is an original single-ball machine. All six shafts pull inward to collect and reverse to launch. A captured opponent ball is released. The [range card](../../src/2022/shooter.ts) interpolates hood pitch and tread demand, holding the nearest end setting outside the card. Squeeze, slip, hood flex, chassis motion and collisions affect the flight. A shot can miss, strike a rim, rebound or fall into the other goal.

## Clock and scoring

The [match](../../src/2022/game.ts) advances one 1/120-second step per call. A manual game can fast-forward Auto with 1,800 neutral steps. Teleop lasts 135 seconds including the final 30-second endgame. At 150 seconds the drive and mechanisms stop receiving player commands. Physics and the scoring sensors continue for ten more seconds. The simulation freezes at 160 seconds.

| Event | Match points |
| --- | ---: |
| Bumpers completely clear the starting Tarmac during Auto | 2 once per robot |
| Upper Hub | 4 through the five-second Auto assessment, then 2 |
| Lower Hub | 2 through the five-second Auto assessment, then 1 |
| Low / Mid / High / Traversal | 4 / 6 / 10 / 15 per robot |

The [referee](../../src/2022/referee.ts) checks the rotated bumper rectangle against the starting tape polygon. Free Cargo must cross a mouth downwards and then pass its internal sensor plane. Both intersections use the segment between physics steps. The tick that detects the sensor crossing sets the points, so a ball crossing by 20 s earns Auto value even though driving has switched to Teleop. Repeat credit stays disabled until the center reaches 1.37 m from the Hub axis or a robot grips the ball again. The driver-station indicators show progress toward 20 Cargo, reduced to 18 after five Auto scores.

[Climbing](../../src/2022/climb.ts) counts the lowest rung that still has a hook over it, once no tyre carries the robot. Mid, High and Traversal use alternating pairs. The controller only moves the arms. It lowers a free pair onto the next rung, pays out the old pair until the robot hangs from the new one alone, then draws itself in and hoists. The robot leans about 40° during each transfer and swings while the hooks change over. A full climb takes about 19 seconds from contact. A partner can swing a hanging robot at 3 m/s without unhooking it. A blow that throws the hooks clear of the pipe drops it, and the credit goes with it. The Hangar score freezes five seconds after the horn. Cargo sensors stay active for another five seconds.

## Field and model

The [field](../../src/2022/field.ts) is 16.4592 × 8.2296 m. X runs from Blue to Red, Z toward the scoring table and Y up from carpet. Each alliance starts with three preloads, six balls on the staging circle, one in a Terminal and one in front. All 22 retain their identities. The [Terminal players](../../src/2022/players.ts) lift the initial two balls for seeded Auto throws. Later feeds go through the guard near the arrival lane. Balls that share a slot wait their turn. Field staff return out-of-bounds balls near their exit. Hands use continuous kinematic motion until release.

The [Hub](../../src/2022/hub.ts) has a funnel, rim, rotating agitator and four sloping returns at each level. A horizontal 7.96 in tire in the upper funnel rubs against Cargo and can impart spin. Each upper exit narrows into a 10 in channel. Curved polycarbonate guides end 5 in before the deck flares to 31 in. A folded ridge and upright bounce plate can send a ball back over either side or let it roll off the end. The [modeled plate](../kickoff/observations/2022-chute.md#what-the-field-constrains) turns about 0.72° in the ramp plane, alternating directions between exits. Bolt clearance permits this fit. The video cannot resolve the actual angle. The upper edge is 1.705 m from the Hub axis. The lower tunnels end at 1.359 m, so the upper wings can intercept an otherwise clear shot.

Below, a tilted paddle sweeps the lower bowl and a 9.8% grade carries Cargo onto carpet or the cable cover. The seed sets the initial drive directions. Motor speeds are estimates, including 36 rad/s for the tire with its 12:1 gearbox. To back away from jams, a drive reverses over 0.1 s after 0.06 s above 8 N·m of opposing torque. Entry point, spin, contacts and congestion determine the return time. A scored ball stays in the simulation throughout its trip.

| Measurement | Model |
| --- | --- |
| Cargo diameter, mass and nominal inflation | 241.3 mm, 269.3 g, 3.5 ± 0.5 psi |
| Upper opening diameter and height | 48 in, 104 in |
| Lower opening diameter and height | 60⅛ in, 41 in |
| Low rung top above field carpet | 48¾ in |
| Mid, High and Traversal tops above the protective mat | 60¼ in, 75⅝ in, 91 in |

[Cargo](../../src/2022/cargo.ts) uses thin-shell inertia, felt over rubber, [drag and spin lift](../architecture/ball-flight.md), spin decay and rolling resistance under load. Rolling resistance is 0.010 on aluminum and 0.045 by default. Spin friction slows a ball twisting in place.

**Inflation varies by ball.** A [seeded match](../../shared/game/season.ts) draws 3–4 psi gauge independently of diameter (9.4–9.5 in), mass (±1%) and friction (±3%). The [limits profile](../kickoff/specimens.md) extends diameter down to 9.2 in. Only pressure has a FIRST inspection range here. The other spreads are estimates. A ball keeps its properties through repeated trips. The model omits leaks, uneven walls and progressive wear.

For pressure ratio `p = psi / 3.5`, the [sampler](../../shared/physics/rigid/variation.ts) scales stiffness by `p`, firming depth by `1 / √p` and restitution by `√(0.6 + 0.4p)`. The 40% pressure-sensitive share of rebound energy was chosen using [FIRST’s typical 25–30 in rebound from 36 in](../kickoff/observations/2022-bounce.md#pressure-and-rebound). Both heights use the ball’s underside. The nominal-carpet trial at 120 Hz gave 647, 684 and 722 mm at 3, 3.5 and 4 psi. These are simulation outputs. FIRST gives no pressure curve and [field variation](../kickoff/observations/2022-bounce.md#seeded-drops) can move a rebound outside the typical band.

The [pilots](../../src/2022/pilot.ts) know the taped layout, Hub and Hangars. They use their own odometry, joint and roller feedback, plus [20 Hz camera samples](../../src/2022/vision.ts) delivered after 80 ms. The Hub and closer robots mask detections. The cameras provide ideal visible centers and tracked identities. Estimated ball velocity comes from successive delivered samples. Drivers pick separate collection sectors and stagger their turns into the Hangar. A side approach goes around the front post to leave room for a climbing partner.

### Swift contact estimates

Each [Swift collider](../../src/2022/robot.ts) names the surface Cargo touches. A facing or wear strip covers the whole corresponding collision shape. The table gives the dry sliding friction (μ) and normal rebound speed ratio (e) for **Cargo against that surface**, after combining the [shared material values](../../shared/materials/index.ts). The choice of stock and the contact coefficients are estimates for this original robot design.

| Exposed part | Surface | μ | e |
| --- | --- | ---: | ---: |
| Perimeter bumper | Fabric over foam | 0.612 | 0.428 |
| Backstop behind the intake wheels | Polyurethane foam | 0.714 | 0.309 |
| Rails, fork, machined hood and dogleg plates, carriages and hook shafts | Aluminum | 0.374 | 0.956 |
| Fork slide and telescoping sleeves | UHMW polyethylene wear strips | 0.204 | 0.846 |
| Hood pivot bushings | Acetal | 0.238 | 0.874 |
| Hook saddles and toes | Steel | 0.408 | 0.983 |

Each shaft carries two powered wheels. Nominal values are 5,500 N/m radial stiffness per wheel, 1.25 tread friction, 80 N motor pull per shaft and 14 m/s full tread speed. Collection requests 40% speed. The [pilot](../../src/2022/pilot.ts) backs out of an assisted pickup if the summed normal load on one piece exceeds 650 N or another robot contests the pickup nearby. This threshold measures squeeze, a different quantity from tangential pull or ball inflation.

The nominal 206 mm wheel gap leaves 35.3 mm of geometric interference. The two rows sit off the ball’s centerline and the ball and treads both give. [Filmed roller overlap](../kickoff/observations/2022.md#compression-at-the-rollers) includes occlusion. Measure force against displacement on your own wheel and ball before changing stiffness.

### Simplifications

- The 2.12 m upper and 0.62 m lower sensor planes, funnel necks, internal guides, ramp slopes, agitator speeds, roller compliance and shot calibration are simulation estimates. The spoke web, fine truss bracing, fasteners and tape are visual details. The collision model uses the larger load-bearing members.
- [Motors, tyres, hooks and contacts](../kickoff/tipping.md) move every robot on the floor and on the rungs. Link masses and gear ratios are estimates. Climbing-tube flex and cable tension are left out.
- Match points cover Taxi, Cargo and Hangar. The game does not adjudicate penalties, fouls, protected-zone interference, ranking points or every permitted combination of supporting contacts. Each machine handles one Cargo, though the sport allows two.
- Human-player trajectories and field-staff handling are simplified. Agitators and other balls can delay returns. A blocked shot or failed climb receives no automatic retry credit.

## Verification

From the repository root, repeat the opening second or choose a focused check. The last command includes the full match.

```sh
bun run check:season 2022 --seed 37 --seconds 1 --repeat
bun test tests/rapidRebound.test.ts tests/pieceProfiles.test.ts
bun test --timeout 100000 tests/rapidReactDriving.test.ts tests/rapidReactChute.test.ts
bun test --timeout 100000 tests/rapidReact*.test.ts tests/rapidRebound.test.ts tests/shared.test.ts
```

**Shot timing.** The [stationary sweep](../../tests/rapidReactShot.test.ts) uses a nominal robot and ball on one clear 21° line. It fires every 25 mm from 1.40 through 4.65 m. Start the clock when Cargo first clears the rollers, then interpolate the descending rim crossing. The [two 1577 shots](../kickoff/observations/2022.md#shots-from-two-views) used in tuning took 1.05 and 1.06 s from **ball** ranges of 2.49 and 3.53 m. Swift’s [corresponding trials](../kickoff/observations/2022.md#swift-comparison) used **chassis** ranges of 2.75 and 3.75 m and a lower release height. The sweep checks the tuned settings. Test moving shots, different approaches and seeded hardware separately.

**Returns.** Time the ball between 0.80 and 1.30 m along the same upper chute. Record its last loaded Hub contact and its first carpet or cable-cover contact separately. [Footage projected at the modeled grade](../kickoff/observations/2022.md#speed-before-the-deflector) gives median speeds of 0.91 and 1.01 m/s on two ramps. In [two landing samples from that match](../kickoff/observations/2022.md#upper-ramp-sideways-spread-and-rebound), 7 of 10 and 4 of 13 first landings were within 1.85 m of the Hub axis.

The [revised guide and plate study](../kickoff/observations/2022-chute.md#paired-runs) reports 60 short landings in 192 nominal six-ring drops, up from 36 on the earlier geometry and material settings. The [long returns still land sooner and closer to the chute axis](../kickoff/observations/2022-chute.md#remaining-differences) than the small Far sample suggests. The [chute tests](../../tests/rapidReactChute.test.ts) check for stalls, energy gain, gate speed and landings on both sides of the distance threshold. The isolated starts cannot establish the frequency of short returns in play.

**Contacts and scoring.** The [physics tests](../../tests/rapidReactPhysics.test.ts) exercise surface pairs, pickups, rim deflections, alternating arrivals, Terminal feeds and hook contacts. [Driving tests](../../tests/rapidReactDriving.test.ts) cover cancellation, wing clearance, fender pickups and late climbs. [Match tests](../../tests/rapidReactMatch.test.ts) cover delayed vision, Taxi, repeat suppression, manual handoff and the 19,200-tick match including review.

## Sources

- [FIRST 2022 game manual, §§5–6](https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=19) covers the arena, return timing, Hangar dimensions, station lights, staging and scoring. [§5.7](https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=38) specifies the nominal ball and typical rebound. [§8](https://firstfrc.blob.core.windows.net/frc2022/Manual/2022FRCGameManual.pdf#page=65) describes human delivery.
- [FIRST FE-2022 layout and marking diagram, sheets 3–5](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022LayoutMarkingDiagram.pdf#page=3) supplies the field angles, Tarmacs and staging locations.
- [FIRST field drawings, GE-22419](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=190) identify the upper funnel panel material. [AndyMark’s Cargo listing](https://andymark.com/products/cargo-for-rapid-react) describes the felt and rubber construction.
- In the same drawings, [GE-22300 sheet 6](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=77) gives the lower span and upper overhang. [GE-22391 through GE-22399](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=155) show the upper exit and deflectors. [GE-22432](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=196) and [GE-22447](https://firstfrc.blob.core.windows.net/frc2022/FieldAssets/2022FieldDrawings-RAPIDREACTSpecific.pdf#page=214) show the high agitator drive and tire.
