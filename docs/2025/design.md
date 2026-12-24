# Atoll · Team 1414 design notebook, REEFSCAPE 2025

[Simulator](simulator.md) · [Pre-2025 references](references.md) · [Robot contract](../../tools/2025/design.json) · [CAD source](../../tools/2025/cad)

Atoll is a paper design. Nothing here has been built. It was derived from the 2025 manual, the official field CAD, 1414's 2023 and 2024 robots and other pre-2025 robots. No 2025 robot was opened as a reference, but the design was not fully sealed off from them. See [where the ideas came from](#where-the-ideas-came-from).

![Atoll placing an L4 coral on the official field CAD](atoll.webp)

## One job per side

| Side | Job |
| --- | --- |
| Front | Pick coral up from the carpet, at any angle |
| Left | Score L1 to L4, take algae off the reef, processor, net |
| Rear | Deep cage climb |

## One idea: cage it, fold it, hand it over

1. **Cage.** Two driven rollers, a back plate and a hood close around the coral about 0.1 s after first touch. The robot can drive off right then.
2. **Fold.** The whole intake turns 149° about a tube on the front rail. Nothing else has to move the coral.
3. **Hand over.** The end effector comes down as a lid. The same two rollers feed the coral up into it and the elevator presses its wheels over the tube.

The subsystems share parts instead of passing the coral along a line of them:

| | First version | Now |
| --- | --- | --- |
| Between carpet and arm | 8 rollers, a belt indexer, foam docks | 2 rollers |
| Motors | 15 | 14 |
| Arm support | One 1/4 in plate in front | Box-tube tower behind, box-tube yoke in front |
| Climb load path | Two small gates on pins | Two 1/2 in ears bearing on a solid block |
| Poses with a coral aboard | Carry, L2, L3, L4 | Ready (the same as L2), L3, L4 |
| Finding the branch | Cameras only | Bumper sets distance and angle, two range sensors set the sideways position |

## Follow the coral

![One simulated coral from the carpet to the L3 pose](coral-path.webp)

Orange is first and blue is last. The picture is one physics run at 10 ft/s, not a drawn path.

| Step | Median time | What happens |
| --- | ---: | --- |
| Touch to caged | 0.11 s | The front roller rides over the coral on two sprung arms and pulls it in. The lower roller lifts it. Angled wheels and side plates turn it square |
| Fold | 0.36 s | Both rollers keep turning inward. The end effector starts down while the intake is still arriving |
| Feed and press | 0.23 s | Rollers reverse and feed the coral up. The front pair of wheels sits on sprung jaws, which open over the tube and close behind it |
| Grip | 0.04 s | Then lift. The wheels roll the coral lengthwise until the end sensor sees it centred |

### Why the first roller does not fling it out

A roller that presses a tube against something passive just spins it in place, and in time kicks it out. Here a second driven roller pulls on the other side of the tube, so the two surfaces turn it opposite ways and it has to go in. A hood stops it from being thrown over the top, and by then it is caged on every side.

## Does it work?

[The physics study](../../tools/2025/physics) treats the coral as a free body. Only contact with the carpet, bumper, rollers, plates and wheels moves it. Every run draws its own friction for each surface, coral weight from 1.1 to 1.8 lb, and wheel stiffness. A run counts as held only if the coral is still centred in the wheels after the arm has swung out to L3.

Coral up to 3 in off centre and 20° crooked, 3 to 15 ft/s, 1,350 runs in each column:

| Driving, about 1 g | Moves start once caged | Moves start 0 to 0.25 s after first touch |
| --- | ---: | ---: |
| **Carpet to held at L3, all moves** | **99.9%** (99.6 to 100.0) | **99.4%** (98.8 to 99.7) |
| Coast or accelerate | 100.0% | 100.0% |
| Cut left or right | 100.0% | 99.7% |
| Slam the brakes | 100.0% | 100.0% |
| Reverse | 100.0% | 99.3% |
| Spin | 100.0% | 98.7% |
| Spin and drive off | 100.0% | 99.3% |
| Random full-effort jerks | 99.3% | 98.0% |

Of all 4,800 runs, 4,709 were caged, every caged coral was handed over, and 4,700 were still held at the end. Most of what is lost is never caged.

