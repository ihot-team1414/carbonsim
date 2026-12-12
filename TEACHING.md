# Can the arm score if the driver misses by two inches?

**A 30-minute lab for an FRC programming team**

Open **Arm Lab.html**. Give one student the keyboard and ask another to watch the joint angles. Press **?** for the controls. The lesson starts in Live drive with a cone selected.

## 1. Drive to the grid · 5 minutes

Look at the opening preview. Follow the green centerline from the chassis to its planned stop. Green dots mark distance along the path. The fill between the blue edges changes from cyan at rest through yellow to red at 1.6 m/s. The width is for visibility. How much wider are the actual bumpers? Open the sliders icon next to Dynamics to find the speed scale and cameras. Follow the gold dashes from the cone to the grid. Use **N** and **T** to hide each path separately. **Backslash** hides the controls when you want a full-screen view of the field.

Press **P** to preload. Hold **D** until the gap reads 0.0″. Press **Y** for a view of the full grid. Move sideways with **W** and **S**. Press **2** to select the middle row.

Ask which of the nine columns the robot should choose. Each section has a cone pole, a cube shelf and another pole. The hybrid row accepts either piece. Auto snap chooses the compatible column nearest the robot's lateral position. The highlighted ring is the current choice. Press **G** to turn off auto snap and use the arrow keys to aim manually.

Press **Space**. The robot brakes, corrects heading and lateral error, then pauses before the arm moves. Watch the gap and off-lane readings during deployment and stow. Both should stay fixed. Press **H** to restore the perspective view.

During the flip, trace the moving piece with your finger. Where does the ribbon end? Explain how the piece can still move several feet after the drivetrain has stopped. Which trace changes if the driver strafes while holding a piece? Which trace changes if the driver turns in place?

**Speed experiment.** Drive with Shift held, then let go of Shift while driving. Compare the ribbon color to the speed readout. Try a turn in place. Which wheels move when the speed of the chassis center is zero?

**Challenge.** Why can't the arm remove a sideways error by itself? Find the axis missing from the wrist equations in part 3.

## 2. Watch the rollers · 4 minutes

Press **M** to enter Auto cycle. Reset the setup with the circular arrow beside Driver station. Select **Rear floor**, **Cone** and a high pole. Press **I** to follow the intake. Choose 0.5× speed and play with **Space**. Pause and step through intake with **←** and **→**.

- The front roller axes are 82.6 mm apart. Each roller has a modeled radius of 22.7 mm. How wide is the gap? The result is 37.2 mm.
- The tip moves from the front pair at 386.1 mm from the wrist to the back pair at 166.0 mm. The feed display rounds that distance to 220 mm.
- A 326 mm cone seated against the rear rollers puts its base 492 mm from the wrist. The widest part of the taper must deform to pass through the front pair. Watch the cone turn over with the wrist, then recover its shape on release.

Ask why a single line between joint-angle endpoints might push the cone sideways. The simulator solves the wrist position along the roller axis for every feed sample. The shell deformation illustrates fit. Measuring force would require tests on the real cone and rollers.

Now press **C** to select the cube. Watch **Rear floor** and **Front floor** in the intake camera. Find the green and black rollers on the same side of the intake. The upper band of the cube squeezes into the 181.55 mm gap between them. Which way must the wrist move to pull clear without pushing the cube off its shelf?

Try **Single · Low** and **Double · High**. The practice setup uses the single chute and double shelf from the official field CAD. The 2023 manual gives a 68.9 cm chute lip and a 94.9 cm shelf height. The small difference between a field dimension and a contact point comes from the geometry of the lip or deck.

## 3. Work forward, then backward · 7 minutes

Return to the **Cone** and press **H**. Open **Kinematics → Forward**. X points toward the grid, Y points up and Z crosses the lanes. The shoulder angle is measured from positive X. Each other angle is relative to the preceding link. Convert degrees to radians for trigonometric functions.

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

For the cube, add a second offset perpendicular to the wrist. Use d = 0.272625 m along the wrist, with n = +0.116 m for the rear pickup or −0.116 m for the front pickup. The simulator uses these estimates for the cube center.

```text
cube X = wrist X + d cos φ − n sin φ
cube Y = wrist Y + d sin φ + n cos φ
```

Predict the sign of the vertical offset at a 180° rear pickup and a 0° front pickup. In both cases the center should be below the intake.

Switch to **Inverse**. Drag the target or change its X and Y sliders. Given the desired grip point and pitch, subtract the tool offset and shoulder position. Call the resulting wrist vector (u, v).

```text
r² = u² + v²
c  = (r² − L₁² − L₂²) / (2 L₁ L₂)
θ₂ = ±acos(c)
θ₁ = atan2(v, u) − atan2(L₂ sin θ₂, L₁ + L₂ cos θ₂)
θ₃ = φ − θ₁ − θ₂
```

Try the other elbow solution. The same grip point can correspond to an elbow inside the frame or a wrist beyond a joint limit. The free wrist must lie between 0.276 m and 1.905 m from the shoulder. If |c| exceeds 1 beyond rounding error, reject the request. When the elbow approaches straight, a small change in reach can cost a large change in joint angle. Ask students how they would detect this singularity.

## 4. Miss by two inches · 6 minutes

Return to **Simulator → Auto cycle**, select a rear floor cone and the first middle pole of the center section. Open **Planning**. Select **Try 2″ back and 2″ to the side**. Use **Space** to play from the drive phase, or jump to **Strafe**, **Deploy** and **Place**.

The arm has no independent lateral joint. The modules must erase the 50.8 mm lateral error before the arm extends. The other 50.8 mm changes the reach required of the arm. At zero heading, subtract the measured chassis X from the field target X before solving.

