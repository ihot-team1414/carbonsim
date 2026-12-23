# Add a robot from its CAD

One data file and one command turn a STEP assembly into a jointed robot. The packer, the mesh loader and the renderer know nothing about a season or a piece. This guide uses [team2910.ts](../../src/2023/robots/team2910.ts), Jack in the Bot's Phantom.

You need the `.venv` from the [README](../../README.md#rebuild-meshes), Bun, and Chrome for the previews. Keep STEP files in `cad/`, which git ignores. Check the team's terms before you publish a mesh made from its CAD, and credit the team in [NOTICES.txt](../../public/NOTICES.txt).

## Write the file

Put it in `src/<year>/robots/` and add one line for it to the `index.ts` there. It exports two objects.

**[RobotSpec](../../shared/robot/index.ts)** is the robot the game uses, in metres with +X forward, +Y up and +Z to the right.

- **Joints.** Every joint at zero is the pose in the CAD file. An `origin` is the pivot's position relative to its parent, with no rotation. Phantom has an arm pivot, two sliding stages where the second `follows` the first, and a wrist.
- **Rollers.** Give each shaft its real centre, radius, tread width and wheel spacing. An unfamiliar piece is held or dropped by these numbers alone. `inward` is the sign of the turn about `axis` that pulls a piece in.
- **Colliders.** Boxes around tubes, plates and bumpers. Leave the mouth of the intake open.
- **Pockets.** The preferred seat for each piece the robot was designed around.

**[CadSource](../../shared/robot/cad.ts)** tells the packer how to read the file. It never reaches the browser.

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

Sort the parts first. This takes seconds once the STEP file has been read:

```sh
.venv/bin/python tools/robots/pack.py --check src/2023/robots/team2910.ts
```

- `Dropped as loose` lists parts that touch nothing in the CAD pose. The packer leaves these out.
- `Comes away` lists parts that some pose leaves in mid-air, with the link they are on and where they are. Correct the `links` rule.

Then pack:

```sh
.venv/bin/python tools/robots/pack.py src/2023/robots/team2910.ts
```

The first run reads the STEP file, which takes a few minutes, and keeps the result in `cad/cache`. Later runs take about a minute. The packer prints the origin it found, parts it could not place, the surface error in millimetres and the file size. Pack again after you change a joint origin or add poses, because it only keeps surfaces that can be seen in the named poses.

## Measure and pose it

Print collider boxes from the CAD, ready to paste:

```sh
.venv/bin/python tools/robots/boxes.py src/2023/robots/team2910.ts "arm:Fixed Stage" "wrist+:Wrist.*Motor"
```

Find joint values that reach every target on the field:

```sh
bun tools/robots/poses.ts src/2023/robots/team2910.ts
```

The pose finder gets its targets from `reach.ts` beside the robots. For a new game, write that file with the same exports as [the 2023 one](../../src/2023/robots/reach.ts). The rest of the workflow needs no change. `rear` marks poses that work over the back bumper. `standoff` moves the chassis for a robot with no wrist to make up the difference.

## Check it

1. `bun tools/robots/config.ts <file>` prints any problem that `checkRobot` finds.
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
