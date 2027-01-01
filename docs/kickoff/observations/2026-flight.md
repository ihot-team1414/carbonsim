# 2026 REBUILT Fuel flight

**Match the release before comparing flight times.** In [Sacramento Q21][sac],
Team 199's five short shots took 0.77–0.90 s to reach rim height on the way down.
Team 751's four high arcs took 1.43–1.47 s. At nearly the same range as 751's
shortest shot, Team 662's two shots at [Pikes Peak Q1][co] took about 0.90 s.

## Eleven shots to compare

Start a [flight simulation](../../architecture/ball-flight.md) at the first visible
rising centre beside the shooter. Use one row's height, speed and elevation. Check
the apex, then the time, horizontal displacement and angle as the centre descends
through **1.8288 m above the carpet**. Angles are from horizontal. Both times are
elapsed from the start frame. Frames start at zero and crossings round to the nearest frame.

| Team | First → rim frame | Start (m) | Speed (m/s) | Up | Apex (s) | Apex (m) | Rim (s) | Travel (m) | Down |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 199 | 270→293 | 0.70 | 5.4 | 75° | 0.54 | 2.10 | 0.77 | 1.04 | 60° |
| 199 | 281→306 | 0.70 | 5.7 | 77° | 0.56 | 2.21 | 0.84 | 1.04 | 66° |
| 199 | 290→316 | 0.76 | 5.6 | 76° | 0.56 | 2.27 | 0.86 | 1.16 | 66° |
| 199 | 298→325 | 0.81 | 5.7 | 79° | 0.56 | 2.37 | 0.90 | 0.96 | 72° |
| 199 | 308→332 | 0.83 | 5.4 | 76° | 0.53 | 2.19 | 0.81 | 1.01 | 65° |
| 751 | 251→295 | 0.53 | 8.3 | 79° | 0.81 | 3.76 | 1.46 | 2.36 | 74° |
| 751 | 266→310 | 0.49 | 8.5 | 77° | 0.81 | 3.78 | 1.47 | 2.63 | 75° |
| 751 | 277→320 | 0.52 | 8.4 | 75° | 0.80 | 3.70 | 1.44 | 2.86 | 72° |
| 751 | 290→333 | 0.72 | 8.1 | 77° | 0.78 | 3.76 | 1.43 | 2.52 | 74° |
| 662 | 75→102 | 0.73 | 6.1 | 65° | 0.58 | 2.34 | 0.90 | 2.21 | 53° |
| 662 | 82→109 | 0.61 | 6.2 | 66° | 0.59 | 2.34 | 0.91 | 2.31 | 52° |

Some paths pass outside the opening. Both Pikes Peak tracks deflect at the lip, so
their crossing estimates extend the incoming paths through the last frame or so.
The video cannot establish a sensor count for any one ball. Keep [feed intervals](2026-feed.md)
and [time inside the Hub](2026-return.md) separate from free flight.

**Simulation check.** With the rounded starts above, zero spin and no field contacts,
the [215 g Fuel model](../../../src/2026/fuel.ts) at 240 Hz crossed early and short
on all eleven shots. Median differences were 0.07 s and 0.16 m. Holding start height
fixed, I matched each crossing time and distance by adding 0.07–0.43 m/s to the
starting speed and changing elevation by less than 1°. The median absolute apex
error was then 0.02 m, with a maximum of 0.10 m. Measure release speed and spin
independently before adjusting drag.

## Check the tracks

Both files run at 30 fps with a wide view above two end views. In the
[Sacramento video][sac-video] (854 × 480), look near (639, 188) for red 199
at 9.00–11.07 s and (113, 189) for blue 751 at 8.37–11.10 s. In the
[Pikes Peak video][co-video] (1920 × 788), look near (202, 289) for blue
662 at 2.50–3.63 s. Coordinates start at the top left. The rim is transparent
above the white lights.

I tracked yellow centres in both views and inspected overlaps frame by frame.
Perspective cameras with radial distortion fit [field markers][tags] and
[Hub geometry][hub] to about 1 and 2 pixels RMS in the respective wide views.
The end views provided depth, with estimated timing offsets within one frame.
I minimized reprojection error using quadratic horizontal coordinates and cubic
height over time. Tangents gave speeds and angles without assuming flight forces.

