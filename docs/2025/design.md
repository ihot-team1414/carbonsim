# Atoll · Team 1414 design notebook, REEFSCAPE 2025

[Simulator](simulator.md) · [Pre-2025 references](references.md) · [Robot contract](../../tools/2025/design.json) · [CAD source](../../tools/2025/cad)

Atoll is a paper design. Nothing here has been built. It was derived from the 2025 manual, the official field CAD, 1414's 2023 and 2024 robots and other pre-2025 robots. No 2025 robot was used.

![Atoll placing an L4 coral on the official field CAD](atoll.webp)

## One job per side

| Side | Job |
| --- | --- |
| Front | Pick coral up from the carpet |
| Left | Score L1 to L4, take algae off the reef, processor, net |
| Rear | Deep cage climb |

The coral stays crosswise from the carpet to the dock, so nothing has to turn it. The arm swings in a plane parallel to the front of the robot. The intake, the arm and the climber never share space.

## Why it looks like this

1. **L4 and the deep cage are worth the most.** An auto L4 is 7 points, a teleop L4 is 5 and a deep climb is 12.
2. **One arm joint is enough.** With the pivot 4.0 in left of centre, a 12.25 in arm and the coral axis 69° off the arm, one joint gives a level coral at the dock, −35° at L2 and L3 (the exact branch angle) and −60° at L4. The reef algae pose is the L3 pose.
3. **The bumper is half of the intake.** The first version carried its own deck over the bumper. It was 20 in long, weighed about 12 lb on two plates and would have wobbled. Now a coral stops on the bumper face and three rollers roll it up and over. The moving part reaches 8.3 in past the frame instead of 14, and nothing hard sits lower than 4.2 in.
4. **The cage leans over the robot.** Hanging from the edge of the frame would tip the robot until it touched the carpet. Two arms pull the cage over a saddle until its eye sits near the centre of mass.

## Follow the coral

![One coral from the carpet to L4](coral-path.webp)

| Step | What touches it |
| --- | --- |
| Carpet | Roller A squeezes it 0.2 in and pulls it to the bumper |
| Up the bumper | The intake floats from −3° to +4° so A never lets go, then B takes over |
| Over the top | B, then C. The longest gap between rollers is 0.5 in |
| Indexer | Two driven rollers under the coral, side guides centre it |
| Dock | A cradle at x 3.85, z 10.5 in. A CANrange confirms it |
| End effector | Four 2 in flex wheels drop over it and lift it out |
| Branch | The wheels push it off along its own axis |

## Mechanisms

| Mechanism | Drive | Structure |
| --- | --- | --- |
| Swerve | SDS MK5n R2, 6.03:1, X60 drive, X44 steer | 2x1x1/8 front and side rails, 1/16 in bellypan, 30 x 28 in frame |
| Elevator | 1 X60, 5.45:1, 22T #25H chain on both sides | WCP GreyT cascade hardware (KIT-0048, KIT-0049): 2x1x1/16 punched tube, WCP-0897 blocks, WCP-0374 plugs. Two 1x1 sway braces |
| Arm | 1 X44, 25:1 planetary, 12:48 #35 = 100:1 | Two 1/4 in plates on a 1 in axle held at both ends |
| End effector | 1 X44, 2:1 to four shafts | Every wheel shaft has a bearing on each side of its wheels |
| Intake pivot | 1 X44, 45:1, jackshaft drives both sides | Ladder of 2x1 cross tubes and 1x1 rails, 1/4 in cheeks, polycarbonate nose that swaps with six screws |
| Intake rollers and indexer | 1 X44 | Live rollers in bearings at both ends |
| Intake towers | | 2x1 post, 2x1 beam and 1x1 diagonal each side, tied by a full-width 2x1 |
| Climber | 1 X44, 300:1, jackshaft to both arms, ratchet | Plate and tube towers tied to the elevator mast at z 20 |

Fourteen motors. Fasteners are 10-32 socket heads with 3/8 in locknuts, and 1/4-20 button heads on shafts. Laser-cut parts use 1/4 in aluminium or 1/4 in smoked polycarbonate. The bellypan and the sponsor panel are 1/16 in.

## What stands on its own, and what would wobble