Held, by how the coral lies. Speeds from 6 to 14 ft/s, all moves, 60 runs a cell, so each number is good to about ±5 points:

| Off centre ↓, crooked → | 0° | 15° | 30° | 45° | 60° | 75° | 90° |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 in | 100% | 100% | 100% | 100% | 100% | 100% | 92% |
| 2 in | 100% | 98% | 100% | 100% | 98% | 95% | 87% |
| 4 in | 98% | 100% | 100% | 98% | 98% | 100% | 98% |
| 6 in | 100% | 88% | 92% | 100% | 100% | 97% | 98% |
| 8 in | 95% | 97% | 72% | 62% | 92% | 97% | 97% |

The first version held 0% of end-on corals, and 39% at 3 in off and 60° crooked. The weak spot now is 8 in off and 30 to 45° crooked.

**Turn gently for 0.7 s.** Spinning at 490°/s while the arm swings out puts 3 to 4 g on the coral and opens a jaw. The drive code holds the turn rate to 260°/s from the moment the wheels close until the arm is out. Without it, random jerks held 70% with an earlier, looser setting of these wheels.

**Wheel wear.** The wheels no longer drop onto the coral. The jaws open for it, and the elevator presses with the feed. The worst wheel rubs about 2 in along the coral per pickup. The rear wheels squeeze the tube by 0.28 in. With 1/8 in of rubber gone they still held 90 of 90. At 3/16 in they held 53, so replace them when they reach 3 3/4 in. Slick rubber matters more: with 40% less grip, new wheels held 81 of 90 and wheels worn by 1/8 in held 37. Clean them between matches.

**What the study assumes.** No published friction data covers PVC on bumper cloth or on these wheels, so every pair is a range. The robot's plates are rigid and its sensors are perfect. The model matches hand sums for sliding, rolling and spring stiffness (`sanity.py`), but nothing has been compared with a real coral. Treat the numbers as a ranking of designs until there is a prototype.

## Placing

The robot drives into the reef base until it stops. That squares it up and sets the distance. The arm geometry was solved so that the coral then lies at exactly the branch's 35° at L2 and L3. It slides 8 in onto the official field CAD with at least 1.1 in to spare all the way. At L4 it comes in 18° off the vertical pipe. It is clear for the first 4 in and then rests against the pipe, so the last 3 in rely on the wheels pushing and the coral dropping free as the robot backs away.

Sideways, cameras alone missed about 1 placement in 12 in simulation, always because the estimate was 1 in or more off. Two range sensors on the mast now look level at the post under the branch. Both see it only when the arm is within about 0.35 in of centre. If one sees it, the robot moves that way. The post is in the same place for every level, even with a coral already on L2. With the sensors, none of 678 placements missed in 24 simulated matches alone. The sensor beams were traced against the official field CAD, not tested on hardware.

| Joint move | Time |
| --- | ---: |
| Handover to ready, while driving | 0.49 s |
| Ready to L2 | 0 s |
| Ready to L3, lift only | 0.32 s |
| Ready to L4, lift and a 37° swing | 0.62 s |

## Will it tip?

The centre of mass goes from 11 in at the handover to 19 in at L4. [tip.py](../../tools/2025/physics/tip.py) stands the robot on four wheels that can lift, with a mast that bends and twists half as stiffly as the hand calculations say.

| Arm swung at L4 height, robot parked | Arm at full speed | Arm limited by height |
| --- | ---: | ---: |
| Least weight left on one side, of 70 lb | 0 to 2 lb | 47 lb |
| Coral sways | 0.6 in | 0.2 in |

The arm with a coral is 11 lb, 9.3 in from its pivot. At 450°/s it pulls sideways with 16 lb. At L4 that is most of what it takes to lift a side. Two limits in the drive code deal with it. Both scale with elevator height:

| Pivot height | 21 in | 38 in | 50 in | 64 in | 79 in |
| --- | ---: | ---: | ---: | ---: | ---: |
| Arm speed | 450°/s | 450°/s | 380°/s | 270°/s | 200°/s |
| Drive acceleration | 0.72 g | 0.66 g | 0.55 g | 0.48 g | 0.43 g |

