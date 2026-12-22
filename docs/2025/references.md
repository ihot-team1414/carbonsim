# Pre-2025 robot references for REEFSCAPE

Pre-2025 robots only. "(calc)" is our arithmetic from linked numbers. "Free speed" ignores load and acceleration. **Bold** rules are our inferences.

## Robots

| Team, year, robot | Take from it | Hard numbers | Link |
|---|---|---|---|
| 254, 2018 Lockdown | Continuous rope elevator that also climbs | 4x 775pro, 12.06:1 / 42.44:1, 11.83 / 3.36 ft/s (free speed); 1/8in Dyneema; 1.75in spools | [p12-13][b18] |
| 254, 2019 Backlash | One end effector, two game pieces; gas-spring arm | 1 stage, 3x 775pro, 29.87:1, 5.47 ft/s; intake cut from 15.7 to 10.2 lb | [p20-25][b19] |
| 254, 2022 Sideways | Climb that tilts the robot off a reaction arm | 1 Falcon, 41:1, 11 in/s, 500+ lb loads | [p18][b22] |
| 254, 2023 Breakdown | Light carriage, one motor per axis, low ballast | 41.5in travel, 1 Falcon, 4.64:1, 24T HTD5; 26x26in frame | [p11-13][b23] |
| 254, 2024 Vortex | Fast one-motor winch | 1 Kraken, 11:40 then 14:42 (10.9:1 calc), 1/2in hex spool, ~1 s | [p16][b24] |
| 1323, 2019 | Three-stage continuous rope, no springs | 2x 775pro; ~1 A per motor to hold the carriage | [rigging][m17], [motors][m45], [hold][m52] |
| 4414, 2023 Tsunami | Belt-in-tube continuous elevator | 2 motors, 5.6:1, 36T HTD5 18mm belt; 135 in/s free (calc) | [write-up][h155], [motors][h91] |
| 1678, 2023 Tangerine Tumbler | Three-roller cone/cube intake; low CG | 2 Falcons, 3:1, 1.04 m travel, ~83 in/s cruise (calc); 87 lb | [code][c23], [weight][c101] |
| 2910, 2023 Phantom | Stiff, low-backlash arm | Shoulder 112:1, wrist 39.5:1, extension 4.27:1 (calc); 100 in/s extension cruise | [code][j23] |
| 3476, 2019 Cloudbreak | Two-stage lift plus linear reach | 60.8in travel, 17.18 lb, 2x 775pro, 56 in/s | [binder][o19] |
| 2056, 2023 | Rollers that centre a long object | Pinching side rollers timed by sector gears; 133:1 shoulder | [p11, p16][op23] |
| 1414, 2024 Encore | Our own dead-axle rollers | 1.25in OD tube + 1/16in silicone | [post][i7] |

## 1. Elevators

- **Time to height.** 254 aims for 0.25-1 s per motion and under 40 A per motor ([post][p106]). Lockdown's target was under 0.75 s full height ([p13][b18]). Breakdown's 0.4 s is a constant-speed calculation ([sheet][p6]).
- **Reality check.** 3476 wanted under 0.75 s, but 60.8in at 56 in/s needs at least 1.09 s (calc, [binder][o19]). 1678's profile gives about 0.7 s for 41in (calc, [code][c23]).
- **Speed limit is stiffness.** 254 was limited by stiffness and endpoint bounce, not motor power ([post][p40]).
- **Rigging.** Continuous moves only the light carriage first. Cascade keeps more overlap at mid-height, and 254 chose it for a light horizontal axis ([post][p34]). frcdesign notes cascade raises CG mid-travel ([guide][fd-el]). 1323 much preferred continuous rope to its past cascades ([post][m17]).
- **Belt vs rope.** 4414's belt was near zero maintenance but needs few redirects and precise assembly ([post][h155]). 1678 had to retie stretched rope ([post][c20]).
- **Structure.** 2x1x1/16in uprights recur ([254][b23], [3476][o19]). Use 3/4in OD bearings; 4414 saw smaller ones crack or wear into tubes ([post][h155]). 254 doubles them up ([post][p84]). 4414 aimed for over 6in between bearing centres ([post][h170]).
- **Springs.** 4414 wore out 3-4 sets ([post][h187]). 1323 skipped them ([post][m38]).
- **Architecture hindsight.** After 2019, 254 said it would pick a two-stage elevator plus linear depth over a double-jointed arm ([post][b30]).