| Part | Risk | What holds it |
| --- | --- | --- |
| Elevator mast | Sways sideways when the robot strafes at full height | Clamped between two full-width rails, braced to both side rails, tied to the climber towers |
| Stage 1 and carriage | Rack if lifted from one side | Chain and rope on both sides |
| Intake | Twists if one side is driven or if it is only plates | Tube ladder, both sides driven from one shaft |
| Intake towers | Splay | Cross tube with corner gussets, a diagonal each side |
| Arm | Nods if its axle is cantilevered | Axle held in plates 7 in apart |
| Climber towers | Lean toward each other under load | Tube masts, a cross tie, ties to the mast, a saddle tube between them |

The arm still has gear and chain backlash, and the elevator has bearing clearance. Expect visible motion at L4 after a hard stop. The simulator waits for the drivebase and the joints to settle but does not model flex.

## Checks

Each check is a script in `tools/2025/cad`. Results are from the exported geometry.

| Check | Script | Result |
| --- | --- | --- |
| Weight | `robot.py` | 111.6 lb of 115, with 4.5 lb allowed for wiring. Battery and bumpers excluded |
| Moving parts against each other | `clash.py motion` | 0 overlaps along every match path, including start, intake, scoring, algae and climb |
| Shaft supports | `supports.py` | Every shaft line has two or more bearings, or one plus a gearbox |
| R102, R104, R105 | `legal.py` | 116 in perimeter, 41.7 in start height, 8.3 in largest reach past the frame |
| Official field CAD | `fieldcheck.py` | Coral nose within 0.4 in of the L2, L3 and L4 tips. Only the wheels touch the coral or the algae. The robot hangs 2.9 in clear at a 14° tilt |
| Strength | `loads.py` | Table below |

| Part | Load case | Demand | Allowable | Safety factor | Deflection |
| --- | --- | ---: | ---: | ---: | ---: |
| Stage 1 uprights, fore-aft | 1.2 g stop at full height, 19 lb at 73 in. two 2x1x1/16, strong axis | 2,144 | 21,000 | 9.8 | 0.06 in |
| Stage 1 uprights, sideways | 1.2 g stop at full height, 19 lb. portal with plugged crossbars | 1,338 | 21,000 | 15.7 | 0.05 in |
| Mast sway braces | same sideways stop, whole overturning moment in the braces. axial, one 1x1x1/16 a side | 591 | 21,000 | 35.5 |  |
| WCP 3/4 in bearings | arm and algae stopping at 2.5 g, 16 in off the pivot. lb per bearing against its static rating | 30 | 280 | 9.4 |  |
| #25H lift chain | 14 m/s2 lift with coral and algae on one chain only, 98 lb. lb against ultimate; normally shared by two | 98 | 1,050 | 10.7 |  |
| Arm pivot axle, held both ends | 3 g shock plus 291 lb chain pull. 1 in x 1/8 wall 6061-T6 | 6,724 | 40,000 | 5.9 |  |
| #35 arm chain | 80 A stall, 836 in-lb on 48T. lb against ultimate tensile | 291 | 2,100 | 7.2 |  |
| Arm plates at the pivot | same torque, bending in the plane of two pocketed plates. 35% of the section left after pocketing | 1,354 | 35,000 | 25.9 |  |
| Intake ladder, sideways | 200 lb on roller B. 1x1x1/8 rail plus cheek, between 2x1 cross tubes | 1,829 | 21,000 | 11.5 | 0.00 in |
| Intake cheek past the ladder | 200 lb sideways on roller B. 1/4 in cheek as a 2.9 in cantilever | 11,600 | 35,000 | 3.0 | 0.03 in |
| Polycarbonate nose, sideways | 60 lb on roller A. bends and springs back; replaced with three screws | 6,994 | 9,000 | 1.3 | 0.63 in |
| Intake pivot axle | 300 lb head-on, both sides. 1 in x 1/8 wall 6061-T6 clamped through the beam | 3,911 | 40,000 | 10.2 |  |
| Intake tower, head-on | 300 lb at the pivot. 1x1x1/16 diagonal, axial | 2,019 | 21,000 | 10.4 |  |
| Intake tower, sideways | 200 lb at the pivot. 2x1x1/16 posts tied by the cross tube, gussets not counted | 6,183 | 21,000 | 3.4 | 0.02 in |
| Intake roller | 40 lb pinch at mid-span. 1.25 in x 1/16 wall tube | 2,972 | 21,000 | 7.1 | 0.02 in |
| Climber arm at the hub | 2x hang, 248 lb a side at the worst angle. 1/4 in plate, 1 in bore removed | 7,824 | 35,000 | 4.5 |  |
| Climber pivot tube | 1645 in-lb a side. 1 in x 1/8 wall 4130 in torsion | 12,255 | 36,540 | 3.0 |  |
| Climber jackshaft, lifting | 1.25x hang, 514 in-lb, both sides through one end. 1/2 in hex, 1144 or 4340 steel, shear | 20,944 | 58,000 | 2.8 |  |
| Climber jackshaft, on the ratchet | 2x hang, one side carried across to the ratchet. shear | 16,755 | 58,000 | 3.5 |  |
| #35 climber chain | 2x hang on 48T. lb a side against ultimate tensile | 573 | 2,100 | 3.7 |  |
| Climber saddle | 2x hang on two pipes 6 in apart. 1 in x 1/8 wall 6061-T6 on a 9 in span | 6,409 | 40,000 | 6.2 |  |
| Climber tower bolts | 2x hang, eight 10-32 a side. lb per screw, single shear | 203 | 2,000 | 9.8 |  |
| Side rail, bumper hit | 600 lb at mid-span of the 21.5 in rail. 2x1x1/8, ends fixed, cross rails ignored | 8,419 | 21,000 | 2.5 |  |

