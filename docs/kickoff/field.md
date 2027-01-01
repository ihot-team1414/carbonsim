# Load a practice field

Start with a [STEP or STL conversion](cad.md) or write a small JSON file by hand. Both use the
[same reader and compiler](../../shared/game/fieldPackage.ts). A field supplies contact geometry,
start positions and scoring measurements. The experiment supplies the robot, pieces and commands.

## First field

Save this as `output/practice.field.json`. It gives a robot an 8 m by 6 m carpet with a 440 mm
high steel block. Drop a 100 mm radius ball from `[4, 1, 0]`. Its centre passes down through the
mouth, then rests at about 540 mm above the carpet. The two measurements let you distinguish
entering the goal from staying there.

```json
{
  "version": 1,
  "name": "Drop station",
  "bounds": [0, 8, -3, 3],
  "fixtures": [
    {
      "id": "block",
      "at": [4, 0, 0],
      "parts": [
        {
          "at": [0, 0.22, 0],
          "shape": { "type": "box", "half": [0.25, 0.22, 0.5] },
          "surface": "steel"
        }
      ]
    }
  ],
  "spots": { "Approach": { "x": 1.5, "z": 0, "yaw": 0 } },
  "sensors": [
    {
      "id": "mouth",
      "type": "passage",
      "fixture": "block",
      "pieceRadius": 0.1,
      "gates": [{ "at": [0, 0.8, 0], "normal": [0, -1, 0], "radius": 0.25 }]
    }
  ],
  "regions": [
    {
      "id": "delivery",
      "volume": {
        "at": [4, 0.54, 0],
        "shape": { "type": "box", "half": [0.2, 0.15, 0.3] }
      },
      "dwell": 0.2,
      "clear": true,
      "accepts": ["ball"]
    }
  ]
}
```

Check the file in Bun from the repository root. The reader takes parsed JSON and returns fresh
data. The compiler checks start clearance and prepares the field for a [Trial](../../shared/trial/index.ts).
Both throw an error on failure. Finish both steps before replacing a working field.

```sh
bun -e 'import { readFieldPackage, compileFieldPackage } from "./shared/game/fieldPackage"
const pkg = readFieldPackage(await Bun.file("output/practice.field.json").json())
const place = compileFieldPackage(pkg)
console.log(place.name, place.spots, place.walls, place.physics.fixtures.map(f => f.id))'
bun test tests/fieldPackage.test.ts
```

The [test](../../tests/fieldPackage.test.ts) runs the drop while driving Swift into the block.
Its 417 mm half-width puts the chassis centre at X = 3.333 m on contact. The test checks the
fixture under the ball, both scoring events and the replay after a JSON round trip.

## Geometry and contacts

Use metres throughout. X and Z lie on the carpet, Y is up and the carpet top is Y = 0.
Positive yaw in radians turns +X toward +Z. A `rotation` is a unit quaternion in `[x, y, z, w]`
order. In TypeScript, `turn([0, 1, 0], -yaw)` produces that heading.

| Key | Meaning |
| --- | --- |
| `version`, `name` | Required integer `1` and a nonblank field name |
| `bounds` | Required inside faces `[minX, maxX, minZ, maxZ]`. Both spans must be at least 1 m, within ±40 m. These constrain driving. Add physical rail fixtures to contain loose pieces. |
| `fixtures` | Required list, empty for bare carpet. Each fixture has a unique `id`, one or more `parts`, optional world `at` and `rotation`, and optional `moving`. |
| `mesh` | Optional display triangles from CAD. All physical contacts use the solids in `fixtures` and `terrain`. |
| `spots` | Optional map from names to `{x, z, yaw}`. The first pose is the default. |
| `walls` | Optional replacement for inferred chassis barriers. The outer bounds always apply. |
| `terrain` | Optional [ramp and deck panels](terrain.md). These supply both wheel heights and physical fixtures. Use unique IDs across panels and fixtures. Remove corresponding CAD stock first. |
| `joints` | Optional [slides and hinges](moving-fields.md) whose IDs match fixtures marked `moving: true`. The authored pose is coordinate zero. |
| `regions`, `sensors` | Optional scoring definitions. Give each measurement a distinct ID across both lists. |

Every part has a `shape`. Its optional `at` and `rotation` are relative to the fixture.
Omitting either transform gives zero translation or identity rotation. Set `surface` to a
[material ID](../../shared/materials/index.ts), such as `aluminum`, `steel`, `polycarbonate` or
`plywood`. An omitted surface leaves the piece's reference coefficients unchanged. Set
`pin: true` on stock that should engage a hollow piece's inner wall.

