# Take a robot from the bench into CAD

The [exporter](../../tools/kickoff/export-cad.ts) writes a local STEP assembly with separate solids, link groups and reference curves. Use it for packaging, shaft placement and clearance studies. **These are simulation envelopes. Do not manufacture from them.** A box can stand for a whole bumper, frame or mechanism. Nothing here specifies wall thickness, bearings, fasteners, fit, tolerances or structural strength.

## Start with a design

Run from the repository root with Bun and [uv](https://docs.astral.sh/uv/) installed. The first CAD export caches Python 3.12 and the [writer’s](../../tools/kickoff/export-cad.py) pinned headless OpenCascade package. Run once before kickoff, then try the offline command. Robot data stays local.

```sh
mkdir -p output
bun tools/kickoff/robot.ts -o output/robot.json
bun tools/kickoff/export-cad.ts output/robot.json --pose floor -o output/floor.step
UV_OFFLINE=1 bun tools/kickoff/export-cad.ts output/robot.json --all -o output/poses
```

Use a fresh filename in the [generator](robot.md), or start with your existing robot JSON. Both a plain [RobotSpec](../../shared/robot/index.ts) and the JSON from [config.ts](../../tools/robots/config.ts) work. The exporter accepts local JSON only. It ignores supplied mesh paths, CAD instructions and stored transforms. The same reader and joint solver as the simulator rebuild each pose, including geared followers and mount rotations.

- Omit `--pose` for `stow`. If absent, the robot reader supplies the first pose or zero clamped to travel limits. For the generated robot, **floor** is the construction datum.
- `--all` writes one indexed file per pose, such as `001-stow.step`. Put the files in separate CAD configurations or overlay them at the same origin. Each is a static commanded pose. Use the bench and the [clearance checker](clearance.md) to test whether a move can reach it.
- Use `--plan` in place of `-o …` for JSON on stdout with Bun alone. It lists link-local geometry and absolute link placements in the CAD frame. Rotations are unit quaternions in `[x, y, z, w]` order.
- The writer reopens each STEP before replacing its destination. It checks the named paths, bounds, centres and volumes of the solids, and the lengths and positions of the reference curves. Keep edited work under a different name.

## Import and measure

Import with the assembly structure and reference curves enabled. Work in **millimetres**. The origin is on the carpet under the chassis centre. **+X is forward, +Y is left, +Z is up**. Simulator coordinates `[x, y, z]` in metres become `[1000x, -1000z, 1000y]`. This matches the [field importer](cad.md) with `--up z`.

1. Open `Link base`. Check the bumper outline on the carpet and the 100 mm axes. For the default generated robot, the bumper spans **928 × 848 mm**. The swerve steering axes sit at X ±310 mm and Y ±270 mm. These module references appear when the robot specifies a wheelbase.
2. Expand `Link lift` → `Link arm` → `Roller left` and `Roller right`. In the floor pose the two shafts are **206.2 mm** apart. Subtract the **76.2 mm** tread diameter to recover **130 mm** of clear air. The shaft lines are construction references. Their ends do not specify cut lengths.
3. Project the pivot and shaft axes into sketches. Replace each envelope with your own components. Imported STEP bodies support direct edits. Add native mates and features in your CAD system. To change the simulation, revise the source dimensions, run the bench again and re-export.

Blue-grey solids are colliders, amber solids are shells and green cylinders are individual wheel treads. Shells can stop a mechanism while letting a game piece through. If there is no base collider the file includes the simulator’s implicit bumper. Pink `REF` curves carry no volume. Joint axes are 100 mm markers centred on the moving link origin, labelled with limits in mm or degrees. Some importers hide curves or colours by default.

Box labels give local X × Y × Z, cylinder labels give diameter × length and wheel offsets are signed distances along the shaft. Hull dimensions are local bounding spans. Labels round to 0.001 mm. Geometry keeps full precision except a box fillet that consumes its entire face, where the kernel leaves a 0.0002 mm flat. Contact volumes may overlap. Do not use their combined volume to estimate mass.

## Edit native dimensions in FreeCAD

```sh
bun tools/kickoff/export-cad.ts output/robot.json --pose floor -o output/floor.FCMacro
```

Run the generated macro in FreeCAD with **Macro → Macros… → Execute**. The file contains the selected pose and all its geometry. It opens a new document and leaves it unsaved. Save the design as an `.FCStd` file. Use a new filename when generating another macro.

Select a tread and edit **Radius** or **Height** in the Data tab. Boxes expose **Length**, **Width** and **Height**. Fillets and spheres are native features. Hulls and reference curves have fixed geometry. Change a link’s **Placement** to move its children together. Boxes resize from a corner and cylinders from their bottom face. Recheck centres after resizing. The labels record the original dimensions, and there is no live connection to the solver or the source JSON.

## Check against a known robot

```sh
bun tools/robots/config.ts src/2025/robots/atoll.ts > output/atoll.json
bun tools/kickoff/export-cad.ts output/atoll.json --pose L4 -o output/atoll-L4.step
bun test tests/exportCad.test.ts
CAD_ROUNDTRIP=1 bun test tests/exportCad.test.ts
```

On [Atoll](../2025/atoll.md), the L4 arm pivot is **1,971.04 mm** above the carpet. The bumper box measures **927.1 × 876.3 × 120.65 mm**. The regular Bun tests need no CAD kernel.

The optional test writes and reopens a smaller robot with a rotating parent, an offset follower, a rotated roller, rounded box, sphere, cylinder and convex hull. To also check the native macro, set `FREECAD_PYTHON` to a Python executable that can import `FreeCAD` and `Part` when running the last command. The test checks wheel positions in both models and saves and reopens a changed radius.
