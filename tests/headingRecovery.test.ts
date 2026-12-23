import { expect, test } from 'bun:test'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { BUMPER, defaults, DRIVE_ACCEL, DRIVE_SPEED, extent, GRID, plan } from '../src/2023/motion'
import { Perception } from '../src/2023/perception'
import { weights } from '../src/2023/physics'
import { packContact, unpackContact } from '../src/2023/trafficWorker'

const h = 1 / 180
for (const side of [-1, 1]) {
  test(`a heading shove leaves room to brake at the grid (side ${side})`, () => {
    for (const load of [{}, { ballast: 58, massScale: 1.6 }]) {
      const p = plan(
        // Turning this far in one tick would throw a cone out of the hand.
        { ...defaults, seed: 1, piece: 'cube', row: 2, section: 1, col: 2, ...load },
        { mode: 'score', x: -7.9, z: 2.13, yaw: 0 },
      )
      const t = p.deploy
      const { q, yaw } = p.sample(t)
      const a = p.sample(t - h / 2).q,
        b = p.sample(t + h / 2).q
      const own = {
        x: q[3],
        z: q[4],
        yaw: yaw + side * 0.65,
        vx: (b[3] - a[3]) / h,
        vz: (b[4] - a[4]) / h,
        omega: side * 0.4,
        half: BUMPER,
        mass: weights(p.c, true).reduce((a, b) => a + b),
      }
      let data!: ContactData
      const run = observedDrive(
        p,
        () => [],
        t,
        true,
        (d) => (data = d),
        {
          camera: new Perception(1).memory(0),
          peers: [],
          own,
        },
      )!
      expect(run.aligned && Number.isFinite(run.plan.drop)).toBeTrue()
      const hit = data.frames.findIndex((f) => f.motor)
      if (load.ballast === undefined) {
        expect(hit).toBeGreaterThan(0)
        expect(data.frames[hit].motor!.vx - data.frames[hit].own.vx).toBeGreaterThan(1)
      }
      // Separate commanded wheel thrust from the divider impulse. A later
      // grid impact should never supply the missing stopping distance.
      const dv = Math.min(DRIVE_ACCEL, 324 / own.mass) * h
      let high = own.x,
        back = 0,
        grid = 0,
        thrust = 0,
        peak = 0
      for (let i = 1; t + i * h < run.plan.drop; i++) {
        const { own: body, motor = body } = data.frames[i]
        const prior = data.frames[i - 1].own
        high = Math.max(high, body.x)
        back = Math.max(back, high - body.x)
        peak = Math.max(peak, run.plan.forces(t + (i - 0.5) * h).usage)
        thrust = Math.max(thrust, Math.hypot(motor.vx - prior.vx, motor.vz - prior.vz))
        if (body.x + extent(body.yaw) > GRID - 1e-6) grid = Math.max(grid, motor.vx - body.vx)
      }
      expect(back).toBeLessThanOrEqual(DRIVE_SPEED * h)
      expect(grid).toBeLessThanOrEqual(dv)
      expect(thrust).toBeLessThanOrEqual(dv + 1e-8)
      expect(peak).toBeLessThanOrEqual(1.000001)
      // The low row stops further back, so there is a little less room to turn in.
      expect(Math.abs(run.sample(t + 0.8)!.own.yaw)).toBeLessThan(0.09)
      expect(run.plan.sample(run.plan.drop).q).toEqual(p.sample(p.drop).q)
      expect(run.plan.flight.scored).toBeTrue()
      const replay = restoreContact(p, unpackContact(structuredClone(packContact(data))))
      for (const time of [run.plan.drop, t + 0.8, t + (Math.max(0, hit) + 0.5) * h]) {
        expect(replay.sample(time)).toEqual(run.sample(time))
        expect(replay.plan.forces(time)).toEqual(run.plan.forces(time))
      }
    }
  })
}
