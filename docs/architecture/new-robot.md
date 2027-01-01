# Add a robot from its CAD

A [RobotSpec](../../shared/robot/index.ts) describes how a robot moves and what it can touch. Bun can run it on an empty carpet before you have a mesh or a game. If you have a STEP assembly, you can also pack a model that moves with the same joints.

For a complete example with geometry, roller commands, positive and negative placement tests, see [Atoll on the reef stand](../2025/atoll.md).

## Try a robot

Run these commands from the repository root after `bun install --frozen-lockfile`. [Atoll](../../src/2025/robots/atoll.ts) converts Team 1414’s 2025 engineering measurements into a simulator description.

```sh
bun tools/robots/check.ts src/2025/robots/atoll.ts
bun tools/robots/config.ts src/2025/robots/atoll.ts > robot.json
bun tools/robots/check.ts --json robot.json
```

Choose `robot.json` on the [bench](bench.md#bring-a-robot). Add `public/robots/atoll.bin` in the same file picker to see the model. With just the JSON you can still drive the collision shapes and test a pickup.

Both commands accept local files. Use **JSON for designs from other people**. A raw robot description and a previous export with a `spec` field both go through [readRobotSpec](../../shared/robot/validate.ts). It discards mesh paths, CAD instructions and supplied transforms. The exporter computes the frames again. The tools reject URL inputs. Only give them TypeScript you trust, since Bun executes the module and its imports.

### Read the check

Each named pose and each end of a driven joint’s travel gets its own move from `stow` at 120 Hz. When `stow` is missing the reader uses the first pose, or zero clamped to each joint’s limits. The checker compares the simulated links with the CAD transforms at the attained joint positions, including followers. Reach is the actual pocket centre in robot coordinates `[forward, up, right]` in metres. With no pockets it shows shaft centres, then joint origins if there are no shafts.

- **PASS** means the sampled moves and unloaded mechanisms passed. The checker runs each shaft alone, then checks tread speeds in shaft order for each program. Positive pulls in, negative ejects and zero brakes. The drive readings are speeds after one second from rest on each axis. A moving checkpoint has to reproduce the next 60 physics steps, including drive velocities.
- **REVIEW** lists a contact stop, a straight path with limited clearance or a declared collision pair with missing geometry. Compare `actual` with `goal` in driven joint order. A guard may be doing its job. The straight-line clearance check and the motor-driven path can disagree.
- **FAIL** means the input was rejected, a simulation check failed or a move ran out of its 10 simulated seconds without a recent contact. Read the named field or joint in `faults`. Check the speed and acceleration units on a slow move.

`--json` writes one report to standard output. A failure exits with code 1 and `ok: false`. Pass and review both exit with code 0. Check `status` or `stops` if a particular route must be clear.

For a blocked travel limit, the checker tries the closest clear named pose that changes another joint, then the endpoints of other joints. It reports `via` only after both moves finish without contact. From stow, go to `via.goal` and hold the other joints there while testing the limit. For example, Atoll’s arm meets the intake if you lower the carriage all the way from stow. Move to `start` first and the carriage can reach its lower limit.

Only pairs in `selfCollisions` can stop each other. The checker also includes the carpet. It leaves out pieces, scoring targets, opponents and other field obstacles. Verify a real pickup and release on the bench. Use the CAD checks below for missing parts, mesh alignment and visibility.

## Write the file

Export one `RobotSpec` from a trusted local TypeScript file, by name or as the default. Use `src/<year>/robots/` for a season design and register it in that season’s lineup if needed. A robot for the bench needs no registration. [Phantom](../../src/2023/robots/team2910.ts) shows how to include the optional CAD instructions.

**[RobotSpec](../../shared/robot/index.ts)** is the robot the game uses, in metres with +X forward, +Y up and +Z to the right.

- **Joints.** Every joint at zero is the pose in the CAD file. An `origin` is the pivot's position relative to its parent, with no rotation. Phantom has an arm pivot, two sliding stages where the second `follows` the first, and a wrist.
- **Rollers.** Give each shaft its real centre, radius, tread width and wheel spacing. An unfamiliar piece is held or dropped by these numbers alone. `inward` is the sign of the turn about `axis` that pulls a piece in.
- **Colliders.** Boxes around tubes, plates and bumpers. Leave the mouth of the intake open.
- **Pockets.** The preferred seat for each piece the robot was designed around.
- **Masses and motors.** Put weighed or CAD masses in `balance` and real gear ratios in `motors`. What you leave out is [estimated](../kickoff/tipping.md#describe-the-hardware). They decide how fast the arm moves, when the robot tips and whether it can climb.
- **Drive.** Set `drivetrain.hardware` and `drivetrain.limits` for this chassis. Wheelbase and trackwidth are half spacings. Set `halfLength` along X and `half` along Z for a rectangular bumper.
- **Stops.** List only the pairs of links that can collide in `selfCollisions`. Give each link a collider, shell or roller. A bare base gets a bumper automatically.
- **Climbing.** List the links that can carry the robot from a bar in `hooks`. Model the hook as boxes: a bearing face over the pipe and a toe that reaches past its middle. See [how a climb works](../kickoff/tipping.md#climb).
- **Materials.** Use `surface: 'acetal'` on a sliding guide or `surface: 'steel'` on an exposed shaft in `colliders`. Each part can use a different [stock](materials.md) even on the same link. Untagged parts use the world's robot defaults. Use `wheelMaterial` for driven tread. Shells stop mechanisms and let pieces through. Packed CAD keeps its own finishes.

**[CadSource](../../shared/robot/cad.ts)** tells the STEP packer how to read the assembly. Include it alongside the robot and set `mesh` on the robot when using `pack.py`. The bench ignores CAD instructions.

```ts
export const cad: CadSource = {
  file: 'cad/2023-public/2910.step',
  front: '-z', // which way the CAD points
  up: '+y',
  bumpers: 'Bumper Master Part', // centres the robot
  treads: 'SDS MK4i', // its lowest point rests on the floor
  links: [
    ['^Wrist', 'wrist'], // the first match wins, the rest is the chassis
    ['Second Stage', 'second stage'],
    ['First Stage', 'first stage'],
    ['^Arm Assembly', 'arm'],
  ],
}
```

`drop`, `inner` and `finishes` are optional. If the team released the same assembly in two poses, set `moved` instead of `links` and each part joins the link that moves the way it did. [2930](../../src/2023/robots/team2930.ts) does this. `solids` splits one exported part into its separate bodies, so that a rule can name just one of them. [125](../../src/2023/robots/team125.ts) uses it to drop a second bumper drawn inside the frame.

## Pack it

For STEP packing, use the `.venv` from the [README](../../README.md#rebuild-meshes). Chrome is needed for previews. Keep STEP files in `cad/`, which git ignores. Check the team’s terms before publishing a mesh and credit the team in [NOTICES.txt](../../public/NOTICES.txt).

Sort the parts first. This takes seconds once the STEP file has been read.

```sh
.venv/bin/python tools/robots/pack.py --check src/2023/robots/team2910.ts
```

- `Dropped as loose` lists parts that touch nothing in the CAD pose. The packer leaves these out.
- `Comes away` lists parts that some pose leaves in mid-air, with the link they are on and where they are. Correct the `links` rule.

Then generate the mesh.

```sh
.venv/bin/python tools/robots/pack.py src/2023/robots/team2910.ts
```

The first run reads the STEP file, which takes a few minutes, and keeps the result in `cad/cache`. The cache checks the resolved path and STEP file contents. Changing branches, replacing a file without changing its timestamp or exporting several files called `robot.step` will not reuse a different revision. Later runs take about a minute. The packer prints the origin it found, parts it could not place, the surface error in millimetres and the file size. Pack again after you change a joint origin or add poses, because it only keeps surfaces that can be seen in the named poses.

## Measure and pose it

Print collider boxes from the CAD, ready to paste.

```sh
.venv/bin/python tools/robots/boxes.py src/2023/robots/team2910.ts "arm:Fixed Stage" "wrist+:Wrist.*Motor"
```

Find joint values that reach every target on the field.

```sh
bun tools/robots/poses.ts src/2023/robots/team2910.ts
```

The pose finder gets its targets from `reach.ts` beside the robots. For a new game, write that file with the same exports as [the 2023 one](../../src/2023/robots/reach.ts). The rest of the workflow needs no change. `rear` marks poses that work over the back bumper. `standoff` moves the chassis for a robot with no wrist to make up the difference.

## Check a packed 2023 robot

1. Run `bun tools/robots/check.ts src/2023/robots/team2910.ts` and review any stops. Export the description with `bun tools/robots/config.ts src/2023/robots/team2910.ts > robot.json`.
2. [Load it on the bench](bench.md#bring-a-robot) and drive it at the pieces it should collect. A pose can look right and still push a piece away.
3. `bun test tests/robots.test.ts` checks every pose against the field, the mesh against the joints, and the size limits of 1 MB and 60,000 triangles.
4. `node tools/robots/preview.mjs 2910` photographs each pose on the 2023 field into `output/npc`. Compare them with the team's own renders. Look for parts that point the wrong way when the arm moves.
5. `node tools/render-benchmark.mjs` after a build, against the numbers from before.
6. `bun tools/robots/shells.ts` boxes in whatever the mesh shows outside the colliders, so that the arm [stops where it seems to touch](physics.md#arms-are-solid). Pieces ignore these boxes. Run it again after a change to a mesh or a collider.
7. `bun tools/robots/practice.ts <team> all`, then `--write`, so that it can really [collect and place](physics.md#teach-a-robot-a-job). A pose that reaches is not enough.

## Mistakes that cost us time

- **A pivot measured from the wrong part.** Fit a circle to the bearing or the gear teeth. The middle of a plate is not its pivot.
- **The same part at two joints.** Bearing blocks and gussets often share one name. Add a sphere to the rule, as [6036](../../src/2023/robots/team6036.ts) does. `--check` finds these.
- **More than one robot in the file.** Releases contain spare claws, older arms, drawing templates and loose game pieces. [125](../../src/2023/robots/team125.ts) has all four. List the top-level names before you write any rules.
- **Wheels that do not all touch the floor.** 971's middle wheels are lower than the outer ones. Match the whole drivetrain in `treads`.
- **A cascade that is part way up in the CAD.** Give the follower an `offset`. The CAD pose stays the zero of both joints.
- **Assuming the intake side is the scoring side.** 2910 and 6036 collect at the front and score behind.
- **Guessing how a piece sits.** Check the gap between the wheels against the piece. On 971, 1727 and 6036 that showed a different grip from the one we first assumed.
- **Rounded axes.** `checkRobot` wants unit vectors to six decimals.
