# Build a first robot

Start with a rectangular swerve, a two-rail elevator and an arm carrying two powered vertical shafts. The same [generator](../../shared/robot/prototype.ts) supplies the command line and the simulator. Its output is a [RobotSpec](../../shared/robot/index.ts) in metres, kilograms, radians and seconds.

## Drive one on the Bench

From the repository root, run these commands with Bun.

```sh
bun tools/kickoff/robot.ts -o first.json
bun tools/robots/check.ts first.json
bun tools/kickoff/robot.ts --id wide --gap 0.16 -o wide.json
```

Open the [Bench](../architecture/bench.md), choose **Empty carpet** and **Fuel**, then load `first.json` under the robot name. No mesh is required. The file reader draws the contact shapes. A caller using the [competition renderer](../../shared/view/competitionRobot.ts) gets the mechanisms, swerve and turning shafts from those same dimensions.

1. Choose **Floor** and turn on **In**. On automatic intake, the wheels run at full speed until contact identifies the piece. The recorded test below selects the piece program from the start, so manual pickup loads can differ.
2. Drive straight toward the ball. Stop with the ball between the shafts. Look for pressure on both sides and a sustained grip.
3. Choose **Carry**, then the **Shoot** pose. Wait for the arm to settle, then press the **Shoot** button beside **Out** for the configured reverse speed. The pose alone never releases the ball.
4. Save the run. Replay it with `wide.json` to change just the opening. The same input can push or miss the ball.

The [CLI](../../tools/kickoff/robot.ts) writes JSON to stdout without `-o`. With `-o` it creates a new file and refuses to overwrite one. Run `bun tools/kickoff/robot.ts --help` for the complete flag list, defaults and ranges.

## Size the mechanism

Use the exact piece key from the experiment. It doubles as a Bench program name, so it must fit in 40 characters and cannot end in ` out`. A robot file describes the hand. The piece catalog or custom piece supplies the body, mass, skin and flight model. Changing the diameter in the generator only changes the robot.

```sh
bun tools/kickoff/robot.ts --id test-2 --name "Practice ball" --team 1414 \
  --frame-length 0.76 --frame-width 0.68 --mass 52 --drive-ratio 6.12 \
  --piece mine-5 --diameter 0.18 --thickness 0.18 --gap 0.156 \
  --roller-material compliantWheel --roller-diameter 0.0762 \
  --intake-speed 2 --eject-speed 6 --pull 60 \
  --lift 0.9 --reach 0.48 --angle 32 -o practice.json
```

Replace `mine-5` with the ID of your 180 mm ball. In TypeScript use the camel-case option names, such as `makePrototype({ piece: 'mine-5', diameter: 0.18, rollerMaterial: 'tread' })`. The module also exports `PrototypeOptions`, `prototypeDefaults` and `prototypeRanges`. Invalid inputs throw. The result passes through the Bench's JSON reader.

| Input | How it changes the robot |
| --- | --- |
| `frameLength`, `frameWidth` | Bare frame along forward X and lateral Z. Pads add 84 mm on each face. The 760 × 680 mm default gives a 928 × 848 mm bumper footprint. Each module centre lies 70 mm inside the frame on both axes. |
| `mass`, `driveRatio` | Total robot mass in kg and motor turns per wheel turn. The default 52 kg machine has 101.6 mm wheels and 6.12:1 reduction. The shared drive model uses 12.6 V open circuit, 16 mΩ bus resistance, a 50 A supply limit per module and an estimated grip coefficient of 1.05. |
| `diameter`, `thickness` | Outside span across the intake and height above the carpet. The seat is half a thickness up. Omitting thickness assumes a ball. Thinner pieces get a single tread per shaft below 140 mm. The lowest tread edge clears the carpet by at least 24 mm. |
| `gap`, `rollerDiameter` | Free air between unloaded treads and outside diameter of each wheel. Shaft centre spacing equals their sum. Omitting gap gives 13/15 of piece diameter. On the default 150 mm ball, a 130 mm opening gives 10 mm nominal squeeze per side and 206.2 mm shaft spacing. A wider opening is allowed so a miss can be measured. |
| `rollerMaterial` | [Wheel presets](../../shared/materials/index.ts) set stiffness and friction. Choose `tread`, `compliantWheel`, `hardWheel`, `sleeve` or `flywheel`. The default compliant tread uses 1,800 N/m per wheel and friction 1.2. |
| `intakeSpeed`, `ejectSpeed`, `pull` | Unloaded tread speeds in m/s and maximum tangential force in N per shaft. The programs are named for the piece and its ` out` stroke. The motor ramps up and can bog down. Piece exit speed comes from contact. |
| `lift`, `reach`, `angle` | Elevator stroke, forward distance from the pivot to the shaft line at Floor, and **degrees** of upward arm pitch at Shoot. The lift runs up to 1.4 m/s and 5 m/s². The arm runs up to 2.8 rad/s and 9 rad/s². Leave at least 12 mm between the backstop and the front bumper. |

