# Check a mechanism against the field

Use the [clearance checker](../../tools/kickoff/clearance.ts) to find the closest approach during a motion, including when both endpoints fit. It runs the joint motors without contact response so you can measure the overlap that a physical stop would prevent. Use the [robot check](../architecture/new-robot.md) separately to see where the simulated motors stall.

## Reproduce a collision and two ways around it

Run from the repository root. This example exports [Team 2930's Rober](../../src/2023/robots/team2930.ts) and adds an 80 × 80 × 200 mm rail centred at X = 0.90 m, Y = 0.80 m, Z = 0.

```sh
mkdir -p output
bun tools/robots/config.ts src/2023/robots/team2930.ts > output/rober.json
bun tools/kickoff/clearance.ts output/rober.json --poses stow,high:cone \
  --box rail,.9,.8,0,.04,.04,.1
```

The check exits 1. Both poses leave more than 400 mm of space. About 0.331 s into the move, the `drop` link overlaps the rail by about 55 mm. The gripper also clips it. With a 12 mm target gap, the worst sample needs about 67 mm more separation.

Add a possible waypoint and reduce the sampling distance to 1 mm.

```sh
bun tools/kickoff/clearance.ts output/rober.json --poses stow,high:cone,shelf:cone \
  --box rail,.9,.8,0,.04,.04,.1 --spacing .001
```

**Stop at `shelf:cone` before moving to `high:cone`.** The two legs leave about 29 mm and 127 mm of space. The original direct move still fails, so the exit code stays 1. If the task allows changing the approach, shift the chassis 300 mm toward +Z instead. The direct move now clears by 29 mm and the check exits 0.

```sh
bun tools/kickoff/clearance.ts output/rober.json --poses stow,high:cone \
  --box rail,.9,.8,0,.04,.04,.1 --at 0,.3,0 --spacing .001
```

These results concern the rail alone. Check the full field separately. For example, the simplified rotated base braces in this Rober description extend about 80 mm below the carpet at zero chassis height. Inspect those collision shapes against the drawing before changing hardware.

## Check a new design

Pass a [generated robot](robot.md), raw RobotSpec JSON, an export from `tools/robots/config.ts`, or a trusted local TypeScript module. JSON drawing transforms and mesh references are ignored. The following command uses the [CAD guide's field export](cad.md) and the robot guide's `first.json`.

```sh
bun tools/kickoff/clearance.ts first.json --field output/practice.field.json \
  --poses stow,floor,carry,high --at 2,3,0 --margin .02 --json
```

| Setting | What the checker uses |
| --- | --- |
| `--poses a,b,c` | Start at `a`. Test each pose at rest and try direct strokes to the others. For blocked targets, search through reachable poses in order of fewest stops. Omit the option for all poses starting with `stow` when present. To test the return trip, start at the other end. |
| `--field file.json` | Physical fixtures from the compiled field package, including carpet and terrain plates. The [terrain solver](terrain.md) sets chassis height, pitch and roll at the selected location. Moving fixtures stay at their initial transforms. Drawing meshes, drive walls and scoring regions alone have no contact surfaces here. |
| `--at X,Z,YAW` or `--spot NAME` | Fixed chassis location in metres and heading in radians. Positive yaw turns +X toward +Z. The default is the first compiled spot with a field and the origin otherwise. For negative X use `--at=-1,0,0`. |
| `--box ID,X,Y,Z,HX,HY,HZ` | An extra physical box with centre and **half sizes** in metres. Repeat for more boxes. Without a field the only fixtures are these boxes. |
| `--pair link,other` | Add a self-collision group to the pairs in `spec.selfCollisions`. For example, `--pair drop,base` compares all solids on those two Rober links. Repeat to test other pairs. Leave out parts designed to overlap at a joint. |
| `--margin M` | Required air gap in metres. The default is 0.012. Contact at zero gap counts as a collision even with a zero target. |
| `--spacing M` | Target travel between geometric probes. Default 0.005 m. Smaller values increase sampling without changing the motion. |

Supply at least one fixture or link pair. A missing link or an empty link in a requested pair is an input error. Review `emptyLinks` for frames that carry other parts but lack geometry of their own. The exit codes are **0** for clear, **1** for contact or a gap below target, and **2** for an invalid or incomplete check.

## Read the measurements

In JSON, `closest.distance` is signed surface separation in metres. Negative means overlap. `closest.margin` subtracts the requested gap. A positive distance with a negative margin is `tight`. Each pose and move has its own closest sample and `issues` with the worst violation per link and obstacle. Part indices start at zero.

- `seconds` counts from the beginning of the reported stroke. `joints` lists driven coordinates in spec order. The link solver applies followers, mount rotations and parent transforms.
- `at` is a point on the obstacle. `normal` points out of that obstacle. On a violation, `adjustment` gives a local separation vector for the first link in field X/Y/Z metres. Recheck the whole stroke after moving a mount or changing a stop. That vector alone cannot verify a redesign.
- `colliding` names poses that touch or overlap at rest. `disconnected` lists every pose with no clear route from the selected start, including a blocked start. The search covers only the selected poses. Each nonempty `route` lists the stops actually checked.

## Check recorded or custom motion

The [library](../../shared/robot/clearance.ts) accepts timed samples from a planner or recording. Pass the independent joint positions in metres and radians, in time order. The example uses the same CAD robot and one illustrative interval. Feed every available sample to preserve corners and intermediate states.

```ts
import { checkClearance, sweepClearance } from './shared/robot/clearance'
import { team2930 as robot } from './src/2023/robots/team2930'

const fixtures = [{
  id: 'rail',
  at: [0.9, 0.8, 0],
  parts: [{ shape: { type: 'box', half: [0.04, 0.04, 0.1] } }],
}] as const
const options = { fixtures, spacing: 0.001 }
const report = await checkClearance(robot, { ...options, poses: ['stow', 'high:cone', 'shelf:cone'] })
const interval = await sweepClearance(robot, [
  { seconds: 2.10, joints: [0.38, 0.19, -0.47] },
  { seconds: 2.12, joints: [0.41, 0.21, -0.50] },
], options)
console.log(report.poses.map(p => p.route), interval.closest)
```

The library's `pairs` option replaces the default pairs. Its `chassis` option also accepts height `y`, pitch and roll. A chassis remains fixed throughout a sweep.

## Limits to account for

- Named moves use the shared motor trace at 120 Hz with synchronized arrival, starting and ending at rest. The checker subdivides each pair of consecutive samples in joint space using the mechanism's travel estimate, then solves the links again. It allows for both links moving in a self check. Sparse recordings, blended corners and thin obstacles can hide contact between samples. Reduce spacing and repeat. A capped motor trace or more than 100,000 samples in one sweep stops the check.
- Geometry includes colliders, shell, the fallback bumper when no base collider exists, and each wheel at its unloaded radius and width. Spaces between treads stay open. Add collision geometry for shafts, fasteners, cables or other protrusions that matter. The game's contact model can allow tread compression and span a row of wheels with a single core.
- Rapier uses single precision and approximates rings and tapers. If a near-tangent query gives no distance, the checker probes nearby positions and subtracts the displacement from the best result. `estimates` counts these queries. `probeShift` marks a reported estimate with its displacement of 0.1 or 1 mm. Treat marginal results as needing inspection. A query that still fails stops the check.
- This measures the supplied geometry. Allow for fabrication tolerances, bearing play, sag, carried pieces, chassis motion and sensor error. Verify close calls against CAD, a slow physical test and the [bench](../architecture/bench.md).

Run `bun test tests/clearance.test.ts` for analytic sweeps, wheel spacing, detours, field imports and the CAD example.
