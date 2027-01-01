# REBUILT Hub returns after Team Update 15

**32 clear flights had a median first landing 0.72 m beyond the Hub face, 0.34 s after crossing it.** Median outward speed was **2.16 m/s**. These estimates use only field geometry and image positions from three matches. All five events below followed [FIRST’s March 3 update][tu] removing the [outer deflectors][assessment]. The cameras cannot verify the installation.

Compare these with the [simulated returns](../../../2026/returns.md) and the [powered counter](../../../2026/counter.md).

## From shelf to first carpet contact

| Match and linked film | Clear paths | Outward m | Elapsed s | Outward m/s |
|---|---:|---:|---:|---:|
| O · [Oregon State Fair Q62][om] · [Mar 7][o] | 18 | 0.68 | 0.347 | 2.01 |
| A · [Cabarrus Q1][am] · [Mar 7][a] | 2 | 0.76 | 0.335 | 2.29 |
| T · [Haliç Q48][tm] · [Mar 27][t] | 12 | 0.74 | 0.326 | 2.26 |
| Pooled middle half | 32 | 0.65–0.76 | 0.319–0.357 | 1.91–2.28 |
| Pooled range | 32 | 0.44–0.95 | 0.298–0.390 | 1.14–2.98 |

Event rows show medians. Each speed divides that ball’s horizontal travel normal to the face by its elapsed time. The [individual measurements](measurements.csv) give both endpoints in frames and pixels. Frames start at zero on the silent 1920 × 1080, 60 fps video track. Divide by 60 for seconds from video start. Pixels run right and down from top left. Fractional frames interpolate between images.

- [Oregon blue OB5][slow] crosses at f808 and turns up at f831 near (1225,386), 0.45 m out in 0.390 s. [Cabarrus blue AB1][a] runs f1542–1563 to (1140,609), 0.72 m in 0.352 s.
- [Haliç red TR2][t] runs f730–749 to (771,480), 0.95 m in 0.319 s. The lower-left view independently gives f732–750 to (552,1039), 0.96 m in 0.307 s.

**Sideways spread.** Facing each Hub from midfield, positive z points left, zero at the Hub centre. First landings span −0.64 to +0.68 m, middle half −0.32 to +0.30 m. This includes the four outlet positions. Absolute sideways motion from the inferred crossing has median 0.083 m, upper quartile 0.160 m and maximum 0.285 m. [TR4 and TR5][opposite] leave the same red port at f928 and f973, then drift −0.18 and +0.25 m respectively. The [window log](windows.csv) numbers ports from nearest to farthest in the wide view. `lane_left_to_right` in the measurements uses the midfield view, reversing blue’s order.

## Visible bursts and clearance

[Two frame anchors per path](clearance.csv) allow a manual recount. Follow the moving yellow centres from the white shelf toward midfield. Ignore reflections below it. Allow about 2–3 frames at each end.

- **[Sacramento Q21][sm], [Mar 21][s], red on right.** The last incoming arc reaches the rim around f1693–1696 and disappears in both views by f1698. The film shows **18 distinct departures** around f1706–1786, then no new ones through f1859. Last visible departure comes about 1.5 s after the last arrival. Follow the line (1230,395) to (1259,427), roughly one projected ball radius above the outer edge. Dividing the line into quarters gives 3, 4, 6 and 5 departures from screen left. The pair touching in projection at f1710 separates by f1716.
- **[Half Moon Bay Q47][bm], [Mar 8][b], red on right.** The last shot approaches at f1632–1635 and rebounds. A ball stays near the opening until f1688–1692. After a departure near f1684 the shelf appears quiet for about a second, then one more crosses near f1752. That is about 2.0 s after the last incoming arc and 1.0 s after the opening clears. Use (1356,377) to (1396,411).
- **[Oregon blue][three]** shows three ports in about four frames, f629/631/633. All three balls are visible at f633. **[Haliç red][two]** shows the same third port twice around f1312/1320, about 0.13 s apart. The lower-left inset confirms both. Their later overlap excludes these two from the flight sample.

The housing hides waiting and ball identity. These intervals include travel, rebounds and any queue. They cannot establish sensor times, entry–exit pairings, queue length, sustained capacity or a minimum spacing.

## Method and reliability