With the arm out at L4 and full braking built up over 0.12 s, every side keeps weight on it up to 0.43 g sideways, and the robot falls at 0.63 g. The carpet can give about 1.1 g, so **these limits are not optional**. Ready to L4 takes 0.62 s with or without them, because most of the swing happens low.

## Algae

The same wheels take algae. The belts to the front wheels cross the jaw hinge, so pulling the ball in also pulls the jaws shut. A bar on the arm carries its weight. The first end effector had fixed wheels and got 0 of 200 off the reef in the same test.

| Friction between wheel and ball | 0.6 | 0.7 | 0.8 | 0.9 | 1.0 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Off the reef, of 40 | 0 | 36 | 40 | 40 | 40 |
| Still held after 1.8 s of 1 g jerks | 0 | 7 | 37 | 40 | 40 |

It needs at least 0.8. Measure that first: a wet or dusty ball may not reach it.

## How the climber grabs

Two arms carry one rigid head on a steel cross tube. They start pointing up inside the frame and swing down behind the robot. The two near cage pipes run into two slots and push a 1/2 in thick ear aside in each. Light springs close the ears behind them. The arms keep turning the same way, so the ratchet stays engaged throughout, and pull the cage over a saddle.

Under load each pipe pulls on an ear, and the ear bears on a solid aluminium block. On the first version the pipes pulled on the small gates that only had to close the slot.

| Caught and kept, of 60 tries | 0° crooked | 2° | 4° | 6° | 8° |
| --- | ---: | ---: | ---: | ---: | ---: |
| On centre | 60 | 60 | 59 | 59 | 55 |
| 0.5 in off | 59 | 59 | 59 | 58 | 54 |
| 1.0 in off | 55 | 59 | 50 | 50 | 41 |
| 1.5 in off | 53 | 44 | 35 | 31 | 29 |
| 2.0 in off | 11 | 18 | 29 | 27 | 27 |

[cage.py](../../tools/2025/physics/cage.py) works out the pull. The two ears together see up to 210 lb, for a 138 lb robot and a 21 lb cage, because the cage is also a lever over the saddle. The robot hangs 1.3° off level with 9.8 in under its wheels. This is statics, not a contact simulation.

## Mechanisms

| Mechanism | Drive | Structure |
| --- | --- | --- |
| Swerve | SDS MK5n R2, 6.03:1, X60 drive, X44 steer | 2x1x1/8 front rail, 2x1x1/16 side rails braced by two cross rails, 1/16 in bellypan, 30 x 28 in frame |
| Elevator | 1 X60, 5.45:1, 22T #25H chain on both sides | WCP GreyT cascade hardware (KIT-0048, KIT-0049): 2x1x1/16 punched tube, WCP-0897 blocks, WCP-0374 plugs. Two 1x1 sway braces |
| Arm | 1 X44, 25:1 planetary, 12:48 #35 = 100:1 | 2x2x1/16 spar between two gussets on a 1 in axle. The axle is held behind by a box-tube tower and in front by a yoke on two 2x1 tubes |
| End effector | 1 X44, 4:1 to the rear wheels, belts over the jaw hinges to the front wheels | Every wheel shaft has a bearing on each side of its wheels |
| Intake pivot | 1 X44, 50:1, #35 to a torque tube | 1/4 in cheeks tied by box tubes. The tube turns in four bearings on two box-tube posts |
| Rollers | 1 X44 for both, belts on the right | Live 1/2 in hex shafts with bearings at both ends. The front one on two sprung 1/4 in arms |
| Climber | 1 X44, 300:1, jackshaft to both arms, ratchet | Plate and tube towers tied to the elevator mast |

Fourteen motors. Fasteners are 10-32 socket heads with 3/8 in locknuts, and 1/4-20 button heads on shafts. Laser-cut parts use 1/4 in aluminium or 1/4 in smoked polycarbonate.

## Checks

Each check is a script in `tools/2025/cad`. Results are from the exported geometry.