These are hand calculations with assumed loads. They are not a finite element study. Check the plates that carry the climb in Onshape before cutting them.

| Pose | CG height | Tips sideways at | Tips fore-aft at |
| --- | ---: | ---: | ---: |
| docked | 9.7 in | 1.17 g | 1.27 g |
| L3 | 12.6 in | 0.90 g | 0.98 g |
| L4 | 16.7 in | 0.68 g | 0.74 g |

The climb check moves the cage upright until it meets the saddle, so it shows about 1 in of rear bumper squeeze halfway through the swing. A real cage will tip earlier.

Limit teleop acceleration while the elevator is up. The sideways limit at L4 is below what the wheels can deliver.

## Prototype these first

1. **Roller pickup against a bumper.** Fabric friction, bumper height and the float are the whole mechanism. Test it with plywood in week one, with corals at bad angles.
2. **L4 release.** The coral leaves the wheels 30° off the vertical pipe and binds after about 2 in. It has to swing free as the robot backs away.
3. **Algae grip.** Two rows of 2 in flex wheels hold a 16 in ball by friction alone.
4. **Climb latch.** The spring fingers, the swivel heads and the cage swing need a full-size cage. When the robot hangs at 14°, the chain passes about 1 in behind the mast's top cross tube. Moving the centre of mass back by 0.7 in would use that up, so check it again once the robot is weighed.
5. **Coral off the station chute.** The robot has no direct station intake. In simulation it needs the human player to keep coral waiting on the carpet: 172.8 points alone that way, 140.8 when they drop on call. If real drops bounce away, this is the first thing to change.

## Open it in Onshape

1. In Onshape choose **Create → Import** and select `Atoll 1414-25-A-0001.step`. Keep "Create a composite part" off so the assembly tree survives. The file uses inches of geometry stored in millimetres, so any document unit works.
2. The import creates parts, colours and one assembly in the legal start pose, with sub-assemblies numbered like 1414's. It has no mates. Add a slider for stage 1 and the carriage and a revolute for the arm, the intake and the climber arms.
3. Swap in the native SDS file for the modules. The STEP modules were rebuilt from the supplied Parasolid files to within 0.03 mm, but the blends became splines.
4. `parts/` has one STEP per custom part. `dxf/` has every flat part at full scale in inches.

Kraken X44s, MAXPlanetaries, electronics and some WCP hardware are envelope models built from published sizes. Replace them with vendor CAD before trusting a bolt pattern. Wiring, rope, tensioners and labels are not modelled.

## Rebuild it

```sh
uv venv --python 3.12
uv pip install cadquery-ocp==7.9.3.1.1 numpy scipy shapely ezdxf trimesh python-fcl
# output/2025/cots needs A.step and B.step (MK5n) and x60.brep, from fetch.py and your 2024 assembly
.venv/bin/python tools/2025/cad/fetch.py "Main Assembly.step"
.venv/bin/python tools/2025/cad/step2glb.py FE-2025.STEP output/2025/cots/field.glb 1.5   # official field, for renders
.venv/bin/python tools/2025/cad/robot.py          # STEP, parts, DXF, BOM, meshes. --quick skips STEP
.venv/bin/python tools/2025/cad/clash.py motion
blender -b -P tools/2025/render/stills.py
```

Dimensions live in [design.json](../../tools/2025/design.json) and at the top of each module. `output/` is ignored by Git, and so is vendor geometry.
