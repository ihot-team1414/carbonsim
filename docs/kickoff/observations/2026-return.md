# 2026 REBUILT Fuel through the Hub

**Eleven isolated returns took 0.87–2.30 s from first rim crossing to the
outlet shelf.** The median was 1.60 s. During a volley two balls cleared
adjacent outlets about 0.10 s apart. Check both intervals when comparing
the [simulated Hub](../../../src/2026/hub.ts) with a match.

## Isolated shots

In [İstanbul Regional Q10][ist], follow the red Hub in the wide view and the
lower-left inset. These are selected cases with one apparent entry and one
return before the next entry. I excluded misses and ambiguous overlaps.
The housing hides each ball for part of the trip, so the pairings are inferred.
Frame numbers start at zero. Times are seconds from the start of the video.

| Rim frame | Shelf frame | Rim (s) | Shelf (s) | Elapsed (s) | Shelf x (px) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 3169 | 3221 | 52.82 | 53.68 | 0.87 | 506 |
| 3365 | 3444 | 56.08 | 57.40 | 1.32 | 547 |
| 3464 | 3568 | 57.73 | 59.47 | 1.73 | 572 |
| 3699 | 3799 | 61.65 | 63.32 | 1.67 | 531 |
| 3819 | 3957 | 63.65 | 65.95 | 2.30 | 573 |
| 4097 | 4187 | 68.28 | 69.78 | 1.50 | 551 |
| 4251 | 4347 | 70.85 | 72.45 | 1.60 | 549 |
| 7583 | 7691 | 126.38 | 128.18 | 1.80 | 547 |
| 7705 | 7779 | 128.42 | 129.65 | 1.23 | 509 |
| 9183 | 9290 | 153.05 | 154.83 | 1.78 | 551 |
| 9394 | 9452 | 156.57 | 157.53 | 0.97 | 528 |

I tracked yellow centres in the 1920 × 1080 composite and checked each
path by eye. From the top left, use the first downward crossing of y ≈ 360
at the opening, then the outward crossing of the white shelf edge at
`y = 999 − 0.14(x − 495)`, x ≈ 495–575. Divide the frame difference by 60.
Images often repeat for two or three frames. Moving either line by 5 px
changed the corresponding crossing by at most four frames. Allow roughly
0.10–0.15 s per interval, plus unknown camera skew and projection error.
As a check, timing the same returns entirely in the wide view, as the
outgoing centre passes x = 675, shifts each endpoint by at most five frames
and gives the same 1.60 s median. The four groups of shelf x values line up
with the [four outlets][manual].

The [68.28 s shot][rebound] shows why the first crossing matters. The ball
drops inside by frame 4102, rises back toward the near wall at 4126–4134
and drops again at 4150–4158. About 0.9 s of the 1.50 s has already elapsed
by that second descent. The footage cannot separate the remaining travel
from any waiting inside the counter.

At [Lakeview Q5][lake] a single camera sees both ends of the red Hub on
the right. A ball enters near frame 1017 (16.95 s), glances back up at
1026–1038, drops at 1044 and first appears outside at 1095–1098
(18.25–18.30 s). This gives about **1.3 s** at 60 fps. The foreshortened
view hides the exact shelf crossing.

## Volleys and clearing time

- In [İstanbul Auto][auto], shots reach the blue Hub around frames 634–680
  (10.57–11.33 s), including misses. In the lower-right inset, four outward
  tracks cross the shelf near 690, 724, 744 and 750 (11.50–12.50 s).
  The last two are visible together in adjacent lanes. At [Newton Q19][newton],
  frames 836–956 (13.93–15.93 s at 60 fps) show several overlapping arcs and
  returns. Neither sequence establishes the order of individual balls.
- At the [end of Auto in Newton Q19][drain], the last incoming arc reaches
  the red rim around frames 1756–1758 (29.3 s). Balls continue bouncing
  inside the funnel until about 1794. With the top visibly clear, I traced
  **22 returns in 1.67 s** (frames 1796–1895). The last crosses the shelf
  around 1887 (31.45 s), about **2.2 s after the last arrival** and 1.55 s
  after the top clears. That includes travel and any waiting. The video
  cannot identify which ball exited last.

  To recount, follow yellow through the sloping white edge in the wide
  view from (1320, 311) to (1356, 351) px. I checked each track before and
  after the edge. Moving the line 5 px either way still gives 22 crossings.
  The groups below give approximate frames by outlet from screen left to
  right. Allow several frames for blur and repeated images. Three balls
  emerge side by side around 1869–1872.

  ```text
  1   1814 1823 1843 1870
  2   1801 1808 1823 1833 1845 1852 1869 1887
  3   1802 1816 1833 1852 1869
  4   1800 1828 1849 1861 1879
  ```

