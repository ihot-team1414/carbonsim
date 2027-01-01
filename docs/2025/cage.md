# Atoll on a deep cage

[The calculation](../../src/2025/cage.ts) starts **after both near pipes have been caught**. It estimates the static loads and carpet clearance as the arms pull in. Use it to compare mass distributions and identify poses to test on a rig. It cannot tell whether a latch catches, a part survives or the robot completes a climb.

## Inspect a pull

Run `bun run dev`, open `/bench/` and choose **Trials → Cage pull**. This [side view](../../src/bench/ui/CageTest.tsx) always uses Atoll. Loading a different robot, changing the field or sampling parts in the [other trials](atoll.md) leaves this calculation unchanged.

1. Choose **Latched**, then drag **Arm travel** toward **Full pull**. Travel runs from 129° out at 0% to 0° at 100%. Each position is a separate equilibrium. The slider has no time scale.
2. Under **Jump to peak**, select **Arm torque** and **Ear load** in turn. Check what still touches the carpet at each peak. The two peaks occur at different arm angles.
3. Enter the loaded robot's **Mass**, **CoM X** and **CoM height**. Positive X is forward. **Reset** restores the three drawing values. **Save CSV** exports all 1,001 positions at 0.1% intervals, including both support types, signed angles, clearance, forces, torque and required friction.

With the default robot, the largest sampled torque is **2,057.49 in·lbf at 74.9%**, with 23.22 lbf still on the carpet. The first free sample at **79.7%** has the largest combined ear load, **302.26 lbf**. At full pull those values fall to 149.35 in·lbf and 197.53 lbf. These are samples of a rigid model. Check both sides of support changes before selecting test loads.

## Reproduce a pose

Run from the repository root with Bun. The API takes a fraction of travel from 0 to 1.

```sh
bun -e "import { cagePull } from './src/2025/cage'; console.log(cagePull(1))"
bun -e "import { cagePull } from './src/2025/cage'; console.log(cagePull(0.75, { massLb: 155, xIn: 3, heightIn: 15 }))"
bun test tests/atollCage.test.ts
```

The default 138.5 lb includes the battery and bumpers. The calculation fixes the centre of mass in the chassis at X = −0.37 in and height = 11.34 in, the home-pose values in [design.json](../../src/2025/design.json). Override any of the three inputs to study another configuration. The [tests](../../tests/atollCage.test.ts) check force and moment balance at the eight corners of the panel's 120–155 lb, −3 to +3 in X, 9–15 in height range. Invalid inputs and unsupported equilibria raise `RangeError`.

All points from `cagePull` use world inches, forward to the right and height up, with the carpet at height zero and the chain on X = 0. `pitchDeg` is positive nose down. `leanDeg` measures the cage relative to the robot. Add the **signed** angles to find cage tilt from world vertical. At full pull, −1.31° pitch plus 66.90° relative lean gives about 65.59° of tilt. The separate `cageArmPin(armDeg)` helper returns the cross tube centre in the robot frame. The tests compare that pin with the [Atoll RobotSpec](../../src/2025/robots/atoll.ts) in metres using `mechanismOf` at stow and through 101 pull positions.

## What carries the weight

The chain stays vertical and holds the eye 29.37 in above the carpet. The 21 lb cage has a centre of mass 13 in above its base. Its two projected rows of pipes are 6 in apart with a 0.6575 in radius. The catch stays fixed along the near pipes at the height set by the deployed arm. The cross tube is 2.82 in from those pipe centres.

Read `support` and `prop` separately. The first tells you how the **carpet supports the robot**. The second tells you where the **cage bears against the robot** in addition to the catches. It can be `bumper`, `saddle` or clear (`null` in Bun, `none` in the CSV). A free hang can still load the saddle.

| Support | How to read the drawing |
| --- | --- |
| `wheels` | The robot stays level. The centre of pressure travels between the two axles. |
| `ground` | A wheel or bottom bumper edge limits pitch. Both can touch together. `groundPoint` locates the resultant carpet reaction. |
| `free` | The combined centre of mass hangs directly below the eye. The chain carries the entire weight. |