| Check | Script | Result |
| --- | --- | --- |
| Weight | `robot.py` | 111.5 lb of 115, with 3.5 lb for wiring. Battery and bumpers excluded |
| Parts against each other | `clash.py static` | Largest overlap 0.01 cubic in, springs on their hooks |
| Moving parts against each other | `clash.py motion` | Along every match path, only belts and springs on their own pulleys and hooks |
| Gears | `gears.py` | Every pair sits at its pitch distance |
| Every part attached | `loose.py` | 0 loose. It found an arm sprocket whose bolts landed in its lightening pockets, now fixed |
| Shaft supports | `supports.py` | Every shaft line has two or more bearings, or one plus a gearbox |
| R102, R104, R105 | `legal.py` | 116 in perimeter, 41.6 in start height, 9.6 in largest reach past the frame |
| Official field CAD | `fieldcheck.py` | Bumper flush. The robot clears the reef by 1.6 in at L2 to L4 and 3.2 in at the algae. In the climb the cage touches only the rear bumper foam |
| Strength | `loads.py` | Table below |

| Part | Load case | Demand | Allowable | Safety factor | Deflection |
| --- | --- | ---: | ---: | ---: | ---: |
| Stage 1 uprights, fore-aft | 1.2 g stop at full height, 25 lb at 73 in. two 2x1x1/16, strong axis | 2,734 | 21,000 | 7.7 | 0.08 in |
| Stage 1 uprights, sideways | 1.2 g stop at full height, 25 lb. portal with plugged crossbars | 1,773 | 21,000 | 11.8 | 0.06 in |
| Mast sway braces | same sideways stop, whole overturning moment in the braces. axial, one 1x1x1/16 a side | 729 | 21,000 | 28.8 |  |
| WCP 3/4 in bearings | arm and algae stopping at 2.5 g, 16 in off the pivot. lb per bearing against its static rating | 58 | 280 | 4.8 |  |
| #25H lift chain | 14 m/s2 lift with coral and algae on one chain only, 122 lb. lb against ultimate; normally shared by two | 122 | 1,050 | 8.6 |  |
| Arm pivot axle, between tower and yoke | 3 g shock, 33 lb, plus 291 lb chain pull at an 80 A stall. 1 in x 1/8 wall 6061-T6, held at both ends | 9,766 | 40,000 | 4.1 |  |
| Arm axle, end effector hit from the side | 60 lb fore-aft on the wheels, 15 in from the pivot. the case one plate could not take | 2,568 | 40,000 | 15.6 |  |
| Yoke tubes, same side hit | 130 lb at the front of the yoke. two 2x1x1/16 from the carriage, bent the weak way | 4,750 | 21,000 | 4.4 | 0.02 in |
| Arm tower uprights, same side hit | 1076 in-lb handed to the two carriage uprights. 2x1x1/16, strong axis, plates ignored | 3,299 | 21,000 | 6.4 |  |
| Arm spar, motor stall | 836 in-lb. 2x2x1/16 tube on its own, gussets ignored | 2,754 | 21,000 | 7.6 | 0.01 in |
| #35 arm chain | 80 A stall, 836 in-lb on 48T. lb against ultimate tensile | 291 | 2,100 | 7.2 |  |
| For comparison: the old single plate, same side hit | 900 in-lb out of its plane. 1/4 in plate, 8 in wide, half pocketed away. Replaced | 21,600 | 35,000 | 1.6 | 0.62 in |
| Intake pivot posts, head-on | 300 lb into the rollers, both posts. 2x1x1/8 posts, 3.9 in tall, gussets ignored | 2,001 | 21,000 | 10.5 |  |
| Intake torque tube | same hit, plus 90 A on the pivot. 1 in x 1/8 wall 6061-T6, four bearings | 9,052 | 40,000 | 4.4 |  |
| Intake cheeks, sideways | 50 lb sideways at the lower roller. two 1/4 in cheeks, 5.5 in below the main cross tube, was 12.7 in | 6,922 | 35,000 | 5.1 | 0.06 in |
| Lower roller shaft, hard coral hit | 1.45 lb coral at 15 ft/s stopped in 0.4 in, 350 lb over both rollers. 1/2 in hex 7075, held at both ends and in the middle | 17,457 | 73,000 | 4.2 | 0.04 in |
| Front roller arms, sideways | 60 lb sideways on roller A. two 1/4 in arms below their cross tube | 7,175 | 35,000 | 4.9 | 0.03 in |
| #35 intake chain | 90 A stall, 500 in-lb on 30T. lb against ultimate tensile | 279 | 2,100 | 7.5 |  |
| Latch ear, sharing the load | 2x hang, 210 lb on each ear. 1/2 in thick, bears on the solid block in the head | 3,136 | 35,000 | 11.2 |  |
| Latch ear, one pipe carries everything | 2x hang, 421 lb on one ear. if only one side has latched | 6,273 | 35,000 | 5.6 |  |
| Ear pivot bolt, one pipe carries everything | 538 lb. 3/8 in shoulder bolt, double shear | 2,436 | 80,000 | 32.8 |  |
| Latch head plates | 2x hang, 421 lb through both plates. two 1/4 in plates across the ear pivots, tension and bending | 955 | 35,000 | 36.6 |  |
| Climber cross tube | 2x hang, 421 lb on one side of the head. 1 in x 1/8 wall 4130 on a 10.9 in span | 15,110 | 63,000 | 4.2 | 0.01 in |
| Climber arm at the hub | 2x hang, 1417 in-lb a side. 1/4 in plate, 1 in bore removed | 6,740 | 35,000 | 5.2 |  |
| Climber pivot tube | 1417 in-lb a side. 1 in x 1/8 wall 4130 in torsion | 10,557 | 36,540 | 3.5 |  |
| Climber jackshaft, lifting | 1.25x hang, 443 in-lb, both sides through one end. 1/2 in hex, 1144 or 4340 steel, shear | 18,042 | 58,000 | 3.2 |  |
| Climber jackshaft, on the ratchet | 2x hang, one side carried across to the ratchet. shear | 14,434 | 58,000 | 4.0 |  |
| #35 climber chain | 2x hang on 48T. lb a side against ultimate tensile | 494 | 2,100 | 4.3 |  |
| Climber saddle | 2x hang, 185 lb on two pipes 6 in apart. 1 in x 1/8 wall 6061-T6 on a 12 in span | 4,141 | 40,000 | 9.7 |  |
| Climber tower bolts | 2x hang, eight 10-32 a side. lb per screw, single shear | 164 | 2,000 | 12.2 |  |
| Side rail, bumper hit | 600 lb between the swerve module and the first cross rail. 2x1x1/16, 9.7 in span, ends fixed | 6,426 | 21,000 | 3.3 |  |
| Front rail, bumper hit | 600 lb at mid-span, propped by the two intake rails. 2x1x1/8, 14.2 in between the rails, bellypan ignored | 5,561 | 21,000 | 3.8 |  |