- In [FIRST's overhead test without diverters][pour] at 30 fps, the first
  ball rolls in around frames 1040–1046 (34.67–34.87 s). Yellow appears
  behind the side net at 1078 and clears the housing by 1082–1085 (≈36 s).
  The first visible return trails the first feed by roughly 1.2–1.4 s.
- The [second pour][tail] ends around 1201–1205 (≈40.1 s). Fuel remains
  visible in the throat at 1229–1237. Several balls emerge at 1292–1298,
  with the last fresh path around 1312–1318 (43.73–43.93 s). That leaves
  **about 3.6–3.8 s of playback after the pour**. This measures how long
  the group took to clear the visible area. The casing obscures the ports,
  and the clip has no independent clock or way to follow a particular ball.

## Rebound and scatter on carpet

In [FIRST's side view without diverters][side] three tracks give successive
flights of **about 0.56, 0.40 and 0.29 s** at 30 fps. I located carpet
contacts from changes in vertical motion and shadows. Allow one or two
frames per contact. The second track briefly overlaps another at 2194–2202.

| First contact (x, y) in px | Approximate contact frames | Near the white stripe (frame, x) |
| --- | --- | --- |
| (812, 105) | 2183, 2200, 2212, 2220–2221 | 2220, 705 |
| (916, 92) | 2187, 2204, 2216, 2224 | 2241, 1250 |
| (886, 96) | 2194–2195, 2211–2212, 2223–2224, 2232 | 2236, 801 |

The leading ball hits at about **0.7, 1.9, 2.6 and 3.1 m** out from the
Hub face. Its lower edge is near y = 119, 179, 238 and 285 px at these
contacts. The Hub base is about 204 px wide at y ≈ 93. At the stripe
(y ≈ 281), a [150 mm ball](pieces.md) spans about 50 px.
The [field drawing][dimensions] gives 47 in across the Hub and 120 in to
midfield. For a ball's bottom pixel
`y` at contact, take `q = (y − 93) / 188`. The near-to-far scale ratio
is `r ≈ (50 / 0.15) / (204 / 1.194) ≈ 1.95`. A pinhole projection gives
`3.048 × r × q / (1 + (r − 1) × q)` metres. Shifting the contact by 6 px
changes the first distance by about 0.15 m. Lens distortion, blur and the
test field layout add uncertainty. Apparent size nearly doubles on this
path, so raw pixel heights would distort the bounce decay.

In the first four seconds after the lead ball appears (frames 2179–2299),
13 individual centres cross y = 255 toward the camera, about one radius
above the stripe in the image. I excluded four overlapping groups. The
middle half of the visible crossings spans **about 1.35 m** (801–1250 px)
and the full sample about **2.9 m** (653–1612 px) at 50 px per ball.

```text
Frame  2220 2236 2241 2245 2249 2259 2264 2267 2276 2279 2281 2297 2299
x (px)  705  801 1250 1093 1260  807 1073  743 1105 1414  878  653 1612
```

These are projected crossings after bounces. Balls still in the air,
overlaps and stretching at the image edges limit the estimate. At
[81.60 s][spread] the floor already holds scattered groups. In the
[occupied-floor trial][crowd] at 114–128 s, returns also strike and
displace existing Fuel. Compare landing positions and later spread separately.

## What the counter measures

[FIRST's Week 0 assessment][study] covered 6,741 returns across 31 matches.
Staff marked 28 balls for repeated timing. From **funnel entry to sensor
count**, the marked balls averaged **1.32 s** and all took under 3 s.
Reading the roughly 260 sorted points in Figure 1 against its half-second
grid gives an approximate median of 1.27 s, 10th–90th percentiles of
0.77–1.97 s and a 95th percentile of 2.17 s (about 0.03 s reading precision).
The match table uses a later visible endpoint and favours isolated shots.

The [counter assembly][drawing] uses a motor and rollers. In [FIRST's
close-up][check], two balls meet at the left outlet around frames
45–63. A middle lane clears while one ball remains at the left through
frame 90. The clip gives no real-time delay. FIRST traced five double
counts to traffic at the outer deflectors and [removed those plates][update]
before İstanbul. Use the Week 0 distribution as a reference for sensor timing.
Measure the burst spacing and time to clear a loaded Hub separately.

[ist]: https://www.youtube.com/watch?v=wnNr4Yg7dag&t=52s
[rebound]: https://www.youtube.com/watch?v=wnNr4Yg7dag&t=68s
[lake]: https://www.youtube.com/watch?v=ShNo_U7gMhI&t=16s
[auto]: https://www.youtube.com/watch?v=wnNr4Yg7dag&t=10s
[newton]: https://www.youtube.com/watch?v=ea_qXL082bg&t=13s
[drain]: https://www.youtube.com/watch?v=ea_qXL082bg&t=28s
[pour]: https://www.youtube.com/watch?v=KiUQGDzpCMw&t=34s
[tail]: https://www.youtube.com/watch?v=KiUQGDzpCMw&t=39s
[side]: https://www.youtube.com/watch?v=KiUQGDzpCMw&t=72s
[spread]: https://www.youtube.com/watch?v=KiUQGDzpCMw&t=81s
[crowd]: https://www.youtube.com/watch?v=KiUQGDzpCMw&t=114s
[study]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-fuel-counter-assessment.pdf#page=2
[drawing]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dwg-game-specific.pdf#page=140
[manual]: https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=23
[dimensions]: https://firstfrc.blob.core.windows.net/frc2026/FieldAssets/2026-field-dimension-dwgs.pdf#page=3
[check]: https://www.firstinspires.org/hubfs/blog/frc/2026-fuel-counter-update-2.gif
[update]: https://www.firstinspires.org/community-blog/2026-fuel-counter-update