At each arm angle, the solver finds the minimum lean that clears the rounded rear bumper edge and saddle. It checks whether the combined centre of mass can hang below the eye without putting a tyre or bumper through the carpet. If the carpet intervenes, the limiting pitch comes from the wheel circle or bumper corner and the reaction follows from moment balance about the eye. A prop can only push. If it would have to pull, the cage swivels clear until its moment about the catch vanishes. During a handoff the reaction can split between two carpet contacts.

The load convention follows the CAD calculation. Let **F** be chain tension minus cage weight, **θ** the world cage tilt, **x** the near-pipe catch's horizontal coordinate and **d** the distance along the pipe from the catch down to the prop. All forces below are in lbf, summed over both sides.

- Prop normal **S** follows from `S × d = 21 × 13.24 × sin(θ) − F × x`. Without a prop, **S** is zero.
- Ear normal **N** is `S + F × sin(θ)`. Multiply **N** by the absolute projection of the pivot-to-pin vector along the pipe to get arm torque (in·lbf). This includes only the normal load at the pin.
- The axial demand is `|F × cos(θ)|`. Dividing by `|N| + S` gives the common friction coefficient needed if friction alone resists sliding. The model reports zero when unloaded, then about 5.17 at 5% travel for the default robot. This is the friction the assumed fixed catch would require. The solver never releases it for slipping. A mechanical stop carrying axial load would change the calculation.

## Cross-check against the earlier design

| At full pull, default robot | Archived Python | Current calculation |
| --- | ---: | ---: |
| Nose up | 1.31° | 1.31° |
| Cage lean relative to robot | 66.90° | 66.90° |
| Carpet clearance | 9.766 in | 9.758 in |
| Both ears | 197.53 lbf | 197.53 lbf |
| Saddle | 71.42 lbf | 71.42 lbf |
| Arm torque from ear normals | 149.35 in·lbf | 149.35 in·lbf |
| Axial demand | 57.25 lbf | 57.25 lbf |
| Required friction coefficient | 0.213 | 0.213 |

The old clearance calculation sampled points at X = ±12.9 in and height = 0.02 in. The current model places 4 in wheels at X = ±12.375 in and subtracts the radius **after** rotating each axle centre.

The archived Python `worst()` sampled only the last 45% of travel at 24 angles, using the final hanging direction and full robot weight throughout. Its sampled peaks were 210 lbf and 1,417 in·lbf. The current calculation recomputes pitch and carpet reaction at each position. Loads can also change sharply as the cage transfers from bumper to saddle. The two calculations share geometry and a force convention. Agreement at full pull checks the implementation and supplies no independent measurement of a real climb.

These are independent static poses with a rigid, symmetric load path. The solver prefers the free hang whenever it clears the carpet. With a high, forward centre of mass the bumper can graze the carpet and the preferred pose can change abruptly. The calculation omits swing, impact, elasticity, latch engagement, load sharing between ears, actuator losses, structural capacity and motion of the robot's own centre of mass. Clearance covers the tyres and bumpers only. Large tilt warrants checking chain and frame interference separately.

For a hardware comparison, measure the loaded centre of mass, pitch, chain tension, prop contact and any axial slip through a slow, supported pull. Match observations to **arm angle** in the CSV. Look first for differences in the order of contacts, lift-off and slip. Ear force alone gives neither local bearing pressure nor the load on the more heavily loaded ear.

## Sources

The geometry and reference figures are traceable to commit `44327ab3d20a477b2c9b32eddee2caa116b5c380`. Its `tools/2025/design.json` matches the current [drawing data](../../src/2025/design.json).

```sh
git show 44327ab:tools/2025/physics/cage.py  # cage dimensions, force convention and reference values
git show 44327ab:src/2025/climb.ts          # latch geometry, wheel circles and hanging orientation
git show 44327ab:src/2025/field.ts          # deep cage base and top elevations
```
