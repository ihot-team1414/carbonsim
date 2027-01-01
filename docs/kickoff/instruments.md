# Give a robot local feedback

[Instruments](../../shared/sim/instruments.ts) samples the mechanism and field at the current `RigidWorld.time`. Give the pilot only the delivered frame. It contains a capture time in seconds and named numbers or switches. It carries no object IDs, grip state, world references or queued readings.

## Catch a falling ball

The [working example](../../tests/instruments.test.ts) uses a beam across the drop path and a tray on a horizontal slide. The ball interrupts the beam at 0.233 s. By delivery at 0.308 s the beam is clear again. The controller still receives the pulse and extends the tray. With the signal disconnected the ball lands on the carpet.

Use the following pattern in a [new season](../architecture/new-season.md). This one-robot example assumes the test robot's `tray` joint and `catch` pose. Create the bank once in the match factory after adding the robot. Run the returned function once per physics step, including step zero.

```ts
import { stop } from '../../shared/physics'
import type { RigidRobot, Simulation } from '../../shared/physics/rigid'
import { Instruments, type InstrumentFrame } from '../../shared/sim/instruments'

const devices = {
  throat: { type: 'beam', from: [0.85, 1.75, -0.2], to: [0.85, 1.75, 0.2] },
  extension: { type: 'encoder', joint: 'tray', resolution: 0.001 },
  out: { type: 'limit', joint: 'tray', side: 'max', at: 0.395, hysteresis: 0.004 },
  heading: { type: 'gyro', noise: 0.004 },
} as const

function decide(frame?: InstrumentFrame<typeof devices>) {
  if (frame?.values.throat && !frame.values.out) return 'catch'
}

export function catcher(sim: Simulation, robot: RigidRobot, seed: number) {
  const sensors = new Instruments(devices, { framePeriod: 1 / 60, latency: 0.075, seed })
  return () => {
    const pose = decide(sensors.sample(sim.world, robot))
    if (pose) robot.aim(pose)
    sim.step([stop])
  }
}
```

With several robots, sample every seat first, choose commands, then call `sim.step(commands)` once for the roster. With a bare `RigidWorld`, use `world.step()`. Keep camera tracking and forecasts in [Perception](../../shared/sim/perception.ts). The gyro supplies orientation only. For games that permit local drive odometry, use the existing [odometry](../../shared/sim/field.ts) helper on the robot's own drive body.

## Place and calibrate the hardware

| Device    | Reading and calibration                                                                                                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beam`    | True when a solid interrupts the finite segment between `from` and `to`. Set `radius` in metres for a wide beam. While blocked, `hysteresis` adds clearance required to release. Noise shifts the trip boundary in metres. |
| `range`   | Metres to the nearest surface along the same segment. A miss is `null`. Noise is added after finding the first surface and the result is clipped to the segment.                                                           |
| `encoder` | Actual `joint` position in metres for a slide or radians for a pivot. Follower ratios and offsets apply. Set `resolution` to round the noisy measurement to the nearest increment.                                         |
| `limit`   | Trips at or above `at` for `side: 'max'`, at or below it for `'min'`. Motion back past the threshold by more than `hysteresis` releases it. Units match the encoder.                                                       |
| `gyro`    | Chassis `yaw` in radians, positive from field +X toward +Z. Set `axis` to `'pitch'` or `'roll'` on ramps. Add `bias` in radians and `drift` in rad/s since the first sample.                                               |

Both optical endpoints are in metres on the same `link` (default `'base'`). On a level chassis +X points forward, +Y up and +Z right. Place the emitter just outside its bracket. A ray starting inside a solid reads zero range. Use `ignoreSelf: true` only if a simplified model encloses the sensor. It excludes the whole host robot.

The optical model uses piece body solids, including bends and holes, field fixtures, and robot colliders and shells. All are opaque. A moving gate blocks the beam until it physically clears the path. The sensor uses the solved pose from `world.fixturePose(id)` even when the next move has already been requested. Rollers, contact dents and visual meshes are omitted. Very shallow grazing hits on rings can miss the bounded surface search.

## Timing and repeatability

The default period is 20 ms with 10 ms latency. Use a separate bank for each robot and hardware rate. The [camera clock](../../shared/sim/camera.ts) captures once per tick on the first physics sample available. A late sample pays the full delay. `sample` returns `undefined` until the first delivery, then holds the latest immutable frame. Switches latch at capture. A pulse shorter than the sampling or controller interval can go unseen.

All error settings default to zero. `noise` is a uniform error bounded by the specified magnitude, keyed by seed, robot seat, channel name and tick. Repeated reads and adding other channels leave existing samples unchanged.

For a rematch, call `reset()` before sampling a fresh world, or construct a new bank. This clears pending frames, switch memory and accumulated drift. Replay identical commands from the start with the same seed and sample schedule. A physics checkpoint alone does not preserve the instrument queue. For playback, record delivered values if the viewer needs them. Seeking should leave live sensors and controllers alone.

Run `bun test tests/instruments.test.ts` at the repository root.
