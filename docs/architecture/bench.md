# The bench

[/bench/](../../bench/index.html) puts any robot, any game piece and any field together and lets you drive the result. Use it to try a new game piece on an old intake, or a new CAD model on the pieces it was built for. It opens from both start pages, or at `/bench/?robot=encore&piece=note&field=2024`.

## Use it

1. Pick the three names at the top left. A field also lists places to start, such as the Speaker or a substation.
2. Drive with WASD or an Xbox controller, press F for the intake, and choose a pose. A key drives square to the robot, so a push toward the piece on the screen goes straight at it. The controller button at the top right lists the rest.
3. Read the panel on the right. It says what happened and shows the numbers behind it.
4. Pause, step, slow down, or drag the slider back. **Repeat** runs your commands again from the same start. Driving part way through a repeat starts a new ending from there.
5. **Add** places, drops or throws more pieces. The pin makes the present moment the start.
6. **Make a new piece** copies the current one. Change its shape, size, mass, stiffness, friction or bounce, and the same run plays again with it. A ring and a noodle also have a foam to choose, which sets how easily they bend.

The page never uploads anything. A link holds the setup after its `#`, which browsers do not send to servers.

## Bring a robot

[Describe and pack it](new-robot.md) first. Then print its description and load both files under the robot's name:

```sh
bun tools/robots/config.ts src/2023/robots/team2910.ts > robot.json
# choose robot.json and public/robots/2910.bin together
```

Without the `.bin` it is drawn as its collision shapes, which is enough to test an intake before the CAD is packed. The bench checks the layout of the file, then shows whatever `checkRobot` says. A shared link carries the description but not the mesh.

## Read the numbers

| Shown | Where it comes from |
| --- | --- |
| Dent and push of each wheel | [`dents`](../../shared/physics/rigid/dents.ts), from the poses alone, so they are right in a rewind too. Push is the spring force of that dent |
| Grip can stand | `robot.grips`, once friction has set. Before that, `robot.grasp`: what the wheels would hold if they stopped now |
| Touching | `world.contacts`, summed over the points of each surface |
| Nearest wheel | [nearest.ts](../../src/bench/nearest.ts), measured from the skin of the piece to the tread |
| The sentence | [explain.ts](../../src/bench/explain.ts). It only restates measured numbers |

Turn on **Collision shapes** in the view menu, or press X, when a result looks wrong. White lines are plates and amber ones are wheels. If a wheel is not where the model draws it, the description is wrong.

## How it is built

| File | Owns |
| --- | --- |
| [sim.ts](../../src/bench/sim.ts) | One run: the start, the commands and the history. The same start and commands always give the same bits |
| [pieces.ts](../../src/bench/pieces.ts) | Season pieces, and the sizes and numbers that make a new one |
| [fields.ts](../../src/bench/fields.ts), [robots.ts](../../src/bench/robots.ts) | The lists. A new season adds an entry to each |
| [setup.ts](../../src/bench/setup.ts), [spec.ts](../../src/bench/spec.ts) | Links and files, and the checks on what comes back from them |
| [renderer](../../src/bench/renderer/scene.ts) | The shared stage with the seasons' own models on it |
| [ui/bench.ts](../../src/bench/ui/bench.ts) | Input, the clock and everything a button does |

The bench may import both seasons. Nothing may import the bench, and `bun test tests/shared.test.ts` checks that. The clock stops while nothing moves, so the slider covers only what happened. The slider keeps at least the last 75 seconds. Repeat and links keep the whole run.

## Limits

- **Only rings and noodles bend.** Every other shape dents. How far a Note bends is [an estimate](physics.md#the-note-and-encore). [Encore](../../src/2024/robots/encore.ts) jams on about one in twenty.
- **The robot feels nothing.** A piece cannot stall an arm or stop a chassis. See the [physics limits](physics.md#limits).
- **A tread grips every piece alike.** Friction set on a piece acts against carpet and plates. The wheels use their own.
- Friction, bounce and stiffness are estimates for every season piece, and so are Encore's wheel speeds and motor limits. Compare designs with the bench. Do not read a grip as a measurement.
- The 2024 field leaves out the Stage chains, and the trap doors stay shut.

## Check it

`bun test tests/bench.test.ts tests/rigid` covers the core. After a build, `node tools/bench-browser.mjs` uses the page as a student would, on a laptop, a controller and a phone. Set `SCREENSHOTS` to a folder to keep pictures.
