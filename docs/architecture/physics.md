# One physics engine for every game

[shared/physics/rigid](../../shared/physics/rigid/index.ts) simulates every loose, held and scored piece of a match in one world. A piece is one body from the moment it enters until it leaves, or one chain of bodies if it bends. Nothing teleports it, tweens it or steers it. Pieces, robots and fields are separate data, so any piece works with any robot on any field, including pairs nobody planned for.

Status: the engine and the [2023 data](../../src/2023/pieces/index.ts) exist and are tested. All of Carbon runs on them: [multiplayer](app.md#one-world-per-match), [Auto and solo](simulation.md#one-world-under-every-delivery). Encore keeps its own Note solver. The [bench](bench.md) runs every robot, piece and field on it.

## Layers

| Layer | Owns | Must not contain |
| --- | --- | --- |
| `shared/physics/rigid` | Bodies, shapes, materials, contacts, compliant wheels, grips, regions, recording, copies | Any season name, piece name, field dimension or point value |
| `shared/robot` | [Robot description](../../shared/robot/index.ts), link poses, joint limits | Season rules |
| `src/<year>/pieces` | Piece shapes and masses, field colliders, feeders, scoring regions | Its own integrator or contact solver |
| `src/<year>/robots` | One `RobotSpec` per robot | Code. These are data |
| `src/<year>` game | Rules, points, strategy, seats | Piece motion |

If the engine needs an `if` for a cone, the primitive is wrong. [Two invented games](../../tests/rigid/otherGames.ts) and a [2024 Note](../../src/2024/pieces/index.ts) keep that honest.

## Use it

The [library guide](../../shared/README.md#add-a-game-piece-and-a-robot) has a complete example. In a game:

```ts
await loadPhysics() // once, before anything else
const world = new RigidWorld(chargedUp) // or { ...field, pieces: { ...these, ...those } }
const cone = world.add('cone', { position: [x, 0, z] })
const robot = world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'stow')

// Every tick, after the drive solver has moved the chassis:
robot.drive({ x, z, yaw, y, pitch, roll }) // pose at the end of this tick
robot.aim('floor cone') // or robot.follow(joints) if you plan the arm yourself
robot.intake() // eject(output), spin({ roller: share }), stop()
world.advance(seconds) // whole 120 Hz steps, remainder carried over

robot.held // pieces in the hand
robot.grasp(cone) // what it would hold if its wheels stopped now, before friction sets
world.contacts(cone) // every point where the piece meets a surface, with depth and force
world.settled(nodeRegion('blue', 5)) // pieces at rest in a scoring region
world.knocks // what was hit, how hard, for sound and rumble
robot.clashes // what its arm ran into
robot.shove // how far that held the chassis back. Give it to the drive solver
robot.canSwing('stow') // whether the arm could get there without touching the field
world.free() // WebAssembly memory is not garbage collected
```

- **Commands only.** A robot can move its chassis, joints and wheels. Whether it then has the piece is up to contact. Driver assistance may change those commands and nothing else.
- **Chassis.** [DriveWorld](../../shared/physics/world.ts) still moves robots. `drive` takes its result. `y`, `pitch` and `roll` are what `terrainPose` returns, with `height` renamed to `y`.
- **Feeders.** `feed(id)` brings a piece. A gated one waits for `open(id)`. A human player's hand is `present(id, pose)`, which moves the waiting piece, and `take(id, piece)`, which picks a loose one up again.
- **Straight strokes.** `aim(pose, true)` makes every joint arrive together, so the hand runs along one path. A third argument slows the whole move for a hand that would lose its piece at full speed.
- **Arms are solid.** See [below](#arms-are-solid). After every advance, pass `robot.shove` to [`brace`](../../shared/physics/drive.ts), or the drive solver and the world disagree about where the robot is.
- **Changing robots.** `swapRobot(slot, spec, pose)` puts another design in a slot. Whatever the old one held is let go where it is.
- **Moving fixtures.** `move(id, pose)`. Charge stations take their poses from `stationPoses(alliance, tilt)`.
- **Looking ahead.** `world.fork()` gives an independent copy, and `save()` gives plain data for a worker. Free the copy too.
- **Replays and the Auto slider.** `Track.record(world)` after each tick, then `track.sample(time)`. `track.cut(time)` drops the rest so you can record a different ending.
- **Network.** A piece that bends also has a `bend`, three numbers for each solid. `packBend` turns a Note's into 96 bytes. A piece's `position` and `rotation` arrays are replaced when it moves and kept when it sleeps, so `===` says whether to send it again. IDs never change.
- **Repeatability.** Equal commands give equal bits in Bun, Node and Chrome. Compute commands with the exported `sin`, `cos` and `turn`, because the built-in ones differ between engines. `world.hash()` compares two runs.

## How a piece is picked up

A rigid roller touches a rigid piece along a line and shoves it away, whichever way it turns. Real wheels and pieces both give. [wheels.ts](../../shared/physics/rigid/wheels.ts) therefore gives each wheel a soft patch:

1. The overlap between the wheel and the piece is a dent. The wheel's rim and the piece's skin act as two springs in series, and resistance doubles by the skin's `firm` depth.
2. The tread drags the surface toward its own speed, up to friction times that force.
3. The shaft's motor supplies the drag and stalls at `pull`. A stopped shaft holds back a quarter of that.
4. All wheels are solved together with the surfaces the piece is touching, then applied as forces.

**Holding comes from contact.** Once a piece has stopped moving in the hand, the engine takes the field away in a short side calculation and asks whether the stopped wheels and this robot's own surfaces would keep it. If they would, friction sets, and the piece is held exactly where it is. The grip can stand as much force and twist as the friction there can. A harder hit pulls the piece out. If the shape cannot trap the piece, it slips, jams or falls, and that is the right answer.

**Pockets are tuning.** They give a preferred seat where the wheels stop early, a measured hold force, or a pose for planning. A robot with no pockets still picks up whatever fits. The same goes for `Roller.strokes`: these are named wheel programs, and one named after a piece is picked on contact. Without them every shaft runs at full output.

## Arms are solid

A link that meets the field or another robot stops there. [clash.ts](../../shared/physics/rigid/clash.ts) works this out after the joints and the chassis have moved and before a piece sees where they went.

- **Who gives way.** Each contact undoes the motion that caused it. If the arm was swinging, its joints stall. If the chassis was driving, it is held back. Everything slides along the surface otherwise.
- **What is checked.** The boxes and wheels of the `RobotSpec`, against every fixture and every other robot. Its `shell` holds [boxes made from the mesh](new-robot.md#check-it) for everything else that shows on screen. Pieces are left to Rapier. What gets in low down between a robot's own bumpers, such as a ramp, is left to the drive solver.
- **Cost.** One box around each link is compared with the field first. Nothing else runs until something is close.
- **Accuracy.** Surfaces overlap by half a millimetre at rest. A wheel's tread gives 4 mm more.

Stopping is the last resort. [`Arm`](../../src/2023/pieces/arm.ts) looks before it swings. It takes the straight way if `canSwing` says so, goes round by a pose the robot knows, or waits for the chassis to make room. Match hands and [practice](#teach-a-robot-a-job) share it. Auto plans around the same obstacles ahead of time.

This matters for training as well. Before arms were solid, practice had found that the quickest way off a high cone was straight down through the post.

## Compression

Every contact gives, including hand plates, rods, shelf lips, bumpers and other pieces. Rapier's contacts are springs, and the engine adds the part that rises faster as a squeeze deepens. A cube fits into a gap narrower than itself, pushes back harder the further it goes, and does not shoot out when the gap opens.

`dents(pieceSpec, piecePose, robotSpec, links)` returns where a robot presses a piece, how deeply, and for a wheel how hard, in the piece's own frame. It needs poses and nothing else, so it works in a replay and adds nothing to a snapshot. `track.sample(time)` returns `links` in the right form. The solver works out its wheel patches with the same code. Import [dents.ts](../../shared/physics/rigid/dents.ts) directly in a viewer that has no need for the WebAssembly.

In [gamePiece.ts](../../src/2023/renderer/gamePiece.ts), the cone's `compress` takes a feed distance, which the front roller's dent gives:

```ts
insertion = 1 - (dent.at[1] + HAND - CONE_REACH) / FEED
```

The cube needs more. It now sits about 7 cm further into the hand than `grip(insertion)` assumes, so the upper front roller presses it as well. Push its vertices out of each dent instead. [A test](../../tests/rigid/wheels.test.ts) does this to both real meshes and lands within 12 mm of the solver.

## Pieces that bend

A Note folds and squashes on its way through a shooter. Give a `PieceSpec` some `bends` and its solids are joined by springs instead of moving as one. `softRing` and `softRod` make both from a size and a Young's modulus. Everything else works as before: wheels, grips, regions, feeders, `Track`, `save`, `fork`, `dents` and hashes. A piece without `bends` takes none of this code.

```ts
const hoop: PieceSpec = {
  ...softRing(0.15, 0.025, { young: 0.5e6 }), // metres to the middle of the bar, its radius, Pa
  mass: 0.2,
  inertia: [0.0023, 0.0045, 0.0023],
  material: { friction: 0.6, restitution: 0.2 },
  skin: { stiffness: 19600, firm: 0.018 }, // how it dents, as for any piece
}
```

- **Two solvers, one at a time.** In the air, on the carpet and asleep, each solid is a Rapier body on spherical joints. While a wheel, a set grip or a hard squeeze has hold of the piece, [chain.ts](../../shared/physics/rigid/chain.ts) moves it alone and Rapier only reports what it touches. Two solvers sharing a body of 15 g never agree, and the piece never comes to rest.
- **How it is solved.** Four small steps with five passes each. The springs that press on a solid count as part of its mass, so the passes only have to settle the joints and the friction. More steps or passes give the same Note.
- **Joints refuse to fold flat.** They get harder with the angle, without limit toward half a turn. A joint past that would tie a ring into a figure of eight for good.
- **Squeezed flat, it lets the robot through.** That is the rule for every piece, applied to each solid within the step.
- **Carried pieces are cheap.** A piece that keeps its shape in the hand for 0.15 s rides along without being solved. It bends again when something comes near, the hand jolts, or the grip changes.
- **Its shape travels as `bend`.** That is the turn of each solid against the piece's frame. Positions follow from the joints, to 0.01 mm at rest and a few centimetres in the step of a 14 m/s impact.
- **Drawing it.** `solidPoses(spec, state)` places each solid. `bindMesh(spec, points, normals)` returns a function that carries a mesh along smoothly. The [bench](../../src/bench/renderer/pieceView.ts) uses both, then presses in the `dents`. All three work on a sample of a `Track` or a message.

A bar across two posts sags within 25% of beam theory, and a hanging ring within 40%.

### The Note and Encore

[The Note](../../src/2024/pieces/index.ts) is 16 capsules. Its size and mass are from the [game manual](https://firstfrc.blob.core.windows.net/frc2024/Manual/Sections/2024GameManual-05ARENA.pdf). Nobody publishes its stiffness, so 0.5 MPa is an estimate between open polyurethane foam and [EVA foam of the same density](https://pmc.ncbi.nlm.nih.gov/articles/PMC10780418/). With [Encore](../../src/2024/robots/encore.ts)'s CAD, a Note of 0.2 to 1.2 MPa can be shot into the Speaker. One of 0.1 or 2 MPa cannot, and a rigid ring never reaches the shooter.

Encore drives over a Note, folds it up into the shooter, carries it off and shoots it, on contact alone. Over random errors in the pickup (±20 cm) and the final position (±3 cm):

| | |
| --- | --- |
| Picked up and kept, 0.6 to 4 m/s | 120 of 120 |
| Scored in the Speaker | 175 of 200. 7 jam, 17 miss and 1 is never picked up |
| Scored in the Amp | 160 of 200. 13 jam, 26 miss and 1 is dropped. The shooter ends up against the Amp, so stopping 3 cm out is already too far |
| From the trigger to the last flywheel | 0.18 s. Encore's own game uses 0.13 s |
| Exit speed, Speaker and Amp | 8.5 to 10.4 m/s, 2 m/s |

The jams are mostly Notes picked up more than 15 cm off centre, which sit askew in the channel.

## Carbon

The real robot holds both pieces, so its [contact constants](../../src/2023/pieces/carbon.ts) were calibrated against that and then frozen. Other pieces get the same wheels, which makes those results predictions.

These are success rates over 200 seeds with every pocket removed. Each seed has small errors in position, angle and timing.

| | Cone | Cube |
| --- | --- | --- |
| Pickup from carpet, ±8 cm sideways | 100% | 96% |
| Single-substation chute | 100% | |
| Double-substation shelf | 100% | 100% |
| Full acceleration, hard stops and spins | 100% | 100% |
| Arm from stow to high at full rate | 100% | 100% |
| Bumper hit, stopped from 1.5 m/s in 5 cm | 100% | 100% |
| Release on high, mid, low | 98, 99, 100% | 99.5% each |
| Severe hit, stopped from 5 m/s in 5 cm (100 seeds) | 45% keep it | 100% keep it |

- **Cube on carpet.** The misses are cubes that start too close to the bumper. The rollers land on the far edge and push it under the hand.
- **High cones.** The cone can stop in either of two places in the hand, 4 cm apart, and one setpoint has to serve both.
- **Cube release.** Running the wheels backwards is not enough. The hand is the same above and below, so a cube that sits deep or twisted would be pushed both ways and stay. The `cube out` program turns every wheel so as to push it out below.

| | Squeeze | Hold |
| --- | --- | --- |
| Cone | Front rollers leave 37 mm, and dent the taper by 43 to 52 mm a side. The rear pair leave 19 mm for a 46 mm tip. | 41 to 80 N, weight 6.4 N |
| Cube | 182 mm between front and rear rollers for a 242 mm cube, about 30 mm a side | 43 to 84 N, weight 0.7 N |

**A Note in Carbon's hand.** The wheels are the ones calibrated for cones and cubes.

| Offer | Result |
| --- | --- |
| Lying flat, any named pose but `fallen cone` | Carbon drives over it without touching it. The chassis clears it by 11 mm |
| Lying flat, hand level and up to 11 cm high, wheels off | Pushed along by the hand |
| Lying flat, hand level and 7 to 8 cm high, wheels at 25 to 100% | Folds in between the rollers. Held in 42 of 44 tries up to 15 cm off centre, with 58 to 97 N |
| The same at 15% | Pushed along |
| Leaning on a wall, wheels at 15 to 50% | The top edge is pinched and lifted, usually with 70 to 80 N, if the hand comes down 3 to 6 cm short of it |
| Leaning on a wall, wheels at 100% | Pulled straight through, bar a lucky few |
| From straight above | Not picked up, bar a lucky few. The 47 cm rollers do not fit inside a 25 cm hole |

A rigid ring gave another answer for the flat Note: pushed along at almost every height.

## Teach a robot a job

A pose that reaches a piece is not yet a pickup. The hand has to arrive at the right height, at a speed the wheels can follow, with the arm coming down at the right moment. [technique.ts](../../src/2023/pieces/technique.ts) holds those numbers for each robot, job and piece: where the chassis stops, how far it pushes on, the hover and contact poses, the closing speed, and how fast the arm may carry the piece. They only become commands, and contact decides the rest.

[practice.ts](../../tools/robots/practice.ts) finds them the way a drive team does. It tries hundreds of ways on the real engine, works on the best few, and judges them on 40 runs it has not seen.

```sh
bun tools/robots/practice.ts 2910 ground:cone,high:cone # or all
bun tools/robots/practice.ts --write                    # into src/2023/pieces/drills.ts and tests/rigid/holds.json
```

- **What counts.** The arm may not scrape along the field, and the bumper may not shove or run over what the hand is reaching for. The hand has to take the piece by itself, keep it while the arm folds and the chassis swings away, and hold it square and at the same depth every time. A jammed piece that comes free when the arm lifts does not count. A placement has to work with the arm raised before the run in, and with the arm still coming up on the way.
- **Seats.** The CAD shows where a piece fits, not how far the wheels must squeeze it. The first job of a kind also learns the seat, from where real pickups leave the piece. Placing then starts from where the robot's own pickups left the piece, kept in [holds.json](../../tests/rigid/holds.json), so practise the pickups first.
- **Not good enough.** A robot does not try a job in a match below half its practice runs. `technique()` returns undefined for it.
- **Carbon plays like the real one.** Its poses at the walls and over the carpet start from the setpoints in [the team's own code](https://github.com/ihot-team1414/FRC1414-2023-Code) and were tuned by hand from there. Practice leaves them alone.
- **Up against the wall.** A `snug` drill puts the hand in place first and then drives until the bumper stops at the wall. Nobody has to judge a distance. At a shelf the shoulder sweeps the hand onto the cone from inside the bumper, so it also folds right there. `via` is a waypoint for that, because the straight way would go through the tray.
- **On the move.** A `rolling` drill takes a piece off the carpet at any speed. The hand starts down by how fast the piece gets closer, and the chassis eases off if it would arrive first. Hand-steered from the side, Carbon takes it from straight above with its `over` drills.
- **Wherever the driver stops.** Nobody stops to the centimetre. If the robot stands still in front of a piece, `further()` moves the same hand poses in or out, and the chassis waits there for the second it takes. That works from 0.58 to 1.3 m for a cone and from 0.82 m for a cube. Closer than that the status says to back up.
- **Slack.** A drill can be perfect at its own speed and useless a few centimetres off, which is all a driver without the assist can manage. Practice does not check this. [teamWall](../../tests/teamWall.test.ts) and [teamArm](../../tests/teamArm.test.ts) do, with a driver who only pushes the stick.
- **Letting go.** The hand draws back along the axis of a cone, toward its point, and up. Practice tries a few of those before it changes anything else about a placement. A low cone that stays standing is worth more than one that falls over.
- **One robot at a time.** Name robots and jobs with `--write` to leave the rest of the table alone.
- **Run it again** after a change to a robot, a wheel or the engine. It checks what it knows first, and only works on what no longer holds.

## Rapier

The rigid part is `@dimforge/rapier3d-deterministic-compat`, pinned to 0.20.0. Only [rapier.ts](../../shared/physics/rigid/rapier.ts) imports it. The WebAssembly is embedded, so the portable HTML and the bundled server need no extra file. These settings are not obvious:

- **`lengthUnit` 0.1.** At the default of one metre, Rapier reuses a contact until the bodies have slid 5 cm, and a Note catches on an edge it has already passed.
- **One collider per solid.** A body resting on two parts of a compound shape never stops rocking.
- **Eight solver iterations.** With four, a cone on a post never sleeps.
- **One continuous-collision substep.** With more, a bumper hit gained up to four times its energy.
- **And none while nothing is fast.** The pass takes a quarter of a step. Contacts are found 2 cm ahead, so it only runs while a loose piece moves further than that in a step, about 2.4 m/s.
- **Avoid `sleep()`.** A single body put to sleep by hand drops about 10 cm on waking. A chain does not, and a thick ring needs it, because its overlapping links hum too much to doze off.
- **Contacts are a step old.** Rapier looks for them before it moves anything. At 5 m/s that is 4 cm, which is most of a Note. chain.ts gets their depth worked out afresh, and asks again for whatever a fast solid could reach.
- **Its springs are linear.** The engine sets the motors of a bent joint again every step, for the middle of that step.
- **Held pieces skip continuous collision.** Otherwise they lag behind a fast hand.

Check these again before changing the version. 0.21 is 1.5 MB larger.

## Constants

| Measured, from CAD or the manual | Estimated |
| --- | --- |
| Shapes, masses and sizes of all three pieces | Friction and bounce of every surface. How far a Note bends |
| Cone centre of mass and inertia, at even density | Stiffness of cone, cube and Note skins |
| Grid, posts, shelves, substations, charge stations | Wheel stiffness (3 N/mm), tread friction (0.9), motor pull (80 N), brake (a quarter) |
| Carbon's links, rollers, plates and joint rates | Joint accelerations, air drag, tread speed (2.1 m/s) |

Estimates sit beside a comment in the data files. Video of a real robot is the way to improve them.

## Cost

`bun run bench:physics` plays ten rooms at 120 Hz, each with six robots and 60 pieces. On an M2 Max:

| | Bun | Node |
| --- | --- | --- |
| Core per room | 2.8% | 2.3% |
| Mean step | 0.23 ms | 0.20 ms |
| Longest step | 1.1 ms | 0.9 ms |

Each step counts at the fastest of ten identical passes, because the machine was busy with other work. Counting the interruptions, a room took up to 4%. The WebAssembly is 2.05 MB and loads in 15 to 45 ms, or 100 ms on a loaded machine. A resting piece costs nothing.

A Note bends, which costs more. In milliseconds a step, for the whole world:

| | Bends | As a rigid ring |
| --- | --- | --- |
| Sliding | 0.16 | 0.17 |
| In the air | 0.11 | 0.01 |
| Going through Encore's rollers | 1.1, at most 1.4 | 0.23 |
| Held, once it has settled | 0.09 | 0.02 |
| Asleep | 0.003 | 0.002 |
| 2024 field with 12 asleep | 0.009 | 0.004 |
| 2024 field with 12 awake | 1.5 | |

A piece spends about a third of a second in the rollers. Six robots loading in the same step would take 7 ms of the 8.3 ms.

## Limits

- Pieces do not push back on a robot. When a robot squeezes a piece against the field, or against another robot, past twice its `firm` depth or its own thickness, the piece gives way into the robot. The field always wins. Normal pickups reach 80% of that limit at most.
- Cones do not nest inside each other.
- An impact at 14 m/s sinks about 15 mm into Rapier's soft contact. Give a wall or a piece thinner than 2 cm a solid back.
- A piece that bends has no `cavity`, bends about joints only, and does not stretch.
- Rings of 12 links snag their corners in a channel, and more than 20 are too many for the solver. In 1224 crushes between a robot's hand and a wall at up to 5 m/s, no Note was knotted. Of rings six times as stiff, or half as heavy and thinner, about 1 in 200 was.
- A world holds six robots.
- A flat face rebounds up to a quarter faster than its restitution, because four corners land at once.
- `touching` counts anything within 2 cm, so a region with `clear` waits until the robot is that far away.

## Still to do

- Encore still moves its Notes with a solver of its own.
- Carbon has three chassis solvers: Auto’s, solo’s and multiplayer’s. They agree on speed and acceleration limits but not on every bumper hit. The pieces only see where a chassis went.

## Check it

`bun test --timeout 100000 tests/rigid` takes about a minute and a half. `bun run test:physics-offline` plays a match from one HTML file in Chrome and prints its hashes, which should match the Bun ones in [runtimes.test.ts](../../tests/rigid/runtimes.test.ts).