These are hand calculations with assumed loads. They are not a finite element study. Check the plates that carry the arm and the climb in Onshape before cutting them.

| Pose | CG height | Tips sideways at | Tips fore-aft at |
| --- | ---: | ---: | ---: |
| handover | 11.2 in | 1.01 g | 1.10 g |
| L3 | 13.3 in | 0.86 g | 0.93 g |
| L4 | 19.1 in | 0.59 g | 0.65 g |

## Prototype these first

1. **The two rollers and the hood.** Build them in plywood. Measure friction on the real coral, then rerun the study.
2. **Algae grip.** It works above a friction of 0.8 and fails at 0.7.
3. **Mast sway.** Measure it with the arm at L4 before trusting the arm and drive limits.
4. **Branch sensors.** Hold a range sensor 20 in from a real branch post and check that the reading jumps by 5 in when it slides off.
5. **Climb latch.** The ear springs are light, 0.15 in-lb each, because the cage gives way. Try them on a full-size cage.
6. **Coral off the station chute.** The robot has no direct station intake. It needs the human player to keep coral waiting on the carpet, see [the simulator results](simulator.md#results).

## Open it in Onshape

1. In Onshape choose **Create → Import** and select `Atoll 1414-25-A-0001.step`. Keep "Create a composite part" off so the assembly tree survives. The file uses inches of geometry stored in millimetres, so any document unit works.
2. The import creates parts, colours and one assembly in the legal start pose, with sub-assemblies numbered like 1414's. It has no mates. Add a slider for stage 1 and the carriage and a revolute for the arm, the jaws, the intake, its front roller arms and the climber.
3. Swap in the native SDS file for the modules. The STEP modules were rebuilt from the supplied Parasolid files to within 0.03 mm, but the blends became splines.
4. `parts/` has one STEP per custom part. `dxf/` has every flat part at full scale in inches.

Kraken X44s, the MAXPlanetary, electronics and some WCP hardware are envelope models built from published sizes. Replace them with vendor CAD before trusting a bolt pattern. Wiring, rope, tensioners, ear springs and labels are not modelled.

## Where the ideas came from

A separate agent audited every session transcript on 2026-12-23.

- No 2025 robot CAD, code, binder, video or build thread was opened.
- While looking up older robots, a research helper was shown search summaries that mentioned 2025 robots about ten times, for example gear ratios and "differential wrist". One official field photo sheet had a small picture of a robot, probably the 2025 KitBot. None of those details appear in the design.
- An AI designed this robot, and its training data probably includes the 2025 season. The elevator with a pivoting tool, and the four-coral auto, were written down before any source or calculation supported them. The overall layout, a floor intake feeding an arm that swings out to the side, resembles at least one real 2025 robot. Influence cannot be ruled out.

## Rebuild it

```sh
uv venv --python 3.12
uv pip install cadquery-ocp==7.9.3.1.1 numpy scipy shapely ezdxf trimesh python-fcl
# output/2025/cots needs A.step and B.step (MK5n) and x60.brep, from fetch.py and your 2024 assembly
.venv/bin/python tools/2025/cad/fetch.py "Main Assembly.step"
.venv/bin/python tools/2025/cad/step2glb.py FE-2025.STEP output/2025/cots/field.glb 1.5   # official field, for renders and fieldcheck.py
.venv/bin/python tools/2025/cad/robot.py          # STEP, parts, DXF, BOM, meshes. --quick skips STEP
.venv/bin/python tools/2025/cad/clash.py motion
blender -b -P tools/2025/render/stills.py

uv pip install mujoco numba pillow
cd tools/2025/physics
../../../.venv/bin/python layout.py               # writes the intake geometry and handover to design.json, which the CAD reads
../../../.venv/bin/python trials.py 30            # the 4,800 runs behind the tables, and the odds the simulator uses
../../../.venv/bin/python algae.py 40
../../../.venv/bin/python latch.py 60             # the climber head against a hanging cage
../../../.venv/bin/python tip.py --publish        # tipping, and the height limits
../../../.venv/bin/python record.py               # the runs shown in the films
cd ../../.. && blender -b -P tools/2025/render/pickup.py -- side && .venv/bin/python tools/2025/render/compose.py side
```

The reveal film is path-traced on [Modal](https://modal.com) GPUs. It replays two simulated matches and the recorded pickups, algae pull and cage latch on the full CAD. The opening close-ups, the run-up to the first pickup and the last shot are posed by hand. A full 4K render is 2,400 frames.

```sh
export REVEAL=/tmp/ihot-reveal && mkdir -p $REVEAL/runs && cp output/2025/runs/*.json $REVEAL/runs/
bun tools/2025/match.ts --seed=3 --traffic=0 --json=$REVEAL/solo.json      # all of L3 and L4 filled
bun tools/2025/match.ts --seed=4 --json=$REVEAL/traffic.json               # every scoring location in one match
cd tools/2025/reveal
blender -b -P build.py                            # field, robot, materials and lights in one scene
blender -b -P film.py -- list                     # shots and frame numbers. `pick` and `signs` search for clear cameras
uvx modal run cloud.py --mode test --frames 60,450 --res 960x540 --samples 32 --out look
uvx modal run cloud.py --mode full --res 3840x2160 --samples 48 --thr 0.02 --chunk 40 --procs 2 --out final
uv run --no-project --with numpy --with scipy --with numba python score.py $REVEAL/score.wav
uv run --no-project --with pillow python cut.py $REVEAL/final $REVEAL/score.wav reveal.mp4 --codec=hevc
```

`search.py` is how the roller positions were found. Dimensions live in [design.json](../../tools/2025/design.json) and at the top of each module. `output/` is ignored by Git, and so is vendor geometry.