The two driven axes are `lift` and `arm` in that order. `floor` is the construction datum. `carry` raises the level arm by up to 280 mm. `high` uses the full stroke. `shoot` adds the selected pitch. `stow` folds the empty arm upward with less rearward rotation on a longer beam to clear the mast. Check the actual envelope against the new season's rules.

## Reproduce the pickup

[prototypeTrial](../../shared/trial/prototype.ts) returns a fresh `{ start, run }` for the ordinary 120 Hz [Trial](../../shared/trial/index.ts). It places a loose, centred piece 450 mm ahead of the floor pocket. A second argument offsets it laterally in metres. Use a matching, upright piece with a centred origin on flat carpet.

```ts
import { emptyField, loadPhysics } from './shared/physics/rigid'
import { makePrototype } from './shared/robot/prototype'
import { Trial } from './shared/trial'
import { prototypeTrial } from './shared/trial/prototype'
import { pieces } from './src/2026/fuel'

await loadPhysics()
const place = { physics: emptyField, walls: { bounds: [-11, 11, -4.4, 4.4] as const } }
const { start, run } = prototypeTrial()
for (const gap of [0.12, 0.13, 0.16]) {
  const robot = makePrototype({ gap })
  const trial = new Trial({ place, robot, pieces: { fuel: pieces.fuel.spec } }, start, run)
  try {
    while (trial.repeat()) {}
    const peak = Math.max(...trial.rollerTrace().loads.map(([a, b]) => a + b))
    console.log(gap, peak, trial.events)
  } finally {
    trial.free()
  }
}
```

The default drive request is 0.6 m/s for 90 ticks. The robot brakes, finishes intake, carries, raises and pitches the arm, then reverses the rollers. There are no commands that attach the piece, assign holding force or set launch velocity.

| Tread gap | Peak summed roller load | Result with the same 215 g Fuel ball |
| --- | ---: | --- |
| 120 mm | 66.6 N | Acquired and ejected |
| 130 mm | 34.2 N | Gripped at tick 104, carried to 1.27 m, released at tick 396 |
| 160 mm | 0 N | Stayed on the carpet |

The default release peaked at 1.55 m/s during roller contact with a 6 m/s reverse tread command. The short contact ends while the wheels are still accelerating. Run `bun test tests/prototypeRobot.test.ts` to exercise both outcomes, the custom foam ball, a crossbar that stops the arm and the file and rendering checks.

## Check the engineering assumptions

Run the [load checker](loads.md) with `bun tools/kickoff/loads.ts` for a direct Floor to Shoot move with illustrative link masses and motors. At 120 Hz the carriage reaches its 0.9 m stop with a final sampled deceleration of 5.47 m/s². The fixed-step solver clips the last position at the stop, so this exceeds the nominal 5 m/s² command. Check the position trace and braking distance when sizing the mechanism. Use `bun tools/kickoff/stability.ts --payload 0.215` to inspect [static wheel loads](stability.md) with the same ball at the pocket.

Treat these as simulation results. The gripper assumes opposed, parallel shafts and a roughly round horizontal section. A broad flat part, asymmetric piece or flexible ring can require a different support or roller layout. The pads, mast, carriage, arm beams, fork rails and UHMW backstop are hard contact volumes. Decorative hardware and joints sharing a pivot need their own CAD interference checks. Match the actual rolling radius, grip, spin-up, battery sag, moving masses and loaded joint speeds to hardware before using the predictions to size parts. See the [material guide](../architecture/materials.md) and [CAD workflow](../architecture/new-robot.md).
