# Note stealing against Double passing

This historical study uses the roster at `dd757d2`. See [current recovery and passing checks](2024.md#checking-recovery-and-passing) for the updated practice settings.

[Watch 1414 cycle on red](https://carbon.ihot1414.com/2024/?role=cycler&homeDefense=steal&defense=double&seed=47917&side=red&view=field) · [All paired games](relay2024.csv) · [Controller guide](2024.md#how-the-cyclers-decide)

**Note stealing won 26 of 36 fresh games, lost nine and tied one.** The previous version won seven. Mean margin moved from −24.6 to +13.7 points and improved in 29 pairs. With 1414 starting as the Note stealer, its alliance went 11–1. Each of the six seeds produced at least four wins across the six combinations of role and color.

## What changed on the field

- The [hunter](../src/2024/cycle.ts) estimates when an incoming pass will cross the receiving lane from two delayed camera frames. The pilot uses an approximate landing band because the camera supplies no height. It adjusts the intake angle and drives through the drop. A nearby pickup gets priority over a long chase behind a Stage foot or an optional defensive challenge.
- The [two cyclers](../src/2024/pair.ts) reconsider the handoff until feed begins. A receiver moving upfield can pick up a short pass on neutral carpet. For a teammate near the Speaker, the hunter drives clear of the opposing Wing and passes home. Back at the Speaker, the receiver can score without waiting for the hunter to drive the other half of the field. Coverage, a short amplification window or the final trip can make a carry worthwhile.
- The [rail guard](../src/2024/press.ts) takes space ahead of one loaded runner. It resets across the gap on the empty return. A referee pin count still takes priority. The inside Stage route remains open to the second passer.

Red 47917 is a useful example of both jobs changing hands. In the Bun run, 1414 threw six Teleop passes and scored six Amp and five Speaker Notes. P1 threw ten passes and scored four Amp and four Speaker Notes. Their alliance won 93–85. Browser trajectories can diverge from those numbers.

## Fresh games

Scores and records put 1414’s alliance first. Records are wins–losses–ties. The color and role rows each subdivide the same 36 games.

| Sample | Previous record | New record | Previous mean score | New mean score |
| --- | ---: | ---: | ---: | ---: |
| All | 7–29–0 | 26–9–1 | 109.0–133.6 | 104.3–90.6 |
| Blue | 3–15–0 | 11–6–1 | 105.7–137.8 | 100.9–94.2 |
| Red | 4–14–0 | 15–3–0 | 112.3–129.4 | 107.6–86.9 |
| Cleanup | 2–10–0 | 7–5–0 | 105.8–133.7 | 105.3–92.4 |
| Note stealer | 3–9–0 | 11–1–0 | 111.3–134.5 | 105.3–83.4 |
| Defender | 2–10–0 | 8–3–1 | 109.8–132.7 | 102.2–95.9 |

**Most of the gain came from denying supply.** The opposing alliance released 30.7 passes per game, down from 38.1. We intercepted 650 of 1,106 (58.8%), up from 471 of 1,373 (34.3%). Opposing Teleop Note points dropped from 78.0 to 37.5. Ours rose from 47.3 to 56.1, including 9.1 amplified Speaker goals per match, up from 7.5.

Of those 650 interceptions, the interceptor passed 607 onward. The receiving teammate scored the same Note on its next release 539 times. Another 34 went straight from the interceptor to a goal. These direct and assisted conversions rose from 435 to 573, even though conversion per interception slipped from 92.4% to 88.2%. Across all passes, 164 left from the opposing Wing. There were zero G414 calls against us in the fresh games. A collision or long bounce can still send a midfield outlet over the line.

Our average scoreboard total fell by 4.7 because we drew fewer fouls. Earned points rose from 89.3 to 98.1 while foul awards to us fell from 19.7 to 6.1. We conceded 11.7 points per game, down from 14.1. Subtracting both sides’ foul awards from the recorded results gives **29–7**. That calculation leaves the actual in-game decisions intact.

**Blue cleanup is the remaining weak spot.** It went 1–5, including three losses with a lead on earned points. In replays of those six blue games the referee charged our alliance 80 points around the Amp, 50 around the Stage and five at the Source. The six red cleanup games went 6–0. These small groups cannot establish a general field-side advantage.

## Earlier fixtures and other opponents

| Opponent and sample | Games | Previous record | New record | Previous mean score | New mean score |
| --- | ---: | ---: | ---: | ---: | ---: |
| Double passing, original | 18 | 2–16–0 | 14–4–0 | 108.6–141.6 | 109.7–86.4 |
| Double passing, previous evaluation | 6 | 2–4–0 | 5–1–0 | 117.2–134.5 | 109.3–99.5 |
| Single + defense | 6 | 1–5–0 | 0–6–0 | 78.3–117.7 | 68.2–120.5 |
| Adaptive | 6 | 3–3–0 | 4–2–0 | 101.2–96.5 | 90.2–82.2 |

Across all 60 Double passing games, the record moved from 11–49 to **45–14–1**. The 24 earlier games were already familiar. Keep the 36 fresh games separate when judging generalization. The six Single + defense games exposed a cost. Our Teleop Note points dropped from 36.5 to 26.5 with less opposing supply available to steal. Adaptive can use the updated cyclers itself, so that row compares two versions of the entire matchup.

## Reproduce the comparison

The previous revision is `7c9d46d`. Each row uses the same seed, color, 1414 starting job and opposing strategy in both versions. The two Auto scores matched in all 72 pairs. We changed the two cyclers and their rail guard together. The trials cannot separate each change's contribution. Double passing, drivetrain, sensors, shot variation, physics, scoring and referee settings were unchanged.

The pilots are hand-written decision rules. We tried combinations of receiver positions, support time, pickup prioritization, return timing and guard positioning on development seeds 24509, 75313, 88237, 13099 and 44641. We selected a version that won 14 of 18 development games and passed the existing role and handoff checks. The installed coordination profile stayed at index 1. The six fresh seeds were reserved before tuning. Each seed appears with three jobs and both colors. These are correlated simulations, and the ratings apply to this opponent and runtime.

Run from the repository root at revision `dd757d2` with Bun 1.3.14. The runner adds after-match accounting to both versions. Use a separate directory for the previous source.

```sh
previous=$(mktemp -d)
git archive 7c9d46d shared src/2024 tools/2024 | tar -x -C "$previous"
cp tools/2024/coordination.ts "$previous/tools/2024/"
for root in "$previous" .
do
  bun "$root/tools/2024/coordination.ts" --relay double installed
  bun "$root/tools/2024/coordination.ts" --repeat double installed
  for rival in double single adaptive
  do
    bun "$root/tools/2024/coordination.ts" --evaluate "$rival" installed
  done
done
```

The [CSV](relay2024.csv) labels the six new seeds `fresh`, the original sample `repeat` and the three smaller evaluations by opponent. Old and new columns give 1414’s side first. Earned points exclude foul awards. Teleop Note points include endgame Notes and exclude Stage awards. Interceptions count the first pickup by the opposite alliance after a pass. Wing releases count passes released in the opposing Wing. Transfers count G414 calls against our alliance. The [runner](../tools/2024/coordination.ts) checks the next release of the same Note by the interceptor for a direct score or relay, then the receiving teammate’s next release of that Note for an assist.