| At the start of release | Bumper touching | Bumper 2″ short |
| --- | ---: | ---: |
| Chassis X | 1.11915 m | 1.06835 m |
| Target X | 2.147 m | 2.147 m |
| Required X reach | 1.02785 m | 1.07865 m |
| Shoulder | 78.45° | 75.55° |
| Elbow | −65.17° | −61.36° |
| Wrist | −101.28° | −102.18° |

The stopped chassis stays put through stow. If the requested gap exceeds reach, the planner tries closer stops in 1 cm increments before deployment.

For a module mounted at (xᵢ, zᵢ), first rotate the desired field velocity into the robot frame. For yaw rate ω in radians per second, compute the wheel velocity.

```text
uᵢ = vₓ − ω zᵢ
vᵢ = v_z + ω xᵢ
wheel speed = hypot(uᵢ, vᵢ)
steering angle = atan2(vᵢ, uᵢ)
```

Predict the four steering angles during a pure strafe. Then try a pure turn with **Q** in Live drive. Why are the speeds equal but the angles different?

## 5. Check the whole trajectory · 5 minutes

Reset the default rear-to-high cone setup. In **Planning**, the blue dashes now track the top of the front rollers. Compare them to the red curve from straight joint interpolation. That direct path peaks near 2.004 m. The classroom height limit is 1.96 m. How much extra clearance would the direct path require? Both endpoints pass. An intermediate pose fails.

The planner evaluates candidate pitches and clearances. If direct joint interpolation is blocked, weighted A* searches joint angles, testing edges as well as endpoints. A cubic spline rounds detours, followed by another clearance check. A single straight move uses 10s³ − 15s⁴ + 6s⁵, with s from 0 to 1. Its velocity and acceleration vanish at both ends. For a straight drive of length D over time T, differentiate the position to get speed = (D / T) × 30s²(1 − s)². **Find best pickup distance** evaluates 41 floor distances. Its answer depends on the travel and orientation costs.

**Try a lane change.** Return to Simulator in Auto cycle. Select the far right high pole, open the sliders menu and choose **Top**. Press **T** to hide the game piece path. Scrub through Drive. Which direction is the robot moving at the start, halfway point and end? Can you infer the direction by looking at the bumpers alone?

The planner builds a cubic Hermite curve from the current position to the selected lane. For a normal approach, the robot moves straight toward the grid at either end and shifts sideways in the middle. When already against the grid it can move purely sideways. The same quintic timing function makes the chassis start and stop gently. Differentiate both coordinates to compute speed = √((dx/dt)² + (dz/dt)²). The planner checks the overall acceleration, including the acceleration needed to turn.

The green dots mark the ends and roughly every 64 cm of travel. Time the robot between two dots. Where does it take the longest to cover 64 cm? Change playback speed while paused and explain why the color stays the same. In Live drive, the display rounds hand-driven turns by averaging nearby positions with Gaussian weights. This changes the drawing only. Press **T** and **H** to restore the piece path and camera.

Open **Dynamics**. The blue dot is the estimated center of mass. Orange shows the resultant load point on the carpet. Blue planes show the front and rear bumper boundaries. Pause near maximum extension. Reduce the chassis mass, then raise the moving mass. Compare tip margin, shoulder torque and total time. A useful first estimate for gravitational torque is the sum of each downstream mass times 9.81 times its horizontal lever arm. During the flip, acceleration and rotational inertia also matter.

| Model input | Starting estimate |
| --- | --- |
| Chassis and weighted belly pan | 44 kg, center 103 mm above the carpet |
| Upper arm, forearm, wrist with intake | 3.40, 2.45, 2.10 kg |
| Cone, cube | 0.653, 0.071 kg |
| Shoulder and elbow | Two NEOs each, estimated 409.6∶1 and 101.6∶1 reductions |
| Wrist and rollers | One NEO 550 each, estimated 90∶1 and 40∶6 |
| Drive | Four MAXSwerve modules, 3″ wheels, assumed 4.71∶1 |
| Feed resistance | 18 N cone, 10 N cube, illustrative |
| Timing checks | 11.5 V, 50 A per NEO, 32 A per NEO 550, 28 mm support reserve |

The CAD identifies motor families. [WPILib motor data](https://github.com/wpilibsuite/allwpilib/blob/v2025.3.2/wpimath/src/main/java/edu/wpi/first/math/system/plant/DCMotor.java) supply the DC motor constants. Gear reductions, mass distribution and friction are estimates. The model converts joint torque and speed through the reduction, estimates current and back EMF, and stretches arm and drive phases when sampled demand is high. The roller values are a separate load estimate. A static overload can remain at any speed.

## 6. Give an agent a testable task · 3 minutes

Pair a student writing a specification with one trying to break it. Choose a prompt.

> Implement both inverse solutions for a wrist target in metres. Test a straight arm, a folded arm, a target behind the robot and a point 1 mm outside maximum reach. Run each valid result through forward kinematics and report the largest error.

> Generate poses two inches short of every scoring node and add a random lateral error. Verify the nearest compatible target, log the last time any wheel moves, and fail if it moves again during arm deployment or stow.

> Estimate joint speeds at 20 ms intervals. Repeat at 10 ms. Explain the largest difference around the flip, then predict which change in gear ratio would reduce current and how it would affect motor speed.

**Before using hardware**, measure the masses, actual ratios, encoder zeroes, travel limits and braking distances. Use a separate feedback controller with tested limits. Compare predicted demand with logged current and position. The simulator assumes exact pose estimates, ideal traction, simplified contact and guided scoring. Its samples are for classroom experiments and require hardware validation before use.