**Rule: continuous two- or three-stage lift, 1/16in uprights, 3/4in bearings, 80-110 in/s, 0.5-0.75 s real travel. Tie the top of the uprights together: 1678 needed braces to stop them spreading and racking ([post][c64]).**

## 2. End effectors

- 2011: roller claws were best at acquiring tubes, but spitting them out could cause bounce. Many of the best opened their jaws to release ([post][t8], [post][t9]). Forum opinion, inflated tubes.
- 254 2019: jaw closed for hatches, open for cargo, using 3in flex wheels and 1/4in polycarbonate plates ([p24-25][b19]).
- 254 2023: 3in flex wheels centre, 2in rollers grip the cone at three points, 1 Falcon at 3.5:1 ([p15][b23]).
- 1678 2023: front two rollers take cones, the back one retains cubes ([post][c216]).
- Hard object, compliant roller; soft object, rigid roller ([golden rules][fd-in]).

**Rule: compliant rollers for hard PVC CORAL, a firmer grippy surface for ALGAE, a hard stop that sets CORAL depth, and a sensor. Test whether release needs an opening jaw.**

## 3. Floor intakes and handoff

- Roller surface speed should be at least twice robot speed ([golden rules][fd-in]). 254 later said this does not hold for objects that don't roll, and ran about 15 ft/s in 2024 ([post][v21], [p11][b24]). CORAL rolls only sideways, so both cases apply.
- 254 2023: 1.25in OD, 1/8in wall polycarbonate roller, rack-and-pinion deploy, 8 lb complete ([post][p68]).
- 4414's late-2023 cube robot links both intake sides with a through-shaft for stiffness; pivot about 30:1, one Falcon ([shaft][h247], [ratio][h222]).
- 1678 2024 slapdown: 45:1, 400 deg/s ([code][c24]).
- 2056 2024: about 1/8in compression against carpet and 1/4in in the conveyor, on foam notes ([p8][op24]).
- 1678's early 2023 intake twisted and missed cones ([post][c161]). 1690 regretted a loosely controlled cone handoff ([post][o1]).

**Rule: brace the intake in torsion, centre CORAL before it leaves the intake, and never let go of it during handoff.**

## 4. Climbers

- 254 2024: one Kraken at 10.9:1 lifted the robot 16in; brake mode held it ([p16][b24]).
- 1678 2024: two motors, 8:1, 0.655in spool ([code][c24c]).
- 3476 2019: under-robot lever, 2 NEOs, 460.8:1, ~1.6 s, sized for ~300 ft-lb ([p7, p18][o19]). Closest pivot-style lift found.
- 254 2017: elastic slack let the rope wrap before taking load ([p23][b17]).
- **Holding is inconsistent.** One Falcon at 20.25:1 on a 0.75in spool alternated between holding and drifting ([post][r22]). An 85 lb robot at 25:1 held for only 4 s, so that team added a latch ([post][r2]). 20:1 worm gears held for years in another team's lift ([post][r46]).
- A loose ratchet handle once injured a student; fasten it with metal ([post][r18]).

**Rule: one or two motors, small spool or high-ratio pivot, and a passive latch or ratchet. Do not rely on brake mode. Capture the cage passively first, then load it.**

## 5. Drivetrain, packaging, style

