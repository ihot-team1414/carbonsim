# Can the arm score if the driver misses by two inches?

**A 30-minute lab for an FRC programming team**

Open [Carbon](https://carbon.ihot1414.com/?seed=1414) or the offline **Arm Lab.html**. Pair a driver with a student who watches the joint angles and calls out when the game piece changes hands. Swap roles after each experiment. Press **Backslash** for the driver station and **?** for shortcuts.

## 1. Predict a landing · 5 minutes

Open [a cube throw](https://carbon.ihot1414.com/?start=toss&traffic=0&seed=1414). Watch the robot leave the grid. Pause with **Space** as the cube leaves the low side chute. Have each student point at the spot where the robot should stop. Step forward in tenths of a second with **→**. Mark first impact, final rest and the moment the intake closes.

What happens if the robot aims at the first bounce? Use **Feed alignment → Shuffle run** to get another throw. Compare the launch height, direction, spin and number of bounces. **Replay seed** repeats the starting conditions. In the offline file you can append the same query parameters to the file URL.

Try the [traffic example](https://carbon.ihot1414.com/?start=toss&seed=23). Look for team 125 at about 1.30 s. Which way does the cube move after contact? Rewind to the first bounce. Watch the speed ribbon change ahead of the robot. Auto checks the predicted pickup before launch. While driving, it samples the cube twice to estimate its velocity and tries a steering correction when there is room.

For the [calibration throw](https://carbon.ihot1414.com/?start=toss&traffic=0&seed=0), seed zero uses a fixed overhead launch. The cube center starts 2.30 m up, moving forward at 6.09 m/s and upward at 2.00 m/s. Before impact, estimate height using metres and seconds.

```text
y(t) = 2.30 + 2.00t − 4.903325t²
x(t) = −13.2366 + 6.09t
```

At 0.90 s the center is about 13 cm off the floor. The rounded cube rotates, so its lowest corner can touch before its center reaches the flat-face height. First impact occurs around X = −7.75 m. The cube settles near X = −7.15 m. That 60 cm difference is larger than the roller opening. The simulator predicts the landing from the release state. A competition robot would need observations, such as camera measurements, to estimate that state and correct its prediction.

## 2. Find out whether the grip worked · 4 minutes

Press **I** for the intake view as the cube settles. Its side enters the pocket between a large front roller and a smaller rear roller. Compare the cube's 242 mm width with the modeled gap of 181.55 mm. What must deform to make that possible?

Open [the chute feed](https://carbon.ihot1414.com/?traffic=0&seed=0). The cone slides tip-first. The front roller axes are 82.6 mm apart and each roller has a 22.7 mm radius. Calculate the gap. The tip seats against the rear pair 166 mm from the wrist. A 326 mm cone then puts its open base 492 mm from the wrist.

Compare a [gentle push](https://carbon.ihot1414.com/?traffic=0&seed=1065&speed=0.25) with a [firmer push](https://carbon.ihot1414.com/?traffic=0&seed=2488&speed=0.25). Watch when the cone starts moving. Why would the human player begin the faster feed later? The rollers spin up to match the tip at first contact.

Press **7** to offset a feed by 32 cm. If a piece is already in flight the change applies to the next delivery. Try the [miss and recovery](https://carbon.ihot1414.com/?traffic=0&seed=0&feed=32) directly. Watch which face rests on the carpet. How should the robot know it needs to try again? In Live drive, press **Space** to recover a miss or **8** for the nearest tracked dropped piece.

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

Return to **Simulator → Auto cycle**, select a rear floor cone and the first middle pole of the center section. Open **Planning**. Select **Try 2″ back and 2″ to the side**. Use **Space** to play from the drive phase, or jump to **Strafe**, **Deploy** and **Place**.

The arm has no independent lateral joint. The modules remove the 50.8 mm lateral error. Pause when the shoulder starts opening and read the remaining distance in **Planning**. The arm aims for the predicted stop, so it can start moving several metres before the chassis arrives. Try the same run over the charge station and compare how far the wrist reaches while the chassis tilts. The other 50.8 mm changes the reach required of the arm. At zero heading, subtract the measured chassis X from the field target X before solving.

| At the start of release | Bumper touching | Bumper 2″ short |
| --- | ---: | ---: |
| Chassis X | 1.11915 m | 1.06835 m |
| Target X | 2.147 m | 2.147 m |
| Required X reach | 1.02785 m | 1.07865 m |
| Shoulder | 86.66° | 83.94° |
| Elbow | −74.56° | −71.53° |
| Wrist | −82.10° | −82.41° |

In a single planning replay the chassis holds position through stow. Auto can start the next trip during the last part of the fold. If the requested gap exceeds reach, the planner tries closer stops in 1 cm increments before deployment.

For a module mounted at (xᵢ, zᵢ), first rotate the desired field velocity into the robot frame. For yaw rate ω in radians per second, compute the wheel velocity.

```text
uᵢ = vₓ − ω zᵢ
vᵢ = v_z + ω xᵢ
wheel speed = hypot(uᵢ, vᵢ)
steering angle = atan2(vᵢ, uᵢ)
```

Predict the four steering angles during a pure strafe. Then try a pure turn with **Q** in Live drive. Why are the speeds equal but the angles different?

## 5. Check the whole trajectory · 5 minutes

Choose a rear floor cone and a hybrid target, then open **Planning**. Compare the planned curve with straight interpolation of joint angles. Check several intermediate poses. Can both endpoints pass the clearance test while a roller hits the grid in between?

The planner tests several wrist pitches. If the direct transfer fails, weighted A* searches joint angles, checks edges and rounds the route with a cubic spline. The retimer stretches moves to satisfy modeled motor and stability limits. **Find best pickup distance** checks reaches at 1 cm spacing. A shorter reach can cost more joint rotation. Test both game pieces.

Open the camera menu and choose **Top**. Press **4** to compare the clear lane, the cable bump and the charge station. The wide ribbon shows chassis speed and the fading 3D trace follows the tool or piece. Use **N** and **T** to hide each. Why might a longer route finish sooner? Calculate lateral acceleration, speed² / radius, at 4 m/s on turns of radius 1 m and 4 m. A turn can consume the available traction even while speed remains constant.

Try the same scoring run over the station and through a clear lane. Pause when the shoulder starts to move. Which wheels are still on the ramp? Use **0** to show where the driver expects each robot to be in 1.6 seconds. Watch for a lane change, a pause in the reach or a reversal of the wrist as traffic crosses the route.

Compare [an assisted pass](https://carbon.ihot1414.com/?seed=0) with [the direct line](https://carbon.ihot1414.com/?seed=0&assist=0). Around 2.7 seconds into the direct run, look for contact with 3655. Read the impulse in the driver station. Which chassis gains sideways velocity? Which one starts rotating? A force applied away from the center of mass also changes angular momentum. **9** toggles passing assist. **5** removes the five replay robots.

Pause as the other machine approaches. At 4 m/s, how far can it travel during the simulated camera’s 80 ms delay? Use its last few positions to sketch where it might be in half a second. Resume and compare your prediction with the crossing. Auto repeats that estimate ten times a second. A hidden robot, a sudden stop or a turn can change the answer.

[Replay the direct pass at ¼×](https://carbon.ihot1414.com/?seed=0&assist=0&t=2.25&speed=0.25). Write down the shoulder angle just before impact, about 0.05 s later and again 0.2 s later. The base changes speed first. How does the upper arm move relative to it? Try a sideways reversal in [Live drive](https://carbon.ihot1414.com/?mode=live&traffic=0&seed=1414), first empty and then with **P** to preload. Compare the swing after braking with the swing at steady speed.

Open **Dynamics**. The blue dot is the estimated center of mass. Orange shows the resultant load point on the carpet. Blue planes show the front and rear bumper boundaries. Pause near maximum extension. Reduce the chassis mass, then raise the moving mass. Compare tip margin, shoulder torque and total time. A useful first estimate for gravitational torque is the sum of each downstream mass times 9.81 times its horizontal lever arm. During a rapid transfer, acceleration and rotational inertia also matter.

| Model input | Starting estimate |
| --- | --- |
| Chassis and weighted belly pan | 44 kg, center 103 mm above the carpet |
| Upper arm, forearm, wrist with intake | 3.40, 2.45, 2.10 kg |
| Cone, cube | 0.653, 0.071 kg |
| Shoulder and elbow | Two NEOs each, estimated 409.6∶1 and 101.6∶1 reductions |
| Wrist and rollers | One NEO 550 each, estimated 90∶1 and 40∶6 |
| Drive | Four MK5i R2 modules in the speed model, 4″ wheels, 6.03∶1 |
| Feed resistance | 18 N cone, cube roller lift uses estimated traction |
| Timing checks | 11.5 V, 50 A per NEO, 32 A per NEO 550, 28 mm support reserve |

The CAD identifies motor families. [WPILib motor data](https://github.com/wpilibsuite/allwpilib/blob/v2025.3.2/wpimath/src/main/java/edu/wpi/first/math/system/plant/DCMotor.java) supply the DC motor constants. Gear reductions, mass distribution and friction are estimates. The model converts joint torque and speed through the reduction, estimates current and back EMF, and stretches arm and drive phases when sampled demand is high. The model uses damped springs and gear play to simulate up to 2° of flex per joint. The base of the arm can sway up to 1.45° and twist up to 1.05°. The response depends on acceleration, load and the surface under the wheels. It fades during grip and release. A static overload can remain at any speed.

## 6. Give an agent a testable task · 3 minutes

Pair a student writing a specification with one trying to break it. Choose a prompt.

> Implement both inverse solutions for a wrist target in metres. Test a straight arm, a folded arm, a target behind the robot and a point 1 mm outside maximum reach. Run each valid result through forward kinematics and report the largest error.

> Generate poses two inches short of each grid node. Add a random lateral error with a seed. Check the chosen lane, the grip pose at release and the bumper clearance during early deployment. Save the worst case as a regression test.

> Replan halfway through a seeded throw. Assert that the cube position and velocity stay continuous, and that it cannot be held before roller contact. Repeat after seeking backward and after a missed pickup.

**Before using hardware**, measure masses, gear ratios, encoder zeroes, travel limits and braking distances. Compare predicted demands with logged current and position. The simulator uses estimated launch distributions, simplified contacts, ideal localization and limited compliance. Use a separate feedback controller with validated limits on a real robot.
