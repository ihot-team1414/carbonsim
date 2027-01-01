import { expect, test } from 'bun:test'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { BUMPER, defaults, extent, GRID, plan } from '../src/2023/motion'
import { Perception } from '../src/2023/perception'
import { slice, weights } from '../src/2023/physics'
import { teamDrive } from '../src/2023/team/drivetrain'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { expectNear } from './soloDrive'

const h = slice
for (const side of [-1, 1]) {
  test(`a heading shove leaves room to brake at the grid (side ${side})`, () => {
    for (const load of [{}, { ballast: 58, massScale: 1.6 }]) {
      const p = plan(
        { ...defaults, seed: 1, piece: 'cube', row: 2, section: 1, col: 2, ...load },
        { mode: 'score', x: -7.9, z: 2.13, yaw: 0 },
      )
      const t = p.deploy
      const { q, yaw } = p.robot(t)
      const a = p.robot(t - h / 2).q,
        b = p.robot(t + h / 2).q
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
      const camera = new Perception(1).memory(0)
      const run = observedDrive(
        p,
        () => [],
        t,
        true,
        (d) => (data = d),
        { camera, peers: [], own },
      )
      // It starts turned, and as fast as it was going.
      const first = data.frames[0].own
      expect(first.yaw).toBeCloseTo(own.yaw, 3)
      expect(first.vx).toBeCloseTo(own.vx, 1)
      expect(run.aligned && Number.isFinite(run.plan.drop)).toBeTrue()
      // The wheels have to stop it. The grid may only be met at a walk.
      let impact = 0
      for (const { own: body } of data.frames)
        if (body.x + extent(body.yaw) > GRID - 0.002) impact = Math.max(impact, body.vx)
      expect(impact).toBeLessThan(0.45)
      for (const row of data.tape.motors)
        for (const k of [0, 1, 2, 3]) {
          expect(Math.abs(row[4 * k + 2])).toBeLessThanOrEqual(teamDrive.currentLimit + 1e-6)
          expect(Math.abs(row[4 * k + 3])).toBeLessThanOrEqual(13)
        }
      expect(Math.abs(run.sample(t + 1.1)!.own.yaw)).toBeLessThan(0.09)
      expectNear(run.plan.sample(run.plan.drop).q, p.robot(p.drop).q)
      expect(run.plan.flight.scored).toBeTrue()
      const replay = restoreContact(p, unpackContact(structuredClone(packContact(data))))
      for (const time of [run.plan.drop, t + 0.8, t + 2.5 * h]) {
        expect(replay.sample(time)).toEqual(run.sample(time))
        expect(replay.plan.forces(time)).toEqual(run.plan.forces(time))
      }
    }
  }, 60000)
}
