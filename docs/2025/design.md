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
3. **Nothing relies on the bumper cloth.** An earlier version let the coral roll up the bumper face. A physics study docked 0 of 48 corals with it, so it was replaced. Three driven rollers now hang in front of the bumper and carry the coral over it.
4. **The cage leans over the robot.** Hanging from the edge of the frame would tip the robot until it touched the carpet. Two arms pull the cage over a saddle until its eye sits near the centre of mass.

## Follow the coral

![One simulated coral from the carpet to the L3 pose](coral-path.webp)

Orange is first and blue is last. The picture is one physics run at 10 ft/s, not a drawn path.

| Step | What touches it |
| --- | --- |
| Carpet | Roller A hangs on two sprung arms. It rides up over the coral with 6 lb and presses it onto the wall |
| Up the wall | K1, K2 and K3. Grippy wheels in the middle, angled wheels outside that push the coral to centre |
| Over the bumper | B, then C. The coral is always held between two driven surfaces |
| Indexer | Belts below, roller T above. A round tube on a belt alone just spins in place |
| Dock | Rollers U push it over the last pulley and onto two foam pads. A CANrange confirms it |
| End effector | Four shafts of 2.25 in wheels drop over it, slowing to 45 in/s for the last 3 in |
| Lift | The wheels roll the coral lengthwise until an end sensor sees it centred. Only now does the intake fold |

All rollers, belts and pads are centred 0.8 in right of the robot's middle, in line with the grab wheels.

### Why the front roller does not throw it back out

A roller that presses a tube against something passive just spins it in place, and in time kicks it out. That is how the first intake failed. Here the wall behind the coral is driven too. Both surfaces move up, so they turn the coral opposite ways and squeeze it upward instead.

- In 95 traced pickups at 2, 5, 10 and 15 ft/s, the coral was moving in and up every time the front roller let go of it.
- With the wall rollers switched off, only 8 to 17% of coasting pickups are held. With them on, 93 to 100%.
- The top of roller A does push outward. A coral that sits on it at walking pace hovers there for a moment, which is why slow pickups are the weakest.
- Spinning the robot while a coral is still climbing does throw it out: 22 in from the centre at 540°/s is about 5 g. The robot code has to hold the turn rate to 90°/s for the 0.2 s that a coral is in the mouth.

## Does it work?

[The physics study](../../tools/2025/physics) treats the coral as a free body. Only contact with the carpet, bumper, rollers, belts, pads and wheels moves it. Every run draws its own friction for each surface, coral weight from 1.1 to 1.8 lb, and wheel stiffness.

Coral up to 3 in off centre and 20° crooked, 3 to 15 ft/s, 2,700 runs in each column:

| Driving | Moves start once the coral is over the bumper | Moves start 0 to 0.25 s after first touch |
| --- | ---: | ---: |
| **Carpet to lifted, all moves** | **98.1%** (97.5 to 98.5) | **91.0%** (89.9 to 92.0) |
| The same at 6 ft/s and faster | 98.6% | 93.8% |
| Coast or accelerate | 98.5% | 98.8% |
| Cut left or right | 98.2% | 93.5% |
| Random full-effort jerks | 96.7% | 93.7% |
| Slam the brakes | 98.0% | 89.3% |
| Spin at 540°/s, held to 90°/s until the coral is aboard | 98.0% | 86.3% |
| Spin and drive off | 98.3% | 85.7% |
| Reverse | 98.3% | 79.3% |

Every move but coasting is about 1 g. Drive through the coral and the pickup is as good as it gets. Brake or reverse the instant the rollers touch it and one in five to ten stays behind, partly because the robot backs off before it has the coral.

| Approach speed, moves once aboard | 3 ft/s | 6 | 9 | 12 | 15 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Carpet to lifted | 95.9% | 98.7% | 99.4% | 98.5% | 97.8% |

**The handoff is not the weak point.** Of 7,783 corals that reached the dock in all runs, 7,770 were gripped, lifted and carried. Nearly every loss happens before that.

| Coral off centre ↓, crooked → | 0° | 15° | 30° | 45° | 60° | 90° |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 in | 100% | 100% | 87% | 93% | 80% | 0% |
| 1 in | 99% | 99% | 98% | 86% | 64% | 0% |
| 2 in | 100% | 99% | 93% | 78% | 53% | 0% |
| 3 in | 99% | 100% | 92% | 73% | 39% | 16% |
| 4 in | 96% | 98% | 79% | 60% | 21% | 6% |
| 5 in | 88% | 75% | 50% | 66% | 42% | 19% |

**What it cannot do.** An end-on coral does not go in. Turn the robot first. A coral that is lost after it is aboard usually drops between the dock and the elevator, inside the frame.

