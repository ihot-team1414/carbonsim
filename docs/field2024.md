# 2024 field reconstruction

The field uses original Three.js geometry. The tournament assembly sets the layout, the manual defines scoring planes, and field photographs inform the finishes. All dimensions below are inches. In the game, X runs from the blue wall toward red, Y is height above carpet, and Z increases from the amps toward the scoring table. The red end mirrors X only. A source belongs to the alliance playing from the opposite end.

## Evidence

- FIRST's [season archive](https://www.firstinspires.org/resource-library/frc/archived-game-documentation#2024) links the [tournament STEP assembly](https://firstfrc.blob.core.windows.net/frc2024/FieldAssets/CRESCENDO2024Field-STEP.zip) and [engineering drawing package](https://firstfrc.blob.core.windows.net/frc2024/FieldAssets/2024FieldDrawings.pdf). The inspected FE-2024.STEP export is dated April 9, 2024. Its origin is at midfield with positive Z toward the amps. Measurements use assembled occurrence bounds for placement and part drawings for local dimensions. A rotated part’s axis-aligned bounds include its projection.
- The [game manual](https://firstfrc.blob.core.windows.net/frc2024/Manual/2024GameManual.pdf), section 5, figures 5-4 through 5-23, gives the functional openings, materials, lighting and markings. The local copy used was version 8 of the arena section.
- [FIRST’s playing field photographs](https://firstfrc.blob.core.windows.net/frc2024/FieldAssets/2024CRESCENDO-PlayingFieldImages.zip) show the chain clips and clear core (P1090216–P1090225), speaker (P1090235), loaded source (P1090240), microphones (P1090246–P1090253), amp and controls (P1090279, P1090300). The [2024 Einstein final](https://www.thebluealliance.com/match/2024cmptx_f1m1) [match image](https://i.ytimg.com/vi/usMiJkjY6vQ/hqdefault.jpg) shows both ends and the green-on-black truss signs under competition lighting.
- The [WPILib 2024 layout](https://github.com/wpilibsuite/allwpilib/blob/v2024.3.2/apriltag/src/main/native/resources/edu/wpi/first/apriltag/2024-crescendo.json) corroborates tag assignments and heights. The [36h11 family](https://github.com/AprilRobotics/apriltag/blob/master/tag36h11.c) supplies the bit patterns. A generated atlas draws the signs and tags. No CAD, scans, photo textures or event video ship with the field.

## Measurements and implementation

| Assembly | Dimensions and interpretation |
| --- | --- |
| GE-24300 speaker, sheet 2 | Drawing callouts are 41.38 wide, 18.11 reach and 78.13 to 82.90 high. The game uses the manual’s 41⅜ × 18 scoring plane rising from 78 to 82⅞. Its four edges meet the wall, two cheek rails and the lower front lip. The return hood peaks at about 98. |
| GE-24330 subwoofer | GE-24335 uses a 41 × 8⅜ black front plate. Its two angled side plates flare to about 82 overall at the wall. The simulator uses 36⅛ reach and 37 height from the manual. Sheet 2 shows 36.37 reach. The local GE-24334 vinyl surface in STEP has vertex extents 40.79 × 45.89 × 0.02. The inclined dial uses ten light segments tied to remaining amplification time. |
| GE-24100 amp, sheet 2 | 46-wide panel with 11 on each side of the 24 × 18 pocket. Sill at 26, pocket depth 3⅞, center 72½ from the wall. The opening has rounded corners, a recessed black back, side returns and a metal shelf. |
| GE-24000 source, sheet 2 | Three lanes across 75¼ clear width, 6 high with a 36¾ sill. A 50° incline rises 16 toward the human player. Endpoints follow the game’s diagonal boundary. |
| GE-24200 and GE-24210 stage | FE-01003 leg centers are 133 from the wall on center and 220.955 from the wall at ±50.781. Each 12-square vertical section is 60 tall below a junction. Three 48-long horizontal members meet at a triangular hub. GE-24202 has four 36 × 18 vinyl panels. The podium is 10 × 17¾. |
| GE-24220 core and GE-24205 chains | Three 47 × 48 framed faces alternate with 7½-wide filler sheets. The 24 × 18 trap openings begin at 56½. Frame clearance is 28¼ and bolt heads reach 27.83 in the drawing. The pipes are 1.66 OD and rise 12 to 88¼. Chains attach at 48, sag to 28¼ and sit 16⅝ beyond each core face. Link spacing follows the 1.24 pitch along a parabola. |
| FE-00004 stations and field border | Three 72-wide bays per end have diamond plate, clear upper sheets, 69-wide console shelves and team displays. The guardrail is 20 tall. AprilTag centers are approximately 53⅜ above carpet on sources and amps, 57⅛ on speakers and 52 on the core. |

## Scope and checks

The renderer batches static pieces by material within each cutaway group. A camera ray tests continuous volumes around the stage, end wall and angled source separately. The rule overlay remains independently switchable. Scoring, contacts and zone tests use the game’s analytic geometry. Rounded corners, thin gussets, screw heads, chain links and panel thickness do not add individual colliders.

Clear panels use low-opacity material rather than physical refraction. Chains, trap flaps, return mechanisms and rack stock are static. Fasteners, tube junctions, the dial, signs and cable runs are simplified. Station displays use a sample year. Charge and amplification lights read match state. The amber lamp only represents the initial time window because the simulation does not track a separate Coopertition button press. Tag graphics are for visual identification and have not been validated as a camera calibration target.

For a visual check, inspect both ends from the field camera, approach each speaker from below the lip, and orbit behind a stage and source. The foreground structure should fade locally and recover when clear. Check the two stacked amp lamps, the blinking upper lamp during amplification, and the dial as the timer runs down.

A headless mesh check with a stub canvas sampled each speaker at 1%, 25%, 50%, 75% and 99% of its reach, each at the centerline and ±49% of the full width. A 16 mm segment normal to the aperture at each sample cleared the geometry. A ray into each amp hit the recessed panel 98.425 mm behind its face, while an offset ray hit the front panel. These tests check the drawn openings independently of simulated scoring.
