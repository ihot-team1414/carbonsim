# Can the arm score if the driver misses by two inches?

**A 30-minute lab for an FRC programming team**

Open [Carbon locally](README.md#run-and-package) or use the matching offline **Arm Lab.html**. Append each example query to that URL. Pair a driver with an observer who calls out first contact, grip, release and settlement. Swap roles after each experiment. Press **Backslash** for the driver station and **?** for shortcuts.

## 1. Predict a landing · 5 minutes

Open `?start=toss&traffic=0&seed=1414`. The player throws from the low chute as the run starts. During the opening attempt, press **R** to rewind and pause at release. Point to where the robot should stop. Step forward in tenths of a second with **→**. Mark first impact, final rest and the instant the rollers take hold.

What happens if the robot aims at the first bounce? **Feed alignment → Shuffle run** changes the seed. Compare direction, spin and bounces. **Replay seed** repeats the initial conditions. **R** rewinds the current plan. **Previous cycle** (**Shift+R**) steps through up to six earlier Auto plans, including retries.

Try `?start=toss&seed=1414&match=2023cmptx_sf8m1&view=top&speed=0.25`. Watch team 125 near 2.2 s. Compare the cube’s trail (**T**) with the floor ribbon (**N**). Behind the wheels you see where 1414 drove. The fading tip ahead shows up to 0.4 s of steering. Press **Backslash** to open the controls and watch the speed readout. How long after the hit does 1414 turn toward the moving cube? Why can the wait be longer than the camera’s 80 ms delay?

The player winds up for 0.45 s after the call and then throws. The cube can come to rest before 1414 arrives. The driver responds to delayed observations. A blocked pass can require another low throw with a different aim. An earlier cube that stayed in bounds can still be knocked away.

For a throw that is always the same use `?start=toss&traffic=0&seed=0`. The cube center starts 0.94 m up at X = −11.37 m, moving forward at 4.8 m/s and upward at 0.5 m/s. Before impact, estimate its path as if there were no air. Use metres and seconds.

```text
y(t) = 0.94 + 0.54t − 4.905t²
x(t) = −11.37 + 4.82t
```

At 0.50 s this puts the cube at X = −8.96 m, on the carpet. In the simulator it is 78 cm further back, at −9.74 m, and its center is still 17 cm up. A cube is mostly air. It weighs 71 g and is 24 cm wide, so drag takes more than half of its forward speed before it lands. Calculate the drag at release with ½ρCdAv², using ρ = 1.2 kg/m³, Cd = 0.8 and A = 0.058 m². How does the deceleration compare with gravity?

The cube rotates, so its lowest corner can touch before its center reaches the flat-face height. It settles near X = −9.34 m, another 40 cm on. That is wider than the roller opening. The simulator predicts the landing from the release state. A competition robot would need observations, such as camera measurements, to estimate that state and correct its prediction.

## 2. Find out whether the grip worked · 4 minutes

Press **I** for the intake view. A cube can meet a powered roller on one shoulder before it centers between a large front roller and a smaller rear one. Compare its 242 mm width with the modeled gap of 181.55 mm. What must deform to make that possible?

Open `?traffic=0&seed=0`. The cone slides tip-first. The front roller axes are 82.6 mm apart and each roller has a 22.7 mm radius. Calculate the gap. The tip seats against the rear pair 166 mm from the wrist. A 326 mm cone puts its open base 492 mm from the wrist.

Add `&feed=10` to each calibration query, then `&feed=20` and `&feed=32`. The rollers draw in the cone at 20 cm and miss it at 32 cm. The cube fits at 10 cm. At 20 cm it meets a side plate and gets pushed away. Watch the first contact on the cone tip or cube. How do tread overlap, compression and traction affect the result? Auto can try the fallen cone or call for a fresh throw after a missed pass. In Live drive use **8** for a tracked dropped piece.

At the grid, call out when the rollers eject the piece and when it settles. Watch the wrist withdraw. Which event changes **1414 scored**? If the next plan has already started, pause and use **Shift+R** to replay the handoff.

## 3. Work forward, then backward · 7 minutes

Select **Cone** in the driver station and press **H**. Open **Kinematics → Forward**. X points toward the grid, Y points up and Z crosses the lanes. The shoulder angle is measured from positive X. Each other angle is relative to the preceding link. Convert degrees to radians for trigonometric functions.

| Dimension from the assembly | Metres |
| --- | ---: |
| Shoulder height H | 0.14605 |
| Shoulder to elbow L₁ | 1.09041 |
| Elbow to wrist L₂ | 0.81418 |
| Wrist to front roller axes | 0.38610 |

With the base at the origin and zero heading, compute the wrist and the center of the cone's open base.

```text
forearm angle b = θ₁ + θ₂
pitch φ         = b + θ₃
wrist X         = L₁ cos θ₁ + L₂ cos b
wrist Y         = H + L₁ sin θ₁ + L₂ sin b
cone X          = wrist X + 0.492 cos φ
cone Y          = wrist Y + 0.492 sin φ
```

At 96°, −98° and −26°, the forearm points 2° below horizontal and the tool points 28° below horizontal. The wrist is near (0.700, 1.202) m and the cone reference is near (1.134, 0.971) m. Increase the shoulder by 10°. Which change at the wrist restores the original pitch? Check whether it also restores the original position.

For the cube, add a second offset perpendicular to the wrist. Use d = 0.272625 m along the wrist, with n = −0.116 m in the intake frame. The simulator uses these estimates for the cube center.

```text
cube X = wrist X + d cos φ − n sin φ
cube Y = wrist Y + d sin φ + n cos φ
```

Predict the sign of the offset when the tool is horizontal. Turn the chassis through 180° and try again. The robot turns to reach the other side while the wrist stays in front.

Switch to **Inverse**. Drag the target or change its X and Y sliders. Given the desired grip point and pitch, subtract the tool offset and shoulder position. Call the resulting wrist vector (u, v).

```text
r² = u² + v²
c  = (r² − L₁² − L₂²) / (2 L₁ L₂)
θ₂ = ±acos(c)
θ₁ = atan2(v, u) − atan2(L₂ sin θ₂, L₁ + L₂ cos θ₂)
θ₃ = φ − θ₁ − θ₂
```

Calculate the other elbow solution on paper. The simulator selects the negative elbow branch and checks the forward workspace. The same grip point can correspond to an elbow inside the frame or a wrist beyond a joint limit. The free wrist must lie between 0.276 m and 1.905 m from the shoulder. If |c| exceeds 1 beyond rounding error, reject the request. When the elbow approaches straight, a small change in reach can cost a large change in joint angle. Ask students how they would detect this singularity.

## 4. Miss by two inches · 6 minutes

Open `?traffic=0&seed=0` so every column is available. In **Simulator → Auto cycle**, select a rear floor cone and the first middle pole of the center section. Open **Planning**. Select **Try 2″ back and 2″ to the side**. Use **Space** to play from the drive phase, or jump to **Strafe**, **Deploy** and **Place**.

The arm has no independent lateral joint. The modules remove the 50.8 mm lateral error. Pause when the shoulder starts opening and read the remaining distance in **Planning**. The arm aims for the predicted stop, so it can start moving several metres before the chassis arrives. Try the same run over the charge station. Does the shoulder start opening before or after the last wheel leaves the ramp? The other 50.8 mm changes the reach required of the arm. At zero heading, subtract the measured chassis X from the field target X before solving.

For a calculation on paper, hold the pitch at −70° and put the cone’s open base directly above the middle pole at (2.147, 0.94294) m. Use the inverse equations from section 3. The simulator also considers other pitches and starts the release farther back to allow for roller travel and the short flight to the pole.

| Fixed-pitch example | Bumper touching | Bumper 2″ short |
| --- | ---: | ---: |
| Chassis X | 1.11915 m | 1.06835 m |
| Target X | 2.147 m | 2.147 m |
| Required X reach | 1.02785 m | 1.07865 m |
| Shoulder | 86.66° | 83.94° |
| Elbow | −74.56° | −71.53° |
| Wrist | −82.10° | −82.41° |

In a single planning replay the chassis holds position through stow. Auto can start the next trip as the arm folds. If the requested gap exceeds reach, the planner tries closer stops in 1 cm increments.

Compare `?seed=1414&traffic=0` with `?seed=1414&traffic=0&arm=stopped`. Pause at the first shoulder movement and check the chassis speed. How much time passes between consecutive scores? The control disables scheduled overlap and keeps the clearance checks. Compare your intervals with the [fixed high-node example](README.md#measure-arm-and-drive-overlap). The classroom run can choose other nodes.

For a module mounted at (xᵢ, zᵢ), first rotate the desired field velocity into the robot frame. For yaw rate ω in radians per second, compute the wheel velocity.

```text
uᵢ = vₓ − ω zᵢ
vᵢ = v_z + ω xᵢ
wheel speed = hypot(uᵢ, vᵢ)
steering angle = atan2(vᵢ, uᵢ)
```

Predict the four steering angles during a pure strafe. Then try a pure turn with **Q** in Live drive. Why are the speeds equal but the angles different?

## 5. Test one prediction · 5 minutes

Choose one experiment per pair and share the result.

### How many pieces did 1414 score?

Suppose 1414's pieces settle 5, 18 and 34 seconds into a 135-second period. The third trip includes a retry. **1414 scored** is 3. Exclude the first 5 s because the opening trip is partial. The two complete cycles took 13 and 16 s, so **Avg** is 14.5 s and **Last** is 16 s. At that instant **Pace** projects about 10 pieces, from 1 + (135 − 5) / 14.5. Why might it fall before the next score?

Compare `?seed=1414` with `?seed=1414&allies=0`. Both use the same five Zebra robots. In the first run, pause and read the **Plan** row to find each team’s three adjacent columns. The [pre-game agreement](README.md#what-the-replay-knows) keeps teammates in separate sections with only two shared boundaries. It uses only visits from earlier semifinals and a fixed fallback when evidence is missing. The second run turns off both assignments and inferred scoring.

After an inferred pickup, a teammate stops in 1414’s column. How many points? **Zero.** On its next delivery, it stops for half a second at its own cube column outside camera view. The high cube completes a new link between two settled cones. The field adds 10 points and reports the occupied node and link. **1414 scored** stays put. Why can 1414 use that score yet still miss an approaching robot? Steering sees other robots only through delayed camera measurements.

Suppose 1414 fills its nine nodes in the first period. After the ninth piece settles, the next Auto loop clears the practice grid and keeps the agreement, replay clock and period stats. Live drive and Auto with Loop off leave the completed grid in place. Two more scores on the fresh grid before the horn bring **1414 scored** to 11 while only two of its nodes are occupied. After the horn the grid stays in place and **Prev** shows the previous total. Which period gets a piece released before the horn that settles just after it?

### Can the driver recover from a shove?

Use `?seed=0&view=top&t=2.25&speed=0.25&allies=0`, then add `&assist=0`. Look for contact with 3655 around 2.7 s in the second run. Press **0** to toggle the 1.6 s predictions. At 4 m/s a robot travels 32 cm during the camera's 80 ms delay. Mark its expected position half a second ahead, then play the crossing. Which part of the reach would you pause if that forecast changed?

After a side hit, compare chassis direction with heading. Watch for the tucked robot steering along and away from sustained bumper contact while correcting yaw. If the loading area stays blocked, compare **Preferred pickup** with **Using**. Why must the planner check the turn out of a bay as well as the drive in?

### Can both endpoints be clear while the path fails?

Choose a rear floor cone and a hybrid target in **Planning**. Compare the planned path with straight interpolation of the angles. Check the roller clearance halfway through. If a direct transfer fails, weighted A* searches joint angles and the planner rounds the route with a cubic spline. **Find best pickup distance** tests reaches at 1 cm spacing.

In **Dynamics**, pause near maximum extension. The blue dot marks the estimated center of mass and orange marks the resultant load point on the carpet. Reduce chassis mass, then raise moving mass. Compare tip margin, shoulder torque and time. Estimate gravitational torque by summing each downstream mass times 9.81 times its horizontal lever arm. Rapid transfers also involve acceleration and rotational inertia.

| Model input | Starting estimate |
| --- | --- |
| Chassis and weighted belly pan | 44 kg, center 103 mm above the carpet |
| Upper arm, forearm, wrist with intake | 3.40, 2.45, 2.10 kg |
| Cone, cube | 0.653, 0.071 kg |
| Shoulder and elbow | Two NEOs each, estimated 409.6∶1 and 101.6∶1 reductions |
| Wrist and rollers | One NEO 550 each, estimated 90∶1 and 40∶6 |
| Drive | Four MK5i R2 modules in the speed model, 4″ wheels, 6.03∶1 |
| Feed resistance | 18 N cone, 10 N cube |
| Timing checks | 11.5 V, 50 A per NEO, 32 A per NEO 550, 28 mm support reserve |

The CAD identifies motor families. [WPILib motor data](https://github.com/wpilibsuite/allwpilib/blob/v2025.3.2/wpimath/src/main/java/edu/wpi/first/math/system/plant/DCMotor.java) supply the DC motor constants. Gear reductions, mass distribution and friction are estimates. The model converts joint torque and speed through the reduction, estimates current and back EMF, and stretches arm and drive phases when sampled demand is high. The model uses damped springs and gear play to simulate up to 2° of flex per joint. The base of the arm can sway up to 1.45° and twist up to 1.05°. The response depends on acceleration, load and the surface under the wheels. It fades during grip and release. A static overload can remain at any speed.

## 6. Give an agent a testable task · 3 minutes

Pair a student writing a specification with one trying to break it. Choose a prompt.

> Implement both inverse solutions for a wrist target in metres. Test a straight arm, a folded arm, a target behind the robot and a point 1 mm outside maximum reach. Run each valid result through forward kinematics and report the largest error.

> Generate poses two inches short of each grid node. Add a random lateral error with a seed. Check the chosen lane, the grip pose at release and the bumper clearance during early deployment. Save the worst case as a regression test.

> Replan halfway through a seeded throw. Assert that the cube position and velocity stay continuous, and that it cannot be held before the rollers touch it. Repeat after seeking backward and after a missed pickup.

> Keep the roster and prior scouting fixed. Change the replay start time and simulate a shove during a retry. Verify that column ownership stays fixed, a teammate’s stop in 1414’s column scores zero and replaying a valid link counts it once.

**Simulation only.** The model uses idealized localization, estimated grip and friction, and simplified robot surfaces. Pieces hit robots, the field and each other, but they do not push a robot back. A replay cannot establish a team's actual scoring or validate hardware safety, timing or control limits.
