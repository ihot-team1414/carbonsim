# Compare intake and panel flex

Open **Bench → Trials → Flex test**. **Intake clash** puts the two strips on free sliding carts. **Panel turn** runs the two strips separately through the same steering manoeuvre. The trial uses its own test fixture, independent of the robot and field in the main bench.

Choose stock for A and B. The table changes A while holding B and all dimensions fixed. Its mass is the whole strip, including the backed length and excluding tip hardware. The other columns show absolute peaks. With the default intake, changing A to steel reduces its own bend by about 94% but increases B's bend and more than doubles the contact force.

| A against 6061-T6 B | A flex (mm) | B flex (mm) | Contact (N) | Impulse (N s) |
| --- | ---: | ---: | ---: | ---: |
| Polycarbonate | 22.549 | 1.463 | 6.477 | 0.616 |
| 6061-T6 aluminum | 2.953 | 2.953 | 13.897 | 0.685 |
| A36 steel | 1.303 | 3.234 | 15.540 | 0.771 |

The default turn produces 18.325 mm, 0.551 mm and 0.324 mm of peak tip lag respectively. The steel strip alone weighs 1.088 kg, compared with 0.166 kg for polycarbonate. Its peak transverse clamp load in the turn is 7.14 N, compared with 3.25 N for polycarbonate.

## Read the trace

- The dashed line follows each rigid clamp. The coloured shape connects the solver nodes. Read signed tip displacement relative to the clamp in mm. Positive Z points down on the drawing. The diagram magnifies the lateral axis and zooms out as the carts separate. Its scale is shown above the drawing. Clamp hardware and tip symbols are schematic.
- Press **Play** to see the full run from the initial peak view. Pause, drag the plot or use its arrow keys to inspect a tick. Under **Peak**, choose A or B to jump to that strip's largest absolute value in the selected plot. Contact has one shared peak. At 1×, 0.6 seconds of simulation takes 0.6 seconds to play. Frame rate only affects which recorded samples are drawn.
- **Flex** and **Clamps** show signed displacement and transverse force on each strip. **Contact** shows the common compressive force. Different peaks can occur far apart. By default contact peaks at 111 ms, B flex at 123 ms and A flex at 199 ms.
- **Save CSV** exports the selected pair, including the starting state and every solver tick. The headers carry SI units. The file repeats the setup on each row. Stress is the maximum section estimate on that strip at the sample. The `stop` column flags partial runs.

## Run from Bun

From the repository root, use the same [trial](../../shared/trial/frame.ts) and [command](../../tools/kickoff/frame.ts) as the bench.

```sh
bun tools/kickoff/frame.ts
bun tools/kickoff/frame.ts --mode turn
bun tools/kickoff/frame.ts --example > frame-case.json
bun tools/kickoff/frame.ts frame-case.json --rate 3840 --csv > frame-trace.csv
bun tools/kickoff/frame.ts frame-case.json --json
bun tools/kickoff/frame.ts --example | bun tools/kickoff/frame.ts - --trace > frame-trace.json
```

`--json` includes the setup, the selected result and the three A comparisons. `--trace` adds the selected run's samples, including all node deflections. `--mode` overrides the file. Invalid settings exit with status 2. Use a complete setup, including the unused motion's settings. The browser converts its mm, g, kN/m and ms fields to SI before running.

| JSON key | Default | Meaning |
| --- | ---: | --- |
| `mode` | `impact` | `impact` or `turn` |
| `a`, `b` | `polycarbonate`, `aluminum6061` | Either can also be `steel`. See [structural stock](structure.md) |
| `length`, `height`, `thickness` | 0.42, 0.055, 0.006 | Solid strip along X, height along Y and thickness along Z, in m |
| `clamp` | 0.06 | Rigidly backed length in m. Free span is length minus clamp |
| `tipMass` | 0.12 | Point hardware at the free end of each strip, kg |
| `closingSpeed` | 0.28 | Initial relative speed, m/s. Each cart starts at half this speed |
| `cartMass` | 2 | Bare mass per sliding cart, kg |
| `skin` | 5000 | Combined normal stiffness of the two tip surfaces, N/m |
| `driveSpeed` | 1.2 | Forward speed during the turn, m/s |
| `yawRate`, `riseTime` | 3, 0.2 | Signed target yaw in rad/s and time to reach it in s |

## Model and checks

Each free span uses five [FlexFrame](frame.md) elements with the library's default damping. The clamp fixes all six relative degrees of freedom. The weak-axis second moment is height × thickness³ / 12. Gravity and out-of-plane loads are omitted.

**Intake clash.** The opposing tips start with 12 mm clearance. Each carriage can move along Z with no drive, guide friction or yaw. Its moving mass includes the complete strip and the tip hardware. A and B receive opposite forces. The solver couples both strips to the moving mounts using linear momentum balance, including the motion of each half-element mass. The clamp force is the opposite of the reaction accelerating the cart, backed stock and fixed end mass.

The signed gap is `B_mount + B_flex − A_mount − A_flex`. The instantaneous contact force is `skin × max(0, −gap)`. Within each tick the solver probes the free motion and solves both compliances together. The impulse uses the average force over the tick, accounting for partial opening and closing so the work matches the change in spring energy. The mounts recoil and the strips can separate and hit again. A run still in contact at 0.6 s reports only the impulse through that time.

**Panel turn.** Each clamp follows a path at the specified forward speed. Yaw rate follows a half-cosine ramp to its target, then holds. Positive simulator yaw rotates +X toward +Z about −Y. The beam sees the resulting angular velocity, angular acceleration and clamp acceleration `driveSpeed × yawRate(t)` along Z. The reported clamp force includes both base acceleration and the change in relative momentum of the free nodes. The two strips do not touch in this mode.

**Accuracy.** Run `bun test tests/frameTrial.test.ts tests/flexFrame.test.ts`. The tests check momentum, spring work through contact transitions, mirrored motion, the settled cantilever solution, units and timestep refinement. The bench defaults to 1,920 Hz. Doubling to 3,840 Hz changes each default clash flex peak by less than 0.001 mm and the peak contact force from 6.477 to 6.462 N. With light bare tips or stiff skins, contact peaks can need much finer sampling. Repeat at higher rates and compare impulse as well as peak force. The CLI accepts multiples of 5 from 480 to 15,360 Hz.

These are illustrative fixture assumptions. The simulation ends early on nominal yield or 0.2 rad of nodal rotation. An asterisk marks partial comparisons. Neither limit establishes when the physical part will break. The strip model omits bolt slip, plate action, friction at the contact, local damage and drivetrain response. For hardware decisions, measure clamp compliance, contact stiffness and damping on the actual assembly.
