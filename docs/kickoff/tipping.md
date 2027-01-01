# How a robot moves, tips and hangs

Motors, tyres, contacts and gravity are the only things that move a robot. The season asks for a chassis velocity and joint positions. [Rig](../../shared/physics/rigid/rig.ts) works out what the hardware makes of that. There is no switch for tipping, climbing or ramps. A robot that brakes too hard with its lift up falls over, and one with enough motor pulls itself up a bar.

## What is solved

[Machine](../../shared/physics/rigid/machine.ts) treats the chassis as a free body with six directions of motion and adds one for every driven joint. A [flexible mount](link-flex.md) adds six more. Each link has a mass, so swinging an arm throws the chassis the other way and a raised lift makes it top-heavy. The whole system advances at 1200 Hz or faster under these forces:

| Part | How it pushes |
| --- | --- |
| **Tyres** | Each of the four bears on whatever surface is under it through a stiff spring. Grip times that load limits drive, braking and sideways force together. A wheel in the air does nothing. |
| **Swerve modules** | A motor turns each module and another drives its wheel. The wheel has its own speed, so it can spin or lock. |
| **Joints** | A position controller asks for an effort. The motor's curve, current limit, gearing, rotor inertia and the battery decide how much of it arrives. |
| **Battery** | Voltage sags with everything the robot draws. |
| **Contacts** | The bumpers, arms and hooks press on the field and other robots through springs with friction. Bumpers give like foam for the first 2 cm, then like a frame. Two thin parts that a blow pushes past each other are pushed back to the side they came from, so robots do not hook together by their sheet metal. |
| **Pieces** | A held piece adds its mass to the hand. Loose ones push where they touch. |

Equal and opposite forces go to both sides of every contact. [The tests](../../tests/rigid/energy.test.ts) check that crashes, swinging on a hook and dragged wheels never add energy.

## Describe the hardware

```ts
const spec: RobotSpec = {
  ...design,
  mass: 52, // everything, with bumpers and battery
  balance: {
    base: [0, 0.1, 0], // centre of the frame, electronics and battery
    height: 0.24,
    moving: [{ link: 'lift', mass: 6.5, at: [0, 0.4, 0] }],
  },
  motors: {
    lift: { motor: 'krakenX60', count: 2, ratio: 9, drumRadius: 0.022, efficiency: 0.85, currentLimit: 60 },
  },
  hooks: ['climber'],
}
```

Leave any of it out and [hardware.ts](../../shared/robot/hardware.ts) fills the gap with an **estimate**: link masses from thin walls around the listed shapes, and the smallest common motors that reach each joint's listed speed. Use [the CAD conversion](stability.md) and real gear ratios before trusting a close call. `bun tools/robots/check.ts` compares every joint's requested speed and load with its motors.

A joint's `rate` and `acceleration` are what the software asks for. Ask for more than the motors have and the arm lags, then overshoots, as on a real robot.

## Read it back

```ts
sim.bodies[0] // plan view: position, yaw, velocity
robot.chassis // adds height, pitch and roll
robot.joints // measured positions, which trail the commands a little
robot.clashes // what touched what, with the impulse in N s
robot.hanging // hooks that bear on a bar, or undefined
sim.support(0) // load on each wheel, and whether it is grounded, rocking, falling or tipped
sim.rig(0) // motor efforts, currents, wheel speeds and battery voltage
```

`support().phase` is a label for people and policies. It never changes the motion.

## Climb

A climb is arm motion and contact. Name the links that can carry the robot in `hooks`, and give the field a fixture for each bar. Model the hook as boxes: a face that bears on the pipe and a lip past its middle. The robot rises if the motor can lift it, swings, leans on the structure and drops if the hook slides off. `robot.hanging` reports which bars carry it and how much weight is still on the floor, so score a climb when that is zero.

```ts
robot.aim(joints) // pull
robot.limit('lift', 0.3) // go slower for this part
robot.hanging?.bars // fixtures that a hook bears on
robot.hanging?.loads // upward force on each hook, N
robot.hanging?.floor // what the tyres still carry
robot.hanging?.structure // force from everything else it leans on
```

[2018](../../src/2018/climb.ts), [2022](../../src/2022/climb.ts) and [2026](../../src/2026/tower.ts) climb this way. [2019](../../src/2019/hab.ts) pushes itself up on jacks whose feet and small wheels are ordinary parts.

## Keep a driver upright

Real drivers keep a lift down while they travel, slow before a ramp and line up before they reach. So should yours. In practice these three cured most falls in the seasons here:

- Raise a tall arm within the last metre or so, and drive slower while it is up.
- Cross ramps and bumps square to them, below about 1.5 m/s with a high centre of mass.
- Wait for a swing to die down before moving the next hook.

## What stays an estimate

Tyre grip, foam and frame stiffness, rotor inertia, gearbox efficiency and any mass or motor you did not measure. They are named constants at the top of [rig.ts](../../shared/physics/rigid/rig.ts) and [hardware.ts](../../shared/robot/hardware.ts). The model leaves out chain stretch, frame flex other than listed mounts, suspension travel and anything breaking.

Run `bun test tests/rigid/{machine,rig,simulation,energy}.test.ts` for the checks against independent equations of motion, momentum, energy and step size.