I retracked all eleven shots on the 1080p broadcasts, including [Pikes Peak
without scouting graphics][co-hd]. For table frame `n`, check `2n` in
[Sacramento][overlap] and `2n + 360` in Pikes Peak (8.51–9.65 s).
The refits changed flight time by under 0.02 s, launch speed by under 0.18 m/s
and elevation by under 1°.

Allow about two frames (0.07 s) for locating the endpoints. In 120 sensitivity runs per
shot I perturbed landmarks and ball centres by roughly 1–2 pixels, varied inter-camera
timing by half a frame and alternated linear and quadratic horizontal fits. The middle 90%
of refits generally stayed within 2° and 0.4 m/s of the tabulated initial estimates.
These checks omit systematic lens error, hidden wheel contact and mistaken identities.
The selected volleys favour visible shots. They cannot establish a season average or
identify lift and drag independently.

## Airborne contacts

**Probable contact at [6.97 s in Sacramento][contact].** Two balls rise from 199
two frames apart. In the lower-right view their centre separation falls from
14.8 px at frame 206 to 8.8 px at 209, then grows to 15.0 px at 213. The trailing
ball slows while the leader speeds up. The [HD broadcast][contact] repeats images
in pairs here. I sampled every second frame (408–426) and scaled pixels to 854 × 480.

For this short interval I fit two paths under gravity (9.81 m/s²) to 32 locations
across both views, using one midpoint per merged frame in the wide view. I held
out each frame in turn and predicted its coordinates. Allowing equal and opposite
velocity changes reduced weighted RMS error from 1.19 to 0.49 px. The fitted upward speeds
changed from about 1.6 to 2.5 m/s and 2.7 to 1.7 m/s. The centres came within
**0.15 m** at a mean height of 1.15 m, about 1.07 m horizontally from Hub centre.
The fit did not impose the [ball diameter](pieces.md). The middle 90% of 150 refits
with 0.45 px position noise and up to 0.85 frame of camera skew gave 0.14–0.18 m.
This supports a contact but leaves too much uncertainty to infer restitution.

**Projected overlap at [8.67 s][overlap].** A fast rightward ball overlaps 751's
first rising shot. Between wide frames 259 and 261 the rightward ball moves from
about (106, 97) to (132, 106) and the rising ball from (117, 103) to (119, 86).
They form one yellow region at 480p in frame 260, then both continue smoothly.
The HD view still shows two centres. I traced the rightward ball back from the
lower-left view at frames 264–266, using 13 wide-view samples and a short arc
under gravity. Varying image locations, camera timing and quadratic drag in
150 refits gave a separation of **1.6–1.9 m** at frame 260 (middle 90%).
This estimate depends on matching the ball as it enters the lower view.

**Unresolved pair at [66.23 s][dense].** In wide frames 1980–1993, two rising
centres close from 33 to 6.6 px near (647, 80) and separate to 18.5 px. Both
paths bend at the encounter, but the pair leaves the end view. The missing
depth and other overlapping balls preclude a reliable collision rate.

[sac]: https://www.thebluealliance.com/match/2026casac_qm21
[co]: https://www.thebluealliance.com/match/2026cosp_qm1
[sac-video]: https://raw.githubusercontent.com/MrNosnaws/fuel-density-map/e511bf01350e66f12b37a0c5a0119962763ccbe4/videos/citrus_bread_wr.mp4
[co-video]: https://raw.githubusercontent.com/ryanabraham1/frc-auto-scout/4c808a970e113abf526f3627224a28ce6746cc1c/docs/demos/2026cosp-qm1-annotated.mp4
[co-hd]: https://www.youtube.com/watch?v=qvK9pHMQIFI&t=8s
[contact]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=6s
[overlap]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=8s
[dense]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=66s
[tags]: https://raw.githubusercontent.com/wpilibsuite/allwpilib/v2026.2.2/apriltag/src/main/native/resources/edu/wpi/first/apriltag/2026-rebuilt-welded.json
[hub]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=89
