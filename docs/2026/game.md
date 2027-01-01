# 2026 · REBUILT

Open `/2026/` and choose **Drive Peregrine R** to take the first Blue seat or **Watch match**
to let all six robots drive themselves. **Skip auto** runs through Auto and its scoring
assessment. Take control when **Transition** appears at 2:20 on the clock.

## Driving Blue

**Collect with the front. Shoot over the rear.** Use WASD or the arrows to move relative to
the camera, Q/E to turn and Shift to slow down. C changes cameras, R recentres the view and
P or Esc pauses and resumes. Drag the timeline to review a play without changing the live match.

| Keyboard | Gamepad | Action |
| --- | --- | --- |
| F | A | Hold to extend the intake. Drive into loose Fuel, then release to fold the rollers back in. |
| Space + F | LT + A | Turn toward a visible ball. Let go of movement to approach it automatically. Seeking stops at 16 aboard. |
| 1 / 2 / 3 | LB / RB to cycle | Select Range, Lob or Flat. Range switches to the Lob angle below 2.35 m. |
| V | RT | Hold to spin up and feed. At least one bumper corner must reach the Blue side of the starting line. |
| Space + V | LT + RT | Aim the rear at the Blue Hub. Release movement to give assist room to turn and back away. It seeks at least 2.16 m of range, or 2.85 m for Flat. |
| X | B | Drive home, then hold to align the rear hooks and climb. Allow about 11 seconds **after alignment** for Level 3. |

On [touch screens](../../shared/ui/game/Touch.tsx), **Eject** shoots and **Special** climbs.
[Assist](../../src/2026/pilot.ts) controls heading. You can still strafe. Release Space to
steer away if a wall blocks the pickup. Slow down over bumps to avoid spilling the
[open hopper](hopper.md). Stop for a more repeatable shot.

**Fuel** counts balls aboard. **Hood exits** counts outward sensor crossings after
tread contact, even when a bump pushes a ball through with the motors off. The display
changes to **Tower** when climbing. Once the shift order is known, **Blue Hub** shows the time until the next
change in activation. You can fire while the Hub is dark.

## Clock and scoring

The [match](../../src/2026/game.ts) runs at 60 Hz. The scoreboard counts down from 2:43 to
the horn. The timeline uses elapsed time and includes the final three seconds at 0:00.

| Elapsed time | Phase | What to watch |
| --- | --- | --- |
| 0–20 s | Auto | Both Hubs active. Pilots drive all six robots. |
| 20–23 s | Auto assessment | Drives disabled. Both Hubs still count. |
| 23–33 s | Transition | Both active. A white light circles the Hub that goes dark first. |
| 33–58, 58–83, 83–108, 108–133 s | Shifts 1–4 | The active Hub alternates every 25 s. A pulse warns of shutoff. |
| 133–163 s | End game | Both active. Leave time to approach the tower. |
| 163–166 s | Final assessment | Drives disabled. White lights while the counters finish. |

The Hub of the alliance with more **Auto Fuel** goes dark first. A seeded draw breaks ties. Tower
points do not affect the order. Each [outlet sensor passage](returns.md) earns the Hub’s
alliance one point if the [scoring window](../../src/2026/rules.ts) is open. A Hub going
dark at 33 s still scores through the last tick before 36 s. A ball waiting inside can
also score after the Hub lights again. Leave time for flight **and** the queue.

At 20 s each supported Level 1 robot earns 15 points, up to two per alliance. At 166 s
each supported robot earns another 10, 20 or 30 points for its final level. The
[climber](../../src/2026/tower.ts) reads which pipe its hooks are over and uses
bumper clearance to determine the level. An Auto climb can lower again in Transition.
Line up within 3 cm of the tower’s centre. The rear bumper covers each upright by only a
centimetre, so a foot on either side slides out with the hooks and holds the frame off.
In Drive mode the Blue teammates leave the final tower approach to you.

## Field and model limits

- The [welded field](../../src/2026/measurements.ts) uses metres, +X from Blue to Red,
  +Z to a Blue driver’s right and +Y up. The [15° bumps](../../src/2026/field.ts) rise
  6.513 inches. The 50.34-inch-wide trenches give 22.25 inches of overhead clearance.
  A folded Peregrine fits on level carpet. A raised mast can catch.
- The pilots use odometry, hopper count and delayed observations of floor balls. The
  camera samples at 15 Hz with 80 ms latency, a 4.3 m range and approximate occlusion.
  A robot or ridge can hide the ball you want.
- [Peregrine](../../src/2026/pair.ts) is an original swerve design with a nominal dry
  mass of 64.35 kg including the estimated four-shaft assembly. The match models wheel loading, tipping and reactions from loose Fuel.
  On the tower it [hangs from its hooks](../architecture/physics.md#hanging-robots), leaning on
  the uprights with its feet, and can be swung or knocked off. Its motors pull it up against its
  weight. Cable dynamics are left out.
- The [hopper](../../src/2026/indexer.ts) starts with eight loose balls. Its seeded loader fits their measured diameters around the deck, baffle and rails before gravity takes over. The loader never moves them again. An exit is a crossing at the hood after wheel contact. A shot can fall short, bounce back in or collide with another shot. The same ball can leave twice. The counter tracks each exit separately from each score.
- [Fuel](../../src/2026/fuel.ts) is nominally 150 mm and 215 g. The seed varies diameter
  (149.76–150.88 mm), mass (206–223 g) and stiffness (0.72–1.28× nominal) using
  [team measurements](../kickoff/observations/pieces.md#2026-fuel-measurements-and-video).
  The [flight model](../architecture/ball-flight.md) estimates drag and spin lift.
  The nominal carpet rebound speed ratio is 0.715. [Filmed impacts](../kickoff/observations/2026-bump/README.md)
  give separate estimates for the textured Bump, thin Hub face and return deck.
  Balls do not wear during play.
- The [game manual](https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf)
  and [field drawings](https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dimension-dwgs.pdf)
  are competition references. The simulator scores Fuel and tower points. It omits foul
  calls, ranking points and human-player strategy. The outpost sequence is an estimate.
  The [powered Hub](counter.md) follows the field drawings and March change. Motor
  duty, grip, inertia and local compliance still need measurements.

## Check a run

Use `/2026/?mode=drive&seed=37&paused=1` to start paused with a repeatable layout.
From the repository root, check the [rules](../../tests/rebuiltRules.test.ts),
[robot contacts](../../tests/rebuiltContact.test.ts) and [fast collisions](../../tests/rebuiltCcd.test.ts),
then inspect the first three seconds with all six pilots.

```sh
bun test --timeout 30000 tests/rebuiltRules.test.ts tests/rebuiltContact.test.ts tests/rebuiltCcd.test.ts
bun run check:season 2026 --seed 37 --seconds 3 --json
```

Expect 504 balls and 180 ticks in the short trace. Omit `--seconds 3` for the full 9,960
ticks. The [match tests](../../tests/rebuiltMatch.test.ts) also cover the handoff and replay.
