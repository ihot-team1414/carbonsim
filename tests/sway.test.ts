import { expect, test } from 'bun:test'
import * as T from 'three'
import { ChassisSway } from '../shared/view/sway'

const drive = (sway: ChassisSway, yaw: number, ax: number, az: number, until = 0.5, hz = 60) => {
  for (let i = 0; i <= until * hz; i++)
    sway.update(i / hz, { vx: (ax * i) / hz, vz: (az * i) / hz, yaw })
  return sway
}

test('the frame squats away from its acceleration at any heading', () => {
  for (const yaw of [0, 0.7, 2.4, -1.9])
    for (const heading of [0, 1.1, 3, -1.4]) {
      const ax = 6 * Math.cos(heading),
        az = 6 * Math.sin(heading)
      const { pitch, roll } = drive(new ChassisSway(), yaw, ax, az)
      const pose = new T.Object3D()
      pose.rotation.set(roll, -yaw, pitch, 'YZX')
      const up = new T.Vector3(0, 1, 0).applyQuaternion(pose.quaternion)
      // The mast tips back, opposite the acceleration, by about a degree.
      expect(up.x * Math.cos(heading) + up.z * Math.sin(heading)).toBeLessThan(-0.01)
      expect(Math.abs(up.x * Math.sin(heading) - up.z * Math.cos(heading))).toBeLessThan(0.001)
      expect(Math.acos(up.y)).toBeLessThan(0.031)
    }
})

test('sway settles, survives a crash and resets for a pause, rewind or seek', () => {
  const sway = drive(new ChassisSway(), 0, 6, 0)
  const pitch = sway.pitch
  sway.update(0.5, { vx: 0, vz: 0, yaw: 0 })
  expect(sway.pitch).toBe(pitch)
  sway.update(0.5 + 1 / 60, { vx: -3, vz: 0, yaw: 0 })
  expect(Math.abs(sway.pitch)).toBeLessThanOrEqual(0.03)
  for (let i = 2; i < 120; i++) sway.update(0.5 + i / 60, { vx: -3, vz: 0, yaw: 0 })
  expect(Math.abs(sway.pitch)).toBeLessThan(1e-4)
  drive(sway, 0, 6, 0)
  sway.update(0.1, { vx: 2, vz: 0, yaw: 0 })
  expect(sway.pitch).toBe(0)
  drive(sway, 0, 6, 0, 0.7)
  sway.update(9, { vx: 0, vz: 0, yaw: 0 })
  expect(sway.pitch).toBe(0)
})

test('sway is independent of the display rate', () => {
  const a = drive(new ChassisSway(), 0.3, 5, 2, 1, 60),
    b = drive(new ChassisSway(), 0.3, 5, 2, 1, 144)
  expect(a.pitch).toBeCloseTo(b.pitch, 4)
  expect(a.roll).toBeCloseTo(b.roll, 4)
})