- Perimeter tubes: 1/8in wall ([materials][fd-mat]). 1678 switched its side rails to 1/8in after bending and tearing ([post][c112]). 254 used 1/16in in 2022 ([p13][b22]).
- 254 2024: 3x1x1/8in tubes put the bellypan 1/2in off the floor ([p10][b24]).
- 254 2023 was tippy and added two 1/8in steel bellypans, about 30 lb, which also stiffened the frame ([why][p36], [how][p41]).
- 1678 kept motors and frame under about 14in and needed no ballast ([post][c23p]).
- Bellypan pocketing: diamond grid, 0.15in ribs, 3/16in tool radius, saves 3-4 lb ([exercise][fd-bp]).
- Plates: 1/4in where loads are high, 1/8in for lighter structure and gussets ([materials][fd-mat]).
- Side loads from turning and strafing surprised 254, and drove most of its stiffness fixes ([post][p84]).
- 254's look: powder-coated rectangular tubes, black plates with triangular pockets, accent standoffs, smoked panels, and a silhouette set in the first 1.5 weeks ([post][p162]).
- 254's pocketed 1/4in fork plates bent, so it went solid ([post][p69]).

**Rule: 1/8in perimeter, pocketed aluminium bellypan, battery central, steel plate as planned ballast. The brief's 115 lb limit is 10 lb below what 4414 ran (124.9 lb, [post][h89]), so budget weight early.**

## 6. Strategy

- 2023 Championship qualification averages, teleop pieces per match: 1323 11.2, 2056 10.5, 254 10.1, 4414 10.0 ([table][s17]). With a 135 s teleop (unsourced) that is about 12-13.5 s per piece (calc).
- **Auto-align.** 254 rarely used automated scoring in teleop because drivers were faster ([post][p118]). 2910's auto-eject was accurate, but its driver was often faster ([post][j9]). **Test auto-align against the driver on the reef.**
- 254 chose a slower feeder-station cycle because it was repeatable ([post][p8]).
- 4414 preferred max weight at 18 ft/s over 90 lb at 25 ft/s ([post][h182]). 1678 went the other way at 87 lb ([post][c101]).
- 1690 called its 2023 design overcomplicated, aimed for simple, low and light in 2024, and won Championship ([post][o1]).
- 1414 on itself: "we focus too much on pushing our ceiling, but then never really reaching it" ([post][i3]).

**Rule: freeze a simple architecture early and spend the time on practice.**

## Not confirmed

- 1323 2023: no CAD, binder, ratios or roller geometry found. 1323 said in 2019 it does not post CAD ([post][m26]).
- 4414 2023: elevator travel and measured speed. No CAD release ([post][h150]).
- 1414 2018, 2019, 2023: no published ratios, travel or weights found.
- 254 2011: only that it was continuous ([post][p34]).
- 971, 118, 148, 973: no elevator or climber numbers verified; public CAD not measured.
- 2910 2023 binder: not opened (dead link, oversized archive). Ratios come from code.
- Breakdown's binder is wrong on the laterator (0.18 s). 254 corrected it to 6.36:1 and 0.30 s ([post][p106]).
- No roller compression data for hard PVC tube, no direct cage analogue, and no timed study of auto-align.
- Behind the Bumpers videos were not watched.

