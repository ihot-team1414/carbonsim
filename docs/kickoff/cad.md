# Bring field CAD to the bench

Use a self-contained STEP assembly when available. It preserves component names, repeated placements and units. The [converter](../../tools/kickoff/cad.py) also accepts binary or ASCII STL. It runs locally and writes one field JSON file. It does not upload drawings or include their paths in the file. Part names and geometry remain visible in the output, so treat it like the source drawing.

## First run

Run these commands from the repository root with Bun installed. The converter asks Bun for the current [material IDs](../../shared/materials/index.ts). For STEP, install [uv](https://docs.astral.sh/uv/) and cache the Open Cascade Python wheel before kickoff. This first command needs network access only to install the dependencies.

```sh
bun install --frozen-lockfile
uv run --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 python -c 'import OCP'
mkdir -p output
```

Put the drawing in the local `cad/` directory. List the assembly before tessellating it. Check the centre and span of a known part against the drawing. Look for floor sheets, decals, fasteners, audience models and other solids you can omit.

```sh
uv run --offline --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 \
  python tools/kickoff/cad.py cad/field.step --up z --list
```

For example, a Z-up model with its floor at Z = 0, X from 0 to 16 m and Y from 0 to 8 m needs a shift of +8 m along simulator Z. Replace these sample dimensions, filters and labels with the ones from your drawing.

```sh
uv run --offline --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 \
  python tools/kickoff/cad.py cad/field.step -o output/practice.field.json \
  --name 'Practice field' --up z --offset 0 0 8 --bounds 0 16 0 8 \
  --exclude '*screw*' --exclude '*decal*' --exclude 'Carpet' --min-span 0.02 \
  --surface aluminum --material '*shield*=polycarbonate' --material '*rail*=steel'
```

STL needs only Python 3.9+ and Bun. Specify the export units. For example, to practise around one Y-up component near the origin, give the robot room on each side.

```sh
python3 tools/kickoff/cad.py cad/goal.stl --units mm --up y --list
python3 tools/kickoff/cad.py cad/goal.stl --units mm --up y --bounds -4 4 -3 3 \
  --name 'Practice goal' --surface steel -o output/goal.field.json
```

Load the generated JSON in the [bench](../architecture/bench.md) field picker. Press **X** for collision shapes. Compare the front, back, height and clearance of a known opening with the drawing. Drive through it, then drop a piece on its edge and another in the opening. A convincing mesh can hide an overfilled collider.

## Place the field

The simulator uses metres, Y up and X/Z on the carpet. STEP uses the file's declared units and Open Cascade transfers them to millimetres internally. Omit `--units` for STEP. STL is unitless and requires `--units m|cm|mm|in|ft`.

| CAD up | Simulator (X, Y, Z) before yaw and offset |
| --- | --- |
| `--up z` (default) | (x, z, −y) |
| `--up y` | (x, y, z) |
| `--up x` | (−y, x, z) |

1. Apply nested assembly placements, convert units and map axes as above. Each mapping preserves handedness.
2. `--yaw DEGREES` rotates around the world origin. Positive 90° takes +X to +Z. Then `--offset X Y Z` translates in **simulator metres**. Neither option changes the source drawing.
3. `--bounds MINX MAXX MINZ MAXZ` sets the playable rectangle in simulator metres. It does not translate or crop solids. If omitted, the converter uses the selected geometry's X/Z extents and expands spans below 1 m around their centres. For a partial field, supply enough free space for a 1 m square starting bumper. Use the rulebook's inside dimensions for a whole field.
4. Align the top of the carpet with Y = 0. The field compiler supplies carpet unless a box already supports the whole rectangle at that height. Exclude duplicate floor geometry or choose `--material 'Floor=carpet'` for the actual floor.

## Select solids and contact surfaces

`--list` prints a tab-separated row per selected solid with ID, centre, span, face count, material, motion and CAD labels. It shows candidates before collider checks and skips STEP tessellation. IDs such as `cad-0002-beam` use the original traversal order. Filtering or skipping a solid leaves later IDs unchanged. Check IDs again after a new CAD export.

| Option | Behavior |
| --- | --- |
| `--include 'North*'` | Keep solids matching any include. With none supplied, start with everything. |
| `--exclude '*washer*'` | Drop matching solids from both contact and drawing. Exclusion wins. |
| `--min-span 0.02` | Drop solids shorter than 20 mm on all three world axes. A long thin panel stays. |
| `--max-faces 500` | Drop a solid with more than 500 STEP faces or STL triangles. Inspect the list first to avoid losing a functional part. |
| `--surface plywood` | Set the default material. The initial default is `aluminum`. |
| `--material 'cad-0002-*=uhmw'` | Override one material for both physics and mesh. `--help` lists valid IDs. |
| `--shape auto` | Recognise round STEP stock, check flat-faced STEP openings and use convex proxies for STL. `box` and `hull` force the choice. |
| `--collider 'Rail=hull'` | Override the shape on matching solids. |
| `--collider 'Window=profile'` | Preserve openings in a verified [straight STEP extrusion](#preserve-a-cutout-or-a-rounded-plate). |
| `--ignore-drills-mm 10` | In STEP auto or profile mode, permit omission of selected holes up to 10 mm in diameter. Check the warnings and opening sizes below. |
| `--moving 'Gate*'` | Mark each matching solid as independently movable. Repeat to select more. |
| `--no-mesh` | Write contact geometry only. This also skips STEP meshing. |
| `--deflection 2` | Set STEP display tessellation tolerance in **millimetres**. The default is 1 mm. Angular deflection stays at 0.5 radians. This does not change physics. |

Patterns are case-insensitive shell globs. Quote them. They match the fixture ID, any product or instance label, or the full displayed sequence of labels. Repeat the include, exclude, material and collider options as needed. The last matching override wins. Unmatched material and collider overrides produce a warning. Choose the material from the physical construction. CAD colour gives no reliable coefficient of friction. [Calibrate](calibration.md) contact against samples before relying on predicted grip or bounce.

If the conversion exceeds 8,192 collision parts, the error names the three product labels
that have consumed the most parts up to that point. A through-bored washer can cost 24
parts. Check its ID in `--list` and filter unneeded hardware before increasing the minimum
span, since a small guide or catch can matter. `--no-mesh` only reduces display data.

## Mark a hinge or slide

For a gate and a separate carriage, first check the motion column with `--list`. Use an exact fixture ID when only one instance should move.

```sh
python3 tools/kickoff/cad.py cad/goal.stl --units mm --up y --bounds -4 4 -3 3 \
  --moving 'Gate*' --moving 'cad-0007-carriage' -o output/goal.field.json
```

Each match gets `moving: true` and an independent mesh group whose `fixture` equals that fixture's ID. The initial mesh positions stay in world metres. Static parts still batch by material. With `--no-mesh` the motion flags remain. If any motion pattern misses all selected solids, including after exclusions, conversion stops before writing the file.

The flag allows the simulator to move the fixture. Add a joint referencing its ID in the top-level `joints` array or set its pose with `world.move(id, pose)` at each simulation step. For example, a 2 kg carriage with 150 mm of travel either side of its CAD position takes this array.

```json
[
  { "id": "cad-0007-carriage", "type": "slide", "axis": [1, 0, 0], "mass": 2, "min": -0.15, "max": 0.15 }
]
```

Use measured axes, masses and travel. A [hinge](moving-fields.md) takes a world-space pivot, inertia about its axis in kg m² and limits in radians. Matching a whole assembly creates independent movable solids, so move each one together or export the moving link as one solid. Save your edited package under a separate name so a fresh conversion keeps your joints intact.

## Round STEP stock

`auto` reads the analytic faces of each placed STEP solid before tessellation. It checks the centre and closed volume against the proposed shape. Changing `--deflection` or using `--no-mesh` leaves contact geometry unchanged.

| STEP solid | Contact geometry |
| --- | --- |
| Full solid sphere | A `ball` at the sphere centre |
| Straight solid cylinder with two perpendicular flat ends | A `cylinder` with the measured radius and half the distance between ends. Its local Y axis follows the placed shaft. |
| Straight tube with a concentric through bore and two flat ends | One fixture with 24 rectangular panels around the bore. The panels meet at the outside corners, overlap inside the wall and share the fixture's motion and surface. |

The tube's inner and outer faces are tangent to the corresponding circles. The opening keeps its full diameter across the flats. At a corner both radii grow by about 0.86%, or 0.86 mm for a 100 mm radius. Check tight fits at the intended speed and simulation rate. A fast ball can catch the rim during a step even with static clearance.

**Read the conversion warnings.** Auto skips unverified curved STEP solids, including partial cylinders, blind or eccentric bores, domes and filleted blocks. Skipped solids contribute no contact, mesh or field bounds. Split a critical part into simpler solids in CAD. When filling an opening is acceptable, use the printed ID to opt into an enclosing box, for example `--collider 'cad-0007-bracket=box'`. The global `--shape box` option fills every opening unless a matching override changes the shape. Conversion stops before writing if nothing remains or a `--moving` pattern has no remaining match.

### Small mounting holes

A single bolt hole can cause an otherwise rectangular guard or tubular post to be skipped.
After measuring the smallest opening that matters, pass `--ignore-drills-mm DIAMETER` to
allow a limited approximation in STEP auto mode. The value is in millimetres. It applies to
inward cylindrical cuts through rectangular stock and transverse holes in round stock.
Each affected solid must retain at least 99% of the proposed volume. The display mesh
keeps the original holes, and a through tube keeps its axial bore in the collision geometry.

For example, on the FIRST 2023 field, `--up y --ignore-drills-mm 10` keeps the 9.525 mm
guardrail mounting holes out of the collision model and preserves the 34.544 mm bore of
a GE-23035 post. Check each `Approximating` and `Skipping` line. Leave this option off
if a small opening can change the trial. Fillets and other details can still prevent a match.

## Preserve a cutout or a rounded plate

Use `--collider 'Window=profile'` for a STEP solid with a constant cross-section.
Use `--shape profile` when every selected solid qualifies. This is an explicit check.
A blind pocket, a tapered wall, a second drilling direction or a profile too fine
to represent stops the conversion before it replaces the output file. Narrow the
selection or split that solid in CAD.

**Auto checks planar STEP solids for filled openings.** Eight bounding corners
alone could describe a rectangular bar or a door frame. The converter compares
a proposed box with the closed volume. For a rotated hull it checks whether any
face plane cuts across the solid. If the convex shape fills a gap, the converter
tries a verified section automatically. A 160 mm wide opening in a 240 mm
frame becomes three rails, including when rotated. If the section cannot be
verified, conversion stops with the solid ID. Review that part before explicitly
forcing a box. Curved cutouts still require a profile override. STL has no STEP
surface data, so split a concave frame into solid rails before export.

The [profile reader](../../tools/kickoff/step_profile.py) checks one closed shell,
two opposite planar ends, straight walls, matching end outlines and volume. It
supports line segments and circular arcs. It cuts the section into convex prisms
between successive boundary vertices, pairing edges across each strip so holes stay
open. A convex outline with at most 32 vertices can stay in one piece. All parts
share the original fixture ID, material and motion. The original display mesh is
independent of these cuts.

- Chords follow convex corners. Tangents along inward curves keep the opening clear.
  The maximum radial approximation is 0.2 mm before coordinate rounding. The
  polygonal section must retain at least 99% of the intended area. The converter
  rejects intersecting boundaries and limits each profile to 512 faces, 512 sampled
  boundary points and 512 collision parts. The field-wide limits still apply.
- By default, keep all through holes. With `--ignore-drills-mm`, a round hole can
  be omitted only if it matches on both ends and the part retains at least 99%
  of the undrilled volume. A countersink must also fit the diameter limit at its
  widest point. Check all affected parts before enabling the option.
- A local Bun process checks the generated hulls with the simulator's contact
  solver. It can reorder vertices and stops if the solver drops a corner.
  Geometric error alone cannot predict contacts at a given speed or timestep.
  Test the intended piece through the opening, against an edge and outside it.

For the FIRST 2024 tournament STEP, this selection keeps both amp faces and
backstops. The largest countersink is 12.878 mm across. Here the 13 mm allowance
omits mounting holes while preserving the 609.6 × 457.2 mm opening and its
101.6 mm corner radii. The material choices are examples. This selection leaves
out return hardware and scoring rules. Each front plate has 114 STEP faces, so
a 32-face filter would drop both before the profile check.

```sh
uv run --offline --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 \
  python tools/kickoff/cad.py cad/2024.step -o output/amp.field.json \
  --up y --yaw 180 --offset 8.2705321 -0.0047752 4.1056179 --bounds 0 16.5410642 0 8.2112358 \
  --include 'cad-*-ge-2411[145]' --shape profile --ignore-drills-mm 13 \
  --material 'cad-*-ge-2411[45]=hdpe' --deflection 0.2
```

## Other geometry and limits

- Each accepted STEP solid becomes one [fixture](../../shared/physics/rigid/types.ts), fixed by default. Export solid bodies. Sheets, sketches and wire-only parts have no STEP solid and are skipped. Export a complete single file with external references resolved.
- Each ASCII `solid` block is independent. Within a block or binary STL, triangles sharing a complete edge with identical vertex coordinates form a component. Touching on one vertex keeps two parts separate. A welded export can merge separate parts, and gaps can split a shell. Use STEP or re-export the solid bodies separately when that happens. STL preserves triangle winding and ignores file normals.
- Auto uses a box for axis-aligned blocks. For small non-flat polyhedra it sends up to 64 fixture-local vertices to the convex hull solver, preserving angled walls and ramps. Dense flat-faced STEP solids get a volume check before using a box. Dense STL shells and flat STL sheets use world-axis boxes with at least 0.2 mm of thickness. A forced STEP box uses geometric bounds from Open Cascade. A forced hull fails on curved STEP faces or unsuitable vertices.
- A single box or convex hull fills cavities. Use a verified STEP profile or split the frame into separate rails in CAD to keep an opening clear. Check rounded parts and tight angled clearances. Mesh triangles are visual only. The converter cannot infer moving joints, scoring sensors, driveable terrain or game rules. Describe these separately in the [field package](../../shared/game/fieldPackage.ts).
- The package accepts bounds within ±40 m, geometry within ±100 m, 4,096 fixtures, 8,192 total collision parts and up to one million vertices and one million triangles. The converter caps output at 64 MiB. For large models, simplify hardware in CAD, select a station, or start with `--no-mesh`. Omitting the mesh leaves the collision part count unchanged. STL component detection still needs to read the triangles.

## Verify a conversion

The JSON has `version: 1`, `name`, `bounds` and `fixtures`. Each fixture's `at` is the centre of its world-space bounding box. Each part has `surface` and `shape`. Dimensions and hull `points` are local metres. A part's optional `rotation` is a unit quaternion in XYZW order. The optional `mesh` stores flat XYZ `positions` in world metres and zero-based `indices`. Material `groups` each contain `surface`, `start` and `count`, with both offsets and lengths measured in indices. Moving groups also contain `fixture`. They cover every triangle once.

To check the file and starting space locally before opening the bench, run the same reader and field compiler the app uses.

```sh
bun -e 'import { readFieldPackage, compileFieldPackage } from "./shared/game/fieldPackage"
const field = readFieldPackage(await Bun.file("output/practice.field.json").json())
console.log(field.name, field.fixtures.length, compileFieldPackage(field).spots)'
```

The [focused tests](../../tests/kickoffCad.test.ts) generate their own input in a temporary directory. The first command covers both STL encodings, the field reader and a rigid-body drop. The second adds inch-unit STEP assemblies with signed rotations, repeated shafts, a sphere, an open tube and several rejected cuts. It launches an 80 mm ball through a 200 mm bore at 4 m/s and checks that a second ball hits the rim at both 120 and 240 Hz.

```sh
bun test tests/kickoffCad.test.ts
KICKOFF_STEP=1 uv run --offline --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 \
  bun test tests/kickoffCad.test.ts
```