**Grab wheels wear, slowly.** Each wheel rubs about 2.8 in along the coral per pickup, at 8 lb peak on the median run. Worn 1/16 in on the radius, they still hold 356 of 358. At 1/8 in they hold 344 of 358, and at 3/16 in the handoff fails. Replace them at 2 1/8 in diameter.

**What the study assumes.** No published friction data covers PVC on bumper cloth, so cloth is swept from 0.15 to 0.45, and every other pair is a range too. The robot's plates are rigid. Sensors are perfect. The model matches hand sums for sliding, rolling and spring stiffness (`sanity.py`), but nothing has been compared with a real coral. Treat the numbers as a ranking of designs until there is a prototype.

## Mechanisms

| Mechanism | Drive | Structure |
| --- | --- | --- |
| Swerve | SDS MK5n R2, 6.03:1, X60 drive, X44 steer | 2x1x1/8 front rail, 2x1x1/16 side rails braced by two cross rails, 1/16 in bellypan, 30 x 28 in frame |
| Elevator | 1 X60, 5.45:1, 22T #25H chain on both sides | WCP GreyT cascade hardware (KIT-0048, KIT-0049): 2x1x1/16 punched tube, WCP-0897 blocks, WCP-0374 plugs. Two 1x1 sway braces |
| Arm | 1 X44, 12:60 and 14:70 spur, 12:48 #35 = 100:1 | Two 1/4 in plates on a 1 in axle held at both ends |
| End effector | 1 X44, 2:1 to four shafts | Every wheel shaft has a bearing on each side of its wheels |
| Intake pivot | 1 X44, 12:60 and 14:60 spur, #25 to both sides = 43:1 | 1/4 in cheeks tied by a 2x1 and a 1x1 cross tube, plus six roller shafts |
| Front and top rollers | 1 X44, belts on the right: 2.9:1 to B and C, 1.6:1 to A, 3.2:1 to T and U | Live 1/2 in hex shafts in bearings at both ends. Roller A on two sprung 1/4 in arms |
| Wall and indexer | 1 X44, 12:24 spur, then belts on the left: 2:1 to the wall and the belts | A link plate ties the three wall shafts together mid-span |
| Intake towers | | 2x1 post and beam each side, with a 1/4 in gusset from the pivot down to the side rail, tied by a full-width 2x1 |
| Climber | 1 X44, 300:1, jackshaft to both arms, ratchet | Plate and tube towers tied to the elevator mast at z 20 |

Fifteen motors. Fasteners are 10-32 socket heads with 3/8 in locknuts, and 1/4-20 button heads on shafts. Laser-cut parts use 1/4 in aluminium or 1/4 in smoked polycarbonate. The bellypan and the sponsor panel are 1/16 in.

## How the climber grabs

Two arms swing out behind the robot. Each ends in a swivel head with a U-shaped slot and two small gates on vertical pins. The robot backs in, the two near cage pipes push the gates aside, and light springs close them behind the pipes. The arms then pull back in and the cage tips over the saddle. A ratchet holds.

The first latch had one spring finger that turned about a horizontal axis. It could not move out of the way of a vertical pipe, so it would never have closed. [latch.py](../../tools/2025/physics/latch.py) backs the new heads into a free 21 lb cage on its chain:

| Caught and kept, of 50 tries | 0° crooked | 2° | 4° | 6° | 8° |
| --- | ---: | ---: | ---: | ---: | ---: |
| On centre | 50 | 50 | 50 | 50 | 50 |
| 0.5 in off | 50 | 50 | 50 | 50 | 44 |
| 1.0 in off | 49 | 50 | 42 | 36 | 27 |
| 1.5 in off | 26 | 29 | 28 | 27 | 25 |

The cage is light and swings away, so the driver has to keep pushing for about 18 in. The pull and the hang are checked as geometry and statics, not in this model.

## What stands on its own, and what would wobble

| Part | Risk | What holds it |
| --- | --- | --- |
| Elevator mast | Sways sideways when the robot strafes at full height | Clamped between two full-width rails, braced to both side rails, tied to the climber towers |
| Stage 1 and carriage | Rack if lifted from one side | Chain and rope on both sides |
| Intake | Twists if one side is driven or if it is only plates | Two cross tubes, both sides driven from one shaft. The wall still hangs 12.7 in below them: 50 lb sideways moves it 0.6 in |
| Intake towers | Splay | Cross tube with corner gussets, a plate web down to each side rail |
| Arm | Nods if its axle is cantilevered | Axle held in plates 7 in apart |
| Climber towers | Lean toward each other under load | Tube masts, a cross tie, ties to the mast, a saddle tube between them |