1. Fit each camera to [fixed landmarks](landmarks.csv) on f720 for O/A and f775 for T, using [WPILib welded][w] or [AndyMark][amk] tag coordinates per [FIRST’s field tables][types]. A pinhole fit with two radial terms gives 1.6/1.4/2.1 px RMS on O/A/T and 0.83/0.82 px on the T insets. At the selected endpoints, median Hub tag displacement from the reference frame stayed below 0.15 px in each axis.
2. For a [150 mm ball][fuel] on the [21° shelf][step], the centre is about 0.846 m high at the [Hub face][hub], 0.5969 m from Hub centre toward midfield. This plane lies downstream of the [sensor and rollers][drawing].
3. Collapse repeated images. Fit the downward and rebound image paths as two joined curves in signed horizontal pixel position. Locate the turn before interpolating its frame time, since Haliç often holds an image for 1–3 frames. Intersect the fitted path with the projected opening line. Project the turn back to a centre height of 0.075 m. A secondary first-third speed assumes uniform lateral drift and has median 2.23 m/s.
4. [Recheck all 12 Haliç paths](inset_checks.csv) in their own inset clocks using both pixel coordinates against time. The insets see the crossing a median 1.66 frames later. Median absolute discrepancies are 0.015 m outward, 0.013 s, 0.060 m/s and 0.024 m in landing z. [Triangulating the turns](triangulated.csv) without fixing height gives a median centre height of 0.071 m (0.053–0.081). Pairing equal fractions of each view’s elapsed time gives first-third speeds within 0.09 m/s of the wide estimate.

Allow roughly **0.04 m outward, 0.03 s, 0.2 m/s and 0.08–0.10 m sideways** per path. In [64 sensitivity trials](sensitivity.csv), the analysis varied landmark clicks, gate height ±20 mm, contact height −10/+5 mm, contact pixels ±1.5 and each clock endpoint ±1 frame. The median path’s 90th percentile absolute changes were 0.018 m, 0.023 s, 0.145 m/s and 0.040 m of drift. Simplifying the fits shifted some contacts up to 0.031 m outward and 0.083 m laterally. These checks quantify measurement sensitivity only. Shared geometry, lens errors and compression remain. Oregon often repeats frames in pairs. Cabarrus strongly foreshortens depth.

The sample favours sparse, visible returns near the start of lower-scoring matches. Of 46 hand-selected paths, 14 had an overlap or too little visible rebound. The 32 retained paths overrepresent open carpet and Oregon. Collisions, jams, speed tails, lane frequencies and event differences cannot be estimated reliably from this sample.

## Reproduce

Run from this directory with [uv](https://docs.astral.sh/uv/). The first run may download Python and the two packages.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
uv run --no-project --python 3.12 --with numpy==2.6.0 --with scipy==1.18.1 python -B analyze.py
```

[Analysis](analyze.py) and [camera fit](camera.py) read the [wide centres](centres.csv), [inset centres](inset_centres.csv), [wide windows](windows.csv), [inset windows](inset_windows.csv) and landmarks. They regenerate the [summary](summary.csv) and derived tables offline. The clearance log is manual. Optional [pixel verification](extract.py) takes a directory of authorized video-only originals named by YouTube ID with the original 60 fps clock starting at zero. The original YouTube rendition was format 312. Run `extract.py DIR` with OpenCV 5.1 and ffprobe to verify the 960 observations. The research packet contains no broadcast media.

[om]: https://www.thebluealliance.com/match/2026orsal_qm62
[am]: https://www.thebluealliance.com/match/2026nccab_qm1
[tm]: https://www.thebluealliance.com/match/2026tuhc_qm48
[sm]: https://www.thebluealliance.com/match/2026casac_qm21
[bm]: https://www.thebluealliance.com/match/2026cahal_qm47
[o]: https://www.youtube.com/watch?v=O5U5A4eB5A4&t=9s
[a]: https://www.youtube.com/watch?v=cvB1j6Y15Nk&t=25s
[t]: https://www.youtube.com/watch?v=9BncilY0BfM&t=12s
[s]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=28s
[b]: https://www.youtube.com/watch?v=pJjdRO_7KsU&t=26s
[slow]: https://www.youtube.com/watch?v=O5U5A4eB5A4&t=13s
[opposite]: https://www.youtube.com/watch?v=9BncilY0BfM&t=15s
[three]: https://www.youtube.com/watch?v=O5U5A4eB5A4&t=10s
[two]: https://www.youtube.com/watch?v=9BncilY0BfM&t=21s
[tu]: https://firstfrc.blob.core.windows.net/frc2026/Manual/TeamUpdates/REBUILT_TeamUpdate15.pdf
[assessment]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-fuel-counter-assessment.pdf#page=4
[hub]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=23
[types]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=20
[fuel]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=32
[step]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/FE-2026-rev-rebuilt-playing-field.step
[drawing]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=140
[w]: https://raw.githubusercontent.com/wpilibsuite/allwpilib/v2026.2.2/apriltag/src/main/native/resources/edu/wpi/first/apriltag/2026-rebuilt-welded.json
[amk]: https://raw.githubusercontent.com/wpilibsuite/allwpilib/v2026.2.2/apriltag/src/main/native/resources/edu/wpi/first/apriltag/2026-rebuilt-andymark.json