[b17]: https://media.team254.com/2017/09/964207d8-technicalBinder2017.pdf
[b18]: https://media.team254.com/2018/07/8fda07af-2018-Techbinder.pdf
[b19]: https://media.team254.com/resources/Team_254_Tech_Binder_2019.pdf
[b22]: https://media.team254.com/2022/10/8f2407a5-Team_254_Tech_Binder_2022.pdf
[b23]: https://media.team254.com/2023/10/90bc07c6-2023-Tech-Binder-V6.pdf
[b24]: https://media.team254.com/2024/10/8f2607a0-2024-Tech-Binder.pdf
[b30]: https://www.chiefdelphi.com/t/361570/30
[p6]: https://www.chiefdelphi.com/t/443167/6
[p8]: https://www.chiefdelphi.com/t/443167/8
[p34]: https://www.chiefdelphi.com/t/443167/34
[p36]: https://www.chiefdelphi.com/t/443167/36
[p40]: https://www.chiefdelphi.com/t/443167/40
[p41]: https://www.chiefdelphi.com/t/443167/41
[p68]: https://www.chiefdelphi.com/t/443167/68
[p69]: https://www.chiefdelphi.com/t/443167/69
[p84]: https://www.chiefdelphi.com/t/443167/84
[p106]: https://www.chiefdelphi.com/t/443167/106
[p118]: https://www.chiefdelphi.com/t/443167/118
[p162]: https://www.chiefdelphi.com/t/443167/162
[v21]: https://www.chiefdelphi.com/t/472576/21
[m17]: https://www.chiefdelphi.com/t/358379/17
[m26]: https://www.chiefdelphi.com/t/358379/26
[m38]: https://www.chiefdelphi.com/t/358379/38
[m45]: https://www.chiefdelphi.com/t/358379/45
[m52]: https://www.chiefdelphi.com/t/358379/52
[h89]: https://www.chiefdelphi.com/t/428584/89
[h91]: https://www.chiefdelphi.com/t/428584/91
[h150]: https://www.chiefdelphi.com/t/428584/150
[h155]: https://www.chiefdelphi.com/t/428584/155
[h170]: https://www.chiefdelphi.com/t/428584/170
[h182]: https://www.chiefdelphi.com/t/428584/182
[h187]: https://www.chiefdelphi.com/t/428584/187
[h222]: https://www.chiefdelphi.com/t/428584/222
[h247]: https://www.chiefdelphi.com/t/428584/247
[c20]: https://www.chiefdelphi.com/t/437632/20
[c23p]: https://www.chiefdelphi.com/t/437632/23
[c64]: https://www.chiefdelphi.com/t/437632/64
[c101]: https://www.chiefdelphi.com/t/437632/101
[c112]: https://www.chiefdelphi.com/t/437632/112
[c161]: https://www.chiefdelphi.com/t/437632/161
[c216]: https://www.chiefdelphi.com/t/437632/216
[c23]: https://github.com/frc1678/C2023-Public/blob/3918db0720bc2d89c649dad6a2ea24ec801ef549/src/main/java/com/team1678/frc2023/Constants.java#L445
[c24]: https://github.com/frc1678/C2024-Public/blob/17e78272e65a6ce4f87c00a3514c79f787439ca1/src/main/java/com/team1678/frc2024/Constants.java#L264
[c24c]: https://github.com/frc1678/C2024-Public/blob/17e78272e65a6ce4f87c00a3514c79f787439ca1/src/main/java/com/team1678/frc2024/Constants.java#L506
[j23]: https://github.com/FRCTeam2910/2023CompetitionRobot-Public/blob/7f38faa9afbd41e4372ae7e518dbff692a5abdeb/src/main/java/org/frcteam2910/c2023/subsystems/arm/ArmIOFalcon500.java#L10
[j9]: https://www.chiefdelphi.com/t/436653/9
[o19]: https://www.teamcodeorange.com/pdf/2019Binder.pdf
[op23]: https://2056.ca/wp-content/uploads/2023/05/2023_Tech_Binder_OPR2056.pdf
[op24]: https://2056.ca/wp-content/uploads/2024/05/OPR24-2056-Technical-Binder.pdf
[o1]: https://www.chiefdelphi.com/t/464915/1
[i3]: https://www.chiefdelphi.com/t/464310/3
[i7]: https://www.chiefdelphi.com/t/464310/7
[t8]: https://www.chiefdelphi.com/t/112259/8
[t9]: https://www.chiefdelphi.com/t/112259/9
[r22]: https://www.chiefdelphi.com/t/397818/22
[r46]: https://www.chiefdelphi.com/t/397818/46
[r2]: https://www.chiefdelphi.com/t/455925/2
[r18]: https://www.chiefdelphi.com/t/455925/18
[s17]: https://www.chiefdelphi.com/t/444588/17
[fd-el]: https://frcdesign.org/learning-course/stage2/2d/introduction/
[fd-in]: https://frcdesign.org/learning-course/stage2/2c/intake-golden-rules/
[fd-mat]: https://frcdesign.org/design-handbook/structure/materials/
[fd-bp]: https://www.frcdesign.org/learning-course/stage1/1e/exercise3/