The arm still has gear and chain backlash, and the elevator has bearing clearance. Expect visible motion at L4 after a hard stop. The simulator waits for the drivebase and the joints to settle but does not model flex.

## Checks

Each check is a script in `tools/2025/cad`. Results are from the exported geometry.

| Check | Script | Result |
| --- | --- | --- |
| Weight | `robot.py` | 114.9 lb of 115, with 3.5 lb for wiring. Battery and bumpers excluded. **There is no margin** |
| Moving parts against each other | `clash.py motion` | 0 overlaps along every match path, including start, intake, scoring, algae and climb |
| Shaft supports | `supports.py` | Every shaft line has two or more bearings, or one plus a gearbox |
| R102, R104, R105 | `legal.py` | 116 in perimeter, 41.8 in start height, 9.8 in largest reach past the frame |
| Official field CAD | `fieldcheck.py` | Run on the version before the new intake: coral nose within 0.4 in of the L2, L3 and L4 tips, only wheels touching coral or algae. The arm plane has since moved 0.08 in forward |
| Hang | `fieldcheck.py` | Bumper 1.4 in above the carpet at a 20° tilt |
| Strength | `loads.py` | Table below |

| Part | Load case | Demand | Allowable | Safety factor | Deflection |
| --- | --- | ---: | ---: | ---: | ---: |
| Stage 1 uprights, fore-aft | 1.2 g stop at full height, 19 lb at 73 in. two 2x1x1/16, strong axis | 2,119 | 21,000 | 9.9 | 0.06 in |
| Stage 1 uprights, sideways | 1.2 g stop at full height, 19 lb. portal with plugged crossbars | 1,340 | 21,000 | 15.7 | 0.05 in |
| Mast sway braces | same sideways stop, whole overturning moment in the braces. axial, one 1x1x1/16 a side | 582 | 21,000 | 36.1 |  |
| WCP 3/4 in bearings | arm and algae stopping at 2.5 g, 16 in off the pivot. lb per bearing against its static rating | 30 | 280 | 9.2 |  |
| #25H lift chain | 14 m/s2 lift with coral and algae on one chain only, 97 lb. lb against ultimate; normally shared by two | 97 | 1,050 | 10.8 |  |
| Arm pivot axle, held both ends | 3 g shock plus 291 lb chain pull. 1 in x 1/8 wall 6061-T6 | 6,729 | 40,000 | 5.9 |  |
| #35 arm chain | 80 A stall, 836 in-lb on 48T. lb against ultimate tensile | 291 | 2,100 | 7.2 |  |
| Arm plates at the pivot | same torque, bending in the plane of two pocketed plates. 35% of the section left after pocketing | 1,354 | 35,000 | 25.9 |  |
| Wall roller shaft, hard coral hit | 1.45 lb coral at 15 ft/s stopped in 0.4 in, 350 lb over three shafts. 1/2 in hex 7075, held at both ends and by the centre link | 21,825 | 73,000 | 3.3 | 0.09 in |
| Intake cheeks, sideways | 50 lb sideways at the lowest roller. two 1/4 in cheeks as 12.7 in cantilevers below the ladder; springs back | 13,855 | 35,000 | 2.5 | 0.60 in |
| Intake cheeks, sideways and hard | 110 lb sideways at the lowest roller. the plate starts to bend here, before the towers do | 30,480 | 35,000 | 1.1 | 1.31 in |
| Intake ladder, sideways | 200 lb at roller C. 2x1 and 1x1 cross tubes, moment shared by two joints | 2,234 | 21,000 | 9.4 |  |
| Front roller arms, sideways | 60 lb sideways on roller A. two 1/4 in aluminium arms as cantilevers from roller C | 13,384 | 35,000 | 2.6 | 0.22 in |
| Intake pivot axle | 300 lb head-on, both sides. 1 in x 1/8 wall 6061-T6 clamped through the beam | 3,911 | 40,000 | 10.2 |  |
| Intake tower, head-on | 300 lb at the pivot. 2x1x1/16 post plus the 1/4 in gusset that runs down to the side rail | 2,847 | 21,000 | 7.4 |  |
| Intake tower to rail screws | 300 lb at the pivot. lb per 10-32, four through the gusset into the rail | 495 | 2,000 | 4.0 |  |
| Intake tower, sideways | 200 lb at the pivot. 2x1x1/16 posts tied by the cross tube and its corner gussets | 6,183 | 21,000 | 3.4 | 0.02 in |
| Climber arm at the hub | 2x hang, 253 lb a side at the worst angle. 1/4 in plate, 1 in bore removed | 8,010 | 35,000 | 4.4 |  |
| Climber pivot tube | 1684 in-lb a side. 1 in x 1/8 wall 4130 in torsion | 12,547 | 36,540 | 2.9 |  |
| Climber jackshaft, lifting | 1.25x hang, 526 in-lb, both sides through one end. 1/2 in hex, 1144 or 4340 steel, shear | 21,443 | 58,000 | 2.7 |  |
| Climber jackshaft, on the ratchet | 2x hang, one side carried across to the ratchet. shear | 17,154 | 58,000 | 3.4 |  |
| #35 climber chain | 2x hang on 48T. lb a side against ultimate tensile | 587 | 2,100 | 3.6 |  |
| Climber saddle | 2x hang on two pipes 6 in apart. 1 in x 1/8 wall 6061-T6 on a 9 in span | 6,562 | 40,000 | 6.1 |  |
| Climber latch head plate | 2x hang, 253 lb a side. 1/4 in aluminium, was steel | 8,762 | 35,000 | 4.0 |  |
| Climber tower bolts | 2x hang, eight 10-32 a side. lb per screw, single shear | 208 | 2,000 | 9.6 |  |
| Side rail, bumper hit | 600 lb between the swerve module and the first cross rail. 2x1x1/16, 11.3 in span, ends fixed | 7,486 | 21,000 | 2.8 |  |
| Front rail, bumper hit | 600 lb at mid-span of the 19.5 in rail. 2x1x1/8, ends fixed, bellypan ignored | 7,636 | 21,000 | 2.8 |  |

