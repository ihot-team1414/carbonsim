# How Carbon chooses and drives a route

A robot stops at the chute. Should 1414 wait, drive around it or switch to a shelf? A steering correction can keep the pickup. A new pickup can keep the scoring node. Even after a route change, the wheels may still be braking for a nearby bumper.

See the [reuse guide](./README.md) and [simulation guide](./simulation.md). Use metres and simulated seconds. Field X points toward the grid, Z crosses the columns and yaw is in radians. A [`Pose`](../../src/2023/kinematics.ts) holds three relative arm angles in degrees followed by base X and Z.

## Pick one delivery

In [`runtime.ts`](../../src/2023/ui/runtime.ts), ordinary Auto starts with `match.auto(config, driver.pose)`. Traffic, teammate scoring, passing assist, automatic passage selection and arm overlap start enabled. This is continuous practice with 2023 teleoperated points. Auto makes a greedy choice each delivery.

1. **Decide who can score where.** [`gridAgreement`](../../src/2023/agreement.ts) tries six assignments of three contiguous columns per team. It maximizes the partners’ combined visits in earlier semifinals, then the less-served partner’s count, then the replaced team’s history. The assignment stays fixed through the attempt.
2. **Rank openings.** [`Match.choices`](../../src/2023/match.ts) checks ownership, occupancy and piece compatibility. Upper rows take cubes in each section’s centre and cones on the sides. Hybrids accept either. High, mid and hybrid pay 5, 3 and 2. Each additional disjoint horizontal triple earns 5 more. Sort by marginal points divided by estimated seconds, then higher gain, then shorter time. Estimates combine two drives with tabulated pickup and placement times. A nonzero seed perturbs estimates by up to 2.6%.
3. **Try full plans in order.** `Match.auto` normally considers both pieces at the preferred source before [alternate feeds](../../src/2023/variation.ts). It returns the first `plan` that builds, even if capture fails or the seeded release misses. It returns `null` when 1414’s nodes are full and throws if no candidate builds. `AutoTargets` controls redirects. `'pickup'` pins the selected node while allowing a feed change. A `Match` allows both.

## Turn the choice into timed motion

[`plan`](../../src/2023/motion.ts) builds phases with position, heading and speed as functions of time. A typical cycle runs through `To pickup → Approach → Intake → Grip → Tuck → Drive → Deploy → Place → Release → Stow`. A low cube can add `Lift` before `Tuck`. If the piece is still bouncing after `Stow`, `Settle` extends the plan.

**Pick the endpoints.** A chute cone takes a tip-first grip. A low cube always uses a throw. [`intercept`](../../src/2023/intercept.ts) compares cube faces and heading corrections up to 14°, charging for approach distance, turning, lateral error and setback. For a loose, upright floor piece, `floorApproach` samples 180 headings around the piece. The separate 1 cm `pickupSearch` is a Planning exercise. At the grid, `score` samples wrist tilts in 2° steps, solves inverse kinematics, weighs joint travel and time through withdrawal and stow, and tests the nominal release. A failed solve can move the base 1 cm closer per attempt.

**Route the chassis.** [`lanePath`](../../src/2023/navigation.ts) expands obstacles for clearance. `shortest` connects mutually visible corners and runs Dijkstra’s algorithm by Euclidean length. Short unobstructed moves can use `fitDrive` directly. For longer routes, `fairRoute` repeatedly moves control points to reduce bending while projecting them back onto the chosen side of obstacles, then fits a cubic B-spline.

**Budget traction.** `timedPath` caps speed at 4.62 m/s and reduces it in curves. Turning consumes acceleration `speed² × curvature`. Forward and backward passes use the remaining acceleration for speeding up and braking. It resamples every 20 ms and smooths acceleration on a second spline. Seed zero uses a reference line. Eligible seeded crossings compare bump, clear and station passages. Candidates can take up to 4.5% longer than the reference. Among those within 11% of the fastest, the draw favours lines maintaining 2.8 m/s through the measured crossing band. The reference remains a fallback. `travel` checks independent yaw schedules against the rotating bumper.

