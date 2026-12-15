# Can two cyclers beat two passers?

This study describes revision `7c9d46d`. See the [follow-up with midfield handoffs](relay2024.md) for the next experiment and [the current match checks](2024.md#checking-recovery-and-passing) for the latest roster.

[Play the matchup](https://carbon.ihot1414.com/2024/?homeDefense=steal&defense=double&role=cycler&seed=81031&view=field) · [Draw a fixed opponent](https://carbon.ihot1414.com/2024/?homeDefense=steal&defense=random&role=cleanup&seed=37003&view=field) · [All 42 matched results](coordination2024.csv) · [How the pilots work](2024.md#how-the-cyclers-decide)

**The cyclers took more passes away, but Double passing still won most games.** In the original 18 games, the new pilots intercepted 220 of 695 opposing Teleop passes (31.7%), up from 142 of 709 (20.0%). Opponent Teleop Note points fell from 101.4 to 80.7. Ours also fell, from 54.1 to 43.6. We conceded 20.2 penalty points per game, up from 7.6. The extra penalties erased the improvement in the scoring gap.

The model still falls short of the winning alliance’s Teleop Note advantage in both [Einstein Final 1](https://www.thebluealliance.com/match/2024cmptx_f1m1) (64–36) and [Final 2](https://www.thebluealliance.com/match/2024cmptx_f1m2) (50–48). Those matches inspired the roles. These simulations use six copies of the same model with seeded variation. They cannot tell us how many passes real teams intercepted or why a particular robot missed.

## Results

Scores list 1414’s alliance first. Each row compares the previous policy from `66ec316` with coordinated cycling on the same seeds, colors and jobs. The first row repeats the earlier study. Only the other four rows contribute to the held-out total. W–L–T counts wins, losses and ties.

| Opponent | Games | Previous mean | New mean | Previous W–L–T | New W–L–T | Mean margin change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Double passing, original sample | 18 | 119.9–149.7 | 108.6–141.6 | 1–17–0 | 2–16–0 | −3.2 |
| Double passing | 6 | 105.7–146.0 | 117.2–134.5 | 0–6–0 | 2–4–0 | +23.0 |
| Single + defense | 6 | 92.7–115.5 | 78.3–117.7 | 0–6–0 | 1–5–0 | −16.5 |
| Previous Note stealing | 6 | 77.5–84.7 | 73.2–78.3 | 1–5–0 | 1–4–1 | +2.0 |
| Adaptive | 6 | 93.3–108.3 | 101.2–96.5 | 0–6–0 | 3–3–0 | +19.7 |
| **Held-out total** | **24** | **92.3–113.6** | **92.5–106.8** | **1–23–0** | **7–16–1** | **+7.0** |

- **Coordination worked.** Both cyclers scored in the Amp in 20 of 24 held-out games, up from zero. An empty cycler challenged a shot or pickup while the guard was active for 5.6 seconds per game. This measures assignments. A challenge can end without contact.
- **The gain came from limiting opponents and receiving more penalty points.** Our mean earned points fell from 85.4 to 77.7. Opponents fell from 103.8 to 88.8. Penalty points awarded to us rose from 6.9 to 14.8, while points conceded rose from 9.8 to 17.9. With no credit for drawing fouls, our training objective slipped from −28.2 to −29.1 on these games.
- **Single + defense exposed the largest cost.** We conceded 29.7 points per game against it, up from 14.2. Our Teleop Note average fell from 49.0 to 36.5. In the original Double passing replay we charged the Amp more often but scored only 6.8 amplified Speaker Notes per game, down from 8.1. Preserving clean exits from the opposing Amp and getting a second delivery home during the boost are the next priorities.

## Method

The [match runner](../tools/2024/coordination.ts) uses Bun 1.3.14 and the full 150-second game. The original replay uses 6427, 10589 and 50611, each with all three roles and both colors. Training uses 24509 for cleanup, 75313 for the stealer and 88237 for defense. Held-out seeds are 37003, 81031 and 66343 in the same role order. Every matchup uses both colors. The repeated seeds and roles are correlated. Six games per opponent give directional evidence only. Browser contact sequences can differ.

We tried three [coordination profiles](../src/2024/pair.ts) after developing the controllers. They vary relay distance, how long to wait after charging, when to swap hunters and how long to cover the receiving lane. Each played six games against Double passing and six against Adaptive with the same opposing profile. Mean earned points minus the opposing final score ranked profile 1 first (−21.75), followed by 0 (−22.75) and 2 (−26.33). An additional late-lane experiment on the training seeds scored −24.25 and was discarded. The shipped strategy uses profile 1 for both alliances.

The three fixed opponents keep the previous settings for both halves of each pair. For Adaptive, both versions face the same new coach. It switched tactics during every evaluation game. The opponent can react differently to each home policy. Both Auto scores matched within every pair. Rules, shot noise, drive limits and scoring stayed fixed. The results measure the combined changes.

In the CSV, `repeat` identifies the original Double passing games. Earned points exclude foul awards. Teleop Note points include the last 20 seconds, excluding Stage awards. The last four columns count interceptions by our alliance and total opposing passes released after Auto. The simulator counts an interception when the next pickup after a pass is by a rival, including after the Note lands.

## Reproduce

Run these commands at revision `7c9d46d` to reproduce the original profile search, evaluation and repeated sample. The historical controls for the fixed opponents were measured on the archived source. The runner retains the earlier policy as `old`.

```sh
for rival in double adaptive
do
  for profile in 0 1 2
  do
    bun tools/2024/coordination.ts --fit "$rival" "$profile"
  done
done | bun tools/2024/coordination.ts --rank

for version in old installed
do
  for rival in double single steal adaptive
  do
    bun tools/2024/coordination.ts --evaluate "$rival" "$version"
  done
  bun tools/2024/coordination.ts --repeat double "$version"
done
```