These are hand calculations with assumed loads. They are not a finite element study. Check the plates that carry the climb in Onshape before cutting them.

| Pose | CG height | Tips sideways at | Tips fore-aft at |
| --- | ---: | ---: | ---: |
| docked | 10.5 in | 1.08 g | 1.18 g |
| L3 | 13.3 in | 0.86 g | 0.93 g |
| L4 | 17.3 in | 0.66 g | 0.72 g |

The climb check moves the cage upright until it meets the saddle, so it shows about 1 in of rear bumper squeeze halfway through the swing. A real cage will tip earlier.

Limit teleop acceleration while the elevator is up. The sideways limit at L4 is below what the wheels can deliver.

## Prototype these first

1. **The powered wall.** Build K1 to K3, A and B in plywood first. The physics says every roller matters: without B or the angled wheels nothing works. Measure friction on the real coral and bumper cloth, then rerun the study.
2. **L4 release.** The coral leaves the wheels 30° off the vertical pipe and binds after about 2 in. It has to swing free as the robot backs away.
3. **Algae grip.** Two rows of 2 in flex wheels hold a 16 in ball by friction alone.
4. **Climb latch.** The gate springs are light, 0.15 in-lb each, because the cage gives way. Try them on a full-size cage. The robot hangs 1.4 in clear at 20°, so recheck once it is weighed.
5. **Coral off the station chute.** The robot has no direct station intake. In simulation it needs the human player to keep coral waiting on the carpet: 173.9 points alone that way, 139.9 when they drop on call. If real drops bounce away, this is the first thing to change.

## Open it in Onshape

1. In Onshape choose **Create → Import** and select `Atoll 1414-25-A-0001.step`. Keep "Create a composite part" off so the assembly tree survives. The file uses inches of geometry stored in millimetres, so any document unit works.
2. The import creates parts, colours and one assembly in the legal start pose, with sub-assemblies numbered like 1414's. It has no mates. Add a slider for stage 1 and the carriage and a revolute for the arm, the intake and the climber arms.
3. Swap in the native SDS file for the modules. The STEP modules were rebuilt from the supplied Parasolid files to within 0.03 mm, but the blends became splines.
4. `parts/` has one STEP per custom part. `dxf/` has every flat part at full scale in inches.

Kraken X44s, the MAXPlanetary, electronics and some WCP hardware are envelope models built from published sizes. Replace them with vendor CAD before trusting a bolt pattern. Wiring, rope, tensioners, gate springs and labels are not modelled.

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

uv pip install mujoco numba pillow
cd tools/2025/physics
../../../.venv/bin/python layouts.py              # writes roller, wheel, belt and wall positions to design.json, which the CAD reads
../../../.venv/bin/python trials.py 60            # the 9,360 runs behind the tables, and the odds the simulator uses
../../../.venv/bin/python latch.py                # the climber heads against a hanging cage
../../../.venv/bin/python record.py               # the runs shown in the films
cd ../../.. && blender -b -P tools/2025/render/pickup.py -- side && .venv/bin/python tools/2025/render/compose.py side
```

Dimensions live in [design.json](../../tools/2025/design.json) and at the top of each module. `output/` is ignored by Git, and so is vendor geometry.
