import { expect, test } from 'bun:test'
import { Euler, Quaternion, Vector3 } from 'three'
import { FloorCubes } from '../src/2023/cubeFloor'
import { core, radius } from '../src/2023/cubeTumble'
import { FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X } from '../src/2023/fieldLayout'
import { defaults, plan, type Config } from '../src/2023/motion'

const parked = plan(defaults)
for (const [axis, wall] of [
  ['z', FIELD_MAX_Z],
  ['z', FIELD_MIN_Z],
  ['x', GRID],
  ['x', HIGH_X],
] as const) {
  test(`a loose cube settles inside ${axis} = ${wall} after the bumper leaves`, () => {
    const field = new FloorCubes()
    const sign = Math.sign(wall)
    const span = radius + Math.SQRT2 * core
    const start = wall - sign * (span + 0.01)
    const pose: NonNullable<Config['loose']> = {
      x: -4, y: 0, z: 0, yaw: Math.PI / 4, roll: 0, origin: 'floor',
    }
    pose[axis] = start
    field.dropped.set(pose, { ...defaults, piece: 'cube', source: 'floor', loose: pose })

    // Let a slow bumper close the last centimetre, then remove it mid-push.
    const pad = { x: pose.x, z: pose.z, yaw: 0, vx: 0, vz: 0 }
    pad[axis === 'x' ? 'vx' : 'vz'] = sign * 0.1
    field.start(parked, undefined, t => [
      { ...pad, [axis]: start + sign * (-0.41 - span + 0.1 * (t - 0.1)) },
    ])
    field.seek(0.2)
    expect(field.moving(pose)).toBeTrue()
    const moving = { ...pose }
    field.start(parked, undefined, undefined, 0.2)
    field.seek(1)
    expect(field.moving(pose)).toBeFalse()
    expect(field.lost(pose)).toBeFalse()
    expect(pose.y).toBe(0)

    // Check the printed corners directly, independently of solver support.
    const q = new Quaternion().setFromEuler(new Euler(pose.bank, -pose.yaw, pose.roll, 'YZX'))
    q.multiply(new Quaternion(...pose.printFrame!))
    let edge = -Infinity
    for (const x of [-core, core])
      for (const y of [-core, core])
        for (const z of [-core, core]) {
          const corner = new Vector3(x, y, z).applyQuaternion(q)
          edge = Math.max(edge, sign * (pose[axis] + corner[axis]) + radius)
        }
    expect(edge).toBeLessThanOrEqual(sign * wall)
    expect(edge).toBeCloseTo(sign * wall, 9)

    const settled = { ...pose }
    field.seek(0.2)
    expect(pose).toEqual(moving)
    field.seek(1)
    expect(pose).toEqual(settled)
  })
}