| Shape type | Additional keys |
| --- | --- |
| `box` | `half: [hx, hy, hz]`, optional corner radius `round` included within those extents |
| `ball` | `radius` |
| `cylinder`, `capsule` | `radius`, `halfHeight` along local Y. A capsule adds hemispheres beyond this length. |
| `taper` | `bottom` and `top` radii, `halfHeight` along local Y |
| `torus` | `radius` to the tube centre, smaller `tube` radius, local Y through the hole |
| `hull` | `points` with 4–64 local XYZ triples spanning a volume. Split concave openings into separate solids. |

The compiler adds a 100 mm thick carpet under the rectangle unless a fixed convex solid covers
all four corners at Y = 0 within 1 mm. A patch of carpet on one platform leaves the rest of the
field needing a floor. Exclude tiled or overlapping CAD floor sheets to avoid duplicate contacts.

## Check what a robot can drive through

With `walls` omitted, each fixed solid gets a conservative rectangular footprint if it overlaps
the 63.5–190.5 mm bumper height band by at least 20 mm and spans at least 50 mm along one
footprint axis or 127 mm vertically. The height check keeps narrow posts and each panel of
a vertical STEP tube. Angled boxes and convex hulls keep their orientation. Separate posts leave
their gap open. Sills, small fittings, overhead rails, moving fixtures and terrain panels can
still contact pieces or mechanisms even when they contribute no fixed drive wall.

The projection uses the full footprint of qualifying stock. A sloping side or an overhang
can make the inferred rectangle too large. Check tight passages with an actual drive.
To replace the inferred barriers, add a `walls` object like the following. Use unpadded
physical dimensions. All three lists are optional. An empty object keeps only the outer bounds.

```json
{
  "obstacles": [[3.75, 4.25, -0.5, 0.5]],
  "segments": [[0, -2, 1, -3]],
  "oriented": [{ "x": 6, "z": 1, "yaw": 0.5, "half": 0.1, "halfLength": 0.75 }]
}
```

Each obstacle uses the bounds order. Segments use `[x1, z1, x2, z2]` and block both ways.
An oriented rectangle extends by `half` along local Z and `halfLength` along local X, defaulting
to a square. These walls affect bumpers only.

Every supplied spot must fit a 1 m square bumper at its specified heading. Without spots,
the compiler searches a 25 by 25 grid in four headings and tries the drive solver's nearest
wall faces if the grid misses a narrow lane. It prefers a 2 m square with 1.5 m free ahead and
checks stock up to 1.2 m high, including moving fixtures in their initial pose. On tight fields
it can fall back to a stationary 1 m square checked against the drive walls. For a specific
approach, specify a measured pose. Verify the actual robot's stowed mechanisms
and the initial game piece at every start.

## Score and record

- A `region` checks a resting piece's centre of mass against a world-space solid in
  `volume`. Optional `accepts` selects piece kinds, `dwell` sets seconds at rest, `clear`
  requires separation from robots and `upright` sets the minimum vertical component of
  the piece axis, from −1 to 1.
- A [sensor](sensors.md) measures directed passage through one or more gates or occupancy
  of a volume. A `fixture` reference makes the coordinates local to that fixture.
  Trial reports both types of measurement as `scored` events. Choose which count for
  points and when a game piece can score again in the game's referee.
- After `await loadPhysics()`, pass the compiled object as `place` to
  `new Trial({ place, robot, pieces }, start, run)`. For a recording save `place.package`
  alongside the robot, pieces, start and command log. Reopen with the same reader and
  compiler. The package excludes generated carpet, inferred walls and runtime callbacks.

## Mesh and import limits

Mesh `positions` are flat world XYZ triples at the authored pose. `indices` are zero-based
vertex indices in triangle order. Each `groups` entry supplies `start`, `count` and a material
`surface`. Start and count are in indices. Groups must cover the whole index buffer in order,
once, with positive counts divisible by three. Each group needs at least one triangle
with nonzero area at display precision. Use `fixture` on every group belonging to
a moving body. Each joint needs a named group when a mesh is present. Tag all its triangles,
including any separate materials. Check the resulting linkage through its full travel.
The reader can verify the IDs and ranges. Only the CAD author knows which triangles should move.

The reader rejects unsupported keys, unknown materials, nonfinite values, invalid transforms
and malformed geometry. Limit a package to 4,096 fixtures with 8,192 total parts, one million
vertices, one million triangles, 4,096 mesh groups, 200 starts, 4,096 entries per wall list,
128 regions and 256 each of panels, sensors and joints. Fixture and mesh coordinates must
fit within ±100 m. Use the [CAD filters](cad.md) before importing a full assembly.
Measure clearances and [calibrate contact](calibration.md) before drawing conclusions about hardware.