**Coordinate the arm.** `search` tries direct joint interpolation, then weighted A* on a 9° lattice with priority `distance travelled + 1.65 × estimated distance remaining`. It checks intermediate poses, caps expansions at 28,000 and shortcuts clear spans. `fit` rechecks the rounded spline. [`retime`](../../src/2023/physics.ts) stretches phases for motor, traction and stability loads, up to a fourfold scale. [`approachPhase`](../../src/2023/approach.ts) looks back up to 1.78 s from the stop and checks possible overlaps at 5 ms resolution. [`joinDrive`](../../src/2023/handoff.ts) can start departure during a tuck. If checks fail, phases stay separate. `?arm=stopped` disables scheduled arm overlap. See the [hybrid cone detour](../../tests/motion.test.ts) and [moving reach tests](../../tests/proactive.test.ts).

## Decide with what the robot knows

[`Traffic.start`](../../src/2023/traffic.ts) can change the pickup at departure, then compare first passages. [`checkRoute`](../../src/2023/rejoin.ts) runs successive commands against the world. Each stage has a requested `command` and a resolved `plan`. The simulator can compute the attempt ahead of playback. Decisions run in time order. A revision retains only events through the switch, including teammate placements.

- [`Perception.snapshot`](../../src/2023/perception.ts) uses up to 12 noisy, unoccluded readings from a 20 Hz camera with 7.5 m range and 80 ms latency. It fits recent positions and unwrapped heading with greater weight on newer samples. `forecast` holds translational velocity for 0.65 s, then damps it. Uncertainty grows up to a 0.53 m cap. Beyond 1.6 s `forecast` returns no robots. Route checks can still reserve an observed parked footprint. Predictions cannot query the recording. Changing an unseen turn preserves [earlier steering decisions](../../tests/observedDrive.test.ts).
- Odometry and bumper pressure can reveal a hit sooner. [`Alliance`](../../src/2023/alliance.ts) separately infers deliveries from post-contact positions, including a qualifying grid stop of at least 0.5 s. The public scoreboard exposes occupied nodes, rights and gain even outside camera range.
- The piece model gives Carbon information a real robot would need to estimate. [`rollouts.ts`](../../src/2023/rollouts.ts) rolls the announced throw out in an empty field, which gives an expected landing. It tests release poses the same way. `RollingPlan` samples the current command’s flight for approach corrections. [`Handler`](../../src/2023/handling.ts) keeps what happens to the cube apart from the later evidence that reaches the robot. A missed pickup can use the settled piece for recovery. See the [example of a deflected cube](./simulation.md#follow-a-low-cube).

## Change pace, passage or destination

Every 0.1 s [`Passing.update`](../../src/2023/passing.ts) checks [`RollingPlan`](../../src/2023/rolling.ts) for seeded throw corrections. With more than 80 ms of driving left and either tracks or a current offset, it can start a trial from measured drift when position error exceeds 4.5 cm. A valid [passage detour](../../src/2023/passage.ts) takes priority near a blocked station guard. Otherwise `maneuver` can keep a clear line immediately or compare progress rates 1, 0.91, 0.76, 0.53, 0.25 and 0 with lateral bends, retreats and short pushes.

Trials use 50 ms steps and must rejoin the reference. Cost includes delay, steering effort, peak danger and 1.25 times accumulated danger. Closing speed and uncertainty increase required room. Imminent risks weigh more heavily. If no trial succeeds, an unexpired command can continue. Without an active correction the default is full progress.

### Follow a blocked pickup in semifinal 8

The [SF8 loading test](../../tests/loading.test.ts) replaces 148 alongside [recorded partners 818 and 6329](../../src/2023/zebraData.ts). This fixture runs with teammate scoring and assignments off. Steering treats all five tracks alike. The test establishes a parked obstruction without identifying the blocker’s team.

1. Seven nodes are occupied. `nextDelivery` restores the low preference and `departure` carries 0.48 s of retraction. Auto chooses a chute cone.
2. Before feeding, [`Loading.observe`](../../src/2023/loading.ts) can switch an empty, tucked robot after fresh blockage persists for 0.3 s for cones or 0.2 s for cubes. An imminent throw has a faster check. A low cube can switch to a rail pass or change aim. `bestFeed` rejects failed grips and releases and weighs time to release, [path risk](../../src/2023/availability.ts) through the first 0.75 s of loaded driving, and tight clearance. At the switch, `checkRoute` preserves measured pose, velocity and camera history. The second stage reserves one parked footprint and takes a shelf.
3. With the node pinned, that delivery scores there. With full Auto, a third stage changes nodes after grip. [`Scoring.observe`](../../src/2023/scoring.ts) normally requires at least 0.19 s of evidence and 24 cm of room at another column. The test checks that the new target scores and the low preference returns for the next delivery. A [separate assignment test](../../tests/allianceReplay.test.ts) forces a redirect from node 3 to 5 while 0 stays forbidden.

**How a loaded redirect is ranked.** The piece is fixed and pickup time is already spent. `scoreOptions` minimizes a cost based on arrival time, lateral shift, change from the original lane, exit time and tight clearance. Each extra point subtracts 0.27 from that cost. `Scoring.observe` filters the alternatives, then tries up to three candidates with a brake based on measured motion. It checks release success, route risk and time until the rollers clear. A bypass can keep the original node. `checkRoute` allows up to three scoring revisions per call.

## Which command reaches the wheels?

In [`observedDrive`](../../src/2023/contacts.ts), each 1/180 s step samples the active route on the drive clock, scales velocity by progress rate and adds the passing offset. **A new trial can exist while recovery still steers.** If another robot pins 1414 with the arm tucked, [`ContactEscape`](../../src/2023/contactTracking.ts) can supply a waypoint. It takes precedence over backing out to turn, holding an exposed arm near a ramp and ordinary `DockTracker` correction.

`World.advance` normally uses the route target directly. After displacement, `follow` adds position correction to target velocity and corrects yaw separately. When `follow` is active, a waypoint replaces the target position and sets the target’s translational velocity to zero. The position error still commands motion. A guide can further change the request. On eligible tucked drives without a waypoint, [`BumperRoll`](../../src/2023/glance.ts) can steer along and away from sustained glancing pressure after 20 ms. It expires after 80 ms clear or 300 ms total. [Contact tests](../../tests/glance.test.ts) show the wheels responding before a camera frame arrives.

`follow` caps its translational request at 5.12 m/s. `wheelRequest` records it for display when available. Acceleration limits, `limitMotion`, field constraints and impulses determine actual motion. [`ReachGuard`](../../src/2023/reachGuard.ts) can brake or reverse the wrist independently while the chassis recovers. Displacement at docking holds progress before grip or release.

Compare `plan.observedAt?.(t, true)` with resolved `plan.sample(t)`. Waypoint and steering overrides flag `trackingError` as infinite. The [ribbon](../../src/2023/renderer/trails.ts) can project the local wheel request for a short preview, normally up to 0.4 s. A passage or scoring redirect can redraw much farther ahead. Check the [driven strip and issue-time tests](../../tests/trails.test.ts) before interpreting a jump as motion.

## Finish, retry and reuse

A continuous hold over 20 s or a 45 s overrun can end the drive unaligned. In looping Auto, `finish` checks these outcomes in order.

1. **Unaligned with no lost throw.** Call `rejoin` from measured motion. With a held piece and a board, it tries compatible alternatives in `scoreOptions` order. An empty robot can run `Match.auto` again before a feed.
2. **Lost throw.** A blocked pass can be abandoned and replaced via `retryThrow` or a prepared retry.
3. **Missed grip.** [`retryMiss`](../../src/2023/recovery.ts) considers recapture or a fresh feed.

[Changing the field](../../src/2023/switching.ts) preserves played motion and drops stale peer observations after a lineup change. After release, 1414 can reserve the node and depart during rebound. [`Lookahead.take`](../../src/2023/lookahead.ts) accepts prepared work only at a matching handoff, clock and board. A stale reply leaves synchronous planning in control.

For a new game, replace goal ranking, feed choices and mechanism checks first. For local driving, replace trial selection in `Passing.update`. Keep recovery and limits downstream. To change wheel authority, review waypoint selection and `follow` together. `?assist=0` removes Auto’s passing trials while physical contact still applies. Live manual steering has its own [`Driver.step`](../../src/2023/drive.ts).
